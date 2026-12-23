import { discoveryGuide, grepDeclarations, programmableDiscovery, scriptExport } from "./discovery";
import { compactReferenceHints, exampleIndex, examplePage, fitReferenceIndex, REFERENCE_INDEX_LIMIT } from "./example-index";
import { cappedElementIds, stringifyToolJson } from "../answers";
import { createHash, randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withTypeInstances, DEFAULT_SETTINGS, DISCARD_ON_MAIN, GLOBAL_LEVEL, branchApprovalsOf, MAX_EDIT_BATCH_STEPS, assistantSelectionContextSchema, branchAcceptsEdits, commandSchema, parseBranchModelId, modelSetupHostPacks, canonicalJson, checkAssistantSelection, draftElements, elementCount, elementLevel, elementValues, executeCommand, gatedRecordFeatures, HOST_VOID_POINT, hostedIds, inInterest, isDeterminationRecord, orphanedMarkups, markupOwnerWarning, elementsOfKind, partitionOf, recordsOfKinds, renameLevelReferences, slabCutKinds, summarizeMergeConflicts, surfaceBoundPlacement, withUpgradePolicy, type AssistantSelectionContext, type BimElement, type BranchBase, type BranchRef, type Command, type LinkedSurfaceSource, type MergeConflict, type ModelState } from "@permitzip/bim-kernel";
import { renderCoveragePlan, renderNeedsLinked3d } from "./render-images";
import { contentHashOf, makeItem, scriptItemSchema, scriptReadsSchema, type ScriptItem, type ScriptReads } from "@permitzip/bim-library";
import { installedFirstPartyPacks, activePackSet, PackSet, withModelStatePacks, withPackSet } from "@permitzip/bim-kernel/packs";
import {
  CLASH_DETAIL_LEVELS,
  CLASH_SCOPES,
  CLASH_SEVERITIES,
  CLASH_TYPES,
  clashOptionsIssue,
  NEXT_STEP,
  declaredReadsNext,
  kernelRefusalNext,
  scriptLinesNext,
  splitRunNext,
  RUNNER_CONTRACT,
  SLICE_FORMAT,
  ScriptOutputError,
  KIT_EXAMPLES,
  RECIPE_PACKS,
  RECIPE_STAGES,
  allKitRecipes,
  kitExample,
  analyzeScriptOutputImpacts,
  checkScriptOutput,
  checkScriptSource,
  clashLevelName,
  commandFields,
  commandNamed,
  evaluateClashReport,
  previewPlacementReport,
  originOf,
  reviewFloorFinishChange,
  type FloorFinishReview,
  evaluateSelfClashes,
  formatKitNamespaceLine,
  jsonBytes,
  junctionInputFilter,
  junctionInputRules,
  kitNamespaceCatalog,
  kitUseWarnings,
  lintScript,
  nativeFirstOutputWarnings,
  nativeFirstSourceWarnings,
  nearCommandNames,
  nearNamespaceNames,
  nearTopicNames,
  parseScriptOutput,
  partTypeItemsFromRun,
  queryKitNamespace,
  RECENT_UNDO_CHANGESETS,
  REFERENCE_TOPIC_LIMIT,
  bareOfBatch,
  discardOfBatch,
  undoOfBatch,
  readsWarnings,
  recipesForStage,
  DISCOVERY_LIMIT,
  SCRIPT_RULES,
  SENDING_SCRIPTS,
  kitTopic,
  consequencePreview,
  discoveryTopic,
  searchHits,
  runFailureWords,
  scriptAddOnReads,
  scriptPreflight,
  searchReference,
  sheetValueWarnings,
  sliceAsModel,
  sliceModel,
  stairArrivalDependencies,
  landedDiff,
  landedNeedsClashCheck,
  LANDED_FINDINGS_MS,
  verifyLandedInTurns,
  type ClashReport,
  type ModelSlice,
  type OutputCheck,
  type RawClashReportOptions,
  type RecipeStage,
  type ScriptAnalysisRequest,
  type ScriptBranchAction,
  type ScriptImpactReport,
  type ScriptExportRequest,
  type ScriptOutput,
  type ScriptRunResult,
  type ScriptUndoHistory,
  type SelfClashReport,
} from "@permitzip/bim-script";
import { PROTOCOL_FEATURES, type AgentSession } from "@permitzip/bim-sync";
import { CHANGING_TOOL, READ_ONLY_TOOL } from "../annotations";
import { interestOf } from "../area";
import { BRANCH_RULE_NOTE, MAX_TOUCHED_IDS, approvalAsks, gateFor, type ApprovalIo, type ApprovalProposal, type BranchRuleGrant } from "../approvals";
import {
  MERGE_REVIEWS_UNAVAILABLE_MESSAGE,
  NO_BRANCHES_MESSAGE,
  closeBranchSession,
  listSessionBranches,
  mergeIntoBranchSession,
  resolveMergeIntoTargets,
  REBASE_ONTO_MAIN_NESTED_WORDS,
  parentLineMergedIntoMain,
  rebaseChildRefusal,
  type AgentBranchResult,
  type BranchProposalPlan,
  type BranchProposalPlanResult,
  validateBranchModelArgs,
  rebaseBranchSession,
  resolveBranchTarget,
  resolveCloseTarget,
  sessionBranchActions,
  sliceBranchContext,
  withBranchRouting,
} from "../branches";
import { libraryPartTypesFor } from "./library-parts";
import type { LibrarySaveResult, ModelAccess, ModelArgs, ScriptAnalysisResult, ScriptExportedFile, ScriptLibrary, ScriptRenderedImage, ScriptToolHost, ToolResult } from "../host";
import { confirmedExportModel, exportSourceArgs, describeScriptExports, exportedFileFields, exportsAfterSave, partLibraryExportModel, scriptExportManifest, writeScriptExports } from "./deferred-export";
import { exportScopeIssue } from "./export-files";
import { actionReceipt, reviewInput, withActionResult } from "./action-receipt";
import { BRANCH_ARG, PROJECT_SCHEMAS, type CoreSchemas } from "../schemas";
import { BRANCH_CLOSE_APPROVAL_REASON, BRANCH_MERGE_INTO_APPROVAL_REASON, BRANCH_PROPOSAL_APPROVAL_REASON, branchActionChange, editsChange, outputHash, partTypesChange, type ScriptChangeRefusal, type ScriptChangeReport, type ScriptEditChangeReport } from "./change-summary";
import { SCRIPT_EXPIRED_WORDS, applyReplacements, keepScript, keptScriptId, notePreview, previewLinesOf, previewOf, readKeptScript, type KeptPreview, type KeptScript, type ScriptPreviewStore } from "./previews";
import { compactGovernance } from "./governance-summary";
import { buildLineExcerpt, buildReplaceFailedExcerpt, extractErrorLineNumber, grepScriptSource, sliceScriptSource, type ScriptSourceRange } from "./source-inspect";
import { SCRIPT_APPLY_TOOL, SCRIPT_SAVE_PART_TYPE_TOOL, scriptRunAllowed } from "./tier";
import { applyApprovalHooks, createApplyLedger, pinApplyAccess, refusedReplay, setApplyPhase, type ApplyAccess } from "./apply-ledger";

/** The script tools' host (kept under its first name for the hosts that already build one). */
export type ScriptToolHelpers = ScriptToolHost;

/**
 * The script tools: the primary job of the MutinyBIM tool server. The agent
 * writes a script with the open-source kit; the host runs it on a machine
 * other than this process (a hosted product: the thread's own sealed
 * machine; a local server: a fresh capped process); the kit checks its
 * output; a person approves the result before anything lands.
 *
 * - bim_script_reference: the generated kit reference (topic search, one
 *   command's fields, saved scripts), and whether a script machine exists
 *   here, so an agent learns that before it writes a script.
 * - bim_check_output: lint and syntax with line numbers, the slice the reads
 *   would send, and the kernel's checks on an output. Runs nothing.
 * - bim_run_script previews: it runs, checks and says what would change.
 *   An editing preview saves no changes or files. A read-only script can
 *   export the saved revision. A saved library script runs here only for its
 *   author or when a person approved that version.
 * - bim_apply_output (a model edit: pauses for approval, durable action row,
 *   preflight) and bim_save_part_type (the firm library: pauses for approval,
 *   never for the session) re-run the same script on approval and land the
 *   result only when it is exactly what was previewed (same output hash, same
 *   counts, same risk tier). Runs are deterministic, so a moved model is the
 *   only thing that changes the answer, and then nothing lands. An outside
 *   client may send bim_apply_output the output it made itself; the kernel
 *   checks it again and it always asks. A saved script edit carries
 *   `verification` (bim-script's verifyLanded): what landed against the
 *   preview, the findings it introduced, and one verdict.
 * - Approving a script for other agents, and installing packages, are a
 *   person's (the library screen); no tool here does either.
 * - Every landing asks the host's approval gate first, after the re-run
 *   matched the preview (approvals.ts).
 * - A script is sent once (previews.ts): on a host that keeps scripts, every
 *   answer about an inline script carries its `script_id`; later calls name
 *   the id (with exact replacements to change it), and apply_with.args lands
 *   a preview by the id, bound to what the preview ran with.
 * - Answers stay short: long lists and messages are capped and say so.
 */

const json = (value: unknown): ToolResult => ({ content: [{ type: "text", text: stringifyToolJson(value) }] });

/**
 * A command's fields for bim_script_reference. The one-line fields say everything for most commands;
 * when a nested shape had to be shortened, the concise TypeScript type comes too, not a raw JSON Schema tree.
 */
function commandAnswer(found: NonNullable<ReturnType<typeof commandFields>>): Record<string, unknown> {
  const cut = found.fields.some((f) => f.includes("{…}") || /: unknown\b/.test(f));
  return { command: found.type, from: found.from, fields: found.fields, ...(cut ? { type_shape: found.typeShape } : {}) };
}

const failure = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

const FIRM_SCOPE = "firm";
/** Part pictures (SVG text) in one preview answer: all of them together stay within this. */
const MAX_PICTURE_CHARS = 8_000;
/** The first picture alone may be this long, so one part's picture is never lost to the budget. */
const MAX_FIRST_PICTURE_CHARS = 20_000;
/** Part types listed in one preview answer (the call that saves them still names every one). */
const MAX_PART_LINES = 40;
/** Lint findings, warnings and part problems listed in one answer. */
const MAX_FINDINGS = 30;
/** A failure message an agent reads (a script's own error can be very long). */
const MAX_MESSAGE_CHARS = 1_500;
const SEED_PREFIX = "sha256:";

const MODEL_ID = z.string().min(1).max(200);
const area = { level: z.string().min(1).max(40).optional(), zone: z.string().min(1).max(40).optional() };
const readsArg = z.record(z.string(), z.unknown());
const replaceArg = z.array(z.object({ old: z.string().min(1).max(20_000), new: z.string().max(50_000), all: z.boolean().optional() })).min(1).max(40);
// The union describes each input. Usage and examples live once in the Sending scripts topic.
const scriptArg = z.union([
  z.object({ source: z.string().min(1).max(200_000), reads: readsArg.optional() }),
  z.object({ key: z.string().min(1).max(120), version: z.string().min(1).max(40) }),
  z.object({ id: z.string().min(1).max(80), replace: replaceArg.optional(), reads: readsArg.optional() }),
]);
const valuesArg = z.record(z.string(), z.union([z.string().max(400), z.number(), z.boolean()])).optional().describe("Use SI units (m for length).");
const selectionArg = z.array(z.string().min(1).max(200)).max(5000).optional();
const selectionContextArg = z.record(z.string(), z.unknown()).optional().describe("Copy the editor's attached selection JSON unchanged.");
const hashArg = z.string().regex(/^sha256:[a-f0-9]{64}$/);

function parseSelectionContext(raw: Record<string, unknown> | undefined): { readonly ok: true; readonly context: AssistantSelectionContext | undefined } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, context: undefined };
  const parsed = assistantSelectionContextSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, message: `Invalid selection_context: ${parsed.error.issues.map((i) => `${i.path.join(".") || "selection_context"}: ${i.message}`).join("; ")}` };
  }
  return { ok: true, context: parsed.data };
}

/** Bind the original approved evidence, even when the host does not keep scripts by id. */
const STOREY_PIN_REQUIRED = "The server cannot pin the reviewed rise between storeys. Upgrade the model server and preview again. Nothing changed.";

function pinnedOutputHash(hash: string, context: AssistantSelectionContext | undefined): string {
  if (!context) return hash;
  return `sha256:${createHash("sha256").update(canonicalJson({ outputHash: hash, selectionContext: context })).digest("hex")}`;
}

// Identical edits can be previewed on two copies at the same revision.
// Bind the routed branch even if the caller resends the source with no kept
// preview. Main keeps its original hash. Selection evidence already pins a line.
// A copy that read its first copy's linked models binds their revisions too:
// the same edit previewed against another registration is another preview.
function scriptPreviewHash(hash: string, context: AssistantSelectionContext | undefined, modelId: string, linkedRevisions?: readonly string[]): string {
  const bound = linkedRevisions?.length ? hashApprovalPreview({ outputHash: hash, linkedRevisions }) : hash;
  if (context || !parseBranchModelId(modelId)) return pinnedOutputHash(bound, context);
  return hashApprovalPreview({ outputHash: bound, modelId });
}

type ScriptArg = z.infer<typeof scriptArg>;

interface ResolvedScript {
  readonly source: string;
  readonly reads: ScriptReads;
  /** Seeds ids and randomness: the library item's content hash, or the inline source's. */
  readonly seed: string;
  readonly saved: ScriptItem | null;
  /** The record the script is kept under, on a host that keeps scripts (never a saved library script). */
  readonly kept: KeptScript | null;
  /** "kept": named by id as it was sent, so a landing runs with what its preview ran with. "changed": an id with replacements or new reads. */
  readonly from: "inline" | "saved" | "kept" | "changed";
}

type Resolved = { readonly ok: true; readonly script: ResolvedScript } | { readonly ok: false; readonly message: string; readonly scriptId?: string; readonly excerpt?: string; readonly next?: string };

const FIX_WITH = "To fix it send script: { id: <script_id>, replace: [{ old, new }] } with only the text that changes, not the whole script.";
const NO_KEPT_SCRIPTS = "This server keeps no scripts between calls, so it has no script ids: send the whole script as { source, reads }.";

function inspectHint(scriptId: string): string {
  return `Inspect the kept script with bim_script_reference({ script_id: "${scriptId}", lines: { start, end } }) or bim_script_reference({ script_id: "${scriptId}", grep: "<pattern>" }), then patch with script: { id: "${scriptId}", replace: [{ old, new }] }.`;
}

/** Linked revisions as a refusal names them: whole, so the next preview can pin exactly these. */
function revisionWords(revisions: readonly string[]): string {
  return `${revisions.length === 1 ? "revision" : "revisions"} ${revisions.join(", ")}`;
}

function clip(text: string, max = MAX_MESSAGE_CHARS): string {
  return text.length <= max ? text : `${text.slice(0, max)}… (${text.length - max} more characters cut)`;
}

/** The first `max` of a list, and how many were left out. */
function capped<T>(items: readonly T[], max: number): { readonly shown: readonly T[]; readonly more: number } {
  return { shown: items.slice(0, max), more: Math.max(0, items.length - max) };
}

/** Report source and output diagnostics together. One long list must not silently hide later warnings. */
function warningFields(warnings: readonly { readonly line: number }[]) {
  if (!warnings.length) return {};
  const listed = capped([...warnings].sort((a, b) => a.line - b.line), MAX_FINDINGS);
  return { warnings: listed.shown, ...(listed.more ? { more_warnings: listed.more } : {}) };
}

/**
 * The `next` of a check that found problems (the kit's `next` convention): the
 * first finding's fixed step, else the fallback (a kernel refusal's or the
 * kept script's lines). Nothing when no single step fixes it.
 */
function issueNext(body: Record<string, unknown>, fallback?: string): { next?: string } {
  const findings = Array.isArray(body.findings) ? (body.findings as { next?: unknown }[]) : [];
  const first = findings.find((f) => typeof f.next === "string")?.next;
  const next = typeof first === "string" ? first : fallback;
  return next ? { next } : {};
}

/** `next` from the first step that is known (the kit's `next` convention), or nothing. */
function nextField(...steps: readonly (string | undefined)[]): { next?: string } {
  const next = steps.find((step): step is string => typeof step === "string" && step.length > 0);
  return next ? { next } : {};
}

/** `script_id` on an answer about a kept script; `fix_with` when the script needs changing. */
function idPart(id: string | undefined, needsFix: boolean): { script_id?: string; fix_with?: string } {
  return id ? { script_id: id, ...(needsFix ? { fix_with: FIX_WITH } : {}) } : {};
}

function nowMs(helpers: ScriptToolHost): number {
  return (helpers.now?.() ?? new Date()).getTime();
}

type ReadsIssue = { readonly path: PropertyKey[]; readonly message: string };

/** One reads problem by entry: `reads.partTypes[1] "bad id" isn't a part type id …`, with the value when it is a plain one. */
function readsIssueWords(value: unknown, issue: ReadsIssue): string {
  const where = `reads${issue.path.map((k) => (typeof k === "number" ? `[${k}]` : `.${String(k)}`)).join("")}`;
  let at: unknown = issue.path.length > 0 ? value : undefined;
  for (const k of issue.path) at = at !== null && typeof at === "object" ? (at as Record<PropertyKey, unknown>)[k] : undefined;
  const shown = typeof at === "string" ? ` ${JSON.stringify(at.length > 60 ? `${at.slice(0, 60)}…` : at)}` : typeof at === "number" || typeof at === "boolean" ? ` ${String(at)}` : "";
  return `${where}${shown}${/^[a-z]/.test(issue.message) ? " " : ": "}${issue.message}`;
}

function readsProblemWords(value: unknown, issues: readonly ReadsIssue[]): string {
  return `reads isn't a script's reads: ${issues.map((i) => readsIssueWords(value, i)).join("; ")}.`;
}

type DeclaredReads = { readonly reads: ScriptReads; readonly problem: null } | { readonly reads: null; readonly problem: string };

function describeInputType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Runtime guard for `args.script` across `bim_check_output`, `bim_run_script`,
 * `bim_apply_output`, and `bim_save_part_type`. Refuses non-string fields
 * (`script.source`, `script.id`, `script.replace[i].old`, `script.replace[i].new`,
 * `script.key`, `script.version`) with a clear field-named message before any
 * string method (such as `.replace(...)`) can throw `TypeError`.
 */
export function validateScriptArg(raw: unknown): { readonly ok: true; readonly script: ScriptArg } | { readonly ok: false; readonly message: string } {
  if (!isPlainRecord(raw)) {
    return {
      ok: false,
      message: `script must be an object ({ source, reads? }, { id, replace? }, or { key, version }); got ${describeInputType(raw)}.`,
    };
  }
  if ("source" in raw && raw.source !== undefined) {
    if (typeof raw.source !== "string" || raw.source.length === 0) {
      return {
        ok: false,
        message: `script.source must be a non-empty string (got ${describeInputType(raw.source)}).`,
      };
    }
    if (raw.reads !== undefined && !isPlainRecord(raw.reads)) {
      return {
        ok: false,
        message: `script.reads must be an object when provided (got ${describeInputType(raw.reads)}).`,
      };
    }
    return { ok: true, script: raw as ScriptArg };
  }
  if (("key" in raw && raw.key !== undefined) || ("version" in raw && raw.version !== undefined)) {
    if (typeof raw.key !== "string" || raw.key.length === 0) {
      return {
        ok: false,
        message: `script.key must be a non-empty string (got ${describeInputType(raw.key)}).`,
      };
    }
    if (typeof raw.version !== "string" || raw.version.length === 0) {
      return {
        ok: false,
        message: `script.version must be a non-empty string (got ${describeInputType(raw.version)}).`,
      };
    }
    return { ok: true, script: raw as ScriptArg };
  }
  if ("id" in raw && raw.id !== undefined) {
    if (typeof raw.id !== "string" || raw.id.length === 0) {
      return {
        ok: false,
        message: `script.id must be a non-empty string (got ${describeInputType(raw.id)}).`,
      };
    }
    if (raw.replace !== undefined) {
      if (!Array.isArray(raw.replace) || raw.replace.length === 0) {
        return {
          ok: false,
          message: `script.replace must be a non-empty array of { old, new } string replacements (got ${describeInputType(raw.replace)}).`,
        };
      }
      for (let i = 0; i < raw.replace.length; i++) {
        const entry: unknown = raw.replace[i];
        if (!isPlainRecord(entry)) {
          return {
            ok: false,
            message: `script.replace[${i}] must be an object with string "old" and "new" fields (got ${describeInputType(entry)}).`,
          };
        }
        if (typeof entry.old !== "string" || entry.old.length === 0) {
          return {
            ok: false,
            message: `script.replace[${i}].old must be a non-empty string (got ${describeInputType(entry.old)}).`,
          };
        }
        if (typeof entry.new !== "string") {
          return {
            ok: false,
            message: `script.replace[${i}].new must be a string (got ${describeInputType(entry.new)}).`,
          };
        }
        if (entry.all !== undefined && typeof entry.all !== "boolean") {
          return {
            ok: false,
            message: `script.replace[${i}].all must be a boolean when provided (got ${describeInputType(entry.all)}).`,
          };
        }
      }
    }
    if (raw.reads !== undefined && !isPlainRecord(raw.reads)) {
      return {
        ok: false,
        message: `script.reads must be an object when provided (got ${describeInputType(raw.reads)}).`,
      };
    }
    return { ok: true, script: raw as ScriptArg };
  }
  return {
    ok: false,
    message: `script must specify a non-empty string "source", a kept script "id", or a saved "key" and "version".`,
  };
}

/** The reads a script's text declares as plain values: valid, or what is wrong with them; null when they aren't plain values. */
function readDeclaredReads(source: string): DeclaredReads | null {
  if (typeof source !== "string") return null;
  // One inner object level admits literal { xMm, yMm } points. Keep parsing data only.
  const literal = /\breads\s*:\s*(\{(?:[^{}]|\{[^{}]*\})*\})/.exec(source)?.[1];
  if (!literal) return null;
  const asJson = literal
    .replace(/'/g, '"')
    .replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":')
    .replace(/,\s*([}\]])/g, "$1");
  let value: unknown;
  try {
    value = JSON.parse(asJson);
  } catch {
    // Not plain values (a variable, a spread): the caller asks for reads instead.
    return null;
  }
  const parsed = scriptReadsSchema.safeParse(value);
  if (parsed.success) return { reads: parsed.data, problem: null };
  return { reads: null, problem: `The reads this script declares aren't valid: ${parsed.error.issues.map((i) => readsIssueWords(value, i)).join("; ")}. Fix it in the script's reads.` };
}

/**
 * The reads a script declares, read from its source when they are written as
 * plain values (`reads: { levels: true, kinds: ["wall"] }`); null when they
 * aren't, or aren't valid (`declaredReadsProblem` says why). The run still
 * checks them against what the script really declares.
 */
export function declaredReadsOf(source: string): ScriptReads | null {
  return readDeclaredReads(source)?.reads ?? null;
}

/** What is wrong with the plain-value reads a script declares, entry by entry; null when they are valid or aren't plain values. */
export function declaredReadsProblem(source: string): string | null {
  return readDeclaredReads(source)?.problem ?? null;
}

type ScriptText =
  | { readonly ok: true; readonly source: string; readonly reads: ScriptReads | null; readonly readsProblem: string | null; readonly base: KeptScript | null; readonly changed: boolean }
  | { readonly ok: false; readonly message: string; readonly scriptId?: string; readonly excerpt?: string };

/** The text and reads of a script sent inline or named by id (with its replacements made). */
async function scriptText(store: ScriptPreviewStore | null, ownerId: string, arg: Exclude<ScriptArg, { key: string }>, now: number): Promise<ScriptText> {
  const checked = validateScriptArg(arg);
  if (!checked.ok) return { ok: false, message: checked.message };
  if ("key" in checked.script) {
    return { ok: false, message: `script must specify inline "source" or a kept script "id", not a saved "key".` };
  }
  const safeArg = checked.script;
  if ("source" in safeArg) {
    if (safeArg.reads === undefined) {
      const declared = readDeclaredReads(safeArg.source);
      if (declared) return { ok: true, source: safeArg.source, reads: declared.reads, readsProblem: declared.problem, base: null, changed: false };
      return { ok: true, source: safeArg.source, reads: null, readsProblem: "Give reads beside source: this script's reads couldn't be read from its text (they are plain values when they can be: reads: { levels: true }).", base: null, changed: false };
    }
    const reads = scriptReadsSchema.safeParse(safeArg.reads);
    return { ok: true, source: safeArg.source, reads: reads.success ? reads.data : null, readsProblem: reads.success ? null : readsProblemWords(safeArg.reads, reads.error.issues), base: null, changed: false };
  }
  if (!store) return { ok: false, message: NO_KEPT_SCRIPTS };
  const base = await readKeptScript(store, ownerId, safeArg.id, now);
  if (!base) return { ok: false, message: SCRIPT_EXPIRED_WORDS };
  if (!safeArg.replace && safeArg.reads === undefined) return { ok: true, source: base.source, reads: base.reads, readsProblem: null, base, changed: false };
  const replaced = safeArg.replace ? applyReplacements(base.source, safeArg.replace) : { ok: true as const, source: base.source };
  if (!replaced.ok) {
    const excerpt = replaced.failedOld
      ? buildReplaceFailedExcerpt(replaced.sourceAfterPrior ?? base.source, replaced.failedOld, replaced.matchedLines)
      : undefined;
    return { ok: false, message: replaced.message, scriptId: base.id, ...(excerpt ? { excerpt } : {}) };
  }
  if (safeArg.reads !== undefined) {
    const reads = scriptReadsSchema.safeParse(safeArg.reads);
    return { ok: true, source: replaced.source, reads: reads.success ? reads.data : null, readsProblem: reads.success ? null : readsProblemWords(safeArg.reads, reads.error.issues), base, changed: true };
  }
  // A replacement that changes the reads the script declares changes the reads it runs with, when the kept reads were the declared ones.
  const before = declaredReadsOf(base.source);
  const follows = before !== null && canonicalJson(before) === canonicalJson(base.reads);
  return { ok: true, source: replaced.source, reads: (follows ? declaredReadsOf(replaced.source) : null) ?? base.reads, readsProblem: null, base, changed: true };
}

/** Keeps a script on a host that keeps them; a store that fails is logged and the answer goes on without an id. */
async function keepQuietly(store: ScriptPreviewStore | null, ownerId: string, source: string, reads: ScriptReads, now: number): Promise<KeptScript | null> {
  if (!store) return null;
  try {
    return await keepScript(store, ownerId, source, reads, now);
  } catch (err) {
    console.error("[mcp:bim-scripts] the script couldn't be kept; the answer carries no script id", err);
    return null;
  }
}

/** Runs that stopped on a cap, per thread: the same script, values and model revision is answered, not run again. */
const STOPPED = new Map<string, Map<string, Extract<ScriptRunResult, { ok: false }>>>();

function stoppedKey(seed: string, values: unknown, revision: number): string {
  return `${seed}\u0000${canonicalJson(values ?? {})}\u0000${revision}`;
}

function inlineSeed(source: string, reads: ScriptReads): string {
  return `${SEED_PREFIX}${createHash("sha256").update(canonicalJson({ source, reads })).digest("hex")}`;
}

function authoredBy(item: ScriptItem, callerId: string): boolean {
  return item.authors.some((a) => a.subject === callerId || a.onBehalfOf?.subject === callerId);
}

async function resolveScript(helpers: ScriptToolHost, extra: unknown, lib: ScriptLibrary, arg: ScriptArg): Promise<Resolved> {
  const checked = validateScriptArg(arg);
  if (!checked.ok) return { ok: false, message: checked.message };
  const safeArg = checked.script;
  if ("key" in safeArg) {
    const item = (await lib.scripts()).map((s) => s.body).find((s) => s.key === safeArg.key && s.version === safeArg.version);
    if (!item) return { ok: false, message: `No script ${safeArg.key} ${safeArg.version} in a library you can read. bim_script_reference({ library: "list" }) lists them.`, next: NEXT_STEP.listLibrary };
    const seed = item.contentHash ?? contentHashOf(makeItem("script", item));
    const allowed = await scriptRunAllowed(lib.approvals, { key: item.key, version: item.version, hash: seed, authoredByCaller: authoredBy(item, lib.callerId) });
    if (!allowed.ok) return { ok: false, message: allowed.message };
    return { ok: true, script: { source: item.source, reads: item.manifest.reads, seed, saved: item, kept: null, from: "saved" } };
  }
  const store = helpers.previews?.(extra) ?? null;
  const now = nowMs(helpers);
  const text = await scriptText(store, lib.callerId, safeArg, now);
  if (!text.ok) return text;
  if (!text.reads) return { ok: false, message: text.readsProblem ?? "Give the script's reads." };
  // Kept before it is checked, so a script that can't run yet is fixed by id, not sent again.
  const kept = !text.changed && text.base ? text.base : await keepQuietly(store, lib.callerId, text.source, text.reads, now);
  const issues = checkScriptSource(text.source);
  if (issues.length > 0) {
    const message = `The script can't run: it ${issues.join(" It ")}`;
    const errLine = extractErrorLineNumber(message);
    const excerpt = errLine !== null ? buildLineExcerpt(text.source, errLine) : null;
    return { ok: false, message, ...(kept ? { scriptId: kept.id } : {}), ...(excerpt ? { excerpt } : {}), ...(kept && excerpt && errLine !== null ? { next: scriptLinesNext(kept.id, errLine) } : {}) };
  }
  return { ok: true, script: { source: text.source, reads: text.reads, seed: inlineSeed(text.source, text.reads), saved: null, kept, from: "source" in safeArg ? "inline" : text.changed ? "changed" : "kept" } };
}

/** What a failed resolve answers: the words, and the script's id when it was kept (so the fix is a replacement). */
function unresolved(resolved: Extract<Resolved, { ok: false }>): ToolResult {
  return json({
    status: "refused",
    message: resolved.message,
    ...(resolved.excerpt ? { excerpt: resolved.excerpt } : {}),
    ...idPart(resolved.scriptId, true),
    ...(resolved.excerpt && resolved.scriptId ? { fix_hint: inspectHint(resolved.scriptId) } : {}),
    ...(resolved.next ? { next: resolved.next } : {}),
    nothing_changed: true,
  });
}

type RunValues = Record<string, string | number | boolean>;

/**
 * What a landing runs with. A script named by id runs with exactly what its
 * preview ran with (the preview noted on the kept script for this project,
 * model and output); a call that names other values, another selection or
 * another area is refused, so nothing can change between the preview the
 * person saw and the run that lands. Other script forms run with the call's
 * own arguments, as they always have.
 */
function landingRun(script: ResolvedScript, call: { project_id: string; model_id?: string | undefined; branch?: string | undefined; level?: string | undefined; zone?: string | undefined; values?: RunValues | undefined; selection?: string[] | undefined; selection_context?: AssistantSelectionContext | undefined; output_hash: string; action_receipt_id?: string }, checks: { readonly area: boolean } = { area: true }): { readonly ok: true; readonly values: RunValues; readonly selection: string[] | undefined } | { readonly ok: false; readonly message: string } {
  if (script.from === "changed") return { ok: false, message: "This script was changed after its preview. Preview it with bim_run_script first, then land that preview's apply_with.args." };
  if (script.from !== "kept" || !script.kept) return { ok: true, values: valuesOf(call.values), selection: call.selection };
  const preview = previewOf(script.kept, { projectId: call.project_id, modelId: call.model_id ?? null, outputHash: call.output_hash, actionReceipt: call.action_receipt_id });
  if (!preview) return { ok: false, message: "No preview of this script on this model made that output: it was previewed on another model, changed since, or the preview has expired. Run bim_run_script again and use its apply_with.args unchanged." };
  const differs = (given: unknown, previewed: unknown) => given !== undefined && canonicalJson(given) !== canonicalJson(previewed);
  if (preview.branch !== undefined && (call.branch ?? null) !== preview.branch) return { ok: false, message: "The branch in this call isn't the one the preview ran on. Use apply_with.args unchanged." };
  if (checks.area && ((call.level ?? null) !== preview.level || (call.zone ?? null) !== preview.zone)) return { ok: false, message: "The level or zone in this call isn't the one the preview ran on. Use apply_with.args unchanged." };
  if (differs(call.values, preview.values)) return { ok: false, message: "The values in this call aren't the ones the preview ran with. Leave values out (the preview's are used), or preview again with the new values." };
  if (differs(call.selection, preview.selection ?? [])) return { ok: false, message: "The selection in this call isn't the one the preview ran with. Leave selection out (the preview's is used), or preview again." };
  if (canonicalJson(call.selection_context ?? null) !== canonicalJson(preview.selectionContext ?? null)) return { ok: false, message: "The attached selection in this call isn't the preview's. Use apply_with.args unchanged." };
  return { ok: true, values: { ...preview.values }, selection: preview.selection ? [...preview.selection] : undefined };
}

/** Notes a successful preview on its kept script; false (logged) when the host's store failed, and the answer then carries the whole script. */
async function notePreviewQuietly(store: ScriptPreviewStore | null, script: KeptScript | null, preview: KeptPreview): Promise<boolean> {
  if (!store || !script) return false;
  try {
    await notePreview(store, script, preview);
    return true;
  } catch (err) {
    console.error("[mcp:bim-scripts] the preview couldn't be kept; apply_with.args carries the whole script", err);
    return false;
  }
}

/** The script as apply_with.args carries it when it isn't kept by id: a saved script by key, an inline one whole. */
function scriptEcho(script: ResolvedScript): { key: string; version: string } | { source: string; reads: ScriptReads } {
  return script.saved ? { key: script.saved.key, version: script.saved.version } : { source: script.source, reads: script.reads };
}

/**
 * The features a script's slice carries: what the model server advertises out
 * of the protocol's features and the kernel's gated record shapes (ceilings,
 * quantities, …). The server advertises both (`serverProtocol`), so a slice
 * built from the protocol list alone refuses shapes the server stores.
 */
export function sliceFeatures(policy: (feature: string) => boolean): string[] {
  return [...new Set([...Object.values(PROTOCOL_FEATURES), ...gatedRecordFeatures()])].filter((f) => policy(f));
}

const EMPTY_SLICE: ModelSlice = { format: SLICE_FORMAT, version: 1, modelId: "none", revision: 0, reads: {}, selection: [], elements: {}, connections: [], settings: DEFAULT_SETTINGS, features: [] };

interface ScriptInput {
  readonly slice: ModelSlice;
  readonly head: ModelState;
  readonly readSurfaces?: ReadBoundSurfaces;
  readonly branch?: string;
  readonly branchRef?: BranchRef | null;
  readonly branches?: readonly BranchRef[];
  readonly branchesAvailable?: boolean;
  /** The model server previews and lands merges (`branches:merge`): a merge proposal has somewhere to go. */
  readonly mergeAvailable?: boolean;
  /** The host's recheck of access and the linked registration this run read (a working copy reading its first copy's links). */
  readonly verifyLinks?: () => Promise<boolean>;
  /** The revisions that guarded read saw, in the host's order. The preview is bound to them and the apply checks them again. */
  readonly linkedRevisions?: readonly string[];
  /** Uncapped host-provided linked sources when already fetched for this run. */
  readonly hostLinkedSources?: readonly LinkedSurfaceSource[];
  /** Diagnostic note when linked surfaces were requested (`reads.linked` / linked queries) but unavailable or failed to load. */
  readonly linkedNote?: string;
  /** Element IDs modified on the model server between `baseRevision` and `head.revision` when `head.revision > baseRevision`. */
  readonly interveningChangedIds?: readonly string[];
  /** Reads Main at this branch's start for a discard's ids, on the script's own branch (#1335). */
  readonly readBranchBase?: (ids: readonly string[]) => Promise<{ readonly ok: true; readonly base: BranchBase } | { readonly ok: false; readonly reason: string }>;
}

interface RunOnModel extends ScriptInput {
  readonly result: ScriptRunResult;
  /** A discard's base, read after the run for exactly the ids its output names; or why it couldn't be. */
  readonly branchBase?: { readonly ok: true; readonly base: BranchBase } | { readonly ok: false; readonly reason: string };
}

/** `skip`: answers instead of running (a run already stopped on a cap with this script, values and revision). */
type Skip = (slice: ModelSlice) => ScriptRunResult | null;

interface SurfaceReadScope {
  readonly includeSlabSubjects?: boolean;
  readonly touchedIds?: readonly string[];
  /** A checks script can request the readers of a slab or a specific level. */
  readonly selectedIds?: readonly string[];
  /** The storey a clash report names, and the ids that report is limited to. */
  readonly reportLevel?: string;
  readonly reportIds?: ReadonlySet<string>;
}
type ReadBoundSurfaces = (model: ModelState, subjects: Iterable<BimElement>, options: SurfaceReadScope) =>
  Promise<{ model: ModelState; snapshot?: ModelState; before?: ModelState }>;

/**
 * A beam in the edit area can be named by a contact on the storey below.
 * Only a report explicitly requesting another storey may look up those contacts.
 * The runner's input slice and the saved-revision cache stay scoped as before.
 */
function reportLevelContacts(
  args: ModelArgs, base: ModelState, model: ModelState, rules: ReturnType<typeof junctionInputRules>, options: SurfaceReadScope,
) {
  if (!args.level || !options.reportLevel || options.reportLevel === args.level || !rules.length) return;
  const level = clashLevelName(model, options.reportLevel);
  if (!level || level === args.level) return;
  const area = interestOf(level, args.zone);
  const touched = options.reportIds;
  const changed = options.touchedIds ?? [];
  const kinds = touched && new Set<string | undefined>([...touched].map(id => (model.elements[id] ?? base.elements[id])?.kind));
  const relevant = rules.filter(({ reads }) => !kinds || !reads || reads.some(kind => kinds.has(kind)));
  if (!relevant.length) return;

  return (full: ModelState, dependencies: Record<string, BimElement>) => withModelStatePacks(model, () => {
    // Resolve indirect inputs (e.g. a new hosted cut) against the preview.
    const elements = draftElements(full.elements);
    const renamed = new Map<string, string>();
    for (const id of changed) {
      const edited = model.elements[id];
      const saved = full.elements[id];
      if (edited?.kind === "level" && saved?.kind === "level" && edited.name !== saved.name) {
        renamed.set(saved.name, edited.name);
      }
      if (edited) elements[id] = edited;
      else if (base.elements[id]) delete elements[id];
    }
    // The edit ran in the script's area. Apply the same level rename to
    // off-area records used by the report, without changing the saved snapshot.
    const forReport = (el: BimElement) => {
      const from = el.partition?.level;
      const to = from && renamed.get(from);
      return from && to ? renameLevelReferences(el, from, to) ?? el : el;
    };
    const after = { ...full, elements };
    const selected = touched && junctionInputFilter(after, touched, full);
    for (const rule of relevant) {
      for (const saved of recordsOfKinds(full.elements, rule.kinds)) {
        if (model.elements[saved.id] || base.elements[saved.id]) continue;
        const subject = forReport(saved);
        if (!inInterest(partitionOf(subject), area)) continue;
        const ids = rule.dependencyIds(after, subject);
        if (selected && !selected(subject, rule.dependencyIds, ids)) continue;
        dependencies[subject.id] = subject;
        for (const id of ids) {
          const input = elements[id];
          if (input && !model.elements[id] && !base.elements[id]) dependencies[id] = forReport(input);
        }
      }
    }
  });
}

/** A scoped session cannot tell whether an absent surface was deleted or is on another storey. */
function scopedSurfaceReader(helpers: ScriptToolHelpers, extra: unknown, args: ModelArgs, base: ModelState): ReadBoundSurfaces | undefined {
  if (!args.level && !args.zone) return undefined;
  const cutKinds = withModelStatePacks(base, slabCutKinds);
  const junctions = withModelStatePacks(base, junctionInputRules);
  const junctionKinds = new Set<string>(junctions.flatMap(rule => rule.kinds));
  // An unbound stair can still have off-area inputs for another pack's junction rule.
  const otherJunctionKinds = new Set<string>(junctions.flatMap(rule => rule.requiresArrivalSlab ? [] : rule.kinds));
  // A junction of these kinds reads what `dependencyIds` names and nothing else. A stair arrival also looks up its readers.
  const arrivalKinds = new Set<string>(junctions.flatMap(rule => rule.requiresArrivalSlab ? rule.kinds : []));
  const namedInputKinds = new Set<string>([...otherJunctionKinds].filter(kind => !arrivalKinds.has(kind)));
  // A registered cut can be hosted on these kinds from outside the area.
  const cutHostKinds = withModelStatePacks(base, () => new Set<string>(activePackSet().items(HOST_VOID_POINT).flatMap(row => row.hostKinds)));
  // The slice and the host preview share one immutable snapshot. Cache the
  // resolved inputs per subject until the preview changes its references.
  let snapshot: ModelState | undefined;
  const read = new Map<string, readonly BimElement[] | null>();
  const resolvedJunctions = new Map<string, BimElement>();
  return async (model, subjects, options) => {
    const needed = new Set<string>();
    const candidates = new Set<string>();
    const collect = (element: BimElement) => {
      if (element.kind === "wall" && element.endAttachments) {
        for (const attachment of [element.endAttachments.start, element.endAttachments.end]) {
          if (!attachment) continue;
          const id = attachment.wallId;
          if (model.elements[id]?.kind === "wall" || (!model.elements[id] && !base.elements[id])) needed.add(id);
        }
      }
      // The slab can be the sole edited element when a bound wall keeps its saved body.
      if (options.includeSlabSubjects && cutKinds.length > 0 && element.kind === "slab" && base.elements[element.id]?.kind === "slab") {
        needed.add(element.id);
      }
      const bound = surfaceBoundPlacement(element);
      if (!bound) return;
      for (const [binding, slabRole] of [[bound.topSurface, "structure"], [bound.baseSurface, "floor"]] as const) {
        // Keep deletions made by a preview, even while the stored revision still contains the surface.
        if (binding?.elementId === undefined) continue;
        const id = binding.elementId;
        const target = model.elements[id];
        if (!target && !base.elements[id]) needed.add(id);
        // A slab within the area may still have a cut hosted outside it.
        if (cutKinds.length > 0 && target?.kind === "slab" && base.elements[id] && binding.to === slabRole) needed.add(id);
      }
    };
    // A landing slab and the stair arriving there can be in different areas. A
    // floor-only edit needs the reverse lookup even if the stair is off screen.
    const arrivalSubjects: BimElement[] = [];
    const touched = new Set(options.touchedIds);
    const levelIds = options.selectedIds ? new Set(options.selectedIds) : touched;
    const reverse = !!(options.touchedIds || options.selectedIds);
    for (const element of subjects) {
      collect(element);
      const stair = String(element.kind) === "architecture.stair";
      const slabId = stair ? (element as { values?: Readonly<Record<string, unknown>> }).values?.["architecture.arrival_slab"] : undefined;
      const bound = typeof slabId === "string" && slabId.length > 0;
      if (bound || otherJunctionKinds.has(element.kind)) needed.add(element.id);
      if (bound || (reverse && (
        element.kind === "slab" || element.kind === "element_type" || cutKinds.includes(element.kind) || (element.kind === "level" && levelIds.has(element.id))
      ))) arrivalSubjects.push(element);
    }
    // Keep the old dependency as a lookup key, never as the new geometry.
    for (const id of touched) {
      const old = base.elements[id];
      if (old && (cutKinds.includes(old.kind) || (!model.elements[id] && (old.kind === "slab" || old.kind === "level")))) arrivalSubjects.push(old);
    }
    // A wall, its level or an opening type can be edited without editing the saved junction.
    if (options.touchedIds && junctions.length) withModelStatePacks(model, () => {
      const selected = junctionInputFilter(model, touched, base);
      // An off-area opening can be the only link to an edited type. Likewise
      // an off-area wall can be the only link to its level.
      const sharedEdit = [...touched].some(id => {
        const kind = (model.elements[id] ?? base.elements[id])?.kind;
        return kind === "element_type" || kind === "level";
      });
      for (const rule of junctions) {
        for (const subject of recordsOfKinds(model.elements, rule.kinds)) {
          if (needed.has(subject.id) && !candidates.has(subject.id)) continue;
          if (selected(subject, rule.dependencyIds)) {
            needed.add(subject.id);
            candidates.delete(subject.id);
          } else if (sharedEdit) {
            needed.add(subject.id);
            candidates.add(subject.id);
          }
        }
      }
    });
    const readContacts = reportLevelContacts(args, base, model, junctions, options);
    if (!needed.size && !arrivalSubjects.length && !readContacts) return { model };
    const dependencies: Record<string, BimElement> = {};
    const add = (dep: BimElement) => {
      if (!model.elements[dep.id] && !base.elements[dep.id]) dependencies[dep.id] = dep;
    };
    // A level or slab can require a reverse lookup even without a visible stair.
    for (const subject of arrivalSubjects) needed.add(subject.id);
    // A chain of attachments may cross the area boundary in either direction.
    // Always use the preview's version of a wall that is already here.
    for (const id of needed) {
      const target = model.elements[id] ?? read.get(id)?.[0];
      // The script may have changed a contact since its input slice was read.
      if (resolvedJunctions.has(id) && resolvedJunctions.get(id) !== target) read.delete(id);
      if (target?.kind === "wall") collect(target);
    }
    const resolveInputs = (full: ModelState) => {
      if (readContacts) {
        readContacts(full, dependencies);
        // A newly loaded contact wall can itself name an off-storey roof, slab or wall.
        for (const element of Object.values(dependencies)) if (element.kind === "wall") collect(element);
      }
      if (arrivalSubjects.length) {
        // Overlay only preview writes. Deleted elements stay deleted even when
        // a stair on a different storey still names them.
        const elements = draftElements(full.elements);
        for (const id of touched) {
          const edited = model.elements[id];
          if (edited) elements[id] = edited;
          else delete elements[id];
        }
        for (const dep of stairArrivalDependencies({ ...full, elements }, arrivalSubjects)) {
          add(dep);
          if (junctionKinds.has(dep.kind)) needed.add(dep.id);
        }
      }
      for (const id of needed) {
        const known = model.elements[id] ?? dependencies[id];
        if (known?.kind === "wall") {
          collect(known);
          continue;
        }
        if (read.has(id)) continue;
        // Resolve the preview's references at the same revision, including hosted
        // openings outside the area. Only missing records are added below.
        if (known && junctionKinds.has(known.kind)) {
          const ids = withModelStatePacks(model, () => new Set(junctions.flatMap(rule =>
            rule.kinds.includes(known.kind) ? rule.dependencyIds(full, known) : [])));
          const related: BimElement[] = [];
          for (const key of ids) {
            const input = full.elements[key];
            if (input) related.push(input);
          }
          read.set(id, related);
          resolvedJunctions.set(id, known);
          continue;
        }
        const target = full.elements[id];
        if (!target) { read.set(id, null); continue; }
        if (target.kind === "wall") collect(target);
        const related = [target];
        const level = elementLevel(full.elements, target);
        if (level) related.push(level);
        if (target.kind === "slab" && cutKinds.length > 0) {
          for (const hostedId of hostedIds(full.elements, id)) {
            const hosted = full.elements[hostedId];
            if (hosted && cutKinds.includes(hosted.kind)) related.push(hosted);
          }
        }
        read.set(id, related);
      }
    };
    if (snapshot) resolveInputs(snapshot);
    // A junction whose named inputs are all in this slice has nothing to read outside the area.
    const here = new Set<string>();
    if (!snapshot && !arrivalSubjects.length) withModelStatePacks(model, () => {
      for (const id of needed) {
        const known = model.elements[id];
        if (!known || read.has(id) || !namedInputKinds.has(known.kind)) continue;
        const ids = junctions.flatMap(rule => rule.kinds.includes(known.kind) ? rule.dependencyIds(model, known) : []);
        if (ids.every(key => {
          const input = model.elements[key];
          return input !== undefined && !cutHostKinds.has(input.kind);
        })) here.add(id);
      }
    });
    if ((readContacts && !snapshot) || [...needed].some(id => model.elements[id]?.kind !== "wall" && !read.has(id) && !here.has(id))) {
      // Name the branch this run is on. Without it the host opens the thread's active branch.
      const whole = { project_id: args.project_id, model_id: args.model_id, ...(args.branch !== undefined ? { branch: args.branch } : {}) };
      await helpers.withModel(extra, whole, async (session) => {
        const full = session.model();
        if (full.modelId !== base.modelId || full.revision !== base.revision) {
          throw new ScriptToolRefusal("The model changed while checking a bound surface outside this area. Run the check again.");
        }
        snapshot = full;
        resolveInputs(full);
      });
    }
    for (const id of needed) {
      const related = read.get(id) ?? [];
      if (candidates.has(id) && !related.some(input => touched?.has(input.id))) continue;
      for (const element of related) add(element);
    }
    const resolved = Object.keys(dependencies).length ? { ...model, elements: { ...model.elements, ...dependencies } } : model;
    // Carry only the saved versions of the off-area inputs already selected
    // for this report. A level rename can remove a legacy name match.
    if (snapshot && resolved !== model && options.touchedIds?.some(id => {
      const old = base.elements[id], next = model.elements[id];
      return old?.kind === "level" && (next?.kind !== "level" || old.name !== next.name);
    })) {
      const elements = draftElements(base.elements);
      for (const id of Object.keys(dependencies)) {
        const saved = snapshot.elements[id];
        if (saved) elements[id] = saved;
      }
      return { model: resolved, snapshot, before: { ...base, elements } };
    }
    return { model: resolved, snapshot };
  };
}

async function scriptReadSlice(
  head: ModelState,
  build: (model: ModelState, arrivalLevelReaders: boolean) => ModelSlice,
  readSurfaces: ReadBoundSurfaces | undefined,
  script: Pick<ResolvedScript, "source" | "reads">,
): Promise<ModelSlice> {
  const { reads } = script;
  const usesChecks = /\bchecks\b/.test(script.source);
  // A level catalogue alongside a selection is often just a name lookup.
  // Include readers for level checks and edits even alongside other reads.
  const onlyLevels = !reads.ids?.length && !reads.kinds?.some(kind => kind !== "level");
  const editsLevels = /\b(?:create_level|update_level|sync_levels|delete_elements)\b|\.\s*(?:level|syncLevels)\s*\(/.test(script.source);
  const levelReaders = usesChecks && (onlyLevels || editsLevels) && !!(reads.all || reads.levels || reads.kinds?.includes("level"));
  const slice = build(head, levelReaders);
  if (!readSurfaces) return slice;
  const subjects = Object.values(slice.elements);
  const selectedIds = levelReaders ? subjects.filter(el => el.kind === "level").map(el => el.id)
    : reads.ids === "selection" ? slice.selection : reads.ids ?? [];
  // A newly created stair can bind a slab before the model has any reverse
  // references. Its material still depends on cutters outside this area.
  const { model, snapshot } = await readSurfaces(head, subjects, usesChecks ? { selectedIds, includeSlabSubjects: true } : {});
  const scoped = model === head ? slice : build(model, levelReaders);
  // A level or zone may contain every record we sent without covering the model.
  // Only certify coverage against an already fetched snapshot at the same revision.
  if (!scoped.complete || (snapshot && elementCount(scoped.elements) === elementCount(snapshot.elements)
    && scoped.connections.length === snapshot.connections.length)) return scoped;
  const { complete: _complete, ...partial } = scoped;
  return partial;
}

const MAX_SLICE_LINKED_SOURCES = 32;
const MAX_SLICE_LINKED_ELEMENTS = 20_000;
// A render option such as { linkedModels: false } does not read ctx.model.linkedModels().
const LINKED_SCRIPT_USAGE_RE = /\b(?:linkedModels(?!\s*:)|linkedWalls|linkedOpenings|linkedSpaces|linkedElements|snapToLinkedWall|surfacesAt|thermalShellFromLink)\b|\bchecks\s*\.\s*(?:clashes|clashReport|doorClearance)\b/;
const NO_LINKED_GEOMETRY = "This host does not provide linked geometry to scripts. Linked obstacles were not checked. Verify references in the editor.";
/** A script that reads `branches.list` / `branches.current` (or a `proposal`) sees each branch's open merge proposal and its checks. */
const PROPOSALS_SCRIPT_USAGE_RE = /\b(?:branches|proposal)\b/;
const PRIORITY_LINKED_KINDS: ReadonlySet<string> = new Set([
  "wall",
  "curtain_wall",
  "column",
  "beam",
  "slab",
  "roof",
  "stair",
  "mep",
  "covering",
  "space",
  "door",
  "window",
  "opening",
]);

export function boundLinkedSources(sources: readonly LinkedSurfaceSource[]): readonly LinkedSurfaceSource[] {
  const limited = sources.slice(0, MAX_SLICE_LINKED_SOURCES);
  let total = 0;
  for (const s of limited) total += s.elements.length;
  if (total <= MAX_SLICE_LINKED_ELEMENTS) return limited;
  // Partition in one scan. Allocate priority obstacles before low-priority elements.
  const buckets = limited.map((s) => {
    const primary: LinkedSurfaceSource["elements"][number][] = [];
    const rest: LinkedSurfaceSource["elements"][number][] = [];
    for (const e of s.elements) {
      if (PRIORITY_LINKED_KINDS.has(e.kind.trim().toLowerCase())) primary.push(e);
      else rest.push(e);
    }
    return { source: s, primary, rest, kept: [] as LinkedSurfaceSource["elements"][number][] };
  });
  let remaining = MAX_SLICE_LINKED_ELEMENTS;
  for (const tier of ["primary", "rest"] as const) {
    if (remaining <= 0) break;
    // Assign smaller models first so their unused shares are redistributed.
    // Sort a copy of at most 32 buckets, keeping the output in source order.
    const ordered = [...buckets].sort((a, b) => a[tier].length - b[tier].length);
    for (const [i, bucket] of ordered.entries()) {
      const share = Math.ceil(remaining / (ordered.length - i));
      const take = bucket[tier].slice(0, share);
      bucket.kept.push(...take);
      remaining -= take.length;
    }
  }
  const out: LinkedSurfaceSource[] = [];
  for (const b of buckets) {
    if (b.kept.length > 0) out.push({ ...b.source, elements: b.kept });
  }
  return out;
}

/** The host clash report can use all sources even when the in-script slice cannot. */
function linkedSliceCoverage(input: ScriptInput) {
  const available = input.hostLinkedSources;
  if (!available?.length) return undefined;
  const used = input.slice.linkedSources ?? [];
  const elementsAvailable = available.reduce((sum, source) => sum + source.elements.length, 0);
  const elementsUsed = used.reduce((sum, source) => sum + source.elements.length, 0);
  if (used.length === available.length && elementsUsed === elementsAvailable) return undefined;
  return {
    partial: true, models_used: used.length, models_available: available.length,
    elements_used: elementsUsed, elements_available: elementsAvailable,
  };
}

/** A missing review store leaves waiting status unknown. The branch list and access checks stay authoritative. */
async function waitingProposals(helpers: ScriptToolHelpers, extra: unknown, projectId: string, session: AgentSession, branches: readonly BranchRef[]) {
  const actions = await helpers.branches?.(extra as never, projectId);
  try {
    return await actions?.proposals?.({ session, branches });
  } catch {
    console.warn("[bim-mcp] Merge proposal lookup failed. Branches have no waiting status for this read.");
    return undefined;
  }
}

/** Use the caller's existing session. A missing or truncated history cannot establish disjoint work. */
async function changesSince(session: AgentSession, from: number | undefined, to: number): Promise<readonly string[] | undefined> {
  if (from === undefined || to <= from || typeof session.request !== "function") return undefined;
  try {
    const ans = await session.request({ type: "changed_between", from, to });
    if (ans.type === "changed_between_result" && !ans.truncated) return ans.ids;
  } catch {
    // Older authorities may not support history:revision_reads.
  }
  return undefined;
}

/** Read the identical allowed slice for a preview, re-run and a post-approval freshness check. */
async function scriptInputFor(helpers: ScriptToolHelpers, extra: unknown, args: { project_id: string; model_id?: string; branch?: string; level?: string; zone?: string; selection?: string[]; selection_context?: AssistantSelectionContext; seedRevision?: number; baseRevision?: number }, script: ResolvedScript): Promise<ScriptInput> {
  const pin = args.selection_context;
  if (pin && (args.project_id !== pin.project_id || args.model_id !== pin.model_id ||
      (args.selection !== undefined && canonicalJson(args.selection) !== canonicalJson(pin.element_ids)))) {
    throw new ScriptToolRefusal("Use the attached selection's exact project, model and element IDs. Nothing was retargeted.", "selection_context_mismatch");
  }
  if (!args.model_id) {
    if (Object.keys(script.reads).length > 0) throw new ScriptToolRefusal("This script reads the model; give model_id.");
    const empty = sliceAsModel(EMPTY_SLICE);
    return { slice: sliceModel(empty, {}, [], []), head: empty };
  }
  const modelArgs = validateBranchModelArgs({
    project_id: args.project_id,
    model_id: args.model_id,
    ...(args.branch !== undefined ? { branch: args.branch } : {}),
    level: args.level,
    zone: args.zone,
  });
  return helpers.withModel(extra, modelArgs, async (session) => {
    const head = session.model();
    const refused = pin && checkAssistantSelection(pin, args.project_id, head);
    if (refused) throw new ScriptToolRefusal(refused.message, refused.code);
    const policy = session.upgradePolicy();
    const features = sliceFeatures(policy);
    // Parts the script names from the host's library ride in the slice, so the sealed runner can place them (the open server holds none of its own).
    const patterns = script.reads.partTypes ?? [];
    const library = patterns.length > 0 ? libraryPartTypesFor(await (await helpers.library(extra)).partTypes(), patterns) : {};
    const includePrivateNotes = (await helpers.includePrivateNotes?.(extra, args.project_id, head.modelId)) === true;
    const branchesAvailable = typeof session.branchesAvailable === "function" && session.branchesAvailable();
    const branchRef = branchesAvailable ? (session.branch?.() ?? null) : null;
    pinApplyAccess({ modelId: head.modelId, branch: branchRef?.branchId ?? null, script: true, privateNotes: includePrivateNotes });
    const liveBranches = branchesAvailable ? await listSessionBranches(session) : [];
    const mergeAvailable = branchesAvailable && typeof session.mergeAvailable === "function" && session.mergeAvailable();
    let linkedSources: readonly LinkedSurfaceSource[] | undefined;
    let hostLinkedSources: readonly LinkedSurfaceSource[] | undefined;
    let linkedNote: string | undefined;
    let linkedSamples: ModelSlice["linkedSamples"];
    let verifyLinks: (() => Promise<boolean>) | undefined;
    let linkedRevisions: readonly string[] | undefined;
    let currentRevisions: readonly string[] | undefined;
    const pins = script.reads.linkedRevisions;
    if (pins && !parseBranchModelId(head.modelId)) throw new ScriptToolRefusal("Use reads.linkedRevisions only on a working copy. Main reads its own linked models with reads.linked.");
    const usesLinked = !!pins || !!script.reads.linkedPoints || script.reads.linked === true || LINKED_SCRIPT_USAGE_RE.test(script.source);
    if (usesLinked || script.reads.all === true) {
      if (!helpers.linkedSurfaces) {
        if (usesLinked) linkedNote = NO_LINKED_GEOMETRY;
      } else {
        try {
          const fetched = pins
            ? await helpers.linkedSurfaces(extra, args.project_id, head.modelId, script.reads.linkedPoints, pins)
            : script.reads.linkedPoints
            ? await helpers.linkedSurfaces(extra, args.project_id, head.modelId, script.reads.linkedPoints)
            : await helpers.linkedSurfaces(extra, args.project_id, head.modelId);
          linkedSamples = fetched.samples;
          hostLinkedSources = fetched.sources;
          currentRevisions = fetched.currentRevisions;
          if (fetched.sources.length > 0) {
            linkedSources = boundLinkedSources(fetched.sources);
            // Explicit pins name the whole registration, read whole. Without pins a copy
            // reads the registration as it stands, under the same recheck, like Main.
            if (fetched.verify && (!pins || (linkedSources.length === pins.length && new Set(pins).size === pins.length &&
                pins.every(rev => linkedSources?.some(s => s.revision === rev)) &&
                fetched.sources.every((s, i) => s.elements.length && s.elements.length === linkedSources?.[i]?.elements.length)))) {
              verifyLinks = fetched.verify;
              linkedRevisions = fetched.sources.flatMap(s => s.revision ? [s.revision] : []);
            }
          }
          if (fetched.note) {
            linkedNote = fetched.note;
          }
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          linkedNote = `Linked surface loading failed (${reason}); ctx.model.linked* queries saw 0 linked elements.`;
        }
      }
    }
    if (pins && !verifyLinks) {
      // Only a host that admitted the caller says what the registration is now.
      if (!currentRevisions) throw new ScriptToolRefusal("Unable to verify all linked revisions on this copy. Check access and read the current host revisions on Main.", "linked_revisions_unverified");
      throw new ScriptToolRefusal(currentRevisions.length
        ? `The linked models changed since reads.linkedRevisions was read. Main now registers ${revisionWords(currentRevisions)}. Preview again with reads.linkedRevisions set to exactly that, or with reads: { linked: true } to read what is current.`
        : "Main registers no linked model now. Remove reads.linkedRevisions and preview again.", "stale_linked_revisions");
    }
    const interveningChangedIds = await changesSince(session, args.baseRevision, head.revision);
    const pullRequests = script.reads.pullRequests !== undefined && helpers.pullRequests
      ? await readPullRequests(helpers, head.modelId, script.reads.pullRequests)
      : undefined;
    const undo = script.reads.undo !== undefined ? await readUndoHistory(session, script.reads.undo, head.revision, branchRef?.baseRevision) : undefined;
    // A branch's open merge proposal and its automated checks ride on `branches.list` / `branches.current`.
    const proposals = branchesAvailable && PROPOSALS_SCRIPT_USAGE_RE.test(script.source)
      ? await waitingProposals(helpers, extra, args.project_id, session, liveBranches)
      : undefined;
    const readSurfaces = scopedSurfaceReader(helpers, extra, modelArgs, head);
    const slice = await scriptReadSlice(head, (model, arrivalLevelReaders) =>
      sliceModel(model, script.reads, pin?.element_ids ?? args.selection ?? [], features, library, {
        includePrivateNotes, arrivalLevelReaders,
        ...(undo ? { undo } : {}),
        ...(pullRequests ? { pullRequests } : {}),
        ...(branchesAvailable ? sliceBranchContext(branchRef, liveBranches, proposals) : {}),
        ...(args.seedRevision !== undefined ? { seedRevision: args.seedRevision } : {}),
        ...(linkedSources ? { linkedSources } : {}),
        ...(linkedSamples ? { linkedSamples } : {}),
      }), readSurfaces, script);
    return {
      slice,
      head,
      readSurfaces,
      branch: branchRef?.branchId ?? session.branch?.()?.branchId,
      branchRef,
      branches: liveBranches,
      branchesAvailable,
      mergeAvailable,
      ...(verifyLinks ? { verifyLinks } : {}),
      ...(linkedRevisions?.length ? { linkedRevisions } : {}),
      ...(hostLinkedSources !== undefined ? { hostLinkedSources } : {}),
      ...(linkedNote ? { linkedNote } : {}),
      ...(interveningChangedIds ? { interveningChangedIds } : {}),
      readBranchBase: (ids: readonly string[]) => helpers.withModel(extra, modelArgs, async (s) =>
        typeof s.branchBase === "function" ? s.branchBase(ids) : { ok: false as const, reason: DISCARD_ON_MAIN }),
    };
  });
}

/**
 * `reads.undo` (#1335): this session's branch history from that revision to
 * the head the slice was read at, and the actor the run edits as, or the
 * server's reason in words. The server decides the undo again on apply.
 */
async function readUndoHistory(session: AgentSession, declared: number | true, head: number, branchBase: number | undefined): Promise<ScriptUndoHistory> {
  if (typeof session.undoHistory !== "function" || typeof session.actorId !== "function") {
    return { refused: "This host can't read the model's history for an undo yet." };
  }
  // `true`: the branch's recent saves, as many as the server keeps (never Main's from before the branch started).
  const recent = declared === true;
  const from = recent ? Math.max(1, head - RECENT_UNDO_CHANGESETS + 1, (branchBase ?? 0) + 1) : declared;
  if (recent && from > head) return { actorId: session.actorId(), history: [] };
  if (from > head) return { refused: `Revision ${from} isn't saved on this model yet (it is at Rev ${head}).` };
  try {
    const read = await session.undoHistory(from, recent ? { recent: true } : {});
    if (!read.ok) return { refused: read.reason };
    return { actorId: session.actorId(), history: read.changesets.filter((cs) => cs.revision <= head) };
  } catch (err) {
    return { refused: `The model server didn't answer the history read (${err instanceof Error ? err.message : String(err)}). Try again.` };
  }
}

/** The discard a raw runner output is, when it is exactly one discard step (#1335). */
function discardOfRawOutput(raw: unknown): ReturnType<typeof discardOfBatch> {
  const batches = (raw as { readonly kind?: unknown; readonly batches?: unknown } | null)?.batches;
  if ((raw as { kind?: unknown } | null)?.kind !== "edits" || !Array.isArray(batches) || batches.length !== 1) return null;
  const batch = batches[0] as { readonly commands?: unknown };
  return Array.isArray(batch?.commands) ? discardOfBatch({ commands: batch.commands as { type: string }[] }) : null;
}

/** The discard's preview names what it restores, edits back and removes, by id, beside the counts. */
function withDiscardReport(output: Extract<ScriptOutput, { kind: "edits" }>, head: ModelState, after: ModelState, changedIds: readonly string[], base: BranchBase | undefined): ScriptOutput {
  const ids = [...new Set(changedIds)].sort();
  const value = {
    ...(base?.parentBranchId ? { parentBranchId: base.parentBranchId, parentRevision: base.revision } : base ? { mainRevision: base.revision } : {}),
    restored: ids.filter((id) => !head.elements[id] && after.elements[id]),
    edited: ids.filter((id) => head.elements[id] && after.elements[id]),
    removed: ids.filter((id) => head.elements[id] && !after.elements[id]),
  };
  return { ...output, report: [...(output.report ?? []), { label: "Discard branch changes", value }] };
}

/** Runs against the model (or, with no model, an empty slice: part scripts read nothing). */
async function runScriptFor(helpers: ScriptToolHelpers, extra: unknown, args: { project_id: string; model_id?: string; branch?: string; level?: string; zone?: string; selection?: string[]; selection_context?: AssistantSelectionContext; seedRevision?: number; baseRevision?: number }, script: ResolvedScript, values: RunValues, skip?: Skip): Promise<RunOnModel> {
  const input = await scriptInputFor(helpers, extra, args, script);
  const skipped = skip?.(input.slice);
  if (skipped) return { ...input, result: skipped };
  return runScriptInput(helpers, extra, args, script, values, input);
}

async function readPullRequests(host: ScriptToolHost, modelId: string, selection: true | string) {
  try {
    if (host.pullRequests) return await host.pullRequests.read(modelId, selection);
  } catch {
    // A missing request and one outside the caller's current scope are indistinguishable.
  }
  throw new ScriptToolRefusal("This model review is unavailable. Check the model and your current access.");
}

async function runScriptInput(helpers: ScriptToolHelpers, extra: unknown, args: { project_id: string }, script: ResolvedScript, values: RunValues, input: ScriptInput): Promise<RunOnModel> {
  const allowed = await helpers.authorize(extra, { action: "script.run", projectId: args.project_id });
  if (!allowed.ok) throw new ScriptToolRefusal(`The script wasn't run: ${allowed.reason}`);
  const result = await helpers.runner(extra).run({ source: script.source, scriptHash: script.seed, values, slice: input.slice }, helpers.scope(extra, args.project_id));
  if (input.verifyLinks) {
    if (!await input.verifyLinks()) throw new ScriptToolRefusal("IFC access or registration changed during the run. Read Main again.");
    // Pinned sheet output is cut from Main's linked plans at exactly these revisions. An edit is
    // bound to them by its preview and checked again on apply; other output has no pinned source.
    if (result.ok && script.reads.linkedRevisions) {
      const output = withModelStatePacks(input.head, () => parseScriptOutput(result.output));
      const edits = output.kind === "edits" && (output.steps > 0 || output.batches.length > 0);
      if (output.kind !== "edits" || output.analyses?.length || output.reviewActions ||
          output.renders?.some(r => r.kind !== "sheet") ||
          output.exports?.some(r => edits || r.target !== "pdf" || (r.scope.kind !== "sheet" && r.scope.kind !== "sheets"))) {
        throw new ScriptToolRefusal("reads.linkedRevisions supports model edits and reports, including sheet proofs and sheet PDFs. Run other exports, analyses and review actions separately, and export after the edit is saved.");
      }
    }
  }
  if (input.slice.includePrivateNotes && (await helpers.includePrivateNotes?.(extra, args.project_id, input.head.modelId)) !== true) {
    throw new ScriptToolRefusal("Access to this model's internal notes changed while the script ran. Run it again with current access.");
  }
  // A grant or access to either copy can change while the isolated runner works.
  if (input.slice.pullRequests && input.slice.reads.pullRequests !== undefined) {
    const current = await readPullRequests(helpers, input.head.modelId, input.slice.reads.pullRequests);
    if (canonicalJson(current) !== canonicalJson(input.slice.pullRequests)) {
      throw new ScriptToolRefusal("The model review or your access changed. Read it again.");
    }
  }
  // Findings can name records on other copies. The runner is asynchronous,
  // so check access to those copies again before releasing derived output.
  const proposed = input.slice.branches?.filter((branch) => branch.proposal) ?? [];
  if (proposed.length) {
    const permission = await helpers.authorize(extra, { action: "script.run", projectId: args.project_id });
    const target = { project_id: args.project_id, model_id: input.head.modelId, ...(!input.branchRef ? { branch: "main" } : {}) };
    const stillVisible = permission.ok && await helpers.withModel(extra, target, async (session) => {
      const visible = new Set((await listSessionBranches(session)).filter((b) => branchAcceptsEdits(b.state)).map((b) => b.branchId));
      return session.model().modelId === input.head.modelId && proposed.every((b) => visible.has(b.id));
    });
    if (stillVisible !== true) throw new ScriptToolRefusal("Access to merge proposals changed while the script ran. Read the branch list again.");
  }
  const discard = result.ok ? discardOfRawOutput(result.output) : null;
  if (discard) {
    let branchBase: NonNullable<RunOnModel["branchBase"]>;
    try {
      branchBase = input.readBranchBase ? await input.readBranchBase(discard.ids) : { ok: false, reason: DISCARD_ON_MAIN };
    } catch (err) {
      branchBase = { ok: false, reason: `The model server didn't answer the branch base read (${err instanceof Error ? err.message : String(err)}). Try again.` };
    }
    return { ...input, result, branchBase };
  }
  return { ...input, result };
}

class ScriptToolRefusal extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = "ScriptToolRefusal";
  }
}

interface Checked {
  readonly closeTarget?: ReturnType<typeof resolveCloseTarget>;
  readonly output: ScriptOutput;
  readonly check: OutputCheck;
  readonly change: ScriptChangeReport | ScriptEditChangeReport;
  readonly hash: string;
  readonly clashes?: ClashReport;
  readonly placement?: ReturnType<typeof previewPlacementReport>;
  readonly linkedNote?: string;
  readonly selfClashes?: SelfClashReport;
  readonly governance?: ScriptImpactReport;
}

const DEFAULT_RUN_CLASH_TYPES = ["hard", "self", "clearance", "dedicated_space", "ceiling", "junctions", "door_clearance"] as const;

type RunClashesInput =
  | boolean
  | {
      readonly enabled?: boolean;
      readonly scope?: (typeof CLASH_SCOPES)[number];
      readonly ruleset?: "default" | "coordination" | "documents" | "issue";
      readonly types?: readonly (typeof CLASH_TYPES)[number][];
      readonly min_severity?: (typeof CLASH_SEVERITIES)[number];
      readonly detail?: (typeof CLASH_DETAIL_LEVELS)[number];
      readonly level?: string;
      readonly include_linked?: boolean;
      readonly tolerance_in?: number;
      readonly soft_clearance_in?: number;
      readonly structure_clearance_in?: number;
      readonly max_findings?: number;
      readonly skip_rules?: readonly string[];
      readonly only_rules?: readonly string[];
    };

function resolveRunClashOptions(raw: RunClashesInput | undefined, defaultLevel?: string): RawClashReportOptions | null {
  if (!raw) return null;
  if (raw === true) {
    return {
      scope: "touched",
      ruleset: "coordination",
      types: DEFAULT_RUN_CLASH_TYPES,
      detail: "compact",
      ...(defaultLevel ? { level: defaultLevel } : {}),
    };
  }
  if (raw.enabled === false) return null;
  return {
    scope: raw.scope ?? "touched",
    // Named rules are looked for in every rule set unless the caller names one (as checks.clashes does).
    ruleset: raw.ruleset ?? (raw.only_rules ? "issue" : "coordination"),
    ...(raw.types ? { types: raw.types } : {}),
    ...(raw.min_severity ? { minSeverity: raw.min_severity } : {}),
    detail: raw.detail ?? "compact",
    ...(raw.level ?? defaultLevel ? { level: raw.level ?? defaultLevel } : {}),
    ...(raw.include_linked !== undefined ? { includeLinked: raw.include_linked } : {}),
    ...(raw.tolerance_in !== undefined ? { toleranceIn: raw.tolerance_in } : {}),
    ...(raw.soft_clearance_in !== undefined ? { softClearanceIn: raw.soft_clearance_in } : {}),
    ...(raw.structure_clearance_in !== undefined ? { structureClearanceIn: raw.structure_clearance_in } : {}),
    ...(raw.max_findings !== undefined ? { maxFindings: raw.max_findings } : {}),
    ...(raw.skip_rules ? { skipRules: raw.skip_rules } : {}),
    ...(raw.only_rules ? { onlyRules: raw.only_rules } : {}),
  };
}

function refusedBatch(check: OutputCheck) {
  return check.kind === "edits" ? check.batches.find((batch) => batch.status === "refused") : undefined;
}

/** The run's output, checked and summarised. */
async function checked(
  helpers: ScriptToolHost,
  run: RunOnModel,
  clashOptions?: RawClashReportOptions | null,
  clashContext?: { readonly extra: unknown; readonly projectId: string },
): Promise<Checked | { readonly stopped: Extract<ScriptRunResult, { ok: false }> } | ScriptChangeRefusal> {
  const result = run.result;
  if (!result.ok) return { stopped: result };
  const output = withModelStatePacks(run.head, () => parseScriptOutput(result.output));
  if (output.kind === "part_types") await drawingEngine(helpers);
  let placement: ReturnType<typeof previewPlacementReport>;
  let clashLinkedSources: readonly LinkedSurfaceSource[] | undefined;
  let clashLinkedNote: string | undefined;
  const resolveClashLinkedSources = async (): Promise<readonly LinkedSurfaceSource[]> => {
    if (!clashOptions || clashOptions.includeLinked === false) return [];
    if (clashLinkedSources !== undefined) return clashLinkedSources;
    if (run.hostLinkedSources !== undefined) {
      clashLinkedSources = run.hostLinkedSources;
      return clashLinkedSources;
    }
    if (!helpers.linkedSurfaces || !clashContext) {
      clashLinkedNote = NO_LINKED_GEOMETRY;
      clashLinkedSources = [];
      return clashLinkedSources;
    }
    try {
      const fetched = await helpers.linkedSurfaces(clashContext.extra, clashContext.projectId, run.head.modelId);
      clashLinkedSources = fetched.sources;
      if (fetched.note) {
        clashLinkedNote = fetched.note;
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      clashLinkedNote = `Linked surface loading for clash check failed (${reason}); clash report checked native elements only.`;
      clashLinkedSources = [];
    }
    return clashLinkedSources;
  };
  let reportClashes: (() => Promise<ClashReport>) | undefined;
  const discardStep = output.kind === "edits" && output.batches.length === 1 ? discardOfBatch(output.batches[0]!) : null;
  if (discardStep && run.branchBase && !run.branchBase.ok) return { refused: run.branchBase.reason, kernel_code: "invalid_value", element_ids: [...discardStep.ids] };
  const branchBase = run.branchBase?.ok ? run.branchBase.base : undefined;
  const check = checkScriptOutput(run.head, output, {
    features: run.slice.features,
    slice: run.slice,
    ...(branchBase ? { branchBase } : {}),
    ...(clashOptions !== undefined && output.kind === "edits" && output.steps > 0
      ? {
          onAfterEdits: (after, touchedIds) => {
            placement = withModelStatePacks(after, () => previewPlacementReport(run.head, after, touchedIds));
            if (!clashOptions) return;
            reportClashes = async () => {
              let model = after;
              let before = run.head;
              if (run.readSurfaces && (!clashOptions.types?.length || clashOptions.types.includes("junctions"))) {
                // An edited type touches its placed instances; read their surfaces like the check reads them.
                const ids = clashOptions.scope === "touched" ? (clashOptions.ids?.length ? clashOptions.ids : withTypeInstances(after.elements, touchedIds).ids) : undefined;
                const subjects = ids ? ids.flatMap(id => after.elements[id] ?? []) : elementValues(after.elements);
                const surfaces = await run.readSurfaces(after, subjects, {
                  includeSlabSubjects: ids !== undefined, touchedIds, reportLevel: clashOptions.level, reportIds: ids && new Set(ids),
                });
                model = surfaces.model;
                before = surfaces.before ?? before;
              }
              const linkedForClashes = await resolveClashLinkedSources();
              return withModelStatePacks(model, () => evaluateClashReport(model, clashOptions, touchedIds, before, linkedForClashes));
            };
          },
        }
      : {}),
  });
  if (output.kind === "part_types") return { output, check, change: partTypesChange(output), hash: outputHash(output) };
  if (output.kind === "branch_action") {
    const change = branchActionChange(output);
    if (output.branchAction.action !== "close") return { output, check, change, hash: outputHash(output) };
    // A closed branch's name can be reused while the preview is open. Bind the exact
    // model and branch to the preview and keep that identity through the approval prompt.
    const model = run.slice.modelId;
    const closeTarget = run.branchesAvailable
      ? resolveCloseTarget(run.branches ?? [], output.branchAction.target, parseBranchModelId(model)?.baseModelId ?? model)
      : { ok: false as const, message: NO_BRANCHES_MESSAGE };
    const hash = closeTarget.ok ? hashApprovalPreview({ output, closeTarget: closeTarget.branch.modelId }) : outputHash(output);
    return { output, check, change, hash, closeTarget };
  }
  const refused = refusedBatch(check);
  if (refused) return { refused: refused.message, next: refused.next, kernel_code: refused.kernel_code, element_ids: refused.element_ids };
  let clashes = await reportClashes?.();
  if (!clashes && clashOptions && output.kind === "edits" && output.steps === 0 && (clashOptions.scope === "all" || clashOptions.scope === "level")) {
    let model = run.head;
    if (run.readSurfaces && (!clashOptions.types?.length || clashOptions.types.includes("junctions"))) {
      model = (await run.readSurfaces(run.head, elementValues(run.head.elements), { includeSlabSubjects: false, reportLevel: clashOptions.level })).model;
    }
    const linkedForClashes = await resolveClashLinkedSources();
    clashes = withModelStatePacks(model, () => evaluateClashReport(model, clashOptions, [], run.head, linkedForClashes));
  }
  const change = withModelStatePacks(run.head, () => editsChange(run.head, output, run.slice, branchBase));
  if ("refused" in change) return change;
  // What the discard puts back, by id (#1335): restored elements keep their original ids.
  const reported = discardStep && "after" in change ? withDiscardReport(output, run.head, change.after, change.changedIds, branchBase) : output;
  // WS-5 automatic self-clash guard: when the script creates/edits runs or parts, surface any hard self-clashes automatically.
  let selfClashes: SelfClashReport | undefined;
  try {
    const sc = evaluateSelfClashes(run.head, output, { features: run.slice.features });
    if (sc.scopeWarning || (sc.evaluated && sc.total > 0)) selfClashes = sc;
  } catch {
    // Non-fatal preview enrichment; core checkScriptOutput already validated the edits.
  }
  // WS-6 low-token governance impacts: surface impacted prior decisions & linked detail views on preview.
  let governance: ScriptImpactReport | undefined;
  try {
    const gov = analyzeScriptOutputImpacts(run.head, output, run.slice.features);
    if (gov.decisionImpacts.length > 0 || gov.detailImpacts.length > 0) governance = gov;
  } catch {
    // Non-fatal preview enrichment.
  }
  return {
    output: reported,
    check,
    change,
    // The commands can stay identical while the storey they reach changes.
    hash: change.floorFinish
      ? hashApprovalPreview({ output: outputHash(reported, change.resolvedStoreys), coverage: change.floorFinish.result, revision: run.head.revision })
      : outputHash(reported, change.resolvedStoreys),
    ...(clashes ? { clashes } : {}),
    ...(placement ? { placement } : {}),
    ...(clashLinkedNote ? { linkedNote: clashLinkedNote } : {}),
    ...(selfClashes ? { selfClashes } : {}),
    ...(governance ? { governance } : {}),
  };
}

/** Loads the part geometry engine for pictures; without it the checks still run and say there is no picture. */
async function drawingEngine(helpers: ScriptToolHost): Promise<void> {
  try {
    if (helpers.drawingEngine) await helpers.drawingEngine();
    else await (await import("@permitzip/bim-editor/contracts/bim/part-geometry")).initPartGeometry();
  } catch (err) {
    console.error("[mcp:bim-scripts] the part geometry engine didn't load; part checks run without pictures", err);
  }
}

/**
 * A stopped run as an agent reads it. The script's id rides along: a mistake
 * in the script is fixed by a replacement, and a fault of the script machine
 * (not the script's) is run once more by the id, never rewritten.
 */
function blockingDecisionsFromRefusal(message: string, head?: ModelState, includePrivateNotes = false) {
  if (!head || !/Strict provenance enforcement refused/i.test(message)) return undefined;
  const ids = [...message.matchAll(/"([a-zA-Z0-9._:-]+)"/g)].map((m) => m[1]).filter((id): id is string => Boolean(id));
  const seen = new Set<string>();
  const out: Array<{
    readonly id: string;
    readonly subjectId: string;
    readonly key: string;
    readonly title: string;
    readonly decidedBy: string;
    readonly publicNote?: string;
    readonly privateNote?: string;
  }> = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const el = head.elements[id];
    if (!el || !isDeterminationRecord(el)) continue;
    seen.add(id);
    const body = el.determination;
    const note = body.publicNote?.trim();
    const privNote = includePrivateNotes ? body.privateNote?.trim() : undefined;
    out.push({
      id: el.id,
      subjectId: body.subject.kind === "model" || !body.subject.id ? "model" : body.subject.id,
      key: body.key,
      title: body.title?.trim() || `${body.key}: ${String(body.value)}`,
      decidedBy: body.decidedBy,
      ...(note ? { publicNote: note.length > 220 ? `${note.slice(0, 219)}…` : note } : {}),
      ...(privNote ? { privateNote: privNote.length > 220 ? `${privNote.slice(0, 219)}…` : privNote } : {}),
    });
    if (out.length >= 3) break;
  }
  return out.length > 0 ? out : undefined;
}

function blockingDecisionFields(message: string, head?: ModelState, includePrivateNotes = false) {
  const blocking = blockingDecisionsFromRefusal(message, head, includePrivateNotes);
  return blocking
    ? {
        blocking_decisions: blocking,
        guidance: "Review publicNote and confirm with the engineer before changing a locked design basis, or call ctx.decisions.supersede({ determinationId, value, reasoning, publicNote, decidedBy }) in the script.",
      }
    : {};
}

function stoppedBody(
  stopped: Extract<ScriptRunResult, { ok: false }>,
  repeated: boolean,
  scriptId?: string,
  head?: ModelState,
  includePrivateNotes = false,
  source?: string,
) {
  const cap = stopped.code.startsWith("cap_");
  const machine = stopped.code === "runner_error";
  const words = runFailureWords(stopped, RUNNER_CONTRACT);
  const errLine = !machine && source ? (extractErrorLineNumber(words) ?? extractErrorLineNumber(stopped.message)) : null;
  const excerpt = errLine !== null && source ? buildLineExcerpt(source, errLine) : null;
  return {
    status: "stopped",
    code: stopped.code,
    message: clip(words),
    ...(excerpt ? { excerpt } : {}),
    ...(stopped.code === "step_refused" ? { kernel_code: stopped.kernel_code, ...cappedElementIds(stopped.element_ids) } : {}),
    ...blockingDecisionFields(words, head, includePrivateNotes),
    ...(cap ? { retry: "Change the script or its values first; this exact run will stop the same way and is not run again in this thread." } : {}),
    ...(repeated ? { not_run: true } : {}),
    ...(scriptId && machine ? { script_id: scriptId, retry_with: `script: { id: "${scriptId}" }` } : idPart(scriptId, true)),
    ...(!machine && scriptId && excerpt ? { fix_hint: inspectHint(scriptId) } : {}),
    ...nextField(stopped.code === "step_refused" ? kernelRefusalNext(stopped.kernel_code, stopped.element_ids, stopped.repair) : undefined, !machine && scriptId && excerpt && errLine !== null ? scriptLinesNext(scriptId, errLine) : undefined),
    nothing_changed: true,
  };
}

/** A preview is advisory. Compare only explicit Main tombstones, since a
 * sheet absent on Main can legitimately have been created on this branch. */
async function rebaseMarkupWarning(helpers: ScriptToolHelpers, extra: unknown, projectId: string, run: RunOnModel): Promise<string | undefined> {
  const branch = run.branchRef;
  if (!branch) return undefined;
  const existing = orphanedMarkups(run.head, "whole-model");
  const previous = markupOwnerWarning(existing);
  const excluded = new Set(existing.map(finding => finding.markupId));
  const combine = (warning: string) => previous ? previous + " " + warning : warning;
  const marks = elementsOfKind(run.head.elements, "drawing_item").filter(item => !item.deleted && item.shape === "markup" && !excluded.has(item.id));
  if (!marks.length) return previous || undefined;
  const unknown = "Could not compare markup owners with Main. Run markups.orphaned(ctx) after rebasing.";
  try {
    return await helpers.withModel(extra, { project_id: projectId, model_id: branch.baseModelId, branch: "main" }, async session => {
      const main = session.model();
      if (main.modelId !== branch.baseModelId) return combine(unknown);
      const affected = marks.filter(item => {
        const owner = main.elements[item.ownerId];
        return owner?.kind === "sheet" && owner.deleted;
      });
      const first = affected[0];
      if (!first) return previous || undefined;
      return combine(`Main Rev ${main.revision} retired sheet ${first.ownerId}. Check ${first.id} (${first.markup?.status ?? "open"}) before rebasing. Markups at risk of being omitted: ${affected.length}.`);
    });
  } catch {
    return combine(unknown);
  }
}

function validateBranchActionLive(action: ScriptBranchAction, run: RunOnModel, closeTarget: Checked["closeTarget"], host: ScriptToolHelpers): string | null {
  if (host.branchWriteRefusal && action.action !== "checkout") return host.branchWriteRefusal;
  if (action.action === "pull_comment") {
    const pull = run.slice.pullRequests?.find(p => p.id === action.id);
    if (!host.pullRequests || run.slice.reads.pullRequests !== action.id || !pull?.canComment) return "Open an accessible pull request before commenting.";
    if (pull.version !== action.version) return "The discussion changed. Preview your comment again.";
    if (action.purpose === "request_review" && pull.status !== "open") return "Choose a pull request ready for review.";
    if (action.purpose === "finding" && !action.anchor) return "Anchor the finding to the reviewed revision.";
    if (action.threadId && (action.purpose || action.anchor || !pull.threads.some(t => t.id === action.threadId && !t.resolved))) return "Reply to one open thread without changing its anchor.";
    if (action.anchor && action.anchor.revision !== pull.branchHead) return "The anchor must name the reviewed branch revision.";
    return null;
  }
  if (!run.branchesAvailable) return NO_BRANCHES_MESSAGE;
  const known = run.branches ?? [];
  if (action.action === "create") {
    const duplicate = known.find((b) => branchAcceptsEdits(b.state) && b.name.toLowerCase() === action.name.toLowerCase());
    if (duplicate) {
      return `A branch named "${duplicate.name}" (${duplicate.branchId}) is already open. Choose another name or check it out with branches.checkout(ctx, { target: "${duplicate.branchId}" }).`;
    }
    if (action.fromRevision !== undefined && action.fromRevision > run.slice.revision) {
      return `fromRevision (${action.fromRevision}) is newer than the current revision (${run.slice.revision}).`;
    }
    return null;
  }
  if (action.action === "checkout") {
    const resolved = resolveBranchTarget(known, action.target);
    if (!resolved.ok) return resolved.message;
    if (resolved.branch && !branchAcceptsEdits(resolved.branch.state)) {
      return `Branch "${resolved.branch.name}" (${resolved.branch.branchId}) is ${resolved.branch.state} and cannot be checked out for edits.`;
    }
    return null;
  }
  if (action.action === "close") return closeTarget?.ok ? null : closeTarget?.message ?? NO_BRANCHES_MESSAGE;
  if (action.action === "merge_into") {
    const resolved = resolveMergeIntoTargets(known, run.branchRef ?? null, action.source, action.target);
    return resolved.ok ? null : resolved.message;
  }
  if (action.action === "rebase") {
    const current = run.branchRef ?? null;
    if (!current) return "Main has no parent to rebase onto. Create or switch to an open hosted branch first.";
    if (!branchAcceptsEdits(current.state)) return `Branch "${current.name}" (${current.branchId}) is ${current.state} and cannot be rebased.`;
    const listed = known.find((b) => b.baseModelId === current.baseModelId && b.branchId === current.branchId) ?? current;
    if (action.onto === "main" && !parentLineMergedIntoMain(listed, known)) return REBASE_ONTO_MAIN_NESTED_WORDS;
    return rebaseChildRefusal(current, known);
  }
  if (action.action === "rebase_from_main") {
    const current = run.branchRef ?? null;
    if (!current) {
      return "Cannot rebase Main onto Main. Create or switch to an open hosted branch first.";
    }
    if (!branchAcceptsEdits(current.state)) {
      return `Branch "${current.name}" (${current.branchId}) is ${current.state} and cannot be rebased.`;
    }
    return rebaseChildRefusal(current, known);
  }
  const current = run.branchRef ?? null;
  if (!current) {
    return "Cannot propose a merge from Main. Create or switch to a hosted branch first.";
  }
  // The editor's check: a branch session without merge reviews can't take a proposal, so none is claimed.
  if (run.mergeAvailable === false) return MERGE_REVIEWS_UNAVAILABLE_MESSAGE;
  if (!branchAcceptsEdits(current.state)) {
    return `Branch "${current.name}" (${current.branchId}) is ${current.state} and cannot be proposed for merge.`;
  }
  if (!host.branchProposalRefusal) return null;
  const branch = known.find((b) => b.modelId === current.modelId);
  return host.branchProposalRefusal(branch?.name ?? current.name, proposalParentName(branch, known));
}

// A directly shared copy may be absent from the list. The welcome ref alone cannot establish its parent.
function proposalParentName(source: BranchRef | undefined, visible: readonly BranchRef[]): string | undefined {
  if (!source) return undefined;
  return source.parentBranchId ? visible.find(b => b.branchId === source.parentBranchId)?.name : "Main";
}

function branchActionApprovalSummary(modelId: string, action: ScriptBranchAction, run: RunOnModel, closing?: BranchRef, extra?: string): string {
  const current = run.branchRef;
  if (action.action === "pull_comment") {
    const target = action.purpose === "request_review" ? "request review from the assigned reviewers"
      : action.purpose === "finding" ? "record a finding on " + canonicalJson(action.anchor)
      : action.threadId ? "reply to thread " + action.threadId
      : action.anchor ? "comment on " + canonicalJson(action.anchor) : "start a thread";
    return `${target} on model pull request ${action.id} (version ${action.version}) as the assistant with this text: ${JSON.stringify(action.body)}`;
  }
  if (action.action === "merge_into") {
    return `merge branch ${action.source ? `"${action.source}"` : current ? `"${current.name}" (${current.branchId})` : "(current)"} into branch "${action.target}" on model ${modelId} as one revision on that branch${action.closeSource ? " and close the source branch, keeping its history" : ""} (Main is not changed)${extra ? `: ${extra}` : ""}${action.summary ? `. Note: ${action.summary}` : ""}`;
  }
  if (action.action === "create") {
    return `create hosted branch "${action.name}" on model ${modelId}${action.from !== undefined ? ` from ${action.from.toLowerCase() === "main" ? "Main" : `branch "${action.from}"`}` : ""}${action.fromRevision !== undefined ? ` at Rev ${action.fromRevision}` : ""}`;
  }
  if (action.action === "rebase") {
    const resCount = action.resolutions?.length ?? 0;
    const name = current ? `"${current.name}" (${current.branchId})` : "current branch";
    return `pull the ${action.onto === "main" ? "Main" : "parent's"} latest changes into branch ${name} on model ${modelId}${resCount > 0 ? ` with ${resCount} conflict resolution${resCount === 1 ? "" : "s"}` : ""}${action.summary ? `: ${action.summary}` : ""}`;
  }
  if (action.action === "checkout") {
    return action.target.toLowerCase() === "main"
      ? `switch active branch to Main on model ${modelId}`
      : `switch active branch to "${action.target}" on model ${modelId}`;
  }
  if (action.action === "close") {
    return `close hosted branch "${closing?.name ?? action.target}" (${action.target}) on model ${modelId} (it keeps its history and becomes read-only; nothing is deleted)${action.reason ? `: ${action.reason}` : ""}`;
  }
  const name = current ? `"${current.name}" (${current.branchId})` : "current branch";
  if (action.action === "rebase_from_main") {
    const resCount = action.resolutions?.length ?? 0;
    const resNote = resCount > 0 ? ` with ${resCount} conflict resolution${resCount === 1 ? "" : "s"}` : "";
    return `pull/rebase latest Main updates into branch ${name} on model ${modelId}${resNote}${action.summary ? `: ${action.summary}` : ""}`;
  }
  const visible = run.branches ?? [];
  const parent = proposalParentName(visible.find(b => b.modelId === current?.modelId), visible);
  return `save a proposal to merge branch ${name} into ${parent ?? "its parent"} on model ${modelId}${extra ? ` (${extra})` : ""}${action.summary ? `: ${action.summary}` : ""}`;
}

/** The script names branches. Only the model server's preview knows which copies and revisions it would merge. */
function mergePreviewHash(outputHash: string, merge: Extract<AgentBranchResult, { status: "merge_into" }>["result"]): string {
  return hashApprovalPreview({
    outputHash,
    source: merge.source.modelId, sourceHead: merge.sourceHead,
    target: merge.target.modelId, targetHead: merge.targetHead,
  });
}

/** Plain words for a branch-to-branch merge preview: what lands and what stops it. */
function mergeIntoWords(r: Extract<AgentBranchResult, { status: "merge_into" }>["result"]): string {
  return `${r.creates.length} new, ${r.edits.length} changed, ${r.deletes.length} removed${r.conflicts.length > 0 ? `, ${r.conflicts.length} conflict${r.conflicts.length === 1 ? "" : "s"}` : ""} (from ${r.base.kind === "fork" ? "the fork point" : "the last merge"}, source Rev ${r.sourceHead}, target Rev ${r.targetHead})`;
}

/** Ids a merge answer lists per list (creates, edits, deletes, auto-merged) before it counts the rest (#1402). */
export const MERGE_INTO_IDS_SHOWN = 50;
/** Conflicts a merge answer lists before it counts the rest; each keeps its ids, fields and words. */
export const MERGE_INTO_CONFLICTS_SHOWN = 25;

/**
 * The merge preview body fields an agent and a person read. A merge of a
 * whole building names thousands of ids: each list keeps its first
 * MERGE_INTO_IDS_SHOWN and adds `<list>_count` with the total, so the answer
 * stays a few KB. A small merge answers exactly as before.
 */
/**
 * Conflicts as a merge or rebase answer lists them: the first
 * MERGE_INTO_CONFLICTS_SHOWN, each summarized by the kernel (ids, kind, name
 * and field paths; a long value as counts and a few ids, never in full).
 */
export function mergeConflictFields(all: readonly MergeConflict[]) {
  const conflicts = summarizeMergeConflicts(all.slice(0, MERGE_INTO_CONFLICTS_SHOWN));
  if (all.length <= conflicts.length) return { conflicts };

  // Multiple conflicts can name one element. A connection may need a model
  // edit, so neither count is the number of resolution entries to submit.
  const ids = new Set<string>();
  const kinds = new Map<string, number>();
  for (const conflict of all) {
    ids.add(conflict.elementId);
    const kind = conflict.kind ?? "unspecified";
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  }
  return {
    conflicts, conflicts_count: all.length, conflict_element_id_count: ids.size,
    conflicts_by_kind: Object.fromEntries(kinds),
  };
}

export function mergeIntoFields(r: Extract<AgentBranchResult, { status: "merge_into" }>["result"]) {
  const cut = <T>(name: string, list: readonly T[], shown: number): Record<string, unknown> =>
    list.length <= shown ? { [name]: list } : { [name]: list.slice(0, shown), [`${name}_count`]: list.length };
  const conflicts = r.conflicts.slice(0, MERGE_INTO_CONFLICTS_SHOWN);
  const hint = conflicts.length < r.conflicts.length
    ? "Counts cover all conflicts. Review the records on both branches and preview again after resolving the conflicts shown."
    : "Inspect the affected records on the source and target branches.";
  const truncated = r.creates.length > MERGE_INTO_IDS_SHOWN || r.edits.length > MERGE_INTO_IDS_SHOWN ||
    r.deletes.length > MERGE_INTO_IDS_SHOWN || r.autoMergedIds.length > MERGE_INTO_IDS_SHOWN || (r.resolutions?.length ?? 0) > MERGE_INTO_IDS_SHOWN ||
    conflicts.length < r.conflicts.length || conflicts.some((c) => (c.dependentIds?.length ?? 0) > MERGE_INTO_IDS_SHOWN);
  return {
    merge_into: {
      status: r.status,
      source: { id: r.source.branchId, name: r.source.name, state: r.source.state },
      target: { id: r.target.branchId, name: r.target.name, state: r.target.state },
      base: r.base,
      source_head: r.sourceHead,
      target_head: r.targetHead,
      ...cut("creates", r.creates, MERGE_INTO_IDS_SHOWN),
      ...cut("edits", r.edits, MERGE_INTO_IDS_SHOWN),
      ...cut("deletes", r.deletes, MERGE_INTO_IDS_SHOWN),
      ...cut("auto_merged_ids", r.autoMergedIds, MERGE_INTO_IDS_SHOWN),
      ...mergeConflictFields(r.conflicts),
      // What each supplied resolution did: applied, not_applied (words say why) or unmatched (no such id in this merge).
      ...(r.resolutions && r.resolutions.length > 0 ? cut("resolutions", r.resolutions, MERGE_INTO_IDS_SHOWN) : {}),
      ...(truncated ? { ids_truncated: true, ids_hint: `Showing up to ${MERGE_INTO_IDS_SHOWN} ids per list and ${MERGE_INTO_CONFLICTS_SHOWN} conflicts. See <list>_count or dependentIdCount for totals. ${hint}` } : {}),
      ...(r.revision !== undefined ? { revision: r.revision } : {}),
      ...(r.sourceClosed ? { source_closed: true } : {}),
    },
  };
}

/** Branches whose work a branch carries (merged into it, recorded on its own history), for the proposeMerge approval. */
async function carriedBranchNames(session: { request: AgentSession["request"]; branch(): BranchRef | null; branchesAvailable(): boolean }): Promise<string[]> {
  const current = session.branch();
  if (!current || !session.branchesAvailable()) return [];
  try {
    const [log, list] = await Promise.all([session.request({ type: "history_log", limit: 200, includeBranches: true }), listSessionBranches(session as never)]);
    if (log.type !== "history_log_result") return [];
    const ids = new Set((log.branchCommits[current.branchId] ?? []).map((c) => c.mergedFromBranchId).filter((id): id is string => id !== undefined && id !== current.branchId));
    return [...ids].map((id) => list.find((b) => b.branchId === id)?.name ?? id);
  } catch {
    return [];
  }
}

/** The host's plan for a proposal from the target's branch (nothing saved), or null for a host that plans none. */
async function planBranchProposal(helpers: ScriptToolHelpers, extra: unknown, projectId: string, target: ModelArgs): Promise<BranchProposalPlanResult | null> {
  const actions = await helpers.branches?.(extra as never, projectId);
  const plan = actions?.planProposal?.bind(actions);
  if (!plan) return null;
  return helpers.withModel(extra, target, (session) => plan({ session }));
}

/** Parts and conflicts a proposal preview lists before it counts the rest. */
export const PROPOSAL_ITEMS_SHOWN = 25;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Plain words for a planned proposal: both heads, what each part changes and what still blocks the merge. */
function proposalPlanWords(p: BranchProposalPlan): string {
  const parts = p.parts.map((x) => `${x.discipline}: ${plural(x.elementIds.length, "element")}`).join(", ");
  return `“${p.branchName}” at Rev ${p.branchHead} into ${p.targetName} at Rev ${p.targetHead}: ${plural(p.parts.length, "part")} (${parts})` +
    (p.conflicts.length ? `, ${plural(p.conflicts.length, "conflict")} to resolve on the branch before it can merge` : "") +
    (p.pull ? `; refresh pull request ${p.pull.id} at discussion version ${p.pull.version}, keeping its title, body and threads` :
      p.refreshes ? `; it replaces your open proposal ${p.refreshes}` : "");
}

type PlannedProposal = Extract<BranchProposalPlanResult, { status: "planned" }>;

function proposalPlanFields({ plan: p, checkResults }: PlannedProposal) {
  return {
    proposal: {
      branch: { id: p.branchId, name: p.branchName },
      target: p.targetName,
      base_revision: p.baseRevision,
      branch_head: p.branchHead,
      target_head: p.targetHead,
      parts: p.parts.slice(0, PROPOSAL_ITEMS_SHOWN).map((x) => ({ discipline: x.discipline, element_count: x.elementIds.length, delta_digest: x.deltaDigest })),
      ...(p.parts.length > PROPOSAL_ITEMS_SHOWN ? { parts_count: p.parts.length } : {}),
      conflicts: p.conflicts.slice(0, PROPOSAL_ITEMS_SHOWN),
      ...(p.conflicts.length > PROPOSAL_ITEMS_SHOWN ? { conflicts_count: p.conflicts.length } : {}),
      ...(p.refreshes ? { refreshes: p.refreshes } : {}),
      ...(p.pull ? { pull_version: p.pull.version } : {}),
      ...(p.checksWords ? { checks: p.checksWords } : {}),
      check_results: checkResults ?? null,
    },
  };
}

const STALE_BASE_GUIDANCE =
  "Use branches.create(name) and then pass that branch to bim_run_script to isolate concurrent edits on a branch, or refresh the preview with bim_run_script before retrying.";

/** Only shorten the response. The stale-preview decision sees every conflicting id. */
function conflictFields(ids: readonly string[]) {
  const { element_ids, ...count } = cappedElementIds(ids);
  return { conflicting_element_ids: element_ids, ...count };
}

function staleBaseToolResult(
  expectedRevision: number,
  currentRevision: number,
  modelChanged: boolean,
  extraFields: Record<string, unknown> = {},
): ToolResult {
  const message = modelChanged
    ? `The target model changed after Rev ${expectedRevision} (now Rev ${currentRevision}). ${STALE_BASE_GUIDANCE}`
    : `The target model or revision changed after Rev ${expectedRevision} (now Rev ${currentRevision}). ${STALE_BASE_GUIDANCE}`;
  return json({
    status: "refused",
    code: "stale_base",
    expected_revision: expectedRevision,
    current_revision: currentRevision,
    message,
    next: STALE_BASE_GUIDANCE,
    nothing_changed: true,
    ...extraFields,
  });
}

/** A saved result with the branch rule's note when it landed without asking. */
function withRuleNote(result: ToolResult, approved: { by?: string }): ToolResult {
  return approved.by === "branch_rule" ? withSavedFields(result, { approved_by: "branch_rule", approval_note: BRANCH_RULE_NOTE }) : result;
}

function withRebasedField(result: ToolResult, rebasedFrom: number | undefined): ToolResult {
  return rebasedFrom === undefined ? result : withSavedFields(result, { rebased_from_revision: rebasedFrom });
}

function withSavedFields(result: ToolResult, fields: Record<string, unknown>): ToolResult {
  if (result.isError) return result;
  const first = result.content[0];
  if (!first || first.type !== "text") return result;
  try {
    const parsed = JSON.parse(first.text) as Record<string, unknown>;
    if (parsed.status !== "saved") return result;
    return {
      ...result,
      content: [{ type: "text", text: stringifyToolJson({ ...parsed, ...fields }) }, ...result.content.slice(1)],
    };
  } catch {
    return result;
  }
}

function checkLines(check: OutputCheck, liveProblem?: string | null) {
  if (check.kind === "branch_action") {
    const problems = liveProblem ? [...check.problems, liveProblem] : check.problems;
    return [
      {
        action: check.action.action,
        status: check.ok && !liveProblem ? "checked" : "refused",
        ...(problems.length > 0 ? { problems } : {}),
      },
    ];
  }
  if (check.kind === "part_types") {
    // Types with blocking problems first, then advisory warnings, so a cap never hides one.
    const types = [...check.types].sort(
      (a, b) =>
        Number(b.problems.length > 0) - Number(a.problems.length > 0) ||
        Number(b.warnings.length > 0) - Number(a.warnings.length > 0),
    );
    const { shown, more } = capped(types, MAX_PART_LINES);
    return [
      ...shown.map((t) => {
        const problems = capped(t.problems, MAX_FINDINGS);
        const warnings = capped(t.warnings, MAX_FINDINGS);
        return {
          type_id: t.typeId,
          problems: problems.shown,
          ...(problems.more > 0 ? { more_problems: problems.more } : {}),
          ...(warnings.shown.length > 0 ? { warnings: warnings.shown } : {}),
          ...(warnings.more > 0 ? { more_warnings: warnings.more } : {}),
          ...(t.notes.length ? { notes: t.notes.slice(0, 5) } : {}),
        };
      }),
      ...(more > 0 ? [{ more_types: more, message: `${more} more part types aren't listed here; define fewer types in one run to see each one's checks.` }] : []),
    ];
  }
  return check.batches.map((b) => ({ label: b.label, steps: b.steps, status: b.status, ...(b.status === "refused" ? { message: clip(b.message), kernel_code: b.kernel_code, ...cappedElementIds(b.element_ids) } : {}), reopens: b.reopens.slice(0, 5), quantity_changes: b.quantityChanges.slice(0, 8) }));
}

/** Every part type a part script makes, as the call that saves them names it. */
function partRows(output: Extract<ScriptOutput, { kind: "part_types" }>) {
  return output.types.map((t) => ({ type_id: t.typeId, name: `${t.definition.familyName} ${t.definition.typeName}`, connectors: t.definition.connectors.length }));
}

/**
 * The part types a preview shows: the first MAX_PART_LINES, each with its
 * connectors, and plan pictures while they fit MAX_PICTURE_CHARS together
 * (a picture is SVG text; ten of them used to be most of an answer).
 */
function partLines(output: Extract<ScriptOutput, { kind: "part_types" }>, check: OutputCheck) {
  let pictureChars = 0;
  let withoutPicture = 0;
  const { shown, more } = capped(output.types, MAX_PART_LINES);
  const types = shown.map((t) => {
    const plan = check.kind === "part_types" ? check.types.find((c) => c.typeId === t.typeId)?.pictures.plan : undefined;
    const fits = plan !== undefined && (pictureChars === 0 ? plan.length <= MAX_FIRST_PICTURE_CHARS : pictureChars + plan.length <= MAX_PICTURE_CHARS);
    if (plan !== undefined && fits) pictureChars += plan.length;
    if (plan !== undefined && !fits) withoutPicture += 1;
    return {
      type_id: t.typeId,
      name: `${t.definition.familyName} ${t.definition.typeName}`,
      connectors: t.definition.connectors.map((c) => `${c.label} (${c.domain}, ${c.shape})`),
      ...(plan !== undefined && fits ? { plan_svg: plan } : {}),
    };
  });
  const notes = [
    ...(more > 0 ? [`${more} more part types aren't listed (${output.types.length} in all); the call that saves them names every one.`] : []),
    ...(withoutPicture > 0 ? [`${withoutPicture} plan pictures were left out to keep this answer short. To see one, preview a script that defines only that type.`] : []),
  ];
  return { types, notes };
}

function valuesOf(v: Record<string, string | number | boolean> | undefined): Record<string, string | number | boolean> {
  return v ?? {};
}

/** The script machine is missing: said before the agent writes a script, and again by any tool that would run one. */
async function machineWords(helpers: ScriptToolHelpers, extra: unknown): Promise<string | null> {
  const ready = await helpers.runner(extra).availability();
  return ready.ok ? null : `Scripts can't run here: ${ready.reason}. Use the other MutinyBIM tools instead.`;
}

/** Plain TypeScript syntax errors with their line (type stripping parses the source; nothing runs). */
async function syntaxFindings(source: string): Promise<{ line: number; rule: "syntax"; message: string }[]> {
  try {
    const mod: { stripTypeScriptTypes?: (code: string, options: { mode: "strip" }) => string } = await import("node:module");
    if (typeof mod.stripTypeScriptTypes !== "function") return [];
    stripTypes = mod.stripTypeScriptTypes;
    stripTypes(source, { mode: "strip" });
    return [];
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return [{ line: syntaxErrorLine(source, message), rule: "syntax", message: `It isn't valid TypeScript: ${message.split("\n")[0]?.slice(0, 300) ?? "it doesn't parse"}.` }];
  }
}

/** The parser names no line: the first line whose prefix of the source fails with the same words is where it is (0: not found). */
function syntaxErrorLine(source: string, message: string): number {
  const lines = source.split("\n");
  if (lines.length > SYNTAX_SEARCH_MAX_LINES) return 0;
  for (let n = 1; n <= lines.length; n++) {
    try {
      stripTypes?.(lines.slice(0, n).join("\n"), { mode: "strip" });
    } catch (err) {
      if ((err instanceof Error ? err.message : String(err)) === message) return n;
    }
  }
  return 0;
}

const SYNTAX_SEARCH_MAX_LINES = 2000;
let stripTypes: ((code: string, options: { mode: "strip" }) => string) | undefined;

/** What a script's reads would send, counted (the read slice an agent checks before running). */
function sliceSummary(slice: ModelSlice) {
  const kinds: Record<string, number> = {};
  for (const el of elementValues(slice.elements)) kinds[el.kind] = (kinds[el.kind] ?? 0) + 1;
  return { revision: slice.revision, elements: elementCount(slice.elements), kinds, selection: slice.selection.length, add_ons: (slice.addOns ?? []).map((a) => a.id) };
}

const indexRules = (compact: boolean) => compact
  ? { provenance: SCRIPT_RULES.rules.provenance, topic: SCRIPT_RULES.name }
  : SCRIPT_RULES.rules;

type ReferenceLookup = Partial<Record<"example" | "command" | "topic" | "search" | "namespace", string | undefined>> & { offset?: number | undefined };

/** Detailed answers run synchronously inside the model's pack scope. */
function referenceDetail(args: ReferenceLookup, programmable: boolean, note?: string): ToolResult | null {
  if (args.example) {
    const x = kitExample(args.example);
    if (!x) return examplePageAnswer(0, {
      found: false, example: args.example,
      message: 'No such example. Use {examples:"list"} and offset set to next_offset for more names.',
      ...(note ? { note } : {}),
    });
    return json({ example: x.name, title: x.title, builds: x.builds, run: "Send source as script.source to bim_run_script with the reads it declares; check, then apply.", source: x.source, ...(note ? { note } : {}) });
  }
  const found = referenceDetailBody(args, programmable, note ? jsonBytes({ note }) : 0);
  if (found === null) return null;
  const body = note ? { ...found, note } : found;
  if (programmable && "hits" in found) return { content: [{ type: "text", text: JSON.stringify(body) }] };
  return json(body);
}

const INSPECT_READS = "lines, grep and context read one script's text";

/** `lines`, `grep` or `context` with nothing to read: say what they read, and what searches the reference instead. */
function inspectNeedsScript(grep: string | undefined): string {
  const instead = grep !== undefined ? ` To search the kit reference for ${JSON.stringify(grep)} pass { search: ${JSON.stringify(grep)} }, or { namespace, search } to search one namespace.` : " To search the kit reference pass { search }, or { namespace, search } to search one namespace.";
  return `${INSPECT_READS}: name the script with script_id (a kept script, from an earlier answer) or library: "read" with key (a saved script).${instead}`;
}

/** `lines`, `grep` or `context` sent with a reference lookup: the lookup answers, and the note says they were not used. */
function inspectIgnoredNote(args: { grep?: string | undefined; namespace?: string | undefined; search?: string | undefined }, programmable: boolean): string {
  const scope = args.namespace ? `namespace: ${JSON.stringify(args.namespace)}, ` : "";
  const narrow = args.grep !== undefined && !args.search ? ` To narrow this answer pass { ${scope}search: ${JSON.stringify(args.grep)} }.` : "";
  const target = programmable
    ? 'lines, grep and context read one script\'s text (script_id, or library: "read" with key), or pass grep alone (with optional context) for kit declarations'
    : `${INSPECT_READS} (script_id, or library: "read" with key)`;
  return `${target}; they were not used for this lookup.${narrow}`;
}

/** Compact wire format even for many short names below the usual pretty-print threshold. */
function examplePageAnswer(offset = 0, extra?: Parameters<typeof examplePage>[2]): ToolResult {
  if (offset && offset >= KIT_EXAMPLES.length) return failure("Use next_offset from the previous example page.");
  const page = examplePage(KIT_EXAMPLES, offset, extra);
  return { content: [{ type: "text", text: JSON.stringify(page) }] };
}

function referenceDetailBody(args: ReferenceLookup, programmable: boolean, reservedBytes: number): object | null {
  if (typeof args.command === "string" && args.command) {
    const found = commandFields(commandNamed(args.command) ?? args.command);
    if (!found) {
      const query = args.command.replace(/_/g, " ");
      const nearCommands = [...nearCommandNames(args.command, 6)];
      const nearTopics = searchReference(query, 6)
        .filter((h) => h.kind === "function" || h.kind === "recipe")
        .slice(0, 4)
        .map((h) => h.name);
      const hints = [
        nearCommands.length ? `Did you mean ${nearCommands.join(", ")}?` : "",
        nearTopics.length ? `Related kit functions/recipes: ${nearTopics.join(", ")}.` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return {
        found: false,
        command: args.command,
        message: `ctx.edit has no command "${args.command}".${hints ? ` ${hints}` : ""} Search with bim_script_reference({ search }).`,
        ...(nearCommands.length ? { did_you_mean: nearCommands, near_commands: nearCommands } : {}),
        ...(nearTopics.length ? { near_topics: nearTopics } : {}),
      };
    }
    return commandAnswer(found);
  }
  if (args.topic) {
    const found = discoveryTopic(args.topic);
    // A command's own name sent as a topic (`lock_elements`) is that command: answer it, not its near spellings.
    const asCommand = found ? null : commandFields(commandNamed(args.topic) ?? "");
    if (asCommand) {
      return { topic: args.topic, message: `"${args.topic}" is a ctx.edit command, not a kit function. Its fields follow.`, ...commandAnswer(asCommand) };
    }
    if (!found) {
      const near = searchReference(args.topic, 5).map((h) => h.name);
      const meant = nearTopicNames(args.topic, 5);
      // A snake_case guess (`rotate_part`) is a command name sent as a topic: name the commands it meant first.
      const commands = args.topic.includes("_") ? nearCommandNames(args.topic, 3) : [];
      const didYouMean = [...new Set([...commands, ...meant])].slice(0, 6);
      return {
        found: false,
        topic: args.topic,
        message: `No function or recipe named "${args.topic}".${didYouMean.length ? ` Did you mean ${didYouMean.join(", ")}?` : ""}${near.length ? ` Near: ${near.join(", ")}.` : ""} Search with bim_script_reference({ search }).`,
        ...(didYouMean.length ? { did_you_mean: didYouMean } : {}),
        ...(near.length ? { near } : {}),
      };
    }
    return found;
  }
  if (args.namespace) {
    const result = queryKitNamespace(args.namespace, args.search, { offset: args.offset ?? 0, reservedBytes });
    if (!result) {
      const namespaces = kitNamespaceCatalog().filter((n) => n.namespace).map((n) => n.namespace);
      const didYouMean = nearNamespaceNames(args.namespace, 5);
      const hint = didYouMean.length ? ` Did you mean ${didYouMean.join(", ")}?` : "";
      return {
        found: false,
        namespace: args.namespace,
        namespaces,
        ...(didYouMean.length ? { did_you_mean: didYouMean } : {}),
        message: `No kit namespace "${args.namespace}".${hint} Available namespaces: ${namespaces.join(", ")}.`,
      };
    }
    const nothing = result.matched === 0 && !result.recipes?.length
      ? { message: `Nothing in ${result.namespace} matches ${JSON.stringify(args.search)}. Try a shorter word, list the namespace with bim_script_reference({ namespace: "${result.namespace}" }), or search the whole kit with bim_script_reference({ search: ${JSON.stringify(args.search)} }).` }
      : {};
    return { ...result, ...nothing };
  }
  if (args.search) {
    const hits = searchHits(args.search, programmable, reservedBytes);
    return { search: args.search, hits, ...(hits.length === 0 ? { message: "Nothing on that topic. Try a shorter word (wall, run, part, sheet) or ask for the index (no arguments)." } : {}) };
  }
  return null;
}

/**
 * The set a model that pins `names` opens with on this server: the first-party trades, plus each named opt-in add-on
 * from the host's own list (#447). Listing reads this way switches nothing on; a script still needs a model that pins
 * the add-on, and an unpinned model refuses its reads when the script runs.
 */
function targetAddOnSet(names: readonly string[]): { readonly set: PackSet } | { readonly refused: string } {
  const host = modelSetupHostPacks() ?? [];
  const firstParty = (name: string) => RECIPE_PACKS.some((known) => known === name);
  const unknown = names.filter((name) => !firstParty(name) && !host.some((p) => p.manifest.id === name));
  if (unknown.length > 0 || new Set(names).size !== names.length) {
    const has = host.map((p) => p.manifest.id);
    return { refused: `This server has no opt-in add-on ${unknown.map((n) => `"${n}"`).join(", ") || "listed twice"}. ${has.length ? `It has: ${has.join(", ")}.` : "It lists no opt-in add-ons."} List each at most once.` };
  }
  return { set: PackSet.create(host.filter((p) => names.includes(p.manifest.id))) };
}

/** The index an agent reads once per thread: short, with where each longer answer is. `keepsScripts`: this host names scripts by id. */
function stageAnswer(stage: RecipeStage, search: string | undefined, targetPacks: readonly string[] | undefined, blocked: string | null) {
  const words = search?.trim().toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const supplied = targetPacks === undefined ? undefined : new Set(targetPacks);
  const recipes = recipesForStage(stage).flatMap(({ recipe, planning }) => {
    const text = [recipe.name, recipe.task, recipe.summary, ...recipe.topics].join(" ").toLowerCase();
    if (!words.every((word) => text.includes(word))) return [];
    const packs = planning.packs ?? [];
    const missing = supplied ? packs.filter((pack) => !supplied.has(pack)) : [];
    const capability = planning.access === "app"
      ? { status: "app_step", reason: "A person completes this in the app." }
      : blocked
        ? { status: "script_unavailable", reason: blocked }
        : missing.length > 0
          ? { status: "missing_from_target", reason: "The declared target does not include every listed add-on.", missing }
          : planning.access === "app_and_script"
            ? { status: "app_and_script", reason: "Some steps are manual in the app. Check the worked example before scripting." }
            : recipe.needsModelContent
              ? { status: "needs_model_content", reason: "Check for the native records named in the worked example." }
              : { status: "runner_ready", reason: "The runner can load. Project permissions, add-ons and model content are not verified here." };
    const revision = createHash("sha256").update(canonicalJson({ recipe, planning })).digest("hex");
    return [{ name: recipe.name, task: recipe.task, summary: recipe.summary, required_add_ons: packs, revision: `sha256:${revision}`, capability }];
  });
  return {
    stage, recipes, declared_target_add_ons: targetPacks ?? null,
    read_more: 'Use bim_script_reference({ topic: "<recipe name>" }) for the full worked example. This catalog does not enable add-ons or grant permissions.',
  };
}

/** On a server that lists opt-in add-ons, how to see their reads (only a model that pins one runs them). */
function optInHint(): { readonly opt_in_add_ons?: string; readonly carried_add_ons?: readonly { readonly id: string; readonly version: string }[] } {
  const hostPacks = (modelSetupHostPacks() ?? []).filter((p) => !RECIPE_PACKS.some((known) => known === p.manifest.id));
  if (hostPacks.length === 0) return {};
  return {
    opt_in_add_ons: `${hostPacks.map((p) => p.manifest.id).join(", ")}: target_add_ons:[id] lists its reads; a model must pin it to run them`,
    carried_add_ons: hostPacks.map((p) => ({ id: p.manifest.id, version: p.manifest.version })),
  };
}

/** Page the host inventory separately from reads exposed by a selected pack.
 * Keep the compact kit guide on the first inventory page. */
function indexAnswer(index: ReturnType<typeof optInHint> & {
  script_machine: { ready: boolean };
  addon_reads?: ReturnType<typeof scriptAddOnReads>;
}, offset?: number): ToolResult {
  const text = stringifyToolJson(index);
  const over_by = text.length - (REFERENCE_INDEX_LIMIT - 1);
  if (over_by <= 0) {
    if (offset !== undefined) return failure("Use offset only when the add-on index returns next_offset.");
    return { content: [{ type: "text", text }] };
  }
  const rows = index.addon_reads ?? index.carried_add_ons;
  const excess = `The full index exceeds the budget by ${over_by} character${over_by === 1 ? "" : "s"}.`;
  if (!rows?.length) return failure(`${excess} Check the script runner status.`);
  const start = offset ?? 0;
  if (start >= rows.length) return failure("Use the next_offset from the previous add-on page.");
  const entries: (string | { id: string; version: string })[] = [];
  const page = {
    ...(index.addon_reads ? {
      script_machine: index.script_machine, addon_read_names: entries,
      message: `${excess} Keep target_add_ons and pass topic with a name for details, or offset with next_offset for more names. Omit all arguments for the kit guide.`,
    } : {
      ...(start === 0 ? index : { script_machine: index.script_machine }),
      carried_add_ons: entries,
      opt_in_add_ons: `${excess} Pass target_add_ons:[] and offset set to next_offset for more add-ons. Pass target_add_ons:[id] for reads. A model must pin the add-on to run them.`,
    }),
    over_by, next_offset: null as number | null,
  };
  // Reserve space for either null or the widest possible offset.
  let space = REFERENCE_INDEX_LIMIT - 1 - JSON.stringify(page).length - Math.max(0, String(rows.length).length - 4);
  for (let i = start; i < rows.length; i++) {
    const row = rows[i]!;
    const entry = "name" in row ? row.name : row;
    space -= JSON.stringify(entry).length + (i > start ? 1 : 0);
    if (space < 0) {
      if (i === start) return failure(`${excess} Check the script runner status and add-on metadata.`);
      page.next_offset = i;
      break;
    }
    entries.push(entry);
  }
  return { content: [{ type: "text", text: JSON.stringify(page) }] };
}

const referenceIndex = (keepsScripts: boolean, kit: string[], recipes: ReturnType<typeof allKitRecipes>, reads = scriptAddOnReads()) => ({
  start_here: '{example:"<name>"}',
  examples: exampleIndex(KIT_EXAMPLES),
  workflow: "bim_check_output->bim_run_script->bim_apply_output",
  ...(keepsScripts ? { send_once: `script_id:{id}|{id,replace:[{old,new}]}; topic:"${SENDING_SCRIPTS.name}"` } : {}),
  read_more: "stage|namespace(+search)|search|topic|command",
  module: `@permitzip/bim-script: ${scriptExport}`,
  kit,
  ...(reads.length ? { addon_reads: reads } : optInHint()),
  tasks: Object.fromEntries(recipes.map((r) => [r.task, r.name])),
  rules: indexRules(false),
  limits: "500 steps,1GB,30s,2MB",
});

/** How a gated tool reaches the person through the client (MCP elicitation), when the client can. */
export function approvalIo(server: McpServer): ApprovalIo {
  return {
    async confirm(message) {
      const low = (server as Partial<McpServer>).server;
      if (!low?.getClientCapabilities()?.elicitation) return "unsupported";
      const answer = await low.elicitInput({
        message,
        requestedSchema: { type: "object", properties: { approve: { type: "boolean", title: "Approve", description: "Land this change" } }, required: ["approve"] },
      });
      return answer.action === "accept" && answer.content?.approve === true ? "approved" : "declined";
    },
  };
}

/** Reopen the same branch and area under the caller's permissions after a decline. */
interface GateFreshness {
  readonly base: ModelState;
  readonly target: ModelArgs;
}

function freshness(base: ModelState, args: ModelArgs): GateFreshness {
  const { project_id, model_id, branch, level, zone } = onLine(args, base.modelId);
  return { base, target: { project_id, model_id, branch, level, zone } };
}

/** As in the hosted approval page, even a change undone while waiting touches that id.
 * Return only ids in the reviewed proposal. Empty means disjoint, null means an exact or unverifiable base. */
async function staleIdsSince(session: AgentSession, proposal: ApprovalProposal, base: ModelState, now: ModelState, pinned: boolean): Promise<readonly string[] | null> {
  if (now.modelId !== base.modelId || now.revision < base.revision) return null;
  if (now.revision === base.revision) return [];
  if (!proposal.touchedIds?.length) return null;
  const ids = await changesSince(session, base.revision, now.revision);
  if (ids) return conflictingElementsSinceBase(now, base.revision, proposal.touchedIds, ids);
  if (pinned) return null;
  // A local host without revision history can still identify a changed or removed record.
  const changed = (a: unknown, b: unknown) => a !== b && canonicalJson(a ?? null) !== canonicalJson(b ?? null);
  return proposal.touchedIds.filter((id) => changed(base.elements[id], now.elements[id]));
}

/**
 * Lands only on the host gate's yes; the refusal when it says no. When the
 * model moved past the preview while the person was asked, and the move
 * leaves the preview unapprovable (another model, a change to what it
 * touches, or no touched ids to tell), a "no" is that staleness, never a
 * decline: a hosted approval page offers only Decline on such a proposal,
 * and an answer to an outdated preview decides nothing. It says
 * `stale_preview` with both revisions, so the agent previews again instead
 * of telling the person they declined. A disjoint move stays approvable on
 * the page, so a "no" then is the person's decline. A host that stops waiting
 * because its request went stale (`outdated`) gets the same answer.
 */
async function gate(helpers: ScriptToolHost, server: McpServer, extra: unknown, proposal: ApprovalProposal, deniedBody = {}, fresh?: GateFreshness, approved?: { by?: string }): Promise<ToolResult | null> {
  const approvals = gateFor(helpers.approvals, { exportsFiles: Boolean(proposal.exportDetails?.length), changesBranchApprovals: Boolean(proposal.changesBranchApprovals), changesCoverage: Boolean(proposal.changesCoverage) });
  setApplyPhase("approval");
  const decision = await approvals.decide(extra, proposal, { ...approvalIo(server), ...applyApprovalHooks() });
  if (decision.approved) {
    setApplyPhase("saving");
    if (approved) approved.by = decision.by;
    return null;
  }
  if (fresh && (decision.declined || decision.outdated) && !decision.reviewFeedback) {
    const { base, target } = fresh;
    try {
      const { now, hit } = await helpers.withModel(extra, target, async (session) => {
        const now = session.model();
        return { now, hit: await staleIdsSince(session, proposal, base, now, !!approvals.pinBaseRevision) };
      });
      if (hit?.length !== 0) {
        const moved = now.modelId !== base.modelId
          ? `The target model changed while this waited for approval (previewed on Rev ${base.revision})`
          : `The model moved from Rev ${base.revision} to Rev ${now.revision} while this waited for approval`;
        return json({
          status: "stale_preview",
          code: "stale_base",
          expected_revision: base.revision,
          current_revision: now.revision,
          message: `${moved}, so the preview the approval was for is out of date and nothing was applied. Run bim_run_script again and show the person the new preview.`,
          next: STALE_BASE_GUIDANCE,
          ...(hit?.length ? conflictFields(hit) : {}),
          nothing_changed: true,
          ...deniedBody,
        });
      }
    } catch {
      // Access may have ended. Keep the original decision and reveal no information about the model.
    }
  }
  return json({ status: decision.reviewFeedback ? "revision_requested" : decision.outdated ? "stale_preview" : "not_approved", message: decision.message, nothing_changed: true, ...(decision.reviewFeedback ? { review_feedback: decision.reviewFeedback } : {}), ...deniedBody });
}

const NO_ANALYSIS_RUNNER_WORDS = "This host does not configure external simulation workers (`runAnalyses` is unavailable).";

function formatAnalysisResult(r: ScriptAnalysisResult): Record<string, unknown> {
  const previewCount =
    typeof r.summary?.writebackPreviewCount === "number"
      ? r.summary.writebackPreviewCount
      : undefined;
  return {
    engine: r.engine,
    ...(r.label ? { label: r.label } : {}),
    status: r.status,
    ...(r.summary ? { summary: r.summary } : {}),
    ...(r.writebackCommands && r.writebackCommands.length > 0 ? { writeback_command_count: r.writebackCommands.length } : {}),
    ...(previewCount !== undefined ? { writebackPreviewCount: previewCount } : {}),
    ...(r.writtenBackCount !== undefined ? { written_back_count: r.writtenBackCount } : {}),
    ...(r.writtenBackRevision !== undefined ? { written_back_revision: r.writtenBackRevision } : {}),
    ...(r.warnings && r.warnings.length > 0 ? { warnings: capped(r.warnings, MAX_FINDINGS).shown } : {}),
    ...(r.error ? { error: clip(r.error) } : {}),
  };
}

function skippedAnalysisResults(requests: readonly ScriptAnalysisRequest[], reason: string): readonly ScriptAnalysisResult[] {
  return requests.map((req) => ({
    engine: req.engine,
    ...(req.label ? { label: req.label } : {}),
    status: "skipped",
    error: reason,
  }));
}

function parseSavedEditResult(result: ToolResult): { readonly saved: true; readonly revision?: number } | { readonly saved: false; readonly reason: string } {
  const first = result.content[0];
  const rawText = first?.type === "text" ? first.text : "";
  if (result.isError) {
    return { saved: false, reason: rawText || "Writeback edit returned an error." };
  }
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (parsed.status === "saved") {
      return {
        saved: true,
        ...(typeof parsed.revision === "number" ? { revision: parsed.revision } : {}),
      };
    }
    const msg = typeof parsed.message === "string" ? parsed.message : `Writeback edit returned status "${String(parsed.status ?? "unknown")}".`;
    return { saved: false, reason: msg };
  } catch {
    return { saved: false, reason: rawText || "Writeback edit returned a non-JSON response." };
  }
}

function extractDeclinedMessage(declined: ToolResult): string | undefined {
  const first = declined.content[0];
  if (!first || first.type !== "text") return undefined;
  try {
    const parsed = JSON.parse(first.text) as Record<string, unknown>;
    return typeof parsed.message === "string" ? parsed.message : undefined;
  } catch {
    return first.text;
  }
}

async function applyAnalysisWritebacks(args: {
  readonly helpers: ScriptToolHost;
  readonly server: McpServer;
  readonly extra: unknown;
  readonly modelArgs: ModelArgs;
  readonly model: ModelState;
  readonly requests: readonly ScriptAnalysisRequest[];
  readonly results: readonly ScriptAnalysisResult[];
  readonly requireGate: boolean;
}): Promise<{ readonly results: readonly ScriptAnalysisResult[]; readonly anyWritebackSaved: boolean }> {
  const { helpers, server, extra, modelArgs, model, requests, results, requireGate } = args;
  let currentRevision = model.revision;
  let anyWritebackSaved = false;
  const out: ScriptAnalysisResult[] = [];

  for (let i = 0; i < results.length; i += 1) {
    const res = results[i]!;
    const req = requests[i];
    const commands = res.writebackCommands;
    if (
      res.status !== "completed" ||
      req?.writeback !== true ||
      !commands ||
      commands.length === 0 ||
      res.writtenBackRevision !== undefined
    ) {
      out.push(res);
      continue;
    }

    const chunks: Command[][] = [];
    // Saved analysis records go in their own batch, last: a model server that doesn't store them yet still takes the loads.
    const records = commands.filter((c) => c.type === "save_analysis_result");
    for (const group of [commands.filter((c) => c.type !== "save_analysis_result"), records]) {
      for (let offset = 0; offset < group.length; offset += MAX_EDIT_BATCH_STEPS) chunks.push(group.slice(offset, offset + MAX_EDIT_BATCH_STEPS) as Command[]);
    }

    const parsedBatches: Command[] = [];
    let schemaValid = true;
    for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx += 1) {
      const chunk = chunks[chunkIdx]!;
      const suffix = chunks.length > 1 ? ` (${chunkIdx + 1}/${chunks.length})` : "";
      const batchCandidate = {
        type: "batch_edits",
        label: `Analysis writeback (${res.engine})${suffix}`.slice(0, 160),
        commands: chunk,
      };
      const parsedBatch = withModelStatePacks(model, () => commandSchema.safeParse(batchCandidate));
      if (!parsedBatch.success) {
        schemaValid = false;
        break;
      }
      parsedBatches.push(parsedBatch.data);
    }
    if (!schemaValid) {
      out.push({
        ...res,
        warnings: [...(res.warnings ?? []), `Writeback commands failed kernel schema validation and were not applied.`],
      });
      continue;
    }

    const exactCommands: readonly Command[] = chunks.flat();

    if (requireGate) {
      const proposal: ApprovalProposal = {
        tool: SCRIPT_APPLY_TOOL,
        projectId: modelArgs.project_id,
        modelId: modelArgs.model_id,
        summary: `write back ${exactCommands.length} external analysis writeback command${exactCommands.length === 1 ? "" : "s"} from "${res.engine}" to model ${modelArgs.model_id}`,
        tier: "ask_every_time",
        reasons: [
          `External analysis writeback from "${res.engine}" applies ${exactCommands.length} external analysis writeback command${exactCommands.length === 1 ? "" : "s"} to the model and requires approval.`,
        ],
        outputEvidence: {
          baseRevision: currentRevision,
          previewHash: hashApprovalPreview({
            kind: "analysis-writeback",
            engine: res.engine,
            modelId: modelArgs.model_id,
            baseRevision: currentRevision,
            commands: exactCommands,
          }),
          outputHash: `sha256:${createHash("sha256").update(canonicalJson(exactCommands)).digest("hex")}`,
        },
      };
      const declined = await gate(helpers, server, extra, proposal);
      if (declined) {
        const why = extractDeclinedMessage(declined);
        out.push({
          ...res,
          warnings: [
            ...(res.warnings ?? []),
            why
              ? `Writeback was not applied: ${why}`
              : "External analysis completed, but model writeback was not approved. Nothing in the model changed.",
          ],
        });
        continue;
      }
    }

    let committedCount = 0;
    let lastSavedRevision: number | undefined;
    const chunkWarnings: string[] = [];

    for (let chunkIdx = 0; chunkIdx < parsedBatches.length; chunkIdx += 1) {
      const batchCommand = parsedBatches[chunkIdx]!;
      const chunkLen = chunks[chunkIdx]!.length;
      const expectedRev = currentRevision;
      const editTarget: ModelArgs = {
        project_id: modelArgs.project_id,
        model_id: modelArgs.model_id,
        ...(modelArgs.branch !== undefined ? { branch: modelArgs.branch } : {}),
        base_revision: expectedRev,
      };
      const editResult = await helpers.edit(
        SCRIPT_APPLY_TOOL,
        extra,
        editTarget,
        { analysis_writeback: res.engine, index: i, chunk: chunkIdx, base_revision: expectedRev },
        (live) =>
          live.revision === expectedRev && live.modelId === model.modelId
            ? { ok: true, command: batchCommand }
            : {
                ok: false,
                code: "stale_base",
                message: `The target model or revision changed after Rev ${expectedRev} (now Rev ${live.revision}) while the analysis ran. ${STALE_BASE_GUIDANCE}`,
              },
      );
      const outcome = parseSavedEditResult(editResult);
      if (outcome.saved) {
        anyWritebackSaved = true;
        committedCount += chunkLen;
        const nextRev = outcome.revision ?? Number(expectedRev) + 1;
        lastSavedRevision = outcome.revision ?? nextRev;
        currentRevision = (nextRev as unknown) as typeof currentRevision;
      } else {
        chunkWarnings.push(
          chunks.length > 1
            ? `Writeback chunk ${chunkIdx + 1}/${chunks.length} did not save (${committedCount}/${exactCommands.length} command(s) committed): ${outcome.reason}`
            : `Writeback edit did not save: ${outcome.reason}`,
        );
        break;
      }
    }

    if (committedCount > 0) {
      out.push({
        ...res,
        writtenBackCount: committedCount,
        ...(lastSavedRevision !== undefined ? { writtenBackRevision: lastSavedRevision } : {}),
        ...(chunkWarnings.length > 0 ? { warnings: [...(res.warnings ?? []), ...chunkWarnings] } : {}),
      });
    } else {
      out.push({
        ...res,
        warnings: [...(res.warnings ?? []), ...chunkWarnings],
      });
    }
  }

  return { results: out, anyWritebackSaved };
}

function analysesAfterSave(
  helpers: ScriptToolHost,
  server: McpServer,
  extra: unknown,
  args: ModelArgs,
  basis: Pick<ModelState, "modelId" | "revision">,
  requests: readonly ScriptAnalysisRequest[],
): Parameters<ModelAccess["edit"]>[5] {
  if (requests.length === 0) return undefined;
  return async (saved) => {
    if (!helpers.runAnalyses) {
      return { analyses: skippedAnalysisResults(requests, NO_ANALYSIS_RUNNER_WORDS).map(formatAnalysisResult) };
    }
    if (saved.rebased || saved.revision !== basis.revision + 1) {
      return {
        analyses: skippedAnalysisResults(
          requests,
          "The edit was saved on a different revision. Run a read-only analysis script on the saved model.",
        ).map(formatAnalysisResult),
      };
    }
    try {
      const savedModel = await confirmedExportModel(helpers, extra, args, { modelId: basis.modelId, revision: saved.revision });
      const rawResults = await helpers.runAnalyses({
        extra,
        projectId: args.project_id,
        modelId: args.model_id,
        model: savedModel,
        requests,
        dryRun: false,
      });
      const { results } = await applyAnalysisWritebacks({
        helpers,
        server,
        extra,
        modelArgs: args,
        model: savedModel,
        requests,
        results: rawResults,
        requireGate: false,
      });
      return { analyses: results.map(formatAnalysisResult) };
    } catch (err) {
      return {
        analyses: requests.map((req) =>
          formatAnalysisResult({
            engine: req.engine,
            ...(req.label ? { label: req.label } : {}),
            status: "failed",
            error: `Post-commit analysis failed: ${err instanceof Error ? err.message : String(err)}`,
          }),
        ),
      };
    }
  };
}

function composeAfterSave(
  ...callbacks: readonly (Parameters<ModelAccess["edit"]>[5] | undefined)[]
): Parameters<ModelAccess["edit"]>[5] {
  const active = callbacks.filter((cb): cb is NonNullable<Parameters<ModelAccess["edit"]>[5]> => cb !== undefined);
  if (active.length === 0) return undefined;
  if (active.length === 1) return active[0];
  return async (saved, readFile) => {
    const merged: Record<string, unknown> = {};
    for (const cb of active) {
      Object.assign(merged, await cb(saved, readFile));
    }
    return merged;
  };
}

let landedChecks: Promise<unknown> = Promise.resolve();

/**
 * Checks after a save index the whole model, so this process runs one at a
 * time, whoever saved. Waiting counts toward a check's time limit: in a rush
 * of saves the later ones still compare what landed, and say what they left out.
 */
function oneLandedCheckAtATime<T>(check: (endsAt: number) => Promise<T>): Promise<T> {
  const endsAt = performance.now() + LANDED_FINDINGS_MS;
  const mine = landedChecks.then(() => check(endsAt));
  landedChecks = mine.catch(() => undefined);
  return mine;
}

/**
 * After a script's edit is saved: what landed against what the preview said,
 * and the findings the save introduced (`verifyLanded`). Reopen a single-model file or
 * ask the authority through a fresh session with the caller's access. It
 * never turns a saved answer into a failure: a check that can't finish says so.
 */
function verificationAfterSave(
  helpers: ScriptToolHost,
  extra: unknown,
  args: ModelArgs,
  access: ApplyAccess,
  preview: { readonly base: ModelState; readonly after: ModelState; readonly changedIds: readonly string[]; readonly alternate?: () => ModelState | undefined },
): Parameters<ModelAccess["edit"]>[5] {
  return async (saved, readFile) => {
    try {
      const unavailable = (why: string) => ({
        verification_note: "Saved Rev " + saved.revision + " could not be verified. " + why + " Read the saved model before reporting changes.",
      });
      if (args.level !== undefined || args.zone !== undefined) return unavailable("A partial preview cannot establish whole-model preservation.");
      if (saved.revision !== preview.base.revision + 1) return unavailable("The applied revision does not immediately follow the checked base.");
      const readback = readFile
        ? { model: await readFile(), source: "saved_file" }
        : await helpers.withModel(extra, args, async session => ({
            model: session.model(), source: "fresh_session", durable: session.savedThrough(), branch: session.branch?.()?.branchId ?? null,
          }));
      const after = readback.model;
      if (after.modelId !== preview.base.modelId || ("branch" in readback && readback.branch !== access.branch)) return unavailable("The read returned another model or branch.");
      if (after.revision !== saved.revision) return unavailable("The read returned Rev " + after.revision + ".");
      if ("durable" in readback && !(readback.durable >= saved.revision)) return unavailable("The read has not confirmed that revision durable.");
      // Linked models are outside the save: one read serves the before and after clash checks.
      // An edit no clash rule reads (a sheet title, a note) needs neither them nor a clash check.
      const diff = landedDiff(preview.base, after);
      let linked: readonly LinkedSurfaceSource[] | undefined;
      let linkedNote: string | undefined;
      if (helpers.linkedSurfaces && landedNeedsClashCheck(preview.base, after, diff)) {
        try {
          const fetched = await helpers.linkedSurfaces(extra, args.project_id, after.modelId);
          linked = fetched.sources;
          linkedNote = fetched.note ?? undefined;
        } catch {
          linkedNote = "Clashes with linked models were not checked: the linked models could not be read.";
        }
      }
      const verified = await oneLandedCheckAtATime((endsAt) => verifyLandedInTurns(
        { before: preview.base, after, preview, diff, rebased: saved.rebased, ...(linked ? { linked } : {}), ...(linkedNote ? { linkedNote } : {}) }, { endsAt }));
      // Others were answered meanwhile, so access can have changed since the save.
      if (!await canReadLanding(helpers, extra, args, access)) return unavailable("Access changed during the save.");
      return { verification: { ...verified, evidence: {
        source: readback.source, model_id: after.modelId, base_revision: preview.base.revision, saved_revision: saved.revision,
        read_revision: after.revision, ...("durable" in readback ? { durable_through: readback.durable } : {}),
      } } };
    } catch {
      return { verification_note: "The edit was saved, but independent readback or comparison failed. Read the saved model before reporting changes." };
    }
  };
}

/** Where a hosted product runs scripts, as bim_run_script says it. */
export const SEALED_MACHINE_WORDS = "on this thread's sealed machine (no network, 1 GB memory, 30 s, 2 MB output)";

export interface ScriptToolOptions {
  readonly schemas?: CoreSchemas;
  /** Where this host runs scripts, in bim_run_script's description (default: a sealed machine per thread). */
  readonly runsWhere?: string;
}

const MAX_LANDED_PREVIEWS = 256;

interface LandingAccess extends ApplyAccess {
  readonly callerId: string;
}

interface AnalysisBase {
  readonly scope: string;
  readonly revision: number;
}

interface LandedPreviewLedger {
  get(key: string): { result: ToolResult; access: LandingAccess } | undefined;
  record(key: string, result: ToolResult, access: LandingAccess, analysis?: AnalysisBase): void;
  readonly analysisOverflow: symbol | undefined;
  needsAnalysisPreview(key: string, base: AnalysisBase, advanced: boolean, overflowAtStart: symbol | undefined): boolean;
}

function scriptLandingAccess(run: RunOnModel, callerId: string): LandingAccess {
  return { modelId: run.head.modelId, branch: run.branch ?? null, callerId, script: true, privateNotes: run.slice.includePrivateNotes === true };
}

// A fresh read and a cached receipt carry the same derived details. Recheck
// access after the asynchronous save, including the linked-model lookup.
async function canReadLanding(helpers: ScriptToolHost, extra: unknown, args: ModelArgs, access: ApplyAccess): Promise<boolean> {
  if (access.script && !(await helpers.authorize(extra, { action: "script.run", projectId: args.project_id })).ok) return false;
  return !access.privateNotes || (await helpers.includePrivateNotes?.(extra, args.project_id, access.modelId)) === true;
}

// Pending polls and landed-preview retries share the same read boundary.
async function canReplayLanding(helpers: ScriptToolHost, extra: unknown, args: ModelArgs, access?: ApplyAccess): Promise<boolean> {
  const allowed = await helpers.withModel(extra, args, async session => {
    if (!access) return true; // Still checking, before reading a model or creating an approval.
    if (session.model().modelId !== access.modelId || (session.branch?.()?.branchId ?? null) !== access.branch) return false;
    return canReadLanding(helpers, extra, args, access);
  });
  return allowed && (!helpers.canReadApplyResult || await helpers.canReadApplyResult(extra));
}

// A hit prevents a second write. Only return the saved details after checking current read access.
async function replayLanding(helpers: ScriptToolHost, extra: unknown, args: ModelArgs, callerId: string,
  saved: { result: ToolResult; access: LandingAccess }): Promise<ToolResult> {
  const { access } = saved;
  if (callerId !== access.callerId) return refusedReplay("ended");
  try {
    pinApplyAccess(access);
    const allowed = await canReplayLanding(helpers, extra, args, access);
    return allowed === true ? saved.result : refusedReplay("ended");
  } catch {
    return refusedReplay("ended");
  }
}

function isSavedToolResult(result: ToolResult): boolean {
  if (result.isError) return false;
  const first = result.content[0];
  if (!first || first.type !== "text") return false;
  try {
    const parsed = JSON.parse(first.text) as Record<string, unknown>;
    return parsed.status === "saved";
  } catch {
    return false;
  }
}

function createLandedPreviewLedger(): LandedPreviewLedger {
  const landed = new Map<string, { result: ToolResult; access: LandingAccess; analysis?: AnalysisBase }>();
  // Zero-step analyses have no edit targets to detect their own previous saves.
  // Keep their digests, then compact older bases by project, model and branch.
  // An old analysis in one model must not prevent fresh rebases in another.
  const evictedAnalyses = new Map<string, AnalysisBase>();
  const forgottenThrough = new Map<string, number>();
  let fallbackThrough = -1;
  let overflow: symbol | undefined;
  return {
    get analysisOverflow() { return overflow; },
    needsAnalysisPreview(key, base, advanced, overflowAtStart) {
      if (evictedAnalyses.has(key)) return true;
      // A receipt may have been compacted while this caller checked the script.
      const through = Math.max(fallbackThrough, forgottenThrough.get(base.scope) ?? -1);
      return base.revision <= through && (advanced || overflow !== overflowAtStart);
    },
    get(key) {
      const hit = landed.get(key);
      if (!hit) return undefined;
      landed.delete(key);
      landed.set(key, hit);
      return hit;
    },
    record(key, result, access, analysis) {
      if (!isSavedToolResult(result)) return;
      landed.delete(key);
      landed.set(key, { result, access, analysis });
      if (landed.size <= MAX_LANDED_PREVIEWS) return;
      const oldest = landed.keys().next().value;
      if (oldest === undefined) return;
      const evicted = landed.get(oldest)?.analysis;
      landed.delete(oldest);
      if (!evicted) return;
      evictedAnalyses.set(oldest, evicted);
      if (evictedAnalyses.size <= MAX_LANDED_PREVIEWS) return;
      const [digest, base] = evictedAnalyses.entries().next().value!;
      evictedAnalyses.delete(digest);
      overflow = Symbol();
      forgottenThrough.set(base.scope, Math.max(base.revision, forgottenThrough.get(base.scope) ?? -1));
      if (forgottenThrough.size > MAX_LANDED_PREVIEWS) {
        // Bound even the number of distinct scopes. Keep a conservative floor
        // for discarded scopes rather than ever guessing a retry is safe.
        const [scope, through] = forgottenThrough.entries().next().value!;
        forgottenThrough.delete(scope);
        fallbackThrough = Math.max(fallbackThrough, through);
      }
    },
  };
}

function elementChangedAfter(el: BimElement | undefined, baseRevision: number): boolean {
  if (!el?.authoredRev) return false;
  for (const rev of Object.values(el.authoredRev)) {
    if (typeof rev === "number" && rev > baseRevision) return true;
  }
  return false;
}

/**
 * Elements in `targetIds` (touched or explicitly read by a preview) that changed
 * between `baseRevision` and `head.revision`, determined from the server's
 * `changed_between` list (when available) and each element's `authoredRev`.
 */
function conflictingElementsSinceBase(
  head: ModelState,
  baseRevision: number,
  targetIds: Iterable<string>,
  interveningChangedIds?: readonly string[],
): string[] {
  if (head.revision <= baseRevision) return [];
  const changedSet = interveningChangedIds ? new Set(interveningChangedIds) : null;
  const conflicts: string[] = [];
  const seen = new Set<string>();
  for (const id of targetIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    if ((changedSet && changedSet.has(id)) || elementChangedAfter(head.elements[id], baseRevision)) {
      conflicts.push(id);
    }
  }
  return conflicts;
}

export function registerBimScriptTools(server: McpServer, rawHelpers: ScriptToolHelpers, options: ScriptToolOptions = {}): void {
  const routed = withBranchRouting(rawHelpers);
  // Keep default proposal storage local to this host, never at module scope.
  const helpers = { ...routed, branches: routed.branches ?? sessionBranchActions() };
  const landedPreviews = createLandedPreviewLedger();
  const applies = helpers.applyResume?.ledger ?? createApplyLedger({
    ...(helpers.applyAnswerMs !== undefined ? { answerMs: helpers.applyAnswerMs } : {}),
    ...(helpers.applyEnded ? { ended: helpers.applyEnded } : {}),
  });
  // A read-only run that renders on the server shares the apply's answer: pending once the render starts, read back by the same call.
  const runs = createApplyLedger({
    tool: "bim_run_script",
    ...(helpers.applyAnswerMs !== undefined ? { answerMs: helpers.applyAnswerMs } : {}),
  });
  /** One call per retry scope (the conversation, or a host's reconnect scope for an apply), caller and exact arguments: answers in time (pending if need be) and never runs twice at once. */
  async function onceThrough(kind: "apply" | "run", args: { project_id: string; model_id?: string; branch?: string; branch_creation_id?: string }, extra: unknown, work: () => Promise<ToolResult>): Promise<ToolResult> {
    let callerId: string;
    let conversationId: string;
    try {
      callerId = (await helpers.library(extra)).callerId;
      conversationId = helpers.scope(extra, args.project_id).conversationId;
    } catch {
      // The call itself says why it cannot go on.
      return work();
    }
    // An unqualified model can follow the current checkout. Only share
    // concrete apply targets across sessions, never their active branch state.
    const resume = kind === "apply" ? helpers.applyResume : undefined;
    const identity = resume?.scopeId && (args.branch || (args.model_id !== undefined && parseBranchModelId(args.model_id)))
      ? { grant: resume.scopeId } : { conversationId };
    const key = createHash("sha256").update(canonicalJson({ kind, ...identity, callerId, args })).digest("hex");
    const modelId = args.model_id;
    return (kind === "apply" ? applies : runs).answer({
      key,
      callerId,
      extra,
      modelId,
      work,
      distinctCreation: Boolean(resume && args.branch_creation_id),
      stillAllowed: async access => modelId === undefined
        ? !helpers.canReadApplyResult || await helpers.canReadApplyResult(extra)
        : canReplayLanding(helpers, extra, validateBranchModelArgs({ ...args, model_id: modelId }), access),
    });
  }
  const applyOnce = (args: { project_id: string; model_id: string; branch?: string }, extra: unknown, work: () => Promise<ToolResult>) => onceThrough("apply", args, extra, work);
  const pendingWritebacks = new Map<string, Promise<void>>();
  const target = { project_id: (options.schemas ?? PROJECT_SCHEMAS).scripts.project_id, model_id: MODEL_ID };
  const programmable = programmableDiscovery();
  server.registerTool(
    "bim_script_reference",
    {
      title: "Script kit reference",
      annotations: READ_ONLY_TOOL,
      description:
        (programmable
          ? "Start with no arguments for the discovery guide. To batch lookups, set discover to a synchronous JavaScript arrow function such as kit => kit.list('routes.').names.slice(0,5).map(n => [n,kit.signature(n)]). " +
            "kit.list(prefix,offset=0) returns {names,next}. Use kit.search(words), kit.topic(name) or kit.example(name). For TypeScript declarations, kit.lines(term) returns string[] and kit.declarations(term) returns text. kit has only these methods. Use grep alone to find literal text in declarations with 0 to 5 context lines on each side (default 0). " +
            "Without discover, pass "
          : "Start with no arguments for the kit index. Use ") +
        "search for keywords, topic for a name, example for runnable source or command for edit fields. " +
        "Use stage for recipes or namespace for functions. Narrow either with search. For a recent script, pass script_id. For saved scripts, use library with list or read with key. The server rejects script_id and library together.",
      inputSchema: {
        ...(programmable ? { discover: z.string().trim().min(1).max(3000).optional() } : {}),
        example: z.string().min(1).max(80).optional(),
        examples: z.literal("list").optional().describe("Page example names."),
        namespace: z.string().min(1).max(60).optional(),
        offset: z.number().int().min(0).optional().describe("Repeat the query with offset set to next_offset."),
        search: z.string().min(1).max(200).optional(),
        stage: z.enum(RECIPE_STAGES).optional(),
        target_add_ons: z.array(z.string()).optional().describe("Include reads from these add-ons."),
        topic: z.string().min(1).max(REFERENCE_TOPIC_LIMIT).optional(),
        command: z.string().min(1).max(80).optional(),
        library: z.enum(["list", "read"]).optional(),
        key: z.string().max(120).optional(),
        version: z.string().max(40).optional(),
        script_id: z.string().min(1).max(120).optional(),
        lines: z.object({ start: z.number().int().min(1), end: z.number().int().min(1).optional() }, { error: "Use lines with start and optional end for a script, or grep for text." }).optional(),
        grep: z.string().min(1).max(200).optional(),
        context: z.number().int().min(0).max(5).optional(),
      },
    },
    async (args, extra) => {
      try {
        if (programmable && args.discover !== undefined) {
          const extras = Object.keys(args).filter(key => key !== "discover" && key !== "offset" && key !== "target_add_ons");
          if (extras.length) return failure(`Remove ${extras.join(", ")}. Pass discover with optional offset and target_add_ons.`);
          const scope = args.target_add_ons && targetAddOnSet(args.target_add_ons);
          if (scope && "refused" in scope) return failure(scope.refused);
          const runner = helpers.runner(extra);
          const ready = await runner.availability();
          if (!ready.ok) return failure(ready.reason);
          if (!runner.discover) return failure("This script runner does not support discovery.");
          const addOns = [...installedFirstPartyPacks(), ...(scope?.set.packs ?? [])].map(({ manifest: { id, version } }) => ({ id, version }));
          const result = await runner.discover({ discover: args.discover, offset: args.offset ?? 0, addOns });
          if (!result.ok) {
            if (result.code === "cap_time") return failure(`Discovery ${result.message}. Narrow the search before processing results.`);
            if (result.code === "cap_memory") return failure(`Discovery hit the memory limit (${result.message}). Process fewer results at once.`);
            return failure(result.message);
          }
          if (typeof result.output !== "string" || result.output.length > DISCOVERY_LIMIT) return failure("Invalid discovery response.");
          return { content: [{ type: "text" as const, text: result.output }] };
        }
        if (args.examples) {
          if (Object.keys(args).some(key => key !== "examples" && key !== "offset" && key !== "target_add_ons")) {
            return failure('Pass examples: "list" with optional offset and target_add_ons only.');
          }
          const scope = args.target_add_ons && targetAddOnSet(args.target_add_ons);
          if (scope && "refused" in scope) return failure(scope.refused);
          return examplePageAnswer(args.offset);
        }
        const addOnPage = args.target_add_ons !== undefined && Object.keys(args).every(key => key === "target_add_ons" || key === "offset");
        if (args.offset !== undefined && !addOnPage && (!args.namespace || args.stage || args.example || args.command || args.topic || args.script_id || args.library)) {
          return failure(programmable ? "Repeat the discover, namespace, examples or add-on query with next_offset." : "Use offset only with a namespace, examples list or an add-on page. Repeat the same search and target_add_ons.");
        }
          if (args.stage) {
            if (args.example || args.namespace || args.command || args.topic || args.library || args.key || args.version || args.script_id || args.lines || args.grep || args.context !== undefined) {
              return failure("Use a stage with optional search and target_add_ons, without other reference selectors.");
            }
            const packs = args.target_add_ons;
            if (packs && (packs.length > RECIPE_PACKS.length || new Set(packs).size !== packs.length ||
              packs.some((pack) => !RECIPE_PACKS.some((known) => known === pack)))) {
              return failure("List each known target add-on at most once: " + RECIPE_PACKS.join(", ") + ".");
            }
            return json(stageAnswer(args.stage, args.search, args.target_add_ons, await machineWords(helpers, extra)));
          }
        if (args.script_id && args.library) {
          return failure("Pass either script_id or library, not both.");
        }
        if (args.target_add_ons && (args.script_id || args.library)) {
          return failure("target_add_ons lists add-on reads in the index and lookups; saved scripts don't take it.");
        }
        if (args.lines && args.lines.end !== undefined && args.lines.end < args.lines.start) {
          return failure("lines.end must be greater than or equal to lines.start.");
        }
        if (args.script_id) {
          return await keptScriptInspectAnswer(helpers, extra, args.script_id, { lines: args.lines, grep: args.grep, context: args.context });
        }
        const detail = args.example || args.command || args.topic || args.namespace || args.search;
        if (!detail && args.library) {
          return await libraryAnswer(helpers, extra, args.library, args.key, args.version, { lines: args.lines, grep: args.grep, context: args.context });
        }
        const grep = programmable && !detail && !args.lines ? args.grep : undefined;
        if (grep && !grep.trim()) return failure("Supply a nonempty declaration keyword for grep.");
        if (!detail && !grep && (args.lines !== undefined || args.grep !== undefined || args.context !== undefined)) {
          return failure(inspectNeedsScript(args.grep));
        }
        // The index already carries ready:false. Keep the runner's reason verbatim
        // and reserve the longer recovery instructions for actual run attempts.
        const machine = detail || grep ? null : await helpers.runner(extra).availability();
        const ignored = detail && (args.lines !== undefined || args.grep !== undefined || args.context !== undefined) ? inspectIgnoredNote(args, programmable) : undefined;
        const answer = () => {
          if (grep) return { content: [{ type: "text" as const, text: grepDeclarations(grep, args.context) }] };
          const lookup = referenceDetail(args, programmable, ignored);
          if (lookup) return lookup;
          const script_machine = machine && !machine.ok ? { ready: false, message: machine.reason } : { ready: true };
          if (programmable) {
            const reads = scriptAddOnReads();
            return indexAnswer({ script_machine, ...discoveryGuide, ...(reads.length ? { addon_reads: reads } : optInHint()) }, args.offset);
          }
          const catalog = kitNamespaceCatalog(1);
          const recipes = allKitRecipes();
          return indexAnswer(fitReferenceIndex({
            script_machine,
            ...referenceIndex(helpers.previews !== undefined, catalog.map(formatKitNamespaceLine), recipes),
          }, (index) => {
            const hints = {
              ...index,
              // Before dropping namespace hints, use an actual function when
              // its name costs less than the representative search topic.
              kit: catalog.map((entry, i) => {
                const line = index.kit[i]!;
                if (!entry.namespace || !entry.names.length) return line;
                const name = entry.names.reduce((a, b) => a.length <= b.length ? a : b);
                const sample = formatKitNamespaceLine({ ...entry, topics: [name] });
                return JSON.stringify(sample).length < JSON.stringify(line).length ? sample : line;
              }),
              module: "@permitzip/bim-script: defineScript",
              ...(index.send_once ? { send_once: `script_id; topic:"${SENDING_SCRIPTS.name}"` } : {}),
            };
            const keys = catalog.map(({ namespace, count }) => namespace ? `${namespace} (${count})` : "");
            const resolve = (topic: string) => kitTopic(topic.toLowerCase())?.name;
            const compact = compactReferenceHints(hints, keys, resolve, REFERENCE_INDEX_LIMIT, recipes);
            if (compact.kit.every((line, i) => line !== keys[i]) && JSON.stringify(compact).length < REFERENCE_INDEX_LIMIT) return compact;
            // Keep every lookup, namespace count and the runner's reason.
            // Compact again from the original hints so freed space can go
            // back to whole namespace examples and recipe titles.
            return compactReferenceHints({
              ...hints,
              rules: indexRules(true),
            }, keys, resolve, REFERENCE_INDEX_LIMIT, recipes);
          }), args.offset);
        };
        if (!args.target_add_ons) return answer();
        const scope = targetAddOnSet(args.target_add_ons);
        return "refused" in scope ? failure(scope.refused) : withPackSet(scope.set, answer);
      } catch (err) {
        console.error("[mcp:bim_script_reference] failed", err);
        return failure(`The script reference couldn't be read: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  server.registerTool(
    "bim_check_output",
    {
      title: "Check a script",
      annotations: READ_ONLY_TOOL,
      description:
        "Before preview, check source without running it or saving changes. Get syntax and lint findings by line and warnings for unknown kit calls or commands. " +
        "With project_id and model_id, see what reads would send, with strict-provenance notes, or get kernel checks on output. Without a model, output is only parsed. If status is has_issues, fix the findings. Reuse the returned script_id.",
      inputSchema: { project_id: target.project_id.optional(), model_id: target.model_id.optional(), ...BRANCH_ARG, ...area, script: scriptArg.optional(), selection: selectionArg, output: z.record(z.string(), z.unknown()).optional() },
    },
    async (args, extra) => {
      try {
        const body: Record<string, unknown> = {};
        let ok = true;
        let checkedReads: ScriptReads | null = null;
        let checkedSource = "";
        let scriptId: string | undefined;
        let excerptNext: string | undefined;
        let kernelNext: string | undefined;
        if (args.script && !("key" in args.script)) {
          const store = helpers.previews?.(extra) ?? null;
          const now = nowMs(helpers);
          const ownerId = store ? (await helpers.library(extra)).callerId : "";
          const text = await scriptText(store, ownerId, args.script, now);
          if (!text.ok) {
            return json({
              status: "has_issues",
              message: text.message,
              ...(text.excerpt ? { excerpt: text.excerpt } : {}),
              ...idPart(text.scriptId, true),
              ...(text.excerpt && text.scriptId ? { fix_hint: inspectHint(text.scriptId) } : {}),
            });
          }
          // What the run refuses before its code matters, in the run's own words (scriptPreflight): the declared parameters here, and a strict-provenance model's Storybook note once the model is read below.
          const preflight = scriptPreflight(text.source);
          const findings: { line: number; rule: string; message: string; next?: string }[] = [...(await syntaxFindings(text.source)), ...lintScript(text.source), ...preflight.findings].sort((a, b) => a.line - b.line);
          if (!text.reads) findings.push({ line: 0, rule: "shape", message: text.readsProblem ?? "Give the script's reads." });
          const listed = capped(findings, MAX_FINDINGS);
          body.findings = listed.shown.map((f) => ({ line: f.line, rule: f.rule, message: f.message, ...(f.next ? { next: f.next } : {}) }));
          if (listed.more > 0) body.more_findings = listed.more;
          const firstLineFinding = findings.find((f) => f.line > 0);
          const excerptLine = firstLineFinding?.line ?? findings.map((f) => extractErrorLineNumber(f.message)).find((n): n is number => n !== null) ?? null;
          const excerpt = excerptLine !== null ? buildLineExcerpt(text.source, excerptLine) : null;
          if (excerpt) body.excerpt = excerpt;
          ok = findings.length === 0;
          checkedReads = text.reads;
          checkedSource = text.source;
          const warnings: { line: number; rule: string; message: string; code?: string; next?: string }[] = [
            ...(text.reads ? readsWarnings(text.source, text.reads) : []),
            ...kitUseWarnings(text.source),
            ...nativeFirstSourceWarnings(text.source),
            ...sheetValueWarnings(text.source),
            ...preflight.warnings,
          ];
          const declared = declaredReadsOf(text.source);
          if (text.reads && declared && canonicalJson(declared) !== canonicalJson(text.reads)) {
            warnings.push({ line: text.source.split("\n").findIndex((l) => /\breads\s*:/.test(l)) + 1, rule: "reads", message: `The script declares reads ${canonicalJson(declared)} but this call sends ${canonicalJson(text.reads)}. A run is refused unless they match: send the reads the script declares.`, next: declaredReadsNext(canonicalJson(declared)) });
          }
          if (warnings.length > 0) body.warnings = warnings.map((w) => ({ line: w.line, rule: w.rule, ...(w.code ? { code: w.code } : {}), message: w.message, ...(w.next ? { next: w.next } : {}) }));
          const kept = text.reads ? (!text.changed && text.base ? text.base : await keepQuietly(store, ownerId, text.source, text.reads, now)) : null;
          scriptId = kept?.id;
          if (excerpt && scriptId) body.fix_hint = inspectHint(scriptId);
          if (excerpt && scriptId && excerptLine !== null) excerptNext = scriptLinesNext(scriptId, excerptLine);
        }
        const mergeOutputWarnings = (outputWarnings: readonly { line: number; rule: string; code: string; message: string }[]) => {
          if (outputWarnings.length === 0) return;
          const existing = Array.isArray(body.warnings) ? (body.warnings as { line: number; rule: string; code?: string; message: string }[]) : [];
          const seen = new Set(existing.map((w) => (w.code ? `${w.rule}:${w.code}` : `${w.rule}:${w.line}:${w.message}`)));
          const merged = [...existing];
          for (const w of outputWarnings) {
            const key = `${w.rule}:${w.code}`;
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push({ line: w.line, rule: w.rule, code: w.code, message: w.message });
          }
          body.warnings = merged;
        };
        if ((args.script || args.output) && args.model_id && args.project_id) {
          const modelArgs = validateBranchModelArgs({
            project_id: args.project_id,
            model_id: args.model_id,
            ...(args.branch !== undefined ? { branch: args.branch } : {}),
            level: args.level,
            zone: args.zone,
          });
          await helpers.withModel(extra, modelArgs, async (session) => {
            const policy = session.upgradePolicy();
            const features = sliceFeatures(policy);
            const head = session.model();
            if (checkedSource && head.settings.strictProvenance === true) {
              // The run stops an edit with no Storybook note on this model; say it now, in the run's words.
              const strict = scriptPreflight(checkedSource, { strictProvenance: true });
              const noteFindings = strict.findings.filter((f) => f.rule === "provenance");
              const noteWarnings = strict.warnings.filter((w) => w.rule === "provenance");
              if (noteFindings.length > 0) {
                const listed = Array.isArray(body.findings) ? (body.findings as { line: number; rule: string; message: string }[]) : [];
                body.findings = capped([...listed, ...noteFindings].sort((a, b) => a.line - b.line), MAX_FINDINGS).shown;
                if (!body.excerpt) {
                  const excerpt = buildLineExcerpt(checkedSource, noteFindings[0]!.line);
                  if (excerpt) {
                    body.excerpt = excerpt;
                    if (scriptId) body.fix_hint = inspectHint(scriptId);
                  }
                }
                ok = false;
              }
              if (noteWarnings.length > 0) {
                const listed = Array.isArray(body.warnings) ? (body.warnings as { line: number; rule: string; message: string }[]) : [];
                body.warnings = [...listed, ...noteWarnings];
              }
            }
            let slice: ModelSlice | undefined;
            if (checkedReads) {
              const reads = checkedReads;
              slice = await scriptReadSlice(head, (model, arrivalLevelReaders) =>
                sliceModel(model, reads, args.selection ?? [], features, {}, { arrivalLevelReaders }),
                scopedSurfaceReader(helpers, extra, modelArgs, head), { source: checkedSource, reads });
              body.reads = sliceSummary(slice);
            }
            if (args.output) {
              const output = withModelStatePacks(head, () => parseScriptOutput(args.output));
              if (output.kind === "part_types") await drawingEngine(helpers);
              let coverage: FloorFinishReview | undefined;
              const check = withModelStatePacks(head, () => checkScriptOutput(head, output, {
                features, ...(slice ? { slice } : {}),
                onAfterEdits: (after, ids) => { coverage = reviewFloorFinishChange(head, after, new Set(ids), output.kind === "edits" ? originOf(output.batches) : "edit"); },
              }));
              const outWarnings = check.kind === "edits" && check.warnings ? check.warnings : [];
              body.output = {
                status: check.ok && !coverage?.problem ? "ok" : "has_issues",
                ...(coverage ? { floor_finish_coverage: coverage.result, message: coverage.problem ?? coverage.approval } : {}),
                revision: head.revision,
                checks: checkLines(check),
                ...(outWarnings.length > 0 ? { warnings: capped(outWarnings, MAX_FINDINGS).shown } : {}),
              };
              mergeOutputWarnings(outWarnings);
              const refused = refusedBatch(check);
              if (refused) {
                Object.assign(body, { kernel_code: refused.kernel_code, ...cappedElementIds(refused.element_ids) });
                kernelNext = refused.next ?? kernelRefusalNext(refused.kernel_code, refused.element_ids);
              }
              ok = ok && check.ok && !coverage?.problem;
            }
          });
        } else if (args.output) {
          const output = parseScriptOutput(args.output);
          const outWarnings = nativeFirstOutputWarnings(output);
          body.output = {
            status: "parsed",
            kind: output.kind,
            message: "Give project_id and model_id to check it against the model.",
            ...(outWarnings.length > 0 ? { warnings: capped(outWarnings, MAX_FINDINGS).shown } : {}),
          };
          mergeOutputWarnings(outWarnings);
        }
        if (!args.script && !args.output) return failure("Give script (to lint it and see its reads) or output (to check a change set).");
        const next = !args.script ? issueNext(body, kernelNext) : ok ? { next: `Run it with bim_run_script${scriptId ? ` and script: { id: "${scriptId}" }` : ""} (a preview; nothing is saved).` } : issueNext(body, kernelNext ?? excerptNext);
        if (Array.isArray(body.warnings)) Object.assign(body, warningFields(body.warnings));
        return json({ status: ok ? "ok" : "has_issues", ...body, ...idPart(scriptId, !ok), ...next });
      } catch (err) {
        if (err instanceof ScriptOutputError) return json({ status: "has_issues", message: err.message });
        console.error("[mcp:bim_check_output] failed", err);
        return failure(`The script couldn't be checked: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );

  const clashesObjectSchema = z
    .object({
      enabled: z.boolean().optional(),
      scope: z.enum(CLASH_SCOPES).optional(),
      ruleset: z.enum(["default", "coordination", "documents", "issue"]).optional(),
      types: z.array(z.enum(CLASH_TYPES)).max(CLASH_TYPES.length).optional(),
      min_severity: z.enum(CLASH_SEVERITIES).optional(),
      detail: z.enum(CLASH_DETAIL_LEVELS).optional(),
      level: z.string().min(1).max(80).optional(),
      include_linked: z.boolean().optional(),
      tolerance_in: z.number().min(0).max(12).optional(),
      soft_clearance_in: z.number().min(0).max(24).optional(),
      structure_clearance_in: z.number().min(0).max(24).optional(),
      max_findings: z.number().int().min(1).max(100).optional(),
      skip_rules: z.array(z.string().min(1).max(60)).max(40).optional(),
      only_rules: z.array(z.string().min(1).max(60)).min(1).max(40).optional(),
    })
    .strict();

  const clashesArg = z
    .union([z.boolean(), z.record(z.string(), z.unknown())])
    .optional()
    .describe("For a report, pass true or set options such as scope (touched|level|all), types (hard, self, soft, clearance), min_severity (error|warning|info; \"hard\" is a type, not a severity), detail, level, include_linked, tolerance_in and max_findings.");

  server.registerTool(
    "bim_run_script",
    {
      title: "Run a script (preview)",
      annotations: READ_ONLY_TOOL,
      description:
        `Preview a script ${options.runsWhere ?? SEALED_MACHINE_WORDS} without saving edits. ` +
        "Review changes, requested clashes and planned exports. Keep script_id and apply_with for later calls. Read-only scripts can export the saved revision. If a limit stops the run, change the script or values before retrying.",
      inputSchema: { project_id: target.project_id, model_id: target.model_id.optional(), ...BRANCH_ARG, ...area, script: scriptArg, values: valuesArg, selection: selectionArg, selection_context: selectionContextArg, clashes: clashesArg },
    },
    async (args, extra) => onceThrough("run", args, extra, async () => {
      try {
        const blocked = await machineWords(helpers, extra);
        if (blocked) return json({ status: "refused", message: blocked, nothing_changed: true });
        const lib = await helpers.library(extra);
        const resolved = await resolveScript(helpers, extra, lib, args.script);
        if (!resolved.ok) return unresolved(resolved);
        const store = helpers.previews?.(extra) ?? null;
        const kept = resolved.script.kept;
        const sid = kept?.id;
        const values = valuesOf(args.values);
        const parsedPin = parseSelectionContext(args.selection_context);
        if (!parsedPin.ok) return json({ status: "refused", message: parsedPin.message, nothing_changed: true });
        const pin = parsedPin.context;
        const normTarget = args.model_id && !pin ? validateBranchModelArgs({ model_id: args.model_id, ...(args.branch !== undefined ? { branch: args.branch } : {}) }) : null;
        const effectiveModelId = normTarget ? normTarget.model_id : args.model_id;
        const effectiveBranch = normTarget ? normTarget.branch : args.branch;
        let parsedClashes: RunClashesInput | undefined;
        if (typeof args.clashes === "boolean") {
          parsedClashes = args.clashes;
        } else if (args.clashes !== undefined) {
          // A value the check doesn't take is refused with the values it does take and the nearest one meant
          // ("hard" is a clash type, not a severity), the same words checks.clashes gives inside a script.
          const raw = args.clashes;
          const words = clashOptionsIssue({ scope: raw.scope, minSeverity: raw.min_severity, types: raw.types, detail: raw.detail }, "tool");
          if (words) return json({ status: "refused", message: `Invalid clashes option: ${words}`, ...(sid ? { script_id: sid } : {}), nothing_changed: true });
          const parsed = clashesObjectSchema.safeParse(args.clashes);
          if (!parsed.success) {
            return json({ status: "refused", message: `Invalid clashes config: ${parsed.error.issues.map((i) => `${i.path.join(".") || "clashes"}: ${i.message}`).join("; ")}`, nothing_changed: true });
          }
          parsedClashes = parsed.data;
        }
        const runSeed = pinnedOutputHash(resolved.script.seed, pin);
        const conv = helpers.scope(extra, args.project_id).conversationId;
        const stopped = STOPPED.get(conv) ?? new Map<string, Extract<ScriptRunResult, { ok: false }>>();
        let repeated = false;
        const run = await runScriptFor(helpers, extra, { ...args, model_id: effectiveModelId, ...(effectiveBranch !== undefined ? { branch: effectiveBranch } : {}), selection_context: pin }, resolved.script, values, (slice) => {
          const before = stopped.get(stoppedKey(runSeed, values, slice.revision));
          repeated = before !== undefined;
          return before ?? null;
        });
        // The apply names the line the preview ran on: the connection's branch after branches.checkout,
        // even with no branch argument. Approvals and stale checks then compare
        // against that branch's head, never Main's (a Main edit can't grey out a branch approval).
        const landedModelId = landedModelIdOf(effectiveModelId, pin, run.head.modelId);
        // Main is also a concrete target. A bare id could follow a later checkout.
        const landedBranch = landedModelId !== effectiveModelId ? undefined
          : !pin && run.branchesAvailable && effectiveModelId && !parseBranchModelId(effectiveModelId) ? "main" : effectiveBranch;
        const clashOptions = resolveRunClashOptions(parsedClashes, args.level);
        const got = await checked(helpers, run, clashOptions, { extra, projectId: args.project_id });
        const allowPriv = run.slice.includePrivateNotes === true;
        if ("stopped" in got) {
          if (got.stopped.code.startsWith("cap_") && !repeated) {
            stopped.set(stoppedKey(runSeed, values, run.slice.revision), got.stopped);
            STOPPED.set(conv, stopped);
          }
          return json(stoppedBody(got.stopped, repeated, sid, run.head, allowPriv, resolved.script.source));
        }
        if ("refused" in got) {
          const errLine = extractErrorLineNumber(got.refused);
          const excerpt = errLine !== null ? buildLineExcerpt(resolved.script.source, errLine) : null;
          return json({
            status: "has_issues",
            message: clip(got.refused),
            ...(excerpt ? { excerpt } : {}),
            kernel_code: got.kernel_code,
            ...cappedElementIds(got.element_ids),
            ...blockingDecisionFields(got.refused, run.head, allowPriv),
            ...idPart(sid, true),
            ...(sid && excerpt ? { fix_hint: inspectHint(sid) } : {}),
            ...nextField(got.next ?? kernelRefusalNext(got.kernel_code, got.element_ids), sid && excerpt && errLine !== null ? scriptLinesNext(sid, errLine) : undefined),
            nothing_changed: true,
          });
        }
        if (pin && got.output.kind !== "edits") return json({ status: "refused", message: "An attached model selection is for model scripts, not a part-library save. Nothing changed.", nothing_changed: true });
        const manifest = run.result.ok ? run.result.manifest : undefined;
        if (!resolved.script.saved && manifest && canonicalJson(manifest.reads) !== canonicalJson(resolved.script.reads)) {
          // The same text kept with the reads it declares, so the next run names an id instead of sending the script again.
          const declared = await keepQuietly(store, lib.callerId, resolved.script.source, manifest.reads, nowMs(helpers));
          const how = declared ? `Run it again with script: { id: "${declared.id}" }: the same script, kept with the reads it declares.` : "Run it with the reads it declares.";
          return json({ status: "has_issues", message: `The script declares reads ${canonicalJson(manifest.reads)} but was run with ${canonicalJson(resolved.script.reads)}. ${how}`, ...(declared ? { script_id: declared.id } : {}), next: declared ? `script: { id: "${declared.id}" }` : declaredReadsNext(canonicalJson(manifest.reads)), nothing_changed: true });
        }
        const report = got.output.report ? { report: got.output.report } : {};
        const renderRequests = got.output.kind === "branch_action" ? [] : (got.output.renders ?? []);
        const action = got.output.kind === "edits" && got.output.reviewActions === true;
        const exportRequests = action || got.output.kind === "branch_action" ? [] : (got.output.exports ?? []);
        const analysisRequests = action || got.output.kind === "branch_action" ? [] : (got.output.analyses ?? []);
        const readOnly = got.output.kind === "edits" && got.output.steps === 0;
        const branchMeta = run.branchesAvailable
          ? {
              branch: run.branchRef
                ? { id: run.branchRef.branchId, name: run.branchRef.name, base_revision: run.branchRef.baseRevision }
                : null,
            }
          : {};
        const exportTarget = exportRequests.length && args.model_id ? exportSourceArgs(args, run.head.modelId) : undefined;
        const exportIssue = exportRequests.length ? (helpers.exportDestinationIssue?.(exportTarget ?? args) ?? await exportScopeIssue(run.head, exportRequests)) : undefined;
        const plannedExports = !readOnly && exportRequests.length > 0 && got.output.kind !== "branch_action"
          ? scriptExportManifest(exportTarget ?? args, got.output.kind, run.slice.revision, exportRequests) : undefined;
        // What this server does on apply (the gate the apply asks), beside `approval`, the result's risk tier.
        const approvalAsked = { approval_asks: approvalAsks(helpers.approvals, { exportsFiles: Boolean(plannedExports), changesCoverage: Boolean(got.change.floorFinish?.approval) }) };
        const plannedAnalyses = !readOnly && analysisRequests.length > 0
          ? {
              dry_run: true,
              requests: analysisRequests.map((req) => ({
                engine: req.engine,
                ...(req.label ? { label: req.label } : {}),
                writeback: req.writeback === true,
                ...(req.options ? { options: req.options } : {}),
              })),
            }
          : undefined;
        const pinnedSheet = run.verifyLinks && resolved.script.reads.linkedRevisions
          ? { modelId: run.head.modelId, revisions: resolved.script.reads.linkedRevisions, verify: run.verifyLinks } : undefined;
        let renderedImages: readonly ScriptRenderedImage[] = [];
        let renderNote: string | undefined;
        let exportedFiles: readonly ScriptExportedFile[] = [];
        let exportNote: string | undefined;
        let analysisResults: readonly ScriptAnalysisResult[] = [];
        let writebackPreviewCount = 0;
        let hasPreviewWriteback = false;
        let analysisNote: string | undefined;
        if (plannedAnalyses && !helpers.runAnalyses) {
          analysisNote = "This host does not configure external simulation workers; queued analyses will be skipped after apply.";
        }
        let cachedPreviewModel: ModelState | undefined;
        const previewModel = (): ModelState => {
          if (cachedPreviewModel) return cachedPreviewModel;
          // Replay from `run.head` (the exact validated snapshot) under `run.slice.features`
          // so transient rendered previews match the reports/checks.
          const featureSet = new Set(run.slice.features);
          cachedPreviewModel = withModelStatePacks(run.head, () => withUpgradePolicy((f) => featureSet.has(f), () => {
            let m = run.head;
            const at = new Date().toISOString();
            if (got.output.kind === "edits" && got.output.steps > 0) {
              for (const batch of got.output.batches) {
                const res = executeCommand(m, batch, { actorId: "script-preview", at });
                if (!res.ok) {
                  throw new Error(`Preview replay refused: ${res.error.message}`);
                }
                m = res.model;
              }
            } else if (got.output.kind === "part_types" && got.output.types.length > 0) {
              const res = executeCommand(
                m,
                { type: "save_part_types", label: "Preview part types for export", types: [...got.output.types] },
                { actorId: "script-preview", at },
              );
              if (res.ok) m = res.model;
            }
            return m;
          }));
          return cachedPreviewModel;
        };
        if (renderRequests.length > 0 && args.model_id) {
          if (helpers.renderImages) {
            try {
              // Modeled parts in 3D views and on sheets draw from their solids, as the exports below do.
              await drawingEngine(helpers);
              const rendered = previewModel();
              // A saved 3D view draws the linked models (the architect's IFC) as context: load them once for these renders.
              let linkedSources: readonly LinkedSurfaceSource[] | undefined;
              if (renderNeedsLinked3d(rendered, renderRequests)) {
                if (run.hostLinkedSources !== undefined) {
                  linkedSources = run.hostLinkedSources;
                } else if (!helpers.linkedSurfaces) {
                  renderNote = "This host provides no linked geometry. The 3D render shows the model only.";
                } else {
                  try {
                    const fetched = await helpers.linkedSurfaces(extra, args.project_id, run.head.modelId);
                    linkedSources = fetched.sources;
                    renderNote = fetched.note ?? undefined;
                  } catch (err) {
                    renderNote = `Linked models could not be loaded for the 3D render (${err instanceof Error ? err.message : String(err)}); it shows the model only.`;
                  }
                }
              }
              renderedImages = await helpers.renderImages(extra, { project_id: args.project_id, model_id: args.model_id }, rendered, renderRequests, {
                ...(linkedSources?.length ? { linkedSources } : {}),
                ...(pinnedSheet ? { pinnedSheet } : {}),
                signal: extra.signal,
                onNote: (words) => { renderNote = [renderNote, words].filter(Boolean).join(" "); },
              });
            } catch (err) {
              renderNote = `Sheet/view image rendering failed: ${err instanceof Error ? err.message : String(err)}`;
            }
          } else {
            renderNote = "This host has no image renderer configured for ctx.render requests.";
          }
        }
        if (readOnly && exportRequests.length > 0) {
          try {
            if (!args.model_id) throw new Error("Give model_id to export a saved model.");
            await drawingEngine(helpers);
            const target = { project_id: args.project_id, model_id: args.model_id };
            const model = await confirmedExportModel(helpers, extra, target, run.head);
            exportedFiles = await writeScriptExports(helpers, extra, target, model, exportRequests, false, {
              ...(pinnedSheet ? { pinnedSheet } : {}),
              // A presentation render lives beyond one call. Its presence
              // must not make an unapproved PDF in the batch uncancellable.
              ...(!exportRequests.some((r) => r.render) || exportRequests.some((r) => r.target === "pdf") ? { signal: extra.signal } : {}),
            });
          } catch (err) {
            exportNote = `File export failed: ${err instanceof Error ? err.message : String(err)}`;
          }
        }
        if (readOnly && analysisRequests.length > 0) {
          if (!helpers.runAnalyses) {
            analysisResults = skippedAnalysisResults(analysisRequests, NO_ANALYSIS_RUNNER_WORDS);
            analysisNote = NO_ANALYSIS_RUNNER_WORDS;
          } else if (!effectiveModelId) {
            analysisResults = analysisRequests.map((req) => ({
              engine: req.engine,
              ...(req.label ? { label: req.label } : {}),
              status: "failed",
              error: "Give model_id to run external analyses against a saved model.",
            }));
          } else {
            try {
              // bim_run_script is READ_ONLY_TOOL: always run external analyses in dryRun mode
              // and never mutate the saved model here. Writeback lands only via bim_apply_output.
              const rawResults = await helpers.runAnalyses({
                extra,
                projectId: args.project_id,
                modelId: effectiveModelId,
                model: run.head,
                requests: analysisRequests,
                dryRun: true,
              });
              analysisResults = rawResults.map((res, idx) => {
                const req = analysisRequests[idx];
                if (res.status === "completed" && req?.writeback === true) {
                  const countFromCommands = res.writebackCommands?.length ?? 0;
                  const countFromSummary =
                    typeof res.summary?.proposedWritebackCommandCount === "number" &&
                    Number.isFinite(res.summary.proposedWritebackCommandCount)
                      ? Math.max(0, Math.trunc(res.summary.proposedWritebackCommandCount))
                      : 0;
                  const previewCount = countFromCommands > 0 ? countFromCommands : countFromSummary;
                  if (previewCount > 0) {
                    writebackPreviewCount += previewCount;
                    hasPreviewWriteback = true;
                  }
                  const { writebackCommands: _stripped, ...rest } = res;
                  return {
                    ...rest,
                    summary: {
                      ...(rest.summary ?? {}),
                      writebackPreviewCount: previewCount,
                    },
                  };
                }
                if (res.writebackCommands && res.writebackCommands.length > 0) {
                  const { writebackCommands: _stripped, ...rest } = res;
                  return rest;
                }
                return res;
              });
            } catch (err) {
              const message = `External analysis execution failed: ${err instanceof Error ? err.message : String(err)}`;
              analysisNote = message;
              analysisResults = analysisRequests.map((req) => ({
                engine: req.engine,
                ...(req.label ? { label: req.label } : {}),
                status: "failed",
                error: message,
              }));
            }
          }
        }
        if (pinnedSheet && (renderRequests.length || exportRequests.length) && !await pinnedSheet.verify()) {
          throw new ScriptToolRefusal("IFC access or registration changed during sheet output. Read Main again.");
        }
        // Every preview, including report-only scripts and part generators, shares these source warnings.
        const sheetWarnings = sheetValueWarnings(resolved.script.source);
        const withImages = (payload: Record<string, unknown> & { warnings?: readonly { line: number }[] }): ToolResult => {
          const coverage = linkedSliceCoverage(run);
          const linkedNote = [
            run.linkedNote ?? got.linkedNote,
            coverage ? "The in-script linked model slice is partial. Linked queries and in-script clash checks may miss obstacles." : undefined,
          ].filter(Boolean).join(" ");
          const extraMeta: Record<string, unknown> = {
            ...(renderedImages.length > 0
              ? {
                  rendered_images: renderedImages.map((im, i) => ({
                    index: i + 1,
                    label: im.label,
                    kind: im.kind,
                    target_id: im.targetId,
                    target_name: im.targetName,
                    revision: im.revision,
                    width_px: im.widthPx,
                    height_px: im.heightPx,
                    dpi: im.dpi,
                    region_mm: im.regionMm,
                  })),
                }
              : {}),
            ...(renderNote ? { render_note: renderNote } : {}),
            ...(linkedNote ? { linked_note: linkedNote } : {}),
            ...(coverage ? { linked_slice_coverage: coverage } : {}),
            ...(run.linkedRevisions ? { linked_revisions: run.linkedRevisions } : {}),
            ...exportedFileFields(exportedFiles),
            ...(plannedExports ? {
              export_manifest: { ...plannedExports, status: payload.apply_with ? "pending_approval" : "not_ready" },
              export_note: "No file was created during preview.",
            } : {}),
            ...(exportNote ? { export_note: exportNote } : {}),
            ...(analysisResults.length > 0 ? { analyses: analysisResults.map(formatAnalysisResult) } : {}),
            ...(plannedAnalyses ? {
              analyses: plannedAnalyses.requests.map((r) => ({
                engine: r.engine,
                ...(r.label ? { label: r.label } : {}),
                status: "queued",
                writeback: r.writeback,
              })),
              analysis_manifest: { ...plannedAnalyses, status: payload.apply_with ? "pending_approval" : "not_ready" },
            } : {}),
            ...(analysisNote ? { analysis_note: analysisNote } : {}),
          };
          const full = { ...payload, ...extraMeta, ...warningFields([...(payload.warnings ?? []), ...sheetWarnings]) };
          if (renderedImages.length === 0) return json(full);
          return {
            content: [
              { type: "text", text: stringifyToolJson(full) },
              ...renderedImages.map((im) => ({ type: "image" as const, data: im.png.toString("base64"), mimeType: "image/png" })),
            ],
          };
        };
        const changeCounts = got.change.summary;
        const noModelChanges = Boolean(pin) && changeCounts.creates + changeCounts.edits + changeCounts.deletes === 0;
        const selectionEvidence = pin ? {
          selection_evidence: { context: pin, changed_selected_ids: pin.element_ids.filter((id) => got.change.changedIds.includes(id)) },
          nothing_changed: true,
        } : {};
        const hasAnalysisWriteback = analysisRequests.some((r) => r.writeback === true);
        const effectiveSelection = pin?.element_ids ?? args.selection;
        // Library part types use their unmodified output hash for provenance.
        const boundHash = got.output.kind === "part_types" ? got.hash : scriptPreviewHash(got.hash, pin, run.head.modelId, run.linkedRevisions);
        // What the approved call carries back, so a changed registration is named instead of a bare hash mismatch.
        const linkedArgs = run.linkedRevisions ? { linked_revisions: run.linkedRevisions } : {};
        // A branch name or a thread bookmark can change between preview and approval,
        // even when both models have the same revision. Pin both the kept preview
        // and the generated call to the copy the export manifest names.
        const pinnedExport = plannedExports && !pin ? exportTarget : undefined;
        const previewModelId = pinnedExport?.model_id ?? landedModelId;
        const previewBranch = pinnedExport ? (run.branchesAvailable ? pinnedExport.branch : undefined) : landedBranch;
        const ran: KeptPreview = { projectId: args.project_id, modelId: previewModelId ?? null, ...(previewBranch !== undefined ? { branch: previewBranch } : {}), line: run.head.modelId, level: args.level ?? null, zone: args.zone ?? null, values, selection: effectiveSelection ?? null, ...(pin ? { selectionContext: pin } : {}), outputHash: boundHash, at: nowMs(helpers) };
        if (got.output.kind === "edits" && (got.output.steps === 0 || noModelChanges)) {
          if (got.output.steps === 0 && !noModelChanges && hasPreviewWriteback && effectiveModelId && !action && !pin) {
            const byId = await notePreviewQuietly(store, kept, ran);
            const script = byId && kept ? { script: { id: kept.id } } : { script: scriptEcho(resolved.script), values, ...(effectiveSelection ? { selection: effectiveSelection } : {}) };
            const completed = analysisResults.filter((r) => r.status === "completed").length;
            const approvalReasons = ["Running external analysis writeback requires approval of this exact output."];
            return withImages({
              status: "previewed",
              kind: "edits",
              label: got.output.label,
              ...branchMeta,
              steps: 0,
              changes: { creates: 0, edits: 0, deletes: 0 },
              ...(got.clashes ? { clashes: got.clashes } : {}),
              ...report,
              writebackPreviewCount,
              approval: "ask_every_time",
              approval_reasons: approvalReasons,
              ...approvalAsked,
              message: `Dry-run completed ${completed}/${analysisResults.length} external analysis request${analysisResults.length === 1 ? "" : "s"} with ${writebackPreviewCount} proposed writeback command${writebackPreviewCount === 1 ? "" : "s"}. Nothing in the model changed.`,
              apply_with: {
                tool: SCRIPT_APPLY_TOOL,
                args: {
                  project_id: args.project_id,
                  model_id: landedModelId,
                  ...(landedBranch ? { branch: landedBranch } : {}),
                  ...(args.level ? { level: args.level } : {}),
                  ...(args.zone ? { zone: args.zone } : {}),
                  base_revision: run.slice.revision,
                  ...script,
                  ...linkedArgs,
                  output_hash: boundHash,
                  label: got.output.label,
                  steps: 0,
                  changes: { creates: 0, edits: 0, deletes: 0 },
                  approval: "ask_every_time",
                },
              },
              next: `Show the person the dry-run analysis summary and ${writebackPreviewCount} proposed external analysis writeback command${writebackPreviewCount === 1 ? "" : "s"}. To write them back to the model, call bim_apply_output with apply_with.args unchanged; nothing changes until they approve.`,
              ...idPart(sid, false),
              nothing_changed: true,
              ms: run.result.ok ? run.result.ms : 0,
            });
          }
          const parts: string[] = [];
          if (exportedFiles.length > 0) {
            const names = exportedFiles.map((f) => f.fileName).join(", ");
            parts.push(`Exported ${exportedFiles.length} file${exportedFiles.length === 1 ? "" : "s"} (${names}).`);
          }
          if (renderedImages.length > 0) {
            parts.push(`Rendered ${renderedImages.length} image${renderedImages.length === 1 ? "" : "s"} (attached below).`);
          }
          if (analysisResults.length > 0) {
            const completed = analysisResults.filter((r) => r.status === "completed").length;
            parts.push(
              `Processed ${analysisResults.length} external analysis request${analysisResults.length === 1 ? "" : "s"} (${completed} completed)${hasAnalysisWriteback ? " in dry-run preview (nothing written back)" : ""}.`,
            );
          }
          const msg = action && got.output.exports?.length ? "The reviewed action has no model edits and excludes the requested file writes."
            :
            parts.length > 0
              ? `${parts.join(" ")} The script made no edits, so there is nothing to apply.`
              : "The script made no edits, so there is nothing to apply. Its reports are in report.";
          const receipt = action ? actionReceipt(reviewInput(args, resolved.script.seed, values, run.slice, run.branch),
            got.output, got.hash, { ...got.change.summary, changedIds: got.change.changedIds }, "unattempted") : undefined;
          return withImages({ status: "reported", kind: "edits", ...branchMeta, ...(got.clashes ? { clashes: got.clashes } : {}), ...report, ...selectionEvidence, ...(hasAnalysisWriteback ? { writebackPreviewCount } : {}), message: msg, ...idPart(sid, false), nothing_changed: true, ...(receipt ? { action_receipt: receipt } : {}), ms: run.result.ok ? run.result.ms : 0 });
        }
        const tier = got.change.tier;
        const approval = plannedExports || hasAnalysisWriteback ? "ask_every_time" : tier.tier;
        if (got.output.kind === "branch_action") {
          const liveProblem = !effectiveModelId
            ? "Branch actions require model_id."
            : validateBranchActionLive(got.output.branchAction, run, got.closeTarget, helpers);
          // #1339: a branch-to-branch merge previews on the model server: what lands, and what conflicts.
          let mergePreview: Extract<AgentBranchResult, { status: "merge_into" }> | null = null;
          let mergeProblem: string | null = null;
          if (got.check.ok && liveProblem === null && effectiveModelId && got.output.branchAction.action === "merge_into") {
            const act = got.output.branchAction;
            const previewed = await helpers.withModel(
              extra,
              { project_id: args.project_id, model_id: effectiveModelId, ...(effectiveBranch ? { branch: effectiveBranch } : {}) },
              async (session) => mergeIntoBranchSession({ ...act, session, preview: true }),
            );
            if (previewed.status === "merge_into") {
              mergePreview = previewed;
              if (previewed.result.status === "conflict" || previewed.result.status === "up_to_date") mergeProblem = previewed.message;
            } else mergeProblem = previewed.message;
          }
          // The proposal as the host's review store would save it. Nothing is submitted until the person approves.
          let proposalPlan: PlannedProposal | null = null;
          if (got.check.ok && liveProblem === null && effectiveModelId && got.output.branchAction.action === "propose_merge") {
            const planned = await planBranchProposal(helpers, extra, args.project_id, { project_id: args.project_id, model_id: effectiveModelId, ...(effectiveBranch ? { branch: effectiveBranch } : {}) });
            if (planned?.status === "planned") {
              if (planned.plan.branchId !== run.branchRef?.branchId || planned.plan.branchHead !== run.slice.revision) {
                mergeProblem = "The source branch changed while preparing the checks. Preview the proposal again.";
              } else proposalPlan = planned;
            } else if (planned) mergeProblem = planned.message;
          }
          const ok = got.check.ok && liveProblem === null && mergeProblem === null;
          const previewAct = got.output.branchAction;
          const previewRule = ok && eligibleBranchAction(previewAct)
            ? await branchRuleFor(helpers, extra, args.project_id, run.head.modelId, mergePreview?.result)
            : undefined;
          const ownerWarning = ok && !args.level && !args.zone && got.output.branchAction.action === "rebase_from_main"
            ? await rebaseMarkupWarning(helpers, extra, args.project_id, run)
            : undefined;
          const body = {
            status: ok ? "previewed" : "has_issues",
            kind: "branch_action" as const,
            label: got.output.label,
            branch_action: got.output.branchAction,
            ...(got.closeTarget?.ok ? { close_target: { id: got.closeTarget.branch.branchId, name: got.closeTarget.branch.name, model_id: got.closeTarget.branch.modelId } } : {}),
            ...(ownerWarning ? { markup_warning: ownerWarning } : {}),
            ...(mergePreview ? mergeIntoFields(mergePreview.result) : {}),
            ...(proposalPlan ? proposalPlanFields(proposalPlan) : {}),
            ...branchMeta,
            checks: checkLines(got.check, liveProblem),
            ...report,
            approval,
            ...branchRuleFields(previewRule),
            ...(approval === "ask_every_time" && tier.tier === "ask_every_time" ? { approval_reasons: tier.reasons } : {}),
            ...approvalAsked,
            ...(liveProblem ? { message: liveProblem } : mergeProblem ? { message: mergeProblem } : mergePreview ? { message: `${mergePreview.message} Base: ${mergePreview.result.base.kind === "fork" ? "the fork point" : "the last merge"} (source Rev ${mergePreview.result.sourceHead}, target Rev ${mergePreview.result.targetHead}).` } : proposalPlan ? { message: `Would propose merging ${proposalPlanWords(proposalPlan.plan)}. Nothing is submitted until the person approves it. Saving the proposal doesn't approve or apply the merge.` } : !got.check.ok && got.check.kind === "branch_action" ? { message: got.check.problems.join(" ") } : {}),
            ...idPart(sid, !ok),
            nothing_changed: true,
            ms: run.result.ok ? run.result.ms : 0,
          };
          if (!ok || !effectiveModelId) return withImages(body);
          const outputHash = mergePreview ? mergePreviewHash(boundHash, mergePreview.result) : boundHash;
          const byId = await notePreviewQuietly(store, kept, { ...ran, outputHash });
          const script = byId && kept ? { script: { id: kept.id } } : { script: scriptEcho(resolved.script), values };
          return withImages({
            ...body,
            apply_with: {
              tool: SCRIPT_APPLY_TOOL,
              args: {
                project_id: args.project_id,
                model_id: landedModelId,
                ...(landedBranch ? { branch: landedBranch } : {}),
                // Creating a branch leaves the source revision unchanged. A reconnect
                // must read this creation again, but a new preview is a new request.
                ...(helpers.applyResume && got.output.branchAction.action === "create" ? { branch_creation_id: randomUUID() } : {}),
                base_revision: run.slice.revision,
                ...script,
                ...linkedArgs,
                output_hash: outputHash,
                label: got.output.label,
                steps: 1,
                changes: mergePreview ? { creates: mergePreview.result.creates.length, edits: mergePreview.result.edits.length, deletes: mergePreview.result.deletes.length } : { creates: 0, edits: 0, deletes: 0 },
                approval,
              },
            },
            next: "Call bim_apply_output with apply_with.args unchanged to execute this branch action.",
          });
        }
        if (got.output.kind === "edits") {
          const one = got.output.batches.length === 1;
          const actionSupported = !action || (store !== null && run.slice.features.includes(PROTOCOL_FEATURES.scriptExactReview));
          const coverage = got.change.floorFinish;
          if (coverage?.plan) {
            const image = await renderCoveragePlan(coverage.plan, run.slice.revision).catch(() => undefined);
            if (image) renderedImages = [...renderedImages, image];
            else renderNote = [renderNote, "Coverage plan unavailable. See floor_finish_coverage for the measured area and gap outlines."].filter(Boolean).join(" ");
          }
          const status = got.check.ok && one && !exportIssue && actionSupported && !coverage?.problem ? "previewed" : "has_issues";
          const receipt = action ? actionReceipt(reviewInput(args, resolved.script.seed, values, run.slice, run.branch),
            got.output, got.hash, { ...got.change.summary, changedIds: got.change.changedIds }, status === "previewed" ? "staged" : "unattempted") : undefined;
          const previewWarnings = (() => {
            const raw = [
              ...(got.placement?.warnings ?? []),
              ...nativeFirstSourceWarnings(resolved.script.source),
              ...(got.check.kind === "edits" && got.check.warnings ? got.check.warnings : []),
            ];
            const seen = new Set<string>();
            return raw.filter((w) => {
              const key = `${w.rule}:${w.code}`;
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            });
          })();
          const previewRule = status === "previewed" && branchRuleEligible(got.change, { exports: plannedExports ? 1 : 0, analyses: hasAnalysisWriteback ? 1 : 0, receipt: Boolean(receipt) })
            ? await branchRuleFor(helpers, extra, args.project_id, run.head.modelId)
            : undefined;
          const body = {
            status,
            kind: "edits",
            label: got.output.label,
            ...branchMeta,
            steps: got.output.steps,
            changes: { creates: got.change.summary.creates, edits: got.change.summary.edits, deletes: got.change.summary.deletes },
            // What applying it really does, by family, from the staged steps and the checked model diff (never the label).
            ...(got.change.consequences ? { consequences: consequencePreview(got.change.consequences) } : {}),
            checks: checkLines(got.check),
            ...(coverage ? { floor_finish_coverage: coverage.result, nothing_changed: true,
              ...(coverage.problem || coverage.approval ? { message: coverage.problem ?? coverage.approval } : {}) } : {}),
            ...(got.change.resolvedStoreys ? { resolved_storeys: capped(got.change.resolvedStoreys, MAX_FINDINGS).shown } : {}),
            ...(previewWarnings.length > 0 ? { warnings: previewWarnings } : {}),
            ...(got.change.unreadRecords ? { unread_records_about_deleted: capped(got.change.unreadRecords, MAX_FINDINGS).shown } : {}),
            ...(got.clashes ? { clashes: got.clashes } : {}),
            ...(got.placement ? { duplicates: got.placement.duplicates } : {}),
            ...(got.selfClashes ? { self_clashes: got.selfClashes } : {}),
            ...(got.governance
              ? (() => {
                  // Impacted earlier decisions by count and id (#1117); a script reads them whole. The stale detail views stay whole.
                  const details = capped(got.governance.detailImpacts, MAX_FINDINGS);
                  return {
                    ...compactGovernance(got.governance),
                    detail_impacts: details.shown,
                    ...(details.more > 0 ? { more_detail_impacts: details.more } : {}),
                  };
                })()
              : {}),
            ...report,
            ...selectionEvidence,
            approval,
            ...branchRuleFields(previewRule),
            ...(approval === "ask_every_time" ? { approval_reasons: [
              ...(tier.tier === "ask_every_time" ? tier.reasons : []),
              ...(plannedExports ? ["Saving the requested files requires approval of this exact output."] : []),
              ...(hasAnalysisWriteback ? ["Running external analysis writeback requires approval of this exact output."] : []),
            ] } : {}),
            ...approvalAsked,
            ...(got.change.branchApprovalChange ? { approval_asks: approvalAsks(helpers.approvals, { exportsFiles: Boolean(plannedExports), changesBranchApprovals: true }) } : {}),
            ...(!one ? { message: `It makes ${got.output.steps} steps; one result lands as one undo step of at most ${MAX_EDIT_BATCH_STEPS}. ${SPLIT_WORDS}${previewRule ? " On this branch each part lands without a per-step approval." : ""}` } : {}),
            ...(exportIssue ? { message: exportIssue } : {}),
            ...(!actionSupported ? { message: "This host or model server cannot keep an exact action review. Nothing can be applied from this preview." } : {}),
            ...(receipt ? { action_receipt: receipt } : {}),
            ...idPart(sid, status !== "previewed"),
            ms: run.result.ok ? run.result.ms : 0,
          };
          if (body.status !== "previewed" || !effectiveModelId) return withImages(body);
          if (coverage && !run.slice.features.includes(PROTOCOL_FEATURES.scriptExactReview)) {
            return withImages({ ...body, status: "has_issues", message: "The model server cannot pin coverage to the reviewed revision." });
          }
          if (got.change.resolvedStoreys && !run.slice.features.includes(PROTOCOL_FEATURES.scriptExactReview)) {
            return withImages({ ...body, message: STOREY_PIN_REQUIRED });
          }
          if (pin && !run.slice.features.includes(PROTOCOL_FEATURES.exactBatchRevision)) {
            return withImages({ ...body, message: "This model server can preview the attachment, but it cannot apply an edit pinned to this revision yet. Nothing changed." });
          }
          // Kept by id: the approved call names the id, and runs with what this preview ran with. Otherwise it carries the script itself.
          const reviewRecord = receipt && !kept ? await keepQuietly(store, lib.callerId, resolved.script.source, resolved.script.reads, nowMs(helpers)) : kept;
          const byId = await notePreviewQuietly(store, reviewRecord, { ...ran, ...(receipt ? { actionReceipt: receipt.id } : {}) });
          if (receipt && !byId) return withImages({
            ...body, status: "has_issues", message: "The host could not keep this exact action review. Nothing can be applied from it.",
            action_receipt: { ...receipt, status: "unattempted", actual: { ...receipt.actual, model: "unattempted" } },
          });
          const script = byId && reviewRecord ? { script: { id: reviewRecord.id } } : { script: scriptEcho(resolved.script), values, ...(effectiveSelection ? { selection: effectiveSelection } : {}) };
          return withImages({
            ...body,
            apply_with: { tool: SCRIPT_APPLY_TOOL, args: { project_id: args.project_id, model_id: previewModelId, ...(previewBranch ? { branch: previewBranch } : {}), ...(args.level ? { level: args.level } : {}), ...(args.zone ? { zone: args.zone } : {}), base_revision: run.slice.revision, ...script, ...(pin ? { selection_context: pin } : {}), ...linkedArgs, output_hash: boundHash, label: got.output.label, steps: got.output.steps, changes: body.changes, approval, ...(receipt ? { action_receipt_id: receipt.id } : {}) } },
            next: plannedExports
              ? "Show the person the proposed model changes and export manifest. Send apply_with.args unchanged. If approved, the files are exported from the revision that was actually saved."
              : "Show the person what it does. To land it call bim_apply_output with apply_with.args unchanged; nothing changes until they click Approve, and one Undo removes it.",
            ...(got.output.label === defaultLabel(got.output.steps) ? { label_hint: `The label is the kit's default "${got.output.label}". To name the change, call ctx.label("...") in the script and preview again; don't edit label in apply_with.args.` } : {}),
          });
        }
        const parts = partLines(got.output, got.check);
        const partExportIssue = exportIssue ?? partExportScopeError(got.output);
        const warningCount = got.check.kind === "part_types" ? got.check.types.reduce((sum, t) => sum + t.warnings.length, 0) : 0;
        const notes = [
          ...parts.notes,
          ...(warningCount > 0 && got.check.ok ? [`${warningCount} advisory connector warning${warningCount === 1 ? "" : "s"} (listed in checks); saving is still allowed.`] : []),
        ];
        const ok = got.check.ok && partExportIssue === null;
        const body = { status: ok ? "previewed" : "has_issues", kind: "part_types", types: parts.types, ...(notes.length > 0 ? { notes } : {}), checks: checkLines(got.check), ...(partExportIssue ? { message: partExportIssue } : {}), ...report, approval, ...approvalAsked, ...idPart(sid, !ok), ms: run.result.ok ? run.result.ms : 0 };
        if (!ok) return withImages(body);
        const byId = await notePreviewQuietly(store, kept, ran);
        const script = byId && kept ? { script: { id: kept.id } } : { script: scriptEcho(resolved.script), values };
        return withImages({
          ...body,
          apply_with: {
            tool: SCRIPT_SAVE_PART_TYPE_TOOL,
            args: { project_id: args.project_id, ...(previewModelId ? { model_id: previewModelId } : {}), ...(previewBranch ? { branch: previewBranch } : {}), ...(plannedExports ? { base_revision: run.slice.revision } : {}), ...script, output_hash: got.hash, parts: partRows(got.output), ...(resolved.script.saved ? {} : { save_as: { key: "<firm>.<name>", name: "<name>", version: "1.0.0" } }) },
          },
          next: resolved.script.saved
            ? "To save these part types to the firm library call bim_save_part_type with apply_with.args; the person approves it first."
            : "To save, fill save_as (key like acme.rect_plenum, a name, a version) and call bim_save_part_type with apply_with.args otherwise unchanged; the person approves it first. The script version is saved with its parts; other agents run it only after a person approves that version.",
        });
      } catch (err) {
        if (err instanceof ScriptToolRefusal || err instanceof ScriptOutputError) return json({ status: "refused", message: err.message, ...(err instanceof ScriptToolRefusal && err.code ? { code: err.code } : {}), nothing_changed: true });
        console.error("[mcp:bim_run_script] failed", err);
        return failure(`The script couldn't be run: ${err instanceof Error ? err.message : String(err)}. Nothing changed.`);
      }
    }),
  );

  server.registerTool(
    SCRIPT_APPLY_TOOL,
    {
      title: "Apply a script result",
      annotations: CHANGING_TOOL,
      description:
        "After the person approves, pass apply_with.args unchanged. The server reruns the script to verify the preview, saves one undo step and exports that revision. " +
        "Success returns the revision and a fresh readback comparison. On revision_requested, revise and preview again. " +
        "On pending, retry identical args to read the result. After a server restart, check the model first. " +
        "Outside clients must pass output and provenance and set approval to ask_every_time.",
      inputSchema: {
        ...target,
        ...BRANCH_ARG,
        ...area,
        base_revision: z.number().int().min(0),
        script: scriptArg.optional(),
        output: z.record(z.string(), z.unknown()).optional(),
        provenance: z.object({ script_hash: hashArg, kit_version: z.string().max(40), client: z.string().max(120) }).optional(),
        values: valuesArg,
        selection: selectionArg,
        selection_context: selectionContextArg,
        output_hash: hashArg,
        action_receipt_id: hashArg.optional(),
        branch_creation_id: z.string().uuid().optional(),
        linked_revisions: z.array(z.string().max(160)).max(MAX_SLICE_LINKED_SOURCES).optional(),
        label: z.string().min(1).max(160),
        steps: z.number().int().min(0),
        changes: z.object({ creates: z.number().int().min(0), edits: z.number().int().min(0), deletes: z.number().int().min(0) }),
        approval: z.enum(["session_allowed", "ask_every_time"]),
      },
    },
    async (args, extra) => applyOnce(args, extra, async () => {
      // The line the apply ran on, so a saved answer says where it landed (`landed_on`).
      let ranOn: LandingLine | undefined;
      return withLandedOn(await (async (): Promise<ToolResult> => {
      const unattempted = args.action_receipt_id ? { action_receipt: { id: args.action_receipt_id, status: "unattempted", actual: { model: "unattempted", file_writes: [] } } } : {};
      let sendingReviewedAction = false;
      let finishWriteback: (() => void) | undefined;
      try {
        if (args.output && args.selection_context) return json({ status: "refused", message: "An attached selection must use the script preview's apply_with.args. Nothing changed.", nothing_changed: true });
        if (args.branch_creation_id && (!helpers.applyResume || args.output)) {
          return json({ status: "refused", message: "Use the original branch creation preview.", nothing_changed: true });
        }
        if (args.output && args.action_receipt_id) return json({
          status: "refused", message: "Use the action receipt with the kept script preview, not outside output.", nothing_changed: true, ...unattempted,
        });
        if (args.output) return await applyOutsideOutput(helpers, server, extra, validateBranchModelArgs(args), (proposal, fresh) => gate(helpers, server, extra, proposal, {}, fresh), landedPreviews);
        if (!args.script) return json({ status: "refused", message: "Give script (bim_run_script's apply_with.args) or, from an outside client, output with provenance.", next: NEXT_STEP.previewFirst, nothing_changed: true });
        const blocked = await machineWords(helpers, extra);
        if (blocked) return json({ status: "refused", message: blocked, nothing_changed: true });
        const lib = await helpers.library(extra);
        const resolved = await resolveScript(helpers, extra, lib, args.script);
        if (!resolved.ok) return unresolved(resolved);
        const parsedPin = parseSelectionContext(args.selection_context);
        if (!parsedPin.ok) return json({ status: "refused", message: parsedPin.message, nothing_changed: true, ...unattempted });
        const pin = parsedPin.context;
        const normArgs = pin ? args : validateBranchModelArgs(args);
        const pinnedArgs = { ...normArgs, selection_context: pin };
        const bound = landingRun(resolved.script, pinnedArgs);
        if (!bound.ok) return json({ status: "refused", message: bound.message, nothing_changed: true, ...unattempted });
        const scope = helpers.scope(extra, normArgs.project_id);
        const landingScope = {
          conversationId: scope.conversationId,
          projectId: normArgs.project_id,
          modelId: normArgs.model_id,
          branch: normArgs.branch ?? null,
        };
        const landingKey = createHash("sha256").update(canonicalJson({
          kind: "script",
          ...landingScope,
          level: normArgs.level ?? null,
          zone: normArgs.zone ?? null,
          scriptSeed: resolved.script.seed,
          scriptId: resolved.script.kept?.id ?? null,
          values: bound.values,
          selection: bound.selection ?? null,
          outputHash: args.output_hash,
          baseRevision: args.base_revision,
          actionReceipt: args.action_receipt_id ?? null,
        })).digest("hex");
        const strictRevision = Boolean(pin || args.action_receipt_id || (helpers.approvals.pinBaseRevision && !helpers.approvals.rebaseUnchangedOutput));
        // A host that pins approvals owns retries. Rebasing an edit does not
        // authorize sharing or replaying a previously approved response.
        const allowReplay = !strictRevision && !helpers.approvals.pinBaseRevision;
        const alreadyLanded = allowReplay ? landedPreviews.get(landingKey) : undefined;
        if (alreadyLanded) return await replayLanding(helpers, extra, normArgs, lib.callerId, alreadyLanded);
        const overflowAtStart = landedPreviews.analysisOverflow;
        const target = { ...pinnedArgs, selection: bound.selection, baseRevision: args.base_revision, ...(!strictRevision ? { seedRevision: args.base_revision } : {}) };
        const run = await runScriptFor(helpers, extra, target, resolved.script, bound.values);
        ranOn = run;
        const offLine = applyLineProblem(normArgs, pin, run, resolved.script.kept, args.output_hash);
        if (offLine) return json({ status: "refused", code: "branch_changed", message: offLine, nothing_changed: true, ...unattempted });
        if (pin && !run.slice.features.includes(PROTOCOL_FEATURES.exactBatchRevision))
          return json({ status: "refused", code: "selection_context_unsupported", message: "This model server cannot apply an edit pinned to a saved revision yet. Nothing changed.", nothing_changed: true, ...unattempted });
        const got = await checked(helpers, run);
        const allowPriv = run.slice.includePrivateNotes === true;
        if ("stopped" in got) return json({ ...stoppedBody(got.stopped, false, undefined, run.head, allowPriv, resolved.script.source), ...unattempted });
        if ("refused" in got) return json({ status: "refused", message: clip(got.refused), kernel_code: got.kernel_code, ...cappedElementIds(got.element_ids), ...blockingDecisionFields(got.refused, run.head, allowPriv), ...nextField(got.next ?? kernelRefusalNext(got.kernel_code, got.element_ids)), nothing_changed: true, ...unattempted });
        if (got.change.resolvedStoreys && !run.slice.features.includes(PROTOCOL_FEATURES.scriptExactReview)) {
          return json({ status: "refused", message: STOREY_PIN_REQUIRED, nothing_changed: true, ...unattempted });
        }
        if (got.closeTarget && !got.closeTarget.ok) {
          return json({ status: "refused", kind: "branch_action", action: "close", message: got.closeTarget.message, nothing_changed: true });
        }
        // Only an ordinary edit with bounded evidence can survive a deferred
        // approval. Keep owner policy changes exact even when bundled with other edits.
        const touches = got.output.kind === "edits" && !got.change.branchApprovalChange && !got.output.reviewActions && !got.output.exports?.length && !got.output.analyses?.length
          ? touchedIdsOf(got.change.changedIds, resolved.script.reads, run.slice.selection) : null;
        const exact = strictRevision || !!got.change.floorFinish || Boolean(helpers.approvals.pinBaseRevision &&
          (!touches?.length || (run.slice.revision > args.base_revision && !run.interveningChangedIds)));
        if (args.branch_creation_id && (got.output.kind !== "branch_action" || got.output.branchAction.action !== "create")) {
          return json({ status: "refused", message: "Only a branch creation preview carries a branch creation ID.", nothing_changed: true });
        }
        const differs = mismatch(pinnedArgs, got, run, exact, resolved.script.reads);
        if (differs) return json({
          ...differs,
          ...(differs.conflicting_element_ids ? conflictFields(differs.conflicting_element_ids) : {}),
          nothing_changed: true, ...unattempted,
        });
        const coverage = got.change.floorFinish;
        if (coverage && (coverage.problem || !run.slice.features.includes(PROTOCOL_FEATURES.scriptExactReview))) {
          return json({ status: "refused", message: coverage.problem ?? "The model server cannot pin coverage to the reviewed revision.",
            floor_finish_coverage: coverage.result, nothing_changed: true, ...unattempted });
        }
        const rebasedFrom = !strictRevision && run.slice.revision > args.base_revision ? args.base_revision : undefined;
        if (got.output.kind === "branch_action") {
          const liveProblem = validateBranchActionLive(got.output.branchAction, run, got.closeTarget, helpers);
          // Dispatch by composite id even if the caller supplied a name. A host can
          // await a human decision here, during which that name can change hands.
          const branchAction = got.output.branchAction.action === "close" && got.closeTarget?.ok
            ? { ...got.output.branchAction, target: got.closeTarget.branch.modelId }
            : got.output.branchAction;
          if (liveProblem) {
            return json({ status: "refused", kind: "branch_action", action: branchAction.action, message: liveProblem, nothing_changed: true });
          }
          const sessionArgs = { project_id: normArgs.project_id, model_id: normArgs.model_id, ...(normArgs.branch !== undefined ? { branch: normArgs.branch } : {}) };
          // Recheck both copies before the gate, even for unattended work. The write still carries the checked heads.
          let approvedMerge: Extract<AgentBranchResult, { status: "merge_into" }>["result"] | null = null;
          let approvalExtra: string | undefined;
          let approvedProposal: BranchProposalPlan | null = null;
          if (branchAction.action === "merge_into") {
            const act = branchAction;
            const previewed = await helpers.withModel(extra, sessionArgs, async (session) =>
              mergeIntoBranchSession({ ...act, session, preview: true }),
            );
            if (previewed.status !== "merge_into") return json({ status: "refused", kind: "branch_action", action: "merge_into", message: previewed.message, nothing_changed: true });
            if (previewed.result.status !== "preview") {
              return json({ status: previewed.result.status === "conflict" ? "conflict" : "refused", kind: "branch_action", action: "merge_into", ...mergeIntoFields(previewed.result), message: previewed.message, nothing_changed: true });
            }
            const merge = previewed.result;
            const scriptHash = scriptPreviewHash(got.hash, pin, run.head.modelId, run.linkedRevisions);
            if (mergePreviewHash(scriptHash, merge) !== args.output_hash ||
                merge.creates.length !== args.changes.creates || merge.edits.length !== args.changes.edits || merge.deletes.length !== args.changes.deletes) {
              return json({ status: "stale_preview", kind: "branch_action", action: "merge_into", nothing_changed: true,
                message: "The merge no longer matches the preview. Check both branches and preview the merge again.", next: RERUN_PREVIEW });
            }
            approvedMerge = previewed.result;
            approvalExtra = mergeIntoWords(previewed.result);
          } else if (branchAction.action === "propose_merge") {
            const carried = await helpers.withModel(extra, sessionArgs, async (session) => carriedBranchNames(session));
            // The person approves the proposal as it stands now; the host saves exactly it or refuses.
            const planned = await planBranchProposal(helpers, extra, normArgs.project_id, sessionArgs);
            if (planned?.status === "refused") return json({ status: "refused", kind: "branch_action", action: "propose_merge", message: planned.message, nothing_changed: true });
            approvedProposal = planned?.plan ?? null;
            const words = [
              ...(approvedProposal ? [proposalPlanWords(approvedProposal)] : []),
              ...(carried.length > 0 ? [`it carries work merged from ${carried.map((n) => `"${n}"`).join(", ")}`] : []),
            ];
            if (words.length > 0) approvalExtra = words.join("; ");
          }
          const previewHash = hashApprovalPreview({
            kind: "verified-branch-action",
            scriptId: resolved.script.kept?.id ?? null,
            sourceHash: resolved.script.seed,
            action: branchAction,
            branch: normArgs.branch ?? null,
            ...(approvedProposal ? { proposal: approvedProposal } : {}),
          });
          // #1402: a merge between branches, or a rebase of a branch, is branch work the model's branch rule may let land without asking.
          const branchRule = eligibleBranchAction(branchAction) ? await branchRuleFor(helpers, extra, normArgs.project_id, run.head.modelId, approvedMerge) : undefined;
          const ruleApproved: { by?: string } = {};
          const declined = await gate(helpers, server, extra, {
            tool: SCRIPT_APPLY_TOOL,
            projectId: normArgs.project_id,
            modelId: onLine(normArgs, run.head.modelId).model_id,
            summary: branchActionApprovalSummary(onLine(normArgs, run.head.modelId).model_id, branchAction, run, got.closeTarget?.branch, approvalExtra),
            ...(branchAction.action === "pull_comment" ? { pullComment: true as const } : {}),
            tier: branchAction.action === "pull_comment" || branchAction.action === "propose_merge" || branchAction.action === "close" || branchAction.action === "merge_into" ? "ask_every_time" : "session_allowed",
            outputEvidence: { baseRevision: run.slice.revision, previewHash, outputHash: args.output_hash },
            ...(branchAction.action === "propose_merge" ? { reasons: [BRANCH_PROPOSAL_APPROVAL_REASON] } : {}),
            ...(branchAction.action === "close" ? { reasons: [BRANCH_CLOSE_APPROVAL_REASON] } : {}),
            ...(branchAction.action === "merge_into" ? { reasons: [BRANCH_MERGE_INTO_APPROVAL_REASON] } : {}),
            ...(branchRule ? { branchRule } : {}),
          }, {}, undefined, ruleApproved);
          if (declined) return declined;
          return withRuleNote(await (async (): Promise<ToolResult> => {
          if (branchAction.action === "pull_comment") {
            if (!helpers.pullRequests) return json({ status: "refused", message: "Model reviews are unavailable here.", nothing_changed: true });
            try {
              const saved = await helpers.pullRequests.comment(run.head.modelId, branchAction);
              return json({ status: "saved", kind: "branch_action", action: "pull_comment", pull_id: saved.id, version: saved.version });
            } catch {
              return json({ status: "refused", message: "Could not confirm publication. Read the review again before retrying." });
            }
          }
          const branchActions = await helpers.branches(extra as never, normArgs.project_id);
          const branchResult = await helpers.withModel(
            extra,
            { project_id: normArgs.project_id, model_id: normArgs.model_id, ...(normArgs.branch !== undefined ? { branch: normArgs.branch } : {}) },
            async (session) => {
              if (branchRule && (session.model().modelId !== run.head.modelId ||
                  !(await branchRuleFor(helpers, extra, normArgs.project_id, run.head.modelId, approvedMerge)))) {
                return { status: "refused", message: RULE_CHANGED } as const;
              }
              if (branchAction.action === "create") {
                return branchActions.start({
                  session,
                  name: branchAction.name,
                  ...(branchAction.fromRevision !== undefined ? { fromVersion: branchAction.fromRevision } : {}),
                  ...(branchAction.from !== undefined ? { from: branchAction.from } : {}),
                });
              }
              if (branchAction.action === "merge_into") {
                const mergeFn = branchActions.mergeInto ?? mergeIntoBranchSession;
                return mergeFn({
                  session,
                  target: approvedMerge?.target.branchId ?? branchAction.target,
                  source: approvedMerge?.source.branchId ?? branchAction.source,
                  preview: false,
                  ...(approvedMerge ? { expect: { sourceHead: approvedMerge.sourceHead, targetHead: approvedMerge.targetHead } } : {}),
                  ...(branchAction.summary ? { summary: branchAction.summary } : {}),
                  ...(branchAction.resolutions && branchAction.resolutions.length > 0 ? { resolutions: branchAction.resolutions } : {}),
                  ...(branchAction.closeSource ? { closeSource: true } : {}),
                });
              }
              if (branchAction.action === "rebase") {
                const rebaseFn = branchActions.rebaseFromMain ?? rebaseBranchSession;
                return rebaseFn({
                  session,
                  ...(branchAction.onto !== undefined ? { onto: branchAction.onto } : {}),
                  ...(branchAction.summary ? { summary: branchAction.summary } : {}),
                  ...(branchAction.resolutions && branchAction.resolutions.length > 0 ? { resolutions: branchAction.resolutions } : {}),
                });
              }
              if (branchAction.action === "checkout") {
                return branchActions.checkout({ session, target: branchAction.target });
              }
              if (branchAction.action === "close") {
                const closeFn = branchActions.close ?? closeBranchSession;
                return closeFn({
                  session,
                  target: branchAction.target,
                  ...(branchAction.reason ? { reason: branchAction.reason } : {}),
                });
              }
              if (branchAction.action === "rebase_from_main") {
                const rebaseFn = branchActions.rebaseFromMain ?? rebaseBranchSession;
                return rebaseFn({
                  session,
                  ...(branchAction.summary ? { summary: branchAction.summary } : {}),
                  ...(branchAction.resolutions && branchAction.resolutions.length > 0 ? { resolutions: branchAction.resolutions } : {}),
                });
              }
              // The approval may have taken time. Don't propose another branch or
              // include changes the person never reviewed.
              const permission = await helpers.authorize(extra, { action: "script.run", projectId: normArgs.project_id });
              const visible = permission.ok ? await listSessionBranches(session) : [];
              const source = visible.find(b => b.modelId === run.branchRef?.modelId && branchAcceptsEdits(b.state));
              if (!source || !run.branchRef || session.branch()?.modelId !== run.branchRef.modelId || session.revision() !== run.slice.revision) {
                return { status: "refused", message: "The branch changed during approval. Preview the proposal again." } as const;
              }
              return branchActions.proposeMerge({
                session,
                parentName: proposalParentName(source, visible),
                userId: lib.callerId,
                ...(branchAction.summary ? { summary: branchAction.summary } : {}),
                ...(approvedProposal ? { plan: approvedProposal } : {}),
              });
            },
          );
          if (branchResult.status === "refused") {
            return json({ status: "refused", kind: "branch_action", action: branchAction.action, message: branchResult.message, nothing_changed: true });
          }
          // A branch action can write to a different copy from the one it ran on.
          const destination = branchResult.status === "merge_into" ? branchResult.result.target :
            branchResult.status === "proposed" ? undefined : branchResult.branch;
          if (destination !== undefined) {
            const main = parseBranchModelId(run.head.modelId)?.baseModelId ?? run.head.modelId;
            ranOn = { head: { modelId: destination?.modelId ?? main }, branchRef: destination };
          }
          if (branchResult.status === "merge_into") {
            const r = branchResult.result;
            return json({
              status: r.status === "merged" ? "saved" : r.status === "conflict" ? "conflict" : "refused",
              kind: "branch_action",
              action: branchAction.action,
              branch_result: r.status,
              ...mergeIntoFields(r),
              message: branchResult.message,
              ...(r.status !== "merged" ? { nothing_changed: true } : {}),
            });
          }
          if (branchResult.status === "conflict") {
            return json({
              status: "conflict",
              kind: "branch_action",
              action: branchAction.action,
              branch_result: "conflict",
              branch: {
                id: branchResult.branch.branchId,
                name: branchResult.branch.name,
                state: branchResult.branch.state,
                base_revision: branchResult.branch.baseRevision,
              },
              previous_base_revision: branchResult.previousBaseRevision,
              base_revision: branchResult.baseRevision,
              branch_head: branchResult.branchHead,
              main_head: branchResult.mainHead,
              auto_merged_ids: branchResult.autoMergedIds,
              ...mergeConflictFields(branchResult.conflicts),
              message: branchResult.message,
              nothing_changed: true,
            });
          }
          if (branchResult.status === "rebased" || branchResult.status === "up_to_date") {
            return json({
              status: "saved",
              kind: "branch_action",
              action: branchAction.action,
              branch_result: branchResult.status,
              branch: {
                id: branchResult.branch.branchId,
                name: branchResult.branch.name,
                state: branchResult.branch.state,
                base_revision: branchResult.branch.baseRevision,
              },
              previous_base_revision: branchResult.previousBaseRevision,
              base_revision: branchResult.baseRevision,
              branch_head: branchResult.branchHead,
              main_head: branchResult.mainHead,
              auto_merged_ids: branchResult.autoMergedIds,
              ...(branchResult.warnings ? { warnings: branchResult.warnings.map((w) => ({ element_ids: w.elementIds, words: w.words })) } : {}),
              message: branchResult.message,
              ...(rebasedFrom !== undefined ? { rebased_from_revision: rebasedFrom } : {}),
            });
          }
          if (branchResult.status === "closed") {
            return json({
              status: "saved",
              kind: "branch_action",
              action: branchAction.action,
              branch_result: "closed",
              branch: {
                id: branchResult.branch.branchId,
                name: branchResult.branch.name,
                state: branchResult.branch.state,
                base_revision: branchResult.branch.baseRevision,
              },
              ...(branchResult.thread ? { thread: branchResult.thread } : {}),
              ...(branchAction.action === "close" && branchAction.reason ? { reason: branchAction.reason } : {}),
              history_kept: true,
              message: branchResult.message,
            });
          }
          if (branchResult.status === "proposed") {
            return json({
              status: "saved",
              kind: "branch_action",
              action: branchAction.action,
              branch_result: "proposed",
              proposal_id: branchResult.proposalId,
              ...(branchResult.refreshed !== undefined ? { refreshed: branchResult.refreshed } : {}),
              ...(branchResult.checks ? { checks: branchResult.checks } : {}),
              message: branchResult.message,
              ...(rebasedFrom !== undefined ? { rebased_from_revision: rebasedFrom } : {}),
            });
          }
          return json({
            status: "saved",
            kind: "branch_action",
            action: branchAction.action,
            branch_result: branchResult.status,
            branch: branchResult.branch
              ? {
                  id: branchResult.branch.branchId,
                  name: branchResult.branch.name,
                  state: branchResult.branch.state,
                  base_revision: branchResult.branch.baseRevision,
                }
              : null,
            ...("thread" in branchResult ? { thread: branchResult.thread } : {}),
            message: branchResult.message,
            ...(branchResult.branch && "thread" in branchResult && branchResult.thread === "switched" ? { routing_note: switchedThreadNote(normArgs.model_id, branchResult.branch.branchId, branchResult.branch.name) } : {}),
            ...(rebasedFrom !== undefined ? { rebased_from_revision: rebasedFrom } : {}),
          });
          })(), ruleApproved);
        }
        if (got.output.kind !== "edits") return json({ status: "refused", message: "This script makes part types; save them with bim_save_part_type.", next: NEXT_STEP.savePartTypes, nothing_changed: true });
        const revision = run.slice.revision;
        const action = got.output.reviewActions === true;
        if (action !== (args.action_receipt_id !== undefined)) {
          return json({ status: "refused", message: "Use the action receipt from bim_run_script's apply_with.args unchanged.", nothing_changed: true, ...unattempted });
        }
        const exports = action ? [] : (got.output.exports ?? []);
        const analyses = action ? [] : (got.output.analyses ?? []);
        const hasAnalysisWriteback = analyses.some((a) => a.writeback === true);
        if (got.output.steps === 0 && hasAnalysisWriteback && !action) {
          if (!helpers.runAnalyses) {
            return json({ status: "refused", message: NO_ANALYSIS_RUNNER_WORDS, nothing_changed: true, ...unattempted });
          }
          const analysisBase = {
            scope: createHash("sha256").update(canonicalJson(landingScope)).digest("hex"),
            revision: args.base_revision,
          };
          if (allowReplay) {
            // Another apply may have started or landed while we checked the script.
            // Wait for its receipt, never share the first caller's raw response.
            const pending = pendingWritebacks.get(landingKey);
            if (pending) await pending;
            const saved = landedPreviews.get(landingKey);
            if (saved) return await replayLanding(helpers, extra, normArgs, lib.callerId, saved);
            if (landedPreviews.needsAnalysisPreview(landingKey, analysisBase, revision > args.base_revision, overflowAtStart)) {
              return json({
                status: "stale_preview",
                message: "This analysis may already have been saved. Its original result is no longer available.",
                next: "Check the model. If another analysis is needed, run bim_run_script again and review the new preview.",
                nothing_changed: true,
              });
            }
            if (pending) return json({ status: "not_saved_yet", message: "No saved result was confirmed for the other analysis. Check the model before retrying." });
            if (pendingWritebacks.size >= MAX_LANDED_PREVIEWS) return json({ status: "refused", message: "Too many analysis writebacks in progress. Try again later.", nothing_changed: true });
            const { promise, resolve } = Promise.withResolvers<void>();
            pendingWritebacks.set(landingKey, promise);
            finishWriteback = () => {
              pendingWritebacks.delete(landingKey);
              resolve();
            };
          }
          const previewHash = hashApprovalPreview({
            kind: "verified-script-run", scriptId: resolved.script.kept?.id ?? null, sourceHash: resolved.script.seed,
            level: normArgs.level ?? null, zone: normArgs.zone ?? null, values: bound.values, selection: bound.selection ?? [],
          });
          const baseProposal = editsProposal(exports.length ? { ...normArgs, model_id: run.head.modelId } : onLine(normArgs, run.head.modelId), got.output.label, got.change, {
            baseRevision: revision, previewHash, outputHash: args.output_hash,
          }, exports, undefined, pin, args.output_hash, analyses);
          const declined = await gate(helpers, server, extra, baseProposal, unattempted, freshness(run.head, normArgs));
          if (declined) return declined;
          const rawResults = await helpers.runAnalyses({
            extra,
            projectId: normArgs.project_id,
            modelId: normArgs.model_id,
            model: run.head,
            requests: analyses,
            dryRun: false,
          });
          const applied = await applyAnalysisWritebacks({
            helpers,
            server,
            extra,
            modelArgs: normArgs,
            model: run.head,
            requests: analyses,
            results: rawResults,
            requireGate: false,
          });
          const lastRev = [...applied.results].reverse().find((r) => r.writtenBackRevision !== undefined)?.writtenBackRevision;
          const totalWritten = applied.results.reduce((sum, r) => sum + (r.writtenBackCount ?? 0), 0);
          if (applied.anyWritebackSaved) {
            const result = withLandedOn(json({
              status: "saved",
              ...(lastRev !== undefined ? { revision: lastRev } : {}),
              written_back_count: totalWritten,
              analyses: applied.results.map(formatAnalysisResult),
              message: `Saved ${totalWritten} external analysis writeback command${totalWritten === 1 ? "" : "s"}${lastRev !== undefined ? ` at Rev ${lastRev}` : ""}.`,
              ...(rebasedFrom !== undefined ? { rebased_from_revision: rebasedFrom } : {}),
            }), run);
            if (allowReplay) landedPreviews.record(landingKey, result, scriptLandingAccess(run, lib.callerId), analysisBase);
            return result;
          }
          return json({
            status: "has_issues",
            analyses: applied.results.map(formatAnalysisResult),
            message: "External analysis completed, but no writeback commands were saved to the model.",
            nothing_changed: true,
          });
        }
        const [batch] = got.output.batches;
        if (!batch || got.output.batches.length !== 1) return json({ status: "refused", message: `One result lands as one undo step of at most ${MAX_EDIT_BATCH_STEPS} steps. ${SPLIT_WORDS}`, next: splitRunNext(MAX_EDIT_BATCH_STEPS), nothing_changed: true });
        const input = action ? reviewInput(normArgs, resolved.script.seed, bound.values, run.slice, run.branch) : undefined;
        const receipt = input ? actionReceipt(input, got.output, got.hash, { ...got.change.summary, changedIds: got.change.changedIds }, "staged") : undefined;
        if (receipt) {
          const store = helpers.previews?.(extra);
          const kept = store ? await readKeptScript(store, lib.callerId, keptScriptId(lib.callerId, resolved.script.source, resolved.script.reads), nowMs(helpers)) : null;
          if (!kept || !previewOf(kept, { projectId: normArgs.project_id, modelId: normArgs.model_id, outputHash: args.output_hash, actionReceipt: receipt.id })
            || receipt.id !== args.action_receipt_id || !run.slice.features.includes(PROTOCOL_FEATURES.scriptExactReview)) {
            return json({ status: "stale_preview", message: "The exact action inputs no longer match the recorded review. Preview again.", next: RERUN_PREVIEW, nothing_changed: true, ...unattempted });
          }
        }
        const exportIssue = exports.length ? (helpers.exportDestinationIssue?.(exportSourceArgs(normArgs, run.head.modelId)) ?? await exportScopeIssue(run.head, exports)) : undefined;
        if (exportIssue) return json({ status: "refused", message: exportIssue, nothing_changed: true, ...unattempted });
        const previewHash = hashApprovalPreview({
          kind: "verified-script-run", scriptId: resolved.script.kept?.id ?? null, sourceHash: resolved.script.seed,
          level: normArgs.level ?? null, zone: normArgs.zone ?? null, values: bound.values, selection: bound.selection ?? [],
        });
        const planReview = "after" in got.change ? helpers.reviewScriptPlan?.(run.head, got.change.after, got.change.changedIds) : undefined;
        const touched = exact ? null : touches;
        const branchRule = branchRuleEligible(got.change, { exports: exports.length, analyses: analyses.length, receipt: Boolean(receipt) })
          ? await branchRuleFor(helpers, extra, normArgs.project_id, run.head.modelId)
          : undefined;
        const baseProposal = {
          ...editsProposal(exports.length ? { ...normArgs, model_id: run.head.modelId } : onLine(normArgs, run.head.modelId), got.output.label, got.change, {
            // Bound to the revision the person previewed, also after a clean rebase (#1401), so a waiting approval still matches its retry.
            baseRevision: rebasedFrom ?? revision, previewHash, outputHash: args.output_hash,
          }, exports, planReview, pin, args.output_hash, analyses),
          ...(touched ? { touchedIds: touched } : {}),
          ...(rebasedFrom !== undefined ? { rebasedOnto: revision } : {}),
          ...(branchRule ? { branchRule } : {}),
        };
        const ruleApproved: { by?: string } = {};
        const declined = await gate(helpers, server, extra, receipt ? {
          ...baseProposal, reviewedActionReceipt: receipt.id, reasons: [
            ...(baseProposal.reasons ?? []), `Reviewed input receipt: ${receipt.id}.`,
            ...(receipt.proposed.files.length ? [`${receipt.proposed.files.length} file export requests are excluded and will not be written.`] : []),
          ],
        } : baseProposal, unattempted, freshness(run.head, normArgs), ruleApproved);
        if (declined) return declined;
        if (receipt) {
          const currentScript = await resolveScript(helpers, extra, await helpers.library(extra), args.script);
          const current = currentScript.ok ? await scriptInputFor(helpers, extra, target, currentScript.script) : null;
          if (!current || !currentScript.ok || canonicalJson(reviewInput(normArgs, currentScript.script.seed, bound.values, current.slice, current.branch)) !== canonicalJson(input)) {
            const revChanged = current !== null && current.slice.revision !== revision;
            return json({
              status: "stale_preview",
              ...(revChanged ? { code: "stale_base", expected_revision: revision, current_revision: current.slice.revision, next: STALE_BASE_GUIDANCE } : {}),
              message: revChanged
                ? `The reviewed inputs changed while waiting for approval (expected Rev ${revision}, now Rev ${current.slice.revision}). ${STALE_BASE_GUIDANCE}`
                : "The reviewed inputs changed while waiting for approval. Preview again.",
              nothing_changed: true,
              ...unattempted,
            });
          }
        }
        // The person may take a while to approve. A copy's linked read is only as good as
        // Main's registration and the caller's access at the moment the edit saves.
        if (run.verifyLinks && !await run.verifyLinks()) {
          return json({
            status: "stale_preview", code: "stale_linked_revisions",
            message: "IFC access or registration changed while this waited for approval. Nothing was saved.",
            next: "Run bim_run_script again and show the person the new preview.",
            nothing_changed: true, ...unattempted,
          });
        }
        let activeRun = run;
        let activeBatch = batch;
        let activeExports = exports;
        let activeAnalyses = analyses;
        let activeRevision = revision;
        let effectiveRebasedFrom = rebasedFrom;

        // Both arguments contribute to the authority's idempotency key. Only the
        // live model comparison below advances to the revalidated revision.
        const editModelArgs = { ...normArgs, base_revision: args.base_revision };
        const attemptEdit = async (
          runForAttempt: RunOnModel,
          batchForAttempt: typeof batch,
          revisionForAttempt: number,
          exportsForAttempt: readonly ScriptExportRequest[],
          analysesForAttempt: readonly ScriptAnalysisRequest[],
          verifyForAttempt: ReturnType<typeof verificationAfterSave> | undefined,
        ) => {
          // A script's undo (#1335) lands as the kernel's bare `undo`: the server decides it on its own history, one undo step.
          const undoStep = bareOfBatch(batchForAttempt);
          const attemptCommand = undoStep ?? {
            ...batchForAttempt,
            ...(pin ? { expectedRevision: pin.revision } : {}),
            ...(receipt || got.change.resolvedStoreys || coverage ? { expectedHeadRevision: revisionForAttempt } : {}),
          };
          let mismatchObserved: { readonly currentRevision: number; readonly modelChanged: boolean } | null = null;
          // A grant from a previous invocation or an earlier attempt cannot
          // authorize the write after an owner tightened the rule on Main.
          if (branchRule && !(await branchRuleFor(helpers, extra, normArgs.project_id, runForAttempt.head.modelId))) {
            return { editResult: json({ status: "refused", message: RULE_CHANGED, nothing_changed: true }), mismatchObserved: null };
          }
          const editResult = await helpers.edit(
            SCRIPT_APPLY_TOOL,
            extra,
            editModelArgs,
            editModelArgs,
            (model) => {
              const lostPin = pin && checkAssistantSelection(pin, normArgs.project_id, model);
              if (lostPin) return { ok: false, ...lostPin };
              if (model.revision === revisionForAttempt && model.modelId === runForAttempt.head.modelId) {
                return { ok: true, command: attemptCommand };
              }
              mismatchObserved = {
                currentRevision: model.revision,
                modelChanged: model.modelId !== runForAttempt.head.modelId,
              };
              return {
                ok: false,
                code: "stale_base",
                message: `The target model or revision changed after Rev ${revisionForAttempt} (now Rev ${model.revision}). ${STALE_BASE_GUIDANCE}`,
              };
            },
            composeAfterSave(
              verifyForAttempt,
              exportsAfterSave(helpers, extra, normArgs, runForAttempt.head, exportsForAttempt, () => drawingEngine(helpers)),
              analysesAfterSave(helpers, server, extra, normArgs, runForAttempt.head, analysesForAttempt),
            ),
          );
          return {
            editResult,
            mismatchObserved: mismatchObserved as { readonly currentRevision: number; readonly modelChanged: boolean } | null,
          };
        };

        sendingReviewedAction = receipt !== undefined;
        let { editResult: result, mismatchObserved } = await attemptEdit(
          activeRun,
          activeBatch,
          activeRevision,
          activeExports,
          activeAnalyses,
          "after" in got.change ? verificationAfterSave(helpers, extra, normArgs, scriptLandingAccess(run, lib.callerId), { base: run.head, after: got.change.after, changedIds: got.change.changedIds, alternate: got.change.alternate }) : undefined,
        );

        if (mismatchObserved) {
          if (exact || mismatchObserved.modelChanged || mismatchObserved.currentRevision <= activeRevision) {
            const stale = staleBaseToolResult(activeRevision, mismatchObserved.currentRevision, mismatchObserved.modelChanged);
            return receipt ? withActionResult(stale, receipt) : stale;
          }
          // Non-strict mode: perform at most 1 bounded safe re-run against the fresh head revision.
          const retryInput = await scriptInputFor(helpers, extra, target, resolved.script);
          if (retryInput.head.modelId !== run.head.modelId) {
            return staleBaseToolResult(activeRevision, retryInput.head.revision, true, { retry_attempted: true });
          }
          const retryRun = await runScriptInput(helpers, extra, target, resolved.script, bound.values, retryInput);
          const retryGot = await checked(helpers, retryRun);
          if ("stopped" in retryGot || "refused" in retryGot || retryGot.output.kind !== "edits" || retryGot.output.reviewActions === true || retryGot.change.floorFinish) {
            return staleBaseToolResult(activeRevision, retryRun.slice.revision, false, {
              retry_attempted: true,
              ...("refused" in retryGot ? { retry_refusal: clip(retryGot.refused) } : {}),
            });
          }
          const retryDiffers = mismatch(pinnedArgs, retryGot, retryRun,
            Boolean(helpers.approvals.pinBaseRevision && !retryRun.interveningChangedIds), resolved.script.reads);
          const [retryBatch] = retryGot.output.batches;
          if (retryDiffers || !retryBatch || retryGot.output.batches.length !== 1) {
            return staleBaseToolResult(activeRevision, retryRun.slice.revision, false, {
              retry_attempted: true,
              ...(retryDiffers ? { retry_reason: retryDiffers.message } : {}),
              ...(retryDiffers && retryDiffers.conflicting_element_ids ? conflictFields(retryDiffers.conflicting_element_ids) : {}),
            });
          }
          activeRun = retryRun;
          activeBatch = retryBatch;
          activeExports = retryGot.output.exports ?? [];
          activeAnalyses = retryGot.output.analyses ?? [];
          activeRevision = retryRun.slice.revision;
          effectiveRebasedFrom = args.base_revision;

          const secondAttempt = await attemptEdit(
            activeRun,
            activeBatch,
            activeRevision,
            activeExports,
            activeAnalyses,
            "after" in retryGot.change ? verificationAfterSave(helpers, extra, normArgs, scriptLandingAccess(retryRun, lib.callerId), { base: retryRun.head, after: retryGot.change.after, changedIds: retryGot.change.changedIds, alternate: retryGot.change.alternate }) : undefined,
          );
          if (secondAttempt.mismatchObserved) {
            return staleBaseToolResult(
              activeRevision,
              secondAttempt.mismatchObserved.currentRevision,
              secondAttempt.mismatchObserved.modelChanged,
              { retry_attempted: true },
            );
          }
          result = secondAttempt.editResult;
        }

        const finalResult = withLandedOn(receipt ? withActionResult(result, receipt) : withRuleNote(withRebasedField(result, effectiveRebasedFrom), ruleApproved), activeRun);
        if (allowReplay && activeExports.length === 0) landedPreviews.record(landingKey, finalResult, scriptLandingAccess(activeRun, lib.callerId));
        return finalResult;
      } catch (err) {
        if (!sendingReviewedAction && (err instanceof ScriptToolRefusal || err instanceof ScriptOutputError)) {
          return json({ status: "refused", message: err.message, ...(err instanceof ScriptToolRefusal && err.code ? { code: err.code } : {}), nothing_changed: true, ...unattempted });
        }
        console.error("[mcp:bim_apply_output] failed", err);
        if (sendingReviewedAction) return json({ status: "not_saved_yet", message: "The model server has not confirmed whether this reviewed action saved.",
          action_receipt: { id: args.action_receipt_id, status: "unconfirmed", actual: { model: "unconfirmed", file_writes: [] } },
        });
        return failure(`Not applied: ${err instanceof Error ? err.message : String(err)}. Nothing changed.`);
      } finally {
        finishWriteback?.();
      }
      })(), ranOn);
    }),
  );

  server.registerTool(
    SCRIPT_SAVE_PART_TYPE_TOOL,
    {
      title: "Save a script's part types",
      annotations: CHANGING_TOOL,
      description:
        "After the person approves, pass apply_with.args from bim_run_script. For inline scripts, fill in save_as. " +
        "The server reruns the script and saves only the previewed part types and script version to the firm library. If status is partly_saved, check each part's result. On stale_preview, preview again.",
      inputSchema: {
        project_id: target.project_id,
        model_id: target.model_id.optional(),
        ...BRANCH_ARG,
        base_revision: z.number().int().min(0).optional(),
        script: scriptArg,
        values: valuesArg,
        output_hash: hashArg,
        parts: z.array(z.object({ type_id: z.string().min(1).max(200), name: z.string().max(400), connectors: z.number().int().min(0) })).min(1).max(200),
        save_as: z.object({ key: z.string().min(1).max(120), name: z.string().min(1).max(120), version: z.string().min(1).max(40) }).optional(),
      },
    },
    async (args, extra) => {
      try {
        const lib = await helpers.library(extra);
        if (!lib.firmWrite.allowed) return json({ status: "refused", message: `Not saved: ${lib.firmWrite.reason}`, nothing_changed: true });
        const blocked = await machineWords(helpers, extra);
        if (blocked) return json({ status: "refused", message: blocked, nothing_changed: true });
        const resolved = await resolveScript(helpers, extra, lib, args.script);
        if (!resolved.ok) return unresolved(resolved);
        // A library save loads no area of a model, so only the values are bound.
        const bound = landingRun(resolved.script, args, { area: false });
        if (!bound.ok) return json({ status: "refused", message: bound.message, nothing_changed: true });
        const values = bound.values;
        const run = await runScriptFor(helpers, extra, args, resolved.script, values);
        const got = await checked(helpers, run);
        const allowPriv = run.slice.includePrivateNotes === true;
        if ("stopped" in got) return json(stoppedBody(got.stopped, false, undefined, run.head, allowPriv, resolved.script.source));
        if ("refused" in got) return json({ status: "refused", message: clip(got.refused), kernel_code: got.kernel_code, ...cappedElementIds(got.element_ids), ...blockingDecisionFields(got.refused, run.head, allowPriv), ...nextField(got.next ?? kernelRefusalNext(got.kernel_code, got.element_ids)), nothing_changed: true });
        if (got.output.kind !== "part_types") return json({ status: "refused", message: "This script makes edits; land them with bim_apply_output.", next: NEXT_STEP.applyEdits, nothing_changed: true });
        if (got.hash !== args.output_hash) return json({ status: "stale_preview", message: "The script's output now differs from the preview, so nothing was saved.", next: RERUN_PREVIEW, nothing_changed: true });
        const parts = partRows(got.output);
        if (canonicalJson(parts) !== canonicalJson(args.parts)) return json({ status: "refused", message: `parts differs from the preview's ${clip(JSON.stringify(parts))}, so nothing was saved.`, nothing_changed: true, next: SEND_UNCHANGED });
        if (!got.check.ok) return json({ status: "refused", message: "The parts don't pass the kit's checks.", checks: checkLines(got.check), nothing_changed: true });
        const requestedExports = got.output.exports ?? [];
        const partTarget = requestedExports.length && args.model_id ? exportSourceArgs(args, run.head.modelId) : args;
        const partScopeIssue = (requestedExports.length ? helpers.exportDestinationIssue?.(partTarget) ?? await exportScopeIssue(run.head, requestedExports) : undefined) ?? partExportScopeError(got.output);
        if (partScopeIssue) return json({ status: "refused", message: partScopeIssue, nothing_changed: true });
        if (requestedExports.length > 0 && args.base_revision !== run.slice.revision) {
          return json({ status: "stale_preview", message: "The file destination or model revision differs from the part preview. Preview it again.", next: RERUN_PREVIEW, nothing_changed: true });
        }
        if (!resolved.script.saved && !args.save_as) return json({ status: "refused", message: "An inline script needs save_as (key, name, version) to be saved with its parts.", next: NEXT_STEP.savePartTypes, nothing_changed: true });
        const previewHash = hashApprovalPreview({
          kind: "verified-part-run", sourceHash: resolved.script.seed, scriptId: resolved.script.kept?.id ?? null,
          values, saveAs: resolved.script.saved ? null : args.save_as,
        });
        const advisoryWarnings = got.check.kind === "part_types" ? got.check.types.flatMap((t) => t.warnings.map((w) => `${t.typeId}: ${w}`)) : [];
        const warningSuffix = advisoryWarnings.length > 0 ? ` (${advisoryWarnings.length} advisory connector warning${advisoryWarnings.length === 1 ? "" : "s"})` : "";
        const declined = await gate(helpers, server, extra, {
          tool: SCRIPT_SAVE_PART_TYPE_TOOL,
          projectId: args.project_id,
          ...(partTarget.model_id ? { modelId: partTarget.model_id } : {}),
          summary: `save ${parts.length} part type${parts.length === 1 ? "" : "s"} (${parts.map((p) => p.name).join(", ")}) and the script version to the library${warningSuffix}${requestedExports.length ? ` and export ${requestedExports.length} file(s)` : ""}`,
          outputEvidence: { baseRevision: run.slice.revision, previewHash, outputHash: got.hash },
          ...(requestedExports.length ? { exportDetails: describeScriptExports(requestedExports) } : {}),
          ...(advisoryWarnings.length > 0 ? { reasons: advisoryWarnings.slice(0, MAX_FINDINGS) } : {}),
          tier: "ask_every_time",
        });
        if (declined) return declined;
        const author = helpers.author(extra, lib.callerId);
        let script: ScriptItem;
        let scriptSave: LibrarySaveResult | null = null;
        if (resolved.script.saved) script = resolved.script.saved;
        else {
          const manifest = run.result.ok ? run.result.manifest : undefined;
          if (!args.save_as) return json({ status: "refused", message: "An inline script needs save_as (key, name, version) to be saved with its parts.", next: NEXT_STEP.savePartTypes, nothing_changed: true });
          if (!manifest) return json({ status: "refused", message: "The script machine didn't report the script's manifest; it needs the current development image.", nothing_changed: true });
          const item = scriptItemSchema.safeParse({ id: args.save_as.key, revision: 1, key: args.save_as.key, name: args.save_as.name, version: args.save_as.version, language: "typescript", kit: ">=0.1.0", manifest, source: resolved.script.source, license: "LicenseRef-Firm", authors: [author] });
          if (!item.success) return json({ status: "refused", message: `save_as doesn't make a library script: ${item.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}.`, nothing_changed: true });
          scriptSave = await lib.saveScript(FIRM_SCOPE, item.data);
          if (scriptSave.status === "refused") return json({ status: "refused", message: `The script wasn't saved: ${scriptSave.message}`, nothing_changed: true });
          script = { ...item.data, contentHash: contentHashOf(makeItem("script", item.data)) };
        }
        const items = partTypeItemsFromRun(got.output, { script: { ...script, contentHash: script.contentHash ?? contentHashOf(makeItem("script", script)) }, values, generatedBy: author, generatedAt: (helpers.now?.() ?? new Date()).toISOString() });
        const saved = await lib.savePartTypesFromRun(FIRM_SCOPE, items);
        const refused = saved.filter((s) => s.status === "refused");
        let files: Record<string, unknown> = {};
        if (requestedExports.length > 0) {
          if (saved.length !== items.length || refused.length > 0) {
            files = { export_note: "No file was created because the approved set of part types was not all saved." };
          } else {
            try {
              const stored = new Map((await lib.partTypes()).filter((row) => row.scope === FIRM_SCOPE).map((row) => [row.body.key, row.body.definition]));
              const definitions = items.map((item) => {
                const definition = stored.get(item.key);
                if (!definition || canonicalJson(definition) !== canonicalJson(item.definition)) throw new Error("An approved library definition is no longer the one stored.");
                return { typeId: item.key, definition };
              });
              await drawingEngine(helpers);
              const basis = args.model_id ? await confirmedExportModel(helpers, extra, { project_id: args.project_id, model_id: args.model_id }, run.head) : undefined;
              const source = partLibraryExportModel(basis);
              // This scratch scene only reconstructs already saved library
              // definitions for the renderer. It has no older server peer.
              const compiled = withUpgradePolicy(() => true, () =>
                executeCommand(source, { type: "save_part_types", label: "Export approved library definitions", types: definitions }, { actorId: "script-library-export" }),
              );
              if (!compiled.ok) throw new Error(compiled.error.message);
              const exported = await writeScriptExports(helpers, extra, args, { ...compiled.model, revision: source.revision }, requestedExports, true);
              files = {
                ...exportedFileFields(exported),
                export_source: {
                  kind: "saved_part_types",
                  parts: items.map((item, index) => {
                    const row = saved[index];
                    return { type_id: item.key, library_revision: row?.status === "saved" ? row.summary.revision : row?.status === "up_to_date" ? row.revision : null };
                  }),
                },
              };
            } catch (error) {
              files = { export_note: `The part types were saved, but file export did not finish: ${error instanceof Error ? error.message : String(error)}` };
            }
          }
        }
        return json({
          status: refused.length === 0 ? "saved" : "partly_saved",
          library: "firm",
          ...(scriptSave ? { script: { key: script.key, version: script.version, result: scriptSave.status, approved_for_agents: false } } : {}),
          parts: saved.map((s, i) => ({ type_id: items[i]?.key, result: s.status, ...(s.status === "saved" ? { revision: s.summary.revision, because: s.because } : s.status === "refused" ? { message: s.message } : { revision: s.revision }) })),
          ...(advisoryWarnings.length > 0 ? { warnings: advisoryWarnings.slice(0, MAX_FINDINGS) } : {}),
          ...files,
          message: `${saved.filter((s) => s.status === "saved").length} part type(s) saved to the firm library, ${saved.filter((s) => s.status === "up_to_date").length} already up to date.${scriptSave ? " Other agents can run the script only after a person approves this version." : ""}`,
        });
      } catch (err) {
        if (err instanceof ScriptToolRefusal || err instanceof ScriptOutputError) return json({ status: "refused", message: err.message, nothing_changed: true });
        console.error("[mcp:bim_save_part_type] failed", err);
        return failure(`Not saved: ${err instanceof Error ? err.message : String(err)}. Nothing changed.`);
      }
    },
  );
}

interface SourceInspectArgs {
  readonly lines?: ScriptSourceRange | undefined;
  readonly grep?: string | undefined;
  readonly context?: number | undefined;
}

/** `bim_script_reference({ script_id, lines | grep })`: inspect a kept script's numbered lines or grep matches. */
async function keptScriptInspectAnswer(
  helpers: ScriptToolHelpers,
  extra: unknown,
  scriptId: string,
  inspect: SourceInspectArgs,
): Promise<ToolResult> {
  const store = helpers.previews?.(extra) ?? null;
  if (!store) return json({ found: false, script_id: scriptId, message: NO_KEPT_SCRIPTS });
  const ownerId = (await helpers.library(extra)).callerId;
  const kept = await readKeptScript(store, ownerId, scriptId, nowMs(helpers));
  if (!kept) return json({ found: false, script_id: scriptId, message: SCRIPT_EXPIRED_WORDS });
  if (inspect.grep !== undefined) {
    return json({ script_id: kept.id, reads: kept.reads, ...grepScriptSource(kept.source, inspect.grep, inspect.context) });
  }
  return json({ script_id: kept.id, reads: kept.reads, ...sliceScriptSource(kept.source, inspect.lines ?? { start: 1 }) });
}

/** `bim_script_reference({ library })`: saved scripts (list), or one script's source and manifest (read, optional lines/grep). */
async function libraryAnswer(
  helpers: ScriptToolHelpers,
  extra: unknown,
  action: "list" | "read",
  key?: string,
  version?: string,
  inspect: SourceInspectArgs = {},
): Promise<ToolResult> {
  const lib = await helpers.library(extra);
  const scripts = (await lib.scripts()).map((s) => ({ scope: s.scope, item: s.body }));
  if (action === "list") {
    if (inspect.lines !== undefined || inspect.grep !== undefined || inspect.context !== undefined) {
      return failure('lines, grep, and context require script_id or library: "read" with key (not library: "list").');
    }
    const rows = await Promise.all(
      scripts.map(async ({ scope, item }) => {
        const hash = item.contentHash ?? contentHashOf(makeItem("script", item));
        const approval = await lib.approvals.approvalOf(item.key, hash);
        return { key: item.key, version: item.version, name: item.name, kind: item.manifest.kind, scope, yours: authoredBy(item, lib.callerId), approved_for_agents: approval !== null };
      }),
    );
    return json({ scripts: rows, ...(rows.length === 0 ? { message: "No scripts yet. Write one (bim_script_reference) and preview it with bim_run_script." } : {}) });
  }
  const item = scripts.find((s) => s.item.key === key && (version === undefined || s.item.version === version))?.item;
  if (!item) {
    return json({
      found: false,
      ...(key !== undefined ? { key } : {}),
      ...(version !== undefined ? { version } : {}),
      message: `No script ${key ?? "(key missing)"}${version ? ` ${version}` : ""}. List them first: bim_script_reference({ library: "list" }).`,
    });
  }
  if (inspect.grep !== undefined) {
    return json({ key: item.key, version: item.version, name: item.name, manifest: item.manifest, run_with: { key: item.key, version: item.version }, ...grepScriptSource(item.source, inspect.grep, inspect.context) });
  }
  if (inspect.lines !== undefined) {
    return json({ key: item.key, version: item.version, name: item.name, manifest: item.manifest, run_with: { key: item.key, version: item.version }, ...sliceScriptSource(item.source, inspect.lines) });
  }
  return json({ key: item.key, version: item.version, name: item.name, manifest: item.manifest, source: item.source, run_with: { key: item.key, version: item.version } });
}

type ApplyArgs = ModelArgs & { base_revision: number; output?: Record<string, unknown>; provenance?: { script_hash: string; kit_version: string; client: string }; output_hash: string; label: string; steps: number; changes: { creates: number; edits: number; deletes: number }; approval: "session_allowed" | "ask_every_time" };

/**
 * An outside client's change set (product decision, Nov 4, "one sealed script path",
 * item 4): it ran the open-source kit in its own sandbox. Nothing it says is
 * trusted: the output is parsed and checked by the kernel at the head, its
 * hash, label, step and change counts must match the call (what the card
 * showed), it always asks the person, and it lands as one undo step.
 */
async function applyOutsideOutput(helpers: ScriptToolHelpers, server: McpServer, extra: unknown, args: ApplyArgs, ask: (proposal: ApprovalProposal, fresh?: GateFreshness) => Promise<ToolResult | null>, landedPreviews?: LandedPreviewLedger): Promise<ToolResult> {
  if (!args.provenance) return json({ status: "refused", message: "An output from an outside client needs provenance (script_hash, kit_version, client).", next: NEXT_STEP.outsideProvenance, nothing_changed: true });
  if (args.approval !== "ask_every_time") return json({ status: "refused", message: "An outside client's output asks the person every time; call again with approval: ask_every_time.", next: NEXT_STEP.askEveryTime, nothing_changed: true });
  const scope = helpers.scope(extra, args.project_id);
  const outsideLandingKey = createHash("sha256").update(canonicalJson({
    kind: "outside",
    conversationId: scope.conversationId,
    projectId: args.project_id,
    modelId: args.model_id,
    branch: args.branch ?? null,
    level: args.level ?? null,
    zone: args.zone ?? null,
    scriptHash: args.provenance.script_hash,
    outputHash: args.output_hash,
    baseRevision: args.base_revision,
  })).digest("hex");
  const alreadyLanded = helpers.approvals.pinBaseRevision ? undefined : landedPreviews?.get(outsideLandingKey);
  const callerId = landedPreviews && !helpers.approvals.pinBaseRevision ? (await helpers.library(extra)).callerId : undefined;
  if (alreadyLanded && callerId !== undefined) return replayLanding(helpers, extra, args, callerId, alreadyLanded);
  const evaluateOutside = async (expectedModelId?: string) =>
    helpers.withModel(extra, args, async (session) => {
      const head = session.model();
      pinApplyAccess({ modelId: head.modelId, branch: session.branch?.()?.branchId ?? null, script: false, privateNotes: false });
      if (expectedModelId !== undefined && head.modelId !== expectedModelId) {
        return { stale: "The approved target model changed.", currentRevision: head.revision, modelChanged: true } as const;
      }
      const unnamed = unnamedLineWords(args, head.modelId, session.branch?.() ?? null);
      if (unnamed) return { refuse: unnamed } as const;
      const output = withModelStatePacks(head, () => parseScriptOutput(args.output));
      if (output.kind !== "edits") return { refuse: "Only edits land here; part types are saved by running their script with bim_run_script and bim_save_part_type." } as const;
      if (output.reviewActions) return { refuse: "An action review must go through its kept script preview, not outside output." } as const;
      if (outputHash(output) !== args.output_hash) return { refuse: "output_hash isn't this output's hash." } as const;
      const [batch] = output.batches;
      if (!batch || output.batches.length !== 1) return { refuse: "One result lands as one undo step of at most 500 steps; split the work." } as const;
      if (head.revision < args.base_revision) return { stale: `The model is at Rev ${head.revision}; the output was made at Rev ${args.base_revision}.`, currentRevision: head.revision } as const;
      if (helpers.approvals.pinBaseRevision && head.revision !== args.base_revision) {
        return { stale: `The model is at Rev ${head.revision}; the output was made at Rev ${args.base_revision}. ${STALE_BASE_GUIDANCE}`, currentRevision: head.revision, strictPinned: true } as const;
      }
      const interveningChangedIds = await changesSince(session, args.base_revision, head.revision);
      const policy = session.upgradePolicy();
      const features = sliceFeatures(policy);
      // A raw undo output (#1335) is checked on the history of the session's branch, as its server will decide it.
      const undoStep = undoOfBatch(batch);
      const undo = undoStep ? await readUndoHistory(session, undoStep.revision, head.revision, session.branch?.()?.baseRevision) : undefined;
      // A raw discard output (#1335) is checked on Main at this branch's start, as its server will decide it.
      const discardStep = discardOfBatch(batch);
      const baseRead = discardStep ? (typeof session.branchBase === "function" ? await session.branchBase(discardStep.ids) : { ok: false as const, reason: DISCARD_ON_MAIN }) : null;
      if (baseRead && !baseRead.ok) return { refuse: baseRead.reason } as const;
      const branchBase = baseRead?.ok ? baseRead.base : undefined;
      const outputSlice = sliceModel(head, {}, [], features, {}, undo ? { undo } : {});
      const check = withModelStatePacks(head, () => checkScriptOutput(head, output, { features, ...(undo ? { slice: outputSlice } : {}), ...(branchBase ? { branchBase } : {}) }));
      const change = withModelStatePacks(head, () => editsChange(head, output, outputSlice, branchBase));
      if (!("refused" in change) && change.resolvedStoreys && !features.includes(PROTOCOL_FEATURES.scriptExactReview)) {
        return { refuse: STOREY_PIN_REQUIRED } as const;
      }
      if (head.revision > args.base_revision) {
        if (!check.ok || "refused" in change || differingFields(args, output.label, output.steps, change.summary).length > 0) {
          return { stale: `The model advanced from Rev ${args.base_revision} to Rev ${head.revision} and this output no longer applies cleanly with the same changes.`, currentRevision: head.revision } as const;
        }
        if (change.floorFinish) return { stale: "Review the floor finish target and proposal on the current revision.", currentRevision: head.revision } as const;
        // External outputs have no preview binding for a resolved storey.
        if (change.resolvedStoreys) return { stale: "The output depends on the rise between storeys. Preview again on the current revision.", currentRevision: head.revision } as const;
        const conflicts = conflictingElementsSinceBase(head, args.base_revision, change.changedIds, interveningChangedIds);
        if (conflicts.length > 0) {
          return {
            stale: `The model advanced from Rev ${args.base_revision} to Rev ${head.revision} and elements touched by this output changed in between (${conflicts.slice(0, 8).join(", ")}${conflicts.length > 8 ? ", …" : ""}).`,
            conflicting_element_ids: conflicts,
            currentRevision: head.revision,
          } as const;
        }
      }
      if (!("refused" in change) && change.floorFinish && !features.includes(PROTOCOL_FEATURES.scriptExactReview)) {
        return { refuse: "The model server cannot pin coverage to the reviewed revision." } as const;
      }
      return { head, output, batch, check, change, branch: session.branch?.()?.branchId ?? null, branchRef: session.branch?.() ?? null } as const;
    });
  const verdict = await evaluateOutside();
  if ("refuse" in verdict) return json({ status: "refused", message: verdict.refuse, nothing_changed: true });
  if ("stale" in verdict) {
    return json({
      status: "stale_preview",
      ...("strictPinned" in verdict && verdict.strictPinned ? { code: "stale_base", expected_revision: args.base_revision, current_revision: verdict.currentRevision, next: STALE_BASE_GUIDANCE } : {}),
      message: verdict.stale,
      ...("conflicting_element_ids" in verdict && verdict.conflicting_element_ids ? conflictFields(verdict.conflicting_element_ids) : {}),
      nothing_changed: true,
    });
  }
  const { output, batch } = verdict;
  if (!verdict.check.ok) {
    const checks = checkLines(verdict.check);
    const refused = refusedBatch(verdict.check);
    const refusalText = checks.map((c) => ("message" in c && typeof c.message === "string" ? c.message : "")).join("\n");
    return json({ status: "refused", message: "The kernel refuses this output.", checks, ...(refused ? { kernel_code: refused.kernel_code, ...cappedElementIds(refused.element_ids), ...nextField(refused.next ?? kernelRefusalNext(refused.kernel_code, refused.element_ids)) } : {}), ...blockingDecisionFields(refusalText, verdict.head), nothing_changed: true });
  }
  if ("refused" in verdict.change) return json({ status: "refused", message: verdict.change.refused, kernel_code: verdict.change.kernel_code, ...cappedElementIds(verdict.change.element_ids), ...blockingDecisionFields(verdict.change.refused, verdict.head), ...nextField(verdict.change.next ?? kernelRefusalNext(verdict.change.kernel_code, verdict.change.element_ids)), nothing_changed: true });
  const coverage = verdict.change.floorFinish;
  if (coverage?.problem) return json({ status: "refused", message: coverage.problem, floor_finish_coverage: coverage.result, nothing_changed: true });
  const pinRevision = !!coverage || verdict.change.resolvedStoreys !== undefined;
  const s = verdict.change.summary;
  const differs = differingFields(args, output.label, output.steps, s);
  if (differs.length > 0) return json({ status: "refused", message: `What this call says it does isn't what the output does: ${differs.join("; ")}.`, nothing_changed: true });
  let activeHead = verdict.head;
  let activeBranch = verdict.branch;
  let activeBranchRef = verdict.branchRef;
  let activeRevision = verdict.head.revision;
  let effectiveRebasedFrom = activeRevision > args.base_revision ? args.base_revision : undefined;
  const previewHash = hashApprovalPreview({ kind: "outside-output", provenance: args.provenance, level: args.level ?? null, zone: args.zone ?? null });
  const exports = output.exports ?? [];
  const analyses = output.analyses ?? [];
  const exportIssue = exports.length ? (helpers.exportDestinationIssue?.(exportSourceArgs(args, verdict.head.modelId)) ?? await exportScopeIssue(verdict.head, exports)) : undefined;
  if (exportIssue) return json({ status: "refused", message: exportIssue, nothing_changed: true });
  const plan = helpers.reviewScriptPlan?.(verdict.head, verdict.change.after, verdict.change.changedIds);
  const declined = await ask({ ...editsProposal(exports.length ? { ...args, model_id: verdict.head.modelId } : onLine(args, verdict.head.modelId), output.label, verdict.change, { baseRevision: activeRevision, previewHash, outputHash: args.output_hash }, exports, plan, undefined, undefined, analyses), tier: "ask_every_time" }, freshness(verdict.head, args));
  if (declined) return declined;
  const editArgs = { ...args, base_revision: args.base_revision };
  const outsideAccess = () => ({ modelId: activeHead.modelId, branch: activeBranch, script: false, privateNotes: false });
  const attemptOutsideEdit = async (headForAttempt: typeof activeHead, revForAttempt: number, verifyForAttempt: ReturnType<typeof verificationAfterSave> | undefined) => {
    let mismatchObserved: { readonly currentRevision: number; readonly modelChanged: boolean } | null = null;
    const savedResult = await helpers.edit(
      SCRIPT_APPLY_TOOL,
      extra,
      editArgs,
      editArgs,
      (model) => {
        if (model.revision === revForAttempt && model.modelId === headForAttempt.modelId) {
          return { ok: true, command: pinRevision ? { ...batch, expectedHeadRevision: revForAttempt } : batch };
        }
        mismatchObserved = {
          currentRevision: model.revision,
          modelChanged: model.modelId !== headForAttempt.modelId,
        };
        return {
          ok: false,
          code: "stale_base",
          message: `The target model or revision changed after Rev ${revForAttempt} (now Rev ${model.revision}). ${STALE_BASE_GUIDANCE}`,
        };
      },
      composeAfterSave(
        verifyForAttempt,
        exportsAfterSave(helpers, extra, args, headForAttempt, exports, () => drawingEngine(helpers)),
        analysesAfterSave(helpers, server, extra, args, headForAttempt, analyses),
      ),
    );
    return {
      savedResult,
      mismatchObserved: mismatchObserved as { readonly currentRevision: number; readonly modelChanged: boolean } | null,
    };
  };
  let { savedResult: saved, mismatchObserved } = await attemptOutsideEdit(activeHead, activeRevision, verificationAfterSave(helpers, extra, args, outsideAccess(), { base: verdict.head, after: verdict.change.after, changedIds: verdict.change.changedIds, alternate: verdict.change.alternate }));
  if (mismatchObserved) {
    if (coverage || helpers.approvals.pinBaseRevision || mismatchObserved.modelChanged || mismatchObserved.currentRevision <= activeRevision) {
      return staleBaseToolResult(activeRevision, mismatchObserved.currentRevision, mismatchObserved.modelChanged);
    }
    const retryVerdict = await evaluateOutside(activeHead.modelId);
    if ("refuse" in retryVerdict || "stale" in retryVerdict || !retryVerdict.check.ok || "refused" in retryVerdict.change) {
      const currentRev = "stale" in retryVerdict ? (retryVerdict.currentRevision ?? mismatchObserved.currentRevision) : mismatchObserved.currentRevision;
      return staleBaseToolResult(activeRevision, currentRev, "modelChanged" in retryVerdict, {
        retry_attempted: true,
        ...("stale" in retryVerdict && "conflicting_element_ids" in retryVerdict && retryVerdict.conflicting_element_ids ? conflictFields(retryVerdict.conflicting_element_ids) : {}),
      });
    }
    activeHead = retryVerdict.head;
    activeBranch = retryVerdict.branch;
    activeBranchRef = retryVerdict.branchRef;
    activeRevision = retryVerdict.head.revision;
    effectiveRebasedFrom = args.base_revision;
    const secondAttempt = await attemptOutsideEdit(activeHead, activeRevision, verificationAfterSave(helpers, extra, args, outsideAccess(), { base: retryVerdict.head, after: retryVerdict.change.after, changedIds: retryVerdict.change.changedIds, alternate: retryVerdict.change.alternate }));
    if (secondAttempt.mismatchObserved) {
      return staleBaseToolResult(activeRevision, secondAttempt.mismatchObserved.currentRevision, secondAttempt.mismatchObserved.modelChanged, {
        retry_attempted: true,
      });
    }
    saved = secondAttempt.savedResult;
  }
  const finalResult = withLandedOn(withRebasedField(saved, effectiveRebasedFrom), { head: activeHead, branchRef: activeBranchRef });
  if (callerId !== undefined && exports.length === 0) landedPreviews?.record(outsideLandingKey, finalResult, {
    ...outsideAccess(), callerId,
  });
  return finalResult;
}

/**
 * The model id an apply should name: the branch the preview actually ran on
 * when the host routed a base model id to the caller's current branch
 * (branches.checkout, or a branch argument), else the id
 * the call gave. Never another model, and never for a pinned selection
 * (its context already names the branch).
 */
export function landedModelIdOf<T extends string | undefined>(given: T, pin: unknown, ranOn: string | undefined): T | string {
  if (!given || pin || !ranOn || ranOn === given) return given;
  const ran = parseBranchModelId(ranOn);
  if (!ran) return given;
  const base = parseBranchModelId(given)?.baseModelId ?? given;
  return ran.baseModelId === base ? ranOn : given;
}

/** How a line reads to a person: Main, or the branch by name and id. */
function lineWords(modelId: string, ref?: { readonly branchId: string; readonly name: string } | null): string {
  const parsed = parseBranchModelId(modelId);
  if (!parsed) return "Main";
  return ref && ref.branchId === parsed.branchId ? `branch "${ref.name}" (${ref.branchId})` : `branch ${parsed.branchId}`;
}

/**
 * Why an apply that names no line (a base model_id and no branch) can't land: the host routed it to the
 * connection's current branch, which another agent on the same connection may have checked out after the
 * preview. apply_with always names the line its preview ran on, so this only stops a hand-built call.
 */
function unnamedLineWords(args: { readonly model_id: string; readonly branch?: string }, ranOn: string, ref: BranchRef | null): string | null {
  const ran = parseBranchModelId(ranOn);
  if (args.branch !== undefined || parseBranchModelId(args.model_id) || !ran || ran.baseModelId !== args.model_id) return null;
  const here = lineWords(ranOn, ref);
  return `This apply names no branch, so it would land on this connection's current branch, ${here}, which may have been checked out (by you or another agent on this connection) after the preview. Nothing changed. ` +
    `Use bim_run_script's apply_with.args unchanged: they name the line the preview ran on (branch: "main" for Main). To land on ${here}, preview there with branch: "${ran.branchId}".`;
}

/**
 * Why this apply can't land where it would run: it names no line and would follow the connection's current
 * branch, or its output was previewed on another line (a preview on branch X never lands on branch Y).
 * Null when it lands on the line its preview ran on, or there is no noted preview to compare with.
 */
function applyLineProblem(args: { readonly project_id: string; readonly model_id: string; readonly branch?: string }, pin: unknown, run: RunOnModel, kept: KeptScript | null, outputHash: string): string | null {
  if (pin || !run.branchesAvailable) return null;
  const unnamed = unnamedLineWords(args, run.head.modelId, run.branchRef ?? null);
  if (unnamed) return unnamed;
  const lines = kept ? previewLinesOf(kept, args.project_id, outputHash) : null;
  if (!lines || lines.includes(run.head.modelId)) return null;
  return `This output was previewed on another branch, but this apply would land on ${lineWords(run.head.modelId, run.branchRef)}. Nothing changed. ` +
    "A preview lands only on the line it ran on: use its apply_with.args unchanged, or preview again on the branch you want.";
}

type LandingLine = { readonly head: { readonly modelId: string }; readonly branchRef?: BranchRef | null };

/** A saved answer with the line it landed on: `{ model_id, branch: "main" | { id, name } }`. Other answers unchanged. */
function withLandedOn(result: ToolResult, ran: LandingLine | undefined): ToolResult {
  const first = result.content[0];
  if (!ran || result.isError || !first || first.type !== "text" || !first.text.trimStart().startsWith("{")) return result;
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(first.text) as Record<string, unknown>;
  } catch {
    return result;
  }
  if (body.status !== "saved" || "landed_on" in body) return result;
  // A discussion has its own pull_id and version. Posting there edits neither model.
  if (body.kind === "branch_action" && body.action === "pull_comment") return result;
  const modelId = ran.head.modelId;
  const branchId = parseBranchModelId(modelId)?.branchId;
  const ref = ran.branchRef && ran.branchRef.branchId === branchId ? ran.branchRef : null;
  const landed_on = { model_id: modelId, branch: branchId ? { id: branchId, ...(ref ? { name: ref.name } : {}) } : "main" };
  return { ...result, content: [{ ...first, text: stringifyToolJson({ ...body, landed_on }) }, ...result.content.slice(1)] };
}

/** The call's arguments as an approval names them: on the line the preview ran on (see landedModelIdOf). */
function onLine<T extends { readonly model_id: string; readonly branch?: string }>(args: T, ranOn: string): T {
  const modelId = landedModelIdOf(args.model_id, undefined, ranOn);
  if (modelId === args.model_id) return args;
  const next = { ...args, model_id: modelId };
  delete (next as { branch?: string }).branch;
  return next;
}

/**
 * Said when branches.checkout moved this connection onto a branch (branches.create
 * never does): every later read or preview on the same connection without
 * `branch` goes there, including another agent's that shares it. Previews pin
 * the line they ran on into apply_with, and an apply that would land on another
 * line (or names none and would follow this switch) is refused.
 */
function switchedThreadNote(modelId: string, branchId: string, name: string): string {
  const base = parseBranchModelId(modelId)?.baseModelId ?? modelId;
  return `This connection now works on "${name}": later reads and previews without branch (from any agent sharing this connection) run there. To work elsewhere, pass branch ("main", a branch name or id) or model_id "${base}~${branchId}" explicitly. An apply lands only on the line its preview ran on: use apply_with.args unchanged; an apply that names no branch is refused rather than following this switch.`;
}

/** What a waiting approval compares with later changes: the ids it changes and the ids its script named to read (null past MAX_TOUCHED_IDS). */
function touchedIdsOf(changedIds: readonly string[], reads: ScriptReads | undefined, selection: readonly string[]): readonly string[] | null {
  const explicit = reads?.ids === "selection" ? selection : (reads?.ids ?? []);
  const all = [...new Set([...changedIds, ...explicit])];
  return all.length <= MAX_TOUCHED_IDS && all.every((id) => id.length > 0 && id.length <= 200) ? all : null;
}

/** How to run work too big for one undo step: in parts, each its own preview and apply. */
const SPLIT_WORDS = `Run it in parts: give the script start and count parameters (values: { start: 0, count: ${MAX_EDIT_BATCH_STEPS} }), make only items start to start + count - 1, and preview and apply each part.`;

/** Branch actions an agent may take on a branch without a per-step approval under the branch rule; proposing a merge and closing always ask. */
function eligibleBranchAction(action: ScriptBranchAction): boolean {
  return (action.action === "merge_into" && !action.closeSource) || action.action === "rebase" || action.action === "rebase_from_main";
}

const RULE_CHANGED = "The branch or its approval rule could not be verified again. Preview the work again. Nothing changed.";

/** Whether a result is ordinary branch work the branch rule may cover: model edits only, nothing outside the model, no sign-offs or locks. */
function branchRuleEligible(change: ScriptChangeReport, extras: { readonly exports: number; readonly analyses: number; readonly receipt: boolean }): boolean {
  return !change.summary.crossSystem && !change.summary.touchesSignoffs && extras.exports === 0 && extras.analyses === 0 && !extras.receipt;
}

/**
 * The branch rule for a result that lands on `ranOn` (#1402): set when
 * `ranOn` is a branch and Main's owner has explicitly allowed unattended work.
 * Read from Main's head at the time it's asked (one session on Main's
 * shared records), so the owner's change takes effect on the next apply.
 */
async function branchRuleFor(helpers: ScriptToolHost, extra: unknown, projectId: string, ranOn: string | undefined,
  merge?: { readonly source: BranchRef; readonly target: BranchRef } | null): Promise<BranchRuleGrant | undefined> {
  const on = ranOn ? parseBranchModelId(ranOn) : null;
  if (!on || (merge && (merge.target.modelId !== ranOn || merge.source.baseModelId !== on.baseModelId))) return undefined;
  try {
    if (!(await helpers.authorize(extra, { action: "script.run", projectId })).ok) return undefined;
    const verified = await helpers.withModel(extra, { project_id: projectId, model_id: on.baseModelId, branch: "main", level: GLOBAL_LEVEL }, async (main) => {
      if (main.model().modelId !== on.baseModelId || main.branch() || branchApprovalsOf(main.model().settings) !== "none") return false;
      // An unsupported request or missing permission cannot prove the copy's
      // role. A merge also needs proof for the copy supplying the work.
      const answer = await main.lineageRequest({ type: "lineage_list" });
      if (answer.type !== "lineages") return false;
      const eligible = (id: string) => answer.lineages.some((line) =>
        line.id === id && Boolean(line.parent?.lineageId) && line.state === "open" && line.role === "proposal");
      return eligible(on.branchId) && (!merge || eligible(merge.source.branchId));
    });
    return verified === true ? { projectId, baseModelId: on.baseModelId, branchId: on.branchId, approvals: "none" } : undefined;
  } catch (err) {
    // Unreadable rule: ask, as Main does.
    console.error("[bim-mcp] reading the branch approval rule failed; asking for approval", { modelId: on.baseModelId, err });
    return undefined;
  }
}

/** Fields a preview carries when its result would land under the branch rule. */
function branchRuleFields(rule: BranchRuleGrant | undefined): Record<string, unknown> {
  return rule ? { lands_without_approval: true, approval_rule: "The owner enabled unattended work on eligible development branches with branches.setApprovals. bim_apply_output still re-runs and re-checks it." } : {};
}

function hashApprovalPreview(fields: object): string {
  return `sha256:${createHash("sha256").update(canonicalJson(fields)).digest("hex")}`;
}

function partExportScopeError(output: Extract<ScriptOutput, { kind: "part_types" }>): string | null {
  if (!output.exports?.length) return null;
  const ids = new Set(output.types.map((row) => row.typeId));
  if (output.exports.some((r) => r.scope.kind !== "elements" || r.scope.ids.some((id) => !ids.has(id)))) {
    return "A library part export can only select the part-type IDs saved by this script. Choose those IDs, or use a saved-model export for a model scope.";
  }
  return null;
}

/** What the person is asked before a script result lands in the model. */
function editsProposal(
  args: ModelArgs,
  label: string,
  change: ScriptChangeReport,
  outputEvidence: NonNullable<ApprovalProposal["outputEvidence"]>,
  exports: readonly ScriptExportRequest[],
  planReview: ApprovalProposal["planReview"],
  pin?: AssistantSelectionContext,
  boundHash?: string,
  analyses: readonly ScriptAnalysisRequest[] = [],
): ApprovalProposal {
  const s = change.summary;
  const hasAnalysisWriteback = analyses.some((a) => a.writeback === true);
  const reasons = [
    ...(pin ? [`Selection attached at Rev ${pin.revision} on ${pin.branch_id ?? "Main"} (${pin.element_ids.length} selected). This is the preview, not a saved change.`] : []),
    ...(change.tier.tier === "ask_every_time" ? change.tier.reasons : []),
    ...(hasAnalysisWriteback ? [`Post-commit external analysis writeback (${analyses.filter((a) => a.writeback).map((a) => a.engine).join(", ")}) requires approval.`] : []),
  ];
  const postSteps: string[] = [];
  if (exports.length) postSteps.push(`export ${exports.length} file(s)`);
  if (analyses.length) postSteps.push(`run ${analyses.length} external analysis${analyses.length === 1 ? "" : "es"}${hasAnalysisWriteback ? " with writeback" : ""}`);
  return {
    tool: SCRIPT_APPLY_TOOL,
    projectId: args.project_id,
    modelId: args.model_id,
    ...(change.branchApprovalChange ? { changesBranchApprovals: true as const } : {}),
    ...(change.floorFinish?.approval ? { changesCoverage: true as const } : {}),
    summary: (change.floorFinish?.approval ? change.floorFinish.approval + " " : "") + (change.branchApprovalChange === "none"
      ? "Allow unattended agent edits, deletes, merges and rebases on eligible development branches of this model. Main still requires approval. "
      : change.branchApprovalChange === "each_step" ? "Require approval for every agent edit on this model’s branches. " : "") +
      `land "${label}" (the agent's description) in model ${args.model_id} as one undo step: ${s.creates} new, ${s.edits} changed, ${s.deletes} deleted${postSteps.length ? `, then ${postSteps.join(" and ")}` : ""}`,
    tier: exports.length > 0 || hasAnalysisWriteback ? "ask_every_time" : change.tier.tier,
    outputEvidence,
    ...(planReview ? { planReview } : {}),
    ...(exports.length > 0 ? { exportDetails: describeScriptExports(exports) } : {}),
    ...(reasons.length > 0 ? { reasons } : {}),
    ...(pin && boundHash ? { previewBinding: boundHash } : {}),
    ...(change.consequences ? { consequences: change.consequences } : {}),
  };
}


/** The label the kit gives a result whose script never called ctx.label. */
function defaultLabel(steps: number): string {
  return `${steps} edit${steps === 1 ? "" : "s"} by script`;
}

const RERUN_PREVIEW = "Run bim_run_script again and show the person the new preview.";
const SEND_UNCHANGED = "Send the preview's apply_with.args unchanged; there is no need to run the script again.";

/** Each field of the call that differs from what the result does, named with the preview's value. */
function differingFields(args: { label: string; steps: number; changes: { creates: number; edits: number; deletes: number } }, label: string, steps: number, s: { creates: number; edits: number; deletes: number }): string[] {
  const out: string[] = [];
  if (label !== args.label) out.push(`label differs from the preview's ${JSON.stringify(label)}`);
  if (steps !== args.steps) out.push(`steps differs from the preview's ${steps}`);
  for (const key of ["creates", "edits", "deletes"] as const) if (s[key] !== args.changes[key]) out.push(`changes.${key} differs from the preview's ${s[key]}`);
  return out;
}

/**
 * Why an approved call doesn't land, or null. When the model moved forward
 * cleanly (`HEAD > base_revision`) without `selection_context` or
 * `action_receipt_id` and the script's output hash, checks, and change counts
 * are identical at HEAD, the call rebases cleanly onto HEAD. If the intervening
 * revision changed what the script read or emitted, or if a strict revision pin
 * (`selection_context` / `action_receipt_id`) is active, it returns
 * `stale_preview`. A field of the call itself that differs from the preview
 * (label, steps, changes, approval) is refused and named: send apply_with.args
 * unchanged.
 */
function mismatch(args: { output_hash: string; label: string; steps: number; changes: { creates: number; edits: number; deletes: number }; approval: string; base_revision: number; selection_context?: AssistantSelectionContext | undefined; action_receipt_id?: string | undefined; linked_revisions?: readonly string[] | undefined }, got: Checked, run: RunOnModel, strictRevisionOverride = false, reads?: ScriptReads): { status: "stale_preview" | "refused"; code?: "stale_base" | "stale_linked_revisions"; expected_revision?: number; current_revision?: number; current_linked_revisions?: readonly string[]; message: string; next: string; conflicting_element_ids?: readonly string[] } | null {
  const rerun = RERUN_PREVIEW;
  const strictRevision = strictRevisionOverride || args.selection_context !== undefined || args.action_receipt_id !== undefined;
  if (run.slice.revision < args.base_revision || (strictRevision && run.slice.revision !== args.base_revision)) {
    return {
      status: "stale_preview",
      code: "stale_base",
      expected_revision: args.base_revision,
      current_revision: run.slice.revision,
      message: `The model is at Rev ${run.slice.revision}; the preview read Rev ${args.base_revision}.`,
      next: `${rerun} ${STALE_BASE_GUIDANCE}`,
    };
  }
  const advanced = run.slice.revision > args.base_revision;
  const linkedNow = run.linkedRevisions ?? [];
  if (args.linked_revisions !== undefined && canonicalJson(args.linked_revisions) !== canonicalJson(linkedNow)) {
    return {
      status: "stale_preview",
      code: "stale_linked_revisions",
      current_linked_revisions: linkedNow,
      message: linkedNow.length
        ? `The linked models changed since the preview: it read ${revisionWords(args.linked_revisions)}, and Main now registers ${revisionWords(linkedNow)}.`
        : `The preview read linked ${revisionWords(args.linked_revisions)}, which this copy can no longer read. Check the linked models and your access on Main.`,
      next: rerun,
    };
  }
  // A merge verifies this hash together with both branch heads after the server returns its read-only plan.
  const needsMergePlan = got.output.kind === "branch_action" && got.output.branchAction.action === "merge_into";
  if (!needsMergePlan && scriptPreviewHash(got.hash, args.selection_context, run.head.modelId, run.linkedRevisions) !== args.output_hash) {
    return {
      status: "stale_preview",
      message: advanced
        ? `The model advanced from Rev ${args.base_revision} to Rev ${run.slice.revision} and the script's output now differs from the preview.`
        : "The script's output now differs from the preview.",
      next: rerun,
    };
  }
  if (advanced && !got.check.ok) {
    return {
      status: "stale_preview",
      message: `The model advanced from Rev ${args.base_revision} to Rev ${run.slice.revision} and the script's output no longer passes checks at HEAD.`,
      next: rerun,
    };
  }
  if (got.output.kind === "branch_action") {
    if (got.output.label !== args.label) {
      return { status: "refused", message: `label differs from the preview's ${JSON.stringify(got.output.label)}; send apply_with.args unchanged.`, next: SEND_UNCHANGED };
    }
    if (args.approval === "session_allowed" && got.change.tier.tier !== "session_allowed") {
      return {
        status: "refused",
        message: `approval differs from the preview's "ask_every_time": this action needs the person's approval each time (${got.change.tier.tier === "ask_every_time" ? got.change.tier.reasons.join(" ") : ""}); call again with approval: ask_every_time.`,
        next: SEND_UNCHANGED,
      };
    }
    return null;
  }
  if (got.output.kind !== "edits") return null;
  if (advanced) {
    const explicitReads = reads?.ids === "selection" ? run.slice.selection : (reads?.ids ?? []);
    const conflicts = conflictingElementsSinceBase(
      run.head,
      args.base_revision,
      [...got.change.changedIds, ...explicitReads],
      run.interveningChangedIds,
    );
    if (conflicts.length > 0) {
      return {
        status: "stale_preview",
        message: `The model advanced from Rev ${args.base_revision} to Rev ${run.slice.revision} and elements touched by this preview changed in between (${conflicts.slice(0, 8).join(", ")}${conflicts.length > 8 ? ", …" : ""}).`,
        conflicting_element_ids: conflicts,
        next: rerun,
      };
    }
  }
  const differs = differingFields(args, got.output.label, got.output.steps, got.change.summary);
  if (differs.length > 0) {
    if (advanced && got.output.label === args.label && got.output.steps === args.steps) {
      return {
        status: "stale_preview",
        message: `The model advanced from Rev ${args.base_revision} to Rev ${run.slice.revision} and the resulting change counts now differ (${differs.join("; ")}).`,
        next: rerun,
      };
    }
    const orLabel = differs.some((d) => d.startsWith("label ")) ? ", or set the label in the script with ctx.label(...)" : "";
    return { status: "refused", message: `${differs.join("; ")}; send apply_with.args unchanged${orLabel}.`, next: SEND_UNCHANGED };
  }
  if (args.approval === "session_allowed" && !got.output.reviewActions && (got.output.exports?.length ?? 0) > 0) return { status: "refused", message: "Saving the requested files requires approval of this exact output every time.", next: SEND_UNCHANGED };
  if (args.approval === "session_allowed" && !got.output.reviewActions && (got.output.analyses?.some((a) => a.writeback === true) ?? false)) return { status: "refused", message: "Running external analysis writeback requires approval of this exact output every time.", next: SEND_UNCHANGED };
  if (args.approval === "session_allowed" && got.change.tier.tier !== "session_allowed") return { status: "refused", message: `approval differs from the preview's "ask_every_time": this result needs the person's approval each time (${got.change.tier.tier === "ask_every_time" ? got.change.tier.reasons.join(" ") : ""}); call again with approval: ask_every_time.`, next: SEND_UNCHANGED };
  return null;
}
