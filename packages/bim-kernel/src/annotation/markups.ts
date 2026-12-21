import { z } from "zod";
import { textWidth } from "./text-layout";
import { registerSchemaStep, schemaSteps, type SchemaStep } from "../schema-version/registry";
import type { DrawingItem } from "../documents";
import type { Primitive, SheetScene } from "../drawing/sheet";
import { printedTextOverlap } from "../drawing/printed-text";
import type { Vec2 } from "../types";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * Sheet review markups: freehand felt-tip marker and translucent highlighter
 * ink drawn directly on sheets for human-to-agent and peer backcheck review.
 *
 * Trade-neutral and non-printing by default: issued permit PDFs omit markups
 * unless a caller explicitly requests `includeMarkups: true` (check sets,
 * screen overlays, and agent sheet image renders). When drawn, markup ink
 * preserves its vivid colour even over a black-only monochrome sheet.
 */

/** Peers that store and render sheet review markups (`shape: "markup"` + `markup` spec). */
export const SHEET_MARKUPS_FEATURE = "documents:sheet_markups";

/**
 * Gated record step with no per-record upgrade (`qto/feature.ts` /
 * `view-category-overrides` precedent): registers `documents:sheet_markups`
 * in `gatedRecordFeatures()` so every peer of this release advertises it
 * without disturbing `drawing_item`'s drafting schema version chain.
 */
export const SHEET_MARKUPS_STEP: SchemaStep = {
  kind: "sheet",
  from: 1,
  to: 2,
  name: "sheet_markups",
  feature: SHEET_MARKUPS_FEATURE,
};
if (!schemaSteps("sheet").some((s) => s.name === SHEET_MARKUPS_STEP.name)) {
  registerSchemaStep(SHEET_MARKUPS_STEP);
}

export const MARKUP_TOOLS = ["marker", "highlighter"] as const;
export type MarkupTool = (typeof MARKUP_TOOLS)[number];

export const MARKUP_STATUSES = ["open", "addressed", "resolved"] as const;
export type MarkupStatus = (typeof MARKUP_STATUSES)[number];

export const MARKUP_SMART_SHAPES = ["line", "rect", "circle"] as const;
export type MarkupSmartShape = (typeof MARKUP_SMART_SHAPES)[number];

export const MARKUP_KINDS = ["stroke", "callout", "arrow", "cloud", "highlight", "comment"] as const;
export type MarkupKind = (typeof MARKUP_KINDS)[number];

export const MARKUP_REVISION_STATUSES = ["proposed", "accepted", "dismissed"] as const;
export type MarkupRevisionStatus = (typeof MARKUP_REVISION_STATUSES)[number];

/**
 * Open-source executable revision attached to a sheet review markup:
 * holds a concise preview summary plus an optional `@permitzip/bim-script`
 * source or command payload so any reviewer can preview what changes,
 * 1-click apply onto the model, or Undo.
 */
export const markupRevisionSpecSchema = z
  .object({
    /** Human-readable preview summary of what applying this revision changes in the model. */
    summary: z.string().trim().min(1).max(600),
    /** Optional `@permitzip/bim-script` source code that generates this revision. */
    scriptSource: z.string().trim().min(1).max(32_000).optional(),
    /** Optional short title shown in review cards and undo history. */
    label: z.string().trim().min(1).max(160).optional(),
    /** Optional pre-built kernel edit commands ready for 1-click apply/undo. */
    commands: z.array(z.record(z.string(), z.unknown())).max(200).optional(),
    /** Optional script parameter values when `scriptSource` is parameterized. */
    params: z.record(z.string(), z.unknown()).optional(),
    /** Optional affected element ids highlighted when previewing the revision. */
    targetElementIds: z.array(z.string().min(1).max(ELEMENT_ID_MAX_LENGTH)).max(200).optional(),
    /** Optional display label of the author or agent who proposed the revision. */
    proposedBy: z.string().trim().min(1).max(120).optional(),
    /** Optional ISO 8601 timestamp when the executable revision was attached. */
    proposedAt: z.string().trim().min(1).max(64).optional(),
    /** Optional model revision number when this executable revision was applied. */
    appliedAtRevision: z.number().int().min(0).optional(),
  })
  .strict();

export type MarkupRevisionSpec = z.infer<typeof markupRevisionSpecSchema>;

/** Classic AEC redline + marker colour palette (paper-agnostic hex inks). */
export const MARKUP_COLOR_PRESETS = [
  { id: "red", label: "Red", hex: "#dc2626" },
  { id: "purple", label: "Purple", hex: "#9333ea" },
  { id: "blue", label: "Blue", hex: "#2563eb" },
  { id: "orange", label: "Orange", hex: "#ea580c" },
  { id: "green", label: "Green", hex: "#16a34a" },
] as const;

/** Classic yellow-line highlight colour used when an agent or reviewer marks a redline addressed. */
export const DEFAULT_ADDRESSED_HIGHLIGHT_COLOR = "#facc15";

export const DEFAULT_MARKER_COLOR = "#dc2626";
export const DEFAULT_MARKER_WIDTH_MM = 2.4;
export const DEFAULT_MARKER_OPACITY = 0.92;
export const DEFAULT_HIGHLIGHTER_WIDTH_MM = 9.0;
export const DEFAULT_HIGHLIGHTER_OPACITY = 0.36;

export const MARKUP_WIDTH_PRESETS: Readonly<Record<MarkupTool, ReadonlyArray<{ readonly id: "fine" | "medium" | "bold"; readonly label: string; readonly widthMm: number }>>> = {
  marker: [
    { id: "fine", label: "Fine", widthMm: 1.4 },
    { id: "medium", label: "Medium", widthMm: 2.4 },
    { id: "bold", label: "Bold", widthMm: 4.2 },
  ],
  highlighter: [
    { id: "fine", label: "Narrow", widthMm: 6.0 },
    { id: "medium", label: "Standard", widthMm: 9.0 },
    { id: "bold", label: "Wide", widthMm: 14.0 },
  ],
};

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Ink colour must be a 6-digit hex colour such as #dc2626");

export const sheetMarkupSpecSchema = z
  .object({
    tool: z.enum(MARKUP_TOOLS).default("marker"),
    color: hexColorSchema.default(DEFAULT_MARKER_COLOR),
    /** Stroke width on paper in mm (e.g. 2.4 mm felt-tip pen, 9 mm highlighter). */
    widthMm: z.number().finite().min(0.3).max(30).default(DEFAULT_MARKER_WIDTH_MM),
    /** Ink opacity (0.1–1). Absent: 0.92 for felt-tip marker, 0.36 for highlighter. */
    opacity: z.number().finite().min(0.1).max(1).optional(),
    status: z.enum(MARKUP_STATUSES).default("open"),
    /** Optional recognized geometric shape when smart-shape cleanup snapped the stroke. */
    smartShape: z.enum(MARKUP_SMART_SHAPES).optional(),
    /** Optional short author display label (e.g. person name or "agent"). */
    author: z.string().trim().min(1).max(120).optional(),
    /** Optional ISO 8601 timestamp when the stroke was created. */
    createdAt: z.string().trim().min(1).max(64).optional(),
    /** Optional short note added when an agent or reviewer marks this redline addressed ("yellow-lined"). */
    addressedNote: z.string().trim().min(1).max(500).optional(),
    /** Optional custom highlight colour used behind an addressed stroke (default classic yellow #facc15). */
    addressedColor: hexColorSchema.optional(),
    /** Optional short caption or open metadata note for future workflows. */
    note: z.string().trim().min(1).max(500).optional(),
    /** Optional semantic markup shape kind for agent/review helpers (absent: freehand stylus stroke). */
    markupKind: z.enum(MARKUP_KINDS).optional(),
    /** Optional open-source executable revision spec attached to this markup for 1-click review apply/undo. */
    revision: markupRevisionSpecSchema.optional(),
    /** Review lifecycle state of the attached executable revision ("proposed" | "accepted" | "dismissed"). */
    revisionStatus: z.enum(MARKUP_REVISION_STATUSES).optional(),
  })
  .strict();

export type SheetMarkupSpec = z.infer<typeof sheetMarkupSpecSchema>;

/** Resolved opacity for a sheet markup stroke. */
export function markupOpacity(spec: Pick<SheetMarkupSpec, "tool" | "opacity">): number {
  if (spec.opacity !== undefined) return Math.min(1, Math.max(0.1, spec.opacity));
  return spec.tool === "highlighter" ? DEFAULT_HIGHLIGHTER_OPACITY : DEFAULT_MARKER_OPACITY;
}

export interface MarkupBounds {
  readonly min: Vec2;
  readonly max: Vec2;
}

interface RawPointBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

const rawBoundsCache = new WeakMap<readonly Vec2[], RawPointBounds | null>();

function rawPointBounds(points: readonly Vec2[]): RawPointBounds | null {
  const cached = rawBoundsCache.get(points);
  if (cached !== undefined) return cached;
  if (points.length === 0) {
    rawBoundsCache.set(points, null);
    return null;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const computed: RawPointBounds = { minX, minY, maxX, maxY };
  rawBoundsCache.set(points, computed);
  return computed;
}

/** Paper-mm bounding box of a sheet markup item (expanded by stroke half-width). Cached per points array. */
export function markupBounds(item: Pick<DrawingItem, "points" | "markup">): MarkupBounds | null {
  const raw = rawPointBounds(item.points);
  if (!raw) return null;
  const pad = Math.max(1, (item.markup?.widthMm ?? DEFAULT_MARKER_WIDTH_MM) * (item.markup?.status === "addressed" ? 1.4 : 0.6));
  return {
    min: { x: raw.minX - pad, y: raw.minY - pad },
    max: { x: raw.maxX + pad, y: raw.maxY + pad },
  };
}

/**
 * Build a smooth SVG path string for a felt-tip marker or highlighter stroke
 * using quadratic midpoint curves, or null when fewer than 2 points exist.
 */
export function smoothStrokeSvgPath(points: readonly Vec2[], closed = false): string | null {
  if (points.length < 2) return null;
  const p0 = points[0];
  const p1 = points[1];
  if (!p0 || !p1) return null;
  if (points.length === 2) {
    return `M${p0.x.toFixed(2)} ${p0.y.toFixed(2)} L${p1.x.toFixed(2)} ${p1.y.toFixed(2)}${closed ? " Z" : ""}`;
  }
  const segs: string[] = [`M${p0.x.toFixed(2)} ${p0.y.toFixed(2)}`];
  for (let i = 1; i < points.length - 1; i++) {
    const cur = points[i];
    const next = points[i + 1];
    if (!cur || !next) continue;
    const midX = (cur.x + next.x) / 2;
    const midY = (cur.y + next.y) / 2;
    segs.push(`Q${cur.x.toFixed(2)} ${cur.y.toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`);
  }
  const last = points[points.length - 1];
  if (last) segs.push(`L${last.x.toFixed(2)} ${last.y.toFixed(2)}`);
  if (closed) segs.push("Z");
  return segs.join(" ");
}

/** A review note prints black on a white mask, like every other word on the sheet, whatever the ink colour of its mark. */
export const MARKUP_LABEL_COLOR = "#000000";
/** Hairline frame (paper mm) around a note's white mask, so it reads as a note box rather than a gap in the linework. */
export const MARKUP_LABEL_FRAME_MM = 0.18;
/** Courier em size (mm) whose capitals stand about 2.5 mm tall on paper (Courier capitals are 0.562 em). */
const MARKUP_LABEL_FONT_MM = 4.4;
const MARKUP_LABEL_STEP_MM = 5.4;
const MARKUP_LABEL_PAD_MM = 1.5;
const MARKUP_LABEL_MAX_COLUMNS = 40;
/** Clear space kept between a label and the ink it explains. */
const MARKUP_LABEL_GAP_MM = 2;
/** Strokes with the same note this close together are one hand-drawn mark (an X, a word, a circle with its leader) and print one label. */
const MARKUP_LABEL_GROUP_GAP_MM = 15;
/** How far (mm) a label may step away from its mark, in `MARKUP_LABEL_RING_STEP_MM` steps, looking for a clear spot. */
const MARKUP_LABEL_RING_STEP_MM = 6;
const MARKUP_LABEL_RINGS = 6;

/** Shared paper layout. Courier advances 0.6 em in both PDF and SVG. */
export interface MarkupLabel {
  /** No clear position found. Print Proof reports these to the reviewer. */
  readonly coversText?: true;
  /** Display-only connections to the shared mask, identified by their source strokes for live erasure. */
  readonly leaders?: readonly { readonly markupId: string; readonly from: Vec2; readonly to: Vec2 }[];
  /** The shelf extension for an individual callout. */
  readonly leader?: readonly [Vec2, Vec2];
  readonly at: Vec2;
  readonly width: number;
  readonly height: number;
  readonly fontSize: number;
  readonly lines: readonly string[];
  readonly step: number;
  readonly pad: number;
  /** The strokes this one label speaks for; the first is the stroke whose primitive carries it. */
  readonly markupIds?: readonly string[];
}

interface LabelBox {
  readonly width: number;
  readonly height: number;
  readonly lines: readonly string[];
}

function markupNoteText(item: Pick<DrawingItem, "markup">): string | undefined {
  const text = item.markup?.note?.trim().replace(/\s+/g, " ");
  return text ? text : undefined;
}

/**
 * Wrap a note to the label column, breaking a word only when it is longer than a whole line.
 * Widths take the larger of Courier's fixed advance and the sheet font's measured width: the
 * PNG renderer maps monospace to Liberation Sans, where a wide letter runs past Courier's advance.
 */
function markupLabelBox(text: string, paper: Vec2): LabelBox {
  const advance = MARKUP_LABEL_FONT_MM * 0.6;
  const measure = (s: string) => Math.max(s.length * advance, textWidth("regular", s, MARKUP_LABEL_FONT_MM));
  const available = Math.min(MARKUP_LABEL_MAX_COLUMNS * advance, paper.x - 2 * MARKUP_LABEL_PAD_MM - 4);
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && measure(line + " " + word) > available) {
      lines.push(line);
      line = "";
    }
    if (line) line += " ";
    for (const ch of word) {
      if (line && measure(line + ch) > available) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  if (line) lines.push(line);
  let widest = advance;
  for (const l of lines) widest = Math.max(widest, measure(l));
  return { lines, width: widest + 2 * MARKUP_LABEL_PAD_MM, height: lines.length * MARKUP_LABEL_STEP_MM + 2 * MARKUP_LABEL_PAD_MM };
}

function finishLabel(box: LabelBox, at: Vec2, markupIds?: readonly string[]): MarkupLabel {
  return {
    at,
    width: box.width,
    height: box.height,
    lines: box.lines,
    fontSize: MARKUP_LABEL_FONT_MM,
    step: MARKUP_LABEL_STEP_MM,
    pad: MARKUP_LABEL_PAD_MM,
    ...(markupIds ? { markupIds } : {}),
  };
}

const fitOnPaper = (v: number, limit: number) => Math.max(2, Math.min(v, limit - 2));

/** Where a script callout's text sits: on the free end of its shelf, away from the arrow. */
function calloutShelfSpot(item: Pick<DrawingItem, "points" | "markup">, box: LabelBox): Vec2 | undefined {
  const first = item.points[0];
  if (item.markup?.markupKind !== "callout" || !first) return undefined;
  const left = first.x < (item.points[1]?.x ?? first.x);
  return { x: left ? first.x - box.width - MARKUP_LABEL_GAP_MM : first.x + MARKUP_LABEL_GAP_MM, y: first.y - box.height - MARKUP_LABEL_GAP_MM };
}

/**
 * The label for one markup taken alone: its note wrapped beside the stroke and kept on
 * the paper. A whole sheet goes through `layoutMarkupLabels`, which also keeps labels
 * clear of other marks and of each other.
 */
export function markupLabel(item: Pick<DrawingItem, "points" | "markup">, paper: Vec2): MarkupLabel | undefined {
  const text = markupNoteText(item);
  if (!text) return undefined;
  const bounds = markupBounds(item);
  if (!bounds) return undefined;
  const box = markupLabelBox(text, paper);
  const { width, height } = box;
  const first = item.points[0]!;
  const shelfSpot = calloutShelfSpot(item, box);
  let x = shelfSpot ? shelfSpot.x : bounds.max.x + MARKUP_LABEL_GAP_MM;
  let y = shelfSpot ? shelfSpot.y : bounds.min.y;
  // If the shelf runs out of paper, keep its label above or below the whole leader.
  if (shelfSpot && (x < 2 || x + width > paper.x - 2)) {
    const above = bounds.min.y - height - MARKUP_LABEL_GAP_MM;
    y = above >= 2 ? above : bounds.max.y + MARKUP_LABEL_GAP_MM;
  }
  // Clamping a right-hand label can hide its own mark. Try the other edges first.
  if (!shelfSpot && x + width > paper.x - 2) {
    const beside = bounds.min.x - width - MARKUP_LABEL_GAP_MM;
    if (beside >= 2) {
      x = beside;
    } else {
      x = (bounds.min.x + bounds.max.x - width) / 2;
      const above = bounds.min.y - height - MARKUP_LABEL_GAP_MM;
      y = above >= 2 ? above : bounds.max.y + MARKUP_LABEL_GAP_MM;
    }
  }
  const edgeY = shelfSpot ? first.y : bounds.max.y;
  return finishLabel(box, { x: fitOnPaper(x, paper.x - width), y: fitOnPaper(y < 2 ? edgeY + MARKUP_LABEL_GAP_MM : y, paper.y - height) });
}

interface Rect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

const rectsTouch = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

function rectGap(a: Rect, b: Rect): number {
  return Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
}

/** Drawing, grouping and picking must agree about the last edge of the stroke. */
function isClosedMarkup(item: Pick<DrawingItem, "markup">): boolean {
  const spec = item.markup;
  return spec?.smartShape === "circle" || spec?.smartShape === "rect" || spec?.markupKind === "cloud";
}

// Overlapping bounds alone can join distant diagonal strokes. For disjoint
// segments the minimum distance is attained at an endpoint of one of them.
function strokesInReach(a: DrawingItem, b: DrawingItem): boolean {
  const radius = (s: DrawingItem) => (s.markup?.widthMm ?? DEFAULT_MARKER_WIDTH_MM) / 2;
  const reachSq = (MARKUP_LABEL_GROUP_GAP_MM + radius(a) + radius(b)) ** 2;
  const count = (s: DrawingItem) => isClosedMarkup(s) ? s.points.length : Math.max(1, s.points.length - 1);
  const side = (p: Vec2, q: Vec2, v: Vec2) => (q.x - p.x) * (v.y - p.y) - (q.y - p.y) * (v.x - p.x);
  for (let i = 0; i < count(a); i++) {
    const p = a.points[i]!;
    const q = a.points[(i + 1) % a.points.length]!;
    for (let j = 0; j < count(b); j++) {
      const r = b.points[j]!;
      const s = b.points[(j + 1) % b.points.length]!;
      if (side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0) return true;
      if (pointToSegmentDistSq(p, r, s) <= reachSq || pointToSegmentDistSq(q, r, s) <= reachSq ||
          pointToSegmentDistSq(r, p, q) <= reachSq || pointToSegmentDistSq(s, p, q) <= reachSq) return true;
    }
  }
  return false;
}

/**
 * One label per review mark on a sheet, in paper mm, for every writer of that sheet
 * (editor overlay, SVG/PNG, PDF) so they all put the same words in the same place.
 *
 * - Strokes that carry the same note and status and sit within 15 mm of one another are
 *   one hand-drawn mark and share a single label.
 * - A script callout's label sits on its shelf end. Any other label takes the nearest
 *   spot beside its mark (right, below, left, above, then stepping outward) that stays
 *   on the paper and clear of every other mark's ink and every label already placed.
 * - Resolved marks are left out unless `includeResolved` is set, as their strokes are.
 */
export function layoutMarkupLabels(
  items: readonly DrawingItem[],
  paper: Vec2,
  opts: { readonly includeResolved?: boolean; readonly base?: SheetScene } = {},
): MarkupLabel[] {
  interface Noted {
    readonly item: DrawingItem;
    readonly key: string;
    readonly rect: Rect;
  }
  // Most sheets carry no notes: leave before measuring a single stroke.
  if (!items.some((item) => item.markup?.note)) return [];
  const inks: Rect[] = [];
  const noted: Noted[] = [];
  for (const item of items) {
    if (item.deleted || item.shape !== "markup" || !item.markup || item.points.length === 0) continue;
    if (item.markup.status === "resolved" && !opts.includeResolved) continue;
    const b = markupBounds(item);
    if (!b) continue;
    const rect: Rect = { x0: b.min.x, y0: b.min.y, x1: b.max.x, y1: b.max.y };
    inks.push(rect);
    const text = markupNoteText(item);
    if (text) noted.push({ item, key: `${item.markup.status}\n${text}`, rect });
  }
  if (noted.length === 0) return [];

  // Group strokes of one mark: same note and status, within reach of one another (transitively).
  const byKey = new Map<string, Noted[]>();
  for (const n of noted) {
    const list = byKey.get(n.key);
    if (list) list.push(n);
    else byKey.set(n.key, [n]);
  }
  const groups: Noted[][] = [];
  for (const list of byKey.values()) {
    const parent = list.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]!]!;
        i = parent[i]!;
      }
      return i;
    };
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (find(i) !== find(j) && rectGap(list[i]!.rect, list[j]!.rect) <= MARKUP_LABEL_GROUP_GAP_MM &&
            strokesInReach(list[i]!.item, list[j]!.item)) parent[find(j)] = find(i);
      }
    }
    const byRoot = new Map<number, Noted[]>();
    for (let i = 0; i < list.length; i++) {
      const root = find(i);
      const g = byRoot.get(root);
      if (g) g.push(list[i]!);
      else byRoot.set(root, [list[i]!]);
    }
    groups.push(...byRoot.values());
  }
  // Keep the order the marks were drawn in, so an earlier mark's label never moves when a later one is added.
  const order = new Map(noted.map((n, i) => [n.item.id as string, i]));
  groups.sort((a, b) => order.get(a[0]!.item.id)! - order.get(b[0]!.item.id)!);

  const covers = opts.base ? printedTextOverlap(opts.base) : undefined;
  const placed: Rect[] = [];
  const labels: MarkupLabel[] = [];
  const margin = 2 + MARKUP_LABEL_FRAME_MM / 2;
  const onPaper = (r: Rect) => r.x0 >= margin && r.y0 >= margin && r.x1 <= paper.x - margin && r.y1 <= paper.y - margin;
  const clearOf = (r: Rect, others: readonly Rect[]) => {
    for (const o of others) if (rectsTouch(r, o)) return false;
    return true;
  };
  for (const group of groups) {
    const first = group[0]!;
    const text = first.key.slice(first.key.indexOf("\n") + 1);
    const box = markupLabelBox(text, paper);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const n of group) {
      if (n.rect.x0 < x0) x0 = n.rect.x0;
      if (n.rect.y0 < y0) y0 = n.rect.y0;
      if (n.rect.x1 > x1) x1 = n.rect.x1;
      if (n.rect.y1 > y1) y1 = n.rect.y1;
    }
    const { width: w, height: h } = box;
    const at = (x: number, y: number): Rect => {
      const left = Math.round(x * 100) / 100;
      const top = Math.round(y * 100) / 100;
      return { x0: left, y0: top, x1: left + w, y1: top + h };
    };
    const spots: Rect[] = [];
    const shelf = group.length === 1 && first.item.markup?.markupKind === "callout" ? first.item.points[0] : undefined;
    if (shelf) {
      const single = markupLabel(first.item, paper)!;
      // The other side of the shelf keeps nearby callouts paired with their own notes.
      spots.push(at(single.at.x, single.at.y), at(single.at.x, shelf.y + MARKUP_LABEL_GAP_MM));
    }
    // Keep the mask frame inside the printable margin when sliding along a sheet edge.
    const align = (v: number, limit: number) => fitOnPaper(v - MARKUP_LABEL_FRAME_MM / 2, limit - MARKUP_LABEL_FRAME_MM) + MARKUP_LABEL_FRAME_MM / 2;
    const ys = [y0, (y0 + y1 - h) / 2, y1 - h].map(y => align(y, paper.y - h));
    const xs = [x0, (x0 + x1 - w) / 2, x1 - w].map(x => align(x, paper.x - w));
    for (let ring = 0; ring < MARKUP_LABEL_RINGS; ring++) {
      const e = MARKUP_LABEL_GAP_MM + ring * MARKUP_LABEL_RING_STEP_MM;
      for (const y of ys) spots.push(at(x1 + e, y));
      for (const x of xs) spots.push(at(x, y1 + e));
      for (const y of ys) spots.push(at(x0 - e - w, y));
      for (const x of xs) spots.push(at(x, y0 - e - h));
    }
    // Keep at least a frame width between masks. Score the rounded positions that actually print.
    const fit = (r: Rect) => at(align(r.x0, paper.x - w), align(r.y0, paper.y - h));
    const bestFit = () => {
      // No clear slot in the local rings. Include both page edges, then minimise
      // the area hidden by this mask, keeping the earliest candidate on ties.
      const near = spots[0]!;
      const options = [near, at(near.x0, 0), at(near.x0, paper.y), at(0, near.y0), at(paper.x, near.y0), ...spots.slice(1)];
      let best = fit(near);
      let least = Infinity;
      for (const candidate of options) {
        const r = fit(candidate);
        let hidden = 0;
        for (const p of placed) {
          if (!rectsTouch(r, p)) continue;
          hidden += (Math.min(r.x1, p.x1) - Math.max(r.x0, p.x0)) * (Math.min(r.y1, p.y1) - Math.max(r.y0, p.y0));
          if (hidden >= least) break;
        }
        if (hidden < least) { best = r; least = hidden; }
        if (!hidden) break;
      }
      return best;
    };
    const clear = (r: Rect) => onPaper(r) && clearOf(r, placed) && clearOf(r, inks) && !covers?.(r);
    // A callout inside a wide table can outgrow every local ring. Search
    // along the four axes, keeping its original shelf and drawn arrow.
    const beyondTable = () => {
      if (!covers) return undefined;
      const near = spots[0]!;
      const step = Math.max(MARKUP_LABEL_RING_STEP_MM, Math.max(paper.x, paper.y) / 160);
      for (let d = step; d <= Math.max(paper.x, paper.y); d += step) {
        const candidate = [at(near.x0 + d, near.y0), at(near.x0 - d, near.y0),
          at(near.x0, near.y0 + d), at(near.x0, near.y0 - d)].find(clear);
        if (candidate) return candidate;
      }
      return undefined;
    };
    const local = spots.find(clear);
    const distant = local ? undefined : beyondTable();
    const spot =
      local ?? distant ??
      spots.find((r) => onPaper(r) && clearOf(r, placed) && !covers?.(r)) ??
      spots.find((r) => onPaper(r) && clearOf(r, placed) && clearOf(r, inks)) ??
      spots.find((r) => onPaper(r) && clearOf(r, placed)) ??
      bestFit();
    const gap = 2 * MARKUP_LABEL_FRAME_MM;
    placed.push({ x0: spot.x0 - gap, x1: spot.x1 + gap, y0: spot.y0 - gap, y1: spot.y1 + gap });
    const result = finishLabel(box, { x: spot.x0, y: spot.y0 }, group.map((n) => n.item.id as string));
    const label = covers?.(spot) ? { ...result, coversText: true as const } : result;
    const sources = group.filter(({ item }) => item.markup?.markupKind === "callout");
    if (!sources.length && distant) sources.push(first);
    const leaders = sources.map(({ item }) => {
      const from = item.points[0]!;
      const to = { x: Math.max(spot.x0, Math.min(from.x, spot.x1)), y: Math.max(spot.y0, Math.min(from.y, spot.y1)) };
      return { markupId: item.id, from, to };
    });
    if (shelf) labels.push({ ...label, leaders, leader: [shelf, leaders[0]!.to] });
    else labels.push(leaders.length ? { ...label, leaders } : label);
  }
  return labels;
}

/**
 * Emit `SheetScene` primitives for one sheet markup item.
 * Resolved markups are omitted unless `includeResolved` is true.
 * Addressed markups receive a classic translucent yellow-line under-glow so
 * the human can backcheck completed redlines at a glance.
 */
export function markupToPrimitives(
  item: DrawingItem,
  opts: {
    readonly includeResolved?: boolean;
    /** Paper size: label this markup on its own, beside its stroke. */
    readonly paper?: Vec2;
    /** A label already laid out for the whole sheet (`layoutMarkupLabels`); wins over `paper`. */
    readonly label?: MarkupLabel;
  } = {},
): Primitive[] {
  if (item.deleted || item.shape !== "markup" || !item.markup || item.points.length === 0) return [];
  const spec = item.markup;
  if (spec.status === "resolved" && !opts.includeResolved) return [];
  const closed = isClosedMarkup(item);
  const sharp = spec.smartShape === "rect" || spec.smartShape === "line";
  const label = opts.label ?? (opts.paper ? markupLabel(item, opts.paper) : undefined);
  const out: Primitive[] = [];
  if (spec.status === "addressed") {
    out.push({
      kind: "stroke",
      points: item.points,
      widthMm: Math.min(36, Math.max(spec.widthMm * 2.8, 6.5)),
      color: spec.addressedColor ?? DEFAULT_ADDRESSED_HIGHLIGHT_COLOR,
      opacity: 0.48,
      closed,
      ...(sharp ? { sharp: true } : {}),
      preserveColor: true,
      markupId: item.id,
    });
  }
  out.push({
    kind: "stroke",
    points: item.points,
    widthMm: spec.widthMm,
    color: spec.color,
    opacity: spec.status === "resolved" ? markupOpacity(spec) * 0.3 : markupOpacity(spec),
    closed,
    ...(sharp ? { sharp: true } : {}),
    preserveColor: true,
    markupId: item.id,
    ...(label ? { markupLabel: label } : {}),
  });
  return out;
}

// ── Stroke simplification & optional smart-shape cleanup ─────────────────────

function pointToSegmentDistSq(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) {
    const ex = p.x - a.x;
    const ey = p.y - a.y;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const px = a.x + t * dx;
  const py = a.y + t * dy;
  const ex = p.x - px;
  const ey = p.y - py;
  return ex * ex + ey * ey;
}

/** Module-scoped reusable typed-array scratch buffers (synchronous, non-reentrant) to avoid per-stroke ArrayBuffer GC pauses. */
let rdpKeepScratch = new Uint8Array(0);
let vwScratchCap = 0;
let vwPrev = new Int32Array(0);
let vwNext = new Int32Array(0);
let vwRemoved = new Uint8Array(0);
let vwArea = new Float64Array(0);
let vwHeap = new Int32Array(0);
let vwPos = new Int32Array(0);

function ensureRdpKeep(n: number): Uint8Array {
  if (rdpKeepScratch.length < n) rdpKeepScratch = new Uint8Array(Math.max(n, rdpKeepScratch.length * 2, 1024));
  rdpKeepScratch.fill(0, 0, n);
  return rdpKeepScratch;
}

function ensureVwScratch(n: number): void {
  if (vwScratchCap >= n) return;
  const cap = Math.max(n, vwScratchCap * 2, 1024);
  vwScratchCap = cap;
  vwPrev = new Int32Array(cap);
  vwNext = new Int32Array(cap);
  vwRemoved = new Uint8Array(cap);
  vwArea = new Float64Array(cap);
  vwHeap = new Int32Array(cap);
  vwPos = new Int32Array(cap);
}

/**
 * Iterative index-range Ramer-Douglas-Peucker simplification with squared distance.
 * Avoids recursive `.slice()` / spread allocations and deep call stacks on long strokes.
 */
function rdp(points: readonly Vec2[], tolSq: number): Vec2[] {
  const n = points.length;
  if (n <= 2) return [...points];
  const keep = ensureRdpKeep(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  // Explicit index-pair stack: [start0, end0, start1, end1, ...]
  const stack: number[] = [0, n - 1];
  while (stack.length >= 2) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    const first = points[start]!;
    const last = points[end]!;
    let maxDistSq = -1;
    let splitIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const dSq = pointToSegmentDistSq(points[i]!, first, last);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        splitIdx = i;
      }
    }
    if (maxDistSq > tolSq && splitIdx > start && splitIdx < end) {
      keep[splitIdx] = 1;
      stack.push(start, splitIdx, splitIdx, end);
    }
  }
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push(points[i]!);
  }
  return out;
}

/**
 * Guaranteed O(N log N) Visvalingam-Whyatt pre-reduction using pooled typed arrays and a binary min-heap.
 * Eliminates RDP's O(N²) worst-case pivot degeneration on long curved/spiral strokes while preserving
 * endpoints and high-curvature corners before the final tolerance-exact RDP pass.
 */
function vwReduce(points: readonly Vec2[], targetCount: number): Vec2[] {
  const n = points.length;
  if (n <= targetCount || targetCount < 2) return [...points];
  ensureVwScratch(n);
  const prev = vwPrev;
  const next = vwNext;
  const removed = vwRemoved;
  const area = vwArea;
  const heap = vwHeap;
  const pos = vwPos;
  removed.fill(0, 0, n);
  pos.fill(-1, 0, n);
  let heapSize = 0;

  const triArea2 = (i: number): number => {
    const a = points[prev[i]!]!;
    const b = points[i]!;
    const c = points[next[i]!]!;
    return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
  };
  const swap = (i: number, j: number) => {
    const pi = heap[i]!;
    const pj = heap[j]!;
    heap[i] = pj;
    heap[j] = pi;
    pos[pj] = i;
    pos[pi] = j;
  };
  const siftUp = (idx: number) => {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (area[heap[i]!]! >= area[heap[parent]!]!) break;
      swap(i, parent);
      i = parent;
    }
  };
  const siftDown = (idx: number) => {
    let i = idx;
    for (;;) {
      const left = (i << 1) + 1;
      if (left >= heapSize) break;
      const right = left + 1;
      const smallest = right < heapSize && area[heap[right]!]! < area[heap[left]!]! ? right : left;
      if (area[heap[i]!]! <= area[heap[smallest]!]!) break;
      swap(i, smallest);
      i = smallest;
    }
  };
  const updateKey = (ptIdx: number, newArea: number) => {
    const oldArea = area[ptIdx]!;
    area[ptIdx] = newArea;
    const h = pos[ptIdx]!;
    if (h < 0) return;
    if (newArea < oldArea) siftUp(h);
    else if (newArea > oldArea) siftDown(h);
  };

  for (let i = 0; i < n; i++) {
    prev[i] = i - 1;
    next[i] = i + 1;
  }
  next[n - 1] = -1;
  for (let i = 1; i < n - 1; i++) {
    area[i] = triArea2(i);
    heap[heapSize] = i;
    pos[i] = heapSize;
    siftUp(heapSize);
    heapSize++;
  }

  let remaining = n;
  let maxDroppedArea = 0;
  while (remaining > targetCount && heapSize > 0) {
    const idx = heap[0]!;
    const last = heap[--heapSize]!;
    if (heapSize > 0) {
      heap[0] = last;
      pos[last] = 0;
      siftDown(0);
    }
    pos[idx] = -1;
    removed[idx] = 1;
    remaining--;
    if (area[idx]! > maxDroppedArea) maxDroppedArea = area[idx]!;
    const p = prev[idx]!;
    const q = next[idx]!;
    if (p >= 0) next[p] = q;
    if (q >= 0) prev[q] = p;
    if (p > 0 && !removed[p]) {
      const a = triArea2(p);
      updateKey(p, a < maxDroppedArea ? maxDroppedArea : a);
    }
    if (q >= 0 && q < n - 1 && !removed[q]) {
      const a = triArea2(q);
      updateKey(q, a < maxDroppedArea ? maxDroppedArea : a);
    }
  }

  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    if (!removed[i]) out.push(points[i]!);
  }
  return out;
}

/**
 * Compact a raw mouse/stylus stroke in paper mm using iterative index-range
 * Ramer-Douglas-Peucker while preserving natural handwriting fidelity and
 * staying under `maxPoints`.
 */
export function simplifyStroke(points: readonly Vec2[], toleranceMm = 0.55, maxPoints = 450): Vec2[] {
  if (points.length <= 2) return points.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }));
  // Drop near-duplicate adjacent samples first using squared distance (no sqrt).
  const minStepSq = 0.25 * 0.25;
  const deduped: Vec2[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const prev = deduped[deduped.length - 1];
    if (!prev) {
      deduped.push(p);
      continue;
    }
    const dx = p.x - prev.x;
    const dy = p.y - prev.y;
    if (dx * dx + dy * dy >= minStepSq) deduped.push(p);
  }
  const lastRaw = points[points.length - 1]!;
  const lastDeduped = deduped[deduped.length - 1];
  if (lastDeduped && (lastDeduped.x !== lastRaw.x || lastDeduped.y !== lastRaw.y)) {
    const dx = lastRaw.x - lastDeduped.x;
    const dy = lastRaw.y - lastDeduped.y;
    if (dx * dx + dy * dy > 1e-6) deduped.push(lastRaw);
  }
  if (deduped.length <= 2) return deduped.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }));
  let tol = toleranceMm;
  // Cap very long strokes in O(N log N) via Visvalingam-Whyatt before RDP so even pathological spirals stay <2ms.
  const vwCap = Math.max(maxPoints * 2, 512);
  const working = deduped.length > vwCap ? vwReduce(deduped, vwCap) : deduped;
  let simplified = rdp(working, tol * tol);
  // Re-simplify the already reduced polyline when escalating tolerance so work shrinks monotonically.
  while (simplified.length > maxPoints && tol < 20) {
    tol *= 1.5;
    simplified = rdp(simplified, tol * tol);
  }
  if (simplified.length > maxPoints) {
    const step = (simplified.length - 1) / (maxPoints - 1);
    const sampled: Vec2[] = [];
    for (let i = 0; i < maxPoints; i++) {
      const q = simplified[Math.min(simplified.length - 1, Math.round(i * step))];
      if (q) sampled.push(q);
    }
    simplified = sampled;
  }
  return simplified.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }));
}

function strokePathLength(points: readonly Vec2[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

/** Snap an endpoint relative to `a` to horizontal, vertical, or 45° when within `snapDeg`. */
export function snapAngleEndpoint(a: Vec2, b: Vec2, snapDeg = 9): Vec2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return b;
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const nearest45 = Math.round(deg / 45) * 45;
  if (Math.abs(deg - nearest45) <= snapDeg) {
    const rad = (nearest45 * Math.PI) / 180;
    return { x: Math.round((a.x + Math.cos(rad) * len) * 100) / 100, y: Math.round((a.y + Math.sin(rad) * len) * 100) / 100 };
  }
  return { x: Math.round(b.x * 100) / 100, y: Math.round(b.y * 100) / 100 };
}

/**
 * Optional smart-shape recognition for hand-drawn strokes on a sheet:
 * - Near-straight strokes snap to a clean 2-point line (and 0°/45°/90° when close).
 * - Closed round loops snap to a clean circle.
 * - Closed boxy loops snap to an axis-aligned rectangle.
 * Returns `null` for handwriting, arrows, or freeform sketches so they stay untouched.
 */
export function recognizeSmartShape(points: readonly Vec2[]): { readonly shape: MarkupSmartShape; readonly points: Vec2[] } | null {
  if (points.length < 3) return null;
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;

  const pathLen = strokePathLength(points);
  if (pathLen < 8) return null;

  const endGap = Math.hypot(last.x - first.x, last.y - first.y);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const bw = maxX - minX;
  const bh = maxY - minY;
  const diag = Math.hypot(bw, bh);
  if (diag < 6) return null;

  // 1. Straight line check (open stroke whose points stay tightly along the chord).
  if (endGap >= diag * 0.72 && pathLen <= endGap * 1.18) {
    let maxDev = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i];
      if (!p) continue;
      const d = Math.sqrt(pointToSegmentDistSq(p, first, last));
      if (d > maxDev) maxDev = d;
    }
    const lineTol = Math.max(2.5, endGap * 0.055);
    if (maxDev <= lineTol) {
      const a = { x: Math.round(first.x * 100) / 100, y: Math.round(first.y * 100) / 100 };
      const b = snapAngleEndpoint(a, last, 9);
      return { shape: "line", points: [a, b] };
    }
  }

  // 2. Closed shape checks (circle or axis-aligned rectangle).
  if (endGap <= Math.max(12, diag * 0.32) && bw >= 6 && bh >= 6) {
    // Check rectangle first: points hug the 4 bounding-box edges cleanly.
    const rectEdges: ReadonlyArray<readonly [Vec2, Vec2]> = [
      [{ x: minX, y: minY }, { x: maxX, y: minY }],
      [{ x: maxX, y: minY }, { x: maxX, y: maxY }],
      [{ x: maxX, y: maxY }, { x: minX, y: maxY }],
      [{ x: minX, y: maxY }, { x: minX, y: minY }],
    ];
    let rectErrSum = 0;
    let rectMaxErr = 0;
    for (const p of points) {
      let best = Infinity;
      for (const [ea, eb] of rectEdges) {
        const d = Math.sqrt(pointToSegmentDistSq(p, ea, eb));
        if (d < best) best = d;
      }
      rectErrSum += best;
      if (best > rectMaxErr) rectMaxErr = best;
    }
    const rectMeanErr = rectErrSum / points.length;
    const rectPerim = 2 * (bw + bh);
    const rectTol = Math.max(2.5, Math.min(bw, bh) * 0.14);

    // Check circle: points maintain steady distance from bounding-box center with roughly circular aspect ratio.
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const aspect = Math.min(bw, bh) / Math.max(bw, bh);
    let rSum = 0;
    const radii: number[] = [];
    for (const p of points) {
      const r = Math.hypot(p.x - cx, p.y - cy);
      radii.push(r);
      rSum += r;
    }
    const meanR = rSum / points.length;
    let varSum = 0;
    for (const r of radii) varSum += (r - meanR) * (r - meanR);
    const rStd = Math.sqrt(varSum / points.length);
    const circleCirc = 2 * Math.PI * meanR;

    const looksCircle = aspect >= 0.72 && meanR >= 3 && rStd / meanR <= 0.16 && pathLen >= circleCirc * 0.78 && pathLen <= circleCirc * 1.35;
    const looksRect = rectMeanErr <= rectTol * 0.65 && rectMaxErr <= rectTol * 1.45 && pathLen >= rectPerim * 0.78 && pathLen <= rectPerim * 1.35;

    if (looksRect && (!looksCircle || rectMeanErr / Math.min(bw, bh) < rStd / Math.max(1, meanR) * 0.85)) {
      const r = (v: number) => Math.round(v * 100) / 100;
      return {
        shape: "rect",
        points: [
          { x: r(minX), y: r(minY) },
          { x: r(maxX), y: r(minY) },
          { x: r(maxX), y: r(maxY) },
          { x: r(minX), y: r(maxY) },
        ],
      };
    }

    if (looksCircle) {
      const steps = 36;
      const circlePts: Vec2[] = [];
      for (let i = 0; i < steps; i++) {
        const theta = (i / steps) * Math.PI * 2;
        circlePts.push({
          x: Math.round((cx + Math.cos(theta) * meanR) * 100) / 100,
          y: Math.round((cy + Math.sin(theta) * meanR) * 100) / 100,
        });
      }
      return { shape: "circle", points: circlePts };
    }
  }

  return null;
}

/**
 * Hit-test whether a paper-mm point `at` falls within `reachMm` of a markup stroke.
 * Uses cached O(1) AABB rejection before scanning polyline segments with squared distance.
 */
export function hitTestMarkup(item: Pick<DrawingItem, "points" | "markup">, at: Vec2, extraReachMm = 2.5): boolean {
  const pts = item.points;
  if (pts.length === 0) return false;
  const reach = Math.max(extraReachMm, (item.markup?.widthMm ?? DEFAULT_MARKER_WIDTH_MM) * 0.75 + extraReachMm);
  const raw = rawPointBounds(pts);
  if (raw && (at.x < raw.minX - reach || at.x > raw.maxX + reach || at.y < raw.minY - reach || at.y > raw.maxY + reach)) {
    return false;
  }
  const reachSq = reach * reach;
  if (pts.length === 1) {
    const p = pts[0];
    return p !== undefined && (p.x - at.x) * (p.x - at.x) + (p.y - at.y) * (p.y - at.y) <= reachSq;
  }
  const count = isClosedMarkup(item) ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (a && b && pointToSegmentDistSq(at, a, b) <= reachSq) return true;
  }
  return false;
}

/** Find the top-most live markup stroke in `items` hit by `at` (skipping any ids in `exclude`). */
export function hitTestMarkups<T extends Pick<DrawingItem, "id" | "deleted" | "shape" | "points" | "markup">>(
  items: readonly T[],
  at: Vec2,
  extraReachMm = 2.5,
  exclude?: ReadonlySet<string>,
): T | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.deleted || item.shape !== "markup") continue;
    if (exclude?.has(item.id)) continue;
    if (hitTestMarkup(item, at, extraReachMm)) return item;
  }
  return null;
}
