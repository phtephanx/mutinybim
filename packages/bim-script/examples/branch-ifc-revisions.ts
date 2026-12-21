import { defineScript } from "@permitzip/bim-script";

// Run on Main: the revision of every linked model the host registers.
// A script on an open proposal reads the same models with reads: { linked: true }
// and its preview names them as linked_revisions (see branch-linked-register).
// To pin a run on the proposal to exactly this registration, use the complete
// reported array as reads.linkedRevisions: an edit, a report with reads.all,
// documents.renderSheet(ctx, "M-101") or
// documents.exportModel(ctx, { format: "pdf", scope: { sheet: "M-101" } }).
// Never use model_reference IDs.
export default defineScript({
  kind: "report",
  reads: { linked: true },
  parameters: {},
  run(ctx) {
    const linked = ctx.model.linkedModels().filter(m => m.source === "host");
    if (!linked.length || linked.some(m => !m.revision)) {
      ctx.report("IFC", "No complete hosted revision set. Branch linked checks are unverified.");
      return;
    }
    ctx.report("linkedRevisions", linked.map(m => m.revision));
  },
});
