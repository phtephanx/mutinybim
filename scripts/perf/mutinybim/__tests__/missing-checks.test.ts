/**
 * @jest-environment node
 *
 * A check that goes missing fails the perf gate, and one left out on purpose says why. For invariants, sizes
 * and same-run ratios the rules are in lib.ts. For the perf suites they are in tools/perf/run-perf-suites.cjs,
 * run here from start to finish against a stand-in for Jest.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { REPO_ROOT, invariantVerdict, loadBudgets, roundFailure, suiteOf, type InvariantRun } from "../lib";

const budgets = loadBudgets();
const whole: InvariantRun = { tier: "250k", picked: null, unavailable: { previewScale: "needs a 1M baseline" } };
const verdict = (id: string, run: InvariantRun = whole, seen?: Parameters<typeof invariantVerdict>[3]) => {
  const inv = budgets.invariants[id];
  if (!inv) throw new Error(`no invariant ${id}`);
  return invariantVerdict(id, inv, run, seen);
};
const once = (value: number) => ({ value, measured: 1, required: 1 });

describe("an invariant with no value", () => {
  it("fails, and says what is missing and where to fix it", () => {
    const { status, failure } = verdict("electrical.recomputedAfterEdit");
    expect(status).toBe("MISSING");
    expect(failure).toContain("invariant electrical.recomputedAfterEdit failed: nothing reported it");
    expect(failure).toContain('Suite "electrical" (scripts/perf/mutinybim)');
    expect(failure).toContain("docs/perf/mutinybim-budgets.json");
  });

  it("may stay blank in a whole run only for a written reason: every other one is owed", () => {
    const blank = Object.keys(budgets.invariants).map((id) => ({ id, ...verdict(id) })).filter((v) => !v.failure);
    expect(blank.filter((v) => v.status !== "NOT-RUN" || !v.note)).toEqual([]);
    expect(blank.filter((v) => !budgets.invariants[v.id]?.notMeasuredHere).map((v) => [v.id, v.note])).toEqual([
      ["subscribedFraction", "applies from 1M up"],
      ["previewScale", "needs a 1M baseline"],
    ]);
  });

  it("is owed at the tier it applies from, and once there is a baseline to compare with", () => {
    expect(verdict("subscribedFraction", { ...whole, tier: "1M" }).status).toBe("MISSING");
    expect(verdict("previewScale", { ...whole, unavailable: {} }).status).toBe("MISSING");
  });

  it("is not owed by a run of other suites, or by a suite this machine can't run", () => {
    const parts = { ...whole, picked: new Set(["parts"]) };
    expect(verdict("electrical.recomputedAfterEdit", parts)).toEqual({ status: "NOT-RUN", note: 'suite "electrical" not selected' });
    expect(verdict("booleanMismatches", parts).status).toBe("MISSING");
    expect(verdict("calcMismatches", { ...whole, unavailable: { calc: "no fixture" } })).toEqual({ status: "NOT-RUN", note: "no fixture" });
  });
});

describe("an invariant with a value", () => {
  it("is judged as before, but only when every round reported it", () => {
    expect(verdict("electrical.recomputedAfterEdit", whole, once(4))).toEqual({ status: "PASS" });
    expect(verdict("electrical.recomputedAfterEdit", whole, once(5))).toEqual({ status: "FAIL", failure: "invariant electrical.recomputedAfterEdit = 5 > 4" });
    expect(verdict("lint.blocksOver2KB", whole, { value: 0, measured: 2, required: 3 }).failure).toContain("2 of 3 rounds");
  });

  it("must drop its reason for having none, which would hide the check going missing later", () => {
    expect(verdict("findings.ledgerMismatches", whole, once(0)).status).toBe("FAIL");
    expect(verdict("findings.ledgerMismatches", whole, once(0)).failure).toContain("delete its notMeasuredHere");
  });
});

it("requires a numeric invariant limit and a real reason for an exemption", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "perf-limits-"));
  const file = path.join(dir, "budgets.json");
  try {
    for (const probe of [{}, { max: "0" }, { max: 0, notMeasuredHere: " " }]) {
      writeFileSync(file, JSON.stringify({ ...budgets, invariants: { probe } }));
      expect(() => loadBudgets(file)).toThrow("invariant probe");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("a size or ratio that goes missing fails, and the message names its suite", () => {
  const failure = roundFailure("lint.memory.index", { unit: "MB", status: "active" }, 0, 3);
  expect(failure).toContain("lint.memory.index failed: this run measured 0 of 3 required rounds");
  expect(failure).toContain('suite "lint"');
});

it("names the suite that reports each kind of check", () => {
  expect(["editAffected.move_group", "editAffected.add_sheet_markup", "x11.previewFullSyncs.50", "partSolveMismatches", "calcMismatches", "diagram.nondeterministic"].map(suiteOf)).toEqual(["synthetic", "sheets", "batch", "parts", "calc", "electrical"]);
  expect(["3d.reference.convert.x", "3d.edit.redraw", "schedule.grid.x", "schedule.evaluate", "linked.reference.x", "linked.background.open"].map(suiteOf)).toEqual(["reference", "browser", "schedules", "synthetic", "batch", "linked"]);
});

describe("npm run perf:suites", () => {
  const K9 = "packages/bim-pack/__tests__/k9-perf.test.ts";
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), "perf-suites-test-"));
    const jest = path.join(root, "node_modules/jest");
    mkdirSync(path.join(jest, "bin"), { recursive: true });
    mkdirSync(path.join(root, path.dirname(K9)), { recursive: true });
    writeFileSync(path.join(root, K9), "");
    writeFileSync(path.join(jest, "package.json"), JSON.stringify({ name: "jest", version: "0.0.0" }));
    // Writes the report it is told to, if any, and exits as told.
    writeFileSync(
      path.join(jest, "bin/jest.js"),
      `const out = process.argv.find((a) => a.startsWith("--outputFile=")).slice(13);
       if (process.env.FAKE_REPORT) require("node:fs").writeFileSync(out, process.env.FAKE_REPORT);
       process.exit(Number(process.env.FAKE_EXIT));`,
    );
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const report = (passed: number, skipped: number, todo = 0, overrides = {}): string =>
    JSON.stringify({ numPassedTests: passed, numPendingTests: skipped, numTodoTests: todo, numFailedTests: 0, numTotalTests: passed + skipped + todo, testResults: [], ...overrides });
  const run = (fake: string, exit = 0, args: string[] = [], only = "k9") => {
    const r = spawnSync(process.execPath, [path.join(REPO_ROOT, "tools/perf/run-perf-suites.cjs"), `--only=${only}`, ...args], { cwd: root, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "", FAKE_REPORT: fake, FAKE_EXIT: String(exit) } });
    return { status: r.status, text: r.stdout + r.stderr };
  };

  it("rejects an empty selection instead of passing zero suites", () => {
    expect(run("", 0, [], "").status).toBe(2);
  });

  it("passes a suite that ran every test", () => {
    expect(run(report(2, 0))).toMatchObject({ status: 0, text: expect.stringContaining("all 1 passed") });
  });

  it.each([
    ["skipped every test", report(0, 2), "2 of 2 tests skipped, 0 passed"],
    ["skipped one test", report(1, 1), "1 of 2 tests skipped, 1 passed"],
    ["left a test to do", report(1, 0, 1), "1 of 2 tests skipped, 1 passed"],
    ["had no tests", report(0, 0), "0 of 0 tests skipped, 0 passed"],
    ["omitted counters", '{"numPassedTests":1}', "incomplete or inconsistent"],
    ["lost a test", report(1, 0, 0, { numTotalTests: 2 }), "incomplete or inconsistent"],
    ["reported a failure", report(1, 0, 0, { numFailedTests: 1 }), "incomplete or inconsistent"],
    ["left no report", "", "Jest left no report"],
    ["left half a report", '{"numPassedTests": 2', "Jest left no report"],
  ])("fails a suite that exits 0 but %s", (_what, fake, why) => {
    const { status, text } = run(fake);
    expect(status).toBe(1);
    expect(text).toContain(`k9 failed: ${why}`);
  });

  it("says which switch and file to check when tests were skipped", () => {
    const { text } = run(report(0, 2));
    expect(text).toContain(`${K9} skips none and still reads K9_PERF and K9_PERF_SCALE`);
    expect(text).toContain("tools/perf/run-perf-suites.cjs");
  });

  it("does not take an earlier run's report for this one's", () => {
    const json = path.join(root, "out/perf-suites.json");
    expect(run(report(2, 0), 0, [`--json=${json}`]).status).toBe(0);
    expect(JSON.parse(readFileSync(json, "utf8"))).toMatchObject({ numPassedTests: 2 });
    expect(run("", 0, [`--json=${json}`])).toMatchObject({ status: 1, text: expect.stringContaining("Jest left no report") });
  });

  it("still fails a suite whose tests failed", () => {
    expect(run(report(1, 0), 1)).toMatchObject({ status: 1, text: expect.stringContaining("k9 failed: exit 1") });
  });
});
