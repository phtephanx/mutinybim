import type { BatchCommand } from "../commands/batch";
import type { ViewCommand } from "../commands/views";
import { paperLengthText, unitSystemOf, type UnitSystem } from "../display-units";
import { resolveViewElement } from "../documents";
import { modelToPaper, turnedFrame, viewCropAndWindow, viewScale } from "../drawing/views";
import { viewRotationDeg } from "../drawing/north";
import { siteOf } from "../site";
import type { ModelState, Vec2, ViewElement } from "../types";
import { DIMENSION_MAX_OFFSET_MM, anchorInView, dimensionChainLimitProblem, type AnchorRef, type DimSpec } from "./annotations";
import { gridBubbleEndpoints } from "./callouts";
import { derivedId } from "../derived-id";

/**
 * Automatic dimensions in a plan or section: `each` puts one aligned
 * dimension along every run, wall or grid line given (start to end); `chain`
 * puts one continuous string across them. Every dimension follows its
 * elements. bim_auto_dimension and a script's documents.autoDimension send
 * this same edit.
 *
 * Where a chain sits: on a `side` of the drawing, through a point `at`, or
 * (neither given) through each element's centreline. A chain of grid lines in
 * a plan defaults to the top (horizontal) or left (vertical) side, just inside
 * the grid bubbles, as a framing plan is dimensioned. On a side or through a
 * point, each line is measured at its end nearer the string, so the string
 * follows that end when the line moves or is stretched.
 */

/** The side of a drawing a chain sits on, as printed (paper top is up). */
export type AutoDimensionSide = "top" | "bottom" | "left" | "right";
export const AUTO_DIMENSION_SIDES: readonly AutoDimensionSide[] = ["top", "bottom", "left", "right"];

/** Paper mm between the grid-to-grid string and the overall string beside it (3/8"). */
export const AUTO_DIMENSION_STRING_STEP_MM = 9.525;
/** Paper mm a string sits from what it is measured from when no offset is given: 3/8" from the elements, 1/4" in from the grid bubbles. */
export const AUTO_DIMENSION_DEFAULT_OFFSET_MM = 9.525;
export const AUTO_DIMENSION_DEFAULT_SIDE_GAP_MM = 6.35;

export interface AutoDimensionOptions {
  readonly mode: "each" | "chain";
  /** Chain only (default horizontal, or what `side` implies). */
  readonly direction?: "horizontal" | "vertical";
  /**
   * Paper mm. `each` and a centreline chain: from the measured points (default
   * 3/8"). A chain on a side: in from the grid bubbles, or out past the view's
   * edge when the elements are not grid lines in a plan (default 1/4").
   */
  readonly offsetMm?: number;
  /** Chain only: the side of the drawing the string sits on. */
  readonly side?: AutoDimensionSide;
  /** Chain only: a point (view frame, model mm) the string passes through. */
  readonly at?: Vec2;
  /** Chain only: also one overall dimension, first element to last, one string further out. */
  readonly overall?: boolean;
  /** Paper mm between the bay and overall strings (default 3/8"). */
  readonly overallSpacingMm?: number;
  /** Prefix for new item ids (stable per call, so a retry makes the same ids). */
  readonly idPrefix: string;
}

const OUTWARD: Record<AutoDimensionSide, Vec2> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
const sideDirection = (side: AutoDimensionSide): "horizontal" | "vertical" => (side === "top" || side === "bottom" ? "horizontal" : "vertical");
const isPlanView = (view: ViewElement): boolean => view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
const roundMm = (v: number): number => Math.round(v * 1000) / 1000;

/** The one edit that dimensions these elements, or why not, in words. */
export function autoDimensionCommand(model: ModelState, viewId: string, view: ViewElement, elementIds: readonly string[], opts: AutoDimensionOptions): ViewCommand | BatchCommand | string {
  if (view.viewType === "detail") return "Automatic dimensions measure model elements; give a plan or a section.";
  if (opts.mode === "each" && (opts.side || opts.at || opts.overall)) return 'Side, at and overall place a chain; use mode: "chain".';
  if (opts.side !== undefined && !AUTO_DIMENSION_SIDES.includes(opts.side)) return `Choose a side from ${AUTO_DIMENSION_SIDES.join(", ")}.`;
  if (opts.overallSpacingMm !== undefined && !opts.overall) return "To set the spacing between strings, include the overall dimension.";
  const steps: ViewCommand[] = [];
  if (opts.mode === "each") {
    const offsetMm = opts.offsetMm ?? AUTO_DIMENSION_DEFAULT_OFFSET_MM;
    for (const id of elementIds) {
      const start: AnchorRef = { elementId: id, anchor: "start" };
      const end: AnchorRef = { elementId: id, anchor: "end" };
      const a = anchorInView(model, view, start);
      const b = anchorInView(model, view, end);
      if (!a || !b) return `Element ${id} isn't a run, wall or grid line in this view (no start and end).`;
      steps.push({ type: "add_drawing_item", itemId: derivedId(`${opts.idPrefix}-${id}`), ownerId: viewId, shape: "dimension", points: [a, b], dim: { kind: "aligned", refs: [start, end], offsetMm } });
    }
  } else {
    const chain = chainSteps(model, viewId, view, elementIds, opts);
    if (typeof chain === "string") return chain;
    steps.push(...chain);
  }
  return steps.length === 1 && steps[0] ? steps[0] : { type: "batch_documents", label: `Dimension ${steps.length} element${steps.length === 1 ? "" : "s"}`, commands: steps };
}

function chainSteps(model: ModelState, viewId: string, view: ViewElement, elementIds: readonly string[], opts: AutoDimensionOptions): ViewCommand[] | string {
  if (elementIds.length < 2) return "A chain needs at least two elements.";
  const limit = dimensionChainLimitProblem(elementIds.length);
  if (limit) return limit;
  const spacing = opts.overallSpacingMm ?? AUTO_DIMENSION_STRING_STEP_MM;
  if (!(Number.isFinite(spacing) && spacing > 0)) return "Give the overall string a positive spacing.";
  if (opts.side && opts.at) return "Give the chain a side or a point to pass through (at), not both.";
  const plan = isPlanView(view);
  const allGrids = elementIds.every((id) => model.elements[id]?.kind === "grid");
  const side = opts.side ?? (!opts.at && plan && allGrids ? (opts.direction === "vertical" ? "left" : "top") : undefined);
  if (side && opts.direction && opts.direction !== sideDirection(side)) return `A ${opts.direction} chain can't sit on the ${side}; use ${opts.direction === "horizontal" ? "top or bottom" : "left or right"}, or leave out direction.`;
  const direction = opts.direction ?? (side ? sideDirection(side) : "horizontal");

  if (!side && !opts.at) {
    // Through each element's centreline, as before.
    const refs: AnchorRef[] = elementIds.map((id) => ({ elementId: id, anchor: "mid" }));
    const points: Vec2[] = [];
    for (const ref of refs) {
      const at = anchorInView(model, view, ref);
      if (!at) return `Element ${ref.elementId} has no centreline or insertion point in this view.`;
      points.push(at);
    }
    const offsetMm = opts.offsetMm ?? AUTO_DIMENSION_DEFAULT_OFFSET_MM;
    const steps: ViewCommand[] = [chainItem(opts.idPrefix, viewId, direction, points, refs, offsetMm)];
    if (opts.overall) {
      const paper = paperOf(model, view);
      const n = normalOf(direction);
      const line = dot(n, paper(points[0] as Vec2)) + offsetMm;
      const overall = overallItem(opts.idPrefix, viewId, direction, points, refs, paper, line + Math.sign(offsetMm || 1) * spacing, unitSystemOf(model));
      if (typeof overall === "string") return overall;
      steps.push(overall);
    }
    return steps;
  }

  // On a side, or through a point: measure each line at its end nearer the string.
  const paper = paperOf(model, view);
  const n = normalOf(direction);
  const atPaper = opts.at ? paper(opts.at) : null;
  const refs: AnchorRef[] = [];
  const points: Vec2[] = [];
  for (const id of elementIds) {
    const start: AnchorRef = { elementId: id, anchor: "start" };
    const end: AnchorRef = { elementId: id, anchor: "end" };
    const a = plan ? anchorInView(model, view, start) : null;
    const b = plan ? anchorInView(model, view, end) : null;
    if (a && b && Math.hypot(a.x - b.x, a.y - b.y) > 0.5) {
      const pa = paper(a);
      const pb = paper(b);
      // Only the perpendicular distance to the string matters, even for a sloped grid.
      const takeEnd = atPaper
        ? Math.abs(dot(n, pb) - dot(n, atPaper)) < Math.abs(dot(n, pa) - dot(n, atPaper))
        : dot(pb, OUTWARD[side as AutoDimensionSide]) > dot(pa, OUTWARD[side as AutoDimensionSide]);
      refs.push(takeEnd ? end : start);
      points.push(takeEnd ? b : a);
      continue;
    }
    const mid: AnchorRef = { elementId: id, anchor: "mid" };
    const at = anchorInView(model, view, mid);
    if (!at) return `Element ${id} has no centreline or insertion point in this view.`;
    refs.push(mid);
    points.push(at);
  }

  // Where the strings sit, as a distance along the dimension's normal on paper.
  let chainLine: number;
  let overallLine: number;
  if (atPaper) {
    chainLine = dot(n, atPaper);
    // Further out: away from the middle of the drawing.
    const centre = paper(viewWindowCentre(model, view));
    const away = Math.sign(chainLine - dot(n, centre)) || 1;
    overallLine = chainLine + away * spacing;
  } else {
    const out = OUTWARD[side as AutoDimensionSide];
    const sigma = dot(n, out);
    const gap = opts.offsetMm ?? AUTO_DIMENSION_DEFAULT_SIDE_GAP_MM;
    const bubbles = plan && allGrids ? bubbleEdge(model, view, refs, out, paper) : null;
    if (bubbles !== null) {
      // Inside the bubbles: the outermost string `gap` in from them, the grid-to-grid string inside it.
      const outermost = bubbles - gap;
      const chainOut = opts.overall ? outermost - spacing : outermost;
      chainLine = sigma * chainOut;
      overallLine = sigma * outermost;
    } else {
      // Past the view's edge on that side.
      const { window } = viewCropAndWindow(model, resolveViewElement(model.elements, view));
      const corners = [window.min, window.max, { x: window.min.x, y: window.max.y }, { x: window.max.x, y: window.min.y }];
      const edge = Math.max(...corners.map((c) => dot(paper(c), out)), ...points.map((p) => dot(paper(p), out)));
      chainLine = sigma * (edge + gap);
      overallLine = sigma * (edge + gap + spacing);
    }
  }
  const first = points[0] as Vec2;
  const offsetMm = roundMm(chainLine - dot(n, paper(first)));
  if (Math.abs(offsetMm) > DIMENSION_MAX_OFFSET_MM) return reachWords(offsetMm, unitSystemOf(model));
  const steps: ViewCommand[] = [chainItem(opts.idPrefix, viewId, direction, points, refs, offsetMm)];
  if (opts.overall) {
    const overall = overallItem(opts.idPrefix, viewId, direction, points, refs, paper, overallLine, unitSystemOf(model));
    if (typeof overall === "string") return overall;
    steps.push(overall);
  }
  return steps;
}

function reachWords(offsetMm: number, units: UnitSystem): string {
  return `The string would sit ${paperLengthText(Math.abs(offsetMm), units)} of paper from the elements' ends; a dimension reaches at most ${paperLengthText(DIMENSION_MAX_OFFSET_MM, units)}. Pick a point (at) nearer the elements, or a side.`;
}

function chainItem(idPrefix: string, viewId: string, direction: "horizontal" | "vertical", points: readonly Vec2[], refs: readonly AnchorRef[], offsetMm: number): ViewCommand {
  const dim: DimSpec = { kind: "linear", direction, chain: "continuous", refs, offsetMm };
  return { type: "add_drawing_item", itemId: derivedId(`${idPrefix}-chain`), ownerId: viewId, shape: "dimension", points: [...points], dim };
}

/** First to last along the string, one dimension; `line` is where it sits along the normal on paper. */
function overallItem(idPrefix: string, viewId: string, direction: "horizontal" | "vertical", points: readonly Vec2[], refs: readonly AnchorRef[], paper: (p: Vec2) => Vec2, line: number, units: UnitSystem): ViewCommand | string {
  const axis = direction === "vertical" ? { x: 0, y: 1 } : { x: 1, y: 0 };
  const order = points.map((p, i) => ({ i, along: dot(axis, paper(p)) })).sort((a, b) => a.along - b.along);
  const lo = order[0];
  const hi = order[order.length - 1];
  if (!lo || !hi || Math.abs(hi.along - lo.along) < 0.5) return "The first and last elements are in the same place; there is no overall dimension to give.";
  const a = points[lo.i] as Vec2;
  const b = points[hi.i] as Vec2;
  const offsetMm = roundMm(line - dot(normalOf(direction), paper(a)));
  if (Math.abs(offsetMm) > DIMENSION_MAX_OFFSET_MM) return reachWords(offsetMm, units);
  const dim: DimSpec = { kind: "linear", direction, refs: [refs[lo.i] as AnchorRef, refs[hi.i] as AnchorRef], offsetMm };
  return { type: "add_drawing_item", itemId: derivedId(`${idPrefix}-overall`), ownerId: viewId, shape: "dimension", points: [a, b], dim };
}

/** The dimension line's normal on paper, as the drawing measures its offset. */
function normalOf(direction: "horizontal" | "vertical"): Vec2 {
  const axis = direction === "vertical" ? { x: 0, y: 1 } : { x: 1, y: 0 };
  return { x: -axis.y, y: axis.x };
}

/** View frame (model mm) to paper mm, turned as the view prints; the origin is arbitrary (only differences are used). */
function paperOf(model: ModelState, rawView: ViewElement): (p: Vec2) => Vec2 {
  const view = resolveViewElement(model.elements, rawView);
  const { window } = viewCropAndWindow(model, view);
  const frame = turnedFrame({ x: 0, y: 0 }, window, viewScale(view), viewRotationDeg(siteOf(model), view));
  return (p) => modelToPaper(frame, p);
}

function viewWindowCentre(model: ModelState, rawView: ViewElement): Vec2 {
  const { window } = viewCropAndWindow(model, resolveViewElement(model.elements, rawView));
  return { x: (window.min.x + window.max.x) / 2, y: (window.min.y + window.max.y) / 2 };
}

/**
 * How far out (along `out`, paper mm) the innermost grid bubble on that side
 * begins, the same bubbles the plan draws; null when no bubble shows.
 */
function bubbleEdge(model: ModelState, rawView: ViewElement, refs: readonly AnchorRef[], out: Vec2, paper: (p: Vec2) => Vec2): number | null {
  const view = resolveViewElement(model.elements, rawView);
  const { window } = viewCropAndWindow(model, view);
  const scale = viewScale(view);
  let edge: number | null = null;
  for (const ref of refs) {
    const el = model.elements[ref.elementId];
    if (el?.kind !== "grid" || ("deleted" in el && el.deleted)) continue;
    const geo = gridBubbleEndpoints(el.start, el.end, scale, window.min, window.max, paper);
    if (!geo) continue;
    const inner = ref.anchor === "end" ? geo.pB : geo.pA;
    const at = dot(inner, out);
    edge = edge === null ? at : Math.min(edge, at);
  }
  return edge;
}
