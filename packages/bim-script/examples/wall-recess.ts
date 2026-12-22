/**
 * Flush device with a one-sided back box. Run with npm run example -- wall-recess.
 * Positive length type values centre the pocket on the wall station and
 * mounting height unless wall_recess_offset shifts the centre vertically.
 * Local -Y is into the wall. Only proud trim can overhang.
 * Coordination still checks the opposite face, other equipment and openings.
 * On disposable Showcase with the Studio IFC, set showcase=true to preview
 * a temporary native host over the link. Keep the linked clash for review.
 * This records fit intent only. It cuts no wall and approves no construction.
 */
import { building, checks, defineScript, equipment, parts, units } from "@permitzip/bim-script";

const { mm } = units;
export default defineScript({
  kind: "layout",
  reads: { levels: true, linked: true, kinds: ["wall", "opening", "part", "part_type"] },
  parameters: {
    showcase: { type: "boolean", label: "Preview the E-101 box on a temporary copy of the Studio IFC wall", default: false },
  },
  run(ctx, values) {
    if (values.showcase) {
      const level = ctx.model.find("L1"), device = ctx.model.find("rec-105");
      const studio = ctx.model.linkedWalls({ modelId: "showcase-architecture" }).find(w => w.globalId === "7YvctVUKr0kugbFTf53O9L");
      if (level?.kind !== "level" || device?.kind !== "part" || !studio) {
        ctx.report("Recess review", "Open disposable Showcase with the Studio IFC and E-101 device R-01.");
        return;
      }
      ctx.note({ publicNote: "Preview only. This test duplicates the linked partition to check wall recess advice." });
      const wall = building.wall(ctx, {
        level: level.id, from: { x: mm(studio.start.x), y: mm(studio.start.y) }, to: { x: mm(studio.end.x), y: mm(studio.end.y) },
        thickness: mm(studio.thicknessMm), height: mm(studio.topMm - studio.baseMm),
      });
      const onWall = { wall, along: mm(studio.lengthMm / 4), toward: {
        x: mm(studio.start.x + 500 * studio.normalLeft.x), y: mm(studio.start.y + 500 * studio.normalLeft.y),
      } };
      const copy = equipment.place(ctx, { type: device.typeId, level: level.id, onWall, height: mm(450), mark: "R-TEST" });
      ctx.report("Recess review", checks.clashes(ctx, { ids: [copy.id], involving: true, types: ["hard"], includeLinked: true }));
      return;
    }
    ctx.note({ publicNote: "Check a synthetic flush device and its one-sided wall recess." });
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
    const wall = building.wall(ctx, {
      level, from: { x: mm(820000), y: mm(0) }, to: { x: mm(824000), y: mm(0) },
      thickness: mm(120), height: mm(2800),
    });
    const p = parts.part("Flush outlet", { type: "Single", category: "electrical_device", hosting: "wall_face" });
    p.param("wall_recess_width", { label: "Recess width", value: mm(60) });
    p.param("wall_recess_height", { label: "Recess height", value: mm(100) });
    p.param("wall_recess_depth", { label: "Recess depth", value: mm(50) });
    p.box({ length: mm(60), width: mm(50), height: mm(100) }, { x: mm(0), y: mm(-25), base: mm(-50) });
    p.box({ length: mm(78), width: mm(4), height: mm(120) }, { x: mm(0), y: mm(2), base: mm(-60) });
    const type = "example.flush-outlet";
    ctx.edit({ type: "save_part_types", label: "Flush outlet", types: [{ typeId: type, definition: p.build() }] });
    const onWall = { wall, along: mm(1000), toward: { x: mm(821000), y: mm(500) } };
    const outlet = equipment.place(ctx, { type, level, onWall, height: mm(450), mark: "R1" });
    // The starter boxes are 55 × 95 × 20 mm. Their centres are 60 mm above
    // the insertion point, so at 450 mm the box and connector sit at 510 mm.
    const duplex = equipment.place(ctx, { type: "builtin:duplex-receptacle@1", level, onWall: { wall, along: mm(2000), side: 1 }, height: mm(450), mark: "R2" });
    const gfci = equipment.place(ctx, { type: "builtin:gfci-receptacle@1", level, onWall: { wall, along: mm(3000), side: -1 }, height: mm(450), mark: "G1" });
    // Reducing the custom box's declared depth to 40 mm leaves a hard clash.
    ctx.report("Hard clashes", checks.clashes(ctx, { ids: [outlet.id, duplex.id, gfci.id], involving: true, types: ["hard"] }));
    ctx.label("Check recessed outlet fit");
  },
});
