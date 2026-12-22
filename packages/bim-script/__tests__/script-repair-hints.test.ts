/**
 * @jest-environment node
 *
 * Opt-in repair hints for two known refusals (backlog H31). A script that asks
 * `scriptRefusalOf(err, { repairHint: true })` gets one fixed next step for
 * already_exists and element_not_found, naming the saved revision the script
 * read. Nothing retries, guesses a value or edits on the script's behalf, and
 * without the option the refusal reads exactly as before.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import type { ScriptReads } from "@permitzip/bim-library";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, runScript, scriptRefusalOf, sliceModel, units, type ScriptContext } from "../src";

installFirstPartyAddOns();

const features = new Set<string>(SERVER_FEATURES);
const withFeatures = <T>(fn: () => T): T => withUpgradePolicy((f) => features.has(f), fn);

/** Level L1 and one wall, saved at revision 7. */
function savedModel(): ModelState {
  let model: ModelState = { modelId: "repair-hints", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const command of [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "create_element", elementId: "w-1", kind: "wall", levelId: "L1", size: { thicknessMm: 150 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 3000, y: 0 } } },
  ] as const) {
    const made = withFeatures(() => executeCommand(model, command as never));
    if (!made.ok) throw new Error(made.error.message);
    model = made.model;
  }
  return { ...model, revision: asRevision(7) };
}

async function caught(body: (ctx: ScriptContext) => void, reads: ScriptReads, model = savedModel()): Promise<unknown> {
  const script = defineScript({ kind: "layout", reads, parameters: {}, run: (ctx) => body(ctx) });
  try {
    await withFeatures(() => runScript(script, { slice: sliceModel(model, script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:repair-hints" }));
  } catch (err) {
    return err;
  }
  throw new Error("The script was expected to stop, and it ran.");
}

describe("script-repair-hints: one fixed next step for a known refusal, only when asked", () => {
  it("a taken ID: use_fresh_id at the saved revision the script read", async () => {
    const model = savedModel();
    const err = await caught((ctx) => ctx.edit({ type: "create_level", levelId: "L1", name: "Again", elevationMm: 3000 }), { levels: true }, model);
    expect(scriptRefusalOf(err, { repairHint: true })).toEqual({
      kernel_code: "already_exists",
      element_ids: ["L1"],
      repair_hint: {
        action: "use_fresh_id",
        element_ids: ["L1"],
        revision: model.revision,
        text: `This edit reused an ID in what the script can see. This run started from saved revision ${model.revision}. If you mean to create a separate item, use ctx.id().`,
        next: 'ctx.id("<prefix>") as the id of a new element',
      },
    });
  });

  it("omitted and absent IDs give identical advice without disclosing whether the model has them", async () => {
    const move = (ctx: ScriptContext) => ctx.edit({ type: "move_elements", ids: ["w-1"], delta: { x: 100, y: 0 } });
    const saved = savedModel();
    const absent = { ...saved, elements: Object.fromEntries(Object.entries(saved.elements).filter(([id]) => id !== "w-1")) };
    const hint = scriptRefusalOf(await caught(move, { levels: true }, saved), { repairHint: true })?.repair_hint;
    expect(hint).toEqual({
      action: "add_to_reads", element_ids: ["w-1"], revision: 7,
      text: "This run did not request that ID explicitly. This run started from saved revision 7. If you have access, add the ID to reads.ids to check it. It may still be unavailable.",
      next: 'reads: { ids: ["w-1"] }',
    });
    expect(scriptRefusalOf(await caught(move, { levels: true }, absent), { repairHint: true })?.repair_hint).toEqual(hint);
    expect(scriptRefusalOf(await caught(move, { levels: true, ids: ["w-1"] }, absent), { repairHint: true })?.repair_hint?.action).toBe("check_id");
  });

  it("uses the typed sheet ID even when the kernel message omits it", async () => {
    const rename = (ctx: ScriptContext) => ctx.edit({ type: "set_sheet_properties", sheetId: "sheet-m101", name: "Revised" });
    const err = await caught(rename, { levels: true });
    expect(scriptRefusalOf(err, { repairHint: true })?.repair_hint).toMatchObject({ action: "add_to_reads", element_ids: ["sheet-m101"] });
    const allSheets = await caught(rename, { kinds: ["sheet"] });
    expect(scriptRefusalOf(allSheets, { repairHint: true })?.repair_hint?.action).toBe("check_id");
  });

  it("an ID the script reads but the model does not have: check_id, with no guessed replacement", async () => {
    const err = await caught((ctx) => ctx.edit({ type: "move_elements", ids: ["w-9"], delta: { x: 100, y: 0 } }), { levels: true, ids: ["w-9"] });
    expect(scriptRefusalOf(err, { repairHint: true })?.repair_hint).toEqual({
      action: "check_id",
      element_ids: ["w-9"],
      revision: 7,
      text: "The edit could not find a record in what this script can see. This run started from saved revision 7. Check the requested ID without guessing a replacement.",
      next: 'ctx.model.find("w-9")',
    });
  });

  it("identifies the missing tag target without treating the live annotation as missing", async () => {
    const err = await caught((ctx) => {
      ctx.edit({ type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", props: { level: "L1", scale: 48 } });
      ctx.edit({ type: "add_drawing_item", itemId: "tag", ownerId: "plan", shape: "tag", points: [{ x: 600, y: 700 }], tag: { elementId: "w-1", template: "mark", leader: true } });
      ctx.edit({ type: "update_drawing_item", itemId: "tag", tag: { elementId: "gone", template: "mark", leader: true } });
    }, { all: true });
    expect(scriptRefusalOf(err, { repairHint: true })).toMatchObject({
      kernel_code: "element_not_found", element_ids: ["tag", "gone"],
      repair_hint: { action: "check_id", element_ids: ["gone"], next: 'ctx.model.find("gone")' },
    });
  });

  it("does not mistake the existing ID named by a duplicate-name refusal for the requested ID", async () => {
    const err = await caught((ctx) => ctx.edit({ type: "create_level", levelId: "free-id", name: "Level 1", elevationMm: 3000 }), { levels: true, kinds: ["wall"] });
    expect(scriptRefusalOf(err, { repairHint: true })).toEqual({ kernel_code: "already_exists", element_ids: ["L1"] });
  });

  it("describes a collision with an unsaved edit without saying that ID existed at the saved revision", async () => {
    const err = await caught((ctx) => {
      ctx.edit({ type: "create_level", levelId: "new-id", name: "Test floor", elevationMm: 3000 });
      ctx.edit({ type: "create_level", levelId: "new-id", name: "Another test floor", elevationMm: 5000 });
    }, { levels: true });
    const hint = scriptRefusalOf(err, { repairHint: true })?.repair_hint;
    expect(hint).toMatchObject({ action: "use_fresh_id", element_ids: ["new-id"], revision: 7 });
    expect(hint?.text).toContain("This run started from saved revision 7");
    expect(hint?.text).not.toContain("exists at revision");
  });

  it("without the option, and for any other refusal, the result is unchanged", async () => {
    const taken = await caught((ctx) => ctx.edit({ type: "create_level", levelId: "L1", name: "Again", elevationMm: 3000 }), { levels: true });
    expect(scriptRefusalOf(taken)).toEqual({ kernel_code: "already_exists", element_ids: ["L1"] });
    expect(scriptRefusalOf(taken, { repairHint: false })).toEqual({ kernel_code: "already_exists", element_ids: ["L1"] });
    const misfit = await caught((ctx) => {
      const walls = building.walls(ctx, { level: "L1", points: [{ x: units.ft(0), y: units.ft(20) }, { x: units.ft(10), y: units.ft(20) }], thickness: units.in(6), height: units.ft(9) });
      building.door(ctx, { wall: walls.element(1), along: units.ft(9.5), width: units.in(36) });
    }, { levels: true, kinds: ["wall", "opening"] });
    const refusal = scriptRefusalOf(misfit, { repairHint: true });
    expect(refusal?.kernel_code).toBe("invalid_value");
    expect(refusal).not.toHaveProperty("repair_hint");
  });

  it("each remedy works when the script follows it: a fresh ID creates the level, and reading the ID lets the move run", async () => {
    const steps = async (reads: ScriptReads, body: (ctx: ScriptContext) => void): Promise<number> => {
      const script = defineScript({ kind: "layout", reads, parameters: {}, run: (ctx) => body(ctx) });
      const out = await withFeatures(() => runScript(script, { slice: sliceModel(savedModel(), script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:repair-hints" }));
      if (out.kind !== "edits") throw new Error("A layout script returns edits.");
      return out.steps;
    };
    const level = (ctx: ScriptContext, levelId: string) => ctx.edit({ type: "create_level", levelId, name: "Roof", elevationMm: 9000 });
    expect(scriptRefusalOf(await caught((ctx) => level(ctx, "L1"), { levels: true }), { repairHint: true })?.repair_hint?.action).toBe("use_fresh_id");
    expect(await steps({ levels: true }, (ctx) => level(ctx, ctx.id("level")))).toBe(1);
    const move = (ctx: ScriptContext) => ctx.edit({ type: "move_elements", ids: ["w-1"], delta: { x: 100, y: 0 } });
    const hint = scriptRefusalOf(await caught(move, { levels: true }), { repairHint: true })?.repair_hint;
    expect(hint?.action).toBe("add_to_reads");
    expect(await steps({ levels: true, ids: [...(hint?.element_ids ?? [])] }, move)).toBe(1);
  });

  it("a caught hint changes nothing by itself: the script chooses the next edit", async () => {
    const script = defineScript({
      kind: "layout",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        try {
          ctx.edit({ type: "create_level", levelId: "L1", name: "Roof", elevationMm: 9000 });
        } catch (err) {
          ctx.report("hint", scriptRefusalOf(err, { repairHint: true })?.repair_hint?.action ?? "none");
        }
      },
    });
    const out = await withFeatures(() => runScript(script, { slice: sliceModel(savedModel(), script.manifest.reads, [], SERVER_FEATURES), values: {}, scriptHash: "sha256:repair-hints" }));
    if (out.kind !== "edits") throw new Error("A layout script returns edits.");
    expect(out.steps).toBe(0);
    expect(out.report).toEqual([{ label: "hint", value: "use_fresh_id" }]);
  });
});
