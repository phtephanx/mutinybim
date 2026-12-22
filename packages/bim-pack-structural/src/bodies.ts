import { rectangularTube } from "./hss-designation";
import { beamTopZ, columnVerticalSpan, convexSections as kernelConvexSections, extrudeSection, memberSectionOutline, sweptSectionPieces, type BimElement, type CatalogueProfile, type ClassSolidPart, type ClassSolidsRow, type ConvexLoft, type Vec2 } from "@permitzip/bim-kernel";
import { elementTypeValue } from "@permitzip/bim-pack/runtime";
import { to } from "@permitzip/bim-units";
import { pedestalHeightMm, pedestalIsRound, sectionNameOf, steelSectionOf as sectionOf, STRUCT_KEYS } from "./frame";
import { STRUCTURAL_MATERIAL } from "./materials";
import { steelSectionNamed } from "./sections";
import { BLOCKOUTS_KEY, blockedOutSweep, readBlockouts, type Blockout } from "./blockouts";
import { computeButt, readFootingButts, type ButtResult } from "./footing-butt";
import { polygonArea, readFootingOutline, readFootingSteps, stepsVolumeMm3, toWorld, unionRegion } from "./footing-outline";
import { precastSectionById, withFlangeWidth, type PrecastSection, type ProfilePoint } from "./sections-precast";
import { wideFlangeOutline } from "./sections-stated";

/**
 * Structural 3D & section solids (`kernel.class_solids`):
 * - Steel beams (`struct.beam_steel`): 3-part AISC wide-flange I-beam (top
 *   flange, web, bottom flange) using exact section dimensions from `sections.ts`,
 *   or the ones given with the member (`sections-stated.ts`).
 * - Steel columns (`struct.column_steel`): 3-part AISC wide-flange H-column
 *   spanning exact `columnVerticalSpan` (`topLevelId`/`topOffsetMm`/`height`)
 *   and rotated by `placement.rotationDeg`.
 * - Precast concrete beams (`struct.beam_precast`): the catalogue profile
 *   (`sections-precast.ts`: double tee, inverted tee, L-beam, rectangular
 *   beam, spandrel) extruded from the beam's start to its end as one closed
 *   triangle mesh, so 3D views shade it and sections cut its real outline.
 *   The mesh carries the same profile as convex pieces (`convex`), so clash
 *   checks test a double tee's flange and stems and leave its troughs open.
 *   A beam's blockouts (`struct.blockouts`, `blockouts.ts`) are cut out of
 *   both: a column through the joint between two blocked-out tees meets no
 *   concrete in 3D, in sections, in the clash checks or in the takeoff.
 * - Pad footings (`struct.footing_pad`): concrete pad footing prism extending
 *   below its top-of-footing elevation by `struct.footing_thickness_mm`
 *   (default 18" = 457.2 mm).
 * - Every other footing (`struct.footing`): the same prism, only from a stated
 *   `struct.footing_thickness_mm` (an imported footing states its file's depth).
 * - Pile caps (`struct.pile_cap`): the same, from a stated thickness.
 * - Piles (`struct.pile`): a 16-sided round shaft from its top down by
 *   `struct.pile_length_mm` when specified on the pile or its type.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** A footing's thickness from its own or its type's value, mm; null when neither states a positive one. */
export function statedFootingThicknessMm(elements: Elements, el: BimElement): number | null {
  const raw = elementTypeValue(elements, el, "struct.footing_thickness_mm");
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
}

/** Shared by the pad footing solid, its field and its quantity: the stated thickness, else 18 in. */
export function footingThicknessMm(elements: Elements, el: BimElement): number {
  return statedFootingThicknessMm(elements, el) ?? 18 * 25.4;
}

function rotPoint(c: Vec2, dx: number, dy: number, cos: number, sin: number): Vec2 {
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
}

function rectPoly(c: Vec2, x0: number, x1: number, y0: number, y1: number, cos: number, sin: number): readonly Vec2[] {
  return [rotPoint(c, x0, y0, cos, sin), rotPoint(c, x1, y0, cos, sin), rotPoint(c, x1, y1, cos, sin), rotPoint(c, x0, y1, cos, sin)];
}

/** Physical dimensions of the named section, independent of the minimum thickness used for display. */
function steelProfile(name: string, valueOf?: (field: string) => unknown, column = false): CatalogueProfile | null {
  const sec = steelSectionNamed(name, valueOf?.(STRUCT_KEYS.sectionDefinition));
  if (!sec) return null;
  const outline = wideFlangeOutline(sec);
  const d = to(sec.depth, "mm");
  return {
    ...(sec.area === null ? {} : { areaMm2: to(sec.area, "m2") * 1e6 }),
    ...("stated" in sec ? { stated: true as const } : {}),
    outline: column ? outline.map(({ x, y }) => ({ x, y: y + d / 2 })) : outline,
  };
}

export const STEEL_BEAM_BODY: ClassSolidsRow = {
  classId: "struct.beam_steel",
  sectionCatalogue: { kind: "beam", field: STRUCT_KEYS.section, detailFields: [STRUCT_KEYS.sectionDefinition], lookup: steelProfile },
  label: "Wide-flange steel beam",
  solids(el, ctx) {
    // A beam with its own outline (from an IFC file) is drawn by the kernel from it, whatever section it names.
    if (el.kind !== "beam" || memberSectionOutline(el)) return null;
    const dx = el.end.x - el.start.x;
    const dy = el.end.y - el.start.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return null;
    const sec = sectionOf(ctx.elements, el);
    if (!sec) return [];
    const depth = to(sec.depth, "mm");
    const bf = to(sec.flangeWidth, "mm");
    // Display minima cannot change the clearance available inside the section.
    const tf = to(sec.flangeThickness, "mm");
    const tw = to(sec.webThickness, "mm");
    const p = el.placement?.kind === "line" ? el.placement : null;
    const startOff = p?.startOffsetMm ?? 0;
    const endOff = p?.endOffsetMm ?? 0;
    const vAlign = p?.vertical ?? "top";
    const zShift = vAlign === "bottom" ? depth : vAlign === "center" ? depth / 2 : 0;
    const zTopStart = ctx.floorMm + startOff + zShift;
    const zBotStart = zTopStart - depth;
    const dz = endOff - startOff;
    const ux = dx / len;
    const uy = dy / len;
    const tilt = Math.abs(dz) > 1e-6 ? { at: el.start, rise: { x: (dz / len) * ux, y: (dz / len) * uy } } : undefined;
    const nx = -uy;
    const ny = ux;
    const strip = (halfW: number): readonly Vec2[] => [
      { x: el.start.x + nx * halfW, y: el.start.y + ny * halfW },
      { x: el.end.x + nx * halfW, y: el.end.y + ny * halfW },
      { x: el.end.x - nx * halfW, y: el.end.y - ny * halfW },
      { x: el.start.x - nx * halfW, y: el.start.y - ny * halfW },
    ];
    const flangeOutline = strip(bf / 2);
    const webOutline = strip(tw / 2);
    const t = tilt ? { tilt0: tilt, tilt1: tilt } : {};
    const parts: ClassSolidPart[] = [
      {
        resolvedSection: true,
        shape: {
          form: "prisms",
          category: "structure",
          role: "architecture",
          blocks: [
            { outline: flangeOutline, z0: zTopStart - tf, z1: zTopStart, ...t },
            { outline: webOutline, z0: zBotStart + tf, z1: zTopStart - tf, ...t },
            { outline: flangeOutline, z0: zBotStart, z1: zBotStart + tf, ...t },
          ],
        },
      },
    ];
    return parts;
  },
};

export const STEEL_COLUMN_BODY: ClassSolidsRow = {
  classId: "struct.column_steel",
  sectionCatalogue: { kind: "column", field: STRUCT_KEYS.section, detailFields: [STRUCT_KEYS.sectionDefinition], lookup: (name, valueOf) => rectangularTube(name) ?? steelProfile(name, valueOf, true) },
  label: "Wide-flange steel column",
  solids(el, ctx) {
    if (el.kind !== "column" || memberSectionOutline(el)) return null;
    const span = columnVerticalSpan(ctx.elements, el, ctx.floorMm);
    if (span.heightMm <= 0) return null;
    const c = el.position;
    const rad = el.placement?.kind === "point" && el.placement.rotationDeg ? (el.placement.rotationDeg * Math.PI) / 180 : 0;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const tube = rectangularTube(sectionNameOf(ctx.elements, el));
    if (tube) {
      const x = tube.widthMm / 2;
      const y = tube.depthMm / 2;
      const t = tube.wallMm;
      const wall = (x0: number, x1: number, y0: number, y1: number) => ({
        outline: rectPoly(c, x0, x1, y0, y1, cos, sin), z0: span.baseZMm, z1: span.topZMm,
      });
      return [{ shape: { form: "prisms", category: "structure", role: "architecture", blocks: [
        wall(-x, x, -y, -y + t), wall(-x, x, y - t, y),
        wall(-x, -x + t, -y + t, y - t), wall(x - t, x, -y + t, y - t),
      ] } }];
    }
    const sec = sectionOf(ctx.elements, el);
    const dMm = sec ? to(sec.depth, "mm") : el.size.y;
    const bfMm = sec ? to(sec.flangeWidth, "mm") : el.size.x;
    // These prisms also define the column head for contact checks. Keep display minima in plan graphics.
    const tfMm = sec ? to(sec.flangeThickness, "mm") : Math.min(24, dMm * 0.15);
    const twMm = sec ? to(sec.webThickness, "mm") : Math.min(18, bfMm * 0.12);
    const hx = bfMm / 2;
    const hy = dMm / 2;
    return [
      {
        ...(sec ? { resolvedSection: true as const } : {}),
        shape: {
          form: "prisms",
          category: "structure",
          role: "architecture",
          blocks: [
            { outline: rectPoly(c, -hx, hx, hy - tfMm, hy, cos, sin), z0: span.baseZMm, z1: span.topZMm },
            { outline: rectPoly(c, -twMm / 2, twMm / 2, -hy + tfMm, hy - tfMm, cos, sin), z0: span.baseZMm, z1: span.topZMm },
            { outline: rectPoly(c, -hx, hx, -hy, -hy + tfMm, cos, sin), z0: span.baseZMm, z1: span.topZMm },
          ],
        },
      },
    ];
  },
};

/** The thickness a footing is drawn and measured at: a pad footing's (stated, else 18 in.), any other's stated one, else null. */
export function drawnFootingThicknessMm(elements: Elements, el: BimElement): number | null {
  return "classId" in el && el.classId === PAD_CLASS ? footingThicknessMm(elements, el) : statedFootingThicknessMm(elements, el);
}

const PAD_CLASS = "struct.footing_pad";

/**
 * A footing's plan outline in the world: its stated polygon (`struct.footing_outline`, in its own frame) or, with none,
 * the rectangle of its size turned by its rotation. Null when the size is no area or a stated outline can't be used.
 */
export function footingPlanOutline(el: BimElement): readonly Vec2[] | null {
  if (el.kind !== "component") return null;
  const stated = readFootingOutline("values" in el ? el.values : undefined);
  if (stated.kind === "invalid") return null;
  if (stated.kind === "ok") return stated.points.map((p) => toWorld(p, el.position, el.rotationDeg));
  const rad = (el.rotationDeg * Math.PI) / 180;
  const hx = el.size.x / 2;
  const hy = el.size.y / 2;
  if (!(hx > 0) || !(hy > 0)) return null;
  return rectPoly(el.position, -hx, hx, -hy, hy, Math.cos(rad), Math.sin(rad));
}

/**
 * A footing's footprint, mm²: the stated polygon's exact area, else its size box (as it always was). Null when a stated
 * outline can't be used, so a footing with a broken outline reports no area or volume rather than a wrong one.
 */
export function footingFootprintMm2(el: BimElement): number | null {
  if (el.kind !== "component") return null;
  const stated = readFootingOutline("values" in el ? el.values : undefined);
  if (stated.kind === "invalid") return null;
  return stated.kind === "ok" ? polygonArea(stated.points) : Math.abs(el.size.x) * Math.abs(el.size.y);
}

/**
 * A footing's concrete, mm³, from the same facts as its body: a stepped bottom's slabs (each depth over the area that
 * deep), else the footprint times its thickness. Null when the outline or steps can't be used, or no thickness is known.
 */
export function footingVolumeMm3(elements: Elements, el: BimElement, thicknessMm: number | null): number | null {
  if (el.kind !== "component") return null;
  const butt = footingButt(elements, el);
  if (butt && butt.active.length > 0) return butt.volumeMm3;
  const footprint = footingFootprintMm2(el);
  if (footprint === null) return null;
  const steps = readFootingSteps("values" in el ? el.values : undefined);
  if (steps.kind === "invalid") return null;
  if (steps.kind === "ok") return stepsVolumeMm3(steps.steps);
  void elements;
  return thicknessMm === null ? null : footprint * thicknessMm;
}

/**
 * A footing's block: its plan outline, from its top of footing down by `thickMm`. A footing with a stepped bottom
 * (`struct.footing_steps`) is the stack of slabs its steps describe instead: each depth's pieces from the one above's
 * bottom down to its own, so the pieces never overlap and a section cuts every step where it really is.
 */
function footingBlock(elements: Elements, el: BimElement, floorMm: number, thickMm: number | null): readonly ClassSolidPart[] | null {
  if (el.kind !== "component") return null;
  const offMm = el.placement?.kind === "point" ? el.placement.offsetMm : 0;
  const topZ = floorMm + offMm;
  const steps = readFootingSteps(el.values);
  if (steps.kind === "invalid") return null;
  if (steps.kind === "ok") {
    const parts: ClassSolidPart[] = [];
    let above = 0;
    for (const step of steps.steps) {
      for (const piece of step.outlines) {
        parts.push({ shape: { form: "prism", category: "structure", role: "architecture", outline: piece.map((q) => toWorld(q, el.position, el.rotationDeg)), z0: topZ - step.thicknessMm, z1: topZ - above } });
      }
      above = step.thicknessMm;
    }
    return parts;
  }
  if (thickMm === null) return null;
  const outline = footingPlanOutline(el);
  if (!outline) return null;
  // A strip that butts to pads: its own concrete only, the part under each pad being the pad's (`struct.footing_butts_to`).
  const butt = footingButt(elements, el);
  if (butt && butt.active.length > 0) return butt.slabs.map((sl) => ({ shape: { form: "prism" as const, category: "structure" as const, role: "architecture" as const, outline: sl.outline, z0: topZ - sl.toMm, z1: topZ - sl.fromMm } }));
  return [{ shape: { form: "prism", category: "structure", role: "architecture", outline, z0: topZ - thickMm, z1: topZ } }];
}

/** A footing's top of footing, mm: its level's elevation plus its offset. Null without a point placement on a level in `elements`. */
export function footingTopMm(elements: Elements, el: BimElement): number | null {
  if (el.kind !== "component" || el.placement?.kind !== "point") return null;
  const level = elements[el.placement.levelId];
  return level?.kind === "level" ? level.elevationMm + el.placement.offsetMm : null;
}

/**
 * A strip footing's concrete with the pad footings it butts to taken out (`struct.footing_butts_to`), live from the
 * pads' current outlines, depths and tops. Null when it butts to nothing or can't be worked out; `inactive` names each
 * pad left out and why. `override` tries a list before it is stored.
 */
export function footingButt(elements: Elements, el: BimElement, override?: { readonly pads: readonly string[]; readonly tolMm: number }): ButtResult | null {
  if (el.kind !== "component") return null;
  let stated = override ?? null;
  if (!stated) {
    const r = readFootingButts(el.values);
    if (r.kind !== "ok") return null;
    stated = r.butts;
  }
  const outline = footingPlanOutline(el);
  const thickness = drawnFootingThicknessMm(elements, el);
  const top = footingTopMm(elements, el);
  if (!outline || thickness === null || top === null) return null;
  const pads = stated.pads.map((id) => {
    const pad = elements[id];
    const exists = pad?.kind === "component" && pad.category === "footing" && pad.classId !== "struct.pile_cap";
    return { id, exists, outline: exists ? footingPlanOutline(pad) : null, thicknessMm: exists ? drawnFootingThicknessMm(elements, pad) : null, topMm: exists ? footingTopMm(elements, pad) : null, stepped: exists ? readFootingSteps(pad.values).kind !== "none" : false };
  });
  return computeButt({ strip: { outline, thicknessMm: thickness, topMm: top, stepped: readFootingSteps(el.values).kind !== "none" }, pads, tolMm: stated.tolMm });
}

/** What a footing shows in plan: closed outlines, or (when its visible region can't be one set of outlines) loose edges. */
export interface FootingPlanFootprint {
  readonly outlines: readonly (readonly Vec2[])[];
  readonly edges: readonly (readonly [Vec2, Vec2])[];
}

/**
 * A footing's plan footprint, from the same facts as its body. A strip that butts to pads (`struct.footing_butts_to`)
 * shows only its own top-level concrete, the slabs `footingButt` keeps from its top down (the part under a pad is the
 * pad's, and the pad draws it), merged so the cuts the trimming makes inside the strip draw no line. Where those pieces
 * enclose a pad (a hole, which one outline can't carry), their outer edges are drawn and the seams between them
 * dropped; the edges round the hole lie on the pad's own outline. Any other footing: its plan outline. Null when it has none.
 */
export function footingPlanFootprint(elements: Elements, el: BimElement): FootingPlanFootprint | null {
  const outline = footingPlanOutline(el);
  if (!outline) return null;
  const butt = footingButt(elements, el);
  if (!butt || butt.active.length === 0) return { outlines: [outline], edges: [] };
  const top = butt.slabs.filter((sl) => sl.fromMm <= 0).map((sl) => sl.outline);
  if (top.length === 0) return { outlines: [], edges: [] };
  const merged = unionRegion(top);
  if (merged.ok) return { outlines: merged.pieces, edges: [] };
  return { outlines: [], edges: seamFreeEdges(top) };
}

/** The edges of pieces that tile a region, less the stretches two pieces share (the seams inside the region). */
function seamFreeEdges(pieces: readonly (readonly Vec2[])[]): (readonly [Vec2, Vec2])[] {
  const TOL = 0.01;
  const edges: [Vec2, Vec2][] = [];
  for (const piece of pieces) {
    const first = piece[0];
    if (!first) continue;
    for (const [i, point] of piece.entries()) edges.push([point, piece[i + 1] ?? first]);
  }
  const out: (readonly [Vec2, Vec2])[] = [];
  edges.forEach(([a, b], i) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len <= TOL) return;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    // Stretches of this edge (as distances along it) that another piece's edge lies on.
    const covered: [number, number][] = [];
    edges.forEach(([c, d], j) => {
      if (j === i) return;
      const off = (q: Vec2) => Math.abs((q.x - a.x) * uy - (q.y - a.y) * ux);
      if (off(c) > TOL || off(d) > TOL) return;
      const tc = (c.x - a.x) * ux + (c.y - a.y) * uy;
      const td = (d.x - a.x) * ux + (d.y - a.y) * uy;
      const lo = Math.max(0, Math.min(tc, td));
      const hi = Math.min(len, Math.max(tc, td));
      if (hi - lo > TOL) covered.push([lo, hi]);
    });
    covered.sort((p, q) => p[0] - q[0]);
    let at = 0;
    const at2 = (t: number): Vec2 => ({ x: a.x + ux * t, y: a.y + uy * t });
    for (const [lo, hi] of covered) {
      if (lo - at > TOL) out.push([at2(at), at2(lo)]);
      at = Math.max(at, hi);
    }
    if (len - at > TOL) out.push([at2(at), b]);
  });
  return out;
}

/** The elements a strip footing's concrete reads besides itself: each pad it butts to, those pads' types, and the levels their tops come from. */
export function footingButtReads(elements: Elements, el: BimElement): string[] {
  if (el.kind !== "component") return [];
  const r = readFootingButts(el.values);
  if (r.kind !== "ok") return [];
  const ids = new Set<string>();
  const levelOf = (e: BimElement | undefined) => (e?.kind === "component" && e.placement?.kind === "point" ? e.placement.levelId : null);
  const own = levelOf(el);
  if (own) ids.add(own);
  for (const id of r.butts.pads) {
    ids.add(id);
    const pad = elements[id];
    if (pad && "typeId" in pad && typeof pad.typeId === "string") ids.add(pad.typeId);
    const lv = levelOf(pad);
    if (lv) ids.add(lv);
  }
  return [...ids];
}

/** The plan area a footing is measured at, mm²: a strip that butts to pads counts only what lies outside them; any other, its footprint. */
export function footingMeasuredAreaMm2(elements: Elements, el: BimElement, footprintMm2: number): number {
  const butt = footingButt(elements, el);
  return butt && butt.active.length > 0 ? butt.areaMm2 : footprintMm2;
}

export const PAD_FOOTING_BODY: ClassSolidsRow = {
  classId: "struct.footing_pad",
  label: "Concrete pad footing",
  solids: (el, ctx) => footingBlock(ctx.elements, el, ctx.floorMm, footingThicknessMm(ctx.elements, el)),
};

/**
 * Every other footing (strip, combined, imported of any predefined type): the
 * same block, from a stated thickness only. One that states none keeps no body,
 * as before: the pad's 18 in. default is a pad's, not every footing's.
 */
export const FOOTING_BODY: ClassSolidsRow = {
  classId: "struct.footing",
  label: "Concrete footing",
  solids: (el, ctx) => footingBlock(ctx.elements, el, ctx.floorMm, statedFootingThicknessMm(ctx.elements, el)),
};

/** A pile cap is drawn as every footing but a pad is: a concrete block below its top by its stated `struct.footing_thickness_mm`. */
export const PILE_CAP_BODY: ClassSolidsRow = { ...FOOTING_BODY, classId: "struct.pile_cap", label: "Concrete pile cap" };

const PILE_SIDES = 16;

/** Sides of the polygon a round pedestal is drawn with in 3D. Its takeoff uses the true circle. */
export const PEDESTAL_SIDES = 32;
export { pedestalHeightMm, pedestalIsRound };

/**
 * A pedestal's plan outline: its width by depth turned by its rotation, or, when round, a circle of its width as
 * diameter. Null when a dimension isn't positive.
 */
export function pedestalOutline(elements: Elements, el: BimElement): readonly Vec2[] | null {
  if (el.kind !== "component") return null;
  const c = el.position;
  if (pedestalIsRound(elements, el)) {
    const r = el.size.x / 2;
    if (!Number.isFinite(r) || r <= 0) return null;
    return Array.from({ length: PEDESTAL_SIDES }, (_, i) => ({ x: c.x + r * Math.cos((2 * Math.PI * i) / PEDESTAL_SIDES), y: c.y + r * Math.sin((2 * Math.PI * i) / PEDESTAL_SIDES) }));
  }
  const hx = el.size.x / 2;
  const hy = el.size.y / 2;
  if (!(hx > 0) || !(hy > 0)) return null;
  const rad = (el.rotationDeg * Math.PI) / 180;
  return rectPoly(c, -hx, hx, -hy, hy, Math.cos(rad), Math.sin(rad));
}

/**
 * Foundation pedestals (`struct.pedestal`): a concrete prism from its bottom elevation (the level plus its placement
 * offset) up by `struct.pedestal_height_mm`. One with no stated height keeps no body, as every non-pad footing does.
 */
export const PEDESTAL_BODY: ClassSolidsRow = {
  classId: "struct.pedestal",
  label: "Concrete foundation pedestal",
  solids(el, ctx) {
    const height = pedestalHeightMm(ctx.elements, el);
    const outline = height === null ? null : pedestalOutline(ctx.elements, el);
    if (height === null || !outline || el.kind !== "component") return null;
    const bottom = ctx.floorMm + (el.placement?.kind === "point" ? el.placement.offsetMm : 0);
    return [{ shape: { form: "prism", category: "structure", role: "architecture", outline, z0: bottom, z1: bottom + height } }];
  },
};

/** The shaft body and its reported length must use the same type fallback. */
export function pileLengthMm(elements: Elements, el: BimElement): number | null {
  const raw = elementTypeValue(elements, el, "struct.pile_length_mm");
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
}

/**
 * Piles (`struct.pile`): a round shaft of the element's width as its diameter, from its top (the level plus its
 * offset) down by `struct.pile_length_mm`.
 */
export const PILE_BODY: ClassSolidsRow = {
  classId: "struct.pile",
  label: "Pile",
  solids(el, ctx) {
    if (el.kind !== "component") return null;
    const r = el.size.x / 2;
    if (!Number.isFinite(r) || r <= 0) return [];
    const offMm = el.placement?.kind === "point" ? el.placement.offsetMm : 0;
    const topZ = ctx.floorMm + offMm;
    const lengthMm = pileLengthMm(ctx.elements, el);
    if (lengthMm === null) return [];
    const c = el.position;
    const outline: Vec2[] = [];
    for (let i = 0; i < PILE_SIDES; i++) {
      const a = (2 * Math.PI * i) / PILE_SIDES;
      outline.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
    }
    return [{ shape: { form: "prism", category: "structure", role: "architecture", outline, z0: topZ - lengthMm, z1: topZ } }];
  },
};

/**
 * The precast section a member is (its own or its type's `struct.section`,
 * else a beam's section name), or null. A double tee with a `struct.flange_width`
 * is that tee at that width; a width the tee can't have reads as the catalogue
 * row (the kit refuses one before it is stored).
 */
export function precastSectionOf(elements: Elements, el: BimElement): PrecastSection | null {
  const name = sectionNameOf(elements, el);
  const sec = name ? precastSectionById(name) : null;
  return sec ? withFlangeWidth(sec, elementTypeValue(elements, el, STRUCT_KEYS.flangeWidth)) : null;
}

/**
 * A precast beam's own blockouts (`struct.blockouts`, never its type's: a
 * blockout is where it is), rechecked against its section and plan length;
 * null when it has none or its list no longer fits it (it is then whole).
 */
export function precastBlockoutsOf(el: BimElement, sec: PrecastSection): readonly Blockout[] | null {
  if (el.kind !== "beam" || sec.member !== "beam" || memberSectionOutline(el)) return null;
  const value = (el as { readonly values?: Readonly<Record<string, unknown>> }).values?.[BLOCKOUTS_KEY];
  if (value === undefined) return null;
  return readBlockouts(value, sec, Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y));
}

/** The kernel's section sweep, under the name this pack has always exported it by. */
export const extrudeProfile = extrudeSection;

/**
 * A profile split into convex sections that fill it once (a double tee's flange and each stem, an inverted tee's web
 * and ledge band), worked out once per profile: the kernel's split, the same one a member's own outline uses.
 */
export function convexSections(profile: readonly ProfilePoint[]): readonly (readonly ProfilePoint[])[] {
  return kernelConvexSections(profile) ?? [];
}

/**
 * The convex pieces of `extrudeProfile`'s body, for clash and clearance checks: each convex section of the profile,
 * swept the same way (the kernel's `sweptSectionPieces`). Together they are the member exactly, so what hangs in a
 * double tee's trough, between its stems, is clear of it, and what crosses a stem is not.
 */
export function sweptConvexPieces(profile: readonly ProfilePoint[], start: Vec2, end: Vec2, zStart: number, zEnd: number): readonly ConvexLoft[] {
  return sweptSectionPieces(profile, start, end, zStart, zEnd);
}

export const PRECAST_BEAM_BODY: ClassSolidsRow = {
  classId: "struct.beam_precast",
  label: "Precast concrete beam",
  solids(el, ctx) {
    if (el.kind !== "beam" || memberSectionOutline(el)) return null;
    const sec = precastSectionOf(ctx.elements, el);
    if (!sec || sec.member !== "beam") return null;
    const z = beamTopZ(el, ctx.floorMm, to(sec.depth, "mm"));
    const blockouts = precastBlockoutsOf(el, sec);
    if (blockouts) {
      // Blocked out: the same sweep with each blockout cut from the mesh and from its convex pieces alike.
      const cut = blockedOutSweep(sec.profile, convexSections(sec.profile), blockouts, el.start, el.end, z.start, z.end);
      if (!cut) return null;
      return [{ shape: { form: "mesh", positionsMm: cut.positionsMm, indices: cut.indices, materialId: STRUCTURAL_MATERIAL.precastConcrete, convex: cut.convex, category: "structure", role: "architecture" } }];
    }
    const mesh = extrudeProfile(sec.profile, el.start, el.end, z.start, z.end);
    if (!mesh) return null;
    // The convex pieces are the same section: clash checks test the flange and the stems, never a box over the troughs.
    const convex = sweptConvexPieces(sec.profile, el.start, el.end, z.start, z.end);
    return [{ shape: { form: "mesh", positionsMm: mesh.positionsMm, indices: mesh.indices, materialId: STRUCTURAL_MATERIAL.precastConcrete, convex, category: "structure", role: "architecture" } }];
  },
};

/** Horizontal bars store cut length on local x, diameter on y and the axis height as their level offset. */
const REBAR_BODY: ClassSolidsRow = {
  classId: "struct.rebar",
  label: "Straight reinforcing bar",
  solids(el, ctx) {
    if (el.kind !== "component" || el.placement?.kind !== "point") return null;
    const angle = (el.rotationDeg ?? 0) * Math.PI / 180;
    const end = (sign: number) => rotPoint(el.position, sign * el.size.x / 2, 0, Math.cos(angle), Math.sin(angle));
    const z = ctx.floorMm + el.placement.offsetMm;
    const profile = Array.from({ length: 16 }, (_, i) => ({
      x: el.size.y / 2 * Math.cos(i * Math.PI / 8), y: el.size.y / 2 * Math.sin(i * Math.PI / 8),
    }));
    const mesh = extrudeProfile(profile, end(-1), end(1), z, z);
    if (!mesh) return [];
    const convex = sweptConvexPieces(profile, end(-1), end(1), z, z);
    return [{ shape: { form: "mesh", positionsMm: mesh.positionsMm, indices: mesh.indices, convex, category: "structure", role: "architecture" } }];
  },
};

export const STRUCTURAL_BODIES: readonly ClassSolidsRow[] = [STEEL_BEAM_BODY, STEEL_COLUMN_BODY, PRECAST_BEAM_BODY, PAD_FOOTING_BODY, FOOTING_BODY, PILE_CAP_BODY, PILE_BODY, REBAR_BODY, PEDESTAL_BODY];

export { beamTopZ };
