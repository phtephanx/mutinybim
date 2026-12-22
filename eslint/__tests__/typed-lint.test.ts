/** @jest-environment node */
// @mutinybim-bare-kernel
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const BASELINE = "typed-lint-suppressions.json";
const RULE = "@typescript-eslint/no-unsafe-assignment";
const CLEAN = "packages/bim-clean/src/index.ts";
const DEBT = "packages/bim-debt/src/index.ts";
const UNSAFE = "export const first: string = JSON.parse('1');\n";
const SECOND = "export const second: string = JSON.parse('2');\n";

let cwd: string;
const write = (file: string, text: string) => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
};
const lint = (args: string[] = [], env: Record<string, string> = {}) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["eslint/typed-lint.mjs", ...args], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  return { status, text: stdout + stderr };
};
const allowances = (): unknown => JSON.parse(readFileSync(join(cwd, BASELINE), "utf8"));
const oneAllowed = { [DEBT]: { [RULE]: { count: 1 } } };

// A small checkout with this repository's own lint setup and one old finding.
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "typed-lint-"));
  execFileSync("git", ["init", "-q"], { cwd });
  cpSync("eslint", join(cwd, "eslint"), { recursive: true });
  symlinkSync(resolve("node_modules"), join(cwd, "node_modules"));
  mkdirSync(join(cwd, "packages"));
  for (const file of [".oxlintrc.json", "eslint.config.mjs", "tsconfig.json", "packages/tsconfig.json", "packages/tsconfig.bim.json"]) copyFileSync(file, join(cwd, file));
  write(CLEAN, "export const size = 1;\n");
  write(DEBT, UNSAFE);
  write(BASELINE, JSON.stringify(oneAllowed));
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it("passes while the findings match their allowances", () => {
  expect(lint()).toEqual({ status: 0, text: expect.stringContaining("2 files, no new findings, 1 still allowed") });
});

it("rejects a new finding in a clean file and in one with allowances, and says what to do", () => {
  write(CLEAN, UNSAFE);
  write(DEBT, UNSAFE + SECOND);
  const { status, text } = lint();
  expect(status).toBe(1);
  expect(text).toContain(`1 found, 0 allowed for ${RULE}`);
  expect(text).toContain(`2 found, 1 allowed for ${RULE}`);
  expect(text).toContain("2 new type-aware lint findings");
  expect(text).toContain("keep the result `unknown` and check its shape");
});

it("rejects dropped saves and async click handlers but accepts a handled rejection", () => {
  write("packages/bim-clean/src/save.tsx", `
    declare function save(): Promise<void>;
    declare function showError(reason: unknown): void;
    save();
    export const dropped = <button onClick={save} />;
    export const handled = <button onClick={() => { save().catch(showError); }} />;
  `);
  const { status, text } = lint();
  expect(status).toBe(1);
  expect(text).toContain("save().catch(showError)");
  expect(text).toContain("1 found, 0 allowed for @typescript-eslint/no-floating-promises");
  expect(text).toContain("1 found, 0 allowed for @typescript-eslint/no-misused-promises");
  expect(text).toContain("2 new type-aware lint findings");
});

it("does not let --prune record a new finding, or take a rule name", () => {
  write(CLEAN, UNSAFE);
  write(DEBT, UNSAFE + SECOND);
  expect(lint(["--prune"]).status).toBe(1);
  expect(allowances()).toEqual(oneAllowed);
  for (const args of [["--prune", RULE], ["--add", RULE], ["--fix"], [""]]) {
    expect(lint(args)).toEqual({ status: 1, text: expect.stringContaining("The only option is --prune.") });
    expect(allowances()).toEqual(oneAllowed);
  }
});

it("rejects a stale allowance until it is pruned", () => {
  write(DEBT, "export const first = 1;\n");
  // ci-report.cjs shows the last line on the pull request.
  expect(lint()).toEqual({ status: 1, text: expect.stringMatching(/\nRun npm run lint:types -- --prune and commit the lower counts\.\n$/) });
  expect(lint(["--prune"]).status).toBe(0);
  expect(allowances()).toEqual({});
});

it("does not let a disable comment hide a finding", () => {
  write(CLEAN, `// eslint-disable-next-line ${RULE}\n${UNSAFE}`);
  expect(lint()).toEqual({ status: 1, text: expect.stringContaining("1 found, 0 allowed") });
  write(CLEAN, `// oxlint-disable-next-line\n${UNSAFE}`);
  expect(lint()).toEqual({ status: 1, text: expect.stringContaining(`Remove the oxlint-disable comments and fix the types they hide:\n    ${CLEAN}`) });
});

it("checks files whose names git would quote", () => {
  write("packages/bim-clean/src/größe.ts", UNSAFE);
  expect(lint()).toEqual({ status: 1, text: expect.stringContaining("1 found, 0 allowed") });
});

it.each([[".oxlintrc.json", "%s"], ["oxlint.config.ts", "export default %s"]])("ignores a package's own %s", (name, text) => {
  write(CLEAN, UNSAFE);
  write(`packages/bim-clean/${name}`, text.replace("%s", JSON.stringify({ rules: { [RULE]: "off" } })));
  expect(lint()).toEqual({ status: 1, text: expect.stringContaining("1 found, 0 allowed") });
});

const configure = (change: (config: { ignorePatterns: string[]; rules: Record<string, string> }) => object) => {
  const file = join(cwd, ".oxlintrc.json");
  writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, "utf8")) as { ignorePatterns: string[]; rules: Record<string, string> })));
};

// Each of these leaves findings out, so the counts alone could look fine.
const incomplete: [string, string, () => Record<string, string> | void][] = [
  ["skips a package", `the same 2 production files as ESLint, and it checked 1. Match ignorePatterns in .oxlintrc.json to eslint.config.mjs. Skipped:\n    ${CLEAN}`, () => {
    configure((config) => ({ ...config, ignorePatterns: [...config.ignorePatterns, "packages/bim-clean/**"] }));
  }],
  ["checks files that ESLint does not", "Extra:\n    packages/bim-clean/src/size.test.ts", () => {
    configure((config) => ({ ...config, ignorePatterns: [] }));
    write("packages/bim-clean/src/size.test.ts", "export {};\n");
  }],
  ["has no rules", "No rules are listed", () => configure((config) => ({ ...config, rules: {} }))],
  ["turns a rule off", `reported nothing in eslint/typed-lint-canary/canary.ts`, () => configure((config) => ({ ...config, rules: { ...config.rules, [RULE]: "off" } }))],
  ["turns a rule off for some files", "Remove overrides from .oxlintrc.json", () => configure((config) => ({ ...config, overrides: [{ files: ["packages/bim-clean/**"], rules: { [RULE]: "off" } }] }))],
  ["obeys ESLint's disable comments", "respectEslintDisableDirectives", () => configure((config) => ({ ...config, options: { typeAware: true } }))],
  ["cannot read a tsconfig", "Invalid tsconfig", () => write("packages/tsconfig.json", "{ \"extends\": \"./missing.json\" }")],
  ["has a package outside the project", "in no strict TypeScript project", () => write("packages/other/src/index.ts", "export const size = 1;\n")],
  ["has a service without a project", "in no strict TypeScript project", () => write("services/new/src/index.ts", "export const size = 1;\n")],
  ["has a service whose project is not strict", "in no strict TypeScript project", () => {
    write("services/new/src/index.ts", "export const size = 1;\n");
    write("services/new/tsconfig.json", JSON.stringify({ extends: "../../packages/tsconfig.json", compilerOptions: { strictNullChecks: false }, include: ["src"] }));
  }],
  ["cannot resolve an import", "Cannot find module 'not-installed'", () => write(CLEAN, "import { size } from 'not-installed';\nexport { size };\n")],
  ["cannot parse a file", "could not read these files", () => write(CLEAN, "export const size = {;\n")],
  ["gets no answer from tsgolint", "tsgolint did not run", () => {
    write("silent-tsgolint", "#!/bin/sh\ncat > /dev/null\n");
    chmodSync(join(cwd, "silent-tsgolint"), 0o755);
    return { OXLINT_TSGOLINT_PATH: join(cwd, "silent-tsgolint") };
  }],
  ["loses tsgolint", "did not finish, so nothing was checked", () => {
    write("killed-tsgolint", "#!/bin/sh\nkill -9 $$\n");
    chmodSync(join(cwd, "killed-tsgolint"), 0o755);
    return { OXLINT_TSGOLINT_PATH: join(cwd, "killed-tsgolint") };
  }],
];
it.each(incomplete)("fails and keeps the allowances when a run %s", (_name, message, arrange) => {
  const env = arrange() ?? {};
  expect(lint(["--prune"], env)).toEqual({ status: 1, text: expect.stringContaining(message) });
  expect(allowances()).toEqual(oneAllowed);
});

it("needs a baseline to allow anything", () => {
  rmSync(join(cwd, BASELINE));
  expect(lint().status).toBe(1);
  expect(existsSync(join(cwd, BASELINE))).toBe(false);
});

it("rejects a malformed count before comparing new findings or pruning", () => {
  const broken = { [DEBT]: { [RULE]: { count: "pending" } } };
  write(BASELINE, JSON.stringify(broken));
  write(CLEAN, UNSAFE);
  write(DEBT, UNSAFE + SECOND);
  for (const args of [[], ["--prune"]]) {
    const result = lint(args);
    expect(result.status).toBe(1);
    expect(result.text).toContain(BASELINE);
    expect(result.text).toContain(DEBT);
    expect(allowances()).toEqual(broken);
  }
});
