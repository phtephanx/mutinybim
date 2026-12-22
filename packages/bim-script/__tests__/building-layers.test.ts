/**
 * @jest-environment node
 *
 * `building.layers` reads a wall's or slab's material layers, exterior (or top) first, and says whether they add up
 * to its thickness with the tolerance the IFC import and export use (10 mm, or 2 % of a thicker element). Read on
 * Showcase G-917, whose walls and slab came in from a synthetic IFC file.
 */
import { ELEMENTS_CORE_FEATURE } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { building, defineScript, runScript, sliceModel, type ElementLayers } from "../src";

const showcase = createShowcaseDemoModel("building-layers");

async function read(elements: typeof showcase.elements, ids: readonly string[]) {
  const got: Record<string, ElementLayers | null> = {};
  const script = defineScript({ kind: "layout", reads: { levels: true, kinds: ["wall", "slab", "element_type"] }, parameters: {}, run(ctx) {
    for (const id of ids) got[id] = building.layers(ctx, id);
    ctx.report("layers", ids.length);
  } });
  const slice = sliceModel({ ...showcase, elements }, script.manifest.reads, [], [ELEMENTS_CORE_FEATURE]);
  await runScript(script, { slice, values: {}, scriptHash: "sha256:building-layers" });
  return got;
}

it("reads W-1's layers and face, S-1's top first, and null for W-3, which came in without them", async () => {
  const got = await read(showcase.elements, ["imp.g917.g917-w1", "imp.g917.g917-s1", "imp.g917.g917-w3"]);
  expect(got["imp.g917.g917-w1"]).toMatchObject({
    name: "Brick cavity wall 300", exteriorSide: "right", totalMm: 300, thicknessMm: 300, toleranceMm: 10, fits: true,
    layers: [
      // The colour its file states, and grey for the cavity, which states none.
      { material: "Facing brick", color: "#a4553a", opacity: 1, thicknessMm: 102.5, function: null },
      { material: "Ventilated cavity", color: "#a6a6a6", thicknessMm: 50, function: "air_gap" },
      { material: "Mineral wool batt", thicknessMm: 100, function: "insulation" },
      { material: "Concrete block", thicknessMm: 47.5, function: "structure" },
    ],
  });
  expect(got["imp.g917.g917-s1"]?.layers.map((l) => l.material)).toEqual(["Sand-cement screed", "Concrete C30/37"]);
  expect(got["imp.g917.g917-s1"]?.exteriorSide).toBeNull();
  expect(got["imp.g917.g917-w3"]).toBeNull();
});

it("says the layers no longer fit once the wall is more than 10 mm thicker, as the IFC export does", async () => {
  const w1 = showcase.elements["imp.g917.g917-w1"];
  if (w1?.kind !== "wall") throw new Error("no W-1");
  const at = async (thickness: number) => (await read({ ...showcase.elements, [w1.id]: { ...w1, thickness } }, [w1.id]))[w1.id]?.fits;
  expect(await at(310)).toBe(true);
  expect(await at(310.5)).toBe(false);
});
