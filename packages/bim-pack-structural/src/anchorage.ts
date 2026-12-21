// SPDX-License-Identifier: Apache-2.0
import { isPedestal, pedestalIsRound } from "./frame";
import { fineLengthText, type UnitSystem, type BimElement, type Vec2 } from "@permitzip/bim-kernel";

/**
 * Base plate and anchor rod assemblies (`struct.anchor_assembly`): a modeling
 * capability, not an anchor design check.
 *
 * One assembly is one `component` (category `anchorage`, the same way a pad
 * footing is a component of category `footing`): a rectangular plate placed
 * at a point and turned, with a list of anchor rods at explicit coordinates
 * in the plate's own frame. Every dimension is a value somebody typed. The
 * pack never picks a rod diameter, an embedment, a plate thickness, a
 * material strength or a capacity, and it never works one out from a load.
 *
 * Stored on the assembly (millimetres, plate frame: origin at the plate's
 * centre, +x along its width, +y along its depth, then turned by the
 * component's `rotationDeg`):
 *
 * - `size.x`, `size.y`: plate width and depth;
 * - `struct.plate_thickness_mm`, `struct.plate_hole_diameter_mm`;
 * - `struct.rod_diameter_mm`, `struct.rod_length_mm`, `struct.rod_embedment_mm`;
 * - `struct.rod_coordinates`: `[[x,y],...]`, the rods, one hole each;
 * - `struct.rod_count`: how many rods the author meant (a check on the list);
 * - `struct.rod_pattern`: how the list was made, as `{"kind":"rectangular",...}`
 *   or `{"kind":"custom"}` (a record, never read back to move a rod);
 * - `struct.supported_column_id`, `struct.supporting_element_id`: plain element
 *   ids of the column on the plate and the pedestal or footing under it, of
 *   any class, including a pedestal whose type defines its round footprint;
 * - `struct.plate_material_label`, `struct.rod_material_label`: free labels.
 *
 * The plate sits with its underside at the component's base offset above its
 * level (the bearing surface). A rod's embedment is measured down from that
 * surface and its length is overall, so the rod runs from `-embedment` to
 * `length - embedment` about the surface; its projection is `length -
 * embedment`. Both are stored as given. No grout bed is modeled yet.
 */

export const ANCHOR_ASSEMBLY_CLASS = "struct.anchor_assembly";
export const ANCHOR_ASSEMBLY_CATEGORY = "anchorage";

export const ANCHOR_KEYS = {
  plateThickness: "struct.plate_thickness_mm",
  holeDiameter: "struct.plate_hole_diameter_mm",
  rodDiameter: "struct.rod_diameter_mm",
  rodLength: "struct.rod_length_mm",
  rodEmbedment: "struct.rod_embedment_mm",
  rods: "struct.rod_coordinates",
  rodCount: "struct.rod_count",
  pattern: "struct.rod_pattern",
  column: "struct.supported_column_id",
  support: "struct.supporting_element_id",
  plateMaterial: "struct.plate_material_label",
  rodMaterial: "struct.rod_material_label",
  rodMark: "struct.rod_mark",
} as const;

/** Rods per assembly: the stored list stays short text. */
export const MAX_RODS = 60;
export const RODS_MAX_LENGTH = 2000;
export const PATTERN_MAX_LENGTH = 300;
/** Steel's nominal density, kg/m3: turns a plate's geometric volume into a weight. A physical constant, not a grade. */
export const NOMINAL_STEEL_DENSITY_KG_M3 = 7850;
/** Lengths this close are the same: storage is to 0.001 mm. */
const TOL = 0.0005;
/** Slack for edge and overlap tests, mm (rounding of stored coordinates). */
const EPS = 1e-6;

export interface RodPoint { readonly x: number; readonly y: number }

export type RodPattern =
  | { readonly kind: "rectangular"; readonly nx: number; readonly ny: number; readonly spacingXMm: number | null; readonly spacingYMm: number | null }
  | { readonly kind: "custom" };

/** What a person gives for a rectangular arrangement: counts, and for each direction a spacing, an edge distance or both. */
export interface RectangularPatternInput {
  readonly nx: number;
  readonly ny: number;
  /** Rod centre to rod centre along the width, mm. */
  readonly spacingXMm?: number;
  readonly spacingYMm?: number;
  /** Plate edge to the nearest rod centre, along the width / depth, mm. */
  readonly edgeXMm?: number;
  readonly edgeYMm?: number;
}

export type FindingSeverity = "error" | "warning";

export interface AnchorFinding {
  readonly code: string;
  readonly severity: FindingSeverity;
  /** Plain words. */
  readonly message: string;
  /** Zero-based rods the finding is about. */
  readonly rods?: readonly number[];
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const positive = (v: unknown): v is number => finite(v) && v > 0;
const r3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;

/** The assembly as the validator reads it: any field may be absent or wrong, since a stored record may be. */
export interface AnchorAssemblyInput {
  readonly plateWidthMm: unknown;
  readonly plateDepthMm: unknown;
  readonly plateThicknessMm: unknown;
  readonly holeDiameterMm: unknown;
  readonly rodDiameterMm: unknown;
  readonly rodLengthMm: unknown;
  readonly rodEmbedmentMm: unknown;
  readonly rods: readonly RodPoint[] | null;
  /** The count the author meant, when stated. */
  readonly declaredCount?: unknown;
  readonly pattern?: RodPattern | null;
}

/**
 * Rods of a rectangular arrangement in the plate frame, centred on the plate.
 * Per direction: a count of one puts the rod on the centre line; more need a
 * spacing or an edge distance, and when both are given they must agree.
 */
export function rectangularPattern(plateWidthMm: number, plateDepthMm: number, input: RectangularPatternInput, units: UnitSystem = "metric"): { readonly rods: readonly RodPoint[]; readonly pattern: RodPattern; readonly findings: readonly AnchorFinding[] } {
  const n = (v: number) => fineLengthText(v, units);
  const findings: AnchorFinding[] = [];
  const bad = (code: string, message: string) => findings.push({ code, severity: "error", message });
  const axis = (label: string, plate: number, count: number, spacing: number | undefined, edge: number | undefined): { readonly at: readonly number[]; readonly spacing: number | null } => {
    if (!Number.isInteger(count) || count < 1) {
      bad("pattern-count", `The ${label} rod count must be a whole number of at least 1; ${String(count)} was given.`);
      return { at: [], spacing: null };
    }
    if (spacing !== undefined && !positive(spacing) && !(count === 1 && finite(spacing))) bad("pattern-spacing", `The ${label} rod spacing must be greater than zero; ${String(spacing)} was given.`);
    if (edge !== undefined && !finite(edge)) bad("pattern-edge", `The ${label} edge distance must be a number; ${String(edge)} was given.`);
    if (count === 1) {
      if (edge !== undefined && finite(edge) && Math.abs(plate / 2 - edge) > 0.01) bad("pattern-mismatch", `One rod across the ${label} sits on the plate centre, ${n(plate / 2)} from each edge; an edge distance of ${n(edge)} does not match.`);
      return { at: [0], spacing: null };
    }
    const fromEdge = edge !== undefined && finite(edge) ? (plate - 2 * edge) / (count - 1) : undefined;
    if (spacing === undefined && fromEdge === undefined) {
      bad("pattern-incomplete", `Give a ${label} spacing or a ${label} edge distance for ${count} rods across the plate.`);
      return { at: [], spacing: null };
    }
    if (spacing !== undefined && fromEdge !== undefined && Math.abs(spacing - fromEdge) > 0.01) {
      bad("pattern-mismatch", `${count} rods ${n(spacing)} apart with edge distances of ${n(edge as number)} do not fit a ${n(plate)} plate: those edge distances give ${n(fromEdge)} between rods.`);
    }
    const step = spacing ?? (fromEdge as number);
    if (!(step > 0)) {
      bad("pattern-spacing", `The ${label} rod spacing works out to ${n(step)}; it must be greater than zero.`);
      return { at: [], spacing: null };
    }
    return { at: Array.from({ length: count }, (_, i) => r3((i - (count - 1) / 2) * step)), spacing: step };
  };
  const ax = axis("width-direction", plateWidthMm, input.nx, input.spacingXMm, input.edgeXMm);
  const ay = axis("depth-direction", plateDepthMm, input.ny, input.spacingYMm, input.edgeYMm);
  const rods: RodPoint[] = [];
  if (findings.length === 0) for (const y of ay.at) for (const x of ax.at) rods.push({ x, y });
  return { rods, pattern: { kind: "rectangular", nx: input.nx, ny: input.ny, spacingXMm: ax.spacing, spacingYMm: ay.spacing }, findings };
}

/** The rods as stored text: compact JSON, 0.001 mm. */
export function encodeRods(rods: readonly RodPoint[]): string {
  return JSON.stringify(rods.map((p) => [r3(p.x), r3(p.y)]));
}

/** The rods stored text holds, or null when it is not a list of coordinate pairs. */
export function parseRods(value: unknown): RodPoint[] | null {
  if (typeof value !== "string") return null;
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const out: RodPoint[] = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1])) return null;
    out.push({ x: p[0], y: p[1] });
  }
  return out;
}

export function encodePattern(pattern: RodPattern): string {
  return JSON.stringify(pattern.kind === "custom" ? { kind: "custom" } : { kind: "rectangular", nx: pattern.nx, ny: pattern.ny, spacingX: pattern.spacingXMm === null ? null : r3(pattern.spacingXMm), spacingY: pattern.spacingYMm === null ? null : r3(pattern.spacingYMm) });
}

export function parsePattern(value: unknown): RodPattern | null {
  if (typeof value !== "string") return null;
  try {
    const raw = JSON.parse(value) as { kind?: unknown; nx?: unknown; ny?: unknown; spacingX?: unknown; spacingY?: unknown };
    if (raw.kind === "custom") return { kind: "custom" };
    if (raw.kind === "rectangular" && finite(raw.nx) && finite(raw.ny)) return { kind: "rectangular", nx: raw.nx, ny: raw.ny, spacingXMm: finite(raw.spacingX) ? raw.spacingX : null, spacingYMm: finite(raw.spacingY) ? raw.spacingY : null };
  } catch {
    return null;
  }
  return null;
}

/** The assembly's own stored values, as the validator and every reader take them; null for any other element. */
export function readAnchorAssembly(el: BimElement): (AnchorAssemblyInput & { readonly rotationDeg: number; readonly center: Vec2; readonly columnId: string | null; readonly supportId: string | null }) | null {
  if (el.kind !== "component" || (el as { classId?: string }).classId !== ANCHOR_ASSEMBLY_CLASS) return null;
  const v = (el as { values?: Readonly<Record<string, unknown>> }).values ?? {};
  const text = (k: string): string | null => (typeof v[k] === "string" && (v[k] as string).trim() !== "" ? (v[k] as string).trim() : null);
  return {
    plateWidthMm: el.size?.x,
    plateDepthMm: el.size?.y,
    plateThicknessMm: v[ANCHOR_KEYS.plateThickness],
    holeDiameterMm: v[ANCHOR_KEYS.holeDiameter],
    rodDiameterMm: v[ANCHOR_KEYS.rodDiameter],
    rodLengthMm: v[ANCHOR_KEYS.rodLength],
    rodEmbedmentMm: v[ANCHOR_KEYS.rodEmbedment],
    rods: parseRods(v[ANCHOR_KEYS.rods]),
    declaredCount: v[ANCHOR_KEYS.rodCount],
    pattern: parsePattern(v[ANCHOR_KEYS.pattern]),
    rotationDeg: finite(el.rotationDeg) ? el.rotationDeg : 0,
    center: el.position,
    columnId: text(ANCHOR_KEYS.column),
    supportId: text(ANCHOR_KEYS.support),
  };
}

/**
 * Geometry findings for one assembly, from its own numbers alone. Errors are
 * states the geometry cannot be (a rod outside its plate, two rods in one
 * place, an embedment longer than the rod); warnings are legal but worth a look.
 * Nothing here compares a value with a capacity or a code minimum.
 */
export function anchorAssemblyFindings(a: AnchorAssemblyInput, units: UnitSystem = "metric"): AnchorFinding[] {
  const n = (v: number) => fineLengthText(v, units);
  const out: AnchorFinding[] = [];
  const err = (code: string, message: string, rods?: readonly number[]) => out.push({ code, severity: "error", message, ...(rods ? { rods } : {}) });
  const warn = (code: string, message: string, rods?: readonly number[]) => out.push({ code, severity: "warning", message, ...(rods ? { rods } : {}) });

  const sized = (value: unknown, label: string, code: string): value is number => {
    if (positive(value)) return true;
    err(code, `${label} must be a number greater than zero; ${typeof value === "number" ? String(value) : "none"} is stored.`);
    return false;
  };
  const w = sized(a.plateWidthMm, "The plate width", "plate-width");
  const d = sized(a.plateDepthMm, "The plate depth", "plate-depth");
  const t = sized(a.plateThicknessMm, "The plate thickness", "plate-thickness");
  const rd = sized(a.rodDiameterMm, "The anchor rod diameter", "rod-diameter");
  const hd = sized(a.holeDiameterMm, "The plate hole diameter", "hole-diameter");
  const len = sized(a.rodLengthMm, "The anchor rod length", "rod-length");
  const emb = sized(a.rodEmbedmentMm, "The anchor rod embedment", "rod-embedment");

  if (rd && hd && (a.holeDiameterMm as number) < (a.rodDiameterMm as number) - EPS) {
    err("hole-smaller-than-rod", `The ${n(a.holeDiameterMm as number)} plate hole is smaller than the ${n(a.rodDiameterMm as number)} rod that passes through it.`);
  }
  if (len && emb && (a.rodEmbedmentMm as number) > (a.rodLengthMm as number) + EPS) {
    err("embedment-exceeds-length", `The rod embedment of ${n(a.rodEmbedmentMm as number)} is longer than the rod itself, ${n(a.rodLengthMm as number)}.`);
  } else if (len && emb) {
    const projection = (a.rodLengthMm as number) - (a.rodEmbedmentMm as number);
    if (projection <= EPS) warn("no-projection", "The rod ends at the bearing surface: its length equals its embedment, so nothing projects.");
    else if (t && projection < (a.plateThicknessMm as number) - EPS) warn("rod-short-of-plate", `The rod projects ${n(projection)} above the bearing surface, less than the ${n(a.plateThicknessMm as number)} plate: it does not reach the plate's top.`);
  }

  const rods = a.rods;
  if (rods === null) {
    err("rods-unreadable", "The stored rod coordinates are not a list of [x, y] pairs.");
    return out;
  }
  if (rods.length === 0) {
    err("no-rods", "The assembly has no anchor rods. List at least one rod coordinate.");
    return out;
  }
  if (rods.length > MAX_RODS) err("too-many-rods", `The assembly lists ${rods.length} rods; at most ${MAX_RODS} fit one assembly. Split it into two assemblies.`);

  if (a.declaredCount !== undefined && a.declaredCount !== null) {
    if (!finite(a.declaredCount) || !Number.isInteger(a.declaredCount) || a.declaredCount !== rods.length) {
      err("count-mismatch", `The assembly says ${String(a.declaredCount)} rods but lists ${rods.length} coordinates.`);
    }
  }
  const pattern = a.pattern;
  if (pattern?.kind === "rectangular" && pattern.nx * pattern.ny !== rods.length) {
    err("pattern-mismatch", `The rectangular pattern is ${pattern.nx} by ${pattern.ny} (${pattern.nx * pattern.ny} rods) but ${rods.length} rods are listed.`);
  }

  // Rods that are not numbers cannot be placed; the rest of the checks read finite ones only.
  const sound = rods.map((p) => finite(p.x) && finite(p.y));
  rods.forEach((_p, i) => {
    if (!sound[i]) err("rod-coordinate", `Rod ${i + 1} has a coordinate that is not a finite number.`, [i]);
  });

  const hw = w ? (a.plateWidthMm as number) / 2 : null;
  const hh = d ? (a.plateDepthMm as number) / 2 : null;
  const hole = hd ? (a.holeDiameterMm as number) : rd ? (a.rodDiameterMm as number) : 0;
  rods.forEach((p, i) => {
    if (!sound[i] || hw === null || hh === null) return;
    // Centre to the nearest plate edge; negative when the centre is off the plate.
    const edge = Math.min(hw - Math.abs(p.x), hh - Math.abs(p.y));
    if (edge < -EPS) err("rod-outside-plate", `Rod ${i + 1} at (${n(p.x)}, ${n(p.y)}) is outside the ${n(hw * 2)} by ${n(hh * 2)} plate.`, [i]);
    else if (hole > 0 && edge - hole / 2 < -EPS) err("rod-hole-breaks-edge", `Rod ${i + 1}'s ${n(hole)} hole runs past the plate edge by ${n(hole / 2 - edge)}: its centre is only ${n(edge)} from the edge.`, [i]);
  });

  const minSep = Math.max(rd ? (a.rodDiameterMm as number) : 0, hole);
  for (let i = 0; i < rods.length; i++) {
    for (let j = i + 1; j < rods.length; j++) {
      if (!sound[i] || !sound[j]) continue;
      const s = Math.hypot(rods[i]!.x - rods[j]!.x, rods[i]!.y - rods[j]!.y);
      if (s <= TOL) {
        err("duplicate-rod", `Rods ${i + 1} and ${j + 1} are at the same coordinate, (${n(rods[i]!.x)}, ${n(rods[i]!.y)}).`, [i, j]);
      } else if (rd && s < (a.rodDiameterMm as number) - EPS) {
        err("rods-overlap", `Rods ${i + 1} and ${j + 1} are ${n(s)} apart, closer than one ${n(a.rodDiameterMm as number)} rod diameter, so they overlap.`, [i, j]);
      } else if (minSep > 0 && s < minSep - EPS) {
        err("holes-overlap", `The holes for rods ${i + 1} and ${j + 1} overlap: ${n(s)} between centres, ${n(minSep)} hole.`, [i, j]);
      }
    }
  }
  return out;
}

/** An element's plan footprint as a turned rectangle, when it states one (a component or a column); null otherwise. Class-agnostic. */
export interface Footprint { readonly cx: number; readonly cy: number; readonly hx: number; readonly hy: number; readonly rotationDeg: number }

export function footprintOf(el: BimElement | undefined): Footprint | null {
  if (!el) return null;
  const rec = el as { position?: Vec2; size?: Vec2; rotationDeg?: number; placement?: { rotationDeg?: number } };
  const p = rec.position;
  const s = rec.size;
  if (!p || !s || !finite(p.x) || !finite(p.y) || !positive(s.x) || !positive(s.y)) return null;
  const rot = finite(rec.rotationDeg) ? rec.rotationDeg : finite(rec.placement?.rotationDeg) ? rec.placement!.rotationDeg! : 0;
  return { cx: p.x, cy: p.y, hx: s.x / 2, hy: s.y / 2, rotationDeg: rot };
}

/** A point of the plate frame in plan. */
export function plateToPlan(center: Vec2, rotationDeg: number, p: RodPoint): Vec2 {
  const a = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return { x: center.x + p.x * cos - p.y * sin, y: center.y + p.x * sin + p.y * cos };
}

/** How far the farthest corner of a turned rectangle `inner` lies outside `outer`, mm; 0 when it fits. */
export function overhangMm(outer: Footprint, inner: Footprint, roundSupport = false): number {
  const a = (outer.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  let worst = 0;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const c = plateToPlan({ x: inner.cx, y: inner.cy }, inner.rotationDeg, { x: sx * inner.hx, y: sy * inner.hy });
      const dx = c.x - outer.cx;
      const dy = c.y - outer.cy;
      if (roundSupport) {
        // Pedestal width is its diameter. The farthest plate corner controls in any orientation.
        worst = Math.max(worst, Math.hypot(dx, dy) - outer.hx);
        continue;
      }
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      worst = Math.max(worst, Math.abs(u) - outer.hx, Math.abs(v) - outer.hy);
    }
  }
  return worst > 0.5 ? worst : 0;
}

/**
 * Findings about what the assembly refers to, from the elements it names:
 * a reference to nothing is an error; a plate that overhangs the support
 * under it, or a column that does not stand on the plate, is a warning.
 * Any class of element can be named; only a stated plan footprint is read.
 */
export function anchorReferenceFindings(el: BimElement, elements: Readonly<Record<string, BimElement>>, units: UnitSystem = "metric"): AnchorFinding[] {
  const n = (v: number) => fineLengthText(v, units);
  const a = readAnchorAssembly(el);
  if (!a) return [];
  const out: AnchorFinding[] = [];
  const plate: Footprint | null = positive(a.plateWidthMm) && positive(a.plateDepthMm)
    ? { cx: a.center.x, cy: a.center.y, hx: a.plateWidthMm / 2, hy: a.plateDepthMm / 2, rotationDeg: a.rotationDeg }
    : null;
  for (const [id, role] of [[a.columnId, "supported column"], [a.supportId, "supporting pedestal or footing"]] as const) {
    if (id !== null && !elements[id]) out.push({ code: "reference-missing", severity: "error", message: `The ${role} ${id} is not in the model. Name an element that exists, or clear the reference.` });
  }
  const host = a.supportId ? elements[a.supportId] : undefined;
  const support = footprintOf(host);
  if (plate && support) {
    const round = host?.kind === "component" && isPedestal(host) && pedestalIsRound(elements, host);
    const over = overhangMm(support, plate, round);
    if (over > 0) out.push({ code: "plate-exceeds-support", severity: "warning", message: `The base plate extends ${n(over)} past the ${a.supportId} under it. Check the plate against the concrete it bears on.` });
  }
  const column = a.columnId ? footprintOf(elements[a.columnId]) : null;
  if (plate && column) {
    const over = overhangMm(plate, column);
    if (over > 0) out.push({ code: "column-exceeds-plate", severity: "warning", message: `The supported column ${a.columnId} extends ${n(over)} past the base plate.` });
  }
  return out;
}

/** Every finding for one assembly: its own geometry, then what it refers to. Empty for any other element. */
export function allAnchorFindings(el: BimElement, elements: Readonly<Record<string, BimElement>>, units: UnitSystem = "metric"): AnchorFinding[] {
  const a = readAnchorAssembly(el);
  return a ? [...anchorAssemblyFindings(a, units), ...anchorReferenceFindings(el, elements, units)] : [];
}

/** Plate volume net of its holes (mm3): plan area x thickness, less one hole per rod. Null when the plate or its holes are not sized. */
export function plateNetVolumeMm3(a: AnchorAssemblyInput): number | null {
  if (!positive(a.plateWidthMm) || !positive(a.plateDepthMm) || !positive(a.plateThicknessMm)) return null;
  // Never label a gross plate as net, or deduct overlapping holes twice.
  // Read the same geometry errors as the lint, including for direct model edits.
  if (!positive(a.holeDiameterMm) || !a.rods?.length || a.rods.length > MAX_RODS) return null;
  if (anchorAssemblyFindings(a).some(f => f.severity === "error")) return null;
  const holes = a.rods.length * (Math.PI / 4) * a.holeDiameterMm * a.holeDiameterMm;
  const net = a.plateWidthMm * a.plateDepthMm - holes;
  return net > 0 ? net * a.plateThicknessMm : null;
}

/** Rod projection above the bearing surface, mm (length less embedment, both as stored); null when either is missing. */
export function rodProjectionMm(a: Pick<AnchorAssemblyInput, "rodLengthMm" | "rodEmbedmentMm">): number | null {
  return positive(a.rodLengthMm) && positive(a.rodEmbedmentMm) ? a.rodLengthMm - a.rodEmbedmentMm : null;
}
