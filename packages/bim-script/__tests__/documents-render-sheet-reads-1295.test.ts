/**
 * @jest-environment node
 *
 * `documents.renderSheet(ctx, "M-101")` by sheet number. When the script did not
 * read sheets, the sheet is missing from the slice and the refusal has to name the
 * reads to add rather than say the sheet does not exist. When the script did read
 * sheets and the sheet really is not there, it still says it was not found.
 */
import { DEFAULT_SETTINGS, SHEET_MARKUPS_FEATURE, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { defineScript, documents, drafting, markups, modelSliceSchema, runScript, scriptOutputSchema, sliceModel, units } from "../src/index";

const FEATURES = [SHEET_MARKUPS_FEATURE] as const;

function runCmd(model: ModelState, cmd: Command): ModelState {
  const r = withUpgradePolicy((f) => f === SHEET_MARKUPS_FEATURE, () => executeCommand(model, cmd));
  if (!r.ok) throw new Error(`${cmd.type}: ${r.error.message}`);
  return r.model;
}

function makeModel(): ModelState {
  let m: ModelState = { modelId: "script-sheet-reads", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = runCmd(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  m = runCmd(m, { type: "create_view", viewId: "view-mech", name: "Level 1 Mechanical", viewType: "floor_plan", props: { level: "Level 1", scale: 48 } });
  m = runCmd(m, { type: "create_sheet", sheetId: "sheet-m101", number: "M-101", name: "MECHANICAL PLAN" });
  m = runCmd(m, { type: "place_viewport", viewportId: "vp-mech", sheetId: "sheet-m101", viewId: "view-mech", center: { x: 300, y: 250 } });
  return m;
}

/** The refusal a script gets, or null when it runs. */
async function refusal(reads: { kinds?: string[]; ids?: string[]; levels?: boolean; all?: boolean }, sheetRef: string): Promise<string | null> {
  const model = makeModel();
  const script = defineScript({
    kind: "layout",
    reads,
    parameters: {},
    run(ctx) {
      documents.renderSheet(ctx, sheetRef);
    },
  });
  const slice = sliceModel(model, script.manifest.reads, [], FEATURES);
  try {
    await runScript(script, { slice, values: {}, scriptHash: `sheet-reads-${sheetRef}-${JSON.stringify(reads)}` });
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

describe("documents.renderSheet by sheet number", () => {
  it("gives markup readers the same sheet guidance without revealing another sheet", async () => {
    const model = makeModel();
    const script = defineScript({
      kind: "layout",
      reads: { kinds: ["drawing_item"] },
      parameters: {},
      run(ctx) {
        markups.list(ctx, "M-999");
      },
    });
    const slice = sliceModel(model, script.manifest.reads, [], FEATURES);
    const message = await refusal({ kinds: ["drawing_item"] }, "M-999");
    expect(message).toMatch(/"sheet" to reads\.kinds/);
    expect(message).not.toContain("MECHANICAL PLAN");
    await expect(runScript(script, { slice, values: {}, scriptHash: "markup-sheet-reads" })).rejects.toThrow(message!);
  });

  it("names the reads to add when the script did not read sheets", async () => {
    const words = await refusal({ kinds: ["viewport", "view"] }, "M-101");
    expect(words).toMatch(/isn't in what this script reads/);
    expect(words).toMatch(/"sheet" to reads\.kinds/);
    expect(words).not.toMatch(/was not found/);
  });

  it("names reads.kinds when the script names no kinds at all", async () => {
    const words = await refusal({ levels: true }, "M-101");
    expect(words).toMatch(/isn't in what this script reads/);
    expect(words).toMatch(/"sheet" to reads\.kinds/);
  });

  it("renders even when reads.ids names only one other record, so the advice stays about the kind", async () => {
    // Measured: ids narrow what else is read, not whether a kind the script allows comes in.
    const words = await refusal({ kinds: ["sheet", "viewport", "view"], ids: ["view-mech"] }, "M-101");
    expect(words).toBeNull();
  });

  it("says not found, not add a read, for a reads.all slice that omits the complete flag", async () => {
    const model = makeModel();
    const script = defineScript({
      kind: "layout",
      reads: { kinds: ["viewport", "view"] },
      parameters: {},
      run(ctx) {
        documents.renderSheet(ctx, "M-999");
      },
    });
    // A host can send reads.all without the optional complete flag; the slice still holds everything.
    const base = sliceModel(model, script.manifest.reads, [], FEATURES);
    const slice = { ...base, complete: undefined, reads: { ...base.reads, all: true } };
    try {
      await runScript(script, { slice, values: {}, scriptHash: "sheet-reads-all-no-complete" });
      throw new Error("expected a refusal");
    } catch (e) {
      expect((e as Error).message).toBe('Sheet "M-999" was not found.');
    }
  });

  it("still says not found when sheets are read but that sheet does not exist", async () => {
    const words = await refusal({ kinds: ["sheet", "viewport", "view"] }, "M-999");
    expect(words).toBe('Sheet "M-999" was not found.');
  });

  it.each(["sheet-m101", " m-101 ", "mechanical plan"])("renders a sheet read by %s", async (ref) => {
    const model = makeModel();
    const script = defineScript({
      kind: "layout",
      reads: { kinds: ["sheet", "viewport", "view"] },
      parameters: {},
      run(ctx) {
        documents.renderSheet(ctx, ref);
      },
    });
    const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], FEATURES), values: {}, scriptHash: "sheet-reads-render" });
    expect(output.kind).toBe("edits");
    if (output.kind !== "edits") return;
    expect(output.renders).toHaveLength(1);
    expect(output.renders![0]!.targetId).toBe("sheet-m101");
  });
});

describe("sheet reference precedence", () => {
  async function resolve(ref: string, reads: { kinds?: string[]; ids?: string[] } = { kinds: ["sheet"] }) {
    let model = runCmd(makeModel(), { type: "create_sheet", sheetId: "second", number: "MECHANICAL PLAN", name: "Shared" });
    model = runCmd(model, { type: "create_sheet", sheetId: "third", number: "sheet-m101", name: "SHARED" });
    let target = "";
    const script = defineScript({
      kind: "layout", reads, parameters: {},
      run(ctx) {
        target = documents.renderSheet(ctx, ref).targetId;
        if (documents.inspectSheet(ctx, ref).id !== target) throw new Error("Inspection disagrees with render");
      },
    });
    await runScript(script, { slice: sliceModel(model, reads, [], FEATURES), values: {}, scriptHash: "precedence" });
    return target;
  }

  it("prefers the id, then the exact number even if another title matches first", async () => {
    await expect(resolve("sheet-m101")).resolves.toBe("sheet-m101");
    await expect(resolve(" mechanical plan ")).resolves.toBe("second");
  });

  it("refuses duplicate titles and inconclusive partial title reads", async () => {
    await expect(resolve("shared")).rejects.toThrow(/ambiguous.*second.*third/);
    await expect(resolve("MECHANICAL PLAN", { ids: ["sheet-m101"] })).rejects.toThrow(/reads.kinds/);
    await expect(resolve("sheet-m101", { ids: ["sheet-m101"] })).resolves.toBe("sheet-m101");
  });
});

describe("partial sheet resolution in an isolated runner", () => {
  it("indexes a partial selection once without reusing its authorization on a later run", async () => {
    const reads = { ids: ["sheet-m101"] };
    const partial = sliceModel(runCmd(makeModel(), {
      type: "create_sheet", sheetId: "omitted", number: "X-001", name: "Other",
    }), reads, [], FEATURES);
    const keys = partial.sheetReads;
    if (!keys || keys === "all") throw new Error("Expected partial sheet reads");
    let visits = 0;
    const counted = keys.slice();
    keys.forEach((key, index) => Object.defineProperty(counted, index, {
      get() { visits++; return key; },
    }));
    const script = defineScript({
      kind: "layout", reads, parameters: {},
      run(ctx) {
        for (let i = 0; i < 100; i++) documents.inspectSheet(ctx, "M-101");
        documents.renderSheet(ctx, "M-101");
      },
    });
    const input = { slice: { ...partial, sheetReads: counted }, values: {}, scriptHash: "selection" };
    await runScript(script, input);
    expect(visits).toBeGreaterThan(0);
    expect(visits).toBeLessThanOrEqual(keys.length);
    const shadowed = runCmd(makeModel(), {
      type: "create_sheet", sheetId: "M-101", number: "X-001", name: "Now omitted",
    });
    const slice = sliceModel(shadowed, reads, [], FEATURES);
    await expect(runScript(script, { ...input, slice })).rejects.toThrow(/reads.kinds/);
  });

  async function run(ref: string, action: "render" | "mark" | "set", renumber?: string) {
    const model = runCmd(makeModel(), { type: "create_sheet", sheetId: "S-001", number: "UNREAD-007", name: "Unrequested plan" });
    const reads = { ids: ["sheet-m101", "view-mech", "vp-mech", "lvl-1"] };
    const slice = modelSliceSchema.parse(JSON.parse(JSON.stringify(sliceModel(model, reads, [], FEATURES))));
    expect(JSON.stringify(slice)).not.toMatch(/UNREAD-007|Unrequested plan|S-001/);
    const script = defineScript({
      kind: "layout", reads, parameters: {},
      run(ctx) {
        if (renumber) documents.setSheet(ctx, "sheet-m101", { number: renumber });
        if (action === "render") documents.renderSheet(ctx, ref);
        else if (action === "mark") markups.add(ctx, ref, { points: [{ x: 10, y: 10 }, { x: 20, y: 20 }] });
        else documents.exportModel(ctx, { format: "pdf", scope: { sheets: [ref] } });
      },
    });
    return runScript(script, { slice, values: {}, scriptHash: "number-scope" });
  }

  it("keeps a verified number usable alongside an unread sheet", async () => {
    await expect(run(" m-101 ", "render")).resolves.toMatchObject({ renders: [{ targetId: "sheet-m101" }] });
    await expect(run("M-101", "set")).resolves.toMatchObject({ exports: [{ scope: { sheetIds: ["sheet-m101"] } }] });
  });

  it.each(["render", "mark", "set"] as const)("refuses an unread ID collision after a renumber for %s", async action => {
    await expect(run("S-001", action, "S-001")).rejects.toThrow(/reads.kinds/);
  });

  it("does not use a number when a higher-priority ID was omitted from the start", async () => {
    const model = runCmd(makeModel(), { type: "create_sheet", sheetId: "M-101", number: "HIDDEN-008", name: "Unrequested plan" });
    const reads = { ids: ["sheet-m101"] };
    const slice = sliceModel(model, reads, [], FEATURES);
    expect(JSON.stringify(slice)).not.toMatch(/HIDDEN-008|Unrequested plan/);
    const script = defineScript({
      kind: "layout", reads, parameters: {},
      run(ctx) { documents.renderSheet(ctx, "M-101"); },
    });
    const pending = runScript(script, { slice, values: {}, scriptHash: "hidden-id" });
    await expect(pending).rejects.toThrow(/reads.kinds/);
    await expect(pending).rejects.not.toThrow(/HIDDEN-008|Unrequested plan/);
  });
});

it("places linework and assemblies on the sheet previewed by number", async () => {
  const model = runCmd(makeModel(), { type: "create_sheet", sheetId: "target", number: "MECHANICAL PLAN", name: "Details" });
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      const ref = "MECHANICAL PLAN";
      drafting.line(ctx, { view: ref, from: { x: units.mm(30), y: units.mm(30) }, to: { x: units.mm(50), y: units.mm(60) } });
      documents.placeDetailAssembly(ctx, ref, {
        id: "box", name: "Box", discipline: "structure", category: "Details", widthMm: 50, heightMm: 40,
        items: [{ kind: "rect", points: [{ x: 0, y: 0 }, { x: 50, y: 40 }] }],
      });
      documents.renderSheet(ctx, ref);
    },
  });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "drawing-owner" });
  if (out.kind !== "edits") throw new Error("Expected layout changes");
  expect(out.renders?.[0]?.targetId).toBe("target");
  const owners = out.batches.flatMap(b => b.commands).flatMap(c => c.type === "add_drawing_item" ? [c.ownerId] : []);
  expect(owners.length).toBeGreaterThan(1);
  expect(new Set(owners)).toEqual(new Set(["target"]));
});

it("keeps a whitespace-bearing ID intact through the preview and PDF output schema", async () => {
  const id = " sheet-m101 ";
  const model = runCmd(makeModel(), { type: "create_sheet", sheetId: id, number: "P-201", name: "Plumbing" });
  const reads = { ids: ["sheet-m101"] };
  const partial = defineScript({
    kind: "layout", reads, parameters: {},
    run(ctx) { documents.renderSheet(ctx, id); },
  });
  await expect(runScript(partial, { slice: sliceModel(model, reads), values: {}, scriptHash: "omitted-exact" })).rejects.toThrow(/reads.kinds/);
  const script = defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      documents.renderSheet(ctx, id);
      documents.exportModel(ctx, { format: "pdf", scope: { sheet: id } });
      documents.exportModel(ctx, { format: "pdf", scope: { sheets: [id, "sheet-m101"] } });
    },
  });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "exact-id" });
  expect(scriptOutputSchema.parse(out)).toMatchObject({
    renders: [{ targetId: id }],
    exports: [{ scope: { sheetId: id } }, { scope: { sheetIds: [id, "sheet-m101"] } }],
  });
});
