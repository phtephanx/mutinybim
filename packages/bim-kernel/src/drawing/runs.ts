import { add, dot, perp, scale, sub, unit } from "../geometry";
import { paperTextWidth } from "../annotation/text-layout";
import { partToWorld } from "../parts";
import { flexPlanLines, flexPlanPoints } from "../routing/flex";
import { FaceIndex, planProjector, projectSolid, splitHidden } from "./projection";
import { elementSolid, ringPoints } from "./solids";
import { fittingBody, segmentRings, segmentWidthAxis, straightPiece, type Ring } from "../routing/fittings/geometry";
import { resolveFitting } from "../routing/fittings/library";
import { resolveSegmentFlowDirection } from "../routing/flow-direction";
import { pipeBranchStyle, type PipeBranchStyle } from "../routing/pipe/families";
import { drawnWidth, hostedHalfLength } from "../routing/pipe/geometry";
import { sizeLabel, sizeWidth } from "../routing/rules";
import type { BimElement, ModelState, PartInstance, RunFitting, RunSegment, Vec2 } from "../types";
import { elementsOfKind } from "../store";
import type { Pen } from "./sheet";
import { drawInsulationPlan } from "./insulation";
import { styleOfSystemId, systemLineCode } from "../routing/system-graphics";
import { partClearances } from "../spatial";
import { clearanceLabel } from "../part-model/clearance";
import { runViewCategory } from "../categories/element";
import type { DetailLevel } from "../part-model/schema";
import { resolveTextStyle } from "../organization/model";
import {
  DEFAULT_SYMBOL_SCALE,
  arcPolyline,
  growBox,
  lineEndpoints,
  partPlanOutline,
  resolvePartPlan,
  type PartLabelBox,
  type PlanOutline,
} from "./part-outline";

export { partPlanOutline, type PartLabelBox, type PlanOutline };

/**
 * Plan linework for routed runs and placed parts. Duct draws double-line at
 * its width; pipe and conduit draw single-line, with the system's line type.
 * Vertical pieces (drops and rises) draw as their cross-section with a
 * diagonal. Fittings close the linework where pieces meet.
 */

export interface TextDrawStyle {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly fontFamily?: string;
  readonly mask?: boolean;
  readonly color?: string;
  /** Counter-clockwise rotation angle in model space (degrees) when text turns with an element. */
  readonly rotationDeg?: number;
}

export type LineFn = (a: Vec2, b: Vec2, pen: Pen, dash?: number[]) => void;
export type TextFn = (at: Vec2, text: string, size: number, anchor?: "start" | "middle" | "end", style?: TextDrawStyle) => void;
/** Emits a rotated inline label; returns true when it fit and was placed (so the caller cuts a gap in the line only when placed). */
export type InlineTextFn = (at: Vec2, text: string, size: number, rotationDeg: number) => boolean;
export type FillFn = (points: readonly Vec2[], grey: number) => void;

/** Spatial hash index for occupied label/symbol boxes — O(1) average lookup so large plans stay linear. */
export class PartLabelIndex {
  private readonly cellSize: number;
  private readonly cells = new Map<string, PartLabelBox[]>();

  constructor(viewScale = DEFAULT_SYMBOL_SCALE) {
    this.cellSize = Math.max(20 * viewScale, 500);
  }

  private range(box: PartLabelBox): readonly [number, number, number, number] {
    const cs = this.cellSize;
    return [Math.floor(box.min.x / cs), Math.floor(box.max.x / cs), Math.floor(box.min.y / cs), Math.floor(box.max.y / cs)];
  }

  add(box: PartLabelBox): void {
    const [x0, x1, y0, y1] = this.range(box);
    // Guard against huge boxes (e.g. long perimeter walls) spanning hundreds of cells: clamp cell span.
    const spanX = Math.min(x1 - x0, 64);
    const spanY = Math.min(y1 - y0, 64);
    for (let x = x0; x <= x0 + spanX; x++) {
      for (let y = y0; y <= y0 + spanY; y++) {
        const k = `${x},${y}`;
        let list = this.cells.get(k);
        if (!list) {
          list = [];
          this.cells.set(k, list);
        }
        list.push(box);
      }
    }
  }

  private visitOverlaps(box: PartLabelBox, found: (other: PartLabelBox) => boolean): boolean {
    const [x0, x1, y0, y1] = this.range(box);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const list = this.cells.get(`${x},${y}`);
        if (!list) continue;
        for (const other of list) if (boxesOverlap(box, other) && found(other)) return true;
      }
    }
    return false;
  }

  overlaps(box: PartLabelBox): boolean {
    return this.visitOverlaps(box, () => true);
  }

  /** Whether the box covers printed words (a mark, a tag, a size label, a room name); linework doesn't count. */
  overlapsWords(box: PartLabelBox, segment?: readonly [Vec2, Vec2]): boolean {
    return this.visitOverlaps(box, (other) => other.words === true && (!segment || visibleParamRange(...segment, other) !== null));
  }

  /** Only used for congested labels. An obstacle spanning multiple cells counts once. */
  overlapArea(box: PartLabelBox): number {
    let area = 0;
    const seen = new Set<PartLabelBox>();
    this.visitOverlaps(box, (other) => {
      if (!seen.has(other)) {
        seen.add(other);
        area += (Math.min(box.max.x, other.max.x) - Math.max(box.min.x, other.min.x)) *
          (Math.min(box.max.y, other.max.y) - Math.max(box.min.y, other.min.y));
      }
      return false;
    });
    return area;
  }
}

export type PartLabelStore = PartLabelIndex | PartLabelBox[];

function addLabelBox(store: PartLabelStore | undefined, box: PartLabelBox): void {
  if (!store) return;
  if (store instanceof PartLabelIndex) store.add(box);
  else store.push(box);
}

function overlapsLabelStore(store: PartLabelStore, box: PartLabelBox): boolean {
  if (store instanceof PartLabelIndex) return store.overlaps(box);
  return store.some((t) => boxesOverlap(box, t));
}

function overlapsWordsInStore(store: PartLabelStore, box: PartLabelBox, segment?: readonly [Vec2, Vec2]): boolean {
  if (store instanceof PartLabelIndex) return store.overlapsWords(box, segment);
  return store.some((t) => t.words === true && boxesOverlap(box, t) && (!segment || visibleParamRange(...segment, t) !== null));
}

/** The same box, marked as printed words. */
const asWords = (box: PartLabelBox): PartLabelBox => ({ min: box.min, max: box.max, words: true });

export interface DrawPartSymbolOptions {
  /** A matching plan already resolved for this draw pass when choosing paint order. */
  readonly resolvedPlan?: ReturnType<typeof resolvePartPlan>;
  /** View scale (model mm per paper mm). Used to size paper-space symbols and smart label offsets. Default 48. */
  readonly scale?: number;
  /** View-level multiplier for paper-space symbols and `minPaperMm` floors (0.5–3.0). Default 1. */
  readonly symbolScale?: number;
  /** Whether to draw the part's automatic mark. Set to false when a real tag is placed on the part or tags are hidden. Default true. */
  readonly showMark?: boolean;
  /** Filled polygon callback (grey 1 = opaque white mask, 0 = solid black fill). */
  readonly fill?: FillFn;
  /** True vector circle outline callback (center and radius in model mm). When omitted, circles fall back to polygon line segments. */
  readonly circle?: (center: Vec2, radius: number, pen: Pen) => void;
  /** Occupied label/symbol boxes in model mm so auto-placed marks avoid colliding with symbols and each other. */
  readonly takenBoxes?: PartLabelStore;
  /** Runs that print over a mark: a mark takes a spot clear of them when it has one. */
  readonly coveringRuns?: PartLabelIndex;
  /** Whether a candidate baseline and its printed width fit the view's annotation crop. */
  readonly markFits?: (baseline: Vec2, text: string, sizeMm: number, width: number) => boolean;
  /** Optional sink notified whenever an automatic part mark is placed (used for interactive mark picking/dragging). */
  readonly onMarkPlaced?: (mark: { readonly partId: string; readonly text: string; readonly at: Vec2; readonly sizeMm: number }) => void;
  /** Skip per-part clearance rendering when the caller batches and merges clearances across all visible parts. */
  readonly skipClearances?: boolean;
}

export interface RunDrawOptions {
  /** Draw a vertical's true cross-section when the caller needs an isolated
   * run outline. Standard plans leave the rise/drop symbol to the fitting. */
  readonly verticalProfile?: boolean;
  /** Where the plan prints its room names: a crowded size label steps further out before covering one. */
  readonly roomNames?: PartLabelIndex;
  /** Resolved detail level for this run (category override ?? view detailLevel). */
  readonly detail?: DetailLevel;
  /** Runs narrower than this nominal width (mm) draw single-line; at or above draw double-line. */
  readonly singleLineBelowMm?: number | null;
  /** Inline repeating service code ("CW", "SAN", "G") for single-line runs; undefined suppresses. */
  readonly lineCode?: string;
  /** Rotated text callback for inline service codes; returns true when emitted. */
  readonly inlineText?: InlineTextFn;
  /** Default pen for single-line runs when the system has no weight override. */
  readonly singleLinePen?: Pen;
  /** Optional model-space crop bounds so very long runs only iterate visible inline labels. */
  readonly clipBounds?: { readonly min: Vec2; readonly max: Vec2 };
  /** Optional resolver for a connected fitting's own single-line decision (handles mismatched category overrides). */
  readonly fittingIsSingleLine?: (f: RunFitting) => boolean;
  /** Optional 2D plan-only perpendicular display offset (model mm) for separating vertically stacked single-line runs without moving 3D geometry. */
  readonly displayOffset?: Vec2;
  /** Optional start-endpoint display offset override (model mm) when a linked fitting shifted differently from this segment. */
  readonly startDisplayOffset?: Vec2;
  /** Optional end-endpoint display offset override (model mm) when a linked fitting shifted differently from this segment. */
  readonly endDisplayOffset?: Vec2;
  /** Optional normalized [t0, t1] break intervals along a single-line segment where a higher run crosses over it. */
  readonly crossingGaps?: readonly (readonly [number, number])[];
  /** Optional true vector circle callback for rise/drop transitions so circles never look faceted. */
  readonly circle?: (center: Vec2, radius: number, pen: Pen) => void;
  /** Optional shared obstacle index so run labels avoid colliding with marks and symbols. */
  readonly takenBoxes?: PartLabelIndex;
  /** Plans postpone movable labels until every run's fixed inline codes are known. */
  readonly deferLabel?: (place: (codes: PartLabelIndex) => void) => void;
  /** Annotative symbol scale multiplier (`ViewProps.symbolScale`, default `1`): scales schematic fitting ticks, elbow radii, and rise/drop symbols uniformly across all run trades. */
  readonly symbolScale?: number;
  /** Optional formatted auto-label text (e.g. from the model's default pipe `TagStyle`) replacing the default `sizeLabel(seg.size)`. */
  readonly labelText?: string;
  /** Whether to draw run and fitting insulation graphics in plan (default `true`). */
  readonly showInsulation?: boolean;
}

const plan = (p: { x: number; y: number }): Vec2 => ({ x: p.x, y: p.y });
/** Truly plumb (vertical) port direction (> ~81°); 45° slopes stay non-plumb so they project as bends. */
const isPlumb = (d: { x: number; y: number; z: number }): boolean => Math.hypot(d.x, d.y) < 0.15 && Math.abs(d.z) > 0.85;
const flatDir = (d: { x: number; y: number; z: number }): boolean => !isPlumb(d);

/** Paper-mm schematic symbol radii, scaled by `scaleMmPerPaperMm` into model mm. */
const SCHEMATIC_TICK_HALF_MM = 1.25;
const SCHEMATIC_FITTING_OFFSET_MM = 1.8;
const SCHEMATIC_NODE_RADIUS_MM = 1.5;

/**
 * Domain-neutral single-line vs double-line rule:
 * - If a category/service sets `singleLineBelowMm`, runs narrower than that
 *   threshold draw single-line and runs at or above draw double-line.
 * - Otherwise: Coarse = all single-line; Medium = air runs double-line, other
 *   runs single-line schematic; Fine = all double-line.
 */
const BEND_FITTING: RunFitting["fittingType"] = "elbow";
const BRANCH_TAP_FITTING: RunFitting["fittingType"] = "tap";
export function isSingleLineRun(domain: RunSegment["domain"], size: RunSegment["size"] | undefined, detail: DetailLevel = "medium", singleLineBelowMm: number | null = null): boolean {
  if (singleLineBelowMm !== null && singleLineBelowMm !== undefined) {
    if (singleLineBelowMm <= 0) return false;
    return size ? sizeWidth(size) < singleLineBelowMm : detail !== "fine";
  }
  if (detail === "coarse") return true;
  if (detail === "fine") return false;
  return domain !== "duct";
}

/** The system's line pattern and weight (system-graphics.ts): vent dashed, cold water dash-dot, gas long dash, or the system's own. */
export function systemLine(model: ModelState, systemId: string): { readonly dash: number[] | undefined; readonly weight: Pen | undefined; readonly lineCode: string | undefined } {
  const style = styleOfSystemId(model.elements, systemId);
  return { dash: style?.dash ? [...style.dash] : undefined, weight: style?.weight, lineCode: systemLineCode(model.elements, systemId) };
}

const RECT_HIDDEN_DASH: readonly number[] = [1.4, 0.9];

/** Five standard vertical-transition plan symbols (discipline-neutral, single-line and double-line). */
export type RiseDropKind = "elbow_up" | "elbow_down" | "tee_up" | "tee_down" | "up_and_down";

export interface RiseDropSymbolOptions {
  readonly kind: RiseDropKind;
  readonly center: Vec2;
  /** Unit horizontal axis in plan: for elbows points along the incoming horizontal leg; for tees points along the passing run. */
  readonly axis: Vec2;
  /** True for coarse/single-line schematic; false for fine/double-line physical width. */
  readonly singleLine: boolean;
  /** Cross-section profile: "round" (circular/oval) or "rect" (rectangular). */
  readonly shape: "round" | "rect";
  /** Outer radius (round) or half-width along `widthAxis` (rect) in model mm. */
  readonly radius: number;
  /** Half-depth perpendicular to `widthAxis` for rectangular profiles (model mm; defaults to `radius`). */
  readonly halfDepth?: number;
  /** Optional width axis for rectangular profiles (defaults to `perp(axis)`). */
  readonly widthAxis?: Vec2;
  /** View scale (model mm per paper mm) for paper-sized dots and hidden-arc dash pitch. */
  readonly scaleMmPerPaperMm: number;
  readonly pen: Pen;
  readonly line: LineFn;
  readonly circle?: (center: Vec2, radius: number, pen: Pen) => void;
}

function circle(center: Vec2, r: number, line: LineFn, pen: Pen, circleFn?: (c: Vec2, radius: number, p: Pen) => void): void {
  if (circleFn) {
    circleFn(center, r, pen);
    return;
  }
  const n = 24;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const b = ((i + 1) / n) * Math.PI * 2;
    line({ x: center.x + r * Math.cos(a), y: center.y + r * Math.sin(a) }, { x: center.x + r * Math.cos(b), y: center.y + r * Math.sin(b) }, pen);
  }
}

function drawArc(center: Vec2, r: number, startRad: number, sweepRad: number, line: LineFn, pen: Pen, steps?: number): void {
  const n = steps ?? Math.max(8, Math.ceil(Math.abs(sweepRad) / (Math.PI / 12)));
  let prev: Vec2 = { x: center.x + r * Math.cos(startRad), y: center.y + r * Math.sin(startRad) };
  for (let i = 1; i <= n; i++) {
    const a = startRad + (sweepRad * i) / n;
    const next: Vec2 = { x: center.x + r * Math.cos(a), y: center.y + r * Math.sin(a) };
    line(prev, next, pen);
    prev = next;
  }
}

/** Smooth curved hidden/dashed circular arc with evenly spaced dash arcs along the circumference. */
function drawDashedArc(center: Vec2, r: number, startRad: number, sweepRad: number, line: LineFn, pen: Pen, scaleMmPerPaperMm: number): void {
  const arcLen = Math.abs(sweepRad) * r;
  if (arcLen < 1e-3) return;
  const pitch = Math.max(1e-3, 1.9 * scaleMmPerPaperMm);
  const count = Math.max(3, Math.round(arcLen / pitch));
  const stepAngle = sweepRad / count;
  const duty = 0.58;
  for (let i = 0; i < count; i++) {
    const a0 = startRad + (i + (1 - duty) * 0.5) * stepAngle;
    const dashSweep = stepAngle * duty;
    drawArc(center, r, a0, dashSweep, line, pen, 2);
  }
}

/**
 * True solid circular center dot for single-line rise symbols.
 * Uses a heavy-stroked concentric circle whose centerline radius (<= 0.20 mm paper)
 * is smaller than half the heavy stroke width (0.35 mm paper), yielding a 100% solid
 * true vector circle in SVG, Canvas, and PDF with zero crosshairs or square artifacts.
 */
function drawSolidDot(center: Vec2, outerR: number, scaleMmPerPaperMm: number, line: LineFn, circleFn?: (c: Vec2, radius: number, p: Pen) => void): void {
  const rDot = Math.min(outerR * 0.18, 0.2 * scaleMmPerPaperMm);
  if (rDot <= 1e-4) return;
  circle(center, rDot, line, "heavy", circleFn);
}

/** Classic fine-detail S-curve (yin-yang) interior divider for round vertical rise symbols. */
function drawSCurve(center: Vec2, r: number, axis: Vec2, line: LineFn, pen: Pen): void {
  const u = Math.hypot(axis.x, axis.y) > 1e-6 ? unit(axis) : { x: 1, y: 0 };
  const n = perp(u);
  const base = Math.atan2(u.y, u.x);
  const halfR = r * 0.5;
  const cTop = add(center, scale(n, halfR));
  const cBot = add(center, scale(n, -halfR));
  drawArc(cTop, halfR, base - Math.PI / 2, Math.PI, line, pen, 10);
  drawArc(cBot, halfR, base + Math.PI / 2, Math.PI, line, pen, 10);
}

/** Classify a vertical-transition fitting into one of the five standard rise/drop topologies, or null if purely horizontal. */
export function classifyRiseDrop(model: ModelState, f: RunFitting): { readonly kind: RiseDropKind; readonly axis: Vec2 } | null {
  let upCount = 0;
  let downCount = 0;
  const flatPorts = f.ports.filter((pt) => flatDir(pt.direction));
  for (const pt of f.ports) {
    if (!flatDir(pt.direction)) {
      if (pt.direction.z > 0.5) upCount += 1;
      else if (pt.direction.z < -0.5) downCount += 1;
    }
  }
  if (upCount === 0 && downCount === 0) return null;

  const hostSeg = f.host ? model.elements[f.host.segmentId] : undefined;
  const hasHostTrunk = hostSeg?.kind === "run_segment" && !vertical(hostSeg);
  let axis: Vec2 = { x: 1, y: 0 };
  if (flatPorts.length > 0) {
    axis = unit(plan(flatPorts[0]!.direction));
  } else if (hasHostTrunk && hostSeg.kind === "run_segment") {
    axis = unit(sub(plan(hostSeg.end), plan(hostSeg.start)));
  }

  let kind: RiseDropKind;
  if (upCount > 0 && downCount > 0) {
    kind = "up_and_down";
  } else if (f.fittingType === BEND_FITTING && !hasHostTrunk && flatPorts.length <= 1) {
    kind = upCount > 0 ? "elbow_up" : "elbow_down";
  } else {
    kind = upCount > 0 ? "tee_up" : "tee_down";
  }
  return { kind, axis };
}

/**
 * Industry-standard plan rise/drop symbol drawer (discipline-neutral):
 * handles all five vertical transition cases (elbow_up, elbow_down, tee_up,
 * tee_down, up_and_down) across coarse/single-line and fine/double-line modes
 * for both round and rectangular cross-sections.
 */
export function drawRiseDropSymbol(opts: RiseDropSymbolOptions): void {
  const { kind, center, singleLine, shape, radius, scaleMmPerPaperMm, pen, line, circle: circleFn } = opts;
  const u = Math.hypot(opts.axis.x, opts.axis.y) > 1e-6 ? unit(opts.axis) : { x: 1, y: 0 };
  const n = perp(u);

  if (shape === "rect") {
    const rawWa = opts.widthAxis && Math.hypot(opts.widthAxis.x, opts.widthAxis.y) > 1e-6 ? unit(opts.widthAxis) : n;
    let ha = perp(rawWa);
    // Align ha along the incoming horizontal axis so the hidden near edge sits cleanly under the passing run.
    if (ha.x * u.x + ha.y * u.y < 0) ha = scale(ha, -1);
    const hw = radius;
    const hh = opts.halfDepth ?? radius;
    const at = (sw: number, sh: number): Vec2 => add(center, { x: rawWa.x * sw * hw + ha.x * sh * hh, y: rawWa.y * sw * hw + ha.y * sh * hh });
    const c0 = at(-1, -1); // far-left
    const c1 = at(1, -1); // far-right
    const c2 = at(1, 1); // near-right (incoming side)
    const c3 = at(-1, 1); // near-left (incoming side)
    const dash = [...RECT_HIDDEN_DASH];

    switch (kind) {
      case "elbow_up":
      case "tee_up": {
        line(c0, c1, pen);
        line(c1, c2, pen);
        line(c2, c3, pen);
        line(c3, c0, pen);
        line(c0, c2, "thin");
        // Parallel half-shading inside triangle (c0, c1, c2) so rise reads immediately vs drop.
        for (const t of [0.25, 0.5, 0.75]) {
          const pA = { x: c1.x + (c0.x - c1.x) * t, y: c1.y + (c0.y - c1.y) * t };
          const pB = { x: c1.x + (c2.x - c1.x) * t, y: c1.y + (c2.y - c1.y) * t };
          line(pA, pB, "thin");
        }
        return;
      }
      case "elbow_down": {
        // Horizontal run passes over the turn down: near edge and X diagonals are hidden/dashed.
        line(c0, c1, pen);
        line(c1, c2, pen);
        line(c2, c3, "thin", dash);
        line(c3, c0, pen);
        line(c0, c2, "thin", dash);
        line(c1, c3, "thin", dash);
        return;
      }
      case "tee_down": {
        // Straight horizontal run continues uninterrupted over the drop: full hidden outline + hidden X.
        line(c0, c1, "thin", dash);
        line(c1, c2, "thin", dash);
        line(c2, c3, "thin", dash);
        line(c3, c0, "thin", dash);
        line(c0, c2, "thin", dash);
        line(c1, c3, "thin", dash);
        return;
      }
      case "up_and_down": {
        line(c0, c1, pen);
        line(c1, c2, pen);
        line(c2, c3, pen);
        line(c3, c0, pen);
        line(c0, c2, "thin");
        line(c1, c3, "thin");
        // Bisecting centerline and inner concentric rectangle identify through-riser (up & down).
        const mL = { x: (c0.x + c3.x) / 2, y: (c0.y + c3.y) / 2 };
        const mR = { x: (c1.x + c2.x) / 2, y: (c1.y + c2.y) / 2 };
        line(mL, mR, "thin");
        const s = 0.55;
        const i0 = at(-s, -s);
        const i1 = at(s, -s);
        const i2 = at(s, s);
        const i3 = at(-s, s);
        line(i0, i1, "thin");
        line(i1, i2, "thin");
        line(i2, i3, "thin");
        line(i3, i0, "thin");
        return;
      }
    }
  }

  // Round / circular cross-section
  const theta = Math.atan2(u.y, u.x);
  switch (kind) {
    case "elbow_up":
    case "tee_up": {
      circle(center, radius, line, pen, circleFn);
      if (singleLine) {
        drawSolidDot(center, radius, scaleMmPerPaperMm, line, circleFn);
      } else {
        drawSCurve(center, radius, u, line, "thin");
      }
      return;
    }
    case "elbow_down": {
      // Pipe passes over the turn down: far half-circle is solid, incoming half-circle underneath is dashed/hidden.
      drawArc(center, radius, theta + Math.PI / 2, Math.PI, line, pen);
      drawDashedArc(center, radius, theta - Math.PI / 2, Math.PI, line, "thin", scaleMmPerPaperMm);
      return;
    }
    case "tee_down": {
      // Straight run passes uninterrupted over the branch down: dashed/hidden half-circle arcs on both sides.
      drawDashedArc(center, radius, theta, Math.PI, line, "thin", scaleMmPerPaperMm);
      drawDashedArc(center, radius, theta + Math.PI, Math.PI, line, "thin", scaleMmPerPaperMm);
      return;
    }
    case "up_and_down": {
      // Through-riser (up & down): concentric inner circle + bisecting diameter line inside full outer circle.
      circle(center, radius, line, pen, circleFn);
      circle(center, radius * 0.55, line, "thin", circleFn);
      line(add(center, scale(n, -radius)), add(center, scale(n, radius)), "thin");
      return;
    }
  }
}

function jointTick(origin: Vec2, dir: Vec2, offset: number, halfLen: number, line: LineFn): void {
  const c = add(origin, scale(dir, offset));
  const n = perp(dir);
  line(add(c, scale(n, halfLen)), add(c, scale(n, -halfLen)), "thin");
}

function vertical(seg: RunSegment): boolean {
  return Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y) < 0.01;
}

/** Effective schematic bend radius for a bend fitting, coordinated with connected leg lengths so short legs never bleed through the bend. */
function elbowOffsetMm(model: ModelState, f: RunFitting, scaleMmPerPaperMm: number): number {
  let maxR = SCHEMATIC_FITTING_OFFSET_MM * scaleMmPerPaperMm;
  for (const pt of f.ports) {
    const link = pt.link;
    const seg = link ? model.elements[link.elementId] : undefined;
    if (seg?.kind === "run_segment") {
      const legLen = Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y);
      if (legLen > 1e-3) maxR = Math.min(maxR, legLen * 0.35);
    }
  }
  return maxR;
}

/** Resolve a branch fitting's schematic style from its family's `pipe.branch` metadata (not `fittingType` alone). */
function resolvedBranchStyle(model: ModelState, f: RunFitting): PipeBranchStyle {
  const sysEl = model.elements[f.systemId];
  const sys = sysEl?.kind === "mep_system" ? sysEl : null;
  const rf = resolveFitting(sys, f);
  if (rf?.family.pipe?.branch) return pipeBranchStyle(rf.family);
  if (f.fittingType === "wye") {
    const ang = f.angleDeg ?? f.host?.angleDeg;
    if (ang !== undefined && Math.abs(ang - 45) <= 1) return "wye";
    return "combo_wye";
  }
  return "tee";
}

/**
 * Coordinated schematic sweep length for swept branch fittings (combo-wye / legacy 90° wye),
 * clamped to connected branch and host spans so short arms never gap or double-draw.
 */
function wyeSweepLenMm(model: ModelState, f: RunFitting, scaleMmPerPaperMm: number): number {
  let maxS = SCHEMATIC_FITTING_OFFSET_MM * 1.45 * scaleMmPerPaperMm;
  for (const pt of f.ports) {
    const seg = pt.link ? model.elements[pt.link.elementId] : undefined;
    if (seg?.kind === "run_segment") {
      const legLen = Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y);
      if (legLen > 1e-3) maxS = Math.min(maxS, legLen * 0.42);
    }
  }
  if (f.host) {
    const host = model.elements[f.host.segmentId];
    if (host?.kind === "run_segment") {
      const hostLen = Math.hypot(host.end.x - host.start.x, host.end.y - host.start.y);
      const distEnd = Math.min(f.host.s, Math.max(0, hostLen - f.host.s));
      if (distEnd > 1e-3) maxS = Math.min(maxS, distEnd * 0.8);
    }
  }
  return maxS;
}

/** Plan-projected downstream unit flow vector along a horizontal host segment. */
function hostPlanFlowDir(model: ModelState, host: RunSegment): Vec2 {
  const flow = resolveSegmentFlowDirection(model.elements, host);
  const plen = Math.hypot(flow.x, flow.y);
  if (plen > 1e-6) return { x: flow.x / plen, y: flow.y / plen };
  return unit(sub(plan(host.end), plan(host.start)));
}

/** True when a hosted branch port already runs at ~45° to its host rather than 90° square. */
function portIsAngledLateral(model: ModelState, f: RunFitting): boolean {
  const pa = f.ports[0];
  const host = f.host ? model.elements[f.host.segmentId] : undefined;
  if (!pa || host?.kind !== "run_segment" || vertical(host) || !flatDir(pa.direction)) return false;
  const bd = unit(plan(pa.direction));
  const td = hostPlanFlowDir(model, host);
  return Math.abs(bd.x * td.x + bd.y * td.y) > 0.3;
}

/** How far to trim a single-line segment's endpoint back so curved elbows and rise circles draw cleanly without lines bleeding through. */
function schematicEndTrimMm(model: ModelState, seg: RunSegment, end: "start" | "end", scaleMmPerPaperMm: number, detail: DetailLevel, singleLineBelowMm: number | null, fittingIsSingleLine?: (f: RunFitting) => boolean): number {
  const link = seg.links[end];
  if (!link) return 0;
  const f = model.elements[link.elementId];
  if (f?.kind !== "run_fitting") return 0;
  const fSingle = fittingIsSingleLine ? fittingIsSingleLine(f) : isSingleLineRun(f.domain, f.ports[0]?.size ?? seg.size, detail, singleLineBelowMm);
  if (!fSingle) return 0;
  const rd = classifyRiseDrop(model, f);
  if (rd) {
    // Turning UP or through-riser (up & down): horizontal leg stops at the symbol perimeter.
    // Turning DOWN (elbow_down / tee_down): horizontal run passes uninterrupted over the turn.
    return rd.kind === "elbow_up" || rd.kind === "tee_up" || rd.kind === "up_and_down"
      ? SCHEMATIC_NODE_RADIUS_MM * scaleMmPerPaperMm
      : 0;
  }
  if (f.fittingType === BEND_FITTING && f.ports.length >= 2) {
    const [pa, pb] = f.ports;
    if (!pa || !pb) return 0;
    if (flatDir(pa.direction) && flatDir(pb.direction)) {
      const da = unit(plan(pa.direction));
      const db = unit(plan(pb.direction));
      // Only curve non-collinear bends.
      if (Math.abs(da.x * db.y - da.y * db.x) > 0.05) return elbowOffsetMm(model, f, scaleMmPerPaperMm);
      return 0;
    }
  }
  if ((f.fittingType === "wye" || f.fittingType === "tee" || f.fittingType === BRANCH_TAP_FITTING) && f.host && f.ports[0] && flatDir(f.ports[0].direction)) {
    const style = resolvedBranchStyle(model, f);
    // Combo-wye sweeps from 90° into 45° downstream: trim the 90° branch leg back by the exact coordinated sweep length.
    if (style === "combo_wye") return wyeSweepLenMm(model, f, scaleMmPerPaperMm);
    // Legacy 90° port with a 45° wye family also trims back for its diagonal lateral; a true 45° branch already meets the trunk at 45°.
    if (style === "wye" && !portIsAngledLateral(model, f)) return wyeSweepLenMm(model, f, scaleMmPerPaperMm);
  }
  return 0;
}

/** Angle in degrees for upright text along unit vector `u` (always readable from bottom or right: (-90, 90]). */
function uprightAngleDeg(u: Vec2): number {
  let deg = (Math.atan2(u.y, u.x) * 180) / Math.PI;
  if (deg > 90) deg -= 180;
  else if (deg <= -90) deg += 180;
  return deg;
}

/** Visible [tMin, tMax] parameter interval of segment a->b against an axis-aligned crop box, or null if outside. */
function visibleParamRange(a: Vec2, b: Vec2, clip: { readonly min: Vec2; readonly max: Vec2 }): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const edges: readonly [number, number][] = [
    [-dx, a.x - clip.min.x],
    [dx, clip.max.x - a.x],
    [-dy, a.y - clip.min.y],
    [dy, clip.max.y - a.y],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return null;
    }
  }
  return [t0, t1];
}

const INLINE_CODE_MM = 1.8;

/** Draw a single-line run, breaking for repeating inline service codes ("CW", "SAN", "G") when configured and actually placed. */
function drawSingleLineWithCode(a: Vec2, b: Vec2, pen: Pen, dash: number[] | undefined, line: LineFn, scaleMmPerPaperMm: number, lineCode: string | undefined, inlineText: InlineTextFn | undefined, clipBounds?: { readonly min: Vec2; readonly max: Vec2 }): void {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) return;
  if (!lineCode || !inlineText) {
    line(a, b, pen, dash);
    return;
  }
  const paperLen = len / scaleMmPerPaperMm;
  const textSize = INLINE_CODE_MM;
  // Conservative glyph width (1.0 * cap height per char + generous end padding) so wide glyphs like W/M never get struck through.
  const gapPaper = lineCode.length * textSize * 1.0 + 2.8;
  if (paperLen < gapPaper + 12) {
    line(a, b, pen, dash);
    return;
  }
  const pitchPaper = Math.max(55, gapPaper + 24);
  const count = Math.max(1, Math.floor((paperLen - 12) / pitchPaper));
  const u = unit(sub(b, a));
  const angle = uprightAngleDeg(u);
  const halfGapModel = (gapPaper / 2) * scaleMmPerPaperMm;
  let iStart = 0;
  let iEnd = count - 1;
  if (clipBounds) {
    const range = visibleParamRange(a, b, clipBounds);
    if (!range) {
      line(a, b, pen, dash);
      return;
    }
    const padT = halfGapModel / len;
    iStart = Math.max(0, Math.floor((range[0] - padT) * count - 0.5));
    iEnd = Math.min(count - 1, Math.ceil((range[1] + padT) * count - 0.5));
  }
  let cursor = 0;
  for (let i = iStart; i <= iEnd; i++) {
    const centerDist = ((i + 0.5) / count) * len;
    const at = add(a, scale(u, centerDist));
    // Only cut a gap in the pipe when the label is actually accepted & emitted.
    if (!inlineText(at, lineCode, textSize, angle)) continue;
    const gapStart = Math.max(cursor, centerDist - halfGapModel);
    const gapEnd = Math.min(len, centerDist + halfGapModel);
    if (gapStart - cursor > 1e-3) line(add(a, scale(u, cursor)), add(a, scale(u, gapStart)), pen, dash);
    cursor = gapEnd;
  }
  if (len - cursor > 1e-3) line(add(a, scale(u, cursor)), b, pen, dash);
}

function drawRunLabel(label: TextFn, base: Vec2, text: string, size: number, scale: number, opts?: RunDrawOptions, opposite?: Vec2): void {
  const place = (codes?: PartLabelIndex) => {
    const spot = opts?.takenBoxes ? placeRunLabel(base, text, size, scale, opts.takenBoxes, opposite, opts.clipBounds, codes, opts.roomNames) : { at: base, size };
    label(spot.at, text, spot.size, "middle", { mask: true });
  };
  if (opts?.deferLabel) opts.deferLabel(place);
  else place();
}

function runLabelHalfExtents(text: string, size: number, scaleMmPerPaperMm: number): Vec2 {
  // At least half the printed width and its mask's side padding, so a mark beside it never touches its letters.
  return { x: Math.max(size * 0.8, text.length * size * 0.36, paperTextWidth(text, size) / 2 + 0.3) * scaleMmPerPaperMm, y: size * 0.72 * scaleMmPerPaperMm };
}

/** Place a run size/flex label avoiding existing marks and symbols in `taken`. */
function placeRunLabel(base: Vec2, text: string, sizeMm: number, scaleMmPerPaperMm: number, taken: PartLabelIndex, opposite?: Vec2, clip?: PartLabelBox, codes?: PartLabelIndex, names?: PartLabelIndex): { at: Vec2; size: number } {
  const { x: halfW, y: halfH } = runLabelHalfExtents(text, sizeMm, scaleMmPerPaperMm);
  // The label prints on its baseline at `c`: its letters and white mask rise a cap height and the mask's
  // padding above it and drop a little below. The box is where it prints, not centred on the baseline,
  // or a mark placed after it lands on its upper half.
  const above = (sizeMm + Math.max(0.32, sizeMm * 0.16)) * scaleMmPerPaperMm;
  const below = sizeMm * 0.3 * scaleMmPerPaperMm;
  const boxAt = (c: Vec2, k = 1): PartLabelBox => ({ min: { x: c.x - halfW * k, y: c.y - below * k }, max: { x: c.x + halfW * k, y: c.y + above * k } });
  // Run text sits on the baseline. Its white mask reaches a full cap
  // height plus the SVG/PDF padding above that line, not half a line.
  const masksName = (c: Vec2, size = sizeMm) => {
    if (!names) return false;
    const b = boxAt(c, size / sizeMm);
    const top = c.y + (size + Math.max(0.32, size * 0.16)) * scaleMmPerPaperMm;
    return names.overlaps({ min: b.min, max: { x: b.max.x, y: top } });
  };
  const step = Math.max(halfH * 2.2, 4.0 * scaleMmPerPaperMm);
  const candidates: Vec2[] = [
    base,
    { x: base.x, y: base.y + step },
    { x: base.x, y: base.y - step },
    { x: base.x + halfW * 1.2, y: base.y },
    { x: base.x - halfW * 1.2, y: base.y },
    { x: base.x + halfW * 1.2, y: base.y + step },
    { x: base.x - halfW * 1.2, y: base.y - step },
  ];
  // In dense views keep the first symbol-free site if no candidate clears both layers.
  let fallback: Vec2 | undefined;
  for (const c of candidates) {
    const b = boxAt(c);
    if (!taken.overlaps(b) && !masksName(c)) {
      if (codes?.overlaps(b)) {
        fallback ??= c;
        continue;
      }
      taken.add(asWords(b));
      return { at: c, size: sizeMm };
    }
  }
  // The primary side can be occupied across its full width by a mounted part.
  // Try the other side of the run before masking the symbol with a label.
  if (opposite) {
    const box = boxAt(opposite);
    const inside = !clip || (box.min.x >= clip.min.x && box.max.x <= clip.max.x && box.min.y >= clip.min.y && box.max.y <= clip.max.y);
    if (inside && !taken.overlaps(box) && !codes?.overlaps(box) && !masksName(opposite)) {
      taken.add(asWords(box));
      return { at: opposite, size: sizeMm };
    }
  }
  // Crowded on both sides: rather than print across a room's name, go one step further out.
  if (!fallback && masksName(base)) {
    for (const [dx, dy] of [[1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2], [1, 2], [-1, 2], [1, -2], [-1, -2]] as const) {
      const c = { x: base.x + dx * halfW * 1.2, y: base.y + dy * step };
      const box = boxAt(c);
      if (clip && (box.min.x < clip.min.x || box.max.x > clip.max.x || box.min.y < clip.min.y || box.max.y > clip.max.y)) continue;
      if (taken.overlaps(box) || codes?.overlaps(box) || masksName(c)) continue;
      taken.add(asWords(box));
      return { at: c, size: sizeMm };
    }
  }
  // A large symbol may enclose every candidate. Keep the tag close to
  // the run, but favour the gap between symbols over the middle of a symbol.
  let at = fallback ?? base;
  let size = sizeMm;
  if (!fallback && opposite && codes?.overlaps(boxAt(opposite))) {
    // Compare fractional coverage so small lettering is only used if it clears
    // extra geometry. Never reduce below the inline code's own text height.
    const score = (box: PartLabelBox) => taken.overlapArea(box) / ((box.max.x - box.min.x) * (box.max.y - box.min.y));
    let least = score(boxAt(base));
    const shift = 4.5 * scaleMmPerPaperMm;
    for (const trial of sizeMm > INLINE_CODE_MM ? [sizeMm, INLINE_CODE_MM] : [sizeMm]) {
      for (const x of [base.x - shift, base.x + shift]) {
        const c = { x, y: base.y };
        const box = boxAt(c, trial / sizeMm);
        if (clip && (box.min.x < clip.min.x || box.max.x > clip.max.x || box.min.y < clip.min.y || box.max.y > clip.max.y)) continue;
        if (codes.overlaps(box) || masksName(c, trial)) continue;
        const area = score(box);
        if (area < least - 1e-6) {
          least = area;
          at = c;
          size = trial;
        }
      }
    }
  }
  taken.add(asWords(boxAt(at, size / sizeMm)));
  return { at, size };
}

/** Draw a single-line segment with optional crossing-gap breaks where higher runs pass over it. */
function drawSingleLineWithGaps(
  a: Vec2,
  b: Vec2,
  pen: Pen,
  dash: number[] | undefined,
  line: LineFn,
  scaleMmPerPaperMm: number,
  lineCode: string | undefined,
  inlineText: InlineTextFn | undefined,
  clipBounds: { readonly min: Vec2; readonly max: Vec2 } | undefined,
  crossingGaps: readonly (readonly [number, number])[] | undefined,
): void {
  if (!crossingGaps || crossingGaps.length === 0) {
    drawSingleLineWithCode(a, b, pen, dash, line, scaleMmPerPaperMm, lineCode, inlineText, clipBounds);
    return;
  }
  const sorted = [...crossingGaps]
    .map(([t0, t1]) => [Math.max(0, Math.min(1, t0)), Math.max(0, Math.min(1, t1))] as const)
    .filter(([t0, t1]) => t1 > t0 + 1e-4)
    .sort((x, y) => x[0] - y[0]);
  const merged: Array<[number, number]> = [];
  for (const [t0, t1] of sorted) {
    const last = merged[merged.length - 1];
    if (last && t0 <= last[1]) last[1] = Math.max(last[1], t1);
    else merged.push([t0, t1]);
  }
  const lerp = (t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  let cur = 0;
  for (const [g0, g1] of merged) {
    if (g0 > cur + 1e-4) drawSingleLineWithCode(lerp(cur), lerp(g0), pen, dash, line, scaleMmPerPaperMm, lineCode, inlineText, clipBounds);
    cur = Math.max(cur, g1);
  }
  if (cur < 1 - 1e-4) drawSingleLineWithCode(lerp(cur), b, pen, dash, line, scaleMmPerPaperMm, lineCode, inlineText, clipBounds);
}

import { verticalRunDirection } from "../routing/run-direction";
export { verticalRunDirection };

export function drawRunSegment(model: ModelState, seg: RunSegment, line: LineFn, label: TextFn | null, scaleMmPerPaperMm: number, opts?: RunDrawOptions): void {
  const detail = opts?.detail ?? "medium";
  const singleLineBelowMm = opts?.singleLineBelowMm ?? null;
  const singleLine = isSingleLineRun(seg.domain, seg.size, detail, singleLineBelowMm);
  const symScaleMm = scaleMmPerPaperMm * (opts?.symbolScale ?? 1);
  const w = singleLine ? sizeWidth(seg.size) : drawnWidth(seg.size);
  const { dash, weight } = systemLine(model, seg.systemId);
  const singlePen = weight ?? opts?.singleLinePen ?? "wide";
  const off = singleLine ? opts?.displayOffset : undefined;
  let a = off ? add(plan(seg.start), off) : plan(seg.start);
  let b = off ? add(plan(seg.end), off) : plan(seg.end);
  let startBridge: Vec2 | undefined;
  let endBridge: Vec2 | undefined;
  if (singleLine && !seg.flex && !vertical(seg)) {
    const rawLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (rawLen > 1e-3) {
      const ru = { x: (b.x - a.x) / rawLen, y: (b.y - a.y) / rawLen };
      const rn = { x: -ru.y, y: ru.x };
      if (opts?.startDisplayOffset) {
        const sPt = add(plan(seg.start), opts.startDisplayOffset);
        const perpDelta = Math.abs((sPt.x - a.x) * rn.x + (sPt.y - a.y) * rn.y);
        if (perpDelta <= 1.5) a = sPt;
        else startBridge = sPt;
      }
      if (opts?.endDisplayOffset) {
        const ePt = add(plan(seg.end), opts.endDisplayOffset);
        const perpDelta = Math.abs((ePt.x - b.x) * rn.x + (ePt.y - b.y) * rn.y);
        if (perpDelta <= 1.5) b = ePt;
        else endBridge = ePt;
      }
    }
  }
  if (seg.flex) {
    if (singleLine) {
      const pts = flexPlanPoints(seg);
      for (let i = 0; i + 1 < pts.length; i++) {
        const p0 = pts[i];
        const p1 = pts[i + 1];
        if (p0 && p1) line(p0, p1, singlePen, dash);
      }
    } else {
      if (opts?.showInsulation !== false) drawInsulationPlan(model, seg, line);
      // Flex: both edges along its curve with ticks across, plus round collar ring where it turns down into a device neck.
      for (const [p, q, what] of flexPlanLines(seg)) line(p, q, what === "edge" ? "medium" : "thin");
      if (seg.end.z < seg.start.z - 50) {
        const r = (seg.size.shape === "round" ? seg.size.diameter : 200) / 2;
        circle(plan(seg.end), r, line, "medium", opts?.circle);
      }
    }
    const mid = seg.flex.path[Math.floor(seg.flex.path.length / 2)] ?? seg.start;
    if (label) {
      const txt = opts?.labelText ?? `${sizeLabel(seg.size, model.settings.unitSystem)} FLEX`;
      const tagSz = resolveTextStyle(model, "tag")?.textSizeMm ?? 2.4;
      const fdx = Math.abs(seg.end.x - seg.start.x);
      const fdy = Math.abs(seg.end.y - seg.start.y);
      const pad = (singleLine ? 0 : sizeWidth(seg.size) / 2) + 4.5 * scaleMmPerPaperMm;
      // Offset label perpendicular to the flex run's dominant plan direction so vertical runs don't collide with horizontal trunks.
      const baseAt = fdy > fdx ? add(plan(mid), { x: pad + txt.length * 0.45 * tagSz * scaleMmPerPaperMm, y: 0 }) : add(plan(mid), { x: 0, y: pad });
      drawRunLabel(label, baseAt, txt, tagSz, scaleMmPerPaperMm, opts);
    }
    return;
  }
  if (opts?.showInsulation !== false) drawInsulationPlan(model, seg, line);
  if (vertical(seg)) {
    if (opts?.verticalProfile) {
      const profile = ringPoints(segmentRings(model.elements, seg).start);
      let previous = profile.at(-1);
      for (const point of profile) {
        if (previous) line(plan(previous), plan(point), weight ?? "medium");
        previous = point;
      }
      return;
    }
    // A drop, rise, or through-riser seen from above.
    const ownedByFitting = [seg.links.start, seg.links.end].some((l) => {
      const f = l ? model.elements[l.elementId] : undefined;
      return f?.kind === "run_fitting" && f.ports.some((pt) => !flatDir(pt.direction));
    });
    const dz = Math.abs(seg.end.z - seg.start.z);
    const h = singleLine ? Math.max(w / 2, SCHEMATIC_NODE_RADIUS_MM * symScaleMm) : Math.max(w, 50) / 2;
    const vertDir = verticalRunDirection(model.elements, seg);
    if (!ownedByFitting) {
      const vertKind: RiseDropKind = vertDir === "UP/DN" ? "up_and_down" : vertDir === "DN" ? "elbow_down" : "elbow_up";
      const isRect = seg.size.shape === "rect";
      const wa = isRect ? segmentWidthAxis(model.elements, seg) : undefined;
      const pen = singleLine ? (seg.domain === "duct" ? (weight ?? "medium") : singlePen) : (weight ?? "medium");
      drawRiseDropSymbol({
        kind: vertKind,
        center: a,
        axis: wa ? perp(wa) : { x: 1, y: 0 },
        singleLine,
        shape: isRect ? "rect" : "round",
        radius: h,
        ...(isRect ? { halfDepth: singleLine ? h : seg.size.height / 2, widthAxis: wa } : {}),
        scaleMmPerPaperMm: symScaleMm,
        pen,
        line,
        circle: opts?.circle,
      });
    }
    // Label full-storey vertical stacks/risers (>= 1.8 m vertical span) cleanly on floor plans.
    if (label && singleLine && dz >= 1800) {
      const code = opts?.lineCode ? ` ${opts.lineCode}` : "";
      const txt = opts?.labelText ?? `${sizeLabel(seg.size, model.settings.unitSystem)}${code} ${vertDir}`;
      const tagSz = Math.min(2.2, resolveTextStyle(model, "tag")?.textSizeMm ?? 2.2);
      const baseAt = add(a, { x: h + (txt.length * 0.34 * tagSz + 2.5) * scaleMmPerPaperMm, y: 2.2 * scaleMmPerPaperMm });
      drawRunLabel(label, baseAt, txt, tagSz, scaleMmPerPaperMm, opts);
    }
    return;
  }
  // Library fittings take real length: the straight piece stops where their bodies begin.
  const fromLibrary = [seg.links.start, seg.links.end].some((l) => {
    const f = l ? model.elements[l.elementId] : undefined;
    return f?.kind === "run_fitting" && f.family !== undefined;
  });
  const piece = !singleLine && fromLibrary ? straightPiece(model.elements, seg) : null;
  const u = unit(sub(b, a));
  const n = perp(u);
  const drawDoubleWalls = (pa: Vec2, pb: Vec2): void => {
    const spanLen = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    if (spanLen < 1e-6) return;
    const gaps: Array<[number, number]> = [];
    if (seg.domain === "pipe" && seg.branches.length > 0) {
      const sysEl = model.elements[seg.systemId];
      const sys = sysEl?.kind === "mep_system" ? sysEl : null;
      for (const bid of seg.branches) {
        const bf = model.elements[bid];
        if (bf?.kind !== "run_fitting" || !bf.host) continue;
        const rf = resolveFitting(sys, bf);
        if (!rf?.family.pipe) continue;
        const half = hostedHalfLength(model.elements, bf, rf);
        if (half <= 1e-3) continue;
        const fp = plan(bf.position);
        const along = (fp.x - pa.x) * u.x + (fp.y - pa.y) * u.y;
        const lo = Math.max(0, along - half);
        const hi = Math.min(spanLen, along + half);
        if (hi > lo + 1e-3) gaps.push([lo, hi]);
      }
    }
    const wallPen = weight ?? "medium";
    if (gaps.length === 0) {
      line(add(pa, scale(n, w / 2)), add(pb, scale(n, w / 2)), wallPen, dash);
      line(add(pa, scale(n, -w / 2)), add(pb, scale(n, -w / 2)), wallPen, dash);
      return;
    }
    gaps.sort((x, y) => x[0] - y[0]);
    const merged: Array<[number, number]> = [];
    for (const [g0, g1] of gaps) {
      const last = merged[merged.length - 1];
      if (last && g0 <= last[1]) last[1] = Math.max(last[1], g1);
      else merged.push([g0, g1]);
    }
    let cur = 0;
    for (const [g0, g1] of merged) {
      if (g0 > cur + 1e-3) {
        const p0 = add(pa, scale(u, cur));
        const p1 = add(pa, scale(u, g0));
        line(add(p0, scale(n, w / 2)), add(p1, scale(n, w / 2)), wallPen, dash);
        line(add(p0, scale(n, -w / 2)), add(p1, scale(n, -w / 2)), wallPen, dash);
      }
      cur = Math.max(cur, g1);
    }
    if (spanLen - cur > 1e-3) {
      const p0 = add(pa, scale(u, cur));
      line(add(p0, scale(n, w / 2)), add(pb, scale(n, w / 2)), wallPen, dash);
      line(add(p0, scale(n, -w / 2)), add(pb, scale(n, -w / 2)), wallPen, dash);
    }
  };
  if (piece) {
    // Fittings meeting end to end leave no straight run to draw.
    if (piece.lengthMm > 0) {
      const pa = plan(piece.start);
      const pb = plan(piece.end);
      drawDoubleWalls(pa, pb);
      if (!seg.links.start) line(add(pa, scale(n, w / 2)), add(pa, scale(n, -w / 2)), "medium");
      if (!seg.links.end) line(add(pb, scale(n, w / 2)), add(pb, scale(n, -w / 2)), "medium");
    }
  } else if (!singleLine) {
    drawDoubleWalls(a, b);
    // An open end shows as its end line.
    if (!seg.links.start) line(add(a, scale(n, w / 2)), add(a, scale(n, -w / 2)), "medium");
    if (!seg.links.end) line(add(b, scale(n, w / 2)), add(b, scale(n, -w / 2)), "medium");
  } else {
    const runLen = Math.hypot(b.x - a.x, b.y - a.y);
    const trimA = opts ? Math.min(runLen * 0.45, schematicEndTrimMm(model, seg, "start", symScaleMm, detail, singleLineBelowMm, opts.fittingIsSingleLine)) : 0;
    const trimB = opts ? Math.min(runLen * 0.45, schematicEndTrimMm(model, seg, "end", symScaleMm, detail, singleLineBelowMm, opts.fittingIsSingleLine)) : 0;
    const pa = trimA > 0 ? add(a, scale(u, trimA)) : a;
    const pb = trimB > 0 ? add(b, scale(u, -trimB)) : b;
    const drawLen = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    // Hosted vertical rise tees/through-risers interrupt the passing single-line trunk; drop tees leave it continuous.
    let gaps = opts?.crossingGaps ? [...opts.crossingGaps] : undefined;
    if (opts && drawLen > 1e-3) {
      const nodeR = SCHEMATIC_NODE_RADIUS_MM * symScaleMm;
      for (const el of elementsOfKind(model.elements, "run_fitting")) {
        if (el.host?.segmentId !== seg.id) continue;
        const rd = classifyRiseDrop(model, el);
        if (!rd || (rd.kind !== "tee_up" && rd.kind !== "up_and_down")) continue;
        const fp = off ? add(plan(el.position), off) : plan(el.position);
        const along = (fp.x - pa.x) * u.x + (fp.y - pa.y) * u.y;
        if (along <= 0 || along >= drawLen) continue;
        const tMid = along / drawLen;
        const halfT = nodeR / drawLen;
        if (!gaps) gaps = [];
        gaps.push([tMid - halfT, tMid + halfT]);
      }
    }
    drawSingleLineWithGaps(pa, pb, singlePen, dash, line, scaleMmPerPaperMm, opts?.lineCode, opts?.inlineText, opts?.clipBounds, gaps);
    if (startBridge) line(startBridge, a, singlePen, dash);
    if (endBridge) line(b, endBridge, singlePen, dash);
  }
  const run = Math.hypot(b.x - a.x, b.y - a.y);
  if (label && run / scaleMmPerPaperMm > 25) {
    const txt = opts?.labelText ?? sizeLabel(seg.size, model.settings.unitSystem);
    const tagSz = resolveTextStyle(model, "tag")?.textSizeMm ?? 2.4;
    const mid = scale(add(a, b), 0.5);
    // A schematic line has no drawn throat or vanes to protect. Let the
    // existing label solver keep its preferred side and avoid nearby symbols
    // and inline system codes, even when a branch crosses the midpoint.
    if (singleLine) {
      const offset = scale(n, 6 * scaleMmPerPaperMm);
      drawRunLabel(label, add(mid, offset), txt, tagSz, scaleMmPerPaperMm, opts, sub(mid, offset));
      return;
    }
    // Text stays horizontal. Clear the drawn edges even on a north-south run.
    const half = runLabelHalfExtents(txt, tagSz, scaleMmPerPaperMm);
    const extent = (axis: Vec2) => Math.abs(axis.x) * half.x + Math.abs(axis.y) * half.y;
    const clearance = Math.max(6 * scaleMmPerPaperMm, extent(n) + 1.5 * scaleMmPerPaperMm);
    const offset = scale(n, w / 2 + clearance);
    const primary = add(mid, offset);
    const opposite = sub(mid, offset);
    // A main's size printed on a takeoff can read as the branch size and
    // obscure the fitting. Prefer the free side, using only this run's taps.
    let primaryBusy = false;
    let oppositeBusy = false;
    for (const id of seg.branches) {
      const fitting = model.elements[id];
      if (fitting?.kind !== "run_fitting") continue;
      for (const port of fitting.ports) {
        if (Math.abs(dot(sub(port.position, mid), u)) > extent(u) + sizeWidth(port.size) / 2) continue;
        const side = dot(port.direction, n);
        if (side > 1e-6) primaryBusy = true;
        if (side < -1e-6) oppositeBusy = true;
      }
    }
    const clip = opts?.clipBounds;
    const flip = primaryBusy && !oppositeBusy && (!clip || (
      opposite.x - half.x >= clip.min.x && opposite.x + half.x <= clip.max.x &&
      opposite.y - half.y >= clip.min.y && opposite.y + half.y <= clip.max.y
    ));
    drawRunLabel(label, flip ? opposite : primary, txt, tagSz, scaleMmPerPaperMm, opts, flip ? primary : opposite);
  }
}

/** A library fitting's outline in plan: both sides of every tube, joint lines, and (fine detail) turning vanes. */
function drawBody(model: ModelState, f: RunFitting, line: LineFn, vanes: boolean): boolean {
  const body = fittingBody(model.elements, f);
  if (body.tubes.length === 0 && body.plates.length === 0) return false;
  const side = (r: Ring, k: 1 | -1): Vec2 => {
    // The horizontal half-axis is what shows in plan.
    const h = Math.abs(r.a.z) <= Math.abs(r.b.z) ? r.a : r.b;
    return { x: r.center.x + k * h.x, y: r.center.y + k * h.y };
  };
  for (const tube of body.tubes) {
    for (let i = 0; i + 1 < tube.rings.length; i++) {
      const r0 = tube.rings[i];
      const r1 = tube.rings[i + 1];
      if (!r0 || !r1) continue;
      line(side(r0, 1), side(r1, 1), "medium");
      line(side(r0, -1), side(r1, -1), "medium");
    }
    const first = tube.rings[0];
    const last = tube.rings[tube.rings.length - 1];
    for (const r of first && last ? [first, last] : []) line(side(r, 1), side(r, -1), "thin");
  }
  for (const plate of vanes ? body.plates : []) {
    if (plate.kind !== "sheet") continue;
    for (let i = 0; i + 1 < plate.points.length; i++) {
      const q0 = plate.points[i];
      const q1 = plate.points[i + 1];
      if (q0 && q1) line(plan(q0), plan(q1), "thin");
    }
  }
  return true;
}

/**
 * Industry-standard single-line schematic fitting symbols (ASME Y32.2.3 / Revit MEP),
 * sized in paper mm so elbows, tees, wyes, reducers, caps and rise/drop transitions
 * read crisply at every drawing scale instead of bare right angles.
 */
function drawSchematicFitting(
  model: ModelState,
  f: RunFitting,
  line: LineFn,
  scaleMmPerPaperMm: number,
  defaultPen: Pen,
  circleFn?: (c: Vec2, r: number, pen: Pen) => void,
  displayOffset?: Vec2,
): void {
  const p = displayOffset ? add(plan(f.position), displayOffset) : plan(f.position);
  const { weight } = systemLine(model, f.systemId);
  const pen = weight ?? defaultPen;
  const tickHalf = SCHEMATIC_TICK_HALF_MM * scaleMmPerPaperMm;
  const offset = SCHEMATIC_FITTING_OFFSET_MM * scaleMmPerPaperMm;
  const nodeR = SCHEMATIC_NODE_RADIUS_MM * scaleMmPerPaperMm;
  const [pa, pb] = f.ports;

  switch (f.fittingType) {
    case BEND_FITTING: {
      if (!pa || !pb) return;
      if (flatDir(pa.direction) && flatDir(pb.direction)) {
        const da = unit(plan(pa.direction));
        const db = unit(plan(pb.direction));
        const bendR = elbowOffsetMm(model, f, scaleMmPerPaperMm);
        if (Math.abs(da.x * db.y - da.y * db.x) <= 0.05) {
          jointTick(p, da, bendR, tickHalf, line);
          jointTick(p, db, bendR, tickHalf, line);
          return;
        }
        const p1 = add(p, scale(da, bendR));
        const p2 = add(p, scale(db, bendR));
        jointTick(p, da, bendR, tickHalf, line);
        jointTick(p, db, bendR, tickHalf, line);
        // Smooth quadratic bend from p1 through corner p to p2.
        const steps = 4;
        let prev = p1;
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const mt = 1 - t;
          const q: Vec2 = {
            x: mt * mt * p1.x + 2 * mt * t * p.x + t * t * p2.x,
            y: mt * mt * p1.y + 2 * mt * t * p.y + t * t * p2.y,
          };
          line(prev, q, pen);
          prev = q;
        }
        return;
      }
      // Vertical transition elbow (horizontal run turning UP or DOWN).
      const rd = classifyRiseDrop(model, f);
      const hPort = flatDir(pa.direction) ? pa : flatDir(pb.direction) ? pb : null;
      const fSize = fittingSize(model, f);
      drawRiseDropSymbol({
        kind: rd?.kind ?? "elbow_up",
        center: p,
        axis: rd?.axis ?? (hPort ? unit(plan(hPort.direction)) : { x: 1, y: 0 }),
        singleLine: true,
        shape: fSize?.shape === "rect" ? "rect" : "round",
        radius: nodeR,
        scaleMmPerPaperMm,
        pen,
        line,
        circle: circleFn,
      });
      if (hPort) jointTick(p, unit(plan(hPort.direction)), nodeR + 0.5 * scaleMmPerPaperMm, tickHalf * 0.85, line);
      return;
    }
    case "tee":
    case BRANCH_TAP_FITTING:
    case "wye": {
      const rd = classifyRiseDrop(model, f);
      const flatPorts = f.ports.filter((pt) => flatDir(pt.direction));
      if (rd) {
        const fSize = fittingSize(model, f);
        drawRiseDropSymbol({
          kind: rd.kind,
          center: p,
          axis: rd.axis,
          singleLine: true,
          shape: fSize?.shape === "rect" ? "rect" : "round",
          radius: nodeR,
          scaleMmPerPaperMm,
          pen,
          line,
          circle: circleFn,
        });
        for (const pt of flatPorts) {
          const pp = displayOffset ? add(plan(pt.position), displayOffset) : plan(pt.position);
          if (Math.hypot(pp.x - p.x, pp.y - p.y) > 1 && rd.kind === "tee_down") line(p, pp, pen);
          jointTick(p, unit(plan(pt.direction)), nodeR + 0.5 * scaleMmPerPaperMm, tickHalf * 0.85, line);
        }
        return;
      }
      const style = resolvedBranchStyle(model, f);
      if (style === "tee" || style === "swept_tee") {
        for (const pt of flatPorts) {
          const pp = displayOffset ? add(plan(pt.position), displayOffset) : plan(pt.position);
          // Hosted branch ports sit on the trunk's outer face; bridge back to the single-line trunk centreline.
          if (Math.hypot(pp.x - p.x, pp.y - p.y) > 1) line(p, pp, pen);
          jointTick(pp, unit(plan(pt.direction)), offset, tickHalf, line);
        }
        return;
      }
      // Data-driven wye / combo-wye schematic symbol aligned with resolved downstream flow direction.
      const hostSeg = f.host ? model.elements[f.host.segmentId] : undefined;
      const sweepLen = wyeSweepLenMm(model, f, scaleMmPerPaperMm);
      if (flatPorts.length >= 3) {
        const dirs = flatPorts.map((pt) => unit(plan(pt.direction)));
        let branchIdx = 2;
        for (let i = 0; i < dirs.length; i++) {
          const di = dirs[i];
          if (!di) continue;
          const hasOpposite = dirs.some((dj, j) => j !== i && dj !== undefined && di.x * dj.x + di.y * dj.y < -0.9);
          if (!hasOpposite) {
            branchIdx = i;
            break;
          }
        }
        for (let i = 0; i < flatPorts.length; i++) {
          const pt = flatPorts[i]!;
          const pp = displayOffset ? add(plan(pt.position), displayOffset) : plan(pt.position);
          if (i !== branchIdx && Math.hypot(pp.x - p.x, pp.y - p.y) > 1) line(p, pp, pen);
          jointTick(pp, unit(plan(pt.direction)), i === branchIdx ? sweepLen : offset, tickHalf, line);
        }
        const bd = dirs[branchIdx];
        const md = dirs[(branchIdx + 1) % dirs.length];
        if (bd && md) {
          const branchPt = add(p, scale(bd, sweepLen));
          const trunkPt = add(p, scale(md, sweepLen));
          line(branchPt, trunkPt, pen);
          const bp = flatPorts[branchIdx] ? (displayOffset ? add(plan(flatPorts[branchIdx]!.position), displayOffset) : plan(flatPorts[branchIdx]!.position)) : p;
          if (Math.hypot(bp.x - p.x, bp.y - p.y) > 1) line(branchPt, bp, pen);
        }
      } else if (pa) {
        const bd = unit(plan(pa.direction));
        const trunkDir: Vec2 =
          hostSeg?.kind === "run_segment" && !vertical(hostSeg) ? hostPlanFlowDir(model, hostSeg) : perp(bd);
        if (style === "wye" && Math.abs(bd.x * trunkDir.x + bd.y * trunkDir.y) > 0.3) {
          // True 45° lateral wye: the branch segment itself already runs at 45° into `p` along downstream flow.
          const tickOff = Math.min(offset, sweepLen);
          jointTick(p, bd, tickOff, tickHalf, line);
          jointTick(p, trunkDir, tickOff, tickHalf, line);
          jointTick(p, scale(trunkDir, -1), tickOff, tickHalf, line);
          return;
        }
        const branchPt = add(p, scale(bd, sweepLen));
        const trunkPt = add(p, scale(trunkDir, sweepLen));
        if (style === "combo_wye") {
          // Smooth curved 90°->45° combination wye sweep tangent to branch at `branchPt` and downstream trunk at `trunkPt`.
          const steps = 6;
          let prev = branchPt;
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const mt = 1 - t;
            const q: Vec2 = {
              x: mt * mt * branchPt.x + 2 * mt * t * p.x + t * t * trunkPt.x,
              y: mt * mt * branchPt.y + 2 * mt * t * p.y + t * t * trunkPt.y,
            };
            line(prev, q, pen);
            prev = q;
          }
        } else {
          // Straight 45° diagonal lateral sweep.
          line(branchPt, trunkPt, pen);
        }
        jointTick(p, bd, sweepLen, tickHalf, line);
        jointTick(p, trunkDir, sweepLen, tickHalf, line);
        jointTick(p, scale(trunkDir, -1), Math.min(offset, sweepLen), tickHalf, line);
      }
      return;
    }
    case "accessory": {
      // Inline valve / cleanout / damper bowtie symbol along host segment axis.
      const hostSeg = f.host ? model.elements[f.host.segmentId] : undefined;
      const d = hostSeg?.kind === "run_segment" && !vertical(hostSeg) ? unit(sub(plan(hostSeg.end), plan(hostSeg.start))) : { x: 1, y: 0 };
      const n = perp(d);
      const halfLen = 1.4 * scaleMmPerPaperMm;
      const halfW = 1.0 * scaleMmPerPaperMm;
      const a1 = add(add(p, scale(d, -halfLen)), scale(n, halfW));
      const a2 = add(add(p, scale(d, -halfLen)), scale(n, -halfW));
      const b1 = add(add(p, scale(d, halfLen)), scale(n, halfW));
      const b2 = add(add(p, scale(d, halfLen)), scale(n, -halfW));
      line(a1, a2, pen);
      line(b1, b2, pen);
      line(a1, b2, pen);
      line(a2, b1, pen);
      return;
    }
    case "transition": {
      if (!pa || !pb || !flatDir(pa.direction)) return;
      const d = unit(plan(pa.direction));
      const n = perp(d);
      const aLarger = sizeWidth(pa.size) >= sizeWidth(pb.size);
      const halfLen = 1.4 * scaleMmPerPaperMm;
      const wBig = 1.2 * scaleMmPerPaperMm;
      const wSmall = 0.45 * scaleMmPerPaperMm;
      const pA = add(p, scale(d, halfLen));
      const pB = add(p, scale(d, -halfLen));
      const wA = aLarger ? wBig : wSmall;
      const wB = aLarger ? wSmall : wBig;
      const a1 = add(pA, scale(n, wA));
      const a2 = add(pA, scale(n, -wA));
      const b1 = add(pB, scale(n, wB));
      const b2 = add(pB, scale(n, -wB));
      line(a1, a2, "thin");
      line(b1, b2, "thin");
      line(a1, b1, "thin");
      line(a2, b2, "thin");
      return;
    }
    case "cap": {
      if (!pa || !flatDir(pa.direction)) return;
      const d = unit(plan(pa.direction));
      const n = perp(d);
      const w = 1.2 * scaleMmPerPaperMm;
      const capOut = scale(d, -0.7 * scaleMmPerPaperMm);
      const c1 = add(p, scale(n, w));
      const c2 = add(p, scale(n, -w));
      const tip1 = add(add(p, scale(n, w * 0.7)), capOut);
      const tip2 = add(add(p, scale(n, -w * 0.7)), capOut);
      line(c1, c2, pen);
      line(c1, tip1, pen);
      line(tip1, tip2, pen);
      line(tip2, c2, pen);
      return;
    }
    case "offset": {
      if (!pa || !pb) return;
      const a = plan(pa.position);
      const b = plan(pb.position);
      line(a, b, pen);
      if (flatDir(pa.direction)) jointTick(a, unit(plan(pa.direction)), 0, tickHalf, line);
      if (flatDir(pb.direction)) jointTick(b, unit(plan(pb.direction)), 0, tickHalf, line);
      return;
    }
  }
}

/** Effective nominal size of a fitting for single-line threshold checks (falls back to host segment for portless hosted accessories). */
function fittingSize(model: ModelState, f: RunFitting): RunSegment["size"] | undefined {
  if (f.ports[0]?.size) return f.ports[0].size;
  if (f.host) {
    const host = model.elements[f.host.segmentId];
    if (host?.kind === "run_segment") return host.size;
  }
  return undefined;
}

export function drawRunFitting(model: ModelState, f: RunFitting, line: LineFn, vanes = true, scaleMmPerPaperMm = 48, opts?: Pick<RunDrawOptions, "detail" | "singleLineBelowMm" | "singleLinePen" | "circle" | "displayOffset" | "symbolScale" | "showInsulation">): void {
  if (opts?.showInsulation !== false) drawInsulationPlan(model, f, line);
  const detail = opts?.detail ?? (vanes ? "fine" : "medium");
  const threshold = opts?.singleLineBelowMm ?? null;
  const symScaleMm = scaleMmPerPaperMm * (opts?.symbolScale ?? 1);
  // Transition straddling a singleLineBelowMm threshold: one side is double-line and the other single-line regardless of port order.
  if (opts !== undefined && f.fittingType === "transition" && f.ports.length >= 2) {
    const [pa, pb] = f.ports;
    if (pa && pb) {
      const aSingle = isSingleLineRun(f.domain, pa.size, detail, threshold);
      const bSingle = isSingleLineRun(f.domain, pb.size, detail, threshold);
      if (aSingle !== bSingle && flatDir(pa.direction)) {
        const p = plan(f.position);
        const doublePort = aSingle ? pb : pa;
        const singlePort = aSingle ? pa : pb;
        const d = unit(plan(doublePort.direction));
        const n = perp(d);
        const halfW = (f.domain === "duct" ? sizeWidth(doublePort.size) : drawnWidth(doublePort.size)) / 2;
        const halfLen = Math.max(halfW, 1.4 * scaleMmPerPaperMm);
        const pDouble = add(p, scale(d, halfLen));
        const pSingle = add(p, scale(unit(plan(singlePort.direction)), halfLen));
        const d1 = add(pDouble, scale(n, halfW));
        const d2 = add(pDouble, scale(n, -halfW));
        const pen = opts.singleLinePen ?? (f.domain === "duct" ? "wide" : "medium");
        line(d1, d2, "medium");
        line(d1, pSingle, "medium");
        line(d2, pSingle, "medium");
        line(p, pSingle, pen);
        return;
      }
    }
  }
  const singleLine = opts !== undefined ? isSingleLineRun(f.domain, fittingSize(model, f), detail, threshold) : f.domain !== "duct";
  if (singleLine && opts !== undefined) {
    drawSchematicFitting(model, f, line, symScaleMm, opts.singleLinePen ?? (f.domain === "duct" ? "wide" : "medium"), opts.circle, opts.displayOffset);
    return;
  }
  const rd = classifyRiseDrop(model, f);
  if (!singleLine && rd) {
    if (f.family !== undefined) drawBody(model, f, line, vanes);
    const fSize = fittingSize(model, f);
    const isRect = fSize?.shape === "rect";
    const physR = fSize ? Math.max((isRect ? fSize.width : drawnWidth(fSize)) / 2, 0.8 * scaleMmPerPaperMm) : SCHEMATIC_NODE_RADIUS_MM * scaleMmPerPaperMm;
    const { weight } = systemLine(model, f.systemId);
    drawRiseDropSymbol({
      kind: rd.kind,
      center: plan(f.position),
      axis: rd.axis,
      singleLine: false,
      shape: isRect ? "rect" : "round",
      radius: physR,
      ...(isRect && fSize.shape === "rect" ? { halfDepth: Math.max(fSize.height / 2, 0.8 * scaleMmPerPaperMm) } : {}),
      scaleMmPerPaperMm,
      pen: weight ?? "medium",
      line,
      circle: opts?.circle,
    });
    return;
  }
  if (!singleLine && f.family !== undefined && drawBody(model, f, line, vanes)) return;
  const p = plan(f.position);
  const [pa, pb] = f.ports;
  const flat = (d: { z: number }) => Math.abs(d.z) < 1e-6;
  const isDuct = f.domain === "duct";
  switch (f.fittingType) {
    case BEND_FITTING: {
      if (!pa || !pb) return;
      const w = (isDuct ? sizeWidth(pa.size) : drawnWidth(pa.size)) / 2;
      if (flat(pa.direction) && flat(pb.direction) && !singleLine) {
        const la = perp(unit(plan(pa.direction)));
        const lb = perp(unit(plan(pb.direction)));
        const inner = add(p, sub(scale(la, w), scale(lb, w)));
        const outer = add(p, sub(scale(lb, w), scale(la, w)));
        line(add(p, scale(la, w)), inner, "medium");
        line(inner, add(p, scale(lb, -w)), "medium");
        line(add(p, scale(la, -w)), outer, "medium");
        line(outer, add(p, scale(lb, w)), "medium");
      }
      return;
    }
    case "transition": {
      if (!pa || !pb || !flat(pa.direction)) return;
      const n = perp(unit(plan(pa.direction)));
      const w = Math.max(sizeWidth(pa.size), sizeWidth(pb.size)) / 2;
      line(add(p, scale(n, w)), add(p, scale(n, -w)), isDuct ? "medium" : "wide");
      return;
    }
    case "cap": {
      if (!pa || !flat(pa.direction)) return;
      const n = perp(unit(plan(pa.direction)));
      const w = isDuct ? sizeWidth(pa.size) / 2 : Math.max(sizeWidth(pa.size), 60);
      line(add(p, scale(n, w)), add(p, scale(n, -w)), "wide");
      return;
    }
    case BRANCH_TAP_FITTING:
    case "tee":
    case "wye": {
      if (!pa) return;
      const at = plan(pa.position);
      const d = unit(plan(pa.direction));
      const n = perp(d);
      const w = sizeWidth(pa.size) / 2;
      if (isDuct) {
        line(add(at, scale(n, w)), add(at, scale(n, -w)), "thin");
      } else if (f.fittingType === "wye") {
        line(at, add(at, scale(add(d, n), Math.max(w * 2, 60))), "thin");
      } else {
        circle(at, Math.max(w, 25), line, "thin");
      }
      return;
    }
    case "offset": {
      if (!pa || !pb || !flat(pa.direction)) return;
      const n = perp(unit(plan(pb.direction)));
      const w = sizeWidth(pa.size) / 2;
      line(add(plan(pa.position), scale(n, w)), add(plan(pb.position), scale(n, w)), "medium");
      line(add(plan(pa.position), scale(n, -w)), add(plan(pb.position), scale(n, -w)), "medium");
      return;
    }
  }
}

/** A modeled part seen from above: its sharp and outline edges, with the ones it hides itself left out. */
function drawPartModelPlan(model: ModelState, part: PartInstance, line: LineFn): void {
  const solid = elementSolid(model, part, 0);
  if (!solid?.mesh) return;
  const projected = projectSolid(solid, planProjector(false));
  if (projected.faces.length === 0) return;
  const index = new FaceIndex();
  for (const f of projected.faces) index.add(f);
  for (const e of projected.edges) {
    for (const [a, b] of splitHidden(e.a, e.b, index).visible) line({ x: a.u, y: a.v }, { x: b.u, y: b.v }, "medium");
  }
}

const MARK_SIZE_MM = 2.5;
const CLEARANCE_TEXT_MM = 1.8;

const UNIT_CIRCLE_CACHE = new Map<number, { readonly cos: Float64Array; readonly sin: Float64Array }>();

function unitCircle(steps: number): { readonly cos: Float64Array; readonly sin: Float64Array } {
  let entry = UNIT_CIRCLE_CACHE.get(steps);
  if (!entry) {
    const cos = new Float64Array(steps);
    const sin = new Float64Array(steps);
    const step = (Math.PI * 2) / steps;
    for (let i = 0; i < steps; i++) {
      const a = i * step;
      cos[i] = Math.cos(a);
      sin[i] = Math.sin(a);
    }
    entry = { cos, sin };
    UNIT_CIRCLE_CACHE.set(steps, entry);
  }
  return entry;
}

function circlePolygon(center: Vec2, r: number, steps = 20): Vec2[] {
  const { cos, sin } = unitCircle(steps);
  const cx = center.x;
  const cy = center.y;
  const out = new Array<Vec2>(steps);
  for (let i = 0; i < steps; i++) {
    out[i] = { x: cx + r * cos[i]!, y: cy + r * sin[i]! };
  }
  return out;
}

function boxesOverlap(a: PartLabelBox, b: PartLabelBox): boolean {
  return a.min.x < b.max.x && b.min.x < a.max.x && a.min.y < b.max.y && b.min.y < a.max.y;
}

function worldTextMetrics(text: string, sizeMm: number, viewScale: number) {
  const h = sizeMm * viewScale;
  // Never narrower than the words print: wide letters and quote marks outrun a per-letter guess.
  const w = Math.max(h * 0.75, text.length * sizeMm * 0.74 * viewScale, paperTextWidth(text, sizeMm) * viewScale);
  const padX = 1.2 * viewScale;
  const padY = 0.55 * viewScale;
  return { w, h, padX, padY };
}

function worldTextBox(at: Vec2, text: string, sizeMm: number, viewScale: number, anchor: "start" | "middle" | "end" = "middle", rotationDeg = 0): PartLabelBox {
  const { w, h, padX, padY } = worldTextMetrics(text, sizeMm, viewScale);
  const x0 = (anchor === "start" ? 0 : anchor === "end" ? -w : -w / 2) - padX;
  const x1 = x0 + w + 2 * padX;
  const y0 = -h / 2 - padY;
  const y1 = h / 2 + padY;
  if (!rotationDeg) {
    return {
      min: { x: at.x + x0, y: at.y + y0 },
      max: { x: at.x + x1, y: at.y + y1 },
    };
  }
  const rad = (rotationDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [lx, ly] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const) {
    const wx = at.x + lx * c - ly * s;
    const wy = at.y + lx * s + ly * c;
    if (wx < minX) minX = wx;
    if (wy < minY) minY = wy;
    if (wx > maxX) maxX = wx;
    if (wy > maxY) maxY = wy;
  }
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}

/** Rings (in multiples of the 1.8 mm paper gap) a mark tries beside its symbol, and further off on a leader when none of those is clear. */
const MARK_NEAR_RINGS = [1, 2.1, 3.2] as const;
const MARK_NEAR_RINGS_UNDER_RUNS = [1, 2.1, 3.2, 4.5, 6] as const;
const MARK_LEADER_RINGS = [5, 7.5, 10] as const;
/** Paper mm between a mark's box and its symbol past which the mark draws a leader to it. */
const MARK_LEADER_GAP_MM = 3;

/**
 * Where a part's automatic mark goes (world mm, its centre) and whether it
 * needs a leader back to its part. The first spot beside the symbol clear of
 * every symbol, wall and printed word in `taken` (other marks, placed tags,
 * size labels, room names) and of the runs printed over marks wins. With none,
 * the mark moves further off on a leader to the first clear spot there; only
 * then does it settle under a run, and as a last resort it takes the first
 * spot that covers no other words (a symbol or wall line at worst), never
 * another tag when a spot without one exists. An in-line part a foot or two
 * up a run from the terminal it serves crowds both marks into the same few
 * spots; this keeps the second off the first.
 */
function placePartMark(
  part: PartInstance,
  mark: string,
  bounds: PartLabelBox | null,
  viewScale: number,
  taken: PartLabelStore | undefined,
  hasCenterText: boolean,
  markSizeMm = MARK_SIZE_MM,
  coveringRuns?: PartLabelIndex,
  fits?: DrawPartSymbolOptions["markFits"],
) {
  const textH = markSizeMm * viewScale;
  const textW = Math.max(textH * 0.75, mark.length * markSizeMm * 0.72 * viewScale);
  const gap = 1.8 * viewScale;
  const box = bounds ?? { min: { x: part.position.x - 1.5 * viewScale, y: part.position.y - 1.5 * viewScale }, max: { x: part.position.x + 1.5 * viewScale, y: part.position.y + 1.5 * viewScale } };
  const cx = (box.min.x + box.max.x) / 2;
  const cy = (box.min.y + box.max.y) / 2;
  const bw = box.max.x - box.min.x;
  const bh = box.max.y - box.min.y;
  // Large parts with empty interior (e.g. wide boxes) can keep their mark centered when clear.
  const canCenter = !hasCenterText && bw >= textW * 1.6 && bh >= textH * 2.2;
  // Prefer the room-facing side (+Y in part local coordinates) first so wall-mounted devices never stamp marks onto their host wall.
  const normal = sub(partToWorld(part, { x: 0, y: 1 }), part.position);
  const nLen = Math.hypot(normal.x, normal.y) || 1;
  const nx = normal.x / nLen;
  const ny = normal.y / nLen;
  const ring = (k: number): Vec2[] => {
    const dx = textW / 2 + gap * k;
    const dy = textH / 2 + gap * k;
    const roomSide: Vec2 = { x: cx + nx * (bw / 2 + dx), y: cy + ny * (bh / 2 + dy) };
    const roomDiagR: Vec2 = { x: roomSide.x + (Math.abs(ny) > 0.5 ? dx * 0.7 : 0), y: roomSide.y + (Math.abs(nx) > 0.5 ? dy * 0.8 : 0) };
    const roomDiagL: Vec2 = { x: roomSide.x - (Math.abs(ny) > 0.5 ? dx * 0.7 : 0), y: roomSide.y - (Math.abs(nx) > 0.5 ? dy * 0.8 : 0) };
    return [
      roomSide,
      roomDiagR,
      roomDiagL,
      { x: box.max.x + dx * 0.85, y: box.max.y + dy * 0.75 }, // top-right
      { x: cx, y: box.max.y + dy }, // top
      { x: box.max.x + dx, y: cy }, // right
      { x: cx, y: box.min.y - dy }, // bottom
      { x: box.min.x - dx, y: cy }, // left
      { x: box.max.x + dx * 0.85, y: box.min.y - dy * 0.75 }, // bottom-right
      { x: box.min.x - dx * 0.85, y: box.max.y + dy * 0.75 }, // top-left
      { x: box.min.x - dx * 0.85, y: box.min.y - dy * 0.75 }, // bottom-left
    ];
  };
  // Measure once per mark, even when a crowded view needs every ring.
  const { w: width, padX, padY } = worldTextMetrics(mark, markSizeMm, viewScale);
  const halfW = width / 2 + padX;
  const halfH = textH / 2 + padY;
  const own = bounds ?? { min: part.position, max: part.position };
  type Candidate = { at: Vec2; baseline: Vec2; head: PartLabelBox; leader?: readonly [Vec2, Vec2] };
  let best: Candidate | undefined;
  let bestCost = Infinity;
  const near = coveringRuns ? MARK_NEAR_RINGS_UNDER_RUNS : MARK_NEAR_RINGS;
  const rings = canCenter ? [0, ...near, ...MARK_LEADER_RINGS] : [...near, ...MARK_LEADER_RINGS];
  search: for (const k of rings) {
    for (const at of k ? ring(k) : [{ x: cx, y: cy }]) {
      const baseline = { x: at.x, y: at.y - textH * 0.35 };
      if (fits && !fits(baseline, mark, markSizeMm, width)) continue;
      const head = { min: { x: at.x - halfW, y: at.y - halfH }, max: { x: at.x + halfW, y: at.y + halfH } };
      // Prefer unobstructed text to a spot under a run, then linework, then words.
      // Even ranks leave a tie-break for a leader that crosses text.
      let cost = 0;
      if (taken && overlapsLabelStore(taken, head)) cost = overlapsWordsInStore(taken, head) ? 6 : 4;
      else if (coveringRuns?.overlaps(head)) cost = 2;
      if (cost >= bestCost) continue;
      const tail = nearestOnBox(own, at);
      const start = nearestOnBox(head, tail);
      const leader = k >= MARK_LEADER_RINGS[0] || Math.hypot(start.x - tail.x, start.y - tail.y) > MARK_LEADER_GAP_MM * viewScale
        ? [start, tail] as const : undefined;
      // Of equally clear heads prefer one whose leader doesn't strike through another label.
      const crosses = leader && taken && overlapsWordsInStore(taken, {
        min: { x: Math.min(start.x, tail.x), y: Math.min(start.y, tail.y) },
        max: { x: Math.max(start.x, tail.x), y: Math.max(start.y, tail.y) },
      }, leader);
      const score = cost + (crosses ? 1 : 0);
      if (score >= bestCost) continue;
      best = { at, baseline, head, leader };
      bestCost = score;
      if (score === 0) break search;
    }
  }
  if (best) addLabelBox(taken, asWords(best.head));
  return best;
}

/** The point of `box` nearest to `p`. */
function nearestOnBox(box: PartLabelBox, p: Vec2): Vec2 {
  return { x: Math.max(box.min.x, Math.min(box.max.x, p.x)), y: Math.max(box.min.y, Math.min(box.max.y, p.y)) };
}

/**
 * A placed part in a plan: its plan symbol, its 3D body seen from above, or
 * both, as its type says unless the view's category says symbol or body
 * (`planSymbol`, from `categories/resolve.ts`; null keeps the type's).
 */
export function drawPartSymbol(
  model: ModelState,
  part: PartInstance,
  line: LineFn,
  text: TextFn,
  planSymbol: boolean | null = null,
  detail: DetailLevel = "medium",
  opts: DrawPartSymbolOptions = {},
): void {
  const viewScale = opts.scale ?? DEFAULT_SYMBOL_SCALE;
  const symScale = opts.symbolScale ?? 1;
  const resolved = opts.resolvedPlan === undefined ? resolvePartPlan(model, part, planSymbol, detail, viewScale, symScale) : opts.resolvedPlan;
  if (!resolved) return;
  const w = (q: Vec2) => partToWorld(part, q);
  if (resolved.planDisplay === "model" || resolved.planDisplay === "both") drawPartModelPlan(model, part, line);
  const symbols = resolved.symbols;
  const fill = opts.fill;
  const bb = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  let hasCenterText = false;

  // Pass 1: opaque white masks first so background linework and under-parts runs never bleed through.
  // Cache tessellated circle rings so Pass 3 reuses the exact vertices without recomputing cos/sin.
  const circleRings = new Map<number, Vec2[]>();
  const ringFor = (idx: number, c: Vec2, r: number): Vec2[] => {
    let pts = circleRings.get(idx);
    if (!pts) {
      pts = circlePolygon(c, r, r <= 2.5 * viewScale ? 24 : 32);
      circleRings.set(idx, pts);
    }
    return pts;
  };
  if (fill) {
    for (let idx = 0; idx < symbols.length; idx++) {
      const s = symbols[idx]!;
      if (s.kind === "rect" && s.fill === "mask") {
        const hx = s.size.x / 2;
        const hy = s.size.y / 2;
        const c = s.center;
        fill([w({ x: c.x - hx, y: c.y - hy }), w({ x: c.x + hx, y: c.y - hy }), w({ x: c.x + hx, y: c.y + hy }), w({ x: c.x - hx, y: c.y + hy })], 1);
      } else if (s.kind === "circle" && s.fill === "mask") {
        fill(ringFor(idx, w(s.center), s.radius), 1);
      } else if (s.kind === "polyline" && s.closed && s.fill === "mask" && s.points.length >= 3) {
        fill(s.points.map(w), 1);
      }
    }
    // Pass 2: solid black fills (half-filled indicators, shaded symbols).
    for (let idx = 0; idx < symbols.length; idx++) {
      const s = symbols[idx]!;
      if (s.kind === "rect" && s.fill === "solid") {
        const hx = s.size.x / 2;
        const hy = s.size.y / 2;
        const c = s.center;
        fill([w({ x: c.x - hx, y: c.y - hy }), w({ x: c.x + hx, y: c.y - hy }), w({ x: c.x + hx, y: c.y + hy }), w({ x: c.x - hx, y: c.y + hy })], 0);
      } else if (s.kind === "circle" && s.fill === "solid") {
        fill(ringFor(idx, w(s.center), s.radius), 0);
      } else if (s.kind === "polyline" && s.closed && s.fill === "solid" && s.points.length >= 3) {
        fill(s.points.map(w), 0);
      }
    }
  }

  // Pass 3: symbol strokes and embedded text.
  for (let idx = 0; idx < symbols.length; idx++) {
    const s = symbols[idx]!;
    switch (s.kind) {
      case "rect": {
        const hx = s.size.x / 2;
        const hy = s.size.y / 2;
        const c = s.center;
        const pen = s.pen ?? "medium";
        const corners = [w({ x: c.x - hx, y: c.y - hy }), w({ x: c.x + hx, y: c.y - hy }), w({ x: c.x + hx, y: c.y + hy }), w({ x: c.x - hx, y: c.y + hy })];
        for (let i = 0; i < 4; i++) {
          const a = corners[i] ?? c;
          const b = corners[(i + 1) % 4] ?? c;
          line(a, b, pen);
          growBox(bb, a);
        }
        break;
      }
      case "circle": {
        const c = w(s.center);
        const pen = s.pen ?? "medium";
        if (opts.circle) {
          opts.circle(c, s.radius, pen);
        } else {
          const pts = ringFor(idx, c, s.radius);
          for (let i = 0; i < pts.length; i++) line(pts[i]!, pts[(i + 1) % pts.length]!, pen);
        }
        growBox(bb, { x: c.x - s.radius, y: c.y - s.radius });
        growBox(bb, { x: c.x + s.radius, y: c.y + s.radius });
        break;
      }
      case "arc": {
        const pts = arcPolyline(s.center, s.radius, s.startDeg, s.sweepDeg).map(w);
        const pen = s.pen ?? "medium";
        for (let i = 0; i + 1 < pts.length; i++) {
          line(pts[i]!, pts[i + 1]!, pen);
          growBox(bb, pts[i]!);
          growBox(bb, pts[i + 1]!);
        }
        break;
      }
      case "line": {
        const [a, b] = lineEndpoints(s, w);
        line(a, b, s.pen ?? "thin");
        growBox(bb, a);
        growBox(bb, b);
        break;
      }
      case "polyline": {
        const pts = s.points.map(w);
        const pen = s.pen ?? "medium";
        for (let i = 0; i + 1 < pts.length; i++) {
          line(pts[i]!, pts[i + 1]!, pen);
          growBox(bb, pts[i]!);
          growBox(bb, pts[i + 1]!);
        }
        if (s.closed && pts.length > 2) line(pts[pts.length - 1]!, pts[0]!, pen);
        break;
      }
      case "text": {
        const baseAt = w(s.at);
        const uScale = s.units === "paper" ? viewScale * symScale : 1;
        const withPart = s.orientation === "with_part";
        const rotDeg = withPart ? part.rotationDeg : 0;
        let anchor = s.anchor;
        let rawAt = baseAt;
        if (s.uprightOffset) {
          if (withPart) {
            rawAt = w({ x: s.at.x + s.uprightOffset[0] * uScale, y: s.at.y + s.uprightOffset[1] * uScale });
          } else {
            let ox = s.uprightOffset[0];
            const oy = s.uprightOffset[1];
            // When a wall-mounted part faces -X (mounted on an east/right wall), a positive
            // start-anchored uprightOffset (+X) would push the label back into the host wall;
            // mirror it to the room-facing side (-X, end-anchored) so labels stay clear of walls.
            const normal = sub(w({ x: 0, y: 1 }), part.position);
            if (anchor === "start" && ox > 0 && normal.x < -0.5) {
              ox = -ox;
              anchor = "end";
            } else if (anchor === "end" && ox < 0 && normal.x > 0.5) {
              ox = -ox;
              anchor = "start";
            }
            rawAt = { x: baseAt.x + ox * uScale, y: baseAt.y + oy * uScale };
          }
        }
        // Paper-space symbols plot at fixed paper mm (`heightMm * symScale`); model-space symbols plot
        // proportionally to their geometry (`heightMm / viewScale`, already scaled by `minPaperMm` boost in `part-outline.ts`).
        const sizeMm = s.units === "paper" ? s.heightMm * symScale : Math.max(0.65, Math.min(4.5, s.heightMm / viewScale));
        // SVG/PDF text `y` is the baseline; shift down by 0.35em along local -Y so centered glyphs sit dead-center.
        const shift = sizeMm * 0.35 * viewScale;
        const rad = (rotDeg * Math.PI) / 180;
        const at = withPart && rotDeg
          ? { x: rawAt.x + Math.sin(rad) * shift, y: rawAt.y - Math.cos(rad) * shift }
          : { x: rawAt.x, y: rawAt.y - shift };
        const style: TextDrawStyle | undefined =
          s.mask || rotDeg
            ? { ...(s.mask ? { mask: true } : {}), ...(rotDeg ? { rotationDeg: rotDeg } : {}) }
            : undefined;
        text(at, s.text, sizeMm, anchor, style);
        const tb = worldTextBox(rawAt, s.text, sizeMm, viewScale, anchor ?? "middle", rotDeg);
        growBox(bb, tb.min);
        growBox(bb, tb.max);
        addLabelBox(opts.takenBoxes, asWords(tb));
        if (Math.hypot(s.at.x, s.at.y) < 1e-3) hasCenterText = true;
        break;
      }
    }
  }
  if (!Number.isFinite(bb.minX) && resolved.bodyBounds) {
    growBox(bb, resolved.bodyBounds.min);
    growBox(bb, resolved.bodyBounds.max);
  }
  const symbolBox: PartLabelBox | null = Number.isFinite(bb.minX) ? { min: { x: bb.minX, y: bb.minY }, max: { x: bb.maxX, y: bb.maxY } } : null;
  if (symbolBox) addLabelBox(opts.takenBoxes, symbolBox);
  const partType = model.elements[part.typeId];
  const rawMark = part.mark || (partType?.kind === "part_type" ? (partType.definition.typeMark ?? "") : "");
  if (rawMark && opts.showMark !== false) {
    const markStyle = resolveTextStyle(model, "part_mark");
    const markText = markStyle?.uppercase ? rawMark.toUpperCase() : rawMark;
    const markSize = markStyle?.textSizeMm ?? MARK_SIZE_MM;
    const placed = placePartMark(part, markText, symbolBox, viewScale, opts.takenBoxes, hasCenterText, markSize, opts.coveringRuns, opts.markFits);
    if (placed) {
      if (placed.leader) line(...placed.leader, "thin");
      text(
        placed.baseline,
        markText,
        markSize,
        "middle",
        markStyle
          ? {
              mask: markStyle.mask,
              bold: markStyle.bold,
              italic: markStyle.italic,
              fontFamily: markStyle.fontFamily,
              color: markStyle.color,
            }
          : undefined,
      );
      opts.onMarkPlaced?.({ partId: part.id, text: markText, at: placed.at, sizeMm: markSize });
    }
  }
  if (!opts.skipClearances) drawPartClearances(model, part, line, text, viewScale, opts.takenBoxes);
}

/** Clearance zones draw dashed (paper mm) in halftone, never as part of the part's body. */
export const CLEARANCE_DASH: readonly number[] = [2.2, 1.2];

const CLEARANCE_LABEL_MAX_MM = CLEARANCE_TEXT_MM * 0.65;
const CLEARANCE_LABEL_MIN_MM = 0.9;

/** Compact CAD label for tight clearance boxes when the full zone name would clutter equipment or marks. */
function compactClearanceLabel(label: string): string {
  const code = label.match(/\b\d{3}\.\d+\b/)?.[0];
  if (code) return `${code} CLR`;
  if (/WORKING\s+SPACE/i.test(label)) return "WORK CLR";
  if (/SERVICE/i.test(label)) return "SVC CLR";
  if (/COMBUSTIBLE/i.test(label)) return "COMB CLR";
  return label.length > 12 ? "CLR" : label;
}

/** Wrap a clearance zone label onto lines that stay strictly inside its dashed outline. */
function wrapClearanceText(label: string, maxWorldW: number, fontMm: number, viewScale: number): readonly string[] {
  const charW = fontMm * 0.58 * viewScale;
  const maxChars = Math.max(6, Math.floor((maxWorldW * 0.86) / Math.max(1, charW)));
  if (label.length <= maxChars) return [label];
  const words = label.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur = `${cur} ${w}`;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Where else in its zone a clearance note may go, as fractions of the room around it: nearest the middle first. */
const CLEARANCE_LABEL_SHIFTS: ReadonlyArray<readonly [number, number]> = [
  [0, 0.5], [0, -0.5], [0.5, 0], [-0.5, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1],
];

function drawClearanceLabel(
  label: string,
  candidates: ReadonlyArray<{ readonly mid: Vec2; readonly w: number; readonly h: number; readonly along?: Vec2 }>,
  text: TextFn,
  viewScale: number,
  takenBoxes?: PartLabelStore,
  coveringRuns?: PartLabelIndex,
): void {
  const short = compactClearanceLabel(label);
  const textsToTry = short !== label ? [label, short] : [label];
  for (const cand of candidates) {
    for (const candidateText of textsToTry) {
      let fontMm = CLEARANCE_LABEL_MAX_MM;
      let lines = wrapClearanceText(candidateText, cand.w, fontMm, viewScale);
      const fitsBox = () =>
        lines.length <= 2 &&
        lines.length * fontMm * 1.25 * viewScale <= cand.h * 0.82 &&
        lines.every((l) => l.length * fontMm * 0.58 * viewScale <= cand.w * 0.88);
      while (fontMm > CLEARANCE_LABEL_MIN_MM && !fitsBox()) {
        fontMm = Math.max(CLEARANCE_LABEL_MIN_MM, fontMm - 0.1);
        lines = wrapClearanceText(candidateText, cand.w, fontMm, viewScale);
      }
      if (!fitsBox()) continue;

      const stepWorld = fontMm * 1.25 * viewScale;
      const totalH = (lines.length - 1) * stepWorld;
      const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), "");
      const baseBox = worldTextBox(cand.mid, longest, fontMm, viewScale);
      const halfW = (baseBox.max.x - baseBox.min.x) / 2;
      const halfH = (totalH + fontMm * viewScale) / 2;
      const boxAt = (c: Vec2): PartLabelBox => ({ min: { x: c.x - halfW, y: c.y - halfH }, max: { x: c.x + halfW, y: c.y + halfH } });
      // Never draw clearance text over an existing equipment mark or symbol.
      const clear = (c: Vec2) => !takenBoxes || !overlapsLabelStore(takenBoxes, boxAt(c));
      let mid = cand.mid;
      if (coveringRuns?.overlaps(boxAt(mid))) {
        // A run prints over the middle of the zone: use another spot inside it when one is clear.
        const u = cand.along ?? { x: 1, y: 0 };
        const reachU = Math.max(0, cand.w * 0.47 - halfW);
        const reachV = Math.max(0, cand.h * 0.45 - halfH);
        const moved = CLEARANCE_LABEL_SHIFTS.map(([a, b]) => ({
          x: cand.mid.x + u.x * a * reachU - u.y * b * reachV,
          y: cand.mid.y + u.y * a * reachU + u.x * b * reachV,
        })).find((c) => clear(c) && !coveringRuns.overlaps(boxAt(c)));
        if (moved) mid = moved;
      }
      if (!clear(mid)) continue;
      const fullBox = boxAt(mid);

      const baselineShift = fontMm * 0.35 * viewScale;
      for (let i = 0; i < lines.length; i++) {
        const p: Vec2 = { x: mid.x, y: mid.y + totalH / 2 - i * stepWorld - baselineShift };
        text(p, lines[i]!, fontMm, "middle");
      }
      addLabelBox(takenBoxes, asWords(fullBox));
      return;
    }
  }
}

export interface BatchedClearanceZone {
  readonly name: string;
  readonly corners: readonly [Vec2, Vec2, Vec2, Vec2];
  readonly line: LineFn;
  readonly text: TextFn;
}

/** Merge touching or overlapping clearance zones with the same label and alignment into one clean dashed boundary and one centered label. */
export function drawPartClearancesBatch(
  zones: readonly BatchedClearanceZone[],
  viewScale = DEFAULT_SYMBOL_SCALE,
  takenBoxes?: PartLabelStore,
  coveringRuns?: PartLabelIndex,
): void {
  if (zones.length === 0) return;
  const MERGE_TOL_MM = 50;
  // Canonical orientation angle in [0, pi/2) so 0/90/180/270 boxes share one local orthogonal grid.
  const angleOf = (c: readonly [Vec2, Vec2, Vec2, Vec2]): number => {
    const a = Math.atan2(c[1].y - c[0].y, c[1].x - c[0].x);
    let m = ((a % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
    if (Math.abs(m - Math.PI / 2) < 0.03) m = 0;
    return m;
  };
  interface LocalBox {
    readonly zone: BatchedClearanceZone;
    readonly label: string;
    readonly angle: number;
    readonly minU: number;
    readonly maxU: number;
    readonly minV: number;
    readonly maxV: number;
  }
  const byBucket = new Map<string, LocalBox[]>();
  for (const zone of zones) {
    const label = zone.name.toUpperCase();
    const angle = angleOf(zone.corners);
    const bucketAngle = Math.round((angle * 180) / Math.PI / 2) * 2;
    const key = `${label}\u0000${bucketAngle}`;
    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const q of zone.corners) {
      const u = q.x * cos - q.y * sin;
      const v = q.x * sin + q.y * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const list = byBucket.get(key);
    const entry: LocalBox = { zone, label, angle, minU, maxU, minV, maxV };
    if (list) list.push(entry);
    else byBucket.set(key, [entry]);
  }

  for (const list of byBucket.values()) {
    // Connected components of overlapping or touching boxes (within MERGE_TOL_MM).
    const visited = new Array<boolean>(list.length).fill(false);
    for (let start = 0; start < list.length; start++) {
      if (visited[start]) continue;
      const cluster: LocalBox[] = [];
      const stack = [start];
      visited[start] = true;
      while (stack.length > 0) {
        const idx = stack.pop()!;
        const cur = list[idx]!;
        cluster.push(cur);
        for (let j = 0; j < list.length; j++) {
          if (visited[j]) continue;
          const o = list[j]!;
          if (cur.minU <= o.maxU + MERGE_TOL_MM && cur.maxU >= o.minU - MERGE_TOL_MM && cur.minV <= o.maxV + MERGE_TOL_MM && cur.maxV >= o.minV - MERGE_TOL_MM) {
            visited[j] = true;
            stack.push(j);
          }
        }
      }
      const rep = cluster[0]!;
      if (cluster.length === 1) {
        const c = rep.zone.corners;
        for (let i = 0; i < 4; i++) rep.zone.line(c[i] ?? c[0], c[(i + 1) % 4] ?? c[0], "thin", [...CLEARANCE_DASH]);
        const xs = c.map((p) => p.x);
        const ys = c.map((p) => p.y);
        const zoneW = Math.max(1, Math.max(...xs) - Math.min(...xs));
        const zoneH = Math.max(1, Math.max(...ys) - Math.min(...ys));
        const mid: Vec2 = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
        drawClearanceLabel(rep.label, [{ mid, w: zoneW, h: zoneH }], rep.zone.text, viewScale, takenBoxes, coveringRuns);
        continue;
      }

      // Snap near-identical coordinates (within MERGE_TOL_MM) so side-by-side boxes with tiny gaps fuse into one smooth outline.
      const dedupeCoords = (raw: number[]): number[] => {
        raw.sort((a, b) => a - b);
        const out: number[] = [];
        for (const v of raw) {
          if (out.length === 0 || v - out[out.length - 1]! > 1e-3) out.push(v);
        }
        return out;
      };
      const us = dedupeCoords(cluster.flatMap((b) => [b.minU, b.maxU]));
      const vs = dedupeCoords(cluster.flatMap((b) => [b.minV, b.maxV]));
      const cols = us.length - 1;
      const rows = vs.length - 1;
      const filled = Array.from({ length: cols }, () => new Array<boolean>(rows).fill(false));
      const pad = MERGE_TOL_MM / 2;
      for (let ci = 0; ci < cols; ci++) {
        const mu = ((us[ci]! + us[ci + 1]!) / 2);
        for (let ri = 0; ri < rows; ri++) {
          const mv = ((vs[ri]! + vs[ri + 1]!) / 2);
          // Fill cell if covered by any rectangle, or if it bridges a tiny gap (<= MERGE_TOL_MM) between two touching boxes along one axis.
          if (cluster.some((b) => mu >= b.minU - 1e-3 && mu <= b.maxU + 1e-3 && mv >= b.minV - 1e-3 && mv <= b.maxV + 1e-3)) {
            filled[ci]![ri] = true;
          } else if (us[ci + 1]! - us[ci]! <= MERGE_TOL_MM && cluster.some((b) => mu >= b.minU - pad && mu <= b.maxU + pad && mv >= b.minV - 1e-3 && mv <= b.maxV + 1e-3)) {
            filled[ci]![ri] = true;
          } else if (vs[ri + 1]! - vs[ri]! <= MERGE_TOL_MM && cluster.some((b) => mv >= b.minV - pad && mv <= b.maxV + pad && mu >= b.minU - 1e-3 && mu <= b.maxU + 1e-3)) {
            filled[ci]![ri] = true;
          }
        }
      }
      const cos = Math.cos(rep.angle);
      const sin = Math.sin(rep.angle);
      const toWorld = (u: number, v: number): Vec2 => ({ x: u * cos - v * sin, y: u * sin + v * cos });
      // Emit merged horizontal boundary segments.
      for (let ri = 0; ri <= rows; ri++) {
        let runStart: number | null = null;
        for (let ci = 0; ci <= cols; ci++) {
          const below = ci < cols && ri > 0 ? filled[ci]![ri - 1]! : false;
          const above = ci < cols && ri < rows ? filled[ci]![ri]! : false;
          const isEdge = ci < cols && below !== above;
          if (isEdge && runStart === null) runStart = ci;
          else if (!isEdge && runStart !== null) {
            rep.zone.line(toWorld(us[runStart]!, vs[ri]!), toWorld(us[ci]!, vs[ri]!), "thin", [...CLEARANCE_DASH]);
            runStart = null;
          }
        }
      }
      // Emit merged vertical boundary segments.
      for (let ci = 0; ci <= cols; ci++) {
        let runStart: number | null = null;
        for (let ri = 0; ri <= rows; ri++) {
          const left = ri < rows && ci > 0 ? filled[ci - 1]![ri]! : false;
          const right = ri < rows && ci < cols ? filled[ci]![ri]! : false;
          const isEdge = ri < rows && left !== right;
          if (isEdge && runStart === null) runStart = ri;
          else if (!isEdge && runStart !== null) {
            rep.zone.line(toWorld(us[ci]!, vs[runStart]!), toWorld(us[ci]!, vs[ri]!), "thin", [...CLEARANCE_DASH]);
            runStart = null;
          }
        }
      }
      // Pick candidate interior positions inside the merged polygon's largest filled sub-rectangles
      // (never in the empty notch of an L-shaped merged clearance), largest first.
      const labelCands: Array<{ readonly mid: Vec2; readonly w: number; readonly h: number; readonly area: number; readonly along: Vec2 }> = [];
      for (const b of cluster) {
        const w = Math.max(1, b.maxU - b.minU);
        const h = Math.max(1, b.maxV - b.minV);
        const cx = (b.minU + b.maxU) / 2;
        const cy = (b.minV + b.maxV) / 2;
        labelCands.push({ mid: toWorld(cx, cy), w, h, area: w * h, along: { x: cos, y: sin } });
      }
      labelCands.sort((a, b) => b.area - a.area);
      drawClearanceLabel(rep.label, labelCands, rep.zone.text, viewScale, takenBoxes, coveringRuns);
    }
  }
}

/** A placed part's clearance zones in plan: a dashed outline each, with wrapped text kept strictly inside the zone. */
export function drawPartClearances(model: ModelState, part: PartInstance, line: LineFn, text: TextFn, viewScale = DEFAULT_SYMBOL_SCALE, takenBoxes?: PartLabelStore): void {
  const zones: BatchedClearanceZone[] = partClearances(model, part).map((z) => ({
    name: clearanceLabel(z),
    corners: z.corners,
    line,
    text,
  }));
  drawPartClearancesBatch(zones, viewScale, takenBoxes);
}

/** Drawing category of a routed element (views can hide duct and pipe separately). */
export function runCategory(el: BimElement): "duct" | "duct_fitting" | "pipe" | null {
  return runViewCategory(el);
}
