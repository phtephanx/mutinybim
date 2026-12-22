/**
 * Asking the person before an outside assistant changes a model.
 *
 * In order, the first way that works:
 * 1. The assistant's own approval box (MCP elicitation, form mode), when
 *    the assistant has one and the request has no plan review. The person answers there.
 * 2. An approval page in this app (/approvals/<id>). An assistant that can
 *    open links (MCP elicitation, URL mode) is asked to show it; the tool
 *    call waits a little under a minute for the answer, sending progress.
 * 3. If no one answered by then, the request stays on the approvals page
 *    for 30 minutes. An edit lands the moment the person approves it there;
 *    a script's output lands when the assistant sends it again.
 *
 * Requests are kept in the account database, so a restart of the server
 * loses none of them: an edit approved after a restart still lands, and a
 * retry approved before it still matches.
 *
 * Nothing here can be approved by the assistant: only the signed-in person
 * on the page, or the person in the assistant's own approval box.
 */
import { randomUUID } from "node:crypto";
import type { ScriptReviewFeedback } from "@permitzip/bim-mcp";
import { requestedPlanReview, returnedPlanReview, type ReturnedPlanReview } from "./approval-feedback";
import { approvalPlanEvidence } from "./approval-plan";
import type { AssistantApprovalRow, AssistantApprovalState, Db } from "./db";
import { keyedQueue } from "./keyed-queue";

export const APPROVAL_WAIT_MS = 50_000;
export const APPROVAL_KEEP_MS = 30 * 60_000;
const PROGRESS_EVERY_MS = 10_000;
/** The account database didn't answer: try again after this long. */
const TRY_AGAIN_MS = 5_000;
const TRIES = 12;
const APPLYING_WORDS = "Approved. Applying it now.";
const SEND_AGAIN_WORDS = "Approved. Tell your assistant to send it again; it lands then.";
const INTERRUPTED_WORDS = "Approved, but the app was interrupted before it could confirm the change. Check whether it is in the model before asking your assistant again.";
const EXPIRED_WORDS = "Nobody approved it within 30 minutes, so it was dropped. Nothing changed.";

export type ApprovalState = AssistantApprovalState;

export interface PendingApproval {
  readonly id: string;
  readonly userId: string;
  readonly clientName: string;
  readonly modelId: string;
  readonly modelName: string;
  /** One line the person reads: what lands and where. */
  readonly summary: string;
  readonly details: readonly string[];
  readonly createdAt: number;
  /** "edit": lands on approval even after the call returned. "retry": the assistant sends it again (a script's output). */
  readonly kind: "edit" | "retry";
  /** The request a retry must match (retry kind). */
  readonly key: string | null;
  readonly state: ApprovalState;
  /** What happened after the person answered, in words. */
  readonly outcome: string | null;
  /** What an approval applies, kept from the start, or (for a retry) optional presentation evidence, never an executable command. */
  readonly landing: unknown;
}

/** What the app shows about a request that is waiting for the person: only words they read, and where to answer. */
export interface WaitingApproval {
  readonly id: string;
  readonly assistant: string;
  /** The exact model or copy; empty for a library save. */
  readonly modelId: string;
  readonly modelName: string;
  readonly title: string;
  readonly askedAt: number;
  readonly href: string;
  readonly hasPlan?: true;
}

/** The request as one line a person reads: what changes and in which model by name, never a model id. */
export function approvalTitle(item: Pick<PendingApproval, "summary" | "modelId" | "modelName">): string {
  const where = `in “${item.modelName}”`;
  // The label is the agent's own description of its change: the summary marks it so.
  const landing = /^land "([\s\S]*)"(?: \(the agent's description\))? in model \S+ as one undo step: ([\s\S]+)$/.exec(item.summary);
  if (landing) return `${landing[1] ?? ""} — ${landing[2] ?? ""}, ${where}`;
  const named = item.modelId ? item.summary.split(` in model ${item.modelId}`).join(` ${where}`) : item.summary;
  const text = !item.modelId || named.includes(where) ? named : `${named}, ${where}`;
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

export function toWaiting(item: PendingApproval): WaitingApproval {
  return { id: item.id, assistant: item.clientName, modelId: item.modelId, modelName: item.modelName, title: approvalTitle(item), askedAt: item.createdAt, href: `/approvals/${item.id}`, ...(item.kind === "retry" && approvalPlanEvidence(item.landing) ? { hasPlan: true } : {}) };
}

/** How an approved change ended: whether it is in the model now, and the words the person reads. */
export interface LandingOutcome {
  readonly applied: boolean;
  readonly words: string;
  /** Not known yet: the page must not say it failed. */
  readonly unconfirmed?: true;
}

/** Lands an approved edit whose call already returned. */
export type Lander = (item: PendingApproval) => Promise<LandingOutcome>;

function toItem(row: AssistantApprovalRow): PendingApproval {
  return {
    id: row.id,
    userId: row.user_id,
    clientName: row.client_name,
    modelId: row.model_id,
    modelName: row.model_name,
    summary: row.summary,
    details: row.details,
    createdAt: row.created_at,
    kind: row.kind,
    key: row.key,
    state: row.state,
    outcome: row.outcome,
    landing: row.landing,
  };
}

function toRow(item: PendingApproval): AssistantApprovalRow {
  return {
    id: item.id,
    user_id: item.userId,
    client_name: item.clientName,
    model_id: item.modelId,
    model_name: item.modelName,
    summary: item.summary,
    details: item.details,
    kind: item.kind,
    key: item.key,
    state: item.state,
    outcome: item.outcome,
    landing: item.landing,
    created_at: item.createdAt,
  };
}

export class ApprovalBook {
  private readonly listeners = new Set<(userId: string) => void>();
  /** Tool calls still waiting for an answer (in this process only). */
  private readonly waiters = new Map<string, (answer: "approved" | "declined") => void>();
  /** Requests being approved, or approved and being applied, by this app now: no retry may take one, or it lands twice. */
  private readonly applying = new Set<string>();
  /** Those whose end the database never took. They stay in `applying`, so nothing uses the approval again. */
  private readonly unconfirmed = new Set<string>();
  /** One answer at a time for each request. */
  private readonly inTurn = keyedQueue();
  /** Last loaded waiting approvals per person, for synchronous header rendering. */
  private readonly waitingCache = new Map<string, readonly WaitingApproval[]>();
  private lander: Lander | null = null;

  constructor(private readonly db: Db, private readonly canReviewPlan?: (userId: string, modelId: string) => Promise<boolean>) {}

  /** Told when someone's list changes (a live page refreshes). */
  onChange(listener: (userId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** How an approved edit lands after its call returned (the tool server sets it). */
  setLander(lander: Lander): void {
    this.lander = lander;
  }

  /** A request as stored, except one left "applying" that this app isn't applying (it stopped, or lost the database, partway). */
  private read(row: AssistantApprovalRow): PendingApproval {
    const item = toItem(row);
    const left = this.unconfirmed.has(item.id) || (!this.applying.has(item.id) && /applying it now\.$/i.test(item.outcome ?? ""));
    return item.state === "approved" && left ? { ...item, outcome: INTERRUPTED_WORDS } : item;
  }

  private changed(userId: string): void {
    for (const listener of this.listeners) listener(userId);
  }

  private async prune(): Promise<void> {
    const cutoff = Date.now() - APPROVAL_KEEP_MS;
    await this.db.expireAssistantApprovals(cutoff, cutoff - APPROVAL_KEEP_MS, EXPIRED_WORDS);
  }

  private async save(item: PendingApproval): Promise<PendingApproval> {
    await this.db.saveAssistantApproval(toRow(item));
    return item;
  }

  async create(input: Pick<PendingApproval, "userId" | "clientName" | "modelId" | "modelName" | "summary" | "details" | "kind" | "key"> & { readonly landing?: unknown }): Promise<PendingApproval> {
    await this.prune();
    const item = await this.save({ ...input, id: randomUUID(), createdAt: Date.now(), state: "waiting", outcome: null, landing: input.landing ?? null });
    await this.waiting(item.userId);
    this.changed(item.userId);
    return item;
  }

  /** Newest first; only this person's. */
  async of(userId: string): Promise<readonly PendingApproval[]> {
    await this.prune();
    const all = (await this.db.assistantApprovalsOf(userId)).map((row) => this.read(row));
    const canReview = this.canReviewPlan;
    const allowed = await Promise.all(all.map((item) => item.kind !== "retry" || (!approvalPlanEvidence(item.landing) && !returnedPlanReview(item.landing)) || (canReview ? canReview(userId, item.modelId) : false)));
    const items = all.filter((_, i) => allowed[i]);
    this.waitingCache.set(userId, items.filter((i) => i.state === "waiting").map(toWaiting).reverse());
    return items;
  }

  /** What is waiting for this person's answer, oldest first. */
  async waiting(userId: string): Promise<readonly WaitingApproval[]> {
    const items = (await this.of(userId))
      .filter((i) => i.state === "waiting")
      .map(toWaiting)
      .reverse();
    this.waitingCache.set(userId, items);
    return items;
  }

  /** Snapshot of waiting approvals loaded for this request (used by synchronous page framing). */
  cachedWaiting(userId: string): readonly WaitingApproval[] {
    return this.waitingCache.get(userId) ?? [];
  }

  async get(userId: string, id: string): Promise<PendingApproval | null> {
    await this.prune();
    const row = await this.db.assistantApproval(id);
    return row && row.user_id === userId ? this.read(row) : null;
  }

  /** Waits for the person's answer; "timeout" leaves the request on the page. */
  wait(item: PendingApproval, ms: number, tick: (waitedMs: number) => void): Promise<"approved" | "declined" | "timeout"> {
    return new Promise((resolve) => {
      const started = Date.now();
      const ticker = setInterval(() => tick(Date.now() - started), PROGRESS_EVERY_MS);
      const timer = setTimeout(() => finish("timeout"), ms);
      const finish = (answer: "approved" | "declined" | "timeout") => {
        clearInterval(ticker);
        clearTimeout(timer);
        // A later call may be the one waiting now.
        if (this.waiters.get(item.id) === finish) this.waiters.delete(item.id);
        resolve(answer);
      };
      this.waiters.set(item.id, finish);
    });
  }

  /** The person's answer from the page. Returns the item (with its outcome) or null when it isn't theirs. */
  answer(userId: string, id: string, approve: boolean): Promise<PendingApproval | null> {
    return this.inTurn(id, () => this.takeAnswer(userId, id, approve));
  }

  private async takeAnswer(userId: string, id: string, approve: boolean): Promise<PendingApproval | null> {
    const item = await this.get(userId, id);
    if (!item) return null;
    if (item.state !== "waiting") return item;
    let next: PendingApproval;
    if (!approve) {
      next = { ...item, state: "declined", outcome: "You declined it. Nothing changed.", landing: null };
      if (!await this.db.updateAssistantApproval(toRow(next), "waiting")) return this.get(userId, id);
      this.waiters.get(id)?.("declined");
    } else {
      const lands = item.kind === "edit" && item.landing !== null && this.lander !== null;
      next = { ...item, state: "approved", outcome: APPLYING_WORDS, landing: null };
      this.applying.add(id);
      let recorded = false;
      try {
        recorded = await this.db.updateAssistantApproval(toRow(next), "waiting");
      } finally {
        if (!recorded) this.applying.delete(id);
      }
      if (!recorded) return this.get(userId, id);
      // Asked only now: the call may have stopped waiting while the approval was being written.
      const waiter = this.waiters.get(id);
      if (waiter) waiter("approved");
      else if (lands) next = await this.land(item);
      else {
        next = { ...next, outcome: SEND_AGAIN_WORDS };
        try {
          await this.db.updateAssistantApproval(toRow(next), "approved");
        } finally {
          this.applying.delete(id);
        }
      }
    }
    await this.waiting(userId);
    this.changed(userId);
    return next;
  }

  /** Lands an approved edit that no call is applying, and records how it ended. */
  private async land(item: PendingApproval): Promise<PendingApproval> {
    if (!this.lander) return item;
    const ended = await this.lander(item).catch((err: unknown): LandingOutcome => {
      console.error("[mutinybim-web] an approved change couldn't be applied", { id: item.id, err });
      return { applied: false, words: `Approved, but it couldn't be applied: ${err instanceof Error ? err.message : String(err)}. Nothing changed; ask your assistant again.` };
    });
    await this.recordEnd(item.userId, item.id, ended);
    return ApprovalBook.ended(item, ended);
  }

  private static ended(item: PendingApproval, { applied, unconfirmed, words }: LandingOutcome): PendingApproval {
    return { ...item, state: applied ? "landed" : unconfirmed ? "approved" : "failed", outcome: words, landing: null };
  }

  /** Records how an approved request ended, trying for a minute. After that its page says it is unconfirmed (`read`). */
  private async recordEnd(userId: string, id: string, ended: LandingOutcome, tries = TRIES): Promise<void> {
    try {
      const item = await this.get(userId, id);
      if (item?.state === "approved") await this.save(ApprovalBook.ended(item, ended));
    } catch (err) {
      console.error("[mutinybim-web] saving how an approved change ended failed", { id, tries: tries - 1, err });
      if (tries > 1) {
        setTimeout(() => void this.recordEnd(userId, id, ended, tries - 1), TRY_AGAIN_MS).unref();
      } else {
        this.unconfirmed.add(id);
        this.changed(userId);
      }
      return;
    }
    // Not before it is saved: a retry that reads "approved" would land it again.
    this.applying.delete(id);
    await this.waiting(userId).catch((err: unknown) => console.error("[mutinybim-web] reading what waits for a person failed", { err }));
    this.changed(userId);
  }

  /** A human closes a waiting preview rather than applying it. The receipt is returned only through its checked retry. */
  returnForChanges(userId: string, id: string, feedback: ScriptReviewFeedback): Promise<PendingApproval | null> {
    return this.inTurn(id, () => this.takeReturn(userId, id, feedback));
  }

  private async takeReturn(userId: string, id: string, feedback: ScriptReviewFeedback): Promise<PendingApproval | null> {
    const item = await this.get(userId, id);
    const review = item?.kind === "retry" && item.state === "waiting" ? requestedPlanReview(item.landing) : undefined;
    if (!item || !review || feedback.approval_id !== id || feedback.model_id !== item.modelId || feedback.base_revision !== review.baseRevision) return null;
    const landing: ReturnedPlanReview = { format: "script-plan-returned/v1", recipientGrant: review.recipientGrant, feedback };
    const next = { ...item, state: "declined" as const, outcome: "Returned for changes. Only the requesting assistant connection can read your note. Nothing changed in the model and no files were saved.", landing };
    if (!await this.db.updateAssistantApproval(toRow(next), "waiting")) return null;
    this.waiters.get(id)?.("declined");
    await this.waiting(userId);
    this.changed(userId);
    return next;
  }

  /** A return for revision is idempotent and keeps later sends of the unchanged output from asking again. */
  async returnedReview(userId: string, key: string): Promise<ReturnedPlanReview | undefined> {
    for (const item of await this.of(userId)) {
      if (item.kind !== "retry" || item.state !== "declined" || item.key !== key) continue;
      const returned = returnedPlanReview(item.landing);
      if (returned) return returned;
    }
    return undefined;
  }

  /**
   * How it ended for a request the person approved while the assistant's call
   * was still waiting: applied, or not (with why). Without this the page would
   * say "applying it now" for good.
   */
  async settle(userId: string, id: string, applied: boolean, outcome: string, unconfirmed?: true): Promise<void> {
    if (this.applying.has(id)) await this.recordEnd(userId, id, { applied, words: outcome, ...(unconfirmed ? { unconfirmed } : {}) });
  }

  /** A retry of a request the person already approved on the page: used once. */
  async takeApprovedRetry(userId: string, key: string, followLanding = false): Promise<PendingApproval | null> {
    for (const item of await this.of(userId)) {
      // An approved row may be ready for retry, in flight or unconfirmed.
      // Only the explicit retry outcome (also written by older versions) is spendable.
      if (item.kind === "retry" && item.key === key && item.state === "approved" && !this.applying.has(item.id) && item.outcome === SEND_AGAIN_WORDS) {
        // A pinned preview can still race another edit after it was approved.
        // Consume the approval now, but say it landed only when the model confirms it.
        const used: PendingApproval = followLanding ? { ...item, outcome: APPLYING_WORDS } : { ...item, state: "landed", outcome: "Approved and sent again by your assistant." };
        this.applying.add(item.id);
        let taken = false;
        try {
          // The claim keeps the approved state while waiting for confirmation.
          // Compare the prior outcome atomically across app processes.
          taken = await this.db.updateAssistantApproval(toRow(used), "approved", SEND_AGAIN_WORDS);
        } finally {
          if (!taken || !followLanding) this.applying.delete(item.id);
        }
        if (!taken) continue;
        if (!followLanding) this.changed(userId);
        return item;
      }
    }
    return null;
  }

  /** A retry the person hasn't answered yet (so a second call doesn't add a second request). */
  async waitingRetry(userId: string, key: string): Promise<PendingApproval | null> {
    return (await this.of(userId)).find((i) => i.kind === "retry" && i.key === key && i.state === "waiting") ?? null;
  }
}
