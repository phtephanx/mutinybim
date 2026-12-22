// SPDX-License-Identifier: Apache-2.0

import { convert } from "@permitzip/bim-units";
import type { ElementId } from "@permitzip/bim-kernel";
import { compileModelToEpJson, type EpJsonCompileResult } from "../epjson/compiler";
import { idealLoadsSystemName } from "../epjson/ideal-loads-report";
import { validateEpJsonDocument } from "../epjson/schema-check";
import { readHvacSystemResults, type HvacSystemResult } from "./hvac-readback";
import { runSeries } from "./eso-series";
import { readUnitAirStates, type UnitAirStatesResult } from "./unit-air-states";
import { readIdealLoadsDesignDayPeaks } from "./ideal-loads-eso";
import {
  ZERO_THERMAL_COMPONENTS,
  computeThermalInputFingerprint,
  solveCompileOptions,
  sumThermalSpaceLoads,
  type ThermalAnalysisDiagnostic,
  type ThermalLoadBasis,
  type ThermalSolveRequest,
  type ThermalSolveResult,
  type ThermalSolver,
  type ThermalSpaceLoadComponents,
  type ThermalSpaceLoadResult,
  type ThermalUnavailableField,
} from "./types";

/**
 * Environment-agnostic WASM adapter for "EnergyPlus version 26.x" software
 * (permitzip/mutinybim#306).
 *
 * Uses an injectable `WasmEnergyPlusRuntime` or `WasmModuleLoader` callback and
 * zero Node-only or DOM-only APIs, so the same adapter runs identically inside
 * Browser Web Workers (with zero COOP/COEP headers), headless Node, and Colab.
 */

export interface WasmEnergyPlusInput {
  readonly epJson: Record<string, unknown>;
  readonly epJsonText: string;
  readonly epwText?: string;
  readonly signal?: AbortSignal;
}

export interface WasmEnergyPlusOutput {
  readonly exitCode: number;
  /** Parsed JSON output from EnergyPlus (e.g. `eplustbl.json` or structured zone sizing summary). */
  readonly summaryJson?: unknown;
  /** Optional tabular CSV output (`eplustbl.csv`) fallback when JSON summary is absent. */
  readonly tabularCsv?: string;
  /** Optional report-variable output (`eplusout.eso`): the ideal-loads coil and outdoor-air rates per design-day timestep. */
  readonly variablesEso?: string;
  readonly stdout?: string;
  readonly stderr?: string;
  /** Optional EnergyPlus `.err` diagnostic text. */
  readonly errText?: string;
}

export interface WasmEnergyPlusRuntime {
  readonly version?: string;
  run(input: WasmEnergyPlusInput): Promise<WasmEnergyPlusOutput>;
}

export type WasmModuleLoader = () => Promise<WasmEnergyPlusRuntime>;

export interface WasmThermalSolverOptions {
  readonly id?: string;
  readonly engine?: string;
  readonly engineVersion?: string;
  readonly runtime: WasmEnergyPlusRuntime | WasmModuleLoader;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown, fallback = 0): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const parsed = Number(v.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round6(v: number): number {
  return Math.round(v * 1e6) / 1e6;
}

function normalizeZoneKey(name: string): string {
  return name.trim().toUpperCase();
}

function parseComponents(raw: unknown): ThermalSpaceLoadComponents {
  if (!isPlainRecord(raw)) return ZERO_THERMAL_COMPONENTS;
  return {
    envelopeW: round2(num(raw.envelopeW)),
    glazingSolarW: round2(num(raw.glazingSolarW)),
    glazingConductionW: round2(num(raw.glazingConductionW)),
    peopleSensibleW: round2(num(raw.peopleSensibleW)),
    peopleLatentW: round2(num(raw.peopleLatentW)),
    lightingW: round2(num(raw.lightingW)),
    equipmentW: round2(num(raw.equipmentW)),
    ventilationSensibleW: round2(num(raw.ventilationSensibleW)),
    ventilationLatentW: round2(num(raw.ventilationLatentW)),
    infiltrationW: round2(num(raw.infiltrationW)),
  };
}

/** A finite number from a solver field, or `null` when the field is absent or not a number. Never a default. */
function numOrNull(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim().length > 0) {
    const parsed = Number(v.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

interface SizingCsvRow {
  coolingSensibleW?: number;
  heatingTotalW?: number;
  supplyAirflowM3PerS?: number;
  /** "Minimum Outdoor Air Flow Rate [m3/s]" of the cooling row: the zone's design outdoor air as EnergyPlus read it. */
  outdoorAirM3PerS?: number;
  coolingDesignDay?: string;
  heatingDesignDay?: string;
}

function parseCsvRows(csv: string): ReadonlyMap<string, SizingCsvRow> {
  const byZone = new Map<string, SizingCsvRow>();
  let section: "cooling" | "heating" | null = null;
  let headers: string[] = [];

  for (const rawLine of csv.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper.includes("ZONE SENSIBLE COOLING")) {
      section = "cooling";
      headers = [];
      continue;
    }
    if (upper.includes("ZONE SENSIBLE HEATING")) {
      section = "heating";
      headers = [];
      continue;
    }
    if (!section) continue;
    const cols = line.split(",").map((c) => c.trim());
    if (headers.length === 0) {
      if (cols.some((c) => c.toUpperCase().includes("DESIGN LOAD"))) {
        headers = cols.map((c) => c.toUpperCase());
      }
      continue;
    }
    const zoneRaw = cols[1] || cols[0] || "";
    if (!zoneRaw || zoneRaw.toUpperCase() === "TOTAL") {
      section = null;
      continue;
    }
    const key = normalizeZoneKey(zoneRaw);
    const entry = byZone.get(key) ?? {};
    const loadIdx = headers.findIndex((h) => h.includes("USER DESIGN LOAD") || h.includes("CALCULATED DESIGN LOAD"));
    const flowIdx = headers.findIndex((h) => h.includes("USER DESIGN AIR FLOW") || h.includes("CALCULATED DESIGN AIR FLOW"));
    const outdoorAirIdx = headers.findIndex((h) => h === "MINIMUM OUTDOOR AIR FLOW RATE [M3/S]");
    const designDayIdx = headers.findIndex((h) => h === "DESIGN DAY NAME");
    const loadVal = loadIdx >= 0 ? num(cols[loadIdx]) : 0;
    const flowVal = flowIdx >= 0 ? num(cols[flowIdx]) : 0;
    const designDay = designDayIdx >= 0 ? cols[designDayIdx] : undefined;
    if (section === "cooling") {
      entry.coolingSensibleW = loadVal;
      if (flowVal > 0) entry.supplyAirflowM3PerS = Math.max(entry.supplyAirflowM3PerS ?? 0, flowVal);
      const outdoorAir = outdoorAirIdx >= 0 ? numOrNull(cols[outdoorAirIdx]) : null;
      if (outdoorAir !== null && outdoorAir >= 0) entry.outdoorAirM3PerS = outdoorAir;
      if (designDay) entry.coolingDesignDay = designDay;
    } else {
      entry.heatingTotalW = loadVal;
      if (flowVal > 0) entry.supplyAirflowM3PerS = Math.max(entry.supplyAirflowM3PerS ?? 0, flowVal);
      if (designDay) entry.heatingDesignDay = designDay;
    }
    byZone.set(key, entry);
  }
  return byZone;
}

const LATENT_NOT_IN_SIZING_TABLES =
  "EnergyPlus zone sizing tables hold the room's sensible load only; this run returned no ideal-loads coil rates to read the latent load from.";
const OUTDOOR_AIR_NOT_REPORTED = "The solver output held no design outdoor air for this zone.";

function isLoadBasis(v: unknown): v is ThermalLoadBasis {
  return v === "coil_with_ventilation" || v === "zone";
}

function unavailableOf(
  latent: number | null,
  outdoorAir: number | null,
  latentReason: string,
): Pick<ThermalSpaceLoadResult, "unavailable"> {
  const unavailable: Partial<Record<ThermalUnavailableField, string>> = {
    ...(latent === null ? { coolingLatentW: latentReason, coolingTotalW: latentReason } : {}),
    ...(outdoorAir === null ? { outdoorAirM3PerS: OUTDOOR_AIR_NOT_REPORTED } : {}),
  };
  return Object.keys(unavailable).length > 0 ? { unavailable } : {};
}

/**
 * Parse EnergyPlus JSON summary output (or tabular CSV fallback) into
 * MutinyBIM `ThermalSpaceLoadResult[]`, matching zone names back to `spaceId`s.
 *
 * A value EnergyPlus did not report stays unknown (`null`, with a reason in
 * `unavailable`): no latent load is derived from a sensible one. When the run
 * reported its ideal-loads coil rates (`variablesEso`, the text of
 * `eplusout.eso`, for a document compiled with `coilLoadReport`), each
 * space's cooling and heating are the coil-side loads at their design-day
 * peaks, outdoor air included (`loadBasis: "coil_with_ventilation"`).
 * Otherwise they are the room's own sensible loads (`loadBasis: "zone"`).
 */
export function parseEnergyPlusSummaryOutput(
  compiled: EpJsonCompileResult,
  summaryJson: unknown,
  tabularCsv?: string,
  variablesEso?: string,
): { readonly spaces: readonly ThermalSpaceLoadResult[]; readonly hvacSystems: readonly HvacSystemResult[]; readonly unitAirStates: readonly UnitAirStatesResult[]; readonly warnings: readonly string[] } {
  const warnings: string[] = [];
  const zoneByUpper = new Map<string, { readonly spaceId: ElementId; readonly zoneName: string }>();
  for (const [zoneName, spaceId] of compiled.zoneNameToSpaceId.entries()) {
    zoneByUpper.set(normalizeZoneKey(zoneName), { spaceId, zoneName });
  }

  const defaultCoolingCond = compiled.designConditions.find((c) => c.season.toLowerCase() !== "winter")?.id ?? "summer-design";
  const defaultHeatingCond = compiled.designConditions.find((c) => c.season.toLowerCase() === "winter")?.id ?? "winter-design";
  const conditionByDesignDay = new Map<string, string>();
  for (const [name, conditionId] of compiled.designDayNameToConditionId) conditionByDesignDay.set(normalizeZoneKey(name), conditionId);
  const conditionOf = (designDay: string | undefined, fallback: string): string =>
    (designDay ? conditionByDesignDay.get(normalizeZoneKey(designDay)) : undefined) ?? fallback;

  const resultsBySpace = new Map<ElementId, ThermalSpaceLoadResult>();

  // Shape A: Structured JSON `{ zones: [...] }` or `{ spaces: [...] }` (worker / EnergyPlus adapter normalized format)
  if (isPlainRecord(summaryJson)) {
    const rawList = Array.isArray(summaryJson.spaces)
      ? summaryJson.spaces
      : Array.isArray(summaryJson.zones)
        ? summaryJson.zones
        : null;

    if (rawList) {
      for (const item of rawList) {
        if (!isPlainRecord(item)) continue;
        const zNameRaw = typeof item.zoneName === "string" ? item.zoneName : typeof item.zone === "string" ? item.zone : "";
        const directSpaceId = typeof item.spaceId === "string" ? item.spaceId : undefined;
        const match =
          (zNameRaw ? zoneByUpper.get(normalizeZoneKey(zNameRaw)) : undefined) ??
          (directSpaceId && compiled.spaceToZoneName.has(directSpaceId as ElementId)
            ? { spaceId: directSpaceId as ElementId, zoneName: compiled.spaceToZoneName.get(directSpaceId as ElementId)! }
            : undefined);
        if (!match) {
          if (zNameRaw) warnings.push(`Solver returned unknown zone "${zNameRaw}" not present in compiled model.`);
          continue;
        }
        const coolingSensibleW = round2(Math.max(0, num(item.coolingSensibleW ?? item.coolingSensibleLoadW)));
        const latentRaw = numOrNull(item.coolingLatentW ?? item.coolingLatentLoadW);
        const coolingLatentW = latentRaw === null ? null : round2(Math.max(0, latentRaw));
        const totalRaw = numOrNull(item.coolingTotalW ?? item.coolingTotalLoadW);
        const coolingTotalW =
          coolingLatentW === null ? null : round2(Math.max(coolingSensibleW + coolingLatentW, totalRaw ?? coolingSensibleW + coolingLatentW));
        const heatingTotalW = round2(Math.max(0, num(item.heatingTotalW ?? item.heatingLoadW)));
        const supplyAirflowM3PerS = round6(
          Math.max(
            0,
            item.supplyAirflowM3PerS !== undefined
              ? num(item.supplyAirflowM3PerS)
              : item.supplyAirflowCfm !== undefined
                ? convert(num(item.supplyAirflowCfm), "cfm", "m3/s")
                : 0,
          ),
        );
        const outdoorAirRaw =
          numOrNull(item.outdoorAirM3PerS) ??
          (numOrNull(item.outdoorAirCfm) !== null ? convert(numOrNull(item.outdoorAirCfm)!, "cfm", "m3/s") : null);
        const outdoorAirM3PerS = outdoorAirRaw === null || outdoorAirRaw < 0 ? null : round6(outdoorAirRaw);
        // A solver says what its numbers cover; one that does not is read as the room's own load.
        const complete = coolingLatentW !== null && outdoorAirM3PerS !== null;
        resultsBySpace.set(match.spaceId, {
          spaceId: match.spaceId,
          zoneName: match.zoneName,
          coolingSensibleW,
          coolingLatentW,
          coolingTotalW,
          heatingTotalW,
          supplyAirflowM3PerS,
          outdoorAirM3PerS,
          peakCoolingConditionId: typeof item.peakCoolingConditionId === "string" ? item.peakCoolingConditionId : defaultCoolingCond,
          peakHeatingConditionId: typeof item.peakHeatingConditionId === "string" ? item.peakHeatingConditionId : defaultHeatingCond,
          components: parseComponents(item.components),
          loadBasis: complete && isLoadBasis(item.loadBasis) ? item.loadBasis : "zone",
          ...unavailableOf(coolingLatentW, outdoorAirM3PerS, "The solver output held no latent cooling load for this zone."),
        });
      }
    }

    // Shape B: Native EnergyPlus `eplustbl.json` (`HVACSizingSummary.ZoneSensibleCooling` / `ZoneSensibleHeating`)
    const hvacSizing = isPlainRecord(summaryJson.HVACSizingSummary) ? summaryJson.HVACSizingSummary : null;
    if (hvacSizing && resultsBySpace.size === 0) {
      const coolingRows = isPlainRecord(hvacSizing.ZoneSensibleCooling) ? hvacSizing.ZoneSensibleCooling : {};
      const heatingRows = isPlainRecord(hvacSizing.ZoneSensibleHeating) ? hvacSizing.ZoneSensibleHeating : {};
      for (const [zoneName, spaceId] of compiled.zoneNameToSpaceId.entries()) {
        const keyU = normalizeZoneKey(zoneName);
        const cool = (coolingRows[zoneName] ?? coolingRows[keyU]) as Record<string, unknown> | undefined;
        const heat = (heatingRows[zoneName] ?? heatingRows[keyU]) as Record<string, unknown> | undefined;
        if (!isPlainRecord(cool) && !isPlainRecord(heat)) continue;
        const coolingSensibleW = round2(Math.max(0, num(cool?.user_design_load_w ?? cool?.calculated_design_load_w)));
        // Only a latent load the table itself states. It is never a share of the sensible load.
        const latentRaw = numOrNull(cool?.latent_load_w);
        const coolingLatentW = latentRaw === null ? null : round2(Math.max(0, latentRaw));
        const coolingTotalW = coolingLatentW === null ? null : round2(coolingSensibleW + coolingLatentW);
        const heatingTotalW = round2(Math.max(0, num(heat?.user_design_load_w ?? heat?.calculated_design_load_w)));
        const supplyAirflowM3PerS = round6(
          Math.max(
            0,
            num(cool?.user_design_air_flow_m3s ?? cool?.calculated_design_air_flow_m3s),
            num(heat?.user_design_air_flow_m3s ?? heat?.calculated_design_air_flow_m3s),
          ),
        );
        const outdoorAirRaw = numOrNull(cool?.minimum_outdoor_air_flow_rate_m3s);
        const outdoorAirM3PerS = outdoorAirRaw === null || outdoorAirRaw < 0 ? null : round6(outdoorAirRaw);
        resultsBySpace.set(spaceId, {
          spaceId,
          zoneName,
          coolingSensibleW,
          coolingLatentW,
          coolingTotalW,
          heatingTotalW,
          supplyAirflowM3PerS,
          outdoorAirM3PerS,
          peakCoolingConditionId: conditionOf(typeof cool?.design_day_name === "string" ? cool.design_day_name : undefined, typeof cool?.design_day_name === "string" ? cool.design_day_name : defaultCoolingCond),
          peakHeatingConditionId: conditionOf(typeof heat?.design_day_name === "string" ? heat.design_day_name : undefined, typeof heat?.design_day_name === "string" ? heat.design_day_name : defaultHeatingCond),
          components: ZERO_THERMAL_COMPONENTS,
          loadBasis: "zone",
          ...unavailableOf(coolingLatentW, outdoorAirM3PerS, LATENT_NOT_IN_SIZING_TABLES),
        });
      }
    }
  }

  // Shape C: Tabular CSV fallback
  if (resultsBySpace.size === 0 && typeof tabularCsv === "string" && tabularCsv.trim().length > 0) {
    const csvMap = parseCsvRows(tabularCsv);
    for (const [zoneName, spaceId] of compiled.zoneNameToSpaceId.entries()) {
      const row = csvMap.get(normalizeZoneKey(zoneName));
      if (!row) continue;
      const coolingSensibleW = round2(Math.max(0, row.coolingSensibleW ?? 0));
      const heatingTotalW = round2(Math.max(0, row.heatingTotalW ?? 0));
      const outdoorAirM3PerS = row.outdoorAirM3PerS === undefined ? null : round6(row.outdoorAirM3PerS);
      resultsBySpace.set(spaceId, {
        spaceId,
        zoneName,
        coolingSensibleW,
        coolingLatentW: null,
        coolingTotalW: null,
        heatingTotalW,
        supplyAirflowM3PerS: round6(Math.max(0, row.supplyAirflowM3PerS ?? 0)),
        outdoorAirM3PerS,
        peakCoolingConditionId: conditionOf(row.coolingDesignDay, defaultCoolingCond),
        peakHeatingConditionId: conditionOf(row.heatingDesignDay, defaultHeatingCond),
        components: ZERO_THERMAL_COMPONENTS,
        loadBasis: "zone",
        ...unavailableOf(null, outdoorAirM3PerS, LATENT_NOT_IN_SIZING_TABLES),
      });
    }
  }

  // The ideal-loads coil rates: the room's load plus its outdoor air, sensible and latent, at the design-day peaks.
  const hasEso = typeof variablesEso === "string" && variablesEso.trim().length > 0;
  let latentReason: string | undefined;
  if (!compiled.coilLoadReport) {
    latentReason =
      "This run did not ask EnergyPlus for ideal-loads coil rates (it models real HVAC systems or a weather-file period), so only the room's sensible load was read: no latent load and no outdoor-air load.";
  } else if (!hasEso) {
    latentReason =
      "The EnergyPlus worker returned no ideal-loads time series (eplusout.eso), so only the room's sensible load was read: no latent load and no outdoor-air load. Update the thermal worker, or raise its time-series size limit.";
  } else {
    const reading = readIdealLoadsDesignDayPeaks(variablesEso!);
    warnings.push(...reading.problems);
    let missing = 0;
    for (const [spaceId, base] of resultsBySpace) {
      const peaks = reading.systems.get(normalizeZoneKey(idealLoadsSystemName(base.zoneName)));
      if (!peaks?.cooling || !peaks.heating) {
        missing += 1;
        continue;
      }
      const coolingDay = conditionByDesignDay.get(normalizeZoneKey(peaks.cooling.environment));
      const heatingDay = conditionByDesignDay.get(normalizeZoneKey(peaks.heating.environment));
      if (!coolingDay || !heatingDay) {
        warnings.push(`${base.zoneName}: the coil peak does not match a compiled design day.`);
        missing += 1;
        continue;
      }
      if (peaks.cooling.outdoorAirM3PerS === 0 && (compiled.designOutdoorAir.get(spaceId)?.m3PerS ?? 0) > 0) {
        warnings.push(`${base.zoneName}: zero outdoor air at the cooling peak does not cover the specified design outdoor air.`);
        missing += 1;
        continue;
      }
      const coolingSensibleW = round2(Math.max(0, peaks.cooling.coilSensibleW));
      const coolingLatentW = round2(Math.max(0, peaks.cooling.coilLatentW));
      resultsBySpace.set(spaceId, {
        spaceId,
        zoneName: base.zoneName,
        coolingSensibleW,
        coolingLatentW,
        coolingTotalW: round2(coolingSensibleW + coolingLatentW),
        heatingTotalW: round2(Math.max(0, peaks.heating.coilHeatingW)),
        supplyAirflowM3PerS: base.supplyAirflowM3PerS,
        outdoorAirM3PerS: round6(Math.max(0, peaks.cooling.outdoorAirM3PerS)),
        peakCoolingConditionId: coolingDay,
        peakHeatingConditionId: heatingDay,
        peakCoolingAt: peaks.cooling.at,
        peakHeatingAt: peaks.heating.at,
        components: {
          ...ZERO_THERMAL_COMPONENTS,
          ventilationSensibleW: round2(peaks.cooling.outdoorAirSensibleW),
          ventilationLatentW: round2(peaks.cooling.outdoorAirLatentW),
        },
        loadBasis: "coil_with_ventilation",
      });
    }
    if (missing > 0) {
      latentReason = "EnergyPlus reported no ideal-loads coil rates for this zone, so only its sensible load was read: no latent load and no outdoor-air load.";
    }
  }
  if (latentReason !== undefined) {
    for (const [spaceId, base] of resultsBySpace) {
      if (base.loadBasis === "coil_with_ventilation" || base.coolingLatentW !== null) continue;
      resultsBySpace.set(spaceId, { ...base, unavailable: { ...base.unavailable, coolingLatentW: latentReason, coolingTotalW: latentReason } });
    }
  }

  const spaces = [...resultsBySpace.values()].sort((a, b) => (a.spaceId < b.spaceId ? -1 : a.spaceId > b.spaceId ? 1 : 0));
  const missingZones = [...compiled.zoneNameToSpaceId].filter(([, id]) => !resultsBySpace.has(id));
  if (missingZones.length) warnings.push(`No sizing results for ${missingZones.map(([name]) => name).join(", ")}. Totals cover only the reported spaces.`);
  const zoneOnly = spaces.filter((s) => s.loadBasis !== "coil_with_ventilation");
  if (zoneOnly.length > 0) {
    const reason = zoneOnly.find((s) => s.unavailable?.coolingLatentW)?.unavailable?.coolingLatentW;
    warnings.push(
      `${zoneOnly.length} of ${spaces.length} space(s) hold the room's own load only, with no outdoor-air load${zoneOnly.some((s) => s.coolingLatentW === null) ? " and no latent load" : ""}. These results cannot establish an equipment load and are not written back.${reason ? ` ${reason}` : ""}`,
    );
  }
  // One read of the file for both: a design-day series can be tens of megabytes.
  const run = compiled.hvacReport.length > 0 ? runSeries(variablesEso) : undefined;
  const hvacSystems = readHvacSystemResults(compiled.hvacReport, run);
  const unitAirStates = readUnitAirStates(compiled.hvacReport, run);
  for (const u of unitAirStates) for (const m of u.mismatches) warnings.push(`${u.equipmentMark || u.equipmentId}: ${m.message}`);
  for (const s of hvacSystems) {
    if (s.cooling === null) warnings.push(`${s.equipmentMark || s.airLoopName}: no coil results were read. ${s.unavailable.find((u) => u.field === "all" || u.field.startsWith("cooling"))?.reason ?? ""}`.trim());
  }
  return { spaces, hvacSystems, unitAirStates, warnings };
}

/**
 * Pluggable WASM thermal solver for "EnergyPlus version 26.x" software.
 */
export class WasmThermalSolver implements ThermalSolver {
  readonly id: string;
  readonly engine: string;
  readonly engineVersion: string;
  private readonly runtimeOrLoader: WasmEnergyPlusRuntime | WasmModuleLoader;
  private loadedRuntime: WasmEnergyPlusRuntime | null = null;

  constructor(options: WasmThermalSolverOptions) {
    this.id = options.id ?? "thermal.wasm";
    this.engine = options.engine ?? "energyplus_wasm";
    this.engineVersion = options.engineVersion ?? (typeof options.runtime === "function" ? "26.1" : (options.runtime.version ?? "26.1"));
    this.runtimeOrLoader = options.runtime;
  }

  private async resolveRuntime(): Promise<WasmEnergyPlusRuntime> {
    if (this.loadedRuntime) return this.loadedRuntime;
    const rt = typeof this.runtimeOrLoader === "function" ? await this.runtimeOrLoader() : this.runtimeOrLoader;
    this.loadedRuntime = rt;
    return rt;
  }

  async solve(request: ThermalSolveRequest): Promise<ThermalSolveResult> {
    const startMs = Date.now();
    const compiled = compileModelToEpJson(request.model, solveCompileOptions(request));
    const inputFingerprint = computeThermalInputFingerprint(request.model, compiled.watchedElementIds, {
      engine: this.engine,
      epJsonDigest: compiled.digest,
    });
    const floorAreaBySpace = new Map<ElementId, number>(compiled.boundaries.spaces.map((s) => [s.spaceId, s.floorAreaM2]));

    const validation = validateEpJsonDocument(compiled.epJson);
    if (!validation.ok) {
      const diagnostics: ThermalAnalysisDiagnostic[] = validation.errors.map((e) => ({
        code: e.code,
        severity: "error",
        message: `${e.path}: ${e.message}`,
      }));
      return {
        engine: this.engine,
        engineVersion: this.engineVersion,
        status: "failed",
        inputFingerprint,
        watchedElementIds: compiled.watchedElementIds,
        spaces: [],
        totals: sumThermalSpaceLoads([], floorAreaBySpace),
        warnings: compiled.warnings,
        diagnostics,
        durationMs: Math.max(0, Date.now() - startMs),
        error: `epJSON schema validation failed with ${validation.errors.length} error(s): ${validation.errors[0]?.message ?? "invalid document"}`,
      };
    }

    if (request.signal?.aborted) {
      return {
        engine: this.engine,
        engineVersion: this.engineVersion,
        status: "failed",
        inputFingerprint,
        watchedElementIds: compiled.watchedElementIds,
        spaces: [],
        totals: sumThermalSpaceLoads([], floorAreaBySpace),
        warnings: compiled.warnings,
        diagnostics: [{ code: "aborted", severity: "error", message: "Thermal WASM run was aborted before execution." }],
        durationMs: Math.max(0, Date.now() - startMs),
        error: "Aborted",
      };
    }

    try {
      const runtime = await this.resolveRuntime();
      const rawOutput = await runtime.run({
        epJson: compiled.epJson,
        epJsonText: compiled.jsonText,
        ...(request.epwText !== undefined ? { epwText: request.epwText } : {}),
        ...(request.signal ? { signal: request.signal } : {}),
      });

      const diagnostics: ThermalAnalysisDiagnostic[] = [];
      if (rawOutput.errText && rawOutput.errText.trim().length > 0) {
        diagnostics.push({
          code: "energyplus_err_log",
          severity: rawOutput.exitCode === 0 ? "info" : "error",
          message: rawOutput.errText.trim().slice(0, 2000),
        });
      }

      if (rawOutput.exitCode !== 0) {
        return {
          engine: this.engine,
          engineVersion: runtime.version ?? this.engineVersion,
          status: "failed",
          inputFingerprint,
          watchedElementIds: compiled.watchedElementIds,
          spaces: [],
          totals: sumThermalSpaceLoads([], floorAreaBySpace),
          warnings: compiled.warnings,
          diagnostics,
          durationMs: Math.max(0, Date.now() - startMs),
          error: rawOutput.stderr?.trim() || `EnergyPlus WASM runtime exited with code ${rawOutput.exitCode}.`,
        };
      }

      const parsed = parseEnergyPlusSummaryOutput(compiled, rawOutput.summaryJson, rawOutput.tabularCsv, rawOutput.variablesEso);
      return {
        engine: this.engine,
        engineVersion: runtime.version ?? this.engineVersion,
        status: "succeeded",
        inputFingerprint,
        watchedElementIds: compiled.watchedElementIds,
        spaces: parsed.spaces,
        totals: sumThermalSpaceLoads(parsed.spaces, floorAreaBySpace),
        ...(parsed.hvacSystems.length > 0 ? { hvacSystems: parsed.hvacSystems } : {}),
        ...(parsed.unitAirStates.length > 0 ? { unitAirStates: parsed.unitAirStates } : {}),
        // What the loads cover comes first: hosts show only the first warnings of a long list.
        warnings: [...parsed.warnings, ...compiled.warnings],
        diagnostics,
        durationMs: Math.max(0, Date.now() - startMs),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        engine: this.engine,
        engineVersion: this.engineVersion,
        status: "failed",
        inputFingerprint,
        watchedElementIds: compiled.watchedElementIds,
        spaces: [],
        totals: sumThermalSpaceLoads([], floorAreaBySpace),
        warnings: compiled.warnings,
        diagnostics: [{ code: "wasm_runtime_error", severity: "error", message }],
        durationMs: Math.max(0, Date.now() - startMs),
        error: message,
      };
    }
  }
}
