/**
 * @jest-environment node
 *
 * The perf scripts run when started directly, also when the repository sits in
 * a folder with a space in its path (#1392). Each script runs from such a
 * folder with an argument its `main` refuses, so the refusal proves that
 * `main` ran without building a model.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../../..");
const PERF_DIR = "scripts/perf/mutinybim";

describe("perf scripts in a folder with a space in its path", () => {
  let root: string;

  beforeAll(() => {
    // Real path: macOS reaches its temp folder through a link, and the scripts compare real paths.
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "perf entry point ")));
    mkdirSync(path.join(root, PERF_DIR), { recursive: true });
    for (const file of ["addon-switch-reopen.ts", "building-profile.ts", "lib.ts"]) copyFileSync(path.join(ROOT, PERF_DIR, file), path.join(root, PERF_DIR, file));
    copyFileSync(path.join(ROOT, "package.json"), path.join(root, "package.json"));
    for (const dir of ["node_modules", "packages"]) symlinkSync(path.join(ROOT, dir), path.join(root, dir), "junction");
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.each([
    { script: "addon-switch-reopen.ts", arg: "--tier=no-such-tier", refusal: "--tier must be one of" },
    { script: "building-profile.ts", arg: "--profile=no-such-profile.json", refusal: "no-such-profile.json" },
  ])("$script runs its main", ({ script, arg, refusal }) => {
    const child = spawnSync(process.execPath, ["--import", "tsx", path.join(root, PERF_DIR, script), arg], { cwd: root, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" }, timeout: 60_000 });
    expect(child.stderr).toContain(refusal);
    expect(child.status).toBe(1);
  }, 70_000);
});
