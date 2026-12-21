import { building, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["component", "sheet", "view"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Log an RFI that names the detail it is about. This records the question in the model; it submits nothing to anyone." });
    const level = ctx.model.levels().find((l) => l.kind === "level" && l.name === "Level 1")?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const footing = building.footing(ctx, { level, at: { x: units.ft(10), y: units.ft(10) }, width: units.ft(6), depth: units.ft(6), thickness: units.in(24), mark: "RFI-F1" });
    const sheet = documents.sheet(ctx, { number: "S-RFI-501", name: "FOUNDATION DETAILS", discipline: "structure" });
    // Pinned to the footing (what it is about) and to detail 4 on S-RFI-501 (where it is drawn).
    const rfi = documents.addQuestion(ctx, {
      number: "RFI-D12",
      text: "Confirm the footing thickness at detail 4: the plan shows 24 in. and the section shows 18 in.",
      askOf: "Structural EOR",
      elementIds: [footing],
      documentRefs: [{ kind: "detail", id: sheet, detail: "4" }],
    });
    ctx.report("RFI", { id: rfi, sheet, footing });
  },
});
