// SPDX-License-Identifier: Apache-2.0

import {
  evaluatePerformanceCurve,
  paramValue,
  performanceCurveIssues,
  type LookupPerformanceCurveND,
  type PartTypeDefinition,
  type PerformanceCurve,
} from "@permitzip/bim-kernel";
import { convert } from "@permitzip/bim-units";
import { BTUH_TO_W } from "./hvac-product-data";
import { known } from "./known";

/**
 * A manufacturer's expanded cooling performance table on a part type, by
 * compressor stage: total and sensible capacity at each published airflow,
 * entering wet bulb, entering dry bulb and outdoor temperature.
 *
 * The numbers are stored as the kernel's own `table_lookup_nd` curves on the
 * part type, in the published units, so a part keeps what the submittal says.
 * This module reads them, gives capacity at any condition inside the
 * published range, and fits them to an EnergyPlus `Coil:Cooling:DX`
 * (`CurveFit` speeds with `Table:Lookup` modifiers). Outside the published
 * range there is no answer: a table is never extrapolated.
 *
 * Gross and net: a published net capacity has the indoor fan's heat taken
 * out of both total and sensible (AHRI 210/240, 340/360). Net tables carry
 * the fan power the publisher deducted; gross = net + fan heat.
 *
 * Dehumidification modes: a unit with a reheat coil publishes more tables,
 * one per mode. Subcooling puts liquid refrigerant through the reheat coil,
 * hot gas reheat puts discharge gas through it. Their capacities are for the
 * evaporator and reheat coil together, so sensible can be zero or negative
 * (the unit heats the air while it dries it) and latent is total less
 * sensible, as in normal cooling.
 */

export type CoolingMode = "cooling" | "subcooling" | "hot_gas_reheat";
export type DehumidificationMode = Exclude<CoolingMode, "cooling">;
export const DEHUMIDIFICATION_MODES: readonly DehumidificationMode[] = ["subcooling", "hot_gas_reheat"];
export const COOLING_MODE_LABELS: Readonly<Record<CoolingMode, string>> = { cooling: "normal cooling", subcooling: "subcooling reheat", hot_gas_reheat: "hot gas reheat" };

type TableQuantity = "total_capacity" | "sensible_capacity" | "compressor_power" | "fan_power";
const QUANTITIES: readonly TableQuantity[] = ["total_capacity", "sensible_capacity", "compressor_power", "fan_power"];

/** Curve keys on `PartTypeDefinition.curves`, by stage (1 is the lowest) and mode. */
export const coolingCapacityCurveKey = (stage: number, quantity: TableQuantity, mode: CoolingMode = "cooling"): string => `${mode}_${quantity}_stage_${stage}`;
/** Type parameters written with the tables. */
export const coolingStageAirflowParam = (stage: number): string => `cooling_stage_${stage}_airflow_cfm`;
export const COOLING_TABLE_SOURCE_PARAM = "cooling_capacity_source";
/** The room humidity above which the unit's controls call for a dehumidification mode, %. */
export const DEHUMIDIFICATION_SETPOINT_PARAM = "dehumidification_setpoint_rh_pct";
export const MAX_COOLING_STAGES = 4;

/** The rating point every EnergyPlus DX curve is normalised at: 80 °F db / 67 °F wb entering, 95 °F outdoors. */
export const DX_RATING_POINT = { edbF: 80, ewbF: 67, odbF: 95 } as const;

export type CoolingCapacityBasis = "gross" | "net";

/** One published point. Capacities are Btu/h; `compressorKw` is compressor plus outdoor fan, without the indoor fan. */
export interface CoolingCapacityRow {
  readonly airflowCfm: number;
  readonly ewbF: number;
  readonly edbF: number;
  readonly odbF: number;
  readonly totalBtuh: number;
  readonly sensibleBtuh: number;
  readonly compressorKw?: number;
}

/** One mode's published points at a stage. Dehumidification modes run at the stage's own airflow. */
export interface CoolingModeTableSpec {
  readonly rows: readonly CoolingCapacityRow[];
  /** Net tables only: as on the stage, when this mode's table deducts a different fan power. */
  readonly indoorFanW?: number | Readonly<Record<number, number>>;
}

export interface CoolingCapacityStageSpec {
  /** The unit's supply airflow while this stage runs, cfm. */
  readonly airflowCfm: number;
  readonly rows: readonly CoolingCapacityRow[];
  /** Net tables only: the indoor fan power the published capacity already has deducted, W, at each published airflow (or one value for all). */
  readonly indoorFanW?: number | Readonly<Record<number, number>>;
  /** Published capacity with the reheat coil fed by subcooled liquid, evaporator and reheat coil together. Omit when the unit has no such mode at this stage. */
  readonly subcooling?: CoolingModeTableSpec;
  /** Published capacity with the reheat coil fed by hot gas, evaporator and reheat coil together. Omit when the unit has no such mode at this stage. */
  readonly hotGasReheat?: CoolingModeTableSpec;
}

export interface CoolingCapacityTableSpec {
  readonly basis: CoolingCapacityBasis;
  /** Where the numbers come from: the submittal, table and date. */
  readonly source: string;
  /** Lowest stage first. */
  readonly stages: readonly CoolingCapacityStageSpec[];
}

export interface CoolingConditions {
  readonly airflowCfm: number;
  readonly ewbF: number;
  readonly edbF: number;
  readonly odbF: number;
}

/** One mode of one stage: what `coolingCapacityAt` and `fitCoolingStage` read. */
export interface CoolingModeTable {
  readonly stage: number;
  readonly mode: CoolingMode;
  readonly airflowCfm: number;
  readonly basis: CoolingCapacityBasis;
  readonly total: LookupPerformanceCurveND;
  readonly sensible: LookupPerformanceCurveND;
  readonly power?: LookupPerformanceCurveND;
  /** Fan power deducted from a net table, W, by airflow. */
  readonly fan?: PerformanceCurve;
}

/** A stage in normal cooling, with the dehumidification modes published for it. */
export interface CoolingCapacityStage extends CoolingModeTable {
  readonly modes: Readonly<Partial<Record<DehumidificationMode, CoolingModeTable>>>;
}

export interface CoolingCapacityTables {
  readonly source: string;
  readonly stages: readonly CoolingCapacityStage[];
}

/** Gross capacity at one condition, or why the table does not give it. */
export type CoolingCapacityReading =
  | {
      readonly ok: true;
      readonly grossTotalBtuh: number;
      readonly grossSensibleBtuh: number;
      readonly grossLatentBtuh: number;
      readonly compressorKw: number | null;
    }
  | { readonly ok: false; readonly reason: string };

const AXES = [
  { key: "airflowCfm", variable: "airflow", unit: "cfm", label: "airflow", suffix: " cfm" },
  { key: "ewbF", variable: "entering_wet_bulb", unit: "degF", label: "entering wet bulb", suffix: " °F" },
  { key: "edbF", variable: "entering_dry_bulb", unit: "degF", label: "entering dry bulb", suffix: " °F" },
  { key: "odbF", variable: "outdoor_dry_bulb", unit: "degF", label: "outdoor temperature", suffix: " °F" },
] as const;

const ascending = (values: Iterable<number>): number[] => [...new Set(values)].sort((a, b) => a - b);
const pos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const n1 = (v: number): string => (Math.round(v * 10) / 10).toLocaleString("en-US");

/** Curves and airflow parameters for a part type, or every reason the rows can't be a table. Never fills a missing cell. */
export function buildCoolingCapacityTables(
  spec: CoolingCapacityTableSpec,
): { readonly curves: Readonly<Record<string, PerformanceCurve>>; readonly stageAirflowCfm: readonly number[]; readonly issues: readonly string[] } {
  const issues: string[] = [];
  const curves: Record<string, PerformanceCurve> = {};
  if (spec.basis !== "gross" && spec.basis !== "net") issues.push('basis is "gross" or "net": say which capacity the table publishes.');
  if (typeof spec.source !== "string" || !spec.source.trim()) issues.push("source is required: the submittal, table and date the numbers come from.");
  if (spec.stages.length < 1 || spec.stages.length > MAX_COOLING_STAGES) issues.push(`give 1 to ${MAX_COOLING_STAGES} stages, lowest first (got ${spec.stages.length}).`);
  spec.stages.forEach((st, i) => {
    const stage = i + 1;
    const say = (m: string): void => void issues.push(`stage ${stage}: ${m}`);
    if (!pos(st.airflowCfm)) say("airflowCfm is the supply airflow while this stage runs, a positive number of cfm.");
    const below = spec.stages[i - 1];
    if (below && st.airflowCfm < below.airflowCfm) say("runs at less airflow than the stage below it; list stages lowest first.");
    addTable(stage, "cooling", st);
    for (const [mode, own] of [["subcooling", st.subcooling], ["hot_gas_reheat", st.hotGasReheat]] as const) {
      if (!own) continue;
      const indoorFanW = own.indoorFanW ?? st.indoorFanW;
      addTable(stage, mode, { rows: own.rows, ...(indoorFanW !== undefined ? { indoorFanW } : {}) });
    }
  });

  function addTable(stage: number, mode: CoolingMode, st: CoolingModeTableSpec): void {
    const say = (m: string): void => void issues.push(`stage ${stage}${mode === "cooling" ? "" : `, ${COOLING_MODE_LABELS[mode]}`}: ${m}`);
    if (st.rows.length === 0) return say("has no rows.");
    const before = issues.length;
    const key = (q: TableQuantity): string => coolingCapacityCurveKey(stage, q, mode);
    st.rows.forEach((r, k) => {
      if (![r.airflowCfm, r.totalBtuh].every(pos) || ![r.sensibleBtuh, r.ewbF, r.edbF, r.odbF].every((v) => typeof v === "number" && Number.isFinite(v)) || (mode === "cooling" && !pos(r.sensibleBtuh))) {
        say(`row ${k + 1} needs positive airflow and capacities and finite temperatures${mode === "cooling" ? "" : " (sensible may be zero or negative in this mode)"}.`);
      } else {
        if (r.sensibleBtuh > r.totalBtuh) say(`row ${k + 1}: sensible capacity (${n1(r.sensibleBtuh)}) is more than total (${n1(r.totalBtuh)}).`);
        if (r.ewbF > r.edbF) say(`row ${k + 1}: entering wet bulb (${r.ewbF} °F) is above dry bulb (${r.edbF} °F).`);
      }
      if (r.compressorKw !== undefined && !pos(r.compressorKw)) say(`row ${k + 1}: compressorKw is a positive number.`);
    });
    const withPower = st.rows.filter((r) => r.compressorKw !== undefined).length;
    if (withPower > 0 && withPower < st.rows.length) say(`compressorKw is on ${withPower} of ${st.rows.length} rows; give it on every row or none.`);
    if (issues.length > before) return;

    const listed = (a: (typeof AXES)[number]): number[] => ascending(st.rows.map((r) => r[a.key]));
    const [flows, wetBulbs, dryBulbs, outdoors] = [listed(AXES[0]), listed(AXES[1]), listed(AXES[2]), listed(AXES[3])];
    const axes = AXES.map((a) => ({ variable: a.variable, unit: a.unit, values: listed(a), interpolation: "linear" as const, extrapolation: "clamp" as const }));
    const cell = (c: CoolingConditions): string => `${c.airflowCfm}|${c.ewbF}|${c.edbF}|${c.odbF}`;
    const byCell = new Map<string, CoolingCapacityRow>();
    for (const r of st.rows) {
      if (byCell.has(cell(r))) say(`two rows at ${r.airflowCfm} cfm, ${r.ewbF} °F wb, ${r.edbF} °F db, ${r.odbF} °F outdoors.`);
      byCell.set(cell(r), r);
    }
    const ordered: CoolingCapacityRow[] = [];
    const missing: string[] = [];
    // A sparse import can describe far more combinations than it supplies.
    // Count the absent cells directly and visit only enough to show three examples.
    const cells = flows.length * wetBulbs.length * dryBulbs.length * outdoors.length;
    const absent = cells - byCell.size;
    grid: for (const airflowCfm of flows) for (const ewbF of wetBulbs) for (const edbF of dryBulbs) for (const odbF of outdoors) {
      const r = byCell.get(cell({ airflowCfm, ewbF, edbF, odbF }));
      if (r) ordered.push(r);
      else missing.push(`${airflowCfm} cfm, ${ewbF} °F wb, ${edbF} °F db, ${odbF} °F outdoors`);
      if (missing.length === 3) break grid;
    }
    if (absent > 0) say(`the table is missing ${absent} of ${cells} combinations (${missing.join("; ")}${absent > 3 ? "; …" : ""}). Give every combination of the airflows and temperatures listed; a missing cell is not filled in.`);

    if (spec.basis === "net") {
      const fanAt = (cfm: number): number | undefined => (typeof st.indoorFanW === "number" ? st.indoorFanW : st.indoorFanW?.[cfm]);
      const bad = flows.filter((f) => !pos(fanAt(f)));
      if (bad.length > 0) say(`a net table needs indoorFanW, the fan power the published capacity has deducted (missing at ${bad.join(", ")} cfm).`);
      else {
        curves[key("fan_power")] = {
          kind: "table_lookup", independentVar: "airflow", independentUnit: "cfm", dependentVar: "deducted_indoor_fan_power", dependentUnit: "W", interpolation: "linear", extrapolation: "clamp",
          points: flows.map((x) => ({ x, y: known(fanAt(x), "the fan power") })),
        };
      }
    } else if (st.indoorFanW !== undefined) say("indoorFanW belongs to a net table; a gross table has no fan heat deducted.");
    if (issues.length > before) return;

    const nd = (dependentVar: string, dependentUnit: string, pick: (r: CoolingCapacityRow) => number): PerformanceCurve => ({ kind: "table_lookup_nd", axes, dependentVar, dependentUnit, values: ordered.map(pick) });
    curves[key("total_capacity")] = nd(`${spec.basis}_total_cooling_capacity`, "Btu/h", (r) => r.totalBtuh);
    curves[key("sensible_capacity")] = nd(`${spec.basis}_sensible_cooling_capacity`, "Btu/h", (r) => r.sensibleBtuh);
    if (withPower > 0) curves[key("compressor_power")] = nd("compressor_and_outdoor_fan_power", "kW", (r) => known(r.compressorKw, "compressor power"));
  }
  return { curves, stageAirflowCfm: spec.stages.map((s) => s.airflowCfm), issues };
}

/** The tables on a part type: null when it has none, `issues` when what is there can't be used. */
export function readCoolingCapacityTables(input: {
  readonly def: Pick<PartTypeDefinition, "curves" | "typeParams" | "typeValues" | "instanceParams">;
  readonly values?: Readonly<Record<string, unknown>>;
}): { readonly tables: CoolingCapacityTables | null; readonly issues: readonly string[] } {
  const curves = input.def.curves ?? {};
  const has = (s: number, mode: CoolingMode): boolean => QUANTITIES.some((q) => curves[coolingCapacityCurveKey(s, q, mode)] !== undefined);
  const stagesWithData = Array.from({ length: MAX_COOLING_STAGES }, (_, i) => i + 1).filter((s) => has(s, "cooling") || DEHUMIDIFICATION_MODES.some((m) => has(s, m)));
  const read = (name: string): unknown => paramValue(input.def as PartTypeDefinition, (input.values ?? {}) as never, name);
  if (stagesWithData.length === 0) {
    const declared = read(COOLING_TABLE_SOURCE_PARAM) !== undefined || read(coolingStageAirflowParam(1)) !== undefined;
    return { tables: null, issues: declared ? ["Cooling capacity curves are missing from the part type. Restore the published table."] : [] };
  }
  const issues: string[] = [];
  const stages: CoolingCapacityStage[] = [];
  const readMode = (stage: number, mode: CoolingMode, airflowCfm: number): CoolingModeTable | undefined => {
    const say = (m: string): undefined => void issues.push(`cooling stage ${stage}${mode === "cooling" ? "" : `, ${COOLING_MODE_LABELS[mode]}`}: ${m}`);
    const table = (q: "total_capacity" | "sensible_capacity" | "compressor_power", required: boolean): LookupPerformanceCurveND | undefined => {
      const key = coolingCapacityCurveKey(stage, q, mode);
      const c = curves[key];
      if (c === undefined) {
        if (required) issues.push(`${key} is missing.`);
        return undefined;
      }
      if (typeof c === "string" || c.kind !== "table_lookup_nd" || c.axes.length !== 4 || AXES.some((a, k) => c.axes[k]?.variable !== a.variable || c.axes[k]?.unit !== a.unit)) {
        issues.push(`${key} must be a table over airflow (cfm), entering wet bulb, entering dry bulb and outdoor dry bulb (degF).`);
        return undefined;
      }
      const wrong = performanceCurveIssues(c);
      const signed = q === "sensible_capacity" && mode !== "cooling";
      if (wrong.length > 0 || (!signed && c.values.some((v) => !(v > 0)))) {
        issues.push(`${key}: ${wrong[0] ?? "every value must be positive."}`);
        return undefined;
      }
      if (c.dependentUnit !== (q === "compressor_power" ? "kW" : "Btu/h")) {
        issues.push(`${key} must be in ${q === "compressor_power" ? "kW" : "Btu/h"}.`);
        return undefined;
      }
      return c;
    };
    const total = table("total_capacity", true);
    const sensible = table("sensible_capacity", true);
    const power = table("compressor_power", false);
    if (!total || !sensible) return undefined;
    const grid = JSON.stringify(total.axes.map((a) => a.values));
    if ([sensible, power].some((c) => c && JSON.stringify(c.axes.map((a) => a.values)) !== grid)) return say("total, sensible and power tables must share one grid.");
    if (sensible.values.some((v, k) => v > (total.values[k] ?? 0))) return say("sensible capacity is more than total somewhere in the table.");
    const basis = total.dependentVar === "gross_total_cooling_capacity" ? "gross" : total.dependentVar === "net_total_cooling_capacity" ? "net" : null;
    if (!basis || sensible.dependentVar !== `${basis}_sensible_cooling_capacity`) return say("the tables must both say gross or both say net.");
    const fan = curves[coolingCapacityCurveKey(stage, "fan_power", mode)];
    const data = { stage, mode, airflowCfm, basis, total, sensible, ...(power ? { power } : {}) } as const;
    if (basis === "gross") return fan === undefined ? data : say("a gross table cannot deduct fan power.");
    if (!fan || typeof fan === "string" || fan.kind !== "table_lookup") return say(`a net table needs the fan power it has deducted (${coolingCapacityCurveKey(stage, "fan_power", mode)}).`);
    const flows = known(total.axes[0], "the published airflow axis").values;
    if (fan.independentVar !== "airflow" || fan.independentUnit !== "cfm" || fan.dependentVar !== "deducted_indoor_fan_power" ||
        fan.dependentUnit !== "W" || performanceCurveIssues(fan).length || fan.points.length !== flows.length ||
        fan.points.some((point, i) => point.x !== flows[i] || !pos(point.y))) {
      return say("the deducted fan power must give positive W at every published airflow in cfm.");
    }
    return { ...data, fan };
  };
  stagesWithData.forEach((stage, i) => {
    if (stage !== i + 1) return void issues.push(`cooling stage ${i + 1} has no table but stage ${stage} does.`);
    const airflowCfm = read(coolingStageAirflowParam(stage));
    if (!pos(airflowCfm)) return void issues.push(`${coolingStageAirflowParam(stage)} is missing: the supply airflow while stage ${stage} runs.`);
    const cooling = readMode(stage, "cooling", airflowCfm);
    const modes = Object.fromEntries(DEHUMIDIFICATION_MODES.filter((m) => has(stage, m)).flatMap((m) => {
      const t = readMode(stage, m, airflowCfm);
      return t ? [[m, t] as const] : [];
    }));
    if (cooling) stages.push({ ...cooling, modes });
  });
  if (issues.length > 0) return { tables: null, issues };
  const source = read(COOLING_TABLE_SOURCE_PARAM);
  if (typeof source !== "string" || !source.trim()) return { tables: null, issues: ["Cooling capacity source is missing. Give the submittal, table and date."] };
  return { tables: { source: source.trim(), stages }, issues };
}

/** The lowest and highest published value on one axis. */
function published(table: CoolingModeTable, axis: number): { readonly lo: number; readonly hi: number } {
  const values = known(table.total.axes[axis], "a table axis").values;
  return { lo: Math.min(...values), hi: Math.max(...values) };
}

/** The highest cooling stage: the unit's full capacity. */
export function topCoolingStage(tables: CoolingCapacityTables): CoolingCapacityStage {
  return known(tables.stages[tables.stages.length - 1], "a cooling stage");
}

/** Gross total and sensible capacity at one condition, interpolated between published points; refused outside them. */
export function coolingCapacityAt(stage: CoolingModeTable, at: CoolingConditions): CoolingCapacityReading {
  const outside: string[] = [];
  AXES.forEach((a, k) => {
    const v = at[a.key];
    const { lo, hi } = published(stage, k);
    // Allow the last digit of a converted temperature or airflow.
    const slack = 1e-6 * Math.max(1, Math.abs(hi));
    if (!Number.isFinite(v) || v < lo - slack || v > hi + slack) outside.push(`${a.label} ${n1(v)}${a.suffix} is outside the published ${lo === hi ? n1(lo) : `${n1(lo)} to ${n1(hi)}`}${a.suffix}`);
  });
  if (outside.length > 0) return { ok: false, reason: `stage ${stage.stage}${stage.mode === "cooling" ? "" : ` ${COOLING_MODE_LABELS[stage.mode]}`}: ${outside.join("; ")}` };
  const coords = AXES.map((a) => at[a.key]);
  const total = known(evaluatePerformanceCurve(stage.total, coords), "total capacity");
  const sensible = known(evaluatePerformanceCurve(stage.sensible, coords), "sensible capacity");
  const fanBtuh = stage.fan ? known(evaluatePerformanceCurve(stage.fan, at.airflowCfm), "the deducted fan power") / BTUH_TO_W : 0;
  const power = stage.power ? evaluatePerformanceCurve(stage.power, coords) : null;
  return { ok: true, grossTotalBtuh: total + fanBtuh, grossSensibleBtuh: sensible + fanBtuh, grossLatentBtuh: total - sensible, compressorKw: power };
}

/**
 * How far the EnergyPlus coil is from the published table, over every
 * published point: percent of the published value. In a dehumidification mode
 * the sensible error is a percent of the published total, because the
 * published sensible passes through zero.
 */
export interface CoilFitResidual {
  readonly points: number;
  readonly totalMaxPct: number;
  readonly totalMeanPct: number;
  readonly sensibleMaxPct: number;
  readonly sensibleMeanPct: number;
  /** The published point where the sensible (or total) error is largest. */
  readonly worstAt: CoolingConditions;
}

export interface CoilFitStage {
  readonly stage: number;
  readonly mode: CoolingMode;
  readonly airflowCfm: number;
  /** Where the curves are 1: the DX rating point, or the nearest published condition to it when the table does not reach it. */
  readonly referenceAt: { readonly edbF: number; readonly ewbF: number; readonly odbF: number };
  /** Published points whose sensible is below zero. EnergyPlus holds this coil's sensible heat ratio at zero or more, so it leaves out that much heating. */
  readonly pointsBelowZeroSensible: number;
  /** Gross capacity at the reference condition and the stage's airflow. */
  readonly referenceGrossTotalBtuh: number;
  readonly referenceSensibleHeatRatio: number;
  /** Sensible heat ratio EnergyPlus is given as rated, with `curves.shrOfTemperature` and `shrOfFlow` as multipliers on it. */
  readonly ratedSensibleHeatRatio: number;
  /** Gross COP at the reference point from the table's own power, or null when the table has none. */
  readonly referenceCop: number | null;
  readonly residual: CoilFitResidual;
  readonly curves: {
    readonly capacityOfTemperature: PerformanceCurve;
    readonly capacityOfFlow: PerformanceCurve;
    readonly shrOfTemperature: PerformanceCurve;
    readonly shrOfFlow: PerformanceCurve;
    readonly eirOfTemperature?: PerformanceCurve;
    readonly eirOfFlow?: PerformanceCurve;
  };
}

const toC = (f: number): number => convert(f, "degF", "degC");

/**
 * EnergyPlus multiplies four separate modifiers: capacity by (entering wet
 * bulb, outdoor), capacity by flow, SHR by (entering wet bulb, entering dry
 * bulb) and SHR by flow. Each is read straight off the table through the
 * rating point, so the coil is exact along those lines; the residual says how
 * far it drifts everywhere else.
 */
export function fitCoolingStage(stage: CoolingModeTable): CoilFitStage | string {
  // The curves hold their edge value outside the table, so one normalised at the nearest published condition is still 1 at the rating point.
  const nearest = (axis: number, v: number): number => {
    const { lo, hi } = published(stage, axis);
    return Math.min(hi, Math.max(lo, v));
  };
  const ewbF = nearest(1, DX_RATING_POINT.ewbF);
  const edbF = nearest(2, DX_RATING_POINT.edbF);
  const odbF = nearest(3, DX_RATING_POINT.odbF);
  const cfm = stage.airflowCfm;
  const at = (c: Partial<CoolingConditions>): CoolingCapacityReading => coolingCapacityAt(stage, { airflowCfm: cfm, edbF, ewbF, odbF, ...c });
  const ref = at({});
  if (!ref.ok) return `the table does not cover the airflow the stage runs at: ${ref.reason}`;
  const [flows, wbs, dbs, ods] = stage.total.axes.map((a) => a.values) as [number[], number[], number[], number[]];
  const got = (c: Partial<CoolingConditions>): Extract<CoolingCapacityReading, { ok: true }> => {
    const r = at(c);
    if (!r.ok) throw new Error(r.reason);
    return r;
  };
  const refShr = ref.grossSensibleBtuh / ref.grossTotalBtuh;
  // EnergyPlus takes a rated sensible heat ratio of 0.1 or more. Below it (hot gas reheat) the temperature curve carries the ratio itself; the stage always runs at its own airflow, so that loses nothing in a run.
  const ratio = refShr >= 0.1;
  const ratedShr = ratio ? refShr : 1;
  const shr = (c: Partial<CoolingConditions>): number => {
    const r = got(c);
    return r.grossSensibleBtuh / r.grossTotalBtuh;
  };
  const table2 = (x: number[], y: number[], names: readonly [string, string], dependentVar: string, f: (x: number, y: number) => number): PerformanceCurve => ({
    kind: "table_lookup_nd",
    axes: [
      { variable: names[0], unit: "degC", values: x.map(toC), interpolation: "linear", extrapolation: "clamp" },
      { variable: names[1], unit: "degC", values: y.map(toC), interpolation: "linear", extrapolation: "clamp" },
    ],
    dependentVar,
    values: x.flatMap((a) => y.map((b) => f(a, b))),
  });
  const table1 = (dependentVar: string, f: (cfm: number) => number): PerformanceCurve => ({
    kind: "table_lookup", independentVar: "flow_fraction", dependentVar, interpolation: "linear", extrapolation: "clamp",
    // The stage's own airflow is a point, so the modifier is exactly 1 there.
    points: ascending([...flows, cfm]).map((v) => ({ x: v / cfm, y: f(v) })),
  });
  const capT = table2(wbs, ods, ["entering_wet_bulb", "outdoor_dry_bulb"], "capacity_ratio", (w, o) => got({ ewbF: w, odbF: o }).grossTotalBtuh / ref.grossTotalBtuh);
  const capF = table1("capacity_ratio", (v) => got({ airflowCfm: v }).grossTotalBtuh / ref.grossTotalBtuh);
  const shrT = table2(wbs, dbs, ["entering_wet_bulb", "entering_dry_bulb"], "shr_ratio", (w, d) => Math.max(0, shr({ ewbF: w, edbF: d })) / ratedShr);
  const shrF = table1("shr_ratio", (v) => ratio ? Math.max(0, shr({ airflowCfm: v })) / refShr : 1);
  const eir = (c: Partial<CoolingConditions>): number => {
    const r = got(c);
    return (known(r.compressorKw, "compressor power") * 1000) / (r.grossTotalBtuh * BTUH_TO_W);
  };
  const refCop = ref.compressorKw !== null ? 1 / eir({}) : null;

  const curve = (c: PerformanceCurve, x: number | readonly number[]): number => known(evaluatePerformanceCurve(c, x), "a fitted curve value");
  let n = 0;
  let below = 0;
  let tMax = 0;
  let tSum = 0;
  let sMax = 0;
  let sSum = 0;
  let worst = -1;
  let worstAt: CoolingConditions = { airflowCfm: cfm, edbF, ewbF, odbF };
  for (const f of flows) for (const w of wbs) for (const d of dbs) for (const o of ods) {
    const c = { airflowCfm: f, ewbF: w, edbF: d, odbF: o };
    // Published points are the grid itself, in its row-major order: read them, don't interpolate.
    const fan = stage.fan ? known(evaluatePerformanceCurve(stage.fan, f), "the deducted fan power") / BTUH_TO_W : 0;
    const pub = { grossTotalBtuh: known(stage.total.values[n], "a published total") + fan, grossSensibleBtuh: known(stage.sensible.values[n], "a published sensible") + fan };
    const total = ref.grossTotalBtuh * curve(capT, [toC(w), toC(o)]) * curve(capF, f / cfm);
    const sensible = total * Math.min(1, ratedShr * curve(shrT, [toC(w), toC(d)]) * curve(shrF, f / cfm));
    const te = (Math.abs(total - pub.grossTotalBtuh) / pub.grossTotalBtuh) * 100;
    const se = (Math.abs(sensible - pub.grossSensibleBtuh) / (stage.mode === "cooling" ? pub.grossSensibleBtuh : pub.grossTotalBtuh)) * 100;
    if (pub.grossSensibleBtuh < 0) below += 1;
    n += 1;
    tSum += te;
    sSum += se;
    tMax = Math.max(tMax, te);
    sMax = Math.max(sMax, se);
    if (Math.max(te, se) > worst) {
      worst = Math.max(te, se);
      worstAt = c;
    }
  }
  const r2 = (v: number): number => Math.round(v * 100) / 100;
  return {
    stage: stage.stage,
    mode: stage.mode,
    referenceAt: { edbF, ewbF, odbF },
    pointsBelowZeroSensible: below,
    airflowCfm: cfm,
    referenceGrossTotalBtuh: ref.grossTotalBtuh,
    referenceSensibleHeatRatio: refShr,
    ratedSensibleHeatRatio: ratedShr,
    referenceCop: refCop,
    residual: { points: n, totalMaxPct: r2(tMax), totalMeanPct: r2(tSum / n), sensibleMaxPct: r2(sMax), sensibleMeanPct: r2(sSum / n), worstAt },
    curves: {
      capacityOfTemperature: capT,
      capacityOfFlow: capF,
      shrOfTemperature: shrT,
      shrOfFlow: shrF,
      ...(refCop !== null
        ? {
            eirOfTemperature: table2(wbs, ods, ["entering_wet_bulb", "outdoor_dry_bulb"], "eir_ratio", (w, o) => eir({ ewbF: w, odbF: o }) * refCop),
            eirOfFlow: table1("eir_ratio", (v) => eir({ airflowCfm: v }) * refCop),
          }
        : {}),
    },
  };
}
