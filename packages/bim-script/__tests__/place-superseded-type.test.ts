/**
 * @jest-environment node
 *
 * Placing an earlier built-in version (kept readable for models that have it) says which
 * version the library offers now, once per type: a script that named
 * `builtin:panelboard-125-208-1ph@1` got a panel 300 mm higher than it asked for.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, asRevision, withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { serverProtocol } from "@permitzip/bim-sync";
import { building, defineScript, equipment, runScript, sliceModel, units, type ScriptContext, type ScriptOutput } from "../src";

installFirstPartyAddOns();

function empty(): ModelState {
  const level = { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 } as unknown as BimElement;
  return { modelId: "place-superseded", revision: asRevision(1), elements: { L1: level }, connections: [], settings: DEFAULT_SETTINGS };
}

async function run(body: (ctx: ScriptContext) => void): Promise<ScriptOutput> {
  const script = defineScript({ kind: "layout", parameters: {}, reads: { all: true }, run: body });
  const slice = sliceModel(empty(), script.manifest.reads, [], serverProtocol().features);
  return withUpgradePolicy(() => true, () => runScript(script, { slice, values: {}, scriptHash: "sha256:place-superseded" }));
}

describe("equipment.place with an earlier built-in version", () => {
  it.each([1, 2])("places @%i and says once which version is current", async (revision) => {
    const type = `builtin:panelboard-125-208-1ph@${revision}`;
    const out = await run((ctx) => {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      for (const x of [0, 10]) equipment.place(ctx, { level: "L1", type, at: { x: units.ft(x), y: units.ft(0) }, height: units.ft(5) });
    });
    const notes = (out.report ?? []).filter((r) => r.label === "Earlier part type version");
    expect(notes).toHaveLength(1);
    expect(String(notes[0]?.value)).toContain(`${type} is an earlier version`);
    expect(String(notes[0]?.value)).toMatch(/offers builtin:panelboard-125-208-1ph@3 \(Mounting height is the bottom of the enclosure/);
  });

  it("still warns when the first placement was discarded with a local trial", async () => {
    const out = await run(ctx => {
      const place = () => equipment.place(ctx, { level: "L1", type: "builtin:panelboard-125-208-1ph@1", at: { x: units.ft(0), y: units.ft(0) }, height: units.ft(5) });
      ctx.history.begin();
      place();
      ctx.history.undo();
      place();
    });
    expect(out.report?.filter(r => r.label === "Earlier part type version")).toHaveLength(1);
  });

  it("says nothing for the current version", async () => {
    const out = await run((ctx) => {
      building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      equipment.place(ctx, { level: "L1", type: "builtin:panelboard-125-208-1ph@3", at: { x: units.ft(0), y: units.ft(0) }, height: units.ft(5) });
    });
    expect((out.report ?? []).filter((r) => r.label === "Earlier part type version")).toEqual([]);
  });
});
