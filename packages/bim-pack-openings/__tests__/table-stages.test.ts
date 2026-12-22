/** @jest-environment node */
// Review fix: a saved table applies only at the stages it names (the kernel's lookupTable rule), and a stage
// change re-checks doors per edit. All numbers here are made up.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { commandSchema, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { currentStageIdOf } from "@permitzip/bim-kernel/lifecycle";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { completeLintEdit } from "./helpers/lint-edit";
import { OCCUPANT_LOAD_KEY, RULE_IDS } from "../src";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, wall } from "./helpers/model";

const set = openingsSet();
const stage = (currentStageId: string) => ({ type: "set_stage_plan", stageSetId: "default", stageSetVersion: "1", currentStageId });
const onDoor = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings.") && f.elementIds.includes("D-1"));

function ratedDoor(...more: unknown[]): ModelState {
  return apply(set, emptyModel("openings-table-stages"), [
    level,
    wall("W-1", 0, { values: { "arch.fire_resistance": 1 } }),
    door("D-1", "W-1", { "arch.fire_rating": "20 min" }),
    ...more,
  ]);
}

describe("rating tables by stage", () => {
  it("a table limited to another stage doesn't apply, and the door says no table applies", () => {
    const m = ratedDoor(saveTable({ ...TEST_RATING_TABLE, stages: ["occupancy"] }), stage("construction_documents"));
    expect(onDoor(m).map((f) => f.rule)).toEqual([RULE_IDS.ratingNotChecked]);
    expect(onDoor(m)[0]!.message).toMatch(/no rating table applies at stage construction_documents/);
    expect(onDoor(apply(set, m, [stage("occupancy")])).map((f) => f.rule)).toEqual([RULE_IDS.doorRatingMismatch]);
  });

  it("a table with no stages applies at every stage", () => {
    const m = ratedDoor(saveTable(), stage("occupancy"));
    expect(onDoor(m).map((f) => f.rule)).toEqual([RULE_IDS.doorRatingMismatch]);
  });

  it("with no stage recorded, the model is at its stage list's first stage, as the kernel reads it", () => {
    const m = ratedDoor();
    const first = withPackSet(set, () => currentStageIdOf(m.elements));
    expect(first).not.toBeNull();
    const at = ratedDoor(saveTable({ ...TEST_RATING_TABLE, stages: [first!] }));
    expect(onDoor(at).map((f) => f.rule)).toEqual([RULE_IDS.doorRatingMismatch]);
    const elsewhere = ratedDoor(saveTable({ ...TEST_RATING_TABLE, stages: ["occupancy"] }));
    expect(first).not.toBe("occupancy");
    expect(onDoor(elsewhere).map((f) => f.rule)).toEqual([RULE_IDS.ratingNotChecked]);
  });

  it("per edit: changing the stage resolves the mismatch the earlier stage's table raised", () => {
    const before = ratedDoor(
      saveTable({ ...TEST_RATING_TABLE, id: "early", stages: ["construction_documents"] }),
      saveTable({ ...TEST_RATING_TABLE, id: "late", stages: ["occupancy"], rows: [[1, 0]] }),
      stage("construction_documents"),
    );
    const previous = onDoor(before);
    expect(previous.map((f) => f.rule)).toEqual([RULE_IDS.doorRatingMismatch]);
    const block = withPackSet(set, () =>
      withUpgradePolicy(() => true, () => {
        const engine = new LintEngine();
        engine.build(before);
        const res = executeCommand(before, commandSchema.parse(stage("occupancy")));
        if (!res.ok) throw new Error(res.error.message);
        const after = { ...res.model, revision: (before.revision + 1) as Revision };
        return completeLintEdit(engine, { before, after, changedIds: [...res.changedIds, ...res.removedIds].map(String), options: { config: DEFAULT_LINT_CONFIG } });
      }),
    );
    expect(block.status).toBe("ok");
    expect(block.resolved).toContain(previous[0]!.id);
  });
});

// Batch 10 (review, host gap): creating the FIRST stage plan raised the new findings but resolved none of the old
// ones, the same lint-engine gap as the catalog-create tests in review-catalog-edits.test.ts. Held red (it.failing)
// until upstream #460 fixed it; since the batch 21 merge of main this is a plain regression test.
it("fixed upstream (#460): creating the first stage plan must resolve the door's previous not-checked finding", () => {
  const before = ratedDoor(saveTable({ ...TEST_RATING_TABLE, stages: ["occupancy"] }));
  const previous = onDoor(before);
  expect(previous.map((f) => f.rule)).toEqual([RULE_IDS.ratingNotChecked]);
  const block = withPackSet(set, () =>
    withUpgradePolicy(() => true, () => {
      const engine = new LintEngine();
      engine.build(before);
      const res = executeCommand(before, commandSchema.parse(stage("occupancy")));
      if (!res.ok) throw new Error(res.error.message);
      const after = { ...res.model, revision: (before.revision + 1) as Revision };
      return completeLintEdit(engine, { before, after, changedIds: [...res.changedIds, ...res.removedIds].map(String), options: { config: DEFAULT_LINT_CONFIG } });
    }),
  );
  expect(block.status).toBe("ok");
  expect(block.new.map((f) => f.rule)).toContain(RULE_IDS.doorRatingMismatch);
  expect(block.resolved).toContain(previous[0]!.id);
});

describe("exit tables by stage", () => {
  it("an exit table limited to another stage doesn't apply", () => {
    const m = apply(set, emptyModel("openings-exit-stages"), [
      level,
      wall("W-1", 0),
      door("D-1", "W-1", { [OCCUPANT_LOAD_KEY]: 60, "openings.egress_direction": "INWARD" }, 800),
      saveExitTable({ ...TEST_EXIT_TABLE, stages: ["occupancy"] }),
      stage("construction_documents"),
    ]);
    expect(onDoor(m).map((f) => f.rule)).toEqual([RULE_IDS.exitNotChecked]);
    expect(onDoor(apply(set, m, [stage("occupancy")])).map((f) => f.rule)).toEqual([RULE_IDS.exitClearWidth]);
  });
});
