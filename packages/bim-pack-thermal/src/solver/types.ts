// SPDX-License-Identifier: Apache-2.0

import { canonicalBytes, payloadDigest, siteOf, type ElementId, type ModelState } from "@permitzip/bim-kernel";
import type { EpJsonCompileOptions } from "../epjson/compiler";
import type { HvacSystemResult } from "./hvac-readback";
import type { UnitAirStatesResult } from "./unit-air-states";
import type { NativeDesignDayReceipt } from "./native-design-day";

/**
 * Shared solver interfaces for `@permitzip/bim-pack-thermal`.
 *
 * Structurally compatible with `@permitzip/bim-kernel`'s `AnalysisRunSpec`,
 * `AnalysisRunRecord`, and `AnalysisDiagnostic` contract so hosts and runners
 * can bind any `ThermalSolver` directly into async analysis-run tracking.
 */

export type ThermalAnalysisRunStatus = "idle" | "queued" | "running" | "succeeded" | "failed" | "stale";

export type ThermalAnalysisDiagnosticSeverity = "info" | "warning" | "error";

export interface ThermalAnalysisDiagnostic {
  readonly code: string;
  readonly severity: ThermalAnalysisDiagnosticSeverity;
  readonly message: string;
  readonly elementIds?: readonly ElementId[];
  readonly detail?: Readonly<Record<string, unknown>>;
}

export interface ThermalAnalysisRunSpec {
  readonly id: string;
  readonly engine: string;
  readonly engineVersion: string;
  readonly inputFingerprint: string;
  readonly watchedElementIds: readonly ElementId[];
  readonly watchedKinds?: readonly string[];
  readonly modelRevision: number;
  readonly createdAt: string;
}

export interface ThermalAnalysisRunRecord<TMetrics = Readonly<Record<string, unknown>>> extends ThermalAnalysisRunSpec {
  readonly status: ThermalAnalysisRunStatus;
  readonly completedAt?: string;
  readonly durationMs?: number;
  readonly metrics?: TMetrics;
  readonly warnings: readonly string[];
  readonly diagnostics: readonly ThermalAnalysisDiagnostic[];
  readonly error?: string;
}

export interface ThermalSpaceLoadComponents {
  readonly envelopeW: number;
  readonly glazingSolarW: number;
  readonly glazingConductionW: number;
  readonly peopleSensibleW: number;
  readonly peopleLatentW: number;
  readonly lightingW: number;
  readonly equipmentW: number;
  readonly ventilationSensibleW: number;
  readonly ventilationLatentW: number;
  readonly infiltrationW: number;
}

/**
 * What a space's load numbers cover.
 *
 * - `"coil_with_ventilation"`: the room's load plus its design outdoor air
 *   brought to the room condition, sensible and latent. This is what the
 *   analytical design-day path and the saved load records hold.
 * - `"zone"`: the room's own sensible load only. No outdoor air and no latent
 *   load are in it, so it is smaller than the load the equipment sees.
 */
export type ThermalLoadBasis = "coil_with_ventilation" | "zone";

/** Which of a room's three airflows is the largest, and so its design supply airflow. */
export type ThermalAirflowGovernor = "cooling" | "heating" | "ventilation";

/**
 * How a room's supply airflow was sized. The loads here are the room's own:
 * the outdoor air's load is on the coil, never in the airflow. The supply air
 * temperatures are assumptions, not the output of a selected unit. A real
 * packaged unit often supplies 60 to 62 °F air, which needs more airflow.
 */
export interface ThermalAirflowBasis {
  readonly governedBy: ThermalAirflowGovernor;
  /** The room's peak sensible cooling load without outdoor air, W. It can peak at another hour than the coil. */
  readonly roomCoolingSensibleW: number;
  /** The room's peak heat loss without outdoor air, W. */
  readonly roomHeatingW: number;
  readonly coolingM3PerS: number;
  readonly heatingM3PerS: number;
  readonly ventilationM3PerS: number;
  /** Assumed room air less supply air in cooling, K. */
  readonly coolingSupplyDeltaTC: number;
  /** Assumed supply air less room air in heating, K. */
  readonly heatingSupplyDeltaTC: number;
  readonly coolingSupplyTempC: number;
  readonly heatingSupplyTempC: number;
}

/** A load value a solver did not report, and why, in words a person can act on. */
export type ThermalUnavailableField = "coolingLatentW" | "coolingTotalW" | "outdoorAirM3PerS";

export interface ThermalSpaceLoadResult {
  readonly spaceId: ElementId;
  readonly zoneName: string;
  readonly coolingSensibleW: number;
  /** Latent cooling at the cooling peak. `null`: the solver did not report it (see `unavailable`). Never estimated from the sensible load. */
  readonly coolingLatentW: number | null;
  /** Sensible plus latent. `null` whenever the latent load is. */
  readonly coolingTotalW: number | null;
  readonly heatingTotalW: number;
  /** The room's design supply airflow, from its own load without outdoor air. */
  readonly supplyAirflowM3PerS: number;
  /** How the supply airflow was sized. Absent when the solver sized it itself and did not report its basis. */
  readonly airflowBasis?: ThermalAirflowBasis;
  /** Design outdoor air. `null`: the solver did not report it (see `unavailable`). */
  readonly outdoorAirM3PerS: number | null;
  readonly peakCoolingConditionId: string;
  readonly peakHeatingConditionId: string;
  /** EnergyPlus design-day timestep ends, in local simulation time (MM/DD HH:MM). */
  readonly peakCoolingAt?: string;
  readonly peakHeatingAt?: string;
  readonly components: ThermalSpaceLoadComponents;
  /** What the cooling and heating numbers cover. Absent on results from an older solver: read it as `"zone"`. */
  readonly loadBasis?: ThermalLoadBasis;
  /** One reason per `null` value. Absent when every value was solved. */
  readonly unavailable?: Readonly<Partial<Record<ThermalUnavailableField, string>>>;
}

/** A space result with every value solved: what the analytical design-day path returns. */
export interface SolvedThermalSpaceLoadResult extends ThermalSpaceLoadResult {
  readonly coolingLatentW: number;
  readonly coolingTotalW: number;
  readonly outdoorAirM3PerS: number;
  readonly loadBasis: ThermalLoadBasis;
}

/** The basis a result is read on when it does not say: the room's own load only. */
export function thermalLoadBasisOf(space: Pick<ThermalSpaceLoadResult, "loadBasis">): ThermalLoadBasis {
  return space.loadBasis === "coil_with_ventilation" ? "coil_with_ventilation" : "zone";
}

export interface ThermalSolveTotals {
  readonly coolingSensibleW: number;
  /** `null` when any space's latent load is unknown: never a partial sum printed as the total. */
  readonly coolingLatentW: number | null;
  readonly coolingTotalW: number | null;
  readonly heatingTotalW: number;
  readonly supplyAirflowM3PerS: number;
  readonly outdoorAirM3PerS: number | null;
  readonly floorAreaM2: number;
  readonly spaceCount: number;
  /** `"mixed"` when some spaces are coil-side and some are room-only, so the sums add unlike things. */
  readonly loadBasis?: ThermalLoadBasis | "mixed";
}

export interface ThermalSolveRequest {
  readonly model: ModelState;
  readonly compileOptions?: EpJsonCompileOptions;
  /** Optional raw EPW weather-file content for annual/weather-driven runs. */
  readonly epwText?: string;
  readonly signal?: AbortSignal;
  /** Cooling indoor setpoint dry-bulb temperature, °C (default 23.9 °C / 75 °F). */
  readonly indoorCoolingTempC?: number;
  /** Heating indoor setpoint dry-bulb temperature, °C (default 21.1 °C / 70 °F). */
  readonly indoorHeatingTempC?: number;
  /** Indoor design relative humidity fraction in (0, 1) (default 0.50). */
  readonly indoorRelativeHumidity?: number;
  /** Room air less supply air in cooling, K (default 11.1 K / 20 °F). It sizes the airflow, not the load. */
  readonly supplyAirDeltaTC?: number;
  /** Supply air less room air in heating, K (default 18.9 K / 34 °F). It sizes the airflow, not the load. */
  readonly supplyAirHeatingDeltaTC?: number;
  /** Envelope infiltration rate in ACH. Omit to preserve individual space rates. */
  readonly infiltrationAch?: number;
}

/** Keep the worker input, digest and receipt on the same per-run rate, indoor humidity and supply air. */
export function solveCompileOptions(request: ThermalSolveRequest): EpJsonCompileOptions {
  const base = request.compileOptions ?? {};
  return {
    ...base,
    ...(request.infiltrationAch !== undefined ? { infiltrationAch: request.infiltrationAch } : {}),
    ...(request.indoorRelativeHumidity !== undefined && base.indoorRelativeHumidity === undefined
      ? { indoorRelativeHumidity: request.indoorRelativeHumidity }
      : {}),
    ...(request.supplyAirDeltaTC !== undefined && base.supplyAirDeltaTC === undefined ? { supplyAirDeltaTC: request.supplyAirDeltaTC } : {}),
    ...(request.supplyAirHeatingDeltaTC !== undefined && base.supplyAirHeatingDeltaTC === undefined
      ? { supplyAirHeatingDeltaTC: request.supplyAirHeatingDeltaTC }
      : {}),
  };
}

export interface ThermalSolveResult {
  readonly engine: string;
  readonly engineVersion: string;
  readonly status: "succeeded" | "failed";
  readonly inputFingerprint: string;
  readonly watchedElementIds: readonly ElementId[];
  readonly spaces: readonly ThermalSpaceLoadResult[];
  readonly totals: ThermalSolveTotals;
  /** Coil-side results per packaged unit, for a design-day run with real HVAC. */
  readonly hvacSystems?: readonly HvacSystemResult[];
  /** The air leaving each section of each packaged unit, by mode, with the EnergyPlus object behind each section. */
  readonly unitAirStates?: readonly UnitAirStatesResult[];
  /** Strict native zone sensible evidence, separate from legacy loads/writeback values. */
  readonly nativeDesignDayReceipt?: NativeDesignDayReceipt;
  readonly warnings: readonly string[];
  readonly diagnostics: readonly ThermalAnalysisDiagnostic[];
  readonly durationMs: number;
  readonly error?: string;
}

export interface ThermalSolver {
  readonly id: string;
  readonly engine: string;
  readonly engineVersion: string;
  solve(request: ThermalSolveRequest): Promise<ThermalSolveResult>;
}

/** Zeroed load components helper for solvers that report aggregate zone loads without component breakdown. */
export const ZERO_THERMAL_COMPONENTS: ThermalSpaceLoadComponents = Object.freeze({
  envelopeW: 0,
  glazingSolarW: 0,
  glazingConductionW: 0,
  peopleSensibleW: 0,
  peopleLatentW: 0,
  lightingW: 0,
  equipmentW: 0,
  ventilationSensibleW: 0,
  ventilationLatentW: 0,
  infiltrationW: 0,
});

function byLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Deterministic SHA-256 fingerprint matching `@permitzip/bim-kernel`'s `computeAnalysisInputFingerprint`. */
export function computeThermalInputFingerprint(
  model: Pick<ModelState, "elements">,
  elementIds: readonly ElementId[],
  extra?: Readonly<Record<string, unknown>>,
): string {
  const uniqueIds = [...new Set<string>(elementIds)].sort(byLex);
  const elements = uniqueIds.map((id) => {
    const el = model.elements[id];
    if (!el) return { id, present: false };
    return {
      id,
      present: true,
      kind: el.kind,
      version: el.version,
      element: el,
    };
  });
  const payload: Record<string, unknown> = {
    elements,
    site: siteOf(model),
  };
  if (extra !== undefined) payload.extra = extra;
  return payloadDigest(canonicalBytes(payload));
}

/** Aggregate per-space thermal load results into building-wide totals. A sum with an unknown part is unknown. */
export function sumThermalSpaceLoads(
  spaces: readonly ThermalSpaceLoadResult[],
  floorAreaM2BySpaceId?: ReadonlyMap<ElementId, number>,
): ThermalSolveTotals {
  let coolingSensibleW = 0;
  let coolingLatentW: number | null = 0;
  let coolingTotalW: number | null = 0;
  let heatingTotalW = 0;
  let supplyAirflowM3PerS = 0;
  let outdoorAirM3PerS: number | null = 0;
  let floorAreaM2 = 0;
  const bases = new Set<ThermalLoadBasis>();
  for (const s of spaces) {
    coolingSensibleW += s.coolingSensibleW;
    coolingLatentW = coolingLatentW === null || s.coolingLatentW === null ? null : coolingLatentW + s.coolingLatentW;
    coolingTotalW = coolingTotalW === null || s.coolingTotalW === null ? null : coolingTotalW + s.coolingTotalW;
    heatingTotalW += s.heatingTotalW;
    supplyAirflowM3PerS += s.supplyAirflowM3PerS;
    outdoorAirM3PerS = outdoorAirM3PerS === null || s.outdoorAirM3PerS === null ? null : outdoorAirM3PerS + s.outdoorAirM3PerS;
    floorAreaM2 += floorAreaM2BySpaceId?.get(s.spaceId) ?? 0;
    bases.add(thermalLoadBasisOf(s));
  }
  const round2 = (v: number): number => Math.round(v * 100) / 100;
  const [onlyBasis] = bases;
  return {
    coolingSensibleW: round2(coolingSensibleW),
    coolingLatentW: coolingLatentW === null ? null : round2(coolingLatentW),
    coolingTotalW: coolingTotalW === null ? null : round2(coolingTotalW),
    heatingTotalW: round2(heatingTotalW),
    supplyAirflowM3PerS: Math.round(supplyAirflowM3PerS * 1e6) / 1e6,
    outdoorAirM3PerS: outdoorAirM3PerS === null ? null : Math.round(outdoorAirM3PerS * 1e6) / 1e6,
    floorAreaM2: Math.round(floorAreaM2 * 1000) / 1000,
    spaceCount: spaces.length,
    ...(bases.size === 0 ? {} : { loadBasis: bases.size === 1 && onlyBasis ? onlyBasis : ("mixed" as const) }),
  };
}
