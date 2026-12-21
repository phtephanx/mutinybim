/**
 * @jest-environment node
 *
 * schedule.stages(ctx, { on }): each dated stage says what the schedule plans
 * for it that day, the same read the editor's Play 4D schedule uses. An
 * undated stage gets no plannedState, and a bad date is refused in plain words.
 *
 * Fails on main: `on` is ignored and no stage has a plannedState.
 */
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "@permitzip/bim-kernel";
import { threeOffices, commit } from "../../bim-kernel/__tests__/q7-fixtures";
import { PROTOCOL_FEATURES, serverProtocol } from "@permitzip/bim-sync";
import { building, defineScript, runScript, schedule, sliceModel, units, type ScriptContext } from "../src";

const EMPTY: ModelState = { modelId: "stages-on-date", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const FEATURES = [...new Set([...Object.values(PROTOCOL_FEATURES), ...serverProtocol().features])];

async function report(read: (ctx: ScriptContext) => unknown) {
  const run = (ctx: ScriptContext) => {
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const wall = (id: string, y: number) =>
      building.wall(ctx, { id, level, from: { x: units.mm(0), y: units.mm(y) }, to: { x: units.mm(8000), y: units.mm(y) }, thickness: units.mm(200), height: units.mm(3000) });
    const shell = schedule.addStage(ctx, { id: "shell", name: "Shell walls", plannedStart: "2027-03-01", plannedFinish: "2027-04-15", elementIds: [wall("south", 0)] });
    schedule.addStage(ctx, { id: "enclosure", name: "Enclosure walls", plannedStart: "2027-04-15", plannedFinish: "2027-06-01",
      dependencies: [{ predecessorId: shell, type: "FS" }], elementIds: [wall("north", 6000)] });
    schedule.addStage(ctx, { id: "undated", name: "Fit-out" });
    ctx.report("Read", read(ctx));
  };
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run });
  const out = await runScript(script, { slice: sliceModel(EMPTY, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sha256:stages-on-date" });
  return out;
}

const states = (ctx: ScriptContext, on: string) => Object.fromEntries(schedule.stages(ctx, { on }).map((s) => [s.id, s.plannedState ?? null]));

it("says what the schedule plans for each dated stage on a date", async () => {
  const out = await report((ctx) => ({
    before: states(ctx, "2027-02-01"),
    during: states(ctx, "2027-03-10"),
    handover: states(ctx, "2027-04-15"),
    after: states(ctx, "2027-06-01"),
    plain: schedule.stages(ctx).map((s) => "plannedState" in s),
  }));
  if (out.kind !== "edits") throw new Error(`Expected layout output, got ${out.kind}.`);
  expect(out.report?.[0]?.value).toEqual({
    before: { shell: "not-started", enclosure: "not-started", undated: null },
    during: { shell: "in-progress", enclosure: "not-started", undated: null },
    handover: { shell: "complete", enclosure: "in-progress", undated: null },
    after: { shell: "complete", enclosure: "complete", undated: null },
    plain: [false, false, false],
  });
});

it("refuses a date that is not YYYY-MM-DD, saying how to write it", async () => {
  await expect(report((ctx) => schedule.stages(ctx, { on: "2027-02-30" }))).rejects.toThrow('"2027-02-30" is not a date. Write it as YYYY-MM-DD');
});

it("reports the shared milestone once and separates pending, active and undated work", async () => {
  const out = await report((ctx) => schedule.playback(ctx, "2027-03-10"));
  if (out.kind !== "edits") throw new Error("Missing frame");
  expect(out.report?.[0]?.value).toEqual({
    date: "2027-03-10", completeRead: true, dates: ["2027-03-01", "2027-04-15", "2027-06-01"], linkedPhase: null,
    elementIds: { "in-progress": ["south-1"], "not-started": ["north-1"], complete: [] },
    undatedStageIds: ["undated"],
  });
});

it("retains a linked custom phase when a stage-only read omits its walls", async () => {
  let m = threeOffices();
  m = commit(m, { type: "create_phase", phaseId: "later", name: "Later", after: "phase-new" });
  m = commit(m, { type: "create_phase", phaseId: "unrelated", name: "Unrelated", after: "later" });
  m = commit(m, { type: "add_construction_stage", stageId: "shell", name: "Shell", phaseId: "later", plannedStart: "2027-03-01", plannedFinish: "2027-04-15" });
  m = commit(m, { type: "set_construction_stage", stageId: "shell", elementIds: ["W-11"] });
  const script = defineScript({
    kind: "layout",
    reads: { kinds: ["construction_stage"] },
    parameters: {},
    run(ctx) {
      ctx.report("Frame", schedule.playback(ctx, "2027-03-10"));
    },
  });
  const slice = sliceModel(m, script.manifest.reads, [], FEATURES);
  expect(slice.elements.unrelated).toBeUndefined();
  expect(slice.elements["W-11"]).toBeUndefined();
  const out = await runScript(script, { slice, values: {}, scriptHash: "sha256:scoped-frame" });
  if (out.kind !== "edits") throw new Error("Missing scoped frame");
  expect(out.report?.[0]?.value).toMatchObject({
    completeRead: false,
    linkedPhase: { id: "later", name: "Later" },
    elementIds: { "in-progress": [] },
  });
});
