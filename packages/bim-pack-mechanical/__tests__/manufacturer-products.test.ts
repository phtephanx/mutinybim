/** @jest-environment node */
import {
  DEFAULT_SETTINGS, SERVICES_REGISTRY_FEATURE, builtinPartTypes, executeCommand,
  materialOf, partClearances, partTypeDefinitionSchema, partTypeImportReport, partTypeIssues,
  resolveConnectors, resolveGeometry, validateModel, withUpgradePolicy,
  type Command, type ModelState,
} from "@permitzip/bim-kernel";
import { mechanicalStarterTypes } from "../src/library/mechanical";

const products = mechanicalStarterTypes("1.0.0").filter(e => e.definition.typeValues.reference_type);
function product(reference: string) {
  const entry = products.find(e => e.definition.typeValues.reference_type === "builtin:" + reference);
  if (!entry) throw new Error("No product for " + reference);
  return entry;
}

it("registers distinct manufacturer options alongside the original mechanical library", () => {
  const registered = new Set(builtinPartTypes().map(t => t.id));
  expect(new Set(products.map(p => p.id)).size).toBe(14);
  for (const { id, definition: d } of products) {
    expect(registered.has(id)).toBe(true);
    expect(registered.has(String(d.typeValues.reference_type))).toBe(true);
    expect(d.typeValues.cut_sheet).toMatch(/^https:.*\.pdf$/i);
    for (const g of d.geometry) expect(g.material && materialOf(g.material)).toBeTruthy();
    const driver = d.typeValues.size_parameter;
    const options = driver ? String(d.typeValues.size_options_mm).split(",").map(Number) : [0];
    if (driver) expect(options).toContain(d.typeValues[String(driver)]);
    for (const mm of options) {
      const def = driver ? { ...d, typeValues: { ...d.typeValues, [String(driver)]: mm } } : d;
      partTypeDefinitionSchema.parse(def);
      expect(partTypeIssues(def)).toEqual([]);
      expect(partTypeImportReport(def).problems).toEqual([]);
      if (driver) {
        expect(resolveConnectors(def).find(c => c.shape === "round")?.diameter).toBeCloseTo(mm);
        const collar = resolveGeometry(def).find(s => s.kind === "cylinder");
        expect(collar?.kind === "cylinder" && collar.radius * 2).toBeCloseTo(mm - 25.4 / 8);
      }
    }
  }
});

it("ties reheat power and fan currents to the electrical loads", () => {
  const terminal = product("vav-8@2").definition;
  expect(resolveConnectors(terminal, { heater_kw: 4 }).find(c => c.id === "power")).toMatchObject({ flow: 4000, voltage: 277, poles: 1 });
  const fan = resolveConnectors(product("inline-fan-10@1").definition);
  expect(fan.find(c => c.id === "power")?.flow).toBeCloseTo(120 * 1.96);
  expect(fan.find(c => c.id === "inlet")?.flow).toBe(589);
});

it("coordinates downflow ductwork and both pipe branches on the Carrier curb", () => {
  const { id, definition } = product("rtu-5-ton@3");
  expect(resolveConnectors(definition).map(c => c.systemKind).sort()).toEqual([
    "supply_air", "return_air", "outside_air", "exhaust_air", "natural_gas", "condensate",
    "mechanical.flue", "mechanical.combustion_air", "power", "electrical.controls",
  ].sort());
  let m: ModelState = { modelId: "manufacturer", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  function run(command: Command) {
    const result = withUpgradePolicy(f => f === SERVICES_REGISTRY_FEATURE, () => executeCommand(m, command));
    if (!result.ok) throw new Error(result.error.message);
    m = result.model;
  }
  const levelId = "roof";
  run({ type: "create_level", levelId, name: "Roof", elevationMm: 0 });
  run({ type: "place_part", levelId, typeId: id, partId: "rtu", partType: definition, position: { x: 0, y: 0 }, offsetMm: 0 });
  const rooftop = m.elements.rtu;
  if (rooftop?.kind !== "part") throw new Error("Missing rooftop unit");
  const zones = partClearances(m, rooftop);
  expect(zones).toHaveLength(5);
  const front = zones.find(z => z.id === "front_access");
  expect(front && front.max[1] - front.min[1]).toBeCloseTo(1219);
  for (const route of [
    { port: "supply", kind: "supply_air", domain: "duct", size: { shape: "rect", width: 307, height: 451 }, x: 710, y: -209.5, z: -900, dx: 3000, dy: 0 },
    { port: "return", kind: "return_air", domain: "duct", size: { shape: "rect", width: 652, height: 277 }, x: 537.5, y: 293.5, z: -900, dx: -3000, dy: 0 },
    { port: "gas", kind: "natural_gas", domain: "pipe", size: { shape: "pipe", material: "steel", nominalMm: 12.7 }, x: -178.5, y: -597, z: 214, dx: 0, dy: -900 },
    { port: "condensate", kind: "condensate", domain: "pipe", size: { shape: "pipe", material: "pvc", nominalMm: 19.05 }, x: 952.5, y: 89, z: 177, dx: 900, dy: 0 },
  ] as const) {
    const { port, kind, domain, size, x, y, z, dx, dy } = route;
    run({
      type: "route_run", levelId, idPrefix: port, domain, size, elevationMm: z,
      system: { id: "sys-" + port, kind, name: port },
      points: [{ x, y }, { x: x + dx, y: y + dy }],
      from: { kind: "part", partId: "rtu", connectorId: port },
    });
    expect(m.elements[port + "-s1"]).toMatchObject({
      start: { x, y, z: domain === "duct" ? 0 : z },
      links: { start: { elementId: "rtu", port } },
    });
  }
  expect(validateModel(m)).toEqual([]);
});
