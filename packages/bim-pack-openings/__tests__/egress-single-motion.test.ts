/** @jest-environment node */
// Batch 12b: a passive single-motion egress rule. A hardware set lists the passive restraints on the egress side
// besides the latch, each released with the latch's own motion or separately. On an exit door, a set whose latch and
// restraints take more than one operation to open raises one finding. Generic wording, no code clause, no device
// named; made-up doors and sets in a synthetic fixture only.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { commandSchema, evaluateFormSchedule, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, lintEdit } from "@permitzip/bim-lint";
import { completeLintEdit } from "./helpers/lint-edit";
import { EGRESS_RULES, HARDWARE_SET_FORM, HARDWARE_SET_TEMPLATE, RULE_IDS } from "../src";
import { saveExitTable } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, refusal, saveSet, setValues, wall, type SetFields } from "./helpers/model";

const set = openingsSet();
const R = RULE_IDS;
const RULE = "openings.egress_single_motion";
const sep = (label: string) => ({ label, release: "separate" });
const withLatch = (label: string) => ({ label, release: "with_latch" });

interface Opts extends SetFields {
  readonly load?: number | null;
  readonly designated?: boolean;
  readonly mark?: string;
  readonly setId?: string;
}

/** One unrated exit door D-1 (load 60, swings with egress) with set HW-1 (or `setId`); the set's fields vary. */
function exitDoor(o: Opts = {}): ModelState {
  const id = o.setId ?? "HW-1";
  const values: Record<string, unknown> = { "architecture.door_operation": "SINGLE_SWING_LEFT", "openings.egress_direction": "INWARD", "openings.hardware_set": id };
  if (o.load !== null) values["openings.occupant_load"] = o.load ?? 60;
  if (o.designated !== undefined) values["openings.egress_door"] = o.designated;
  return apply(set, emptyModel("openings-single-motion"), [
    level,
    wall("W-1", 0),
    { ...door("D-1", "W-1", {}, 900), side: 1, ...(o.mark ? { mark: o.mark } : {}) },
    saveSet(id, o),
    setValues(["D-1"], values),
    saveExitTable(),
  ]);
}

const openings = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings."));
const motion = (m: ModelState) => openings(m).filter((f) => f.rule === RULE);
const rules = (m: ModelState) => openings(m).map((f) => f.rule).sort();

/** The element id of the saved set record named `id`. */
function recordId(m: ModelState, id: string): string {
  const el = Object.values(m.elements).find((e) => e.kind === "service_catalog" && e.entry.type === "openings.hardware_set" && Reflect.get(e.entry, "id") === id);
  if (!el) throw new Error(`no set ${id}`);
  return el.id;
}

describe("a set's passive restraints (egressRestraints)", () => {
  const base = apply(set, emptyModel("openings-restraints"), [level]);

  it("saves up to four, each labelled and released with the latch or separately; a set without them still reads", () => {
    expect(refusal(set, base, saveSet("HW-1", { egressRestraints: [withLatch("bolt"), sep("chain"), sep("second lock"), withLatch("top bolt")] }))).toBeNull();
    expect(refusal(set, base, saveSet("HW-1"))).toBeNull();
  });

  it.each([
    ["a release that isn't one of the two", [{ label: "bolt", release: "by_hand" }]],
    ["an empty label", [sep("  ")]],
    ["a label over 24 characters", [sep("b".repeat(25))]],
    ["five restraints", [sep("a"), sep("b"), sep("c"), sep("d"), sep("e")]],
    ["the same label twice, in any letter case", [sep("Bolt"), withLatch("bolt")]],
    ["an extra key", [{ label: "bolt", release: "separate", note: "x" }]],
    ["a list that isn't one", "bolt"],
  ])("refuses %s", (_what, restraints) => {
    expect(refusal(set, base, saveSet("HW-1", { egressRestraints: restraints }))).not.toBeNull();
  });

  it("refuses a restraint released with the latch on a set that has no latching", () => {
    expect(refusal(set, base, saveSet("HW-1", { latching: "none", egressRestraints: [withLatch("bolt")] }))).toMatch(/latch/);
    expect(refusal(set, base, saveSet("HW-1", { latching: "none", egressRestraints: [sep("bolt")] }))).toBeNull();
  });

  it("shows in the hardware-set form as EGRESS RESTRAINTS; a set without them reads none", () => {
    const m = apply(set, base, [saveSet("HW-1", { egressRestraints: [sep("deadbolt"), withLatch("chain")] }), saveSet("HW-2")]);
    const col = HARDWARE_SET_TEMPLATE.body.columns.findIndex((c) => c.heading === "EGRESS RESTRAINTS");
    expect(col).toBeGreaterThan(0);
    const form = withPackSet(set, () => evaluateFormSchedule(m, { kind: HARDWARE_SET_FORM.kind, template: HARDWARE_SET_FORM.template! }));
    expect(form.grid.rows.map((r) => [r[0], r[col]])).toStrictEqual([
      ["HW-1", "deadbolt (separate); chain (with latch)"],
      ["HW-2", "none"],
    ]);
  });
});

describe("openings.egress_single_motion", () => {
  it("is its own rule id, an error at version 1", () => {
    const rule = EGRESS_RULES.find((r) => r.id === RULE);
    expect([R.egressSingleMotion, rule?.severity, rule?.version]).toStrictEqual([RULE, "error", 1]);
  });

  it("flags an exit door whose latch and a separately released restraint take two operations, outcome first", () => {
    const m = exitDoor({ egressRestraints: [sep("deadbolt")] });
    const out = motion(m);
    expect(out.map((f) => [f.severity, f.message])).toStrictEqual([["error", 'D-1: takes 2 operations to exit, not one (hardware set HW-1: the latch, and "deadbolt" released separately).']]);
    expect(rules(m)).toStrictEqual([RULE]);
  });

  it("names the door and the set's record, sorted, so the finding id is the rule plus both", () => {
    const m = exitDoor({ egressRestraints: [sep("deadbolt")] });
    const f = motion(m)[0]!;
    expect(f.elementIds).toStrictEqual(["D-1", recordId(m, "HW-1")].sort());
    expect(f.id).toBe(`${RULE}:${[...f.elementIds].join("|")}`);
  });

  it("counts every separate operation", () => {
    expect(motion(exitDoor({ egressRestraints: [sep("bolt"), sep("chain")] })).map((f) => f.message)).toStrictEqual(['D-1: takes 3 operations to exit, not one (hardware set HW-1: the latch, and "bolt" and "chain" released separately).']);
    expect(motion(exitDoor({ latching: "none", egressRestraints: [sep("bolt"), sep("chain")] })).map((f) => f.message)).toStrictEqual(['D-1: takes 2 operations to exit, not one (hardware set HW-1: "bolt" and "chain" released separately).']);
  });

  it.each([
    ["released with the latch", { egressRestraints: [withLatch("deadbolt")] }],
    ["one separate restraint and no latch", { latching: "none", egressRestraints: [sep("bolt")] }],
    ["no restraints listed", {}],
    ["an empty list", { egressRestraints: [] }],
  ])("passes a set whose restraints are %s", (_what, o) => {
    expect(motion(exitDoor(o as Opts))).toStrictEqual([]);
  });

  it("checks only exit doors: designated Yes (even with no load), or left blank with a load", () => {
    const two = { egressRestraints: [sep("deadbolt")] };
    expect(motion(exitDoor({ ...two, load: null }))).toStrictEqual([]);
    expect(motion(exitDoor({ ...two, designated: false }))).toStrictEqual([]);
    expect(rules(exitDoor({ ...two, load: null, designated: true }))).toStrictEqual([RULE, R.exitNotChecked].sort());
  });

  // Batch 13: the key case is egress_lock_key, split from egress_lock_operation (P5 F1).
  it("leaves a set that already says two operations or a key to the lock rules: one finding per door", () => {
    expect(rules(exitDoor({ mechanicalLock: "several_operations", egressRestraints: [sep("deadbolt")] }))).toStrictEqual([R.egressLockOperation]);
    expect(rules(exitDoor({ mechanicalLock: "key_tool_or_knowledge", egressRestraints: [sep("deadbolt")] }))).toStrictEqual([R.egressLockKey]);
    expect(rules(exitDoor({ mechanicalLock: "one_operation", egressRestraints: [sep("deadbolt")] }))).toStrictEqual([RULE]);
  });

  it("counts a set's passive restraints whether or not it also has an electrified lock", () => {
    expect(rules(exitDoor({ electrifiedLock: "fail_safe", egressSide: "free", egressRestraints: [sep("deadbolt")] }))).toStrictEqual([RULE]);
  });

  it("keeps the outcome inside the 160-character cap with a 40-character mark, set id and long labels", () => {
    const mark = "M".repeat(40);
    const out = motion(exitDoor({ mark, setId: "S".repeat(40), egressRestraints: [sep("a".repeat(24)), sep("b".repeat(24)), sep("c".repeat(24))] }));
    expect(out.length).toBe(1);
    expect([out[0]!.message.length <= 160, out[0]!.message.startsWith(`${mark}: takes 4 operations to exit, not one`)]).toStrictEqual([true, true]);
  });
});

describe("an acceptance can't go stale when the set changes", () => {
  function edit(before: ModelState, raw: unknown, expired = false) {
    return withPackSet(set, () =>
      withUpgradePolicy(
        () => true,
        () => {
          const engine = new LintEngine();
          engine.build(before);
          const res = executeCommand(before, commandSchema.parse(raw));
          if (!res.ok) throw new Error(res.error.message);
          const after: ModelState = { ...res.model, revision: (before.revision + 1) as Revision };
          const input = { before, after, changedIds: [...res.changedIds, ...res.removedIds].map(String), options: { config: DEFAULT_LINT_CONFIG } };
          const block = expired ? lintEdit(engine, { ...input, budgetMs: 0 }) : completeLintEdit(engine, input);
          return { engine, after, block };
        },
      ),
    );
  }

  it("defers an expired edit without resolving the old finding and rechecks the new hardware set", () => {
    const before = apply(set, exitDoor({ egressRestraints: [sep("deadbolt")] }), [saveSet("HW-2", { egressRestraints: [sep("chain")] })]);
    const old = motion(before)[0]!;
    const { engine, after, block } = edit(before, setValues(["D-1"], { "openings.hardware_set": "HW-2" }), true);
    expect(block.status).toBe("deferred");
    expect(block.reason).toContain("lint budget");
    expect(block.resolved).not.toContain(old.id);
    expect(engine.revision).toBe(after.revision);
    const fresh = withPackSet(set, () => engine.check({ config: DEFAULT_LINT_CONFIG }).filter((f) => f.rule === RULE));
    expect(fresh.map((f) => f.id)).toEqual(motion(after).map((f) => f.id));
    expect(fresh[0]?.elementIds).toContain(recordId(after, "HW-2"));
  });

  it("switching the door to another set that also takes two operations gives a new id: the old one resolves, the new one is new", () => {
    const before = apply(set, exitDoor({ egressRestraints: [sep("deadbolt")] }), [saveSet("HW-2", { egressRestraints: [sep("chain")] })]);
    const old = motion(before)[0]!;
    const { after, block } = edit(before, setValues(["D-1"], { "openings.hardware_set": "HW-2" }));
    const now = motion(after)[0]!;
    expect(now.id).not.toBe(old.id);
    expect(now.elementIds).toContain(recordId(after, "HW-2"));
    // A per-edit entry carries the rule and its ids (no finding id of its own).
    expect([block.status, block.resolved.includes(old.id), block.new.map((f) => [f.rule, f.ids])]).toStrictEqual(["ok", true, [[RULE, now.elementIds]]]);
  });

  it("renaming the set gives a new id too (the record's id changes with its name)", () => {
    const before = exitDoor({ egressRestraints: [sep("deadbolt")] });
    const old = motion(before)[0]!;
    const after = apply(set, before, [saveSet("HW-9", { egressRestraints: [sep("deadbolt")] }, "HW-1")]);
    expect((after.elements["D-1"] as { values?: Record<string, unknown> }).values?.["openings.hardware_set"]).toBe("HW-9");
    expect(motion(after).map((f) => f.id === old.id)).toStrictEqual([false]);
  });

  it("editing the set down to one operation resolves the finding", () => {
    const before = exitDoor({ egressRestraints: [sep("deadbolt")] });
    const old = motion(before)[0]!;
    const { after, block } = edit(before, saveSet("HW-1", { egressRestraints: [withLatch("deadbolt")] }, "HW-1"));
    expect(motion(after)).toStrictEqual([]);
    expect(block.resolved).toContain(old.id);
  });

  // Pinned residual, for the next review: the id is the rule and its elements, so an edit inside the same set that
  // still needs more than one operation keeps the id, and an acceptance of it still applies. The message changes;
  // the host keys acceptances by finding id and rule version only, with no fingerprint of the content.
  it("residual: adding another separate restraint to the same set keeps the id and changes only the message", () => {
    const before = exitDoor({ egressRestraints: [sep("deadbolt")] });
    const old = motion(before)[0]!;
    const after = apply(set, before, [saveSet("HW-1", { egressRestraints: [sep("deadbolt"), sep("chain")] }, "HW-1")]);
    const now = motion(after)[0]!;
    expect([now.id === old.id, now.message === old.message]).toStrictEqual([true, false]);
  });

  // Batch 12 pinned a contrast here: the older lock rules named the door alone, so switching it to another failing set
  // kept their id. Batch 13 (P5 F1) closed it: every finding about a set names the set's record.
  it("closed in batch 13: egress_lock_operation names the set's record, so a switch to another failing set gives a new id", () => {
    const before = apply(set, exitDoor({ mechanicalLock: "several_operations" }), [saveSet("HW-2", { mechanicalLock: "several_operations" })]);
    const old = openings(before).find((f) => f.rule === R.egressLockOperation)!;
    const after = apply(set, before, [setValues(["D-1"], { "openings.hardware_set": "HW-2" })]);
    const now = openings(after).find((f) => f.rule === R.egressLockOperation)!;
    expect([now.id === old.id, now.elementIds]).toStrictEqual([false, ["D-1", recordId(after, "HW-2")].sort()]);
  });
});
