import type { BlockDependencyDef } from "@permitzip/bim-pack/runtime";
import type { CalcSheetCitation, CalcSheetInput, CalcSheetSpec, CalcSheetTemplateRow } from "@permitzip/bim-kernel/calc-sheets";
import { elementValueSource, recordsOfKinds, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { to } from "@permitzip/bim-units";
import { barSizeSchema, fmt, passes, round, type BarSize } from "./aci-concrete";
import { footingThicknessMm } from "./bodies";
import { readFootingOutline } from "./footing-outline";
import { frameOf } from "./frame";
import { structuralLoadPath, type LoadPathResult } from "./load-path";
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
function footingFromModel(model: ModelState, footingId: string): { readonly label: string; readonly widthXFt: number; readonly widthYFt: number; readonly thicknessIn: number; readonly thicknessBasis: string; readonly column: { readonly label: string; readonly xIn: number; readonly yIn: number; readonly steel: boolean }; readonly deadKip: number; readonly liveKip: number } | { readonly refused: string } {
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
    column: { label: (typeof column.values?.["mark"] === "string" ? column.values["mark"] : null) ?? column.id, xIn: round(column.size.x / 25.4, 2), yIn: round(column.size.y / 25.4, 2), steel: column.material === "steel" },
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
  const assumePlate = o?.base_plate_x_in === undefined && o?.base_plate_y_in === undefined;
  const plateX = assumePlate ? found.column.xIn + 4 : num(o, "base_plate_x_in");
  const plateY = assumePlate ? found.column.yIn + 4 : num(o, "base_plate_y_in");
  if (found.column.steel && (plateX === undefined || plateY === undefined)) return { refused: "Give positive base_plate_x_in and base_plate_y_in together." };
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
  const worst = r.checks.reduce((a, b) => (b.utilisation > a.utilisation ? b : a));
  const typed = (key: string, label: string, unit: string, value: number, basis: string): CalcSheetInput => ({ key, label, unit, bind: { from: "typed", value }, basis });
  const inputs: CalcSheetInput[] = [
    typed("width_x", "Footing size, x", "ft", i.width_x_ft, `${found.label} plan size (model)`),
    typed("width_y", "Footing size, y", "ft", i.width_y_ft, `${found.label} plan size (model)`),
    typed("thickness", "Footing thickness", "in", i.thickness_in, found.thicknessBasis),
    typed("column", "Column size", "in", Math.max(i.column_x_in, i.column_y_in), `${found.column.label} (model)${found.column.steel && plateX !== undefined && plateY !== undefined ? `, steel on a ${fmt(plateX, 0)} x ${fmt(plateY, 0)} in. base plate${assumePlate ? " (assumed: column + 4 in.)" : ""}` : ""}`),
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
    { section: "Not checked", note: "eccentric load, uplift, top mat, dowels (16.3), hooks, seismic detailing. A licensed engineer must review this check." },
  ];
  return {
    template: SPREAD_FOOTING_SHEET_ID,
    title: `Spread footing ${found.label}`,
    inputs,
    lookups: [],
    steps: [],
    checks: [],
    citations,
    sections: [
      {
        title: "ACI 318-19 checks",
        headers: ["Check", "Demand vs capacity", "D/C", "", "Clause"],
        // Sheet fonts carry no φ: spell it out on paper.
        rows: r.checks.map((c) => [c.label, c.words.replace(/φ/g, "phi "), fmt(c.utilisation, 2), passes(c) ? "OK" : "NG", clauseOf(c)]),
      },
    ],
    result: { key: "max_utilisation", label: r.passes ? "Largest D/C (all checks pass)" : "Largest D/C (a check FAILS)" },
  };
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
    return true;
  },
};
