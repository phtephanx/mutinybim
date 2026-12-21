/** @jest-environment node */
// @mutinybim-bare-kernel
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    git("config", "user.email", "lint@example.invalid");
    const empty = git("write-tree");
    save({ "a.ts": { "no-restricted-syntax": { count: 2 } } });
    expect(check(empty).status).toBe(0);
    git("add", "eslint-suppressions.json");
    const base = git("write-tree");
    const start = git("commit-tree", base, "-m", "Initial allowances");
    git("update-ref", "HEAD", start);
    expect(check().stderr).toContain("Fetch origin/main");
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
