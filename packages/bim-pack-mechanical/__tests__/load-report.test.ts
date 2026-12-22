// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
/**
 * The load calculation report: one set of numbers for the script, the
 * calculation and the sheet, and a list of everything that was assumed.
 */
import {
  asElementId, asRevision, DEFAULT_SETTINGS, executeCommand, SPACE_ROLE_KEY, withUpgradePolicy,
  type Command, type ModelState, type PartConnector, type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import { convert } from "@permitzip/bim-units";
import { renderLoadReportTable } from "../src/blocks/load-report-table";
import { buildLoadCalculationReport, type LoadCalculationReport, type LoadReportOptions } from "../src/calc/load-report";
import { runDesignDayLoads } from "../src/calc/thermal-loads-plugin";

const apply = (start: ModelState, commands: readonly Command[]): ModelState =>
  commands.reduce((model, command) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    return result.model;
  }, start);

interface Setup { readonly rooms?: number; readonly inZone?: number; readonly tons?: number; readonly outdoorCfm?: number; readonly airPath?: boolean; readonly site?: boolean }

/**
 * A row of 8 m rooms. The first `inZone` are on RTU-1; the rest are in no zone.
 * RTU-1 takes outdoor and return air through its coil unless `airPath` is false.
 */
function building({ rooms = 3, inZone = 2, tons, outdoorCfm = 400, airPath = true, site = true }: Setup = {}): ModelState {
  const port = (id: string, systemKind: string, flowDirection: "in" | "out", flow: number): PartConnector => ({
    id, label: id, domain: "duct", systemKind, flowDirection, flow, position: [0, 0, 500], direction: [flowDirection === "in" ? -1 : 1, 0, 0],
    shape: "round", diameter: 300, ...(flowDirection === "in" ? { openAsDesigned: true, endType: systemKind === "return_air" ? "mechanical.plenum" : "mechanical.atmosphere" } : {}),
  });
  const partType: PartTypeDefinition = {
    familyName: "Rooftop unit", typeName: "RTU", category: "mechanical_equipment",
    typeParams: [
      { name: "supply_cfm", label: "Supply airflow", kind: "number", unit: "cfm" },
      { name: "outdoor_cfm", label: "Outdoor airflow", kind: "number", unit: "cfm" },
      { name: "cooling_tons", label: "Nominal tons", kind: "number", unit: "none" },
    ],
    typeValues: { supply_cfm: 2000, outdoor_cfm: outdoorCfm, ...(tons ? { cooling_tons: tons } : {}) },
    instanceParams: [], geometry: [{ kind: "box", center: [0, 0, 500], size: [1000, 1000, 1000] }],
    connectors: [port("oa", "outside_air", "in", outdoorCfm), port("ra", "return_air", "in", 2000 - outdoorCfm), port("sa", "supply_air", "out", 2000)],
    sections: [{ id: "coil", name: "Cooling coil", role: "cooling_coil" }],
    sectionLinks: airPath
      ? [
          { id: "intake", stream: "primary", from: { kind: "connector", connectorId: "oa" }, to: { kind: "section", sectionId: "coil" } },
          { id: "return", stream: "primary", from: { kind: "connector", connectorId: "ra" }, to: { kind: "section", sectionId: "coil" } },
          { id: "deliver", stream: "primary", from: { kind: "section", sectionId: "coil" }, to: { kind: "connector", connectorId: "sa" } },
        ]
      : [],
    symbol: [{ kind: "rect", center: [0, 0], size: [1000, 1000] }], tagFields: [], source: { kind: "builtin", libraryVersion: "test" },
  };
  const rect = (x: number) => [{ x, y: 0 }, { x: x + 8000, y: 0 }, { x: x + 8000, y: 8000 }, { x, y: 8000 }];
  const L1 = asElementId("L1");
  return apply({ modelId: "report", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
    { type: "create_level", levelId: L1, name: "Level 1", elevationMm: 0 },
    ...(site
      ? [{
          type: "set_site_location",
          location: { latitudeDeg: 37.54, longitudeDeg: -77.436, elevationMm: 50_000, timeZoneOffsetHours: -5, label: "Sample town" },
          climate: { climateZone: "4A" },
          designConditions: [
            { id: "summer", label: "Summer", season: "summer", basis: "cooling_dry_bulb", dryBulbC: 35, wetBulbC: 24.4, month: 7, day: 21 },
            { id: "winter", label: "Winter", season: "winter", basis: "heating_dry_bulb", dryBulbC: -10, month: 1, day: 21 },
          ],
        } as Command]
      : []),
    {
      type: "create_space",
      spaces: Array.from({ length: rooms }, (_, i) => ({ spaceId: asElementId(`sp-${i + 1}`), levelId: L1, number: `${101 + i}`, name: `Room ${i + 1}`, ceilingHeightMm: 3000, outline: rect(i * 10_000) })),
    },
    { type: "place_part", partId: asElementId("rtu"), typeId: asElementId("test:rtu@1"), levelId: L1, position: { x: 0, y: 20_000 }, mark: "RTU-1", partType },
    { type: "create_zone", zoneId: asElementId("z"), name: "North | wing", purpose: "thermal", spaceIds: Array.from({ length: inZone }, (_, i) => asElementId(`sp-${i + 1}`)), servedBy: asElementId("rtu") },
  ]);
}

const report = (model: ModelState, options?: LoadReportOptions): LoadCalculationReport => {
  const r = buildLoadCalculationReport(model, options);
  if ("problem" in r) throw new Error(r.problem);
  return r;
};
const save = (model: ModelState, id: string, coolingBtuh: number, heatingBtuh: number, ref = "thermal:ashrae_design_day_reference:t"): ModelState =>
  apply(model, [{
    type: "create_load",
    loads: [{
      id: asElementId(`lp-${id}`), anchor: { kind: "space", id: asElementId(id) }, basis: "calc", source: { kind: "calc", ref },
      values: { custom: [
        { name: "hvac.cooling_total", value: convert(coolingBtuh, "Btu/h", "W"), unit: "W", add: "sum" },
        { name: "hvac.heating_total", value: convert(heatingBtuh, "Btu/h", "W"), unit: "W", add: "sum" },
      ] },
    }],
  }]);
const topics = (r: LoadCalculationReport, topic: string) => r.toConfirm.filter((i) => i.topic === topic);

it("adds the rooms up, and splits the same total into its parts", () => {
  const model = building();
  const r = report(model);
  const rows = runDesignDayLoads(model, { space_ids: ["sp-1", "sp-2"] }).detail?.spaces ?? [];
  const total = (of: (row: (typeof rows)[number]) => number) => rows.reduce((sum, row) => sum + of(row), 0);

  expect(r.rooms.map((room) => room.label)).toEqual(["101 Room 1", "102 Room 2"]);
  expect(r.building.sumOfRoomPeaksBtuh).toBe(Math.round(total((row) => row.coolingTotalBtuh)));
  expect(r.building.heatingBtuh).toBe(Math.round(total((row) => row.heatingTotalBtuh)));
  // 2 rooms of 64 m² = 1,378 ft².
  expect(r.building.floorAreaFt2).toBe(1378);
  const parts = (of: "coolingBtuh" | "heatingBtuh") => r.parts.reduce((sum, p) => sum + (p[of] ?? 0), 0);
  expect(Math.abs(parts("coolingBtuh") - r.building.sumOfRoomPeaksBtuh)).toBeLessThan(15);
  expect(Math.abs(parts("heatingBtuh") - r.building.heatingBtuh)).toBeLessThan(15);
});

it("works outdoor air and air leakage in winter to the hand calculation", () => {
  const model = building({ rooms: 1, inZone: 1 });
  const room = report(model).rooms[0];
  if (!room) throw new Error("one room");
  // Air at -10 °C and 50 m above the sea (100.7 kPa) is 100,725 / (287.05 × 263.15) = 1.33 kg/m³, and
  // the room is 21.1 °C: 1 cfm = 0.000472 m³/s carries 1.33 × 1006 × 0.000472 × 31.1 = 19.7 W = 67.1 Btu/h.
  expect(room.heatingComponents.ventilationBtuh / (67.1 * room.oaCfm)).toBeCloseTo(1, 1);
  // 64 m² × 3 m = 6,780 ft³ at 0.35 air changes per hour = 39.6 cfm.
  expect(room.heatingComponents.infiltrationBtuh / (67.1 * 39.6)).toBeCloseTo(1, 1);
});

it("prints the same numbers on the sheet and in the calculation", () => {
  const model = building({ tons: 10 });
  const r = report(model);
  const summary = renderLoadReportTable(model, { section: "summary" }).text;
  const rooms = renderLoadReportTable(model, { section: "rooms" }).text;
  const n = (v: number) => Math.round(v).toLocaleString("en-US");
  expect(summary).toContain(`Heating | ${n(r.building.heatingBtuh)} | Btu/h`);
  expect(summary).toContain(`Cooling + raw outdoor air | ${n(r.building.sumOfRoomPeaksBtuh)} | Btu/h`);
  const [unit] = r.units;
  if (!unit) throw new Error("RTU-1 has a coil load");
  expect(unit.totalBtuh).toBeGreaterThan(unit.roomSensibleBtuh + unit.roomLatentBtuh);
  expect(summary).toContain(` | ${n(unit.totalBtuh)} | ${convert(unit.totalBtuh, "Btu/h", "ton_r").toFixed(2)} | 10.00`);
  for (const room of r.rooms) expect(rooms).toMatch(new RegExp(`^${room.label} \\| .*\\| ${n(room.roomCoolingPeak?.totalBtuh ?? -1)} \\| ${n(room.roomHeatingBtuh)} \\| `, "m"));
  const calc = builtinCalcRegistry().run({ calc: "mech.load_calculation_report", inputs: {}, model });
  expect(calc.ok ? calc.run.detail : calc).toEqual(r);
});

it("keeps the nameplate for reference and gives no verdict, in either unit system", () => {
  const model = building({ tons: 1 });
  const metric = { ...model, settings: { ...model.settings, unitSystem: "metric" as const } };
  const print = (m: ModelState) => (["summary", "rooms", "assumptions"] as const).map((section) => renderLoadReportTable(m, { section }).text).join("\n");
  expect(print(model)).toMatch(/^RTU-1 \| .* \| 1\.00$/m);
  expect(print(metric)).toMatch(/^RTU-1 \| .* \| 3\.52$/m);
  for (const text of [print(model), print(metric)]) {
    expect(text).not.toMatch(/PASS|FAIL/);
    expect(text).toContain("Check total and sensible capacity");
  }
  expect(print(metric)).not.toMatch(/°F|Btu|CFM|cfm|ft²|\btons?\b/);
});

it("says placed equipment isn't counted where the room's use sets the equipment heat", () => {
  const model = building();
  const sp1 = asElementId("sp-1");
  const space = model.elements[sp1];
  if (space?.kind !== "space") throw new Error("sp-1");
  const office = { ...model, elements: { ...model.elements, [sp1]: { ...space, use: { useId: "office_space" } as never } } };
  expect(topics(report(office), "plug_loads").find((i) => i.message.includes("server racks"))?.where).toEqual(["101 Room 1"]);
  expect(topics(report(model), "plug_loads").some((i) => i.message.includes("server racks"))).toBe(false);
});

it("warns when a room or unit still peaks at the last hour worked", () => {
  // Room 101 gets a glass wall on its west side, and true north turns it. At 47.6° north on a day that
  // cools by only 5 °C, the low sun on glass facing 300° outweighs the cooler evening air.
  const facing = (trueNorthDeg: number): ModelState => {
    const model = building({ rooms: 1, inZone: 1, tons: 10 });
    const { site } = model.elements;
    const sp1 = asElementId("sp-1");
    const space = model.elements[sp1];
    if (site?.kind !== "site" || space?.kind !== "space") throw new Error("a site and sp-1");
    const [a, b, c, d] = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 8000 }, { x: 0, y: 8000 }];
    const levelId = asElementId("L1");
    const common = { version: 1, authoredRev: {} };
    const elements = {
      ...model.elements,
      site: {
        ...site, trueNorthDeg, location: { ...site.location, latitudeDeg: 47.6 },
        designConditions: site.designConditions?.map((c) => (c.season === "summer" ? { ...c, month: 6, dryBulbC: 26, wetBulbC: 18, dailyRangeC: 5 } : c)),
      },
      glass: { ...common, id: asElementId("glass"), kind: "element_type", name: "Glass", forKinds: ["wall"], values: { "material.id": "architecture.curtain_wall_glass", "architecture.thermal_transmittance": 2.27, "architecture.shgc": 0.6 } },
      "w-west": {
        ...common, id: asElementId("w-west"), kind: "wall", partition: { level: "L1", zone: "Z1", discipline: "architecture" }, start: d, end: a, thickness: 150, height: 3000, wallType: "Exterior Wall", typeId: asElementId("glass"),
        placement: { kind: "line", levelId, start: d, end: a, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
      },
      [sp1]: { ...space, bounds: { kind: "bounded", levelId, seed: { x: 4000, y: 4000 }, outline: [a, b, c, d], boundary: [{ elementId: asElementId("w-west"), start: d, end: a }] } },
    } as unknown as ModelState["elements"];
    return { ...model, elements };
  };
  const late = report(facing(300));
  expect(late.rooms[0]?.roomCoolingPeak?.hour).toBe(17);
  const [item] = topics(late, "peak_hour");
  expect(item?.message).toContain("The cooling peak is at 5 PM solar time, the last hour worked, so a later peak would not show here.");
  expect(item?.where).toContain("101 Room 1");
  expect(renderLoadReportTable(facing(300), { section: "assumptions" }).text).toContain("the last hour worked");

  // The same glass facing southeast (120°) peaks in the morning, and a room with no outside wall never gets the warning.
  expect(report(facing(120)).rooms[0]?.roomCoolingPeak?.hour).toBeLessThan(12);
  for (const model of [facing(120), building({ tons: 10 })]) expect(topics(report(model), "peak_hour")).toEqual([]);
});

it("says why a unit's coil load can't be worked, and still shows what its rooms need at one hour", () => {
  const model = building({ tons: 10, airPath: false });
  const r = report(model);
  expect(r.units).toEqual([]);
  const [unit] = r.incompleteUnits;
  if (!unit?.roomPeak) throw new Error("RTU-1's rooms are worked");
  expect(topics(r, "equipment")).toEqual([{ topic: "equipment", message: `The unit's coil load can't be worked. ${unit.reason}`, where: ["RTU-1"] }]);
  const summary = renderLoadReportTable(model, { section: "summary" }).text;
  expect(summary).toContain(`| ${Math.round(unit.roomPeak.totalBtuh).toLocaleString("en-US")} | — | — | — | — | —`);
  expect(summary).toContain(`CAN'T CHECK: RTU-1: ${unit.reason}`);
});

it("lists every default it used, and drops the line once the model gives the value", () => {
  const model = building({ site: false });
  const r = report(model);
  for (const topic of ["site", "weather", "people", "lighting", "plug_loads", "infiltration", "supply_air", "equipment"]) expect(topics(r, topic).length).toBeGreaterThan(0);
  expect(topics(r, "people")[0]?.where).toEqual(["101 Room 1", "102 Room 2"]);
  // The third room is in no zone, so it is left out and named.
  expect(topics(r, "rooms").map((i) => i.where)).toEqual([["103 Room 3"]]);

  const given = report(building({ tons: 10 }));
  expect(topics(given, "site")).toEqual([]);
  expect(topics(given, "weather")).toEqual([]);
  expect(topics(given, "fan").map((i) => i.where)).toEqual([["RTU-1"]]);
  // A nameplate is not the capacity at these conditions, so that line stays.
  expect(topics(given, "equipment").map((i) => i.message)).toEqual([expect.stringContaining("open return uses room temperature and humidity"), expect.stringContaining("nameplate")]);
  const sheet = renderLoadReportTable(model, { section: "assumptions" }).text;
  for (const item of r.toConfirm) expect(sheet).toContain(item.message);
});

it("compares the saved loads with this calculation", () => {
  const model = building();
  const [a, b] = report(model).rooms;
  if (!a || !b) throw new Error("two rooms");
  const status = (m: ModelState) => report(m).savedLoads.status;
  expect(status(model)).toBe("not_saved");
  const one = save(model, "sp-1", a.coolingTotalBtuh, a.heatingTotalBtuh);
  expect(status(one)).toBe("incomplete");
  expect(status(save(one, "sp-2", b.coolingTotalBtuh, b.heatingTotalBtuh))).toBe("agree");
  const old = save(one, "sp-2", b.coolingTotalBtuh * 1.1, b.heatingTotalBtuh);
  expect(status(old)).toBe("differ");
  expect(topics(report(old), "saved_loads")[0]?.where).toEqual(["102 Room 2"]);
  expect(renderLoadReportTable(old, { section: "summary" }).unresolved).toEqual(["load_report.saved_loads"]);
  const [saved] = Object.values(one.elements).filter((e) => e.kind === "load_point");
  if (!saved) throw new Error("a saved load");
  const twice = report({ ...one, elements: { ...one.elements, second: { ...saved, id: asElementId("second") } } });
  expect(twice.savedLoads.status).toBe("differ");
  expect(topics(twice, "saved_loads").map((i) => i.message)).toContainEqual(expect.stringContaining("more than one calculated load"));
  const native = "thermal:energyplus_native:t";
  expect(status(save(save(model, "sp-1", 5000, 5000, native), "sp-2", 5000, 5000, native))).toBe("another_engine");
});

it("works a unit from every room it serves when the report covers only one", () => {
  const model = building({ tons: 10 });
  const one = report(model, { spaceIds: ["sp-1"] });
  expect(one.rooms).toHaveLength(1);
  expect(one.units).toEqual(report(model).units);
});

it("says when a unit is scheduled with less outdoor air than its rooms need", () => {
  const said = (outdoorCfm: number) => topics(report(building({ tons: 10, outdoorCfm })), "equipment").filter((i) => i.message.includes("less outdoor air"));
  expect(said(20).map((i) => i.where)).toEqual([["RTU-1"]]);
  expect(said(400)).toEqual([]);
});

it("pages a long room list without losing a room, with the total on the last page", () => {
  const model = building({ rooms: 85, inZone: 85 });
  const r = report(model);
  expect(r.pages.rooms).toBe(3);
  const pages = [1, 2, 3].map((page) => renderLoadReportTable(model, { section: "rooms", page }).text);
  const listed = pages.flatMap((text) => [...text.matchAll(/^(\d+ Room \d+) \|/gm)].map((m) => m[1]));
  expect(listed).toEqual(r.rooms.map((room) => room.label));
  expect(new Set(listed).size).toBe(85);
  expect(pages.map((text) => text.includes("ROOM PEAKS ADDED UP"))).toEqual([false, false, true]);
  expect(pages[0]).toContain("Rooms 1 to 40 of 85, page 1 of 3.");
});

it("explains itself when there is nothing to report", () => {
  const empty: ModelState = { modelId: "empty", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  expect(buildLoadCalculationReport(empty)).toEqual({ problem: expect.stringContaining("No rooms to report") });
  const gone = renderLoadReportTable(building(), { section: "summary", scope: { kind: "level", levelId: asElementId("L9") } });
  expect(gone.text).toContain("no longer exists");
  expect(gone.unresolved).toEqual(["load_report"]);
});

it("keeps raw ventilation apart from room-only demand and adds the connected intake once at the coil", () => {
  const model = building({ rooms: 1, inZone: 1, outdoorCfm: 400 });
  const r = report(model);
  const space = r.rooms[0];
  const unit = r.units[0];
  if (!space?.roomCoolingPeak || !unit) throw new Error("One served room");
  expect(space.coolingTotalBtuh).toBeGreaterThan(space.roomCoolingPeak.totalBtuh);
  expect(space.heatingTotalBtuh).toBeGreaterThan(space.roomHeatingBtuh);
  expect(r.building.roomOnly.coolingBtuh).toBe(Math.round(space.roomCoolingPeak.totalBtuh));
  expect(r.building.roomOnly.heatingBtuh).toBe(Math.round(space.roomHeatingBtuh));
  const more = report(building({ rooms: 1, inZone: 1, outdoorCfm: 800 }));
  expect(more.rooms[0]?.roomCoolingPeak).toEqual(space.roomCoolingPeak);
  expect(more.units[0]?.totalBtuh).toBeGreaterThan(unit.totalBtuh);
  expect(unit.totalBtuh).toBeCloseTo(unit.roomSensibleBtuh + unit.roomLatentBtuh + unit.outdoorAirSensibleBtuh + unit.outdoorAirLatentBtuh + unit.fanHeatBtuh, 1);
  const plain = report(building({ rooms: 1, inZone: 1, airPath: false }));
  expect(plain.units).toHaveLength(0);
  expect(plain.incompleteUnits[0]?.roomPeak).toEqual(space.roomCoolingPeak);
  expect(renderLoadReportTable(model, { section: "rooms" }).text).toContain("exclude outdoor air");
});

it("does not expand an explicit empty selection into the whole building", () => {
  const result = builtinCalcRegistry().run({ calc: "mech.load_calculation_report", inputs: { space_ids: [] }, model: building() });
  expect(result.ok && result.run.detail).toBeNull();
});

it("a room with only one saved season cannot agree with both design loads", () => {
  const model = building({ rooms: 1, inZone: 1 });
  const room = report(model).rooms[0];
  if (!room) throw new Error("one room");
  const saved = apply(model, [{ type: "create_load", loads: [{
    id: asElementId("lp"), anchor: { kind: "space", id: asElementId("sp-1") }, basis: "calc", source: { kind: "calc", ref: "thermal:ashrae_design_day_reference:t" },
    values: { custom: [{ name: "hvac.cooling_total", value: convert(room.coolingTotalBtuh, "Btu/h", "W"), unit: "W", add: "sum" }] },
  }] }]);
  expect(report(saved).savedLoads.status).toBe("incomplete");
});

it("keeps an unzoned return plenum out of the room and missing-room lists", () => {
  const model = apply(building(), [{ type: "set_element_values", elementIds: [asElementId("sp-3")], values: { [SPACE_ROLE_KEY]: "plenum" } }]);
  const r = report(model);
  expect(r.rooms.map((space) => space.spaceId)).toEqual(["sp-1", "sp-2"]);
  expect(topics(r, "rooms")).toEqual([]);
  expect(topics(r, "supply_air").some((i) => i.message.includes("return plenum"))).toBe(true);
});
