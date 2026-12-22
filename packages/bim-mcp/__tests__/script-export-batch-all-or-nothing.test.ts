/**
 * @jest-environment node
 *
 * #800: a script that asks for two exports, where the target refuses the
 * second, writes nothing. The refusal says "Nothing was written", and the
 * export folder agrees, so no file is left on disk that the answer doesn't
 * name.
 *
 * Fails on main: the first file was persisted before the second request was
 * refused.
 *
 * Saving the whole batch after building it saves files back to back, often in
 * one millisecond: two exports with the same file name still get two files.
 */
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { defineScript, documents, runScript, sliceModel, type ScriptExportRequest } from "@permitzip/bim-script";
import { localScriptFileExporter } from "../src/local/export-files";

it("writes no file when a later export in the batch is refused", async () => {
  const model = createShowcaseDemoModel("showcase-export-batch-800");
  const script = defineScript({
    kind: "layout",
    reads: { levels: true, kinds: ["wall"] },
    parameters: {},
    run(ctx) {
      documents.exportModel(ctx, { format: "ifc", fileName: "batch-first.ifc" });
      documents.exportModel(ctx, { format: "ifc", scope: { level: "Level 1" }, fileName: "batch-second.ifc" });
    },
  });
  const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "export-batch-800" });
  if (output.kind !== "edits") throw new Error(`expected edits, got ${output.kind}`);
  const requests = output.exports ?? [];
  expect(requests).toHaveLength(2);

  const outDir = await mkdtemp(path.join(tmpdir(), "mutinybim-export-batch-"));
  try {
    const exporter = localScriptFileExporter(outDir);
    await expect(exporter(null, { project_id: "local", model_id: model.modelId }, model, requests)).rejects.toThrow(/IFC writes the whole model, not one level\. Nothing was written/);
    const written = await readdir(path.join(outDir, model.modelId));
    expect(written).toEqual([]);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}, 120_000);

it("keeps two same-named exports in one batch as two files", async () => {
  const model = createShowcaseDemoModel("showcase-export-batch-800-names");
  const wall = Object.values(model.elements).find((e) => e.kind === "wall");
  if (!wall) throw new Error("the Showcase has walls");
  const request = (unit: "mm" | "in"): ScriptExportRequest => ({ target: "stl", scope: { kind: "elements", ids: [wall.id] }, label: `wall in ${unit}`, fileName: "same.stl", unit });
  const outDir = await mkdtemp(path.join(tmpdir(), "mutinybim-export-names-"));
  // Both saves in the same millisecond, as a batch usually gets them.
  const sameMillisecond = () => new Date("2026-12-10T12:00:00.000Z");
  try {
    const exported = await localScriptFileExporter(outDir, sameMillisecond)(null, { project_id: "local", model_id: model.modelId }, model, [request("mm"), request("in")]);
    expect(exported).toHaveLength(2);
    expect(new Set(exported.map((f) => f.sha256)).size).toBe(2);
    expect(new Set(exported.map((f) => f.filePath)).size).toBe(2);
    expect(await readdir(path.join(outDir, model.modelId))).toHaveLength(2);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}, 120_000);
