/** @jest-environment node */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { buildSheetSceneFor, elementsOfKind, executeCommand, issuesOf, PIPE_RUN_CHECK_POINT, recordSlots, sceneToSvg, validateModel, withUpgradePolicy } from "@permitzip/bim-kernel";
import { bindModelPacks, contribute, definePack, PackSet, unbindModelPacks, withPackSet } from "@permitzip/bim-kernel/packs";
import { pack, unpack } from "../exact-copy.js";
import { build, BUILDS_FOR_REAL, buildsForReal, sharedShowcase, touchesBuild } from "../shared-showcase.js";

const rootDir = path.resolve(__dirname, "../../..");
let folder;
beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), "shared-showcase-test-")); });
afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }); });

/** Every way `copy` differs from `original`, including what toStrictEqual lets through: key order, frozen objects, read-only properties, and one object in two places. */
function differences(original, copy) {
  const found = [];
  const partner = new Map();
  const taken = new Set();
  const visit = (a, b, at) => {
    if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
      if (!Object.is(a, b)) found.push(`${at}: ${Object.is(a, -0) ? "-0" : String(a)} became ${String(b)}`);
      return;
    }
    if (partner.has(a) || taken.has(b)) {
      if (partner.get(a) !== b) found.push(`${at}: shared with another place in one of them only`);
      return;
    }
    partner.set(a, b);
    taken.add(b);
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) found.push(`${at}: another prototype`);
    if (Object.isFrozen(a) !== Object.isFrozen(b)) found.push(`${at}: frozen in one of them only`);
    const [keys, others] = [Reflect.ownKeys(a), Reflect.ownKeys(b)];
    if (keys.length !== others.length || keys.some((key, i) => key !== others[i])) found.push(`${at}: other keys or another order`);
    for (const key of keys) {
      const [one, other] = [a, b].map((object) => Object.getOwnPropertyDescriptor(object, key));
      if (other && Object.isFrozen(a) === Object.isFrozen(b) && ["writable", "enumerable", "configurable"].some((flag) => one[flag] !== other[flag])) found.push(`${at}.${String(key)}: another kind of property`);
      visit(a[key], b[key], `${at}.${String(key)}`);
    }
  };
  visit(original, copy, "model");
  return found;
}

const drawSheets = (model) => Object.fromEntries(elementsOfKind(model.elements, "sheet").map(({ id, number }) => [number, sceneToSvg(buildSheetSceneFor(model, id, { projectName: "Showcase" }))]));

it("hands out the model a real build makes, down to -0, key order and every sheet drawn from it", () => {
  const { createShowcaseDemoModel: realBuild } = jest.requireActual("../../../packages/bim-first-party/src/seed/showcase");
  expect(realBuild).not.toBe(createShowcaseDemoModel);
  // Drawn before this process has built one, so a copy that lacks something a build leaves behind draws differently.
  const copy = createShowcaseDemoModel("same-id");
  const copyDrawn = drawSheets(copy);
  const real = realBuild("same-id");
  expect(differences(real, copy)).toEqual([]);
  // Both are the kernel's writable element record, not a plain object.
  expect([real, copy].map(({ elements }) => recordSlots(elements))).toEqual([null, null]);
  expect(validateModel(copy)).toEqual(validateModel(real));
  const drawn = drawSheets(real);
  expect(Object.keys(drawn).length).toBeGreaterThan(100);
  expect(Object.keys(drawn).filter((sheet) => drawn[sheet] !== copyDrawn[sheet])).toEqual([]);

  // The next edit lands the same, though only the real build comes with checks carried over from earlier edits.
  const [column] = elementsOfKind(real.elements, "column");
  const [edited, copyEdited] = [real, copy].map((model) => withUpgradePolicy(() => true, () => executeCommand(model, { type: "delete_elements", ids: [column.id], policy: "disconnect" })));
  expect([edited.ok, copyEdited.ok]).toEqual([true, true]);
  expect(differences({ ...edited.model }, { ...copyEdited.model })).toEqual([]);
  expect(issuesOf(copyEdited.model)).toEqual(issuesOf(edited.model));

  // One caller's changes don't reach the next.
  copy.settings.changed = true;
  copy.elements[column.id].changed = true;
  expect(differences({ ...real, modelId: "other-id" }, createShowcaseDemoModel("other-id"))).toEqual([]);
}, 120_000);

it("builds for real under a test's own add-ons, so their checks run", () => {
  const noPipes = PackSet.create([definePack(
    { id: "nopipes", name: "Refuse every pipe", version: "1.0.0", kernel: "^1.5.0" },
    [contribute(PIPE_RUN_CHECK_POINT, [{ id: "nopipes.every_segment", segment: (_elements, { id }) => [{ code: "invalid_value", message: `Refused ${id}`, elementIds: [id] }] }])],
  )]);
  expect(() => withPackSet(noPipes, () => createShowcaseDemoModel())).toThrow("Refused ");
  bindModelPacks("bound", noPipes);
  try {
    expect(() => createShowcaseDemoModel("bound")).toThrow("Refused ");
    expect(createShowcaseDemoModel("not-bound").modelId).toBe("not-bound");
  } finally {
    unbindModelPacks("bound");
  }
}, 60_000);

it("builds for real when given options, wherever they are kept", () => {
  const inherited = createShowcaseDemoModel("units", Object.create({ unitSystem: "metric" }));
  expect(inherited.settings).not.toEqual(createShowcaseDemoModel("units").settings);
}, 60_000);

// Split, so that this file doesn't match and still gets the shared copy.
it.each(["jest." + "mock('x')", "jest." + "spyOn(kernel, 'relocate')", "jest\n  ." + "resetModules()", "setModelState" + "Binder(mine)"])("builds for real in a file with %s", (source) => {
  expect(touchesBuild(source)).toBe(true);
  expect(touchesBuild("jest.fn(); jest.useFakeTimers();")).toBe(false);
});

it("copies reserved field names as own data without changing the record prototype", () => {
  const shared = Object.freeze({ label: "same part" });
  const source = { ["__proto__"]: shared, other: shared };
  const copy = unpack(pack(source));
  expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
  expect(Object.keys(copy)).toEqual(Object.keys(source));
  expect(copy["__proto__"]).toBe(copy.other);
  expect(Object.isFrozen(copy.other)).toBe(true);
});

it("builds for real in every part of a slow test file that mocks something", () => {
  const whole = path.join(folder, "slow.test.ts");
  const parts = [1, 2].map((n) => path.join(folder, `slow.part-${n}-of-2.test.ts`));
  for (const part of parts) fs.writeFileSync(part, 'import "./slow.test";');
  fs.writeFileSync(whole, "jest.fn();");
  expect([whole, ...parts].map(buildsForReal)).toEqual([false, false, false]);
  fs.writeFileSync(whole, "jest." + "mock('x');");
  expect([whole, ...parts].map(buildsForReal)).toEqual([true, true, true]);
});

it("keeps what JSON would change", () => {
  const twice = Object.freeze({ x: -0 });
  const original = { z: undefined, a: NaN, twice: [twice, twice], gap: [undefined, -0], length: 3 };
  expect(differences(original, unpack(pack(original)))).toEqual([]);
  expect(differences(original, JSON.parse(JSON.stringify(original)))).toEqual([
    "model: other keys or another order",
    "model.a: NaN became null",
    "model.twice.0: frozen in one of them only",
    "model.twice.0.x: -0 became 0",
    "model.twice.1: shared with another place in one of them only",
    "model.gap.0: undefined became null",
    "model.gap.1: -0 became 0",
  ]);
});

it("refuses a value it can't copy, naming the place", () => {
  expect(() => pack({ settings: { when: new Date(0) } })).toThrow("can't copy a class instance: data.settings.when");
  expect(() => pack({ settings: { get now() { return 1; } } })).toThrow("can't copy a special property: data.settings.now");
  expect(() => pack({ settings: Object.defineProperty({}, "fixed", { value: 1, writable: true, enumerable: true }) })).toThrow("can't copy a special property: data.settings.fixed");
  expect(() => pack({ list: Object.defineProperty([1], "length", { writable: false }) })).toThrow("can't copy a special property: data.list.length");
});

it("builds once per run, and saves nothing when the build fails", () => {
  const broken = jest.fn(() => { throw new Error("showcase command failed"); });
  for (let file = 0; file < 2; file++) expect(() => sharedShowcase(folder, broken)).toThrow("showcase command failed");
  expect(broken).toHaveBeenCalledTimes(2);
  expect(fs.readdirSync(folder)).toEqual([]);

  fs.writeFileSync(path.join(folder, "showcase.another-worker"), "half of anoth"); // still being written
  const works = jest.fn((file) => fs.writeFileSync(file, "built"));
  expect([sharedShowcase(folder, works), sharedShowcase(folder, works)].map(String)).toEqual(["built", "built"]);
  expect(works).toHaveBeenCalledTimes(1);
});

it("says why when the build's process fails", () => {
  expect(() => build("")).toThrow(/createShowcaseDemoModel\(\) failed \(exit 1\):[^]*usage: node/);
}, 60_000);

it("lists only test files that exist and use the Showcase", () => {
  for (const [file, why] of Object.entries(BUILDS_FOR_REAL)) {
    expect(fs.readFileSync(path.join(rootDir, file), "utf8")).toMatch(/createShowcaseDemoModel|copyOfShowcase/);
    expect(why).toBeTruthy();
  }
});

it.each([["exits", null], ["is stopped with Ctrl+C", "SIGINT"], ["is terminated", "SIGTERM"]])("removes the run's folder when Jest %s", async (_how, signal) => {
  const script = `
    const setup = require(${JSON.stringify(path.join(rootDir, "tools/jest/run-folder.cjs"))});
    setup();
    const first = process.env.MUTINYBIM_JEST_RUN_FOLDER;
    require("node:fs").writeFileSync(first + "/showcase", "from the last run");
    setup(); // a rerun in watch mode
    console.log(JSON.stringify([first, process.env.MUTINYBIM_JEST_RUN_FOLDER, require("node:fs").existsSync(first)]));
    ${signal ? "setInterval(() => {}, 1000);" : ""}`;
  const child = spawn(process.execPath, ["-e", script], { env: { ...process.env, TMPDIR: folder, TEMP: folder, TMP: folder }, stdio: ["ignore", "pipe", "inherit"] });
  const ended = new Promise((resolve) => child.on("exit", (_code, by) => resolve(by)));
  const [first, second, firstLeft] = JSON.parse(await new Promise((resolve) => child.stdout.once("data", (data) => resolve(String(data)))));
  expect([first === second, firstLeft]).toEqual([false, false]);
  if (signal) child.kill(signal);
  expect(await ended).toBe(signal);
  expect(fs.readdirSync(folder)).toEqual([]);
});
