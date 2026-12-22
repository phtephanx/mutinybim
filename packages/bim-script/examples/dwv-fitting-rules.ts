// SPDX-License-Identifier: Apache-2.0
// Sanitary details that need real fitting rules: a 45° wye branch, a short
// stub, a trunk resized while its branch fitting slides clear of the elbow,
// and back-to-back lavatories sharing one riser through a double sanitary tee.
import { building, checks, defineScript, equipment, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "run_fitting", "mep_system", "load_point", "service_catalog"] },
  parameters: {
    slide_hosted: { type: "boolean", label: "Slide the branch fitting when the trunk is resized", default: true },
    long_turn: { type: "boolean", label: "Back-to-back lavatories share a long-turn double fixture fitting (else a double sanitary tee)", default: false },
  },
  run(ctx, { slide_hosted, long_turn }) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    // Outside the building in the Showcase demo, on a separate synthetic system.
    const X = 210_000;
    const Y = 210_000;
    const pt = (x: number, y: number) => ({ x: units.mm(X + x), y: units.mm(Y + y) });
    const pvc = (inches: number) => routes.pipe(units.in(inches), "pvc");
    const system = { id: ctx.id("dwv-rules-sanitary"), kind: "sanitary" as const, name: "Fitting rules exercise" };
    const base = { level, domain: "pipe" as const, system };

    // A 3" drain falling east at 1/4" per ft, turning north at an elbow.
    const trunk = routes.along(ctx, { ...base, id: "demo-dwv-trunk", size: pvc(3), height: units.mm(1000), slope: { rise: units.in(0.25), per: units.ft(1) },
      points: [pt(0, 0), pt(3000, 0), pt(3000, 3000)] });

    // 1. A 45° wye: the branch pipe heads back upstream at 45°, so the wye enters the trunk pointing downstream.
    routes.branch(ctx, { ...base, id: "demo-dwv-wye", trunk: trunk.segment(1), angleDeg: 45, size: pvc(2), points: [pt(1200, 0), pt(200, -1000)] });

    // 2. A short stub that turns down 3 1/2" from its start: 1-1/2" pipe may be
    //    shorter than the model's shortest straight piece, down to what its elbow leaves.
    const stub = routes.along(ctx, { ...base, id: "demo-dwv-short-stub", size: pvc(1.5), height: units.mm(600),
      points: [pt(0, -2500), pt(90, -2500), { ...pt(90, -2500), height: units.mm(100) }] });

    // Turn directly at the bottom of the drop. The 960 mm outlet starts at 100 mm and falls 20 mm.
    routes.along(ctx, { ...base, id: "demo-dwv-foot", size: pvc(1.5), from: routes.atRunEnd(stub.segment(2), "end"),
      turnAtStart: true, slope: { rise: units.in(0.25), per: units.ft(1) }, flow: "with_points", points: [pt(1050, -2500)] });

    // 3. A square branch 450 mm short of the trunk's elbow. At 6" the elbow and the branch fitting are both
    //    longer and would overlap: slideHosted moves the fitting the least it needs, and its branch follows.
    //    Without it the edit is refused, naming the fitting, the direction and the distance.
    routes.branch(ctx, { ...base, id: "demo-dwv-branch", trunk: trunk.segment(1), size: pvc(2), points: [pt(2550, 0), pt(2550, 1500), pt(1000, 1500)] });
    routes.resize(ctx, { id: "demo-dwv-resize", segments: [trunk.segment(1), trunk.segment(2)], size: pvc(6), slideHosted: slide_hosted });

    // 4. Back-to-back lavatories (#1176). Their drains reach a 2" riser in the wall from opposite sides at the
    //    same height: the first routes.branch places a sanitary tee, and the second, opposite it at the same
    //    point, makes that tee one double sanitary tee (or the double named in `fittings`: long_turn asks for the double fixture fitting). A branch on the
    //    same side, or a little higher, is still refused as an overlap, saying how far apart the two are.
    //    Two laterals from opposite sides at one point of a level drain make a double wye the same way.
    const R = { x: 6000, y: -1500 };
    const vent = { id: ctx.id("dwv-rules-vent"), kind: "vent" as const, name: "Fitting rules vent" };
    const riser = routes.along(ctx, { ...base, id: "demo-dwv-riser", size: pvc(2), height: units.ft(-4), points: [{ ...pt(R.x, R.y), height: units.ft(-4) }, { ...pt(R.x, R.y), height: units.ft(3) }] });
    // Continue the vent from the actual open end so both systems share a joint.
    routes.along(ctx, { level, domain: "pipe", system: vent, id: "demo-dwv-vtr", size: pvc(2), height: units.ft(12),
      from: routes.atRunEnd(riser.segment(1), "end"), points: [{ ...pt(R.x, R.y), height: units.ft(12) }] });
    // The starter lavatory's waste is 20 mm behind its centre: each is set 20 mm off the line to put both wastes on it.
    const lav = (id: string, dx: number, behind: number, rotationDeg: number, mark: string) =>
      equipment.place(ctx, { id, level, type: "builtin:plumbing-lavatory@1", at: pt(R.x + dx, R.y + behind), rotationDeg, mark });
    const east = lav("demo-dwv-lav-e", 610, -20, 0, "DR-L1");
    const west = lav("demo-dwv-lav-w", -610, 20, 180, "DR-L2");
    const arm = { ...base, size: pvc(1.25), height: units.ft(-1), trunk: riser.segment(1), points: [pt(R.x, R.y)] };
    routes.branch(ctx, { ...arm, id: "demo-dwv-arm-e", to: routes.atConnector(east.id, "w") });
    routes.branch(ctx, { ...arm, id: "demo-dwv-arm-w", to: routes.atConnector(west.id, "w"), fittings: { drain_branch_hv: { family: long_turn ? "dwv.double_fixture_fitting" : "dwv.double_sanitary_tee" } } });
    // One fitting on the riser, with an opening (branch, branch_2) on each side; the venting rules see both lavatories on it.
    const double = routes.hostedOn(ctx, riser.segment(1)).find((f) => f.double) ?? null;
    const venting = checks.clashReport(ctx, { onlyRules: ["trap-arm-length", "common-vent"], scope: "touched", detail: "compact", maxFindings: 20 });
    ctx.report("Back-to-back lavatories", { fitting: double, venting_findings: venting.total, messages: (venting.findings ?? []).map((f) => f.message) });

    ctx.note({ publicNote: "Demonstrate a 45 degree wye, a short pipe stub, a trunk resize that slides its branch fitting, and back-to-back lavatories on a double sanitary tee, on a synthetic sanitary system." });
    ctx.label("Sanitary fitting rules: wye, short stub, resize with slide, double sanitary tee");
  },
});
