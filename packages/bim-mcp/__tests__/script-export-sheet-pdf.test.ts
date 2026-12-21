/** @jest-environment node */
import { createHash } from "node:crypto";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import { type ViewElement } from "@permitzip/bim-kernel";
import { defineScript, documents, runScript, sliceModel, type ScriptExportRequest } from "@permitzip/bim-script";
import { exportScriptRequests, type ExportArtifactToPersist } from "../src/scripts/export-files";

const showcase = withShowcaseFixture();

it("prints a saved Showcase plan through the sheet printer with linked linework, digest and paper size", async () => {
  const model = showcase("sheet-pdf");
  const script = defineScript({
    kind: "layout", reads: { kinds: ["sheet"] }, parameters: {},
    run(ctx) {
      documents.exportModel(ctx, { format: "pdf", scope: { sheet: "M-101" }, fileName: "Room plan" });
    },
  });
  const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "sheet-pdf" });
  if (!("exports" in output) || !output.exports?.length) throw new Error("Expected a sheet export");
  const saved: ExportArtifactToPersist[] = [];
  const [file] = await exportScriptRequests(model, output.exports, {
    loadBackgrounds: async (views: readonly ViewElement[]) => {
      const plan = views.find(v => v.viewType === "floor_plan");
      if (!plan) throw new Error("Missing M-101 plan");
      return { [plan.id]: [{
        pen: "heavy", tone: "ink",
        plan: {
          id: "link", source: { file: "fixture.ifc", sha256: "abc" },
          level: { name: "Level 1", elevationMm: 0 }, cutHeightMm: 1200,
          bounds: { min: { x: 0, y: 0 }, max: { x: 20000, y: 15000 } },
          layers: [{ id: "wall", discipline: "architecture", kind: "cut", category: "wall", segments: [0, 7500, 20000, 7500] }],
          labels: [],
        },
      }] };
    },
    persist: async item => { saved.push(item); return { downloadUrl: "https://example.test/files/1" }; },
  });
  const bytes = saved[0]!.bytes;
  expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
  expect(file).toMatchObject({ fileName: "Room-plan.pdf", mime: "application/pdf", revision: model.revision,
    sha256: createHash("sha256").update(bytes).digest("hex"), downloadUrl: "https://example.test/files/1",
    metadata: { counts: { sheets: 1, linkedPlans: 1 } } });
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(1);
  expect(pdf.getPage(0).getWidth()).toBeCloseTo(36 * 72, 1);
  expect(pdf.getPage(0).getHeight()).toBeCloseTo(24 * 72, 1);
}, 120_000);

it("withholds the batch if a linked cut fails or a PDF targets a model", async () => {
  const model = showcase("sheet-pdf-refusal");
  const sheet: ScriptExportRequest = { target: "pdf", scope: { kind: "sheet", sheetId: "sheet-m101" }, label: "review" };
  const persist = jest.fn();
  const loadBackgrounds = async () => { throw new Error("Link replaced"); };
  await expect(exportScriptRequests(model, [sheet], { persist, loadBackgrounds })).rejects.toThrow("Link replaced");
  await expect(exportScriptRequests(model, [{ ...sheet, scope: { kind: "model" } }], { persist })).rejects.toThrow("sheet scope");
  const set = (...sheetIds: string[]): ScriptExportRequest => ({ ...sheet, scope: { kind: "sheets", sheetIds } });
  const pair = set("sheet-m101", "sheet-a101");
  await expect(exportScriptRequests(model, [pair], { persist, loadBackgrounds })).rejects.toThrow("Link replaced");
  await expect(exportScriptRequests(model, [set("sheet-m101", "missing")], { persist })).rejects.toThrow("existing sheets");
  await expect(exportScriptRequests(model, [set("sheet-m101", "sheet-m101")], { persist })).rejects.toThrow("only once");
  await expect(exportScriptRequests(model, [{ ...pair, target: "glb" }], { persist })).rejects.toThrow("PDF format");
  const full = set(...Array.from({ length: 32 }, (_, i) => "sheet-" + i));
  await expect(exportScriptRequests(model, [full, sheet], { persist })).rejects.toThrow("32 PDF sheets");
  expect(persist).not.toHaveBeenCalled();
}, 120_000);

it("prints selected sheets as one ordered PDF with vector content on each page", async () => {
  const model = showcase("ordered-set");
  const script = defineScript({
    kind: "layout", reads: { kinds: ["sheet"] }, parameters: {},
    run(ctx) {
      documents.exportModel(ctx, { format: "pdf", scope: { sheets: ["M-101", "sheet-a101"] }, fileName: "Review" });
    },
  });
  const output = await runScript(script, { slice: sliceModel(model, script.manifest.reads), values: {}, scriptHash: "set" });
  if (!("exports" in output) || !output.exports?.length) throw new Error("Expected a PDF set");
  const saved: ExportArtifactToPersist[] = [];
  const visits: string[][] = [];
  const files = await exportScriptRequests(model, output.exports, {
    loadBackgrounds: async views => { visits.push(views.map(v => v.id)); return {}; },
    persist: async item => { saved.push(item); },
  });
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({ fileName: "Review.pdf", scope: { kind: "sheets", sheetIds: ["sheet-m101", "sheet-a101"] },
    metadata: { counts: { sheets: 2 } } });
  expect(saved).toHaveLength(1);
  expect(visits.flat()).toContain("view-mech-l1");
  const { PDFDocument, PDFRawStream, PDFArray, decodePDFRawStream } = await import("pdf-lib");
  const pdf = await PDFDocument.load(saved[0]!.bytes);
  expect(pdf.getPageCount()).toBe(2);
  expect(pdf.getKeywords()).toContain("sheets:M-101,A-101");
  for (const [index, page] of pdf.getPages().entries()) {
    expect(page.getWidth()).toBeCloseTo(36 * 72, 1);
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
    const ops = streams.map(ref => {
      const stream = pdf.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) throw new Error("Expected a PDF content stream");
      return Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
    }).join("\n");
    // Check the title block actually printed on this page, independently of the PDF metadata.
    const number = index === 0 ? "M-101" : "A-101";
    expect(ops).toContain(`<${Buffer.from(number).toString("hex").toUpperCase()}> Tj`);
    expect(ops).toMatch(/\bBT\b/);
    expect(ops.match(/\bl\b/g)!.length).toBeGreaterThan(100);
  }
}, 120_000);
