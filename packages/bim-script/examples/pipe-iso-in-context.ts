/**
 * A coordination iso of a few pipes in the context of the building: fit a
 * saved 3D view to the pipes, look from the south-east, and render it.
 *
 * The view's 3D crop box is fitted to the three cold-water pipes (grown out
 * to the levels and grid lines around them), the camera aims at that box,
 * and the picture is clipped to it: the far equipment run and the floor above
 * stay out. On a model with a linked architectural IFC, the host draws the
 * linked walls inside the box as halftone context (`linkedModels: false`
 * leaves them out). `regionMm` on a render is in PAPER millimetres of the
 * printed view, not model millimetres, so this script frames the pipes with
 * the view's own fit instead.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- pipe-iso-in-context`.
 */
import { building, defineScript, documents, routes, units } from "@permitzip/bim-script";

const { ft, in: inch } = units;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, linked: true, kinds: ["run_segment", "run_fitting", "mep_system", "wall", "grid"] },
  parameters: {},
  run(ctx) {
    const l1 = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const l2 = building.level(ctx, { name: "Level 2", elevation: ft(12) });
    for (const level of [l1, l2]) {
      building.walls(ctx, { level, points: [at(0, 0), at(80, 0), at(80, 40), at(0, 40)], closed: true, thickness: inch(8), height: ft(12) });
    }
    building.grid(ctx, { level: l1, label: "1", from: at(0, -5), to: at(0, 45) });
    building.grid(ctx, { level: l1, label: "2", from: at(30, -5), to: at(30, 45) });
    building.grid(ctx, { level: l1, label: "3", from: at(80, -5), to: at(80, 45) });

    // The pipes the iso is about: a cold-water branch in the west bay, 9 ft up.
    const branch = routes.along(ctx, {
      level: l1, domain: "pipe", size: routes.pipe(inch(1), "copper"), height: ft(9),
      system: { id: "iso-dcw", kind: "domestic_cold_water", name: "DCW" },
      points: [at(4, 10), at(20, 10), at(20, 30), at(26, 30)],
    });
    // Unrelated work the picture must leave out: a pipe in the east bay and one on Level 2.
    const east = routes.along(ctx, {
      level: l1, domain: "pipe", size: routes.pipe(inch(2), "copper"), height: ft(9),
      system: { id: "iso-dhw", kind: "domestic_hot_water", name: "DHW" },
      points: [at(50, 10), at(75, 10)],
    });
    const above = routes.along(ctx, {
      level: l2, domain: "pipe", size: routes.pipe(inch(2), "copper"), height: ft(9),
      system: { id: "iso-dcw-2", kind: "domestic_cold_water", name: "DCW L2" },
      points: [at(4, 20), at(26, 20)],
    });

    const pipes = [branch.segment(1), branch.segment(2), branch.segment(3)];
    // Request overhead ceiling context on the architectural link only.
    const arch = ctx.model.linkedModels().find(link => link.source === "host" && link.id === "showcase-architecture");
    const iso = documents.view3d(ctx, {
      name: "DCW branch iso", fitElements: pipes, lookFrom: "south_east", projection: "orthographic", id: "iso-dcw-branch",
      ...(arch ? { references: { [arch.id]: { visible: true, halftone: true, categories: { IFCCOVERING: { visible: true } } } } } : {}),
    });
    documents.renderView(ctx, iso, { label: "DCW branch iso", maxPx: 1400 });

    ctx.report("Iso", { view: iso, fitted: pipes, leftOut: [east.segment(1), above.segment(1)] });
    ctx.note({ publicNote: "Coordination iso of the DCW branch, fitted to its pipes." });
    ctx.label("DCW branch iso");
  },
});
