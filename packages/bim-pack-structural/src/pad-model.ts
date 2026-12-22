// SPDX-License-Identifier: Apache-2.0
import { canonicalBytes, elementTypeOf, fineLengthText, lengthText, isLiveElement, sha384Digest, type BimElement, type PackCommand, type UnitSystem } from "@permitzip/bim-kernel";
import {
  ANCHOR_ASSEMBLY_CATEGORY,
  ANCHOR_ASSEMBLY_CLASS,
  ANCHOR_KEYS,
  anchorAssemblyFindings,
  encodePattern,
  encodeRods,
  readAnchorAssembly,
  rectangularPattern,
} from "./anchorage";
import { sectionNameOf } from "./frame";
import { sectionById } from "./sections";
import { statedFootingThicknessMm } from "./bodies";
import { foundationFamilyOf, foundationDifferences, foundationTypeOf } from "./foundation-types";
import { padDesignSizesOf, type PadAssemblyDetail } from "./pad-assembly";
import type { PadFootingAssemblyInput } from "./pad-assembly-input";
import { padCalcRecordCommand, type SavePadCalcCommand } from "./pad-calc-record";

/**
 * The pad footing assembly against the model, with no script runtime: build a
 * calc input from the column, footing and base plate assembly; plan the
 * commands that write a design back (sizes in place, never by deleting and
 * recreating an element); and tell whether a stored design still matches.
 * The script kit (`structural.*PadFootingAssembly*`) and the editor's
 * Design pad footing dialog both call these, so a design applied from either
 * one is the same edit.
 */

/** Keys the design writes on the footing. */
export const PAD_DESIGN_KEYS = Object.freeze({
  designId: "struct.pad_design_id",
  revision: "struct.pad_design_revision",
  status: "struct.pad_design_status",
  fingerprint: "struct.pad_design_fingerprint",
  calcVersion: "struct.pad_design_calc_version",
  geometry: "struct.pad_design_geometry",
  anchorAssembly: "struct.pad_design_anchor_assembly",
  bars: "struct.pad_design_bars",
  sizes: "struct.pad_design_sizes",
});

/** Names of the element types the design makes to size a footing or a plate in place. */
export const PAD_SIZE_TYPE_PREFIX = "Pad footing size";
export const PLATE_SIZE_TYPE_PREFIX = "Base plate size";

/** A refusal in words, for the kit to turn into its own error and the dialog to show. */
export class PadModelError extends Error {}

export type FindElement = (id: string) => BimElement | undefined;

const IN_MM = 25.4;
const mmOf = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const valueOf = (el: BimElement | undefined, key: string): unknown => (el as { values?: Readonly<Record<string, unknown>> } | undefined)?.values?.[key];
const text = (el: BimElement | undefined, key: string): string | null => {
  const v = valueOf(el, key);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
const num = (el: BimElement | undefined, key: string): number | null => {
  const v = valueOf(el, key);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
interface PointPlacement {
  readonly kind: "point";
  readonly levelId: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly rotationDeg?: number;
  readonly offsetMm?: number;
}
function pointOf(el: BimElement, what: string): PointPlacement {
  const p = (el as { placement?: { kind?: string } }).placement;
  if (!p || p.kind !== "point") throw new PadModelError(`${what} ${el.id} has no point placement.`);
  return p as PointPlacement;
}
const sizeOf = (el: BimElement): { readonly x: number; readonly y: number } => (el as { size?: { x: number; y: number } }).size ?? { x: 0, y: 0 };
function need(find: FindElement, id: string, what: string): BimElement {
  const el = find(id);
  if (!el || !isLiveElement(el)) throw new PadModelError(`${what} ${id} is not in the model (or not in the script's reads).`);
  return el;
}
/** Supply only the named type to the same readers used by the drawing and the schedule.
 * A partial script read must not silently substitute the drawing default or clone an unknown type. */
function typeScope(find: FindElement, el: BimElement): Readonly<Record<string, BimElement>> {
  const id = "typeId" in el ? el.typeId : undefined;
  if (!id) return {};
  const type = need(find, id, "Element type");
  if (type.kind !== "element_type") throw new PadModelError(`Include element type ${id} in the model read.`);
  return { [id]: type };
}
function columnSection(find: FindElement, column: BimElement): string | null {
  const own = sectionNameOf({}, column);
  return own ?? sectionNameOf(typeScope(find, column), column);
}
function confirmSection(actual: string | null, requested?: string): void {
  const canonical = (name: string) => sectionById(name)?.id ?? name.trim().toUpperCase();
  if (actual && requested && canonical(actual) !== canonical(requested)) {
    throw new PadModelError(`The column is ${actual}, but the calculation uses ${requested}. Recheck the column section.`);
  }
}
const isFooting = (el: BimElement): boolean => el.kind === "component" && ((el as { category?: string }).category === "footing" || (el as { classId?: string }).classId === "struct.footing_pad");

/** The relative turn of the column on the footing as the calc's orientation: 0 when the column depth runs along the footing's x. */
export function padOrientationOf(columnRot: number, footingRot: number): number {
  const rel = (((columnRot - footingRot) % 180) + 180) % 180;
  if (Math.abs(rel - 90) < 0.01) return 0;
  if (rel < 0.01 || rel > 179.99) return 90;
  return Math.round(rel * 100) / 100;
}

/** The evaluator assumes one centred column, one rectangular pad, and a continuous bearing stack.
 * Refuse a mismatched host instead of silently moving an existing footing or column. */
function seatIssue(ftg: BimElement, col: BimElement, seat?: { riseMm: number; units: UnitSystem }): string | null {
  if (!isFooting(ftg) || !isLiveElement(ftg) || col.kind !== "column" || !isLiveElement(col)) return "The pad and column must both be present.";
  const supports = (ftg as { supports?: readonly string[] }).supports ?? [];
  if (supports.length !== 1 || supports[0] !== col.id) return `Footing ${ftg.id} must support only column ${col.id}.`;
  if (text(ftg, "struct.footing_outline")) return `Footing ${ftg.id} has its own outline. This check requires a rectangular pad.`;
  const at = pointOf(ftg, "Footing");
  const base = pointOf(col, "Column");
  if (at.levelId !== base.levelId) return "The pad and column must reference the same level.";
  if (Math.hypot(at.position.x - base.position.x, at.position.y - base.position.y) > 1) return "The column must be centred on the pad.";
  if (seat) {
    const { riseMm, units } = seat;
    const gap = (base.offsetMm ?? 0) - (at.offsetMm ?? 0) - riseMm;
    if (Math.abs(gap) > 0.1) return `The column base is ${fineLengthText(Math.abs(gap), units)} ${gap > 0 ? "above" : "below"} the top of the proposed plate. Coordinate the footing elevation, grout and plate thickness first.`;
  }
  return null;
}

/** What the geometry digest covers, in mm and degrees, as plain values. */
export interface PadGeometryParts {
  readonly footing: { readonly x: number; readonly y: number; readonly rot: number; readonly w: number; readonly d: number; readonly t: number | null; readonly off: number; readonly bars: string | null };
  readonly column: { readonly id: string; readonly level: string; readonly off: number; readonly x: number; readonly y: number; readonly rot: number; readonly section: string | null } | null;
  readonly anchors: { readonly level: string; readonly support: string | null; readonly column: string | null; readonly rodMaterial: string | null; readonly plateMaterial: string | null; readonly x: number; readonly y: number; readonly rot: number; readonly off: number; readonly w: number; readonly d: number; readonly t: number; readonly hole: number; readonly rod: number; readonly emb: number; readonly rods: readonly { readonly x: number; readonly y: number }[]; readonly weld: number | null } | null;
}

const round = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

/** The digest of geometry parts: every length to 0.1 mm. */
export function padDigestOf(parts: PadGeometryParts): string {
  const f = parts.footing;
  const c = parts.column;
  const a = parts.anchors;
  return sha384Digest(
    canonicalBytes({
      footing: { x: round(f.x), y: round(f.y), rot: round(f.rot), w: round(f.w), d: round(f.d), t: round(f.t), off: round(f.off), bars: f.bars },
      column: c ? { id: c.id, level: c.level, off: round(c.off), x: round(c.x), y: round(c.y), rot: round(c.rot), section: c.section } : null,
      anchors: a ? { level: a.level, support: a.support, column: a.column, rodMaterial: a.rodMaterial, plateMaterial: a.plateMaterial, x: round(a.x), y: round(a.y), rot: round(a.rot), off: round(a.off), w: round(a.w), d: round(a.d), t: round(a.t), hole: round(a.hole), rod: round(a.rod), emb: round(a.emb), rods: a.rods.map((p) => [round(p.x), round(p.y)]), weld: round(a.weld) } : null,
    }),
  );
}

/** The geometry parts the model holds now. */
export function padGeometryParts(find: FindElement, footingId: string, columnId: string | null, anchorId: string | null): PadGeometryParts | null {
  const ftg = find(footingId);
  if (!ftg) return null;
  const at = pointOf(ftg, "Footing");
  const col = columnId ? find(columnId) : undefined;
  const anc = anchorId ? find(anchorId) : undefined;
  const a = anc ? readAnchorAssembly(anc) : null;
  const colAt = col ? pointOf(col, "Column") : null;
  const ancAt = anc ? pointOf(anc, "Anchor assembly") : null;
  return {
    footing: { x: at.position.x, y: at.position.y, rot: at.rotationDeg ?? 0, w: sizeOf(ftg).x, d: sizeOf(ftg).y, t: statedFootingThicknessMm(typeScope(find, ftg), ftg), off: at.offsetMm ?? 0, bars: text(ftg, PAD_DESIGN_KEYS.bars) },
    column: col && colAt ? { id: col.id, level: colAt.levelId, off: colAt.offsetMm ?? 0, x: colAt.position.x, y: colAt.position.y, rot: colAt.rotationDeg ?? 0, section: columnSection(find, col) } : null,
    anchors: a && ancAt ? { level: ancAt.levelId, support: a.supportId, column: a.columnId, rodMaterial: text(anc, ANCHOR_KEYS.rodMaterial), plateMaterial: text(anc, ANCHOR_KEYS.plateMaterial), x: ancAt.position.x, y: ancAt.position.y, rot: ancAt.rotationDeg ?? 0, off: ancAt.offsetMm ?? 0, w: mmOf(a.plateWidthMm), d: mmOf(a.plateDepthMm), t: mmOf(a.plateThicknessMm), hole: mmOf(a.holeDiameterMm), rod: mmOf(a.rodDiameterMm), emb: mmOf(a.rodEmbedmentMm), rods: a.rods ?? [], weld: num(anc, "struct.pad_design_weld_mm") } : null,
  };
}

/** A digest of the geometry a design depends on: the footing, the column and the base plate assembly. */
export function padGeometryDigest(find: FindElement, footingId: string, columnId: string | null, anchorId: string | null): string | null {
  const parts = padGeometryParts(find, footingId, columnId, anchorId);
  return parts ? padDigestOf(parts) : null;
}

export interface PadFromModelSpec {
  readonly column: string;
  readonly footing?: string;
  readonly anchorAssembly?: string;
  readonly base: PadFootingAssemblyInput;
  readonly mode?: "auto" | "check";
}

export interface PadFromModelResult {
  readonly input: PadFootingAssemblyInput;
  readonly read: readonly string[];
  readonly notes: readonly string[];
}

/** Build a `struct.pad_footing_assembly` input from the column, footing and anchor assembly in the model and the engineer's base input. */
export function padInputFromModel(find: FindElement, spec: PadFromModelSpec): PadFromModelResult {
  const base = spec.base;
  const si = base.units === "si";
  // Inches to 4 dp: a 1/16 in. step (0.0625) and a 3/16 in. weld (0.1875) must come back exactly, or a design fails its own minimum on recheck.
  const toSmall = (mmv: number) => (si ? r1(mmv) : Math.round((mmv / IN_MM) * 10_000) / 10_000);
  const toLarge = (mmv: number) => (si ? Math.round(mmv) / 1000 : Math.round((mmv / IN_MM / 12) * 10_000) / 10_000);
  const read: string[] = [];
  const notes: string[] = [];
  const col = need(find, spec.column, "Column");
  if (col.kind !== "column") throw new PadModelError(`${spec.column} is a ${col.kind}, not a column.`);
  const colAt = pointOf(col, "Column");
  const section = columnSection(find, col);
  confirmSection(section, base.column?.section);
  const column: Record<string, unknown> = { ...(base.column ?? {}) };
  if (column.section === undefined && section) {
    column.section = section;
    read.push(`column section ${section} (column ${col.id})`);
  }
  if (!column.section && column.d === undefined) notes.push(`Column ${col.id} names no section; give a W designation or column d, bf, tf and tw, or an HSS designation (HSS8X8X1/2) or shape "HSS" with d, bf and t.`);
  const footing: Record<string, unknown> = { ...(base.footing ?? {}) };
  const plate: Record<string, unknown> = { ...(base.plate ?? {}) };
  const anchors: Record<string, unknown> = { ...(base.anchors ?? {}) };
  const mode = spec.mode ?? (spec.footing ? "check" : "auto");
  const lock = mode === "check";
  let footingRot = 0;
  if (spec.footing) {
    const ftg = need(find, spec.footing, "Footing");
    if (!isFooting(ftg)) throw new PadModelError(`${spec.footing} is not a footing.`);
    const at = pointOf(ftg, "Footing");
    const issue = seatIssue(ftg, col);
    if (issue) throw new PadModelError(issue);
    footingRot = at.rotationDeg ?? 0;
    const size = sizeOf(ftg);
    const scope = typeScope(find, ftg);
    const type = foundationTypeOf(scope, ftg);
    if (type && foundationFamilyOf(type) !== "pad") throw new PadModelError("The scheduled foundation is not an isolated pad.");
    const tMm = statedFootingThicknessMm(scope, ftg);
    if (tMm === null) notes.push(`Footing ${ftg.id} states no thickness. Supply a thickness to check it.`);
    if (lock) {
      if (footing.width_x === undefined) footing.width_x = toLarge(size.x);
      if (footing.width_y === undefined) footing.width_y = toLarge(size.y);
      if (footing.thickness === undefined && tMm !== null) footing.thickness = toSmall(tMm);
      read.push(`footing ${ftg.id}: ${toLarge(size.x)} × ${toLarge(size.y)} ${si ? "m" : "ft"}, ${tMm === null ? "thickness unknown" : `${toSmall(tMm)} ${si ? "mm" : "in."} thick`}`);
      const bars = text(ftg, PAD_DESIGN_KEYS.bars);
      if (bars && footing.bars_x === undefined) {
        const m = /^x (\d+) (#\d+); y (\d+) (#\d+)$/.exec(bars);
        if (m) {
          footing.bars_x = { size: m[2], count: Number(m[1]) };
          footing.bars_y = { size: m[4], count: Number(m[3]) };
          read.push(`footing bars ${bars} (from the stored design)`);
        }
      }
      if (footing.bars_x === undefined) notes.push(`Footing ${ftg.id} holds no bar design; give footing.bars_x (and bars_y) to check it.`);
    }
    column.offset_x = 0;
    column.offset_y = 0;
  }
  if (spec.footing || column.orientation_deg === undefined) {
    column.orientation_deg = padOrientationOf(colAt.rotationDeg ?? 0, footingRot);
    read.push(`column orientation ${String(column.orientation_deg)}° on the footing`);
  }
  if (spec.anchorAssembly) {
    const anc = need(find, spec.anchorAssembly, "Anchor assembly");
    const a = readAnchorAssembly(anc);
    if (!a) throw new PadModelError(`${spec.anchorAssembly} is not a base plate assembly.`);
    const grout = typeof plate.grout_thickness === "number" ? (si ? plate.grout_thickness : plate.grout_thickness * IN_MM) : null;
    if (lock) {
      // The assembly's width runs along its local x, the column flange width; its depth along the column depth.
      if (plate.b === undefined && mmOf(a.plateWidthMm)) plate.b = toSmall(mmOf(a.plateWidthMm));
      if (plate.n === undefined && mmOf(a.plateDepthMm)) plate.n = toSmall(mmOf(a.plateDepthMm));
      if (plate.thickness === undefined && mmOf(a.plateThicknessMm)) plate.thickness = toSmall(mmOf(a.plateThicknessMm));
      if (anchors.diameter === undefined && mmOf(a.rodDiameterMm)) anchors.diameter = toSmall(mmOf(a.rodDiameterMm));
      if (anchors.hole_diameter === undefined && mmOf(a.holeDiameterMm)) anchors.hole_diameter = toSmall(mmOf(a.holeDiameterMm));
      const rods = a.rods ?? [];
      if (rods.length > 0) {
        const xs = [...new Set(rods.map((p) => Math.round(p.x * 10) / 10))].sort((p, q) => p - q);
        const ys = [...new Set(rods.map((p) => Math.round(p.y * 10) / 10))].sort((p, q) => p - q);
        if (anchors.count === undefined) anchors.count = rods.length;
        if (xs.length === 2 && ys.length === 2 && rods.length === 4) {
          if (anchors.spacing_b === undefined) anchors.spacing_b = toSmall((xs[1] ?? 0) - (xs[0] ?? 0));
          if (anchors.spacing_n === undefined) anchors.spacing_n = toSmall((ys[1] ?? 0) - (ys[0] ?? 0));
        } else if (anchors.pattern === undefined) anchors.pattern = `model layout of ${rods.length} rods`;
      }
      if (anchors.embedment === undefined && mmOf(a.rodEmbedmentMm) && grout !== null) {
        anchors.embedment = toSmall(mmOf(a.rodEmbedmentMm) - grout);
        notes.push("hef read as the assembly's rod embedment below the plate less the grout; nut and washer thickness are not deducted. Give anchors.embedment to override.");
      }
      const weld = num(anc, "struct.pad_design_weld_mm");
      if (plate.weld_size === undefined && weld !== null) plate.weld_size = toSmall(weld);
      read.push(`anchor assembly ${anc.id}: plate ${toSmall(mmOf(a.plateDepthMm))} × ${toSmall(mmOf(a.plateWidthMm))} × ${toSmall(mmOf(a.plateThicknessMm))}, ${rods.length} rods of ${toSmall(mmOf(a.rodDiameterMm))}`);
    }
  }
  const input: PadFootingAssemblyInput = {
    ...base,
    mode,
    column: column as PadFootingAssemblyInput["column"],
    footing: footing as PadFootingAssemblyInput["footing"],
    plate: plate as PadFootingAssemblyInput["plate"],
    anchors: anchors as PadFootingAssemblyInput["anchors"],
  };
  notes.push("Reactions are the engineer's: the model's gravity load path is not used for them (its dead load counts only modeled member self-weight).");
  return { input, read, notes };
}

/** A command the plan holds: a kernel command or the pack's save_pad_calc, as plain data. */
export type PadPlannedCommand = PackCommand;

export interface PadApplyPlanSpec {
  /** Display units only. Calculation inputs retain their declared units. */
  readonly unitSystem?: UnitSystem;
  readonly column: string;
  /** The footing to write to; left out, one is created under the column. */
  readonly footing?: string;
  /** The base plate assembly to update; left out, one is created. */
  readonly anchorAssembly?: string;
  /** Resize an existing footing in place when the design's plan differs (default true). */
  readonly allowFootingResize?: boolean;
  /** Also store the full calc record (default true). */
  readonly storeRecord?: boolean;
  readonly savedAt: string;
  readonly mark?: string;
  /** New ids, by role (`ftg`, `anc`, `pad-size`, `plate-size`): the caller's id source, so a retry makes the same edit. */
  readonly newId: (prefix: string) => string;
}

export interface PadApplyPlan {
  readonly commands: readonly PadPlannedCommand[];
  readonly footing: string;
  readonly anchorAssembly: string;
  readonly geometryDigest: string;
  readonly written: readonly string[];
  /** The record command, when one is stored. */
  readonly record: SavePadCalcCommand | null;
}

/**
 * The commands that write a design to the model: the footing's size (by a size type, in place), thickness and
 * bar note; a base plate assembly at the column, created or changed in place (a new plate size again by a size
 * type, never by deleting it); the design's status, fingerprint and geometry digest on the footing; and the
 * full calc record. Writing a design never makes it pass: the stored status is the run's.
 */
export function padApplyPlan(find: FindElement, detail: PadAssemblyDetail, spec: PadApplyPlanSpec): PadApplyPlan {
  const design = detail.design;
  if (!design) throw new PadModelError(`There is no design to write: the run's status is ${detail.status} (${detail.statusReasons.slice(0, 3).join("; ")}).`);
  const si = detail.units === "si";
  const units = spec.unitSystem ?? (si ? "metric" : "imperial");
  const dimensions = (w: number, d: number) => `${lengthText(w, units)} × ${lengthText(d, units)}`;
  const smallMm = (v: number) => (si ? v : v * IN_MM);
  const largeMm = (v: number) => (si ? v * 1000 : v * 12 * IN_MM);
  const col = need(find, spec.column, "Column");
  if (col.kind !== "column") throw new PadModelError(`${spec.column} is a ${col.kind}, not a column.`);
  const colAt = pointOf(col, "Column");
  confirmSection(columnSection(find, col), detail.input.column.section);
  const commands: PadPlannedCommand[] = [];
  const written: string[] = [];
  const widthMm = r3(largeMm(design.footing.widthX));
  const depthMm = r3(largeMm(design.footing.widthY));
  const thicknessMm = r3(smallMm(design.footing.thickness));
  const plateT = smallMm(design.plate.thickness);
  const groutMm = smallMm(design.plate.grout);
  const bars = `x ${design.footing.barsX.count} ${design.footing.barsX.size}; y ${design.footing.barsY.count} ${design.footing.barsY.size}`;
  const orientation = detail.input.column.orientation_deg;
  // What the footing and the assembly will be, for the digest stored with the design.
  let footingAt: { x: number; y: number; rot: number; w: number; d: number; off: number };
  let footingId: string;
  let footingTopOffset: number;
  let scheduled = false;
  let levelId: string;
  /**
   * Resize in place by a type with the design's size. An element of another type takes a copy of that type
   * (its values, class and kinds) with the new size, so its type parameters stay what they were.
   */
  const sizeType = (el: BimElement, prefix: string, w: number, d: number, role: string): string => {
    const priorEl = elementTypeOf(typeScope(find, el), el);
    const priorName = priorEl?.name;
    const ours = priorName?.startsWith(PAD_SIZE_TYPE_PREFIX) || priorName?.startsWith(PLATE_SIZE_TYPE_PREFIX);
    const copyOf = priorEl && !ours ? priorEl : undefined;
    const typeId = spec.newId(prefix === PAD_SIZE_TYPE_PREFIX ? "pad-size" : "plate-size");
    const { values, classId, forKinds } = copyOf ?? {};
    const name = copyOf ? `${copyOf.name.slice(0, 80)} (${prefix.toLowerCase()} ${dimensions(w, d)})` : `${prefix} ${dimensions(w, d)}`;
    commands.push({
      type: "create_element_type",
      typeId,
      name: name.slice(0, 120),
      forKinds: forKinds?.length ? forKinds : ["component"],
      ...(typeof classId === "string" ? { classId } : {}),
      ...(values && Object.keys(values).length ? { values } : {}),
      size: { widthMm: w, depthMm: d },
    });
    commands.push({ type: "set_element_type", elementIds: [el.id], typeId });
    return copyOf ? `; ${role.toLowerCase()} type ${copyOf.id} copied to ${typeId} with the new size` : "";
  };
  if (spec.footing) {
    const ftg = need(find, spec.footing, "Footing");
    if (!isFooting(ftg)) throw new PadModelError(`${spec.footing} is not a footing.`);
    const at = pointOf(ftg, "Footing");
    const issue = seatIssue(ftg, col, { units, riseMm: plateT + groutMm });
    if (issue) throw new PadModelError(issue);
    if (padOrientationOf(colAt.rotationDeg ?? 0, at.rotationDeg ?? 0) !== orientation % 180) throw new PadModelError("The column orientation differs from the design. Read the model and recheck.");
    const storedAssembly = text(ftg, PAD_DESIGN_KEYS.anchorAssembly);
    if (storedAssembly && storedAssembly !== spec.anchorAssembly) throw new PadModelError(`Footing ${ftg.id} is already linked to assembly ${storedAssembly}. Recheck that assembly.`);
    footingId = ftg.id;
    footingTopOffset = at.offsetMm ?? 0;
    levelId = at.levelId;
    const size = sizeOf(ftg);
    let newSize = size;
    const resize = Math.abs(size.x - widthMm) > 0.5 || Math.abs(size.y - depthMm) > 0.5;
    const scope = typeScope(find, ftg);
    const type = foundationTypeOf(scope, ftg);
    if (type) {
      const thickness = statedFootingThicknessMm(scope, ftg);
      if (foundationFamilyOf(type) !== "pad" || resize || thickness === null || Math.abs(thickness - thicknessMm) > 0.001 || foundationDifferences(scope, ftg).length) {
        throw new PadModelError("Assign a matching pad type in the foundation schedule first. A design cannot resize a shared type or copy its mark.");
      }
      scheduled = true;
      written.push("Kept the scheduled pad type and its reinforcement notes. Compare the calculated bars with the schedule.");
    }
    if (resize) {
      if (spec.allowFootingResize === false) throw new PadModelError(`Footing ${ftg.id} is ${dimensions(size.x, size.y)} and the design is ${dimensions(widthMm, depthMm)}; resizing was not allowed.`);
      const typed = sizeType(ftg, PAD_SIZE_TYPE_PREFIX, widthMm, depthMm, "Footing");
      newSize = { x: r1(widthMm), y: r1(depthMm) };
      written.push(`footing ${ftg.id} resized in place to ${dimensions(widthMm, depthMm)} (id, values, anchor, supports and links unchanged${typed})`);
    }
    footingAt = { x: at.position.x, y: at.position.y, rot: at.rotationDeg ?? 0, w: newSize.x, d: newSize.y, off: at.offsetMm ?? 0 };
  } else {
    footingId = spec.newId("ftg");
    levelId = colAt.levelId;
    const footingRot = (colAt.rotationDeg ?? 0) + (orientation === 0 ? 90 : 0);
    footingTopOffset = Number(((colAt.offsetMm ?? 0) - plateT - groutMm).toFixed(6));
    const position = colAt.position;
    commands.push({
      type: "create_element",
      elementId: footingId,
      levelId,
      kind: "component",
      category: "footing",
      classId: "struct.footing_pad",
      placement: { kind: "point", position, rotationDeg: footingRot },
      ...(footingTopOffset ? { baseOffsetMm: footingTopOffset } : {}),
      size: { widthMm, depthMm },
      values: { "struct.footing_thickness_mm": thicknessMm, ...(spec.mark ? { mark: spec.mark } : {}) },
    });
    commands.push({ type: "set_element_supports", elementId: footingId, supports: [spec.column] });
    written.push(`footing ${footingId} created under ${spec.column}`);
    footingAt = { x: position.x, y: position.y, rot: footingRot, w: r1(widthMm), d: r1(depthMm), off: footingTopOffset };
  }

  // The base plate assembly: width along the column's flange (its local x), depth along the column depth.
  const hefMm = design.anchors.embedment === null ? null : smallMm(design.anchors.embedment);
  if (hefMm === null) throw new PadModelError("The design has no rod embedment (anchors.embedment is the engineer's input). Give it and run again.");
  const plateW = r3(smallMm(design.plate.b));
  const plateD = r3(smallMm(design.plate.n));
  const rodDia = r3(smallMm(design.anchors.diameter));
  const embMm = r3(hefMm + groutMm);
  const rodLen = r3(embMm + plateT + smallMm(design.anchors.washerThickness) + 2 * smallMm(design.anchors.diameter));
  const hole = r3(smallMm(design.anchors.hole));
  const pattern = rectangularPattern(plateW, plateD, { nx: 2, ny: 2, spacingXMm: r3(smallMm(design.anchors.spacingB)), spacingYMm: r3(smallMm(design.anchors.spacingN)) }, units);
  const geometry = { plateWidthMm: plateW, plateDepthMm: plateD, plateThicknessMm: r3(plateT), holeDiameterMm: hole, rodDiameterMm: rodDia, rodLengthMm: rodLen, rodEmbedmentMm: embMm, rods: pattern.rods, declaredCount: 4, pattern: pattern.pattern };
  const findings = [...pattern.findings, ...anchorAssemblyFindings(geometry, units)].filter((f) => f.severity === "error");
  if (findings.length) throw new PadModelError(`The base plate assembly can't be built: ${findings.map((f) => f.message).join(" ")}`);
  const weldMm = r3(smallMm(design.plate.weld));
  const values: Record<string, number | string> = {
    [ANCHOR_KEYS.plateThickness]: r3(plateT),
    [ANCHOR_KEYS.holeDiameter]: hole,
    [ANCHOR_KEYS.rodDiameter]: rodDia,
    [ANCHOR_KEYS.rodLength]: rodLen,
    [ANCHOR_KEYS.rodEmbedment]: embMm,
    [ANCHOR_KEYS.rods]: encodeRods(pattern.rods),
    [ANCHOR_KEYS.pattern]: encodePattern(pattern.pattern),
    [ANCHOR_KEYS.rodCount]: 4,
    [ANCHOR_KEYS.plateMaterial]: `ASTM ${design.plate.grade}`,
    [ANCHOR_KEYS.rodMaterial]: `ASTM ${design.anchors.grade}`,
    [ANCHOR_KEYS.column]: spec.column,
    [ANCHOR_KEYS.support]: footingId,
    "struct.pad_design_weld_mm": weldMm,
  };
  const plateOffset = r3(footingTopOffset + groutMm);
  const plateRot = colAt.rotationDeg ?? 0;
  let anchorId: string;
  let anchorAt: { x: number; y: number; rot: number; off: number; w: number; d: number };
  if (spec.anchorAssembly) {
    const anc = need(find, spec.anchorAssembly, "Anchor assembly");
    const assembly = readAnchorAssembly(anc);
    if (!assembly) throw new PadModelError(`${spec.anchorAssembly} is not a base plate assembly.`);
    const at = pointOf(anc, "Anchor assembly");
    if (at.levelId !== levelId || (assembly.columnId && assembly.columnId !== col.id) || (assembly.supportId && assembly.supportId !== footingId)) {
      throw new PadModelError("The anchor assembly belongs to a different level, column or support.");
    }
    anchorId = anc.id;
    const size = sizeOf(anc);
    let newSize = size;
    if (Math.abs(size.x - plateW) > 0.05 || Math.abs(size.y - plateD) > 0.05) {
      const typed = sizeType(anc, PLATE_SIZE_TYPE_PREFIX, plateW, plateD, "Anchor assembly");
      if (typed) written.push(`base plate assembly${typed}`);
      newSize = { x: r1(plateW), y: r1(plateD) };
    }
    commands.push({ type: "set_element_values", elementIds: [anchorId], values });
    const placement = { kind: "point", levelId: at.levelId, position: colAt.position, offsetMm: plateOffset, rotationDeg: plateRot };
    const moved = Math.hypot(at.position.x - colAt.position.x, at.position.y - colAt.position.y) > 0.05 || Math.abs((at.offsetMm ?? 0) - plateOffset) > 0.05 || Math.abs((at.rotationDeg ?? 0) - plateRot) > 0.001;
    if (moved) commands.push({ type: "set_element_placement", elementId: anchorId, placement });
    written.push(`anchor assembly ${anchorId} updated in place`);
    anchorAt = moved ? { x: colAt.position.x, y: colAt.position.y, rot: plateRot, off: plateOffset, w: newSize.x, d: newSize.y } : { x: at.position.x, y: at.position.y, rot: at.rotationDeg ?? 0, off: at.offsetMm ?? 0, w: newSize.x, d: newSize.y };
  } else {
    anchorId = spec.newId("anc");
    commands.push({
      type: "create_element",
      elementId: anchorId,
      levelId,
      kind: "component",
      category: ANCHOR_ASSEMBLY_CATEGORY,
      classId: ANCHOR_ASSEMBLY_CLASS,
      placement: { kind: "point", position: colAt.position, rotationDeg: plateRot },
      ...(plateOffset ? { baseOffsetMm: plateOffset } : {}),
      size: { widthMm: plateW, depthMm: plateD },
      values,
    });
    written.push(`anchor assembly ${anchorId} created`);
    anchorAt = { x: colAt.position.x, y: colAt.position.y, rot: plateRot, off: plateOffset, w: r1(plateW), d: r1(plateD) };
  }

  const sizes = padDesignSizesOf(detail);
  const digest = padDigestOf({
    footing: { ...footingAt, t: thicknessMm, bars },
    column: { id: col.id, level: colAt.levelId, off: colAt.offsetMm ?? 0, x: colAt.position.x, y: colAt.position.y, rot: colAt.rotationDeg ?? 0, section: columnSection(find, col) },
    anchors: { ...anchorAt, level: levelId, support: footingId, column: col.id, rodMaterial: String(values[ANCHOR_KEYS.rodMaterial]), plateMaterial: String(values[ANCHOR_KEYS.plateMaterial]), t: r3(plateT), hole, rod: rodDia, emb: embMm, rods: pattern.rods, weld: weldMm },
  });
  commands.push({
    type: "set_element_values",
    elementIds: [footingId],
    values: {
      ...(!scheduled ? { "struct.footing_thickness_mm": thicknessMm } : {}),
      [PAD_DESIGN_KEYS.bars]: bars,
      [PAD_DESIGN_KEYS.designId]: detail.designId,
      [PAD_DESIGN_KEYS.revision]: detail.revision,
      [PAD_DESIGN_KEYS.status]: detail.status,
      [PAD_DESIGN_KEYS.fingerprint]: detail.fingerprint,
      [PAD_DESIGN_KEYS.calcVersion]: detail.calcVersion,
      [PAD_DESIGN_KEYS.anchorAssembly]: anchorId,
      ...(sizes ? { [PAD_DESIGN_KEYS.sizes]: sizes } : {}),
      ...(digest ? { [PAD_DESIGN_KEYS.geometry]: digest } : {}),
    },
  });
  written.push(`design ${detail.designId} rev ${detail.revision} (${detail.status}) stored on ${footingId}`);
  let record: SavePadCalcCommand | null = null;
  if (spec.storeRecord !== false) {
    record = padCalcRecordCommand(detail, { footingId, columnId: spec.column, anchorAssemblyId: anchorId, geometryDigest: digest || null, savedAt: spec.savedAt });
    commands.push(record);
    written.push(`calc record ${record.id} stored (full input, ${detail.checks.length} checks, ${detail.status})`);
  }
  return { commands, footing: footingId, anchorAssembly: anchorId, geometryDigest: digest, written, record };
}

export interface PadStaleResult {
  readonly footing: string;
  readonly designed: boolean;
  readonly stale: boolean;
  readonly reasons: readonly string[];
  readonly stored: { readonly designId: string | null; readonly revision: string | null; readonly status: string | null; readonly fingerprint: string | null; readonly calcVersion: string | null; readonly geometryDigest: string | null };
  readonly currentGeometryDigest: string | null;
}

/**
 * Whether the design stored on a footing still matches the model: stale when the footing, the column or the
 * anchor assembly changed since it was written, or when `fingerprint` (a run on the inputs it should answer to
 * now) differs from the stored run's.
 */
export function padStaleOf(find: FindElement, footingId: string, opts: { readonly column?: string; readonly fingerprint?: string } = {}): PadStaleResult {
  const ftg = need(find, footingId, "Footing");
  const stored = {
    designId: text(ftg, PAD_DESIGN_KEYS.designId),
    revision: text(ftg, PAD_DESIGN_KEYS.revision),
    status: text(ftg, PAD_DESIGN_KEYS.status),
    fingerprint: text(ftg, PAD_DESIGN_KEYS.fingerprint),
    calcVersion: text(ftg, PAD_DESIGN_KEYS.calcVersion),
    geometryDigest: text(ftg, PAD_DESIGN_KEYS.geometry),
  };
  if (!stored.fingerprint) return { footing: ftg.id, designed: false, stale: false, reasons: ["No pad footing assembly design is stored on this footing."], stored, currentGeometryDigest: null };
  const anchorId = text(ftg, PAD_DESIGN_KEYS.anchorAssembly);
  const supports = (ftg as { supports?: readonly string[] }).supports ?? [];
  const columnId = opts.column ?? supports[0] ?? null;
  const reasons: string[] = [];
  let current: string | null;
  try {
    current = padGeometryDigest(find, ftg.id, columnId, anchorId);
  } catch (error) {
    if (!(error instanceof PadModelError)) throw error;
    return { footing: ftg.id, designed: true, stale: true, reasons: [error.message], stored, currentGeometryDigest: null };
  }
  const col = columnId ? find(columnId) : undefined;
  const seat = col ? seatIssue(ftg, col) : "The supported column is missing.";
  if (seat) reasons.push(seat);
  const anchor = anchorId ? find(anchorId) : undefined;
  if (anchorId && (!anchor || !isLiveElement(anchor))) reasons.push(`The anchor assembly ${anchorId} the design wrote is not in the model (or the script's reads).`);
  if (current !== stored.geometryDigest) reasons.push("The footing, the column or the anchor assembly changed since the design was written.");
  if (opts.fingerprint !== undefined && opts.fingerprint !== stored.fingerprint) reasons.push("The inputs differ from the ones the stored design was run on.");
  return { footing: ftg.id, designed: true, stale: reasons.length > 0, reasons: reasons.length ? reasons : ["The stored design matches the model."], stored, currentGeometryDigest: current };
}
