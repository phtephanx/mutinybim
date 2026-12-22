/** @jest-environment node */
import {
  DEFAULT_SETTINGS, PARTS_CONNECTOR_VALUES_FEATURE, SERVICES_REGISTRY_FEATURE, builtinPartTypes, executeCommand, materialOf,
  partTypeDefinitionSchema, partTypeImportReport, partTypeIssues, resolveConnectors,
  resolveGeometry, serviceById, validateModel, withUpgradePolicy, type ModelState,
} from "@permitzip/bim-kernel";
import { LANDSCAPE_PART_TYPE_ID } from "@permitzip/bim-pack-civil";

const entries = builtinPartTypes();
const products = entries.filter(e => e.definition.typeValues.reference_type);

test("manufacturer options retain the original library type and use distinct, traceable IDs", () => {
  const ids = new Set(entries.map(e => e.id));
  expect(ids.size).toBe(entries.length);
  expect(products.length).toBeGreaterThanOrEqual(109);
  for (const { id, definition: d } of products) {
    const v = d.typeValues;
    expect(v.reference_type).not.toEqual(id);
    expect(ids.has(String(v.reference_type))).toBe(true);
    expect(v.cut_sheet).toMatch(/^https:\/\//);
    expect(v.reference_notes).toBeTruthy();
    expect(materialOf(String(v.material_id))).toBeTruthy();
  }
});

test.each(products)("resolves and places $id with its registered services", ({ id, definition }) => {
  const { typeValues: v } = definition;
  const driver = String(v.size_parameter ?? "");
  const sizes = driver ? String(v.size_options_mm).split(",").map(Number) : [0];
  const schedule = v.connection_types_by_size ? String(v.connection_types_by_size).split(",") : [];
  if (schedule.length) expect(schedule).toHaveLength(sizes.length);
  for (const [i, size] of sizes.entries()) {
    const d = driver ? { ...definition, typeValues: {
      ...v, [driver]: size, ...(schedule[i] ? { default_connection_type: schedule[i]! } : {}),
    } } : definition;
    partTypeDefinitionSchema.parse(d);
    expect(partTypeIssues(d)).toEqual([]);
    expect(partTypeImportReport(d).problems).toEqual([]);
    const solids = resolveGeometry(d);
    expect(solids.length).toBeGreaterThan(1);
    for (const solid of solids) expect(solid.material && materialOf(solid.material)).toBeTruthy();
    const ports = resolveConnectors(d);
    expect(ports.length).toBeGreaterThan(0);
    for (const [index, port] of ports.entries()) {
      expect(serviceById(port.systemKind)?.connector).toBe(port.domain);
      expect(["in", "out", "bidirectional"]).toContain(port.flowDirection);
      expect(port.flowDirection).toBe(d.connectors[index]?.flowDirection);
    }
    const model: ModelState = { modelId: "catalog", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    const level = executeCommand(model, { type: "create_level", levelId: "l1", name: "Ground", elevationMm: 0 });
    if (!level.ok) throw new Error(level.error.message);
    const result = withUpgradePolicy(f => f === SERVICES_REGISTRY_FEATURE || (f === PARTS_CONNECTOR_VALUES_FEATURE && d.connectors.some(c => c.values !== undefined)), () => executeCommand(level.model, {
      type: "place_part", levelId: "l1", typeId: id, partId: "item", partType: d, position: { x: 0, y: 0 }, offsetMm: 0,
    }));
    if (!result.ok) throw new Error(result.error.message);
    expect(validateModel(result.model)).toEqual([]);
  }
});

test("the 480Y/277 V starter has a matching three-phase diesel option and distinct alternatives", () => {
  const options = products.filter(row => row.definition.typeValues.reference_type === "builtin:generator-150kw-480@1");
  const gen = options.find(row => row.definition.typeValues.model_number === "C150D6D B943-2 · 480 V diesel")!.definition;
  expect(options.map(row => row.definition.typeValues)).toEqual(expect.arrayContaining([
    expect.objectContaining({ voltage: 240, phases: "1", fuel: "Diesel" }),
    expect.objectContaining({ voltage: 480, phases: "3", fuel: "Natural gas" }),
  ]));
  expect(gen.typeValues).toMatchObject({
    kw: 150, kva: 187.5, voltage: 480, phases: "3", fuel: "Diesel",
    width: 2868, depth: 1016, height: 1405, wet_mass_kg: 1390,
    standby_us_gph: 11.7, max_fuel_flow_us_gph: 27,
  });
  // A060C858 measures stub-ups from the left skid end, the exhaust from the right.
  for (const [fuel, breaker] of [[1357, 261], [1403, 658], [1449, 1055]] as const) {
    const d = { ...gen, typeValues: { ...gen.typeValues, fuel_entry_mm: fuel, breaker_entry_mm: breaker } };
    expect(partTypeImportReport(d).problems).toEqual([]);
    const ports = Object.fromEntries(resolveConnectors(d).map(p => [p.id, p]));
    expect(ports.output).toMatchObject({ voltage: 480, poles: 3, flowDirection: "out", position: [breaker - 1434, -390, 0] });
    expect(ports.heater).toMatchObject({ voltage: 120, flowDirection: "in" });
    expect(ports.diesel).toMatchObject({ diameter: 6.35, flowDirection: "in", position: [fuel - 1474, 218, 0] });
    expect(ports.return).toMatchObject({ diameter: 6.35, flowDirection: "out", position: [fuel - 1394, 218, 0] });
    expect(ports.exhaust).toMatchObject({ diameter: 76.2, endType: "mechanical.threaded_flue", flow: 1258, position: [639, 218, 1275] });
    expect(ports.intake).toMatchObject({ flowDirection: "in", flow: 522 });
    expect(ports.radiator).toMatchObject({ flowDirection: "out", flow: 10800 });
  }
});

/**
 * Generic small air terminals (small diffusers, sidewall registers, return
 * filter grilles, wall caps and intake hoods) that have no sourced product
 * option yet. A product option needs a manufacturer's cut sheet; none is
 * invented here. Remove an id when its product lands: the test below fails
 * while a listed id is already covered.
 */
const AWAITING_PRODUCT = new Set([
  "builtin:supply-diffuser-10@1",
  "builtin:supply-diffuser-12@1",
  "builtin:sidewall-register-10x6@1",
  "builtin:sidewall-register-14x6@1",
  "builtin:return-filter-grille-14@1",
  "builtin:return-filter-grille-16@1",
  "builtin:return-filter-grille-20@1",
  "builtin:wall-cap-4@1",
  "builtin:wall-cap-6@1",
  "builtin:dryer-wall-cap-4@1",
  "builtin:intake-hood-6@1",
  "builtin:intake-hood-8@1",
]);

/**
 * The Civil landscape library is not bought off a cut sheet: a plant is
 * specified by its species (its botanical name), and the site furnishings,
 * scale figures and accent lights are generic visual parts with no
 * connectors. None takes a manufacturer product option.
 */
const LANDSCAPE = new Set<string>(Object.values(LANDSCAPE_PART_TYPE_ID));

test("every starter has a documented product choice and explicit connector flow", () => {
  const covered = new Set(products.map(row => row.definition.typeValues.reference_type));
  const starters = entries.filter(row => !row.definition.typeValues.reference_type);
  expect(starters.filter(row => !covered.has(row.id) && !AWAITING_PRODUCT.has(row.id) && !LANDSCAPE.has(row.id)).map(row => row.id)).toEqual([]);
  // A landscape type has no product option and no connector; each plant names its species.
  const landscape = starters.filter(row => LANDSCAPE.has(row.id));
  expect(landscape).toHaveLength(LANDSCAPE.size);
  expect(landscape.filter(row => covered.has(row.id) || row.definition.connectors.length > 0).map(row => row.id)).toEqual([]);
  expect(landscape.filter(row => row.definition.typeValues.plant_category && !row.definition.typeValues.botanical_name).map(row => row.id)).toEqual([]);
  // The waiting list only shrinks: each id is still a starter and still has no product.
  expect([...AWAITING_PRODUCT].filter(id => covered.has(id) || !starters.some(row => row.id === id))).toEqual([]);
  expect(starters.flatMap(row => resolveConnectors(row.definition)
    .filter(port => !port.flowDirection).map(port => row.id + "/" + port.id))).toEqual([]);
});

test("fire alarm options retain starter roles and only advertise their wired circuit types", () => {
  for (const [model, role, circuits, ports] of [
    ["AFC-50", "panel", undefined, ["slc", "nac1", "nac2"]],
    ["PAD300-PD", "smoke_detector", "SLC", ["in"]],
    ["PAD100-PSDA", "pull_station", "SLC", ["in"]],
    ["PE-HSR", "horn_strobe", "NAC", ["in"]],
  ] as const) {
    const d = products.find(row => row.definition.typeValues.model_number === model)!.definition;
    const base = entries.find(row => row.id === d.typeValues.reference_type)!.definition;
    expect(d.typeValues.fire_alarm_role).toBe(role);
    expect(base.typeValues.fire_alarm_role).toBe(role);
    expect(base.typeValues.manufacturer).toBeUndefined();
    expect(d.typeValues.fire_alarm_circuit_types).toBe(circuits);
    expect(resolveConnectors(d).map(c => [c.systemKind, c.id])).toEqual(ports.map(id => ["fire_alarm", id]));
  }
});
