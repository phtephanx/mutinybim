import { counterClockwise, lengthText, sectionProperties, type SectionPoint, type UnitSystem } from "@permitzip/bim-kernel";
import { qty, to, type Quantity } from "@permitzip/bim-units";

/**
 * Precast concrete sections as type data: double tees, inverted-tee and
 * L-shaped ledger beams, rectangular beams, spandrel panels and precast
 * columns. Each row is a cross-section outline (the profile the 3D body
 * extrudes, the section view cuts and the takeoff measures); area, centroid,
 * second moment and weight are computed from that outline, never typed in,
 * so the drawn body and the takeoff can't disagree.
 *
 * Nominal sizes follow the standard shapes of the PCI Design Handbook, 8th
 * Edition (§3.2, precast and prestressed products). The outlines are typical
 * proportions entered by hand: they leave out chamfers, flange tapers and
 * blockouts, and they have not been checked against the printed figures, so
 * every row is `verified: false`. A producer's shop drawings govern.
 *
 * Designations:
 * - `12DT30`: double tee, 12 ft wide, 30 in. deep (pretopped, 4 in. flange).
 * - `12DT34+3`: field-topped double tee, 12 ft wide, 34 in. deep with a 2 in.
 *   flange, for a 3 in. topping cast on site. The topping is its own floor: the
 *   section is the precast piece only. (`+2` and `+3` for every double tee.)
 *   A tee's flange can be cut down or cast wider than its nominal width with
 *   `doubleTeeOfWidth`; its stems stay where they are.
 * - `IT32/20`: inverted tee, 32 in. deep, 20 in. web, a 6 in. × 12 in. ledge each side.
 *   (An `IT42/24` carries a 30 in. tee on its ledge with the two tops flush.)
 * - `L32/20`: L-beam, 32 in. deep, 20 in. web, one 6 in. × 12 in. ledge. The ledge is on
 *   the left of the member, looking from its start to its end; swap the ends to flip it.
 * - `RB36/24`: rectangular beam, 36 in. deep, 24 in. wide.
 * - `SP72/8`: spandrel panel, 72 in. deep, 8 in. thick.
 * - `PC24X36`: precast column, 24 in. wide (across x) by 36 in. deep (across y).
 */

export const PRECAST_FAMILIES = ["double_tee", "inverted_tee", "l_beam", "rectangular_beam", "spandrel", "column"] as const;
export type PrecastFamily = (typeof PRECAST_FAMILIES)[number];

/** A point of a cross-section outline, mm: `x` across the member (+ to its left, looking along it), `y` up from its top (so `y <= 0`). The kernel's `SectionPoint`. */
export type ProfilePoint = SectionPoint;

export interface PrecastSection {
  /** Catalogue key, as precast drawings write it ("12DT30", "IT32/20"). */
  readonly id: string;
  readonly label: string;
  readonly family: PrecastFamily;
  /** The element kind it types. */
  readonly member: "beam" | "column";
  /** Overall width across the member (a column: across its x). */
  readonly width: Quantity<"length">;
  /** Overall depth (a column: across its y). */
  readonly depth: Quantity<"length">;
  /** The outline, counterclockwise, mm. A beam's top is at y = 0; a column's plan outline is centred on its point. */
  readonly profile: readonly ProfilePoint[];
  /** Gross concrete area of the outline. */
  readonly area: Quantity<"area">;
  /** Strong-axis (horizontal centroidal axis) second moment of area of the outline. */
  readonly ix: Quantity<"second_moment_of_area">;
  /** Centroid height above the bottom of the section. */
  readonly yb: Quantity<"length">;
  /** Normal-weight concrete unit weight the weight is computed with. */
  readonly density: Quantity<"density">;
  /** Self weight per length: area × unit weight under standard gravity, a line load. */
  readonly weight: Quantity<"line_load">;
  /** Family dimensions, where the family has them. */
  readonly flangeThickness?: Quantity<"length">;
  readonly stemWidthBottom?: Quantity<"length">;
  readonly stemWidthTop?: Quantity<"length">;
  /** Stem centre to stem centre. */
  readonly stemSpacing?: Quantity<"length">;
  readonly webWidth?: Quantity<"length">;
  readonly ledgeWidth?: Quantity<"length">;
  readonly ledgeHeight?: Quantity<"length">;
  /** A field-topped double tee: the site-cast topping it is made for (not part of the outline). */
  readonly toppingThickness?: Quantity<"length">;
  readonly source: string;
  readonly verified: boolean;
}

const PCI_8TH = "PCI Design Handbook, 8th Ed., §3.2 (standard precast shapes; outline proportions entered by hand)";
const IN = 25.4;
/** Normal-weight precast concrete, 150 pcf. */
const NORMAL_WEIGHT = qty("density", 150, "lb/ft3");
const STANDARD_GRAVITY = 9.80665;

interface Props {
  readonly areaMm2: number;
  readonly cyMm: number;
  readonly ixMm4: number;
}

/** Area, centroid height and centroidal second moment about a horizontal axis of a simple polygon (the kernel's, shared with every member outline). */
export const profileProperties: (profile: readonly ProfilePoint[]) => Props = sectionProperties;
const ccw = counterClockwise;

const inches = (pts: readonly (readonly [number, number])[]): ProfilePoint[] => pts.map(([x, y]) => ({ x: x * IN, y: y * IN }));

function row(
  id: string,
  family: PrecastFamily,
  widthIn: number,
  depthIn: number,
  outlineIn: readonly (readonly [number, number])[],
  dims: Partial<Record<"flangeThickness" | "stemWidthBottom" | "stemWidthTop" | "stemSpacing" | "webWidth" | "ledgeWidth" | "ledgeHeight" | "toppingThickness", number>> = {},
): PrecastSection {
  const profile = ccw(inches(outlineIn));
  const p = profileProperties(profile);
  const minY = Math.min(...profile.map((v) => v.y));
  const area = qty("area", p.areaMm2, "mm2");
  // weight (N/m) = area (m²) × density (kg/m³) × g
  const weightNPerM = (p.areaMm2 / 1e6) * to(NORMAL_WEIGHT, "kg/m3") * STANDARD_GRAVITY;
  const lengths: Partial<Record<string, Quantity<"length">>> = {};
  for (const [k, v] of Object.entries(dims)) if (typeof v === "number") lengths[k] = qty("length", v, "in");
  return Object.freeze({
    id,
    label: id,
    family,
    member: family === "column" ? "column" : "beam",
    width: qty("length", widthIn, "in"),
    depth: qty("length", depthIn, "in"),
    profile,
    area,
    ix: qty("second_moment_of_area", p.ixMm4, "mm4"),
    yb: qty("length", p.cyMm - minY, "mm"),
    density: NORMAL_WEIGHT,
    weight: qty("line_load", weightNPerM, "N/m"),
    ...lengths,
    source: PCI_8TH,
    verified: false,
  }) as PrecastSection;
}

/** A double tee's outline, inches: a `w` wide flange `tf` thick over two stems `s` apart, `sb` wide at the bottom and `st` under the flange, `d` deep overall. */
function teeOutline(w: number, d: number, tf: number, sb: number, st: number, s: number): (readonly [number, number])[] {
  const h = w / 2;
  const c = s / 2;
  // At the minimum width the stem and flange share a corner on each side.
  const overhang = w - (s + st) > 1e-10;
  return [
    [-h, 0],
    [-h, -tf],
    ...(overhang ? [[-c - st / 2, -tf] as const] : []),
    [-c - sb / 2, -d],
    [-c + sb / 2, -d],
    [-c + st / 2, -tf],
    [c - st / 2, -tf],
    [c - sb / 2, -d],
    [c + sb / 2, -d],
    ...(overhang ? [[c + st / 2, -tf] as const] : []),
    [h, -tf],
    [h, 0],
  ];
}

/** A pretopped double tee: `w` ft wide, `d` in. deep, `tf` flange, stems `sb` wide at the bottom and `st` under the flange, `s` in. apart. */
function doubleTee(widthFt: number, d: number, tf: number, sb: number, st: number, s: number): PrecastSection {
  const w = widthFt * 12;
  return row(`${widthFt}DT${d}`, "double_tee", w, d, teeOutline(w, d, tf, sb, st, s), { flangeThickness: tf, stemWidthBottom: sb, stemWidthTop: st, stemSpacing: s });
}

/** A field-topped tee's flange, in.: thin, since the site-cast topping is the deck. */
const FIELD_TOPPED_FLANGE = 2;

/**
 * The same tee made for a `topping` in. site-cast topping: a 2 in. flange over
 * stems that run up to it (their taper carried on), the same overall depth.
 */
function fieldTopped(base: PrecastSection, topping: number): PrecastSection {
  const inch = (q: Quantity<"length"> | undefined) => (q ? to(q, "in") : 0);
  const [w, d, tf, sb, st, s] = [inch(base.width), inch(base.depth), inch(base.flangeThickness), inch(base.stemWidthBottom), inch(base.stemWidthTop), inch(base.stemSpacing)];
  const st2 = sb + ((st - sb) * (d - FIELD_TOPPED_FLANGE)) / (d - tf);
  return row(`${base.id}+${topping}`, "double_tee", w, d, teeOutline(w, d, FIELD_TOPPED_FLANGE, sb, st2, s), {
    flangeThickness: FIELD_TOPPED_FLANGE,
    stemWidthBottom: sb,
    stemWidthTop: st2,
    stemSpacing: s,
    toppingThickness: topping,
  });
}

const LEDGE_W = 6;
const LEDGE_H = 12;

/** An inverted tee: `d` deep, `b` web, a 6 × 12 in. ledge each side. */
function invertedTee(d: number, b: number): PrecastSection {
  const hb = b / 2;
  const outline: (readonly [number, number])[] = [
    [-hb, 0],
    [-hb, -(d - LEDGE_H)],
    [-hb - LEDGE_W, -(d - LEDGE_H)],
    [-hb - LEDGE_W, -d],
    [hb + LEDGE_W, -d],
    [hb + LEDGE_W, -(d - LEDGE_H)],
    [hb, -(d - LEDGE_H)],
    [hb, 0],
  ];
  return row(`IT${d}/${b}`, "inverted_tee", b + 2 * LEDGE_W, d, outline, { webWidth: b, ledgeWidth: LEDGE_W, ledgeHeight: LEDGE_H });
}

/** An L-beam: `d` deep, `b` web, one 6 × 12 in. ledge on the member's left (+x). */
function lBeam(d: number, b: number): PrecastSection {
  const hb = b / 2;
  const outline: (readonly [number, number])[] = [
    [-hb, 0],
    [-hb, -d],
    [hb + LEDGE_W, -d],
    [hb + LEDGE_W, -(d - LEDGE_H)],
    [hb, -(d - LEDGE_H)],
    [hb, 0],
  ];
  return row(`L${d}/${b}`, "l_beam", b + LEDGE_W, d, outline, { webWidth: b, ledgeWidth: LEDGE_W, ledgeHeight: LEDGE_H });
}

function rect(id: string, family: PrecastFamily, width: number, depth: number, centred: boolean): PrecastSection {
  const hw = width / 2;
  const y0 = centred ? depth / 2 : 0;
  const outline: (readonly [number, number])[] = [
    [-hw, y0],
    [-hw, y0 - depth],
    [hw, y0 - depth],
    [hw, y0],
  ];
  return row(id, family, width, depth, outline, family === "column" ? {} : { webWidth: width });
}

// Pretopped double tees: 4 in. flange; stems taper from the bottom up.
const PRETOPPED_TEES = [
  doubleTee(10, 24, 4, 5.75, 7.75, 60),
  doubleTee(10, 26, 4, 5.75, 7.75, 60),
  doubleTee(12, 30, 4, 5.75, 8.25, 72),
  doubleTee(12, 34, 4, 5.75, 8.75, 72),
  doubleTee(15, 34, 4, 7.75, 9.75, 90),
];

export const PRECAST_SECTIONS: readonly PrecastSection[] = Object.freeze([
  // Each pretopped tee, then the same form field-topped: a 2 in. flange, for a 2 in. or 3 in. topping.
  ...PRETOPPED_TEES.flatMap((t) => [t, fieldTopped(t, 2), fieldTopped(t, 3)]),
  invertedTee(24, 20),
  invertedTee(28, 20),
  invertedTee(32, 20),
  invertedTee(36, 24),
  invertedTee(42, 24),
  lBeam(24, 20),
  lBeam(28, 20),
  lBeam(32, 20),
  lBeam(36, 24),
  lBeam(42, 24),
  rect("RB24/16", "rectangular_beam", 16, 24, false),
  rect("RB28/20", "rectangular_beam", 20, 28, false),
  rect("RB32/20", "rectangular_beam", 20, 32, false),
  rect("RB36/24", "rectangular_beam", 24, 36, false),
  rect("SP60/8", "spandrel", 8, 60, false),
  rect("SP72/8", "spandrel", 8, 72, false),
  rect("SP84/8", "spandrel", 8, 84, false),
  rect("PC18X18", "column", 18, 18, true),
  rect("PC20X20", "column", 20, 20, true),
  rect("PC24X24", "column", 24, 24, true),
  rect("PC24X30", "column", 24, 30, true),
  rect("PC24X36", "column", 24, 36, true),
  rect("PC30X30", "column", 30, 30, true),
]);

/** "it 32/20", " 12dt30 ", "PC24×36" → the catalogue key form ("IT32/20", "12DT30", "PC24X36"). */
export function sectionKey(name: string): string {
  return name.trim().toUpperCase().replace(/×/g, "X").replace(/\s+/g, "");
}

const BY_ID = new Map(PRECAST_SECTIONS.map((s) => [s.id, s]));

/** The precast catalogue row for a designation, or null. */
export function precastSectionById(name: string): PrecastSection | null {
  return BY_ID.get(sectionKey(name)) ?? null;
}

/** Narrowest and widest flange a double tee can have, mm: edges flush with the stems' outer faces, and an overhang no longer than the clear space between the stems. */
export function doubleTeeWidthRange(sec: PrecastSection): { readonly minMm: number; readonly maxMm: number } | null {
  if (sec.family !== "double_tee" || !sec.stemSpacing || !sec.stemWidthTop) return null;
  const s = to(sec.stemSpacing, "mm");
  const st = to(sec.stemWidthTop, "mm");
  return { minMm: s + st, maxMm: 3 * s - st };
}

/** A section at a stored flange width (a number of mm, as `struct.flange_width` holds it): the sized tee, else the section as it is (no width, not a double tee, or a width it can't have). */
export function withFlangeWidth<S extends object>(sec: S, widthMm: unknown): S | PrecastSection {
  if (!("family" in sec) || sec.family !== "double_tee" || typeof widthMm !== "number") return sec;
  const sized = doubleTeeOfWidth(sec as unknown as PrecastSection, widthMm);
  return typeof sized === "string" ? sec : sized;
}

const WIDTH_CACHE = new Map<string, PrecastSection>();
const WIDTH_CACHE_LIMIT = 1024;

/**
 * A double tee with its flange `widthMm` wide, both edges moved alike and the
 * stems where they were (a tee cut down to fit a bay, or cast wider): the
 * outline, area, weight and properties follow. The catalogue row itself when
 * the width is its own; a reason in words when the row isn't a double tee or
 * the flange would miss its stems or overhang more than the space between them.
 */
export function doubleTeeOfWidth(sec: PrecastSection, widthMm: number, units?: UnitSystem): PrecastSection | string {
  const range = doubleTeeWidthRange(sec);
  if (!range) return `${sec.id} isn't a double tee, so it has no flange width to set.`;
  if (!Number.isFinite(widthMm) || widthMm <= 0) return `A flange width must be a positive length.`;
  if (Math.abs(widthMm - to(sec.width, "mm")) < 1e-9) return sec;
  // BIMScript stores lengths to 0.001 mm. Accept rounding at a limit only,
  // then use the exact limit so the outline never folds back over a stem.
  const rounding = 0.0005;
  if (widthMm < range.minMm - rounding) return `${sec.id}'s flange can't be narrower than its stems' outer faces. Use at least ${lengthText(range.minMm, units, { round: "up" })}.`;
  if (widthMm > range.maxMm + rounding) return `${sec.id}'s flange can't overhang its stems by more than the space between them. Use at most ${lengthText(range.maxMm, units, { round: "down" })}.`;
  const actualMm = Math.max(range.minMm, Math.min(widthMm, range.maxMm));
  const key = `${sec.id}@${actualMm}`;
  const hit = WIDTH_CACHE.get(key);
  if (hit) return hit;
  const inch = (q: Quantity<"length"> | undefined) => (q ? to(q, "in") : 0);
  const w = actualMm / IN;
  const [d, tf, sb, st, s] = [inch(sec.depth), inch(sec.flangeThickness), inch(sec.stemWidthBottom), inch(sec.stemWidthTop), inch(sec.stemSpacing)];
  const topping = sec.toppingThickness ? { toppingThickness: inch(sec.toppingThickness) } : {};
  const out = row(sec.id, "double_tee", w, d, teeOutline(w, d, tf, sb, st, s), { flangeThickness: tf, stemWidthBottom: sb, stemWidthTop: st, stemSpacing: s, ...topping });
  if (WIDTH_CACHE.size >= WIDTH_CACHE_LIMIT) WIDTH_CACHE.clear();
  WIDTH_CACHE.set(key, out);
  return out;
}

const FAMILY_WORDS: Readonly<Record<PrecastFamily, string>> = {
  double_tee: "precast double tees",
  inverted_tee: "inverted tees",
  l_beam: "L-beams",
  rectangular_beam: "rectangular beams",
  spandrel: "spandrels",
  column: "precast columns",
};

/** The precast families in words, each with its designations ("precast double tees (10DT24, …)"). */
export function precastFamiliesText(member?: "beam" | "column"): string {
  return PRECAST_FAMILIES.filter((f) => member === undefined || (f === "column") === (member === "column"))
    .map((f) => `${FAMILY_WORDS[f]} (${PRECAST_SECTIONS.filter((s) => s.family === f).map((s) => s.id).join(", ")})`)
    .join("; ");
}
