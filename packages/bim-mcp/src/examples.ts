import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { copyOfShowcase } from "@permitzip/bim-first-party/seed";
import { DEFAULT_SETTINGS, elementValues, isReadonlyArray, parseBranchModelId, type ModelState } from "@permitzip/bim-kernel";
import { scriptReadsSchema } from "@permitzip/bim-library";
import type { ScriptReport } from "@permitzip/bim-script";
import { hostDecidedApproval } from "./approvals";
import { starterModel } from "./cli";
import { createLocalHost, LOCAL_RUNS_WHERE, startInMemoryModelServer, type LocalHostOptions } from "./local";
import { LOCAL_PROJECT_ID, LOCAL_SCHEMAS } from "./schemas";
import { createBimToolServer } from "./server";

/**
 * Runs one script the way an agent does, through the core tools only:
 * Check and preview, then apply edits or save types in the example’s
 * temporary model or library with the local runner.
 * `npm run example -- <name>` and the examples test both use it.
 */

export interface ExampleRun {
  /** What the script says it did (its approval line). */
  readonly label: string;
  readonly steps: number;
  /** Types written to the example's temporary library, separate from model edits. */
  readonly savedPartIds?: readonly string[];
  /** The model after the edits landed. */
  readonly model: ModelState;
  /** Elements by kind, for a summary. */
  readonly kinds: Readonly<Record<string, number>>;
  /** Results reported by the example during preview. */
  readonly report?: readonly ScriptReport[];
  /** Files the approved apply, or an export-only run, exported (`ctx.export`): the local host writes each one and names its path. */
  readonly exported?: readonly ExampleExportedFile[];
}

/** One file an example's apply exported, as `exported_files` reports it. */
export interface ExampleExportedFile {
  readonly label: string;
  readonly target: string;
  readonly fileName: string;
  readonly mime: string;
  readonly sizeBytes: number;
  readonly filePath?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

const exportedFiles = z.array(z.object({
  label: z.string(),
  target: z.string(),
  file_name: z.string(),
  mime: z.string(),
  size_bytes: z.number(),
  file_path: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})).transform((files) => files.map((f): ExampleExportedFile => ({
  label: f.label, target: f.target, fileName: f.file_name, mime: f.mime, sizeBytes: f.size_bytes,
  ...(f.file_path ? { filePath: f.file_path } : {}),
  ...(f.metadata ? { metadata: f.metadata } : {}),
})));

export class ExampleRunError extends Error {
  constructor(stage: string, body: unknown) {
    super(`${stage}: ${typeof body === "string" ? body : JSON.stringify(body).slice(0, 1500)}`);
    this.name = "ExampleRunError";
  }
}

type Body = Record<string, unknown>;

const textBlock = z.looseObject({ type: z.literal("text"), text: z.string() });
const body = z.record(z.string(), z.unknown());

const CORE_TIMEOUT_MS = 180_000;
const UNCONFIRMED_SAVE = "The save could not be confirmed. Check the model and approvals before trying again.";

export async function callCore(client: Client, name: string, args: Body, timeout = CORE_TIMEOUT_MS): Promise<Body> {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout });
  const first = textBlock.safeParse(isReadonlyArray(result.content) ? result.content[0] : undefined);
  const refused = { status: "refused", message: `${name} refused. Check your model, options and access.` };
  if (result.isError) return refused;
  // A malformed receipt cannot establish whether a write landed. Stop here
  // without retrying the mutation or claiming the server rejected it.
  const saving = name === "bim_apply_output" || name === "bim_save_part_type";
  const unreadable = (): Body => saving
    ? { status: "pending", message: UNCONFIRMED_SAVE }
    : { status: "refused", message: `${name} returned an unreadable reply.` };
  if (!first.success) return saving ? unreadable() : refused;
  const { text } = first.data;
  if (!text.trimStart().startsWith("{")) return { status: "refused", message: text };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return unreadable();
  }
  return body.safeParse(parsed).data ?? unreadable();
}

/** A pending apply is still running on this connection. Follow only its exact receipt, within one RPC budget. */
async function applyAndWait(client: Client, args: Body): Promise<Body> {
  const deadline = performance.now() + CORE_TIMEOUT_MS;
  let id: string | undefined;
  const unconfirmed = (): Body => ({
    status: "pending", ...(id ? { apply_id: id } : {}),
    message: UNCONFIRMED_SAVE,
  });
  for (;;) {
    // Limit the request rate even if a host immediately returns pending.
    if (id) await new Promise(resolve => setTimeout(resolve, Math.min(250, Math.max(0, deadline - performance.now()))));
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) return unconfirmed();
    let result: Body;
    try {
      result = await callCore(client, "bim_apply_output", args, remaining);
    } catch (error) {
      if (error instanceof McpError && error.code === ErrorCode.RequestTimeout) return unconfirmed();
      throw error;
    }
    if (result.status !== "pending" && result.status !== "saved") return result;
    if (id && result.apply_id !== id) return unconfirmed();
    if (result.model_id !== undefined && result.model_id !== args.model_id) return unconfirmed();
    if (result.landed_on !== undefined && body.safeParse(result.landed_on).data?.model_id !== args.model_id) return unconfirmed();
    if (result.status === "saved") return result;
    if (typeof result.apply_id !== "string" || !result.apply_id.trim()) return unconfirmed();
    id = result.apply_id;
  }
}

/** The reads a script declares in its defineScript call (the runner runs a script only with its own reads). */
export function declaredReads(source: string): unknown {
  const m = /reads:\s*(\{[^}]*\})/.exec(source);
  if (!m?.[1]) throw new ExampleRunError("reads", "The script declares no reads ({ levels: true } at least).");
  const parsed = scriptReadsSchema.safeParse(JSON.parse(m[1].replace(/([{,]\s*)(\w+)\s*:/g, '$1"$2":')));
  if (!parsed.success) throw new ExampleRunError("reads", "Its reads aren't a script's reads; write them as plain values, e.g. { levels: true }.");
  return parsed.data;
}

/**
 * `start`: "empty" (the default) is a model with nothing in it; "starter" is
 * the model a person gets when they make a new one (`starterModel`: one level,
 * "Level 1"), and "showcase" runs against the public demo model. An existing
 * snapshot can also be replayed in an isolated server under its own ID.
 */
export async function runExample(source: string, options: { readonly repoRoot: string; readonly runner?: LocalHostOptions["runner"] } & (
  | { readonly modelId?: string; readonly start?: "empty" | "starter" | "showcase" }
  | { readonly modelId?: never; readonly start: ModelState }
)): Promise<ExampleRun> {
  const modelId = options.modelId ?? "example";
  const start = typeof options.start === "object" ? options.start : options.start === "showcase"
    ? copyOfShowcase(modelId)
    : options.start === "starter"
      ? starterModel(modelId)
      : { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const run = await runScriptThroughCoreTools(start, source, {
    repoRoot: options.repoRoot, ...(options.runner ? { runner: options.runner } : {}), apply: true, acceptReports: true,
    // Only this disposable example run may choose its own library identity.
    partSaveAs: { key: "local.example", name: "Local example", version: "1.0.0" },
  });
  const reported = run.preview?.status === "reported";
  if (!run.ok && !reported) throw new ExampleRunError(run.stage, run.stage === "bim_check_output" ? run.checked.findings : run.stage === "bim_run_script" ? run.preview : run.applied);
  const model = run.model;
  const kinds: Record<string, number> = {};
  for (const el of elementValues(model.elements)) kinds[el.kind] = (kinds[el.kind] ?? 0) + 1;
  const previewReport = Array.isArray(run.preview?.report) ? (run.preview.report as readonly ScriptReport[]) : undefined;
  const savedPartIds = run.stage === "bim_save_part_type"
    ? z.array(z.object({ type_id: z.string() })).min(1).parse(run.applied?.parts).map(part => part.type_id)
    : undefined;
  // An export-only script writes the saved revision in its run: its files come in the preview, with nothing to apply.
  const files = run.applied?.exported_files ?? run.preview?.exported_files;
  const exported = files === undefined ? [] : exportedFiles.parse(files);
  return {
    ...(savedPartIds ? { savedPartIds } : {}),
    label: String(run.preview?.label ?? (savedPartIds ? "Saved to temporary example library" : "")),
    steps: Number(run.preview?.steps ?? 0),
    model,
    kinds,
    ...(previewReport && (reported || previewReport.length > 0) ? { report: previewReport } : {}),
    ...(exported.length ? { exported } : {}),
  };
}

/** What one script did through the core tools: each tool's answer, and the model after. */
export interface CoreToolRun {
  /** True when every stage asked for answered as it should (checked clean, previewed, and saved when `apply`). */
  readonly ok: boolean;
  /** The last stage that answered. */
  readonly stage: "bim_check_output" | "bim_run_script" | "bim_apply_output" | "bim_save_part_type";
  readonly checked: Body;
  readonly preview: Body | null;
  readonly applied: Body | null;
  /** The model's head after: the start model unless an apply saved. */
  readonly model: ModelState;
}

interface ScriptOptions {
  apply: boolean;
  values?: Readonly<Record<string, string | number | boolean>>;
  acceptReports?: boolean;
  /** bim_run_script's `clashes` option, as an agent sends it (e.g. `{ scope: "touched", types: ["hard"] }`). */
  clashes?: boolean | Readonly<Record<string, unknown>>;
  beforeApply?: () => void;
  /** Never infer permission to save a firm library script from a model apply. */
  partSaveAs?: { key: string; name: string; version: string };
  /**
   * The script runner to use; default a fresh local runner, built for this run and disposed after it.
   * A caller running many scripts passes one `LocalScriptRunner` and disposes it itself: the runner is
   * bundled once and every script still runs in a fresh capped process, as on a local tool server.
   */
  runner?: LocalHostOptions["runner"];
  /** A rehearsal on a copy: apply only the exact output it previewed, and nothing that writes files or starts jobs. */
  rehearsalOutputHash?: string;
}

export async function runConnectedScript(client: Client, model: { model_id: string; project_id?: string }, source: string, options: ScriptOptions): Promise<Omit<CoreToolRun, "model">> {
  const input = { ...model, script: { source } };
  const checked = await callCore(client, "bim_check_output", input);
  if (checked.status === "refused" || (Array.isArray(checked.findings) && checked.findings.length)) {
    return { ok: false, stage: "bim_check_output", checked, preview: null, applied: null };
  }
  const preview = await callCore(client, "bim_run_script", { ...input, values: options.values, ...(options.clashes !== undefined ? { clashes: options.clashes } : {}) });
  const ok = preview.status === "previewed" || (options.acceptReports === true && preview.status === "reported");
  if (!options.apply || preview.status !== "previewed") return { ok, stage: "bim_run_script", checked, preview, applied: null };
  const args = z.object({ args: body }).safeParse(preview.apply_with).data?.args;
  // File previews on a branch-capable host explicitly pin Main. Accept only
  // that spelling when the preview also confirmed Main on this exact model.
  const pinnedMain = args?.branch === "main" && preview.branch === null && !parseBranchModelId(model.model_id);
  if (!args || args.model_id !== model.model_id || (args.branch !== undefined && !pinnedMain)) {
    return { ok: false, stage: "bim_run_script", checked, preview: { status: "refused", message: "Preview target changed." }, applied: null };
  }
  // A rehearsal may only save the exact model change on its copy. Files and external jobs outlive the copy.
  if (options.rehearsalOutputHash !== undefined &&
      (args.output_hash !== options.rehearsalOutputHash || preview.export_manifest || preview.analysis_manifest)) {
    return { ok: false, stage: "bim_run_script", checked, preview, applied: null };
  }
  if (preview.kind === "part_types") {
    const save = z.object({ tool: z.literal("bim_save_part_type") }).safeParse(preview.apply_with);
    if (!save.success || !options.partSaveAs || args.project_id !== model.project_id) {
      return { ok: false, stage: "bim_run_script", checked, preview, applied: null };
    }
    options.beforeApply?.();
    const applied = await callCore(client, "bim_save_part_type", { ...args, save_as: options.partSaveAs });
    return { ok: applied.status === "saved", stage: "bim_save_part_type", checked, preview, applied };
  }
  options.beforeApply?.();
  const applied = await applyAndWait(client, args);
  return { ok: applied.status === "saved", stage: "bim_apply_output", checked, preview, applied };
}

/**
 * Runs one script on `start` the way an agent does, through the core tools
 * only: bim_check_output → bim_run_script (preview) → bim_apply_output when
 * `apply`, on an in-memory model server seeded with `start`, with the local
 * runner. Approval is the caller's: `apply` is the person's own yes (`mutiny run --apply`).
 * A stage that doesn't answer as it should stops the run; its answer is returned, not thrown.
 */
export async function runScriptThroughCoreTools(
  start: ModelState,
  source: string,
  options: ScriptOptions & { readonly repoRoot: string },
): Promise<CoreToolRun> {
  const modelId = start.modelId;
  // The kernel carries no trade: duct, pipe and wire are first-party add-ons, installed before any model is decided.
  installFirstPartyAddOns();
  const models = startInMemoryModelServer();
  const client = new Client({ name: "mutinybim-example", version: "1.0.0" });
  let host: ReturnType<typeof createLocalHost> | null = null;
  try {
    await models.seed(start);
    host = createLocalHost({ server: models, repoRoot: options.repoRoot, ...(options.runner ? { runner: options.runner } : {}) });
    // The local command—not an agent request—chooses whether to send apply.
    const server = createBimToolServer({ host: { ...host, ...(options.apply ? { approvals: hostDecidedApproval } : {}) }, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);
    const run = await runConnectedScript(client, { model_id: modelId, project_id: LOCAL_PROJECT_ID }, source, options);
    const model = run.applied || (run.ok && run.preview?.status === "reported") ? await models.head(modelId) : start;
    if (!model) throw new ExampleRunError("model", "The model server has no model after the run.");
    return { ...run, model };
  } finally {
    host?.dispose();
    await client.close();
    await models.close();
  }
}
