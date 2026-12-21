// SPDX-License-Identifier: Apache-2.0
/** Check the host end of a takeoff before and after a family change. */
import { building, checks, defineScript, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Synthetic rim fit check. Confirm the selected fitting and pressure loss separately." });
    const { ft, in: inch } = units;
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const at = (x: number, y: number) => ({ x: ft(x + 1300), y: ft(y + 800) });
    const run = { level, domain: "duct", height: ft(10), system: { id: "fit-air", kind: "exhaust_air", name: "Rim check" } } as const;
    const main = routes.along(ctx, { ...run, id: "fit-main", size: routes.round(inch(8)), points: [at(0, 0), at(20, 0)] });
    routes.branch(ctx, { ...run, id: "fit-side", trunk: main.segment(1), size: routes.round(inch(7)),
      fittings: { branch_round: { family: "duct.tap.conical" } }, points: [at(10, 0), at(10, 6)] });
    const inspect = () => checks.clashReport(ctx, { onlyRules: ["duct-tap-overhang"], scope: "touched", detail: "compact", maxFindings: 5 });
    // A 9 in rim on an 8 in main projects 1/2 in beyond each side.
    ctx.report("Conical", inspect());
    ctx.edit({ type: "swap_fitting", fittingId: "fit-side-f1", family: "duct.tap.straight" });
    ctx.report("Straight", inspect());
    ctx.label("Compare conical and straight tap rims on the same 8 in main");
  },
});
