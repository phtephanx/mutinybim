/**
 * A printed 3D view of a two-storey building: its floors, roof and ceiling
 * print as solids. Their edges print, and they hide what is behind them, as
 * the live 3D view shows them.
 *
 * The Level 2 floor overhangs the walls by 1 ft and has a stair hole; a gable
 * roof overhangs 2 ft; Level 1 has a ceiling and two partitions, one under
 * the floor and one under the stair hole. The script saves two 3D views and
 * renders both: the building from the south-west, and Level 2 cut 4 ft above
 * its floor, seen from above. In the cut, the floor and its stair hole print,
 * the partition under the hole shows through it, and the partition under the
 * floor and the ceiling are hidden.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- printed-3d-floors`.
 */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;
// Keep the example clear of the Showcase campus. Move the building and
// both camera frames together if using a different demonstration site.
const originFt = { x: 1900, y: 1900 };
const at = (x: number, y: number) => ({ x: ft(originFt.x + x), y: ft(originFt.y + y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "slab", "ceiling", "architecture.roof"] },
  parameters: {},
  run(ctx) {
    const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
    const roofLevel = building.level(ctx, { name: "Roof", elevation: ft(22) });
    const outline = rect(0, 0, 32, 24);
    building.walls(ctx, { level: l1, points: outline, closed: true, thickness: inch(8), height: ft(12) });
    building.walls(ctx, { level: l2, points: outline, closed: true, thickness: inch(8), height: ft(10) });

    // The Level 2 floor, 1 ft past the walls, with an 8 x 8 ft stair hole.
    const floor = building.floor(ctx, { level: l2, points: rect(-1, -1, 33, 25), holes: [rect(21, 13, 29, 21)], thickness: inch(10), id: "floor-l2" });
    // A gable roof overhanging 2 ft, its ridge running east-west.
    const roof = building.roof(ctx, { level: roofLevel, points: rect(-2, -2, 34, 26), form: "gable", slopeDirectionDeg: 90, slopeRise: 0.25, thickness: inch(10), id: "roof" });
    const ceiling = building.ceiling(ctx, { level: l1, outline: rect(1, 1, 15, 23), height: ft(9), id: "ceiling-l1" });
    // Two 10 ft partitions on Level 1: one under the floor, one under the stair hole.
    const underFloor = building.wall(ctx, { level: l1, from: at(17, 3), to: at(17, 11), thickness: inch(5), height: ft(10), id: "partition-under-floor" });
    const underHole = building.wall(ctx, { level: l1, from: at(22, 17), to: at(28, 17), thickness: inch(5), height: ft(10), id: "partition-under-hole" });

    const whole = documents.view3d(ctx, {
      name: "Building from the south-west", lookFrom: "south_west", projection: "orthographic", id: "view-3d-sw",
      cropBox: { center: { ...at(16, 12), z: ft(13) }, halfSize: { x: ft(19), y: ft(15), z: ft(14) } },
    });
    // Level 2 cut 4 ft above its floor (16 ft), from above.
    const cut = documents.view3d(ctx, {
      name: "Level 2 cut, from above", lookFrom: "top", projection: "orthographic", id: "view-3d-l2-cut",
      cropBox: { center: { ...at(16, 12), z: ft(7.5) }, halfSize: { x: ft(19), y: ft(15), z: ft(8.5) } },
    });
    documents.renderView(ctx, whole, { label: "From the south-west", maxPx: 1400 });
    documents.renderView(ctx, cut, { label: "Level 2 cut", maxPx: 1400 });

    ctx.report("Printed 3D views", { whole, cut, floor, roof, ceiling, underFloor, underHole });
    ctx.note({ publicNote: "Two printed 3D views of a two-storey building whose floor, roof and ceiling print as solids." });
    ctx.label("Printed 3D floors, roof and ceiling");
  },
});
