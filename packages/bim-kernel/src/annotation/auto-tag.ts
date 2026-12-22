import { documentIndex } from "../commands/views";
import { effectiveCrop } from "../crop";
import { automaticSpaceLabelsShown, planPrintedText, spaceLabelAnchorInView, spaceLabelLines, view3dShownElements, viewCropAndWindow, visibleViewLevelElements } from "../drawing/views";
import { viewModelLevel } from "../levels";
import { spacesOnLevel } from "../spaces/space-index";
import { elementsOfKind } from "../store";
import { elementSolid, meshAabbCorners, type ElementSolid } from "../drawing/solids";
import { beamDimensions } from "../elements/read";
import { addOnRun, addOnTagCategory } from "./addon-kinds";
import { MEMBER_TAG_CATEGORIES, memberCategoryOf, type MemberTagCategory } from "./members";
import { HEAD_RADIUS_MM, planReferenceViews, planReferenceClip, sectionMarkLinework } from "./callouts";
import type { DrawingItem } from "../documents";
import type { BimElement, ModelState, Vec2, ViewElement } from "../types";
import type { Primitive } from "../drawing/sheet";
import { anchorInView, defaultTagStyleFor, dimensionLabels, dimensionPoints, drawDimension, isGasRun, isPointInsideHostArea, paperTextWidth, tagFieldValue, tagHeadBox, tagItemBox, tagLines, tagRotationDeg, tagShape, tagTextSizeMm, type AnnotationBox, type TagSpec, type TagTemplate } from "./annotations";
import { derivedId } from "../derived-id";
import { bodyInView, bodyOutlineInView, bodySeenAt, noteIn3dView, seenBodyPoints, solidIn3d, tagTargetInView3d, view3dAnnotationProblem } from "./view3d-anchors";

/**
 * Tag everything of some categories in a view, deterministically: elements in
 * a fixed order (top to bottom, left to right on paper), each tried at a fixed
 * list of candidate positions around it, the first that overlaps no linework
 * and no annotation (existing or just placed) wins. Then a bounded repair
 * pass: a tag left without a spot may take one held by up to two tags of the
 * same run, when each of those has another clear spot of its own (#718).
 * Existing tags never move. No randomness, no global optimisation.
 *
 * Members of the building's frame and fabric (beams, columns, walls, slabs,
 * footings) are tagged by their mark (#1238): a line member at midspan, clear
 * of the members beside it. One without a mark is skipped, not tagged "?".
 * `dedupeBy` gives a piece made of several elements (a flange and its stems,
 * all one mark) a single tag.
 */

/**
 * The members tagged by mark (`MEMBER_TAG_CATEGORIES`): a frame's and the
 * fabric's pieces. Asked for by name only, never part of Tag all: a placed tag
 * replaces the plan's own label for its element, and a framing or foundation
 * plan's labels already print each member's size.
 */
export { MEMBER_TAG_CATEGORIES, type MemberTagCategory } from "./members";

/** What Tag all tags. */
export const AUTO_TAG_CATEGORIES = ["duct", "pipe", "air_terminal", "equipment", "fixture", "part", "room", "space", "opening"] as const;
export type AutoTagCategory = (typeof AUTO_TAG_CATEGORIES)[number] | MemberTagCategory;

const MEMBERS: ReadonlySet<string> = new Set(MEMBER_TAG_CATEGORIES);

export interface AutoTagOptions {
  readonly categories: readonly AutoTagCategory[];
  /** Leave elements that already carry a tag in this view alone (default true). */
  readonly skipTagged?: boolean;
  /** Leaders: always, never, or only when the tag sits away from its element (default). */
  readonly leader?: "always" | "never" | "when_away";
  /** Skip run pieces shorter than this on paper (default 12 mm): too short to label. */
  readonly minRunPaperMm?: number;
  readonly textSizeMm?: number;
  /** Prefix for new item ids (stable per call so a retry makes the same ids). */
  readonly idPrefix: string;
  readonly limit?: number;
  /** Duct size tags say the insulation too: 24"x12" (1" liner). */
  readonly ductInsulationInTags?: boolean;
  /** Insulated pipe size tags say the insulation too: 2" (1" ins.). Bare pipe keeps the plain size tag. */
  readonly pipeInsulationInTags?: boolean;
  /** Every new tag uses this tag style. Absent: each takes the default style for its kind, if one is set. */
  readonly styleId?: string;
  /** Only these elements get a tag (the rest of the view still counts as obstacles). */
  readonly onlyElementIds?: ReadonlySet<string>;
  /** Annotations that are not obstacles: the tag being moved itself. */
  readonly ignoreItemIds?: ReadonlySet<string>;
  /** Use this tag spec (an existing tag's) instead of building one from the category. */
  readonly specFor?: (elementId: string) => TagSpec | null;
  /**
   * One tag per value of this tag field (usually "mark"): elements that share it
   * are one piece (a double tee's flange and stems), so the first with a clear
   * spot is tagged and the rest are skipped. With `skipTagged`, a value already
   * tagged in the view counts. Elements with no value are tagged as usual.
   */
  readonly dedupeBy?: string;
}

/** Why a skipped element was left out, for a caller that sorts them: it has no mark to print, or its piece already carries a tag (`dedupeBy`). Absent: every other reason. */
export type AutoTagSkipCode = "no_mark" | "same_piece";

const isSizeTemplate = (t: TagTemplate) => t === "duct_size" || t === "duct_size_insulation" || t === "pipe_size" || t === "pipe_size_insulation";

export interface AutoTagPlan {
  /** `crosses`: the grid lines or section cuts (ids), or the plan's own printed words (`the plan's label "…"`), a tag had to sit across because no spot clear of them was free; absent when clear. */
  /** `placedBy`: the pass that found the tag its spot when that wasn't the first pass: "repair" (it pushed this run's tags aside) or "last_resort" (it crosses a grid line or section cut); absent for the first pass. */
  readonly items: ReadonlyArray<{ readonly itemId: string; readonly elementId: string; readonly text: string; readonly at: Vec2; readonly tag: TagSpec; readonly crosses?: readonly string[]; readonly placedBy?: "repair" | "last_resort" }>;
  readonly skipped: ReadonlyArray<{ readonly elementId: string; readonly reason: string; readonly code?: AutoTagSkipCode }>;
  readonly alreadyTagged: number;
}

function categoryOf(model: Pick<ModelState, "elements">, el: BimElement): AutoTagCategory | null {
  switch (el.kind) {
    case "run_segment":
      return el.domain === "pipe" ? "pipe" : el.domain === "duct" ? "duct" : null;
    case "part": {
      const type = model.elements[el.typeId];
      const cat = type?.kind === "part_type" ? type.definition.category : "generic";
      if (cat === "air_terminal") return "air_terminal";
      if (cat === "plumbing_fixture") return "fixture";
      if (cat === "mechanical_equipment" || cat === "electrical_equipment") return "equipment";
      return "part";
    }
    case "room":
      return "room";
    case "space":
      return "space";
    case "opening":
      return "opening";
    case "beam":
    case "column":
    case "wall":
    case "slab":
      return memberCategoryOf(el);
    case "component":
      return memberCategoryOf(el) ?? addOnTagCategory(el);
    default: {
      return addOnTagCategory(el);
    }
  }
}

const TEMPLATE_FOR: Record<AutoTagCategory, TagTemplate> = {
  duct: "duct_size",
  pipe: "pipe_size",
  air_terminal: "air_terminal",
  equipment: "equipment",
  fixture: "fixture",
  part: "mark",
  room: "name_number",
  space: "name_number",
  opening: "mark",
  beam: "mark",
  column: "mark",
  wall: "mark",
  slab: "mark",
  footing: "mark",
};

/** Paper boxes and segments a candidate must stay clear of. Bucketed on a grid so each check reads a few cells. */
class Obstacles {
  private readonly cells = new Map<string, Array<AnnotationBox | Seg>>();
  constructor(private readonly cell = 10) {}
  private keys(min: Vec2, max: Vec2): string[] {
    const out: string[] = [];
    for (let x = Math.floor(min.x / this.cell); x <= Math.floor(max.x / this.cell); x++)
      for (let y = Math.floor(min.y / this.cell); y <= Math.floor(max.y / this.cell); y++) out.push(`${x},${y}`);
    return out;
  }
  private put(min: Vec2, max: Vec2, o: AnnotationBox | Seg): void {
    for (const k of this.keys(min, max)) {
      const list = this.cells.get(k);
      if (list) list.push(o);
      else this.cells.set(k, [o]);
    }
  }
  addBox(box: AnnotationBox): void {
    this.put(box.min, box.max, box);
  }
  /**
   * `soft`: a grid line or section cut, which a tag may cross as a last resort (never a wall or run).
   * `square`: the band stops at the segment's ends (a beam in plan), instead of running on past
   * them by its half-width, which for a wide member (a double tee) would cover the girder it bears on.
   */
  addSegment(a: Vec2, b: Vec2, half: number, id: string, soft = false, square = false): void {
    // Long runs would touch many cells; split them so each piece stays local.
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (this.cell * 4)));
    for (let i = 0; i < steps; i++) {
      const p = { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps };
      const q = { x: a.x + ((b.x - a.x) * (i + 1)) / steps, y: a.y + ((b.y - a.y) * (i + 1)) / steps };
      this.put({ x: Math.min(p.x, q.x) - half, y: Math.min(p.y, q.y) - half }, { x: Math.max(p.x, q.x) + half, y: Math.max(p.y, q.y) + half }, { a: p, b: q, half, id, soft, ...(square ? { square } : {}) });
    }
  }
  hits(box: AnnotationBox, ignore?: TagHost, hardOnly = false): boolean {
    for (const k of this.keys(box.min, box.max)) {
      for (const o of this.cells.get(k) ?? []) {
        if ("itemId" in o) {
          if (o.min.x < box.max.x && o.max.x > box.min.x && o.min.y < box.max.y && o.max.y > box.min.y) return true;
        } else {
          // The element's own line is no obstacle; a grid line or section cut along it still is.
          if ((hardOnly && o.soft) || (ignore && ignoresSegment(o, ignore))) continue;
          if (segHitsBox(o, box)) return true;
        }
      }
    }
    return false;
  }
  /** What a box runs into: the ids of the annotations, footprints and lines (walls, runs, grids, section cuts) under it. */
  blockers(box: AnnotationBox, ignore?: TagHost): string[] {
    const ids = new Set<string>();
    for (const k of this.keys(box.min, box.max)) {
      for (const o of this.cells.get(k) ?? []) {
        if ("itemId" in o) {
          if (o.min.x < box.max.x && o.max.x > box.min.x && o.min.y < box.max.y && o.max.y > box.min.y) ids.add(o.itemId);
        } else if (!ids.has(o.id) && !(ignore && ignoresSegment(o, ignore))) {
          if (segHitsBox(o, box)) ids.add(o.id);
        }
      }
    }
    return [...ids].sort();
  }
  /** The grid lines and section cuts a box crosses. */
  softCrossed(box: AnnotationBox): string[] {
    const ids = new Set<string>();
    for (const k of this.keys(box.min, box.max))
      for (const o of this.cells.get(k) ?? []) {
        if ("itemId" in o || !o.soft || ids.has(o.id)) continue;
        if (segmentHitsBox(o.a, o.b, { min: { x: box.min.x - o.half, y: box.min.y - o.half }, max: { x: box.max.x + o.half, y: box.max.y + o.half } })) ids.add(o.id);
      }
    return [...ids].sort();
  }
}

type Seg = { a: Vec2; b: Vec2; half: number; id: string; soft: boolean; square?: boolean };

/** Does a box touch a segment's band: half its width each side, round past its ends, or stopping at them when `square`. */
function segHitsBox(o: Seg, box: { min: Vec2; max: Vec2 }): boolean {
  if (!o.square) return segmentHitsBox(o.a, o.b, { min: { x: box.min.x - o.half, y: box.min.y - o.half }, max: { x: box.max.x + o.half, y: box.max.y + o.half } });
  // Separating axes between the box and the band's rectangle: x, y, along and across the band.
  const hl = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) / 2;
  const u = hl > 0 ? { x: (o.b.x - o.a.x) / (2 * hl), y: (o.b.y - o.a.y) / (2 * hl) } : { x: 1, y: 0 };
  const n = { x: -u.y, y: u.x };
  const d = { x: (o.a.x + o.b.x) / 2 - (box.min.x + box.max.x) / 2, y: (o.a.y + o.b.y) / 2 - (box.min.y + box.max.y) / 2 };
  const ex = (box.max.x - box.min.x) / 2;
  const ey = (box.max.y - box.min.y) / 2;
  if (Math.abs(d.x) >= ex + Math.abs(u.x) * hl + Math.abs(n.x) * o.half) return false;
  if (Math.abs(d.y) >= ey + Math.abs(u.y) * hl + Math.abs(n.y) * o.half) return false;
  if (Math.abs(d.x * u.x + d.y * u.y) >= hl + ex * Math.abs(u.x) + ey * Math.abs(u.y)) return false;
  return Math.abs(d.x * n.x + d.y * n.y) < o.half + ex * Math.abs(n.x) + ey * Math.abs(n.y);
}

type TagHost = { a: Vec2; b: Vec2; memberId?: string };

function ignoresSegment(a: Seg, b: TagHost): boolean {
  // A tag on a member can cross only the member itself. A wall, grid,
  // section cut or other run might occupy exactly the same centreline.
  if (b.memberId !== undefined) return a.id === b.memberId;
  // Beside a run, preserve the existing shared centreline of aligned pieces.
  if (a.soft) return false;
  const cross = (p: Vec2) => (b.b.x - b.a.x) * (p.y - b.a.y) - (b.b.y - b.a.y) * (p.x - b.a.x);
  const l = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) || 1;
  return Math.abs(cross(a.a)) / l < 0.01 && Math.abs(cross(a.b)) / l < 0.01;
}

/** Two paper segments on one line (within half a millimetre) that touch or overlap end to end. */
type RunSegmentOnPaper = { readonly a: Vec2; readonly b: Vec2 };
type SizeKey = { readonly label: string; readonly seg: RunSegmentOnPaper };
const RUN_TOUCH_TOLERANCE_MM = 0.5;

function collinearTouching(p: RunSegmentOnPaper, q: RunSegmentOnPaper): boolean {
  const l = Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y);
  if (l < 1e-6) return false;
  const u = { x: (p.b.x - p.a.x) / l, y: (p.b.y - p.a.y) / l };
  const off = (r: Vec2) => Math.abs((r.x - p.a.x) * u.y - (r.y - p.a.y) * u.x);
  if (off(q.a) > RUN_TOUCH_TOLERANCE_MM || off(q.b) > RUN_TOUCH_TOLERANCE_MM) return false;
  const t = (r: Vec2) => (r.x - p.a.x) * u.x + (r.y - p.a.y) * u.y;
  const lo = Math.min(t(q.a), t(q.b));
  const hi = Math.max(t(q.a), t(q.b));
  return hi >= -RUN_TOUCH_TOLERANCE_MM && lo <= l + RUN_TOUCH_TOLERANCE_MM;
}

/** Index only placed size tags, by printed label and nearby cells along the run piece.
 *
 * Crossing a grid cell is only a broad-phase match: the original collinearity
 * and endpoint tolerance still decides coverage. A segment is walked in
 * short pieces so diagonal runs do not fill a large rectangular area.
 */
class PlacedSizes {
  private readonly labels = new Map<string, Map<string, RunSegmentOnPaper[]>>();
  private static readonly cell = 10;

  private keys(seg: RunSegmentOnPaper, pad: number): Set<string> {
    const size = PlacedSizes.cell;
    const dx = seg.b.x - seg.a.x;
    const dy = seg.b.y - seg.a.y;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / size));
    const keys = new Set<string>();
    for (let i = 0; i < steps; i++) {
      const a = { x: seg.a.x + (dx * i) / steps, y: seg.a.y + (dy * i) / steps };
      const b = { x: seg.a.x + (dx * (i + 1)) / steps, y: seg.a.y + (dy * (i + 1)) / steps };
      for (let x = Math.floor((Math.min(a.x, b.x) - pad) / size); x <= Math.floor((Math.max(a.x, b.x) + pad) / size); x++)
        for (let y = Math.floor((Math.min(a.y, b.y) - pad) / size); y <= Math.floor((Math.max(a.y, b.y) + pad) / size); y++) keys.add(`${x},${y}`);
    }
    return keys;
  }

  add({ label, seg }: SizeKey): void {
    let cells = this.labels.get(label);
    if (!cells) this.labels.set(label, (cells = new Map<string, RunSegmentOnPaper[]>()));
    for (const k of this.keys(seg, 0)) {
      const entries = cells.get(k);
      if (entries) entries.push(seg);
      else cells.set(k, [seg]);
    }
  }

  covers({ label, seg }: SizeKey): boolean {
    const cells = this.labels.get(label);
    if (!cells) return false;
    const seen = new Set<RunSegmentOnPaper>();
    // Lengthwise and perpendicular allowances can combine near an endpoint.
    for (const k of this.keys(seg, 2 * RUN_TOUCH_TOLERANCE_MM)) {
      for (const placed of cells.get(k) ?? []) {
        if (seen.has(placed)) continue;
        if (collinearTouching(placed, seg)) return true;
        seen.add(placed);
      }
    }
    return false;
  }
}

/** Liang–Barsky: does the segment cross the rectangle? */
function segmentHitsBox(a: Vec2, b: Vec2, r: { min: Vec2; max: Vec2 }): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [
    [-dx, a.x - r.min.x],
    [dx, r.max.x - a.x],
    [-dy, a.y - r.min.y],
    [dy, r.max.y - a.y],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/** Candidate centres around a point (fixed order: right, above, left, below, then the diagonals, nearer first). */
function pointCandidates(at: Vec2, w: number, h: number, radii: readonly number[] = [3, 6, 10]): Vec2[] {
  const out: Vec2[] = [];
  for (const r of radii) {
    const dx = w / 2 + r;
    const dy = h / 2 + r;
    out.push({ x: at.x + dx, y: at.y }, { x: at.x, y: at.y - dy }, { x: at.x - dx, y: at.y }, { x: at.x, y: at.y + dy }, { x: at.x + dx, y: at.y - dy }, { x: at.x - dx, y: at.y - dy }, { x: at.x - dx, y: at.y + dy }, { x: at.x + dx, y: at.y + dy });
  }
  return out;
}

/**
 * Spots further off, for a tag with a leader that would otherwise sit on words
 * the plan prints on its own (a panel's working space name in front of it):
 * paper mm beyond a footprint, around a point, and beside a run.
 */
const FOOTPRINT_FAR_RADII = [14, 20] as const;
const POINT_FAR_RADII = [16, 24] as const;
const RUN_FAR_GAPS = [12, 20] as const;

/** Candidate centres around a footprint: outside each side (right, above, left, below), then the corners, nearer first. */
function footprintCandidates(box: AnnotationBox, w: number, h: number, radii: readonly number[] = [1.5, 4, 8]): Vec2[] {
  const cx = (box.min.x + box.max.x) / 2;
  const cy = (box.min.y + box.max.y) / 2;
  const out: Vec2[] = [];
  for (const r of radii) {
    const right = box.max.x + r + w / 2;
    const left = box.min.x - r - w / 2;
    const above = box.min.y - r - h / 2;
    const below = box.max.y + r + h / 2;
    out.push({ x: right, y: cy }, { x: cx, y: above }, { x: left, y: cy }, { x: cx, y: below }, { x: right, y: above }, { x: left, y: above }, { x: left, y: below }, { x: right, y: below });
  }
  return out;
}

/** Candidate centres beside a run: on its centreline first (a size tag sits in the duct when it fits), then either side, then along it. */
function runCandidates(a: Vec2, b: Vec2, halfWidth: number, w: number, h: number, gaps: readonly number[] = [1.5, 6]): Vec2[] {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  const n = { x: -u.y, y: u.x };
  const out: Vec2[] = [];
  const reach = Math.abs(n.x) * (w / 2) + Math.abs(n.y) * (h / 2);
  for (const along of [0, -0.25, 0.25]) {
    const base = { x: mid.x + u.x * l * along, y: mid.y + u.y * l * along };
    for (const d of gaps.flatMap((g) => [halfWidth + reach + g, -(halfWidth + reach + g)])) out.push({ x: base.x + n.x * d, y: base.y + n.y * d });
  }
  return out;
}

/** Paper mm a tag keeps from the edges of the member it sits on. */
const ON_MEMBER_MARGIN_MM = 1.5;

/**
 * Candidate centres on a plan member itself, when it is at least twice as wide
 * on paper as the tag across it plus a margin: a precast double tee or another
 * deck member whose neighbours abut it, so every spot beside it lies on them.
 * Midspan on its centreline first, then near each edge (clear of a section cut
 * down the middle), then a quarter span each way. Its own band is no obstacle
 * to its tag (as a slab's outline isn't); the members beside it still are. An
 * ordinary beam is a millimetre or two wide on paper and gets none.
 */
function memberCandidates(a: Vec2, b: Vec2, halfWidth: number, w: number, h: number): Vec2[] {
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  const n = { x: -u.y, y: u.x };
  const reach = Math.abs(n.x) * (w / 2) + Math.abs(n.y) * (h / 2);
  if (2 * reach + ON_MEMBER_MARGIN_MM > halfWidth) return [];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const edge = halfWidth - reach - ON_MEMBER_MARGIN_MM;
  // The tag must also fit between the ends at the chosen station.
  const endClearance = Math.abs(u.x) * (w / 2) + Math.abs(u.y) * (h / 2) + ON_MEMBER_MARGIN_MM;
  return [0, -0.25, 0.25].filter((along) => (0.5 - Math.abs(along)) * l >= endClearance).flatMap((along) => [0, edge, -edge].map((across) => ({ x: mid.x + u.x * l * along + n.x * across, y: mid.y + u.y * l * along + n.y * across })));
}

/** The paper box a printed word sits in: its width by the sheet font, from its baseline (or middle) up, turned about its point as it prints. */
function printedTextBox(itemId: string, t: { readonly at: Vec2; readonly text: string; readonly size: number; readonly anchor: "start" | "middle" | "end"; readonly bold?: boolean; readonly rotate?: number; readonly vAlign?: "baseline" | "middle" }): AnnotationBox {
  const w = paperTextWidth(t.text, t.size, t.bold === true);
  const x0 = t.anchor === "middle" ? -w / 2 : t.anchor === "end" ? -w : 0;
  const [y0, y1] = t.vAlign === "middle" ? [-t.size * 0.6, t.size * 0.6] : [-t.size * 1.1, t.size * 0.25];
  const a = ((t.rotate ?? 0) * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const corners = [
    { x: x0, y: y0 },
    { x: x0 + w, y: y0 },
    { x: x0 + w, y: y1 },
    { x: x0, y: y1 },
  ].map((q) => ({ x: t.at.x + q.x * cos - q.y * sin, y: t.at.y + q.x * sin + q.y * cos }));
  const xs = corners.map((q) => q.x);
  const ys = corners.map((q) => q.y);
  return { itemId, min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
}

/** View frame (model mm) to the view's own paper mm (y down), and back. */
export function paperMapping(view: ViewElement) {
  const s = view.props?.scale ?? 48;
  return { toPaper: (p: Vec2): Vec2 => ({ x: p.x / s, y: -p.y / s }), toModel: (p: Vec2): Vec2 => ({ x: p.x * s, y: -p.y * s }), scale: s };
}

/** Every annotation's paper box in a view: tags, dimensions and notes, as collision obstacles and for reads. */
export function annotationBoxes(model: ModelState, view: ViewElement, items: readonly DrawingItem[], toPaper: (p: Vec2) => Vec2): AnnotationBox[] {
  const out: AnnotationBox[] = [];
  for (const item of items) {
    if (item.deleted) continue;
    if (item.tag && item.points[0]) {
      const box = tagItemBox(model, view, item, toPaper);
      if (box) out.push(box);
    } else if (item.dim) {
      const { points } = dimensionPoints(model, view, item);
      const pp = points.map(toPaper);
      const labels = dimensionLabels(model, view, item);
      const xs = pp.map((p) => p.x);
      const ys = pp.map((p) => p.y);
      const pad = Math.abs(item.dim.offsetMm) + 4 + (labels.length > 0 ? 3 : 0);
      out.push({ itemId: item.id, min: { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad }, max: { x: Math.max(...xs) + pad, y: Math.max(...ys) + pad } });
    } else if (item.shape === "text" && item.points[0]) {
      const at = toPaper(item.points[0]);
      const w = item.note ? item.note.box.width : paperTextWidth(item.text ?? "", item.textSize ?? 2.4);
      out.push({ itemId: item.id, min: at, max: { x: at.x + w, y: at.y + 10 } });
    }
  }
  return out;
}

/** Plan where the tags go. Pure: the caller sends the result as one batch. */
export function planAutoTags(model: ModelState, viewId: string, opts: AutoTagOptions): AutoTagPlan {
  const view = model.elements[viewId];
  if (view?.kind !== "view" || view.deleted) throw new Error(`View ${viewId} does not exist`);
  if (view.viewType === "three_d") return planAutoTags3d(model, view, opts);
  if (view.viewType !== "floor_plan" && view.viewType !== "ceiling_plan" && view.viewType !== "section" && view.viewType !== "elevation") throw new Error("Tags go in plans, sections, elevations and locked 3D views, which show the model.");
  const { toPaper, toModel, scale } = paperMapping(view);
  const items = documentIndex(model).itemsByOwner.get(view.id) ?? [];
  const tagged = new Set(items.flatMap((i) => (i.tag ? [i.tag.elementId] : [])));
  const crop = effectiveCrop(model, view, items);
  const wanted = new Set(opts.categories);
  const obstacles = new Obstacles();
  for (const box of annotationBoxes(model, view, items, toPaper)) if (!opts.ignoreItemIds?.has(box.itemId)) obstacles.addBox(box);

  // Section cuts drawn on this plan: a label must not sit on the cut line (#718).
  if (view.viewType === "floor_plan" || view.viewType === "ceiling_plan") {
    const { bounds } = planReferenceClip(view, crop, scale);
    for (const ref of planReferenceViews(model, view)) {
      if (ref.viewType === "elevation") continue;
      const linework = sectionMarkLinework(ref.props?.section, toPaper, bounds);
      for (const { a, b } of linework?.segments ?? []) obstacles.addSegment(a, b, 0.5, ref.id, true);
      // The head bubble and its pointer print over whatever is under them: a tag may never sit there.
      if (linework?.showHead) {
        const head = { x: linework.p0.x - linework.ax.x * HEAD_RADIUS_MM, y: linework.p0.y - linework.ax.y * HEAD_RADIUS_MM };
        const reach = HEAD_RADIUS_MM * Math.SQRT2;
        obstacles.addBox({ itemId: ref.id, min: { x: head.x - reach, y: head.y - reach }, max: { x: head.x + reach, y: head.y + reach } });
      }
    }
  }

  type Candidate = { el: BimElement; category: AutoTagCategory; anchor: Vec2; seg: (TagHost & { half: number }) | null };
  const footprints = new Map<string, AnnotationBox>();
  const candidates: Candidate[] = [];
  const inCrop = (p: Vec2) => p.x >= crop.min.x && p.x <= crop.max.x && p.y >= crop.min.y && p.y <= crop.max.y;
  // Obstacles matter only near the crop: elements well outside it can't collide with a tag inside.
  const reach = 30 * scale;
  const nearCrop = (p: Vec2) => p.x >= crop.min.x - reach && p.x <= crop.max.x + reach && p.y >= crop.min.y - reach && p.y <= crop.max.y + reach;
  const level = wanted.has("space") ? viewModelLevel(model, view.props?.level, view.props?.levelElevationMm) : null;
  const levelEls = visibleViewLevelElements(model, view);
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  const seen = new Set<string>(levelEls.map((e) => e.id));
  const extraSpaces =
    wanted.has("space")
      ? level
        ? spacesOnLevel(model.elements, level.id)
        : view.viewType === "section" || view.viewType === "elevation"
          ? elementsOfKind(model.elements, "space")
          : []
      : [];
  const allEls: BimElement[] = extraSpaces.length > 0 ? [...levelEls, ...extraSpaces.filter((s) => !seen.has(s.id))] : levelEls;
  for (const el of allEls) {
    if ("deleted" in el && el.deleted) continue;
    // Another view's annotations don't print here; this view's own are obstacles above, at their real boxes.
    // A tag being moved (`ignoreItemIds`) is no obstacle at all, not even a small box at its point.
    if (el.kind === "drawing_item" && (el.ownerId !== view.id || opts.ignoreItemIds?.has(el.id))) continue;
    // A floor plan's cut is below the ceiling, which draws in a ceiling plan only.
    if (el.kind === "ceiling" && view.viewType === "floor_plan") continue;
    const category = categoryOf(model, el);
    // Linework of everything that draws is an obstacle, tagged or not.
    const mid = anchorInView(model, view, { elementId: el.id, anchor: "mid" });
    if (!mid) continue;
    const addOn = addOnRun(el);
    // Grid lines print across the plan: they block a tag along their length, not only at their middle.
    // Beams too, in a plan: a framing plan's members sit side by side, and a tag must clear the whole member
    // beside it. A section draws a beam as its cut or its side, as before: a box at its point.
    const straight = el.kind === "run_segment" || el.kind === "wall" || el.kind === "grid" || (el.kind === "beam" && isPlan) || addOn !== null;
    if (!nearCrop(mid) && !straight) continue;
    let seg: Candidate["seg"] = null;
    if (straight) {
      const a = anchorInView(model, view, { elementId: el.id, anchor: "start" });
      const b = anchorInView(model, view, { elementId: el.id, anchor: "end" });
      if (a && b) {
        const width = el.kind === "grid" ? 0 : el.kind === "wall" ? el.thickness : el.kind === "beam" ? beamDimensions(model.elements, el).widthMm : el.kind === "run_segment" ? ("width" in el.size ? el.size.width : "diameter" in el.size ? el.size.diameter : 0) : (addOn?.widthMm ?? 0);
        seg = { a: toPaper(a), b: toPaper(b), half: Math.max(0.3, width / 2 / scale), ...(el.kind === "beam" ? { memberId: el.id } : {}) };
        obstacles.addSegment(seg.a, seg.b, seg.half, el.id, el.kind === "grid", el.kind === "beam");
      }
    } else if (el.kind !== "room" && el.kind !== "space" && el.kind !== "slab") {
      // A slab (like a room) covers the plan: its outline is no obstacle, or nothing on it could be tagged.
      // A part or unit blocks its whole footprint on a plan; elsewhere, a small box at its point.
      const solid = view.viewType === "section" || view.viewType === "elevation" ? null : elementSolid(model, el, 0);
      // A notched or modeled part is a mesh: its box's corners count too, as for a view's extent.
      const corners = solid ? [...solid.pieces.flatMap((piece) => [...piece.r0, ...piece.r1]), ...(solid.mesh ? meshAabbCorners(solid.mesh.positions) : [])] : [];
      const outline = corners.map((q) => toPaper({ x: q.x, y: q.y }));
      const p = toPaper(mid);
      const xs = outline.length > 0 ? outline.map((q) => q.x) : [p.x - 1.5, p.x + 1.5];
      const ys = outline.length > 0 ? outline.map((q) => q.y) : [p.y - 1.5, p.y + 1.5];
      const box = { itemId: el.id, min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
      obstacles.addBox(box);
      if (outline.length > 0) footprints.set(el.id, box);
    }
    if (!category || !wanted.has(category) || !inCrop(mid)) continue;
    if (opts.onlyElementIds && !opts.onlyElementIds.has(el.id)) continue;
    candidates.push({ el, category, anchor: toPaper(mid), seg });
  }
  // A plan prints the name and number of every room and space this run doesn't tag and no tag
  // replaces: a tag must not sit on those words (#1238), as the view's own marks already keep off them.
  if (isPlan && automaticSpaceLabelsShown(view)) {
    const taggedNow = new Set(candidates.map((c) => c.el.id));
    const labelLevel = viewModelLevel(model, view.props?.level, view.props?.levelElevationMm);
    const named: Array<{ id: string; lines: ReadonlyArray<{ text: string; at: Vec2; sizeMm: number }> }> = [];
    for (const space of labelLevel ? spacesOnLevel(model.elements, labelLevel.id) : []) {
      if (tagged.has(space.id) || taggedNow.has(space.id)) continue;
      const anchor = spaceLabelAnchorInView(model, view, space);
      if (anchor && inCrop(anchor)) named.push({ id: space.id, lines: spaceLabelLines(model, space, anchor, scale) });
    }
    for (const el of levelEls) {
      if (el.kind !== "room" || tagged.has(el.id) || taggedNow.has(el.id) || el.outline.length < 3) continue;
      const anchor = anchorInView(model, view, { elementId: el.id, anchor: "mid" });
      if (anchor && inCrop(anchor)) named.push({ id: el.id, lines: [{ text: `${el.name} ${el.number}`.trim().toUpperCase(), at: anchor, sizeMm: 2.5 }] });
    }
    for (const { id, lines } of named)
      for (const line of lines) {
        // Centred on its point either way it is set (on the baseline or the middle), with a little air.
        const c = toPaper(line.at);
        const half = paperTextWidth(line.text, line.sizeMm) / 2 + 0.5;
        obstacles.addBox({ itemId: id, min: { x: c.x - half, y: c.y - line.sizeMm - 0.5 }, max: { x: c.x + half, y: c.y + line.sizeMm * 0.5 + 0.5 } });
      }
  }
  // Top to bottom, then left to right, on paper; ids break ties.
  candidates.sort((a, b) => a.anchor.y - b.anchor.y || a.anchor.x - b.anchor.x || (a.el.id < b.el.id ? -1 : a.el.id > b.el.id ? 1 : 0));

  const skipped: Array<{ order: number; elementId: string; reason: string; code?: AutoTagSkipCode }> = [];
  let alreadyTagged = 0;
  // One tag per piece (`dedupeBy`): each value's holder, a tag already in the view first.
  const dedupeBy = opts.dedupeBy?.trim() || null;
  const pieceOf = (el: BimElement): string | null => (dedupeBy ? tagFieldValue(model, el, dedupeBy).trim() || null : null);
  const pieces = new Map<string, string>();
  if (dedupeBy && (opts.skipTagged ?? true)) {
    for (const item of items) {
      if (!item.tag || item.deleted || opts.ignoreItemIds?.has(item.id)) continue;
      const host = model.elements[item.tag.elementId];
      const key = host && !("deleted" in host && host.deleted) ? pieceOf(host) : null;
      if (key && !pieces.has(key)) pieces.set(key, item.tag.elementId);
    }
  }
  const samePiece = (key: string): string => `same ${dedupeBy} as ${pieces.get(key)}, already tagged (${key}): one tag per ${dedupeBy}`;
  const sizeTagged = new PlacedSizes();
  // Existing size tags count too: a run tagged by hand isn't tagged again on its next piece.
  for (const item of items) {
    if (!item.tag || item.deleted || opts.ignoreItemIds?.has(item.id) || (!isSizeTemplate(item.tag.template) && item.tag.template !== "auto")) continue;
    const a = anchorInView(model, view, { elementId: item.tag.elementId, anchor: "start" });
    const b = anchorInView(model, view, { elementId: item.tag.elementId, anchor: "end" });
    if (a && b) sizeTagged.add({ label: (tagLines(model, item.tag) ?? []).join(" "), seg: { a: toPaper(a), b: toPaper(b) } });
  }
  const size = opts.textSizeMm ?? 2.4;
  const minRun = opts.minRunPaperMm ?? 12;
  // One entry per tag this run tries to place: its spots in preference order and the box each would print.
  type Slot = { order: number; c: Candidate; itemId: string; lines: string[]; spec: TagSpec; given: TagSpec | null; isArea: boolean; spots: Vec2[]; near: number; onMemberCount: number; boxes: AnnotationBox[]; clear: boolean[]; sizeKey: SizeKey | null; pieceKey: string | null; elementId: string };
  const slots: Slot[] = [];
  // Tags placed in this run, and only those: the repair pass may move them, never a tag already in the view.
  const ours = new RunTags();
  const at = new Map<number, number>();
  let placedCount = 0;
  const place = (s: Slot, index: number) => {
    at.set(s.order, index);
    ours.add(s.order, s.boxes[index]!);
    placedCount += 1;
    if (s.pieceKey && !pieces.has(s.pieceKey)) pieces.set(s.pieceKey, s.c.el.id);
  };
  for (const [order, c] of candidates.entries()) {
    if (opts.limit !== undefined && placedCount >= opts.limit) break;
    if ((opts.skipTagged ?? true) && tagged.has(c.el.id)) {
      alreadyTagged += 1;
      continue;
    }
    if (c.seg && Math.hypot(c.seg.b.x - c.seg.a.x, c.seg.b.y - c.seg.a.y) < minRun) {
      skipped.push({ order, elementId: c.el.id, reason: "too short on paper to label at this scale" });
      continue;
    }
    // Gas pipe: every piece gets its size and length (the fuel gas tables size by length), so none is skipped as "same as beside it".
    const insulatedPipe = c.category === "pipe" && opts.pipeInsulationInTags && (c.el.kind === "run_segment" || c.el.kind === "run_fitting") && c.el.insulation !== undefined;
    const template = c.category === "duct" && opts.ductInsulationInTags ? "duct_size_insulation" : c.category === "pipe" && isGasRun(model, c.el) ? "gas_pipe" : insulatedPipe ? "pipe_size_insulation" : TEMPLATE_FOR[c.category];
    const given = opts.specFor?.(c.el.id) ?? null;
    const styleId = given ? given.styleId : (opts.styleId ?? defaultTagStyleFor(model, c.el));
    const spec: TagSpec = given ?? { elementId: c.el.id, template, leader: false, ...(opts.textSizeMm ? { textSizeMm: opts.textSizeMm } : {}), ...(styleId ? { styleId } : {}) };
    const lines = tagLines(model, spec) ?? ["?"];
    // A member tags its mark: one with none is left for a person, never tagged "?".
    if (!given && MEMBERS.has(c.category) && lines.length === 1 && lines[0] === "?") {
      skipped.push({ order, elementId: c.el.id, reason: "has no mark to print; give it one (values.mark) or tag it with a style that prints another field", code: "no_mark" });
      continue;
    }
    const pieceKey = given ? null : pieceOf(c.el);
    if (pieceKey && pieces.has(pieceKey)) {
      skipped.push({ order, elementId: c.el.id, reason: samePiece(pieceKey), code: "same_piece" });
      continue;
    }
    // A style can turn the words along the run and draw an outline: candidates are checked with the box it really prints, at the size it prints.
    const rotation = tagRotationDeg(model, view, spec, toPaper);
    const shape = tagShape(model, spec);
    const textMm = given || styleId ? tagTextSizeMm(model, spec) : size;
    const probe = tagHeadBox("probe", lines, { x: 0, y: 0 }, textMm, rotation, shape);
    const w = probe.max.x - probe.min.x;
    const h = probe.max.y - probe.min.y;
    // One size tag per straight stretch of one size: a collinear piece of the same size already tagged covers this one.
    const sizeKey = c.seg && isSizeTemplate(spec.template) ? { label: lines.join(" "), seg: c.seg } : null;
    if (sizeKey && !given && sizeTagged.covers(sizeKey)) {
      skipped.push({ order, elementId: c.el.id, reason: sameSizeReason(sizeKey) });
      continue;
    }
    const foot = footprints.get(c.el.id);
    // A slab covers its tag like a room does: the tag goes in it, at its centre first.
    const isArea = c.category === "room" || c.category === "space" || c.el.kind === "slab";
    const areaCandidates = isArea
      ? [
          c.anchor,
          { x: c.anchor.x, y: c.anchor.y - h * 0.7 },
          { x: c.anchor.x, y: c.anchor.y + h * 0.7 },
          { x: c.anchor.x - w * 0.55, y: c.anchor.y },
          { x: c.anchor.x + w * 0.55, y: c.anchor.y },
          ...pointCandidates(c.anchor, w, h),
          // A long room name in a crowded room: a wider ring, last, so it only matters when nothing nearer is clear.
          ...pointCandidates(c.anchor, w, h, AREA_FAR_RADII),
        ]
      : null;
    // A deck member (a double tee) wide enough to hold its tag takes it on itself first: its neighbours abut it, so no spot beside it is clear.
    const onMember = c.seg && c.el.kind === "beam" ? memberCandidates(c.seg.a, c.seg.b, c.seg.half, w, h) : [];
    const near = areaCandidates ?? (c.seg ? [...onMember, ...runCandidates(c.seg.a, c.seg.b, c.seg.half, w, h)] : foot ? footprintCandidates(foot, w, h) : pointCandidates(c.anchor, w, h));
    // A tag with a leader may also move further off, past the words in its way; only `keepOffWords` uses these.
    const far = isArea || opts.leader === "never" ? [] : c.seg ? runCandidates(c.seg.a, c.seg.b, c.seg.half, w, h, RUN_FAR_GAPS) : foot ? footprintCandidates(foot, w, h, FOOTPRINT_FAR_RADII) : pointCandidates(c.anchor, w, h, POINT_FAR_RADII);
    const spots = [...near, ...far];
    const itemId = derivedId(`${opts.idPrefix}-${c.el.id}`);
    const boxes = spots.map((p) => tagHeadBox(itemId, lines, p, textMm, rotation, shape));
    // The passes see the near spots only: a far spot is never "clear" to them.
    const slot: Slot = { order, c, itemId, lines, spec, given, isArea, spots, near: near.length, onMemberCount: onMember.length, boxes, clear: boxes.map((b, i) => i < near.length && !obstacles.hits(b, c.seg ?? undefined)), sizeKey, pieceKey, elementId: c.el.id };
    slots.push(slot);
    // First pass, as always: the first spot clear of the view and of the tags placed so far.
    const index = boxes.findIndex((b, i) => slot.clear[i] && ours.hits(b).length === 0);
    if (index < 0) continue;
    place(slot, index);
    if (sizeKey) sizeTagged.add(sizeKey);
  }

  // A size tag placed late (repair or last resort) obeys the first pass's rule: `repairRun` skips one a placed piece covers.
  const bySlot = new Map(slots.map((s) => [s.order, s]));
  const room = (placedInPass: number) => opts.limit === undefined || placedCount + placedInPass < opts.limit;
  // Repair pass: tags left without a spot may push one or two of this run's tags aside (#718).
  const firstPass = new Set(at.keys());
  placedCount += repairIndexed(slots, at, ours, room, {}, bySlot, sizeTagged, pieces);
  const repaired = new Set([...at.keys()].filter((order) => !firstPass.has(order)));
  // Last resort, only for tags still without a spot: a spot that crosses grid lines or
  // section cuts (never a wall, run, footprint or other annotation), fewest first, with
  // the same push-aside as the repair pass; a tag pushed aside here may also cross one,
  // so a line that was never an obstacle before #718 can't cost a tag its place.
  const hardClear = new Map<number, boolean[]>();
  const hardOf = (u: RunSlot): boolean[] => {
    let got = hardClear.get(u.order);
    if (!got) {
      const seg = (u as Slot).c.seg ?? undefined;
      got = u.boxes.map((box, i) => i < (u as Slot).near && !obstacles.hits(box, seg, true));
      hardClear.set(u.order, got);
    }
    return got;
  };
  repairIndexed(slots, at, ours, room, {
    moveTo: hardOf,
    spotsOf: (u) => {
      const hard = hardOf(u);
      return u.boxes
        .map((box, i) => ({ i, crosses: hard[i] ? obstacles.softCrossed(box).length : -1 }))
        .filter((x) => x.crosses >= 0)
        .sort((a, b) => a.crosses - b.crosses || a.i - b.i)
        .map((x) => x.i);
    },
  }, bySlot, sizeTagged, pieces);

  // Only slots that actually got a tag replace a printed label. A candidate
  // skipped by the limit, deduplication or failed placement still prints its
  // own words. Moving a tag below never changes which slots were placed.
  const words = new Obstacles();
  if (isPlan && at.size > 0) {
    const taggedNow = new Set([...at.keys()].map((order) => bySlot.get(order)!.elementId));
    for (const t of planPrintedText(model, view, taggedNow)) words.addBox(printedTextBox(`the plan's label "${t.text}"`, t));
  }
  const moved = keepOffWords(slots, at, ours, words, obstacles);

  const placed: Array<{ order: number; item: AutoTagPlan["items"][number] }> = [];
  for (const s of slots) {
    const index = at.get(s.order);
    if (index === undefined) {
      // Another element of its piece found a spot: it carries the piece's tag.
      if (s.pieceKey && pieces.has(s.pieceKey)) {
        skipped.push({ order: s.order, elementId: s.c.el.id, reason: samePiece(s.pieceKey), code: "same_piece" });
        continue;
      }
      const reason = s.sizeKey && !s.given && sizeTagged.covers(s.sizeKey) ? sameSizeReason(s.sizeKey) : noSpotReason(s, ours, bySlot, obstacles);
      skipped.push({ order: s.order, elementId: s.c.el.id, reason });
      continue;
    }
    // Only a last-resort spot crosses a grid line or cut; a tag no clear spot could take off the plan's words says so too.
    const crosses = [...(s.clear[index] || moved.has(s.order) ? [] : obstacles.softCrossed(s.boxes[index]!)), ...words.blockers(s.boxes[index]!)];
    const placedModel = toModel(s.spots[index]!);
    // A slab's first five spots sit at its centre (the area spots); a room's or space's leader asks whether the head left it.
    const away = s.c.el.kind === "slab" ? index >= 5 : s.isArea ? isPointInsideHostArea(model, s.c.el.id, placedModel, view) === false : s.c.seg ? index >= s.onMemberCount + 2 : index >= 8;
    const leader = opts.leader === "always" || (opts.leader !== "never" && away);
    const placedBy = firstPass.has(s.order) ? undefined : repaired.has(s.order) ? ("repair" as const) : ("last_resort" as const);
    placed.push({ order: s.order, item: { itemId: s.itemId, elementId: s.c.el.id, text: s.lines.join(" "), at: placedModel, tag: s.given ?? { ...s.spec, leader, ...(leader ? { elbow: "auto" as const } : {}) }, ...(crosses.length > 0 ? { crosses } : {}), ...(placedBy ? { placedBy } : {}) } });
  }
  const byOrder = <T extends { order: number }>(a: T, b: T) => a.order - b.order;
  return { items: placed.sort(byOrder).map((p) => p.item), skipped: skipped.sort(byOrder).map(({ elementId, reason, code }) => ({ elementId, reason, ...(code ? { code } : {}) })), alreadyTagged };
}

/**
 * Tag what a locked saved 3D view draws. Each element's outline in the
 * camera's picture is its footprint; a tag takes the first spot around it
 * that is clear of every drawn body the run tags, of the view's own
 * annotation and of the tags placed so far, and points back with a leader
 * (in a 3D view a tag beside a body does not say which body without one).
 * Same order and spots as a plan: top to bottom, left to right on paper.
 */
/** Spots on rings around a group of bodies, nearest `from` first: where a tag goes on its leader when bodies drawn in front of one another leave no room beside one of them. */
function ringCandidates(around: AnnotationBox, from: Vec2, w: number, h: number): Vec2[] {
  const out: Vec2[] = [];
  for (const r of [4, 10, 18]) {
    const x0 = around.min.x - r - w / 2;
    const x1 = around.max.x + r + w / 2;
    const y0 = around.min.y - r - h / 2;
    const y1 = around.max.y + r + h / 2;
    // At most ~40 spots a side, however large the group.
    const stepY = Math.max(h + 1.5, (y1 - y0) / 40);
    const stepX = Math.max(w + 2, (x1 - x0) / 40);
    for (let y = y0; y <= y1 + 1e-6; y += stepY) out.push({ x: x0, y }, { x: x1, y });
    for (let x = x0 + stepX; x < x1; x += stepX) out.push({ x, y: y0 }, { x, y: y1 });
  }
  const far = (q: Vec2) => Math.hypot(q.x - from.x, q.y - from.y);
  return out.sort((a, b) => far(a) - far(b) || a.x - b.x || a.y - b.y);
}

const boxesTouch = (a: AnnotationBox, b: AnnotationBox): boolean => a.min.x <= b.max.x && b.min.x <= a.max.x && a.min.y <= b.max.y && b.min.y <= a.max.y;

/** Above this many candidates the planner stops grouping overlapping bodies (the grouping is quadratic); a crowded part is then reported, not searched for. */
const MAX_GROUPED_3D_CANDIDATES = 400;

/** Above this many bodies in a view the planner stops working out which part of each the camera sees. */
const MAX_SEEN_3D_BODIES = 2000;

function planAutoTags3d(model: ModelState, view: ViewElement, opts: AutoTagOptions): AutoTagPlan {
  const problem = view3dAnnotationProblem(view);
  if (problem) throw new Error(problem);
  const { toPaper, toModel, scale } = paperMapping(view);
  const items = documentIndex(model).itemsByOwner.get(view.id) ?? [];
  const tagged = new Set(items.flatMap((i) => (i.tag ? [i.tag.elementId] : [])));
  const wanted = new Set(opts.categories);
  const obstacles = new Obstacles();
  // What the view already carries. A dimension in a 3D picture runs at a slant, so its lines and
  // its text are the obstacles, not the box around it (which would cover half the picture).
  for (const item of items) {
    if (item.deleted || opts.ignoreItemIds?.has(item.id)) continue;
    if (item.dim?.anchors3d) {
      const prims: Primitive[] = [];
      for (const box of drawDimension({ model, view, toPaper, scale, prims }, item)) obstacles.addBox(box);
      for (const pr of prims) if (pr.kind === "line") obstacles.addSegment(pr.a, pr.b, 1.5, item.id);
      continue;
    }
    for (const box of annotationBoxes(model, view, [item], toPaper)) obstacles.addBox(box);
    if (item.shape !== "text" || !item.note || !item.points[0]) continue;
    const note = noteIn3dView(model, view, item).note;
    const at = toPaper(item.points[0]);
    const width = item.note.box.width;
    for (const l of [...(note?.leader ? [note.leader] : []), ...(note?.leaders ?? [])]) {
      const to = toPaper(l.to);
      obstacles.addSegment({ x: to.x < at.x + width / 2 ? at.x : at.x + width, y: at.y + 2 }, to, 1.5, item.id);
    }
  }
  // Text outside the view's window is left off the print, so a tag never goes there.
  const windowRect = view.props?.cropView !== false ? viewCropAndWindow(model, view).window : null;
  const lo = windowRect ? toPaper({ x: windowRect.min.x, y: windowRect.max.y }) : null;
  const hi = windowRect ? toPaper({ x: windowRect.max.x, y: windowRect.min.y }) : null;
  const inWindow = (box: AnnotationBox): boolean => !lo || !hi || (box.min.x >= lo.x && box.max.x <= hi.x && box.min.y >= lo.y && box.max.y <= hi.y);
  type Candidate3d = { el: BimElement; category: AutoTagCategory; foot: AnnotationBox };
  const candidates: Candidate3d[] = [];
  const shown = view3dShownElements(model, view);
  const built = new Map<string, ElementSolid | null>();
  const solids = (el: BimElement): ElementSolid | null => {
    if (!built.has(el.id)) built.set(el.id, solidIn3d(model, el));
    return built.get(el.id) ?? null;
  };
  for (const el of shown) {
    const category = categoryOf(model, el);
    if (!category || !wanted.has(category)) continue;
    if (opts.onlyElementIds && !opts.onlyElementIds.has(el.id)) continue;
    const outline = bodyOutlineInView(model, view, el.id, solids)?.map(toPaper);
    if (!outline) continue;
    const xs = outline.map((q) => q.x);
    const ys = outline.map((q) => q.y);
    const foot = { itemId: el.id, min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
    obstacles.addBox(foot);
    candidates.push({ el, category, foot });
  }
  // Every body the view draws, to tell which part of a tagged one the camera sees. Past the limit
  // a leader lands on the edge of its part's outline without that check.
  const bodies = shown.length <= MAX_SEEN_3D_BODIES ? shown.flatMap((el) => bodyInView(model, view, el.id, solids) ?? []) : [];
  const bodyOf = new Map(bodies.map((b) => [b.elementId, b]));
  // Marks already on the picture that a leader should not run across (never the bodies: a leader crosses those to reach its part).
  const marks = new Obstacles();
  for (const item of items) {
    if (item.deleted || opts.ignoreItemIds?.has(item.id) || !item.dim?.anchors3d) continue;
    const prims: Primitive[] = [];
    for (const box of drawDimension({ model, view, toPaper, scale, prims }, item)) marks.addBox(box);
    for (const pr of prims) if (pr.kind === "line") marks.addSegment(pr.a, pr.b, 0.6, item.id);
  }
  const leaderClear = (from: Vec2, to: Vec2): boolean => {
    const steps = Math.max(2, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 1.5));
    for (let i = 1; i < steps; i++) {
      const q = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps };
      if (marks.hits({ itemId: "leader", min: { x: q.x - 0.4, y: q.y - 0.4 }, max: { x: q.x + 0.4, y: q.y + 0.4 } })) return false;
    }
    return true;
  };
  candidates.sort((a, b) => a.foot.min.y - b.foot.min.y || a.foot.min.x - b.foot.min.x || (a.el.id < b.el.id ? -1 : 1));
  const size = opts.textSizeMm ?? 2.4;
  const ours = new RunTags();
  const placed: AutoTagPlan["items"][number][] = [];
  const skipped: AutoTagPlan["skipped"][number][] = [];
  let alreadyTagged = 0;
  for (const [order, c] of candidates.entries()) {
    if (opts.limit !== undefined && placed.length >= opts.limit) break;
    if ((opts.skipTagged ?? true) && tagged.has(c.el.id)) {
      alreadyTagged += 1;
      continue;
    }
    const given = opts.specFor?.(c.el.id) ?? null;
    const styleId = given ? given.styleId : (opts.styleId ?? defaultTagStyleFor(model, c.el));
    const spec: TagSpec = given ?? { elementId: c.el.id, template: TEMPLATE_FOR[c.category], leader: opts.leader !== "never", ...(opts.textSizeMm ? { textSizeMm: opts.textSizeMm } : {}), ...(styleId ? { styleId } : {}) };
    const lines = tagLines(model, spec) ?? ["?"];
    if (MEMBERS.has(c.category) && !given && lines.every((l) => l === "?" || l.trim() === "")) {
      skipped.push({ elementId: c.el.id, reason: "has no mark to print; give it one (values.mark) or tag it with a style that prints another field", code: "no_mark" });
      continue;
    }
    const textMm = given || styleId ? tagTextSizeMm(model, spec) : size;
    const shape = tagShape(model, spec);
    const probe = tagHeadBox("probe", lines, { x: 0, y: 0 }, textMm, 0, shape);
    const w = probe.max.x - probe.min.x;
    const h = probe.max.y - probe.min.y;
    const itemId = derivedId(`${opts.idPrefix}-${c.el.id}`);
    const clear = (at: Vec2): boolean => {
      const box = tagHeadBox(itemId, lines, at, textMm, 0, shape);
      return inWindow(box) && !obstacles.hits(box) && ours.hits(box).length === 0;
    };
    // Beside the part first. A part drawn in front of or behind others (a switch on a unit's
    // face) has no clear paper beside it: its tag then goes just outside the group it is drawn
    // with, at the nearest clear spot, on its leader.
    let spot = [...footprintCandidates(c.foot, w, h, [3, 7, 12]), ...footprintCandidates(c.foot, w, h, FOOTPRINT_FAR_RADII)].find(clear);
    const body = bodyOf.get(c.el.id);
    const over = body ? bodies.filter((o) => o.elementId !== c.el.id && o.min.x <= body.max.x && body.min.x <= o.max.x && o.min.y <= body.max.y && body.min.y <= o.max.y) : [];
    // The places on the part the camera sees (on paper), found only when something is drawn across it.
    let seen: { point: { x: number; y: number; z: number }; at: Vec2 }[] | null = null;
    const seenPoints = () => (seen ??= body && over.length > 0 ? seenBodyPoints(view, body, over).map((s) => ({ point: s.point, at: toPaper(s.at) })) : []);
    const nearestSeen = (to: Vec2) => seenPoints().reduce<{ point: { x: number; y: number; z: number }; at: Vec2 } | null>((best, s) => (!best || Math.hypot(s.at.x - to.x, s.at.y - to.y) < Math.hypot(best.at.x - to.x, best.at.y - to.y) ? s : best), null);
    let aim: { point: { x: number; y: number; z: number }; at: Vec2 } | null = null;
    if (spot && body && over.length > 0) {
      // Beside the part, but its near edge may be behind something: then the leader goes to a place on it that shows.
      const head = toModel(spot);
      const rim = tagTargetInView3d(model, view, c.el.id, undefined, head, solids);
      const centre = { x: (body.min.x + body.max.x) / 2, y: (body.min.y + body.max.y) / 2 };
      const inward = rim ? { x: rim.x + (centre.x - rim.x) * 0.03, y: rim.y + (centre.y - rim.y) * 0.03 } : null;
      if (inward && !bodySeenAt(view, body, inward, over)) aim = nearestSeen(spot);
    }
    if (!spot && opts.leader !== "never" && candidates.length <= MAX_GROUPED_3D_CANDIDATES) {
      let group = c.foot;
      for (let grew = true; grew; ) {
        grew = false;
        for (const o of candidates) {
          if (!boxesTouch(group, o.foot) || (o.foot.min.x >= group.min.x && o.foot.max.x <= group.max.x && o.foot.min.y >= group.min.y && o.foot.max.y <= group.max.y)) continue;
          group = { itemId: c.el.id, min: { x: Math.min(group.min.x, o.foot.min.x), y: Math.min(group.min.y, o.foot.min.y) }, max: { x: Math.max(group.max.x, o.foot.max.x), y: Math.max(group.max.y, o.foot.max.y) } };
          grew = true;
        }
      }
      const middle = { x: (c.foot.min.x + c.foot.max.x) / 2, y: (c.foot.min.y + c.foot.max.y) / 2 };
      // Nearest a place on the part that shows; of those, the first whose leader crosses no dimension.
      const targetFor = (at: Vec2) => nearestSeen(at)?.at ?? middle;
      const far = (at: Vec2) => {
        const t = targetFor(at);
        return Math.hypot(at.x - t.x, at.y - t.y);
      };
      const ring = ringCandidates(group, middle, w, h).filter(clear).map((at) => ({ at, far: far(at) })).sort((a, b) => a.far - b.far || a.at.x - b.at.x || a.at.y - b.at.y);
      spot = (ring.find((r) => leaderClear(r.at, targetFor(r.at))) ?? ring[0])?.at;
      if (spot) aim = nearestSeen(spot);
    }
    if (!spot) {
      skipped.push({ elementId: c.el.id, reason: "no clear spot beside it in this view; place its tag by hand (documents.tag) or give the view more room" });
      continue;
    }
    ours.add(order, tagHeadBox(itemId, lines, spot, textMm, 0, shape));
    placed.push({ itemId, elementId: c.el.id, text: lines.join(" "), at: toModel(spot), tag: aim ? { ...spec, anchor3d: aim.point } : spec });
  }
  return { items: placed, skipped, alreadyTagged };
}

/**
 * After the passes: a placed tag that sits on words the plan prints on its own
 * (a working space's name, an equipment mark, a member's size) moves to its
 * first spot, near ones first and then, with a leader, further off, that is
 * clear of the view, of those words and of every other tag of the run. Run
 * order, no pushing: the set of tagged elements never changes, only where a
 * crowded tag sits. One with no such spot stays and reports the words it
 * crosses. Returns the slots that moved.
 */
function keepOffWords(slots: readonly (RunSlot & { readonly near: number; readonly c: { readonly seg: TagHost | null } })[], at: Map<number, number>, ours: RunTags, words: Obstacles, obstacles: Obstacles): Set<number> {
  const moved = new Set<number>();
  for (const s of slots) {
    const now = at.get(s.order);
    if (now === undefined || !words.hits(s.boxes[now]!)) continue;
    const self = new Set([s.order]);
    for (const [i, box] of s.boxes.entries()) {
      if (i === now || words.hits(box) || ours.hits(box, self).length > 0) continue;
      if (!(i < s.near ? s.clear[i] : !obstacles.hits(box, s.c.seg ?? undefined))) continue;
      ours.remove(s.order);
      at.set(s.order, i);
      ours.add(s.order, box);
      moved.add(s.order);
      break;
    }
  }
  return moved;
}

/** The wider ring room and space names try after the usual one (paper mm beyond the label's half size). */
const AREA_FAR_RADII = [16, 24] as const;

/** How many tags of the run one tag may push aside to make its own room. */
const MAX_MOVED = 2;

/** The boxes of the tags placed in one run, by their order in it; bucketed like the obstacles. */
export class RunTags {
  private readonly cells = new Map<string, Set<number>>();
  private readonly boxes = new Map<number, AnnotationBox>();
  constructor(private readonly cell = 10) {}
  private keys(box: AnnotationBox): string[] {
    const out: string[] = [];
    for (let x = Math.floor(box.min.x / this.cell); x <= Math.floor(box.max.x / this.cell); x++)
      for (let y = Math.floor(box.min.y / this.cell); y <= Math.floor(box.max.y / this.cell); y++) out.push(`${x},${y}`);
    return out;
  }
  add(order: number, box: AnnotationBox): void {
    this.boxes.set(order, box);
    for (const k of this.keys(box)) {
      const set = this.cells.get(k);
      if (set) set.add(order);
      else this.cells.set(k, new Set([order]));
    }
  }
  remove(order: number): void {
    const box = this.boxes.get(order);
    if (!box) return;
    for (const k of this.keys(box)) this.cells.get(k)?.delete(order);
    this.boxes.delete(order);
  }
  /** Placed tags whose box overlaps this one, in run order. */
  hits(box: AnnotationBox, except?: ReadonlySet<number>): number[] {
    const out = new Set<number>();
    for (const k of this.keys(box))
      for (const order of this.cells.get(k) ?? []) {
        if (except?.has(order)) continue;
        const o = this.boxes.get(order)!;
        if (boxesOverlap(o, box)) out.add(order);
      }
    return [...out].sort((a, b) => a - b);
  }
}

function boxesOverlap(a: AnnotationBox, b: AnnotationBox): boolean {
  return a.min.x < b.max.x && a.max.x > b.min.x && a.min.y < b.max.y && a.max.y > b.min.y;
}

/** One tag of a run as the joint placement sees it: its spots' paper boxes in preference order, and which are clear of the view. */
export interface RunSlot {
  readonly order: number;
  readonly boxes: readonly AnnotationBox[];
  readonly clear: readonly boolean[];
  /** A size tag's words and its run piece on paper: one size tag per straight stretch of one size. */
  readonly sizeKey?: SizeKey | null;
  /** A caller may explicitly place a given tag spec even when another size tag already covers its run. */
  readonly given?: TagSpec | null;
  /** The piece it belongs to (`dedupeBy`): once one slot of a piece is placed, the others stay out. */
  readonly pieceKey?: string | null;
  /** The element it tags, for naming a piece's holder. */
  readonly elementId?: string;
}

function sameSizeReason(key: SizeKey): string {
  return `same size as the run beside it, already tagged (${key.label})`;
}

/** How a repair pass picks: slots it leaves alone, and which of a slot's spots it tries, in order (default: its clear spots). */
export interface RepairOptions {
  readonly spotsOf?: (slot: RunSlot) => readonly number[];
  /** Which spots a tag pushed aside may move to (default: its clear spots). */
  readonly moveTo?: (slot: RunSlot) => readonly boolean[];
}

/**
 * The repair pass of one auto-tag run. Each slot without a spot (`at` has no
 * entry), in run order, tries its clear spots in order; a spot held by at most
 * MAX_MOVED placed tags of the run is taken when each of those moves to its own
 * first other clear spot that overlaps nothing placed. Tags already in the view
 * never take part: they are obstacles, folded into `clear`. A size tag a placed
 * collinear piece of the same size already covers is left out, as the first
 * pass leaves it out. Updates `at` and
 * `ours`; returns how many slots it placed. At most spots × MAX_MOVED × spots
 * box checks per slot, no randomness: the same input gives the same plan.
 */
export function repairRun(slots: readonly RunSlot[], at: Map<number, number>, ours: RunTags, room: (placedInPass: number) => boolean = () => true, opts: RepairOptions = {}): number {
  const bySlot = new Map(slots.map((s) => [s.order, s]));
  const sizeTagged = new PlacedSizes();
  for (const order of at.keys()) {
    const key = bySlot.get(order)?.sizeKey;
    if (key) sizeTagged.add(key);
  }
  const pieces = new Map<string, string>();
  for (const order of at.keys()) {
    const key = bySlot.get(order)?.pieceKey;
    if (key) pieces.set(key, bySlot.get(order)?.elementId ?? String(order));
  }
  return repairIndexed(slots, at, ours, room, opts, bySlot, sizeTagged, pieces);
}

function repairIndexed(
  slots: readonly RunSlot[],
  at: Map<number, number>,
  ours: RunTags,
  room: (placedInPass: number) => boolean,
  opts: RepairOptions,
  bySlot: ReadonlyMap<number, RunSlot>,
  sizeTagged: PlacedSizes,
  pieces: Map<string, string>,
): number {
  let placed = 0;
  for (const u of slots) {
    if (at.has(u.order)) continue;
    if (!room(placed)) break;
    if (u.sizeKey && !u.given && sizeTagged.covers(u.sizeKey)) continue;
    if (u.pieceKey && pieces.has(u.pieceKey)) continue;
    const tries = opts.spotsOf ? opts.spotsOf(u) : u.boxes.flatMap((_, i) => (u.clear[i] ? [i] : []));
    for (const i of tries) {
      const box = u.boxes[i]!;
      const blocking = ours.hits(box);
      if (blocking.length > MAX_MOVED) continue;
      const moves = relocate(blocking.map((o) => bySlot.get(o)!), box, at, ours, opts.moveTo, bySlot);
      if (!moves) continue;
      for (const [order, index] of moves) {
        ours.remove(order);
        at.set(order, index);
        ours.add(order, bySlot.get(order)!.boxes[index]!);
      }
      at.set(u.order, i);
      ours.add(u.order, box);
      if (u.sizeKey) sizeTagged.add(u.sizeKey);
      if (u.pieceKey && !pieces.has(u.pieceKey)) pieces.set(u.pieceKey, u.elementId ?? String(u.order));
      placed += 1;
      break;
    }
  }
  return placed;
}

/**
 * New spots for the tags in the way of `wanted`. Each mover tries its other
 * allowed spots in order; a spot may sit on further placed tags of the run as
 * long as no more than MAX_MOVED tags move in all, and those move too (a
 * chain: one tag moves onto another's spot, and that one moves on).
 * Depth-first in spot order with backtracking, so the first workable set wins.
 * Null when there is none.
 */
function relocate(movers: readonly RunSlot[], wanted: AnnotationBox, at: ReadonlyMap<number, number>, ours: RunTags, moveTo?: (slot: RunSlot) => readonly boolean[], bySlot?: ReadonlyMap<number, RunSlot>): Map<number, number> | null {
  const out = new Map<number, number>();
  const moving = new Set(movers.map((m) => m.order));
  const taken: AnnotationBox[] = [wanted];
  const step = (queue: readonly RunSlot[]): boolean => {
    const [m, ...rest] = queue;
    if (!m) return true;
    const now = at.get(m.order);
    const ok = moveTo ? moveTo(m) : m.clear;
    for (const [i, b] of m.boxes.entries()) {
      if (i === now || !ok[i] || taken.some((t) => boxesOverlap(t, b))) continue;
      const extra = ours.hits(b, moving);
      if (extra.length > 0 && (!bySlot || moving.size + extra.length > MAX_MOVED)) continue;
      const pushed = extra.map((o) => bySlot!.get(o)!);
      for (const o of extra) moving.add(o);
      taken.push(b);
      out.set(m.order, i);
      if (step([...rest, ...pushed])) return true;
      out.delete(m.order);
      taken.pop();
      for (const o of extra) moving.delete(o);
    }
    return false;
  };
  return step(movers) ? out : null;
}

/** The refusal, naming what fills the spots: the run's own tags first (by element), then other annotations and footprints. */
function noSpotReason(s: RunSlot & { c: { el: BimElement; seg: TagHost | null } }, ours: RunTags, bySlot: ReadonlyMap<number, RunSlot & { c: { el: BimElement } }>, obstacles: Obstacles): string {
  // Count how many of its spots each neighbour blocks: the most in the way first, ids break ties.
  const count = new Map<string, number>();
  const bump = (name: string) => count.set(name, (count.get(name) ?? 0) + 1);
  for (const [i, box] of s.boxes.entries()) {
    for (const o of ours.hits(box)) bump(`the tag on ${bySlot.get(o)!.c.el.id}`);
    if (!s.clear[i]) for (const id of obstacles.blockers(box, s.c.seg ?? undefined)) if (id !== s.c.el.id) bump(id);
  }
  const list = [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 4).map(([name]) => name);
  return `no clear spot nearby${list.length > 0 ? ` (crowded by ${list.join(", ")})` : ""}; tag it by hand or crop the view less tightly`;
}

/**
 * Where an existing tag should go to sit clear of everything else in its view:
 * the same fixed candidates Tag all tries, with every other annotation and the
 * linework as obstacles and the tag itself ignored. Null when the view can't
 * hold tags or no candidate is clear (the caller says so and leaves it).
 */
export function clearSpotForTag(model: ModelState, viewId: string, itemId: string): { at: Vec2; text: string } | null {
  const item = model.elements[itemId];
  if (item?.kind !== "drawing_item" || item.deleted || !item.tag) return null;
  const view = model.elements[viewId];
  if (view?.kind !== "view" || (view.viewType !== "floor_plan" && view.viewType !== "ceiling_plan" && view.viewType !== "section" && view.viewType !== "elevation")) return null;
  const tag = item.tag;
  const el = model.elements[tag.elementId];
  const category = el ? categoryOf(model, el) : null;
  if (!category) return null;
  const plan = planAutoTags(model, viewId, {
    categories: [category],
    idPrefix: "clear",
    skipTagged: false,
    minRunPaperMm: 0,
    onlyElementIds: new Set([tag.elementId]),
    ignoreItemIds: new Set([itemId]),
    specFor: (id) => (id === tag.elementId ? tag : null),
  });
  const placed = plan.items[0];
  return placed ? { at: placed.at, text: placed.text } : null;
}

/** What a tag looks like where it sits: what it prints, its paper box, and what it collides with or crowds. */
export interface TagSituation {
  readonly itemId: string;
  readonly prints: readonly string[];
  /** Paper mm, y down, in the view's own paper frame. */
  readonly box: { readonly min: Vec2; readonly max: Vec2 };
  readonly rotationDeg: number;
  /** Other annotations its box overlaps. */
  readonly overlaps: ReadonlyArray<{ readonly itemId: string; readonly what: "tag" | "dimension" | "note"; readonly prints?: string }>;
  /** Model lines (runs, walls, grids) other than its own element that cross its box. */
  readonly crossesLines: number;
  /** Other tags within 10 paper mm, nearest first (at most five). */
  readonly nearbyTags: ReadonlyArray<{ readonly itemId: string; readonly prints: string; readonly gapMm: number }>;
  /** Paper mm from the head to its element (a long way off reads as orphaned). Null when the element isn't in the view. */
  readonly distanceToElementMm: number | null;
  readonly clear: boolean;
}

const NEARBY_MM = 10;

function boxGap(a: AnnotationBox, b: { min: Vec2; max: Vec2 }): number {
  const dx = Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x);
  const dy = Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y);
  return Math.hypot(dx, dy);
}

/**
 * A tag's situation in its view, for an agent placing or moving it: pass the
 * item as it would be after the edit (it need not be in the model yet).
 * Deterministic and local: only annotations and lines near the box are read.
 */
export function tagSituation(model: ModelState, viewId: string, item: DrawingItem): TagSituation | null {
  const view = model.elements[viewId];
  if (view?.kind !== "view" || view.deleted || !item.tag || !item.points[0]) return null;
  const { toPaper, scale } = paperMapping(view);
  const box = tagItemBox(model, view, item, toPaper);
  if (!box) return null;
  const prints = tagLines(model, item.tag) ?? ["?"];
  const others = (documentIndex(model).itemsByOwner.get(view.id) ?? []).filter((i) => i.id !== item.id && !i.deleted);
  const overlaps: Array<TagSituation["overlaps"][number]> = [];
  const nearby: Array<TagSituation["nearbyTags"][number]> = [];
  const byId = new Map<string, DrawingItem>(others.map((o) => [o.id, o]));
  for (const b of annotationBoxes(model, view, others, toPaper)) {
    const other = byId.get(b.itemId);
    if (!other) continue;
    const gap = boxGap(box, b);
    const what = other.tag ? "tag" : other.dim ? "dimension" : "note";
    const otherPrints = other.tag ? (tagLines(model, other.tag) ?? []).join(" / ") : undefined;
    if (b.min.x < box.max.x && b.max.x > box.min.x && b.min.y < box.max.y && b.max.y > box.min.y) overlaps.push({ itemId: b.itemId, what, ...(otherPrints !== undefined ? { prints: otherPrints } : {}) });
    else if (other.tag && gap <= NEARBY_MM) nearby.push({ itemId: b.itemId, prints: otherPrints ?? "", gapMm: Math.round(gap * 10) / 10 });
  }
  nearby.sort((a, b) => a.gapMm - b.gapMm || (a.itemId < b.itemId ? -1 : 1));
  let crossesLines = 0;
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  const reach = (NEARBY_MM + 30) * scale;
  const centre = toModelPoint(view, { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 });
  for (const el of visibleViewLevelElements(model, view)) {
    if (("deleted" in el && el.deleted) || el.id === item.tag.elementId) continue;
    if (el.kind !== "run_segment" && el.kind !== "wall" && el.kind !== "grid" && !(el.kind === "beam" && isPlan) && addOnRun(el) === null) continue;
    const a = anchorInView(model, view, { elementId: el.id, anchor: "start" });
    const b = anchorInView(model, view, { elementId: el.id, anchor: "end" });
    if (!a || !b) continue;
    if (Math.min(a.x, b.x) > centre.x + reach || Math.max(a.x, b.x) < centre.x - reach || Math.min(a.y, b.y) > centre.y + reach || Math.max(a.y, b.y) < centre.y - reach) continue;
    if (segmentHitsBox(toPaper(a), toPaper(b), box)) crossesLines += 1;
  }
  const target = anchorInView(model, view, { elementId: item.tag.elementId, anchor: "mid" });
  const head = toPaper(item.points[0]);
  const distanceToElementMm = target ? Math.round(Math.hypot(toPaper(target).x - head.x, toPaper(target).y - head.y) * 10) / 10 : null;
  const r = (p: Vec2) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
  return {
    itemId: item.id,
    prints,
    box: { min: r(box.min), max: r(box.max) },
    rotationDeg: tagRotationDeg(model, view, item.tag, toPaper),
    overlaps,
    crossesLines,
    nearbyTags: nearby.slice(0, 5),
    distanceToElementMm,
    clear: overlaps.length === 0 && crossesLines === 0,
  };
}

function toModelPoint(view: ViewElement, p: Vec2): Vec2 {
  return paperMapping(view).toModel(p);
}
