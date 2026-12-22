// SPDX-License-Identifier: Apache-2.0
/**
 * Control points on real equipment, tagged on the schematic and listed on the
 * sheet from the same records.
 *
 * Two rooftop units carry their own controllers. Each gets a starter set of
 * points from the sections its type has (economizer damper, CO2, humidity and
 * temperature sensors, smoke detector, two-speed fan, two heat stages). A
 * relay panel starts the shared exhaust fan while either supply fan is proven
 * on, and a toilet fan while a ceiling occupancy sensor sees someone: the
 * proofs, the sensor and both fans are wired to it by control links, whatever
 * trade they are.
 *
 * Demonstrates:
 * - `controls.link` from a panel, and from a unit's own controller to a space sensor;
 * - `controls.starterPoints` with `skip` and `set`, and `controls.addPoints` with an interlock;
 * - `controls.pointsList`, a live schedule, beside the HVAC system schematic;
 * - `controls.points`: what lands where, and anything left unwired.
 *
 * Every value here is made up for the example. Setpoints, terminals and the
 * sequence are the engineer's to give.
 *
 * Run it: `npm run example -- control-points`.
 */
import { building, controls, defineScript, documents, equipment, mechanical, parts, units, type ScriptContext } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

/** A packaged unit: its sections are what its points hang on. */
function rooftopUnit(ctx: ScriptContext): string {
  const unit = parts.part("Rooftop unit", {
    type: "Packaged, electric heat",
    category: "mechanical_equipment",
    assembly: {
      sections: [
        { id: "oa_damper", name: "Economizer damper", role: "damper", schematic: { label: "OAD" } },
        { id: "smoke", name: "Return smoke detector", role: "sensor", params: { sensor_kind: "smoke" }, schematic: { label: "S" } },
        { id: "co2", name: "Return CO2", role: "sensor", params: { sensor_kind: "co2" }, schematic: { label: "C" } },
        { id: "humidity", name: "Return humidity", role: "sensor", params: { sensor_kind: "humidity" }, schematic: { label: "H" } },
        { id: "return_temp", name: "Return air temperature", role: "sensor", params: { sensor_kind: "temperature" }, schematic: { label: "T" } },
        { id: "filter", name: "Filter", role: "filter" },
        { id: "cooling", name: "Cooling", role: "cooling_coil", params: { stages: 2 }, schematic: { label: "DX" } },
        { id: "supply_fan", name: "Supply fan", role: "fan", params: { speeds: 2 }, schematic: { label: "SF" } },
        { id: "heat", name: "Electric heat", role: "heating_coil", params: { stages: 2 }, schematic: { label: "EH" } },
        { id: "supply_temp", name: "Supply air temperature", role: "sensor", params: { sensor_kind: "temperature" }, schematic: { label: "T" } },
        { id: "controller", name: "Unit controller", role: "controls", schematic: { label: "DDC" } },
      ],
    },
  });
  unit.box({ length: inch(96), width: inch(60), height: inch(42) });
  unit.connector("bottom", { id: "return", label: "Return", domain: "duct", systemKind: "return_air", shape: "rect", width: inch(20), height: inch(16), offset: [inch(-24), inch(0)], flowDirection: "in" });
  unit.connector("bottom", { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: inch(20), height: inch(16), offset: [inch(24), inch(0)], flowDirection: "out" });
  ctx.edit({ type: "save_part_types", label: "Rooftop unit", types: [{ typeId: "example.controls.rtu", definition: unit.build() }] });
  return "example.controls.rtu";
}

/** A small box with one section: a fan, a sensor or a panel. */
function device(ctx: ScriptContext, typeId: string, family: string, section: { id: string; name: string; role: string; label: string; params?: Record<string, string | number> }, size: [number, number, number], duct = false): string {
  const { label, ...rest } = section;
  const part = parts.part(family, { type: "Standard", category: "mechanical_equipment", assembly: { sections: [{ ...rest, schematic: { label } }] } });
  part.box({ length: inch(size[0]), width: inch(size[1]), height: inch(size[2]) });
  if (duct) part.connector("bottom", { id: "inlet", label: "Exhaust", domain: "duct", systemKind: "exhaust_air", shape: "rect", width: inch(12), height: inch(12), flowDirection: "in" });
  ctx.edit({ type: "save_part_types", label: family, types: [{ typeId, definition: part.build() }] });
  return typeId;
}

export default defineScript({
  kind: "route",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    building.walls(ctx, { level, points: [at(0, 0), at(60, 0), at(60, 40), at(0, 40)], closed: true, thickness: inch(8), height: ft(12) });

    // The equipment and devices, each a placed element.
    const unitType = rooftopUnit(ctx);
    const fanType = device(ctx, "example.controls.fan", "Exhaust fan", { id: "fan", name: "Fan", role: "fan", label: "EF" }, [24, 24, 24], true);
    const panelType = device(ctx, "example.controls.relay", "Relay panel", { id: "relays", name: "Relay controller", role: "controls", label: "RLY" }, [16, 6, 20]);
    const sensorType = device(ctx, "example.controls.space-temp", "Space temperature sensor", { id: "element", name: "Space temperature", role: "sensor", label: "T", params: { sensor_kind: "temperature" } }, [3, 1, 5]);
    const unit1 = equipment.place(ctx, { level, type: unitType, at: at(15, 20), height: ft(13), mark: "RTU-1" });
    const unit2 = equipment.place(ctx, { level, type: unitType, at: at(40, 20), height: ft(13), mark: "RTU-2" });
    const sharedFan = equipment.place(ctx, { level, type: fanType, at: at(52, 32), height: ft(13), mark: "EF-1" });
    const toiletFan = equipment.place(ctx, { level, type: fanType, at: at(52, 8), height: ft(13), mark: "EF-2" });
    const panel = equipment.place(ctx, { level, type: panelType, at: at(57, 20), height: ft(4), mark: "RP-1" });
    const sensors = [unit1, unit2].map((unit, i) => ({ unit, sensor: equipment.place(ctx, { level, type: sensorType, at: at(i === 0 ? 10 : 35, 5), height: ft(4), mark: `TS-${i + 1}` }) }));
    const occupancy = equipment.place(ctx, { level, type: "builtin:occupancy-sensor-ceiling@1", at: at(55, 6), height: ft(9), mark: "OS-1" });

    // Control links: a sensor to each unit's own controller; the proofs, the occupancy sensor and both fans to the panel.
    for (const { unit, sensor } of sensors) controls.link(ctx, { controller: unit, devices: [sensor] });
    const panelLink = controls.link(ctx, { controller: panel, devices: [unit1, unit2, sharedFan, toiletFan, occupancy], description: "Exhaust fan interlocks" });

    // Each unit's points, from the sections it has. The proof goes to the unit and, on its own contact, to the panel.
    const proofs = sensors.map(({ unit, sensor }, i) => {
      controls.addPoints(ctx, {
        device: unit,
        points: controls.starterPoints(ctx, unit, {
          skip: ["unit.alarm"],
          set: {
            "co2.value": { terminal: "AI-1", signal: "4-20 mA", range: "0 to 2,000", alarm: true, alarmLimits: "Above 1,200", tag: "CO2" },
            "humidity.value": { terminal: "AI-2", signal: "4-20 mA", tag: "RH" },
            "return_temp.value": { terminal: "AI-3", signal: "10k thermistor", tag: "RAT" },
            "supply_temp.value": { terminal: "AI-4", signal: "10k thermistor", tag: "SAT", trendInterval: 300 },
            "smoke.alarm": { terminal: "BI-1", tag: "SMK", notes: "Stops the unit" },
            "supply_fan.proof": { terminal: "BI-2", trendChange: 0, fieldCheck: "Compare with airflow" },
            "oa_damper.command": { signal: "2-10 V", failPosition: "Fails closed", notes: "Economizer, with CO2 reset of the minimum position" },
            // Network values: a network object, never a terminal.
            "unit.occupied": { network: "BV:1" },
            "unit.cooling_setpoint": { setpoint: "75", network: "AV:1" },
            "unit.heating_setpoint": { setpoint: "70", network: "AV:2" },
          },
        }).map((point) => ({ ...point, graphic: true })),
      });
      controls.addPoints(ctx, { device: sensor, serves: unit, points: [{ name: "Space temperature", tag: "ZAT", type: "AI", terminal: "AI-5", signal: "10k thermistor", units: "°F", trendInterval: 300, furnished: "Field", sectionId: "element" }] });
      return controls.addPoints(ctx, {
        device: unit, link: panelLink,
        points: [{ key: "proof", sectionId: "supply_fan", name: "Supply fan proof to relay panel", tag: `SF${i + 1}-R`, type: "BI", terminal: `IN-${i + 1}`, signal: "Dry contact", range: "Off / running", furnished: "Field" }],
      }).byKey.proof!;
    });
    const occupied = controls.addPoints(ctx, { device: occupancy, serves: toiletFan, points: [{ key: "occupied", name: "Toilet room occupancy", tag: "OCC-T", type: "BI", terminal: "IN-3", signal: "Dry contact", range: "Vacant / occupied", furnished: "Field" }] }).byKey.occupied!;

    // Both fans start from the panel: one while either unit's fan is proven on, one while the room is occupied.
    controls.addPoints(ctx, { device: sharedFan, points: [{ sectionId: "fan", name: "Exhaust fan start/stop", tag: "EF1-C", type: "BO", terminal: "OUT-1", signal: "24 VAC relay", failPosition: "Normally open", graphic: true, range: "Off / on", furnished: "Field", interlock: { any: proofs } }] });
    controls.addPoints(ctx, { device: toiletFan, points: [{ sectionId: "fan", name: "Toilet fan start/stop", tag: "EF2-C", type: "BO", terminal: "OUT-2", signal: "24 VAC relay", failPosition: "Normally open", graphic: true, range: "Off / on", furnished: "Field", interlock: { any: [occupied] } }] });

    // The two outputs, both live from those points.
    const schematic = mechanical.createSchematicView(ctx, { kind: "hvac_system_schematic", name: "Controls schematic" });
    const list = controls.pointsList(ctx, { omit: ["WIRING", "GRAPHIC", "NOTES"] }); // so both fit one sheet
    const drawing = documents.printedSize(ctx, schematic.viewId);
    const table = documents.printedSize(ctx, list.viewIds[0]!);
    const sheet = documents.sheet(ctx, { number: "M-701", name: "CONTROLS SCHEMATIC AND POINTS LIST", discipline: "mechanical" });
    documents.place(ctx, sheet, schematic.viewId, { x: units.mm(25 + drawing.widthMm / 2), y: units.mm(25 + drawing.heightMm / 2) });
    documents.place(ctx, sheet, list.viewIds[0]!, { x: units.mm(35 + drawing.widthMm + table.widthMm / 2), y: units.mm(25 + table.heightMm / 2) });

    const { points, devicesWithoutPoints } = controls.points(ctx);
    const proof = documents.proofSheet(ctx, sheet, { kinds: ["viewport_overhang", "viewport_overlap"] });
    ctx.report("Control points", {
      points: points.length,
      tagged: points.filter((p) => p.onSchematic).length,
      byController: Object.fromEntries([...new Set(points.map((p) => p.controller))].sort().map((c) => [c, points.filter((p) => p.controller === c).length])),
      exhaustFan: points.find((p) => p.tag === "EF1-C")?.interlock,
      problems: points.flatMap((p) => p.problems.map((x) => x.message)),
      devicesWithoutPoints: devicesWithoutPoints.map((d) => d.mark),
    });
    ctx.report("Printed", { schematicMm: [drawing.widthMm, drawing.heightMm], listMm: [table.widthMm, table.heightMm], sheetFindings: proof.findings });
    ctx.label(`${points.length} control points on RTU-1, RTU-2, EF-1 and EF-2, tagged on the schematic and listed on M-701`);
  },
});
