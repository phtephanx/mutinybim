#!/usr/bin/env node
/**
 * Refreshes tools/jest/durations.json, the seconds each unit-test suite takes
 * on a CI runner, which the sequencer uses to split CI's shards evenly.
 *
 * From recent green CI runs on pull requests, whose runners the shards are balanced for
 * (main tests on x64 instead). It needs the GitHub CLI, `gh`, signed in:
 *
 *   node tools/jest/durations.cjs --from-ci [--runs 6]
 *
 * It reads the "Unit tests" job logs of the last N successful CI runs on pull
 * requests and keeps each suite's median time. Jest prints a suite's time in
 * the log only when it takes 5 s or more, so suites under 5 s are left out and
 * counted as UNMEASURED in sequencer.cjs.
 *
 * Or from files: `jest --json` results or saved job logs (suites they don't
 * mention keep their old value):
 *
 *   npx jest --json --outputFile=jest-results.json
 *   node tools/jest/durations.cjs jest-results.json [job.log ...]
 *
 * Suites that no longer exist are dropped either way.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");
const FILE = path.join(__dirname, "durations.json");
const REPO = process.env.GITHUB_REPOSITORY || "permitzip/mutinybim";
// Jest's default slowTestThreshold: below it the log prints no time.
const MIN_SECONDS = 5;
// `PASS packages/x/__tests__/y.test.ts (12.3 s)`, after the runner's timestamp.
const LOG_LINE = /^(?:\S+Z )?(?:PASS|FAIL) (\S+\.(?:test|spec)\.[cm]?[jt]sx?)(?: \((\d+(?:\.\d+)?) s\))?\s*$/;

const relative = (file) => (path.isAbsolute(file) ? path.relative(ROOT, file) : file).split(path.sep).join("/");
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** Suite → seconds from one job log; suites that passed without a printed time map to null. */
function parseLog(text) {
  const seconds = new Map();
  for (const raw of text.split("\n")) {
    const match = LOG_LINE.exec(raw.replace(/\u001b\[[0-9;]*m/g, "").trimEnd());
    if (match) seconds.set(relative(match[1]), match[2] === undefined ? null : Number(match[2]));
  }
  return seconds;
}

/** Suite → seconds from a `jest --json` results file. */
function parseResults(json) {
  const seconds = new Map();
  for (const suite of json.testResults) {
    if (suite.startTime && suite.endTime) seconds.set(relative(suite.name), (suite.endTime - suite.startTime) / 1000);
  }
  return seconds;
}

const gh = (route, ...flags) => execFileSync("gh", ["api", route, ...flags], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

/** One Map per "Unit tests" job of the last `runs` green CI runs on pull requests. */
function fromCi(runs) {
  // Older gh releases already return the raw log and reject this newer flag.
  const flag = "--allow-escape-sequences";
  const logFlags = spawnSync("gh", ["api", flag, "--help"], { stdio: "ignore" }).status === 0 ? [flag] : [];
  const logs = [];
  let found = 0;
  for (let page = 1; found < runs && page <= 10; page++) {
    const { workflow_runs: list } = JSON.parse(
      gh(`repos/${REPO}/actions/workflows/ci.yml/runs?event=pull_request&status=success&per_page=100&page=${page}`),
    );
    if (list.length === 0) break;
    for (const run of list) {
      if (found >= runs) break;
      const { jobs } = JSON.parse(gh(`repos/${REPO}/actions/runs/${run.id}/jobs?per_page=100`));
      const unit = jobs.filter((job) => job.name.startsWith("Unit tests (") && job.conclusion === "success");
      if (unit.length === 0) continue;
      found++;
      for (const job of unit) {
        process.stderr.write(`run ${run.id} ${run.head_sha.slice(0, 9)}: ${job.name}\n`);
        logs.push(parseLog(gh(`repos/${REPO}/actions/jobs/${job.id}/logs`, ...logFlags)));
      }
    }
  }
  if (found === 0) throw new Error("no successful CI run on a pull request with unit-test jobs");
  return logs;
}

function main(argv) {
  const durations = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const runsAt = argv.indexOf("--runs");
  const ci = argv.includes("--from-ci");
  const files = argv.filter((arg, i) => !arg.startsWith("--") && (runsAt < 0 || i !== runsAt + 1));
  if (!ci && files.length === 0) {
    console.error("usage: node tools/jest/durations.cjs --from-ci [--runs N] | <jest --json results or job log> [...]");
    process.exit(2);
  }
  const sources = ci ? fromCi(runsAt >= 0 ? Number(argv[runsAt + 1]) : 6) : [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    sources.push(text.trimStart().startsWith("{") ? parseResults(JSON.parse(text)) : parseLog(text));
  }

  // Every time seen for a suite; null where it passed under the printed threshold.
  const seen = new Map();
  for (const source of sources) {
    for (const [name, seconds] of source) {
      if (!seen.has(name)) seen.set(name, []);
      seen.get(name).push(seconds);
    }
  }
  for (const [name, times] of seen) {
    const timed = times.filter((t) => t !== null);
    // Quick in most runs: under the threshold, so the sequencer's default stands in.
    if (timed.length * 2 < times.length) delete durations[name];
    else durations[name] = median(timed);
  }

  const kept = {};
  for (const name of Object.keys(durations).sort()) {
    if (durations[name] >= MIN_SECONDS && fs.existsSync(path.join(ROOT, name))) kept[name] = Math.round(durations[name]);
  }
  fs.writeFileSync(FILE, `${JSON.stringify(kept, null, 2)}\n`);
  const total = Object.values(kept).reduce((sum, s) => sum + s, 0);
  console.log(`${relative(FILE)}: ${Object.keys(kept).length} suites of ${MIN_SECONDS} s or more, ${Math.round(total / 60)} min in all`);
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { parseLog, parseResults, median };
