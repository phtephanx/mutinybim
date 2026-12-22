import type { BlockDependencyDef } from "@permitzip/bim-pack/runtime";
import { printableCalcText } from "./calc-words";
import { asElementId } from "@permitzip/bim-kernel";
import { PAD_CALC_RECORD } from "./pad-calc-record";
import type { CalcSheetCitation, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { elementValueSource, recordsOfKinds, unitSystemOf, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { to } from "@permitzip/bim-units";
import { barSizeSchema, fmt, passes, round, type BarSize } from "./aci-concrete";
import { footingThicknessMm } from "./bodies";
import { readFootingOutline } from "./footing-outline";
import { frameOf } from "./frame";
import { allAnchorFindings, readAnchorAssembly, ANCHOR_ASSEMBLY_CLASS } from "./anchorage";
import { LOAD_PATH_DEAD_LOAD_COMPLETE, LOAD_PATH_DEAD_LOAD_GAP, structuralLoadPath, type LoadPathResult } from "./load-path";
import { SPREAD_FOOTING_CALC_ID, spreadFooting, spreadFootingInputSchema } from "./spread-footing";

/**
 * The spread footing check as a live calculation sheet (`CALC_SHEET_POINT`):
 * placed on a drawing sheet for one pad footing, it reads the footing's plan
 * size and thickness and the gravity load path's service dead (with fixed
 * equipment) and live load from the model, runs `struct.spread_footing`, and
 * prints each ACI 318-19 check with its demand, capacity and clause.
 *
 * What the model does not hold (the allowable soil pressure, the bars, the
 * concrete and steel grades, the base plate) comes from the block's options,
 * and the sheet says so on each line: an allowable bearing pressure is the
 * geotechnical engineer's number, never this add-on's.
 *
 * The sheet never prints an unqualified pass on inputs nobody established.
 * Its design status is one of:
 *
 * - `INCOMPLETE INPUTS`: the footing thickness is the 18 in. modeling
 *   default, or a steel column has no established base plate (neither a
 *   plate on the sheet's options nor one modeled anchor assembly that names
 *   the column). The numbers still print for inspection; every check the
 *   missing value moves reads INCOMPLETE.
 * - `PRELIMINARY`: every input is established but a load is known to be
 *   incomplete (the gravity load path's dead load leaves out the deck and
 *   superimposed dead). Passing checks read PRELIM, never OK.
 * - `CHECKED`: established inputs and complete loads. Checks read OK or NG.
 *   A licensed engineer still reviews every check.
 *
 * The status changes only the words on the sheet, never a number the calc
 * gives.
 */

export const SPREAD_FOOTING_SHEET_ID = SPREAD_FOOTING_CALC_ID;

type Elements = Readonly<Record<string, BimElement>>;
const N_PER_KIP = 4448.2216152605;
const loadPaths = new WeakMap<Elements, LoadPathResult>();
function loadPathOf(model: ModelState): LoadPathResult {
  const hit = loadPaths.get(model.elements);
  if (hit) return hit;
  const r = structuralLoadPath(model);
  loadPaths.set(model.elements, r);
  return r;
}

const num = (opts: Readonly<Record<string, unknown>> | undefined, key: string): number | undefined => {
  const v = opts?.[key];
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
};

/** Bars from flat options (`bars_x_size: "#6"`, `bars_x_count: 7`): block options hold only strings, numbers and booleans. */
function barsOption(opts: Readonly<Record<string, unknown>> | undefined, dir: "x" | "y"): { size: BarSize; count: number } | undefined {
  const size = barSizeSchema.safeParse(opts?.[`bars_${dir}_size`]);
  const count = opts?.[`bars_${dir}_count`];
  return size.success && typeof count === "number" && Number.isInteger(count) && count >= 2 ? { size: size.data, count } : undefined;
}

/** Footing data the sheet reads from the model, or why it can't. */
function footingFromModel(model: ModelState, footingId: string): { readonly label: string; readonly widthXFt: number; readonly widthYFt: number; readonly thicknessIn: number; readonly thicknessBasis: string; readonly thicknessStated: boolean; readonly column: { readonly id: string; readonly label: string; readonly xIn: number; readonly yIn: number; readonly steel: boolean }; readonly position: { readonly x: number; readonly y: number }; readonly rotationDeg: number; readonly deadKip: number; readonly liveKip: number } | { readonly refused: string } {
  const frame = frameOf(model);
  const footing = frame.footings.find((f) => f.id === footingId);
  // Pile caps also carry column reactions, but the spread check assumes uniform soil bearing.
  const el = model.elements[footingId];
  if (!footing || el?.kind !== "component" || el.classId !== "struct.footing_pad") {
    return { refused: "Pick a pad footing: this sheet checks one isolated spread footing." };
  }
  if (readFootingOutline(el.values).kind !== "none") return { refused: `${footing.label} has a polygon outline. This sheet checks a rectangular pad: use a rectangular footing, or check it by another method.` };
  const path = loadPathOf(model);
  const loads = path.footings.find((f) => f.id === footingId);
  // The load path sums all reactions on a pad. This check assumes a single centred reaction.
  if (loads && loads.columnIds.length > 1) return { refused: `${footing.label} supports more than one column. Use a combined footing analysis.` };
  const columnId = loads?.columnIds[0];
  if (columnId && path.columns.find(c => c.id === columnId)?.bearsOn?.kind === "pedestal") {
    return { refused: `${footing.label} carries a pedestal. Check the pedestal weight, bearing area and reinforcement separately before sizing the footing.` };
  }
  const column = columnId ? model.elements[columnId] : undefined;
  if (!loads || column?.kind !== "column") return { refused: `No column bears on ${footing.label}, so there is no load to check it for.` };
  if (Math.hypot(column.position.x - footing.position.x, column.position.y - footing.position.y) > 1e-6) {
    return { refused: `The column on ${footing.label} is off centre. Check eccentric bearing before using a uniform soil pressure.` };
  }
  const thicknessMm = footingThicknessMm(model.elements, el);
  const stored = elementValueSource(model.elements, el, "struct.footing_thickness_mm");
  if (stored.from && stored.value !== thicknessMm) return { refused: `Correct the thickness on ${footing.label} or its type before checking it.` };
  return {
    label: footing.label,
    widthXFt: round(footing.size.x / 304.8, 2),
    widthYFt: round(footing.size.y / 304.8, 2),
    thicknessIn: round(thicknessMm / 25.4, 2),
    thicknessBasis: stored.from ? `${footing.label} ${stored.from} (model)` : "assumed default, verify footing thickness",
    thicknessStated: Boolean(stored.from),
    position: footing.position,
    rotationDeg: footing.rotationDeg,
    column: { id: column.id, label: (typeof column.values?.["mark"] === "string" ? column.values["mark"] : null) ?? column.id, xIn: round(column.size.x / 25.4, 2), yIn: round(column.size.y / 25.4, 2), steel: column.material === "steel" },
    deadKip: round((to(loads.load.dead, "N") + to(loads.load.equipment, "N")) / N_PER_KIP, 2),
    liveKip: round(to(loads.load.live, "N") / N_PER_KIP, 2),
  };
}

export function spreadFootingSheetSpec(model: ModelState, request: { readonly subjectId?: string; readonly options?: Readonly<Record<string, unknown>> }): CalcSheetSpec | { readonly refused: string } {
  if (!request.subjectId) return { refused: "Pick the pad footing this sheet checks." };
  const found = footingFromModel(model, request.subjectId);
  if ("refused" in found) return found;
  const o = request.options;
  const allowable = num(o, "allowable_bearing_psf");
  if (allowable === undefined) return { refused: "Give the allowable soil bearing pressure (option allowable_bearing_psf) from the geotechnical report." };
  const barsX = barsOption(o, "x");
  if (!barsX) return { refused: 'Give the bottom bars (options bars_x_size: "#6", bars_x_count: 7; bars_y_size and bars_y_count when the y bars differ).' };
  const barsY = barsOption(o, "y");
  if (!barsY && (o?.bars_y_size !== undefined || o?.bars_y_count !== undefined)) return { refused: "Give both a valid bars_y_size and bars_y_count or omit both to match the x bars." };
  const plate = found.column.steel ? basePlateOf(model, found, request.subjectId, o) : null;
  if (plate && "refused" in plate) return plate;
  // Without an established plate the numbers still print, on a labelled stand-in, and every check it moves reads INCOMPLETE.
  const plateX = plate ? (plate.kind === "missing" ? found.column.xIn + 4 : plate.xIn) : undefined;
  const plateY = plate ? (plate.kind === "missing" ? found.column.yIn + 4 : plate.yIn) : undefined;
  const plateMissing = plate?.kind === "missing";
  const parsed = spreadFootingInputSchema.safeParse({
    mark: found.label,
    width_x_ft: found.widthXFt,
    width_y_ft: found.widthYFt,
    thickness_in: found.thicknessIn,
    column_x_in: found.column.xIn,
    column_y_in: found.column.yIn,
    column_type: found.column.steel ? "steel_base_plate" : "concrete",
    ...(found.column.steel ? { base_plate_x_in: plateX, base_plate_y_in: plateY } : {}),
    dead_kip: found.deadKip,
    live_kip: found.liveKip,
    allowable_bearing_psf: allowable,
    fc_psi: o?.fc_psi,
    fy_psi: o?.fy_psi,
    soil_depth_ft: o?.soil_depth_ft,
    bars_x: barsX,
    ...(barsY ? { bars_y: barsY } : {}),
  });
  if (!parsed.success) return { refused: `${found.label} can't be checked: ${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}` };
  const i = parsed.data;
  const r = spreadFooting(i);
  const metric = unitSystemOf(model) === "metric";
  const worst = r.checks.reduce((a, b) => (b.utilisation > a.utilisation ? b : a));
  const gaps: string[] = [];
  if (!found.thicknessStated) gaps.push(`Footing thickness is not established: ${fmt(i.thickness_in, 0)} in. is the modeling default. State it on ${found.label} or its type.`);
  if (plateMissing) gaps.push(`No base plate is established for ${found.column.label}: give base_plate_x_in and base_plate_y_in, or model one anchor assembly that names the column. A ${fmt(plateX ?? 0, 0)} x ${fmt(plateY ?? 0, 0)} in. stand-in (column + 4 in.) is shown for inspection only.`);
  const preliminary = !LOAD_PATH_DEAD_LOAD_COMPLETE;
  const status = sheetStatus(gaps.length > 0, preliminary);
  const rowStatus = (c: (typeof r.checks)[number]): string => {
    if (!found.thicknessStated || (plateMissing && PLATE_DEPENDENT.test(c.key))) return "INCOMPLETE";
    if (!passes(c)) return "NG";
    return preliminary ? "PRELIM" : "OK";
  };
  const statusRows: string[][] = [
    ...gaps.map((g) => ["INCOMPLETE INPUTS", g]),
    ...(preliminary ? [["PRELIMINARY", LOAD_PATH_DEAD_LOAD_GAP]] : []),
    ["NOT STRUCTURALLY CHECKED", "Base plate bearing, bending and thickness; anchor rods; pedestals; eccentric load, uplift and lateral load."],
  ];
  const typed = (key: string, label: string, unit: string, value: number, basis: string): CalcSheetInput => ({ key, label, unit, bind: { from: "typed", value }, basis });
  const inputs: CalcSheetInput[] = [
    typed("width_x", "Footing size, x", "ft", i.width_x_ft, `${found.label} plan size (model)`),
    typed("width_y", "Footing size, y", "ft", i.width_y_ft, `${found.label} plan size (model)`),
    typed("thickness", "Footing thickness", "in", i.thickness_in, found.thicknessBasis),
    typed("column", "Column size", "in", Math.max(i.column_x_in, i.column_y_in), `${found.column.label} (model)${plate && plateX !== undefined && plateY !== undefined ? `, steel on a ${fmt(plateX, 0)} x ${fmt(plateY, 0)} in. base plate (${plate.kind === "missing" ? "NOT ESTABLISHED: column + 4 in. stand-in" : plate.basis})` : ""}`),
    typed("dead", "Service dead load", "kip", i.dead_kip, "gravity load path: member self-weight + fixed equipment (no deck or superimposed dead)"),
    typed("live", "Service live load", "kip", i.live_kip, "gravity load path: live, unreduced"),
    typed("pu", "Factored load Pu", "kip", round(r.pu / 1000, 2), `max(1.4D, 1.2D + 1.6L): ${r.puBasis}`),
    typed("allowable", "Allowable soil pressure", "psf", i.allowable_bearing_psf, "sheet option (geotechnical report)"),
    typed("q", "Service soil pressure", "psf", round(r.bearingPressurePsf, 0), "with footing and soil weight"),
    typed("max_utilisation", "Largest demand ÷ capacity", "1", round(worst.utilisation, 3), `governs: ${worst.label}`),
  ];
  const clauseOf = (c: (typeof r.checks)[number]) => c.cite.map((x) => x.clause).join(", ");
  const citations: CalcSheetCitation[] = [
    { section: "ACI 318-19 Chapters 13 and 22", edition: "2019", note: `f'c ${fmt(i.fc_psi, 0)} psi, fy ${fmt(i.fy_psi / 1000, 0)} ksi, ${i.bars_x.count} ${i.bars_x.size} x / ${(i.bars_y ?? i.bars_x).count} ${(i.bars_y ?? i.bars_x).size} y bottom bars, ${fmt(i.cover_in, 1)} in. cover (sheet options)` },
    { section: "Not checked", note: "eccentric load, uplift, top mat, dowels (16.3), hooks, seismic detailing, base plate bending and thickness, anchor rods, pedestals. A licensed engineer must review this check." },
  ];
  return {
    template: SPREAD_FOOTING_SHEET_ID,
    title: `Spread footing ${found.label} (${status})`,
    inputs,
    lookups: [],
    steps: [],
    checks: [],
    citations,
    sections: [
      { title: `Design status: ${status}`, headers: ["Status", "Reason"], rows: statusRows },
      {
        title: "ACI 318-19 checks",
        headers: ["Check", "Demand vs capacity", "D/C", "", "Clause"],
        // Sheet fonts carry no Greek letters, √ or ℓ: spell them out on paper.
        // A metric model prints the SI wording (mm, kN, kN·m, kPa); coefficients and bar marks are unchanged.
        rows: r.checks.map((c) => [c.label, printableCalcText(metric ? c.wordsMetric ?? c.words : c.words), fmt(c.utilisation, 2), rowStatus(c), clauseOf(c)]),
      },
    ],
    result: { key: "max_utilisation", label: resultLabel(status, r.passes) },
  };
}

/** Checks whose critical section or bearing area comes from the base plate (13.2.7.1, 22.8.3.2). */
const PLATE_DEPENDENT = /^(two_way_shear|one_way_shear_|flexure_|steel_|development_|column_bearing)/;

export type SpreadFootingSheetStatus = "INCOMPLETE INPUTS" | "PRELIMINARY" | "CHECKED";

function sheetStatus(incomplete: boolean, preliminary: boolean): SpreadFootingSheetStatus {
  return incomplete ? "INCOMPLETE INPUTS" : preliminary ? "PRELIMINARY" : "CHECKED";
}

function resultLabel(status: SpreadFootingSheetStatus, allPass: boolean): string {
  if (status === "CHECKED") return allPass ? "Largest D/C (all checks pass)" : "Largest D/C (a check FAILS)";
  if (!allPass) return `Largest D/C (${status}: a check FAILS, not a verified design)`;
  return `Largest D/C (${status}: not a verified design)`;
}

type PlateRead = { readonly kind: "option" | "linked"; readonly xIn: number; readonly yIn: number; readonly basis: string } | { readonly kind: "missing" } | { readonly refused: string };

/**
 * The base plate under a steel column, from what the engineer established:
 * the sheet's options, or the one modeled anchor assembly that names the
 * column, centred on it, square to the footing, with sound geometry and
 * bearing on this footing (or naming no support). Both, if given, must
 * agree. Anything else is "missing", never a guess.
 */
function basePlateOf(model: ModelState, found: { readonly label: string; readonly column: { readonly id: string; readonly label: string }; readonly position: { readonly x: number; readonly y: number }; readonly rotationDeg: number }, footingId: string, o: Readonly<Record<string, unknown>> | undefined): PlateRead {
  const typed = o?.base_plate_x_in !== undefined || o?.base_plate_y_in !== undefined;
  const optionX = num(o, "base_plate_x_in");
  const optionY = num(o, "base_plate_y_in");
  if (typed && (optionX === undefined || optionY === undefined)) return { refused: "Give positive base_plate_x_in and base_plate_y_in together." };
  const plates = Object.values(model.elements).filter((el) => el.kind === "component" && el.classId === ANCHOR_ASSEMBLY_CLASS && readAnchorAssembly(el)?.columnId === found.column.id);
  if (plates.length > 1) return { refused: `More than one base plate names ${found.column.label}: keep one anchor assembly per column.` };
  const linked = plates[0] ? linkedPlate(model, plates[0], found, footingId) : null;
  if (linked && "refused" in linked) return linked;
  if (optionX !== undefined && optionY !== undefined) {
    if (linked && (Math.abs(linked.xIn - optionX) > 0.01 || Math.abs(linked.yIn - optionY) > 0.01)) {
      return { refused: `The sheet's base plate (${fmt(optionX, 2)} x ${fmt(optionY, 2)} in.) disagrees with the modeled ${linked.mark} (${fmt(linked.xIn, 2)} x ${fmt(linked.yIn, 2)} in.). Remove the options or correct the model.` };
    }
    return linked ? { kind: "linked", xIn: linked.xIn, yIn: linked.yIn, basis: `${linked.mark} (model)` } : { kind: "option", xIn: optionX, yIn: optionY, basis: "sheet option" };
  }
  return linked ? { kind: "linked", xIn: linked.xIn, yIn: linked.yIn, basis: `${linked.mark} (model)` } : { kind: "missing" };
}

function linkedPlate(model: ModelState, el: BimElement, found: { readonly label: string; readonly column: { readonly label: string }; readonly position: { readonly x: number; readonly y: number }; readonly rotationDeg: number }, footingId: string): { readonly mark: string; readonly xIn: number; readonly yIn: number } | { readonly refused: string } {
  const a = readAnchorAssembly(el);
  const rawMark = el.kind === "component" ? el.values?.["mark"] : undefined;
  const mark = typeof rawMark === "string" && rawMark.trim() !== "" ? rawMark.trim() : el.id;
  if (!a) return { refused: `${mark} is not an anchor assembly.` };
  if (allAnchorFindings(el, model.elements).some((f) => f.severity === "error")) return { refused: `Correct the geometry errors on base plate ${mark} before checking ${found.label}.` };
  if (a.supportId !== null && a.supportId !== footingId) return { refused: `Base plate ${mark} names ${a.supportId} as its support, not ${found.label}.` };
  if (Math.hypot(a.center.x - found.position.x, a.center.y - found.position.y) > 1e-6) return { refused: `Base plate ${mark} is off centre on ${found.label}. Check eccentric bearing before using a uniform soil pressure.` };
  const turn = (((a.rotationDeg - found.rotationDeg) % 180) + 180) % 180;
  const square = Math.abs(turn) < 1e-6 || Math.abs(turn - 180) < 1e-6;
  const quarter = Math.abs(turn - 90) < 1e-6;
  if (!square && !quarter) return { refused: `Base plate ${mark} is turned to ${found.label}. This sheet checks a plate square to the footing.` };
  const w = typeof a.plateWidthMm === "number" ? a.plateWidthMm : NaN;
  const d = typeof a.plateDepthMm === "number" ? a.plateDepthMm : NaN;
  const [x, y] = quarter ? [d, w] : [w, d];
  return { mark, xIn: round(x / 25.4, 2), yIn: round(y / 25.4, 2) };
}

export const SPREAD_FOOTING_SHEET: CalcSheetTemplateRow = {
  id: SPREAD_FOOTING_SHEET_ID,
  label: "Spread footing (ACI 318-19)",
  discipline: "structure",
  subjectKinds: ["component"],
  build: (model, request) => spreadFootingSheetSpec(model, request),
};

const FRAME_KINDS = new Set(["level", "column", "beam", "slab", "component", "part", "part_type", "element_type"]);

/**
 * A block about a footing (a calculation sheet, a field block reading its
 * gravity load) depends on the whole frame the load path walks, not only on
 * the footing: a heavier deck two levels up changes its load.
 */
export const FOOTING_BLOCK_DEPENDENCY: BlockDependencyDef = {
  id: "struct.footing_load_path",
  collect(elements, id, out) {
    const el = elements[id];
    if (el?.kind !== "component" || !(el.category === "footing" || el.classId === "struct.footing_pad")) return false;
    out.add(el.id);
    for (const other of recordsOfKinds(elements, [...FRAME_KINDS])) out.add(other.id);
    // The pad assembly sheet also reads the footing's calc record and its base plate assembly.
    for (const other of recordsOfKinds(elements, [PAD_CALC_RECORD])) out.add(other.id);
    const anchor = (el as { values?: Readonly<Record<string, unknown>> }).values?.["struct.pad_design_anchor_assembly"];
    if (typeof anchor === "string" && elements[asElementId(anchor)]) out.add(asElementId(anchor));
    return true;
  },
};
