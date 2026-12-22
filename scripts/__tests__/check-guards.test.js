/** @jest-environment node */
// @mutinybim-bare-kernel — File fixtures need no model or add-ons.
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { devNull, tmpdir } = require("node:os");
const { dirname, join } = require("node:path");

const script = require.resolve("../check-guards.mjs");
const guards = [...readFileSync(script, "utf8").matchAll(/^ {2}"(.+)",$/gm)].map(match => match[1]);
// Never inherit a caller's worktree, index or hooks in a disposable repo.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
env.GIT_CONFIG_GLOBAL = devNull;
env.GIT_CONFIG_NOSYSTEM = "1";
const readsFiles = 'import { readFileSync } from "node:fs";\nreadFileSync("source.ts");\n';
let cwd;
const write = (name, text) => {
  mkdirSync(join(cwd, dirname(name)), { recursive: true });
  writeFileSync(join(cwd, name), text);
};
const check = (...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env });

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "check-guards-"));
  execFileSync("git", ["init", "-q"], { cwd, env });
  write(".gitignore", "node_modules/\n");
  for (const file of guards) write(file, readsFiles);
  write("node_modules/jest/bin/jest.js", "console.log(process.argv.slice(2).join('\\n')); process.exitCode = 3;");
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

test("runs every listed check, passes options on and keeps Jest's exit code", () => {
  const { status, stdout } = check("--json");
  expect(status).toBe(3);
  expect(stdout.trim().split("\n").slice(-guards.length - 2)).toEqual(["--json", "--runTestsByPath", ...guards]);
  expect(guards.length).toBeGreaterThan(30);
});

test("names new tests that only read files, and no others", () => {
  const tests = "packages/a/__tests__";
  write(`${tests}/git.ts`, 'import "node:child_process";\nexport * from "node:path";');
  write(`${tests}/scan.ts`, `${readsFiles}export const found = [];`);
  write(`${tests}/product.ts`, 'import "@permitzip/bim-kernel";');
  write(`${tests}/reads.test.ts`, `import type { A } from "../src";\nimport { join } from "./git";\n${readsFiles}join("a");`);
  write(`${tests}/reads-in-helper.test.ts`, 'import { found } from "./scan";\nexpect(found).toEqual([]);');
  write(`${tests}/reads-nothing.test.ts`, 'import { join } from "node:path";\njoin("a");');
  write(`${tests}/loads-product.test.ts`, `import { a } from "../src";\n${readsFiles}a();`);
  write(`${tests}/loads-product-in-helper.test.ts`, `import "./product";\n${readsFiles}`);
  write(`${tests}/starts-process.test.ts`, `import { spawnSync } from "node:child_process";\n${readsFiles}spawnSync("node");`);
  write(`${tests}/makes-files.test.ts`, `import { mkdtempSync } from "node:fs";\n${readsFiles}mkdtempSync("a");`);
  const { status, stdout, stderr } = check();
  expect(status).toBe(1);
  expect(stdout).toBe("");
  // CI's report picks out lines with "Error".
  expect(stderr.match(/^Error: \S+/gm)).toEqual([`Error: ${tests}/reads-in-helper.test.ts`, `Error: ${tests}/reads.test.ts`]);
});

test("fails when a listed check is gone", () => {
  rmSync(join(cwd, guards[0]));
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain(guards[0]);
  expect(stderr).not.toContain(guards[1]);
});
