// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";

// A script receives only the review projection. Membership and model settings
// never enter the runner, and a write has no author or decision field.
const person = z.object({ id: z.string(), name: z.string() });
const revision = z.number().int().nonnegative();
const anchor = z.object({
  kind: z.enum(["element", "sheet", "view", "revision"]),
  id: z.string().min(1).max(200), revision, label: z.string().max(300).optional(),
});
const purpose = z.enum(["request_review", "finding"]).optional();
const comment = z.object({
  reactions: z.array(z.object({ kind: z.enum(["thumbs_up", "heart", "celebrate", "eyes"]), person })).optional(),
  purpose, recipients: z.array(person).optional(),
  id: z.string(), author: person, agent: person.optional(), body: z.string(), createdAt: z.string(),
});

// A conflict as the kernel summarizes it (`summarizeMergeConflict`): ids, field
// paths and short values, never a long list in full. Kinds stay open strings.
const sideDifference = z.object({
  size: revision, added: revision, removed: revision, changed: revision,
  addedIds: z.array(z.string()).optional(), removedIds: z.array(z.string()).optional(),
  changedIds: z.array(z.string()).optional(), reordered: z.boolean().optional(),
});
const conflictField = z.object({
  path: z.string(), base: z.unknown().optional(), ours: z.unknown().optional(), theirs: z.unknown().optional(),
  compact: z.object({ type: z.string(), baseSize: revision, ours: sideDifference, theirs: sideDifference }).optional(),
  withheld: z.boolean().optional(),
});
export const scriptPullConflictSchema = z.object({
  elementId: z.string(), elementKind: z.string().optional(), elementName: z.string().optional(),
  kind: z.string().optional(), words: z.string(),
  fields: z.array(conflictField).optional(), fieldCount: revision.optional(),
  duplicateOfElementId: z.string().optional(),
  dependentIds: z.array(z.string()).optional(), dependentIdCount: revision.optional(),
  lock: z.object({
    kind: z.string(), reason: z.string().optional(), by: z.string().optional(), at: z.string().optional(), name: z.string().optional(),
  }).optional(),
});
export type ScriptPullConflict = z.infer<typeof scriptPullConflictSchema>;

export const scriptPullRequestSchema = z.object({
  id: z.string().uuid(), number: revision, version: revision, title: z.string(), body: z.string(),
  status: z.enum(["draft", "open", "closed", "merged"]), author: person,
  createdAt: z.string(), updatedAt: z.string(),
  branchId: z.string(), branchName: z.string(), targetId: z.string().nullable(), targetName: z.string(),
  branchHead: revision, mainHead: revision, baseRevision: revision,
  submitted: z.object({ branchHead: revision, mainHead: revision }).optional(),
  outdated: z.boolean().optional(),
  commits: z.array(z.object({
    revision, actorName: z.string(), actorKind: z.enum(["agent", "human", "system"]),
    committedAt: z.string(), summary: z.string(), elementCount: revision,
  })).optional(),
  earlierCommits: z.boolean().optional(),
  mergePolicy: z.object({ allowOwnerMerge: z.boolean(), hasMergeAdmins: z.boolean() }).optional(),
  elementIds: z.array(z.string()), blockers: z.array(z.string()), canComment: z.boolean(),
  conflicts: z.array(scriptPullConflictSchema).optional(), conflictsCount: revision.optional(),
  reviewers: z.array(person.extend({ state: z.enum(["pending", "approved", "changes_requested"]) })),
  checks: z.object({
    scope: z.object({ model: z.literal("source"), baseRevision: revision, targetRevision: revision }).optional(),
    checked: revision.optional(), removed: revision.optional(),
    revision, complete: z.boolean(), total: revision, words: z.string(),
    counts: z.object({ error: revision, warning: revision, info: revision }),
    top: z.array(z.object({
      check: z.string(), severity: z.string(), rule: z.string(), message: z.string(),
      elementIds: z.array(z.string()), sheet: z.string().optional(), level: z.string().optional(),
    })),
  }).nullable(),
  threads: z.array(z.object({
    id: z.string(), anchor: anchor.optional(), resolved: z.boolean(), comments: z.array(comment),
  })),
  events: z.array(comment.extend({ kind: z.string(), branchHead: revision, mainHead: revision })),
});
export type ScriptPullRequest = z.infer<typeof scriptPullRequestSchema>;

export const scriptPullCommentSchema = z.object({
  action: z.literal("pull_comment"), purpose,
  id: z.string().uuid(), version: revision, body: z.string().trim().min(1).max(4000),
  anchor: anchor.omit({ label: true }).strict().optional(), threadId: z.string().uuid().optional(),
}).strict();
export type ScriptPullComment = z.infer<typeof scriptPullCommentSchema>;
export type ScriptPullAnchor = NonNullable<ScriptPullComment["anchor"]>;
