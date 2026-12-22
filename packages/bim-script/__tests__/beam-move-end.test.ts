/**
 * @jest-environment node
 *
 * `building.moveBeamEnd` stretches or shortens one end of an existing straight
 * beam, as dragging its end grip does: one `set_element_placement`, the other
 * end, section, roll and end heights kept. Fails on the previous kit: it had
 * no such function, so a script had to copy a beam's whole placement by hand.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { defineScript, runScript, sliceModel, building, units, type ScriptContext, type ScriptOutput } from "../src";

installFirstPartyAddOns();

const features = new Set<string>(SERVER_FEATURES);
const withFeatures = <T>(fn: () => T): T => withUpgradePolicy((f) => features.has(f), fn);

function apply(model: ModelState, command: Command): ModelState {
  const done = withFeatures(() => executeCommand(model, command));
  if (!done.ok) throw new Error(done.error.message);
  return done.model;
}

function fixture(): ModelState {
  let m: ModelState = { modelId: "beam-move-end", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = apply(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = apply(m, { type: "create_element", elementId: "b1", kind: "beam", levelId: "L1", size: { widthMm: 203, depthMm: 457 }, values: { mark: "B1" }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } } as Command);
  m = apply(m, { type: "set_element_placement", elementId: "b1", placement: { kind: "line", levelId: "L1", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, startOffsetMm: -100, endOffsetMm: -250, lateral: "center", vertical: "top", rollDeg: 15 } } as Command);
  m = apply(m, { type: "create_element", elementId: "w1", kind: "wall", levelId: "L1", size: { thicknessMm: 150, heightMm: 2400 }, placement: { kind: "line", start: { x: 0, y: 3000 }, end: { x: 6000, y: 3000 } } } as Command);
  return m;
}

async function run(model: ModelState, body: (ctx: ScriptContext) => void): Promise<{ output: ScriptOutput; after: ModelState }> {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["beam", "wall"] }, parameters: {}, run: body });
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  const output = (await withFeatures(() => runScript(script, { slice, values: {}, scriptHash: "sha256:beam-move-end" }))) as ScriptOutput;
  if (output.kind !== "edits") throw new Error(`expected edits, got ${output.kind}`);
  let after = model;
  for (const batch of output.batches) after = apply(after, batch);
  return { output, after };
}

const mm = (v: number) => units.mm(v);
const beam = (m: ModelState) => {
  const el = m.elements["b1"];
  if (el?.kind !== "beam") throw new Error("not a beam");
  return el;
};

describe("building.moveBeamEnd", () => {
  it("stretches the end; the start, heights, roll, section and values stay", async () => {
    const { after } = await run(fixture(), (ctx) => building.moveBeamEnd(ctx, "b1", "end", { x: mm(9000), y: mm(0) }));
    const b = beam(after);
    expect([b.start, b.end]).toEqual([{ x: 0, y: 0 }, { x: 9000, y: 0 }]);
    expect(b.placement).toMatchObject({ kind: "line", startOffsetMm: -100, endOffsetMm: -250, rollDeg: 15, levelId: "L1" });
    expect([b.widthMm, b.depthMm, b.values]).toEqual([203, 457, { mark: "B1" }]);
  });

  it("moves the start without moving the end", async () => {
    const { after } = await run(fixture(), (ctx) => building.moveBeamEnd(ctx, "b1", "start", { x: mm(-2000), y: mm(500) }));
    expect([beam(after).start, beam(after).end]).toEqual([{ x: -2000, y: 500 }, { x: 6000, y: 0 }]);
  });

  it("rejects an unknown endpoint instead of writing to another placement key", async () => {
    await expect(run(fixture(), (ctx) => building.moveBeamEnd(ctx, "b1", "rollDeg" as "end", { x: mm(1), y: mm(1) }))).rejects.toThrow(/start or end/);
  });

  it("is refused in words for a wall, a missing id and a zero-length result", async () => {
    await expect(run(fixture(), (ctx) => building.moveBeamEnd(ctx, "w1", "end", { x: mm(1), y: mm(1) }))).rejects.toThrow(/not a beam/);
    await expect(run(fixture(), (ctx) => building.moveBeamEnd(ctx, "nope", "end", { x: mm(1), y: mm(1) }))).rejects.toThrow(/isn't in the script's model/);
    await expect(run(fixture(), (ctx) => building.moveBeamEnd(ctx, "b1", "end", { x: mm(0), y: mm(0) }))).rejects.toThrow(/no length/);
  });
});
