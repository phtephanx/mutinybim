/** @jest-environment node */
import { DEFAULT_SETTINGS, projectLayerSetRecordId, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, checkScriptOutput, defineScript, rendering, runScript, sliceModel, units, type RoomAssemblyReport, type RoomAssemblySpec, type ScriptDefinition } from "../src";

const features = serverProtocol().features;
const execute = (model: ModelState, script: ScriptDefinition) =>
  runScript(script, { slice: sliceModel(model, script.manifest.reads, [], features), values: {}, scriptHash: "sample" });
const at = (x: number, y: number) => ({ x: units.m(x), y: units.m(y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
const area = (m2: number) => units.of("area", m2, "m2");
const probe: RoomAssemblySpec = { spaceId: "room", at: at(2, 2), floorSlabId: "floor", ceilingId: "ceiling", structureSlabId: "structure" };

async function seed(): Promise<ModelState> {
  const empty: ModelState = { modelId: "room-assembly", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const script = defineScript({
    kind: "layout",
    reads: { levels: true },
    parameters: {},
    run(ctx) {
      const m = units.m;
      rendering.defineLayerSet(ctx, {
        id: "project.terrazzo", name: "Saved terrazzo finish",
        layers: [{ material: "architecture.terrazzo", thickness: units.mm(3), function: "finish" }],
      });
      const lower = building.level(ctx, { id: "lower", name: "Lower", elevation: m(0) });
      const upper = building.level(ctx, { id: "upper", name: "Upper", elevation: m(3.3) });
      const outline = rect(0, 0, 5, 4), hole = rect(1, 1, 3, 3);
      const space = building.space(ctx, { id: "room", level: lower, number: "101", name: "Demonstration room", outline, ceilingHeight: m(2.6) });
      building.editSpace(ctx, space, { slabToSlab: m(3.3) });
      ctx.edit({
        type: "create_element_type", typeId: "floor-type", name: "Concrete slab type", forKinds: ["slab"],
        values: { "material.id": "architecture.concrete_slab", "material.layer_set": "firm:floor-layer-set" },
      });
      ctx.edit({
        type: "create_element_type", typeId: "ceiling-type", name: "Tile type", forKinds: ["ceiling"],
        values: { "material.id": "architecture.act_ceiling" },
      });
      building.floor(ctx, { id: "floor", level: lower, points: outline, thickness: m(0.18), typeId: "floor-type" });
      ctx.edit({
        type: "create_element_type", typeId: "terrazzo-type", name: "Registered terrazzo slab type", forKinds: ["slab"],
        values: { "material.id": "architecture.terrazzo", "material.layer_set": "architecture.floor_terrazzo_on_concrete" },
      });
      building.floor(ctx, { id: "terrazzo-floor", level: lower, points: outline, thickness: m(0.2), typeId: "terrazzo-type" });
      building.floor(ctx, { id: "structure", level: upper, points: outline, thickness: m(0.30) });
      building.floor(ctx, { id: "offset-floor", level: lower, points: outline, thickness: m(0.18), baseOffset: m(0.1) });
      building.floor(ctx, { id: "void-floor", level: lower, points: outline, holes: [hole], thickness: m(0.18) });
      building.ceiling(ctx, { id: "ceiling", level: lower, space, outline, height: m(2.7), material: "architecture.act_ceiling" });
      building.ceiling(ctx, { id: "typed-ceiling", level: lower, space, outline, height: m(2.7), typeId: "ceiling-type" });
      building.ceiling(ctx, { id: "detached", level: lower, space, outline, height: m(2.5) });
      ctx.edit({ type: "edit_ceiling", ceilingId: "detached", spaceId: null });
      building.ceiling(ctx, { id: "void-ceiling", level: lower, space, outline, holes: [hole], height: m(2.8) });
      building.ceiling(ctx, { id: "slope", level: lower, space, outline, height: m(2.2), form: "sloped", slope: { directionDeg: 0, pitch: 0.1 }, reference: at(0, 0) });
      ctx.edit({
        type: "create_element_type", typeId: "finish-type", name: "Sheet vinyl type", forKinds: ["component"],
        values: { "material.id": "architecture.sheet_vinyl", "material.layer_set": "firm:vinyl-on-screed" },
      });
      const finish = (elementId: string, levelId: string, category: string, x: number, y: number, widthMm: number, depthMm: number, rotationDeg = 0) => ctx.edit({
        type: "create_element", elementId, levelId, kind: "component", category, typeId: "finish-type",
        placement: { kind: "point", position: { x, y }, rotationDeg }, size: { widthMm, depthMm },
      });
      finish("finish", "lower", "floor_finish", 2500, 2000, 5000, 4000);
      finish("narrow-finish", "lower", "floor_finish", 2000, 2400, 1000, 200);
      finish("turned-finish", "lower", "floor_finish", 2000, 2400, 1000, 200, 90);
      finish("upper-finish", "upper", "floor_finish", 2500, 2000, 5000, 4000);
      finish("rug", "lower", "furniture", 2000, 2000, 1000, 1000);
    },
  });
  let built: ModelState | undefined;
  const checked = checkScriptOutput(empty, await execute(empty, script), { features, pictures: false, onAfterEdits(model) { built = model; } });
  if (!checked.ok || !built) throw new Error("The assembly fixture did not build.");
  return built;
}

async function run(model: ModelState, spec: RoomAssemblySpec, ids = Object.keys(model.elements)): Promise<RoomAssemblyReport> {
  const script = defineScript({
    kind: "layout",
    reads: { ids },
    parameters: {},
    run(ctx) { ctx.report("Room assembly at the probe", building.roomAssemblyProvenance(ctx, spec)); },
  });
  const output = await execute(model, script);
  if (output.kind !== "edits") throw new Error("Expected an edit-capable script's reports.");
  expect(output.batches).toEqual([]);
  const result = output.report?.[0]?.value;
  if (!result) throw new Error("No room assembly report.");
  return result as RoomAssemblyReport;
}

let model: ModelState;
beforeAll(async () => { model = await seed(); });

it("keeps statements, heights, body material, and authored host/context source IDs distinct", async () => {
  expect(await run(model, probe)).toMatchObject({
    status: "read_at_point", spaceId: "room", point: at(2, 2),
    planArea: { status: "read", sourceId: "room", value: area(20) },
    levelDatum: { sourceId: "lower", value: units.m(0) },
    statedCeilingHeight: { sourceId: "room", value: units.mm(2600) },
    statedSlabToSlabHeight: { sourceId: "room", value: units.mm(3300) },
    floorSlab: {
      status: "measured", sourceId: "floor", levelId: "lower", relation: "section_context", elevation: units.m(0),
      material: { sourceId: "floor-type", value: "architecture.concrete_slab" },
      layerSet: { sourceId: "floor-type", value: "firm:floor-layer-set" },
    },
    ceiling: { status: "measured", sourceId: "ceiling", levelId: "lower", relation: "authored_space_host", elevation: units.mm(2700), material: { sourceId: "ceiling", value: "architecture.act_ceiling" } },
    structureSlab: { status: "measured", sourceId: "structure", levelId: "upper", relation: "section_context", elevation: units.mm(3000), material: { status: "not_stored" } },
    roomFinish: { status: "not_requested" },
  });
});

it("distinguishes a detached ceiling, an unknown record in a partial read, and a missing record", async () => {
  const detached = await run(model, { ...probe, ceilingId: "detached" });
  expect(detached).toMatchObject({ status: "read_at_point", ceiling: { status: "detached", sourceId: "detached" } });
  if (detached.status === "read_at_point") expect(detached.ceiling).not.toHaveProperty("elevation");
  expect(await run(model, probe, ["room", "lower", "floor", "structure", "upper"])).toMatchObject({
    status: "read_at_point", ceiling: { status: "unread", sourceId: "ceiling" },
    floorSlab: { status: "measured", material: { status: "unread", sourceId: "floor-type" } },
  });
  expect(await run(model, { ...probe, ceilingId: "gone" })).toMatchObject({ ceiling: { status: "missing", sourceId: "gone" } });
  expect(await run(model, { ...probe, ceilingId: "typed-ceiling" })).toMatchObject({
    ceiling: { status: "measured", sourceId: "typed-ceiling", material: { sourceId: "ceiling-type", value: "architecture.act_ceiling" } },
  });
});

it("keeps the measured ceiling height but refuses material from an incompatible stored type", async () => {
  const type = model.elements["ceiling-type"];
  if (type?.kind !== "element_type") throw new Error("Expected the native ceiling type");
  const bad = { ...model, elements: { ...model.elements, [type.id]: { ...type, forKinds: ["slab"] } } };
  expect(await run(bad, { ...probe, ceilingId: "typed-ceiling" })).toMatchObject({
    ceiling: { status: "measured", elevation: units.mm(2700),
      material: { status: "not_checked", sourceId: type.id }, layerSet: { status: "not_checked", sourceId: type.id } },
  });
});

it("does not promote a datum to a floor, infer a material or ignore ceiling and slab openings", async () => {
  expect(await run(model, { spaceId: "room", at: at(2, 2) })).toMatchObject({
    floorSlab: { status: "not_requested" }, ceiling: { status: "not_requested" }, structureSlab: { status: "not_requested" },
  });
  expect(await run(model, { ...probe, floorSlabId: "void-floor", ceilingId: "void-ceiling" })).toMatchObject({
    floorSlab: { status: "not_checked", sourceId: "void-floor", reason: expect.stringContaining("does not cover") },
    ceiling: { status: "not_checked", sourceId: "void-ceiling" },
  });
  expect(await run(model, { ...probe, floorSlabId: "offset-floor", structureSlabId: "floor" })).toMatchObject({
    floorSlab: { status: "not_checked", sourceId: "offset-floor", reason: expect.stringContaining("tops are at their levels") },
    structureSlab: { status: "not_checked", sourceId: "floor", reason: expect.stringContaining("not above") },
  });
  expect(await run(model, { ...probe, ceilingId: "slope" })).toMatchObject({
    ceiling: { status: "measured", sourceId: "slope", elevation: units.mm(2400), material: { status: "not_stored", sourceId: "slope" } },
  });
});

it("withholds floor and overhead evidence from a stale placement after the slab moves", async () => {
  const moved = (id: string) => {
    const slab = model.elements[id];
    if (slab?.kind !== "slab") throw new Error("Expected a native slab");
    return { ...slab, outline: slab.outline.map(({ x, y }) => ({ x: x + 10000, y })) };
  };
  const edited = { ...model, elements: { ...model.elements, floor: moved("floor"), structure: moved("structure") } };
  expect(await run(edited, probe)).toMatchObject({
    floorSlab: { status: "not_checked", sourceId: "floor", reason: expect.stringContaining("outline") },
    structureSlab: { status: "not_checked", sourceId: "structure", reason: expect.stringContaining("outline") },
    ceiling: { status: "measured" },
  });
});

it("refuses a point outside the current room and never measures a remembered outline after it opens", async () => {
  expect(await run(model, { ...probe, at: at(8, 2) })).toMatchObject({ status: "not_checked", sourceId: "room", reason: expect.stringContaining("inside") });
  const room = model.elements.room;
  if (room?.kind !== "space" || room.bounds.kind !== "outline" || !room.levelId) throw new Error("No space fixture.");
  const opened: ModelState = { ...model, elements: {
    ...model.elements,
    room: { ...room, bounds: { kind: "bounded", outline: room.bounds.outline, boundary: [], levelId: room.levelId, seed: { x: 2000, y: 2000 }, open: { near: { x: 0, y: 0 } } } },
  } };
  const result = await run(opened, probe);
  expect(result).toMatchObject({ status: "not_checked", sourceId: "room", reason: expect.stringContaining("current closed outline") });
  expect(result).not.toHaveProperty("planArea");
});

it("reads a named floor finish at the probe as its own record, apart from slab and ceiling material", async () => {
  expect(await run(model, { ...probe, floorFinishId: "finish" })).toMatchObject({
    floorSlab: { status: "measured", material: { sourceId: "floor-type", value: "architecture.concrete_slab" }, origin: { kind: "native" } },
    roomFinish: {
      status: "placed_at_point", sourceId: "finish", levelId: "lower", category: "floor_finish", typeName: "Sheet vinyl type",
      material: { status: "read", sourceId: "finish-type", value: "architecture.sheet_vinyl" },
      layerSet: { status: "read", sourceId: "finish-type", value: "firm:vinyl-on-screed" },
      origin: { kind: "native" },
    },
  });
  expect(await run(model, probe)).toMatchObject({ roomFinish: { status: "not_requested" } });
  expect(await run(model, { ...probe, floorFinishId: "turned-finish" })).toMatchObject({ roomFinish: { status: "placed_at_point", sourceId: "turned-finish" } });
  expect(await run(model, { ...probe, floorFinishId: "narrow-finish" })).toMatchObject({
    roomFinish: { status: "not_checked", sourceId: "narrow-finish", reason: expect.stringContaining("does not cover") },
  });
  expect(await run(model, { ...probe, floorFinishId: "upper-finish" })).toMatchObject({
    roomFinish: { status: "not_checked", sourceId: "upper-finish", reason: expect.stringContaining("space level") },
  });
  expect(await run(model, { ...probe, floorFinishId: "rug" })).toMatchObject({ roomFinish: { status: "not_checked", sourceId: "rug" } });
  expect(await run(model, { ...probe, floorFinishId: "floor" })).toMatchObject({ roomFinish: { status: "not_checked", sourceId: "floor" } });
});

it("expands a saved finish reference only against the matching supplied catalogue entry", async () => {
  const spec = { ...probe, floorFinishId: "finish" };
  const entry = { id: "firm:vinyl-on-screed", layers: [
    { materialId: "architecture.sheet_vinyl", thicknessMm: 3, function: "finish" },
    { materialId: "firm:screed-mix", thicknessMm: 25, function: "firm:levelling" },
  ] };
  const catalogue = { source: "Synthetic finishes catalogue, revision 2", entry };
  expect(await run(model, { ...spec, finishLayerCatalogue: catalogue })).toMatchObject({ roomFinish: { layers: {
    status: "matched_supplied_catalogue", layerSetId: entry.id, sourceId: "finish-type", catalogueSource: catalogue.source,
    layers: [{ materialId: "architecture.sheet_vinyl", thickness: units.mm(3), function: "finish" },
      { materialId: "firm:screed-mix", thickness: units.mm(25), function: "firm:levelling" }], unknownFunctions: ["firm:levelling"],
  } } });
  expect(await run(model, spec)).toMatchObject({ roomFinish: { layers: { status: "not_registered", sourceId: "finish-type" } } });
  for (const bad of [{ ...entry, id: "firm:older-unmatched" }, { ...entry, layers: [{ materialId: "finish", thicknessMm: -1 }] }]) {
    const out = await run(model, { ...spec, finishLayerCatalogue: { ...catalogue, entry: bad } });
    expect(out).toMatchObject({ roomFinish: { layers: { status: "not_checked" } } });
    if (out.status !== "read_at_point" || out.roomFinish.status !== "placed_at_point") throw new Error("Expected a separate readable finish.");
    expect(out.roomFinish.layers).not.toHaveProperty("layers");
  }
  expect(await run(model, { ...spec, finishLayerCatalogue: catalogue }, ["room", "lower", "finish"])).toMatchObject({
    roomFinish: { layers: { status: "unread", sourceId: "finish-type" } },
  });
});

it("reads the declared layer set's layers from the registered kernel.material_layer_set catalogue", async () => {
  const read = await run(model, { ...probe, floorSlabId: "terrazzo-floor" });
  expect(read).toMatchObject({ floorSlab: {
    status: "measured", sourceId: "terrazzo-floor",
    layerSet: { status: "read", sourceId: "terrazzo-type", value: "architecture.floor_terrazzo_on_concrete" },
    layers: { status: "registered", layerSetId: "architecture.floor_terrazzo_on_concrete", sourceId: "terrazzo-type",
      name: expect.stringContaining("Terrazzo"), layers: expect.arrayContaining([expect.objectContaining({ materialId: "architecture.terrazzo" })]) },
  } });
  if (read.status !== "read_at_point" || read.floorSlab.status !== "measured" || read.floorSlab.layers.status !== "registered") throw new Error("Expected registered layers.");
  const sum = read.floorSlab.layers.layers.reduce((total, layer) => total + layer.thickness.value, 0);
  expect(read.floorSlab.layers.totalThickness.value).toBeCloseTo(sum, 9);
  // An ID no loaded pack registers is named as such, not read as an empty build-up.
  expect(await run(model, probe)).toMatchObject({ floorSlab: { layers: { status: "not_registered", sourceId: "floor-type" } }, structureSlab: { layers: { status: "not_stored" } } });
});

it("never lets a supplied catalogue entry stand in for a registered layer set", async () => {
  const typeId = "finish-type";
  const registered: ModelState = { ...model, elements: { ...model.elements, [typeId]: {
    ...model.elements[typeId]!, values: { "material.id": "architecture.sheet_vinyl", "material.layer_set": "architecture.floor_walnut_on_concrete" },
  } as ModelState["elements"][string] } };
  const forged = { source: "Forged", entry: { id: "architecture.floor_walnut_on_concrete", layers: [{ materialId: "architecture.sheet_vinyl", thicknessMm: 1 }] } };
  expect(await run(registered, { ...probe, floorFinishId: "finish", finishLayerCatalogue: forged })).toMatchObject({ roomFinish: { layers: {
    status: "registered", layerSetId: "architecture.floor_walnut_on_concrete", sourceId: typeId,
  } } });
});

it("honours project layers on partial reads and never substitutes a supplied entry for a missing project record", async () => {
  const type = model.elements["finish-type"];
  if (type?.kind !== "element_type") throw new Error("Missing finish type");
  const id = "project.terrazzo";
  const recordId = projectLayerSetRecordId(id);
  const project: ModelState = { ...model, elements: { ...model.elements,
    [type.id]: { ...type, values: { ...type.values, "material.layer_set": id } },
  } };
  const supplied = { source: "Vendor", entry: { id, layers: [{ materialId: "architecture.sheet_vinyl", thicknessMm: 120 }] } };
  const spec = { ...probe, floorFinishId: "finish", finishLayerCatalogue: supplied };
  expect(await run(project, spec)).toMatchObject({ roomFinish: { layers: {
    status: "project", layerSetId: id, sourceId: type.id, projectRecordId: recordId, totalThickness: units.mm(3),
  } } });
  // Project assets are hydrated even on a partial read.
  const ids = ["room", "lower", "finish", type.id];
  expect(await run(project, spec, ids)).toMatchObject({ roomFinish: { layers: { status: "project", projectRecordId: recordId } } });
  const elements = { ...project.elements };
  delete elements[recordId];
  expect(await run({ ...project, elements }, spec, ids)).toMatchObject({ roomFinish: { layers: { status: "missing", sourceId: recordId } } });
});

it("keeps an unread or missing finish, and an unread finish type, apart from an absent finish", async () => {
  const ids = ["room", "lower", "floor", "floor-type", "ceiling", "structure", "upper"];
  expect(await run(model, { ...probe, floorFinishId: "finish" }, ids)).toMatchObject({ roomFinish: { status: "unread", sourceId: "finish" } });
  expect(await run(model, { ...probe, floorFinishId: "finish" }, [...ids, "finish"])).toMatchObject({
    roomFinish: { status: "placed_at_point", material: { status: "unread", sourceId: "finish-type" } },
  });
  expect(await run(model, { ...probe, floorFinishId: "gone" })).toMatchObject({ roomFinish: { status: "missing", sourceId: "gone" } });
});

it("names a record copied from a linked model apart from a native one, and never reads a broken stamp as native", async () => {
  const stamped = (id: string, linkedCopy: Record<string, unknown>): ModelState["elements"] => {
    const el = model.elements[id];
    if (!el || (el.kind !== "ceiling" && el.kind !== "component")) throw new Error(`No ${id} fixture.`);
    return { [id]: { ...el, provenance: { linkedCopy } } as unknown as typeof el };
  };
  const linked: ModelState = { ...model, elements: {
    ...model.elements,
    ...stamped("ceiling", { linkId: "arch-link", globalId: "2O2Fr$t4X7Zf8NOew3FLOH", version: "v7", fingerprint: "f1" }),
    ...stamped("finish", { linkId: "arch-link", globalId: "", version: "v7", fingerprint: "f2" }),
  } };
  expect(await run(linked, { ...probe, floorFinishId: "finish" })).toMatchObject({
    floorSlab: { status: "measured", sourceId: "floor", origin: { kind: "native" } },
    ceiling: { status: "measured", sourceId: "ceiling", origin: { kind: "linked_copy", linkId: "arch-link", globalId: "2O2Fr$t4X7Zf8NOew3FLOH", version: "v7" } },
    structureSlab: { status: "measured", origin: { kind: "native" } },
    roomFinish: { status: "placed_at_point", origin: { kind: "unreadable_link_stamp" } },
  });
});
