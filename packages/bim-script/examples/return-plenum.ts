// SPDX-License-Identifier: Apache-2.0
/**
 * Return a rooftop unit's air through the ceiling plenum in the energy model.
 *
 * Two offices share one ceiling plenum under a flat roof. The rooms' air goes
 * up into the plenum, picks up the roof's heat and part of the lights' heat,
 * and then reaches the unit. Check the outlet temperature and the amount
 * recirculated after relief. The return path cannot prove an outdoor airflow.
 *
 * 1. `thermal.returnPlenum` draws the plenum as a space on a ceiling level. The
 *    file room under it returns its air in duct instead.
 * 2. `thermal.compileEpJson` writes it as an unconditioned zone with an
 *    `AirLoopHVAC:ReturnPlenum`, and `summary.hvacTopology.returnPlenums` says
 *    which rooms return through it.
 * 3. `thermal.runEnergyPlus` runs it. Each unit in the result's `hvacSystems`
 *    lists its `returnPlenums`: the room air, the air leaving the plenum, and
 *    the sensible change in watts. For a separate selection at this hour,
 *    pass only verified positive recirculated gain to mechanical.selectUnit
 *    as plenumHeat: units.of("thermal_power", watts, "W"). A bare number
 *    means Btu/h. Do not count lighting twice or add it to a coil result.
 *
 * The share of the lights' heat that goes to the return air is an input: take
 * it from the light's data. Every number for the unit is synthetic. Needs
 * licensed review.
 *
 * Run it: `npm run example -- return-plenum`.
 */
import { building, defineScript, equipment, mechanical, parts, routes, thermal, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const degF = (v: number) => units.of("temperature", v, "degF");
// An isolated area, away from the building and other Showcase demos.
const at = (x: number, y: number) => ({ x: ft(2800 + x), y: ft(1400 + y) });

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Draw a ceiling return plenum over two offices and a file room, and return a rooftop unit's air through it in the energy model." },
  reads: { all: true },
  parameters: {
    lights_to_return: { type: "number", label: "Lighting heat carried off by the return air, %", default: 30 },
  },
  run(ctx, { lights_to_return }) {
    // A model with no weather yet gets a synthetic site; one with its own keeps it.
    const site = building.siteLocation(ctx);
    if (!site.location && !site.climate && site.designConditions.length === 0) {
      building.setSiteLocation(ctx, {
        location: { latitudeDeg: 37.5, longitudeDeg: -77.3, elevation: ft(160), timeZoneOffsetHours: -5, label: "Synthetic site" },
        climate: { climateZone: "4A" },
        designConditions: [
          { id: "summer", label: "Summer", season: "summer", basis: "cooling_dry_bulb", dryBulb: degF(95), wetBulb: degF(76), dailyRange: units.of("temperature_delta", 20, "delta_degF"), month: 7, day: 21 },
          { id: "winter", label: "Winter", season: "winter", basis: "heating_dry_bulb", dryBulb: degF(18), month: 1, day: 21 },
        ],
      });
    }
    const level = building.level(ctx, { name: "Plenum demo level", elevation: ft(0) });

    // Two offices and a file room under one flat roof, 13 ft up.
    const outline = [at(0, 0), at(60, 0), at(60, 24), at(0, 24)];
    building.walls(ctx, { level, points: outline, closed: true, thickness: inch(8), height: ft(13) });
    for (const x of [26, 52]) building.wall(ctx, { level, from: at(x, 0), to: at(x, 24), thickness: inch(5), height: ft(13) });
    const room = (x: number, number: string, name: string, use: string) => building.spaceInWalls(ctx, { level, inside: at(x, 12), number, name, use });
    const [west, east, files] = [room(13, "201", "Office", "office_space"), room(39, "202", "Office", "office_space"), room(56, "203", "Files", "storage")];
    building.roof(ctx, { level, points: outline, form: "flat", baseOffset: ft(13) });

    // 1. The plenum, from the 9 ft ceiling to the roof.
    const plenum = thermal.returnPlenum(ctx, { rooms: [west, east, files], outline, ceilingHeight: ft(9), depth: ft(4), number: "PL-A", ductedRooms: [files], lightingToReturnPct: lights_to_return });

    const rtu = parts.part("Packaged rooftop unit", { type: "5 ton, for the plenum demo (synthetic)", category: "mechanical_equipment" });
    rtu.box({ length: inch(84), width: inch(48), height: inch(42) });
    rtu.connector("bottom", { id: "sa", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "rect", width: inch(20), height: inch(14), offset: [inch(-24), inch(0)], flowDirection: "out" });
    rtu.connector("bottom", { id: "ra", label: "Return", domain: "duct", systemKind: "return_air", shape: "rect", width: inch(20), height: inch(16), offset: [inch(24), inch(0)], flowDirection: "in" });
    rtu.hvacRatings({ heating: "gas", coolingBtuh: 59000, heatingBtuh: 80000, airflowCfm: 2000, outdoorAirCfm: 220, seer2: 14.3, eer2: 11 });
    ctx.edit({ type: "save_part_types", label: "RTU for the plenum demo", types: [{ typeId: "example.rtu-plenum-demo", definition: rtu.build() }] });
    const unit = equipment.place(ctx, { level, type: "example.rtu-plenum-demo", at: at(5, 9), height: ft(14), mark: "RTU-P1" });
    const diffusers = [8, 20, 33, 46, 56].map((x, i) => equipment.place(ctx, { level, type: "builtin:supply-diffuser-10@1", at: at(x, 6), height: ft(9), mark: `SP-${i + 1}`, values: { airflow: 400 } }));
    const main = routes.along(ctx, { id: "rtup1-sa", level, domain: "duct", size: routes.rect(inch(20), inch(14)), system: { id: "rtup1-supply", kind: "supply_air", name: "RTU-P1 supply" }, height: ft(10.5), from: unit.connector("sa"), points: [at(3, 9), at(58, 9)] });
    mechanical.connectDiffusers(ctx, { from: diffusers, into: main.segment(2) });

    // 2. The energy model, with the plenum in the unit's return path.
    const { summary, warnings } = thermal.compileEpJson(ctx, { hvacMode: "auto" });
    const row = summary.hvacTopology?.returnPlenums.find((p) => p.spaceId === plenum.spaceId);
    if (!row) throw new Error(`The plenum is not in a return path: ${JSON.stringify(warnings)}`);
    ctx.report("Return plenum", { airLoop: row.airLoopName, roomsReturningThroughIt: row.roomZoneNames, valid: summary.valid });
    // 3. Runs on a host with an EnergyPlus worker. The result's hvacSystems[].returnPlenums holds the heat picked up.
    thermal.runEnergyPlus(ctx, { label: "RTU-P1 with a ceiling return plenum", hvacMode: "auto", writeback: false });
    ctx.label(`RTU-P1 returns air from ${row.roomZoneNames.length} rooms through the ceiling plenum`);
  },
});
