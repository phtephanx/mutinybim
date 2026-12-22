import { lengthText, paperSizeText, unitSystemOf, type UnitSystem } from "../display-units";
import { activeCategoryRegistry, isRepetitiveDevicePartCategory, type CategoryRegistry } from "../categories/registry";
import { activePackSet, withModelStatePacks } from "../packs/scope";
import type { PackSet } from "../packs/set";
import { registerRevisionCarry } from "../revision-carry";
import { disciplineCovers, disciplineDef } from "../disciplines/registry";
import { memberCategoryOf } from "../annotation/members";
import { linkedAnchorModelsOf, withLinkedReferenceModels } from "../reference-geometry/linked-anchors";
import { siteImageryCorners, siteOf } from "../site";
import { OVERHANG_TOLERANCE_MM, frameOverhang, sheetDrawingArea, type ViewportOverhang } from "../layout/sheet-layout";
import { drawNorthArrow, viewRotationDeg, viewportNorthArrow } from "./north";
import { drawTitleBlock } from "./title-block";
import { columnSectionHolePlan, columnSectionPlan } from "../elements/member-section";
import { TITLE_BLOCK_MIN_CAP_MM, fitTitleBlockText, type TitleBlockFitRecord } from "./title-block-fit";
import { withSheetFieldValues } from "../project-parameters";
import { DOCUMENT_ZONE, documentIndex, viewContentItems, viewportAnchorSize } from "../commands/views";
import { TEXT_WIDTH_PER_CHAR, effectiveCrop, rectCenter, viewWindow, windowPaperSize, type Rect } from "../crop";
import {
  DEFAULT_ANNOTATION_CROP_OFFSET_MM,
  DEFAULT_CUT_HEIGHT_MM,
  DEFAULT_DETAIL_SCALE,
  DEFAULT_PLAN_SCALE,
  dualScaleLabel,
  profileStationStyle,
  resolveViewElement,
  resolveViewProps,
  sheetPaperSize,
  scaleLabel,
  viewportHasTitle,
  viewportTitleShows,
  type CutPattern,
  type DetailLevel,
  type DrawingItem,
  type ViewCategory,
  type Viewport,
  type VisualStyle,
} from "../documents";
import { add, length, perp, scale, segmentSpansInOutline, sub, tiltedZ, unit } from "../geometry";
import { modelLevels, viewFloorMm, viewLevelNames, viewModelLevel } from "../levels";
import { allUnderlays, spacesOnLevel } from "../spaces/space-index";
import { outlineAreaMm2, spaceOutlines } from "../spaces/space-geometry";
import type { Space } from "../spaces/types";
import { distanceToOutline } from "../propose/perimeter";
import { underlayMatchesPlanView, underlayMatchesSectionView, underlayWorldGeometry } from "../spaces/underlay-plane";
import { levelOf } from "../fields/providers/level-room";
import { anchorOf } from "../model";
import { noteDrawing, type TextBlock } from "../annotation/text-note";
import { figureFrame, figurePrimitives, type SheetImage } from "../annotation/figures";
import { layoutMarkupLabels, markupBounds, markupToPrimitives, type MarkupLabel } from "../annotation/markups";
import { forEachPartitionMember, partitionMembers } from "../partition";
import { displayContextOf, displayResolver, resolveTextStyle, type DisplayResolver } from "../organization/model";
import { clipSegment } from "../reference";
import { applyReferenceDisplayForView, resolveReferenceDisplay } from "../reference-display";
import { elementValues, elementsOfKind, recordsOfKinds } from "../store";
import { DEFAULT_PARTITION, type BimElement, type Level, type ModelState, type Sheet, type Vec2, type ViewElement } from "../types";
import { FaceIndex, isoProjector, planProjector, projectSolid, projectSolidFaces, sectionProjector, splitHidden, type Face, type ProjEdge, type ProjectedSolid, type Projector } from "./projection";
import { dashOf, fillHexToGrey, graphicSegments, penOf, planGraphicsContext, planGraphicsOf } from "./plan-graphics";
import { resolveElementFaceMaterials, resolveElementMaterial } from "../materials";
import { kindRowOf, storedField } from "../kinds";
import { elementKindTable } from "../registry/element-kind-point";
import { isKernelElementKind } from "../registry/element-kinds";
import type { PlanGraphic, SectionGraphic, SectionGraphicsContext } from "../registry/kind-row-faces";
import {
  drawReferenceLayers,
  feetInches,
  type Pen,
  type Primitive,
  type SheetClipRegion,
  type SheetItemBox,
  type SheetReference,
  type SheetScene,
  type TagPlacement,
  type Tone,
} from "./sheet";
import { DEFAULT_PLAN_CROSSING_GAP_MM, breakPlanLineCrossings } from "./plan-crossings";
import { buildStackedRunCalloutLines, computePlanRunLayout, type StackedRunGroup, type StackedRunLayout } from "./stacked-runs";
import { expandStructuredTableBlocks, type SheetObstacleRect } from "./table-blocks";
import { renderLegendBlockPrimitives } from "./legend-block";
import { renderKeynotesBlockPrimitives } from "./keynote-block";
import { renderSpecSheetBlock, renderSpecSheetBlockPrimitives } from "./spec-sheet";
import type { SheetTableGraphics } from "./table-graphics";
import { drawProfileView } from "./profile-view";

export * from "./plan-crossings";
export * from "./table-blocks";
export * from "./legend-block";
export * from "./table-graphics";
export * from "./keynote-block";
import { loadPointPosition, loadPointsOnHost } from "../load-points/model";
import { drawScheduleView } from "../schedules/view";
import { defaultTagStyleFor, dimensionPoints, paperTextWidth, drawDimension, drawTag, tagColumns, tagItemBox, tagLines, type AnnotationDrawContext } from "../annotation/annotations";
import { annotation3dState, noteIn3dView } from "../annotation/view3d-anchors";
import { PATTERN_DASH, categoryOf, drawDetailItem } from "../annotation/detailing";
import type { SheetRevision } from "../documents";
import type { RunFitting } from "../routing/types";
import { resolvePartPlan } from "./part-outline";
import { PartLabelIndex, drawPartClearancesBatch, drawPartSymbol, drawRunFitting, drawRunSegment, isSingleLineRun, partPlanOutline, systemLine, type BatchedClearanceZone, type PartLabelBox, type TextDrawStyle } from "./runs";
import { partClearances } from "../spatial";
import { clearanceLabel } from "../part-model/clearance";
import { textUnderColour } from "./text-over-colour";
import { flexPlanPoints, flexPoints } from "../routing/flex";
import { INSULATION_DASH, insulationSectionCuts } from "./insulation";
import { insulationHiddenInView } from "../view-categories";
import { isBuildingStoryLevel, isRoofDatumLevel } from "../routing/levels-across";
import { elementCategoryChain, elementLook, elementViewCategory } from "../categories/element";
import { draftingCategoryId } from "../categories/registry";
import { DEFAULT_LOOK, categoryLook, hasCategoryOverrides, lookTone, resolveChain, type CategoryLook } from "../categories/resolve";
import { SYSTEM_LINE_PATTERNS, SYSTEM_PATTERN_DASH } from "../routing/system-graphics";
import { BUILDING_ROLE, elementSolid, hull2, kindHasBody, planPointsOf, viewSolid3d, type ElementSolid, type SolidRole } from "./solids";
import { slabSlopeGradient, slabTop, slabTopRange } from "../placement/slab-top";
import { readSlabEdgeThickenings } from "../placement/slab-edge-thickening";
import { columnVerticalSpan } from "../placement/top-tie";
import { cameraProjector, projectSolidInBox } from "./view3d-drawing";
import { boxAabb, boxKeepPlanes, boxOverRect, elementFloorMm, viewCropBox3d } from "../view3d";
import type { LinkedSurfaceSource } from "../surfaces/surfaces-at";
import { linkedContextSolids } from "./linked-3d";
import { drawViewGraphics } from "../layout/view-graphics-point";
import { GRID_HEAD_STUB_MM, gridHeadKey, layoutGridHeads, type GridHeadLayout, type GridHeadInput } from "../annotation/grid-heads";
import { drawCallout, drawElevationMark, drawSectionMark, drawViewTitleBubble, gridBubbleEndpoints, planReferenceClip, planReferenceViews, referencingSheet, viewportTitleLayout } from "../annotation/callouts";
import { clipPolygonToPieces, clipSegmentToPolygon, decomposePolygonConvex, pointInPolygon, type ConvexClipPiece } from "./polygon-clip";
import { inkGreyTextOnFills } from "./text-ground";
import { typicalCopiesOf } from "../organization/typicals";
import { fieldBlockTextBlock, type FrozenBlocks } from "../blocks/sheet-block";
import { renderFieldBlock } from "../blocks/render";
import type { PartInstance } from "../types";
import type { Ceiling } from "../ceilings/types";
import { ceilingForm, ceilingGrid, ceilingHeightAtPoint, ceilingRole, ceilingSlope, isOpenToStructure, TILE_2FT_MM, TILE_4FT_MM } from "../ceilings";
import { openingSillMm } from "../hosting/rows";

/**
 * Drawing views and sheets from the model's view, sheet, viewport and drawing
 * elements. Plans draw what is on their level inside the crop region; sections
 * cut walls, slabs and ducts along the cut line; 3D views draw an isometric
 * outline; detail views draw their own drawing-only linework. Sheets draw each
 * viewport at its scale plus the sheet's notes, lines, rectangles, clouds and
 * title block. The scene graph is the same one the SVG and PDF writers use.
 */

const FT = 304.8;

/** Linked-model linework per view id (cut on the server from the linked IFC at the view's level and cut height). */
export type ViewBackgrounds = Readonly<Record<string, readonly SheetReference[]>>;

export interface SheetDrawOptions {
  /** The project's name, printed as PROJECT unless the sheet's own `project_name` field says otherwise. */
  readonly projectName: string;
  /** The project's number, printed as PROJECT NO. unless the sheet's own `project_number` field says otherwise. */
  readonly projectNumber?: string;
  /** The firm named at the head of the title block, unless the sheet's own `firm_name` field says otherwise. */
  readonly firmName?: string;
  readonly backgrounds?: ViewBackgrounds;
  /**
   * Linked models (the host's linked index, `LinkedSurfaceSource`) drawn as
   * halftone context in saved 3D views (`linked-3d.ts`), within each view's
   * crop box and as each view's linked-model display allows. Absent: none.
   */
  readonly linked3d?: readonly LinkedSurfaceSource[];
  /** Issued copies: block id → the rendered value frozen at issue. Absent: live. */
  readonly frozenBlocks?: FrozenBlocks;
  /** A library title block's project address, state (picks the firm's registration number), owner and consultants by role, and seal statement; the sheet's own fields win. */
  readonly projectAddress?: string;
  readonly projectState?: string;
  readonly consultants?: Readonly<Record<string, string>>;
  readonly sealStatement?: string;
  /** Draw sheet review markups on top of the sheet (default false so issued permit prints stay clean; true for check sets & agent review images). */
  readonly includeMarkups?: boolean;
  /** Include resolved/cleared review markups when `includeMarkups` is true (default false). */
  readonly includeResolvedMarkups?: boolean;
}

/** Where a view sits on paper: the frame centre and size, the scale, and the model point at the centre. */
export interface ViewFrame {
  readonly center: Vec2;
  readonly size: Vec2;
  readonly scale: number;
  /** In the view's own drawing frame: plan x/y, section along-cut/elevation, 3D isometric u/v. */
  readonly modelCenter: Vec2;
  /** Degrees counter-clockwise the drawing turns about `modelCenter` (true-north plans). Absent: 0. */
  readonly rotationDeg?: number;
  /** Paper size of the unturned window, when it differs from `size` (a turned plan's frame is the turned window's bounds). */
  readonly windowSize?: Vec2;
  /** Paper-mm adjustment for an unpositioned title when the frame overhangs the sheet. */
  readonly defaultTitleOffsetMm?: Vec2;
}

function turn(v: Vec2, deg: number): Vec2 {
  if (!deg) return v;
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
}

/** A frame for a window at a scale, turned by `rotationDeg`: the frame on paper bounds the turned window. */
export function turnedFrame(center: Vec2, window: Rect, scale: number, rotationDeg: number): ViewFrame {
  const size = windowPaperSize(window, scale);
  const modelCenter = rectCenter(window);
  if (!rotationDeg) return { center, size, scale, modelCenter };
  const a = (rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  return { center, size: { x: size.x * c + size.y * s, y: size.x * s + size.y * c }, scale, modelCenter, rotationDeg, windowSize: size };
}

export function viewScale(view: ViewElement): number {
  if (view.viewType === "profile") return view.props?.profile?.horizontalScale ?? view.props?.scale ?? 600;
  return view.props?.scale ?? (view.viewType === "detail" ? DEFAULT_DETAIL_SCALE : DEFAULT_PLAN_SCALE);
}

/** What the view shows (crop box, or all content with crop off) and its window in the view's drawing frame. */
export function viewCropAndWindow(model: ModelState, view: ViewElement): { crop: Rect; window: Rect } {
  const crop = effectiveCrop(model, view, viewContentItems(model, view));
  return { crop, window: viewWindow(view, crop, model) };
}

/** The view's model window centre in its own drawing frame. */
export function viewModelCenter(model: ModelState, view: ViewElement): Vec2 {
  return rectCenter(viewCropAndWindow(model, view).window);
}

export function modelToPaper(frame: ViewFrame, p: Vec2): Vec2 {
  const d = turn({ x: p.x - frame.modelCenter.x, y: p.y - frame.modelCenter.y }, frame.rotationDeg ?? 0);
  return { x: frame.center.x + d.x / frame.scale, y: frame.center.y - d.y / frame.scale };
}

export function paperToModel(frame: ViewFrame, p: Vec2): Vec2 {
  const d = turn({ x: (p.x - frame.center.x) * frame.scale, y: -(p.y - frame.center.y) * frame.scale }, -(frame.rotationDeg ?? 0));
  return { x: frame.modelCenter.x + d.x, y: frame.modelCenter.y + d.y };
}


interface Painter {
  readonly prims: Primitive[];
  /** Filled surfaces and poche, printed under the view's linework. */
  readonly fills: Primitive[];
  readonly tags: TagPlacement[];
  /** Model window in the view's drawing frame: linework is clipped to it. */
  readonly min: Vec2;
  readonly max: Vec2;
  /** Optional custom polygonal crop boundary (model mm, >= 3 vertices) when `view.props.cropPolygon` is active. */
  readonly clipPoly?: readonly Vec2[];
  /** Precomputed convex decomposition of `clipPoly` for fast fill clipping. */
  readonly clipPieces?: readonly ConvexClipPiece[];
  /** Where notes, tags and dimension text may sit: the window, or past it by the annotation crop offset. */
  readonly noteMin: Vec2;
  readonly noteMax: Vec2;
  /** True when annotation crop lets labels reach past `clipPoly`. */
  readonly annotationCropReach: number;
  /** The plan crop (3D views filter what they draw by it). */
  readonly crop: Rect;
  readonly scale: number;
  readonly toPaper: (p: Vec2) => Vec2;
  /** Notes drawn in this view, laid out (they print through the text writers, not as primitives). */
  readonly blocks: TextBlock[];
  /** Dash for the element being drawn (demolished, by the view's phase filter); undefined draws solid. */
  dash: readonly number[] | undefined;
  /** Primitives intentionally drawn into the annotation margin past the model crop box (e.g. grid bubbles). */
  readonly unclipped?: Set<Primitive>;
}

function painter(prims: Primitive[], fills: Primitive[], tags: TagPlacement[], frame: ViewFrame, view: ViewElement, crop: Rect, blocks: TextBlock[], unclipped?: Set<Primitive>): Painter {
  const window = frame.windowSize ?? frame.size;
  const half = { x: (window.x * frame.scale) / 2, y: (window.y * frame.scale) / 2 };
  const min = sub(frame.modelCenter, half);
  const max = add(frame.modelCenter, half);
  const reach = view.props?.annotationCrop ? (view.props.annotationCropOffsetMm ?? DEFAULT_ANNOTATION_CROP_OFFSET_MM) * frame.scale : 0;
  const rawPoly = view.props?.cropView !== false && view.props?.cropPolygon && view.props.cropPolygon.length >= 3 ? view.props.cropPolygon : undefined;
  const clipPieces = rawPoly ? decomposePolygonConvex(rawPoly) : undefined;
  return {
    prims,
    fills,
    tags,
    min,
    max,
    ...(rawPoly && clipPieces && clipPieces.length > 0 ? { clipPoly: rawPoly, clipPieces } : {}),
    noteMin: { x: min.x - reach, y: min.y - reach },
    noteMax: { x: max.x + reach, y: max.y + reach },
    annotationCropReach: reach,
    crop,
    scale: frame.scale,
    toPaper: (p) => modelToPaper(frame, p),
    blocks,
    dash: undefined,
    ...(unclipped ? { unclipped } : {}),
  };
}

interface RunLineMeta {
  readonly group: string;
  readonly elevationMm: number;
}

/** Draw the grade arrow within a continuous strip of floor material. */
function drawSlabSlopeArrow(p: Painter, outline: readonly Vec2[], gradient: Vec2, tone: Tone, holes?: readonly (readonly Vec2[])[]): void {
  const rise = Math.hypot(gradient.x, gradient.y);
  if (!(rise > 0)) return;
  const u = { x: gradient.x / rise, y: gradient.y / rise };
  const n = { x: -u.y, y: u.x };
  const center = centroidOf(outline);
  let lo = Infinity;
  let hi = -Infinity;
  for (const q of outline) {
    const s = (q.x - center.x) * u.x + (q.y - center.y) * u.y;
    if (s < lo) lo = s;
    if (s > hi) hi = s;
  }
  const start = add(center, scale(u, lo));
  const end = add(center, scale(u, hi));
  let offset = 0, span = 0;
  for (const [s0, s1] of segmentSpansInOutline(outline, start, end, holes)) {
    if (s1 - s0 > span) {
      offset = s0;
      span = s1 - s0;
    }
  }
  if (!span) return;
  // On a long ramp leave the midpoint clear for a cross-section marker.
  const c = add(start, scale(u, offset + span / (span > 80 * p.scale ? 3 : 2)));
  const half = Math.min(12 * p.scale, span * 0.4);
  const tail = { x: c.x - u.x * half, y: c.y - u.y * half };
  const tip = { x: c.x + u.x * half, y: c.y + u.y * half };
  const head = Math.min(2 * p.scale, half / 2);
  lineIn(p, tail, tip, "thin", tone);
  lineIn(p, { x: tip.x - u.x * head + n.x * head * 0.5, y: tip.y - u.y * head + n.y * head * 0.5 }, tip, "thin", tone);
  lineIn(p, { x: tip.x - u.x * head - n.x * head * 0.5, y: tip.y - u.y * head - n.y * head * 0.5 }, tip, "thin", tone);
  const label = { x: c.x + n.x * 2.5 * p.scale, y: c.y + n.y * 2.5 * p.scale };
  textIn(p, label, `UP ${(Math.round(rise * 1000) / 10).toFixed(1)}%`, 2.5, "middle", tone, { mask: true });
}

function lineIn(p: Painter, a: Vec2, b: Vec2, pen: Pen, tone: Tone, explicitDash?: readonly number[], runMeta?: RunLineMeta): void {
  const dash = explicitDash ?? p.dash;
  const clipped = clipSegment(a, b, p.min, p.max);
  if (!clipped) return;
  const meta = runMeta ? { runGroup: runMeta.group, runElevationMm: runMeta.elevationMm } : {};
  if (p.clipPoly) {
    for (const seg of clipSegmentToPolygon(clipped[0], clipped[1], p.clipPoly)) {
      const prim: Primitive = { kind: "line", a: p.toPaper(seg[0]), b: p.toPaper(seg[1]), pen, ...(tone !== "ink" ? { tone } : {}), ...(dash ? { dash } : {}), ...meta };
      p.prims.push(prim);
    }
    return;
  }
  const prim: Primitive = { kind: "line", a: p.toPaper(clipped[0]), b: p.toPaper(clipped[1]), pen, ...(tone !== "ink" ? { tone } : {}), ...(dash ? { dash } : {}), ...meta };
  p.prims.push(prim);
}

function circleIn(p: Painter, center: Vec2, radius: number, pen: Pen, tone: Tone, explicitDash?: readonly number[]): void {
  if (radius <= 0) return;
  if (center.x + radius < p.min.x || center.x - radius > p.max.x || center.y + radius < p.min.y || center.y - radius > p.max.y) return;
  const dash = explicitDash ?? p.dash;
  // When the circle straddles the crop boundary (or when a polygonal crop is active), clip as fine segments so nothing extends past the crop.
  if (p.clipPoly || center.x - radius < p.min.x || center.x + radius > p.max.x || center.y - radius < p.min.y || center.y + radius > p.max.y) {
    const steps = 28;
    for (let i = 0; i < steps; i++) {
      const a0 = (i / steps) * Math.PI * 2;
      const a1 = ((i + 1) / steps) * Math.PI * 2;
      lineIn(p, { x: center.x + radius * Math.cos(a0), y: center.y + radius * Math.sin(a0) }, { x: center.x + radius * Math.cos(a1), y: center.y + radius * Math.sin(a1) }, pen, tone, dash);
    }
    return;
  }
  p.prims.push({ kind: "circle", at: p.toPaper(center), r: radius / p.scale, pen, ...(tone !== "ink" ? { tone } : {}), ...(dash ? { dash } : {}) });
}

/** Use the same clipped bubble geometry for drawing a grid and reserving its labels. */
function planGridBubbles(view: ViewElement, p: Painter, el: Extract<BimElement, { kind: "grid" }>) {
  if (p.clipPoly && clipSegmentToPolygon(el.start, el.end, p.clipPoly).length === 0) return null;
  return gridBubbleEndpoints(el.start, el.end, p.scale, p.min, p.max, p.toPaper, view.props?.gridHeadOffsetsMm?.[el.id]);
}

/** The annotation margin can hold a mark, but it must not pull an off-sheet part into the plan. */
function partAnchorVisible(p: Painter, at: Vec2): boolean {
  return at.x >= p.min.x && at.x <= p.max.x && at.y >= p.min.y && at.y <= p.max.y &&
    (!p.clipPoly || pointInPolygon(at, p.clipPoly, 1e-3));
}

function inside(p: Painter, at: Vec2): boolean {
  if (at.x < p.noteMin.x || at.x > p.noteMax.x || at.y < p.noteMin.y || at.y > p.noteMax.y) return false;
  if (p.clipPoly && !pointInPolygon(at, p.clipPoly, p.annotationCropReach > 0 ? p.annotationCropReach : 1e-3)) return false;
  return true;
}

/** The whole printed text (not just where it starts) lies where notes may sit, so nothing prints past the crop. */
function textFits(p: Painter, at: Vec2, text: string, size: number, anchor: "start" | "middle" | "end", measuredWidth = 0): boolean {
  const w = Math.max(measuredWidth, text.length * size * TEXT_WIDTH_PER_CHAR * p.scale);
  const x0 = anchor === "start" ? at.x : anchor === "middle" ? at.x - w / 2 : at.x - w;
  if (x0 < p.noteMin.x || x0 + w > p.noteMax.x || at.y < p.noteMin.y || at.y + size * p.scale > p.noteMax.y) return false;
  if (p.clipPoly) {
    const cx = x0 + w / 2;
    const cy = at.y + (size * p.scale) / 2;
    const tol = p.annotationCropReach > 0 ? p.annotationCropReach : 1e-3;
    if (!pointInPolygon({ x: cx, y: cy }, p.clipPoly, tol)) return false;
  }
  return true;
}

/** Inline codes own their gap in the run. Reserve their rotated footprint only when inside the annotation crop. */
function reserveInlineCode(p: Painter, at: Vec2, text: string, size: number, modelAngleDeg: number, taken: PartLabelIndex): boolean {
  const halfW = (text.length * size * TEXT_WIDTH_PER_CHAR * p.scale) / 2;
  const halfH = (size * p.scale) / 2;
  const rad = (modelAngleDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const hx = c * halfW + s * halfH;
  const hy = s * halfW + c * halfH;
  if (at.x - hx < p.noteMin.x || at.x + hx > p.noteMax.x || at.y - hy < p.noteMin.y || at.y + hy > p.noteMax.y) return false;
  if (p.clipPoly && !pointInPolygon(at, p.clipPoly, p.annotationCropReach > 0 ? p.annotationCropReach : 1e-3)) return false;
  const pad = p.scale * 0.8;
  taken.add({ min: { x: at.x - hx - pad, y: at.y - hy - pad }, max: { x: at.x + hx + pad, y: at.y + hy + pad } });
  return true;
}

function textIn(p: Painter, at: Vec2, text: string, size: number, anchor: "start" | "middle" | "end", tone: Tone, boldOrStyle: boolean | TextDrawStyle = false): void {
  if (!textFits(p, at, text, size, anchor)) return;
  const st: TextDrawStyle = typeof boldOrStyle === "boolean" ? { bold: boldOrStyle } : boldOrStyle;
  p.prims.push({
    kind: "text",
    at: p.toPaper(at),
    text,
    size,
    anchor,
    ...(st.bold ? { bold: true } : {}),
    ...(st.italic ? { italic: true } : {}),
    ...(st.fontFamily ? { fontFamily: st.fontFamily } : {}),
    ...(st.mask ? { mask: true } : {}),
    ...(st.color ? { color: st.color } : {}),
    ...(st.rotationDeg ? { rotate: -st.rotationDeg } : {}),
    ...(tone !== "ink" ? { tone } : {}),
  });
}

function polygonIn(p: Painter, points: readonly Vec2[], pen: Pen, tone: Tone, dash?: readonly number[]): void {
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (a && b) lineIn(p, a, b, pen, tone, dash);
  }
}

/** The view (Categories shown, Visibility/Graphics) switched this element's category off. */
function hidden(model: ModelState, view: ViewElement, el: BimElement): boolean {
  return !elementLook(model, view, el).visible;
}

/** The dash a category override's line pattern gives; undefined keeps the drawing's linework. */
function patternDash(look: CategoryLook): readonly number[] | undefined {
  const pattern = SYSTEM_LINE_PATTERNS.find((x) => x === look.pattern);
  return pattern === undefined ? undefined : SYSTEM_PATTERN_DASH[pattern];
}

/** Dash for elements a view's phase filter draws dashed (demolished, by default), paper mm. */
export const PHASE_DASH: readonly number[] = [2.5, 1.5];

/** The view's group and phase display for each element. */
function organizationDisplay(model: ModelState, view: ViewElement): DisplayResolver {
  return displayResolver(model, displayContextOf(view));
}

/** The view discipline's default tone for an element; shared by printed and live 3D views. */
export function disciplineTone(view: Pick<ViewElement, "props">, el: BimElement): "ink" | "halftone" {
  const discipline = view.props?.discipline;
  if (!discipline) return "ink";
  // A view of a parent discipline (Fire protection) keeps its children (fire alarm and the rest) in ink.
  return disciplineCovers(discipline, (el.partition ?? DEFAULT_PARTITION).discipline) ? "ink" : "halftone";
}

/**
 * A plan drawn for one discipline leaves out the runs (segments and fittings)
 * of every other registered discipline that isn't an underlay (the building:
 * `DisciplineDef.underlay`). Another discipline's equipment stays, halftone,
 * because the plan's own work connects to it. An element with no partition,
 * or of a discipline this model's set doesn't register, is never left out.
 */
export function leftOutOfDisciplineView(view: Pick<ViewElement, "props">, el: BimElement): boolean {
  if (el.kind !== "run_segment" && el.kind !== "run_fitting") return false;
  const discipline = view.props?.discipline;
  const own = el.partition?.discipline;
  if (!discipline || !own || disciplineCovers(discipline, own)) return false;
  const def = disciplineDef(own);
  return def !== null && def.underlay !== true;
}

/**
 * A plan drawn for one discipline prints another discipline's members (beams,
 * columns, walls, slabs, footings: the members auto-tag tags by mark) as
 * halftone reference, without their automatic labels: another discipline's
 * plan over the framing shows the beams, not their sizes. The view asks for them by
 * listing the member's discipline (or a parent, or `all`) in
 * `showReferenceDisciplines`, or with a category override that sets the
 * member's tone (it then prints as the view's own work). Rooms, openings,
 * equipment and runs keep their labels.
 */
export function referenceMemberLabelHidden(model: Pick<ModelState, "elements">, view: Pick<ViewElement, "props">, el: BimElement, look: Pick<CategoryLook, "halftone"> = elementLook(model, view, el)): boolean {
  const discipline = view.props?.discipline;
  if (!discipline || look.halftone !== null || memberCategoryOf(el) === null) return false;
  const own = (el.partition ?? DEFAULT_PARTITION).discipline;
  if (disciplineCovers(discipline, own)) return false;
  return !(view.props?.showReferenceDisciplines ?? []).some((d) => d === "all" || disciplineCovers(d, own));
}

/** An element's tone: its category's halftone where the view sets one, otherwise by the view's discipline. */
function toneFor(model: ModelState, view: ViewElement, el: BimElement): Tone {
  return lookTone(elementLook(model, view, el), disciplineTone(view, el));
}

/**
 * Elements on the view's level (all of them when the view has none), read
 * through the shared partition index. The view's level matches every model
 * level on the same floor (name ignoring case and punctuation, or elevation),
 * so ductwork routed on "Level 1" draws in a plan of the linked storey "LEVEL 1".
 */
/** Model elements a view draws from: its level's (same-floor levels too), or everything when it has none. */
export function viewLevelElements(model: ModelState, view: ViewElement): BimElement[] {
  return levelElements(model, view);
}

/** Elements drawn in `view` (honouring view templates, discipline, category/system visibility, view range, reached elements from adjacent levels, and phase filters). */
export function visibleViewLevelElements(model: ModelState, rawView: ViewElement): BimElement[] {
  const view = rawView.props?.viewTemplateId ? { ...rawView, props: resolveViewProps(model.elements, rawView).props } : rawView;
  const shownAs = organizationDisplay(model, view);
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  const outsideRange = isPlan ? planViewRangeExcludes(model, view) : null;
  const others = isPlan ? otherLevelElementsInRange(model, view) : [];
  const reached = others.length > 0 ? new Set(others.map((e) => e.id)) : null;
  const own = levelElements(model, view);
  const candidates = others.length === 0 ? own : [...own, ...others];
  const seen = new Set<string>();
  const out: BimElement[] = [];
  for (const el of candidates) {
    if (seen.has(el.id)) continue;
    seen.add(el.id);
    if ("deleted" in el && el.deleted) continue;
    if (leftOutOfDisciplineView(view, el)) continue;
    if (!elementLook(model, view, el).visible) continue;
    if (!reached?.has(el.id) && outsideRange?.(el)) continue;
    if (!shownAs(el).visible) continue;
    out.push(el);
  }
  return out;
}

function levelElements(model: ModelState, view: ViewElement): BimElement[] {
  const names = viewLevelNames(model, view.props?.level, view.props?.levelElevationMm);
  if (!names) return elementValues(model.elements);
  const own = partitionMembers(model, (p) => names.has(p.level));
  // Structural grids are vertical 3D datum planes that appear on every floor plan and RCP;
  // floor plans also include level-spanning elements (`KindRow.spansLevels`) from the level below.
  if (view.viewType === "floor_plan" || view.viewType === "ceiling_plan") {
    const grids = elementsOfKind(model.elements, "grid");
    const columns = elementsOfKind(model.elements, "column");
    const spanningKinds = view.viewType === "floor_plan" ? elementKindTable().kinds.filter((k) => kindRowOf(k)?.spansLevels) : [];
    const spanning = spanningKinds.length > 0 ? recordsOfKinds(model.elements, spanningKinds) : [];
    if (grids.length > 0 || spanning.length > 0 || columns.length > 0) {
      const seen = new Set(own.map((e) => e.id));
      for (const g of grids) {
        if (!seen.has(g.id)) {
          own.push(g);
          seen.add(g.id);
        }
      }
      const viewLvl = viewModelLevel(model, view.props?.level);
      if (viewLvl && columns.length > 0) {
        for (const col of columns) {
          if (seen.has(col.id)) continue;
          const span = columnVerticalSpan(model.elements, col, ownFloor(model, col, 0));
          if (span.baseZMm < viewLvl.elevationMm - 1 && span.topZMm > viewLvl.elevationMm + 1) {
            own.push(col);
            seen.add(col.id);
          }
        }
      }
      if (spanning.length > 0 && viewLvl) {
        const allLevels = modelLevels(model).sort((a, b) => a.elevationMm - b.elevationMm);
        const idx = allLevels.findIndex((l) => l.id === viewLvl.id);
        // Prefer the nearest building story below (skipping non-story ceiling datums).
        let below: (typeof allLevels)[number] | undefined;
        for (let i = idx - 1; i >= 0; i--) {
          if (isBuildingStoryLevel(allLevels[i]!)) {
            below = allLevels[i];
            break;
          }
        }
        if (!below && idx > 0) below = allLevels[idx - 1];
        for (const el of spanning) {
          if (seen.has(el.id)) continue;
          const r = el as unknown as { readonly levelId?: string; readonly topLevelId?: string };
          const landsHere = r.topLevelId === viewLvl.id || (!r.topLevelId && below && r.levelId === below.id);
          if (landsHere) {
            own.push(el);
            seen.add(el.id);
          }
        }
      }
    }
  }
  return own;
}

/** Floor elevation a view draws from (the live canvas cuts from the same one); zero when nothing says. */
function viewFloor(model: ModelState, view: ViewElement): number {
  return viewFloorMm(model, view.props?.level, view.props?.levelElevationMm) ?? 0;
}

/** The floor an element stands on in a view that spans levels (a section, a 3D view): its own level's, else the view's. */
function ownFloor(model: ModelState, el: BimElement, fallbackMm: number): number {
  return levelOf(model.elements, el)?.elevationMm ?? fallbackMm;
}

/**
 * The heights a plan shows, absolute mm: from its bottom less the view depth
 * up to its top. Supports Revit-standard level-relative top planes:
 * - `viewTopRef: "unlimited"` -> no upper clip (`highMm: null`)
 * - `viewTopRef: "level_above"` -> next story/roof above + optional `viewTopMm` offset (default 0)
 * - `viewTopRef: "associated_level"` (or unset with `viewTopMm !== undefined`) -> `floorMm + viewTopMm`
 * - Both unset -> `highMm: null` (legacy plans draw everything on their level; `planReachRange` uses `planAutoTopLimit`).
 */
export function planHeightRange(
  view: Pick<ViewElement, "viewType" | "props">,
  floorMm: number,
  model?: ModelState,
): { readonly lowMm: number | null; readonly highMm: number | null } {
  const props = view.props ?? {};
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  if (!isPlan) return { lowMm: null, highMm: null };
  const lowMm = props.viewBottomMm === undefined ? null : floorMm + props.viewBottomMm - (props.viewDepthMm ?? 0);
  if (props.viewTopRef === "unlimited") {
    return { lowMm, highMm: null };
  }
  if (props.viewTopRef === "level_above") {
    const refElevation = model ? planAutoTopLimit(model, floorMm).elevationMm : floorMm + STOREY_REACH_MM;
    return { lowMm, highMm: refElevation + (props.viewTopMm ?? 0) };
  }
  return {
    lowMm,
    highMm: props.viewTopMm === undefined ? null : floorMm + props.viewTopMm,
  };
}

/**
 * A plan's view range as one test, shared by the printed plan and the live
 * model so the two always agree: true when an element with a body lies wholly
 * below the view's bottom (less its depth) or wholly above its top. Null when
 * the view sets no range (every element on its levels shows).
 */
export function planViewRangeExcludes(model: ModelState, view: Pick<ViewElement, "viewType" | "props">): ((el: BimElement) => boolean) | null {
  const floor = viewFloorMm(model, view.props?.level, view.props?.levelElevationMm) ?? 0;
  const range = planHeightRange(view, floor, model);
  if (range.lowMm === null && range.highMm === null) return null;
  return (el) => {
    const z = cachedHeightRange(model, el, floor) ?? cachedMemberHeightRange(model, el);
    return z !== null && ((range.lowMm !== null && z[1] < range.lowMm) || (range.highMm !== null && z[0] > range.highMm));
  };
}

/** Touching a plan's range at one end is not reaching into it (a wall that stops at the floor above). */
const REACH_EPS_MM = 1;

/**
 * The automatic upper height limit of a plan view when `viewTopMm` is unset:
 * - If another building story exists above this level, stop at the lowest
 *   building story above (multi-story separation).
 * - Otherwise, if one or more roof levels exist above this level (including
 *   stepped high-bay roofs like Low Roof / High Roof), reach up to the highest
 *   roof so high-bay runs beneath a stepped roof are not silently clipped by a
 *   partial ceiling datum or lower roof.
 * - Otherwise fall back to `floor + STOREY_REACH_MM`.
 */
export function planAutoTopLimitForLevels(
  levels: readonly Level[],
  floorMm: number,
): { readonly elevationMm: number; readonly levelName: string | null } {
  let nextStory: { readonly elevationMm: number; readonly name: string } | null = null;
  let highestRoof: { readonly elevationMm: number; readonly name: string } | null = null;
  for (const l of levels) {
    if (l.elevationMm <= floorMm + REACH_EPS_MM) continue;
    if (isBuildingStoryLevel(l)) {
      if (!nextStory || l.elevationMm < nextStory.elevationMm) {
        nextStory = { elevationMm: l.elevationMm, name: l.name };
      }
    } else if (isRoofDatumLevel(l)) {
      if (!highestRoof || l.elevationMm > highestRoof.elevationMm) {
        highestRoof = { elevationMm: l.elevationMm, name: l.name };
      }
    }
  }
  if (nextStory) return { elevationMm: nextStory.elevationMm, levelName: nextStory.name };
  if (highestRoof) return { elevationMm: highestRoof.elevationMm, levelName: highestRoof.name };
  return { elevationMm: floorMm + STOREY_REACH_MM, levelName: null };
}

function planAutoTopLimit(
  model: ModelState,
  floorMm: number,
): { readonly elevationMm: number; readonly levelName: string | null } {
  return planAutoTopLimitForLevels(modelLevels(model), floorMm);
}

/**
 * Resolved upper cut limit above a plan's level (mm) for linked-model background
 * cuts (`cutIfcPlan`). Uses the exact same `viewTopRef` + `planAutoTopLimit`
 * rule as native plans:
 * - `"unlimited"` -> `undefined` (no upper clip)
 * - `"level_above"` -> `(nextStoryOrRoof - floorMm) + (viewTopMm ?? 0)`
 * - `"associated_level"` (or explicit `viewTopMm` without `viewTopRef`) -> `viewTopMm`
 * - Both unset (`Auto`) -> `nextStoryOrRoof - floorMm` (stops cleanly at the story above)
 */
export function planBackgroundTopAboveLevelMm(
  view: Pick<ViewElement, "viewType" | "props">,
  levels: readonly Level[],
): number | undefined {
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  const props = view.props ?? {};
  if (!isPlan || !props.level) return undefined;
  if (props.viewTopRef === "unlimited") return undefined;
  const own = levels.find((l) => l.name === props.level);
  const floorMm = own?.elevationMm ?? props.levelElevationMm ?? 0;
  if (props.viewTopRef === "level_above") {
    const auto = planAutoTopLimitForLevels(levels, floorMm);
    return Math.max(0, auto.elevationMm - floorMm + (props.viewTopMm ?? 0));
  }
  if (props.viewTopMm !== undefined) return Math.max(0, props.viewTopMm);
  if (levels.length === 0) return undefined;
  const auto = planAutoTopLimitForLevels(levels, floorMm);
  return Math.max(0, auto.elevationMm - floorMm);
}

/** Human-readable description of a plan's automatic top limit when `viewTopMm` is unset. */
export function planAutoTopDescription(
  model: ModelState,
  view: Pick<ViewElement, "viewType" | "props">,
): string | null {
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  if (!isPlan || !view.props?.level) return null;
  const floor = viewFloorMm(model, view.props.level, view.props.levelElevationMm) ?? 0;
  const auto = planAutoTopLimit(model, floor);
  const delta = auto.elevationMm - floor;
  const units = unitSystemOf(model);
  const reach = units === "metric" ? lengthText(delta, units) : `${Math.round((delta / 304.8) * 10) / 10} ft`;
  return auto.levelName ? `Auto (to ${auto.levelName}, ${reach})` : `Auto (${reach})`;
}

/**
 * The heights a plan draws other levels' work from, absolute mm: its view
 * range where it sets one; otherwise from its floor up to the next building
 * story (or highest roof above on a top/single-story floor, else a storey's reach).
 */
export function planReachRange(model: ModelState, rawView: Pick<ViewElement, "viewType" | "props">): { readonly lowMm: number; readonly highMm: number } | null {
  const view = rawView.props?.viewTemplateId ? { ...rawView, props: resolveViewProps(model.elements, rawView).props } : rawView;
  const isPlan = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  if (!isPlan || !view.props?.level) return null;
  const floor = viewFloorMm(model, view.props.level, view.props.levelElevationMm) ?? 0;
  const range = planHeightRange(view, floor, model);
  const auto = planAutoTopLimit(model, floor);
  const highMm = view.props?.viewTopRef === "unlimited" ? floor + STOREY_REACH_MM * 4 : (range.highMm ?? auto.elevationMm);
  return { lowMm: range.lowMm ?? floor, highMm };
}

/**
 * Elements standing on other levels that reach into a plan's height range:
 * RTUs hosted on "ROOF LOW POINT" show on the ROOF plan. Read through the
 * partition index, never the whole model: only the levels whose floor lies
 * inside the range, and the one level just below it (what stands on it rises
 * into the range), are opened; then each candidate's own heights decide,
 * read from a cache that lives as long as the element record does.
 */
export function otherLevelElementsInRange(model: ModelState, view: Pick<ViewElement, "viewType" | "props">): BimElement[] {
  return otherLevelReach(model, view).map((x) => x.el);
}

/**
 * An element's heights by its record, with what else they were read from: the
 * floor of its level (a level that moves gets a new floor) and its type's
 * record (a type made taller is a new record). Records never change in place.
 */
const HEIGHTS = new WeakMap<BimElement, { readonly floorMm: number; readonly type: BimElement | undefined; readonly z: readonly [number, number] | null }>();

function cachedHeightRange(model: ModelState, el: BimElement, floorMm: number): readonly [number, number] | null {
  const type = "typeId" in el && typeof el.typeId === "string" ? model.elements[el.typeId] : undefined;
  const held = HEIGHTS.get(el);
  if (held && held.floorMm === floorMm && held.type === type) return held.z;
  const z = elementHeightRange(model, el, floorMm);
  HEIGHTS.set(el, { floorMm, type, z });
  return z;
}

/**
 * A framing or foundation member's heights from its class body, measured from its own level's floor; null for any other
 * element or one with no body. Only the plan's own range test reads it: work on other levels still reaches into a plan
 * by `otherLevelReach`, as it always has.
 */
function memberHeightRange(model: ModelState, el: BimElement): [number, number] | null {
  if (!RANGE_CLIPPED_MEMBER_KINDS.has(el.kind)) return null;
  const solid = elementSolid(model, el, ownFloor(model, el, 0));
  if (!solid) return null;
  let lo = Infinity;
  let hi = -Infinity;
  const take = (z: number) => {
    if (z < lo) lo = z;
    if (z > hi) hi = z;
  };
  for (const piece of solid.pieces) for (const q of [...piece.r0, ...piece.r1]) take(q.z);
  if (solid.mesh) for (let i = 2; i < solid.mesh.positions.length; i += 3) take(solid.mesh.positions[i] ?? 0);
  return Number.isFinite(lo) ? [lo, hi] : null;
}

const MEMBER_HEIGHTS = new WeakMap<BimElement, { readonly floorMm: number | undefined; readonly type: BimElement | undefined; readonly z: readonly [number, number] | null }>();

function cachedMemberHeightRange(model: ModelState, el: BimElement): readonly [number, number] | null {
  if (!RANGE_CLIPPED_MEMBER_KINDS.has(el.kind)) return null;
  const floorMm = levelOf(model.elements, el)?.elevationMm;
  const type = "typeId" in el && typeof el.typeId === "string" ? model.elements[el.typeId] : undefined;
  const held = MEMBER_HEIGHTS.get(el);
  if (held && held.floorMm === floorMm && held.type === type) return held.z;
  const z = memberHeightRange(model, el);
  MEMBER_HEIGHTS.set(el, { floorMm, type, z });
  return z;
}

/** Each element with the floor of the level it stands on (legacy walls and columns are placed from it). */
function otherLevelReach(model: ModelState, view: Pick<ViewElement, "viewType" | "props">): Array<{ readonly el: BimElement; readonly floorMm: number }> {
  const reach = planReachRange(model, view);
  if (!reach) return [];
  const own = viewLevelNames(model, view.props?.level, view.props?.levelElevationMm) ?? new Set<string>();
  const others = modelLevels(model).filter((l) => !own.has(l.name));
  let belowStory = -Infinity;
  let belowAny = -Infinity;
  for (const l of others) {
    if (l.elevationMm <= reach.lowMm + REACH_EPS_MM) {
      if (l.elevationMm > belowAny) belowAny = l.elevationMm;
      if (isBuildingStoryLevel(l) && l.elevationMm > belowStory) belowStory = l.elevationMm;
    }
  }
  // Drop to at least the nearest building story below `reach.lowMm` so an intermediate ceiling
  // datum (e.g. L1 Ceiling at 9'-0") never blocks elements hosted on the story below (Level 1)
  // that rise into this floor's under-slab / floor-plan range.
  const below = belowStory > -Infinity ? belowStory : belowAny;
  const floors = new Map<string, number>();
  for (const l of others) if (l.elevationMm <= reach.highMm && l.elevationMm >= below) floors.set(l.name, l.elevationMm);
  if (floors.size === 0) return [];
  const out: Array<{ el: BimElement; floorMm: number }> = [];
  forEachPartitionMember(
    model,
    (p) => p.zone !== DOCUMENT_ZONE && floors.has(p.level),
    (el) => {
      const floorMm = floors.get((el.partition ?? DEFAULT_PARTITION).level);
      if (floorMm === undefined) return;
      const z = cachedHeightRange(model, el, floorMm);
      if (z !== null && z[1] > reach.lowMm + REACH_EPS_MM && z[0] < reach.highMm - REACH_EPS_MM) out.push({ el, floorMm });
    },
  );
  return out;
}

/** What a plan draws: its level's elements, then other levels' work within its height range. */
export function planElements(model: ModelState, view: ViewElement): BimElement[] {
  const others = otherLevelElementsInRange(model, view);
  const own = levelElements(model, view);
  return others.length === 0 ? own : [...own, ...others];
}

function graphicsForPlan(model: ModelState, view: ViewElement, scale: number, detail: DetailLevel, levelId: string | undefined) {
  return planGraphicsContext(model, {
    scale, levelId: levelId ?? view.props?.level ?? "", detail, drawing: "view", lookingUp: view.viewType === "ceiling_plan",
    ...(view.props?.discipline ? { discipline: view.props.discipline } : {}), ...(view.props ? { viewHints: view.props } : {}),
  });
}

/** Registered physical linework can print without a solid. Probe the plan's own visibility,
 * graphics and clipping, stopping at the first stroke. Text and annotations alone don't count. */
export function planHasModelLinework(model: ModelState, rawView: ViewElement, include: (el: BimElement) => boolean): boolean {
  if (rawView.viewType !== "floor_plan" && rawView.viewType !== "ceiling_plan") return false;
  const view = resolveViewElement(model.elements, rawView);
  const { elements, shows } = planVisibility(model, view);
  const { crop, window } = viewCropAndWindow(model, view);
  const frame = turnedFrame({ x: 0, y: 0 }, window, viewScale(view), viewRotationDeg(siteOf(model), view));
  const p = painter([], [], [], frame, view, crop, []);
  const ctx = graphicsForPlan(model, view, frame.scale, displayOf(model, view).detail, viewModelLevel(model, view.props?.level)?.id);
  for (const el of elements) {
    if (!include(el) || kindRowOf(el.kind)?.nature !== "physical" || !shows(el)) continue;
    const detail = elementLook(model, view, el).detailLevel;
    const graphics = planGraphicsOf(el, detail ? { ...ctx, detail } : ctx);
    if (!graphics) continue;
    for (const g of graphics) {
      for (const [a, b] of graphicSegments(g)) {
        lineIn(p, a, b, "thin", "ink");
        if (p.prims.length > 0) return true;
      }
    }
  }
  return false;
}

/** Placed parts that actually draw in a plan view (matching discipline, category/element visibility, view range, and organization filters). */
export function visiblePlanParts(model: ModelState, rawView: ViewElement): Map<string, PartInstance> {
  const { elements, shows } = planVisibility(model, rawView);
  const shown = new Map<string, PartInstance>();
  for (const el of elements) if (el.kind === "part" && el.planned === undefined && shows(el)) shown.set(el.id, el);
  return shown;
}

/** A plan's elements, already listed by the caller: its own level's, and those reaching into it from other levels. */
interface PlanLists {
  readonly own: readonly BimElement[];
  readonly others: readonly BimElement[];
}

/** The elements a plan may draw, and whether it draws one (discipline, category, view range and organization filters). */
function planVisibility(model: ModelState, rawView: ViewElement, listed?: PlanLists): { readonly elements: readonly BimElement[]; readonly shows: (el: BimElement) => boolean } {
  const view = resolveViewElement(model.elements, rawView);
  if (view.viewType !== "floor_plan" && view.viewType !== "ceiling_plan") return { elements: [], shows: () => false };
  const shownAs = organizationDisplay(model, view);
  const outsideRange = planViewRangeExcludes(model, view);
  const others = listed?.others ?? otherLevelReach(model, view).map((x) => x.el);
  const reached = new Set(others.map((el) => el.id));
  const own = listed?.own ?? levelElements(model, view);
  return {
    elements: others.length > 0 ? [...own, ...others] : own,
    shows: (el) =>
      !leftOutOfDisciplineView(view, el) && elementLook(model, view, el).visible && (reached.has(el.id) || !outsideRange?.(el)) && shownAs(el).visible,
  };
}

/**
 * Framing and foundation members have no kind-row solid, but their class bodies state a real height. A view range
 * clips them by it, measured from their own level's floor: a brace filed under the foundation level but raised to the
 * roof is above a foundation plan's top, and a beam below its bottom is under it.
 */
const RANGE_CLIPPED_MEMBER_KINDS: ReadonlySet<string> = new Set(["beam", "column", "component"]);

/** The plan and its script report suppress the same member tags. Other tags retain their independent display. */
export function planTagDrawn(host: BimElement | undefined, hostsDrawn: ReadonlySet<string>): boolean {
  return !host || !RANGE_CLIPPED_MEMBER_KINDS.has(host.kind) || hostsDrawn.has(host.id);
}

/** Resolve phase, group, category and discipline tone once per plan traversal. */
export function planToneResolver(model: ModelState, view: ViewElement): (el: BimElement) => "ink" | "halftone" {
  const shownAs = organizationDisplay(model, view);
  return el => planElementTone(view, el, elementLook(model, view, el), shownAs(el).halftone);
}

function planElementTone(view: ViewElement, el: BimElement, look: ReturnType<typeof elementLook>, halftone: boolean): "ink" | "halftone" {
  return halftone ? "halftone" : lookTone(look, disciplineTone(view, el));
}

/** Lowest and highest point of an element with a body, mm; null for drafting-like kinds that always draw on their level. */
function elementHeightRange(model: ModelState, el: BimElement, floorMm: number): [number, number] | null {
  if (!kindHasBody(el.kind)) return null;
  const solid = elementSolid(model, el, floorMm);
  if (solid) {
    let lo = Infinity;
    let hi = -Infinity;
    const take = (z: number) => {
      if (z < lo) lo = z;
      if (z > hi) hi = z;
    };
    for (const piece of solid.pieces) for (const q of [...piece.r0, ...piece.r1]) take(q.z);
    if (solid.mesh) for (let i = 2; i < solid.mesh.positions.length; i += 3) take(solid.mesh.positions[i] ?? 0);
    if (Number.isFinite(lo)) return [lo, hi];
  }
  // A symbol-only part with no 3D solids still sits at its level elevation + offset, so plan view range clips it accurately.
  if (el.kind === "part" && el.planned === undefined) {
    const z = ownFloor(model, el, floorMm) + el.offsetMm;
    return [z, z];
  }
  return null;
}

/** Margin around the window for the quick reject, so ducts and labels straddling the crop edge still draw (and clip). */
const REJECT_MARGIN_MM = 10 * FT;

/** Cheap test before drawing: can any part of this element fall inside the window? */
function nearWindow(p: Painter, el: BimElement): boolean {
  const minX = p.min.x - REJECT_MARGIN_MM;
  const minY = p.min.y - REJECT_MARGIN_MM;
  const maxX = p.max.x + REJECT_MARGIN_MM;
  const maxY = p.max.y + REJECT_MARGIN_MM;
  if ("start" in el && "end" in el) {
    return !(Math.max(el.start.x, el.end.x) < minX || Math.min(el.start.x, el.end.x) > maxX || Math.max(el.start.y, el.end.y) < minY || Math.min(el.start.y, el.end.y) > maxY);
  }
  if ("position" in el) return el.position.x >= minX && el.position.x <= maxX && el.position.y >= minY && el.position.y <= maxY;
  if ("outline" in el) return el.outline.some((q) => q.x >= minX && q.x <= maxX && q.y >= minY && q.y <= maxY);
  return true;
}

// ── Display settings ─────────────────────────────────────────────────────────

/** What a view's display settings resolve to, with defaults applied. */
interface Display {
  readonly style: VisualStyle;
  readonly detail: DetailLevel;
  readonly cutPattern: CutPattern;
  /** Hidden edges of this category draw dashed (otherwise they are removed). */
  dashed(category: ViewCategory | null): boolean;
  /** The pen for a category (and, with an owner, that element's own category line), where cut or seen beyond. */
  pen(category: ViewCategory | null, kind: "cut" | "projection", fallback: Pen, owner?: string): Pen;
  /** The element look for an owner drawn as a solid of `category` (sections and 3D). */
  lookOf(owner: string, category: ViewCategory | null): CategoryLook;
  /** Remember an element drawn as a solid, so its own category overrides reach its pens. */
  note(el: BimElement): void;
}

function displayOf(model: ModelState, view: ViewElement): Display {
  const props = view.props ?? {};
  const all = props.showHiddenLines === true;
  const some = new Set<ViewCategory>(props.hiddenLineCategories ?? []);
  // Without per-category overrides, a solid's look is its drawing category's (the older fields), exactly as before.
  const overrides = hasCategoryOverrides(view);
  const owners = new Map<string, BimElement>();
  const lookOf = (owner: string, category: ViewCategory | null): CategoryLook => {
    const el = overrides ? owners.get(owner) : undefined;
    if (!el) return category === null ? DEFAULT_LOOK : categoryLook(view, category);
    const chain = elementCategoryChain(model.elements, el);
    return resolveChain(view, category === null || chain.includes(category) ? chain : [...chain, category]);
  };
  return {
    style: props.visualStyle ?? "hidden_line",
    detail: props.detailLevel ?? "medium",
    cutPattern: props.cutPattern ?? "cross",
    dashed: (c) => all || (c !== null && some.has(c)),
    pen: (c, kind, fallback, owner) => (owner !== undefined ? lookOf(owner, c) : c ? categoryLook(view, c) : DEFAULT_LOOK).lineWeights[kind] ?? fallback,
    lookOf,
    note: (el) => {
      if (overrides) owners.set(el.id, el);
    },
  };
}

/** Dash for hidden edges, paper mm. */
export const HIDDEN_DASH: readonly number[] = [1.5, 1];
const hidesEdges = (s: VisualStyle) => s !== "wireframe";
const drawsEdges = (s: VisualStyle) => s !== "shaded";
const fillsFaces = (s: VisualStyle) => s === "shaded" || s === "shaded_edges" || s === "realistic";

/** Surface grey per role in shaded styles, before lighting. */
const ROLE_GREY: Readonly<Record<SolidRole, number>> = { mep: 0.72, equipment: 0.62, architecture: 0.86 };

function shade(role: SolidRole, light: number): number {
  return Math.min(0.95, ROLE_GREY[role] * (0.82 + 0.18 * light));
}

/** Clip a polygon to the painter's window (Sutherland–Hodgman); empty when it falls outside. */
function clipPolyToWindow(poly: readonly Vec2[], min: Vec2, max: Vec2): Vec2[] {
  let out = [...poly];
  const edges: Array<[(q: Vec2) => number, number]> = [
    [(q) => q.x - min.x, 0],
    [(q) => max.x - q.x, 0],
    [(q) => q.y - min.y, 0],
    [(q) => max.y - q.y, 0],
  ];
  for (const [d] of edges) {
    if (out.length === 0) break;
    const next: Vec2[] = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i] as Vec2;
      const b = out[(i + 1) % out.length] as Vec2;
      const da = d(a);
      const db = d(b);
      if (da >= 0) next.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        next.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    out = next;
  }
  return out;
}

function clipFillToPainter(p: Painter, poly: readonly Vec2[]): Vec2[][] {
  const rectClipped = clipPolyToWindow(poly, p.min, p.max);
  if (rectClipped.length < 3) return [];
  if (!p.clipPieces) return [rectClipped];
  // Tiny sub-pixel overlap on internal partition diagonals only (0.04 paper mm) prevents anti-aliasing hairline seams while outer crop edges stay exact.
  return clipPolygonToPieces(rectClipped, p.clipPieces, 0.04 * p.scale);
}

function fillIn(p: Painter, poly: readonly Vec2[], grey: number, tone: Tone): void {
  for (const piece of clipFillToPainter(p, poly)) {
    p.fills.push({ kind: "fill", points: piece.map((q) => p.toPaper(q)), grey, ...(tone !== "ink" ? { tone } : {}) });
  }
}

/** The point of a solid nearest the viewer, as the projector's `near`; minus infinity for a solid with no points. */
function solidNearest(solid: ElementSolid, proj: Projector): number {
  let nearest = -Infinity;
  for (const piece of solid.pieces) {
    for (const q of piece.r0) nearest = Math.max(nearest, proj.project(q).near);
    for (const q of piece.r1) nearest = Math.max(nearest, proj.project(q).near);
  }
  const positions = solid.mesh?.positions;
  if (positions) for (let i = 0; i + 2 < positions.length; i += 3) nearest = Math.max(nearest, proj.project({ x: positions[i] ?? 0, y: positions[i + 1] ?? 0, z: positions[i + 2] ?? 0 }).near);
  return nearest;
}

/** Front faces filled farthest first, so nearer surfaces cover farther ones. */
function fillFaces(p: Painter, faces: readonly Face[], roleOf: (owner: string) => SolidRole, toneOf: (owner: string) => Tone): void {
  const sorted = [...faces].sort((a, b) => a.meanNear - b.meanNear);
  for (const f of sorted) fillIn(p, f.poly.map((q) => ({ x: q.u, y: q.v })), shade(roleOf(f.owner), f.light), toneOf(f.owner));
}

// ── Plans ────────────────────────────────────────────────────────────────────

/** One element's linework pen: (a, b, pen, dash). */
type PlanLine = (a: Vec2, b: Vec2, pen: Pen, dash?: number[]) => void;

/** A model element's linework, held until hidden lines are resolved. */
interface PendingLine {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly pen: Pen;
  readonly tone: Tone;
  readonly dash?: readonly number[];
  readonly owner: string;
  readonly category: ViewCategory | null;
  readonly runMeta?: RunLineMeta;
}


function circleAt(c: Vec2, r: number, line: (a: Vec2, b: Vec2, pen: Pen) => void, pen: Pen): void {
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const b = ((i + 1) / n) * Math.PI * 2;
    line({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }, { x: c.x + r * Math.cos(b), y: c.y + r * Math.sin(b) }, pen);
  }
}

/** A load point on a run element's open end: a small circle at the end and its designator beside it (the "nub"). */
function drawLoadPoints(model: ModelState, hostId: string, line: (a: Vec2, b: Vec2, pen: Pen) => void, text: (at: Vec2, text: string, size: number) => void, scaleMm: number): void {
  for (const lp of loadPointsOnHost(model.elements, hostId)) {
    const at = loadPointPosition(model.elements, lp);
    if (!at) continue;
    const c = { x: at.point.x, y: at.point.y };
    const r = 1.2 * scaleMm;
    circleAt(c, r, line, "medium");
    const name = lp.mark || lp.connectionType;
    if (name) {
      const d = Math.hypot(at.direction.x, at.direction.y) > 0.1 ? unit({ x: at.direction.x, y: at.direction.y }) : { x: 1, y: 0 };
      text(add(c, scale(d, r + (1 + 0.6 * name.length) * scaleMm)), name, 2);
    }
  }
}

function planGridHeads(
  model: ModelState,
  view: ViewElement,
  p: Painter,
  shownAs: (el: BimElement) => { readonly visible: boolean },
  candidates: readonly BimElement[],
): GridHeadLayout {
  // Where each grid bubble prints: straight, or jogged sideways when neighbours would overlap it.
  const gridHeadInputs: GridHeadInput[] = [];
  for (const el of candidates) {
    if (el.kind !== "grid" || !nearWindow(p, el) || !elementLook(model, view, el).visible || !shownAs(el).visible) continue;
    const geo = planGridBubbles(view, p, el);
    if (geo) gridHeadInputs.push({ id: el.id, label: el.label, geo });
  }
  return layoutGridHeads(gridHeadInputs, view.props?.gridHeads);
}

function seedPartLabelObstacles(
  model: ModelState,
  view: ViewElement,
  p: Painter,
  frame: ViewFrame,
  display: Display,
  shownAs: (el: BimElement) => { readonly visible: boolean },
  candidates: readonly BimElement[],
  takenPartBoxes: PartLabelIndex,
  symScale: number,
  onPart?: (el: PartInstance, look: CategoryLook) => void,
  gridHeads: GridHeadLayout = planGridHeads(model, view, p, shownAs, candidates),
): void {
  const wallPad = 0.6 * frame.scale;
  const partPad = 0.45 * frame.scale;
  const roomsVisible = categoryLook(view, "rooms").visible;
  const seededSpaces = new Set<string>();
  const ceilingLabels = generatedTagsShown(view);
  const viewTags = (documentIndex(model).itemsByOwner.get(view.id) ?? []).filter((i) => i.tag && !i.deleted && i.points[0]);
  const taggedHere = new Set(viewTags.map((i) => i.tag!.elementId));
  const seedSpace = (el: Extract<BimElement, { kind: "space" }>) => {
    seededSpaces.add(el.id);
    if (taggedHere.has(el.id) || leftOutOfDisciplineView(view, el) || hidden(model, view, el) || !shownAs(el).visible) return;
    const c = spaceLabelAnchorInView(model, view, el);
    if (!c || !inside(p, c)) return;
    // One box per printed line: the name and the number stack.
    for (const { text, at, sizeMm } of spaceLabelLines(model, el, c, frame.scale)) {
      const halfW = (paperTextWidth(text, sizeMm) / 2 + 0.5) * frame.scale;
      takenPartBoxes.add({ min: { x: at.x - halfW, y: at.y - 0.5 * frame.scale }, max: { x: at.x + halfW, y: at.y + (sizeMm + 0.5) * frame.scale }, words: true });
    }
  };
  for (const el of candidates) {
    if (!nearWindow(p, el) || leftOutOfDisciplineView(view, el)) continue;
    if (el.kind === "grid") {
      if (!elementLook(model, view, el).visible || !shownAs(el).visible) continue;
      const geo = planGridBubbles(view, p, el);
      if (!geo) continue;
      const r = geo.radius * frame.scale;
      const placed = geo.hasBubbleB ? (["a", "b"] as const) : (["a"] as const);
      for (const end of placed) {
        const bubble = gridHeads.heads.get(gridHeadKey(el.id, end))?.center ?? (end === "a" ? geo.bubbleA : geo.bubbleB);
        const c = paperToModel(frame, bubble);
        takenPartBoxes.add({ min: { x: c.x - r, y: c.y - r }, max: { x: c.x + r, y: c.y + r }, words: true });
      }
    } else if (el.kind === "wall") {
      const half = el.thickness / 2 + wallPad;
      takenPartBoxes.add({
        min: { x: Math.min(el.start.x, el.end.x) - half, y: Math.min(el.start.y, el.end.y) - half },
        max: { x: Math.max(el.start.x, el.end.x) + half, y: Math.max(el.start.y, el.end.y) + half },
      });
    } else if (el.kind === "part") {
      const look = elementLook(model, view, el);
      if (!look.visible || !shownAs(el).visible) continue;
      // For unmarked paper-only symbols (e.g. hundreds of small schematic devices), use a conservative paper-space bound to avoid a redundant full resolve pass; compute exact bounds for marked or model-sized parts.
      const t = model.elements[el.typeId];
      const sym = t?.kind === "part_type" ? t.definition.symbol : undefined;
      const displayMark = el.mark || (t?.kind === "part_type" ? (t.definition.typeMark ?? "") : "");
      const paperOnly = !displayMark && sym !== undefined && sym.length > 0 && sym.every((s) => s.units === "paper");
      if (paperOnly) {
        const r = 5.0 * symScale * frame.scale + partPad;
        takenPartBoxes.add({ min: { x: el.position.x - r, y: el.position.y - r }, max: { x: el.position.x + r, y: el.position.y + r } });
      } else {
        const b = partPlanOutline(model, el, { detail: look.detailLevel ?? display.detail, scale: frame.scale, symbolScale: symScale, planSymbol: look.planSymbol }).bounds;
        if (b) {
          takenPartBoxes.add({
            min: { x: b.min.x - partPad, y: b.min.y - partPad },
            max: { x: b.max.x + partPad, y: b.max.y + partPad },
          });
        }
      }
      onPart?.(el, look);
    } else if (el.kind === "room" && roomsVisible) {
      if (!shownAs(el).visible || el.outline.length < 3) continue;
      const rs = resolveTextStyle(model, "space_label");
      const raw = `${el.name} ${el.number}`;
      const label = rs ? (rs.uppercase ? raw.toUpperCase() : raw) : `${el.name.toUpperCase()} ${el.number}`;
      const sizeMm = rs?.textSizeMm ?? 2.5;
      const halfW = (label.length * sizeMm * 0.34 + 1.0) * frame.scale;
      const halfH = (sizeMm * 0.72 + 0.8) * frame.scale;
      const c = centroidOf(el.outline);
      takenPartBoxes.add({ min: { x: c.x - halfW, y: c.y - halfH }, max: { x: c.x + halfW, y: c.y + halfH }, words: true });
    } else if (el.kind === "space" && roomsVisible) {
      seedSpace(el);
    } else if (el.kind === "ceiling" && view.viewType === "ceiling_plan" && ceilingLabels && !taggedHere.has(el.id) && el.outline.length >= 3 && shownAs(el).visible) {
      // A reflected ceiling plan prints each ceiling's height at its middle, on the baseline, masked.
      const at = centroidOf(el.outline);
      if (!inside(p, at)) continue;
      const halfW = (paperTextWidth(ceilingPlanLabel(el, at, unitSystemOf(model)), 2.5) / 2 + 0.5) * frame.scale;
      takenPartBoxes.add({ min: { x: at.x - halfW, y: at.y - 0.5 * frame.scale }, max: { x: at.x + halfW, y: at.y + 3 * frame.scale }, words: true });
    }
  }
  // A space belongs to every level by its partition ("*"), so the level's elements leave it out: take the
  // level's own spaces from the space index, as the plan does when it prints their names and numbers.
  const level = roomsVisible && automaticSpaceLabelsShown(view) ? viewModelLevel(model, view.props?.level, view.props?.levelElevationMm) : null;
  if (level) for (const space of spacesOnLevel(model.elements, level.id)) if (!seededSpaces.has(space.id) && nearWindow(p, space)) seedSpace(space);
  // The view's placed tags print too: an automatic mark keeps off them as it keeps off another mark. A terminal
  // tagged by auto-tag keeps its tag while the in-line part up its run keeps its automatic mark.
  for (const item of viewTags) {
    const box = tagItemBox(model, view, item, p.toPaper);
    if (!box) continue;
    const corners = [box.min, { x: box.max.x, y: box.min.y }, box.max, { x: box.min.x, y: box.max.y }].map((q) => paperToModel(frame, q));
    const xs = corners.map((q) => q.x);
    const ys = corners.map((q) => q.y);
    takenPartBoxes.add({ min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) }, words: true });
  }
}

/**
 * Automatic plan labels follow the master Tags switches (Visibility / Graphics
 * `tags` and Drafting categories `drafting:tags`) plus their granular view
 * category (`run_labels`, `part_marks`, `space_labels`, `opening_tags`).
 * Placed explicit tags follow Drafting categories `drafting:tags` on their own.
 * Callouts are a separate drafting category.
 */
function generatedTagsShown(view: ViewElement): boolean {
  return categoryLook(view, "tags").visible && categoryLook(view, draftingCategoryId("tags")).visible;
}

function runLabelsShown(view: ViewElement): boolean {
  return generatedTagsShown(view) && categoryLook(view, "run_labels").visible;
}

function partMarksShown(view: ViewElement): boolean {
  return generatedTagsShown(view) && categoryLook(view, "part_marks").visible;
}

function spaceLabelsShown(view: ViewElement): boolean {
  return generatedTagsShown(view) && categoryLook(view, "space_labels").visible;
}

/** Whether a plan prints its rooms' and spaces' automatic name and number labels (Rooms shown, space labels and tags on). */
export function automaticSpaceLabelsShown(view: ViewElement): boolean {
  return categoryLook(view, "rooms").visible && spaceLabelsShown(view);
}

function runInsulationHidden(view: Pick<ViewElement, "props">): boolean {
  return insulationHiddenInView(view);
}

function explicitTagsHidden(view: ViewElement): boolean {
  return !categoryLook(view, "explicit_tags").visible;
}

/** Format an automatic run label with the model's default `TagStyle` for this run kind when one is configured. */
function autoRunLabel(model: ModelState, el: Extract<BimElement, { kind: "run_segment" }>): string | undefined {
  const styleId = defaultTagStyleFor(model, el);
  if (!styleId) return undefined;
  const spec = { elementId: el.id, template: el.domain === "pipe" ? ("pipe_size" as const) : ("auto" as const), styleId, leader: false };
  const cols = tagColumns(model, spec);
  const lines = cols ?? tagLines(model, spec);
  if (!lines || lines.length === 0) return undefined;
  const joined = lines.join(" ").trim();
  return joined || undefined;
}

/**
 * Draw calibrated, visible vector underlays (`drawing_underlay` with `vectors`)
 * matching `filter` into `p`, projected through `toView2d` (XY for plans,
 * section `(u, v)` for sections/elevations). O(1) no-op when the model has no
 * underlays.
 */
function drawVectorUnderlays(
  model: ModelState,
  p: Painter,
  mode: "background" | "foreground",
  matches: (u: Extract<BimElement, { kind: "drawing_underlay" }>) => boolean,
  toView2d: (pt: { readonly x: number; readonly y: number; readonly z: number }) => Vec2,
): void {
  const underlays = allUnderlays(model.elements);
  if (underlays.length === 0) return;
  for (const u of underlays) {
    if ((u.displayMode ?? "background") !== mode) continue;
    if (!matches(u)) continue;
    const geom = underlayWorldGeometry(model.elements, u);
    if (!geom) continue;
    const colorMode = u.colorMode ?? "halftone";
    const opacity = u.opacityPct ?? 50;
    const tone: Tone = colorMode === "monochrome" ? (opacity < 70 ? "halftone" : "ink") : colorMode === "preserve" ? (opacity < 55 ? "screened" : "ink") : opacity < 55 ? "screened" : "halftone";
    const preserveColor = colorMode === "preserve";
    for (const seg of geom.segments) {
      const a = toView2d(seg.a);
      const b = toView2d(seg.b);
      const clipped = clipSegment(a, b, p.min, p.max);
      if (!clipped) continue;
      const color = preserveColor && seg.color ? seg.color : undefined;
      if (p.clipPoly) {
        for (const piece of clipSegmentToPolygon(clipped[0], clipped[1], p.clipPoly)) {
          p.prims.push({
            kind: "line",
            a: p.toPaper(piece[0]),
            b: p.toPaper(piece[1]),
            pen: "thin",
            ...(tone !== "ink" ? { tone } : {}),
            ...(color ? { color } : {}),
          });
        }
      } else {
        p.prims.push({
          kind: "line",
          a: p.toPaper(clipped[0]),
          b: p.toPaper(clipped[1]),
          pen: "thin",
          ...(tone !== "ink" ? { tone } : {}),
          ...(color ? { color } : {}),
        });
      }
    }
    for (const t of geom.texts) {
      const at = toView2d(t.at);
      const paperSize = Math.max(1.2, Math.min(8, t.heightMm / p.scale));
      if (!inside(p, at)) continue;
      const color = preserveColor && t.color ? t.color : undefined;
      p.prims.push({
        kind: "text",
        at: p.toPaper(at),
        text: t.text,
        size: paperSize,
        anchor: "start",
        ...(tone !== "ink" ? { tone } : {}),
        ...(t.rotationDeg ? { rotate: -t.rotationDeg } : {}),
        ...(color ? { color } : {}),
      });
    }
  }
}

function drawPlan(
  model: ModelState,
  view: ViewElement,
  p: Painter,
  frame: ViewFrame,
  display: Display,
  shownParts: Map<string, PartInstance>,
  takenPartBoxes: PartLabelIndex,
  planJunctions?: Vec2[],
  assumeTagged?: ReadonlySet<string>,
): number {
  const ceiling = view.viewType === "ceiling_plan";
  const tagsShown = generatedTagsShown(view);
  const runsLabeled = runLabelsShown(view);
  const marksShown = partMarksShown(view);
  const spacesLabeled = spaceLabelsShown(view);
  const openingTagsShown = tagsShown && categoryLook(view, "opening_tags").visible;
  // An element tagged in this view shows its tag, not the plan's own size label as well.
  const taggedHere = new Set((documentIndex(model).itemsByOwner.get(view.id) ?? []).flatMap((i) => (i.tag && !i.deleted ? [i.tag.elementId] : [])));
  // Auto-tag asks how the plan prints once these carry tags: their own labels give way.
  if (assumeTagged) for (const id of assumeTagged) taggedHere.add(id);
  const pending: PendingLine[] = [];
  const pendingInline: { at: Vec2; text: string; size: number; tone: Tone; paperDeg: number; owner: string }[] = [];
  const inlineCodes = new PartLabelIndex(frame.scale);
  const placeRunLabels: ((codes: PartLabelIndex) => void)[] = [];
  const pendingRunLabels: { at: Vec2; text: string; size: number; anchor: "start" | "middle" | "end"; tone: Tone; style?: TextDrawStyle }[] = [];
  const bodies: BimElement[] = [];
  /** Where in `p.prims` the opening marks sit, so one under a run can move beside it. */
  const openingMarks: number[] = [];
  const floor = viewFloor(model, view);
  const shownAs = organizationDisplay(model, view);
  const outsideRange = planViewRangeExcludes(model, view);
  const resolvedLevel = viewModelLevel(model, view.props?.level);
  const planRange = planReachRange(model, view) ?? { lowMm: floor - 1, highMm: floor + 3500 };
  const matchesPlanUnderlay = (u: Extract<BimElement, { kind: "drawing_underlay" }>) =>
    !hidden(model, view, u) && underlayMatchesPlanView(model.elements, u, view, resolvedLevel?.id, floor, planRange.lowMm, planRange.highMm);
  const planPt = (pt: { readonly x: number; readonly y: number; readonly z: number }): Vec2 => ({ x: pt.x, y: pt.y });
  drawVectorUnderlays(model, p, "background", matchesPlanUnderlay, planPt);
  const drawPlanForegroundUnderlays = () => drawVectorUnderlays(model, p, "foreground", matchesPlanUnderlay, planPt);
  const graphicsCtx = graphicsForPlan(model, view, frame.scale, display.detail, resolvedLevel?.id);
  // Other levels' work in this plan's height range, with the floor each stands on (already tested against the range).
  const reached = new Map<string, number>();
  const others: BimElement[] = [];
  for (const x of otherLevelReach(model, view)) {
    reached.set(x.el.id, x.floorMm);
    others.push(x.el);
  }
  const own = levelElements(model, view);
  const cover = marksShown || automaticSpaceLabelsShown(view) ? labelCoverIn(model, view, { own, others }) : undefined;
  const coveringRuns = marksShown ? cover?.coveringRuns() : undefined;
  const roomNames = runLabelsShown(view) ? cover?.names() : undefined;
  const symScale = view.props?.symbolScale ?? 1;
  const deferredParts: { resolved?: ReturnType<typeof resolvePartPlan>; readonly el: PartInstance; readonly tone: Tone; readonly planSymbol: boolean | null; readonly detail: DetailLevel; readonly projectionPen: (pen: Pen) => Pen; readonly elementDash: readonly number[] | undefined }[] = [];
  const isBackgroundPart = (dp: (typeof deferredParts)[number], topZ: number | undefined, maxRunNear: number): boolean => {
    const { el } = dp;
    const wallHost = el.host?.kind === "wall_face" || el.host?.kind === "linked_wall_face";
    if (topZ !== undefined && Number.isFinite(maxRunNear)) {
      if (topZ >= maxRunNear - 1) return false;
      // A wall device's paper symbol is an annotation at the finish face.
      // Paint it above the run masks, even when its physical box is below
      // the run. Projected bodies still obey physical depth.
      if (wallHost) {
        dp.resolved = resolvePartPlan(model, el, dp.planSymbol, dp.detail, frame.scale, symScale);
        if (dp.resolved?.planDisplay === "symbol" && dp.resolved.symbols.some(s => s.units === "paper" || s.minPaperMm)) return false;
      }
      return true;
    }
    return !wallHost && (el.offsetMm ?? 0) < 2000 && (topZ === undefined || topZ < floor + 2200);
  };
  const drawPartList = (list: typeof deferredParts, occlude?: { readonly index: FaceIndex; readonly top: ReadonlyMap<string, number> }): number => {
    const startIdx = list.length > 0 ? p.prims.length : -1;
    const batchedClearances: BatchedClearanceZone[] = [];
    for (const dp of list) {
      const near = occlude ? occlude.top.get(dp.el.id) : undefined;
      const hasOcclude = occlude !== undefined && near !== undefined;
      let partLine: (a: Vec2, b: Vec2, pen: Pen, dash?: number[]) => void;
      let partCircle: (c: Vec2, r: number, pen: Pen) => void;
      if (hasOcclude) {
        const showHidden = display.dashed(elementViewCategory(model.elements, dp.el));
        const ignoreSelf = (f: Face) => f.owner === dp.el.id;
        partLine = (a, b, pen, dash) => {
          const split = splitHidden({ u: a.x, v: a.y, near }, { u: b.x, v: b.y, near }, occlude.index, () => near, ignoreSelf);
          for (const [q0, q1] of split.visible) lineIn(p, { x: q0.u, y: q0.v }, { x: q1.u, y: q1.v }, dp.projectionPen(pen), dp.tone, dash ?? dp.elementDash);
          if (showHidden) {
            for (const [q0, q1] of split.hidden) lineIn(p, { x: q0.u, y: q0.v }, { x: q1.u, y: q1.v }, "thin", dp.tone, HIDDEN_DASH);
          }
        };
        partCircle = (c, r, pen) => {
          const steps = 24;
          for (let i = 0; i < steps; i++) {
            const a0 = (i / steps) * Math.PI * 2;
            const a1 = ((i + 1) / steps) * Math.PI * 2;
            partLine({ x: c.x + r * Math.cos(a0), y: c.y + r * Math.sin(a0) }, { x: c.x + r * Math.cos(a1), y: c.y + r * Math.sin(a1) }, pen);
          }
        };
      } else {
        partLine = (a, b, pen, dash) => lineIn(p, a, b, dp.projectionPen(pen), dp.tone, dash ?? dp.elementDash);
        partCircle = (c, r, pen) => circleIn(p, c, r, dp.projectionPen(pen), dp.tone, dp.elementDash);
      }
      const partText = (at: Vec2, text: string, size: number, anchor?: "start" | "middle" | "end", style?: TextDrawStyle) =>
        textIn(p, at, text, size, anchor ?? "middle", dp.tone, style);
      const partType = model.elements[dp.el.typeId];
      const isRepetitiveDevice = partType?.kind === "part_type" && isRepetitiveDevicePartCategory(partType.definition.category);
      const showPartMark = marksShown && partAnchorVisible(p, dp.el.position) && !taggedHere.has(dp.el.id) && !(view.props?.hideDeviceMarks === true && isRepetitiveDevice);
      drawPartSymbol(
        model,
        dp.el,
        partLine,
        partText,
        dp.planSymbol,
        dp.detail,
        {
          scale: frame.scale,
          symbolScale: symScale,
          resolvedPlan: dp.resolved,
          showMark: showPartMark,
          markFits: (at, text, size, width) => textFits(p, at, text, size, "middle", width),
          fill: (pts, grey) => {
            for (const piece of clipFillToPainter(p, pts)) {
              p.prims.push({ kind: "fill", points: piece.map(p.toPaper), grey, ...(dp.tone !== "ink" ? { tone: dp.tone } : {}) });
            }
          },
          circle: partCircle,
          takenBoxes: takenPartBoxes,
          ...(coveringRuns ? { coveringRuns } : {}),
          skipClearances: true,
        },
      );
      const clearanceTone = dp.tone === "screened" ? "screened" : "halftone";
      const clearanceLine: BatchedClearanceZone["line"] = (a, b, pen, dash) => lineIn(p, a, b, pen, clearanceTone, dash);
      const showClearanceLabels = view.props?.showClearanceLabels !== false;
      const clearanceText: BatchedClearanceZone["text"] = showClearanceLabels
        ? (at, text, size, anchor, style) => textIn(p, at, text, size, anchor ?? "middle", clearanceTone, style)
        : () => {};
      for (const z of partClearances(model, dp.el)) {
        batchedClearances.push({ name: clearanceLabel(z), corners: z.corners, line: clearanceLine, text: clearanceText });
      }
    }
    if (batchedClearances.length > 0) drawPartClearancesBatch(batchedClearances, frame.scale, takenPartBoxes, coveringRuns);
    return startIdx;
  };
  const flushParts = (): number => drawPartList(deferredParts);
  // Filter to the view window first and bucket by architectural draw layer in O(N) without sorting off-screen elements:
  // 0: slabs & ceilings, 1: walls & columns (poché masks slab/ceiling centerlines), 2: openings, 3: everything else, 4: grids.
  const layerBuckets: [BimElement[], BimElement[], BimElement[], BimElement[], BimElement[]] = [[], [], [], [], []];
  const pushLayered = (list: readonly BimElement[]) => {
    for (const el of list) {
      if (!nearWindow(p, el)) continue;
      const k = el.kind;
      const bucket = k === "slab" || k === "ceiling" ? 0 : k === "wall" || k === "column" ? 1 : k === "opening" ? 2 : k === "grid" ? 4 : 3;
      layerBuckets[bucket].push(el);
    }
  };
  pushLayered(own);
  if (others.length > 0) pushLayered(others);
  const candidates =
    layerBuckets[0].length + layerBuckets[1].length + layerBuckets[2].length + layerBuckets[4].length === 0
      ? layerBuckets[3]
      : [...layerBuckets[0], ...layerBuckets[1], ...layerBuckets[2], ...layerBuckets[3], ...layerBuckets[4]];
  const gridHeads = planGridHeads(model, view, p, shownAs, candidates);
  // Only pre-seed the spatial collision index when at least one visible part will place an automatic mark or clearance label.
  const hasPartLabels = candidates.some((el) => {
    if (el.kind !== "part") return false;
    const t = model.elements[el.typeId];
    const displayMark = el.mark || (t?.kind === "part_type" ? (t.definition.typeMark ?? "") : "");
    if (marksShown && Boolean(displayMark) && !taggedHere.has(el.id)) return true;
    return t?.kind === "part_type" && (t.definition.clearances?.length ?? 0) > 0;
  });
  if (hasPartLabels) {
    seedPartLabelObstacles(model, view, p, frame, display, shownAs, candidates, takenPartBoxes, symScale, undefined, gridHeads);
  }
  // Pre-compute 2D plan-only visual offsets for vertically stacked single-line runs
  // (keeps 3D geometry strictly as-installed while keeping overlapping lines legible on plans;
  // crossing breaks are applied uniformly on paper-space single-line primitives in `drawViewBody`).
  const runLayout = computeViewRunLayout(model, view, frame, display, shownAs, candidates, ceiling, floor, reached);
  const runOffsets = runLayout.offsets;
  const stackedCalloutsOn = view.props?.stackedRunCallout === true && runsLabeled && runLayout.groups.length > 0;
  const fittingOffsetOf = (f: RunFitting): Vec2 | undefined => runLayout.fittingOffsets.get(f.id);
  const floorUnderlay = ceiling && view.props?.showFloorUnderlay === true;
  const rcpCutZ = floor + (view.props?.cutHeightMm ?? 2743.2);
  const rcpBottomZ =
    ceiling && view.props?.viewBottomMm !== undefined
      ? floor + view.props.viewBottomMm - (view.props.viewDepthMm ?? 0)
      : null;
  for (const el of candidates) {
    if (leftOutOfDisciplineView(view, el)) continue;
    const look = elementLook(model, view, el);
    if (!look.visible) continue;
    let excluded = !reached.has(el.id) && outsideRange?.(el) === true;
    let isUnderlayBelow = false;
    if (ceiling && !reached.has(el.id) && el.kind === "opening") {
      const sill = openingSillMm(el, model.elements);
      const topZ = ownFloor(model, el, floor) + sill + el.height;
      if (rcpBottomZ !== null && topZ < rcpBottomZ - 1) {
        excluded = true;
        if (floorUnderlay && topZ >= floor - 10) isUnderlayBelow = true;
      } else if (floorUnderlay && excluded && topZ <= rcpCutZ + 1 && topZ >= floor - 10) {
        isUnderlayBelow = true;
      }
    } else if (floorUnderlay && excluded && el.kind === "part") {
      const ownDiscipline = Boolean(view.props?.discipline && disciplineCovers(view.props.discipline, (el.partition ?? DEFAULT_PARTITION).discipline));
      if (!ownDiscipline) {
        const z = elementHeightRange(model, el, floor);
        if (z !== null && z[1] <= rcpCutZ + 1 && z[1] >= floor - 10) isUnderlayBelow = true;
      }
    }
    if (excluded && !isUnderlayBelow) continue;
    const shown = shownAs(el);
    if (!shown.visible) continue;
    const baseTone = planElementTone(view, el, look, shown.halftone);
    const tone: Tone = isUnderlayBelow ? "screened" : baseTone;
    p.dash = shown.dashed ? PHASE_DASH : patternDash(look);
    const category = elementViewCategory(model.elements, el);
    const projectionPen = (pen: Pen): Pen => look.lineWeights.projection ?? pen;
    const elementDash = p.dash;
    const body = kindHasBody(el.kind);
    const lineToned = (lineTone: Tone, runMeta?: RunLineMeta): PlanLine => {
      const direct = (a: Vec2, b: Vec2, pen: Pen, dash?: number[]) => lineIn(p, a, b, projectionPen(pen), lineTone, dash, runMeta);
      const held = (a: Vec2, b: Vec2, pen: Pen, dash?: number[]) => {
        const d = dash ?? elementDash;
        pending.push({ a, b, pen: projectionPen(pen), tone: lineTone, ...(d ? { dash: d } : {}), owner: el.id, category, ...(runMeta ? { runMeta } : {}) });
      };
      const drawn = body ? held : direct;
      return (a, b, pen, dash) => (dash !== INSULATION_DASH ? drawn(a, b, pen, dash) : runInsulationHidden(view) ? undefined : (body ? pending.push({ a, b, pen: display.pen("insulation", "projection", pen), tone: lineTone, dash, owner: el.id, category }) : lineIn(p, a, b, display.pen("insulation", "projection", pen), lineTone, dash)));
    };
    // Looking up, the runs below the ceiling print screened.
    const line = lineToned(ceiling && el.kind === "run_segment" ? "halftone" : tone);
    const elGraphicsCtx = look.detailLevel ? { ...graphicsCtx, detail: look.detailLevel } : graphicsCtx;
    const graphics = planGraphicsOf(el, elGraphicsCtx);
    if (graphics) {
      // If a pack-contributed kind explicitly returns no plan graphics for this view's discipline
      // (e.g. a site grading TIN on an MEP/arch plan), skip it completely so its 3D solid never
      // acts as an invisible hidden-line occluder erasing under-slab or underground runs!
      if (graphics.length === 0) continue;
      if (body) bodies.push(el);
      const isOpening = el.kind === "opening" || elementViewCategory(model.elements, el) === "doors_windows";
      const showLabel = (isOpening ? openingTagsShown : tagsShown) && !taggedHere.has(el.id) && !referenceMemberLabelHidden(model, view, el, look);
      drawPlanGraphics(p, el, graphics, { line, screened: lineToned("halftone") }, tone, showLabel, look.lineWeights.cut ?? (el.kind === "wall" ? "medium" : "heavy"));
      continue;
    }
    if (body) bodies.push(el);
    if (ownerNotLoaded(el)) {
      drawStoredOutline(el, lineToned("halftone"));
      continue;
    }
    switch (el.kind) {
      case "wall": {
        const n = perp(unit(sub(el.end, el.start)));
        const half = el.thickness / 2;
        const wallPen = look.lineWeights.cut ?? "heavy";
        lineIn(p, add(el.start, scale(n, half)), add(el.end, scale(n, half)), wallPen, tone);
        lineIn(p, add(el.start, scale(n, -half)), add(el.end, scale(n, -half)), wallPen, tone);
        lineIn(p, add(el.start, scale(n, half)), add(el.start, scale(n, -half)), wallPen, tone);
        lineIn(p, add(el.end, scale(n, half)), add(el.end, scale(n, -half)), wallPen, tone);
        break;
      }
      case "opening": {
        const half = el.width / 2;
        if (openingTagsShown && !taggedHere.has(el.id)) {
          const from = p.prims.length;
          textIn(p, el.position, el.mark, 2, "middle", tone);
          for (let i = from; i < p.prims.length; i++) openingMarks.push(i);
        }
        lineIn(p, add(el.position, { x: -half, y: 0 }), add(el.position, { x: half, y: 0 }), "thin", tone);
        break;
      }
      case "room": {
        if (spacesLabeled && !taggedHere.has(el.id)) {
          const rs = resolveTextStyle(model, "space_label");
          const sz = rs?.textSizeMm ?? 2.5;
          const styleObj = rs
            ? { bold: rs.bold, italic: rs.italic, fontFamily: rs.fontFamily, mask: rs.mask ?? true, color: rs.color }
            : { mask: true };
          const fmt = (s: string) => (rs ? (rs.uppercase ? s.toUpperCase() : s) : s.toUpperCase());
          const lines = [el.name.trim(), el.number.trim()].filter((s) => s !== "").map(fmt);
          const center = centroidOf(el.outline);
          const stepWorld = (sz + 1.2) * p.scale;
          lines.forEach((line, i) => {
            const dy = ((lines.length - 1) / 2 - i) * stepWorld;
            textIn(p, { x: center.x, y: center.y + dy }, line, sz, "middle", tone, styleObj);
          });
        }
        break;
      }
      case "slab": {
        if (el.outline.length >= 3) {
          polygonIn(p, el.outline, "thin", tone, p.dash);
          if (el.placement?.kind === "area" && el.placement.holes) {
            for (const hole of el.placement.holes) {
              if (hole.length >= 3) polygonIn(p, hole, "thin", tone, p.dash);
            }
          }
          // A slab whose top face is water (a pool, pond or fountain basin at its water line) draws the water symbol inside its outline.
          if (resolveElementFaceMaterials(model, el).top?.surfaceHatch === "water") {
            drawWaterSurfaceHatch(p, el.outline, el.placement?.kind === "area" ? el.placement.holes : undefined, tone);
          }
          const gradient = slabSlopeGradient(el);
          if (gradient) drawSlabSlopeArrow(p, el.outline, gradient, tone, el.placement?.kind === "area" ? el.placement.holes : undefined);
          // A turned-down or thickened edge is below the slab, so it draws hidden: its inner side and ends dashed (a taper's bottom too), the outer face being the slab's own edge.
          for (const r of readSlabEdgeThickenings(el).resolved) {
            const k = r.segments.length;
            const side = (pick: (s: (typeof r.segments)[number]) => readonly [Vec2, Vec2]) => r.segments.forEach((s) => lineIn(p, pick(s)[0], pick(s)[1], "thin", tone, HIDDEN_DASH));
            side((s) => [s.innerTopA, s.innerTopB]);
            if (r.thickening.profile === "tapered") side((s) => [s.innerBotA, s.innerBotB]);
            const first = r.segments[0]!;
            const last = r.segments[k - 1]!;
            lineIn(p, first.outerA, first.innerTopA, "thin", tone, HIDDEN_DASH);
            lineIn(p, last.outerB, last.innerTopB, "thin", tone, HIDDEN_DASH);
          }
        }
        break;
      }
      case "grid": {
        // Revit/AIA structural grid: chain-dash line extending past the crop box into the annotation margin with circular white-masked grid bubble.
        const geo = planGridBubbles(view, p, el);
        if (!geo) break;
        const pushGrid = (prim: Primitive) => {
          p.prims.push(prim);
          p.unclipped?.add(prim);
        };
        const gridTone = tone === "ink" ? "halftone" : tone;
        const headA = gridHeads.heads.get(gridHeadKey(el.id, "a"));
        const headB = gridHeads.heads.get(gridHeadKey(el.id, "b"));
        pushGrid({ kind: "line", a: headA?.shaft ?? geo.shaft.a, b: headB?.shaft ?? geo.shaft.b, pen: "thin", tone: gridTone, dash: [6, 1.5, 1, 1.5] });
        const drawBubble = (c: Vec2) => {
          const ring: Vec2[] = [];
          for (let i = 0; i < 24; i++) {
            const ang = (i / 24) * Math.PI * 2;
            ring.push({ x: c.x + geo.radius * Math.cos(ang), y: c.y + geo.radius * Math.sin(ang) });
          }
          pushGrid({ kind: "fill", points: ring, grey: 1 });
          pushGrid({ kind: "circle", at: c, r: geo.radius, pen: "thin", tone });
          pushGrid({ kind: "text", at: { x: c.x, y: c.y + 1.05 }, text: el.label, size: 2.8, anchor: "middle", bold: true, tone });
        };
        // A jogged head leaves the grid line with a slanted leader, then a short straight stub into the bubble.
        const jogLeader = (head: typeof headA) => {
          if (!head || head.lateral === 0) return;
          if (!head.elbow) {
            // Preserve a paired offset's single leader. Its end is masked by the ring.
            pushGrid({ kind: "line", a: head.shaft, b: head.center, pen: "thin", tone: gridTone });
            return;
          }
          const stubEnd = { x: head.elbow.x + head.out.x * GRID_HEAD_STUB_MM, y: head.elbow.y + head.out.y * GRID_HEAD_STUB_MM };
          const pen = { pen: "thin" as const, tone: tone === "ink" ? ("halftone" as const) : tone };
          pushGrid({ kind: "line", a: head.anchor, b: head.elbow, ...pen });
          pushGrid({ kind: "line", a: head.elbow, b: stubEnd, ...pen });
        };
        jogLeader(headA);
        jogLeader(headB);
        drawBubble(headA?.center ?? geo.bubbleA);
        if (geo.hasBubbleB) drawBubble(headB?.center ?? geo.bubbleB);
        break;
      }
      case "column": {
        const hx = el.size.x / 2;
        const hy = el.size.y / 2;
        const c = el.position;
        const rad = el.placement?.kind === "point" && el.placement.rotationDeg ? (el.placement.rotationDeg * Math.PI) / 180 : 0;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const corner = (dx: number, dy: number): Vec2 => ({ x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos });
        // A column with its own section (an imported I or H) is cut as that outline.
        polygonIn(p, columnSectionPlan(el) ?? [corner(-hx, -hy), corner(hx, -hy), corner(hx, hy), corner(-hx, hy)], look.lineWeights.cut ?? "heavy", tone);
        // A hollow column is cut with its void's outline too.
        const voidPlan = columnSectionHolePlan(el);
        if (voidPlan) polygonIn(p, voidPlan, look.lineWeights.cut ?? "heavy", tone);
        break;
      }
      case "beam": {
        lineIn(p, el.start, el.end, look.lineWeights.projection ?? "medium", tone, p.dash);
        break;
      }
      case "tag": {
        if (explicitTagsHidden(view)) break;
        if (view.props?.annotationCrop === false || inside(p, el.position)) {
          const startIdx = p.prims.length;
          p.tags.push({ elementId: el.targetId, ref: "insertion", text: el.text, at: p.toPaper(el.position) });
          textIn(p, el.position, el.text, 2.5, "start", tone);
          markAnnotationUnclipped(p, startIdx);
        }
        break;
      }
      case "dimension": {
        const a = model.elements[el.aId];
        const b = model.elements[el.bId];
        const pa = a ? anchorOf(a) : null;
        const pb = b ? anchorOf(b) : null;
        if (pa && pb) {
          const startIdx = p.prims.length;
          drawLinearDimension(p, pa, pb, el.offset, tone, unitSystemOf(model));
          if (view.props?.annotationCrop !== undefined) markAnnotationUnclipped(p, startIdx);
        }
        break;
      }
      case "run_segment": {
        const suppressIndividualLabel = stackedCalloutsOn && runLayout.groupedSegmentIds.has(el.id);
        const runLabelText = runsLabeled && !suppressIndividualLabel && !taggedHere.has(el.id) ? autoRunLabel(model, el) : undefined;
        const label = runsLabeled && !suppressIndividualLabel && !taggedHere.has(el.id)
          ? (at: Vec2, text: string, size: number, anchor?: "start" | "middle" | "end", style?: TextDrawStyle) => {
              if (!inside(p, at)) return;
              p.tags.push({ elementId: el.id, ref: "centerline_mid", text, at: p.toPaper(at) });
              pendingRunLabels.push({ at, text, size, anchor: anchor ?? "middle", tone, style: style ?? { mask: true } });
            }
          : null;
        const effectiveDetail = look.detailLevel ?? display.detail;
        const showCodes = view.props?.showLineCodes !== false;
        const sys = systemLine(model, el.systemId);
        const frameRot = frame.rotationDeg ?? 0;
        const inlineText = showCodes && sys.lineCode
          ? (at: Vec2, text: string, size: number, rotationDeg: number): boolean => {
              if (!reserveInlineCode(p, at, text, size, rotationDeg, inlineCodes)) return false;
              let paperDeg = rotationDeg + frameRot;
              while (paperDeg > 90) paperDeg -= 180;
              while (paperDeg <= -90) paperDeg += 180;
              if (body) {
                pendingInline.push({ at, text, size, tone, paperDeg, owner: el.id });
              } else {
                p.prims.push({ kind: "text", at: p.toPaper(at), text, size, anchor: "middle", vAlign: "middle", mask: true, ...(tone !== "ink" ? { tone } : {}), ...(paperDeg ? { rotate: -paperDeg } : {}) });
              }
              return true;
            }
          : undefined;
        const fittingIsSingleLine = (f: RunFitting): boolean => {
          const fLook = elementLook(model, view, f);
          const fDetail = fLook.detailLevel ?? display.detail;
          return isSingleLineRun(f.domain, f.ports[0]?.size ?? el.size, fDetail, fLook.singleLineBelowMm);
        };
        const displayOffset = runOffsets.get(el.id);
        const endOffs = runLayout.endpointOffsets.get(el.id);
        const isSingleHorizontal = !el.flex && Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) >= 0.01 && isSingleLineRun(el.domain, el.size, effectiveDetail, look.singleLineBelowMm);
        if (planJunctions && Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y) < 0.01) {
          planJunctions.push(p.toPaper(displayOffset ? add({ x: el.start.x, y: el.start.y }, displayOffset) : { x: el.start.x, y: el.start.y }));
        }
        const segLine = isSingleHorizontal
          ? lineToned(ceiling ? "halftone" : tone, { group: el.systemId, elevationMm: (reached.get(el.id) ?? floor) + (el.start.z + el.end.z) / 2 })
          : line;
        drawRunSegment(model, el, segLine, label, frame.scale, {
          detail: effectiveDetail,
          singleLineBelowMm: look.singleLineBelowMm,
          ...(showCodes && sys.lineCode ? { lineCode: sys.lineCode, inlineText } : {}),
          singleLinePen: el.domain === "duct" ? "wide" : "medium",
          clipBounds: { min: p.min, max: p.max },
          fittingIsSingleLine,
          circle: (c, r, pen) => circleIn(p, c, r, projectionPen(pen), tone),
          ...(displayOffset ? { displayOffset } : {}),
          ...(endOffs?.start ? { startDisplayOffset: endOffs.start } : {}),
          ...(endOffs?.end ? { endDisplayOffset: endOffs.end } : {}),
          ...(runLabelText ? { labelText: runLabelText } : {}),
          showInsulation: !runInsulationHidden(view),
          deferLabel: (place) => placeRunLabels.push(place),
          ...(roomNames ? { roomNames } : {}),
          takenBoxes: takenPartBoxes,
          symbolScale: symScale,
        });
        drawLoadPoints(model, el.id, line, (at, text, size) => textIn(p, at, text, size, "middle", tone), frame.scale);
        break;
      }
      case "run_fitting": {
        const effectiveDetail = look.detailLevel ?? display.detail;
        const displayOffset = fittingOffsetOf(el);
        if (planJunctions) {
          planJunctions.push(p.toPaper(displayOffset ? add(el.position, displayOffset) : el.position));
        }
        drawRunFitting(model, el, line, effectiveDetail === "fine", frame.scale, {
          detail: effectiveDetail,
          singleLineBelowMm: look.singleLineBelowMm,
          singleLinePen: el.domain === "duct" ? "wide" : "medium",
          circle: (c, r, pen) => circleIn(p, c, r, projectionPen(pen), tone),
          ...(displayOffset ? { displayOffset } : {}),
          showInsulation: !runInsulationHidden(view),
          symbolScale: symScale,
        });
        drawLoadPoints(model, el.id, line, (at, text, size) => textIn(p, at, text, size, "middle", tone), frame.scale);
        break;
      }
      case "part":
        if (el.planned !== undefined) break;
        deferredParts.push({ el, tone, planSymbol: look.planSymbol, detail: look.detailLevel ?? display.detail, projectionPen, elementDash });
        shownParts.set(el.id, el);
        break;
      case "ceiling":
        // Looking up: a ceiling draws in a ceiling plan only (a floor plan's cut is below it).
        if (ceiling) drawCeilingOnPlan(p, el, look.lineWeights.projection ?? "medium", tone, model, tagsShown && !taggedHere.has(el.id));
        else if (body && !fillsFaces(display.style)) bodies.pop();
        break;
      default:
        // Nothing draws for this kind (insulation between rafters), so in a line drawing it must not hide
        // what does: runs below it lost their outlines. A shaded plan still paints its faces.
        if (body && !fillsFaces(display.style)) bodies.pop();
        break;
    }
  }
  // Later segments can cross either candidate side of an earlier run.
  for (const place of placeRunLabels) place(inlineCodes);
  p.dash = undefined;
  drawSpaceLabels(model, view, p, shownAs, taggedHere);

  // Hidden lines: element bodies seen from above (below for a ceiling plan).
  const style = display.style;
  const emitInline = (t: { at: Vec2; text: string; size: number; tone: Tone; paperDeg: number }) => {
    p.prims.push({ kind: "text", at: p.toPaper(t.at), text: t.text, size: t.size, anchor: "middle", vAlign: "middle", mask: true, ...(t.tone !== "ink" ? { tone: t.tone } : {}), ...(t.paperDeg ? { rotate: -t.paperDeg } : {}) });
  };
  const emitRunLabels = () => {
    for (const rl of pendingRunLabels) textIn(p, rl.at, rl.text, rl.size, rl.anchor, rl.tone, rl.style);
    if (stackedCalloutsOn) {
      // Seed explicit placed tags and inline service codes into `takenPartBoxes` so stacked callout frames never collide with them.
      for (const item of documentIndex(model).itemsByOwner.get(view.id) ?? []) {
        if (!item.tag || item.deleted || !item.points[0]) continue;
        const pt = item.points[0];
        const hw = 7 * frame.scale;
        const hh = 2.6 * frame.scale;
        takenPartBoxes.add({ min: { x: pt.x - hw, y: pt.y - hh }, max: { x: pt.x + hw, y: pt.y + hh } });
      }
      for (const t of pendingInline) {
        const hw = (t.text.length * 0.4 * t.size + 1.2) * frame.scale;
        const hh = (t.size * 0.75 + 0.8) * frame.scale;
        takenPartBoxes.add({ min: { x: t.at.x - hw, y: t.at.y - hh }, max: { x: t.at.x + hw, y: t.at.y + hh } });
      }
      for (const rl of pendingRunLabels) {
        const hw = (rl.text.length * 0.36 * rl.size + 1.0) * frame.scale;
        const hh = (rl.size * 0.7 + 0.7) * frame.scale;
        takenPartBoxes.add({ min: { x: rl.at.x - hw, y: rl.at.y - hh }, max: { x: rl.at.x + hw, y: rl.at.y + hh } });
      }
      drawStackedRunCallouts(model, p, frame.scale, runLayout.groups, takenPartBoxes, ceiling ? "halftone" : "ink");
    }
  };
  if (!hidesEdges(style) && !fillsFaces(style)) {
    for (const l of pending) lineIn(p, l.a, l.b, l.pen, l.tone, l.dash, l.runMeta);
    for (const t of pendingInline) emitInline(t);
    const idx = flushParts();
    emitRunLabels();
    return idx;
  }
  // Check double-line overhead runs up front: when a hidden-line plan has no shaded fills,
  // no pending edges/inline labels to occlude, and no double-line runs to mask against,
  // projecting 3D occlusion faces for every body produces nothing and can be skipped cleanly.
  const maskedRunOwners = new Set<string>();
  if (hidesEdges(style) && !ceiling) {
    for (const el of bodies) {
      if (el.kind === "run_segment" || el.kind === "run_fitting") {
        const size = el.kind === "run_segment" ? el.size : el.ports[0]?.size;
        if (!size || (size.shape !== "rect" && size.shape !== "round" && size.shape !== "oval")) continue;
        const elLook = elementLook(model, view, el);
        const effDetail = elLook.detailLevel ?? display.detail;
        if (!isSingleLineRun(el.domain, size, effDetail, elLook.singleLineBelowMm)) {
          maskedRunOwners.add(el.id);
        }
      }
    }
  }
  if (!fillsFaces(style) && pending.length === 0 && pendingInline.length === 0 && maskedRunOwners.size === 0) {
    const idx = flushParts();
    emitRunLabels();
    drawPlanForegroundUnderlays();
    return idx;
  }
  // The view range's rule for what hides what. A plan cuts the building at its cut plane and looks one way
  // from it: down for a floor plan, up for a ceiling plan. A body of the building itself (a roof, a stair,
  // any kind whose solid has the building role) hides only with what it has on the seen side of that plane:
  // wholly beyond the cut it hides nothing, and cut by it, it hides with what is left and its section there.
  // Services and equipment are never cut by a plan: it shows them whole through its range, so they hide whole.
  const projector = planProjector(ceiling);
  const cutProjector = planProjector(ceiling, ceiling ? rcpCutZ : floor + (view.props?.cutHeightMm ?? DEFAULT_CUT_HEIGHT_MM));
  const index = new FaceIndex();
  const top = new Map<string, number>();
  const roles = new Map<string, SolidRole>();
  const tones = new Map<string, Tone>();
  const faces: Face[] = [];
  for (const el of bodies) {
    const solid = elementSolid(model, el, reached.get(el.id) ?? floor);
    if (!solid) continue;
    const cutAway = solid.role === BUILDING_ROLE;
    const projectedFaces = projectSolidFaces(solid, cutAway ? cutProjector : projector);
    if (projectedFaces.length === 0) {
      // Wholly beyond the cut: it hides nothing. Its own linework keeps its own height, so services above it still hide it.
      const own = cutAway ? solidNearest(solid, projector) : -Infinity;
      if (Number.isFinite(own)) top.set(el.id, own);
      continue;
    }
    let nearest = -Infinity;
    for (const f of projectedFaces) {
      index.add(f);
      faces.push(f);
      for (const q of f.poly) nearest = Math.max(nearest, q.near);
    }
    top.set(el.id, nearest);
    roles.set(el.id, solid.role);
    tones.set(el.id, shownAs(el).halftone ? "halftone" : toneFor(model, view, el));
  }
  if (fillsFaces(style)) fillFaces(p, faces, (o) => roles.get(o) ?? "mep", (o) => tones.get(o) ?? "ink");
  if (!drawsEdges(style)) {
    const idx = flushParts();
    emitRunLabels();
    drawPlanForegroundUnderlays();
    return idx;
  }
  // In hidden-line plan mode (not ceiling plans) with double-line overhead runs, draw lower floor-level parts first
  // (geometrically clipped against overhead runs via splitHidden) so background linework never bleeds through.
  // When there are no double-line overhead runs, keep the normal deferred-part draw order.
  let maxRunNear = -Infinity;
  for (const id of maskedRunOwners) {
    const rn = top.get(id);
    if (rn !== undefined && rn > maxRunNear) maxRunNear = rn;
  }
  const bgParts: typeof deferredParts = [];
  const fgParts = maskedRunOwners.size > 0 ? [] : deferredParts;
  if (maskedRunOwners.size > 0) {
    for (const dp of deferredParts) {
      (isBackgroundPart(dp, top.get(dp.el.id), maxRunNear) ? bgParts : fgParts).push(dp);
    }
  }
  const bgStart = bgParts.length > 0 ? drawPartList(bgParts, { index, top }) : -1;
  // In hidden-line floor plans, opaque white interior masks for double-line overhead runs & fittings
  // paint inline over walls, cut poché, room labels, grids, and lower furniture before the run's own ink outlines draw on top.
  if (hidesEdges(style) && !fillsFaces(style) && !ceiling && maskedRunOwners.size > 0) {
    const runFaces = faces.filter((f) => maskedRunOwners.has(f.owner)).sort((a, b) => a.meanNear - b.meanNear);
    const masks: ModelBox[] = [];
    for (const f of runFaces) {
      const poly = f.poly.map((q) => ({ x: q.u, y: q.v }));
      for (const piece of clipFillToPainter(p, poly)) {
        const points = piece.map((q) => p.toPaper(q));
        p.prims.push({ kind: "fill", points, grey: 1 });
        if (openingMarks.length > 0) masks.push(boundsOfPoints(points));
      }
    }
    for (const i of openingMarks) {
      const mark = p.prims[i];
      if (mark?.kind === "text") p.prims[i] = markBesideMasks(mark, masks);
    }
  }
  // Exact local 3D depth along curved/sloped flex runs so a drop collar below an overhead main never pokes above that main.
  const flexNearAt = (el: Extract<BimElement, { kind: "run_segment" }>, u: number, v: number): number => {
    const pts = flexPoints(el);
    const elFloor = reached.get(el.id) ?? floor;
    const r = (el.size.shape === "round" ? el.size.diameter : 200) / 2;
    let bestZ = el.end.z;
    let bestD2 = Infinity;
    for (let i = 0; i + 1 < pts.length; i++) {
      const p0 = pts[i]!;
      const p1 = pts[i + 1]!;
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((u - p0.x) * dx + (v - p0.y) * dy) / len2)) : 0;
      const qx = p0.x + dx * t;
      const qy = p0.y + dy * t;
      const d2 = (u - qx) * (u - qx) + (v - qy) * (v - qy);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestZ = p0.z + (p1.z - p0.z) * t;
      }
    }
    const worldZ = elFloor + bestZ + (ceiling ? -r : r);
    return ceiling ? -worldZ : worldZ;
  };
  const singleLineRunOwners = new Set<string>();
  for (const l of pending) {
    if (l.runMeta) singleLineRunOwners.add(l.owner);
  }
  for (const l of pending) {
    if (!hidesEdges(style)) {
      lineIn(p, l.a, l.b, l.pen, l.tone, l.dash, l.runMeta);
      continue;
    }
    const ownerEl = model.elements[l.owner];
    const fallbackNear = ownerEl?.kind === "opening" ? floor + ownerEl.height : Infinity;
    const near = top.get(l.owner) ?? fallbackNear;
    const isFlexRun = ownerEl?.kind === "run_segment" && Boolean(ownerEl.flex);
    const near0 = isFlexRun ? flexNearAt(ownerEl, l.a.x, l.a.y) : near;
    const near1 = isFlexRun ? flexNearAt(ownerEl, l.b.x, l.b.y) : near;
    const edgeNear = isFlexRun ? (t: number) => near0 + (near1 - near0) * t : () => near;
    // Single-line schematic runs cross each other via crisp 2.2 mm drafting breaks in `breakPlanLineCrossings`,
    // not sub-millimetre 3D pipe-OD micro-clips (which visually close up under stroke linecaps).
    const ignoreFace = l.runMeta
      ? (f: Face) => f.owner === l.owner || singleLineRunOwners.has(f.owner)
      : (f: Face) => f.owner === l.owner;
    const split = splitHidden({ u: l.a.x, v: l.a.y, near: near0 }, { u: l.b.x, v: l.b.y, near: near1 }, index, edgeNear, ignoreFace);
    for (const [a, b] of split.visible) lineIn(p, { x: a.u, y: a.v }, { x: b.u, y: b.v }, l.pen, l.tone, l.dash, l.runMeta);
    if (display.dashed(l.category)) for (const [a, b] of split.hidden) lineIn(p, { x: a.u, y: a.v }, { x: b.u, y: b.v }, "thin", l.tone, HIDDEN_DASH);
  }
  for (const t of pendingInline) {
    if (!hidesEdges(style)) {
      emitInline(t);
      continue;
    }
    const near = top.get(t.owner) ?? Infinity;
    const vis = splitHidden({ u: t.at.x - 0.5, v: t.at.y, near }, { u: t.at.x + 0.5, v: t.at.y, near }, index, () => near);
    if (vis.visible.length > 0) emitInline(t);
  }
  const fgStart = drawPartList(fgParts);
  emitRunLabels();
  drawPlanForegroundUnderlays();
  return bgStart >= 0 ? bgStart : fgStart;
}

/**
 * One record's plan graphics (its kind row's `planGraphics`): seen linework
 * through the element's own line (projection weight, hidden-line hold, phase
 * dash), cut linework at the view's cut weight, boxes, texts, and each
 * labelled tag place as a tag when the view shows the record's own label.
 */
function drawPlanGraphics(
  p: Painter,
  el: BimElement,
  graphics: readonly PlanGraphic[],
  lines: { readonly line: PlanLine; readonly screened: PlanLine },
  tone: Tone,
  showLabel: boolean,
  cutPen: Pen,
): void {
  for (const g of graphics) {
    switch (g.form) {
      case "line":
      case "polyline":
      case "arc":
      case "rect": {
        const dash = g.form === "rect" ? undefined : dashOf(g.dash);
        const screened = (g.form === "line" || g.form === "polyline") && g.tone === "halftone";
        const line = screened ? lines.screened : lines.line;
        if (g.form === "polyline" && g.closed && g.fill && g.points.length >= 3) {
          const grey = fillHexToGrey(g.fill);
          const pieces = clipFillToPainter(p, g.points);
          if (pieces.length > 0) {
            // Paint wall cut poché & white masks inline into `p.prims` so walls always mask underlying slab/ceiling centerlines cleanly.
            if (grey >= 0.995 || el.kind === "wall") {
              for (const piece of pieces) {
                p.prims.push({ kind: "fill", points: piece.map((q) => p.toPaper(q)), grey, ...(grey < 0.995 && (screened ? "halftone" : tone) !== "ink" ? { tone: screened ? "halftone" : tone } : {}) });
              }
            } else {
              fillIn(p, g.points, grey, screened ? "halftone" : tone);
            }
          }
        }
        for (const [a, b] of graphicSegments(g)) {
          if (g.pen === "cut") lineIn(p, a, b, cutPen, screened ? "halftone" : tone, dash);
          else line(a, b, penOf(g.pen), dash);
        }
        break;
      }
      case "text":
        placedTextIn(p, g.at, g.text, g.heightMm, g.anchor ?? "start", tone, g.bold === true, g.rotationDeg, g.paperOffsetMm);
        break;
      case "tag_place": {
        if (g.text === undefined || !showLabel || !inside(p, g.at)) break;
        p.tags.push({ elementId: el.id, ref: g.ref ?? "insertion", text: g.text, at: p.toPaper(g.at) });
        placedTextIn(p, g.at, g.text, g.heightMm ?? 2.5, g.anchor ?? "start", tone, g.bold === true, g.rotationDeg, undefined);
        break;
      }
    }
  }
}

/** `textIn`, turned by `rotationDeg` (counter-clockwise in the model) and nudged on paper by `paperOffset`. */
function placedTextIn(p: Painter, at: Vec2, text: string, size: number, anchor: "start" | "middle" | "end", tone: Tone, bold: boolean, rotationDeg: number, paperOffset: Vec2 | undefined): void {
  if (!rotationDeg && !paperOffset) {
    textIn(p, at, text, size, anchor, tone, bold);
    return;
  }
  if (!textFits(p, at, text, size, anchor)) return;
  const placed = p.toPaper(at);
  const paperAt = paperOffset ? { x: placed.x + paperOffset.x, y: placed.y + paperOffset.y } : placed;
  p.prims.push({ kind: "text", at: paperAt, text, size, anchor, ...(bold ? { bold } : {}), ...(tone !== "ink" ? { tone } : {}), ...(rotationDeg ? { rotate: -rotationDeg } : {}) });
}

/** A record of an add-on that isn't loaded here: its kind is no kernel kind and no row in force names it. */
function ownerNotLoaded(el: BimElement): boolean {
  return !isKernelElementKind(el.kind) && kindRowOf(el.kind) === undefined;
}

const isPoint = (v: unknown): v is Vec2 => typeof v === "object" && v !== null && typeof Reflect.get(v, "x") === "number" && typeof Reflect.get(v, "y") === "number";

const UNLOADED_MARK_HALF_MM = 150;

/**
 * What a plan keeps of a record whose add-on isn't loaded: its stored
 * outline, screened, from the fields every placed record keeps (a run's
 * `start` and `end`, a box's `position` and `size`, a point's `position`, an
 * `outline`). Nothing is read from the add-on's own values.
 */
function drawStoredOutline(el: BimElement, line: PlanLine): void {
  const start = storedField(el, "start");
  const end = storedField(el, "end");
  if (isPoint(start) && isPoint(end)) {
    line(start, end, "medium");
    return;
  }
  const outline = storedField(el, "outline");
  if (Array.isArray(outline) && outline.length >= 3 && outline.every(isPoint)) {
    for (const [a, b] of graphicSegments({ form: "polyline", points: outline, closed: true, pen: "thin" })) line(a, b, "thin");
    return;
  }
  const position = storedField(el, "position");
  if (!isPoint(position)) return;
  const size = storedField(el, "size");
  const box = isPoint(size) ? size : { x: 2 * UNLOADED_MARK_HALF_MM, y: 2 * UNLOADED_MARK_HALF_MM };
  for (const [a, b] of graphicSegments({ form: "rect", center: position, size: box, pen: "thin" })) line(a, b, "thin");
}

/** Typicals' copies (their parts, in place) and the plan's view graphics: under-parts runs behind parts, over-parts annotations above them. */
function drawPlanConnections(
  model: ModelState,
  view: ViewElement,
  p: Painter,
  display: Display,
  shownParts: Map<string, PartInstance>,
  takenPartBoxes: PartLabelIndex,
  firstPartIdx: number,
): void {
  const marksShown = partMarksShown(view);
  const symScale = view.props?.symbolScale ?? 1;
  for (const copy of typicalCopiesOf(model, shownParts.values())) {
    const look = elementLook(model, view, copy);
    const tone = lookTone(look, disciplineTone(view, copy));
    drawPartSymbol(model, copy, (a, b, pen) => lineIn(p, a, b, pen, tone), (at, text, size, anchor, style) => textIn(p, at, text, size, anchor ?? "middle", tone, style), look.planSymbol, display.detail, {
      scale: p.scale,
      symbolScale: symScale,
      showMark: marksShown,
      fill: (pts, grey) => {
        for (const piece of clipFillToPainter(p, pts)) {
          p.prims.push({ kind: "fill", points: piece.map(p.toPaper), grey, ...(tone !== "ink" ? { tone } : {}) });
        }
      },
      circle: (c, r, pen) => circleIn(p, c, r, pen, tone),
      takenBoxes: takenPartBoxes,
    });
  }
  const lo = p.toPaper({ x: p.min.x, y: p.max.y });
  const hi = p.toPaper({ x: p.max.x, y: p.min.y });
  const window = { min: { x: Math.min(lo.x, hi.x), y: Math.min(lo.y, hi.y) }, max: { x: Math.max(lo.x, hi.x), y: Math.max(lo.y, hi.y) } };
  const underPrims: Primitive[] = [];
  drawViewGraphics({ model, view, shown: shownParts, toPaper: p.toPaper, scale: p.scale, detail: display.detail, window, prims: underPrims }, "under_parts");
  if (underPrims.length > 0) {
    let insertAt = firstPartIdx >= 0 ? firstPartIdx : p.prims.length;
    // Colour goes under words: text a zone or run colour would paint over prints on top of it instead,
    // unless an opaque mask already hides that text.
    const covered = textUnderColour(p.prims, insertAt, underPrims);
    if (covered.size > 0) {
      const before = p.prims.slice(0, insertAt).filter((q) => !covered.has(q));
      const rest = p.prims.slice(insertAt).filter((q) => !covered.has(q));
      insertAt = before.length;
      p.prims.length = 0;
      for (const q of before) p.prims.push(q);
      for (const q of rest) p.prims.push(q);
      underPrims.push(...covered);
    }
    if (insertAt >= p.prims.length) {
      for (let i = 0; i < underPrims.length; i++) p.prims.push(underPrims[i]!);
    } else {
      const tail = p.prims.slice(insertAt);
      p.prims.length = insertAt;
      for (let i = 0; i < underPrims.length; i++) p.prims.push(underPrims[i]!);
      for (let i = 0; i < tail.length; i++) p.prims.push(tail[i]!);
    }
  }
  drawViewGraphics({ model, view, shown: shownParts, toPaper: p.toPaper, scale: p.scale, detail: display.detail, window, prims: p.prims }, "over_parts");
}

/**
 * A ceiling in a ceiling plan: its outline and openings, and its height at the
 * middle ("9'-0\"", a cloud or soffit by its role, "OPEN TO STRUCTURE"). A
 * sloped plane adds an arrow up its slope with the rise ("UP 3 IN 12"). A
 * cloud and exposed structure draw dashed: they are not a closed lid.
 */
function drawCeilingOnPlan(p: Painter, c: Ceiling, pen: Pen, tone: Tone, model?: ModelState, showLabel = true): void {
  if (c.outline.length < 3) return;
  const form = isOpenToStructure(c) ? "open_to_structure" : ceilingForm(c);
  const dash = form === "cloud" || form === "open_to_structure" ? [3, 1.5] : undefined;
  polygonIn(p, c.outline, pen, tone, dash ?? p.dash);
  for (const hole of c.holes ?? []) if (hole.length >= 3) polygonIn(p, hole, "thin", tone);
  // Real-scale ACT ceiling tile grid on flat or cloud ceilings (explicit `c.grid` with origin/rotation, else exact 2'×4' = 1219.2×609.6 mm or 2'×2' = 609.6×609.6 mm from material hatch).
  if (form === "flat" || (form === "cloud" && c.grid)) {
    const explicit = ceilingGrid(c);
    const mat = model ? resolveElementMaterial(model, c) : null;
    const hatch = mat?.surfaceHatch ?? "grid_600x1200";
    const resolved = explicit
      ?? (hatch === "grid_600"
        ? { spacingXMm: TILE_2FT_MM, spacingYMm: TILE_2FT_MM, origin: { x: 0, y: 0 }, rotationDeg: 0 }
        : hatch === "grid_600x1200"
          ? { spacingXMm: TILE_4FT_MM, spacingYMm: TILE_2FT_MM, origin: { x: 0, y: 0 }, rotationDeg: 0 }
          : null);
    if (resolved) {
      const { spacingXMm: stepX, spacingYMm: stepY, origin, rotationDeg } = resolved;
      const rad = (rotationDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const toLocal = (q: Vec2): Vec2 => {
        const dx = q.x - origin.x;
        const dy = q.y - origin.y;
        return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
      };
      const toWorld = (q: Vec2): Vec2 => ({
        x: origin.x + q.x * cos - q.y * sin,
        y: origin.y + q.x * sin + q.y * cos,
      });
      const localPoly = c.outline.map(toLocal);
      const localHoles = (c.holes ?? []).map((h) => h.map(toLocal));
      const xs = localPoly.map((q) => q.x);
      const ys = localPoly.map((q) => q.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const maxLines = 120;
      if ((maxX - minX) / stepX <= maxLines && (maxY - minY) / stepY <= maxLines) {
        const gridTone: Tone = tone === "ink" ? "halftone" : "screened";
        const drawClippedLocal = (a: Vec2, b: Vec2): void => {
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          if (!pointInPoly2D(mid, localPoly)) return;
          for (const h of localHoles) if (h.length >= 3 && pointInPoly2D(mid, h)) return;
          lineIn(p, toWorld(a), toWorld(b), "thin", gridTone);
        };
        for (let x = Math.ceil(minX / stepX) * stepX; x < maxX - 1e-3; x += stepX) {
          const ysHit = polyScanIntersections(localPoly, "x", x);
          for (let i = 0; i + 1 < ysHit.length; i += 2) drawClippedLocal({ x, y: ysHit[i]! }, { x, y: ysHit[i + 1]! });
        }
        for (let y = Math.ceil(minY / stepY) * stepY; y < maxY - 1e-3; y += stepY) {
          const xsHit = polyScanIntersections(localPoly, "y", y);
          for (let i = 0; i + 1 < xsHit.length; i += 2) drawClippedLocal({ x: xsHit[i]!, y }, { x: xsHit[i + 1]!, y });
        }
      }
    }
  }
  const mid = centroidOf(c.outline);
  if (showLabel) textIn(p, mid, ceilingPlanLabel(c, mid, model ? unitSystemOf(model) : "imperial"), 2.5, "middle", tone, { mask: true });
  const slope = ceilingSlope(c);
  if (!slope) return;
  const a = (slope.directionDeg * Math.PI) / 180;
  const dir = { x: Math.cos(a), y: Math.sin(a) };
  const len = 12 * p.scale;
  const from = add(mid, scale(dir, -len / 2 - 4 * p.scale));
  const to = add(from, scale(dir, len));
  lineIn(p, from, to, "thin", tone);
  const back = scale(dir, -1.5 * p.scale);
  const side = scale(perp(dir), 1 * p.scale);
  lineIn(p, to, add(add(to, back), side), "thin", tone);
  lineIn(p, to, sub(add(to, back), side), "thin", tone);
  const rise = Math.round(Math.abs(slope.pitch) * 12 * 10) / 10;
  textIn(p, add(to, scale(dir, 2 * p.scale)), `${slope.pitch > 0 ? "UP" : "DOWN"} ${rise} IN 12`, 2, "middle", tone);
}

/** Paper spacing of the water symbol: rows 3 mm apart, 3 mm dashes every 9 mm, alternate rows offset half a step. */
const WATER_HATCH_ROW_PAPER_MM = 3;
const WATER_HATCH_DASH_PAPER_MM = 3;
const WATER_HATCH_STEP_PAPER_MM = 9;
/** A water surface larger than this many dashes on paper draws none (a site plan at small scale reads its outline alone). */
const WATER_HATCH_MAX_DASHES = 1500;

/**
 * The drafting symbol for open water: staggered short horizontal dashes,
 * screened, inside an outline and outside its holes. Spaced on paper so it
 * reads the same at every scale.
 */
export function waterHatchSegments(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[] | undefined, modelMmPerPaperMm: number): Array<readonly [Vec2, Vec2]> {
  const out: Array<readonly [Vec2, Vec2]> = [];
  if (outline.length < 3 || !(modelMmPerPaperMm > 0)) return out;
  const row = WATER_HATCH_ROW_PAPER_MM * modelMmPerPaperMm;
  const dash = WATER_HATCH_DASH_PAPER_MM * modelMmPerPaperMm;
  const step = WATER_HATCH_STEP_PAPER_MM * modelMmPerPaperMm;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const q of outline) {
    if (q.x < minX) minX = q.x;
    if (q.x > maxX) maxX = q.x;
    if (q.y < minY) minY = q.y;
    if (q.y > maxY) maxY = q.y;
  }
  if (((maxY - minY) / row) * ((maxX - minX) / step) > WATER_HATCH_MAX_DASHES * 2) return out;
  // Bound scans as well as output, even for extremely narrow outlines.
  if ((maxY - minY) / row > WATER_HATCH_MAX_DASHES * 2) return out;
  for (let k = Math.ceil(minY / row); k * row < maxY - 1e-3; k++) {
    const y = k * row;
    const shift = (((k % 2) + 2) % 2) * (step / 2);
    // Clip the entire row before placing dashes. Even a hole narrower than a dash stays clear.
    for (const [start, end] of segmentSpansInOutline(outline, { x: minX, y }, { x: maxX, y }, holes)) {
      const lo = minX + start;
      const hi = minX + end;
      for (let x = Math.floor((lo - shift) / step) * step + shift; x < hi; x += step) {
        const a = Math.max(x, lo);
        const b = Math.min(x + dash, hi);
        if (b - a < dash * 0.25) continue;
        if (out.length >= WATER_HATCH_MAX_DASHES) return [];
        out.push([{ x: a, y }, { x: b, y }]);
      }
    }
  }
  return out;
}

function drawWaterSurfaceHatch(p: Painter, outline: readonly Vec2[], holes: readonly (readonly Vec2[])[] | undefined, tone: Tone): void {
  const hatchTone: Tone = tone === "ink" ? "halftone" : "screened";
  for (const [a, b] of waterHatchSegments(outline, holes, p.scale)) lineIn(p, a, b, "thin", hatchTone);
}

/**
 * A body of water cut in section: its outline thin, its top (the water line)
 * a medium line, and the water-level symbol on it: an open triangle pointing
 * down to the line, with two short lines under it.
 */
function drawWaterSectionCut(p: Painter, poly: readonly Vec2[], tone: Tone): void {
  if (poly.length < 4) return;
  polygonIn(p, poly, "thin", tone === "ink" ? "halftone" : tone);
  // segmentSpans cuts are [bottom-left, bottom-right, top-right, top-left].
  const right = poly[2]!;
  const left = poly[3]!;
  lineIn(p, left, right, "medium", tone);
  const width = Math.abs(right.x - left.x);
  const k = p.scale;
  if (width < 8 * k) return;
  const at = { x: left.x + Math.min(width / 4, 20 * k), y: left.y + ((right.y - left.y) * Math.min(width / 4, 20 * k)) / width };
  const h = 1.6 * k;
  lineIn(p, { x: at.x - h * 0.7, y: at.y + h }, { x: at.x + h * 0.7, y: at.y + h }, "thin", tone);
  lineIn(p, { x: at.x - h * 0.7, y: at.y + h }, at, "thin", tone);
  lineIn(p, { x: at.x + h * 0.7, y: at.y + h }, at, "thin", tone);
  lineIn(p, { x: at.x - 1.2 * k, y: at.y - 0.6 * k }, { x: at.x + 1.2 * k, y: at.y - 0.6 * k }, "thin", tone);
  lineIn(p, { x: at.x - 0.6 * k, y: at.y - 1.2 * k }, { x: at.x + 0.6 * k, y: at.y - 1.2 * k }, "thin", tone);
}

function pointInPoly2D(pt: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function polyScanIntersections(poly: readonly Vec2[], axis: "x" | "y", coord: number): number[] {
  const hits: number[] = [];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const c0 = axis === "x" ? a.x : a.y;
    const c1 = axis === "x" ? b.x : b.y;
    if ((c0 <= coord && c1 > coord) || (c1 <= coord && c0 > coord)) {
      const t = (coord - c0) / (c1 - c0);
      const v0 = axis === "x" ? a.y : a.x;
      const v1 = axis === "x" ? b.y : b.x;
      hits.push(v0 + t * (v1 - v0));
    }
  }
  hits.sort((a, b) => a - b);
  return hits;
}

/** A ceiling's words on a ceiling plan, its height in the model's units. The drawing and its pick target must agree. */
function ceilingPlanLabel(c: Ceiling, at: Vec2, units: UnitSystem): string {
  if (isOpenToStructure(c)) return "OPEN TO STRUCTURE";
  const role = ceilingRole(c);
  const height = ceilingHeightAtPoint(c, at);
  return `${role.id === "ceiling" ? "" : `${role.label.toUpperCase()} `}${units === "metric" ? lengthText(height, units) : ftInPlan(height)}`;
}

function ftInPlan(mm: number): string {
  const totalIn = Math.round(Math.abs(mm) / 25.4);
  return `${mm < 0 ? "-" : ""}${Math.floor(totalIn / 12)}'-${totalIn % 12}"`;
}

/** Drawing, label obstacles, picking and Print Proof must agree on the same
 * component of a multi-room space and the same point inside that component. */
export function spaceLabelAnchor(model: ModelState, space: Space): Vec2 | null {
  let outline: readonly Vec2[] = [];
  let largest = 0;
  for (const ring of spaceOutlines(model.elements, space)) {
    const area = outlineAreaMm2(ring);
    if (area > largest) {
      largest = area;
      outline = ring;
    }
  }
  if (outline.length < 3) return null;
  const center = centroidOf(outline);
  if (pointInPoly2D(center, outline) && distanceToOutline(center, outline) > 1e-6) return center;

  // A concave outline can put the vertex average outside or on an edge.
  // Cut halfway across the tallest gap between vertex heights, avoiding
  // vertices and horizontal edges. Each crossing pair encloses an interior
  // span. Pick the widest one, breaking ties from left to right.
  const heights = outline.map(({ y }) => y).sort((a, b) => a - b);
  let gap = 0;
  let scanY = 0;
  for (let i = 1; i < heights.length; i++) {
    const delta = heights[i]! - heights[i - 1]!;
    if (delta <= gap) continue;
    gap = delta;
    scanY = heights[i]! - delta / 2;
  }
  const crossings = polyScanIntersections(outline, "y", scanY);
  let widest = 0;
  let result: Vec2 | null = null;
  for (let i = 1; i < crossings.length; i += 2) {
    const width = crossings[i]! - crossings[i - 1]!;
    if (width <= widest) continue;
    widest = width;
    result = { x: crossings[i]! - width / 2, y: scanY };
  }
  return result;
}

type ModelBox = { readonly min: Vec2; readonly max: Vec2 };

function boundsOfPoints(points: readonly Vec2[]): ModelBox {
  const min = { x: Infinity, y: Infinity };
  const max = { x: -Infinity, y: -Infinity };
  for (const q of points) {
    min.x = Math.min(min.x, q.x);
    min.y = Math.min(min.y, q.y);
    max.x = Math.max(max.x, q.x);
    max.y = Math.max(max.y, q.y);
  }
  return { min, max };
}

const grown = (b: ModelBox, x: number, y: number): ModelBox => ({ min: { x: b.min.x - x, y: b.min.y - y }, max: { x: b.max.x + x, y: b.max.y + y } });

const boxesMeet = (a: ModelBox, b: ModelBox) => a.min.x < b.max.x && a.max.x > b.min.x && a.min.y < b.max.y && a.max.y > b.min.y;

/** An opening's mark, moved just past a run that runs through the opening and would print over it. Paper mm. */
function markBesideMasks(mark: Extract<Primitive, { kind: "text" }>, masks: readonly ModelBox[]): Primitive {
  const halfW = paperTextWidth(mark.text, mark.size) / 2 + 0.5;
  const boxAt = (x: number): ModelBox => ({ min: { x: x - halfW, y: mark.at.y - mark.size }, max: { x: x + halfW, y: mark.at.y + 0.3 } });
  const over = masks.filter((b) => boxesMeet(boxAt(mark.at.x), b));
  if (over.length === 0) return mark;
  const right = Math.max(...over.map((b) => b.max.x)) + halfW + 0.5;
  const left = Math.min(...over.map((b) => b.min.x)) - halfW - 0.5;
  const x = [right, left].find((at) => !masks.some((b) => boxesMeet(boxAt(at), b)));
  return x === undefined ? mark : { ...mark, at: { x, y: mark.at.y } };
}

type LabelRun = Extract<BimElement, { kind: "run_segment" }>;

/** What can print over a space label in one view. Each element is looked at only once a label is near it. */
interface LabelCover {
  readonly anchors: Map<string, Vec2 | null>;
  /** What hides a label inside `area`: filled symbols of the parts in `room`, and double-line runs, which mask what is under them. */
  filled(room: ModelBox, area: ModelBox): ModelBox[];
  /** Where else not to print in `room`: open outlines, with space for each part's own mark, clearance labels, and the names of drawn rooms. */
  taken(room: ModelBox): ModelBox[];
  /** Where the plan prints its spaces' names and numbers, or undefined when it prints none. */
  names(): PartLabelIndex | undefined;
  /** Every double-line run that masks what is under it, or undefined when the plan has none. */
  coveringRuns(): PartLabelIndex | undefined;
}

const labelCovers = new WeakMap<ModelState["elements"], WeakMap<ViewElement, LabelCover>>();

function labelCoverIn(model: ModelState, view: ViewElement, listed?: PlanLists): LabelCover {
  let byView = labelCovers.get(model.elements);
  if (!byView) labelCovers.set(model.elements, (byView = new WeakMap()));
  const cached = byView.get(view);
  if (cached) return cached;

  const paperScale = viewScale(view);
  const symbolScale = view.props?.symbolScale ?? 1;
  const display = displayOf(model, view);
  // Runs cover what is under them only where the plan masks them (hidden-line floor plans).
  const runsMask = hidesEdges(display.style) && !fillsFaces(display.style) && view.viewType !== "ceiling_plan";
  const marks = partMarksShown(view);
  const visibility = planVisibility(model, view, listed);
  const parts: PartInstance[] = [];
  const runs: Array<{ el: LabelRun; path: readonly Vec2[]; width: number; bounds: ModelBox }> = [];
  const rooms: Array<Extract<BimElement, { kind: "room" }>> = [];
  for (const el of visibility.elements) {
    if (el.kind === "part") {
      if (el.planned === undefined) parts.push(el);
    } else if (el.kind === "room") {
      if (el.outline.length >= 3) rooms.push(el);
    } else if (runsMask && el.kind === "run_segment" && (el.size.shape === "rect" || el.size.shape === "round" || el.size.shape === "oval")) {
      const width = el.size.shape === "round" ? el.size.diameter : el.size.width;
      const path = el.flex ? flexPlanPoints(el) : [el.start, el.end];
      runs.push({ el, path, width, bounds: grown(boundsOfPoints(path), width / 2, width / 2) });
    }
  }

  const shown = new Map<string, boolean>();
  const shows = (el: BimElement): boolean => {
    let is = shown.get(el.id);
    if (is === undefined) shown.set(el.id, (is = visibility.shows(el)));
    return is;
  };
  const partsIn = (room: ModelBox) =>
    parts.filter((el) => el.position.x >= room.min.x && el.position.x <= room.max.x && el.position.y >= room.min.y && el.position.y <= room.max.y && shows(el));
  const noop = () => {};
  const fills = new Map<string, ModelBox[]>();
  const fillsOf = (part: PartInstance): ModelBox[] => {
    const known = fills.get(part.id);
    if (known) return known;
    const boxes: ModelBox[] = [];
    const look = elementLook(model, view, part);
    drawPartSymbol(model, part, noop, noop, look.planSymbol, look.detailLevel ?? display.detail, {
      scale: paperScale,
      symbolScale,
      showMark: false,
      fill: (points) => void boxes.push(boundsOfPoints(points)),
      circle: noop,
      skipClearances: true,
    });
    fills.set(part.id, boxes);
    return boxes;
  };

  const boxesOf = ({ el, path, width }: (typeof runs)[number]): ModelBox[] => {
    if (!shows(el)) return [];
    const look = elementLook(model, view, el);
    if (isSingleLineRun(el.domain, el.size, look.detailLevel ?? display.detail, look.singleLineBelowMm)) return [];
    // Boxes along the run, so a diagonal one does not block its whole bounding box.
    const boxes: ModelBox[] = [];
    for (let k = 1; k < path.length; k++) {
      const from = path[k - 1]!;
      const along = sub(path[k]!, from);
      const pieces = Math.max(1, Math.min(200, Math.ceil(length(along) / width)));
      for (let i = 0; i <= pieces; i++) boxes.push(grown(boundsOfPoints([add(from, scale(along, i / pieces))]), width / 2, width / 2));
    }
    return boxes;
  };
  let covering: PartLabelIndex | null | undefined;
  let names: PartLabelIndex | null | undefined;

  const cover: LabelCover = {
    anchors: new Map(),
    names: () => {
      if (names === undefined) {
        names = null;
        const level = viewModelLevel(model, view.props?.level, view.props?.levelElevationMm);
        for (const space of level && automaticSpaceLabelsShown(view) ? spacesOnLevel(model.elements, level.id) : []) {
          if (leftOutOfDisciplineView(view, space) || !shows(space)) continue;
          const anchor = spaceLabelAnchorInView(model, view, space);
          if (!anchor) continue;
          names ??= new PartLabelIndex(paperScale);
          for (const { text, at, sizeMm } of spaceLabelLines(model, space, anchor, paperScale)) {
            const halfW = (paperTextWidth(text, sizeMm) / 2) * paperScale;
            names.add({ min: { x: at.x - halfW, y: at.y }, max: { x: at.x + halfW, y: at.y + sizeMm * paperScale } });
          }
        }
      }
      return names ?? undefined;
    },
    coveringRuns: () => {
      if (covering === undefined) {
        const boxes = runs.flatMap(boxesOf);
        covering = boxes.length > 0 ? new PartLabelIndex(paperScale) : null;
        for (const b of boxes) covering?.add(b);
      }
      return covering ?? undefined;
    },
    filled: (room, area) => {
      const boxes = partsIn(room).flatMap(fillsOf);
      for (const run of runs) if (boxesMeet(run.bounds, area)) boxes.push(...boxesOf(run));
      return boxes.filter((b) => boxesMeet(b, area));
    },
    taken: (room) => {
      const boxes: ModelBox[] = [];
      // A mark prints beside its part: leave one line of text around it.
      const line = marks ? 4.5 * paperScale : 0;
      for (const part of partsIn(room)) {
        const look = elementLook(model, view, part);
        const outline = partPlanOutline(model, part, { detail: look.detailLevel ?? display.detail, scale: paperScale, symbolScale, planSymbol: look.planSymbol }).bounds;
        for (const b of outline ? [outline] : fillsOf(part)) boxes.push(grown(b, line * 0.25, line));
        if (view.props?.showClearanceLabels === false) continue;
        for (const z of partClearances(model, part)) boxes.push(grown(boundsOfPoints([centroidOf(z.corners)]), clearanceLabel(z).length * 0.45 * paperScale, 1.5 * paperScale));
      }
      const size = resolveTextStyle(model, "space_label")?.textSizeMm ?? 2.5;
      for (const el of rooms) {
        const box = grown(boundsOfPoints([centroidOf(el.outline)]), (paperTextWidth(el.name.toUpperCase(), size) / 2 + 0.5) * paperScale, (size + 1.2) * paperScale);
        if (boxesMeet(box, room) && shows(el)) boxes.push(box);
      }
      return boxes;
    },
  };
  byView.set(view, cover);
  return cover;
}

/** Steps out from a label's middle, nearest first. Past 40 the name would no longer read as the middle of the room. */
const LABEL_STEPS: ReadonlyArray<Vec2> = (() => {
  const steps: Vec2[] = [];
  for (let x = -40; x <= 40; x++) for (let y = -40; y <= 40; y++) steps.push({ x, y });
  return steps.sort((a, b) => a.x * a.x + a.y * a.y - b.x * b.x - b.y * b.y || b.y - a.y || a.x - b.x);
})();

/**
 * Where a plan view prints a space's label: the middle of the space, or the
 * nearest clear spot in it when a filled symbol or a double-line run
 * would cover the words. Those draw after labels, so a light at the middle of a
 * room hid its name. With no clear spot, the one covered least.
 */
export function spaceLabelAnchorInView(model: ModelState, view: ViewElement, space: Space): Vec2 | null {
  const cover = labelCoverIn(model, view);
  const known = cover.anchors.get(space.id);
  if (known !== undefined) return known;
  const anchor = clearSpaceLabelAnchor(model, view, space, cover);
  cover.anchors.set(space.id, anchor);
  return anchor;
}

function clearSpaceLabelAnchor(model: ModelState, view: ViewElement, space: Space, cover: LabelCover): Vec2 | null {
  const center = spaceLabelAnchor(model, space);
  if (!center) return null;
  const paperScale = viewScale(view);
  const lines = spaceLabelLines(model, space, center, paperScale);
  if (lines.length === 0) return center;
  const size = lines[0]!.sizeMm;
  const bold = resolveTextStyle(model, "space_label")?.bold === true;
  let halfW = (Math.max(...lines.map((l) => paperTextWidth(l.text, size, bold))) / 2 + 0.8) * paperScale;
  let halfH = ((lines.length * (size + 1.2)) / 2 + 0.4) * paperScale;
  // Words stay level on paper, so in a turned view allow for them at any angle.
  if (viewRotationDeg(siteOf(model), view) % 180 !== 0) halfW = halfH = Math.hypot(halfW, halfH);
  // Text sits on its baseline, which puts its middle above the anchor.
  const up = (size / 2) * paperScale;
  const boxAt = (c: Vec2): ModelBox => ({ min: { x: c.x - halfW, y: c.y + up - halfH }, max: { x: c.x + halfW, y: c.y + up + halfH } });

  const ring = spaceOutlines(model.elements, space).find((r) => pointInPoly2D(center, r));
  if (!ring) return center;
  const room = boundsOfPoints(ring);
  const home = boxAt(center);
  if (cover.filled(room, home).length === 0) return center;

  const filled = cover.filled(room, room);
  const avoid = [...filled, ...cover.taken(room)];
  const step = size * paperScale;
  // Four inside corners can still straddle a narrow notch. Check that no
  // outline segment enters the label box, starting from an interior anchor.
  const edges = ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    return { a, b, bounds: boundsOfPoints([a, b]) };
  });
  const within = (q: Vec2) => q.x >= room.min.x && q.x <= room.max.x && q.y >= room.min.y && q.y <= room.max.y;
  const coveredArea = (box: ModelBox) => {
    let area = 0;
    for (const b of filled)
      if (boxesMeet(box, b)) area += (Math.min(box.max.x, b.max.x) - Math.max(box.min.x, b.min.x)) * (Math.min(box.max.y, b.max.y) - Math.max(box.min.y, b.min.y));
    return area;
  };
  // Best first: clear of every symbol and its labels; clear of what would hide the name; covered least.
  let visible: Vec2 | undefined;
  let least: { at: Vec2; area: number } | undefined;
  // For a room too small for its name at this scale: anywhere inside it.
  let squeezed = { at: center, area: coveredArea(home) };
  for (const s of LABEL_STEPS) {
    const at = { x: center.x + s.x * step, y: center.y + s.y * step };
    if (!within(at)) continue;
    const box = boxAt(at);
    if (!pointInPoly2D(at, ring)) continue;
    if (!within(box.min) || !within(box.max) || edges.some(({ a, b, bounds }) => boxesMeet(box, bounds) && clipSegment(a, b, box.min, box.max))) {
      if (least || visible) continue;
      const area = coveredArea(box);
      if (area < squeezed.area * 0.999 && distanceToOutline(at, ring) > 1e-6) squeezed = { at, area };
      continue;
    }
    if (!avoid.some((b) => boxesMeet(box, b))) return at;
    if (visible) continue;
    const area = coveredArea(box);
    if (area === 0) visible = at;
    else if (!least || area < least.area * 0.999) least = { at, area };
  }
  return visible ?? least?.at ?? squeezed.at;
}

/** Printed lines and model-space anchor points for a space's default label; shared by drawing and Print Proof. */
export function spaceLabelLines(
  model: ModelState,
  space: { readonly name: string; readonly number: string },
  center: Vec2,
  scale: number,
): ReadonlyArray<{ readonly text: string; readonly at: Vec2; readonly sizeMm: number }> {
  const rs = resolveTextStyle(model, "space_label");
  const sz = rs?.textSizeMm ?? 2.5;
  const fmt = (s: string) => (rs ? (rs.uppercase ? s.toUpperCase() : s) : s.toUpperCase());
  const lines = [space.name.trim(), space.number.trim()].filter((x) => x !== "").map(fmt);
  const stepWorld = (sz + 1.2) * scale;
  return lines.map((text, i) => ({
    text,
    at: { x: center.x, y: center.y + ((lines.length - 1) / 2 - i) * stepWorld },
    sizeMm: sz,
  }));
}

function drawSpaceLabels(model: ModelState, view: ViewElement, p: Painter, shownAs: DisplayResolver, taggedHere: ReadonlySet<string>): void {
  const level = viewModelLevel(model, view.props?.level, view.props?.levelElevationMm);
  if (!level || !categoryLook(view, "rooms").visible || !spaceLabelsShown(view)) return;
  for (const space of spacesOnLevel(model.elements, level.id)) {
    if (taggedHere.has(space.id) || leftOutOfDisciplineView(view, space) || hidden(model, view, space)) continue;
    // Spaces print under the view's Rooms category (its show / hide and halftone).
    const look = categoryLook(view, "rooms");
    const shown = shownAs(space);
    if (!look.visible || !shown.visible) continue;
    const anchor = spaceLabelAnchorInView(model, view, space);
    if (!anchor) continue;
    const rs = resolveTextStyle(model, "space_label");
    const positioned = spaceLabelLines(model, space, anchor, p.scale);
    if (positioned.length === 0) continue;
    const spaceTone = planElementTone(view, space, look, shown.halftone);
    const styleObj = rs
      ? { bold: rs.bold, italic: rs.italic, fontFamily: rs.fontFamily, mask: rs.mask ?? true, color: rs.color }
      : { mask: true };
    for (const line of positioned) {
      textIn(p, line.at, line.text, line.sizeMm, "middle", spaceTone, styleObj);
    }
  }
}

function centroidOf(points: readonly Vec2[]): Vec2 {
  if (points.length === 0) return { x: 0, y: 0 };
  return scale(points.reduce((acc, q) => add(acc, q), { x: 0, y: 0 }), 1 / points.length);
}

/**
 * Aligned dimension between two model points, offset to the left of a→b by `offset` model mm.
 * Its text is in the model's units: millimetres in a metric model, feet and inches to 1/2" otherwise.
 */
function drawLinearDimension(p: Painter, a: Vec2, b: Vec2, offset: number, tone: Tone, units: UnitSystem): void {
  const d = sub(b, a);
  const len = length(d);
  if (len === 0) return;
  const u = scale(d, 1 / len);
  const n = perp(u);
  const a2 = add(a, scale(n, offset));
  const b2 = add(b, scale(n, offset));
  lineIn(p, a, add(a2, scale(n, Math.sign(offset) * 100)), "thin", tone);
  lineIn(p, b, add(b2, scale(n, Math.sign(offset) * 100)), "thin", tone);
  lineIn(p, a2, b2, "thin", tone);
  const tick = scale(add(u, n), 75);
  lineIn(p, sub(a2, tick), add(a2, tick), "medium", tone);
  lineIn(p, sub(b2, tick), add(b2, tick), "medium", tone);
  const mid = scale(add(a2, b2), 0.5);
  textIn(p, add(mid, scale(n, 60)), units === "metric" ? lengthText(len, units) : feetInches(len), 2.5, "middle", tone);
}

// ── Sections ─────────────────────────────────────────────────────────────────

/** A hosted cloud draws and picks only where the section crosses its interior, with no invented thickness. */
export function ceilingSectionCuts(model: ModelState, view: ViewElement, el: Ceiling, look: Vec2 | null): { a: Vec2; b: Vec2 }[] {
  const cut = view.props?.section;
  if (view.viewType !== "section" || !cut || !look || !el.spaceId || el.form !== "cloud" ||
      el.slope || el.holes?.length || el.outline.length !== 4) return [];
  const host = model.elements[el.spaceId];
  const level = model.elements[el.levelId];
  if (host?.kind !== "space" || host.levelId !== el.levelId || level?.kind !== "level") return [];
  const sides = el.outline.map((q) => (q.x - cut.start.x) * look.x + (q.y - cut.start.y) * look.y);
  if (!sides.some((s) => s < -1e-6) || !sides.some((s) => s > 1e-6)) return [];
  const y = level.elevationMm + el.heightMm;
  return segmentSpansInOutline(el.outline, cut.start, cut.end).map(([s0, s1]) => ({ a: { x: s0, y }, b: { x: s1, y } }));
}

/**
 * A section: an orthographic view square to the cut line, kept from the cut
 * plane to the far clip depth. Frame: u = distance along the cut from its
 * start, v = elevation. Elements the plane passes through draw their cut
 * shape (computed by intersecting the solid's edges with the plane) with the
 * heavy cut pen and poche; everything beyond draws its edges with the lighter
 * projection pen, hidden where nearer surfaces cover them. Levels draw as
 * datum lines with their elevations.
 */
function drawSection(model: ModelState, view: ViewElement, p: Painter, display: Display): void {
  const cut = view.props?.section;
  if (!cut) return;
  const projector = sectionProjector(cut.start, cut.end, cut.direction, cut.depthMm);
  const floor = viewFloor(model, view);
  const axis = unit(sub(cut.end, cut.start));
  const look = scale(perp(axis), cut.direction);
  const strip = [cut.start, cut.end, add(cut.end, scale(look, cut.depthMm)), add(cut.start, scale(look, cut.depthMm))];
  const minX = Math.min(...strip.map((q) => q.x)) - REJECT_MARGIN_MM;
  const minY = Math.min(...strip.map((q) => q.y)) - REJECT_MARGIN_MM;
  const maxX = Math.max(...strip.map((q) => q.x)) + REJECT_MARGIN_MM;
  const maxY = Math.max(...strip.map((q) => q.y)) + REJECT_MARGIN_MM;
  const cutLen = length(sub(cut.end, cut.start));

  const levelHeads = drawLevelLines(model, view, p, floor);
  drawSectionGridLines(model, view, p, cut.start, cut.end, cutLen);
  const matchesSectionUnderlay = (u: Extract<BimElement, { kind: "drawing_underlay" }>) =>
    !hidden(model, view, u) && underlayMatchesSectionView(model.elements, u, view, cut.start, cut.end, cut.direction, cut.depthMm);
  const sectionPt = (pt: { readonly x: number; readonly y: number; readonly z: number }): Vec2 => {
    const pr = projector.project(pt);
    return { x: pr.u, y: pr.v };
  };
  drawVectorUnderlays(model, p, "background", matchesSectionUnderlay, sectionPt);

  const projected: ProjectedSolid[] = [];
  const tones = new Map<string, Tone>();
  const dashed = new Set<string>();
  const finishCuts: Array<{ el: Ceiling; a: Vec2; b: Vec2; tone: Tone; dashed: boolean }> = [];
  const slabCuts: Array<{ poly: Vec2[]; tone: Tone }> = [];
  // Water bodies (a slab of water at its water line) cut as water: no poché, a water line and its symbol.
  const waterCuts: Array<{ poly: Vec2[]; tone: Tone }> = [];
  const insulationCuts: Array<{ poly: Vec2[]; tone: Tone }> = [];
  const customSections: Array<{ el: BimElement; items: readonly SectionGraphic[]; tone: Tone }> = [];
  const shownAs = organizationDisplay(model, view);
  for (const el of levelElements(model, view)) {
    if (hidden(model, view, el)) continue;
    const shown = shownAs(el);
    if (!shown.visible) continue;
    if (el.kind === "ceiling") {
      for (const { a, b } of ceilingSectionCuts(model, view, el, look)) {
        display.note(el);
        finishCuts.push({ el, a, b, tone: shown.halftone ? "halftone" : toneFor(model, view, el), dashed: shown.dashed });
      }
      continue;
    }
    if (el.kind === "slab") {
      // A sloped floor (a ramp) cuts as a sloped band: its top is read from the one plane at each end of the cut.
      const slabFloor = ownFloor(model, el, floor);
      const plane = slabTop(el);
      const topAt = (s: number): number => slabFloor + tiltedZ(plane.topMm, plane.tilt, add(cut.start, scale(axis, s)));
      const holes = el.placement?.kind === "area" ? el.placement.holes : undefined;
      const into = resolveElementMaterial(model, el)?.pattern === "water" ? waterCuts : slabCuts;
      for (const [s0, s1] of segmentSpansInOutline(el.outline, cut.start, cut.end, holes)) {
        const t0 = topAt(s0);
        const t1 = topAt(s1);
        into.push({ poly: [{ x: s0, y: t0 - el.thickness }, { x: s1, y: t1 - el.thickness }, { x: s1, y: t1 }, { x: s0, y: t0 }], tone: shown.halftone ? "halftone" : toneFor(model, view, el) });
      }
      // Its turned-down edges cut below its underside: where the line crosses a band, a plumb-deep block (a taper narrows toward its bottom).
      for (const r of readSlabEdgeThickenings(el).resolved) {
        const tops = segmentSpansInOutline(r.topPlan, cut.start, cut.end);
        const bottoms = segmentSpansInOutline(r.bottomPlan, cut.start, cut.end);
        tops.forEach(([s0, s1], k) => {
          const [c0, c1] = bottoms.length === tops.length ? bottoms[k]! : [s0, s1];
          const under = (s: number) => topAt(s) - el.thickness;
          into.push({ poly: [{ x: s0, y: under(s0) }, { x: s1, y: under(s1) }, { x: c1, y: under(c1) - r.thickening.depthMm }, { x: c0, y: under(c0) - r.thickening.depthMm }], tone: shown.halftone ? "halftone" : toneFor(model, view, el) });
        });
      }
      continue;
    }
    const pts = planPointsOf(el);
    if (pts.length === 0 || pts.every((q) => q.x < minX) || pts.every((q) => q.x > maxX) || pts.every((q) => q.y < minY) || pts.every((q) => q.y > maxY)) continue;
    // Pack-extensible section/elevation graphics face (`KindRow.sectionGraphics`) — e.g. stepped-flight profiles, custom structural/MEP elevation details.
    const row = kindRowOf(el.kind);
    if (row?.sectionGraphics) {
      const secCtx: SectionGraphicsContext = {
        elements: model.elements,
        scale: p.scale,
        detail: display.detail,
        floorMm: ownFloor(model, el, floor),
        cutStart: cut.start,
        axis,
        look,
        depthMm: cut.depthMm,
      };
      const items = row.sectionGraphics(el, secCtx);
      if (items !== null) {
        customSections.push({ el, items, tone: shown.halftone ? "halftone" : toneFor(model, view, el) });
        display.note(el);
        continue;
      }
    }
    const solid = elementSolid(model, el, ownFloor(model, el, floor));
    if (!solid) continue;
    const proj = projectSolid(solid, projector);
    if (proj.faces.length === 0 && proj.cuts.length === 0 && proj.cutFills.length === 0 && proj.edges.length === 0 && proj.centerline.length === 0) continue;
    display.note(el);
    projected.push(proj);
    tones.set(el.id, shown.halftone ? "halftone" : toneFor(model, view, el));
    if (shown.dashed) dashed.add(el.id);
    if (!runInsulationHidden(view)) for (const poly of insulationSectionCuts(model, el, projector)) insulationCuts.push({ poly, tone: tones.get(el.id) ?? "ink" });
  }
  drawProjected(p, projected, tones, display, projector, slabCuts, dashed, true, (pa, occluderIndex) => {
    for (const cs of customSections) drawCustomSectionGraphics(pa, cs.el, cs.items, cs.tone, display, occluderIndex);
  });
  for (const w of waterCuts) drawWaterSectionCut(p, w.poly, w.tone);
  // After the water, so a finish's wide cut line is never crossed by water linework.
  for (const { el, a, b, tone, dashed } of finishCuts) {
    const category = elementViewCategory(model.elements, el);
    lineIn(p, a, b, display.pen(category, "cut", "wide", el.id), tone, dashed ? PHASE_DASH : patternDash(display.lookOf(el.id, category)));
  }
  for (const { poly, tone } of insulationCuts) poly.forEach((q, i) => lineIn(p, q, poly[(i + 1) % poly.length] ?? q, "thin", tone, INSULATION_DASH));
  drawVectorUnderlays(model, p, "foreground", matchesSectionUnderlay, sectionPt);
  // Keep the datum lines behind solids and their masked labels legible above them.
  for (const head of levelHeads) p.prims.push(head);
}

/**
 * Draw projected solids with the view's display settings: fills (shaded),
 * edges with hidden-line removal, cut shapes with poche, and single-line duct
 * and pipe at coarse detail.
 */
function drawProjected(p: Painter, projected: readonly ProjectedSolid[], tones: ReadonlyMap<string, Tone>, display: Display, projector: Projector, extraCuts: ReadonlyArray<{ poly: Vec2[]; tone: Tone }> = [], dashed: ReadonlySet<string> = NONE_DASHED, schematic2d = false, afterElevation?: (p: Painter, occluderIndex: FaceIndex | null) => void, context: readonly ProjectedSolid[] = []): void {
  const style = display.style;
  const toneOf = (owner: string) => tones.get(owner) ?? "ink";
  const solidOf = new Map<string, ElementSolid>(projected.map((x) => [x.solid.owner, x.solid]));
  const singleLine = (s: ElementSolid) => {
    // Only collapse to centrelines in 2D orthographic sections/elevations with visible edges and actual centerline geometry (never in shaded or 3D views, and never for portless/accessory parts without centerlines).
    if (!schematic2d || !drawsEdges(style) || !s.centerline || s.centerline.length === 0) return false;
    if (s.category !== "duct" && s.category !== "duct_fitting" && s.category !== "pipe") return false;
    const look = display.lookOf(s.owner, s.category);
    const detail = look.detailLevel ?? display.detail;
    const domain = s.category === "pipe" ? "pipe" : "duct";
    if (look.singleLineBelowMm !== null) return look.singleLineBelowMm > 0 && (s.sizeMm ?? 0) < look.singleLineBelowMm;
    return isSingleLineRun(domain, s.sizeMm !== undefined ? { shape: "round", diameter: s.sizeMm } : undefined, detail, null);
  };
  const index = new FaceIndex();
  const faces: Face[] = [];
  const cutPlane = Number.isFinite(projector.nearMax) ? projector.nearMax : null;
  for (const x of projected) {
    if (singleLine(x.solid)) continue;
    for (const f of x.faces) {
      index.add(f);
      faces.push(f);
    }
    // A cut face is the nearest surface there is: it hides everything behind it.
    if (cutPlane !== null) {
      for (const poly of [...x.cuts, ...x.cutFills]) {
        const face = cutFace(x.solid.owner, poly.map((q) => ({ x: q.u, y: q.v })), cutPlane);
        if (face) index.add(face);
      }
    }
  }
  // Linked-model context (`linked-3d.ts`): hidden by the view's own faces and by itself, never hiding the work.
  let contextIndex: FaceIndex | null = null;
  if (context.length > 0) {
    contextIndex = new FaceIndex();
    const contextFaces: Face[] = [];
    for (const f of faces) contextIndex.add(f);
    for (const x of context) {
      for (const f of x.faces) {
        contextIndex.add(f);
        contextFaces.push(f);
      }
    }
    // Under the work: the view's own fills paint over the context's.
    if (fillsFaces(style)) fillFaces(p, contextFaces, () => BUILDING_ROLE, () => "halftone");
  }
  if (fillsFaces(style)) fillFaces(p, faces, (o) => solidOf.get(o)?.role ?? "mep", toneOf);

  const drawEdge = (a: { u: number; v: number; near: number }, b: { u: number; v: number; near: number }, pen: Pen, tone: Tone, category: ViewCategory | null, edge?: ProjEdge) => {
    if (!hidesEdges(style)) {
      lineIn(p, { x: a.u, y: a.v }, { x: b.u, y: b.v }, pen, tone);
      return;
    }
    // A back edge of a closed convex piece is hidden by that piece itself; a front edge never is.
    if (edge?.facing === "back") {
      if (display.dashed(category)) lineIn(p, { x: a.u, y: a.v }, { x: b.u, y: b.v }, "thin", tone, HIDDEN_DASH);
      return;
    }
    const split = splitHidden(a, b, index, undefined, edge?.facing === "front" ? (f) => f.owner === edge.owner && f.piece === edge.piece : undefined);
    for (const [q0, q1] of split.visible) lineIn(p, { x: q0.u, y: q0.v }, { x: q1.u, y: q1.v }, pen, tone);
    if (display.dashed(category)) for (const [q0, q1] of split.hidden) lineIn(p, { x: q0.u, y: q0.v }, { x: q1.u, y: q1.v }, "thin", tone, HIDDEN_DASH);
  };

  if (drawsEdges(style)) {
    for (const x of projected) {
      const s = x.solid;
      const tone = toneOf(s.owner);
      p.dash = dashed.has(s.owner) ? PHASE_DASH : patternDash(display.lookOf(s.owner, s.category));
      if (singleLine(s)) {
        const pen = display.pen(s.category, "projection", "medium", s.owner);
        for (const e of x.centerline) drawEdge(e.a, e.b, pen, tone, s.category);
        continue;
      }
      const pen = display.pen(s.category, "projection", s.role === "architecture" ? "thin" : "medium", s.owner);
      for (const e of x.edges) drawEdge(e.a, e.b, pen, tone, s.category, e);
    }
  }

  if (contextIndex && drawsEdges(style)) {
    const ci = contextIndex;
    p.dash = undefined;
    for (const x of context) {
      const pen = display.pen(x.solid.category, "projection", "thin", x.solid.owner);
      for (const e of x.edges) {
        if (!hidesEdges(style)) {
          lineIn(p, { x: e.a.u, y: e.a.v }, { x: e.b.u, y: e.b.v }, pen, "halftone");
          continue;
        }
        if (e.facing === "back") continue;
        const split = splitHidden(e.a, e.b, ci, undefined, e.facing === "front" ? (f) => f.owner === e.owner && f.piece === e.piece : undefined);
        for (const [q0, q1] of split.visible) lineIn(p, { x: q0.u, y: q0.v }, { x: q1.u, y: q1.v }, pen, "halftone");
      }
      // Where the crop box cuts through it: its outline, light.
      for (const poly of x.cuts) {
        const ring = hull2(poly.map((q) => ({ x: q.u, y: q.v })));
        if (ring.length >= 3) polygonIn(p, ring, pen, "halftone");
      }
    }
  }

  if (afterElevation) afterElevation(p, hidesEdges(style) ? index : null);

  // Cut shapes last, over everything beyond.
  // Two-pass Revit merged cut poché: stroke every building cut silhouette (walls, roofs, floor slabs) first,
  // then fill all building cut interiors with unified solid poché grey so wall↔slab and wall↔roof internal seams vanish seamlessly.
  const archCutFills: Array<{ poly: Vec2[]; tone: Tone }> = [];
  for (const x of projected) {
    const s = x.solid;
    const tone = toneOf(s.owner);
    p.dash = dashed.has(s.owner) ? PHASE_DASH : undefined;
    if (singleLine(s)) {
      // Single-line duct or pipe cut: a circle with a cross at the centreline.
      const r = Math.max(1.2 * p.scale, Math.min((s.sizeMm ?? 0) / 2, 3 * p.scale));
      for (const c of x.centerCuts) {
        const at = { x: c.u, y: c.v };
        const ring: Vec2[] = [];
        for (let i = 0; i < 16; i++) ring.push({ x: at.x + r * Math.cos((i / 16) * Math.PI * 2), y: at.y + r * Math.sin((i / 16) * Math.PI * 2) });
        polygonIn(p, ring, display.pen(s.category, "cut", "wide", s.owner), tone);
        lineIn(p, { x: at.x - r, y: at.y }, { x: at.x + r, y: at.y }, "thin", tone);
        lineIn(p, { x: at.x, y: at.y - r }, { x: at.x, y: at.y + r }, "thin", tone);
      }
      continue;
    }
    if (s.role === "architecture") {
      const cutPen = display.pen(s.category, "cut", "heavy", s.owner);
      for (const poly of x.cuts) {
        const ring = hull2(poly.map((q) => ({ x: q.u, y: q.v })));
        if (ring.length < 3) continue;
        polygonIn(p, ring, cutPen, tone);
        archCutFills.push({ poly: ring, tone });
      }
      for (const poly of x.cutFills) {
        const ring = hull2(poly.map((q) => ({ x: q.u, y: q.v })));
        if (ring.length >= 3) archCutFills.push({ poly: ring, tone });
      }
      for (const loop of x.cutOutlines) polygonIn(p, loop.map((q) => ({ x: q.u, y: q.v })), cutPen, tone);
      continue;
    }
    for (const poly of x.cuts) drawCutShape(p, poly.map((q) => ({ x: q.u, y: q.v })), s, tone, display);
    // A mesh cut: poche the strips on one shared hatch grid (or one cross over the whole cut), then stroke only the true outlines.
    if (x.cutFills.length > 0 && display.cutPattern === "cross") {
      const pts = x.cutOutlines.flat();
      const lo = { x: Math.min(...pts.map((q) => q.u)), y: Math.min(...pts.map((q) => q.v)) };
      const hi = { x: Math.max(...pts.map((q) => q.u)), y: Math.max(...pts.map((q) => q.v)) };
      for (const poly of x.cutFills) {
        const strip = hull2(poly.map((q) => ({ x: q.u, y: q.v })));
        for (const [a, b] of [[lo, hi], [{ x: lo.x, y: hi.y }, { x: hi.x, y: lo.y }]] as const) {
          const c = clipToConvex(a, b, strip);
          if (c) lineIn(p, c[0], c[1], "thin", tone);
        }
      }
    } else {
      for (const poly of x.cutFills) drawCutShape(p, poly.map((q) => ({ x: q.u, y: q.v })), s, tone, display, false);
    }
    for (const loop of x.cutOutlines) polygonIn(p, loop.map((q) => ({ x: q.u, y: q.v })), display.pen(s.category, "cut", "wide", s.owner), tone);
  }
  p.dash = undefined;
  for (const c of extraCuts) {
    polygonIn(p, c.poly, display.pen("structure", "cut", "heavy"), c.tone);
    archCutFills.push({ poly: c.poly, tone: c.tone });
  }
  // Pass 2: unified building cut poché fill over internal seam lines (preserves crisp outer heavy contours).
  for (const f of archCutFills) {
    for (const piece of clipFillToPainter(p, f.poly)) {
      p.prims.push({ kind: "fill", points: piece.map((q) => p.toPaper(q)), grey: ROLE_GREY.architecture - 0.1, ...(f.tone !== "ink" ? { tone: f.tone } : {}) });
    }
  }
}

const NONE_DASHED: ReadonlySet<string> = new Set();

/** A cut polygon as an occluding face at the cut plane. */
function cutFace(owner: string, poly: readonly Vec2[], near: number): Face | null {
  const ccw = hull2(poly);
  if (ccw.length < 3) return null;
  return {
    owner,
    piece: -1,
    poly: ccw.map((q) => ({ u: q.x, v: q.y, near })),
    a: 0,
    b: 0,
    c: near,
    minU: Math.min(...ccw.map((q) => q.x)),
    minV: Math.min(...ccw.map((q) => q.y)),
    maxU: Math.max(...ccw.map((q) => q.x)),
    maxV: Math.max(...ccw.map((q) => q.y)),
    light: 1,
    meanNear: near,
  };
}

/** Segment a→b clipped to a convex polygon (counter-clockwise), or null. */
function clipToConvex(a: Vec2, b: Vec2, poly: readonly Vec2[]): [Vec2, Vec2] | null {
  let t0 = 0;
  let t1 = 1;
  const d = sub(b, a);
  for (let i = 0; i < poly.length; i++) {
    const p0 = poly[i] as Vec2;
    const p1 = poly[(i + 1) % poly.length] as Vec2;
    const e = sub(p1, p0);
    const g0 = e.x * (a.y - p0.y) - e.y * (a.x - p0.x);
    const gd = e.x * d.y - e.y * d.x;
    if (Math.abs(gd) < 1e-12) {
      if (g0 < 0) return null;
      continue;
    }
    const t = -g0 / gd;
    if (gd > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t1 - t0 < 1e-9) return null;
  }
  return [add(a, scale(d, t0)), add(a, scale(d, t1))];
}

/** A cut shape: heavy outline, then poche — duct and pipe by the view's cut pattern, walls and structure solid grey. */
function drawCutShape(p: Painter, polyIn: readonly Vec2[], s: ElementSolid, tone: Tone, display: Display, outline = true): void {
  const poly = hull2(polyIn);
  if (poly.length < 3) return;
  const xs = poly.map((q) => q.x);
  const ys = poly.map((q) => q.y);
  const lo = { x: Math.min(...xs), y: Math.min(...ys) };
  const hi = { x: Math.max(...xs), y: Math.max(...ys) };
  if (s.role === "architecture") {
    fillIn(p, poly, ROLE_GREY.architecture - 0.1, tone);
  } else if (display.cutPattern === "solid") {
    fillIn(p, poly, 0.15, tone);
  } else if (display.cutPattern === "cross") {
    for (const [a, b] of [[lo, hi], [{ x: lo.x, y: hi.y }, { x: hi.x, y: lo.y }]] as const) {
      const c = clipToConvex(a, b, poly);
      if (c) lineIn(p, c[0], c[1], "thin", tone);
    }
  } else {
    const step = 1.5 * p.scale;
    // 45° lines x - y = k across the shape's box. Strips of one cut share a grid so their lines meet.
    const k0 = outline ? lo.x - hi.y + step / 2 : Math.ceil((lo.x - hi.y) / step) * step;
    for (let k = k0; k < hi.x - lo.y; k += step) {
      const c = clipToConvex({ x: lo.x - 1, y: lo.x - 1 - k }, { x: hi.x + 1, y: hi.x + 1 - k }, poly);
      if (c) lineIn(p, c[0], c[1], "thin", tone);
    }
  }
  if (outline) polygonIn(p, poly, display.pen(s.category, "cut", s.role === "architecture" ? "heavy" : "wide", s.owner), tone);
}

/** Level datum lines across a section with Revit circular target heads in the right margin (supports per-view drag extensions). */
function drawLevelLines(model: ModelState, view: ViewElement, p: Painter, floor: number): Primitive[] {
  const heads: Primitive[] = [];
  const startLen = p.prims.length;
  const units = unitSystemOf(model);
  const levels = modelLevels(model).map((l) => ({ name: l.name, elevationMm: l.elevationMm }));
  const own = view.props?.level;
  if (own && !levels.some((l) => Math.abs(l.elevationMm - floor) < 5)) levels.push({ name: own, elevationMm: floor });
  if (levels.length === 0) levels.push({ name: own ?? "LEVEL", elevationMm: floor });
  const leftExt = (view.props?.levelLeftExtMm ?? 0) * p.scale;
  const rightExt = (view.props?.levelRightExtMm ?? 0) * p.scale;
  const xL = p.min.x - leftExt;
  // Default target sits cleanly inside the right margin (22 mm paper inset when unextended, or extends past crop when user drags it out).
  const xR = view.props?.levelRightExtMm !== undefined ? p.max.x + rightExt : Math.max(p.min.x + 25 * p.scale, p.max.x - 24 * p.scale);
  // Level lines stay at true elevation. When the heads would overlap at
  // this scale, jog the ends in the margin, preserving top-to-bottom order.
  const shown = levels.filter((l) => l.elevationMm >= p.min.y - 500 && l.elevationMm <= p.max.y + 500);
  const positions = shown.map((l) => ({ level: l, y: p.toPaper({ x: xR, y: l.elevationMm }).y })).sort((a, b) => a.y - b.y);
  const headY = new Map<typeof levels[number], number>();
  const gap = 7.5; // 6.8 mm text mask plus daylight between heads
  const top = p.toPaper(p.max).y + gap / 2;
  const bottom = p.toPaper(p.min).y - gap / 2;
  if (positions.some((v, i) => i > 0 && v.y - positions[i - 1]!.y < gap) && bottom - top >= (shown.length - 1) * gap) {
    let next = bottom;
    for (let i = positions.length - 1; i >= 0; i--) {
      const { level, y } = positions[i]!;
      const placed = Math.max(top + gap * i, Math.min(next, y));
      headY.set(level, placed);
      next = placed - gap;
    }
  }
  for (const l of shown) {
    const pL = p.toPaper({ x: xL, y: l.elevationMm });
    const pR = p.toPaper({ x: xR, y: l.elevationMm });
    const y = headY.get(l) ?? pR.y;
    const end = headY.size ? { x: pR.x - 7, y: pR.y } : pR;
    p.prims.push({ kind: "line", a: pL, b: end, pen: "thin", tone: "halftone", dash: [8, 2, 1.5, 2] });
    if (headY.size) heads.push({ kind: "line", a: end, b: { x: pR.x, y }, pen: "thin" });
    // Revit/NCS circular elevation target head at right margin
    const r = 2.6;
    const c = { x: pR.x + r, y };
    const ring: Vec2[] = [];
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2;
      ring.push({ x: c.x + r * Math.cos(ang), y: c.y + r * Math.sin(ang) });
    }
    heads.push({ kind: "fill", points: ring, grey: 1 });
    for (let i = 0; i < ring.length; i++) heads.push({ kind: "line", a: ring[i]!, b: ring[(i + 1) % ring.length]!, pen: "thin" });
    // Alternating black target quadrants (Revit level symbol)
    const quad = (a0: number, a1: number): Vec2[] => {
      const pts: Vec2[] = [c];
      for (let k = 0; k <= 6; k++) {
        const ang = a0 + ((a1 - a0) * k) / 6;
        pts.push({ x: c.x + r * Math.cos(ang), y: c.y + r * Math.sin(ang) });
      }
      return pts;
    };
    heads.push({ kind: "fill", points: quad(0, Math.PI / 2), grey: 0 });
    heads.push({ kind: "fill", points: quad(Math.PI, (3 * Math.PI) / 2), grey: 0 });
    heads.push({ kind: "line", a: { x: c.x - r * 1.35, y: c.y }, b: { x: c.x + r * 1.35, y: c.y }, pen: "thin" });
    heads.push({ kind: "line", a: { x: c.x, y: c.y - r * 1.35 }, b: { x: c.x, y: c.y + r * 1.35 }, pen: "thin" });
    const sign = l.elevationMm < 0 ? "-" : "";
    const nameStr = l.name.toUpperCase();
    const elevStr = `EL. ${units === "metric" ? lengthText(l.elevationMm, units) : sign + feetInches(l.elevationMm)}`;
    // Crisp white-masked callout sitting cleanly beside the right datum target
    const tx = c.x + r + 1.8;
    const estW = Math.max(nameStr.length, elevStr.length) * 1.55 + 1.5;
    heads.push({
      kind: "fill",
      points: [
        { x: tx - 0.6, y: c.y - 3.6 },
        { x: tx + estW, y: c.y - 3.6 },
        { x: tx + estW, y: c.y + 3.2 },
        { x: tx - 0.6, y: c.y + 3.2 },
      ],
      grey: 1,
    });
    heads.push({ kind: "text", at: { x: tx, y: c.y - 0.9 }, text: nameStr, size: 2.2, anchor: "start", bold: true });
    heads.push({ kind: "text", at: { x: tx, y: c.y + 2.3 }, text: elevStr, size: 1.9, anchor: "start" });
  }
  if (p.unclipped) {
    for (let i = startLen; i < p.prims.length; i++) p.unclipped.add(p.prims[i]!);
    for (const head of heads) p.unclipped.add(head);
  }
  return heads;
}

/** Structural column grids crossing a building section cut plane, drawn with vertical centerlines & circular Revit bubbles above the roofline. */
function drawSectionGridLines(model: ModelState, view: ViewElement, p: Painter, cutStart: Vec2, cutEnd: Vec2, cutLen: number): void {
  const grids = elementsOfKind(model.elements, "grid");
  if (grids.length === 0) return;
  const r = 3.8;
  const yBot = p.min.y + 1.5 * p.scale;
  const yTop = p.max.y - (r * 2 + 1.2) * p.scale;
  for (const g of grids) {
    if (hidden(model, view, g)) continue;
    const t = crossing(cutStart, cutEnd, g.start, g.end);
    if (t === null) continue;
    const u = t * cutLen;
    if (u < p.min.x - 500 || u > p.max.x + 500) continue;
    const pBot = p.toPaper({ x: u, y: yBot });
    const pTop = p.toPaper({ x: u, y: yTop });
    p.prims.push({ kind: "line", a: pBot, b: pTop, pen: "thin", tone: "halftone", dash: [6, 1.5, 1, 1.5] });
    const c = { x: pTop.x, y: pTop.y - r };
    const ring: Vec2[] = [];
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      ring.push({ x: c.x + r * Math.cos(ang), y: c.y + r * Math.sin(ang) });
    }
    p.prims.push({ kind: "fill", points: ring, grey: 1 });
    for (let i = 0; i < ring.length; i++) p.prims.push({ kind: "line", a: ring[i]!, b: ring[(i + 1) % ring.length]!, pen: "thin" });
    p.prims.push({ kind: "text", at: { x: c.x, y: c.y + 1.0 }, text: g.label, size: 2.6, anchor: "middle", bold: true });
  }
}

/** Paint pack-provided `KindRow.sectionGraphics` back-to-front by `depthMm`, occluding edges and fills behind nearer solids when hidden-line removal is on. */
function drawCustomSectionGraphics(p: Painter, el: BimElement, items: readonly SectionGraphic[], tone: Tone, display: Display, occluderIndex: FaceIndex | null = null): void {
  const ordered = items.map((item, idx) => ({ item, idx })).sort((a, b) => (b.item.depthMm ?? 0) - (a.item.depthMm ?? 0) || a.idx - b.idx);
  const cutPen = display.pen("structure", "cut", "heavy", el.id);
  if (!occluderIndex) {
    const line = (a: Vec2, b: Vec2, pen: Pen, dash?: readonly number[]) => lineIn(p, a, b, pen, tone, dash);
    const screened = (a: Vec2, b: Vec2, pen: Pen, dash?: readonly number[]) => lineIn(p, a, b, pen, "halftone", dash);
    drawPlanGraphics(p, el, ordered.map((x) => x.item.graphic), { line, screened }, tone, false, cutPen);
    return;
  }
  const emitOccluded = (a: Vec2, b: Vec2, near: number, pen: Pen, lineTone: Tone, dash?: readonly number[]) => {
    const split = splitHidden({ u: a.x, v: a.y, near }, { u: b.x, v: b.y, near }, occluderIndex);
    for (const [q0, q1] of split.visible) lineIn(p, { x: q0.u, y: q0.v }, { x: q1.u, y: q1.v }, pen, lineTone, dash);
  };
  const pointVisible = (pt: Vec2, near: number): boolean => {
    const probe = splitHidden({ u: pt.x - 1, v: pt.y, near }, { u: pt.x + 1, v: pt.y, near }, occluderIndex);
    return probe.visible.length > 0;
  };
  for (const { item } of ordered) {
    const g = item.graphic;
    const near = -(item.depthMm ?? 0);
    // If a filled mask polygon's centroid is behind a solid wall/slab, drop the fill so hidden stairs never punch white holes in exterior elevations.
    const maskedG =
      g.form === "polyline" && g.closed && g.fill && g.points.length >= 3 && !pointVisible(centroidOf(g.points), near)
        ? { ...g, fill: undefined }
        : g;
    const line = (a: Vec2, b: Vec2, pen: Pen, dash?: readonly number[]) => emitOccluded(a, b, near, pen, tone, dash);
    const screened = (a: Vec2, b: Vec2, pen: Pen, dash?: readonly number[]) => emitOccluded(a, b, near, pen, "halftone", dash);
    drawPlanGraphics(p, el, [maskedG], { line, screened }, tone, false, cutPen);
  }
}

/** Where segment c→d crosses a→b, as a fraction along a→b, or null. */
function crossing(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number | null {
  const r = sub(b, a);
  const s = sub(d, c);
  const denom = r.x * s.y - r.y * s.x;
  if (Math.abs(denom) < 1e-9) return null;
  const ac = sub(c, a);
  const t = (ac.x * s.y - ac.y * s.x) / denom;
  const u = (ac.x * r.y - ac.y * r.x) / denom;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

// ── 3D (isometric) ───────────────────────────────────────────────────────────

/** With no discipline chosen, keep the traditional light building backdrop.
 * Once a discipline is chosen its own work uses the same tone as the live view. */
function projectedTone(model: ModelState, view: ViewElement, el: BimElement, role: SolidRole, halftone: boolean): Tone {
  if (halftone || (role === BUILDING_ROLE && !view.props?.discipline)) return "halftone";
  return toneFor(model, view, el);
}

/** The 3D view as an isometric drawing: elements inside the plan crop, with the view's visual style and hidden lines. */
function drawIso(model: ModelState, view: ViewElement, p: Painter, display: Display): void {
  const inCrop = (q: Vec2) => q.x >= p.crop.min.x && q.x <= p.crop.max.x && q.y >= p.crop.min.y && q.y <= p.crop.max.y;
  const floor = viewFloor(model, view);
  const projector = isoProjector();
  // The isometric window is laid out with the level at z = 0.
  const lowered: Projector = { ...projector, project: (q) => projector.project({ x: q.x, y: q.y, z: q.z - floor }) };
  const projected: ProjectedSolid[] = [];
  const tones = new Map<string, Tone>();
  const dashed = new Set<string>();
  const shownAs = organizationDisplay(model, view);
  for (const el of levelElements(model, view)) {
    if (hidden(model, view, el)) continue;
    const shown = shownAs(el);
    if (!shown.visible) continue;
    if (!planPointsOf(el).some(inCrop)) continue;
    // Floors and ceilings draw whole and hide what is under or over them.
    const solid = viewSolid3d(model, el, ownFloor(model, el, floor));
    if (!solid) continue;
    projected.push(projectSolid(solid, lowered));
    display.note(el);
    tones.set(el.id, projectedTone(model, view, el, solid.role, shown.halftone));
    if (shown.dashed) dashed.add(el.id);
  }
  drawProjected(p, projected, tones, display, lowered, [], dashed);
}

/** Highest an element stands above its level's floor and still belongs to that storey (the storey's own height, generously). */
const STOREY_REACH_MM = 40 * FT;

/**
 * What a 3D view could show, read by partition: its own level when it has one;
 * otherwise every level whose floor lies within the box's heights (a storey
 * below the box included), plus partitions whose level the model doesn't
 * know (no floor to rule them out). Documents never.
 */
function camera3dElements(model: ModelState, view: ViewElement, bottomMm: number, topMm: number): BimElement[] {
  if (view.props?.level) return levelElements(model, view);
  const floors = new Map<string, number>();
  for (const l of modelLevels(model)) floors.set(l.name, l.elevationMm);
  const members = partitionMembers(model, (p) => {
    if (p.zone === DOCUMENT_ZONE) return false;
    const floor = floors.get(p.level);
    return floor === undefined || (floor <= topMm && floor + STOREY_REACH_MM >= bottomMm);
  });
  // A level just above the crop can still have a floor reaching into it.
  // Consult only the slab index for excluded partitions, not entire storeys.
  if ([...floors.values()].some((z) => z > topMm)) {
    for (const slab of elementsOfKind(model.elements, "slab")) {
      if (!slab.partition || slab.partition.zone === DOCUMENT_ZONE) continue;
      const floor = floors.get(slab.partition.level);
      if (floor === undefined || floor <= topMm) continue;
      const z = elementFloorMm(model, slab);
      const range = slabTopRange(slab);
      const hang = Math.max(0, ...readSlabEdgeThickenings(slab).resolved.map((r) => r.thickening.depthMm));
      if (z + range.lowMm - slab.thickness - hang <= topMm && z + range.highMm >= bottomMm) members.push(slab);
    }
  }
  return members;
}

/**
 * An element's solid and what of it a 3D crop box keeps, or null when it has
 * no body or none of it is inside the box. Each element stands on its own
 * level's floor, resolved the way the fit (`elementsAabb`) resolves it. A
 * partition can hold elements measured from different levels (a run filed
 * under the storey it sits in, with heights from the level below), so the
 * partition's name is not a key for the floor. Floor slabs and ceilings are
 * solids here too (`viewSolid3d`), so they draw and hide what is behind them.
 */
function solidKeptIn3d(model: ModelState, el: BimElement, projector: Projector, planes: ReturnType<typeof boxKeepPlanes>): { solid: ElementSolid; proj: ProjectedSolid } | null {
  const solid = viewSolid3d(model, el, elementFloorMm(model, el));
  if (!solid) return null;
  const proj = projectSolidInBox(solid, projector, planes);
  return proj.faces.length === 0 && proj.edges.length === 0 && proj.centerline.length === 0 ? null : { solid, proj };
}

/**
 * Whether a saved 3D view draws an element: on a level the view shows, not
 * hidden or filtered out, and some of its body inside the crop box. The same
 * tests `drawCamera3d` makes, for a check that asks about a few elements
 * (`annotation-lost-anchor`) without drawing the view.
 */
export function view3dShows(model: ModelState, view: ViewElement): (el: BimElement) => boolean {
  const camera = view.props?.camera3d;
  if (view.viewType !== "three_d" || !camera) return () => false;
  const own = viewCropBox3d(model, view);
  const box = view.props?.cropView !== false && own ? own : boxOverRect(viewCropAndWindow(model, view).crop, own);
  const planes = boxKeepPlanes(box);
  const bounds = boxAabb(box);
  const projector = cameraProjector(camera);
  const shownAs = organizationDisplay(model, view);
  let members: Set<string> | null = null;
  return (el) => {
    members ??= new Set(camera3dElements(model, view, bounds.min.z, bounds.max.z).map((m) => m.id as string));
    return members.has(el.id) && !hidden(model, view, el) && shownAs(el).visible && solidKeptIn3d(model, el, projector, planes) !== null;
  };
}

/** The elements a saved 3D view draws (`view3dShows`), in the model's order. */
export function view3dShownElements(model: ModelState, view: ViewElement): BimElement[] {
  if (view.viewType !== "three_d" || !view.props?.camera3d) return [];
  const own = viewCropBox3d(model, view);
  const bounds = boxAabb(view.props.cropView !== false && own ? own : boxOverRect(viewCropAndWindow(model, view).crop, own));
  const shows = view3dShows(model, view);
  return camera3dElements(model, view, bounds.min.z, bounds.max.z).filter(shows);
}

/**
 * A saved 3D view as it prints: parallel projection from its camera (a
 * perspective camera prints orthographic from the same direction), everything
 * clipped to its 3D crop box with the cuts capped, then the view's visual
 * style and hidden lines. With crop off it shows the content's plan extent at
 * the box's heights. Each element stands on its own level's floor.
 */
function drawCamera3d(model: ModelState, view: ViewElement, p: Painter, display: Display, linked3d: readonly LinkedSurfaceSource[] = []): ReadonlyMap<string, ElementSolid> {
  const drawn = new Map<string, ElementSolid>();
  const camera = view.props?.camera3d;
  if (!camera) return drawn;
  const own = viewCropBox3d(model, view);
  const box = view.props?.cropView !== false && own ? own : boxOverRect(p.crop, own);
  const planes = boxKeepPlanes(box);
  const bounds = boxAabb(box);
  const projector = cameraProjector(camera);
  const projected: ProjectedSolid[] = [];
  const tones = new Map<string, Tone>();
  const dashed = new Set<string>();
  const shownAs = organizationDisplay(model, view);
  for (const el of camera3dElements(model, view, bounds.min.z, bounds.max.z)) {
    if (hidden(model, view, el)) continue;
    // Cheap reject in plan before building a solid: nothing of it can reach the box.
    const pts = planPointsOf(el);
    if (pts.length === 0) continue;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const q of pts) {
      minX = Math.min(minX, q.x);
      minY = Math.min(minY, q.y);
      maxX = Math.max(maxX, q.x);
      maxY = Math.max(maxY, q.y);
    }
    if (maxX < bounds.min.x - REJECT_MARGIN_MM || minX > bounds.max.x + REJECT_MARGIN_MM || maxY < bounds.min.y - REJECT_MARGIN_MM || minY > bounds.max.y + REJECT_MARGIN_MM) continue;
    const shown = shownAs(el);
    if (!shown.visible) continue;
    const kept = solidKeptIn3d(model, el, projector, planes);
    if (!kept) continue;
    const { solid, proj } = kept;
    projected.push(proj);
    drawn.set(el.id, solid);
    display.note(el);
    tones.set(el.id, projectedTone(model, view, el, solid.role, shown.halftone));
    if (shown.dashed) dashed.add(el.id);
  }
  const context: ProjectedSolid[] = [];
  for (const solid of linkedContextSolids(linked3d, view, bounds)) {
    const proj = projectSolidInBox(solid, projector, planes);
    if (proj.faces.length > 0 || proj.edges.length > 0) context.push(proj);
  }
  drawProjected(p, projected, tones, display, projector, [], dashed, false, undefined, context);
  return drawn;
}

/**
 * A saved 3D view's own notes, tags and dimensions, over its model
 * (`annotation/view3d-anchors.ts`). Their text sits where it was placed in
 * the camera's picture; what they point at is found in the model each time,
 * through the same camera the model was just drawn with. One whose element is
 * gone or not drawn here, or a dimension that no longer reads true, is left
 * off (the `annotation-lost-anchor` check reports it). Text placed outside
 * the view's window is left off, and lines are cut at the window with the
 * model's own.
 */
function drawView3dAnnotations(p: Painter, model: ModelState, view: ViewElement, drawn: ReadonlyMap<string, ElementSolid>): void {
  const items = documentIndex(model).itemsByOwner.get(view.id) ?? [];
  if (items.length === 0) return;
  const ctx: AnnotationDrawContext = { model, view, toPaper: p.toPaper, scale: p.scale, prims: p.prims };
  const solids = (el: BimElement) => drawn.get(el.id) ?? null;
  const cropped = view.props?.cropView !== false;
  for (const item of items) {
    const head = item.points[0];
    if (!head) continue;
    if (!categoryLook(view, draftingCategoryId(categoryOf(item))).visible) continue;
    if (item.shape === "tag" && explicitTagsHidden(view)) continue;
    if (annotation3dState(model, view, item, (el) => drawn.has(el.id), solids).state !== "ok") continue;
    if (item.shape === "dimension" && item.dim?.anchors3d) {
      const { points } = dimensionPoints(model, view, item);
      const [a, b] = points;
      if (!a || !b || (cropped && !inside(p, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }))) continue;
      drawViewDimension(ctx, item);
    } else if (item.shape === "tag" && item.tag) {
      if (cropped && !inside(p, head)) continue;
      drawTag(ctx, item);
    } else if (item.shape === "text") {
      if (cropped && !inside(p, head)) continue;
      const drawnNote = noteDrawing(noteIn3dView(model, view, item, solids), p.toPaper, undefined, unitSystemOf(model));
      if (!drawnNote) continue;
      p.blocks.push(drawnNote.block);
      for (const pr of drawnNote.primitives) p.prims.push(pr);
    }
  }
}

// ── Detail views (drawing-only) ──────────────────────────────────────────────

/**
 * The elements a plan draws, for its placed tags: a tag on an element the plan doesn't draw (another discipline's run
 * left out, a category the view hides, a member outside its view range, work on a level it doesn't reach) is not drawn
 * either, the way an element's own labels leave with it. Elements are drawn or not by `visibleViewLevelElements`.
 */
function tagHostsDrawn(model: ModelState, view: ViewElement): ReadonlySet<string> {
  return new Set(visibleViewLevelElements(model, view).map((e) => e.id));
}

function drawItemsInModel(p: Painter, items: readonly DrawingItem[], model: ModelState, view: ViewElement, hostsDrawn: ReadonlySet<string> | null = null): void {
  const ctx: AnnotationDrawContext = { model, view, toPaper: p.toPaper, scale: p.scale, prims: p.prims };
  // Detailing linework clips to the view's window on paper, like the model's own.
  const lo = p.toPaper({ x: p.min.x, y: p.max.y });
  const hi = p.toPaper({ x: p.max.x, y: p.min.y });
  const window = { min: { x: Math.min(lo.x, hi.x), y: Math.min(lo.y, hi.y) }, max: { x: Math.max(lo.x, hi.x), y: Math.max(lo.y, hi.y) } };
  for (const item of items) {
    const [a, b] = item.points;
    if (!a) continue;
    const look = categoryLook(view, draftingCategoryId(categoryOf(item)));
    if (!look.visible) continue;
    // A tag on a beam, column or component that this plan doesn't draw stays off it. Other hosts (rooms, spaces, runs) and tags with no element keep their old drawing.
    if (hostsDrawn && item.shape === "tag" && item.tag) {
      const tagged = model.elements[item.tag.elementId];
      if (!planTagDrawn(tagged, hostsDrawn)) continue;
    }
    if (item.shape === "tag" && item.tag && explicitTagsHidden(view)) {
      const host = model.elements[item.tag.elementId];
      // Room and space name tags count as room labels; `explicit_tags` hides every other placed tag.
      if (!host || (host.kind !== "space" && host.kind !== "room")) continue;
    }
    const from = p.prims.length;
    drawItemInModel(p, item, a, b, ctx, window, model);
    let makeHalftone = look.halftone === true;
    // Preserve host-category / discipline halftone when a room/space or underlay element is tagged (so moving a halftoned room label stays halftoned).
    if (!makeHalftone && item.shape === "tag" && item.tag) {
      const host = model.elements[item.tag.elementId];
      if (host) {
        if (host.kind === "space" || host.kind === "room") {
          const roomLook = categoryLook(view, "rooms");
          if (roomLook.halftone === true || disciplineTone(view, host) === "halftone") makeHalftone = true;
        } else if (toneFor(model, view, host) === "halftone") {
          makeHalftone = true;
        }
      }
    }
    if (!makeHalftone) continue;
    for (let i = from; i < p.prims.length; i++) {
      const prim = p.prims[i];
      if (prim && !(prim.kind === "fill" && prim.grey >= 0.99)) {
        const wasUnclipped = p.unclipped?.has(prim) === true;
        const next = halftoned(prim);
        p.prims[i] = next;
        if (wasUnclipped) p.unclipped?.add(next);
      }
    }
  }
}

/** Associate all parts of the dimension with its drawing item and return the first appended index. */
function drawViewDimension(ctx: AnnotationDrawContext, item: DrawingItem): number {
  const startIdx = ctx.prims.length;
  drawDimension(ctx, item);
  for (let i = startIdx; i < ctx.prims.length; i++) {
    ctx.prims[i] = { ...ctx.prims[i]!, noteId: item.id };
  }
  return startIdx;
}

/** Mark primitives appended since `from` as annotation primitives exempt from the model crop clip path. */
function markAnnotationUnclipped(p: Painter, from: number): void {
  if (!p.unclipped) return;
  for (let i = from; i < p.prims.length; i++) {
    const prim = p.prims[i];
    if (prim) p.unclipped.add(prim);
  }
}

/** A drafting item's primitives in a halftoned category. */
function halftoned(prim: Primitive): Primitive {
  return prim.kind === "line" || prim.kind === "circle" || prim.kind === "fill" || prim.kind === "text" ? { ...prim, tone: "halftone" } : prim;
}

function drawItemInModel(p: Painter, item: DrawingItem, a: Vec2, b: Vec2 | undefined, ctx: AnnotationDrawContext, window: { min: Vec2; max: Vec2 }, model: ModelState): void {
  const drawnDetail: Primitive[] = [];
  if (drawDetailItem({ unitSystem: unitSystemOf(model), toPaper: p.toPaper, scale: p.scale, prims: drawnDetail }, item)) {
    for (const prim of drawnDetail) {
      if (prim.kind === "line") {
        const clipped = clipSegment(prim.a, prim.b, window.min, window.max);
        if (clipped) p.prims.push({ ...prim, a: clipped[0], b: clipped[1] });
      } else if (prim.kind === "fill") {
        const clipped = clipPolyToWindow(prim.points, window.min, window.max);
        if (clipped.length >= 3) p.prims.push({ ...prim, points: clipped });
      } else if (prim.kind === "circle") {
        if (prim.at.x + prim.r >= window.min.x && prim.at.x - prim.r <= window.max.x && prim.at.y + prim.r >= window.min.y && prim.at.y - prim.r <= window.max.y) {
          p.prims.push(prim);
        }
      } else if (prim.kind === "rect") {
        if (prim.at.x + prim.size.x >= window.min.x && prim.at.x <= window.max.x && prim.at.y + prim.size.y >= window.min.y && prim.at.y <= window.max.y) {
          p.prims.push(prim);
        }
      } else if (prim.kind === "text") {
        if (prim.at.x >= window.min.x && prim.at.x <= window.max.x && prim.at.y >= window.min.y && prim.at.y <= window.max.y) {
          p.prims.push(prim);
        }
      } else {
        p.prims.push(prim);
      }
    }
    return;
  }
  if (item.shape === "dimension" && item.dim) {
    const startIdx = drawViewDimension(ctx, item);
    markAnnotationUnclipped(p, startIdx);
    return;
  }
  const annotCrop = ctx.view?.props?.annotationCrop;
  const cropEnabled = ctx.view?.props?.cropView !== false;
  switch (item.shape) {
    case "text": {
      // Plans/sections require the whole note box inside the annotation crop window when annotation crop is active.
      // When annotationCrop is explicitly false, explicit annotations are not cropped by noteMin/noteMax.
      // Detail views keep notes whose box or leader target intersects the view window so callouts beside tight geometry crops never vanish on exit.
      const lo = p.toPaper({ x: p.noteMin.x, y: p.noteMax.y });
      const hi = p.toPaper({ x: p.noteMax.x, y: p.noteMin.y });
      const inBox = (pt: Vec2) => pt.x >= lo.x - 1e-6 && pt.x <= hi.x + 1e-6 && pt.y >= lo.y - 1e-6 && pt.y <= hi.y + 1e-6;
      const fits =
        !cropEnabled || annotCrop === false
          ? () => true
          : ctx.view?.viewType === "detail"
            ? (corners: readonly Vec2[]) => {
                let minX = Infinity;
                let minY = Infinity;
                let maxX = -Infinity;
                let maxY = -Infinity;
                for (const c of corners) {
                  if (c.x < minX) minX = c.x;
                  if (c.y < minY) minY = c.y;
                  if (c.x > maxX) maxX = c.x;
                  if (c.y > maxY) maxY = c.y;
                }
                if (maxX >= lo.x - 1e-6 && minX <= hi.x + 1e-6 && maxY >= lo.y - 1e-6 && minY <= hi.y + 1e-6) return true;
                const leaders = [...(item.note?.leader ? [item.note.leader] : []), ...(item.note?.leaders ?? [])];
                return leaders.some((l) => inBox(p.toPaper(l.to)) || (l.elbow !== undefined && inBox(p.toPaper(l.elbow))));
              }
            : (corners: readonly Vec2[]) => corners.every(inBox);
      const startIdx = p.prims.length;
      const drawn = noteDrawing(item, p.toPaper, fits, unitSystemOf(model));
      if (!drawn) break;
      p.blocks.push(drawn.block);
      for (const pr of drawn.primitives) p.prims.push(pr);
      markAnnotationUnclipped(p, startIdx);
      break;
    }
    case "line":
      if (b) lineIn(p, a, b, item.lineStyle?.weight ?? "medium", item.lineStyle?.tone ?? "ink", item.lineStyle?.pattern ? PATTERN_DASH[item.lineStyle.pattern] : undefined);
      break;
    case "rect":
      if (b) polygonIn(p, [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], item.lineStyle?.weight ?? "medium", item.lineStyle?.tone ?? "ink", item.lineStyle?.pattern ? PATTERN_DASH[item.lineStyle.pattern] : undefined);
      break;
    case "dimension":
      if (b) {
        const startIdx = p.prims.length;
        drawLinearDimension(p, a, b, 300, "ink", unitSystemOf(model));
        markAnnotationUnclipped(p, startIdx);
      }
      break;
    case "cloud":
      if (b) {
        for (const seg of revisionCloud(p.toPaper(a), p.toPaper(b))) {
          const clipped = clipSegment(seg[0], seg[1], window.min, window.max);
          if (clipped) p.prims.push({ kind: "line", a: clipped[0], b: clipped[1], pen: "medium" });
        }
      }
      break;
    case "tag": {
      if (cropEnabled && annotCrop === true && !inside(p, a)) break;
      const startIdx = p.prims.length;
      drawTag(ctx, item);
      markAnnotationUnclipped(p, startIdx);
      break;
    }
    case "callout": {
      const startIdx = p.prims.length;
      drawCallout(model, item, p.toPaper, p.prims);
      markAnnotationUnclipped(p, startIdx);
      break;
    }
  }
}

// ── Viewports and sheets ─────────────────────────────────────────────────────

/** True when a paper-space primitive extends outside `region`'s rectangular bounds (so hard SVG/PDF clipping is needed). */
function primitiveExceedsRegion(prim: Primitive, region: SheetClipRegion): boolean {
  const eps = 0.05;
  const x0 = region.min.x - eps;
  const y0 = region.min.y - eps;
  const x1 = region.max.x + eps;
  const y1 = region.max.y + eps;
  const outPt = (q: Vec2): boolean => q.x < x0 || q.x > x1 || q.y < y0 || q.y > y1;
  switch (prim.kind) {
    case "line":
      return outPt(prim.a) || outPt(prim.b);
    case "circle":
      return prim.at.x - prim.r < x0 || prim.at.x + prim.r > x1 || prim.at.y - prim.r < y0 || prim.at.y + prim.r > y1;
    case "fill":
    case "stroke":
      return prim.points.some(outPt);
    case "rect":
      return prim.at.x < x0 || prim.at.x + prim.size.x > x1 || prim.at.y < y0 || prim.at.y + prim.size.y > y1;
    case "text":
      return false;
  }
}

/**
 * Draw one view into a frame on paper. Linked-model backgrounds (a plan cut
 * or a section cut of the linked IFC, in the view's drawing frame) print
 * first, screened unless the view turns halftone off; then fills and poche;
 * then the view's linework and annotations.
 */
function modelClipRegionFor(p: Painter, frame: ViewFrame): SheetClipRegion {
  if (p.clipPoly && p.clipPoly.length >= 3) {
    const polygon = p.clipPoly.map(p.toPaper);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const q of polygon) {
      if (q.x < minX) minX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.x > maxX) maxX = q.x;
      if (q.y > maxY) maxY = q.y;
    }
    return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY }, polygon };
  }
  if (frame.rotationDeg) {
    const corners = [p.min, { x: p.max.x, y: p.min.y }, p.max, { x: p.min.x, y: p.max.y }].map(p.toPaper);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const q of corners) {
      if (q.x < minX) minX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.x > maxX) maxX = q.x;
      if (q.y > maxY) maxY = q.y;
    }
    return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY }, polygon: corners };
  }
  const c0 = p.toPaper(p.min);
  const c1 = p.toPaper(p.max);
  return {
    min: { x: Math.min(c0.x, c1.x), y: Math.min(c0.y, c1.y) },
    max: { x: Math.max(c0.x, c1.x), y: Math.max(c0.y, c1.y) },
  };
}

export function drawView(
  prims: Primitive[],
  tags: TagPlacement[],
  model: ModelState,
  rawView: ViewElement,
  frame: ViewFrame,
  backgrounds: readonly SheetReference[] = [],
  blocks: TextBlock[] = [],
  clipRegions?: Record<string, SheetClipRegion>,
  linked3d: readonly LinkedSurfaceSource[] = [],
  images?: SheetImage[],
): void {
  const view = resolveViewElement(model.elements, rawView);
  // A print carries the linked elements its dimensions name: they resolve from those, not only the page's loaded links.
  withLinkedReferenceModels(linkedAnchorModelsOf(backgrounds), () => drawViewBody(prims, tags, model, view, frame, backgrounds, blocks, clipRegions, linked3d, images));
}

/** Paper mm the site imagery credit line sits in from the crop's lower-left corner. */
const SITE_IMAGERY_CREDIT_INSET_MM = 1.5;
/** Default screening of a plan's site aerial (`ViewSiteImagery.opacityPct`). */
const SITE_IMAGERY_DEFAULT_OPACITY_PCT = 60;

function imageMimeOf(uri: string): SheetImage["mime"] {
  const data = /^data:(image\/[a-z+]+)[;,]/i.exec(uri);
  if (data) return data[1]!.toLowerCase() === "image/png" ? "image/png" : "image/jpeg";
  return /\.png(?:$|[?#])/i.test(uri) ? "image/png" : "image/jpeg";
}

/**
 * A floor plan that switches on `siteImagery` draws the site's aerial under
 * its linework: placed by the drape's plan corners, turned with the view,
 * cut to the view's crop, screened by its opacity and, as a halftone, greyed.
 * The picture's credit prints at the crop's lower-left, as a site plan's does.
 */
function drawSiteImagery(model: ModelState, view: ViewElement, p: Painter, frame: ViewFrame, images: SheetImage[]): void {
  const shown = view.props?.siteImagery;
  if (!shown?.show) return;
  const drape = siteOf(model).visualContext?.imageryDrape;
  if (!drape) return;
  const b = drape.boundsMm;
  if (!(b.maxX > b.minX && b.maxY > b.minY)) return;
  const corners = siteImageryCorners(drape);
  const tl = p.toPaper(corners.tl);
  const tr = p.toPaper(corners.tr);
  const bl = p.toPaper(corners.bl);
  const br = p.toPaper(corners.br);
  const region = modelClipRegionFor(p, frame);
  const clip = region.polygon ?? [region.min, { x: region.max.x, y: region.min.y }, region.max, { x: region.min.x, y: region.max.y }];
  const xs = [tl.x, tr.x, bl.x, br.x];
  const ys = [tl.y, tr.y, bl.y, br.y];
  const at = { x: Math.min(...xs), y: Math.min(...ys) };
  const size = { x: Math.max(...xs) - at.x, y: Math.max(...ys) - at.y };
  // Off the crop entirely: nothing to draw.
  if (at.x > region.max.x || at.y > region.max.y || at.x + size.x < region.min.x || at.y + size.y < region.min.y) return;
  const opacity = Math.max(0.1, Math.min(1, ((shown.opacityPct ?? SITE_IMAGERY_DEFAULT_OPACITY_PCT) / 100) * (drape.opacity ?? 1)));
  const square = Math.abs(tl.y - tr.y) < 1e-6 && Math.abs(tl.x - bl.x) < 1e-6 && tr.x > tl.x && bl.y > tl.y;
  images.push({
    itemId: `site-imagery:${view.id}`,
    fileId: `site-imagery:${view.id}`,
    name: drape.attribution ?? "Site aerial",
    mime: imageMimeOf(drape.uri),
    uri: drape.uri,
    at,
    size,
    ...(square ? {} : { corners: { tl, tr, bl } }),
    clip,
    ...(opacity < 0.999 ? { opacity: Math.round(opacity * 1000) / 1000 } : {}),
    ...(shown.halftone ? { grayscale: true } : {}),
  });
  const credit = [drape.attribution, drape.capturedOn && !drape.attribution?.includes(drape.capturedOn) ? drape.capturedOn : undefined].filter(Boolean).join(", ");
  if (credit) {
    p.prims.push({
      kind: "text",
      at: { x: region.min.x + SITE_IMAGERY_CREDIT_INSET_MM, y: region.max.y - SITE_IMAGERY_CREDIT_INSET_MM },
      text: `Imagery: ${credit}`,
      size: 1.6,
      anchor: "start",
      // Paper-white behind it so the credit reads over a dark photo.
      mask: true,
    });
  }
}

function drawViewBody(
  prims: Primitive[],
  tags: TagPlacement[],
  model: ModelState,
  view: ViewElement,
  frame: ViewFrame,
  backgrounds: readonly SheetReference[],
  blocks: TextBlock[],
  clipRegions?: Record<string, SheetClipRegion>,
  linked3d: readonly LinkedSurfaceSource[] = [],
  images?: SheetImage[],
): void {
  const body: Primitive[] = [];
  const fills: Primitive[] = [];
  const planJunctions: Vec2[] = [];
  const unclipped = new Set<Primitive>();
  const p = painter(body, fills, tags, frame, view, viewCropAndWindow(model, view).crop, blocks, unclipped);
  const display = displayOf(model, view);
  const shouldClipModel =
    clipRegions !== undefined &&
    view.props?.cropView !== false &&
    (view.viewType === "floor_plan" ||
      view.viewType === "ceiling_plan" ||
      view.viewType === "section" ||
      view.viewType === "elevation" ||
      view.viewType === "three_d" ||
      (view.viewType === "detail" && !view.props?.diagram));
  const clipId = shouldClipModel ? `vp-${Object.keys(clipRegions).length + 1}` : undefined;
  const clipRegion = clipId ? modelClipRegionFor(p, frame) : undefined;
  const refStart = prims.length;
  if (view.viewType === "floor_plan" || view.viewType === "ceiling_plan" || view.viewType === "section" || view.viewType === "elevation") {
    const refs = backgrounds.flatMap((r) => applyReferenceDisplayForView(r, resolveReferenceDisplay(view.props?.references?.[r.plan.id], "drawing", "architecture"), view));
    if (refs.length > 0) drawReferenceLayers(prims, refs, p.min, p.max, p.toPaper);
  }
  const refEnd = prims.length;
  let modelBodyEnd = 0;
  switch (view.viewType) {
    case "floor_plan":
    case "ceiling_plan": {
      if (images && view.viewType === "floor_plan") drawSiteImagery(model, view, p, frame, images);
      const shownParts = new Map<string, PartInstance>();
      const takenPartBoxes = new PartLabelIndex(frame.scale);
      const firstPartIdx = drawPlan(model, view, p, frame, display, shownParts, takenPartBoxes, planJunctions);
      drawPlanConnections(model, view, p, display, shownParts, takenPartBoxes, firstPartIdx);
      modelBodyEnd = body.length;
      const { bounds: clipBounds, annotationPad } = planReferenceClip(view, p, frame.scale);
      const marksStart = p.prims.length;
      for (const refView of planReferenceViews(model, view)) {
        if (refView.viewType === "elevation") drawElevationMark(model, refView, p.toPaper, p.prims, clipBounds);
        else drawSectionMark(model, refView, p.toPaper, p.prims, clipBounds);
      }
      if (annotationPad > 0 || view.props?.annotationCrop === false) {
        markAnnotationUnclipped(p, marksStart);
      }
      break;
    }
    case "section":
    case "elevation":
      drawSection(model, view, p, display);
      modelBodyEnd = body.length;
      break;
    case "three_d":
      // A saved 3D view's own notes, tags and dimensions print with it, cut at its window like its model.
      if (view.props?.camera3d) drawView3dAnnotations(p, model, view, drawCamera3d(model, view, p, display, linked3d));
      else drawIso(model, view, p, display);
      modelBodyEnd = body.length;
      break;
    case "detail":
      drawItemsInModel(p, viewContentItems(model, view), model, view);
      modelBodyEnd = body.length;
      break;
    case "schedule":
      drawScheduleView(body, model, view.props, { x: frame.center.x - frame.size.x / 2, y: frame.center.y - frame.size.y / 2 });
      modelBodyEnd = body.length;
      break;
    case "profile":
      if (view.props?.profile) body.push(...drawProfileView({ ...view.props.profile, stationStyle: profileStationStyle(unitSystemOf(model)) }, frame));
      modelBodyEnd = body.length;
      break;
  }
  // Plans, sections and elevations carry their own notes, dimensions and tags, drawn over the model at paper size.
  if (view.viewType === "floor_plan" || view.viewType === "ceiling_plan" || view.viewType === "section" || view.viewType === "elevation") {
    const items = documentIndex(model).itemsByOwner.get(view.id) ?? [];
    if (items.length > 0) drawItemsInModel(p, items, model, view, view.viewType === "floor_plan" || view.viewType === "ceiling_plan" ? tagHostsDrawn(model, view) : null);
  }
  if (clipId && clipRegions && clipRegion) {
    let needsClip = Boolean(clipRegion.polygon);
    if (!needsClip) {
      for (let i = refStart; i < refEnd && !needsClip; i++) {
        if (primitiveExceedsRegion(prims[i]!, clipRegion)) needsClip = true;
      }
      for (let i = 0; i < fills.length && !needsClip; i++) {
        if (!unclipped.has(fills[i]!) && primitiveExceedsRegion(fills[i]!, clipRegion)) needsClip = true;
      }
      for (let i = 0; i < modelBodyEnd && !needsClip; i++) {
        const prim = body[i]!;
        if (!unclipped.has(prim) && prim.kind !== "text" && primitiveExceedsRegion(prim, clipRegion)) needsClip = true;
      }
    }
    if (needsClip) {
      clipRegions[clipId] = clipRegion;
      for (let i = refStart; i < refEnd; i++) {
        prims[i] = { ...prims[i]!, clipId };
      }
      for (let i = 0; i < fills.length; i++) {
        if (!unclipped.has(fills[i]!)) fills[i] = { ...fills[i]!, clipId };
      }
      for (let i = 0; i < modelBodyEnd; i++) {
        const prim = body[i]!;
        if (!unclipped.has(prim) && prim.kind !== "text") body[i] = { ...prim, clipId };
      }
    }
  }
  const finalBody =
    view.viewType === "floor_plan" || view.viewType === "ceiling_plan"
      ? breakPlanLineCrossings(body, DEFAULT_PLAN_CROSSING_GAP_MM, { junctions: planJunctions })
      : body;
  for (const f of fills) prims.push(f);
  for (const b of finalBody) prims.push(b);
}

/** A viewport's frame: the view's crop window at the viewport's scale, centred where the viewport sits. */
export function frameForViewport(model: ModelState, vp: Viewport, view: ViewElement): ViewFrame {
  const { window } = viewCropAndWindow(model, view);
  const frame: ViewFrame =
    view.viewType === "schedule" || view.props?.diagram
      ? contentFrame(vp, viewportAnchorSize(vp, view), window, view.viewType === "schedule")
      : turnedFrame(vp.center, window, vp.scale, viewRotationDeg(siteOf(model), view));
  return frameOnPaper(model, vp, frame);
}

/** A schedule's or live diagram's frame: it grows down and right from where its top-left corner sits. */
function contentFrame(vp: Viewport, anchor: Vec2, window: Rect, isSchedule: boolean): ViewFrame {
  // Rows (or equipment) added since it was placed grow it down and right from where its top-left corner sits.
  const size = { x: window.max.x - window.min.x, y: window.max.y - window.min.y };
  const topLeft = { x: vp.center.x - anchor.x / 2, y: vp.center.y - anchor.y / 2 };
  const modelCenter = isSchedule ? { x: size.x / 2, y: -size.y / 2 } : { x: (window.min.x + window.max.x) / 2, y: (window.min.y + window.max.y) / 2 };
  return { center: { x: topLeft.x + size.x / 2, y: topLeft.y + size.y / 2 }, size, scale: 1, modelCenter };
}

/**
 * A frame that misses the paper entirely draws nothing, so the sheet exports
 * blank (finding f668fe10: a live diagram placed at 120 x 96 in on a 36 x 24
 * in sheet whose content later shrank, leaving its top-left anchor far off the
 * paper). Pull such a frame back until it shows — the drawing moves with it —
 * and let the sheet lint flag the viewport for repair. A frame that overlaps
 * the paper even partly stays exactly where it was placed.
 */
function frameOnPaper(model: ModelState, vp: Viewport, frame: ViewFrame): ViewFrame {
  const sheet = model.elements[vp.sheetId];
  if (sheet?.kind !== "sheet") return frame;
  const paper = sheetPaper(sheet);
  const axis = (center: number, span: number, spanOfPaper: number): number => {
    if (center + span / 2 > 0 && center - span / 2 < spanOfPaper) return center;
    const lo = Math.min(span / 2, spanOfPaper - span / 2);
    const hi = Math.max(span / 2, spanOfPaper - span / 2);
    return Math.min(Math.max(center, lo), hi);
  };
  const center = { x: axis(frame.center.x, frame.size.x, paper.x), y: axis(frame.center.y, frame.size.y, paper.y) };
  // A fitted plan's blank margin can run off the left edge while all the
  // geometry fits. Keep its title readable without moving the drawing or
  // suppressing the frame overhang warning. Authored offsets take precedence.
  const left = center.x - frame.size.x / 2;
  if (left < 0) return { ...frame, center, defaultTitleOffsetMm: { x: sheetDrawingArea(sheet).min.x - left, y: 0 } };
  return center.x === frame.center.x && center.y === frame.center.y ? frame : { ...frame, center };
}

/** Paper size for a sheet's title block. */
export function sheetPaper(sheet: Sheet): Vec2 {
  return sheetPaperSize(sheet);
}

/** Viewports on a sheet in the order the sheet lists their views (that order numbers them). */
export function sheetViewports(model: ModelState, sheet: Sheet): Array<{ viewport: Viewport; view: ViewElement; number: number }> {
  const vps = documentIndex(model).viewportsBySheet.get(sheet.id) ?? [];
  const out: Array<{ viewport: Viewport; view: ViewElement; number: number }> = [];
  for (const vp of vps) {
    const view = model.elements[vp.viewId];
    if (view?.kind === "view" && !view.deleted) out.push({ viewport: vp, view, number: 0 });
  }
  out.sort((a, b) => sheet.viewIds.indexOf(a.view.id) - sheet.viewIds.indexOf(b.view.id));
  return out.map((entry, i) => ({ ...entry, number: i + 1 }));
}

/** Viewports on a sheet whose printed frame runs past its drawing area (a live diagram or schedule that grew, a frame too big for the sheet), in sheet order. */
export function sheetViewportOverhangs(model: ModelState, sheetId: string): ViewportOverhang[] {
  const sheet = model.elements[sheetId];
  if (sheet?.kind !== "sheet" || sheet.deleted) return [];
  const out: ViewportOverhang[] = [];
  for (const { viewport, view } of sheetViewports(model, sheet)) {
    const frame = frameForViewport(model, viewport, view);
    const found = frameOverhang(sheet, view, viewport.id, { x: frame.center.x - frame.size.x / 2, y: frame.center.y - frame.size.y / 2 }, frame.size, unitSystemOf(model));
    if (found) out.push(found);
  }
  return out;
}

/** Two viewports on one sheet whose printed frames overlap: what one prints lands on the other. */
export interface ViewportOverlap {
  readonly sheetId: string;
  readonly viewportIds: readonly [string, string];
  readonly viewIds: readonly [string, string];
  /** The shared rectangle, paper mm. */
  readonly box: { readonly min: Vec2; readonly max: Vec2 };
  readonly message: string;
}

/**
 * Viewports on a sheet whose printed frames overlap by more than the drawing-area tolerance both ways (in sheet
 * order). A frame is what prints: a schedule's includes its title, headings, rows, group and grand totals and its
 * footer notes, as it grows from its top-left corner. Pairwise over one sheet's viewports.
 */
export function sheetViewportOverlaps(model: ModelState, sheetId: string): ViewportOverlap[] {
  const sheet = model.elements[sheetId];
  if (sheet?.kind !== "sheet" || sheet.deleted) return [];
  const units = unitSystemOf(model);
  const boxes = sheetViewports(model, sheet).map(({ viewport, view }) => {
    const f = frameForViewport(model, viewport, view);
    return { viewport, view, min: { x: f.center.x - f.size.x / 2, y: f.center.y - f.size.y / 2 }, max: { x: f.center.x + f.size.x / 2, y: f.center.y + f.size.y / 2 } };
  });
  const out: ViewportOverlap[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const min = { x: Math.max(a.min.x, b.min.x), y: Math.max(a.min.y, b.min.y) };
      const max = { x: Math.min(a.max.x, b.max.x), y: Math.min(a.max.y, b.max.y) };
      if (max.x - min.x <= OVERHANG_TOLERANCE_MM || max.y - min.y <= OVERHANG_TOLERANCE_MM) continue;
      out.push({
        sheetId,
        viewportIds: [a.viewport.id, b.viewport.id],
        viewIds: [a.view.id, b.view.id],
        box: { min, max },
        message: `Viewports "${a.view.name}" and "${b.view.name}" on sheet ${sheet.number} overlap by ${paperSizeText(max.x - min.x, max.y - min.y, units)}, so what one prints lands on the other. Move one of them, or resize it.`,
      });
    }
  }
  return out;
}

/**
 * What a printed sheet depends on: the sheet, its viewports, its views and
 * their drawing items, and the model elements on the levels its views show
 * (every model element when a placed view has no level). Print and issue check
 * only these for unsaved edits.
 */
export function sheetDependsOn(
  model: ModelState,
  sheetId: string,
  opts?: { readonly includeMarkups?: boolean },
): (elementId: string, el: BimElement | undefined) => boolean {
  const includeMarkups = opts?.includeMarkups ?? true;
  const sheet = model.elements[sheetId];
  if (!sheet || sheet.kind !== "sheet") return () => false;
  const index = documentIndex(model);
  const owned = new Set<string>([sheet.id]);
  const levels = new Set<string>();
  const drawnPlanViews: ViewElement[] = [];
  let allLevels = false;
  let allDisciplines = false;
  let sheetList = false;
  // Callouts read the sheet their view is on: moving that view or renumbering its sheet reprints this one.
  const referenced = new Set<string>();
  for (const { viewport, view } of sheetViewports(model, sheet)) {
    owned.add(viewport.id);
    owned.add(view.id);
    for (const item of index.itemsByOwner.get(view.id) ?? []) {
      owned.add(item.id);
      if (item.callout) referenced.add(item.callout.viewId);
    }
    for (const refView of planReferenceViews(model, view)) referenced.add(refView.id);
    const backRef = referencingSheet(model, view);
    if (backRef) referenced.add(backRef.sourceViewId);
    // Track any incoming callout targeting this view so adding, deleting, or retargeting it invalidates the title bubble.
    for (const items of index.itemsByOwner.values()) {
      for (const item of items) {
        if (!item.deleted && item.shape === "callout" && item.callout?.viewId === view.id) {
          owned.add(item.id);
          referenced.add(item.ownerId);
        }
      }
    }
    if (view.props?.diagram) {
      // A live diagram is drawn from the whole model's connection graph.
      allLevels = true;
      allDisciplines = true;
      continue;
    }
    if (view.viewType === "detail" || view.viewType === "profile") continue;
    if (view.viewType === "schedule") {
      // A schedule lists elements on every level (or every sheet).
      if (view.props?.schedule?.category === "sheet_list") sheetList = true;
      else {
        allLevels = true;
        allDisciplines = true;
      }
      continue;
    }
    if (view.viewType === "floor_plan" || view.viewType === "ceiling_plan") {
      const drawnView = resolveViewElement(model.elements, view);
      if (drawnView.props?.discipline) drawnPlanViews.push(drawnView);
      else allDisciplines = true;
    } else {
      allDisciplines = true;
    }
    const names = viewLevelNames(model, view.props?.level, view.props?.levelElevationMm);
    if (names) for (const n of names) levels.add(n);
    else allLevels = true;
  }
  for (const item of index.itemsByOwner.get(sheet.id) ?? []) {
    owned.add(item.id);
    // A block reads the distribution it summarises (its subtree only, never the model); a live legend reads the whole model.
    if (item.shape === "field_block" && item.block) {
      if (item.block.table?.kind === "legend") {
        allLevels = true;
        allDisciplines = true;
      }
      for (const id of renderFieldBlock(model, item.block).dependsOn) owned.add(id);
    }
  }
  if (includeMarkups) {
    for (const m of index.markupsBySheet.get(sheet.id) ?? []) owned.add(m.id);
  }
  return (elementId, el) => {
    if (!includeMarkups && el?.kind === "drawing_item" && el.shape === "markup") return false;
    if (owned.has(elementId)) return true;
    if (!el) return false;
    // Something new drawn on this sheet or in one of its views, or an incoming callout pointing at one of its views.
    if (el.kind === "drawing_item") return owned.has(el.ownerId) || (el.shape === "callout" && !!el.callout?.viewId && owned.has(el.callout.viewId));
    if (el.kind === "viewport") return owned.has(el.sheetId) || referenced.has(el.viewId);
    if (el.kind === "sheet") return sheetList || referenced.size > 0;
    if (el.kind === "view") return referenced.has(elementId);
    // Circuit lines and home-run tags draw from links; typicals' copies from their group; vector underlays from CAD/PDF links.
    if (el.kind === "service_link" || el.kind === "organization" || el.kind === "drawing_underlay") return true;
    // A plan's site aerial and its turn to true north come from the site element.
    if (el.kind === "site") return true;
    if (!(allLevels || levels.has((el.partition ?? DEFAULT_PARTITION).level))) return false;
    // Another discipline's runs are skipped by `leftOutOfDisciplineView`, so editing them
    // must not invalidate this sheet's cached scene or trigger PrintedPdfLayer rebuilds.
    if (
      !allDisciplines &&
      drawnPlanViews.length > 0 &&
      (el.kind === "run_segment" || el.kind === "run_fitting") &&
      drawnPlanViews.every((v) => leftOutOfDisciplineView(v, el))
    ) {
      return false;
    }
    return true;
  };
}

// ── Printable sheet base-scene cache (carried across non-printing / unrelated revisions) ──

// A refreshed link can keep its model and link IDs while every bound changes.
// Key by the immutable source snapshot without keeping its geometry alive.
const linked3dKeys = new WeakMap<readonly LinkedSurfaceSource[], symbol>();
function linked3dKey(sources: readonly LinkedSurfaceSource[] | undefined): symbol | undefined {
  if (!sources?.length) return undefined;
  let key = linked3dKeys.get(sources);
  if (!key) {
    key = Symbol();
    linked3dKeys.set(sources, key);
  }
  return key;
}

interface SheetBaseCacheEntry {
  readonly linked3dKey: symbol | undefined;
  readonly sheetId: string;
  readonly modelId: string;
  readonly projectName: string;
  readonly projectNumber: string | undefined;
  readonly firmName: string | undefined;
  readonly backgrounds: ViewBackgrounds | undefined;
  readonly frozenBlocks: FrozenBlocks | undefined;
  connections: ModelState["connections"];
  readonly settings: ModelState["settings"];
  readonly categories: CategoryRegistry;
  readonly packs: PackSet;
  readonly dependsOn: (elementId: string, el: BimElement | undefined) => boolean;
  readonly scene: SheetScene;
}

/** Max cached printable base scenes kept per revision map (LRU) and option variants per sheet. */
const MAX_SHEET_BASE_SHEETS = 8;
const MAX_SHEET_BASE_VARIANTS = 2;

const sheetBaseCache = new WeakMap<Readonly<Record<string, BimElement>>, Map<string, SheetBaseCacheEntry[]>>();
let sheetBaseBuildCount = 0;
let sheetBaseHitCount = 0;

/** Diagnostic counters for `buildSheetBaseScene` (used by tests and the performance gate). */
export function sheetBaseSceneStats(): { readonly builds: number; readonly hits: number } {
  return { builds: sheetBaseBuildCount, hits: sheetBaseHitCount };
}

function isNonPrintingMarkupRecord(el: BimElement | undefined): boolean {
  return el === undefined || (el.kind === "drawing_item" && el.shape === "markup");
}

const GLOBAL_SHEET_REBUILD_KINDS: ReadonlySet<string> = new Set([
  "level",
  "part_type",
  "element_type",
  "mep_system",
  "site",
  "organization",
  "service_link",
  "drawing_underlay",
  "view_template",
]);

function connectionTouchesSheet(
  c: ModelState["connections"][number],
  elements: Readonly<Record<string, BimElement>>,
  dependsOn: (elementId: string, el: BimElement | undefined) => boolean,
): boolean {
  return dependsOn(c.a.elementId, elements[c.a.elementId]) || dependsOn(c.b.elementId, elements[c.b.elementId]);
}

/**
 * True when every connection added or removed between `prev` and `next` touches
 * only elements outside this sheet's dependency set (e.g. another level or
 * another discipline's excluded runs). Prevents unrelated routing edits from
 * busting cached sheet base scenes and PrintedPdfLayer bitmaps.
 */
function connectionsUnchangedForSheet(
  prev: ModelState["connections"],
  next: ModelState["connections"],
  elements: Readonly<Record<string, BimElement>>,
  dependsOn: (elementId: string, el: BimElement | undefined) => boolean,
): boolean {
  if (prev === next) return true;
  if (next.length >= prev.length) {
    let prefixSame = true;
    for (let i = 0; i < prev.length; i++) {
      if (prev[i] !== next[i]) {
        prefixSame = false;
        break;
      }
    }
    if (prefixSame) {
      for (let i = prev.length; i < next.length; i++) {
        if (connectionTouchesSheet(next[i]!, elements, dependsOn)) return false;
      }
      return true;
    }
  }
  const prevSet = new Set(prev);
  const nextSet = new Set(next);
  for (let i = 0; i < prev.length; i++) {
    const c = prev[i]!;
    if (!nextSet.has(c) && connectionTouchesSheet(c, elements, dependsOn)) return false;
  }
  for (let i = 0; i < next.length; i++) {
    const c = next[i]!;
    if (!prevSet.has(c) && connectionTouchesSheet(c, elements, dependsOn)) return false;
  }
  return true;
}

function backgroundsEqual(a: ViewBackgrounds | undefined, b: ViewBackgrounds | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i]!;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

registerRevisionCarry("drawing.sheet-base-scene", (from, to, changedIds) => {
  const prev = sheetBaseCache.get(from);
  if (!prev || prev.size === 0 || sheetBaseCache.has(to)) return;
  if (changedIds.length === 0) {
    sheetBaseCache.set(to, new Map(prev));
    return;
  }
  // Fast path: edits touching only non-printing review markups never invalidate any printable sheet base scene.
  let markupsOnly = true;
  for (let i = 0; i < changedIds.length; i++) {
    const id = changedIds[i]!;
    if (!isNonPrintingMarkupRecord(from[id]) || !isNonPrintingMarkupRecord(to[id])) {
      markupsOnly = false;
      break;
    }
  }
  if (markupsOnly) {
    sheetBaseCache.set(to, new Map(prev));
    return;
  }
  // If any global/model-wide record changed, drop cached sheet base scenes conservatively.
  for (let i = 0; i < changedIds.length; i++) {
    const id = changedIds[i]!;
    const a = from[id];
    const b = to[id];
    if ((a && GLOBAL_SHEET_REBUILD_KINDS.has(a.kind)) || (b && GLOBAL_SHEET_REBUILD_KINDS.has(b.kind))) {
      return;
    }
  }
  const carried = new Map<string, SheetBaseCacheEntry[]>();
  for (const [sheetId, entries] of prev) {
    const kept: SheetBaseCacheEntry[] = [];
    for (let j = 0; j < entries.length; j++) {
      const entry = entries[j]!;
      let dirty = false;
      for (let i = 0; i < changedIds.length; i++) {
        const id = changedIds[i]!;
        if (entry.dependsOn(id, from[id]) || entry.dependsOn(id, to[id])) {
          dirty = true;
          break;
        }
      }
      if (!dirty) kept.push(entry);
    }
    if (kept.length > 0) carried.set(sheetId, kept);
  }
  if (carried.size > 0) sheetBaseCache.set(to, carried);
});

/** Collect review markup overlay primitives for one sheet, independent of printable CAD/BIM linework. */
export function sheetMarkupPrimitives(
  model: ModelState,
  sheetId: string,
  opts: { readonly includeResolved?: boolean; readonly base?: SheetScene } = {},
): Primitive[] {
  const out: Primitive[] = [];
  const items = documentIndex(model).markupsBySheet.get(sheetId) ?? [];
  if (items.length === 0) return out;
  const sheet = model.elements[sheetId];
  // One label layout for the whole sheet, so every writer of this scene prints the same note in the same place.
  const labelByItem = new Map<string, MarkupLabel>();
  if (sheet?.kind === "sheet") {
    for (const label of layoutMarkupLabels(items, sheetPaper(sheet), opts)) {
      const anchor = label.markupIds?.[0];
      if (anchor) labelByItem.set(anchor, label);
    }
  }
  for (const item of items) {
    out.push(...markupToPrimitives(item, { includeResolved: opts.includeResolved, label: labelByItem.get(item.id) }));
  }
  return out;
}

function buildPrintableSheetSceneUncached(model: ModelState, sheetId: string, opts: SheetDrawOptions): SheetScene {
  const stored = model.elements[sheetId];
  if (!stored || stored.kind !== "sheet" || stored.deleted) throw new Error(`Sheet ${sheetId} does not exist`);
  // The title block prints the project's facts where the sheet states none (`project-parameters.ts`).
  const sheet = withSheetFieldValues(model, stored);
  const paper = sheetPaper(sheet);
  const prims: Primitive[] = [];
  const tags: TagPlacement[] = [];
  const blocks: TextBlock[] = [];
  /** Pictures: plan site aerials (drawn with their viewports), then pictures placed on the sheet. */
  const images: SheetImage[] = [];
  const row = sheet.props?.titleBlockRow;
  // A library title block draws its own border (binding margin on the left) with its strip.
  if (!row) prims.push({ kind: "rect", at: { x: 12.7, y: 12.7 }, size: { x: paper.x - 25.4, y: paper.y - 25.4 }, pen: "heavy" });

  const viewportObstacles: SheetObstacleRect[] = [];
  const clipRegions: Record<string, SheetClipRegion> = {};
  for (const { viewport, view, number } of sheetViewports(model, sheet)) {
    const frame = frameForViewport(model, viewport, view);
    viewportObstacles.push({
      minX: frame.center.x - frame.size.x / 2,
      minY: frame.center.y - frame.size.y / 2,
      maxX: frame.center.x + frame.size.x / 2,
      maxY: frame.center.y + frame.size.y / 2,
    });
    drawView(prims, tags, model, view, frame, opts.backgrounds?.[view.id] ?? [], blocks, clipRegions, opts.linked3d ?? [], images);
    // A schedule carries its own title row.
    if (view.viewType === "schedule") continue;
    const shown = viewportTitleShows(viewport.title);
    const scaleText =
      view.viewType === "three_d"
        ? view.props?.camera3d
          ? "3D VIEW, NOT TO SCALE"
          : "NOT TO SCALE (ISOMETRIC)"
        : view.viewType === "profile" && view.props?.profile
          ? `SCALE: ${dualScaleLabel(view.props.profile.horizontalScale, view.props.profile.verticalScale, unitSystemOf(model))}`
          : view.viewType === "detail" && (viewport.scale === 1 || view.props?.diagram)
            ? "SCALE: NONE"
            : `SCALE: ${scaleLabel(viewport.scale, unitSystemOf(model))}`;
    const backRef = referencingSheet(model, view);
    const bubble = !!backRef && shown.number;
    const tl = viewportTitleLayout(frame, viewport, view.name, !!backRef);
    if (viewportHasTitle(viewport.title)) {
      if (bubble && backRef) {
        // NCS / Revit back-referenced view title: split circle (detail# / referencing sheet) + rule + title/scale.
        drawViewTitleBubble(tl.bubbleCenter, String(number), backRef.sheetNumber, prims);
      }
      if (shown.rule) prims.push({ kind: "line", a: { x: tl.ruleStartX, y: tl.ruleY }, b: { x: tl.ruleEndX, y: tl.ruleY }, pen: "wide" });
      if (bubble) {
        if (shown.name) prims.push({ kind: "text", at: { x: tl.textX, y: tl.ruleY - 1.5 }, text: view.name.toUpperCase(), size: 3.5, anchor: "start", bold: true });
        if (shown.scale) prims.push({ kind: "text", at: { x: tl.textX, y: tl.ruleY + 4.0 }, text: scaleText, size: 2.2, anchor: "start" });
      } else {
        const heading = [shown.number ? String(number) : "", shown.name ? view.name.toUpperCase() : ""].filter((part) => part.length > 0).join("  ");
        if (heading) prims.push({ kind: "text", at: { x: tl.textX, y: tl.titleY }, text: heading, size: 3.5, anchor: "start", bold: true });
        if (shown.scale) prims.push({ kind: "text", at: { x: tl.textX, y: tl.titleY + 5.5 }, text: scaleText, size: 2.2, anchor: "start" });
      }
    }
    const arrow = viewportNorthArrow(model, viewport, view);
    if (arrow) drawNorthArrow(prims, tl.northArrowCenter, arrow.deg);
  }

  const itemBounds: Record<string, SheetItemBox> = {};
  const graphicsByItemId: Record<string, SheetTableGraphics> = {};
  const docIndex = documentIndex(model);
  const sheetItems = docIndex.itemsByOwner.get(sheet.id) ?? [];
  for (const it of sheetItems) {
    if (it.shape === "field_block" && it.block?.graphics) {
      graphicsByItemId[it.id] = it.block.graphics;
    }
  }
  drawSheetItems(prims, sheetItems, blocks, model, images, paper, itemBounds, viewportObstacles, opts.frozenBlocks);

  // Expand pipe-delimited calculation/tabular blocks into crisp bordered tables in the shared scene so browser SVG and PDF export match 1-to-1.
  const expanded = expandStructuredTableBlocks(
    {
      paper,
      revision: model.revision,
      primitives: prims,
      tags,
      dimensions: [],
      details: [],
      schedule: [],
      textBlocks: blocks,
      ...(Object.keys(itemBounds).length > 0 ? { itemBounds } : {}),
    },
    { preserveHeaderCase: unitSystemOf(model) === "metric", obstacles: viewportObstacles, ...(Object.keys(graphicsByItemId).length > 0 ? { graphicsByItemId } : {}) },
  );
  const finalPrims: Primitive[] = [...expanded.primitives];
  const finalBlocks: readonly TextBlock[] = expanded.textBlocks ?? [];
  const finalBounds = expanded.itemBounds;

  if (row) {
    const drawn = drawTitleBlock(model, sheet, row.definition, opts);
    finalPrims.push(...drawn.primitives);
    images.push(...drawn.images);
    return {
      paper,
      revision: model.revision,
      primitives: finalPrims,
      tags,
      dimensions: [],
      details: [],
      schedule: [],
      textBlocks: finalBlocks,
      ...(images.length > 0 ? { images } : {}),
      fonts: drawn.fonts,
      ...(drawn.codeSlot ? { codeSlot: drawn.codeSlot } : {}),
      ...(drawn.fits.length > 0 ? { titleBlockFits: drawn.fits } : {}),
      ...(finalBounds && Object.keys(finalBounds).length > 0 ? { itemBounds: finalBounds } : {}),
      ...(Object.keys(clipRegions).length > 0 ? { clipRegions } : {}),
      crossingsBroken: true,
    };
  }
  const titleBlockFits = drawTitleBlockFor(finalPrims, sheet, paper, opts);
  return {
    paper,
    revision: model.revision,
    primitives: finalPrims,
    tags,
    dimensions: [],
    details: [],
    schedule: [],
    textBlocks: finalBlocks,
    ...(images.length > 0 ? { images } : {}),
    ...(titleBlockFits.length > 0 ? { titleBlockFits } : {}),
    ...(finalBounds && Object.keys(finalBounds).length > 0 ? { itemBounds: finalBounds } : {}),
    ...(Object.keys(clipRegions).length > 0 ? { clipRegions } : {}),
    crossingsBroken: true,
  };
}

/**
 * The printable sheet scene without non-printing review markups, cached per
 * element record and carried across revisions that touch only markups or
 * elements this sheet does not depend on. Keeps stable object identity across
 * markup edits so screen SVG and `PrintedPdfLayer` never rebuild on pen strokes.
 */
export function buildSheetBaseScene(
  model: ModelState,
  sheetId: string,
  opts: Omit<SheetDrawOptions, "includeMarkups" | "includeResolvedMarkups">,
): SheetScene {
  // Resolve model-specific fields before choosing the sheet cache key.
  return withModelStatePacks(model, () => buildSheetBaseSceneInScope(model, sheetId, opts));
}

function buildSheetBaseSceneInScope(
  model: ModelState,
  sheetId: string,
  opts: Omit<SheetDrawOptions, "includeMarkups" | "includeResolvedMarkups">,
): SheetScene {
  const stored = model.elements[sheetId];
  if (!stored || stored.kind !== "sheet" || stored.deleted) throw new Error(`Sheet ${sheetId} does not exist`);
  const categories = activeCategoryRegistry();
  const packs = activePackSet();
  const sourceKey = linked3dKey(opts.linked3d);
  let perSheet = sheetBaseCache.get(model.elements);
  const existing = perSheet?.get(sheetId);
  if (existing && perSheet) {
    for (let i = 0; i < existing.length; i++) {
      const e = existing[i]!;
      if (
        e.modelId === model.modelId &&
        e.projectName === opts.projectName &&
        e.projectNumber === opts.projectNumber &&
        e.firmName === opts.firmName &&
        e.settings === model.settings &&
        e.categories === categories &&
        e.packs === packs &&
        e.frozenBlocks === opts.frozenBlocks &&
        e.linked3dKey === sourceKey &&
        backgroundsEqual(e.backgrounds, opts.backgrounds) &&
        connectionsUnchangedForSheet(e.connections, model.connections, model.elements, e.dependsOn)
      ) {
        // Fast-forward connections ref so subsequent hits stay O(1).
        e.connections = model.connections;
        // Refresh LRU position so active sheets stay cached while older ones evict.
        perSheet.delete(sheetId);
        perSheet.set(sheetId, existing);
        sheetBaseHitCount += 1;
        return e.scene;
      }
    }
  }
  sheetBaseBuildCount += 1;
  const printable = buildPrintableSheetSceneUncached(model, sheetId, { ...opts, includeMarkups: false });
  const scene = { ...printable, primitives: inkGreyTextOnFills(printable.primitives) };
  const entry: SheetBaseCacheEntry = {
    linked3dKey: sourceKey,
    sheetId,
    modelId: model.modelId,
    projectName: opts.projectName,
    projectNumber: opts.projectNumber,
    firmName: opts.firmName,
    backgrounds: opts.backgrounds,
    frozenBlocks: opts.frozenBlocks,
    connections: model.connections,
    settings: model.settings,
    categories,
    packs,
    dependsOn: sheetDependsOn(model, sheetId, { includeMarkups: false }),
    scene,
  };
  if (!perSheet) {
    perSheet = new Map();
    sheetBaseCache.set(model.elements, perSheet);
  }
  const bucket = perSheet.get(sheetId) ?? [];
  const nextBucket =
    bucket.length >= MAX_SHEET_BASE_VARIANTS
      ? [...bucket.slice(-(MAX_SHEET_BASE_VARIANTS - 1)), entry]
      : [...bucket, entry];
  perSheet.delete(sheetId);
  perSheet.set(sheetId, nextBucket);
  while (perSheet.size > MAX_SHEET_BASE_SHEETS) {
    const oldest = perSheet.keys().next();
    if (oldest.done) break;
    perSheet.delete(oldest.value);
  }
  return scene;
}

/** The sheet as drawn and printed: border, viewports at scale with titles, sheet notes and linework, title block, plus optional review markups. */
export function buildSheetSceneFor(model: ModelState, sheetId: string, opts: SheetDrawOptions): SheetScene {
  const base = buildSheetBaseScene(model, sheetId, opts);
  if (!opts.includeMarkups) {
    return base.revision === model.revision ? base : { ...base, revision: model.revision };
  }
  const markupPrims = sheetMarkupPrimitives(model, sheetId, { includeResolved: opts.includeResolvedMarkups, base });
  if (markupPrims.length === 0) {
    return base.revision === model.revision ? base : { ...base, revision: model.revision };
  }
  return {
    ...base,
    revision: model.revision,
    primitives: [...base.primitives, ...markupPrims],
  };
}

/** One viewport that a sheet markup overlaps, with the markup's paper points mapped into that view's model coordinates (mm). */
export interface MarkupViewportHit {
  readonly viewportId: string;
  readonly viewId: string;
  readonly viewName: string;
  readonly viewType: ViewElement["viewType"];
  readonly scale: number;
  readonly level?: string;
  readonly modelBoundsMm: { readonly min: Vec2; readonly max: Vec2 };
  readonly modelPointsMm: readonly Vec2[];
}

/**
 * Resolve which placed viewports on `sheetId` a markup stroke sits over and map
 * its paper-mm points into each viewport's model coordinates (mm), so agents
 * get both the rendered sheet picture and exact model coordinates in feet/mm.
 */
export function markupViewportContext(model: ModelState, sheetId: string, item: Pick<DrawingItem, "points" | "markup">): MarkupViewportHit[] {
  const sheet = model.elements[sheetId];
  if (!sheet || sheet.kind !== "sheet" || sheet.deleted) return [];
  const bounds = markupBounds(item);
  if (!bounds) return [];
  const hits: MarkupViewportHit[] = [];
  for (const { viewport, view } of sheetViewports(model, sheet)) {
    const vpMinX = viewport.center.x - viewport.size.x / 2;
    const vpMaxX = viewport.center.x + viewport.size.x / 2;
    const vpMinY = viewport.center.y - viewport.size.y / 2;
    const vpMaxY = viewport.center.y + viewport.size.y / 2;
    if (bounds.max.x < vpMinX || bounds.min.x > vpMaxX || bounds.max.y < vpMinY || bounds.min.y > vpMaxY) continue;
    const frame = frameForViewport(model, viewport, view);
    const modelPointsMm = item.points.map((p) => paperToModel(frame, p));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const q of modelPointsMm) {
      if (q.x < minX) minX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.x > maxX) maxX = q.x;
      if (q.y > maxY) maxY = q.y;
    }
    hits.push({
      viewportId: viewport.id,
      viewId: view.id,
      viewName: view.name,
      viewType: view.viewType,
      scale: viewport.scale,
      ...(view.props?.level ? { level: view.props.level } : {}),
      modelBoundsMm: { min: { x: Math.round(minX), y: Math.round(minY) }, max: { x: Math.round(maxX), y: Math.round(maxY) } },
      modelPointsMm: modelPointsMm.map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) })),
    });
  }
  return hits;
}

/**
 * The words a plan prints on its own (equipment marks, clearance and working
 * space names, member sizes, run sizes, room names, grid bubbles), as drawn,
 * without the view's placed notes, dimensions and tags. Paper mm in the view's
 * own unturned frame (model x / scale, -y / scale), the frame auto-tag plans
 * in. `assumeTagged`: elements about to carry a tag here, whose own label the
 * plan then leaves out. Empty for any view but a plan.
 */
export function planPrintedText(model: ModelState, rawView: ViewElement, assumeTagged?: ReadonlySet<string>): Extract<Primitive, { kind: "text" }>[] {
  const view = resolveViewElement(model.elements, rawView);
  if (view.viewType !== "floor_plan" && view.viewType !== "ceiling_plan") return [];
  const s = viewScale(view);
  const { crop, window } = viewCropAndWindow(model, view);
  const modelCenter = rectCenter(window);
  // Centred so that modelToPaper(q) is exactly (q.x / s, -q.y / s).
  const frame: ViewFrame = { center: { x: modelCenter.x / s, y: -modelCenter.y / s }, size: windowPaperSize(window, s), scale: s, modelCenter };
  const body: Primitive[] = [];
  const fills: Primitive[] = [];
  const p = painter(body, fills, [], frame, view, crop, []);
  const display = displayOf(model, view);
  const shownParts = new Map<string, PartInstance>();
  const takenPartBoxes = new PartLabelIndex(s);
  const firstPartIdx = drawPlan(model, view, p, frame, display, shownParts, takenPartBoxes, undefined, assumeTagged);
  drawPlanConnections(model, view, p, display, shownParts, takenPartBoxes, firstPartIdx);
  return body.filter((prim): prim is Extract<Primitive, { kind: "text" }> => prim.kind === "text" && prim.text.trim() !== "");
}

/**
 * One view on its own, framed with a small margin (the detail editor and view
 * previews). `opts.linked3d`: linked models drawn as context in a saved 3D view.
 */
export function buildViewScene(model: ModelState, viewId: string, backgrounds: readonly SheetReference[] = [], opts: { readonly linked3d?: readonly LinkedSurfaceSource[] } = {}): { scene: SheetScene; frame: ViewFrame } {
  const rawView = model.elements[viewId];
  if (!rawView || rawView.kind !== "view" || rawView.deleted) throw new Error(`View ${viewId} does not exist`);
  const view = resolveViewElement(model.elements, rawView);
  const s = viewScale(view);
  const { window } = viewCropAndWindow(model, view);
  const turned = turnedFrame({ x: 0, y: 0 }, window, s, viewRotationDeg(siteOf(model), view));
  const margin = 10;
  const paper = { x: turned.size.x + margin * 2, y: turned.size.y + margin * 2 };
  const frame: ViewFrame = { ...turned, center: { x: paper.x / 2, y: paper.y / 2 } };
  const prims: Primitive[] = [];
  const tags: TagPlacement[] = [];
  const blocks: TextBlock[] = [];
  const clipRegions: Record<string, SheetClipRegion> = {};
  const images: SheetImage[] = [];
  drawView(prims, tags, model, view, frame, backgrounds, blocks, clipRegions, opts.linked3d ?? [], images);
  const broken = view.viewType === "floor_plan" || view.viewType === "ceiling_plan";
  return {
    scene: {
      paper,
      revision: model.revision,
      primitives: inkGreyTextOnFills(prims),
      tags,
      dimensions: [],
      details: [],
      schedule: [],
      textBlocks: blocks,
      ...(images.length > 0 ? { images } : {}),
      ...(Object.keys(clipRegions).length > 0 ? { clipRegions } : {}),
      ...(broken ? { crossingsBroken: true } : {}),
    },
    frame,
  };
}

function drawSheetItems(
  prims: Primitive[],
  items: readonly DrawingItem[],
  blocks: TextBlock[],
  model: ModelState,
  images: SheetImage[],
  paper: Vec2,
  itemBounds: Record<string, SheetItemBox>,
  obstacles: readonly SheetObstacleRect[],
  frozen?: FrozenBlocks,
): void {
  const titleStripMm = paper.x >= 500 ? 118 : 25;
  const sheetMaxRightX = paper.x - titleStripMm;
  for (const item of items) {
    const [a, b] = item.points;
    if (!a) continue;
    if (drawDetailItem({ unitSystem: unitSystemOf(model), toPaper: (q) => q, scale: 1, prims }, item)) continue;
    const pen = item.lineStyle?.weight ?? "medium";
    const dash = item.lineStyle?.pattern ? PATTERN_DASH[item.lineStyle.pattern] : undefined;
    switch (item.shape) {
      case "text": {
        const drawn = noteDrawing(item, (q) => q, undefined, unitSystemOf(model));
        if (!drawn) break;
        blocks.push(drawn.block);
        for (const pr of drawn.primitives) prims.push(pr);
        break;
      }
      case "line":
        if (b) prims.push({ kind: "line", a, b, pen, ...(dash ? { dash } : {}) });
        break;
      case "rect":
        if (b) prims.push({ kind: "rect", at: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, size: { x: Math.abs(b.x - a.x), y: Math.abs(b.y - a.y) }, pen });
        break;
      case "cloud":
        if (b) for (const seg of revisionCloud(a, b)) prims.push({ kind: "line", a: seg[0], b: seg[1], pen: "medium" });
        break;
      case "dimension":
        break;
      case "figure": {
        const frame = figureFrame(item.points);
        if (!frame || !item.figure) break;
        if (item.figure.kind === "chart") prims.push(...figurePrimitives(model, item.figure, frame.min, frame.max));
        else if (item.figure.kind === "pdf") {
          const pdf = item.figure.pdf;
          images.push({
            itemId: item.id, fileId: pdf.fileId ?? `inline:${item.id}`, name: pdf.name,
            mime: "application/pdf", pdf, at: frame.min,
            size: { x: frame.max.x - frame.min.x, y: frame.max.y - frame.min.y },
          });
        } else {
          const image = item.figure.image;
          // A picture kept in the model prints from its own bytes; a workspace picture from the host's file.
          images.push({
            itemId: item.id,
            fileId: image.fileId ?? `inline:${item.id}`,
            name: image.name,
            mime: image.mime,
            ...(image.uri !== undefined && image.fileId === undefined ? { uri: image.uri } : {}),
            at: frame.min,
            size: { x: frame.max.x - frame.min.x, y: frame.max.y - frame.min.y },
          });
        }
        break;
      }
      case "field_block": {
        if (item.block?.table?.kind === "legend" && !frozen?.[item.id]) {
          let maxRightXMm = sheetMaxRightX;
          for (const obs of obstacles) {
            if (obs.minX > a.x + 120 && obs.minY < a.y + 260 && obs.maxY > a.y - 5) {
              maxRightXMm = Math.min(maxRightXMm, obs.minX - 6);
            }
          }
          const rendered = renderLegendBlockPrimitives(model, item, item.block.table, { maxRightXMm });
          prims.push(...rendered.primitives);
          itemBounds[item.id] = { x: a.x, y: a.y, w: rendered.widthMm, h: rendered.heightMm };
          break;
        }
        if (item.block?.table?.kind === "keynotes") {
          let maxRightXMm = sheetMaxRightX;
          for (const obs of obstacles) {
            if (obs.minX > a.x + 70 && obs.minY < a.y + 260 && obs.maxY > a.y - 5) {
              maxRightXMm = Math.min(maxRightXMm, obs.minX - 6);
            }
          }
          const frozenEntry = frozen?.[item.id];
          const rendered = renderKeynotesBlockPrimitives(model, item, item.block.table, {
            maxRightXMm,
            ...(frozenEntry ? { frozenText: frozenEntry.text } : {}),
          });
          prims.push(...rendered.primitives);
          itemBounds[item.id] = { x: a.x, y: a.y, w: rendered.widthMm, h: rendered.heightMm };
          break;
        }
        // A snapshot stores text only. Keep the structured layout when its
        // content still matches, otherwise draw the issued wording below.
        const issuedSpec = frozen?.[item.id];
        if (item.block?.table?.kind === "spec_sheet" && (!issuedSpec || issuedSpec.text === renderSpecSheetBlock(item.block.table).text)) {
          let maxRightXMm = sheetMaxRightX;
          const specMaxY = a.y + (item.block.table.maxHeightMm ?? 260);
          for (const obs of obstacles) {
            if (obs.minX > a.x + 80 && obs.minY < specMaxY && obs.maxY > a.y - 5) {
              maxRightXMm = Math.min(maxRightXMm, obs.minX - 6);
            }
          }
          const rendered = renderSpecSheetBlockPrimitives(item, item.block.table, {
            maxRightXMm,
            ...(item.textSize !== undefined ? { textSizeMm: item.textSize } : {}),
          });
          prims.push(...rendered.primitives);
          itemBounds[item.id] = { x: a.x, y: a.y, w: rendered.widthMm, h: rendered.heightMm };
          break;
        }
        const block = fieldBlockTextBlock(model, item, frozen ? { frozen } : {});
        if (block) {
          blocks.push(block);
          itemBounds[item.id] = { x: block.origin.x, y: block.origin.y, w: block.layout.width, h: Math.max(block.layout.height, 4) };
        }
        break;
      }
    }
  }
}

/** A revision cloud around a rectangle: outward scallops of about 6 mm, each drawn as short chords. */
export function revisionCloud(a: Vec2, b: Vec2): Array<[Vec2, Vec2]> {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const corners: Vec2[] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const out: Array<[Vec2, Vec2]> = [];
  for (let i = 0; i < 4; i++) {
    const s = corners[i];
    const e = corners[(i + 1) % 4];
    if (!s || !e) continue;
    const edge = sub(e, s);
    const len = length(edge);
    const count = Math.max(1, Math.round(len / 6));
    const u = scale(edge, 1 / len);
    const outward = { x: u.y, y: -u.x };
    const step = len / count;
    for (let k = 0; k < count; k++) {
      const c = add(s, scale(u, step * (k + 0.5)));
      const r = step / 2;
      let prev: Vec2 | null = null;
      for (let j = 0; j <= 8; j++) {
        const t = Math.PI * (j / 8);
        const q = add(add(c, scale(u, -r * Math.cos(t))), scale(outward, r * Math.sin(t)));
        if (prev) out.push([prev, q]);
        prev = q;
      }
    }
  }
  return out;
}

const FIELD_ORDER = ["contract_number", "client", "address", "drawn_by", "checked_by", "date", "status"] as const;
const FIELD_LABEL: Record<string, string> = {
  contract_number: "CONTRACT NO.",
  client: "CLIENT",
  address: "PROJECT ADDRESS",
  drawn_by: "DRAWN BY",
  checked_by: "CHECKED BY",
  date: "DATE",
  status: "STATUS",
};

const REVISION_ROW_MM = 5;

/** The title block's revision (issue) table, bottom edge at `bottomY`, newest row on top. Returns its top edge (bottomY when empty). */
function drawRevisionTable(prims: Primitive[], revisions: readonly SheetRevision[], x: number, w: number, bottomY: number, small: boolean): number {
  if (revisions.length === 0) return bottomY;
  const rows = [...revisions].reverse();
  const top = bottomY - REVISION_ROW_MM * (rows.length + 2);
  const noW = small ? 8 : 10;
  const dateW = small ? 16 : 20;
  prims.push({ kind: "line", a: { x, y: top }, b: { x: x + w, y: top }, pen: "medium" });
  prims.push({ kind: "text", at: { x: x + 3, y: top + 3.6 }, text: "REVISIONS", size: 1.8, anchor: "start", bold: true });
  const header = top + REVISION_ROW_MM;
  const cells = (y: number, no: string, date: string, desc: string, bold: boolean) => {
    prims.push({ kind: "line", a: { x, y }, b: { x: x + w, y }, pen: "thin" });
    const base = y + REVISION_ROW_MM - 1.4;
    prims.push({ kind: "text", at: { x: x + noW / 2, y: base }, text: no, size: 1.8, anchor: "middle", bold });
    prims.push({ kind: "text", at: { x: x + noW + 1.5, y: base }, text: date, size: 1.8, anchor: "start", bold });
    const room = Math.floor((w - noW - dateW - 3) / (1.8 * TEXT_WIDTH_PER_CHAR));
    prims.push({ kind: "text", at: { x: x + noW + dateW + 1.5, y: base }, text: desc.length > room ? `${desc.slice(0, Math.max(1, room - 1))}…` : desc, size: 1.8, anchor: "start", bold });
  };
  cells(header, "NO.", "DATE", "DESCRIPTION", true);
  rows.forEach((r, i) => cells(header + REVISION_ROW_MM * (i + 1), r.number, r.date, r.description.toUpperCase(), false));
  prims.push({ kind: "line", a: { x: x + noW, y: header }, b: { x: x + noW, y: bottomY }, pen: "thin" });
  prims.push({ kind: "line", a: { x: x + noW + dateW, y: header }, b: { x: x + noW + dateW, y: bottomY }, pen: "thin" });
  prims.push({ kind: "line", a: { x, y: bottomY }, b: { x: x + w, y: bottomY }, pen: "medium" });
  return top;
}

/** Title-block fields with a fixed slot of their own (never repeated in the extra rows). */
const FIXED_FIELDS: ReadonlySet<string> = new Set(["firm_name", "project_name", "project_number"]);

/** What a sheet's title block prints in its fixed slots: the sheet's own fields, else the project's (blank when neither says). */
export function titleBlockValues(sheet: Pick<Sheet, "props">, opts: Pick<SheetDrawOptions, "projectName" | "projectNumber" | "firmName">): { readonly firm: string; readonly project: string; readonly projectNumber: string } {
  const fields = sheet.props?.fields ?? {};
  const own = (key: string, fallback: string | undefined) => (fields[key]?.trim() || fallback?.trim() || "").toUpperCase();
  return { firm: own("firm_name", opts.firmName), project: own("project_name", opts.projectName), projectNumber: own("project_number", opts.projectNumber) };
}

/** Height of the title block's sheet-number box, from the border up (mm). */
const SHEET_NUMBER_BOX_MM = 45;
/** The sheet number's cap height above its baseline (baseline 14 mm above the border, text 10 or 14 mm) stays under this (mm above the border). */
const SHEET_NUMBER_TOP_MM = 26;

/**
 * The clear slot for an issued sheet's Verify code (mm, y down): the upper
 * right of the title block's sheet-number box, right of the "SHEET NUMBER"
 * label, above the number and below the box's top line. Inside the border, so
 * a printer's unprintable edge never clips it.
 */
export function titleBlockCodeSlot(paper: Vec2): { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number } {
  const w = paper.x < 600 ? 70 : 100;
  const bottom = paper.y - 12.7;
  return { left: paper.x - 12.7 - w / 2, right: paper.x - 12.7 - 2, top: bottom - SHEET_NUMBER_BOX_MM + 1, bottom: bottom - SHEET_NUMBER_TOP_MM };
}

export interface AutoPartMarkHit {
  readonly partId: string;
  readonly text: string;
  /** Center of the auto-placed mark on paper, mm. */
  readonly at: Vec2;
  /** Paper bounding box of the auto-placed mark, mm. */
  readonly box: { readonly min: Vec2; readonly max: Vec2 };
  /** Paper point of the host element's origin/anchor, mm. */
  readonly partAt: Vec2;
  /** Tag template to promote into on drag (default `"mark"` for parts/ceilings, `"pipe_size"` for pipe runs, `"auto"` for other runs/rooms/spaces). */
  readonly template?: "mark" | "auto" | "pipe_size";
  /** Whether pulling far from `partAt` should auto-attach a leader (false for room/space/ceiling labels). */
  readonly allowLeader?: boolean;
}

/** Shared stacked-run 2D visual layout calculation so `drawView` and `planAutoPartMarks` stay byte-consistent. */
function computeViewRunLayout(
  model: ModelState,
  view: ViewElement,
  frame: ViewFrame,
  display: ReturnType<typeof displayOf>,
  shownAs: DisplayResolver,
  candidates: readonly BimElement[],
  ceiling: boolean,
  floor: number,
  reached: ReadonlyMap<string, number>,
): StackedRunLayout {
  return computePlanRunLayout({
    model,
    scale: frame.scale,
    detail: display.detail,
    ceiling,
    offsetStackedRuns: view.props?.offsetStackedRuns,
    stackedRunSpacingMm: view.props?.stackedRunSpacingMm,
    floor,
    reached,
    ownFloorOf: (el) => ownFloor(model, el, floor),
    candidates,
    isIncluded: (el) => !leftOutOfDisciplineView(view, el) && shownAs(el).visible,
    lookOf: (el) => elementLook(model, view, el),
  });
}

/**
 * Draw combined multi-line callout boxes (leader + framed masked stack of
 * `<size> <code> @ <elevation>`) for vertically stacked single-line run groups.
 */
function drawStackedRunCallouts(
  model: ModelState,
  p: Painter,
  scaleMmPerPaperMm: number,
  groups: readonly StackedRunGroup[],
  taken: PartLabelIndex,
  tone: Tone,
): void {
  const tagSz = Math.min(1.75, resolveTextStyle(model, "tag")?.textSizeMm ?? 1.75);
  const lineStepMm = tagSz * 1.65 * scaleMmPerPaperMm;
  const padX = 1.2 * scaleMmPerPaperMm;
  const padY = 0.85 * scaleMmPerPaperMm;
  const baseLead = 4.5 * scaleMmPerPaperMm;
  const cropMargin = 0.8 * scaleMmPerPaperMm;

  const boxFitsCrop = (box: PartLabelBox): boolean =>
    inside(p, { x: box.min.x - cropMargin, y: box.min.y - cropMargin }) &&
    inside(p, { x: box.max.x + cropMargin, y: box.max.y + cropMargin });

  for (const group of groups) {
    const lines = buildStackedRunCalloutLines(model, group);
    if (lines.length === 0) continue;
    const anchor = group.calloutAnchor;
    if (!inside(p, anchor)) continue;

    const maxChars = Math.max(...lines.map((l) => l.length));
    const halfW = (maxChars * 0.34 * tagSz) * scaleMmPerPaperMm + padX;
    const halfH = (lines.length * lineStepMm) / 2 + padY;

    const boxAt = (c: Vec2): PartLabelBox => ({
      min: { x: c.x - halfW, y: c.y - halfH },
      max: { x: c.x + halfW, y: c.y + halfH },
    });

    const n = group.calloutNormal;
    const u = group.axis;
    const baseDist = baseLead + Math.abs(n.x) * halfW + Math.abs(n.y) * halfH;
    const normalSteps = [0, 3.5, 7.5, 12, 18];
    const axisSteps = [0, 0.75, -0.75, 1.5, -1.5, 2.4, -2.4, 3.4, -3.4];
    const candidates: Vec2[] = [];
    for (const ns of normalSteps) {
      const d = baseDist + ns * scaleMmPerPaperMm;
      for (const as of axisSteps) {
        candidates.push(add(add(anchor, scale(n, d)), scale(u, as * halfW)));
      }
    }
    for (const ns of [0, 4, 9]) {
      const d = -(baseDist + ns * scaleMmPerPaperMm);
      for (const as of [0, 0.9, -0.9, 1.8, -1.8]) {
        candidates.push(add(add(anchor, scale(n, d)), scale(u, as * halfW)));
      }
    }

    let chosen: Vec2 | null = null;
    for (const c of candidates) {
      const box = boxAt(c);
      if (!boxFitsCrop(box)) continue;
      if (!taken.overlaps(box)) {
        chosen = c;
        break;
      }
    }
    if (!chosen) {
      // Fallback: pick first candidate fully inside the view crop even in ultra-dense areas.
      chosen = candidates.find((c) => boxFitsCrop(boxAt(c))) ?? candidates[0]!;
    }
    const chosenBox = boxAt(chosen);
    taken.add(chosenBox);

    // Leader from outermost stacked run to nearest edge of callout frame.
    const edgePt: Vec2 = {
      x: Math.max(chosenBox.min.x, Math.min(chosenBox.max.x, anchor.x)),
      y: Math.max(chosenBox.min.y, Math.min(chosenBox.max.y, anchor.y)),
    };
    lineIn(p, anchor, edgePt, "thin", tone);
    circleIn(p, anchor, 0.4 * scaleMmPerPaperMm, "thin", tone);

    // Opaque white mask + crisp thin frame in paper coordinates.
    const corners: readonly Vec2[] = [
      { x: chosenBox.min.x, y: chosenBox.min.y },
      { x: chosenBox.max.x, y: chosenBox.min.y },
      { x: chosenBox.max.x, y: chosenBox.max.y },
      { x: chosenBox.min.x, y: chosenBox.max.y },
    ];
    p.prims.push({ kind: "fill", points: corners.map((q) => p.toPaper(q)), grey: 1 });
    for (let i = 0; i < 4; i++) {
      lineIn(p, corners[i]!, corners[(i + 1) % 4]!, "thin", tone);
    }

    // Draw lines top-to-bottom (highest elevation first; model Y increases upward on plan).
    for (let i = 0; i < lines.length; i++) {
      const dy = ((lines.length - 1) / 2 - i) * lineStepMm;
      const rowY = chosen.y + dy - tagSz * 0.35 * scaleMmPerPaperMm;
      const member = group.members[i] ?? group.members[0];
      if (member) {
        p.tags.push({ elementId: member.el.id, ref: "centerline_mid", text: lines[i]!, at: p.toPaper({ x: chosen.x, y: rowY }) });
      }
      textIn(p, { x: chosen.x, y: rowY }, lines[i]!, tagSz, "middle", tone, { mask: false });
    }
  }
}

/**
 * Paper hit boxes for every untagged part's automatic plan mark in `view`.
 * Mirrors `drawView`'s exact collision-avoiding placement, stacked run offsets,
 * and baseline text metrics so interactive hover & drag hit-boxes align cleanly
 * with the rendered text and promote into movable tags without losing format.
 */
export function planAutoPartMarks(model: ModelState, rawView: ViewElement, frame: ViewFrame, toPaperOverride?: (q: Vec2) => Vec2): AutoPartMarkHit[] {
  const view = resolveViewElement(model.elements, rawView);
  if (view.viewType !== "floor_plan" && view.viewType !== "ceiling_plan") return [];
  const runsLabeled = runLabelsShown(view);
  const marksShown = partMarksShown(view);
  const spacesShown = spaceLabelsShown(view) && categoryLook(view, "rooms").visible;
  const needCandidates = runsLabeled || marksShown;
  if (!needCandidates && !spacesShown) return [];
  const ceilingView = view.viewType === "ceiling_plan";
  const taggedHere = new Set((documentIndex(model).itemsByOwner.get(view.id) ?? []).flatMap((i) => (i.tag && !i.deleted ? [i.tag.elementId] : [])));
  // Space-only plans read the level’s space index below.
  const own = needCandidates ? levelElements(model, view) : [];
  const reachedList = needCandidates ? otherLevelReach(model, view) : [];
  const reached = new Map<string, number>(reachedList.map((x) => [x.el.id, x.floorMm]));
  const others = reachedList.map((x) => x.el);
  const candidates = others.length === 0 ? own : [...own, ...others];
  const display = displayOf(model, view);
  const shownAs = organizationDisplay(model, view);
  const symScale = view.props?.symbolScale ?? 1;
  const level = viewModelLevel(model, view.props?.level, view.props?.levelElevationMm);
  const floor = level?.elevationMm ?? view.props?.levelElevationMm ?? 0;
  const taken = new PartLabelIndex(frame.scale);
  const toPaper = toPaperOverride ?? ((q: Vec2): Vec2 => modelToPaper(frame, q));
  const p = painter([], [], [], frame, view, viewCropAndWindow(model, view).crop, []);
  const markParts: { readonly el: PartInstance; readonly planSymbol: boolean | null; readonly detail: DetailLevel }[] = [];
  seedPartLabelObstacles(model, view, p, frame, display, shownAs, candidates, taken, symScale, (el, look) => {
    if (!marksShown || !partAnchorVisible(p, el.position)) return;
    const pt = model.elements[el.typeId];
    const displayMark = el.mark || (pt?.kind === "part_type" ? (pt.definition.typeMark ?? "") : "");
    if (!displayMark || taggedHere.has(el.id)) return;
    if (view.props?.hideDeviceMarks === true) {
      if (pt?.kind === "part_type" && isRepetitiveDevicePartCategory(pt.definition.category)) return;
    }
    markParts.push({ el, planSymbol: look.planSymbol, detail: look.detailLevel ?? display.detail });
  });
  const runLayout = computeViewRunLayout(model, view, frame, display, shownAs, candidates, ceilingView, floor, reached);
  const runOffsets = runLayout.offsets;
  const stackedCalloutsOn = view.props?.stackedRunCallout === true && runsLabeled && runLayout.groups.length > 0;
  const showCodes = view.props?.showLineCodes !== false;
  const hits: AutoPartMarkHit[] = [];
  const noop = () => {};
  // Helper for baseline-anchored SVG text (`textIn`): visual glyphs sit above baseline `at.y`
  // from `at.y - sizeMm` (cap top) to `at.y + sizeMm * 0.24` (descender).
  const baselineBox = (at: Vec2, text: string, sizeMm: number, padX: number, padY: number) => {
    const halfW = Math.max(sizeMm * 0.65, text.length * sizeMm * 0.34) + padX;
    return {
      min: { x: at.x - halfW, y: at.y - sizeMm * 1.04 - padY },
      max: { x: at.x + halfW, y: at.y + sizeMm * 0.24 + padY },
    };
  };
  const pushHit = (id: string, text: string, modelAt: Vec2, sizeMm: number, template: NonNullable<AutoPartMarkHit["template"]>, allowLeader: boolean) => {
    if (!text || !inside(p, modelAt)) return;
    const at = toPaper(modelAt);
    hits.push({
      partId: id,
      text,
      at,
      box: baselineBox(at, text, sizeMm, 0.7, 0.45),
      partAt: at,
      template,
      allowLeader,
    });
  };
  // 1. Run labels FIRST (matches `drawView`'s exact `taken` order: runs populate `takenPartBoxes` before `flushParts()`).
  const roomNames = runsLabeled ? labelCoverIn(model, view).names() : undefined;
  if (runsLabeled) {
    for (const el of candidates) {
      if (el.kind !== "run_segment" || taggedHere.has(el.id) || leftOutOfDisciplineView(view, el)) continue;
      if (stackedCalloutsOn && runLayout.groupedSegmentIds.has(el.id)) continue;
      const look = elementLook(model, view, el);
      if (!look.visible || !shownAs(el).visible) continue;
      const effectiveDetail = look.detailLevel ?? display.detail;
      const sys = systemLine(model, el.systemId);
      const displayOffset = runOffsets.get(el.id);
      const endOffs = runLayout.endpointOffsets.get(el.id);
      const runTemplate: NonNullable<AutoPartMarkHit["template"]> = el.domain === "pipe" ? "pipe_size" : "auto";
      const runLabelText = autoRunLabel(model, el);
      drawRunSegment(
        model,
        el,
        noop,
        (at, text, size) => pushHit(el.id, text, at, size, runTemplate, true),
        frame.scale,
        {
          detail: effectiveDetail,
          singleLineBelowMm: look.singleLineBelowMm,
          ...(showCodes && sys.lineCode ? { lineCode: sys.lineCode } : {}),
          ...(displayOffset ? { displayOffset } : {}),
          ...(endOffs?.start ? { startDisplayOffset: endOffs.start } : {}),
          ...(endOffs?.end ? { endDisplayOffset: endOffs.end } : {}),
          ...(runLabelText ? { labelText: runLabelText } : {}),
          takenBoxes: taken,
          ...(roomNames ? { roomNames } : {}),
          clipBounds: { min: p.min, max: p.max },
          symbolScale: symScale,
        },
      );
    }
  }
  // 2. Part marks SECOND (matches `drawView`'s `flushParts()`).
  const coveringRuns = marksShown ? labelCoverIn(model, view).coveringRuns() : undefined;
  for (const dp of markParts) {
    drawPartSymbol(model, dp.el, noop, noop, dp.planSymbol, dp.detail, {
      scale: frame.scale,
      symbolScale: symScale,
      showMark: true,
      takenBoxes: taken,
      markFits: (at, text, size, width) => textFits(p, at, text, size, "middle", width),
      ...(coveringRuns ? { coveringRuns } : {}),
      onMarkPlaced: (m) => {
        const at = toPaper(m.at);
        hits.push({
          partId: m.partId,
          text: m.text,
          at,
          box: baselineBox(at, m.text, m.sizeMm, 0.5, 0.4),
          partAt: toPaper(dp.el.position),
        });
      },
    });
  }
  // 3. Rooms, spaces, and ceilings.
  if (level && spacesShown) {
    for (const space of spacesOnLevel(model.elements, level.id)) {
      if (taggedHere.has(space.id) || leftOutOfDisciplineView(view, space) || hidden(model, view, space) || !shownAs(space).visible) continue;
      const anchor = spaceLabelAnchorInView(model, view, space);
      if (!anchor) continue;
      // Project each visible baseline separately, including in a rotated view.
      const text: string[] = [];
      let box: ReturnType<typeof baselineBox> | undefined;
      for (const line of spaceLabelLines(model, space, anchor, p.scale)) {
        if (!textFits(p, line.at, line.text, line.sizeMm, "middle")) continue;
        text.push(line.text);
        const bounds = baselineBox(toPaper(line.at), line.text, line.sizeMm, 0.7, 0.45);
        if (!box) box = bounds;
        else {
          box.min.x = Math.min(box.min.x, bounds.min.x);
          box.min.y = Math.min(box.min.y, bounds.min.y);
          box.max.x = Math.max(box.max.x, bounds.max.x);
          box.max.y = Math.max(box.max.y, bounds.max.y);
        }
      }
      if (!box) continue;
      const at = toPaper(anchor);
      hits.push({ partId: space.id, text: text.join(" "), at, box, partAt: at, template: "auto", allowLeader: false });
    }
  }
  for (const el of candidates) {
    if (taggedHere.has(el.id) || leftOutOfDisciplineView(view, el)) continue;
    const look = elementLook(model, view, el);
    if (!look.visible || !shownAs(el).visible) continue;
    if (el.kind === "room") {
      const rs = resolveTextStyle(model, "space_label");
      const raw = `${el.name} ${el.number}`;
      const text = rs ? (rs.uppercase ? raw.toUpperCase() : raw) : `${el.name.toUpperCase()} ${el.number}`;
      pushHit(el.id, text, centroidOf(el.outline), rs?.textSizeMm ?? 2.5, "auto", false);
    } else if (el.kind === "ceiling" && ceilingView && el.outline.length >= 3) {
      const mid = centroidOf(el.outline);
      pushHit(el.id, ceilingPlanLabel(el, mid, unitSystemOf(model)), mid, 2.5, "mark", false);
    }
  }
  return hits;
}

/** Row pitch of the built-in title block's extra fields, mm: the roomy pitch, and the tightest that still keeps a value clear of the next row's rule. */
const TITLE_FIELD_PITCH_MM = 15;
const TITLE_FIELD_MIN_PITCH_MM = 11;

/**
 * Where the built-in title block puts its extra fields (#716): at the roomy pitch when they fit above the revision
 * table, closer together (down to 11 mm) when that makes them fit, and otherwise as many as fit, with the last row
 * kept for a "+n fields not shown" mark. `firstY`/`lastY` bound the rows' baselines.
 */
export function titleFieldLayout(keys: readonly string[], firstY: number, lastY: number): { readonly placed: readonly { readonly key: string; readonly y: number }[]; readonly omitted: readonly string[]; readonly markY: number | null } {
  if (keys.length === 0) return { placed: [], omitted: [], markY: null };
  const span = lastY - firstY;
  if (span < 0) return { placed: [], omitted: [...keys], markY: null };
  const rows = (pitch: number) => Math.floor(span / pitch) + 1;
  if (rows(TITLE_FIELD_PITCH_MM) >= keys.length) return { placed: keys.map((key, i) => ({ key, y: firstY + i * TITLE_FIELD_PITCH_MM })), omitted: [], markY: null };
  if (rows(TITLE_FIELD_MIN_PITCH_MM) >= keys.length) {
    const pitch = keys.length > 1 ? Math.min(TITLE_FIELD_PITCH_MM, span / (keys.length - 1)) : TITLE_FIELD_PITCH_MM;
    return { placed: keys.map((key, i) => ({ key, y: firstY + i * pitch })), omitted: [], markY: null };
  }
  // Not all fit even close together: fill all but the last row, which carries the mark.
  const fit = Math.max(0, rows(TITLE_FIELD_MIN_PITCH_MM) - 1);
  return {
    placed: keys.slice(0, fit).map((key, i) => ({ key, y: firstY + i * TITLE_FIELD_MIN_PITCH_MM })),
    omitted: keys.slice(fit),
    markY: firstY + fit * TITLE_FIELD_MIN_PITCH_MM - 3,
  };
}

/** Room down a built-in field for a wrapped value: from 0.3 mm under the field's line to 1 mm of descender room above the next field's rule. */
const FIELD_VALUE_HEIGHT_MM = 7.7;

/**
 * The built-in title block (no library row). Every value fits its slot through
 * `fitTitleBlockText` (`title-block-fit.ts`): PROJECT and SHEET TITLE wrap to a
 * second line, then shrink; the rest shrink on one line. Returns the values it
 * wrapped, shrank or could not fit, for the scene and Print Proof.
 */
function drawTitleBlockFor(prims: Primitive[], sheet: Sheet, paper: Vec2, opts: SheetDrawOptions): TitleBlockFitRecord[] {
  const small = paper.x < 600;
  const w = small ? 70 : 100;
  const x = paper.x - 12.7 - w;
  const top = 12.7;
  const bottom = paper.y - 12.7;
  const fields = sheet.props?.fields ?? {};
  const printed = titleBlockValues(sheet, opts);
  const fits: TitleBlockFitRecord[] = [];
  const room = w - 6;
  prims.push({ kind: "line", a: { x, y: top }, b: { x, y: bottom }, pen: "heavy" });
  const field = (y: number, labelText: string, value: string, size: number, key: string, lines = 1) => {
    prims.push({ kind: "line", a: { x, y: y - 6 }, b: { x: x + w, y: y - 6 }, pen: "thin" });
    prims.push({ kind: "text", at: { x: x + 3, y: y - 1.5 }, text: labelText, size: 1.8, anchor: "start" });
    if (!value) return;
    const fit = fitTitleBlockText(value, { widthMm: room, capMm: size, bold: true, ...(lines > 1 ? { heightMm: FIELD_VALUE_HEIGHT_MM, maxLines: lines } : {}) });
    // One line prints where it always did; wrapped lines start just under the field's line.
    const first = fit.lines.length > 1 ? y + 0.3 + fit.size : y + size + 1;
    fit.lines.forEach((line, i) => prims.push({ kind: "text", at: { x: x + 3, y: first + i * fit.pitchMm }, text: line, size: fit.size, anchor: "start", bold: true }));
    if (fit.wrapped || fit.shrunk || !fit.fits) fits.push({ field: key, text: value, lines: fit.lines, size: fit.size, nominalSize: size, minSize: Math.min(size, TITLE_BLOCK_MIN_CAP_MM), fits: fit.fits, at: { x: x + 3, y: first }, widthMm: room });
  };
  const centered = (key: string, value: string, y: number, nominal: number) => {
    const fit = fitTitleBlockText(value, { widthMm: room, capMm: nominal, bold: true });
    const at = { x: x + w / 2, y };
    if (fit.lines[0]) prims.push({ kind: "text", at, text: fit.lines[0], size: fit.size, anchor: "middle", bold: true });
    if (fit.shrunk || !fit.fits) fits.push({ field: key, text: value, lines: fit.lines, size: fit.size, nominalSize: nominal, minSize: TITLE_BLOCK_MIN_CAP_MM, fits: fit.fits, at, widthMm: room });
  };
  if (printed.firm) centered("firm_name", printed.firm, top + 14, small ? 4.5 : 6);
  field(top + 32, "PROJECT", printed.project, 3, "project_name", 2);
  field(top + 47, "PROJECT NO.", printed.projectNumber, 2.8, "project_number");
  field(top + 62, "SHEET TITLE", sheet.title.toUpperCase(), 2.8, "sheet_title", 2);
  const extra = Object.keys(fields).filter((k) => !FIXED_FIELDS.has(k));
  const keys = [...FIELD_ORDER.filter((k) => fields[k]), ...extra.filter((k) => !(FIELD_ORDER as readonly string[]).includes(k)).sort()];
  const revisionsTop = drawRevisionTable(prims, sheet.props?.revisions ?? [], x, w, bottom - 70, small);
  const layout = titleFieldLayout(keys.filter((k) => fields[k]), top + 80, revisionsTop - 8);
  for (const { key, y } of layout.placed) field(y, FIELD_LABEL[key] ?? key.replace(/_/g, " ").toUpperCase(), fields[key] ?? "", 2.5, key);
  // #716: a field that doesn't fit is never dropped silently. The block says how many are left out, and the
  // `title-field-not-printing` lint names them.
  if (layout.omitted.length > 0 && layout.markY !== null) {
    const n = layout.omitted.length;
    prims.push({ kind: "text", at: { x: x + 3, y: layout.markY }, text: `+${n} FIELD${n === 1 ? "" : "S"} NOT SHOWN`, size: 1.8, anchor: "start", bold: true });
  }
  // The sheet's own issue revision (the last row of its revision table), not the model's save counter: a sheet is "Rev 3" because it was issued three times.
  const issued = sheet.props?.revisions?.at(-1);
  field(bottom - 62, "REVISION", issued ? issued.number : "NOT ISSUED", 2.5, "revision");
  prims.push({ kind: "line", a: { x, y: bottom - SHEET_NUMBER_BOX_MM }, b: { x: x + w, y: bottom - SHEET_NUMBER_BOX_MM }, pen: "medium" });
  prims.push({ kind: "text", at: { x: x + 3, y: bottom - 40 }, text: "SHEET NUMBER", size: 1.8, anchor: "start" });
  centered("sheet_number", sheet.number, bottom - 14, small ? 10 : 14);
  return fits;
}

