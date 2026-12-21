/**
 * Discard a branch's changes to some elements: they go back to the parent’s version
 * at the branch base (#1335).
 *
 * Use a disposable Showcase. "inspect" (the default) saves nothing. Run
 * "branch" to start a branch, then run "change" and "discard" on it with
 * `branch: "Discard exercise"` (starting a branch never moves the connection,
 * so other agents sharing it stay where they were). "change" deletes the review wall
 * on sheet E-001, renames its view and adds a level. Then "discard": the
 * preview lists the wall restored with its original id, the view's name
 * edited back and the new level removed; approving lands one step.
 * Discarding is refused on Main, for an id on neither side, and for a locked
 * element. It is the only edit in its script.
 *
 * Read-only start: npm run example -- discard-branch-changes --showcase
 */
import { branches, defineScript } from "@permitzip/bim-script";

const wall = "group-review-already";
const view = "view-undo-phase-review";
const added = "level-discard-demo";

export default defineScript({
  kind: "layout",
  reads: { ids: ["group-review-already", "view-undo-phase-review", "level-discard-demo", "sheet-e001"] },
  notes: { publicNote: "Change synthetic Showcase elements on a branch, then discard those changes back to the branch base." },
  parameters: {
    step: {
      type: "choice", label: "Step", default: "inspect",
      choices: [
        { value: "inspect", label: "Read the branch and the three elements" },
        { value: "branch", label: "Start a branch for the exercise" },
        { value: "change", label: "On the branch: delete the wall, rename its view, add a level" },
        { value: "discard", label: "Discard the branch's changes to those three elements" },
      ],
    },
  },
  run(ctx, { step }) {
    if (ctx.model.find("sheet-e001")?.kind !== "sheet") {
      if (step !== "inspect") throw new Error("Use a disposable copy of the Showcase model.");
      ctx.report("Exercise needs Showcase", "Open a disposable Showcase copy and start with sheet E-001.");
      return;
    }
    if (step === "branch") {
      branches.create(ctx, { name: "Discard exercise" });
      ctx.label("Start the discard exercise branch");
      return;
    }
    if (step === "change") {
      if (!branches.current(ctx)) throw new Error('Run the branch step first, then run this step with branch: "Discard exercise": these changes belong on a branch, not Main.');
      if (ctx.model.find(wall)) ctx.edit({ type: "delete_elements", ids: [wall], policy: "refuse" });
      ctx.edit({ type: "rename_view", viewId: view, name: "Undo exercise wall (branch option)" });
      if (!ctx.model.find(added)) ctx.edit({ type: "create_level", levelId: added, name: "Discard exercise level", elevationMm: 30_000 });
      ctx.label("Branch changes to discard");
      return;
    }
    if (step === "discard") {
      branches.discardChanges(ctx, { ids: [wall, view, added], reason: "Design reversed: back to the branch base" });
      ctx.label("Discard the branch's changes to the wall, its view and the level");
      return;
    }
    const viewEl = ctx.model.find(view);
    ctx.report("Discard exercise", {
      branch: branches.current(ctx)?.name ?? "Main",
      wallPresent: ctx.model.find(wall)?.kind === "wall",
      viewName: viewEl && "name" in viewEl ? viewEl.name : null,
      addedLevelPresent: ctx.model.find(added) !== undefined,
    });
  },
});
