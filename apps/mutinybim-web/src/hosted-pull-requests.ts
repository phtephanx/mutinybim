// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { asElementId, mergeElementName, type ModelState } from "@permitzip/bim-kernel";
import type {
  PullAnchor, PullChecks, PullComment, PullEvent, PullPerson, PullThread, PullRequestAction,
} from "@permitzip/bim-sync";
import { MergeRefusal, stale } from "./hosted-pull-access";

const id = z.string().uuid();
const revision = z.number().int().nonnegative().safe();
const branch = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const reviewerIds = z.array(id).max(50).refine(ids => new Set(ids).size === ids.length);
const rule = z.object({
  allowOwnerMerge: z.boolean().optional(), mergeAdminIds: reviewerIds.optional(),
  reviewerIds, minimumApprovals: z.number().int().min(0).max(50),
  requireChecks: z.boolean(), requireResolved: z.boolean(), blockDirectEdits: z.boolean(),
}).strict();
const versioned = { id, version: revision };
const title = z.string().trim().min(1).max(180);
const body = z.string().trim().max(8000);
const text = z.string().trim().min(1).max(4000);
const anchor = z.object({
  kind: z.enum(["element", "sheet", "view", "revision"]),
  id: z.string().min(1).max(200), revision, label: z.string().max(300).optional(),
}).strict();

export const pullActions = [
  z.object({ action: z.literal("pullList") }).strict(),
  z.object({ action: z.literal("pullGet"), id, live: z.boolean().optional(),
    compare: z.object({ branchHead: revision, mainHead: revision, changesOnly: z.literal(true).optional() }).strict().optional(),
  }).strict(),
  z.object({ action: z.literal("pullReact"), ...versioned, commentId: id,
    kind: z.enum(["thumbs_up", "heart", "celebrate", "eyes"]), active: z.boolean() }).strict(),
  z.object({ action: z.literal("pullRules"), rules: z.object({
    defaults: rule, branches: z.record(branch, rule), version: revision,
  }).strict() }).strict(),
  z.object({ action: z.literal("pullCreate"), branchId: branch, title, body,
    draft: z.boolean(), reviewerIds, branchHead: revision, mainHead: revision }).strict(),
  z.object({ action: z.literal("pullEdit"), ...versioned,
    title: title.optional(), body: body.optional(), reviewerIds: reviewerIds.optional() }).strict(),
  z.object({ action: z.literal("pullTransition"), ...versioned,
    expected: z.object({ branchHead: revision, mainHead: revision }).strict().optional(),
    event: z.enum(["ready", "draft", "close", "reopen", "refresh"]) }).strict(),
  z.object({ action: z.literal("pullComment"), ...versioned, body: text, threadId: id.optional(), anchor: anchor.optional(),
    purpose: z.enum(["request_review", "finding"]).optional() }).strict(),
  z.object({ action: z.literal("pullResolve"), ...versioned, threadId: id, resolved: z.boolean() }).strict(),
  z.object({ action: z.literal("pullReview"), ...versioned,
    decision: z.enum(["approved", "changes_requested"]), note: text.optional() }).strict(),
] as const;
export const pullRequest = z.discriminatedUnion("action", [...pullActions]);

export interface PullAuthor { author: PullPerson; agent?: PullPerson }
export interface PullData {
  readonly id: string;
  readonly number: number;
  readonly version: number;
  readonly title: string;
  readonly body: string;
  readonly author: PullPerson;
  readonly state: "draft" | "open" | "closed";
  readonly reviewerIds: readonly string[];
  readonly events: (PullEvent & { threadId?: string })[];
  readonly threads: PullThread[];
  readonly checks: PullChecks | null;
}

type Heads = Pick<PullEvent, "branchHead" | "mainHead">;

/** Append, never rewrite, the actor and both exact revisions at the time of
 * the action. The proposal ID may change on refresh. The discussion ID cannot. */
export function changedPull(pull: PullData, by: PullAuthor, heads: Heads, kind: string, body: string, threadId?: string): PullData {
  const event = {
    id: randomUUID(), ...by, kind, body, ...(threadId ? { threadId } : {}), createdAt: new Date().toISOString(),
    branchHead: heads.branchHead, mainHead: heads.mainHead,
  };
  return { ...pull, version: pull.version + 1, events: [...pull.events, event] };
}

export function anchoredAt(anchor: PullAnchor, model: ModelState): PullAnchor {
  if (anchor.revision !== model.revision) throw stale();
  if (anchor.kind === "revision") {
    return { kind: "revision", revision: model.revision, id: String(model.revision), label: `Revision ${model.revision}` };
  }
  const el = Object.hasOwn(model.elements, anchor.id) ? model.elements[anchor.id] : null;
  if (!el || (anchor.kind !== "element" && el.kind !== anchor.kind)) {
    throw new MergeRefusal(400, "Choose an element, sheet or view on this branch revision.");
  }
  const label = el.kind === "sheet" ? [el.number, el.title].filter(Boolean).join(" · ") :
    el.kind === "view" ? el.name : mergeElementName(el, asElementId(el.id));
  return { kind: anchor.kind, revision: model.revision, id: el.id, label: label.slice(0, 300) };
}

export function discussion(pull: PullData, by: PullAuthor, heads: Heads,
  request: Extract<PullRequestAction, { action: "pullComment" | "pullResolve" }>, verifiedAnchor?: PullAnchor,
  recipients?: PullPerson[]): PullData {
  const thread = pull.threads.find(t => t.id === request.threadId);
  if (request.threadId && !thread) throw new MergeRefusal(404, "That discussion is unavailable.");
  const replace = (next: PullThread) => pull.threads.map(t => t.id === next.id ? next : t);
  if (request.action === "pullResolve") {
    if (!thread || thread.resolved === request.resolved) throw stale();
    const threads = replace({ ...thread, resolved: request.resolved });
    const description = [thread.anchor?.label, thread.comments[0]?.body.slice(0, 120)].filter(Boolean).join(" · ");
    return changedPull({ ...pull, threads }, by, heads, request.resolved ? "resolved" : "reopened_thread", description, thread.id);
  }
  if (thread && (verifiedAnchor || request.purpose)) throw new MergeRefusal(400, "Replies use their discussion’s original purpose and anchor.");
  if (request.purpose === "finding" && !verifiedAnchor) throw new MergeRefusal(400, "Anchor the finding to the reviewed revision.");
  if (request.purpose === "request_review" && !recipients?.length) throw new MergeRefusal(409, "Choose an eligible reviewer first.");
  if (thread?.resolved) throw new MergeRefusal(409, "Reopen the discussion before replying.");
  const comment: PullComment = { id: randomUUID(), ...by, createdAt: new Date().toISOString(), body: request.body,
    ...(request.purpose ? { purpose: request.purpose } : {}), ...(recipients ? { recipients } : {}) };
  const next: PullThread = thread ? { ...thread, comments: [...thread.comments, comment] } :
    { id: randomUUID(), ...(verifiedAnchor ? { anchor: verifiedAnchor } : {}), resolved: false, comments: [comment] };
  const threads = thread ? replace(next) : [...pull.threads, next];
  const subject = recipients?.map(r => r.name).join(", ") ?? (request.purpose === "finding" ? verifiedAnchor?.label : undefined);
  return changedPull({ ...pull, threads }, by, heads, request.purpose ?? (thread ? "replied" : "commented"),
    subject ? [subject, request.body].join("\n") : request.body, next.id);
}


/** Reactions are mutable annotations, not approvals or new conversation entries. */
export function reactToComment(pull: PullData, person: PullPerson, request: Extract<PullRequestAction, { action: "pullReact" }>): PullData {
  const thread = pull.threads.find(t => t.comments.some(c => c.id === request.commentId));
  if (!thread) throw new MergeRefusal(404, "This comment is no longer available.");
  const comments = thread.comments.map(c => {
    if (c.id !== request.commentId) return c;
    const reactions = (c.reactions ?? []).filter(r => r.kind !== request.kind || r.person.id !== person.id);
    if (request.active) reactions.push({ kind: request.kind, person });
    return { ...c, reactions };
  });
  return { ...pull, version: pull.version + 1, threads: pull.threads.map(t => t === thread ? { ...t, comments } : t) };
}
