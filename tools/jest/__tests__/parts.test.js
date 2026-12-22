/** @jest-environment node */
// @mutinybim-bare-kernel
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ciReport from "../../../.github/scripts/ci-report.cjs";
import config from "../../../jest.config.cjs";
import examplesBySuite from "../rule-examples.json";
import split from "../parts.cjs";

const { dropRepeats, partOf, wholeOf } = split;
const rootDir = path.resolve(__dirname, "../../..");
const examples = "packages/bim-mcp/__tests__/examples-run.test.ts";
const parts = (whole, count) => Array.from({ length: count }, (_, i) => whole.replace(".test.", `.part-${i + 1}-of-${count}.test.`));

function jest(...args) {
  const { stdout, stderr } = spawnSync(process.execPath, ["node_modules/jest/bin/jest.js", "--json", ...args], { cwd: rootDir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`Jest printed no JSON:\n${stderr}`);
  }
}
const listed = (...args) => jest("--listTests", ...args).map((file) => path.relative(rootDir, file).split(path.sep).join("/")).sort();

it.each([
  ["all parts stand in for the whole file", ["a.test.ts", "s.test.ts", ...parts("s.test.ts", 3)], ["a.test.ts", ...parts("s.test.ts", 3)]],
  ["the whole file by name", ["s.test.ts"], ["s.test.ts"]],
  ["one part by name", ["s.part-2-of-3.test.ts"], ["s.part-2-of-3.test.ts"]],
  ["a missing part", ["s.test.ts", "s.part-1-of-3.test.ts", "s.part-3-of-3.test.ts"], ["s.test.ts"]],
  ["a part left over from another count", ["s.test.ts", ...parts("s.test.ts", 3), "s.part-4-of-4.test.ts"], ["s.test.ts"]],
  ["two split files", ["s.test.ts", ...parts("s.test.ts", 2), "t.test.js", "t.part-1-of-2.test.js"], [...parts("s.test.ts", 2), "t.test.js"]],
])("runs each test once: %s", (_case, files, kept) => {
  expect(dropRepeats(files)).toEqual(kept);
});

it("runs examples-run.test.ts in parts, and whole when it's asked for by name", () => {
  const ofExamples = (files) => files.filter((file) => wholeOf(file) === examples);
  const four = parts(examples, 4);
  expect(ofExamples(listed())).toEqual(four);
  expect(ofExamples(listed("--findRelatedTests", "packages/bim-script/src/examples.generated.ts"))).toEqual(four);
  expect(listed(examples)).toEqual([examples]);
  expect(listed("--runTestsByPath", examples)).toEqual([examples]);
}, 120_000);

it("gives every test of a split file to exactly one part", () => {
  const all = jest("--listTests", "--skipFilter").filter(partOf);
  const wholes = [...new Set(all.map(wholeOf))];
  expect(wholes).toContain(path.join(rootDir, examples));
  for (const whole of wholes) {
    const source = fs.readFileSync(whole, "utf8");
    // The parts' own environment is a Node one.
    expect(source).toMatch(/@jest-environment node\s/);
    // Jest names a snapshot file after the test file, so a part wouldn't find the whole file's.
    expect(source).not.toMatch(/\.(?:toMatchSnapshot|toThrowErrorMatchingSnapshot)\(/);
    const files = all.filter((file) => wholeOf(file) === whole);
    // No test has this name, so Jest loads the files and lists their tests without running any.
    const { testResults } = jest("--skipFilter", "--maxWorkers=2", "--testNamePattern", "^no test has this name$", "--runTestsByPath", whole, ...files);
    const names = (file) => testResults.find(({ name }) => name === file).assertionResults.map((test) => test.fullName);
    const tests = names(whole);
    expect(tests.length).toBeGreaterThan(0);
    // In the same order too, or two parts could pick the same test.
    for (const file of files) expect(names(file)).toEqual(tests.filter((_, i) => i % files.length === partOf(file).number - 1));
    expect(files.flatMap(names).sort()).toEqual([...tests].sort());
  }
}, 300_000);

it("lists no split file as a suite that proves rules", () => {
  // Each part would run some of the examples and have to prove all of them (watch-rule-examples.js).
  const split = new Set(listed("--skipFilter").filter(partOf).flatMap((file) => [file, wholeOf(file)]));
  expect(Object.keys(examplesBySuite).filter((file) => split.has(file))).toEqual([]);
});

describe("a small split file", () => {
  let folder;
  beforeAll(() => { folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mutinybim-parts-"))); });
  afterAll(() => fs.rmSync(folder, { recursive: true, force: true }));

  function execute(source, ...args) {
    const whole = path.join(folder, "slow.test.js");
    fs.writeFileSync(whole, `/** @jest-environment node */\n${source}`);
    const files = parts(whole, 2);
    for (const file of files) fs.writeFileSync(file, `/** @jest-environment ${path.join(rootDir, "tools/jest/part-environment.cjs")} */\nrequire("./slow.test.js");\n`);
    const settings = { rootDir: folder, testEnvironment: "node", cacheDirectory: path.join(folder, "cache"), filter: path.join(rootDir, "tools/jest/parts.cjs"), testSequencer: path.join(rootDir, "tools/jest/sequencer.cjs"), transform: {} };
    const result = jest("--config", JSON.stringify(settings), "--testLocationInResults", "--runInBand", ...args);
    return { result, files };
  }

  function run(source, ...args) {
    const { result, files } = execute(source, ...args);
    const byPart = files.map((file) => result.testResults.find(({ name }) => name === file));
    expect(result.testResults).toHaveLength(2);
    return { result, passed: byPart.map(({ assertionResults }) => assertionResults.filter(({ status }) => status === "passed").map(({ title }) => title)) };
  }

  it("shares out nested tests and rows, and runs a group's hooks only with its tests", () => {
    const { result, passed } = run(`
      let hooks = 0;
      it("one", () => {});
      describe("group", () => {
        beforeAll(() => { hooks++; });
        it("two", () => {});
      });
      it.each(["same", "same", "other"])("%s", () => {});
      it("last", () => { expect(hooks).toBe(1); });
      it("no group", () => { expect(hooks).toBe(0); });
    `);
    expect(result.success).toBe(true);
    expect(passed).toEqual([["one", "same", "other", "no group"], ["two", "same", "last"]]);
  });

  it("runs only the focused tests, each once", () => {
    const { passed } = run(`it("one", () => {}); it.only("two", () => {}); it("three", () => {}); it.only("four", () => {}); it.only("five", () => {});`);
    expect(passed).toEqual([["five"], ["two", "four"]]);
  });

  it("reruns all parts for --onlyFailures, since a new test moves the ones after it", () => {
    const fails = `it("fails", () => { expect(1).toBe(2); });`;
    expect(run(fails + `it("passes", () => {});`).passed).toEqual([[], ["passes"]]);
    const { result, passed } = run(`it("new", () => {});` + fails, "--onlyFailures");
    expect([result.numFailedTests, passed]).toEqual([1, [["new"], []]]);
  });

  it("shares failures across whole and split runs, clearing them only after a complete retry", () => {
    const source = (value) => `it("first", () => { expect(1).toBe(${value}); }); it("second", () => {});`;
    const whole = path.join(folder, "slow.test.js");
    const select = (file) => ["--runTestsByPath", file];
    const retry = ["--onlyFailures", "--passWithNoTests"];
    const { files } = execute(source(2));
    expect(execute(source(1), ...select(files[1])).result.numPassedTests).toBe(1);
    expect(execute(source(1), ...retry, ...select(whole)).result.numPassedTests).toBe(2);
    expect(execute(source(1), ...retry).result.numTotalTests).toBe(0);
    expect(execute(source(2), ...select(whole)).result.numFailedTests).toBe(1);
    expect(execute(source(1), ...retry).result.numPassedTests).toBe(2);
    expect(execute(source(1), ...retry).result.numTotalTests).toBe(0);
  }, 60_000);

  it("reports a failure at its line in the whole file", () => {
    const { result } = run(`it("one", () => {});\nit("two", () => { expect(1).toBe(2); });`);
    expect(ciReport.parseJest(result)).toMatchObject([{ file: path.join(folder, "slow.test.js"), line: 3, title: "Jest: two" }]);
  });
});

it("is the filter Jest uses", () => {
  expect(config.filter).toBe("<rootDir>/tools/jest/parts.cjs");
});
