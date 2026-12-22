// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { buildSheetSceneFor, buildViewScene, canonicalJson, modelToPaper, withCategoryRegistry, type CategoryRegistry, type ModelState, type SheetDrawOptions, type SheetReference, type Vec2 } from "@permitzip/bim-kernel";
import type { RenderSetOptions, RenderedDrawingSet, SheetDigest, SheetImageSource } from "@permitzip/bim-sheets";
import { RenderJobError } from "./words";
import { loadResvg } from "../scripts/render-images";
import { highlightInView, highlightOnSheet, padBox, rasterizeSceneImage, unionBoxes, type PaperBox, type RenderedImage, type SceneImageOptions } from "./scene-image";

/**
 * What the opt-in drawing tools draw from a saved model: a picture of a view
 * or a sheet, the PDF of a view, a sheet or a whole set, and the digests that
 * say whether a sheet still draws as it was printed. The tools find the sheets
 * and read what the caller may see (linked plans, the firm's classes, the
 * title block), then ask here for the drawing, which needs nothing but what it
 * is given. So a server can draw in a process of its own (`savedDrawingsApart`
 * in `views.ts`) and get the same bytes. Storing, recording and issuing stay
 * with the tools.
 */

/** What a print or a check that nobody is waiting for says, stopped while it draws or before it is stored. */
export const SHEET_PRINT_STOPPED = "Printing the sheet was stopped: nobody was waiting for it any more. Nothing was printed.";
export const SET_PRINT_STOPPED = "Printing the set was stopped: nobody was waiting for it any more. Nothing was printed.";
export const SET_CHECK_STOPPED = "Checking how the sheets draw now was stopped: nobody was waiting for it any more.";

const FT = 304.8;

interface PictureSettings {
  readonly dpi: number;
  readonly maxPx: number;
  /** Directory of the note fonts. */
  readonly fontDir: string;
  /** Elements or drawn items to outline in red. */
  readonly highlightIds: readonly string[];
  /** Part of the drawing, paper mm from its top-left. */
  readonly regionMm?: PaperBox;
}

export interface ViewImageDrawing extends PictureSettings {
  readonly kind: "view";
  readonly viewId: string;
  readonly backgrounds: readonly SheetReference[];
  /** Part of the view, in view feet. Wins over `regionMm`. */
  readonly regionFt?: PaperBox;
  /** Frame these when no region is given. */
  readonly focusIds: readonly string[];
}

export interface SheetImageDrawing extends PictureSettings {
  readonly kind: "sheet";
  readonly sheetId: string;
  readonly sheet: SheetDrawOptions;
  readonly monochrome?: boolean;
}

export type ImageDrawing = ViewImageDrawing | SheetImageDrawing;

export interface DrawnImage {
  readonly image: RenderedImage;
  readonly revision: number;
  /** The whole drawing's paper, mm. */
  readonly paper: Vec2;
  readonly highlighted: readonly string[];
  readonly notHighlighted: readonly string[];
  readonly focusMissing: readonly string[];
  /** Focus elements that are in the view but outside the region asked for. */
  readonly focusOutside: readonly string[];
}

export interface ViewPdfDrawing {
  readonly viewId: string;
  readonly title: string;
  readonly backgrounds: readonly SheetReference[];
  readonly fontDir: string;
}

export interface DrawnPdf {
  readonly bytes: Uint8Array;
  readonly paper: Vec2;
}

export interface SheetPdfDrawing {
  readonly sheetId: string;
  readonly title: string;
  readonly sheet: SheetDrawOptions;
  readonly snapshotSha256: string;
  readonly renderer: string;
  readonly fontDir: string;
}

export interface DrawnSheetPdf {
  readonly bytes: Uint8Array;
  /** What printed differently from the screen or off the drawing area (`sheetPrintNotes`). */
  readonly notes: readonly string[];
}

export interface SheetDigestsDrawing {
  readonly sheetIds: readonly string[];
  readonly sheet: SheetDrawOptions;
}

export interface SetDrawing {
  /**
   * A print also needs each sheet's digest, to compare an issue with later.
   * An issue also needs each sheet's own PDF, to record its fingerprint.
   */
  readonly purpose: "print" | "issue";
  /** The set, its sheets named in order. */
  readonly set: Omit<RenderSetOptions, "sheets" | "noteFonts" | "images" | "resolveDocumentUrl"> & { readonly sheets: readonly string[] };
  readonly fontDir: string;
}

export interface DrawnSet {
  /** `sheetPdfs` is empty for a print. */
  readonly set: RenderedDrawingSet;
  /** Empty for an issue. */
  readonly digests: readonly SheetDigest[];
}

interface WaitOptions {
  /** Aborts when nobody waits for the drawing any more. */
  readonly signal?: AbortSignal;
}

export interface DrawOptions extends WaitOptions {
  /** The categories to draw with: the built-in ones, or a firm library's. */
  readonly categories: CategoryRegistry;
}

interface ImageOptions {
  /** Loads a picture placed on a sheet, always in the calling process, as the caller. Absent: a sheet with one is refused. */
  readonly images?: SheetImageSource;
}

interface SetWaitOptions extends WaitOptions {
  /**
   * An issue a person approved, whose revision row may already be saved: it is
   * never refused because others are drawing, and only its own drawing counts
   * against its time.
   */
  readonly approved?: boolean;
}

export type SetDrawOptions = SetWaitOptions & ImageOptions;

/** Who draws for the opt-in drawing tools. */
export interface SavedDrawings {
  image(model: ModelState, drawing: ImageDrawing, opts: DrawOptions): Promise<DrawnImage>;
  viewPdf(model: ModelState, drawing: ViewPdfDrawing, opts: DrawOptions): Promise<DrawnPdf>;
  sheetPdf(model: ModelState, drawing: SheetPdfDrawing, opts: DrawOptions & ImageOptions): Promise<DrawnSheetPdf>;
  drawingSet(model: ModelState, drawing: SetDrawing, opts: SetDrawOptions): Promise<DrawnSet>;
  sheetDigests(model: ModelState, drawing: SheetDigestsDrawing, opts: SetWaitOptions): Promise<readonly SheetDigest[]>;
}

/** Grow a box about its centre to at least `mm` each way, so a zoom keeps some context. */
function atLeast(b: PaperBox, mm: number): PaperBox {
  const cx = (b.min.x + b.max.x) / 2;
  const cy = (b.min.y + b.max.y) / 2;
  const hw = Math.max(mm, b.max.x - b.min.x) / 2;
  const hh = Math.max(mm, b.max.y - b.min.y) / 2;
  return { min: { x: cx - hw, y: cy - hh }, max: { x: cx + hw, y: cy + hh } };
}

function overlaps(a: PaperBox, b: PaperBox): boolean {
  return a.min.x <= b.max.x && b.min.x <= a.max.x && a.min.y <= b.max.y && b.min.y <= a.max.y;
}

async function rasterize(...args: [Parameters<typeof rasterizeSceneImage>[1], SceneImageOptions]): Promise<RenderedImage> {
  const resvg = await loadResvg();
  if (!resvg) throw new Error("The PNG rasterizer '@resvg/resvg-js' is not installed on this host, so there is no picture. Install it and restart the server.");
  return rasterizeSceneImage(resvg.Resvg, ...args);
}

async function viewImage(model: ModelState, drawing: ViewImageDrawing, categories: CategoryRegistry): Promise<DrawnImage> {
  const view = model.elements[drawing.viewId];
  if (!view || view.kind !== "view") throw new Error(`View ${drawing.viewId} does not exist`);
  const { scene, frame } = withCategoryRegistry(categories, () => buildViewScene(model, view.id, drawing.backgrounds));
  const highlight = highlightInView(model, view, frame, drawing.highlightIds);
  const focus = drawing.focusIds.length > 0 ? highlightInView(model, view, frame, drawing.focusIds) : null;
  let region: PaperBox | null = null;
  if (drawing.regionFt) {
    const a = modelToPaper(frame, { x: drawing.regionFt.min.x * FT, y: drawing.regionFt.min.y * FT });
    const b = modelToPaper(frame, { x: drawing.regionFt.max.x * FT, y: drawing.regionFt.max.y * FT });
    region = unionBoxes([{ min: a, max: a }, { min: b, max: b }]);
  } else if (drawing.regionMm) {
    region = drawing.regionMm;
  } else if (focus) {
    const u = unionBoxes(focus.boxes);
    region = u ? atLeast(padBox(u, 12), 60) : null;
  }
  const image = await rasterize(scene, { dpi: drawing.dpi, maxPx: drawing.maxPx, region, highlights: highlight.boxes, fontDir: drawing.fontDir });
  // A region given with focus ids wins; say which focus elements it leaves out instead of drawing them silently away.
  const asked = drawing.regionFt || drawing.regionMm ? region : null;
  const focusOutside = focus && asked ? focus.found.filter((_, i) => { const b = focus.boxes[i]; return b !== undefined && !overlaps(b, asked); }) : [];
  return { image, revision: scene.revision, paper: scene.paper, highlighted: highlight.found, notHighlighted: highlight.missing, focusMissing: focus?.missing ?? [], focusOutside };
}

async function sheetImage(model: ModelState, drawing: SheetImageDrawing, categories: CategoryRegistry): Promise<DrawnImage> {
  const scene = withCategoryRegistry(categories, () => buildSheetSceneFor(model, drawing.sheetId, drawing.sheet));
  const highlight = highlightOnSheet(model, drawing.sheetId, drawing.highlightIds);
  const image = await rasterize(scene, { dpi: drawing.dpi, maxPx: drawing.maxPx, region: drawing.regionMm ?? null, highlights: highlight.boxes, fontDir: drawing.fontDir, monochrome: drawing.monochrome });
  return { image, revision: scene.revision, paper: scene.paper, highlighted: highlight.found, notHighlighted: highlight.missing, focusMissing: [], focusOutside: [] };
}

/** Draws in this process, on the calling thread: for an embedding host or a test, never a server with others to answer. */
export const savedDrawingsHere: SavedDrawings = {
  image: (model, drawing, { categories }) => drawing.kind === "view" ? viewImage(model, drawing, categories) : sheetImage(model, drawing, categories),
  async viewPdf(model, { viewId, title, backgrounds, fontDir }, { categories }) {
    const { nodeNoteFonts, renderSheetPdf } = await import("@permitzip/bim-sheets");
    const { scene } = withCategoryRegistry(categories, () => buildViewScene(model, viewId, backgrounds));
    const snapshotSha256 = createHash("sha256").update(canonicalJson({ modelId: model.modelId, revision: model.revision, viewId })).digest("hex");
    const pdf = await renderSheetPdf(scene, { title, modelRevision: model.revision, snapshotSha256, renderer: "mutinybim-mcp" }, nodeNoteFonts(fontDir));
    return { bytes: pdf.bytes, paper: scene.paper };
  },
  async sheetPdf(model, { sheetId, title, sheet, snapshotSha256, renderer, fontDir }, { categories, images }) {
    const { nodeNoteFonts, renderSheetPdf, sheetPrintNotes } = await import("@permitzip/bim-sheets");
    const scene = withCategoryRegistry(categories, () => buildSheetSceneFor(model, sheetId, sheet));
    const pdf = await renderSheetPdf(scene, { title, modelRevision: model.revision, snapshotSha256, renderer }, nodeNoteFonts(fontDir), images ?? null);
    const on = model.elements[sheetId];
    return { bytes: pdf.bytes, notes: sheetPrintNotes(model, sheetId, on?.kind === "sheet" ? on.number : sheetId, pdf) };
  },
  async drawingSet(model, { purpose, set, fontDir }, { images }) {
    // Verify the shareable snapshot after the worker reassembles the model.
    // A regular print only carries a revision key, never an issue snapshot.
    if (purpose === "issue" && createHash("sha256").update(canonicalJson(model)).digest("hex") !== set.snapshotSha256) {
      throw new RenderJobError("The drawing does not match the captured model. Nothing was issued. Try again.");
    }
    const { nodeNoteFonts, renderDrawingSet, setDrawOptions, sheetDigests } = await import("@permitzip/bim-sheets");
    const drawn = await renderDrawingSet(model, { ...set, noteFonts: nodeNoteFonts(fontDir), ...(images ? { images } : {}) });
    return purpose === "issue"
      ? { set: drawn, digests: [] }
      : { set: { ...drawn, sheetPdfs: [] }, digests: sheetDigests(model, set.sheets, setDrawOptions(set)) };
  },
  async sheetDigests(model, { sheetIds, sheet }) {
    const { sheetDigests } = await import("@permitzip/bim-sheets");
    return sheetDigests(model, sheetIds, sheet);
  },
};
