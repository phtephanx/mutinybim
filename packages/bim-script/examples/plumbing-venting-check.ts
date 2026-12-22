// SPDX-License-Identifier: Apache-2.0
// A bathroom group on a horizontal wet vent, checked against the plumbing venting rules by name.
//
// The lavatory has its own dry vent; the water closet and the floor drain have none and are vented
// by the branch they drain into (IPC 912). The floor drain's 2 in. trap may be 8 ft from that branch
// (IPC Table 909.1): set `floorDrainArm` past 8 ft and `trap-arm-length` reports it.
//
// `checks.rules` lists the rule ids; `onlyRules` runs those rules and no others, so the check
// costs what the venting rules cost, on a model of any size.
//
// Run with `bim_run_script` or `npm run example -- plumbing-venting-check`.
import { building, checks, defineScript, equipment, plumbing, routes, units } from "@permitzip/bim-script";

const { ft } = units;
const inch = units.in;

export default defineScript({
  kind: "layout",
  // The venting rules read the fixtures, their types, the pipes and fittings, roof surfaces, the systems and the project's plumbing settings.
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "run_fitting", "mep_system", "load_point", "service_catalog", "architecture.roof"] },
  parameters: { floorDrainArm: { type: "quantity", kind: "length", unit: "ft", label: "Floor drain to the wet-vented branch", default: ft(6), min: ft(2), max: ft(20) } },
  run(ctx, { floorDrainArm }) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    // Well clear of the Showcase building, on its own systems.
    const X = 200000;
    const Y = 230000;
    const at = (xFt: number, yFt: number) => ({ x: units.mm(X + Math.round(units.in_(ft(xFt), "mm"))), y: units.mm(Y + Math.round(units.in_(ft(yFt), "mm"))) });
    const sanitary = { id: ctx.id("venting-check-san"), kind: "sanitary" as const, name: "Bath group sanitary" };
    const vent = { id: ctx.id("venting-check-vent"), kind: "vent" as const, name: "Bath group vent" };

    // The branch: 3 in., 1 ft under the floor, falling 1/4 in. per ft towards +x.
    const branch = routes.along(ctx, { id: "venting-check-branch", level, domain: "pipe", size: routes.pipe(inch(3), "pvc"), system: sanitary, height: ft(-1), slope: { rise: inch(0.25), per: ft(1) }, flow: "with_points", points: [at(0, 0), at(24, 0)] });

    const lav = equipment.place(ctx, { id: "venting-check-lav", level, type: "builtin:plumbing-lavatory@1", at: at(4, -3), mark: "VC-L1" });
    const wc = equipment.place(ctx, { id: "venting-check-wc", level, type: "builtin:plumbing-wc-flush-tank@1", at: at(9, -3), mark: "VC-WC1" });
    const drain = equipment.place(ctx, { id: "venting-check-fd", level, type: "builtin:plumbing-floor-drain@1", at: { x: at(14, 0).x, y: units.mm(Y - Math.round(units.in_(floorDrainArm, "mm"))) }, mark: "VC-FD1" });
    const drains = routes.connectInto(ctx, { id: "venting-check-drains", from: [{ elementId: lav.id, port: "w" }, { elementId: wc.id, port: "w" }, { elementId: drain.id, port: "w" }], into: branch.segment(1) });

    // The lavatory cleanout adds no tributary to its drain. The other fixtures still use the wet vent.
    plumbing.placeAccessory(ctx, { segment: `${drains}-1-s2`, at: inch(12), kind: "cleanout_wye", mark: "VC-CO1" });

    // The lavatory's dry vent: straight up from its vent connector (55 mm left of and 205 mm behind the fixture's centre) to 7 ft,
    // well over 6 in. above its rim (IPC 905.4), then across and up to an open end. No roof terminal is specified.
    const riser = (yMm: number, height: number) => ({ x: units.mm(units.in_(at(4, -3).x, "mm") - 55), y: units.mm(units.in_(at(4, -3).y, "mm") + yMm), height: ft(height) });
    routes.along(ctx, { id: "venting-check-lav-vent", level, domain: "pipe", size: routes.pipe(inch(1.5), "pvc"), system: vent, height: ft(7), from: routes.atConnector(lav.id, "v"), points: [riser(205, 7), riser(205 - 914, 7), riser(205 - 914, 12)] });

    // The venting rules by name, and what each one checks.
    const rules = checks.rules(ctx, { search: "IPC 9" }).filter((rule) => rule.pack === "systems" && rule.scope === "system");
    // scope "touched": what this script drew. scope "all" checks every fixture in the model with the same rules.
    const report = checks.clashReport(ctx, { onlyRules: rules.map((rule) => rule.id), scope: "touched", detail: "compact", maxFindings: 50 });
    const limits = plumbing.getCodeRules(ctx).venting;
    ctx.report("Venting check", {
      rules: rules.map((rule) => rule.id),
      findings: report.total,
      byRule: report.by_rule,
      messages: (report.findings ?? []).map((finding) => finding.message),
      trapToVentMaxFtByTrapIn: limits.trapToVentMaxFtByTrapIn,
      wetVentMaxUpstreamFixtures: limits.wetVentMaxUpstreamFixtures,
    });
    ctx.note({ publicNote: "Lay out a wet-vented bathroom group and check it against the plumbing venting rules by name." });
    ctx.label(report.total === 0 ? "Bathroom group on a wet vent: venting rules pass" : `Bathroom group on a wet vent: ${report.total} venting finding(s)`);
  },
});
