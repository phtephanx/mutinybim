// SPDX-License-Identifier: Apache-2.0
/**
 * Two dwelling-unit bath exhaust branches leaving a shaft riser north and
 * south at the same ceiling height (#1247).
 *
 * The branch spacing (Model settings › min tap spacing, 1'-11 5/8" by
 * default) applies between takeoffs on the same face of a duct. Takeoffs on
 * opposite faces never touch, so they may share a station; takeoffs on
 * neighbouring faces may too, as long as their bodies clear the corner.
 *
 * Demonstrates:
 * - an 8"x8" exhaust riser in a shaft, with unit 1 (north, 6"x4") and unit 2
 *   (south, 4"x4") branches at 8'-6" — accepted, no warning;
 * - a third branch off the riser's east face at the same height (clears the corner);
 * - opposed side takeoffs on a level exhaust main: accepted, with the
 *   Mechanical `duct-opposed-takeoffs` warning (SMACNA discourages opposed
 *   takeoffs on a main), which clears once they are staggered.
 *
 * Run it: `npm run example -- duct-riser-opposed-branches`.
 */
import { building, checks, defineScript, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare opposed exhaust takeoffs on a riser and a level main, including the round corridor bellmouth." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const ea = { id: "ea-shaft", kind: "exhaust_air", name: "Unit Exhaust" } as const;
    const branchHeight = ft(8.5);

    // 1. An 8"x8" exhaust riser in the shaft at (20 ft, 20 ft), floor to 12 ft.
    const riser = routes.along(ctx, {
      id: "ea-riser",
      level,
      domain: "duct",
      size: routes.rect(inch(8), inch(8)),
      system: ea,
      height: ft(0),
      points: [at(20, 20), { ...at(20, 20), height: ft(12) }],
    });

    // 2. Unit 1 bath exhaust leaves north, unit 2 leaves south: same riser, same height.
    const unit1 = routes.branch(ctx, {
      id: "ea-unit-1",
      trunk: riser.segment(1),
      level,
      domain: "duct",
      size: routes.rect(inch(6), inch(4)),
      system: ea,
      height: branchHeight,
      points: [at(20, 20), at(20, 26)],
    });
    const unit2 = routes.branch(ctx, {
      id: "ea-unit-2",
      trunk: riser.segment(1),
      level,
      domain: "duct",
      size: routes.rect(inch(4), inch(4)),
      system: ea,
      height: branchHeight,
      points: [at(20, 20), at(20, 14)],
    });

    // 3. A corridor branch off the east face at the same height: 8" bellmouth entry to a 4" round neck.
    const corridor = routes.branch(ctx, {
      id: "ea-corridor",
      trunk: riser.segment(1),
      level,
      domain: "duct",
      size: routes.round(inch(4)),
      fittings: { branch_round: { family: "duct.tap.bellmouth" } },
      system: ea,
      height: branchHeight,
      points: [at(20, 20), at(26, 20)],
    });

    // 4. A level 12"x8" exhaust main with two side takeoffs straight across from each other at 10 ft.
    const main = routes.along(ctx, {
      id: "ea-main",
      level,
      domain: "duct",
      size: routes.rect(inch(12), inch(8)),
      system: ea,
      height: ft(10),
      points: [at(30, 20), at(60, 20)],
    });
    for (const [id, y] of [["ea-main-north", 26], ["ea-main-south", 14]] as const) {
      routes.branch(ctx, { id, trunk: main.segment(1), level, domain: "duct", size: routes.rect(inch(6), inch(6)), system: ea, height: ft(10), points: [at(40, 20), at(40, y)] });
    }

    // The opposed-takeoff advice, by name: the main's pair is flagged, the riser's pairs are not.
    const report = checks.clashReport(ctx, { onlyRules: ["duct-opposed-takeoffs"], scope: "touched", detail: "compact", maxFindings: 10 });
    ctx.report("routed", {
      riser: riser.prefix,
      unit1: unit1.prefix,
      unit2: unit2.prefix,
      corridor: corridor.prefix,
      main: main.prefix,
      opposedTakeoffWarnings: report.total,
      messages: (report.findings ?? []).map((f) => f.message),
    });
    ctx.label(`Shaft riser: unit 1 north and unit 2 south at 8'-6"; ${report.total} opposed-takeoff warning(s) on the level main`);
  },
});
