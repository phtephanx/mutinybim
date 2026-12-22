// SPDX-License-Identifier: Apache-2.0
/**
 * Check a packaged rooftop unit against its real published performance.
 *
 * A two-stage 5 ton unit with a reheat coil serves two classrooms. Its part
 * type carries the expanded capacity tables a submittal prints: gross total
 * and sensible Btu/h by airflow, entering wet bulb, entering dry bulb and
 * outdoor temperature, for each stage, in normal cooling, subcooling and hot
 * gas reheat (`PartBuilder.coolingCapacityTables`).
 *
 * 1. `mechanical.designDayLoads` gives the room loads; the outdoor-air part is
 *    taken off, because the selection solves it from the mixed air.
 * 2. `mechanical.selectUnit` works through outdoor, return, mixed, coil and
 *    supply air, reads the table at those conditions, and passes or fails the
 *    unit. When normal cooling leaves the room too humid it solves how long
 *    subcooling and hot gas reheat run, and what is left over: the humidity
 *    the room settles at, or the drift in its temperature.
 * 3. `thermal.compileEpJson` runs the same tables as an EnergyPlus DX coil. The
 *    fit's error against every published point is in the summary, with what
 *    EnergyPlus's reheat coil leaves out.
 * 4. `mechanical.createSchematicView` draws the unit's air path from its part
 *    (`parts.unitAirPath`), with numbered air states and airflows solved from
 *    the load `selectUnit` kept on the unit (`saveToUnit`).
 *
 * The humidity targets are parameters: change them and run again.
 *
 * Every number for the unit is synthetic. Use the submitted unit's own tables,
 * at its own altitude and airflow. Needs licensed review.
 *
 * Run it: `npm run example -- rtu-real-performance`.
 */
import { building, defineScript, documents, equipment, mechanical, parts, routes, thermal, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const degF = (v: number) => units.of("temperature", v, "degF");
// An isolated area, away from the building and other Showcase demos.
const at = (x: number, y: number) => ({ x: ft(2600 + x), y: ft(1400 + y) });

const ENTERING_DRY_BULB = [75, 80, 85];
const OUTDOOR = [85, 95, 105];
/** Synthetic gross capacity, MBH: airflow, entering wet bulb, total by outdoor temperature, sensible by entering dry bulb then outdoor temperature. */
type Row = readonly [cfm: number, wetBulb: number, total: readonly number[], sensible: readonly (readonly number[])[]];
const STAGES: readonly { readonly airflowCfm: number; readonly table: readonly Row[] }[] = [
  {
    airflowCfm: 1400,
    table: [
      [1200, 62, [34.3, 32.1, 30.0], [[29.2, 28.3, 27.4], [34.3, 32.1, 30.0], [34.3, 32.1, 30.0]]],
      [1200, 67, [37.6, 35.5, 33.3], [[22.9, 22.1, 21.3], [29.1, 28.3, 27.4], [35.3, 34.5, 33.3]]],
      [1200, 72, [41.3, 39.2, 37.0], [[16.5, 15.8, 15.1], [22.7, 22.0, 21.3], [28.9, 28.2, 27.5]]],
      [1400, 62, [35.3, 33.1, 30.9], [[31.7, 30.8, 29.9], [35.3, 33.1, 30.9], [35.3, 33.1, 30.9]]],
      [1400, 67, [38.7, 36.5, 34.3], [[24.5, 23.7, 22.9], [31.6, 30.7, 29.9], [38.6, 36.5, 34.3]]],
      [1400, 72, [42.5, 40.3, 38.1], [[17.3, 16.5, 15.8], [24.4, 23.6, 22.9], [31.4, 30.7, 30.0]]],
      [1600, 62, [36.3, 34.0, 31.8], [[34.0, 33.1, 31.8], [36.3, 34.0, 31.8], [36.3, 34.0, 31.8]]],
      [1600, 67, [39.8, 37.5, 35.3], [[26.0, 25.2, 24.4], [33.9, 33.1, 32.3], [39.8, 37.5, 35.3]]],
      [1600, 72, [43.8, 41.5, 39.2], [[18.0, 17.3, 16.5], [25.9, 25.2, 24.4], [33.8, 33.0, 32.3]]],
    ],
  },
  {
    airflowCfm: 2000,
    table: [
      [1750, 62, [57.5, 53.9, 50.3], [[45.4, 43.8, 42.3], [54.2, 52.6, 50.3], [57.5, 53.9, 50.3]]],
      [1750, 67, [63.1, 59.5, 55.9], [[36.4, 35.0, 33.6], [45.2, 43.8, 42.4], [54.1, 52.7, 51.3]]],
      [1750, 72, [69.3, 65.7, 62.1], [[27.2, 25.9, 24.7], [36.1, 34.8, 33.6], [45.0, 43.7, 42.5]]],
      [2000, 62, [58.9, 55.3, 51.6], [[48.3, 46.8, 45.2], [58.1, 55.3, 51.6], [58.9, 55.3, 51.6]]],
      [2000, 67, [64.7, 61.0, 57.3], [[38.3, 36.9, 35.5], [48.2, 46.7, 45.3], [58.0, 56.6, 55.2]]],
      [2000, 72, [71.1, 67.4, 63.7], [[28.2, 26.9, 25.6], [38.1, 36.8, 35.5], [48.0, 46.7, 45.4]]],
      [2250, 62, [60.4, 56.6, 52.9], [[51.1, 49.5, 48.0], [60.4, 56.6, 52.9], [60.4, 56.6, 52.9]]],
      [2250, 67, [66.3, 62.5, 58.8], [[40.2, 38.7, 37.3], [51.0, 49.5, 48.1], [61.7, 60.3, 58.8]]],
      [2250, 72, [72.9, 69.1, 65.3], [[29.1, 27.8, 26.5], [39.9, 38.6, 37.3], [50.7, 49.4, 48.2]]],
    ],
  },
];

/**
 * One published table as rows. A real submittal prints the reheat modes as
 * tables of their own: type those in. Here they are made from the cooling
 * table: the evaporator does 4% more, and the reheat coil puts back a share of it.
 */
const rowsOf = (table: readonly Row[], reheatShare = 0) =>
  table.flatMap(([airflowCfm, ewbF, total, sensible]) =>
    ENTERING_DRY_BULB.flatMap((edbF, d) =>
      OUTDOOR.map((odbF, o) => {
        const reheat = reheatShare * total[o]!;
        const evaporator = reheatShare > 0 ? 1.04 * total[o]! : total[o]!;
        return { airflowCfm, ewbF, edbF, odbF, totalBtuh: Math.round((evaporator - reheat) * 1000), sensibleBtuh: Math.round((sensible[d]![o]! - reheat) * 1000) };
      }),
    ),
  );

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Check a two-stage rooftop unit with hot gas reheat against its published capacity tables, then compile the same tables to EnergyPlus." },
  reads: { all: true, calc: ["mech.thermal_design_day_loads", "mech.unit_selection"] },
  parameters: {
    design_rh: { type: "number", label: "Room design humidity, %", default: 50 },
    accepted_rh: { type: "number", label: "Highest accepted room humidity, %", default: 60 },
    reheat_setpoint: { type: "number", label: "Humidity that calls for reheat, %", default: 55 },
  },
  run(ctx, { design_rh, accepted_rh, reheat_setpoint }) {
    // A model with no weather yet gets a synthetic site; one with its own keeps it.
    if (thermal.compileEpJson(ctx).summary.defaultDesignDays) {
      building.setSiteLocation(ctx, {
        location: { latitudeDeg: 37.5, longitudeDeg: -77.3, elevation: ft(160), timeZoneOffsetHours: -5, label: "Synthetic site" },
        climate: { climateZone: "4A" },
        designConditions: [
          { id: "summer", label: "Summer", season: "summer", basis: "cooling_dry_bulb", dryBulb: degF(95), wetBulb: degF(76), dailyRange: units.of("temperature_delta", 20, "delta_degF"), month: 7, day: 21 },
          { id: "winter", label: "Winter", season: "winter", basis: "heating_dry_bulb", dryBulb: degF(18), month: 1, day: 21 },
        ],
      });
    }
    const level = building.level(ctx, { name: "Classroom level", elevation: ft(0) });

    // 1. Two 28 x 24 ft classrooms under one flat roof.
    const outline = [at(0, 0), at(56, 0), at(56, 24), at(0, 24)];
    building.walls(ctx, { level, points: outline, closed: true, thickness: inch(8), height: ft(12) });
    building.wall(ctx, { level, from: at(28, 0), to: at(28, 24), thickness: inch(5), height: ft(12) });
    const rooms = [at(14, 12), at(42, 12)].map((inside, i) => building.spaceInWalls(ctx, { level, inside, number: `10${i + 1}`, name: "Classroom", use: "classroom_9_plus" }));
    building.roof(ctx, { level, points: outline, form: "flat", baseOffset: ft(12) });

    // 2. The unit, with its published tables on the type.
    const rtu = parts.part("Packaged rooftop unit", {
      type: "5 ton two-stage with reheat (synthetic)",
      category: "mechanical_equipment",
      assembly: parts.unitAirPath({ fan: "blow_through", economizer: true, damperActuators: "separate", relief: "barometric", filterMerv: 13, reheat: "hot_gas", heat: "electric", smokeDetectors: ["supply", "return"] }),
    });
    rtu.box({ length: inch(84), width: inch(48), height: inch(42) });
    rtu.connector("bottom", { id: "sa", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: inch(20), height: inch(14), offset: [inch(-24), inch(0)], flowDirection: "out" });
    rtu.connector("bottom", { id: "ra", label: "Return", domain: "duct", systemKind: "return_air", shape: "rect", width: inch(20), height: inch(16), offset: [inch(24), inch(0)], flowDirection: "in" });
    rtu.hvacRatings({ heating: "electric_resistance", coolingBtuh: 59000, heatingBtuh: 51200, airflowCfm: 2000, outdoorAirCfm: 250, seer2: 14.3, eer2: 11 });
    rtu.coolingCapacityTables({
      basis: "gross",
      source: "Synthetic table SYN-RTU-5, not a manufacturer's data",
      stages: STAGES.map((st) => ({ airflowCfm: st.airflowCfm, rows: rowsOf(st.table), subcooling: { rows: rowsOf(st.table, 0.25) }, hotGasReheat: { rows: rowsOf(st.table, 0.62) } })),
    });
    ctx.edit({ type: "save_part_types", label: "RTU with published capacity", types: [{ typeId: "example.rtu-two-stage-reheat", definition: rtu.build() }] });
    const unit = equipment.place(ctx, { level, type: "example.rtu-two-stage-reheat", at: at(5, 9), height: ft(13), mark: "RTU-C1", values: { dehumidification_setpoint_rh_pct: reheat_setpoint } });
    const diffusers = [8, 20, 36, 48].map((x, i) => equipment.place(ctx, { level, type: "builtin:supply-diffuser-10@1", at: at(x, 6), height: ft(9), mark: `SD-${i + 1}`, values: { airflow: 500 } }));
    const main = routes.along(ctx, { id: "rtu1-sa", level, domain: "duct", size: routes.rect(inch(20), inch(14)), system: { id: "rtu1-supply", kind: "supply_air", name: "RTU-C1 supply" }, height: ft(10.5), from: unit.connector("sa"), points: [at(3, 9), at(52, 9)] });
    mechanical.connectDiffusers(ctx, { from: diffusers, into: main.segment(2) });

    // 3. The room loads, without their outdoor air. Named, because a model that has zones loads only its zoned rooms.
    const loads = mechanical.designDayLoads(ctx, { spaceIds: rooms.map(String) });
    const own = loads.spaces;
    if (own.length !== rooms.length) throw new Error(`Loads came back for ${own.length} of ${rooms.length} rooms.`);
    const part = (s: Record<string, unknown>, key: string) => Number((s.components as Record<string, number>)[key]);
    const sensible = own.reduce((sum, s) => sum + Number(s.coolingSensibleBtuh) - part(s, "ventilationSensibleBtuh"), 0);
    const latent = own.reduce((sum, s) => sum + Number(s.coolingLatentBtuh) - part(s, "ventilationLatentBtuh"), 0);

    // 4. The selection, at the site's design conditions. It passes only when the published tables cover the coil's real entering air.
    const selection = mechanical.selectUnit(ctx, {
      unit: unit.id,
      room: { dryBulb: degF(75), relativeHumidityPct: design_rh, maxRelativeHumidityPct: accepted_rh, humiditySetpointPct: reheat_setpoint },
      outdoorAir: 250,
      roomLoad: { sensible, latent },
      fan: { watts: 900, position: "blow_through", stageWatts: [{ stage: 1, watts: 350 }] },
      heating: { roomDryBulb: degF(70), roomLoss: 18000, capacity: 51200 },
      saveToUnit: true,
    });
    if (!selection.ok) throw new Error(selection.summary);
    ctx.report("Selection", { verdict: selection.verdict, summary: selection.summary, checks: selection.checks, issues: selection.issues });
    ctx.report("Cooling stages", selection.stages);
    ctx.report("Air states", selection.states.map((s) => ({ point: s.label, cfm: s.airflowCfm, db: `${s.dryBulbF.toFixed(1)} °F`, wb: `${s.wetBulbF.toFixed(1)} °F`, rh: `${s.relativeHumidityPct.toFixed(0)}%` })));
    ctx.report("Dehumidification", selection.dehumidification);

    // 5. The same tables in EnergyPlus.
    const { summary, warnings } = thermal.compileEpJson(ctx, { hvacMode: "auto" });
    const row = summary.hvacTopology?.equipment.find((e) => e.equipmentId === unit.id);
    if (!row?.coolingTable) throw new Error(`RTU-C1 did not compile from its capacity tables: ${JSON.stringify(row ?? warnings)}`);
    ctx.report("EnergyPlus coil", { stages: row.coolingTable.stages.map((s) => ({ stage: s.stage, mode: s.mode, residual: s.residual })), dehumidification: row.coolingTable.dehumidification });
    // Runs on a host with an EnergyPlus worker. The result's hvacSystems holds coil loads, states, mode hours and unmet hours.
    thermal.runEnergyPlus(ctx, { label: "RTU-C1 on its design days", hvacMode: "auto", writeback: false });

    // 6. The unit's schematic, at the size it prints. Its air states are solved again whenever the unit's design values or tables change.
    const schematic = mechanical.createSchematicView(ctx, { kind: "hvac_system_schematic", name: "RTU-C1 airside schematic", systemScope: "RTU-C1", showControls: false });
    const size = documents.printedSize(ctx, schematic.viewId);
    const sheet = documents.sheet(ctx, { number: "M-611", name: "RTU-C1 AIRSIDE SCHEMATIC", discipline: "mechanical" });
    documents.place(ctx, sheet, schematic.viewId, { x: units.mm(40 + size.widthMm / 2), y: units.mm(40 + size.heightMm / 2) });
    ctx.report("Schematic", { widthMm: size.widthMm, heightMm: size.heightMm });
    ctx.label(`RTU-C1: ${selection.verdict.replace("_", " ")}`);
  },
});
