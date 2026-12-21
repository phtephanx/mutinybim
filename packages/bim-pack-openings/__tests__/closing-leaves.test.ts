/** @jest-environment node */
// Batch 9: closers per leaf on pairs (README trade question 3). Made-up doors and sets only.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { commandSchema, evaluateFormSchedule, executeCommand, withUpgradePolicy, type FormScheduleDefinition, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { completeLintEdit } from "./helpers/lint-edit";
import { CLOSING_LEAVES, HARDWARE_SET_FORM, RULE_IDS } from "../src";
import { saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, refusal, saveSet, setValues, wall } from "./helpers/model";

const set = openingsSet();
const R = RULE_IDS;

interface Opts {
  readonly leaves?: string;
  readonly pair?: boolean;
  readonly rating?: string | null;
  readonly wallHours?: number | null;
}

/** One door D-1 with set HW-1 (closer, positive latch); by default a 45 min pair in a 1-hour wall with a coordinator. */
function pairDoor(o: Opts = {}): ModelState {
  const pair = o.pair ?? true;
  const values: Record<string, unknown> = { "architecture.door_operation": pair ? "DOUBLE_DOOR_SINGLE_SWING" : "SINGLE_SWING_LEFT" };
  const rating = o.rating === undefined ? "45 min" : o.rating;
  if (rating !== null) values["arch.fire_rating"] = rating;
  if (!pair) values["architecture.door_handing"] = "LH";
  const hours = o.wallHours === undefined ? 1 : o.wallHours;
  return apply(set, emptyModel("openings-closing-leaves"), [
    level,
    saveTable(),
    wall("W-1", 0, hours === null ? {} : { values: { "arch.fire_resistance": hours } }),
    door("D-1", "W-1", values, pair ? 1800 : 900),
    saveSet("HW-1", { pairHardware: pair ? "coordinator" : "none", closingLeaves: o.leaves }),
    setValues(["D-1"], { "openings.hardware_set": "HW-1" }),
  ]);
}

const onDoor = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings.") && f.elementIds.includes("D-1"));
const rules = (m: ModelState) => onDoor(m).map((f) => f.rule);

describe("the closing-leaves field", () => {
  it("says whether a pair closes each leaf or only its active one", () => {
    expect(CLOSING_LEAVES).toStrictEqual(["each_leaf", "active_leaf_only"]);
  });

  it("refuses a value it doesn't know", () => {
    expect(refusal(set, pairDoor(), saveSet("HW-2", { closingLeaves: "some_leaves" }))).not.toBeNull();
  });

  it("the hardware-set form shows it after CLOSING, blank when a set doesn't say", () => {
    const m = apply(set, pairDoor(), [saveSet("HW-2", { closingLeaves: "each_leaf" })]);
    const def: FormScheduleDefinition = { kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template! };
    const form = withPackSet(set, () => evaluateFormSchedule(m, def));
    expect(form.problem).toBeNull();
    expect(form.grid.rows.map((r) => r.slice(2, 4))).toStrictEqual([
      ["closer", ""],
      ["closer", "each_leaf"],
    ]);
  });
});

// Batch 13 (P5 F1): this claim is rated_door_leaf_closing now, split from rated_door_closing_latching.
describe("rated_door_leaf_closing on pairs", () => {
  it("flags a rated pair whose set closes only the active leaf", () => {
    const out = onDoor(pairDoor({ leaves: "active_leaf_only" }));
    expect(out.map((f) => [f.rule, f.severity])).toStrictEqual([[R.leafClosing, "error"]]);
    expect(out[0]!.message).toBe("D-1: only the pair's active leaf closes (hardware set HW-1); a rated door needs a closer on each leaf.");
  });

  it("flags a pair in a rated wall the same way, naming the wall's rating", () => {
    // The unrated door also raises the rating mismatch; this test reads only the closing finding.
    const closing = onDoor(pairDoor({ leaves: "active_leaf_only", rating: null })).filter((f) => f.rule === R.leafClosing);
    expect(closing.map((f) => f.message)).toStrictEqual(["D-1: only the pair's active leaf closes (hardware set HW-1); a door in a 1-hour wall needs a closer on each leaf."]);
  });

  it.each([["each_leaf"], [undefined]])("a rated pair whose set says %s passes", (leaves) => {
    expect(rules(pairDoor({ leaves }))).toStrictEqual([]);
  });

  it("is ignored on a single leaf, where one set may serve singles and pairs alike", () => {
    expect(rules(pairDoor({ leaves: "active_leaf_only", pair: false }))).toStrictEqual([]);
  });

  it("is ignored on an unrated pair in an unrated wall", () => {
    expect(rules(pairDoor({ leaves: "active_leaf_only", rating: null, wallHours: null }))).toStrictEqual([]);
  });

  it("per edit: changing the set to close only the active leaf raises the finding", () => {
    const before = pairDoor({ leaves: "each_leaf" });
    const block = withPackSet(set, () =>
      withUpgradePolicy(() => true, () => {
        const engine = new LintEngine();
        engine.build(before);
        const res = executeCommand(before, commandSchema.parse(saveSet("HW-1", { pairHardware: "coordinator", closingLeaves: "active_leaf_only" }, "HW-1")));
        if (!res.ok) throw new Error(res.error.message);
        const after = { ...res.model, revision: (before.revision + 1) as Revision };
        return completeLintEdit(engine, { before, after, changedIds: [...res.changedIds, ...res.removedIds].map(String), options: { config: DEFAULT_LINT_CONFIG } });
      }),
    );
    expect(block.status).toBe("ok");
    expect(block.new.map((f) => f.rule)).toStrictEqual([R.leafClosing]);
  });
});
