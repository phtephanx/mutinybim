/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { exportIfc, readIfcSource } from "@permitzip/bim-ifc";
import {
  ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, KINDS_ADDON_SHAPES_FEATURE,
  canonicalJson, kindRowOf, signedPolygonArea, tiltedZ,
} from "@permitzip/bim-kernel";
import { elementShape, loftConvex, penetration } from "@permitzip/bim-lint";
import { element, twoLevels, type Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { building, defineScript, runScript, sliceModel, units, type ScriptContext } from "../src";

installFirstPartyAddOns();
const { mm } = units;
const edge = (y: number, x = 0, endX = 600) => [{ x: mm(x), y: mm(y) }, { x: mm(endX), y: mm(y) }] as const;
const bay = {
  id: "field", roof: "roof", rafters: ["a", "b"], startEdge: edge(400), endEdge: edge(2000),
  thickness: mm(160), material: "architecture.batt_insulation",
} as const;

function beam(m: Log, elementId: string, x: number, offset = 0, dx = 0) {
  const start = { x, y: 0 }, end = { x: x + dx, y: 2400 };
  m.ok({ type: "create_element", kind: "beam", levelId: "L2", elementId, size: { widthMm: 80, depthMm: 250 },
    placement: { kind: "line", start, end } });
  m.ok({ type: "set_element_placement", elementId, placement: {
    kind: "line", levelId: "L2", start, end, startOffsetMm: 500 + offset, endOffsetMm: 2300 + offset,
    lateral: "center", vertical: "top",
  } });
}

function fixture(form = "shed", offset = 0, dx = 0, roofOffset = 650) {
  const m = twoLevels();
  m.ok({ type: "create_element", kind: "architecture.roof", levelId: "L2", elementId: "roof",
    placement: { kind: "area", outline: [{ x: -200, y: 0 }, { x: 800, y: 0 }, { x: 800, y: 5000 }, { x: -200, y: 5000 }] },
    values: { "architecture.roof_form": form, "architecture.slope_rise": 0.75, "architecture.base_offset_mm": roofOffset } });
  beam(m, "a", -40);
  beam(m, "b", 640, offset, dx);
  return m;
}

async function preview(m: Log, run: (ctx: ScriptContext) => void, reads: Parameters<typeof sliceModel>[1] = { all: true }) {
  const script = defineScript({ kind: "layout", reads, parameters: {}, run });
  const slice = sliceModel(m.head, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, KINDS_ADDON_SHAPES_FEATURE]);
  const out = await runScript(script, { slice, values: {}, scriptHash: "sha256:rafter-insulation" });
  if (out.kind !== "edits" || out.batches.length !== 1) throw new Error("Expected one batch");
  return out.batches[0]!;
}

function block(m: Log) {
  const el = element(m.head, bay.id);
  const shape = kindRowOf(el.kind)?.solid?.(el, { elements: m.head.elements, floorMm: 0 });
  if (shape?.form !== "prisms") throw new Error("Missing insulation body");
  expect(shape.blocks).toHaveLength(1);
  return shape.blocks[0]!;
}

it("keeps insulation out of a native opening without blocking other bays", async () => {
  const m = fixture();
  const draw = (y: number) => m.ok({ type: "set_element_placement", elementId: "roof", placement: {
    kind: "area", levelId: "L2", offsetMm: 0, vertical: "bottom",
    outline: [{ x: -200, y: 0 }, { x: 800, y: 0 }, { x: 800, y: 5000 }, { x: -200, y: 5000 }],
    holes: [[{ x: 100, y }, { x: 300, y }, { x: 300, y: y + 200 }, { x: 100, y: y + 200 }]],
  } });
  const add = (ctx: ScriptContext) => { building.rafterInsulation(ctx, bay); };
  draw(3000);
  const batch = await preview(m, add);
  draw(800);
  await expect(preview(m, add)).rejects.toThrow(/without openings/);
  expect(m.refused(batch)).toMatch(/without openings/);
});

it("previews one uphill bay, touches both rafters, exports one covering and undoes cleanly", async () => {
  const m = fixture();
  const before = canonicalJson(m.head.elements);
  const rafters = () => canonicalJson(bay.rafters.map(id => element(m.head, id)));
  const originalRafters = rafters();
  const batch = await preview(m, ctx => { building.rafterInsulation(ctx, bay); });
  expect(canonicalJson(m.head.elements)).toBe(before);
  const cs = m.ok(batch);
  expect(cs.elements.map(el => el.id)).toEqual([bay.id]);
  expect(rafters()).toBe(originalRafters);
  expect(element(m.head, bay.id)).toMatchObject({ kind: "architecture.rafter_insulation", values: { "material.id": bay.material } });
  const b = block(m);
  const bottom = b.outline.map(p => ({ ...p, z: tiltedZ(b.z0, b.tilt0, p) }));
  const top = b.outline.map(p => ({ ...p, z: tiltedZ(b.z1, b.tilt1, p) }));
  // Level 4000 + rafter top 500 - vertical depth 250 + 400 * 0.75 = 4550.
  expect(bottom.map(p => Math.round(p.z)).sort()).toEqual([4550, 4550, 5750, 5750]);
  for (const [i, p] of top.entries()) expect((p.z - bottom[i]!.z) * 0.8).toBeCloseTo(160);
  expect(Math.abs(signedPolygonArea(b.outline)) * (b.z1 - b.z0) / 1e9).toBeCloseTo(0.192, 8);
  for (const id of bay.rafters) {
    const beam = elementShape(m.head.elements, element(m.head, id), () => null)!;
    expect(penetration(loftConvex(bottom, top), beam.pieces()[0]!)).toBeCloseTo(0, 6);
  }

  const { text } = exportIfc({ model: m.head, timeStamp: "2026-11-25T00:00:00", project: { id: "5d0c1a7e-93b4-4c68-8f21-6e4b7a9d2c35", name: "Synthetic bay" } });
  expect(text.match(/=\s*IFCCOVERING\(/g)).toHaveLength(1);
  expect(text.match(/=\s*IFCSLAB\(.*\.ROOF\./g)).toHaveLength(1); // the host's own slab
  const { products } = readIfcSource(text, { sourceId: "test", label: "Bay", disciplines: ["architecture", "structure"] });
  const beams = products.filter(p => p.entity === "IfcBeam");
  expect(beams).toHaveLength(2);
  for (const beam of beams) {
    const { base, along } = beam.geometry.extrusions[0]!;
    // The plumb end section sweeps uphill. Its underside shares the field's plane.
    expect(Math.min(...base.map(p => p.z * 0.8 - p.y * 0.6))).toBeCloseTo(3400);
    expect(base.every(p => Math.abs(p.y) < 0.001)).toBe(true);
    expect(along.y).toBeCloseTo(2400);
    expect(along.z).toBeCloseTo(1800);
  }
  const covering = products.find(p => p.entity === "IfcCovering");
  expect(covering?.predefinedType).toBe("INSULATION");
  expect(covering?.geometry.extrusions).toHaveLength(1);
  const solid = covering!.geometry.extrusions[0]!;
  expect(solid.along.z).toBeCloseTo(200);
  // STEP closes the outline by repeating its first vertex.
  expect(new Set(solid.base.map(p => [p.x, p.y, p.z].map(Math.round).join(",")))).toEqual(
    new Set(["0,400,4550", "600,400,4550", "600,2000,5750", "0,2000,5750"]));
  expect(text).toContain("IFCMATERIAL('Mineral Wool Batt Insulation'");
  m.ok({ type: "undo", revision: cs.revision });
  expect(canonicalJson(m.head.elements)).toBe(before);
});

it("requires a specific gable facet and edits the normal thickness without moving the underside", async () => {
  const m = fixture("gable");
  await expect(preview(m, ctx => { building.rafterInsulation(ctx, bay); })).rejects.toThrow(/facet/i);
  m.ok(await preview(m, ctx => { building.rafterInsulation(ctx, { ...bay, facetIndex: 0 }); }));
  const original = block(m);
  m.ok(await preview(m, ctx => building.setRafterInsulationThickness(ctx, bay.id, mm(120))));
  expect(block(m).z0).toBe(original.z0);
  expect(block(m).z1 - original.z0).toBeCloseTo(150);
  m.ok(await preview(m, ctx => building.setMaterial(ctx, bay.id, "architecture.wood_oak")));
  expect(element(m.head, bay.id)).toMatchObject({ values: { "material.id": "architecture.wood_oak" } });
  const before = m.head;
  expect(m.refused({ type: "set_element_values", elementIds: [bay.id], values: { "architecture.insulation_thickness_mm": 300 } })).toMatch(/thickness/i);
  expect(m.head).toBe(before);
});

it.each([
  ["missing edge", { endEdge: undefined }, /end edge/i],
  ["missing roof", { roof: "gone" }, /gone|roof/i],
  ["same rafter", { rafters: ["a", "a"] }, /two distinct parallel/i],
  ["missing rafter", { rafters: ["a", "missing"] }, /two distinct parallel/i],
  ["missing thickness", { thickness: undefined }, /thickness/i],
  // Coincident edges collapse in the kernel. A wedge still has area, so the rafter rule checks its ends.
  ["identical edges", { endEdge: edge(400) }, /outline has no area/i],
  ["edges meeting at the first rafter", { endEdge: [edge(400)[0], edge(2000)[1]] }, /distinct start and end edges/i],
  ["missing material", { material: "" }, /material/i],
  ["zero thickness", { thickness: mm(0) }, /thickness/i],
  ["too thick", { thickness: mm(210) }, /thickness/i],
  ["beyond support", { endEdge: edge(2600) }, /rafter lengths/i],
  ["overlapping edge", { startEdge: edge(400, -10), endEdge: edge(2000, -10) }, /inner rafter faces/i],
  ["skew end", { endEdge: [edge(2000)[0], edge(2010)[1]] }, /edge/i],
  ["wrong facet", { facetIndex: 5 }, /facet/i],
] as const)("refuses %s before writing", async (_label, change, reason) => {
  const m = fixture();
  const before = canonicalJson(m.head);
  await expect(preview(m, ctx => { building.rafterInsulation(ctx, { ...bay, ...change } as typeof bay); })).rejects.toThrow(reason);
  expect(canonicalJson(m.head)).toBe(before);
});

it("rejects inconsistent framing and a third intersecting beam, allowing a separated beam", async () => {
  const add = (ctx: ScriptContext) => { building.rafterInsulation(ctx, bay); };
  await expect(preview(fixture("shed", 0, 0, 400), add)).rejects.toThrow(/into the roof/i);
  await expect(preview(fixture("shed", 10), add)).rejects.toThrow(/underside/i);
  await expect(preview(fixture("shed", 0, 80), add)).rejects.toThrow(/parallel/i);
  const m = fixture();
  beam(m, "above", 300, 600);
  const batch = await preview(m, add);
  beam(m, "obstruction", 300);
  const before = canonicalJson(m.head);
  await expect(preview(m, add, { levels: true, ids: ["roof", "a", "b"] })).rejects.toThrow(/reads.kinds/);
  await expect(preview(m, add)).rejects.toThrow(/obstruction/);
  expect(m.refused(batch)).toMatch(/obstruction/);
  expect(canonicalJson(m.head)).toBe(before);
});

it.each([
  ["unstated width and depth", 60, false],
  ["unknown catalogue section", 35, true],
] as const)("refuses display-only rafters with %s in preview and at apply", async (_case, inset, steel) => {
  const m = fixture();
  const add = (ctx: ScriptContext) => { building.rafterInsulation(ctx, {
    ...bay, startEdge: edge(400, inset, 600 - inset), endEdge: edge(2000, inset, 600 - inset),
  }); };
  // Match the display placeholder exactly. A size that was actually specified is valid.
  for (const id of bay.rafters) {
    const el = element(m.head, id);
    if (el.kind !== "beam") throw new Error("Missing rafter");
    m.head = { ...m.head, elements: { ...m.head.elements, [id]: { ...el, widthMm: steel ? 150 : 200, depthMm: 400 } } };
  }
  const batch = await preview(m, add);
  for (const id of bay.rafters) {
    const el = element(m.head, id);
    if (el.kind !== "beam") throw new Error("Missing rafter");
    const { widthMm: _w, depthMm: _d, ...unsized } = el;
    const next = steel ? { ...unsized, classId: "struct.beam_steel", sectionName: "UNKNOWN" } : unsized;
    m.head = { ...m.head, elements: { ...m.head.elements, [id]: next } };
  }
  const before = canonicalJson(m.head);
  await expect(preview(m, add)).rejects.toThrow(/rafter/i);
  expect(m.refused(batch)).toMatch(/rafter/i);
  expect(canonicalJson(m.head)).toBe(before);
});

it("checks legacy obstructions on the level named in their partition", async () => {
  const m = fixture();
  const add = (ctx: ScriptContext) => { building.rafterInsulation(ctx, bay); };
  const batch = await preview(m, add);
  m.ok({ type: "create_level", levelId: "L3", name: "Level 3", elevationMm: 5000 });
  beam(m, "legacy", 300);
  const beamRecord = element(m.head, "legacy");
  if (beamRecord.kind !== "beam") throw new Error("Missing legacy beam");
  const legacy = { ...beamRecord, partition: { level: "Level 3", zone: "Z1", discipline: "structural" } };
  delete legacy.placement;
  m.head = { ...m.head, elements: { ...m.head.elements, legacy } };
  // At y=800 the insulation spans 4850..5050 and the beam spans 4750..5000.
  const before = canonicalJson(m.head);
  await expect(preview(m, add)).rejects.toThrow(/legacy/);
  expect(m.refused(batch)).toMatch(/legacy/);
  expect(canonicalJson(m.head)).toBe(before);
});

it("writes the normal thickness as an IFC length before and after resizing", async () => {
  const m = fixture();
  m.ok(await preview(m, ctx => { building.rafterInsulation(ctx, bay); }));
  for (const thickness of [160, 120]) {
    if (thickness === 120) m.ok(await preview(m, ctx => building.setRafterInsulationThickness(ctx, bay.id, mm(thickness))));
    const { text } = exportIfc({ model: m.head, timeStamp: "2026-11-25T00:00:00", project: { id: "5d0c1a7e-93b4-4c68-8f21-6e4b7a9d2c35", name: "Synthetic bay" } });
    const property = text.split("\n").find(line => line.includes("IFCPROPERTYSINGLEVALUE('architecture.insulation_thickness_mm'"));
    expect(property).toContain(`IFCLENGTHMEASURE(${thickness}.)`);
  }
});
