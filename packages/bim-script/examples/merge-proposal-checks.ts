// SPDX-License-Identifier: Apache-2.0
/**
 * Automated checks on a merge proposal, like CI on a pull request.
 *
 * When a branch is proposed for review (`branches.proposeMerge`), the host runs
 * the cheap automated checks over what the branch changed and attaches them
 * to the proposal: clashes around the changed elements (the coordination
 * lint `checks.clashes` runs), validation issues naming them, and Print
 * Proof on the sheets the branch changed. Reviewers see counts by severity and
 * the top findings. The target branch can require complete checks with
 * no errors on the latest revision.
 *
 * A proposed branch carries its proposal on `branches.list(ctx)` (and
 * `branches.current(ctx)`): `branch.proposal.checks`.
 *
 * Step "checks" (the default) reports the proposed branches on this model
 * with their saved checks. sourceChanged compares the checked revision with
 * the current branch's saved revision. It is unknown for other branches.
 * To read a hosted discussion's latest checks, use pullRequests.get(ctx)
 * with reads.pullRequests set to the proposal id.
 *
 * Step "propose" requests a merge into the current branch’s parent. The
 * hosted preview submits nothing. Inspect proposal.check_results for the
 * source revision, counts, complete flag and top findings. Missing or null
 * means unavailable. A person approves every apply. On hosted MutinyBIM the
 * approved apply saves the same proposal as Propose merge in the editor's
 * branch header, for the person, naming the assistant. Its reviewers see it
 * in Checklist › Merges waiting for you. On a stale open pull request, its
 * author or the owner can run "propose" again. Check proposal.refreshes and
 * proposal.pull_version before approving. The refresh keeps the discussion
 * and records the summary in its activity. It leaves the target unchanged.
 *
 * On Showcase (`npm run demo`), sheet G-711 walks through the seeded branch
 * "Merge checks demo (CRAH relocation)": a duplicate CRAH placed on top of
 * CRAH-1, eight revised sheets and a ninth sheet with title block overflow.
 *
 * Read-only start: npm run example -- merge-proposal-checks
 */
import { branches, defineScript } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  notes: { publicNote: "Read the automated checks attached to merge proposals, or request review of this branch." },
  parameters: {
    step: {
      type: "choice", label: "Step", default: "checks",
      choices: [
        { value: "checks", label: "Report the checks on open merge proposals" },
        { value: "propose", label: "Propose merge or refresh a stale pull request" },
      ],
    },
    branch: { type: "text", label: "Only this branch (id or exact name; blank: all)", default: "", maxLength: 200 },
    summary: { type: "text", label: "Proposal summary", default: "Ready for review", maxLength: 400 },
  },
  run(ctx, { step, branch, summary }) {
    if (step === "propose") {
      if (!branches.current(ctx)) throw new Error("Switch to a branch first: Main has nothing to propose into itself.");
      branches.proposeMerge(ctx, { summary });
      ctx.label("Propose merge into the parent");
      return;
    }
    if (step !== "checks") throw new Error("Choose checks or propose.");
    const wanted = branch.trim();
    const current = branches.current(ctx);
    const open = branches.list(ctx).filter((b) => b.proposal && (!wanted || b.id === wanted || b.name === wanted));
    ctx.report(open.length === 0 ? "No visible merge proposals" : `${open.length} merge proposal${open.length === 1 ? "" : "s"}`, {
      proposals: open.flatMap((b) => {
        const p = b.proposal;
        if (!p) return [];
        if (!p.checks) return [{ id: p.id, branch: b.name, words: "The host confirms a waiting proposal but supplied no checks." }];
        return [{
          id: p.id,
          branch: b.name,
          branchHead: p.branchHead,
          checkedRevision: p.checks.revision,
          sourceChanged: current?.id === b.id ? current.revision !== p.checks.revision : null,
          // These are pins on the proposal. A refresh alone cannot bring target edits into the branch.
          checkScope: p.checks.scope ?? { model: "source", targetRevision: p.mainHead },
          proposedAt: p.proposedAt,
          ...(p.summary ? { summary: p.summary } : {}),
          // Counts by severity, then each check (clash, validation, sheet) and the most severe findings.
          proofedSheets: p.checks.sheets.length,
          counts: p.checks.counts,
          checks: p.checks.checks,
          top: p.checks.top.slice(0, 5).map((f) => ({ check: f.check, severity: f.severity, rule: f.rule, message: f.message, ...(f.sheet ? { sheet: f.sheet } : {}), elements: f.elementIds })),
          words: p.checks.words,
          checksComplete: p.checks.complete,
        }];
      }),
      note: open.length === 0 ? "No matching proposals are visible here. Check the editor’s review list before proposing again."
        : "These are saved checks. If sourceChanged is true, the checks are stale. A null value means the source revision could not be compared.",
    });
  },
});
