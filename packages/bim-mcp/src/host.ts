import type { AuthorRef, Command, LinkedSurfaceSource, ModelState, Registry } from "@permitzip/bim-kernel";
import type { PartTypeItem, ScriptItem } from "@permitzip/bim-library";
import type { ScriptPullComment, ScriptPullRequest, LinkedPointSample, DiscoveryRequest, ScriptAnalysisRequest, ScriptExportRequest, ScriptRenderRequest, ScriptRunRequest, ScriptRunResult } from "@permitzip/bim-script";
import type { AgentEditResult, AgentSession } from "@permitzip/bim-sync";
import type { ApprovalGate } from "./approvals";
import type { BranchActions } from "./branches";
import type { ApplyLedger } from "./scripts/apply-ledger";
import type { ScriptPreviewStore } from "./scripts/previews";

/**
 * What a host gives the MutinyBIM tool server. The tools are the same
 * everywhere; a host decides only these five things:
 *
 * - Identity: who is calling (`author`, `scope`).
 * - Authorization: may they do it. `models.withModel` checks the caller may
 *   read the model and `models.edit` that they may edit it, before any model
 *   server contact; `authorize` is asked before a script runs; the library
 *   says whether the caller may add to it (`firmWrite`).
 * - Approval: a person decides every edit and every library save
 *   (`approvals`).
 * - Script runner: where a script runs (`runner`). Never in the process
 *   serving the tools.
 * - Model server: how the tools reach the model (`models`).
 *
 * And, optionally, where scripts are kept between calls (`previews`).
 *
 * The open local host (`createLocalHost`) is one person on their own
 * computer. A hosted product supplies its own sign-in, permissions, approval
 * cards and sealed script machines through the same interface.
 */

export type ToolContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface ToolResult {
  [key: string]: unknown;
  content: ToolContentBlock[];
  isError?: boolean;
}

/** One rasterized sheet or view PNG produced for a script's `ctx.render` / `markups.renderSheet` request. */
export interface ScriptRenderedImage {
  readonly label: string;
  readonly kind: "sheet" | "view";
  readonly targetId: string;
  readonly targetName: string;
  readonly revision: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly dpi: number;
  readonly regionMm: { readonly min: { readonly x: number; readonly y: number }; readonly max: { readonly x: number; readonly y: number } };
  readonly png: Buffer;
}

/** Host hook that rasterizes `ctx.render` requests from `bim_run_script` into PNG image blocks. */
export type ScriptImageRenderer = (
  extra: unknown,
  args: { project_id: string; model_id?: string },
  model: ModelState,
  requests: readonly ScriptRenderRequest[],
  /** What the tool loaded for these renders: the linked models a saved 3D view draws as context (`renderScriptRequests` `linked3d`). */
  context?: ScriptRenderContext,
) => Promise<readonly ScriptRenderedImage[]>;

/** Server-only guard on an exact open copy and its current Main registration. Never supplied by a script. */
export interface PinnedSheetAccess {
  readonly modelId: string;
  readonly revisions: readonly string[];
  readonly verify: () => Promise<boolean>;
}

/** What `bim_run_script` hands an image renderer besides the model. */
export interface ScriptRenderContext {
  readonly pinnedSheet?: PinnedSheetAccess;
  readonly linkedSources?: readonly LinkedSurfaceSource[];
  /** Aborts when the caller gives the tool call up, so nothing goes on drawing for nobody. */
  readonly signal?: AbortSignal;
  /** Words for pictures the renderer left out while still returning others; they reach the caller as `render_note`. */
  readonly onNote?: (words: string) => void;
}

/** One exported 3D/BIM file produced for a script's `ctx.export` / `documents.exportModel` request. */
export interface ScriptExportedFile {
  readonly label: string;
  readonly target: string;
  readonly fileName: string;
  readonly mime: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly revision: number;
  readonly scope: ScriptExportRequest["scope"];
  /** Authenticated download URL when stored by a hosted app (e.g. `https://app.mutinybim.com/files/f-...`). */
  readonly downloadUrl?: string;
  /** How a client fetches `downloadUrl` without a browser, in words (e.g. the tool server's bearer header). */
  readonly downloadAuth?: string;
  /** Local filesystem path when written by a local MCP host. */
  readonly filePath?: string;
  /** Optional format metadata (triangleCount, meshCount, vertexCount, format, unit, warnings, etc.). */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Host hook that writes authorized `ctx.export` / `documents.exportModel` requests to downloadable files. */
export type ScriptFileExporter = (
  extra: unknown,
  args: { project_id: string; model_id?: string },
  model: ModelState,
  requests: readonly ScriptExportRequest[],
  context?: {
    readonly approvedWrite: boolean;
    readonly pinnedSheet?: PinnedSheetAccess;
    /** Aborts when the caller stops waiting for a run's files. Never given for an approved export, which carries on. */
    readonly signal?: AbortSignal;
  },
) => Promise<readonly ScriptExportedFile[]>;

/** A command built against the model the edit will land on, or the refusal in words. */
export type BuiltCommand =
  | { readonly ok: true; readonly command: Command }
  /** `code` / `elementIds`: the kernel rule the refusal comes from, when there is one. */
  | { readonly ok: false; readonly message: string; readonly code?: string; readonly elementIds?: readonly string[] };

/** A single-file host can reopen its saved file independently of the editing session. */
export type SavedFileReader = () => Promise<ModelState>;

// db-shape: MCP tool arguments (which model to open), not a database row
export type ModelArgs = {
  project_id: string;
  model_id: string;
  /** Optional hosted branch ID, exact branch name, or "main" to target instead of the thread's default branch. */
  branch?: string;
  level?: string;
  zone?: string;
  base_revision?: number;
};

export interface ModelAccess {
  /** The model as the caller reads it (the host checks read access first); the session closes after `work`. */
  withModel<T>(extra: unknown, args: ModelArgs, work: (session: AgentSession) => Promise<T>): Promise<T>;
  /**
   * The model loaded with the area an agent named (`level` by id or a loose
   * name; refused, with the candidates, when it names no level): `work` gets
   * the level's canonical name.
   */
  withArea<T>(extra: unknown, args: ModelArgs, work: (session: AgentSession, level: string | undefined) => Promise<T>): Promise<T | ToolResult>;
  /**
   * Send a built command through the model server as the caller (the host
   * checks edit access first). `editArgs` with the run, model and base
   * revision make the idempotency key, so a retried call lands once.
   */
  edit(
    tool: string,
    extra: unknown,
    args: ModelArgs,
    editArgs: unknown,
    build: (model: ModelState, key: string) => BuiltCommand,
    /** Optional follow-up only after the authority confirms the save. */
    afterSave?: (saved: Extract<AgentEditResult, { status: "saved" }>, readFile?: SavedFileReader) => Promise<Record<string, unknown>>,
  ): Promise<ToolResult>;
}

export interface ScriptRunScope {
  /** The agent thread the run belongs to: a host keeps one script machine per thread. */
  readonly conversationId: string;
  readonly projectId: string;
}

/** Whether scripts can run here at all, in words when not (asked before an agent writes one). */
export type ScriptRunnerAvailability = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Runs scripts somewhere other than this process; whatever calls it only orchestrates. */
export interface ScriptRunnerHost {
  discover?(request: DiscoveryRequest): Promise<ScriptRunResult>;
  run(request: ScriptRunRequest, scope: ScriptRunScope): Promise<ScriptRunResult>;
  availability(): Promise<ScriptRunnerAvailability>;
}

/** One person's approval of one script version for reuse by other agents and people. */
export interface ScriptApproval {
  readonly libraryItemId: string;
  readonly revisionHash: string;
  readonly approvedBy: string;
  readonly approvedAt: string;
  readonly revokedBy: string | null;
  readonly revokedAt: string | null;
  readonly reason: string | null;
}

/** Library approvals for script versions (people only; an agent reads them, never approves). */
export interface ScriptApprovalStore {
  /** The approval in force for this version, or null when none (or revoked). */
  approvalOf(libraryItemId: string, revisionHash: string): Promise<ScriptApproval | null>;
  approve(libraryItemId: string, revisionHash: string, reason: string | null): Promise<ScriptApproval>;
  revoke(libraryItemId: string, revisionHash: string, reason: string): Promise<ScriptApproval>;
}

export interface StoredScriptItem {
  readonly scope: string;
  readonly body: ScriptItem;
}

export interface StoredPartTypeItem {
  readonly scope: string;
  readonly body: PartTypeItem;
}

/** One save of a script or a script's part type: written (and why), already the same, or refused in words. */
export type LibrarySaveResult =
  | { readonly status: "saved"; readonly summary: { readonly revision: number }; readonly because: readonly string[] }
  | { readonly status: "up_to_date"; readonly id: string; readonly revision: number }
  | { readonly status: "refused"; readonly code: string; readonly message: string };

/** The library the script tools read and save to, as the caller sees it. */
export interface ScriptLibrary {
  readonly callerId: string;
  /** Whether the caller may add to the library, and the words when not. */
  readonly firmWrite: { readonly allowed: true } | { readonly allowed: false; readonly reason: string };
  scripts(): Promise<readonly StoredScriptItem[]>;
  partTypes(): Promise<readonly StoredPartTypeItem[]>;
  saveScript(scope: string, script: ScriptItem): Promise<LibrarySaveResult>;
  savePartTypesFromRun(scope: string, items: readonly PartTypeItem[]): Promise<readonly LibrarySaveResult[]>;
  readonly approvals: Pick<ScriptApprovalStore, "approvalOf">;
}

export type AuthorizeAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Actions a host is asked about that no model session or library already decides. */
export interface AuthorizeAsk {
  readonly action: "script.run";
  readonly projectId: string;
}

/** Outcome of one host-executed external simulation / analysis request (`ctx.analyze` / `thermal.runEnergyPlus`). */
export interface ScriptAnalysisResult {
  readonly engine: string;
  readonly label?: string;
  readonly status: "completed" | "failed" | "skipped";
  /** Engine-specific structured result payload (e.g. EnergyPlus zone loads, annual EUI, diagnostics). */
  readonly summary?: Readonly<Record<string, unknown>>;
  /** Optional writeback commands proposed or applied to persist verified simulation outputs into the model. */
  readonly writebackCommands?: readonly Command[];
  /** Number of model elements updated when writeback ran on the host. */
  readonly writtenBackCount?: number;
  /** Optional revision number after host writeback commit. */
  readonly writtenBackRevision?: number;
  readonly warnings?: readonly string[];
  readonly error?: string;
}

/** Host-side executor for `ctx.analyze` requests (e.g. `energyplus_native` via remote/local thermal worker). */
export type ScriptAnalysisRunner = (args: {
  readonly extra: unknown;
  readonly projectId: string;
  readonly modelId?: string;
  readonly model: ModelState;
  readonly requests: readonly ScriptAnalysisRequest[];
  /** True during dry-run / preview mode; hosts skip model writeback during preview unless explicitly previewing. */
  readonly dryRun: boolean;
}) => Promise<readonly ScriptAnalysisResult[]>;

/** What the script tools need from a host. */
export interface ScriptToolHost {
  readonly withModel: ModelAccess["withModel"];
  readonly edit: ModelAccess["edit"];
  runner(extra: unknown): ScriptRunnerHost;
  scope(extra: unknown, projectId: string): ScriptRunScope;
  library(extra: unknown): Promise<ScriptLibrary>;
  /** Who asks for the run: the agent, on behalf of the person. */
  author(extra: unknown, callerId: string): AuthorRef;
  /** Asked right before a script runs. */
  authorize(extra: unknown, ask: AuthorizeAsk): Promise<AuthorizeAnswer>;
  readonly approvals: ApprovalGate;
  /** Builds optional visual review from the exact models the kernel just checked. */
  readonly reviewScriptPlan?: (before: ModelState, after: ModelState, changedIds: readonly string[]) => import("./approvals").ScriptApprovalPlan | undefined;
  /**
   * Where scripts are kept between calls (scripts/previews.ts), so an agent
   * sends a script once and lands a preview by its id. A hosted product
   * returns a store that outlives a restart and its longest approval wait;
   * one person's computer uses `MemoryScriptPreviewStore`. Absent: nothing
   * is kept, and a preview returns the whole script in apply_with.args.
   */
  previews?(extra: unknown): ScriptPreviewStore;
  /** Loads the part geometry engine for part pictures (default: the open engine). */
  drawingEngine?(): Promise<void>;
  /** Optional host-side rasterizer for `ctx.render` / `markups.renderSheet` requests (attaches PNG image blocks to `bim_run_script` responses). */
  readonly renderImages?: ScriptImageRenderer;
  /** Optional host-side exporter for `ctx.export` / `documents.exportModel` requests (writes 3D/BIM files and returns download links or paths). */
  readonly exportFiles?: ScriptFileExporter;
  /** Optional host-side executor for `ctx.analyze` requests (e.g. `energyplus_native` thermal simulation + writeback). */
  readonly runAnalyses?: ScriptAnalysisRunner;
  /** Reason this host cannot attach artifacts to the requested destination, before proposing an edit. */
  readonly exportDestinationIssue?: (args: { readonly project_id: string; readonly model_id?: string }) => string | undefined;
  /**
   * Host-controlled opt-in: return true only when the host verified the caller
   * (and agent acting on their behalf) is authorized to read org/team-scoped
   * `privateNote` fields in script slices from the exact attached model.
   * Fail-closed: absent or false strips `privateNote`.
   */
  includePrivateNotes?(extra: unknown, projectId: string, modelId: string): boolean | Promise<boolean>;
  /** Optional hosted branch lifecycle actions (defaults to `sessionBranchActions` talking directly to the model server). */
  readonly branches?: BranchActions;
  /** A read-only host can still list and select branches but must not send lifecycle writes through a read session. */
  readonly branchWriteRefusal?: string;
  /** Scoped to the authenticated host grant. No review decision or merge command. */
  readonly pullRequests?: {
    read(modelId: string, selection: true | string): Promise<readonly ScriptPullRequest[]>;
    comment(modelId: string, action: ScriptPullComment): Promise<{ id: string; version: number }>;
  };
  /** A host whose review queue requires a person can direct them there before preview or approval. */
  readonly branchProposalRefusal?: (branchName: string, parentName: string | undefined) => string;
  /**
   * The third argument is the resolved model or copy. A hosted provider must fail closed without it.
   * Optional host-side provider of linked IFC/architectural surface sources for
   * `ctx.model.linkedWalls`, `linkedOpenings`, `linkedSpaces`, `linkedElements`,
   * `snapToLinkedWall`, and `building.surfacesAt`.
   */
  linkedSurfaces?(extra: unknown, projectId: string, modelId?: string, points?: readonly { xMm: number; yMm: number }[], linkedRevisions?: readonly string[]): Promise<{
    /**
     * Revalidate both access and the registration that was read after the untrusted runner exits, and
     * again before an approved edit saves. Never enters the slice. A host returns it for a working copy
     * that reads its first copy's (Main's) linked models: pinned by `linkedRevisions`, or as registered now.
     * The preview is then bound to the sources' revisions.
     */
    readonly verify?: () => Promise<boolean>;
    /** The registration as it stands, only for a caller the host admitted whose `linkedRevisions` no longer match it. */
    readonly currentRevisions?: readonly string[];
    readonly sources: readonly LinkedSurfaceSource[]; readonly note: string | null; readonly samples?: readonly LinkedPointSample[];
  }>;
  now?(): Date;
  /**
   * How long `bim_apply_output` works before it answers `pending` (default
   * `APPLY_ANSWER_MS`, under the 60 s an MCP client waits for a tool call).
   * The apply carries on; the same call again reads its result.
   */
  readonly applyAnswerMs?: number;
  /** Optional host-owned pending applies across transport reconnects. Bind the
   * scope to the authenticated grant. The ledger owns timing and settlement.
   * This does not share conversation history, approvals or branch checkouts. */
  readonly applyResume?: { readonly ledger: ApplyLedger; readonly scopeId: string };
  /** Recheck a live connection grant after reading the model, before revealing an approval or cached result. */
  canReadApplyResult?(extra: unknown): Promise<boolean>;
  /**
   * An apply that answered `pending` ended later (saved, refused, not
   * approved): its result, with the extra of the call that started it, so a
   * host settles what it tracks for that call (an approval page's outcome).
   */
  applyEnded?(extra: unknown, result: ToolResult): void | Promise<void>;
}

/** A host's requirements graph (code studies and the like), bound while a read asks "why is this here?". */
export interface RequirementsBinding {
  /** Why the answer leaves the host's requirements out, or null. */
  readonly note: string | null;
  withBound<T>(model: ModelState, ask: () => T): T;
}

/** Optional facts a host adds to the core reads. Absent: the open defaults. */
export interface ReadExtensions {
  /** The words a questions email names the project with; default "this project". */
  projectLabel?(extra: unknown, projectId: string): Promise<string>;
  /** The class registry `class` filters read; default the kernel's built-in registry. */
  classRegistry?(extra: unknown, projectId: string): Promise<{ readonly registry: Registry; readonly warning?: string }>;
  /** The host's requirements, bound while `why` / `if_removed` ask; default the model's own. */
  requirements?(extra: unknown, projectId: string): Promise<RequirementsBinding>;
  /**
   * Host-controlled opt-in: return true only when the caller (and agent acting on
   * their behalf) is authorized to read org/team-scoped `privateNote` fields in
   * core read/search tool responses of the exact attached model (default `false`, fail-closed).
   */
  includePrivateNotes?(extra: unknown, projectId: string, modelId: string): boolean | Promise<boolean>;
  /**
   * The third argument is the resolved model or copy. A hosted provider must fail closed without it.
   * Optional host-side provider of linked IFC/architectural surface sources for
   * `bim_model_summary`'s `linked_models` block when `ReadToolHost` is wired
   * standalone without `ScriptToolHost`.
   */
  linkedSurfaces?: ScriptToolHost["linkedSurfaces"];
}

/** What the read tools need from a host. */
export interface ReadToolHost {
  readonly withArea: ModelAccess["withArea"];
  readonly reads?: ReadExtensions;
  /** Optional host-side provider of linked IFC/architectural surface sources (identical to `ScriptToolHost.linkedSurfaces`). */
  linkedSurfaces?: ScriptToolHost["linkedSurfaces"];
}

/** Everything the core pack needs: one object a host builds once. */
export interface BimToolHost extends ScriptToolHost, ReadToolHost {}
