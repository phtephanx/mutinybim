// Quick checks that read the source as text, so imports rarely lead to them.
// They also run in npm test.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import * as esbuild from "esbuild";

const guards = [
  "packages/bim-agent/__tests__/layer-guard.test.ts",
  "packages/bim-ai/__tests__/layer-guard.test.ts",
  "packages/bim-devserver/__tests__/demo-scripts-cross-platform.test.ts",
  "packages/bim-devserver/__tests__/start-bundle-paths.test.ts",
  "packages/bim-editor/__tests__/sheet-diff-host-stacking.test.ts",
  "packages/bim-kernel/__tests__/a13-kernel-names-no-building-discipline.test.ts",
  "packages/bim-kernel/__tests__/a9-trade-terms-drop.test.ts",
  "packages/bim-kernel/__tests__/c5k-proof-pack-isolation.test.ts",
  "packages/bim-kernel/__tests__/g11-trade-terms-zero.test.ts",
  "packages/bim-kernel/__tests__/k10-trade-terms-drop.test.ts",
  "packages/bim-kernel/__tests__/k11-trade-terms-drop.test.ts",
  "packages/bim-kernel/__tests__/k14-kernel-compiles-alone.test.ts",
  "packages/bim-kernel/__tests__/k14-no-mechanical-kind-names.test.ts",
  "packages/bim-kernel/__tests__/l11-no-main-special-case.test.ts",
  "packages/bim-kernel/__tests__/m12-trade-terms-drop.test.ts",
  "packages/bim-kernel/__tests__/no-full-model-scan.test.ts",
  "packages/bim-kernel/__tests__/q9-no-workflow-in-kernel.test.ts",
  "packages/bim-kernel/__tests__/r257-lengths-in-display-units.test.ts",
  "packages/bim-kernel/src/__tests__/c6k-kernel-imports-no-addon.test.ts",
  "packages/bim-kernel/src/__tests__/geometry-type-only.test.ts",
  "packages/bim-kernel/src/__tests__/import-layers.test.ts",
  "packages/bim-kernel/src/__tests__/trade-terms.test.ts",
  "packages/bim-lint/__tests__/c6x-no-addon-cycle.test.ts",
  "packages/bim-pack-door-detailer/__tests__/clean-room.test.ts",
  "packages/bim-pack-electrical/__tests__/e12-trade-terms-drop.test.ts",
  "packages/bim-pack-electrical/__tests__/e13-trade-terms-drop.test.ts",
  "packages/bim-pack-mechanical/__tests__/c6m-kernel-has-no-mechanical.test.ts",
  "packages/bim-pack-openings/__tests__/clean-room.test.ts",
  "packages/bim-pack-plumbing/__tests__/c6p-kernel-has-no-plumbing.test.ts",
  "packages/bim-pack-plumbing/__tests__/p12-trade-terms-drop.test.ts",
  "services/bim-authority/__tests__/image-packages.test.ts",
  "services/bim-authority/src/__tests__/s10-kept-state-wired.test.ts",
];

/** Tests that read files already in the repo and load no product code. Helpers in __tests__ are followed. */
async function sourceOnlyTests() {
  const args = ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", ...["ts", "tsx", "js", "jsx"].flatMap(ext => [`*.test.${ext}`, `*.spec.${ext}`])];
  const tests = execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).split("\0").filter(file => file && existsSync(file));
  if (!tests.length) return [];
  const { metafile } = await esbuild.build({
    entryPoints: tests,
    bundle: true, metafile: true, write: false, outdir: "unused", platform: "node", logLevel: "silent",
    plugins: [{
      name: "stop-at-product-code",
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ kind, path: name, resolveDir }) => {
          const helper = name.startsWith(".") && path.resolve(resolveDir, name).includes(`${path.sep}__tests__${path.sep}`);
          return kind === "entry-point" || helper ? undefined : { path: name, external: true };
        });
      },
    }],
  });
  const contains = (output, pattern) => Object.keys(output.inputs).some(file => pattern.test(readFileSync(file, "utf8")));
  // A test that makes temporary files or starts a process is testing those. A helper may still ask Git something.
  const startsProcess = file => metafile.inputs[file].imports.some(({ path: name }) => /^(node:)?child_process$/.test(name));
  const loadsProduct = ({ imports }) => imports.some(({ path: name }) => !isBuiltin(name) && !name.startsWith("@typescript/native/"));
  return Object.values(metafile.outputs)
    .filter(output => !loadsProduct(output) && !startsProcess(output.entryPoint) && contains(output, /\bread(File|dir)/) && !contains(output, /\bmkdtemp/))
    .map(({ entryPoint }) => entryPoint);
}

const problems = [
  ...guards.filter(file => !existsSync(file)).map(file => `${file} is gone. Update or remove it in scripts/check-guards.mjs.`),
  ...(await sourceOnlyTests()).filter(file => !guards.includes(file)).sort()
    .map(file => `${file} only reads files, so check:changed can miss it. Add it to the list in scripts/check-guards.mjs.`),
];
if (problems.length) {
  for (const problem of problems) console.error(`Error: ${problem}`);
  process.exit(1);
}

const jest = ["node_modules/jest/bin/jest.js", "--config=tools/jest/guards.config.cjs", "--maxWorkers=2", ...process.argv.slice(2), "--runTestsByPath", ...guards];
const { error, status } = spawnSync(process.execPath, jest, { stdio: "inherit" });
if (error) throw error;
process.exitCode = status ?? 1;
