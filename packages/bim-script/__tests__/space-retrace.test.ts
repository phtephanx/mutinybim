/** @jest-environment node */
import { asElementId, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, checkScriptOutput, defineScript, runScript, sliceModel, units, type ScriptDefinition } from "../src";

const features = serverProtocol().features;
const execute = (model: ModelState, script: ScriptDefinition) =>
  runScript(script, { slice: sliceModel(model, script.manifest.reads, [], features), values: {}, scriptHash: "sample" });
const at = (x: number, y: number) => ({ x: units.m(x), y: units.m(y) });

async function preview(model: ModelState, script: ScriptDefinition): Promise<ModelState> {
  let after: ModelState | undefined;
  const result = checkScriptOutput(model, await execute(model, script), { features, pictures: false, onAfterEdits(m) { after = m; } });
  if (!result.ok || !after) throw Error(JSON.stringify(result));
  return after;
}

it("repairs the same bounded space from its saved seed and follows later edits without changing its zone", async () => {
  const empty: ModelState = { modelId: "studio", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const m = await preview(empty, defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) {
      const level = building.level(ctx, { id: "L", name: "Entry", elevation: units.m(0) });
      building.level(ctx, { id: "L2", name: "Upper", elevation: units.m(4) });
      building.walls(ctx, { level, points: [at(0, 0), at(6, 0), at(6, 4), at(0, 4)], closed: true, height: units.m(3), thickness: units.mm(200) });
      building.wall(ctx, { level, from: at(3, 0), to: at(3, 4), thickness: units.mm(250), height: units.mm(500), base: { offset: units.mm(-500) } });
      building.spaceInWalls(ctx, { level, id: "studio", inside: at(1, 2), name: "Studio", number: "101", occupants: 3 });
      ctx.edit({ type: "create_zone", zoneId: "zone", purpose: "thermal", name: "Suite", spaceIds: ["studio"] });
    },
  }));
  const s = m.elements.studio;
  if (s?.kind !== "space" || s.bounds.kind !== "bounded") throw Error("Expected a bounded room");
  expect(Math.max(...s.bounds.outline.map(p => p.x))).toBe(5900);
  const stale = { ...m, elements: { ...m.elements, studio: { ...s, bounds: { ...s.bounds, outline: s.bounds.outline.map(p => ({ ...p, x: Math.min(p.x, 2875) })) } } } };
  const fixed = await preview(stale, defineScript({
    kind: "layout", reads: { all: true }, parameters: {},
    run(ctx) { building.editSpace(ctx, "studio", { retrace: true }); },
  }));
  expect(fixed.elements.studio).toMatchObject({ id: "studio", bounds: s.bounds, occupants: 3 });
  expect(fixed.elements.zone).toEqual(m.elements.zone);
  const edge = s.bounds.boundary[1]!;
  const moved = withUpgradePolicy(() => true, () => executeCommand(fixed, { type: "set_element_thickness", elementIds: [edge.elementId], thicknessMm: 300 }));
  if (!moved.ok) throw Error(moved.error.message);
  const updated = moved.model.elements.studio;
  if (updated?.kind !== "space" || updated.bounds.kind !== "bounded") throw Error("Room no longer follows its walls");
  expect(Math.max(...updated.bounds.outline.map(p => p.x))).toBe(5850);
  const retry = withUpgradePolicy(() => true, () => executeCommand(fixed, { type: "edit_space", spaceId: "studio", retrace: true }));
  expect(retry).toMatchObject({ ok: false, error: { message: expect.stringContaining("Nothing to change") } });
  await expect(execute(stale, defineScript({
    kind: "layout", reads: { kinds: ["space"] }, parameters: {},
    run(ctx) { building.editSpace(ctx, "studio", { retrace: true }); },
  }))).rejects.toThrow(/complete working model/);
  // A raw step can see the room and walls yet omit other bounding kinds. It needs the same guard as the helper.
  await expect(execute(stale, defineScript({
    kind: "layout", reads: { kinds: ["space", "wall", "level"] }, parameters: {},
    run(ctx) { ctx.edit({ type: "edit_space", spaceId: "studio", retrace: true }); },
  }))).rejects.toThrow(/complete working model/);
  const wrongLevel = { ...stale, elements: { ...stale.elements, studio: { ...stale.elements.studio, levelId: asElementId("L2") } } };
  const mismatch = withUpgradePolicy(() => true, () => executeCommand(wrongLevel, { type: "edit_space", spaceId: "studio", retrace: true }));
  expect(mismatch).toMatchObject({ ok: false, error: { code: "invalid_value", message: expect.stringContaining("level") } });
});
