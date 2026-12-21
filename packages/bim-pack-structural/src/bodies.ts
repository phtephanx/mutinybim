import { beamTopZ, columnVerticalSpan, convexSections as kernelConvexSections, extrudeSection, memberSectionOutline, sweptSectionPieces, type BimElement, type ClassSolidPart, type ClassSolidsRow, type ConvexLoft, type Vec2 } from "@permitzip/bim-kernel";
import { elementTypeValue } from "@permitzip/bim-pack/runtime";
import { to } from "@permitzip/bim-units";
import { sectionNameOf, STRUCT_KEYS } from "./frame";
import { STRUCTURAL_MATERIAL } from "./materials";
import { sectionById } from "./sections";
import { BLOCKOUTS_KEY, blockedOutSweep, readBlockouts, type Blockout } from "./blockouts";
import { precastSectionById, withFlangeWidth, type PrecastSection, type ProfilePoint } from "./sections-precast";

/**
 * Structural 3D & section solids (`kernel.class_solids`):
 * - Steel beams (`struct.beam_steel`): 3-part AISC wide-flange I-beam (top
 *   flange, web, bottom flange) using exact section dimensions from `sections.ts`.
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

function sectionOf(elements: Elements, el: BimElement) {
  const name = sectionNameOf(elements, el);
  return name ? sectionById(name) : null;
}

/** Physical catalogue dimensions, independent of the minimum thickness used for display. */
function steelProfile(name: string, column = false) {
  const sec = sectionById(name);
  if (!sec) return null;
  const b = to(sec.flangeWidth, "mm") / 2;
  const w = to(sec.webThickness, "mm") / 2;
  const d = to(sec.depth, "mm");
  const t = to(sec.flangeThickness, "mm");
  const outline = [
    { x: -b, y: 0 }, { x: -b, y: -t }, { x: -w, y: -t }, { x: -w, y: t - d },
    { x: -b, y: t - d }, { x: -b, y: -d }, { x: b, y: -d }, { x: b, y: t - d },
    { x: w, y: t - d }, { x: w, y: -t }, { x: b, y: -t }, { x: b, y: 0 },
  ];
  return {
    areaMm2: to(sec.area, "m2") * 1e6,
    outline: column ? outline.map(({ x, y }) => ({ x, y: y + d / 2 })) : outline,
  };
}

export const STEEL_BEAM_BODY: ClassSolidsRow = {
  classId: "struct.beam_steel",
  sectionCatalogue: { kind: "beam", field: STRUCT_KEYS.section, lookup: steelProfile },
  label: "Wide-flange steel beam",
  solids(el, ctx) {
    // A beam with its own outline (from an IFC file) is drawn by the kernel from it, whatever section it names.
    if (el.kind !== "beam" || memberSectionOutline(el)) return null;
    const dx = el.end.x - el.start.x;
    const dy = el.end.y - el.start.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return null;
    const sec = sectionOf(ctx.elements, el);
    const depth = sec ? to(sec.depth, "mm") : 400;
    const bf = sec ? to(sec.flangeWidth, "mm") : 150;
    const tf = sec ? Math.max(10, to(sec.flangeThickness, "mm")) : 14;
    const tw = sec ? Math.max(8, to(sec.webThickness, "mm")) : 10;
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
  sectionCatalogue: { kind: "column", field: STRUCT_KEYS.section, lookup: (name) => steelProfile(name, true) },
  label: "Wide-flange steel column",
  solids(el, ctx) {
    if (el.kind !== "column" || memberSectionOutline(el)) return null;
    const span = columnVerticalSpan(ctx.elements, el, ctx.floorMm);
    if (span.heightMm <= 0) return null;
    const c = el.position;
    const rad = el.placement?.kind === "point" && el.placement.rotationDeg ? (el.placement.rotationDeg * Math.PI) / 180 : 0;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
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

/** A footing's block: its plan size and turn, from its top of footing down by `thickMm`. */
function footingBlock(el: BimElement, floorMm: number, thickMm: number | null): readonly ClassSolidPart[] | null {
  if (el.kind !== "component" || thickMm === null) return null;
  const c = el.position;
  const rad = (el.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hx = el.size.x / 2;
  const hy = el.size.y / 2;
  if (!(hx > 0) || !(hy > 0)) return null;
  const offMm = el.placement?.kind === "point" ? el.placement.offsetMm : 0;
  const topZ = floorMm + offMm;
  return [
    {
      shape: {
        form: "prism",
        category: "structure",
        role: "architecture",
        outline: rectPoly(c, -hx, hx, -hy, hy, cos, sin),
        z0: topZ - thickMm,
        z1: topZ,
      },
    },
  ];
}

export const PAD_FOOTING_BODY: ClassSolidsRow = {
  classId: "struct.footing_pad",
  label: "Concrete pad footing",
  solids: (el, ctx) => footingBlock(el, ctx.floorMm, footingThicknessMm(ctx.elements, el)),
};

/**
 * Every other footing (strip, combined, imported of any predefined type): the
 * same block, from a stated thickness only. One that states none keeps no body,
 * as before: the pad's 18 in. default is a pad's, not every footing's.
 */
export const FOOTING_BODY: ClassSolidsRow = {
  classId: "struct.footing",
  label: "Concrete footing",
  solids: (el, ctx) => footingBlock(el, ctx.floorMm, statedFootingThicknessMm(ctx.elements, el)),
};

/** A pile cap is drawn as every footing but a pad is: a concrete block below its top by its stated `struct.footing_thickness_mm`. */
export const PILE_CAP_BODY: ClassSolidsRow = { ...FOOTING_BODY, classId: "struct.pile_cap", label: "Concrete pile cap" };

const PILE_SIDES = 16;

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

export const STRUCTURAL_BODIES: readonly ClassSolidsRow[] = [STEEL_BEAM_BODY, STEEL_COLUMN_BODY, PRECAST_BEAM_BODY, PAD_FOOTING_BODY, FOOTING_BODY, PILE_CAP_BODY, PILE_BODY, REBAR_BODY];

export { beamTopZ };
