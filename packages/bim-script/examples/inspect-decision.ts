// Run with npm run example -- inspect-decision --showcase.
// G-059 models the space a load needs as a stationary solid. Each check is
// a local hard clash against that envelope, not a simulated vehicle motion.
import { building, checks, defineScript, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  notes: { publicNote: "Checked the three Receiving Hall obstructions against the same load envelope." },
  async run(ctx) {
    const subjectId = "review-load";
    // The CLI also runs on a new or starter model. Build the four boxes there.
    if (!ctx.model.find(subjectId)) {
      const levelId = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
      const place = (id: string, x: number, y: number, z: number, dx: number, dy: number, dz: number) => {
        const part = parts.part("Receiving Hall", { type: id, category: "generic" });
        part.box({ length: units.mm(dx), width: units.mm(dy), height: units.mm(dz) });
        ctx.edit({ type: "place_part", partId: id, typeId: id + "-type", partType: part.build(),
          levelId, position: { x, y }, offsetMm: z, mark: id });
      };
      place(subjectId, 0, 0, 0, 2200, 12000, 3100);
      place("review-bollard", 300, -4000, 0, 360, 360, 1320);
      place("review-guide", -900, 0, 0, 520, 520, 4380);
      place("review-duct", 0, 4000, 2840, 4400, 1250, 620);
    }
    const inspect = (sequence: number, obstacleId: string, commandId: string) =>
      checks.inspectDecision(ctx, { subjectId, obstacleId, sequence, commandId });
    const initial = await inspect(0, "review-bollard", "initial-check");
    // Native move_elements deltas are in millimetres.
    ctx.edit({ type: "move_elements", ids: ["review-bollard"], delta: { x: 1050, y: 0 } });
    const guide = await inspect(1, "review-guide", "move-bollard-east");
    ctx.edit({ type: "move_elements", ids: ["review-guide"], delta: { x: -720, y: 0 } });
    const duct = await inspect(2, "review-duct", "move-guide-west");
    ctx.edit({ type: "move_elements", ids: ["review-duct"], delta: { x: 0, y: 0 }, dzMm: 650 });
    const final = await inspect(3, "review-duct", "raise-duct");
    const reviews = [initial, guide, duct, final];
    const remaining = checks.clashes(ctx, { onlyRules: ["clash-hard"], ids: [subjectId], involving: true });
    if (reviews.map(r => r.decision.verdict).join(",") !== "blocked,blocked,blocked,clear" || remaining.length) {
      throw new Error("Expected three baseline clashes and a clear envelope after editing. Start with a fresh G-059.");
    }
    ctx.report("Receiving Hall", { decisions: reviews.map(r => r.decision), paths: reviews.map(r => r.path), remaining: remaining.length });
    ctx.label("Clear the Receiving Hall load envelope in three edits");
  },
});
