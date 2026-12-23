import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSheetSceneFor,
  buildViewScene,
  detailItemBounds,
  unitSystemOf,
  documentIndex,
  elementsAabb,
  frameForViewport,
  markupBounds,
  modelToPaper,
  sceneToSvg,
  sheetViewports,
  viewMapping,
  type DrawingItem,
  type LinkedSurfaceSource,
  type ModelState,
  type SheetScene,
  type Vec2,
  type ViewBackgrounds,
  type ViewElement,
  type ViewFrame,
} from "@permitzip/bim-kernel";
import type { ScriptRenderRequest } from "@permitzip/bim-script";
import type { ScriptRenderedImage } from "../host";

const MM_PER_IN = 25.4;
const DEFAULT_DPI = 150;
const DEFAULT_MAX_PX = 1800;

interface PaperBox {
  readonly min: { readonly x: number; readonly y: number };
  readonly max: { readonly x: number; readonly y: number };
}

function clampBox(b: PaperBox, paper: { readonly x: number; readonly y: number }): PaperBox {
  const minX = Math.max(0, Math.min(paper.x, b.min.x));
  const minY = Math.max(0, Math.min(paper.y, b.min.y));
  const maxX = Math.max(minX + 1, Math.min(paper.x, b.max.x));
  const maxY = Math.max(minY + 1, Math.min(paper.y, b.max.y));
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}

/** A partial script can miss printed text that moves a label. Only expand an
 * automatic crop for labels already drawn in this sheet's authorized scene. */
function includeRenderedLabels(scene: SheetScene, req: ScriptRenderRequest, region: PaperBox): PaperBox {
  if (req.kind !== "sheet" || !req.markupCrop || req.includeMarkups === false) return region;
  const ids = new Set(req.markupCrop.ids);
  const pad = req.markupCrop.padMm;
  let { x: x0, y: y0 } = region.min;
  let { x: x1, y: y1 } = region.max;
  for (const p of scene.primitives) {
    if (p.kind !== "stroke" || !p.markupLabel?.markupIds?.some(id => ids.has(id))) continue;
    const { at, width, height } = p.markupLabel;
    x0 = Math.min(x0, at.x - pad);
    y0 = Math.min(y0, at.y - pad);
    x1 = Math.max(x1, at.x + width + pad);
    y1 = Math.max(y1, at.y + height + pad);
  }
  return { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } };
}

function unionPaperBoxes(boxes: readonly PaperBox[]): PaperBox | null {
  if (boxes.length === 0) return null;
  return {
    min: { x: Math.min(...boxes.map((b) => b.min.x)), y: Math.min(...boxes.map((b) => b.min.y)) },
    max: { x: Math.max(...boxes.map((b) => b.max.x)), y: Math.max(...boxes.map((b) => b.max.y)) },
  };
}

function drawnItemBox(model: ModelState, item: DrawingItem, toPaper: (p: Vec2) => Vec2): PaperBox | null {
  return detailItemBounds(item, toPaper, unitSystemOf(model)) ?? unionPaperBoxes(item.points.map((p) => toPaper(p)).map((p) => ({ min: p, max: p })));
}

function corners3d(box: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }) {
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) out.push({ x, y, z });
  return out;
}

function cropSvg(svg: string, region: PaperBox, highlights: readonly PaperBox[]): string {
  if (typeof svg !== "string") return "";
  const w = Math.max(1, region.max.x - region.min.x);
  const h = Math.max(1, region.max.y - region.min.y);
  const out = svg.replace(
    /viewBox="[^"]*"/,
    `viewBox="${region.min.x.toFixed(2)} ${region.min.y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}"`,
  );
  if (highlights.length === 0) return out;
  const stroke = Math.max(0.45, Math.min(1.6, Math.max(w, h) * 0.0022));
  const boxes = highlights
    .map(
      (b) =>
        `<rect x="${b.min.x.toFixed(2)}" y="${b.min.y.toFixed(2)}" width="${Math.max(1, b.max.x - b.min.x).toFixed(2)}" height="${Math.max(1, b.max.y - b.min.y).toFixed(2)}" fill="rgba(220,38,38,0.06)" stroke="#dc2626" stroke-width="${stroke.toFixed(2)}" stroke-dasharray="${(stroke * 3).toFixed(2)} ${(stroke * 2).toFixed(2)}"/>`,
    )
    .join("");
  return out.replace("</svg>", `<g data-highlight="script-render">${boxes}</g></svg>`);
}

function highlightBoxesForView(model: ModelState, view: ViewElement, frame: ViewFrame, ids: readonly string[] | undefined): PaperBox[] {
  if (!ids || ids.length === 0) return [];
  const boxes: PaperBox[] = [];
  const index = documentIndex(model);
  const drawn = new Map<string, DrawingItem>((index.itemsByOwner.get(view.id) ?? []).map((i) => [i.id, i]));
  let mapping: ReturnType<typeof viewMapping> | null = null;
  try {
    mapping = viewMapping(model, view);
  } catch {
    mapping = null;
  }
  for (const id of ids) {
    const item = drawn.get(id);
    if (item && !item.deleted && item.points.length > 0) {
      const box = drawnItemBox(model, item, (p) => modelToPaper(frame, p));
      if (box) {
        boxes.push({ min: { x: box.min.x - 1.5, y: box.min.y - 1.5 }, max: { x: box.max.x + 1.5, y: box.max.y + 1.5 } });
        continue;
      }
    }
    const aabb = mapping && mapping.modelReason === null ? elementsAabb(model, [id]) : null;
    if (!aabb || !mapping) continue;
    const m = mapping;
    const pts = corners3d(aabb).map((c) => {
      const d = m.toDrawing(c);
      return modelToPaper(frame, { x: d.u, y: d.v });
    });
    const box = unionPaperBoxes(pts.map((p) => ({ min: p, max: p })));
    if (box) boxes.push({ min: { x: box.min.x - 1.5, y: box.min.y - 1.5 }, max: { x: box.max.x + 1.5, y: box.max.y + 1.5 } });
  }
  return boxes;
}

type ModelBox = { readonly min: { readonly x: number; readonly y: number; readonly z: number }; readonly max: { readonly x: number; readonly y: number; readonly z: number } };

/** A model-space box (mm) on a view's paper: its eight corners through the view's mapping, boxed. Null where the view can't map model points. */
function modelBoxOnPaper(model: ModelState, view: ViewElement, frame: ViewFrame, box: ModelBox): PaperBox | null {
  let mapping: ReturnType<typeof viewMapping>;
  try {
    mapping = viewMapping(model, view);
  } catch {
    return null;
  }
  if (mapping.modelReason !== null) return null;
  const pts = corners3d(box).map((c) => {
    const d = mapping.toDrawing(c);
    return modelToPaper(frame, { x: d.u, y: d.v });
  });
  return unionPaperBoxes(pts.map((p) => ({ min: p, max: p })));
}

const overlaps = (b: PaperBox, paper: { readonly x: number; readonly y: number }) => b.max.x > 0 && b.max.y > 0 && b.min.x < paper.x && b.min.y < paper.y;
const fmt = (n: number) => String(Math.round(n * 10) / 10);
const boxText = (b: PaperBox) => `(${fmt(b.min.x)}, ${fmt(b.min.y)})-(${fmt(b.max.x)}, ${fmt(b.max.y)})`;

/**
 * The paper region a view render crops to. `regionMm` is paper millimetres from the image's
 * top-left, the same on every view and sheet; `modelRegionMm` (model millimetres) and
 * `aroundIds` (elements' boxes, grown by `aroundPadMm`) go through the view's own mapping, so a
 * plan or a section crops to that part of the model. A region off the paper is refused in words
 * rather than shrunk to a 1 mm corner.
 */
function viewRenderRegion(model: ModelState, view: ViewElement, frame: ViewFrame, scene: SheetScene, req: ScriptRenderRequest): PaperBox | undefined {
  const paper = scene.paper;
  const size = `${fmt(paper.x)} x ${fmt(paper.y)} mm`;
  if (req.regionMm) {
    if (!overlaps(req.regionMm, paper)) {
      throw new Error(`regionMm ${boxText(req.regionMm)} is off view "${view.name}", whose paper is ${size}. regionMm is paper millimetres from the image's top-left corner; to crop to model coordinates pass modelRegion, or around: [ids].`);
    }
    return req.regionMm;
  }
  if (req.modelRegionMm) {
    const r = req.modelRegionMm;
    const box = modelBoxOnPaper(model, view, frame, {
      min: { x: Math.min(r.min.x, r.max.x), y: Math.min(r.min.y, r.max.y), z: Math.min(r.min.z ?? 0, r.max.z ?? 0) },
      max: { x: Math.max(r.min.x, r.max.x), y: Math.max(r.min.y, r.max.y), z: Math.max(r.min.z ?? 0, r.max.z ?? 0) },
    });
    if (!box) throw new Error(`View "${view.name}" can't place model coordinates on paper; pass regionMm in paper millimetres (its paper is ${size}).`);
    if (!overlaps(box, paper)) throw new Error(`modelRegion is outside view "${view.name}" (on its paper at ${boxText(box)}; the paper is ${size}). Check the coordinates are model millimetres in this view's crop.`);
    return box;
  }
  if (req.aroundIds && req.aroundIds.length > 0) {
    const aabb = elementsAabb(model, [...req.aroundIds]);
    if (!aabb) throw new Error(`around: none of ${req.aroundIds.slice(0, 5).join(", ")} has a body in the model to crop to.`);
    const pad = req.aroundPadMm ?? 1000;
    const box = modelBoxOnPaper(model, view, frame, {
      min: { x: aabb.min.x - pad, y: aabb.min.y - pad, z: aabb.min.z - pad },
      max: { x: aabb.max.x + pad, y: aabb.max.y + pad, z: aabb.max.z + pad },
    });
    if (!box) throw new Error(`View "${view.name}" can't place model elements on paper; pass regionMm in paper millimetres (its paper is ${size}).`);
    if (!overlaps(box, paper)) throw new Error(`around: those elements are outside view "${view.name}" (its crop doesn't show them).`);
    return box;
  }
  return undefined;
}

function highlightBoxesForSheet(model: ModelState, sheetId: string, ids: readonly string[] | undefined): PaperBox[] {
  if (!ids || ids.length === 0) return [];
  const sheet = model.elements[sheetId];
  if (!sheet || sheet.kind !== "sheet" || sheet.deleted) return [];
  const index = documentIndex(model);
  const ownMarkups = new Map<string, DrawingItem>((index.markupsBySheet.get(sheet.id) ?? []).map((i) => [i.id, i]));
  const ownItems = new Map<string, DrawingItem>((index.itemsByOwner.get(sheet.id) ?? []).map((i) => [i.id, i]));
  const boxes: PaperBox[] = [];
  const rest: string[] = [];
  for (const id of ids) {
    const mk = ownMarkups.get(id);
    if (mk && !mk.deleted) {
      const b = markupBounds(mk);
      if (b) {
        boxes.push({ min: { x: b.min.x - 4, y: b.min.y - 4 }, max: { x: b.max.x + 4, y: b.max.y + 4 } });
        continue;
      }
    }
    const item = ownItems.get(id);
    if (item && !item.deleted && item.points.length > 0) {
      const b = drawnItemBox(model, item, (p) => p);
      if (b) {
        boxes.push({ min: { x: b.min.x - 1.5, y: b.min.y - 1.5 }, max: { x: b.max.x + 1.5, y: b.max.y + 1.5 } });
        continue;
      }
    }
    rest.push(id);
  }
  if (rest.length > 0) {
    for (const { viewport, view } of sheetViewports(model, sheet)) {
      if (view.viewType === "schedule") continue;
      const frame = frameForViewport(model, viewport, view);
      const left = frame.center.x - frame.size.x / 2;
      const top = frame.center.y - frame.size.y / 2;
      for (const b of highlightBoxesForView(model, view, frame, rest)) {
        if (b.max.x < left || b.min.x > left + frame.size.x || b.max.y < top || b.min.y > top + frame.size.y) continue;
        boxes.push(b);
      }
    }
  }
  return boxes;
}

export type ResvgModule = {
  Resvg: new (
    svg: string,
    options?: {
      fitTo?: { mode: "width" | "height"; value: number };
      background?: string;
      font?: {
        fontFiles?: string[];
        fontDirs?: string[];
        loadSystemFonts?: boolean;
        defaultFontFamily?: string;
        sansSerifFamily?: string;
        serifFamily?: string;
        monospaceFamily?: string;
      };
    },
  ) => { render(): { width: number; height: number; asPng(): Uint8Array } };
};

let resvgLoader: Promise<ResvgModule | null> | null = null;
let cachedDefaultFontFiles: string[] | null = null;

function collectFontFilesInDir(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir)
      .filter((f) => /\.(ttf|otf)$/i.test(f))
      .sort()
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

/**
 * Resolve explicit `.ttf`/`.otf` font files for `@resvg/resvg-js`.
 *
 * Minimal Linux containers (such as slim Docker images without fontconfig) return
 * zero glyphs when `resvg` relies solely on `loadSystemFonts: true`, so we always
 * prefer explicit font files — caller-provided `fontFiles`/`fontDirs` first, then
 * the bundled Liberation Sans fonts matching `@permitzip/bim-kernel`'s measured
 * note metrics (`packages/bim-sheets/fonts`, `public/mutinybim/fonts`, or Debian's
 * `/usr/share/fonts/truetype/liberation`).
 */
export function resolveRenderFontFiles(opts: {
  readonly fontFiles?: readonly string[];
  readonly fontDirs?: readonly string[];
} = {}): string[] {
  const seen = new Set<string>();
  const add = (file: string) => {
    if (existsSync(file)) seen.add(file);
  };
  for (const f of opts.fontFiles ?? []) add(f);
  for (const dir of opts.fontDirs ?? []) {
    for (const f of collectFontFilesInDir(dir)) seen.add(f);
  }
  if (seen.size > 0) return [...seen];

  if (!cachedDefaultFontFiles) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
      path.resolve(here, "../../../bim-sheets/fonts"),
      path.resolve(process.cwd(), "packages/bim-sheets/fonts"),
      path.resolve(process.cwd(), "public/mutinybim/fonts"),
      "/usr/share/fonts/truetype/liberation",
    ];
    for (const dir of candidates) {
      const found = collectFontFilesInDir(dir);
      if (found.length > 0) {
        cachedDefaultFontFiles = found;
        break;
      }
    }
    if (!cachedDefaultFontFiles) cachedDefaultFontFiles = [];
  }
  return [...cachedDefaultFontFiles];
}

export async function loadResvg(): Promise<ResvgModule | null> {
  if (!resvgLoader) {
    // Dynamic runtime import so @permitzip/bim-mcp keeps zero mandatory native deps in edge/lightweight builds.
    const pkgName = "@resvg/resvg-js";
    resvgLoader = import(/* @vite-ignore */ pkgName)
      .then((m) => (m && "Resvg" in m ? (m as ResvgModule) : null))
      .catch(() => null);
  }
  return resvgLoader;
}

/** A transient plan of the checked target. Only projected coordinates enter the SVG. */
export async function renderCoveragePlan(plan: {
  readonly outline: readonly Vec2[];
  readonly holes?: readonly (readonly Vec2[])[];
  readonly gaps: readonly (readonly Vec2[])[];
  readonly exclusions: readonly (readonly Vec2[])[];
}, revision: number): Promise<ScriptRenderedImage | undefined> {
  const renderer = await loadResvg();
  const box = unionPaperBoxes(plan.outline.map(p => ({ min: p, max: p })));
  if (!renderer || !box) return undefined;
  const width = 840, height = 480, header = 56, margin = 24;
  const dx = box.max.x - box.min.x, dy = box.max.y - box.min.y;
  const scale = Math.min((width - 2 * margin) / dx, (height - header - 2 * margin) / dy);
  if (!(dx > 0 && dy > 0 && scale > 0 && Number.isFinite(scale))) return undefined;
  // Subtract the model origin before scaling. Model Y increases upwards.
  const ring = (points: readonly Vec2[]) => "M" + points.map(p => {
    const x = width / 2 + (p.x - box.min.x - dx / 2) * scale;
    const y = (height + header) / 2 - (p.y - box.min.y - dy / 2) * scale;
    return `${x.toFixed(3)} ${y.toFixed(3)}`;
  }).join("L") + "Z";
  const target = [plan.outline, ...(plan.holes ?? [])].map(ring).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>
      <clipPath id="target"><path d="${target}" clip-rule="evenodd"/></clipPath>
      <pattern id="excluded" patternUnits="userSpaceOnUse" width="8" height="8">
        <rect width="8" height="8" fill="white"/><path d="M0 8L8 0" stroke="slategray" stroke-width="2"/>
      </pattern>
    </defs>
    <g font-family="Liberation Sans" font-size="18">
      <text x="24" y="37" font-weight="bold">Proposed finish coverage</text>
      <rect x="410" y="21" width="18" height="18" fill="powderblue"/><text x="436" y="37">Covered</text>
      <rect x="544" y="21" width="18" height="18" fill="crimson"/><text x="570" y="37">Uncovered</text>
      <rect x="696" y="21" width="18" height="18" fill="url(#excluded)"/><text x="722" y="37">Excluded</text>
    </g>
    <path d="${target}" fill-rule="evenodd" fill="powderblue" stroke="black" stroke-width="3"/>
    <g clip-path="url(#target)">
      ${plan.exclusions.map(r => `<path d="${ring(r)}" fill="url(#excluded)"/>`).join("")}
      ${plan.gaps.map(r => `<path d="${ring(r)}" fill="crimson" stroke="crimson"/>`).join("")}
    </g>
  </svg>`;
  const fontFiles = resolveRenderFontFiles();
  const image = new renderer.Resvg(svg, { background: "white", font: { fontFiles, loadSystemFonts: !fontFiles.length } }).render();
  const mmPerPx = MM_PER_IN / DEFAULT_DPI;
  return {
    kind: "view", targetId: "floor-finish-coverage", targetName: "Proposed finish coverage", revision,
    label: "Proposed finish coverage (red gaps, hatched exclusions)",
    widthPx: image.width, heightPx: image.height, dpi: DEFAULT_DPI, png: Buffer.from(image.asPng()),
    regionMm: { min: { x: 0, y: 0 }, max: { x: image.width * mmPerPx, y: image.height * mmPerPx } },
  };
}

async function rasterizeScene(
  scene: SheetScene,
  req: ScriptRenderRequest,
  highlights: readonly PaperBox[],
  fontFiles: readonly string[],
  fontDirs: readonly string[],
  asked: PaperBox | undefined = req.regionMm,
): Promise<{ png: Buffer; widthPx: number; heightPx: number; dpi: number; region: PaperBox }> {
  const resvgMod = await loadResvg();
  if (!resvgMod) {
    throw new Error(
      "Optional PNG rasterizer '@resvg/resvg-js' is not installed on this host; install '@resvg/resvg-js' or configure a custom renderImages host to attach sheet/view images.",
    );
  }
  const full: PaperBox = { min: { x: 0, y: 0 }, max: { x: scene.paper.x, y: scene.paper.y } };
  const region = asked ? clampBox(includeRenderedLabels(scene, req, asked), scene.paper) : full;
  const wMm = Math.max(1, region.max.x - region.min.x);
  const hMm = Math.max(1, region.max.y - region.min.y);
  const askedDpi = req.dpi ?? DEFAULT_DPI;
  const maxPx = req.maxPx ?? DEFAULT_MAX_PX;
  const rawW = (wMm / MM_PER_IN) * askedDpi;
  const rawH = (hMm / MM_PER_IN) * askedDpi;
  const scale = Math.min(1, maxPx / Math.max(rawW, rawH));
  const widthPx = Math.max(1, Math.round(rawW * scale));
  const svg = cropSvg(sceneToSvg(scene, { monochrome: req.monochromeSheet ?? false }), region, highlights);
  const resvg = new resvgMod.Resvg(svg, {
    fitTo: { mode: "width", value: widthPx },
    background: "#ffffff",
    font: {
      ...(fontFiles.length > 0 ? { fontFiles: [...fontFiles] } : {}),
      ...(fontDirs.length > 0 ? { fontDirs: [...fontDirs] } : {}),
      loadSystemFonts: fontFiles.length === 0,
      defaultFontFamily: "Liberation Sans",
      sansSerifFamily: "Liberation Sans",
      serifFamily: "Liberation Sans",
      monospaceFamily: "Liberation Sans",
    },
  });
  const rendered = resvg.render();
  return {
    png: Buffer.from(rendered.asPng()),
    widthPx: rendered.width,
    heightPx: rendered.height,
    dpi: Math.round(askedDpi * scale),
    region,
  };
}

export interface RenderScriptRequestsOptions {
  readonly fontFiles?: readonly string[];
  readonly fontDirs?: readonly string[];
  /** Pre-cut linked-model architectural backgrounds keyed by view id (`ViewBackgrounds`). */
  readonly backgrounds?: ViewBackgrounds;
  /**
   * Optional lazy loader for linked-model backgrounds. Invoked once per
   * `renderScriptRequests` call with the deduplicated list of views touched by
   * the requests (standalone views and every viewport's view on requested sheets).
   * When drawing apart, the signal stops further reads on timeout or cancellation.
   */
  readonly loadBackgrounds?: (views: readonly ViewElement[], signal?: AbortSignal) => Promise<ViewBackgrounds>;
  /**
   * Linked models (the host's linked index) drawn as halftone context in saved
   * 3D views, inside each view's crop box (`linked-3d.ts` in the kernel). A
   * request with `linkedModels: false` leaves them out.
   */
  readonly linked3d?: readonly LinkedSurfaceSource[];
}

/** Whether a render shows a saved 3D view (itself, or on a sheet), so the host loads linked models for it. */
export function renderNeedsLinked3d(model: ModelState, requests: readonly ScriptRenderRequest[]): boolean {
  return requests.some((req) => req.linkedModels !== false && collectTargetViews(model, [req]).some((v) => v.viewType === "three_d" && !!v.props?.camera3d));
}

function collectTargetViews(model: ModelState, requests: readonly ScriptRenderRequest[]): ViewElement[] {
  const seen = new Map<string, ViewElement>();
  for (const req of requests) {
    if (req.kind === "sheet") {
      const sheet = model.elements[req.targetId];
      if (!sheet || sheet.kind !== "sheet" || sheet.deleted) continue;
      for (const { view } of sheetViewports(model, sheet)) {
        if (!view.deleted && !seen.has(view.id)) seen.set(view.id, view);
      }
    } else {
      const view = model.elements[req.targetId];
      if (!view || view.kind !== "view" || view.deleted) continue;
      if (!seen.has(view.id)) seen.set(view.id, view);
    }
  }
  return [...seen.values()];
}

/** The linked-plan backgrounds these requests draw: the ones given, and the ones the host loads for their views. */
export async function renderBackgrounds(model: ModelState, requests: readonly ScriptRenderRequest[], opts: Pick<RenderScriptRequestsOptions, "backgrounds" | "loadBackgrounds">): Promise<ViewBackgrounds> {
  const targetViews = opts.loadBackgrounds ? collectTargetViews(model, requests.filter(r => r.linkedModels !== false)) : [];
  const loaded = opts.loadBackgrounds && targetViews.length > 0 ? await opts.loadBackgrounds(targetViews) : undefined;
  return { ...loaded, ...opts.backgrounds };
}

/**
 * Default host-side image renderer for `bim_run_script` (`ctx.render` / `markups.renderSheet`).
 * Renders each requested sheet or view at the requested region/DPI using `@permitzip/bim-kernel`
 * SVG output + `@resvg/resvg-js` when available. It draws on the calling
 * thread: a server calls `renderViewsApart` (`../render/views`) instead, which
 * runs this in a process with limits.
 */
export async function renderScriptRequests(
  model: ModelState,
  requests: readonly ScriptRenderRequest[],
  opts: RenderScriptRequestsOptions = {},
): Promise<readonly ScriptRenderedImage[]> {
  if (requests.length === 0) return [];
  const fontDirs = opts.fontDirs ?? [];
  const fontFiles = resolveRenderFontFiles({ fontFiles: opts.fontFiles, fontDirs });
  const backgrounds = await renderBackgrounds(model, requests, opts);
  const hasBackgrounds = Object.keys(backgrounds).length > 0;
  const linked3d = opts.linked3d ?? [];
  const out: ScriptRenderedImage[] = [];
  for (const req of requests) {
    if (req.kind === "sheet") {
      const sheet = model.elements[req.targetId];
      if (!sheet || sheet.kind !== "sheet" || sheet.deleted) continue;
      const scene = buildSheetSceneFor(model, sheet.id, {
        projectName: model.modelId || "Building Model",
        projectNumber: "",
        firmName: "",
        ...(hasBackgrounds && req.linkedModels !== false ? { backgrounds } : {}),
        includeMarkups: req.includeMarkups ?? true,
        includeResolvedMarkups: req.includeResolvedMarkups ?? false,
        ...(linked3d.length > 0 && req.linkedModels !== false ? { linked3d } : {}),
      });
      const rendered = await rasterizeScene(scene, req, highlightBoxesForSheet(model, sheet.id, req.highlightIds), fontFiles, fontDirs);
      out.push({
        label: req.label,
        kind: "sheet",
        targetId: sheet.id,
        targetName: `${sheet.number} — ${sheet.title}`,
        revision: scene.revision,
        widthPx: rendered.widthPx,
        heightPx: rendered.heightPx,
        dpi: rendered.dpi,
        regionMm: rendered.region,
        png: rendered.png,
      });
    } else {
      const view = model.elements[req.targetId];
      if (!view || view.kind !== "view" || view.deleted) continue;
      const { scene, frame } = buildViewScene(model, view.id, req.linkedModels === false ? [] : backgrounds[view.id] ?? [], req.linkedModels !== false && linked3d.length > 0 ? { linked3d } : {});
      const region = viewRenderRegion(model, view, frame, scene, req);
      const rendered = await rasterizeScene(scene, req, highlightBoxesForView(model, view, frame, req.highlightIds), fontFiles, fontDirs, region);
      out.push({
        label: req.label,
        kind: "view",
        targetId: view.id,
        targetName: view.name,
        revision: scene.revision,
        widthPx: rendered.widthPx,
        heightPx: rendered.heightPx,
        dpi: rendered.dpi,
        regionMm: rendered.region,
        png: rendered.png,
      });
    }
  }
  return out;
}
