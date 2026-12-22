// SPDX-License-Identifier: Apache-2.0
import {
  oneLineTextHeight,
  type BimElement,
  type ComposedPartSchematic,
  type DiagramPieceRef,
  type ElementId,
  type OneLineItem,
  type OneLineTextLine,
  type Vec2,
} from "@permitzip/bim-kernel";
import { isHardwarePoint } from "../controls/points";
import type { PartInstance } from "@permitzip/bim-kernel";
import { controlName, controlsIndexOf, interlockText, type ControlsIndex, type ResolvedControlPoint } from "../controls/resolve";

/**
 * Control point tags and signal lines on the HVAC system schematic, drawn from
 * the model's control points and control links and nothing else.
 *
 * Each device or unit section with points gets a column of tags under it, on
 * a leader from the section. The columns that land on one controller join one
 * dashed signal line: a unit's own controller section, or the controller
 * another device's link comes from. Every line has its own lane, so a line
 * crosses another at a right angle or not at all, and a joint has a dot.
 */

type Elements = Readonly<Record<string, BimElement>>;

const TAG_HEIGHT = 9.4;
const TAG_MIN_WIDTH = 13;
const TAG_CHAR_MM = 2.0;
const TAG_GAP_Y = 1.6;
const COLUMN_GAP_X = 1.8;
const MAX_STACK = 5;
const LEADER_LANE = 1.8;
const LEADER_DROP = 3;
const NET_LANE = 5;
const DOT = 0.6;
/** Below a bottom port's stub and its label, so a tag never lands on "Power". */
const PORT_LABEL_CLEAR = 9;

const r2 = (v: number): number => Math.round(v * 100) / 100;
const pt = (x: number, y: number): Vec2 => ({ x: r2(x), y: r2(y) });

interface Column {
  readonly tags: readonly ResolvedControlPoint[];
  /** The controller its points land on; null while they have none. */
  readonly controllerId: string | null;
  readonly widthMm: number;
  /** Where its leader leaves the cabinet, and where the column stands: mm from the node's centre. */
  readonly fromX: number;
  readonly x: number;
  /** The leader's lane under the cabinet, 0 when it drops straight. */
  readonly lane: number;
}

/** What hangs under one node: its tag columns and the signal lines that pass there. Lengths are from the node's centre. */
export interface TagRail {
  readonly columns: readonly Column[];
  readonly leftMm: number;
  readonly rightMm: number;
  /** From the cabinet's bottom edge to the top of the tags, to the bottom of the tags, and to the bottom of the signal lines. */
  readonly tagTopMm: number;
  readonly tagBottomMm: number;
  readonly heightMm: number;
  /** Controllers with a signal line here, nearest the tags first. */
  readonly nets: readonly string[];
  /** "EF-C interlocked to any of RTU-1 SF-P, RTU-2 SF-P", then what is missing. */
  readonly notes: readonly OneLineTextLine[];
}

export type TaggedPoint = ResolvedControlPoint & { readonly host: PartInstance };

/** The points the schematic draws: tagged, with a device, in id order. */
export function taggedPoints(elements: Elements): readonly TaggedPoint[] {
  const { points, older } = controlsIndexOf(elements);
  return [...points, ...older].filter((r): r is TaggedPoint => r.host !== null && r.point.onSchematic);
}

/** Columns kept in order and at least their widths apart, each as near its section as the others let it. */
function spread(anchors: readonly number[], widths: readonly number[]): number[] {
  // Each column's centre from the first one's, packed as tight as they go.
  let edge = 0;
  const packed = widths.map((w, i) => {
    const offset = i === 0 ? 0 : edge + COLUMN_GAP_X + w / 2;
    edge = offset + w / 2;
    return { offset, anchor: anchors[i] ?? 0 };
  });
  const blocks: { sum: number; count: number }[] = [];
  packed.forEach(({ offset, anchor }) => {
    let block = { sum: anchor - offset, count: 1 };
    let last = blocks.at(-1);
    while (last && last.sum / last.count > block.sum / block.count) {
      blocks.pop();
      block = { sum: block.sum + last.sum, count: block.count + last.count };
      last = blocks.at(-1);
    }
    blocks.push(block);
  });
  return blocks.flatMap((b) => Array.from({ length: b.count }, () => b.sum / b.count)).map((base, i) => r2(base + (packed[i]?.offset ?? 0)));
}

/** A lane for every leader that steps aside: later columns lower when they step left, higher when they step right, so none cross. */
function leaderLanes(from: readonly number[], to: readonly number[]): number[] {
  const lanes = from.map(() => 0);
  let run: number[] = [];
  let side = 0;
  const flush = () => {
    const ordered = side > 0 ? [...run].reverse() : run;
    ordered.forEach((i, k) => (lanes[i] = k + 1));
    run = [];
  };
  from.forEach((x, i) => {
    const step = (to[i] ?? x) - x;
    const d = Math.sign(Math.abs(step) < 0.05 ? 0 : step);
    if (d !== side) flush();
    side = d;
    if (d !== 0) run.push(i);
  });
  flush();
  return lanes;
}

/** The x a leader leaves its section at, clear of a port label printed under the cabinet. */
function leaderX(composed: ComposedPartSchematic, min: number, max: number): number {
  const labels = [...composed.ports.values()].filter((p) => p.side === "bottom").map((p) => ({ x: p.point.x, half: Math.min(18, p.label.length) + 1.5 }));
  const mid = (min + max) / 2;
  const clear = (x: number) => labels.every((l) => Math.abs(x - l.x) > l.half);
  for (let step = 0; step <= (max - min) / 2 - 1; step += 0.5) {
    if (clear(mid - step)) return mid - step;
    if (clear(mid + step)) return mid + step;
  }
  return mid;
}

const tagWidth = (r: ResolvedControlPoint): number => Math.max(TAG_MIN_WIDTH, r2(r.point.tag.length * TAG_CHAR_MM + 4));

function railOf(elements: Elements, index: ControlsIndex, nodeId: string, points: readonly ResolvedControlPoint[], netIds: ReadonlySet<string>, composed: ComposedPartSchematic): TagRail | null {
  const own = netIds.has(nodeId);
  if (points.length === 0 && !own) return null;
  const boxes = [...composed.sectionBoxes].sort((a, b) => a.center.x - b.center.x);
  const controls = boxes.find((b) => b.role === "controls");
  const centre = (composed.bounds.min.x + composed.bounds.max.x) / 2;
  // A reading no section takes stands where its air is, as on the unit's flow sheet.
  const inStream = boxes.filter((b) => b.role !== "controls" && b.role !== "sensor");
  const standsAt = (purpose: string) =>
    purpose.startsWith("supply.") ? inStream.at(-1) : purpose.startsWith("outdoor.") ? inStream.find((b) => b.role === "intake") : undefined;
  const groups = new Map<string, { order: number; anchor: number; controllerId: string | null; tags: ResolvedControlPoint[] }>();
  for (const r of points) {
    const box = boxes.find((b) => b.sectionId === r.section?.id) ?? (r.point.sectionId ? undefined : standsAt(r.point.purpose)) ?? controls;
    const controllerId = r.controller && netIds.has(r.controller.id) ? r.controller.id : null;
    const key = `${box?.sectionId ?? ""}\n${controllerId ?? ""}`;
    const group = groups.get(key) ?? { order: box ? boxes.indexOf(box) : 0, anchor: box ? leaderX(composed, box.min.x, box.max.x) : leaderX(composed, composed.bounds.min.x, composed.bounds.max.x), controllerId, tags: [] };
    group.tags.push(r);
    groups.set(key, group);
  }
  // The controller's own drop holds a slot, so no column stands in its way.
  const ownAt = controls ? leaderX(composed, controls.min.x, controls.max.x) : leaderX(composed, composed.bounds.min.x, composed.bounds.max.x);
  type Slot = { order: number; anchor: number; controllerId: string | null; tags: ResolvedControlPoint[]; own?: true };
  const slots: Slot[] = [];
  for (const g of groups.values()) {
    const tags = [...g.tags].sort((a, b) => Number(isHardwarePoint(b.point.type)) - Number(isHardwarePoint(a.point.type)) || a.point.tag.localeCompare(b.point.tag, "en-US", { numeric: true }) || (a.point.id < b.point.id ? -1 : 1));
    for (let i = 0; i < tags.length; i += MAX_STACK) slots.push({ ...g, tags: tags.slice(i, i + MAX_STACK) });
  }
  if (own) slots.push({ order: controls ? boxes.indexOf(controls) + 0.5 : 1e6, anchor: ownAt, controllerId: nodeId, tags: [], own: true });
  slots.sort((a, b) => a.order - b.order || (a.controllerId === nodeId ? 0 : 1) - (b.controllerId === nodeId ? 0 : 1) || a.anchor - b.anchor);

  const widths = slots.map((s) => (s.own ? 3 : Math.max(...s.tags.map(tagWidth))));
  const anchors = slots.map((s) => r2(s.anchor - centre));
  const xs = spread(anchors, widths);
  const lanes = leaderLanes(anchors, xs);
  const nets = [...new Set([...(own ? [nodeId] : []), ...slots.flatMap((s) => (s.controllerId ? [s.controllerId] : []))])];
  const portClear = [...composed.ports.values()].some((p) => p.side === "bottom") ? PORT_LABEL_CLEAR : 0;
  const tagTopMm = r2(portClear + LEADER_DROP * 2 + Math.max(0, ...lanes) * LEADER_LANE);
  const deepest = Math.max(0, ...slots.map((s) => s.tags.length));
  const tagBottomMm = r2(tagTopMm + deepest * TAG_HEIGHT + Math.max(0, deepest - 1) * TAG_GAP_Y);
  const columns = slots.map((s, i): Column => ({ tags: s.tags, controllerId: s.controllerId, widthMm: widths[i] ?? TAG_MIN_WIDTH, fromX: anchors[i] ?? 0, x: xs[i] ?? 0, lane: lanes[i] ?? 0 }));
  const notes: OneLineTextLine[] = [];
  for (const r of points) {
    const from = interlockText(elements, index, r);
    if (from) notes.push({ text: `${r.point.tag} interlocked to ${from.charAt(0) === "A" && r.interlocks.length > 1 ? `a${from.slice(1)}` : from}` });
  }
  const loose = points.filter((r) => r.controller === null);
  if (loose.length > 0) notes.push({ text: `NO CONTROLLER: ${loose.map((r) => r.point.tag).join(", ")}`, bold: true });
  return {
    columns,
    leftMm: Math.max(...columns.map((c) => c.widthMm / 2 - c.x), 0),
    rightMm: Math.max(...columns.map((c) => c.widthMm / 2 + c.x), 0),
    tagTopMm,
    tagBottomMm,
    heightMm: r2(tagBottomMm + 3 + nets.length * NET_LANE),
    nets,
    notes,
  };
}

/** Every drawn node's rail, by node id. `probe` is each node's cutaway as it will be drawn. */
export function tagRailsOf(elements: Elements, nodeIds: ReadonlySet<string>, probe: (nodeId: string) => ComposedPartSchematic | null): ReadonlyMap<string, TagRail> {
  const byHost = new Map<string, ResolvedControlPoint[]>();
  const netIds = new Set<string>();
  for (const r of taggedPoints(elements)) {
    const host = r.host.id;
    if (!nodeIds.has(host)) continue;
    byHost.set(host, [...(byHost.get(host) ?? []), r]);
    if (r.controller && nodeIds.has(r.controller.id)) netIds.add(r.controller.id);
  }
  const rails = new Map<string, TagRail>();
  const index = controlsIndexOf(elements);
  for (const id of nodeIds) {
    const composed = probe(id);
    const rail = composed ? railOf(elements, index, id, byHost.get(id) ?? [], netIds, composed) : null;
    if (rail) rails.set(id, rail);
  }
  return rails;
}

/** Height of the notes under a rail, for spacing. */
export function railNotesHeight(rail: TagRail | undefined): number {
  return rail && rail.notes.length > 0 ? oneLineTextHeight(rail.notes, 400) : 0;
}

/** Control links the tags' signal lines stand for, as `<link id>#<the part it runs to>`: the schematic draws those once. */
export function linksDrawnByTags(elements: Elements, nodeIds: ReadonlySet<string>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const r of taggedPoints(elements)) {
    if (!r.link || !r.controller || !nodeIds.has(r.host.id) || !nodeIds.has(r.controller.id)) continue;
    out.add(`${r.link.id}#${r.link.source.elementId === r.host.id ? r.controller.id : r.host.id}`);
  }
  return out;
}

/** How far a node's rail, its line labels and lanes reach left of the node's centre. */
function reachLeft(elements: Elements, id: string, rail: TagRail, halfWidth: number): number {
  const others = rail.nets.filter((n) => n !== id);
  const label = Math.max(0, ...others.map((n) => `TO ${controlName(elements, n)}`.length * TAG_CHAR_MM + 3));
  return Math.max(rail.leftMm, halfWidth) + label;
}

export interface TagPlacement {
  readonly rails: ReadonlyMap<string, TagRail>;
  readonly composed: ReadonlyMap<string, ComposedPartSchematic>;
  /** Nodes of the controls band above the units: their lines run in lanes between the band and the units. */
  readonly bandIds: ReadonlySet<string>;
  /** Nodes with another node between them and the drawing's left edge: "up" or "down" to the open lane on their side. */
  readonly inner: ReadonlyMap<string, "up" | "down">;
  /** Top of the units, where the lanes start, and the drawing's lowest box. */
  readonly laneBaseY: number;
  readonly lowestY: number;
  /** Left of every box, port label and duct or pipe riser. */
  readonly leftX: number;
  /** How far the engineer dragged a node off its place (the view's pins): its tags go with it and its lines still join. */
  readonly movedBy: (nodeId: string) => { readonly dx: number; readonly dy: number } | undefined;
}

/** Space the lanes between the controls band and the units need. */
export function laneSpace(rails: ReadonlyMap<string, TagRail>): number {
  return new Set([...rails.values()].flatMap((r) => r.nets)).size * NET_LANE;
}

/** Draws every tag and signal line. */
export function drawControlTags(elements: Elements, at: TagPlacement): { readonly items: OneLineItem[]; readonly pieces: Record<string, DiagramPieceRef> } {
  const items: OneLineItem[] = [];
  const pieces: Record<string, DiagramPieceRef> = {};
  const nets = [...new Set([...at.rails.values()].flatMap((r) => r.nets))];
  const netPiece = (net: string): string => `piece:control:${net}`;
  const line = (nodeId: string, points: readonly Vec2[], dashed: boolean): void => {
    const kept = points.filter((p, i) => p.x !== points[i - 1]?.x || p.y !== points[i - 1]?.y);
    if (kept.length > 1) items.push({ shape: "polyline", points: kept, weight: "thin", nodeId, ...(dashed ? { dashed: true } : {}) });
  };
  const dot = (nodeId: string, p: Vec2): void => void items.push({ shape: "circle", center: p, radiusMm: DOT, weight: "thin", nodeId, fill: "solid" });

  /** Centre and bottom edge of a node's cabinet, where it is drawn. */
  const frames: { id: string; rail: TagRail; c: ComposedPartSchematic; cx: number; top: number }[] = [];
  for (const [id, rail] of at.rails) {
    const c = at.composed.get(id);
    if (!c) continue;
    const by = at.movedBy(id) ?? { dx: 0, dy: 0 };
    frames.push({ id, rail, c, cx: (c.bounds.min.x + c.bounds.max.x) / 2 + by.dx, top: c.bounds.min.y + by.dy });
  }
  let corridorX = at.leftX - 6;
  for (const { id, rail, c, cx } of frames) {
    if (!at.bandIds.has(id) && !at.inner.has(id)) corridorX = Math.min(corridorX, cx - reachLeft(elements, id, rail, c.widthMm / 2) - 4);
  }

  // What each net's line must reach: joints on its lane over the units, and heights on its corridor.
  const laneY = (net: string): number => r2(at.laneBaseY + nets.indexOf(net) * NET_LANE);
  const deepY = (net: string): number => r2(at.lowestY - 6 - nets.indexOf(net) * NET_LANE);
  const corridor = (net: string): number => r2(corridorX - nets.indexOf(net) * NET_LANE);
  const reach = nets.map((net) => ({ net, lane: [] as number[], deep: [] as number[], corridor: [] as number[] }));
  const reachOf = (net: string) => reach.find((r) => r.net === net);

  for (const { id, rail, c, cx, top } of frames) {
    const inBand = at.bandIds.has(id);
    const lineY = (net: string): number => (inBand ? laneY(net) : r2(top - rail.tagBottomMm - 3 - rail.nets.indexOf(net) * NET_LANE));
    const joints = new Map<string, number[]>();
    for (const col of rail.columns) {
      const first = col.tags[0];
      const isOwn = first === undefined;
      const x = r2(cx + col.x);
      const from = pt(cx + col.fromX, top);
      const bend = r2(top - (rail.tagTopMm - LEADER_DROP - (Math.max(...rail.columns.map((k) => k.lane)) - col.lane) * LEADER_LANE));
      const tagTop = r2(top - rail.tagTopMm);
      const piece = isOwn ? netPiece(id) : `piece:point:${first.point.id}`;
      const down = col.lane > 0 ? [from, pt(from.x, bend), pt(x, bend)] : [from];
      if (isOwn) line(piece, [...down, pt(x, lineY(id))], true);
      else line(piece, [...down, pt(x, tagTop)], false);
      let y = tagTop;
      for (const r of col.tags) {
        if (y !== tagTop) line(`piece:point:${r.point.id}`, [pt(x, y + TAG_GAP_Y), pt(x, y)], false);
        tag(items, r, x, y, col.widthMm);
        pieces[`piece:point:${r.point.id}`] = { elementId: r.olderRecordId ?? r.point.id, elementIds: [r.olderRecordId ?? r.point.id, ...(r.host ? [r.host.id] : [])], name: `Control point ${r.point.tag} ${r.point.name}` };
        y = r2(y - TAG_HEIGHT - TAG_GAP_Y);
      }
      if (!isOwn && col.controllerId) line(netPiece(col.controllerId), [pt(x, y + TAG_GAP_Y), pt(x, lineY(col.controllerId))], true);
      if (col.controllerId) joints.set(col.controllerId, [...(joints.get(col.controllerId) ?? []), x]);
    }
    for (const net of rail.nets) {
      const xs = joints.get(net) ?? [];
      for (const x of xs) dot(netPiece(net), pt(x, lineY(net)));
      if (inBand) {
        reachOf(net)?.lane.push(...xs);
        continue;
      }
      // A unit whose points all land on its own controller needs no line past itself.
      const alone = [...at.rails].every(([other, r]) => other === id || !r.nets.includes(net));
      const y = lineY(net);
      const side = at.inner.get(id);
      let left = Math.min(...xs);
      if (!alone) {
        const lane = side ? r2(cx - reachLeft(elements, id, rail, c.widthMm / 2) - 3 - rail.nets.indexOf(net) * 3) : corridor(net);
        left = lane;
        if (side) {
          const end = side === "up" ? laneY(net) : deepY(net);
          line(netPiece(net), [pt(lane, y), pt(lane, end)], true);
          reachOf(net)?.[side === "up" ? "lane" : "deep"].push(lane);
        } else reachOf(net)?.corridor.push(y);
        if (net !== id) {
          const text = `TO ${controlName(elements, net)}`;
          items.push({ shape: "text", at: pt(cx - reachLeft(elements, id, rail, c.widthMm / 2) + 0.5, y + 4.6), widthMm: r2(text.length * TAG_CHAR_MM + 1), lines: [{ text }], nodeId: netPiece(net), role: "conductor" });
        }
      }
      line(netPiece(net), [pt(left, y), pt(Math.max(...xs), y)], true);
    }
  }

  for (const { net, lane, deep, corridor: heights } of reach) {
    const cxLane = corridor(net);
    const usesCorridor = heights.length > 0;
    for (const [xs, y] of [[lane, laneY(net)], [deep, deepY(net)]] as const) {
      if (xs.length === 0) continue;
      const all = usesCorridor ? [...xs, cxLane] : xs;
      line(netPiece(net), [pt(Math.min(...all), y), pt(Math.max(...all), y)], true);
      for (const x of xs) if (x !== Math.min(...all) && x !== Math.max(...all)) dot(netPiece(net), pt(x, y));
      if (usesCorridor) heights.push(y);
    }
    if (heights.length > 1) {
      line(netPiece(net), [pt(cxLane, Math.min(...heights)), pt(cxLane, Math.max(...heights))], true);
      for (const y of heights) if (y !== Math.min(...heights) && y !== Math.max(...heights)) dot(netPiece(net), pt(cxLane, y));
    }
    const links = [...new Set(taggedPoints(elements).flatMap((r) => (r.controller?.id === net && r.link ? [r.link.id] : [])))];
    pieces[netPiece(net)] = { elementId: (links[0] ?? net) as ElementId, elementIds: [...links, net as ElementId], name: `Control signal to ${controlName(elements, net)}` };
  }
  return { items, pieces };
}

/** One tag: the point's mark over its type. A wired input or output is a box; a network value has cut corners. */
function tag(items: OneLineItem[], r: ResolvedControlPoint, x: number, top: number, columnWidth: number): void {
  const w = Math.min(columnWidth, tagWidth(r));
  const nodeId = `piece:point:${r.point.id}`;
  const [l, rt, b, mid] = [x - w / 2, x + w / 2, top - TAG_HEIGHT, top - TAG_HEIGHT / 2];
  const cut = 1.6;
  const points = isHardwarePoint(r.point.type)
    ? [pt(l, top), pt(rt, top), pt(rt, b), pt(l, b)]
    : [pt(l + cut, top), pt(rt - cut, top), pt(rt, top - cut), pt(rt, b + cut), pt(rt - cut, b), pt(l + cut, b), pt(l, b + cut), pt(l, top - cut)];
  items.push(
    { shape: "polyline", points, closed: true, weight: "medium", nodeId, fill: "mask" },
    { shape: "line", points: [pt(l, mid), pt(rt, mid)], weight: "thin", nodeId },
    { shape: "text", at: pt(l, top - 0.2), widthMm: w, lines: [{ text: r.point.tag, bold: true }], nodeId, align: "center" },
    { shape: "text", at: pt(l, mid - 0.2), widthMm: w, lines: [{ text: r.point.type }], nodeId, align: "center" },
  );
}
