import type { DiscoveryRequest, ScriptRunRequest, ScriptRunResult, ScriptRunner } from "@permitzip/bim-script";
import { ScriptRunQueue, type ScriptSandbox, type SandboxAvailability } from "@permitzip/bim-script-runner";
export { ScriptRunQueue, ScriptSandbox, DEFAULT_RUNNER_DIR, sandboxArgs, limitArgs, probeProblem, type SandboxAvailability, type ScriptSandboxOptions } from "@permitzip/bim-script-runner";

/** Where and whether this server runs scripts, as the tool server uses it. */
export interface HostedScripts {
  /** Only a sealed runner accepts interactive editor source. */
  readonly sealed?: true;
  /** Where scripts run, in bim_run_script's description. */
  readonly where: string;
  availability(): Promise<SandboxAvailability>;
  discover?(userId: string, request: DiscoveryRequest): Promise<ScriptRunResult>;
  run(userId: string, request: ScriptRunRequest): Promise<ScriptRunResult>;
}

export const SEALED_WHERE = "in this server's sealed script box (no network, nothing but the model slice it reads; 1 GB, 30 s, 2 MB)";

export function sealedScripts(sandbox: ScriptSandbox): HostedScripts {
  return { sealed: true, where: SEALED_WHERE, discover: (userId, request) => sandbox.discover(userId, request), availability: () => sandbox.availability(), run: (userId, request) => sandbox.run(userId, request) };
}

/**
 * Sealed scripts in the box on the app's script machine (README "Script
 * machine"): the same box and limits, on processors of its own. Turns are
 * still kept here, one run at a time per person and a few at once, so a
 * person's place in line is the same wherever the box is.
 */
export function scriptMachineScripts(machine: { run(request: ScriptRunRequest | DiscoveryRequest): Promise<ScriptRunResult> }, options: { readonly maxRunning?: number } = {}): HostedScripts {
  const queue = new ScriptRunQueue({ ...(options.maxRunning ? { maxRunning: options.maxRunning } : {}), runNow: (request) => machine.run(request) });
  const ready: SandboxAvailability = { ok: true };
  return { sealed: true, where: SEALED_WHERE, availability: async () => ready, run: (userId, request) => queue.enqueue(userId, request), discover: (userId, request) => queue.enqueue(userId, request) };
}

/** A script machine that is configured but can't be used: every script is refused with its words. */
export function scriptMachineIssue(issue: string): HostedScripts {
  const answer: SandboxAvailability = { ok: false, reason: issue };
  return { sealed: true, where: SEALED_WHERE, availability: async () => answer, run: async () => ({ ok: false, code: "runner_error", message: issue, ms: 0 }) };
}

export function scriptsOff(reason: string): HostedScripts {
  const answer: SandboxAvailability = { ok: false, reason };
  return { where: "nowhere on this server (scripts are off)", availability: async () => answer, run: async () => ({ ok: false, code: "runner_error", message: reason, ms: 0 }) };
}

export const LOCAL_WHERE = "in a fresh process on this computer (a local test server; 1 GB, 30 s, 2 MB; not network-sealed)";

/** A runner on this computer, for a server only its own person reaches (a loopback address): never for other people's scripts. */
export function localScripts(runner: Pick<ScriptRunner, "run" | "discover"> & { availability(): Promise<SandboxAvailability> }): HostedScripts {
  const discover = runner.discover?.bind(runner);
  return {
    where: LOCAL_WHERE,
    availability: () => runner.availability(),
    run: (_userId, request) => runner.run(request),
    ...(discover ? { discover: (_userId: string, request: DiscoveryRequest) => discover(request) } : {}),
  };
}
