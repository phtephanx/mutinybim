import { IFC_IMPORT_RULE_POINT, rectangleAxis, roundPlan, verticalPrism, withoutPointsOnEdges, type BimElement, type ImportExtrusion, type ImportProduct, type ImportRuleContext, type ImportRuleDef, type ImportRuleResult, type Level, type Vec2 } from "@permitzip/bim-kernel";
import { measureIn } from "@permitzip/bim-units";
import { RAILING_KIND } from "./railing";
import { ROOF_KIND, roofFacets, STAIR_KIND, stairGeometry, stairLayout, stairTread, type RoofFacet, type RoofRecord, type StairRecord } from "./kinds";

/**
 * Roofs and stairs from a linked model (`kernel.ifc_import_rule`): an
 * `IfcRoof` becomes a roof from its body's footprint, thickness and height
 * (its `ROOF` slab part is how it is made, not a second record). A roof with
 * no body of its own is read from the slabs it is made of: sloped plates with
 * plumb edges become one shed, gable or hip roof when together they are
 * exactly one, else a roof per plate; its slabs come in with it. An
 * `IfcStair` becomes one straight run from its steps (its flight's risers
 * and treads), rising to the level above. A stair written as its flights
 * (no shape of its own) becomes one stair from them: one flight a straight
 * run; two flights at one going and rise a straight run with a landing, an
 * L or a U, as the second sits to the first. Anything else stays linked with
 * its reason.
 */

const round = (n: number): number => Math.round(n * 10) / 10;
const fail = (reason: string): ImportRuleResult => ({ ok: false, reason });
const FLAT_MM = 1;

function needLevel(ctx: ImportRuleContext, p: ImportProduct): Level | string {
  return ctx.level(p) ?? "it isn't on a storey this model has a level for";
}

function base(ctx: ImportRuleContext, p: ImportProduct, level: Level) {
  const values = ctx.values(p);
  return {
    id: ctx.idFor(p.sourceId),
    version: 0,
    authoredRev: {},
    partition: ctx.partition(level),
    provenance: ctx.provenance(p),
    ...(ctx.cls.source === "builtin" ? {} : { classId: ctx.cls.id }),
    ...(Object.keys(values).length > 0 ? { values } : {}),
  };
}

/** A block of a body: a horizontal footprint pushed up (its sides may lean), bottom and top heights. */
interface Block {
  readonly outline: readonly Vec2[];
  readonly bottom: number;
  readonly top: number;
}

function blockOf(x: ImportExtrusion): Block | null {
  const zs = x.base.map((q) => q.z);
  if (zs.length < 3 || Math.max(...zs) - Math.min(...zs) > FLAT_MM || Math.abs(x.along.z) < FLAT_MM) return null;
  const z0 = zs[0] ?? 0;
  const outline = [...x.base.map((q) => ({ x: q.x, y: q.y })), ...x.base.map((q) => ({ x: q.x + x.along.x, y: q.y + x.along.y }))];
  return { outline, bottom: Math.min(z0, z0 + x.along.z), top: Math.max(z0, z0 + x.along.z) };
}

const SLOPED_ROOF = "its roof isn't made of flat pieces (a sloped or curved surface)";

/** Every block of the body, or why the body can't be read as flat blocks. */
function blocksOf(p: ImportProduct, what: string): Block[] | string {
  if (p.geometry.unread) return `its shape is ${p.geometry.unread}`;
  if (p.geometry.extrusions.length === 0) return `it has no ${what} body of its own to read`;
  const blocks: Block[] = [];
  for (const x of p.geometry.extrusions) {
    const b = blockOf(x);
    if (!b) return what === "roof" ? SLOPED_ROOF : `its ${what} isn't made of flat pieces (a sloped or curved surface)`;
    blocks.push(b);
  }
  return blocks;
}

function hull(points: readonly Vec2[]): Vec2[] {
  const q = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (q.length < 3) return q;
  const cross = (o: Vec2, a: Vec2, b: Vec2): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (pts: readonly Vec2[]): Vec2[] => {
    const out: Vec2[] = [];
    for (const v of pts) {
      while (out.length >= 2 && cross(out[out.length - 2] as Vec2, out[out.length - 1] as Vec2, v) <= 0) out.pop();
      out.push(v);
    }
    return out;
  };
  const lower = half(q);
  const upper = half([...q].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** A plate's edges count as plumb when its far face moves this little across, mm. */
const PLUMB_MM = 0.5;
/** A roof's face matches a plate of the file to this, mm. */
const MATCH_MM = 2;
/** A plate rising less than this per unit run is flat. */
const FLAT_RISE = 1e-4;

/** A sloped plate: a plan outline pushed straight up (plumb edges) from an underside that is one plane. */
interface Plate {
  readonly outline: readonly Vec2[];
  /** The underside's corners, mm above project zero. */
  readonly corners: readonly { readonly at: Vec2; readonly z: number }[];
  /** How far the underside rises per unit run, along x and y. */
  readonly rise: Vec2;
  /** Measured straight up. */
  readonly thickness: number;
}

const SLOPED_OPENING = "a sloped roof here cannot preserve a separate opening cut through it";

const NOT_PLUMB = "a sloped plate of it has edges that aren't plumb (cut square to its slope), and a roof here has plumb edges";

/** A solid as a sloped plate, or why it isn't one. */
function plateOf(x: ImportExtrusion): Plate | string {
  if (x.outerBound) return "the outline of a plate of it isn't read exactly";
  if ((x.holes?.length ?? 0) > 0 || (x.topCuts?.length ?? 0) > 0) return "a plate of it has holes or cuts in it";
  if (Math.hypot(x.along.x, x.along.y) > PLUMB_MM || Math.abs(x.along.z) < FLAT_MM) return NOT_PLUMB;
  const under = x.along.z > 0 ? x.base : x.base.map((q) => ({ x: q.x + x.along.x, y: q.y + x.along.y, z: q.z + x.along.z }));
  // The underside's normal (Newell), and the plane it gives.
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < under.length; i++) {
    const a = under[i] as ImportExtrusion["base"][number];
    const b = under[(i + 1) % under.length] as ImportExtrusion["base"][number];
    nx += (a.y - b.y) * (a.z + b.z);
    ny += (a.z - b.z) * (a.x + b.x);
    nz += (a.x - b.x) * (a.y + b.y);
  }
  const o = under[0];
  if (!o || Math.abs(nz) < 1e-9 * Math.hypot(nx, ny, nz)) return "a plate of it stands upright";
  const rise = { x: -nx / nz, y: -ny / nz };
  const zAt = (p: Vec2): number => o.z + rise.x * (p.x - o.x) + rise.y * (p.y - o.y);
  if (under.some((q) => Math.abs(q.z - zAt(q)) > FLAT_MM)) return "the underside of a plate of it isn't one plane";
  const corners: { at: Vec2; z: number }[] = [];
  for (const q of under) {
    const last = corners[corners.length - 1];
    if (!last || Math.hypot(q.x - last.at.x, q.y - last.at.y) > 0.1) corners.push({ at: { x: q.x, y: q.y }, z: q.z });
  }
  const first = corners[0];
  const end = corners[corners.length - 1];
  if (first && end && corners.length > 1 && Math.hypot(first.at.x - end.at.x, first.at.y - end.at.y) <= 0.1) corners.pop();
  const outline = corners.map((c) => c.at);
  if (corners.length < 3 || planArea(outline) < 1) return "a plate of it has no area in plan";
  return { outline, corners, rise, thickness: Math.abs(x.along.z) };
}

/** An outline without the corners that lie on a straight edge (within a tenth of a millimetre). */
function straight(poly: readonly Vec2[]): Vec2[] {
  return poly.filter((p, i) => {
    const a = poly[(i + poly.length - 1) % poly.length] as Vec2;
    const b = poly[(i + 1) % poly.length] as Vec2;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    return len === 0 || Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len > 0.1;
  });
}

function planArea(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % poly.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s / 2);
}

function perimeter(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % poly.length] as Vec2;
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return s;
}

/** Whether `p` is inside the convex or simple polygon `poly`, or within `tol` of its edge. */
function within(poly: readonly Vec2[], p: Vec2, tol: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Vec2;
    const b = poly[j] as Vec2;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    if (Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)) <= tol) return true;
  }
  return inside;
}

/** Whether a face of a roof is exactly this plate: the same plan outline, and the same underside at every corner. */
function sameFace(face: RoofFacet, plate: Plate, baseMm: number): boolean {
  if (Math.abs(planArea(face.outline) - planArea(plate.outline)) > perimeter(plate.outline) * MATCH_MM) return false;
  return plate.corners.every((c) => within(face.outline, c.at, MATCH_MM)
    && Math.abs(baseMm + face.rise.x * (c.at.x - face.low.x) + face.rise.y * (c.at.y - face.low.y) - c.z) <= MATCH_MM);
}

/** Whether the roof's body is exactly these plates, one face each. */
function isExactly(roof: RoofRecord, plates: readonly Plate[], levelMm: number): boolean {
  if (plates.some((p) => Math.abs(p.thickness - roof.thicknessMm) > PLUMB_MM)) return false;
  const faces = roofFacets(roof);
  if (faces.length !== plates.length) return false;
  const used = new Set<number>();
  for (const plate of plates) {
    const i = faces.findIndex((f, k) => !used.has(k) && sameFace(f, plate, levelMm + roof.baseOffsetMm));
    if (i < 0) return false;
    used.add(i);
  }
  return true;
}

const directionOf = (rise: Vec2): number => {
  const deg = (Math.atan2(rise.y, rise.x) * 180) / Math.PI;
  return Math.round((((deg % 360) + 360) % 360) * 1e4) / 1e4;
};
const riseOf = (rise: Vec2): number => Math.round(Math.hypot(rise.x, rise.y) * 1e6) / 1e6;

/** One roof that is exactly these plates (a shed, a gable or a hip), or null when none is. */
function oneRoof(plates: readonly Plate[], level: Level, id: RoofRecord["id"]): RoofRecord | null {
  const first = plates[0];
  if (!first) return null;
  const thicknessMm = round(first.thickness);
  const corners = plates.flatMap((p) => p.corners);
  const eaves = Math.min(...corners.map((c) => c.z));
  const made = (outline: readonly Vec2[], baseMm: number, form: RoofRecord["form"], rise: Vec2): RoofRecord => ({
    id, kind: ROOF_KIND, levelId: level.id, outline: outline.map(roundPlan), thicknessMm, baseOffsetMm: round(baseMm - level.elevationMm), form,
    ...(form === "flat" ? {} : { slope: { directionDeg: directionOf(rise), rise: riseOf(rise) } }),
  });
  const tries: RoofRecord[] = [];
  if (plates.length === 1) {
    const flat = Math.hypot(first.rise.x, first.rise.y) < FLAT_RISE;
    tries.push(made(first.outline, eaves, flat ? "flat" : "shed", first.rise));
  } else if (plates.every((p) => Math.hypot(p.rise.x, p.rise.y) >= FLAT_RISE)) {
    const all = straight(hull(corners.map((c) => c.at)));
    if (plates.length === 2) for (const p of plates) tries.push(made(all, eaves, "gable", p.rise));
    if (plates.length === 4) tries.push(made(all, eaves, "hip", first.rise));
  }
  return tries.find((r) => isExactly(r, plates, level.elevationMm)) ?? null;
}

/** The sloped plates of a body, or why it isn't made of them. */
function platesOf(extrusions: readonly ImportExtrusion[]): Plate[] | string {
  const plates: Plate[] = [];
  for (const x of extrusions) {
    const plate = plateOf(x);
    if (typeof plate === "string") return plate;
    plates.push(plate);
  }
  return plates;
}

/** A roof with no body of its own, from the slabs it is made of. */
function fromParts(p: ImportProduct, parts: readonly string[], ctx: ImportRuleContext, level: Level): ImportRuleResult {
  const slabs: ImportProduct[] = [];
  for (const id of parts) {
    const part = ctx.product?.(id) ?? null;
    if (!part) return fail("a part it is made of wasn't read from the file");
    if (part.entity !== "IfcSlab" && !part.generalEntities?.includes("IfcSlab")) return fail("a part it is made of isn't a slab");
    if (ctx.converted(id)) return fail("a part it is made of came in on its own");
    if (part.geometry.unread) return fail(`the shape of a part it is made of is ${part.geometry.unread}`);
    // A single ROOF slab can carry all facets of the aggregate. Do not
    // conflate material layers or a collection of flat floor slabs with it.
    if (part.geometry.extrusions.length === 0) return fail("a part it is made of has no body to read");
    if (part.geometry.extrusions.length > 1 && (parts.length !== 1 || part.predefinedType !== "ROOF")) return fail("a part it is made of is several solids (layers or pieces)");
    slabs.push(part);
  }
  const plates = platesOf(slabs.flatMap((s) => s.geometry.extrusions));
  if (typeof plates === "string") return fail(plates);
  const flatRoofPart = p.predefinedType === "FLAT_ROOF" && slabs[0]?.predefinedType === "ROOF" && plates.length === 1;
  if (!flatRoofPart && plates.every((q) => Math.hypot(q.rise.x, q.rise.y) < FLAT_RISE)) return fail("its parts are flat, and come in on their own as slabs");
  // Separate openings are counted on the host, even when the plate profile is unbroken.
  if ((p.openings ?? 0) > 0 || slabs.some((s) => (s.openings ?? 0) > 0)) return fail(SLOPED_OPENING);
  const madeOf = slabs.map((s) => s.sourceId);
  const roof = oneRoof(plates, level, ctx.idFor(p.sourceId));
  if (roof) return { ok: true, records: [{ ...base(ctx, p, level), ...roof } as unknown as BimElement], madeOf };
  if (plates.length !== slabs.length) return fail("a part it is made of is several solids (layers or pieces)");
  // Not one roof: each plate is a roof of its own, as its slab.
  const records: BimElement[] = [];
  for (const [i, slab] of slabs.entries()) {
    const plate = oneRoof([plates[i] as Plate], level, ctx.idFor(slab.sourceId));
    if (!plate) return fail("a plate of it isn't one a roof here can be");
    records.push({ ...base(ctx, slab, level), ...plate } as unknown as BimElement);
  }
  ctx.note(`${p.name?.trim() || p.sourceId}: its ${slabs.length} sloped parts aren't one shed, gable or hip roof here, so each came in as a roof of its own`);
  return { ok: true, records, madeOf };
}

export const ROOF_IMPORT_RULE: ImportRuleDef = {
  id: "architecture.roof",
  label: "Flat roofs",
  forKinds: [ROOF_KIND],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    if (p.geometry.extrusions.length === 0 && !p.geometry.unread && p.parts && p.parts.length > 0) return fromParts(p, p.parts, ctx, level);
    const blocks = blocksOf(p, "roof");
    if (blocks === SLOPED_ROOF) {
      if ((p.openings ?? 0) > 0) return fail(SLOPED_OPENING);
      // A body of sloped plates: one roof when they are exactly one.
      const plates = platesOf(p.geometry.extrusions);
      if (typeof plates === "string") return fail(plates);
      const roof = oneRoof(plates, level, ctx.idFor(p.sourceId));
      if (!roof) return fail("its sloped plates aren't one shed, gable or hip roof here");
      return { ok: true, records: [{ ...base(ctx, p, level), ...roof } as unknown as BimElement] };
    }
    if (typeof blocks === "string") return fail(blocks);
    const outline = hull(blocks.flatMap((b) => b.outline)).map(roundPlan);
    if (outline.length < 3) return fail("its footprint has no area");
    const bottom = Math.min(...blocks.map((b) => b.bottom));
    const top = Math.max(...blocks.map((b) => b.top));
    if (blocks.length > 1) ctx.note(`${p.name?.trim() || p.sourceId}: its openings come in on their own; the roof is drawn round them`);
    const roof: RoofRecord = { id: ctx.idFor(p.sourceId), kind: ROOF_KIND, levelId: level.id, outline, thicknessMm: round(top - bottom), baseOffsetMm: round(bottom - level.elevationMm) };
    return { ok: true, records: [{ ...base(ctx, p, level), ...roof } as unknown as BimElement] };
  },
};

function numberIn(p: ImportProduct, set: string, key: string): number | null {
  const v = p.properties[set]?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** A block's narrowest width in plan, across any side of its outline's hull. */
function narrowest(outline: readonly Vec2[]): number {
  const h = hull(outline);
  let best = Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i] as Vec2;
    const b = h[(i + 1) % h.length] as Vec2;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1e-6) continue;
    const n = { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
    const d = h.map((q) => (q.x - a.x) * n.x + (q.y - a.y) * n.y);
    best = Math.min(best, Math.max(...d) - Math.min(...d));
  }
  return h.length < 3 ? 0 : best;
}

/** A tread is at least this deep in plan; a thinner block is a riser plate or a nosing. */
const TREAD_MIN_MM = 100;
/** Steps of one flight agree in going and rise, and flights in width, to this much. */
const STEP_MM = 2;

/** One straight flight read from its treads: foot and top in plan, width, going and rise, and its heights. */
interface Flight {
  readonly treads: readonly Block[];
  readonly start: Vec2;
  readonly end: Vec2;
  readonly u: Vec2;
  readonly widthMm: number;
  readonly goingMm: number;
  readonly riseMm: number;
  readonly risers: number;
  /** Floor under its first riser, and the floor its last riser reaches. */
  readonly z0: number;
  readonly z1: number;
}

/** The middle of a block's plan: its hull's centroid by area (a repeated corner doesn't pull it). */
function centre(o: readonly Vec2[]): Vec2 {
  const h = hull(o);
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < h.length; i++) {
    const p = h[i] as Vec2;
    const q = h[(i + 1) % h.length] as Vec2;
    const c = p.x * q.y - q.x * p.y;
    a += c;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  if (Math.abs(a) < 1e-9) return { x: h.reduce((s, q) => s + q.x, 0) / Math.max(1, h.length), y: h.reduce((s, q) => s + q.y, 0) / Math.max(1, h.length) };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const minus = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });

/** Keep the actual profile of each step and landing. A convex hull can fill a re-entrant notch. */
function stairPlate(x: ImportExtrusion): Block | null {
  if (x.circle || x.outerBound || x.holes?.length || x.topCuts?.length || Math.hypot(x.along.x, x.along.y) > PLUMB_MM || Math.abs(x.along.z) < FLAT_MM) return null;
  return verticalPrism({ extrusions: [x], bounds: null, unread: null });
}

/** One reading must account for both dimensions. Never combine a rise from one with a going from another. */
function dimensionMismatch(f: ImportProduct, riseMm: number, goingMm: number): string | null {
  const attrs = f.measuredAttributes;
  if (!attrs?.RiserHeight && !attrs?.TreadLength) return null;
  let rise = false;
  let going = false;
  for (const reading of [attrs, ...(f.measuredAttributeAlternatives ?? [])]) {
    const matches = (key: "RiserHeight" | "TreadLength", mm: number) => {
      const measure = reading[key];
      return !attrs[key] || (measure?.kind === "length" && Math.abs(measureIn(measure, "mm") - mm) <= STEP_MM);
    };
    const h = matches("RiserHeight", riseMm);
    const d = matches("TreadLength", goingMm);
    if (h && d) return null;
    rise ||= h;
    going ||= d;
  }
  if (!rise) return "a flight's stated rise differs from its treads";
  if (!going) return "a flight's stated going differs from its treads";
  return "a flight's stated rise and going use inconsistent units";
}

/** A flight from its treads (one per rise, climbing in one straight line at one going), or why it can't be read so. */
function flightOf(f: ImportProduct): Flight | string {
  if (f.predefinedType && !["STRAIGHT", "NOTDEFINED", "USERDEFINED"].includes(f.predefinedType)) return `the file calls a flight ${f.predefinedType}, and a stair here has straight flights`;
  if ((f.openings ?? 0) > 0) return "a flight of it has openings cut through it";
  if (f.geometry.unread) return `a flight's shape is ${f.geometry.unread}`;
  const blocks = f.geometry.extrusions.map(stairPlate);
  if (blocks.length === 0) return "a flight of it has no shape to read";
  if (!blocks.every((b): b is Block => b !== null)) return "a flight of it isn't made of flat pieces (a sloped or curved surface)";
  const treads = blocks.filter((b) => narrowest(b.outline) >= TREAD_MIN_MM).sort((a, b) => a.top - b.top);
  if (treads.length < 2) return "a flight of it has fewer than two treads to read";
  for (let i = 1; i < treads.length; i++) if ((treads[i] as Block).top - (treads[i - 1] as Block).top < STEP_MM) return "a flight of it has more than one tread at one height";
  const mids = treads.map((t) => centre(t.outline));
  const lo = mids[0] as Vec2;
  const hi = mids[mids.length - 1] as Vec2;
  const d = Math.hypot(hi.x - lo.x, hi.y - lo.y);
  if (d < FLAT_MM) return "a flight of it doesn't climb in plan";
  const u = { x: (hi.x - lo.x) / d, y: (hi.y - lo.y) / d };
  const n = { x: -u.y, y: u.x };
  const goingMm = d / (treads.length - 1);
  const riseMm = ((treads[treads.length - 1] as Block).top - (treads[0] as Block).top) / (treads.length - 1);
  for (let i = 0; i < treads.length; i++) {
    const m = minus(mids[i] as Vec2, lo);
    const off = (treads[i] as Block).top - (treads[0] as Block).top - i * riseMm;
    if (Math.abs(dot(m, n)) > STEP_MM || Math.abs(dot(m, u) - i * goingMm) > STEP_MM || Math.abs(off) > STEP_MM) {
      return "a flight of it doesn't climb in one straight line at one going and rise (winders or a curve)";
    }
  }
  const across = treads.flatMap((t) => t.outline.map((q) => dot(q, n)));
  const c0 = Math.min(...across);
  const c1 = Math.max(...across);
  // Every tread the whole flight wide: a wider first step would widen the stair drawn here from foot to top.
  for (const t of treads) {
    const own = t.outline.map((q) => dot(q, n));
    if (Math.min(...own) - c0 > STEP_MM || c1 - Math.max(...own) > STEP_MM) return "a flight of it has treads of different widths";
  }
  const risers = treads.length + 1;
  const attrs = f.measuredAttributes;
  for (const stated of [numberIn(f, "Pset_StairFlightCommon", "NumberOfRiser"), attrs?.NumberOfRisers?.value]) {
    if (stated != null && stated !== risers) return `a flight of it says ${stated} risers but has ${treads.length} treads`;
  }
  const count = attrs?.NumberOfTreads?.value;
  if (count !== undefined && count !== treads.length) return `a flight of it says ${count} treads but has ${treads.length}`;
  const mismatch = dimensionMismatch(f, riseMm, goingMm);
  if (mismatch) return mismatch;
  // Centred across the treads, from the first riser to the last.
  const side = { x: n.x * ((c0 + c1) / 2 - dot(lo, n)), y: n.y * ((c0 + c1) / 2 - dot(lo, n)) };
  const at = (k: number): Vec2 => ({ x: lo.x + side.x + u.x * k, y: lo.y + side.y + u.y * k });
  const z0 = (treads[0] as Block).top - riseMm;
  return { treads, start: at(-goingMm / 2), end: at(d + goingMm / 2), u, widthMm: c1 - c0, goingMm, riseMm, risers, z0, z1: z0 + risers * riseMm };
}

/** How far the stair drawn here may stand from the file's flights and landing, mm. */
const DRAWN_MM = 10;

const NO_LANDING = "the file gives no landing it can read between its flights";

/** A stair from its flights: the stair, with the landing depth still to take from the file's landing (a U), or why it stays linked. */
function stairFromFlights(read: readonly Flight[], landings: readonly ImportProduct[], level: Level, top: Level, id: StairRecord["id"]): StairRecord | string {
  const [f1, f2] = read as [Flight, Flight | undefined];
  const stair: StairRecord = { id, kind: STAIR_KIND, levelId: level.id, topLevelId: top.id, start: roundPlan(f1.start), end: roundPlan(f1.end), widthMm: round(f1.widthMm) };
  if (!f2) return { ...stair, risers: f1.risers };
  if (Math.abs(f2.widthMm - f1.widthMm) > STEP_MM) return "its flights aren't one width";
  if (Math.abs(f2.goingMm - f1.goingMm) > STEP_MM || Math.abs(f2.riseMm - f1.riseMm) > STEP_MM) return "its flights aren't at one going and rise";
  if (Math.abs(f2.z0 - f1.z1) > STEP_MM) return "its second flight doesn't start where its first one ends";
  const both = { risers: f1.risers + f2.risers, flight1Risers: f1.risers };
  const turn = dot(f1.u, f2.u);
  const n = { x: -f1.u.y, y: f1.u.x };
  const gap = minus(f2.start, f1.end);
  // Straight on, past a landing.
  if (turn > 0.999) return { ...stair, end: roundPlan(f2.end), ...both, landingDepthMm: round(dot(gap, f1.u)) };
  // A quarter turn: the second flight leaves the landing's middle, square to the first.
  if (Math.abs(turn) < 0.001) return { ...stair, ...both, form: "l_shape", turn: dot(f2.u, n) > 0 ? "left" : "right", landingDepthMm: round(2 * dot(gap, f1.u)) };
  if (turn > -0.999) return "its flights turn at an angle other than a quarter or a half turn";
  // A half turn: the second flight comes back beside the first. How deep the landing is, only the file's landing says.
  const side = dot(gap, n);
  if (landings.length === 0) return NO_LANDING;
  const far = Math.max(...landings.flatMap((q) => q.geometry.extrusions.flatMap((x) => x.base)).map((q) => dot(minus(q, f1.end), f1.u)));
  if (Math.abs(side) < f1.widthMm - STEP_MM) return "its flights overlap in plan";
  return { ...stair, ...both, form: "u_shape", turn: side > 0 ? "left" : "right", wellGapMm: round(Math.max(0, Math.abs(side) - f1.widthMm)), landingDepthMm: round(far) };
}

const apart = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Match actual rectangular walking surfaces, regardless of which corner starts the file's outline. */
function sameSurface(file: Block, drawn: { readonly outline: readonly Vec2[]; readonly zTop: number }): boolean {
  const corners = withoutPointsOnEdges(file.outline);
  return Math.abs(file.top - drawn.zTop) <= DRAWN_MM && rectangleAxis(corners) !== null
    && corners.every((p) => drawn.outline.some((q) => apart(p, q) <= DRAWN_MM))
    && drawn.outline.every((q) => corners.some((p) => apart(p, q) <= DRAWN_MM));
}

/** Why the stair as it is drawn here isn't the file's flights and landing, or null when it is, within `DRAWN_MM`. */
function notAsDrawn(stair: StairRecord, read: readonly Flight[], landing: Block | null, level: Level, top: Level): string | null {
  const g = stairGeometry(stair, { [level.id]: level, [top.id]: top });
  if (!g) return "it doesn't rise to a level above its own";
  const drawn = stairLayout(stair, g, level.elevationMm);
  for (const [i, f] of read.entries()) {
    const d = drawn.flights[i];
    if (!d || d.risers !== f.risers || apart(d.start, f.start) > DRAWN_MM || apart(d.end, f.end) > DRAWN_MM || Math.abs(d.z0 - f.z0) > DRAWN_MM || Math.abs(d.z1 - f.z1) > DRAWN_MM) {
      return "a stair here can't be drawn with its flights where the file has them (its going, its landing or its turn differs)";
    }
    if (!f.treads.every((t, j) => sameSurface(t, stairTread(d, j)))) return "a tread isn't the rectangle a stair here draws";
  }
  const at = drawn.landings[0];
  if (!landing || !at) return null;
  return sameSurface(landing, at) ? null : "its landing isn't the plain rectangle a stair here draws between its flights";
}

/** A stair with no body of its own, from the flights it is made of and the landing between them. */
function stairFromParts(p: ImportProduct, parts: readonly string[], level: Level, ctx: ImportRuleContext): { readonly stair: StairRecord; readonly madeOf: readonly string[] } | string {
  const flights: { readonly id: string; readonly at: Flight }[] = [];
  const slabs: ImportProduct[] = [];
  for (const id of parts) {
    const part = ctx.product?.(id) ?? null;
    if (!part) return "a part it is made of wasn't read from the file";
    if (ctx.converted(id)) return "a part it is made of came in on its own";
    if (part.entity !== "IfcStairFlight") {
      slabs.push(part);
      continue;
    }
    const f = flightOf(part);
    if (typeof f === "string") return f;
    flights.push({ id, at: f });
  }
  if (flights.length === 0) return "it has no flights to read";
  if (flights.length > 2) return `it has ${flights.length} flights, and a stair here has one or two`;
  flights.sort((a, b) => a.at.z0 - b.at.z0);
  const read = flights.map((f) => f.at);
  const first = read[0] as Flight;
  const last = read[read.length - 1] as Flight;
  if (Math.abs(first.z0 - level.elevationMm) > DRAWN_MM) return "its first flight doesn't start on its level's floor";
  const top = ctx.levelAt?.(last.z1, DRAWN_MM) ?? null;
  if (!top || top.elevationMm <= level.elevationMm) return "its last flight doesn't end at the height of a level, and a stair here rises from one level to another";
  // The landing between its flights is drawn by the stair. One at its top or foot comes in on its own.
  const between = read.length < 2 ? [] : slabs.filter((s) => {
    const b = s.geometry.bounds;
    return !b || (b.max.z < last.z1 - last.riseMm && b.max.z > first.z0 + first.riseMm);
  });
  if (between.length > 1) return "it has more than one landing between its flights";
  const [slab] = between;
  let landing: Block | null = null;
  if (slab) {
    if (slab.geometry.unread) return `the shape of its landing is ${slab.geometry.unread}`;
    if ((slab.openings ?? 0) > 0) return "its landing has openings cut through it";
    const [only] = slab.geometry.extrusions;
    landing = only && slab.geometry.extrusions.length === 1 ? stairPlate(only) : null;
    if (!landing) return "its landing isn't one flat piece";
  }
  const stair = stairFromFlights(read, between, level, top, ctx.idFor(p.sourceId));
  if (typeof stair === "string") return stair;
  // The stair here draws a landing between two flights: one the file doesn't give would be made up.
  if (read.length === 2 && !landing) return NO_LANDING;
  const off = notAsDrawn(stair, read, landing, level, top);
  if (off) return off;
  return { stair, madeOf: [...flights.map((f) => f.id), ...between.map((s) => s.sourceId)] };
}

/** The forms a stair here is drawn in, by the predefined type a file says for each. */
const FORM_OF: Readonly<Record<string, string>> = { STRAIGHT_RUN_STAIR: "straight", TWO_STRAIGHT_RUN_STAIR: "straight_landing", QUARTER_TURN_STAIR: "l_shape", HALF_TURN_STAIR: "u_shape" };
const FORM_WORDS: Readonly<Record<string, string>> = { straight: "one straight run", straight_landing: "a straight run with a landing", l_shape: "an L", u_shape: "a U" };

export const STAIR_IMPORT_RULE: ImportRuleDef = {
  id: "architecture.stair",
  label: "Straight stairs",
  forKinds: [STAIR_KIND],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    const said = p.predefinedType && !["NOTDEFINED", "USERDEFINED"].includes(p.predefinedType) ? p.predefinedType : null;
    if (said !== null && !(said in FORM_OF)) return fail(`the file calls it ${said}, and a stair here is a straight run, an L or a U`);
    if (p.parts && p.parts.length > 0 && p.geometry.extrusions.length === 0 && !p.geometry.unread) {
      const made = stairFromParts(p, p.parts, level, ctx);
      if (typeof made === "string") return fail(made);
      const { stair, madeOf } = made;
      const form = stair.form ?? (stair.landingDepthMm ? "straight_landing" : "straight");
      if (said !== null && FORM_OF[said] !== form) return fail(`the file calls it ${said}, but its flights make ${FORM_WORDS[form]}`);
      return { ok: true, records: [{ ...base(ctx, p, level), ...stair } as unknown as BimElement], madeOf };
    }
    if (p.geometry.unread) return fail(`its shape is ${p.geometry.unread}`);
    // A body of steps reads as one straight run only.
    if (said !== null && said !== "STRAIGHT_RUN_STAIR") return fail(`the file calls it ${said}, and a stair here is read from its body only as one straight run`);
    const blocks = blocksOf(p, "stair");
    if (typeof blocks === "string") return fail(blocks);
    const name = p.name?.trim() || p.sourceId;
    const all = blocks.flatMap((b) => b.outline);
    let u: Vec2;
    let risers: number | null = numberIn(p, "Pset_StairCommon", "NumberOfRiser");
    if (blocks.length > 1) {
      // Steps climb from the foot: the run goes from the lowest step's middle towards the highest's.
      const mid = (b: Block): Vec2 => ({ x: b.outline.reduce((s, q) => s + q.x, 0) / b.outline.length, y: b.outline.reduce((s, q) => s + q.y, 0) / b.outline.length });
      const sorted = [...blocks].sort((a, b) => a.top - b.top);
      const lo = mid(sorted[0] as Block);
      const hi = mid(sorted[sorted.length - 1] as Block);
      const d = Math.hypot(hi.x - lo.x, hi.y - lo.y);
      if (d < FLAT_MM) return fail("its steps don't climb in one straight line");
      u = { x: (hi.x - lo.x) / d, y: (hi.y - lo.y) / d };
      risers ??= blocks.length + 1;
    } else {
      const axis = rectangleAxis(hull(all));
      if (!axis) return fail("its footprint isn't a rectangle (a turning or curved stair)");
      const d = Math.hypot(axis.end.x - axis.start.x, axis.end.y - axis.start.y);
      u = { x: (axis.end.x - axis.start.x) / d, y: (axis.end.y - axis.start.y) / d };
      ctx.note(`${name}: the file doesn't say which end is its foot; check its UP arrow`);
    }
    const along = all.map((q) => q.x * u.x + q.y * u.y);
    const across = all.map((q) => -q.x * u.y + q.y * u.x);
    const [a0, a1, c0, c1] = [Math.min(...along), Math.max(...along), Math.min(...across), Math.max(...across)];
    const c = (c0 + c1) / 2;
    const at = (a: number): Vec2 => roundPlan({ x: a * u.x - c * u.y, y: a * u.y + c * u.x });
    const stair: StairRecord = { id: ctx.idFor(p.sourceId), kind: STAIR_KIND, levelId: level.id, start: at(a0), end: at(a1), widthMm: round(c1 - c0), ...(risers !== null && risers >= 2 ? { risers: Math.round(risers) } : {}) };
    return { ok: true, records: [{ ...base(ctx, p, level), ...stair } as unknown as BimElement] };
  },
};

/** Why a railing the railing class takes stays linked (see `RAILING_IMPORT_RULE`). */
export const GUARDRAIL_LINKED = "the file marks it a guardrail, and a guardrail here is drawn from a plan path and an infill style, which the file doesn't give";

/**
 * Railings. A railing here is a level plan path drawn with its own posts and rails (`railing.ts`); a file gives only
 * the shape, and that drawing would never match it. So a railing the railing class doesn't take (no predefined type,
 * a handrail, a balustrade) comes in through the generic model as its exact pieces, when it is one box, prism or
 * cylinder. One it takes (GUARDRAIL) stays linked, saying what is missing.
 */
export const RAILING_IMPORT_RULE: ImportRuleDef = {
  id: "architecture.railing",
  label: "Railings",
  forKinds: [RAILING_KIND],
  convert: () => fail(GUARDRAIL_LINKED),
};

export const ARCHITECTURE_IMPORT_RULES: readonly ImportRuleDef[] = [ROOF_IMPORT_RULE, STAIR_IMPORT_RULE, RAILING_IMPORT_RULE];
export { IFC_IMPORT_RULE_POINT };
