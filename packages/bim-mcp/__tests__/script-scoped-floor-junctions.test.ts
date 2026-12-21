/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { HOST_VOID_POINT, type BimElement } from "@permitzip/bim-kernel";
import { bindModelPacks, contribute, definePack, PACK_CONTRACT_VERSION, PackSet, unbindModelPacks } from "@permitzip/bim-kernel/packs";
import { branches, checks, defineScript, RUNNER_CONTRACT, runScript, type ScriptRunRequest } from "@permitzip/bim-script";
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
const BRANCH_SOURCE = `import { branches, defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.create(ctx, { name: "Option B" }); } });`;
const branchScript = defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.create(ctx, { name: "Option B" }); } });
const CHECKOUT_SOURCE = `import { branches, defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.checkout(ctx, { target: "Option B" }); } });`;
const checkoutScript = defineScript({ kind: "layout", reads: {}, parameters: {}, run(ctx) { branches.checkout(ctx, { target: "Option B" }); } });
const slabEdit = { type: "set_element_thickness", elementIds: ["slab"], thicknessMm: 60 } as const;
const SLAB_EDIT_SOURCE = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { kinds: ["slab"] }, parameters: {}, run(ctx) {
  ctx.edit(${JSON.stringify(slabEdit)});
} });`;
const slabEditScript = defineScript({ kind: "layout", reads: { kinds: ["slab"] }, parameters: {}, run(ctx) { ctx.edit(slabEdit); } });

function baseFixture(withCut: boolean) {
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
  return fixture;
}

function topFixture(slabOnWallLevel: boolean) {
  const fixture = twoLevels("scoped-top-slab-junction");
  fixture.ok({ type: "create_element", kind: "slab", elementId: "slab", levelId: slabOnWallLevel ? "L1" : "L2",
    placement: { kind: "area", outline: OUTLINE }, size: { thicknessMm: 20 } });
  fixture.ok({ type: "create_element", kind: "wall", elementId: "wall", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } },
    baseOffsetMm: slabOnWallLevel ? -40 : 3960, topSurface: { to: "structure", elementId: "slab" } });
  // The thicker slab now reaches below the wall base, so the wall keeps its last valid top.
  fixture.ok({ type: "set_element_thickness", elementIds: ["slab"], thicknessMm: 50 });
  expect(fixture.head.elements.wall).toMatchObject({ height: 20 });
  return fixture;
}

async function open(edit?: "level" | "slab", withCut = false, fixture = baseFixture(withCut)) {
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

it("reports the same wall top on a wall-only read with the named overhead slab on another storey", async () => {
  const env = await open(undefined, false, topFixture(false));
  try {
    const scoped = await env.call("bim_run_script");
    expect(scoped).toMatchObject({ status: "reported", report: [{ label: "Slab junction", value: {
      total: 1, by_rule: { "wall-top-slab-clearance": 1 }, findings: [{ elementIds: ["slab", "wall"] }],
    } }] });
    expect(Object.keys(env.run.mock.calls[0]![0].slice.elements).sort()).toEqual(["L1", "L2", "slab", "wall"]);
    expect((await env.call("bim_run_script", { level: undefined })).report).toEqual(scoped.report);
  } finally { await env.close(); }
});

const boundEnds = [["base", baseFixture], ["top", topFixture]] as const;

it.each(boundEnds)("keeps an off-area hosted cut on an in-area slab bound at the wall %s", async (_end, makeFixture) => {
  const env = await open(undefined, true, makeFixture(true));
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

it("checks the off-area slab in a read-only host report and warns only for the filtered report (#870)", async () => {
  const env = await open();
  try {
    const clashes = { scope: "all", types: ["junctions"], detail: "full" };
    const scoped = await env.call("bim_run_script", { clashes });
    expect(scoped).toMatchObject({
      status: "reported", nothing_changed: true,
      clashes: { ...expected, warning: expect.stringContaining("limited to a level or zone") },
    });
    const whole = await env.call("bim_run_script", { level: undefined, clashes });
    expect(whole.clashes).toMatchObject(expected);
    expect(whole.clashes).not.toHaveProperty("warning");
  } finally { await env.close(); }
});

it("checks host preview coverage independently of empty script reads (#870)", async () => {
  const env = await open("level");
  try {
    const clashes = { scope: "all", types: ["junctions"], detail: "summary" };
    const warning = expect.stringContaining("level or zone");
    // An explicit clash filter can narrow the report even when the host loaded every level.
    for (const options of [{ clashes }, { clashes, zone: "Z1" }, { level: undefined, clashes: { ...clashes, level: LEVEL } }]) {
      expect(await env.call("bim_run_script", options)).toMatchObject({
        status: "previewed", clashes: { scope: "all", detail: "summary", warning },
      });
    }
    // A zone only restricts the session when a level is named.
    for (const zone of [undefined, "Z1"]) {
      const whole = await env.call("bim_run_script", { level: undefined, zone, clashes });
      expect(whole).toMatchObject({ status: "previewed", clashes: { scope: "all", total: 1 } });
      expect(whole.clashes).not.toHaveProperty("warning");
    }
    expect(env.run.mock.calls[0]![0].slice.elements).toEqual({});
  } finally { await env.close(); }
});

it("reads the off-area slab on the branch the preview names when the thread is on another branch", async () => {
  const fixture = baseFixture(false);
  const models = startInMemoryModelServer({ branches: true });
  await models.seed({ ...fixture.head, settings: { ...fixture.head.settings, unitSystem: "metric" } });
  let script: typeof branchScript | typeof checkoutScript | typeof editScript = branchScript;
  const run = async (request: ScriptRunRequest) => ({ ok: true as const, output: await runScript(script, request), ms: 1, bytes: 100 });
  const host = createLocalHost({ server: models, repoRoot: process.cwd(), approve: "auto", runner: { id: "capture", limits: RUNNER_CONTRACT, run } });
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
  const client = new Client({ name: "scoped-branch-junctions", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  const call = async (name: "bim_apply_output" | "bim_run_script", args: Record<string, unknown>) => {
    const { content } = await client.callTool({ name, arguments: { project_id: "local", model_id: fixture.head.modelId, ...args } });
    return JSON.parse((content as { text: string }[])[0]!.text) as Record<string, unknown>;
  };
  try {
    // Starting a branch leaves this thread where it is; checking it out moves the thread onto it.
    const started = await call("bim_run_script", { script: { source: BRANCH_SOURCE } });
    expect(await call("bim_apply_output", (started.apply_with as { args: Record<string, unknown> }).args)).toMatchObject({
      status: "saved", thread: "not_switched",
    });
    script = checkoutScript;
    const checkedOut = await call("bim_run_script", { script: { source: CHECKOUT_SOURCE } });
    expect(await call("bim_apply_output", (checkedOut.apply_with as { args: Record<string, unknown> }).args)).toMatchObject({
      status: "saved", thread: "switched",
    });
    script = editScript;
    // A preview that names Main must look up the slab on Main, not on the thread's branch.
    expect(await call("bim_run_script", {
      level: LEVEL, branch: "main", script: { source: EDIT_SOURCE }, clashes: { scope: "all", types: ["junctions"], detail: "full" },
    })).toMatchObject({ status: "previewed", clashes: expected });
  } finally { await client.close(); await models.close(); }
});

it("reports the top clearance in touched-scope preview clashes when only the named slab changes", async () => {
  const env = await open("slab", false, topFixture(true));
  try {
    const options = { clashes: { scope: "touched", types: ["junctions"], detail: "full" } };
    const scoped = await env.call("bim_run_script", options);
    expect(scoped).toMatchObject({ status: "previewed", clashes: { total: 1, findings: [{
      rule: "wall-top-slab-clearance", elementIds: ["slab", "wall"], message: expect.stringContaining("40 mm too high"),
    }] } });
    expect((await env.call("bim_run_script", { ...options, level: undefined })).clashes).toEqual(scoped.clashes);
  } finally { await env.close(); }
});

it("includes a wall-to-slab warning in clashes: true and respects an explicit hard-only check", async () => {
  const env = await open("slab", false, topFixture(true));
  try {
    expect(await env.call("bim_run_script", { clashes: true })).toMatchObject({
      status: "previewed",
      clashes: {
        scope: "touched", detail: "compact", by_severity: { error: 0, warning: 1 },
        findings: [{ rule: "wall-top-slab-clearance", severity: "warning", elements: ["slab", "wall"] }],
      },
    });
    expect(await env.call("bim_run_script", { clashes: { types: ["hard"] } })).toMatchObject({
      status: "previewed", clashes: { total: 0 },
    });
  } finally { await env.close(); }
});

it.each(boundEnds)("keeps a cut in touched-scope preview clashes when only the slab bound at the wall %s changes", async (_end, makeFixture) => {
  const env = await open("slab", true, makeFixture(true));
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
