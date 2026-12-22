/** @jest-environment node */
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { commandSchema, executeCommand, withUpgradePolicy, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { completeLintEdit } from "./helpers/lint-edit";
import { EGRESS_DIRECTION_KEY, EXIT_TABLE_SCHEMA, OCCUPANT_LOAD_KEY, RULE_IDS, exitRow } from "../src";
import { TEST_EXIT_TABLE, saveExitTable } from "./fixtures/exit-table";
import { apply, door, emptyModel, level, openingsSet, recordIdOf, saveSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();
const R = RULE_IDS;
const EXIT = new Set<string>([R.exitSwingDirection, R.exitClearWidth, R.exitNotChecked]);

interface Opts {
  readonly load?: unknown;
  readonly egress?: string | null;
  readonly op?: string;
  readonly widthMm?: number;
  readonly side?: 1 | -1;
  readonly tables?: readonly unknown[];
}

/** One unrated door D-1 (side +1 swings INWARD) with a good hardware set, so only exit rules can speak. */
function exitDoor(o: Opts = {}): ModelState {
  const values: Record<string, unknown> = { "architecture.door_operation": o.op ?? "SINGLE_SWING_LEFT" };
  if (o.load !== undefined) values[OCCUPANT_LOAD_KEY] = o.load;
  if (o.egress !== null) values[EGRESS_DIRECTION_KEY] = o.egress ?? "INWARD";
  return apply(set, emptyModel("openings-exit-rules"), [
    level,
    wall("W-1", 0),
    { ...door("D-1", "W-1", values, o.widthMm ?? 900), side: o.side ?? 1 },
    saveSet("HW-1"),
    setValues(["D-1"], { "openings.hardware_set": "HW-1" }),
    ...(o.tables ?? [saveExitTable()]),
  ]);
}

const exitFindings = (m: ModelState) => runPackLint(m, set).filter((f) => EXIT.has(f.rule));
const rules = (m: ModelState) => exitFindings(m).map((f) => f.rule).sort();
const messages = (m: ModelState) => exitFindings(m).map((f) => f.message);

describe("the test-only exit table", () => {
  it("says it is test values only and parses", () => {
    expect(TEST_EXIT_TABLE.citation.source.startsWith("Test values only")).toBe(true);
    expect(EXIT_TABLE_SCHEMA.safeParse(TEST_EXIT_TABLE).success).toBe(true);
  });

  it("picks the row an occupant count falls in", () => {
    const m = exitDoor({ load: 60 });
    withPackSet(set, () => {
      // Batch 13: the pick carries the table's record id, for a finding to name (P5 F1).
      const recordId = recordIdOf("openings.egress_table", "test-only-exit-table");
      expect(exitRow(m.elements, 20)).toEqual({ s: "ok", name: "Test-only exit table", minWidthMm: 777, swingWithEgress: false, deductionMm: 0, recordId });
      expect(exitRow(m.elements, 35)).toEqual({ s: "ok", name: "Test-only exit table", minWidthMm: 888, swingWithEgress: true, deductionMm: 0, recordId });
      expect(exitRow(m.elements, 500)).toEqual({ s: "ok", name: "Test-only exit table", minWidthMm: 1666, swingWithEgress: true, deductionMm: 0, recordId });
      expect(exitRow(m.elements, 0.5).s).toBe("no_row");
    });
  });
});

describe("doors without an occupant load", () => {
  it("are never exit-checked", () => {
    expect(rules(exitDoor({ egress: "OUTWARD", widthMm: 600 }))).toEqual([]);
  });
});

describe("exit_swing_direction", () => {
  it("a door that swings with egress passes", () => {
    expect(rules(exitDoor({ load: 60 }))).toEqual([]);
  });

  it("a door that swings against egress fails once the load needs it", () => {
    const out = exitFindings(exitDoor({ load: 60, egress: "OUTWARD" }));
    expect(out.map((f) => [f.rule, f.severity, f.elementIds])).toEqual([[R.exitSwingDirection, "error", ["D-1", recordIdOf("openings.egress_table", "test-only-exit-table")].sort()]]);
    expect(out[0]!.message).toBe("D-1: swings INWARD, against its egress direction (OUTWARD); 60 occupants need it to swing with egress (Test-only exit table).");
  });

  it("below the swing threshold, either way is fine", () => {
    expect(rules(exitDoor({ load: 20, egress: "OUTWARD" }))).toEqual([]);
  });

  it("reads the door's resolved swing side: side -1 swings OUTWARD", () => {
    expect(rules(exitDoor({ load: 60, egress: "OUTWARD", side: -1 }))).toEqual([]);
    expect(rules(exitDoor({ load: 60, egress: "INWARD", side: -1 }))).toEqual([R.exitSwingDirection]);
  });

  it.each(["DOUBLE_SWING_LEFT", "DOUBLE_DOOR_DOUBLE_SWING"])("a double-acting door (%s) swings both ways and passes", (op) => {
    expect(rules(exitDoor({ load: 60, egress: "OUTWARD", op, widthMm: op.startsWith("DOUBLE_DOOR") ? 1800 : 900 }))).toEqual([]);
  });

  it("a pair that swings one way is checked like a single", () => {
    expect(rules(exitDoor({ load: 60, egress: "OUTWARD", op: "DOUBLE_DOOR_SINGLE_SWING", widthMm: 1800 }))).toEqual([R.exitSwingDirection]);
  });
});

describe("exit_clear_width", () => {
  it("a door narrower than the row needs fails, in the model's units", () => {
    const out = exitFindings(exitDoor({ load: 60, widthMm: 800 }));
    expect(out.map((f) => [f.rule, f.severity])).toEqual([[R.exitClearWidth, "error"]]);
    expect(out[0]!.message).toMatch(/^D-1: \S.* wide, \S.* short of the \S.* that 60 occupants need \(Test-only exit table\)\.$/);
    expect(out[0]!.message).not.toMatch(/\d mm\b/);
  });

  it("a door exactly at the minimum passes", () => {
    expect(rules(exitDoor({ load: 60, widthMm: 888 }))).toEqual([]);
  });

  it("a big load needs a wide door", () => {
    expect(rules(exitDoor({ load: 150, widthMm: 900 }))).toEqual([R.exitClearWidth]);
    expect(rules(exitDoor({ load: 150, widthMm: 1800, op: "DOUBLE_DOOR_SINGLE_SWING" }))).toEqual([]);
  });

  it("is checked even when the swing can't be", () => {
    expect(rules(exitDoor({ load: 60, widthMm: 800, egress: null }))).toEqual([R.exitClearWidth, R.exitNotChecked].sort());
  });
});

describe("exit_not_checked", () => {
  const why = (o: Opts) => {
    const m = exitDoor(o);
    expect(rules(m)).toEqual([R.exitNotChecked]);
    const f = exitFindings(m)[0]!;
    expect(f.severity).toBe("info");
    return f.message;
  };

  it("no egress direction when the load needs a swing check", () => {
    expect(why({ load: 60, egress: null })).toBe("D-1: exit door not checked; no egress direction is set (Egress direction (Openings)).");
  });

  it("a double-acting door needs no egress direction", () => {
    expect(rules(exitDoor({ load: 60, egress: null, op: "DOUBLE_SWING_LEFT" }))).toEqual([]);
  });

  it("a door that doesn't swing", () => {
    expect(why({ load: 60, op: "SLIDING_TO_LEFT", egress: null })).toBe("D-1: exit door not checked; operation SLIDING_TO_LEFT isn't a swinging door, so its swing can't be checked.");
  });

  it("a pair whose leaves swing opposite ways (found while fixing the review's pair finding)", () => {
    expect(why({ load: 60, op: "DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_LEFT", widthMm: 1800 })).toBe(
      "D-1: exit door not checked; operation DOUBLE_DOOR_SINGLE_SWING_OPPOSITE_LEFT swings its two leaves opposite ways, so check by hand which leaf serves egress.",
    );
  });

  it("no exit table saved", () => {
    expect(why({ load: 60, tables: [] })).toBe("D-1: exit door not checked; no exit table is saved in this model.");
  });

  it("two project exit tables", () => {
    expect(why({ load: 60, tables: [saveExitTable(), saveExitTable({ ...TEST_EXIT_TABLE, id: "test-only-second", name: "Second" })] })).toBe(
      "D-1: exit door not checked; 2 project exit tables apply (test-only-exit-table, test-only-second); keep one.",
    );
  });

  it("a load below the first row", () => {
    expect(why({ load: 0.5 })).toBe("D-1: exit door not checked; exit table Test-only exit table has no row for 0.5 occupants.");
  });

  it("a load that isn't a positive number", () => {
    const m = exitDoor({ load: 60 });
    const d = m.elements["D-1"] as BimElement & { values?: Record<string, unknown> };
    const odd = withElement(m, { ...d, values: { ...(d.values ?? {}), [OCCUPANT_LOAD_KEY]: "lots" } } as BimElement);
    expect(rules(odd)).toEqual([R.exitNotChecked]);
    expect(messages(odd)[0]).toBe('D-1: exit door not checked; occupant load "lots" isn\'t a positive number.');
  });

  it("a table whose rows for one count disagree", () => {
    const bad = { ...TEST_EXIT_TABLE, rows: [[1, 777, 0], [35, 888, 1], [35, 999, 1]] };
    expect(why({ load: 60, tables: [saveExitTable(bad)] })).toMatch(/^D-1: exit door not checked; exit table Test-only exit table: .+\.$/);
  });

  // Batch 14 (Dot's batch 13 check, F8): a missing required column is refused at save; stored past that, the check stops.
  it("a table missing a column", () => {
    const bad = { ...TEST_EXIT_TABLE, columns: TEST_EXIT_TABLE.columns.slice(0, 2), rows: [[1, 777], [35, 888]] };
    expect(() => exitDoor({ load: 60, tables: [saveExitTable(bad)] })).toThrow(/no swing_with_egress column/);
    const m = exitDoor({ load: 60 });
    const rec = Object.values(m.elements).find((e) => e.kind === "service_catalog" && e.entry.type === "openings.egress_table")!;
    const stored = withElement(m, { ...rec, entry: { ...(rec as { entry: object }).entry, ...bad } } as BimElement);
    expect(messages(stored)).toStrictEqual(["D-1: exit door not checked; exit table Test-only exit table: it can't be read (no swing_with_egress column)."]);
  });
});

describe("which exit table applies (review fixes)", () => {
  it("a long exit table name leaves the reason visible (review fix, as for rating tables)", () => {
    const long = { ...TEST_EXIT_TABLE, name: "Synthetic exit table ".repeat(8).trim() };
    const msg = messages(exitDoor({ load: 0.5, tables: [saveExitTable(long)] }))[0]!;
    expect(msg.length).toBeLessThanOrEqual(160);
    expect(msg).toMatch(/has no row for 0\.5 occupants\.$/);
  });

  it("a project exit table that doesn't read stops the check; it never gives way to a looser firm table", () => {
    const firm = { ...TEST_EXIT_TABLE, id: "firm-exit", scope: "firm", rows: [[1, 1, 0]] };
    const m = exitDoor({ load: 60, widthMm: 800, tables: [saveExitTable(), saveExitTable(firm)] });
    expect(rules(m)).toEqual([R.exitClearWidth]);
    const project = Object.values(m.elements).find((el) => el.kind === "service_catalog" && el.entry.type === TEST_EXIT_TABLE.type && el.entry.id === TEST_EXIT_TABLE.id);
    if (project?.kind !== "service_catalog") throw new Error("no project exit table");
    const stored = withElement(m, { ...project, entry: { ...project.entry, rows: [[1, 777]] } } as BimElement);
    expect(rules(stored)).toEqual([R.exitNotChecked]);
    expect(messages(stored)[0]).toMatch(/Test-only exit table: it can't be read \(row 1 has 2 cells/);
  });
});

describe("reads: editing the exit table re-checks doors per edit", () => {
  it("tightening the table raises the width finding", () => {
    const before = exitDoor({ load: 60 });
    const engine = new LintEngine();
    withPackSet(set, () =>
      withUpgradePolicy(() => true, () => {
        engine.build(before);
        const res = executeCommand(before, commandSchema.parse({ type: "save_catalog_entry", entry: { ...TEST_EXIT_TABLE, rows: [[1, 777, 0], [35, 950, 1]] }, replaces: TEST_EXIT_TABLE.id }));
        if (!res.ok) throw new Error(res.error.message);
        const after = { ...res.model, revision: (before.revision + 1) as Revision };
        const block = completeLintEdit(engine, { before, after, changedIds: [...res.changedIds, ...res.removedIds].map(String), options: { config: DEFAULT_LINT_CONFIG } });
        expect(block.status).toBe("ok");
        expect(block.new.map((f) => f.rule)).toContain(R.exitClearWidth);
      }),
    );
  });
});
