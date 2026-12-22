// Quick local feedback. Says what it left to CI, which runs the complete checks.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { sep } from "node:path";
import { parseArgs } from "node:util";
import { branchBase } from "./branch-base.mjs";

const { values: { base, "dry-run": dryRun, strict } } = parseArgs({
  options: {
    base: { type: "string" },
    "dry-run": { type: "boolean" },
    strict: { type: "boolean" }, // Exit 2 instead of 0 when something is left to CI.
  },
});

const suiteLimit = 100;
// Also a limit, in CI's seconds per test file added up. Two workers take about half as long.
const secondsLimit = 360;
const jest = ["node_modules/jest/bin/jest.js", "--maxWorkers=2", "--workerIdleMemoryLimit=1GB"];

const capture = { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 };

function git(...args) {
  return execFileSync("git", args, capture);
}

function changedFiles() {
  let ancestor;
  try {
    ancestor = branchBase(base);
  } catch (error) {
    throw new Error(`${error.message}\nOr pass a base: npm run check:changed -- --base <ref>`);
  }
  // Compare the final on-disk contents. Expose the old side of renames as
  // a deletion because Jest can only trace imports in the current tree.
  const tracked = git("diff", "--name-only", "--no-renames", "-z", ancestor, "--");
  const added = git("ls-files", "--others", "--exclude-standard", "-z");
  return [...new Set((tracked + added).split("\0").filter(Boolean))].sort();
}

function show(...args) {
  const [tool, ...inputs] = args;
  console.log(tool === process.env.npm_execpath ? "npm" : tool, ...inputs.map(arg => JSON.stringify(arg)));
}

const passed = [];
const failed = [];
const notRun = [];
const skipped = [];
let testsLeft = 0;

function run(name, ...args) {
  show(...args);
  if (dryRun) return passed.push(name);
  const { error, status } = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (error) console.error(error.message);
  (status === 0 ? passed : failed).push(name);
}

const isTest = file => /\.(test|spec)\.[jt]sx?$/.test(file);
const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

// These reach every test, so imports can't narrow them down.
const reachesEveryTest = file => /(^|\/)(package(-lock)?\.json|\.npmrc|__mocks__\/.*)$/.test(file) || file === "jest.config.cjs"
  || (file.startsWith("tools/jest/") && !isTest(file) && file !== "tools/jest/durations.json");

// Checks that always run cover all of these.
const hasOwnCheck = file => file.startsWith("docs/reference/") || file === "llms.txt" // docs:check
  || /^(eslint-suppressions|typed-lint-suppressions|\.oxlintrc)\.json$/.test(file) // check-suppressions and lint
  || /^(packages\/tsconfig[^/]*|(services|apps)\/[^/]+\/tsconfig)\.json$/.test(file); // typecheck

const changesLint = file => /^(eslint\/|eslint\.config\.|eslint-suppressions\.json$|package(-lock)?\.json$)/.test(file);
const isCode = file => /\.[cm]?[jt]sx?$/.test(file);

/** Files that match. Git exits 1 when there are none. */
function gitGrep(...args) {
  const { error, status, stdout, stderr } = spawnSync("git", ["grep", "-lz", "--untracked", ...args], capture);
  if (error || status > 1) throw error ?? new Error(stderr);
  return stdout.split("\0").filter(isTest);
}

/** Tests that name one of these files. They may read it or start it, which imports don't show. */
function testsNaming(files) {
  const names = new Set(files.map(file => file.split("/").pop()));
  return gitGrep("-F", ...[...names].flatMap(name => ["-e", name]), "--", "*.test.*", "*.spec.*");
}

function relatedSuites(code) {
  const args = [...jest, "--listTests", "--json", "--no-forceExit", "--findRelatedTests", ...code];
  show(...args);
  const root = `${process.cwd()}${sep}`;
  return JSON.parse(execFileSync(process.execPath, args, capture)).map(file => file.replace(root, "").split(sep).join("/"));
}

/** As many tests as the limits allow, those quickest in CI first. */
function quickest(tests) {
  const file = "tools/jest/durations.json";
  const known = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const seconds = test => known[test] ?? 1.4; // As in tools/jest/sequencer.cjs.
  let left = secondsLimit;
  return tests.sort((a, b) => seconds(a) - seconds(b)).slice(0, suiteLimit).filter(test => (left -= seconds(test)) >= 0);
}

const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Opt-in scripts run in their add-on's tests, outside the ordinary example catalogue. */
function optInSuites(examples) {
  const suites = new Set();
  const changed = examples.filter(file => file.startsWith("packages/bim-script/examples/opt-in/") && existsSync(file));
  if (!changed.length) return suites;
  // Search once even if every example changed. Match the script key or import, not a similarly named script.
  const candidates = gitGrep("-F", "-e", "OPT_IN_EXAMPLE_SOURCES", "-e", "/examples/opt-in/", "--", "*.test.*", "*.spec.*")
    .map(test => [test, readFileSync(test, "utf8")]);
  for (const file of changed) {
    const name = literal(file.split("/").pop().slice(0, -3));
    const lookup = String.raw`\bOPT_IN_EXAMPLE_SOURCES(?:\.${name}(?![\w$])|\[\s*["']${name}["']\s*\])`;
    const direct = new RegExp(String.raw`${lookup}|/examples/opt-in/${name}(?:\.ts)?["']`);
    const tests = candidates.filter(([, source]) => direct.test(source));
    if (!tests.length) notRun.push(`Running ${file} on a model with its add-on. No test refers to it directly.`);
    for (const [test] of tests) suites.add(test);
  }
  return suites;
}

/** Checks the generated copy of the script examples, and runs the changed ones. */
function checkExamples(names) {
  const tests = gitGrep("-E", "-e", String.raw`\.each\(KIT_EXAMPLES`, "--", "*.test.ts");
  if (!tests.length) return notRun.push("The changed script examples: no test runs every example any more. Update scripts/check-changed.mjs.");
  const changed = names.length ? String.raw`|(?<![\w-])(${names.map(literal).join("|")})(?![\w-])` : "";
  run(`script examples (${names.join(", ") || "generated copy"})`, ...jest, "-t", `with its source${changed}`, "--runTestsByPath", ...tests);
}

const alsoInCI = "CI also runs every test, and checks builds, sign-offs, proof-pack commits and speed.";

function summarize() {
  const list = (title, items) => items.length && console.log(`\n${title}\n${items.map(item => `  - ${item}`).join("\n")}`);
  console.log(`\n${"=".repeat(60)}`);
  list(dryRun ? "Would run:" : "Passed:", passed);
  list("FAILED:", failed);
  list("Skipped, because no check here reads them:", skipped);
  list("NOT RUN:", notRun);
  console.log(`\n${alsoInCI}`);
  const nothing = dryRun ? "Dry run, so nothing was checked." : "Nothing failed.";
  if (failed.length) {
    process.exitCode = 1;
    console.log("\nFix the failures above, then run this again.");
  } else if (notRun.length) {
    if (strict) process.exitCode = 2;
    const what = testsLeft && notRun.length === 1 ? `${testsLeft.toLocaleString("en-US")} test file${testsLeft === 1 ? " is" : "s are"}` : "everything under NOT RUN is";
    console.log(`\n${nothing} NOT everything was checked: ${what} left to CI.`);
  } else {
    console.log(`\n${nothing} Tests that find files at run time can still be missed.`);
  }
}

function main() {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Run this command with npm run check:changed.");
  const files = changedFiles();
  const checked = files.filter(file => {
    // Source guards and tests read Markdown in packages. Links to a deleted page can break the docs site.
    if (!/\.md$/i.test(file) || file.startsWith("packages/") || hasOwnCheck(file) || !existsSync(file)) return true;
    // Every folder has a README, and tests only read those of packages.
    if (!file.endsWith("README.md") && testsNaming([file]).length) return true;
    skipped.push(file);
    return false;
  });
  if (!checked.length) {
    console.log(files.length ? `Only Markdown changed, and no check here reads it: ${skipped.join(", ")}. CI builds the docs site. ${alsoInCI}` : "No changes.");
    return;
  }

  const code = checked.filter(file => isCode(file) && existsSync(file));
  const everyTest = checked.filter(reachesEveryTest);
  const other = checked.filter(file => !everyTest.includes(file) && !hasOwnCheck(file));
  const gone = other.filter(file => !existsSync(file));
  const unknown = other.filter(file => !gone.includes(file) && !isCode(file) && !/\.md$/i.test(file));
  if (everyTest.length) notRun.push(`The full tests, which ${everyTest.join(", ")} can affect.`);
  if (gone.length) notRun.push(`Whatever still uses ${gone.join(", ")}. Nothing can be traced from a deleted or renamed file.`);
  if (unknown.length) notRun.push(`Nothing here fully checks ${unknown.join(", ")}.`);

  if (other.some(file => file.startsWith("benchmarks/"))) notRun.push("The Station 9 mutation tests, which need Python: python3 benchmarks/station-9/test-mutations.py");

  console.log(`Checking ${plural(checked.length, "changed file")}.`);
  // Each reads the whole repo and takes seconds. Together they take about a minute.
  run("source guards", npm, "run", "check:guards");
  run("generated docs", npm, "run", "docs:check");
  run("lockfiles", "scripts/check-lockfiles.mjs");
  run("lint allowances", "eslint/check-suppressions.mjs", ...(base ? [git("merge-base", "--", base, "HEAD").trim()] : []));
  run("dependency licenses", npm, "run", "licenses");
  run("package licenses", "eslint/plugins/mutinybim-oss-boundary-licenses.mjs");
  run("Station 9 benchmark, fast tier", "node_modules/tsx/dist/cli.mjs", "benchmarks/station-9/run.mts", "--ci");
  if (checked.some(changesLint)) run("ESLint, whole repo", npm, "run", "lint");
  if (code.length) run("ESLint, changed files", "node_modules/eslint/bin/eslint.js", "--", ...code.map(file => `./${file}`));
  run("types", npm, "run", "typecheck");
  run("type-aware lint", npm, "run", "lint:types");

  // Jest selects these tests too, because its config can replace a slow one.
  const inputs = [...new Set([...code, ...testsNaming(checked)])];
  const guards = existsSync("scripts/check-guards.mjs") ? readFileSync("scripts/check-guards.mjs", "utf8") : "";
  const examples = files.filter(file => /^packages\/bim-script\/(examples\/.*\.ts|src\/examples\.generated\.ts)$/.test(file));
  const optIn = optInSuites(examples);
  const traced = inputs.length ? relatedSuites(inputs.map(file => `./${file}`)) : [];
  const related = [...new Set([...traced, ...optIn])].filter(test => !guards.includes(`"${test}"`));
  if (failed.length) {
    if (examples.length) notRun.push("The script examples, because a check above failed.");
    if (related.length) notRun.push(`${plural(related.length, "related test file")}, because a check above failed.`);
    return summarize();
  }
  if (examples.length) {
    checkExamples(examples.filter(file => /\/examples\/[^/]+$/.test(file) && existsSync(file)).map(file => file.split("/").pop().slice(0, -3)));
  }
  const over = related.length > suiteLimit;
  const suites = quickest(related.filter(test => !over || files.includes(test) || optIn.has(test)));
  const left = related.length - suites.length;
  if (left) {
    testsLeft = left;
    const why = over ? `More than ${suiteLimit} is too many to run here, so only quick changed tests and direct opt-in example tests are considered.` : "They are too slow to run here.";
    notRun.push(`${left} of ${plural(related.length, "related test file")}. ${why}`);
  }
  if (suites.length) run(plural(suites.length, "related test file"), ...jest, "--runTestsByPath", ...suites);
  else if (!left) console.log("No test imports or names these files.");
  summarize();
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
  if (passed.length || failed.length) {
    failed.push("finding the related tests");
    notRun.push("The related tests, because they couldn't be found.");
    summarize();
  }
}
