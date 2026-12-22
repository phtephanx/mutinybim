/** @jest-environment node */
// @mutinybim-bare-kernel — Git fixtures need no model or add-ons.
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { devNull, tmpdir } = require("node:os");
const { join, resolve } = require("node:path");

const MAIN = "https://github.com/permitzip/mutinybim.git";
const FORK = "https://github.com/someone/mutinybim.git";
const COUNTS = "typed-lint-suppressions.json";

// Never inherit a caller's worktree, index or hooks in a disposable repo.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
Object.assign(env, { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1", npm_execpath: "npm" });
let root;
let cwd;
let old;
let current;
const run = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
const setRef = (remote, commit) => run("update-ref", `refs/remotes/${remote}/main`, commit);
const allow = count => writeFileSync(join(cwd, COUNTS), JSON.stringify({ "a.ts": { unsafe: { count } } }));
const node = (script, ...args) => spawnSync(process.execPath, [resolve(script), ...args], { cwd, env, encoding: "utf8" });
const suppressions = (...args) => node("eslint/check-suppressions.mjs", ...args);
const changed = (...args) => node("scripts/check-changed.mjs", "--dry-run", ...args);

/** Commits the way GitHub's merge queue does on main. */
function land(subject) {
  run("add", ".");
  execFileSync("git", ["commit", "-qm", subject], { cwd, env: { ...env, GIT_COMMITTER_NAME: "GitHub", GIT_COMMITTER_EMAIL: "noreply@github.com" } });
  return run("rev-parse", "HEAD");
}

function bothRefuse(...messages) {
  for (const { status, stderr } of [suppressions(), changed()]) {
    expect(status).toBe(1);
    for (const message of messages) expect(stderr).toContain(message);
  }
}

/** One more allowance than main has: the first check must fail, the second must see only that file. */
function bothUse(name, commit) {
  const line = `Comparing with ${name} at merge base ${run("rev-parse", "--short", commit)}`;
  allow(2);
  const counts = suppressions();
  expect(counts.stdout).toContain(line);
  expect(counts.stderr).toContain("a.ts: unsafe suppressions grew from 1 to 2");
  expect(counts.status).toBe(1);
  const scope = changed();
  expect(scope.stdout).toContain(line);
  expect(scope.stdout).toContain("Checking 1 changed file.");
}

// main: old, then current, which adds the counts file and a manifest. The branch starts at current.
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "branch-base-"));
  cwd = join(root, "work");
  mkdirSync(cwd);
  run("init", "-q", "-b", "main");
  run("config", "user.name", "Test");
  run("config", "user.email", "test@example.invalid");
  writeFileSync(join(cwd, "README.md"), "Start");
  old = land("Start (#1)");
  allow(1);
  writeFileSync(join(cwd, "package.json"), "{}");
  current = land("Count unsafe values (#2)");
  run("switch", "-qc", "topic");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

test("a stale fork is ignored when another remote is the main repository", () => {
  run("remote", "add", "origin", FORK);
  run("remote", "add", "upstream", MAIN);
  setRef("origin", old);
  setRef("upstream", current);
  bothUse("upstream/main", current);
});

test("a fork alone is refused, stale or not", () => {
  run("remote", "add", "origin", FORK);
  allow(2);
  for (const commit of [old, current]) {
    setRef("origin", commit);
    bothRefuse("No remote points at permitzip/mutinybim", "git remote add upstream", "git fetch upstream");
  }
  run("remote", "add", "upstream", FORK);
  bothRefuse("git remote add mutinybim https", "git fetch mutinybim");
  // Offline, a base you know still works.
  expect(suppressions(current).stderr).toContain("grew from 1 to 2");
  expect(changed("--base", current).stdout).toContain(`Comparing with ${current} at merge base`);
});

test("a main older than the branch is refused, however the newer commits arrived", () => {
  run("remote", "add", "origin", FORK);
  run("remote", "add", "upstream", MAIN);
  setRef("origin", current);
  setRef("upstream", old);
  allow(2);
  const message = ["upstream/main is out of date", '"Count unsafe values (#2)"', "Run git fetch upstream +main:refs/remotes/upstream/main"];
  bothRefuse(...message);
  // GitHub's "Update branch" button merges main into an older branch.
  run("checkout", "-q", "--", COUNTS);
  run("switch", "-qc", "updated", old);
  run("commit", "-q", "--allow-empty", "-m", "Mine");
  run("merge", "-q", "--no-edit", current);
  bothRefuse(...message);
});

test("an old main is fine for a branch cut from it", () => {
  run("remote", "add", "origin", MAIN);
  setRef("origin", current);
  run("switch", "-q", "main");
  writeFileSync(join(cwd, "package.json"), "[]");
  land("Later (#3)");
  run("switch", "-q", "topic");
  bothUse("origin/main", current);
  setRef("origin", "main");
  bothUse("origin/main", current);
});

test("a security fix merged without a PR number is on main too", () => {
  run("remote", "add", "origin", MAIN);
  writeFileSync(join(cwd, "package.json"), "[]");
  const fix = land("Merge commit from fork");
  setRef("origin", current);
  bothRefuse("origin/main is out of date");
  setRef("origin", fix);
  bothUse("origin/main", fix);
});

test("your own commits on the fork's main count as yours", () => {
  run("remote", "add", "origin", FORK);
  run("remote", "add", "upstream", MAIN);
  setRef("upstream", current);
  allow(2);
  run("commit", "-qam", "Mine");
  setRef("origin", "HEAD");
  bothUse("upstream/main", current);
});

test("a fork's main left behind by a changed remote URL is refused", () => {
  run("remote", "add", "origin", FORK);
  allow(2);
  run("commit", "-qam", "Mine");
  setRef("origin", "HEAD");
  run("remote", "set-url", "origin", MAIN);
  bothRefuse('"Mine", which isn\'t a merged pull request', "Run git fetch origin +main:refs/remotes/origin/main");
});

test("a main that was never fetched is refused, even if a local branch has its name", () => {
  run("remote", "add", "origin", FORK);
  run("remote", "add", "upstream", MAIN);
  setRef("origin", current);
  run("branch", "upstream/main", old);
  bothRefuse("upstream/main is missing. Run git fetch upstream");
});

test("a shallow clone uses the base it has and refuses when it was cut off", () => {
  const full = cwd;
  run("commit", "-q", "--allow-empty", "-m", "Mine");
  cwd = join(root, "shallow");
  const clone = depth => execFileSync("git", ["clone", "-q", "--depth", depth, "--no-single-branch", "--branch", "topic", `file://${full}`, cwd], { env });
  clone("2");
  run("remote", "set-url", "origin", MAIN);
  bothUse("origin/main", current);
  rmSync(cwd, { recursive: true, force: true });
  clone("1");
  run("remote", "set-url", "origin", FORK);
  run("remote", "add", "upstream", MAIN);
  setRef("upstream", run("rev-parse", "origin/main"));
  bothRefuse("This clone is shallow", "Run git fetch --unshallow origin. If that isn't enough, run git fetch --unshallow upstream");
});

test.each([
  ["git@github.com:permitzip/mutinybim.git", true],
  ["ssh://git@github.com/permitzip/mutinybim", true],
  ["work-alias:PermitZip/MutinyBIM.git", true],
  ["https://token@github.com/permitzip/mutinybim/", true],
  ["https://github.com/permitzip/mutinybim-docs.git", false],
  ["https://github.com/notpermitzip/mutinybim.git", false],
  ["/home/someone/permitzip/mutinybim", false],
  ["file:///home/someone/permitzip/mutinybim", false],
])("%s is the main repository: %s", (url, isMain) => {
  run("remote", "add", "origin", url);
  setRef("origin", current);
  expect(suppressions().status).toBe(isMain ? 0 : 1);
});

test("a stale duplicate remote does not hide the same repository's fetched main", () => {
  run("remote", "add", "archive", MAIN);
  run("remote", "add", "upstream", MAIN);
  setRef("archive", old);
  setRef("upstream", current);
  bothUse("upstream/main", current);
});

test("a nested path with the same suffix is not the main repository", () => {
  run("remote", "add", "origin", "https://github.com/fork/permitzip/mutinybim.git");
  setRef("origin", current);
  bothRefuse("No remote points at permitzip/mutinybim");
});

test("two unrelated tips for main need a refresh or an explicit base", () => {
  run("remote", "add", "origin", MAIN);
  run("remote", "add", "upstream", MAIN);
  setRef("origin", current);
  run("switch", "-qc", "other", old);
  writeFileSync(join(cwd, "README.md"), "Other");
  setRef("upstream", land("Other (#2)"));
  run("switch", "-q", "topic");
  bothRefuse("main disagree", "git fetch origin", "git fetch upstream");
  expect(suppressions(current).status).toBe(0);
});
