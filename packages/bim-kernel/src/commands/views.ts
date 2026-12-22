import { lengthLabelSchema, lengthLabelText } from "../length-label";
import { lengthText, paperLengthText, paperSizeText, unitSystemOf, type UnitSystem } from "../display-units";
import { pushTo } from "../collections";
import { cleanPolygon, polygonBounds } from "../drawing/polygon-clip";
import { z } from "zod";
import { canonicalJson } from "../canonical";
import { SHEET_PDF_FEATURE, pdfAspect, type SheetFigureSpec, figureNeedsInlineImages, sheetFigureSchema } from "../annotation/figures";
import { SHEET_INLINE_IMAGES_FEATURE } from "../drawing/inline-picture";
import { GRID_HEAD_MAX_LATERAL_MM, gridHeadSettings } from "../annotation/grid-heads";
import { sheetMarkupSpecSchema } from "../annotation/markups";
import { applyKeyedTextPatch, applyTextReplaces, textReplaceOpsSchema } from "../annotation/text-patch";
import { recomputeDerivedAfter } from "../derived";
import { guard, recordDirectTouched, refuseMissing, type ExecuteOk } from "../command-core";
import { decidingUndo, peerReads } from "../elements/feature";
import { peersReadStoredFeature } from "../schema-version/registry";
import { parseLinkedElementKey } from "../reference-geometry/index-geometry";
import { ANNOTATION_LINKED_ANCHORS_FEATURE } from "../reference-geometry/linked-anchors";
import { TAGS_MASK_LEADER_FEATURE } from "../organization/model";
import { PLACEMENT_ANCHORS_FEATURE } from "../contract-features";
import { DIAGRAM_FAULT_CURRENT_FEATURE, DIAGRAM_FILTERS_FEATURE, DIAGRAM_LINK_LOADS_FEATURE, DIAGRAM_SCHEMATIC_HINTS_FEATURE } from "../diagrams/definition";
import { viewGraphicsHintsRefusal, viewGraphicsRowByKey, type ViewGraphicsHints } from "../layout/view-graphics-point";
import { SCHEDULE_LIST_FILTER_OPS, SCHEDULE_VALUE_FILTER_OPS, normalizeScheduleDefinitionV2, staticScheduleSourceSchema } from "../schedules/definition";
import { SCHEDULE_AUTO_COUNT_FEATURE } from "../schedules/definition";
import { SCHEDULES_LIST_FILTERS_FEATURE, isListFilter, listFilterValues, singleFilterValue } from "../schedules/filter-list";
import { SCHEDULE_FOOTER_NOTE_MAX_LENGTH, SCHEDULE_FOOTER_NOTES_MAX_ITEMS } from "../schedules/engine/steps";
import {
  CUT_PATTERNS,
  DEFAULT_CUT_HEIGHT_MM,
  DEFAULT_DETAIL_SCALE,
  LINE_WEIGHTS,
  VISUAL_STYLES,
  VIEW_PROJECTIONS,
  PLAN_ORIENTATIONS,
  DEFAULT_PLAN_SCALE,
  scaleLabel,
  GRANULAR_HIDE_DRAFTING,
  GRANULAR_HIDE_DRAFTING_CATEGORIES,
  GRANULAR_HIDE_DRAFTING_CATEGORY,
  HIDE_DRAFTING,
  KNOWN_VIEW_TEMPLATE_KERNEL_KEYS,
  bakeResolvedTemplateProps,
  partitionHideDrafting,
  sheetPaperSize,
  SCHEDULE_CATEGORIES,
  SCHEDULE_FILTER_OPS,
  TITLE_BLOCK_TYPES,
  VIEW_CATEGORIES,
  VIEW_FLOOR_UNDERLAY_FEATURE,
  VIEW_SITE_IMAGERY_FEATURE,
  VIEW_3D_ANNOTATIONS_FEATURE,
  VIEW_GRID_HEADS_FEATURE,
  VIEW_HIDDEN_ELEMENTS_FEATURE,
  VIEW_PROFILE_FEATURE,
  VIEW_RANGE_AND_BROWSER_FEATURE,
  VIEW_TEMPLATE_LOCK_GROUP_KEYS,
  VIEW_TEMPLATE_LOCK_KEYS,
  VIEW_TEMPLATES_FEATURE,
  VIEW_TOP_REFS,
  VIEWPORT_NORTH_ARROW_OFFSET_FEATURE,
  VIEWPORT_TITLE_FEATURE,
  VIEWPORT_TITLES,
  type DrawingItem,
  type SheetProps,
  type ViewProps,
  type ViewTemplateElement,
  type ViewTemplateProps,
  type Viewport,
} from "../documents";
import { ALIGNMENT_GUIDES_FEATURE, TITLE_BLOCK_BORDERS_FEATURE, titleBlockNeedsInlineImages, titleBlockRowSchema } from "../drawing/title-block-definition";
import { viewAtmosphereSchema } from "../view-atmosphere";
import { VIEW_FLYTHROUGH_FEATURE, flythroughSchema } from "../flythrough";
import { cropForWindow, effectiveCrop, fitCrop, rectCenter, sectionDefaultCrop, viewCrop, viewWindow, windowPaperSize, type Rect } from "../crop";
import { distance, round, roundVec } from "../geometry";
import { KernelError, TrackedReader, isKind } from "../model";
import { markKnownIssues } from "../network";
import { disciplineSchema, isStoredDiscipline, partitionMembers, sharePartitionIndex } from "../partition";
import { checkStoredDisciplines } from "../elements/discipline-gate";
import { disciplineWriteProblem } from "../disciplines/registry";
import { draftElements } from "../store";
import { canonicalViewLevel } from "../levels";
import { fieldBlockSpecSchema } from "../blocks/schema";
import { checkEdit } from "../validate";
import {
  asElementId,
  DEFAULT_PARTITION,
  type BimElement,
  type Discipline,
  type ElementId,
  type ModelSettings,
  type ModelState,
  type Partition,
  type Sheet,
  type Vec2,
  type ViewElement,
} from "../types";
import type { AuthoredWrite, ExecuteResult } from "../commands";
import { siteOf } from "../site";
import { viewRotationDeg } from "../drawing/north";
import { normalizeWorkingAngleDeg } from "../work-frame";
import { noteLabel, richTextNoteSchema } from "../annotation/rich-text";
import { executeTextNoteCommand, isTextNoteCommand, textNoteCommandSchemas } from "../annotation/text-note-commands";
import { DOCUMENT_FIELDS, documentFieldValue, propValue } from "../document-fields";
import { BOX_EDGE_ANCHORS, dimensionPointRange, dimSpecSchema, tagSpecNeedsMaskLeaderPeers, tagSpecSchema, tagStyleCategoryOf, type DimSpec, type TagSpec } from "../annotation/annotations";
import { DRAFTING_COMPONENT_OPTIONS_FEATURE, componentFormOf, componentOptionProblems } from "../annotation/component-forms";
import { DRAFTING_CAD_STANDARDS_FEATURE, DRAFTING_CALLOUTS_FEATURE, DRAFTING_CATEGORIES, battSpecSchema, componentPlacementSchema, detailComponent, detailPointRange, lineStyleSchema, regionFillNeedsCadStandards, regionFillSchema } from "../annotation/detailing";
import { carryOrganization, organizationOf, viewOrganizationProblem } from "../organization/model";
import { carryClassIndexes } from "../registry/recognition";
import { carryRevision } from "../revision-carry";
import { LINKED_HIDDEN_ELEMENTS_UNREAD, VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE, hidesLinkedElements } from "../reference-display";
import { viewVisibilityFields } from "../view-visibility";
import { boxFollowingPlanCrop, view3dPropsProblem, view3dPropsShape, withDefault3d, withoutWorking } from "../view3d";
import { MIN_MEASURABLE_RATIO, dimension3d, lockedViewWords, unmeasurableWords, view3dAnnotationProblem, view3dDimensionProblem } from "../annotation/view3d-anchors";
import { executeView3dCommand, isView3dCommand, view3dCommandSchemas } from "./view3d";
import { formScheduleSchema } from "../schedules/forms/types";
import { sheetTableGraphicsSchema } from "../drawing/table-graphics";
import { UNIT_CODES, type UnitCode } from "../registry/units";
import { diagramDefinitionSchema, diagramHintsSchema } from "../diagrams/definition";
import { SYSTEM_LINE_PATTERNS } from "../routing/system-graphics";
import { categoryOverridesWritable } from "../categories/feature";
import { VIEW_SCHEMATIC_DETAIL_FEATURE, VIEW_SYMBOL_SCALE_FEATURE } from "../categories/types";
import { DETAIL_GROUP_MAX_LENGTH, ELEMENT_ID_MAX_LENGTH, isRegistryIdShape } from "../ids";
import { DETAIL_SOURCE_FEATURE, detailSourceSchema } from "../annotation/detail-source";
import { diagramItemsOf } from "../diagrams/evaluate";
import { diagramKindStoreRefusal } from "../diagrams/kinds";
import { derivedId } from "../derived-id";

/**
 * Views and sheets commands: create and change plan, ceiling, section, 3D and
 * drawing-only detail views; create sheets; place views on sheets as
 * viewports; and draw notes, lines, rectangles, revision clouds and detail
 * linework. Same rules as every other command: validated against the head,
 * idempotent by request key, expected revision, attributed, and undoable with
 * `restore_document_elements` (which refuses if someone changed the element since).
 *
 * Removal is a `deleted` flag, so undo can bring a view back with its id and
 * everything that pointed at it.
 */

/** Zone every view, sheet and sheet item lives in, so an area load can include or skip documents. */
export const DOCUMENT_ZONE = "documents";
/** Level for documents not tied to a level (sheets, 3D and detail views). */
export const PROJECT_DOCUMENT_LEVEL = "project";
/** Shortest section cut, and the smallest viewport frame. */
const MIN_SECTION_MM = 300;
const MIN_VIEWPORT_PAPER_MM = 10;

const id = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);
const vec2 = z.object({ x: z.number().finite(), y: z.number().finite() });
/** Longest view name (plans, sections, schedules and static tables, drafting views), characters after trimming. */
export const VIEW_NAME_MAX_CHARS = 120;
/** Longest sheet name and sheet number, characters after trimming. */
export const SHEET_NAME_MAX_CHARS = 200;
export const SHEET_NUMBER_MAX_CHARS = 40;
const name = z.string().trim().min(1).max(VIEW_NAME_MAX_CHARS);
const scale = z.number().positive().max(100000);

const sectionSchema = z.object({
  start: vec2,
  end: vec2,
  direction: z.union([z.literal(1), z.literal(-1)]),
  depthMm: z.number().positive().max(300000),
  headExtMm: z.number().finite().min(-50000).max(50000).optional(),
  tailExtMm: z.number().finite().min(-50000).max(50000).optional(),
  splitGap: z.boolean().optional(),
  referencingViewId: id.optional(),
  showInDisciplines: z.array(z.string().min(1).max(64)).max(20).readonly().optional(),
});

const profileSeriesSchema = z
  .object({
    id,
    label: z.string().trim().min(1).max(120),
    points: z.array(z.object({ stationMm: z.number().finite(), elevationMm: z.number().finite() }).strict()).max(2000).readonly(),
    style: z.enum(["solid", "dashed", "halftone"]).optional(),
    pen: z.enum(LINE_WEIGHTS).optional(),
  })
  .strict();

const profileStructureSchema = z
  .object({
    id,
    label: z.string().trim().min(1).max(120),
    stationMm: z.number().finite(),
    topMm: z.number().finite(),
    bottomMm: z.number().finite(),
    widthMm: z.number().positive().max(50000).optional(),
    inverts: z
      .array(z.object({ label: z.string().trim().min(1).max(60), elevationMm: z.number().finite() }).strict())
      .max(20)
      .readonly()
      .optional(),
  })
  .strict();

const profileRunSchema = z
  .object({
    id,
    label: z.string().trim().min(1).max(120).optional(),
    startStationMm: z.number().finite(),
    startInvertMm: z.number().finite(),
    endStationMm: z.number().finite(),
    endInvertMm: z.number().finite(),
    diameterMm: z.number().nonnegative().max(20000),
    slopeLabel: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

const profileCrossingSchema = z
  .object({
    id,
    label: z.string().trim().min(1).max(120),
    stationMm: z.number().finite(),
    elevationMm: z.number().finite(),
    diameterMm: z.number().positive().max(20000),
  })
  .strict();

const profileBandSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    values: z
      .array(z.object({ stationMm: z.number().finite(), text: z.string().trim().max(40) }).strict())
      .max(500)
      .readonly(),
  })
  .strict();

const profileViewSpecSchema = z
  .object({
    horizontalScale: scale,
    verticalScale: scale,
    startStationMm: z.number().finite(),
    endStationMm: z.number().finite(),
    minElevationMm: z.number().finite(),
    maxElevationMm: z.number().finite(),
    stationMajorStepMm: z.number().positive().max(10_000_000).optional(),
    elevationMajorStepMm: z.number().positive().max(1_000_000).optional(),
    stationStyle: z.enum(["us_feet", "metric"]).optional(),
    alignmentId: id.optional(),
    series: z.array(profileSeriesSchema).max(50).readonly().optional(),
    structures: z.array(profileStructureSchema).max(500).readonly().optional(),
    runs: z.array(profileRunSchema).max(500).readonly().optional(),
    crossings: z.array(profileCrossingSchema).max(500).readonly().optional(),
    bands: z.array(profileBandSchema).max(20).readonly().optional(),
  })
  .strict();


const scheduleField = z.string().trim().min(1).max(80);
const scheduleSchema = z
  .object({
    category: z.enum(SCHEDULE_CATEGORIES),
    title: z.string().trim().min(1).max(120).optional(),
    columns: z
      .array(z.object({ field: scheduleField, heading: z.string().trim().min(1).max(60).optional(), widthMm: z.number().min(8).max(200).optional() }).strict())
      .min(1)
      .max(20)
      .readonly(),
    sort: z.array(z.object({ field: scheduleField, descending: z.boolean().optional() }).strict()).max(4).readonly().optional(),
    filters: z.array(z.object({ field: scheduleField, op: z.enum(SCHEDULE_FILTER_OPS), value: z.string().max(120) }).strict()).max(8).readonly().optional(),
    level: z.string().min(1).max(40).optional(),
    itemize: z.boolean().optional(),
    textSizeMm: z.number().min(1.5).max(6).optional(),
    emptyText: z.string().trim().max(60).optional(),
    graphics: sheetTableGraphicsSchema.optional(),
  })
  .strict();

/** A v2 schedule (`ScheduleDefinitionV2`) as a command carries it: the shape only. What its paths and formulas mean is the schedule engine's to check when it opens. */
const schedulePath = z.string().trim().min(1).max(200);
const scheduleFormula = z.string().trim().min(1).max(4000);
const scheduleColumnBase = {
  id: z.string().trim().min(1).max(80),
  heading: z.string().trim().min(1).max(60).optional(),
  // Checked when parsed, not when this module loads: registry/units sits in an import cycle with this file in the app bundle.
  unit: z.custom<UnitCode>((v) => typeof v === "string" && (UNIT_CODES as readonly string[]).includes(v), { message: "That is not a unit MutinyBIM knows (use a code such as cfm, MBH, ft)" }).optional(),
  precision: z.discriminatedUnion("kind", [z.object({ kind: z.literal("decimals"), digits: z.number().int().min(0).max(6) }).strict(), z.object({ kind: z.literal("fraction"), denominator: z.union([z.literal(2), z.literal(4), z.literal(8), z.literal(16), z.literal(32), z.literal(64)]) }).strict()]).optional(),
  total: z.boolean().optional(),
  hideWhenEmpty: z.boolean().optional(),
  width: z.number().finite().min(20).max(2000).optional(),
  widthMm: z.number().min(8).max(200).optional(),
  highlights: z.array(z.object({ when: scheduleFormula, tone: z.enum(["warning", "danger"]), reason: z.string().trim().min(1).max(200) }).strict()).max(8).readonly().optional(),
};
/** One condition: a single value, or a list of them for `in` and `not_in`. */
const scheduleFilter = z.discriminatedUnion("op", [
  z.object({ path: schedulePath, op: z.enum(SCHEDULE_VALUE_FILTER_OPS), value: singleFilterValue }).strict(),
  z.object({ path: schedulePath, op: z.enum(SCHEDULE_LIST_FILTER_OPS), value: listFilterValues }).strict(),
]);

export const scheduleV2ObjectSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    source: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("classes"),
          classes: z.array(z.string().trim().min(1).max(80)).min(1).max(100).readonly(),
          includeSubclasses: z.boolean(),
          scope: z
            .object({
              levels: z.array(z.string().trim().min(1).max(40)).max(200).readonly().optional(),
              systems: z.array(z.string().trim().min(1).max(80)).max(200).readonly().optional(),
              zones: z.array(z.string().trim().min(1).max(80)).max(200).readonly().optional(),
              rooms: z.array(z.string().trim().min(1).max(80)).max(500).readonly().optional(),
              phase: z.string().trim().min(1).max(80).optional(),
              links: z.boolean().optional(),
            })
            .strict()
            .optional(),
        })
        .strict(),
      z.object({ kind: z.literal("related"), from: id, relationship: z.string().trim().min(1).max(80), depth: z.number().int().min(1).max(8).optional() }).strict(),
      z.object({ kind: z.literal("catalog"), catalog: z.string().trim().min(1).max(80) }).strict(),
      staticScheduleSourceSchema,
    ]),
    columns: z
      .array(
        z.discriminatedUnion("kind", [
          z.object({ ...scheduleColumnBase, kind: z.literal("field"), path: schedulePath }).strict(),
          z.object({ ...scheduleColumnBase, kind: z.literal("parameter"), path: schedulePath }).strict(),
          z.object({ ...scheduleColumnBase, kind: z.literal("formula"), expression: scheduleFormula, calculation: z.string().trim().min(1).max(120).optional() }).strict(),
          z.object({ ...scheduleColumnBase, kind: z.literal("aggregate"), fn: z.enum(["sum", "count", "min", "max", "avg", "list"]), relationship: z.string().trim().min(1).max(80), path: schedulePath.optional() }).strict(),
          z.object({ ...scheduleColumnBase, kind: z.literal("expand"), relationship: z.string().trim().min(1).max(80), columns: z.array(schedulePath).min(1).max(20).readonly(), paper: z.enum(["nested", "summary", "hidden"]) }).strict(),
        ]),
      )
      .min(1)
      .max(60)
      .readonly(),
    filters: z.array(scheduleFilter).max(16).readonly(),
    sort: z.array(z.object({ path: schedulePath, direction: z.enum(["asc", "desc"]) }).strict()).max(8).readonly(),
    groups: z.array(z.object({ path: schedulePath, header: z.boolean(), footer: z.boolean(), totals: z.boolean() }).strict()).max(4).readonly(),
    grandTotals: z.boolean(),
    itemize: z.boolean(),
    showAutoCount: z.boolean().optional(),
    presentation: z.discriminatedUnion("kind", [z.object({ kind: z.literal("list") }).strict(), z.object({ kind: z.literal("form"), template: z.string().trim().min(1).max(80), form: formScheduleSchema.optional() }).strict()]),
    display: z.object({ profile: z.string().trim().min(1).max(80).optional(), textSizeMm: z.number().min(1.5).max(6), emptyText: z.string().trim().max(60), graphics: sheetTableGraphicsSchema.optional() }).strict(),
    pins: z.array(z.object({ id: z.string().min(1).max(120), type: z.string().min(1).max(40).optional(), revision: z.number().int().min(1), contentHash: z.string().min(1).max(100), body: z.unknown() }).strict()).max(100).readonly().optional(),
    footerNotes: z.array(z.string().trim().min(1).max(SCHEDULE_FOOTER_NOTE_MAX_LENGTH)).max(SCHEDULE_FOOTER_NOTES_MAX_ITEMS).readonly().optional(),
  })
  .strict();

export const scheduleV2Schema = z.preprocess(normalizeScheduleDefinitionV2, scheduleV2ObjectSchema);

const calloutSpecSchema = z
  .object({
    viewId: id,
    label: z.string().trim().min(1).max(12).optional(),
    boundary: z.array(vec2).min(3).max(200).readonly().optional(),
    showLabel: z.boolean().optional(),
  })
  .strict();

const revisionEntrySchema = z
  .object({ number: z.string().trim().min(1).max(10), date: z.string().trim().min(1).max(20), description: z.string().trim().min(1).max(80) })
  .strict();

const revisionsSchema = z.array(revisionEntrySchema).max(20).readonly();

const revisionPatchSchema = z
  .object({
    /** Insert new revision rows or update existing rows matching `number` in place. */
    upsert: z.array(revisionEntrySchema).min(1).max(20).optional(),
    /** Remove revision rows by revision `number`. */
    remove: z.array(z.string().trim().min(1).max(10)).min(1).max(20).optional(),
    /** Targeted find-and-replace inside individual revision descriptions by revision `number`. */
    replace: z
      .array(z.object({ number: z.string().trim().min(1).max(10), replace: textReplaceOpsSchema }).strict())
      .min(1)
      .max(20)
      .optional(),
  })
  .strict();

/**
 * A category id: a view category, a class (`mep.electrical_device`, a pack's
 * `fp.sprinkler_head`), `service:<id>`, `drafting:<id>`. Any registry id is
 * kept, known to this release or not, so a view saved by a newer peer loses
 * nothing here (round 5b A2/E3).
 */
const categoryIdSchema = z.string().refine(isRegistryIdShape, "a category id such as electrical_devices, mep.lighting_fixture or service:grease_waste");
const categoryOverrideSchema = z
  .object({
    visible: z.boolean(),
    halftone: z.boolean(),
    lineWeights: z.object({ cut: z.enum(LINE_WEIGHTS), projection: z.enum(LINE_WEIGHTS) }).partial().strict(),
    pattern: z.enum(SYSTEM_LINE_PATTERNS),
    colour: z.string().regex(/^#[0-9a-f]{6}$/i, "a colour as #rrggbb"),
    planSymbol: z.boolean(),
    maskBeneath: z.boolean(),
    transparency: z.number().finite().min(0).max(1),
    detailLevel: z.enum(["coarse", "medium", "fine"]),
    singleLineBelowMm: z.number().finite().min(0).max(3000),
  })
  .partial()
  .strict();
/** At most this many categories carry overrides in one view (the registry lists a few hundred). */
const MAX_CATEGORY_OVERRIDES = 500;

/** A floor plan's site aerial setting as stored (`ViewSiteImagery`). */
const siteImagerySchema = z.object({ show: z.boolean(), opacityPct: z.number().finite().min(10).max(100).optional(), halftone: z.boolean().optional() }).strict();

/** How a plan prints its grid heads: automatic jogging on or off, and heads placed by hand (paper mm from the grid line, within the sheet's reach). */
const gridHeadsSchema = z
  .object({
    auto: z.boolean().optional(),
    manual: z.record(id, z.object({ a: z.number().finite().min(-GRID_HEAD_MAX_LATERAL_MM).max(GRID_HEAD_MAX_LATERAL_MM).optional(), b: z.number().finite().min(-GRID_HEAD_MAX_LATERAL_MM).max(GRID_HEAD_MAX_LATERAL_MM).optional() }).strict()).refine((o) => Object.keys(o).length <= 512, "Place heads on at most 512 grids in a view.").optional(),
  })
  .strict();

const viewPropsPatchObject = z
  .object({
    level: z.string().min(1).max(40),
    levelElevationMm: z.number().finite().min(-100000).max(1000000),
    scale,
    cutHeightMm: z.number().finite().min(0).max(30000),
    viewDepthMm: z.number().finite().min(0).max(30000),
    /** null: no lower limit again. */
    viewBottomMm: z.number().finite().min(-30000).max(30000).nullable(),
    /** null: no upper limit again. Negative offsets are allowed when `viewTopRef` is `"level_above"`. */
    viewTopMm: z.number().finite().min(-30000).max(60000).nullable(),
    /** null: reset to default automatic/associated behavior. */
    viewTopRef: z.enum(VIEW_TOP_REFS).nullable(),
    /** Ceiling plans: draw floor-level doors, swings, devices, and casework below the cut plane as a screened coordination underlay. */
    showFloorUnderlay: z.boolean(),
    /** Floor plans: the site's aerial/ortho imagery under the linework; null switches it off again. */
    siteImagery: siteImagerySchema.nullable(),
    /** null: detach any bound view template. */
    viewTemplateId: id.nullable(),
    /** null: clear explicit browser group. */
    browserGroup: z.string().trim().min(1).max(80).nullable(),
    /** null: clear explicit browser sort order. */
    sortOrder: z.number().finite().nullable(),
    discipline: disciplineSchema.nullable(),
    hiddenCategories: z.array(z.enum(VIEW_CATEGORIES)).max(VIEW_CATEGORIES.length),
    hiddenElementIds: viewVisibilityFields.hiddenElementIds,
    /** null: forget where a placed detail came from. */
    detailSource: detailSourceSchema.nullable(),
    showClearanceLabels: z.boolean(),
    hideDeviceMarks: z.boolean(),
    /** Grid head jogging and hand-placed heads; `null` returns to automatic jogging. Offsets are paper mm from the grid line. */
    gridHeads: gridHeadsSchema.nullable(),
    hiddenDraftingCategories: z.array(z.enum(DRAFTING_CATEGORIES)).max(DRAFTING_CATEGORIES.length),
    hiddenDrafting: z.array(z.enum(GRANULAR_HIDE_DRAFTING)).max(GRANULAR_HIDE_DRAFTING.length),
    hideDrafting: z.array(z.enum(HIDE_DRAFTING)).max(HIDE_DRAFTING.length),
    references: viewVisibilityFields.references,
    linkedHiddenLines: z.boolean(),
    linkedMinObjectMm: z.number().finite().min(0).max(3000),
    detailLevel: z.enum(["coarse", "medium", "fine"]),
    showLineCodes: z.boolean(),
    offsetStackedRuns: z.boolean(),
    /** Plans: paper-space spacing between visually offset stacked single-line runs (paper mm, 0.6–6.0). */
    stackedRunSpacingMm: z.number().finite().min(0.6).max(6),
    /** Plans: emit a combined multi-line callout tag listing each stacked single-line run's service code, size, and elevation. */
    stackedRunCallout: z.boolean(),
    gridHeadOffsetsMm: z.record(id, z.number().finite().min(-50).max(50)).refine((o) => Object.keys(o).length <= 512, "Offset at most 512 grid heads in a view."),
    showReferenceDisciplines: z.array(z.string().min(1).max(64)).max(20),
    /** Plans: multiplier for annotative paper-space symbols and `minPaperMm` floors (0.5–3.0). */
    symbolScale: z.number().finite().min(0.5).max(3),
    visualStyle: z.enum(VISUAL_STYLES),
    showHiddenLines: z.boolean(),
    hiddenLineCategories: z.array(z.enum(VIEW_CATEGORIES)).max(VIEW_CATEGORIES.length),
    lineWeights: z.partialRecord(z.enum(VIEW_CATEGORIES), z.object({ cut: z.enum(LINE_WEIGHTS), projection: z.enum(LINE_WEIGHTS) }).partial().strict()),
    /** Visibility/Graphics per category. Replaces the whole setting; {} clears it. */
    categoryOverrides: z.record(categoryIdSchema, categoryOverrideSchema).refine((o) => Object.keys(o).length <= MAX_CATEGORY_OVERRIDES, `A view can set at most ${MAX_CATEGORY_OVERRIDES} categories.`),
    cutPattern: z.enum(CUT_PATTERNS),
    section: sectionSchema,
    profile: profileViewSpecSchema,
    cropView: z.boolean(),
    /** Optional closed polygonal crop boundary (model mm, >= 3 vertices); null resets to the plain rectangle. */
    cropPolygon: z.array(vec2).min(3).max(200).nullable(),
    showCropBox: z.boolean(),
    annotationCrop: z.boolean(),
    annotationCropOffsetMm: z.number().finite().min(0).max(100),
    levelLeftExtMm: z.number().finite().min(-20).max(120),
    levelRightExtMm: z.number().finite().min(-20).max(120),
    phaseId: id,
    phaseFilterId: id,
    groupDisplay: z.record(id, z.enum(["show", "halftone", "hide"])),
    orientation: z.enum(PLAN_ORIENTATIONS),
    /** This view's own working angle; null goes back to the model's. */
    workingAngleDeg: z.number().finite().min(-3600).max(3600).nullable(),
    projection: z.enum(VIEW_PROJECTIONS),
    /** Saved 3D views: freeze the camera, projection and crop box so the view can take notes, tags and dimensions. */
    locked: z.boolean(),
    schedule: scheduleSchema,
    formSchedule: formScheduleSchema,
    /** A v2 schedule: classes, typed columns (fields, formulas, aggregates, expand), groups, list or form. */
    scheduleV2: scheduleV2Schema,
    diagram: diagramDefinitionSchema,
    /** Partial hints merged in place into an existing live diagram view's `diagram.hints`. */
    diagramHints: diagramHintsSchema,
    /** Model element ids linked to this view for staleness alerts; null or [] clears them. */
    linkedElementIds: z.array(id).max(500).nullable(),
    /** System/service ids linked to this view for staleness alerts; null or [] clears them. */
    linkedSystemIds: z.array(id).max(200).nullable(),
    /** Model revision when this view's linked details were last reviewed; null clears it. */
    lastReviewedRevision: z.number().int().min(0).nullable(),
    /** 3D views: saved lighting preset, solar date/time, HDRI environment, exposure, emitter override, and site-context visibility; null clears it. */
    atmosphere: viewAtmosphereSchema.nullable(),
    /** 3D views: a saved presentation flythrough (shots, captions, title cards, soundtrack); null clears it. */
    flythrough: flythroughSchema.nullable(),
  })
  .partial()
  // An add-on's record under its view graphics row's `hintsKey` passes through to the row's own schema; any other key is refused by name.
  .catchall(z.unknown());

const KERNEL_VIEW_PROP_KEYS: ReadonlySet<string> = new Set(Object.keys(viewPropsPatchObject.shape));

/** What a view setting command takes: the kernel's fields, and each add-on record read by its row's schema where commands are read. */
const viewPropsPatch = viewPropsPatchObject.superRefine((patch, ctx) => {
  for (const [key, value] of Object.entries(patch)) {
    if (KERNEL_VIEW_PROP_KEYS.has(key) || value === undefined) continue;
    const row = viewGraphicsRowByKey(key);
    if (!row) {
      ctx.addIssue({ code: "custom", message: `Unrecognized key: "${key}" (no add-on loaded here keeps a view setting by that name)`, path: [key] });
      continue;
    }
    const parsed = row.hintsSchema?.safeParse(value);
    for (const issue of parsed && !parsed.success ? parsed.error.issues : []) ctx.addIssue({ code: "custom", message: issue.message, path: [key, ...issue.path.map((p) => (typeof p === "symbol" ? String(p) : p))] });
  }
});

/** A set_view_properties change: present fields replace; `discipline: null` clears it. Add-ons' records (`ViewGraphicsHints`) replace whole. */
export type ViewPropsPatch = z.infer<typeof viewPropsPatch> & ViewGraphicsHints;

const GRID_HEADS_UNREAD = "Grid head settings can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.";

/** Older peers can edit a scale or symbol without touching grid heads. A null reset writes auto. */
function checkGridHeadsPatch(gridHeads: unknown, viewId: string): void {
  if (gridHeads !== undefined && !peerReads(VIEW_GRID_HEADS_FEATURE)) fail(GRID_HEADS_UNREAD, [viewId]);
}

const LIST_FILTERS_UNREAD = "Schedule filters with several values can't be saved yet: the model server, or another page open on this model, is an older version. Try again once it is updated.";

/** Shared by writes, document restore and collaborative undo. Preserve settings
 * when only an unrelated field changes, even with an older peer connected. */
export function documentRestoreRefusal(restored: BimElement, current: BimElement | undefined): string | null {
  if (restored.kind === "sheet" && !restored.deleted && restored.props) {
    return titleBlockSettingsRefusal(restored.props, current?.kind === "sheet" && !current.deleted ? current.props : undefined);
  }
  if ((restored.kind !== "view" && restored.kind !== "view_template") || restored.deleted) return null;
  const existing = current?.kind === restored.kind && !current.deleted ? current.props : undefined;
  if (restored.props?.gridHeads && !peersReadStoredFeature(VIEW_GRID_HEADS_FEATURE)) {
    if (!existing?.gridHeads || canonicalJson(existing.gridHeads) !== canonicalJson(restored.props.gridHeads)) return GRID_HEADS_UNREAD;
  }
  if (restored.kind === "view" && restored.props?.scheduleV2?.showAutoCount !== undefined && !peersReadStoredFeature(SCHEDULE_AUTO_COUNT_FEATURE)) {
    const previous = current?.kind === "view" && !current.deleted ? current.props?.scheduleV2 : undefined;
    if (previous?.showAutoCount !== restored.props.scheduleV2.showAutoCount) return "Update the model server and all open pages before changing the automatic Count column.";
  }
  if (restored.kind === "view" && restored.props?.scheduleV2?.filters.some(isListFilter) && !peersReadStoredFeature(SCHEDULES_LIST_FILTERS_FEATURE)) {
    const previous = current?.kind === "view" && !current.deleted ? current.props?.scheduleV2 : undefined;
    if (!previous || canonicalJson(previous.filters) !== canonicalJson(restored.props.scheduleV2.filters)) return LIST_FILTERS_UNREAD;
  }
  return null;
}

/** Every key the kernel doesn't name must be a view graphics row's record in force, saved as that row allows on this view. */
function checkViewGraphicsPatch(viewType: ViewElement["viewType"], patch: Readonly<Record<string, unknown>> | undefined, viewId: string): void {
  checkGridHeadsPatch(patch?.gridHeads, viewId);
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (KERNEL_VIEW_PROP_KEYS.has(key) || value === undefined) continue;
    const refusal = viewGraphicsHintsRefusal(key, value, viewType);
    if (refusal !== null) fail(refusal, [viewId]);
  }
}

const crop = z.object({ min: vec2, max: vec2 });

const fields = z.record(z.string().min(1).max(40), z.string().max(200));

function checkPdfFrame(figure: SheetFigureSpec | undefined, points: readonly { x: number; y: number }[], id: string) {
  if (figure?.kind !== "pdf") return;
  if (!peerReads(SHEET_PDF_FEATURE)) fail("Update the model server before placing PDF pages.", [id]);
  const [a, b] = points;
  if (!a || !b || points.length !== 2) fail("A PDF page needs two frame corners.", [id]);
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  const ratio = pdfAspect(figure.pdf);
  if (!width || !height || !Number.isFinite(ratio) || ratio <= 0 || Math.abs(width - height * ratio) > 0.01 * Math.max(1, ratio)) {
    fail("Resize the PDF proportionally to its cropped page.", [id]);
  }
}

const drawingShape = z.enum(["text", "line", "rect", "cloud", "dimension", "tag", "arc", "circle", "polyline", "spline", "region", "component", "repeat", "batt", "callout", "figure", "field_block", "markup"]);

/** What `restore_document_elements` may write back: the four document kinds, as committed. */
// Restore puts back a record as stored, so it reads any stored discipline; the partition write gate refuses a new one the server can't store.
const partitionSchema = z.object({ level: z.string().min(1).max(40), zone: z.string().min(1).max(40), discipline: z.custom<Discipline>(isStoredDiscipline, "Not a discipline") });
const base = { id, version: z.number().int().min(0), authoredRev: z.record(z.string(), z.number()), partition: partitionSchema.optional(), deleted: z.boolean().optional() };
const documentRecord = z.discriminatedUnion("kind", [
  z.object({
    ...base,
    kind: z.literal("view"),
    name,
    viewType: z.enum(["floor_plan", "ceiling_plan", "section", "elevation", "three_d", "schedule", "detail", "profile"]),
    cropMin: vec2,
    cropMax: vec2,
    props: viewPropsPatchObject.extend({ detailSource: detailSourceSchema, discipline: disciplineSchema, workingAngleDeg: z.number().finite().min(-45).max(45), viewBottomMm: z.number().finite().min(-30000).max(30000), viewTopMm: z.number().finite().min(-30000).max(60000), viewTopRef: z.enum(VIEW_TOP_REFS), browserGroup: z.string().trim().min(1).max(80), sortOrder: z.number().finite(), viewTemplateId: id.transform(asElementId), cropPolygon: z.array(vec2).min(3).max(200).readonly(), linkedElementIds: z.array(id.transform(asElementId)).max(500).readonly(), linkedSystemIds: z.array(id.transform(asElementId)).max(200).readonly(), lastReviewedRevision: z.number().int().min(0), atmosphere: viewAtmosphereSchema, flythrough: flythroughSchema, siteImagery: siteImagerySchema, gridHeads: gridHeadsSchema, ...view3dPropsShape }).partial().optional(),
  }),
  z.object({
    ...base,
    kind: z.literal("view_template"),
    name,
    description: z.string().max(400).optional(),
    viewTypes: z.array(z.enum(["floor_plan", "ceiling_plan", "section", "elevation", "three_d", "detail", "schedule", "profile"])).max(8).optional(),
    locks: z.array(z.enum(VIEW_TEMPLATE_LOCK_KEYS)).max(VIEW_TEMPLATE_LOCK_KEYS.length),
    props: viewPropsPatchObject.extend({ detailSource: detailSourceSchema, discipline: disciplineSchema, workingAngleDeg: z.number().finite().min(-45).max(45), viewBottomMm: z.number().finite().min(-30000).max(30000), viewTopMm: z.number().finite().min(-30000).max(60000), viewTopRef: z.enum(VIEW_TOP_REFS), browserGroup: z.string().trim().min(1).max(80), sortOrder: z.number().finite(), atmosphere: viewAtmosphereSchema, siteImagery: siteImagerySchema, gridHeads: gridHeadsSchema }).partial(),
    sourceLibraryId: z.string().min(1).max(200).optional(),
  }),
  z.object({
    ...base,
    kind: z.literal("sheet"),
    number: z.string().min(1).max(40),
    title: z.string().min(1).max(200),
    viewIds: z.array(id).max(500),
    props: z.object({ titleBlock: z.enum(TITLE_BLOCK_TYPES).optional(), titleBlockRow: titleBlockRowSchema.optional(), showAlignmentGuides: z.boolean().optional(), fields: fields.optional(), revisions: revisionsSchema.optional(), discipline: z.string().min(1).max(64).optional(), group: z.string().min(1).max(80).optional(), sortOrder: z.number().finite().optional() }).optional(),
  }),
  z.object({ ...base, kind: z.literal("viewport"), sheetId: id, viewId: id, center: vec2, size: vec2, scale, northArrow: z.boolean().optional(), northArrowOffsetMm: vec2.optional(), titleOffsetMm: vec2.optional(), titleRuleMm: z.number().finite().min(20).max(600).optional(), title: z.enum(VIEWPORT_TITLES).optional() }),
  z.object({
    ...base,
    kind: z.literal("drawing_item"),
    ownerId: id,
    shape: drawingShape,
    points: z.array(vec2).min(1).max(500),
    text: z.string().max(500).optional(),
    textSize: z.number().positive().max(50).optional(),
    note: richTextNoteSchema.optional(),
    dim: dimSpecSchema.optional(),
    tag: tagSpecSchema.optional(),
    callout: calloutSpecSchema.optional(),
    lineStyle: lineStyleSchema.optional(),
    closed: z.boolean().optional(),
    ccw: z.boolean().optional(),
    fill: regionFillSchema.optional(),
    component: componentPlacementSchema.optional(),
    batt: battSpecSchema.optional(),
    category: z.enum(DRAFTING_CATEGORIES).optional(),
    detailGroup: z.string().min(1).max(DETAIL_GROUP_MAX_LENGTH).optional(),
    pinned: z.boolean().optional(),
    figure: sheetFigureSchema.optional(),
    block: fieldBlockSpecSchema.optional(),
    markup: sheetMarkupSpecSchema.optional(),
  }),
]);
type DocumentRecord = z.infer<typeof documentRecord>;

/** A view, view template, sheet, viewport or drawing item as `restore_document_elements` takes it back (null for any other kind). */
export function toDocumentRecord(el: BimElement): DocumentRecord | null {
  if (el.kind !== "view" && el.kind !== "view_template" && el.kind !== "sheet" && el.kind !== "viewport" && el.kind !== "drawing_item") return null;
  const parsed = documentRecord.safeParse(JSON.parse(canonicalJson(el)));
  return parsed.success ? parsed.data : null;
}

const viewTemplateTypeEnum = z.enum(["floor_plan", "ceiling_plan", "section", "elevation", "three_d", "detail", "schedule", "profile"]);
const viewTemplateLockEnum = z.enum(VIEW_TEMPLATE_LOCK_KEYS);

export const viewCommandSchemas = [
  z.object({
    type: z.literal("create_view_template"),
    viewTemplateId: id,
    name,
    description: z.string().max(400).optional(),
    viewTypes: z.array(viewTemplateTypeEnum).max(8).optional(),
    locks: z.array(viewTemplateLockEnum).max(VIEW_TEMPLATE_LOCK_KEYS.length),
    props: viewPropsPatch,
    sourceLibraryId: z.string().min(1).max(200).optional(),
  }),
  z.object({
    type: z.literal("update_view_template"),
    viewTemplateId: id,
    name: name.optional(),
    description: z.string().max(400).nullable().optional(),
    viewTypes: z.array(viewTemplateTypeEnum).max(8).nullable().optional(),
    locks: z.array(viewTemplateLockEnum).max(VIEW_TEMPLATE_LOCK_KEYS.length).optional(),
    props: viewPropsPatch.optional(),
  }),
  z.object({
    type: z.literal("delete_view_template"),
    viewTemplateId: id,
  }),
  z.object({
    type: z.literal("create_view"),
    viewId: id,
    name,
    viewType: z.enum(["floor_plan", "ceiling_plan", "section", "elevation", "three_d", "detail", "schedule", "profile"]),
    crop: crop.optional(),
    props: viewPropsPatch.optional(),
  }),
  z.object({ type: z.literal("rename_view"), viewId: id, name }),
  z.object({ type: z.literal("duplicate_view"), viewId: id, newViewId: id, name: name.optional() }),
  z.object({
    type: z.literal("delete_view"),
    viewId: id,
    /** refuse (default): a view on a sheet is not removed; remove_from_sheet: its viewport goes too. */
    placed: z.enum(["refuse", "remove_from_sheet"]).optional(),
  }),
  z.object({
    type: z.literal("set_view_properties"),
    viewId: id,
    props: viewPropsPatch,
    crop: crop.optional(),
    keepViewportCenter: z.boolean().optional(),
    /** When detaching (`props.viewTemplateId: null`), discard locked template settings instead of baking them into the view. Absent/false: preserve resolved settings. */
    resetTemplateProps: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("set_view_crop"),
    viewId: id,
    /** The crop box in the view's own frame: plan mm; sections along-cut mm by elevation mm. */
    crop: crop.optional(),
    /** Optional custom closed polygon crop boundary (model mm, >= 3 vertices); null clears back to rectangular crop. */
    cropPolygon: z.array(vec2).min(3).max(200).nullable().optional(),
    /** Set the crop box to fit the view's content (model on its level, or a detail view's drawing). */
    fit: z.literal(true).optional(),
    cropView: z.boolean().optional(),
    showCropBox: z.boolean().optional(),
    annotationCrop: z.boolean().optional(),
    annotationCropOffsetMm: z.number().finite().min(0).max(100).optional(),
    levelLeftExtMm: z.number().finite().min(-20).max(120).optional(),
    levelRightExtMm: z.number().finite().min(-20).max(120).optional(),
    section: sectionSchema.optional(),
    /** Sections only: how far beyond the cut line the section sees, mm. */
    farClipMm: z.number().positive().max(300000).optional(),
    /** Placed on a sheet: keep the viewport's centre where it is instead of moving it so the model stays put on paper. */
    keepViewportCenter: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("create_sheet"),
    sheetId: id,
    number: z.string().trim().min(1).max(SHEET_NUMBER_MAX_CHARS),
    name: z.string().trim().min(1).max(SHEET_NAME_MAX_CHARS),
    showAlignmentGuides: z.boolean().optional(),
    titleBlock: z.enum(TITLE_BLOCK_TYPES).optional(),
    /** A library title block (a firm's), copied onto the sheet: it sets the paper and draws the strip. */
    titleBlockRow: titleBlockRowSchema.optional(),
    fields: fields.optional(),
    revisions: revisionsSchema.optional(),
    discipline: z.string().trim().min(1).max(64).optional(),
    group: z.string().trim().min(1).max(80).optional(),
    sortOrder: z.number().finite().optional(),
  }),
  z.object({
    type: z.literal("set_sheet_properties"),
    sheetId: id,
    number: z.string().trim().min(1).max(SHEET_NUMBER_MAX_CHARS).optional(),
    name: z.string().trim().min(1).max(SHEET_NAME_MAX_CHARS).optional(),
    showAlignmentGuides: z.boolean().optional(),
    titleBlock: z.enum(TITLE_BLOCK_TYPES).optional(),
    /** A library title block copied onto the sheet; null goes back to the built-in `titleBlock`. */
    titleBlockRow: titleBlockRowSchema.nullable().optional(),
    fields: fields.optional(),
    /** Targeted find-and-replace on existing title-block field strings without replacing them whole. */
    fieldReplace: z.record(z.string().min(1).max(40), textReplaceOpsSchema).optional(),
    /** The whole revision table, oldest first (replaces it). */
    revisions: revisionsSchema.optional(),
    /** Targeted keyed patch on the sheet's revision table (mutually exclusive with `revisions`). */
    revisionPatch: revisionPatchSchema.optional(),
    discipline: z.string().trim().min(1).max(64).nullable().optional(),
    group: z.string().trim().min(1).max(80).nullable().optional(),
    sortOrder: z.number().finite().nullable().optional(),
  }),
  z.object({ type: z.literal("delete_sheet"), sheetId: id }),
  z.object({ type: z.literal("place_viewport"), viewportId: id, sheetId: id, viewId: id, center: vec2, scale: scale.optional(), northArrowOffsetMm: vec2.optional(), titleOffsetMm: vec2.optional(), titleRuleMm: z.number().finite().min(20).max(600).optional(), title: z.enum(VIEWPORT_TITLES).optional() }),
  z.object({ type: z.literal("move_viewport"), viewportId: id, center: vec2 }),
  /** Drag the frame's edges: the view's crop box follows at the viewport's scale. `center` moves the frame too (one edge dragged). */
  z.object({ type: z.literal("resize_viewport"), viewportId: id, size: vec2, center: vec2.optional() }),
  z.object({ type: z.literal("set_viewport_scale"), viewportId: id, scale }),
  /** Show, hide, or reposition the viewport's north arrow on its sheet (it turns itself to true north). */
  z.object({ type: z.literal("set_viewport_north_arrow"), viewportId: id, show: z.boolean().optional(), offsetMm: vec2.nullable().optional() }),
  /** Move a placed viewport's title on its sheet, adjust its underline, or choose which title prints (`none` prints nothing). */
  z.object({ type: z.literal("set_viewport_title"), viewportId: id, titleOffsetMm: vec2.optional(), titleRuleMm: z.number().finite().min(20).max(600).nullable().optional(), title: z.enum(VIEWPORT_TITLES).optional() }),
  z.object({ type: z.literal("remove_viewport"), viewportId: id }),
  z.object({
    type: z.literal("add_drawing_item"),
    lengthLabel: lengthLabelSchema.optional(),
    itemId: id,
    ownerId: id,
    shape: drawingShape,
    points: z.array(vec2).min(1).max(500),
    text: z.string().trim().min(1).max(500).optional(),
    textSize: z.number().positive().max(50).optional(),
    /** Dimensions: kind, the references each point follows, offset, overrides, style. */
    dim: dimSpecSchema.optional(),
    /** Tags: the element, what it says, leader. */
    tag: tagSpecSchema.optional(),
    /** Callouts (points: box corner, opposite corner, head): the view it refers to, and an optional label for the head. */
    callout: calloutSpecSchema.optional(),
    /** Detailing: line weight and pattern, closed / direction, fill, component, batt, category, detail group. */
    lineStyle: lineStyleSchema.optional(),
    closed: z.boolean().optional(),
    ccw: z.boolean().optional(),
    fill: regionFillSchema.optional(),
    component: componentPlacementSchema.optional(),
    batt: battSpecSchema.optional(),
    category: z.enum(DRAFTING_CATEGORIES).optional(),
    detailGroup: z.string().min(1).max(DETAIL_GROUP_MAX_LENGTH).optional(),
    pinned: z.boolean().optional(),
    /** Figures (shape "figure", sheets only): a live chart or a picture in the frame the two points span. */
    figure: sheetFigureSchema.optional(),
  }),
  z.object({
    type: z.literal("update_drawing_item"),
    itemId: id,
    points: z.array(vec2).min(1).max(500).optional(),
    text: z.string().trim().min(1).max(500).optional(),
    /** Targeted find-and-replace on a plain drawing item's text (mutually exclusive with `text`). */
    textReplace: textReplaceOpsSchema.optional(),
    /** Replace the dimension's spec (kind, references, offset, overrides, style). */
    dim: dimSpecSchema.optional(),
    /** Replace the tag's spec (template, fields, leader). */
    tag: tagSpecSchema.optional(),
    /** Replace the callout's view or label. */
    callout: calloutSpecSchema.optional(),
    /** Detailing properties: given fields replace; `detailGroup: null` takes it out of its group. */
    lineStyle: lineStyleSchema.optional(),
    closed: z.boolean().optional(),
    ccw: z.boolean().optional(),
    fill: regionFillSchema.optional(),
    component: componentPlacementSchema.optional(),
    batt: battSpecSchema.optional(),
    category: z.enum(DRAFTING_CATEGORIES).optional(),
    detailGroup: z.string().min(1).max(DETAIL_GROUP_MAX_LENGTH).nullable().optional(),
    /** Pin (Move, trims and Delete refuse it) or unpin. */
    pinned: z.boolean().optional(),
    /** Replace a figure's chart or picture. */
    figure: sheetFigureSchema.optional(),
  }),
  z.object({
    type: z.literal("copy_drawing_items"),
    /** Items to copy (from one owner). Dimensions among them that follow other copied items follow the copies. */
    itemIds: z.array(id).min(1).max(500),
    /** Where the copies go: the same or another sheet or view (detail, plan, section). */
    toOwnerId: id,
    /** Added to every point, in the target's coordinates. */
    offset: vec2.optional(),
    /** New ids are `${idPrefix}-${old id}`. */
    idPrefix: z.string().min(1).max(80),
  }),
  z.object({ type: z.literal("delete_drawing_item"), itemId: id }),
  z.object({
    type: z.literal("restore_document_elements"),
    /** Undo: put each element back as it was before an edit, if nobody changed it since. */
    items: z
      .array(z.object({ elementId: id, before: documentRecord.nullable(), expectedVersion: z.number().int().min(0) }))
      .min(1)
      .max(500),
  }),
  ...textNoteCommandSchemas,
  ...view3dCommandSchemas,
] as const;

export type ViewCommand = z.infer<(typeof viewCommandSchemas)[number]>;

const VIEW_COMMAND_TYPES: ReadonlySet<string> = new Set(viewCommandSchemas.map((s) => s.shape.type.value));

export function isViewCommand(command: { readonly type: string }): command is ViewCommand {
  return VIEW_COMMAND_TYPES.has(command.type);
}

// ── Document index ───────────────────────────────────────────────────────────

/** Live (not deleted) views, view templates, sheets and what is placed on each, for one element record. */
export interface DocumentIndex {
  readonly views: readonly ViewElement[];
  readonly viewTemplates: readonly ViewTemplateElement[];
  readonly sheets: readonly Sheet[];
  readonly viewportsBySheet: ReadonlyMap<string, readonly Viewport[]>;
  readonly viewportByView: ReadonlyMap<string, Viewport>;
  readonly itemsByOwner: ReadonlyMap<string, readonly DrawingItem[]>;
  /** Tag annotations (`shape === "tag"`) indexed by their target `tag.elementId`, for O(1) delete cleanup. */
  readonly tagsByElement: ReadonlyMap<string, readonly DrawingItem[]>;
  /** Non-printing review markups (`shape === "markup"`) grouped by sheet id, separate from CAD drawing items. */
  readonly markupsBySheet: ReadonlyMap<string, readonly DrawingItem[]>;
}

const indexes = new WeakMap<object, DocumentIndex>();

/**
 * Views, sheets and their content live in the documents zone of each level, so
 * the index reads only those partitions (through the shared partition index),
 * never the whole model.
 */
export function documentIndex(model: Pick<ModelState, "elements" | "connections">): DocumentIndex {
  const cached = indexes.get(model.elements);
  if (cached) return cached;
  const views: ViewElement[] = [];
  const viewTemplates: ViewTemplateElement[] = [];
  const sheets: Sheet[] = [];
  const viewportsBySheet = new Map<string, Viewport[]>();
  const viewportByView = new Map<string, Viewport>();
  const itemsByOwner = new Map<string, DrawingItem[]>();
  const tagsByElement = new Map<string, DrawingItem[]>();
  const markupsBySheet = new Map<string, DrawingItem[]>();
  for (const el of partitionMembers(model, (p) => p.zone === DOCUMENT_ZONE)) {
    switch (el.kind) {
      case "view":
        if (!el.deleted) views.push(el);
        break;
      case "view_template":
        if (!el.deleted) viewTemplates.push(el);
        break;
      case "sheet":
        if (!el.deleted) sheets.push(el);
        break;
      case "viewport":
        if (el.deleted) break;
        pushTo(viewportsBySheet, el.sheetId, el);
        viewportByView.set(el.viewId, el);
        break;
      case "drawing_item":
        if (!el.deleted) {
          if (el.shape === "markup") pushTo(markupsBySheet, el.ownerId, el);
          else {
            pushTo(itemsByOwner, el.ownerId, el);
            if (el.shape === "tag" && el.tag?.elementId) pushTo(tagsByElement, el.tag.elementId, el);
          }
        }
        break;
      default:
        break;
    }
  }
  const built: DocumentIndex = { views, viewTemplates, sheets, viewportsBySheet, viewportByView, itemsByOwner, tagsByElement, markupsBySheet };
  indexes.set(model.elements, built);
  return built;
}

/** Numbers and titles are case-insensitive. Element IDs remain exact. */
export function sheetReferenceKey(value: string): string {
  return value.trim().toLowerCase();
}

// Build only for callers resolving names. A different working model has a
// different document index, so staged creates and renumbers cannot go stale.
const sheetLookups = new WeakMap<DocumentIndex, { numbers: Map<string, Sheet[]>; titles: Map<string, Sheet[]> }>();

/** IDs can contain whitespace. Try the saved value before trimming pasted input. */
export function liveSheetById(model: Pick<ModelState, "elements">, ref: string): Sheet | undefined {
  const exact = model.elements[ref];
  if (exact?.kind === "sheet" && !exact.deleted) return exact;
  if (ref.trim() === ref) return undefined;
  const trimmed = model.elements[ref.trim()];
  return trimmed?.kind === "sheet" && !trimmed.deleted ? trimmed : undefined;
}

/** Live ID, then number, then (only when requested) title. Return all matches
 * at the winning priority so callers can refuse ambiguous legacy data. */
export function sheetReferenceMatches(model: Pick<ModelState, "elements" | "connections">, ref: string, allowTitle = false): readonly Sheet[] {
  const direct = liveSheetById(model, ref);
  if (direct) return [direct];
  const index = documentIndex(model);
  let lookup = sheetLookups.get(index);
  if (!lookup) {
    lookup = { numbers: new Map(), titles: new Map() };
    for (const sheet of index.sheets) {
      pushTo(lookup.numbers, sheetReferenceKey(sheet.number), sheet);
      pushTo(lookup.titles, sheetReferenceKey(sheet.title), sheet);
    }
    sheetLookups.set(index, lookup);
  }
  const key = sheetReferenceKey(ref);
  return lookup.numbers.get(key) ?? (allowTitle ? lookup.titles.get(key) : undefined) ?? [];
}

const PLAN_TYPES: ReadonlySet<ViewElement["viewType"]> = new Set(["floor_plan", "ceiling_plan"]);

const sameLevel = (a: string | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The crop a new plan of a level starts with: the crop of a plan already drawn
 * for that level, so a ceiling plan lines up with its floor plan on the
 * sheets (and a second floor plan with the first). Floor plans are preferred,
 * then the most recently listed plan. Null when the level has no plan yet
 * (the caller fits the crop to the work). O(views).
 */
export function matchingPlanCrop(model: Pick<ModelState, "elements" | "connections">, viewType: ViewElement["viewType"], level: string | null | undefined): Rect | null {
  if (!PLAN_TYPES.has(viewType) || !level?.trim()) return null;
  let found: ViewElement | null = null;
  for (const view of documentIndex(model).views) {
    if (view.deleted || !PLAN_TYPES.has(view.viewType) || !sameLevel(view.props?.level, level)) continue;
    if (view.props?.cropView === false) continue;
    if (!found || (found.viewType !== "floor_plan" && view.viewType === "floor_plan")) found = view;
  }
  return found ? { min: found.cropMin, max: found.cropMax } : null;
}

const isDocument = (el: BimElement | undefined): el is ViewElement | ViewTemplateElement | Sheet | Viewport | DrawingItem =>
  el !== undefined && (el.kind === "view" || el.kind === "view_template" || el.kind === "sheet" || el.kind === "viewport" || el.kind === "drawing_item");

function withoutId<T extends { readonly id: ElementId }>(list: readonly T[], elementId: string): T[] {
  return list.filter((x) => x.id !== elementId);
}

/** Sets `key` to `list`, or drops it when the list is empty: a fresh build lists no sheet or owner with nothing on it. */
function setOrDrop<T>(map: Map<string, readonly T[]>, key: string, list: readonly T[]): void {
  if (list.length === 0) map.delete(key);
  else map.set(key, list);
}

function replaced<T extends { readonly id: ElementId }>(list: readonly T[], next: T): T[] | null {
  const i = list.findIndex((x) => x.id === next.id);
  if (i < 0) return null;
  const out = list.slice();
  out[i] = next;
  return out;
}

/**
 * Carry `from`'s document index to `to` when `to` differs only in `changedIds`
 * (as after a views/sheets command): changed documents are replaced in place,
 * new ones appended (element order), removed or deleted ones dropped. A batch
 * of many steps then costs one small update per step instead of a re-index.
 * Anything it can't place exactly (an owner or sheet that changed) is left to
 * the full build on next read.
 */
function shareDocumentIndex(from: Readonly<Record<string, BimElement>>, to: Pick<ModelState, "elements">, changedIds: readonly string[]): void {
  const prev = indexes.get(from);
  if (!prev || indexes.has(to.elements)) return;
  let views = prev.views;
  let viewTemplates = prev.viewTemplates;
  let sheets = prev.sheets;
  const viewportsBySheet = new Map(prev.viewportsBySheet);
  const viewportByView = new Map(prev.viewportByView);
  const itemsByOwner = new Map(prev.itemsByOwner);
  const tagsByElement = new Map(prev.tagsByElement);
  const markupsBySheet = new Map(prev.markupsBySheet);
  for (const elementId of changedIds) {
    const before = from[elementId];
    const after = to.elements[elementId];
    if (!isDocument(before) && !isDocument(after)) continue;
    if (before && after && before.kind !== after.kind) return;
    const beforeLive = isDocument(before) && !before.deleted;
    const afterLive = isDocument(after) && !after.deleted;
    if (after?.kind === "view_template" || before?.kind === "view_template") {
      if (beforeLive && afterLive && after.kind === "view_template") {
        const next = replaced(viewTemplates, after);
        if (!next) return;
        viewTemplates = next;
      } else if (beforeLive) viewTemplates = withoutId(viewTemplates, elementId);
      else if (afterLive && after.kind === "view_template") {
        if (before) return;
        viewTemplates = [...viewTemplates, after];
      }
      continue;
    }
    if (after?.kind === "view" || before?.kind === "view") {
      if (beforeLive && afterLive && after.kind === "view") {
        const next = replaced(views, after);
        if (!next) return;
        views = next;
      } else if (beforeLive) views = withoutId(views, elementId);
      else if (afterLive && after.kind === "view") {
        // Restored or new: its place in element order is only certain when it is new.
        if (before) return;
        views = [...views, after];
      }
      continue;
    }
    if (after?.kind === "sheet" || before?.kind === "sheet") {
      if (beforeLive && afterLive && after.kind === "sheet") {
        const next = replaced(sheets, after);
        if (!next) return;
        sheets = next;
      } else if (beforeLive) sheets = withoutId(sheets, elementId);
      else if (afterLive && after.kind === "sheet") {
        if (before) return;
        sheets = [...sheets, after];
      }
      continue;
    }
    if (after?.kind === "viewport" || before?.kind === "viewport") {
      const b = before?.kind === "viewport" ? before : undefined;
      const a = after?.kind === "viewport" ? after : undefined;
      if (b && a && (b.sheetId !== a.sheetId || b.viewId !== a.viewId)) return;
      const sheetId = (a ?? b)?.sheetId;
      if (!sheetId) return;
      const list = viewportsBySheet.get(sheetId) ?? [];
      if (beforeLive && afterLive && a) {
        const next = replaced(list, a);
        if (!next) return;
        viewportsBySheet.set(sheetId, next);
        viewportByView.set(a.viewId, a);
      } else if (beforeLive && b) {
        setOrDrop(viewportsBySheet, sheetId, withoutId(list, elementId));
        if (viewportByView.get(b.viewId)?.id === b.id) viewportByView.delete(b.viewId);
      } else if (afterLive && a) {
        if (b) return;
        viewportsBySheet.set(sheetId, [...list, a]);
        viewportByView.set(a.viewId, a);
      }
      continue;
    }
    const b = before?.kind === "drawing_item" ? before : undefined;
    const a = after?.kind === "drawing_item" ? after : undefined;
    if (b && a && (b.ownerId !== a.ownerId || (b.shape === "markup") !== (a.shape === "markup"))) return;
    const ownerId = (a ?? b)?.ownerId;
    if (!ownerId) return;
    const bucket = (a ?? b)?.shape === "markup" ? markupsBySheet : itemsByOwner;
    const list = bucket.get(ownerId) ?? [];
    if (beforeLive && afterLive && a) {
      const next = replaced(list, a);
      if (!next) return;
      bucket.set(ownerId, next);
    } else if (beforeLive) setOrDrop(bucket, ownerId, withoutId(list, elementId));
    else if (afterLive && a) {
      if (b) return;
      bucket.set(ownerId, [...list, a]);
    }
    const bTarget = beforeLive && b?.shape === "tag" ? b.tag?.elementId : undefined;
    const aTarget = afterLive && a?.shape === "tag" ? a.tag?.elementId : undefined;
    if (bTarget && bTarget !== aTarget) setOrDrop(tagsByElement, bTarget, withoutId(tagsByElement.get(bTarget) ?? [], elementId));
    if (aTarget && a) {
      const tList = tagsByElement.get(aTarget) ?? [];
      if (bTarget === aTarget) {
        const next = replaced(tList, a);
        if (!next) return;
        tagsByElement.set(aTarget, next);
      } else {
        tagsByElement.set(aTarget, [...tList, a]);
      }
    }
  }
  indexes.set(to.elements, { views, viewTemplates, sheets, viewportsBySheet, viewportByView, itemsByOwner, tagsByElement, markupsBySheet });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const F = DOCUMENT_FIELDS;

export { documentFieldValue };

/**
 * A sheet's discipline (its browser heading and the discipline its reviewed
 * title block binds to) follows the same writer rule as a view's: a new value
 * must be a discipline this model may store, and a refusal names the closest
 * ids (`structural` → `structure`). A value the sheet already carries passes,
 * so a sheet saved with an older free-text discipline still edits; undo
 * stands aside, as it does for the partition gate.
 */
function checkSheetDiscipline(next: string | null | undefined, stored: string | undefined, sheetId: string): void {
  if (next === undefined || next === null || next === stored || decidingUndo()) return;
  const problem = disciplineWriteProblem(next);
  if (problem) fail(problem, [sheetId]);
}

function fail(message: string, ids: readonly string[] = [], code: "invalid_value" | "already_exists" | "in_use" | "element_not_found" | "wrong_kind" = "invalid_value"): never {
  throw new KernelError(code, message, ids.map(asElementId));
}

function live<K extends "view" | "view_template" | "sheet" | "viewport" | "drawing_item">(reader: TrackedReader, elementId: string, kind: K, label: string): Extract<BimElement, { kind: K }> {
  const el = reader.find(asElementId(elementId));
  if (!el || ("deleted" in el && el.deleted)) refuseMissing(`${label} no longer exists. Someone may have removed it.`, [{ id: asElementId(elementId), kind }]);
  if (!isKind(el, kind)) fail(`${elementId} is a ${el.kind}, not a ${label.toLowerCase()}`, [elementId], "wrong_kind");
  return el;
}

function mustBeNew(model: ModelState, elementId: string): void {
  const el = model.elements[elementId];
  if (!el) return;
  if ("deleted" in el && el.deleted) fail(`${elementId} belonged to a removed ${el.kind.replace(/_/g, " ")}; ids aren't reused. Use a new id.`, [elementId], "already_exists");
  fail(`${elementId} is already used by another element`, [elementId], "already_exists");
}

const label = (v: ViewElement): string => `View "${v.name}"`;

function documentPartition(level: string | undefined, discipline: Partition["discipline"] | undefined): Partition {
  return { level: level ?? PROJECT_DOCUMENT_LEVEL, zone: DOCUMENT_ZONE, discipline: discipline ?? DEFAULT_PARTITION.discipline };
}

const SCHEDULE_KINDS = ["schedule", "formSchedule", "scheduleV2"] as const;

/** Setting one kind of schedule replaces the others the view had (a v1 list becomes v2 by setting `scheduleV2`); two kinds in one patch replace nothing, so the view check refuses them. */
function replacedScheduleKinds(current: ViewProps | undefined, patch: z.infer<typeof viewPropsPatch>): readonly (typeof SCHEDULE_KINDS)[number][] {
  const set = SCHEDULE_KINDS.filter((k) => patch[k] !== undefined);
  if (set.length !== 1) return [];
  return SCHEDULE_KINDS.filter((k) => k !== set[0] && current?.[k] !== undefined);
}

/** Patch fields replace; `discipline: null` clears the discipline (everything prints in ink). `diagramHints` merges into `diagram.hints`. */
function mergeProps(current: ViewProps | undefined, patch: z.infer<typeof viewPropsPatch>): ViewProps {
  const { gridHeads, discipline, workingAngleDeg, viewBottomMm, viewTopMm, viewTopRef, viewTemplateId, browserGroup, sortOrder, categoryOverrides, cropPolygon, hiddenElementIds, detailSource, linkedElementIds, linkedSystemIds, lastReviewedRevision, atmosphere, flythrough, diagramHints, hiddenDrafting, hideDrafting, siteImagery, ...rest } = patch;
  let merged: ViewProps = { ...current, ...rest };
  if (siteImagery !== undefined) {
    const { siteImagery: _oldImagery, ...withoutImagery } = merged;
    merged = siteImagery === null || !siteImagery.show
      ? withoutImagery
      : {
          ...withoutImagery,
          siteImagery: {
            show: true,
            ...(siteImagery.opacityPct !== undefined ? { opacityPct: Math.round(siteImagery.opacityPct) } : {}),
            ...(siteImagery.halftone ? { halftone: true } : {}),
          },
        };
  }
  if (atmosphere !== undefined) {
    const { atmosphere: _oldAtm, ...withoutAtm } = merged;
    merged = atmosphere === null ? withoutAtm : { ...withoutAtm, atmosphere };
  }
  if (flythrough !== undefined) {
    const { flythrough: _oldFly, ...withoutFly } = merged;
    merged = flythrough === null ? withoutFly : { ...withoutFly, flythrough };
  }
  if (diagramHints !== undefined && merged.diagram) {
    merged = {
      ...merged,
      diagram: {
        ...merged.diagram,
        hints: {
          ...(merged.diagram.hints ?? {}),
          ...diagramHints,
        },
      },
    };
  }
  if (hideDrafting !== undefined) {
    const { drafting, categories } = partitionHideDrafting(hideDrafting);
    const { hiddenDraftingCategories: _oldCat, hiddenCategories: currentHidden, ...withoutDrafting } = merged;
    const baseHidden = (currentHidden ?? []).filter((c) => !GRANULAR_HIDE_DRAFTING_CATEGORIES.has(c));
    const nextHidden = [...baseHidden];
    for (const c of categories) {
      if (!nextHidden.includes(c)) nextHidden.push(c);
    }
    merged = {
      ...withoutDrafting,
      ...(drafting.length > 0 ? { hiddenDraftingCategories: drafting } : {}),
      ...(nextHidden.length > 0 ? { hiddenCategories: nextHidden } : {}),
    };
  } else if (hiddenDrafting !== undefined) {
    const { hiddenCategories: currentHidden, ...withoutHidden } = merged;
    const baseHidden = (currentHidden ?? []).filter((c) => !GRANULAR_HIDE_DRAFTING_CATEGORIES.has(c));
    const nextHidden = [...baseHidden];
    for (const token of hiddenDrafting) {
      const cat = GRANULAR_HIDE_DRAFTING_CATEGORY[token];
      if (!nextHidden.includes(cat)) nextHidden.push(cat);
    }
    merged = nextHidden.length > 0 ? { ...withoutHidden, hiddenCategories: nextHidden } : withoutHidden;
  }
  if (lastReviewedRevision !== undefined) {
    const { lastReviewedRevision: _oldRev, ...withoutRev } = merged;
    merged = lastReviewedRevision === null ? withoutRev : { ...withoutRev, lastReviewedRevision };
  }
  if (gridHeads !== undefined) {
    // A null reset explicitly requests the new automatic layout. A placement alone preserves the view's mode.
    const auto = gridHeads === null ? true : gridHeads.auto ?? current?.gridHeads?.auto ?? false;
    merged = { ...merged, gridHeads: gridHeadSettings(auto, gridHeads?.manual) };
  }
  if (detailSource !== undefined) {
    const { detailSource: _oldSource, ...withoutSource } = merged;
    merged = detailSource === null ? withoutSource : { ...withoutSource, detailSource };
  }
  if (hiddenElementIds !== undefined) {
    const { hiddenElementIds: _oldHidden, ...withoutHidden } = merged;
    const deduped = [...new Set(hiddenElementIds)];
    merged = deduped.length === 0 ? withoutHidden : { ...withoutHidden, hiddenElementIds: deduped };
  }
  if (linkedElementIds !== undefined) {
    const { linkedElementIds: _oldLinked, ...withoutLinked } = merged;
    if (linkedElementIds === null) {
      merged = withoutLinked;
    } else {
      const deduped = [...new Set(linkedElementIds)].map(asElementId);
      merged = deduped.length === 0 ? withoutLinked : { ...withoutLinked, linkedElementIds: deduped };
    }
  }
  if (linkedSystemIds !== undefined) {
    const { linkedSystemIds: _oldLinkedSys, ...withoutLinkedSys } = merged;
    if (linkedSystemIds === null) {
      merged = withoutLinkedSys;
    } else {
      const deduped = [...new Set(linkedSystemIds)].map(asElementId);
      merged = deduped.length === 0 ? withoutLinkedSys : { ...withoutLinkedSys, linkedSystemIds: deduped };
    }
  }
  if (cropPolygon !== undefined) {
    const { cropPolygon: _oldPoly, ...withoutPoly } = merged;
    if (cropPolygon === null) {
      merged = withoutPoly;
    } else {
      const cleaned = cleanPolygon(cropPolygon.map(roundVec), 0.5);
      merged = cleaned.length >= 3 ? { ...withoutPoly, cropPolygon: cleaned } : withoutPoly;
    }
  }
  if (categoryOverrides !== undefined) {
    const { categoryOverrides: _old, ...without } = merged;
    merged = Object.keys(categoryOverrides).length === 0 ? without : { ...without, categoryOverrides };
  }
  for (const key of replacedScheduleKinds(current, patch)) {
    const { [key]: _replaced, ...without } = merged;
    merged = without;
  }
  for (const [key, value] of [["viewBottomMm", viewBottomMm], ["viewTopMm", viewTopMm], ["viewTopRef", viewTopRef], ["viewTemplateId", viewTemplateId], ["browserGroup", browserGroup], ["sortOrder", sortOrder]] as const) {
    if (value === undefined) continue;
    const { [key]: _old, ...without } = merged;
    merged = value === null ? without : { ...without, [key]: key === "viewTemplateId" ? asElementId(String(value)) : value };
  }
  if (workingAngleDeg === null) {
    const { workingAngleDeg: _model, ...withoutOwnAngle } = merged;
    merged = withoutOwnAngle;
  } else if (workingAngleDeg !== undefined) merged = { ...merged, workingAngleDeg: normalizeWorkingAngleDeg(workingAngleDeg) };
  if (discipline === null) {
    const { discipline: _cleared, ...withoutDiscipline } = merged;
    return withoutDiscipline;
  }
  return discipline ? { ...merged, discipline } : merged;
}

/**
 * Prop keys written when baking a bound template onto a view on detach or template deletion:
 * includes `viewTemplateId`, every key whose value changed between `before` and `baked`, and
 * every key belonging to a locked group on `template` that is present on `before` or `baked`.
 */
function bakedTemplatePropKeys(
  before: ViewProps | undefined,
  baked: ViewProps,
  template: ViewTemplateElement | undefined,
): string[] {
  const keys = new Set<string>(["viewTemplateId"]);
  const beforeRec = (before ?? {}) as Readonly<Record<string, unknown>>;
  const bakedRec = baked as Readonly<Record<string, unknown>>;
  for (const k of new Set([...Object.keys(beforeRec), ...Object.keys(bakedRec)])) {
    if (canonicalJson(propValue(before, k)) !== canonicalJson(propValue(baked, k))) {
      keys.add(k);
    }
  }
  if (template) {
    for (const group of template.locks) {
      if (group === "pack_props") {
        for (const k of Object.keys(template.props)) {
          if (!KNOWN_VIEW_TEMPLATE_KERNEL_KEYS.has(k) && (bakedRec[k] !== undefined || beforeRec[k] !== undefined)) {
            keys.add(k);
          }
        }
      } else {
        for (const k of VIEW_TEMPLATE_LOCK_GROUP_KEYS[group]) {
          if (bakedRec[k] !== undefined || beforeRec[k] !== undefined) {
            keys.add(k);
          }
        }
      }
    }
  }
  return [...keys];
}

/** A view named its level by id (a script's or agent's new level): store the level's name, as every reader of a view's level expects. */
function withCanonicalLevel(model: ModelState, props: ViewProps): ViewProps {
  const level = canonicalViewLevel(model, props.level);
  return level === undefined || level === props.level ? props : { ...props, level };
}

function sectionLength(cut: { start: Vec2; end: Vec2 }): number {
  return distance(cut.start, cut.end);
}

function defaultViewProps(viewType: ViewElement["viewType"], patch: z.infer<typeof viewPropsPatch> | undefined): ViewProps {
  const defaults: ViewProps =
    viewType === "schedule"
      ? { scale: 1, cropView: false }
      : viewType === "profile"
        ? { scale: patch?.profile?.horizontalScale ?? 600, cropView: false }
        : viewType === "detail" && patch?.diagram
          ? { scale: 1, cropView: false }
          : viewType === "detail"
            ? { scale: DEFAULT_DETAIL_SCALE }
            : viewType === "floor_plan" || viewType === "ceiling_plan"
              ? {
                  scale: DEFAULT_PLAN_SCALE, cutHeightMm: viewType === "ceiling_plan" ? 2743.2 : DEFAULT_CUT_HEIGHT_MM,
                  viewDepthMm: 0, detailLevel: "medium",
                  // Persist the choice only at creation. Reading an older plan must never reposition its labels.
                  ...(peerReads(VIEW_GRID_HEADS_FEATURE) ? { gridHeads: gridHeadSettings(true) } : {}),
                }
              : { scale: DEFAULT_PLAN_SCALE, detailLevel: "medium" };
  return patch ? mergeProps(defaults, patch) : defaults;
}

/**
 * Per-category graphics are stored only when the model server reads them
 * (`graphics:category_overrides`, `categories/feature.ts`). Clearing them
 * ({}) is always allowed; so is any edit that leaves them alone.
 */
function checkCategoryOverridesPatch(patch: z.infer<typeof viewPropsPatch> | undefined, viewId: string): void {
  const overrides = patch?.categoryOverrides;
  if (overrides === undefined || Object.keys(overrides).length === 0) return;
  if (!categoryOverridesWritable()) fail("This model server can't save per-category graphics yet, so the change wasn't made. Showing, hiding and pens for the standard categories (Duct, Electrical devices…) still save; an administrator can update the model server.", [viewId]);
  const usesSchematicDetail = Object.values(overrides).some((ov) => ov.detailLevel !== undefined || ov.singleLineBelowMm !== undefined);
  if (usesSchematicDetail && !peerReads(VIEW_SCHEMATIC_DETAIL_FEATURE)) fail("Per-category detail levels and single-line size thresholds can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
}

/** A diagram kind is written only when a row in force draws it and the peers read it; a view already holding one keeps it untouched. */
function checkDiagramKindPatch(patch: z.infer<typeof viewPropsPatch> | undefined, viewId: string, stored?: ViewProps): void {
  const kind = patch?.diagram?.kind;
  if (kind === undefined || kind === stored?.diagram?.kind) return;
  const refusal = diagramKindStoreRefusal(kind);
  if (refusal) fail(refusal, [viewId]);
}

/**
 * A flythrough is written only on a 3D view and only when the peers read it
 * (`views:flythrough`); clearing one (null) is always allowed, and an edit
 * that leaves a stored flythrough alone is not refused.
 */
function checkFlythroughPatch(viewType: ViewElement["viewType"] | "template", flythrough: unknown, viewId: string): void {
  if (flythrough === undefined || flythrough === null) return;
  if (viewType === "template") fail("A view template can't carry a flythrough. Save the flythrough on a 3D view.", [viewId]);
  if (viewType !== "three_d") fail("Only 3D views can carry a flythrough.", [viewId]);
  if (!peerReads(VIEW_FLYTHROUGH_FEATURE)) fail("Flythroughs can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
}

/** Undo is a writer too. Allow unrelated edits that preserve existing guide data. */
function titleBlockSettingsRefusal(next: SheetProps, current?: SheetProps): string | null {
  const styles = next.titleBlockRow?.definition.borderStyles;
  const saved = current?.titleBlockRow?.definition.borderStyles;
  if (styles && !peersReadStoredFeature(TITLE_BLOCK_BORDERS_FEATURE) && (!saved || canonicalJson(styles) !== canonicalJson(saved))) {
    return "Update the model server and open pages before saving title block border styles.";
  }
  if (peersReadStoredFeature(ALIGNMENT_GUIDES_FEATURE)) return null;
  const grid = next.titleBlockRow?.definition.alignmentGuides;
  const previous = current?.titleBlockRow?.definition.alignmentGuides;
  if ((next.showAlignmentGuides !== undefined && next.showAlignmentGuides !== current?.showAlignmentGuides) ||
      (grid && (!previous || canonicalJson(grid) !== canonicalJson(previous)))) {
    return "Update the model server before saving alignment guides.";
  }
  return null;
}

function checkProps(viewType: ViewElement["viewType"], props: ViewProps, viewId: string, units: UnitSystem): void {
  if ((viewType === "floor_plan" || viewType === "ceiling_plan") && !props.level) fail("A plan needs a level. Pick the level it shows.", [viewId]);
  if (viewType === "section" || viewType === "elevation") {
    const cut = props.section;
    if (!cut) fail(`A ${viewType} needs a cut line. Draw it in a plan view.`, [viewId]);
    if (sectionLength(cut) < MIN_SECTION_MM) fail(`The ${viewType} line is too short. Draw it at least 1 ft long.`, [viewId]);
  }
  if (viewType !== "section" && viewType !== "elevation" && props.section) fail("Only section and elevation views have a cut line.", [viewId]);
  const isPlan = viewType === "floor_plan" || viewType === "ceiling_plan";
  if (props.diagram?.hints?.faultCurrent !== undefined && !peerReads(DIAGRAM_FAULT_CURRENT_FEATURE)) fail("Show fault current can't be saved yet: the model server this model is open on is an older version. Try again once the server is updated.", [viewId]);
  if (props.diagram?.hints?.showLinkLoads !== undefined && !peerReads(DIAGRAM_LINK_LOADS_FEATURE)) fail("Show link loads can't be saved yet: the model server this model is open on is an older version. Try again once the server is updated.", [viewId]);
  if (
    (props.diagram?.hints?.minLoadRatingA !== undefined ||
      props.diagram?.hints?.phaseScope !== undefined ||
      props.diagram?.hints?.includeEquipmentIds !== undefined ||
      props.diagram?.hints?.excludeEquipmentIds !== undefined) &&
    !peerReads(DIAGRAM_FILTERS_FEATURE)
  ) {
    fail("Diagram filters can't be saved yet: the model server this model is open on is an older version. Try again once the server is updated.", [viewId]);
  }
  if (
    (props.diagram?.hints?.showInternalSections !== undefined ||
      props.diagram?.hints?.showControls !== undefined ||
      props.diagram?.hints?.systemScope !== undefined) &&
    !peerReads(DIAGRAM_SCHEMATIC_HINTS_FEATURE)
  ) {
    fail("Diagram schematic hints can't be saved yet: the model server this model is open on is an older version. Try again once the server is updated.", [viewId]);
  }
  if (props.showLineCodes !== undefined && !peerReads(VIEW_SCHEMATIC_DETAIL_FEATURE)) fail("Inline service code settings can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  if (props.symbolScale !== undefined && !peerReads(VIEW_SYMBOL_SCALE_FEATURE)) fail("View symbol scale can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  refuseUngatedCallouts(viewId, props.hiddenDraftingCategories);
  if (props.detailSource !== undefined && viewType !== "detail") fail("Only a detail view can record a library detail source.", [viewId]);
  if (props.detailSource !== undefined && !peerReads(DETAIL_SOURCE_FEATURE)) fail("Where a placed detail came from can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  if (props.hiddenElementIds && props.hiddenElementIds.length > 0 && !peerReads(VIEW_HIDDEN_ELEMENTS_FEATURE)) fail("Hiding individual elements in a view can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  if (hidesLinkedElements(props.references) && !peerReads(VIEW_LINKED_HIDDEN_ELEMENTS_FEATURE)) fail(LINKED_HIDDEN_ELEMENTS_UNREAD, [viewId]);
  if ((props.viewTopRef !== undefined || props.browserGroup !== undefined || props.sortOrder !== undefined) && !peerReads(VIEW_RANGE_AND_BROWSER_FEATURE)) {
    fail("Level-relative view range and browser view organization can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  }
  if (props.showFloorUnderlay !== undefined && !peerReads(VIEW_FLOOR_UNDERLAY_FEATURE)) {
    fail("Ceiling plan floor underlay can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  }
  if (props.showFloorUnderlay !== undefined && viewType !== "ceiling_plan") {
    fail("Floor underlay is only available on reflected ceiling plans.", [viewId]);
  }
  if (props.siteImagery != null && !peerReads(VIEW_SITE_IMAGERY_FEATURE)) {
    fail("Site imagery on plans can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  }
  if (props.siteImagery != null && viewType !== "floor_plan") {
    fail("Site imagery shows on floor plans only (a site plan). Sections, ceiling plans and 3D views keep their own background; 3D drapes it on the terrain.", [viewId]);
  }
  if (props.viewTemplateId !== undefined && !peerReads(VIEW_TEMPLATES_FEATURE)) {
    fail("View templates can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  }
  if ((viewType === "profile" || props.profile !== undefined) && !peerReads(VIEW_PROFILE_FEATURE)) {
    fail("Profile views can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  }
  if (viewType === "profile") {
    if (!props.profile) fail("A profile view needs a profile spec (horizontal/vertical scales and station/elevation bounds).", [viewId]);
    if (props.profile.endStationMm <= props.profile.startStationMm) fail("A profile view's end station must be greater than its start station.", [viewId]);
    if (props.profile.maxElevationMm <= props.profile.minElevationMm) fail("A profile view's max elevation must be greater than its min elevation.", [viewId]);
  } else if (props.profile) {
    fail("Only profile views take a profile spec.", [viewId]);
  }
  if (!isPlan && (props.viewBottomMm !== undefined || props.viewTopMm !== undefined || props.viewTopRef !== undefined)) fail("Only plans have a top and bottom to what they show. A section's reach is its far clip depth.", [viewId]);
  if (isPlan && props.viewTopMm !== undefined && (!props.viewTopRef || props.viewTopRef === "associated_level") && props.viewTopMm < (props.cutHeightMm ?? DEFAULT_CUT_HEIGHT_MM)) fail(`The top of the view must be at or above the cut height (${lengthText(props.cutHeightMm ?? DEFAULT_CUT_HEIGHT_MM, units, { round: "up" })}).`, [viewId]);
  if (isPlan && viewType === "floor_plan" && props.viewBottomMm !== undefined && props.viewBottomMm > (props.cutHeightMm ?? DEFAULT_CUT_HEIGHT_MM)) fail(`The bottom of the view must be at or below the cut height (${lengthText(props.cutHeightMm ?? DEFAULT_CUT_HEIGHT_MM, units, { round: "down" })}).`, [viewId]);
  if (viewType !== "floor_plan" && viewType !== "ceiling_plan" && props.orientation !== undefined && props.orientation !== "plan_north") fail(props.orientation === "true_north" ? "Only plans turn to true north. Sections, 3D and detail views keep their own direction." : "Only plans turn to the working angle. Sections, 3D and detail views keep their own direction.", [viewId]);
  if (viewType === "schedule") {
    const kinds = [props.schedule, props.formSchedule, props.scheduleV2].filter((s) => s !== undefined).length;
    if (kinds === 0) fail("A schedule needs a category and at least one column.", [viewId]);
    if (kinds > 1) fail("A schedule is a list of one category, a form (panel, feeder…) or a v2 schedule: pick one, not both.", [viewId]);
    if (props.formSchedule) {
      const parsed = formScheduleSchema.safeParse(props.formSchedule);
      if (!parsed.success) fail(parsed.error.issues[0]?.message ?? "That schedule template doesn't fit.", [viewId]);
    }
    if (props.scale !== undefined && props.scale !== 1) fail("Schedules print at their own size; they have no drawing scale.", [viewId]);
    if (props.cropView === true) fail("A schedule is always as big as its rows; it has no crop box.", [viewId]);
  } else if (props.schedule || props.formSchedule || props.scheduleV2) fail("Only schedule views list elements in a table.", [viewId]);
  if (props.diagram) {
    if (viewType !== "detail") fail("A live diagram is a drafting view; create it as a detail view.", [viewId]);
    if (props.scale !== undefined && props.scale !== 1) fail("A live diagram prints at its own size, like a schedule; it has no drawing scale.", [viewId]);
    if (props.cropView === true) fail(DIAGRAM_NO_CROP, [viewId]);
  }
  if (props.locked !== undefined) {
    if (viewType !== "three_d") fail("Only saved 3D views lock. A plan, section or detail already holds its notes in place.", [viewId]);
    if (props.locked && props.workingFor) fail("A working 3D view follows its person as they look around, so it can't be locked. Duplicate it to make a saved 3D view, then lock that.", [viewId]);
    if (props.locked && !props.camera3d) fail("This 3D view has no saved camera to lock. Save a camera for it first.", [viewId]);
    if (!peerReads(VIEW_3D_ANNOTATIONS_FEATURE)) fail("Locking a 3D view can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [viewId]);
  }
  if (viewType !== "three_d" && props.projection) fail("Only 3D views switch between perspective and orthographic. Plans, sections and details are always orthographic.", [viewId]);
  const problem3d = view3dPropsProblem(viewType, props);
  if (problem3d) fail(problem3d, [viewId]);
}

const DIAGRAM_NO_CROP = "A live diagram is as big as what it draws, like a schedule; it has no crop box. Change what it draws (hints: orientation, hidden, roots) to change its size.";

/**
 * A live diagram is its own size, like a schedule: its frame is what it draws,
 * so cropping, resizing or rescaling it is refused in words (a crop put the
 * diagram outside its own frame, bug log #41). Moving it is fine.
 */
function refuseDiagramFrameEdit(model: ModelState, command: ViewCommand): void {
  const viewOf = (id: string) => {
    const el = model.elements[id];
    return el?.kind === "view" && !el.deleted && el.props?.diagram ? el : null;
  };
  const viewportView = (id: string) => {
    const vp = model.elements[id];
    return vp?.kind === "viewport" && !vp.deleted ? viewOf(vp.viewId) : null;
  };
  if (command.type === "set_view_crop" && viewOf(command.viewId)) fail(DIAGRAM_NO_CROP, [command.viewId]);
  if (command.type === "set_viewport_scale") {
    const view = viewportView(command.viewportId);
    if (view) fail(diagramScaleRefusal(model, view, command.scale), [command.viewportId]);
  }
  if (command.type === "place_viewport" && command.scale !== undefined && command.scale !== 1) {
    const view = viewOf(command.viewId);
    if (view) fail(diagramScaleRefusal(model, view, command.scale), [command.viewId]);
  }
  if (command.type !== "resize_viewport") return;
  const view = viewportView(command.viewportId);
  if (!view) return;
  const s = viewportFrameSize(model, view, 1);
  fail(`"${view.name}" is a live diagram: its frame is as big as what it draws (${paperSizeText(s.x, s.y, unitSystemOf(model))}), like a schedule. Move it, or change what it draws (hints: orientation, hidden, roots) to change its size.`, [command.viewportId]);
}

/** A 3D view whose plan crop was just changed: its 3D box follows (heights and turn kept). */
function boxOnPlanCrop(view: ViewElement, authored: AuthoredWrite[]): ViewElement {
  const box = view.viewType === "three_d" ? view.props?.cropBox3d : undefined;
  if (!box) return view;
  const cropBox3d = boxFollowingPlanCrop(box, { min: view.cropMin, max: view.cropMax });
  authored.push({ elementId: view.id, field: F.prop("cropBox3d"), value: canonicalJson(cropBox3d) });
  return { ...view, props: { ...view.props, cropBox3d } };
}

/** Smallest crop box side, model mm (1 in). */
const MIN_CROP_MM = 25.4;

function checkCrop(c: { min: Vec2; max: Vec2 }, viewId: string): void {
  if (!(c.max.x - c.min.x >= MIN_CROP_MM && c.max.y - c.min.y >= MIN_CROP_MM)) fail("The crop box needs a width and height of at least 1 in.", [viewId]);
}

function paperOf(sheet: Sheet): Vec2 {
  return sheetPaperSize(sheet);
}

/** Paper size of a view (crop on) placed at `scale`: its crop box at that scale. */
export function viewportSizeFor(view: ViewElement, scale: number, model: ModelState): Vec2 {
  return windowPaperSize(viewWindow(view, viewCrop(view), model), scale);
}

/** Paper size of a placed view's frame: its window at the scale, bounded after turning when the plan is drawn to true north. */
function framePaperSize(model: Pick<ModelState, "elements">, view: ViewElement, window: Rect, scale: number): Vec2 {
  const size = windowPaperSize(window, printsAtOwnSize(view) ? 1 : scale);
  const deg = viewRotationDeg(siteOf(model), view);
  if (!deg) return size;
  const a = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  return roundVec({ x: size.x * c + size.y * s, y: size.x * s + size.y * c });
}

/**
 * A view that prints at its own size, whatever its viewport's scale: a schedule (its table) and a live
 * diagram (its text and symbols are drawn at print size; a diagram isn't drawn to a scale). Every frame
 * size, placement, fit and proof reads this, so what a script is told is what prints.
 */
export function printsAtOwnSize(view: Pick<ViewElement, "viewType" | "props">): boolean {
  return view.viewType === "schedule" || Boolean(view.props?.diagram);
}

/**
 * The size a viewport's top-left corner is anchored by: its stored size. A live diagram placed before
 * diagrams refused a drawing scale stored its size divided by that scale, though it always printed at its
 * own size; undo the division so it prints centred where it was placed.
 */
export function viewportAnchorSize(vp: Pick<Viewport, "size" | "scale">, view: Pick<ViewElement, "viewType" | "props">): Vec2 {
  if (!view.props?.diagram || !(vp.scale > 0) || vp.scale === 1) return vp.size;
  return { x: vp.size.x * vp.scale, y: vp.size.y * vp.scale };
}

/** Why a live diagram takes no drawing scale, with the size it prints at and what makes it smaller. */
function diagramScaleRefusal(model: ModelState, view: ViewElement, scale: number): string {
  const s = viewportFrameSize(model, view, 1);
  const units = unitSystemOf(model);
  return `"${view.name}" is a live diagram: it isn't drawn to a scale, so it can't print at ${scaleLabel(scale, units)}. It prints at its own size, ${paperSizeText(s.x, s.y, units)}, so its text stays readable. Place it without a scale. To make it smaller, change what it draws (hints: systemScope, hidden, roots, orientation, compact), split it into two diagram views, or use a bigger sheet.`;
}

/** A view's viewport frame on paper at `scale` (a schedule or live diagram ignores the scale: it prints at its own size). */
export function viewportFrameSize(model: ModelState, view: ViewElement, scale: number): Vec2 {
  return framePaperSize(model, view, viewWindowIn(model, view), scale);
}

/** The view's window in its drawing frame: its crop box, or all of its content with crop off. */
export function viewWindowIn(model: ModelState, view: ViewElement): Rect {
  return viewWindow(view, effectiveCrop(model, view, viewContentItems(model, view)), model);
}

/** What a view draws as drawing items: its own, then (a live diagram) what the diagram draws from the model now. */
export function viewContentItems(model: Pick<ModelState, "elements" | "connections"> & { readonly settings?: Partial<ModelSettings> }, view: ViewElement): readonly DrawingItem[] {
  const own = documentIndex(model).itemsByOwner.get(view.id) ?? [];
  if (!view.props?.diagram) return own;
  return [...diagramItemsOf(model.elements, view, unitSystemOf(model)), ...own];
}

/**
 * After a view's crop or content window changed, its viewport (if placed)
 * takes the new window's size at its scale and moves so what stayed in the
 * crop stays where it was on paper. With `keepCenter` it keeps its centre
 * on the sheet instead (the model shifts on paper).
 */
function followCrop(reader: TrackedReader, docs: DocumentIndex, before: Rect, after: Rect, view: ViewElement, write: (el: BimElement) => void, authored: AuthoredWrite[], keepCenter = false, nextScale?: number): void {
  const vp = docs.viewportByView.get(view.id);
  if (!vp) return;
  reader.find(vp.id);
  const sheet = live(reader, vp.sheetId, "sheet", "The sheet");
  const b = rectCenter(before);
  const a = rectCenter(after);
  const deg = viewRotationDeg(siteOf(reader.model), view);
  const r = (deg * Math.PI) / 180;
  const d = { x: (a.x - b.x) * Math.cos(r) - (a.y - b.y) * Math.sin(r), y: (a.x - b.x) * Math.sin(r) + (a.y - b.y) * Math.cos(r) };
  const scale = nextScale ?? vp.scale;
  const size = framePaperSize(reader.model, view, after, scale);
  // Schedule frames are paper content, so never apply the spatial crop delta.
  // Legacy list schedules grow from the printed top-left, like diagrams. If
  // that would move their centre off the sheet, keep the placed centre instead.
  const schedule = view.viewType === "schedule";
  const anchorTopLeft = view.props?.diagram || (schedule && view.props?.schedule && !keepCenter);
  const proposed = anchorTopLeft
    ? roundVec({ x: vp.center.x - vp.size.x / 2 + size.x / 2, y: vp.center.y - vp.size.y / 2 + size.y / 2 })
    : keepCenter || schedule ? vp.center : roundVec({ x: vp.center.x + d.x / scale, y: vp.center.y - d.y / scale });
  const paper = paperOf(sheet);
  const offSheet = proposed.x < 0 || proposed.y < 0 || proposed.x > paper.x || proposed.y > paper.y;
  const center = schedule && offSheet ? vp.center : proposed;
  const next: Viewport = { ...vp, scale, center, size };
  if (!schedule && !keepCenter && offSheet) {
    const units = unitSystemOf(reader.model);
    const modelMove = `(${lengthText(a.x - b.x, units)}, ${lengthText(a.y - b.y, units)})`;
    const onPaper = (p: Vec2) => `(${paperLengthText(p.x, units)}, ${paperLengthText(p.y, units)})`;
    fail(
      `The crop centre moves ${modelMove} in the model, so the viewport on sheet ${sheet.number} would follow it from ${onPaper(vp.center)} to ${onPaper(center)} on paper, off the ${paperSizeText(paper.x, paper.y, units)} sheet. Keep the viewport in place on the sheet (keepViewportCenter: true), or check the crop's units (millimetres).`,
      [vp.id, view.id],
    );
  }
  checkViewport(sheet, next);
  write(next);
  authored.push({ elementId: vp.id, field: F.size, value: size }, { elementId: vp.id, field: F.center, value: center });
  if (scale !== vp.scale) authored.push({ elementId: vp.id, field: F.scale, value: scale });
}

const INLINE_IMAGES_OLD_PEER = "Pictures kept in the model (a sheet picture or a picture in the title block) can't be saved yet: the model server this model is open on is an older version. Try again once it is updated, or add the picture to the project's workspace in the editor.";

function checkViewport(sheet: Sheet, vp: Pick<Viewport, "center" | "size" | "id">): void {
  if (vp.size.x < MIN_VIEWPORT_PAPER_MM || vp.size.y < MIN_VIEWPORT_PAPER_MM) fail("The viewport would be smaller than 10 mm on paper. Make it bigger or use a larger scale.", [vp.id]);
  const paper = paperOf(sheet);
  if (vp.center.x < 0 || vp.center.y < 0 || vp.center.x > paper.x || vp.center.y > paper.y) fail(`The viewport's centre is off sheet ${sheet.number}. Drop it on the sheet.`, [vp.id]);
}

/** What a detailing shape needs besides its points: a known component for components and repeats, a thickness for batts. */
function checkDetail(shape: DrawingItem["shape"], fields: Pick<DrawingItem, "component" | "batt" | "fill">, itemId: string, units: UnitSystem): void {
  if (shape === "component" || shape === "repeat") {
    if (!fields.component) fail(`A ${shape === "repeat" ? "repeating detail" : "detail component"} needs a component.`, [itemId]);
    if (!detailComponent(fields.component.symbolId)) fail(`There is no detail component "${fields.component.symbolId}". List detail components first.`, [itemId], "element_not_found");
    const optionProblems = componentOptionProblems(fields.component.symbolId, componentFormOf(fields.component.symbolId), fields.component.options, units);
    if (optionProblems.length > 0) fail(optionProblems.join(" "), [itemId]);
    if (fields.component.options && Object.keys(fields.component.options).length > 0 && !peerReads(DRAFTING_COMPONENT_OPTIONS_FEATURE)) {
      fail("Detail component options can't be saved yet: the model server this model is open on is an older version. Place the component without options, or try again once it is updated.", [itemId]);
    }
  }
  if (shape === "batt" && !fields.batt) fail("Insulation needs its thickness.", [itemId]);
  if (fields.fill && shape !== "region") fail("Only a region takes a fill.", [itemId]);
  if (fields.fill && regionFillNeedsCadStandards(fields.fill) && !peerReads(DRAFTING_CAD_STANDARDS_FEATURE)) {
    fail("Halftone/screened region hatches and extended hatch patterns can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [itemId]);
  }
  if (fields.batt && shape !== "batt") fail("Only insulation takes a thickness.", [itemId]);
  if (fields.component && shape !== "component" && shape !== "repeat") fail("Only a detail component or repeating detail takes a component.", [itemId]);
}

function checkPoints(shape: DrawingItem["shape"], points: readonly Vec2[], text: string | undefined, itemId: string, dim?: DimSpec, tag?: TagSpec): void {
  if (shape === "dimension" && dim) {
    const [lo, hi] = dimensionPointRange(dim);
    if (points.length < lo || points.length > hi) fail(`A ${dim.kind.replace(/_/g, " ")} dimension${dim.chain ? ` (${dim.chain})` : ""} needs ${lo === hi ? lo : `${lo} to ${hi}`} points; it has ${points.length}.`, [itemId]);
    if ((dim.refs?.length ?? 0) > points.length) fail("A dimension has more references than points.", [itemId]);
    if ((dim.kind === "linear" || dim.kind === "aligned") && !dim.chain) {
      const [a, b] = points;
      if (a && b && distance(a, b) < 0.5) fail("The dimension's two points are on top of each other.", [itemId]);
    }
    return;
  }
  const detail = detailPointRange(shape);
  if (detail) {
    const [lo, hi] = detail;
    if (points.length < lo || points.length > hi) fail(`A ${shape} needs ${lo === hi ? lo : `${lo} to ${hi}`} points; it has ${points.length}.`, [itemId]);
    return;
  }
  if (shape === "tag") {
    if (!tag) fail("A tag needs the element it labels.", [itemId]);
    if (points.length !== 1) fail("A tag needs one point: where its head goes.", [itemId]);
    return;
  }
  if (shape === "callout") {
    if (points.length !== 3) fail("A callout needs three points: two corners of its box, then where its head goes.", [itemId]);
    return;
  }
  if (shape === "field_block") {
    if (points.length !== 1) fail("A live block needs one point: its top-left corner on the sheet.", [itemId]);
    return;
  }
  const need = shape === "text" ? 1 : 2;
  if (points.length !== need) fail(`A ${shape === "text" ? "note" : shape} needs ${need} point${need === 1 ? "" : "s"}.`, [itemId]);
  if (shape === "text" && !text) fail("A note needs text.", [itemId]);
  const [a, b] = points;
  if (need === 2 && a && b && distance(a, b) < 0.5) fail(`The ${shape} is too small to see. Drag it out further.`, [itemId]);
}

const MODEL_VIEW_TYPES: ReadonlySet<string> = new Set(["floor_plan", "ceiling_plan", "section", "elevation"]);

/** A locked 3D view's picture is frozen: the notes, tags and dimensions it holds were placed for it. */
function refuseLockedView(docs: DocumentIndex, view: ViewElement, what: string): void {
  if (view.viewType === "three_d" && view.props?.locked === true) fail(lockedViewWords(view.name, what, (docs.itemsByOwner.get(view.id) ?? []).length), [view.id], "in_use");
}

/**
 * What a drawing item on a saved 3D view may be, and what only one may store.
 * A 3D view takes notes, tags and dimensions; each is tied to the model
 * (`annotation/view3d-anchors.ts`), so the view has to be locked and every
 * peer has to read the fields. Model points are refused everywhere else.
 */
function checkOn3dView(reader: TrackedReader, owner: BimElement, itemId: string, shape: DrawingItem["shape"], dim: DimSpec | undefined, tag: TagSpec | undefined): void {
  const in3d = owner.kind === "view" && owner.viewType === "three_d";
  if (!in3d) {
    if (dim?.anchors3d || dim?.axis3d || tag?.anchor3d) fail("Only a dimension or tag on a locked 3D view is tied to points in the model. In a plan or a section, give it points on the drawing or elements to follow.", [itemId]);
    return;
  }
  if (shape !== "text" && shape !== "tag" && shape !== "dimension") fail("Lines and shapes go on a sheet, a detail view, a plan or a section. A locked 3D view takes notes, tags and dimensions.", [owner.id], "wrong_kind");
  const problem = view3dAnnotationProblem(owner);
  if (problem) fail(problem, [owner.id]);
  if (!peerReads(VIEW_3D_ANNOTATIONS_FEATURE)) fail("Notes, tags and dimensions on a 3D view can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [itemId]);
  if (shape !== "dimension") return;
  const dimProblem = view3dDimensionProblem(owner);
  if (dimProblem) fail(dimProblem, [owner.id]);
  if (!dim) fail("A dimension on a 3D view needs the two model points it measures between.", [itemId]);
  if (dim.kind !== "aligned" || dim.chain || dim.refs) fail("A dimension on a 3D view measures the true distance between two points in the model, one at a time. Chains, angles and radii go in a plan or a section.", [itemId]);
  if (!dim.anchors3d) fail("A dimension on a 3D view needs the two model points it measures between: paper points would measure the picture, not the model.", [itemId]);
  for (const a of dim.anchors3d) {
    if (!a.elementId) continue;
    const el = reader.find(asElementId(a.elementId));
    if (!el || ("deleted" in el && el.deleted)) fail(`The element ${a.elementId} this dimension measures to doesn't exist.`, [itemId, a.elementId], "element_not_found");
  }
  const measured = dimension3d(reader.model, owner, { dim });
  if (!measured) fail("This dimension's two points are in the same place, or one is on an element a 3D view draws no body for. Pick two points apart, on elements the view shows.", [itemId]);
  if (measured.ratio < MIN_MEASURABLE_RATIO) fail(unmeasurableWords(owner.name), [itemId]);
}

/** A callout names a live plan, section or detail view other than the one it is drawn in, and its box has some size. */
function checkCallout(reader: TrackedReader, shape: DrawingItem["shape"], spec: DrawingItem["callout"], ownerId: string, itemId: string, points: readonly Vec2[]): void {
  if (shape !== "callout") {
    if (spec) fail("Only a callout takes a callout spec.", [itemId]);
    return;
  }
  if (!spec) fail("A callout needs the view it refers to (callout.viewId).", [itemId]);
  if (spec.viewId === ownerId) fail("A callout can't refer to the view it is drawn in. Pick the enlarged view it points to.", [itemId]);
  const target = reader.find(asElementId(spec.viewId));
  if (!target || target.kind !== "view" || target.deleted) fail(`There is no view ${spec.viewId} for the callout to refer to. It may have been deleted.`, [spec.viewId], "element_not_found");
  if (target.viewType === "schedule" || target.viewType === "three_d") fail(`"${target.name}" is a ${target.viewType === "schedule" ? "schedule" : "3D view"}; callouts refer to a plan, section or detail view.`, [spec.viewId], "wrong_kind");
  const [a, b] = points;
  if (spec.boundary) {
    const cleaned = cleanPolygon(spec.boundary, 0.5);
    const bounds = polygonBounds(cleaned);
    if (cleaned.length < 3 || !bounds || bounds.max.x - bounds.min.x < 1 || bounds.max.y - bounds.min.y < 1) {
      fail("A polygonal callout boundary needs at least three non-collinear corners with non-zero area.", [itemId]);
    }
    return;
  }
  if (a && b && (Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1)) fail("The callout's box is too small to see. Drag it out further.", [itemId]);
}

/** The detailing fields a command sets (only the ones it names). */
function detailFieldsOf(c: { lineStyle?: DrawingItem["lineStyle"]; closed?: boolean; ccw?: boolean; fill?: DrawingItem["fill"]; component?: DrawingItem["component"]; batt?: DrawingItem["batt"]; category?: DrawingItem["category"]; detailGroup?: string; pinned?: boolean }): Partial<DrawingItem> {
  return {
    ...(c.lineStyle ? { lineStyle: c.lineStyle } : {}),
    ...(c.closed !== undefined ? { closed: c.closed } : {}),
    ...(c.ccw !== undefined ? { ccw: c.ccw } : {}),
    ...(c.fill ? { fill: c.fill } : {}),
    ...(c.component ? { component: c.component } : {}),
    ...(c.batt ? { batt: c.batt } : {}),
    ...(c.category ? { category: c.category } : {}),
    ...(c.detailGroup ? { detailGroup: c.detailGroup } : {}),
    ...(c.pinned ? { pinned: true } : {}),
  };
}

/** `"callouts"` is stored only when every peer reads `drafting:callouts`. Hiding tags, and drawing a callout bubble, stay on the older shape. */
function refuseUngatedCallouts(id: string, drafting: string | readonly string[] | undefined): void {
  const uses = drafting === "callouts" || (Array.isArray(drafting) && drafting.includes("callouts"));
  if (uses && !peerReads(DRAFTING_CALLOUTS_FEATURE)) {
    fail("Callouts as their own drafting category can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [id]);
  }
}

/** A tag's background, own leader choice or name-and-number words are stored only by peers that read them. */
function checkTagStored(itemId: string, tag: TagSpec | undefined): void {
  if (tag && tagSpecNeedsMaskLeaderPeers(tag) && !peerReads(TAGS_MASK_LEADER_FEATURE)) {
    fail("This tag's background, leader or room words can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [itemId]);
  }
}

/** A dimension to the middle of a side of an element's plan box is stored only by peers that read `placement:anchors`. */
function checkDimStored(itemId: string, dim: DimSpec | undefined): void {
  const edges: readonly string[] = BOX_EDGE_ANCHORS;
  if (dim?.refs?.some((r) => r !== null && edges.includes(r.anchor)) && !peerReads(PLACEMENT_ANCHORS_FEATURE)) {
    fail("A dimension to the side of a footing or column can't be saved yet: the model server this model is open on is an older version. Dimension to its centre, or try again once it is updated.", [itemId]);
  }
}

/** References an annotation names must exist: model elements, or drawing items in the same view. */
function checkReferences(reader: TrackedReader, ownerId: string, itemId: string, dim: DimSpec | undefined, tag: TagSpec | undefined): void {
  const ids = [...(dim?.refs ?? []).flatMap((r) => (r ? [r.elementId] : [])), ...(tag ? [tag.elementId] : [])];
  for (const ref of ids) {
    // A linked model's element is outside the model: the dimension keeps its point and follows it while the link is loaded.
    if (dim && !tag && parseLinkedElementKey(ref)) {
      if (!peerReads(ANNOTATION_LINKED_ANCHORS_FEATURE)) fail("This dimension can't be attached to the linked model yet: the model server this model is open on is an older version. Try again once it is updated.", [itemId]);
      continue;
    }
    const el = reader.find(asElementId(ref));
    if (!el || ("deleted" in el && el.deleted)) refuseMissing(`The element ${ref} this annotation points at doesn't exist.`, [{ id: asElementId(ref) }], [asElementId(itemId)]);
    if (el.kind === "drawing_item" && el.ownerId !== ownerId) fail("A dimension can follow drawing items only in its own view.", [itemId, ref]);
    if (tag && ref === tag.elementId && (el.kind === "drawing_item" || el.kind === "view" || el.kind === "sheet" || el.kind === "viewport")) fail("Tags label model elements, not drawings.", [itemId, ref], "wrong_kind");
  }
  if (tag?.styleId) {
    // Read the style's record (when stored) so an edit racing its deletion conflicts.
    reader.find(asElementId(tag.styleId));
    const style = organizationOf(reader.model).tagStyleById.get(tag.styleId);
    if (!style) refuseMissing(`There is no tag style "${tag.styleId}". It may have been deleted; pick another in Tag styles.`, [{ id: asElementId(tag.styleId) }], [asElementId(itemId)]);
    const appliesTo = style.entry.appliesTo ?? [];
    const el = reader.model.elements[tag.elementId];
    const kind = el ? tagStyleCategoryOf(reader.model, el) : null;
    if (appliesTo.length > 0 && (!kind || !appliesTo.includes(kind))) {
      fail(`The tag style "${style.entry.name}" labels ${appliesTo.map((k) => k.replace(/_/g, " ")).join(", ")}, not ${kind ? kind.replace(/_/g, " ") : "this kind of element"}. Pick a style made for it, or widen what this one applies to in Tag styles.`, [itemId, tag.styleId, tag.elementId], "wrong_kind");
    }
  }
}

// ── Executor ─────────────────────────────────────────────────────────────────

function finishDocs(reader: TrackedReader, working: Record<string, BimElement>, touched: readonly ElementId[], authored: AuthoredWrite[]): ExecuteResult {
  const base = reader.model;
  checkStoredDisciplines(base.elements, working, touched);
  const derived = recomputeDerivedAfter(base, working, touched);
  const changed = [...new Set<ElementId>([...touched, ...derived.changedIds])];
  const check = checkEdit(base, base, derived.model, changed, touched);
  const issue = check.refusal;
  if (issue) return { ok: false, error: { code: issue.code, message: issue.message, elementIds: issue.elementIds } };
  markKnownIssues(derived.model, check.open);
  // A local prediction is drawn straight away (the sheet follows a crop drag); carry every kernel index rather than rebuilding cold.
  sharePartitionIndex(base.elements, derived.model.elements, changed);
  shareDocumentIndex(base.elements, derived.model, changed);
  carryOrganization(base.elements, derived.model.elements, changed);
  carryClassIndexes(base.elements, derived.model.elements, changed);
  carryRevision(base.elements, derived.model.elements, changed);
  const res: ExecuteOk = {
    ok: true,
    model: derived.model,
    changedIds: changed,
    removedIds: [],
    removedConnections: [],
    addedConnections: [],
    readSet: reader.readSet(),
    authored,
    intents: authored.map((a) => ({ kind: "field_equals" as const, elementId: a.elementId, field: a.field, value: a.value })),
    ...(check.open.length > 0 ? { openIssues: check.open } : {}),
  };
  return recordDirectTouched(res, touched);
}

const NEW_META = { version: 0, authoredRev: {} } as const;

/** What a document edit outside this file (block commands) writes through: the same reader, working set and authored list a view command uses. */
export interface DocumentEditContext {
  readonly model: ModelState;
  readonly reader: TrackedReader;
  readonly write: (el: BimElement) => void;
  readonly authored: AuthoredWrite[];
}

/**
 * Run a document edit with the view commands' frame: derived values, the
 * edit check, the shared partition and document indexes, and the
 * cross-element document rules. A KernelError thrown by `edit` is a refusal.
 */
export function executeDocumentEdit(model: ModelState, edit: (ctx: DocumentEditContext) => void): ExecuteResult {
  return guard(() => {
    const reader = new TrackedReader(model);
    const working = draftElements(model.elements);
    const touched: ElementId[] = [];
    const authored: AuthoredWrite[] = [];
    edit({
      model,
      reader,
      authored,
      write: (el) => {
        working[el.id] = el;
        touched.push(el.id);
      },
    });
    const result = finishDocs(reader, working, touched, authored);
    if (result.ok) {
      const issue = documentIssue(model, result.model, touched);
      if (issue) return issue;
    }
    return result;
  });
}

export function executeViewCommand(model: ModelState, command: ViewCommand): ExecuteResult {
  return guard(() => {
    const reader = new TrackedReader(model);
    const working = draftElements(model.elements);
    const touched: ElementId[] = [];
    const authored: AuthoredWrite[] = [];
    const write = (el: BimElement) => {
      const refusal = documentRestoreRefusal(el, working[el.id]);
      if (refusal) fail(refusal, [el.id]);
      working[el.id] = el;
      touched.push(el.id);
    };
    const docs = () => documentIndex(model);
    refuseDiagramFrameEdit(model, command);
    if ((command.type === "create_view_template" || command.type === "update_view_template") && command.props?.detailSource != null) {
      fail("A library detail source belongs to a placed detail, not a view template.", [command.viewTemplateId]);
    }

    switch (command.type) {
      case "create_view_template": {
        if (!peerReads(VIEW_TEMPLATES_FEATURE)) {
          fail("View templates can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [command.viewTemplateId]);
        }
        mustBeNew(model, command.viewTemplateId);
        checkFlythroughPatch("template", command.props.flythrough, command.viewTemplateId);
        checkCategoryOverridesPatch(command.props, command.viewTemplateId);
        refuseUngatedCallouts(command.viewTemplateId, command.props.hiddenDraftingCategories);
        refuseUngatedCallouts(command.viewTemplateId, command.props.hideDrafting);
        for (const vt of command.viewTypes?.length ? command.viewTypes : (["floor_plan"] as const)) {
          checkViewGraphicsPatch(vt, command.props, command.viewTemplateId);
        }
        const clash = docs().viewTemplates.find((t) => t.name.trim().toLowerCase() === command.name.trim().toLowerCase());
        if (clash) fail(`A view template named "${clash.name}" already exists. Pick another name.`, [clash.id], "already_exists");
        const props = mergeProps(undefined, command.props) as ViewTemplateProps;
        write({
          ...NEW_META,
          id: asElementId(command.viewTemplateId),
          kind: "view_template",
          name: command.name,
          ...(command.description !== undefined ? { description: command.description } : {}),
          ...(command.viewTypes && command.viewTypes.length > 0 ? { viewTypes: [...command.viewTypes] } : {}),
          locks: [...new Set(command.locks)],
          props,
          ...(command.sourceLibraryId ? { sourceLibraryId: command.sourceLibraryId } : {}),
          partition: documentPartition(undefined, props.discipline),
        });
        break;
      }
      case "update_view_template": {
        if (!peerReads(VIEW_TEMPLATES_FEATURE)) {
          fail("View templates can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [command.viewTemplateId]);
        }
        const tpl = live(reader, command.viewTemplateId, "view_template", "The view template");
        if (command.props) {
          checkFlythroughPatch("template", command.props.flythrough, tpl.id);
          checkCategoryOverridesPatch(command.props, tpl.id);
          refuseUngatedCallouts(tpl.id, command.props.hiddenDraftingCategories);
          refuseUngatedCallouts(tpl.id, command.props.hideDrafting);
          const vts = command.viewTypes === null ? (["floor_plan"] as const) : (command.viewTypes ?? tpl.viewTypes ?? (["floor_plan"] as const));
          for (const vt of vts.length ? vts : (["floor_plan"] as const)) {
            checkViewGraphicsPatch(vt, command.props, tpl.id);
          }
        }
        if (command.name !== undefined) {
          const clash = docs().viewTemplates.find((t) => t.id !== tpl.id && t.name.trim().toLowerCase() === command.name!.trim().toLowerCase());
          if (clash) fail(`A view template named "${clash.name}" already exists. Pick another name.`, [clash.id], "already_exists");
        }
        const nextProps = command.props ? (mergeProps(tpl.props as ViewProps, command.props) as ViewTemplateProps) : tpl.props;
        const nextLocks = command.locks !== undefined ? [...new Set(command.locks)] : tpl.locks;
        const nextDesc = command.description === null ? undefined : (command.description ?? tpl.description);
        const nextViewTypes = command.viewTypes === null ? undefined : (command.viewTypes ?? tpl.viewTypes);
        const updated: ViewTemplateElement = {
          ...tpl,
          name: command.name ?? tpl.name,
          ...(nextDesc !== undefined ? { description: nextDesc } : { description: undefined }),
          ...(nextViewTypes && nextViewTypes.length > 0 ? { viewTypes: [...nextViewTypes] } : { viewTypes: undefined }),
          locks: nextLocks,
          props: nextProps,
          partition: documentPartition(undefined, nextProps.discipline),
        };
        if (command.props || command.locks) {
          // Resolve against the proposed template before publishing it. The
          // resolver reads only that template, so a one-record map suffices.
          const proposed = { [tpl.id]: updated };
          for (const v of docs().views) {
            if (v.props?.viewTemplateId !== tpl.id) continue;
            const bound = live(reader, v.id, "view", "The view");
            checkProps(bound.viewType, bakeResolvedTemplateProps(proposed, bound), bound.id, unitSystemOf(model));
          }
        }
        write(updated);
        if (command.name !== undefined) authored.push({ elementId: tpl.id, field: F.name, value: updated.name });
        if (command.locks !== undefined) authored.push({ elementId: tpl.id, field: "doc:locks", value: canonicalJson(updated.locks) });
        if (command.props) {
          for (const key of Object.keys(command.props)) {
            authored.push({ elementId: tpl.id, field: F.prop(key), value: canonicalJson(propValue(updated.props as ViewProps, key)) });
          }
        }
        break;
      }
      case "delete_view_template": {
        const tpl = live(reader, command.viewTemplateId, "view_template", "The view template");
        // Bake resolved template props onto every bound view before detaching so deleting a template preserves view settings.
        for (const v of docs().views) {
          if (v.props?.viewTemplateId !== tpl.id) continue;
          const liveV = live(reader, v.id, "view", "The view");
          const nextProps = bakeResolvedTemplateProps(model.elements, liveV);
          const level = nextProps.level ?? liveV.partition?.level;
          const partition = documentPartition(level === PROJECT_DOCUMENT_LEVEL ? undefined : level, nextProps.discipline);
          write({ ...liveV, props: nextProps, partition });
          for (const key of bakedTemplatePropKeys(liveV.props, nextProps, tpl)) {
            authored.push({ elementId: liveV.id, field: F.prop(key), value: canonicalJson(propValue(nextProps, key)) });
          }
        }
        write({ ...tpl, deleted: true });
        authored.push({ elementId: tpl.id, field: F.deleted, value: "true" });
        break;
      }
      case "create_view": {
        mustBeNew(model, command.viewId);
        checkFlythroughPatch(command.viewType, command.props?.flythrough, command.viewId);
        checkCategoryOverridesPatch(command.props, command.viewId);
        checkViewGraphicsPatch(command.viewType, command.props, command.viewId);
        checkDiagramKindPatch(command.props, command.viewId);
        if (command.props?.viewTemplateId) {
          const tpl = live(reader, command.props.viewTemplateId, "view_template", "The view template");
          if (tpl.viewTypes && tpl.viewTypes.length > 0 && !tpl.viewTypes.includes(command.viewType)) {
            fail(`View template "${tpl.name}" does not apply to ${command.viewType} views.`, [command.viewId, tpl.id]);
          }
        }
        const props = withCanonicalLevel(model, defaultViewProps(command.viewType, command.props));
        checkProps(command.viewType, props, command.viewId, unitSystemOf(model));
        if (props.viewTemplateId) checkProps(command.viewType, bakeResolvedTemplateProps(model.elements, { viewType: command.viewType, props }), command.viewId, unitSystemOf(model));
        uniqueViewName(docs(), command.name, null);
        // No crop given: derive from cropPolygon when set, else a matching level plan's crop, else fit content.
        const polyCrop = props.cropPolygon && props.cropPolygon.length >= 3 ? polygonBounds(props.cropPolygon) : null;
        const c = command.crop ?? polyCrop ?? matchingPlanCrop(model, command.viewType, props.level) ?? fitCrop(model, { viewType: command.viewType, props }, []);
        checkCrop(c, command.viewId);
        write({
          ...NEW_META,
          id: asElementId(command.viewId),
          kind: "view",
          name: command.name,
          viewType: command.viewType,
          cropMin: roundVec(c.min),
          cropMax: roundVec(c.max),
          props: command.viewType === "three_d" ? withDefault3d(model, props, c) : props,
          partition: documentPartition(props.level, props.discipline),
        });
        break;
      }
      case "rename_view": {
        const view = live(reader, command.viewId, "view", "The view");
        uniqueViewName(docs(), command.name, view.id);
        write({ ...view, name: command.name });
        authored.push({ elementId: view.id, field: F.name, value: command.name });
        break;
      }
      case "duplicate_view": {
        const view = live(reader, command.viewId, "view", "The view");
        mustBeNew(model, command.newViewId);
        const newName = command.name ?? nextCopyName(docs(), view.name);
        uniqueViewName(docs(), newName, null);
        refuseUngatedCallouts(command.newViewId, view.props?.hiddenDraftingCategories);
        checkGridHeadsPatch(view.props?.gridHeads, command.newViewId);
        checkFlythroughPatch(view.viewType, view.props?.flythrough, command.newViewId);
        const copy: ViewElement = { ...view, ...NEW_META, id: asElementId(command.newViewId), name: newName, props: withoutWorking(view.props) };
        write(copy);
        for (const item of docs().itemsByOwner.get(view.id) ?? []) {
          const itemId = derivedId(`${command.newViewId}~${item.id}`);
          mustBeNew(model, itemId);
          reader.find(item.id);
          write({ ...item, ...NEW_META, id: asElementId(itemId), ownerId: copy.id });
        }
        break;
      }
      case "delete_view": {
        const view = live(reader, command.viewId, "view", "The view");
        const vp = docs().viewportByView.get(view.id);
        if (vp) {
          const sheet = reader.find(vp.sheetId);
          const where = sheet?.kind === "sheet" ? `sheet ${sheet.number}` : "a sheet";
          if ((command.placed ?? "refuse") === "refuse") fail(`${label(view)} is placed on ${where}. Remove it from the sheet first, or delete it from the sheet too.`, [view.id, vp.id], "in_use");
          reader.find(vp.id);
          write({ ...vp, deleted: true });
          authored.push({ elementId: vp.id, field: F.deleted, value: "true" });
          if (sheet?.kind === "sheet") write({ ...sheet, viewIds: sheet.viewIds.filter((v) => v !== view.id) });
        }
        write({ ...view, deleted: true });
        authored.push({ elementId: view.id, field: F.deleted, value: "true" });
        break;
      }
      case "set_view_properties": {
        const view = live(reader, command.viewId, "view", "The view");
        checkFlythroughPatch(view.viewType, command.props.flythrough, view.id);
        checkCategoryOverridesPatch(command.props, view.id);
        checkViewGraphicsPatch(view.viewType, command.props, view.id);
        checkDiagramKindPatch(command.props, view.id, view.props);
        if (command.props.diagramHints !== undefined && !view.props?.diagram && !command.props.diagram) {
          fail("Only live diagram views have diagram hints.", [view.id]);
        }
        if (command.props.viewTemplateId) {
          const tpl = live(reader, command.props.viewTemplateId, "view_template", "The view template");
          if (tpl.viewTypes && tpl.viewTypes.length > 0 && !tpl.viewTypes.includes(view.viewType)) {
            fail(`View template "${tpl.name}" does not apply to ${view.viewType} views.`, [view.id, tpl.id]);
          }
        }
        const detachingTemplateId =
          command.props.viewTemplateId === null && view.props?.viewTemplateId && command.resetTemplateProps !== true
            ? view.props.viewTemplateId
            : null;
        const detachingEl = detachingTemplateId ? reader.find(detachingTemplateId) : undefined;
        const detachingTpl = detachingEl?.kind === "view_template" && !detachingEl.deleted ? detachingEl : undefined;
        const baseProps = detachingTemplateId ? bakeResolvedTemplateProps(model.elements, view) : view.props;
        const mergedProps = withCanonicalLevel(model, mergeProps(baseProps, command.props));
        const props =
          view.viewType === "profile" && command.props.profile && command.props.scale === undefined
            ? { ...mergedProps, scale: command.props.profile.horizontalScale }
            : mergedProps;
        checkProps(view.viewType, props, view.id, unitSystemOf(model));
        if (props.viewTemplateId) checkProps(view.viewType, bakeResolvedTemplateProps(model.elements, { viewType: view.viewType, props }), view.id, unitSystemOf(model));
        // A view that stays locked keeps its picture. Its scale is free: its annotation is paper-sized at any scale.
        if (view.props?.locked === true && props.locked === true) {
          if (command.props.projection !== undefined && command.props.projection !== (view.props.projection ?? "perspective")) refuseLockedView(docs(), view, "projection");
          if (command.crop || (command.props.cropView !== undefined && command.props.cropView !== (view.props.cropView !== false))) refuseLockedView(docs(), view, "crop box");
        }
        const organizationProblem = viewOrganizationProblem(model, command.props);
        if (organizationProblem) fail(organizationProblem, [view.id], "element_not_found");
        let cropMin = view.cropMin;
        let cropMax = view.cropMax;
        if (command.crop) {
          checkCrop(command.crop, view.id);
          cropMin = roundVec(command.crop.min);
          cropMax = roundVec(command.crop.max);
          authored.push({ elementId: view.id, field: F.crop, value: canonicalJson({ min: cropMin, max: cropMax }) });
        } else if ((view.viewType === "section" || view.viewType === "elevation") && command.props.section) {
          // A moved cut line re-crops along its new length.
          const c = sectionDefaultCrop({ props });
          cropMin = c.min;
          cropMax = { x: c.max.x, y: view.cropMax.y };
        }
        const level = props.level ?? view.partition?.level;
        const cropped: ViewElement = { ...view, props, cropMin, cropMax, partition: documentPartition(level === PROJECT_DOCUMENT_LEVEL ? undefined : level, props.discipline) };
        const next = command.crop ? boxOnPlanCrop(cropped, authored) : cropped;
        write(next);
        const writtenPropKeys = new Set([
          ...(detachingTemplateId && baseProps ? bakedTemplatePropKeys(view.props, baseProps, detachingTpl) : []),
          ...Object.keys(command.props).map((k) => (k === "diagramHints" ? "diagram" : k)),
          ...replacedScheduleKinds(view.props, command.props),
        ]);
        for (const key of writtenPropKeys) {
          authored.push({ elementId: view.id, field: F.prop(key), value: canonicalJson(propValue(props, key)) });
        }
        if (view.viewType === "profile" && command.props.profile && command.props.scale === undefined && props.scale !== view.props?.scale) {
          authored.push({ elementId: view.id, field: F.prop("scale"), value: canonicalJson(props.scale) });
        }
        // The window a live diagram fills is what it draws from the model now, not just its own drafting.
        const items = viewContentItems(model, view);
        const syncedScale =
          command.props.scale !== undefined || (view.viewType === "profile" && command.props.profile !== undefined)
            ? props.scale
            : undefined;
        followCrop(reader, docs(), viewWindow(view, effectiveCrop(model, view, items), model), viewWindow(next, effectiveCrop(model, next, viewContentItems(model, next)), model), next, write, authored, command.keepViewportCenter === true, syncedScale);
        break;
      }
      case "set_view_crop": {
        const view = live(reader, command.viewId, "view", "The view");
        if (view.viewType === "schedule") fail("A schedule is always as big as its rows; it has no crop box. Change its columns or filters instead.", [view.id]);
        if (command.crop && command.fit) fail("Send a crop box or ask to fit it to the content, not both.", [view.id]);
        if (command.farClipMm !== undefined && view.viewType !== "section" && view.viewType !== "elevation") fail("Only sections and elevations have a far clip depth.", [view.id]);
        if (command.crop || command.fit || command.cropPolygon !== undefined || (command.cropView !== undefined && command.cropView !== (view.props?.cropView !== false))) refuseLockedView(docs(), view, "crop box");
        const items = viewContentItems(model, view);
        let props: ViewProps = view.props ?? {};
        const setProp = <K extends "cropView" | "showCropBox" | "annotationCrop" | "annotationCropOffsetMm" | "levelLeftExtMm" | "levelRightExtMm">(key: K, value: ViewProps[K] | undefined) => {
          if (value === undefined) return;
          props = { ...props, [key]: value };
          authored.push({ elementId: view.id, field: F.prop(key), value: canonicalJson(value) });
        };
        setProp("cropView", command.cropView);
        setProp("showCropBox", command.showCropBox);
        setProp("annotationCrop", command.annotationCrop);
        setProp("annotationCropOffsetMm", command.annotationCropOffsetMm);
        setProp("levelLeftExtMm", command.levelLeftExtMm);
        setProp("levelRightExtMm", command.levelRightExtMm);
        if (command.section !== undefined) {
          props = { ...props, section: command.section };
          authored.push({ elementId: view.id, field: F.prop("section"), value: canonicalJson(props.section) });
        }
        if (command.farClipMm !== undefined && props.section) {
          props = { ...props, section: { ...props.section, depthMm: round(command.farClipMm) } };
          authored.push({ elementId: view.id, field: F.prop("section"), value: canonicalJson(props.section) });
        }
        let polyBounds: { readonly min: Vec2; readonly max: Vec2 } | null = null;
        if (command.cropPolygon !== undefined) {
          if (command.cropPolygon === null) {
            const { cropPolygon: _drop, ...withoutPoly } = props;
            props = withoutPoly;
            authored.push({ elementId: view.id, field: F.prop("cropPolygon"), value: "null" });
          } else {
            const cleaned = cleanPolygon(command.cropPolygon.map(roundVec), 0.5);
            const bounds = polygonBounds(cleaned);
            if (cleaned.length < 3 || !bounds || bounds.max.x - bounds.min.x < 25.4 || bounds.max.y - bounds.min.y < 25.4) {
              fail("A polygonal crop boundary needs at least three corners spanning at least 1 in each way.", [view.id]);
            }
            props = { ...props, cropPolygon: cleaned };
            authored.push({ elementId: view.id, field: F.prop("cropPolygon"), value: canonicalJson(cleaned) });
            polyBounds = bounds;
            if (command.cropView === undefined && props.cropView === false) setProp("cropView", true);
          }
        }
        const wanted = command.crop ?? polyBounds ?? (command.fit ? fitCrop(model, view, items) : null);
        let cropMin = view.cropMin;
        let cropMax = view.cropMax;
        if (wanted) {
          checkCrop(wanted, view.id);
          cropMin = roundVec(wanted.min);
          cropMax = roundVec(wanted.max);
          authored.push({ elementId: view.id, field: F.crop, value: canonicalJson({ min: cropMin, max: cropMax }) });
          // Moving the crop box means you want it to crop.
          if (command.cropView === undefined && props.cropView === false) setProp("cropView", true);
        }
        const cropped: ViewElement = { ...view, props, cropMin, cropMax };
        const next = wanted ? boxOnPlanCrop(cropped, authored) : cropped;
        write(next);
        followCrop(reader, docs(), viewWindow(view, effectiveCrop(model, view, items), model), viewWindow(next, effectiveCrop(model, next, items), model), next, write, authored, command.keepViewportCenter === true);
        break;
      }
      case "create_3d_view":
      case "set_3d_view_camera":
      case "set_3d_crop_box":
        if (isView3dCommand(command)) {
          executeView3dCommand(
            {
              model,
              views: docs().views,
              view: (viewId) => live(reader, viewId, "view", "The view"),
              write,
              authored,
              uniqueName: (wanted, except) => uniqueViewName(docs(), wanted, except === null ? null : asElementId(except)),
              partition: () => documentPartition(undefined, undefined),
              annotations: (viewId) => (docs().itemsByOwner.get(asElementId(viewId)) ?? []).length,
              follow: (before, after) => {
                const items = docs().itemsByOwner.get(after.id) ?? [];
                followCrop(reader, docs(), viewWindow(before, effectiveCrop(model, before, items), model), viewWindow(after, effectiveCrop(model, after, items), model), after, write, authored);
              },
            },
            command,
          );
        }
        break;
      case "create_sheet": {
        mustBeNew(model, command.sheetId);
        if (titleBlockNeedsInlineImages(command.titleBlockRow?.definition) && !peerReads(SHEET_INLINE_IMAGES_FEATURE)) fail(INLINE_IMAGES_OLD_PEER, [command.sheetId]);
        uniqueSheetNumber(docs(), command.number, null);
        checkSheetDiscipline(command.discipline, undefined, command.sheetId);
        const props: SheetProps = {
          ...(command.showAlignmentGuides !== undefined ? { showAlignmentGuides: command.showAlignmentGuides } : {}),
          titleBlock: command.titleBlock ?? "arch_d_mutinybim",
          ...(command.titleBlockRow ? { titleBlockRow: command.titleBlockRow } : {}),
          ...(command.fields ? { fields: command.fields } : {}),
          ...(command.revisions && command.revisions.length > 0 ? { revisions: command.revisions } : {}),
          ...(command.discipline ? { discipline: command.discipline } : {}),
          ...(command.group ? { group: command.group } : {}),
          ...(command.sortOrder !== undefined ? { sortOrder: command.sortOrder } : {}),
        };
        write({ ...NEW_META, id: asElementId(command.sheetId), kind: "sheet", number: command.number, title: command.name, viewIds: [], props, partition: documentPartition(undefined, undefined) });
        break;
      }
      case "set_sheet_properties": {
        const sheet = live(reader, command.sheetId, "sheet", "The sheet");
        checkSheetDiscipline(command.discipline, sheet.props?.discipline, sheet.id);
        if (command.number !== undefined) {
          uniqueSheetNumber(docs(), command.number, sheet.id);
          authored.push({ elementId: sheet.id, field: F.number, value: command.number });
        }
        if (command.name !== undefined) authored.push({ elementId: sheet.id, field: F.title, value: command.name });
        if (command.titleBlock !== undefined) authored.push({ elementId: sheet.id, field: F.titleBlock, value: command.titleBlock });
        if (command.titleBlockRow !== undefined) authored.push({ elementId: sheet.id, field: F.titleBlockRow, value: command.titleBlockRow ? `${command.titleBlockRow.id}@${command.titleBlockRow.revision}` : "" });
        if (command.revisions !== undefined && command.revisionPatch !== undefined) {
          fail("Pass either full revisions or revisionPatch, not both.", [sheet.id]);
        }
        const nextRevisions =
          command.revisions !== undefined
            ? command.revisions
            : command.revisionPatch !== undefined
              ? applyKeyedTextPatch(
                  sheet.props?.revisions ?? [],
                  {
                    ...(command.revisionPatch.upsert ? { upsert: command.revisionPatch.upsert } : {}),
                    ...(command.revisionPatch.remove ? { remove: command.revisionPatch.remove } : {}),
                    ...(command.revisionPatch.replace
                      ? { replace: command.revisionPatch.replace.map((r) => ({ key: r.number, replace: r.replace })) }
                      : {}),
                  },
                  {
                    keyOf: (r) => r.number,
                    textOf: (r) => r.description,
                    withText: (r, description) => ({ ...r, description }),
                    label: `sheet "${sheet.number}" revisions`,
                    keyLabel: "revision",
                    maxLength: 80,
                    maxItems: 20,
                    elementIds: [sheet.id],
                  },
                )
              : undefined;
        if (nextRevisions !== undefined) authored.push({ elementId: sheet.id, field: F.revisions, value: canonicalJson(nextRevisions) });
        if (command.discipline !== undefined) authored.push({ elementId: sheet.id, field: F.sheetDiscipline, value: command.discipline ?? "" });
        if (command.group !== undefined) authored.push({ elementId: sheet.id, field: F.sheetGroup, value: command.group ?? "" });
        if (command.sortOrder !== undefined) authored.push({ elementId: sheet.id, field: F.sheetSortOrder, value: command.sortOrder === null ? "" : String(command.sortOrder) });
        const nextFields = { ...(sheet.props?.fields ?? {}) };
        for (const [key, value] of Object.entries(command.fields ?? {})) {
          if (value === "") delete nextFields[key];
          else nextFields[key] = value;
          authored.push({ elementId: sheet.id, field: F.field(key), value });
        }
        for (const [key, ops] of Object.entries(command.fieldReplace ?? {})) {
          if (command.fields && key in command.fields) {
            fail(`Pass either fields.${key} or fieldReplace.${key}, not both.`, [sheet.id]);
          }
          const current = nextFields[key];
          if (typeof current !== "string") {
            fail(`Sheet "${sheet.number}" has no "${key}" field text to patch.`, [sheet.id]);
          }
          const patched = applyTextReplaces(current, ops, `sheet "${sheet.number}" field "${key}"`, [sheet.id], 200);
          if (patched === "") delete nextFields[key];
          else nextFields[key] = patched;
          authored.push({ elementId: sheet.id, field: F.field(key), value: patched });
        }
        const { titleBlockRow: keptRow, discipline: keptDisc, group: keptGroup, sortOrder: keptSort, ...keptProps } = sheet.props ?? {};
        const row = command.titleBlockRow === undefined ? keptRow : command.titleBlockRow ?? undefined;
        if (command.titleBlockRow && titleBlockNeedsInlineImages(command.titleBlockRow.definition) && !peerReads(SHEET_INLINE_IMAGES_FEATURE)) fail(INLINE_IMAGES_OLD_PEER, [sheet.id]);
        const disc = command.discipline === undefined ? keptDisc : command.discipline ?? undefined;
        const grp = command.group === undefined ? keptGroup : command.group ?? undefined;
        const sortOrd = command.sortOrder === undefined ? keptSort : command.sortOrder ?? undefined;
        const next: Sheet = {
          ...sheet,
          number: command.number ?? sheet.number,
          title: command.name ?? sheet.title,
          props: {
            ...keptProps,
            ...(command.showAlignmentGuides !== undefined ? { showAlignmentGuides: command.showAlignmentGuides } : {}),
            ...(row ? { titleBlockRow: row } : {}),
            ...(command.titleBlock ? { titleBlock: command.titleBlock } : {}),
            fields: nextFields,
            ...(nextRevisions !== undefined ? { revisions: nextRevisions } : {}),
            ...(disc ? { discipline: disc } : {}),
            ...(grp ? { group: grp } : {}),
            ...(sortOrd !== undefined ? { sortOrder: sortOrd } : {}),
          },
        };
        write(next);
        // A smaller title block must still hold every viewport.
        if (command.titleBlock || command.titleBlockRow !== undefined) for (const vp of docs().viewportsBySheet.get(sheet.id) ?? []) checkViewport(next, vp);
        break;
      }
      case "delete_sheet": {
        const sheet = live(reader, command.sheetId, "sheet", "The sheet");
        for (const vp of docs().viewportsBySheet.get(sheet.id) ?? []) {
          reader.find(vp.id);
          write({ ...vp, deleted: true });
        }
        for (const item of docs().itemsByOwner.get(sheet.id) ?? []) {
          reader.find(item.id);
          write({ ...item, deleted: true });
        }
        for (const item of docs().markupsBySheet.get(sheet.id) ?? []) {
          reader.find(item.id);
          write({ ...item, deleted: true });
        }
        write({ ...sheet, viewIds: [], deleted: true });
        authored.push({ elementId: sheet.id, field: F.deleted, value: "true" });
        break;
      }
      case "place_viewport": {
        mustBeNew(model, command.viewportId);
        const sheet = live(reader, command.sheetId, "sheet", "The sheet");
        const view = live(reader, command.viewId, "view", "The view");
        if (view.viewType === "schedule" && command.scale !== undefined && command.scale !== 1) fail("Schedules print at their own size; they have no drawing scale.", [view.id]);
        if (view.props?.workingFor) fail(`"${view.name}" is someone's working 3D view. Duplicate it to make a saved 3D view you can place on a sheet.`, [view.id], "in_use");
        const existing = docs().viewportByView.get(view.id);
        if (existing) {
          const other = model.elements[existing.sheetId];
          fail(`${label(view)} is already on ${other?.kind === "sheet" ? `sheet ${other.number}` : "another sheet"}. A view goes on one sheet; duplicate it to show it again.`, [view.id, existing.id], "in_use");
        }
        if (command.northArrowOffsetMm !== undefined && !peerReads(VIEWPORT_NORTH_ARROW_OFFSET_FEATURE)) {
          fail("Viewport north-arrow offsets can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [sheet.id]);
        }
        if (command.title !== undefined && !peerReads(VIEWPORT_TITLE_FEATURE)) {
          fail("Viewport titles can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [sheet.id]);
        }
        const s = printsAtOwnSize(view) ? 1 : (command.scale ?? view.props?.scale ?? DEFAULT_PLAN_SCALE);
        const vp: Viewport = {
          ...NEW_META,
          id: asElementId(command.viewportId),
          kind: "viewport",
          sheetId: sheet.id,
          viewId: view.id,
          center: roundVec(command.center),
          size: framePaperSize(model, view, viewWindowIn(model, view), s),
          scale: s,
          ...(command.northArrowOffsetMm ? { northArrowOffsetMm: roundVec(command.northArrowOffsetMm) } : {}),
          ...(command.titleOffsetMm ? { titleOffsetMm: roundVec(command.titleOffsetMm) } : {}),
          ...(command.titleRuleMm !== undefined ? { titleRuleMm: round(command.titleRuleMm) } : {}),
          ...(command.title !== undefined ? { title: command.title } : {}),
          partition: sheet.partition,
        };
        checkViewport(sheet, vp);
        write(vp);
        write({ ...sheet, viewIds: [...sheet.viewIds, view.id] });
        break;
      }
      case "move_viewport": {
        const vp = live(reader, command.viewportId, "viewport", "The viewport");
        const sheet = live(reader, vp.sheetId, "sheet", "The sheet");
        const center = roundVec(command.center);
        checkViewport(sheet, { ...vp, center });
        // A live diagram's frame grows from its top-left corner as the model changes. Moving it centres what it
        // prints now, so the centre asked for is the centre of what prints (and a drawing scale an older
        // placement stored, which it never printed at, is dropped).
        const view = reader.find(vp.viewId);
        const drawn = view?.kind === "view" && !view.deleted && view.props?.diagram ? framePaperSize(model, view, viewWindowIn(model, view), 1) : null;
        const resized = drawn !== null && (drawn.x !== vp.size.x || drawn.y !== vp.size.y);
        const rescaled = drawn !== null && vp.scale !== 1;
        write({ ...vp, center, ...(resized ? { size: drawn } : {}), ...(rescaled ? { scale: 1 } : {}) });
        authored.push({ elementId: vp.id, field: F.center, value: center });
        if (resized) authored.push({ elementId: vp.id, field: F.size, value: drawn });
        if (rescaled) authored.push({ elementId: vp.id, field: F.scale, value: 1 });
        break;
      }
      case "resize_viewport": {
        // The frame is the view's crop box at this scale: dragging its edges edits the crop.
        const vp = live(reader, command.viewportId, "viewport", "The viewport");
        const sheet = live(reader, vp.sheetId, "sheet", "The sheet");
        const view = live(reader, vp.viewId, "view", "The view");
        if (view.viewType === "schedule") fail("A schedule's frame is as big as its rows and columns. Change the schedule instead.", [vp.id]);
        if (view.viewType === "three_d" && view.props?.camera3d) fail("A 3D view's frame is its 3D crop box seen from its camera. Change the box (its grips or numbers) or the camera in the view; the frame follows.", [vp.id]);
        if (viewRotationDeg(siteOf(model), view) !== 0) fail(`This plan is turned to ${view.props?.orientation === "working_angle" ? "the working angle" : "true north"}, so its frame's edges aren't square to the crop box. Change the crop box in the view; the frame follows.`, [vp.id]);
        const items = viewContentItems(model, view);
        const oldCrop = effectiveCrop(model, view, items);
        const oldWindow = viewWindow(view, oldCrop, model);
        const center = roundVec(command.center ?? vp.center);
        const size = roundVec(command.size);
        checkViewport(sheet, { ...vp, center, size });
        const wc = rectCenter(oldWindow);
        const newCenter = { x: wc.x + (center.x - vp.center.x) * vp.scale, y: wc.y - (center.y - vp.center.y) * vp.scale };
        const half = { x: (size.x * vp.scale) / 2, y: (size.y * vp.scale) / 2 };
        const c = cropForWindow(view, oldCrop, { min: { x: newCenter.x - half.x, y: newCenter.y - half.y }, max: { x: newCenter.x + half.x, y: newCenter.y + half.y } }, model);
        checkCrop(c, view.id);
        const props: ViewProps = view.props?.cropView === false ? { ...view.props, cropView: true } : (view.props ?? {});
        const next = boxOnPlanCrop({ ...view, props, cropMin: c.min, cropMax: c.max }, authored);
        write(next);
        authored.push({ elementId: view.id, field: F.crop, value: canonicalJson({ min: c.min, max: c.max }) });
        if (view.props?.cropView === false) authored.push({ elementId: view.id, field: F.prop("cropView"), value: "true" });
        followCrop(reader, docs(), oldWindow, viewWindow(next, viewCrop(next), model), next, write, authored);
        break;
      }
      case "set_viewport_scale": {
        const vp = live(reader, command.viewportId, "viewport", "The viewport");
        const sheet = live(reader, vp.sheetId, "sheet", "The sheet");
        const view = live(reader, vp.viewId, "view", "The view");
        if (view.viewType === "schedule") fail("Schedules print at their own size; they have no drawing scale.", [vp.id]);
        // Keep the same crop box: the frame grows or shrinks on paper. Also sync the view's own scale so the view and sheet viewport never disagree.
        const size = framePaperSize(model, view, viewWindowIn(model, view), command.scale);
        checkViewport(sheet, { ...vp, size });
        write({ ...vp, scale: command.scale, size });
        authored.push({ elementId: vp.id, field: F.scale, value: command.scale });
        if (view.props?.scale !== command.scale) {
          const nextViewProps = { ...(view.props ?? {}), scale: command.scale };
          write({ ...view, props: nextViewProps });
          authored.push({ elementId: view.id, field: F.prop("scale"), value: canonicalJson(command.scale) });
        }
        break;
      }
      case "set_viewport_north_arrow": {
        const vp = live(reader, command.viewportId, "viewport", "The viewport");
        if ((command.offsetMm !== undefined || command.show === undefined) && !peerReads(VIEWPORT_NORTH_ARROW_OFFSET_FEATURE)) {
          fail("Viewport north-arrow offsets can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [vp.id]);
        }
        let next = vp;
        if (command.show !== undefined) {
          next = { ...next, northArrow: command.show };
          authored.push({ elementId: vp.id, field: F.northArrow, value: String(command.show) });
        }
        if (command.offsetMm !== undefined) {
          if (command.offsetMm === null) {
            const { northArrowOffsetMm: _drop, ...rest } = next;
            next = rest;
            authored.push({ elementId: vp.id, field: F.northArrowOffsetMm, value: "null" });
          } else {
            const northArrowOffsetMm = roundVec(command.offsetMm);
            next = { ...next, northArrowOffsetMm };
            authored.push({ elementId: vp.id, field: F.northArrowOffsetMm, value: canonicalJson(northArrowOffsetMm) });
          }
        }
        write(next);
        break;
      }
      case "set_viewport_title": {
        const vp = live(reader, command.viewportId, "viewport", "The viewport");
        if (command.title !== undefined && !peerReads(VIEWPORT_TITLE_FEATURE)) {
          fail("Viewport titles can't be saved yet: the model server this model is open on is an older version. Try again once it is updated.", [vp.id]);
        }
        let next = vp;
        if (command.titleOffsetMm !== undefined) {
          const titleOffsetMm = roundVec(command.titleOffsetMm);
          next = { ...next, titleOffsetMm };
          authored.push({ elementId: vp.id, field: F.titleOffsetMm, value: canonicalJson(titleOffsetMm) });
        }
        if (command.titleRuleMm !== undefined) {
          if (command.titleRuleMm === null) {
            const { titleRuleMm: _drop, ...rest } = next;
            next = rest;
            authored.push({ elementId: vp.id, field: F.titleRuleMm, value: "null" });
          } else {
            const titleRuleMm = round(command.titleRuleMm);
            next = { ...next, titleRuleMm };
            authored.push({ elementId: vp.id, field: F.titleRuleMm, value: canonicalJson(titleRuleMm) });
          }
        }
        if (command.title !== undefined) {
          next = { ...next, title: command.title };
          authored.push({ elementId: vp.id, field: F.viewportTitle, value: command.title });
        }
        write(next);
        break;
      }
      case "remove_viewport": {
        const vp = live(reader, command.viewportId, "viewport", "The viewport");
        const sheet = reader.find(vp.sheetId);
        write({ ...vp, deleted: true });
        authored.push({ elementId: vp.id, field: F.deleted, value: "true" });
        if (sheet?.kind === "sheet") write({ ...sheet, viewIds: sheet.viewIds.filter((v) => v !== vp.viewId) });
        break;
      }
      case "add_drawing_item": {
        mustBeNew(model, command.itemId);
        const owner = reader.find(asElementId(command.ownerId));
        if (!owner || ("deleted" in owner && owner.deleted)) fail("The sheet or detail view you're drawing in no longer exists.", [command.ownerId], "element_not_found");
        const onSheet = owner.kind === "sheet";
        const inDetail = owner.kind === "view" && owner.viewType === "detail";
        const in3dView = owner.kind === "view" && owner.viewType === "three_d";
        const inModelView = owner.kind === "view" && MODEL_VIEW_TYPES.has(owner.viewType);
        if (!onSheet && !inDetail && !inModelView && !in3dView) fail("Lines, notes, dimensions and tags go on a sheet, a detail view, a plan or a section. Notes, tags and dimensions also go on a locked 3D view.", [command.ownerId], "wrong_kind");
        if (onSheet && command.shape === "dimension") fail("Dimensions on a sheet measure a view; draw them in the view.", [command.ownerId]);
        if (command.shape === "tag" && !inModelView && !in3dView) fail("Tags label the model, so they go in a plan, a section or a locked 3D view.", [command.ownerId]);
        checkOn3dView(reader, owner, command.itemId, command.shape, command.dim, command.tag);
        if (command.lengthLabel && (command.shape !== "text" || command.text !== lengthLabelText(command.lengthLabel))) fail("A measured note needs its matching caption.", [command.itemId]);
        if (command.dim && command.shape !== "dimension") fail("Only a dimension takes a dimension spec.", [command.itemId]);
        if (command.tag && command.shape !== "tag") fail("Only a tag takes a tag spec.", [command.itemId]);
        if (command.shape === "figure" && (!onSheet || !command.figure)) fail(onSheet ? "A figure needs its chart or picture." : "Charts and pictures go on a sheet.", [command.ownerId], onSheet ? "invalid_value" : "wrong_kind");
        if (command.figure && command.shape !== "figure") fail("Only a figure takes a chart or picture.", [command.itemId]);
        if (figureNeedsInlineImages(command.figure) && !peerReads(SHEET_INLINE_IMAGES_FEATURE)) fail(INLINE_IMAGES_OLD_PEER, [command.itemId]);
        if (command.shape === "field_block") fail("Place a live field block with add_field_block; it checks the template.", [command.itemId]);
        if (command.shape === "markup") fail("Add a sheet review markup with add_sheet_markup.", [command.itemId]);
        if (command.shape === "callout" && !(owner.kind === "view" && (owner.viewType === "floor_plan" || owner.viewType === "ceiling_plan" || owner.viewType === "section" || owner.viewType === "elevation"))) fail("Callouts mark part of a plan, section or elevation, so they go in one.", [command.ownerId], "wrong_kind");
        const points = command.points.map(roundVec);
        checkPoints(command.shape, points, command.text, command.itemId, command.dim, command.tag);
        checkCallout(reader, command.shape, command.callout, owner.id, command.itemId, points);
        checkDetail(command.shape, command, command.itemId, unitSystemOf(reader.model));
        checkReferences(reader, owner.id, command.itemId, command.dim, command.tag);
        checkTagStored(command.itemId, command.tag);
        checkDimStored(command.itemId, command.dim);
        refuseUngatedCallouts(command.itemId, command.category);
        write({
          ...NEW_META,
          id: asElementId(command.itemId),
          kind: "drawing_item",
          ownerId: owner.id,
          shape: command.shape,
          points,
          ...(command.text ? { text: command.text } : {}),
          ...(command.lengthLabel ? { lengthLabel: command.lengthLabel } : {}),
          ...(command.textSize ? { textSize: command.textSize } : {}),
          ...(command.dim ? { dim: command.dim } : {}),
          ...(command.tag ? { tag: command.tag } : {}),
          ...(command.callout ? { callout: command.callout } : {}),
          ...(command.figure ? { figure: command.figure } : {}),
          ...detailFieldsOf(command),
          partition: owner.partition,
        });
        break;
      }
      case "update_drawing_item": {
        const item = live(reader, command.itemId, "drawing_item", "That drawing item");
        if (command.text !== undefined && command.textReplace !== undefined) {
          fail("Pass either full text or textReplace, not both.", [item.id]);
        }
        const wantsTextChange = command.text !== undefined || command.textReplace !== undefined;
        if (item.note && wantsTextChange) fail("This note has formatting. Change its text with edit_text_note.", [item.id]);
        if (command.dim && item.shape !== "dimension") fail("Only a dimension takes a dimension spec.", [item.id]);
        if (command.tag && item.shape !== "tag") fail("Only a tag takes a tag spec.", [item.id]);
        if (command.figure && item.shape !== "figure") fail("Only a figure takes a chart or picture.", [item.id]);
        if (figureNeedsInlineImages(command.figure) && !peerReads(SHEET_INLINE_IMAGES_FEATURE)) fail(INLINE_IMAGES_OLD_PEER, [item.id]);
        if (wantsTextChange && item.shape === "field_block") fail("A live block's words come from its template. Change them with edit_field_block.", [item.id]);
        if (item.pinned && command.points && command.pinned !== false) fail(`${describe(item)} is pinned. Unpin it before moving or reshaping it.`, [item.id], "in_use");
        const points = command.points ? command.points.map(roundVec) : item.points;
        const patchedText =
          command.textReplace !== undefined
            ? (() => {
                if (typeof item.text !== "string" || item.text.length === 0) {
                  fail(`Drawing item "${item.id}" has no text to patch.`, [item.id]);
                }
                const next = applyTextReplaces(item.text, command.textReplace, `drawing item "${item.id}"`, [item.id], 500).trim();
                if (next.length === 0) fail(`Text patch left drawing item "${item.id}" with empty text.`, [item.id]);
                return next;
              })()
            : undefined;
        const text = command.text ?? patchedText ?? item.text;
        const dim = command.dim ?? item.dim;
        const head = item.points[0];
        const to = points[0];
        // Moving a tag's head carries an elbow placed by hand with it; a command that sets the tag says where its elbow goes.
        const tag =
          command.tag ??
          (item.tag?.elbow && item.tag.elbow !== "auto" && command.points && head && to ? { ...item.tag, elbow: roundVec({ x: item.tag.elbow.x + to.x - head.x, y: item.tag.elbow.y + to.y - head.y }) } : item.tag);
        const callout = command.callout ?? item.callout;
        if (!item.note) checkPoints(item.shape, points, text, item.id, dim, tag);
        if (command.callout || command.points) checkCallout(reader, item.shape, callout, item.ownerId, item.id, points);
        if (command.dim || command.tag) checkReferences(reader, item.ownerId, item.id, command.dim, command.tag);
        if (command.dim || command.tag) {
          const itemOwner = reader.find(item.ownerId);
          if (itemOwner) checkOn3dView(reader, itemOwner, item.id, item.shape, command.dim ?? item.dim, command.tag);
        }
        checkTagStored(item.id, command.tag);
        checkDimStored(item.id, command.dim);
        refuseUngatedCallouts(item.id, command.category);
        const { detailGroup: _group, ...kept } = item;
        const { pinned: _pin, ...base } = command.detailGroup === null ? kept : item;
        const merged: DrawingItem = {
          ...(command.pinned === false ? base : command.detailGroup === null ? kept : item),
          points,
          ...(text ? { text } : {}),
          ...(dim ? { dim } : {}),
          ...(tag ? { tag } : {}),
          ...(callout ? { callout } : {}),
          ...(command.figure ? { figure: command.figure } : {}),
          ...detailFieldsOf({ ...command, detailGroup: command.detailGroup ?? undefined }),
        };
        checkDetail(item.shape, merged, item.id, unitSystemOf(reader.model));
        write(merged);
        const detailChanged = [command.lineStyle, command.closed, command.ccw, command.fill, command.component, command.batt, command.category, command.detailGroup, command.pinned].some((v) => v !== undefined);
        if (detailChanged) authored.push({ elementId: item.id, field: F.detail, value: documentFieldValue(merged, F.detail) ?? "" });
        if (command.points) authored.push({ elementId: item.id, field: F.points, value: canonicalJson(points) });
        if (command.text || patchedText !== undefined) authored.push({ elementId: item.id, field: F.text, value: text ?? "" });
        if (command.dim) authored.push({ elementId: item.id, field: F.dim, value: canonicalJson(command.dim) });
        if (command.tag) authored.push({ elementId: item.id, field: F.tag, value: canonicalJson(command.tag) });
        if (command.callout) authored.push({ elementId: item.id, field: F.callout, value: canonicalJson(command.callout) });
        if (command.figure) authored.push({ elementId: item.id, field: F.figure, value: canonicalJson(command.figure) });
        break;
      }
      case "copy_drawing_items": {
        const target = reader.find(asElementId(command.toOwnerId));
        if (!target || ("deleted" in target && target.deleted)) fail("The sheet or view to copy into no longer exists.", [command.toOwnerId], "element_not_found");
        const intoView = target.kind === "view" && (target.viewType === "detail" || MODEL_VIEW_TYPES.has(target.viewType));
        if (target.kind !== "sheet" && !intoView) fail("Copy drawing items into a sheet, a detail view, a plan or a section.", [command.toOwnerId], "wrong_kind");
        const sources = command.itemIds.map((itemId) => live(reader, itemId, "drawing_item", "That drawing item"));
        for (const it of sources) refuseUngatedCallouts(it.id, it.category);
        const fromOwner = sources[0]?.ownerId;
        if (sources.some((it) => it.ownerId !== fromOwner)) fail("Copy items from one sheet or view at a time.", command.itemIds);
        const fromView = fromOwner ? reader.find(fromOwner) : undefined;
        if (fromView?.kind === "view" && fromView.viewType === "three_d") fail("Notes, tags and dimensions on a 3D view are placed for its camera, so they don't copy to another drawing. Add them in the other view; to repeat the whole view with them, duplicate the view.", command.itemIds, "wrong_kind");
        const newId = (old: string) => derivedId(`${command.idPrefix}-${old}`);
        const copied = new Set(sources.map((it) => it.id as string));
        const d = command.offset ?? { x: 0, y: 0 };
        const shift = (p: Vec2) => roundVec({ x: p.x + d.x, y: p.y + d.y });
        for (const it of sources) {
          const nid = newId(it.id);
          mustBeNew(model, nid);
          // Tags label the model: they copy only into a plan or section.
          if (it.tag && !(target.kind === "view" && MODEL_VIEW_TYPES.has(target.viewType))) fail("Tags copy only into a plan or a section.", [it.id]);
          const refs = it.dim?.refs?.map((r) => (r && copied.has(r.elementId) ? { ...r, elementId: newId(r.elementId) } : r));
          const note = it.note ? { ...it.note, ...(it.note.leader ? { leader: { ...it.note.leader, to: shift(it.note.leader.to), ...(it.note.leader.elbow ? { elbow: shift(it.note.leader.elbow) } : {}) } } : {}), ...(it.note.leaders ? { leaders: it.note.leaders.map((l) => ({ ...l, to: shift(l.to), ...(l.elbow ? { elbow: shift(l.elbow) } : {}) })) } : {}) } : undefined;
          const tag = it.tag?.elbow && it.tag.elbow !== "auto" ? { ...it.tag, elbow: shift(it.tag.elbow) } : it.tag;
          const { detailGroup, ...rest } = it;
          write({
            ...rest,
            ...NEW_META,
            id: asElementId(nid),
            ownerId: target.id,
            points: it.points.map(shift),
            ...(tag ? { tag } : {}),
            ...(it.dim ? { dim: { ...it.dim, ...(refs ? { refs } : {}) } } : {}),
            ...(note ? { note } : {}),
            ...(detailGroup ? { detailGroup: derivedId(`${command.idPrefix}-${detailGroup}`, DETAIL_GROUP_MAX_LENGTH) } : {}),
            partition: target.partition,
          });
        }
        break;
      }
      case "delete_drawing_item": {
        const item = live(reader, command.itemId, "drawing_item", "That drawing item");
        if (item.pinned) fail(`${describe(item)} is pinned. Unpin it before deleting it.`, [item.id], "in_use");
        write({ ...item, deleted: true });
        authored.push({ elementId: item.id, field: F.deleted, value: "true" });
        break;
      }
      case "create_text_note":
      case "edit_text_note":
      case "resize_text_note":
      case "move_text_note":
      case "delete_text_note":
        if (isTextNoteCommand(command)) {
          const conflict = executeTextNoteCommand({ model, reader, write, authored }, command);
          if (conflict) return { ok: false, error: conflict };
        }
        break;
      case "restore_document_elements": {
        for (const entry of command.items) {
          const current = reader.find(asElementId(entry.elementId));
          if (!current) fail("Nothing to undo: that element is gone.", [entry.elementId], "element_not_found");
          if (current.kind !== "view" && current.kind !== "view_template" && current.kind !== "sheet" && current.kind !== "viewport" && current.kind !== "drawing_item") {
            fail(`Undo here only restores views, sheets and drawing content, not a ${current.kind}.`, [entry.elementId], "wrong_kind");
          }
          if (current.version !== entry.expectedVersion) {
            return { ok: false, error: { code: "conflict", message: `${describe(current)} changed since your edit; undoing would overwrite that work.`, elementIds: [current.id] } };
          }
          const restored = entry.before ? restoreRecord(entry.before, current) : { ...current, deleted: true };
          // Restoring a cleared or deleted tour is a new write. Unrelated
          // undo operations that leave an existing storyboard intact still work.
          if (restored.kind === "view" && !restored.deleted && restored.props?.flythrough) {
            const existing = current.kind === "view" && !current.deleted ? current.props?.flythrough : undefined;
            if (!existing || restored.viewType !== "three_d" || canonicalJson(existing) !== canonicalJson(restored.props.flythrough)) {
              checkFlythroughPatch(restored.viewType, restored.props.flythrough, restored.id);
            }
          }
          if (restored.kind === "view_template") checkFlythroughPatch("template", (restored.props as ViewProps).flythrough, restored.id);
          write(restored);
        }
        break;
      }
    }
    const result = finishDocs(reader, working, touched, authored);
    if (result.ok) {
      const issue = documentIssue(model, result.model, touched);
      if (issue) return issue;
    }
    return result;
  });
}

function describe(el: BimElement): string {
  switch (el.kind) {
    case "view":
      return `View "${el.name}"`;
    case "view_template":
      return `View template "${el.name}"`;
    case "sheet":
      return `Sheet ${el.number}`;
    case "viewport":
      return "That viewport";
    case "drawing_item":
      return el.shape === "text" ? `Note "${el.note ? noteLabel(el.note.paragraphs, 30) : (el.text ?? "")}"` : `That ${el.shape}`;
    default:
      return el.id;
  }
}

/** The record as it was, at the current version (the commit bumps it). */
function restoreRecord(before: DocumentRecord, current: BimElement): BimElement {
  if (before.kind !== current.kind || before.id !== current.id) fail("Undo record does not match the element.", [current.id]);
  const { deleted, ...rest } = before;
  const restored = { ...rest, id: asElementId(before.id), version: current.version, authoredRev: current.authoredRev, ...(deleted ? { deleted } : {}) };
  switch (restored.kind) {
    case "view":
      return restored;
    case "view_template":
      return restored;
    case "sheet":
      return { ...restored, viewIds: restored.viewIds.map(asElementId) };
    case "viewport":
      return { ...restored, sheetId: asElementId(restored.sheetId), viewId: asElementId(restored.viewId) };
    case "drawing_item":
      return { ...restored, ownerId: asElementId(restored.ownerId) };
  }
}

function uniqueViewName(index: DocumentIndex, wanted: string, except: ElementId | null): void {
  const key = wanted.trim().toLowerCase();
  const clash = index.views.find((v) => v.id !== except && v.name.trim().toLowerCase() === key);
  if (clash) fail(`A view named "${clash.name}" already exists. Pick another name.`, [clash.id], "already_exists");
}

function uniqueSheetNumber(index: DocumentIndex, wanted: string, except: ElementId | null): void {
  const key = sheetReferenceKey(wanted);
  const clash = index.sheets.find((s) => s.id !== except && sheetReferenceKey(s.number) === key);
  if (clash) fail(`Sheet ${clash.number} already exists. Pick another number.`, [clash.id], "already_exists");
}

function nextCopyName(index: DocumentIndex, original: string): string {
  const names = new Set(index.views.map((v) => v.name.trim().toLowerCase()));
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? `${original} Copy` : `${original} Copy ${n}`;
    if (!names.has(candidate.toLowerCase())) return candidate;
  }
  return `${original} Copy ${Date.now()}`;
}

/** Cross-element rules after the change: one sheet per view, viewports and drawing items on live owners. Reads only what changed plus the head's index. */
function documentIssue(base: ModelState, after: ModelState, touched: readonly ElementId[]): ExecuteResult | null {
  // Only a placed viewport can put a view on two sheets; skip the index otherwise.
  const viewportTouched = touched.some((id) => after.elements[id]?.kind === "viewport");
  const viewportByView = new Map(viewportTouched ? documentIndex(base).viewportByView : []);
  for (const elementId of touched) {
    const el = after.elements[elementId];
    if (el?.kind !== "viewport") continue;
    for (const [viewId, vp] of viewportByView) if (vp.id === el.id) viewportByView.delete(viewId);
  }
  for (const elementId of touched) {
    const el = after.elements[elementId];
    if (el?.kind !== "viewport" || el.deleted) continue;
    const other = viewportByView.get(el.viewId);
    if (other && other.id !== el.id) {
      const view = after.elements[el.viewId];
      return refusal(`View "${view?.kind === "view" ? view.name : el.viewId}" is already on another sheet.`, [el.id], "in_use");
    }
    viewportByView.set(el.viewId, el);
  }
  for (const elementId of touched) {
    const el = after.elements[elementId];
    if (!el || ("deleted" in el && el.deleted)) continue;
    if (el.kind === "viewport") {
      const sheet = after.elements[el.sheetId];
      const view = after.elements[el.viewId];
      if (!sheet || sheet.kind !== "sheet" || sheet.deleted) return refusal("That viewport's sheet no longer exists.", [el.id]);
      if (!view || view.kind !== "view" || view.deleted) return refusal("That viewport's view no longer exists.", [el.id]);
    }
    if (el.kind === "drawing_item") {
      const owner = after.elements[el.ownerId];
      if (!owner || ("deleted" in owner && owner.deleted)) return refusal("The sheet or detail view this was drawn in no longer exists.", [el.id]);
      // Check the resulting record once, including copies and undo/restore.
      if (el.figure?.kind === "pdf") {
        if (owner.kind !== "sheet" || el.shape !== "figure") return refusal("Place PDF figures on a sheet.", [el.id]);
        checkPdfFrame(el.figure, el.points, el.id);
      }
    }
  }
  return null;
}

function refusal(message: string, ids: readonly ElementId[], code: "invalid_value" | "in_use" = "invalid_value"): ExecuteResult {
  return { ok: false, error: { code, message, elementIds: ids } };
}
