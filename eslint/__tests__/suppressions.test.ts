/** @jest-environment node */
// @mutinybim-bare-kernel
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

it("allows the initial baseline and decreases but rejects growth per file and rule", () => {
  const cwd = mkdtempSync(join(tmpdir(), "lint-baseline-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const check = (...args: string[]) => spawnSync(process.execPath,
    [resolve("eslint/check-suppressions.mjs"), ...args], { cwd, encoding: "utf8" });
  const save = (counts: Record<string, Record<string, { count: number }>>) =>
    writeFileSync(join(cwd, "eslint-suppressions.json"), JSON.stringify(counts));
  try {
    git("init", "-q");
    git("config", "user.name", "Lint test");
    git("config", "user.email", "noreply@github.com");
    git("remote", "add", "origin", "https://github.com/permitzip/mutinybim.git");
    const empty = git("write-tree");
    save({ "a.ts": { "no-restricted-syntax": { count: 2 } } });
    expect(check(empty)).toMatchObject({ status: 0, stdout: expect.stringContaining("eslint-suppressions.json: not compared") });
    git("add", "eslint-suppressions.json");
    const base = git("write-tree");
    const start = git("commit-tree", base, "-m", "Initial allowances (#1)");
    git("update-ref", "HEAD", start);
    expect(check().stderr).toContain("origin/main is missing. Run git fetch origin");
    save({});
    git("add", "eslint-suppressions.json");
    const pruned = git("commit-tree", git("write-tree"), "-p", start, "-m", "Prune on main");
    git("update-ref", "refs/remotes/origin/main", pruned);
    save({ "a.ts": { "no-restricted-syntax": { count: 2 } } });
    expect(check(pruned).status).toBe(1);
    // Main can lower its counts after the branch was cut.
    expect(check().status).toBe(0);
    expect(check(base).status).toBe(0);
    save({ "a.ts": { "no-restricted-syntax": { count: 1 } } });
    expect(check(base).status).toBe(0);
    save({
      "a.ts": { "no-restricted-syntax": { count: 3 }, "@typescript-eslint/no-non-null-assertion": { count: 1 } },
      "b.ts": { "no-restricted-syntax": { count: 1 } },
    });
    expect(check().status).toBe(1);
    const result = check(base);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("a.ts: no-restricted-syntax suppressions grew from 2 to 3");
    expect(result.stderr).toContain("a.ts: @typescript-eslint/no-non-null-assertion suppressions grew from 0 to 1");
    expect(result.stderr).toContain("b.ts: no-restricted-syntax suppressions grew from 0 to 1");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

it("records a new rule's first counts, then holds them, even after they reach zero", () => {
  const cwd = mkdtempSync(join(tmpdir(), "lint-new-rule-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const check = (base: string) => spawnSync(process.execPath, [resolve("eslint/check-suppressions.mjs"), base], { cwd, encoding: "utf8" });
  const save = (rules: string[], counts: Record<string, Record<string, { count: number }>>) => {
    writeFileSync(join(cwd, "eslint.config.mjs"), `export default [{ rules: { ${rules.map((r) => `"${r}": "error"`).join(", ")} } }];`);
    writeFileSync(join(cwd, "eslint-suppressions.json"), JSON.stringify(counts));
  };
  const tree = () => { git("add", "."); return git("write-tree"); };
  try {
    git("init", "-q");
    save(["old"], { "a.ts": { inherited: { count: 1 } } });
    const before = tree();
    save(["old", "inherited"], { "a.ts": { inherited: { count: 2 }, unlisted: { count: 1 } } });
    const growth = check(before);
    expect(growth.stderr).toContain("a.ts: inherited suppressions grew from 1 to 2");
    expect(growth.stderr).toContain("a.ts: unlisted suppressions grew from 0 to 1");
    save(["old", "new"], { "a.ts": { new: { count: 2 } } });
    expect(check(before).status).toBe(0);
    save(["old", "new"], { "a.ts": { new: { count: 2 }, old: { count: 1 } } });
    expect(check(before).stderr).toContain("a.ts: old suppressions grew from 0 to 1");
    save(["old", "new"], {});
    const paidOff = tree();
    save(["old", "new"], { "a.ts": { new: { count: 1 } } });
    expect(check(paidOff).stderr).toContain("a.ts: new suppressions grew from 0 to 1");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

it("holds type-aware allowances and rules to the base too", () => {
  const cwd = mkdtempSync(join(tmpdir(), "typed-baseline-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const save = (rules: string[], counts: Record<string, Record<string, { count: number }>>) => {
    writeFileSync(join(cwd, ".oxlintrc.json"), JSON.stringify({ rules: Object.fromEntries(rules.map((rule) => [rule, "error"])) }));
    writeFileSync(join(cwd, "typed-lint-suppressions.json"), JSON.stringify(counts));
  };
  const check = (base: string) => spawnSync(process.execPath, [resolve("eslint/check-suppressions.mjs"), base], { cwd, encoding: "utf8" });
  try {
    git("init", "-q");
    const empty = git("write-tree");
    writeFileSync(join(cwd, "eslint.config.mjs"), "export default [];");
    for (const count of ["pending", null, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      writeFileSync(join(cwd, "typed-lint-suppressions.json"), JSON.stringify({ "a.ts": { unsafe: { count } } }));
      expect(check(empty)).toMatchObject({ status: 1, stderr: expect.stringContaining("a.ts needs a nonnegative integer count") });
    }
    save(["unsafe", "fixed"], { "a.ts": { unsafe: { count: 2 } } });
    expect(check(empty).status).toBe(0);
    git("add", ".");
    const base = git("write-tree");
    save(["unsafe", "fixed", "promise"], { "a.ts": { unsafe: { count: 1 } } });
    expect(check(base).status).toBe(0);
    // Enabling the same rule in ESLint must not reopen its typed allowance.
    writeFileSync(join(cwd, "eslint.config.mjs"), 'export default [{ rules: { "fixed": "error" } }];');
    save(["unsafe", "fixed"], { "a.ts": { unsafe: { count: 3 }, fixed: { count: 1 } } });
    const result = check(base);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("a.ts: unsafe suppressions grew from 2 to 3");
    expect(result.stderr).toContain("a.ts: fixed suppressions grew from 0 to 1");
    save(["unsafe"], { "a.ts": { unsafe: { count: 1 } } });
    expect(check(base)).toMatchObject({ status: 1, stderr: expect.stringContaining(".oxlintrc.json: fixed was removed") });
    // Without the counts, the rules still have to stay.
    save([], {});
    rmSync(join(cwd, "typed-lint-suppressions.json"));
    expect(check(base)).toMatchObject({ status: 1, stderr: expect.stringContaining(".oxlintrc.json: unsafe was removed") });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

it("lets rule exceptions shrink but rejects swapping one unchecked rule for another", () => {
  const cwd = mkdtempSync(join(tmpdir(), "rule-exceptions-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const check = (base: string) => spawnSync(process.execPath, [resolve("eslint/check-suppressions.mjs"), base], { cwd, encoding: "utf8" });
  const save = (rules: Record<string, string>) => writeFileSync(join(cwd, "tools/jest/rule-exceptions.json"), JSON.stringify(rules));
  try {
    git("init", "-q");
    mkdirSync(join(cwd, "tools/jest"), { recursive: true });
    save({ old: "No example yet" });
    expect(check(git("write-tree")).status).toBe(0);
    git("add", ".");
    const base = git("write-tree");
    expect(check(base).status).toBe(0);
    save({});
    expect(check(base).status).toBe(0);
    save({ replacement: "No example yet" });
    expect(check(base)).toMatchObject({ status: 1, stderr: expect.stringContaining("add a failing model for replacement") });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
