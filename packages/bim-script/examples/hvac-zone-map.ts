// SPDX-License-Identifier: Apache-2.0
/**
 * HVAC in the energy model: one apartment, three kinds of unit, each compiled
 * into the EnergyPlus object a mechanical engineer would pick for it.
 *
 * - AHU-1, a ducted split heat pump air handler, hangs in a closet on the
 *   bedroom side. Its supply duct runs over the partitions to two diffusers in
 *   Living (101) and one in Bedroom (102). It becomes ONE `AirLoopHVAC` with
 *   one `AirLoopHVAC:UnitarySystem` (supply fan, DX cooling coil, DX heat pump
 *   heating coil, electric supplemental heat) and a constant-volume terminal in
 *   each room: one unit, sized once.
 * - PTAC-1 in Studio (103) has electric resistance heat:
 *   `ZoneHVAC:PackagedTerminalAirConditioner` with an electric heating coil.
 * - VPAK-1 in Office (104) is a heat pump: `ZoneHVAC:PackagedTerminalHeatPump`.
 *
 * `part.hvacRatings({ heating, coolingBtuh, airflowCfm, seer2, ... })` puts
 * each unit's product data on its type. The export hard-sizes what the ratings
 * state and autosizes the rest; each row of `summary.hvacTopology.equipment`
 * says which, with the unit's system object, zones and control zone. A unit
 * with no stated heating is left out and reported (`unmapped: heating type
 * unknown`), never guessed.
 *
 * AHU-1's control zone: no thermostat or design loads here, so the zone with
 * the largest floor area (Living). The row says so.
 *
 * The roof takes a type of its own: `create_element_type` with
 * `forKinds: ["architecture.roof"]`, then `building.roof(..., { typeId })`.
 *
 * The ratings are illustrative, not a selection: use the submitted
 * equipment's AHRI certificate.
 *
 * Run it: `npm run example -- hvac-zone-map`.
 */
import { building, defineScript, equipment, mechanical, parts, routes, thermal, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
// An isolated area, away from the building and other Showcase demos.
const at = (x: number, y: number) => ({ x: ft(1800 + x), y: ft(1400 + y) });
const outline = [at(0, 0), at(48, 0), at(48, 20), at(0, 20)];

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Compile one apartment's ducted split, PTAC and VPAK to epJSON: one air loop for the split, the right packaged terminal object for each unit." },
  reads: { levels: true, kinds: ["wall", "space", "zone", "part", "part_type", "mep_system", "run_segment", "run_fitting", "service_link", "element_type", "architecture.roof"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Apartment level", elevation: ft(0) });

    // 1. The apartment: 48 ft x 20 ft, partitions at 18, 32 and 40 ft that stop at the 8 ft ceiling, a typed roof over every room.
    building.walls(ctx, { level, points: outline, closed: true, thickness: inch(6), height: ft(10) });
    for (const x of [18, 32, 40]) building.wall(ctx, { level, from: at(x, 0), to: at(x, 20), thickness: inch(4.5), height: ft(8) });
    const living = building.spaceInWalls(ctx, { level, inside: at(8, 10), number: "101", name: "Living" });
    const bedroom = building.spaceInWalls(ctx, { level, inside: at(25, 10), number: "102", name: "Bedroom" });
    const studio = building.spaceInWalls(ctx, { level, inside: at(36, 10), number: "103", name: "Studio" });
    const office = building.spaceInWalls(ctx, { level, inside: at(44, 10), number: "104", name: "Office" });
    ctx.edit({
      type: "create_element_type",
      typeId: "example.roof.white-membrane",
      name: "Roof, white membrane on polyiso (R-30)",
      forKinds: ["architecture.roof"],
      values: { "architecture.thermal_transmittance": 0.19, "architecture.r_value": 5.28 },
      size: { thicknessMm: 254 },
    });
    building.roof(ctx, { level, points: outline, form: "flat", typeId: "example.roof.white-membrane", baseOffset: ft(10) });

    // 2. The units and their AHRI ratings (net capacities).
    const ahu = parts.part("Air handler, ducted split heat pump", { type: "2 ton", category: "mechanical_equipment" });
    ahu.box({ length: inch(24), width: inch(22), height: inch(48) });
    ahu.connector("top", { id: "sa", label: "Supply", domain: "duct", systemKind: "supply_air", shape: "round", diameter: inch(10), flowDirection: "out" });
    ahu.hvacRatings({ heating: "heat_pump", coolingBtuh: 24_000, heatingBtuh: 23_600, supplementalHeatKw: 5, airflowCfm: 800, seer2: 15.2, eer2: 11.7, hspf2: 7.8 });
    const ptac = parts.part("Packaged terminal air conditioner", { type: "12,000 Btu/h, 3.5 kW electric heat", category: "mechanical_equipment" });
    ptac.box({ length: inch(42), width: inch(14), height: inch(16) });
    ptac.hvacRatings({ heating: "electric_resistance", coolingBtuh: 11_800, heatingBtuh: 11_900, airflowCfm: 350, eer: 11.4 });
    const vpak = parts.part("Vertical packaged heat pump", { type: "VPAK 1.5 ton", category: "mechanical_equipment" });
    vpak.box({ length: inch(24), width: inch(24), height: inch(60) });
    vpak.hvacRatings({ heating: "heat_pump", coolingBtuh: 18_000, heatingBtuh: 16_400, supplementalHeatKw: 5, airflowCfm: 600, eer: 11, cop47: 3.3 });
    ctx.edit({
      type: "save_part_types",
      label: "Ducted split, PTAC and VPAK",
      types: [
        { typeId: "example.ducted-split-hp-2t", definition: ahu.build() },
        { typeId: "example.ptac-12k-elec", definition: ptac.build() },
        { typeId: "example.vpak-hp-1-5t", definition: vpak.build() },
      ],
    });

    // AHU-1 hangs in a closet on the bedroom side; PTAC-1 sits under the studio window; VPAK-1 stands in the office closet.
    const ahu1 = equipment.place(ctx, { level, type: "example.ducted-split-hp-2t", at: at(24, 2), mark: "AHU-1" });
    const ptac1 = equipment.place(ctx, { level, type: "example.ptac-12k-elec", at: at(36, 1), mark: "PTAC-1" });
    const vpak1 = equipment.place(ctx, { level, type: "example.vpak-hp-1-5t", at: at(44, 3), mark: "VPAK-1" });

    // 3. AHU-1's supply runs over the partitions at 9'-6" to two diffusers in the living room and one in the bedroom.
    const outlets = [
      { x: 5, cfm: 300, room: "Living" },
      { x: 12, cfm: 300, room: "Living" },
      { x: 20, cfm: 200, room: "Bedroom" },
    ];
    const diffusers = outlets.map((d, i) => equipment.place(ctx, { level, type: "builtin:supply-diffuser-10@1", at: at(d.x, 10), height: ft(8), mark: `SD-${i + 1}`, values: { airflow: d.cfm, room: d.room } }));
    const run = routes.along(ctx, { id: "ahu1-sa", level, domain: "duct", size: routes.round(inch(10)), system: { id: "ahu1-supply", kind: "supply_air", name: "AHU-1 supply" }, height: ft(9.5), from: ahu1.connector("sa"), points: [at(24, 12), at(1.5, 12)] });
    mechanical.connectDiffusers(ctx, { from: diffusers, into: run.segment(3) });

    // 4. Compile and check the object graph: this apartment's three units (a model can hold others).
    const compiled = thermal.compileEpJson(ctx, { hvacMode: "auto" });
    const mine = [ahu1.id, ptac1.id, vpak1.id];
    const rows = (compiled.summary.hvacTopology?.equipment ?? []).filter((u) => mine.includes(u.equipmentId));
    const zoneOf = (space: string) => compiled.summary.zoneNames.find((z) => z.endsWith(`_${space}`)) ?? space;
    const byMark = new Map(rows.map((u) => [u.equipmentMark, u]));
    const loop = byMark.get("AHU-1")?.airLoopName ?? "none";
    const count = (cls: string) => Object.keys((compiled.epJson?.[cls] as object | undefined) ?? {}).filter((name) => name === loop || name.startsWith(`${loop}_`)).length;
    const check = (ok: boolean, what: string) => {
      if (!ok) throw new Error(`${what}: ${JSON.stringify(rows)}`);
    };
    const ahuRow = byMark.get("AHU-1");
    check(ahuRow?.systemObject === "AirLoopHVAC:UnitarySystem" && [...ahuRow.zoneNames].sort().join() === [zoneOf(living), zoneOf(bedroom)].sort().join(), "AHU-1 is one unitary system serving 101 and 102");
    check(ahuRow?.terminals?.length === 2 && count("AirLoopHVAC") === 1 && count("AirLoopHVAC:UnitarySystem") === 1, "one air loop, one unitary system, a terminal in each room");
    check(count("Fan:OnOff") === 1 && count("AirTerminal:SingleDuct:ConstantVolume:NoReheat") === 2, "one supply fan and two terminals on the loop");
    check(byMark.get("PTAC-1")?.systemObject === "ZoneHVAC:PackagedTerminalAirConditioner" && byMark.get("PTAC-1")?.zoneNames.join() === zoneOf(studio), "PTAC-1 is a PTAC in 103");
    check(byMark.get("VPAK-1")?.systemObject === "ZoneHVAC:PackagedTerminalHeatPump" && byMark.get("VPAK-1")?.zoneNames.join() === zoneOf(office), "VPAK-1 is a PTHP in 104");
    check(!rows.some((u) => u.unmapped), "every unit is in the simulation");

    ctx.report(
      "HVAC units in the energy model",
      rows.map((u) => ({
        unit: u.equipmentMark,
        object: u.systemObject,
        zones: u.zoneNames,
        controlZone: u.controlZone,
        controlZoneBasis: u.controlZoneBasis,
        heating: u.heating?.type,
        capacity: u.sizing?.coolingCapacity?.source,
        airflow: u.sizing?.airflow.source,
        efficiency: u.sizing?.coolingEfficiency?.source,
        terminals: u.terminals?.map((t) => `${t.zoneName}: ${t.airflow.detail}`),
      })),
    );
    ctx.label("AHU-1 one air loop for 101 and 102; PTAC-1 in 103; VPAK-1 a heat pump in 104; roof typed");
  },
});
