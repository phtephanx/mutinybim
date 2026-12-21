/**
 * @jest-environment node
 *
 * A picture a sheet points at by URI (a plan's site aerial) prints: a data URI
 * embeds as an image clipped to its crop and greyed for a halftone; one that
 * can't be read prints its outline and the reason instead of failing the sheet.
 */
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import type { SheetScene } from "@permitzip/bim-kernel";
import { renderSheetPdfWith } from "../src";
import { dataUriBytes, sniffPictureType } from "../src/pdf-core";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const META = { title: "C-001", modelRevision: 1, snapshotSha256: "0".repeat(64), renderer: "test" };

function scene(uri: string, extra: Partial<NonNullable<SheetScene["images"]>[number]> = {}): SheetScene {
  return {
    paper: { x: 609.6, y: 457.2 },
    revision: 1,
    primitives: [],
    details: [],
    tags: [],
    dimensions: [],
    schedule: [],
    images: [{
      itemId: "site-imagery:v1", fileId: "site-imagery:v1", name: "USDA NAIP, public domain", mime: "image/png", uri,
      at: { x: 50, y: 50 }, size: { x: 300, y: 200 },
      clip: [{ x: 100, y: 80 }, { x: 300, y: 80 }, { x: 300, y: 220 }, { x: 100, y: 220 }],
      ...extra,
    }],
  } as unknown as SheetScene;
}

async function pageContent(bytes: Uint8Array): Promise<{ text: string; images: number; extGStates: string[] }> {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  const contents = page.node.Contents();
  const streams = contents instanceof PDFRawStream ? [contents] : (contents as unknown as { asArray(): unknown[] }).asArray().map((r) => doc.context.lookup(r as never) as PDFRawStream);
  const text = streams.map((s) => new TextDecoder().decode(decodePDFRawStream(s).decode())).join("\n");
  const res = page.node.Resources();
  const xo = res?.lookup(PDFName.of("XObject"), PDFDict);
  const images = (xo?.keys() ?? []).filter((k) => {
    const o = doc.context.lookup(xo!.get(k));
    return o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype"))?.toString() === "/Image";
  }).length;
  const gs = res?.lookup(PDFName.of("ExtGState"), PDFDict);
  const extGStates = (gs?.keys() ?? []).map((k) => {
    const o = doc.context.lookup(gs!.get(k)) as PDFDict;
    return o.get(PDFName.of("BM"))?.toString() ?? "";
  });
  return { text, images, extGStates };
}

describe("site imagery prints", () => {
  it("reads a data URI's bytes and knows PNG from JPEG", () => {
    const bytes = dataUriBytes(PNG)!;
    expect(sniffPictureType(bytes)).toBe("png");
    expect(sniffPictureType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    expect(dataUriBytes("https://example.com/a.png")).toBeNull();
  });

  it("embeds the picture clipped to the crop, greyed for a halftone", async () => {
    const { bytes } = await renderSheetPdfWith(scene(PNG, { opacity: 0.6, grayscale: true }), META, null);
    const { text, images, extGStates } = await pageContent(bytes);
    expect(images).toBe(1);
    expect(text).toMatch(/\bW\s+n\b/); // clip
    expect(extGStates).toContain("/Saturation");
  });

  it("screens a greyed picture over paper white, so the wash keeps it as light as the plan shows it", async () => {
    // Found on Showcase C-001: the Saturation wash over the page's empty backdrop filled the
    // screened half with grey, and a 50% halftone printed darker than the photo itself.
    const { bytes } = await renderSheetPdfWith(scene(PNG, { opacity: 0.5, grayscale: true }), META, null);
    const { text } = await pageContent(bytes);
    const clipAt = text.search(/\bW\s+n\b/);
    const drawAt = text.indexOf(" Do", clipAt);
    expect(clipAt).toBeGreaterThanOrEqual(0);
    expect(drawAt).toBeGreaterThan(clipAt);
    // Inside the picture's clip, before the picture: paper white filled over the crop.
    expect(text.slice(clipAt, drawAt)).toMatch(/\b1 g\b[\s\S]*\bh\s+f\b/);
  });

  it("leaves a full-colour picture over whatever is under it", async () => {
    const { bytes } = await renderSheetPdfWith(scene(PNG, { opacity: 0.5 }), META, null);
    const { text, extGStates } = await pageContent(bytes);
    const clipAt = text.search(/\bW\s+n\b/);
    expect(text.slice(clipAt, text.indexOf(" Do", clipAt))).not.toMatch(/\bh\s+f\b/);
    expect(extGStates).not.toContain("/Saturation");
  });

  it("prints the outline and the reason when the picture can't be read", async () => {
    const fetchImage = () => Promise.reject(new Error("HTTP 403"));
    const { bytes } = await renderSheetPdfWith(scene("https://example.com/ortho.jpg"), META, null, null, null, { fetchImage });
    const { images } = await pageContent(bytes);
    expect(images).toBe(0);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });
});
