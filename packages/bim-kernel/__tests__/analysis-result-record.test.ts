/**
 * @jest-environment node
 *
 * Saved analysis results: an engine run's values are one record in the model,
 * with who ran it and what it read. The record is out of date as soon as an
 * input changes and current again when the change is undone. Values and names
 * here are synthetic.
 */
import {
  ANALYSIS_RESULT_KIND, ANALYSIS_RESULT_LIMITS, analysisInputDigest, analysisResultId, analysisResultOf, analysisResultStatus, analysisResultWords, commandSchema,
  executeSaveAnalysisResult, kernelKindRow, planCommit, withUpgradePolicy, type Actor, type BimElement, type Changeset, type ModelState, type SaveAnalysisResultCommand,
} from "../src";
import { floor } from "./g7-fixtures";

const ENGINEER: Actor = { id: "user-a", name: "A. Example", kind: "human" };
const ANALYSIS = "test.unit_air_states";

let key = 0;
const history: Changeset[] = [];
function commit(m: ModelState, command: unknown): ModelState {
  key += 1;
  const d = withUpgradePolicy(() => true, () => planCommit(m, history, { idempotencyKey: `analysis-${key}`, baseRevision: m.revision, actor: ENGINEER, command: commandSchema.parse(command) }, () => "2026-01-15T10:00:00.000Z"));
  if (!d.ok) throw new Error(d.error.message);
  history.push(d.changeset);
  return d.model;
}

const model = floor("analysis-result");
const wall = Object.values(model.elements).find((e) => e.kind === "wall");
if (!wall) throw new Error("the floor has walls");
const SUBJECT = wall.id;

const save = (over: Partial<SaveAnalysisResultCommand> = {}): SaveAnalysisResultCommand => ({
  type: "save_analysis_result", subjectId: SUBJECT, analysis: ANALYSIS, source: "simulation", engine: "EnergyPlus", engineVersion: "26.1", ranAt: "2026-01-15T09:00:00.000Z",
  watchedIds: [SUBJECT], watchedKinds: ["space"],
  values: [
    { key: "cooling_coil", mode: "cooling", quantity: "dry_bulb", value: 12.8, unit: "degC" },
    { key: "supply_fan", mode: "economizer", quantity: "dry_bulb", value: null, unit: "degC", reason: "The run never used the economizer" },
  ],
  parts: [{ sectionId: "cooling_coil", objectType: "Coil:Cooling:DX", objectName: "RTU-1 COIL" }],
  ...over,
});
const result = (m: ModelState) => {
  const found = analysisResultOf(m.elements, SUBJECT, ANALYSIS);
  if (!found) throw new Error("no saved result");
  return found;
};
const refusal = (m: ModelState, c: SaveAnalysisResultCommand): string => {
  const r = withUpgradePolicy(() => true, () => executeSaveAnalysisResult(m, c, { actor: ENGINEER }));
  if (r.ok) throw new Error("expected a refusal");
  return r.error.message;
};

describe("saved analysis results", () => {
  beforeEach(() => void history.splice(0));

  it("keeps the values, the engine, the time and who ran it, through the stored bytes", () => {
    expect(kernelKindRow(ANALYSIS_RESULT_KIND)).toMatchObject({ nature: "record", upgrade: { newForOlderPeers: true, feature: "analysis:results" } });
    const m = commit(model, save());
    const stored: Record<string, BimElement> = JSON.parse(JSON.stringify(m.elements));
    const read = analysisResultOf(stored, SUBJECT, ANALYSIS);
    expect(read).toMatchObject({ engine: "EnergyPlus", engineVersion: "26.1", ranBy: { subject: "user-a", kind: "person" }, values: save().values, parts: save().parts });
    expect(read && analysisResultStatus({ elements: stored }, read)).toBe("current");
    expect(analysisResultWords(result(m))).toBe("EnergyPlus 26.1, 2026-01-15, by A. Example");
  });

  it("is out of date after an input changes, and current again after the undo", () => {
    const saved = commit(model, save());
    const changed = commit(saved, { type: "set_element_values", elementIds: [SUBJECT], values: { note: "changed" } });
    expect(analysisResultStatus(changed, result(changed))).toBe("out_of_date");
    const last = history[history.length - 1];
    if (!last) throw new Error("no change to undo");
    const undone = commit(changed, { type: "undo", revision: last.revision });
    expect(analysisResultStatus(undone, result(undone))).toBe("current");
  });

  it("stays current when something it didn't read changes", () => {
    const saved = commit(model, save());
    const other = Object.values(saved.elements).find((e) => e.kind === "wall" && e.id !== SUBJECT);
    if (!other) throw new Error("the floor has a second wall");
    const changed = commit(saved, { type: "set_element_values", elementIds: [other.id], values: { note: "changed" } });
    expect(analysisResultStatus(changed, result(changed))).toBe("current");
  });

  it("a new run replaces the last one", () => {
    const again = commit(commit(model, save()), save({ values: [{ key: "cooling_coil", mode: "cooling", quantity: "dry_bulb", value: 13.1, unit: "degC" }] }));
    expect(Object.values(again.elements).filter((e) => (e.kind as string) === ANALYSIS_RESULT_KIND)).toHaveLength(1);
    expect(result(again).values).toEqual([expect.objectContaining({ value: 13.1 })]);
  });

  it("refuses a run whose inputs changed while it ran, naming nothing as saved", () => {
    const ranOnInputs = analysisInputDigest(model, save());
    expect(result(commit(model, save({ ranOnInputs }))).inputDigest).toBe(ranOnInputs);
    const changed = commit(model, { type: "set_element_values", elementIds: [SUBJECT], values: { note: "changed" } });
    expect(refusal(changed, save({ ranOnInputs }))).toContain("changed after this analysis started");
  });

  it("refuses an unexplained blank, a doubled value, a watch on itself, a missing subject and too much data", () => {
    const value = { key: "room", mode: "cooling", quantity: "dry_bulb", unit: "degC" };
    expect(commandSchema.safeParse(save({ values: [{ ...value, value: null }] })).success).toBe(false);
    expect(commandSchema.safeParse(save({ values: Array.from({ length: ANALYSIS_RESULT_LIMITS.values + 1 }, (_, i) => ({ ...value, key: `k${i}`, value: i })) })).success).toBe(false);
    expect(refusal(model, save({ values: [{ ...value, value: 1 }, { ...value, value: 2 }] }))).toContain("given twice");
    expect(refusal(model, save({ watchedIds: [analysisResultId(SUBJECT, ANALYSIS)] }))).toContain("can't watch saved results");
    expect(refusal(model, save({ subjectId: "gone" }))).toContain("not in the model");
    const long = Array.from({ length: 1500 }, (_, i) => ({ ...value, key: `k${i}`, value: null, reason: "x".repeat(390) }));
    expect(refusal(model, save({ values: long }))).toContain("the most a model keeps for one is 256 KB");
  });

  it("an older model server is refused in its words", () => {
    const r = withUpgradePolicy(() => false, () => executeSaveAnalysisResult(model, save(), { actor: ENGINEER }));
    expect(r.ok ? "" : r.error.message).toContain("older version that doesn't store them");
  });
});
