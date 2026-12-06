/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOST_VOID_POINT, type BimElement } from "@permitzip/bim-kernel";
import { bindModelPacks, contribute, definePack, PACK_CONTRACT_VERSION, PackSet, unbindModelPacks } from "@permitzip/bim-kernel/packs";
import { checks, defineScript, RUNNER_CONTRACT, runScript, type ScriptRunRequest } from "@permitzip/bim-script";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { createBimToolServer, LOCAL_SCHEMAS } from "../src";
import { createLocalHost, startInMemoryModelServer } from "../src/local";

const LEVEL = "Level 1";
const RULE = "wall-floor-junction-clearance";
const OUTLINE = [{ x: -500, y: -500 }, { x: 6500, y: -500 }, { x: 6500, y: 1000 }, { x: -500, y: 1000 }];
const cutKind = "floorfixture.shaft";
const cutPack = definePack({ id: "floorfixture", name: "Floor-cut fixture", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
  contribute(HOST_VOID_POINT, [{ kind: cutKind, label: "Shaft", hostKinds: ["slab"],
    voidOf: (shaft, host) => ({ elementId: shaft.id, hostId: host.id, profile: OUTLINE, role: "open" }),
  }]),
]);
const READ_SOURCE = `import { checks, defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { kinds: ["wall"] }, parameters: {}, run(ctx) {
  ctx.report("Slab junction", checks.clashReport(ctx, { types: ["junctions"], detail: "full" }));
} });`;
const readScript = defineScript({ kind: "layout", reads: { kinds: ["wall"] }, parameters: {}, run(ctx) {
  ctx.report("Slab junction", checks.clashReport(ctx, { types: ["junctions"], detail: "full" }));
} });
const previewEdit = { type: "create_level", levelId: "preview-level", name: "Preview level", elevationMm: 8000 } as const;
const EDIT_SOURCE = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { ctx.edit(${JSON.stringify(previewEdit)}); } });`;
const editScript = defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { ctx.edit(previewEdit); } });
const slabEdit = { type: "set_element_thickness", elementIds: ["slab"], thicknessMm: 60 } as const;
const SLAB_EDIT_SOURCE = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { kinds: ["slab"] }, parameters: {}, run(ctx) {
  ctx.edit(${JSON.stringify(slabEdit)});
} });`;
const slabEditScript = defineScript({ kind: "layout", reads: { kinds: ["slab"] }, parameters: {}, run(ctx) { ctx.edit(slabEdit); } });

async function open(edit?: "level" | "slab", withCut = false) {
  const fixture = twoLevels("scoped-floor-junctions");
  fixture.ok({ type: "create_level", levelId: "head", name: "Wall head", elevationMm: withCut ? 420 : 4160 });
  fixture.ok({ type: "create_element", kind: "slab", elementId: "slab", levelId: withCut ? "L1" : "L2",
    placement: { kind: "area", outline: OUTLINE }, size: { thicknessMm: 200 } });
  fixture.ok({ type: "create_element", kind: "slab", elementId: "other-slab", levelId: "L2",
    placement: { kind: "area", outline: OUTLINE.map(p => ({ ...p, x: p.x + 15000 })) }, size: { thicknessMm: 200 } });
  fixture.ok({ type: "create_element", kind: "wall", elementId: "wall", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } },
    size: { thicknessMm: 200 }, topLevelId: "head",
    baseSurface: { to: "floor", elementId: "slab", ...(withCut ? { face: "underside", offsetMm: 500 } : { offsetMm: 40 }) } });
  // The wall retains its last valid body when the selected slab face would put the intended base above the head.
  if (withCut) fixture.ok({ type: "set_element_thickness", elementIds: ["slab"], thicknessMm: 50 });
  else fixture.ok({ type: "update_level", levelId: "L2", elevationMm: 4150 });
  expect(fixture.head.elements.wall).toMatchObject({ height: 120, placement: { startOffsetMm: withCut ? 300 : 4040 } });
  const models = startInMemoryModelServer();
  const packs = withCut ? PackSet.create([cutPack]) : undefined;
  if (packs) bindModelPacks(fixture.head.modelId, packs);
  const elements = withCut ? { ...fixture.head.elements, shaft: {
    id: "shaft", kind: cutKind, hostId: "slab", version: 1, authoredRev: {},
    partition: { level: "Level 2", zone: "Z1", discipline: "architecture" },
  } as unknown as BimElement } : fixture.head.elements;
  await models.seed({ ...fixture.head, elements, settings: { ...fixture.head.settings, unitSystem: "metric" } });
  const script = edit === "slab" ? slabEditScript : edit === "level" ? editScript : readScript;
  const source = edit === "slab" ? SLAB_EDIT_SOURCE : edit === "level" ? EDIT_SOURCE : READ_SOURCE;
  const run = jest.fn(async (request: ScriptRunRequest) => ({
    ok: true as const, output: await runScript(script, { ...request, packs }), ms: 1, bytes: 100,
  }));
  const host = createLocalHost({ server: models, repoRoot: process.cwd(), runner: { id: "capture", limits: RUNNER_CONTRACT, run } });
  const access = jest.spyOn(host, "withModel");
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
  const client = new Client({ name: "scoped-floor-junctions", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    run, access, revision: fixture.head.revision,
    async call(name: "bim_check_output" | "bim_run_script", options: Record<string, unknown> = {}) {
      const { content } = await client.callTool({ name, arguments: {
        project_id: "local", model_id: fixture.head.modelId, level: LEVEL,
        script: { source }, ...options,
      } });
      return JSON.parse((content as { text: string }[])[0]!.text) as Record<string, unknown>;
    },
    async close() { if (packs) unbindModelPacks(fixture.head.modelId); access.mockRestore(); await client.close(); await models.close(); },
  };
}

const expected = {
  total: 1, by_rule: { [RULE]: 1 }, findings: [expect.objectContaining({
    rule: RULE, elementIds: ["slab", "wall"],
    message: expect.stringMatching(/110 mm below the slab top.*planned 40 mm above/),
    at: { level: LEVEL, x_ft: 0, y_ft: 0, z_ft: expect.closeTo(4040 / 304.8, 4) },
  })],
};

it("keeps an off-area named slab and its datum in script reads and reports the same wall-base finding as a full run", async () => {
  const env = await open();
  try {
    expect(await env.call("bim_check_output")).toMatchObject({ status: "ok", reads: {
      revision: env.revision, elements: 5, kinds: { wall: 1, level: 3, slab: 1 },
    } });
    const scoped = await env.call("bim_run_script");
    expect(scoped).toMatchObject({ status: "reported", nothing_changed: true, report: [{ label: "Slab junction", value: expected }] });
    expect(Object.keys(env.run.mock.calls[0]![0].slice.elements).sort()).toEqual(["L1", "L2", "head", "slab", "wall"]);
    const whole = await env.call("bim_run_script", { level: undefined });
    expect(whole.report).toEqual(scoped.report);
  } finally { await env.close(); }
});

it("keeps an off-area hosted cut when the slab itself is already in scope", async () => {
  const env = await open(undefined, true);
  try {
    expect(await env.call("bim_run_script")).toMatchObject({
      status: "reported", report: [{ label: "Slab junction", value: { total: 0 } }],
    });
    expect(env.run.mock.calls[0]![0].slice.elements.shaft).toMatchObject({ kind: cutKind, hostId: "slab" });
    expect(env.access.mock.calls.map(([, args]) => args.level)).toEqual([LEVEL, undefined]);
  } finally { await env.close(); }
});

it("reads the off-area slab for host preview clashes while sending no records to a script with empty reads", async () => {
  const env = await open("level");
  try {
    expect(await env.call("bim_run_script", { clashes: { scope: "all", types: ["junctions"], detail: "full" } })).toMatchObject({
      status: "previewed", clashes: expected,
    });
    expect(env.run.mock.calls[0]![0].slice.elements).toEqual({});
    expect(env.access.mock.calls.map(([, args]) => args.level)).toEqual([LEVEL, undefined]);
  } finally { await env.close(); }
});

it("keeps a cut in touched-scope preview clashes when the edit changes just the slab", async () => {
  const env = await open("slab", true);
  try {
    expect(await env.call("bim_check_output")).toMatchObject({ status: "ok", reads: { elements: 1, kinds: { slab: 1 } } });
    expect(env.access.mock.calls.map(([, args]) => args.level)).toEqual([LEVEL]);
    env.access.mockClear();
    expect(await env.call("bim_run_script", { clashes: { scope: "touched", types: ["junctions"], detail: "full" } })).toMatchObject({
      status: "previewed", clashes: { total: 0 },
    });
    expect(Object.keys(env.run.mock.calls[0]![0].slice.elements)).toEqual(["slab"]);
    expect(env.access.mock.calls.map(([, args]) => args.level)).toEqual([LEVEL, undefined]);
  } finally { await env.close(); }
});
