// SPDX-License-Identifier: Apache-2.0
/** View the host edge of two taps on a round duct. No sheet metal allowances. */
import { building, defineScript, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Synthetic round takeoff comparison for checking the saddle profile in 3D." });
    const { ft, in: inch } = units;
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const at = (x: number, y: number) => ({ x: ft(x + 1320), y: ft(y + 820) });
    const run = { level, domain: "duct", height: ft(10), system: { id: "saddle-air", kind: "exhaust_air", name: "Round takeoffs" } } as const;
    const main = routes.along(ctx, { ...run, id: "saddle-main", size: routes.round(inch(12)), points: [at(0, 0), at(20, 0)] });
    for (const [id, x, family] of [["saddle-flare", 5, "duct.tap.conical"], ["saddle-collar", 15, "duct.tap.straight"]] as const) {
      routes.branch(ctx, { ...run, id, trunk: main.segment(1), size: routes.round(inch(6)),
        fittings: { branch_round: { family } }, points: [at(x, 0), at(x, 6)] });
    }
    ctx.report("Hosted taps", routes.hostedOn(ctx, main.segment(1)));
    ctx.label("Compare round takeoff seats on a 12 in main");
  },
});
