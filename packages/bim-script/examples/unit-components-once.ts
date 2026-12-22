// SPDX-License-Identifier: Apache-2.0
/**
 * One air handler, listed once: its flow sheet, sequence, points, coil load and
 * EnergyPlus parts all come from the same components.
 *
 * `parts.unitAirPath` lists what the submitted unit has, in the order the air
 * meets it. This one has linked economizer dampers, barometric relief, two
 * compressor stages, hot gas reheat and electric heat. Two things are said per
 * project: the return is open to the ceiling plenum
 * (`parts.setConnectorDisposition`), and how much air the relief lets out at
 * minimum outdoor air. Relief leaves before the air mixes, so the return port
 * carries supply less outdoor air plus relief.
 *
 * `automation.drawings` then adds the drawing set, and `automation.review`
 * lists what a designer still has to connect or confirm.
 *
 * Every number is synthetic. On Showcase the room is drawn clear of the campus.
 * Run it: `npm run example -- unit-components-once --showcase`.
 */
import { automation, building, defineScript, documents, equipment, mechanical, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true, calc: ["mech.thermal_design_day_loads"] },
  notes: { publicNote: "Drew an open office on one air handler, read its coil load and added its Building Automation sheets. Check the review items and the coil's capacity at design conditions before release." },
  parameters: {
    supply_cfm: { type: "number", label: "Supply airflow, cfm", default: 2000, min: 1 },
    outdoor_cfm: { type: "number", label: "Minimum outdoor airflow, cfm", default: 400, min: 0 },
    relief_cfm: { type: "number", label: "Relief airflow at minimum outdoor air, cfm", default: 100, min: 0 },
    start: { type: "number", label: "First BA sheet number", default: 301, integer: true, min: 1 },
  },
  run(ctx, { supply_cfm, outdoor_cfm, relief_cfm, start }) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    // Beside a building that is already there, not on top of it.
    const clear = ctx.model.ofKind("space").length > 0;
    const at = (xFt: number, yFt: number) => ({ x: units.mm((clear ? 600_000 : 0) + xFt * 304.8), y: units.mm((clear ? 340_000 : 0) + yFt * 304.8) });
    const office = building.space(ctx, { level, number: "A101", name: "OPEN OFFICE", use: "office_space", ceilingHeight: units.ft(9), outline: [at(0, 0), at(60, 0), at(60, 40), at(0, 40)] });

    // 1. The components, once. The connector ids tie the air path to the ports below.
    const ahu = parts.part("Packaged air handler", {
      type: "5 ton, electric heat, hot gas reheat (synthetic)",
      category: "mechanical_equipment",
      assembly: parts.unitAirPath({
        fan: "draw_through", economizer: true, damperActuators: "linked", relief: "barometric", filterMerv: 13,
        coolingStages: 2, reheat: "hot_gas", heat: "electric", smokeDetectors: ["return"],
        connectors: { supply: "supply", return: "return", outdoor: "outdoor_air", relief: "relief" },
      }),
    });
    const cfm = (id: string, label: string, value: number) => ahu.param(id, { label, kind: "number", unit: "cfm", min: 0, value });
    const supply = cfm("supply_cfm", "Supply airflow", supply_cfm);
    const outdoor = cfm("outdoor_cfm", "Minimum outdoor airflow", outdoor_cfm);
    const relief = cfm("relief_cfm", "Relief airflow at minimum outdoor air", relief_cfm);
    ahu.box({ length: units.in(84), width: units.in(48), height: units.in(42) });
    ahu.connector("bottom", { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.in(20), height: units.in(14), offset: [units.in(-24), units.in(0)], flow: supply, flowDirection: "out" });
    ahu.connector("bottom", { id: "return", label: "Return", domain: "duct", systemKind: "return_air", shape: "rect", width: units.in(20), height: units.in(16), offset: [units.in(24), units.in(0)], flow: { formula: "supply_cfm - outdoor_cfm + relief_cfm" }, flowDirection: "in" });
    ahu.connector("right", { id: "outdoor_air", label: "Outdoor air", domain: "duct", systemKind: "outside_air", shape: "rect", width: units.in(30), height: units.in(12), flow: outdoor, flowDirection: "in", intake: "hood" });
    ahu.connector("left", { id: "relief", label: "Barometric relief", domain: "duct", systemKind: "exhaust_air", shape: "rect", width: units.in(24), height: units.in(10), flow: relief, flowDirection: "out", openAsDesigned: true, endType: "mechanical.atmosphere" });
    ctx.edit({ type: "save_part_types", label: "Packaged air handler", types: [{ typeId: "example.ahu-components-once", definition: ahu.build() }] });

    // 2. The placed unit, the room it serves and where its return air comes from.
    const unit = equipment.place(ctx, { level, type: "example.ahu-components-once", at: at(30, 20), height: units.ft(14), mark: "AHU-1" });
    ctx.edit({ type: "create_zone", zoneId: "zone-components-once", name: "Open office", purpose: "thermal", spaceIds: [office], servedBy: unit.id });
    parts.setConnectorDisposition(ctx, unit.id, "return", { status: "open_as_designed", reason: "Open to the ceiling plenum" });

    // 3. The coil load. The path to the coil is read from the components.
    const loads = mechanical.designDayLoads(ctx, { spaceIds: [office] });
    const load = loads.units.find((u) => u.unitId === unit.id);
    const waiting = loads.incompleteUnits.find((u) => u.unitId === unit.id);
    ctx.report("Coil load", load
      ? {
          supplyCfm: load.supplyCfm,
          outdoorAirCfm: load.outdoorAirCfm,
          returnAirCfm: load.returnAirCfm,
          reliefAirCfm: load.reliefAirCfm,
          recirculatedCfm: load.returnAirCfm - load.reliefAirCfm,
          coilLoadBtuh: Math.round(load.totalBtuh),
        }
      : { stillNeeded: waiting?.reason ?? loads.issues.map((i) => i.message).join(" ") });

    // 4. The drawing set: flow, sequence, testing, points and energy, all live from the placed unit.
    const set = automation.drawings(ctx, { equipmentId: unit.id, start });
    ctx.report("Drawing set", set.sheets.map(({ number, name, viewId }) => {
      const { widthMm, heightMm } = documents.printedSize(ctx, viewId);
      return { number, name, widthMm, heightMm };
    }));
    ctx.report("Still to connect or confirm", automation.review(ctx, { equipmentId: unit.id }).issues);
  },
});
