/** @jest-environment node */
// Batch 10: a fail-safe electrified lock that holds the egress side is a warning, not an error, until release paths
// are modelled (the trade's ruling); its own rule, so an acceptance of the warning can never hide the error.
// Made-up doors and sets only; no device is named.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { commandSchema, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { completeLintEdit } from "./helpers/lint-edit";
import { EGRESS_RULES, ELECTRIFIED_LOCKS, OCCUPANT_LOAD_KEY, RULE_IDS } from "../src";
import { saveExitTable } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, recordIdOf, saveSet, setValues, wall } from "./helpers/model";

const set = openingsSet();
const R = RULE_IDS;
const ELECTRIC = new Set<string>([R.egressBlocked, R.egressHeldFailSafe]);

/** One unrated exit door D-1 that swings with egress, with set HW-1; only the lock fields (and the load) vary. */
function exitDoor(lock: string | undefined, side: string | undefined, load: number | null = 60): ModelState {
  const values: Record<string, unknown> = { "architecture.door_operation": "SINGLE_SWING_LEFT", "openings.egress_direction": "INWARD" };
  if (load !== null) values[OCCUPANT_LOAD_KEY] = load;
  return apply(set, emptyModel("openings-egress-fail-safe"), [
    level,
    wall("W-1", 0),
    { ...door("D-1", "W-1", values, 900), side: 1 },
    saveSet("HW-1", { electrifiedLock: lock, egressSide: side }),
    setValues(["D-1"], { "openings.hardware_set": "HW-1" }),
    saveExitTable(),
  ]);
}

const electric = (m: ModelState) => runPackLint(m, set).filter((f) => ELECTRIC.has(f.rule));

describe("egress_held_fail_safe", () => {
  it("is its own rule id, declared as a warning", () => {
    const rule = EGRESS_RULES.find((r) => r.id === "openings.egress_held_fail_safe");
    expect([R.egressHeldFailSafe, rule?.severity]).toStrictEqual(["openings.egress_held_fail_safe", "warning"]);
  });

  it("flags a fail-safe lock that holds the egress side, as a warning, with the modelled-states wording", () => {
    const out = electric(exitDoor("fail_safe", "held_when_locked"));
    // Batch 13: the finding names the set's record beside the door (P5 F1).
    expect(out.map((f) => [f.rule, f.severity, f.elementIds])).toStrictEqual([[R.egressHeldFailSafe, "warning", ["D-1", recordIdOf("openings.hardware_set", "HW-1")].sort()]]);
    expect(out[0]!.message).toBe("D-1: can't be exited in one motion while powered and secured, in the modelled states (no release paths); set HW-1's fail-safe lock holds the egress side.");
  });

  it("egress_blocked keeps the fail-secure case as an error, with the modelled-states wording", () => {
    const out = electric(exitDoor("fail_secure", "held_when_locked"));
    expect(out.map((f) => [f.rule, f.severity])).toStrictEqual([[R.egressBlocked, "error"]]);
    expect(out[0]!.message).toBe("D-1: can't be exited in one motion while secured or unpowered, in the modelled states; set HW-1's fail-secure electrified lock holds the egress side.");
  });

  it.each([
    [undefined, undefined, []],
    ["none", undefined, []],
    ["fail_safe", "free", []],
    ["fail_secure", "free", []],
    ["fail_safe", "held_when_locked", [R.egressHeldFailSafe]],
    ["fail_secure", "held_when_locked", [R.egressBlocked]],
  ] as const)("a %s lock whose egress side is %s raises %j: never both", (lock, side, want) => {
    expect(electric(exitDoor(lock, side)).map((f) => f.rule)).toStrictEqual(want);
  });

  it("every lock value is covered by exactly one of the two rules, or neither", () => {
    for (const lock of ELECTRIFIED_LOCKS) {
      const side = lock === "none" ? undefined : "held_when_locked";
      expect(electric(exitDoor(lock, side)).length).toBeLessThanOrEqual(1);
    }
  });

  it("both messages fit whole with a demo-length mark and set id (D-101, HW-101)", () => {
    for (const lock of ["fail_safe", "fail_secure"]) {
      const m = apply(set, exitDoor(lock, "held_when_locked"), [saveSet("HW-101", { electrifiedLock: lock, egressSide: "held_when_locked" }), setValues(["D-1"], { "openings.hardware_set": "HW-101" })]);
      const named = { ...m, elements: { ...m.elements, "D-1": { ...m.elements["D-1"]!, mark: "D-101" } } } as ModelState;
      const msg = electric(named)[0]!.message;
      expect([msg.length <= 160, msg.endsWith("holds the egress side.")]).toStrictEqual([true, true]);
    }
  });

  it("a door that isn't an exit door (no occupant load) isn't checked", () => {
    expect(electric(exitDoor("fail_safe", "held_when_locked", null))).toStrictEqual([]);
  });
});

describe("per edit: the two ids never stand for each other", () => {
  function edit(before: ModelState, raw: unknown) {
    return withPackSet(set, () =>
      withUpgradePolicy(() => true, () => {
        const engine = new LintEngine();
        engine.build(before);
        const res = executeCommand(before, commandSchema.parse(raw));
        if (!res.ok) throw new Error(res.error.message);
        const after: ModelState = { ...res.model, revision: (before.revision + 1) as Revision };
        return { after, block: completeLintEdit(engine, { before, after, changedIds: [...res.changedIds, ...res.removedIds].map(String), options: { config: DEFAULT_LINT_CONFIG } }) };
      }),
    );
  }

  it("changing the set from fail-safe to fail-secure resolves the warning id and raises the error id", () => {
    const safe = exitDoor("fail_safe", "held_when_locked");
    const warning = electric(safe)[0]!;
    expect(warning.rule).toBe(R.egressHeldFailSafe);
    const { after, block } = edit(safe, saveSet("HW-1", { electrifiedLock: "fail_secure", egressSide: "held_when_locked" }, "HW-1"));
    expect(block.status).toBe("ok");
    expect(block.resolved).toContain(warning.id);
    expect(block.new.filter((f) => ELECTRIC.has(f.rule)).map((f) => [f.rule, f.sev, f.ids])).toStrictEqual([[R.egressBlocked, "error", ["D-1", recordIdOf("openings.hardware_set", "HW-1")].sort()]]);
    // Same door, other rule: a new id, so an acceptance of the warning can't suppress it.
    const error = electric(after);
    expect(error.map((f) => f.rule)).toStrictEqual([R.egressBlocked]);
    expect(error[0]!.id).not.toBe(warning.id);
  });

  it("and back: fail-secure to fail-safe resolves the error id and raises the warning id", () => {
    const secure = exitDoor("fail_secure", "held_when_locked");
    const error = electric(secure)[0]!;
    const { block } = edit(secure, saveSet("HW-1", { electrifiedLock: "fail_safe", egressSide: "held_when_locked" }, "HW-1"));
    expect(block.status).toBe("ok");
    expect(block.resolved).toContain(error.id);
    expect(block.new.filter((f) => ELECTRIC.has(f.rule)).map((f) => f.rule)).toStrictEqual([R.egressHeldFailSafe]);
  });
});
