// SPDX-License-Identifier: Apache-2.0

import { COOLING_MODE_LABELS, DEHUMIDIFICATION_MODES, coolingCapacityAt, topCoolingStage, type CoolingCapacityTables, type CoolingMode, type CoolingModeTable } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { mixAir, psychrometricState, type PsychrometricState } from "./engine";

/**
 * Checks a packaged cooling unit against a room's design load at the
 * conditions the unit will really see, using its published capacity table.
 *
 * Air path: room → return plenum pickup → mixed with outdoor air → fan heat
 * (before or after the coil) → cooling coil → room. The coil load is solved
 * from those states, not from a rule of thumb, and compared with the table's
 * gross total and sensible capacity at the coil's entering dry bulb and wet
 * bulb, the outdoor temperature and the unit's airflow. A condition outside
 * the published table is reported as not verified: it never passes.
 *
 * A unit with a reheat coil also has published subcooling and hot gas reheat
 * tables. When normal cooling would leave the room above the humidity
 * setpoint, the check solves how much of the hour each mode runs to hold the
 * thermostat and the humidistat together. When there is not enough hour for
 * both it reports where the humidity settles with the thermostat first, and
 * how far the room temperature drifts with the humidistat first.
 *
 * Moist-air relations: ASHRAE Handbook—Fundamentals Ch. 1. The heat split
 * uses W_min as the corner, so sensible plus latent is exactly total.
 *
 * Airflows are standard-density: dry air at 20 °C and the site pressure, the
 * same basis EnergyPlus uses, so the two can be compared.
 *
 * Needs licensed review: a licensed mechanical engineer has not reviewed this
 * method for a project.
 */

const CP_DA = 1006;
const CP_WV = 1860;
const H_G0 = 2_501_000;
const R_DA = 287.042;
const BTUH_W = convert(1, "Btu/h", "W");
const CFM_M3S = convert(1, "cfm", "m3/s");
const toF = (c: number): number => convert(c, "degC", "degF");

export interface UnitSelectionCooling {
  readonly outdoorDryBulbC: number;
  readonly outdoorWetBulbC: number;
  readonly roomDryBulbC: number;
  /** Fraction, 0 to 1. */
  readonly roomRelativeHumidity: number;
  readonly outdoorAirCfm: number;
  /** The room's own loads: no outdoor air, no plenum heat, no fan heat. */
  readonly roomSensibleBtuh: number;
  readonly roomLatentBtuh: number;
  /** Heat the return air picks up in a ceiling plenum (lights, roof), Btu/h. */
  readonly plenumSensibleBtuh?: number;
  /** Indoor fan power into the airstream at full airflow, W. */
  readonly fanW: number;
  /** Project duty at other stages. Independent of the fan deducted in a net capacity rating. */
  readonly stageFanWatts?: readonly { readonly stage: number; readonly watts: number }[];
  readonly fanPosition: "blow_through" | "draw_through";
  /** Highest room humidity the design accepts, fraction. Without it the humidity the unit settles at is reported but not judged. */
  readonly maxRoomRelativeHumidity?: number;
  /** Room humidity that calls for subcooling or hot gas reheat, fraction. Default: the highest accepted humidity, else the design humidity. */
  readonly humiditySetpoint?: number;
  /** Change in the room's own sensible load per °F it warms, Btu/h·°F: envelope and infiltration. It only sizes the temperature drift; 0 holds the load constant. */
  readonly roomUaBtuhPerF?: number;
}

export interface UnitSelectionHeating {
  readonly outdoorDryBulbC: number;
  readonly roomDryBulbC: number;
  /** The room's heat loss, without outdoor air, Btu/h. */
  readonly roomLossBtuh: number;
  /** Output of the heating coil at this outdoor temperature, Btu/h. */
  readonly capacityBtuh: number;
  readonly outdoorAirCfm: number;
  readonly airflowCfm: number;
}

export interface UnitSelectionInput {
  readonly tables: CoolingCapacityTables;
  readonly barometricPressurePa: number;
  /** Published pressure range of this exact capacity table. Supply already corrected capacities where required. */
  readonly tablePressure?: { readonly minPa: number; readonly maxPa: number; readonly source: string };
  readonly cooling: UnitSelectionCooling;
  readonly heating?: UnitSelectionHeating;
}

export type SelectionStatus = "pass" | "fail" | "not_verified";

export interface SelectionCheck {
  readonly id: "cooling_total" | "cooling_sensible" | "cooling_latent" | "heating";
  readonly label: string;
  readonly status: SelectionStatus;
  readonly requiredBtuh: number;
  /** Null: the published table does not give it (see `note`). */
  readonly availableBtuh: number | null;
  /** Available minus required. Negative is the shortfall. */
  readonly marginBtuh: number | null;
  readonly marginPct: number | null;
  readonly note?: string;
}

export interface SelectionState {
  readonly point: "outdoor" | "room" | "return" | "mixed" | "coil_entering" | "coil_leaving" | "supply";
  readonly label: string;
  readonly airflowCfm: number;
  readonly dryBulbF: number;
  readonly wetBulbF: number;
  readonly relativeHumidityPct: number;
  readonly humidityRatio: number;
  readonly enthalpyKJPerKg: number;
}

export interface SelectionStage {
  readonly stage: number;
  readonly airflowCfm: number;
  /** What the coil must take out at this airflow. Null when no supply air could carry the load (see `reason`). */
  readonly requiredTotalBtuh: number | null;
  readonly requiredSensibleBtuh: number | null;
  readonly requiredLatentBtuh: number | null;
  readonly availableTotalBtuh: number | null;
  readonly availableSensibleBtuh: number | null;
  readonly availableLatentBtuh: number | null;
  readonly reason?: string;
}

/** One published mode at the top stage, running alone with the room at the humidity setpoint. */
export interface SelectionMode {
  readonly mode: CoolingMode;
  readonly label: string;
  readonly totalBtuh: number | null;
  /** Negative: the mode heats the air. */
  readonly sensibleBtuh: number | null;
  readonly latentBtuh: number | null;
  readonly leaving: SelectionState | null;
  /** Share of the hour the mode runs to hold the room. Null when it can't be solved. */
  readonly runShare: number | null;
  readonly reason?: string;
}

export interface SelectionDehumidification {
  readonly setpointPct: number;
  /** True when normal cooling alone would leave the room above the setpoint, or can't be shown to hold it. */
  readonly called: boolean;
  readonly modes: readonly SelectionMode[];
  /** The top stage's modes hold both the thermostat and the setpoint within the hour. */
  readonly holdsBoth: boolean;
  /** Where the room temperature ends up if the unit holds the humidity setpoint first. Null when that is outside the published table. */
  readonly roomDrift: { readonly dryBulbF: number; readonly driftF: number } | null;
  readonly note: string;
}

export interface UnitSelectionResult {
  readonly verdict: SelectionStatus;
  /** One line a person can act on. */
  readonly summary: string;
  readonly checks: readonly SelectionCheck[];
  /** States at the design room condition; coil leaving and supply are what the room needs. */
  readonly states: readonly SelectionState[];
  /** The top stage running flat out at the design entering condition. Null outside the table. */
  readonly fullLoadLeaving: SelectionState | null;
  readonly stages: readonly SelectionStage[];
  /** Share of the hour the top stage runs to hold the thermostat, and the humidity the room settles at. */
  readonly balance: { readonly runtimeFraction: number | null; readonly roomRelativeHumidityPct: number | null; readonly note: string };
  /** Null when the unit publishes no subcooling or hot gas reheat capacity at its top stage. */
  readonly dehumidification: SelectionDehumidification | null;
  readonly heating: { readonly mixedDryBulbF: number; readonly riseF: number; readonly leavingDryBulbF: number; readonly requiredLeavingDryBulbF: number } | null;
  readonly issues: readonly string[];
}

interface Pass {
  readonly massKgS: number;
  readonly room: PsychrometricState;
  readonly outdoor: PsychrometricState;
  readonly ret: PsychrometricState;
  readonly mixed: PsychrometricState;
  readonly entering: PsychrometricState;
  readonly leavingNeeded: PsychrometricState;
  readonly supplyNeeded: PsychrometricState;
  /** Btu/h. */
  readonly needSensible: number;
  readonly needLatent: number;
  readonly supplyDryerThanPossible: boolean;
}

const cp = (w: number): number => CP_DA + CP_WV * w;

function heatDryBulb(state: PsychrometricState, watts: number, massKgS: number): PsychrometricState {
  return psychrometricState({
    dryBulbC: state.dryBulbC + watts / (massKgS * cp(state.humidityRatioKgPerKg)),
    humidityRatioKgPerKg: state.humidityRatioKgPerKg,
    barometricPressurePa: state.barometricPressurePa,
  });
}

/** Solve every state for one airflow and room humidity. Returns the reason when the load can't be carried by any supply air. */
function solvePass(input: UnitSelectionInput, cfm: number, fanW: number, roomRh: number, roomC = input.cooling.roomDryBulbC): Pass | string {
  const c = input.cooling;
  const roomSensibleBtuh = c.roomSensibleBtuh + (c.roomUaBtuhPerF ?? 0) * 1.8 * (c.roomDryBulbC - roomC);
  const p = input.barometricPressurePa;
  const kgPerCfm = CFM_M3S * (p / (R_DA * 293.15));
  const m = cfm * kgPerCfm;
  const mOa = c.outdoorAirCfm * kgPerCfm;
  if (mOa > m) return `outdoor air (${Math.round(c.outdoorAirCfm)} cfm) is more than the supply airflow (${Math.round(cfm)} cfm)`;
  const room = psychrometricState({ dryBulbC: roomC, relativeHumidity: roomRh, barometricPressurePa: p });
  const outdoor = psychrometricState({ dryBulbC: c.outdoorDryBulbC, wetBulbC: c.outdoorWetBulbC, barometricPressurePa: p });
  const mRet = m - mOa;
  const plenumW = (c.plenumSensibleBtuh ?? 0) * BTUH_W;
  if (plenumW > 0 && mRet < 1e-9) return "plenum heat needs return air to carry it, and this unit takes all outdoor air";
  // All of the plenum heat reaches the unit: the air that leaves as relief is taken from the room.
  const ret = plenumW > 0 ? heatDryBulb(room, plenumW, mRet) : room;
  const mixed = mRet < 1e-9 ? outdoor : mOa === 0 ? ret : mixAir([{ state: ret, dryAirMassFlowKgPerS: mRet }, { state: outdoor, dryAirMassFlowKgPerS: mOa }]).state;
  const entering = c.fanPosition === "blow_through" ? heatDryBulb(mixed, fanW, m) : mixed;
  // The supply air that carries the room's sensible and latent load.
  const wNeeded = room.humidityRatioKgPerKg - (c.roomLatentBtuh * BTUH_W) / (m * (H_G0 + CP_WV * room.dryBulbC));
  if (wNeeded <= 0) return `the latent load needs supply air with no moisture at ${Math.round(cfm)} cfm; more airflow is needed`;
  const tSupply = room.dryBulbC - (roomSensibleBtuh * BTUH_W) / (m * cp(wNeeded));
  const tLeaving = c.fanPosition === "draw_through" ? tSupply - fanW / (m * cp(wNeeded)) : tSupply;
  if (tLeaving <= 0) return `the sensible load needs ${toF(tLeaving).toFixed(1)} °F air off the coil at ${Math.round(cfm)} cfm; more airflow is needed`;
  // Clamped to saturation when the coil must take out more moisture than the room needs.
  const leavingNeeded = psychrometricState({ dryBulbC: tLeaving, humidityRatioKgPerKg: Math.min(wNeeded, entering.humidityRatioKgPerKg), barometricPressurePa: p });
  const supplyNeeded = c.fanPosition === "draw_through" ? heatDryBulb(leavingNeeded, fanW, m) : leavingNeeded;
  const wl = leavingNeeded.humidityRatioKgPerKg;
  const needSensible = Math.max(0, m * cp(wl) * (entering.dryBulbC - tLeaving)) / BTUH_W;
  const needLatent = Math.max(0, m * (entering.humidityRatioKgPerKg - wl) * (H_G0 + CP_WV * entering.dryBulbC)) / BTUH_W;
  return { massKgS: m, room, outdoor, ret, mixed, entering, leavingNeeded, supplyNeeded, needSensible, needLatent, supplyDryerThanPossible: wNeeded > wl + 1e-9 };
}

function readTable(stage: CoolingModeTable, pass: Pass, outdoorDryBulbC: number): ReturnType<typeof coolingCapacityAt> {
  const { entering } = pass;
  const got = coolingCapacityAt(stage, { airflowCfm: stage.airflowCfm, edbF: toF(entering.dryBulbC), ewbF: toF(entering.wetBulbC), odbF: toF(outdoorDryBulbC) });
  if (!got.ok) return got;
  const off = leavingAir(pass, got.grossSensibleBtuh, got.grossLatentBtuh);
  if (off?.supersaturated) return { ok: false, reason: "The published total and sensible capacities put the leaving air above saturation. Check the table and airflow." };
  if (!off) return { ok: false, reason: "The published latent capacity removes more moisture than enters the coil. Check the table and airflow." };
  return got;
}

const stateRow = (point: SelectionState["point"], label: string, s: PsychrometricState, cfm: number): SelectionState => ({
  point,
  label,
  airflowCfm: Math.round(cfm),
  dryBulbF: toF(s.dryBulbC),
  wetBulbF: toF(s.wetBulbC),
  relativeHumidityPct: s.relativeHumidity * 100,
  humidityRatio: s.humidityRatioKgPerKg,
  enthalpyKJPerKg: s.enthalpyKJPerKg,
});

/** Air off the coil when it takes this sensible and latent heat out of the entering air. Null when there isn't that much moisture. */
function leavingAir(pass: Pass, sensibleBtuh: number, latentBtuh: number): { readonly state: PsychrometricState; readonly supersaturated: boolean } | null {
  const w = pass.entering.humidityRatioKgPerKg - (latentBtuh * BTUH_W) / (pass.massKgS * (H_G0 + CP_WV * pass.entering.dryBulbC));
  if (w <= 0) return null;
  const state = psychrometricState({ dryBulbC: pass.entering.dryBulbC - (sensibleBtuh * BTUH_W) / (pass.massKgS * cp(w)), humidityRatioKgPerKg: w, barometricPressurePa: pass.entering.barometricPressurePa });
  return { state, supersaturated: w > state.humidityRatioKgPerKg + 1e-9 };
}

interface ModeCapacity {
  readonly mode: CoolingMode;
  readonly s: number;
  readonly l: number;
}
type Shares = Readonly<Partial<Record<CoolingMode, number>>>;
const EPS = 1e-9;

/** Shares of the hour that meet the sensible load exactly and take out as much moisture as the hour allows. Null when no mix meets the sensible load. */
function driestShares(caps: readonly ModeCapacity[], needS: number): { readonly shares: Shares; readonly latent: number } | null {
  let best: { shares: Shares; latent: number } | null = null;
  const offer = (shares: Shares, latent: number): void => void ((best === null || latent > best.latent) && (best = { shares, latent }));
  for (const a of caps) {
    const x = needS / a.s;
    if (a.s > 0 && x <= 1 + EPS) offer({ [a.mode]: Math.min(1, x) }, a.l * x);
    for (const b of caps) {
      if (a.s <= needS || b.s >= needS) continue;
      const y = (a.s - needS) / (a.s - b.s);
      offer({ [a.mode]: 1 - y, [b.mode]: y }, a.l * (1 - y) + b.l * y);
    }
  }
  return best;
}

/** The mix with the least running time that meets both loads, or null when the hour is too short or every mode cools too much. */
function sharesForBoth(caps: readonly ModeCapacity[], needS: number, needL: number): Shares | null {
  let best: { shares: Shares; run: number } | null = null;
  const offer = (shares: Shares, run: number): void => void (run <= 1 + EPS && (best === null || run < best.run - EPS) && (best = { shares, run }));
  caps.forEach((a, i) => {
    const x = needS / a.s;
    if (a.s > 0 && a.l * x >= needL - EPS) offer({ [a.mode]: x }, x);
    for (const b of caps.slice(i + 1)) {
      const det = a.s * b.l - b.s * a.l;
      if (Math.abs(det) < EPS) continue;
      const xa = (needS * b.l - b.s * needL) / det;
      const xb = (a.s * needL - needS * a.l) / det;
      if (xa >= 0 && xb >= 0) offer({ [a.mode]: xa, [b.mode]: xb }, xa + xb);
    }
  });
  return (best as { shares: Shares } | null)?.shares ?? null;
}

const btuh = (v: number): string => `${Math.round(v).toLocaleString("en-US")} Btu/h`;

function check(id: SelectionCheck["id"], label: string, required: number, available: number | null, note?: string): SelectionCheck {
  const difference = available === null ? null : available - required;
  // Eliminate floating point noise in a solved balance, not a real shortfall.
  const margin = difference !== null && Math.abs(difference) < 1e-7 ? 0 : difference;
  return {
    id,
    label,
    status: margin === null ? "not_verified" : margin >= 0 ? "pass" : "fail",
    requiredBtuh: required,
    availableBtuh: available,
    marginBtuh: margin,
    marginPct: margin === null || required <= 0 ? null : (margin / required) * 100,
    ...(note ? { note } : {}),
  };
}

function assertInput(input: UnitSelectionInput): void {
  const c = input.cooling;
  const bad = (what: string): never => {
    throw new RangeError(what);
  };
  if (input.tables.stages.length === 0) bad("The unit has no published cooling stage.");
  if (!Number.isFinite(input.barometricPressurePa) || !(input.barometricPressurePa > 0)) bad("Barometric pressure must be positive.");
  if (!(c.roomRelativeHumidity > 0 && c.roomRelativeHumidity < 1)) bad("Room relative humidity is a fraction between 0 and 1.");
  if (c.maxRoomRelativeHumidity !== undefined && !(c.maxRoomRelativeHumidity >= c.roomRelativeHumidity && c.maxRoomRelativeHumidity < 1)) bad("The highest accepted room humidity is a fraction from the design humidity up to 1.");
  if (c.humiditySetpoint !== undefined && !(c.humiditySetpoint > 0 && c.humiditySetpoint < 1)) bad("The humidity setpoint is a fraction between 0 and 1.");
  if (c.roomUaBtuhPerF !== undefined && !(Number.isFinite(c.roomUaBtuhPerF) && c.roomUaBtuhPerF >= 0)) bad("The room's load change per degree must be zero or more.");
  if (c.fanPosition !== "blow_through" && c.fanPosition !== "draw_through") bad("Specify the fan position relative to the coil.");
  if (c.outdoorWetBulbC > c.outdoorDryBulbC) bad("Outdoor wet bulb is above dry bulb.");
  for (const [k, v] of Object.entries({ "Room sensible load": c.roomSensibleBtuh, "Room latent load": c.roomLatentBtuh, "Outdoor air": c.outdoorAirCfm, "Plenum heat": c.plenumSensibleBtuh ?? 0, "Fan power": c.fanW })) {
    if (!(Number.isFinite(v) && v >= 0)) bad(`${k} must be zero or more.`);
  }
  if (!(c.roomSensibleBtuh > 0)) bad("Room sensible load must be more than zero.");
}

function tablePressureIssue({ tables, tablePressure, barometricPressurePa }: UnitSelectionInput): string | null {
  if (!tablePressure) return barometricPressurePa < 97_700
    ? "The site is above about 1,000 ft. The manufacturer's altitude correction for these sea-level tables has not been verified."
    : null;
  const { minPa, maxPa, source } = tablePressure;
  if (!Number.isFinite(minPa) || !Number.isFinite(maxPa) || minPa <= 0 || maxPa < minPa) throw new RangeError("Invalid table pressure range.");
  if (!source.trim() || source.trim() !== tables.source.trim()) throw new RangeError("Pressure range must cite the selected capacity table source.");
  return barometricPressurePa < minPa || barometricPressurePa > maxPa
    ? `Site pressure ${barometricPressurePa} Pa is outside the published range of ${minPa}–${maxPa} Pa for ${source}.`
    : null;
}

/** Check a unit's published cooling (and stated heating) capacity against the design load. Pure: no model, no solver. */
export function selectUnit(input: UnitSelectionInput): UnitSelectionResult {
  assertInput(input);
  const c = input.cooling;
  const top = topCoolingStage(input.tables);
  const duties = new Map<number, number>();
  for (const { stage, watts } of c.stageFanWatts ?? []) {
    if (stage === top.stage || !input.tables.stages.some((s) => s.stage === stage)) throw new RangeError("Stage fan power must refer to a published stage below full duty.");
    if (duties.has(stage)) throw new RangeError("Duplicate stage fan power.");
    if (!Number.isFinite(watts) || watts < 0) throw new RangeError("Stage fan power must be zero or more.");
    duties.set(stage, watts);
  }
  const altitude = tablePressureIssue(input);
  const issues: string[] = [];
  if (altitude) issues.push(altitude);

  const stages = input.tables.stages.map((stage): SelectionStage & { readonly pass: Pass | null } => {
    const none = { availableTotalBtuh: null, availableSensibleBtuh: null, availableLatentBtuh: null };
    // A published fan deduction converts net to gross. It is not the project's fan heat at a different airflow.
    const fanW = duties.get(stage.stage) ?? (stage.airflowCfm === top.airflowCfm ? c.fanW : undefined);
    if (fanW === undefined) {
      return { stage: stage.stage, airflowCfm: stage.airflowCfm, requiredTotalBtuh: null, requiredSensibleBtuh: null, requiredLatentBtuh: null,
        ...none, reason: "Project fan heat is only specified at full airflow. Verify fan duty at this stage.", pass: null };
    }
    const pass = solvePass(input, stage.airflowCfm, fanW, c.roomRelativeHumidity);
    if (typeof pass === "string") return { stage: stage.stage, airflowCfm: stage.airflowCfm, requiredTotalBtuh: null, requiredSensibleBtuh: null, requiredLatentBtuh: null, ...none, reason: pass, pass: null };
    const got = altitude ? { ok: false, reason: altitude } as const : readTable(stage, pass, c.outdoorDryBulbC);
    return {
      stage: stage.stage,
      airflowCfm: stage.airflowCfm,
      requiredTotalBtuh: pass.needSensible + pass.needLatent,
      requiredSensibleBtuh: pass.needSensible,
      requiredLatentBtuh: pass.needLatent,
      ...(got.ok ? { availableTotalBtuh: got.grossTotalBtuh, availableSensibleBtuh: got.grossSensibleBtuh, availableLatentBtuh: got.grossLatentBtuh } : { ...none, reason: got.reason }),
      pass,
    };
  });
  const full = stages.find((s) => s.stage === top.stage);
  if (!full?.pass) throw new RangeError(`The load can't be carried: ${full?.reason ?? "the unit has no cooling stage"}.`);
  const { pass } = full;

  const sAvail = full.availableSensibleBtuh;
  const lAvail = full.availableLatentBtuh;
  const runtime = sAvail === null ? null : Math.min(1, pass.needSensible / sAvail);

  // Every published mode's capacity with the room at a humidity (and temperature). Null when the table doesn't cover it.
  const setpoint = c.humiditySetpoint ?? c.maxRoomRelativeHumidity ?? c.roomRelativeHumidity;
  const reheat = DEHUMIDIFICATION_MODES.flatMap((m) => (top.modes[m] ? [top.modes[m]] : []));
  const allModes: readonly CoolingModeTable[] = [top, ...reheat];
  const solve = (tables: readonly CoolingModeTable[], rh: number, roomC?: number): { readonly pass: Pass; readonly caps: readonly ModeCapacity[] } | null => {
    if (altitude) return null;
    const at = solvePass(input, top.airflowCfm, c.fanW, rh, roomC);
    if (typeof at === "string") return null;
    const caps: ModeCapacity[] = [];
    for (const t of tables) {
      const got = readTable(t, at, c.outdoorDryBulbC);
      if (!got.ok) return null;
      caps.push({ mode: t.mode, s: got.grossSensibleBtuh, l: got.grossLatentBtuh });
    }
    return { pass: at, caps };
  };
  // Moisture the driest mix takes out beyond what comes in, with the thermostat held. The room settles where it is zero.
  const excess = (tables: readonly CoolingModeTable[], rh: number): number | null => {
    const at = solve(tables, rh);
    const mix = at && driestShares(at.caps, at.pass.needSensible);
    return mix ? mix.latent - at.pass.needLatent : null;
  };
  const settle = (tables: readonly CoolingModeTable[], from: number): number | null => {
    let previous: { rh: number; f: number } | null = null;
    for (let rh = from; rh <= 0.98; rh += 0.01) {
      const f = excess(tables, rh);
      if (f !== null && f >= 0 && previous !== null && previous.f < 0) {
        let [lo, hi] = [previous.rh, rh];
        for (let k = 0; k < 40; k++) {
          const mid = (lo + hi) / 2;
          if ((excess(tables, mid) ?? -1) < 0) lo = mid;
          else hi = mid;
        }
        return hi;
      }
      previous = f === null ? null : { rh, f };
    }
    return null;
  };

  let balanceRh: number | null = null;
  let missingModes = false;
  let controlledRuntime: number | null = null;
  let balanceNote = "";
  let dehumidification: SelectionDehumidification | null = null;
  const canHoldThermostat = sAvail !== null && sAvail >= pass.needSensible;
  if (runtime === null) balanceNote = full.reason ?? "The published table does not cover the design entering condition.";
  else if (!canHoldThermostat) balanceNote = "The unit can't hold the thermostat at design, so there is no steady room humidity to report.";
  else {
    balanceRh = settle([top], 0.05);
    balanceNote = balanceRh === null ? "The room's steady humidity falls outside the conditions the published table covers." : "Top stage cycling to hold the thermostat, fan heat and outdoor air included; moisture re-evaporating off the coil between cycles is not counted.";
  }
  if (reheat.length > 0) {
    const pct = (v: number): string => `${Number((v * 100).toFixed(1))}%`;
    const called = canHoldThermostat && (balanceRh === null || balanceRh > setpoint + 1e-6);
    const at = solve(allModes, setpoint);
    const shares = called && at ? sharesForBoth(at.caps, at.pass.needSensible, at.pass.needLatent) : null;
    let roomDrift: SelectionDehumidification["roomDrift"] = null;
    let note = "Normal cooling holds the room at or below the setpoint, so no dehumidification mode runs.";
    if (!canHoldThermostat) note = balanceNote;
    else if (called && !at) {
      missingModes = true;
      balanceRh = null;
      note = "The published tables do not cover the room at the humidity setpoint in every mode.";
      balanceNote = note;
    } else if (called && shares) {
      balanceRh = setpoint;
      roomDrift = { dryBulbF: toF(c.roomDryBulbC), driftF: 0 };
      const running = allModes.flatMap((t) => {
        const share = shares[t.mode] ?? 0;
        return share > 5e-4 ? [`${COOLING_MODE_LABELS[t.mode]} ${pct(share)}`] : [];
      });
      note = `Holds ${pct(setpoint)} RH and the thermostat: ${running.join(", ")} of the hour.`;
      balanceNote = note;
    } else if (called) {
      const held = (roomC: number): boolean => {
        const there = solve(allModes, setpoint, roomC);
        return there !== null && sharesForBoth(there.caps, there.pass.needSensible, there.pass.needLatent) !== null;
      };
      // The nearest room temperature, either way, at which the hour is long enough for both.
      for (let step = 1; step <= 60 && roomDrift === null; step++) {
        for (const sign of [1, -1]) {
          const reach = c.roomDryBulbC + (sign * step * 0.25) / 1.8;
          if (roomDrift !== null || !held(reach)) continue;
          let [out, inside] = [reach - (sign * 0.25) / 1.8, reach];
          for (let k = 0; k < 30; k++) {
            const mid = (out + inside) / 2;
            if (held(mid)) inside = mid;
            else out = mid;
          }
          roomDrift = { dryBulbF: toF(inside), driftF: (inside - c.roomDryBulbC) * 1.8 };
        }
      }
      const settled = settle(allModes, setpoint);
      const tooWet = at !== null && Math.max(...at.caps.map((k) => k.l)) < at.pass.needLatent;
      const drift = roomDrift as SelectionDehumidification["roomDrift"];
      balanceRh = settled;
      note = `The hour is too short to hold ${pct(setpoint)} RH and the thermostat. Thermostat first, ${settled === null ? "the humidity settles outside the published tables" : `the room settles at ${pct(settled)} RH`}. Humidistat first, ${drift ? `the room drifts ${Math.abs(drift.driftF).toFixed(1)} °F ${drift.driftF > 0 ? "warmer" : "cooler"}` : tooWet ? "no mode takes out enough moisture even running the whole hour" : "the room drifts outside the published tables"}.`;
      balanceNote = note;
    }
    let shown: Partial<Record<CoolingMode, number>> | null = shares;
    if (!shares && called && balanceRh !== null) {
      const settledAt = solve(allModes, balanceRh);
      shown = settledAt ? (driestShares(settledAt.caps, settledAt.pass.needSensible)?.shares ?? null) : null;
    } else if (!shares && !called && canHoldThermostat && runtime !== null) shown = { cooling: runtime };
    if (shown) controlledRuntime = allModes.reduce((sum, m) => sum + (shown[m.mode] ?? 0), 0);
    // If the thermostat wins and humidity drifts, evaluate mode capacities at the RH of the reported shares.
    const modeRh = called && !shares && balanceRh !== null ? balanceRh : setpoint;
    const atMode = altitude ?? solvePass(input, top.airflowCfm, c.fanW, modeRh);
    dehumidification = {
      setpointPct: Number((setpoint * 100).toFixed(4)),
      called,
      holdsBoth: canHoldThermostat && (!called || shares !== null),
      roomDrift: canHoldThermostat && !called ? { dryBulbF: toF(c.roomDryBulbC), driftF: 0 } : roomDrift,
      note,
      modes: allModes.map((t): SelectionMode => {
        const base = { mode: t.mode, label: COOLING_MODE_LABELS[t.mode], runShare: shown ? (shown[t.mode] ?? 0) : null };
        const none = { totalBtuh: null, sensibleBtuh: null, latentBtuh: null, leaving: null };
        if (typeof atMode === "string") return { ...base, ...none, reason: atMode };
        const got = readTable(t, atMode, c.outdoorDryBulbC);
        if (!got.ok) return { ...base, ...none, reason: got.reason };
        const off = leavingAir(atMode, got.grossSensibleBtuh, got.grossLatentBtuh);
        return { ...base, totalBtuh: got.grossTotalBtuh, sensibleBtuh: got.grossSensibleBtuh, latentBtuh: got.grossLatentBtuh, leaving: off ? stateRow("coil_leaving", `Air leaving, ${COOLING_MODE_LABELS[t.mode]}`, off.state, top.airflowCfm) : null };
      }),
    };
  }
  // At the design humidity the modes only run when the setpoint calls for them there.
  const atDesign = reheat.length > 0 && setpoint <= c.roomRelativeHumidity + 1e-9 ? solve(allModes, c.roomRelativeHumidity) : null;
  const latentDelivered = runtime === null || lAvail === null ? null : ((atDesign && driestShares(atDesign.caps, pass.needSensible)?.latent) ?? lAvail * runtime);

  const latentShort = latentDelivered !== null && latentDelivered < pass.needLatent - 1e-7;
  const total = check("cooling_total", "Total cooling", pass.needSensible + pass.needLatent, full.availableTotalBtuh, full.reason);
  let latent = check("cooling_latent", "Latent, while holding the thermostat", pass.needLatent, latentDelivered);
  if (latentShort) {
    const by = dehumidification?.called && dehumidification.holdsBoth ? " with the reheat coil" : "";
    const settles = balanceRh !== null ? `the room settles at ${Number((balanceRh * 100).toFixed(1))}% RH instead of ${(c.roomRelativeHumidity * 100).toFixed(0)}%${by}` : balanceNote;
    const limit = c.maxRoomRelativeHumidity;
    const accepted = balanceRh !== null && limit !== undefined && balanceRh <= limit + 1e-9;
    const note = balanceRh === null || limit === undefined ? settles : `${settles}, ${accepted ? "within" : "over"} the ${(limit * 100).toFixed(0)}% accepted`;
    latent = { ...latent, note };
    // An allowed equilibrium is a separate operating point. Compare both sides at that RH
    // using the actual mode shares. Never relabel a negative design margin as a pass.
    if (accepted && balanceRh !== null && (!dehumidification || dehumidification.holdsBoth)) {
      const there = solve(dehumidification?.called ? allModes : [top], balanceRh);
      if (there) {
        const delivered = dehumidification?.called
          ? dehumidification.modes.reduce((sum, m) => sum + (m.runShare ?? 0) * (m.latentBtuh ?? 0), 0)
          : driestShares(there.caps, there.pass.needSensible)?.latent ?? null;
        const label = `Latent at ${Number((balanceRh * 100).toFixed(1))}% RH`;
        latent = check("cooling_latent", label, there.pass.needLatent, delivered,
          `Design moisture shortfall ${btuh(pass.needLatent - latentDelivered)} at ${Number((c.roomRelativeHumidity * 100).toFixed(1))}% RH. ${note.charAt(0).toUpperCase()}${note.slice(1)}.`);
      }
    }
  }
  if (missingModes) {
    latent = check("cooling_latent", latent.label, pass.needLatent, null, balanceNote);
  } else if (dehumidification?.called && !dehumidification.holdsBoth && latent.status === "pass") {
    latent = check("cooling_latent", "Humidity setpoint", pass.needLatent, null, dehumidification.note);
  }
  const checks: SelectionCheck[] = [
    total,
    check("cooling_sensible", "Sensible cooling", pass.needSensible, sAvail, full.reason),
    latent,
  ];

  let heating: UnitSelectionResult["heating"] = null;
  if (input.heating) {
    const h = input.heating;
    if (![h.roomLossBtuh, h.outdoorAirCfm].every((v) => Number.isFinite(v) && v >= 0) || ![h.capacityBtuh, h.airflowCfm].every((v) => Number.isFinite(v) && v > 0) || !Number.isFinite(h.roomDryBulbC)) throw new RangeError("Heating needs a heat loss, an output capacity and an airflow.");
    if (h.outdoorAirCfm > h.airflowCfm) throw new RangeError("Heating outdoor air is more than the heating airflow.");
    const m = h.airflowCfm * CFM_M3S * (input.barometricPressurePa / (R_DA * 293.15));
    // Saturated outdoor air carries the most moisture this air can hold, so its heat capacity is not understated.
    const wOa = psychrometricState({ dryBulbC: h.outdoorDryBulbC, relativeHumidity: 1, barometricPressurePa: input.barometricPressurePa }).humidityRatioKgPerKg;
    const c1 = m * cp(wOa);
    const x = h.outdoorAirCfm / h.airflowCfm;
    const mixed = x * h.outdoorDryBulbC + (1 - x) * h.roomDryBulbC;
    const needLeaving = h.roomDryBulbC + (h.roomLossBtuh * BTUH_W) / c1;
    const rise = (h.capacityBtuh * BTUH_W) / c1;
    checks.push(check("heating", "Heating", (c1 * (needLeaving - mixed)) / BTUH_W, h.capacityBtuh, "The fan's heat is not credited."));
    heating = { mixedDryBulbF: toF(mixed), riseF: rise * 1.8, leavingDryBulbF: toF(mixed + rise), requiredLeavingDryBulbF: toF(needLeaving) };
  }

  let fullLoadLeaving: SelectionState | null = null;
  if (full.availableTotalBtuh !== null && sAvail !== null && lAvail !== null) {
    const off = leavingAir(pass, sAvail, lAvail);
    if (off) fullLoadLeaving = stateRow("coil_leaving", "Coil leaving, full load", off.state, top.airflowCfm);
  }
  if (pass.supplyDryerThanPossible) issues.push("The coil takes out more moisture than the room needs at this supply temperature: the room runs drier than the design humidity.");

  const cfm = top.airflowCfm;
  const states = [
    stateRow("outdoor", "Outdoor air", pass.outdoor, c.outdoorAirCfm),
    stateRow("room", "Room", pass.room, cfm),
    stateRow("return", (c.plenumSensibleBtuh ?? 0) > 0 ? "Return, after plenum" : "Return", pass.ret, cfm - c.outdoorAirCfm),
    stateRow("mixed", "Mixed", pass.mixed, cfm),
    stateRow("coil_entering", "Coil entering", pass.entering, cfm),
    stateRow("coil_leaving", "Coil leaving, as needed", pass.leavingNeeded, cfm),
    stateRow("supply", "Supply, as needed", pass.supplyNeeded, cfm),
  ];
  const failed = checks.filter((k) => k.status === "fail");
  const unknown = checks.filter((k) => k.status === "not_verified");
  const verdict: SelectionStatus = failed.length > 0 ? "fail" : unknown.length > 0 ? "not_verified" : "pass";
  const summary =
    verdict === "pass"
      ? `Passes: ${checks.map((k) => (k.marginBtuh !== null && k.marginBtuh >= 0 ? `${k.label.toLowerCase()} +${btuh(k.marginBtuh)}` : `${k.label.toLowerCase()}: ${k.note ?? ""}`)).join("; ")}.`
      : verdict === "fail"
        ? `Fails: ${failed.map((k) => `${k.label.toLowerCase()} is short by ${btuh(-(k.marginBtuh ?? 0))}${k.id === "cooling_latent" && k.note ? ` (${k.note})` : ""}`).join("; ")}.`
        : `Not verified: ${unknown[0]?.note ?? full.reason ?? "the published table does not cover this condition"}.`;
  return {
    verdict,
    summary: `Mixed-air scenario. ${summary} Verify the air path and fan duty separately.`,
    checks,
    states,
    fullLoadLeaving,
    stages: stages.map(({ pass: _pass, ...row }) => row),
    balance: { runtimeFraction: controlledRuntime ?? runtime, roomRelativeHumidityPct: balanceRh === null ? null : balanceRh * 100, note: balanceNote },
    dehumidification,
    heating,
    issues,
  };
}
