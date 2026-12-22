// SPDX-License-Identifier: Apache-2.0

import type { ElementId } from "@permitzip/bim-kernel";
import { compileModelToEpJson } from "../epjson/compiler";
import { validateEpJsonDocument } from "../epjson/schema-check";
import {
  computeThermalInputFingerprint,
  solveCompileOptions,
  sumThermalSpaceLoads,
  type ThermalAnalysisDiagnostic,
  type ThermalSolveRequest,
  type ThermalSolveResult,
  type ThermalSolver,
} from "./types";
import { nativeDesignDayReceipt, thermalDesignDayBasis } from "./native-design-day";
import { parseEnergyPlusSummaryOutput } from "./wasm-worker";

/**
 * Stateless HTTP worker client for native "EnergyPlus version 26.x" software
 * containers (AWS Lambda Container Image, Cloud Run, or local Docker worker).
 *
 * Environment-agnostic: uses standard `fetch` (or an injected `fetchFn`) and
 * `AbortController` with zero Node-only imports.
 */

export interface HttpThermalSolverOptions {
  /** Base worker endpoint (e.g. `"https://thermal-worker.example.com"`). Requests POST to `${endpoint}/v1/run`. */
  readonly endpoint: string;
  readonly id?: string;
  readonly engine?: string;
  readonly engineVersion?: string;
  /** Optional Bearer token sent in `Authorization`. */
  readonly apiKey?: string;
  /** Optional additional HTTP headers. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Request timeout in milliseconds (default 120_000 ms). */
  readonly timeoutMs?: number;
  /** Injectable Fetch implementation for tests or custom transports. */
  readonly fetchFn?: typeof fetch;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export class HttpThermalSolver implements ThermalSolver {
  readonly id: string;
  readonly engine: string;
  readonly engineVersion: string;
  private readonly endpoint: string;
  private readonly apiKey?: string;
  private readonly headers?: Readonly<Record<string, string>>;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: HttpThermalSolverOptions) {
    const trimmed = options.endpoint.trim().replace(/\/+$/, "");
    if (!trimmed) throw new Error("HttpThermalSolver requires a non-empty endpoint URL.");
    this.endpoint = trimmed;
    this.id = options.id ?? "thermal.http";
    this.engine = options.engine ?? "energyplus_http";
    this.engineVersion = options.engineVersion ?? "26.1";
    this.apiKey = options.apiKey;
    this.headers = options.headers;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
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

    const receiptBasis = request.epwText === undefined ? thermalDesignDayBasis(request.model, compiled) : undefined;

    const controller = new AbortController();
    const onExternalAbort = (): void => controller.abort();
    if (request.signal) {
      if (request.signal.aborted) {
        return {
          engine: this.engine,
          engineVersion: this.engineVersion,
          status: "failed",
          inputFingerprint,
          watchedElementIds: compiled.watchedElementIds,
          spaces: [],
          totals: sumThermalSpaceLoads([], floorAreaBySpace),
          warnings: compiled.warnings,
          diagnostics: [{ code: "aborted", severity: "error", message: "HTTP thermal request aborted before dispatch." }],
          durationMs: Math.max(0, Date.now() - startMs),
          error: "Aborted",
        };
      }
      request.signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const reqHeaders: Record<string, string> = {
        "content-type": "application/json",
        ...(this.headers ?? {}),
      };
      if (this.apiKey) reqHeaders.authorization = `Bearer ${this.apiKey}`;

      const body = JSON.stringify({
        epJson: compiled.epJson,
        ...(request.epwText !== undefined ? { epw: request.epwText } : {}),
        options: {
          inputFingerprint,
          indoorCoolingTempC: request.indoorCoolingTempC,
          indoorHeatingTempC: request.indoorHeatingTempC,
          indoorRelativeHumidity: request.indoorRelativeHumidity,
          supplyAirDeltaTC: request.supplyAirDeltaTC,
          supplyAirHeatingDeltaTC: request.supplyAirHeatingDeltaTC,
          infiltrationAch: compiled.infiltrationAch,
        },
      });

      const response = await this.fetchFn(`${this.endpoint}/v1/run`, {
        method: "POST",
        headers: reqHeaders,
        body,
        signal: controller.signal,
      });

      if (!response.ok) {
        let detail = "";
        try {
          detail = (await response.text()).trim().slice(0, 500);
        } catch {
          // ignore body read error
        }
        const message = `Thermal worker HTTP ${response.status}${detail ? `: ${detail}` : ""}`;
        return {
          engine: this.engine,
          engineVersion: this.engineVersion,
          status: "failed",
          inputFingerprint,
          watchedElementIds: compiled.watchedElementIds,
          spaces: [],
          totals: sumThermalSpaceLoads([], floorAreaBySpace),
          warnings: compiled.warnings,
          diagnostics: [{ code: "http_error", severity: "error", message }],
          durationMs: Math.max(0, Date.now() - startMs),
          error: message,
        };
      }

      const payload: unknown = await response.json();
      const diagnostics: ThermalAnalysisDiagnostic[] = [];
      let summarySource: unknown = payload;
      let tabularCsv: string | undefined;
      let variablesEso: string | undefined;
      let remoteVersion = this.engineVersion;
      const remoteWarnings: string[] = [];

      if (isPlainRecord(payload)) {
        if (typeof payload.engineVersion === "string") remoteVersion = payload.engineVersion;
        if (Array.isArray(payload.warnings)) {
          for (const w of payload.warnings) if (typeof w === "string") remoteWarnings.push(w);
        }
        if (typeof payload.tabularCsv === "string") tabularCsv = payload.tabularCsv;
        if (typeof payload.variablesEso === "string") variablesEso = payload.variablesEso;
        if (payload.summaryJson !== undefined) summarySource = payload.summaryJson;
        if (payload.status === "failed" || typeof payload.error === "string") {
          const msg = typeof payload.error === "string" ? payload.error : "Thermal worker reported failure.";
          return {
            engine: this.engine,
            engineVersion: remoteVersion,
            status: "failed",
            inputFingerprint,
            watchedElementIds: compiled.watchedElementIds,
            spaces: [],
            totals: sumThermalSpaceLoads([], floorAreaBySpace),
            warnings: [...compiled.warnings, ...remoteWarnings],
            diagnostics: [{ code: "worker_failed", severity: "error", message: msg }],
            durationMs: Math.max(0, Date.now() - startMs),
            error: msg,
          };
        }
      }

      const nativeReceipt = receiptBasis && isPlainRecord(payload) && payload.engine === "energyplus_native" && payload.status === "succeeded"
        ? nativeDesignDayReceipt(receiptBasis, {
          ...(typeof payload.inputDigest === "string" ? { inputDigest: payload.inputDigest } : {}),
          ...(payload.runMode === "design_day" || payload.runMode === "weather_file" ? { runMode: payload.runMode } : {}),
          ...(typeof payload.engineVersion === "string" ? { engineVersion: payload.engineVersion } : {}),
          ...(typeof payload.errText === "string" ? { errText: payload.errText } : {}),
          ...(tabularCsv !== undefined ? { tabularCsv } : {}),
        })
        : undefined;
      const parsed = parseEnergyPlusSummaryOutput(compiled, summarySource, tabularCsv, variablesEso);
      return {
        engine: this.engine,
        engineVersion: remoteVersion,
        status: "succeeded",
        inputFingerprint,
        watchedElementIds: compiled.watchedElementIds,
        spaces: parsed.spaces,
        ...(nativeReceipt ? { nativeDesignDayReceipt: nativeReceipt } : {}),
        totals: sumThermalSpaceLoads(parsed.spaces, floorAreaBySpace),
        ...(parsed.hvacSystems.length > 0 ? { hvacSystems: parsed.hvacSystems } : {}),
        ...(parsed.unitAirStates.length > 0 ? { unitAirStates: parsed.unitAirStates } : {}),
        // What the loads cover comes first: hosts show only the first warnings of a long list.
        warnings: [...parsed.warnings, ...compiled.warnings, ...remoteWarnings],
        diagnostics,
        durationMs: Math.max(0, Date.now() - startMs),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isAbort = controller.signal.aborted;
      return {
        engine: this.engine,
        engineVersion: this.engineVersion,
        status: "failed",
        inputFingerprint,
        watchedElementIds: compiled.watchedElementIds,
        spaces: [],
        totals: sumThermalSpaceLoads([], floorAreaBySpace),
        warnings: compiled.warnings,
        diagnostics: [{ code: isAbort ? "timeout_or_abort" : "network_error", severity: "error", message }],
        durationMs: Math.max(0, Date.now() - startMs),
        error: message,
      };
    } finally {
      clearTimeout(timer);
      if (request.signal) request.signal.removeEventListener("abort", onExternalAbort);
    }
  }
}
