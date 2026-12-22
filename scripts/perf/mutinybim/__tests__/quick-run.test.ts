/**
 * @jest-environment node
 *
 * Pull requests with relative budgets take a quick run of the perf gate: each suite once, two at a time.
 * That gives up steady timings, so a run whose timings block (absolute budgets) refuses it, and the suites
 * that measure sizes, which always block, keep every round. No run may measure nothing.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT, loadBudgets, roundFailure, runShape } from "../lib";

const budgets = loadBudgets();
const pullRequest = { ci: true, relative: true, quick: true };

describe("a quick run of the perf gate", () => {
  it("takes each suite once, two at a time, and every round of the suites that measure sizes", () => {
    const quick = runShape(budgets, pullRequest, null);
    expect(quick.atOnce).toBe(2);
    expect(["sheets", "electrical", "batch"].map(quick.roundsOf)).toEqual([1, 1, 1]);
    expect(["synthetic", "lint"].map(quick.roundsOf)).toEqual([3, 3]);
  });

  it("rejects omitted or partial blocking measurements even when no size suite supplied the round count", () => {
    const { requiredRounds } = runShape(budgets, pullRequest, "4");
    const size = { unit: "MB", status: "active" } as const;
    expect(roundFailure("heap", size, 0, requiredRounds)).toContain("0 of 4");
    expect(roundFailure("heap", size, 3, requiredRounds)).toContain("3 of 4");
    expect(roundFailure("heap", size, 4, requiredRounds)).toBeNull();
    expect(roundFailure("unselected", size, undefined, requiredRounds)).toBeNull();
    expect(roundFailure("planned", { ...size, status: "pending" }, 0, requiredRounds)).toBeNull();
    expect(roundFailure("time", { ...size, unit: "ms" }, 1, requiredRounds)).toBeNull();
  });

  it("is refused on absolute budgets, which take the full run: three rounds, one at a time", () => {
    expect(() => runShape(budgets, { ...pullRequest, relative: false }, null)).toThrow("needs MUTINYBIM_PERF_BUDGETS=relative");
    const full = runShape(budgets, { ci: true, relative: false, quick: false }, null);
    expect([full.atOnce, full.roundsOf("sheets"), full.roundsOf("synthetic")]).toEqual([1, 3, 3]);
  });

  it.each(["0", "-1", "1.5", "", "one"])("refuses %p rounds, which could measure nothing and pass", (n) => {
    expect(() => runShape(budgets, pullRequest, n)).toThrow("whole number");
  });

  it.each([true, false])("refuses fewer rounds than the gate judges by (quick: %p)", (quick) => {
    expect(() => runShape(budgets, { ci: true, relative: quick, quick }, "2")).toThrow("too few");
    expect(runShape(budgets, { ci: true, relative: quick, quick }, "4").roundsOf("synthetic")).toBe(4);
    expect(runShape(budgets, { ci: false, relative: true, quick: false }, "1").roundsOf("synthetic")).toBe(1);
  });

  it("is asked for only on pull requests and merge groups with relative budgets, by the one job named Perf gate", () => {
    const workflow = readFileSync(path.join(REPO_ROOT, ".github/workflows/perf-gate.yml"), "utf8");
    expect(workflow.match(/--quick|--runs/g)).toEqual(["--quick"]);
    expect(workflow).toContain("QUICK: ${{ env.MUTINYBIM_PERF_BUDGETS == 'relative' && (github.event_name == 'pull_request' || github.event_name == 'merge_group') && '--quick' || '' }}");
    expect(workflow.slice(workflow.indexOf("\njobs:")).match(/^ {4}name: .*$/gm)).toEqual(["    name: Perf gate"]);
  });
});
