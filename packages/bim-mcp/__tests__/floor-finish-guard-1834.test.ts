/** @jest-environment node */
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asBranchState, commandSchema, executeCommand, planCommit, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { evaluateFloorFinishCoverage, floorFinishEntry } from "@permitzip/bim-pack-architecture";
import { InMemoryCommitStore, Sequencer, sequencerLander } from "@permitzip/bim-sync";
import { parseScriptOutput, units } from "@permitzip/bim-script";
import { LOCAL_SCHEMAS, createBimToolServer, outputHash } from "@permitzip/bim-mcp";
import { LOCAL_RUNS_WHERE, createLocalHost, startInMemoryModelServer } from "@permitzip/bim-mcp/local";
import { twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";
import { attach, settle, startHost } from "../../bim-sync/__tests__/support/b8-branch-host";

const rect = (a: number, b: number) => [{ x: a, y: 0 }, { x: b, y: 0 }, { x: b, y: 2000 }, { x: a, y: 2000 }];
const spec = { target: { roomId: "room" }, finishIds: ["west", "east"] };
const confirm = { ...spec, confirmed: true, phaseId: "phase-new" } as const;
const move = (elementId: string, a: number, b: number) => ({
  type: "set_element_placement", elementId,
  placement: { kind: "area", levelId: "L1", offsetMm: 0, vertical: elementId === "room" ? "bottom" : "top", outline: rect(a, b) },
});
const gap = [move("west", 0, 2400), move("east", 2600, 5100)];
const correct = [move("east", 2550, 5000), move("west", 0, 2550)];
const strip = rect(2400, 2600).map(p => ({ x: units.mm(p.x), y: units.mm(p.y) }));
const batch = (commands: readonly object[]) => commandSchema.parse({ type: "batch_edits", commands });
const actor = { id: "manager", name: "Manager", kind: "human" as const };
const request = (baseRevision: number, idempotencyKey: string, commands: readonly object[]) =>
  ({ baseRevision, idempotencyKey, command: batch(commands), actor });

const undo = (baseRevision: number, idempotencyKey: string, revision: number) =>
  ({ baseRevision, idempotencyKey, command: commandSchema.parse({ type: "undo", revision }), actor });
const save = (entry: object) => ({ type: "save_catalog_entry", entry });
const level = (levelId: string, elevationMm: number) => ({ type: "create_level", levelId, name: levelId, elevationMm });
function staged(m: ModelState, steps: readonly object[]): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(m, batch(steps)));
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}

function fixture(guarded = true, modelId = "finish-guard"): ModelState {
  const m = twoLevels(modelId);
  m.ok({ type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [],
    rooms: [{ roomId: "room", name: "Sample", number: "1", outline: rect(0, 5000) }] });
  for (const [elementId, a, b] of [["west", 0, 2500], ["east", 2500, 5000]] as const) {
    m.ok({ type: "create_element", kind: "slab", elementId, levelId: "L1",
      placement: { kind: "area", outline: rect(a, b) }, size: { thicknessMm: 15 } });
  }
  if (guarded) m.ok({ type: "save_catalog_entry", entry: floorFinishEntry(m.head, confirm) });
  return m.head;
}

beforeAll(() => { installFirstPartyAddOns(); });

// All peers in this isolated test support area placements.
async function open(store: InMemoryCommitStore) {
  const server = await Sequencer.start(store);
  server.setUpgradePolicy(() => true);
  return server;
}

it("refuses a direct save without any preview in either order, then commits the corrected union exactly once", async () => {
  const start = fixture();
  const store = new InMemoryCommitStore(start);
  const server = await open(store);
  for (const [i, steps] of [gap, [...gap].reverse()].entries()) {
    expect(await server.submit(request(start.revision, `missing-strip-${i}`, steps))).toMatchObject({
      status: "rejected", error: { message: expect.stringContaining("0.40 m² uncovered") },
    });
    expect(await server.head()).toEqual(start);
    expect(store.headWithHistory().history).toHaveLength(0);
  }
  // The first step alone has a gap. Only the complete batch covers 10 m².
  const save = request(start.revision, "correct-coverage", correct);
  await server.submit(save); // The caller lost this reply.
  const snapshot = JSON.parse(JSON.stringify(store.headWithHistory())) as ReturnType<typeof store.headWithHistory>;
  expect(snapshot.history).toHaveLength(1);
  expect(snapshot.head.revision).toBe(start.revision + 1);
  const reopened = await open(new InMemoryCommitStore(snapshot.head, snapshot.history));
  expect(await reopened.submit(save)).toMatchObject({ status: "committed", revision: start.revision + 1 });
  expect(await reopened.changesSince(start.revision)).toHaveLength(1);
  expect(evaluateFloorFinishCoverage(await reopened.head(), spec)).toMatchObject({
    status: "pass", coveredArea: { kind: "area", value: 10 }, uncoveredArea: { value: 0 },
  });
  expect(await reopened.submit(request(snapshot.head.revision, "after-reopen", gap))).toMatchObject({ status: "rejected" });
});

it("binds a manager's exclusion to the final target, geometry and revision and leaves unrelated edits alone", async () => {
  const start = fixture();
  const server = await open(new InMemoryCommitStore(start));
  const pending = withUpgradePolicy(() => true, () => executeCommand(start, batch(gap)));
  if (!pending.ok) throw new Error(pending.error.message);
  const allow = { type: "save_catalog_entry", entry: floorFinishEntry(pending.model, { ...confirm, confirmedExclusions: [strip] }) };
  const submit = (key: string, steps: object[]) => server.submit(request(start.revision, key, steps));
  const replacement = floorFinishEntry(pending.model, { ...confirm, target: { zone: { levelId: "L1",
    outline: rect(0, 2400).map(p => ({ x: units.mm(p.x), y: units.mm(p.y) })) } } });
  expect(await submit("swap-target", [...gap, { type: "save_catalog_entry", entry: replacement }]))
    .toMatchObject({ status: "rejected", error: { message: expect.stringContaining("separately") } });
  // These also cover the target after subtracting the strip. Neither is the approved proposal.
  for (const change of [move("east", 2600, 5200), move("room", 100, 5000)]) {
    expect(await submit(`stale-${change.elementId}`, [...gap, allow, change])).toMatchObject({
      status: "rejected", error: { message: expect.stringContaining("proposal changed") },
    });
  }
  expect(await server.submit(request(start.revision, "editor-exclusion", [...gap, allow]), { managerRequired: true }))
    .toMatchObject({ status: "rejected", error: { code: "forbidden" } });
  const granted = request(start.revision, "approved-strip", [...gap, allow]);
  expect(await server.submit(granted)).toMatchObject({ status: "committed", revision: start.revision + 1 });
  expect(await server.submit(granted)).toMatchObject({ status: "committed", revision: start.revision + 1 });
  const next = await server.head();
  expect(evaluateFloorFinishCoverage(next, spec)).toMatchObject({ status: "fail", uncoveredArea: { value: expect.closeTo(0.4) } });
  expect(await server.submit(request(next.revision, "old-consent", [allow]))).toMatchObject({ status: "rejected" });
  expect(await server.submit(request(next.revision, "new-level", [{ type: "create_level", levelId: "L3", name: "Level 3", elevationMm: 8000 }])))
    .toMatchObject({ status: "committed" });
  expect(await server.submit(request((await server.head()).revision, "repair-strip", correct))).toMatchObject({ status: "committed" });
  expect(await server.submit(request((await server.head()).revision, "same-gap-again", gap))).toMatchObject({ status: "rejected" });
});

it("requires a confirmed boundary and a live phase, without changing unconfigured models", async () => {
  const start = fixture(false);
  expect(() => floorFinishEntry(start, { ...confirm, target: {} } as unknown as typeof confirm)).toThrow(/Ask for explicit confirmation/);
  expect(() => floorFinishEntry(start, { ...confirm, confirmed: false } as unknown as typeof confirm)).toThrow(/Ask for explicit confirmation/);
  const server = await open(new InMemoryCommitStore(start));
  const save = (phaseId: string) => ({ type: "save_catalog_entry", entry: floorFinishEntry(start, { ...confirm, phaseId }) });
  expect(await server.submit(request(start.revision, "wrong-phase", [save("phase-existing")])))
    .toMatchObject({ status: "rejected", error: { message: expect.stringContaining("present in phase-existing") } });
  expect(await server.submit(request(start.revision, "no-guard", gap))).toMatchObject({ status: "committed" });
  const guarded = fixture();
  const active = await open(new InMemoryCommitStore(guarded));
  expect(await active.submit(request(guarded.revision, "smaller-room", [move("room", 0, 4500)])))
    .toMatchObject({ status: "rejected", error: { message: expect.stringContaining("target changed") } });
  expect(await active.submit(request(guarded.revision, "future-finish", [
    { type: "create_phase", phaseId: "later", name: "Later" },
    { type: "set_element_phases", ids: ["east"], phaseCreated: "later" },
  ]))).toMatchObject({ status: "rejected", error: { message: expect.stringContaining("present in phase-new") } });
});

it("keeps a person's other quick edits when a guarded edit lands behind the head", async () => {
  const host = await startHost(fixture(true, "site-1"));
  const { client, outcomes } = attach(host.main.hub, actor, "one-tab", { modelId: "site-1" });
  await settle();
  // All three leave before the first reply, so the seam move and the last level name an older revision.
  for (const steps of [[level("L3", 8000)], correct, [level("L4", 12000)]]) client.submit(batch(steps));
  await settle();
  expect(outcomes.map(o => o.status)).toEqual(["committed", "committed", "committed"]);
  const head = await host.main.store.head();
  expect(head.elements.L4).toBeDefined();
  // A gap sent behind the head is still measured on the head, and refused without a client reload.
  const late = await host.main.sequencer.submit(request(head.revision - 1, "late-gap", gap));
  expect(late).toMatchObject({ status: "rejected", error: { code: "invalid_value", message: expect.stringContaining("0.40 m² uncovered") } });
});

it("undoes a confirmation as one step without ever bringing an exclusion back", async () => {
  const start = fixture();
  const exclusion = save(floorFinishEntry(staged(start, gap), { ...confirm, confirmedExclusions: [strip] }));
  const server = await open(new InMemoryCommitStore(start));
  const head = async () => (await server.head()).revision;
  expect(await server.submit(request(start.revision, "exclude", [...gap, exclusion]))).toMatchObject({ status: "committed" });
  expect(await server.submit(undo(await head(), "undo-exclude", await head()), { managerRequired: true })).toMatchObject({ status: "rejected", error: { code: "forbidden" } });
  expect(await server.submit(undo(await head(), "undo-exclude-manager", await head()))).toMatchObject({ status: "committed" });
  expect(evaluateFloorFinishCoverage(await server.head(), spec)).toMatchObject({ status: "pass", uncoveredArea: { value: 0 } });
  expect(await server.submit(request(await head(), "still-guarded", gap))).toMatchObject({ status: "rejected" });
  // Undoing that undo would restore both the gap and its old exclusion.
  expect(await server.submit(undo(await head(), "redo-exclude", await head()))).toMatchObject({
    status: "rejected", error: { message: expect.stringContaining("0.40 m² uncovered") },
  });

  // A first confirmation and the geometry saved with it go back together.
  const plain = await open(new InMemoryCommitStore(fixture(false)));
  const base = await plain.head();
  await plain.submit(request(base.revision, "first", [...correct, save(floorFinishEntry(staged(base, correct), confirm))]));
  expect(await plain.submit(undo(base.revision + 1, "undo-first", base.revision + 1))).toMatchObject({ status: "committed" });
  expect((await plain.head()).elements["etype:finish_coverage:PROJECT"]).toBeUndefined();

  // Removing the target and undoing that restores it, unless the room changed in between.
  for (const [moved, status] of [[false, "committed"], [true, "rejected"]] as const) {
    const removed = await open(new InMemoryCommitStore(start));
    const at = start.revision + 1;
    await removed.submit(request(start.revision, "remove", [{ type: "delete_catalog_entry", entryType: "floor_finish_coverage", name: "Project" }]));
    if (moved) expect(await removed.submit(request(at, "shrink", [move("room", 0, 4500)]))).toMatchObject({ status: "committed" });
    expect(await removed.submit(undo((await removed.head()).revision, "undo-remove", at))).toMatchObject({ status });
  }
});

it("merges a branch's confirmation only for the geometry confirmed there", async () => {
  const merge = async (main: ModelState, steps: readonly object[], entry: object, onMain?: readonly object[]) => {
    const branch = asBranchState(main, "branch:finish-guard:option");
    const done = withUpgradePolicy(() => true, () => planCommit(branch, [], request(branch.revision, "on-branch", [...steps, save(entry)])));
    if (!done.ok) throw new Error(done.error.message);
    const server = await open(new InMemoryCommitStore(main));
    if (onMain) expect(await server.submit(request(main.revision, "on-main", onMain))).toMatchObject({ status: "committed" });
    const landed = await sequencerLander({ sequencer: server, actor, branchModelId: branch.modelId }).land({
      writes: done.changeset.elements.map(record => ({ elementId: record.id, record })), add: [], remove: [], label: "Merge", discipline: "architecture", mainHead: (await server.head()).revision,
    });
    return { landed, server };
  };
  const branchOf = (main: ModelState, steps: readonly object[]) => staged(asBranchState(main, "branch:finish-guard:option"), steps);
  const plain = fixture(false), guarded = fixture();
  const first = await merge(plain, correct, floorFinishEntry(branchOf(plain, correct), confirm));
  expect(first.landed).toMatchObject({ ok: true });
  expect(await first.server.submit(request(plain.revision + 1, "guarded-now", gap))).toMatchObject({ status: "rejected" });

  const excluded = floorFinishEntry(branchOf(guarded, gap), { ...confirm, confirmedExclusions: [strip] });
  const second = await merge(guarded, gap, excluded);
  expect(second.landed).toMatchObject({ ok: true });
  // The branch's record is no pass for a later edit on Main.
  await second.server.submit(request(guarded.revision + 1, "repair", correct));
  expect(await second.server.submit(request(guarded.revision + 2, "replay", [...gap, save(excluded)]))).toMatchObject({ status: "rejected" });

  // Only the west piece changed on the branch. Main's own east piece then differs from the one confirmed.
  const west = [move("west", 0, 2300)];
  const wide = floorFinishEntry(branchOf(plain, west), { ...confirm, confirmedExclusions: [rect(2300, 2500).map(p => ({ x: units.mm(p.x), y: units.mm(p.y) }))] });
  expect((await merge(plain, west, wide)).landed).toMatchObject({ ok: true });
  expect((await merge(plain, west, wide, [move("east", 2700, 5000)])).landed).toMatchObject({ ok: false, message: expect.stringContaining("uncovered") });
  // A room resized on Main was never the confirmed target, even if fully covered.
  expect((await merge(plain, correct, floorFinishEntry(branchOf(plain, correct), confirm), [move("room", 0, 4500)])).landed)
    .toMatchObject({ ok: false, message: expect.stringContaining("target changed") });
});

it("accepts rounded seams in rotated rooms and still refuses a hairline gap", async () => {
  const turned = (deg: number, w: number, h: number, a: number, b: number) => {
    const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
    return [[a, 0], [b, 0], [b, h], [a, h]].map(([x, y]) => ({ x: 1000 + x! * w * c - y! * s, y: 1000 + x! * w * s + y! * c }));
  };
  let rounded = 0;
  const confirmTurned = async (deg: number, w: number, h: number, seam: number, slit: number) => {
    const m = twoLevels("rotated");
    m.ok({ type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [],
      rooms: [{ roomId: "room", name: "Sample", number: "1", outline: turned(deg, w, h, 0, 1) }] });
    for (const [elementId, a, b] of [["west", 0, seam], ["east", seam + slit / w, 1]] as const) {
      m.ok({ type: "create_element", kind: "slab", elementId, levelId: "L1", placement: { kind: "area", outline: turned(deg, w, h, a, b) }, size: { thicknessMm: 15 } });
    }
    const raw = evaluateFloorFinishCoverage(m.head, spec);
    if (!slit && raw.status === "fail") rounded++;
    return (await open(new InMemoryCommitStore(m.head))).submit(request(m.head.revision, "set", [save(floorFinishEntry(m.head, confirm))]));
  };
  for (const [w, h] of [[5000, 2000], [12000, 8000], [30000, 15000]] as const) for (const deg of [15, 22.5, 30, 37, 45]) for (const seam of [1 / 2, 1 / 3]) {
    expect(await confirmTurned(deg, w, h, seam, 0)).toMatchObject({ status: "committed" });
  }
  expect(rounded).toBeGreaterThan(0); // Otherwise this fixture no longer shows the problem.
  for (const deg of [0, 30]) expect(await confirmTurned(deg, 5000, 2000, 1 / 2, 0.01)).toMatchObject({ status: "rejected" });
});

it("shows the same strip through MCP in both orders, withholds apply, and asks explicitly about an exclusion", async () => {
  const start = fixture();
  const models = startInMemoryModelServer();
  await models.seed(start);
  const host = createLocalHost({ server: models, repoRoot: resolve(__dirname, "../../.."), approve: "auto" });
  const mcp = createBimToolServer({ host, schemas: LOCAL_SCHEMAS, runsWhere: LOCAL_RUNS_WHERE });
  const client = new Client({ name: "finish-test", version: "1" }, { capabilities: { elicitation: {} } });
  const prompts: string[] = [];
  client.setRequestHandler(ElicitRequestSchema, async req => { prompts.push(req.params.message); return { action: "decline" }; });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(a), mcp.connect(b)]);
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      const content = result.content as { type: string; text?: string }[];
      const body = JSON.parse(content[0]!.text!) as { status: string; floor_finish_coverage?: unknown; apply_with?: { args: Record<string, unknown> } };
      return { ...body, images: content.filter(c => c.type === "image").length };
    };
    const preview = (steps: object[], end = "") => call("bim_run_script", { model_id: start.modelId,
      script: { source: `import { checks, defineScript } from "@permitzip/bim-script";
        export default defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run(ctx) {
          ${steps.map(step => `ctx.edit(${JSON.stringify(step)});`).join("\n")}
          ${end}
        } });` } });
    const label = "Uncovered strip";
    const output = parseScriptOutput({ kind: "edits", label, steps: 2, batches: [{ type: "batch_edits", label, commands: gap }] });
    const outside = await call("bim_apply_output", {
      model_id: start.modelId, base_revision: start.revision, output, output_hash: outputHash(output),
      label, steps: 2, changes: { creates: 0, edits: 2, deletes: 0 }, approval: "ask_every_time",
      provenance: { script_hash: `sha256:${"0".repeat(64)}`, kit_version: "0.2.0", client: "synthetic" },
    });
    expect(outside).toMatchObject({ status: "refused", nothing_changed: true });
    const first = await preview(gap);
    const second = await preview([...gap].reverse());
    expect(first).toMatchObject({ status: "has_issues", images: 1, floor_finish_coverage: {
      status: "fail", coveredArea: { value: expect.closeTo(9.6) }, uncoveredArea: { value: expect.closeTo(0.4) },
      regions: [{ outline: expect.arrayContaining(strip) }],
    } });
    expect(second.floor_finish_coverage).toEqual(first.floor_finish_coverage);
    expect(outside.floor_finish_coverage).toEqual(first.floor_finish_coverage);
    expect(first.apply_with ?? second.apply_with).toBeUndefined();
    const approve = await preview(gap, `checks.confirmFloorFinishCoverage(ctx, ${JSON.stringify({ ...confirm, confirmedExclusions: [strip] })});`);
    expect(approve).toMatchObject({ status: "previewed", approval: "ask_every_time", approval_asks: "every_time",
      floor_finish_coverage: { status: "pass", excludedArea: { value: expect.closeTo(0.4) } } });
    expect((await call("bim_apply_output", approve.apply_with!.args)).status).toBe("not_approved");
    expect(prompts).toEqual([expect.stringContaining("exclusion")]);
    expect(await models.head(start.modelId)).toEqual(start);
    const repaired = await preview(correct);
    expect(repaired).toMatchObject({ status: "previewed", floor_finish_coverage: { status: "pass", coveredArea: { value: 10 } } });
    const save = () => call("bim_apply_output", repaired.apply_with!.args);
    await save(); // Simulate losing the response after the save.
    expect((await models.head(start.modelId))?.revision).toBe(start.revision + 1);
    expect((await save()).status).toBe("saved");
    const saved = await models.head(start.modelId);
    expect(saved?.revision).toBe(start.revision + 1);
    expect(evaluateFloorFinishCoverage(saved!, spec)).toMatchObject({ status: "pass", uncoveredArea: { value: 0 } });
    expect((await call("bim_apply_output", approve.apply_with!.args)).status).toBe("stale_preview");
    expect(prompts).toHaveLength(1);
  } finally {
    host.dispose();
    await client.close();
    await models.close();
  }
}, 120_000);
