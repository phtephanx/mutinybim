// SPDX-License-Identifier: Apache-2.0
/**
 * A rooftop unit's sequence of operation, written from what the unit has.
 *
 * The unit has electric heat, two compressor stages, hot gas reheat, an
 * economizer and barometric relief, so the starter writes a step for each of
 * those and none for gas heat or powered relief. Every number in the text is
 * read from the unit or from a control point: change a setpoint on the points
 * list and the sequence, the alarms and the test plan follow.
 *
 * Demonstrates:
 * - `sequence.starter` to see the steps and the setpoints they need;
 * - `sequence.addStarter` with this project's setpoints, leaving one out;
 * - `sequence.addStep` for a step of your own, reading a new timer;
 * - `sequence.review`: what is missing, the air balance by operating case, and
 *   whether the offline simulation covers this unit (it doesn't, and says why);
 * - the live sheets BA-102 and BA-103.
 *
 * Every value here is made up for the example. The words are a start for the
 * engineer to edit, and the result needs licensed review.
 *
 * Run it: `npm run example -- sequence-of-operation`.
 */
import { building, controls, defineScript, documents, equipment, parts, sequence, units, type ScriptContext } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;

function rooftopUnit(ctx: ScriptContext): string {
  const unit = parts.part("Rooftop unit", {
    type: "Electric heat, hot gas reheat",
    category: "mechanical_equipment",
    assembly: {
      sections: [
        { id: "oa_damper", name: "Outdoor air damper", role: "damper", params: { control: "modulating", economizer: true, economizer_high_limit_f: 65 }, schematic: { label: "OAD" } },
        { id: "ra_damper", name: "Return damper", role: "damper", params: { control: "modulating" }, schematic: { label: "RAD" } },
        { id: "relief", name: "Barometric relief", role: "relief" },
        { id: "co2", name: "Return CO2", role: "sensor", params: { sensor_kind: "co2" }, schematic: { label: "C" } },
        { id: "humidity", name: "Return humidity", role: "sensor", params: { sensor_kind: "humidity" }, schematic: { label: "H" } },
        { id: "filter", name: "Filter", role: "filter", params: { merv: 13 } },
        { id: "cooling_coil", name: "DX cooling coil", role: "cooling_coil", params: { medium: "dx", stages: 2 }, schematic: { label: "DX" } },
        { id: "reheat_coil", name: "Hot gas reheat", role: "reheat", params: { medium: "hot_gas" }, schematic: { label: "HG" } },
        { id: "supply_fan", name: "Supply fan", role: "fan", schematic: { label: "SF" } },
        { id: "heating_section", name: "Electric heat", role: "heating_coil", params: { medium: "electric", stages: 2 }, schematic: { label: "EH" } },
        { id: "supply_temp", name: "Supply air temperature", role: "sensor", params: { sensor_kind: "temperature" }, schematic: { label: "T" } },
        { id: "controller", name: "Unit controller", role: "controls", schematic: { label: "DDC" } },
      ],
    },
  });
  unit.param("supply_cfm", { label: "Supply airflow", value: 1600, unit: "cfm" });
  unit.param("outdoor_cfm", { label: "Outdoor airflow", value: 500, unit: "cfm" });
  unit.box({ length: inch(96), width: inch(60), height: inch(42) });
  unit.connector("bottom", { id: "return", label: "Return", domain: "duct", systemKind: "return_air", shape: "rect", width: inch(20), height: inch(16), offset: [inch(-24), inch(0)], flowDirection: "in" });
  unit.connector("bottom", { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: inch(20), height: inch(16), offset: [inch(24), inch(0)], flowDirection: "out" });
  ctx.edit({ type: "save_part_types", label: "Rooftop unit", types: [{ typeId: "example.sequence.rtu", definition: unit.build() }] });
  return "example.sequence.rtu";
}

function exhaustFan(ctx: ScriptContext): string {
  const fan = parts.part("Exhaust fan", { type: "Roof", category: "mechanical_equipment", assembly: { sections: [{ id: "fan", name: "Fan", role: "fan", schematic: { label: "EF" } }] } });
  fan.param("exhaust_cfm", { label: "Exhaust airflow", value: 300, unit: "cfm" });
  fan.box({ length: inch(24), width: inch(24), height: inch(24) });
  fan.connector("bottom", { id: "inlet", label: "Exhaust", domain: "duct", systemKind: "exhaust_air", shape: "rect", width: inch(12), height: inch(12), flowDirection: "in" });
  ctx.edit({ type: "save_part_types", label: "Exhaust fan", types: [{ typeId: "example.sequence.fan", definition: fan.build() }] });
  return "example.sequence.fan";
}

export default defineScript({
  kind: "route",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Roof", elevation: ft(0) });
    const unit = equipment.place(ctx, { level, type: rooftopUnit(ctx), at: { x: ft(10), y: ft(10) }, mark: "RTU-1" });
    const fan = equipment.place(ctx, { level, type: exhaustFan(ctx), at: { x: ft(24), y: ft(10) }, mark: "EF-1" });

    // The unit's own points first, then the field devices the steps read. `purpose` says what each one is for.
    const own = controls.addPoints(ctx, { device: unit, points: controls.starterPoints(ctx, unit, { set: { "co2.value": { alarm: true, alarmLimits: "1,300 ppm for 10 min" } } }) }).byKey;
    controls.addPoints(ctx, {
      device: unit,
      points: [
        { purpose: "space.temperature", name: "Space temperature", tag: "ZT", type: "AI", units: "°F", furnished: "Field" },
        { purpose: "outdoor.temperature", name: "Outdoor air temperature", tag: "OAT", type: "AI", units: "°F", furnished: "Factory" },
      ],
    });
    controls.addPoints(ctx, {
      device: fan, serves: unit,
      points: [
        { purpose: "exhaust.start", sectionId: "fan", name: "Exhaust fan start/stop", tag: "EF-C", type: "BO", interlock: { any: [own["supply_fan.proof"]!] } },
        { purpose: "exhaust.proof", sectionId: "fan", name: "Exhaust fan proof", tag: "EF-P", type: "BI", alarm: true },
      ],
    });
    controls.setPoint(ctx, own["unit.occupied"]!, { setpoint: "Mon to Fri, 7 am to 6 pm" });
    controls.setPoint(ctx, own["unit.heating_setpoint"]!, { setpoint: "70" });
    controls.setPoint(ctx, own["unit.cooling_setpoint"]!, { setpoint: "75" });

    // A step for each thing the unit has, and a point for each setpoint. The compressor stage 2 delay (cs2t) is left out on purpose.
    const plan = sequence.starter(ctx, unit);
    const added = sequence.addStarter(ctx, unit, {
      setpoints: {
        ovr: "30", uhsp: "60", ucsp: "82", lead: "30", chg: "60", proof: "10", sfon: "30", sfoff: "15", hdif: "1", hoff: "90", sathi: "110", satlo: "45", cdif: "1", cs2d: "2", con: "60", coff: "180",
        co2sp: "1,100", co2rel: "950", boost: "650", edly: "120", rhsp: "60", rhrel: "55", efdly: "30",
      },
    });
    const purge = controls.addPoints(ctx, { device: unit, points: [{ key: "purge", name: "Morning purge time", tag: "PRG-T", type: "AV", units: "min", setpoint: "15", group: "settings" }] }).byKey.purge!;
    sequence.addStep(ctx, { unit, title: "Morning purge", group: "Ventilation and humidity", order: 75, sections: ["oa_damper"], refs: { purge }, text: "Before occupancy, bring in {unit.outdoor_air} of outdoor air for {purge.setpoint}." });

    // The live sheets. They print the same records, so nothing on them is typed.
    for (const [number, name, kind] of [["BA-102", "SEQUENCE OF OPERATION", "mechanical.rtu_modes"], ["BA-103", "ALARMS AND COMMISSIONING", "mechanical.rtu_tests"]] as const) {
      const viewId = ctx.id("view");
      ctx.edit({ type: "create_view", viewId, name: `RTU-1 ${name}`, viewType: "detail", props: { discipline: "mechanical", diagram: { kind, hints: { roots: [unit.id] } } } });
      const sheet = documents.sheet(ctx, { number, name: `RTU-1 ${name}`, discipline: "mechanical" });
      documents.place(ctx, sheet, viewId, { x: units.mm(407), y: units.mm(305) });
    }

    const review = sequence.review(ctx, unit);
    ctx.report("Sequence", {
      steps: review.steps.map((s) => s.title),
      settingsAdded: Object.keys(added.settings).length,
      notWritten: ["gas_heat", "powered_relief"].filter((k) => !plan.steps.some((s) => s.key === k)),
      missing: review.steps.flatMap((s) => s.problems.map((p) => p.message)),
    });
    ctx.report("Air balance", (review.airBalance?.rows ?? []).map((r) => [r.case, r.supply, r.outdoor, r.exhaust, r.relief, r.short]));
    ctx.report("Tests", { pending: review.tests.filter((t) => t.status === "pending").length, simulated: review.simulation.covered, why: review.simulation.reasons.slice(0, 3) });
    ctx.label(`RTU-1's sequence of operation: ${review.steps.length} live steps on BA-102 and BA-103`);
  },
});
