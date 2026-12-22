// SPDX-License-Identifier: Apache-2.0

import { asElementId, isReadonlyArray, siteOf, type Command, type ModelState, type WeatherAssetData } from "@permitzip/bim-kernel";
import {
  HttpThermalSolver,
  planThermalLoadWriteback,
  thermalLoadBasisOf,
  unitAirStatesCommands,
  findBuiltInWeatherStation,
  resolveSiteClimate,
  registerEpJsonExportTarget,
  synthesizeClimateZoneEpw,
  type AnnualRunPeriodOptions,
  type EpJsonCompileOptions,
  type HvacTopologyOptions,
} from "@permitzip/bim-pack-thermal";
import type { ScriptAnalysisRequest } from "@permitzip/bim-script";
import type { ScriptAnalysisResult, ScriptAnalysisRunner } from "../host";

/**
 * Extensible host-side execution layer for `ctx.analyze` / `thermal.runEnergyPlus`
 * requests (permitzip/mutinybim#852).
 *
 * Hosts compose one or more `AnalysisEngineHandler` plugins (starting with the
 * built-in `"energyplus_native"` handler) via `createAnalysisRunner(handlers)`
 * and attach the resulting `ScriptAnalysisRunner` to `ScriptToolHost.runAnalyses`.
 */

registerEpJsonExportTarget();

export const ENERGYPLUS_NATIVE_ENGINE = "energyplus_native";

export interface AnalysisEngineContext {
  readonly extra: unknown;
  readonly projectId: string;
  readonly modelId?: string;
  readonly model: ModelState;
  readonly request: ScriptAnalysisRequest;
  /** True during dry-run / preview mode; handlers never mutate the model during preview. */
  readonly dryRun: boolean;
}

export interface AnalysisEngineHandler {
  /** Engine identifier matched against `ScriptAnalysisRequest.engine` (e.g. `"energyplus_native"`). */
  readonly engine: string;
  /** Execute one analysis request against `ctx.model` and return a structured result. */
  execute(ctx: AnalysisEngineContext): Promise<ScriptAnalysisResult>;
}

export type AnalysisWritebackExecutor = (args: {
  readonly extra: unknown;
  readonly projectId: string;
  readonly modelId?: string;
  readonly model: ModelState;
  readonly request: ScriptAnalysisRequest;
  readonly commands: readonly Command[];
}) => Promise<{ readonly writtenBackCount: number; readonly writtenBackRevision?: number }>;

export interface ResolvedThermalWorkerConfig {
  readonly workerUrl?: string;
  readonly workerApiKey?: string;
}

export interface EnergyPlusAnalysisHandlerConfig {
  /** Base URL of the EnergyPlus 26.1 HTTP thermal worker (`POST /v1/run`). */
  readonly workerUrl?: string;
  /** Optional CNSA 2.0 Bearer API key sent via `Authorization: Bearer <key>`. */
  readonly workerApiKey?: string;
  /** Optional dynamic resolver invoked per run (e.g. reading `process.env` or rotating secrets). */
  readonly resolveWorker?: () => ResolvedThermalWorkerConfig;
  /** Custom Fetch implementation (e.g. TLS 1.3 `createThermalWorkerFetch()` or test mock). */
  readonly fetchImpl?: typeof fetch;
  /** Default worker HTTP timeout in milliseconds (default `120_000`). */
  readonly timeoutMs?: number;
  /**
   * Optional writeback executor invoked only when `!dryRun && request.writeback === true`.
   * When omitted, verified `writebackCommands` are returned on `ScriptAnalysisResult`
   * so the MCP tool layer can gate and commit them via `host.approvals` + `host.edit`.
   */
  readonly writebackExecutor?: AnalysisWritebackExecutor;
}

/**
 * Resolve thermal worker URL and Bearer API key from standard environment variables
 * (`MUTINYBIM_THERMAL_WORKER_URL` / `THERMAL_WORKER_URL`,
 * `MUTINYBIM_THERMAL_WORKER_API_KEY` / `THERMAL_WORKER_API_KEY`).
 */
export function resolveThermalWorkerEnv(
  env: Readonly<Record<string, string | undefined>> = typeof process !== "undefined" ? process.env : {},
): ResolvedThermalWorkerConfig {
  const workerUrl = (env.MUTINYBIM_THERMAL_WORKER_URL ?? env.THERMAL_WORKER_URL ?? "").trim();
  const workerApiKey = (env.MUTINYBIM_THERMAL_WORKER_API_KEY ?? env.THERMAL_WORKER_API_KEY ?? "").trim();
  return {
    ...(workerUrl ? { workerUrl } : {}),
    ...(workerApiKey ? { workerApiKey } : {}),
  };
}

function readFiniteNumber(obj: Readonly<Record<string, unknown>> | undefined, key: string): number | undefined {
  if (!obj) return undefined;
  const v = obj[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function readNonEmptyString(obj: Readonly<Record<string, unknown>> | undefined, key: string): string | undefined {
  if (!obj) return undefined;
  const v = obj[key];
  if (typeof v !== "string") return undefined;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readRunPeriod(
  obj: Readonly<Record<string, unknown>> | undefined,
): { readonly beginMonth: number; readonly beginDay: number; readonly endMonth: number; readonly endDay: number } | undefined {
  if (!obj) return undefined;
  const raw = obj.runPeriod;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  if (
    typeof rec.beginMonth === "number" &&
    typeof rec.beginDay === "number" &&
    typeof rec.endMonth === "number" &&
    typeof rec.endDay === "number" &&
    Number.isInteger(rec.beginMonth) &&
    Number.isInteger(rec.beginDay) &&
    Number.isInteger(rec.endMonth) &&
    Number.isInteger(rec.endDay)
  ) {
    return {
      beginMonth: rec.beginMonth,
      beginDay: rec.beginDay,
      endMonth: rec.endMonth,
      endDay: rec.endDay,
    };
  }
  return undefined;
}

function readIntegerInRange(
  obj: Readonly<Record<string, unknown>> | undefined,
  key: string,
  min: number,
  max: number,
): number | undefined {
  const n = readFiniteNumber(obj, key);
  if (n === undefined || !Number.isInteger(n) || n < min || n > max) return undefined;
  return n;
}

function readStringArray(obj: Readonly<Record<string, unknown>> | undefined, key: string): readonly string[] | undefined {
  if (!obj) return undefined;
  const raw = obj[key];
  if (!Array.isArray(raw)) return undefined;
  const out = raw.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim());
  return out.length > 0 ? out : undefined;
}

function readHvacMode(obj: Readonly<Record<string, unknown>> | undefined): EpJsonCompileOptions["hvacMode"] {
  const raw = readNonEmptyString(obj, "hvacMode");
  if (raw === "ideal_loads" || raw === "auto" || raw === "detailed") return raw;
  return undefined;
}

function readHvacOptions(obj: Readonly<Record<string, unknown>> | undefined): HvacTopologyOptions | undefined {
  if (!obj) return undefined;
  const raw = obj.hvacOptions;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const mode = rec.mode === "auto" || rec.mode === "detailed" || rec.mode === "ideal_loads" ? rec.mode : undefined;
  const defaultSupplyAirTempC = readFiniteNumber(rec, "defaultSupplyAirTempC");
  const defaultDoasSupplyAirTempC = readFiniteNumber(rec, "defaultDoasSupplyAirTempC");
  const defaultChwSupplyTempC = readFiniteNumber(rec, "defaultChwSupplyTempC");
  const defaultHwSupplyTempC = readFiniteNumber(rec, "defaultHwSupplyTempC");
  const defaultCwSupplyTempC = readFiniteNumber(rec, "defaultCwSupplyTempC");
  const includeIdealLoadsFallback =
    typeof rec.includeIdealLoadsFallback === "boolean" ? rec.includeIdealLoadsFallback : undefined;
  const curveLibrary =
    typeof rec.curveLibrary === "object" && rec.curveLibrary !== null && !Array.isArray(rec.curveLibrary)
      ? (rec.curveLibrary as HvacTopologyOptions["curveLibrary"])
      : undefined;
  const scheduleLibrary =
    typeof rec.scheduleLibrary === "object" && rec.scheduleLibrary !== null && !Array.isArray(rec.scheduleLibrary)
      ? (rec.scheduleLibrary as HvacTopologyOptions["scheduleLibrary"])
      : undefined;
  const resolved: HvacTopologyOptions = {
    ...(mode !== undefined ? { mode } : {}),
    ...(curveLibrary !== undefined ? { curveLibrary } : {}),
    ...(scheduleLibrary !== undefined ? { scheduleLibrary } : {}),
    ...(defaultSupplyAirTempC !== undefined ? { defaultSupplyAirTempC } : {}),
    ...(defaultDoasSupplyAirTempC !== undefined ? { defaultDoasSupplyAirTempC } : {}),
    ...(defaultChwSupplyTempC !== undefined ? { defaultChwSupplyTempC } : {}),
    ...(defaultHwSupplyTempC !== undefined ? { defaultHwSupplyTempC } : {}),
    ...(defaultCwSupplyTempC !== undefined ? { defaultCwSupplyTempC } : {}),
    ...(includeIdealLoadsFallback !== undefined ? { includeIdealLoadsFallback } : {}),
  };
  return Object.keys(resolved).length > 0 ? resolved : undefined;
}

function resolveAnnualAndEpw(
  model: ModelState,
  opts: Readonly<Record<string, unknown>> | undefined,
  weatherId: string | undefined,
  epwText: string | undefined,
  runPeriod: { readonly beginMonth: number; readonly beginDay: number; readonly endMonth: number; readonly endDay: number } | undefined,
): {
  readonly annualRequested: boolean;
  readonly annualCompileOptions?: AnnualRunPeriodOptions;
  readonly resolvedEpwText?: string;
  readonly syntheticWeatherRef?: string;
} {
  const annualRaw = opts?.annual;
  const annualObj =
    typeof annualRaw === "object" && annualRaw !== null && !Array.isArray(annualRaw)
      ? (annualRaw as Record<string, unknown>)
      : undefined;
  const annualRequested = annualRaw === true || annualObj !== undefined;
  const nestedEpw =
    typeof annualObj?.epwText === "string" && annualObj.epwText.trim().length > 0 ? annualObj.epwText : undefined;
  const explicitEpw = epwText !== undefined && epwText.trim().length > 0 ? epwText : nestedEpw;

  let synthesizedWeather: WeatherAssetData | undefined;
  if (annualRequested && explicitEpw === undefined) {
    const site = siteOf(model);
    // The site's own zone, its pinned station, or the nearest reference station to its location;
    // resolveSiteClimate says when the zone is only assumed.
    const climate = resolveSiteClimate(model);
    const weatherRefCandidate =
      readNonEmptyString(annualObj, "weatherRef") ??
      weatherId ??
      site.climate?.weatherAssetRef ??
      climate.stationRef ??
      climate.climateZone;
    const station =
      findBuiltInWeatherStation(weatherRefCandidate) ??
      findBuiltInWeatherStation(climate.climateZone);
    if (station) {
      synthesizedWeather = synthesizeClimateZoneEpw(station);
    }
  }

  const resolvedEpwText = explicitEpw ?? synthesizedWeather?.epwText;

  if (!annualRequested && runPeriod === undefined) {
    return {
      annualRequested: false,
      ...(resolvedEpwText !== undefined ? { resolvedEpwText } : {}),
    };
  }

  const beginMonth = readIntegerInRange(annualObj, "beginMonth", 1, 12) ?? runPeriod?.beginMonth;
  const beginDay = readIntegerInRange(annualObj, "beginDay", 1, 31) ?? runPeriod?.beginDay;
  const endMonth = readIntegerInRange(annualObj, "endMonth", 1, 12) ?? runPeriod?.endMonth;
  const endDay = readIntegerInRange(annualObj, "endDay", 1, 31) ?? runPeriod?.endDay;
  const runPeriodName = readNonEmptyString(annualObj, "runPeriodName");
  const dayOfWeekForStartDay = readNonEmptyString(annualObj, "dayOfWeekForStartDay");
  const meters = readStringArray(annualObj, "meters");
  const summaryReports = readStringArray(annualObj, "summaryReports");

  const annualCompileOptions: AnnualRunPeriodOptions = {
    ...(synthesizedWeather ? { weather: synthesizedWeather } : resolvedEpwText !== undefined ? { epwText: resolvedEpwText } : {}),
    ...(runPeriodName !== undefined ? { runPeriodName } : {}),
    ...(beginMonth !== undefined ? { beginMonth } : {}),
    ...(beginDay !== undefined ? { beginDay } : {}),
    ...(endMonth !== undefined ? { endMonth } : {}),
    ...(endDay !== undefined ? { endDay } : {}),
    ...(dayOfWeekForStartDay !== undefined ? { dayOfWeekForStartDay } : {}),
    ...(meters !== undefined ? { meters } : {}),
    ...(summaryReports !== undefined ? { summaryReports } : {}),
  };

  return {
    annualRequested,
    annualCompileOptions,
    ...(resolvedEpwText !== undefined ? { resolvedEpwText } : {}),
    ...(synthesizedWeather ? { syntheticWeatherRef: synthesizedWeather.ref } : {}),
  };
}

/**
 * Built-in `"energyplus_native"` analysis handler:
 * dispatches to the configured EnergyPlus 26.1 thermal worker (`POST /v1/run`
 * with Bearer auth when set) via `HttpThermalSolver` (which compiles epJSON once),
 * builds deterministic per-space load writeback commands tagged with
 * `energyplus_native`, and fails closed when no worker is configured.
 *
 * Each space in the summary says what its loads cover (`loadBasis`) and names
 * the values EnergyPlus did not report (`unavailable`) instead of filling them
 * in. Only coil-side loads with outdoor air are proposed for writeback; the
 * spaces left out are listed in `writebackSkipped` with the reason.
 */
export function createEnergyPlusAnalysisHandler(config: EnergyPlusAnalysisHandlerConfig = {}): AnalysisEngineHandler {
  return {
    engine: ENERGYPLUS_NATIVE_ENGINE,
    async execute(ctx: AnalysisEngineContext): Promise<ScriptAnalysisResult> {
      const { request, model, dryRun } = ctx;
      const dynamic = config.resolveWorker?.();
      const workerUrl = (dynamic?.workerUrl ?? config.workerUrl ?? "").trim();
      const workerApiKey = (dynamic?.workerApiKey ?? config.workerApiKey ?? "").trim();

      if (!workerUrl) {
        return {
          engine: ENERGYPLUS_NATIVE_ENGINE,
          ...(request.label ? { label: request.label } : {}),
          status: "failed",
          error:
            "No EnergyPlus thermal worker is configured (set MUTINYBIM_THERMAL_WORKER_URL and optional MUTINYBIM_THERMAL_WORKER_API_KEY). Refusing to fabricate simulation results.",
        };
      }

      const opts = request.options;
      const weatherId = readNonEmptyString(opts, "weatherId");
      const epwText = typeof opts?.epwText === "string" ? opts.epwText : undefined;
      const runPeriod = readRunPeriod(opts);
      const hvacMode = readHvacMode(opts);
      const hvacOptions = readHvacOptions(opts);
      const { annualRequested, annualCompileOptions, resolvedEpwText, syntheticWeatherRef } = resolveAnnualAndEpw(
        model,
        opts,
        weatherId,
        epwText,
        runPeriod,
      );
      const designDayOnly =
        typeof opts?.designDayOnly === "boolean"
          ? opts.designDayOnly
          : !annualRequested && runPeriod === undefined && !weatherId && resolvedEpwText === undefined;
      const levelIdRaw = readNonEmptyString(opts, "levelId");
      const indoorCoolingTempC = readFiniteNumber(opts, "indoorCoolingTempC");
      const indoorHeatingTempC = readFiniteNumber(opts, "indoorHeatingTempC");
      const indoorRelativeHumidity = readFiniteNumber(opts, "indoorRelativeHumidity");
      const supplyAirDeltaTC = readFiniteNumber(opts, "supplyAirDeltaTC");
      const supplyAirHeatingDeltaTC = readFiniteNumber(opts, "supplyAirHeatingDeltaTC");
      const infiltrationAch = readFiniteNumber(opts, "infiltrationAch");
      const timeoutMs = readFiniteNumber(opts, "timeoutMs") ?? config.timeoutMs;

      if (indoorRelativeHumidity !== undefined && !(indoorRelativeHumidity > 0 && indoorRelativeHumidity < 1)) {
        return {
          engine: ENERGYPLUS_NATIVE_ENGINE,
          ...(request.label ? { label: request.label } : {}),
          status: "failed",
          error: `indoorRelativeHumidity must be a fraction between 0 and 1 (0.5 is 50 %); got ${indoorRelativeHumidity}.`,
        };
      }

      const compileOptions: EpJsonCompileOptions = {
        ...(levelIdRaw ? { levelId: asElementId(levelIdRaw) } : {}),
        ...(designDayOnly === false || annualCompileOptions !== undefined ? { runWeatherFilePeriod: true } : {}),
        ...(indoorCoolingTempC !== undefined ? { coolingSetpointC: indoorCoolingTempC } : {}),
        ...(indoorHeatingTempC !== undefined ? { heatingSetpointC: indoorHeatingTempC } : {}),
        ...(hvacMode !== undefined ? { hvacMode } : {}),
        ...(hvacOptions !== undefined ? { hvacOptions } : {}),
        ...(annualCompileOptions !== undefined ? { annual: annualCompileOptions } : {}),
      };

      const rawNorth = -siteOf(model).trueNorthDeg;
      const buildingNorthAxisDeg = ((rawNorth % 360) + 360) % 360;

      const solver = new HttpThermalSolver({
        endpoint: workerUrl,
        id: "thermal.energyplus_native",
        engine: ENERGYPLUS_NATIVE_ENGINE,
        ...(workerApiKey ? { apiKey: workerApiKey } : {}),
        ...(weatherId ? { headers: { "x-weather-id": weatherId } } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(config.fetchImpl ? { fetchFn: config.fetchImpl } : {}),
      });

      const solved = await solver.solve({
        model,
        compileOptions,
        ...(resolvedEpwText !== undefined ? { epwText: resolvedEpwText } : {}),
        ...(indoorCoolingTempC !== undefined ? { indoorCoolingTempC } : {}),
        ...(indoorHeatingTempC !== undefined ? { indoorHeatingTempC } : {}),
        ...(indoorRelativeHumidity !== undefined ? { indoorRelativeHumidity } : {}),
        ...(supplyAirDeltaTC !== undefined ? { supplyAirDeltaTC } : {}),
        ...(supplyAirHeatingDeltaTC !== undefined ? { supplyAirHeatingDeltaTC } : {}),
        ...(infiltrationAch !== undefined ? { infiltrationAch } : {}),
      });

      if (solved.status !== "succeeded") {
        return {
          engine: ENERGYPLUS_NATIVE_ENGINE,
          ...(request.label ? { label: request.label } : {}),
          status: "failed",
          summary: {
            calculationMethod: ENERGYPLUS_NATIVE_ENGINE,
            engine: solved.engine,
            engineVersion: solved.engineVersion,
            inputFingerprint: solved.inputFingerprint,
            buildingNorthAxisDeg,
            ...(hvacMode !== undefined ? { hvacMode } : {}),
            ...(annualRequested ? { annual: true } : {}),
            ...(syntheticWeatherRef !== undefined ? { syntheticWeatherRef } : {}),
            durationMs: solved.durationMs,
            diagnostics: solved.diagnostics,
          },
          ...(solved.warnings.length > 0 ? { warnings: solved.warnings } : {}),
          error: solved.error ?? "EnergyPlus thermal worker run failed.",
        };
      }

      const writebackPlan = planThermalLoadWriteback(model, solved);
      // The saved air states go last: they are stamped with the inputs as the batch leaves them.
      const writebackCommands = [...writebackPlan.commands, ...unitAirStatesCommands(model, solved, { ranAt: new Date().toISOString() })];
      const wantsWriteback = request.writeback === true;

      const summary: Record<string, unknown> = {
        calculationMethod: ENERGYPLUS_NATIVE_ENGINE,
        engine: solved.engine,
        engineVersion: solved.engineVersion,
        inputFingerprint: solved.inputFingerprint,
        buildingNorthAxisDeg,
        durationMs: solved.durationMs,
        designDayOnly,
        ...(hvacMode !== undefined ? { hvacMode } : {}),
        ...(annualRequested ? { annual: true } : {}),
        ...(weatherId ? { weatherId } : {}),
        ...(syntheticWeatherRef !== undefined ? { syntheticWeatherRef } : {}),
        ...(runPeriod ? { runPeriod } : {}),
        // What the loads cover: the coil (room plus outdoor air) or the room alone. "mixed" when spaces differ.
        ...(solved.totals.loadBasis !== undefined ? { loadBasis: solved.totals.loadBasis } : {}),
        totals: solved.totals,
        sizingNote: "Totals sum individual space peaks, which can occur at different times. Native coil loads exclude sizing factors. Supply flow is from the zone sizing tables and can occur at another time.",
        spaces: solved.spaces.map((s) => ({
          spaceId: s.spaceId,
          zoneName: s.zoneName,
          calculationMethod: ENERGYPLUS_NATIVE_ENGINE,
          loadBasis: thermalLoadBasisOf(s),
          coolingSensibleW: s.coolingSensibleW,
          // null = EnergyPlus did not report it; `unavailable` says why. Never a share of the sensible load.
          coolingLatentW: s.coolingLatentW,
          coolingTotalW: s.coolingTotalW,
          heatingTotalW: s.heatingTotalW,
          supplyAirflowM3PerS: s.supplyAirflowM3PerS,
          outdoorAirM3PerS: s.outdoorAirM3PerS,
          peakCoolingConditionId: s.peakCoolingConditionId,
          peakHeatingConditionId: s.peakHeatingConditionId,
          ...(s.peakCoolingAt !== undefined ? { peakCoolingAt: s.peakCoolingAt } : {}),
          ...(s.peakHeatingAt !== undefined ? { peakHeatingAt: s.peakHeatingAt } : {}),
          ...(s.unavailable !== undefined ? { unavailable: s.unavailable } : {}),
        })),
        // Each packaged unit's coil load, published capacity, air states and unmet hours, as EnergyPlus reported them.
        ...(solved.hvacSystems ? { hvacSystems: solved.hvacSystems } : {}),
        // Which modes each unit ran in. The air states themselves are saved in the model by the writeback.
        ...(solved.unitAirStates
          ? {
              unitAirStates: solved.unitAirStates.map((u) => ({
                equipmentId: u.equipmentId,
                equipmentMark: u.equipmentMark,
                modes: u.modes,
                values: u.values.length,
                mismatches: u.mismatches.map((m) => m.message),
              })),
            }
          : {}),
        writebackRequested: wantsWriteback,
        proposedWritebackCommandCount: writebackCommands.length,
        writebackSkipped: writebackPlan.skipped,
      };

      if (!dryRun && wantsWriteback) {
        if (config.writebackExecutor && writebackCommands.length > 0) {
          const applied = await config.writebackExecutor({
            extra: ctx.extra,
            projectId: ctx.projectId,
            ...(ctx.modelId !== undefined ? { modelId: ctx.modelId } : {}),
            model,
            request,
            commands: writebackCommands,
          });
          return {
            engine: ENERGYPLUS_NATIVE_ENGINE,
            ...(request.label ? { label: request.label } : {}),
            status: "completed",
            summary,
            writebackCommands,
            writtenBackCount: applied.writtenBackCount,
            ...(applied.writtenBackRevision !== undefined ? { writtenBackRevision: applied.writtenBackRevision } : {}),
            ...(solved.warnings.length > 0 ? { warnings: solved.warnings } : {}),
          };
        }
        return {
          engine: ENERGYPLUS_NATIVE_ENGINE,
          ...(request.label ? { label: request.label } : {}),
          status: "completed",
          summary,
          writebackCommands,
          ...(solved.warnings.length > 0 ? { warnings: solved.warnings } : {}),
        };
      }

      return {
        engine: ENERGYPLUS_NATIVE_ENGINE,
        ...(request.label ? { label: request.label } : {}),
        status: "completed",
        summary,
        ...(solved.warnings.length > 0 ? { warnings: solved.warnings } : {}),
      };
    },
  };
}

/** Register the built-in `"energyplus_native"` thermal handler into a mutable engine handler registry. */
export function registerDefaultThermalAnalysisHandler(
  registry: Map<string, AnalysisEngineHandler>,
  config: EnergyPlusAnalysisHandlerConfig = {},
): Map<string, AnalysisEngineHandler> {
  const handler = createEnergyPlusAnalysisHandler(config);
  registry.set(handler.engine.toLowerCase(), handler);
  return registry;
}

/**
 * Create an engine-agnostic `ScriptAnalysisRunner` backed by a registry of
 * `AnalysisEngineHandler` implementations. Unregistered engines and handler
 * exceptions fail cleanly per-request without fabricating results.
 */
export function createAnalysisRunner(
  handlers: readonly AnalysisEngineHandler[] | ReadonlyMap<string, AnalysisEngineHandler>,
): ScriptAnalysisRunner {
  const byEngine = new Map<string, AnalysisEngineHandler>();
  if (!isReadonlyArray(handlers)) {
    for (const [key, handler] of handlers.entries()) {
      const normalized = String(key).trim().toLowerCase();
      if (normalized) byEngine.set(normalized, handler);
    }
  } else {
    for (const handler of handlers) {
      const normalized = handler.engine.trim().toLowerCase();
      if (normalized) byEngine.set(normalized, handler);
    }
  }
  const registeredEngines = [...byEngine.values()].map((h) => h.engine);

  return async ({ extra, projectId, modelId, model, requests, dryRun }): Promise<readonly ScriptAnalysisResult[]> => {
    const results: ScriptAnalysisResult[] = [];
    for (const request of requests) {
      const key = request.engine.trim().toLowerCase();
      const handler = byEngine.get(key);
      if (!handler) {
        results.push({
          engine: request.engine,
          ...(request.label ? { label: request.label } : {}),
          status: "failed",
          error: `No analysis engine handler registered for "${request.engine}". Registered engines: ${registeredEngines.join(", ") || "none"}.`,
        });
        continue;
      }
      try {
        const res = await handler.execute({
          extra,
          projectId,
          ...(modelId !== undefined ? { modelId } : {}),
          model,
          request,
          dryRun,
        });
        results.push(res);
      } catch (err) {
        results.push({
          engine: request.engine,
          ...(request.label ? { label: request.label } : {}),
          status: "failed",
          error: `Analysis engine "${request.engine}" threw an error: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
    return results;
  };
}

/** Convenience factory creating a `ScriptAnalysisRunner` with the default `"energyplus_native"` handler registered. */
export function createDefaultThermalAnalysisRunner(config: EnergyPlusAnalysisHandlerConfig = {}): ScriptAnalysisRunner {
  const registry = new Map<string, AnalysisEngineHandler>();
  registerDefaultThermalAnalysisHandler(registry, config);
  return createAnalysisRunner(registry);
}
