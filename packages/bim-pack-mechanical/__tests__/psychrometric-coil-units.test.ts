// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */

import {
  asElementId, asRevision, DEFAULT_SETTINGS, executeCommand, SITE_ID, siteBarometricPressurePa, siteOf, withUpgradePolicy,
  type BimElement, type Command, type ModelState, type PartConnector, type PartSectionLink, type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { evaluateAnalyticalDesignDaySpaces } from "@permitzip/bim-pack-thermal";
import { convert } from "@permitzip/bim-units";
import { renderPsychrometricCoilTable } from "../src/blocks/thermal-loads-table";
import { psychrometricState } from "../src/calc/psychrometrics/engine";
import { unitCoolingLoad, unitsServingSpaces } from "../src/calc/unit-cooling";

const WHEEL: PartTypeDefinition["sections"] = [
  { id: "wheel", name: "Wheel", role: "heat_recovery", params: { sensible_effectiveness: 0.72, latent_effectiveness: 0.65 } },
  { id: "fan", name: "Fan", role: "fan", params: { fan_pressure_rise_pa: 250, fan_total_efficiency: 0.5 } },
];

type Path = "hood" | "intake" | "bare" | "upstream" | "return" | "unbalanced" | "bypass" | "disconnected";
interface Unit { readonly path?: Path; readonly tons?: number; readonly netBtuh?: number; readonly sections?: PartTypeDefinition["sections"] }

/** Two rooms on RTU-1 and a third no unit serves. Rooms named in `loads` have a cooling load saved by the design-day calculation. */
function building(unit: Unit = {}, loads: readonly string[] = ["sp-a", "sp-b"]): ModelState {
  let model: ModelState = { modelId: "coil", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const run = (command: Command): void => {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  };
  const L1 = asElementId("L1");
  const rect = (x: number) => [{ x, y: 0 }, { x: x + 8000, y: 0 }, { x: x + 8000, y: 8000 }, { x, y: 8000 }];
  run({ type: "create_level", levelId: L1, name: "Level 1", elevationMm: 0 });
  run({
    type: "set_site_location",
    location: { latitudeDeg: 37.54, longitudeDeg: -77.436, elevationMm: 50_000, timeZoneOffsetHours: -5, label: "Richmond" },
    designConditions: [
      { id: "summer", label: "Summer", season: "summer", basis: "cooling_dry_bulb", dryBulbC: 35, wetBulbC: 24.4, month: 7, day: 21 },
      { id: "doas", label: "DOAS", season: "summer", basis: "peak_enthalpy", dryBulbC: 32, enthalpyKJPerKg: 80.2, month: 7, day: 21 },
    ],
  });
  run({
    type: "create_space",
    spaces: ["a", "b", "c"].map((id, i) => ({ spaceId: asElementId(`sp-${id}`), levelId: L1, number: `10${i + 1}`, name: `Room ${id.toUpperCase()}`, ceilingHeightMm: 3000, outline: rect(i * 10_000) })),
  });
  const port = (id: string, systemKind: string, flowDirection: "in" | "out", flow: number, open = false): PartConnector => ({
    id, label: id, domain: "duct", systemKind, flowDirection, flow,
    position: [0, 0, 500], direction: [flowDirection === "in" ? -1 : 1, 0, 0],
    shape: "round", diameter: 300, ...(open ? { openAsDesigned: true, endType: "mechanical.atmosphere" } : {}),
  });
  const wheel = unit.sections?.some((s) => s.role === "heat_recovery");
  const connector = (connectorId: string) => ({ kind: "connector" as const, connectorId });
  const section = (sectionId: string) => ({ kind: "section" as const, sectionId });
  const wiring: PartSectionLink[] = [
    { id: "intake", stream: "primary", from: connector("oa"), to: section(wheel ? "wheel" : "coil") },
    { id: "return", stream: "primary", from: connector("ra"), to: section("coil") },
    { id: "deliver", stream: "primary", from: section("coil"), to: connector("sa") },
  ];
  if (wheel) wiring.push(
    { id: "wheel-coil", stream: "primary", from: section("wheel"), to: section("coil") },
    { id: "extract", stream: "exhaust", from: connector("extract"), to: section("wheel") },
    { id: "relief", stream: "exhaust", from: section("wheel"), to: connector("relief") },
  );
  if (unit.path === "bypass") wiring.push({ id: "bypass", kind: "bypass", from: connector("oa"), to: connector("sa") });
  const partType: PartTypeDefinition = {
    familyName: "Rooftop unit", typeName: "RTU", category: "mechanical_equipment",
    typeParams: [
      { name: "supply_cfm", label: "Supply airflow", kind: "number", unit: "cfm" },
      { name: "outdoor_cfm", label: "Outdoor airflow", kind: "number", unit: "cfm" },
      { name: "cooling_tons", label: "Nominal tons", kind: "number", unit: "none" },
      { name: "cooling_capacity_btuh", label: "Net capacity", kind: "number", unit: "btuh" },
    ],
    typeValues: { supply_cfm: 2000, outdoor_cfm: 400, ...(unit.tons ? { cooling_tons: unit.tons } : {}), ...(unit.netBtuh ? { cooling_capacity_btuh: unit.netBtuh } : {}) },
    instanceParams: [], geometry: [{ kind: "box", center: [0, 0, 500], size: [1000, 1000, 1000] }], connectors: [
      port("oa", "outside_air", "in", 400, unit.path !== "disconnected" && unit.path !== "upstream" && unit.path !== "hood"),
      port("sa", "supply_air", "out", 2000),
      port("ra", "return_air", "in", 1600, unit.path !== "return"),
      ...(wheel ? [port("extract", "exhaust_air", "in", unit.path === "unbalanced" ? 250 : 400), port("relief", "exhaust_air", "out", 400, true)] : []),
    ],
    symbol: [{ kind: "rect", center: [0, 0], size: [1000, 1000] }], tagFields: [], source: { kind: "builtin", libraryVersion: "test" },
    sections: [{ id: "coil", name: "Cooling coil", role: "cooling_coil" }, ...(unit.sections ?? [])],
    sectionLinks: unit.path === "bare" ? [] : wiring,
  };
  run({ type: "place_part", partId: asElementId("rtu"), typeId: asElementId("test:rtu@1"), levelId: L1, position: { x: 0, y: 20_000 }, mark: "RTU-1", partType });
  const join = (name: string, system: string, category: "air_terminal" | "mechanical_equipment") => {
    const id = asElementId("feed-" + name);
    run({ type: "place_part", partId: id, typeId: asElementId("test:" + id + "@1"), levelId: L1, position: { x: 0, y: 20_000 }, mark: id, partType: {
      familyName: "Air source", typeName: id, category, typeParams: [], typeValues: {}, instanceParams: [],
      geometry: partType.geometry, symbol: partType.symbol, tagFields: [], source: partType.source,
      connectors: [port("outlet", system, "out", 400), ...(unit.path === "hood" ? [port("mouth", "outside_air", "in", 400, true)] : [])],
    } });
    run({ type: "join_parts", a: { elementId: asElementId("rtu"), port: name }, b: { elementId: id, port: "outlet" } });
  };
  if (unit.path === "hood") join("oa", "outside_air", "air_terminal");
  if (wheel) join("extract", "exhaust_air", "air_terminal");
  if (unit.path === "upstream") join("oa", "outside_air", "mechanical_equipment");
  if (unit.path === "return") join("ra", "return_air", "mechanical_equipment");
  run({ type: "create_zone", zoneId: asElementId("z"), name: "East and west", purpose: "thermal", spaceIds: [asElementId("sp-a"), asElementId("sp-b")], servedBy: asElementId("rtu") });
  if (loads.length > 0) {
    run({
      type: "create_load",
      loads: loads.map((id) => ({
        id: asElementId(`lp-${id}`), anchor: { kind: "space", id: asElementId(id) }, basis: "calc", source: { kind: "calc", ref: "thermal:energyplus_analytical:t" },
        values: { cfm: 500, custom: [
          { name: "hvac.cooling_sensible", value: 3000, unit: "W", add: "sum" },
          { name: "hvac.cooling_latent", value: 500, unit: "W", add: "sum" },
          { name: "hvac.cooling_total", value: 3500, unit: "W", add: "sum" },
        ] },
      })),
    });
  }
  return model;
}

const render = (model: ModelState, unitSystem: "metric" | "imperial" = "imperial") =>
  renderPsychrometricCoilTable({ elements: model.elements, settings: { ...model.settings, unitSystem } });
const load = (model: ModelState) => {
  const served = unitsServingSpaces(model.elements, new Set(["sp-a", "sp-b"]))[0];
  if (!served) throw new Error("RTU-1 serves two rooms");
  const result = unitCoolingLoad(model.elements, { served, spaces: evaluateAnalyticalDesignDaySpaces({ model }).spaces, multiZone: null });
  if (!result) throw new Error("RTU-1 has worked rooms");
  return result;
};

it("prints a state per site condition and no coil load when no unit serves a room", () => {
  const { elements } = building();
  const none = render({ ...building(), elements: Object.fromEntries(Object.entries(elements).filter(([, el]: [string, BimElement]) => el.kind !== "zone")) });
  expect(none.text).toContain("DB (°F) | WB (°F) | DP (°F) | W (gr/lb) | h (Btu/lb)");
  expect(none.text).not.toContain("Coil Total Load");
  expect(none.text).toContain("CAN'T CHECK: no unit serves");
  expect(none.unresolved).toContain("hvac_unit");
});

it("uses the SI state datum and SI loads, with the same load in either system", () => {
  const model = building({ tons: 10 });
  const ip = render(model).text;
  const si = render(model, "metric").text;
  // A direct conversion of the 0 °F datum would give about 98 kJ/kg instead of the authored 80.2.
  expect(si).toMatch(/^OA — Peak Enthalpy \(DOAS\) \| DOAS \| 32\.0 .* \| 80\.2$/m);
  expect(si).toContain("ASHRAE SI datum at 0 °C");
  expect(si).toContain("23.9°C / 50% RH assumed");
  expect(si).toContain("Outdoor Air | 189 / 944 | L/s");
  expect(si).not.toMatch(/°F|gr\/lb|Btu|CFM|tons?\b|lb\/h/);
  const kw = Number(si.match(/^Coil Total Load \| ([\d.]+) \| kW/m)?.[1]);
  const btuh = Number(ip.match(/^Coil Total Load \| ([\d,]+) \| Btu\/h/m)?.[1]?.replaceAll(",", ""));
  expect(kw).toBeCloseTo(convert(btuh, "Btu/h", "W") / 1000, 1);
});

it("retains separate trial coils at connected flows without adding either to the routed peak", () => {
  const model = building({ sections: WHEEL });
  const { text } = render(model, "metric");
  const row = (title: string) => Number(text.split("\n").find(line => line.startsWith(title + " | "))?.split(" | ")[1]);
  expect(text).toContain("RTU-1 connected OA / supply | 189 / 944 | L/s");
  expect(text).toContain("20% OA (189 L/s) / 80% RA");
  expect(text).toContain("Trial only. No fan heat. Do not add to coil.");
  expect(text).toContain("189 L/s OA only • Do not add to coil");
  expect(text.indexOf("Coil Total Load")).toBeLessThan(text.indexOf("HYPOTHETICAL COIL"));
  expect(text.match(/^Result:/gm)).toHaveLength(1);
  expect(row("Coil Total Load")).toBeCloseTo(load(model).peak.totalW / 1000, 2);

  // Independent dry-air balance. The room sum is only 1,000 cfm.
  const barometricPressurePa = siteBarometricPressurePa(siteOf(model));
  const oa = psychrometricState({ dryBulbC: 35, wetBulbC: 24.4, barometricPressurePa });
  const outsideOnly = psychrometricState({ dryBulbC: 32, enthalpyKJPerKg: 80.2, barometricPressurePa });
  const ra = psychrometricState({ dryBulbC: convert(75, "degF", "degC"), relativeHumidity: 0.5, barometricPressurePa });
  const la = psychrometricState({ dryBulbC: convert(55, "degF", "degC"), relativeHumidity: 0.95, barometricPressurePa });
  const kW = (from: typeof oa, cfm: number) =>
    convert(cfm, "cfm", "m3/s") / from.specificVolumeM3PerKg * (from.enthalpyKJPerKg - la.enthalpyKJPerKg);
  expect(row("Scenario total")).toBeCloseTo(kW(oa, 400) + kW(ra, 1600), 2);
  expect(row("DOAS alternate")).toBeCloseTo(kW(outsideOnly, 400), 2);
});

it("can compare verified connector flows without inventing absent room airflow", () => {
  const model = building();
  const lp = model.elements["lp-sp-a"];
  if (lp?.kind !== "load_point") throw new Error("Missing load");
  const noRoomFlow = { ...lp, values: { custom: lp.values.custom } };
  const { text } = render({ ...model, elements: { ...model.elements, [lp.id]: noRoomFlow } });
  expect(text).toContain("RTU-1 connected OA / supply | 400 / 2,000 | CFM");
  expect(text).toContain("MA→LA @ 2,000 CFM");
  expect(text).not.toContain("Room sum / Scheduled");
});

it("uses the controlling outdoor datum and refuses unverified alternative moisture", () => {
  const model = building();
  const site = model.elements[SITE_ID];
  if (site?.kind !== "site") throw new Error("Missing site");
  const alternate = (enthalpyKJPerKg?: number, wetBulbC?: number) => render({
    ...model,
    elements: { ...model.elements, [SITE_ID]: {
      ...site, designConditions: site.designConditions?.map(day => day.id === "doas"
        ? { ...day, enthalpyKJPerKg, wetBulbC } : day),
    } },
  }, "metric").text;
  expect(alternate(80.2, 20)).toMatch(/^OA — Peak Enthalpy \(DOAS\) .* \| 80\.2$/m);
  for (const text of [alternate(), alternate(200)]) {
    expect(text).toContain("DOAS alternate | — | kW | Verify alternate outdoor moisture");
    expect(text).not.toContain("OA only");
    expect(text).not.toContain("Coil Total Load");
    expect(text).toContain("Specify outdoor temperature and humidity");
  }
});

it.each([10, 1])("keeps the %i-ton nominal rating as reference only in either system", (tons) => {
  const model = building({ tons });
  expect(render(model).text).toContain(`Nameplate | ${tons}.00 | tons | Nominal`);
  expect(render(model, "metric").text).toContain(`Nameplate | ${tons === 10 ? "35.17" : "3.52"} | kW | Nominal`);
  expect(render(model).text).not.toMatch(/(PASS|FAIL): RTU-1 .*rated/);
});

it("follows a connected outdoor air terminal through the coil, independently of the ventilation target", () => {
  const model = building({ path: "hood" });
  const block = render(model);
  expect(block.dependsOn).toContain("feed-oa");
  expect(block.text).toContain("Coil Total Load");
  expect(load(model).outdoorAirCfm).toBe(400);
  expect(load(model).peak.totalW).toBeCloseTo(load(building()).peak.totalW, 6);
});

it.each(["bare", "disconnected", "bypass", "upstream", "return", "unbalanced"] as const)(
  "retains the rooms and refuses an unsupported %s air path", (path) => {
    const model = building({ path, tons: 10, ...(path === "unbalanced" ? { sections: WHEEL } : {}) });
    const block = render(model);
    expect(block.unresolved).toContain("hvac_unit.air_path");
    expect(block.text).toContain("Rooms at one hour");
    expect(block.text).toContain("CAN'T CHECK: RTU-1");
    expect(block.text).not.toMatch(/Coil Total Load|PASS:|Nameplate|recovered/);
  },
);

it("does not put the whole load or raw outdoor air on two units sharing a room", () => {
  const model = building({ tons: 10 });
  const zone = model.elements.z;
  const rtu = model.elements.rtu;
  if (zone?.kind !== "zone" || rtu?.kind !== "part") throw new Error("Missing unit or zone");
  const other = { ...rtu, id: asElementId("outside"), mark: "V-1" };
  const ventilation = { ...zone, purpose: "ventilation" as const, id: asElementId("ventilation"), servedBy: other.id };
  const block = render({ ...model, elements: { ...model.elements, outside: other, ventilation } });
  expect(block.text).toContain("CAN'T CHECK: V-1");
  expect(block.text).toContain("CAN'T CHECK: RTU-1");
  expect(block.text).not.toMatch(/Coil Total Load|PASS:/);
});

it("does not check a unit until every room on it has a cooling load", () => {
  const partial = render(building({ tons: 1 }, ["sp-a"]));
  expect(partial.text).toContain("CAN'T CHECK: the capacity of RTU-1: not every room served has a cooling load");
  expect(partial.text).not.toMatch(/tons rated/);
  expect(partial.unresolved).toContain("hvac_loads");
});

it("names a loaded room that no unit serves", () => {
  expect(render(building({ tons: 10 }, ["sp-a", "sp-b", "sp-c"])).text).toMatch(/CAN'T CHECK: no unit serves .*103/);
});

it("reports net rating separately from project fan heat", () => {
  const { ratedW, ratedFrom, peak } = load(building({ tons: 6, netBtuh: 70_000, sections: WHEEL }));
  expect(ratedFrom).toBe("net_rating");
  // 2,000 cfm = 0.9439 m³/s × 250 Pa ÷ 0.5 = 472 W. 70,000 Btu/h = 20,515 W.
  expect(peak.fanHeatW).toBeCloseTo(472, 0);
  expect(ratedW).toBeCloseTo(20_515, 0);
  expect(load(building({ tons: 6 })).ratedW).toBeCloseTo(6 * 3516.85, 0);
  expect(load(building()).ratedW).toBeNull();
});

it("reads the recovery wheel and the fan from the unit's sections", () => {
  const plain = load(building({ sections: WHEEL?.slice(1) }));
  const wheel = load(building({ sections: WHEEL }));
  expect(plain.recovery).toBeNull();
  expect(wheel.recovery).toEqual({ sensible: 0.72, latent: 0.65 });
  expect(wheel.fanAssumed).toBe(false);
  expect(wheel.peak.totalW).toBeLessThan(plain.peak.totalW);
  expect(load(building()).fanAssumed).toBe(true);
  expect(render(building({ tons: 10, sections: WHEEL })).text).toContain("(65% recovered)");
});

function designDay(): ModelState {
  const empty: ModelState = { modelId: "coil", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const result = withUpgradePolicy(() => true, () => executeCommand(empty, {
    type: "set_site_location",
    location: { latitudeDeg: 37.54, longitudeDeg: -77.436, elevationMm: 50000, timeZoneOffsetHours: -5, label: "Richmond" },
    designConditions: [
      { id: "summer", label: "Summer", season: "summer", basis: "cooling_dry_bulb", dryBulbC: 35, wetBulbC: 24.4, month: 7, day: 21 },
      { id: "doas", label: "DOAS", season: "summer", basis: "peak_enthalpy", dryBulbC: 32.2, enthalpyKJPerKg: 92, month: 7, day: 21 },
    ],
  }));
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}

function renderTrial(model: ModelState, unitSystem: "metric" | "imperial") {
  return renderPsychrometricCoilTable({ elements: model.elements, settings: { ...model.settings, unitSystem } });
}

function served(values: Record<string, number>): ModelState {
  let model = designDay();
  const levelId = asElementId("L1"), spaceId = asElementId("room"), id = asElementId("unit");
  const run = (command: Parameters<typeof executeCommand>[1]) => {
    const res = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!res.ok) throw new Error(res.error.message);
    model = res.model;
  };
  run({ type: "create_level", levelId, name: "Level 1", elevationMm: 0 });
  run({ type: "create_space", spaces: [{
    spaceId, levelId, number: "101", name: "Studio", ceilingHeightMm: 3000,
    outline: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 8000 }, { x: 0, y: 8000 }],
  }] });
  run({ type: "create_load", loads: [{
    id: asElementId("air"), anchor: { kind: "space", id: spaceId }, basis: "lump",
    values: { custom: [{ name: "hvac.supply_airflow", value: 2000, unit: "cfm", add: "sum" }] },
  }] });
  const unit: BimElement = {
    id, kind: "part", version: 1, authoredRev: {}, typeId: asElementId("rtu-type"), levelId,
    position: { x: 0, y: 0 }, offsetMm: 0, rotationDeg: 0, mark: "RTU-1", values,
  };
  const zone: BimElement = { id: asElementId("zone"), kind: "zone", version: 1, authoredRev: {}, name: "Zone", purpose: "thermal", spaceIds: [spaceId], servedBy: id };
  return { ...model, elements: { ...model.elements, [id]: unit, [zone.id]: zone } };
}

it("prints site states alone without inventing a mixing scenario", () => {
  const block = renderTrial(designDay(), "imperial");
  expect(block.text).toContain("Summer");
  expect(block.text).toContain("Scenario total | —");
  expect(block.text).not.toMatch(/MA→LA|Mixed Air|2,000 CFM|DOAS alternate|PASS:|FAIL:/);
});

it("uses the SI state datum, dry-air mass flow and SI loads while leaving imperial coil values intact", () => {
  const model = served({ supply_cfm: 2000, outdoor_cfm: 400 });
  const ip = renderTrial(model, "imperial");
  const si = renderTrial(model, "metric");
  expect(renderPsychrometricCoilTable({ elements: model.elements })).toEqual(ip);
  expect(si.dependsOn).toEqual(ip.dependsOn);
  expect(si.unresolved).toEqual(ip.unresolved);
  expect(ip.text).toContain("DB (°F) | WB (°F) | DP (°F) | W (gr/lb) | h (Btu/lb)");
  expect(ip.text).toContain("75°F / 50% RH assumed");
  expect(ip.text).toContain("MA→LA @ 2,000 CFM");
  expect(ip.text).toContain("tons (1.08→");
  expect(si.text).toContain("DB (°C) | WB (°C) | DP (°C) | W (g/kg) | h (kJ/kg)");
  expect(si.text).toContain("ASHRAE SI datum at 0 °C");
  // A direct conversion of the 0 °F datum would give ~110 kJ/kg instead of the authored 92.
  expect(si.text).toMatch(/^OA — Peak Enthalpy \(DOAS\) \| DOAS \| 32\.2 .* \| 92\.0$/m);
  expect(si.text).toContain("23.9°C / 50% RH assumed");
  expect(si.text).toContain("MA→LA @ 944 L/s");
  expect(si.text).toContain("189 L/s OA");
  expect(si.text).toMatch(/Condensate [\d.]+ kg\/h/);
  expect(si.text).not.toMatch(/°F|gr\/lb|Btu|CFM|tons?|lb\/h/);
  const total = si.text.match(/^Scenario total \| ([\d.]+) \| kW \| ([\d.]+) kg\/s × ([\d.]+) kJ\/kg$/m);
  expect(total).not.toBeNull();
  const kw = Number(total?.[1]);
  expect(Math.abs(kw - Number(total?.[2]) * Number(total?.[3]))).toBeLessThan(0.025);
  const btuh = ip.text.match(/^Scenario total \| ([\d,]+) \| Btu\/h/m)?.[1];
  expect(kw).toBeCloseTo(Number(btuh?.replaceAll(",", "")) * 0.000293071, 1);
});

it.each([1, 10])("never turns a mixed-air illustration into a verdict on a %i-ton unit", (cooling_tons) => {
  const model = served({ cooling_tons, outdoor_cfm: 400, supply_cfm: 2000 });
  for (const system of ["metric", "imperial"] as const) {
    const { text } = renderTrial(model, system);
    expect(text).toContain("HYPOTHETICAL COIL");
    expect(text).toContain("Do not add to coil");
    expect(text).not.toMatch(/PASS:|FAIL:|MEETS|EXCEEDS|reserve|Capacity Check/);
  }
});

it("holds absent or impossible schedules without assuming a fraction, minimum, maximum or clipped OA", () => {
  const cases: Record<string, number>[] = [
    { supply_cfm: 2000, min_oa_cfm: 400 },
    { max_cfm: 2000, outdoor_cfm: 400 },
    { supply_cfm: 2000, outdoor_cfm: -1 },
    { supply_cfm: 2000, outdoor_cfm: 400, min_oa_cfm: 600 },
    { supply_cfm: 1000, outdoor_cfm: 1500 },
    { supply_cfm: 3000, outdoor_cfm: 2500 },
  ];
  for (const values of cases) {
    const block = renderTrial(served(values), "imperial");
    expect(block.unresolved).toContain("hvac_loads.supply_airflow");
    expect(block.text).toContain("Verify scheduled supply and outdoor air");
    expect(block.text).not.toMatch(/DOAS alternate|Mixed Air|MA→LA/);
  }
});

it("accepts an explicit zero outdoor air scenario with no implied DOAS", () => {
  const { text } = renderTrial(served({ supply_cfm: 2000, oa_cfm: 0 }), "imperial");
  expect(text).toContain("0% OA (0 CFM) / 100% RA");
  expect(text).not.toContain("DOAS alternate");
});
