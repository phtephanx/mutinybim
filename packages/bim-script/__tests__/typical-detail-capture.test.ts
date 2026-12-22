/** @jest-environment node */
import { DEFAULT_SETTINGS, asRevision, executeCommand, type Command, type ModelState } from "@permitzip/bim-kernel";
import { defineScript, documents, runScript, sliceModel } from "../src";
import example from "../examples/typical-detail-capture";

const empty: ModelState = { modelId: "typical", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
const options = { id: "detail", name: "Detail", category: "Detail", discipline: "structure" };

function apply(model: ModelState, command: Command): ModelState {
  const result = executeCommand(model, command);
  if (!result.ok) throw new Error(result.error.message);
  return result.model;
}

it("runs the example, captures its own new drawing with no input reads and places a full copy", async () => {
  const output = await runScript(example, { slice: sliceModel(empty, example.manifest.reads), values: {}, scriptHash: "sha256:detail" });
  if (output.kind !== "edits") throw new Error("No edits");
  const commands = output.batches.flatMap((batch) => batch.commands);
  const drawn = commands.filter((command) => command.type === "add_drawing_item");
  // drafting.rect emits four separate lines. Two rectangles are copied once.
  expect(drawn).toHaveLength(16);
  expect(drawn.slice(8).map((c) => c.points)).toEqual(drawn.slice(0, 8).map((c) => c.points.map(({ x, y }) => ({ x: x - 2000, y: y - 1000 }))));
  expect(new Set(drawn.map((item) => item.ownerId)).size).toBe(2);
  expect(new Set(drawn.map((item) => item.itemId)).size).toBe(16);
});

it("requires complete drawing reads for an existing view while allowing an explicit subset", async () => {
  let model = apply(empty, { type: "create_view", viewId: "v", viewType: "detail", name: "View" });
  for (const itemId of ["a", "b"]) {
    model = apply(model, { type: "add_drawing_item", itemId, ownerId: "v", shape: "line", points: [{ x: 0, y: 0 }, { x: 20, y: 30 }] });
  }
  const script = defineScript({
    kind: "layout",
    reads: { ids: ["v", "a"] },
    parameters: {},
    run(ctx) {
      const one = documents.captureDetailAssembly(ctx, "v", { ...options, itemIds: ["a"] });
      expect(one).toMatchObject({ ok: true, itemCount: 1 });
      expect(documents.captureDetailAssembly(ctx, "v", { ...options, itemIds: ["a", "b"] }).ok).toBe(false);
      documents.captureDetailAssembly(ctx, "v", options);
    },
  });
  await expect(runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "sha256:detail-read" })).rejects.toThrow(/drawing_item/);
});
