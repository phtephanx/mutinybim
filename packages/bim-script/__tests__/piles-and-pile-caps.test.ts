/**
 * @jest-environment node
 *
 * building.pile and building.footing's pile cap class (idea bank #78): a script puts
 * a pile cap over piles. The cap is a footing of class struct.pile_cap
 * with its thickness; each pile a component in the "pile" category of class
 * struct.pile, its diameter as its width and depth and its length in
 * struct.pile_length_mm. The reference lists the pile with a worked example.
 *
 * Fails on main: the kit had no pile, and no pile cap class to give a footing.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE, executeCommand, withUpgradePolicy, type BimElement, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { building, defineScript, KIT_ENTRIES, KIT_EXAMPLES, runScript, searchReference, sliceModel, units } from "../src";

const FT = 304.8;
const IN = 25.4;

async function apply(model: ModelState, run: (ctx: Parameters<typeof building.pile>[0]) => void): Promise<ModelState> {
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["column", "component"] }, parameters: {}, run });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE, ELEMENTS_CREATE_FEATURE]), values: {}, scriptHash: "sha256:piles-and-pile-caps" });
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

const empty = (): ModelState => ({ modelId: "piles", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS });
const of = (m: ModelState, id: string): Extract<BimElement, { kind: "component" }> => {
  const e = m.elements[id];
  if (e?.kind !== "component") throw new Error(`${id} is not a component`);
  return e;
};

describe("building.pile and pile caps", () => {
  beforeAll(() => installFirstPartyAddOns());

  it("puts a pile cap and four piles under a column", async () => {
    let cap = "";
    let piles: string[] = [];
    const m = await apply(empty(), (ctx) => {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      cap = building.footing(ctx, { level, at: { x: units.ft(10), y: units.ft(10) }, width: units.ft(7), thickness: units.in(36), baseOffset: units.in(-8), mark: "PC1", classId: "struct.pile_cap" });
      piles = [8, 12].flatMap((x) => [8, 12].map((y) => building.pile(ctx, { level, at: { x: units.ft(x), y: units.ft(y) }, diameter: units.in(16), length: units.ft(40), baseOffset: units.in(-38), mark: `P-${x}-${y}` })));
    });
    expect(of(m, cap)).toMatchObject({ category: "footing", classId: "struct.pile_cap", values: { mark: "PC1" } });
    expect(of(m, cap).size.x).toBeCloseTo(7 * FT, 6);
    expect(of(m, cap).size.y).toBeCloseTo(7 * FT, 6);
    expect(of(m, cap).values?.["struct.footing_thickness_mm"]).toBeCloseTo(36 * IN, 6);
    expect(piles).toHaveLength(4);
    for (const id of piles) {
      const pile = of(m, id);
      expect(pile).toMatchObject({ category: "pile", classId: "struct.pile" });
      expect(pile.size.x).toBeCloseTo(16 * IN, 6);
      expect(pile.size.y).toBeCloseTo(16 * IN, 6);
      expect(pile.values?.["struct.pile_length_mm"]).toBeCloseTo(40 * FT, 6);
      expect(pile.placement?.kind === "point" ? pile.placement.offsetMm : null).toBeCloseTo(-38 * IN, 6);
    }
  });

  it("accepts an explicit pile parameter and refuses a missing length", async () => {
    let id = "";
    const m = await apply(empty(), (ctx) => {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      const spec = { level, at: { x: units.ft(0), y: units.ft(0) }, diameter: units.in(12) };
      expect(() => building.pile(ctx, spec)).toThrow(/length must be more than zero/);
      expect(() => building.pile(ctx, { ...spec, values: { "struct.pile_length_mm": -4 } })).toThrow(/length must be more than zero/);
      id = building.pile(ctx, { ...spec, values: { "struct.pile_length_mm": 7100 } });
    });
    expect(of(m, id).values?.["struct.pile_length_mm"]).toBe(7100);
  });

  it("says what to give when a pile has no diameter or length", async () => {
    await apply(empty(), (ctx) => {
      const level = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.ft(0) });
      expect(() => building.pile(ctx, { level, at: { x: units.ft(0), y: units.ft(0) }, diameter: units.in(0) })).toThrow(/diameter must be more than zero/);
      expect(() => building.pile(ctx, { level, at: { x: units.ft(0), y: units.ft(0) }, diameter: units.in(16), length: units.ft(0) })).toThrow(/length must be more than zero/);
    });
  });

  it("is in the reference, with a worked example script", () => {
    const names = KIT_ENTRIES.map((e) => e.name);
    expect(names).toContain("building.pile");
    const caps = searchReference("pile cap", 3).map((hit) => hit.name);
    expect(caps).toContain("building.footing");
    expect(caps).toContain("building.pile");
    expect(searchReference("pile cap over four piles", 3)).toContainEqual(expect.objectContaining({ kind: "example", name: "piles-and-pile-caps" }));
    expect(KIT_EXAMPLES.find((x) => x.name === "piles-and-pile-caps")?.source).toMatch(/building\.pile\(/);
  });
});
