/** @jest-environment node */
import { PDFDocument, PDFPageLeaf, degrees } from "pdf-lib";
import { DEFAULT_SETTINGS, SHEET_PDF_FEATURE, asRevision, commandSchema, planCommit, withUpgradePolicy, type ModelState, FULL_PDF_PAGE, pdfAspect, sheetPdfSchema, type SheetScene } from "@permitzip/bim-kernel";
import { copySheetPdfPage, renderSheetPdfWith } from "../src/pdf-core";

const meta = { title: "Test", snapshotSha256: "0".repeat(64), modelRevision: 1, renderer: "test" };

it("keeps just the selected page, rotates its crop and prints independent vector forms", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 100]).drawText("Excluded");
  const source = doc.addPage([400, 200]);
  source.setCropBox(30, 10, 300, 150);
  source.setRotation(degrees(90));
  source.drawText("Selected", { x: 110, y: 90 });
  const uri = await copySheetPdfPage(await doc.save(), 2);
  const copy = await PDFDocument.load(uri);
  expect(copy.getPageCount()).toBe(1);
  expect(copy.getPage(0).getCropBox()).toEqual({ x: 30, y: 10, width: 300, height: 150 });
  const pdf = sheetPdfSchema.parse({ name: "sample.pdf", page: 1, originalPage: 2, uri, aspect: 0.5, crop: FULL_PDF_PAGE });
  const images = [pdf, { ...pdf, crop: { ...FULL_PDF_PAGE, top: 0.25, left: 0.2 } }].map((p, i) => ({
    itemId: String(i), fileId: "sample", name: p.name, mime: "application/pdf" as const, pdf: p,
    at: { x: i * 110, y: 20 }, size: { x: 80, y: 80 / pdfAspect(p) },
  }));
  const scene: SheetScene = { paper: { x: 300, y: 300 }, revision: 1, primitives: [], tags: [], dimensions: [], details: [], schedule: [], images };
  const rendered = await renderSheetPdfWith(scene, meta, null);
  const objects = Buffer.from(rendered.bytes).toString("latin1");
  expect(objects.match(/\/Subtype \/Form/g)).toHaveLength(2);
  expect(objects).toContain("/BBox [ 30 10 330 160 ]");
  expect(objects).toContain("/BBox [ 105 40 330 160 ]");
  expect(objects).not.toContain("/Subtype /Image");
  expect(sheetPdfSchema.safeParse({ ...pdf, page: 0 }).success).toBe(false);
  expect(sheetPdfSchema.safeParse({ ...pdf, crop: { ...pdf.crop, left: 0.6, right: 0.5 } }).success).toBe(false);
  await expect(renderSheetPdfWith({ ...scene, images: [{ ...images[0]!, pdf: { ...pdf, page: 2 } }] }, meta, null)).rejects.toThrow("Cannot print sample.pdf");
});

it("copies only the chosen drawing even when a link targets another page", async () => {
  const doc = await PDFDocument.create();
  const other = doc.addPage([400, 200]);
  other.drawText("Other detail");
  const selected = doc.addPage([300, 150]);
  selected.setCropBox(-20, 10, 300, 180);
  selected.drawText("Selected detail");
  selected.node.addAnnot(doc.context.register(doc.context.obj({
    Type: "Annot", Subtype: "Link", Dest: [other.ref, "Fit"], Rect: [0, 10, 100, 40],
  })));
  const bytes = await doc.save();
  const copy = await PDFDocument.load(await copySheetPdfPage(bytes, 2));
  expect(copy.getPage(0).getCropBox()).toEqual({ x: 0, y: 10, width: 280, height: 140 });
  // Page count alone misses orphaned page dictionaries retained in the saved file.
  expect(copy.context.enumerateIndirectObjects().filter(([, obj]) => obj instanceof PDFPageLeaf)).toHaveLength(1);
  expect((await PDFDocument.load(bytes)).getPage(1).node.Annots()?.size()).toBe(1);
});

it("rejects an empty page before placement", async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  await expect(copySheetPdfPage(await doc.save(), 1)).rejects.toThrow("no drawing");
});

it("checks the peer on original and copied pages, and refuses stretched edits", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 150]).drawText("Detail");
  const uri = await doc.saveAsBase64({ dataUri: true });
  let model: ModelState = { modelId: "pdf", revision: asRevision(0), settings: DEFAULT_SETTINGS, elements: {}, connections: [] };
  const attempt = (command: unknown, pdfAllowed = true) => withUpgradePolicy(
    feature => feature !== SHEET_PDF_FEATURE || pdfAllowed,
    () => planCommit(model, [], {
      idempotencyKey: "pdf-" + model.revision, baseRevision: model.revision,
      actor: { id: "editor", kind: "human", name: "Editor" }, command: commandSchema.parse(command),
    }, () => "2026-12-20T12:00:00.000Z"),
  );
  const commit = (command: unknown) => {
    const out = attempt(command);
    if (!out.ok) throw new Error(out.error.message);
    model = out.model;
  };
  commit({ type: "create_sheet", sheetId: "sheet", number: "G-001", name: "Details" });
  const add = {
    type: "add_drawing_item", itemId: "page", ownerId: "sheet", shape: "figure",
    points: [{ x: 20, y: 20 }, { x: 100, y: 60 }],
    figure: { kind: "pdf", pdf: { name: "detail.pdf", page: 1, uri, aspect: 2, crop: FULL_PDF_PAGE } },
  };
  expect(attempt(add, false)).toMatchObject({ ok: false, error: { message: expect.stringContaining("Update the model server") } });
  commit(add);
  const copy = { type: "copy_drawing_items", itemIds: ["page"], toOwnerId: "sheet", offset: { x: 90, y: 0 }, idPrefix: "second" };
  expect(attempt(copy, false)).toMatchObject({ ok: false, error: { message: expect.stringContaining("Update the model server") } });
  commit(copy);
  expect(attempt({ type: "update_drawing_item", itemId: "page", points: [{ x: 20, y: 20 }, { x: 100, y: 100 }] }))
    .toMatchObject({ ok: false, error: { message: expect.stringContaining("proportionally") } });
  expect(model.elements.page).toMatchObject({ points: add.points });
  expect(model.elements["second-page"]).toMatchObject({ points: [{ x: 110, y: 20 }, { x: 190, y: 60 }] });
});
