// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A rooftop unit's return can come from the ceiling plenum with no duct. The
 * type or the placed unit says so. The return reaching the mixer equals
 * supply less outdoor air. Deduct relief from the gross return before mixing.
 */
import {
  asElementId, asRevision, builtinPartType, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy,
  type Command, type ModelState, type PartConnector, type PartSectionLink, type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { coolingDryBulbAtHour, coolingHumidityRatioAtTemperature, evaluateAnalyticalDesignDaySpaces, resolveDesignHumidityRatio } from "@permitzip/bim-pack-thermal";
import { WHOLE_MODEL_READ_SCOPE } from "@permitzip/bim-kernel/packs";
import { outdoorAirDelivery, OUTDOOR_AIR_READ, type OutdoorAirStudy } from "../src/calc/psychrometrics/outdoor-air-delivery";
import { psychrometricState } from "../src/calc/psychrometrics/engine";
import { evaluateUnitCoolingLoad, unitsServingSpaces, type UnitCoolingCheck } from "../src/calc/unit-cooling";

const id = asElementId;
const ROOF = id("roof");
const OPEN_TO_PLENUM: Command = { type: "set_parameters", id: "rtu", scope: "instance", connectorDispositions: { return: { status: "open_as_designed", reason: "Open to the ceiling plenum" } } };

const port = (connectorId: string) => ({ kind: "connector" as const, connectorId });
const section = (sectionId: string) => ({ kind: "section" as const, sectionId });
const duct = (portId: string, systemKind: string, flowDirection: "in" | "out", flow: number | undefined, more: Partial<PartConnector> = {}): PartConnector => ({
  id: portId, label: portId, domain: "duct", systemKind, flowDirection, position: [0, 0, 0], direction: [0, 0, -1], shape: "rect", width: 600, height: 300, ...(flow === undefined ? {} : { flow }), ...more,
});

/** 2,000 cfm supply with 400 cfm outdoor air. The return box and the outdoor air meet at the coil. */
function rooftopUnit({ ret = {}, outdoor = { intake: "hood" }, more = [], ports = [] }: {
  readonly ret?: Partial<PartConnector>; readonly outdoor?: Partial<PartConnector>; readonly more?: readonly PartSectionLink[]; readonly ports?: readonly PartConnector[];
} = {}): PartTypeDefinition {
  return {
    familyName: "Rooftop unit", typeName: "5 ton", category: "mechanical_equipment", typeParams: [], typeValues: {}, instanceParams: [], tagFields: [],
    source: { kind: "builtin", libraryVersion: "test" },
    geometry: [{ kind: "box", center: [0, 0, 500], size: [2000, 1200, 1000] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [2000, 1200] }],
    connectors: [duct("supply", "supply_air", "out", 2000), duct("return", "return_air", "in", 1600, ret), duct("outdoor_air", "outside_air", "in", 400, outdoor), ...ports],
    sections: [
      { id: "return_box", name: "Return inlet", role: "return" },
      { id: "relief_damper", name: "Relief damper", role: "relief" },
      { id: "coil", name: "Cooling coil", role: "cooling_coil" },
    ],
    sectionLinks: [
      { id: "oa", kind: "flow", from: port("outdoor_air"), to: section("coil") },
      { id: "ra", kind: "return", from: port("return"), to: section("return_box") },
      { id: "mix", kind: "return", from: section("return_box"), to: section("coil") },
      { id: "sa", kind: "flow", from: section("coil"), to: port("supply") },
      ...more,
    ],
  };
}

/** One 8 m x 8 m room below a rooftop unit. */
function building(partType: PartTypeDefinition, more: readonly Command[] = []): ModelState {
  let model: ModelState = { modelId: "unit", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const commands: Command[] = [
    { type: "create_level", levelId: id("L1"), name: "Level 1", elevationMm: 0 },
    { type: "create_level", levelId: ROOF, name: "Roof", elevationMm: 4000 },
    {
      type: "set_site_location",
      location: { latitudeDeg: 37.5, longitudeDeg: -77.4, elevationMm: 0, timeZoneOffsetHours: -5, label: "Sample town" },
      designConditions: [{ id: "summer", label: "Summer", season: "summer", basis: "cooling_dry_bulb", dryBulbC: 35, wetBulbC: 24.4, month: 7, day: 21 }],
    },
    { type: "create_space", spaces: [{ spaceId: id("sp"), levelId: id("L1"), number: "101", name: "Room", ceilingHeightMm: 3000, outline: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 8000 }, { x: 0, y: 8000 }] }] },
    { type: "place_part", partId: id("rtu"), typeId: id("test:rtu@1"), levelId: ROOF, position: { x: 0, y: 0 }, mark: "RTU-1", partType },
    { type: "create_zone", zoneId: id("z"), name: "Zone", purpose: "thermal", spaceIds: [id("sp")], servedBy: id("rtu") },
    ...more,
  ];
  for (const command of commands) {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
    model = result.model;
  }
  return model;
}

function check(model: ModelState): UnitCoolingCheck {
  const served = unitsServingSpaces(model.elements, new Set(["sp"]))[0];
  if (!served) throw new Error("RTU-1 serves the room");
  return evaluateUnitCoolingLoad(model.elements, { served, spaces: evaluateAnalyticalDesignDaySpaces({ model }).spaces, multiZone: null });
}

it("asks where the return air comes from, then has a coil load once this unit's port is open to the plenum", () => {
  const placed = check(building(rooftopUnit()));
  expect(placed.reason).toBe("Connect the return duct, or mark the return port as open if it takes air from the rooms or the ceiling plenum.");
  expect(placed.roomPeak?.totalW).toBeGreaterThan(0);

  const open = check(building(rooftopUnit(), [OPEN_TO_PLENUM]));
  expect(open.reason).toBeNull();
  expect(open.roomPeak).toEqual(placed.roomPeak);
  expect(open.load).toMatchObject({ supplyCfm: 2000, outdoorAirCfm: 400 });
  expect(open.load?.peak.totalW).toBeGreaterThan(open.roomPeak?.totalW ?? Infinity);
});

it("keeps the room peak but withholds a coil load when another unit supplies outdoor air directly", () => {
  const ordinary = check(building(rooftopUnit(), [OPEN_TO_PLENUM]));
  const separate = check(building(rooftopUnit(), [
    OPEN_TO_PLENUM,
    { type: "place_part", partId: id("oa"), typeId: id("test:rtu@1"), levelId: ROOF, position: { x: 6000, y: 0 }, mark: "VENT-1" },
    { type: "create_zone", zoneId: id("vent"), name: "Fresh air", purpose: "ventilation", spaceIds: [id("sp")], servedBy: id("oa") },
  ]));
  expect(separate.roomPeak).toEqual(ordinary.roomPeak);
  expect(separate).toMatchObject({ load: null, reason: expect.stringContaining("Separate air delivery") });
});

it("has the same coil load with the return ducted to a grille", () => {
  const grille = builtinPartType("builtin:return-grille-24@1");
  if (!grille) throw new Error("The library has a return grille");
  const ducted = check(building(rooftopUnit(), [
    { type: "place_part", partId: id("rg"), typeId: id("test:grille@1"), levelId: id("L1"), position: { x: 4000, y: 0 }, mark: "RG-1", partType: grille.definition },
    {
      type: "route_run", idPrefix: "ra", levelId: id("L1"), domain: "duct", size: { shape: "rect", width: 600, height: 300 }, elevationMm: 2000, insulation: null,
      system: { id: id("sys-ra"), kind: "return_air", name: "Return" }, from: { kind: "part", partId: id("rtu"), connectorId: "return" }, points: [], to: { kind: "part", partId: id("rg"), connectorId: "neck" },
    },
  ]));
  expect(ducted.reason).toBeNull();
  expect(ducted.load?.peak.totalW).toBeCloseTo(check(building(rooftopUnit(), [OPEN_TO_PLENUM])).load?.peak.totalW ?? 0, 6);
});

it("takes a type whose return is always open to the plenum, and refuses a capped port", () => {
  const plenum = rooftopUnit({ ret: { openAsDesigned: true, endType: "mechanical.plenum" } });
  expect(check(building(plenum)).reason).toBeNull();
  const cap = (portId: string): Command => ({ type: "set_parameters", id: "rtu", scope: "instance", connectorDispositions: { [portId]: { status: "capped" } } });
  expect(check(building(plenum, [cap("return")])).load).toBeNull();
  // A capped intake brings in nothing, even with a hood on the type.
  expect(check(building(plenum, [cap("outdoor_air")])).reason).toContain("Verify the outdoor air source");
  // Outdoor air is never taken from a plenum.
  const indoors = rooftopUnit({ outdoor: { openAsDesigned: true, endType: "mechanical.plenum" } });
  expect(check(building(indoors, [OPEN_TO_PLENUM])).reason).toContain("Verify the outdoor air source");
});

it("says when the return airflow is not the supply less the outdoor air", () => {
  expect(check(building(rooftopUnit({ ret: { flow: 2000 } }), [OPEN_TO_PLENUM])).reason).toBe("Correct the return airflow. It must be the supply airflow minus the outdoor airflow.");
});

describe("a return path that forks", () => {
  const link = (linkId: string, from: PartSectionLink["from"], to: PartSectionLink["to"], kind: "flow" | "return" = "return"): PartSectionLink => ({ id: linkId, kind, from, to });
  const toRelief = link("relief", section("return_box"), section("relief_damper"));
  const reliefOut = link("relief_out", section("relief_damper"), port("relief"));
  const reliefPort = duct("relief", "exhaust_air", "out", undefined, { openAsDesigned: true, endType: "mechanical.atmosphere" });
  const forked = (...more: PartSectionLink[]) => check(building(rooftopUnit({ more, ports: [reliefPort] }), [OPEN_TO_PLENUM]));

  const withRelief = (gross: number, relief: number, commands: readonly Command[] = []) =>
    check(building(rooftopUnit({ ret: { flow: gross }, more: [toRelief, reliefOut], ports: [{ ...reliefPort, flow: relief }] }), [OPEN_TO_PLENUM, ...commands]));

  it("subtracts relief from air entering the unit, before adding outdoor air at the coil", () => {
    const plain = check(building(rooftopUnit(), [OPEN_TO_PLENUM])).load;
    expect(plain).not.toBeNull();
    expect(withRelief(2000, 400).load).toEqual({ ...plain, returnAirCfm: 2000, reliefAirCfm: 400 });
    expect(withRelief(1750, 150).load).toEqual({ ...plain, returnAirCfm: 1750, reliefAirCfm: 150 });
    // A relief damper stated as closed is known, unlike one with no airflow.
    expect(withRelief(1600, 0).load).toEqual(plain);
    expect(withRelief(1600, 400)).toMatchObject({ load: null, reason: expect.stringContaining("relief") });
  });

  it("does not guess where an unfinished fork goes or how much air escapes", () => {
    expect(forked(toRelief).load).toBeNull();
    expect(forked(toRelief, reliefOut).load).toBeNull();
    expect(withRelief(2000, 400, [{ type: "set_parameters", id: "rtu", scope: "instance", connectorDispositions: {
      return: { status: "open_as_designed", reason: "Ceiling plenum" }, relief: { status: "capped" },
    } }]).load).toBeNull();
    expect(withRelief(2100, 500).load).toBeNull();
    const wrongPort = { ...reliefPort, systemKind: "outside_air", flow: 400 };
    expect(check(building(rooftopUnit({ ret: { flow: 2000 }, more: [toRelief, reliefOut], ports: [wrongPort] }), [OPEN_TO_PLENUM])).load).toBeNull();
  });

  it.each([
    ["straight to the supply", [link("around", section("return_box"), port("supply"))]],
    ["through another section to the supply", [toRelief, link("around", section("relief_damper"), port("supply"))]],
  ])("refuses return air that goes around the coil %s", (_, more) => {
    expect(forked(...more)).toMatchObject({ load: null, reason: expect.stringContaining("Verify the mixed return") });
  });

  it.each([
    ["the supply", port("supply")],
    ["the coil", section("coil")],
  ])("refuses a branch that goes to relief and also rejoins %s", (_, rejoins) => {
    // In either link order: the relief way out must not hide the way back.
    expect(forked(toRelief, reliefOut, link("back", section("relief_damper"), rejoins))).toMatchObject({ load: null, reason: expect.stringContaining("Verify the mixed return") });
    expect(forked(link("back", section("relief_damper"), rejoins), reliefOut, toRelief)).toMatchObject({ load: null, reason: expect.stringContaining("Verify the mixed return") });
  });

  it("refuses supply air that leaves after the coil", () => {
    expect(forked(link("lost", section("coil"), section("relief_damper"), "flow")).load).toBeNull();
    expect(forked(link("lost", section("coil"), section("relief_damper"), "return")).load).toBeNull();
  });
});

const separateAir = {
  spaceId: "sp", conditionId: "summer", room: { dryBulbC: 24, relativeHumidity: 0.5 },
  destination: "room", primaryDryAirKgPerS: 1, fanHeatW: 150,
  supply: { dryAirKgPerS: 0.2, leaving: { dryBulbC: 17, relativeHumidity: 0.65 } },
} as const satisfies OutdoorAirStudy;

it("attributes dry air, moisture and heat to the actual destination once at every hour", () => {
  const model = building(rooftopUnit());
  const direct = outdoorAirDelivery(model, separateAir);
  const upstream = outdoorAirDelivery(model, { ...separateAir, destination: "return" });
  const raw = outdoorAirDelivery(model, { ...separateAir, supply: { dryAirKgPerS: 0.2, leaving: "untreated" } });
  const room = psychrometricState({ ...separateAir.room, barometricPressurePa: direct.barometricPa });
  expect(direct.rows).toHaveLength(10);
  for (const [i, d] of direct.rows.entries()) {
    const r = upstream.rows[i]!;
    expect(r.spaceLoad).toEqual(d.spaceLoad);
    expect(r.residual).toEqual(r.spaceLoad);
    expect(d.residual.latentW).toBeLessThan(d.spaceLoad.latentW);
    expect(d.residual.sensibleW).toBeLessThan(d.spaceLoad.sensibleW);
    expect(d.inletDryBulbC).toBe(24);
    expect(r.inletDryBulbC).toBeLessThan(24);
    expect(r.inletHumidityRatio).toBeCloseTo(0.8 * room.humidityRatioKgPerKg + 0.2 * d.deliveredHumidityRatio, 10);
    for (const row of [r, d]) {
      expect(row.roomSupplyKgPerS).toBeCloseTo(row.recirculatedKgPerS + row.exhaustKgPerS);
      expect(row.delivery.waterKgPerS + row.upstream.waterKgPerS).toBeCloseTo(0.2 * (row.outdoorHumidityRatio - room.humidityRatioKgPerKg), 10);
      // Independent ASHRAE enthalpy balance at constant dry-air mass.
      const h = (t: number, w: number) => 1006 * t + w * (2501000 + 1860 * t);
      const q = 0.2 * (h(row.outdoorDryBulbC, row.outdoorHumidityRatio) - h(24, room.humidityRatioKgPerKg));
      expect(row.netW).toBeCloseTo(row.spaceLoad.totalW + q + 150, 6);
      expect(row.netW).toBeCloseTo(raw.rows[i]!.coil.totalW, 6);
    }
    expect(d.roomSupplyKgPerS).toBe(1.2);
    expect(r.roomSupplyKgPerS).toBe(1);
    expect(r.recirculatedKgPerS).toBe(0.8);
    expect(r.coil.totalW).toBeCloseTo(d.coil.totalW, 6);
    expect(raw.rows[i]!.upstream.totalW).toBeCloseTo(0);
  }
});

it("finds separate peaks and never substitutes assumed humidity, an hour or a partial model", () => {
  const model = building(rooftopUnit());
  const supply = Array.from({ length: 10 }, (_, i) => ({ hour: 8 + i, dryAirKgPerS: 0.2, leaving: { dryBulbC: i === 1 ? 33 : 17, relativeHumidity: 0.65 } }));
  const result = outdoorAirDelivery(model, { ...separateAir, supply });
  expect(result.coilPeak.hour).toBe(9);
  expect(result.coilPeak.hour).not.toBe(result.upstreamPeak.hour);
  expect(result.netPeak.netW).toBeLessThan(result.coilPeak.coil.totalW + result.upstreamPeak.upstream.totalW);
  expect(() => outdoorAirDelivery(model, { ...separateAir, supply: supply.slice(1) })).toThrow(/one outdoor air state/);
  expect(() => outdoorAirDelivery(model, { ...separateAir, supply: [...supply.slice(1), supply[1]!] })).toThrow(/duplicates/);
  expect(() => outdoorAirDelivery(model, { ...separateAir, destination: "return", supply: { ...separateAir.supply, dryAirKgPerS: 1.1 } })).toThrow(/exceeds/);
  expect(OUTDOOR_AIR_READ.run(model, { ...separateAir, supply: { dryAirKgPerS: 0.2, leaving: { dryBulbC: 17 } } }, WHOLE_MODEL_READ_SCOPE)).toHaveProperty("refused");
  expect(OUTDOOR_AIR_READ.run(model, separateAir)).toHaveProperty("refused");
  expect(OUTDOOR_AIR_READ.run(model, separateAir, { holdsAll: () => true })).toHaveProperty("refused");
  expect(OUTDOOR_AIR_READ.run(model, separateAir, { complete: false, holdsAll: kind => kind !== "space_separator" })).toHaveProperty("refused");
  expect(OUTDOOR_AIR_READ.run(model, separateAir, WHOLE_MODEL_READ_SCOPE)).toHaveProperty("netPeak");
});

it("keeps impossible or overdry air states visible even with positive net cooling", () => {
  const model = building(rooftopUnit());
  const dry = outdoorAirDelivery(model, separateAir);
  expect(dry.rows.some(r => r.coil.totalW > 0 && r.coilWaterKgPerS < 0 && r.warnings.some(w => w.includes("humidification")))).toBe(true);
  const tiny = outdoorAirDelivery(model, { ...separateAir, primaryDryAirKgPerS: 0.001, supply: { dryAirKgPerS: 0.2, leaving: "untreated" } });
  for (const row of tiny.rows) {
    expect(row.offCoil).toBeNull();
    expect(row.warnings).toContain("Airflow too low to carry the moisture load.");
  }
});

it("preserves legacy allowances but counts dry infiltration in an explicit air balance", () => {
  const model = building(rooftopUnit());
  const weather = { id: "dry", label: "Dry", season: "summer", basis: "cooling_dry_bulb", dryBulbC: 35, month: 7, day: 21 } as const;
  const solve = (signedMoistureBalance: boolean, moisture: { wetBulbC?: number; relativeHumidity?: number }) =>
    evaluateAnalyticalDesignDaySpaces({ model, signedMoistureBalance, infiltrationAch: 1, designConditions: [{ ...weather, ...moisture }] }).spaces[0]!.coolingHours[0]!;
  const dry = { relativeHumidity: 0.01 };
  const signed = solve(true, dry);
  const prior = solve(false, dry);
  expect(signed.outdoorAirLatentJPerM3).toBeLessThan(0);
  expect(prior.outdoorAirLatentJPerM3).toBe(0);
  expect(signed.roomLatentW).toBeLessThan(prior.roomLatentW);
  expect(() => solve(true, {})).toThrow(/humidity/);
  expect(() => solve(true, { wetBulbC: 36 })).toThrow(/moisture/);
});

it("limits only derived cool hours to saturation and still rejects impossible design moisture", () => {
  const day = { id: "humid", label: "Humid", season: "summer", basis: "peak_enthalpy", dryBulbC: 31.9, dailyRangeC: 10.3, enthalpyKJPerKg: 79.8 } as const;
  const pressure = 101325;
  const design = resolveDesignHumidityRatio(day, pressure, true);
  const night = coolingDryBulbAtHour(day, 0);
  const saturated = psychrometricState({ dryBulbC: night, relativeHumidity: 1, barometricPressurePa: pressure });
  expect(saturated.humidityRatioKgPerKg).toBeLessThan(design);
  expect(coolingHumidityRatioAtTemperature(design, night, pressure)).toBeCloseTo(saturated.humidityRatioKgPerKg, 12);
  expect(coolingHumidityRatioAtTemperature(design, day.dryBulbC, pressure)).toBe(design);
  expect(() => resolveDesignHumidityRatio({ ...day, enthalpyKJPerKg: 150 }, pressure, true)).toThrow(/saturation/);
});
