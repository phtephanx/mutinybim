import type { NoteParagraph } from "../annotation/rich-text";
import type { DrawingItem } from "../documents";
import { asElementId, type BimElement, type ElementId, type Vec2, type ViewElement } from "../types";
import {
  diagramStroke,
  oneLineArcPoints,
  oneLineCirclePoints,
  layoutOneLine,
  ONE_LINE_TEXT_MM,
  oneLineItemsExtent,
  oneLineTextHeight,
  oneLineTextWidth,
  ovalOutline,
  type OneLineItem,
  type OneLineLayout,
  type OneLineNode,
  type OneLineSpec,
} from "../layout/one-line";
import type { DiagramDefinition, DiagramHints, DiagramSection } from "./definition";
import { DIAGRAM_GRAPH_POINT, diagramNodes, type DiagramBuildContext, type DiagramGraph, type DiagramGraphDef, type DiagramNode, type DiagramWarning } from "./graph";
import type { UnitSystem } from "../display-units";
import { activePackSet } from "../packs/scope";
import { firstPartyStoredOwner } from "../packs/first-party/manifests";
import { packNotLoadedMessage } from "../packs/set";
import { layoutRiser, riserLevels } from "./riser-layout";
import { diagramLayoutRow, type DiagramGraphLayoutResult, type DiagramLayoutResult, type DiagramLayoutRow, type DiagramPieceRef } from "../layout/diagram-layout-point";
import { isPackRefusal, type PackRefusal } from "../packs/points";

/**
 * Evaluate a live diagram: read the graph from the model, lay it out with the
 * engineer's hints, and return the drawing as drawing items that exist only
 * for this evaluation (never stored, never edited). The whole diagram is
 * derived again from the model graph every time (patent rule, US 11,423,495:
 * no per-equipment patching), and the same model and hints give the same
 * items in the same order, so the printed bytes are the same.
 */

type Elements = Readonly<Record<string, BimElement>>;

export interface DiagramNodeBox {
  /** The model element the box stands for. */
  readonly elementId: ElementId;
  readonly name: string;
  /** Drawing mm (y up), what clicking selects. */
  readonly min: Vec2;
  readonly max: Vec2;
  /** A drawn piece of pipe: every element it stands for (selecting any of them in the model lights it). Absent: equipment. */
  readonly pipe?: { readonly elementIds: readonly ElementId[] };
  /** Optional internal section id when this hit box identifies a sub-component inside a composable equipment schematic. */
  readonly sectionId?: string;
}

/** Geometry of a diagram text block's visible leader (drawing mm, y up) so editors can render draggable elbow and host-constrained anchor handles. */
export interface DiagramTextLeader {
  /** Where the leader leaves the text box. */
  readonly start: Vec2;
  /** The bend/knee point (draggable, with horizontal/vertical/45°/straight snapping). */
  readonly elbow: Vec2;
  /** Where the leader dot touches the pipe or equipment (draggable along the host geometry). */
  readonly end: Vec2;
  /** True when the engineer placed the elbow by hand. */
  readonly customElbow: boolean;
  /** True when the engineer placed the attachment point by hand. */
  readonly customAnchor: boolean;
  /** Drawn host line segments (drawing mm) the anchor dot stays snapped to for pipe/run labels. */
  readonly hostSegments?: ReadonlyArray<readonly [Vec2, Vec2]>;
  /** Drawn host bounding box perimeter (drawing mm) the anchor dot stays snapped to for equipment/node labels. */
  readonly hostBox?: { readonly min: Vec2; readonly max: Vec2 };
}

/** A block of diagram text a person can drag (and an agent can move by its key), with where it is drawn now. */
export interface DiagramTextBox {
  /** Stable across evaluations of the same model and hints: the hint key (`textOffsets`). */
  readonly key: string;
  /** The model element the text describes; null for titles, level names and section labels. */
  readonly elementId: ElementId | null;
  /** Its first line, as printed. */
  readonly text: string;
  /** Drawing mm (y up). */
  readonly min: Vec2;
  readonly max: Vec2;
  /** Moved off where the layout put it. */
  readonly moved: boolean;
  /** Active leader geometry when a leader is drawn for this text block. */
  readonly leader?: DiagramTextLeader;
}

export interface DiagramEvaluation {
  readonly kind: DiagramDefinition["kind"];
  readonly items: readonly DrawingItem[];
  readonly boxes: readonly DiagramNodeBox[];
  /** Every movable block of text, in drawing order. */
  readonly texts: readonly DiagramTextBox[];
  readonly warnings: readonly DiagramWarning[];
  readonly extent: { readonly min: Vec2; readonly max: Vec2 };
  /** Equipment drawn (model elements), in drawing order. */
  readonly equipment: readonly ElementId[];
  /** Model elements the drawing read: an edit to none of them leaves it as it is. */
  readonly reads: readonly ElementId[];
}

const SECTION_PAD = 5;
const DEPTH = 2.5;

/** The graph builder for a diagram kind in the set in force, or null when no pack in it draws that kind. */
function graphDefFor(kind: string): DiagramGraphDef | null {
  const set = activePackSet();
  return set.memo("kernel.diagram_graph#table", () => new Map(set.items(DIAGRAM_GRAPH_POINT).map((d) => [d.kind, d] as const))).get(kind) ?? null;
}

const EMPTY_GRAPH: DiagramGraph = { roots: [], warnings: [], reads: [] };

/** Why a diagram kind can't be drawn here, in words. */
function missingGraphMessage(kind: string): string {
  const owner = firstPartyStoredOwner("diagram", kind);
  return owner ? packNotLoadedMessage(owner) : `No add-on in this model draws ${kind} diagrams`;
}

/** A drawn piece of pipe is easy to hit: its box is at least this far from the line on every side (drawing mm). */
const PIPE_HIT_MM = 1.2;

function toSpecNode(n: DiagramNode, showLoads = false): OneLineNode {
  const [first, ...rest] = n.lines;
  return {
    id: n.id,
    kind: n.kind,
    name: first?.text ?? n.name.toUpperCase(),
    ...(rest.length > 0 ? { ratings: rest.map((l) => l.text) } : {}),
    ...(n.ground ? { ground: true } : {}),
    ...(n.mainBreaker ? { main: { device: "breaker" as const } } : {}),
    ...(n.feed
      ? {
          feeder: {
            device: n.feed.device,
            ...(n.feed.deviceLabel ? { device_label: n.feed.deviceLabel } : {}),
            ...(n.feed.conductors ? { conductors: n.feed.conductors } : {}),
            ...(n.feed.lengthFt !== undefined ? { length_ft: n.feed.lengthFt } : {}),
            ...(n.feed.typeMark ? { type_mark: n.feed.typeMark } : {}),
            ...(showLoads && n.feed.load ? { load: n.feed.load } : {}),
          },
        }
      : {}),
    ...(n.emergency ? { emergency: toSpecNode(n.emergency, showLoads) } : {}),
    ...(n.children.length > 0 ? { children: n.children.map((c) => toSpecNode(c, showLoads)) } : {}),
    ...(n.placeholder || n.planned ? { placeholder: true } : {}),
  };
}

const round = (p: Vec2): Vec2 => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
const shift = (p: Vec2, d: Vec2): Vec2 => round({ x: p.x + d.x, y: p.y + d.y });

function moveItem(item: OneLineItem, d: Vec2): OneLineItem {
  switch (item.shape) {
    case "component":
      return { ...item, at: shift(item.at, d) };
    case "line":
      return { ...item, points: [shift(item.points[0], d), shift(item.points[1], d)] };
    case "polyline":
      return { ...item, points: item.points.map((p) => shift(p, d)) };
    case "circle":
    case "arc":
      return { ...item, center: shift(item.center, d) };
    case "oval":
      return { ...item, center: shift(item.center, d) };
    case "text":
      return { ...item, at: shift(item.at, d) };
  }
}

/** Pinned equipment (and everything it feeds) moved by its pin; a jog joins it back to where its feed left the parent. */
function applyPins(layout: DiagramLayoutResult, roots: readonly DiagramNode[], pins: DiagramHints["pins"]): OneLineItem[] {
  const items = [...layout.items];
  if (!pins || !layout.ranges) return items;
  const entries = new Map(Object.entries(layout.entries ?? {}));
  const allNodes = diagramNodes({ roots });
  // Index every horizontal bus bar and all child nodes tapping it BEFORE applying pins,
  // so moving children inward shrinks the bus intelligently while moving outward expands it.
  interface BusInfo {
    readonly busIndex: number;
    readonly ownerId: string;
    readonly busY: number;
    readonly leftIs0: boolean;
    readonly origMinX: number;
    readonly origMaxX: number;
    readonly parentDropX: number;
    readonly accessoryPadLeft: number;
    readonly tapNodeIds: string[];
  }
  const busByIndex = new Map<number, BusInfo>();
  const busIndexByNode = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || it.shape !== "line" || it.weight !== "heavy") continue;
    const [p0, p1] = it.points;
    if (Math.abs(p0.y - p1.y) >= 0.2) continue;
    const origMinX = Math.min(p0.x, p1.x);
    const origMaxX = Math.max(p0.x, p1.x);
    if (origMaxX - origMinX < 10) continue;
    // Find the parent's incoming vertical stem drop onto this horizontal header (same ownerId, ends at busY).
    let parentDropX = (origMinX + origMaxX) / 2;
    for (let j = 0; j < items.length; j++) {
      const seg = items[j];
      if (!seg || seg.shape !== "line" || seg.nodeId !== it.nodeId || j === i) continue;
      const [s0, s1] = seg.points;
      if (Math.abs(s0.x - s1.x) < 0.2 && (Math.abs(s0.y - p0.y) < 0.35 || Math.abs(s1.y - p0.y) < 0.35)) {
        parentDropX = s0.x;
        break;
      }
    }
    const tapNodeIds: string[] = [];
    for (const child of allNodes) {
      if (child.id === it.nodeId) continue;
      const e = entries.get(child.id);
      if (!e) continue;
      if (Math.abs(e.y - p0.y) < 0.35 && e.x >= origMinX - 1.5 && e.x <= origMaxX + 1.5) {
        tapNodeIds.push(child.id);
        busIndexByNode.set(child.id, i);
      }
    }
    if (tapNodeIds.length === 0) continue;
    const naturalLeft = Math.min(parentDropX - 18, ...tapNodeIds.map((id) => (entries.get(id)?.x ?? parentDropX) - 8));
    const accessoryPadLeft = Math.max(0, naturalLeft - origMinX);
    busByIndex.set(i, {
      busIndex: i,
      ownerId: it.nodeId,
      busY: p0.y,
      leftIs0: p0.x <= p1.x,
      origMinX,
      origMaxX,
      parentDropX,
      accessoryPadLeft,
      tapNodeIds,
    });
  }

  const touchedBuses = new Set<number>();
  const ownerDeltaX = new Map<string, number>();

  for (const n of allNodes) {
    const pin = pins[n.id] ?? (n.elementId ? pins[n.elementId] : undefined);
    const range = layout.ranges[n.id];
    if (!pin || !range || (pin.dx === 0 && pin.dy === 0)) continue;
    const d = { x: pin.dx, y: pin.dy };
    for (let i = range[0]; i < range[1]; i++) {
      const it = items[i];
      if (it) items[i] = moveItem(it, d);
    }
    const below = new Set(diagramNodes({ roots: [n] }).map((x) => x.id));
    const entry = entries.get(n.id);
    for (const id of below) {
      const e = entries.get(id);
      if (e) entries.set(id, shift(e, d));
      ownerDeltaX.set(id, (ownerDeltaX.get(id) ?? 0) + d.x);
    }
    if (entry) {
      const movedEntry = shift(entry, d);
      const busIndex = busIndexByNode.get(n.id) ?? -1;
      if (busIndex >= 0) {
        touchedBuses.add(busIndex);
        // Only draw a clean vertical drop if moved vertically off the bus (zero horizontal Z-jog!).
        if (Math.abs(d.y) > 0.25) {
          const bus = items[busIndex] as Extract<OneLineItem, { shape: "line" }>;
          items.push({ shape: "line", points: [round({ x: movedEntry.x, y: bus.points[0].y }), movedEntry], weight: "medium", nodeId: n.id });
        }
      } else {
        const horiz = Math.abs(d.x) >= Math.abs(d.y);
        const midX = entry.x + d.x / 2;
        const midY = entry.y + d.y / 2;
        const pts = horiz
          ? [round(entry), round({ x: midX, y: entry.y }), round({ x: midX, y: entry.y + d.y }), movedEntry]
          : [round(entry), round({ x: entry.x, y: midY }), round({ x: entry.x + d.x, y: midY }), movedEntry];
        items.push({ shape: "polyline", points: pts, weight: "medium", nodeId: n.id });
      }
    }
  }

  // Recompute every touched bus bar's left/right extent from its live child taps and parent drop:
  // shrinks cleanly when children are squished inward and expands when dragged outward.
  for (const busIndex of touchedBuses) {
    const info = busByIndex.get(busIndex);
    const bus = items[busIndex];
    if (!info || !bus || bus.shape !== "line") continue;
    const busY = bus.points[0].y;
    const dropX = info.parentDropX + (ownerDeltaX.get(info.ownerId) ?? 0);
    const tapXs = info.tapNodeIds.map((id) => entries.get(id)?.x ?? dropX);
    const nextMinX = Math.min(dropX - 18, ...tapXs.map((cx) => cx - 8)) - info.accessoryPadLeft;
    const nextMaxX = Math.max(dropX + 18, ...tapXs.map((cx) => cx + 8));
    items[busIndex] = {
      ...bus,
      points: info.leftIs0
        ? [round({ x: nextMinX, y: busY }), round({ x: nextMaxX, y: busY })]
        : [round({ x: nextMaxX, y: busY }), round({ x: nextMinX, y: busY })],
    };
  }
  return items;
}

/** Bounds of the items in [start, end) whose node is in `ids` (all of them when `ids` is null), leaving out `skip`. */
function boundsOf(items: readonly OneLineItem[], start: number, end: number, ids: ReadonlySet<string> | null, skip?: ReadonlySet<number>): { min: Vec2; max: Vec2 } | null {
  const picked: OneLineItem[] = [];
  for (let i = start; i < end; i++) {
    const it = items[i];
    if (it && !skip?.has(i) && (!ids || ids.has(it.nodeId))) picked.push(it);
  }
  if (picked.length === 0) return null;
  return oneLineItemsExtent(picked);
}

/** Dashed boxes around groups: one per service that differs from what feeds it (a fire pump service), and the engineer's own. */
function sectionsFor(roots: readonly DiagramNode[], hints: DiagramHints): DiagramSection[] {
  const out: DiagramSection[] = [];
  const all = diagramNodes({ roots });
  const services = new Set(all.filter((n) => n.elementId !== null).map((n) => n.service));
  if (services.size > 1) {
    const walk = (n: DiagramNode, parentService: string | null) => {
      if (parentService !== null && n.service !== parentService && n.service !== "emergency") {
        out.push({ id: `service:${n.id}`, label: `${n.service.replace(/_/g, " ").toUpperCase()} SERVICE`, elementIds: diagramNodes({ roots: [n] }).map((x) => x.id) });
        return;
      }
      for (const c of n.children) walk(c, n.service);
    };
    for (const r of roots) walk(r, r.elementId === null ? r.service : null);
  }
  for (const s of hints.sections ?? []) out.push(s);
  return out;
}

/** Where a service box may start: below the bus (or right of it, horizontally) its feed leaves, so it never takes the parent's text. */
interface SectionCap {
  readonly entries: OneLineLayout["entries"];
  readonly orientation: "vertical" | "horizontal" | null;
}

function drawSections(items: OneLineItem[], sections: readonly DiagramSection[], layoutItems: number, ranges: OneLineLayout["ranges"], cap: SectionCap): void {
  for (const s of sections) {
    const ids = new Set(s.elementIds);
    // A service box takes each listed node's own items; the engineer's sections the same.
    const own = boundsOf(items, 0, layoutItems, ids);
    let box = own;
    for (const id of s.elementIds) {
      const r = ranges?.[id];
      const b = r ? boundsOf(items, r[0], r[1], ids) : null;
      if (b && box) box = { min: { x: Math.min(box.min.x, b.min.x), y: Math.min(box.min.y, b.min.y) }, max: { x: Math.max(box.max.x, b.max.x), y: Math.max(box.max.y, b.max.y) } };
    }
    if (!box) continue;
    let min = round({ x: box.min.x - SECTION_PAD, y: box.min.y - SECTION_PAD });
    let max = round({ x: box.max.x + SECTION_PAD, y: box.max.y + SECTION_PAD });
    const entry = s.id.startsWith("service:") ? cap.entries?.[s.id.slice("service:".length)] : undefined;
    if (entry && cap.orientation === "vertical") max = { x: max.x, y: Math.min(max.y, round({ x: 0, y: entry.y - 1.5 }).y) };
    if (entry && cap.orientation === "horizontal") min = { x: Math.max(min.x, round({ x: entry.x + 1.5, y: 0 }).x), y: min.y };
    items.push({ shape: "polyline", points: [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }, min], weight: "thin", dashed: true, nodeId: s.id });
    // The label sits in the box's bottom margin, clear of the equipment and its feeder labels.
    items.push({ shape: "text", at: round({ x: min.x + 2, y: min.y + SECTION_PAD - 0.6 }), widthMm: Math.max(30, max.x - min.x - 4), lines: [{ text: s.label.toUpperCase(), bold: true }], nodeId: s.id, role: "note" });
  }
}

/** Moved this far (drawing mm) or more, a block of text draws a leader back to where it belongs unless told not to. */
const TEXT_LEADER_MM = 6;

/** Where a line from a box's centre towards `to` leaves the box. */
function boxEdge(b: { min: Vec2; max: Vec2 }, to: Vec2): Vec2 {
  const c = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
  const d = { x: to.x - c.x, y: to.y - c.y };
  const hx = (b.max.x - b.min.x) / 2;
  const hy = (b.max.y - b.min.y) / 2;
  const t = Math.min(Math.abs(d.x) > 1e-9 ? hx / Math.abs(d.x) : Infinity, Math.abs(d.y) > 1e-9 ? hy / Math.abs(d.y) : Infinity, 1);
  return round({ x: c.x + d.x * t, y: c.y + d.y * t });
}

/**
 * The key a block of text is moved by: what it describes, its role, and its
 * place among that node's blocks of the same role. The layout emits text in a
 * fixed order, so the same model and hints always give the same keys.
 */
export function diagramTextKey(nodeId: string, role: string, ordinal: number): string {
  return `${nodeId}#${role}#${ordinal}`;
}

/** Project `p` onto the closest point on a list of host line segments (so pipe/run leader dots always stay stuck to the run). */
function snapPointToSegments(segments: ReadonlyArray<readonly [Vec2, Vec2]>, p: Vec2): Vec2 | null {
  let best: Vec2 | null = null;
  let bestD = Infinity;
  for (const [a, b] of segments) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    const q = { x: a.x + dx * t, y: a.y + dy * t };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best ? round(best) : null;
}

/** Project `p` onto the perimeter of a host bounding box (so equipment/node leader dots always stay stuck to the graphic rim). */
function snapPointToBoxPerimeter(box: { readonly min: Vec2; readonly max: Vec2 }, p: Vec2): Vec2 {
  const cx = Math.max(box.min.x, Math.min(box.max.x, p.x));
  const cy = Math.max(box.min.y, Math.min(box.max.y, p.y));
  const inside = p.x >= box.min.x && p.x <= box.max.x && p.y >= box.min.y && p.y <= box.max.y;
  if (!inside) return round({ x: cx, y: cy });
  const dL = Math.abs(p.x - box.min.x);
  const dR = Math.abs(box.max.x - p.x);
  const dB = Math.abs(p.y - box.min.y);
  const dT = Math.abs(box.max.y - p.y);
  const m = Math.min(dL, dR, dB, dT);
  if (m === dL) return round({ x: box.min.x, y: cy });
  if (m === dR) return round({ x: box.max.x, y: cy });
  if (m === dB) return round({ x: cx, y: box.min.y });
  return round({ x: cx, y: box.max.y });
}

/** Clean Revit-style elbow leader from left/right mid-height (or top/bottom center) of `box` to `target`, honoring an optional hand-dragged `elbow` with strict horizontal/vertical shoulder snapping. */
function orthoDiagramLeader(
  box: { readonly min: Vec2; readonly max: Vec2 },
  target: Vec2,
  elbow?: Vec2,
  shoulderMm = 2.4,
): { readonly points: Vec2[]; readonly elbow: Vec2 } {
  const c = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 };
  const halfW = (box.max.x - box.min.x) / 2;
  const halfH = (box.max.y - box.min.y) / 2;
  const pt = round(target);

  if (elbow) {
    const raw = round(elbow);
    const topOrBottom =
      (raw.y > box.max.y + 0.5 || raw.y < box.min.y - 0.5) &&
      (Math.abs(raw.x - c.x) <= Math.max(halfW * 1.15, 3.0) || (raw.x >= box.min.x && raw.x <= box.max.x));
    let start: Vec2;
    let knee: Vec2;
    if (topOrBottom) {
      const topSide = raw.y > c.y;
      const snapX = Math.abs(raw.x - c.x) <= 2.5 ? c.x : raw.x;
      const inset = Math.min(1.5, halfW * 0.4);
      const startX = Math.abs(raw.x - c.x) <= 2.5 ? c.x : Math.max(box.min.x + inset, Math.min(box.max.x - inset, raw.x));
      start = round({ x: startX, y: topSide ? box.max.y : box.min.y });
      const snapY = Math.abs(raw.y - pt.y) <= 2.5 ? pt.y : raw.y;
      knee = round({ x: snapX, y: snapY });
    } else {
      // Left or right exit: exit at mid-height (`c.y`) just like floor-plan `elbowLeaderPath`,
      // and snap the elbow strictly horizontal to `c.y` (or `pt.y`) within 2.5 mm.
      const goRight = raw.x >= c.x;
      start = round({ x: goRight ? box.max.x : box.min.x, y: c.y });
      const snapY = Math.abs(raw.y - c.y) <= 2.5 ? c.y : Math.abs(raw.y - pt.y) <= 2.5 ? pt.y : raw.y;
      const snapX = Math.abs(raw.x - pt.x) <= 2.5 ? pt.x : raw.x;
      knee = round({ x: snapX, y: snapY });
    }
    // If the hand-placed elbow lies along the straight line from `start` to `pt`, render a clean 2-point straight leader.
    const segDx = pt.x - start.x;
    const segDy = pt.y - start.y;
    const segLen = Math.hypot(segDx, segDy);
    if (segLen > 1) {
      const perpDist = Math.abs((knee.x - start.x) * segDy - (knee.y - start.y) * segDx) / segLen;
      const projT = ((knee.x - start.x) * segDx + (knee.y - start.y) * segDy) / (segLen * segLen);
      if (perpDist <= 1.2 && projT >= 0.02 && projT <= 0.98) {
        const mid = round({ x: (start.x + pt.x) / 2, y: (start.y + pt.y) / 2 });
        return { points: [start, pt], elbow: mid };
      }
    }
    return { points: [start, knee, pt], elbow: knee };
  }

  // Directly above or below: clean vertical drop from top/bottom center.
  if (Math.abs(pt.x - c.x) <= halfW * 0.55 && Math.abs(pt.y - c.y) > halfH + 1) {
    const start = round({ x: c.x, y: pt.y > c.y ? box.max.y : box.min.y });
    const mid = round({ x: (start.x + pt.x) / 2, y: (start.y + pt.y) / 2 });
    return { points: [start, pt], elbow: mid };
  }
  const goRight = pt.x >= c.x;
  const dir = goRight ? 1 : -1;
  const start = round({ x: goRight ? box.max.x : box.min.x, y: c.y });
  if (Math.abs(pt.y - start.y) < 0.5) {
    const mid = round({ x: (start.x + pt.x) / 2, y: start.y });
    return { points: [start, pt], elbow: mid };
  }
  // Ahead of the exit edge: single 90° elbow (horizontal shoulder to target.x, then vertical leg to target).
  if ((pt.x - start.x) * dir >= 1.2) {
    const bend = round({ x: pt.x, y: start.y });
    return { points: [start, bend, pt], elbow: bend };
  }
  const sx = round({ x: start.x + dir * shoulderMm, y: start.y });
  const turn = round({ x: sx.x, y: pt.y });
  return { points: [start, sx, turn, pt], elbow: turn };
}

/**
 * Text the engineer dragged: each keyed block moves by its offset (nothing
 * else does), with a crisp 90° orthogonal dot-leader grabbing the outer edge
 * of its equipment graphic when moved well away. Returns the indices of moved
 * items (they no longer count toward their equipment's hit box) and every text
 * block for picking (with leader start/elbow/end geometry when drawn).
 */
export function applyTextOffsets(
  items: OneLineItem[],
  offsets: DiagramHints["textOffsets"],
  elementOf: (nodeId: string) => ElementId | null,
  nodeCenters?: ReadonlyMap<string, Vec2>,
): { moved: Set<number>; texts: Array<{ key: string; index: number; elementId: ElementId | null; text: string; moved: boolean; leader?: DiagramTextLeader }> } {
  const seen = new Map<string, number>();
  const moved = new Set<number>();
  const texts: Array<{ key: string; index: number; elementId: ElementId | null; text: string; moved: boolean; leader?: DiagramTextLeader }> = [];
  const count = items.length;
  // Pre-compute non-text symbol bounding boxes, drawn pipe segments, and geometry anchors per nodeId so dragged labels
  // grab the outer edge of the graphic AND dragged leader anchor dots stay constrained to the host pipe/equipment.
  const geomAnchors = new Map<string, Vec2[]>();
  const geomBoxes = new Map<string, { min: Vec2; max: Vec2 }>();
  const geomSegments = new Map<string, Array<readonly [Vec2, Vec2]>>();
  const pushSeg = (nodeId: string, a: Vec2, b: Vec2) => {
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.25) return;
    const arr = geomSegments.get(nodeId) ?? [];
    arr.push([round(a), round(b)]);
    geomSegments.set(nodeId, arr);
  };
  const growBox = (nodeId: string, b: { min: Vec2; max: Vec2 }) => {
    const cur = geomBoxes.get(nodeId);
    if (!cur) {
      geomBoxes.set(nodeId, { min: { ...b.min }, max: { ...b.max } });
    } else {
      geomBoxes.set(nodeId, {
        min: { x: Math.min(cur.min.x, b.min.x), y: Math.min(cur.min.y, b.min.y) },
        max: { x: Math.max(cur.max.x, b.max.x), y: Math.max(cur.max.y, b.max.y) },
      });
    }
  };
  for (let i = 0; i < count; i++) {
    const g = items[i];
    if (!g || g.shape === "text" || g.shape === "oval") continue;
    // Skip built-in leader polylines (`:ldr:` or `endDot`) when recording host geometry.
    if (g.shape === "polyline" && (g.endDot || g.nodeId.includes(":ldr:"))) continue;
    let pt: Vec2 | null = null;
    if (g.shape === "line") {
      pt = { x: (g.points[0].x + g.points[1].x) / 2, y: (g.points[0].y + g.points[1].y) / 2 };
      pushSeg(g.nodeId, g.points[0], g.points[1]);
    } else if (g.shape === "polyline" && g.points.length > 0) {
      const sx = g.points.reduce((a, q) => a + q.x, 0) / g.points.length;
      const sy = g.points.reduce((a, q) => a + q.y, 0) / g.points.length;
      pt = { x: sx, y: sy };
      if (!g.closed) {
        for (let k = 0; k + 1 < g.points.length; k++) {
          pushSeg(g.nodeId, g.points[k]!, g.points[k + 1]!);
        }
      }
    } else if (g.shape === "component") pt = g.at;
    if (!pt) continue;
    const arr = geomAnchors.get(g.nodeId) ?? [];
    arr.push(pt);
    geomAnchors.set(g.nodeId, arr);
    growBox(g.nodeId, oneLineItemsExtent([g]));
  }
  const anchorFor = (nodeId: string, fallback: Vec2): Vec2 => {
    const exactNode = nodeCenters?.get(nodeId);
    if (exactNode) return exactNode;
    const candidates = geomAnchors.get(nodeId) ?? geomAnchors.get(nodeId.replace(/:lbl:\d+$/, ""));
    if (candidates && candidates.length > 0) {
      return candidates.reduce((best, c) =>
        Math.hypot(c.x - fallback.x, c.y - fallback.y) < Math.hypot(best.x - fallback.x, best.y - fallback.y) ? c : best,
      );
    }
    return fallback;
  };
  // Map each `:lbl:N` text item to its paired built-in layout leader polyline (`:ldr:N+1` with `endDot: true`),
  // so built-in diagram leaders expose draggable elbow & anchor handles immediately AND get cleanly replaced
  // (never duplicated) when the engineer moves the text box or drags its elbow/anchor.
  const builtInLeaderIdxByTextIdx = new Map<number, number>();
  const ldrIdxByNodeId = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const g = items[i];
    if (g && g.shape === "polyline" && g.endDot && g.points.length >= 2 && g.nodeId.includes(":ldr:")) {
      ldrIdxByNodeId.set(g.nodeId, i);
    }
  }
  for (let i = 0; i < count; i++) {
    const it = items[i];
    if (!it || (it.shape !== "text" && it.shape !== "oval")) continue;
    const m = /^(.+):lbl:(\d+)$/.exec(it.nodeId);
    if (m) {
      const expectedLdrId = `${m[1]}:ldr:${Number(m[2]) + 1}`;
      const li = ldrIdxByNodeId.get(expectedLdrId);
      if (li !== undefined) {
        builtInLeaderIdxByTextIdx.set(i, li);
        continue;
      }
    }
    // Fallback: immediately following endDot polyline sharing the exact same nodeId (e.g. VTR callouts).
    const nextItem = items[i + 1];
    if (nextItem && nextItem.shape === "polyline" && nextItem.endDot && nextItem.points.length >= 2 && nextItem.nodeId === it.nodeId) {
      builtInLeaderIdxByTextIdx.set(i, i + 1);
    }
  }

  const replacedBuiltInLeaderIndices = new Set<number>();

  for (let i = 0; i < count; i++) {
    const it = items[i];
    if (!it || (it.shape !== "text" && it.shape !== "oval")) continue;
    const role = it.shape === "oval" ? "mark" : (it.role ?? "note");
    const base = `${it.nodeId}#${role}`;
    const ordinal = seen.get(base) ?? 0;
    seen.set(base, ordinal + 1);
    const key = diagramTextKey(it.nodeId, role, ordinal);
    const text = it.shape === "oval" ? it.text : (it.lines[0]?.text ?? "");
    const off = offsets?.[key];
    const isMoved = off !== undefined && (off.dx !== 0 || off.dy !== 0 || off.elbow !== undefined || off.anchor !== undefined);
    const builtInLdrIdx = builtInLeaderIdxByTextIdx.get(i);
    const builtInLdr = builtInLdrIdx !== undefined ? items[builtInLdrIdx] : undefined;
    const builtInPts = builtInLdr && builtInLdr.shape === "polyline" && builtInLdr.points.length >= 2 ? builtInLdr.points : null;

    const baseNodeId = it.nodeId.replace(/:lbl:\d+$/, "");
    const hostSegments = geomSegments.get(it.nodeId) ?? geomSegments.get(baseNodeId);
    const symBox = geomBoxes.get(it.nodeId) ?? geomBoxes.get(baseNodeId);
    const hasSymBox = Boolean(symBox && (symBox.max.x - symBox.min.x > 0.25 || symBox.max.y - symBox.min.y > 0.25));
    const hostConstraint = {
      ...(hostSegments && hostSegments.length > 0 ? { hostSegments } : {}),
      ...(!(hostSegments && hostSegments.length > 0) && hasSymBox && symBox ? { hostBox: symBox } : {}),
    };

    const textEntry: { key: string; index: number; elementId: ElementId | null; text: string; moved: boolean; leader?: DiagramTextLeader } = {
      key,
      index: i,
      elementId: elementOf(it.nodeId),
      text,
      moved: isMoved,
    };
    texts.push(textEntry);
    if (!off || !isMoved) {
      // Unmoved callout that already has a built-in layout leader: expose its elbow & anchor for direct dragging.
      if (builtInPts) {
        const startPt = builtInPts[0]!;
        const endPt = builtInPts[builtInPts.length - 1]!;
        const elbowPt =
          builtInPts.length >= 3
            ? builtInPts[Math.floor(builtInPts.length / 2)]!
            : round({ x: (startPt.x + endPt.x) / 2, y: (startPt.y + endPt.y) / 2 });
        textEntry.leader = {
          start: startPt,
          elbow: elbowPt,
          end: endPt,
          customElbow: false,
          customAnchor: false,
          ...hostConstraint,
        };
      }
      continue;
    }
    const home = oneLineItemsExtent([it]);
    const next = moveItem(it, { x: off.dx, y: off.dy });
    items[i] = next;
    moved.add(i);
    // Replace any built-in static leader for this label so we never leave a duplicate/frozen leader behind.
    if (builtInLdrIdx !== undefined) {
      replacedBuiltInLeaderIndices.add(builtInLdrIdx);
    }
    const hadBuiltInLeader = builtInPts !== null;
    if (off.leader === false || (off.leader === undefined && !hadBuiltInLeader && Math.hypot(off.dx, off.dy) < TEXT_LEADER_MM && !off.elbow && !off.anchor)) continue;
    const there = oneLineItemsExtent([next]);
    // Still overlapping where it was: a leader would only run through its own words (unless user explicitly placed an elbow/anchor or the label already had a built-in leader).
    if (!hadBuiltInLeader && !off.elbow && !off.anchor && there.min.x < home.max.x && home.min.x < there.max.x && there.min.y < home.max.y && home.min.y < there.max.y) continue;
    const thereCentre = { x: (there.min.x + there.max.x) / 2, y: (there.min.y + there.max.y) / 2 };
    const homeCentre = { x: (home.min.x + home.max.x) / 2, y: (home.min.y + home.max.y) / 2 };
    let to: Vec2;
    if (off.anchor) {
      // Constrain any hand-dragged anchor dot to stay strictly on the host pipe segments or equipment perimeter!
      if (hostSegments && hostSegments.length > 0) {
        to = snapPointToSegments(hostSegments, off.anchor) ?? round(off.anchor);
      } else if (hasSymBox && symBox) {
        to = snapPointToBoxPerimeter(symBox, off.anchor);
      } else {
        to = round(off.anchor);
      }
    } else if (builtInPts) {
      // Preserve the exact pipe/equipment attachment point from the built-in layout leader.
      to = round(builtInPts[builtInPts.length - 1]!);
    } else if (hostSegments && hostSegments.length > 0) {
      // Snap cleanly to the nearest point along the host pipe segment!
      to = snapPointToSegments(hostSegments, thereCentre) ?? round(anchorFor(it.nodeId, homeCentre));
    } else if (hasSymBox && symBox) {
      // Grab the outer edge of the symbol/equipment graphic facing the moved tag (floor-plan style).
      to = snapPointToBoxPerimeter(symBox, thereCentre);
    } else {
      const realTarget = anchorFor(it.nodeId, homeCentre);
      to = realTarget === homeCentre ? boxEdge(home, thereCentre) : round(realTarget);
    }
    const { points: pts, elbow: elbowPt } = orthoDiagramLeader(there, to, off.elbow);
    const startPt = pts[0];
    const endPt = pts[pts.length - 1];
    if (startPt && endPt && (Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y) > 1 || off.elbow)) {
      items.push({ shape: "polyline", points: pts, weight: "thin", nodeId: `text-leader:${key}`, endDot: true });
      textEntry.leader = {
        start: startPt,
        elbow: elbowPt,
        end: endPt,
        customElbow: off.elbow !== undefined,
        customAnchor: off.anchor !== undefined,
        ...hostConstraint,
      };
    }
  }
  // Remove superseded built-in static leaders while keeping `texts[k].index` and `moved` indices valid.
  if (replacedBuiltInLeaderIndices.size > 0) {
    const indexMap = new Map<number, number>();
    let write = 0;
    for (let read = 0; read < items.length; read++) {
      if (replacedBuiltInLeaderIndices.has(read)) continue;
      indexMap.set(read, write);
      if (write !== read) items[write] = items[read]!;
      write += 1;
    }
    items.length = write;
    const remappedMoved = new Set<number>();
    for (const oldIdx of moved) {
      const ni = indexMap.get(oldIdx);
      if (ni !== undefined) remappedMoved.add(ni);
    }
    moved.clear();
    for (const ni of remappedMoved) moved.add(ni);
    for (const t of texts) {
      const ni = indexMap.get(t.index);
      if (ni !== undefined) t.index = ni;
    }
  }
  return { moved, texts };
}

/** The "3D box" look: each equipment text block in a box with depth lines to its top and right. */
function drawBoxes(items: OneLineItem[]): void {
  const labels = items.filter((i): i is Extract<OneLineItem, { shape: "text" }> => i.shape === "text" && i.role === "equipment");
  for (const t of labels) {
    const w = oneLineTextWidth(t.lines, t.widthMm, t.textSizeMm) + 3;
    const h = oneLineTextHeight(t.lines, t.widthMm, t.textSizeMm) + 1;
    const min = round({ x: t.at.x - 1.5, y: t.at.y - h });
    const max = round({ x: t.at.x - 1.5 + w, y: t.at.y + 1 });
    const d = { x: DEPTH, y: DEPTH };
    items.push({ shape: "polyline", points: [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }, min], weight: "medium", nodeId: t.nodeId });
    items.push({ shape: "polyline", points: [{ x: min.x, y: max.y }, shift({ x: min.x, y: max.y }, d), shift(max, d), shift({ x: max.x, y: min.y }, d), { x: max.x, y: min.y }].map(round), weight: "thin", nodeId: t.nodeId });
    items.push({ shape: "line", points: [max, shift(max, d)], weight: "thin", nodeId: t.nodeId });
  }
}

/** A warning triangle and its words under the equipment's text block. */
function drawWarnings(items: OneLineItem[], warnings: readonly DiagramWarning[]): void {
  const blockOf = new Map<string, Extract<OneLineItem, { shape: "text" }>>();
  for (const i of items) if (i.shape === "text" && i.role === "equipment" && !blockOf.has(i.nodeId)) blockOf.set(i.nodeId, i);
  const count = new Map<string, number>();
  for (const w of warnings) {
    const t = blockOf.get(w.elementId);
    if (!t) continue;
    const k = count.get(w.elementId) ?? 0;
    count.set(w.elementId, k + 1);
    const top = t.at.y - oneLineTextHeight(t.lines, t.widthMm, t.textSizeMm) - 2 - k * 5;
    const a = round({ x: t.at.x, y: top - 3.2 });
    items.push({ shape: "polyline", points: [a, { x: a.x + 3.6, y: a.y }, { x: a.x + 1.8, y: a.y + 3.2 }, a].map(round), weight: "medium", nodeId: `warning:${w.elementId}` });
    // Inside the width the layout gave the text block, so it wraps instead of running over the next line.
    items.push({ shape: "text", at: round({ x: t.at.x + 4.5, y: top }), widthMm: Math.max(20, t.widthMm - 6), lines: [{ text: `! ${w.short}`, bold: true }], nodeId: `warning:${w.elementId}`, role: "note" });
  }
}

function itemId(viewId: string, i: number): ElementId {
  return asElementId(`${viewId}~dg~${i}`);
}

type NodeVisual = Pick<DiagramNode, "tone" | "pattern" | "dashed">;
const HALFTONE_TEXT_COLOR = "#7f7f7f";

function toDrawingItems(viewId: string, items: readonly OneLineItem[], nodeVisuals?: ReadonlyMap<string, NodeVisual>): DrawingItem[] {
  const base = (i: number) => ({ id: itemId(viewId, i), version: 0, authoredRev: {}, kind: "drawing_item" as const, ownerId: asElementId(viewId) });
  const note = (i: number, at: Vec2, width: number, size: number, paragraphs: readonly NoteParagraph[]): DrawingItem => ({
    ...base(i),
    shape: "text",
    points: [at],
    textSize: size,
    note: { space: "model", box: { width, height: null, rotation: 0 }, paragraphs, lineSpacing: 1 },
  });
  const out: DrawingItem[] = [];
  let n = 0;
  for (const item of items) {
    const vis = nodeVisuals?.get(item.nodeId);
    const tone = vis?.tone === "halftone" ? ("halftone" as const) : undefined;
    const stroke = diagramStroke(item, vis?.pattern ?? (vis?.dashed ? "dashed" : undefined));
    const style = tone ? { ...stroke, tone } : stroke;
    switch (item.shape) {
      case "component":
        out.push({
          ...base(n++),
          shape: "component",
          points: [item.at],
          component: { symbolId: item.symbolId, widthMm: item.widthMm, heightMm: item.heightMm, ...(item.rotationDeg ? { rotationDeg: item.rotationDeg } : {}) },
          ...(tone || stroke.pattern ? { lineStyle: style } : {}),
        });
        break;
      case "line":
        out.push({
          ...base(n++),
          shape: "line",
          points: [...item.points],
          lineStyle: { weight: item.weight, ...style },
        });
        break;
      case "polyline":
        if (item.closed && item.fill) {
          out.push({
            ...base(n++),
            shape: "region",
            points: [...item.points],
            fill: { pattern: "solid", ...(item.fill === "mask" ? { masking: true } : {}) },
          });
        }
        out.push({
          ...base(n++),
          shape: "polyline",
          points: [...item.points],
          lineStyle: { weight: item.weight, ...style, ...(item.endDot ? { endDot: true } : {}) },
          ...(item.closed ? { closed: true } : {}),
        });
        break;
      case "circle": {
        const pts = oneLineCirclePoints(item.center, item.radiusMm);
        if (item.fill) {
          out.push({
            ...base(n++),
            shape: "region",
            points: pts,
            fill: { pattern: "solid", ...(item.fill === "mask" ? { masking: true } : {}) },
          });
        }
        out.push({
          ...base(n++),
          shape: "polyline",
          points: pts,
          closed: true,
          lineStyle: { weight: item.weight, ...style },
        });
        break;
      }
      case "arc":
        out.push({
          ...base(n++),
          shape: "polyline",
          points: oneLineArcPoints(item.center, item.radiusMm, item.startDeg, item.sweepDeg),
          lineStyle: { weight: item.weight, ...style },
        });
        break;
      case "oval": {
        const pts = ovalOutline(item.center, item.widthMm, item.heightMm);
        if (item.mask) out.push({ ...base(n++), shape: "region", points: pts, fill: { pattern: "solid", masking: true } });
        out.push({ ...base(n++), shape: "polyline", points: pts, closed: true, lineStyle: { weight: "thin", ...style } });
        out.push(note(n++, round({ x: item.center.x - item.widthMm / 2, y: item.center.y + ONE_LINE_TEXT_MM * 0.75 }), item.widthMm, ONE_LINE_TEXT_MM * 0.85, [{ runs: [{ text: item.text, ...(tone ? { color: HALFTONE_TEXT_COLOR } : {}) }], align: "center" }]));
        break;
      }
      case "text": {
        if (item.mask) {
          const h = oneLineTextHeight(item.lines, item.widthMm, item.textSizeMm);
          const maxChars = item.lines.reduce((m, l) => Math.max(m, l.text.length), 0);
          const tightW = Math.min(item.widthMm, Math.max(4, maxChars * (item.textSizeMm ?? ONE_LINE_TEXT_MM) * 0.62));
          const pad = 0.6;
          const x0 = item.align === "center" ? item.at.x + (item.widthMm - tightW) / 2 - pad : item.at.x - pad;
          const x1 = x0 + tightW + pad * 2;
          const yTop = item.at.y + pad * 0.5;
          const yBot = item.at.y - h - pad * 0.5;
          out.push({
            ...base(n++),
            shape: "region",
            points: [round({ x: x0, y: yBot }), round({ x: x1, y: yBot }), round({ x: x1, y: yTop }), round({ x: x0, y: yTop })],
            fill: { pattern: "solid", masking: true },
          });
        }
        out.push(note(n++, item.at, item.widthMm, item.textSizeMm ?? ONE_LINE_TEXT_MM, item.lines.map((l) => ({ runs: [{ text: l.text, ...(l.bold ? { bold: true } : {}), ...(tone ? { color: HALFTONE_TEXT_COLOR } : {}) }], ...(item.align === "center" ? { align: "center" as const } : {}) }))));
        break;
      }
    }
  }
  return out;
}

/**
 * The add-on row that lays out a diagram kind (contract 1.12.0,
 * `kernel.diagram_layout`), read before the kernel's own layouts so an add-on
 * draws its diagrams. Without the add-on, the refusal names it.
 */
export function layoutRowFor(kind: string): DiagramLayoutRow | PackRefusal {
  const row = diagramLayoutRow(kind);
  if (row) return row;
  const owner = firstPartyStoredOwner("diagram", kind);
  return { refused: owner ? packNotLoadedMessage(owner) : `No add-on in this model lays out ${kind} diagrams` };
}

interface Laid {
  readonly layout: DiagramLayoutResult;
  readonly pieces: Readonly<Record<string, DiagramPieceRef>>;
  /** False: only the engineer's own section boxes (the row draws one line across services). */
  readonly serviceSections: boolean;
}

function laidFrom(result: DiagramGraphLayoutResult, row: DiagramLayoutRow): Laid {
  return { layout: result, pieces: result.pieces ?? {}, serviceSections: row.serviceSections !== false };
}

function layoutFor(elements: Elements, def: DiagramDefinition, graph: DiagramGraph, roots: readonly DiagramNode[], viewId: string, units: UnitSystem): Laid | null {
  if (roots.length === 0) return null;
  const hints = def.hints ?? {};
  const row = layoutRowFor(def.kind);
  if (!isPackRefusal(row) && row.layoutGraph) {
    const result = row.layoutGraph({ elements, graph, roots, hints, units });
    if (isPackRefusal(result)) {
      console.error("[bim-kernel/diagrams] the add-on that lays out this diagram kind refused; drawing it empty", { viewId, kind: def.kind, why: result.refused });
      return null;
    }
    return laidFrom(result, row);
  }
  if (def.kind === "one_line") {
    const showLoads = hints.showLoads === true;
    const spec: OneLineSpec = { roots: roots.map((r) => toSpecNode(r, showLoads)), ...(hints.title ? { title: hints.title } : {}), ...(hints.notes?.length ? { notes: [...hints.notes] } : {}) };
    return {
      layout: layoutOneLine(spec, {
        orientation: hints.orientation ?? "vertical",
        ...(hints.compact !== undefined ? { compact: hints.compact } : {}),
        ...(hints.maxWidthMm !== undefined ? { maxWidthMm: hints.maxWidthMm } : {}),
        ...(hints.sheetIndex !== undefined ? { sheetIndex: hints.sheetIndex } : {}),
        ...(hints.sheetCount !== undefined ? { sheetCount: hints.sheetCount } : {}),
        ...(hints.sheetNumbers !== undefined ? { sheetNumbers: hints.sheetNumbers } : {}),
      }),
      pieces: {},
      serviceSections: true,
    };
  }
  return { layout: layoutRiser(roots, riserLevels(elements)), pieces: {}, serviceSections: true };
}

/** One box per drawn piece (each line and its label on its own), padded so a thin line is easy to click. */
function pipeBoxes(items: readonly OneLineItem[], pipes: Readonly<Record<string, DiagramPieceRef>>): DiagramNodeBox[] {
  const out: DiagramNodeBox[] = [];
  if (Object.keys(pipes).length === 0) return out;
  for (const it of items) {
    const ref = pipes[it.nodeId];
    if (!ref) continue;
    const b = oneLineItemsExtent([it]);
    out.push({
      elementId: ref.elementId,
      name: ref.name,
      min: round({ x: b.min.x - PIPE_HIT_MM, y: b.min.y - PIPE_HIT_MM }),
      max: round({ x: b.max.x + PIPE_HIT_MM, y: b.max.y + PIPE_HIT_MM }),
      pipe: { elementIds: ref.elementIds },
    });
  }
  return out;
}

/**
 * The diagram as drawn now: items, clickable boxes, warnings. Null when the view is not a live diagram.
 * `units` is the model's unit system (`unitSystemOf(model)`): every caller passes it, so the editor,
 * the printed sheet and a script read the same text.
 */
export function evaluateDiagram(elements: Elements, view: Pick<ViewElement, "id" | "props">, units: UnitSystem): DiagramEvaluation | null {
  const def = view.props?.diagram;
  if (!def) return null;
  const set = activePackSet();
  const cache = set.memo("kernel.diagram_graph#evaluations", () => new WeakMap<Elements, Map<string, DiagramEvaluation>>());
  const byView = cache.get(elements);
  const key = `${units}|${view.id}|${JSON.stringify(def)}`;
  const known = byView?.get(key);
  if (known) return known;
  const result = evaluateUncached(elements, view.id, def, units);
  if (byView) byView.set(key, result);
  else cache.set(elements, new Map([[key, result]]));
  return result;
}

function evaluateUncached(elements: Elements, viewId: string, def: DiagramDefinition, units: UnitSystem): DiagramEvaluation {
  const context: DiagramBuildContext = { units };
  const hints = def.hints ?? {};
  const graphDef = graphDefFor(def.kind);
  if (!graphDef) console.error("[bim-kernel/diagrams] no pack in this model's set draws this diagram kind; drawing it empty", { viewId, kind: def.kind, why: missingGraphMessage(def.kind) });
  const graph = graphDef ? graphDef.build(elements, hints, context) : EMPTY_GRAPH;
  const roots = graphDef?.roots ? graphDef.roots(elements, graph, hints, context) : graph.roots;
  const laid = layoutFor(elements, def, graph, roots, viewId, units);
  if (!laid) {
    return { kind: def.kind, items: [], boxes: [], texts: [], warnings: graph.warnings, extent: { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } }, equipment: [], reads: graph.reads };
  }
  const { layout, pieces: pipeRefs } = laid;
  const items = applyPins(layout, roots, hints.pins);
  const laidOut = items.length;
  // A row that draws one line across services (hot water off the heater on the cold line): only the engineer's own boxes.
  drawSections(items, laid.serviceSections ? sectionsFor(roots, hints) : (hints.sections ?? []), laidOut, layout.ranges, { entries: layout.entries, orientation: def.kind === "one_line" ? (hints.orientation ?? "vertical") : null });
  const all = diagramNodes({ roots });
  const nodeElement = new Map(all.flatMap((n) => (n.elementId ? [[n.id, n.elementId] as const] : [])));
  const nodeCenters = new Map<string, Vec2>();
  for (const ln of layout.nodes) {
    const pin = hints.pins?.[ln.id] ?? (nodeElement.get(ln.id) ? hints.pins?.[nodeElement.get(ln.id)!] : undefined);
    nodeCenters.set(ln.id, pin ? shift(ln.center, { x: pin.dx, y: pin.dy }) : ln.center);
  }
  // After the sections (a moved label doesn't stretch its service box), before the 3D boxes and warnings (they follow the text).
  const { moved, texts } = applyTextOffsets(items, hints.textOffsets, (nodeId) => nodeElement.get(nodeId) ?? pipeRefs[nodeId]?.elementId ?? null, nodeCenters);
  if (hints.style === "box3d") drawBoxes(items);
  if (hints.showWarnings !== false) drawWarnings(items, graph.warnings);
  const boxes: DiagramNodeBox[] = [];
  const nodeVisuals = new Map<string, NodeVisual>();
  for (const n of all) {
    if (n.tone || n.dashed || n.pattern) {
      nodeVisuals.set(n.id, n);
      if (n.feed?.linkId) nodeVisuals.set(n.feed.linkId, n);
    }
    if (!n.elementId) continue;
    const b = boundsOf(items, 0, items.length, new Set([n.id]), moved);
    if (b) boxes.push({ elementId: n.elementId, name: n.name, min: b.min, max: b.max });
  }
  boxes.push(...pipeBoxes(items, pipeRefs));
  return {
    kind: def.kind,
    items: toDrawingItems(viewId, items, nodeVisuals),
    boxes,
    texts: texts.map((t) => {
      const it = items[t.index];
      const b = it ? oneLineItemsExtent([it]) : { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
      return { key: t.key, elementId: t.elementId, text: t.text, min: b.min, max: b.max, moved: t.moved, ...(t.leader ? { leader: t.leader } : {}) };
    }),
    warnings: graph.warnings,
    extent: oneLineItemsExtent(items),
    equipment: all.flatMap((n) => (n.elementId ? [n.elementId] : [])),
    reads: graph.reads,
  };
}

/** The drawing items a view shows that come from its live diagram ([] for any other view). */
export function diagramItemsOf(elements: Elements, view: Pick<ViewElement, "id" | "props">, units: UnitSystem): readonly DrawingItem[] {
  return evaluateDiagram(elements, view, units)?.items ?? [];
}

/** The model element at a point in a diagram view (drawing mm), smallest box first; null when none. */
export function diagramElementAt(evaluation: DiagramEvaluation, p: Vec2): ElementId | null {
  let best: DiagramNodeBox | null = null;
  for (const b of evaluation.boxes) {
    if (p.x < b.min.x || p.x > b.max.x || p.y < b.min.y || p.y > b.max.y) continue;
    const area = (b.max.x - b.min.x) * (b.max.y - b.min.y);
    if (!best || area < (best.max.x - best.min.x) * (best.max.y - best.min.y)) best = b;
  }
  return best?.elementId ?? null;
}

/** Does a box stand for any of `ids` (what the model has selected)? A piece of pipe answers for every element it was drawn from. */
export function diagramBoxSelected(box: DiagramNodeBox, ids: ReadonlySet<string>): boolean {
  return ids.has(box.elementId) || (box.pipe?.elementIds.some((id) => ids.has(id)) ?? false);
}

/** The boxes that light up for a model selection, in drawing order: a selected pipe lights every drawn piece it is part of. */
export function diagramBoxesFor(evaluation: DiagramEvaluation, ids: Iterable<string>): DiagramNodeBox[] {
  const want = new Set(ids);
  return evaluation.boxes.filter((b) => diagramBoxSelected(b, want));
}
