/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { MeshCache } from "@permitzip/bim-geometry";
import { isPartModel2, partConnectorWarnings, partGeometryReady, setPartMeshProvider } from "@permitzip/bim-kernel";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { parts, units } from "../src";

installFirstPartyAddOns();
const { mm } = units;

function stub() {
  const part = parts.part("Turned stock", { type: "Diagonal", category: "generic" });
  part.revolve(parts.polygon([
    [mm(0), mm(0)], [mm(100), mm(100)], [mm(95), mm(105)], [mm(-5), mm(5)],
  ]), { on: "plan", at: mm(40), axis: [[mm(0), mm(0)], [mm(100), mm(100)]] });
  for (const [id, x, direction] of [["start", 0, -1], ["end", 100, 1], ["inward", 0, 1], ["buried", 50, -1]] as const) {
    part.connectorAt({
      id, label: id, domain: "pipe", systemKind: "other", shape: "round",
      diameter: mm(10 * Math.SQRT2), at: [mm(x), mm(x), mm(40)], facing: [direction, direction, 0],
    });
  }
  return part;
}

it("checks the true end caps of a diagonal revolve before the mesh provider is loaded", async () => {
  expect(partGeometryReady()).toBe(false);
  const before = stub().check().warnings;
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  try {
    const after = stub().check().warnings;
    expect(after).toEqual([expect.stringContaining("inward"), expect.stringContaining("buried")]);
    expect(before).toEqual(after);
  } finally {
    setPartMeshProvider(null);
  }
});

it("keeps the warning if another solid covers the end cap", () => {
  const part = stub();
  part.box({ length: mm(30), width: mm(30), height: mm(80) });
  expect(part.check().warnings).toContainEqual(expect.stringContaining("start is inside"));
});

it("retains a warning when a second body which could cover the cap has not loaded", () => {
  const def = stub().build();
  const model = def.model;
  if (!model || !isPartModel2(model)) throw new Error("Expected a solid model");
  const warnings = partConnectorWarnings({ ...def, model: { ...model, features: [...model.features, {
    kind: "imported", id: "cover", name: "Cover", operation: "join",
    body: { fileId: "pending", contentHash: "sha256:pending", format: "gltf", mmPerUnit: 1 },
    at: { x: 0, y: 0, z: 40 },
  }] } });
  expect(warnings).toContainEqual(expect.stringContaining("start is inside"));
});

it("allows the builder's micron rounding for a radial edge, without accepting a taper or tangent", async () => {
  // The 16 mm radius is perpendicular to the axis (-90, 40). Storing each
  // component to three decimal places changes its axial projection slightly.
  function turned(offsetMm: number) {
    const part = parts.part("Turned stock", { type: "Oblique", category: "generic" });
    const dx = (-16 * 40) / Math.hypot(90, 40);
    const dy = (-16 * 90) / Math.hypot(90, 40);
    part.revolve(parts.polygon([
      [mm(0), mm(0)], [mm(-90), mm(40)], [mm(-90 + dx), mm(40 + dy)], [mm(dx - offsetMm), mm(dy)],
    ]), { on: "front", at: mm(25), axis: [[mm(-90), mm(40)], [mm(0), mm(0)]] });
    for (const [id, facing] of [["start", [0, 90, -40]], ["end", [0, -90, 40]], ["tangent", [0, 40, 90]]] as const) {
      part.connectorAt({
        id, label: id, domain: "pipe", systemKind: "other", shape: "round", diameter: mm(8),
        at: id === "end" ? [mm(25), mm(-90), mm(40)] : [mm(25), mm(0), mm(0)], facing,
      });
    }
    return part.check().warnings;
  }
  const before = turned(0);
  expect(turned(0.02)).toContainEqual(expect.stringContaining("start is inside"));
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
  try {
    const after = turned(0);
    expect(after).toEqual([expect.stringContaining("tangent")]);
    expect(before).toEqual(after);
  } finally {
    setPartMeshProvider(null);
  }
});
