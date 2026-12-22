import { levelElevationIn } from "../placement/top-tie";
import { isPlaced } from "../placement/types";
import { registerRevisionCarry } from "../revision-carry";
import { recordsOfKinds } from "../store";
import { asElementId, type BimElement, type ElementId, type PartInstance, type Vec2 } from "../types";
import { dir3, hostHalfWidth, sub3 } from "./geometry";
import type { RunPoint, RunSegment } from "./types";

/**
 * Straight runs by level and plan cell, for "which runs are near
 * this point" without reading the model: connect-into's nearest run, the "+"
 * grip's candidates. Built once per element record from the run kind's own
 * list, then carried onto each next revision with only the changed runs
 * re-filed, so a read after an edit costs the few cells it looks at.
 */

type Elements = Readonly<Record<string, BimElement>>;

const CELL_MM = 4000;
const MAX_DEPTH = 64;
const NONE: readonly ElementId[] = Object.freeze([]);

interface Box {
  readonly levelId: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

interface Layer {
  readonly parent: Layer | null;
  readonly boxes: ReadonlyMap<string, Box | null>;
  readonly cells: ReadonlyMap<string, readonly ElementId[]>;
  readonly depth: number;
}

type IndexedKind = "part" | "run_segment";

function boxOf(kind: IndexedKind, el: BimElement | undefined): Box | null {
  if (kind === "part") {
    if (el?.kind !== "part" || !isPlaced(el)) return null;
    const { x, y } = el.position;
    // Parts can have the same physical height from different reference levels.
    // Keep a single plan index and filter level-specific queries after lookup.
    return { levelId: "", x0: x, y0: y, x1: x, y1: y };
  }
  if (el?.kind !== "run_segment") return null;
  const pad = hostHalfWidth(el.size);
  return {
    levelId: el.levelId,
    x0: Math.min(el.start.x, el.end.x) - pad,
    y0: Math.min(el.start.y, el.end.y) - pad,
    x1: Math.max(el.start.x, el.end.x) + pad,
    y1: Math.max(el.start.y, el.end.y) + pad,
  };
}

const cellKey = (levelId: string, cx: number, cy: number) => `${levelId}|${cx}|${cy}`;

function keysOf(b: Box): string[] {
  const out: string[] = [];
  for (let x = Math.floor(b.x0 / CELL_MM); x <= Math.floor(b.x1 / CELL_MM); x++) {
    for (let y = Math.floor(b.y0 / CELL_MM); y <= Math.floor(b.y1 / CELL_MM); y++) out.push(cellKey(b.levelId, x, y));
  }
  return out;
}

const sameBox = (a: Box | null, b: Box | null) => a === b || (a !== null && b !== null && a.levelId === b.levelId && a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1);

function lookupBox(layer: Layer, id: string): Box | null {
  for (let l: Layer | null = layer; l; l = l.parent) {
    const hit = l.boxes.get(id);
    if (hit !== undefined) return hit;
  }
  return null;
}

function lookupCell(layer: Layer, key: string): readonly ElementId[] {
  for (let l: Layer | null = layer; l; l = l.parent) {
    const hit = l.cells.get(key);
    if (hit) return hit;
  }
  return NONE;
}

function build(kind: IndexedKind, elements: Elements): Layer {
  const boxes = new Map<string, Box | null>();
  const cells = new Map<string, ElementId[]>();
  for (const el of recordsOfKinds(elements, [kind])) {
    const b = boxOf(kind, el);
    if (!b) continue;
    boxes.set(el.id, b);
    for (const key of keysOf(b)) {
      const list = cells.get(key);
      if (list) list.push(el.id);
      else cells.set(key, [el.id]);
    }
  }
  return { parent: null, boxes, cells, depth: 0 };
}

function fold(layer: Layer): Layer {
  const chain: Layer[] = [];
  for (let l: Layer | null = layer; l; l = l.parent) chain.push(l);
  const boxes = new Map<string, Box | null>();
  const cells = new Map<string, readonly ElementId[]>();
  for (let i = chain.length - 1; i >= 0; i--) {
    for (const [k, v] of chain[i]?.boxes ?? []) boxes.set(k, v);
    for (const [k, v] of chain[i]?.cells ?? []) cells.set(k, v);
  }
  return { parent: null, boxes, cells, depth: 0 };
}

function derive(kind: IndexedKind, base: Layer, to: Elements, changedIds: readonly string[]): Layer {
  const boxes = new Map<string, Box | null>();
  const cells = new Map<string, ElementId[]>();
  const cellFor = (key: string): ElementId[] => {
    let list = cells.get(key);
    if (!list) {
      list = [...lookupCell(base, key)];
      cells.set(key, list);
    }
    return list;
  };
  for (const id of changedIds) {
    const was = lookupBox(base, id);
    const el = to[id];
    const now = boxOf(kind, el);
    if (sameBox(was, now)) continue;
    if (was) {
      for (const key of keysOf(was)) {
        const list = cellFor(key);
        const at = list.indexOf(asElementId(id));
        if (at >= 0) list.splice(at, 1);
      }
    }
    if (now && el) for (const key of keysOf(now)) cellFor(key).push(el.id);
    boxes.set(id, now);
  }
  if (boxes.size === 0) return base;
  const next: Layer = { parent: base, boxes, cells, depth: base.depth + 1 };
  return next.depth > MAX_DEPTH ? fold(next) : next;
}

/** Separate lazy layers keep a run-only query from reading any parts, and vice versa. */
function cellQuery(kind: IndexedKind, name: string) {
  const cache = new WeakMap<Elements, Layer>();
  registerRevisionCarry(name, (from, to, changedIds) => {
    const held = cache.get(from);
    if (!held || cache.has(to)) return;
    cache.set(to, derive(kind, held, to, changedIds));
  });
  return (elements: Elements, levelId: string, p: Vec2, radiusMm: number): ReadonlySet<ElementId> => {
    const ids = new Set<ElementId>();
    if (radiusMm < 0 || ![p.x, p.y, radiusMm].every(Number.isFinite)) return ids;
    let layer = cache.get(elements);
    if (!layer) {
      layer = build(kind, elements);
      cache.set(elements, layer);
    }
    for (const key of keysOf({ levelId, x0: p.x - radiusMm, y0: p.y - radiusMm, x1: p.x + radiusMm, y1: p.y + radiusMm })) {
      for (const id of lookupCell(layer, key)) ids.add(id);
    }
    return ids;
  };
}

const runCandidates = cellQuery("run_segment", "kernel.run_cells");
const partCandidates = cellQuery("part", "kernel.part_cells");

/** Placed parts whose insertion points lie within the plan radius, across datums when levelId is null. */
export function partsNear(elements: Elements, levelId: string | null, p: Vec2, radiusMm: number): PartInstance[] {
  const found: PartInstance[] = [];
  for (const id of partCandidates(elements, "", p, radiusMm)) {
    const part = elements[id];
    if (part?.kind === "part" && (levelId === null || part.levelId === levelId) && Math.hypot(part.position.x - p.x, part.position.y - p.y) <= radiusMm) found.push(part);
  }
  return found;
}

/** Height of a part's insertion point over another reference level. Unknown datums cannot match. */
export function partOffsetOnLevel(elements: Elements, part: PartInstance, levelId: string): number | null {
  if (part.levelId === levelId) return part.offsetMm;
  const elevation = levelElevationIn(elements);
  const from = elevation(part.levelId);
  const to = elevation(asElementId(levelId));
  return from === null || to === null ? null : part.offsetMm + (from - to);
}

/** Plan distance from a point to a straight run's centreline, mm. */
export function planDistanceToRun(p: Vec2, seg: Pick<RunSegment, "start" | "end">): number {
  const ax = seg.end.x - seg.start.x;
  const ay = seg.end.y - seg.start.y;
  const len2 = ax * ax + ay * ay;
  const k = len2 < 1e-9 ? 0 : Math.min(1, Math.max(0, ((p.x - seg.start.x) * ax + (p.y - seg.start.y) * ay) / len2));
  return Math.hypot(seg.start.x + ax * k - p.x, seg.start.y + ay * k - p.y);
}

/**
 * Straight runs on `levelId` whose plan box comes within `radiusMm` of `p`,
 * nearest centreline first (ties by id), each listed once. Reads only the
 * cells the circle covers.
 */
export function runsNear(elements: Elements, levelId: string, p: Vec2, radiusMm: number, keep: (seg: RunSegment) => boolean = () => true): RunSegment[] {
  const found: Array<{ seg: RunSegment; d: number }> = [];
  for (const id of runCandidates(elements, levelId, p, radiusMm)) {
    const el = elements[id];
    if (el?.kind !== "run_segment" || !keep(el)) continue;
    const d = planDistanceToRun(p, el);
    if (d <= radiusMm) found.push({ seg: el, d });
  }
  found.sort((a, b) => a.d - b.d || (a.seg.id < b.seg.id ? -1 : a.seg.id > b.seg.id ? 1 : 0));
  return found.map((f) => f.seg);
}

/** One open end of a straight run segment found by `openEndsNear`. */
export interface OpenRunEnd {
  readonly elementId: ElementId;
  readonly port: "start" | "end";
  readonly position: RunPoint;
  readonly direction: RunPoint;
  readonly distanceMm: number;
  readonly segment: RunSegment;
}

/** Optional filter criteria for `openEndsNear`. */
export interface OpenEndsNearFilter {
  readonly domain?: RunSegment["domain"];
  readonly systemId?: string;
  readonly excludeElementIds?: ReadonlySet<string> | readonly string[];
  readonly predicate?: (seg: RunSegment, port: "start" | "end") => boolean;
}

/**
 * Open ends of straight runs on `levelId` within `radiusMm` of `point` in plan,
 * backed by the 4 m spatial cell grid (`runsNear`) for O(local_cells) lookup,
 * sorted nearest first (ties by element id then port).
 */
export function openEndsNear(
  elements: Elements,
  levelId: string,
  point: Vec2,
  radiusMm: number,
  filter?: OpenEndsNearFilter | ((seg: RunSegment, port: "start" | "end") => boolean),
): OpenRunEnd[] {
  const fn = typeof filter === "function" ? filter : filter?.predicate;
  const domain = typeof filter === "function" ? undefined : filter?.domain;
  const systemId = typeof filter === "function" ? undefined : filter?.systemId;
  const excluded =
    typeof filter === "function" || !filter?.excludeElementIds
      ? null
      : filter.excludeElementIds instanceof Set
        ? filter.excludeElementIds
        : new Set(filter.excludeElementIds);

  const candidates = runsNear(elements, levelId, point, radiusMm, (seg) => {
    if (seg.links.start && seg.links.end) return false;
    if (domain !== undefined && seg.domain !== domain) return false;
    if (systemId !== undefined && seg.systemId !== systemId) return false;
    if (excluded?.has(seg.id)) return false;
    return true;
  });

  const out: OpenRunEnd[] = [];
  for (const seg of candidates) {
    if (!seg.links.start) {
      const d = Math.hypot(seg.start.x - point.x, seg.start.y - point.y);
      if (d <= radiusMm && (!fn || fn(seg, "start"))) {
        out.push({
          elementId: seg.id,
          port: "start",
          position: seg.start,
          direction: dir3(sub3(seg.start, seg.end)),
          distanceMm: d,
          segment: seg,
        });
      }
    }
    if (!seg.links.end) {
      const d = Math.hypot(seg.end.x - point.x, seg.end.y - point.y);
      if (d <= radiusMm && (!fn || fn(seg, "end"))) {
        out.push({
          elementId: seg.id,
          port: "end",
          position: seg.end,
          direction: dir3(sub3(seg.end, seg.start)),
          distanceMm: d,
          segment: seg,
        });
      }
    }
  }
  out.sort((a, b) => a.distanceMm - b.distanceMm || (a.elementId < b.elementId ? -1 : a.elementId > b.elementId ? 1 : a.port < b.port ? -1 : a.port > b.port ? 1 : 0));
  return out;
}
