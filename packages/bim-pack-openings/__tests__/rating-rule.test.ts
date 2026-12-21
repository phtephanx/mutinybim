/** @jest-environment node */
import { runPackLint, withPackSet } from "@permitzip/bim-pack";
import { commandSchema, executeCommand, withUpgradePolicy, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { DEFAULT_LINT_CONFIG, LintEngine, lintEdit } from "@permitzip/bim-lint";
import { RATING_TABLE_SCHEMA, RULE_IDS, minDoorRating } from "../src";
import { TEST_RATING_TABLE, saveTable } from "./fixtures/rating-table";
import { apply, door, emptyModel, level, openingsSet, recordIdOf, refusal, saveSet, setValues, wall, withElement } from "./helpers/model";

const set = openingsSet();
const RT = recordIdOf("openings.rating_table", "test-only-rating-table");
const R = RULE_IDS;

/** One door D-1 in wall W-1, with a closer-and-latch set so only rating rules can speak. */
function oneDoor(wallValues: Record<string, unknown>, rating: string | null, extra: readonly unknown[] = [saveTable()]): ModelState {
  return apply(set, emptyModel("openings-rating-rule"), [
    level,
    wall("W-1", 0, Object.keys(wallValues).length ? { values: wallValues } : {}),
    door("D-1", "W-1", { ...(rating === null ? {} : { "arch.fire_rating": rating }), "architecture.door_operation": "SINGLE_SWING_LEFT", "architecture.door_handing": "LH" }),
    saveSet("HW-1"),
    setValues(["D-1"], { "openings.hardware_set": "HW-1" }),
    ...extra,
  ]);
}

const findings = (m: ModelState) => runPackLint(m, set).filter((f) => f.rule.startsWith("openings."));
const rulesOn = (m: ModelState, id = "D-1") => findings(m).filter((f) => f.elementIds.includes(id)).map((f) => f.rule).sort();

describe("the test-only rating table", () => {
  it("says it is test values only and parses", () => {
    expect(TEST_RATING_TABLE.citation.source.startsWith("Test values only")).toBe(true);
    expect(RATING_TABLE_SCHEMA.safeParse(TEST_RATING_TABLE).success).toBe(true);
  });
  it("refuses a table whose row length doesn't match its columns", () => {
    expect(RATING_TABLE_SCHEMA.safeParse({ ...TEST_RATING_TABLE, rows: [[1]] }).success).toBe(false);
  });
});

describe("door_rating_mismatch", () => {
  it.each([
    [1, "45 min", []],
    [1, "20 min", [R.doorRatingMismatch]],
    [2, "90 min", []],
    [2, "45 min", [R.doorRatingMismatch]],
    [1, null, [R.doorRatingMismatch]],
    [2, "1-1/2 hr", []],
  ])("%s h wall, door %j", (h, rating, want) => {
    expect(rulesOn(oneDoor({ "arch.fire_resistance": h }, rating))).toEqual(want);
  });

  it("names the door, the wall, both ratings and the table, within 160 characters", () => {
    const [f] = findings(oneDoor({ "arch.fire_resistance": 2 }, "45 min"));
    expect(f?.severity).toBe("error");
    // Batch 13: the door, its wall and the table's record (P5 F1).
    expect(f?.elementIds).toEqual(["D-1", "W-1", RT].sort());
    expect(f?.message).toBe("D-1: rated 45-minute, below the 1.25-hour that wall W-1 (2-hour) needs (Test-only rating table).");
    expect(f!.message.length).toBeLessThanOrEqual(160);
  });

  it("an unrated door says what it needs", () => {
    const [f] = findings(oneDoor({ "arch.fire_resistance": 1 }, null));
    expect(f?.message).toBe("D-1: no fire rating written, but wall W-1 (1-hour) needs a door rated at least 36-minute (Test-only rating table).");
  });

  it("a door in an unrated wall is never checked against the table", () => {
    expect(rulesOn(oneDoor({}, "20 min"))).toEqual([]);
    expect(rulesOn(oneDoor({}, null))).toEqual([]);
  });
});

describe("door_rating_unreadable", () => {
  it("text that doesn't read as a time warns, and the mismatch stays quiet", () => {
    const m = oneDoor({ "arch.fire_resistance": 1 }, "45-minute");
    expect(rulesOn(m)).toEqual([R.doorRatingUnreadable]);
    expect(findings(m)[0]?.message).toBe('D-1: fire rating "45-minute" (arch.fire_rating) doesn\'t read as a time; write it like 45 min or 1-1/2 hr.');
    expect(findings(m)[0]?.severity).toBe("warning");
  });
  it("a bare 90 reads as 90 hours and asks about minutes", () => {
    const m = oneDoor({}, "90");
    expect(rulesOn(m)).toEqual([R.doorRatingUnreadable]);
    expect(findings(m)[0]?.message).toBe('D-1: fire rating "90" (arch.fire_rating) reads as 90 hours; did you mean minutes, like 90 min?');
  });
  it("long raw text is cut in the message", () => {
    const m = oneDoor({}, "x".repeat(120));
    expect(findings(m)[0]!.message.length).toBeLessThanOrEqual(160);
  });
});

describe("rating_not_checked", () => {
  const msgOf = (m: ModelState) => findings(m).filter((f) => f.rule === R.ratingNotChecked).map((f) => f.message);

  it("a 3 h wall has no row in the table", () => {
    const m = oneDoor({ "arch.fire_resistance": 3 }, "90 min");
    expect(rulesOn(m)).toEqual([R.ratingNotChecked]);
    expect(msgOf(m)[0]).toMatch(/^D-1: fire rating not checked; rating table Test-only rating table has no row for a 3-hour wall\.$/);
    expect(findings(m)[0]?.severity).toBe("info");
  });

  it("no table saved", () => {
    const m = oneDoor({ "arch.fire_resistance": 1 }, "45 min", []);
    expect(rulesOn(m)).toEqual([R.ratingNotChecked]);
    expect(msgOf(m)[0]).toBe("D-1: fire rating not checked; no rating table is saved in this model for the 1-hour wall W-1.");
  });

  it("two project tables: keep one", () => {
    const m = oneDoor({ "arch.fire_resistance": 1 }, "45 min", [saveTable(), saveTable({ ...TEST_RATING_TABLE, id: "test-only-second", name: "Second" })]);
    expect(rulesOn(m)).toEqual([R.ratingNotChecked]);
    expect(msgOf(m)[0]).toMatch(/2 project rating tables apply \(test-only-rating-table, test-only-second\); keep one\.$/);
  });

  it("a project table wins over a firm table, and a firm table alone works", () => {
    const firmStrict = { ...TEST_RATING_TABLE, id: "firm-strict", name: "Firm strict", scope: "firm", rows: [[1, 1.5]] };
    expect(rulesOn(oneDoor({ "arch.fire_resistance": 1 }, "45 min", [saveTable(), saveTable(firmStrict)]))).toEqual([]);
    expect(rulesOn(oneDoor({ "arch.fire_resistance": 1 }, "45 min", [saveTable(firmStrict)]))).toEqual([R.doorRatingMismatch]);
  });

  it("rows that match the wall but disagree", () => {
    const m = oneDoor({ "arch.fire_resistance": 1 }, "45 min", [saveTable({ ...TEST_RATING_TABLE, rows: [[1, 0.6], [1, 0.9]] })]);
    expect(rulesOn(m)).toEqual([R.ratingNotChecked]);
    expect(msgOf(m)[0]).toMatch(/rating table Test-only rating table: .+\.$/);
  });

  it("reports conflicting matching rows in either order", () => {
    const modelWithRows = (rows: number[][]) =>
      oneDoor({ "arch.fire_resistance": 1 }, "45 min", [saveTable({ ...TEST_RATING_TABLE, rows })]);
    const lower = [1, 0.6];
    const higher = [1, 0.9];

    expect(rulesOn(modelWithRows([lower]))).toEqual([]);
    expect(rulesOn(modelWithRows([higher]))).toEqual([R.doorRatingMismatch]);
    for (const rows of [[lower, higher], [higher, lower]]) {
      const m = modelWithRows(rows);
      expect(rulesOn(m)).toEqual([R.ratingNotChecked]);
      expect(msgOf(m)[0]).toMatch(/disagree/i);
    }
  });

  it("a table missing its minimum column, or with a minimum that isn't a number", () => {
    // Batch 14 (Dot's batch 13 check, F8): a missing minimum column is refused at save; stored past that, the check stops.
    const noCol = { ...TEST_RATING_TABLE, columns: [{ key: "wall_rating_hr", label: "Wall" }, { key: "other", label: "Other" }] };
    expect(refusal(set, oneDoor({ "arch.fire_resistance": 1 }, "45 min", []), saveTable(noCol))).toMatch(/no min_door_rating_hr column/);
    const saved = oneDoor({ "arch.fire_resistance": 1 }, "45 min");
    const table = Object.values(saved.elements).find((e) => e.kind === "service_catalog" && (e as { entry: { type: string } }).entry.type === "openings.rating_table") as BimElement & { entry: Record<string, unknown> };
    expect(rulesOn(withElement(saved, { ...table, entry: { ...table.entry, columns: noCol.columns } } as BimElement))).toEqual([R.ratingNotChecked]);
    // Batch 13 (P5 F8): a text minimum is refused when the table is saved; stored past that, the check stops.
    const text = { ...TEST_RATING_TABLE, rows: [[1, "most"]] };
    expect(refusal(set, oneDoor({ "arch.fire_resistance": 1 }, "45 min", []), saveTable(text))).toMatch(/minimum door rating must be a number of 0 or more/);
    const m = oneDoor({ "arch.fire_resistance": 1 }, "45 min");
    const rec = Object.values(m.elements).find((e) => e.kind === "service_catalog" && (e as { entry: { type: string } }).entry.type === "openings.rating_table") as BimElement & { entry: Record<string, unknown> };
    expect(rulesOn(withElement(m, { ...rec, entry: { ...rec.entry, rows: [[1, "most"]] } } as BimElement))).toEqual([R.ratingNotChecked]);
  });

  it("a stored table that no longer parses is skipped, never trusted", () => {
    const m = oneDoor({ "arch.fire_resistance": 1 }, "20 min");
    const rec = Object.values(m.elements).find((e) => e.kind === "service_catalog" && (e as { entry: { type: string } }).entry.type === "openings.rating_table") as BimElement & { entry: Record<string, unknown> };
    const broken = withElement(m, { ...rec, entry: { ...rec.entry, rows: [[1]] } } as BimElement);
    expect(rulesOn(broken)).toEqual([R.ratingNotChecked]);
  });

  it("the host wall's rating doesn't read", () => {
    const m = oneDoor({ "arch.fire_rating": "two hours" }, "45 min");
    expect(rulesOn(m)).toEqual([R.ratingNotChecked]);
    const f = findings(m)[0]!;
    expect(f.elementIds).toEqual(["D-1", "W-1"]);
    expect(f.message).toBe('D-1: fire rating not checked; wall W-1 rating "two hours" (arch.fire_rating) doesn\'t read as a time.');
  });

  it("the host wall's rating is implausible", () => {
    const m = oneDoor({ "arch.fire_resistance": 45 }, "45 min");
    expect(rulesOn(m)).toEqual([R.ratingNotChecked]);
    expect(findings(m)[0]!.message).toMatch(/rating "45" reads as 45 hours\.$/);
  });

  it("the host is missing", () => {
    const m = oneDoor({ "arch.fire_resistance": 1 }, "45 min");
    const d = m.elements["D-1"] as BimElement;
    const gone = withElement(m, { ...d, hostId: "W-GONE" } as BimElement);
    const engine = new LintEngine();
    const out = withPackSet(set, () => {
      engine.build(gone);
      return engine.check({ config: DEFAULT_LINT_CONFIG });
    }).filter((f) => f.rule.startsWith("openings."));
    expect(out.map((f) => f.message)).toContain("D-1: fire rating not checked; its host W-GONE is missing.");
  });
});

describe("minDoorRating", () => {
  it("reads the table saved in the model", () => {
    const m = oneDoor({ "arch.fire_resistance": 1 }, "45 min");
    expect(withPackSet(set, () => minDoorRating(m.elements, 1))).toEqual({ s: "ok", name: "Test-only rating table", minHours: 0.6, recordId: RT });
    expect(withPackSet(set, () => minDoorRating(m.elements, 2))).toEqual({ s: "ok", name: "Test-only rating table", minHours: 1.25, recordId: RT });
    expect(withPackSet(set, () => minDoorRating(m.elements, 3)).s).toBe("no_row");
  });
});

describe("reads: a wall edit re-checks its door per edit", () => {
  it("rating the wall raises the door's mismatch, unrating it resolves it", () => {
    const before = oneDoor({}, "20 min");
    const engine = new LintEngine();
    withPackSet(set, () =>
      withUpgradePolicy(() => true, () => {
        engine.build(before);
        const step = (m: ModelState, raw: unknown) => {
          const res = executeCommand(m, commandSchema.parse(raw));
          if (!res.ok) throw new Error(res.error.message);
          const after = { ...res.model, revision: (m.revision + 1) as Revision };
          const block = lintEdit(engine, {
            before: m,
            after,
            changedIds: [...res.changedIds, ...res.removedIds].map(String),
            options: { config: DEFAULT_LINT_CONFIG },
            // Exercise both sides of the rating change. The lint block tests cover deadline deferral.
            budgetMs: Number.POSITIVE_INFINITY,
          });
          expect(block.status).toBe("ok");
          return { after, block };
        };
        const a = step(before, setValues(["W-1"], { "arch.fire_resistance": 1 }));
        expect(a.block.new.map((f) => f.rule)).toContain(R.doorRatingMismatch);
        const b = step(a.after, setValues(["W-1"], { "arch.fire_resistance": null }));
        expect(b.block.resolved.some((id) => id.startsWith(R.doorRatingMismatch))).toBe(true);
      }),
    );
  });
});
