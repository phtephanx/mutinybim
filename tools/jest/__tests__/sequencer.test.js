/** @jest-environment node */
// @mutinybim-bare-kernel
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import config from "../../../jest.config.cjs";
import refresh from "../durations.cjs";
import durations from "../durations.json";
import examplesBySuite from "../rule-examples.json";
import Sequencer from "../sequencer.cjs";
const rootDir = path.resolve(__dirname, "../../..");

const scale = "packages/bim-kernel/__tests__/scale-equivalence.test.ts";
const examples = "packages/bim-mcp/__tests__/examples-run.part-1-of-4.test.ts";
const assistant = "apps/mutinybim-web/__tests__/assistant-scripts.test.ts";
const heavy = [scale, examples, assistant];
const longestFirst = (files) => [...files].sort((a, b) => durations[b] - durations[a]);
const others = Array.from({ length: 40 }, (_, i) => `unmeasured/other-${i}.test.ts`);
const measured = Object.keys(durations);

const { parseLog } = refresh;
const relative = (test) => path.relative(rootDir, test.path).split(path.sep).join("/");
const asTests = (paths) => paths.map(file => ({ path: path.join(rootDir, file), context: { config: { rootDir, cache: false }, hasteFS: { getSize: () => 1 } } }));

function partition(paths, shardCount) {
  const tests = asTests(paths);
  const sequencer = new Sequencer();
  return Array.from({ length: shardCount }, (_, i) => sequencer.shard(tests, { shardIndex: i + 1, shardCount }).map(relative));
}

const seconds = (shard) => shard.reduce((sum, file) => sum + (durations[file] ?? 1.4), 0);

it("is the sequencer Jest runs, with measured times for the longest suites", () => {
  expect(config.testSequencer).toBe("<rootDir>/tools/jest/sequencer.cjs");
  for (const file of heavy) expect(durations[file]).toBeGreaterThan(100);
});

it.each([
  ["every measured suite and unmeasured ones", [...measured, ...others], 2],
  ["three shards", [...measured, ...others], 3],
  ["one shard", [...heavy, ...others], 1],
  ["only unmeasured suites", others, 2],
  ["examples filtered out", [...others, scale, assistant], 2],
  ["empty selection", [], 2],
])("puts each file on exactly one shard: %s", (_case, paths, count) => {
  const shards = partition(paths, count);
  expect(shards.flat().sort()).toEqual([...paths].sort());
  // Every runner gets the same split whatever order Jest found the files in.
  expect(partition([...paths].reverse(), count)).toEqual(shards);
});

it("splits the measured time evenly and keeps the longest suites apart", () => {
  for (const count of [2, 3]) {
    const shards = partition([...measured, ...others], count);
    const times = shards.map(seconds);
    expect(Math.max(...times) - Math.min(...times)).toBeLessThan(10);
    const of = (file) => shards.findIndex(shard => shard.includes(file));
    expect(new Set(longestFirst(measured).slice(0, count).map(of)).size).toBe(count);
  }
});

it("starts the long suites first, after any that failed last time, and keeps Jest's order for the rest", () => {
  const sequencer = new Sequencer();
  sequencer.hasFailed = (test) => relative(test) === others[1];
  const sorted = sequencer.sort(asTests([others[0], scale, others[1], examples, others[2], assistant])).map(relative);
  expect(sorted.slice(0, 4)).toEqual([others[1], ...longestFirst(heavy)]);
  expect(sorted.slice(4).sort()).toEqual([others[0], others[2]]);
});

it("runs every suite Jest finds exactly once across CI's unit-test shards", () => {
  const workflow = fs.readFileSync(path.join(rootDir, ".github/workflows/ci.yml"), "utf8");
  const count = Number(/npx jest --shard=\$\{\{ matrix\.shard \}\}\/(\d+)/.exec(workflow)[1]);
  const matrix = /^\s+shard: \[([\d, ]+)\]$/m.exec(workflow)[1].split(",").map(Number);
  expect(matrix).toEqual(Array.from({ length: count }, (_, i) => i + 1));

  const jest = path.join(rootDir, "node_modules/jest/bin/jest.js");
  const listed = JSON.parse(execFileSync(process.execPath, [jest, "--listTests", "--json", "--runInBand"], { cwd: rootDir, encoding: "utf8" }));
  const all = listed.map((file) => path.relative(rootDir, file).split(path.sep).join("/")).sort();
  expect(all.length).toBeGreaterThan(1000);
  expect(new Set(all).size).toBe(all.length);

  // A stale path would leave its rule examples unchecked on every shard.
  expect(Object.keys(examplesBySuite).filter(file => !all.includes(file))).toEqual([]);

  const shards = partition(all, count);
  const union = shards.flat().sort();
  expect(union.length).toBe(all.length); // no suite on two shards
  expect(union).toEqual(all); // and none left out
  for (const shard of shards) expect(shard.length).toBeGreaterThan(0);
  const times = shards.map(seconds);
  expect(Math.max(...times) - Math.min(...times)).toBeLessThan(10);
}, 120_000);

it("reads suite times from a CI job log", () => {
  const log = [
    "2026-12-19T12:24:59.9671172Z PASS packages/a/__tests__/slow.test.ts (88.63 s)",
    "2026-12-19T12:25:00.0000000Z \u001b[1mPASS\u001b[22m packages/a/__tests__/quick.test.ts",
    "2026-12-19T12:25:01.0000000Z FAIL apps/b/__tests__/broken.test.tsx (12 s)",
    "2026-12-19T12:25:02.0000000Z   POSTGRES_PASSWORD: postgres",
    "2026-12-19T12:25:03.0000000Z PASS packages/a/__tests__/slow.test.ts.snap",
  ].join("\n");
  expect([...parseLog(log)]).toEqual([
    ["packages/a/__tests__/slow.test.ts", 88.63],
    ["packages/a/__tests__/quick.test.ts", null],
    ["apps/b/__tests__/broken.test.tsx", 12],
  ]);
});

it("keeps the first saved log when refreshing durations without --runs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "suite-times-"));
  try {
    const script = path.join(dir, "tools/jest/durations.cjs");
    const file = path.join(dir, "tools/jest/durations.json");
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.copyFileSync(path.join(rootDir, "tools/jest/durations.cjs"), script);
    fs.writeFileSync(file, "{}");
    fs.writeFileSync(path.join(dir, "slow.test.ts"), "");
    fs.writeFileSync(path.join(dir, "first.log"), "PASS slow.test.ts (87.1 s)");
    const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
    execFileSync(process.execPath, [script, "first.log"], { cwd: dir });
    expect(read()).toEqual({ "slow.test.ts": 87 });
    fs.writeFileSync(path.join(dir, "second.log"), "PASS slow.test.ts (12.9 s)");
    execFileSync(process.execPath, [script, "first.log", "second.log"], { cwd: dir });
    expect(read()).toEqual({ "slow.test.ts": 50 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
