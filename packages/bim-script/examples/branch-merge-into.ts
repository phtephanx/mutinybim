/**
 * Integrate trade branches on a shared branch before Main (#1339): start a
 * branch from another branch, merge one branch into another, and pull the
 * parent's changes into a branch.
 *
 * Step "inspect" (the default) reports the branches on this model with their
 * parents. It changes nothing, so it also runs on a model server without
 * branches.
 *
 * Step "fork" starts `name` from the `target` branch (`branches.create` with
 * `from`). Step "merge" merges `source` into `target` (`branches.mergeInto`):
 * the preview lists new, changed and removed records and any conflicts, a
 * person approves it, and it lands as one revision on the target with the
 * same element ids. Settle a conflict with `choose` (ours = target, theirs =
 * source) on `conflictId`. Step "rebase" pulls the parent's latest changes
 * into the current branch (`branches.rebase`).
 *
 * Step "onto-main" is for a branch whose parent already merged into Main
 * (re-parent on merge): it rebases the current branch onto Main with
 * `branches.rebase(ctx, { onto: "main" })`. The merge base is where the branch
 * started on its parent, so its own edits, made before and after the parent
 * merged, are kept, and only Main's own change to a field it changed is a
 * conflict (settle it with `conflictId` and `choose`: ours = Main, theirs =
 * this branch). The branch then starts from Main, and `branches.proposeMerge`
 * proposes it into Main; it does so before the rebase too, compared the same
 * way. Step "inspect" marks each branch whose parent merged (`parentMerged`).
 *
 * Main is never a target: it only changes through `branches.proposeMerge`,
 * reviewed by the engineer of record.
 *
 * A source that removes a level (or any host) the target's newer records
 * still use comes back as a conflict on the removed record, with the ids of
 * the records that use it in `dependentIds`; nothing lands, and `ours` keeps
 * it. A merge never leaves walls or slabs on a level that is gone. Each
 * conflict's words name the two branches, never Main, and say how to settle
 * it: resolve, then preview the merge again.
 *
 * An element the source changed that is locked or pinned on the target comes
 * back as a `locked_on_target` conflict with its `lock` (kind, reason, who
 * locked it): the landing would be refused, so the preview says so first.
 * Unlock it on the target (`building.unlock` on that branch), or settle it
 * with `choose` "ours" on `conflictId`: `ours` on a whole element keeps the
 * target's copy even when the element has no field conflict. The answer's
 * `resolutions` says which ones applied and which ids matched nothing.
 *
 * On Showcase (`npm run demo`), sheet G-708 walks through merging
 * "Plumbing (condensate interface)" into "Unified construction set",
 * (step 7) "Levels rework (per building)" into it, which conflicts,
 * (step 8) "Facade rework (storefront)", whose storefront wall is pinned on
 * the unified set, and (step 9) the unified set into the levels branch, whose
 * conflict names the levels branch as the side that removed the mezzanine.
 *
 * Read-only start: npm run example -- branch-merge-into
 */
import { defineScript, branches } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  notes: { publicNote: "Merge one hosted branch into another; Main only changes through the reviewed merge." },
  parameters: {
    step: {
      type: "choice", label: "Step", default: "inspect",
      choices: [
        { value: "inspect", label: "List branches and their parents" },
        { value: "fork", label: "Start a branch from the target branch" },
        { value: "merge", label: "Merge the source branch into the target branch" },
        { value: "rebase", label: "Pull the parent's changes into the current branch" },
        { value: "onto-main", label: "Rebase onto Main once the parent merged into Main" },
      ],
    },
    source: { type: "text", label: "Source branch (id or exact name; blank: current)", default: "Plumbing (condensate interface)", maxLength: 80 },
    target: { type: "text", label: "Target branch (id or exact name)", default: "Unified construction set", maxLength: 80 },
    name: { type: "text", label: "New branch name (fork)", default: "Mechanical (condensate interface)", maxLength: 80 },
    conflictId: { type: "text", label: "Conflicting element id to settle (optional)", default: "", maxLength: 200 },
    choose: {
      type: "choice", label: "Settle it with", default: "theirs",
      choices: [
        { value: "theirs", label: "The source's value" },
        { value: "ours", label: "The target's value" },
      ],
    },
  },
  run(ctx, { step, source, target, name, conflictId, choose }) {
    const all = branches.list(ctx);
    const nameOf = (id: string | null | undefined) => (id ? (all.find((b) => b.id === id)?.name ?? id) : "Main");
    if (step === "fork") {
      branches.create(ctx, { name, from: target });
      ctx.label(`Start "${name.trim()}" from "${target.trim()}"`);
      return;
    }
    if (step === "merge") {
      if (target.trim().toLowerCase() === "main") throw new Error("Main only changes through branches.proposeMerge; pick a branch as the target.");
      branches.mergeInto(ctx, {
        target,
        ...(source.trim() ? { source } : {}),
        summary: "Integrate before Main",
        ...(conflictId.trim() ? { resolutions: [{ elementId: conflictId.trim(), choose: choose === "ours" ? "ours" : "theirs" }] } : {}),
      });
      ctx.label(`Merge "${source.trim() || "current branch"}" into "${target.trim()}"`);
      return;
    }
    if (step === "rebase") {
      branches.rebase(ctx, { summary: "Pick up the parent's latest changes" });
      ctx.label("Rebase this branch onto its parent");
      return;
    }
    if (step === "onto-main") {
      const here = branches.current(ctx);
      const parent = here?.parentId ? all.find((b) => b.id === here.parentId) : undefined;
      if (here?.parentId && parent?.state !== "merged") {
        throw new Error(`"${nameOf(here.parentId)}" hasn't merged into Main yet: rebase onto it (step "rebase"), or merge it first.`);
      }
      branches.rebase(ctx, {
        onto: "main",
        summary: "The parent merged into Main: continue from Main",
        ...(conflictId.trim() ? { resolutions: [{ elementId: conflictId.trim(), choose: choose === "ours" ? "ours" : "theirs" }] } : {}),
      });
      ctx.label("Rebase this branch onto Main");
      return;
    }
    if (step !== "inspect") throw new Error("Choose inspect, fork, merge, rebase or onto-main.");
    ctx.report("Branches", {
      current: branches.current(ctx),
      branches: all.map((b) => ({
        id: b.id, name: b.name, state: b.state, parent: nameOf(b.parentId), baseRevision: b.baseRevision,
        ...(b.parentId && all.find((p) => p.id === b.parentId)?.state === "merged" ? { parentMerged: true } : {}),
      })),
      note: all.length === 0 ? "No hosted branches on this model (or this server edits Main only)." : 'Run again with step "merge" to merge source into target.',
    });
  },
});
