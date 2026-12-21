/**
 * Which hosted branches still have a pending merge?
 *
 * A proposal can remain open after approval. Some parts may already
 * have merged. Check the editor's Merges list for review decisions.
 * A standalone server knows only proposals made through it.
 *
 * It changes nothing, so it also runs on a model server without branches.
 *
 * On Showcase (`npm run demo`), sheet G-709 walks through it, and the
 * Branch menu marks the seeded "Mechanical · West hall · Condensate and
 * chilled water coordination" branch "Merge proposed, awaiting approval".
 *
 * Read-only: npm run example -- branch-proposals
 */
import { defineScript, branches } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: {},
  notes: { publicNote: "Report every visible branch with its state and any pending merge." },
  run(ctx) {
    const all = branches.list(ctx);
    const current = branches.current(ctx);
    const ended = (state: string) => state === "merged" || state === "closed";
    const pending = (b: (typeof all)[number]) => !ended(b.state) && (!!b.proposal || b.state === "merge_proposed");
    const progress = (b: (typeof all)[number]) => {
      if (ended(b.state)) return b.state;
      if (b.proposal?.state === "partly_merged") return "partly merged";
      if (pending(b)) return "pending merge";
      return b.proposal === undefined ? "not known here" : "none pending";
    };
    const row = (b: (typeof all)[number]) => ({ id: b.id, name: b.name, state: b.state, baseRevision: b.baseRevision, merge: progress(b) });
    ctx.report("Branches", {
      current: current ? row(current) : "Main",
      pendingMerge: all.filter(pending).map((b) => ({ ...row(b), proposal: b.proposal, note: "Check Merges in the editor for approval decisions." })),
      open: all.filter((b) => !ended(b.state) && !pending(b)).map(row),
      merged: all.filter((b) => b.state === "merged").map(row),
      closed: all.filter((b) => b.state === "closed").map(row),
      note: all.length === 0 ? "No visible branches on this model." : `${all.length} visible branches.`,
    });
  },
});
