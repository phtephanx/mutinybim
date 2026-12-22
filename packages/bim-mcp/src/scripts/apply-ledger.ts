import { AsyncLocalStorage } from "node:async_hooks";
import { stringifyToolJson } from "../answers";
import type { ToolResult } from "../host";

/**
 * A long `bim_apply_output` answers "pending" instead of timing out.
 *
 * An MCP client gives up on a tool call after about 60 s (the SDK's default
 * request timeout); some after 120 s. A slow model server (reads of 25 s),
 * a large result or a person who has not approved yet can keep an apply
 * longer than that. The client then reports a timeout while the apply goes
 * on and may still save, so the agent cannot tell whether anything landed.
 *
 * Each key binds the exact `apply_with.args` to the caller and conversation
 * or a host-supplied reconnect scope. The ledger answers within `APPLY_ANSWER_MS`: with its result, or with `pending`
 * (what it waits for, the approval link when the host has one, an
 * `apply_id`). The apply carries on. The same call again (same
 * `apply_with.args`) joins a retained apply: `pending` while it
 * runs, then the result it ended with. Nothing about approval changes: the
 * apply still lands only after the person approves it.
 *
 * A server render (`rendering.renderStill` / `renderFlythrough`) can run for
 * minutes, and a long sheet set can take most of one to print, in an apply or
 * in a read-only `bim_run_script`. A run uses the same
 * ledger (`tool: "bim_run_script"`), but answers pending only once a render
 * or a print has started: any other run answers when it ends, as before. The same
 * arguments again join the render and then read the run's answer, once. While
 * a call waits, render progress goes to the client as MCP progress
 * notifications when it sent a progressToken.
 */

/** How long an apply works before it answers pending: well under the 60 s an MCP client waits by default. */
export const APPLY_ANSWER_MS = 40_000;
/** Applies one tool server tracks at once (a running one may be waiting up to the host's approval window). */
export const MAX_RUNNING_APPLIES = 256;
const MAX_ENDED = 256;
/** How long an ended apply that answered pending can still be read. */
const ENDED_KEEP_MS = 24 * 60 * 60_000;

export type ApplyPhase = "checking" | "approval" | "saving" | "rendering";

/** How far a long call is: `done` 0 to 1, and what it is doing, in words. */
export interface LongCallProgress {
  readonly done: number;
  readonly message: string;
}

/** The tools whose long calls the ledger answers. */
export type LongCallTool = "bim_apply_output" | "bim_run_script";

/** Where the person approves, as a gate announces it while it waits. */
export interface ApprovalWaiting {
  readonly url?: string;
  readonly message: string;
}

/** Bind a replay to what the original call actually read, not a mutable branch name. */
export interface ApplyAccess {
  readonly modelId: string;
  readonly branch: string | null;
  readonly script: boolean;
  readonly privateNotes: boolean;
}

interface Running {
  access: ApplyAccess | undefined;
  readonly id: string;
  readonly callerId: string;
  readonly startedAt: number;
  phase: ApplyPhase;
  approval: ApprovalWaiting | undefined;
  answeredPending: boolean;
  done: Promise<ToolResult>;
  progress: LongCallProgress | undefined;
  /** Calls waiting on this one that asked for progress notifications. */
  readonly listeners: Set<(progress: LongCallProgress) => void>;
  /** Settles once this call may answer pending (an apply at once; a run once a render or a print starts). */
  readonly pendable: Promise<void>;
  readonly markPendable: () => void;
}

const current = new AsyncLocalStorage<Running>();

export function pinApplyAccess(access: ApplyAccess): void {
  const running = current.getStore();
  if (running) running.access ??= access;
}

/** Inside an apply: what it waits for now (the gate and the edit say it). */
export function setApplyPhase(phase: ApplyPhase): void {
  const running = current.getStore();
  if (running) running.phase = phase;
}

/**
 * Inside a ledger call: a render's or a print's progress. The call is now rendering (a run
 * may answer pending from here on), and every waiting call that sent a
 * progressToken gets an MCP progress notification. A no-op outside one.
 */
export function reportLongCallProgress(progress: LongCallProgress): void {
  const running = current.getStore();
  if (!running) return;
  running.phase = "rendering";
  running.progress = { done: Math.max(0, Math.min(1, Number.isFinite(progress.done) ? progress.done : 0)), message: progress.message.slice(0, 300) };
  running.markPendable();
  for (const listener of running.listeners) listener(running.progress);
}

/**
 * Inside an apply: how a gate names where the person approves while it waits,
 * and whether the call already answered pending. Absent outside an apply.
 */
export function applyApprovalHooks(): { waiting(where: ApprovalWaiting): void; answeredPending(): boolean } | undefined {
  const running = current.getStore();
  if (!running) return undefined;
  return {
    waiting(where) {
      running.approval = { message: where.message.slice(0, 600), ...(where.url ? { url: where.url.slice(0, 600) } : {}) };
    },
    answeredPending: () => running.answeredPending,
  };
}

export interface ApplyLedgerOptions {
  readonly answerMs?: number;
  readonly now?: () => number;
  /** An apply that answered pending ended: its result, for the host to settle what it tracks for that call. */
  readonly ended?: (extra: unknown, result: ToolResult) => void | Promise<void>;
  /** Whose calls these are (default `bim_apply_output`): the words, the id, and when a call may answer pending. */
  readonly tool?: LongCallTool;
}

export interface ApplyCall {
  /** A fresh creation preview has a unique identity even when its source has not changed. */
  readonly distinctCreation?: boolean;
  /** The apply's identity: retry scope, caller and exact apply_with.args. */
  readonly key: string;
  readonly callerId: string;
  readonly extra: unknown;
  readonly modelId: string | undefined;
  /** The apply itself, run once. */
  readonly work: () => Promise<ToolResult>;
  /** Before an earlier apply's result is shown again: the caller may still read this model (refusal otherwise). */
  readonly stillAllowed: (access: ApplyAccess | undefined) => Promise<boolean>;
}

export interface ApplyLedger {
  answer(call: ApplyCall): Promise<ToolResult>;
}

const json = (value: unknown): ToolResult => ({ content: [{ type: "text", text: stringifyToolJson(value) }] });

/** A refused retry cannot undo earlier work or promise that pending work will stop. `nothing_changed` is about the retry; the message says what the first call may have done. */
export function refusedReplay(state: "pending" | "ended" | "unknown"): ToolResult {
  return json({
    status: "refused",
    message: "Cannot verify access to the original result. This retry changed nothing. If the first call was an apply, it may already have saved, or may still save. Check the model and your permissions before trying again.",
    ...(state === "pending" ? { apply_pending: true } : state === "ended" ? { nothing_changed: true } : {}),
  });
}

interface Receipt { readonly action?: unknown; readonly status?: unknown; readonly kind?: unknown; readonly exported_files?: unknown }

function receiptOf(result: ToolResult): Receipt {
  const first = result.content[0];
  if (result.isError || !first || first.type !== "text") return {};
  try {
    const parsed: unknown = JSON.parse(first.text);
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function statusOf(result: ToolResult): string | undefined {
  const { status } = receiptOf(result);
  return typeof status === "string" ? status : undefined;
}

/**
 * A saved model edit pins the revision it was previewed on, so the same call
 * again can only be a retry. A branch action (rebase, propose a merge,
 * comment, close, checkout) can be asked for again with the same arguments
 * after other work: it must run, not read the last one's "saved".
 */
function onlyARetry(result: ToolResult, call: ApplyCall): boolean {
  const { status, kind, action } = receiptOf(result);
  return status === "saved" && (kind !== "branch_action" || (call.distinctCreation === true && action === "create"));
}

const READ_AGAIN = "Call bim_apply_output again with exactly the same apply_with.args to read this apply's result. While the server retains the apply, this joins it or reads its ending. Do not preview it again or split the script. After a restart, sign-in change or long delay, check the model before retrying.";
const READ_RUN_AGAIN = "Call bim_run_script again with exactly the same arguments to read this run's answer. The render or print goes on on the server and runs once: while it runs the answer is pending again; once it ends you get the run's whole answer with its exported_files, once. Changing the script, values or model starts a new render.";

interface ToolWords {
  readonly idField: "apply_id" | "run_id";
  readonly idPrefix: string;
  readonly next: string;
  readonly tooMany: string;
  readonly failed: (message: string) => string;
  /** A run answers pending only once it renders; an apply whenever it is late. */
  readonly pendingAtOnce: boolean;
}

const TOOL_WORDS: Readonly<Record<LongCallTool, ToolWords>> = {
  bim_apply_output: {
    idField: "apply_id",
    idPrefix: "apply_",
    next: READ_AGAIN,
    tooMany: "Too many applies are still running on this connection. Wait for one to end, then send this again.",
    failed: (message) => `Not applied: ${message}. Nothing changed.`,
    pendingAtOnce: true,
  },
  bim_run_script: {
    idField: "run_id",
    idPrefix: "run_",
    next: READ_RUN_AGAIN,
    tooMany: "Too many runs are still running on this connection. Wait for one to end, then send this again.",
    failed: (message) => `The script couldn't be run: ${message}. Nothing changed.`,
    pendingAtOnce: false,
  },
};

function waitingWords(running: Running, tool: LongCallTool): string {
  if (running.phase === "rendering") {
    const doing = running.progress?.message ?? "Rendering on the server.";
    return tool === "bim_apply_output" ? `The change is saved; its files are being made from the saved revision. ${doing}` : doing;
  }
  if (running.phase === "approval") {
    const waiting = running.approval?.url ? `Waiting for the person to approve it at ${running.approval.url}.` : running.approval?.message.replace(/\.?$/, ".") ?? "Waiting for the person to approve it.";
    return `${waiting} Nothing is saved until they approve.`;
  }
  if (running.phase === "saving") return "Approved and sent; waiting for the model server to confirm the save.";
  return "Still re-running and checking the script on the model (the model server is slow).";
}

function pendingBody(running: Running, modelId: string | undefined, now: number, tool: LongCallTool): ToolResult {
  const words = TOOL_WORDS[tool];
  return json({
    status: "pending",
    [words.idField]: running.id,
    waiting_for: running.phase,
    ...(running.phase === "approval" && running.approval?.url ? { approval_url: running.approval.url } : {}),
    ...(running.phase === "rendering" && running.progress ? { progress_percent: Math.floor(running.progress.done * 100) } : {}),
    running_s: Math.max(0, Math.round((now - running.startedAt) / 1000)),
    message: `Not finished yet: ${waitingWords(running, tool)}`,
    next: words.next,
    ...(modelId ? { model_id: modelId } : {}),
  });
}

type ProgressExtra = {
  readonly _meta?: { readonly progressToken?: string | number };
  readonly sendNotification?: (notification: { method: string; params?: Record<string, unknown> }) => Promise<void>;
};

/** MCP progress notifications for a call that sent a progressToken, in percent, only ever rising. */
function progressNotifier(extra: unknown): ((progress: LongCallProgress) => void) | undefined {
  if (typeof extra !== "object" || extra === null) return undefined;
  const { _meta, sendNotification } = extra as ProgressExtra;
  const progressToken = _meta?.progressToken;
  if (progressToken === undefined || typeof sendNotification !== "function") return undefined;
  let last = -1;
  return (progress) => {
    const percent = Math.floor(progress.done * 1000) / 10;
    if (percent <= last) return;
    last = percent;
    sendNotification({ method: "notifications/progress", params: { progressToken, progress: percent, total: 100, message: progress.message } }).catch(() => {
      // A client that went away no longer needs progress; the call goes on.
    });
  };
}

export function createApplyLedger(options: ApplyLedgerOptions = {}): ApplyLedger {
  const tool = options.tool ?? "bim_apply_output";
  const words = TOOL_WORDS[tool];
  const answerMs = options.answerMs ?? APPLY_ANSWER_MS;
  // Reserve time inside the 40 s deadline to check access before revealing a link.
  const initialWaitMs = Math.min(answerMs, APPLY_ANSWER_MS - 5_000);
  const now = options.now ?? Date.now;
  const running = new Map<string, Running>();
  /**
   * Results the caller may not have read: every apply that answered pending, and every saved model edit. A client
   * that gave up while the server was busy never saw a pending answer; its retry reads the save instead of running
   * again. An edit that wrote files is kept only when it answered pending, as its files have their own list.
   */
  const ended = new Map<string, { readonly answeredPending: boolean; readonly access: ApplyAccess | undefined; readonly callerId: string; readonly result: ToolResult; readonly at: number; readonly applyId: string }>();

  const forget = () => {
    const cutoff = now() - ENDED_KEEP_MS;
    for (const [key, item] of ended) if (item.at < cutoff) ended.delete(key);
    while (ended.size > MAX_ENDED) {
      const oldest = ended.keys().next().value;
      if (oldest === undefined) break;
      ended.delete(oldest);
    }
  };

  async function shown(call: ApplyCall, access: ApplyAccess | undefined, result: ToolResult, applyId?: string, budgetMs = APPLY_ANSWER_MS): Promise<ToolResult> {
    const kept = ended.get(call.key);
    let allowed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // A slow authorization read must not turn a status poll into a client timeout.
      const timeout = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), budgetMs);
        timer.unref?.();
      });
      allowed = await Promise.race([call.stillAllowed(access), timeout]);
    } catch {
      allowed = false;
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!allowed) return refusedReplay(statusOf(result) === "pending" ? "pending" : "ended");
    // A waiting poll and a later retry must both pass the read check before
    // consuming a one-shot result, even when the action itself ended refused.
    // A second reader may already have consumed it and started new work.
    if (kept?.result === result && !onlyARetry(result, call) && ended.get(call.key) === kept) ended.delete(call.key);
    return applyId ? withCallId(result, words.idField, applyId) : result;
  }

  async function await_(call: ApplyCall, entry: Running, budgetMs: number, initial = false): Promise<ToolResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Late once the budget is spent and the call may answer pending (a run: once it renders).
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => void entry.pendable.then(() => resolve("late")), budgetMs);
      timer.unref?.();
    });
    const notify = progressNotifier(call.extra);
    if (notify) {
      entry.listeners.add(notify);
      if (entry.progress) notify(entry.progress);
    }
    try {
      const first = await Promise.race([entry.done, late]);
      if (first !== "late") return first;
      entry.answeredPending = true;
      const result = pendingBody(entry, call.modelId, now(), tool);
      // Check the same snapshot that produced the link, before a later
      // transition to "saving" can change the phase. Polls check below.
      if (initial && entry.phase === "approval" && entry.approval) {
        return shown(call, entry.access, result, undefined, APPLY_ANSWER_MS - budgetMs);
      }
      return result;
    } finally {
      if (timer) clearTimeout(timer);
      if (notify) entry.listeners.delete(notify);
    }
  }

  return {
    async answer(call) {
      forget();
      const before = ended.get(call.key);
      if (before) {
        if (before.callerId !== call.callerId) return refusedReplay("unknown");
        return shown(call, before.access, before.result, before.answeredPending ? before.applyId : undefined);
      }
      const joined = running.get(call.key);
      if (joined) {
        if (joined.callerId !== call.callerId) return refusedReplay("unknown");
        // Concurrent callers share the initial wait. Only shorten polls once
        // a pending answer has actually been sent, or an ordinary concurrent
        // save would enter the pending cache after just one second.
        const waitMs = joined.answeredPending ? Math.min(1_000, initialWaitMs) : initialWaitMs;
        const result = await await_(call, joined, waitMs);
        return shown(call, joined.access, result, joined.answeredPending ? joined.id : undefined, APPLY_ANSWER_MS - waitMs);
      }
      if (running.size >= MAX_RUNNING_APPLIES) {
        return json({ status: "refused", message: words.tooMany, nothing_changed: true });
      }
      const pendable = Promise.withResolvers<void>();
      if (words.pendingAtOnce) pendable.resolve();
      const entry: Running = {
        access: undefined,
        id: `${words.idPrefix}${call.key.slice(0, 24)}`,
        callerId: call.callerId,
        startedAt: now(),
        phase: "checking",
        approval: undefined,
        answeredPending: false,
        done: Promise.resolve(json({})),
        progress: undefined,
        listeners: new Set(),
        pendable: pendable.promise,
        markPendable: () => pendable.resolve(),
      };
      entry.done = current.run(entry, async () => {
        try {
          return await call.work();
        } catch (err) {
          return { content: [{ type: "text" as const, text: words.failed(err instanceof Error ? err.message : String(err)) }], isError: true };
        }
      });
      running.set(call.key, entry);
      void entry.done.then(async (result) => {
        running.delete(call.key);
        const { answeredPending } = entry;
        if (!answeredPending && (tool !== "bim_apply_output" || !onlyARetry(result, call) || receiptOf(result).exported_files !== undefined)) return;
        ended.set(call.key, { answeredPending, access: entry.access, callerId: entry.callerId, result, at: now(), applyId: entry.id });
        forget();
        if (!answeredPending) return;
        try {
          await options.ended?.(call.extra, result);
        } catch (err) {
          console.error(`[mcp:${tool}] settling a call that answered pending failed`, err);
        }
      });
      return await_(call, entry, initialWaitMs, true);
    },
  };
}

/** The call's id beside an earlier result read again, so the agent can match it to the pending answer. */
function withCallId(result: ToolResult, idField: ToolWords["idField"], applyId: string): ToolResult {
  const [first, ...rest] = result.content;
  if (result.isError || !first || first.type !== "text") return result;
  try {
    const parsed = JSON.parse(first.text) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return result;
    return { ...result, content: [{ ...first, text: stringifyToolJson({ ...parsed, [idField]: applyId }) }, ...rest] };
  } catch {
    return result;
  }
}
