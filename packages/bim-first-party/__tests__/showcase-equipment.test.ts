/** @jest-environment node */
import { localBounds, materialOf, partTypeDefinitionSchema, partTypeImportReport, partTypeIssues, resolveConnectors, resolveGeometry } from "@permitzip/bim-kernel";
import { SHOWCASE_WORKTABLE, SHOWCASE_CONF_TABLE, SHOWCASE_CAFE_ISLAND, SHOWCASE_LOUNGE_SOFA, SHOWCASE_LOUNGE_ARMCHAIR, SHOWCASE_COFFEE_TABLE, SHOWCASE_OLIVE_TREE, SHOWCASE_VANITY_DUAL, SHOWCASE_KITCHENETTE_COUNTER, SHOWCASE_LAV_UNDERMOUNT, SHOWCASE_SINK_KITCHENETTE, SHOWCASE_TROFFER_2X4, SHOWCASE_DOWNLIGHT_6, SHOWCASE_ROOF_DOWNLIGHT, SHOWCASE_EXTERIOR_SCONCE, SHOWCASE_BALCONY_SCONCE } from "../src/seed/showcase-parts";
import { DC_NOC_CONSOLE, DC_ARCH_LOUVER_SCREEN, DC_ARCH_MONUMENT_SIGN, DC_GENERATOR_2MW, DC_SWITCHBOARD_4000A, DC_UPS_1000KVA, DC_BATTERY_RACK, DC_TRANSFORMER_2500KVA } from "../src/seed/showcase-data-hall-parts";
import { siteLight } from "../src/seed/showcase-lighting";

const types = [
  SHOWCASE_VANITY_DUAL, SHOWCASE_KITCHENETTE_COUNTER, SHOWCASE_LAV_UNDERMOUNT, SHOWCASE_SINK_KITCHENETTE, SHOWCASE_TROFFER_2X4, SHOWCASE_DOWNLIGHT_6, SHOWCASE_ROOF_DOWNLIGHT, SHOWCASE_EXTERIOR_SCONCE, SHOWCASE_BALCONY_SCONCE, DC_GENERATOR_2MW,
  DC_SWITCHBOARD_4000A, DC_UPS_1000KVA, DC_BATTERY_RACK, DC_TRANSFORMER_2500KVA,
].map(entry => entry.definition).concat(siteLight("pole", "architecture.charcoal_metal"), siteLight("bollard", "architecture.charcoal_metal"));

const bespoke = [
  DC_NOC_CONSOLE, DC_ARCH_LOUVER_SCREEN, DC_ARCH_MONUMENT_SIGN, SHOWCASE_WORKTABLE, SHOWCASE_CONF_TABLE, SHOWCASE_CAFE_ISLAND,
  SHOWCASE_LOUNGE_SOFA, SHOWCASE_LOUNGE_ARMCHAIR, SHOWCASE_COFFEE_TABLE, SHOWCASE_OLIVE_TREE,
].map(entry => entry.definition);

for (const def of [...types, ...bespoke]) test(def.typeName + " has registered materials and resolves at its dimensional limits", () => {
  partTypeDefinitionSchema.parse(def);
  if (types.includes(def)) expect(def.typeValues.cut_sheet).toMatch(/^https:/);
  expect(def.typeValues.reference_notes).toBeTruthy();
  for (const bound of ["min", "max"] as const) {
    const typeValues = { ...def.typeValues };
    for (const p of def.typeParams) if (p.kind === "length" && p[bound] !== undefined) typeValues[p.name] = p[bound]!;
    const sized = { ...def, typeValues };
    expect(partTypeIssues(sized)).toEqual([]);
    expect(partTypeImportReport(sized).problems).toEqual([]);
    expect(resolveGeometry(sized).filter(s => !s.material || !materialOf(s.material))).toEqual([]);
  }
});

test("stack changes propagate to both exhaust outlet and physical stack", () => {
  const def = DC_GENERATOR_2MW.definition;
  const sized = { ...def, typeValues: { ...def.typeValues, stack_diameter: 450, stack_rise: 1500 } };
  const stack = resolveConnectors(sized).find(p => p.id === "exhaust");
  expect(stack).toMatchObject({ diameter: 450, systemKind: "mechanical.flue", position: [-1800, 0, 5762] });
  expect(localBounds(resolveGeometry(sized)).max[2]).toBe(5762);
});

test("battery pair remains independent of both 480 V AC connectors and the movable controls entry", () => {
  for (const { definition: def } of [DC_UPS_1000KVA, DC_BATTERY_RACK]) {
    const sized = { ...def, typeValues: { ...def.typeValues, control_offset: 251 } };
    const ports = resolveConnectors(sized);
    expect(ports.find(p => p.id === "monitor")?.position[0]).toBe(251);
    expect(ports.find(p => p.id === "battery")).toMatchObject({ systemKind: "electrical.battery_dc", voltage: 480 });
    expect(ports.filter(p => p.systemKind === "power")).toHaveLength(def === DC_UPS_1000KVA.definition ? 2 : 0);
  }
});

test("counter cutouts leave each bowl open and rough-ins retain their existing routes", () => {
  const lav = SHOWCASE_LAV_UNDERMOUNT.definition;
  const sink = SHOWCASE_SINK_KITCHENETTE.definition;
  expect(sink.typeValues).toMatchObject({ bowl_length_in: 21, bowl_width_in: 15.75, bowl_depth_in: 7.75, bowl_count: 1 });
  expect(sink.typeName).toContain("21×15.75×7.75 in bowl");
  expect(lav.typeValues.bowl_count).toBeUndefined();
  for (const [def, waste] of [[lav, [0, 315, 682]], [sink, [0, 349, 700]]] as const) {
    const resized = { ...def, typeValues: { ...def.typeValues, cw_connection_size: 9.525 } };
    const ports = resolveConnectors(resized);
    expect(ports.map(p => p.id)).toEqual(["w", "cw", "hw", "v"]);
    expect(ports[0]?.position).toEqual(waste);
    expect(ports[1]?.diameter).toBe(9.525);
    expect(ports[2]?.diameter).toBe(12.7);
  }
  const kitchen = resolveGeometry(SHOWCASE_KITCHENETTE_COUNTER.definition);
  const rails = kitchen.filter(s => s.kind === "box" && s.center[2] === 894);
  expect(rails).toHaveLength(4);
  expect(rails[0]).toMatchObject({ size: [24.375 * 25.4, 314.5 - 21.375 * 25.4 / 2, 40] });
  expect(kitchen.filter(s => s.kind === "extrusion")).toHaveLength(4);
  const top = resolveGeometry(SHOWCASE_VANITY_DUAL.definition);
  expect(top.filter(s => s.kind === "extrusion")).toHaveLength(8);
  expect(top[2]).toMatchObject({ size: [3.6 * 304.8 - 432, 356, 40] });
});

test("custom powered assemblies expose separate signal services and adjustable mount heights", () => {
  for (const [def, param, value, service] of [
    [DC_NOC_CONSOLE.definition, "monitor_height", 1310, "data"],
    [DC_ARCH_MONUMENT_SIGN.definition, "band_height", 930, "electrical.controls"],
  ] as const) {
    const sized = { ...def, typeValues: { ...def.typeValues, [param]: value, load_va: 400 } };
    const ports = resolveConnectors(sized);
    expect(ports.map(port => port.systemKind)).toEqual(["power", service]);
    expect(ports[0]?.flow).toBe(400);
    expect(resolveGeometry(sized).some(s => s.kind === "box" && s.center[2] === value)).toBe(true);
  }
});
