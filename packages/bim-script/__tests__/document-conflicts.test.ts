/** @jest-environment node */
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE, asRevision, planCommit, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { building, defineScript, documents, runScript, sliceModel, units, type ScriptContext } from "../src";

// Idea #246, first step: a step writes document conflicts as questions with both sources and the elements they affect,
// and prints them as a table. Synthetic fixture: a door plan and a hardware schedule disagree on two doors' widths.

const FEATURES: readonly string[] = [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE, "questions:threads"];
const READS = { levels: true, kinds: ["wall", "opening", "question"] };
const EMPTY: ModelState = { modelId: "conflict-demo", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };

async function preview(model: ModelState, run: (ctx: ScriptContext) => void) {
  const script = defineScript({ kind: "layout", reads: READS, parameters: {}, run });
  return runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:document-conflicts" });
}

function commit(model: ModelState, command: Command): ModelState {
  const outcome = withUpgradePolicy((feature) => FEATURES.includes(feature), () =>
    planCommit(model, [], {
      baseRevision: model.revision, idempotencyKey: `test-conflicts-${model.revision}`,
      actor: { id: "sample-designer", kind: "human", name: "Sample designer" }, command,
    }, () => "2026-12-13T12:00:00.000Z"));
  if (!outcome.ok) throw new Error(outcome.error.message);
  return outcome.model;
}

async function seeded(): Promise<ModelState> {
  const out = await preview(EMPTY, (ctx) => {
    const l1 = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
    const walls = building.walls(ctx, {
      level: l1, closed: true, thickness: units.in(6), height: units.ft(10),
      points: [{ x: units.ft(0), y: units.ft(0) }, { x: units.ft(30), y: units.ft(0) }, { x: units.ft(30), y: units.ft(20) }, { x: units.ft(0), y: units.ft(20) }],
    });
    building.door(ctx, { id: "door-104", wall: walls.element(1), along: units.ft(6), width: units.ft(3), height: units.ft(7), mark: "104" });
    building.door(ctx, { id: "door-105", wall: walls.element(1), along: units.ft(14), width: units.ft(3), height: units.ft(7), mark: "105" });
  });
  if (out.kind !== "edits") throw new Error(JSON.stringify(out));
  return out.batches.reduce((model, batch) => commit(model, batch), EMPTY);
}

const DOOR_WIDTHS = [
  {
    id: "conflict-door-104", about: "Door 104 width",
    a: { source: "A-101 door plan", says: "3'-0\" wide" }, b: { source: "Hardware schedule rev 2", says: "3'-6\" wide" },
    follows: "a" as const, askOf: "Architect", elementIds: ["door-104"],
  },
  {
    id: "conflict-door-105", number: "RFI-7", about: "Door 105 closer",
    a: { source: "A-101 door plan", says: "no closer" }, b: { source: "Hardware schedule rev 2", says: "surface closer" },
    askOf: "Architect", elementIds: ["door-105", "door-104"],
  },
];

describe("documents.recordConflicts and documents.conflictTable (idea #246)", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("writes each conflict as a question pinned to its elements, with both sources, and prints them as a table", async () => {
    const model = await seeded();
    const out = await preview(model, (ctx) => {
      const res = documents.recordConflicts(ctx, DOOR_WIDTHS);
      ctx.report("recorded", res);
      ctx.report("table", documents.conflictTable(ctx));
    });
    if (out.kind !== "edits") throw new Error(JSON.stringify(out));
    const recorded = out.report?.find((r) => r.label === "recorded")?.value as { recorded: { questionId: string; number: string }[]; alreadyRecorded: string[] };
    expect(recorded.alreadyRecorded).toEqual([]);
    expect(recorded.recorded.map((r) => [r.questionId, r.number])).toEqual([["conflict-door-104", "Q-1"], ["conflict-door-105", "RFI-7"]]);

    const saved = out.batches.reduce((m, b) => commit(m, b), model);
    const q = saved.elements["conflict-door-104"] as unknown as { kind: string; type: string; status: string; text: string; anchor: { elementIds: string[] }; externalRefs: { provider: string; ref: string }[] };
    expect(q).toMatchObject({ kind: "question", type: "question", status: "open", anchor: { elementIds: ["door-104"] } });
    expect(q.text).toBe("Door 104 width: A-101 door plan says 3'-0\" wide; Hardware schedule rev 2 says 3'-6\" wide. The model follows A-101 door plan until this is answered. Which governs?");
    expect(q.externalRefs).toEqual([
      { provider: "conflict.about", ref: "Door 104 width" },
      { provider: "conflict.a", ref: "A-101 door plan" },
      { provider: "conflict.a.says", ref: "3'-0\" wide" },
      { provider: "conflict.b", ref: "Hardware schedule rev 2" },
      { provider: "conflict.b.says", ref: "3'-6\" wide" },
      { provider: "conflict.follows", ref: "a" },
    ]);

    const table = out.report?.find((r) => r.label === "table")?.value as { rows: unknown[]; text: string };
    expect(table.text.split("\n")).toEqual([
      "| # | About | Source A says | Source B says | Model follows | Elements | Ask of | Status |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      "| Q-1 | Door 104 width | A-101 door plan: 3'-0\" wide | Hardware schedule rev 2: 3'-6\" wide | A (A-101 door plan) | 104 | Architect | open |",
      "| RFI-7 | Door 105 closer | A-101 door plan: no closer | Hardware schedule rev 2: surface closer | neither yet | 105, 104 | Architect | open |",
    ]);
  });

  it("does not write a conflict twice, leaves other questions out of the table, and says when there are none", async () => {
    const model = await seeded();
    const empty = await preview(model, (ctx) => {
      documents.addQuestion(ctx, { id: "plain-q", text: "Confirm the door hardware finish.", askOf: "Architect", elementIds: ["door-104"] });
      ctx.report("table", documents.conflictTable(ctx).text);
    });
    if (empty.kind !== "edits") throw new Error(JSON.stringify(empty));
    expect(empty.report?.find((r) => r.label === "table")?.value).toBe("No document conflicts are recorded.");

    const first = await preview(model, (ctx) => { documents.recordConflicts(ctx, DOOR_WIDTHS.slice(0, 1)); });
    if (first.kind !== "edits") throw new Error(JSON.stringify(first));
    const saved = first.batches.reduce((m, b) => commit(m, b), model);
    const again = await preview(saved, (ctx) => { ctx.report("again", documents.recordConflicts(ctx, DOOR_WIDTHS)); });
    if (again.kind !== "edits") throw new Error(JSON.stringify(again));
    expect(again.report?.find((r) => r.label === "again")?.value).toMatchObject({ alreadyRecorded: ["conflict-door-104"], recorded: [{ questionId: "conflict-door-105", number: "RFI-7" }] });
  });

  it("rejects reused ids for changed evidence, other elements and duplicates in one batch", async () => {
    const model = await seeded();
    const conflict = DOOR_WIDTHS[0]!;
    const first = await preview(model, (ctx) => { documents.recordConflicts(ctx, [conflict]); });
    if (first.kind !== "edits") throw new Error("Expected an edit");
    const saved = first.batches.reduce((m, b) => commit(m, b), model);
    for (const changed of [{ id: "door-104" }, { follows: "b" as const }, { elementIds: ["door-105"] }, { b: { ...conflict.b, says: "revised width" } }]) {
      await expect(preview(saved, (ctx) => { documents.recordConflicts(ctx, [{ ...conflict, ...changed }]); })).rejects.toThrow(/different record/);
    }
    await expect(preview(model, (ctx) => { documents.recordConflicts(ctx, [conflict, conflict]); })).rejects.toThrow(/Repeated conflict id/);
    const partial = defineScript({
      kind: "layout", reads: { kinds: ["question"] }, parameters: {},
      run(ctx) { ctx.report("Partial", documents.conflictTable(ctx).text); },
    });
    const read = await runScript(partial, { slice: sliceModel(saved, partial.manifest.reads, [], FEATURES), values: {}, scriptHash: "sample" });
    if (read.kind !== "edits") throw new Error("Expected a report");
    expect(read.report?.[0]?.value).toContain("door-104 (not in this read)");
  });

  it("returns the stored question id and recognizes a retry after the kernel normalizes anchor ids", async () => {
    const model = await seeded();
    const conflict = { ...DOOR_WIDTHS[0]!, id: "  width-104 ", elementIds: [" door-104 ", "door-104"] };
    const first = await preview(model, ctx => ctx.report("result", documents.recordConflicts(ctx, [conflict])));
    if (first.kind !== "edits") throw new Error("Expected an edit");
    expect(first.report?.[0]?.value).toMatchObject({ recorded: [{ questionId: "width-104", number: "Q-1" }] });
    const saved = first.batches.reduce((m, b) => commit(m, b), model);
    const retry = await preview(saved, ctx => ctx.report("result", documents.recordConflicts(ctx, [conflict])));
    expect(retry.report?.[0]?.value).toEqual({ alreadyRecorded: ["width-104"], recorded: [] });
    const mixed = await preview(saved, ctx => ctx.report("result", documents.recordConflicts(ctx, [conflict, DOOR_WIDTHS[1]!])));
    if (mixed.kind !== "edits") throw new Error("Expected the second conflict to be recorded");
    expect(mixed.report?.[0]?.value).toMatchObject({
      alreadyRecorded: ["width-104"], recorded: [{ questionId: "conflict-door-105", number: "RFI-7" }],
    });
    await expect(preview(model, ctx => { documents.recordConflicts(ctx, [conflict, { ...conflict, id: "width-104" }]); }))
      .rejects.toThrow("Repeated conflict id");
  });

  it("does not report no conflicts or allocate a second Q-1 when the read omits questions", async () => {
    const model = await seeded();
    const first = await preview(model, ctx => { documents.recordConflicts(ctx, [DOOR_WIDTHS[0]!]); });
    if (first.kind !== "edits") throw new Error("Expected an edit");
    const saved = first.batches.reduce((m, b) => commit(m, b), model);
    for (const write of [false, true]) {
      const script = defineScript({
        kind: "layout", reads: { kinds: ["opening", "wall"] }, parameters: {},
        run(ctx) {
          if (write) documents.recordConflicts(ctx, [{ ...DOOR_WIDTHS[0]!, id: "new-width" }]);
          else ctx.report("table", documents.conflictTable(ctx));
        },
      });
      await expect(runScript(script, { slice: sliceModel(saved, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "limited" }))
        .rejects.toThrow(/"question".*reads.kinds/);
    }
  });

  it("refuses a conflict pinned to nothing or with a side left empty", async () => {
    const model = await seeded();
    await expect(preview(model, (ctx) => { documents.recordConflicts(ctx, [{ ...DOOR_WIDTHS[0]!, id: "c-x", elementIds: [] }]); }))
      .rejects.toThrow('Name the elements the conflict "Door 104 width" affects');
    await expect(preview(model, (ctx) => { documents.recordConflicts(ctx, [{ ...DOOR_WIDTHS[0]!, id: "c-y", b: { source: "Hardware schedule rev 2", says: " " } }]); }))
      .rejects.toThrow("Say what source B says; it is empty.");
  });
});
