/** Selected modeled widths only. No path, obstruction or clearance analysis. */
import { building, defineScript, units } from "@permitzip/bim-script";

const point = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["space", "wall", "opening"] },
  parameters: { showcase: { type: "boolean", label: "Read space 105 and D106 on Showcase A-103", default: false } },
  run(ctx, { showcase }) {
    if (showcase) {
      ctx.report("Print room", building.passageBottleneckEvidence(ctx, { level: "L1", sections: [
        { kind: "space_section", space: "sp-105", from: point(14326, 7400), to: point(17069, 7400) },
        { kind: "door_opening", opening: "d-106" },
      ] }));
      return;
    }
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const space = building.space(ctx, { level, id: "sample-passage", name: "Sample passage", number: "P-S",
      outline: [point(-46000, -42000), point(-40000, -42000), point(-40000, -40800), point(-46000, -40800)] });
    const wall = building.wall(ctx, { level, from: point(-46000, -42000), to: point(-46000, -40800),
      thickness: units.mm(150), height: units.mm(3000) });
    const opening = building.door(ctx, { wall, id: "sample-narrow", along: units.mm(600), width: units.mm(900), mark: "D-S" });
    ctx.report("Sample passage", building.passageBottleneckEvidence(ctx, { level, sections: [
      { kind: "space_section", space, from: point(-43000, -42000), to: point(-43000, -40800) },
      { kind: "door_opening", opening },
    ] }));
    ctx.note({ publicNote: "Compare a synthetic passage section with its modeled door opening." });
  },
});
