/** Synthetic plan and schedule disagreement. Leave the decision open. */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  parameters: {},
  reads: { levels: true, kinds: ["wall", "opening", "question"] },
  run(ctx) {
    const level = building.level(ctx, { name: "Conflict exercise", elevation: units.ft(100) });
    const wall = building.wall(ctx, {
      level, from: { x: units.ft(0), y: units.ft(0) }, to: { x: units.ft(15), y: units.ft(0) },
      thickness: units.in(6), height: units.ft(10),
    });
    const door = building.door(ctx, {
      wall, along: units.ft(6), width: units.in(36), height: units.in(84), mark: "EX-104",
    });
    const result = documents.recordConflicts(ctx, [{
      about: "EX-104 width", askOf: "Architect", elementIds: [door], follows: "a",
      a: { source: "Exercise plan", says: "36 inches" },
      b: { source: "Exercise schedule", says: "42 inches" },
    }]);
    ctx.report("New questions", result.recorded);
    ctx.report("RFI table", documents.conflictTable(ctx));
    ctx.note({ publicNote: "Record both sources and keep the provisional door width open for review." });
    ctx.label("Record a plan and schedule discrepancy");
  },
});
