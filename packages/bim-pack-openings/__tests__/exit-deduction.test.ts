/** @jest-environment node */
// Batch 8: an optional clear-width deduction column on the exit table (README trade question 5). All values are
// made up; 37 mm matches no code.
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { commandSchema, executeCommand, withUpgradePolicy, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { completeLintEdit } from "./helpers/lint-edit";
import { OCCUPANT_LOAD_KEY, RULE_IDS, exitRow } from "../src";
import { TEST_EXIT_TABLE, saveExitTable, withDeduction } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, refusal, saveSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();
const R = RULE_IDS;
const WIDTH = new Set<string>([R.exitClearWidth, R.exitNotChecked]);

/** One exit door D-1 for 60 occupants (row: 888 mm, swing with egress) that swings with egress; only its width and the table vary. */
function exitDoor(widthMm: number, table: Record<string, unknown> = withDeduction(), unitSystem: "imperial" | "metric" = "imperial"): ModelState {
  const empty = emptyModel("openings-exit-deduction");
  return apply(set, { ...empty, settings: { ...empty.settings, unitSystem } }, [
    level,
    wall("W-1", 0),
    { ...door("D-1", "W-1", { "architecture.door_operation": "SINGLE_SWING_LEFT", [OCCUPANT_LOAD_KEY]: 60, "openings.egress_direction": "INWARD" }, widthMm), side: 1 },
    saveSet("HW-1"),
    setValues(["D-1"], { "openings.hardware_set": "HW-1" }),
    saveExitTable(table),
  ]);
}

const found = (m: ModelState) => runPackLint(m, set).filter((f) => WIDTH.has(f.rule));
const rules = (m: ModelState) => found(m).map((f) => f.rule);

describe("the exit table's clear-width deduction", () => {
  it("is read per row, in millimetres; a table without the column deducts nothing", () => {
    withPackSet(set, () => {
      const row = exitRow(exitDoor(900).elements, 60);
      expect(row.s === "ok" && [row.minWidthMm, row.deductionMm]).toStrictEqual([888, 37]);
      const plain = exitRow(exitDoor(900, TEST_EXIT_TABLE).elements, 60);
      expect(plain.s === "ok" && plain.deductionMm).toBe(0);
    });
  });

  it("converts a deduction given in cm", () => {
    withPackSet(set, () => {
      const row = exitRow(exitDoor(900, withDeduction([3.7, 3.7, 3.7], "cm")).elements, 60);
      expect(row.s).toBe("ok");
      if (row.s === "ok") expect(row.deductionMm).toBeCloseTo(37, 6);
    });
  });

  it("a door whose clear width (nominal less the deduction) is exactly the minimum passes; 1 mm narrower fails", () => {
    expect(rules(exitDoor(925))).toStrictEqual([]);
    expect(rules(exitDoor(924))).toStrictEqual([R.exitClearWidth]);
    expect(rules(exitDoor(924, withDeduction([3.7, 3.7, 3.7], "cm")))).toStrictEqual([R.exitClearWidth]);
  });

  it("without the column, the check is on nominal width, as before", () => {
    expect(rules(exitDoor(888, TEST_EXIT_TABLE))).toStrictEqual([]);
    expect(rules(exitDoor(888))).toStrictEqual([R.exitClearWidth]);
  });

  it("names the clear width, the nominal width and the deduction, outcome first", () => {
    const msg = found(exitDoor(900))[0]!.message;
    expect(msg).toMatch(/^D-1: \S.* clear \(\S.* wide, less \S.*\), \S.* short of the \S.* that 60 occupants need \(Test-only exit table\)\.$/);
    expect(msg).not.toMatch(/\d mm\b/);
  });

  it("with no deduction, the message is the one it always was", () => {
    expect(found(exitDoor(800, TEST_EXIT_TABLE))[0]!.message).toMatch(/^D-1: \S.* wide, \S.* short of the \S.* that 60 occupants need \(Test-only exit table\)\.$/);
  });

  it("a deduction at least as wide as the door leaves no clear width, and the door is flagged", () => {
    expect(rules(exitDoor(900, withDeduction([950, 950, 950])))).toStrictEqual([R.exitClearWidth]);
  });

  // Batch 11 (Dot's b7-9 objection): the tests above give every row the same deduction and check only the rule id,
  // so a build that always took the first row's deduction, or dropped the clamp at zero, passed them all.
  describe("unequal deductions per row (0, 37 and 40 mm), and the clamp as displayed", () => {
    const unequal = withDeduction([0, 37, 40]);

    it("each count reads its own row's deduction", () => {
      withPackSet(set, () => {
        const m = exitDoor(900, unequal).elements;
        const at = (load: number) => {
          const row = exitRow(m, load);
          return row.s === "ok" ? row.deductionMm : row.s;
        };
        expect([at(1), at(34), at(35), at(60), at(139), at(140), at(500)]).toStrictEqual([0, 0, 37, 37, 37, 40, 40]);
      });
    });

    it("the door for 60 occupants is judged on the middle row's 37 mm: 925 passes, 924 fails", () => {
      // The first row's deduction (0) would pass 924; the last row's (40) would fail 925.
      expect([rules(exitDoor(925, unequal)), rules(exitDoor(924, unequal))]).toStrictEqual([[], [R.exitClearWidth]]);
      expect(found(exitDoor(924, unequal, "metric"))[0]!.message).toBe("D-1: 887 mm clear (924 mm wide, less 37 mm), 1 mm short of the 888 mm that 60 occupants need (Test-only exit table).");
    });

    it("a deduction wider than the door displays zero clear width and says the deduction exceeds the width", () => {
      expect(found(exitDoor(900, withDeduction([950, 950, 950]), "metric")).map((f) => f.message)).toStrictEqual([
        "D-1: 0 mm clear (the 950 mm deduction exceeds the 900 mm width), 888 mm short of the 888 mm that 60 occupants need (Test-only exit table).",
      ]);
      expect(found(exitDoor(900, withDeduction([950, 950, 950]))).map((f) => f.message)).toStrictEqual([
        "D-1: 0'-0\" clear (the 3'-1 7/16\" deduction exceeds the 2'-11 3/8\" width), 2'-11\" short of the 2'-11\" that 60 occupants need (Test-only exit table).",
      ]);
    });
  });

  it("rows for one count that differ only in their deduction disagree", () => {
    const t = withDeduction();
    const rows = [...(t.rows as unknown[][]), [35, 888, 1, 40]];
    expect(rules(exitDoor(950, { ...t, rows }))).toStrictEqual([R.exitNotChecked]);
    expect(found(exitDoor(950, { ...t, rows }))[0]!.message).toMatch(/rows from 35 occupants disagree/);
  });

  it("a long table name leaves the outcome visible", () => {
    const msg = found(exitDoor(900, { ...withDeduction(), name: "Synthetic exit table ".repeat(8).trim() }))[0]!.message;
    expect(msg.length).toBeLessThanOrEqual(160);
    expect(msg).toMatch(/^D-1: \S.* clear \(\S.* wide, less \S.*\), \S.* short of the /);
  });
});

describe("refused when the table is saved, naming the column", () => {
  const base = exitDoor(900, TEST_EXIT_TABLE);

  it("a unit that isn't a length", () => {
    expect(refusal(set, base, saveExitTable(withDeduction([37, 37, 37], "paces")))).toMatch(/clear_width_deduction_mm is in \\?"paces\\?", which isn't a length/);
  });

  it("a cell that isn't a number", () => {
    expect(refusal(set, base, saveExitTable(withDeduction([37, "lots", 37])))).toMatch(/clear_width_deduction_mm/);
  });

  it("a negative cell", () => {
    expect(refusal(set, base, saveExitTable(withDeduction([37, -5, 37])))).toMatch(/clear_width_deduction_mm/);
  });

  // Batch 11 (Dot's b7-9 objection): finite cells that overflow once converted to millimetres.
  it.each([
    ["deduction", withDeduction([37, 1e308, 37], "m"), /column clear_width_deduction_mm, row 2: too large to convert to millimetres/],
    ["clear width", { ...TEST_EXIT_TABLE, columns: TEST_EXIT_TABLE.columns.map((c) => (c.key === "min_clear_width_mm" ? { ...c, unit: "m" } : c)), rows: [[1, 0.777, 0], [35, 1e308, 1], [140, 1.666, 1]] }, /column min_clear_width_mm, row 2: too large to convert to millimetres/],
  ] as const)("a %s cell that overflows once converted (1e308 m)", (_what, table, message) => {
    expect(refusal(set, base, saveExitTable(table))).toMatch(message);
  });

  it("a large cell that still converts to a finite length is accepted (1e300 m)", () => {
    expect(refusal(set, base, saveExitTable(withDeduction([37, 1e300, 37], "m")))).toBeNull();
  });

  it("a stored deduction that overflows (written by hand) stops the check, and nothing prints as Infinity", () => {
    const m = exitDoor(900);
    const stored = Object.values(m.elements).find((el) => el.kind === "service_catalog" && el.entry.type === TEST_EXIT_TABLE.type);
    if (stored?.kind !== "service_catalog") throw new Error("no stored exit table");
    const t = withDeduction([1e308, 1e308, 1e308], "m");
    const bad = withElement(m, { ...stored, entry: { ...stored.entry, columns: t.columns, rows: t.rows } } as BimElement);
    const out = found(bad);
    expect(out.map((f) => f.rule)).toStrictEqual([R.exitNotChecked]);
    expect(out[0]!.message).toMatch(/too large to convert to millimetres/);
    expect(out[0]!.message).not.toMatch(/In,?fin|Infinity|NaN|undefined/);
  });

  it("a stored table with a negative deduction (written by hand) stops the check rather than widening the door", () => {
    const m = exitDoor(900);
    const stored = Object.values(m.elements).find((el) => el.kind === "service_catalog" && el.entry.type === TEST_EXIT_TABLE.type);
    if (stored?.kind !== "service_catalog") throw new Error("no stored exit table");
    const t = withDeduction([37, -5, 37]);
    const bad = withElement(m, { ...stored, entry: { ...stored.entry, rows: t.rows } } as BimElement);
    expect(rules(bad)).toStrictEqual([R.exitNotChecked]);
  });
});

describe("per edit", () => {
  it("adding the deduction column to a saved table raises the width finding on a door that passed", () => {
    const before = exitDoor(900, TEST_EXIT_TABLE);
    expect(rules(before)).toStrictEqual([]);
    const block = withPackSet(set, () =>
      withUpgradePolicy(() => true, () => {
        const engine = new LintEngine();
        engine.build(before);
        const res = executeCommand(before, commandSchema.parse({ type: "save_catalog_entry", entry: withDeduction(), replaces: TEST_EXIT_TABLE.id }));
        if (!res.ok) throw new Error(res.error.message);
        const after = { ...res.model, revision: (before.revision + 1) as Revision };
        return completeLintEdit(engine, { before, after, changedIds: [...res.changedIds, ...res.removedIds].map(String), options: { config: DEFAULT_LINT_CONFIG } });
      }),
    );
    expect(block.status).toBe("ok");
    expect(block.new.map((f) => f.rule)).toStrictEqual([R.exitClearWidth]);
  });
});
