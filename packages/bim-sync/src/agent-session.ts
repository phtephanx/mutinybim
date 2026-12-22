import { DISCARD_ON_MAIN, executeCommand, type Actor, type BranchBase, type BranchRef, type Changeset, type Command, type CommandError, type Connection, type ElementId, type Interest, type ModelState } from "@permitzip/bim-kernel";
import { SyncClient, type BranchRequest, type LineageRequest, type MergeRequest } from "./client";
import type { BranchServerMessage } from "./branches/protocol";
import type { LineageServerMessage } from "./lineages/protocol";
import type { MergeServerMessage } from "./merge/messages";
import { peerHas, PROTOCOL_FEATURES } from "./protocol-version";
import { decideWithUpgrades } from "./upgrade-policy";
import type { CommitOutcome } from "./store";
import { syncUrlForModel } from "./sync-url";

/**
 * Server-side agent connection to the authority. An agent edits through the
 * exact path a browser uses: the same hello (with the person's login), the same
 * kernel commands, the same outcome. Results are what the authority decided,
 * never a locally fabricated success.
 */

export interface AgentSocket {
  send(data: string): void;
  close(): void;
}

export interface AgentSocketHandlers {
  onOpen(): void;
  onMessage(data: string): void;
  onClose(reason: string): void;
}

export type AgentSocketFactory = (url: string, handlers: AgentSocketHandlers) => AgentSocket;

/** Uses the runtime's built-in WebSocket (Node 22+, browsers). */
export function builtinWebSocketFactory(): AgentSocketFactory {
  const Ctor = globalThis.WebSocket;
  if (typeof Ctor !== "function") throw new Error("This runtime has no built-in WebSocket; pass a socket factory");
  return (url, handlers) => {
    const ws = new Ctor(url);
    ws.addEventListener("open", () => handlers.onOpen());
    ws.addEventListener("message", (event) => handlers.onMessage(typeof event.data === "string" ? event.data : String(event.data)));
    ws.addEventListener("close", (event) => handlers.onClose(event.reason || `closed (${event.code})`));
    ws.addEventListener("error", () => handlers.onClose("connection error"));
    return { send: (data) => ws.send(data), close: () => ws.close() };
  };
}

/** Said when an undo needs history from a model server that doesn't serve `undo_history`. */
export const UNDO_HISTORY_UNAVAILABLE = "This model server can't read its history for an undo yet; undo the change in the editor instead.";

export class AgentSessionError extends Error {
  constructor(
    readonly code: "denied" | "timeout" | "closed",
    message: string,
  ) {
    super(message);
    this.name = "AgentSessionError";
  }
}

/** What happened to one edit, in the authority's words. */
export type AgentEditResult =
  | {
      readonly status: "saved";
      readonly revision: number;
      /** The file-backed authority explicitly confirmed the snapshot of this revision. */
      readonly savedSnapshot?: { readonly modelId: string };
      /** The edit was decided against a newer head than the agent read (no conflict, so it still applied). */
      readonly rebased: boolean;
      /** Elements the edit changed, as the kernel planned it on the head the agent read. */
      readonly changedIds: readonly ElementId[];
      /** Observed from the matching authority changeset, never a local prediction. Only used for reviewed edits. */
      readonly confirmedWrites?: {
        readonly coverage: "whole-model" | "visible-slice";
        readonly updatedIds: readonly ElementId[];
        readonly removedIds: readonly ElementId[];
        readonly addedConnectionIds: readonly Connection["id"][];
        readonly removedConnectionIds: readonly Connection["id"][];
        readonly modelSettingsChanged: boolean;
      };
      /** What else happened, in words (run ends capped or left open, a trunk kept whole). */
      readonly summary?: readonly string[];
      /** Issues open before this edit that it left alone. Absent when the model is valid. */
      readonly openIssues?: readonly { readonly code: string; readonly message: string; readonly elementIds: readonly ElementId[] }[];
    }
  | {
      readonly status: "conflict";
      readonly message: string;
      readonly elementIds: readonly ElementId[];
      readonly withActor: string | null;
      readonly withRevision: number | null;
      /** Read the model again from this revision, then re-plan. */
      readonly latestRevision: number;
    }
  | {
      readonly status: "refused";
      readonly code: string;
      readonly message: string;
      readonly elementIds: readonly ElementId[];
      readonly latestRevision: number;
    }
  | {
      /** Sent but not confirmed in time (for example the database is unreachable); it will be retried with the same key. */
      readonly status: "not_saved_yet";
      readonly message: string;
    };

/** What an edit would do at the revision read, without sending it (an agent's dry run). */
export type AgentPreview =
  | {
      readonly status: "would_save";
      readonly revision: number;
      readonly changedIds: readonly ElementId[];
      readonly removedIds: readonly ElementId[];
      readonly cutConnections: readonly Connection["id"][];
      /** What else would happen, in words (run ends capped or left open, a trunk kept whole). */
      readonly summary?: readonly string[];
      /** Only when the model server agrees at commit time; someone may change the same thing first. */
      readonly note: string;
    }
  | { readonly status: "would_refuse"; readonly revision: number; readonly code: CommandError["code"]; readonly message: string; readonly elementIds: readonly ElementId[] };

export interface AgentSessionOptions {
  readonly url: string;
  readonly token: string;
  readonly modelId: string;
  readonly actor: Actor;
  /** Load only these areas. Absent: the whole model. */
  readonly interest?: Interest;
  readonly socketFactory?: AgentSocketFactory;
  readonly timeoutMs?: number;
}

interface OutcomeWaiter {
  resolve(outcome: CommitOutcome): void;
}

export class AgentSession {
  private readonly waiters = new Map<string, OutcomeWaiter>();
  private readonly early = new Map<string, CommitOutcome>();
  private closedReason: string | null = null;

  private constructor(
    private readonly client: SyncClient,
    private readonly timeoutMs: number,
    private readonly fullModel: boolean,
    private readonly actor: Actor,
  ) {}

  /** Who this session edits as (the run's agent actor): an undo may take back only this actor's own revisions. */
  actorId(): string {
    return this.actor.id;
  }

  /** Connect, sign in and wait for the model (or the area asked for). */
  static open(opts: AgentSessionOptions): Promise<AgentSession> {
    const factory = opts.socketFactory ?? builtinWebSocketFactory();
    const timeoutMs = opts.timeoutMs ?? 15_000;
    return new Promise((resolve, reject) => {
      let session: AgentSession | null = null;
      let settled = false;
      const fail = (err: AgentSessionError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.close();
        reject(err);
      };
      const timer = setTimeout(() => fail(new AgentSessionError("timeout", "The model server did not answer in time")), timeoutMs);
      const client = new SyncClient(
        { send: (data) => socket.send(data), close: () => socket.close() },
        opts.actor,
        {
          onStatus: (status) => {
            if (status === "live" && !settled && client.confirmedModel()) {
              settled = true;
              clearTimeout(timer);
              resolve(session as AgentSession);
            }
          },
          onDenied: (reason) => fail(new AgentSessionError("denied", reason)),
          onOutcome: (req, outcome) => session?.deliver(req.idempotencyKey, outcome),
        },
        // Agents are short-lived; the head check still recovers a lost broadcast.
        5_000,
        // One session per agent run: the run's own earlier edits are not competing intent; another run's are.
        { token: opts.token, modelId: opts.modelId, interest: opts.interest, clientSessionId: `run:${opts.actor.id}`.slice(0, 128) },
      );
      const socket = factory(syncUrlForModel(opts.url, opts.modelId), {
        onOpen: () => client.opened(),
        onMessage: (data) => client.receive(data),
        onClose: (reason) => {
          client.closed();
          if (session) session.closedReason = reason;
          fail(new AgentSessionError("closed", `The model server closed the connection: ${reason}`));
        },
      });
      session = new AgentSession(client, timeoutMs, opts.interest === undefined, opts.actor);
    });
  }

  /** Committed state only. Agents read and plan from this, never from predictions. */
  model(): ModelState {
    const model = this.client.confirmedModel();
    if (!model) throw new AgentSessionError("closed", "Not connected to the model");
    return model;
  }

  /** Durable watermark from the connected authority. The visible head can be ahead. */
  savedThrough(): number {
    return this.client.savedThrough();
  }

  revision(): number {
    return this.client.confirmedRevision();
  }

  /** The branch this session is on (null: Main). Approve cards and tool answers name it. */
  branch(): BranchRef | null {
    return this.client.branch();
  }

  /** The model server lists, creates and closes branches here. */
  branchesAvailable(): boolean {
    return this.client.branchesAvailable();
  }

  /** The model server answers `coverage_check` here (round 9). */
  /** #1339: the server merges branches into branches and forks named branches. */
  mergeIntoAvailable(): boolean {
    return this.client.mergeIntoAvailable();
  }

  coverageAvailable(): boolean {
    return this.client.coverageAvailable();
  }

  /**
   * Refuses once the model server has closed this connection (it does when the
   * caller's access ends). For work that takes a while after `model()` was
   * read: call it before handing the result over.
   */
  requireOpen(): void {
    if (this.closedReason) throw new AgentSessionError("closed", `The model server closed the connection: ${this.closedReason}`);
  }

  /** A branch or history request on this session (see SyncClient.request). */
  request(msg: BranchRequest): Promise<BranchServerMessage> {
    if (this.closedReason) return Promise.reject(new AgentSessionError("closed", `The model server closed the connection: ${this.closedReason}`));
    return this.client.request(msg);
  }

  /** The model server answers `undo_history` here, so a fresh session can undo an earlier change (#1335). */
  undoHistoryAvailable(): boolean {
    return this.client.undoHistoryAvailable();
  }

  /**
   * This session's model's (on a branch, this branch's) committed changesets
   * from `revision` to the head, read from the server; or the reason in words.
   * `recent`: from the oldest change the server keeps at or after `revision` instead.
   */
  async undoHistory(revision: number, opts: { readonly recent?: boolean } = {}): Promise<{ readonly ok: true; readonly changesets: readonly Changeset[] } | { readonly ok: false; readonly reason: string }> {
    if (!this.client.undoHistoryAvailable()) return { ok: false, reason: UNDO_HISTORY_UNAVAILABLE };
    const answer = await this.request({ type: "undo_history", revision, ...(opts.recent ? { recent: true } : {}) });
    if (answer.type === "undo_history_result") return { ok: true, changesets: answer.changesets };
    return { ok: false, reason: answer.type === "request_refused" ? answer.reason : UNDO_HISTORY_UNAVAILABLE };
  }

  /**
   * Main's records and connections at this branch's start for `ids` (#1335),
   * as the server reads them for `discard_branch_changes`; or the reason in words (on Main: refused).
   */
  async branchBase(ids: readonly string[]): Promise<{ readonly ok: true; readonly base: BranchBase } | { readonly ok: false; readonly reason: string }> {
    if (!this.client.discardChangesAvailable()) return { ok: false, reason: DISCARD_ON_MAIN };
    const answer = await this.request({ type: "branch_base", ids: [...ids] });
    if (answer.type === "branch_base_result") return { ok: true, base: answer.base };
    return { ok: false, reason: answer.type === "request_refused" ? answer.reason : DISCARD_ON_MAIN };
  }

  /** Before an undo: the client learns the history it is decided on, when it didn't see it live. Null when ready. */
  private async readUndoHistory(revision: number): Promise<string | null> {
    if (this.client.committed(revision) || !this.client.undoHistoryAvailable()) return null;
    const read = await this.undoHistory(revision);
    if (!read.ok) return read.reason;
    this.client.rememberHistory(read.changesets);
    return null;
  }

  /** Read, create or compare copies under the same authorization as the editor. */
  lineageRequest(msg: LineageRequest): Promise<LineageServerMessage> {
    if (this.closedReason) return Promise.reject(new AgentSessionError("closed", `The model server closed the connection: ${this.closedReason}`));
    return this.client.lineageRequest(msg);
  }

  /** The model server previews and lands merges of this branch (see SyncClient.mergeRequest). */
  mergeAvailable(): boolean {
    return this.client.mergeAvailable();
  }

  /** `merge_preview` / `merge_apply` on this session's branch (see SyncClient.mergeRequest). */
  mergeRequest(msg: MergeRequest): Promise<MergeServerMessage> {
    if (this.closedReason) return Promise.reject(new AgentSessionError("closed", `The model server closed the connection: ${this.closedReason}`));
    return this.client.mergeRequest(msg);
  }

  /**
   * Submit one kernel command and wait for the authority's answer. The same
   * idempotency key always gets the first answer (a retried tool call is safe).
   */
  async edit(command: Command, opts: { readonly idempotencyKey: string; readonly baseRevision?: number }): Promise<AgentEditResult> {
    if (this.closedReason) throw new AgentSessionError("closed", `The model server closed the connection: ${this.closedReason}`);
    if (command.type === "undo") {
      const refused = await this.readUndoHistory(command.revision);
      if (refused) return { status: "refused", code: "undo_refused", message: refused, elementIds: [], latestRevision: this.revision() };
    }
    if (command.type === "discard_branch_changes") {
      const read = await this.branchBase(command.ids);
      if (!read.ok) return { status: "refused", code: "invalid_value", message: read.reason, elementIds: [], latestRevision: this.revision() };
      this.client.rememberBranchBase(read.base);
    }
    const model = this.model();
    const planned = this.predict(model, command);
    const changedIds = planned.ok ? [...planned.changedIds, ...planned.removedIds] : [];
    const submitted = this.client.submit(command, { idempotencyKey: opts.idempotencyKey, baseRevision: opts.baseRevision });
    if (!submitted.ok) {
      return {
        status: "refused",
        code: submitted.error.code,
        message: submitted.error.message,
        elementIds: submitted.error.elementIds,
        latestRevision: this.revision(),
      };
    }
    const outcome = await this.waitFor(opts.idempotencyKey);
    if (!outcome) {
      return {
        status: "not_saved_yet",
        message: this.client.saveState().message ?? "The model server has not confirmed this edit yet. Check the model before trying again.",
      };
    }
    if (outcome.status === "committed") {
      await this.waitForRevision(outcome.revision);
      const observed = command.type === "batch_edits" && command.expectedHeadRevision !== undefined
        ? this.client.committed(outcome.revision) : null;
      return {
        status: "saved",
        revision: outcome.revision,
        ...(peerHas(this.client.serverProtocolOf(), PROTOCOL_FEATURES.savedSnapshotReceipts) ? { savedSnapshot: { modelId: model.modelId } } : {}),
        rebased: outcome.rebased,
        changedIds,
        ...(observed?.idempotencyKey === opts.idempotencyKey ? { confirmedWrites: {
          coverage: this.fullModel ? "whole-model" as const : "visible-slice" as const,
          updatedIds: observed.elements.map(({ id }) => id),
          removedIds: observed.removedIds ?? [],
          addedConnectionIds: (observed.addedConnections ?? []).map(({ id }) => id),
          removedConnectionIds: (observed.removedConnections ?? []).map(({ id }) => id),
          modelSettingsChanged: observed.settings !== undefined,
        } } : {}),
        ...(planned.ok && planned.summary ? { summary: planned.summary } : {}),
        ...(planned.ok && planned.openIssues ? { openIssues: planned.openIssues } : {}),
      };
    }
    if (outcome.error.code === "conflict" || outcome.error.code === "stale_base") {
      return {
        status: "conflict",
        message: outcome.error.message,
        elementIds: outcome.error.elementIds,
        withActor: outcome.conflict?.withActor.name ?? null,
        withRevision: outcome.conflict?.withRevision ?? null,
        latestRevision: this.revision(),
      };
    }
    return {
      status: "refused",
      code: outcome.error.code,
      message: outcome.error.message,
      elementIds: outcome.error.elementIds,
      latestRevision: this.revision(),
    };
  }

  /** Decide locally the way the server will: gated record shapes (new service rows, zone bounds, view category overrides) only when the server advertised them. */
  private predict(model: ModelState, command: Command) {
    const server = this.client.serverProtocolOf();
    // An undo is decided on the history the client holds (read from the server first when it didn't see it live).
    return decideWithUpgrades(command, (feature) => peerHas(server, feature), () => executeCommand(model, command, command.type === "undo" || command.type === "discard_branch_changes" ? this.client.predictionContext() : {}));
  }

  /** What the server advertised it stores, as an upgrade policy: a host's own preview decides gated shapes the way the server will (round 9 lane Q9). */
  upgradePolicy(): (feature: string) => boolean {
    const server = this.client.serverProtocolOf();
    return (feature) => peerHas(server, feature);
  }

  /** Dry run: the same kernel command on the committed model, nothing sent. */
  preview(command: Command): AgentPreview {
    const model = this.model();
    const planned = this.predict(model, command);
    if (!planned.ok) return { status: "would_refuse", revision: model.revision, code: planned.error.code, message: planned.error.message, elementIds: planned.error.elementIds };
    return {
      status: "would_save",
      revision: model.revision,
      changedIds: planned.changedIds,
      removedIds: planned.removedIds,
      cutConnections: planned.removedConnections.map((c) => c.id),
      ...(planned.summary ? { summary: planned.summary } : {}),
      note: "Nothing was saved. The model server checks it again when you make the edit; if someone changes the same thing first you get a conflict.",
    };
  }

  close(): void {
    this.client.dispose();
  }

  private deliver(key: string, outcome: CommitOutcome): void {
    const waiter = this.waiters.get(key);
    if (waiter) {
      this.waiters.delete(key);
      waiter.resolve(outcome);
    } else {
      this.early.set(key, outcome);
    }
  }

  private waitFor(key: string): Promise<CommitOutcome | null> {
    const early = this.early.get(key);
    if (early) {
      this.early.delete(key);
      return Promise.resolve(early);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(key);
        resolve(null);
      }, this.timeoutMs);
      this.waiters.set(key, {
        resolve: (outcome) => {
          clearTimeout(timer);
          resolve(outcome);
        },
      });
    });
  }

  /** The commit is decided; give its broadcast a moment so reads after the edit include it. */
  private async waitForRevision(revision: number): Promise<void> {
    const deadline = Date.now() + 2_000;
    while (this.client.confirmedRevision() < revision && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}
