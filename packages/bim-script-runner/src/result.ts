import { z } from "zod";
import { type PackSet } from "@permitzip/bim-kernel/packs";
import { DISCOVERY_CAPS, DISCOVERY_LIMIT, type RunnerLimits, type DiscoveryRequest, type ScriptRunRequest, ScriptOutputError, parseScriptOutput, scriptRefusalSchema, type ScriptRunResult } from "@permitzip/bim-script";
import { scriptManifestSchema } from "@permitzip/bim-library";
import type { ScriptRunnerRequestFile } from "./protocol";

/**
 * The runner's one JSON line, as a host reads it back. Nothing the runner
 * prints is trusted as is: the shape is checked here and the output is
 * re-parsed with the kit's `parseScriptOutput`.
 */
const stopped = z.object({ ok: z.literal(false), message: z.string().max(4000), ms: z.number().min(0) });

export const RUNNER_RESULT_SCHEMA = z.union([
  z.object({ ok: z.literal(true), output: z.unknown(), manifest: z.unknown().optional(), bytes: z.number().int().min(0), ms: z.number().min(0) }),
  stopped.extend({ manifest: scriptManifestSchema.optional(), code: z.enum(["cap_memory", "cap_time", "cap_output", "script_error", "runner_error"]) }),
  stopped.extend({ code: z.literal("step_refused"), ...scriptRefusalSchema.shape }),
]);

export type RunnerResultLine = z.infer<typeof RUNNER_RESULT_SCHEMA>;

/** A checked runner line as the kit's run result: the output re-parsed, the manifest kept only when it is one. */
export function toScriptRunResult(line: RunnerResultLine, ms: () => number, packs?: PackSet | null): ScriptRunResult {
  if (!line.ok) return line;
  const manifest = scriptManifestSchema.safeParse(line.manifest);
  try {
    return { ok: true, output: parseScriptOutput(line.output, packs), bytes: line.bytes, ms: line.ms, ...(manifest.success ? { manifest: manifest.data } : {}) };
  } catch (err) {
    if (err instanceof ScriptOutputError) return { ok: false, code: "script_error", message: err.message, ms: ms() };
    throw err;
  }
}

/** A host may lower any of the lookup caps. */
export function discoveryLimits(limits: RunnerLimits): RunnerLimits {
  return {
    memoryMb: Math.min(limits.memoryMb, DISCOVERY_CAPS.memoryMb),
    wallMs: Math.min(limits.wallMs, DISCOVERY_CAPS.wallMs),
    outputBytes: Math.min(limits.outputBytes, DISCOVERY_CAPS.outputBytes),
  };
}

export function requestFileFor(request: ScriptRunRequest | DiscoveryRequest, limits: RunnerLimits): ScriptRunnerRequestFile & { limits: RunnerLimits } {
  if ("discover" in request) {
    const { discover, offset, addOns } = request;
    return { v: 1, limits: discoveryLimits(limits), run: { discover, offset, addOns } };
  }
  const { source, scriptHash, values, slice } = request;
  return { v: 1, limits, run: { source, scriptHash, values, slice } };
}

/** Only a bounded JSON page can come back from a discovery job. */
export function toDiscoveryResult(line: RunnerResultLine): ScriptRunResult {
  if (!line.ok) return line;
  const { output, ms, bytes } = line;
  if (typeof output === "string" && output.length <= DISCOVERY_LIMIT) {
    try {
      const page: unknown = JSON.parse(output);
      if (page && typeof page === "object" && "result" in page) return { ok: true, output, ms, bytes };
    } catch {
      // Reject malformed output just like a missing result.
    }
  }
  return { ok: false, code: "runner_error", message: "Invalid discovery response.", ms };
}
