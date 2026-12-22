import { linkedSnapNear } from './linked-reference/linked-reference-store'
import { DEFAULT_CUT_HEIGHT_MM, extractLinkedWalls, linkedWallAtCut, resolveReferenceDisplay, snapToLinkedWallFace,
  type LinkedWallSegment, type ReferenceItem, type SheetReference, MODEL_FRAME, describedRecordWords, elementKindTable, elementsOfKind, fromWorkFrame, isWallFaceMountable, mountingPlaneUnder, nearestWallFace, paperToModelPoint, toWorkFrame, viewModelLevel, type BimElement, type Command, type Level, type ModelState, type PartCategory, type PartHost, type PartInstance, type PartTypeDefinition, type ReferenceSnapCandidates, type Vec2, type ViewOnPaper, type WorkFrame, lengthText, type UnitSystem } from '@permitzip/bim-kernel'
import { DEFAULT_SNAP_GRID_MM, snapGridLabel, snapToIncrement } from './snap-grid'

/**
 * Placement helpers for the Building Model tools: where a part lands under
 * the pointer (grid, other parts, the architect's model), default heights,
 * and the plain words shown while placing. Pure: no React, no three.js.
 */

export { isWallFaceMountable }

export const MM_PER_FT = 304.8
export const MM_PER_IN = 25.4

/** Default plan grid the pointer snaps to when nothing closer applies (1" = 25.4 mm). */
export const GRID_MM = DEFAULT_SNAP_GRID_MM
/** How close (plan mm) the pointer must be to another part's insertion point to land on it. */
export const POINT_SNAP_MM = 300
/** How close (plan mm) to another part's x or y to line up with it. */
export const ALIGN_SNAP_MM = 150
/** How close (plan mm) to a wall finish face a wall-mounted part snaps flush onto it. */
export const WALL_FACE_SNAP_MM = 450

export type SnapKind = 'part' | 'align' | 'reference' | 'linked' | 'grid'

export interface Snapped {
  readonly point: Vec2
  readonly kind: SnapKind
  /** What it snapped to, in words ("SD-1", "the architect's model"). */
  readonly label: string
}

export interface SnapTarget {
  readonly id: string
  readonly label: string
  readonly point: Vec2
}

/** Insertion points of the parts on one level (the snap targets), excluding the ones being moved. */
export function snapTargets(model: ModelState, levelId: string, exclude: ReadonlySet<string> = new Set()): SnapTarget[] {
  const out: SnapTarget[] = []
  for (const el of elementsOfKind(model.elements, 'part')) {
    // A part that isn't placed yet sits at a placeholder (the level origin): nothing to snap to.
    if (el.levelId !== levelId || exclude.has(el.id) || el.planned !== undefined) continue
    out.push({ id: el.id, label: partLabel(model, el), point: el.position })
  }
  return out
}

/**
 * Where a part lands for a raw pointer point. Order: onto another part's
 * insertion point, onto a linked model's wall end or corner, then its face or
 * centre line (`linked`), onto a point the pointer hit on the architect's model,
 * lined up with another part (each axis), then the plan grid. Lining up and
 * the grid work in the work frame (`work-frame.ts`): on a building with a
 * working angle the grid and the "lined up" axes run along its walls.
 */
export function snapPoint(
  raw: Vec2,
  targets: readonly SnapTarget[],
  reference: Vec2 | null = null,
  frame: WorkFrame = MODEL_FRAME,
  linked: ReferenceSnapCandidates | null = null,
  gridMm: number = GRID_MM,
): Snapped {
  let nearest: SnapTarget | null = null
  let best = POINT_SNAP_MM
  for (const t of targets) {
    const d = Math.hypot(t.point.x - raw.x, t.point.y - raw.y)
    if (d <= best) {
      best = d
      nearest = t
    }
  }
  if (nearest) return { point: nearest.point, kind: 'part', label: nearest.label }
  const onLinked = linked ? linkedSnap(raw, linked) : null
  if (onLinked) return onLinked
  if (reference) return { point: { x: Math.round(reference.x), y: Math.round(reference.y) }, kind: 'reference', label: "the architect's model" }
  const q = toWorkFrame(frame, raw)
  let x = snapToIncrement(q.x, gridMm)
  let y = snapToIncrement(q.y, gridMm)
  const labels: string[] = []
  let bx = ALIGN_SNAP_MM
  let by = ALIGN_SNAP_MM
  let ax: { readonly label: string; readonly at: Vec2 } | null = null
  let ay: { readonly label: string; readonly at: Vec2 } | null = null
  for (const t of targets) {
    const at = toWorkFrame(frame, t.point)
    const dx = Math.abs(at.x - q.x)
    const dy = Math.abs(at.y - q.y)
    if (dx <= bx) {
      bx = dx
      ax = { label: t.label, at }
    }
    if (dy <= by) {
      by = dy
      ay = { label: t.label, at }
    }
  }
  if (ax) {
    x = ax.at.x
    labels.push(ax.label)
  }
  if (ay) {
    y = ay.at.y
    if (ay.at !== ax?.at) labels.push(ay.label)
  }
  const point = fromWorkFrame(frame, { x, y })
  if (labels.length > 0) return { point, kind: 'align', label: labels.join(' and ') }
  if (gridMm <= 0) {
    return { point, kind: 'grid', label: frame.angleDeg === 0 ? 'free (1 mm)' : 'free along the working angle' }
  }
  const stepLabel = snapGridLabel(gridMm)
  return { point, kind: 'grid', label: frame.angleDeg === 0 ? `${stepLabel} grid` : `${stepLabel} grid along the working angle` }
}

// The index is rebuilt on link updates. Cache only the walls in queried cells,
// separately for each cut layer (a new view cut has a new segments array).
const wallByItem = new WeakMap<ReferenceItem, LinkedWallSegment | null>()
const cutWalls = new WeakMap<readonly number[], WeakMap<ReferenceItem, LinkedWallSegment | null>>()

export function indexedWall(item: ReferenceItem, backgrounds?: readonly SheetReference[]): LinkedWallSegment | null {
  const plan = backgrounds?.find(r => r.plan.id === item.ref.sourceId || r.plan.id === item.sourceVersion)?.plan
  const layer = plan?.layers.find(l => l.kind === 'cut' && l.category.toUpperCase() === item.ifcClass)?.segments
  if (plan && !layer) return null
  const cut = plan?.wallCuts?.[item.ref.globalId]
  if (plan?.wallCuts && !Array.isArray(cut)) return null
  const cutZMm = plan && plan.level.elevationMm + plan.cutHeightMm
  const segments = cut ?? layer
  let cache = wallByItem
  if (segments) {
    cache = cutWalls.get(segments) ?? new WeakMap()
    cutWalls.set(segments, cache)
  }
  if (cache.has(item)) return cache.get(item) ?? null
  const hull = item.outline.flatMap(p => [p.x, p.y])
  const [wall] = extractLinkedWalls([{ modelId: item.ref.sourceId, label: item.sourceLabel, elements: [{
    globalId: item.ref.globalId, ifcClass: item.ifcClass, name: item.name, kind: '',
    box: item.box, hull,
    ...(cut && cutZMm !== undefined ? { wallCuts: [{ zMm: cutZMm, segments: cut }] } : {}),
  }] }])
  // Older cached plans carry only category layers. Clip these to the indexed footprint.
  const result = wall && !cut && layer ? linkedWallAtCut(wall, layer) : wall ?? null
  cache.set(item, result)
  return result
}

export function wallCutHeight(view: ViewOnPaper): number {
  return view.view.props?.cutHeightMm ?? (view.view.viewType === 'ceiling_plan' ? 2743.2 : DEFAULT_CUT_HEIGHT_MM)
}

export function dragWallFace(model: ModelState, ids: readonly string[], delta: Vec2, view?: ViewOnPaper, backgrounds?: readonly SheetReference[]) {
  const part = ids.length === 1 && ids[0] ? model.elements[ids[0]] : null
  if (part?.kind !== 'part' || part.planned !== undefined || part.planeId) return null
  const type = model.elements[part.typeId]
  if (type?.kind !== 'part_type' || !isWallFaceMountable(type.definition)) return null
  const at = { x: part.position.x + delta.x, y: part.position.y + delta.y }
  const linked = linkedSnapNear(model, part.levelId, at, WALL_FACE_SNAP_MM, view && wallCutHeight(view))
  const hit = nearestPlacementFace(model, part.levelId, at, linked, view, backgrounds)
  if (!hit || (part.links && Object.keys(part.links).length && hit.rotationDeg !== part.rotationDeg)) return null
  const offset = part.host?.kind === 'wall_face' || part.host?.kind === 'linked_wall_face' ? part.host.faceOffsetMm : undefined
  if (!offset) return hit
  const angle = hit.rotationDeg * Math.PI / 180
  return { ...hit, host: { ...hit.host, faceOffsetMm: offset },
    position: { x: hit.position.x - Math.sin(angle) * offset, y: hit.position.y + Math.cos(angle) * offset } }
}

export function nearestPlacementFace(model: ModelState, levelId: string, raw: Vec2, linked?: ReferenceSnapCandidates | null,
  view?: ViewOnPaper, backgrounds?: readonly SheetReference[]) {
  const native = nearestWallFace(model, levelId, raw, { maxDistanceMm: WALL_FACE_SNAP_MM })
  const walls: LinkedWallSegment[] = []
  for (const item of linked?.items ?? []) {
    if (!item.rule.snap) continue
    const display = resolveReferenceDisplay(view?.view.props?.references?.[item.ref.sourceId], 'drawing', 'architecture')
    if (!display.visible || display.categories[item.ifcClass]?.visible === false || display.hiddenElements.includes(item.ref.globalId)) continue
    const wall = indexedWall(item, backgrounds)
    if (wall) walls.push(wall)
  }
  const hit = snapToLinkedWallFace(raw, walls, { maxDistanceMm: WALL_FACE_SNAP_MM })
  if (hit && (!native || hit.distanceMm < native.distanceMm)) {
    return { position: hit.pointOnFace, rotationDeg: hit.rotationDeg, host: hit.host, label: 'linked IFC wall face' }
  }
  if (!native) return null
  return { position: native.position, rotationDeg: native.rotationDeg, label: 'wall face',
    host: { kind: 'wall_face' as const, elementId: native.wallId, stationMm: native.stationMm, side: native.side } }
}

/** A linked model's end or corner within the point reach, else the nearest face or centre line within the line-up reach. */
function linkedSnap(raw: Vec2, linked: ReferenceSnapCandidates): Snapped | null {
  let point: Snapped | null = null
  let best = POINT_SNAP_MM
  for (const p of linked.points) {
    const d = Math.hypot(p.at.x - raw.x, p.at.y - raw.y)
    if (d <= best) {
      best = d
      point = { point: { x: Math.round(p.at.x), y: Math.round(p.at.y) }, kind: 'linked', label: p.label }
    }
  }
  if (point) return point
  let line: Snapped | null = null
  best = ALIGN_SNAP_MM
  for (const l of linked.lines) {
    const dx = l.end.x - l.start.x
    const dy = l.end.y - l.start.y
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((raw.x - l.start.x) * dx + (raw.y - l.start.y) * dy) / len2))
    const q = { x: l.start.x + dx * t, y: l.start.y + dy * t }
    const d = Math.hypot(q.x - raw.x, q.y - raw.y)
    if (d <= best) {
      best = d
      line = { point: { x: Math.round(q.x), y: Math.round(q.y) }, kind: 'linked', label: l.label }
    }
  }
  return line
}

export function snapHint(s: Snapped): string {
  switch (s.kind) {
    case 'linked':
      return s.label
    case 'part':
      return `On ${s.label}`
    case 'align':
      return `Lined up with ${s.label}`
    case 'reference':
      return `On ${s.label}`
    case 'grid':
      return s.label.startsWith('free') ? `Free (${s.label})` : `On the ${s.label}`
  }
}

/** Where a part's insertion point usually sits above its level when first placed. */
export function defaultHeightMm(category: PartCategory): number {
  switch (category) {
    case 'air_terminal':
    case 'lighting_fixture':
      return 9 * MM_PER_FT
    case 'electrical_device':
      return 18 * MM_PER_IN
    case 'electrical_equipment':
      return 0
    case 'duct_accessory':
      return 10 * MM_PER_FT
    default:
      return 0
  }
}

export function levelsOf(model: ModelState | null): Level[] {
  if (!model) return []
  return elementsOfKind(model.elements, 'level')
    .sort((a, b) => a.elevationMm - b.elevationMm)
}

export function partTypeOf(model: ModelState, part: PartInstance): PartTypeDefinition | null {
  const t = model.elements[part.typeId]
  return t?.kind === 'part_type' ? t.definition : null
}

export function partLabel(model: ModelState, part: PartInstance): string {
  if (part.mark) return part.mark
  const def = partTypeOf(model, part)
  return def ? def.typeName : 'part'
}

/** Things that would be removed or cut with a delete, in words, for the confirmation. */
export function describeElement(model: ModelState, el: BimElement): string {
  switch (el.kind) {
    case 'part':
      return partLabel(model, el)
    case 'tag':
      return `Tag "${el.text}"`
    case 'dimension':
      return 'Dimension'
    case 'level':
      return `Level ${el.name}`
    case 'part_type':
      return el.definition.typeName
    case 'terminal':
    case 'equipment':
      return el.mark
    default: {
      // An add-on's record says what it is and its own tag ("Control point SAT AI").
      const words = elementKindTable().row(el.kind)?.describes ? describedRecordWords(el) : el.kind.replace(/_/g, ' ')
      return words
    }
  }
}

/**
 * A length as the editor's panels and hints print it: feet and inches to 1/4"
 * (`6'-0"`), or the kernel's `lengthText` in a metric model (`1 829 mm`).
 * Pass the model's units (`unitSystemOf(model)`); absent, feet and inches.
 */
export function feetInches(mm: number, units: UnitSystem = 'imperial'): string {
  if (units === 'metric') return lengthText(mm, 'metric')
  const totalIn = Math.abs(mm) / MM_PER_IN
  let ft = Math.floor(totalIn / 12)
  let inches = Math.round((totalIn - ft * 12) * 4) / 4
  if (inches >= 12) {
    ft += 1
    inches = 0
  }
  return `${mm < 0 ? '-' : ''}${ft}'-${inches}"`
}

/** A length in tenths of a foot (`6.0 ft`) as summary rows print it, or `1 829 mm` in a metric model. */
export function feetText(mm: number, units: UnitSystem = 'imperial'): string {
  return units === 'metric' ? lengthText(mm, 'metric') : `${(mm / MM_PER_FT).toFixed(1)} ft`
}

/** A new element id for this browser (unique per click, stable across retries of the same request). */
export function newElementId(prefix: string): string {
  const uuid = createSecureElementId()
  return `${prefix}-${uuid}`
}

let elementIdFallbackCounter = 0

function createSecureElementId(): string {
  const cryptoObj: Crypto | undefined =
    typeof crypto !== 'undefined' ? crypto : undefined
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID()
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    // Secure fallback: derive from cryptographically secure bytes — element
    // ids must not be guessable, never Math.random().
    const bytes = cryptoObj.getRandomValues(new Uint8Array(16))
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  }
  // Last resort for runtimes with no Web Crypto: timestamp + monotonic
  // counter. Unique per call; not a secret.
  elementIdFallbackCounter += 1
  return `${Date.now().toString(36)}-${elementIdFallbackCounter.toString(36)}`
}

// ---------------------------------------------------------------- placing on a drawing

/** Where a click on a plan or section drawing puts a part: the level it goes on, its plan point and its height above that level. */
export interface DrawingPlacementTarget {
  readonly levelId: string
  readonly position: Vec2
  readonly offsetMm: number
  /** Automatic facing rotation when snapped flush to a wall face; absent: use the tool's rotation. */
  readonly rotationDeg?: number
  /** The wall face (or other host) the part mounts on so it follows future host edits. */
  readonly host?: PartHost
  /** The mounting plane under the pointer the part goes on (it moves with the plane); absent: on the level. */
  readonly planeId?: string
  /** In words, for the status line ("On Level 1, 1'-6\" up, on the 6\" grid"). */
  readonly where: string
}

export type DrawingPlacement = { readonly ok: true; readonly target: DrawingPlacementTarget } | { readonly ok: false; readonly reason: string }

/**
 * The placement for a paper point on the drawing the person is on (a plan or
 * section by itself, or the viewport opened on a sheet). Plans: on the view's
 * level, `heightMm` up. Sections and elevations: the point's height decides
 * the level (the highest one at or below it) and the height above it; the plan
 * point is on the cut line. Never switches view.
 */
export function drawingPlacementTarget(
  model: ModelState,
  vop: ViewOnPaper,
  paper: Vec2,
  heightMm: number,
  frame: WorkFrame = MODEL_FRAME,
  opts: {
    readonly ignorePlanes?: boolean
    /** Snap flush onto a nearby wall's finish face (with `wall_face` host + outward room rotation). */
    readonly wallSnap?: boolean
    readonly backgrounds?: readonly SheetReference[]
    /** A linked model's snap candidates near a plan point on a level. */
    readonly linked?: (levelId: string, at: Vec2) => ReferenceSnapCandidates | null
    /** Active snap grid increment in mm (`0` = Free 1 mm; absent: default 6"). */
    readonly gridMm?: number
  } = {},
): DrawingPlacement {
  const mapping = vop.mapping
  if (mapping.modelReason) return { ok: false, reason: mapping.modelReason }
  const levels = levelsOf(model)
  if (levels.length === 0) return { ok: false, reason: 'This model has no levels yet; add a level before placing parts.' }
  if (mapping.kind === 'plan') {
    const level = viewModelLevel(model, vop.view.props?.level, vop.view.props?.levelElevationMm) ?? levels.find((l) => Math.abs(l.elevationMm - mapping.floorMm) < 1)
    if (!level) return { ok: false, reason: `This plan's level (${vop.view.props?.level ?? 'none'}) isn't in the model; set the view's level in View properties.` }
    const at = paperToModelPoint(vop, paper, { elevationMm: level.elevationMm + heightMm })
    if (!at) return { ok: false, reason: 'Point inside the view to place it.' }
    if (opts.wallSnap) {
      const hit = nearestPlacementFace(model, level.id, at, opts.linked?.(level.id, at), vop, opts.backgrounds)
      if (hit) {
        return { ok: true, target: {
          levelId: level.id, position: hit.position, offsetMm: Math.round(heightMm),
          rotationDeg: hit.rotationDeg, host: hit.host,
          where: `On ${level.name}, ${feetInches(heightMm)} up, flush on ${hit.label} (Shift: free placement)`,
        } }
      }
    }
    // A mounting plane on this level under the pointer is where the part goes (Shift: the level instead).
    const stepMm = opts.gridMm ?? GRID_MM
    const under = opts.ignorePlanes ? null : mountingPlaneUnder(model, (mm) => paperToModelPoint(vop, paper, { elevationMm: mm }), new Set([level.id]))
    if (under) {
      const onPlane = snapPoint(under.point, snapTargets(model, level.id), null, frame, null, stepMm)
      return {
        ok: true,
        target: { levelId: level.id, position: onPlane.point, offsetMm: Math.round(under.plane.heightMm), planeId: under.plane.id, where: `On mounting plane ${under.plane.name}, ${feetInches(under.plane.heightMm)} up, ${snapHint(onPlane).toLowerCase()} (Shift: on ${level.name} instead)` },
      }
    }
    const snapped = snapPoint({ x: at.x, y: at.y }, snapTargets(model, level.id), null, frame, opts.linked?.(level.id, { x: at.x, y: at.y }) ?? null, stepMm)
    return { ok: true, target: { levelId: level.id, position: snapped.point, offsetMm: Math.round(heightMm), where: `On ${level.name}, ${feetInches(heightMm)} up, ${snapHint(snapped).toLowerCase()}` } }
  }
  if (mapping.kind === 'section') {
    const at = paperToModelPoint(vop, paper, { depthMm: 0 })
    if (!at) return { ok: false, reason: 'Point inside the view to place it.' }
    const below = [...levels].reverse().find((l) => l.elevationMm <= at.z + 1) ?? levels[0]
    if (!below) return { ok: false, reason: 'This model has no levels yet; add a level before placing parts.' }
    const offsetMm = Math.round((at.z - below.elevationMm) / 25.4) * 25.4
    return { ok: true, target: { levelId: below.id, position: { x: Math.round(at.x), y: Math.round(at.y) }, offsetMm: Math.round(offsetMm), where: `On ${below.name}, ${feetInches(offsetMm)} up, on the section's cut line` } }
  }
  return { ok: false, reason: 'Parts are placed in a plan or a section; this view has no model point under the pointer.' }
}

/** What is being placed: a new part of a type, or a part that exists and isn't placed yet. */
export type DrawingPlacementSpec =
  | { readonly kind: 'new'; readonly typeId: string; readonly definition: PartTypeDefinition; readonly inModel: boolean; readonly heightMm: number; readonly rotationDeg: number }
  | { readonly kind: 'planned'; readonly partId: string; readonly label: string; readonly heightMm: number; readonly rotationDeg: number }

/** The one command a click on the drawing sends. The new part's id is chosen once per click by the caller. */
export function drawingPlacementCommand(spec: DrawingPlacementSpec, target: DrawingPlacementTarget, newPartId: string): Command {
  const rotationDeg = target.rotationDeg ?? spec.rotationDeg
  if (spec.kind === 'planned') {
    return { type: 'place_planned_part', partId: spec.partId, levelId: target.levelId, position: target.position, ...(target.planeId ? { planeId: target.planeId } : { offsetMm: target.offsetMm }), ...(target.host ? { host: target.host } : {}), rotationDeg }
  }
  return {
    type: 'place_part',
    partId: newPartId,
    typeId: spec.typeId,
    ...(spec.inModel ? {} : { partType: spec.definition }),
    levelId: target.levelId,
    position: target.position,
    ...(target.planeId ? { planeId: target.planeId } : { offsetMm: target.offsetMm }),
    ...(target.host ? { host: target.host } : {}),
    rotationDeg,
  }
}
