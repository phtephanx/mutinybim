/** @jest-environment node */
import { resolve } from "node:path";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { MeshCache } from "@permitzip/bim-geometry";
import { DEFAULT_SETTINGS, executeCommand, partDefinition, setPartMeshProvider, type Command, type ModelState, type Sketch } from "@permitzip/bim-kernel";
import { evaluateClashReport, evaluateSelfClashes, parseScriptOutput, sliceModel } from "@permitzip/bim-script";
import { LocalScriptRunner } from "@permitzip/bim-script-runner/local";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";

const runner = new LocalScriptRunner({ repoRoot: resolve(__dirname, "../../..") });
beforeAll(async () => {
  installFirstPartyAddOns();
  setPartMeshProvider(new MeshCache(await nodeManifoldEngine()));
});
afterAll(() => {
  setPartMeshProvider(null);
  runner.dispose();
});

function edit(model: ModelState, command: Command): ModelState {
  const r = executeCommand(model, command);
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
}

// The trim projects 8 mm beyond the cabinet (x=250), ending 20 mm short
// of the closest stub. A hull across the two creates a false intersection.
function rectangle(id: string, endX: number, endY: number): Sketch {
  const corners = [[-250, -220], [endX, -220], [endX, endY], [-250, endY]] as const;
  const points = corners.map(([u, v], i) => ({ id: id + i, u, v }));
  return {
    id, name: id, plane: "base", points,
    entities: [{ kind: "rectangle", id: id + "-rect", corners: [id + 0, id + 1, id + 2, id + 3] }],
    constraints: points.map(({ id: point, u, v }) => ({ kind: "fix", point, u, v })),
  };
}

function fixture(depthMm: number, reverse: boolean): ModelState {
  const empty: ModelState = { modelId: "trim", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const level = edit(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  const stubs = partDefinition("Stubs", {
    typeName: "Bundle", category: "generic", typeParams: [], typeValues: {}, connectors: [],
    instanceParams: [{ name: "room", label: "Serves", kind: "text" }],
    geometry: [50, 140, 230, 320].map(z => ({ kind: "cylinder", axis: "x", center: [200, 50, z], radius: 30, height: 400 })),
    symbol: [{ kind: "text", at: [0, 0], text: "B", heightMm: 50 }], tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "test" },
  });
  const cabinet = partDefinition("Cabinet", {
    ...stubs, typeName: "Cabinet", category: "electrical_equipment", geometry: [],
    model: {
      id: "case", planDisplay: "model", referencePlanes: [], types: [],
      sketches: [rectangle("body", 250, 220), rectangle("trim", 258, 0)],
      features: ["body", "trim"].map(sketch => ({ kind: "extrude", id: sketch + "-solid", name: sketch, operation: "join", sketch, start: 0, end: 380 })),
    },
  });
  const parts: Command[] = [
    { type: "place_part", partId: "unit", typeId: "unit-type", partType: cabinet, mark: "C", levelId: "L1", position: { x: 0, y: 0 } },
    { type: "place_part", partId: "bundle", typeId: "bundle-type", partType: stubs, mark: "B", levelId: "L1", position: { x: 250 - depthMm, y: 0 } },
  ];
  return (reverse ? parts.reverse() : parts).reduce(edit, level);
}

describe.each([false, true])("modeled part clash parity, reversed %s", reverse => {
  it.each([-10, 0, 6.3].flatMap(depth => ["unit", "bundle"].map(id => ({ depth, id }))))("agrees after editing $id metadata at $depth mm", async ({ depth, id }) => {
    const model = fixture(depth, reverse);
    const source = `import { defineScript, checks, units } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {
  const ids = ["${id}"];
  const hard = opts => checks.clashes(ctx, { types: ["hard"], ...opts }).length;
  ctx.report("before", hard({}));
  ctx.edit({ type: "set_parameters", id: ids[0], scope: "instance", values: {room: "Lobby"} });
  ctx.report("after", hard({}));
  ctx.report("involving", hard({ids, involving:true, tolerance:units.mm(0.01)}));
  ctx.report("touched", hard({scope:"touched"}));
  ctx.report("soft", checks.clashes(ctx, {types:["soft"]}).length);
}});`;
    const result = await runner.run({ source, scriptHash: "sha256:modeled-clash", values: {}, slice: sliceModel(model, { all: true }) });
    if (!result.ok) throw new Error(result.message);
    const output = parseScriptOutput(result.output);
    if (output.kind !== "edits") throw new Error(output.kind);
    const after = output.batches.reduce(edit, model);
    const original = model.elements[id];
    expect(after.elements[id + "-type"]).toEqual(model.elements[id + "-type"]);
    expect(after.elements[id]).toMatchObject({ ...original, version: expect.any(Number), authoredRev: expect.anything(), values: { room: "Lobby" } });
    const expected = depth > 0 ? 1 : 0;
    expect(evaluateClashReport(after, { scope: "touched", types: ["hard"] }, [id], model).total).toBe(expected);
    const guard = evaluateSelfClashes(model, output);
    expect(guard.total).toBe(expected);
    if (expected) expect(guard.warnings[0]?.message).toContain('0.248"');
    expect(output.report?.map(row => row.value)).toEqual([expected, expected, expected, expected, 1 - expected]);
  }, 60000);
});
