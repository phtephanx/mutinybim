import { portInfo, type PortRef, lineLikeOf, linkedCopyLine, wallRecessOf, pipeRow, tradeSizeEnvelope, wallBaseAtMm, elementsOfKind, fineLengthText, hostVoidsOf, hostState, isAnalyticalStandIn, isOpeningAccessory, partFootprint, organizationOf, phaseCoversOverlap, lengthText, sizeHeight, sizeWidth, unitSystemOf, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { growAabb, pointsInBand, sharedCentre, type Aabb, type Convex, type P3, type PairMeasure } from "../../geometry/convex";
import { linkedFaceCrossing } from "../../geometry/linked-faces";
import { footprintArea, sharedFootprintArea, type Footprint } from "../../geometry/footprint-overlap";
import { intersectsSlabVoid, measureSlabPair } from "../../geometry/slab-overlap";
import { boxGap, measureBodyPair } from "../../measure-bodies";
import type { BodyRecord } from "../../index-state";
import { clashSize, boreEntries, convexHull2, isHollowBody, partApproximation, levelElevation } from "../../shapes";
import { clip, feet } from "../format";
import type { RuleContext, RuleDef } from "../registry";
import { linkedDrawingRules } from "./linked-drawings";
import { bearsOnThisWall } from "./footprint";
import { bearingContact } from "./bearing-contact";

/**
 * Clashes between solids: ours against ours, ours against linked models.
 * Deterministic geometry with tolerance classes (LINT-CLASH-ENGINE.md):
 *
 * - clash-hard: the solids overlap by more than the tolerance (0.5 in.).
 * - clash-self: the same, between two runs of one system (a duct crossing
 *   itself or its own branch, bug log #21).
 * - clash-soft: closer than the clearance (1 in. between services, 2 in. to
 *   structure and architecture), or overlapping within the tolerance.
 *
 * Elements that meet by design (a link, or both joined to the same fitting
 * or segment) are never a clash, nor are elements whose phases never overlap
 * (one demolished before the other is built: `phasesCoexist`). Placement checks how a unit sits.
 * A body can also intersect a linked roof or slab away from its base.
 * An analytical stand-in (`analytical.stand_in`, the kernel's
 * `isAnalyticalStandIn`) repeats a linked model's element so loads can read
 * it: it is in no pair, on either side. The linked element is the solid.
 *
 * - penetration: a straight run passes through a wall inside an opening that
 *   nothing fills (a wall opening, not a door or window), or ends inside one
 *   (at a louver or a wall cap), or a riser passes through a floor slab.
 *   Listed, not a clash: someone has to sleeve and seal it (#847). A part
 *   seated in such an opening (a unit's wall plenum, a sleeve) meets no wall.
 *   A crossing outside such an opening stays clash-hard; one that clips its
 *   rim says the opening is too small or off-centre.
 *
 * Services and equipment start a clash (`INITIATORS`); architecture and
 * structure are what they are tested against. A part is a service or
 * equipment by its type's category, unless it is building structure (a frame
 * column, a base plate, a brace rod drawn as parts and classed as structure:
 * `partBodyRole`, the kernel's `elementViewCategory`). Such a part is an
 * obstacle like a native column or beam: a duct through it is clash-hard, it
 * is held to the structure clearance, and it starts nothing itself, so
 * standing in a wall or bolting to the next frame piece is not a clash here.
 * Structure against structure belongs to the structural add-on
 * (`struct.member_clash`), which reads members with an axis and ends.
 *
 * A part mounted on a face of its wall meets that wall by design: no soft
 * clash with it, only a hard one when its body passes into the wall
 * beyond a declared one-sided recess. So
 * does a part placed free outside the footprint whose body bears on a
 * wall's outside face (an eave bracket row, a pergola's ledger), as the
 * placement rules read it (`bearsOnThisWall`). A
 * window or door cuts the same void through the wall as an opening nothing
 * fills, so an accessory seated in a window's or door's rough opening (a sill
 * pan, the frame's anchors: the opening's own install) meets no wall either.
 * Anything else there, a run or a part that only stands in the opening (a
 * sleeve across a doorway), goes through the glass or the leaf: still a
 * clash with the wall.
 */

const MM_PER_IN = 25.4;
const INITIATORS = new Set(["mep", "equipment"]);
const OUR_OBSTACLES = new Set(["mep", "equipment", "architecture", "structure"]);

interface PairResult {
  readonly other: BodyRecord;
  readonly measure: PairMeasure;
  readonly clearanceMm: number;
  readonly isStructure: boolean;
  /** Point on a measured linked face, null for a miss, absent when only bounds can be used. */
  readonly linkedFace?: P3 | null;
  readonly clipsHole?: boolean;
  readonly missed?: MissedWallOpening;
  readonly crossing?: NonNullable<ReturnType<typeof openVoidCrossing>>;
}

/** Numerical contact epsilon (mm) so flush tangent faces never false-positive as service hard clashes. */
export const SERVICE_OVERLAP_EPS_MM = 0.1;

/** The same physical fit must not cross a positive tolerance just because
 * the model moved. Two projected world coordinates can lose a few ulps
 * when subtracted. Keep a requested zero tolerance strict. */
function exceedsTolerance(depthMm: number, toleranceMm: number, box: Aabb): boolean {
  if (depthMm <= toleranceMm || toleranceMm === 0) return depthMm > toleranceMm;
  const { min, max } = box;
  const scale = Math.max(1, Math.abs(min.x), Math.abs(min.y), Math.abs(min.z), Math.abs(max.x), Math.abs(max.y), Math.abs(max.z));
  return depthMm - toleranceMm > 8 * Number.EPSILON * scale;
}

function isHardOverlap(p: PairResult, tolMm: number): boolean {
  if (p.measure.kind !== "overlap") return false;
  // Two MEP services physically overlapping is always a hard/self clash;
  // tolerance_in applies only against architecture/structure.
  return p.isStructure && !p.clipsHole ? exceedsTolerance(p.measure.depthMm, tolMm, p.other.box) : p.measure.depthMm > SERVICE_OVERLAP_EPS_MM;
}

const cache = new WeakMap<RuleContext, Map<string, PairResult[]>>();

function isSurfaceKind(b: BodyRecord, ctx: RuleContext): boolean {
  if (b.linkedKind === "slab" || b.linkedKind === "roof") return true;
  if (b.elementId) return ctx.model.elements[b.elementId]?.kind === "slab";
  return false;
}

/** Supports and finishes can meet a body by design. Review overlap beyond
 * tolerance without inventing a separation at a bearing or mounting face. */
function linkedContact(el: BimElement, other: BodyRecord): boolean {
  return other.linkedKind === "covering" || ((el.kind === "component" || el.kind === "slab") && other.linkedKind === "slab") ||
    (el.kind === "part" && (other.linkedKind === "roof" || other.linkedKind === "slab"));
}

/** A support can touch only its declared straight segment. The contact
 * band (1 mm) allows rounding of the seat. Never waive an overlap, a
 * neighbouring service, a missing product diameter or a clearance zone. */
function supportContact(ctx: RuleContext, el: BimElement, pair: PairResult): boolean {
  if (!pair.other.elementId || (pair.measure.kind === "gap"
    ? pair.measure.gapMm > 1
    : pair.measure.depthMm > SERVICE_OVERLAP_EPS_MM)) return false;
  const other = ctx.model.elements[pair.other.elementId];
  const part = el.kind === "part" ? el : other;
  const run = el.kind === "run_segment" ? el : other;
  if (part?.kind !== "part" || run?.kind !== "run_segment" || part.supportedRunId !== run.id ||
      part.planned || run.flex || part.levelId !== run.levelId) return false;
  const type = ctx.model.elements[part.typeId];
  if (type?.kind !== "part_type" || type.definition.connectors.length) return false;
  if ("tradeSizeMm" in run.size) return tradeSizeEnvelope(run.size)?.basis === "standard";
  return run.size.shape !== "pipe" || !!pipeRow(run.size);
}

/** A straight riser can end flush at the underside of the roof, on a
 * down-facing equipment port. A reducer with zero takeout at that port
 * is the same connection. Never excuse a gap, an open end or a crossing. */
function rooftopPortContact(ctx: RuleContext, run: BimElement, pair: PairResult): boolean {
  if (pair.other.kind !== "roof" || run.kind !== "run_segment" || run.flex ||
      pair.measure.kind !== "gap" || pair.measure.gapMm > SERVICE_OVERLAP_EPS_MM) return false;
  if (Math.hypot(run.start.x - run.end.x, run.start.y - run.end.y) > SERVICE_OVERLAP_EPS_MM) return false;
  const end = run.start.z > run.end.z ? "start" : "end";
  const link = run.links[end];
  if (!link) return false;
  const elements = ctx.model.elements;
  const point = run[end];
  const z = levelElevation(elements, run.levelId) + point.z;
  const next = elements[link.elementId];
  // An equipment base can be at this height even after someone moved or
  // rotated the unit away from the riser. Check the actual connected face.
  const atPort = (ref: PortRef, fromId: string, fromPort: string): boolean => {
    const part = elements[ref.elementId];
    if (part?.kind !== "part" || part.planned || ctx.body(part.id)?.kind !== "equipment" ||
        !ctx.coexists(run.id, part.id)) return false;
    const port = portInfo(elements, ref);
    return !!port && port.link?.elementId === fromId && port.link.port === fromPort &&
      port.direction.z < -0.999 && Math.hypot(port.position.x - point.x, port.position.y - point.y,
        levelElevation(elements, part.levelId) + port.position.z - z) <= SERVICE_OVERLAP_EPS_MM;
  };
  const connected = next?.kind === "run_fitting" && next.fittingType === "transition"
    ? next.ports.some(p => p.link && atPort(p.link, next.id, p.id) &&
        Math.hypot(p.position.x - point.x, p.position.y - point.y,
          levelElevation(elements, next.levelId) + p.position.z - z) <= SERVICE_OVERLAP_EPS_MM)
    : atPort(link, run.id, end);
  return connected && ctx.surfacesAt(point.x, point.y).some(s =>
    s.elementId === pair.other.elementId && Math.abs(s.bottom - z) <= SERVICE_OVERLAP_EPS_MM);
}

function linkedDeckRun(el: BimElement, other: BodyRecord): boolean {
  return el.kind === "run_segment" && !el.flex && (other.linkedKind === "roof" || other.linkedKind === "slab");
}

function systemOf(el: BimElement | undefined): string | null {
  return el && (el.kind === "run_segment" || el.kind === "run_fitting") ? (el.systemId as string) : null;
}

function measureNeighbor(ctx: RuleContext, body: BodyRecord, other: BodyRecord, far: number): PairMeasure {
  const element = other.elementId !== null ? ctx.model.elements[other.elementId] : undefined;
  if (element?.kind === "slab" && other.pieces().length > 1) {
    return measureSlabPair(body.pieces(), other.pieces(), element, other.box, far);
  }
  return measureBodyPair(ctx.model, body, other, far);
}

/** The indexed wall box starts at its midpoint base. Preserve its world
 * level and use the same station as the kernel for each hosted cut. */
function voidBase(wall: Extract<BimElement, { kind: "wall" }>, boxBase: number, length: number, profile: readonly { x: number }[]): number {
  let lo = Infinity, hi = -Infinity;
  for (const p of profile) {
    lo = Math.min(lo, p.x);
    hi = Math.max(hi, p.x);
  }
  return boxBase - wallBaseAtMm(wall, length / 2) + wallBaseAtMm(wall, (lo + hi) / 2);
}

/** An open void's extent on the wall face, in the host's frame. */
function voidBox(v: { readonly profile: readonly { x: number; y: number }[] }): { x0: number; x1: number; y0: number; y1: number } {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of v.profile) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  return { x0, x1, y0, y1 };
}

interface WallFootprint {
  /** Centre of the projected bounds and support relative to that centre. */
  readonly along: number;
  readonly z: number;
  support(x: number, y: number): number;
}

export type WallOpeningMatch = { readonly fit: OpenVoid } | { readonly missed: MissedWallOpening } | null;

/** Test the same projected footprint for a part or a swept run. Only a cut
 * present throughout the shared lifetime can clear the clash. A
 * filled opening also needs the accessory mounted at that opening. */
function matchOpening(model: ModelState, el: BimElement, wall: Extract<BimElement, { kind: "wall" }>, base: number, len: number, body: WallFootprint, voids = hostVoidsOf(model.elements, wall.id), accessoryStationMm?: number): WallOpeningMatch {
  let missed: MissedWallOpening | null = null;
  for (const v of voids) {
    if (v.profile.length < 3) continue;
    if (v.role !== "open") {
      if (accessoryStationMm === undefined) continue;
      const { x0, x1 } = voidBox(v);
      if (accessoryStationMm < x0 - OPENING_FIT_MM || accessoryStationMm > x1 + OPENING_FIT_MM) continue;
    }
    const cut = model.elements[v.elementId];
    if (!cut || !phaseCoversOverlap(organizationOf(model), cut, el, wall)) continue;
    const up = body.z - voidBase(wall, base, len, v.profile);
    let area = 0;
    for (const [i, a] of v.profile.entries()) {
      const b = v.profile[(i + 1) % v.profile.length]!;
      area += a.x * b.y - b.x * a.y;
    }
    const turn = Math.sign(area);
    if (!turn) continue;
    const fits = (along: number, height: number) => v.profile.every((a, i) => {
      const b = v.profile[(i + 1) % v.profile.length]!;
      const x = turn * (b.y - a.y), y = turn * (a.x - b.x);
      const edge = Math.hypot(x, y);
      if (edge < 1e-9) return true;
      return x * (along - a.x) + y * (height - a.y) + body.support(x, y) <= (OPENING_FIT_MM + 1e-9) * edge;
    });
    if (fits(body.along, up)) return { fit: v };
    if (missed) continue;
    const box = voidBox(v);
    const width = 2 * body.support(1, 0), height = 2 * body.support(0, 1);
    if (body.along + width / 2 <= box.x0 || body.along - width / 2 >= box.x1 || up + height / 2 <= box.y0 || up - height / 2 >= box.y1) continue;
    const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
    const tooSmall = box.x1 - box.x0 + 2 * OPENING_FIT_MM < width || box.y1 - box.y0 + 2 * OPENING_FIT_MM < height;
    // A square duct can clip a round opening even with both axes centred.
    const profileMismatch = !tooSmall && !fits(cx, cy);
    missed = { void: v, tooSmall, profileMismatch, needs: { width, height }, off: { along: body.along - cx, up: up - cy } };
  }
  return missed ? { missed } : null;
}

/** A part mounted on a face of this wall (`equipment.place` with `onWall`). */
function wallMountStation(el: BimElement, wall: BimElement): number | undefined {
  return wall.kind === "wall" && el.kind === "part" && el.host?.kind === "wall_face" && el.host.elementId === wall.id
    ? el.host.stationMm : undefined;
}

/** Copies for loads round the axis and thickness separately to whole mm.
 * Reproduce that rounding only for advice on a rectangular linked wall.
 * A skew wall's bounding box alone cannot identify its faces. */
function matchesRoundedWall(wall: Extract<BimElement, { kind: "wall" }>, box: Aabb, points: readonly P3[]): boolean {
  const axis = wall.start.x === wall.end.x ? "x" : wall.start.y === wall.end.y ? "y" : null;
  if (!axis) return false;
  const { min, max } = box;
  const corners = [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }];
  if (!corners.every(c => points.some(p => p.x === c.x && p.y === c.y))) return false;
  const shape = lineLikeOf(corners);
  if (!shape) return false;
  const copy = linkedCopyLine(shape);
  return copy.axis.start[axis] === wall.start[axis] && copy.axis.end[axis] === wall.end[axis] && copy.widthMm === wall.thickness;
}

/** Only the declared pocket of this part on this face. In particular,
 * check depth before clipping so a second solid beyond the back cannot
 * disappear. A plate entirely proud of the face may overhang the pocket. */
function fitsWallRecess(ctx: RuleContext, pieces: readonly Convex[], wall: Extract<BimElement, { kind: "wall" }>, box: Aabb, part: BimElement, linkedWall?: BodyRecord): boolean {
  if (part.kind !== "part" || part.host?.kind !== "wall_face" || part.host.elementId !== wall.id ||
      part.host.faceOffsetMm || wall.bodyProfile?.length) return false;
  const { model } = ctx;
  const type = model.elements[part.typeId];
  const recess = type?.kind === "part_type" && wallRecessOf(type.definition);
  if (!recess || recess.depthMm >= wall.thickness || hostState(model, part).status !== "seated") return false;
  const { side, stationMm } = part.host;
  const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
  const len = Math.hypot(dx, dy);
  const centre = levelElevation(model.elements, part.levelId) + part.offsetMm + recess.offsetMm;
  const x0 = stationMm - recess.widthMm / 2, x1 = stationMm + recess.widthMm / 2;
  const z0 = centre - recess.heightMm / 2, z1 = centre + recess.heightMm / 2;
  if (!len || x0 < 0 || x1 > len || z0 < box.min.z || z1 > box.max.z) return false;
  for (const v of hostVoidsOf(model.elements, wall.id)) {
    // Even a temporary cut matters, but only while wall and part stand together.
    if (!ctx.coexists(part.id, v.elementId) || !ctx.coexists(wall.id, v.elementId)) continue;
    const cut = voidBox(v);
    if (x1 > cut.x0 && x0 < cut.x1 && z1 > box.min.z + cut.y0 && z0 < box.min.z + cut.y1) return false;
  }
  const across = (p: P3) => side * ((p.x - wall.start.x) * -dy + (p.y - wall.start.y) * dx) / len;
  const half = wall.thickness / 2;
  const along = (p: P3) => ((p.x - wall.start.x) * dx + (p.y - wall.start.y) * dy) / len;
  // Only qualify the advice on a linked hit. Matching projected bounds
  // cannot establish shared identity or prove that the link has a cut.
  if (linkedWall) {
    if (linkedWall.box.min.z > z0 || linkedWall.box.max.z < z1) return false;
    const bounds = linkedWall.pieces();
    if (bounds.length !== 1 || !bounds[0]) return false;
    const points = bounds[0].points;
    const normal = points.map(across);
    const stations = points.map(along);
    if (Math.min(...stations) > x0 || Math.max(...stations) < x1) return false;
    const aligned = Math.abs(Math.min(...normal) + half) <= SERVICE_OVERLAP_EPS_MM &&
      Math.abs(Math.max(...normal) - half) <= SERVICE_OVERLAP_EPS_MM;
    if (!aligned && !matchesRoundedWall(wall, linkedWall.box, points)) return false;
  }
  let touchesFace = false;
  for (const piece of pieces) {
    let min = Infinity, max = -Infinity;
    for (const p of piece.points) {
      const depth = half - across(p);
      if (depth > recess.depthMm + SERVICE_OVERLAP_EPS_MM || depth >= wall.thickness) return false;
      min = Math.min(min, depth);
      max = Math.max(max, depth);
    }
    if (min <= SERVICE_OVERLAP_EPS_MM && max > SERVICE_OVERLAP_EPS_MM) touchesFace = true;
    for (const p of pointsInBand(piece, across, half, SERVICE_OVERLAP_EPS_MM)) {
      const x = along(p);
      if (x < x0 - SERVICE_OVERLAP_EPS_MM || x > x1 + SERVICE_OVERLAP_EPS_MM ||
          p.z < z0 - SERVICE_OVERLAP_EPS_MM || p.z > z1 + SERVICE_OVERLAP_EPS_MM) return false;
    }
  }
  return touchesFace;
}

/**
 * A solid inside a wall opening that nothing fills: a packaged unit's
 * wall plenum in a louver opening, a hollow sleeve in a core-drilled bore,
 * a wall cap's sleeve, a girder or column through a beam pocket (the
 * Structural add-on's member clash reads it). `wallBox` is the wall's
 * indexed box. For an accessory mounted on this wall, a window's
 * or door's rough opening too: a sill pan and the frame's anchors are the
 * opening's install, and the window or door cuts the same void. Its solid
 * clipped to both wall faces and to the wall's height (what stands above the
 * wall's top or below its base never meets it: a column through a pocket in
 * a low wall), projected on the wall face, must fit one void's profile (give or take `OPENING_FIT_MM`); the void runs through the
 * whole wall, so such a part never meets the wall's material. Half-plane
 * tests are conservative for concave profiles. Any other part is never
 * cleared by a window or door: it hits the glass or the leaf. Otherwise,
 * the void its projection overlaps, if any, and whether that opening is too
 * small for it or off its centre.
 */
export function solidInWallOpening(model: ModelState, pieces: readonly Convex[], wall: Extract<BimElement, { kind: "wall" }>, wallBox: Aabb, part: BimElement): WallOpeningMatch {
  const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
  const len = Math.hypot(dx, dy);
  if (!len) return null;
  const voids = hostVoidsOf(model.elements, wall.id);
  // Wall mounting alone does not authorize a penetration through glass
  // or a door leaf. Only the opening's own accessories can share the cut.
  if (voids.length === 0) return null;
  let accessoryStationMm: number | undefined;
  const station = wallMountStation(part, wall);
  if (part.kind === "part" && station !== undefined) {
    const type = model.elements[part.typeId];
    if (type?.kind === "part_type" && isOpeningAccessory(type.definition) && hostState(model, part).status === "seated") {
      accessoryStationMm = station;
    }
  }
  if (accessoryStationMm === undefined && !voids.some((v) => v.role === "open")) return null;
  // Clip skewed pieces as well as ignoring flush flanges. A free end
  // outside the wall can extend beyond the jamb without touching it.
  const across = (p: P3) => ((p.x - wall.start.x) * -dy + (p.y - wall.start.y) * dx) / len;
  const projection = [];
  for (const piece of pieces) {
    for (const p of pointsInBand(piece, across, wall.thickness / 2, OPENING_FIT_MM)) {
      const x = p.x - wall.start.x, y = p.y - wall.start.y;
      projection.push({ x: (x * dx + y * dy) / len, y: p.z });
    }
  }
  const hull = clipToHeight(convexHull2(projection), wallBox.min.z, wallBox.max.z);
  if (hull.length < 3) return null;
  const bounds = voidBox({ profile: hull });
  const along = (bounds.x0 + bounds.x1) / 2, z = (bounds.y0 + bounds.y1) / 2;
  return matchOpening(model, part, wall, wallBox.min.z, len, {
    along, z,
    support(x, y) {
      let far = -Infinity;
      for (const p of hull) far = Math.max(far, x * (p.x - along) + y * (p.y - z));
      return far;
    },
  }, voids, accessoryStationMm);
}

/** A convex outline on the wall face cut to the band `lo <= y <= hi` (Sutherland-Hodgman, one horizontal edge at a time). */
function clipToHeight(poly: readonly { x: number; y: number }[], lo: number, hi: number): { x: number; y: number }[] {
  const cut = (pts: readonly { x: number; y: number }[], keep: (y: number) => number) => {
    const out: { x: number; y: number }[] = [];
    for (const [i, a] of pts.entries()) {
      const b = pts[(i + 1) % pts.length];
      if (!b) return []; // An incomplete outline cannot establish a fit.
      const da = keep(a.y), db = keep(b.y);
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
      }
    }
    return out;
  };
  return cut(cut(poly, (y) => y - lo), (y) => hi - y);
}

/** Only after SAT proves a clear gap: a run threading the bore does not need
 * the normal between-services clearance. Nearby runs outside still do. */
function threadsShell(model: ModelState, run: BimElement | undefined, pieces: readonly Convex[]): boolean {
  if (run?.kind !== "run_segment" || !isHollowBody(pieces)) return false;
  const first = pieces[0]!;
  const a = first.points[0]!, b = first.points[first.points.length / 2]!;
  const axis = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const dot = (p: P3, q: P3) => p.x * q.x + p.y * q.y + p.z * q.z;
  const length2 = dot(axis, axis);
  const base = levelElevation(model.elements, run.levelId);
  const start = { ...run.start, z: run.start.z + base }, end = { ...run.end, z: run.end.z + base };
  const s = dot(start, axis) - dot(a, axis), t = dot(end, axis) - dot(a, axis);
  if (!length2 || s === t || Math.min(s, t) >= length2 || Math.max(s, t) <= 0) return false;
  // Routing splits a straight riser at the level datum, often inside the
  // sleeve. Only continue across a directly linked, collinear segment.
  const reaches = (port: "start" | "end", target: number): boolean => {
    const here = port === "start" ? s : t;
    if (target === 0 ? here <= 1e-6 : here >= length2 - 1e-6) return true;
    const link = run.links[port];
    const next = link && model.elements[link.elementId];
    if (!link || next?.kind !== "run_segment" || next.systemId !== run.systemId || next.flex) return false;
    const far = link.port === "start" ? next.end : next.start;
    const p = { ...far, z: far.z + levelElevation(model.elements, next.levelId) };
    const station = dot(p, axis) - dot(a, axis);
    if (target === 0 ? station > 1e-6 : station < length2 - 1e-6) return false;
    const u = (station - s) / (t - s);
    return Math.hypot(p.x - start.x - u * (end.x - start.x), p.y - start.y - u * (end.y - start.y), p.z - start.z - u * (end.z - start.z)) < 1e-5;
  };
  if (!reaches(s < t ? "start" : "end", 0) || !reaches(s < t ? "end" : "start", length2)) return false;
  // Project on the cap plane by dropping the largest axis component.
  const ax = Math.abs(axis.x), ay = Math.abs(axis.y), az = Math.abs(axis.z);
  const project = (p: P3) => ax >= ay && ax >= az ? { x: p.y, y: p.z } : ay >= az ? { x: p.x, y: p.z } : { x: p.x, y: p.y };
  const u = -s / (t - s);
  const point = project({ x: start.x + u * (end.x - start.x), y: start.y + u * (end.y - start.y), z: start.z + u * (end.z - start.z) });
  // Test the actual inner ring. A concave outside recess is not a bore.
  return boreEntries(pieces).some((ring) => {
    let inside = false;
    for (let i = 0; i < ring.length; i++) {
      const p = project(ring[i]!), q = project(ring[(i + 1) % ring.length]!);
      if ((p.y > point.y) !== (q.y > point.y) &&
          point.x < p.x + (q.x - p.x) * (point.y - p.y) / (q.y - p.y)) inside = !inside;
    }
    return inside;
  });
}

/** Every body `el` comes within clearance of, measured once per element per run. */
export function pairsOf(ctx: RuleContext, el: BimElement): PairResult[] {
  let byEl = cache.get(ctx);
  if (!byEl) {
    byEl = new Map();
    cache.set(ctx, byEl);
  }
  const known = byEl.get(el.id);
  if (known) return known;
  const out: PairResult[] = [];
  byEl.set(el.id, out);
  if (ctx.pairsFrom !== null && !ctx.pairsFrom.has(el.id)) return out;
  // A stand-in repeats a linked model's element for analysis. The linked one is the solid that is built.
  if (isAnalyticalStandIn(el)) return out;
  // A structural component or floor can duplicate or cut into a linked
  // floor. Keep native bearing pairs out of this bounds-only review.
  const checkDeck = el.kind === "component" || el.kind === "slab";
  if (checkDeck && ctx.linked.length === 0) return out;
  const body = ctx.body(el.id);
  if (!body || (checkDeck ? body.kind !== "structure" : !INITIATORS.has(body.kind))) return out;
  const soft = ctx.config.soft_clearance_in * MM_PER_IN;
  const structure = ctx.config.structure_clearance_in * MM_PER_IN;
  const far = Math.max(soft, structure, 1);
  const isPart = el.kind === "part";
  for (const other of ctx.obstaclesNear(checkDeck ? body.box : growAabb(body.box, far))) {
    if (checkDeck && other.linkedKind !== "slab") continue;
    if (other.key === body.key) continue;
    // Two elements whose heights are both assumed from different level names can't be compared in height.
    if (body.layer !== null && other.layer !== null && body.layer !== other.layer) continue;
    if (other.elementId) {
      // Roof solids follow their actual slopes and openings. Test routed services against
      // that material without treating equipment seated on the roof as a penetration.
      if (other.kind === "roof") {
        if (el.kind !== "run_segment" && el.kind !== "run_fitting" && el.kind !== "duct_segment") continue;
      } else if (!OUR_OBSTACLES.has(other.kind)) continue;
      if (isAnalyticalStandIn(ctx.model.elements[other.elementId])) continue;
      if (ctx.joined(el.id, other.elementId)) continue;
      // Demolished before the other is built (or built after it is gone): they never meet.
      if (!ctx.coexists(el.id, other.elementId)) continue;
    } else {
      if (other.kind !== "linked_obstacle" || !ctx.config.include_linked) continue;
    }
    const surface = isSurfaceKind(other, ctx);
    const obstacle = other.elementId ? ctx.model.elements[other.elementId] : undefined;
    if (isPart && obstacle?.kind === "slab" && !isHollowBody(body.pieces())) continue;
    const floor = surface && body.plumb && other.elementId ? ctx.model.elements[other.elementId] : undefined;
    // The native penetration rule can only pick up a native slab. A linked
    // deck has no native void record. Never discard a riser just for being plumb.
    if (surface && body.plumb && other.elementId && (floor?.kind !== "slab" || floor.placement?.kind !== "area" || !floor.placement.holes?.length)) continue;
    const isStructure = other.kind === "roof" || other.kind === "architecture" || other.kind === "structure" || (other.kind === "linked_obstacle" && other.linkedKind !== "mep");
    const clearanceMm = isStructure ? structure : soft;
    // Boxes farther apart than the clearance can't hold solids closer than it (overlapping boxes have gap 0 and must still be tested when clearance is 0).
    const gap = boxGap(body.box, other.box);
    if (gap > 0 && (gap >= clearanceMm || linkedContact(el, other))) continue;
    const known = ctx.measured(body.key, other.key, far);
    // The native slab must be the second body so its cutouts are respected.
    const measure = known ?? (checkDeck ? measureNeighbor(ctx, other, body, far) : measureNeighbor(ctx, body, other, far));
    if (!known) ctx.remember(body.key, other.key, far, measure);
    // A surface can have zero thickness. Clip it against the inset run before
    // the solids-only depth and clearance tests discard a flat or thin deck.
    const linkedFace = gap === 0 && other.trianglesMm && linkedDeckRun(el, other)
      ? linkedFaceCrossing(body.pieces(), other.box, other.trianglesMm, ctx.config.tolerance_in * MM_PER_IN)
      : undefined;
    if (!linkedFace && measure.kind === "gap" && measure.gapMm >= clearanceMm) continue;
    const shell = isPart && isHollowBody(body.pieces());
    // A part in a wall opening (a unit's wall plenum in its louver opening, a sleeve in its bore) never meets the wall.
    // Cache the opening result with the measured pair so hard, soft and
    // penetration rules do one sweep and agree on the same cut.
    const inOpening = obstacle?.kind !== "wall" ? null : isPart
      ? solidInWallOpening(ctx.model, body.pieces(), obstacle, other.box, el)
      : matchRun(ctx.model, el, obstacle, other.box.min.z);
    if (inOpening && "fit" in inOpening) continue;
    // Mounted on a face of this wall: it meets the wall by design, so touching it or standing into it within the tolerance is no clash.
    if (obstacle && wallMountStation(el, obstacle) !== undefined && !(measure.kind === "overlap" && exceedsTolerance(measure.depthMm, ctx.config.tolerance_in * MM_PER_IN, other.box))) continue;
    if (obstacle?.kind === "wall" && isPart && fitsWallRecess(ctx, body.pieces(), obstacle, other.box, el)) continue;
    // Placed free outside the footprint and bearing on this wall's outside face (an eave bracket row, a pergola's ledger): the same,
    // unless it stands in one of the wall's openings and misses it (that is the opening's clash).
    if (isPart && !inOpening && bearsOnThisWall(ctx, el, other, measure)) continue;
    if (measure.kind === "gap") {
      if (shell && obstacle?.kind === "slab" && intersectsSlabVoid(body.pieces(), other.pieces(), obstacle, other.box)) continue;
      if (shell && threadsShell(ctx.model, obstacle, body.pieces())) continue;
      if (el.kind === "run_segment" && obstacle?.kind === "part" && threadsShell(ctx.model, el, other.pieces())) continue;
    }
    // An ordinary uncut riser retains its penetration review. A riser
    // intersecting both void and solid is an undersized or misplaced cut.
    if (floor?.kind === "slab" && (measure.kind !== "overlap" || !intersectsSlabVoid(body.pieces(), other.pieces(), floor, other.box))) continue;
    out.push({
      other, measure, clearanceMm, isStructure,
      ...(linkedFace !== undefined ? { linkedFace } : {}),
      ...(inOpening ? ("missed" in inOpening ? inOpening : { crossing: inOpening }) : {}),
      clipsHole: floor?.kind === "slab" || (shell && (obstacle?.kind === "wall" || obstacle?.kind === "slab")),
    });
  }
  return out;
}

function otherName(ctx: RuleContext, b: BodyRecord): string {
  if (b.linked) return `${b.linked.name || b.linked.ifcClass} (linked)`;
  return b.elementId ? ctx.name(b.elementId) : b.key;
}

/** Ours-against-ours findings are worded from the side the edit changed; only another initiator's run can report it. */
function otherSideSpeaks(ctx: RuleContext, el: BimElement, p: PairResult): boolean {
  return p.other.elementId !== null && INITIATORS.has(p.other.kind) && ctx.changed.has(p.other.elementId) && !ctx.changed.has(el.id);
}

/** runOuterSize falls back to nominal before adding any wrap when a
 * product row is missing. Report that uncertainty on either side of a pair. */
function usesNominalDiameter(el: BimElement | undefined): boolean {
  if (el?.kind === "run_segment") return el.size.shape === "pipe" && !pipeRow(el.size);
  return el?.kind === "run_fitting" && el.ports.some(({ size }) => size.shape === "pipe" && !pipeRow(size));
}

function emitPair(ctx: RuleContext, rule: string, severity: "error" | "warning" | "info", el: BimElement, p: PairResult, message: string, fixHint: string, fixTool: string, contact?: P3): void {
  const body = ctx.body(el.id);
  if (!body) return;
  const c = contact ?? sharedCentre(body.box, p.other.box);
  // A mesh host and a script without a mesh provider can use different
  // approximations for general solids. State which one produced the finding.
  const other = p.other.elementId ? ctx.model.elements[p.other.elementId] : undefined;
  const partBasis = (el.kind === "part" && partApproximation(body.pieces())) ||
    (other?.kind === "part" && partApproximation(p.other.pieces()));
  const nominal = usesNominalDiameter(el) || usesNominalDiameter(other);
  const basis = nominal ? (partBasis ? `${partBasis}, nominal pipe diameter` : "nominal pipe diameter") : partBasis;
  ctx.emit({
    rule,
    severity,
    elementIds: p.other.elementId ? [el.id, p.other.elementId] : [el.id],
    ...(p.other.linked ? { linked: [p.other.linked] } : {}),
    at: { level: ctx.levelNameOf(el), x_ft: feet(c.x), y_ft: feet(c.y), z_ft: feet(c.z) },
    message: clip(basis ? `Approximate (${basis}): ${message}` : message),
    fix: { tool: fixTool, hint: clip(fixHint, 120) },
  });
}

function moveTool(el: BimElement): string {
  if (el.kind === "part") return "bim_move_elements";
  if (el.kind === "run_segment" || el.kind === "run_fitting") return "bim_offset_run";
  return "bim_move_elements";
}

/** A single piece's projected overlap cannot tell us how far to move past a whole section. */
function compoundSectionHint(p: PairResult): string | null {
  return p.other.kind === "structure" && p.other.pieces().length > 1
    ? "check the full section, move or reroute clear of every piece, then run the clash check again"
    : null;
}

function hardOrSelf(ctx: RuleContext, el: BimElement, wantSelf: boolean): void {
  const tol = ctx.config.tolerance_in * MM_PER_IN;
  const mySystem = systemOf(el);
  const units = unitSystemOf(ctx.model);
  for (const p of pairsOf(ctx, el)) {
    if (p.linkedFace !== undefined) {
      if (p.linkedFace && !wantSelf) {
        emitPair(ctx, "clash-hard", "error", el, p, `${ctx.name(el.id)} crosses a mesh face of ${otherName(ctx, p.other)}`,
          "Check the opening and sleeve in section before cutting or moving the run", "bim_run_script", p.linkedFace);
      }
      continue;
    }
    if (p.measure.kind !== "overlap" || !isHardOverlap(p, tol) || otherSideSpeaks(ctx, el, p)) continue;
    const same = mySystem !== null && p.other.elementId !== null && systemOf(ctx.model.elements[p.other.elementId]) === mySystem;
    if (same !== wantSelf) continue;
    if (!wantSelf && p.crossing) continue;
    const depth = p.measure.depthMm < MM_PER_IN ? fineLengthText(p.measure.depthMm, units) : lengthText(p.measure.depthMm, units);
    const a = ctx.name(el.id);
    const b = otherName(ctx, p.other);
    const rule = wantSelf ? "clash-self" : "clash-hard";
    if (p.other.linkedKind === "wall" && el.kind === "part" && el.host?.kind === "wall_face") {
      const host = ctx.model.elements[el.host.elementId];
      const wall = ctx.body(el.host.elementId), part = ctx.body(el.id);
      if (host?.kind === "wall" && wall && part && ctx.coexists(el.id, host.id) &&
          fitsWallRecess(ctx, part.pieces(), host, wall.box, el, p.other)) {
        emitPair(ctx, rule, "error", el, p, `${a} fits its native recess. The bounds of ${b} may match the host wall and overlap the part by ${depth}`,
          "Check whether both walls represent the same partition and verify the recess in section before moving the part", "bim_run_script");
        continue;
      }
    }
    if (linkedDeckRun(el, p.other)) {
      emitPair(ctx, rule, "error", el, p, `Check linked bounds where ${a} overlaps ${b} by ${depth}`,
        "Check the opening and sleeve in section before cutting or moving the run", "bim_run_script");
      continue;
    }
    if (linkedContact(el, p.other)) {
      // The link index has no cuts or detailed mesh. A curb or a recessed
      // terminal can have an intentional penetration, so do not prescribe a move.
      emitPair(ctx, rule, "error", el, p, `Check linked bounds where ${a} overlaps ${b} by ${depth}`,
        "Verify the actual surface, openings and intended mounting in section before moving the element", "bim_run_script");
      continue;
    }
    const by = lengthText(p.measure.depthMm + tol, units, { round: "up" });
    // A straight run into a wall may be meant to pass: say how to mark that (#847), first, so the clip keeps it.
    const wall = !wantSelf && (el.kind === "run_segment" || el.kind === "part") && p.other.elementId !== null ? ctx.model.elements[p.other.elementId] : undefined;
    const missed = wantSelf ? undefined : p.missed;
    if (missed) {
      // There is an opening there, but part of the run stands in the wall beside it: say which, and how to fix it.
      const opening = ctx.name(missed.void.elementId);
      const len = (mm: number) => lengthText(mm, units, { round: "up" });
      if (missed.profileMismatch) {
        const message = `${a} passes ${depth} into ${b}: ${opening} does not clear its profile even when centred`;
        const hint = `check the shape of ${opening} against ${a} and enlarge or reshape it to clear the entire profile`;
        emitPair(ctx, rule, "error", el, p, message, hint, moveTool(el));
        continue;
      }
      const offset = Math.hypot(missed.off.along, missed.off.up);
      const offBy = offset < MM_PER_IN ? fineLengthText(offset, units) : lengthText(offset, units);
      const message = missed.tooSmall
        ? `${a} passes ${depth} into ${b}: ${opening} is too small for it (needs ${len(missed.needs.width)} x ${len(missed.needs.height)} clear)`
        : `${a} passes ${depth} into ${b}: ${opening} is off-centre, ${offBy} from its axis`;
      const hint = missed.tooSmall
        ? `enlarge ${opening} to at least ${len(missed.needs.width)} x ${len(missed.needs.height)}, centred on ${a}`
        : `re-centre ${opening} on ${a} (${offBy} off), or move ${a} into it`;
      emitPair(ctx, rule, "error", el, p, message, hint, moveTool(el));
      continue;
    }
    const sectionHint = compoundSectionHint(p);
    if (sectionHint) {
      emitPair(ctx, rule, "error", el, p, `${a} intersects the section of ${b}`, sectionHint, moveTool(el));
      continue;
    }
    const message = wantSelf ? `${a} crosses its own system's ${b}, ${depth} deep` : `${a} passes ${depth} into ${b}`;
    const hint = wall?.kind === "wall" && el.kind === "run_segment" ? `if it is meant to pass, add a wall opening there (building.wallOpening); else move it at least ${by}` : `move or reroute ${a} by at least ${by}`;
    emitPair(ctx, rule, "error", el, p, message, hint, moveTool(el));
  }
}

/** Review pairs exceeding this fraction of the smaller footprint. Containment alone does not establish a duplicate. */
const DUPLICATE_SHARE = 0.9;

/** What a duplicate is compared by: slabs with slabs, parts with parts of the same category. Null: not checked. */
function duplicateGroup(ctx: RuleContext, el: BimElement | undefined): string | null {
  if (isAnalyticalStandIn(el)) return null;
  if (el?.kind === "slab") return "slab";
  if (el?.kind !== "part" || el.planned !== undefined) return null;
  const type = ctx.model.elements[el.typeId];
  if (type?.kind !== "part_type") return null;
  // Generic is a fallback, not a common purpose. A column and its plate
  // can share an insertion and overlap in plan without being two columns.
  const { category, familyName } = type.definition;
  return category === "generic" ? `generic:${familyName}` : `part:${category}`;
}

/** A slab's drawn outline and openings; a part's footprint turned with it, so a part turned 45° doesn't claim its whole plan box. */
function footprintOf(ctx: RuleContext, el: BimElement, box: BodyRecord["box"]): Footprint {
  if (el.kind === "slab") return { outline: el.outline, holes: el.placement?.kind === "area" ? (el.placement.holes ?? []).filter((h) => h.length >= 3) : [] };
  const type = el.kind === "part" ? ctx.model.elements[el.typeId] : undefined;
  if (el.kind === "part" && type?.kind === "part_type") return { outline: partFootprint(type, el) };
  return { outline: [{ x: box.min.x, y: box.min.y }, { x: box.max.x, y: box.min.y }, { x: box.max.x, y: box.max.y }, { x: box.min.x, y: box.max.y }] };
}

function duplicateFootprints(ctx: RuleContext, el: BimElement): void {
  // Either member can report the pair. Keep standing errors in the edit's open_errors count.
  if (ctx.pairsFrom !== null && !ctx.pairsFrom.has(el.id) && ctx.config.rule_overrides?.["duplicate-footprint"]?.severity !== "error") return;
  const group = duplicateGroup(ctx, el);
  const body = ctx.body(el.id);
  if (group === null || !body) return;
  const mine = footprintOf(ctx, el, body.box);
  const myArea = footprintArea(mine);
  if (myArea <= 0) return;
  for (const other of ctx.bodiesNear(body.box)) {
    if (other.elementId === null || other.elementId === el.id) continue;
    const them = ctx.model.elements[other.elementId];
    if (!them || body.layer !== other.layer || duplicateGroup(ctx, them) !== group) continue;
    if (!ctx.coexists(el.id, them.id)) continue;
    // Stacked, not coincident: a pad on a floor slab, a unit on another's top.
    if (Math.min(body.box.max.z, other.box.max.z) - Math.max(body.box.min.z, other.box.min.z) <= 0) continue;
    const theirs = footprintOf(ctx, them, other.box);
    const smaller = Math.min(myArea, footprintArea(theirs));
    if (smaller <= 0) continue;
    // A scoped edit may visit only the second member. Use the same clipping
    // order and reference level as a full scan, which visits ids in order.
    const mineFirst = el.id < them.id;
    const share = (mineFirst ? sharedFootprintArea(mine, theirs) : sharedFootprintArea(theirs, mine)) / smaller;
    // Ignore only floating-point noise from conversion, clipping and area
    // division at the exact threshold. The share is unitless and at most 1.
    if (share - DUPLICATE_SHARE <= 8 * Number.EPSILON) continue;
    const first = mineFirst ? el : them;
    const second = mineFirst ? them : el;
    const c = sharedCentre(body.box, other.box);
    ctx.emit({
      rule: "duplicate-footprint",
      severity: "warning",
      elementIds: [first.id, second.id],
      at: { level: ctx.levelNameOf(first), x_ft: feet(c.x), y_ft: feet(c.y), z_ft: feet(c.z) },
      message: clip(`${ctx.name(first.id)} ${first.id} and ${ctx.name(second.id)} ${second.id} share ${Math.min(100, Math.floor(share * 100))}% of the smaller footprint. Check for double counting.`),
      fix: { tool: "bim_move_elements", hint: "Review both elements and their hosts before adjusting the layout" },
    });
  }
}

type OpenVoid = ReturnType<typeof hostVoidsOf>[number];

/** An open void an element crosses a wall through but does not fit. */
export interface MissedWallOpening {
  readonly void: OpenVoid;
  readonly tooSmall: boolean;
  readonly profileMismatch: boolean;
  /** The clear width and height it needs, mm. */
  readonly needs: { readonly width: number; readonly height: number };
  /** Opening centre to its centre, along the wall and up, mm. */
  readonly off: { readonly along: number; readonly up: number };
}

/** How far a run's section may stand into an opening's rim and still pass (numerical slack: route ends are whole mm), mm. */
const OPENING_FIT_MM = 0.5;

/**
 * The part of a straight run inside a wall's thickness, in the wall's frame:
 * where its axis is at the middle of that part, how it drifts per unit of
 * depth into the wall, and the support of its swept outer section.
 */
interface WallCrossing {
  /** World point of the axis at the middle of the part inside the wall. */
  readonly at: { readonly x: number; readonly y: number; readonly z: number };
  /** Distance along the wall from its start, mm. */
  readonly along: number;
  /** Along-wall and vertical drift per mm of depth into the wall. */
  readonly du: number;
  readonly dz: number;
  /** Half the depth of wall the run occupies, mm: half the wall's thickness when it crosses both faces. */
  readonly depth: number;
  readonly len: number;
  /** The section's projected support on the wall face along the edge normal (x, y) (not unit). */
  support(x: number, y: number): number;
}

function wallCrossing(model: ModelState, run: Extract<BimElement, { kind: "run_segment" }>, wall: Extract<BimElement, { kind: "wall" }>): WallCrossing | null {
  const lx = wall.end.x - wall.start.x;
  const ly = wall.end.y - wall.start.y;
  const len = Math.hypot(lx, ly);
  if (len < 1e-6) return null;
  const u = { x: lx / len, y: ly / len };
  const n = { x: -u.y, y: u.x };
  const z0 = levelElevation(model.elements, run.levelId);
  const a = { x: run.start.x, y: run.start.y, z: run.start.z + z0 };
  const b = { x: run.end.x, y: run.end.y, z: run.end.z + z0 };
  const da = (a.x - wall.start.x) * n.x + (a.y - wall.start.y) * n.y;
  const db = (b.x - wall.start.x) * n.x + (b.y - wall.start.y) * n.y;
  if (da === db) return null;
  const size = clashSize(run.size, run.insulation);
  const hw = sizeWidth(size) / 2;
  const hh = sizeHeight(size) / 2;
  // A run may cross both faces, or end inside the wall (at a louver or a
  // wall cap). Keep only the depth of wall it occupies. An end cap inside the
  // wall is square to the run, so an oblique end reaches past its centre.
  const axis = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const cos = Math.abs(db - da) / axis;
  const cap = Math.hypot(hw, hh) * Math.sqrt(Math.max(0, 1 - cos * cos));
  const half = wall.thickness / 2;
  const lo = Math.max(-half, Math.min(da, db) - cap);
  const hi = Math.min(half, Math.max(da, db) + cap);
  if (hi <= lo) return null;
  const mid = (lo + hi) / 2;
  const t = (mid - da) / (db - da);
  const at = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z: a.z + t * (b.z - a.z) };
  const along = (at.x - wall.start.x) * u.x + (at.y - wall.start.y) * u.y;
  const du = ((b.x - a.x) * u.x + (b.y - a.y) * u.y) / (db - da);
  const dz = (b.z - a.z) / (db - da);
  const horizontal = Math.hypot(1, du);
  // Project the section along the run onto the wall face. For round
  // pipe the projected support is exact, even at grazing angles.
  const support = (x: number, y: number): number => {
    const width = hw * Math.abs(x * horizontal + y * du * dz / horizontal);
    const height = hh * Math.abs(y) * Math.hypot(horizontal, dz) / horizontal;
    return size.shape === "rect" ? width + height : Math.hypot(width, height);
  };
  return { at, along, du, dz, depth: (hi - lo) / 2, len, support };
}

function matchRun(model: ModelState, run: BimElement, wall: BimElement, wallBaseZ: number) {
  if (run.kind !== "run_segment" || wall.kind !== "wall") return null;
  const c = wallCrossing(model, run, wall);
  if (!c) return null;
  const match = matchOpening(model, run, wall, wallBaseZ, c.len, {
    along: c.along, z: c.at.z,
    support: (x, y) => c.support(x, y) + c.depth * Math.abs(x * c.du + y * c.dz),
  });
  return match && "fit" in match ? { void: match.fit, at: c.at } : match;
}

/** Where a straight run crosses a wall, or ends in it, and the open void in that wall its whole section passes through, if any. */
export function openVoidCrossing(model: ModelState, run: BimElement, wall: BimElement, wallBaseZ: number): { readonly void: OpenVoid; readonly at: { x: number; y: number; z: number } } | null {
  const match = matchRun(model, run, wall, wallBaseZ);
  return match && "void" in match ? match : null;
}

const plannedCounts = new WeakMap<object, number>();

/** Planned parts in the model, counted once per model state from the per-kind index. */
function plannedCount(model: ModelState): number {
  let n = plannedCounts.get(model.elements);
  if (n === undefined) {
    n = 0;
    for (const part of elementsOfKind(model.elements, "part")) if (part.planned !== undefined) n += 1;
    plannedCounts.set(model.elements, n);
  }
  return n;
}

export const coordinationRules: readonly RuleDef[] = [
  {
    // Planned parts have no location, so the clash rules never see them; this says so instead of staying silent.
    id: "planned-not-checked",
    version: 1,
    pack: "coordination",
    severity: "info",
    title: "A part that isn't placed yet, so nothing checks it for clashes",
    scope: "element",
    kinds: ["part"],
    run: (ctx, el) => {
      if (el.kind !== "part" || el.planned === undefined) return;
      const n = plannedCount(ctx.model);
      const hint = el.planned.levelHint ? ctx.model.elements[el.planned.levelHint] : undefined;
      ctx.emit({
        rule: "planned-not-checked",
        severity: "info",
        elementIds: [el.id],
        at: { level: hint?.kind === "level" ? hint.name : (el.partition?.level ?? ""), x_ft: 0, y_ft: 0, z_ft: 0 },
        message: clip(`${ctx.name(el.id)} isn't placed yet: ${n} planned element${n === 1 ? "" : "s"} not checked for clashes`),
        fix: { tool: "bim_place_part", hint: clip(`place ${ctx.name(el.id)} (Not placed yet › Place, or bim_place_part with part_id) to check it`, 120) },
      });
    },
  },
  {
    id: "clash-hard",
    version: 2,
    pack: "coordination",
    pairsOnly: true,
    severity: "error",
    title: "Solids overlap by more than the tolerance (ours against ours, or a linked model)",
    scope: "element",
    kinds: ["run_segment", "run_fitting", "part", "duct_segment", "equipment", "slab", "component"],
    pairObstacles: { kinds: ["slab", "component"] },
    run: (ctx, el) => hardOrSelf(ctx, el, false),
  },
  {
    id: "penetration",
    version: 1,
    pack: "coordination",
    severity: "info",
    title: "A run passes through a wall opening or a floor slab: it needs a sleeve and a seal",
    scope: "element",
    kinds: ["run_segment"],
    run: (ctx, el) => {
      if (el.kind !== "run_segment") return;
      const a = ctx.name(el.id);
      for (const p of pairsOf(ctx, el)) {
        if (p.measure.kind !== "overlap" || otherSideSpeaks(ctx, el, p)) continue;
        const crossing = p.crossing;
        if (!crossing) continue;
        const opening = ctx.name(crossing.void.elementId);
        emitPair(ctx, "penetration", "info", el, p, `${a} passes through ${otherName(ctx, p.other)} at ${opening}`, `sleeve and seal ${a} where it passes ${opening}`, "bim_set_element_values");
      }
      // Risers: the clash pairs leave plumb runs and slabs alone, so every floor they pass is listed here.
      const body = ctx.body(el.id);
      if (!body?.plumb) return;
      for (const other of ctx.obstaclesNear(body.box)) {
        if (!other.elementId || ctx.model.elements[other.elementId]?.kind !== "slab" || isAnalyticalStandIn(ctx.model.elements[other.elementId])) continue;
        if (body.layer !== null && other.layer !== null && body.layer !== other.layer) continue;
        if (pairsOf(ctx, el).some((pair) => pair.clipsHole && pair.other.key === other.key)) continue;
        if ((ctx.measured(body.key, other.key, 1) ?? measureNeighbor(ctx, body, other, 1)).kind !== "overlap") continue;
        const p: PairResult = { other, measure: { kind: "gap", gapMm: 0 }, clearanceMm: 0, isStructure: true };
        emitPair(ctx, "penetration", "info", el, p, `${a} passes through floor ${otherName(ctx, other)}`, `sleeve and seal ${a} where it passes ${otherName(ctx, other)}, or model a shaft`, "bim_set_element_values");
      }
    },
  },
  {
    id: "clash-self",
    version: 1,
    pack: "coordination",
    pairsOnly: true,
    severity: "error",
    title: "A run crosses another run of the same system",
    scope: "element",
    kinds: ["run_segment", "run_fitting"],
    run: (ctx, el) => hardOrSelf(ctx, el, true),
  },
  {
    id: "clash-soft",
    version: 3,
    pack: "coordination",
    pairsOnly: true,
    severity: "warning",
    title: "Closer than the clearance distance",
    scope: "element",
    kinds: ["run_segment", "run_fitting", "part", "duct_segment", "equipment"],
    run: (ctx, el) => {
      const tol = ctx.config.tolerance_in * MM_PER_IN;
      const units = unitSystemOf(ctx.model);
      for (const p of pairsOf(ctx, el)) {
        if (p.linkedFace || linkedContact(el, p.other) || isHardOverlap(p, tol) || otherSideSpeaks(ctx, el, p) || p.crossing) continue;
        if (rooftopPortContact(ctx, el, p) || supportContact(ctx, el, p) || bearingContact(ctx, el, p.other, p.measure, SERVICE_OVERLAP_EPS_MM)) continue;
        const a = ctx.name(el.id);
        const b = otherName(ctx, p.other);
        const clearance = lengthText(p.clearanceMm, units);
        const sectionHint = compoundSectionHint(p);
        if (sectionHint) {
          const relation = p.measure.kind === "gap" ? `is ${fineLengthText(p.measure.gapMm, units)} from` : p.measure.depthMm > SERVICE_OVERLAP_EPS_MM ? "overlaps" : "touches";
          emitPair(ctx, "clash-soft", "warning", el, p, `${a} ${relation} the section of ${b} (clearance ${clearance})`, sectionHint, moveTool(el));
          continue;
        }
        if (p.measure.kind === "overlap") {
          if (p.measure.depthMm > SERVICE_OVERLAP_EPS_MM) {
            const depth = fineLengthText(p.measure.depthMm, units);
            const message = `${a} overlaps ${b} by ${depth} (clearance ${clearance})`;
            const hint = `move or reroute ${a} by at least ${lengthText(p.measure.depthMm + p.clearanceMm, units, { round: "up" })} (${depth} overlap + ${clearance} clearance)`;
            emitPair(ctx, "clash-soft", "warning", el, p, message, hint, moveTool(el));
          } else {
            const message = `${a} touches ${b} (clearance ${clearance})`;
            emitPair(ctx, "clash-soft", "warning", el, p, message, `give ${a} ${lengthText(p.clearanceMm, units, { round: "up" })} more room`, moveTool(el));
          }
          continue;
        }
        if (p.measure.kind !== "gap") continue;
        const gap = p.measure.gapMm;
        const message = `${a} is ${fineLengthText(gap, units)} from ${b} (clearance ${clearance})`;
        emitPair(ctx, "clash-soft", "warning", el, p, message, `give ${a} ${lengthText(p.clearanceMm - gap, units, { round: "up" })} more room`, moveTool(el));
      }
    },
  },
  {
    // When several agents build one model, one thing gets built twice: a device on its symbol and again on its label, two steps' bollards.
    id: "duplicate-footprint",
    version: 1,
    pack: "coordination",
    severity: "warning",
    title: "Two slabs or same-category parts overlap more than 90% of the smaller footprint (generic parts must share a family)",
    scope: "element",
    kinds: ["part", "slab"],
    run: (ctx, el) => duplicateFootprints(ctx, el),
  },
  // Against linked discipline drawings (DWG, DXF, vector PDF) rather than solids.
  ...linkedDrawingRules,
];
