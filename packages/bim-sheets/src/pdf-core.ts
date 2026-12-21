import fontkit from "@pdf-lib/fontkit";
import {
  LineCapStyle,
  LineJoinStyle,
  PDFArray,
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
  clip,
  closePath,
  degrees,
  endPath,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setDashPattern,
  setFillingGrayscaleColor,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  stroke,
  type PDFPage,
  type PDFFont,
} from "pdf-lib";
import {
  PDF_URI_LIMIT,
  MARKUP_LABEL_COLOR,
  MARKUP_LABEL_FRAME_MM,
  STANDARD_SHEET_CAP_RATIO,
  TEXT_TONE_GREY,
  TONE_GREY,
  collectConnectedSolidLineChain,
  detectCircularFill,
  detectSquareJunctionDot,
  fillGrey,
  lineWidthMm,
  organizationOf,
  resolveScheduleHref,
  smoothStrokeSvgPath,
  usesCourier,
  type DocumentUrlResolver,
  type ModelState,
  type SheetScene,
  type Tone,
} from "@permitzip/bim-kernel";
import { drawTextBlocks } from "./text/pdf-text";
import { WinAnsiWriter } from "./text/win-ansi";
import type { NoteFontSource } from "./text/fonts";

export { NOTE_FONT_URL_BASE, NoteFontMismatchError, fetchNoteFonts, type NoteFontSource } from "./text/fonts";
export type { DocumentUrlResolver };

/**
 * The vector PDF writer with no Node dependencies, so the browser can print a
 * sheet from the exact model revision it has (last saved, or after pending
 * edits are saved). Node callers use `renderSheetPdf` in ./pdf, which adds the
 * file system and hashing for placed standard details.
 */

const MM_TO_PT = 72 / 25.4;

export interface PdfMetadata {
  readonly title: string;
  readonly subject?: string;
  /** sha256 of the export snapshot the PDF was rendered from. */
  readonly snapshotSha256: string;
  readonly modelRevision: number;
  readonly renderer: string;
}

export interface RenderedPdf {
  readonly bytes: Uint8Array;
  /** Every non-model input actually embedded, with the hash verified at render time. */
  readonly embeddedDetails: ReadonlyArray<{ readonly file: string; readonly sha256: string }>;
  /** Labels the PDF's standard font couldn't print as written (`1⅜"`), and what it printed instead (`1-3/8"`). Empty when none. */
  readonly substitutedText: ReadonlyArray<{ readonly text: string; readonly printed: string }>;
}

export class DetailHashMismatchError extends Error {
  constructor(readonly file: string, readonly expected: string, readonly actual: string) {
    super(`Standard detail ${file} has changed (expected ${expected.slice(0, 12)}, found ${actual.slice(0, 12)}); refusing to issue`);
    this.name = "DetailHashMismatchError";
  }
}

/** Loads a placed standard detail's PDF bytes and hashes them. Absent: a sheet with placed details is refused. */
export interface DetailSource {
  load(file: string): Promise<Uint8Array>;
  sha256(bytes: Uint8Array): Promise<string>;
}

/** Loads a placed picture's bytes by the file id the sheet stores (the host's workspace file, a file in standalone). */
export interface SheetImageSource {
  load(fileId: string): Promise<Uint8Array>;
}

/** Loads a scene font (a firm title block's face) by the file its title block names. */
export interface SceneFontSource {
  load(file: string): Promise<Uint8Array>;
}

/** Scene fonts fetched over HTTP from the path the title block names (the browser print path). */
export function fetchSceneFonts(fetchImpl: typeof fetch = fetch): SceneFontSource {
  return {
    async load(file) {
      const res = await fetchImpl(file);
      if (!res.ok) throw new Error(`Couldn't load the title block font ${file} (HTTP ${res.status}), so this sheet can't be printed`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

export interface PdfPrintOptions {
  /** Where a firm title block's fonts come from. Absent: fetched from the paths the title block names. */
  readonly sceneFonts?: SceneFontSource;
  /** Reads a picture the model points at by URI (a plan's site aerial at an https URL). Absent: `fetch`. `data:` URIs never fetch. */
  readonly fetchImage?: (uri: string) => Promise<Uint8Array>;
  /** Every colour printed black, as a black-only plotter prints it. */
  readonly monochrome?: boolean;
  /**
   * Host-neutral resolver mapping logical document references carried on text
   * primitives (e.g. `doc:<id>` or relative cut-sheet slugs from schedule
   * cells) to public `http://` or `https://` download URLs at print time.
   * Unsafe schemes (`javascript:`, `data:`, `file:`, etc.) are strictly
   * rejected and never passed to the resolver.
   */
  readonly resolveDocumentUrl?: DocumentUrlResolver;
}

import { parsePdfColor, pdfSubsetTag } from "./pdf-primitives";
export { parsePdfColor, pdfSubsetTag };

/** Keyword that carries a library title block's Verify-code slot (paper mm) to the issue step's stamp. */
export const CODE_SLOT_KEYWORD = "code-slot:";

const hexColor = parsePdfColor;

/**
 * Vector PDF of a sheet scene at true paper size (1 paper mm = 1 mm). Every
 * line and glyph is vector; placed standard details are embedded as vector PDF
 * pages, and refused if their hash no longer matches what the sheet pins.
 */
/** How this model's sheets print: black only when the project chose it (Sheets › Black only), else colour. */
export function modelPrintOptions(model: Pick<ModelState, "elements" | "connections">): PdfPrintOptions {
  return organizationOf(model).printBlackOnly ? { monochrome: true } : {};
}

/** Keep only the drawing. pdf-lib follows page links when copying an annotation,
 * including the destination page's contents even though it has no page number
 * in the new document. Only call on a freshly parsed, private source. */
function drawingPage(src: PDFDocument, page: number): PDFPage {
  if (!Number.isInteger(page) || page < 1 || page > src.getPageCount()) throw new Error("Choose an existing PDF page.");
  const selected = src.getPage(page - 1);
  const keep = new Set(["Type", "Parent", "MediaBox", "CropBox", "Rotate", "UserUnit", "Contents", "Resources", "Group"]);
  for (const key of selected.node.keys()) if (!keep.has(key.decodeText())) selected.node.delete(key);
  if (!selected.node.Contents()) throw new Error("This PDF page has no drawing. Flatten annotations or choose another page.");
  // Match pdf.js: only the intersection of the crop and media boxes is visible.
  const crop = selected.getCropBox();
  const paper = selected.getMediaBox();
  const x = Math.max(crop.x, paper.x);
  const y = Math.max(crop.y, paper.y);
  const width = Math.min(crop.x + crop.width, paper.x + paper.width) - x;
  const height = Math.min(crop.y + crop.height, paper.y + paper.height) - y;
  if (width <= 0 || height <= 0) throw new Error("Check the visible area of the PDF page.");
  selected.setCropBox(x, y, width, height);
  return selected;
}

/** Keep just the selected page, including its vector resources. */
export async function copySheetPdfPage(bytes: Uint8Array, page: number): Promise<string> {
  const src = await PDFDocument.load(bytes);
  drawingPage(src, page);
  const target = await PDFDocument.create();
  const [selected] = await target.copyPages(src, [page - 1]);
  if (!selected) throw new Error("Choose an existing PDF page.");
  target.addPage(selected);
  const uri = await target.saveAsBase64({ dataUri: true });
  if (uri.length > PDF_URI_LIMIT) throw new Error("This page exceeds the model limit (750 KB). Optimize the PDF and try again.");
  return uri;
}

export async function renderSheetPdfWith(scene: SheetScene, meta: PdfMetadata, details: DetailSource | null, noteFonts: NoteFontSource | null = null, images: SheetImageSource | null = null, print: PdfPrintOptions = {}): Promise<RenderedPdf> {
  const doc = await PDFDocument.create();
  doc.setTitle(meta.title);
  doc.setSubject(meta.subject ?? `Model revision ${meta.modelRevision}`);
  doc.setProducer(meta.renderer);
  doc.setCreator("MutinyBIM");
  const slot = scene.codeSlot;
  doc.setKeywords([`model-revision:${meta.modelRevision}`, `snapshot-sha256:${meta.snapshotSha256}`, ...(slot ? [`${CODE_SLOT_KEYWORD}${[slot.left, slot.top, slot.right, slot.bottom].map((n) => n.toFixed(2)).join(",")}`] : [])]);
  // Fixed dates keep the bytes deterministic for one snapshot + renderer.
  const epoch = new Date("2026-01-01T00:00:00.000Z");
  doc.setCreationDate(epoch);
  doc.setModificationDate(epoch);

  const width = scene.paper.x * MM_TO_PT;
  const height = scene.paper.y * MM_TO_PT;
  const page = doc.addPage([width, height]);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  // Lazily embed additional standard PDF faces only when a Text Type requests Courier, Times, or italic — keeping default PDFs byte-identical.
  const extraFonts = new Map<StandardFonts, PDFFont>();
  const standardFontFor = async (fontFamily?: string, isBold?: boolean, isItalic?: boolean): Promise<PDFFont> => {
    const fam = fontFamily?.toLowerCase() ?? "";
    const isMono = usesCourier(fam);
    const isSerif = !isMono && (fam.includes("times") || fam.includes("serif") || fam.includes("georgia"));
    if (!isMono && !isSerif && !isItalic) return isBold ? bold : regular;
    const key: StandardFonts = isMono
      ? isBold && isItalic
        ? StandardFonts.CourierBoldOblique
        : isBold
          ? StandardFonts.CourierBold
          : isItalic
            ? StandardFonts.CourierOblique
            : StandardFonts.Courier
      : isSerif
        ? isBold && isItalic
          ? StandardFonts.TimesRomanBoldItalic
          : isBold
            ? StandardFonts.TimesRomanBold
            : isItalic
              ? StandardFonts.TimesRomanItalic
              : StandardFonts.TimesRoman
        : isBold
          ? StandardFonts.HelveticaBoldOblique
          : StandardFonts.HelveticaOblique;
    let cached = extraFonts.get(key);
    if (!cached) {
      cached = await doc.embedFont(key);
      extraFonts.set(key, cached);
    }
    return cached;
  };
  const winAnsi = new WinAnsiWriter();
  const black = rgb(0, 0, 0);
  const toneColor = (tone: Tone | undefined, color?: string, greys: Record<Tone, number> = TONE_GREY) => (tone && tone !== "ink" ? rgb(greys[tone], greys[tone], greys[tone]) : color && !print.monochrome ? hexColor(color) : black);
  // A firm title block's faces: embedded subset with a deterministic 6-letter ISO 32000-1 §9.6.4
  // subset tag derived from the glyphs drawn on this sheet, preventing BaseFont collisions when
  // mergeSheetPdfs combines multiple sheets into one drawing set while keeping single sheets deterministic.
  const sceneFonts = new Map<string, { font: PDFFont; capHeight: number }>();
  if ((scene.fonts ?? []).length > 0) {
    doc.registerFontkit(fontkit);
    const source = print.sceneFonts ?? fetchSceneFonts();
    const charsByFont = new Map<string, Set<string>>();
    for (const p of scene.primitives) {
      if (p.kind !== "text" || !p.font) continue;
      let set = charsByFont.get(p.font);
      if (!set) { set = new Set(); charsByFont.set(p.font, set); }
      for (const ch of p.text) set.add(ch);
    }
    for (const f of scene.fonts ?? []) {
      const bytes = await source.load(f.file);
      const glyphSig = [...(charsByFont.get(f.id) ?? [])].sort().join("");
      const tag = pdfSubsetTag(`${f.id}\0${glyphSig}`);
      sceneFonts.set(f.id, { font: await doc.embedFont(bytes, { subset: true, customName: `${tag}+MutinyBIMTitle-${f.id}` }), capHeight: f.capHeight });
    }
  }
  const x = (mm: number) => mm * MM_TO_PT;
  const y = (mm: number) => height - mm * MM_TO_PT;

  const embeddedDetails: Array<{ file: string; sha256: string }> = [];
  for (const d of scene.details) {
    if (!details) throw new Error(`Standard detail ${d.file} can't be embedded here; print this sheet from the server`);
    const bytes = await details.load(d.file);
    const actual = await details.sha256(bytes);
    if (actual !== d.sha256) throw new DetailHashMismatchError(d.file, d.sha256, actual);
    const [embedded] = await doc.embedPdf(bytes, [0]);
    if (!embedded) throw new Error(`Standard detail ${d.file} has no pages`);
    page.drawPage(embedded, { x: x(d.at.x), y: y(d.at.y + d.size.y), width: d.size.x * MM_TO_PT, height: d.size.y * MM_TO_PT });
    embeddedDetails.push({ file: d.file, sha256: actual });
  }

  // Pictures sit under the linework, stretched to their frames as placed.
  for (const im of scene.images ?? []) {
    if (im.pdf) {
      const { pdf } = im;
      try {
        const src = await PDFDocument.load(pdf.uri);
        const original = drawingPage(src, pdf.page);
        const box = original.getCropBox();
        const angle = ((original.getRotation().angle % 360) + 360) % 360;
        const sideways = angle === 90 || angle === 270;
        const ratio = sideways ? box.height / box.width : box.width / box.height;
        if (Math.abs(ratio / pdf.aspect - 1) > 0.001) throw new Error("Check the page aspect ratio.");
        // Rotate the four screen margins back into unrotated PDF coordinates.
        let { left, top, right, bottom } = pdf.crop;
        for (let i = 0; i < angle; i += 90) [left, top, right, bottom] = [top, right, bottom, left];
        const embedded = await doc.embedPage(original, {
          left: box.x + left * box.width, right: box.x + (1 - right) * box.width,
          bottom: box.y + bottom * box.height, top: box.y + (1 - top) * box.height,
        });
        await embedded.embed();
        page.drawPage(embedded, {
          x: x(im.at.x + (angle === 180 || angle === 270 ? im.size.x : 0)),
          y: y(im.at.y + (angle === 90 || angle === 180 ? 0 : im.size.y)),
          rotate: degrees(-angle),
          width: x(sideways ? im.size.y : im.size.x), height: x(sideways ? im.size.x : im.size.y),
        });
      } catch (err) {
        throw new Error(`Cannot print ${pdf.name}, page ${pdf.originalPage ?? pdf.page}. ${err instanceof Error ? err.message : String(err)}`);
      }
      continue;
    }
    if (im.uri !== undefined) {
      await drawUriPicture(doc, page, im, { x, y, height, regular, monochrome: print.monochrome === true, fetchImage: print.fetchImage });
      continue;
    }
    if (!images) throw new Error(`This sheet has a picture (${im.name}), and pictures can't be loaded here, so it can't be printed`);
    let bytes: Uint8Array;
    try {
      bytes = await images.load(im.fileId);
    } catch (err) {
      throw new Error(`The picture ${im.name} couldn't be loaded for printing: ${err instanceof Error ? err.message : String(err)}`);
    }
    const embedded = im.mime === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    page.drawImage(embedded, { x: x(im.at.x), y: y(im.at.y + im.size.y), width: im.size.x * MM_TO_PT, height: im.size.y * MM_TO_PT });
  }

  const drawStroke = (p: Extract<SheetScene["primitives"][number], { kind: "stroke" }>) => {
    const strokeColor = p.preserveColor ? hexColor(p.color ?? "#dc2626") : toneColor(undefined, p.color);
    const opacity = p.opacity ?? 1;
    if (p.points.length === 1) {
      const q = p.points[0];
      if (q) {
        page.drawCircle({
          x: x(q.x),
          y: y(q.y),
          size: (p.widthMm / 2) * MM_TO_PT,
          color: strokeColor,
          opacity,
          borderWidth: 0,
        });
      }
    } else {
      const ptPoints = p.points.map((q) => ({ x: q.x * MM_TO_PT, y: q.y * MM_TO_PT }));
      const path = p.sharp
        ? `M${ptPoints.map((q) => `${q.x.toFixed(3)} ${q.y.toFixed(3)}`).join(" L")}${p.closed ? " Z" : ""}`
        : smoothStrokeSvgPath(ptPoints, p.closed);
      if (path) {
        page.drawSvgPath(path, {
          x: 0,
          y: height,
          borderColor: strokeColor,
          borderWidth: p.widthMm * MM_TO_PT,
          borderOpacity: opacity,
          borderLineCap: LineCapStyle.Round,
        });
      }
    }
  };
  const clipRegions = scene.clipRegions ?? {};
  let openClipId: string | undefined;
  const clipPolygonFor = (id: string): ReadonlyArray<{ readonly x: number; readonly y: number }> | null => {
    const reg = clipRegions[id];
    if (!reg) return null;
    if (reg.polygon && reg.polygon.length >= 3) {
      if (reg.polygon.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))) return reg.polygon;
      return null;
    }
    if (
      !Number.isFinite(reg.min.x) ||
      !Number.isFinite(reg.min.y) ||
      !Number.isFinite(reg.max.x) ||
      !Number.isFinite(reg.max.y) ||
      reg.max.x <= reg.min.x ||
      reg.max.y <= reg.min.y
    ) {
      return null;
    }
    return [
      reg.min,
      { x: reg.max.x, y: reg.min.y },
      reg.max,
      { x: reg.min.x, y: reg.max.y },
    ];
  };
  const setPdfClip = (next: string | undefined) => {
    const pts = next ? clipPolygonFor(next) : null;
    const resolved = pts ? next : undefined;
    if (resolved === openClipId) return;
    if (openClipId) page.pushOperators(popGraphicsState());
    if (resolved && pts) {
      const first = pts[0]!;
      page.pushOperators(
        pushGraphicsState(),
        moveTo(x(first.x), y(first.y)),
        ...pts.slice(1).map((q) => lineTo(x(q.x), y(q.y))),
        closePath(),
        clip(),
        endPath(),
      );
    }
    openClipId = resolved;
  };
  const overlayStrokes: Array<Extract<SheetScene["primitives"][number], { kind: "stroke" }>> = [];
  for (let i = 0; i < scene.primitives.length; i++) {
    const p = scene.primitives[i]!;
    if (p.kind === "stroke" && p.markupId) {
      overlayStrokes.push(p);
      continue;
    }
    setPdfClip(p.clipId);
    if (p.kind === "line") {
      if (!Number.isFinite(p.a.x) || !Number.isFinite(p.a.y) || !Number.isFinite(p.b.x) || !Number.isFinite(p.b.y)) continue;
      const sameClipSkip = (cand: unknown) => (cand as { readonly clipId?: string }).clipId !== p.clipId;
      const dot = detectSquareJunctionDot(scene.primitives, i, sameClipSkip);
      if (dot) {
        page.drawCircle({
          x: x(dot.center.x),
          y: y(dot.center.y),
          size: dot.radius * MM_TO_PT,
          color: toneColor(p.tone, p.color),
          borderWidth: 0,
        });
        i += dot.count - 1;
        continue;
      }
      const chain = collectConnectedSolidLineChain(scene.primitives, i, sameClipSkip);
      if (chain && chain.count >= 2 && chain.points.length >= 2) {
        const startPt = chain.points[0]!;
        page.pushOperators(
          pushGraphicsState(),
          setStrokingColor(toneColor(p.tone, p.color)),
          setLineWidth(lineWidthMm(p) * MM_TO_PT),
          setLineCap(LineCapStyle.Round),
          setLineJoin(LineJoinStyle.Miter),
          setDashPattern([], 0),
          moveTo(x(startPt.x), y(startPt.y)),
          ...chain.points.slice(1).map((q) => lineTo(x(q.x), y(q.y))),
          ...(chain.closed ? [closePath()] : []),
          stroke(),
          popGraphicsState(),
        );
        i += chain.count - 1;
        continue;
      }
      page.drawLine({
        start: { x: x(p.a.x), y: y(p.a.y) },
        end: { x: x(p.b.x), y: y(p.b.y) },
        thickness: lineWidthMm(p) * MM_TO_PT,
        color: toneColor(p.tone, p.color),
        lineCap: LineCapStyle.Round,
        dashArray: p.dash ? p.dash.map((d) => d * MM_TO_PT) : undefined,
      });
    } else if (p.kind === "fill") {
      if (p.points.length < 3) continue;
      const g = fillGrey(p.grey, p.tone);
      const fillColor = p.color && !print.monochrome ? hexColor(p.color) : rgb(g, g, g);
      const circ = detectCircularFill(p.points);
      if (circ) {
        page.drawCircle({
          x: x(circ.center.x),
          y: y(circ.center.y),
          size: circ.radius * MM_TO_PT,
          color: fillColor,
          borderWidth: 0,
        });
      } else {
        // SVG path in points, y down from the page's top-left (pdf-lib flips it).
        const path = p.points.map((q, idx) => `${idx === 0 ? "M" : "L"}${(q.x * MM_TO_PT).toFixed(3)} ${(q.y * MM_TO_PT).toFixed(3)}`).join(" ") + " Z";
        page.drawSvgPath(path, { x: 0, y: height, color: fillColor, borderWidth: 0 });
      }
    } else if (p.kind === "rect") {
      page.drawRectangle({
        x: x(p.at.x),
        y: y(p.at.y + p.size.y),
        width: p.size.x * MM_TO_PT,
        height: p.size.y * MM_TO_PT,
        borderColor: toneColor(undefined, p.color),
        borderWidth: lineWidthMm(p) * MM_TO_PT,
        borderLineCap: LineCapStyle.Round,
      });
    } else if (p.kind === "circle") {
      page.drawCircle({
        x: x(p.at.x),
        y: y(p.at.y),
        size: p.r * MM_TO_PT,
        borderColor: toneColor(p.tone, p.color),
        borderWidth: lineWidthMm(p) * MM_TO_PT,
        borderLineCap: LineCapStyle.Round,
        ...(p.dash ? { borderDashArray: p.dash.map((d) => d * MM_TO_PT) } : {}),
      });
    } else if (p.kind === "stroke") {
      if (p.markupId) overlayStrokes.push(p);
      else drawStroke(p);
    } else {
      if (!Number.isFinite(p.at.x) || !Number.isFinite(p.at.y) || !Number.isFinite(p.size) || p.size <= 0) continue;
      const face = p.font ? sceneFonts.get(p.font) : undefined;
      const font: PDFFont = face?.font ?? (await standardFontFor(p.fontFamily, p.bold, p.italic));
      const size = (p.size / (face?.capHeight ?? STANDARD_SHEET_CAP_RATIO)) * MM_TO_PT;
      if (!Number.isFinite(size) || size <= 0) continue;
      const text = face ? p.text : winAnsi.text(font, p.text);
      const textWidth = font.widthOfTextAtSize(text, size);
      const dx = p.anchor === "middle" ? -textWidth / 2 : p.anchor === "end" ? -textWidth : 0;
      const safeHref = p.href ? resolveScheduleHref(p.href, print.resolveDocumentUrl) : null;
      const capPt = p.size * MM_TO_PT;
      const descPt = capPt * 0.24;
      // Match SVG vAlign="middle": shift baseline down by 0.35 * cap height so centered inline codes align identically in PDF and SVG.
      const vShiftMm = p.vAlign === "middle" ? p.size * 0.35 : 0;
      const ox = x(p.at.x);
      const oy = y(p.at.y);
      const baselineOy = y(p.at.y + vShiftMm);
      const rotateDeg = typeof p.rotate === "number" && Number.isFinite(p.rotate) ? p.rotate : 0;
      if (p.mask && text.length > 0) {
        const padX = Math.max(0.45, p.size * 0.22) * MM_TO_PT;
        const padY = Math.max(0.32, p.size * 0.16) * MM_TO_PT;
        const bx0 = dx - padX;
        const bx1 = dx + textWidth + padX;
        const halfH = (capPt * 1.24) / 2 + padY;
        const by0 = p.vAlign === "middle" ? -halfH : -descPt - padY;
        const by1 = p.vAlign === "middle" ? halfH : capPt + padY;
        const rad = rotateDeg ? (-rotateDeg * Math.PI) / 180 : 0;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const corner = (lx: number, ly: number) => ({ px: ox + lx * c - ly * s, py: oy + lx * s + ly * c });
        const pts = [corner(bx0, by0), corner(bx1, by0), corner(bx1, by1), corner(bx0, by1)];
        const maskPath = pts.map((q, i) => `${i === 0 ? "M" : "L"}${q.px.toFixed(3)} ${(height - q.py).toFixed(3)}`).join(" ") + " Z";
        page.drawSvgPath(maskPath, { x: 0, y: height, color: rgb(1, 1, 1), borderWidth: 0 });
      }
      const textColor = safeHref && !print.monochrome ? hexColor("#1d4ed8") : toneColor(p.tone, p.color, TEXT_TONE_GREY);
      if (rotateDeg) {
        // Paper turns clockwise with y down; PDF turns counter-clockwise with y up. The anchor shift turns with the words.
        const a = (-rotateDeg * Math.PI) / 180;
        const localY = -vShiftMm * MM_TO_PT;
        page.drawText(text, {
          x: ox + dx * Math.cos(a) - localY * Math.sin(a),
          y: oy + dx * Math.sin(a) + localY * Math.cos(a),
          size,
          font,
          color: textColor,
          rotate: degrees(-rotateDeg),
        });
      } else {
        page.drawText(text, { x: ox + dx, y: baselineOy, size, font, color: textColor });
        if (safeHref && textWidth > 0) {
          // Draw subtle link underline + attach a standard PDF URI Link annotation covering the text bounds.
          page.drawLine({
            start: { x: ox + dx, y: baselineOy - descPt * 0.45 },
            end: { x: ox + dx + textWidth, y: baselineOy - descPt * 0.45 },
            thickness: Math.max(0.35, capPt * 0.06),
            color: textColor,
          });
          const linkAnnot = doc.context.register(
            doc.context.obj({
              Type: "Annot",
              Subtype: "Link",
              Rect: [ox + dx, baselineOy - descPt, ox + dx + textWidth, baselineOy + capPt],
              Border: [0, 0, 0],
              A: {
                Type: "Action",
                S: "URI",
                URI: PDFString.of(safeHref),
              },
            }),
          );
          const existingAnnots = page.node.lookup(PDFName.of("Annots"), PDFArray);
          if (existingAnnots) existingAnnots.push(linkAnnot);
          else page.node.set(PDFName.of("Annots"), doc.context.obj([linkAnnot]));
        }
      }
    }
  }
  setPdfClip(undefined);

  const blocks = scene.textBlocks ?? [];
  if (blocks.length > 0) {
    if (!noteFonts) throw new Error("This sheet has notes, and their fonts weren't provided, so it can't be printed here");
    await drawTextBlocks(doc, page, blocks, noteFonts);
  }
  // Review markup strokes paint after text blocks so masked rich-text notes never obscure review ink.
  for (const s of overlayStrokes) drawStroke(s);
  for (const { markupLabel: label } of overlayStrokes) {
    for (const { from: a, to: b } of label?.leaders ?? []) {
      page.drawLine({ start: { x: x(a.x), y: y(a.y) }, end: { x: x(b.x), y: y(b.y) }, thickness: MARKUP_LABEL_FRAME_MM * MM_TO_PT, color: hexColor(MARKUP_LABEL_COLOR) });
    }
  }
  for (const { markupLabel: label } of overlayStrokes) {
    if (!label) continue;
    const { at, width, height, lines, pad, step, fontSize } = label;
    const font = await standardFontFor("Courier");
    page.drawRectangle({ x: x(at.x), y: y(at.y + height), width: width * MM_TO_PT, height: height * MM_TO_PT, color: rgb(1, 1, 1), borderColor: hexColor(MARKUP_LABEL_COLOR), borderWidth: MARKUP_LABEL_FRAME_MM * MM_TO_PT });
    lines.forEach((line, i) => {
      const text = winAnsi.text(font, line);
      const size = Math.min(fontSize, (width - 2 * pad) / font.widthOfTextAtSize(text, 1)) * MM_TO_PT;
      page.drawText(text, { x: x(at.x + pad), y: y(at.y + pad + fontSize + i * step), font, size, color: hexColor(MARKUP_LABEL_COLOR) });
    });
  }

  return { bytes: await doc.save({ useObjectStreams: false }), embeddedDetails, substitutedText: winAnsi.substituted };
}


/** A `data:image/...;base64,...` URI's bytes, or null for any other URI. */
export function dataUriBytes(uri: string): Uint8Array | null {
  const m = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/i.exec(uri);
  if (!m) return null;
  const bin = atob(m[1]!);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** PNG or JPEG by its first bytes (what a PDF can embed as is), else null. */
export function sniffPictureType(bytes: Uint8Array): "png" | "jpeg" | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  return null;
}

async function uriPictureBytes(uri: string, fetchImage: ((uri: string) => Promise<Uint8Array>) | undefined): Promise<Uint8Array> {
  const inline = dataUriBytes(uri);
  if (inline) return inline;
  if (!/^(?:https:\/\/|\/(?!\/))/.test(uri)) throw new Error("only https://, /-relative and data: pictures print");
  if (fetchImage) return fetchImage(uri);
  const res = await fetch(uri);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * A picture the model points at by URI (a plan's site aerial): placed by its
 * paper corners (turned with the plan), cut to its viewport's crop, screened
 * by its opacity, and greyed for a halftone or a black-only print (a
 * Saturation-blend grey wash keeps the picture's lightness). One that can't be
 * read prints as its crop outline with the reason, never silently missing.
 */
async function drawUriPicture(
  doc: PDFDocument,
  page: ReturnType<PDFDocument["addPage"]>,
  im: NonNullable<SheetScene["images"]>[number],
  ctx: {
    readonly x: (mm: number) => number;
    readonly y: (mm: number) => number;
    readonly height: number;
    readonly regular: PDFFont;
    readonly monochrome: boolean;
    readonly fetchImage?: (uri: string) => Promise<Uint8Array>;
  },
): Promise<void> {
  const { x, y } = ctx;
  const clipPts = im.clip && im.clip.length >= 3 ? im.clip : [im.at, { x: im.at.x + im.size.x, y: im.at.y }, { x: im.at.x + im.size.x, y: im.at.y + im.size.y }, { x: im.at.x, y: im.at.y + im.size.y }];
  const tracePath = () => [moveTo(x(clipPts[0]!.x), y(clipPts[0]!.y)), ...clipPts.slice(1).map((q) => lineTo(x(q.x), y(q.y))), closePath()];
  let embedded: Awaited<ReturnType<PDFDocument["embedPng"]>>;
  try {
    const bytes = await uriPictureBytes(im.uri!, ctx.fetchImage);
    const kind = sniffPictureType(bytes);
    if (!kind) throw new Error("it is not a PNG or JPEG");
    embedded = kind === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    page.pushOperators(pushGraphicsState(), setLineWidth(0.5), setDashPattern([3, 2], 0), ...tracePath(), stroke(), popGraphicsState());
    page.drawText(`${im.name}: not printed (${reason})`.slice(0, 160), { x: x(clipPts[0]!.x) + 4, y: y(clipPts[0]!.y) - 10, size: 7, font: ctx.regular, color: rgb(0.4, 0.4, 0.4) });
    return;
  }
  const c = im.corners ?? { tl: im.at, tr: { x: im.at.x + im.size.x, y: im.at.y }, bl: { x: im.at.x, y: im.at.y + im.size.y } };
  const tl = { x: x(c.tl.x), y: y(c.tl.y) };
  const tr = { x: x(c.tr.x), y: y(c.tr.y) };
  const bl = { x: x(c.bl.x), y: y(c.bl.y) };
  const width = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const tall = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const angle = (Math.atan2(tr.y - tl.y, tr.x - tl.x) * 180) / Math.PI;
  const washed = im.grayscale === true || ctx.monochrome;
  page.pushOperators(pushGraphicsState(), ...tracePath(), clip(), endPath());
  // A Saturation wash blends with what is under it. Over the page's empty
  // backdrop it would fill the screened picture's see-through half with the
  // wash's grey and print it darker than the photo itself, so a greyed
  // picture is screened over paper white first, as the plan shows it.
  if (washed) page.pushOperators(setFillingGrayscaleColor(1), ...tracePath(), fill());
  page.drawImage(embedded, {
    x: bl.x,
    y: bl.y,
    width,
    height: tall,
    ...(Math.abs(angle) > 1e-9 ? { rotate: degrees(angle) } : {}),
    ...(im.opacity !== undefined && im.opacity < 1 ? { opacity: im.opacity } : {}),
  });
  if (washed) {
    const wash = doc.context.obj({ Type: "ExtGState", BM: "Saturation" });
    const gs = page.node.newExtGState("GSSat", doc.context.register(wash));
    page.pushOperators(pushGraphicsState(), setGraphicsState(gs), setFillingGrayscaleColor(0.5), ...tracePath(), fill(), popGraphicsState());
  }
  page.pushOperators(popGraphicsState());
}
