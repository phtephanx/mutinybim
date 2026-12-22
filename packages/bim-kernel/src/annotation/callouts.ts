import { categoryOverridesWritable } from "../categories/feature";
import { BUILDING_VIEW_DISCIPLINE } from "../categories/registry";
import { documentIndex, type ViewCommand } from "../commands/views";
import { DEFAULT_ANNOTATION_CROP_OFFSET_MM, viewportTitleShows, type CalloutSpec, type DrawingItem, type ViewProps, type ViewportTitle } from "../documents";
import { cleanPolygon, isAxisAlignedRectPolygon, polygonBounds } from "../drawing/polygon-clip";
import { NORTH_ARROW_RADIUS_MM } from "../drawing/north";
import type { Primitive } from "../drawing/sheet";
import { normalizeLevelName, viewLevelNames } from "../levels";
import type { ModelState, Vec2, ViewElement } from "../types";

/**
 * Callouts and view references (G14): a box drawn around part of a plan,
 * bound to the view that shows it enlarged. The head reads that view's
 * number on its sheet over the sheet's number ("1 / E4"), looked up at every
 * draw, so moving the view to E5 or renumbering the sheet updates every
 * callout that points at it. Nothing about the sheet is stored on the callout.
 */

export interface CalloutHead {
  /** Upper half: the label, else the view's number on its sheet, else "?". */
  readonly top: string;
  /** Lower half: the sheet number, or "—" while the view is on no sheet. */
  readonly bottom: string;
  /** The referenced view's name, upper case ("" when it no longer exists). */
  readonly viewName: string;
  readonly sheetId: string | null;
  /** False when the view was deleted or is on no sheet: the callout says so rather than printing a stale number. */
  readonly resolved: boolean;
}

/** What a callout's head reads right now. */
export function calloutHead(model: Pick<ModelState, "elements" | "connections">, spec: CalloutSpec): CalloutHead {
  const view = model.elements[spec.viewId];
  if (view?.kind !== "view" || view.deleted) return { top: spec.label ?? "?", bottom: "—", viewName: "", sheetId: null, resolved: false };
  const index = documentIndex(model);
  const vp = index.viewportByView.get(view.id);
  const sheet = vp ? model.elements[vp.sheetId] : undefined;
  if (!vp || sheet?.kind !== "sheet" || sheet.deleted) return { top: spec.label ?? "?", bottom: "—", viewName: view.name.toUpperCase(), sheetId: null, resolved: false };
  // Numbered as the sheet numbers its views (`sheetViewports`): live views, in the sheet's order.
  const placed = (index.viewportsBySheet.get(sheet.id) ?? []).flatMap((v) => {
    const pv = model.elements[v.viewId];
    return pv?.kind === "view" && !pv.deleted ? [pv.id] : [];
  });
  placed.sort((a, b) => sheet.viewIds.indexOf(a) - sheet.viewIds.indexOf(b));
  const number = placed.indexOf(view.id) + 1;
  return { top: spec.label ?? String(number), bottom: sheet.number, viewName: view.name.toUpperCase(), sheetId: sheet.id, resolved: true };
}

/** Paper mm — NCS / Revit 1/2" Ø callout & section bubble (12.7 mm), 7/16" Ø elevation bubble (11 mm). */
export const HEAD_RADIUS_MM = 6.35;
export const ELEV_RADIUS_MM = 5.5;
const HEAD_TEXT_MM = 2.1;
const NAME_TEXT_MM = 2.0;
const CALLOUT_CORNER_MM = 2.5;
const CALLOUT_DASH: readonly number[] = [4.5, 2];
const SECTION_LINE_DASH: readonly number[] = [6, 2, 1.5, 2];
const CIRCLE_SEGMENTS = 32;

function circlePoints(center: Vec2, r: number, n = CIRCLE_SEGMENTS): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    pts.push({ x: center.x + r * Math.cos(a), y: center.y + r * Math.sin(a) });
  }
  return pts;
}

/** Fit text cleanly inside a circle of radius `r` so sheet numbers like "M-401" or "FP-101" never touch the border. */
function fitBubbleText(text: string, r: number): number {
  const maxWidth = r * 1.55;
  const estWidth = Math.max(1, text.length) * 0.62 * HEAD_TEXT_MM;
  return estWidth <= maxWidth ? HEAD_TEXT_MM : Math.max(1.35, HEAD_TEXT_MM * (maxWidth / estWidth));
}

/** Draw an opaque white-masked split circle bubble (detail# / sheet#) at `head` in paper mm. */
function drawSplitBubble(head: Vec2, r: number, live: CalloutHead, prims: Primitive[]): void {
  const ring = circlePoints(head, r);
  // White mask prevents model lines, cut lines, or filled pointer wedges from bleeding through the bubble.
  prims.push({ kind: "fill", points: ring, grey: 1 });
  prims.push({ kind: "circle", at: head, r, pen: "medium" });
  prims.push({ kind: "line", a: { x: head.x - r, y: head.y }, b: { x: head.x + r, y: head.y }, pen: "thin" });
  const topSize = fitBubbleText(live.top, r);
  const botSize = fitBubbleText(live.bottom, r);
  // Paper y is down; text `at.y` is baseline. Center each line vertically inside its semicircle.
  prims.push({ kind: "text", at: { x: head.x, y: head.y - 1.2 }, text: live.top, size: topSize, anchor: "middle", bold: true });
  prims.push({ kind: "text", at: { x: head.x, y: head.y + 1.0 + botSize * 0.9 }, text: live.bottom, size: botSize, anchor: "middle" });
}

/**
 * Draw a solid black Revit/NCS 90° tangent pointer wedge on the `look` side of
 * a circle of radius `r` centered at `head`. Draw BEFORE `drawSplitBubble` so
 * the white-masked circle carves a razor-sharp crescent arrowhead.
 */
function drawTangentPointer(head: Vec2, r: number, look: Vec2, prims: Primitive[]): void {
  const side = { x: -look.y, y: look.x };
  const s = r * Math.SQRT1_2;
  const tip = { x: head.x + look.x * (r * Math.SQRT2), y: head.y + look.y * (r * Math.SQRT2) };
  // Extend slightly behind the tangent chord so the white circle mask clips the inner edge cleanly with zero hairline gap.
  const backA = { x: head.x + side.x * r, y: head.y + side.y * r };
  const backB = { x: head.x - side.x * r, y: head.y - side.y * r };
  const tanA = { x: head.x + look.x * s + side.x * s, y: head.y + look.y * s + side.y * s };
  const tanB = { x: head.x + look.x * s - side.x * s, y: head.y + look.y * s - side.y * s };
  prims.push({ kind: "fill", points: [backA, tanA, tip, tanB, backB], grey: 0 });
}

/** Draw a Revit/NCS rounded-corner dashed rectangle in paper mm. */
function drawRoundedRect(min: Vec2, max: Vec2, radius: number, dash: readonly number[], prims: Primitive[]): Vec2[] {
  const w = max.x - min.x;
  const h = max.y - min.y;
  const r = Math.min(radius, w / 4, h / 4);
  const arcSteps = 6;
  const corners: Array<{ cx: number; cy: number; a0: number; a1: number; anchor: Vec2 }> = [
    { cx: min.x + r, cy: min.y + r, a0: Math.PI, a1: 1.5 * Math.PI, anchor: { x: min.x + r * 0.3, y: min.y + r * 0.3 } },
    { cx: max.x - r, cy: min.y + r, a0: 1.5 * Math.PI, a1: 2 * Math.PI, anchor: { x: max.x - r * 0.3, y: min.y + r * 0.3 } },
    { cx: max.x - r, cy: max.y - r, a0: 0, a1: 0.5 * Math.PI, anchor: { x: max.x - r * 0.3, y: max.y - r * 0.3 } },
    { cx: min.x + r, cy: max.y - r, a0: 0.5 * Math.PI, a1: Math.PI, anchor: { x: min.x + r * 0.3, y: max.y - r * 0.3 } },
  ];
  // Straight sides (dashed)
  prims.push({ kind: "line", a: { x: min.x + r, y: min.y }, b: { x: max.x - r, y: min.y }, pen: "medium", dash });
  prims.push({ kind: "line", a: { x: max.x, y: min.y + r }, b: { x: max.x, y: max.y - r }, pen: "medium", dash });
  prims.push({ kind: "line", a: { x: max.x - r, y: max.y }, b: { x: min.x + r, y: max.y }, pen: "medium", dash });
  prims.push({ kind: "line", a: { x: min.x, y: max.y - r }, b: { x: min.x, y: min.y + r }, pen: "medium", dash });
  // Smooth solid corner fillets (Revit callout style)
  for (const c of corners) {
    for (let i = 0; i < arcSteps; i++) {
      const t0 = c.a0 + ((c.a1 - c.a0) * i) / arcSteps;
      const t1 = c.a0 + ((c.a1 - c.a0) * (i + 1)) / arcSteps;
      prims.push({
        kind: "line",
        a: { x: c.cx + r * Math.cos(t0), y: c.cy + r * Math.sin(t0) },
        b: { x: c.cx + r * Math.cos(t1), y: c.cy + r * Math.sin(t1) },
        pen: "medium",
      });
    }
  }
  return corners.map((c) => c.anchor);
}

/**
 * Draw a Revit/NCS rounded-corner dashed closed polygon in paper mm.
 * Every corner gets a smooth solid tangent fillet (clamped to 1/3 of each
 * adjacent edge so short notches never invert) with dashed straight sides
 * between fillets. Returns the corner anchor points for the callout leader.
 */
function drawRoundedPolygon(pts: readonly Vec2[], radius: number, dash: readonly number[], prims: Primitive[]): Vec2[] {
  const n = pts.length;
  if (n < 3) return [];
  const arcSteps = 5;
  const starts: Vec2[] = [];
  const ends: Vec2[] = [];
  const anchors: Vec2[] = [];

  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]!;
    const curr = pts[i]!;
    const next = pts[(i + 1) % n]!;
    const vx1 = prev.x - curr.x;
    const vy1 = prev.y - curr.y;
    const vx2 = next.x - curr.x;
    const vy2 = next.y - curr.y;
    const len1 = Math.hypot(vx1, vy1);
    const len2 = Math.hypot(vx2, vy2);
    if (len1 < 1e-3 || len2 < 1e-3) {
      starts.push(curr);
      ends.push(curr);
      anchors.push(curr);
      continue;
    }
    const u1 = { x: vx1 / len1, y: vy1 / len1 };
    const u2 = { x: vx2 / len2, y: vy2 / len2 };
    const dot = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
    const angle = Math.acos(dot);
    // Nearly collinear or hairpin: keep sharp corner cleanly.
    if (angle < 0.15 || angle > Math.PI - 0.15) {
      starts.push(curr);
      ends.push(curr);
      anchors.push(curr);
      continue;
    }
    const halfTan = Math.tan(angle / 2);
    const maxTrim = Math.min(len1 / 3, len2 / 3);
    const trim = Math.min(radius / halfTan, maxTrim);
    const r = trim * halfTan;
    const pIn = { x: curr.x + u1.x * trim, y: curr.y + u1.y * trim };
    const pOut = { x: curr.x + u2.x * trim, y: curr.y + u2.y * trim };
    starts.push(pIn);
    ends.push(pOut);

    // Bisector points from vertex to fillet center at distance r / sin(angle / 2).
    const bx = u1.x + u2.x;
    const by = u1.y + u2.y;
    const bLen = Math.hypot(bx, by) || 1;
    const dist = r / Math.sin(angle / 2);
    const cx = curr.x + (bx / bLen) * dist;
    const cy = curr.y + (by / bLen) * dist;
    const a0 = Math.atan2(pIn.y - cy, pIn.x - cx);
    let a1 = Math.atan2(pOut.y - cy, pOut.x - cx);
    let delta = a1 - a0;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    for (let s = 0; s < arcSteps; s++) {
      const t0 = a0 + (delta * s) / arcSteps;
      const t1 = a0 + (delta * (s + 1)) / arcSteps;
      prims.push({
        kind: "line",
        a: { x: cx + r * Math.cos(t0), y: cy + r * Math.sin(t0) },
        b: { x: cx + r * Math.cos(t1), y: cy + r * Math.sin(t1) },
        pen: "medium",
      });
    }
    const midA = a0 + delta / 2;
    anchors.push({ x: cx + r * Math.cos(midA), y: cy + r * Math.sin(midA) });
  }

  // Straight dashed edges between adjacent fillets
  for (let i = 0; i < n; i++) {
    const a = ends[i]!;
    const b = starts[(i + 1) % n]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) > 0.1) {
      prims.push({ kind: "line", a, b, pen: "medium", dash });
    }
  }
  return anchors;
}

/** Resolved closed boundary polygon of a callout in owner model mm (custom P-line boundary when set, else 4 rectangle corners). */
export function calloutBoundaryPolygon(item: Pick<DrawingItem, "shape" | "points" | "callout">): Vec2[] | null {
  if (item.shape !== "callout") return null;
  if (item.callout?.boundary && item.callout.boundary.length >= 3) {
    return item.callout.boundary.map((q) => ({ x: q.x, y: q.y }));
  }
  const [a, b] = item.points;
  if (!a || !b) return null;
  const min = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) };
  const max = { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) };
  return [
    min,
    { x: max.x, y: min.y },
    max,
    { x: min.x, y: max.y },
  ];
}

/**
 * Atomic command list to update a callout's boundary (rectangular OR custom
 * L-shape / P-line polygon) and optionally sync its referenced enlarged plan
 * view's crop box and polygonal crop region in lockstep (Revit behavior).
 */
export function calloutSyncCommands(
  model: Pick<ModelState, "elements">,
  item: DrawingItem,
  nextBoundary: readonly Vec2[],
  nextHead?: Vec2,
  opts?: { readonly syncViewCrop?: boolean },
): ViewCommand[] | string {
  const spec = item.callout;
  if (item.shape !== "callout" || !spec) return "Selected item is not a callout.";
  const cleaned = cleanPolygon(nextBoundary, 0.5).map((q) => ({ x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10 }));
  const bounds = polygonBounds(cleaned);
  if (cleaned.length < 3 || !bounds || bounds.max.x - bounds.min.x < 25.4 || bounds.max.y - bounds.min.y < 25.4) {
    return "Callout boundary must span at least 1 in each way with at least three corners.";
  }
  const head = nextHead ? { x: Math.round(nextHead.x * 10) / 10, y: Math.round(nextHead.y * 10) / 10 } : (item.points[2] ?? { x: bounds.min.x, y: bounds.max.y });
  const isRect = isAxisAlignedRectPolygon(cleaned, 1.0);
  const { boundary: _oldBoundary, ...specBase } = spec;
  const nextCallout: CalloutSpec = isRect ? specBase : { ...specBase, boundary: cleaned };
  const commands: ViewCommand[] = [
    {
      type: "update_drawing_item",
      itemId: item.id,
      points: [bounds.min, bounds.max, head],
      callout: nextCallout,
    },
  ];
  if (opts?.syncViewCrop !== false) {
    const target = model.elements[spec.viewId];
    if (target?.kind === "view" && !target.deleted && (target.viewType === "floor_plan" || target.viewType === "ceiling_plan")) {
      commands.push({
        type: "set_view_crop",
        viewId: target.id,
        crop: { min: bounds.min, max: bounds.max },
        cropPolygon: isRect ? null : cleaned,
        cropView: true,
        keepViewportCenter: true,
      });
    }
  }
  return commands;
}

/**
 * Smart callout leader anchor on a closed boundary polygon (paper mm): picks the
 * closest point along any boundary edge (snapping cleanly to edge midpoints when
 * the head is near the middle of an edge, or corners/fillets when near a corner).
 */
export function calloutLeaderAnchor(boundary: readonly Vec2[], head: Vec2, cornerAnchors?: readonly Vec2[]): Vec2 | null {
  if (boundary.length === 0) return null;
  let bestPt: Vec2 | null = null;
  let bestDist = Infinity;
  const n = boundary.length;
  for (let i = 0; i < n; i++) {
    const a = boundary[i]!;
    const b = boundary[(i + 1) % n]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-6) continue;
    let t = Math.max(0, Math.min(1, ((head.x - a.x) * dx + (head.y - a.y) * dy) / len2));
    // Gently prefer the exact midpoint when the projection is near the middle of an edge.
    if (Math.abs(t - 0.5) < 0.16) t = 0.5;
    const q = { x: a.x + dx * t, y: a.y + dy * t };
    const dist = Math.hypot(q.x - head.x, q.y - head.y);
    if (dist < bestDist) {
      bestDist = dist;
      bestPt = q;
    }
  }
  if (cornerAnchors) {
    for (const c of cornerAnchors) {
      const dist = Math.hypot(c.x - head.x, c.y - head.y);
      if (dist <= bestDist + 0.5) {
        bestDist = dist;
        bestPt = c;
      }
    }
  }
  return bestPt ?? boundary[0]!;
}

/** Draw a callout: rounded dashed box or custom P-line polygon, leader from smart edge/corner anchor to the split head bubble, and optional view name. */
export function drawCallout(model: Pick<ModelState, "elements" | "connections">, item: DrawingItem, toPaper: (p: Vec2) => Vec2, prims: Primitive[]): boolean {
  const spec = item.callout;
  const [a, b, h] = item.points;
  if (!spec || !a || !b || !h) return false;
  const head = toPaper(h);
  let anchors: Vec2[];
  let boundaryPaper: Vec2[];
  if (spec.boundary && spec.boundary.length >= 3) {
    boundaryPaper = spec.boundary.map(toPaper);
    anchors = drawRoundedPolygon(boundaryPaper, CALLOUT_CORNER_MM, CALLOUT_DASH, prims);
  } else {
    const p = toPaper(a);
    const q = toPaper(b);
    const min = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) };
    const max = { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) };
    boundaryPaper = [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }];
    anchors = drawRoundedRect(min, max, CALLOUT_CORNER_MM, CALLOUT_DASH, prims);
  }
  if (anchors.length === 0) return false;
  const anchorPt = calloutLeaderAnchor(boundaryPaper, head, anchors) ?? anchors[0]!;
  const d = Math.hypot(anchorPt.x - head.x, anchorPt.y - head.y);
  if (d > HEAD_RADIUS_MM) {
    const t = HEAD_RADIUS_MM / d;
    prims.push({ kind: "line", a: anchorPt, b: { x: head.x + (anchorPt.x - head.x) * t, y: head.y + (anchorPt.y - head.y) * t }, pen: "thin" });
  }
  const live = calloutHead(model, spec);
  drawSplitBubble(head, HEAD_RADIUS_MM, live, prims);
  if (spec.showLabel !== false) {
    const name = live.viewName ? (live.resolved ? live.viewName : `${live.viewName} (NOT ON A SHEET)`) : "VIEW REMOVED";
    prims.push({ kind: "text", at: { x: head.x + HEAD_RADIUS_MM + 2, y: head.y + NAME_TEXT_MM * 0.35 }, text: name, size: NAME_TEXT_MM, anchor: "start", mask: true });
  }
  return true;
}

export interface ModelClipBounds {
  readonly min: Vec2;
  readonly max: Vec2;
}

/** Section cut marks may extend past the model crop only when the annotation crop is active. */
export function planReferenceClip(view: ViewElement, window: ModelClipBounds, scale: number): { bounds: ModelClipBounds | undefined; annotationPad: number } {
  const annotationPad = view.props?.annotationCrop
    ? (view.props.annotationCropOffsetMm ?? DEFAULT_ANNOTATION_CROP_OFFSET_MM) * scale
    : 0;
  const bounds = view.props?.cropView !== false
    ? { min: { x: window.min.x - annotationPad, y: window.min.y - annotationPad }, max: { x: window.max.x + annotationPad, y: window.max.y + annotationPad } }
    : undefined;
  return { bounds, annotationPad };
}

function pointInRect(p: Vec2, r: ModelClipBounds, eps = 1e-3): boolean {
  return p.x >= r.min.x - eps && p.x <= r.max.x + eps && p.y >= r.min.y - eps && p.y <= r.max.y + eps;
}

/** Liang-Barsky clip of segment (a, b) against axis-aligned rectangle `r`. */
function clipSegmentToRect(a: Vec2, b: Vec2, r: ModelClipBounds): { a: Vec2; b: Vec2; startInside: boolean; endInside: boolean } | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, a.x - r.min.x],
    [dx, r.max.x - a.x],
    [-dy, a.y - r.min.y],
    [dy, r.max.y - a.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return null;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return {
    a: { x: a.x + t0 * dx, y: a.y + t0 * dy },
    b: { x: a.x + t1 * dx, y: a.y + t1 * dy },
    startInside: t0 <= 1e-6,
    endInside: t1 >= 1 - 1e-6,
  };
}

/** Effective annotative start & end points of a section mark (applying independent `headExtMm` / `tailExtMm` extensions). */
export function sectionMarkEndpoints(cut: NonNullable<ViewElement["props"]>["section"]): { readonly start: Vec2; readonly end: Vec2 } | null {
  if (!cut) return null;
  const dx = cut.end.x - cut.start.x;
  const dy = cut.end.y - cut.start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return null;
  const ux = dx / len;
  const uy = dy / len;
  const headExt = cut.headExtMm ?? 0;
  const tailExt = cut.tailExtMm ?? 0;
  return {
    start: { x: cut.start.x - ux * headExt, y: cut.start.y - uy * headExt },
    end: { x: cut.end.x + ux * tailExt, y: cut.end.y + uy * tailExt },
  };
}

interface SectionLinework {
  readonly drawStart: Vec2;
  readonly p0: Vec2;
  readonly p1: Vec2;
  readonly ax: Vec2;
  readonly showHead: boolean;
  readonly showTail: boolean;
  readonly segments: ReadonlyArray<{ readonly a: Vec2; readonly b: Vec2; readonly dashed: boolean }>;
}

const SECTION_TAIL_WIDTH_MM = 1.1;
const SECTION_TAIL_LENGTH_MM = 5.5;
const SECTION_TAIL_LEAD_IN_MM = 2.5;

/** The visible cut strokes, shared by drawing and automatic tag placement. */
export function sectionMarkLinework(cut: NonNullable<ViewElement["props"]>["section"], toPaper: (p: Vec2) => Vec2, clipBounds?: ModelClipBounds): SectionLinework | null {
  const endpoints = sectionMarkEndpoints(cut);
  if (!cut || !endpoints) return null;
  let drawStart = endpoints.start;
  let drawEnd = endpoints.end;
  let showHead = true;
  let showTail = true;
  if (clipBounds) {
    const clipped = clipSegmentToRect(endpoints.start, endpoints.end, clipBounds);
    if (!clipped) return null;
    drawStart = clipped.a;
    drawEnd = clipped.b;
    showHead = clipped.startInside;
    showTail = clipped.endInside;
  }
  const p0 = toPaper(drawStart);
  const p1 = toPaper(drawEnd);
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return null;
  const ax = { x: dx / len, y: dy / len };
  const leadIn = SECTION_TAIL_LEAD_IN_MM;
  const joinTail = showTail && len > leadIn + SECTION_TAIL_WIDTH_MM;
  const cutEnd = joinTail ? { x: p1.x - ax.x * leadIn, y: p1.y - ax.y * leadIn } : p1;
  const segments: Array<SectionLinework["segments"][number]> = [];
  if (cut.splitGap && showHead && showTail && len > 28) {
    // Broken section line: end stubs only, with the centre of the plan left clear.
    const stub = Math.min(14, len * 0.22);
    segments.push({ a: p0, b: { x: p0.x + ax.x * stub, y: p0.y + ax.y * stub }, dashed: true });
    segments.push({ a: { x: cutEnd.x - ax.x * stub, y: cutEnd.y - ax.y * stub }, b: cutEnd, dashed: true });
  } else {
    segments.push({ a: p0, b: cutEnd, dashed: true });
  }
  if (joinTail) segments.push({ a: cutEnd, b: p1, dashed: false });
  return { drawStart, p0, p1, ax, showHead, showTail, segments };
}

/**
 * Draw a live Revit/NCS section cut mark on a plan: dashed cut line (or split
 * head/tail stubs when `splitGap` is set), solid black 45° tangent pointer head
 * with white-masked split bubble reading live detail#/sheet# at start, and
 * solid black tail flag at end. When `clipBounds` is provided, clips the cut
 * line to the crop region and suppresses endpoints outside that region.
 */
export function drawSectionMark(
  model: Pick<ModelState, "elements" | "connections">,
  view: ViewElement,
  toPaper: (p: Vec2) => Vec2,
  prims: Primitive[],
  clipBounds?: ModelClipBounds,
): boolean {
  const cut = view.props?.section;
  const linework = sectionMarkLinework(cut, toPaper, clipBounds);
  if (!cut || !linework) return false;
  const { drawStart, p0, p1, ax, showHead, showTail, segments } = linework;
  const modelDx = cut.end.x - cut.start.x;
  const modelDy = cut.end.y - cut.start.y;
  const modelLen = Math.hypot(modelDx, modelDy) || 1;
  const lookModel = { x: -(modelDy / modelLen) * cut.direction, y: (modelDx / modelLen) * cut.direction };
  const pLook = toPaper({ x: drawStart.x + lookModel.x * 1000, y: drawStart.y + lookModel.y * 1000 });
  const lx = pLook.x - p0.x;
  const ly = pLook.y - p0.y;
  const lLen = Math.hypot(lx, ly) || 1;
  const look = { x: lx / lLen, y: ly / lLen };

  for (const { a, b, dashed } of segments) prims.push({ kind: "line", a, b, pen: "medium", ...(dashed ? { dash: SECTION_LINE_DASH } : {}) });

  // Head bubble sits tangent to p0 along -axis with solid black pointer wedge on the look side.
  if (showHead) {
    const r = HEAD_RADIUS_MM;
    const head = { x: p0.x - ax.x * r, y: p0.y - ax.y * r };
    const live = calloutHead(model, { viewId: view.id });
    drawTangentPointer(head, r, look, prims);
    drawSplitBubble(head, r, live, prims);
  }

  // Sleek modern Revit/NCS section tail: solid black vertical bar flush with the bottom of the 0.35 mm cut line.
  if (showTail) {
    const halfStroke = 0.175;
    const tailWidth = SECTION_TAIL_WIDTH_MM;
    const tailLen = SECTION_TAIL_LENGTH_MM;
    prims.push({
      kind: "fill",
      points: [
        { x: p1.x - look.x * halfStroke, y: p1.y - look.y * halfStroke },
        { x: p1.x + ax.x * tailWidth - look.x * halfStroke, y: p1.y + ax.y * tailWidth - look.y * halfStroke },
        { x: p1.x + ax.x * tailWidth + look.x * tailLen, y: p1.y + ax.y * tailWidth + look.y * tailLen },
        { x: p1.x + look.x * tailLen, y: p1.y + look.y * tailLen },
      ],
      grey: 0,
    });
  }
  return true;
}

/** Paper-mm center of an elevation marker's split bubble (single source of truth for drawing and interactive link hitboxes). */
export function elevationMarkCenter(
  cut: NonNullable<ViewElement["props"]>["section"],
  toPaper: (p: Vec2) => Vec2,
): { readonly head: Vec2; readonly look: Vec2; readonly midModel: Vec2 } | null {
  if (!cut) return null;
  const midModel = { x: (cut.start.x + cut.end.x) / 2, y: (cut.start.y + cut.end.y) / 2 };
  const modelDx = cut.end.x - cut.start.x;
  const modelDy = cut.end.y - cut.start.y;
  const modelLen = Math.hypot(modelDx, modelDy);
  if (modelLen < 1e-3) return null;
  const lookModel = { x: -(modelDy / modelLen) * cut.direction, y: (modelDx / modelLen) * cut.direction };
  const pMid = toPaper(midModel);
  const pLook = toPaper({ x: midModel.x + lookModel.x * 1000, y: midModel.y + lookModel.y * 1000 });
  const lx = pLook.x - pMid.x;
  const ly = pLook.y - pMid.y;
  const lLen = Math.hypot(lx, ly) || 1;
  const look = { x: lx / lLen, y: ly / lLen };
  const head = { x: pMid.x - look.x * (ELEV_RADIUS_MM * Math.SQRT2), y: pMid.y - look.y * (ELEV_RADIUS_MM * Math.SQRT2) };
  return { head, look, midModel };
}

/**
 * Draw a live Revit/NCS elevation marker on a plan: solid black 90° tangent
 * pointer aimed along the look direction with a white-masked split bubble
 * reading live detail#/sheet#.
 */
export function drawElevationMark(
  model: Pick<ModelState, "elements" | "connections">,
  view: ViewElement,
  toPaper: (p: Vec2) => Vec2,
  prims: Primitive[],
  clipBounds?: ModelClipBounds,
): boolean {
  const geo = elevationMarkCenter(view.props?.section, toPaper);
  if (!geo) return false;
  if (clipBounds && !pointInRect(geo.midModel, clipBounds)) return false;
  const live = calloutHead(model, { viewId: view.id });
  drawTangentPointer(geo.head, ELEV_RADIUS_MM, geo.look, prims);
  drawSplitBubble(geo.head, ELEV_RADIUS_MM, live, prims);
  return true;
}

function sameViewFloor(model: Pick<ModelState, "elements">, planView: ViewElement, verticalView: ViewElement): boolean {
  const planLevel = planView.props?.level;
  const vertLevel = verticalView.props?.level;
  if (!planLevel || !vertLevel) return true;
  const planNames = viewLevelNames(model, planLevel, planView.props?.levelElevationMm);
  const vertNames = viewLevelNames(model, vertLevel, verticalView.props?.levelElevationMm);
  if (!planNames || !vertNames) return true;
  for (const n of planNames) {
    if (vertNames.has(n)) return true;
  }
  const planNorm = new Set([...planNames].map(normalizeLevelName));
  for (const n of vertNames) {
    if (planNorm.has(normalizeLevelName(n))) return true;
  }
  return false;
}

/**
 * Sections and elevations whose reference marks show on a plan view: live
 * vertical views matching the plan's level (or without a level filter) whose
 * cut/view plane overlaps the plan's crop region.
 */
export function planReferenceViews(model: Pick<ModelState, "elements" | "connections">, planView: ViewElement): ViewElement[] {
  if (planView.viewType !== "floor_plan" && planView.viewType !== "ceiling_plan") return [];
  const cropOn = planView.props?.cropView !== false;
  const bounds: ModelClipBounds = { min: planView.cropMin, max: planView.cropMax };
  const defaultDisc = BUILDING_VIEW_DISCIPLINE;
  const planDisc = planView.props?.discipline ?? defaultDisc;
  const allowedByPlan = planView.props?.showReferenceDisciplines;
  const out: ViewElement[] = [];
  for (const v of documentIndex(model).views) {
    if (v.deleted || (v.viewType !== "section" && v.viewType !== "elevation")) continue;
    const cut = v.props?.section;
    if (!cut) continue;
    if (!sameViewFloor(model, planView, v)) continue;
    // Discipline reference filtering: a vertical view can scope which plan disciplines show its callout,
    // and a plan can scope which vertical view disciplines it displays.
    if (cut.showInDisciplines && cut.showInDisciplines.length > 0 && !cut.showInDisciplines.includes(planDisc)) continue;
    const viewDisc = v.props?.discipline ?? defaultDisc;
    if (allowedByPlan && !allowedByPlan.includes(viewDisc)) continue;
    if (cropOn) {
      if (v.viewType === "elevation") {
        const mid = { x: (cut.start.x + cut.end.x) / 2, y: (cut.start.y + cut.end.y) / 2 };
        if (!pointInRect(mid, bounds)) continue;
      } else if (!clipSegmentToRect(cut.start, cut.end, bounds)) {
        continue;
      }
    }
    out.push(v);
  }
  return out;
}

export interface ReferencingSheet {
  /** Sheet number where this view is called out (e.g. "M-101"). */
  readonly sheetNumber: string;
  readonly sheetId: string;
  readonly sourceViewId: string;
}

/**
 * NCS / Revit back-reference: finds the sheet that calls out `view` — first via
 * any live `callout` item pointing at it, else (for sections and elevations)
 * via a placed plan view whose reference marks include `view`. Prefers a sheet
 * other than `view`'s own sheet when called out on multiple sheets.
 */
export function referencingSheet(model: Pick<ModelState, "elements" | "connections">, view: ViewElement): ReferencingSheet | null {
  const index = documentIndex(model);
  const ownVp = index.viewportByView.get(view.id);
  const ownSheetId = ownVp?.sheetId ?? null;

  const sheetOf = (sourceViewId: string): ReferencingSheet | null => {
    const vp = index.viewportByView.get(sourceViewId);
    const sheet = vp ? model.elements[vp.sheetId] : undefined;
    if (!vp || sheet?.kind !== "sheet" || sheet.deleted) return null;
    return { sheetNumber: sheet.number, sheetId: sheet.id, sourceViewId };
  };

  let fallback: ReferencingSheet | null = null;
  // 0. Explicit configurable source view reference on a section or elevation (e.g. MEP section referring back to its MEP plan).
  const explicitSourceId = view.props?.section?.referencingViewId;
  if (explicitSourceId) {
    const explicitHit = sheetOf(explicitSourceId);
    if (explicitHit) return explicitHit;
  }
  // 1. Explicit callout pointing at this view (enlarged plans, detail callouts) via indexed drawing items.
  for (const items of index.itemsByOwner.values()) {
    for (const el of items) {
      if (el.deleted || el.shape !== "callout" || el.callout?.viewId !== view.id) continue;
      const hit = sheetOf(el.ownerId);
      if (!hit) continue;
      if (hit.sheetId !== ownSheetId) return hit;
      if (!fallback) fallback = hit;
    }
  }

  // 2. Plan reference marks (sections and elevations shown on a placed plan).
  if (view.viewType === "section" || view.viewType === "elevation") {
    for (const candidate of index.views) {
      if (candidate.deleted || (candidate.viewType !== "floor_plan" && candidate.viewType !== "ceiling_plan")) continue;
      const hit = sheetOf(candidate.id);
      if (!hit) continue;
      if (planReferenceViews(model, candidate).some((v) => v.id === view.id)) {
        if (hit.sheetId !== ownSheetId) return hit;
        if (!fallback) fallback = hit;
      }
    }
  }
  return fallback;
}

/** Paper-mm layout of a sheet viewport's title block (single source of truth for rendering, moving, resizing rule, and clicking back-reference bubbles). */
export interface ViewportTitleLayout {
  /** Start a drag at the offset that placed the title, including an automatic inset. */
  readonly titleOffsetMm: Vec2;
  readonly northArrowCenter: Vec2;
  readonly left: number;
  readonly titleY: number;
  readonly bubbleCenter: Vec2;
  readonly textX: number;
  readonly ruleStartX: number;
  readonly ruleEndX: number;
  readonly ruleY: number;
  readonly hitRect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

interface TitleFrame {
  readonly center: Vec2;
  readonly size: Vec2;
  readonly defaultTitleOffsetMm?: Vec2;
}

export function viewportTitleLayout(
  frame: TitleFrame,
  viewport: { readonly titleOffsetMm?: Vec2; readonly northArrowOffsetMm?: Vec2; readonly titleRuleMm?: number; readonly title?: ViewportTitle },
  viewName: string,
  hasBackRef: boolean,
): ViewportTitleLayout {
  const shown = viewportTitleShows(viewport.title);
  const bubble = hasBackRef && shown.number;
  const shownName = shown.name ? viewName : "";
  const titleOffsetMm = viewport.titleOffsetMm ?? frame.defaultTitleOffsetMm ?? { x: 0, y: 0 };
  const left = frame.center.x - frame.size.x / 2 + titleOffsetMm.x;
  const titleY = frame.center.y + frame.size.y / 2 + 8 + titleOffsetMm.y;
  const ruleY = titleY + 1.5;
  const defaultRuleLen = Math.min(frame.size.x, 120);
  const bubbleCenter = { x: left + HEAD_RADIUS_MM, y: ruleY };
  const textX = bubble ? left + HEAD_RADIUS_MM * 2 + 2.5 : left;
  const ruleStartX = bubble ? left + HEAD_RADIUS_MM * 2 : left;
  const autoRuleEnd = bubble ? Math.max(left + defaultRuleLen, textX + Math.max(shownName.length * 2.2, 48)) : Math.max(left + defaultRuleLen, left + Math.max((shownName.length + 3) * 2.2, 48));
  const ruleEndX = viewport.titleRuleMm !== undefined ? ruleStartX + Math.max(20, viewport.titleRuleMm) : autoRuleEnd;
  const hitTop = bubble ? ruleY - HEAD_RADIUS_MM - 1 : titleY - 4.5;
  const hitBot = bubble ? ruleY + HEAD_RADIUS_MM + 1 : shown.scale ? titleY + 7.5 : ruleY + 2;
  return {
    titleOffsetMm,
    // Leave room for the N above the arrow regardless of the plan's rotation.
    northArrowCenter: {
      x: ruleEndX + NORTH_ARROW_RADIUS_MM + 8 + (viewport.northArrowOffsetMm?.x ?? 0),
      y: titleY + 7 + (viewport.northArrowOffsetMm?.y ?? 0),
    },
    left,
    titleY,
    bubbleCenter,
    textX,
    ruleStartX,
    ruleEndX,
    ruleY,
    hitRect: { x: left - 1.5, y: hitTop, w: Math.max(24, ruleEndX - left + 3), h: hitBot - hitTop },
  };
}

/** Paper-mm center of a sheet viewport's back-referenced title bubble (single source of truth for sheet rendering and click navigation). */
export function viewTitleBubbleCenter(
  frame: TitleFrame,
  titleOffsetMm?: Vec2,
): Vec2 {
  return viewportTitleLayout(frame, { titleOffsetMm }, "", true).bubbleCenter;
}

/** Paper-mm geometry for a structural grid line and its Revit circular end bubbles (single source of truth for plan rendering and bubble drag grips). */
export const GRID_BUBBLE_RADIUS_MM = 4.2;

export interface GridBubbleGeometry {
  /** Visible dashed shaft and its hit target. pA and pB retain the full datum for dimensions. */
  readonly shaft: { readonly a: Vec2; readonly b: Vec2 };
  readonly hasJog: boolean;
  /** Both ends deliberately placed, including explicit zero. */
  readonly pairedOffsetMm?: number;
  readonly pA: Vec2;
  readonly pB: Vec2;
  readonly bubbleA: Vec2;
  readonly bubbleB: Vec2;
  readonly hasBubbleB: boolean;
  readonly radius: number;
}

export function gridBubbleEndpoints(
  start: Vec2,
  end: Vec2,
  scale: number,
  boundsMin: Vec2,
  boundsMax: Vec2,
  toPaper: (p: Vec2) => Vec2,
  offsetMm?: number,
): GridBubbleGeometry | null {
  const gdx = end.x - start.x;
  const gdy = end.y - start.y;
  const glen = Math.hypot(gdx, gdy);
  if (glen < 1) return null;
  const ux = gdx / glen;
  const uy = gdy / glen;
  const ext = 7 * scale;
  const pad = 22 * scale;
  const gA = { x: start.x - ux * ext, y: start.y - uy * ext };
  const gB = { x: end.x + ux * ext, y: end.y + uy * ext };
  const clipped = clipSegmentToRect(gA, gB, {
    min: { x: boundsMin.x - pad, y: boundsMin.y - pad },
    max: { x: boundsMax.x + pad, y: boundsMax.y + pad },
  });
  if (!clipped) return null;
  const pA = toPaper(clipped.a);
  const pB = toPaper(clipped.b);
  const pdx = pB.x - pA.x;
  const pdy = pB.y - pA.y;
  const plen = Math.hypot(pdx, pdy) || 1;
  const pax = pdx / plen;
  const pay = pdy / plen;
  const r = GRID_BUBBLE_RADIUS_MM;
  const hasBubbleB = plen > 65;
  const paired = typeof offsetMm === "number" && Number.isFinite(offsetMm);
  const shift = paired ? offsetMm : 0;
  // The jog stays in the last 5 paper mm of the 7 mm extension.
  const inset = Math.min(5, plen / 3);
  const dx = -pay * shift;
  const dy = pax * shift;
  return {
    pA,
    pB,
    ...(paired ? { pairedOffsetMm: shift } : {}),
    hasJog: shift !== 0,
    shaft: shift ? {
      a: { x: pA.x + pax * inset, y: pA.y + pay * inset },
      b: hasBubbleB ? { x: pB.x - pax * inset, y: pB.y - pay * inset } : pB,
    } : { a: pA, b: pB },
    bubbleA: { x: pA.x - pax * r + dx, y: pA.y - pay * r + dy },
    bubbleB: { x: pB.x + pax * r + (hasBubbleB ? dx : 0), y: pB.y + pay * r + (hasBubbleB ? dy : 0) },
    hasBubbleB,
    radius: r,
  };
}

/**
 * Draw an NCS / Revit back-referenced view title bubble at `center` (paper mm):
 * top half = this viewport's detail number, bottom half = referencing sheet number.
 */
export function drawViewTitleBubble(center: Vec2, detailNumber: string, refSheetNumber: string, prims: Primitive[]): number {
  drawSplitBubble(center, HEAD_RADIUS_MM, { top: detailNumber, bottom: refSheetNumber, viewName: "", sheetId: null, resolved: true }, prims);
  return HEAD_RADIUS_MM;
}

export interface EnlargedPlanCommandInput {
  readonly parentViewId: string;
  readonly viewId: string;
  readonly calloutId: string;
  readonly name: string;
  /** Callout rectangle in model mm (also becomes the enlarged plan's crop box; optional when `polygon` is supplied). */
  readonly box?: { readonly min: Vec2; readonly max: Vec2 };
  /** Optional custom closed polygon boundary (L-shape / P-line in model mm, >= 3 vertices); sets both the callout outline and the enlarged plan's polygonal crop region. */
  readonly polygon?: readonly Vec2[];
  /** Enlarged scale ratio (e.g. 48 = 1/4"=1'-0", 24 = 1/2"=1'-0"). Defaults to 24 if parent is <= 48, else 48. */
  readonly scale?: number;
  /** Optional head label overriding the automatic detail number. */
  readonly label?: string;
  /** Optional callout head bubble position in model mm; defaults just outside the upper-left corner. */
  readonly head?: Vec2;
  /** Optional discipline override; defaults to the parent plan's discipline. */
  readonly discipline?: ViewProps["discipline"];
  /** Optional cut height override in mm; defaults to the parent plan's cut height. */
  readonly cutHeightMm?: number;
}

/**
 * Revit-style enlarged plan creation as one atomic step list: creates a
 * cropped plan view on the same level at enlarged scale (inheriting the parent
 * plan's discipline and display settings, with rectangular OR custom polygonal
 * L-shape / P-line crop) and places a live parametric callout bubble on the
 * parent plan pointing to it.
 */
export function enlargedPlanCommands(model: Pick<ModelState, "elements">, input: EnlargedPlanCommandInput): ViewCommand[] | string {
  const parent = model.elements[input.parentViewId];
  if (!parent || parent.kind !== "view" || parent.deleted) return `Parent view ${input.parentViewId} does not exist.`;
  if (parent.viewType !== "floor_plan" && parent.viewType !== "ceiling_plan") {
    return `"${parent.name}" is a ${parent.viewType.replace("_", " ")}; enlarged plans are created from a floor plan or ceiling plan.`;
  }
  const cleanedPoly = input.polygon ? cleanPolygon(input.polygon, 0.5).map((q) => ({ x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10 })) : null;
  const useCustomPoly = cleanedPoly !== null && cleanedPoly.length >= 3 && !isAxisAlignedRectPolygon(cleanedPoly, 1.0);
  const polyBounds = cleanedPoly ? polygonBounds(cleanedPoly) : null;
  const rawBox = input.box ?? polyBounds;
  if (!rawBox) return "Give either a box or a polygon of at least three corners for the enlarged plan.";
  const min = { x: Math.min(rawBox.min.x, rawBox.max.x), y: Math.min(rawBox.min.y, rawBox.max.y) };
  const max = { x: Math.max(rawBox.min.x, rawBox.max.x), y: Math.max(rawBox.min.y, rawBox.max.y) };
  if (max.x - min.x < 25.4 || max.y - min.y < 25.4) return "The enlarged plan box needs a width and height of at least 1 in.";
  const parentProps = parent.props ?? {};
  const parentScale = parentProps.scale ?? 96;
  const scale = input.scale ?? (parentScale <= 48 ? 24 : 48);
  const headOffset = 8 * parentScale;
  const head = input.head ?? { x: min.x - headOffset, y: max.y + headOffset };
  type CreateViewProps = NonNullable<Extract<ViewCommand, { type: "create_view" }>["props"]>;
  const props: CreateViewProps = {
    ...(parentProps.level ? { level: parentProps.level } : {}),
    ...(parentProps.levelElevationMm !== undefined ? { levelElevationMm: parentProps.levelElevationMm } : {}),
    scale,
    ...(input.discipline !== undefined ? { discipline: input.discipline } : parentProps.discipline ? { discipline: parentProps.discipline } : {}),
    ...(input.cutHeightMm !== undefined ? { cutHeightMm: input.cutHeightMm } : parentProps.cutHeightMm !== undefined ? { cutHeightMm: parentProps.cutHeightMm } : {}),
    ...(parentProps.viewDepthMm !== undefined ? { viewDepthMm: parentProps.viewDepthMm } : {}),
    ...(parentProps.viewBottomMm !== undefined ? { viewBottomMm: parentProps.viewBottomMm } : {}),
    ...(parentProps.viewTopMm !== undefined ? { viewTopMm: parentProps.viewTopMm } : {}),
    ...(parentProps.detailLevel ? { detailLevel: parentProps.detailLevel } : {}),
    ...(parentProps.visualStyle ? { visualStyle: parentProps.visualStyle } : {}),
    ...(parentProps.showLineCodes !== undefined ? { showLineCodes: parentProps.showLineCodes } : {}),
    ...(parentProps.symbolScale !== undefined ? { symbolScale: parentProps.symbolScale } : {}),
    ...(parentProps.hiddenCategories ? { hiddenCategories: [...parentProps.hiddenCategories] } : {}),
    ...(parentProps.categoryOverrides && Object.keys(parentProps.categoryOverrides).length > 0 && categoryOverridesWritable()
      ? { categoryOverrides: { ...parentProps.categoryOverrides } as CreateViewProps["categoryOverrides"] }
      : {}),
    ...(parentProps.phaseId ? { phaseId: parentProps.phaseId } : {}),
    ...(parentProps.phaseFilterId ? { phaseFilterId: parentProps.phaseFilterId } : {}),
    ...(parentProps.groupDisplay ? { groupDisplay: { ...parentProps.groupDisplay } } : {}),
    ...(parentProps.references ? { references: { ...parentProps.references } } : {}),
    cropView: true,
    ...(useCustomPoly && cleanedPoly ? { cropPolygon: cleanedPoly } : {}),
  };
  return [
    {
      type: "create_view",
      viewId: input.viewId,
      name: input.name,
      viewType: parent.viewType,
      crop: { min, max },
      props,
    },
    {
      type: "add_drawing_item",
      itemId: input.calloutId,
      ownerId: parent.id,
      shape: "callout",
      points: [min, max, head],
      callout: {
        viewId: input.viewId,
        ...(input.label?.trim() ? { label: input.label.trim() } : {}),
        ...(useCustomPoly && cleanedPoly ? { boundary: cleanedPoly } : {}),
      },
    },
  ];
}
