/**
 * @jest-environment node
 *
 * Idea #440 from Mike's idea bank, first step: emit a print hash beside each
 * sheet proof. The model's sheet-impact list flags every sheet a change might
 * touch; the hash says which pages really print differently. It covers what
 * the sheet prints and leaves out the title block's model revision stamp, so
 * an untouched page keeps its hash as the model moves on.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { printSceneHash, buildSheetSceneFor, DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type ModelState, type SheetScene } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, documents, runScript, sliceModel, units, type ScriptContext, type ScriptOutput } from "../src";

installFirstPartyAddOns();

const features = new Set<string>(SERVER_FEATURES);
const withFeatures = <T>(fn: () => T): T => withUpgradePolicy((f) => features.has(f), fn);

const square = (x: number, y: number, w: number) => [
  { x: units.ft(x), y: units.ft(y) }, { x: units.ft(x + w), y: units.ft(y) },
  { x: units.ft(x + w), y: units.ft(y + w) }, { x: units.ft(x), y: units.ft(y + w) },
];

/** Runs `body` on `model` with every element read, applies its edits, and returns the model after and the reports. */
async function run(model: ModelState, body: (ctx: ScriptContext) => void) {
  const script = defineScript({ kind: "layout", reads: { all: true }, parameters: {}, run: (ctx) => { ctx.label("Print hash"); body(ctx); } });
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  const output = (await withFeatures(() => runScript(script, { slice, values: {}, scriptHash: "sha256:print-hash" }))) as ScriptOutput;
  let after = model;
  if (output.kind === "edits") {
    for (const batch of output.batches) {
      const done = withFeatures(() => executeCommand(after, batch));
      if (!done.ok) throw new Error(done.error.message);
      after = done.model;
    }
  }
  // Saving moves the model on one revision, as the server does.
  if (after !== model) after = { ...after, revision: asRevision(Number(model.revision) + 1) };
  return { model: after, reports: new Map((output.report ?? []).map((r) => [r.label, r.value])) };
}

async function hashes(model: ModelState): Promise<Record<string, string>> {
  const { reports } = await run(model, (ctx) => {
    for (const number of ["A-901", "G-001"]) ctx.report(number, documents.proofSheet(ctx, number, { labelsOnly: true }).printHash);
  });
  return { "A-901": String(reports.get("A-901")), "G-001": String(reports.get("G-001")) };
}

async function twoSheets(): Promise<ModelState> {
  const empty: ModelState = { modelId: "print-hash", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const { model } = await run(empty, (ctx) => {
    const level = building.level(ctx, { id: "L1", name: "Proof Level", elevation: units.ft(0) });
    building.space(ctx, { id: "sp-101", level, number: "101", name: "Office", outline: square(2, 2, 12) });
    const plan = documents.planView(ctx, { level, name: "Proof Level - Plan", scale: 48 });
    const a = documents.sheet(ctx, { number: "A-901", name: "PLAN", discipline: "architecture" });
    documents.place(ctx, a, plan, { x: units.mm(300), y: units.mm(250) });
    const g = documents.sheet(ctx, { id: "sheet-g", number: "G-001", name: "NOTES", discipline: "architecture" });
    ctx.edit({ type: "create_text_note", itemId: "note-g", ownerId: g, at: { x: 70, y: 120 }, width: 300, paragraphs: [{ runs: [{ text: "GENERAL NOTES" }] }] });
  });
  return model;
}

describe("documents.proofSheet gives each sheet a print hash", () => {
  it("changes the hash of the page whose print changed, and only that page", async () => {
    const before = await twoSheets();
    const first = await hashes(before);
    expect(first["A-901"]).toMatch(/^sha384:[0-9a-f]{96}$/);
    expect(first["G-001"]).toMatch(/^sha384:[0-9a-f]{96}$/);
    expect(first["A-901"]).not.toBe(first["G-001"]);

    const { model: renamed } = await run(before, (ctx) => ctx.edit({ type: "edit_space", spaceId: "sp-101", name: "Lab" }));
    expect(Number(renamed.revision)).toBeGreaterThan(Number(before.revision));
    const second = await hashes(renamed);
    expect(second["A-901"]).not.toBe(first["A-901"]);
    // G-001's title block now prints a later model revision, and nothing else on it changed.
    expect(second["G-001"]).toBe(first["G-001"]);
  });

  it("is the same for the same model, and changes when a note is added to the page", async () => {
    const model = await twoSheets();
    expect(await hashes(model)).toEqual(await hashes(model));
    const { model: edited } = await run(model, (ctx) => ctx.edit({ type: "create_text_note", itemId: "note-g2", ownerId: "sheet-g", at: { x: 70, y: 180 }, width: 300, paragraphs: [{ runs: [{ text: "REV A" }] }] }));
    expect((await hashes(edited))["G-001"]).not.toBe((await hashes(model))["G-001"]);
  });
});

it("compares reviewed pages by number and retains unreviewed pages explicitly", async () => {
  const values = await hashes(await twoSheets());
  const a = { sheetId: "a", sheetNumber: "A-901", printHash: values["A-901"]! };
  const g = { sheetId: "g", sheetNumber: "G-001", printHash: values["G-001"]! };
  const baseline = documents.pageRevisionSet([], [a, g]);
  expect(baseline.added).toEqual(["A-901", "G-001"]);
  const current = { ...a, sheetId: "replacement", printHash: "sha512:" + "a".repeat(128) };
  const next = documents.pageRevisionSet(baseline.latest, [current]);
  expect(next).toEqual({ latest: [current, g], added: [], changed: ["A-901"], unchanged: [], notReviewed: ["G-001"] });
  expect(documents.pageRevisionSet(next.latest, [current, g]).unchanged).toEqual(["A-901", "G-001"]);
  expect(() => documents.pageRevisionSet([], [a, { ...a, sheetNumber: " a-901 " }])).toThrow(/Two proofs/);
  expect(() => documents.pageRevisionSet([{ ...g, printHash: "bad" }], [])).toThrow(/digest/);
  expect(() => documents.pageRevisionSet([null as unknown as typeof g], [])).toThrow(/digest/);
  expect(() => documents.pageRevisionSet([], [{ ...g, sheetNumber: 7 as unknown as string }])).toThrow(/digest/);
  expect(() => documents.pageRevisionSet(undefined as unknown as typeof baseline.latest, [])).toThrow(/array/);
});

it("detects a crop-only change without relying on altered linework or a revision bump", async () => {
  const scene = buildSheetSceneFor(await twoSheets(), "sheet-g", { projectName: "Example" });
  const page = (right: number) => ({
    ...scene,
    primitives: scene.primitives.map((p) => ({ ...p, clipId: "crop" })),
    clipRegions: { crop: { min: { x: 0, y: 0 }, max: { x: right, y: 200 } } },
  });
  expect(page(300).primitives.length).toBeGreaterThan(0);
  expect(printSceneHash(page(300))).not.toBe(printSceneHash(page(200)));
  expect(printSceneHash(page(300))).toBe(printSceneHash({ ...page(300), revision: scene.revision + 1 }));
});

it("changes every page's hash when the project switches to black-only printing", async () => {
  const model = await twoSheets();
  const { model: black } = await run(model, (ctx) => ctx.edit({ type: "set_print_black_only", blackOnly: true }));
  const [before, after] = [await hashes(model), await hashes(black)];
  expect(after["A-901"]).not.toBe(before["A-901"]);
  expect(after["G-001"]).not.toBe(before["G-001"]);
});

it("covers pictures and embedded details, and ignores ids and run data the page doesn't print", async () => {
  const scene = buildSheetSceneFor(await twoSheets(), "sheet-g", { projectName: "Example" });
  const picture = { itemId: "pic-1", fileId: "inline:pic-1", name: "Logo", mime: "image/png" as const, uri: "data:image/png;base64,AAAA", at: { x: 10, y: 10 }, size: { x: 20, y: 20 } };
  const detail = { id: "d", number: "1", title: "Detail", file: "d.pdf", sha256: "a".repeat(64), at: { x: 0, y: 0 }, size: { x: 10, y: 10 } };
  const line = { kind: "line" as const, a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, pen: "thin" as const, runGroup: "sys-1", runElevationMm: 3000 };
  const page = (over: Partial<SheetScene> = {}): SheetScene => ({ ...scene, images: [picture], details: [detail], primitives: [...scene.primitives, line], ...over });
  const base = printSceneHash(page());
  expect(printSceneHash(page({ images: [{ ...picture, uri: "data:image/png;base64,BBBB" }] }))).not.toBe(base);
  expect(printSceneHash(page({ images: [{ ...picture, at: { x: 11, y: 10 } }] }))).not.toBe(base);
  expect(printSceneHash(page({ details: [{ ...detail, sha256: "b".repeat(64) }] }))).not.toBe(base);
  expect(printSceneHash(page({ details: [{ ...detail, id: "recreated" }] }))).toBe(base);
  // The same picture, note and run redrawn under other ids print the same page.
  expect(printSceneHash(page({
    images: [{ ...picture, itemId: "pic-2", fileId: "inline:pic-2", name: "Logo copy" }],
    textBlocks: (scene.textBlocks ?? []).map((b) => ({ ...b, itemId: "note-copy" })),
    primitives: [...scene.primitives, { ...line, runGroup: "sys-2", runElevationMm: 3010, noteId: "n" }],
  }))).toBe(base);
  // A stored picture is named by its file, so another file is another print.
  const stored = (fileId: string) => page({ images: [{ itemId: "p", fileId, name: "Aerial", mime: "image/png", at: picture.at, size: picture.size }] });
  expect(printSceneHash(stored("file-b"))).not.toBe(printSceneHash(stored("file-a")));
});
