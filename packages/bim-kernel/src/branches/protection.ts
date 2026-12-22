// SPDX-License-Identifier: Apache-2.0
import { ROOT_LINEAGE_ID } from "../lineages/types";

/** Extra requirements for changes entering a branch. These never grant edit
 * rights or replace the approvals required by a part's responsibilities. */
export interface PullRule {
  readonly reviewerIds: readonly string[];
  readonly minimumApprovals: number;
  readonly requireChecks: boolean;
  readonly requireResolved: boolean;
  readonly blockDirectEdits: boolean;
  /** Optional for existing models. The author keeps their original merge role. */
  readonly allowOwnerMerge?: boolean;
  readonly mergeAdminIds?: readonly string[];
}

export interface PullRules {
  readonly version: number;
  readonly defaults: PullRule;
  readonly branches: Readonly<Record<string, PullRule>>;
}

/** Named rules replace the reusable default. Older projects have no additional restrictions. */
export function pullRuleFor(rules: PullRules | undefined, branchId: string | null): PullRule {
  if (!rules) return { reviewerIds: [], minimumApprovals: 0, requireChecks: false, requireResolved: false, blockDirectEdits: false };
  const id = branchId ?? ROOT_LINEAGE_ID;
  return Object.hasOwn(rules.branches, id) ? rules.branches[id]! : rules.defaults;
}

/** Role only. The host must separately verify the session, rights on both
 * branches, current revisions, approvals and other protection requirements. */
export function hasPullMergeRole(rule: PullRule, userId: string, authorId: string, ownerId: string): boolean {
  if (userId === authorId) return true;
  if (userId === ownerId) return rule.allowOwnerMerge === true;
  return rule.mergeAdminIds?.includes(userId) === true;
}

export type BranchWrite = "direct" | "unreviewed_merge" | "reviewed_merge";

/** Other merge paths (e.g. copying across branches) cannot bypass a required review. */
export function branchWriteRefusal(rule: PullRule, write: BranchWrite): string | null {
  if (write === "reviewed_merge") return null;
  if (rule.blockDirectEdits) return "Direct edits are disabled on this branch. Make changes on a working branch and open a pull request.";
  if (write === "unreviewed_merge" && (rule.minimumApprovals > 0 || rule.reviewerIds.length || rule.requireChecks || rule.requireResolved)) {
    return "This branch requires a pull request before merging.";
  }
  return null;
}

interface ReviewDecision {
  readonly approver_id: string;
  readonly delta_digest: string;
  readonly decision: string;
  readonly signoff_seq: number;
}

export interface BranchProtectionInput {
  /** Assigned reviewers. All are required unless a specific subset is given. */
  readonly reviewerIds: readonly string[];
  readonly requiredReviewerIds?: readonly string[];
  /** People still authorized to review the proposed changes on both branches. */
  readonly eligibleReviewerIds: readonly string[];
  readonly proposerId?: string;
  readonly minimumApprovals: number;
  readonly digests: readonly string[];
  readonly decisions: readonly ReviewDecision[];
  readonly requireResolved: boolean;
  readonly unresolved: number;
  readonly requireChecks: boolean;
  readonly branchHead: number;
  readonly checks?: {
    readonly revision: number;
    readonly complete: boolean;
    readonly counts: { readonly error: number };
  } | null;
}

type ReviewerState = "approved" | "declined" | "waiting" | "unavailable";

/** Evaluate a server snapshot at preview and again at landing. Each approval
 * covers just the digest seen by its author. A person counts once, after
 * approving every current part. A request for changes survives a quorum. */
export function evaluateBranchProtection(input: BranchProtectionInput) {
  const required = new Set(input.requiredReviewerIds ?? input.reviewerIds);
  const assigned = new Set([...input.reviewerIds, ...required]);
  const eligible = new Set(input.eligibleReviewerIds);
  const current = new Set(input.digests);
  const latest = new Map<string, Map<string, ReviewDecision>>();
  for (const row of input.decisions) {
    if (!assigned.has(row.approver_id) || !current.has(row.delta_digest)) continue;
    let parts = latest.get(row.approver_id);
    if (!parts) {
      parts = new Map();
      latest.set(row.approver_id, parts);
    }
    const prior = parts.get(row.delta_digest);
    if (!prior || prior.signoff_seq < row.signoff_seq) parts.set(row.delta_digest, row);
  }

  function stateOf(id: string): ReviewerState {
    if (!eligible.has(id) || id === input.proposerId) return "unavailable";
    const parts = latest.get(id);
    if (!parts) return "waiting";
    let approved = 0;
    for (const row of parts.values()) {
      if (row.decision === "declined") return "declined";
      if (row.decision === "approved") approved++;
    }
    return approved === current.size ? "approved" : "waiting";
  }

  const reviewers = Array.from(assigned, id => ({ id, state: stateOf(id) }));
  const approved = reviewers.filter(r => r.state === "approved").length;
  const blockers: string[] = [];
  if (reviewers.some(r => r.state === "declined")) blockers.push("A reviewer requested changes.");
  if (reviewers.some(r => required.has(r.id) && r.state === "unavailable")) blockers.push("A required reviewer cannot independently review these changes.");
  if (reviewers.some(r => required.has(r.id) && r.state === "waiting")) blockers.push("A required reviewer still needs to approve these changes.");
  if (approved < input.minimumApprovals) blockers.push(`Independent approvals required (${approved} of ${input.minimumApprovals}).`);
  if (input.requireResolved && input.unresolved !== 0) blockers.push("Resolve outstanding discussions before merging.");
  const checks = input.checks;
  if (input.requireChecks && (!checks?.complete || checks.revision !== input.branchHead || checks.counts.error !== 0)) {
    blockers.push("Checks must pass on the latest branch revision.");
  }
  return { allowed: blockers.length === 0, blockers, reviewers, approved };
}
