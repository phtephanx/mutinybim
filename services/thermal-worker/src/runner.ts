// SPDX-License-Identifier: Apache-2.0

import { execFile as nodeExecFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Stateless headless execution helper for "EnergyPlus version 26.1.0" software
 * (permitzip/mutinybim#306).
 *
 * Writes `in.epJSON` (and optional `in.epw`) to an isolated temporary directory,
 * runs the native `energyplus` CLI with a strict timeout, parses tabular JSON/CSV
 * summary output plus `.err` diagnostics, returns the report-variable time series
 * (`eplusout.eso`) when the run wrote one, and removes the temporary directory in
 * a `finally` block.
 */

export const DEFAULT_ENERGYPLUS_BIN = "energyplus";
export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_TIMEOUT_MS = 300_000;
export const DEFAULT_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
export const VERSION_CHECK_TIMEOUT_MS = 5_000;
/**
 * Largest `eplusout.eso` the worker returns. A design-day run writes about
 * 45 KB per zone (six rates, three design days, four timesteps an hour), so
 * the default covers about 90 zones and keeps the response under a 6 MB
 * function-response limit. Raise it with `THERMAL_WORKER_MAX_ESO_BYTES`.
 */
export const DEFAULT_MAX_ESO_BYTES = 4 * 1024 * 1024;

export interface ThermalWorkerRunOptions {
  readonly inputFingerprint?: string;
  readonly indoorCoolingTempC?: number;
  readonly indoorHeatingTempC?: number;
  readonly indoorRelativeHumidity?: number;
  readonly supplyAirDeltaTC?: number;
  readonly supplyAirHeatingDeltaTC?: number;
  readonly infiltrationAch?: number;
  /** Force `--design-day` even when an EPW weather file is provided. */
  readonly designDayOnly?: boolean;
  /** Per-request timeout override in milliseconds (clamped to `maxTimeoutMs`). */
  readonly timeoutMs?: number;
}

/**
 * Payload sent to `POST /v1/run` by `HttpThermalSolver` in `@permitzip/bim-pack-thermal`.
 */
export interface ThermalWorkerRunRequest {
  readonly epJson: Record<string, unknown>;
  readonly epw?: string;
  readonly options?: ThermalWorkerRunOptions;
}

export type ThermalWorkerErrorCode =
  | "invalid_request"
  | "energyplus_unavailable"
  | "simulation_failed"
  | "timeout"
  | "aborted"
  | "output_missing";

/**
 * Response returned by `runEnergyPlusEpJson` and `POST /v1/run`, directly consumable
 * by `HttpThermalSolver` and `parseEnergyPlusSummaryOutput`.
 */
export interface ThermalWorkerRunResponse {
  readonly ok: boolean;
  readonly status: "succeeded" | "failed";
  readonly engine: "energyplus_native";
  readonly engineVersion: string;
  /** SHA-256 of exact UTF-8 epJSON bytes written for this invocation. */
  readonly inputDigest?: string;
  readonly runMode?: "design_day" | "weather_file";
  readonly summaryJson?: unknown;
  readonly tabularCsv?: string;
  /**
   * Text of `eplusout.eso`, present only when the document asked for report
   * variables (`Output:Variable`) and the file is within the size limit. The
   * caller reads the ideal-loads coil and outdoor-air rates from it; without
   * it a design-day result is the room's sensible load only.
   */
  readonly variablesEso?: string;
  readonly errText?: string;
  readonly durationMs: number;
  readonly warnings: readonly string[];
  readonly exitCode?: number;
  readonly code?: ThermalWorkerErrorCode;
  readonly error?: string;
}

export interface EnergyPlusBinaryInfo {
  readonly available: boolean;
  readonly binary: string;
  readonly version?: string;
  readonly rawVersionOutput?: string;
  /**
   * Engine identifier for hosts (such as `bim-devserver`):
   * `"energyplus_native"` when the binary is available, or
   * `"ashrae_design_day_reference"` fallback when absent.
   */
  readonly recommendedEngine: "energyplus_native" | "ashrae_design_day_reference";
  readonly error?: string;
}

export interface ExecFileCallOptions {
  readonly cwd?: string;
  readonly timeout?: number;
  readonly maxBuffer?: number;
  readonly signal?: AbortSignal;
}

export interface ExecFileResult {
  readonly stdout: string;
  readonly stderr: string;
}

export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: ExecFileCallOptions,
) => Promise<ExecFileResult>;

export interface EnergyPlusRunnerOptions {
  /** Override the EnergyPlus binary path (default `process.env.ENERGYPLUS_BIN ?? "energyplus"`). */
  readonly energyPlusBin?: string;
  /** Execution timeout in milliseconds (default `60_000`). */
  readonly timeoutMs?: number;
  /** Upper bound for per-request timeout overrides (default `300_000`). */
  readonly maxTimeoutMs?: number;
  /** Base directory for isolated `mkdtemp` run directories (default `process.env.THERMAL_WORKER_TMPDIR ?? os.tmpdir()`). */
  readonly tmpBaseDir?: string;
  /** Optional AbortSignal to cancel the subprocess. */
  readonly signal?: AbortSignal;
  /** Injectable `execFile` implementation for unit tests or custom runners. */
  readonly execFileFn?: ExecFileFn;
  /** Skip the `--version` pre-flight check (ENOENT is still detected on execution). */
  readonly skipVersionCheck?: boolean;
  /** Largest `eplusout.eso` returned, in bytes (default `process.env.THERMAL_WORKER_MAX_ESO_BYTES ?? 4 MiB`). */
  readonly maxEsoBytes?: number;
}

export interface ParsedEnergyPlusErrLog {
  readonly warnings: readonly string[];
  readonly severeErrors: readonly string[];
  readonly fatalErrors: readonly string[];
  readonly programVersion?: string;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Default Node `child_process.execFile` wrapper returning UTF-8 stdout/stderr.
 */
export const defaultExecFile: ExecFileFn = (file, args, options) =>
  new Promise<ExecFileResult>((resolve, reject) => {
    nodeExecFile(
      file,
      [...args],
      {
        cwd: options.cwd,
        timeout: options.timeout,
        maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER_BYTES,
        signal: options.signal,
        encoding: "utf8",
      },
      (err, stdout, stderr) => {
        if (err) {
          const enriched = err as NodeJS.ErrnoException & {
            stdout?: string;
            stderr?: string;
            killed?: boolean;
            signal?: NodeJS.Signals | null;
          };
          if (typeof stdout === "string" && enriched.stdout === undefined) enriched.stdout = stdout;
          if (typeof stderr === "string" && enriched.stderr === undefined) enriched.stderr = stderr;
          reject(enriched);
          return;
        }
        resolve({
          stdout: typeof stdout === "string" ? stdout : String(stdout ?? ""),
          stderr: typeof stderr === "string" ? stderr : String(stderr ?? ""),
        });
      },
    );
  });

/**
 * Resolve the configured EnergyPlus binary name or path.
 */
export function resolveEnergyPlusBin(customBin?: string): string {
  const candidate = (customBin ?? process.env.ENERGYPLUS_BIN ?? DEFAULT_ENERGYPLUS_BIN).trim();
  return candidate.length > 0 ? candidate : DEFAULT_ENERGYPLUS_BIN;
}

/**
 * Parse a semantic version string from `energyplus --version` output or an `.err` header.
 *
 * Examples:
 * - `"EnergyPlus, Version 26.1.0-6f2e40d102"` -> `"26.1.0"`
 * - `"Program Version,EnergyPlus, Version 26.1.0-6f2e40d102, YMD=..."` -> `"26.1.0"`
 */
export function parseEnergyPlusVersion(output: string): string | undefined {
  const match = output.match(/Version\s+(\d+\.\d+\.\d+)/i) ?? output.match(/\b(\d+\.\d+\.\d+)\b/);
  return match?.[1];
}

/**
 * Extract warnings, severe errors, fatal errors, and program version from an EnergyPlus `.err` log.
 */
export function parseEnergyPlusErrLog(errText: string): ParsedEnergyPlusErrLog {
  const warnings: string[] = [];
  const severeErrors: string[] = [];
  const fatalErrors: string[] = [];
  let programVersion: string | undefined;
  let lastTarget: string[] | null = null;

  for (const rawLine of errText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (!programVersion && /^Program Version,/i.test(line)) {
      programVersion = parseEnergyPlusVersion(line);
      lastTarget = null;
      continue;
    }

    const warnMatch = line.match(/^\*\*\s*Warning\s*\*\*\s*(.+)$/i);
    if (warnMatch?.[1]) {
      warnings.push(warnMatch[1].trim());
      lastTarget = warnings;
      continue;
    }

    const severeMatch = line.match(/^\*\*\s*Severe\s*\*\*\s*(.+)$/i);
    if (severeMatch?.[1]) {
      severeErrors.push(severeMatch[1].trim());
      lastTarget = severeErrors;
      continue;
    }

    const fatalMatch = line.match(/^\*\*\s*Fatal\s*\*\*\s*(.+)$/i);
    if (fatalMatch?.[1]) {
      fatalErrors.push(fatalMatch[1].trim());
      lastTarget = fatalErrors;
      continue;
    }

    const contMatch = line.match(/^\*\*\s*~~~\s*\*\*\s*(.+)$/);
    if (contMatch?.[1] && lastTarget && lastTarget.length > 0) {
      lastTarget[lastTarget.length - 1] = `${lastTarget[lastTarget.length - 1]} ${contMatch[1].trim()}`;
      continue;
    }

    lastTarget = null;
  }

  return { warnings, severeErrors, fatalErrors, programVersion };
}

/**
 * Detect whether the native "EnergyPlus version 26.x" software binary is installed
 * and runnable on this host.
 *
 * Hosts such as `bim-devserver` can call this to choose between native execution
 * (`"energyplus_native"`) and the built-in ASHRAE design-day fallback
 * (`"ashrae_design_day_reference"`).
 */
export async function detectEnergyPlusBinary(
  customBin?: string,
  opts?: { readonly execFileFn?: ExecFileFn; readonly timeoutMs?: number },
): Promise<EnergyPlusBinaryInfo> {
  const binary = resolveEnergyPlusBin(customBin);
  const execFileFn = opts?.execFileFn ?? defaultExecFile;
  try {
    const { stdout, stderr } = await execFileFn(binary, ["--version"], {
      timeout: opts?.timeoutMs ?? VERSION_CHECK_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    });
    const combined = `${stdout}\n${stderr}`.trim();
    const firstLine = combined.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? "";
    const version = parseEnergyPlusVersion(combined);
    return {
      available: true,
      binary,
      ...(version ? { version } : {}),
      ...(firstLine ? { rawVersionOutput: firstLine } : {}),
      recommendedEngine: "energyplus_native",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      available: false,
      binary,
      recommendedEngine: "ashrae_design_day_reference",
      error: message,
    };
  }
}

async function readOptionalUtf8(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT") return undefined;
    throw err;
  }
}

function resolveMaxEsoBytes(custom?: number): number {
  if (typeof custom === "number" && Number.isFinite(custom) && custom >= 0) return Math.floor(custom);
  const fromEnv = Number((process.env.THERMAL_WORKER_MAX_ESO_BYTES ?? "").trim() || Number.NaN);
  return Number.isFinite(fromEnv) && fromEnv >= 0 ? Math.floor(fromEnv) : DEFAULT_MAX_ESO_BYTES;
}

/**
 * Whether the document asks EnergyPlus for report variables. Only then is
 * `eplusout.eso` part of the answer; without them the file holds no series.
 */
function requestsReportVariables(epJson: Record<string, unknown>): boolean {
  const variables = epJson["Output:Variable"];
  return isPlainRecord(variables) && Object.keys(variables).length > 0;
}

/** `eplusout.eso` when the run wrote one within the size limit; otherwise the reason it is left out. */
async function readReportVariables(
  filePath: string,
  maxBytes: number,
): Promise<{ readonly text?: string; readonly warning?: string }> {
  let sizeBytes: number;
  try {
    sizeBytes = (await stat(filePath)).size;
  } catch (err) {
    if ((err as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return { warning: "EnergyPlus wrote no eplusout.eso although the document asked for report variables; coil and outdoor-air loads are not returned." };
    }
    throw err;
  }
  if (sizeBytes > maxBytes) {
    return {
      warning: `eplusout.eso is ${sizeBytes} bytes, over the ${maxBytes}-byte limit (THERMAL_WORKER_MAX_ESO_BYTES); it is not returned, so coil and outdoor-air loads are not returned.`,
    };
  }
  const text = await readOptionalUtf8(filePath);
  return text !== undefined && text.trim().length > 0 ? { text } : {};
}

interface ExecErrorLike extends Error {
  code?: string | number;
  killed?: boolean;
  signal?: string | null;
  stdout?: string;
  stderr?: string;
}

function classifyExecFailure(
  err: unknown,
  signal?: AbortSignal,
): { readonly code: ThermalWorkerErrorCode; readonly exitCode?: number; readonly message: string } {
  const e = err as ExecErrorLike | undefined;
  const rawMessage = e instanceof Error ? e.message : String(err);

  if (signal?.aborted || e?.code === "ABORT_ERR" || e?.name === "AbortError") {
    return { code: "aborted", message: "EnergyPlus simulation aborted." };
  }
  if (e?.code === "ENOENT") {
    return { code: "energyplus_unavailable", message: `EnergyPlus binary not found: ${rawMessage}` };
  }
  if (e?.killed || e?.code === "ETIMEDOUT" || e?.signal === "SIGTERM" || e?.signal === "SIGKILL") {
    return { code: "timeout", message: `EnergyPlus simulation timed out: ${rawMessage}` };
  }
  const exitCode = typeof e?.code === "number" ? e.code : 1;
  const stderrSnippet = typeof e?.stderr === "string" && e.stderr.trim().length > 0 ? e.stderr.trim().slice(0, 500) : "";
  return {
    code: "simulation_failed",
    exitCode,
    message: stderrSnippet || rawMessage || `EnergyPlus exited with code ${exitCode}.`,
  };
}

/**
 * Execute an epJSON simulation using the native "EnergyPlus version 26.1.0" software CLI
 * inside an isolated temporary working directory.
 */
export async function runEnergyPlusEpJson(
  req: ThermalWorkerRunRequest,
  opts?: EnergyPlusRunnerOptions,
): Promise<ThermalWorkerRunResponse> {
  const startMs = Date.now();
  const elapsed = (): number => Math.max(0, Date.now() - startMs);

  if (!isPlainRecord(req) || !isPlainRecord(req.epJson)) {
    return {
      ok: false,
      status: "failed",
      engine: "energyplus_native",
      engineVersion: "unknown",
      durationMs: elapsed(),
      warnings: [],
      code: "invalid_request",
      error: "Request must include an `epJson` object.",
    };
  }

  if (req.epw !== undefined && typeof req.epw !== "string") {
    return {
      ok: false,
      status: "failed",
      engine: "energyplus_native",
      engineVersion: "unknown",
      durationMs: elapsed(),
      warnings: [],
      code: "invalid_request",
      error: "Optional `epw` field must be a string.",
    };
  }

  const execFileFn = opts?.execFileFn ?? defaultExecFile;
  const binary = resolveEnergyPlusBin(opts?.energyPlusBin);
  let detectedVersion: string | undefined;

  if (!opts?.skipVersionCheck) {
    const probe = await detectEnergyPlusBinary(binary, { execFileFn });
    if (!probe.available) {
      return {
        ok: false,
        status: "failed",
        engine: "energyplus_native",
        engineVersion: "unavailable",
        durationMs: elapsed(),
        warnings: [],
        code: "energyplus_unavailable",
        error: `EnergyPlus binary "${binary}" is not installed or not executable (${probe.error ?? "unavailable"}).`,
      };
    }
    detectedVersion = probe.version;
  }

  if (opts?.signal?.aborted) {
    return {
      ok: false,
      status: "failed",
      engine: "energyplus_native",
      engineVersion: detectedVersion ?? "26.1.0",
      durationMs: elapsed(),
      warnings: [],
      code: "aborted",
      error: "EnergyPlus simulation aborted before launch.",
    };
  }

  const maxTimeoutMs = Math.max(1_000, opts?.maxTimeoutMs ?? DEFAULT_MAX_TIMEOUT_MS);
  const requestedTimeout =
    typeof req.options?.timeoutMs === "number" && Number.isFinite(req.options.timeoutMs) && req.options.timeoutMs > 0
      ? req.options.timeoutMs
      : (opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const effectiveTimeoutMs = Math.min(Math.max(1_000, Math.round(requestedTimeout)), maxTimeoutMs);

  const tmpBaseDir = (opts?.tmpBaseDir ?? process.env.THERMAL_WORKER_TMPDIR ?? tmpdir()).trim() || tmpdir();
  const workDir = await mkdtemp(join(tmpBaseDir, "mutinybim-ep-"));

  try {
    const epJsonPath = join(workDir, "in.epJSON");
    const inputBytes = Buffer.from(`${JSON.stringify(req.epJson, null, 2)}\n`, "utf8");
    await writeFile(epJsonPath, inputBytes);

    const hasEpw = typeof req.epw === "string" && req.epw.trim().length > 0;
    const epwPath = join(workDir, "in.epw");
    if (hasEpw) {
      await writeFile(epwPath, req.epw!, "utf8");
    }

    const args: string[] = [];
    const designDayOnly = !hasEpw || req.options?.designDayOnly === true;
    if (designDayOnly) {
      args.push("--design-day");
    }
    if (hasEpw) {
      args.push("-w", epwPath);
    }
    args.push("--output-directory", workDir, "--output-prefix", "eplus", epJsonPath);

    let execFailure: { readonly code: ThermalWorkerErrorCode; readonly exitCode?: number; readonly message: string } | null = null;
    try {
      await execFileFn(binary, args, {
        cwd: workDir,
        timeout: effectiveTimeoutMs,
        maxBuffer: DEFAULT_MAX_BUFFER_BYTES,
        signal: opts?.signal,
      });
    } catch (err) {
      execFailure = classifyExecFailure(err, opts?.signal);
    }

    const errText = await readOptionalUtf8(join(workDir, "eplusout.err"));
    const parsedErr = errText ? parseEnergyPlusErrLog(errText) : { warnings: [], severeErrors: [], fatalErrors: [] };

    const rawJsonText =
      (await readOptionalUtf8(join(workDir, "eplustbl.json"))) ??
      (await readOptionalUtf8(join(workDir, "eplusout_tabular.json")));
    const tabularCsv = await readOptionalUtf8(join(workDir, "eplustbl.csv"));

    const warnings: string[] = [
      ...parsedErr.warnings,
      ...parsedErr.severeErrors.map((s) => `Severe: ${s}`),
    ];

    let summaryJson: unknown;
    if (rawJsonText !== undefined && rawJsonText.trim().length > 0) {
      try {
        summaryJson = JSON.parse(rawJsonText);
      } catch (parseErr) {
        warnings.push(`Failed to parse EnergyPlus JSON summary output: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`);
      }
    }

    const engineVersion = detectedVersion ?? parsedErr.programVersion ?? "26.1.0";

    if (execFailure || parsedErr.fatalErrors.length > 0) {
      const fatalMsg = parsedErr.fatalErrors[0] ?? parsedErr.severeErrors[0];
      const error = fatalMsg
        ? execFailure
          ? `${fatalMsg} (${execFailure.message})`
          : fatalMsg
        : (execFailure?.message ?? "EnergyPlus simulation failed.");
      return {
        ok: false,
        status: "failed",
        engine: "energyplus_native",
        engineVersion,
        ...(summaryJson !== undefined ? { summaryJson } : {}),
        ...(tabularCsv !== undefined ? { tabularCsv } : {}),
        ...(errText !== undefined ? { errText } : {}),
        durationMs: elapsed(),
        warnings,
        exitCode: execFailure?.exitCode ?? 1,
        code: execFailure?.code ?? "simulation_failed",
        error,
      };
    }

    if (summaryJson === undefined && (tabularCsv === undefined || tabularCsv.trim().length === 0)) {
      return {
        ok: false,
        status: "failed",
        engine: "energyplus_native",
        engineVersion,
        ...(errText !== undefined ? { errText } : {}),
        durationMs: elapsed(),
        warnings,
        exitCode: 0,
        code: "output_missing",
        error: "EnergyPlus completed without producing eplustbl.json or eplustbl.csv.",
      };
    }

    let variablesEso: string | undefined;
    if (requestsReportVariables(req.epJson)) {
      const series = await readReportVariables(join(workDir, "eplusout.eso"), resolveMaxEsoBytes(opts?.maxEsoBytes));
      variablesEso = series.text;
      if (series.warning) warnings.push(series.warning);
    }

    return {
      ok: true,
      status: "succeeded",
      inputDigest: "sha256:" + createHash("sha256").update(inputBytes).digest("hex"),
      runMode: designDayOnly ? "design_day" : "weather_file",
      engine: "energyplus_native",
      engineVersion,
      ...(summaryJson !== undefined ? { summaryJson } : {}),
      ...(tabularCsv !== undefined ? { tabularCsv } : {}),
      ...(variablesEso !== undefined ? { variablesEso } : {}),
      ...(errText !== undefined ? { errText } : {}),
      durationMs: elapsed(),
      warnings,
      exitCode: 0,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
