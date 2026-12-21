import { join } from "node:path";
import { modelStatePackSet } from "@permitzip/bim-kernel/packs";
import { RUNNER_CONTRACT, sliceAsModel, type DiscoveryRequest, type RunnerLimits, type ScriptRunRequest, type ScriptRunResult, type ScriptRunner } from "@permitzip/bim-script";
import { buildScriptRunner } from "./build";
import { prepareRun, superviseRun } from "./supervisor";
import { discoveryLimits, RUNNER_RESULT_SCHEMA, toDiscoveryResult, toScriptRunResult } from "./result";
import { createRunnerTempDir, removeRunnerTempDir } from "./temp-dir";

export { RUNNER_TEMP_PREFIX, STALE_RUNNER_DIR_MS, runnerTempDirPrefix, sweepStaleRunnerDirs } from "./temp-dir";

/**
 * The script runner on this computer, for one person running their own
 * scripts (a laptop, a local MutinyBIM tool server). Each run is a fresh Node
 * process started by the supervisor with Node's permission model (it reads
 * only its own bundle; no file writes, child processes, worker threads,
 * addons or WASI), an empty environment and the kit's caps (1 GB, 30 s,
 * 2 MB). The script is evaluated in a context that holds only the kit.
 *
 * LOCAL ONLY. Node's permission model does not cover sockets, so a hostile
 * script that escapes its context could reach the network. Never host other
 * people's scripts with this runner: run the same two files on a sealed
 * machine with a deny-all network instead.
 */
export interface LocalScriptRunnerOptions {
  /** Source checkout or installed package root from which the runner's sources resolve. */
  readonly repoRoot: string;
  /** Where the two bundled files go; default a fresh temporary directory, removed when the runner is disposed or this process ends, however it ends (`temp-dir.ts`). */
  readonly outDir?: string;
  readonly tsconfig?: string | null;
  /** The opt-in add-ons the child carries (`buildScriptRunner`); default: `MUTINYBIM_OPT_IN_ADDONS`. */
  readonly optInAddOns?: readonly string[];
  readonly limits?: RunnerLimits;
  /** The Node binary for the script process (default: this one). */
  readonly nodePath?: string;
}

export type LocalRunnerAvailability = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Node 22 or later: the permission model the child is started with. */
const MIN_NODE_MAJOR = 22;

export class LocalScriptRunner implements ScriptRunner {
  readonly id = "local-process";
  readonly limits: RunnerLimits;
  private built: Promise<{ readonly runner: string; readonly child: string }> | null = null;
  private standby: ReturnType<typeof prepareRun> | undefined;
  private ownedTempDir: string | null = null;

  constructor(private readonly options: LocalScriptRunnerOptions) {
    this.limits = options.limits ?? RUNNER_CONTRACT;
  }

  /** Remove the runner's temporary bundle directory (no-op when `outDir` was supplied by the caller). */
  dispose(): void {
    this.standby?.dispose();
    this.standby = undefined;
    this.built = null;
    if (this.ownedTempDir) {
      const dir = this.ownedTempDir;
      this.ownedTempDir = null;
      removeRunnerTempDir(dir);
    }
  }

  async availability(): Promise<LocalRunnerAvailability> {
    const major = Number(process.versions.node.split(".")[0]);
    if (!Number.isFinite(major) || major < MIN_NODE_MAJOR) return { ok: false, reason: `scripts need Node ${MIN_NODE_MAJOR} or later (this is ${process.versions.node})` };
    try {
      await this.files();
      return { ok: true };
    } catch (err) {
      console.error("[script-runner] the local runner couldn't be built", err);
      return { ok: false, reason: `the local script runner couldn't be built (${err instanceof Error ? err.message : String(err)})` };
    }
  }

  private files(): Promise<{ readonly runner: string; readonly child: string }> {
    if (!this.built) {
      let tempRoot: string | null = null;
      const out = this.options.outDir ?? (() => {
        tempRoot = createRunnerTempDir(this.options.nodePath ?? process.execPath);
        this.ownedTempDir = tempRoot;
        return join(tempRoot, "lib");
      })();
      const { tsconfig, optInAddOns } = this.options;
      this.built = buildScriptRunner(out, this.options.repoRoot, { ...(tsconfig === undefined ? {} : { tsconfig }), ...(optInAddOns === undefined ? {} : { optInAddOns }) }).catch((err: unknown) => {
        this.built = null;
        if (tempRoot) {
          if (this.ownedTempDir === tempRoot) this.ownedTempDir = null;
          removeRunnerTempDir(tempRoot);
        }
        throw err;
      });
    }
    return this.built;
  }

  private prepareDiscovery(childFile: string) {
    return prepareRun({ nodePath: this.options.nodePath ?? process.execPath, childFile, limits: discoveryLimits(this.limits) }, true);
  }

  async discover(request: DiscoveryRequest): Promise<ScriptRunResult> {
    const files = this.files();
    const { child } = await files;
    if (files !== this.built) return { ok: false, code: "runner_error", message: "The script runner was closed.", ms: 0 };
    const ready = this.standby ?? this.prepareDiscovery(child);
    this.standby = this.prepareDiscovery(child);
    const { discover, offset, addOns } = request;
    return toDiscoveryResult(RUNNER_RESULT_SCHEMA.parse(await ready.run({ discover, offset, addOns })));
  }

  async run(request: ScriptRunRequest): Promise<ScriptRunResult> {
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    let childFile: string;
    try {
      childFile = (await this.files()).child;
    } catch (err) {
      console.error("[script-runner] the local runner couldn't be built", err);
      return { ok: false, code: "runner_error", message: `the local script runner couldn't be built (${err instanceof Error ? err.message : String(err)})`, ms: ms() };
    }
    const supervised = await superviseRun({ source: request.source, scriptHash: request.scriptHash, values: request.values, slice: request.slice }, { nodePath: this.options.nodePath ?? process.execPath, childFile, limits: this.limits });
    const line = RUNNER_RESULT_SCHEMA.safeParse(supervised);
    if (!line.success) {
      console.error("[script-runner] the supervisor's answer isn't a run result", { issues: line.error.issues.slice(0, 3) });
      return { ok: false, code: "runner_error", message: "the script runner's answer isn't a run result", ms: ms() };
    }
    return toScriptRunResult(line.data, ms, modelStatePackSet(sliceAsModel(request.slice)));
  }
}
