/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, type ModelState } from "@permitzip/bim-kernel";
import { defineScript, documents, drafting, runScript, sliceModel, units } from "../src";

it("keeps two separate scripted placements independent within one view", async () => {
  const model: ModelState = { modelId: "placements", revision: asRevision(0), settings: DEFAULT_SETTINGS, elements: {}, connections: [] };
  const script = defineScript({
    kind: "layout", reads: {}, parameters: {},
    run(ctx) {
      const view = drafting.view(ctx, { name: "Drawing", scale: 20 });
      const def = {
        id: "box", name: "Box", discipline: "structure", category: "Details", widthMm: 500, heightMm: 400,
        items: [{ kind: "rect" as const, points: [{ x: 0, y: 0 }, { x: 500, y: 400 }] as const }],
      };
      for (const x of [0, 1000]) documents.placeDetailAssembly(ctx, view, def, { origin: { x: units.mm(x), y: units.mm(0) } });
    },
  });
  const out = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "sha256:place-detail" });
  if (out.kind !== "edits") throw new Error("Expected two placements");
  const groups = out.batches.flatMap((b) => b.commands).flatMap((c) => c.type === "add_drawing_item" ? [c.detailGroup] : []);
  expect(groups).toHaveLength(2);
  expect(groups.every(Boolean)).toBe(true);
  expect(new Set(groups).size).toBe(2);
});
