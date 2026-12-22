/** Wire contract for the model's own merge records. The host supplies identity,
 * effective permissions, checks and the exact reviewed revisions. */
import type { ModelChange, ModelState, HistoryCommitSummary, MergeConflictSummary, PullRules } from "@permitzip/bim-kernel";
export type { PullRule, PullRules } from "@permitzip/bim-kernel";

export interface PullPerson { id: string; name: string }
export interface PullAnchor {
  kind: "element" | "sheet" | "view" | "revision";
  id: string;
  revision: number;
  label?: string;
}
export type PullReaction = "thumbs_up" | "heart" | "celebrate" | "eyes";
export interface PullComment {
  reactions?: { kind: PullReaction; person: PullPerson }[];
  recipients?: PullPerson[];
  purpose?: "request_review" | "finding";
  id: string;
  author: PullPerson;
  agent?: PullPerson;
  body: string;
  createdAt: string;
}
export interface PullThread {
  id: string;
  anchor?: PullAnchor;
  resolved: boolean;
  comments: PullComment[];
}
export interface PullEvent {
  id: string;
  author: PullPerson;
  agent?: PullPerson;
  kind: string;
  body: string;
  createdAt: string;
  branchHead: number;
  mainHead: number;
}
export interface PullChecks {
  /** Live changes and skipped removals, when supplied by the checker. */
  checked?: number;
  removed?: number;
  scope?: { model: "source"; baseRevision: number; targetRevision: number };
  checks?: Record<"clash" | "validation" | "sheet", {
    ran: boolean; note?: string; error: number; warning: number; info: number;
  }>;
  revision: number;
  complete: boolean;
  total: number;
  words: string;
  counts: { error: number; warning: number; info: number };
  top: readonly {
    check: string;
    severity: string;
    rule: string;
    message: string;
    elementIds: readonly string[];
    sheet?: string;
    level?: string;
  }[];
}
export type PullCommit = Pick<HistoryCommitSummary, "revision" | "actorName" | "actorKind" | "committedAt" | "summary" | "elementCount">;
export interface PullHeads { branchHead: number; mainHead: number }
export interface PullRequestView {
  /** Present for a live preview ahead of the version submitted for approval. */
  submitted?: PullHeads;
  commits?: PullCommit[];
  earlierCommits?: boolean;
  outdated?: boolean;
  id: string;
  number: number;
  proposalId: string;
  title: string;
  body: string;
  status: "draft" | "open" | "merged" | "closed";
  version: number;
  author: PullPerson;
  createdAt: string;
  updatedAt: string;
  branchId: string;
  branchName: string;
  targetId: string | null;
  targetName: string;
  branchHead: number;
  mainHead: number;
  baseRevision: number;
  elementIds: string[];
  requestedReviewerIds?: string[];
  reviewers: (PullPerson & { state: "pending" | "approved" | "changes_requested" })[];
  checks: PullChecks | null;
  blockers: string[];
  /**
   * On a detail read of a draft or open request whose comparison conflicts:
   * the elements and fields that conflict with the target at `branchHead` and
   * `mainHead`, without long values. Absent: no conflicts, or a list row.
   */
  conflicts?: MergeConflictSummary[];
  /** All conflicts, when more than `conflicts` lists. */
  conflictsCount?: number;
  threads: PullThread[];
  events: PullEvent[];
  /** Configured roles, independent of eligibility or approval on this comparison. */
  mergePolicy?: { allowOwnerMerge: boolean; hasMergeAdmins: boolean };
  canMerge: boolean;
  canReview: boolean;
  canManage: boolean;
  canComment: boolean;
}
export interface PullRequestResult {
  /** `change` in place of `after` only when the reader asked for `changesOnly`: `applyModelChange(before, change)` is `after`. */
  comparison?: { before: ModelState; after: ModelState; change?: undefined } | { before: ModelState; after?: undefined; change: ModelChange };
  viewerId: string;
  canConfigure: boolean;
  rules?: PullRules;
  candidates: PullPerson[];
  pulls: PullRequestView[];
  pull?: PullRequestView;
}
interface Versioned { id: string; version: number }
export type PullRequestAction =
  | { action: "pullList" }
  | { action: "pullGet"; id: string; live?: boolean; compare?: PullHeads & { changesOnly?: true } }
  | (Versioned & { action: "pullReact"; commentId: string; kind: PullReaction; active: boolean })
  | { action: "pullRules"; rules: PullRules }
  | { action: "pullCreate"; branchId: string; title: string; body: string; draft: boolean; reviewerIds: string[]; branchHead: number; mainHead: number }
  | (Versioned & { action: "pullEdit"; title?: string; body?: string; reviewerIds?: string[] })
  | (Versioned & { action: "pullTransition"; expected?: PullHeads; event: "ready" | "draft" | "close" | "reopen" | "refresh" })
  | (Versioned & { action: "pullComment"; purpose?: "request_review" | "finding"; body: string; threadId?: string; anchor?: PullAnchor })
  | (Versioned & { action: "pullResolve"; threadId: string; resolved: boolean })
  | (Versioned & { action: "pullReview"; decision: "approved" | "changes_requested"; note?: string });
export interface PullRequestPort {
  readonly live?: boolean;
  /** Hosted human review only. The server resolves the source from the proposal and verifies every pin. */
  land?(pin: Pick<PullRequestView, "id" | "version" | "proposalId" | "branchId" | "targetId" | "branchHead" | "mainHead">): Promise<void>;
  request(action: PullRequestAction): Promise<PullRequestResult>;
}
