/**
 * Rebase a branch that stores an old record.
 *
 * Step "inspect" (the default) reports the current branch and its base
 * revision. It changes nothing, so it also runs on Main or on a model server
 * without branches.
 *
 * Step "rebase" pulls the parent's latest changes into the current branch
 * with branches.rebase, in its own script. A record the branch already stores
 * that the rebase carries unchanged (the parent never touched it) is kept as
 * stored even when it breaks a rule it was saved before, such as a part type
 * whose body names a material by display name: the saved result lists it in
 * `warnings` (`element_ids`, `words`) instead of refusing the rebase. Fix it
 * on the branch. A record the rebase changes, a resolved conflict, or one
 * the parent's change breaks is still checked and refused.
 *
 * On Showcase (`npm run demo`), sheet G-712 walks through rebasing the
 * "Access panels (stored material name)" branch after an unrelated Main change.
 *
 * Read-only start: npm run example -- branch-rebase-warnings
 */
import { defineScript, branches } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  notes: { publicNote: "Rebase the current branch; an old stored record it carries unchanged comes back as a warning." },
  parameters: {
    step: {
      type: "choice", label: "Step", default: "inspect",
      choices: [
        { value: "inspect", label: "Report the current branch" },
        { value: "rebase", label: "Rebase the current branch onto its parent" },
      ],
    },
  },
  run(ctx, { step }) {
    const current = branches.current(ctx);
    if (step === "rebase") {
      if (!current) throw new Error("This runs on Main. Run it on the branch to rebase (pass branch to bim_run_script).");
      branches.rebase(ctx, { summary: "Pull the parent's latest changes" });
      ctx.label(`Rebase branch "${current.name}" onto its parent`);
      return;
    }
    if (step !== "inspect") throw new Error("Choose inspect or rebase.");
    ctx.report("Branch", {
      current,
      note: current
        ? "Run again with step \"rebase\". The saved result's warnings name any stored record kept as it was."
        : "On Main. Run this on a branch to rebase it.",
    });
  },
});
