import { catalogueSectionOf, incompatibleSection } from "../elements/member-catalogue";
import { counterClockwise, SECTION_OUTLINE_MAX_POINTS, sectionHoleProblem, sectionOutlineBox, sectionOutlineProblem } from "../elements/member-section";
import { type Beam, type Column, type SectionPoint, type Vec2 } from "../types";
import { roundPlan } from "./shape";
import { OUTLINE_WITH_HOLES, type ImportExtrusion, type ImportPoint, type ImportProduct } from "./types";

/**
 * A beam or column whose section is one closed outline (an I, H, L, angle or lintel read exactly from the file)
 * comes in with that outline (`sectionOutline`), placed around the file's own line or point (where its solid is
 * placed), so a section drawn off-centre or top-aligned stays where it was. It converts only when the stored member,
 * drawn back, puts every corner of the file's shape within `MATCH_MM` of where the file has it; otherwise it stays
 * linked and the reason says why.
 */

/** How far a drawn-back corner may be from the file's, mm. */
const MATCH_MM = 1;
/** Level, or plumb: the sweep's run across (or rise along) under this part of its length. */
const STRAIGHT = 1e-6;

/** Why an outline can't come in, in words. */
export type OutlineReason = { readonly reason: string };

/** A beam's own section, as the importer stores it. `start` / `end`: its line in plan; `topZ`: the line's height (the section's top). */
export interface BeamOutline {
  readonly hole?: readonly SectionPoint[];
  readonly outline: readonly SectionPoint[];
  readonly widthMm: number;
  readonly depthMm: number;
  readonly start: Vec2;
  readonly end: Vec2;
  readonly topZ: number;
}

/** A column's own section, as the importer stores it, in its turned axes around `position`. */
export interface ColumnOutline {
  readonly holes?: readonly (readonly SectionPoint[])[];
  readonly outline: readonly SectionPoint[];
  readonly size: Vec2;
  readonly position: Vec2;
  readonly rotationDeg: number;
}

const r2 = (n: number): number => Math.round(n * 100) / 100 + 0;
const add = (a: ImportPoint, b: ImportPoint): ImportPoint => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

/** The outline's corners without a repeated one (a polyline closed by repeating its first point). */
function corners(base: readonly ImportPoint[]): readonly ImportPoint[] {
  const out: ImportPoint[] = [];
  for (const q of base) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(q.x - last.x, q.y - last.y, q.z - last.z) > 1e-3) out.push(q);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && first && last && Math.hypot(first.x - last.x, first.y - last.y, first.z - last.z) <= 1e-3) out.pop();
  return out;
}

/** The one extrusion a member's outline can come from (its corners once each), or why not; null when it isn't that kind of shape at all. */
function onlyOutline(p: ImportProduct, catalogueColumn = false): ImportExtrusion | OutlineReason | null {
  const [only, ...rest] = p.geometry.extrusions;
  if (!only || rest.length > 0) return null;
  const withHoles = p.geometry.unread === OUTLINE_WITH_HOLES && only.holes?.length &&
    (p.catalogueProfile ? catalogueColumn : only.polygonalVoid && only.holes.length === 1 && !only.negativeDepth);
  if (!withHoles && (p.geometry.unread || only.holes?.length)) return null;
  if (only.outerBound || only.topCuts?.length || only.footCuts?.length || only.rectangle || only.circle || !only.origin) return null;
  const base = corners(only.base);
  if (base.length > SECTION_OUTLINE_MAX_POINTS) return { reason: `its section has ${base.length} corners, and a section here has at most ${SECTION_OUTLINE_MAX_POINTS}` };
  return { ...only, base };
}

/** The outline in its own frame, counterclockwise, with any problem in words. */
function checked(points: readonly SectionPoint[]): readonly SectionPoint[] | OutlineReason {
  const outline = counterClockwise(points.map((q) => ({ x: r2(q.x), y: r2(q.y) })));
  const problem = sectionOutlineProblem(outline);
  return problem ? { reason: `its section can't be kept: ${problem.replace(/^a section outline /, "it ")}` } : outline;
}

/** Whether every point of `file` is within `MATCH_MM` of one of `drawn`, and the two have as many. */
function sameCorners(file: readonly ImportPoint[], drawn: readonly ImportPoint[]): boolean {
  return file.length === drawn.length && file.every((f) => drawn.some((d) => Math.hypot(f.x - d.x, f.y - d.y, f.z - d.z) <= MATCH_MM));
}

const NOT_KEPT = "its section, placed back along its line, wouldn't land where the file has it";

/**
 * A level beam's own outline across its line, or why it can't come in; null when the shape isn't one level sweep of
 * one closed outline (other rules give their own reasons).
 */
export function beamOutline(p: ImportProduct): BeamOutline | OutlineReason | null {
  const only = onlyOutline(p);
  if (!only || "reason" in only) return only;
  const { along, origin } = only;
  const run = Math.hypot(along.x, along.y);
  if (!origin || run < 1) return null;
  if (Math.abs(along.z) > STRAIGHT * run && Math.abs(along.z) > 0.01) return { reason: "it slopes" };
  const u = { x: along.x / run, y: along.y / run };
  const left = { x: -u.y, y: u.x };
  // Square ends: every corner of the section lies in the plane square to its length.
  if (only.base.some((q) => Math.abs((q.x - origin.x) * u.x + (q.y - origin.y) * u.y) > MATCH_MM / 2)) return { reason: "its ends aren't square to its length, and a beam here has square ends" };
  const across = only.base.map((q) => ({ x: (q.x - origin.x) * left.x + (q.y - origin.y) * left.y, y: q.z - origin.z }));
  const box = sectionOutlineBox(across);
  const outline = checked(across.map((q) => ({ x: q.x, y: q.y - box.maxY })));
  if ("reason" in outline) return outline;
  const own = sectionOutlineBox(outline);
  const start = roundPlan(origin);
  const end = roundPlan({ x: origin.x + along.x, y: origin.y + along.y });
  const topZ = origin.z + box.maxY;
  // Drawn back: the outline at each end of the stored line, at the stored top.
  const at = (q: SectionPoint, base: Vec2) => {
    const len = Math.hypot(end.x - start.x, end.y - start.y);
    const n = { x: -(end.y - start.y) / len, y: (end.x - start.x) / len };
    return { x: base.x + n.x * q.x, y: base.y + n.y * q.x, z: topZ + q.y };
  };
  const file = [...only.base, ...only.base.map((q) => add(q, along))];
  const drawn = [...outline.map((q) => at(q, start)), ...outline.map((q) => at(q, end))];
  if (!sameCorners(file, drawn)) return { reason: NOT_KEPT };
  const ring = only.holes?.[0];
  if (ring) {
    const inner = corners(ring);
    if (inner.length > SECTION_OUTLINE_MAX_POINTS || inner.some(q => Math.abs((q.x - origin.x) * u.x + (q.y - origin.y) * u.y) > 0.01)) return { reason: NOT_KEPT };
    const hole = checked(inner.map(q => ({ x: (q.x - origin.x) * left.x + (q.y - origin.y) * left.y, y: q.z - topZ })));
    if ("reason" in hole) return hole;
    const problem = sectionHoleProblem(outline, hole);
    if (problem) return { reason: problem };
    if (!sameCorners(inner, hole.map(q => at(q, start))) || !sameCorners(inner.map(q => add(q, along)), hole.map(q => at(q, end)))) return { reason: NOT_KEPT };
    return { outline, hole, widthMm: r2(own.width), depthMm: r2(own.depth), start, end, topZ };
  }
  return { outline, widthMm: r2(own.width), depthMm: r2(own.depth), start, end, topZ };
}

/**
 * An upright column's own plan outline in its turned axes around the file's point, or why it can't come in; null
 * when the shape isn't one plumb sweep of one closed outline (other rules give their own reasons). `rotationDeg`: the
 * column's turn from its own placement.
 */
export function columnOutline(p: ImportProduct, rotationDeg: number): ColumnOutline | OutlineReason | null {
  const only = onlyOutline(p, true);
  if (!only || "reason" in only) return only;
  const { along, origin } = only;
  if (!origin || !(Math.abs(along.z) > 1) || Math.hypot(along.x, along.y) > STRAIGHT * Math.abs(along.z)) return null;
  const z0 = Math.min(...only.base.map((q) => q.z));
  const z1 = Math.max(...only.base.map((q) => q.z));
  if (z1 - z0 > MATCH_MM / 2) return { reason: "its ends aren't level, and a column here has level ends" };
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const position = roundPlan(origin);
  const inFrame = (q: ImportPoint) => {
    const dx = q.x - position.x;
    const dy = q.y - position.y;
    return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
  };
  const holes: (readonly SectionPoint[])[] = [];
  for (const ring of only.holes ?? []) {
    const inner = corners(ring);
    if (inner.length > SECTION_OUTLINE_MAX_POINTS || inner.some((q) => Math.abs(q.z - z0) > 0.01)) return { reason: NOT_KEPT };
    const hole = checked(inner.map(inFrame));
    if ("reason" in hole) return hole;
    holes.push(hole);
  }
  const outline = checked(only.base.map(inFrame));
  if ("reason" in outline) return outline;
  const own = sectionOutlineBox(outline);
  const world = (q: SectionPoint, z: number) => ({ x: position.x + q.x * cos - q.y * sin, y: position.y + q.x * sin + q.y * cos, z });
  const file = [...only.base, ...only.base.map((q) => add(q, along))];
  const base = only.base[0]!.z;
  const drawn = [...outline.map((q) => world(q, base)), ...outline.map((q) => world(q, base + along.z))];
  if (!sameCorners(file, drawn)) return { reason: NOT_KEPT };
  if (!p.catalogueProfile && holes[0] && only.holes?.[0]) {
    const problem = sectionHoleProblem(outline, holes[0]);
    if (problem) return { reason: problem };
    const inner = corners(only.holes[0]);
    if (!sameCorners(inner, holes[0].map(q => world(q, base))) || !sameCorners(inner.map(q => add(q, along)), holes[0].map(q => world(q, base + along.z)))) return { reason: NOT_KEPT };
  }
  return { outline, ...(holes.length ? { holes } : {}), size: { x: r2(own.width), y: r2(own.depth) }, position, rotationDeg };
}

/**
 * A nominal section can replace its exported geometry only if every corner still agrees in the member's
 * frame, in boundary order. The source marker alone cannot prove that a downstream editor kept the profile.
 * Coordinates above are rounded to 0.01 mm. Accept a different first corner and either winding.
 */
export function matchesCatalogueOutline(record: Beam | Column, outline: readonly SectionPoint[], holes: readonly (readonly SectionPoint[])[] = []): boolean {
  const profile = catalogueSectionOf(record);
  if (!profile || !matchesRing(profile.outline, outline)) return false;
  const expected = profile.holes ?? [];
  return holes.length === expected.length && expected.every((ring, i) => matchesRing(ring, holes[i] ?? []));
}

function matchesRing(ring: readonly SectionPoint[], outline: readonly SectionPoint[]): boolean {
  if (ring.length !== outline.length || !outline.length) return false;
  const expected = counterClockwise(ring);
  const start = expected.findIndex((p) => Math.hypot(p.x - outline[0]!.x, p.y - outline[0]!.y) <= 0.01);
  return start >= 0 && outline.every((q, i) => {
    const p = expected[(start + i) % expected.length]!;
    return Math.hypot(p.x - q.x, p.y - q.y) <= 0.01;
  });
}

/** Keep the file's real outline, removing both sources of an incompatible catalogue weight. */
export function withNamedSectionChecked<T extends Beam | Column>(record: T): T {
  const mismatch = incompatibleSection(record);
  if (!mismatch) return record;
  const { [mismatch.field]: _name, ...values } = record.values ?? {};
  if (record.kind === "beam") return { ...record, values, sectionName: `${Math.round(record.widthMm ?? 0)}×${Math.round(record.depthMm ?? 0)}` };
  return { ...record, values };
}
