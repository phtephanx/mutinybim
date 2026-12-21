/** @jest-environment node */
import { asElementId, connectorSchema, BUILTIN_SERVICE_REGISTRY, withUpgradePolicy, isKnownSystemKind, partConnectorServiceProblems, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { config, engineFor, Model } from "./fixtures";

const service = "struct.gravity_load";
function body(sign: number, depth = 0, pointX = 0): PartTypeDefinition {
  return {
    familyName: "Support", typeName: "Rail", category: "generic", typeParams: [], typeValues: {}, instanceParams: [],
    connectors: [connectorSchema.parse({ id: "face", label: "Bearing", domain: "member", shape: "none", systemKind: service, position: [pointX, 0, 0], direction: [0, 0, sign] })],
    geometry: [{ kind: "box", center: [0, 0, -sign * (20 - depth)], size: [200, 100, 40] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [200, 100] }], tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

function pair(depth = 0, pointX = 0, joined = true) {
  const m = new Model();
  for (const [i, partType] of [body(1, 0, pointX), body(-1, depth, pointX)].entries()) {
    m.ok({ type: "place_part", partId: "rail" + i, typeId: "type" + i, partType, levelId: "lvl-1", position: { x: 1000, y: 2000 }, offsetMm: 3000 });
  }
  if (joined) withUpgradePolicy(() => true, () => m.ok({ type: "join_parts", a: { elementId: "rail0", port: "face" }, b: { elementId: "rail1", port: "face" } }));
  return engineFor(m.head).check({ config: config() }).filter(f => f.rule.startsWith("clash-")).map(f => f.rule);
}

it("allows bearing-only connectors without creating a routed system", () => {
  expect(isKnownSystemKind(service)).toBe(false);
  expect(partConnectorServiceProblems(body(1))).toEqual([]);
  expect(partConnectorServiceProblems(body(1), BUILTIN_SERVICE_REGISTRY)).toHaveLength(1);
  const bad = { ...body(1), connectors: [{ ...body(1).connectors[0]!, systemKind: "supply_air" }] };
  expect(partConnectorServiceProblems(bad)).toHaveLength(1);
  const m = new Model();
  expect(m.try({ type: "save_part_types", types: [{ typeId: "invalid", definition: bad }] })).toMatch(/member/);
  expect(m.head.elements["invalid"]).toBeUndefined();
});
it("checks real geometry even between joined members", () => {
  expect(pair(0, 0, false)).toEqual(["clash-soft"]);
  expect(pair()).toEqual([]);
  expect(pair(10)).toEqual(["clash-hard"]);
  expect(pair(-5)).toEqual(["clash-soft"]);
  expect(pair(0, 200)).toEqual(["clash-soft"]);
});

it("cannot use a bearing as a service connection for an unrouted load", () => {
  const m = new Model();
  m.ok({ type: "place_part", partId: "pad", typeId: "type-pad", partType: body(1), levelId: "lvl-1", position: { x: 1000, y: 2000 } });
  m.put({ kind: "load_point", id: asElementId("load"), version: 1, authoredRev: {}, connectionType: "", values: { wsfu_cold: 4 }, mark: "P01-1", anchor: { kind: "none" } });
  const a = { elementId: "pad", port: "face" }, b = { elementId: "load", port: "load" };
  const before = m.head;
  for (const [first, second] of [[a, b], [b, a]] as const) {
    expect(withUpgradePolicy(() => true, () => m.try({ type: "join_parts", a: first, b: second }))).toMatch(/bearing/i);
    expect(m.head).toBe(before);
  }
});

it("requires the bearing service to remain available when joining stored faces", () => {
  const m = new Model();
  for (const [i, partType] of [body(1), body(-1)].entries()) {
    m.ok({ type: "place_part", partId: "rail" + i, typeId: "type" + i, partType, levelId: "lvl-1", position: { x: 1000, y: 2000 }, offsetMm: 3000 });
  }
  // Both faces were written by a peer with a service this host doesn't have.
  for (const id of ["type0", "type1"]) {
    const type = m.head.elements[id];
    if (type?.kind !== "part_type") throw new Error("Missing type");
    const connectors = type.definition.connectors.map(c => connectorSchema.parse({ ...c, systemKind: "other.bearing" }));
    m.put({ ...type, definition: { ...type.definition, connectors } });
  }
  const before = m.head;
  const command = { type: "join_parts" as const, a: { elementId: "rail0", port: "face" }, b: { elementId: "rail1", port: "face" } };
  const refusal = withUpgradePolicy(() => true, () => m.try(command));
  expect(refusal).toMatch(/bearing/i);
  expect(m.head).toBe(before);
});
