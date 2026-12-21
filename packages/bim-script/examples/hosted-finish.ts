/** Create a saved synthetic host space and a separate upper slab, then review one finish patch. */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

const point = (x: number, y: number) => ({ x: units.m(x), y: units.m(y) });
const rect = (x: number, y: number, width: number, depth: number) => [point(x, y), point(x + width, y), point(x + width, y + depth), point(x, y + depth)];
export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {
    prepare: { type: "boolean", label: "Create a separate synthetic room and upper slab", default: true },
    confirm: { type: "text", label: "Paste the reviewed receipt digest only to propose the finish", default: "" },
  },
  run(ctx, { prepare, confirm }) {
    ctx.label("Review a room-hosted finish below an exact existing slab");
    if (prepare) {
      const lower = building.level(ctx, { id: "o38-base", name: "Finish Demo Floor", elevation: units.m(36) });
      const upper = building.level(ctx, { id: "o38-top", name: "Finish Demo Upper Floor", elevation: units.m(40) });
      building.space(ctx, { id: "o38-space", level: lower, name: "Finish demonstration", number: "F-38",
        outline: rect(340, 340, 8, 6), ceilingHeight: units.m(3.2) });
      building.floor(ctx, { id: "o38-slab", level: upper, points: rect(339, 339, 10, 8), thickness: units.mm(250) });
      ctx.edit({ type: "create_element_type", typeId: "o38-type", name: "Synthetic ceiling finish", forKinds: ["ceiling"] });
      const crop = { from: point(338, 338), to: point(350, 348) };
      const lowerPlan = documents.ceilingView(ctx, { id: "o38-lower-view", name: "Finish demo lower ceiling plane", level: lower, scale: 75, crop });
      const upperPlan = documents.planView(ctx, { id: "o38-upper-view", name: "Finish demo upper slab", level: upper, scale: 75, crop });
      const cut = documents.sectionView(ctx, { id: "o38-cut", name: "Hosted finish and overhead slab section",
        from: point(339, 341), to: point(349, 341), depth: units.m(1), scale: 75,
        crop: { from: point(0, 35.5), to: point(10, 40.5) } });
      const sheet = documents.sheet(ctx, { id: "o38-sheet", number: "G-915", name: "Hosted finish and upper slab geometry" });
      documents.place(ctx, sheet, lowerPlan, { x: units.mm(225), y: units.mm(180) });
      documents.place(ctx, sheet, upperPlan, { x: units.mm(430), y: units.mm(180) });
      documents.place(ctx, sheet, cut, { x: units.mm(610), y: units.mm(180) });
      ctx.note({ publicNote: "A separate synthetic finish demonstration with no designed hangers or structural approval." });
      return;
    }
    const result = building.reviewHostedFinish(ctx, {
      expectedRevision: ctx.model.revision, id: "o38-ceiling", spaceId: "o38-space", overheadSlabId: "o38-slab", typeId: "o38-type",
      outline: rect(342, 340.5, 3, 2), height: units.m(2.8), minimumHeightAboveDatum: units.m(2.7), minimumGapBelowSlab: units.mm(300),
      assumption: "finish_only_support_not_designed", ...(confirm ? { confirm } : {}),
    });
    if (result.status === "proposed")
      ctx.note({ publicNote: "Propose only the reviewed room-hosted finish plane. No hanger design or structural support is implied." });
    ctx.report("Hosted finish geometry and assumptions", result);
  },
});
