// SPDX-License-Identifier: Apache-2.0
/**
 * The coil load of a rooftop unit whose return is open to the ceiling plenum.
 *
 * The unit's type says where its cooling coil is: outdoor air and return mix
 * ahead of it. This example has no relief branch inside the unit. Return
 * air enters at room conditions, without any plenum heat pickup. What
 * the type cannot say is where the return air comes from on your project, so
 * the unit gives no coil load until you say it. Either duct the return to
 * grilles, or mark the port as open to the ceiling plenum, as here. A type
 * that always returns from the plenum can say so itself: `openAsDesigned`
 * with the end type `mechanical.plenum` on its return.
 *
 * Every number for the unit is synthetic. On Showcase the room is drawn clear
 * of the campus. Run it: `npm run example -- plenum-return-coil-load --showcase`.
 */
import { building, defineScript, equipment, mechanical, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true, calc: ["mech.thermal_design_day_loads"] },
  notes: { publicNote: "Drew an open office on one rooftop unit, marked its return as open to the ceiling plenum and read the unit's coil load. Check the coil's capacity at design conditions against the product data." },
  parameters: {
    supply_cfm: { type: "number", label: "Supply airflow, cfm", default: 2000 },
    outdoor_cfm: { type: "number", label: "Outdoor airflow, cfm", default: 400 },
  },
  run(ctx, { supply_cfm, outdoor_cfm }) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    // Beside a building that is already there, not on top of it.
    const clear = ctx.model.ofKind("space").length > 0;
    const at = (xFt: number, yFt: number) => ({ x: units.mm((clear ? 600_000 : 0) + xFt * 304.8), y: units.mm((clear ? 340_000 : 0) + yFt * 304.8) });
    const office = building.space(ctx, { level, number: "R101", name: "OPEN OFFICE", use: "office_space", ceilingHeight: units.ft(9), outline: [at(0, 0), at(60, 0), at(60, 40), at(0, 40)] });

    const port = (connectorId: string) => ({ kind: "connector" as const, connectorId });
    const coil = { kind: "section" as const, sectionId: "cooling_coil" };
    const rtu = parts.part("Rooftop unit", {
      type: "5 ton, plenum return (synthetic)",
      category: "mechanical_equipment",
      assembly: {
        sections: [{ id: "cooling_coil", name: "Cooling coil", role: "cooling_coil" }],
        sectionLinks: [
          { id: "outdoor", kind: "flow", from: port("outdoor_air"), to: coil },
          { id: "return", kind: "return", from: port("return"), to: coil },
          { id: "supply", kind: "flow", from: coil, to: port("supply") },
        ],
      },
    });
    const supply = rtu.param("supply_cfm", { label: "Supply airflow", kind: "number", unit: "cfm", min: 0, value: supply_cfm });
    const outdoor = rtu.param("outdoor_cfm", { label: "Outdoor airflow", kind: "number", unit: "cfm", min: 0, value: outdoor_cfm });
    rtu.box({ length: units.in(84), width: units.in(48), height: units.in(42) });
    rtu.connector("bottom", { id: "supply", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: units.in(20), height: units.in(14), offset: [units.in(-24), units.in(0)], flow: supply, flowDirection: "out" });
    rtu.connector("bottom", { id: "return", label: "Return", domain: "duct", systemKind: "return_air", shape: "rect", width: units.in(20), height: units.in(16), offset: [units.in(24), units.in(0)], flow: { formula: "supply_cfm - outdoor_cfm" }, flowDirection: "in" });
    rtu.connector("right", { id: "outdoor_air", label: "Outdoor air", domain: "duct", systemKind: "outside_air", shape: "rect", width: units.in(30), height: units.in(12), flow: outdoor, flowDirection: "in", intake: "hood" });
    ctx.edit({ type: "save_part_types", label: "Rooftop unit", types: [{ typeId: "example.rtu-plenum-return", definition: rtu.build() }] });
    const unit = equipment.place(ctx, { level, type: "example.rtu-plenum-return", at: at(30, 20), height: units.ft(14), mark: "RTU-R1" });
    ctx.edit({ type: "create_zone", zoneId: "zone-rooftop-unit-coil", name: "Open office", purpose: "thermal", spaceIds: [office], servedBy: unit.id });

    const read = (label: string) => {
      const loads = mechanical.designDayLoads(ctx, { spaceIds: [office] });
      const done = loads.units.find((u) => u.mark === "RTU-R1");
      const waiting = loads.incompleteUnits.find((u) => u.mark === "RTU-R1");
      ctx.report(label, done
        ? {
            returnAirCfm: done.returnAirCfm,
            reliefAirCfm: done.reliefAirCfm,
            recirculatedCfm: done.returnAirCfm - done.reliefAirCfm,
            openReturn: done.openReturn,
            roomsBtuh: Math.round(done.roomSensibleBtuh + done.roomLatentBtuh),
            outdoorAirBtuh: Math.round(done.outdoorAirSensibleBtuh + done.outdoorAirLatentBtuh),
            fanHeatBtuh: Math.round(done.fanHeatBtuh),
            coilLoadBtuh: Math.round(done.totalBtuh),
          }
        : { stillNeeded: waiting?.reason ?? loads.issues.map((i) => i.message).join(" ") });
    };
    read("As placed");
    parts.setConnectorDisposition(ctx, unit.id, "return", { status: "open_as_designed", reason: "Open to the ceiling plenum" });
    read("With the return open to the ceiling plenum");

    // Alternative to the RTU intake, with no outdoor air counted a second time.
    // Room air equal to the fresh dry-air mass leaves the building.
    const day = building.siteLocation(ctx).designConditions.find(d => d.id === "summer-0.4-enth");
    if (day) {
      for (const destination of ["room", "return"] as const) {
        const study = mechanical.outdoorAirDelivery(ctx, {
          spaceId: office, conditionId: day.id, destination,
          room: { dryBulbC: 24, relativeHumidity: 0.5 }, primaryDryAirKgPerS: 1, fanHeatW: 600,
          supply: { dryAirKgPerS: 0.2, leaving: { dryBulbC: 17, relativeHumidity: 0.65 } },
        });
        const row = study.netPeak;
        ctx.report("Fixed-flow alternative, dedicated outdoor air to " + destination, {
          primaryDryAirKgPerS: 1, outdoorDryAirKgPerS: row.exhaustKgPerS, fanHeatW: study.fanHeatW,
          hour: row.hour, roomW: row.spaceLoad.totalW, residualW: row.residual.totalW,
          warnings: row.warnings, inletC: row.inletDryBulbC, coilW: row.coil.totalW, upstreamW: row.upstream.totalW, netW: row.netW,
        });
      }
    }
  },
});
