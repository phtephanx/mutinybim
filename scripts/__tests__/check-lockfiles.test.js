/** @jest-environment node */
// @mutinybim-bare-kernel — JSON fixtures need no model or add-ons.
const { spawnSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join } = require("node:path");

let cwd;
let files;
const check = (...reporter) => {
  for (const [name, value] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, name)), { recursive: true });
    writeFileSync(join(cwd, name), JSON.stringify(value));
  }
  return spawnSync(process.execPath, [...reporter, require.resolve("../check-lockfiles.mjs")], {
    cwd, encoding: "utf8", env: { ...process.env, GITHUB_WORKSPACE: cwd, RUNNER_TEMP: cwd, CI_ARTIFACTS: "", GITHUB_STEP_SUMMARY: "" },
  });
};

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "check-lockfiles-"));
  const own = { version: "1.0.0", dependencies: { ws: "8.0.0" } };
  const cli = { version: "1.0.0", dependencies: { fflate: "0.8.4" }, peerDependencies: { zod: "^4.0.0", react: "*" } };
  files = {
    "package.json": { workspaces: ["packages/*"], devDependencies: { jest: "30.0.0" } },
    "packages/cli/package.json": cli,
    "package-lock.json": { packages: {
      "": { workspaces: ["packages/*"], devDependencies: { jest: "30.0.0" } },
      // npm sorts names; the order is not drift.
      "packages/cli": { ...cli, peerDependencies: { react: "*", zod: "^4.0.0" } },
      "node_modules/cli": { resolved: "packages/cli", link: true },
      "packages/cli/node_modules/fflate": { version: "0.8.4" },
    } },
  };
  for (const root of ["services/bim-authority", "tools/docs-site"]) {
    files[`${root}/package.json`] = structuredClone(own);
    files[`${root}/package-lock.json`] = { packages: { "": structuredClone(own) } };
  }
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it("passes when every entry matches", () => {
  expect(check()).toMatchObject({ status: 0, stderr: "" });
});

it("reports a changed, an added and a removed dependency, and CI shows each with the command", () => {
  files["packages/cli/package.json"] = {
    version: "1.0.0", dependencies: { fflate: "0.8.5", added: "1.0.0" }, peerDependencies: { zod: "^4.0.0" },
  };
  const { status, stdout } = check(
    require.resolve("../../.github/scripts/ci-report.cjs"), "run", "--kind", "lines", "--name", "Lockfiles", "--", process.execPath,
  );
  expect(status).toBe(1);
  const annotation = "::error title=Lockfiles::";
  expect(stdout.split("\n").filter((line) => line.startsWith(annotation)).map((line) => line.slice(annotation.length))).toEqual([
    "package-lock.json is out of step with package.json. Run `npx npm@11 install --package-lock-only --ignore-scripts` and commit the lockfile. 3 problem(s):",
    'packages/cli/package.json dependencies fflate: "0.8.5", lockfile: "0.8.4"',
    'packages/cli/package.json dependencies added: "1.0.0", lockfile: missing',
    'packages/cli/package.json peerDependencies react: missing, lockfile: "*"',
  ]);
});

it("reports a peer that is no longer optional", () => {
  files["package-lock.json"].packages["packages/cli"].peerDependenciesMeta = { react: { optional: true } };
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain('packages/cli/package.json peerDependenciesMeta react: missing, lockfile: {"optional":true}');
});

it("reports an added and a removed workspace", () => {
  files["packages/new/package.json"] = { version: "1.0.0" };
  files["package-lock.json"].packages["packages/old"] = { version: "1.0.0" };
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain("packages/new/package.json is missing from the lockfile");
  expect(stderr).toContain("packages/old is in the lockfile but is no longer a workspace");
});

it.each(["services/bim-authority", "tools/docs-site"])("names the command for %s", (root) => {
  files[`${root}/package.json`].dependencies.ws = "8.0.1";
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain(`${root}/package-lock.json is out of step`);
  expect(stderr).toContain(`--ignore-scripts --prefix ${root}\``);
});
