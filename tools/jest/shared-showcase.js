/**
 * Test files share one built Showcase per Jest run. Building it takes seconds,
 * and Jest loads every module afresh for each file, so each file used to pay.
 *
 * The first `createShowcaseDemoModel(id)` of a run builds the Showcase in its
 * own process (build-showcase.ts) and saves it in the run's folder
 * (run-folder.cjs). Every call gets its own exact copy, as a model opened from
 * storage: the same data, without what the kernel remembers of the edits that
 * made it. If the build fails nothing is saved, so every file that asks for
 * the Showcase tries it and fails too.
 *
 * A test that could tell the difference still builds: a call with options or
 * under the test's own add-ons, a file that changes or watches modules, and
 * the files listed below.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { unpack } from "./exact-copy.js";
import split from "./parts.cjs";

const ROOT = path.resolve(__dirname, "../..");
const SHOWCASE = "../../packages/bim-first-party/src/seed/showcase";

/** Test files about the build itself, by path from the repository root, and why each needs the real one. */
export const BUILDS_FOR_REAL = {
  "packages/bim-first-party/__tests__/showcase-demo.test.ts": "tests createShowcaseDemoModel itself",
  "packages/bim-first-party/__tests__/showcase-opt-in.test.ts": "checks a build with add-ons leaves nothing in the next one",
  "packages/bim-first-party/__tests__/showcase-outline.test.ts": "compares the declared outline with a real build",
  "packages/bim-first-party/__tests__/showcase-stair-move.test.ts": "watches a call the build makes",
  "packages/bim-pack-openings/__tests__/opt-in-host.test.ts": "checks a build without the add-on has nothing of it",
  "packages/bim-pack-openings/__tests__/rule-severity-per-id.test.ts": "builds with its own packs in force",
};
/** Whether a test file changes or watches what a build runs, by its source. */
export const touchesBuild = (source) => /\bjest\s*\.\s*(?:mock|doMock|setMock|unstable_mockModule|enableAutomock|resetModules|isolateModules|spyOn)|\bsetModelStateBinder\b/.test(source);

/** Whether a test file is about the build, or could tell a copy from it. A part of a slow file (parts.cjs) runs the whole file's tests, so the whole file decides. */
export function buildsForReal(testPath) {
  const file = split.wholeOf(testPath);
  return path.relative(ROOT, file).split(path.sep).join("/") in BUILDS_FOR_REAL || touchesBuild(fs.readFileSync(file, "utf8"));
}

export function build(file) {
  const { status, signal, stderr, error } = spawnSync(process.execPath, ["--import", "tsx", "tools/jest/build-showcase.ts", file], { cwd: ROOT, encoding: "utf8" });
  if (error) throw error;
  if (status !== 0) throw new Error(`createShowcaseDemoModel() failed (${signal ?? `exit ${status}`}):\n${stderr}`);
}

/** The Showcase this run shares, as bytes. */
export function sharedShowcase(folder, buildInto = build) {
  const file = path.join(folder, "showcase");
  if (!fs.existsSync(file)) buildInto(file);
  return fs.readFileSync(file);
}

const { testPath } = expect.getState();
const folder = process.env.MUTINYBIM_JEST_RUN_FOLDER;
if (folder && !buildsForReal(testPath)) {
  // doMock, not mock, which would be hoisted above the constants.
  jest.doMock(SHOWCASE, () => {
    const actual = jest.requireActual(SHOWCASE);
    const { installFirstPartyAddOns } = require("../../packages/bim-first-party/src/index");
    const { draftElements, meshFileBodies } = require("../../packages/bim-kernel/src/index");
    const { activePackSet, BUILTIN_PACK_SET, modelStatePackSet } = require("../../packages/bim-kernel/src/packs/index");
    const createShowcaseDemoModel = (modelId = "showcase-demo", options = undefined) => {
      if (options !== undefined || activePackSet() !== BUILTIN_PACK_SET) return actual.createShowcaseDemoModel(modelId, options);
      const { model, meshFiles } = unpack(sharedShowcase(folder));
      const copy = { ...model, modelId, elements: draftElements(model.elements) };
      // Add-ons bound to this model check every edit of a build, and can refuse one.
      if (modelStatePackSet(copy)) return actual.createShowcaseDemoModel(modelId);
      // The two things a build does besides returning the model.
      installFirstPartyAddOns();
      for (const [digest, file] of meshFiles) {
        const refused = meshFileBodies.add(digest, Buffer.from(file, "base64"));
        if (refused) throw new Error(`The shared Showcase's mesh file ${digest} wasn't loaded: ${refused}`);
      }
      return copy;
    };
    return Object.defineProperties({}, {
      ...Object.getOwnPropertyDescriptors(actual),
      createShowcaseDemoModel: { enumerable: true, value: createShowcaseDemoModel, writable: true, configurable: true },
    });
  });
}
