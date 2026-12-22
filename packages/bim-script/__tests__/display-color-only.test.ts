/**
 * @jest-environment node
 *
 * A script reads `displayColorOnly` on a material (as an IFC import marks the materials it makes from its file's
 * colours), can save it, and clears it by saving the material without it: `rendering.defineMaterial` writes only
 * what its spec gives.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import { defineScript, rendering, runScript, sliceModel, type ScriptContext } from "../src";

beforeAll(() => installFirstPartyAddOns());

const EMPTY: ModelState = { modelId: "display-colour", revision: 1 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };

async function inScript<T>(read: (ctx: ScriptContext) => T): Promise<T> {
  let captured: { readonly value: T } | undefined;
  const script = defineScript({
    kind: "layout",
    reads: { all: true },
    parameters: {},
    run(ctx) {
      captured = { value: read(ctx) };
      ctx.report("read", "done");
    },
  });
  const out = await runScript(script, { slice: sliceModel(EMPTY, { all: true }, [], Object.values(PROTOCOL_FEATURES)), values: {}, scriptHash: "sha256:display-colour" });
  if (out.kind !== "edits" || !captured) throw new Error(`unexpected ${out.kind}`);
  return captured.value;
}

it("reads the marker, and saving the material again without it clears it", async () => {
  const read = await inScript((ctx) => {
    rendering.defineMaterial(ctx, { id: "project.board", name: "Board", color: "#b99b6b", displayColorOnly: true });
    const marked = rendering.material(ctx, "project.board")?.displayColorOnly;
    rendering.defineMaterial(ctx, { id: "project.board", name: "Board", color: "#b99b6b", reflectance: 0.4 });
    return { marked, after: rendering.material(ctx, "project.board") };
  });
  expect(read.marked).toBe(true);
  expect(read.after).toMatchObject({ reflectance: 0.4 });
  expect(read.after?.displayColorOnly).toBeUndefined();
});
