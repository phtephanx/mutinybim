import type { LinePattern } from "../annotation/detailing";
import { emForCapHeight, layoutNote, textWidth } from "../annotation/text-layout";
import type { ViewCommand } from "../commands/views";
import type { Pen } from "../drawing/sheet";
import { isPackRefusal } from "../packs/points";
import { firstPartyPackName, firstPartyStoredOwner } from "../packs/first-party/manifests";
import { DEFAULT_SETTINGS, type ModelState, type Vec2 } from "../types";
import { diagramLayoutRow } from "./diagram-layout-point";
import { derivedId } from "../derived-id";
import { DETAIL_GROUP_MAX_LENGTH } from "../ids";

/**
 * Generic diagram items: what a diagram layout draws into (components, lines,
 * polylines, text blocks and ovals in drawing mm, y up, for a drafting view at
 * SCALE: NONE), how big their text prints, their extent, and the views/sheets
 * commands that put them on a drafting view. Riser, piping and isometric
 * layouts draw these; a stored radial one-line (`one_line`) is laid out by
 * the add-on that registers that kind on `DIAGRAM_LAYOUT_POINT`.
 */

/** An equipment kind as a stored one-line names it; the drawing add-on owns the words. */
export type OneLineKind = string;
/** A protective device as a stored one-line names it; the drawing add-on owns the words. */
export type OneLineDevice = string;
/** The feed ahead of a piece of equipment as a stored one-line keeps it; the drawing add-on reads its fields. */
export type OneLineFeed = Readonly<Record<string, string | number | undefined>>;

/** A piece of equipment in a stored radial one-line description (`one_line`). */
export interface OneLineNode {
  readonly id: string;
  readonly kind: OneLineKind;
  readonly name: string;
  readonly ratings?: readonly string[];
  readonly main?: { readonly device: OneLineDevice; readonly label?: string };
  readonly feeder?: OneLineFeed;
  readonly spd?: boolean;
  readonly ground?: boolean;
  readonly emergency?: OneLineNode;
  readonly children?: readonly OneLineNode[];
  /** A space for future equipment: drawn dashed. */
  readonly placeholder?: boolean;
}

/** A stored radial one-line description. */
export interface OneLineSpec {
  /** All equipment and feeds in this description are to be removed. */
  readonly demolition?: boolean;
  readonly title?: string;
  readonly roots: readonly OneLineNode[];
  readonly notes?: readonly string[];
}

export interface OneLineTextLine {
  /** Additional rows needed for word wrap at the measured layout width. */
  readonly minRows?: number;
  readonly text: string;
  readonly bold?: boolean;
}

/** What a label says: the equipment's own text block, its feed's device, or its line's tag. */
export type OneLineTextRole = "equipment" | "device" | "conductor" | "note";

export type OneLineItem =
  | { readonly shape: "component"; readonly symbolId: string; readonly at: Vec2; readonly widthMm: number; readonly heightMm: number; readonly nodeId: string; readonly rotationDeg?: number; readonly dashed?: boolean }
  | { readonly shape: "line"; readonly points: readonly [Vec2, Vec2]; readonly weight: Pen; readonly nodeId: string; readonly dashed?: boolean }
  | { readonly shape: "polyline"; readonly points: readonly Vec2[]; readonly weight: Pen; readonly nodeId: string; readonly dashed?: boolean; readonly closed?: boolean; readonly endDot?: boolean; readonly fill?: "solid" | "mask" }
  | { readonly shape: "circle"; readonly center: Vec2; readonly radiusMm: number; readonly weight: Pen; readonly nodeId: string; readonly dashed?: boolean; readonly fill?: "solid" | "mask" }
  | { readonly shape: "arc"; readonly center: Vec2; readonly radiusMm: number; readonly startDeg: number; readonly sweepDeg: number; readonly weight: Pen; readonly nodeId: string; readonly dashed?: boolean }
  | {
      readonly shape: "text";
      /** Printed cap height. Omit to preserve the standard one-line lettering. */
      readonly textSizeMm?: number;
      readonly at: Vec2;
      readonly widthMm: number;
      readonly lines: readonly OneLineTextLine[];
      readonly nodeId: string;
      readonly role?: OneLineTextRole;
      /** The x of the line it labels, in the vertical layout (where a horizontal layout puts it). */
      readonly ref?: number;
      readonly align?: "left" | "center";
      /** Optional white masking background behind the text box so crossing diagram lines stay broken. */
      readonly mask?: boolean;
    }
  /** A type mark in an oval on a line (it stays upright in every orientation). */
  | { readonly shape: "oval"; readonly center: Vec2; readonly text: string; readonly widthMm: number; readonly heightMm: number; readonly nodeId: string; readonly mask?: boolean; readonly dashed?: boolean };

export const ONE_LINE_ORIENTATIONS = ["vertical", "horizontal"] as const;
/** vertical: power flows down the sheet. horizontal: power flows left to right. */
export type OneLineOrientation = (typeof ONE_LINE_ORIENTATIONS)[number];

export interface OneLineLayoutOptions {
  readonly orientation?: OneLineOrientation;
  /** The model the diagram reads live values from; absent: the description carries everything it draws. */
  readonly model?: ModelState;
  /** Tighten column and label spacing for dense multi-branch diagrams. */
  readonly compact?: boolean;
  /** Target maximum diagram width on paper (mm); layout may auto-compact when exceeded. */
  readonly maxWidthMm?: number;
  /** 1-based sheet index when partitioning a wide diagram across multiple sheets. */
  readonly sheetIndex?: number;
  /** Total sheet count when partitioning a wide diagram across multiple sheets. */
  readonly sheetCount?: number;
  /** Optional display labels for each sheet in 1-based order, used on continuation callouts. */
  readonly sheetNumbers?: readonly string[];
}

export interface OneLineLayout {
  readonly pattern?: LinePattern;
  readonly items: readonly OneLineItem[];
  /** Bounds of everything drawn (labels included), drawing mm. */
  readonly extent: { readonly min: Vec2; readonly max: Vec2 };
  /** Every piece of equipment and where its symbol sits. */
  readonly nodes: ReadonlyArray<{ readonly id: string; readonly kind: OneLineKind; readonly name: string; readonly center: Vec2; readonly depth: number }>;
  /** Items [start, end) each node and everything below it drew (its subtree), in `items` order. */
  readonly ranges?: Readonly<Record<string, readonly [number, number]>>;
  /** Where each node's feed leaves what feeds it (on the parent's bus or under its load terminal). */
  readonly entries?: Readonly<Record<string, Vec2>>;
}

/** Text cap height on paper; 3/32" is the smallest drafting text. */
export const ONE_LINE_TEXT_MM = 2.4;
const LINE_PITCH = ONE_LINE_TEXT_MM * 1.75;
/** Conservative average glyph advance, so a label's height covers its wrapping. */
const CHAR_MM = ONE_LINE_TEXT_MM * 0.8;
const LABEL_WIDTH = 52;

/** A label can opt into print measurement when word wrapping matters.
 * Keep the extra rows with the line so placement, hit boxes and masks agree. */
export function measureOneLineText(lines: readonly OneLineTextLine[], width: number): OneLineTextLine[] {
  const em = emForCapHeight(ONE_LINE_TEXT_MM);
  const perLine = Math.max(1, Math.floor(width / CHAR_MM));
  return lines.map((line) => {
    if (textWidth(line.bold ? "bold" : "regular", line.text, em) <= width) return line;
    const printed = layoutNote([{ runs: [line] }], { width, height: null, size: ONE_LINE_TEXT_MM });
    const rows = printed.lines.length;
    return rows > Math.max(line.minRows ?? 1, Math.ceil(line.text.length / perLine)) ? { ...line, minRows: rows } : line;
  });
}

/** Printed height of a note of these lines at this width, wrapping included. */
export function oneLineTextHeight(lines: readonly OneLineTextLine[], width = LABEL_WIDTH, size?: number): number {
  if (size !== undefined && lines.length) return layoutNote(lines.map(l => ({ runs: [l] })), { width, height: null, size }).height;
  if (lines.length === 0) return 0;
  const perLine = Math.max(1, Math.floor(width / CHAR_MM));
  const rows = lines.reduce((s, l) => s + Math.max(l.minRows ?? 1, Math.ceil(l.text.length / perLine)), 0);
  return rows * LINE_PITCH + 1;
}
const textHeight = oneLineTextHeight;

/** Printed width of a note of these lines, at most `width`. */
export function oneLineTextWidth(lines: readonly OneLineTextLine[], width = LABEL_WIDTH, size?: number): number {
  if (size !== undefined && lines.length) return Math.min(width, Math.max(...lines.map(l => textWidth(l.bold ? "bold" : "regular", l.text, emForCapHeight(size)))));
  if (lines.length === 0) return 0;
  return Math.min(width, Math.max(...lines.map((l) => l.text.length)) * CHAR_MM);
}

function round(p: Vec2): Vec2 {
  return { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
}

/** Bounds of a list of items, labels included. */
export function oneLineItemsExtent(items: readonly OneLineItem[]): { min: Vec2; max: Vec2 } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (p: Vec2) => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  };
  for (const item of items) {
    switch (item.shape) {
      case "component": {
        const turned = item.rotationDeg === 90;
        grow(item.at);
        grow(turned ? { x: item.at.x - item.heightMm, y: item.at.y + item.widthMm } : { x: item.at.x + item.widthMm, y: item.at.y + item.heightMm });
        break;
      }
      case "line":
      case "polyline":
        for (const p of item.points) grow(p);
        break;
      case "circle":
      case "arc":
        grow({ x: item.center.x - item.radiusMm, y: item.center.y - item.radiusMm });
        grow({ x: item.center.x + item.radiusMm, y: item.center.y + item.radiusMm });
        break;
      case "oval":
        grow({ x: item.center.x - item.widthMm / 2, y: item.center.y - item.heightMm / 2 });
        grow({ x: item.center.x + item.widthMm / 2, y: item.center.y + item.heightMm / 2 });
        break;
      case "text":
        grow(item.at);
        grow({ x: item.at.x + item.widthMm, y: item.at.y - textHeight(item.lines, item.widthMm, item.textSizeMm) });
        break;
    }
  }
  if (!Number.isFinite(minX)) return { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
  return { min: round({ x: minX, y: minY }), max: round({ x: maxX, y: maxY }) };
}

/** The stored kind of a radial one-line description. Frozen. */
const ONE_LINE_KIND = "one_line";

/** A model with nothing in it, for a description that carries everything it draws. */
const NO_MODEL: ModelState = { modelId: "diagram", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };

/** Why a stored one-line can't be drawn here, in words. */
function notDrawnHere(): string {
  const owner = firstPartyStoredOwner("diagram", ONE_LINE_KIND);
  const name = owner ? firstPartyPackName(owner) : null;
  return name ? `This one-line is drawn by ${name}, which isn't loaded here` : "No add-on loaded here draws this one-line";
}

/**
 * Lay out a stored radial one-line through the row registered for it
 * (`DIAGRAM_LAYOUT_POINT`, kind `one_line`); throws the plain reason when the
 * description can't be drawn or no add-on here draws it.
 */
export function layoutOneLine(spec: OneLineSpec, options: OneLineLayoutOptions = {}): OneLineLayout {
  const row = diagramLayoutRow(ONE_LINE_KIND);
  if (!row) throw new Error(notDrawnHere());
  const layoutOptions: Record<string, unknown> = {};
  if (options.compact !== undefined) layoutOptions["compact"] = options.compact;
  if (options.maxWidthMm !== undefined) layoutOptions["maxWidthMm"] = options.maxWidthMm;
  if (options.sheetIndex !== undefined) layoutOptions["sheetIndex"] = options.sheetIndex;
  if (options.sheetCount !== undefined) layoutOptions["sheetCount"] = options.sheetCount;
  if (options.sheetNumbers !== undefined) layoutOptions["sheetNumbers"] = options.sheetNumbers;
  const out = row.layout(spec, {
    model: options.model ?? NO_MODEL,
    ...(options.orientation ? { orientation: options.orientation } : {}),
    ...(Object.keys(layoutOptions).length > 0 ? { options: layoutOptions } : {}),
  });
  if (isPackRefusal(out)) throw new Error(out.refused);
  return out;
}

/** Sample a full circle into a closed polyline, drawing mm. */
export function oneLineCirclePoints(center: Vec2, radiusMm: number, segments = 24): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (Math.PI * 2 * i) / segments;
    pts.push(round({ x: center.x + radiusMm * Math.cos(a), y: center.y + radiusMm * Math.sin(a) }));
  }
  return pts;
}

/** Sample a circular arc into an open polyline, drawing mm (degrees CCW from +x). */
export function oneLineArcPoints(center: Vec2, radiusMm: number, startDeg: number, sweepDeg: number, minSegments = 12): Vec2[] {
  const steps = Math.max(minSegments, Math.ceil((Math.abs(sweepDeg) / 360) * 32));
  const pts: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((startDeg + (sweepDeg * i) / steps) * Math.PI) / 180;
    pts.push(round({ x: center.x + radiusMm * Math.cos(a), y: center.y + radiusMm * Math.sin(a) }));
  }
  return pts;
}

/** A closed outline for an oval of this size (straight sides, round ends), drawing mm. */
export function ovalOutline(center: Vec2, widthMm: number, heightMm: number): Vec2[] {
  const r = heightMm / 2;
  const half = Math.max(0, widthMm / 2 - r);
  const pts: Vec2[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / steps;
    pts.push(round({ x: center.x + half + r * Math.cos(a), y: center.y + r * Math.sin(a) }));
  }
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / steps;
    pts.push(round({ x: center.x - half + r * Math.cos(a), y: center.y + r * Math.sin(a) }));
  }
  return pts;
}

/** Crop the drafting view to the diagram with a paper margin, so its viewport is exactly as big as the drawing. */
export function oneLineCropCommand(viewId: string, layout: OneLineLayout, marginMm = 8): ViewCommand {
  return {
    type: "set_view_crop",
    viewId,
    crop: round2({ min: { x: layout.extent.min.x - marginMm, y: layout.extent.min.y - marginMm }, max: { x: layout.extent.max.x + marginMm, y: layout.extent.max.y + marginMm } }),
    cropView: true,
  };
}

function round2(r: { min: Vec2; max: Vec2 }): { min: Vec2; max: Vec2 } {
  return { min: round(r.min), max: round(r.max) };
}

/** Shared by live drawing items and editable drafting commands. Preserve dashed future work. */
export function diagramStroke(item: OneLineItem, pattern?: LinePattern): { pattern?: LinePattern } {
  if ("dashed" in item && item.dashed) return { pattern: "dashed" };
  return pattern ? { pattern } : {};
}

/**
 * The layout as views/sheets commands on one drafting view: one
 * add_drawing_item per symbol and line, one note per label, each in a detail
 * group per piece of equipment so it moves as one. Ids are `<idPrefix>-<n>`:
 * the same call makes the same ids.
 */
export function oneLineCommands(ownerId: string, layout: OneLineLayout, idPrefix: string, textSizeMm = ONE_LINE_TEXT_MM): ViewCommand[] {
  return layout.items.flatMap((item, i): ViewCommand[] => {
    const itemId = derivedId(`${idPrefix}-${i}`);
    const detailGroup = derivedId(`one-line ${item.nodeId}`, DETAIL_GROUP_MAX_LENGTH);
    const stroke = diagramStroke(item, layout.pattern);
    switch (item.shape) {
      case "component":
        return [{ type: "add_drawing_item", itemId, ownerId, shape: "component", points: [item.at], ...(stroke.pattern ? { lineStyle: stroke } : {}), component: { symbolId: item.symbolId, widthMm: item.widthMm, heightMm: item.heightMm, ...(item.rotationDeg ? { rotationDeg: item.rotationDeg } : {}) }, detailGroup }];
      case "line":
        return [{ type: "add_drawing_item", itemId, ownerId, shape: "line", points: [...item.points], lineStyle: { weight: item.weight, ...stroke }, detailGroup }];
      case "polyline":
        return [{ type: "add_drawing_item", itemId, ownerId, shape: "polyline", points: [...item.points], lineStyle: { weight: item.weight, ...stroke }, ...(item.closed ? { closed: true } : {}), detailGroup }];
      case "circle":
        return [{ type: "add_drawing_item", itemId, ownerId, shape: "polyline", points: oneLineCirclePoints(item.center, item.radiusMm), closed: true, lineStyle: { weight: item.weight, ...stroke }, detailGroup }];
      case "arc":
        return [{ type: "add_drawing_item", itemId, ownerId, shape: "polyline", points: oneLineArcPoints(item.center, item.radiusMm, item.startDeg, item.sweepDeg), lineStyle: { weight: item.weight, ...stroke }, detailGroup }];
      case "oval":
        return [
          { type: "add_drawing_item", itemId, ownerId, shape: "polyline", points: ovalOutline(item.center, item.widthMm, item.heightMm), closed: true, lineStyle: { weight: "thin", ...stroke }, detailGroup },
          { type: "create_text_note", itemId: derivedId(`${itemId}-t`), ownerId, at: { x: item.center.x - item.widthMm / 2, y: item.center.y + textSizeMm * 0.75 }, width: item.widthMm, textSize: textSizeMm * 0.85, paragraphs: [{ runs: [{ text: item.text }], align: "center" }] },
        ];
      case "text":
        return [
          {
            type: "create_text_note",
            itemId,
            ownerId,
            at: item.at,
            width: item.widthMm,
            textSize: item.textSizeMm ?? textSizeMm,
            paragraphs: item.lines.map((l) => ({ runs: [{ text: l.text, ...(l.bold ? { bold: true } : {}) }], ...(item.align === "center" ? { align: "center" as const } : {}) })),
          },
        ];
    }
  });
}
