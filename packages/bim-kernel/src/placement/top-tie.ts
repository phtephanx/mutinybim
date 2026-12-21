import { lineLevelId } from "../joins/rows";
import { elementsOfKind } from "../store";
import type { BimElement, Column, ElementId, Level } from "../types";
import type { LinePlacement, PointPlacement, SurfaceBinding } from "./geometric";

/**
 * A line- or point-placed element whose top is tied to a level: its body runs
 * from its base level (plus its base offset) up to the top level (plus
 * `topOffsetMm`), and follows either level when it moves. Kernel rows say
 * where each kind keeps its height; a kind with no row derives its top on
 * read.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** A placement whose top can tie to a level (line or point). */
export type TopTiePlacement = LinePlacement | PointPlacement;

/** Where a kind keeps the height a top tie writes. */
export interface TopTieRow {
  readonly kind: string;
  readonly height: (el: BimElement) => number | null;
  readonly withHeight: (el: BimElement, heightMm: number) => BimElement;
}

const ROWS = new Map<string, TopTieRow>();

ROWS.set("wall", {
  kind: "wall",
  height: (el) => (el.kind === "wall" ? el.height : null),
  withHeight: (el, heightMm) => (el.kind === "wall" ? { ...el, height: heightMm } : el),
});

ROWS.set("column", {
  kind: "column",
  height: (el) => (el.kind === "column" && typeof el.height === "number" ? el.height : null),
  withHeight: (el, heightMm) => (el.kind === "column" ? { ...el, height: heightMm } : el),
});

export function topTieRow(kind: string): TopTieRow | undefined {
  return ROWS.get(kind);
}

/** Lowest body a tie may give: below this the top level is at or under the base. */
export const MIN_TIED_HEIGHT_MM = 1;

/** The element's placement when its top is tied to a level, else null. */
export function topTieOf(el: BimElement): TopTiePlacement | null {
  const p = "placement" in el ? el.placement : undefined;
  return p && typeof p === "object" && (p.kind === "line" || p.kind === "point") && typeof p.topLevelId === "string" ? p : null;
}

/**
 * The body height a tied placement gives, or null when it isn't tied, a level
 * is missing, or the top level isn't above the base. `elevation` reads a
 * level's elevation (a level change in progress passes its new ones).
 */
export function tiedHeightMm(p: TopTiePlacement, elevation: (levelId: ElementId) => number | null): number | null {
  if (p.topLevelId === undefined) return null;
  const base = elevation(p.levelId);
  const top = elevation(p.topLevelId);
  if (base === null || top === null) return null;
  const baseOffset = p.kind === "line" ? p.startOffsetMm : p.offsetMm;
  const height = Math.round(top + (p.topOffsetMm ?? 0) - (base + baseOffset));
  return height >= MIN_TIED_HEIGHT_MM ? height : null;
}

export interface ColumnSpan {
  readonly baseZMm: number;
  readonly topZMm: number;
  readonly heightMm: number;
  readonly topLevelId: ElementId | null;
}

/** Drawing callers may supply a presentation height when no top can be resolved. */
export function columnVerticalSpan(elements: Elements, el: Column, fallbackFloorMm: number, defaultHeightMm = 10 * 304.8): ColumnSpan {
  const { baseZMm, span } = columnSpanOf(elements, el, fallbackFloorMm);
  return span ?? { baseZMm, topZMm: baseZMm + defaultHeightMm, heightMm: defaultHeightMm, topLevelId: null };
}

/** Physical checks cannot infer a top from a viewer's default storey height. */
export function resolvedColumnSpan(elements: Elements, el: Column, fallbackFloorMm: number): ColumnSpan | null {
  const p = el.placement;
  if (p && elements[p.levelId]?.kind !== "level") return null;
  if (p && (p.kind === "point" || p.kind === "line") && p.topLevelId !== undefined && elements[p.topLevelId]?.kind !== "level") return null;
  return columnSpanOf(elements, el, fallbackFloorMm).span;
}

function columnSpanOf(elements: Elements, el: Column, fallbackFloorMm: number): { baseZMm: number; span: ColumnSpan | null } {
  const p = el.placement;
  const baseLevel = p ? elements[p.levelId] : undefined;
  const levelZ = baseLevel?.kind === "level" ? baseLevel.elevationMm : fallbackFloorMm;
  const baseOffset = p?.kind === "point" ? p.offsetMm : p?.kind === "line" ? Math.min(p.startOffsetMm, p.endOffsetMm) : 0;
  const baseZMm = levelZ + baseOffset;

  if (p && (p.kind === "point" || p.kind === "line") && p.topLevelId !== undefined) {
    const topLvl = elements[p.topLevelId];
    if (topLvl?.kind === "level") {
      const topZMm = topLvl.elevationMm + (p.topOffsetMm ?? 0);
      if (topZMm > baseZMm) return { baseZMm, span: { baseZMm, topZMm, heightMm: topZMm - baseZMm, topLevelId: topLvl.id } };
    }
  }
  if (typeof el.height === "number" && Number.isFinite(el.height) && el.height > 0) {
    return { baseZMm, span: { baseZMm, topZMm: baseZMm + el.height, heightMm: el.height, topLevelId: null } };
  }
  if (p?.kind === "line") {
    const lineTop = levelZ + Math.max(p.startOffsetMm, p.endOffsetMm);
    if (lineTop > baseZMm) return { baseZMm, span: { baseZMm, topZMm: lineTop, heightMm: lineTop - baseZMm, topLevelId: null } };
  }
  const searchAbove = Math.max(levelZ, baseZMm);
  let nextLevel: Level | null = null;
  for (const l of elementsOfKind(elements, "level")) {
    if (l.elevationMm > searchAbove + 1 && (!nextLevel || l.elevationMm < nextLevel.elevationMm)) nextLevel = l;
  }
  if (nextLevel) {
    return { baseZMm, span: { baseZMm, topZMm: nextLevel.elevationMm, heightMm: nextLevel.elevationMm - baseZMm, topLevelId: nextLevel.id } };
  }
  return { baseZMm, span: null };
}

/** A level's elevation in `elements`, or null when it isn't a level. */
export function levelElevationIn(elements: Elements): (levelId: ElementId) => number | null {
  return (id) => {
    const l = elements[id];
    return l?.kind === "level" ? l.elevationMm : null;
  };
}

/** The element with its tied height written, or null when nothing changes (not tied, no row, same height, or no valid height). */
export function withTiedHeight(el: BimElement, elevation: (levelId: ElementId) => number | null): BimElement | null {
  const p = topTieOf(el);
  const row = p ? ROWS.get(el.kind) : undefined;
  if (!p || !row) return null;
  const h = tiedHeightMm(p, elevation);
  if (h === null || row.height(el) === h) return null;
  return row.withHeight(el, h);
}

/** True when `el`'s body depends on one of `levelIds` (its base or its tied top). */
export function tiedToAny(el: BimElement, levelIds: ReadonlySet<ElementId>): boolean {
  const p = topTieOf(el);
  return p !== null && ROWS.has(el.kind) && ((p.topLevelId !== undefined && levelIds.has(p.topLevelId)) || levelIds.has(p.levelId));
}

/**
 * The element's line placement to edit its top on: its own, or for an older
 * wall stored without one, its centreline on its base level. Null for other
 * kinds, or a wall whose level can't be found.
 */
export function editableLinePlacement(el: BimElement, elements: Elements): LinePlacement | null {
  const p = "placement" in el ? el.placement : undefined;
  if (p && typeof p === "object" && p.kind === "line") return p;
  if (el.kind !== "wall" || p) return null;
  const levelId = lineLevelId(el, elements);
  return levelId === "" ? null : { kind: "line", levelId, start: el.start, end: el.end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" };
}

/** A line's new top: up to a level (an offset above it, negative below), or to a surface over it. */
export type LineTop = { readonly topLevelId: ElementId; readonly offsetMm?: number } | { readonly surface: SurfaceBinding };

/** A line's new base: on its level raised by an offset (both ends), or on a surface under it. */
export type LineBase = { readonly offsetMm: number } | { readonly surface: SurfaceBinding };

/** The line less its top: no level and no surface, so its height is the element's own. */
export function withoutLineTop(p: LinePlacement): LinePlacement {
  const { topLevelId: _level, topOffsetMm: _offset, topSurface: _surface, ...untied } = p;
  return untied;
}

/**
 * The line with its top replaced: a level or a surface, never both. Its
 * base, ends, justification and roll stay. The editor's Top field and the
 * script kit's `building.setWallTop` both build their placement here.
 */
export function withLineTop(p: LinePlacement, top: LineTop): LinePlacement {
  const untied = withoutLineTop(p);
  if ("surface" in top) return { ...untied, topSurface: top.surface };
  return { ...untied, topLevelId: top.topLevelId, ...(top.offsetMm ? { topOffsetMm: top.offsetMm } : {}) };
}

/**
 * The line with its base replaced: an offset sets both ends' heights above
 * the level and drops a surface base; a surface base keeps the stored end
 * offsets (the surface works them out). Its top, ends, justification and
 * roll stay. Shared by the editor's Base field and `building.setWallBase`.
 */
export function withLineBase(p: LinePlacement, base: LineBase): LinePlacement {
  const { baseSurface: _surface, ...rest } = p;
  if ("surface" in base) return { ...rest, baseSurface: base.surface };
  return { ...rest, startOffsetMm: base.offsetMm, endOffsetMm: base.offsetMm };
}

/** The level a tied element's top follows, or null when it isn't tied or the level is gone. */
export function topLevelOf(el: BimElement, elements: Elements): Level | null {
  const p = topTieOf(el);
  const l = p?.topLevelId ? elements[p.topLevelId] : undefined;
  return l?.kind === "level" ? l : null;
}
