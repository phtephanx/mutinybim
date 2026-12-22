// SPDX-License-Identifier: Apache-2.0
/**
 * Duct static pressure with the parts counted: a rooftop unit, a trunk, a
 * sound attenuator, a balancing damper and a ceiling diffuser.
 *
 * The duct pressure report counts duct friction and routed fittings on its
 * own. A part the air passes through (a damper, an attenuator, a filter, a
 * coil) and the terminal a path ends on (a diffuser, grille, register,
 * louver) add only what is entered for them. Until then the report says, in
 * one warning, which parts its total leaves out.
 *
 * Two ways to enter the value are shown here:
 *   - on the part type, with `PartBuilder.airPressureDrop` (the attenuator:
 *     0.12 in. w.g. at 1,000 CFM on every placement of the type);
 *   - on one placed part, with `mechanical.setPressureDrop` (the damper and
 *     the diffuser). A value on the placed part wins over its type's.
 * A loss coefficient on the connector's velocity pressure works in both
 * places too, for a part whose catalog gives C in place of a pressure drop.
 *
 * A drop rated at another airflow is scaled by the square of the flow ratio:
 * the attenuator carries 800 CFM, so it adds 0.12 x (800 / 1,000)² = 0.0768
 * in. w.g. The script reports the critical path before and after.
 *
 * The numbers here are made up. Use the manufacturer's published pressure
 * drop for the selected product, or the engineer's own value.
 *
 * Run it: `npm run example -- duct-pressure-part-losses`.
 */
import { building, defineScript, equipment, mechanical, parts, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

/** Design supply airflow at the diffuser. */
const SUPPLY_CFM = 800;

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Enter the pressure drop of an attenuator, a balancing damper and a diffuser, and read the fan's external static before and after." },
  reads: { levels: true, kinds: ["mep_system", "run_segment", "run_fitting", "part", "part_type", "load_point"], calc: ["mech.pressurization", "mech.duct_system_pressure"] },
  parameters: {},
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // 1. The unit and the diffuser the trunk ends on.
    const rtu = equipment.place(ctx, { level, type: "builtin:rtu-5-ton@3", at: at(0, 0), height: ft(12), mark: "RTU-1" });
    const diffuser = equipment.place(ctx, { level, type: "builtin:supply-diffuser-24@1", at: at(40, 0), height: ft(8), mark: "S-101", values: { airflow: SUPPLY_CFM } });

    // 2. The supply trunk, 18x12 at 10 ft 6 in., from the unit to the diffuser's neck.
    const sa = routes.along(ctx, {
      id: "sa-trunk",
      level,
      domain: "duct",
      size: routes.rect(inch(18), inch(12)),
      system: { id: "sa-1", kind: "supply_air", name: "Supply Air" },
      height: ft(10.5),
      from: rtu.connector("supply"),
      to: diffuser.connector("neck"),
      points: [],
    });
    // The route drops out of the unit, runs level, then drops into the diffuser: segment 2 is the level trunk.
    const trunk = sa.segment(2);

    // 3. A balancing damper 20 ft along the trunk, with nothing entered yet. Placing a part splits the run and
    //    the handle keeps the piece nearer the start, so the part further from the unit goes in first.
    const damper = mechanical.placeDamper(ctx, { segment: trunk, at: ft(20), kind: "volume", mark: "VD-1" });

    // 4. A sound attenuator 8 ft from the unit, whose type carries the manufacturer's pressure drop.
    const attenuator = parts.part("Sound attenuator", { type: "18x12, 36 in. long", category: "duct_accessory" });
    attenuator.box({ length: inch(36), width: inch(18), height: inch(12) });
    attenuator.connector("left", { id: "in", label: "Inlet", domain: "duct", systemKind: "supply_air", shape: "rect", width: inch(18), height: inch(12), flowDirection: "in" });
    attenuator.connector("right", { id: "out", label: "Outlet", domain: "duct", systemKind: "supply_air", shape: "rect", width: inch(18), height: inch(12), flowDirection: "out" });
    attenuator.airPressureDrop({ inWc: 0.12, atCfm: 1000 });
    const attenuatorType = "example.sound-attenuator-18x12";
    ctx.edit({ type: "save_part_types", label: "Sound attenuator, 18x12", types: [{ typeId: attenuatorType, definition: attenuator.build() }] });
    const sa1 = mechanical.placeAccessory(ctx, { segment: trunk, at: ft(8), typeId: attenuatorType, mark: "SA-1" });

    // 5. Before: the attenuator counts (its type has a drop); the damper and the diffuser do not.
    const before = mechanical.airBalance(ctx, { system: "sa-1" }).pressure;

    // 6. Enter the damper's and the diffuser's drop on the placed parts.
    mechanical.setPressureDrop(ctx, { parts: damper.id, drop: 0.05, atCfm: 1000 });
    mechanical.setPressureDrop(ctx, { parts: diffuser, drop: units.of("pressure", 0.08, "in_wc") });

    // 7. After: every part on the path is a step of the critical path.
    const after = mechanical.airBalance(ctx, { system: "sa-1" }).pressure;

    const partSteps = (p: typeof after) => (p?.criticalPath ?? []).filter((s) => s.kind === "part").map((s) => ({ part: s.label, addsInWc: s.lossInWc }));
    ctx.report("fanStaticPressure", {
      before: { requiredEspInWc: before?.requiredEspInWc, partsCounted: partSteps(before), partsLeftOut: before?.partsWithoutDrop.map((p) => p.label) },
      after: { requiredEspInWc: after?.requiredEspInWc, partsCounted: partSteps(after), partsLeftOut: after?.partsWithoutDrop.map((p) => p.label) },
      criticalPath: after?.criticalPath.map((s) => ({ step: s.label, kind: s.kind, addsInWc: s.lossInWc, runningInWc: s.cumulativeInWc })),
      placed: { attenuator: sa1.id, damper: damper.id, diffuser: diffuser.id },
    });
    ctx.label(`Supply Air: fan external static ${before?.requiredEspInWc ?? "?"} in. w.g. before the damper and diffuser carry their pressure drop, ${after?.requiredEspInWc ?? "?"} after`);
  },
});
