/**
 * @jest-environment node
 *
 * `building.walls` and `building.wall` take an `id` that every wall's id
 * starts with (`<id>-1`, `<id>-2`…), sent as `create_elements`' `idPrefix`.
 * A prefix too long for the batch's last id is refused in the run, in the
 * kernel's own words, before anything is staged; one that fits exactly makes
 * whole ids of 200 characters. Before, the kit staged ids over 200 characters
 * that a later merge proposal refused.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENT_ID_MAX_LENGTH, asRevision, executeCommand, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { building, defineScript, runScript, sliceModel, units, type ScriptContext, type ScriptOutput } from "../src";

installFirstPartyAddOns();

const features = new Set<string>(SERVER_FEATURES);
const withFeatures = <T>(fn: () => T): T => withUpgradePolicy((f) => features.has(f), fn);

function modelWithLevel(): ModelState {
  const empty: ModelState = { modelId: "walls-id-prefix", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const made = withFeatures(() => executeCommand(empty, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 }));
  if (!made.ok) throw new Error(made.error.message);
  return made.model;
}

async function run(body: (ctx: ScriptContext) => void): Promise<ScriptOutput> {
  const model = modelWithLevel();
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["wall"] }, parameters: {}, run: body });
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES);
  return (await withFeatures(() => runScript(script, { slice, values: {}, scriptHash: "sha256:walls-id-prefix" }))) as ScriptOutput;
}

/** Corners along x for `legs` walls, 3 m each. */
const along = (legs: number) => Array.from({ length: legs + 1 }, (_, i) => ({ x: units.m(i * 3), y: units.m(0) }));

describe("a wall chain's id prefix", () => {
  it("of exactly 200 less the longest suffix makes whole ids, the last exactly 200 characters", async () => {
    const prefix = "p".repeat(ELEMENT_ID_MAX_LENGTH - "-10".length);
    const output = await run((ctx) => {
      building.walls(ctx, { id: prefix, level: "L1", points: along(10) });
    });
    if (output.kind !== "edits") throw new Error(`expected edits, got ${output.kind}`);
    const command = output.batches[0]?.commands[0];
    expect(command).toMatchObject({ type: "create_elements", idPrefix: prefix });
    let after = modelWithLevel();
    for (const batch of output.batches) {
      const done = withFeatures(() => executeCommand(after, batch));
      if (!done.ok) throw new Error(done.error.message);
      after = done.model;
    }
    const ids = Object.keys(after.elements).filter((id) => after.elements[id]?.kind === "wall");
    expect(ids).toHaveLength(10);
    expect(ids).toContain(`${prefix}-10`);
    expect(Math.max(...ids.map((id) => id.length))).toBe(ELEMENT_ID_MAX_LENGTH);
  });

  it("one character longer is refused in the run, in the kernel's words", async () => {
    const prefix = "p".repeat(ELEMENT_ID_MAX_LENGTH - "-10".length + 1);
    await expect(
      run((ctx) => {
        building.walls(ctx, { id: prefix, level: "L1", points: along(10) });
      }),
    ).rejects.toThrow(
      `Step 1 (create_elements) was refused: The id prefix is 198 characters, so the last of the 10 walls would get an id of 201 characters (the prefix, then "-10"); an element id holds at most 200. Use a prefix of 197 characters or fewer`,
    );
  });

  it("on a single wall (building.wall) leaves room for its -1", async () => {
    await expect(
      run((ctx) => {
        building.wall(ctx, { id: "p".repeat(199), level: "L1", from: { x: units.m(0), y: units.m(0) }, to: { x: units.m(4), y: units.m(0) } });
      }),
    ).rejects.toThrow(
      `Step 1 (create_elements) was refused: The id prefix is 199 characters, so the wall would get an id of 201 characters (the prefix, then "-1"); an element id holds at most 200. Use a prefix of 198 characters or fewer`,
    );
  });

  it("an ordinary prefix makes the same ids as before", async () => {
    const output = await run((ctx) => {
      building.walls(ctx, { id: "room-a", level: "L1", points: along(3) });
    });
    if (output.kind !== "edits") throw new Error(`expected edits, got ${output.kind}`);
    let after = modelWithLevel();
    for (const batch of output.batches) {
      const done = withFeatures(() => executeCommand(after, batch));
      if (!done.ok) throw new Error(done.error.message);
      after = done.model;
    }
    expect(Object.keys(after.elements).filter((id) => after.elements[id]?.kind === "wall").sort()).toEqual(["room-a-1", "room-a-2", "room-a-3"]);
  });
});
