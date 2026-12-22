/** @jest-environment node */
// @mutinybim-bare-kernel — Git fixtures need no model or add-ons.
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");

// Never inherit a caller's worktree, index or hooks in a disposable repo.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
env.GIT_CONFIG_GLOBAL = require("node:os").devNull;
env.GIT_CONFIG_NOSYSTEM = "1";
let cwd;
const git = (...args) => execFileSync("git", args, { cwd, env });
function write(name, text = "export const value = 1;") {
  mkdirSync(dirname(join(cwd, name)), { recursive: true });
  writeFileSync(join(cwd, name), text);
}
/** Puts everything on main, so it isn't a change. */
function land() {
  git("add", ".");
  git("commit", "-qm", "more (#2)");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
}
const start = (npm, ...args) => spawnSync(process.execPath, [require.resolve("../check-changed.mjs"), ...args], {
  cwd, encoding: "utf8", env: { ...env, npm_execpath: npm },
});
// --strict exits 2 when something is left to CI. Without it, that is 0.
const check = (...args) => start("npm", "--dry-run", "--strict", ...args);

function mockSelection(count, ...more) {
  const suites = [...Array.from({ length: count }, (_, i) => `test-${i}.test.ts`), ...more];
  write("node_modules/jest/bin/jest.js", `const tests = process.argv.filter(arg => arg.endsWith(".test.ts")).map(arg => arg.replace("./", ""));
    console.log(JSON.stringify([...new Set([...${JSON.stringify(suites)}, ...tests])]))`);
}

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "check-changed-"));
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "noreply@github.com");
  git("remote", "add", "origin", "https://github.com/permitzip/mutinybim.git");
  write("packages/old.ts");
  writeFileSync(join(cwd, ".gitignore"), "node_modules/\nignored.ts\n");
  git("add", ".");
  git("commit", "-qm", "base (#1)");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

test("lint and Jest get the same branch, staged, working and untracked paths", () => {
  // A direct diff against the newer target would also select its manifest.
  write("package.json");
  git("add", ".");
  git("commit", "-qm", "upstream");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "-qc", "topic", "HEAD^");
  write("packages/branch.ts");
  git("add", ".");
  git("commit", "-qm", "branch");
  write("packages/staged.tsx");
  git("add", ".");
  writeFileSync(join(cwd, "packages/old.ts"), "export {};");
  write("packages/new test.test.ts");
  write("packages/ignored.ts");
  mockSelection(1);
  const { status, stdout } = check();
  expect(status).toBe(0);
  const files = '"./packages/branch.ts" "./packages/new test.test.ts" "./packages/old.ts" "./packages/staged.tsx"';
  expect(stdout).toContain(`"--" ${files}\n`);
  expect(stdout).toContain(`"--findRelatedTests" ${files}\n`);
  expect(stdout).toMatch(/npm "run" "check:guards"[^]*npm "run" "typecheck"/);
  expect(check("--base", "HEAD").stdout).not.toContain("branch.ts");
});

test("clean and Markdown-only trees skip work, missing history fails", () => {
  expect(check().stdout).toContain("No changes");
  write("README.md");
  const { stdout } = check();
  expect(stdout).toContain("Only Markdown changed, and no check here reads it: README.md.");
  expect(stdout).not.toContain("check:guards");
  const missing = check("--base", "unknown");
  expect(missing.status).toBe(1);
  expect(missing.stderr).toContain("Fetch the base");
});

test.each([0, 100, 101])("runs up to 100 related tests and says when it leaves more to CI: %i", count => {
  write("packages/local.ts");
  mockSelection(count);
  const { status, stdout } = check();
  expect(stdout).toMatch(/check:guards.*docs:check.*eslint\.js.*typecheck.*lint:types/s);
  if (count > 100) {
    expect(status).toBe(2);
    expect(stdout).not.toContain("--runTestsByPath");
    expect(stdout).toContain("NOT RUN:\n  - 101 of 101 related test files. More than 100 is too many to run here");
    return;
  }
  expect(status).toBe(0);
  expect(stdout).not.toContain("NOT RUN");
  if (count) expect(stdout).toMatch(/lint:types.*--maxWorkers=2.*--workerIdleMemoryLimit=1GB.*--runTestsByPath.*test-99\.test\.ts/s);
  else expect(stdout).not.toContain("--runTestsByPath");
});

test("over the limit, the changed tests that are quick in CI still run", () => {
  write("tools/jest/durations.json", JSON.stringify({ "packages/slow.test.ts": 1000 }));
  land();
  const tests = ["packages/quick.test.ts", "packages/slow.test.ts"];
  for (const file of tests) write(file);
  mockSelection(100, ...tests);
  const { status, stdout } = check();
  expect(status).toBe(2);
  expect(stdout).toContain('"--runTestsByPath" "packages/quick.test.ts"\n');
  expect(stdout).toContain("101 of 102 related test files. More than 100 is too many");
  expect(stdout).toMatch(/NOT everything was checked: 101 test files are left to CI\.\n$/);
});

test.each([
  ["package.json", "The full tests, which package.json can affect."],
  ["packages/bim-cli/package.json", "The full tests"],
  ["package-lock.json", "The full tests"],
  ["jest.config.cjs", "The full tests"],
  ["tools/jest/setup.cjs", "The full tests"],
  ["packages/a/__mocks__/b.ts", "The full tests"],
  ["rename", "Whatever still uses packages/old.ts."],
  ["benchmarks/station-9/run.mts", "The Station 9 mutation tests, which need Python"],
  [".github/workflows/ci.yml", "Nothing here fully checks .github/workflows/ci.yml."],
  ["packages/a/data.json", "Nothing here fully checks"],
])("%s: runs what it can beside it, then says what is left to CI", (file, reason) => {
  write("packages/local.ts");
  if (file === "rename") renameSync(join(cwd, "packages/old.ts"), join(cwd, "packages/new.ts"));
  else write(file);
  mockSelection(1);
  const { status, stdout } = check();
  expect(status).toBe(2);
  expect(stdout.split("NOT RUN:")[1]).toContain(reason);
  expect(stdout).toMatch(/check:guards.*typecheck.*--runTestsByPath" "test-0\.test\.ts"/s);
});

test.each([
  ["docs/reference/topic.md", "docs:check"],
  ["llms.txt", "docs:check"],
  ["eslint-suppressions.json", '"lint"\n'],
  ["typed-lint-suppressions.json", "check-suppressions.mjs"],
  [".oxlintrc.json", "lint:types"],
  ["packages/tsconfig.json", "typecheck"],
])("%s has its own check, so nothing is left out", (file, command) => {
  write(file);
  const { status, stdout } = check();
  expect(status).toBe(0);
  expect(stdout).toContain(command);
  expect(stdout).not.toContain("NOT RUN");
});

test("changing 101 tests runs 100 of them", () => {
  const tests = Array.from({ length: 101 }, (_, i) => `packages/${i}.test.ts`);
  for (const file of tests) write(file);
  mockSelection(0, ...tests);
  const { status, stdout } = check();
  expect(status).toBe(2);
  expect(stdout).toContain("- 100 related test files\n\nNOT RUN:\n  - 1 of 101 related test files.");
});

test("a slow test is left to CI even when few are related", () => {
  write("tools/jest/durations.json", JSON.stringify({ "packages/slow.test.ts": 1000 }));
  land();
  write("packages/local.ts");
  mockSelection(1, "packages/slow.test.ts");
  const { status, stdout } = check();
  expect(status).toBe(2);
  expect(stdout).toContain("1 of 2 related test files. They are too slow to run here.");
});

test.each(["packages/a/old.test.ts", "GOVERNANCE.md"])("deleting %s is never a full pass", file => {
  write(file);
  land();
  rmSync(join(cwd, file));
  const { status, stdout } = check();
  expect(status).toBe(2);
  expect(stdout).toContain(`Whatever still uses ${file}.`);
});

test("tests that name a file run with it, and Markdown in a package gets the source guards", () => {
  write("packages/a/rules.test.ts", 'readFileSync("API.md"); fork("child.ts")');
  land();
  write("packages/a/NOTES.md");
  write("CHANGES.md");
  expect(check().stdout).toMatch(/check:guards[^]*Skipped, because no check here reads them:\n  - CHANGES\.md\n/);
  expect(check().stdout).not.toContain("--runTestsByPath");
  mockSelection(0);
  for (const file of ["packages/a/API.md", "packages/a/child.ts"]) {
    write(file);
    const { status, stdout } = check();
    expect(status).toBe(0);
    expect(stdout).toContain('"--runTestsByPath" "packages/a/rules.test.ts"\n');
    expect(stdout).toMatch(/CI also runs every test.*sign-offs.*\n\nDry run, so nothing was checked\./);
    rmSync(join(cwd, file));
  }
});

test("a changed script example runs, with the check of the generated copy", () => {
  write("packages/all.test.ts", "it.each(KIT_EXAMPLES)");
  git("add", ".");
  write("packages/bim-script/examples/slab-types.ts");
  mockSelection(1);
  const { stdout } = check();
  const args = stdout.split("\n").find(line => line.includes('"-t"'));
  expect(args).toMatch(/"--runTestsByPath" "packages\/all\.test\.ts"$/);
  const pattern = new RegExp(JSON.parse(args.match(/"-t" ("(?:[^"\\]|\\.)*")/)[1]));
  expect(pattern.test("examples: slab-types also runs on a new model")).toBe(true);
  expect(pattern.test("examples: two-slab-types also runs on a new model")).toBe(false);
  // The real tests still have the names this relies on.
  const root = join(__dirname, "../..");
  const real = execFileSync("git", ["grep", "-lE", String.raw`\.each\(KIT_EXAMPLES`, "--", "*.test.ts"], { cwd: root, encoding: "utf8" }).trim().split("\n");
  const source = real.map(file => readFileSync(join(root, file), "utf8")).join("\n");
  expect(source).toContain('"%s also runs on a new model');
  expect(source).toContain(' in the catalogue, with its source"');
});

test("a changed opt-in example still selects the suite that runs it when the generated copy reaches every test", () => {
  write("packages/all.test.ts", "it.each(KIT_EXAMPLES)");
  write("packages/pinned.test.ts", 'run(OPT_IN_EXAMPLE_SOURCES["fixture-door-label"])');
  write("packages/other.test.ts", 'run(OPT_IN_EXAMPLE_SOURCES["other"])');
  land();
  write("packages/bim-script/examples/opt-in/fixture-door-label.ts");
  write("packages/bim-script/src/examples.generated.ts");
  mockSelection(101, "packages/pinned.test.ts", "packages/other.test.ts");
  const { status, stdout } = check();
  expect(status).toBe(2);
  expect(stdout).toContain('"--runTestsByPath" "packages/pinned.test.ts"');
  expect(stdout).toContain('102 of 103 related test files');
  expect(stdout).not.toContain('"--runTestsByPath" "packages/other.test.ts"');
});

test("an opt-in example without an execution test is not a full pass", () => {
  write("packages/all.test.ts", "it.each(KIT_EXAMPLES)");
  write("packages/other.test.ts", "run(OPT_IN_EXAMPLE_SOURCES.uncoveredSuffix)");
  land();
  write("packages/bim-script/examples/opt-in/uncovered.ts");
  mockSelection(0);
  const { status, stdout } = check();
  expect(status).toBe(2);
  expect(stdout.split("NOT RUN:")[1]).toContain("uncovered.ts");
});

test("opt-in scripts can also be imported or read as properties", () => {
  write("packages/all.test.ts", "it.each(KIT_EXAMPLES)");
  write("packages/pinned.test.ts", 'run(OPT_IN_EXAMPLE_SOURCES.fixture); import("../examples/opt-in/fixture-extra")');
  land();
  write("packages/bim-script/examples/opt-in/fixture.ts");
  write("packages/bim-script/examples/opt-in/fixture-extra.ts");
  mockSelection(0);
  const { status, stdout } = check();
  expect(status).toBe(0);
  expect(stdout).toContain('"--runTestsByPath" "packages/pinned.test.ts"');
  expect(stdout).toContain("- 1 related test file");
});

test("example names are literal in the Jest filter", () => {
  write("packages/all.test.ts", "it.each(KIT_EXAMPLES)");
  land();
  write("packages/bim-script/examples/steel.v2.ts");
  mockSelection(0);
  const { stdout } = check();
  const pattern = new RegExp(JSON.parse(stdout.match(/"-t" ("(?:[^"\\]|\\.)*")/)[1]));
  expect(pattern.test("examples: steel.v2 also runs on a new model")).toBe(true);
  expect(pattern.test("examples: steel-v2 also runs on a new model")).toBe(false);
});

test("every quick check runs despite a failure, then the tests don't", () => {
  write("packages/local.ts");
  mockSelection(1);
  const npm = join(cwd, "node_modules/npm.js");
  write("node_modules/npm.js", 'process.exit(process.argv.includes("typecheck") ? 1 : 0)');
  for (const file of ["node_modules/eslint/bin/eslint.js", "node_modules/tsx/dist/cli.mjs"]) write(file, "");
  // Git ignores these, so they aren't changes.
  writeFileSync(join(cwd, ".git/info/exclude"), "scripts/\neslint/\n");
  for (const file of ["scripts/check-lockfiles.mjs", "eslint/check-suppressions.mjs", "eslint/plugins/mutinybim-oss-boundary-licenses.mjs"]) write(file, "");
  const broken = start(npm);
  expect(broken.status).toBe(1);
  expect(broken.stdout).toContain("- type-aware lint\n\nFAILED:\n  - types\n\nNOT RUN:\n  - 1 related test file, because a check above failed.");
  write("packages/bim-script/examples/slab-types.ts");
  mockSelection(0);
  expect(start(npm).stdout).toContain("NOT RUN:\n  - The script examples, because a check above failed.\n\n");
  rmSync(join(cwd, "packages/bim-script"), { recursive: true });
  mockSelection(1);
  write("node_modules/npm.js", "");
  const working = start(npm);
  expect(working.status).toBe(0);
  expect(working.stdout).toMatch(/Passed:[^]*- 1 related test file\n\nCI also runs[^\n]*\n\nNothing failed\. Tests that find files/);
  write("package.json");
  expect(start(npm, "--strict").status).toBe(2);
  const partial = start(npm);
  expect(partial.status).toBe(0);
  expect(partial.stdout).toMatch(/\nNothing failed\. NOT everything was checked: everything under NOT RUN is left to CI\.\n$/);
});

test("source guards that already ran aren't counted as left to CI", () => {
  write("scripts/check-guards.mjs", 'const guards = ["packages/guard.test.ts"];');
  land();
  write("packages/local.ts");
  mockSelection(100, "packages/guard.test.ts");
  const { status, stdout } = check();
  expect(status).toBe(0);
  expect(stdout).toContain("- 100 related test files\n");
});

test("the summary survives when Jest can't list tests", () => {
  write("packages/local.ts");
  write("node_modules/jest/bin/jest.js", "process.exit(1)");
  const { status, stdout } = check();
  expect(status).toBe(1);
  expect(stdout).toMatch(/- type-aware lint\n\nFAILED:\n  - finding the related tests\n\nNOT RUN:\n  - The related tests, because they couldn't be found\./);
});
