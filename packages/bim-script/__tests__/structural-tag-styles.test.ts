/**
 * @jest-environment node
 *
 * The structural tag style example: two steel beams tagged from the structural preset "Beam size and camber".
 * The cambered beam prints its camber after its section; the beam with none prints its section alone.
 *
 * Fails on the code before it: beams were not tag style kinds, so the kit refused the style, and `{struct.section}` and
 * `{struct.camber}` printed nothing on a beam.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, TAGS_STRUCTURAL_STYLES_FEATURE, executeCommand, tagLines, withUpgradePolicy, type ModelState, type Revision, type TagSpec } from "@permitzip/bim-kernel";
import { KIT_EXAMPLES, runScript, searchReference, sliceModel } from "../src";
import example from "../examples/structural-tag-styles";

async function applyExample(): Promise<ModelState> {
  const model: ModelState = { modelId: "structural-tags", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const out = await runScript(example, { slice: sliceModel(model, example.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, TAGS_STRUCTURAL_STYLES_FEATURE]), values: {}, scriptHash: "sha256:structural-tag-styles" });
  if (out.kind !== "edits") throw new Error(`Expected edits, got ${out.kind}`);
  return withUpgradePolicy(
    () => true,
    () => {
      let m = model;
      for (const batch of out.batches) {
        const result = executeCommand(m, batch);
        if (!result.ok) throw new Error(result.error.message);
        m = { ...result.model, revision: (m.revision + 1) as Revision };
      }
      return m;
    },
  );
}

describe("structural tag styles example", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("prints a camber only on the beam that has one, with no gap on the other", async () => {
    const m = await applyExample();
    const tags = Object.values(m.elements)
      .filter((e): e is Extract<typeof e, { kind: "drawing_item" }> => e.kind === "drawing_item" && e.shape === "tag" && e.tag !== undefined)
      .map((e) => e.tag as TagSpec);
    expect(tags).toHaveLength(2);
    const byMark = new Map(tags.map((t) => [(m.elements[t.elementId] as { values?: { mark?: string } }).values?.mark, tagLines(m, t)]));
    expect(byMark.get("B1")).toEqual(['W14X22 C=3/4"']);
    expect(byMark.get("B2")).toEqual(["W16X26"]);
  });

  it("is listed, and a search for it finds the preset's words", () => {
    expect(KIT_EXAMPLES.some((e) => e.name === "structural-tag-styles")).toBe(true);
    expect(searchReference("structural beam tag style camber").length).toBeGreaterThan(0);
  });
});
