/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { hasPullMergeRole, branchWriteRefusal, evaluateBranchProtection, pullRuleFor, type BranchProtectionInput } from "../src/branches/protection";

const vote = (approver_id: string, delta_digest: string, signoff_seq = 1, decision = "approved") =>
  ({ approver_id, delta_digest, signoff_seq, decision });

const input: BranchProtectionInput = {
  reviewerIds: ["a", "b"], eligibleReviewerIds: ["a", "b"], proposerId: "author",
  minimumApprovals: 1, digests: ["roof", "wall"],
  decisions: [vote("a", "roof"), vote("a", "wall"), vote("b", "roof"), vote("b", "wall")],
  requireResolved: true, unresolved: 0, requireChecks: true, branchHead: 8,
  checks: { revision: 8, complete: true, counts: { error: 0 } },
};

it("uses a branch's own rule before the project default and preserves unconfigured behavior", () => {
  const open = pullRuleFor(undefined, null);
  const defaults = { ...open, requireResolved: true };
  const main = { ...open, blockDirectEdits: true };
  const rules = { version: 1, defaults, branches: { main, working: open } };
  expect(pullRuleFor(rules, null)).toEqual(main);
  expect(pullRuleFor(rules, "main")).toEqual(main);
  expect(pullRuleFor(rules, "working")).toEqual(open);
  expect(pullRuleFor(rules, "constructor")).toEqual(defaults);
  expect(branchWriteRefusal(defaults, "direct")).toBeNull();
  expect(branchWriteRefusal(defaults, "unreviewed_merge")).toMatch(/pull request/);
  expect(branchWriteRefusal(main, "direct")).toMatch(/disabled/);
  expect(branchWriteRefusal(main, "reviewed_merge")).toBeNull();
});

it("counts distinct authorized people who approved every current digest independently", () => {
  expect(evaluateBranchProtection(input)).toMatchObject({ allowed: true, approved: 2 });
  for (const change of [{ eligibleReviewerIds: ["a"] }, { proposerId: "b" }]) {
    expect(evaluateBranchProtection({ ...input, ...change })).toMatchObject({
      allowed: false, approved: 1, reviewers: [{ state: "approved" }, { state: "unavailable" }],
    });
  }
  expect(evaluateBranchProtection({ ...input, reviewerIds: ["a", "a"], minimumApprovals: 2 }))
    .toMatchObject({ allowed: false, approved: 1 });
  expect(evaluateBranchProtection({ ...input, digests: ["new roof", "wall"], decisions: [...input.decisions, vote("b", "new roof")] }))
    .toMatchObject({ allowed: false, reviewers: [{ state: "waiting" }, { state: "approved" }] });
});

it("keeps changes requested blocking even at quorum until superseded for the same part", () => {
  const decisions = [vote("b", "roof", 2, "declined"), ...input.decisions];
  const review = { ...input, requiredReviewerIds: ["a"], decisions };
  expect(evaluateBranchProtection(review)).toMatchObject({ allowed: false, approved: 1 });
  expect(evaluateBranchProtection({ ...review, decisions: [vote("b", "roof", 3), ...decisions] })).toMatchObject({ allowed: true });
  expect(evaluateBranchProtection({ ...review, digests: ["wall"] })).toMatchObject({ allowed: true });
});

it("requires complete successful checks on the current revision and resolved discussions when configured", () => {
  for (const checks of [null, { revision: 7, complete: true, counts: { error: 0 } },
    { revision: 8, complete: false, counts: { error: 0 } }, { revision: 8, complete: true, counts: { error: 1 } }]) {
    expect(evaluateBranchProtection({ ...input, checks }).allowed).toBe(false);
  }
  expect(evaluateBranchProtection({ ...input, unresolved: 1 }).allowed).toBe(false);
  expect(evaluateBranchProtection({ ...input, unresolved: 1, requireResolved: false, checks: null, requireChecks: false }).allowed).toBe(true);
});

it("extends the author role only on the configured destination, independently of reviewers", () => {
  const old = { ...pullRuleFor(undefined, null), reviewerIds: ["reviewer"] };
  const rules = { version: 1, defaults: old, branches: {
    main: { ...old, allowOwnerMerge: true }, nested: { ...old, mergeAdminIds: ["admin"] },
  } };
  const allowed = (target: string | null) => ["author", "owner", "admin", "reviewer"]
    .filter(id => hasPullMergeRole(pullRuleFor(rules, target), id, "author", "owner"));
  expect(allowed("other")).toEqual(["author"]);
  expect(allowed(null)).toEqual(["author", "owner"]);
  expect(allowed("nested")).toEqual(["author", "admin"]);
  expect(hasPullMergeRole({ ...old, mergeAdminIds: ["owner"] }, "owner", "author", "owner")).toBe(false);
});
