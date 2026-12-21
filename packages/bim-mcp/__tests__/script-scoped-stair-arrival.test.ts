/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { HOST_VOID_POINT, type BimElement } from "@permitzip/bim-kernel";
import { bindModelPacks, contribute, definePack, PACK_CONTRACT_VERSION, PackSet, unbindModelPacks } from "@permitzip/bim-kernel/packs";
import type { ScriptReads } from "@permitzip/bim-library";
import { LINT_RULE_POINT } from "@permitzip/bim-lint";
import { building, checks, defineScript, RUNNER_CONTRACT, runScript, units, type ClashReport, type ScriptRunRequest } from "@permitzip/bim-script";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { createBimToolServer, LOCAL_SCHEMAS } from "../src";
import { createLocalHost, startInMemoryModelServer } from "../src/local";

installFirstPartyAddOns();

const rule = "architecture.stair_arrival";
const outline = [{ x: -1000, y: -2000 }, { x: 8000, y: -2000 }, { x: 8000, y: 2000 }, { x: -1000, y: 2000 }];
const holes = (x: number) => [[{ x: -500, y: -1500 }, { x, y: -1500 }, { x, y: 1500 }, { x: -500, y: 1500 }]];
const cutKind = "arrivalfixture.shaft";
const cutPack = definePack({ id: "arrivalfixture", name: "Arrival cut", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
  contribute(HOST_VOID_POINT, [{ kind: cutKind, label: "Shaft", hostKinds: ["slab"],
    voidOf: (shaft, host) => ({ elementId: shaft.id, hostId: host.id, profile: outline, role: "open" }),
  }]),
]);
const edits = {
  create: { type: "create_element", kind: "architecture.stair", elementId: "stair", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 4760, y: 0 } }, size: { widthMm: 1000 },
    values: { "architecture.top_level": "L2", "architecture.risers": 18, "architecture.arrival_slab": "floor" } },
  gap: { type: "set_element_placement", elementId: "floor", placement: {
    kind: "area", levelId: "L2", vertical: "top", offsetMm: 0, outline, holes: holes(5260),
  } },
  raise: { type: "update_level", levelId: "L2", elevationMm: 3200 },
  remove: { type: "delete_elements", ids: ["floor"], policy: "disconnect" },
} as const;

async function open(edit?: keyof typeof edits | "insert", requestReads?: ScriptReads, implicitTop = false) {
  const fixture = twoLevels("scoped-stair-arrival");
  fixture.ok({ type: "update_level", levelId: "L2", elevationMm: 3000 });
  fixture.ok({ type: "create_element", kind: "slab", elementId: "floor", levelId: "L2",
    placement: { kind: "area", outline, holes: holes(edit === "gap" || edit === "create" || edit === "insert" ? 4760 : 5260) }, size: { thicknessMm: 200 } });
  fixture.ok({ type: "create_element", kind: "slab", elementId: "unrelated", levelId: "L2",
    placement: { kind: "area", outline: outline.map(p => ({ ...p, x: p.x + 15000 })) }, size: { thicknessMm: 200 } });
  if (edit === "insert" || implicitTop) fixture.ok({ ...edits.create, values: { "architecture.risers": 18, "architecture.arrival_slab": "floor" } });
  else if (edit !== "create") fixture.ok(edits.create);

  const models = startInMemoryModelServer({ branches: true });
  const packs = edit === "create" ? PackSet.create([cutPack]) : undefined;
  if (packs) bindModelPacks(fixture.head.modelId, packs);
  const elements = !packs ? fixture.head.elements : { ...fixture.head.elements, shaft: {
    id: "shaft", kind: cutKind, hostId: "floor", version: 1, authoredRev: {},
    partition: { level: "Level 1", zone: "Z1", discipline: "architecture" },
  } as unknown as BimElement };
  await models.seed({ ...fixture.head, elements, settings: { ...fixture.head.settings, unitSystem: "metric" } });
  const reads = requestReads ?? { ids: [edit === "raise" ? "L2" : edit ? "floor" : "stair"] };
  const script = defineScript({
    kind: "layout", reads, parameters: {}, run(ctx) {
      if (edit === "insert") building.level(ctx, { name: "Mezzanine", elevation: units.mm(2500) });
      else if (edit) ctx.edit(edits[edit]);
      if (!edit || edit === "create") ctx.report("Arrival", checks.stairArrival(ctx, "stair"));
      ctx.report("Junctions", checks.clashReport(ctx, { scope: edit ? "touched" : "all", types: ["junctions"], detail: "full" }));
    },
  });
  const source = `import { building, checks, defineScript, units } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: ${JSON.stringify(reads)}, parameters: {}, run(ctx) {
  ${edit === "insert" ? 'building.level(ctx, { name: "Mezzanine", elevation: units.mm(2500) });' : edit ? `ctx.edit(${JSON.stringify(edits[edit])});` : ""}
  ${!edit || edit === "create" ? 'ctx.report("Arrival", checks.stairArrival(ctx, "stair"));' : ""}
  ctx.report("Junctions", checks.clashReport(ctx, { scope: "${edit ? "touched" : "all"}", types: ["junctions"], detail: "full" }));
} });`;
  const run = jest.fn(async (request: ScriptRunRequest) => ({
    ok: true as const, output: await runScript(script, { ...request, packs }), ms: 1, bytes: 100,
  }));
  const host = createLocalHost({ server: models, repoRoot: process.cwd(), runner: { id: "capture", limits: RUNNER_CONTRACT, run } });
  const access = jest.spyOn(host, "withModel");
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
  const client = new Client({ name: "scoped-stair-arrival", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    run, access,
    async startBranch(name: string) {
      const actions = await host.branches!({}, "local");
      // Starting a branch leaves the thread where it is; checking it out moves the thread there.
      const started = await host.withModel({}, { project_id: "local", model_id: fixture.head.modelId }, session => actions.start({ session, name }));
      const checkedOut = await host.withModel({}, { project_id: "local", model_id: fixture.head.modelId }, session => actions.checkout({ session, target: name }));
      return { started, checkedOut };
    },
    async call(level?: string, clashes: unknown = { scope: "touched", types: ["junctions"], detail: "full" }, branch?: string) {
      const { content } = await client.callTool({ name: "bim_run_script", arguments: {
        project_id: "local", model_id: fixture.head.modelId, level, branch, script: { source }, clashes,
      } });
      return JSON.parse((content as { text: string }[])[0]!.text) as Record<string, unknown>;
    },
    async close() { if (packs) unbindModelPacks(fixture.head.modelId); access.mockRestore(); await client.close(); await models.close(); },
  };
}

const issue = { total: 1, by_rule: { [rule]: 1 }, findings: [{ rule, elementIds: ["floor", "stair"] }] };

it("loads only the named upper slab and levels when the script reads the lower stair", async () => {
  const env = await open();
  try {
    const scoped = await env.call("Level 1");
    expect(scoped).toMatchObject({ status: "reported", report: [
      { label: "Arrival", value: { status: "invalid", gapMm: 500 } },
      { label: "Junctions", value: issue },
    ] });
    expect(Object.keys(env.run.mock.calls[0]![0].slice.elements).sort()).toEqual(["L1", "L2", "floor", "stair"]);
    expect((await env.call()).report).toEqual(scoped.report);
  } finally { await env.close(); }
});

it("warns on a scoped reads.all while resolving an implicit upper level (#870)", async () => {
  const env = await open(undefined, { all: true }, true);
  try {
    const scoped = await env.call("Level 1");
    expect(scoped.report).toMatchObject([
      { label: "Arrival", value: { status: "invalid", gapMm: 500 } },
      { label: "Junctions", value: { ...issue, warning: expect.stringContaining("level or zone") } },
    ]);
    expect(env.run.mock.calls[0]![0].slice.complete).toBeUndefined();
    const whole = await env.call();
    expect(whole.report).toMatchObject([{ label: "Arrival" }, { label: "Junctions", value: issue }]);
    expect(whole.report).not.toHaveProperty("1.value.warning");
  } finally { await env.close(); }
});

it("reads the off-area stair on Main when the thread is on another branch", async () => {
  const env = await open("gap");
  try {
    expect(await env.startBranch("Option B")).toMatchObject({ started: { status: "started", thread: "not_switched" }, checkedOut: { status: "checked_out", thread: "switched" } });
    expect(await env.call("Level 2")).toMatchObject({ status: "previewed", clashes: issue });
    expect(env.run.mock.calls[0]![0].slice.branch?.name).toBe("Option B");

    env.access.mockClear();
    const main = await env.call("Level 2", undefined, "main");
    expect(main).toMatchObject({ status: "previewed", clashes: issue, report: [{ label: "Junctions", value: issue }] });
    expect(main.clashes).toMatchObject({ findings: [{ message: expect.stringContaining("500 mm") }] });
    expect(env.run.mock.calls[1]![0].slice.branch).toBeNull();
    // The script and preview share the same off-area lookup.
    expect(env.access.mock.calls.map(([, args]) => [args.level, args.branch])).toEqual([["Level 2", "main"], [undefined, "main"]]);
  } finally { await env.close(); }
});

it.each(["gap", "raise", "remove"] as const)("rechecks the off-area stair on an upper-floor edit (%s)", async edit => {
  const env = await open(edit);
  try {
    const scoped = await env.call("Level 2");
    expect(scoped).toMatchObject({ status: "previewed", clashes: issue, report: [{ label: "Junctions", value: issue }] });
    expect((await env.call()).clashes).toEqual(scoped.clashes);
    if (edit === "remove") expect(scoped.clashes).toMatchObject({ findings: [{ subject: "missing" }] });
    if (edit === "raise") expect(scoped.clashes).toMatchObject({ findings: [{ at: { z_ft: expect.closeTo(3200 / 304.8, 4) } }] });
    if (edit === "gap") {
      expect(scoped.clashes).toMatchObject({ findings: [{ message: expect.stringContaining("500 mm") }] });
      expect(await env.call("Level 2", { types: ["hard"] })).toMatchObject({ clashes: { total: 0 } });
    }
  } finally { await env.close(); }
});

it.each([{ levels: true }, { levels: true, kinds: ["wall"] }, { levels: true, ids: ["unrelated"] }])(
  "checks the upper storey after a level edit with reads %j", async reads => {
    const env = await open("raise", reads);
    try {
      expect(await env.call("Level 2", {})).toMatchObject({
        status: "previewed", clashes: { by_rule: { [rule]: 1 } }, report: [{ label: "Junctions", value: issue }],
      });
      const expectedIds = ["L1", "L2", "floor", "stair", ...("ids" in reads ? ["unrelated"] : [])];
      expect(Object.keys(env.run.mock.calls[0]![0].slice.elements).sort()).toEqual(expectedIds);
    } finally { await env.close(); }
  },
);

it("reads a shaft outside the scoped area even when the stair is first created by the script", async () => {
  const env = await open("create", { all: true });
  try {
    const scoped = await env.call("Level 2");
    expect(scoped).toMatchObject({
      status: "previewed", clashes: { findings: [{ rule, subject: "unknown" }] },
      report: [
        { label: "Arrival", value: { status: "unknown", reason: expect.stringMatching(/cutter/) } },
        { label: "Junctions", value: { findings: [{ rule, subject: "unknown" }] } },
      ],
    });
    expect(env.run.mock.calls[0]![0].slice.elements.shaft).toMatchObject({ kind: cutKind, hostId: "floor" });
    expect((await env.call()).report).toEqual(scoped.report);
  } finally { await env.close(); }
});

it("rechecks a stair with an implicit top after building.level inserts a new story", async () => {
  const env = await open("insert", { levels: true, kinds: ["wall"] });
  try {
    const scoped = await env.call("Level 2");
    expect(scoped).toMatchObject({
      status: "previewed", clashes: issue, report: [{ label: "Junctions", value: issue }],
    });
    expect(scoped.clashes).toMatchObject({ findings: [{ message: expect.stringContaining("500 mm above") }] });
    expect((await env.call()).clashes).toEqual(scoped.clashes);
  } finally { await env.close(); }
});

async function previewUnboundStair(level?: string, packs?: PackSet) {
  const fixture = twoLevels("scoped-stair-unbound");
  fixture.ok({ type: "update_level", levelId: "L2", elevationMm: 3000 });
  fixture.ok({ type: "create_element", kind: "slab", elementId: "floor", levelId: "L2",
    placement: { kind: "area", outline, holes: holes(5260) }, size: { thicknessMm: 200 } });
  fixture.ok({ ...edits.create, values: { "architecture.top_level": "L2", "architecture.risers": 18 } });
  const models = startInMemoryModelServer();
  await models.seed({ ...fixture.head, settings: { ...fixture.head.settings, unitSystem: "metric" } });

  // No in-script check: the script reads its level and adds one wall there.
  const wall = { type: "create_element", kind: "wall", elementId: "wall", levelId: "L1",
    placement: { kind: "line", start: { x: 0, y: 5000 }, end: { x: 6000, y: 5000 } }, size: { thicknessMm: 200 } } as const;
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) { ctx.edit(wall); } });
  const source = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) { ctx.edit(${JSON.stringify(wall)}); } });`;
  const run = async (request: ScriptRunRequest) => ({ ok: true as const, output: await runScript(script, { ...request, packs }), ms: 1, bytes: 100 });
  const host = createLocalHost({ server: models, repoRoot: process.cwd(), runner: { id: "capture", limits: RUNNER_CONTRACT, run } });
  const access = jest.spyOn(host, "withModel");
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
  const client = new Client({ name: "scoped-stair-unbound", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  if (packs) bindModelPacks(fixture.head.modelId, packs);
  try {
    await Promise.all([client.connect(a), server.connect(b)]);
    const { content } = await client.callTool({ name: "bim_run_script", arguments: {
      project_id: "local", model_id: fixture.head.modelId, level, script: { source },
      clashes: { scope: "all", types: ["junctions"], detail: "full" },
    } });
    const preview = JSON.parse((content as { text: string }[])[0]!.text) as { status: string; clashes: ClashReport };
    expect(preview.status).toBe("previewed");
    return { clashes: preview.clashes, levels: access.mock.calls.map(([, args]) => args.level) };
  } finally {
    if (packs) unbindModelPacks(fixture.head.modelId);
    access.mockRestore();
    await client.close();
    host.dispose();
    await models.close();
  }
}

it("stays inside the area when the stair there names no slab", async () => {
  const scoped = await previewUnboundStair("Level 1");
  expect(scoped.clashes).toMatchObject({ total: 0 });
  // A whole-model lookup would add a trailing undefined.
  expect(scoped.levels).toStrictEqual(["Level 1"]);
});

it("loads another junction rule's off-area input even when the stair names no arrival slab", async () => {
  const id = "arrivalfixture.stair_clearance";
  const pack = definePack({ id: "arrivalfixture", name: "Stair clearance", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` }, [
    contribute(LINT_RULE_POINT, [{
      id, title: "Check overhead slab", pack: "arrivalfixture", version: 1, coordinationGroup: "junctions",
      severity: "warning", scope: "element", kinds: ["architecture.stair"], reads: ["slab"],
      dependencyIds: () => ["floor"],
      run(ctx, stair) {
        const slab = ctx.model.elements.floor;
        if (slab?.kind === "slab") ctx.emit({
          rule: id, severity: "warning", elementIds: [stair.id, slab.id], message: "Review overhead slab clearance.",
          at: { level: ctx.levelNameOf(stair), x_ft: 0, y_ft: 0, z_ft: 0 },
        });
      },
    }]),
  ]);
  const packs = PackSet.create([pack]);
  const whole = await previewUnboundStair(undefined, packs);
  expect(whole.clashes).toMatchObject({ total: 1, findings: [{ rule: id, elementIds: ["floor", "stair"] }] });
  const scoped = await previewUnboundStair("Level 1", packs);
  expect(whole.clashes).not.toHaveProperty("warning");
  expect(scoped.clashes).toEqual({ ...whole.clashes, warning: expect.stringContaining("level or zone") });
  expect(scoped.levels).toStrictEqual(["Level 1", undefined]);
});
