/**
 * @jest-environment node
 *
 * `building.moveMembers` and `building.copyMembers` move and copy whole beams
 * and columns: one edit each, lengths and sections kept, new ids for copies.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, runScript, sliceModel, units, type ScriptContext, type ScriptOutput } from "../src";

installFirstPartyAddOns();

const features = new Set<string>(SERVER_FEATURES);
const withFeatures = <T>(fn: () => T): T => withUpgradePolicy((f) => features.has(f), fn);

function apply(model: ModelState, command: Command): ModelState {
  const done = withFeatures(() => executeCommand(model, command));
  if (!done.ok) throw new Error(done.error.message);
  return done.model;
}

function fixture(): ModelState {
  let m: ModelState = { modelId: "member-move", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = apply(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = apply(m, { type: "create_element", elementId: "b1", kind: "beam", levelId: "L1", size: { widthMm: 203, depthMm: 457 }, values: { mark: "B1" }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } } } as Command);
  return m;
}

async function run(body: (ctx: ScriptContext) => void): Promise<ModelState> {
  const model = fixture();
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["beam"] }, parameters: {}, run: body });
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  const output = (await withFeatures(() => runScript(script, { slice, values: {}, scriptHash: "sha256:member-move" }))) as ScriptOutput;
  if (output.kind !== "edits") throw new Error(`expected edits, got ${output.kind}`);
  return output.batches.reduce(apply, model);
}

const at = (x: number, y: number) => ({ x: units.mm(x), y: units.mm(y) });

it("moves a beam whole and copies it under a new id with no mark", async () => {
  let ids: string[] = [];
  const after = await run((ctx) => {
    building.moveMembers(ctx, "b1", at(1000, 500));
    ids = building.copyMembers(ctx, ["b1"], at(0, 3000));
  });
  const [copy] = ids;
  const source = after.elements["b1"];
  const made = after.elements[copy ?? ""];
  if (source?.kind !== "beam" || made?.kind !== "beam") throw new Error("expected two beams");
  expect([source.start, source.end]).toEqual([{ x: 1000, y: 500 }, { x: 7000, y: 500 }]);
  expect([made.start, made.end]).toEqual([{ x: 1000, y: 3500 }, { x: 7000, y: 3500 }]);
  expect([made.widthMm, made.depthMm, made.values]).toEqual([203, 457, {}]);
});
