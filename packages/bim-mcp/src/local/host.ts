import { randomUUID } from "node:crypto";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { RUNNER_CONTRACT, type ScriptRunner } from "@permitzip/bim-script";
import { autoApproval, elicitationApproval, type ApprovalGate } from "../approvals";
import { createActiveBranchStore, sessionBranchActions, type BranchActions } from "../branches";
import type { BimToolHost, ScriptAnalysisRunner, ScriptRunnerAvailability, ScriptRunnerHost } from "../host";
import { MemoryScriptLibrary } from "./library";
import { createDefaultThermalAnalysisRunner, resolveThermalWorkerEnv, type EnergyPlusAnalysisHandlerConfig } from "../scripts/analysis-runner";
import { MemoryScriptPreviewStore } from "../scripts/previews";
import { localScriptFileExporter } from "./export-files";
import type { PresentationRenderer } from "../render/job";
import { renderViewsApart } from "../render/views";
import type { LocalModelServer } from "./model-server";
import { localCaller, localModelAccess, READ_ONLY_REFUSAL, type LocalModelAccessOptions } from "./models";
import type { ResolveBimCaller } from "../caller";

/**
 * The open host: one person, on their own computer, with their own agent.
 *
 * - Identity: the person running the server (`person`), and one agent run
 *   per server start acting for them.
 * - Authorization: everything is theirs; `readOnly` refuses edits and
 *   library saves; `scripts: false` refuses script runs.
 * - Approval: asked through the agent client (MCP elicitation) by default;
 *   `approve: "auto"` skips asking for edits without exports (a local demo only).
 * - Script runner: a fresh capped local process per script
 *   (`LocalScriptRunner`). Local only: never host other people's scripts
 *   with it. `runner` swaps it, for example for a sealed container
 *   (`--runner container`).
 * - Model server: in memory, or a running one at a WebSocket address.
 * - Kept scripts: in this process's memory (`MemoryScriptPreviewStore`), so a
 *   script is sent once and a preview lands by its id until the server stops.
 */
export interface LocalHostOptions {
  readonly server: LocalModelServer;
  /** The checkout holding `packages/` (the script runner bundles from it). */
  readonly repoRoot: string;
  readonly person?: string;
  readonly approve?: "ask" | "auto";
  readonly readOnly?: boolean;
  /** false: scripts are refused here (reads and edits through other packs still work). */
  readonly scripts?: boolean;
  /** Another runner (a container, a hosted sandbox); default the local process runner. */
  readonly runner?: ScriptRunner & { availability?(): Promise<ScriptRunnerAvailability> };
  readonly partGeometry?: LocalModelAccessOptions["partGeometry"];
  /** Opt-in: allow local script slices and core reads to include org/team-scoped `privateNote` fields (default `false`, fail-closed). */
  readonly includePrivateNotes?: boolean;
  /** Optional directory where local script exports (`ctx.export` / `documents.exportModel`) are written. Defaults to `<tmpdir>/mutinybim-exports`. */
  readonly exportsDir?: string;
  /** Who makes presentation renders (a render machine's client, `--render-url`); absent: a render job on this computer. */
  readonly renderer?: PresentationRenderer;
  /** Optional hosted branch actions override (default: `sessionBranchActions` backed by an in-memory per-session branch bookmark map). */
  readonly branches?: BranchActions;
  /** Optional custom `ctx.analyze` runner override (defaults to `createDefaultThermalAnalysisRunner` reading `MUTINYBIM_THERMAL_WORKER_URL` / `MUTINYBIM_THERMAL_WORKER_API_KEY`). */
  readonly runAnalyses?: ScriptAnalysisRunner;
  /** Optional thermal worker configuration override for the default `"energyplus_native"` analysis handler. */
  readonly thermalWorker?: EnergyPlusAnalysisHandlerConfig;
  /** Optional linked IFC/architectural surface provider for `bim_model_summary` and `ctx.model.linked*`. */
  readonly linkedSurfaces?: BimToolHost["linkedSurfaces"];
}

export const LOCAL_RUNS_WHERE = "in a fresh process on this computer only (network access possible, 1 GB memory, 30 s, 2 MB output)";
export const CONTAINER_RUNS_WHERE = "in a fresh sealed container (no network, read-only file system, user nobody, 1 GB memory, 30 s, 2 MB output)";

export interface LocalHost extends BimToolHost {
  readonly person: string;
  /** The caller add-on packs work through. */
  readonly caller: ResolveBimCaller;
  readonly runId: string;
  readonly library: BimToolHost["library"];
  /** Releases resources owned by this host (such as the local script runner's temp bundle directory). */
  dispose(): void;
}

const SCRIPTS_DISABLED = "disabled (--no-scripts)";

export function createLocalHost(options: LocalHostOptions): LocalHost {
  const person = options.person ?? "local-user";
  const runId = `local-${randomUUID().slice(0, 8)}`;
  const activeBranches = createActiveBranchStore();
  const access = { server: options.server, person, runId, activeBranches, ...(options.readOnly ? { readOnly: true } : {}), ...(options.partGeometry ? { partGeometry: options.partGeometry } : {}) };
  const models = localModelAccess(access);
  const library = new MemoryScriptLibrary(person);
  const kept = new MemoryScriptPreviewStore();
  const ownedRunner = options.runner ? null : new LocalScriptRunner({ repoRoot: options.repoRoot, limits: RUNNER_CONTRACT });
  const runner = options.runner ?? ownedRunner!;
  const scriptsOff = options.scripts === false;
  const allowPrivateNotes = options.includePrivateNotes === true;
  const runnerHost: ScriptRunnerHost = {
    ...(runner.discover && !scriptsOff ? { discover: runner.discover.bind(runner) } : {}),
    run: (request) => runner.run(request),
    async availability() {
      if (scriptsOff) return { ok: false, reason: SCRIPTS_DISABLED };
      return runner.availability ? runner.availability() : { ok: true };
    },
  };
  const approvals: ApprovalGate = options.approve === "auto" ? autoApproval : elicitationApproval();
  return {
    person,
    runId,
    caller: localCaller({ ...access, approvals }),
    withModel: models.withModel,
    withArea: models.withArea,
    edit: models.edit,
    runner: () => runnerHost,
    scope: (_extra, projectId) => ({ conversationId: runId, projectId }),
    library: async () => library.forCaller(!options.readOnly),
    author: (_extra, callerId) => ({ provider: "mutinybim-local", subject: `agent:${runId}`, kind: "agent", onBehalfOf: { provider: "mutinybim-local", subject: callerId, kind: "person" } }),
    async authorize() {
      return scriptsOff ? { ok: false, reason: SCRIPTS_DISABLED } : { ok: true };
    },
    approvals,
    previews: () => kept,
    renderImages: (_extra, _args, model, requests, context) => renderViewsApart(model, requests, {
      ...(context?.linkedSources ? { linked3d: context.linkedSources } : {}),
      ...(context?.onNote ? { onNote: context.onNote } : {}),
      ...(context?.signal ? { signal: context.signal } : {}),
    }),
    exportFiles: localScriptFileExporter(options.exportsDir, undefined, options.renderer),
    runAnalyses:
      options.runAnalyses ??
      createDefaultThermalAnalysisRunner({
        resolveWorker: () => resolveThermalWorkerEnv(),
        ...(options.thermalWorker ?? {}),
      }),
    branches: options.branches ?? sessionBranchActions(activeBranches),
    ...(options.readOnly ? { branchWriteRefusal: READ_ONLY_REFUSAL } : {}),
    ...(options.linkedSurfaces ? { linkedSurfaces: options.linkedSurfaces } : {}),
    dispose: () => ownedRunner?.dispose(),
    ...(allowPrivateNotes
      ? {
          includePrivateNotes: () => true,
          reads: { includePrivateNotes: () => true },
        }
      : {}),
  };
}
