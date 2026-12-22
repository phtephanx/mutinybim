import { scaleLabel, type Viewport } from "../documents";
import { unitSystemOf } from "../display-units";
import { documentIndex } from "../commands/views";
import { elementsOfKind, kindsWrittenSince } from "../store";
import { viewLevelNames } from "../levels";
import { siteOf } from "../site";
import { sheetFieldValues } from "../project-parameters";
import { DEFAULT_PARTITION, DEFAULT_SETTINGS, asElementId, asRevision, type ModelState, type Sheet, type Vec2, type ViewElement } from "../types";
import { drawNorthArrow } from "./north";
import { TITLE_BLOCK_MIN_CAP_MM, fitTitleBlockText, type TitleBlockFitRecord, type TitleBlockFitSpec } from "./title-block-fit";
import type { Primitive, SceneFont, SheetScene } from "./sheet";
import type { SheetImage } from "../annotation/figures";
import {
  titleBlockDrawingArea,
  titleBlockOrientationOf,
  titleBlockStripFrame,
  type TitleBlockDefinition,
  type TitleBlockFont,
  type TitleBlockGraphicSlot,
  type TitleBlockGraphicText,
  type TitleBlockLogo,
  type TitleBlockSlot,
} from "./title-block-definition";

/**
 * Draws a library title block (`title-block-definition.ts`): the border with
 * its binding margin and the strip of slots along the right edge (default) or
 * bottom edge. One drawer for every firm's row; the values come from the
 * sheet's fields, then the project's (the host passes them), then the model
 * (key plan, scale).
 */

export interface TitleBlockInputs {
  readonly projectName: string;
  readonly projectNumber?: string;
  readonly projectAddress?: string;
  /** Two-letter state of the project (picks the firm's registration number). */
  readonly projectState?: string;
  /** Owner and consultants by role key (`owner`, `architect`), "Name, City". */
  readonly consultants?: Readonly<Record<string, string>>;
  /** Once issued through sign-off: "Digitally signed by … on …". */
  readonly sealStatement?: string;
  /** The host's firm, printed by a title block that names none of its own. */
  readonly firmName?: string;
}

/** Every value the strip prints, by slot. Empty strings print nothing (an optional value left blank). */
export interface TitleBlockValues {
  readonly firmLines: readonly string[];
  readonly registration: string;
  readonly consultants: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly projectName: string;
  readonly projectAddress: string;
  readonly projectNumber: string;
  readonly contractNumber: string;
  readonly keyPlan: boolean;
  readonly engineerName: string;
  readonly engineerLicense: string;
  readonly sealStatement: string;
  readonly issuePurpose: string;
  readonly revisions: ReadonlyArray<{ readonly number: string; readonly description: string; readonly date: string }>;
  readonly drawnBy: string;
  readonly checkedBy: string;
  readonly date: string;
  readonly scale: string;
  readonly sheetTitle: string;
  readonly sheetNumber: string;
  readonly footer: string;
}

const upper = (v: string | undefined) => (v ?? "").trim().toUpperCase();
const plain = (v: string | undefined) => (v ?? "").trim();

/** The sheet's own field, else the model's project parameter (`project-parameters.ts`), else the host's value. */
function fieldOr(fields: Readonly<Record<string, string>>, key: string, fallback: string | undefined): string {
  return plain(fields[key]) || plain(fallback);
}

/** The printed scale: the placed views' one scale, AS NOTED for several, NONE when nothing is to scale. */
export function sheetScaleText(model: ModelState, sheet: Sheet): string {
  const labels = new Set<string>();
  const units = unitSystemOf(model);
  for (const { viewport, view } of placedViews(model, sheet)) {
    if (view.viewType === "schedule" || view.viewType === "three_d") continue;
    if (view.viewType === "detail" && viewport.scale === 1) continue;
    labels.add(scaleLabel(viewport.scale, units));
  }
  if (labels.size === 0) return "NONE";
  if (labels.size > 1) return "AS NOTED";
  return [...labels][0] ?? "NONE";
}

function placedViews(model: ModelState, sheet: Sheet): Array<{ viewport: Viewport; view: ViewElement }> {
  const out: Array<{ viewport: Viewport; view: ViewElement }> = [];
  for (const vp of documentIndex(model).viewportsBySheet.get(sheet.id) ?? []) {
    const view = model.elements[vp.viewId];
    if (view?.kind === "view" && !view.deleted) out.push({ viewport: vp, view });
  }
  out.sort((a, b) => sheet.viewIds.indexOf(a.view.id) - sheet.viewIds.indexOf(b.view.id));
  return out;
}

export function titleBlockRowValues(model: ModelState, sheet: Sheet, def: TitleBlockDefinition, inputs: TitleBlockInputs): TitleBlockValues {
  const firm = def.slots.find((s): s is Extract<TitleBlockSlot, { kind: "firm" }> => s.kind === "firm");
  const consultants = def.slots.find((s): s is Extract<TitleBlockSlot, { kind: "consultants" }> => s.kind === "consultants");
  const footer = def.slots.find((s): s is Extract<TitleBlockSlot, { kind: "footer" }> => s.kind === "footer");
  const fields = sheetFieldValues(model, sheet);
  const state = upper(fieldOr(fields, "project_state", inputs.projectState));
  const reg = state ? firm?.registrations?.[state] : undefined;
  const f = (key: string, fallback?: string) => fieldOr(fields, key, fallback);
  const revisions = sheet.props?.revisions ?? [];
  // A title block with no firm lines of its own (MutinyBIM's) prints the project's firm.
  const firmName = f("firm_name", inputs.firmName);
  return {
    firmLines: firm?.lines && firm.lines.length > 0 ? firm.lines : firmName ? [firmName] : [],
    registration: reg ? `${state} REG. NO. ${upper(reg)}` : "",
    consultants: (consultants?.roles ?? []).map((r) => ({ label: upper(r.label), value: f(r.key, inputs.consultants?.[r.key]) })),
    projectName: upper(f("project_name", inputs.projectName)),
    projectAddress: upper(f("address", inputs.projectAddress)),
    projectNumber: upper(f("project_number", inputs.projectNumber)),
    contractNumber: upper(f("contract_number")),
    keyPlan: mainPlan(model, sheet) !== null,
    engineerName: upper(f("engineer_name")),
    engineerLicense: [upper(f("engineer_license")), upper(f("engineer_state"))].filter(Boolean).join(" · "),
    sealStatement: plain(inputs.sealStatement),
    // What the sheet is issued for: its purpose, else the project's status; a sheet never issued and with neither says so.
    issuePurpose: upper(f("issue_purpose") || f("status")) || (revisions.length === 0 ? "NOT ISSUED" : ""),
    revisions: [...revisions].reverse().map((r) => ({ number: r.number, description: upper(r.description), date: r.date })),
    drawnBy: upper(f("drawn_by")),
    checkedBy: upper(f("checked_by")),
    date: upper(f("date")),
    scale: sheetScaleText(model, sheet),
    sheetTitle: upper(sheet.title),
    sheetNumber: sheet.number,
    footer: footer?.text ?? "",
  };
}

/**
 * Resolves every standard and custom sheet/project field key into one flat
 * lookup map for `"graphic"` slot bindings and `{field}` interpolation.
 * Sheet fields win over project parameters, which win over host inputs.
 */
export function titleBlockFieldMap(
  model: ModelState,
  sheet: Sheet,
  def: TitleBlockDefinition,
  inputs: TitleBlockInputs,
  values?: TitleBlockValues,
): Readonly<Record<string, string>> {
  const fields = sheetFieldValues(model, sheet);
  const v = values ?? titleBlockRowValues(model, sheet, def, inputs);
  const out: Record<string, string> = {};
  for (const [k, raw] of Object.entries(fields)) {
    out[k] = plain(raw);
  }
  if (inputs.consultants) {
    for (const [k, raw] of Object.entries(inputs.consultants)) {
      if (!out[k]) out[k] = plain(raw);
    }
  }
  const latestRev = v.revisions[0];
  const state = upper(fieldOr(fields, "project_state", inputs.projectState));
  const resolved: Record<string, string> = {
    sheet_number: v.sheetNumber,
    sheet_title: v.sheetTitle,
    project_name: v.projectName,
    project_number: v.projectNumber,
    project_address: v.projectAddress,
    address: v.projectAddress,
    project_state: state,
    contract_number: v.contractNumber,
    firm_name: v.firmLines[0] ?? plain(fieldOr(fields, "firm_name", inputs.firmName)),
    registration: v.registration,
    engineer_name: v.engineerName,
    engineer_license: v.engineerLicense,
    seal_statement: v.sealStatement,
    issue_purpose: v.issuePurpose,
    drawn_by: v.drawnBy,
    checked_by: v.checkedBy,
    date: v.date,
    scale: v.scale,
    footer: v.footer,
    latest_revision: latestRev?.number ?? "",
    latest_revision_date: latestRev?.date ?? "",
    latest_revision_description: latestRev?.description ?? "",
  };
  for (const [k, val] of Object.entries(resolved)) {
    if (val || !(k in out)) out[k] = val;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Key plan: the level's outline, with the area the sheet's main plan shows hatched.
// ---------------------------------------------------------------------------

interface LevelOutline {
  readonly segments: ReadonlyArray<readonly [Vec2, Vec2]>;
  readonly min: Vec2;
  readonly max: Vec2;
}

/** Per model revision (the elements record), per level: the walls' and floors' linework. */
const outlineCache = new WeakMap<object, Map<string, LevelOutline | null>>();
/** The kinds whose edits can change a level's outline; any other edit reuses the previous revision's outlines. */
const OUTLINE_KINDS: readonly string[] = ["wall", "slab", "level"];
/** The revision last read, so the next one (an edit on it) can carry its outlines over. Held weakly: a closed model is not kept alive. */
let lastOutlines: { readonly elements: WeakRef<ModelState["elements"]>; readonly byLevel: Map<string, LevelOutline | null> } | null = null;

function outlinesFor(elements: ModelState["elements"]): Map<string, LevelOutline | null> {
  const hit = outlineCache.get(elements);
  if (hit) return hit;
  // An edit that wrote no wall, floor or level leaves every outline as it was (O(writes) to tell).
  const previous = lastOutlines?.elements.deref();
  const written = previous ? kindsWrittenSince(elements, previous) : null;
  const byLevel = written && lastOutlines && !OUTLINE_KINDS.some((k) => written.has(k)) ? lastOutlines.byLevel : new Map<string, LevelOutline | null>();
  outlineCache.set(elements, byLevel);
  lastOutlines = { elements: new WeakRef(elements), byLevel };
  return byLevel;
}

function levelOutline(model: ModelState, levels: ReadonlySet<string>): LevelOutline | null {
  const key = [...levels].sort().join("\u0000");
  const byLevel = outlinesFor(model.elements);
  if (byLevel.has(key)) return byLevel.get(key) ?? null;
  const segments: Array<readonly [Vec2, Vec2]> = [];
  const on = (el: { readonly partition?: { readonly level: string } }) => levels.has((el.partition ?? DEFAULT_PARTITION).level);
  for (const wall of elementsOfKind(model.elements, "wall")) if (on(wall)) segments.push([wall.start, wall.end]);
  for (const slab of elementsOfKind(model.elements, "slab")) {
    if (!on(slab)) continue;
    slab.outline.forEach((p, i) => {
      const q = slab.outline[(i + 1) % slab.outline.length];
      if (q) segments.push([p, q]);
    });
  }
  let found: LevelOutline | null = null;
  if (segments.length > 0) {
    const min = { x: Infinity, y: Infinity };
    const max = { x: -Infinity, y: -Infinity };
    for (const [a, b] of segments)
      for (const p of [a, b]) {
        min.x = Math.min(min.x, p.x);
        min.y = Math.min(min.y, p.y);
        max.x = Math.max(max.x, p.x);
        max.y = Math.max(max.y, p.y);
      }
    found = { segments, min, max };
  }
  byLevel.set(key, found);
  return found;
}

/** The sheet's main plan: its first placed floor or ceiling plan with a level. */
function mainPlan(model: ModelState, sheet: Sheet): { readonly view: ViewElement; readonly levels: ReadonlySet<string> } | null {
  for (const { view } of placedViews(model, sheet)) {
    if (view.viewType !== "floor_plan" && view.viewType !== "ceiling_plan") continue;
    const levels = viewLevelNames(model, view.props?.level, view.props?.levelElevationMm);
    if (levels) return { view, levels };
  }
  return null;
}

/** Clip a segment to a rectangle (Liang–Barsky); null when it misses. */
function clip(a: Vec2, b: Vec2, min: Vec2, max: Vec2): [Vec2, Vec2] | null {
  let t0 = 0;
  let t1 = 1;
  const d = { x: b.x - a.x, y: b.y - a.y };
  const edges: Array<[number, number]> = [
    [-d.x, a.x - min.x],
    [d.x, max.x - a.x],
    [-d.y, a.y - min.y],
    [d.y, max.y - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return null;
  }
  return [
    { x: a.x + d.x * t0, y: a.y + d.y * t0 },
    { x: a.x + d.x * t1, y: a.y + d.y * t1 },
  ];
}

/**
 * The key plan in a box on paper (mm, y down): the main plan's level drawn to
 * fit, and the main plan's crop (the area this sheet shows) hatched. Draws
 * nothing on a sheet with no plan (the box stays empty).
 */
export function keyPlanPrimitives(model: ModelState, sheet: Sheet, box: { readonly at: Vec2; readonly size: Vec2 }, ink?: string): Primitive[] {
  const plan = mainPlan(model, sheet);
  if (!plan) return [];
  const outline = levelOutline(model, plan.levels);
  const crop = { min: plan.view.cropMin, max: plan.view.cropMax };
  const min = { x: Math.min(outline?.min.x ?? crop.min.x, crop.min.x), y: Math.min(outline?.min.y ?? crop.min.y, crop.min.y) };
  const max = { x: Math.max(outline?.max.x ?? crop.max.x, crop.max.x), y: Math.max(outline?.max.y ?? crop.max.y, crop.max.y) };
  const pad = 3;
  const span = { x: Math.max(1, max.x - min.x), y: Math.max(1, max.y - min.y) };
  const s = Math.min((box.size.x - pad * 2) / span.x, (box.size.y - pad * 2) / span.y);
  const ox = box.at.x + (box.size.x - span.x * s) / 2;
  const oy = box.at.y + (box.size.y - span.y * s) / 2;
  // Plan north up: model +y is paper up.
  const toPaper = (p: Vec2): Vec2 => ({ x: ox + (p.x - min.x) * s, y: oy + (max.y - p.y) * s });
  const style = ink ? { color: ink } : {};
  const out: Primitive[] = [];
  const a = toPaper({ x: Math.max(crop.min.x, min.x), y: Math.min(crop.max.y, max.y) });
  const b = toPaper({ x: Math.min(crop.max.x, max.x), y: Math.max(crop.min.y, min.y) });
  // Hatch at 45°, 1.2 mm apart, clipped to the shown area.
  const hatch = 1.2;
  const w = b.x - a.x;
  const h = b.y - a.y;
  for (let k = hatch; k < w + h; k += hatch) {
    const seg = clip({ x: a.x + k, y: a.y }, { x: a.x + k - (w + h), y: a.y + (w + h) }, a, b);
    if (seg) out.push({ kind: "line", a: seg[0], b: seg[1], pen: "thin", widthMm: 0.13, ...style });
  }
  for (const [p, q] of outline?.segments ?? []) out.push({ kind: "line", a: toPaper(p), b: toPaper(q), pen: "medium", ...style });
  out.push({ kind: "rect", at: a, size: { x: w, y: h }, pen: "medium", ...style });
  return out;
}

// ---------------------------------------------------------------------------
// The strip
// ---------------------------------------------------------------------------

type FontKey = "display" | "displayBold" | "body";

function fontId(font: TitleBlockFont): string {
  return `${font.family.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${font.weight}`;
}

/** The fonts a definition's text uses, as the scene lists them. */
export function titleBlockSceneFonts(def: TitleBlockDefinition): SceneFont[] {
  const out = new Map<string, SceneFont>();
  for (const font of [def.fonts.display, def.fonts.displayBold, def.fonts.body]) out.set(fontId(font), { id: fontId(font), family: font.family, weight: font.weight, file: font.file, capHeight: font.capHeight });
  return [...out.values()];
}

/** Rough advance of capitals per mm of cap height (title-block faces are wider than the sheet font). Used to wrap and fit; the writers place the real glyphs. */
const CAPS_WIDTH_PER_CAP = 0.92;

function wrap(text: string, size: number, room: number, maxLines: number): string[] {
  const perLine = Math.max(1, Math.floor(room / (size * CAPS_WIDTH_PER_CAP)));
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= perLine || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const last = kept[maxLines - 1] ?? "";
  kept[maxLines - 1] = last.length >= perLine ? `${last.slice(0, Math.max(1, perLine - 1))}…` : `${last}…`;
  return kept;
}

/** How a definition's font measures: its cap height share of the em and whether it is a bold face. */
function faceSpec(font: TitleBlockFont): Pick<TitleBlockFitSpec, "bold" | "capRatio"> {
  return { bold: font.weight >= 600, capRatio: font.capHeight > 0 ? font.capHeight : 0.716 };
}

/** Perceptual luminance (0 = black, 1 = white) for monochrome-safe fill shading of `#rrggbb` fills. */
function hexToMonochromeGrey(hexColor: string): number {
  const r = Number.parseInt(hexColor.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hexColor.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hexColor.slice(5, 7), 16) / 255;
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return 0.9;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return Math.round(Math.min(1, Math.max(0, luma)) * 1000) / 1000;
}

const FIELD_TOKEN = /\{([a-z][a-z0-9_]*)\}/g;

function interpolateFields(raw: string, fieldMap: Readonly<Record<string, string>>): string {
  return raw.replace(FIELD_TOKEN, (_match, key: string) => fieldMap[key] ?? "");
}

function resolveGraphicText(spec: TitleBlockGraphicText, fieldMap: Readonly<Record<string, string>>, font: TitleBlockFont): { readonly text: string; readonly size: number; readonly whole: string; readonly fit?: ReturnType<typeof fitTitleBlockText> } {
  let value = "";
  if (spec.template !== undefined) {
    value = interpolateFields(spec.template, fieldMap);
  } else if (spec.field !== undefined) {
    const resolved = fieldMap[spec.field] ?? "";
    value = resolved || (spec.text !== undefined ? interpolateFields(spec.text, fieldMap) : "");
  } else if (spec.text !== undefined) {
    value = interpolateFields(spec.text, fieldMap);
  }
  value = value.trim();
  if (spec.uppercase) value = value.toUpperCase();
  if (!value || spec.maxWidthMm === undefined) return { text: value, size: spec.capMm, whole: value };
  // A text with a width limit fits it on one line (`title-block-fit.ts`): shrink to the legible minimum, else cut short and report.
  const fit = fitTitleBlockText(value, { widthMm: spec.maxWidthMm, capMm: spec.capMm, ...faceSpec(font) });
  return { text: fit.lines[0] ?? "", size: fit.size, whole: value, fit };
}

function drawGraphicSlot(
  prims: Primitive[],
  slot: TitleBlockGraphicSlot,
  origin: Vec2,
  def: TitleBlockDefinition,
  fonts: Record<FontKey, TitleBlockFont>,
  fieldMap: Readonly<Record<string, string>>,
  fits: TitleBlockFitRecord[],
): void {
  const ink = def.colors.ink;
  const ox = origin.x;
  const oy = origin.y;

  // Painter's order: fills first, then stroked rects/polygons/lines, then text on top.
  for (const rect of slot.rects ?? []) {
    if (!rect.fill || rect.width <= 0 || rect.height <= 0) continue;
    const x0 = ox + rect.x;
    const y0 = oy + rect.y;
    const x1 = x0 + rect.width;
    const y1 = y0 + rect.height;
    prims.push({
      kind: "fill",
      points: [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ],
      grey: hexToMonochromeGrey(rect.fill),
      color: rect.fill,
    });
  }

  for (const poly of slot.polygons ?? []) {
    if (!poly.fill || poly.points.length < 3) continue;
    prims.push({
      kind: "fill",
      points: poly.points.map((pt) => ({ x: ox + pt.x, y: oy + pt.y })),
      grey: hexToMonochromeGrey(poly.fill),
      color: poly.fill,
    });
  }

  for (const rect of slot.rects ?? []) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const shouldStroke = rect.stroke !== undefined || rect.weightMm !== undefined || rect.fill === undefined;
    if (!shouldStroke) continue;
    prims.push({
      kind: "rect",
      at: { x: ox + rect.x, y: oy + rect.y },
      size: { x: rect.width, y: rect.height },
      pen: "thin",
      widthMm: rect.weightMm ?? def.lines.ruleMm,
      color: rect.stroke ?? ink,
    });
  }

  for (const poly of slot.polygons ?? []) {
    if (poly.points.length < 3) continue;
    const shouldStroke = poly.stroke !== undefined || poly.weightMm !== undefined || poly.fill === undefined;
    if (!shouldStroke) continue;
    const strokeColor = poly.stroke ?? ink;
    const widthMm = poly.weightMm ?? def.lines.ruleMm;
    for (let i = 0; i < poly.points.length; i++) {
      const a = poly.points[i]!;
      const b = poly.points[(i + 1) % poly.points.length]!;
      prims.push({
        kind: "line",
        a: { x: ox + a.x, y: oy + a.y },
        b: { x: ox + b.x, y: oy + b.y },
        pen: "thin",
        widthMm,
        color: strokeColor,
      });
    }
  }

  for (const line of slot.lines ?? []) {
    prims.push({
      kind: "line",
      a: { x: ox + line.x1, y: oy + line.y1 },
      b: { x: ox + line.x2, y: oy + line.y2 },
      pen: "thin",
      widthMm: line.weightMm ?? def.lines.ruleMm,
      color: line.color ?? ink,
      ...(line.dashed ? { dash: [2, 1.5] } : {}),
    });
  }

  for (const t of slot.texts ?? []) {
    const fontKey: FontKey = t.font ?? "body";
    const resolved = resolveGraphicText(t, fieldMap, fonts[fontKey]);
    const fit = resolved.fit;
    if (fit && (fit.shrunk || !fit.fits)) {
      fits.push({ field: t.field ?? t.template ?? t.text ?? "text", text: resolved.whole, lines: fit.lines, size: fit.size, nominalSize: t.capMm, minSize: Math.min(t.capMm, TITLE_BLOCK_MIN_CAP_MM), fits: fit.fits, at: { x: ox + t.x, y: oy + t.y }, widthMm: t.maxWidthMm ?? 0 });
    }
    if (!resolved.text) continue;
    const bold = t.bold !== undefined ? t.bold : fontKey !== "body";
    prims.push({
      kind: "text",
      at: { x: ox + t.x, y: oy + t.y },
      text: resolved.text,
      size: resolved.size,
      anchor: t.anchor ?? "start",
      font: fontId(fonts[fontKey]),
      color: t.color ?? ink,
      ...(bold ? { bold: true } : {}),
    });
  }
}

export interface DrawnTitleBlockSlotFrame {
  readonly kind: TitleBlockSlot["kind"];
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export interface DrawnTitleBlock {
  readonly primitives: Primitive[];
  readonly fonts: SceneFont[];
  /** Where the issued sheet's Verify code goes (the QR slot), mm. Absent: the definition has no QR slot. */
  readonly codeSlot?: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
  /** Each slot's frame on paper (top to bottom on right-edge strips, left to right on bottom-edge strips). */
  readonly slots: ReadonlyArray<DrawnTitleBlockSlotFrame>;
  /** Values wrapped or shrunk to fit their slot, or that do not fit even at the minimum (`title-block-fit.ts`). */
  readonly fits: readonly TitleBlockFitRecord[];
  /** Graphic slots' pictures on paper, each cut to its slot (they print under the linework). */
  readonly images: readonly SheetImage[];
}

export function drawTitleBlock(model: ModelState, sheet: Sheet, def: TitleBlockDefinition, inputs: TitleBlockInputs): DrawnTitleBlock {
  const v = titleBlockRowValues(model, sheet, def, inputs);
  const fieldMap = titleBlockFieldMap(model, sheet, def, inputs, v);
  const prims: Primitive[] = [];
  const ink = def.colors.ink;
  const labelInk = def.colors.label;
  const fonts: Record<FontKey, TitleBlockFont> = def.fonts;
  const orientation = titleBlockOrientationOf(def);
  const strip = titleBlockStripFrame(def);
  const pad = 4;
  const text = (at: Vec2, value: string, size: number, font: FontKey, color: string, anchor: "start" | "middle" | "end" = "start") => {
    if (value) prims.push({ kind: "text", at, text: value, size, anchor, font: fontId(fonts[font]), color, ...(font !== "body" ? { bold: true } : {}) });
  };
  const rule = (a: Vec2, b: Vec2, widthMm: number, color = ink) => prims.push({ kind: "line", a, b, pen: "thin", widthMm, color });
  const fits: TitleBlockFitRecord[] = [];
  const images: SheetImage[] = [];
  /**
   * One value fitted to its room (`title-block-fit.ts`) and drawn from `at` (the first baseline when it prints
   * on one line at its own size; `firstBaseline(size)` once it wraps or shrinks). Returns where the next line would go.
   */
  const fitted = (
    field: string,
    value: string,
    at: Vec2,
    size: number,
    font: FontKey,
    color: string,
    spec: Omit<TitleBlockFitSpec, "capMm" | "bold" | "capRatio">,
    firstBaseline: (size: number) => number = () => at.y,
    anchor: "start" | "end" = "start",
  ): number => {
    if (!value) return at.y;
    const fit = fitTitleBlockText(value, { ...spec, capMm: size, ...faceSpec(fonts[font]) });
    const y0 = fit.size === size ? at.y : firstBaseline(fit.size);
    fit.lines.forEach((line, k) => text({ x: at.x, y: y0 + k * fit.pitchMm }, line, fit.size, font, color, anchor));
    if (fit.wrapped || fit.shrunk || !fit.fits) fits.push({ field, text: value, lines: fit.lines, size: fit.size, nominalSize: size, minSize: Math.min(size, spec.minCapMm ?? TITLE_BLOCK_MIN_CAP_MM), fits: fit.fits, at: { x: at.x, y: y0 }, widthMm: spec.widthMm });
    return y0 + fit.lines.length * fit.pitchMm;
  };

  // Outer border (with binding margin on the left) and the strip boundary rule.
  const borderLeft = def.marginsMm.left;
  const borderTop = def.marginsMm.top;
  const borderRight = def.paperMm.x - def.marginsMm.right;
  const borderBottom = def.paperMm.y - def.marginsMm.bottom;
  const edges = def.borderStyles;
  const edge = (a: Vec2, b: Vec2, style = "solid") => {
    if (style === "hidden") return;
    prims.push({ kind: "line", a, b, pen: "heavy", widthMm: def.lines.borderMm, color: ink, ...(style === "dashed" ? { dash: [2, 1.5] } : {}) });
  };
  const tl = { x: borderLeft, y: borderTop };
  const tr = { x: borderRight, y: borderTop };
  const bl = { x: borderLeft, y: borderBottom };
  const br = { x: borderRight, y: borderBottom };
  if ([edges?.top, edges?.right, edges?.bottom, edges?.left].every((style) => !style || style === "solid")) {
    // Preserve the closed path and joined corners of existing frames.
    prims.push({
      kind: "rect", at: tl, size: { x: borderRight - borderLeft, y: borderBottom - borderTop },
      pen: "heavy", widthMm: def.lines.borderMm, color: ink,
    });
  } else {
    edge(tl, tr, edges?.top);
    edge(tr, br, edges?.right);
    edge(bl, br, edges?.bottom);
    edge(tl, bl, edges?.left);
  }
  const start = { x: strip.left, y: strip.top };
  const stop = orientation === "bottom" ? { x: strip.right, y: strip.top } : { x: strip.left, y: strip.bottom };
  if (!edges?.strip || edges.strip === "solid") rule(start, stop, def.lines.borderMm);
  else edge(start, stop, edges.strip);

  // Compute slot frames along the primary strip axis.
  const frames: DrawnTitleBlockSlotFrame[] = [];
  let codeSlot: DrawnTitleBlock["codeSlot"];

  const isBottom = orientation === "bottom";
  const rightFixed = isBottom ? 0 : def.slots.reduce((sum, s) => sum + (s.heightMm ?? 0), 0);
  const rightFlexCount = isBottom ? 0 : def.slots.filter((s) => s.kind === "revisions" || (s.kind === "graphic" && s.heightMm === undefined)).length;
  const rightFlexEach = rightFlexCount > 0 ? Math.max(0, strip.bottom - strip.top - rightFixed) / rightFlexCount : 0;

  const bottomFixed = isBottom ? def.slots.reduce((sum, s) => sum + (s.widthMm ?? 0), 0) : 0;
  const bottomFlexCount = isBottom ? def.slots.filter((s) => s.widthMm === undefined).length : 0;
  const bottomFlexEach = bottomFlexCount > 0 ? Math.max(0, strip.right - strip.left - bottomFixed) / bottomFlexCount : 0;

  let cursor = isBottom ? strip.left : strip.top;

  def.slots.forEach((slot, i) => {
    const left = isBottom ? cursor : strip.left;
    const width = isBottom ? (slot.widthMm !== undefined ? slot.widthMm : bottomFlexEach) : strip.right - strip.left;
    const right = isBottom ? left + width : strip.right;

    const top = isBottom ? strip.top : cursor;
    const isRightFlex = !isBottom && (slot.kind === "revisions" || (slot.kind === "graphic" && slot.heightMm === undefined));
    const height = isBottom ? strip.bottom - strip.top : (slot.heightMm ?? 0) + (isRightFlex ? rightFlexEach : 0);
    const bottom = isBottom ? strip.bottom : top + height;

    frames.push({ kind: slot.kind, left, right, top, bottom });

    const x0 = left + pad;
    const x1 = right - pad;
    const w = Math.max(1, x1 - x0);
    const labelAt = (ly: number, value: string, lx = x0) => text({ x: lx, y: ly }, value, 1.8, "body", labelInk);
    const heading = (hy: number, value: string) => {
      if (def.colors.tint) {
        prims.push({
          kind: "fill",
          points: [
            { x: left, y: hy - 3.6 },
            { x: right, y: hy - 3.6 },
            { x: right, y: hy + 1.6 },
            { x: left, y: hy + 1.6 },
          ],
          grey: 0.95,
          color: def.colors.tint,
        });
      }
      text({ x: x0, y: hy }, value, 2.5, "display", ink);
    };

    switch (slot.kind) {
      case "firm": {
        let cy = top + pad;
        if (slot.logo) {
          drawLogo(prims, slot.logo, { x: x0, y: cy }, fonts);
          cy += slot.logo.heightMm + 4;
        }
        v.firmLines.forEach((line, k) => {
          cy += k === 0 ? 2.5 : 3.6;
          if (k === 0) fitted("firm_name", line.toUpperCase(), { x: x0, y: cy }, 2.5, "display", ink, { widthMm: w });
          else fitted("firm_address", line, { x: x0, y: cy }, 2.0, "body", ink, { widthMm: w });
        });
        if (v.registration) fitted("registration", v.registration, { x: x0, y: cy + 4 }, 2.0, "body", ink, { widthMm: w });
        // Accent rule under the firm block (ink-only accent; the strip reads without it).
        if (def.lines.accentRuleMm) rule({ x: x0, y: bottom - 2 }, { x: x1, y: bottom - 2 }, def.lines.accentRuleMm, def.colors.accent);
        break;
      }
      case "consultants": {
        heading(top + 6, "OWNER & CONSULTANTS");
        let cy = top + 11;
        for (const row of v.consultants) {
          if (cy + 5 > bottom) break;
          labelAt(cy, row.label);
          fitted(row.label.toLowerCase(), row.value, { x: x0 + w * 0.34, y: cy }, 2.2, "body", ink, { widthMm: w * 0.66 });
          cy += 5.2;
        }
        break;
      }
      case "project": {
        heading(top + 6, "PROJECT");
        // The name's cap top stays 8 mm under the slot's top; two lines at 1.4× pitch, shrinking before it is cut short.
        let cy = fitted("project_name", v.projectName, { x: x0, y: top + 13 }, 5, "displayBold", ink, { widthMm: w, heightMm: 12, maxLines: 2, pitch: 1.4 }, (s) => top + 8 + s);
        const addressAt = cy;
        fitted("address", v.projectAddress, { x: x0, y: addressAt }, 2.5, "body", ink, { widthMm: w, heightMm: 2.5 + 3.8, maxLines: 2, pitch: 3.8 / 2.5 }, (s) => addressAt - 2.5 + s);
        labelAt(bottom - 4, "PROJECT NO.");
        fitted("project_number", v.projectNumber, { x: x0 + w * 0.34, y: bottom - 4 }, 2.5, "body", ink, { widthMm: w * 0.66 });
        break;
      }
      case "key_plan": {
        heading(top + 6, "KEY PLAN");
        const box = { at: { x: x0 + (w - slot.boxMm.x) / 2, y: top + 10 }, size: slot.boxMm };
        prims.push({ kind: "rect", at: box.at, size: box.size, pen: "thin", widthMm: def.lines.ruleMm, color: ink });
        prims.push(...keyPlanPrimitives(model, sheet, box, ink));
        if (slot.northArrow && v.keyPlan) {
          const north: Primitive[] = [];
          drawNorthArrow(north, { x: box.at.x + box.size.x - 5, y: box.at.y + 8 }, siteOf(model).trueNorthDeg, 3);
          for (const p of north) prims.push(p.kind === "text" ? { ...p, font: fontId(fonts.display), color: ink, size: 2 } : { ...p, color: ink });
        }
        break;
      }
      case "seal": {
        const side = slot.squareMm;
        const at = { x: x0 + (w - side) / 2, y: top + pad };
        // Clear: nothing prints inside the engineer's seal square.
        prims.push({ kind: "rect", at, size: { x: side, y: side }, pen: "thin", widthMm: def.lines.ruleMm, color: ink });
        let cy = at.y + side + 5;
        labelAt(cy, "ENGINEER");
        fitted("engineer_name", v.engineerName, { x: x0 + w * 0.34, y: cy }, 2.2, "body", ink, { widthMm: w * 0.66 });
        cy += 4.6;
        labelAt(cy, "LICENSE / STATE");
        fitted("engineer_license", v.engineerLicense, { x: x0 + w * 0.34, y: cy }, 2.2, "body", ink, { widthMm: w * 0.66 });
        cy += 6;
        if (v.sealStatement) {
          for (const line of wrap(v.sealStatement.toUpperCase(), 1.8, w, 2)) {
            text({ x: x0, y: cy }, line, 1.8, "body", ink);
            cy += 3;
          }
        } else {
          labelAt(cy, "SIGNATURE");
          rule({ x: x0 + w * 0.34, y: cy + 0.4 }, { x: x1, y: cy + 0.4 }, def.lines.ruleMm);
          cy += 5;
          labelAt(cy, "DATE");
          rule({ x: x0 + w * 0.34, y: cy + 0.4 }, { x: x1, y: cy + 0.4 }, def.lines.ruleMm);
        }
        break;
      }
      case "revisions": {
        heading(top + 6, "ISSUES & REVISIONS");
        fitted("issue_purpose", v.issuePurpose, { x: x0, y: top + 13 }, 3, "displayBold", ink, { widthMm: w });
        const row = 5;
        const header = top + 17;
        const noW = 9;
        const dateW = 19;
        const cells = (cy: number, no: string, desc: string, date: string, isHeader: boolean) => {
          rule({ x: x0, y: cy }, { x: x1, y: cy }, def.lines.ruleMm);
          const base = cy + row - 1.5;
          const write = isHeader ? (at: Vec2, s: string) => text(at, s, 1.8, "body", labelInk) : (at: Vec2, s: string) => text(at, s, 2.0, "body", ink);
          write({ x: x0 + 1, y: base }, no);
          const room = Math.max(1, Math.floor((w - noW - dateW - 2) / (2.0 * CAPS_WIDTH_PER_CAP)));
          write({ x: x0 + noW + 1, y: base }, desc.length > room ? `${desc.slice(0, Math.max(1, room - 1))}…` : desc);
          write({ x: x1 - dateW + 1, y: base }, date);
        };
        cells(header, "NO.", "DESCRIPTION", "DATE", true);
        const fits = Math.max(0, Math.floor((bottom - header - row - 2) / row));
        const shown = v.revisions.slice(0, fits);
        shown.forEach((r, k) => cells(header + row * (k + 1), r.number, r.description, r.date, false));
        const tableBottom = header + row * (shown.length + 1);
        rule({ x: x0, y: tableBottom }, { x: x1, y: tableBottom }, def.lines.ruleMm);
        rule({ x: x0 + noW, y: header }, { x: x0 + noW, y: tableBottom }, def.lines.ruleMm);
        rule({ x: x1 - dateW, y: header }, { x: x1 - dateW, y: tableBottom }, def.lines.ruleMm);
        break;
      }
      case "sheet_data": {
        const rowH = height / 2;
        const col = w / 3;
        // Each cell's value fits between its left edge and the next column's rule (2 mm before the column, 1 mm clear).
        const cell = (cx: number, cy: number, name: string, value: string, field: string, room = col - 3) => {
          labelAt(cy + 4, name, cx);
          fitted(field, value, { x: cx, y: cy + 9 }, 2.5, "body", ink, { widthMm: room });
        };
        cell(x0, top, "DRAWN BY", v.drawnBy, "drawn_by");
        cell(x0 + col, top, "CHECKED BY", v.checkedBy, "checked_by");
        cell(x0 + col * 2, top, "DATE", v.date, "date", col);
        rule({ x: left, y: top + rowH }, { x: right, y: top + rowH }, def.lines.ruleMm);
        cell(x0, top + rowH, "SCALE", v.scale, "scale");
        if (v.contractNumber) cell(x0 + col, top + rowH, "CONTRACT NO.", v.contractNumber, "contract_number");
        cell(x0 + col * 2, top + rowH, "PROJECT NO.", v.projectNumber, "project_number", col);
        rule({ x: x0 + col - 2, y: top }, { x: x0 + col - 2, y: top + rowH }, def.lines.ruleMm);
        rule({ x: x0 + col * 2 - 2, y: top }, { x: x0 + col * 2 - 2, y: bottom }, def.lines.ruleMm);
        break;
      }
      case "qr": {
        labelAt(top + 5, "VERIFY");
        const side = Math.max(4, Math.min(height - pad * 2, right - left - pad * 2));
        codeSlot = { left: x1 - side, right: x1, top: top + pad, bottom: top + pad + side };
        break;
      }
      case "sheet_id": {
        labelAt(top + 5, "SHEET TITLE");
        // The title's cap top stays 7.5 mm under the slot's top; it wraps down to 1.5 mm above the SHEET label's caps.
        const sheetLabelY = bottom - slot.numberCapMm - 5;
        const capTop = top + 7.5;
        fitted("sheet_title", v.sheetTitle, { x: x0, y: capTop + slot.titleCapMm }, slot.titleCapMm, "display", ink, { widthMm: w, heightMm: Math.max(slot.titleCapMm, sheetLabelY - 1.8 - 1.5 - capTop) }, (s) => capTop + s);
        labelAt(sheetLabelY, "SHEET");
        fitted("sheet_number", v.sheetNumber, { x: x1, y: bottom - 3.5 }, slot.numberCapMm, "displayBold", ink, { widthMm: w }, undefined, "end");
        break;
      }
      case "footer": {
        let cy = top + 3;
        for (const line of wrap(v.footer.toUpperCase(), 1.8, w, 4)) {
          text({ x: x0, y: cy }, line, 1.8, "body", labelInk);
          cy += 2.8;
        }
        break;
      }
      case "graphic": {
        drawGraphicSlot(prims, slot, { x: left, y: top }, def, fonts, fieldMap, fits);
        graphicSlotImages(images, slot, i, { left, right, top, bottom });
        break;
      }
    }

    cursor = isBottom ? right : bottom;
    // Dividers between slots (the firm block's rule is its own).
    if (i < def.slots.length - 1) {
      if (isBottom) {
        rule({ x: right, y: strip.top }, { x: right, y: strip.bottom }, def.lines.dividerMm);
      } else {
        rule({ x: strip.left, y: bottom }, { x: strip.right, y: bottom }, def.lines.dividerMm);
      }
    }
  });
  return { primitives: prims, fonts: titleBlockSceneFonts(def), ...(codeSlot ? { codeSlot } : {}), slots: frames, fits, images };
}

/** A graphic slot's pictures on paper: placed from the slot's top-left, cut to the slot so one drawn too big never covers the next slot. */
function graphicSlotImages(out: SheetImage[], slot: TitleBlockGraphicSlot, slotIndex: number, frame: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }): void {
  (slot.images ?? []).forEach((image, k) => {
    const at = { x: frame.left + image.x, y: frame.top + image.y };
    const inside = at.x + image.width <= frame.right + 1e-6 && at.y + image.height <= frame.bottom + 1e-6;
    out.push({
      itemId: `title-block:slot-${slotIndex}:image-${k}`,
      fileId: `title-block:slot-${slotIndex}:image-${k}`,
      name: image.name ?? "Title block picture",
      // The schema checked the bytes against the declared type when it was saved.
      mime: /^data:image\/png[;,]/i.test(image.uri) ? "image/png" : "image/jpeg",
      uri: image.uri,
      at,
      size: { x: image.width, y: image.height },
      ...(inside
        ? {}
        : {
            clip: [
              { x: frame.left, y: frame.top },
              { x: frame.right, y: frame.top },
              { x: frame.right, y: frame.bottom },
              { x: frame.left, y: frame.bottom },
            ],
          }),
    });
  });
}

function drawLogo(prims: Primitive[], logo: TitleBlockLogo, at: Vec2, fonts: Record<FontKey, TitleBlockFont>): void {
  const p = (q: { readonly x: number; readonly y: number }): Vec2 => ({ x: at.x + q.x * logo.widthMm, y: at.y + q.y * logo.heightMm });
  for (const shape of logo.shapes) prims.push({ kind: "fill", points: shape.points.map(p), grey: hexToMonochromeGrey(shape.color), color: shape.color });
  for (const word of logo.words) prims.push({ kind: "text", at: p(word), text: word.text, size: word.cap * logo.heightMm, anchor: word.anchor, font: fontId(fonts[word.font]), color: word.color, bold: true });
}

export interface TitleBlockPreviewSample extends Partial<TitleBlockInputs> {
  readonly sheetNumber?: string;
  readonly sheetTitle?: string;
  readonly fields?: Readonly<Record<string, string>>;
  readonly revisions?: ReadonlyArray<{ readonly number: string; readonly description: string; readonly date: string }>;
  /** When true, adds a screened dashed outline illustrating `titleBlockDrawingArea(def)`. */
  readonly showDrawingArea?: boolean;
}

/**
 * Builds a complete `SheetScene` preview of a `TitleBlockDefinition` using the
 * exact `drawTitleBlock` + `titleBlockDrawingArea` kernel pipeline so library
 * previews and title-block editors never duplicate drawing logic.
 */
export function buildTitleBlockPreviewScene(def: TitleBlockDefinition, sample: TitleBlockPreviewSample = {}): SheetScene {
  const sheetId = asElementId("preview-sheet");
  const fields: Record<string, string> = {
    drawn_by: "AB",
    checked_by: "CD",
    date: "2026-12-14",
    issue_purpose: "FOR REVIEW",
    ...(sample.fields ?? {}),
  };
  const revisions = sample.revisions ?? [{ number: "1", description: "ISSUE FOR REVIEW", date: "2026-12-14" }];
  const sheet: Sheet = {
    id: sheetId,
    version: 1,
    authoredRev: {},
    kind: "sheet",
    number: sample.sheetNumber ?? "G-101",
    title: sample.sheetTitle ?? "GENERAL PLAN",
    viewIds: [],
    props: {
      titleBlockRow: { id: "preview:title_block", revision: 1, name: def.paperName, definition: def },
      fields,
      revisions: [...revisions],
    },
  };
  const model: ModelState = {
    modelId: "title-block-preview",
    revision: asRevision(0),
    elements: { [sheetId]: sheet },
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
  const inputs: TitleBlockInputs = {
    projectName: sample.projectName ?? "SAMPLE PROJECT",
    projectNumber: sample.projectNumber ?? "2026-001",
    projectAddress: sample.projectAddress ?? "100 MAIN STREET",
    firmName: sample.firmName ?? "DESIGN STUDIO",
    ...(sample.projectState ? { projectState: sample.projectState } : {}),
    ...(sample.consultants ? { consultants: sample.consultants } : {}),
    ...(sample.sealStatement ? { sealStatement: sample.sealStatement } : {}),
  };
  const drawn = drawTitleBlock(model, sheet, def, inputs);
  const primitives: Primitive[] = [];
  if (sample.showDrawingArea) {
    const area = titleBlockDrawingArea(def);
    const x0 = area.min.x;
    const y0 = area.min.y;
    const x1 = area.max.x;
    const y1 = area.max.y;
    const dash = [6, 4];
    primitives.push(
      { kind: "line", a: { x: x0, y: y0 }, b: { x: x1, y: y0 }, pen: "thin", widthMm: 0.35, tone: "screened", dash },
      { kind: "line", a: { x: x1, y: y0 }, b: { x: x1, y: y1 }, pen: "thin", widthMm: 0.35, tone: "screened", dash },
      { kind: "line", a: { x: x1, y: y1 }, b: { x: x0, y: y1 }, pen: "thin", widthMm: 0.35, tone: "screened", dash },
      { kind: "line", a: { x: x0, y: y1 }, b: { x: x0, y: y0 }, pen: "thin", widthMm: 0.35, tone: "screened", dash },
      {
        kind: "text",
        at: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
        text: "DRAWING AREA",
        size: Math.max(6, Math.min(18, Math.min(x1 - x0, y1 - y0) * 0.04)),
        anchor: "middle",
        tone: "screened",
        vAlign: "middle",
      },
    );
  }
  primitives.push(...drawn.primitives);
  return {
    paper: def.paperMm,
    revision: 0,
    primitives,
    tags: [],
    dimensions: [],
    details: [],
    schedule: [],
    fonts: drawn.fonts,
    ...(drawn.images.length > 0 ? { images: [...drawn.images] } : {}),
    ...(drawn.codeSlot ? { codeSlot: drawn.codeSlot } : {}),
  };
}
