/** @jest-environment node */
import { DEFAULT_SETTINGS, ELEMENTS_CREATE_FEATURE, classSolidsOf, executeCommand, withUpgradePolicy, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { activeClassRegistry } from "@permitzip/bim-kernel/registry";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { straightBarMat, type RebarMatSpec } from "@permitzip/bim-pack-structural";
import { building, defineScript, runScript, sliceModel, units } from "../src";

const spec: RebarMatSpec = {
  at: { x: units.mm(50), y: units.mm(100) }, xLength: units.mm(800), yLength: units.mm(600), diameter: units.mm(16),
  xCount: 3, yCount: 2, spacing: units.mm(200), lower: "y", bottomCenter: units.mm(-200), clearGap: units.mm(5), mark: "M",
};

it("models centered round bars at both axis heights without adding beams", async () => {
  installFirstPartyAddOns();
  let model: ModelState = { modelId: "test-mat", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const script = defineScript({
    kind: "layout", reads: { levels: true }, parameters: {},
    run(ctx) {
      const level = building.level(ctx, { name: "Pad", elevation: units.mm(1000) });
      building.rebarMat(ctx, { ...spec, level });
    },
  });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads, [], [ELEMENTS_CREATE_FEATURE]), values: {}, scriptHash: "sha256:mat-test" });
  if (out.kind !== "edits") throw new Error("Expected model edits");
  withUpgradePolicy(() => true, () => {
    for (const cmd of out.batches) {
      const res = executeCommand(model, cmd);
      if (!res.ok) throw new Error(res.error.message);
      model = { ...res.model, revision: (model.revision + 1) as Revision };
    }
  });
  const bars = Object.values(model.elements).filter(e => e.kind === "component").filter(e => e.classId === "struct.rebar");
  expect(bars).toHaveLength(5);
  const bounds = (mark: string) => {
    const bar = bars.find(b => b.values?.mark === mark)!;
    const body = classSolidsOf(bar, { elements: model.elements, floorMm: 1000 }, activeClassRegistry())?.[0]?.shape;
    if (body?.form !== "mesh") throw new Error("Missing bar mesh");
    return [0, 1, 2].map(i => {
      const coords = Array.from(body.positionsMm).filter((_, j) => j % 3 === i);
      return [Math.round(Math.min(...coords)), Math.round(Math.max(...coords))];
    });
  };
  expect(bounds("M-x-1")).toEqual([[-350, 450], [-108, -92], [813, 829]]);
  expect(bounds("M-y-2")).toEqual([[142, 158], [-200, 400], [792, 808]]);
});

it("refuses invalid dimensions and counts before allocating an id", () => {
  const id = jest.fn((s: string) => s);
  for (const patch of [{ xCount: 0 }, { yCount: 1.5 }, { xCount: 501 }, { xLength: units.mm(100) }, { clearGap: units.mm(-1) }, { spacing: units.mm(15) }]) {
    expect(() => straightBarMat("L1", { ...spec, ...patch }, id)).toThrow(/rebarMat/);
  }
  expect(id).not.toHaveBeenCalled();
});
