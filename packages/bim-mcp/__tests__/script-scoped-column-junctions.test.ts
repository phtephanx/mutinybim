/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { installFirstPartyAddOns, STRUCTURAL_ADDON } from "@permitzip/bim-first-party";
import { HOST_VOID_POINT, type BimElement } from "@permitzip/bim-kernel";
import { bindModelPacks, contribute, definePack, PACK_CONTRACT_VERSION, PackSet, unbindModelPacks } from "@permitzip/bim-kernel/packs";
import { defineScript, RUNNER_CONTRACT, runScript, type ScriptRunRequest } from "@permitzip/bim-script";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { createBimToolServer, LOCAL_SCHEMAS } from "../src";
import { createLocalHost, startInMemoryModelServer } from "../src/local";

installFirstPartyAddOns();

const cutKind = "columnfixture.shaft";
const cutPack = definePack({ id: "columnfixture", name: "Column cut", version: "1.0.0", kernel: "^" + PACK_CONTRACT_VERSION }, [
  contribute(HOST_VOID_POINT, [{ kind: cutKind, label: "Shaft", hostKinds: ["slab"], voidOf: () => null }]),
]);

function place(elementId: string, x: number, gap: number, levelId: "L1" | "L2" = "L2") {
  // The column head is 1,000 mm above Level 1. Level 2 is at 4,000 mm.
  const offset = levelId === "L2" ? gap - 3000 : gap + 1000;
  return { type: "set_element_placement", elementId, placement: {
    kind: "line", levelId, start: { x, y: -500 }, end: { x, y: 500 },
    startOffsetMm: offset, endOffsetMm: offset, lateral: "center", vertical: "bottom",
  } } as const;
}

/** `beamLevel` "L1" puts each beam on its post's storey. `kinds` is what the script reads. */
async function open(scenario: "report" | "rename" | "raise" | "raise-post" | "change-post-base" | "remove-beam" | "missing-post" | "remove-cut" | "rename-competitor" = "raise", beamLevel: "L1" | "L2" = "L2", kinds: readonly string[] = ["beam"]) {
  const m = twoLevels("scoped-column-junctions");
  m.ok({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
  for (const [suffix, x, gap] of [["", 0, 0], ["-other", 2000, 80]] as const) {
    const columnId = "post" + suffix, targetId = "beam" + suffix;
    const underSlab = (scenario === "remove-cut" || scenario === "rename-competitor") && !suffix;
    m.ok({ type: "create_element", kind: "column", elementId: columnId, levelId: "L1",
      placement: { kind: "point", position: { x, y: 0 } }, size: { widthMm: 80, depthMm: 120, heightMm: underSlab ? 3770 : 1000 } });
    if (underSlab) {
      const outline = [{ x: -500, y: -500 }, { x: 500, y: -500 }, { x: 500, y: 500 }, { x: -500, y: 500 }];
      m.ok({ type: "create_element", kind: "slab", elementId: "slab", levelId: "L2",
        placement: { kind: "area", outline }, size: { thicknessMm: 200 } });
      m.ok({ type: "struct.create_column_head_contact", id: "joint", columnId, targetId: "slab" });
      continue;
    }
    m.ok({ type: "create_element", kind: "beam", elementId: targetId, levelId: beamLevel,
      placement: { kind: "line", start: { x, y: -500 }, end: { x, y: 500 } }, size: { widthMm: 80, depthMm: 160 } });
    m.ok(place(targetId, x, gap, beamLevel));
    m.ok({ type: "struct.create_column_head_contact", id: "joint" + suffix, columnId, targetId });
  }
  if (scenario === "change-post-base") {
    // Change the base reference after attaching the post, keeping its head at 1,000 mm.
    m.ok({ type: "create_level", levelId: "L0", name: "Other Lower", elevationMm: -1000 });
    m.ok({ type: "set_element_placement", elementId: "post", placement: {
      kind: "point", levelId: "L0", position: { x: 0, y: 0 }, offsetMm: 1000, rotationDeg: 0,
    } });
    expect(m.head.elements.post).toMatchObject({ placement: { levelId: "L0" }, partition: { level: "Level 1" } });
    expect(m.head.elements.joint?.partition?.level).toBe("Level 1");
  }
  if (scenario === "missing-post") m.ok({ type: "delete_elements", ids: ["post"], policy: "disconnect" });
  if (scenario === "rename-competitor") {
    m.ok({ type: "create_level", levelId: "L3", name: "Level 02", elevationMm: 3970 });
  }
  const models = startInMemoryModelServer();
  const elements = { ...m.head.elements };
  if (scenario === "rename-competitor") {
    const slab = elements.slab;
    if (slab?.kind !== "slab") throw new Error("Missing slab");
    const legacy = { ...slab, partition: { level: "Level 2", zone: "Z1", discipline: "structural" } };
    delete legacy.placement;
    elements.slab = legacy;
  }
  const packs = scenario === "remove-cut" ? PackSet.create([STRUCTURAL_ADDON, cutPack]) : undefined;
  if (packs) {
    bindModelPacks(m.head.modelId, packs);
    elements.shaft = { id: "shaft", kind: cutKind, hostId: "slab", version: 1, authoredRev: {},
      partition: { level: "Level 2", zone: "Z1", discipline: "architecture" } } as unknown as BimElement;
  }
  for (const id of ["post-other", "joint-other"]) {
    const el = elements[id]!;
    elements[id] = { ...el, partition: { ...el.partition!, zone: "Z2" } };
  }
  await models.seed({ ...m.head, elements });
  const edit = scenario === "remove-beam" || scenario === "remove-cut"
    ? { type: "delete_elements", ids: [scenario === "remove-cut" ? "shaft" : "beam"], policy: "disconnect" } as const
    : scenario === "rename-competitor" ? { type: "update_level", levelId: "L3", name: "Mezzanine" } as const
    : scenario === "rename" ? { type: "update_level", levelId: "L1", name: "Lower", elevationMm: 30 } as const
    : scenario === "raise-post" ? { type: "set_element_placement", elementId: "post", placement: { kind: "point", levelId: "L1", position: { x: 0, y: 0 }, offsetMm: 30, rotationDeg: 0 } } as const
    : place("beam", 0, 30, beamLevel);
  const reads = { levels: true, kinds: [...kinds] };
  const action = scenario === "report" ? 'ctx.report("Read only", true)' : `ctx.edit(${JSON.stringify(edit)})`;
  const source = `import { defineScript } from "@permitzip/bim-script";
export default defineScript({ kind: "layout", reads: ${JSON.stringify(reads)}, parameters: {},
  run(ctx) { ${action}; } });`;
  const script = defineScript({ kind: "layout", reads, parameters: {}, run(ctx) {
    if (scenario === "report") ctx.report("Read only", true);
    else ctx.edit(edit);
  } });
  const run = jest.fn(async (request: ScriptRunRequest) => ({ ok: true as const, output: await runScript(script, packs ? { ...request, packs } : request), ms: 1, bytes: 100 }));
  const host = createLocalHost({ server: models, repoRoot: process.cwd(), runner: { id: "column", limits: RUNNER_CONTRACT, run } });
  const access = jest.spyOn(host, "withModel");
  const server = createBimToolServer({ host, schemas: LOCAL_SCHEMAS });
  const client = new Client({ name: "scoped-column", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    access, run,
    async report(level?: string, checkLevel?: string, options: { scope?: string; types?: string[]; zone?: string } = {}) {
      const { scope = "touched", types = ["junctions"], zone } = options;
      const { content } = await client.callTool({ name: "bim_run_script", arguments: {
        project_id: "local", model_id: m.head.modelId, level, zone, script: { source },
        clashes: { scope, types, detail: "full", level: checkLevel },
      } });
      const response = JSON.parse((content as { text: string }[])[0]!.text);
      if (scenario === "report") expect(response).toMatchObject({ status: "reported", nothing_changed: true });
      else expect(response.status).toBe("previewed");
      return response.clashes;
    },
    async close() { if (packs) unbindModelPacks(m.head.modelId); await client.close(); host.dispose(); await models.close(); },
  };
}

it("checks only the changed beam's contact on the requested storey without expanding the script read", async () => {
  const env = await open();
  try {
    const full = await env.report(undefined, "Level 1");
    expect(full).toMatchObject({ total: 1, findings: [{
      subject: "joint/high", elementIds: ["beam", "joint", "post"], message: expect.stringMatching(/gap of 30 mm/),
    }] });
    expect(await env.report("Level 2", "L1")).toEqual(full);
    expect(Object.keys(env.run.mock.calls[1]![0].slice.elements).sort()).toEqual(["L1", "L2", "beam", "beam-other"]);
    for (const scope of ["level", "all"]) {
      const all = await env.report(undefined, "Level 1", { scope });
      expect(all.total).toBe(2);
      expect(await env.report("Level 2", "Level 1", { scope })).toEqual(all);
    }
  } finally { await env.close(); }
});

it.each(["all", "level"])("includes off-storey contacts in a read-only %s report without expanding the script read", async scope => {
  const env = await open("report", "L2", ["beam", "column", "struct.column_head_contact"]);
  try {
    const full = await env.report(undefined, "Level 1", { scope });
    expect(full).toMatchObject({ total: 1, findings: [{
      subject: "joint-other/high", message: expect.stringMatching(/gap of 80 mm/),
    }] });
    expect(await env.report("Level 2", "L1", { scope })).toEqual(full);
    expect(await env.report("Level 2", "Level 1", { scope, zone: "Z1" })).toMatchObject({ total: 0 });
    env.access.mockClear();
    expect(await env.report("Level 2", undefined, { scope })).toMatchObject({ total: 0 });
    await env.report("Level 2", "Level 1", { scope, types: ["hard"] });
    expect(env.access.mock.calls.map(([, args]) => args.level)).toEqual(["Level 2", "Level 2"]);
    for (const [request] of env.run.mock.calls.slice(1)) {
      expect(request.slice.elements).not.toHaveProperty("post-other");
      expect(request.slice.elements).not.toHaveProperty("joint-other");
    }
  } finally { await env.close(); }
});

it("reports contacts under the preview name when a different storey is renamed and raised", async () => {
  const env = await open("rename");
  try {
    const full = await env.report(undefined, "L1");
    expect(full.total).toBe(2);
    expect(full.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ subject: "joint/low", at: expect.objectContaining({ level: "Lower" }), message: expect.stringMatching(/30 mm above/) }),
      expect.objectContaining({ subject: "joint-other/high", message: expect.stringMatching(/gap of 50 mm/) }),
    ]));
    expect(await env.report("Level 2", "L1")).toEqual(full);
    expect(await env.report("Level 2", "Lower", { zone: "Z1" })).toMatchObject({ total: 1, findings: [{ subject: "joint/low" }] });
  } finally { await env.close(); }
});

it("reports the beam gap on the post's saved work partition after its base level changes", async () => {
  const env = await open("change-post-base");
  try {
    const full = await env.report(undefined, "Level 1");
    expect(full).toMatchObject({ total: 1, findings: [{
      subject: "joint/high", at: { level: "Level 1" }, message: expect.stringMatching(/gap of 30 mm/),
    }] });
    expect(await env.report("Level 2", "Level 1")).toEqual(full);
    for (const level of [undefined, "Level 2"]) {
      expect(await env.report(level, "Other Lower")).toMatchObject({ total: 0, findings: [] });
    }
    for (const [request] of env.run.mock.calls) {
      expect(request.slice.elements).not.toHaveProperty("post");
      expect(request.slice.elements).not.toHaveProperty("joint");
    }
  } finally { await env.close(); }
});

it("uses the prior storey match to select a contact but measures only the new geometry", async () => {
  const env = await open("rename-competitor", "L2", ["slab"]);
  try {
    const full = await env.report(undefined, "Level 1");
    expect(full).toMatchObject({ total: 1, findings: [{ subject: "joint/high", message: expect.stringMatching(/gap of 30 mm/) }] });
    expect(await env.report("Level 02", "Level 1")).toEqual(full);
    expect(env.run.mock.calls[1]![0].slice.elements).not.toHaveProperty("post");
    expect(env.run.mock.calls[1]![0].slice.elements).not.toHaveProperty("joint");
  } finally { await env.close(); }
});

it("rechecks the post downstairs after removing the only cut upstairs", async () => {
  const env = await open("remove-cut", "L2", [cutKind]);
  try {
    const full = await env.report(undefined, "Level 1");
    expect(full).toMatchObject({ total: 1, findings: [{ subject: "joint/high", message: expect.stringMatching(/gap of 30 mm/) }] });
    expect(await env.report("Level 2", "Level 1")).toEqual(full);
    expect(env.run.mock.calls[1]![0].slice.elements).not.toHaveProperty("post");
  } finally { await env.close(); }
});

it("preserves the zone filter when requesting another storey", async () => {
  const env = await open();
  try {
    const report = await env.report("Level 2", "Level 1", { scope: "all", zone: "Z1" });
    expect(report).toMatchObject({ total: 1, findings: [{ subject: "joint/high" }] });
  } finally { await env.close(); }
});

it.each(["remove-beam", "missing-post"] as const)("keeps a missing member on the contact's storey (%s)", async scenario => {
  const env = await open(scenario);
  try {
    const full = await env.report(undefined, "Level 1");
    expect(full).toMatchObject({ total: 1, findings: [{ subject: "joint/missing", at: { level: "Level 1" } }] });
    expect(await env.report("Level 2", "Level 1")).toEqual(full);
  } finally { await env.close(); }
});

it("does no extra read for the default storey or a report without junctions", async () => {
  const env = await open();
  try {
    expect(await env.report("Level 2")).toMatchObject({ total: 0 });
    expect(await env.report("Level 2", "l2")).toMatchObject({ total: 0 });
    await env.report("Level 2", "Level 1", { types: ["hard"] });
    expect(env.access.mock.calls.map(([, args]) => args.level)).toEqual(["Level 2", "Level 2", "Level 2"]);
  } finally { await env.close(); }
});

it("reads nothing outside the area when the contact and both members are in it", async () => {
  const loaded = await open("raise", "L1");
  try {
    expect(await loaded.report("Level 1")).toMatchObject({ total: 1, findings: [{ subject: "joint/high", message: expect.stringMatching(/gap of 30 mm/) }] });
    expect(await loaded.report("Level 1", undefined, { scope: "all" })).toMatchObject({ total: 2 });
    expect(loaded.access.mock.calls.map(([, args]) => args.level)).toEqual(["Level 1", "Level 1"]);
  } finally { await loaded.close(); }
  // A beam on the storey above is outside the area: the wider read still finds it.
  const above = await open("raise-post", "L2", ["column"]);
  try {
    expect(await above.report("Level 1")).toMatchObject({ total: 1, findings: [{ subject: "joint/low", message: expect.stringMatching(/30 mm above the underside/) }] });
    expect(above.access.mock.calls.map(([, args]) => args.level)).toEqual(["Level 1", undefined]);
  } finally { await above.close(); }
});
