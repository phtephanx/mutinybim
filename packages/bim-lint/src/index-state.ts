import { elementLevel, elementsOfKind, elementValues, faceExtent, faceHoldsUp, hostedIds, hostIdOf, hostVoidRow, linksOf, modelLevels, normalizeLevelName, recordsOfKinds, spaceLabel, surfaceFaceKinds, surfaceFaceRow, type BimElement, type Component, type ModelState, type RunPoint, type SurfaceFaceRole, type Vec2 } from "@permitzip/bim-kernel";
import { clearanceReach } from "./clearance-reach";
import { aabbOfPoints, boxConvex, p3, prismConvex, type Aabb, type Convex, type PairMeasure } from "./geometry/convex";
import { convexHull2, elementName, elementShape, hasFlatSides, levelElevation, placedFloor, type BodyRole } from "./shapes";
import { UniformGrid } from "./spatial/grid";
import type { LinkedElement, LinkedKind, LinkedModelIndex, LinkedRef } from "./types";

/**
 * What the engine keeps between edits: a body per element (ours and linked)
 * in one broad-phase grid, the surfaces equipment can stand on or be inside
 * (slabs, roofs, decks, spaces, rooms) in a second grid, which run elements belong
 * to each system, and the clash measurements already made. `apply` updates
 * only the elements an edit changed.
 *
 * Per body only a box (in the grid's typed array) and a few small fields are
 * kept; solids for the narrow phase are rebuilt from the element on demand
 * (with a small cache), so a 350k-body index stays within its memory budget.
 */

type Elements = ModelState["elements"];

const EMPTY_ID_SET: ReadonlySet<string> = new Set();

export type BodyKind = BodyRole | "linked_obstacle" | "linked_other";

export interface BodyRecord {
  readonly slot: number;
  readonly key: string;
  /** Our element id, or null for a linked element. */
  readonly elementId: string | null;
  readonly linked: LinkedRef | null;
  readonly linkedKind: LinkedKind | null;
  readonly trianglesMm?: readonly number[];
  readonly kind: BodyKind;
  readonly box: Aabb;
  /** A duct or pipe running (nearly) plumb: a riser through a floor is expected, not a clash with the slab. */
  readonly plumb: boolean;
  /** A level name when the element's height is assumed: compared only with bodies of the same name (or with known heights). */
  readonly layer: string | null;
  pieces(): readonly Convex[];
}

export interface Surface {
  readonly key: string;
  readonly elementId: string | null;
  readonly linked: LinkedRef | null;
  readonly name: string;
  readonly kind: "slab" | "roof" | "space" | "room";
  readonly outline: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  readonly bottom: number;
  readonly top: number;
  readonly level: string | null;
  /**
   * Set for one of our own elements read through its `kernel.surface_face`
   * row (an add-on's roof or deck): its role. `bottom` and `top` are then the
   * range over its whole footprint; a point query reads its faces at the point.
   */
  readonly faceRole?: SurfaceFaceRole;
}

/**
 * Whether a surface holds up what stands at `z` (within `tol`): a room or
 * space from its floor, one of our roofs or decks by its face row's rule
 * (`faceHoldsUp`: a roof from its underside up, as `surfacesAt` reads it),
 * anything else from its top. Read a point's surface (`surfacesAt`) for a
 * sloped roof's faces there.
 */
export function surfaceHoldsUp(s: Surface, z: number, tol: number): boolean {
  if (s.kind === "room" || s.kind === "space") return s.bottom <= z + tol;
  if (s.faceRole) return faceHoldsUp(s.faceRole, { top: s.top, underside: s.bottom }, z, tol);
  return s.top <= z + tol;
}

/** Linked kinds other work has to clear. Spaces, openings, doors, windows and furniture are not clash obstacles. */
const LINKED_OBSTACLES: ReadonlySet<LinkedKind> = new Set(["slab", "roof", "wall", "column", "beam", "stair", "covering", "mep"]);
const NATIVE_SURFACE_KINDS = new Set(["slab", "room", "space"]);

/** Kinds whose faces are read through their face row (an add-on's roof or deck); native surfaces are indexed separately, ceilings are not surfaces here. */
function facedSurfaceKinds(): readonly string[] {
  return surfaceFaceKinds().filter((k) => !NATIVE_SURFACE_KINDS.has(k) && surfaceFaceRow(k)?.role !== "ceiling");
}

const ROOM_HEIGHT_MM = 3048;
const KINDS: readonly BodyKind[] = ["mep", "equipment", "architecture", "structure", "linked_obstacle", "linked_other", "roof"];
const KIND_CODE = new Map<BodyKind, number>(KINDS.map((k, i) => [k, i]));
const PIECE_CACHE_MAX = 4096;
/** Kinds whose body or surface height comes from their level id. */
const LEVEL_ID_KINDS = ["run_segment", "run_fitting", "part", "space"] as const;
/** Kinds whose body or surface can take its height from the partition's level name. */
const LEVEL_NAME_KINDS = ["duct_segment", "equipment", "wall", "column", "beam", "slab", "component", "room"] as const;
const PAIR_CACHE_MAX = 200_000;

/** Travel close enough to straight up or down to count as a riser (wider than the kernel's own plumb test, so no riser is missed). */
function nearPlumb(d: RunPoint): boolean {
  return Math.hypot(d.x, d.y) < 0.15 * Math.abs(d.z);
}

/** The runs and fittings joined to a run, fitting or placed part at its ports; none for anything else. */
function joinedRunIds(el: BimElement | undefined): string[] {
  return el?.kind === "run_segment" || el?.kind === "run_fitting" || el?.kind === "part" ? linksOf(el).map(([, joined]) => joined.elementId as string) : [];
}

function hullOf(e: LinkedElement): Array<{ x: number; y: number }> {
  if (e.hull && e.hull.length >= 6) {
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i + 1 < e.hull.length; i += 2) pts.push({ x: e.hull[i] as number, y: e.hull[i + 1] as number });
    return pts;
  }
  const [x0, y0, , x1, y1] = e.box;
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

/** One body as the rules read it. A class, so `pieces` is a prototype method rather than a closure per record. */
class Body implements BodyRecord {
  constructor(
    private readonly state: IndexState,
    readonly slot: number,
    readonly key: string,
    readonly elementId: string | null,
    readonly linked: LinkedRef | null,
    readonly linkedKind: LinkedKind | null,
    readonly kind: BodyKind,
    readonly box: Aabb,
    readonly plumb: boolean,
    readonly layer: string | null,
    readonly trianglesMm?: readonly number[],
  ) {}

  pieces(): readonly Convex[] {
    return this.state.piecesAt(this.slot);
  }
}

type LinkedSurfaceKind = "slab" | "roof" | "space";

function isLinkedSurfaceKind(kind: LinkedKind): kind is LinkedSurfaceKind {
  return kind === "slab" || kind === "roof" || kind === "space";
}

/** A linked slab, roof or space read from its element when asked for; the outline is built once per read. */
class LinkedSurface implements Surface {
  private hull: Array<{ x: number; y: number }> | null = null;

  constructor(
    private readonly model: LinkedModelIndex,
    private readonly e: LinkedElement,
    readonly kind: LinkedSurfaceKind,
  ) {}

  get key(): string {
    return `linked:${this.model.modelId}:${this.e.globalId}`;
  }

  get elementId(): null {
    return null;
  }

  get linked(): LinkedRef {
    return { modelId: this.model.modelId, globalId: this.e.globalId, name: this.e.name, ifcClass: this.e.ifcClass };
  }

  get name(): string {
    return this.e.name || this.e.ifcClass;
  }

  get outline(): ReadonlyArray<{ readonly x: number; readonly y: number }> {
    this.hull ??= convexHull2(hullOf(this.e));
    return this.hull;
  }

  get bottom(): number {
    return this.e.box[2];
  }

  get top(): number {
    return this.e.box[5];
  }

  get level(): string | null {
    return this.e.storey;
  }
}

export function pointInPolygon(x: number, y: number, poly: ReadonlyArray<{ readonly x: number; readonly y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as { x: number; y: number };
    const b = poly[j] as { x: number; y: number };
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Elements indexed between two pauses of `buildSteps`: a few milliseconds of ordinary parts. */
const ELEMENTS_PER_STEP = 32;

export class IndexState {
  readonly grid = new UniformGrid();
  readonly surfaceGrid = new UniformGrid(3048);
  /** Lazy, plan-only: these records have no clash bodies and must not enter that grid. */
  private componentPlan: { grid: UniformGrid; slots: Map<string, number>; ids: string[]; free: number[] } | null = null;
  /** Where each part's clearance zones reach in plan (clearance-reach.ts), apart from its body: owners an edit far away can touch. */
  private readonly reachGrid = new UniformGrid();
  private readonly reachSlotOf = new Map<string, number>();
  private readonly reachKeyOf: Array<string | null> = [];
  private readonly reachFree: number[] = [];
  /** Owners with a travel of no proven reach: every obstacle edit reruns them. */
  private readonly unboundedOwners = new Set<string>();
  // Per slot.
  private keyOf: Array<string | null> = [];
  private kindOf = new Uint8Array(1024);
  private plumbOf = new Uint8Array(1024);
  /** The body's layer at a slot, as a code into `layerNames` (0: none). */
  private layerOf = new Uint16Array(1024);
  private readonly layerNames: Array<string | null> = [null];
  private readonly layerCodes = new Map<string, number>();
  private linkedModelOf = new Int32Array(1024).fill(-1);
  private linkedIdxOf = new Int32Array(1024);
  /** Our element's kind at a slot, as a code into `kindNames` (0: none). */
  private elementKindOf = new Uint16Array(1024);
  private readonly kindNames: string[] = [""];
  private readonly kindCodes = new Map<string, number>();
  private readonly slotOf = new Map<string, number>();
  private readonly free: number[] = [];
  private linkedModels: readonly LinkedModelIndex[] = [];
  private readonly pieceCache = new Map<number, readonly Convex[]>();
  // Surfaces: ours as records; linked ones as (model, element) per slot, read on demand.
  private readonly surfaces: Array<Surface | undefined> = [];
  private surfaceLinkedModelOf = new Int32Array(1024).fill(-1);
  private surfaceLinkedIdxOf = new Int32Array(1024);
  private readonly surfaceSlotOf = new Map<string, number>();
  private readonly surfaceFree: number[] = [];
  // Systems, types, and ceilings.
  private readonly systems = new Map<string, Set<string>>();
  private readonly systemOf = new Map<string, string>();
  /** Type ID (`part_type` or `element_type`) -> active element IDs referencing it via `typeId`. */
  private readonly byTypeId = new Map<string, Set<string>>();
  private readonly typeOf = new Map<string, string>();
  private readonly ceilings = new Set<string>();
  private readonly wallsByEndTarget = new Map<string, Set<string>>();
  private levelElevations = new Map<string, number>();
  // Clash measurements, by pair and the far distance they were measured to.
  private readonly pairs = new Map<string, PairMeasure>();
  private readonly pairsOf = new Map<string, Set<string>>();
  private bulkDepth = 0;

  constructor(private elements: Elements) {}

  get model(): Elements {
    return this.elements;
  }

  private ensure(slot: number): void {
    if (slot < this.kindOf.length) return;
    let n = this.kindOf.length;
    while (n <= slot) n *= 2;
    const grow8 = (a: Uint8Array) => {
      const b = new Uint8Array(n);
      b.set(a);
      return b;
    };
    this.kindOf = grow8(this.kindOf);
    this.plumbOf = grow8(this.plumbOf);
    const lm = new Int32Array(n).fill(-1);
    lm.set(this.linkedModelOf);
    this.linkedModelOf = lm;
    const li = new Int32Array(n);
    li.set(this.linkedIdxOf);
    this.linkedIdxOf = li;
    const ek = new Uint16Array(n);
    ek.set(this.elementKindOf);
    this.elementKindOf = ek;
    const ly = new Uint16Array(n);
    ly.set(this.layerOf);
    this.layerOf = ly;
  }

  body(key: string): BodyRecord | undefined {
    const slot = this.slotOf.get(key);
    return slot === undefined ? undefined : this.bodyAt(slot);
  }

  /** True when `key` has a body in the grid (what `body(key)` would return), with no record built. */
  hasBody(key: string): boolean {
    const slot = this.slotOf.get(key);
    return slot !== undefined && this.grid.has(slot);
  }

  bodyAt(slot: number, includeLinked = true): BodyRecord | undefined {
    const box = this.grid.box(slot);
    if (!box) return undefined;
    const m = this.linkedModelOf[slot] ?? -1;
    if (m >= 0 && !includeLinked) return undefined;
    const linkedEl = m >= 0 ? this.linkedModels[m]?.elements[this.linkedIdxOf[slot] ?? 0] : undefined;
    const linkedModel = m >= 0 ? this.linkedModels[m] : undefined;
    const elementId = m >= 0 ? null : (this.keyOf[slot] ?? null);
    return new Body(
      this,
      slot,
      elementId ?? `linked:${linkedModel?.modelId ?? ""}:${linkedEl?.globalId ?? ""}`,
      elementId,
      linkedEl && linkedModel ? { modelId: linkedModel.modelId, globalId: linkedEl.globalId, name: linkedEl.name, ifcClass: linkedEl.ifcClass } : null,
      linkedEl?.kind ?? null,
      KINDS[this.kindOf[slot] ?? 0] as BodyKind,
      box,
      this.plumbOf[slot] === 1,
      this.layerNames[this.layerOf[slot] ?? 0] ?? null,
      linkedEl?.trianglesMm,
    );
  }

  /** The body's name as "what's here" lists it: ours by `elementName`, a linked one by its name or class. Builds no record. */
  labelAt(slot: number, elements: Elements): string {
    const m = this.linkedModelOf[slot] ?? -1;
    if (m < 0) {
      const id = this.keyOf[slot] ?? null;
      if (id) return elementName(elements, elements[id] as BimElement);
      return id ?? "linked::";
    }
    const model = this.linkedModels[m];
    const e = model?.elements[this.linkedIdxOf[slot] ?? 0];
    if (e && model) return `${e.name || e.ifcClass} (linked)`;
    return `linked:${model?.modelId ?? ""}:${e?.globalId ?? ""}`;
  }

  /** Our element id at a slot; null for a linked body or an empty slot. Builds no record. */
  elementIdAt(slot: number): string | null {
    return (this.linkedModelOf[slot] ?? -1) >= 0 ? null : (this.keyOf[slot] ?? null);
  }

  /** A linked body's kind at a slot; null for ours or an empty slot. Builds no record. */
  linkedKindAt(slot: number): LinkedKind | null {
    const m = this.linkedModelOf[slot] ?? -1;
    return m >= 0 ? (this.linkedModels[m]?.elements[this.linkedIdxOf[slot] ?? 0]?.kind ?? null) : null;
  }

  /** Our element's kind at a slot; null for a linked body or an empty slot. */
  elementKindAt(slot: number): string | null {
    return this.kindNames[this.elementKindOf[slot] ?? 0] || null;
  }

  private kindCode(kind: string): number {
    let code = this.kindCodes.get(kind);
    if (code === undefined) {
      code = this.kindNames.length;
      this.kindNames.push(kind);
      this.kindCodes.set(kind, code);
    }
    return code;
  }

  private layerCode(layer: string | null): number {
    if (layer === null) return 0;
    let code = this.layerCodes.get(layer);
    if (code === undefined) {
      code = this.layerNames.length;
      if (code > 0xffff) throw new Error("The lint index holds at most 65,535 level names; this model names more");
      this.layerNames.push(layer);
      this.layerCodes.set(layer, code);
    }
    return code;
  }

  slotOfKey(key: string): number | undefined {
    return this.slotOf.get(key);
  }

  /** Slots of clash candidates near a box (see obstaclesNear), with no records built. */
  obstacleSlotsNear(box: Aabb): number[] {
    const other = KIND_CODE.get("linked_other");
    const slots = this.grid.query(box);
    let n = 0;
    for (const slot of slots) if (this.kindOf[slot] !== other) slots[n++] = slot;
    slots.length = n;
    return slots;
  }

  componentsNear(min: Vec2, max: Vec2): Component[] {
    if (!this.componentPlan) {
      const grid = new UniformGrid();
      this.componentPlan = { grid, slots: new Map(), ids: [], free: [] };
      grid.beginBulk();
      for (const component of elementsOfKind(this.elements, "component")) this.updateComponent(component.id, component);
      grid.endBulk();
    }
    const { grid, ids } = this.componentPlan;
    const out: Component[] = [];
    for (const slot of grid.query({ min: p3(min.x, min.y, 0), max: p3(max.x, max.y, 0) })) {
      const c = this.elements[ids[slot]!];
      if (c?.kind === "component") out.push(c);
    }
    return out;
  }

  private updateComponent(id: string, next: BimElement | undefined): void {
    if (!this.componentPlan) return;
    const { grid, slots, ids, free } = this.componentPlan;
    let slot = slots.get(id);
    if (next?.kind !== "component") {
      if (slot !== undefined) {
        grid.remove(slot);
        slots.delete(id);
        free.push(slot);
      }
      return;
    }
    if (slot === undefined) {
      slot = free.pop() ?? ids.length;
      slots.set(id, slot);
      ids[slot] = id;
    }
    // Half the diagonal covers the outline under any rotation.
    const r = Math.hypot(next.size.x, next.size.y) / 2;
    const { x, y } = next.position;
    grid.insert(slot, { min: p3(x - r, y - r, 0), max: p3(x + r, y + r, 0) });
  }

  /** The narrow-phase solids of the body at a slot (cached). */
  piecesAt(slot: number): readonly Convex[] {
    const known = this.pieceCache.get(slot);
    if (known) return known;
    let pieces: readonly Convex[] = [];
    const m = this.linkedModelOf[slot] ?? -1;
    if (m >= 0) {
      const e = this.linkedModels[m]?.elements[this.linkedIdxOf[slot] ?? 0];
      if (e) {
        const [x0, y0, z0, x1, y1, z1] = e.box;
        pieces = e.hull && e.hull.length >= 6 ? [prismConvex(convexHull2(hullOf(e)), z0, z1)] : [boxConvex({ min: p3(x0, y0, z0), max: p3(x1, y1, z1) })];
      }
    } else {
      const id = this.keyOf[slot];
      const el = id ? this.elements[id] : undefined;
      const shape = el ? elementShape(this.elements, el, (n) => this.elevationOfLevel(n)) : null;
      pieces = shape ? shape.pieces() : [];
    }
    if (this.pieceCache.size >= PIECE_CACHE_MAX) {
      const oldest = this.pieceCache.keys().next();
      if (!oldest.done) this.pieceCache.delete(oldest.value);
    }
    this.pieceCache.set(slot, pieces);
    return pieces;
  }

  /** Clash candidates near a box: our bodies and linked obstacles, never linked spaces, openings or furniture. Filtered before any record is built. */
  obstaclesNear(box: Aabb): BodyRecord[] {
    const out: BodyRecord[] = [];
    for (const slot of this.obstacleSlotsNear(box)) {
      const b = this.bodyAt(slot);
      if (b) out.push(b);
    }
    return out;
  }

  surfaceAt(slot: number, includeLinked = true): Surface | undefined {
    const own = this.surfaces[slot];
    if (own || !includeLinked) return own;
    const m = this.surfaceLinkedModelOf[slot] ?? -1;
    if (m < 0) return undefined;
    const model = this.linkedModels[m];
    const e = model?.elements[this.surfaceLinkedIdxOf[slot] ?? 0];
    return model && e && isLinkedSurfaceKind(e.kind) ? new LinkedSurface(model, e, e.kind) : undefined;
  }

  hasNativeCeilings(): boolean {
    return this.ceilings.size > 0;
  }

  nativeCeilings(): string[] {
    return [...this.ceilings];
  }

  systemMembers(systemId: string): readonly string[] {
    return [...(this.systems.get(systemId) ?? [])].sort();
  }

  elevationOfLevel(name: string): number | null {
    return this.levelElevations.get(name) ?? this.levelElevations.get(`~${normalizeLevelName(name)}`) ?? null;
  }

  // ---- clash measurement cache

  pair(a: string, b: string, far: number): PairMeasure | undefined {
    return this.pairs.get(a < b ? `${a}|${b}|${far}` : `${b}|${a}|${far}`);
  }

  setPair(a: string, b: string, far: number, m: PairMeasure): void {
    if (this.pairs.size >= PAIR_CACHE_MAX) this.clearPairs();
    const key = a < b ? `${a}|${b}|${far}` : `${b}|${a}|${far}`;
    this.pairs.set(key, m);
    for (const id of [a, b]) {
      const set = this.pairsOf.get(id) ?? new Set<string>();
      set.add(key);
      this.pairsOf.set(id, set);
    }
  }

  private forgetPairs(id: string): void {
    const keys = this.pairsOf.get(id);
    if (!keys) return;
    for (const k of keys) this.pairs.delete(k);
    this.pairsOf.delete(id);
  }

  private clearPairs(): void {
    this.pairs.clear();
    this.pairsOf.clear();
  }

  private elevationsIn(elements: Elements): Map<string, number> {
    const map = new Map<string, number>();
    for (const l of modelLevels({ elements })) {
      map.set(l.name, l.elevationMm);
      map.set(`~${normalizeLevelName(l.name)}`, l.elevationMm);
    }
    return map;
  }

  /** Index every element of the model. */
  buildAll(): void {
    const steps = this.buildSteps();
    while (!steps.next().done);
  }

  /** `buildAll` in small steps, for a caller that must let other work in between. Nothing may read the index before the last one. */
  *buildSteps(): Generator<void, void> {
    this.beginBulk();
    try {
      this.levelElevations = this.elevationsIn(this.elements);
      let n = 0;
      for (const el of elementValues(this.elements)) {
        if (++n % ELEMENTS_PER_STEP === 0) yield;
        this.indexEndAttachments(el, true);
        this.put(el);
      }
    } finally {
      this.endBulk();
    }
  }

  /** Include both directions in edit scope and cache invalidation. Wall
   * openings depend on their host. A faceted roof's solid depends on each
   * hosted cut, including the old host when a hatch moves or is deleted. */
  withHostedOpenings(ids: readonly string[], prev: Elements, next: Elements): readonly string[] {
    let out: Set<string> | undefined;
    for (const data of [prev, next]) {
      for (const id of ids) {
        const el = data[id];
        if (!el) continue;
        if (el.kind === "wall") {
          for (const child of hostedIds(data, id)) {
            if (data[child]?.kind === "opening") (out ??= new Set(ids)).add(child);
          }
        }
        const hostId = hostIdOf(el);
        if (!hostId || !hostVoidRow(el.kind)) continue;
        const host = data[hostId];
        if (host && surfaceFaceRow(host.kind)?.role === "roof") (out ??= new Set(ids)).add(hostId);
      }
    }
    return out ? [...out] : ids;
  }

  /** The model moved to `next` with only `changedIds` changed or removed. */
  apply(next: Elements, changedIds: Iterable<string>): void {
    const prev = this.elements;
    const ids = this.withHostedOpenings([...changedIds], prev, next);
    const kindChanged = (kind: BimElement["kind"]) => ids.some((id) => prev[id]?.kind === kind || next[id]?.kind === kind);
    this.elements = next;
    if (kindChanged("level")) {
      // A level edit moves what stands on that level: re-read only the bodies and surfaces whose height it gives.
      const before = this.levelElevations;
      this.levelElevations = this.elevationsIn(next);
      for (const el of this.levelDependents(prev, next, ids, before, this.levelElevations)) {
        this.forgetPairs(el.id);
        this.put(el);
      }
    }
    if (kindChanged("part_type") || kindChanged("element_type")) {
      // A body or clearance can read its type's values (a part type's geometry/sweep or an element type's size/section):
      // re-read only the indexed instances of each changed type (O(instances of type), never a full-model scan).
      const changed = new Set(ids);
      for (const id of ids) {
        const kind = prev[id]?.kind ?? next[id]?.kind;
        if (kind !== "part_type" && kind !== "element_type") continue;
        const dependents = this.byTypeId.get(id);
        if (!dependents) continue;
        for (const instId of [...dependents]) {
          if (changed.has(instId)) continue;
          this.forgetPairs(instId);
          const el = next[instId];
          if (el) this.put(el);
          else this.drop(instId);
        }
      }
    }
    if (kindChanged("run_segment") || kindChanged("run_fitting") || kindChanged("part") || kindChanged("part_type")) {
      // A riser's flat-sided section is turned by what it joins. Its box holds it at any turn, so only its solids and measurements are read again.
      for (const id of this.turnDependents(prev, next, ids)) {
        this.forgetPairs(id);
        const fitting = next[id];
        // A bend can reach farther around a corner when the riser turns.
        if (fitting?.kind === "run_fitting" && fitting.fittingType === "elbow") {
          this.put(fitting);
          continue;
        }
        const slot = this.slotOf.get(id);
        if (slot !== undefined) this.pieceCache.delete(slot);
      }
    }
    for (const id of ids) {
      this.forgetPairs(id);
      const el = next[id];
      this.indexEndAttachments(prev[id], false);
      this.indexEndAttachments(el, true);
      if (prev[id]?.kind === "component" || el?.kind === "component") this.updateComponent(id, el);
      if (el) this.put(el);
      else this.drop(id);
    }
  }

  /**
   * Elements not among `ids` whose body or surface height a level edit
   * changes: runs, parts, slabs and components on a level id whose elevation moved,
   * elements whose partition's level name now resolves to another height,
   * and the doors and windows in walls among them.
   * Read from the kind index over the kinds that take a height from a level.
   */
  levelDependents(prev: Elements, next: Elements, ids: readonly string[], before = this.levelElevations, after = this.elevationsIn(next)): BimElement[] {
    const movedIds = new Set<string>();
    for (const id of ids) {
      const a = prev[id];
      const b = next[id];
      const oldElevation = a?.kind === "level" ? a.elevationMm : null;
      const newElevation = b?.kind === "level" ? b.elevationMm : null;
      if (oldElevation !== newElevation) movedIds.add(id);
    }
    const resolved = new Map<string, boolean>();
    const nameMoved = (name: string): boolean => {
      let moved = resolved.get(name);
      if (moved === undefined) {
        const was = before.get(name) ?? before.get(`~${normalizeLevelName(name)}`) ?? null;
        const now = after.get(name) ?? after.get(`~${normalizeLevelName(name)}`) ?? null;
        moved = was !== now;
        resolved.set(name, moved);
      }
      return moved;
    };
    const changed = new Set(ids);
    const out: BimElement[] = [];
    if (movedIds.size > 0) for (const el of elementsOfKind(next, ...LEVEL_ID_KINDS)) if (!changed.has(el.id) && el.levelId && movedIds.has(el.levelId)) out.push(el);
    for (const el of elementsOfKind(next, ...LEVEL_NAME_KINDS)) {
      if (changed.has(el.id)) continue;
      const name = el.partition?.level;
      // A slab, column, beam or component stands on its placement's level first, whatever its partition says.
      const placedOn = el.kind === "slab" || el.kind === "column" || el.kind === "beam" || el.kind === "component" ? el.placement?.levelId : undefined;
      if ((placedOn && movedIds.has(placedOn)) || (name && nameMoved(name))) out.push(el);
    }
    // An add-on's roof or deck stands on its level (its datum plus base offset).
    for (const el of recordsOfKinds(next, facedSurfaceKinds())) {
      if (changed.has(el.id)) continue;
      const levelId = elementLevel(next, el)?.id;
      const name = el.partition?.level;
      if ((levelId && movedIds.has(levelId)) || (name && nameMoved(name))) out.push(el);
    }
    // A door or window stands where its host wall does.
    for (const el of out) {
      if (el.kind !== "wall") continue;
      for (const id of hostedIds(next, el.id)) {
        const opening = next[id];
        if (opening?.kind === "opening" && !changed.has(id)) out.push(opening);
      }
    }
    return out;
  }

  /**
   * Runs and fittings not among `ids` whose clash solid a changed run, fitting or part opening can turn. A plumb flat-sided run takes
   * its width axis from what it joins (`segmentWidthAxis`: the elbow into it, the riser it continues), and a fitting's
   * plumb port takes it from the riser there. The walk follows links from each changed port through risers
   * and fittings and stops at level duct, which is turned by nothing. Each element is visited once per edit.
   */
  private turnDependents(prev: Elements, next: Elements, ids: readonly string[]): string[] {
    const changed = new Set(ids);
    const queue: string[] = [];
    for (const id of ids) {
      queue.push(...joinedRunIds(prev[id]), ...joinedRunIds(next[id]));
      // The opening's orientation can change on the instance or on its shared type.
      if (prev[id]?.kind === "part_type" || next[id]?.kind === "part_type") {
        for (const instance of this.instancesOfType(id)) queue.push(...joinedRunIds(next[instance]));
      }
    }
    const seen = new Set<string>();
    const out: string[] = [];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      const el = next[id];
      if (el?.kind === "run_segment") {
        if (!nearPlumb({ x: el.end.x - el.start.x, y: el.end.y - el.start.y, z: el.end.z - el.start.z })) continue;
        if (!changed.has(id) && hasFlatSides(el.size)) out.push(id);
      } else if (el?.kind === "run_fitting") {
        if (!changed.has(id) && el.ports.some((port) => hasFlatSides(port.size) && nearPlumb(port.direction))) out.push(id);
      } else {
        continue;
      }
      queue.push(...joinedRunIds(el));
    }
    return out;
  }

  /** Active element IDs referencing `typeId` (`part_type` or `element_type`), in O(1) lookup. */
  instancesOfType(typeId: string): ReadonlySet<string> {
    return this.byTypeId.get(typeId) ?? EMPTY_ID_SET;
  }

  private put(el: BimElement): void {
    const id = el.id as string;
    this.putReach(el);
    this.trackSystem(el);
    this.trackType(el);
    this.putSurface(el);
    if (el.kind === "component" && el.category === "ceiling") this.ceilings.add(id);
    else this.ceilings.delete(id);
    const shape = elementShape(this.elements, el, (n) => this.elevationOfLevel(n));
    if (!shape) {
      this.dropBody(id);
      return;
    }
    let slot = this.slotOf.get(id);
    if (slot === undefined) {
      slot = this.free.pop() ?? this.keyOf.length;
      this.slotOf.set(id, slot);
    }
    this.ensure(slot);
    this.keyOf[slot] = id;
    this.kindOf[slot] = KIND_CODE.get(shape.role) ?? 0;
    this.plumbOf[slot] = el.kind === "run_segment" && nearPlumb({ x: el.end.x - el.start.x, y: el.end.y - el.start.y, z: el.end.z - el.start.z }) ? 1 : 0;
    this.layerOf[slot] = this.layerCode(shape.layer ?? null);
    this.linkedModelOf[slot] = -1;
    this.elementKindOf[slot] = this.kindCode(el.kind);
    this.pieceCache.delete(slot);
    this.grid.insert(slot, shape.box);
  }

  private drop(id: string): void {
    this.dropReach(id);
    this.dropBody(id);
    this.dropSurface(id);
    this.ceilings.delete(id);
    const sys = this.systemOf.get(id);
    if (sys) this.systems.get(sys)?.delete(id);
    this.systemOf.delete(id);
    const prevType = this.typeOf.get(id);
    if (prevType) {
      const set = this.byTypeId.get(prevType);
      set?.delete(id);
      if (set?.size === 0) this.byTypeId.delete(prevType);
    }
    this.typeOf.delete(id);
  }

  private trackType(el: BimElement): void {
    const id = el.id as string;
    const before = this.typeOf.get(id);
    const raw = "typeId" in el ? (el as { readonly typeId?: unknown }).typeId : undefined;
    const now = typeof raw === "string" && raw.length > 0 ? raw : undefined;
    if (before === now) return;
    if (before) {
      const set = this.byTypeId.get(before);
      set?.delete(id);
      if (set?.size === 0) this.byTypeId.delete(before);
    }
    if (now) {
      let set = this.byTypeId.get(now);
      if (!set) {
        set = new Set();
        this.byTypeId.set(now, set);
      }
      set.add(id);
      this.typeOf.set(id, now);
    } else {
      this.typeOf.delete(id);
    }
  }

  /** Owners can be arbitrarily far from the intended wall after it moves or disappears. */
  *wallsAttachedTo(targetIds: readonly string[]): Iterable<BimElement> {
    const seen = new Set<string>();
    for (const id of targetIds) {
      const owners = this.wallsByEndTarget.get(id);
      if (!owners) continue;
      for (const ownerId of owners) {
        const owner = this.elements[ownerId];
        if (!owner || seen.has(ownerId)) continue;
        seen.add(ownerId);
        yield owner;
      }
    }
  }

  private indexEndAttachments(el: BimElement | undefined, add: boolean): void {
    if (el?.kind !== "wall" || !el.endAttachments) return;
    for (const end of ["start", "end"] as const) {
      const target = el.endAttachments[end]?.wallId;
      if (!target) continue;
      const owners = this.wallsByEndTarget.get(target);
      if (add) {
        if (owners) owners.add(el.id);
        else this.wallsByEndTarget.set(target, new Set([el.id]));
      } else if (owners) {
        owners.delete(el.id);
        if (!owners.size) this.wallsByEndTarget.delete(target);
      }
    }
  }

  private trackSystem(el: BimElement): void {
    const id = el.id as string;
    const before = this.systemOf.get(id);
    const now = el.kind === "run_segment" || el.kind === "run_fitting" ? (el.systemId as string) : undefined;
    if (before === now) return;
    if (before) this.systems.get(before)?.delete(id);
    if (now) {
      const set = this.systems.get(now) ?? new Set<string>();
      set.add(id);
      this.systems.set(now, set);
      this.systemOf.set(id, now);
    } else {
      this.systemOf.delete(id);
    }
  }

  /**
   * Clearance owners an edit can reach: those whose zones' plan box meets one
   * of these boxes, and those with a travel of no proven reach. Sorted.
   */
  clearanceOwnersReaching(boxes: readonly Aabb[]): string[] {
    const out = new Set<string>(this.unboundedOwners);
    const slots: number[] = [];
    for (const box of boxes) this.reachGrid.query(box, slots);
    for (const slot of slots) {
      const id = this.reachKeyOf[slot];
      if (id) out.add(id);
    }
    return [...out].sort();
  }

  private putReach(el: BimElement): void {
    const reach = el.kind === "part" || el.kind === "opening" ? clearanceReach(this.elements, el) : null;
    const id = el.id as string;
    if (reach?.unbounded) this.unboundedOwners.add(id);
    else this.unboundedOwners.delete(id);
    if (!reach?.box) {
      this.dropReach(id, false);
      return;
    }
    let slot = this.reachSlotOf.get(id);
    if (slot === undefined) {
      slot = this.reachFree.pop() ?? this.reachKeyOf.length;
      this.reachSlotOf.set(id, slot);
    }
    this.reachKeyOf[slot] = id;
    this.reachGrid.insert(slot, reach.box);
  }

  private dropReach(id: string, unbounded = true): void {
    if (unbounded) this.unboundedOwners.delete(id);
    const slot = this.reachSlotOf.get(id);
    if (slot === undefined) return;
    this.reachGrid.remove(slot);
    this.reachKeyOf[slot] = null;
    this.reachSlotOf.delete(id);
    this.reachFree.push(slot);
  }

  private dropBody(key: string): void {
    const slot = this.slotOf.get(key);
    if (slot === undefined) return;
    this.releaseSlot(slot);
    this.slotOf.delete(key);
  }

  private releaseSlot(slot: number): void {
    this.grid.remove(slot);
    this.keyOf[slot] = null;
    this.layerOf[slot] = 0;
    this.linkedModelOf[slot] = -1;
    this.elementKindOf[slot] = 0;
    this.pieceCache.delete(slot);
    this.free.push(slot);
  }

  private putSurface(el: BimElement): void {
    if (!NATIVE_SURFACE_KINDS.has(el.kind)) {
      this.putFacedSurface(el);
      return;
    }
    const id = el.id as string;
    const levelName = el.partition?.level ?? null;
    if (el.kind === "slab" && el.outline.length >= 3) {
      const top = placedFloor(this.elements, el, (name) => this.elevationOfLevel(name)).floorMm;
      this.setSurface({ key: id, elementId: id, linked: null, name: "slab", kind: "slab", outline: el.outline, bottom: top - el.thickness, top, level: levelName });
      return;
    }
    if (el.kind === "room" && el.outline.length >= 3) {
      const bottom = levelName ? (this.elevationOfLevel(levelName) ?? 0) : 0;
      this.setSurface({ key: id, elementId: id, linked: null, name: `room ${[el.number, el.name].filter(Boolean).join(" ")}`.trim(), kind: "room", outline: el.outline, bottom, top: bottom + ROOM_HEIGHT_MM, level: levelName });
      return;
    }
    // Room-backed spaces already have their rooms in the grid. An open boundary
    // keeps its last closed outline for display, not as evidence of coverage.
    if (el.kind === "space" && el.levelId && (el.origin.kind !== "detected" || el.origin.accepted)) {
      const level = this.elements[el.levelId];
      const b = el.bounds;
      if (level?.kind === "level" && (b.kind === "outline" || (b.kind === "bounded" && !b.open)) && b.outline.length >= 3) {
        const bottom = level.elevationMm;
        this.setSurface({ key: id, elementId: id, linked: null, name: `space ${spaceLabel(el)}`, kind: "space",
          outline: b.outline, bottom, top: bottom + (el.ceilingHeightMm ?? el.slabToSlabMm ?? ROOM_HEIGHT_MM), level: level.id });
        return;
      }
    }
    this.dropSurface(id);
  }

  /**
   * An add-on's roof or deck, read through its `kernel.surface_face` row (the
   * rows `surfacesAt` reads): gridded by its footprint and face range, its
   * exact faces read at a point by `surfaceAtPoint`.
   */
  private putFacedSurface(el: BimElement): void {
    const row = surfaceFaceRow(el.kind);
    if (!row || row.role === "ceiling") return;
    const id = el.id as string;
    const extent = faceExtent(row, el, this.elements);
    if (!extent) {
      this.dropSurface(id);
      return;
    }
    const levelName = el.partition?.level ?? null;
    this.setSurface({ key: id, elementId: id, linked: null, name: `${row.label.toLowerCase()} ${id}`, kind: row.role === "roof" ? "roof" : "slab", outline: extent.outline, bottom: extent.underside, top: extent.top, level: levelName, faceRole: row.role });
  }

  /** A surface as it stands at a plan point: a faced roof or deck read there (a sloped roof's height under the point); any other as indexed. */
  surfaceAtPoint(s: Surface, x: number, y: number): Surface {
    if (!s.faceRole || !s.elementId) return s;
    const el = this.elements[s.elementId];
    const row = el ? surfaceFaceRow(el.kind) : null;
    const face = el && row ? row.faceAt(el, this.elements, { x, y }) : null;
    return face ? { ...s, bottom: face.underside, top: face.top } : s;
  }

  private ensureSurface(slot: number): void {
    if (slot < this.surfaceLinkedModelOf.length) return;
    let n = this.surfaceLinkedModelOf.length;
    while (n <= slot) n *= 2;
    const lm = new Int32Array(n).fill(-1);
    lm.set(this.surfaceLinkedModelOf);
    this.surfaceLinkedModelOf = lm;
    const li = new Int32Array(n);
    li.set(this.surfaceLinkedIdxOf);
    this.surfaceLinkedIdxOf = li;
  }

  private setSurface(s: Surface): void {
    let slot = this.surfaceSlotOf.get(s.key);
    if (slot === undefined) {
      slot = this.surfaceFree.pop() ?? this.surfaces.length;
      this.surfaceSlotOf.set(s.key, slot);
    }
    this.ensureSurface(slot);
    this.surfaces[slot] = s;
    this.surfaceLinkedModelOf[slot] = -1;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of s.outline) {
      x0 = Math.min(x0, q.x);
      y0 = Math.min(y0, q.y);
      x1 = Math.max(x1, q.x);
      y1 = Math.max(y1, q.y);
    }
    this.surfaceGrid.insert(slot, { min: p3(x0, y0, s.bottom), max: p3(x1, y1, s.top) });
  }

  /** A linked slab, roof or space: only its (model, element) is kept; `surfaceAt` reads the rest from the element. */
  private setLinkedSurface(mi: number, ei: number, e: LinkedElement): void {
    const slot = this.surfaceFree.pop() ?? this.surfaces.length;
    this.ensureSurface(slot);
    this.surfaces[slot] = undefined;
    this.surfaceLinkedModelOf[slot] = mi;
    this.surfaceLinkedIdxOf[slot] = ei;
    // The plan hull's box is its points' box, so the outline itself is built only when read.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of hullOf(e)) {
      x0 = Math.min(x0, q.x);
      y0 = Math.min(y0, q.y);
      x1 = Math.max(x1, q.x);
      y1 = Math.max(y1, q.y);
    }
    this.surfaceGrid.insert(slot, { min: p3(x0, y0, e.box[2]), max: p3(x1, y1, e.box[5]) });
  }

  private dropSurface(key: string): void {
    const slot = this.surfaceSlotOf.get(key);
    if (slot === undefined) return;
    this.surfaceGrid.remove(slot);
    this.surfaces[slot] = undefined;
    this.surfaceSlotOf.delete(key);
    this.surfaceFree.push(slot);
  }

  /** Replace every linked body and surface with these models' (read-only) elements. */
  setLinked(models: readonly LinkedModelIndex[]): void {
    this.bulkLoad(() => {
      const slots = this.keyOf.length;
      for (let slot = 0; slot < slots; slot++) if ((this.linkedModelOf[slot] ?? -1) >= 0) this.releaseSlot(slot);
      const surfaceSlots = this.surfaces.length;
      for (let slot = 0; slot < surfaceSlots; slot++) {
        if ((this.surfaceLinkedModelOf[slot] ?? -1) < 0) continue;
        this.surfaceGrid.remove(slot);
        this.surfaceLinkedModelOf[slot] = -1;
        this.surfaceFree.push(slot);
      }
      this.clearPairs();
      this.linkedModels = models;
      models.forEach((m, mi) => {
        m.elements.forEach((e, ei) => {
          const slot = this.free.pop() ?? this.keyOf.length;
          this.ensure(slot);
          this.keyOf[slot] = null;
          this.kindOf[slot] = KIND_CODE.get(LINKED_OBSTACLES.has(e.kind) ? "linked_obstacle" : "linked_other") ?? 0;
          this.plumbOf[slot] = 0;
          this.layerOf[slot] = 0;
          this.linkedModelOf[slot] = mi;
          this.linkedIdxOf[slot] = ei;
          this.elementKindOf[slot] = 0;
          const [x0, y0, z0, x1, y1, z1] = e.box;
          this.grid.insert(slot, { min: p3(x0, y0, z0), max: p3(x1, y1, z1) });
          if (isLinkedSurfaceKind(e.kind)) this.setLinkedSurface(mi, ei, e);
        });
      });
    });
  }

  /**
   * Run `load` as one bulk load of both grids (an index build, a linked-model
   * swap): bodies are laid out together at the end, with the same answers as
   * one at a time. Nested calls join the outer load.
   */
  bulkLoad(load: () => void): void {
    this.beginBulk();
    try {
      load();
    } finally {
      this.endBulk();
    }
  }

  private beginBulk(): void {
    this.bulkDepth += 1;
    if (this.bulkDepth > 1) return;
    this.grid.beginBulk();
    this.surfaceGrid.beginBulk();
    this.reachGrid.beginBulk();
  }

  private endBulk(): void {
    this.bulkDepth -= 1;
    if (this.bulkDepth > 0) return;
    this.grid.endBulk();
    this.surfaceGrid.endBulk();
    this.reachGrid.endBulk();
  }

  /** Our element's level elevation (runs and parts carry a level id). */
  levelElevation(levelId: string): number {
    return levelElevation(this.elements, levelId);
  }

  /** Plan box of a point list (views' crops, sheets). */
  static planBox(points: ReadonlyArray<{ readonly x: number; readonly y: number }>, z0: number, z1: number): Aabb {
    const b = aabbOfPoints(points.map((q) => p3(q.x, q.y, 0)));
    return { min: p3(b.min.x, b.min.y, z0), max: p3(b.max.x, b.max.y, z1) };
  }
}
