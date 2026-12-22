/**
 * MutinyBIM standing performance gate. Runs each suite in its own process
 * (one tier per process, cold state per run), combines runs median-of-N,
 * checks absolute budgets, regression bands against a same-hardware baseline,
 * and the structural invariants that prove selective loading and incremental
 * updates. Writes results.json and report.md.
 *
 *   npm run perf:bim                      # 250k, every suite available on this machine
 *   npm run perf:bim:checkpoint           # 1M, every suite (run alone; ~5 GB peak)
 *   npm run perf:bim:ci                   # CI: 250k synthetic, part editor, calc, electrical, plumbing, sheets, schedules; enforced
 *   npm run perf:bim -- --self-test       # comparator self-test, no measurement
 *
 * MUTINYBIM_PERF_BUDGETS=relative (a shared runner whose speed varies): the
 * invariants, sizes (MB, KB) and same-run ratios still block; timings are
 * measured and reported against their budgets without blocking.
 *
 * Budgets: docs/perf/mutinybim-budgets.json.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FULL_BIM_TIERS } from "@permitzip/bim-first-party/seed";
import {
  BASELINE_DIR,
  RESULT_PREFIX,
  REPO_ROOT,
  SIZE_SUITES,
  absoluteVerdict,
  combineRuns,
  gitInfo,
  hardware,
  invariantVerdict,
  loadBudgets,
  metricsWithoutTolerance,
  regressionVerdict,
  round,
  roundFailure,
  runShape,
  suiteOf,
  summarize,
  timingUnit,
  toleranceFor,
  type Budgets,
  type Counts,
  type MetricResult,
  type Summary,
  type SuiteOutput,
  type Verdict,
} from "./lib";

const args = process.argv.slice(2);
const flag = (name: string): boolean => args.includes(`--${name}`);
const arg = (name: string, fallback: string): string => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=") ?? fallback;

const ALL_SUITES = ["synthetic", "reference", "browser", "remote", "parameters", "sheets", "parts", "calc", "electrical", "plumbing", "lint", "schedules", "grid", "batch", "linked"] as const;
/** What CI measures: the synthetic tier, the part editor, the calc plugins, electrical load totals and circuiting, plumbing load point totals, sheets (view regen, tag styles, linked plan cuts from a synthetic IFC), schedules (row engine, formula column, unit formatting, class recognition), the schedule grid scroll, and the batch hot paths (linked reference index and snap, door and window bodies, discipline lookup); no recorded fixtures, no browser, no network. */
const CI_SUITES = ["synthetic", "parts", "calc", "electrical", "plumbing", "sheets", "lint", "schedules", "grid", "batch"] as const;
type SuiteName = (typeof ALL_SUITES)[number];

// ------------------------------------------------------------------ self-test

function selfTest(): void {
  const tol = { rel: { p50: 0.25, p95: 0.5 }, absFloor: 5 };
  const budgets = loadBudgets();
  const { us: _us, ...defaultsWithoutUs } = budgets.regression.defaults;
  const withoutUsDefault: Budgets = {
    ...budgets,
    regression: { ...budgets.regression, defaults: defaultsWithoutUs },
    metrics: { probe: { label: "probe", unit: "us", scope: "in-process", cache: "warm", p50: 1, p95: 1, status: "active" } },
  };
  const cases: Array<[string, boolean]> = [
    ["every budget row has a regression tolerance", metricsWithoutTolerance(budgets).length === 0],
    ["a unit with no default is named", metricsWithoutTolerance(withoutUsDefault).join() === "probe (unit us)"],
    ["toleranceFor fails loudly on a unit with no default", (() => {
      try {
        toleranceFor(withoutUsDefault, "probe");
        return false;
      } catch (err) {
        return err instanceof Error && err.message.includes("probe (unit us)");
      }
    })()],
    ["noise inside abs floor is OK", regressionVerdict({ p50: 4, p95: 8, n: 5 }, { p50: 2, p95: 4, n: 5 }, tol) === "OK"],
    ["+20% on a big number is OK", regressionVerdict({ p50: 120, p95: 200, n: 5 }, { p50: 100, p95: 180, n: 5 }, tol) === "OK"],
    ["+30% p50 beyond floor regresses", regressionVerdict({ p50: 130, p95: 190, n: 5 }, { p50: 100, p95: 180, n: 5 }, tol) === "REGRESSED"],
    ["p95 doubling regresses", regressionVerdict({ p50: 100, p95: 400, n: 5 }, { p50: 100, p95: 180, n: 5 }, tol) === "REGRESSED"],
    ["no baseline is reported, not passed", regressionVerdict({ p50: 1, p95: 1, n: 5 }, null, tol) === "NO-BASELINE"],
    ["absolute budget fails a slow baseline", absoluteVerdict({ p50: 1100, p95: 1100, n: 5 }, { p50: 1000, p95: 2000 }) === "FAIL"],
    ["median-of-N ignores one outlier run", combineRuns([{ p50: 10, p95: 12, n: 21 }, { p50: 11, p95: 13, n: 21 }, { p50: 90, p95: 99, n: 21 }])?.p50 === 11],
    ["cold runs: p95 is nearest-rank of runs", combineRuns([10, 11, 12, 13, 50].map((v) => ({ p50: v, p95: v, n: 1 })))?.p95 === 50],
  ];
  const shape = (relative: boolean, quick: boolean, requested: string | null = null): string => {
    try {
      const s = runShape(budgets, { ci: true, relative, quick }, requested);
      return `${s.atOnce} at once, sheets ${s.roundsOf("sheets")}, synthetic ${s.roundsOf("synthetic")}`;
    } catch {
      return "refused";
    }
  };
  cases.push(
    ["the full run takes every round, one at a time", [true, false].every((relative) => shape(relative, false) === "1 at once, sheets 3, synthetic 3")],
    ["a quick run keeps every round of the suites that measure sizes", shape(true, true) === "2 at once, sheets 1, synthetic 3"],
    ["absolute budgets refuse a quick run", shape(false, true) === "refused"],
    ["no rounds, or not a number, is refused", ["0", "-1", "1.5", "", "x"].every((n) => shape(true, false, n) === "refused")],
    ["the gate refuses fewer rounds than it judges by", shape(true, true, "1") === "refused" && shape(false, false, "2") === "refused"],
    ["several samples from one child are one round", (() => {
      const sample = { metric: "m", values: [1] };
      const row = aggregate([{ samples: [sample, sample, sample] }, { samples: [sample] }]).get("m");
      return row?.rounds === 2 && row.perRun.length === 4;
    })()],
    ["a sample that isn't a number is no round", (() => {
      const lost: unknown = JSON.parse(JSON.stringify([Number.NaN, 1, 1]));
      const bad = { metric: "m", values: lost as number[] };
      const good = { metric: "m", values: [1] };
      return aggregate([{ samples: [bad, good] }, { samples: [good, bad] }, { samples: [good] }]).get("m")?.rounds === 1;
    })()],
  );
  const failed = cases.filter(([, ok]) => !ok);
  for (const [name, ok] of cases) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (failed.length > 0) process.exit(1);
  console.log(`[perf] self-test passed (${cases.length} cases)`);
}

// ------------------------------------------------------------------ children

/** Where the private reference model's fixture is cached (reference-fixture.json, absent from the open-source tree). */
function defaultReferenceFixtureDir(): string {
  const file = path.join(REPO_ROOT, "scripts/perf/mutinybim/reference-fixture.json");
  if (!existsSync(file)) return path.join(REPO_ROOT, ".fixtures-cache/reference");
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("dir" in parsed) || typeof parsed.dir !== "string") throw new Error(`${file} must be {"dir": "<repo-relative folder>"}`);
  return path.join(REPO_ROOT, parsed.dir);
}

/** The newest export's host parameters file under the fixture directory (exports are named by start time). */
function newestParametersFile(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const exports = readdirSync(dir).filter((d) => d.endsWith("-export")).sort().reverse();
  for (const e of exports) {
    const folder = path.join(dir, e, "unpacked", "parameters");
    if (!existsSync(folder)) continue;
    const file = readdirSync(folder).find((f) => f.endsWith(".parameters.json"));
    if (file) return path.join(folder, file);
  }
  return null;
}

/**
 * Children that measure host code (the agent pack-tool host, the equipment
 * list screen). A checkout without them (the open-source tree) reports their
 * rows as not run.
 */
const HOST_CHILDREN = [
  { script: "pack-tools-dispatch.ts", rows: /^bim\.pack_tools\./, what: "the agent pack-tool host" },
  { script: "equipment-list.ts", rows: /^schedules\.equipment\./, what: "the equipment list screen" },
] as const;
const childPresent = (script: string): boolean => existsSync(path.join(REPO_ROOT, "scripts/perf/mutinybim", script));

/** Wall time of each child process, as each finished: where the gate's own time goes (building models and checking, not only what it samples). */
const childSeconds: Array<{ readonly script: string; readonly seconds: number }> = [];

const running = new Set<ChildProcess>();

function runChild(script: string, childArgs: string[], heapMB: number, nodeArgs: readonly string[] = []): Promise<SuiteOutput> {
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--expose-gc", `--max-old-space-size=${heapMB}`, ...nodeArgs, "--import", "tsx", path.join(REPO_ROOT, "scripts/perf/mutinybim", script), ...childArgs], {
      cwd: REPO_ROOT,
      stdio: ["ignore", "pipe", "inherit"],
    });
    running.add(child);
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      running.delete(child);
      const line = out.split("\n").find((l) => l.startsWith(RESULT_PREFIX));
      if (code !== 0 || !line) {
        reject(new Error(`[perf] ${script} exited ${code}${line ? "" : " without a result line"}:\n${out.slice(-2000)}`));
        return;
      }
      const seconds = round((performance.now() - started) / 1000, 1);
      childSeconds.push({ script, seconds });
      console.log(`[perf]   ${script} ${seconds} s`);
      resolve({ ...(JSON.parse(line.slice(RESULT_PREFIX.length)) as SuiteOutput), script });
    });
  });
}

interface Child {
  readonly script: string;
  readonly args: string[];
  readonly heapMB: number;
  readonly nodeArgs?: readonly string[];
  /** Which round of how many, for the log. */
  readonly round: string;
}

/** Runs every child, up to `atOnce` at a time, and answers in the order given. The first failure fails the run. */
async function runPlan(plan: readonly Child[], atOnce: number): Promise<SuiteOutput[]> {
  const outputs = new Array<SuiteOutput>(plan.length);
  let next = 0;
  const lane = async (): Promise<void> => {
    while (next < plan.length) {
      const i = next++;
      const child = plan[i];
      if (!child) return;
      console.log(`[perf] ${child.script} round ${child.round}`);
      outputs[i] = await runChild(child.script, child.args, child.heapMB, child.nodeArgs);
    }
  };
  try {
    await Promise.all(Array.from({ length: atOnce }, lane));
  } catch (err) {
    // The run has failed: start nothing more, and stop what is still measuring beside it.
    next = plan.length;
    for (const child of running) child.kill();
    throw err;
  }
  return outputs;
}

// ------------------------------------------------------------------ aggregation

interface Row {
  readonly key: string;
  readonly metric: string;
  readonly variant: string | undefined;
  readonly perRun: Summary[];
  /** How many children measured it. One child can give several samples of it, which are not several rounds. */
  rounds: number;
  readonly script: string | undefined;
  counts?: Counts;
  note?: string;
}

function aggregate(outputs: ReadonlyArray<Pick<SuiteOutput, "samples" | "script">>): Map<string, Row> {
  const rows = new Map<string, Row>();
  for (const out of outputs) {
    const valid = new Map<Row, boolean>();
    for (const s of out.samples) {
      const key = s.variant ? `${s.metric}|${s.variant}` : s.metric;
      const summary = summarize(s.values);
      if (!summary) continue;
      const row = rows.get(key) ?? { key, metric: s.metric, variant: s.variant, perRun: [], rounds: 0, script: out.script };
      row.perRun.push(summary);
      // JSON turns NaN into null, which would sort as the smallest value: a round with one measured nothing.
      valid.set(row, valid.get(row) !== false && s.values.every(Number.isFinite));
      if (s.counts) row.counts = s.counts;
      if (s.note) row.note = s.note;
      rows.set(key, row);
    }
    for (const [row, ok] of valid) if (ok) row.rounds++;
  }
  return rows;
}

interface BaselineFile {
  readonly tier: string;
  readonly hardwareClass: string;
  readonly git: { readonly sha: string };
  readonly recordedAt: string;
  readonly metrics: Record<string, Summary>;
}

function baselinePath(hardwareClass: string, tier: string): string {
  return path.join(BASELINE_DIR, `${hardwareClass}.${tier}.json`);
}

function readBaseline(file: string): BaselineFile | null {
  if (!existsSync(file)) return null;
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("metrics" in parsed) || !("tier" in parsed)) throw new Error(`${file} is not a baseline file`);
  return parsed as BaselineFile;
}

// ------------------------------------------------------------------ report

function fmt(n: number | undefined | null, unit: string): string {
  if (n === undefined || n === null) return "–";
  if (unit === "MB") return `${round(n, 1)} MB`;
  if (unit === "KB") return `${round(n, 1)} KB`;
  if (unit === "us") return n >= 1000 ? `${round(n / 1000, 2)} ms` : `${round(n, n < 10 ? 2 : 1)} µs`;
  if (unit === "ns") return n >= 1000 ? `${round(n / 1000, 2)} µs` : `${round(n, 0)} ns`;
  if (unit === "frameMs" || unit === "ms") return n >= 1000 ? `${round(n / 1000, 2)} s` : `${round(n, n < 10 ? 2 : 1)} ms`;
  return String(round(n, 3));
}

function countsText(c: Counts | undefined): string {
  if (!c) return "";
  const parts: string[] = [];
  if (c.totalElements !== undefined) parts.push(`total ${c.totalElements.toLocaleString("en-US")}`);
  if (c.subscribedElements !== undefined) parts.push(`subscribed ${c.subscribedElements.toLocaleString("en-US")}`);
  if (c.visibleSolids !== undefined) parts.push(`visible ${c.visibleSolids.toLocaleString("en-US")}`);
  if (c.visibleTriangles !== undefined) parts.push(`tris ${c.visibleTriangles.toLocaleString("en-US")}`);
  if (c.networkElements !== undefined) parts.push(`network ${c.networkElements}`);
  if (c.affectedElements !== undefined) parts.push(`affected ${c.affectedElements}`);
  if (c.solidsRebuilt !== undefined) parts.push(`rebuilt ${c.solidsRebuilt}`);
  return parts.join(", ");
}

// ------------------------------------------------------------------ main

async function main(): Promise<void> {
  if (flag("self-test")) {
    selfTest();
    return;
  }
  const budgets: Budgets = loadBudgets();
  const ci = flag("ci");
  const tier = arg("tier", ci ? budgets.ci.tier : "250k");
  const samplesPerRun = arg("samples", "21");
  const suites = arg("suites", (ci ? CI_SUITES : ALL_SUITES).join(",")).split(",");
  if (!suites.every((s): s is SuiteName => (ALL_SUITES as readonly string[]).includes(s))) {
    throw new Error(`--suites=${suites.join(",")} contains an unknown or empty name. Use ${ALL_SUITES.join(", ")}`);
  }
  const enforce = ci || flag("enforce");
  const factor = ci ? budgets.ci.budgetFactor : 1;
  const budgetMode = process.env.MUTINYBIM_PERF_BUDGETS ?? "absolute";
  if (budgetMode !== "absolute" && budgetMode !== "relative") throw new Error(`MUTINYBIM_PERF_BUDGETS=${budgetMode} is not "absolute" or "relative"`);
  const relative = budgetMode === "relative";
  const quick = flag("quick");
  const { requiredRounds, atOnce, roundsOf } = runShape(budgets, { ci, relative, quick }, args.some((a) => a.startsWith("--runs=")) ? arg("runs", "") : null);
  const runs = Math.max(...suites.map(roundsOf));
  const fixtureDir = arg("fixture-dir", process.env.MUTINYBIM_FIXTURE_DIR ?? defaultReferenceFixtureDir());
  const referenceRuns = Number(arg("reference-runs", "3"));
  const browserRuns = Number(arg("browser-runs", "3"));
  const heapMB = tier === "1M" ? 12_288 : 4096;
  const hw = hardware();
  const git = gitInfo();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = arg("out", path.join(REPO_ROOT, ".perf-results/mutinybim", `${stamp}-${tier}`));
  mkdirSync(outDir, { recursive: true });
  const slicePath = path.join(outDir, "zone-slice.json");
  const notRun: Record<string, string> = {};
  const outputs: SuiteOutput[] = [];

  console.log(`[perf] tier=${tier} runs=${runs}${quick ? " quick" : ""} suites=${suites.join(",")} budgets=${budgetMode} hardware=${hw.hardwareClass}${hw.noisy ? " (NOISY: load or memory)" : ""}`);
  const hostChildrenAbsent = HOST_CHILDREN.filter((c) => !childPresent(c.script));

  // Every child is its own process, so what one measures can't leak into another. In order: each suite's rounds
  // together, and `outputs` in this order however they finish.
  const plan: Child[] = [];
  const eachRound = (suite: SuiteName, children: (round: number) => ReadonlyArray<Omit<Child, "round">>): void => {
    if (!suites.includes(suite)) return;
    const rounds = roundsOf(suite);
    for (let i = 0; i < rounds; i++) for (const c of children(i)) plan.push({ ...c, round: `${i + 1}/${rounds}` });
  };
  const tierArg = `--tier=${tier}`;
  const samplesArg = `--samples=${samplesPerRun}`;
  eachRound("synthetic", (i) => [{ script: "synthetic.ts", args: [tierArg, samplesArg, ...(i === 0 ? [`--write-slice=${slicePath}`] : [])], heapMB }]);
  eachRound("sheets", () => [{ script: "sheets.ts", args: [tierArg, samplesArg], heapMB }]);
  eachRound("parts", () => [{ script: "parts.ts", args: [samplesArg], heapMB: 1024 }]);
  eachRound("calc", () => [{ script: "calc.ts", args: [samplesArg], heapMB: 1024 }]);
  eachRound("electrical", () => [{ script: "electrical.ts", args: [tierArg, samplesArg], heapMB }]);
  eachRound("plumbing", () => [{ script: "plumbing.ts", args: [tierArg, samplesArg], heapMB }]);
  eachRound("lint", () => [{ script: "lint.ts", args: [tierArg, samplesArg], heapMB }]);
  eachRound("schedules", () => [
    { script: "schedules.ts", args: [tierArg, samplesArg], heapMB },
    ...(childPresent("equipment-list.ts") ? [{ script: "equipment-list.ts", args: [samplesArg], heapMB: 1024 }] : []),
  ]);
  eachRound("grid", () => [{ script: "grid.ts", args: [], heapMB: 1024 }]);
  // Planned parts, spaces and the load lifecycle (Oct 27 batch): each reads from per-kind indexes and advances from changed ids.
  eachRound("batch", () => [
    { script: "planned-parts.ts", args: [tierArg], heapMB },
    { script: "spaces-density.ts", args: [samplesArg], heapMB },
    { script: "requirements-engine.ts", args: [tierArg], heapMB },
    { script: "structural-load-path.ts", args: [samplesArg], heapMB: 1024 },
    { script: "command-dispatch.ts", args: [samplesArg], heapMB: 1024 },
    { script: "package-verify.ts", args: [samplesArg], heapMB: 1024 },
    // Per-call hot paths whose budgets used to be Jest wall clocks (moved 2026-11-08).
    { script: "d16-linked-reference.ts", args: ["50000", "5000"], heapMB },
    { script: "a15-walls-openings.ts", args: [tier, samplesPerRun], heapMB },
    { script: "discipline-lookup.ts", args: [samplesArg], heapMB: 1024 },
    // The agent pack-tool host is host server code: it loads under the condition Next's server bundle resolves with.
    ...(childPresent("pack-tools-dispatch.ts") ? [{ script: "pack-tools-dispatch.ts", args: [samplesArg], heapMB: 1024, nodeArgs: ["--conditions=react-server"] }] : []),
    // Approve-card preflight with open issues, at the x11 Jest test's size and at 250k (both sizes every run, whatever the tier).
    { script: "x11-preflight-open-issues.ts", args: ["50", "544"], heapMB },
  ]);
  // Needs web-ifc and a synthetic architect's IFC; local only until a CI fixture exists.
  eachRound("linked", () => [{ script: "linked-background-switch.ts", args: [samplesArg], heapMB: 4096 }]);
  outputs.push(...(await runPlan(plan, atOnce)));

  const fixtureHere = existsSync(fixtureDir);
  if (suites.includes("reference")) {
    if (!fixtureHere || !childPresent("reference-model.ts")) notRun.reference = `reference model fixture not found at ${fixtureDir} (private; pass --fixture-dir)`;
    else
      for (let i = 0; i < referenceRuns; i++) {
        outputs.push(await runChild("reference-model.ts", [`--fixture-dir=${fixtureDir}`], 4096));
        console.log(`[perf] reference run ${i + 1}/${referenceRuns} done`);
      }
  }
  if (suites.includes("parameters")) {
    const paramsFile = args.find((a) => a.startsWith("--params-file=")) ? arg("params-file", "") : newestParametersFile(fixtureDir);
    if (!paramsFile) notRun.parameters = `no Revit parameters file under ${fixtureDir} (an export from the add-in with parameters/<model>.parameters.json; pass --params-file)`;
    else
      for (let i = 0; i < referenceRuns; i++) {
        outputs.push(await runChild("revit-parameters.ts", [`--params-file=${paramsFile}`], 4096));
        console.log(`[perf] parameters run ${i + 1}/${referenceRuns} done`);
      }
  }
  if (suites.includes("browser")) {
    const fragDir = path.join(defaultReferenceFixtureDir(), "perf-frags");
    const shape = FULL_BIM_TIERS[tier as keyof typeof FULL_BIM_TIERS];
    if (!shape) throw new Error(`unknown tier ${tier}`);
    // Same edit target as synthetic.ts: the author's zone is the last zone of the top floor.
    const p = `L${String(shape.floors).padStart(2, "0")}-Z${shape.zonesPerFloor}`;
    try {
      outputs.push(await runChild("browser-3d.ts", [`--frags=${fragDir}`, `--slice=${slicePath}`, `--runs=${browserRuns}`, `--tap=${p}-air-t1-s2-b1-tap`], 4096));
      console.log("[perf] browser done");
    } catch (err) {
      console.error("[perf] browser suite failed", err);
      notRun.browser = `browser suite failed: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`;
    }
  }
  if (suites.includes("remote")) {
    try {
      outputs.push(await runChild("remote.ts", [...(args.find((a) => a.startsWith("--remote-targets=")) ? [`--targets=${arg("remote-targets", "")}`] : [])], 1024));
      console.log("[perf] remote done");
    } catch (err) {
      console.error("[perf] remote suite failed", err);
      notRun.remote = `remote probe failed: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`;
    }
  }

  // ---------------------------------------------------------------- evaluate
  const rows = aggregate(outputs);
  const baselineFile = arg("baseline", baselinePath(hw.hardwareClass, tier));
  const baseline = readBaseline(baselineFile);
  // A checkpoint run blocks on every absolute failure; only CI / day-to-day runs honor the known list.
  const known = new Set(flag("checkpoint") ? [] : (budgets.knownBudgetFailures?.[tier] ?? []));
  const results: MetricResult[] = [];
  const knownNowPassing: string[] = [];
  const selected = new Set<string>(suites);
  const coverageFailures: string[] = [];
  /** How many rounds a script ran: `--runs` for most, `--reference-runs` for the private models. */
  const roundsRun = (script: string | undefined): number => outputs.filter((o) => o.script === script).length;
  for (const [metric, b] of Object.entries(budgets.metrics)) {
    // Sizes and same-run ratios do not depend on the runner's speed.
    const hardwareIndependent = b.unit === "MB" || b.unit === "KB" || b.unit === "ratio";
    const scale = hardwareIndependent || b.ciBudgetFactor === 1 ? 1 : factor;
    const budget = { p50: b.p50 * scale, p95: b.p95 * scale };
    const matching = [...rows.values()].filter((r) => r.metric === metric);
    if (matching.length === 0) {
      const suite = suiteOf(metric);
      const absent = hostChildrenAbsent.find((c) => c.rows.test(metric));
      const expected = selected.has(suite) && !notRun[suite] && !absent;
      const reason = absent ? `measures ${absent.what}, which this checkout does not have (${absent.script})`
        : expected ? `suite "${suite}" did not report this metric` : `suite "${suite}" not selected`;
      const failure = roundFailure(metric, b, expected ? 0 : undefined, requiredRounds);
      if (failure) coverageFailures.push(failure);
      results.push({
        metric,
        label: b.label,
        unit: b.unit,
        scope: b.scope,
        cache: b.cache,
        current: null,
        budget,
        verdict: b.status === "pending" ? "PENDING" : "NOT-RUN",
        regression: "NO-BASELINE",
        baseline: null,
        note: b.status === "pending" ? b.measures : (notRun[suite] ?? reason),
      });
      continue;
    }
    for (const row of matching) {
      const failure = roundFailure(row.key, b, row.rounds, quick ? requiredRounds : roundsRun(row.script));
      if (failure) coverageFailures.push(failure);
      const current = combineRuns(row.perRun);
      if (!current) continue;
      // Remote rows describe shared test infrastructure (other people's commits, redeploys): absolute budgets only.
      const base = b.scope === "remote" ? null : (baseline?.metrics[row.key] ?? null);
      const verdict: Verdict = b.status === "pending" ? "PENDING" : absoluteVerdict(current, budget);
      if (verdict === "PASS" && known.has(row.key)) knownNowPassing.push(row.key);
      results.push({
        metric: row.key,
        label: b.label,
        unit: b.unit,
        scope: b.scope,
        cache: b.cache,
        current,
        budget,
        verdict,
        regression: regressionVerdict(current, base, toleranceFor(budgets, metric)),
        baseline: base,
        ...(row.counts ? { counts: row.counts } : {}),
        ...(row.note ? { note: row.note } : {}),
      });
    }
  }
  const info = [...rows.values()].filter((r) => !(r.metric in budgets.metrics)).map((r) => ({ key: r.key, current: combineRuns(r.perRun), counts: r.counts, note: r.note }));

  // Invariants: worst value across runs.
  const invariantValues: Record<string, { value: number; measured: number; required: number }> = {};
  for (const out of outputs) {
    const subscribed = out.samples.find((s) => s.metric === "join.cold")?.counts?.subscribedElements;
    for (const [k, v] of Object.entries({ ...out.invariants, ...(subscribed === undefined ? {} : { subscribedElements: subscribed }) })) {
      // JSON turns NaN into null, which Math.max would read as 0: a value that isn't a number is no value.
      if (!Number.isFinite(v)) continue;
      const seen = (invariantValues[k] ??= { value: v, measured: 0, required: roundsRun(out.script) });
      seen.value = Math.max(seen.value, v);
      seen.measured++;
    }
  }
  const otherTier = tier === "1M" ? "250k" : tier === "250k" ? "1M" : null;
  const otherBaseline = otherTier ? readBaseline(baselinePath(hw.hardwareClass, otherTier)) : null;
  const previewRow = rows.get("edit.preview.slide_branch");
  const previewNow = results.find((r) => r.metric === "edit.preview.slide_branch")?.current?.p50;
  const previewOther = otherBaseline?.metrics["edit.preview.slide_branch"]?.p50;
  if (previewRow && previewNow !== undefined && previewOther !== undefined && previewOther > 0) {
    invariantValues.previewScale = { value: tier === "1M" ? previewNow / previewOther : previewOther / previewNow, measured: previewRow.rounds, required: roundsRun(previewRow.script) };
  }
  const unavailable = { ...notRun, ...(previewOther ? {} : { previewScale: `needs a ${otherTier ?? "250k and a 1M"} baseline from this kind of machine to compare with` }) };
  const picked = args.some((a) => a.startsWith("--suites=")) ? selected : null;
  const invariants = Object.entries(budgets.invariants).map(([id, inv]) => {
    const seen = invariantValues[id];
    return { id, label: inv.label, max: inv.max, value: seen ? round(seen.value, 4) : null, ...invariantVerdict(id, inv, { tier, picked, unavailable }, seen) };
  });

  // Relative budgets: a timing says nothing on a runner of unknown speed, so only sizes and same-run ratios block.
  const blocks = (r: MetricResult): boolean => !relative || !timingUnit(r.unit);
  const blocking = [
    ...results.filter((r) => r.verdict === "FAIL" && !known.has(r.metric) && blocks(r)).map((r) => `${r.metric}: over absolute budget`),
    ...results.filter((r) => r.regression === "REGRESSED" && blocks(r)).map((r) => `${r.metric}: regressed vs baseline${hw.noisy ? " (noisy run: re-run before acting)" : ""}`),
    ...coverageFailures,
    ...invariants.flatMap((i) => i.failure ?? []),
    ...(relative ? [] : knownNowPassing.map((k) => `${k} now passes: delete it from knownBudgetFailures["${tier}"]`)),
  ];

  const context = {
    recordedAt: new Date().toISOString(),
    tier,
    runs,
    quick,
    samplesPerRun: Number(samplesPerRun),
    ci,
    budgetMode,
    budgetFactor: factor,
    hardware: hw,
    git,
    suites,
    childSeconds,
    notRun,
    baseline: baseline ? { file: path.relative(REPO_ROOT, baselineFile), sha: baseline.git.sha, recordedAt: baseline.recordedAt } : null,
    suiteContext: outputs
      .filter((o, i, all) => all.findIndex((x) => x.suite === o.suite) === i)
      .map((o) => ({ suite: o.suite, network: o.network, participants: o.participants, workload: o.workload })),
  };
  const full = { context, results, invariants, info, blocking, raw: outputs.map((o) => ({ suite: o.suite, info: o.info, invariants: o.invariants })) };
  writeFileSync(path.join(outDir, "results.json"), JSON.stringify(full, null, 2));

  if (flag("write-baseline")) {
    mkdirSync(BASELINE_DIR, { recursive: true });
    const metrics: Record<string, Summary> = {};
    for (const r of results) if (r.current && r.scope !== "remote") metrics[r.metric] = r.current;
    for (const i of info) if (i.current && !i.key.startsWith("net.") && !i.key.startsWith("remote.")) metrics[i.key] = i.current;
    const file: BaselineFile = { tier, hardwareClass: hw.hardwareClass, git: { sha: git.sha }, recordedAt: context.recordedAt, metrics };
    writeFileSync(baselinePath(hw.hardwareClass, tier), `${JSON.stringify(file, null, 2)}\n`);
    console.log(`[perf] baseline written: ${path.relative(REPO_ROOT, baselinePath(hw.hardwareClass, tier))}`);
  }

  // ---------------------------------------------------------------- markdown
  const lines: string[] = [];
  lines.push(`# MutinyBIM perf gate — ${tier}${ci ? " (CI)" : ""}`, "");
  lines.push(`- Recorded: ${context.recordedAt} on \`${git.branch}\` @ \`${git.sha.slice(0, 9)}\`${git.dirty ? " (uncommitted changes)" : ""}`);
  lines.push(`- Hardware: ${hw.cpu}, ${hw.cores} cores, ${hw.memoryGB} GB (${hw.freeMemoryGB} GB free, load ${hw.loadAvg1m})${hw.noisy ? " — **noisy**" : ""}; ${hw.platform}; Node ${hw.node}`);
  lines.push(`- Runs: ${runs} synthetic × ${samplesPerRun} warm samples; combined median-of-N. Budget factor ×${factor}.`);
  if (relative) lines.push("- Budgets: **relative** (MUTINYBIM_PERF_BUDGETS=relative). Invariants, sizes and same-run ratios block; timings are reported against their budgets and do not block.");
  if (quick) lines.push(`- **Quick run**: ${atOnce} suites at a time, once each (${SIZE_SUITES.join(" and ")} ${runs} times, because they measure sizes). For steadier timings, use a run on \`main\`.`);
  lines.push(`- Baseline: ${baseline ? `\`${path.relative(REPO_ROOT, baselineFile)}\` (${baseline.git.sha.slice(0, 9)})` : "none for this hardware class and tier (regression = NO-BASELINE)"}`);
  for (const s of context.suiteContext) lines.push(`- ${s.suite}: ${s.network}; participants ${s.participants}; workload ${JSON.stringify(s.workload).slice(0, 300)}`);
  for (const [s, why] of Object.entries(notRun)) lines.push(`- ${s}: NOT RUN — ${why}`);
  lines.push("", "| Metric | Scope | Cache | p50 | p95 | Budget p50 / p95 | Absolute | vs baseline | Counts |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of results) {
    const verdict = r.verdict === "FAIL" && known.has(r.metric) ? "FAIL (known)" : r.verdict === "FAIL" && !blocks(r) ? "FAIL (reported)" : r.verdict;
    lines.push(
      `| ${r.metric} | ${r.scope} | ${r.cache} | ${fmt(r.current?.p50, r.unit)} | ${fmt(r.current?.p95, r.unit)} | ${fmt(r.budget.p50, r.unit)} / ${fmt(r.budget.p95, r.unit)} | ${verdict} | ${r.regression} | ${countsText(r.counts)}${r.verdict === "NOT-RUN" || r.verdict === "PENDING" ? (r.note ? ` ${r.note}` : "") : ""} |`,
    );
  }
  lines.push("", "## Invariants (exact)", "", "| Invariant | Value | Max | Status |", "| --- | --- | --- | --- |");
  for (const i of invariants) lines.push(`| ${i.id} — ${i.label} | ${i.value ?? "–"} | ${i.max} | ${i.status}${i.note ? `: ${i.note}` : ""} |`);
  if (info.length > 0) {
    lines.push("", "## Informational", "", "| Metric | p50 | p95 | Counts |", "| --- | --- | --- | --- |");
    for (const i of info) lines.push(`| ${i.key} | ${fmt(i.current?.p50, "ms")} | ${fmt(i.current?.p95, "ms")} | ${countsText(i.counts)} |`);
  }
  lines.push("", `## Blocking (${blocking.length})`, "", ...(blocking.length ? blocking.map((b) => `- ${b}`) : ["- none"]));
  writeFileSync(path.join(outDir, "report.md"), `${lines.join("\n")}\n`);

  console.log(`[perf] results: ${path.relative(REPO_ROOT, path.join(outDir, "results.json"))}`);
  console.log(`[perf] report:  ${path.relative(REPO_ROOT, path.join(outDir, "report.md"))}`);
  const fails = results.filter((r) => r.verdict === "FAIL").length;
  const passes = results.filter((r) => r.verdict === "PASS").length;
  console.log(`[perf] absolute: ${passes} pass, ${fails} fail (${results.filter((r) => r.verdict === "FAIL" && known.has(r.metric)).length} known), ${results.filter((r) => r.verdict === "PENDING").length} pending, ${results.filter((r) => r.verdict === "NOT-RUN").length} not run; blocking ${blocking.length}`);
  for (const b of blocking) console.log(`[perf]   ${b}`);
  if (enforce && blocking.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error("[perf] gate failed", err);
  process.exit(1);
});
