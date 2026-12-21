// SPDX-License-Identifier: Apache-2.0
/**
 * Duct top/bottom face taps and SMACNA tee, turning-vane tee, bullhead tee,
 * and pants (twin-elbow) wye fittings.
 *
 * Demonstrates:
 * - Bottom-face takeoff (`face: "bottom"`) dropping cleanly off an overhead/rooftop
 *   rectangular main and turning horizontally at a lower elevation without side-jog loops;
 * - Top-face takeoff (`face: "top"`) with an explicit `offset` across the trunk face;
 * - SMACNA rectangular tee with turning vanes (`duct.tee.rect_vanes`), bullhead tee
 *   (`duct.tee.bullhead`), and curved-throat pants wye (`duct.wye.pants`);
 * - Branching cleanly off a rectangular vertical riser.
 *
 * Run it: `npm run example -- duct-top-bottom-taps-and-tees`.
 */
import { building, defineScript, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare duct takeoffs and single- and double-wall turning vanes on a synthetic supply trunk." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const sa = { id: "sa-smacna", kind: "supply_air", name: "Supply Air" } as const;

    // 1. Inspect available SMACNA duct branch fitting families.
    const ductBranches = routes
      .fittingTypes(ctx, { domain: "duct" })
      .filter((f) => f.fittingTypes.includes("tap") || f.fittingTypes.includes("tee") || f.fittingTypes.includes("wye"))
      .map((f) => f.id);
    ctx.report("ductBranchFamilies", ductBranches);

    // 2. Overhead 24"x12" supply trunk at 12'-0" with a vertical rectangular riser at the far end.
    const main = routes.along(ctx, {
      id: "sa-trunk",
      level,
      domain: "duct",
      size: routes.rect(inch(24), inch(12)),
      system: sa,
      height: ft(12),
      points: [at(0, 0), at(40, 0), { ...at(40, 0), height: ft(4) }],
    });

    // 3. Bottom-face drop off the 24"x12" main to 9'-0", turning South with a 90° elbow (zero side-jog loop!).
    const bottomDrop = routes.branch(ctx, {
      id: "sa-bottom-drop",
      trunk: main.segment(1),
      face: "bottom",
      level,
      domain: "duct",
      size: routes.rect(inch(12), inch(8)),
      system: sa,
      height: ft(9),
      fittings: { branch_rect: { family: "duct.tee.rect_vanes", params: { vanes: "double" } } },
      points: [at(8, 0), at(8, -10)],
    });

    // 4. SMACNA pants (twin-elbow) wye side branch off the trunk.
    const pantsBranch = routes.branch(ctx, {
      id: "sa-pants-branch",
      trunk: main.segment(1),
      level,
      domain: "duct",
      size: routes.rect(inch(14), inch(10)),
      system: sa,
      height: ft(12),
      fittings: { branch_rect: { family: "duct.wye.pants", params: { r_over_w: 1 } } },
      points: [at(18, 0), at(18, 12)],
    });

    // 5. SMACNA bullhead tee branch off the trunk.
    const bullheadBranch = routes.branch(ctx, {
      id: "sa-bullhead-branch",
      trunk: main.segment(1),
      level,
      domain: "duct",
      size: routes.rect(inch(12), inch(10)),
      system: sa,
      height: ft(12),
      fittings: { branch_rect: { family: "duct.tee.bullhead", params: { vanes: "single" } } },
      points: [at(28, 0), at(28, -10)],
    });

    // 6. Side branch leaving a rectangular vertical riser square to its flat face.
    const riserBranch = routes.branch(ctx, {
      id: "sa-riser-branch",
      trunk: main.segment(2),
      level,
      domain: "duct",
      size: routes.rect(inch(10), inch(8)),
      system: sa,
      height: ft(8),
      fittings: { branch_rect: { family: "duct.tee.rect_vanes" } },
      points: [at(40, 0), at(48, 0)],
    });

    ctx.report("routed", {
      main: main.prefix,
      bottomDrop: bottomDrop.prefix,
      pantsBranch: pantsBranch.prefix,
      bullheadBranch: bullheadBranch.prefix,
      riserBranch: riserBranch.prefix,
    });
  },
});
