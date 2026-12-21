/**
 * Require thermal data on every layer before using an assembly's R-value.
 *
 * The first proposal mixes add-on materials with one of the project's own, so
 * `ctx` comes first. `requireComplete` stops the script if any layer has no
 * conductivity. The second proposal is still being picked: without the option
 * it comes back with null R and U and the layers that need data.
 *
 * Run it: `npm run example -- thermal-coverage`.
 */
import { building, defineScript, rendering, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  parameters: {},
  notes: { publicNote: "Add a sample wood fibre board to compare wall thermal coverage with an unrated finish." },
  reads: { levels: true },
  run(ctx) {
    const board = rendering.defineMaterial(ctx, {
      id: "project.coverage_wood_fibre", name: "Wood fibre board", category: "insulation",
      color: "#b99b6b", thermalConductivityWPerMK: 0.04,
    });
    const batt = { materialId: "architecture.batt_insulation", thickness: units.mm(90) };

    const rated = building.assemblyThermal(ctx, [
      { materialId: "architecture.brick_red", thickness: units.mm(100) },
      { materialId: board, thickness: units.mm(40) },
      batt,
      { materialId: "architecture.gypsum_partition", thickness: units.mm(15) },
    ], { requireComplete: true });
    ctx.report("Proposed wall", { rImperial: rated.rImperial, uValueImperial: rated.uValueImperial });

    const undecided = building.assemblyThermal(ctx, [
      { materialId: "example.unrated_finish", thickness: units.mm(10) },
      batt,
    ]);
    ctx.report("Alternative finish", { complete: undecided.complete, rImperial: undecided.rImperial, missingLayers: undecided.missingLayers });
  },
});
