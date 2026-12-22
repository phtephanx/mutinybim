// SPDX-License-Identifier: Apache-2.0
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  branchModelId, canonicalJson, disciplineLabel, projectModelForAudience, type ModelState, type PullRule, type PullRules, pullRuleFor, hasPullMergeRole, evaluateBranchProtection,
  MODEL_SETTINGS_MERGE_ID, summarizeMergeConflicts, type MergeConflictSummary,
} from "@permitzip/bim-kernel";
import { ProposalCheckReuse, mergeProposalChecksAsync } from "@permitzip/bim-lint";
import { returnPolicyAllows } from "@permitzip/bim-kernel/lineages";
import {
  type PullPerson, type PullRequestAction, type PullRequestView, type PullRequestResult, type PullChecks,
  computeMerge, mergeSessionHandler, sequencerLander, MERGE_WORDS,
  type ApprovalSnapshot, type InMemoryMergeSession, type LandedPart, type MainLander, type MergeApprovalSource,
} from "@permitzip/bim-sync";
import { canAct, rightsOn } from "@permitzip/bim-sync/lineages";
import { proposalView, toApprovalRecord, type MergeApprovalRowForView } from "../../../packages/bim-editor/src/contracts/bim/merge/model";
import { decideSchema, forkProposalSchema, landedSchema, proposeSchema } from "../../../packages/bim-editor/src/contracts/bim/responsibilities/requests";
import type { Db } from "./db";
import { errorSummary, MergeRefusal, stale, unavailable, verifiedAgent, type AgentMergeLogin } from "./hosted-pull-access";
export { errorSummary, MergeRefusal, type AgentMergeLogin } from "./hosted-pull-access";
import { readReview } from "./live-pull";
import { anchoredAt, changedPull, discussion, reactToComment, pullActions, pullRequest, type PullAuthor, type PullData } from "./hosted-pull-requests";
import type { ModelStore } from "./models";

// Only a native cookie session can bind this context. Tool sessions and
// agent keys may use other hub services, even when acting for this account.
export interface MergeLogin { readonly userId: string; readonly tokenHash: string }
export const mergeLogin = new AsyncLocalStorage<MergeLogin>();

const digests = z.array(z.string().regex(/^[0-9a-f]{64}$/)).min(1).max(2000);
const pin = z.object({
  branchId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), branchName: z.string().min(1).max(200),
  baseRevision: z.number().int().nonnegative(), branchHead: z.number().int().nonnegative(),
  mainHead: z.number().int().nonnegative(), targetId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(), digests,
}).strict();
const proposalId = z.string().uuid();
// Only the proposal provider handles this extra pin. It cannot be sent to
// the editor's propose endpoint or obtained by inventing a pull transition.
const agentPin = pin.extend({ pull: z.object({ id: proposalId, version: z.number().int().nonnegative() }).strict().optional() });
export const mergeRequest = z.object({
  projectId: z.string().regex(/^[a-z0-9-]{8,64}$/),
  request: z.discriminatedUnion("action", [
    ...pullActions,
    // A browser-only action, deliberately outside the delegated pullRequest schema.
    z.object({ action: z.literal("landReview"), id: proposalId, proposalId,
      branchId: pin.shape.branchId, targetId: pin.shape.branchId.nullable(),
      version: pin.shape.branchHead, branchHead: pin.shape.branchHead, mainHead: pin.shape.mainHead,
    }).strict(),
    z.object({ action: z.literal("list") }).strict(),
    z.object({ action: z.literal("responsibilities") }).strict(),
    z.object({ action: z.literal("propose"), body: z.union([pin, proposeSchema]) }).strict(),
    z.object({ action: z.literal("decide"), proposalId, input: z.preprocess(value => {
      if (typeof value !== "object" || value === null) return value;
      const { checkingContext: _context, expectedDecisionSeq: _sequence, ...decision } = value as Record<string, unknown>;
      return decision;
    }, decideSchema).and(z.object({ expectedDecisionSeq: z.number().int().nonnegative().optional() })) }).strict(),
    z.object({ action: z.literal("record"), proposalId, input: z.union([z.object({ allLanded: z.boolean(), digests }).strict(), landedSchema]) }).strict(),
  ]),
}).strict();
type Action = z.infer<typeof mergeRequest>["request"];
type Session = Parameters<InMemoryMergeSession>[0];
type Reviewed = Extract<Action, { action: "landReview" }>;
type Scopes = Awaited<ReturnType<ModelStore["mergeScopes"]>>;
type Preview = z.infer<typeof proposeSchema>;

interface Receipt {
  /** The approved comparison is distinct from the target after landing.
   * Older receipts predate this pin and retain only the landing revision. */
  readonly reviewedHeads?: { readonly branchHead: number; readonly mainHead: number };
  readonly proposalId: string;
  readonly proposedBy: string;
  /** For older receipts the proposer was always the person who merged. */
  readonly mergedBy?: string;
  readonly branchHead: number;
  readonly decisions: readonly MergeApprovalRowForView[];
  readonly allLanded: boolean;
  readonly landed: readonly LandedPart[];
}
interface Review {
  readonly pull?: PullData;
  readonly checks?: PullChecks;
  readonly id: string;
  readonly proposedBy: string;
  /** The assistant that submitted the proposal for `proposedBy`, who approved it. Absent: proposed in the editor. */
  readonly agent?: PullPerson;
  /** The assistant's note on the proposal. The editor's propose has none. */
  readonly summary?: string;
  readonly created: string;
  readonly preview: Preview;
  /**
   * The copy the comparison was made against (null: Main). A branch whose parent
   * merged goes where the parent went, so a review made against the parent is
   * then stale. Absent on reviews saved before this was recorded: the parent.
   */
  readonly targetId?: string | null;
  readonly decisions: readonly MergeApprovalRowForView[];
  readonly receipts: readonly Receipt[];
}
export interface MergeRecords {
  readonly protection?: PullRules;
  readonly sequence: number;
  readonly reviews: readonly Review[];
}
type Pin = z.infer<typeof pin>;
/** What an assistant's `branches.proposeMerge` would save, read before the person approves it. Nothing is saved. */
export interface AgentProposalPlan {
  readonly pin: z.infer<typeof agentPin>;
  readonly targetName: string;
  readonly parts: Preview["parts"];
  readonly conflicts: Preview["conflicts"];
  readonly checks: PullChecks;
  /** This person's open proposal for the branch, which saving refreshes. */
  readonly refreshes?: string;
}
/** An open proposal on a branch the assistant's person can review or propose, as `branches.list` reports it. */
export interface AgentWaitingProposal {
  readonly branchId: string;
  readonly id: string;
  readonly state: string;
  readonly proposedAt: string;
  readonly branchHead: number;
  readonly mainHead: number;
  readonly summary?: string;
  readonly checks?: PullChecks;
}
/** Whether the line a review was compared against is no longer where the branch merges into (its parent merged since). */
const targetMoved = (r: Pick<Review, "targetId">, scope: { readonly targetId: string | null; readonly parentId: string | null }) =>
  (r.targetId !== undefined ? r.targetId : scope.parentId) !== scope.targetId;
const statusOf = (r: Review) => r.receipts.at(-1)?.allLanded ? "merged" : r.receipts.length ? "partly_merged" : "open";
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

function legacyPull(r: Review, author: PullPerson, number: number): PullData {
  const heads = { branchHead: r.preview.branchHead, mainHead: r.preview.mainHead };
  return {
    id: r.id, author, number, version: 1, title: r.preview.branchName, body: r.summary ?? "", state: "open",
    reviewerIds: [], checks: r.checks ?? null, threads: [],
    events: [{ id: r.id, author, ...(r.agent ? { agent: r.agent } : {}), ...heads, kind: "opened", body: r.summary ?? r.preview.branchName, createdAt: r.created }],
  };
}

/** Both submission paths preserve the discussion and only carry decisions
 * on unchanged parts. Neither may grant an approval or land a change. */
function refreshedReview(r: Review, pull: PullData, by: PullAuthor, preview: Preview, checks: PullChecks, targetId: string | null, moved: boolean, summary?: string): Review {
  const id = randomUUID();
  const digests = new Set(preview.parts.map(part => part.deltaDigest));
  const body = `Updated from revision ${r.preview.branchHead}.${summary ? " " + summary : ""}`;
  // Identical changes reviewed for another destination still need approval here.
  const decisions = r.decisions.filter(d => digests.has(d.delta_digest) && (!moved || d.decision === "declined"));
  return { ...r, id, preview, targetId, decisions: decisions.map(d => ({ ...d, proposal_id: id })),
    pull: changedPull({ ...pull, checks }, by, preview, "refreshed", body) };
}

/** Conflicts a pull request lists in full before it counts the rest. */
export const PULL_CONFLICTS_SHOWN = 25;
/** Comparisons whose conflict fields are kept, one per branch, oldest dropped first. */
const CONFLICT_DETAILS_KEPT = 32;
const headsKey = (p: Pick<Preview, "baseRevision" | "branchHead" | "mainHead">) => `${p.baseRevision}:${p.branchHead}:${p.mainHead}`;

/** The conflict blocker, naming the first elements so a reader knows where to look. */
export function conflictBlocker(conflicts: Preview["conflicts"]) {
  const ids = [...new Set(conflicts.map(c => c.elementId === MODEL_SETTINGS_MERGE_ID ? "the model settings" : c.elementId))];
  const more = ids.length > 3 ? `, and ${ids.length - 3} more` : "";
  return `Resolve the merge conflicts on the branch: ${ids.length === 1 ? "1 element" : `${ids.length} elements`} (${ids.slice(0, 3).join(", ")}${more}).`;
}

/** A comparison the stored review can't hold is the same on every retry:
 * say which field and what to do, never "unavailable". */
export function previewRefusal(error: z.ZodError) {
  const issue = error.issues[0];
  const field = issue?.path.filter(key => typeof key === "string").join(".") || "preview";
  console.warn("[mutinybim-web] merge preview exceeds the review contract", { path: issue?.path.map(String), code: issue?.code });
  if (issue?.code === "too_big" && issue.origin === "array") {
    return new MergeRefusal(422, `This branch is too large for one pull request (${field}: more than ${String(issue.maximum)}). ` +
      "Split the changes into smaller branches and open a pull request for each.");
  }
  return new MergeRefusal(422, `This branch's comparison can't be saved as a pull request (${field}). ` +
    "Trying again won't help. Report it with the branch name.");
}

function isPullAction(action: Action): action is Extract<Action, { action: `pull${string}` }> {
  return action.action.startsWith("pull");
}

function previewPin({ branchId, branchName, baseRevision, branchHead, mainHead, parts }: Preview, targetId: string | null) {
  return { branchId, branchName, baseRevision, branchHead, mainHead, ...(targetId ? { targetId } : {}), digests: parts.map(p => p.deltaDigest) };
}

/** Models whose clash index stays in memory for the next check, over the whole process. The others index again when asked. */
export const CHECK_INDEXES_KEPT = 4;
const indexed: ProposalCheckReuse[] = [];
function keepIndexOf(reuse: ProposalCheckReuse): void {
  const at = indexed.indexOf(reuse);
  if (at >= 0) indexed.splice(at, 1);
  indexed.push(reuse);
  while (indexed.length > CHECK_INDEXES_KEPT) indexed.shift()?.releaseIndex();
}

/** Main or the branch can move while the checks run. Read again this often before asking the person to. */
const PREVIEW_READS = 3;

/** One per served model. HTTP reviews and sync applies share the same
 * serialized decisions. File writes use the model's existing save queue. */
export class HostedMerges {
  private readonly sessions = new Map<string, Session>();
  private queue = Promise.resolve();
  // One recent preview per served model. Polling a discussion never reruns
  // validation for the same revisions, and previews never mutate approvals.
  private livePreview?: { preview: Preview; checks: PullChecks; targetId: string | null };
  // The checks read a branch head and what it changed. Saves on its target and
  // reads of other proposals leave both alone, so neither runs them again.
  private readonly checkReuse = new ProposalCheckReuse();
  private readonly sharedHeads = new WeakMap<ModelState, ModelState>();
  // The stored review keeps each conflict's id and words. Its fields come from
  // the comparison last computed for the branch, so a detail read at the same
  // revisions never reruns it.
  private readonly conflictDetails = new Map<string, { key: string; conflicts: MergeConflictSummary[]; count: number }>();

  constructor(
    private readonly db: Db,
    private readonly models: ModelStore,
    private readonly modelId: string,
    private readonly read: () => MergeRecords,
    private readonly save: (next: MergeRecords) => Promise<void>,
    private readonly stage: (next: MergeRecords) => void,
  ) {}

  private serialize<T>(run: () => Promise<T>) {
    const result = this.queue.then(run);
    this.queue = result.then(() => {}, () => {});
    return result;
  }

  private async access(login: MergeLogin | AgentMergeLogin) {
    const person = "actorId" in login ? await verifiedAgent(this.db, login) : await this.db.userBySession(login.tokenHash);
    if (!person || person.id !== login.userId) throw new MergeRefusal(401, "Sign in again to review this merge.");
    const access = await this.db.accessTo(person.id, this.modelId);
    if (!access || access.access === "view") throw unavailable();
    const owner = access.model.owner_id;
    const ownerLabel = (owner === person.id ? person : await this.db.userById(owner))?.display_name ?? "Model owner";
    const leads = [{ ref: owner, label: ownerLabel }];
    const labelOf = (id: string) => id === owner ? ownerLabel : id === person.id ? person.display_name : "Model editor";
    return { person, owner, leads, labelOf };
  }

  /** The target comes from the stored lineage, including for nested copies: the
   * parent, or, once the parent merged, the line it merged into (re-parent on merge).
   * Check both scopes again for the reviewer and the proposer at landing. */
  private async scope(branchId: string, userId: string, allowClosed = false, scopes?: Scopes, reviewed?: string | null) {
    const info = (scopes ?? await this.models.mergeScopes(this.modelId))(branchId, userId);
    if (!info?.source || !info.target) return null;
    const { source, parent, rights } = info;
    // A branch no longer open is shown against the line its review recorded (null: Main), even if that line merged since.
    const recorded = reviewed === undefined || source.state === "open" ? undefined
      : reviewed === null ? info.ancestors.find(l => l.parent === null) : info.ancestors.find(l => l.id === reviewed);
    const target = recorded ?? info.target;
    const open = source.state === "open" && target.state === "open";
    // Once a nested target has itself merged there is no longer an edit grant.
    // Readable history still requires both copies to be visible.
    const canReadHistory = allowClosed && !open && rightsOn(rights, source.id).has("read") && rightsOn(rights, target.id).has("read");
    if (!returnPolicyAllows(source.returnPolicy, "merge") ||
        !(canReadHistory || (open && canAct(rights, { kind: "merge", from: source.id, to: target.id }).ok))) return null;
    return {
      open, editable: open && rightsOn(rights, source.id).has("edit"),
      targetId: target.parent ? target.id : null, targetName: target.parent ? target.name : "Main",
      /** The copy the branch started from (null: Main). */
      parentId: parent?.parent ? parent.id : null,
    };
  }

  private async stillEditable(branchId: string, userId: string, scopes?: Scopes) {
    const member = await this.db.accessTo(userId, this.modelId);
    return !!member && member.access !== "view" && (await this.scope(branchId, userId, false, scopes))?.editable;
  }

  private async preview(branchId: string, snapshot: ApprovalSnapshot): Promise<Preview> {
    return (await this.comparison(branchId, snapshot)).preview;
  }

  // Keep derived check inputs server-side, outside the approval payload.
  private async comparison(branchId: string, snapshot: ApprovalSnapshot) {
    const id = branchModelId(this.modelId, branchId);
    await (await this.models.host(this.modelId)).open(id);
    const session = this.sessions.get(id);
    if (!session) throw unavailable();
    const sides = await session.sides();
    const { branchName, baseRevision, branchHead, mainHead, parts, conflicts, removedOpeningHostIds } = (await computeMerge(sides, snapshot)).preview;
    const parsed = (sides.fork ? forkProposalSchema : proposeSchema).safeParse({ branchId, branchName, baseRevision, branchHead, mainHead, parts, conflicts });
    if (!parsed.success) throw previewRefusal(parsed.error);
    this.conflictDetails.delete(branchId);
    if (conflicts.length) {
      this.conflictDetails.set(branchId, { key: headsKey(parsed.data), count: conflicts.length,
        conflicts: summarizeMergeConflicts(conflicts.slice(0, PULL_CONFLICTS_SHOWN)) });
      const oldest = this.conflictDetails.size > CONFLICT_DETAILS_KEPT ? this.conflictDetails.keys().next().value : undefined;
      if (oldest !== undefined) this.conflictDetails.delete(oldest);
    }
    return { preview: parsed.data, removedOpeningHostIds };
  }

  /** What conflicts in a comparison, for a detail read: the elements, their
   * kind and name and the conflicting fields, without long values. When the
   * revisions moved since, the stored ids and words still name each one. */
  private async conflictsOf(p: Preview, current: boolean, owner: string): Promise<Pick<PullRequestView, "conflicts" | "conflictsCount">> {
    if (!p.conflicts.length) return {};
    const key = headsKey(p);
    // Only a comparison of the revisions that stand now can be computed again.
    if (current && this.conflictDetails.get(p.branchId)?.key !== key) {
      try {
        await this.preview(p.branchId, { responsibilities: [], approvals: [], rules: {}, leads: [{ ref: owner, label: "Model owner" }] });
      } catch (err) {
        if (!(err instanceof MergeRefusal)) throw err;
      }
    }
    const held = this.conflictDetails.get(p.branchId);
    const detail = held?.key === key ? held : undefined;
    const conflicts = detail?.conflicts ?? p.conflicts.slice(0, PULL_CONFLICTS_SHOWN).map(c => ({ elementId: c.elementId, words: c.words }));
    const count = detail?.count ?? p.conflicts.length;
    return { conflicts, ...(count > conflicts.length ? { conflictsCount: count } : {}) };
  }

  private updated(next: Review, sequence = this.read().sequence) {
    const reviews = [...this.read().reviews];
    const index = reviews.findIndex(r => r.preview.branchId === next.preview.branchId);
    if (index === -1) reviews.push(next);
    else reviews[index] = next;
    return { ...this.read(), sequence, reviews };
  }

  /** MCP receives the same read service with a narrower set of verbs.
   * A delegated user ID never becomes a browser login or an approval. */
  async forAgent(login: AgentMergeLogin, request: unknown): Promise<PullRequestResult> {
    const parsed = pullRequest.safeParse(request);
    if (!parsed.success) throw new MergeRefusal(400, "Invalid pull request action.");
    const action = parsed.data;
    if (action.action === "pullGet" && action.compare) throw unavailable();
    if (action.action !== "pullList" && action.action !== "pullGet" && !(login.mayComment && action.action === "pullComment")) {
      throw new MergeRefusal(403, "This action needs a person in the editor.");
    }
    return this.serialize(() => this.pulls(login, action));
  }

  /** The proposal `propose` would save for this branch now, for an assistant
   * acting for a signed-in editor. Same access, preview and checks; saves nothing. */
  async planForAgent(login: AgentMergeLogin, branchId: string): Promise<AgentProposalPlan> {
    return this.serialize(async () => {
      const { person, owner } = await this.access(login);
      const scope = await this.scope(branchId, person.id);
      if (!scope?.editable) throw unavailable();
      const current = this.read().reviews.find(r => r.preview.branchId === branchId);
      const previous = current?.pull ? current : await this.replaceable(branchId, person.id);
      if (previous?.pull) await this.checkRefresh(previous, person.id, owner, scope);
      const { preview, checks } = await this.checkedProposal(login, branchId, owner, scope.targetId);
      if (!preview.parts.length) throw new MergeRefusal(409, `“${preview.branchName}” has no changes to merge into ${scope.targetName}. Make a change on the branch first.`);
      return {
        pin: { ...previewPin(preview, scope.targetId), ...(previous?.pull ? { pull: { id: previous.pull.id, version: previous.pull.version } } : {}) },
        targetName: scope.targetName, parts: preview.parts, conflicts: preview.conflicts, checks,
        ...(previous ? { refreshes: previous.pull?.id ?? previous.id } : {}),
      };
    });
  }

  private async checkRefresh(r: Review, viewerId: string, owner: string, scope: Parameters<typeof targetMoved>[1]) {
    if (r.proposedBy !== viewerId && owner !== viewerId) throw new MergeRefusal(403, "Only the author or owner can refresh this pull request.");
    if (r.pull?.state !== "open" || statusOf(r) !== "open") throw new MergeRefusal(409, "Choose an open pull request.");
    if (!targetMoved(r, scope) && await this.currentHeads(r.preview, scope.targetId)) throw new MergeRefusal(409, "This pull request already has the latest revisions.", r.pull.id);
  }

  /** Saves the proposal a person approved through their assistant, pinned to the
   * planned heads and parts. The person is the proposer; the assistant is recorded. */
  async proposeForAgent(login: AgentMergeLogin, planned: unknown, summary?: string): Promise<{ id: string; refreshed: boolean }> {
    const body = agentPin.safeParse(planned);
    if (!body.success) throw new MergeRefusal(400, "Invalid merge proposal.");
    return this.serialize(async () => {
      const { person, owner } = await this.access(login);
      const { pull, ...expected } = body.data;
      const agent = { id: login.actorId, name: login.actorName.slice(0, 120) };
      if (!pull) return this.propose(login, owner, expected, { agent, ...(summary ? { summary: summary.slice(0, 400) } : {}) });

      const scope = await this.scope(expected.branchId, person.id);
      if (!scope?.editable) throw unavailable();
      const r = this.read().reviews.find(row => row.preview.branchId === expected.branchId);
      if (!r?.pull || r.pull.id !== pull.id || r.pull.version !== pull.version) throw stale();
      await this.checkRefresh(r, person.id, owner, scope);
      const { preview, checks } = await this.checkedProposal(login, expected.branchId, owner, scope.targetId);
      if (!preview.parts.length || !same(expected, previewPin(preview, scope.targetId))) throw stale();
      const next = refreshedReview(r, r.pull, { author: { id: person.id, name: person.display_name }, agent }, preview, checks, scope.targetId, targetMoved(r, scope), summary?.slice(0, 400));
      await this.save(this.updated(next));
      return { id: next.id, refreshed: true };
    });
  }

  /** Open proposals on the branches this person may propose or review, newest first. */
  async waitingForAgent(login: AgentMergeLogin): Promise<readonly AgentWaitingProposal[]> {
    return this.serialize(async () => {
      const { person } = await this.access(login);
      const scopes = await this.models.mergeScopes(this.modelId);
      const waiting: AgentWaitingProposal[] = [];
      for (const r of this.read().reviews) {
        const status = statusOf(r);
        const state = r.pull && status !== "merged" ? r.pull.state : status;
        if (state === "merged" || state === "closed") continue;
        const p = r.preview;
        const scope = await this.scope(p.branchId, person.id, false, scopes);
        if (!scope || targetMoved(r, scope) || !(r.proposedBy === person.id ? scope.editable : await this.stillEditable(p.branchId, r.proposedBy, scopes))) continue;
        const checks = r.pull?.checks ?? r.checks;
        waiting.push({
          branchId: p.branchId, id: r.pull?.id ?? r.id, state, proposedAt: r.created, branchHead: p.branchHead, mainHead: p.mainHead,
          ...(r.summary ? { summary: r.summary } : {}), ...(checks ? { checks } : {}),
        });
      }
      return waiting.sort((a, b) => b.proposedAt.localeCompare(a.proposedAt));
    });
  }

  /** The earlier proposal on a branch that a new one from this person replaces, or a refusal. */
  private async replaceable(branchId: string, viewerId: string): Promise<Review | undefined> {
    const previous = this.read().reviews.find(r => r.preview.branchId === branchId);
    // A refresh must keep the existing discussion. Do not replace it with a new proposal.
    if (previous?.pull) throw new MergeRefusal(409, `This branch already has pull request #${previous.pull.number}. ` +
      "Its author or the model owner updates it in the editor: open it under Pull requests and choose “Submit current revisions for review”.", previous.pull.id);
    if (previous && previous.proposedBy !== viewerId) {
      if (await this.stillEditable(branchId, previous.proposedBy)) throw new MergeRefusal(409, "Another editor proposed this branch.");
      return undefined;
    }
    return previous;
  }

  /** The editor's propose and an approved assistant proposal both save here. */
  private async propose(login: MergeLogin | AgentMergeLogin, owner: string, b: Pin | Preview, via?: Pick<Review, "agent" | "summary">) {
    const viewerId = login.userId;
    const scope = await this.scope(b.branchId, viewerId);
    if (!scope?.editable) throw unavailable();
    const previous = await this.replaceable(b.branchId, viewerId);
    const receipts = this.read().reviews.find(r => r.preview.branchId === b.branchId)?.receipts ?? [];
    const { preview, checks } = await this.checkedProposal(login, b.branchId, owner, scope.targetId);
    if (!preview.parts.length || !same("digests" in b ? previewPin(preview, scope.targetId) : preview, b)) throw stale();
    const moved = previous && targetMoved(previous, scope);
    const id = previous && !moved && same(previous.preview, preview) ? previous.id : randomUUID();
    const decisions = (previous?.decisions ?? []).filter(d => (!moved || d.decision === "declined") && d.approver_id === owner &&
      preview.parts.some(p => p.deltaDigest === d.delta_digest)).map(d => ({ ...d, proposal_id: id }));
    await this.save(this.updated({ id, proposedBy: viewerId, created: previous?.created ?? new Date().toISOString(), preview, targetId: scope.targetId, decisions, receipts, checks, ...via }));
    return { id, refreshed: !!previous };
  }

  /** A cached result carries no permission to read a plan or submit it. Check the
   * session, branch and destination again after the comparison has yielded. */
  private async checkedProposal(login: MergeLogin | AgentMergeLogin, branchId: string, owner: string, targetId: string | null) {
    const result = await this.checkedPreview(branchId, owner);
    const latest = await this.scope(branchId, login.userId);
    if (!latest?.editable || latest.targetId !== targetId || (await this.access(login)).owner !== owner) throw unavailable();
    if (!await this.currentHeads(result.preview, targetId)) throw stale();
    return result;
  }

  /** The comparison and checks of the heads that stand when this returns. */
  private async checkedPreview(branchId: string, owner: string) {
    const read = () => this.comparison(branchId, {
      responsibilities: [], approvals: [], rules: {}, leads: [{ ref: owner, label: "Model owner" }],
    });
    let current = await read();
    for (let reads = 1; ; reads += 1) {
      const checks = await this.checksOf(current.preview, current.removedOpeningHostIds);
      // The checks pause for other work, saves included. Never show an older target's conflicts, or checks of a
      // superseded branch head, as current. A second read is short: the checks of an unchanged branch are kept.
      const latest = await read();
      if (headsKey(latest.preview) === headsKey(current.preview)) return { preview: latest.preview, checks };
      if (reads === PREVIEW_READS) throw stale();
      current = latest;
    }
  }

  private async checksOf(preview: Preview, removedOpeningHostIds?: readonly string[]) {
    const head = await this.sourceHead(preview);
    const checks = await mergeProposalChecksAsync(this.sharedHead(head), preview.parts.flatMap(p => p.elementIds), { comparison: preview, removedOpeningHostIds, reuse: this.checkReuse });
    keepIndexOf(this.checkReuse);
    return checks;
  }

  /** A head without anyone's private notes: what every reader's checks run on. */
  private sharedHead(head: ModelState) {
    let shared = this.sharedHeads.get(head);
    if (!shared) this.sharedHeads.set(head, shared = projectModelForAudience(head));
    return shared;
  }

  /** What the checks have done since this model opened, for tests and measurements. */
  get checkWork(): Readonly<ProposalCheckReuse["work"]> { return this.checkReuse.work; }
  get holdsCheckIndex(): boolean { return this.checkReuse.holdsIndex; }

  private async sourceHead(p: Preview) {
    const head = await this.models.headFor(this.modelId, branchModelId(this.modelId, p.branchId));
    if (!head || head.revision !== p.branchHead) throw stale();
    return head;
  }

  private async currentHeads(p: Preview, targetId: string | null) {
    const source = branchModelId(this.modelId, p.branchId);
    const target = targetId ? branchModelId(this.modelId, targetId) : this.modelId;
    const host = await this.models.host(this.modelId);
    return host.registry.baseRevisionOf(source) === p.baseRevision &&
      (await this.models.headFor(this.modelId, source))?.revision === p.branchHead &&
      (await this.models.headFor(this.modelId, target))?.revision === p.mainHead;
  }

  private async eligibleReviewers(branchId: string, ids: Iterable<string>, owner: string, scopes: Scopes) {
    const eligible = [];
    for (const id of ids) {
      const member = id === owner || (await this.db.accessTo(id, this.modelId))?.access === "edit";
      if (member && await this.scope(branchId, id, false, scopes)) eligible.push(id);
    }
    return eligible;
  }

  /** Only the pinned editor confirmation may delegate. Never trust a role
   * supplied by the client or reuse an earlier check after waiting for a lock. */
  private async mayLand(r: Review, userId: string, owner: string, targetId: string | null, scopes: Scopes, pinned: boolean) {
    if (userId === r.proposedBy) return true;
    const rule = pullRuleFor(this.read().protection, targetId);
    return pinned && hasPullMergeRole(rule, userId, r.proposedBy, owner) &&
      await this.stillEditable(r.preview.branchId, r.proposedBy, scopes);
  }

  /** Always recompute reviewer eligibility, including after the submit has
   * waited behind other writes. A named reviewer cannot grant model access. */
  private async protection(r: Review, owner: string, targetId: string | null, scopes: Scopes) {
    const rule = pullRuleFor(this.read().protection, targetId);
    const required = [...new Set([...rule.reviewerIds, ...(r.pull?.reviewerIds ?? [])])];
    const reviewers = [...new Set([...required, ...r.decisions
      .filter(d => d.approver_id !== owner || rule.minimumApprovals > 0).map(d => d.approver_id)])];
    const eligible = await this.eligibleReviewers(r.preview.branchId, reviewers, owner, scopes);
    return evaluateBranchProtection({
      reviewerIds: reviewers, requiredReviewerIds: required, eligibleReviewerIds: eligible,
      proposerId: r.proposedBy, minimumApprovals: rule.minimumApprovals,
      digests: r.preview.parts.map(p => p.deltaDigest), decisions: r.decisions,
      unresolved: r.pull?.threads.filter(t => !t.resolved).length ?? 0,
      branchHead: r.preview.branchHead, checks: r.pull?.checks ?? r.checks ?? null,
      requireChecks: rule.requireChecks, requireResolved: rule.requireResolved,
    });
  }

  private async pulls(login: MergeLogin | AgentMergeLogin, request: PullRequestAction): Promise<PullRequestResult> {
    const { person, owner, leads } = await this.access(login);
    const viewerId = person.id;
    const by: PullAuthor = {
      author: { id: viewerId, name: person.display_name },
      ...("actorId" in login ? { agent: { id: login.actorId, name: login.actorName.slice(0, 120) } } : {}),
    };
    const canConfigure = !by.agent && viewerId === owner;
    const stored = this.read();
    const scopes = await this.models.mergeScopes(this.modelId);
    const candidates = new Map<string, PullPerson>([[owner, { id: owner, name: leads[0]!.label }]]);
    if (!by.agent) {
      for (const row of await this.db.modelEditors(this.modelId)) {
        candidates.set(row.id, { id: row.id, name: row.display_name });
      }
    }
    candidates.set(viewerId, by.author);
    const visibleRule = (id: string) => id === "main" || scopes(id, viewerId)?.rights.get(id)?.has("read");
    const allRules = stored.protection ?? { version: 0, branches: {}, defaults: pullRuleFor(undefined, null) };
    const ruleEntries = Object.entries(allRules.branches);
    const result: PullRequestResult = {
      viewerId, canConfigure, candidates: by.agent ? [] : [...candidates.values()], pulls: [],
      ...(canConfigure ? { rules: { ...allRules, branches: Object.fromEntries(ruleEntries.filter(([id]) => visibleRule(id))) } } : {}),
    };
    const forbidden = () => new MergeRefusal(403, "You cannot perform this action on this pull request.");
    const changed = () => new MergeRefusal(409, "This pull request changed. Reload it before continuing.");
    const ensureCurrent = async (branchId?: string) => {
      const latest = await this.access(login);
      const scope = branchId ? await this.scope(branchId, viewerId) : null;
      if (latest.owner !== owner || (branchId && !scope)) throw unavailable();
      return scope;
    };
    const validateReviewers = async (ids: readonly string[], branchId?: string, authorId?: string) => {
      for (const id of ids) {
        if (id === authorId || !candidates.has(id) ||
            (id !== owner && (await this.db.accessTo(id, this.modelId))?.access !== "edit") ||
            (branchId && !await this.scope(branchId, id, false, scopes))) {
          throw new MergeRefusal(400, "Choose reviewers with access to this branch and its parent, excluding the author.");
        }
      }
    };
    if (request.action === "pullRules") {
      if (!canConfigure) throw forbidden();
      if (request.rules.version !== (stored.protection?.version ?? 0)) throw changed();
      // Each save sends every visible rule. Let owners replace a revoked reviewer
      // one destination at a time. At merge, protection() still checks every required reviewer.
      const validateRule = async (rule: PullRule, prior?: PullRule) => {
        if (!prior || !same(rule.reviewerIds, prior.reviewerIds)) await validateReviewers(rule.reviewerIds);
        if (same(rule.mergeAdminIds ?? [], prior?.mergeAdminIds ?? [])) return;
        for (const id of rule.mergeAdminIds ?? []) {
          if (id === owner || !candidates.has(id) || (await this.db.accessTo(id, this.modelId))?.access !== "edit") {
            throw new MergeRefusal(400, "Choose merge admins from the other model editors.");
          }
        }
      };
      await validateRule(request.rules.defaults, allRules.defaults);
      for (const [id, rule] of Object.entries(request.rules.branches)) {
        if (!visibleRule(id)) throw unavailable();
        await validateRule(rule, Object.hasOwn(allRules.branches, id) ? allRules.branches[id] : undefined);
      }
      await ensureCurrent();
      result.rules = { ...request.rules, version: request.rules.version + 1 };
      const hidden = Object.fromEntries(ruleEntries.filter(([id]) => !visibleRule(id)));
      await this.save({ ...stored, protection: { ...result.rules, branches: { ...hidden, ...result.rules.branches } } });
      return result;
    }
    const detailResult = async (pull: PullRequestView): Promise<PullRequestResult> => {
      const visible = [];
      for (const candidate of result.candidates) {
        if (await this.scope(pull.branchId, candidate.id, false, scopes)) visible.push(candidate);
      }
      return { ...result, candidates: visible, pull };
    };
    const personFor = async (id: string): Promise<PullPerson> => candidates.get(id) ??
      { id, name: (await this.db.userById(id))?.display_name ?? "Former editor" };
    const view = async (r: Review, detail: boolean): Promise<PullRequestView | null> => {
      const p = r.preview;
      const scope = await this.scope(p.branchId, viewerId, true, scopes, r.targetId);
      if (!scope) return null;
      const pull = r.pull ?? legacyPull(r, await personFor(r.proposedBy), stored.reviews.indexOf(r) + 1);
      const status = statusOf(r) === "merged" ? "merged" : scope.open ? pull.state : "closed";
      const active = status === "open" || status === "draft";
      const comparison = status === "merged" ? r.receipts.at(-1)?.reviewedHeads ?? p : p;
      const rule = pullRuleFor(this.read().protection, scope.targetId);
      const ids = new Set([owner, ...rule.reviewerIds, ...pull.reviewerIds, ...r.decisions.map(d => d.approver_id)]);
      const reviewers: PullRequestView["reviewers"] = [];
      for (const id of ids) {
        const records = r.decisions.filter(d => d.approver_id === id);
        const state = records.some(d => d.decision === "declined") ? "changes_requested" :
          records.length && p.parts.every(part => records.some(d => d.delta_digest === part.deltaDigest)) ? "approved" : "pending";
        reviewers.push({ ...await personFor(id), state });
      }
      const blockers: string[] = [];
      const authored = r.proposedBy === viewerId;
      const canManage = !by.agent && scope.open && (authored || canConfigure) && status !== "merged";
      // Listing never opens every branch in a large model. Until the first
      // detail read after restart, treat unopened heads as unverified.
      const loaded = detail || this.sessions.has(branchModelId(this.modelId, p.branchId));
      const fresh = active && loaded && !targetMoved(r, scope) && await this.currentHeads(p, scope.targetId);
      if (active) {
        if (!loaded) blockers.push("Open the pull request to verify its revisions.");
        else if (!fresh) blockers.push("The branch or its parent changed. Refresh this pull request.");
        if (!p.parts.length) blockers.push("This branch has no changes to merge.");
        if (status === "draft") blockers.push("Mark this draft ready for review.");
        if (p.conflicts.length) blockers.push(conflictBlocker(p.conflicts));
        // A designated owner is already covered by the policy's list of
        // required reviewers. Keep the owner gate visible when implicit.
        if (!rule.reviewerIds.includes(owner) && !pull.reviewerIds.includes(owner) && reviewers[0]?.state !== "approved") {
          blockers.push("The model owner must approve the changes.");
        }
        if (!await this.stillEditable(p.branchId, r.proposedBy, scopes)) blockers.push("The author no longer has edit access.");
        blockers.push(...(await this.protection(r, owner, scope.targetId, scopes)).blockers);
      }
      const canReview = !by.agent && status === "open" && fresh &&
        (viewerId === owner || (!authored && (ids.has(viewerId) || rule.minimumApprovals > 0)));
      return {
        id: pull.id, number: pull.number, proposalId: r.id, version: pull.version, author: pull.author,
        status, title: pull.title, body: pull.body, createdAt: r.created, updatedAt: pull.events.at(-1)?.createdAt ?? r.created,
        branchId: p.branchId, branchName: p.branchName, targetId: scope.targetId, targetName: scope.targetName,
        branchHead: comparison.branchHead, mainHead: comparison.mainHead, baseRevision: p.baseRevision,
        elementIds: [...new Set([...p.parts.flatMap(part => part.elementIds),
          ...r.receipts.flatMap(receipt => receipt.landed.flatMap(part => part.elementIds))])],
        requestedReviewerIds: [...pull.reviewerIds], reviewers, checks: pull.checks && !detail ? { ...pull.checks, top: [] } : pull.checks,
        threads: detail ? pull.threads : pull.threads.map(t => ({ ...t, comments: [] })),
        events: detail ? pull.events : [], blockers, canManage, canReview,
        ...(detail && active ? await this.conflictsOf(p, !!fresh, owner) : {}),
        ...(active && !fresh ? { outdated: true } : {}),
        mergePolicy: { allowOwnerMerge: rule.allowOwnerMerge === true, hasMergeAdmins: !!rule.mergeAdminIds?.length },
        canMerge: !by.agent && hasPullMergeRole(rule, viewerId, r.proposedBy, owner) &&
          scope.editable && status === "open" && !blockers.length,
        // The user's capability allows an agent to prepare a comment. Posting
        // it also requires the explicit, action-specific grant in forAgent.
        canComment: active,
      };
    };
    if (request.action === "pullList") {
      for (const r of stored.reviews) {
        const row = await view(r, false);
        if (row) result.pulls.push(row);
      }
      result.pulls.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      await ensureCurrent();
      return result;
    }

    let next: Review;
    let sequence = stored.sequence;
    if (request.action === "pullCreate") {
      const { branchId, title, body, draft, reviewerIds } = request;
      const created = await this.scope(branchId, viewerId, false, scopes);
      if (!created?.editable) throw unavailable();
      const existing = stored.reviews.find(r => r.preview.branchId === branchId);
      if (existing && (!canConfigure || await this.stillEditable(branchId, existing.proposedBy, scopes))) {
        throw new MergeRefusal(409, "This branch already has a pull request.");
      }
      // An owner can explicitly propose a replacement when the original
      // author has lost access. Keep discussion and receipts, never approvals.
      const prior = existing && (existing.pull ??
        legacyPull(existing, await personFor(existing.proposedBy), stored.reviews.indexOf(existing) + 1));
      await validateReviewers(reviewerIds, branchId, viewerId);
      const { preview, checks } = await this.checkedPreview(branchId, owner);
      if (preview.mainHead !== request.mainHead || preview.branchHead !== request.branchHead) throw stale();
      if (!preview.parts.length && !draft) throw new MergeRefusal(409, "Add a change first or open a draft.");
      const pull = changedPull({
        id: prior?.id ?? randomUUID(), number: prior?.number ?? stored.reviews.length + 1, version: prior?.version ?? 0,
        title, body, author: by.author, state: draft ? "draft" : "open", reviewerIds, checks,
        events: prior?.events ?? [], threads: prior?.threads ?? [],
      }, by, preview, draft ? "draft" : "opened",
      [title, body, reviewerIds.map(id => candidates.get(id)?.name).join(", ")].filter(Boolean).join("\n"));
      next = { id: randomUUID(), proposedBy: viewerId, created: pull.events[0]!.createdAt, preview, pull, targetId: created.targetId,
        decisions: [], receipts: existing?.receipts ?? [] };
    } else {
      const r = stored.reviews.find(row => (row.pull?.id ?? row.id) === request.id);
      if (!r) throw unavailable();
      const current = await view(r, true);
      if (!current) throw unavailable();
      if (request.action === "pullGet") {
        let row = current;
        if (request.live && row.outdated) {
          const cached = this.livePreview;
          const latest = cached?.targetId === row.targetId && cached.preview.branchId === row.branchId && await this.currentHeads(cached.preview, row.targetId)
            ? cached : await this.checkedPreview(row.branchId, owner);
          // Do not let the last-preview shortcut turn a failed check into a permanent answer.
          this.livePreview = latest.checks.complete ? { ...latest, targetId: row.targetId } : undefined;
          const { preview, checks } = latest;
          // The conflicts are the latest revisions' own, as the checks are.
          const { conflicts: _submitted, conflictsCount: _count, ...shown } = row;
          row = {
            ...shown, submitted: { branchHead: current.branchHead, mainHead: current.mainHead },
            baseRevision: preview.baseRevision, branchHead: preview.branchHead, mainHead: preview.mainHead,
            elementIds: [...new Set(preview.parts.flatMap(part => part.elementIds))], checks,
            reviewers: row.reviewers.map(person => ({ ...person, state: "pending" })),
            blockers: ["The author or owner must submit the latest revisions for approval.",
              ...(preview.conflicts.length ? [conflictBlocker(preview.conflicts)] : [])],
            ...await this.conflictsOf(preview, true, owner),
            canReview: false, canMerge: false,
          };
        }
        const detail = await detailResult(row);
        const extra = request.live ? await readReview(await this.models.host(this.modelId), this.modelId, row, request.compare) : {};
        await ensureCurrent();
        const scope = await this.scope(row.branchId, viewerId, true, undefined, r.targetId);
        if (!scope || scope.targetId !== row.targetId) throw unavailable();
        return { ...detail, ...extra };
      }
      if (request.version !== current.version) throw changed();
      const pull = r.pull ?? legacyPull(r, current.author, current.number);
      const p = r.preview;
      const reviewed = await this.scope(p.branchId, viewerId, true, scopes);
      const fresh = async () => !!reviewed && !targetMoved(r, reviewed) && await this.currentHeads(p, current.targetId);
      switch (request.action) {
        case "pullEdit": {
          if (!current.canManage || current.status === "closed") throw forbidden();
          if (request.reviewerIds) await validateReviewers(request.reviewerIds, p.branchId, r.proposedBy);
          const edited = { ...pull, title: request.title ?? pull.title, body: request.body ?? pull.body,
            reviewerIds: request.reviewerIds ?? pull.reviewerIds };
          const labels = edited.reviewerIds.map(id => candidates.get(id)?.name ?? "Former editor");
          next = { ...r, pull: changedPull(edited, by, p, "edited", [edited.title, edited.body, labels.join(", ")].filter(Boolean).join("\n")) };
          break;
        }
        case "pullTransition": {
          if (!current.canManage) throw forbidden();
          const event = request.event;
          if (event === "refresh") {
            if (current.status === "closed") throw changed();
            const { preview, checks } = await this.checkedPreview(p.branchId, owner);
            if (request.expected && (preview.branchHead !== request.expected.branchHead || preview.mainHead !== request.expected.mainHead)) throw stale();
            next = refreshedReview(r, pull, by, preview, checks, current.targetId, !reviewed || targetMoved(r, reviewed));
          } else {
            if (event === "close" ? current.status === "closed" : event === "reopen" ? current.status !== "closed" :
              event === "ready" ? current.status !== "draft" : current.status !== "open") throw changed();
            if (event === "ready" && (!p.parts.length || !await fresh())) throw stale();
            const state = event === "close" ? "closed" : event === "draft" ? "draft" : "open";
            const id = randomUUID();
            const decisions = r.decisions.filter(d => d.decision === "declined").map(d => ({ ...d, proposal_id: id }));
            next = { ...r, id, decisions, pull: changedPull({ ...pull, state }, by, p, event, pull.title) };
          }
          break;
        }
        case "pullReact": {
          if (!current.canComment || by.agent) throw forbidden();
          next = { ...r, pull: reactToComment(pull, by.author, request) };
          break;
        }
        case "pullComment":
        case "pullResolve": {
          if (!current.canComment) throw forbidden();
          if (request.action === "pullResolve" && !current.canManage && !current.canReview) throw forbidden();
          const anchor = request.action === "pullComment" && request.anchor ?
            anchoredAt(request.anchor, await this.sourceHead({ ...p, branchHead: request.anchor.revision })) : undefined;
          let recipients: PullPerson[] | undefined;
          if (request.action === "pullComment" && request.purpose === "request_review") {
            if (current.status !== "open" || !p.parts.length) throw new MergeRefusal(409, "Mark this pull request ready for review first.");
            if (!await fresh()) throw stale();
            const rule = pullRuleFor(stored.protection, current.targetId);
            const required = new Set([owner, ...pull.reviewerIds, ...rule.reviewerIds]);
            required.delete(viewerId);
            if (r.proposedBy !== owner) required.delete(r.proposedBy);
            const ids = await this.eligibleReviewers(p.branchId, required, owner, scopes);
            recipients = await Promise.all(ids.map(personFor));
          }
          next = { ...r, pull: discussion(pull, by, p, request, anchor, recipients) };
          break;
        }
        case "pullReview": {
          if (!await fresh()) throw stale();
          if (!current.canReview || !await this.stillEditable(p.branchId, r.proposedBy)) throw forbidden();
          if (request.decision === "changes_requested" && !request.note) throw new MergeRefusal(400, "Explain what needs to change.");
          if (!p.parts.length || !same(await this.preview(p.branchId, { leads, responsibilities: [], approvals: [], rules: {} }), p)) throw stale();
          const decisions = r.decisions.filter(d => d.approver_id !== viewerId);
          const decided = new Date().toISOString();
          const signoff = ++sequence;
          for (const part of p.parts) decisions.push({
            proposal_id: r.id, responsibility_id: null, approver_id: viewerId,
            decision: request.decision === "approved" ? "approved" : "declined",
            note: request.note ?? null, branch_head: p.branchHead, delta_digest: part.deltaDigest,
            signoff_seq: signoff, decided_at: decided,
          });
          next = { ...r, decisions, pull: changedPull(pull, by, p, request.decision, request.note ?? "Approved") };
          break;
        }
      }
    }
    const scope = await ensureCurrent(next.preview.branchId);
    if (request.action === "pullCreate" || request.action === "pullReview" ||
        (request.action === "pullComment" && request.purpose === "request_review") ||
        (request.action === "pullTransition" && (request.event === "refresh" || request.event === "ready"))) {
      if (!scope || (request.action === "pullCreate" && !scope.editable)) throw unavailable();
      if (targetMoved(next, scope) || !await this.currentHeads(next.preview, scope.targetId)) throw stale();
    }
    await this.save(this.updated(next, sequence));
    const updated = await view(next, true);
    if (!updated) throw unavailable();
    return detailResult(updated);
  }

  handle(login: MergeLogin, request: Action) {
    if (request.action === "landReview") return this.landReview(login, request);
    if (isPullAction(request)) return this.serialize(() => this.pulls(login, request));
    return this.serialize(async () => {
      const { person, owner, leads, labelOf } = await this.access(login);
      const viewerId = person.id;
      const canApprove = viewerId === owner;
      const common = { modelId: this.modelId, viewerId, powers: { canApprove, canPropose: true, canName: false } };
      const snapshot = { leads, responsibilities: [], approvals: [], rules: {} };
      const { reviews, sequence } = this.read();
      if (request.action === "responsibilities") {
        return { ...common, leads, responsibilities: [], deciders: [], canDecideRequests: false, candidates: [], firms: [] };
      }
      if (request.action === "list") {
        const proposals = [];
        const scopes = await this.models.mergeScopes(this.modelId);
        const labels = new Map([[viewerId, person.display_name]]);
        for (const r of reviews) {
          // Native pull requests require a versioned review. Do not offer the
          // old per-part decision buttons for them in the legacy checklist.
          if (statusOf(r) === "merged" || r.pull) continue;
          const p = r.preview;
          const scope = await this.scope(p.branchId, viewerId, false, scopes);
          if (!scope || targetMoved(r, scope) || !(r.proposedBy === viewerId ? scope.editable : await this.stillEditable(p.branchId, r.proposedBy, scopes))) continue;
          if (!labels.has(r.proposedBy)) labels.set(r.proposedBy, (await this.db.userById(r.proposedBy))?.display_name ?? "Model editor");
          const view = proposalView({
            proposal: {
              id: r.id, branch_id: p.branchId, branch_name: p.branchName, proposed_by: r.proposedBy,
              base_revision: p.baseRevision, branch_head: p.branchHead, main_head: p.mainHead,
              status: statusOf(r), created_at: r.created, parts: p.parts, conflicts: p.conflicts,
            },
            approvals: r.decisions.filter(d => d.approver_id === owner),
            leads, responsibilities: [], viewerId, labelOf: id => labels.get(id) ?? labelOf(id),
            targetName: scope.targetName, targetId: scope.targetId, decisionLog: "proposal",
          });
          const seen = new Map(r.decisions.filter(d => d.approver_id === owner).map(d => [d.delta_digest, d.signoff_seq]));
          proposals.push({ ...view, parts: view.parts.map(p => ({ ...p, lastDecisionSeq: seen.get(p.deltaDigest) ?? 0 })) });
        }
        return { ...common, proposals };
      }
      if (request.action === "propose") return this.propose(login, owner, request.body);
      const r = reviews.find(item => item.id === request.proposalId);
      const scope = r && await this.scope(r.preview.branchId, viewerId, request.action === "record", undefined, r.targetId);
      if (!r || !scope) throw unavailable();
      if (request.action === "record") {
        // Acknowledgement only. Only a successful sequencer reply changes the receipt.
        const receipt = r.receipts.at(-1);
        if (!receipt || receipt.proposalId !== r.id || receipt.proposedBy !== viewerId ||
            !same(request.input, "digests" in request.input
              ? { allLanded: receipt.allLanded, digests: receipt.landed.map(p => p.deltaDigest) }
              : { allLanded: receipt.allLanded, landed: receipt.landed })) throw stale();
        return { id: r.id, status: statusOf(r) };
      }
      if (r.pull) throw new MergeRefusal(409, "Review these changes in Pull requests.");
      if (!canApprove) throw new MergeRefusal(403, "Only the model owner can review these parts.");
      if (!await this.stillEditable(r.preview.branchId, r.proposedBy)) throw unavailable();
      const d = request.input;
      if (targetMoved(r, scope) || d.responsibilityId !== null || d.branchHead !== r.preview.branchHead ||
          !r.preview.parts.some(p => p.deltaDigest === d.deltaDigest) ||
          !same(await this.preview(r.preview.branchId, snapshot), r.preview)) throw stale();
      const prior = r.decisions.find(row => row.approver_id === owner && row.delta_digest === d.deltaDigest);
      if (prior && prior.decision === d.decision && prior.note === (d.note ?? null)) {
        return { id: r.id, decision: d.decision, signoffSeq: prior.signoff_seq };
      }
      if ((prior?.signoff_seq ?? 0) !== (d.expectedDecisionSeq ?? 0)) throw stale();
      const signoffSeq = sequence + 1;
      const decisions = r.decisions.filter(row => row.delta_digest !== d.deltaDigest);
      decisions.push({
        proposal_id: r.id, responsibility_id: null, approver_id: viewerId,
        decision: d.decision, note: d.note ?? null, branch_head: d.branchHead, delta_digest: d.deltaDigest,
        signoff_seq: signoffSeq, decided_at: new Date().toISOString(),
      });
      await this.save(this.updated({ ...r, decisions }, signoffSeq));
      return { id: r.id, decision: d.decision, signoffSeq };
    });
  }

  /** Use the same source session, lock order, policy checks and durable receipt as the socket.
   * The open editor may be on Main or a sibling. Never derive the landing target from that tab. */
  private async landReview(login: MergeLogin, expected: Reviewed) {
    const { person, owner } = await this.access(login);
    const review = this.read().reviews.find(r => r.id === expected.proposalId);
    if (!review || review.preview.branchId !== expected.branchId) throw unavailable();
    const scopes = await this.models.mergeScopes(this.modelId);
    const scope = await this.scope(expected.branchId, person.id, false, scopes);
    if (!scope?.editable || !await this.mayLand(review, person.id, owner, scope.targetId, scopes, true)) throw unavailable();
    const id = branchModelId(this.modelId, review.preview.branchId);
    await (await this.models.host(this.modelId)).open(id);
    const session = this.sessions.get(id);
    if (!session) throw unavailable();
    const requestId = randomUUID();
    const result = await mergeLogin.run(login, () => this.handler(session, expected)(
      { type: "merge_apply", requestId, proposalId: review.id },
      { connectionId: requestId, principal: { actorId: person.id, actorKind: "human", canWrite: true },
        actor: { id: person.id, kind: "human", name: person.display_name } },
    ));
    if (result.type === "merge_refused") throw new MergeRefusal(409, result.message);
    if (result.type !== "merge_apply_result") throw unavailable();
    return {
      viewerId: person.id, allLanded: result.allLanded,
      landed: [...new Set(result.landed.map(part => disciplineLabel(part.discipline)))],
      waiting: result.waiting.map(part => ({ part: part.discipline && disciplineLabel(part.discipline), words: part.words })),
    };
  }

  readonly bind: InMemoryMergeSession = session => {
    this.sessions.set(session.branchModelId, session);
    return this.handler(session);
  };

  private handler(session: Session, expected?: Reviewed): ReturnType<InMemoryMergeSession> {
    return async (msg, from) => {
      const login = mergeLogin.getStore();
      const refuse = (message: string) => ({ type: "merge_refused" as const, requestId: msg.requestId, message });
      if (!login || login.userId !== from.principal.actorId) return refuse("Use your signed-in editor to review a merge.");
      try {
        return await this.serialize(() => session.branch.serialize(async () => {
          const { person, leads, owner, labelOf } = await this.access(login);
          // The line this branch merges into now (its parent, or where the parent merged), read once for this request.
          const parent = session.parent;
          const { branch, branchHead } = await session.sides();
          const scope = await this.scope(branch.branchId, person.id);
          if (!scope) throw unavailable();
          const r = msg.type === "merge_apply" ? this.read().reviews.find(row => row.id === msg.proposalId) : undefined;
          // Compare the confirmation with the stored review again under both locks.
          // proposalFor below then verifies the live heads and approval policy.
          if (expected && (!r || (r.pull?.id ?? r.id) !== expected.id ||
              (r.pull?.version ?? 1) !== expected.version || branch.branchId !== expected.branchId ||
              scope.targetId !== expected.targetId || r.preview.branchHead !== expected.branchHead ||
              r.preview.mainHead !== expected.mainHead)) return refuse(stale().message);
          const snapshot: ApprovalSnapshot = {
            leads, responsibilities: [], rules: {},
            approvals: (r?.decisions ?? []).filter(d => d.approver_id === owner).map(d => toApprovalRecord(d, labelOf)),
          };
          let expectedHead: number = (await parent.head()).revision;
          const source: MergeApprovalSource = {
            responsibilitiesFor: async () => snapshot,
            proposalFor: async () => {
              if (!r || r.preview.branchId !== branch.branchId) return null;
              if (r.pull && r.pull.state !== "open") return { error: MERGE_WORDS.proposalClosed };
              if (targetMoved(r, scope)) return { error: stale().message };
              const scopes = await this.models.mergeScopes(this.modelId);
              if (!await this.mayLand(r, person.id, owner, scope.targetId, scopes, !!expected)) return { error: MERGE_WORDS.notProposer };
              const policy = await this.protection(r, owner, scope.targetId, scopes);
              if (!policy.allowed) return { error: policy.blockers.join(" ") };
              if ((r.pull || expected) && r.preview.conflicts.length) return { error: conflictBlocker(r.preview.conflicts) };
              if (r.preview.branchHead !== branchHead.revision || r.preview.mainHead !== expectedHead ||
                  r.preview.baseRevision !== branch.baseRevision) return { error: stale().message };
              return { ...snapshot, ...(person.id !== r.proposedBy ? { authorizedMergerId: person.id } : {}),
                proposal: { id: r.id, baseModelId: this.modelId, branchId: branch.branchId,
                proposedBy: r.proposedBy, status: statusOf(r) } };
            },
          };
          const host = await this.models.host(this.modelId);
          // Older proposals are presented as pull requests. Keep the same author
          // and number when a different person lands one from that review.
          const legacy = expected && r && !r.pull && r.proposedBy !== person.id
            ? legacyPull(r, { id: r.proposedBy, name: (await this.db.userById(r.proposedBy))?.display_name ?? "Former editor" },
              this.read().reviews.indexOf(r) + 1) : undefined;
          const landed: LandedPart[] = [];
          let group: Parameters<MainLander["land"]>[0]["parts"];
          const lander = sequencerLander({
            actor: { kind: "human", id: person.id, name: person.display_name }, branchModelId: session.branchModelId,
            sequencer: {
              head: () => parent.head(),
              submit: async (request, context) => {
                // The saved in-memory store calls onCommit synchronously before
                // its snapshot write. Include this exact group's receipt in that
                // write even if the client disconnects or the process restarts.
                const stop = parent.onCommit(change => {
                  if (!r || !group || change.idempotencyKey !== request.idempotencyKey) return;
                  expectedHead = change.revision;
                  for (const part of group) landed.push({ ...part, revision: change.revision });
                  const done = new Set(landed.map(part => part.deltaDigest));
                  const preview = { ...r.preview, mainHead: expectedHead, parts: r.preview.parts.filter(p => !done.has(p.deltaDigest)) };
                  const receipt: Receipt = {
                    reviewedHeads: { branchHead: r.preview.branchHead, mainHead: r.preview.mainHead },
                    proposalId: r.id, proposedBy: r.proposedBy, mergedBy: person.id, branchHead: r.preview.branchHead,
                    decisions: r.decisions.filter(d => done.has(d.delta_digest)),
                    landed: [...landed], allLanded: preview.parts.length === 0,
                  };
                  const pull = this.read().reviews.find(row => row.id === r.id)?.pull ?? legacy;
                  const event = pull ? changedPull(pull, { author: { id: person.id, name: person.display_name } }, preview,
                    receipt.allLanded ? "merged" : "landed", `Landed revision ${change.revision} on ${scope.targetName}.`) : undefined;
                  this.stage(this.updated({ ...r, preview, receipts: [...r.receipts, receipt], ...(event ? { pull: event } : {}) }));
                  if (receipt.allLanded) host.registry.markMerged(session.branchModelId);
                });
                try {
                  return await parent.submit(request, {
                    ...context, reviewedMerge: true, ...(person.id === owner ? {} : { managerRequired: true }),
                    recheck: async () => {
                      try {
                        const current = await this.access(login);
                        const scopes = await this.models.mergeScopes(this.modelId);
                        const destination = await this.scope(branch.branchId, person.id, false, scopes);
                        if (current.owner !== owner || !destination?.editable || !await this.scope(branch.branchId, owner, false, scopes)) return MERGE_WORDS.noEdit;
                        if (destination.targetId !== scope.targetId) return MERGE_WORDS.mainMoved;
                        if (!r) return MERGE_WORDS.wrongProposal;
                        if (!await this.mayLand(r, person.id, owner, destination.targetId, scopes, !!expected)) return MERGE_WORDS.noEdit;
                        const policy = await this.protection(r, owner, scope.targetId, scopes);
                        if (!policy.allowed) return policy.blockers.join(" ");
                        return (await parent.head()).revision === expectedHead ? null : MERGE_WORDS.mainMoved;
                      } catch (err) {
                        // Fail this group closed while retaining any earlier durable landings.
                        if (err instanceof MergeRefusal) return MERGE_WORDS.noEdit;
                        console.error("[mutinybim-web] merge authority unavailable", errorSummary(err));
                        return MERGE_WORDS.hostUnavailable;
                      }
                    },
                  });
                } finally { stop(); }
              },
            },
          });
          const reply = await mergeSessionHandler({
            sides: session.sides, source,
            who: () => ({ userId: person.id, token: "", canEdit: scope.editable }),
            lander: () => ({ land: input => {
              group = input.parts;
              if (!r || !group?.length || group.some(part => !r.preview.parts.some(p => p.deltaDigest === part.deltaDigest))) {
                return Promise.resolve({ ok: false, message: stale().message });
              }
              return lander.land(input);
            } }),
          })(msg, from);
          return reply.type === "merge_preview_result" && scope.targetId
            ? { ...reply, preview: { ...reply.preview, targetId: scope.targetId } } : reply;
        }));
      } catch (err) {
        if (err instanceof MergeRefusal) return refuse(err.message);
        console.error("[mutinybim-web] merge unavailable", { type: msg.type, ...errorSummary(err) });
        return refuse(MERGE_WORDS.hostUnavailable);
      }
    };
  }
}
