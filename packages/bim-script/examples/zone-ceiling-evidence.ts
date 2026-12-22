/** Approve the synthetic setup once, then run with review=true. */
import { building, defineScript, units } from "@permitzip/bim-script";

// Keep the synthetic zone clear of the Showcase building.
const at = (x: number, y: number) => ({ x: units.m(x - 45), y: units.m(y - 48) });
const rectangle = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {
    review: { type: "boolean", label: "Review the saved zone", default: false },
    showcase: { type: "boolean", label: "Read the Studio 104 floor finish on Showcase A-101", default: false },
  },
  run(ctx, { review, showcase }) {
    if (showcase) {
      ctx.report("Studio 104 finish at the probe", building.roomAssemblyProvenance(ctx, {
        spaceId: "sp-104", at: { x: units.ft(44), y: units.ft(12) }, floorSlabId: "slab-l1-main",
        ceilingId: "clg-l1-studio", floorFinishId: "studio-finish-sample",
        finishLayerCatalogue: { source: "Showcase sample finishes, revision 1", entry: { id: "showcase:studio-vinyl", layers: [
          { materialId: "architecture.sheet_vinyl", thicknessMm: 3, function: "finish" },
          { materialId: "showcase:levelling-screed", thicknessMm: 25, function: "substrate" },
        ] } },
      }));
      return;
    }
    if (review) {
      ctx.report("Zone ceiling evidence", building.zoneCeilingAssembly(ctx, { zoneId: "sample-ceiling-zone" }));
      return;
    }
    const level = building.level(ctx, { name: "Level 1", elevation: units.m(0) });
    const wall = { level, thickness: units.mm(200), height: units.m(3.2) };
    building.walls(ctx, { ...wall, closed: true, points: rectangle(0, 0, 12, 4) });
    for (const x of [4, 8]) building.wall(ctx, { ...wall, from: at(x, 0), to: at(x, 4) });
    const rooms = ["zone-alpha", "zone-beta", "zone-gamma"];
    for (const [i, id] of rooms.entries()) building.spaceInWalls(ctx, { id, level, number: `Z-${1 + i}`, name: `Example room ${i + 1}`, inside: at(4 * i + 2, 2) });
    building.editSpace(ctx, rooms[0]!, { ceilingHeight: units.m(2.6) });
    ctx.edit({ type: "create_element_type", typeId: "example-ceiling-type", name: "Example tile type", forKinds: ["ceiling"],
      values: { "material.id": "architecture.act_ceiling", "material.layer_set": "firm:example-tile-layers" } });
    building.ceiling(ctx, { id: "alpha-ceiling", level, space: rooms[0], typeId: "example-ceiling-type", outline: rectangle(0.5, 0.5, 3.5, 3.5), height: units.m(2.7) });
    building.ceiling(ctx, { id: "beta-ceiling", level, space: rooms[1], typeId: "example-ceiling-type", outline: rectangle(4.5, 0.5, 7.5, 3.5), height: units.m(2.7) });
    building.ceiling(ctx, { id: "unassigned-ceiling", level, outline: rectangle(8.5, 0.5, 11.5, 3.5), height: units.m(2.9) });
    ctx.edit({ type: "create_zone", zoneId: "sample-ceiling-zone", purpose: "thermal", name: "Example zone", spaceIds: rooms });
    ctx.note({ publicNote: "Create three sample rooms with two hosted ceilings and one detached ceiling for zone review." });
    ctx.label("Draw three synthetic rooms and author a native ceiling zone");
  },
});
