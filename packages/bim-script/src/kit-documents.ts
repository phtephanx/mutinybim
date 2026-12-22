import { projectIntake } from "./kit-project-intake";
import { projectTemplates } from "./kit-project-template";
import { explainPlanVisibility, type PlanVisibilityReport } from "@permitzip/bim-kernel";
import { componentCatalogDigest, reviewComponentRatings, type ComponentRatingQuery, type PinnedComponentCatalog } from "@permitzip/bim-kernel";
import {
  FULL_PDF_PAGE, pdfAspect, sheetPdfSchema,
  reviewTitleBlockFields,
  reviewedDraftTitleFields,
  type ReviewedTitleProfile,
  type TitleFieldObservation,
  assessAudienceIssue,
  type AudienceEvidence,
  type AudienceRule,
  type IssueAudience,
  assessExternalPlot,
  type ExternalPlotEvidence,
  type ExternalPlotExpectation,
  sheetAlignmentGuides, type AlignmentGrid,
  DETAIL_LINE_STYLES,
  HATCH_PATTERNS,
  KEYNOTE_FIELD,
  LINE_PATTERNS,
  LINE_WEIGHTS_2D,
  ONE_LINE_TEXT_MM,
  QUESTION_ANSWER_KIND,
  QUESTION_KIND,
  QUESTION_REPLY_KIND,
  TAG_FIELDS,
  allUnderlays,
  asElementId,
  autoDimensionCommand,
  boxAroundAabb,
  boxForRegion,
  buildDeliverableMatrix,
  buildPhaseReadiness,
  buildSheetSceneFor,
  buildViewScene,
  buildViewPickIndex,
  builtinFormTemplate,
  cameraLookingFrom,
  canonicalJson,
  calloutSyncCommands,
  coordinationImpactsFor,
  coordinationRecordsForSheet,
  checkUnderlayAlignment,
  compareUnderlayLinework,
  reviewUnderlayOpeningImpacts,
  createTagStyleFromPreset,
  defaultCamera,
  detailAssemblies,
  detailAssemblyById,
  detailAssemblyCommands,
  detailComponents,
  detailsLinkedToElement,
  diagramKinds,
  designOptionSelectedIds,
  designOptionPairSheetCommands,
  layoutDesignOptionPair,
  measureDesignOption,
  type DesignOptionBrief,
  type DesignOptionEvidence,
  elementCoordinationTrace,
  elementsAabb,
  elementsLinkedToDetail,
  elementsOfKind,
  GRID_HEAD_MAX_LATERAL_MM,
  gridHeadSettings,
  compareSheetNumbers,
  compareSheetReportOrder,
  enlargedPlanCommands,
  formatSchedulePaperCell,
  formScheduleKinds,
  formScheduleKindLabel,
  generatedBoundScheduleName,
  fieldText,
  documentIndex,
  DEFAULT_PLAN_SCALE,
  frameForViewport,
  printsAtOwnSize,
  viewportFrameSize,
  isAxisAlignedRectPolygon,
  isBoundFormKind,
  issuedSheetDeliverableReceipt,
  isCalibrated,
  underlayHostLevelId,
  fieldProviderRegistry,
  scheduleTemplatesOf,
  SCHEDULE_CATEGORIES,
  layoutOneLine,
  modelAabb,
  normalizeBox,
  oneLineCommands,
  oneLineCropCommand,
  organizationOf,
  paperLengthText,
  fineLengthText,
  pickAt,
  planAutoTags,
  bodyEdgeDimension,
  type BodyEdge,
  planAutoTopDescription,
  planReachRange,
  prepareQuestionExchangePacket,
  prepareQuestionExchangeResponse,
  polygonBounds,
  preparePublicationReview,
  projectIssueVariant,
  resolveUnderlayFrame,
  resolveViewProps,
  reviewSourceIntake,
  type HideDrafting,
  reviewAudienceDates,
  reviewQuestionExchangeReply,
  scheduleColumnDisplayUnit,
  scheduleColumnDisplayValue,
  sha256HexOf,
  sheetLayoutCommand,
  sheetViewports,
  sheetDrawingArea,
  OVERHANG_TOLERANCE_MM,
  sheetsShowingElements,
  boundSnapshots,
  tagFieldNames,
  tagStylePreset,
  tagStylePresets,
  takeoffScheduleDefinition,
  titleBlockDefinitionSchema,
  readInlinePicture,
  SHEET_IMAGE_MAX_URI_CHARS,
  TITLE_BLOCK_IMAGE_MAX_URI_CHARS,
  titleBlockOrientationOf,
  titleBlockRowSchema,
  unifiedStorybook,
  unitSystemOf,
  type StaticScheduleRow,
  type UnitSystem,
  recordValidityOf,
  viewCamera3d,
  viewCropBox3d,
  workingAngleOf,
  type Aabb3,
  type AudienceCalendarInput,
  type AudienceCalendarReview,
  type AutoDimensionSide,
  type AutoTagCategory,
  type BimElement,
  type CadUnit,
  type Command,
  type CategoryLineWeights,
  type CategoryOverrides,
  type CropBox3d,
  type CutPattern,
  type DeliverableEvidence,
  type DeliverableMatrix,
  type DeliverableTemplate,
  type DetailAssemblyDef,
  type CaptureDetailOptions,
  captureDetailAssembly,
  detailAssemblyPreview,
  detailDrawingDigest,
  detailViewItems,
  detailLocalState,
  detailUpdateCommand,
  detailAssemblyDefProblems,
  type DetailLevel,
  type Discipline,
  type DrawingUnderlay,
  type ElementId,
  type LinkedDetailElementRef,
  type LinkedDetailRef,
  type DiagramHints,
  type KeynoteBadgeShape,
  type IssueVariantPlan,
  type IssueVariantSelection,
  type LookFrom,
  type ModelState,
  type OneLineSpec,
  type PhaseReadinessEvidence,
  type PhaseReadinessPlan,
  type PhaseReadinessReport,
  type ProfileBandRow,
  type ProfileCrossingMarker,
  type ProfileRunSegment,
  type ProfileSeries,
  type ProfileStructureMarker,
  type ProfileViewSpec,
  type PublicationClaim,
  type PublicationDraft,
  type QuestionExchangePacket,
  type QuestionExchangeReplyInput,
  type QuestionExchangeResponse,
  type QuestionExchangeSelection,
  type ScheduleColumnDef,
  type ScheduleDefinition,
  type ScheduleDefinitionV2,
  type ScheduleFilter,
  type ScheduleSort,
  type Sheet,
  type SheetTableBorder,
  type SheetTableDivider,
  type SheetTableGraphics,
  type SheetTableHeaderFill,
  type SheetTableTitleAlign,
  type SourceIntakeInput,
  type SourceIntakeReview,
  type StoredDiagramKind,
  type TagStylePreset,
  type TitleBlockDefinition,
  type TitleBlockGraphicLine,
  type TitleBlockGraphicPolygon,
  type TitleBlockGraphicRect,
  type TitleBlockGraphicSlot,
  type TitleBlockGraphicText,
  type TitleBlockGraphicImage,
  type TitleBlockOrientation,
  type TitleBlockRow,
  type TitleBlockSlot,
  type UnderlayAlignmentOptions,
  type UnderlayAlignmentReport,
  type UnderlayLineworkComparison,
  type UnderlayOpeningImpactReport,
  type UnderlayColorMode,
  type UnderlayDisplayMode,
  type UnderlayPlacement,
  type UnderlayVectorData,
  type View3dCamera,
  type ViewElement,
  type ViewProjection,
  type ViewTemplateElement,
  type ViewCategory,
  type ViewTemplateLockKey,
  type ViewTopRef,
  type ViewType,
  type ViewportTitle,
  type VisualStyle,
  type DocumentEvidenceAnchor,
  type DesignFactKey,
  type DesignFactPin,
  savedDesignFactEvidence,
  type IssuedArtifactType,
  type PartyPrivateNote,
  type RecordLink,
  type UnifiedStorybookOptions,
  type UnifiedStorybookResult,
  type Validity,
  audienceWithheld as withheldFor,
  findImpactedSheets as impactedSheetsForDiff,
  type AudienceWithheld,
  type ImpactedSheet,
  type TextReplaceOp,
} from "@permitzip/bim-kernel";
export type { IssueVariantPlan, IssueVariantSelection, IssueVariantSheetSelection, IssueVariantViewSelection } from "@permitzip/bim-kernel";
import {
  builtinLibraryBundle,
  decisionTemplateFromDetermination,
  detailAssemblyItemSchema,
  detailAssemblyOf,
  specSheetItemSchema,
  standardLegendItemSchema,
  type DecisionTemplateItem,
} from "@permitzip/bim-library";
export type { DeliverableArtifact, DeliverableEvidence, DeliverableKind, DeliverableMatrix, DeliverableReceipt, DeliverableRequirement,
  DeliverableReview, DeliverableRow, DeliverableScope, DeliverableStatus, DeliverableTarget, DeliverableTemplate, IssuedDeliverableSheetManifest } from "@permitzip/bim-kernel";
import {
  mapConstructionActivities as reviewStageLinks,
  nativeStageDateRebaseInput,
  normalizeScheduleDefinitionV2,
  openScheduleWithFallback,
  pinApprovedSchedule as pinPlannedBaseline,
  previewScheduleRebase as reviewPlannedRebase,
  readStyledGanttCells,
  readStyledGanttLayout,
  reviewStyledGantt as reviewWorkbookGantt,
  SCHEDULE_VARIES_TEXT,
  reviewNativeStageDateRebase,
  scheduleProfile,
  scheduleV1ToV2,
  ScheduleDefinitionError,
  type ActivityStageMap,
  type ColumnValues,
  type NativeStageDateRebaseReview,
  type RowSet,
  type ScheduleReads,
  type ScheduleBaselinePin,
  type ScheduleRebasePreview,
  type StyledGanttReview,
} from "@permitzip/bim-kernel/schedules";
export type { PhaseBlocker, PhaseDeliverable, PhaseFreezeReceipt, PhaseHandoffReceipt, PhaseParty, PhaseReadinessEvidence, PhaseReadinessPlan,
  PhaseReadinessReport, PhaseReadinessRow, PhaseWaiverWindow, ReadinessPhase } from "@permitzip/bim-kernel";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { technicalRoomFitSchedule, type TechnicalRoomFitSpec } from "@permitzip/bim-kernel";
import { MAX_REFERENCE_HIDDEN_ELEMENTS, linkedGlobalIdSchema, referenceDisplaySchema, referenceSurfaceOf, withHiddenLinkedElements, withReferenceDisplay, type ReferenceDisplay } from "@permitzip/bim-kernel";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { SHEET_NAME_MAX_CHARS, SHEET_NUMBER_MAX_CHARS, STATIC_TABLE_COLUMN_MAX_MM, STATIC_TABLE_COLUMN_MIN_MM, VIEW_NAME_MAX_CHARS, parseContentDigest, sheetPrintHash, sheetProof as kernelSheetProof, sheetTitleBlock, type SheetProofFinding, type SheetProofKind, type SheetProofResult } from "@permitzip/bim-kernel";
export type { SheetProofFinding, SheetProofKind, SheetProofResult, SheetProofView } from "@permitzip/bim-kernel";
export type { TechnicalRoomFitSpec } from "@permitzip/bim-kernel";
import { ScriptRunError, type ScriptContext } from "./context";
import { editElementValues, MAX_SCRIPT_PDF_SHEETS, type ScriptExportRequest, type ScriptRenderRequest } from "./output";
import {
  formatStandardNoteSet,
  listStandardNoteSets,
  type FormatStandardNoteOptions,
} from "./standard-notes";
import { drafting, type DetailViewSpec } from "./kit-drafting";
import { resolveSheetElement } from "./sheet-reference";
import { onCompleteWorking, onUneditedInput, onWorking, onWorkingWithTouched, sliceOf } from "./working";
import { isModel3dTarget, pictureMeasures, resolveModel3dTarget, view3dForAnnotation, type BodySpot, type Model3dTarget, type ModelPoint3 } from "./view3d-targets";
import { clarificationEvidenceReview, type ClarificationEvidenceReview, type ClarificationEvidenceReviewSpec } from "./clarification-evidence";
import { conflictOf, conflictQuestionText, conflictRefs, conflictTable, type ConflictSpec, type ConflictTable } from "./conflicts";
export type { ConflictRow, ConflictSource, ConflictSpec, ConflictTable } from "./conflicts";
import { openingReviewSchedule, planOpeningReview, type OpeningReviewSchedule, type OpeningReviewSpec } from "./opening-review";
import { ScriptReadError, sliceAsModel, sliceHoldsAll, type ModelSlice } from "./slice";
import { underlayControlReview, type UnderlayControlReview, type UnderlayControlReviewSpec } from "./underlay-controls";

/**
 * `documents`: sheets, views and schedules, each one of the
 * kernel's document commands sent through `ctx.edit`. A script prepares the
 * drawing set; printing and issuing are a person's (product decision, Nov 4): there is
 * no print or issue here, and the script output refuses one.
 */

type CreateSheet = Extract<Command, { type: "create_sheet" }>;
type CreateView = Extract<Command, { type: "create_view" }>;
type ViewProps = NonNullable<CreateView["props"]>;
type EditSchedule = Extract<Command, { type: "edit_schedule" }>;
type AddDrawingItem = Extract<Command, { type: "add_drawing_item" }>;
type TagSpecOf = NonNullable<AddDrawingItem["tag"]>;
type DimOf = NonNullable<AddDrawingItem["dim"]>;

export type {
  AudienceCalendarInput,
  AudienceCalendarReview,
  KeynoteBadgeShape,
  SheetTableBorder,
  SheetTableDivider,
  SheetTableGraphics,
  SheetTableHeaderFill,
  SheetTableTitleAlign,
  TitleBlockDefinition,
  TitleBlockGraphicLine,
  TitleBlockGraphicPolygon,
  TitleBlockGraphicRect,
  TitleBlockGraphicSlot,
  TitleBlockGraphicText,
  TitleBlockGraphicImage,
  TitleBlockOrientation,
  TitleBlockRow,
  TitleBlockSlot,
};

/** A schedule of one v1 category (the older list format). */
export interface ScheduleSpec {
  readonly name: string;
  /** The element category it lists ("mechanical_equipment", "air_terminal", "plumbing_fixture", "lighting_fixture", "duct", "pipe", "sheet_list"…). */
  readonly category: ScheduleDefinition["category"];
  /** The fields it shows, in order ("mark", "cfm", "name"…). */
  readonly columns: readonly string[];
  /** The title printed above it; absent: the name. */
  readonly title?: string;
  /** False: combine matching rows into grouped rows with a count column (default true). */
  readonly itemize?: boolean;
  /** False omits the automatic Count on combined rows. Explicit count fields are always kept. */
  readonly showAutoCount?: boolean;
  /** Optional shared sheet table graphics overrides (border, dividers, headerFill, zebraStripe, titleAlign, textSizeMm, maxWidthMm, cellPaddingMm). */
  readonly graphics?: SheetTableGraphics;
  /** Optional footer notes printed below the schedule table / grand totals. */
  readonly footerNotes?: readonly string[];
  readonly id?: string;
}

/**
 * A schedule of model classes (the v2 format): rooms, spaces, zones,
 * equipment, any class `documents.scheduleFields` lists, with fields,
 * formulas, totals, filters, sorting and grouping.
 */
export interface ClassScheduleSpec {
  readonly name: string;
  /** Class ids: "arch.room", "gen.space", "gen.zone", "mep.air_terminal"… (`documents.scheduleFields(ctx)` lists every class). */
  readonly classes: readonly string[];
  /** Field paths in order ("number", "name", "area"), or full column definitions (formula, aggregate, parameter). */
  readonly columns: readonly (string | ScheduleColumnDef)[];
  /** Only these levels (names). */
  readonly levels?: readonly string[];
  readonly filters?: readonly ScheduleFilter[];
  /** Field paths to sort by (ascending), or full sort rules. */
  readonly sort?: readonly (string | ScheduleSort)[];
  /** Field paths to group by (a header row each), or groups with header, footer and subtotals. */
  readonly groups?: readonly (string | { readonly path: string; readonly header?: boolean; readonly footer?: boolean; readonly totals?: boolean })[];
  /**
   * A grand total row, and a total on every column whose field adds up (area, occupants, airflow,
   * `qto.length`, `qto.area`, `qto.volume`, `stack.dfu`). With `itemize: false`, each combined or grouped row also shows
   * that column's aggregate over its own elements (a piece-mark row of 4 pieces shows their summed volume),
   * never `<varies>`, and a total cell on a row of several elements can't be typed into. A stack's DFU counts
   * once per stack.
   */
  readonly totals?: boolean;
  /**
   * False: combine matching/grouped rows into one row with a count column (default true). With `groups`,
   * one row per group; without, elements whose shown cells all match. On such a row a total column (see
   * `totals`, or a column with `total: true`) shows its members' aggregate (sum, or max/min by the field's
   * rule); any other column shows the members' shared value, or `<varies>` when they differ.
   */
  readonly itemize?: boolean;
  /** False omits the automatic Count on combined rows. Explicit count fields are always kept. */
  readonly showAutoCount?: boolean;
  /** Include subclasses of each class (default yes). */
  readonly includeSubclasses?: boolean;
  /** Optional shared sheet table graphics overrides (border, dividers, headerFill, zebraStripe, titleAlign, textSizeMm, maxWidthMm, cellPaddingMm). */
  readonly graphics?: SheetTableGraphics;
  /** Optional footer notes printed below the schedule table / grand totals. */
  readonly footerNotes?: readonly string[];
  readonly id?: string;
}

/** One schedule row as numbers and words: `cells` carries SI quantities by default (or display-unit numbers when `units: "display"`), and `display` carries formatted strings in the schedule's display units. */
export interface ScheduleRow {
  readonly key: string;
  /** The element the row is (the first one, for a combined row). */
  readonly element: string;
  /** Every element combined into a grouped (`itemize: false`) row. Absent on itemized rows. */
  readonly elements?: readonly string[];
  readonly cells: Readonly<Record<string, number | string | boolean | null>>;
  /** Every cell formatted using the schedule's display profile and column unit/precision overrides (e.g. `"2.00 ft"`, `"12'-0\""`). */
  readonly display: Readonly<Record<string, string>>;
}

export interface ScheduleCellEditSpec {
  /** Row key from `documents.scheduleRows(ctx, schedule).rows[i].key`. */
  readonly row: string;
  /** Column id or heading from `documents.scheduleRows(ctx, schedule).columns`. */
  readonly column: string;
  /** New value: SI number or `Measure` (e.g. `units.in(10)`) for quantities, string/boolean, or `null` to clear. */
  readonly value: number | string | boolean | Measure | null;
}

export interface ScheduleCellEditResult {
  readonly edited: number;
  readonly affectedElementIds: readonly string[];
  readonly scopes: readonly ("instance" | "type")[];
}

export interface ScheduleRowsOptions {
  readonly offset?: number;
  readonly limit?: number;
  /** Quantity numeric unit mode for `cells` and `totals`: `"si"` (default, canonical SI) or `"display"` (each column's resolved display unit, e.g. ft/in/mm). `display` strings always use display units. */
  readonly units?: "si" | "display";
}

export interface ScheduleRows {
  readonly name: string;
  readonly columns: readonly { readonly id: string; readonly heading: string; readonly valueType: string; readonly quantityKind?: string; readonly unit?: string }[];
  readonly rows: readonly ScheduleRow[];
  /** Grand totals by column (SI by default, or display units when `units: "display"`), when the schedule has them. */
  readonly totals: Readonly<Record<string, number | null>>;
  /** Grand totals formatted in the schedule's display units. */
  readonly displayTotals: Readonly<Record<string, string>>;
  /** Rows in the whole schedule (`rows` is the window asked for). */
  readonly totalRows: number;
}

export interface ScheduleClassFields {
  readonly id: string;
  readonly label: string;
  readonly fields: readonly { readonly path: string; readonly label: string; readonly valueType: string; readonly kind?: string; readonly unit?: string; readonly totals?: string }[];
  readonly relationships: readonly { readonly id: string; readonly label: string; readonly to: string }[];
}

export interface AutoTagSpec {
  /** The plan or section to tag in, or a locked saved 3D view (each tag then sits beside its element's drawn body, on a leader). */
  readonly view: string;
  /**
   * What gets a tag: "duct", "pipe", "air_terminal", "equipment", "fixture", "part", "room", "space", "opening",
   * or a member tagged by its mark: "beam", "column", "wall", "slab", "footing" (the kernel's auto-tag categories).
   * A placed tag replaces the plan's own label for its element (a beam's size), so tag members on a
   * piece-mark plan rather than the plan that shows their sizes.
   */
  readonly categories: readonly AutoTagCategory[];
  readonly leaders?: "always" | "never" | "when_away";
  /** Tag elements that already have a tag here too (default no). */
  readonly includeTagged?: boolean;
  /** Only these elements (the rest of the view still counts as obstacles). */
  readonly only?: readonly string[];
  readonly textHeight?: Measure;
  readonly styleId?: string;
  /**
   * One tag per value of this tag field, usually "mark": elements that share it are one piece (a double
   * tee's flange and two stems), so the first with a clear spot carries the tag and the rest are skipped
   * (`code: "same_piece"`). A value already tagged in the view counts unless includeTagged is set.
   */
  readonly dedupeBy?: string;
}

export interface AutoDimensionSpec {
  /** The plan or section. */
  readonly view: string;
  /** Runs, walls or grid lines. */
  readonly elements: readonly string[];
  /** "each": one dimension along every element; "chain": one string across them all. */
  readonly mode: "each" | "chain";
  /** Chain only (default horizontal, or what `side` implies). */
  readonly direction?: "horizontal" | "vertical";
  /**
   * Paper distance. "each" and a centreline chain: from what is measured
   * (default 3/8"). A chain on a side: in from the grid bubbles, or out past
   * the view's edge for elements that are not grid lines (default 1/4").
   */
  readonly offset?: Measure;
  /**
   * Chain only: the side of the drawing the string sits on. A chain of grid
   * lines in a plan defaults to "top" (horizontal) or "left" (vertical), just
   * inside the grid bubbles; other elements default to their centrelines.
   */
  readonly side?: AutoDimensionSide;
  /** Chain only: a point on the plan the string passes through (instead of `side`). Each line is measured at its end nearer it. */
  readonly at?: { readonly x: Measure; readonly y: Measure };
  /** Chain only: also one overall dimension, first element to last, as a second string further out. */
  readonly overall?: boolean;
  /** Distance between the two strings on paper when overall is true (default 3/8"). */
  readonly overallSpacing?: Measure;
}

export interface PackSheetSpec {
  /** "pack" (default): biggest first, packed tight; "grid": rows and columns. */
  readonly mode?: "pack" | "grid";
  /** Grid only: how many columns. */
  readonly columns?: number;
  /**
   * Shrink a view to the largest standard architect's scale that fits (never larger than it is now).
   * The steps, as scale numbers: 2 (6" = 1'-0"), 4 (3"), 8 (1 1/2"), 12 (1"), 16 (3/4"), 24 (1/2"),
   * 32 (3/8"), 48 (1/4"), 64 (3/16"), 96 (1/8"), 128 (3/32"), 192 (1/16"), 384 (1/32" = 1'-0").
   */
  readonly fitScales?: boolean;
  /** Smallest drawing allowed when fitting (largest scale number; default 192 = 1/16" = 1'-0", 384 allows 1/32"), e.g. 96 for 1/8" = 1'-0". */
  readonly minScale?: number;
  /** Viewports in this order, left to right, top to bottom; absent: the sheet's own order. */
  readonly order?: readonly string[];
  /** Space between views on paper. */
  readonly gap?: Measure;
}

/** Compact and multi-sheet layout hints accepted on `documents.oneLine` and `documents.diagram` (directly or inside `hints`). */
export interface DiagramPaginationHints {
  /** Tighten horizontal column/stack spacing for dense diagrams. */
  readonly compact?: boolean;
  /**
   * Target maximum diagram paper width in mm (e.g. `820` for ARCH D): the widest the drawing itself may be. Its printed
   * frame (`documents.printedSize`) is 8 mm wider on each side, so ask for the room on the sheet less 16 mm.
   */
  readonly maxWidthMm?: number;
  /** 1-based sheet index when splitting a wide diagram across multiple sheets. */
  readonly sheetIndex?: number;
  /** Total sheet count when splitting a wide diagram across multiple sheets. */
  readonly sheetCount?: number;
  /** Optional display sheet labels in 1-based order for continuation callouts. */
  readonly sheetNumbers?: readonly string[];
}

/** A one-line, riser, or pack-contributed live diagram in a new drafting view: drawn from a distribution you describe, or live from the model. */
export type OneLineDiagramSpec =
  | { readonly name: string; readonly diagram: OneLineSpec; readonly id?: string }
  | ({ readonly name: string; readonly live: StoredDiagramKind; readonly hints?: DiagramHints; readonly id?: string } & DiagramPaginationHints);

/** Any live diagram kind registered by an active pack (e.g. `"one_line"`, `"electrical_riser"`, `"electrical.controls_diagram"`, `"plumbing_riser"`). */
export interface LiveDiagramSpec extends DiagramPaginationHints {
  readonly name: string;
  readonly kind: StoredDiagramKind;
  readonly hints?: DiagramHints;
  readonly id?: string;
}

export interface DetailAssemblyFilterSpec {
  readonly discipline?: string;
  readonly category?: string;
  readonly search?: string;
}

export interface DetailAssemblySummary {
  readonly id: string;
  readonly name: string;
  readonly discipline: string;
  readonly category: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly defaultScale?: number;
  readonly standardRef?: string;
}

export interface PlaceDetailAssemblyOptions {
  /** Insertion origin in owner coordinates (typed Measure or mm; default `{ x: 0, y: 0 }`). */
  readonly origin?: { readonly x: Measure | number; readonly y: Measure | number };
  /** Uniform positive scale factor applied to assembly coordinates and linear sizes (default `1`). */
  readonly scale?: number;
  /** Counter-clockwise rotation in degrees about the local origin before translation (default `0`). */
  readonly rotationDeg?: number;
  /** Prefix for deterministic item ids (default `ctx.id("dtl")`). */
  readonly idPrefix?: string;
  /** Optional group label for the placement (default `idPrefix`, so separate copies move independently). */
  readonly detailGroup?: string;
  /** Records which library item and revision this drawing was copied from (detail views only; scale 1, no rotation). */
  readonly source?: DetailSourceInput;
}

/** Which library item and revision a placed detail was copied from. */
export interface DetailSourceInput {
  readonly itemId: string;
  /** e.g. `firm:local`, `project:7301`. */
  readonly scope: string;
  readonly scopeName?: string;
  readonly revision: number;
  /** `sha256:<hex>` content hash of the library item at that revision. */
  readonly contentHash: string;
}

export interface PlacedDetailState {
  /** `none`: no library source recorded; `unchanged`: as placed; `modified`: changed here since it was placed. */
  readonly state: "none" | "unchanged" | "modified";
  readonly source?: DetailSourceInput & { readonly placedDigest: string };
}

export interface CapturedDetailAssembly {
  readonly ok: boolean;
  /** The drawing in local coordinates (lower-left at 0,0), ready for `placeDetailAssembly` or a library item. Present when `ok`. */
  readonly definition?: DetailAssemblyDef;
  readonly itemCount?: number;
  /** Things to know when `ok`: for example a dimension that followed other items is saved as fixed measurements. */
  readonly notices?: readonly string[];
  /** In plain words, when `ok` is false: nothing was captured. */
  readonly message?: string;
  /** The drawn items a reusable detail cannot carry yet, when `ok` is false. */
  readonly unsupported?: readonly { readonly itemId: string; readonly shape: string; readonly message: string }[];
}

export interface DetailAssemblyPreviewResult {
  /** The detail as an SVG picture (paper millimetres), drawn by the renderer sheets and PDFs use. */
  readonly svg: string;
  readonly widthMm: number;
  readonly heightMm: number;
}

export type SheetContentEntryKind = "spec_sheet" | "standard_legend" | "detail_assembly";

export interface SheetContentLibraryFilter {
  readonly kind?: SheetContentEntryKind;
  readonly discipline?: string;
  readonly search?: string;
}

export interface SheetContentLibrarySummary {
  readonly kind: SheetContentEntryKind;
  readonly id: string;
  readonly name: string;
  readonly discipline: string;
  readonly subtitle: string;
  readonly assemblyId?: string;
}

function mergeDiagramHints(spec: { readonly hints?: DiagramHints } & DiagramPaginationHints): DiagramHints | undefined {
  const merged: DiagramHints = {
    ...(spec.hints ?? {}),
    ...(spec.compact !== undefined ? { compact: spec.compact } : {}),
    ...(spec.maxWidthMm !== undefined ? { maxWidthMm: spec.maxWidthMm } : {}),
    ...(spec.sheetIndex !== undefined ? { sheetIndex: spec.sheetIndex } : {}),
    ...(spec.sheetCount !== undefined ? { sheetCount: spec.sheetCount } : {}),
    ...(spec.sheetNumbers !== undefined ? { sheetNumbers: [...spec.sheetNumbers] } : {}),
  };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function detailOwnerIdIn(model: Pick<ModelState, "elements">, ownerRef: string): string {
  const direct = model.elements[ownerRef];
  if (direct && !("deleted" in direct && direct.deleted) && (direct.kind === "view" || direct.kind === "sheet")) {
    return direct.id;
  }
  const key = ownerRef.trim().toLowerCase();
  const namedView = Object.values(model.elements).find(
    (e): e is ViewElement => e.kind === "view" && !e.deleted && e.name.trim().toLowerCase() === key,
  );
  if (namedView) return namedView.id;
  const namedSheet = Object.values(model.elements).find(
    (e): e is Sheet =>
      e.kind === "sheet" &&
      !e.deleted &&
      (e.number.trim().toLowerCase() === key || e.title.trim().toLowerCase() === key),
  );
  if (namedSheet) return namedSheet.id;
  throw new ScriptRunError(`No detail view or sheet "${ownerRef}" in what the script reads (give its id, or add views/sheets to reads.kinds).`);
}

/** A form schedule (a panel's, a switchboard's, a feeder list): the add-on's built-in form, filled from the model. */
export interface FormScheduleSpec {
  /** The form kind the model's add-ons offer ("panel", "switchboard", "feeder"…; `documents.formKinds(ctx)` lists them). */
  readonly kind: string;
  /** The view's name. Absent: a schedule of one element is named for that element; any other kind uses the kind's label. */
  readonly name?: string;
  /** The element it is the schedule of (a panel), for a kind bound to one (element id string or `{ id }` handle). */
  readonly element?: string | { readonly id: string };
  /** Alias for `element` (element id string or `{ id }` handle). */
  readonly elementId?: string | { readonly id: string };
  /** Demand rules to print by (a load read's `rules.id`); absent: connected load only. */
  readonly rules?: string;
  /** Optional shared sheet table graphics overrides (border, dividers, headerFill, zebraStripe, titleAlign, textSizeMm, maxWidthMm, cellPaddingMm). */
  readonly graphics?: SheetTableGraphics;
  readonly id?: string;
}

function extractElementRefId(ref: string | { readonly id: string } | undefined): string | undefined {
  if (typeof ref === "string") return ref.trim() || undefined;
  if (ref && typeof ref === "object" && typeof ref.id === "string") return ref.id.trim() || undefined;
  return undefined;
}

function resolveFormScheduleElementId(spec: Pick<FormScheduleSpec, "element" | "elementId">): string | undefined {
  return extractElementRefId(spec.element) ?? extractElementRefId(spec.elementId);
}

/** The view name for a new form schedule: the given name, or the add-on's name for that element, made unique against the model's views. */
function formScheduleViewName(model: ModelState, spec: FormScheduleSpec): string {
  const given = spec.name?.trim();
  if (given) return given;
  const resolvedElementId = resolveFormScheduleElementId(spec);
  const equipment = resolvedElementId ? fieldText(model.elements, resolvedElementId, "name").trim() : "";
  const base = (equipment && generatedBoundScheduleName(spec.kind, equipment)) || formScheduleKindLabel(spec.kind);
  const taken = new Set(documentIndex(model).views.map((view) => view.name.trim().toLowerCase()));
  if (base.length <= 120 && !taken.has(base.toLowerCase())) return base;
  for (let n = 2; n < 100; n++) {
    const next = `${base} ${n}`;
    if (next.length <= 120 && !taken.has(next.toLowerCase())) return next;
  }
  throw new ScriptRunError(`Every name from "${base}" through "${base} 99" is taken, or the name is too long. Give this schedule a name.`);
}

export interface TagSpec {
  /** The view the tag is drawn in: a plan, a section or elevation, or a locked saved 3D view. */
  readonly view: string;
  /** The element it labels. */
  readonly element: string;
  /** Where the tag's text sits: on plan; in a section, along the cut and up; in a 3D view, in its picture (`documents.pointIn3dView`). */
  readonly at: { readonly x: Measure; readonly y: Measure };
  /** In a 3D view: where on the element the leader lands ("center", "top", "bottom" or a model point). Absent: the edge of the drawn body facing the tag. */
  readonly anchor3d?: ModelPoint3 | BodySpot;
  /** What it says; absent: the right text for the element ("auto"). */
  readonly template?: TagSpecOf["template"];
  /** With template "fields": the field paths it prints, one per line ("pipe.size", "pipe.slope", "pipe.carries.dfu"). */
  readonly fields?: readonly string[];
  /** A leader line to the element (default yes). */
  readonly leader?: boolean;
  /** Override the tag style's leader choice for this tag only. */
  readonly leaderOverride?: boolean;
  /** Opaque paper-white background mask behind the tag so crossing lines stay broken and readable. */
  readonly mask?: boolean;
  /** Paper text height in mm. */
  readonly textSizeMm?: number;
  /** Optional named tag style id (e.g. `"tst-mark-clean"`). */
  readonly styleId?: string;
  /** Leader elbow: `"auto"` for a horizontal shoulder, or an explicit plan bend point. */
  readonly elbow?: "auto" | { readonly x: Measure; readonly y: Measure };
  /** Leader attachment position along a hosted run segment (`0..1`), avoiding inline system lettering. */
  readonly anchorT?: number;
  /** Explicit plan attachment point on the host element or rim for the leader dot. */
  readonly anchorPoint?: { readonly x: Measure; readonly y: Measure };
  /** Append a `"SEE DETAIL X/P-501"` line referencing the element's linked detail view. */
  readonly showDetailRef?: boolean;
  /** Explicit detail view id when `showDetailRef` is enabled and multiple details link to the element. */
  readonly detailViewId?: string;
  readonly id?: string;
}

type CreateTextStyle = Extract<Command, { type: "create_text_style" }>;
type UpdateTextStyle = Extract<Command, { type: "update_text_style" }>;

/** A named model Text Type (font family, paper cap height, bold/italic/uppercase, opaque or transparent background, default roles). */
export type TextStyleSpec = Omit<CreateTextStyle, "type" | "styleId"> & { readonly id?: string };
/** Changes to a model Text Type. Pass `""` for `fontFamily` or `color` to reset to defaults. */
export type TextStyleChanges = Omit<UpdateTextStyle, "type" | "styleId">;

/** Plan-level circuit & control wiring display settings (`ViewProps.circuitGraphics`). */
export interface CircuitGraphicsSettingsSpec {
  readonly style?: "arcs" | "chamfered" | "orthogonal" | "numbers" | "off";
  /** Draw branch power circuits & home runs. Set `false` with `switchLegs: true` for a dedicated controls schematic plan. */
  readonly showCircuits?: boolean;
  readonly homeRuns?: boolean;
  readonly switchLegs?: boolean;
  readonly switchLegLabels?: boolean;
  readonly allCopies?: boolean;
  readonly hashMarks?: "off" | "hots_neutral" | "hots_neutral_ground";
  readonly hashMarksOn?: "home_runs" | "home_runs_and_switch_legs" | "all_runs";
  readonly typLabelsOnce?: boolean;
}

/** Movable home-run arrow/curve/label offsets in typed length units (relative to the host device so it moves with the device). */
export interface HomeRunSpec {
  /** Re-attach the home run to another member device on the circuit. */
  readonly member?: string;
  /** Offset from the host device's anchor to the arrow tip (e.g. `{ x: units.ft(-4), y: units.ft(1) }`). */
  readonly tipOffset?: { readonly x: Measure; readonly y: Measure };
  /** Optional mid-shaft curve offset from the host device's anchor for a curved home run. */
  readonly bendOffset?: { readonly x: Measure; readonly y: Measure };
  /** Optional offset from the arrow tip to reposition the circuit label independently. */
  readonly labelOffset?: { readonly x: Measure; readonly y: Measure };
}

export interface DimensionInViewSpec {
  /** The view (plan or detail) it is drawn in. */
  readonly view: string;
  /** The two ends, on plan. */
  readonly from: { readonly x: Measure; readonly y: Measure };
  readonly to: { readonly x: Measure; readonly y: Measure };
  /** Elements the ends follow when they move (each end: an element and where on it), or null for a free end. */
  readonly refs?: DimOf["refs"];
  /** How far the dimension line sits from the measured points (on paper). */
  readonly offset?: Measure;
  readonly kind?: "linear" | "aligned";
  /** Linear only: measure along the page's horizontal or vertical, whichever the line runs (a grid line to a footing's centre or edge, across the grid). Default: horizontal. */
  readonly direction?: "horizontal" | "vertical";
  readonly id?: string;
}

/**
 * A dimension on a locked, orthographic saved 3D view. It prints the true
 * distance in the model between its two ends, never the shortened length the
 * camera makes of it on paper. Give the two ends (`from`, `to`), or `along`
 * for one edge of an element's body.
 */
export interface Dimension3dSpec {
  /** The locked saved 3D view it is drawn in. */
  readonly view: string;
  /** The two ends: model points, or points on elements (they then follow the element). */
  readonly from?: Model3dTarget;
  readonly to?: Model3dTarget;
  /** Instead of `from` and `to`: one edge of an element's body, the one on the outline of what the view draws. */
  readonly along?: { readonly element: string; readonly edge: BodyEdge };
  /** Measure only along this model axis (x east, y north, z up) rather than the straight distance. */
  readonly axis?: "x" | "y" | "z";
  /** How far the dimension line sits from the measured points, on paper. Absent: 8 mm, away from the body for `along`. */
  readonly offset?: Measure;
  readonly id?: string;
}

export type DimensionSpec = DimensionInViewSpec | Dimension3dSpec;
type CreateTagStyle = Extract<Command, { type: "create_tag_style" }>;
type UpdateTagStyle = Extract<Command, { type: "update_tag_style" }>;
type CreateTagStyleFields = Omit<CreateTagStyle, "type" | "styleId">;

/**
 * A tag style: either a custom look (`name` + `lines`, box, orientation, appliesTo,
 * arrow) or a starter preset (`preset: "general.space_occupancy"` etc. from
 * `documents.tagStylePresets(ctx)`, with optional overrides such as `name` or `defaultFor`).
 */
export type TagStyleSpec =
  | (CreateTagStyleFields & { readonly preset?: undefined; readonly id?: string })
  | (Partial<CreateTagStyleFields> & { readonly preset: string; readonly id?: string });
/** Changes to a tag style; `arrow: "none"` removes its arrow, `""` clears a prefix or suffix. */
export type TagStyleChanges = Omit<UpdateTagStyle, "type" | "styleId">;
/** One starter tag style preset registered by an active add-on. */
export type TagStylePresetSummary = TagStylePreset;
/** Common tag fields and every field/parameter path a tag style can read in this model. */
export interface TagFieldCatalog {
  readonly common: readonly { readonly name: string; readonly label: string }[];
  readonly available: readonly string[];
}
/** Summary of an existing tag style in the model. */
export interface TagStyleSummary {
  readonly id: string;
  readonly name: string;
  readonly builtIn: boolean;
  readonly lines: readonly string[];
  readonly columns?: readonly string[];
  readonly textSizeMm: number;
  readonly leader: boolean;
  readonly box: CreateTagStyle["box"];
  readonly orientation: CreateTagStyle["orientation"];
  readonly units: CreateTagStyle["units"];
  readonly leaderEnd?: CreateTagStyle["leaderEnd"];
  readonly prefix?: string;
  readonly suffix?: string;
  readonly appliesTo?: CreateTagStyle["appliesTo"];
  readonly defaultFor: NonNullable<CreateTagStyle["defaultFor"]>;
  readonly arrow?: CreateTagStyle["arrow"];
  readonly mask?: boolean;
  readonly textStyleId?: string;
}

function mm(m: Measure, what: string): number {
  if (m.kind !== "length") throw new Error(`${what} is a length; the value given is a ${m.kind}.`);
  return Math.round(measureIn(m, "mm") * 1000) / 1000;
}

/** A render crop coordinate: a plain number of millimetres or a length (`units.ft(53.5)`). */
export type RenderCoord = number | Measure;
/** A render crop box: `{ min: { x, y }, max: { x, y } }`, each a number of millimetres or a length; `z` only for `modelRegion`. */
export interface RenderBox {
  readonly min: { readonly x: RenderCoord; readonly y: RenderCoord; readonly z?: RenderCoord };
  readonly max: { readonly x: RenderCoord; readonly y: RenderCoord; readonly z?: RenderCoord };
}

function renderCoord(v: RenderCoord | undefined, what: string): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v && typeof v === "object" && "kind" in v) return mm(v, what);
  throw new ScriptRunError(`${what} must be a number of millimetres or a length (units.ft(53.5)); got ${JSON.stringify(v)}.`);
}

function renderBox(box: RenderBox, what: string, withZ: boolean) {
  if (!box || typeof box !== "object" || !box.min || !box.max) throw new ScriptRunError(`${what} is { min: { x, y }, max: { x, y } }.`);
  const point = (p: RenderBox["min"], end: string) => ({
    x: renderCoord(p.x, `${what}.${end}.x`),
    y: renderCoord(p.y, `${what}.${end}.y`),
    ...(withZ && p.z !== undefined ? { z: renderCoord(p.z, `${what}.${end}.z`) } : {}),
  });
  return { min: point(box.min, "min"), max: point(box.max, "max") };
}

/** A 3D point in model space, typed lengths (`x` east, `y` plan north, `z` up from project zero). */
export interface Point3Spec {
  readonly x: Measure;
  readonly y: Measure;
  readonly z: Measure;
}

/** Named vantage directions for a 3D view (`south_west`, `south_east`, `north_west`, `north_east`, `south`, `north`, `east`, `west`, `top`). */
export type LookFrom3d = LookFrom;

/** Camera settings for a saved 3D view: named vantage or explicit eye/target, lens angle (`fovDeg`, 5–120°), orthographic framing height, and projection. */
export interface Camera3dSpec {
  /** Named vantage looking at the view's 3D crop box (alternative to `eye` + `target`). */
  readonly lookFrom?: LookFrom3d;
  readonly eye?: Point3Spec;
  readonly target?: Point3Spec;
  /** Up direction (unitless vector; default `{ x: 0, y: 0, z: 1 }`). */
  readonly up?: { readonly x: number; readonly y: number; readonly z: number };
  /** Perspective vertical field of view, degrees (5–120). */
  readonly fovDeg?: number;
  /** Orthographic visible vertical span at the target (typed length). */
  readonly orthoHeight?: Measure;
  /** Projection for live 3D viewing (`"perspective"` or `"orthographic"`). */
  readonly projection?: ViewProjection;
}

/** One ground, design-grade, or hydraulic grade curve on a station-elevation profile view. */
export interface ProfileSeriesInput {
  readonly id: string;
  readonly label: string;
  readonly points: readonly { readonly station: Measure; readonly elevation: Measure }[];
  readonly style?: "solid" | "dashed" | "halftone";
  readonly pen?: ProfileSeries["pen"];
}

/** One structure/node shaft on a station-elevation profile view with rim and optional multi-port inverts. */
export interface ProfileStructureInput {
  readonly id: string;
  readonly label: string;
  readonly station: Measure;
  readonly top: Measure;
  readonly bottom: Measure;
  readonly width?: Measure;
  readonly inverts?: readonly { readonly label: string; readonly elevation: Measure }[];
}

/** One sloped gravity or pressure run segment on a station-elevation profile view. */
export interface ProfileRunInput {
  readonly id: string;
  readonly label?: string;
  readonly startStation: Measure;
  readonly startInvert: Measure;
  readonly endStation: Measure;
  readonly endInvert: Measure;
  readonly diameter: Measure;
  readonly slopeLabel?: string;
}

/** One projected utility crossing ellipse on a station-elevation profile view. */
export interface ProfileCrossingInput {
  readonly id: string;
  readonly label: string;
  readonly station: Measure;
  readonly elevation: Measure;
  readonly diameter: Measure;
}

/** One tabular station data band along the bottom of a profile view. */
export interface ProfileBandInput {
  readonly label: string;
  readonly values: readonly { readonly station: Measure; readonly text: string }[];
}

/** Station-elevation profile view specification with independent horizontal and vertical scales (e.g. `1" = 50' H, 1" = 5' V` -> `horizontalScale: 600, verticalScale: 60`). */
export interface ProfileViewInputSpec {
  readonly name: string;
  readonly horizontalScale: number;
  readonly verticalScale: number;
  readonly startStation: Measure;
  readonly endStation: Measure;
  readonly minElevation: Measure;
  readonly maxElevation: Measure;
  readonly stationMajorStep?: Measure;
  readonly elevationMajorStep?: Measure;
  readonly stationStyle?: "us_feet" | "metric";
  readonly alignmentId?: string;
  readonly series?: readonly ProfileSeriesInput[];
  readonly structures?: readonly ProfileStructureInput[];
  readonly runs?: readonly ProfileRunInput[];
  readonly crossings?: readonly ProfileCrossingInput[];
  readonly bands?: readonly ProfileBandInput[];
  readonly discipline?: ViewProps["discipline"];
  readonly id?: string;
}

/** A saved 3D view with optional camera (`fovDeg`, `lookFrom`, `eye`/`target`), projection, and 3D crop box. */
export interface View3dSpec extends Camera3dSpec {
  /** Per-link display keyed by link or model ID. Explicit category visibility includes that category overhead in printed 3D views. */
  readonly references?: Extract<Command, { type: "create_3d_view" }>["references"];
  readonly name: string;
  /** Fit the 3D crop box to these element ids (a slab counts down its thickness), grown out to nearby levels and grid lines. The camera (`lookFrom`, default south-west) aims at the fitted box. With no `fitElements`, `fitRegion` or `cropBox`, the box is the whole model, from a foot under its deepest body (or under its lowest level) to a storey above its top level. */
  readonly fitElements?: readonly string[];
  /** Fit the 3D crop box to this typed 3D region. */
  readonly fitRegion?: { readonly min: Point3Spec; readonly max: Point3Spec };
  /** Explicit oriented 3D crop box. */
  readonly cropBox?: { readonly center: Point3Spec; readonly halfSize: Point3Spec; readonly rotationDeg?: number };
  /** Crop on/off (default on). */
  readonly cropView?: boolean;
  /** Show the 3D crop box while editing (default on). */
  readonly showCropBox?: boolean;
  readonly id?: string;
}

function point3Mm(pt: Point3Spec, what: string): { readonly x: number; readonly y: number; readonly z: number } {
  return { x: mm(pt.x, `${what} x`), y: mm(pt.y, `${what} y`), z: mm(pt.z, `${what} z`) };
}

function validFovDeg(fovDeg: number): number {
  if (!Number.isFinite(fovDeg) || fovDeg < 5 || fovDeg > 120) {
    throw new ScriptRunError(`Field of view (${fovDeg}°) must be between 5° and 120°.`);
  }
  return fovDeg;
}

function regionAabb(region: { readonly min: Point3Spec; readonly max: Point3Spec }): Aabb3 {
  const a = point3Mm(region.min, "3D region min");
  const b = point3Mm(region.max, "3D region max");
  return {
    min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) },
    max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) },
  };
}

function cropBoxForCreate(model: ModelState, spec: View3dSpec): { readonly box: CropBox3d; readonly cropBox?: CropBox3d; readonly fit?: { readonly elementIds?: readonly string[]; readonly region?: Aabb3 } } {
  const fitElements = spec.fitElements && spec.fitElements.length > 0 ? [...spec.fitElements] : undefined;
  const fitRegion = spec.fitRegion ? regionAabb(spec.fitRegion) : undefined;
  if (spec.cropBox && (fitElements || fitRegion)) throw new ScriptRunError("Give either cropBox or fitElements/fitRegion, not both.");
  if (spec.cropBox) {
    const cropBox = normalizeBox({
      center: point3Mm(spec.cropBox.center, "3D crop box center"),
      halfSize: point3Mm(spec.cropBox.halfSize, "3D crop box half-size"),
      rotationDeg: spec.cropBox.rotationDeg ?? 0,
    });
    return { box: cropBox, cropBox };
  }
  if (fitElements || fitRegion) {
    const fromElements = fitElements ? elementsAabb(model, fitElements) : null;
    if (fitElements && !fromElements && !fitRegion) throw new ScriptRunError("None of those elements is in what the script reads, or none has a size to fit the 3D view to.");
    const parts = [fromElements, fitRegion ?? null].filter((x): x is Aabb3 => x !== null);
    const merged: Aabb3 = {
      min: { x: Math.min(...parts.map((b) => b.min.x)), y: Math.min(...parts.map((b) => b.min.y)), z: Math.min(...parts.map((b) => b.min.z)) },
      max: { x: Math.max(...parts.map((b) => b.max.x)), y: Math.max(...parts.map((b) => b.max.y)), z: Math.max(...parts.map((b) => b.max.z)) },
    };
    return { box: boxForRegion(model, merged), fit: { ...(fitElements ? { elementIds: fitElements } : {}), ...(fitRegion ? { region: fitRegion } : {}) } };
  }
  return { box: boxAroundAabb(modelAabb(model), workingAngleOf(model)) };
}

function cameraFromSpec(base: View3dCamera, spec: Camera3dSpec, fallbackFovDeg = base.fovDeg): View3dCamera {
  return {
    eye: spec.eye ? point3Mm(spec.eye, "Camera eye") : base.eye,
    target: spec.target ? point3Mm(spec.target, "Camera target") : base.target,
    up: spec.up ?? base.up,
    fovDeg: spec.fovDeg !== undefined ? validFovDeg(spec.fovDeg) : fallbackFovDeg,
    orthoHeightMm: spec.orthoHeight !== undefined ? mm(spec.orthoHeight, "Orthographic view height") : base.orthoHeightMm,
  };
}

/** Length input for title block authoring: either a typed `Measure` (e.g. `units.in(36)`) or plain millimetres. */
export type TitleBlockLength = Measure | number;

export interface TitleBlockGraphicLineSpec {
  readonly x1: TitleBlockLength;
  readonly y1: TitleBlockLength;
  readonly x2: TitleBlockLength;
  readonly y2: TitleBlockLength;
  readonly weightMm?: number;
  readonly color?: string;
  readonly dashed?: boolean;
}

export interface TitleBlockGraphicRectSpec {
  readonly x: TitleBlockLength;
  readonly y: TitleBlockLength;
  readonly width: TitleBlockLength;
  readonly height: TitleBlockLength;
  readonly fill?: string;
  readonly stroke?: string;
  readonly weightMm?: number;
}

export interface TitleBlockGraphicPolygonSpec {
  readonly points: readonly { readonly x: TitleBlockLength; readonly y: TitleBlockLength }[];
  readonly fill?: string;
  readonly stroke?: string;
  readonly weightMm?: number;
}

export interface TitleBlockGraphicTextSpec {
  readonly text?: string;
  readonly field?: string;
  readonly template?: string;
  readonly x: TitleBlockLength;
  readonly y: TitleBlockLength;
  readonly capMm?: number;
  readonly cap?: TitleBlockLength;
  readonly anchor?: "start" | "middle" | "end";
  readonly font?: "display" | "displayBold" | "body";
  readonly color?: string;
  readonly bold?: boolean;
  readonly maxWidthMm?: number;
  readonly maxWidth?: TitleBlockLength;
  readonly uppercase?: boolean;
}

/**
 * A picture in a title block graphic panel (a logo): its top-left corner in mm from the panel's
 * top-left `(0, 0)` (y down), and a `width` and/or `height`. Give one and the other follows the
 * picture's shape; give both and it fits inside that box from its top-left (`keepAspect: false`
 * stretches it to the box). `uri` is a `data:image/png;base64,…` or `data:image/jpeg;base64,…`
 * URI of at most 64,000 characters (about 47 KB): the title block is copied onto every sheet
 * that uses it. It prints under the panel's linework, cut to the panel.
 */
export interface TitleBlockGraphicImageSpec {
  readonly uri: string;
  readonly x: TitleBlockLength;
  readonly y: TitleBlockLength;
  readonly width?: TitleBlockLength;
  readonly height?: TitleBlockLength;
  readonly keepAspect?: boolean;
  readonly name?: string;
}

export interface TitleBlockGraphicSlotSpec {
  readonly kind: "graphic";
  readonly height?: TitleBlockLength;
  readonly heightMm?: number;
  readonly width?: TitleBlockLength;
  readonly widthMm?: number;
  readonly label?: string;
  readonly lines?: readonly TitleBlockGraphicLineSpec[];
  readonly rects?: readonly TitleBlockGraphicRectSpec[];
  readonly polygons?: readonly TitleBlockGraphicPolygonSpec[];
  readonly texts?: readonly TitleBlockGraphicTextSpec[];
  /** Pictures (PNG or JPEG logos), at most 4 a panel. */
  readonly images?: readonly TitleBlockGraphicImageSpec[];
}

export type TitleBlockSlotSpec = Exclude<TitleBlockSlot, { readonly kind: "graphic" }> | TitleBlockGraphicSlotSpec;

export interface TitleBlockDefinitionSpec {
  readonly borderStyles?: TitleBlockDefinition["borderStyles"];
  readonly alignmentGuides?: TitleBlockDefinition["alignmentGuides"];
  readonly paperName?: string;
  readonly paper?: { readonly width: TitleBlockLength; readonly height: TitleBlockLength };
  readonly paperMm?: { readonly x: number; readonly y: number };
  readonly margins?: {
    readonly top?: TitleBlockLength;
    readonly right?: TitleBlockLength;
    readonly bottom?: TitleBlockLength;
    readonly left?: TitleBlockLength;
  };
  readonly marginsMm?: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };
  readonly orientation?: TitleBlockOrientation;
  readonly stripWidth?: TitleBlockLength;
  readonly stripWidthMm?: number;
  readonly stripHeight?: TitleBlockLength;
  readonly stripHeightMm?: number;
  readonly colors?: Partial<TitleBlockDefinition["colors"]>;
  readonly fonts?: Partial<TitleBlockDefinition["fonts"]>;
  readonly lines?: Partial<TitleBlockDefinition["lines"]>;
  readonly slots: readonly TitleBlockSlotSpec[];
}

function lengthMm(v: TitleBlockLength, what: string): number {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`${what} must be a finite number in millimetres.`);
    return Math.round(v * 1000) / 1000;
  }
  return mm(v, what);
}

const DEFAULT_TITLE_BLOCK_FONTS: TitleBlockDefinition["fonts"] = {
  display: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
  displayBold: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
  body: { family: "Liberation Sans", weight: 400, file: "/mutinybim/fonts/LiberationSans-Regular.ttf", capHeight: 0.716 },
};

const DEFAULT_TITLE_BLOCK_COLORS: TitleBlockDefinition["colors"] = {
  ink: "#1C1E1B",
  label: "#5B6157",
  accent: "#9DB01C",
  tint: "#F4F7E1",
};

const DEFAULT_TITLE_BLOCK_LINES: TitleBlockDefinition["lines"] = {
  borderMm: 0.7,
  dividerMm: 0.35,
  ruleMm: 0.18,
  accentRuleMm: 0.7,
};

/**
 * A picture's printed size, mm, from a width and/or height: one given, the other follows the
 * picture's shape; both given, it fits inside that box (`keepAspect`) or stretches to it.
 */
function pictureFrameMm(
  picture: { readonly widthPx: number; readonly heightPx: number },
  width: number | undefined,
  height: number | undefined,
  keepAspect: boolean,
  what: string,
  units?: UnitSystem,
): { readonly width: number; readonly height: number } {
  const round = (v: number) => Math.round(v * 100) / 100;
  for (const [v, name] of [[width, "width"], [height, "height"]] as const) {
    if (v !== undefined && !(v >= 1)) throw new ScriptRunError(`${what}: the ${name} must be at least ${fineLengthText(1, units)}; it is ${Number.isFinite(v) ? fineLengthText(v, units) : String(v)}.`);
  }
  const aspect = picture.heightPx / picture.widthPx;
  if (width === undefined && height === undefined) throw new ScriptRunError(`${what}: give the printed width or height (e.g. width: units.mm(40)); the other follows the picture's shape.`);
  if (height === undefined) return { width: round(width!), height: round(width! * aspect) };
  if (width === undefined) return { width: round(height / aspect), height: round(height) };
  if (!keepAspect) return { width: round(width), height: round(height) };
  const k = Math.min(width / picture.widthPx, height / picture.heightPx);
  return { width: round(picture.widthPx * k), height: round(picture.heightPx * k) };
}

/**
 * Font faces this MutinyBIM serves for title blocks, ready for `fonts` in a title block definition
 * (`documents.titleBlockFonts`). A title block can only print a face the host serves; MutinyBIM
 * does not take font uploads. All are under the SIL Open Font License 1.1.
 */
export interface TitleBlockFontFace {
  readonly family: string;
  readonly weight: number;
  readonly file: string;
  readonly capHeight: number;
}

const TITLE_BLOCK_FONT_FACES: readonly TitleBlockFontFace[] = [
  { family: "Liberation Sans", weight: 400, file: "/mutinybim/fonts/LiberationSans-Regular.ttf", capHeight: 0.716 },
  { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
  { family: "Jost", weight: 500, file: "/mutinybim/firm/permitzip/fonts/Jost-Medium.ttf", capHeight: 0.7 },
  { family: "Jost", weight: 700, file: "/mutinybim/firm/permitzip/fonts/Jost-Bold.ttf", capHeight: 0.7 },
  { family: "Questrial", weight: 400, file: "/mutinybim/firm/permitzip/fonts/Questrial-Regular.ttf", capHeight: 0.662 },
];

function buildTitleBlockDefinition(spec: TitleBlockDefinitionSpec): TitleBlockDefinition {
  const orientation: TitleBlockOrientation = spec.orientation ?? "right";
  const paperMm = spec.paper
    ? { x: lengthMm(spec.paper.width, "Title block paper width"), y: lengthMm(spec.paper.height, "Title block paper height") }
    : spec.paperMm ?? { x: 914.4, y: 609.6 };
  const marginsMm = spec.margins
    ? {
        top: spec.margins.top !== undefined ? lengthMm(spec.margins.top, "Title block top margin") : 12.7,
        right: spec.margins.right !== undefined ? lengthMm(spec.margins.right, "Title block right margin") : 12.7,
        bottom: spec.margins.bottom !== undefined ? lengthMm(spec.margins.bottom, "Title block bottom margin") : 12.7,
        left: spec.margins.left !== undefined ? lengthMm(spec.margins.left, "Title block left margin") : 38.1,
      }
    : spec.marginsMm ?? { top: 12.7, right: 12.7, bottom: 12.7, left: 38.1 };
  const stripWidthMm = spec.stripWidth !== undefined ? lengthMm(spec.stripWidth, "Title block strip width") : spec.stripWidthMm;
  const stripHeightMm = spec.stripHeight !== undefined ? lengthMm(spec.stripHeight, "Title block strip height") : spec.stripHeightMm;
  const slots: TitleBlockSlot[] = spec.slots.map((slot, idx) => {
    if (slot.kind !== "graphic") return slot;
    const h = slot.height !== undefined ? lengthMm(slot.height, `slots[${idx}].height`) : slot.heightMm;
    const w = slot.width !== undefined ? lengthMm(slot.width, `slots[${idx}].width`) : slot.widthMm;
    const out: TitleBlockGraphicSlot = {
      kind: "graphic",
      ...(h !== undefined ? { heightMm: h } : {}),
      ...(w !== undefined ? { widthMm: w } : {}),
      ...(slot.label !== undefined ? { label: slot.label } : {}),
      ...(slot.lines
        ? {
            lines: slot.lines.map((l, j): TitleBlockGraphicLine => ({
              x1: lengthMm(l.x1, `slots[${idx}].lines[${j}].x1`),
              y1: lengthMm(l.y1, `slots[${idx}].lines[${j}].y1`),
              x2: lengthMm(l.x2, `slots[${idx}].lines[${j}].x2`),
              y2: lengthMm(l.y2, `slots[${idx}].lines[${j}].y2`),
              ...(l.weightMm !== undefined ? { weightMm: l.weightMm } : {}),
              ...(l.color !== undefined ? { color: l.color } : {}),
              ...(l.dashed !== undefined ? { dashed: l.dashed } : {}),
            })),
          }
        : {}),
      ...(slot.rects
        ? {
            rects: slot.rects.map((r, j): TitleBlockGraphicRect => ({
              x: lengthMm(r.x, `slots[${idx}].rects[${j}].x`),
              y: lengthMm(r.y, `slots[${idx}].rects[${j}].y`),
              width: lengthMm(r.width, `slots[${idx}].rects[${j}].width`),
              height: lengthMm(r.height, `slots[${idx}].rects[${j}].height`),
              ...(r.fill !== undefined ? { fill: r.fill } : {}),
              ...(r.stroke !== undefined ? { stroke: r.stroke } : {}),
              ...(r.weightMm !== undefined ? { weightMm: r.weightMm } : {}),
            })),
          }
        : {}),
      ...(slot.polygons
        ? {
            polygons: slot.polygons.map((p, j): TitleBlockGraphicPolygon => ({
              points: p.points.map((pt, k) => ({
                x: lengthMm(pt.x, `slots[${idx}].polygons[${j}].points[${k}].x`),
                y: lengthMm(pt.y, `slots[${idx}].polygons[${j}].points[${k}].y`),
              })),
              ...(p.fill !== undefined ? { fill: p.fill } : {}),
              ...(p.stroke !== undefined ? { stroke: p.stroke } : {}),
              ...(p.weightMm !== undefined ? { weightMm: p.weightMm } : {}),
            })),
          }
        : {}),
      ...(slot.texts
        ? {
            texts: slot.texts.map((t, j): TitleBlockGraphicText => ({
              ...(t.text !== undefined ? { text: t.text } : {}),
              ...(t.field !== undefined ? { field: t.field } : {}),
              ...(t.template !== undefined ? { template: t.template } : {}),
              x: lengthMm(t.x, `slots[${idx}].texts[${j}].x`),
              y: lengthMm(t.y, `slots[${idx}].texts[${j}].y`),
              capMm: t.cap !== undefined ? lengthMm(t.cap, `slots[${idx}].texts[${j}].cap`) : (t.capMm ?? 3),
              ...(t.anchor !== undefined ? { anchor: t.anchor } : {}),
              ...(t.font !== undefined ? { font: t.font } : {}),
              ...(t.color !== undefined ? { color: t.color } : {}),
              ...(t.bold !== undefined ? { bold: t.bold } : {}),
              ...(t.maxWidth !== undefined
                ? { maxWidthMm: lengthMm(t.maxWidth, `slots[${idx}].texts[${j}].maxWidth`) }
                : t.maxWidthMm !== undefined
                  ? { maxWidthMm: t.maxWidthMm }
                  : {}),
              ...(t.uppercase !== undefined ? { uppercase: t.uppercase } : {}),
            })),
          }
        : {}),
      ...(slot.images
        ? {
            images: slot.images.map((im, j): TitleBlockGraphicImage => {
              const what = `slots[${idx}].images[${j}]`;
              const read = readInlinePicture(im.uri, TITLE_BLOCK_IMAGE_MAX_URI_CHARS);
              if ("problem" in read) throw new ScriptRunError(`Title block ${what}: ${read.problem}`);
              const size = pictureFrameMm(read, im.width !== undefined ? lengthMm(im.width, `${what}.width`) : undefined, im.height !== undefined ? lengthMm(im.height, `${what}.height`) : undefined, im.keepAspect ?? true, `Title block ${what}`);
              return {
                x: lengthMm(im.x, `${what}.x`),
                y: lengthMm(im.y, `${what}.y`),
                width: size.width,
                height: size.height,
                uri: im.uri,
                ...(im.name !== undefined ? { name: im.name } : {}),
              };
            }),
          }
        : {}),
    };
    return out;
  });
  const colors = {
    ink: spec.colors?.ink ?? DEFAULT_TITLE_BLOCK_COLORS.ink,
    label: spec.colors?.label ?? DEFAULT_TITLE_BLOCK_COLORS.label,
    accent: spec.colors?.accent ?? DEFAULT_TITLE_BLOCK_COLORS.accent,
    ...(spec.colors && "tint" in spec.colors ? (spec.colors.tint ? { tint: spec.colors.tint } : {}) : DEFAULT_TITLE_BLOCK_COLORS.tint ? { tint: DEFAULT_TITLE_BLOCK_COLORS.tint } : {}),
  };
  const fonts = {
    display: spec.fonts?.display ?? DEFAULT_TITLE_BLOCK_FONTS.display,
    displayBold: spec.fonts?.displayBold ?? DEFAULT_TITLE_BLOCK_FONTS.displayBold,
    body: spec.fonts?.body ?? DEFAULT_TITLE_BLOCK_FONTS.body,
  };
  const lines = {
    borderMm: spec.lines?.borderMm ?? DEFAULT_TITLE_BLOCK_LINES.borderMm,
    dividerMm: spec.lines?.dividerMm ?? DEFAULT_TITLE_BLOCK_LINES.dividerMm,
    ruleMm: spec.lines?.ruleMm ?? DEFAULT_TITLE_BLOCK_LINES.ruleMm,
    ...(spec.lines && "accentRuleMm" in spec.lines
      ? spec.lines.accentRuleMm !== undefined
        ? { accentRuleMm: spec.lines.accentRuleMm }
        : {}
      : DEFAULT_TITLE_BLOCK_LINES.accentRuleMm !== undefined
        ? { accentRuleMm: DEFAULT_TITLE_BLOCK_LINES.accentRuleMm }
        : {}),
  };
  return titleBlockDefinitionSchema.parse({
    schema: 1,
    ...(spec.borderStyles ? { borderStyles: spec.borderStyles } : {}),
    ...(spec.alignmentGuides ? { alignmentGuides: spec.alignmentGuides } : {}),
    paperName: spec.paperName ?? "ARCH D",
    paperMm,
    marginsMm,
    ...(spec.orientation ? { orientation: spec.orientation } : {}),
    ...(orientation === "bottom"
      ? { stripHeightMm: stripHeightMm ?? 63.5, ...(stripWidthMm !== undefined ? { stripWidthMm } : {}) }
      : { stripWidthMm: stripWidthMm ?? 88.9, ...(stripHeightMm !== undefined ? { stripHeightMm } : {}) }),
    colors,
    fonts,
    lines,
    slots,
  });
}

function normalizeSheetTitleBlockRow(input: TitleBlockRow | TitleBlockDefinition): TitleBlockRow {
  if ("definition" in input) {
    return titleBlockRowSchema.parse(input);
  }
  const definition = titleBlockDefinitionSchema.parse(input);
  const slug =
    definition.paperName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "custom";
  return titleBlockRowSchema.parse({
    // Competing sheet edits compare id@revision. Different graphics can share a paper name.
    id: `script:title_block:${slug}:${sha256HexOf(canonicalJson(definition))}`,
    revision: 1,
    name: `${definition.paperName} Title Block`,
    definition,
  });
}

/** A change to a sheet. Omit a field to leave it. `null` clears titleBlockRow, discipline, browser group, or sort order. */
export interface SetSheetSpec {
  readonly showAlignmentGuides?: boolean;
  readonly number?: string;
  readonly name?: string;
  readonly titleBlock?: SheetSpec["titleBlock"];
  /** Custom graphic or firm library title block (`TitleBlockDefinition` or `TitleBlockRow`), or `null` to revert to the built-in title block. */
  readonly titleBlockRow?: TitleBlockRow | TitleBlockDefinition | null;
  /** Title block fields by name; long values fit their slots as `SheetSpec.fields` describes. */
  readonly fields?: SheetSpec["fields"];
  /** Targeted find-and-replace on existing title-block fields without replacing them whole. */
  readonly fieldReplace?: Readonly<Record<string, readonly TextReplaceOp[]>>;
  /** Full replacement revision table. */
  readonly revisions?: readonly { readonly number: string; readonly date: string; readonly description: string }[];
  /** Targeted keyed patch on the sheet's revision table (mutually exclusive with `revisions`). */
  readonly revisionPatch?: {
    readonly upsert?: readonly { readonly number: string; readonly date: string; readonly description: string }[];
    readonly remove?: readonly string[];
    readonly replace?: readonly { readonly number: string; readonly replace: readonly TextReplaceOp[] }[];
  };
  /** Set the discipline id (`"structure"`, `"mechanical"`, …; a new value must be one this model may store), or null to clear it. */
  readonly discipline?: string | null;
  /** Set the browser group, or null to clear it so the discipline names the heading. */
  readonly group?: string | null;
  /** Set the sort position, or null to clear it. */
  readonly sortOrder?: number | null;
}

export interface SheetSpec {
  readonly showAlignmentGuides?: boolean;
  /** The sheet number people read ("M-101"). */
  readonly number: string;
  readonly name: string;
  readonly titleBlock?: CreateSheet["titleBlock"];
  /** Custom graphic or firm library title block (`TitleBlockDefinition` or `TitleBlockRow`). */
  readonly titleBlockRow?: TitleBlockRow | TitleBlockDefinition;
  /**
   * Title block fields by name (`project_name`, `drawn_by`, `checked_by`, a custom key…). A value longer than its
   * title block slot fits it: it wraps at word boundaries where the slot has room for another line (the project
   * name and sheet title), then shrinks to no less than 1.8 mm text. The SVG and the PDF print the same lines at the
   * same size. A value that still does not fit prints cut short with "…", and `documents.proofSheet` reports it as
   * `title_block_overflow`. The sheet's `name` (its printed title) fits the same way.
   */
  readonly fields?: CreateSheet["fields"];
  /** Discipline id for sidebar grouping (`"architecture"`, `"structure"`, `"mechanical"`, `"electrical"`, `"plumbing"`, `"civil"`, `"general"`, …): the same ids a view takes, and an id this model doesn't know is refused with the closest ones (`"structural"` → `"structure"`). */
  readonly discipline?: string;
  /** Optional custom folder/group label in the Views & Sheets panel (overrides the discipline heading). */
  readonly group?: string;
  /** Explicit numeric sort position within the sheet set (lower first; ties sort naturally by sheet number). */
  readonly sortOrder?: number;
  readonly id?: string;
}

type PatchCategoryOverride = NonNullable<ViewProps["categoryOverrides"]>[string];

/** Per-category or per-service visibility/graphics override in a view (e.g. `"pipe"`, `"service:sanitary"`, `"duct"`). */
export interface CategoryOverrideSpec extends Omit<PatchCategoryOverride, "singleLineBelowMm"> {
  /** Runs narrower than this nominal width draw single-line; runs at or above draw double-line (e.g. `units.in(4)`). */
  readonly singleLineBelow?: Measure;
}

export interface ProofSheetSpec {
  /** The project name the title block prints (default ""). */
  readonly projectName?: string;
  /** Only the label checks (collisions and tight pairs). */
  readonly labelsOnly?: boolean;
  /** Select details before applying the cap. Counts and totalFindings still cover every check run. */
  readonly kinds?: readonly SheetProofKind[];
  /** Findings to return, 1 to 500 (default 50); `counts` always covers all of them. */
  readonly maxFindings?: number;
}

/** One checked page: its sheet and the hash of what it printed. A `proofSheet` report is one. */
export interface PageProof {
  readonly sheetNumber: string;
  readonly sheetId: string;
  readonly printHash: string;
}
/** A page register after a reviewed batch. `unchanged`: the same print hash; `notReviewed`: carried forward, not compared. */
export interface PageRevisionSet {
  readonly latest: readonly PageProof[];
  readonly added: readonly string[];
  readonly changed: readonly string[];
  readonly unchanged: readonly string[];
  readonly notReviewed: readonly string[];
}
/** `sheetProof`'s result with the findings capped at `maxFindings`; `totalFindings` is the full count. */
export interface ProofSheetReport extends Omit<SheetProofResult, "findings"> {
  readonly findings: readonly SheetProofFinding[];
  readonly totalFindings: number;
  /**
   * `sha384:` of what the sheet prints from this model: paper size, linework, crops, text, notes, fonts, which
   * pictures and where, and black-only printing. The model's revision number is not part of it, so a sheet whose
   * print did not change keeps its hash when the model moves on. Pass the same `projectName` to compare two proofs.
   * Not covered, because a script does not hold them: linked model backgrounds, the bytes of pictures the
   * host stores, and review markups. Check those, and the finished PDF, separately.
   */
  readonly printHash: string;
}

export interface PlanViewSpec {
  /** The level it shows (its id or name). */
  readonly level: string;
  readonly name: string;
  /** The discipline id it is drawn for (`"mechanical"`, `"structure"` — not `"structural"`); absent: every discipline. An id this model doesn't know is refused with the closest ones. */
  readonly discipline?: string;
  /** Drawing scale as a ratio (48 is 1/4" = 1'-0"). */
  readonly scale?: number;
  readonly cutHeight?: Measure;
  /** Plans: upper height limit (offset above `viewTopRef`, default associated level). */
  readonly viewTop?: Measure;
  /** Plans: reference datum for `viewTop` (`"associated_level"`, `"level_above"` = Revit MEP default, or `"unlimited"`). */
  readonly viewTopRef?: "associated_level" | "level_above" | "unlimited";
  /** Optional Project Browser folder/group label for organizing views. */
  readonly browserGroup?: string;
  /** Optional numeric sort key for ordering views in the Project Browser. */
  readonly sortOrder?: number;
  /** Plans: lower height limit above the level (negative is below). */
  readonly viewBottom?: Measure;
  /** Plans: view depth below `viewBottom`. */
  readonly viewDepth?: Measure;
  /** Coarse: all runs single-line schematic. Medium: duct double-line, pipe/conduit single-line schematic. Fine: all double-line. */
  readonly detailLevel?: DetailLevel;
  /** Visual style: wireframe, hidden_line, shaded, shaded_edges. */
  readonly visualStyle?: VisualStyle;
  /** Print repeating inline service codes (CW, SAN, G…) inside single-line runs. Absent: on. */
  readonly showLineCodes?: boolean;
  /** Automatically offset vertically stacked single-line runs laterally on plan (clear of enclosing walls) without moving 3D geometry. Default on for floor plans, opt-in (`true`) for ceiling plans. */
  readonly offsetStackedRuns?: boolean;
  /** Paper-space spacing between visually offset stacked single-line runs (paper mm, 0.6–6.0; default 1.6). */
  readonly stackedRunSpacingMm?: number;
  /** Draw a combined multi-line callout tag listing each stacked run's service code, size, and elevation (suppresses redundant per-segment labels on grouped runs). */
  readonly stackedRunCallout?: boolean;
  /**
   * Which vertical-view disciplines (`["architecture"]`, `["all"]`, …) display their section/elevation callout markers on this plan.
   * On a plan with a `discipline`, also which other disciplines' members (beams, columns, walls, slabs, footings) print their
   * automatic labels (`["structure"]` prints the beam sizes on a mechanical plan); absent, they print as reference without them.
   */
  readonly showReferenceDisciplines?: readonly string[];
  /** Multiplier for annotative paper-space symbols and `minPaperMm` floors in this plan (0.5–3.0). Absent: 1. */
  readonly symbolScale?: number;
  /** Categories the view hides. */
  readonly hide?: ViewProps["hiddenCategories"];
  /** Individual element ids hidden in this view only. */
  readonly hideElements?: readonly string[];
  /** Plans: draw text labels inside clearance zones (dashed outlines always draw). Default true. */
  readonly showClearanceLabels?: boolean;
  /** Plans: hide automatic per-instance marks on repetitive devices (receptacles, switches, fixtures) while keeping equipment & manual tags visible. Default false. */
  readonly hideDeviceMarks?: boolean;
  /**
   * Drafting categories to hide on this view only (tags, callouts, and the rest).
   * tags hides every tag: placed tags (documents.tag, documents.autoTag) and automatic labels and marks; to hide only the placed ones use explicit_tags. Enlarged-plan callouts stay until callouts is listed.
   * Granular toggles: `run_labels` (alias `pipe_labels`) hides automatic inline run labels only; `run_insulation`
   * hides run insulation graphics (insulation stays in the model and schedules); `part_marks` hides automatic marks;
   * `space_labels` (alias `room_labels`) hides automatic room/space labels; `explicit_tags` hides placed tags except room/space name tags.
   */
  readonly hideDrafting?: readonly HideDrafting[];
  /** Per-category or per-service overrides (`pipe`, `service:sanitary`, `duct`…): detailLevel, singleLineBelow, lineWeights, pattern, halftone, visible. */
  readonly categoryOverrides?: Readonly<Record<string, CategoryOverrideSpec>>;
  /** Optional crop box corners on plan (model coordinates). */
  readonly crop?: { readonly from: { readonly x: Measure; readonly y: Measure }; readonly to: { readonly x: Measure; readonly y: Measure } };
  /** Optional custom closed polygon crop boundary (L-shape / P-line in model coordinates, >= 3 corners). */
  readonly cropPolygon?: readonly { readonly x: Measure; readonly y: Measure }[];
  /** Optional `view_template` id or name to bind live to this view. */
  readonly viewTemplate?: string;
  readonly id?: string;
}

/** Ceiling plan creation options (adds `showFloorUnderlay` for below-cut floor-plan coordination). */
export interface CeilingViewSpec extends PlanViewSpec {
  /** Ceiling plans: draw floor-level doors, swings, devices, and casework below the cut plane screened for coordination. */
  readonly showFloorUnderlay?: boolean;
}

export interface ViewChanges {
  /** Replace grid bubble offsets in this plan by grid ID. Signed paper lengths up to 50 mm. Positive is right looking from start to end. Pass {} to reset. */
  readonly gridHeadOffsets?: Readonly<Record<string, Measure>>;
  /** Bind a `view_template` (id or name) or pass `null` to detach. */
  readonly viewTemplate?: string | null;
  /** The discipline id it is drawn for (`"structure"`, `"mechanical"`, …), or `null` for every discipline. */
  readonly discipline?: string | null;
  readonly scale?: number;
  readonly cutHeight?: Measure;
  /** Plans: upper height limit (`null` clears the limit). */
  readonly viewTop?: Measure | null;
  /** Plans: reference datum for `viewTop` (`"associated_level"`, `"level_above"`, `"unlimited"`, or `null` to reset). */
  readonly viewTopRef?: "associated_level" | "level_above" | "unlimited" | null;
  /** Optional Project Browser folder/group label (`null` clears). */
  readonly browserGroup?: string | null;
  /** Optional numeric sort key for ordering views in the Project Browser (`null` clears). */
  readonly sortOrder?: number | null;
  /** Plans: lower height limit above the level (`null` clears the limit). */
  readonly viewBottom?: Measure | null;
  /** Plans: view depth below `viewBottom`. */
  readonly viewDepth?: Measure;
  /** Ceiling plans: draw floor-level doors, swings, fixtures, and casework below the cut plane screened for coordination. */
  readonly showFloorUnderlay?: boolean;
  /**
   * Floor plans: draw the site's aerial/ortho imagery (`rendering.setSiteImageryGeoBounds`) under the
   * linework and print it on the sheets the plan is placed on. `true` shows it at 60% opacity in colour;
   * `{ opacityPct, halftone }` screens it (10–100) and greys it; `false` or `null` hides it.
   */
  readonly siteImagery?: boolean | { readonly opacityPct?: number; readonly halftone?: boolean } | null;
  readonly detailLevel?: DetailLevel;
  readonly visualStyle?: VisualStyle;
  readonly showLineCodes?: boolean;
  readonly offsetStackedRuns?: boolean;
  readonly stackedRunSpacingMm?: number;
  readonly stackedRunCallout?: boolean;
  readonly showReferenceDisciplines?: readonly string[];
  /** Multiplier for annotative paper-space symbols and `minPaperMm` floors in this plan (0.5–3.0). */
  readonly symbolScale?: number;
  readonly hide?: ViewProps["hiddenCategories"];
  /** Replaces the individual element ids hidden in this view (`[]` shows all). */
  readonly hideElements?: readonly string[];
  /** Plans: draw text labels inside clearance zones (dashed outlines always draw). */
  readonly showClearanceLabels?: boolean;
  /** Plans: hide automatic per-instance marks on repetitive devices (receptacles, switches, fixtures) while keeping equipment & manual tags visible. */
  readonly hideDeviceMarks?: boolean;
  /**
   * Drafting categories to hide on this view only (tags, callouts, and the rest).
   * tags hides every tag: placed tags (documents.tag, documents.autoTag) and automatic labels and marks; to hide only the placed ones use explicit_tags. Enlarged-plan callouts stay until callouts is listed.
   * Granular toggles: `run_labels` (alias `pipe_labels`), `run_insulation`, `part_marks`, `space_labels` (alias `room_labels`), `explicit_tags`.
   * Replaces the view's hidden drafting list (classic categories and granular toggles).
   */
  readonly hideDrafting?: readonly HideDrafting[];
  /** Replaces the view's per-category and per-service (`"service:<id>"`) graphics overrides map. Pass `{}` to clear all overrides. */
  readonly categoryOverrides?: Readonly<Record<string, CategoryOverrideSpec>>;
  /** Optional custom closed polygon crop boundary (model coordinates, >= 3 corners); `null` resets to rectangular crop. */
  readonly cropPolygon?: readonly { readonly x: Measure; readonly y: Measure }[] | null;
  /** Partial diagram layout hints merged in place into a live diagram view (`compact`, `maxWidthMm`, `labels`, `textOffsets`, `pins`, etc.). */
  readonly diagramHints?: DiagramHints;
  /**
   * Saved 3D views: lock the view (`true`) so it can take notes, tags and dimensions, or unlock it (`false`).
   * A locked view's camera, projection and crop box are frozen (changing them is refused, and says to unlock);
   * its scale stays free. Unlocked, leaders, tags and dimensions tied to the model follow a new camera, and
   * text placed in the picture stays where it was put.
   */
  readonly locked?: boolean;
  /**
   * How linked models draw in this view, per link (`linkedPlacementId ?? linkedModelId` from
   * `ctx.model.linkedElements()`): `{ visible, halftone, transparencyPct?, underlay?, categories?, cutPen?,
   * beyondPen?, hiddenElements? }`, e.g. `{ arch: { visible: true, halftone: true, categories: { IFCCOVERING: { visible: false } } } }`.
   * Each link named replaces that link's display; `null` puts it back to the default; links left out keep theirs.
   * To hide single elements by GlobalId use `documents.hideLinkedElements`, which merges.
   */
  readonly references?: Readonly<Record<string, ReferenceDisplay | null>>;
}

const VIEW_CHANGE_OPTIONS = knownOptionKeys<ViewChanges>({
  gridHeadOffsets: true,
  viewTemplate: true, discipline: true, scale: true, cutHeight: true, viewTop: true, viewTopRef: true, browserGroup: true, sortOrder: true,
  viewBottom: true, viewDepth: true, showFloorUnderlay: true, siteImagery: true, detailLevel: true, visualStyle: true, showLineCodes: true,
  offsetStackedRuns: true, stackedRunSpacingMm: true, stackedRunCallout: true, showReferenceDisciplines: true, symbolScale: true, hide: true,
  hideElements: true, showClearanceLabels: true, hideDeviceMarks: true, hideDrafting: true, categoryOverrides: true, cropPolygon: true,
  diagramHints: true, locked: true, references: true,
});

/** Only consult placements attached to the authorized slice. Stored keys remain usable without a linked index. */
function linkedDisplayTarget(ctx: ScriptContext, helper: string, link: unknown) {
  const requested = typeof link === "string" ? link.trim() : "";
  if (!requested) throw new ScriptRunError(`${helper}: name the linked model in \`link\` using linkedPlacementId or linkedModelId from ctx.model.linkedElements().`);
  const sources = sliceOf(ctx)?.linkedSources ?? [];
  const exact = sources.find(s => (s.linkId ?? s.modelId) === requested);
  const matches = exact ? [exact] : sources.filter(s => s.modelId === requested);
  if (matches.length > 1) throw new ScriptRunError(`${helper}: "${requested}" has multiple placements. Use linkedPlacementId from ctx.model.linkedElements().`);
  const source = matches[0];
  const linkId = source?.linkId ?? requested;
  return { linkId, source };
}

/** `documents.setView`'s `references`, checked and merged into what the view already stores per link. */
function viewReferencesPatch(ctx: ScriptContext, viewId: string, changes: NonNullable<ViewChanges["references"]>) {
  if (typeof changes !== "object" || changes === null || Array.isArray(changes)) {
    throw new ScriptRunError("documents.setView: `references` maps each linked model (linkedPlacementId ?? linkedModelId) to its display, e.g. { arch: { visible: true, halftone: true } }.");
  }
  const view = onWorking(ctx, "documents.setView", (m) => viewIn(m, viewId, "view"));
  if (!LINKED_DISPLAY_VIEW_TYPES.has(view.viewType)) throw new ScriptRunError(`documents.setView: "${view.name}" is a ${view.viewType.replace(/_/g, " ")} view; linked models draw only in plans, sections, elevations and 3D views.`);
  const previous = view.props?.references ?? {};
  const next = new Map(Object.entries(previous));
  const seen = new Set<string>();
  for (const [link, display] of Object.entries(changes)) {
    if (display === undefined) continue;
    const { linkId, source } = linkedDisplayTarget(ctx, "documents.setView", link);
    if (seen.has(linkId)) throw new ScriptRunError(`documents.setView: references names placement "${linkId}" more than once.`);
    seen.add(linkId);
    if (display === null) {
      next.delete(linkId);
      continue;
    }
    const parsed = referenceDisplaySchema.safeParse(display);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.length ? ` at ${issue.path.join(".")}` : "";
      // A bad category key carries its own words ("Use an IFC category such as IFCWALL.") one level down.
      const inner = issue && "issues" in issue && Array.isArray(issue.issues) ? (issue.issues[0] as { message?: string } | undefined)?.message : undefined;
      const words = (inner ?? issue?.message ?? "invalid").replace(/\.$/, "");
      throw new ScriptRunError(`documents.setView: references.${link} isn't a linked model display${where}: ${words}. Give { visible, halftone } and optionally transparencyPct, underlay, categories, cutPen, beyondPen, hiddenElements.`);
    }
    // Match hide/show's sorted, unique IDs. Older peers cannot even store an empty hiddenElements field.
    const value = parsed.data as ReferenceDisplay;
    next.set(linkId, value.hiddenElements ? withHiddenLinkedElements(value, [], true, {
      surface: referenceSurfaceOf(view), discipline: source?.discipline ?? "architecture",
    }) : value);
  }
  const references = Object.fromEntries(next);
  return { viewId: view.id, references: canonicalJson(previous) === canonicalJson(references) ? undefined : references };
}

/** Normalized sheet metadata returned by `documents.inspectSheet` and `documents.sheets`. */
export interface SheetSummary {
  readonly id: ElementId;
  readonly number: string;
  readonly title: string;
  readonly discipline: string | null;
  readonly group: string | null;
  readonly sortOrder: number | null;
  /** The title block the sheet prints with: a library or custom title block's name when one is attached (`titleBlockRow`), else the built-in id (`arch_d_mutinybim`, ...). */
  readonly titleBlock: string | null;
  /** `library` when a library or custom title block is attached, else `built_in`. */
  readonly titleBlockSource: "library" | "built_in";
  /** The attached library or custom title block's id and revision; null on a built-in title block. */
  readonly titleBlockRow: { readonly id: string; readonly revision: number } | null;
  /** The sheet's paper, mm (width, height), from the title block in use. */
  readonly paperMm: { readonly x: number; readonly y: number };
  readonly fields: Readonly<Record<string, string>>;
  readonly viewportCount: number;
}

/** Updates to an existing live diagram view (`documents.setDiagram`). */
export interface SetDiagramSpec {
  /** Partial hints merged in place into `view.props.diagram.hints` (e.g. `{ compact: true, maxWidthMm: 760 }`). */
  readonly hints?: DiagramHints;
  /** Optional new view name. */
  readonly name?: string;
  /** Optional discipline (`null` clears). */
  readonly discipline?: string | null;
  /** Optional Project Browser folder/group label (`null` clears). */
  readonly browserGroup?: string | null;
  /** Optional numeric sort key (`null` clears). */
  readonly sortOrder?: number | null;
}

export interface SetDiagramResult {
  readonly viewId: ElementId;
  readonly name: string;
  readonly kind: StoredDiagramKind;
  readonly hints: DiagramHints;
}

function toCategoryOverrides(spec: Readonly<Record<string, CategoryOverrideSpec>>): NonNullable<ViewProps["categoryOverrides"]> {
  const out: Record<string, PatchCategoryOverride> = {};
  for (const [id, o] of Object.entries(spec)) {
    const { singleLineBelow, ...rest } = o;
    out[id] = {
      ...rest,
      ...(singleLineBelow !== undefined ? { singleLineBelowMm: mm(singleLineBelow, `Single-line threshold for ${id}`) } : {}),
    };
  }
  return out;
}

/** A vertical orthographic view (section or elevation): the line it cuts/looks from, which side it faces, and how far it sees. */
export interface VerticalViewSpec {
  readonly name: string;
  /** Start of the cut/view plane on plan. */
  readonly from: { readonly x: Measure; readonly y: Measure };
  /** End of the cut/view plane on plan. */
  readonly to: { readonly x: Measure; readonly y: Measure };
  /** +1 looks to the left of from→to, -1 to the right (default +1). */
  readonly direction?: 1 | -1;
  /** Far clip depth beyond the plane (default 20 ft). */
  readonly depth?: Measure;
  /**
   * Optional explicit crop, in the section's own frame: x is the distance along the cut from
   * `from` toward `to` (0 at `from`), y is the elevation above project zero (model z). Either
   * corner order: `{ from: { x: ft(-2), y: ft(-1) }, to: { x: ft(32), y: ft(14) } }`.
   */
  readonly crop?: { readonly from: { readonly x: Measure; readonly y: Measure }; readonly to: { readonly x: Measure; readonly y: Measure } };
  /** Extra annotative extension of the section head past `from` (independent of cut range). */
  readonly headExt?: Measure;
  /** Extra annotative extension of the section tail past `to` (independent of cut range). */
  readonly tailExt?: Measure;
  /** Split/broken section line across the middle of the plan (Revit break). */
  readonly splitGap?: boolean;
  /** Left paper-mm extension of level datum lines past the crop box. */
  readonly levelLeftExtMm?: number;
  /** Right paper-mm extension of level datum heads past the crop box. */
  readonly levelRightExtMm?: number;
  /** Drawing scale as a ratio (default 48 = 1/4" = 1'-0"). */
  readonly scale?: number;
  /** Optional level whose plan shows this marker; absent: shown on every level's plan it overlaps. */
  readonly level?: string;
  readonly discipline?: string;
  /** Optional Project Browser folder/group label for organizing this section/elevation. */
  readonly browserGroup?: string;
  /** Optional numeric sort key for ordering this section/elevation in the Project Browser. */
  readonly sortOrder?: number;
  /** Optional parent plan view id that owns/references this section or elevation cut. */
  readonly referencingView?: string;
  /** Disciplines whose plans print this section/elevation callout marker (e.g. `["architecture"]`, or `["all"]`). */
  readonly showInDisciplines?: readonly string[];
  readonly hide?: ViewProps["hiddenCategories"];
  /** Per-category or per-service overrides in this section/elevation (e.g. `{ pipe: { detailLevel: "fine" } }`). */
  readonly categoryOverrides?: Readonly<Record<string, CategoryOverrideSpec>>;
  readonly id?: string;
}

/** A Revit-style enlarged plan: creates a cropped plan view at enlarged scale (rectangular OR custom L-shape / P-line polygon) AND places a live auto-updating callout bubble on the parent plan. */
export interface EnlargedPlanSpec {
  /** Parent floor plan or ceiling plan (id or name). */
  readonly parent: string;
  /** Name of the new enlarged plan view. */
  readonly name: string;
  /** One corner of a rectangular enlarged callout box on plan (optional when `polygon` is supplied). */
  readonly from?: { readonly x: Measure; readonly y: Measure };
  /** Opposite corner of a rectangular enlarged callout box on plan (optional when `polygon` is supplied). */
  readonly to?: { readonly x: Measure; readonly y: Measure };
  /** Optional custom closed P-line / L-shape boundary (>= 3 corners on plan); shapes both the callout outline and the enlarged view's polygonal crop region. */
  readonly polygon?: readonly { readonly x: Measure; readonly y: Measure }[];
  /** Enlarged scale ratio (e.g. 48 = 1/4"=1'-0", 24 = 1/2"=1'-0"). Defaults to 24 if parent is <= 48, else 48. */
  readonly scale?: number;
  /** Optional callout head label (e.g. "EEP"); absent: live detail number on its sheet. */
  readonly label?: string;
  /** Optional head bubble position on plan; absent: just outside the upper-left corner. */
  readonly head?: { readonly x: Measure; readonly y: Measure };
  readonly discipline?: string;
  readonly cutHeight?: Measure;
  readonly id?: string;
  readonly calloutId?: string;
}

/** A live parametric callout box or custom P-line polygon + split bubble placed on a view, referencing any existing enlarged plan, detail, section, or elevation view. */
export interface CalloutRefSpec {
  /** View the callout is drawn on (id or name). */
  readonly view: string;
  /** Existing view the callout refers to (id or name); head reads its live detail#/sheet#. */
  readonly target: string;
  readonly from?: { readonly x: Measure; readonly y: Measure };
  readonly to?: { readonly x: Measure; readonly y: Measure };
  /** Optional custom closed P-line / L-shape boundary (>= 3 corners on plan). */
  readonly polygon?: readonly { readonly x: Measure; readonly y: Measure }[];
  /** Optional head bubble position on plan; absent: just outside the upper-left corner. */
  readonly head?: { readonly x: Measure; readonly y: Measure };
  /** Optional head label; absent: live detail number on its sheet. */
  readonly label?: string;
  /** Whether to print the referenced view's name beside the callout bubble (default true). */
  readonly showLabel?: boolean;
  readonly id?: string;
}

/** Reshapes an existing callout's boundary (rectangular OR custom L-shape / P-line polygon) and optionally syncs its referenced enlarged plan's crop region. */
export interface CalloutBoundarySpec {
  /** Rectangular extents (optional when `polygon` is given). */
  readonly from?: { readonly x: Measure; readonly y: Measure };
  readonly to?: { readonly x: Measure; readonly y: Measure };
  /** Custom closed P-line / L-shape polygon boundary (>= 3 corners on plan). */
  readonly polygon?: readonly { readonly x: Measure; readonly y: Measure }[];
  /** Optional new callout head bubble position on plan. */
  readonly head?: { readonly x: Measure; readonly y: Measure };
  /** Whether to print the referenced view's name beside the callout bubble. */
  readonly showLabel?: boolean;
  /** Keep the referenced enlarged plan's crop box and cropPolygon synced in lockstep (default true). */
  readonly syncViewCrop?: boolean;
}

/** Changes a view's crop box or custom polygonal crop region (and optionally far clip depth, level datum extensions, or annotative section head/tail/split). */
export interface CropBoxSpec {
  readonly from?: { readonly x: Measure; readonly y: Measure };
  readonly to?: { readonly x: Measure; readonly y: Measure };
  /** Optional custom closed polygon crop boundary (L-shape / P-line, >= 3 corners); pass `null` to reset to a plain rectangle. */
  readonly cropPolygon?: readonly { readonly x: Measure; readonly y: Measure }[] | null;
  readonly cropView?: boolean;
  readonly showCropBox?: boolean;
  /** Toggle annotation crop boundary and its paper-mm offset outside the model crop box (for section/grid/level bubbles & tags). */
  readonly annotationCrop?: boolean;
  readonly annotationCropOffsetMm?: number;
  /** Sections and elevations only: far clip depth beyond the cut/view plane. */
  readonly depth?: Measure;
  /** Sections and elevations: left/right paper-mm extension of level datum lines past crop. */
  readonly levelLeftExtMm?: number;
  readonly levelRightExtMm?: number;
  /** Sections: annotative head/tail extensions (model units) and middle split-gap toggle. */
  readonly headExt?: Measure;
  readonly tailExt?: Measure;
  readonly splitGap?: boolean;
}

export interface SheetPdfSpec {
  /** Original PDF as a base64 data URI, one-based page and full displayed page width divided by height. */
  readonly uri: string;
  readonly page: number;
  readonly aspect: number;
  readonly crop?: { left: number; top: number; right: number; bottom: number };
  readonly at: SheetPoint;
  readonly width: Measure;
  readonly name?: string;
  readonly id?: string;
}

/** A picture placed on a sheet with `documents.placeImage`. */
export interface SheetImageSpec {
  /** The picture: `data:image/png;base64,…` or `data:image/jpeg;base64,…` (at most 200,000 characters). */
  readonly uri: string;
  /** Its top-left corner on the sheet: paper mm from the sheet's top-left, y down. */
  readonly at: SheetPoint;
  /** Printed width; with no height, the height follows the picture's shape. */
  readonly width?: Measure;
  /** Printed height; with no width, the width follows the picture's shape. */
  readonly height?: Measure;
  /** With both width and height: fit inside that box from its top-left (default true), or stretch to it (false). */
  readonly keepAspect?: boolean;
  /** What it is, for the properties panel (default "Picture"). */
  readonly name?: string;
  readonly id?: string;
}

/** What `documents.placeImage` placed: the drawing item, its printed size and its resolution there. */
export interface PlacedSheetImage {
  readonly id: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly widthPx: number;
  readonly heightPx: number;
  /** Pixels per inch at the printed size (300 or more prints crisp; under 150 looks soft). */
  readonly dpi: number;
}

/** Where a view sits on its sheet: its centre, in paper millimetres from the sheet's top-left corner (x right, y down), the same frame as every other sheet position (notes, blocks, `inspectSheetLayout` boxes, `renderSheet` regions). */
export interface SheetPoint {
  readonly x: Measure;
  readonly y: Measure;
}

/** A view names its level by name (that is what it draws by); scripts give the level's id or its name. */
function levelName(ctx: ScriptContext, level: string): string {
  const el = ctx.model.find(level);
  return el?.kind === "level" && typeof el.name === "string" ? el.name : level;
}

function planPolyMm(pts: readonly { readonly x: Measure; readonly y: Measure }[], what: string): { readonly x: number; readonly y: number }[] {
  return pts.map((p, i) => ({ x: mm(p.x, `${what}[${i}].x`), y: mm(p.y, `${what}[${i}].y`) }));
}

/** Options for detaching a bound view template from a view (`documents.detachViewTemplate` or `documents.applyViewTemplate(ctx, view, null, opts)`). */
export interface DetachViewTemplateOptions {
  /** When true, discard the bound template's locked settings and revert to the view's prior local values instead of baking them in. */
  readonly reset?: boolean;
}

/** Spec for creating or updating a first-class reusable `view_template`. */
export interface ViewTemplateSpec {
  readonly id?: string;
  readonly name: string;
  readonly description?: string;
  /** View types this template applies to (empty/omitted = any view type). */
  readonly viewTypes?: readonly ViewType[];
  /** Property groups locked & enforced by this template on every bound view. */
  readonly locks: readonly ViewTemplateLockKey[];
  readonly discipline?: string;
  readonly browserGroup?: string;
  readonly scale?: number;
  readonly cutHeight?: Measure;
  readonly viewTop?: Measure;
  readonly viewTopRef?: "associated_level" | "level_above" | "unlimited";
  readonly viewBottom?: Measure;
  readonly viewDepth?: Measure;
  readonly showFloorUnderlay?: boolean;
  readonly detailLevel?: DetailLevel;
  readonly visualStyle?: VisualStyle;
  readonly showHiddenLines?: boolean;
  readonly hiddenLineCategories?: ViewProps["hiddenLineCategories"];
  readonly cutPattern?: CutPattern;
  readonly lineWeights?: Readonly<Partial<Record<ViewCategory, CategoryLineWeights>>>;
  readonly showLineCodes?: boolean;
  readonly offsetStackedRuns?: boolean;
  readonly stackedRunSpacingMm?: number;
  readonly stackedRunCallout?: boolean;
  readonly showReferenceDisciplines?: readonly string[];
  readonly symbolScale?: number;
  readonly hide?: ViewProps["hiddenCategories"];
  readonly showClearanceLabels?: boolean;
  readonly hideDeviceMarks?: boolean;
  /** Drafting categories this template hides. tags hides every tag, placed ones included (explicit_tags hides only the placed ones); callouts stay until callouts is listed. Granular toggles (`run_labels`, `run_insulation`, `part_marks`, `space_labels`, `explicit_tags`) apply too. Applied when category_overrides is locked. */
  readonly hideDrafting?: readonly HideDrafting[];
  readonly categoryOverrides?: Readonly<Record<string, CategoryOverrideSpec>>;
  /** Add-on view graphics hints stored on the template (e.g. `{ circuitGraphics: ... }`), applied when `"pack_props"` is locked. */
  readonly packProps?: Readonly<Record<string, unknown>>;
  /** Optional library item id this template came from (firm or add-on library). */
  readonly sourceLibraryId?: string;
}

function viewTemplateIn(model: ModelState, ref: string): ViewTemplateElement {
  const byId = model.elements[ref];
  if (byId && byId.kind === "view_template" && !byId.deleted) return byId;
  const lower = ref.trim().toLowerCase();
  const byName = Object.values(model.elements).find(
    (e): e is ViewTemplateElement => e.kind === "view_template" && !e.deleted && e.name.trim().toLowerCase() === lower,
  );
  if (byName) return byName;
  throw new ScriptRunError(`View template "${ref}" does not exist.`);
}

function toTemplateProps(spec: Omit<ViewTemplateSpec, "id" | "name" | "description" | "viewTypes" | "locks" | "sourceLibraryId">): Record<string, unknown> {
  return {
    ...(spec.packProps ?? {}),
    ...(spec.discipline !== undefined ? { discipline: spec.discipline } : {}),
    ...(spec.browserGroup !== undefined ? { browserGroup: spec.browserGroup } : {}),
    ...(spec.scale !== undefined ? { scale: spec.scale } : {}),
    ...(spec.cutHeight !== undefined ? { cutHeightMm: mm(spec.cutHeight, "Cut height") } : {}),
    ...(spec.viewTop !== undefined ? { viewTopMm: mm(spec.viewTop, "View top") } : {}),
    ...(spec.viewTopRef !== undefined ? { viewTopRef: spec.viewTopRef } : {}),
    ...(spec.viewBottom !== undefined ? { viewBottomMm: mm(spec.viewBottom, "View bottom") } : {}),
    ...(spec.viewDepth !== undefined ? { viewDepthMm: mm(spec.viewDepth, "View depth") } : {}),
    ...(spec.showFloorUnderlay !== undefined ? { showFloorUnderlay: spec.showFloorUnderlay } : {}),
    ...(spec.detailLevel !== undefined ? { detailLevel: spec.detailLevel } : {}),
    ...(spec.visualStyle !== undefined ? { visualStyle: spec.visualStyle } : {}),
    ...(spec.showHiddenLines !== undefined ? { showHiddenLines: spec.showHiddenLines } : {}),
    ...(spec.hiddenLineCategories !== undefined ? { hiddenLineCategories: [...spec.hiddenLineCategories] } : {}),
    ...(spec.cutPattern !== undefined ? { cutPattern: spec.cutPattern } : {}),
    ...(spec.lineWeights !== undefined ? { lineWeights: spec.lineWeights } : {}),
    ...(spec.showLineCodes !== undefined ? { showLineCodes: spec.showLineCodes } : {}),
    ...(spec.offsetStackedRuns !== undefined ? { offsetStackedRuns: spec.offsetStackedRuns } : {}),
    ...(spec.stackedRunSpacingMm !== undefined ? { stackedRunSpacingMm: spec.stackedRunSpacingMm } : {}),
    ...(spec.stackedRunCallout !== undefined ? { stackedRunCallout: spec.stackedRunCallout } : {}),
    ...(spec.showReferenceDisciplines !== undefined ? { showReferenceDisciplines: [...spec.showReferenceDisciplines] } : {}),
    ...(spec.symbolScale !== undefined ? { symbolScale: spec.symbolScale } : {}),
    ...(spec.hide !== undefined ? { hiddenCategories: spec.hide } : {}),
    ...(spec.showClearanceLabels !== undefined ? { showClearanceLabels: spec.showClearanceLabels } : {}),
    ...(spec.hideDeviceMarks !== undefined ? { hideDeviceMarks: spec.hideDeviceMarks } : {}),
    ...(spec.hideDrafting !== undefined ? { hideDrafting: [...spec.hideDrafting] } : {}),
    ...(spec.categoryOverrides !== undefined ? { categoryOverrides: toCategoryOverrides(spec.categoryOverrides) } : {}),
  };
}

function view(ctx: ScriptContext, viewType: CreateView["viewType"], spec: CeilingViewSpec): string {
  nameFits("View name", spec.name, VIEW_NAME_MAX_CHARS);
  const cropPolygon = spec.cropPolygon ? planPolyMm(spec.cropPolygon, "Crop polygon") : undefined;
  const viewTemplateId = spec.viewTemplate
    ? onWorking(ctx, "documents.planView", (m) => viewTemplateIn(m, spec.viewTemplate!).id)
    : undefined;
  const props: ViewProps = {
    level: levelName(ctx, spec.level),
    ...(viewTemplateId ? { viewTemplateId } : {}),
    ...(spec.discipline ? { discipline: spec.discipline } : {}),
    // A new structural floor plan starts on the compact notation; `documents.structuralAnnotation` turns it off or adds references.
    ...(spec.discipline === "structure" && viewType === "floor_plan" ? { structuralAnnotation: { notation: "compact" as const, references: [] } } : {}),
    ...(spec.scale ? { scale: spec.scale } : {}),
    ...(spec.cutHeight ? { cutHeightMm: mm(spec.cutHeight, "Cut height") } : {}),
    ...(spec.viewTop !== undefined ? { viewTopMm: mm(spec.viewTop, "View top") } : {}),
    ...(spec.viewTopRef !== undefined ? { viewTopRef: spec.viewTopRef } : {}),
    ...(spec.browserGroup !== undefined ? { browserGroup: spec.browserGroup } : {}),
    ...(spec.sortOrder !== undefined ? { sortOrder: spec.sortOrder } : {}),
    ...(spec.viewBottom !== undefined ? { viewBottomMm: mm(spec.viewBottom, "View bottom") } : {}),
    ...(spec.viewDepth !== undefined ? { viewDepthMm: mm(spec.viewDepth, "View depth") } : {}),
    ...(spec.showFloorUnderlay !== undefined ? { showFloorUnderlay: spec.showFloorUnderlay } : {}),
    ...(spec.detailLevel ? { detailLevel: spec.detailLevel } : {}),
    ...(spec.visualStyle ? { visualStyle: spec.visualStyle } : {}),
    ...(spec.showLineCodes !== undefined ? { showLineCodes: spec.showLineCodes } : {}),
    ...(spec.offsetStackedRuns !== undefined ? { offsetStackedRuns: spec.offsetStackedRuns } : {}),
    ...(spec.stackedRunSpacingMm !== undefined ? { stackedRunSpacingMm: spec.stackedRunSpacingMm } : {}),
    ...(spec.stackedRunCallout !== undefined ? { stackedRunCallout: spec.stackedRunCallout } : {}),
    ...(spec.showReferenceDisciplines ? { showReferenceDisciplines: [...spec.showReferenceDisciplines] } : {}),
    ...(spec.symbolScale !== undefined ? { symbolScale: spec.symbolScale } : {}),
    ...(spec.hide ? { hiddenCategories: spec.hide } : {}),
    ...(spec.hideDrafting ? { hideDrafting: [...spec.hideDrafting] } : {}),
    ...(spec.hideElements ? { hiddenElementIds: [...spec.hideElements] } : {}),
    ...(spec.showClearanceLabels !== undefined ? { showClearanceLabels: spec.showClearanceLabels } : {}),
    ...(spec.hideDeviceMarks !== undefined ? { hideDeviceMarks: spec.hideDeviceMarks } : {}),
    ...(spec.categoryOverrides ? { categoryOverrides: toCategoryOverrides(spec.categoryOverrides) } : {}),
    ...(cropPolygon ? { cropPolygon } : {}),
  };
  const viewId = spec.id ?? ctx.id("view");
  const crop = spec.crop
    ? {
        min: { x: Math.min(mm(spec.crop.from.x, "Crop x"), mm(spec.crop.to.x, "Crop x")), y: Math.min(mm(spec.crop.from.y, "Crop y"), mm(spec.crop.to.y, "Crop y")) },
        max: { x: Math.max(mm(spec.crop.from.x, "Crop x"), mm(spec.crop.to.x, "Crop x")), y: Math.max(mm(spec.crop.from.y, "Crop y"), mm(spec.crop.to.y, "Crop y")) },
      }
    : undefined;
  ctx.edit({ type: "create_view", viewId, name: spec.name, viewType, ...(crop ? { crop } : {}), props });
  return viewId;
}

function verticalView(ctx: ScriptContext, viewType: "section" | "elevation", spec: VerticalViewSpec): string {
  const viewId = spec.id ?? ctx.id("view");
  const start = { x: mm(spec.from.x, `${viewType} start x`), y: mm(spec.from.y, `${viewType} start y`) };
  const end = { x: mm(spec.to.x, `${viewType} end x`), y: mm(spec.to.y, `${viewType} end y`) };
  const depthMm = spec.depth ? mm(spec.depth, `${viewType} depth`) : 20 * 304.8;
  const crop = spec.crop
    ? {
        min: { x: Math.min(mm(spec.crop.from.x, "Crop x"), mm(spec.crop.to.x, "Crop x")), y: Math.min(mm(spec.crop.from.y, "Crop y"), mm(spec.crop.to.y, "Crop y")) },
        max: { x: Math.max(mm(spec.crop.from.x, "Crop x"), mm(spec.crop.to.x, "Crop x")), y: Math.max(mm(spec.crop.from.y, "Crop y"), mm(spec.crop.to.y, "Crop y")) },
      }
    : undefined;
  const props: ViewProps = {
    ...(spec.level ? { level: levelName(ctx, spec.level) } : {}),
    ...(spec.discipline ? { discipline: spec.discipline } : {}),
    ...(spec.browserGroup !== undefined ? { browserGroup: spec.browserGroup } : {}),
    ...(spec.sortOrder !== undefined ? { sortOrder: spec.sortOrder } : {}),
    ...(spec.scale ? { scale: spec.scale } : {}),
    ...(spec.hide ? { hiddenCategories: spec.hide } : {}),
    ...(spec.categoryOverrides ? { categoryOverrides: toCategoryOverrides(spec.categoryOverrides) } : {}),
    ...(spec.levelLeftExtMm !== undefined ? { levelLeftExtMm: spec.levelLeftExtMm } : {}),
    ...(spec.levelRightExtMm !== undefined ? { levelRightExtMm: spec.levelRightExtMm } : {}),
    section: {
      start,
      end,
      direction: spec.direction ?? 1,
      depthMm,
      ...(spec.headExt !== undefined ? { headExtMm: mm(spec.headExt, "Section head extension") } : {}),
      ...(spec.tailExt !== undefined ? { tailExtMm: mm(spec.tailExt, "Section tail extension") } : {}),
      ...(spec.splitGap !== undefined ? { splitGap: spec.splitGap } : {}),
      ...(spec.referencingView ? { referencingViewId: spec.referencingView } : {}),
      ...(spec.showInDisciplines ? { showInDisciplines: [...spec.showInDisciplines] } : {}),
    },
  };
  ctx.edit({ type: "create_view", viewId, name: spec.name, viewType, ...(crop ? { crop } : {}), props });
  return viewId;
}

/** Views a linked model draws in: plans, sections, elevations and 3D views. */
const LINKED_DISPLAY_VIEW_TYPES: ReadonlySet<string> = new Set(["floor_plan", "ceiling_plan", "section", "elevation", "three_d"]);

function setLinkedElementsHidden(ctx: ScriptContext, helper: string, viewRef: string, link: unknown, globalIds: unknown, hide: boolean): readonly string[] {
  const { linkId, source } = linkedDisplayTarget(ctx, helper, link);
  let ids: readonly string[] | "all";
  if (!hide && globalIds === undefined) ids = "all";
  else {
    if (!Array.isArray(globalIds) || globalIds.length === 0) throw new ScriptRunError(`${helper}: give \`globalIds\`, the IFC GlobalIds of the linked elements (ctx.model.linkedElements()[i].globalId).`);
    if (globalIds.length > MAX_REFERENCE_HIDDEN_ELEMENTS) throw new ScriptRunError(`${helper}: at most ${MAX_REFERENCE_HIDDEN_ELEMENTS} GlobalIds at a time.`);
    ids = Array.from(globalIds, (g: unknown) => {
      const parsed = linkedGlobalIdSchema.safeParse(typeof g === "string" ? g.trim() : g);
      if (!parsed.success) throw new ScriptRunError(`${helper}: ${JSON.stringify(g)} is not an IFC GlobalId (1 to 64 characters, no spaces).`);
      return parsed.data;
    });
  }
  const view = onWorking(ctx, helper, (m) => viewIn(m, viewRef, "view"));
  if (!LINKED_DISPLAY_VIEW_TYPES.has(view.viewType)) throw new ScriptRunError(`${helper}: "${view.name}" is a ${view.viewType.replace(/_/g, " ")} view; linked models draw only in plans, sections, elevations and 3D views.`);
  const stored = view.props?.references?.[linkId];
  // Nothing stored and nothing to show again: leave the view as it is.
  if (!stored && !hide) return [];
  const discipline = source?.discipline ?? "architecture";
  const next = withHiddenLinkedElements(stored, ids, hide, { surface: referenceSurfaceOf(view), discipline });
  const hidden = next.hiddenElements ?? [];
  if (hidden.length > MAX_REFERENCE_HIDDEN_ELEMENTS) throw new ScriptRunError(`${helper}: "${view.name}" would hide ${hidden.length} elements of ${linkId}; one view hides at most ${MAX_REFERENCE_HIDDEN_ELEMENTS} per linked model. Hide their IFC category instead.`);
  if (canonicalJson(next) !== canonicalJson(stored ?? null)) {
    ctx.edit({ type: "set_view_properties", viewId: view.id, props: { references: withReferenceDisplay(view.props?.references, linkId, next) } });
  }
  return hidden;
}

function viewIn(model: Pick<ModelState, "elements">, ref: string, what: string): ViewElement {
  const direct = model.elements[ref];
  if (direct?.kind === "view") return direct;
  const key = ref.trim().toLowerCase();
  const named = Object.values(model.elements).find((e): e is ViewElement => e.kind === "view" && e.name.trim().toLowerCase() === key);
  if (!named) throw new ScriptRunError(`No ${what} "${ref}" in what the script reads (give its id, or add views to reads.kinds).`);
  return named;
}

function sheetIn(model: Pick<ModelState, "elements">, ref: string): Sheet {
  const direct = model.elements[ref];
  if (direct?.kind === "sheet" && !direct.deleted) return direct;
  const key = ref.trim().toLowerCase();
  const hit = Object.values(model.elements).find(
    (e): e is Sheet => e.kind === "sheet" && !e.deleted && (e.number.trim().toLowerCase() === key || e.title.trim().toLowerCase() === key),
  );
  if (!hit) throw new ScriptRunError(`No sheet "${ref}" in what the script reads.`);
  return hit;
}

function sheetIdIn(model: Pick<ModelState, "elements">, ref: string): string {
  return sheetIn(model, ref).id;
}

/** A name the kernel would refuse for its length, refused here in words that give the limit. */
function nameFits(what: string, value: string, max: number): void {
  const n = value.trim().length;
  if (n > max) throw new ScriptRunError(`${what} "${value.trim().slice(0, 40)}…" is ${n} characters; the most is ${max}. Shorten it.`);
}

/** A column width the kernel would refuse, refused here in the model's paper units, with the `widthMm` it was given and the range it takes. */
function checkStaticColumns(table: string, columns: StaticTableSpec["columns"], units: UnitSystem): void {
  for (const c of columns) {
    if (c.widthMm === undefined) continue;
    if (!(c.widthMm >= STATIC_TABLE_COLUMN_MIN_MM && c.widthMm <= STATIC_TABLE_COLUMN_MAX_MM)) {
      const min = paperLengthText(STATIC_TABLE_COLUMN_MIN_MM, units);
      const max = paperLengthText(STATIC_TABLE_COLUMN_MAX_MM, units);
      throw new ScriptRunError(`Static table "${table}" column "${c.key}" is ${paperLengthText(c.widthMm, units)} wide (widthMm: ${c.widthMm}); a column is ${min} to ${max} (widthMm ${STATIC_TABLE_COLUMN_MIN_MM} to ${STATIC_TABLE_COLUMN_MAX_MM}). For a wider column, split it in two or use a sheet note (drafting.note).`);
    }
  }
}

/** Stored rows can hold cells a script doesn't write (a length label); a target is matched on the cells it names. */
function staticRowIndex(table: string, rows: readonly StaticScheduleRow[], ref: StaticTableRowRef, what: string): number {
  if (typeof ref === "number") {
    if (!Number.isInteger(ref) || ref < 0 || ref >= rows.length) throw new ScriptRunError(`${what}: static table "${table}" has rows 0 to ${rows.length - 1}, not row ${ref}.`);
    return ref;
  }
  const want = Object.entries(ref);
  if (want.length === 0) throw new ScriptRunError(`${what}: give a row index or at least one cell value to find the row by.`);
  const hits = rows.flatMap((r, i) => (want.every(([k, v]) => r[k] === v) ? [i] : []));
  if (hits.length !== 1) {
    throw new ScriptRunError(`${what}: ${hits.length === 0 ? "no row" : `${hits.length} rows (${hits.join(", ")})`} of static table "${table}" ${hits.length === 0 ? "has" : "have"} ${want.map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(" and ")}. Pick exactly one row, by more cells or by its index.`);
  }
  return hits[0]!;
}

function staticCells(table: string, keys: ReadonlySet<string>, row: StaticTableRow, what: string): StaticTableRow {
  for (const [k, v] of Object.entries(row)) {
    if (!keys.has(k)) throw new ScriptRunError(`${what}: static table "${table}" has no column "${k}". Its columns: ${[...keys].join(", ")}.`);
    if (!(v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)))) {
      throw new ScriptRunError(`${what}: column "${k}" takes text, a number, true/false or null.`);
    }
  }
  return { ...row };
}

function titleBlockOf(sheet: Sheet): Pick<SheetSummary, "titleBlock" | "titleBlockSource" | "titleBlockRow" | "paperMm"> {
  const inUse = sheetTitleBlock(sheet);
  return {
    titleBlock: inUse.name,
    titleBlockSource: inUse.source,
    titleBlockRow: inUse.source === "library" ? { id: inUse.rowId, revision: inUse.revision } : null,
    paperMm: { x: inUse.paperMm.x, y: inUse.paperMm.y },
  };
}

function sheetSummaryOf(model: ModelState, sheet: Sheet): SheetSummary {
  return {
    id: sheet.id,
    number: sheet.number,
    title: sheet.title,
    discipline: typeof sheet.props?.discipline === "string" ? sheet.props.discipline : null,
    group: typeof sheet.props?.group === "string" ? sheet.props.group : null,
    sortOrder: typeof sheet.props?.sortOrder === "number" ? sheet.props.sortOrder : null,
    // A library title block prints in place of the built-in one every sheet still stores.
    ...titleBlockOf(sheet),
    fields: { ...(sheet.props?.fields ?? {}) },
    viewportCount: sheetViewports(model, sheet).length,
  };
}

interface TemplateScheduleSpec {
  readonly template: string;
  readonly name: string;
  readonly filters?: readonly ScheduleFilter[];
  readonly id?: string;
}

const TEMPLATE_OPTIONS = knownOptionKeys<TemplateScheduleSpec>({ template: true, name: true, filters: true, id: true });

function templateDefinition(spec: TemplateScheduleSpec): ScheduleDefinitionV2 {
  assertKnownOptions(spec, TEMPLATE_OPTIONS, "documents.schedule (template form)");
  const template = scheduleTemplatesOf().find((row) => row.id === spec.template);
  if (!template) throw new ScriptRunError(`No enabled schedule template "${spec.template}". Choose an id from documents.scheduleTemplates(ctx).`);
  const { definition } = template;
  return { ...definition, name: spec.name, filters: [...definition.filters, ...(spec.filters ?? [])] };
}

const columnId = (path: string) => path.replace(/[^A-Za-z0-9_]+/g, "_").slice(0, 80) || "column";

function classDefinition(spec: ClassScheduleSpec, title: string): ScheduleDefinitionV2 {
  const registry = fieldProviderRegistry();
  const adds = (path: string) => spec.classes.some((c) => { const a = registry.field(c, path)?.aggregation; return a !== undefined && a !== "none"; });
  const known = (path: string) => spec.classes.some((c) => registry.field(c, path) !== undefined || registry.describePath(c, path).ok);
  const used = new Set<string>();
  const columns = spec.columns.map((c): ScheduleColumnDef => {
    if (typeof c !== "string") return c;
    let id = columnId(c);
    for (let n = 2; used.has(id); n++) id = `${columnId(c)}_${n}`;
    used.add(id);
    return { id, kind: known(c) ? "field" : "parameter", path: c, ...(spec.totals && adds(c) ? { total: true } : {}) };
  });
  const levels = spec.levels?.filter((l) => l.trim().length > 0) ?? [];
  const raw = {
    name: title,
    source: { kind: "classes" as const, classes: [...spec.classes], includeSubclasses: spec.includeSubclasses ?? true, ...(levels.length > 0 ? { scope: { levels } } : {}) },
    columns,
    filters: [...(spec.filters ?? [])],
    sort: (spec.sort ?? []).map((s) => (typeof s === "string" ? { path: s, direction: "asc" as const } : s)),
    groups: [...(spec.groups ?? [])],
    grandTotals: spec.totals ?? false,
    itemize: spec.itemize ?? true,
    ...(spec.showAutoCount === false ? { showAutoCount: false } : {}),
    presentation: { kind: "list" as const },
    display: { textSizeMm: 2.38, emptyText: "NONE", ...(spec.graphics ? { graphics: spec.graphics } : {}) },
    ...(spec.footerNotes && spec.footerNotes.length > 0 ? { footerNotes: [...spec.footerNotes] } : {}),
  };
  return normalizeScheduleDefinitionV2(raw) as ScheduleDefinitionV2;
}

/**
 * A one-category schedule takes one of the v1 categories. Anything else
 * (`"door"`, a class name, nothing) is refused in words that give the
 * `classes` form that would work, instead of failing on a schema path.
 */
function refuseScheduleCategory(category: unknown): void {
  if (typeof category === "string" && (SCHEDULE_CATEGORIES as readonly string[]).includes(category)) return;
  const want = typeof category === "string" ? category.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
  const singular = want.replace(/s$/, "");
  const named = (id: string, label: string) => [want, singular].some((w) => w.length > 0 && (id.split(".").pop() === w || id === w || label.toLowerCase().replace(/\s+/g, "_") === w));
  const classes = want ? [...new Set(fieldProviderRegistry().listClasses().filter((c) => named(c.id, c.label)).map((c) => c.id))].sort() : [];
  const what = typeof category === "string" ? `has no category ${JSON.stringify(category.slice(0, 80))}.` : "needs `classes` (any class: rooms, doors, spaces…) or `category`.";
  const instead =
    classes.length === 1
      ? ` Use classes: [${JSON.stringify(classes[0])}] instead of category. documents.scheduleFields(ctx) lists the available columns.`
      : classes.length > 1
        ? ` Choose the intended class in documents.scheduleFields(ctx), then pass its id in classes: ${classes.map((c) => JSON.stringify(c)).join(", ")}.`
        : " To list any other class, give classes instead; documents.scheduleFields(ctx) lists every class.";
  throw new ScriptRunError(`documents.schedule ${what}${instead} category takes: ${SCHEDULE_CATEGORIES.join(", ")}.`);
}

function cellAt(values: ColumnValues | undefined, i: number): number | string | boolean | null {
  if (!values) return null;
  if (values.type === "quantity") {
    const v = values.values[i];
    return v === undefined || Number.isNaN(v) ? null : v;
  }
  if (values.type === "boolean") {
    const v = values.values[i] ?? -1;
    return v === -1 ? null : v === 1;
  }
  return values.values[i] ?? null;
}

function rowsOut(
  name: string,
  set: RowSet,
  def: ScheduleDefinitionV2,
  unitSystem: "imperial" | "metric" | undefined,
  unitMode: "si" | "display" = "si",
): ScheduleRows {
  const profile = scheduleProfile(def, unitSystem);
  const defById = new Map(def.columns.map((c) => [c.id, c]));
  const columns = set.columns.map((c) => {
    const colDef = defById.get(c.id);
    const resolvedUnit = scheduleColumnDisplayUnit(c, colDef, profile);
    return {
      id: c.id,
      heading: c.heading,
      valueType: c.valueType,
      ...(c.quantityKind ? { quantityKind: c.quantityKind } : {}),
      ...(resolvedUnit ? { unit: resolvedUnit } : {}),
    };
  });
  const rows = set.rowKeys.map((key, i) => {
    const rowEls = set.rowElementIds?.[i];
    const cellsEntries: [string, number | string | boolean | null][] = [];
    const displayEntries: [string, string][] = [];
    for (const c of set.columns) {
      const colDef = defById.get(c.id);
      if (c.kind === "expand") {
        const count = set.children.get(c.id)?.get(key)?.rowCount ?? 0;
        cellsEntries.push([c.id, count]);
        displayEntries.push([c.id, String(count)]);
        continue;
      }
      if (set.varying?.get(c.id)?.has(key)) {
        cellsEntries.push([c.id, SCHEDULE_VARIES_TEXT]);
        displayEntries.push([c.id, SCHEDULE_VARIES_TEXT]);
        continue;
      }
      const raw = cellAt(set.values.get(c.id), i);
      cellsEntries.push([c.id, unitMode === "display" ? scheduleColumnDisplayValue(c, colDef, profile, raw) : raw]);
      displayEntries.push([c.id, formatSchedulePaperCell(c, colDef, profile, raw)]);
    }
    return {
      key,
      element: set.elementIds[i] ?? "",
      ...(rowEls ? { elements: rowEls } : {}),
      cells: Object.fromEntries(cellsEntries),
      display: Object.fromEntries(displayEntries),
    };
  });
  const totalsEntries: [string, number | null][] = [];
  const displayTotalsEntries: [string, string][] = [];
  for (const [id, m] of set.totals ?? new Map()) {
    const col = set.columns.find((c) => c.id === id);
    const colDef = defById.get(id);
    if (!m) {
      totalsEntries.push([id, null]);
      displayTotalsEntries.push([id, ""]);
      continue;
    }
    const converted = col && unitMode === "display" ? scheduleColumnDisplayValue(col, colDef, profile, m.value) : m.value;
    totalsEntries.push([id, typeof converted === "number" ? converted : null]);
    displayTotalsEntries.push([id, col ? formatSchedulePaperCell(col, colDef, profile, m.value) : String(m.value)]);
  }
  return {
    name,
    columns,
    rows,
    totals: Object.fromEntries(totalsEntries),
    displayTotals: Object.fromEntries(displayTotalsEntries),
    totalRows: set.window?.totalRows ?? set.rowCount,
  };
}

function storedDefinition(view: ViewElement): ScheduleDefinitionV2 {
  const props = view.props;
  if (props?.scheduleV2) {
    if (props.scheduleV2.presentation.kind === "form") throw new ScriptRunError(`${view.name} is a form schedule (a panel or feeder form): its numbers are the add-on's reads, e.g. ctx.read("electrical.loads", { panel }).`);
    return props.scheduleV2;
  }
  if (props?.formSchedule) throw new ScriptRunError(`${view.name} is a form schedule (a panel or feeder form): its numbers are the add-on's reads, e.g. ctx.read("electrical.loads", { panel }).`);
  if (props?.schedule) return scheduleV1ToV2(props.schedule);
  throw new ScriptRunError(`Schedule view "${view.name}" has no definition yet.`);
}

function openRows(model: ModelState, def: ScheduleDefinitionV2, viewId: string, slice?: ModelSlice) {
  let session: ReturnType<typeof openScheduleWithFallback>;
  try {
    session = openScheduleWithFallback(model, def, { viewId, revision: model.revision });
  } catch (err) {
    if (err instanceof ScheduleDefinitionError) throw new ScriptRunError(`This schedule can't be built: ${err.problems.map((p) => p.message).join(" ")}`);
    throw err;
  }
  const issue = slice ? scheduleReadIssue(slice, def.name, session.reads?.()) : null;
  if (issue) throw new ScriptReadError(issue);
  return session;
}

/**
 * Why a schedule can't be read on this slice, naming what to add to `reads`; null when the slice holds
 * every kind its rows and fields read (#1289). The engine is the one the sheet prints through, so on
 * the whole model a script and the sheet read the same value; on part of it, a stack's fixture units
 * (or any value walked over the model) come out smaller with no sign they are, so refuse instead.
 */
export function scheduleReadIssue(slice: Pick<ModelSlice, "complete" | "reads">, name: string, reads: ScheduleReads | undefined): string | null {
  if (!reads || slice.complete || slice.reads.all) return null;
  const why = `so its values could differ from what the sheet prints`;
  if (reads.whole) return `Schedule "${name}" reads the whole model, and this script's reads bring only part of it, ${why}. Set reads: { all: true } and run the script again.`;
  const missing = reads.kinds.filter((kind) => !sliceHoldsAll(slice, kind));
  if (missing.length === 0) return null;
  return `Schedule "${name}" reads every ${reads.kinds.join(", ")} element, and this script's reads don't bring them all (missing ${missing.join(", ")}), ${why}. Add ${missing.map((k) => `"${k}"`).join(", ")} to reads.kinds, or set reads: { all: true }, and run the script again.`;
}

/** Options for placing a keynote (Plan Reference Note) tag on an element in a view. */
export interface KeynoteTagSpec {
  readonly id?: string;
  readonly view: string;
  readonly element: string;
  /** Optional keynote key ("M1", "P2", "E4"): when given, assigns the keynote to the element before placing the tag. */
  readonly key?: string;
  readonly at: { readonly x: Measure; readonly y: Measure };
  readonly leader?: boolean;
  readonly elbow?: "auto" | { readonly x: Measure; readonly y: Measure };
  readonly mask?: boolean;
  readonly textSizeMm?: number;
}

/** Options for placing a live sheet Keynote List (Plan Reference Notes table) onto a sheet. */
export interface KeynoteListOptions {
  readonly id?: string;
  /** Table heading on the sheet (default `"PLAN REFERENCE NOTES (KEYNOTES)"`). */
  readonly title?: string;
  /** Optional snapshot table id (default `"project:keynotes"`). */
  readonly tableId?: string;
  /** Optional table name shown in unresolved-key diagnostics (default matches `title`). */
  readonly tableName?: string;
  /** Keynote dictionary rows; only keys carried by elements visible on this sheet's placed views are listed. */
  readonly keynotes: readonly { readonly key: string; readonly text: string; readonly group?: string }[];
  /** Callout badge shape beside each description (`"box"` | `"hex"` | `"circle"` | `"plain"`; default `"box"`). */
  readonly keyBadge?: KeynoteBadgeShape;
  /** Print group sub-header banners from `keynotes[].group` (default `true`). */
  readonly showGroups?: boolean;
  /** Print `KEY | DESCRIPTION` column headers under the title (default `true`). */
  readonly showColumnHeaders?: boolean;
  /** Optional shared sheet table graphics overrides (border, dividers, headerFill, zebraStripe, titleAlign, textSizeMm, maxWidthMm, columns, cellPaddingMm). */
  readonly graphics?: SheetTableGraphics;
  /** Optional text cap height (default 2.0 mm). */
  readonly textSize?: Measure;
}

/** Changes to an existing live sheet Keynote List (`documents.updateKeynoteList`). */
export interface UpdateKeynoteListOptions {
  readonly title?: string;
  readonly tableName?: string;
  /** Replace the full keynote list (mutually exclusive with upsertKeynotes/removeKeynotes/keynoteReplace). */
  readonly keynotes?: readonly { readonly key: string; readonly text: string; readonly group?: string }[];
  /** Targeted patch: insert new keynotes or update existing keynotes matching `key` in place. */
  readonly upsertKeynotes?: readonly { readonly key: string; readonly text: string; readonly group?: string }[];
  /** Targeted patch: remove keynotes by `key`. */
  readonly removeKeynotes?: readonly string[];
  /** Targeted patch: find-and-replace inside individual keynotes by `key`. */
  readonly keynoteReplace?: readonly { readonly key: string; readonly replace: readonly TextReplaceOp[] }[];
  readonly keyBadge?: KeynoteBadgeShape;
  readonly showGroups?: boolean;
  readonly showColumnHeaders?: boolean;
  /** Shared sheet table graphics overrides (`null` clears to defaults). */
  readonly graphics?: SheetTableGraphics | null;
}

/** Options for creating a static, custom-rows schedule table (`source: { kind: "static" }`). */
export interface StaticTableSpec {
  readonly id?: string;
  readonly name: string;
  readonly columns: readonly {
    readonly key: string;
    readonly label: string;
    readonly align?: "left" | "center" | "right";
    readonly widthMm?: number;
  }[];
  readonly rows: readonly Readonly<Record<string, string | number | boolean | null>>[];
  readonly footerNotes?: readonly string[];
  readonly graphics?: SheetTableGraphics;
}

/** One static table cell value. */
export type StaticTableCell = string | number | boolean | null;
/** A static table row: its cells by column key. */
export type StaticTableRow = Readonly<Record<string, StaticTableCell>>;
/** Which existing row: its 0-based index in the stored rows, or cell values that pick exactly one row (`{ item: "Energy Code" }`). */
export type StaticTableRowRef = number | StaticTableRow;

/** Changes to a static table's rows (`documents.editStaticTable`). Targets are found in the rows as they stand before the edit. */
export interface EditStaticTableSpec {
  /** Change cells in existing rows; keys left out keep their value, `null` blanks a cell. */
  readonly update?: readonly { readonly row: StaticTableRowRef; readonly values: StaticTableRow }[];
  /** Rows to take out. */
  readonly remove?: readonly StaticTableRowRef[];
  /** Rows to add, at `at` (0-based, in the rows after updates and removals; absent: the end). */
  readonly add?: readonly StaticTableRow[];
  readonly at?: number;
  /** Every row, replacing the stored rows. Not with `update`, `remove` or `add`. */
  readonly rows?: readonly StaticTableRow[];
}

/** What `documents.editStaticTable` changed. */
export interface EditStaticTableResult {
  readonly viewId: string;
  readonly rows: number;
  readonly updated: number;
  readonly removed: number;
  readonly added: number;
}

/** Where to move a placed viewport: its new centre, or how far to move it (paper mm from the sheet's top-left, x right, y down). */
export type MoveViewportSpec = SheetPoint | { readonly by: { readonly x: Measure; readonly y: Measure } };

/** Options for placing a multi-column CSI specification / general notes sheet block (`table: { kind: "spec_sheet" }`) onto a sheet. */
export interface PlaceSpecSheetOptions {
  readonly id?: string;
  readonly title: string;
  readonly columns?: 2 | 3 | 4;
  readonly columnGapMm?: number;
  readonly maxHeightMm?: number;
  readonly widthMm?: number;
  readonly textSize?: Measure;
  readonly sections: readonly {
    readonly code?: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
  }[];
  readonly graphics?: SheetTableGraphics;
}

/** Options for placing a live, model-driven legend table (`table: { kind: "legend" }`) onto a sheet. */
export interface PlaceLegendOptions {
  readonly id?: string;
  readonly title?: string;
  /** Optional discipline id filter (e.g. `"plumbing"`, `"mechanical"`, `"electrical"`, `"civil"`, `"structure"`, `"architecture"`); omit for whole model. An unknown id matches nothing. */
  readonly discipline?: string;
  /** Include active routed system line styles & inline codes (`true`, `false`, or explicit list of system kinds/ids; default `true`). */
  readonly includeSystems?: boolean | readonly string[];
  /** Include run rise/drop/tee transition symbols (`true` auto-detects from active runs/fittings across pipes, ducts, and conduits; `false` hides; or pass an explicit subset of `["elbow_up", "elbow_down", "tee_up", "tee_down", "up_and_down"]`). */
  readonly includeRiseDrop?: boolean | readonly ("elbow_up" | "elbow_down" | "tee_up" | "tee_down" | "up_and_down")[];
  /** Line representation for rise/drop symbols (`"auto"` detects single-line vs double-line and round vs rectangular from model runs). */
  readonly riseDropDetail?: "auto" | "single_line" | "double_line";
  /** Include deduplicated placed part 2D symbols (default `true`). */
  readonly includeParts?: boolean;
  /** Optional allow-list of part categories / families / disciplines to include. */
  readonly includeCategories?: readonly string[];
  /** Optional deny-list of part categories / families / disciplines to exclude. */
  readonly excludeCategories?: readonly string[];
  /** Show live element counts in the legend (`QTY` column); default `false`. */
  readonly showQuantities?: boolean;
  /** How rows are grouped (`"section"` | `"category"` | `"system"` | `"none"`; default `"section"`). */
  readonly groupBy?: "section" | "category" | "system" | "none";
  /** Row sort order (`"name"` | `"mark"` | `"category"` | `"quantity"`; default `"name"`). */
  readonly sortBy?: "name" | "mark" | "category" | "quantity";
  /** Show extended descriptions / secondary metadata beneath each symbol name (default `false`). */
  readonly showDescriptions?: boolean;
  /** Horizontal separator style between legend rows (`"solid"` | `"hairline"` | `"none"`; default `"hairline"`). */
  readonly lineSeparator?: "solid" | "hairline" | "none";
  /** Number of vertical columns (`1` or `2`; default `1`). */
  readonly columns?: 1 | 2;
  /** Render system line-style swatches in pure monochrome black ink (default `true`). */
  readonly monochromeLines?: boolean;
  /** Optional shared sheet table graphics overrides (border, dividers, headerFill, zebraStripe, titleAlign, textSizeMm, maxWidthMm, columns, cellPaddingMm). */
  readonly graphics?: SheetTableGraphics;
  /** Optional text cap height (default 2.0 mm). */
  readonly textSize?: Measure;
}

/** Options for placing a live calculation table block (`block.calc`) onto a sheet. */
export interface PlaceCalcBlockOptions {
  readonly id?: string;
  /** Optional subject element or system id (e.g. `"sys-dcw"`, `"sys-gas"`). */
  readonly subjectId?: string;
  /** Table banner title shown on the sheet (e.g. `"IFGC GAS PIPE SIZING CALCULATION"`). */
  readonly title?: string;
  /** Optional fallback caption stored as `block.template`. */
  readonly caption?: string;
  /** Opt in to the template's built-in equation fallback table when no firm table is attached (e.g. IFGC 402.4). */
  readonly useBuiltinFallback?: boolean;
  /** Additional template-specific options passed through to `calc.options`. */
  readonly options?: Readonly<Record<string, unknown>>;
  /** Optional shared sheet table graphics overrides (border, dividers, headerFill, zebraStripe, titleAlign, textSizeMm, maxWidthMm, cellPaddingMm). */
  readonly graphics?: SheetTableGraphics;
  /** Optional text cap height (default 1.9 mm). */
  readonly textSize?: Measure;
}

export interface SheetLayoutItemBox {
  readonly id: string;
  readonly kind: "viewport" | "legend" | "calc" | "block" | "note";
  readonly label: string;
  /** Paper millimetres; `xMm`/`yMm` are the box's top-left corner, from the sheet's top-left corner (y down). */
  readonly box: { readonly xMm: number; readonly yMm: number; readonly widthMm: number; readonly heightMm: number };
}

/**
 * The size a view prints at (`documents.printedSize`), paper millimetres. A live diagram or a schedule prints at
 * its own size (`scale: null`): it isn't drawn to a scale, so no scale makes it smaller.
 */
export interface PrintedSize {
  readonly viewId: ElementId;
  readonly widthMm: number;
  readonly heightMm: number;
  /** The drawing scale it prints at (48 = 1/4" = 1'-0"); null for a live diagram or schedule (not to scale). */
  readonly scale: number | null;
  /** Where it prints when it is on a sheet: its viewport and printed frame (top-left from the sheet's top-left, y down); null when not placed. */
  readonly placed: {
    readonly viewportId: ElementId;
    readonly sheetId: ElementId;
    readonly box: { readonly xMm: number; readonly yMm: number; readonly widthMm: number; readonly heightMm: number };
  } | null;
}

export interface SheetLayoutInspection {
  readonly sheetId: string;
  readonly sheetNumber: string;
  readonly paper: { readonly widthMm: number; readonly heightMm: number };
  readonly drawingArea: { readonly xMm: number; readonly yMm: number; readonly widthMm: number; readonly heightMm: number };
  readonly items: readonly SheetLayoutItemBox[];
  readonly overlaps: readonly { readonly a: string; readonly b: string; readonly overlapAreaMm2: number }[];
  readonly outOfBounds: readonly { readonly id: string; readonly reason: string }[];
}

/** One view template in the model (`documents.viewTemplates`): what it controls and the views bound to it. */
export interface ViewTemplateSummary {
  readonly id: ElementId;
  readonly name: string;
  readonly description: string | null;
  /** View types it applies to; empty: any. */
  readonly viewTypes: readonly ViewType[];
  readonly locks: readonly ViewTemplateLockKey[];
  readonly sourceLibraryId: string | null;
  readonly boundViewIds: readonly ElementId[];
}

/** A view's effective settings after its view template (`documents.viewSettings`). `null`: not set. Heights in mm. */
export interface ViewSettingsReport {
  readonly id: ElementId;
  readonly name: string;
  readonly viewType: ViewType;
  readonly viewTemplateId: ElementId | null;
  readonly viewTemplateName: string | null;
  readonly lockedGroups: readonly ViewTemplateLockKey[];
  readonly level: string | null;
  readonly discipline: Discipline | null;
  readonly scale: number | null;
  readonly browserGroup: string | null;
  readonly sortOrder: number | null;
  /** Floor plans: the site aerial drawn under the linework (`setView({ siteImagery })`), or null when off. */
  readonly siteImagery: { readonly opacityPct: number; readonly halftone: boolean } | null;
  readonly viewRange: {
    readonly viewTopRef: ViewTopRef | null;
    readonly viewTopMm: number | null;
    readonly cutHeightMm: number | null;
    readonly viewBottomMm: number | null;
    readonly viewDepthMm: number | null;
    readonly showFloorUnderlay: boolean;
    readonly effectiveLowMm: number | null;
    readonly effectiveHighMm: number | null;
    readonly autoTopDescription: string | null;
  };
  readonly detailLevel: DetailLevel | null;
  readonly visualStyle: VisualStyle | null;
  readonly offsetStackedRuns: boolean;
  readonly stackedRunSpacingMm: number;
  readonly stackedRunCallout: boolean;
  readonly hiddenCategories: readonly ViewCategory[];
  readonly hiddenElementIds: readonly string[];
  readonly categoryOverrides: CategoryOverrides;
}

/** One standard general-notes set (`documents.listStandardNoteSets`). */
export type StandardNoteSetSummary = ReturnType<typeof listStandardNoteSets>[number];

export interface ExportModelSpec {
  /** Registered export format id: `"glb"` (glTF 2.0 binary, default), `"obj"` (Wavefront OBJ), `"stl"` (Binary STL), `"ifc"` (IFC 4.3, the whole model; `metadata.skipped` lists what it left out and why), `"dwg"` (AutoCAD DWG), `"dxf"` (AutoCAD DXF), `"pdf"` (sheet review), or `"<pack>.<name>"`. */
  readonly format?: string;
  /** What to export: `"model"` (default), `{ level: "<id or name>" }`, `{ elements: ["<id, type, or mark>", ...] }`, `{ view: "<id or name>" }` (2D CAD DWG/DXF), or `{ sheet: "<id or number>" }` (paper-space DWG/DXF or a review PDF), or an ordered list of sheet ids or numbers in `{ sheets }` (one review PDF). */
  readonly scope?: "model" | { readonly level: string } | { readonly elements: readonly string[] } | { readonly view: string } | { readonly sheet: string } | { readonly sheets: readonly string[] };
  /** Human-readable label shown in the tool response. */
  readonly label?: string;
  /** Optional download file name (extension appended if omitted). */
  readonly fileName?: string;
  /** Geometry detail level for 3D mesh/CAD exports (default `"fine"` for mesh, `"medium"` for CAD). */
  readonly detail?: "fine" | "medium" | "coarse";
  /** Shift horizontal center to `(0, 0)` with base at `z = 0` (defaults to `true` for a single element or part type, `false` for multi-element/model). */
  readonly centerAtOrigin?: boolean;
  /** Linear unit for OBJ/STL/DWG/DXF exports (`"m"` | `"mm"` | `"in"` | `"ft"`). GLB always uses metres per glTF 2.0. */
  readonly unit?: "m" | "mm" | "in" | "ft";
  /** Up-axis for OBJ exports (`"y"` default for SketchUp/Blender/glTF, or `"z"` for CAD). */
  readonly upAxis?: "y" | "z";
  /** AutoCAD release version for DWG/DXF exports (`"AC1015"` R2000 | `"AC1018"` R2004 default | `"AC1024"` R2010 | `"AC1032"` R2018). */
  readonly version?: "AC1015" | "AC1018" | "AC1024" | "AC1032";
  /** CAD export mode for model/level/elements scopes: `"3d"` (default) or `"2d"` (flat XY plan projection). */
  readonly mode?: "3d" | "2d";
}

/** Where a linked CAD (`.dwg` / `.dxf`) or scaled vector PDF underlay sits in 3D model space. */
export type CadUnderlayHostSpec =
  | { readonly kind: "level"; readonly level: string; readonly elevationOffset?: Measure }
  | { readonly kind: "reference_plane"; readonly referencePlane: string; readonly baseElevation?: Measure }
  | { readonly kind: "view_plane"; readonly view: string; readonly baseElevation?: Measure }
  | {
      readonly kind: "plane";
      readonly origin: { readonly x: Measure; readonly y: Measure; readonly z: Measure };
      readonly uAxis: { readonly x: number; readonly y: number; readonly z: number };
      readonly vAxis: { readonly x: number; readonly y: number; readonly z: number };
      readonly label?: string;
    };

/** Ergonomic vector input accepted by `documents.linkCad` alongside compact `UnderlayVectorData`. */
export interface LinkCadVectorInput {
  readonly layers: readonly { readonly name: string; readonly color?: string; readonly visible?: boolean }[];
  readonly segments: readonly { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly layer?: string }[];
  readonly texts?: readonly { readonly x: number; readonly y: number; readonly text: string; readonly height?: number; readonly rotationDeg?: number; readonly layer?: string }[];
  readonly unit?: CadUnit;
}

export interface ReloadCadSpec {
  readonly expectedDigest: string;
  readonly modelFileId: string;
  readonly name: string;
  readonly format: "dwg" | "dxf" | "pdf";
  readonly page?: number;
  readonly sourceFileDigest: string;
  readonly vectors: UnderlayVectorData;
}

export interface LinkCadUnderlaySpec {
  /** Opaque uploaded file id. Never pass a signed URL. */
  readonly modelFileId?: string;
  /** Optional explicit underlay element id (deterministic `ctx.id(...)` used when omitted). */
  readonly id?: string;
  /** Display name (usually the file name, e.g. `"A-101_Arch_Background.dwg"`). */
  readonly name: string;
  /** File format (`"dwg"` | `"dxf"` | `"pdf"`). Default: `"dwg"`. */
  readonly format?: "dwg" | "dxf" | "pdf";
  /** Optional source reference/path/URI stored on the underlay record. */
  readonly ref?: string;
  /** SHA-256 (sha256:<hex>) of the exact original bytes, from the reader that supplied the vectors. */
  readonly sourceFileDigest?: string;
  /** Optional PDF page number (1-indexed, for `"pdf"`). */
  readonly page?: number;
  /** 3D host plane: a level, a reference plane, a section/elevation view plane, or an explicit 3D plane. */
  readonly host: CadUnderlayHostSpec;
  /** Extracted CAD/PDF vector linework + layers (`UnderlayVectorData` or object segments). */
  readonly vectors: UnderlayVectorData | LinkCadVectorInput;
  /** Linear CAD drawing unit (`"in"` | `"ft"` | `"mm"` | `"m"` | `"cm"`), or paper drawing scale (`"1/8\" = 1'-0\""` / `"1:100"`). Default: `cadUnit: "in"`. */
  readonly cadUnit?: CadUnit;
  /** Paper drawing scale for scaled vector PDFs (e.g. `"1/8\" = 1'-0\""` or `"1:100"`). Overrides `cadUnit` when supplied. */
  readonly paperScale?: string;
  /** Optional 2D origin offset in host-plane coordinates (`u`, `v`) where source `(0, 0)` lands. */
  readonly modelAt?: { readonly x: Measure; readonly y: Measure };
  /** Rotation in the host plane (degrees counter-clockwise). */
  readonly rotationDeg?: number;
  /** Bind this underlay to one specific view id/name only (Revit "Current view only"). Omitted = visible in 3D and all matching views. */
  readonly viewOnly?: string;
  /** Draw behind model elements (`"background"`, default) or over them (`"foreground"`). */
  readonly displayMode?: UnderlayDisplayMode;
  /** Layer color presentation: `"preserve"` (CAD colors), `"halftone"` (screened background), or `"monochrome"`. */
  readonly colorMode?: UnderlayColorMode;
  /** CAD layer names to switch off initially. */
  readonly hiddenLayers?: readonly string[];
  /** Opacity percentage `10..100` (default `55`). */
  readonly opacityPct?: number;
  /** Lock position after linking (default `true`). */
  readonly locked?: boolean;
}

export interface EditCadUnderlayPatch {
  /** Re-host onto another level, reference plane, section/elevation view plane, or 3D plane. */
  readonly host?: CadUnderlayHostSpec;
  /** Bind to one view id/name, or `null` to show across 3D and all matching views. */
  readonly viewOnly?: string | null;
  readonly displayMode?: UnderlayDisplayMode;
  readonly colorMode?: UnderlayColorMode;
  readonly hiddenLayers?: readonly string[];
  readonly visible?: boolean;
  readonly opacityPct?: number;
  readonly locked?: boolean;
  readonly modelAt?: { readonly x: Measure; readonly y: Measure };
  readonly rotationDeg?: number;
}

export interface UnderlaySummary {
  readonly modelFileId?: string;
  readonly page?: number;
  readonly id: string;
  readonly name: string;
  readonly format: DrawingUnderlay["source"]["format"];
  /** Original file SHA-256, if recorded at intake. */
  readonly sourceFileDigest?: string;
  readonly hostKind: "level" | "reference_plane" | "view_plane" | "plane";
  /** Level used for plan tracing. A custom or vertical plane has no host level. */
  readonly hostLevelId: string | null;
  readonly hostLabel: string;
  readonly orientation: "horizontal" | "vertical" | "oblique" | null;
  readonly calibrated: boolean;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly opacityPct: number;
  readonly displayMode: UnderlayDisplayMode;
  readonly colorMode: UnderlayColorMode;
  readonly viewOnlyId: string | null;
  readonly layers: readonly string[];
  readonly hiddenLayers: readonly string[];
  readonly segmentCount: number;
  readonly textCount: number;
  /** External drawings declared by the primary CAD file. Their bytes were not opened. */
  readonly externalDrawingCount?: number;
}

/** `ViewChanges.siteImagery` as the stored `ViewProps.siteImagery` patch (`null` switches it off). */
function viewSiteImageryPatch(v: NonNullable<ViewChanges["siteImagery"]> | null): { show: boolean; opacityPct?: number; halftone?: boolean } | null {
  if (v === null || v === false) return null;
  if (v === true) return { show: true };
  if (v.opacityPct !== undefined && (!Number.isFinite(v.opacityPct) || v.opacityPct < 10 || v.opacityPct > 100)) {
    throw new ScriptRunError(`documents.setView: siteImagery.opacityPct must be 10–100 (got ${v.opacityPct}).`);
  }
  return { show: true, ...(v.opacityPct !== undefined ? { opacityPct: v.opacityPct } : {}), ...(v.halftone !== undefined ? { halftone: v.halftone } : {}) };
}

/** Proposed source-reviewed metadata and an optional fresh native publication draft. */
export interface PublicationMetadataInput {
  readonly claims: readonly PublicationClaim[];
  readonly draft?: PublicationDraft;
}

export type PublicationMetadataReview = ReturnType<typeof preparePublicationReview>["report"];

function publicationReview(ctx: ScriptContext, input: PublicationMetadataInput) {
  const slice = sliceOf(ctx);
  if (!slice || (!slice.complete && !slice.reads.kinds?.includes("organization"))) {
    throw new ScriptRunError('Read the "organization" kind to review existing publication evidence.');
  }
  return onWorking(ctx, "documents.previewPublicationMetadata", (model) => preparePublicationReview(model, input));
}

export type { ComponentCatalog, ComponentRatingQuery, ComponentRatingReview, PinnedComponentCatalog } from "@permitzip/bim-kernel";

/** How a plan prints its grid heads, as `documents.gridHeads` takes it. */
export interface GridHeadsSpec {
  /** Jog overlapping heads on their own (the default on new plans). `false` disables automatic jogging without clearing manual placements. */
  readonly auto?: boolean;
  /** Put heads where you want them: the grid (its id or its name), the end ("start" or "end" of the grid line) and the sideways offset from the line in paper millimetres (positive turns left of the way out). Other heads stay as they were. */
  readonly place?: readonly { readonly grid: string; readonly end: "start" | "end"; readonly offset: Measure }[];
  /** Hand a head back to automatic jogging: the grids (ids or names) whose placed heads are cleared, or "all". */
  readonly clear?: readonly string[] | "all";
}

/** A framing plan's structural annotation, as `documents.structuralAnnotation` takes it. */
export interface StructuralAnnotationSpec {
  readonly notation?: "compact" | "legacy";
  readonly references?: readonly {
    readonly id: string;
    /** Where the marker sits on the plan. */
    readonly at: { readonly x: Measure; readonly y: Measure };
    /** The datum: a level's id with an optional offset from its floor... */
    readonly level?: string;
    readonly offset?: Measure;
    /** ...or one stated elevation. */
    readonly elevation?: Measure;
    /** The part of the plan it governs; absent: the whole plan. */
    readonly region?: { readonly min: { readonly x: Measure; readonly y: Measure }; readonly max: { readonly x: Measure; readonly y: Measure } };
    readonly label?: string;
  }[];
}

function requireConflictQuestions(ctx: ScriptContext): void {
  const slice = sliceOf(ctx);
  if (!slice || !sliceHoldsAll(slice, QUESTION_KIND)) {
    throw new ScriptReadError('Include "question" in reads.kinds to list existing conflicts, detect duplicates and assign question numbers.');
  }
}

export const documents = {
  /** Measure the drawn plan outlines named in a typed brief on this script's authorized slice. */
  measureDesignOption(ctx: ScriptContext, brief: DesignOptionBrief): DesignOptionEvidence {
    const records = Object.fromEntries(designOptionSelectedIds(brief).map((id) => [id, ctx.model.find(id)]));
    return measureDesignOption(brief, records);
  },
  /** Stage a same-scale comparison sheet from two supplied reports and their brief. */
  drawDesignOptionPair(ctx: ScriptContext, input: { readonly brief: DesignOptionBrief; readonly base: DesignOptionEvidence;
    readonly left: DesignOptionEvidence; readonly right: DesignOptionEvidence; readonly titles: readonly [string, string]; readonly number: string }): string | null {
    const layout = layoutDesignOptionPair(input.brief, input.base, input.left, input.right);
    if (layout.status !== "laid_out") {
      ctx.report("Design comparison not drawn", layout.reason);
      return null;
    }
    const sheetId = ctx.id("design-option-pair");
    for (const step of designOptionPairSheetCommands(layout, { sheetId, titles: input.titles, number: input.number })) ctx.edit(step);
    return sheetId;
  },
  /**
   * Preview exact-audience dates without changing the model or sending anything.
   * Business-day rules need explicit weekends, holidays and coverage. Missing
   * events remain pending, and an estimated window never becomes a deadline.
   */
  reviewAudienceDates(input: AudienceCalendarInput): AudienceCalendarReview {
    return reviewAudienceDates(input);
  },
  ...projectIntake,
  /** Preview a positive list against the working copy. Does not pin, print, approve or issue the model. */
  issueVariantPlan(ctx: ScriptContext, selection: IssueVariantSelection): IssueVariantPlan {
    return onWorking(ctx, "documents.issueVariantPlan", (model) => projectIssueVariant(model, selection).plan);
  },

  /** Preview a sourced registry and the values permitted on a fresh draft, without saving anything. */
  previewPublicationMetadata(ctx: ScriptContext, input: PublicationMetadataInput): PublicationMetadataReview {
    return publicationReview(ctx, input).report;
  },
  /** Stage registry evidence and an optional new draft for ordinary model approval. Never updates an issued set. */
  stagePublicationMetadata(ctx: ScriptContext, input: PublicationMetadataInput, digest: string): { readonly draftId?: string } {
    const prepared = publicationReview(ctx, input);
    if (prepared.report.digest !== digest) throw new ScriptRunError("Review the current publication metadata again and use its exact digest.");
    const draft = prepared.report.draft;
    ctx.edit({ type: "set_project_publication", claims: [...prepared.claims], reviewDigest: digest,
      expectedRevision: prepared.report.baseRevision,
      ...(draft ? { draft: { number: draft.number, name: draft.name } } : {}),
    });
    if (!draft) return {};
    const draftId = ctx.id("publication-draft");
    ctx.edit({ type: "create_sheet", sheetId: draftId, number: draft.number, name: draft.name, discipline: "general",
      fields: { ...draft.fields, issue_purpose: "DRAFT / NOT ISSUED" },
    });
    return { draftId };
  },
  /** Uses the existing draft sheet fields; never sets names, approvals or seal statements. */
  bindReviewedTitleBlock(ctx: ScriptContext, sheetId: string, profile: ReviewedTitleProfile): void {
    ctx.model.get(sheetId);
    const fields = onWorking(ctx, "documents.bindReviewedTitleBlock", (model) => {
      const sheet = model.elements[sheetId];
      if (sheet?.kind !== "sheet" || sheet.deleted) throw new ScriptRunError("Choose a live, unissued draft sheet.");
      return reviewedDraftTitleFields(sheet, profile);
    });
    ctx.edit({ type: "set_sheet_properties", sheetId, fields });
  },

  /** Read-only checks on supplied observations. This cannot attest an original PDF or verify a signature. */
  reviewTitleBlock(profile: ReviewedTitleProfile, discipline: string, observations: readonly TitleFieldObservation[]) {
    return { ...reviewTitleBlockFields(profile, discipline, observations), evidenceOrigin: "supplied_observations_only" as const };
  },
  /**
   * Print Proof: check one sheet against the model that printed it. Labels that collide (estimated text boxes),
   * space labels printed outside their outline, printed values that disagree with the model, lengths a metric
   * model still prints in feet and inches, `title_block_overflow` (a title block value too long for its slot even
   * wrapped and shrunk to 1.8 mm text, so it prints cut short with "…"; a value that wrapped or shrank to fit is not
   * a finding) and `viewport_overhang` (a viewport whose printed frame runs past the drawing area, inside the border
   * and left of the title block: the same rule and words as the warning an edit gets, and as
   * `documents.inspectSheetLayout`'s `outOfBounds`) and `viewport_overlap` (two viewports whose printed frames
   * overlap, a schedule's frame taking in its group and grand totals and footer notes). `note_overhang` flags sheet
   * notes printing across the border or into the title strip. `labelsOnly` skips these layout checks.
   * `printHash` names the sheet's native drawing as it prints now (not the model revision, nor linked backgrounds).
   * Read-only; needs `reads: { all: true }`. `sheet` is a sheet id, number or title.
   */
  proofSheet(ctx: ScriptContext, sheet: string, spec: ProofSheetSpec = {}): ProofSheetReport {
    return onCompleteWorking(ctx, "documents.proofSheet", (model) => {
      const r = kernelSheetProof(model, sheetIdIn(model, sheet), {
        ...(spec.projectName !== undefined ? { projectName: spec.projectName } : {}),
        ...(spec.labelsOnly !== undefined ? { labelsOnly: spec.labelsOnly } : {}),
      });
      const max = Math.max(1, Math.min(500, Math.round(spec.maxFindings ?? 50)));
      const kinds = spec.kinds && new Set(spec.kinds);
      const details = kinds ? r.findings.filter((f) => kinds.has(f.kind)) : r.findings;
      return { ...r, findings: details.slice(0, max), totalFindings: r.findings.length, printHash: sheetPrintHash(model, r.sheetId, spec.projectName) };
    });
  },

  /** Merge one reviewed batch into the preceding page register. Unreviewed pages carry forward. */
  pageRevisionSet(previous: readonly PageProof[], reviewed: readonly PageProof[]): PageRevisionSet {
    const index = (pages: readonly PageProof[]) => {
      if (!Array.isArray(pages)) throw new ScriptRunError("Supply an array of proofs for each batch.");
      const byNumber = new Map<string, PageProof>();
      for (const page of pages) {
        const { sheetNumber: number, sheetId, printHash } = page ?? {};
        const sheetNumber = typeof number === "string" ? number.trim() : "";
        if (!sheetNumber || typeof sheetId !== "string" || !sheetId.trim() || typeof printHash !== "string" || !parseContentDigest(printHash)) {
          throw new ScriptRunError("Supply the sheet number, id and complete content digest for each proof.");
        }
        const key = sheetNumber.toLowerCase();
        if (byNumber.has(key)) throw new ScriptRunError("Two proofs in one batch have sheet number " + sheetNumber + ".");
        byNumber.set(key, { sheetNumber, sheetId, printHash });
      }
      return byNumber;
    };
    const register = index(previous);
    const batch = index(reviewed);
    const added: string[] = [], changed: string[] = [], unchanged: string[] = [], notReviewed: string[] = [];
    for (const [k, old] of register) if (!batch.has(k)) notReviewed.push(old.sheetNumber);
    for (const [k, page] of batch) {
      const old = register.get(k);
      if (!old) added.push(page.sheetNumber);
      else if (old.printHash === page.printHash) unchanged.push(page.sheetNumber);
      else changed.push(page.sheetNumber);
      register.set(k, page);
    }
    return { latest: [...register.values()], added, changed, unchanged, notReviewed };
  },

  /** Review declared mount witnesses and copy/link alias conflicts without reading or changing source files. */
  reviewSourceIntake(input: SourceIntakeInput): SourceIntakeReview {
    return reviewSourceIntake(input);
  },
  ...projectTemplates,
  /** Preview supplied observations. Only the local host inspects and stages exact files. */
  reviewAudienceIssue(audience: IssueAudience, rules: readonly AudienceRule[], included: readonly AudienceEvidence[]) {
    return { ...assessAudienceIssue(audience, rules, included), evidenceOrigin: "supplied_observations_only" as const };
  },

  /** Check already supplied evidence. This does not read a PDF or claim a native render. */
  reviewExternalPlot(expected: ExternalPlotExpectation, evidence: ExternalPlotEvidence) {
    return { ...assessExternalPlot(expected, evidence), evidenceOrigin: "supplied_measurements_only" as const };
  },

  componentCatalogDigest,
  /** Report exact measured points and their declared tested extent without interpolation. */
  reviewComponentRatings(catalog: PinnedComponentCatalog, request: ComponentRatingQuery) {
    return reviewComponentRatings(structuredClone(catalog), structuredClone(request));
  },
  /** Creates the standard takeoff schedule, with the editor's quantity-only handoff. */
  takeoffSchedule(ctx: ScriptContext, input: { readonly name?: string; readonly id?: string } = {}): string {
    const viewId = input.id ?? ctx.id("takeoff");
    const definition = onWorking(ctx, "documents.takeoffSchedule", () => takeoffScheduleDefinition(input.name));
    ctx.edit({ type: "create_view", viewId, name: definition.name, viewType: "schedule", props: { scheduleV2: definition } });
    return viewId;
  },
  /** Records source geometry from a calibrated, pinned PDF. It stays pending until reviewed. */
  recordReferenceMeasurement(ctx: ScriptContext, input: Omit<Extract<Command, { type: "record_reference_measurement" }>, "type" | "measurementId"> & { readonly measurementId?: string }): string {
    const measurementId = input.measurementId ?? ctx.id("measurement");
    ctx.edit({ ...input, type: "record_reference_measurement", measurementId });
    return measurementId;
  },
  /** Reviews a measurement. Accept only with the current source digest verified by the host. */
  reviewReferenceMeasurement(ctx: ScriptContext, input: Omit<Extract<Command, { type: "review_reference_measurement" }>, "type">): void {
    ctx.edit({ ...input, type: "review_reference_measurement" });
  },
  /** Show the declared checklist, not a permission to issue. Scripts cannot supply verified approvals. */
  deliverableMatrix(ctx: ScriptContext, template: DeliverableTemplate, evidence: DeliverableEvidence = {}): DeliverableMatrix {
    return onWorking(ctx, "documents.deliverableMatrix", (model) => buildDeliverableMatrix(model, template, evidence));
  },
  /** Read public evidence pins for one fact from the saved model. This does not select or approve a baseline. */
  designFactEvidence(ctx: ScriptContext, fact: DesignFactKey): readonly DesignFactPin[] {
    const slice = sliceOf(ctx);
    // Check declared scope. A list of IDs may cover a small snapshot by coincidence.
    if (!slice || !sliceHoldsAll({ reads: slice.reads }, "determination")) {
      throw new ScriptReadError('Include "determination" in reads.kinds to read the saved facts.');
    }
    return savedDesignFactEvidence(sliceAsModel(slice), fact);
  },

  /** Explain what blocks each phase, without changing, issuing or sharing a model. */
  phaseReadiness(ctx: ScriptContext, args: { readonly template: DeliverableTemplate; readonly plan: PhaseReadinessPlan;
    readonly deliveries?: DeliverableEvidence; readonly readiness?: PhaseReadinessEvidence }): PhaseReadinessReport {
    return onWorking(ctx, "documents.phaseReadiness", (model) => buildPhaseReadiness(
      buildDeliverableMatrix(model, args.template, args.deliveries), args.plan, args.readiness,
    ));
  },

  /** Reuse one exact issued sheet in a review matrix without interpreting issue metadata as a signature. */
  issuedDeliverableReceipt: issuedSheetDeliverableReceipt,
  /** Compare fixed native equipment against two named technical-room plans. This is measured plan evidence, not approval. */
  technicalRoomFit(ctx: ScriptContext, input: TechnicalRoomFitSpec) {
    ctx.model.get(input.equipmentId);
    for (const id of input.drawingBasisIds) ctx.model.get(id);
    return onWorking(ctx, "documents.technicalRoomFit", (model) => technicalRoomFitSchedule(model, structuredClone(input)));
  },

  /** Pure validated builder/normalizer for graphic or firm `TitleBlockDefinition` rows (accepts typed `Measure` or mm), ready for `documents.sheet` / `documents.setSheet`. */
  titleBlockDefinition(spec: TitleBlockDefinitionSpec): TitleBlockDefinition {
    return buildTitleBlockDefinition(spec);
  },
  /** Visible title block guides in paper mm. Hidden sheets have no snap targets. */
  alignmentGuides(ctx: ScriptContext, sheet: string): AlignmentGrid | null {
    return onWorking(ctx, "documents.alignmentGuides", model => sheetAlignmentGuides(sheetIn(model, sheet)));
  },
  /** A new sheet; returns its id. */
  sheet(ctx: ScriptContext, spec: SheetSpec): string {
    nameFits("Sheet name", spec.name, SHEET_NAME_MAX_CHARS);
    nameFits("Sheet number", spec.number, SHEET_NUMBER_MAX_CHARS);
    const sheetId = spec.id ?? ctx.id("sheet");
    const titleBlockRow = spec.titleBlockRow ? normalizeSheetTitleBlockRow(spec.titleBlockRow) : undefined;
    ctx.edit({
      type: "create_sheet",
      sheetId,
      number: spec.number,
      name: spec.name,
      ...(spec.showAlignmentGuides !== undefined ? { showAlignmentGuides: spec.showAlignmentGuides } : {}),
      ...(spec.titleBlock ? { titleBlock: spec.titleBlock } : {}),
      ...(titleBlockRow ? { titleBlockRow } : {}),
      ...(spec.fields ? { fields: spec.fields } : {}),
      ...(spec.discipline !== undefined ? { discipline: spec.discipline } : {}),
      ...(spec.group !== undefined ? { group: spec.group } : {}),
      ...(spec.sortOrder !== undefined ? { sortOrder: spec.sortOrder } : {}),
    });
    return sheetId;
  },
  /** Changes a sheet's number, name, title block, custom titleBlockRow, fields, or sidebar discipline/group/sortOrder. Omit a field to leave it; null clears titleBlockRow, discipline, group, or sort order. */
  setSheet(ctx: ScriptContext, sheetId: string, changes: SetSheetSpec): void {
    const titleBlockRow =
      changes.titleBlockRow === undefined
        ? undefined
        : changes.titleBlockRow === null
          ? null
          : normalizeSheetTitleBlockRow(changes.titleBlockRow);
    ctx.edit({
      type: "set_sheet_properties",
      sheetId,
      ...(changes.number !== undefined ? { number: changes.number } : {}),
      ...(changes.name !== undefined ? { name: changes.name } : {}),
      ...(changes.showAlignmentGuides !== undefined ? { showAlignmentGuides: changes.showAlignmentGuides } : {}),
      ...(changes.titleBlock !== undefined ? { titleBlock: changes.titleBlock } : {}),
      ...(titleBlockRow !== undefined ? { titleBlockRow } : {}),
      ...(changes.fields !== undefined ? { fields: changes.fields } : {}),
      ...(changes.fieldReplace !== undefined ? { fieldReplace: changes.fieldReplace } : {}),
      ...(changes.revisions !== undefined ? { revisions: changes.revisions } : {}),
      ...(changes.revisionPatch !== undefined ? { revisionPatch: changes.revisionPatch } : {}),
      ...(changes.discipline !== undefined ? { discipline: changes.discipline } : {}),
      ...(changes.group !== undefined ? { group: changes.group } : {}),
      ...(changes.sortOrder !== undefined ? { sortOrder: changes.sortOrder } : {}),
    });
  },
  /** Normalized metadata for one sheet (by id, number, or title), reading `sheet.props` cleanly. */
  inspectSheet(ctx: ScriptContext, sheetRef: string): SheetSummary {
    return onWorking(ctx, "documents.inspectSheet", (model) => sheetSummaryOf(model, sheetIn(model, sheetRef)));
  },
  /** Report order honors explicit ranks first. Choose number order to match the sheet browser and printed set. */
  sheets(ctx: ScriptContext, options?: { readonly order: "report" | "number" }): readonly SheetSummary[] {
    return onWorking(ctx, "documents.sheets", (model) =>
      elementsOfKind(model.elements, "sheet")
        .filter((s) => !s.deleted)
        .map((s) => sheetSummaryOf(model, s))
        .sort(options?.order === "number" ? compareSheetNumbers : compareSheetReportOrder),
    );
  },
  /**
   * A framing plan's structural annotation (`view.props.structuralAnnotation`): `notation` "compact" prints each steel
   * beam's compact key (section, studs, camber, each end's reaction, the offset from the reference TOS, a typed grade
   * note) and each steel column's compact annotation; "legacy" keeps the older labels. `references` are the reference
   * top-of-steel elevations the offsets are measured from: each has an `id`, a marker position `at`, a datum (a `level`
   * id with an optional `offset`, or one stated `elevation`), an optional `region` of the plan it governs and a `label`.
   * Replaces the view's record whole, so give every reference you want kept. Offsets are never stored: they are worked
   * out from each beam's actual top of steel and the reference that applies to it.
   */
  structuralAnnotation(ctx: ScriptContext, viewId: string, spec: StructuralAnnotationSpec): void {
    const view = ctx.model.find(viewId);
    if (!view || view.kind !== "view") throw new ScriptRunError(`documents.structuralAnnotation: ${viewId} isn't a view in this model.`);
    const references = (spec.references ?? []).map((r) => {
      const datum = r.level !== undefined ? { levelId: r.level, ...(r.offset !== undefined ? { offsetMm: mm(r.offset, `Reference ${r.id} offset`) } : {}) } : r.elevation !== undefined ? { elevationMm: mm(r.elevation, `Reference ${r.id} elevation`) } : null;
      if (!datum) throw new ScriptRunError(`documents.structuralAnnotation: reference ${r.id} needs a level (with an optional offset) or an elevation.`);
      if ("levelId" in datum) {
        const level = ctx.model.find(datum.levelId);
        if (!level || level.kind !== "level") throw new ScriptRunError(`documents.structuralAnnotation: reference ${r.id}: ${datum.levelId} isn't a level in this model.`);
      }
      return {
        id: r.id,
        at: { x: mm(r.at.x, `Reference ${r.id} x`), y: mm(r.at.y, `Reference ${r.id} y`) },
        ...datum,
        ...(r.region ? { region: { minX: mm(r.region.min.x, "Region min x"), minY: mm(r.region.min.y, "Region min y"), maxX: mm(r.region.max.x, "Region max x"), maxY: mm(r.region.max.y, "Region max y") } } : {}),
        ...(r.label !== undefined ? { label: r.label } : {}),
      };
    });
    const record = { ...(spec.notation ? { notation: spec.notation } : {}), ...(spec.references ? { references } : {}) };
    if (Object.keys(record).length === 0) throw new ScriptRunError("documents.structuralAnnotation: give a notation, references, or both.");
    ctx.edit({ type: "set_view_properties", viewId, props: { structuralAnnotation: record } } as never);
  },
  /**
   * How a plan prints its grid heads (`view.props.gridHeads`). New plans jog overlapping bubbles apart in the
   * drawing only: the grid lines, names and dimensions never move. `place` puts a head where you want it (a sideways
   * offset from its line in paper mm) and the automatic layout then leaves it alone; `clear` hands heads back to the
   * paired offset or automatic layout. `auto: false` disables automatic jogging without clearing manual placements. Offsets are paper millimetres, so they hold when the scale changes.
   */
  gridHeads(ctx: ScriptContext, viewId: string, spec: GridHeadsSpec): void {
    const { view, grids } = onWorking(ctx, "documents.gridHeads", (model) => ({
      view: model.elements[viewId],
      grids: elementsOfKind(model.elements, "grid"),
    }));
    if (!view || view.kind !== "view" || view.deleted) throw new ScriptRunError(`documents.gridHeads: ${viewId} isn't a view the script reads. Give its id and include views in reads.kinds.`);
    if (view.viewType !== "floor_plan" && view.viewType !== "ceiling_plan") throw new ScriptRunError("documents.gridHeads: choose a floor or ceiling plan.");
    const find = (name: string): string => {
      const direct = grids.find((g) => g.id === name);
      if (direct) return direct.id;
      const hits = grids.filter((g) => g.label === name);
      if (!hits[0]) throw new ScriptRunError(`documents.gridHeads: no grid named ${name} in what the script reads. Include grids in reads.kinds.`);
      if (hits.length > 1) throw new ScriptRunError(`documents.gridHeads: ${hits.length} grids are named ${name}. Give the grid's id instead (${hits.map((g) => g.id).join(", ")}).`);
      return hits[0].id;
    };
    const current = view.props?.gridHeads;
    const manual: Record<string, { a?: number; b?: number }> = {};
    for (const [id, o] of Object.entries(current?.manual ?? {})) manual[id] = { ...o };
    if (spec.clear === "all") for (const id of Object.keys(manual)) delete manual[id];
    else for (const name of spec.clear ?? []) delete manual[find(name)];
    for (const p of spec.place ?? []) {
      if (p.end !== "start" && p.end !== "end") throw new ScriptRunError("documents.gridHeads: choose start or end.");
      const offset = mm(p.offset, "Grid head paper offset");
      if (!Number.isFinite(offset) || Math.abs(offset) > GRID_HEAD_MAX_LATERAL_MM) throw new ScriptRunError(`documents.gridHeads: the offset for ${p.grid} must be within ${GRID_HEAD_MAX_LATERAL_MM} paper mm of its line.`);
      const id = find(p.grid);
      manual[id] = { ...manual[id], [p.end === "start" ? "a" : "b"]: offset };
    }
    const auto = spec.auto ?? current?.auto ?? false;
    ctx.edit({ type: "set_view_properties", viewId, props: { gridHeads: gridHeadSettings(auto, manual) } });
  },
  /** A floor plan of one level; returns the view's id. */
  planView(ctx: ScriptContext, spec: PlanViewSpec): string {
    return view(ctx, "floor_plan", spec);
  },
  /** The authored elements a saved plan's drawing can pick at a model point, best first. Never writes or queries linked models. */
  planPicks(ctx: ScriptContext, spec: { readonly view: string; readonly at: { readonly x: Measure; readonly y: Measure }; readonly tolerance?: Measure }): readonly { readonly id: string; readonly kind: BimElement["kind"] }[] {
    if (sliceOf(ctx)?.complete !== true) throw new ScriptRunError("Reading the full plan pick stack needs all model elements and connections. Include the kinds listed by the model summary before running this check.");
    return onWorking(ctx, "documents.planPicks", (model) => {
      const selected = model.elements[spec.view];
      if (selected?.kind !== "view" || (selected.viewType !== "floor_plan" && selected.viewType !== "ceiling_plan") || selected.deleted) {
        throw new ScriptRunError("Give the id of a saved floor plan or reflected ceiling plan.");
      }
      const index = buildViewPickIndex(model, selected);
      const { u: x, v: y } = index.mapping.toDrawing({ x: mm(spec.at.x, "Pick x"), y: mm(spec.at.y, "Pick y"), z: 0 });
      if (x < index.window.min.x || x > index.window.max.x || y < index.window.min.y || y > index.window.max.y) return [];
      const tolerance = spec.tolerance ? mm(spec.tolerance, "Pick tolerance") : 0;
      if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 1000) throw new ScriptRunError("Pick tolerance must be between 0 and 1000 mm.");
      return pickAt(index, { x, y }, tolerance).flatMap((id) => {
        const el = model.elements[id];
        return el ? [{ id, kind: el.kind }] : [];
      });
    });
  },
  /** A reflected ceiling plan of one level; returns the view's id. */
  ceilingView(ctx: ScriptContext, spec: CeilingViewSpec): string {
    return view(ctx, "ceiling_plan", spec);
  },
  /** A vertical building section cut across the model; its live section mark prints on overlapping plans. Returns the view's id. */
  sectionView(ctx: ScriptContext, spec: VerticalViewSpec): string {
    return verticalView(ctx, "section", spec);
  },
  /** An interior or exterior elevation looking from `from..to`; its live elevation marker prints on overlapping plans. Returns the view's id. */
  elevationView(ctx: ScriptContext, spec: VerticalViewSpec): string {
    return verticalView(ctx, "elevation", spec);
  },
  /** A 2D CAD drafting detail view (default scale 16 = 3/4" = 1'-0"). Alias for `drafting.view`. Returns the view's id. */
  detailView(ctx: ScriptContext, spec: DetailViewSpec): string {
    return drafting.view(ctx, spec);
  },
  /** A station-elevation profile view with differential horizontal and vertical scales (e.g. `horizontalScale: 600, verticalScale: 60` for `1" = 50' H, 1" = 5' V`). Returns the view's id. */
  profileView(ctx: ScriptContext, spec: ProfileViewInputSpec): string {
    const viewId = spec.id ?? ctx.id("view");
    const profile: ProfileViewSpec = {
      horizontalScale: spec.horizontalScale,
      verticalScale: spec.verticalScale,
      startStationMm: mm(spec.startStation, "Profile startStation"),
      endStationMm: mm(spec.endStation, "Profile endStation"),
      minElevationMm: mm(spec.minElevation, "Profile minElevation"),
      maxElevationMm: mm(spec.maxElevation, "Profile maxElevation"),
      ...(spec.stationMajorStep ? { stationMajorStepMm: mm(spec.stationMajorStep, "Profile stationMajorStep") } : {}),
      ...(spec.elevationMajorStep ? { elevationMajorStepMm: mm(spec.elevationMajorStep, "Profile elevationMajorStep") } : {}),
      ...(spec.stationStyle ? { stationStyle: spec.stationStyle } : {}),
      ...(spec.alignmentId ? { alignmentId: spec.alignmentId } : {}),
      ...(spec.series
        ? {
            series: spec.series.map(
              (s): ProfileSeries => ({
                id: s.id,
                label: s.label,
                points: s.points.map((pt, i) => ({
                  stationMm: mm(pt.station, `Series ${s.id} point ${i + 1} station`),
                  elevationMm: mm(pt.elevation, `Series ${s.id} point ${i + 1} elevation`),
                })),
                ...(s.style ? { style: s.style } : {}),
                ...(s.pen ? { pen: s.pen } : {}),
              }),
            ),
          }
        : {}),
      ...(spec.structures
        ? {
            structures: spec.structures.map(
              (st): ProfileStructureMarker => ({
                id: st.id,
                label: st.label,
                stationMm: mm(st.station, `Structure ${st.id} station`),
                topMm: mm(st.top, `Structure ${st.id} top`),
                bottomMm: mm(st.bottom, `Structure ${st.id} bottom`),
                ...(st.width ? { widthMm: mm(st.width, `Structure ${st.id} width`) } : {}),
                ...(st.inverts
                  ? {
                      inverts: st.inverts.map((inv) => ({
                        label: inv.label,
                        elevationMm: mm(inv.elevation, `Structure ${st.id} invert ${inv.label}`),
                      })),
                    }
                  : {}),
              }),
            ),
          }
        : {}),
      ...(spec.runs
        ? {
            runs: spec.runs.map(
              (r): ProfileRunSegment => ({
                id: r.id,
                ...(r.label ? { label: r.label } : {}),
                startStationMm: mm(r.startStation, `Run ${r.id} startStation`),
                startInvertMm: mm(r.startInvert, `Run ${r.id} startInvert`),
                endStationMm: mm(r.endStation, `Run ${r.id} endStation`),
                endInvertMm: mm(r.endInvert, `Run ${r.id} endInvert`),
                diameterMm: mm(r.diameter, `Run ${r.id} diameter`),
                ...(r.slopeLabel ? { slopeLabel: r.slopeLabel } : {}),
              }),
            ),
          }
        : {}),
      ...(spec.crossings
        ? {
            crossings: spec.crossings.map(
              (c): ProfileCrossingMarker => ({
                id: c.id,
                label: c.label,
                stationMm: mm(c.station, `Crossing ${c.id} station`),
                elevationMm: mm(c.elevation, `Crossing ${c.id} elevation`),
                diameterMm: mm(c.diameter, `Crossing ${c.id} diameter`),
              }),
            ),
          }
        : {}),
      ...(spec.bands
        ? {
            bands: spec.bands.map(
              (b): ProfileBandRow => ({
                label: b.label,
                values: b.values.map((v, i) => ({
                  stationMm: mm(v.station, `Band ${b.label} value ${i + 1} station`),
                  text: v.text,
                })),
              }),
            ),
          }
        : {}),
    };
    ctx.edit({
      type: "create_view",
      viewId,
      name: spec.name,
      viewType: "profile",
      props: {
        scale: spec.horizontalScale,
        ...(spec.discipline ? { discipline: spec.discipline } : {}),
        profile,
      },
    });
    return viewId;
  },
  /** A saved 3D view with its 3D crop box, projection, and camera (`lookFrom` preset or explicit `eye`/`target`, `fovDeg` 5–120°, `orthoHeight`). Returns the view's id. */
  view3d(ctx: ScriptContext, spec: View3dSpec): string {
    const viewId = spec.id ?? ctx.id("view3d");
    // An explicit eye, target, up or height places the camera here; otherwise the kernel aims it
    // at the crop box it fits (the script's slice may lack the levels and grid lines the fit grows to).
    const placesCamera = spec.eye !== undefined || spec.target !== undefined || spec.up !== undefined || spec.orthoHeight !== undefined;
    if (spec.fovDeg !== undefined) validFovDeg(spec.fovDeg);
    const resolved = onWorking(ctx, "documents.view3d", (model) => {
      const { box, cropBox, fit } = cropBoxForCreate(model, spec);
      const base = spec.lookFrom ? cameraLookingFrom(box, spec.lookFrom) : defaultCamera(box);
      const camera = placesCamera ? cameraFromSpec(base, spec) : undefined;
      return { cropBox, fit, camera };
    });
    ctx.edit({
      type: "create_3d_view",
      viewId,
      name: spec.name,
      ...(resolved.camera ? { camera: resolved.camera } : {}),
      ...(!resolved.camera && spec.lookFrom ? { lookFrom: spec.lookFrom } : {}),
      ...(!resolved.camera && spec.fovDeg !== undefined ? { fovDeg: spec.fovDeg } : {}),
      ...(spec.projection ? { projection: spec.projection } : {}),
      ...(resolved.cropBox ? { cropBox: resolved.cropBox } : {}),
      ...(resolved.fit ? { fit: resolved.fit } : {}),
      ...(spec.references !== undefined ? { references: spec.references } : {}),
      ...(spec.cropView !== undefined ? { cropView: spec.cropView } : {}),
      ...(spec.showCropBox !== undefined ? { showCropBox: spec.showCropBox } : {}),
    });
    return viewId;
  },
  /** Updates a saved 3D view's camera (`fovDeg` 5–120°, `lookFrom`, `eye`/`target`, `orthoHeight`, `projection`), preserving any unspecified fields from its current camera. */
  setCamera3d(ctx: ScriptContext, viewRef: string, spec: Camera3dSpec): void {
    const { viewId, camera } = onWorking(ctx, "documents.setCamera3d", (model) => {
      const v = viewIn(model, viewRef, "3D view");
      if (v.viewType !== "three_d") throw new ScriptRunError(`View "${v.name}" is not a 3D view.`);
      const box = viewCropBox3d(model, v);
      const current = viewCamera3d(model, v);
      if (!box || !current) throw new ScriptRunError(`View "${v.name}" has no 3D camera.`);
      const base = spec.lookFrom ? cameraLookingFrom(box, spec.lookFrom) : current;
      return { viewId: v.id, camera: cameraFromSpec(base, spec, current.fovDeg) };
    });
    ctx.edit({
      type: "set_3d_view_camera",
      viewId,
      camera,
      ...(spec.projection ? { projection: spec.projection } : {}),
    });
  },
  /**
   * A Revit-style enlarged plan: creates a cropped plan view on the same level
   * at enlarged scale and places a live auto-updating callout bubble on the
   * parent plan pointing to it. Returns `{ viewId, calloutId }`.
   */
  enlargedPlan(ctx: ScriptContext, spec: EnlargedPlanSpec): { readonly viewId: string; readonly calloutId: string } {
    const viewId = spec.id ?? ctx.id("view");
    const calloutId = spec.calloutId ?? ctx.id("callout");
    const polygon = spec.polygon ? planPolyMm(spec.polygon, "Callout polygon") : undefined;
    const box =
      spec.from && spec.to
        ? {
            min: { x: mm(spec.from.x, "Callout start x"), y: mm(spec.from.y, "Callout start y") },
            max: { x: mm(spec.to.x, "Callout end x"), y: mm(spec.to.y, "Callout end y") },
          }
        : undefined;
    if (!box && !polygon) throw new ScriptRunError("documents.enlargedPlan requires either `from` + `to` or a `polygon` of at least 3 corners.");
    const head = spec.head ? { x: mm(spec.head.x, "Callout head x"), y: mm(spec.head.y, "Callout head y") } : undefined;
    const cutHeightMm = spec.cutHeight ? mm(spec.cutHeight, "Cut height") : undefined;
    const commands = onWorking(ctx, "documents.enlargedPlan", (model) => {
      const parent = viewIn(model, spec.parent, "parent plan view");
      return enlargedPlanCommands(model, {
        parentViewId: parent.id,
        viewId,
        calloutId,
        name: spec.name,
        ...(box ? { box } : {}),
        ...(polygon ? { polygon } : {}),
        ...(spec.scale ? { scale: spec.scale } : {}),
        ...(spec.label ? { label: spec.label } : {}),
        ...(head ? { head } : {}),
        ...(spec.discipline ? { discipline: spec.discipline } : {}),
        ...(cutHeightMm !== undefined ? { cutHeightMm } : {}),
      });
    });
    if (typeof commands === "string") throw new ScriptRunError(commands);
    for (const step of commands) ctx.edit(step);
    return { viewId, calloutId };
  },
  /**
   * A live parametric callout box or custom P-line polygon + split head bubble
   * on `view` pointing to an existing `target` view (enlarged plan, 2D detail,
   * section, or elevation). The head reads the target's live detail#/sheet#
   * whenever it moves sheets.
   */
  callout(ctx: ScriptContext, spec: CalloutRefSpec): string {
    const itemId = spec.id ?? ctx.id("callout");
    const polygon = spec.polygon ? planPolyMm(spec.polygon, "Callout polygon") : undefined;
    const polyBounds = polygon ? polygonBounds(polygon) : null;
    if (!polyBounds && (!spec.from || !spec.to)) {
      throw new ScriptRunError("documents.callout requires either `from` + `to` or a `polygon` of at least 3 corners.");
    }
    const min = polyBounds
      ? polyBounds.min
      : { x: Math.min(mm(spec.from!.x, "Callout x"), mm(spec.to!.x, "Callout x")), y: Math.min(mm(spec.from!.y, "Callout y"), mm(spec.to!.y, "Callout y")) };
    const max = polyBounds
      ? polyBounds.max
      : { x: Math.max(mm(spec.from!.x, "Callout x"), mm(spec.to!.x, "Callout x")), y: Math.max(mm(spec.from!.y, "Callout y"), mm(spec.to!.y, "Callout y")) };
    const useCustomPoly = polygon !== undefined && polygon.length >= 3 && !isAxisAlignedRectPolygon(polygon, 1.0);
    const resolved = onWorking(ctx, "documents.callout", (model) => {
      const owner = viewIn(model, spec.view, "view");
      const target = viewIn(model, spec.target, "target view");
      const scale = owner.props?.scale ?? 96;
      const head = spec.head ? { x: mm(spec.head.x, "Callout head x"), y: mm(spec.head.y, "Callout head y") } : { x: min.x - 8 * scale, y: max.y + 8 * scale };
      return { ownerId: owner.id, targetId: target.id, head };
    });
    ctx.edit({
      type: "add_drawing_item",
      itemId,
      ownerId: resolved.ownerId,
      shape: "callout",
      points: [min, max, resolved.head],
      callout: {
        viewId: resolved.targetId,
        ...(spec.label?.trim() ? { label: spec.label.trim() } : {}),
        ...(useCustomPoly && polygon ? { boundary: polygon } : {}),
        ...(spec.showLabel !== undefined ? { showLabel: spec.showLabel } : {}),
      },
    });
    return itemId;
  },
  /**
   * Reshapes an existing callout's boundary (rectangular OR custom L-shape /
   * P-line polygon) and atomically syncs its referenced enlarged plan's crop
   * box and polygonal crop region in lockstep (Revit behavior).
   */
  setCalloutBoundary(ctx: ScriptContext, calloutId: string, spec: CalloutBoundarySpec): void {
    const polygon = spec.polygon
      ? planPolyMm(spec.polygon, "Callout polygon")
      : spec.from && spec.to
        ? (() => {
            const min = { x: Math.min(mm(spec.from.x, "Callout x"), mm(spec.to.x, "Callout x")), y: Math.min(mm(spec.from.y, "Callout y"), mm(spec.to.y, "Callout y")) };
            const max = { x: Math.max(mm(spec.from.x, "Callout x"), mm(spec.to.x, "Callout x")), y: Math.max(mm(spec.from.y, "Callout y"), mm(spec.to.y, "Callout y")) };
            return [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }];
          })()
        : null;
    if (!polygon) throw new ScriptRunError("documents.setCalloutBoundary requires either `polygon` or `from` + `to`.");
    const head = spec.head ? { x: mm(spec.head.x, "Callout head x"), y: mm(spec.head.y, "Callout head y") } : undefined;
    const commands = onWorking(ctx, "documents.setCalloutBoundary", (model) => {
      const item = model.elements[calloutId];
      if (!item || item.kind !== "drawing_item" || item.deleted || item.shape !== "callout") {
        throw new ScriptRunError(`Callout "${calloutId}" does not exist.`);
      }
      const nextItem =
        spec.showLabel !== undefined && item.callout
          ? { ...item, callout: { ...item.callout, showLabel: spec.showLabel } }
          : item;
      return calloutSyncCommands(model, nextItem, polygon, head, { syncViewCrop: spec.syncViewCrop !== false });
    });
    if (typeof commands === "string") throw new ScriptRunError(commands);
    for (const step of commands) ctx.edit(step);
  },
  /** Sets a view's crop box or custom polygonal crop region (and optionally crop on/off, far clip depth, level datum extensions, or section head/tail/split). */
  setCrop(ctx: ScriptContext, viewRef: string, spec: CropBoxSpec): void {
    const { viewId, existingSection } = onWorking(ctx, "documents.setCrop", (model) => {
      const v = viewIn(model, viewRef, "view");
      return { viewId: v.id, existingSection: v.props?.section };
    });
    const crop =
      spec.from && spec.to
        ? {
            min: { x: Math.min(mm(spec.from.x, "Crop x"), mm(spec.to.x, "Crop x")), y: Math.min(mm(spec.from.y, "Crop y"), mm(spec.to.y, "Crop y")) },
            max: { x: Math.max(mm(spec.from.x, "Crop x"), mm(spec.to.x, "Crop x")), y: Math.max(mm(spec.from.y, "Crop y"), mm(spec.to.y, "Crop y")) },
          }
        : undefined;
    const cropPolygon =
      spec.cropPolygon === undefined ? undefined : spec.cropPolygon === null ? null : planPolyMm(spec.cropPolygon, "Crop polygon");
    const sectionUpdate =
      existingSection && (spec.headExt !== undefined || spec.tailExt !== undefined || spec.splitGap !== undefined)
        ? {
            ...existingSection,
            ...(spec.headExt !== undefined ? { headExtMm: mm(spec.headExt, "Section head extension") } : {}),
            ...(spec.tailExt !== undefined ? { tailExtMm: mm(spec.tailExt, "Section tail extension") } : {}),
            ...(spec.splitGap !== undefined ? { splitGap: spec.splitGap } : {}),
          }
        : undefined;
    ctx.edit({
      type: "set_view_crop",
      viewId,
      ...(crop ? { crop } : {}),
      ...(cropPolygon !== undefined ? { cropPolygon } : {}),
      ...(spec.cropView !== undefined ? { cropView: spec.cropView } : {}),
      ...(spec.showCropBox !== undefined ? { showCropBox: spec.showCropBox } : {}),
      ...(spec.annotationCrop !== undefined ? { annotationCrop: spec.annotationCrop } : {}),
      ...(spec.annotationCropOffsetMm !== undefined ? { annotationCropOffsetMm: spec.annotationCropOffsetMm } : {}),
      ...(spec.depth ? { farClipMm: mm(spec.depth, "Far clip depth") } : {}),
      ...(spec.levelLeftExtMm !== undefined ? { levelLeftExtMm: spec.levelLeftExtMm } : {}),
      ...(spec.levelRightExtMm !== undefined ? { levelRightExtMm: spec.levelRightExtMm } : {}),
      ...(sectionUpdate ? { section: sectionUpdate } : {}),
    });
  },
  /** Changes a view's detail level, visual style, inline service codes, scale, discipline, view template, polygonal crop, or per-category/service graphics overrides; `locked: true` locks a saved 3D view so it can take notes, tags and dimensions. */
  setView(ctx: ScriptContext, viewId: string, changes: ViewChanges): void {
    if (typeof changes !== "object" || changes === null || Array.isArray(changes)) throw new ScriptRunError("documents.setView: give the changes as an object, e.g. { scale: 48 }.");
    assertKnownOptions(changes, VIEW_CHANGE_OPTIONS, "documents.setView");
    const linked = changes.references === undefined ? undefined : viewReferencesPatch(ctx, viewId, changes.references);
    const cropPolygon =
      changes.cropPolygon === undefined ? undefined : changes.cropPolygon === null ? null : planPolyMm(changes.cropPolygon, "Crop polygon");
    const resolvedTemplateId =
      changes.viewTemplate === undefined
        ? undefined
        : changes.viewTemplate === null
          ? null
          : onWorking(ctx, "documents.setView", (m) => viewTemplateIn(m, changes.viewTemplate!).id);
    const props = {
        ...(resolvedTemplateId !== undefined ? { viewTemplateId: resolvedTemplateId } : {}),
        ...(changes.discipline !== undefined ? { discipline: changes.discipline } : {}),
        ...(changes.scale !== undefined ? { scale: changes.scale } : {}),
        ...(changes.cutHeight !== undefined ? { cutHeightMm: mm(changes.cutHeight, "Cut height") } : {}),
        ...(changes.viewTop !== undefined ? { viewTopMm: changes.viewTop === null ? null : mm(changes.viewTop, "View top") } : {}),
        ...(changes.viewTopRef !== undefined ? { viewTopRef: changes.viewTopRef } : {}),
        ...(changes.browserGroup !== undefined ? { browserGroup: changes.browserGroup } : {}),
        ...(changes.sortOrder !== undefined ? { sortOrder: changes.sortOrder } : {}),
        ...(changes.viewBottom !== undefined ? { viewBottomMm: changes.viewBottom === null ? null : mm(changes.viewBottom, "View bottom") } : {}),
        ...(changes.viewDepth !== undefined ? { viewDepthMm: mm(changes.viewDepth, "View depth") } : {}),
        ...(changes.showFloorUnderlay !== undefined ? { showFloorUnderlay: changes.showFloorUnderlay } : {}),
        ...(changes.siteImagery !== undefined ? { siteImagery: viewSiteImageryPatch(changes.siteImagery) } : {}),
        ...(changes.detailLevel !== undefined ? { detailLevel: changes.detailLevel } : {}),
        ...(changes.visualStyle !== undefined ? { visualStyle: changes.visualStyle } : {}),
        ...(changes.showLineCodes !== undefined ? { showLineCodes: changes.showLineCodes } : {}),
        ...(changes.offsetStackedRuns !== undefined ? { offsetStackedRuns: changes.offsetStackedRuns } : {}),
        ...(changes.stackedRunSpacingMm !== undefined ? { stackedRunSpacingMm: changes.stackedRunSpacingMm } : {}),
        ...(changes.stackedRunCallout !== undefined ? { stackedRunCallout: changes.stackedRunCallout } : {}),
        ...(changes.gridHeadOffsets !== undefined ? {
          gridHeadOffsetsMm: Object.fromEntries(Object.entries(changes.gridHeadOffsets).map(([id, value]) => [id, mm(value, "Grid head paper offset")])),
        } : {}),
        ...(changes.showReferenceDisciplines !== undefined ? { showReferenceDisciplines: [...changes.showReferenceDisciplines] } : {}),
        ...(changes.symbolScale !== undefined ? { symbolScale: changes.symbolScale } : {}),
        ...(changes.hide !== undefined ? { hiddenCategories: changes.hide } : {}),
        ...(changes.hideElements !== undefined ? { hiddenElementIds: [...changes.hideElements] } : {}),
        ...(changes.showClearanceLabels !== undefined ? { showClearanceLabels: changes.showClearanceLabels } : {}),
        ...(changes.hideDeviceMarks !== undefined ? { hideDeviceMarks: changes.hideDeviceMarks } : {}),
        ...(changes.hideDrafting !== undefined ? { hideDrafting: [...changes.hideDrafting] } : {}),
        ...(changes.categoryOverrides !== undefined ? { categoryOverrides: toCategoryOverrides(changes.categoryOverrides) } : {}),
        ...(cropPolygon !== undefined ? { cropPolygon } : {}),
        ...(changes.diagramHints !== undefined ? { diagramHints: changes.diagramHints } : {}),
        ...(changes.locked !== undefined ? { locked: changes.locked } : {}),
        ...(linked?.references !== undefined ? { references: linked.references } : {}),
    };
    // Nothing named a change: no step, rather than an edit that changes nothing.
    if (Object.keys(props).length === 0) return;
    ctx.edit({ type: "set_view_properties", viewId: linked?.viewId ?? viewId, props });
  },
  /**
   * Hides linked elements in one view, one by one, by IFC GlobalId: an old
   * rooftop unit proxy goes, and the rest of its category (trees, trim and
   * gutters modelled as proxies) still draws. Merges with what the view
   * already hides and keeps the rest of the link's display. Returns the
   * GlobalIds the view now hides for that link.
   */
  hideLinkedElements(ctx: ScriptContext, viewRef: string, spec: { readonly link: string; readonly globalIds: readonly string[] }): readonly string[] {
    return setLinkedElementsHidden(ctx, "documents.hideLinkedElements", viewRef, spec?.link, spec?.globalIds, true);
  },
  /** Shows linked elements a view hides one by one again (omit `globalIds` to show every one). Returns the GlobalIds the view still hides for that link. */
  showLinkedElements(ctx: ScriptContext, viewRef: string, spec: { readonly link: string; readonly globalIds?: readonly string[] }): readonly string[] {
    return setLinkedElementsHidden(ctx, "documents.showLinkedElements", viewRef, spec?.link, spec?.globalIds, false);
  },
  /** Updates a live diagram view in place (merging `hints` such as `compact` / `maxWidthMm`, plus optional name/discipline/browserGroup/sortOrder). */
  setDiagram(ctx: ScriptContext, viewRef: string, spec: SetDiagramSpec): SetDiagramResult {
    const view = onWorking(ctx, "documents.setDiagram", (model) => {
      const v = viewIn(model, viewRef, "diagram view");
      if (!v.props?.diagram) {
        throw new ScriptRunError(`View "${v.name}" is not a live diagram view (no props.diagram).`);
      }
      return v;
    });
    if (spec.name !== undefined && spec.name !== view.name) {
      ctx.edit({ type: "rename_view", viewId: view.id, name: spec.name });
    }
    const propsPatch: Record<string, unknown> = {};
    if (spec.hints !== undefined) propsPatch.diagramHints = spec.hints;
    if (spec.discipline !== undefined) propsPatch.discipline = spec.discipline;
    if (spec.browserGroup !== undefined) propsPatch.browserGroup = spec.browserGroup;
    if (spec.sortOrder !== undefined) propsPatch.sortOrder = spec.sortOrder;
    if (Object.keys(propsPatch).length > 0) {
      ctx.edit({
        type: "set_view_properties",
        viewId: view.id,
        props: propsPatch as Extract<Command, { type: "set_view_properties" }>["props"],
      });
    }
    return onWorking(ctx, "documents.setDiagram", (model) => {
      const updated = viewIn(model, view.id, "diagram view");
      const diag = updated.props!.diagram!;
      return {
        viewId: updated.id,
        name: updated.name,
        kind: diag.kind,
        hints: diag.hints ?? {},
      };
    });
  },
  /** A copy of a view (a second plan of the same level for another discipline); returns the new id. */
  duplicateView(ctx: ScriptContext, viewId: string, name: string, id?: string): string {
    const newViewId = id ?? ctx.id("view");
    ctx.edit({ type: "duplicate_view", viewId, newViewId, name });
    return newViewId;
  },
  /** Creates or updates a reusable first-class view template (`kind: "view_template"`), returning its id. Locked groups enforce view range, overrides, detail level, discipline, annotations, and pack graphics live across every bound view. */
  viewTemplate(ctx: ScriptContext, spec: ViewTemplateSpec): string {
    const existing = onWorking(ctx, "documents.viewTemplate", (m) => {
      if (spec.id) {
        const byId = m.elements[spec.id];
        if (byId && byId.kind === "view_template" && !byId.deleted) return byId;
      }
      const lower = spec.name.trim().toLowerCase();
      return Object.values(m.elements).find(
        (e): e is ViewTemplateElement => e.kind === "view_template" && !e.deleted && e.name.trim().toLowerCase() === lower,
      ) ?? null;
    });
    const props = toTemplateProps(spec) as unknown as Parameters<typeof ctx.edit>[0] extends { type: "create_view_template"; props: infer P } ? P : never;
    if (existing) {
      ctx.edit({
        type: "update_view_template",
        viewTemplateId: existing.id,
        name: spec.name,
        ...(spec.description !== undefined ? { description: spec.description } : {}),
        ...(spec.viewTypes !== undefined ? { viewTypes: [...spec.viewTypes] } : {}),
        locks: [...spec.locks],
        props,
      });
      return existing.id;
    }
    const viewTemplateId = spec.id ?? ctx.id("vt");
    ctx.edit({
      type: "create_view_template",
      viewTemplateId,
      name: spec.name,
      ...(spec.description !== undefined ? { description: spec.description } : {}),
      ...(spec.viewTypes && spec.viewTypes.length > 0 ? { viewTypes: [...spec.viewTypes] } : {}),
      locks: [...spec.locks],
      props,
      ...(spec.sourceLibraryId ? { sourceLibraryId: spec.sourceLibraryId } : {}),
    });
    return viewTemplateId;
  },
  /** Binds a view template (by id or name) to one or many views, or passes `null` to detach (preserving resolved template settings by default; pass `{ reset: true }` to discard them). */
  applyViewTemplate(
    ctx: ScriptContext,
    viewRef: string | readonly string[],
    templateRef: string | null,
    opts?: DetachViewTemplateOptions,
  ): void {
    const refs = typeof viewRef === "string" ? [viewRef] : [...viewRef];
    const resolved = onWorking(ctx, "documents.applyViewTemplate", (m) => ({
      viewIds: refs.map((r) => viewIn(m, r, "view").id),
      templateId: templateRef === null ? null : viewTemplateIn(m, templateRef).id,
    }));
    for (const viewId of resolved.viewIds) {
      ctx.edit({
        type: "set_view_properties",
        viewId,
        props: { viewTemplateId: resolved.templateId },
        ...(resolved.templateId === null && opts?.reset === true ? { resetTemplateProps: true } : {}),
      });
    }
  },
  /** Detaches any bound view template from one or many views. Preserves the view's resolved template settings by default; pass `{ reset: true }` to discard them and revert to prior local values. */
  detachViewTemplate(
    ctx: ScriptContext,
    viewRef: string | readonly string[],
    opts?: DetachViewTemplateOptions,
  ): void {
    const refs = typeof viewRef === "string" ? [viewRef] : [...viewRef];
    const viewIds = onWorking(ctx, "documents.detachViewTemplate", (m) => refs.map((r) => viewIn(m, r, "view").id));
    for (const viewId of viewIds) {
      ctx.edit({
        type: "set_view_properties",
        viewId,
        props: { viewTemplateId: null },
        ...(opts?.reset === true ? { resetTemplateProps: true } : {}),
      });
    }
  },
  /** Lists all active view templates in the model along with their locked groups and bound views. */
  viewTemplates(ctx: ScriptContext): readonly ViewTemplateSummary[] {
    return onWorking(ctx, "documents.viewTemplates", (m) => {
      const views = Object.values(m.elements).filter((e): e is ViewElement => e.kind === "view" && !e.deleted);
      return Object.values(m.elements)
        .filter((e): e is ViewTemplateElement => e.kind === "view_template" && !e.deleted)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description ?? null,
          viewTypes: t.viewTypes ?? [],
          locks: t.locks,
          sourceLibraryId: t.sourceLibraryId ?? null,
          boundViewIds: views.filter((v) => v.props?.viewTemplateId === t.id).map((v) => v.id),
        }));
    });
  },
  /** Deletes a view template (by id or name) and detaches any views currently bound to it. */
  deleteViewTemplate(ctx: ScriptContext, templateRef: string): void {
    const viewTemplateId = onWorking(ctx, "documents.deleteViewTemplate", (m) => viewTemplateIn(m, templateRef).id);
    ctx.edit({ type: "delete_view_template", viewTemplateId });
  },
  /** Inspects a view's effective settings (resolved through any bound `view_template`, including view range in mm, locked groups, browser group/sortOrder, and overrides). */
  viewSettings(ctx: ScriptContext, viewRef: string): ViewSettingsReport {
    return onWorking(ctx, "documents.viewSettings", (m) => {
      const v = viewIn(m, viewRef, "view");
      const resolved = resolveViewProps(m.elements, v);
      const props = resolved.props;
      const resolvedView = resolved.template ? { ...v, props } : v;
      const reach = planReachRange(m, resolvedView);
      return {
        id: v.id,
        name: v.name,
        viewType: v.viewType,
        viewTemplateId: resolved.template?.id ?? null,
        viewTemplateName: resolved.template?.name ?? null,
        lockedGroups: [...resolved.lockedGroups],
        level: props.level ?? null,
        discipline: props.discipline ?? null,
        scale: props.scale ?? null,
        browserGroup: props.browserGroup ?? null,
        sortOrder: props.sortOrder ?? null,
        siteImagery: props.siteImagery?.show ? { opacityPct: props.siteImagery.opacityPct ?? 60, halftone: props.siteImagery.halftone === true } : null,
        viewRange: {
          viewTopRef: props.viewTopRef ?? null,
          viewTopMm: props.viewTopMm ?? null,
          cutHeightMm: props.cutHeightMm ?? null,
          viewBottomMm: props.viewBottomMm ?? null,
          viewDepthMm: props.viewDepthMm ?? null,
          showFloorUnderlay: props.showFloorUnderlay === true,
          effectiveLowMm: reach?.lowMm ?? null,
          effectiveHighMm: reach?.highMm ?? null,
          autoTopDescription: planAutoTopDescription(m, resolvedView),
        },
        detailLevel: props.detailLevel ?? null,
        visualStyle: props.visualStyle ?? null,
        offsetStackedRuns: v.viewType === "ceiling_plan" ? props.offsetStackedRuns === true : props.offsetStackedRuns !== false,
        stackedRunSpacingMm: props.stackedRunSpacingMm ?? 1.6,
        stackedRunCallout: props.stackedRunCallout === true,
        hiddenCategories: props.hiddenCategories ?? [],
        hiddenElementIds: props.hiddenElementIds ?? [],
        categoryOverrides: props.categoryOverrides ?? {},
      };
    });
  },
  /**
   * The size a view prints at on paper, before or after you place it: at `scale` (default: its viewport's, else
   * its own). A live diagram or schedule prints at its own size and ignores `scale` (`scale: null` in the answer).
   * Read it to fit a diagram to a sheet before `documents.place`. When the view is on a sheet, `placed` is its
   * printed frame, the box `inspectSheetLayout` and Print Proof check.
   */
  printedSize(ctx: ScriptContext, viewRef: string, scale?: number): PrintedSize {
    return onWorking(ctx, "documents.printedSize", (model) => {
      const view = viewIn(model, viewRef, "view");
      const ownSize = printsAtOwnSize(view);
      const vp = documentIndex(model).viewportByView.get(view.id);
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const frame = vp ? frameForViewport(model, vp, view) : null;
      const placed =
        vp && frame
          ? { viewportId: vp.id, sheetId: vp.sheetId, box: { xMm: r2(frame.center.x - frame.size.x / 2), yMm: r2(frame.center.y - frame.size.y / 2), widthMm: r2(frame.size.x), heightMm: r2(frame.size.y) } }
          : null;
      if (scale !== undefined && !(scale > 0)) throw new ScriptRunError(`documents.printedSize: scale must be a positive number (48 = 1/4" = 1'-0"), got ${String(scale)}.`);
      const s = ownSize ? 1 : (scale ?? vp?.scale ?? view.props?.scale ?? DEFAULT_PLAN_SCALE);
      const size = frame && (ownSize || s === vp?.scale) ? frame.size : viewportFrameSize(model, view, s);
      return { viewId: view.id, widthMm: r2(size.x), heightMm: r2(size.y), scale: ownSize ? null : s, placed };
    });
  },
  /**
   * Puts a view (a plan, a schedule, a detail) on a sheet; returns the viewport's id. A live diagram or schedule
   * prints at its own size: give it no scale (a live diagram given another scale is refused, with the size it
   * prints at). `documents.printedSize` gives that size before you place it.
   */
  place(
    ctx: ScriptContext,
    sheetId: string,
    viewId: string,
    at: SheetPoint,
    scale?: number,
    title?:
      | ViewportTitle
      | {
          readonly offset?: { readonly x: Measure; readonly y: Measure };
          readonly ruleLength?: Measure;
          readonly northArrowOffset?: { readonly x: Measure; readonly y: Measure };
          readonly title?: ViewportTitle;
        },
  ): string {
    const viewportId = ctx.id("vp");
    const opts = typeof title === "string" ? { title } : title;
    ctx.edit({
      type: "place_viewport",
      viewportId,
      sheetId,
      viewId,
      center: { x: mm(at.x, "Viewport x"), y: mm(at.y, "Viewport y") },
      ...(scale ? { scale } : {}),
      ...(opts?.northArrowOffset ? { northArrowOffsetMm: { x: mm(opts.northArrowOffset.x, "North arrow offset x"), y: mm(opts.northArrowOffset.y, "North arrow offset y") } } : {}),
      ...(opts?.offset ? { titleOffsetMm: { x: mm(opts.offset.x, "Title offset x"), y: mm(opts.offset.y, "Title offset y") } } : {}),
      ...(opts?.ruleLength ? { titleRuleMm: mm(opts.ruleLength, "Title rule length") } : {}),
      ...(opts?.title !== undefined ? { title: opts.title } : {}),
    });
    return viewportId;
  },
  placePdf(ctx: ScriptContext, sheet: string, spec: SheetPdfSpec): string {
    const ownerId = onWorking(ctx, "documents.placePdf", model => sheetIdIn(model, sheet));
    const pdf = sheetPdfSchema.parse({
      name: spec.name ?? "PDF", uri: spec.uri, page: spec.page, aspect: spec.aspect, crop: spec.crop ?? FULL_PDF_PAGE,
    });
    const at = { x: mm(spec.at.x, "PDF x"), y: mm(spec.at.y, "PDF y") };
    const width = mm(spec.width, "PDF width");
    if (width <= 0) throw new ScriptRunError("Choose a positive PDF width.");
    const itemId = spec.id ?? ctx.id("pdf");
    ctx.edit({
      type: "add_drawing_item", itemId, ownerId, shape: "figure",
      points: [at, { x: at.x + width, y: at.y + width / pdfAspect(pdf) }], figure: { kind: "pdf", pdf },
    });
    return itemId;
  },
  /**
   * Places a picture (a logo, a stamp graphic, a photo) on a sheet, kept in the model so it prints
   * in the sheet SVG, the PDF and the editor with no workspace file. `at` is the picture's top-left
   * corner on the sheet (paper mm from the sheet's top-left, y down: the frame `documents.place`
   * uses). Give `width` and/or `height`: one given, the other follows the picture's shape; both
   * given, it fits inside that box from its top-left (`keepAspect: false` stretches it). `uri` is a
   * `data:image/png;base64,…` or `data:image/jpeg;base64,…` URI of at most 200,000 characters
   * (about 145 KB); SVG is refused (a PDF embeds PNG and JPEG only). The picture prints in its own
   * colours (greyed on a black-only print) under the sheet's linework; everything else on the
   * sheet stays black on white. Returns the drawing item's id, its printed size and its
   * resolution at that size (300 dpi or more prints crisp).
   */
  placeImage(ctx: ScriptContext, sheet: string, spec: SheetImageSpec): PlacedSheetImage {
    const sheetId = onWorking(ctx, "documents.placeImage", (model) => sheetIdIn(model, sheet));
    const read = readInlinePicture(spec.uri, SHEET_IMAGE_MAX_URI_CHARS);
    if ("problem" in read) throw new ScriptRunError(`documents.placeImage: ${read.problem}`);
    const size = pictureFrameMm(
      read,
      spec.width !== undefined ? mm(spec.width, "Picture width") : undefined,
      spec.height !== undefined ? mm(spec.height, "Picture height") : undefined,
      spec.keepAspect ?? true,
      "documents.placeImage",
      onWorking(ctx, "documents.placeImage", (model) => unitSystemOf(model)),
    );
    const at = { x: mm(spec.at.x, "Picture x"), y: mm(spec.at.y, "Picture y") };
    const name = (spec.name ?? "Picture").trim().slice(0, 200) || "Picture";
    const itemId = spec.id ?? ctx.id("img");
    ctx.edit({
      type: "add_drawing_item",
      itemId,
      ownerId: sheetId,
      shape: "figure",
      points: [at, { x: at.x + size.width, y: at.y + size.height }],
      figure: { kind: "image", image: { uri: spec.uri, name, mime: read.mime } },
    });
    const dpi = Math.round(Math.min(read.widthPx / (size.width / 25.4), read.heightPx / (size.height / 25.4)));
    return { id: itemId, widthMm: size.width, heightMm: size.height, widthPx: read.widthPx, heightPx: read.heightPx, dpi };
  },
  /** A `data:` URI picture's format and pixel size, or throws why a sheet can't print it (not PNG/JPEG, SVG, damaged, too big). */
  pictureInfo(_ctx: ScriptContext, uri: string): { readonly mime: "image/png" | "image/jpeg"; readonly widthPx: number; readonly heightPx: number; readonly bytes: number } {
    const read = readInlinePicture(uri, SHEET_IMAGE_MAX_URI_CHARS);
    if ("problem" in read) throw new ScriptRunError(`documents.pictureInfo: ${read.problem}`);
    return read;
  },
  /**
   * The font faces this MutinyBIM serves for title blocks, each ready to drop into a title block
   * definition's `fonts` (`display`, `displayBold`, `body`). A title block prints only a face the
   * host serves: Liberation Sans (400, 700; the default), Jost (500, 700) and Questrial (400).
   * Fonts can't be uploaded; any other `file` fails when the sheet prints.
   */
  titleBlockFonts(_ctx: ScriptContext): readonly TitleBlockFontFace[] {
    return TITLE_BLOCK_FONT_FACES;
  },
  /** Moves a placed viewport's title on its sheet, changes its underline, or chooses which title prints. `none` prints no title. */
  setViewportTitle(
    ctx: ScriptContext,
    viewportId: string,
    spec: { readonly offset?: { readonly x: Measure; readonly y: Measure }; readonly ruleLength?: Measure | null; readonly title?: ViewportTitle },
  ): void {
    ctx.edit({
      type: "set_viewport_title",
      viewportId,
      ...(spec.offset ? { titleOffsetMm: { x: mm(spec.offset.x, "Title offset x"), y: mm(spec.offset.y, "Title offset y") } } : {}),
      ...(spec.ruleLength !== undefined ? { titleRuleMm: spec.ruleLength === null ? null : mm(spec.ruleLength, "Title rule length") } : {}),
      ...(spec.title !== undefined ? { title: spec.title } : {}),
    });
  },
  /** Shows, hides, or repositions a placed viewport's north arrow on its sheet. */
  setViewportNorthArrow(
    ctx: ScriptContext,
    viewportId: string,
    spec: { readonly show?: boolean; readonly offset?: { readonly x: Measure; readonly y: Measure } | null },
  ): void {
    ctx.edit({
      type: "set_viewport_north_arrow",
      viewportId,
      ...(spec.show !== undefined ? { show: spec.show } : {}),
      ...(spec.offset !== undefined ? { offsetMm: spec.offset === null ? null : { x: mm(spec.offset.x, "North arrow offset x"), y: mm(spec.offset.y, "North arrow offset y") } } : {}),
    });
  },
  /**
   * Moves a placed viewport on its sheet: `{ x, y }` is its new centre, `{ by: { x, y } }` moves it by that much.
   * Paper mm from the sheet's top-left corner, x right, y down (a positive `by.y` moves it down the sheet).
   * Returns the new centre in mm.
   */
  moveViewport(ctx: ScriptContext, viewportId: string, to: MoveViewportSpec): { readonly x: number; readonly y: number } {
    const center = onWorking(ctx, "documents.moveViewport", (m) => {
      const vp = m.elements[viewportId];
      if (vp?.kind !== "viewport") throw new ScriptRunError(`"${viewportId}" isn't a placed viewport: give the id documents.place returned, or one from documents.inspectSheetLayout.`);
      if ("by" in to) return { x: vp.center.x + mm(to.by.x, "Move by x"), y: vp.center.y + mm(to.by.y, "Move by y") };
      return { x: mm(to.x, "Viewport x"), y: mm(to.y, "Viewport y") };
    });
    ctx.edit({ type: "move_viewport", viewportId, center });
    return center;
  },
  /**
   * Takes a view off its sheet (the viewport `documents.place` returned). The view, and every note, tag
   * and dimension it owns, is untouched: place it again, on any sheet at any scale, and they print with it.
   */
  removeViewport(ctx: ScriptContext, viewportId: string): void {
    onWorking(ctx, "documents.removeViewport", (m) => {
      if (m.elements[viewportId]?.kind !== "viewport") throw new ScriptRunError(`"${viewportId}" isn't a placed viewport: give the id documents.place returned, or one from documents.inspectSheetLayout.`);
    });
    ctx.edit({ type: "remove_viewport", viewportId });
  },
  /** Edits a schedule view, one undo step per call: add / move / remove columns, filter, sort, group, totals. */
  editSchedule(ctx: ScriptContext, viewId: string, steps: EditSchedule["steps"]): void {
    ctx.edit({ type: "edit_schedule", viewId, steps });
  },
  /** Templates supplied by the add-ons enabled on this model. */
  scheduleTemplates(ctx: ScriptContext) {
    return onWorking(ctx, "documents.scheduleTemplates", () => scheduleTemplatesOf().map(({ id, addon, name, description }) => ({ id, addon, name, description })));
  },
  /**
   * A schedule view; returns its id. Put it on a sheet with `documents.place`.
   * Give an enabled `template` id, `classes` for the full format, or
   * `category` for a one-category list.
   */
  schedule(ctx: ScriptContext, spec: ScheduleSpec | ClassScheduleSpec | TemplateScheduleSpec): string {
    if (!("classes" in spec) && !("template" in spec)) refuseScheduleCategory(spec.category);
    const viewId = spec.id ?? ctx.id("schedule");
    const definition =
      "template" in spec || "classes" in spec
        ? onWorking(ctx, "documents.schedule", () => "template" in spec ? templateDefinition(spec) : classDefinition(spec, spec.name))
        : (() => {
            const v1Cols = spec.columns.map((entry, idx) => {
              if (typeof entry === "string") return { field: entry };
              if (entry && typeof entry === "object" && "field" in entry && typeof (entry as { field?: unknown }).field === "string") {
                const obj = entry as { field: string; heading?: unknown };
                return { field: obj.field, ...(typeof obj.heading === "string" ? { label: obj.heading } : {}) };
              }
              throw new ScriptRunError(
                `documents.schedule (category form): columns[${idx}] must be a field-name string (or { field, heading }), or use the classes: [...] form for column objects.`,
              );
            });
            const v1 = scheduleV1ToV2({
              category: spec.category,
              title: spec.title ?? spec.name,
              columns: v1Cols,
              ...(spec.itemize !== undefined ? { itemize: spec.itemize } : {}),
              ...(spec.graphics ? { graphics: spec.graphics } : {}),
            });
            return {
              ...v1,
              ...(spec.showAutoCount === false ? { showAutoCount: false } : {}),
              ...(spec.graphics ? { display: { ...v1.display, graphics: spec.graphics } } : {}),
              ...(spec.footerNotes && spec.footerNotes.length > 0 ? { footerNotes: [...spec.footerNotes] } : {}),
            };
          })();
    if ("classes" in spec || "template" in spec) onWorking(ctx, "documents.schedule", (model) => openRows(model, definition, viewId));
    ctx.edit({ type: "create_view", viewId, name: spec.name, viewType: "schedule", props: { scheduleV2: definition } });
    return viewId;
  },
  /**
   * Why a plan draws what it draws, read-only: for each element on the plan's level (and each reaching in from another
   * level) whether it is drawn, in ink or as halftone reference, or the reason it isn't; each placed tag and whether its
   * element is drawn; and findings that name the view setting responsible (no view range, no discipline, another
   * discipline's reference, other levels reaching in). The script must read the plan's elements and the views and
   * placed tags: `reads.kinds` with `view`, `drawing_item` and the kinds in the plan.
   */
  planVisibility(ctx: ScriptContext, plan: string): PlanVisibilityReport {
    return onWorking(ctx, "documents.planVisibility", (model) => {
      const view = viewIn(model, plan, "plan");
      const report = explainPlanVisibility(model, view.id);
      if (!report) throw new ScriptRunError(`${view.name} is a ${view.viewType.replace("_", " ")}, not a floor or ceiling plan.`);
      return report;
    });
  },
  /** A schedule's rows as numbers and formatted display strings (the model as the script has it so far): from `offset`, at most `limit` (default 200). Pass `{ units: "display" }` to also convert numeric `cells`/`totals` into each column's display unit. */
  scheduleRows(ctx: ScriptContext, schedule: string, window: ScheduleRowsOptions = {}): ScheduleRows {
    return onWorking(ctx, "documents.scheduleRows", (model) => {
      const view = viewIn(model, schedule, "schedule view");
      if (view.viewType !== "schedule") throw new ScriptRunError(`${view.name} is a ${view.viewType.replace("_", " ")}, not a schedule.`);
      const def = storedDefinition(view);
      const session = openRows(model, def, view.id, sliceOf(ctx));
      return rowsOut(
        view.name,
        session.window(Math.max(0, window.offset ?? 0), Math.min(Math.max(1, window.limit ?? 200), 2000)),
        def,
        model.settings?.unitSystem,
        window.units ?? "si",
      );
    });
  },
  /**
   * Edits cells on a list schedule through each column's kernel field writer —
   * supporting type-scoped `part_type` `typeParams` columns and grouped
   * (`itemize: false`) rows (updating all instances of the type or all items on
   * the grouped row in one script edit).
   */
  editScheduleCells(ctx: ScriptContext, schedule: string, edits: readonly ScheduleCellEditSpec[]): ScheduleCellEditResult {
    if (edits.length === 0) throw new ScriptRunError("editScheduleCells requires at least one cell edit.");
    const planned = onWorking(ctx, "documents.editScheduleCells", (model) => {
      const view = viewIn(model, schedule, "schedule view");
      if (view.viewType !== "schedule") throw new ScriptRunError(`${view.name} is a ${view.viewType.replace("_", " ")}, not a schedule.`);
      if (storedDefinition(view).source.kind === "static") {
        throw new ScriptRunError(`${view.name} is a static table: its cells are typed in, not read from elements. Change them with documents.editStaticTable(ctx, "${view.id}", { update: [{ row: 0, values: { <column key>: <value> } }] }).`);
      }
      const session = openRows(model, storedDefinition(view), view.id, sliceOf(ctx));
      const columns = session.rows().columns;
      const commands: Command[] = [];
      const affected = new Set<string>();
      const scopes = new Set<"instance" | "type">();
      for (const e of edits) {
        const col = columns.find((c) => c.id === e.column) ?? columns.find((c) => c.heading.toLowerCase() === e.column.toLowerCase());
        if (!col) throw new ScriptRunError(`No column "${e.column}" in schedule "${view.name}".`);
        const raw = typeof e.value === "object" && e.value !== null && "value" in e.value ? e.value.value : e.value;
        const plan = session.planEdit({ rowKey: e.row, columnId: col.id, value: raw });
        if (!plan.ok) throw new ScriptRunError(plan.reason);
        commands.push(...plan.commands);
        for (const id of plan.affectedElementIds) affected.add(id);
        scopes.add(plan.scope);
      }
      return { commands, affectedElementIds: [...affected], scopes: [...scopes] };
    });
    for (const cmd of planned.commands) ctx.edit(cmd);
    return { edited: edits.length, affectedElementIds: planned.affectedElementIds, scopes: planned.scopes };
  },
  /** Link cited activities to native stages in a planned-only report. Incomplete model slices never return stage totals. */
  mapConstructionActivities(ctx: ScriptContext, input: unknown): ActivityStageMap {
    const scope = sliceOf(ctx)?.complete === true ? "full" : "limited_slice";
    try { return onWorkingWithTouched(ctx, "documents.mapConstructionActivities", (model, touched) => reviewStageLinks(model, input, { scope, basis: touched.length ? "working_preview" : "model_revision" })); }
    catch (error) { throw new ScriptRunError(error instanceof Error ? error.message : String(error)); }
  },
  /** Content pin for an already-approved source snapshot. Does not approve a plan or change a model. */
  pinApprovedSchedule(snapshot: unknown): ScheduleBaselinePin {
    try { return pinPlannedBaseline(snapshot); }
    catch (error) { throw new ScriptRunError(error instanceof Error ? error.message : String(error)); }
  },
  /** Preview a new working implementation anchor with preparation held fixed. No dates are applied. */
  previewScheduleRebase(input: { readonly approved: unknown; readonly proposed: unknown; readonly targetAnchor: unknown; readonly logic?: unknown }): ScheduleRebasePreview {
    try { return reviewPlannedRebase(input); }
    catch (error) { throw new ScriptRunError(error instanceof Error ? error.message : String(error)); }
  },
  /** Read an exact native date candidate from saved stages without adding an edit. */
  reviewNativeStageDateRebase(ctx: ScriptContext, input: unknown): NativeStageDateRebaseReview {
    const slice = sliceOf(ctx);
    if (!slice || (!slice.complete && !slice.reads.kinds?.includes("construction_stage"))) {
      throw new ScriptRunError('Read the "construction_stage" kind to check the native stage dependencies.');
    }
    try { return reviewNativeStageDateRebase(sliceAsModel(slice), input); }
    catch (error) { throw new ScriptRunError(error instanceof Error ? error.message : String(error)); }
  },
  /** Queue the exact reviewed native dates for the usual human approval. Does not publish the schedule. */
  applyNativeStageDateRebase(ctx: ScriptContext, input: unknown, reviewedDigest: string): NativeStageDateRebaseReview {
    const review = documents.reviewNativeStageDateRebase(ctx, input);
    if (review.status === "blocked" || review.digest !== reviewedDigest) {
      throw new ScriptRunError("The rebase is blocked or no longer matches the saved review. Review it again before applying dates.");
    }
    if (review.status === "ready") {
      ctx.edit({ type: "apply_construction_stage_date_rebase", input: nativeStageDateRebaseInput.parse(input), reviewedDigest });
    }
    return review;
  },
  /** Re-evaluate the exact cell range exported by `mutiny schedule gantt --evidence`; never reads a file or writes a model. */
  reviewStyledGantt(cells: unknown, layout: unknown): StyledGanttReview {
    try { return reviewWorkbookGantt(readStyledGanttCells(cells), readStyledGanttLayout(layout)); }
    catch (error) { throw new ScriptRunError(error instanceof Error ? error.message : String(error)); }
  },
  /** Record a construction RFI, assumption, or field-verify question anchored to model elements or a plan point. */
  addQuestion(
    ctx: ScriptContext,
    spec: {
      readonly id?: string;
      readonly number?: string;
      readonly type?: "question" | "assumption" | "field_verify";
      readonly text: string;
      readonly askOf: string;
      readonly elementIds?: readonly string[];
      readonly point?: { readonly levelId: string; readonly position: { readonly x: number; readonly y: number } };
      /** Sheets, views and details the question is about ("see detail 4 on S-501"); each must exist. Not a pin: name elements or a point too. */
      readonly documentRefs?: readonly { readonly kind: "sheet" | "view" | "detail"; readonly id: string; readonly detail?: string }[];
      readonly blocksIssue?: boolean;
      readonly closeBy?: string;
    },
  ): string {
    const questionId = spec.id ?? ctx.id("q");
    ctx.edit({
      type: "add_question",
      questions: [
        {
          questionId,
          ...(spec.number ? { number: spec.number } : {}),
          ...(spec.type ? { type: spec.type } : {}),
          text: spec.text,
          askOf: spec.askOf,
          anchor: {
            ...(spec.elementIds?.length ? { elementIds: [...spec.elementIds] } : {}),
            ...(spec.point ? { point: { levelId: spec.point.levelId, position: { x: spec.point.position.x, y: spec.point.position.y } } } : {}),
            ...(spec.documentRefs?.length ? { documentRefs: spec.documentRefs.map((d) => ({ kind: d.kind, id: d.id, ...(d.detail ? { detail: d.detail } : {}) })) } : {}),
          },
          ...(spec.blocksIssue !== undefined ? { blocksIssue: spec.blocksIssue } : {}),
          ...(spec.closeBy ? { closeBy: spec.closeBy } : {}),
        },
      ],
    });
    return questionId;
  },
  /**
   * Record document conflicts as questions: for each, what source A says, what
   * source B says, which one the model follows until it is answered, and the
   * elements it affects (the question's members). Both sources stay on the
   * question; `documents.conflictTable` prints them. A conflict whose `id` is
   * already a question is reported in `alreadyRecorded`, not written again.
   */
  recordConflicts(ctx: ScriptContext, conflicts: readonly ConflictSpec[]): { readonly recorded: readonly { readonly questionId: string; readonly number: string; readonly about: string }[]; readonly alreadyRecorded: readonly string[] } {
    if (conflicts.length > 200) throw new ScriptRunError(`documents.recordConflicts takes up to 200 conflicts at a time; ${conflicts.length} were given.`);
    const existing = new Set<string>();
    const seen = new Set<string>();
    requireConflictQuestions(ctx);
    const elements = onWorking(ctx, "documents.recordConflicts", (m) => m.elements);
    const questions: Record<string, unknown>[] = [];
    const fresh: { questionId: string; about: string }[] = [];
    for (const c of conflicts) {
      const questionId = c.id?.trim() ?? ctx.id("q");
      if (seen.has(questionId)) throw new ScriptRunError("Repeated conflict id in this batch: " + questionId);
      seen.add(questionId);
      if (c.elementIds.length === 0) throw new ScriptRunError(`Name the elements the conflict "${c.about}" affects (elementIds); a conflict pinned to nothing can't be found from the model.`);
      let text: string, externalRefs: { provider: string; ref: string }[];
      try { text = conflictQuestionText(c); externalRefs = conflictRefs(c); }
      catch (error) { throw new ScriptRunError(error instanceof Error ? error.message : String(error)); }
      const prior = elements[questionId];
      if (prior) {
        // Match the kernel's trimmed IDs and first-occurrence order in anchorFrom.
        const members = [...new Set(c.elementIds.map(id => id.trim()))];
        const row = prior.kind === "question" && !("deleted" in prior && prior.deleted) ? conflictOf(prior) : null;
        if (!row || row.about !== c.about.trim() || row.askOf !== c.askOf.trim() ||
          (c.number !== undefined && row.number !== c.number.trim()) || row.follows !== (c.follows ?? null) ||
          row.a.source !== c.a.source.trim() || row.a.says !== c.a.says.trim() ||
          row.b.source !== c.b.source.trim() || row.b.says !== c.b.says.trim() ||
          row.elementIds.length !== members.length || row.elementIds.some((id, i) => id !== members[i])) {
          throw new ScriptRunError("Id " + questionId + " is already in use for a different record. Review it or use a new conflict id.");
        }
        existing.add(questionId);
        continue;
      }
      questions.push({ questionId, type: "question", ...(c.number !== undefined ? { number: c.number } : {}), text, askOf: c.askOf, anchor: { elementIds: [...c.elementIds] }, externalRefs });
      fresh.push({ questionId, about: c.about.trim() });
    }
    if (questions.length > 0) ctx.edit({ type: "add_question", questions });
    const recorded = onWorking(ctx, "documents.recordConflicts", (m) => fresh.map((f) => {
      const q = m.elements[f.questionId];
      if (q?.kind !== "question") throw new ScriptRunError(`The recorded conflict ${f.questionId} is missing from the working model.`);
      return { ...f, number: q.number };
    }));
    return { recorded, alreadyRecorded: [...existing] };
  },
  /** Every document conflict recorded with `documents.recordConflicts`, as rows and as a plain-text table. */
  conflictTable(ctx: ScriptContext): ConflictTable {
    requireConflictQuestions(ctx);
    return onWorking(ctx, "documents.conflictTable", (m) => conflictTable(m));
  },
  /** Record a vendor submittal package offered for specific model elements and specification/requirement references. */
  addSubmittal(
    ctx: ScriptContext,
    spec: {
      readonly id?: string;
      readonly title: string;
      readonly revision?: string;
      readonly elementIds?: readonly string[];
      readonly requirementRefs?: readonly string[];
      readonly items: readonly { readonly id: string; readonly label: string; readonly externalRefs?: readonly { readonly provider: string; readonly ref: string }[] }[];
    },
  ): string {
    const submittalId = spec.id ?? ctx.id("sub");
    ctx.edit({
      type: "add_submittal",
      submittalId,
      title: spec.title,
      ...(spec.revision ? { revision: spec.revision } : {}),
      offeredFor: {
        ...(spec.elementIds?.length ? { elementIds: [...spec.elementIds] } : {}),
        ...(spec.requirementRefs?.length ? { requirementRefs: [...spec.requirementRefs] } : {}),
      },
      items: spec.items.map((item) => ({
        id: item.id,
        label: item.label,
        ...(item.externalRefs?.length ? { externalRefs: item.externalRefs.map((r) => ({ provider: r.provider, ref: r.ref })) } : {}),
      })),
    });
    return submittalId;
  },
  /** Record an approved product / cut-sheet divergence from the contract design basis (never infers responsibility). */
  recordDivergence(
    ctx: ScriptContext,
    spec: {
      readonly id?: string;
      readonly elementIds?: readonly string[];
      readonly requirementRefs?: readonly string[];
      readonly approvedProduct: { readonly label: string; readonly submittalId?: string; readonly itemId?: string };
      readonly notes: string;
      readonly responsibleParty?: { readonly label: string; readonly ref?: string };
      readonly responsibilityNote?: string;
    },
  ): string {
    const divergenceId = spec.id ?? ctx.id("div");
    ctx.edit({
      type: "record_divergence",
      divergenceId,
      designBasis: {
        ...(spec.elementIds?.length ? { elementIds: [...spec.elementIds] } : {}),
        ...(spec.requirementRefs?.length ? { requirementRefs: [...spec.requirementRefs] } : {}),
      },
      approvedProduct: {
        label: spec.approvedProduct.label,
        ...(spec.approvedProduct.submittalId ? { submittalId: spec.approvedProduct.submittalId } : {}),
        ...(spec.approvedProduct.itemId ? { itemId: spec.approvedProduct.itemId } : {}),
      },
      notes: spec.notes,
      ...(spec.responsibleParty ? { responsibleParty: spec.responsibleParty } : {}),
      ...(spec.responsibilityNote ? { responsibilityNote: spec.responsibilityNote } : {}),
    });
    return divergenceId;
  },
  /** Trace every drawing sheet, RFI/question, vendor submittal, approved divergence, and Storybook determination linked to `elementIds`. */
  coordinationTrace(ctx: ScriptContext, elementIds: readonly string[]) {
    return onWorking(ctx, "documents.coordinationTrace", (model) => elementCoordinationTrace(model, elementIds));
  },
  /** Find every drawing sheet depicting any of `elementIds` (via plan/3D/section viewports, linked details, or direct anchors). */
  sheetsForElements(ctx: ScriptContext, elementIds: readonly string[]) {
    return onWorking(ctx, "documents.sheetsForElements", (model) => sheetsShowingElements(model, elementIds));
  },
  /** Reverse lookup for a drawing sheet: list every RFI, submittal, divergence, and Storybook decision anchored to elements on `sheetId`. */
  coordinationForSheet(ctx: ScriptContext, sheetId: string) {
    return onWorking(ctx, "documents.coordinationForSheet", (model) => coordinationRecordsForSheet(model, sheetId));
  },
  /** Check which RFIs, submittals, or divergences would be edited or orphaned if `touchedIds` are modified or `removedIds` deleted. */
  coordinationImpacts(ctx: ScriptContext, touchedIds: readonly string[], removedIds?: readonly string[]) {
    return onWorking(ctx, "documents.coordinationImpacts", (model) => coordinationImpactsFor(model, touchedIds, removedIds ?? []));
  },
  /** Unified chronological Storybook across determinations, RFIs, submittals, divergences, 4D stages, PE-issued deliverables, and optional host Change Orders — with fail-closed party-scoped private note filtering. */
  unifiedStorybook(ctx: ScriptContext, options?: UnifiedStorybookOptions): UnifiedStorybookResult {
    return onWorking(ctx, "documents.unifiedStorybook", (model) => unifiedStorybook(model, options));
  },
  /** Add or remove a typed cross-record link on any model record (`determination`, `question`, `submittal`, `divergence`, `construction_stage`, `issued_artifact`). Enforces the commercial firewall. */
  linkRecords(ctx: ScriptContext, recordId: string, link: RecordLink, options?: { readonly remove?: boolean }): string {
    ctx.edit({ type: "link_records", recordId, link, ...(options?.remove ? { remove: true } : {}) });
    return recordId;
  },
  /** Update `publicNote` and/or a party-scoped `privateNote` (`{ partyId, text }`) on any governed record kind. */
  setNotes(
    ctx: ScriptContext,
    recordId: string,
    notes: {
      readonly publicNote?: string | null;
      readonly privateNote?: { readonly partyId: string; readonly text: string | null; readonly updatedBy?: string; readonly updatedAt?: string };
    },
  ): string {
    ctx.edit({
      type: "set_record_notes",
      recordId,
      ...(notes.publicNote !== undefined ? { publicNote: notes.publicNote } : {}),
      ...(notes.privateNote !== undefined ? { privateNote: notes.privateNote } : {}),
    });
    return recordId;
  },
  /** Attach or remove a digest-pinned `DocumentEvidenceAnchor` (PDF page/crop, image region, or workbook cell range) on any governed record kind. */
  attachEvidence(ctx: ScriptContext, recordId: string, evidence: DocumentEvidenceAnchor, options?: { readonly remove?: boolean }): string {
    ctx.edit({ type: "attach_record_evidence", recordId, evidence, ...(options?.remove ? { remove: true } : {}) });
    return recordId;
  },
  /** Prepare public portable JSON from saved question and evidence pins. Saves and sends nothing. */
  prepareQuestionExchange(ctx: ScriptContext, choice: QuestionExchangeSelection): QuestionExchangePacket {
    const slice = sliceOf(ctx);
    if (!slice) throw new ScriptRunError("Read the saved question and its selected subject before preparing an exchange.");
    return prepareQuestionExchangePacket(sliceAsModel(slice), choice);
  },
  /** Draft a portable answer from a verified packet, without reading or editing a model. */
  prepareQuestionExchangeResponse(packet: unknown, claimedResponder: string, message: string): QuestionExchangeResponse {
    return prepareQuestionExchangeResponse(packet, claimedResponder, message);
  },
  /** Preview a native thread reply. A portable response never answers or closes the question. */
  attachQuestionExchangeResponse(ctx: ScriptContext, exchange: QuestionExchangeReplyInput): "queued" | "duplicate" {
    // Answers and replies share the sequence that assigns a native thread record its ID.
    const slice = sliceOf(ctx);
    if (!slice || !sliceHoldsAll(slice, QUESTION_ANSWER_KIND) || !sliceHoldsAll(slice, QUESTION_REPLY_KIND)) {
      throw new ScriptReadError('Add "question_answer" and "question_reply" to reads.kinds so the preview can number the reply and detect duplicates.');
    }
    const checked = onWorking(ctx, "documents.attachQuestionExchangeResponse", (model) => reviewQuestionExchangeReply(model, exchange));
    if (checked.status === "duplicate") return "duplicate";
    ctx.edit({ type: "reply_question", questionId: exchange.packet.question.id, text: checked.text, exchange });
    return "queued";
  },
  /** Record a PE-sealed formal deliverable (`drawing_set`, `calculation`, or `engineering_report`) with automatic incremental `Reliance` snapshot. Engineers sign issued deliverables only, never raw live models. */
  recordIssuedArtifact(
    ctx: ScriptContext,
    spec: {
      readonly id?: string;
      readonly artifactType: IssuedArtifactType;
      readonly title: string;
      readonly issueNumber: string;
      readonly lineageId?: string;
      readonly revision?: number;
      readonly contentDigest: string;
      readonly sealedBy: string;
      readonly licenceRef?: string;
      readonly sealedAt?: string;
      readonly discipline?: string;
      readonly sheetIds?: readonly string[];
      readonly elementIds?: readonly string[];
      readonly publicNote?: string;
      readonly privateNotes?: readonly PartyPrivateNote[];
      readonly links?: readonly RecordLink[];
      readonly evidence?: readonly DocumentEvidenceAnchor[];
    },
  ): string {
    const artifactId = spec.id ?? ctx.id("issued");
    const modelRev = onWorking(ctx, "documents.recordIssuedArtifact", (m) => m.revision);
    ctx.edit({
      type: "record_issued_artifact",
      artifactId,
      artifact: {
        artifactType: spec.artifactType,
        title: spec.title,
        issueNumber: spec.issueNumber,
        lineageId: spec.lineageId ?? "main",
        revision: spec.revision ?? modelRev,
        contentDigest: spec.contentDigest,
        sealedBy: spec.sealedBy,
        ...(spec.licenceRef ? { licenceRef: spec.licenceRef } : {}),
        sealedAt: spec.sealedAt ?? new Date().toISOString(),
        ...(spec.discipline ? { discipline: spec.discipline } : {}),
        ...(spec.sheetIds && spec.sheetIds.length > 0 ? { sheetIds: [...spec.sheetIds] } : {}),
        ...(spec.elementIds && spec.elementIds.length > 0 ? { elementIds: [...spec.elementIds] } : {}),
        ...(spec.publicNote ? { publicNote: spec.publicNote } : {}),
        ...(spec.privateNotes && spec.privateNotes.length > 0 ? { privateNotes: [...spec.privateNotes] } : {}),
        ...(spec.links && spec.links.length > 0 ? { links: [...spec.links] } : {}),
        ...(spec.evidence && spec.evidence.length > 0 ? { evidence: [...spec.evidence] } : {}),
      },
    });
    return artifactId;
  },
  /** Check incremental temporal validity (`Reliance`) on any governed record: returns `holds` or `may_not_hold` with exact changed elements or Code-of-Record shifts. */
  recordValidity(ctx: ScriptContext, recordId: string): Validity | null {
    return onWorking(ctx, "documents.recordValidity", (model) => recordValidityOf(model, recordId));
  },
  /** Stages a Storybook opening review using the normal model approval path. Does not cut or resize the opening. */
  recordOpeningReview(ctx: ScriptContext, spec: OpeningReviewSpec): string {
    const id = spec.id ?? ctx.id("opening-review");
    const command = onWorking(ctx, "documents.recordOpeningReview", (model) => planOpeningReview(model, id, spec));
    ctx.edit(command);
    return id;
  },
  /** Reads accepted, still-current reviews from the input snapshot. Unapplied script edits never become schedule rows. */
  reviewedOpenings(ctx: ScriptContext, activeDrawingIds?: readonly string[]): OpeningReviewSchedule {
    const slice = sliceOf(ctx);
    if (!slice || (!slice.complete && !slice.reads.kinds?.includes("determination"))) {
      throw new ScriptRunError('Read the "determination" kind to check competing opening reviews.');
    }
    return openingReviewSchedule(sliceAsModel(slice), activeDrawingIds);
  },
  /** Read an explicitly selected saved clarification round without opening files or making a decision. */
  reviewClarificationEvidence(ctx: ScriptContext, spec: ClarificationEvidenceReviewSpec): ClarificationEvidenceReview {
    const slice = sliceOf(ctx);
    if (!slice) throw new ScriptRunError("Open the saved question and its selected decisions before reviewing evidence.");
    return clarificationEvidenceReview(sliceAsModel(slice), spec);
  },
  /** Stamp a reusable Firm Decision Library template (`DecisionTemplateItem`) into this project's Storybook, pinning `libraryTemplateRef` and keeping firm-private QA checklists scoped to `firmPartyId`. */
  applyDecisionTemplate(
    ctx: ScriptContext,
    template: DecisionTemplateItem,
    spec: {
      readonly id?: string;
      readonly subject?: { readonly kind: "model" | "space" | "zone" | "element"; readonly id?: string };
      readonly value?: string | number | boolean;
      readonly decidedBy: string;
      readonly decidedAt?: string;
      readonly firmPartyId?: string;
      readonly publicNote?: string;
      readonly links?: readonly RecordLink[];
      readonly evidence?: readonly DocumentEvidenceAnchor[];
    },
  ): string {
    const determinationId = spec.id ?? ctx.id("det");
    const subject = spec.subject ?? { kind: template.subjectKind === "model" ? "model" : "model" };
    const privateNotes: PartyPrivateNote[] =
      template.firmPrivateNote && spec.firmPartyId
        ? [{ partyId: spec.firmPartyId, text: template.firmPrivateNote, updatedBy: spec.decidedBy, updatedAt: spec.decidedAt }]
        : [];
    ctx.edit({
      type: "record_determination",
      determinationId,
      subject,
      key: template.key,
      title: template.name,
      value: spec.value ?? template.defaultValue,
      ...(template.unit ? { unit: template.unit } : {}),
      reasoning: template.reasoning,
      ...(spec.publicNote ?? template.publicNote ? { publicNote: spec.publicNote ?? template.publicNote } : {}),
      ...(privateNotes.length > 0 ? { privateNotes } : {}),
      ...(spec.links && spec.links.length > 0 ? { links: [...spec.links] } : {}),
      ...(spec.evidence && spec.evidence.length > 0 ? { evidence: [...spec.evidence] } : {}),
      libraryTemplateRef: {
        id: template.id,
        revision: template.revision,
        ...(template.contentHash ? { contentHash: template.contentHash } : {}),
      },
      decidedBy: spec.decidedBy,
      ...(spec.decidedAt ? { decidedAt: spec.decidedAt } : {}),
      ...(template.edition ? { edition: template.edition } : {}),
      confidence: template.confidence,
    });
    return determinationId;
  },
  /** Extract a live project Storybook determination into a reusable Firm Decision Library template (`DecisionTemplateItem`). */
  exportDecisionTemplate(
    ctx: ScriptContext,
    determinationId: string,
    meta: {
      readonly id?: string;
      readonly name?: string;
      readonly discipline: string;
      readonly revision?: number;
      readonly firmPrivateNote?: string;
      readonly codeCitations?: readonly string[];
      readonly tags?: readonly string[];
    },
  ): DecisionTemplateItem {
    return onWorking(ctx, "documents.exportDecisionTemplate", (model) => {
      const el = model.elements[determinationId];
      if (!el || el.kind !== "determination") {
        throw new ScriptRunError(`No determination "${determinationId}" found to export as a Firm Decision Library template.`);
      }
      return decisionTemplateFromDetermination(el.determination, meta);
    });
  },
  /** Record a project Code Reference / Code Study (`rule` record) in the author's own words (never copyrighted code text), optionally anchored to specific model elements/spaces and linked to Storybook decisions or RFIs. Works alongside any external `kernel.requirements_source` provider. */
  addCodeReference(
    ctx: ScriptContext,
    spec: {
      readonly ruleId?: string;
      readonly title: string;
      readonly summary: string;
      readonly discipline: string;
      readonly citation: { readonly instrument: string; readonly edition: string; readonly section: string; readonly jurisdiction?: string; readonly adoptedAs?: string };
      readonly elementIds?: readonly string[];
      readonly spaceIds?: readonly string[];
      readonly verifiedBy?: string;
      readonly verifiedAt?: string;
      readonly sourceRef?: { readonly provider: string; readonly ref: string };
      readonly publicNote?: string;
      readonly privateNotes?: readonly PartyPrivateNote[];
      readonly links?: readonly RecordLink[];
      readonly evidence?: readonly DocumentEvidenceAnchor[];
    },
  ): string {
    const ruleId = spec.ruleId?.trim() || ctx.id("code-ref");
    const anchors = [
      ...(spec.elementIds ?? []).map((id) => ({ kind: "element" as const, id })),
      ...(spec.spaceIds ?? []).map((id) => ({ kind: "space" as const, id })),
    ];
    ctx.edit({
      type: "add_local_rule",
      rule: {
        ruleId,
        title: spec.title,
        summary: spec.summary,
        discipline: spec.discipline,
        citation: spec.citation,
        reads: [],
        produces: [],
        manual: true,
        verification: spec.verifiedBy
          ? { status: "verified", by: spec.verifiedBy, at: spec.verifiedAt ?? new Date().toISOString() }
          : { status: "unverified" },
        ...(anchors.length > 0 ? { appliesAt: { anchors } } : {}),
        ...(spec.sourceRef ? { sourceRef: spec.sourceRef } : {}),
        ...(spec.publicNote ? { publicNote: spec.publicNote } : {}),
      },
    });
    const recordId = `rule:${ruleId}`;
    for (const lnk of spec.links ?? []) {
      ctx.edit({ type: "link_records", recordId, link: lnk });
    }
    for (const ev of spec.evidence ?? []) {
      ctx.edit({ type: "attach_record_evidence", recordId, evidence: ev });
    }
    for (const pn of spec.privateNotes ?? []) {
      ctx.edit({ type: "set_record_notes", recordId, privateNote: pn });
    }
    return recordId;
  },
  /** Before sharing, issuing or exporting: how many private notes a reader would not see. Counts only, never note text. Omit the party for an outside audience. */
  audienceWithheld(ctx: ScriptContext, readerPartyId?: string | null): AudienceWithheld {
    const party = readerPartyId ?? null;
    const slice = sliceOf(ctx);
    return onWorking(ctx, "documents.audienceWithheld", (model) => {
      const live = withheldFor(model, { readerPartyId: party });
      if (slice && !slice.includePrivateNotes && slice.audienceWithheld) {
        const base = party ? (slice.audienceWithheld.byParty?.[party] ?? slice.audienceWithheld.outside) : slice.audienceWithheld.outside;
        return { records: base.records + live.records, notes: base.notes + live.notes };
      }
      return live;
    });
  },
  /** List all project Code References / Studies from both local `rule` records and any bound external `kernel.requirements_source` provider snapshots, optionally filtered by discipline or element id. */
  codeReferences(ctx: ScriptContext, options?: { readonly discipline?: string; readonly elementId?: string }) {
    return onWorking(ctx, "documents.codeReferences", (model) => {
      const local = Object.values(model.elements)
        .filter((el) => el.kind === "rule" && !("deleted" in el && el.deleted))
        .map((el) => {
          const r = (el as Extract<typeof el, { kind: "rule" }>).rule;
          return {
            id: el.id,
            provider: r.sourceRef?.provider ?? "local",
            ruleId: r.ruleId,
            title: r.title,
            summary: r.summary,
            discipline: r.discipline,
            citation: `${r.citation.instrument} ${r.citation.edition} §${r.citation.section}`,
            verification: r.verification.status,
            anchorIds: (r.appliesAt?.anchors ?? []).flatMap((a) => (a.id ? [a.id] : [])),
            linksCount: Array.isArray(r.links) ? r.links.length : 0,
            evidenceCount: Array.isArray(r.evidence) ? r.evidence.length : 0,
          };
        });
      const external = boundSnapshots(model.modelId).flatMap((snap) =>
        snap.rules.map((r) => ({
          id: `ext:${snap.source.id}:${r.ruleId}`,
          provider: snap.source.id,
          ruleId: r.ruleId,
          title: r.title,
          summary: r.summary,
          discipline: r.discipline,
          citation: `${r.citation.instrument} ${r.citation.edition} §${r.citation.section}`,
          verification: r.verification.status,
          anchorIds: (r.appliesAt?.anchors ?? []).flatMap((a) => (a.id ? [a.id] : [])),
          linksCount: Array.isArray(r.links) ? r.links.length : 0,
          evidenceCount: Array.isArray(r.evidence) ? r.evidence.length : 0,
        })),
      );
      return [...local, ...external].filter((row) => {
        if (options?.discipline && row.discipline !== options.discipline) return false;
        if (options?.elementId && !row.anchorIds.includes(options.elementId)) return false;
        return true;
      });
    });
  },
  /** What a schedule can list and show: every class (no argument), or one/more named classes, always including each class's fields and relationships. */
  scheduleFields(ctx: ScriptContext, classes?: string | readonly string[]): readonly ScheduleClassFields[] {
    return onWorking(ctx, "documents.scheduleFields", () => {
      const registry = fieldProviderRegistry();
      const requested = typeof classes === "string" ? [classes] : classes;
      const ids = requested && requested.length > 0 ? requested : registry.listClasses().map((c) => c.id);
      return ids.map((id) => {
        const cls = registry.getClass(id);
        if (!cls) throw new ScriptRunError(`No schedule class "${id}". documents.scheduleFields(ctx) lists them.`);
        return {
          id,
          label: cls.label,
          fields: registry.fieldsFor(id).map((f) => ({ path: f.path, label: f.label, valueType: String(f.valueType), ...(f.kind ? { kind: String(f.kind) } : {}), ...(f.unit ? { unit: String(f.unit) } : {}), ...(f.aggregation && f.aggregation !== "none" ? { totals: String(f.aggregation) } : {}) })),
          relationships: registry.relationshipsFor(id).map((r) => ({ id: r.id, label: r.label, to: String(r.to) })),
        };
      });
    });
  },
  /**
   * Tags every element of these categories in a view, each head placed clear
   * of the others, of notes and dimensions, and on a plan of the words the
   * plan prints on its own (a panel's working space name, an equipment mark, a
   * member's size), moving off on its leader when nothing near is clear, as one edit. Members (beams,
   * columns, walls, slabs, footings) print their mark; a line member's tag sits
   * at midspan, on the member itself when it is wide enough on paper to hold it
   * (a double tee whose neighbours abut it). Returns how many it tagged, what it skipped (with why, and a
   * `code` for a member with no mark or a piece already tagged), and any tag
   * that had to sit across a grid line or section cut (with their ids) or the
   * plan's own words.
   */
  autoTag(ctx: ScriptContext, spec: AutoTagSpec): { readonly tagged: number; readonly skipped: readonly { readonly elementId: string; readonly reason: string; readonly code?: "no_mark" | "same_piece" }[]; readonly crossing: readonly { readonly elementId: string; readonly crosses: readonly string[] }[] } {
    const { view, plan } = onWorking(ctx, "documents.autoTag", (model) => {
      const v = viewIn(model, spec.view, "view");
      return {
        view: v,
        plan: planAutoTags(model, v.id, {
          categories: spec.categories,
          leader: spec.leaders ?? "when_away",
          skipTagged: !(spec.includeTagged ?? false),
          idPrefix: ctx.id("atag"),
          ...(spec.textHeight ? { textSizeMm: mm(spec.textHeight, "Tag text height") } : {}),
          ...(spec.styleId ? { styleId: spec.styleId } : {}),
          ...(spec.only ? { onlyElementIds: new Set(spec.only) } : {}),
          ...(spec.dedupeBy ? { dedupeBy: spec.dedupeBy } : {}),
        }),
      };
    });
    const items = plan.items.slice(0, 500);
    for (const it of items) ctx.edit({ type: "add_drawing_item", itemId: it.itemId, ownerId: view.id, shape: "tag", points: [it.at], tag: it.tag });
    return { tagged: items.length, skipped: plan.skipped, crossing: items.flatMap((it) => (it.crosses ? [{ elementId: it.elementId, crosses: it.crosses }] : [])) };
  },
  /**
   * Dimensions runs, walls or grid lines in a plan or section as one edit;
   * every dimension follows its elements. A grid chain sits just inside the
   * grid bubbles (top or left by default; `side` or `at` to choose), and
   * `overall: true` adds the first-to-last dimension further out.
   */
  autoDimension(ctx: ScriptContext, spec: AutoDimensionSpec): void {
    const command = onWorking(ctx, "documents.autoDimension", (model) => {
      const v = viewIn(model, spec.view, "view");
      return autoDimensionCommand(model, v.id, v, spec.elements, {
        mode: spec.mode,
        ...(spec.direction ? { direction: spec.direction } : {}),
        ...(spec.offset ? { offsetMm: mm(spec.offset, "Dimension offset") } : {}),
        ...(spec.side !== undefined ? { side: spec.side } : {}),
        ...(spec.at ? { at: { x: mm(spec.at.x, "Dimension line x"), y: mm(spec.at.y, "Dimension line y") } } : {}),
        ...(spec.overall ? { overall: true } : {}),
        ...(spec.overallSpacing ? { overallSpacingMm: mm(spec.overallSpacing, "Overall spacing") } : {}),
        idPrefix: ctx.id("adim"),
      });
    });
    if (typeof command === "string") throw new ScriptRunError(command);
    ctx.editSteps(command);
  },
  /** Packs a sheet's viewports into its drawing area (the editor's Arrange), as one edit. Returns how many moved. */
  packSheet(ctx: ScriptContext, sheet: string, spec: PackSheetSpec = {}): { readonly moved: number } {
    const planned = onWorking(ctx, "documents.packSheet", (model) => sheetLayoutCommand(model, sheetIdIn(model, sheet), { mode: spec.mode ?? "pack", ...(spec.columns ? { columns: spec.columns } : {}), ...(spec.fitScales ? { fitScales: true } : {}), ...(spec.minScale ? { minScale: spec.minScale } : {}), ...(spec.order ? { order: spec.order } : {}), ...(spec.gap ? { gapMm: mm(spec.gap, "Gap") } : {}) }));
    if (planned.command) ctx.editSteps(planned.command);
    return { moved: planned.layout.moves.length };
  },
  /** Every live diagram kind available from the model's active packs (`"one_line"`, `"electrical_riser"`, `"electrical.controls_diagram"`, `"plumbing_riser"`, …). */
  diagramKinds(ctx: ScriptContext): readonly { readonly kind: StoredDiagramKind; readonly label: string }[] {
    return onWorking(ctx, "documents.diagramKinds", () => diagramKinds());
  },
  /** A live diagram view derived from the model by any active pack (`documents.diagramKinds(ctx)` lists available kinds). Returns the view's id. */
  diagram(ctx: ScriptContext, spec: LiveDiagramSpec): string {
    const viewId = spec.id ?? ctx.id("view");
    const hints = mergeDiagramHints(spec);
    ctx.edit({ type: "create_view", viewId, name: spec.name, viewType: "detail", props: { diagram: { kind: spec.kind, ...(hints ? { hints } : {}) } } });
    return viewId;
  },
  /**
   * Repositions a live diagram callout label (`textKey`) and/or sets its leader `elbow` and host-constrained `anchor` point (drawing mm).
   * Pass `null` to reset that label and its leader back to automatic layout.
   */
  setDiagramLabel(
    ctx: ScriptContext,
    viewRef: string,
    textKey: string,
    spec:
      | null
      | {
          readonly dx?: number | Measure;
          readonly dy?: number | Measure;
          readonly leader?: boolean;
          readonly elbow?: { readonly x: number | Measure; readonly y: number | Measure } | null;
          readonly anchor?: { readonly x: number | Measure; readonly y: number | Measure } | null;
        },
  ): void {
    const toMm = (v: number | Measure): number => (typeof v === "number" ? v : measureIn(v, "mm"));
    const { viewId, nextDiagram } = onWorking(ctx, "documents.setDiagramLabel", (m) => {
      const views = Object.values(m.elements).filter((el): el is Extract<typeof el, { kind: "view" }> => el.kind === "view" && !el.deleted);
      const low = viewRef.trim().toLowerCase();
      const view = views.find((v) => v.id === viewRef) ?? views.find((v) => v.name.trim().toLowerCase() === low);
      if (!view?.props?.diagram) throw new ScriptRunError(`Diagram view "${viewRef}" was not found or is not a live diagram.`);
      const hints = view.props.diagram.hints ?? {};
      const offsets = { ...(hints.textOffsets ?? {}) };
      if (spec === null) {
        delete offsets[textKey];
      } else {
        const cur = offsets[textKey] ?? { dx: 0, dy: 0 };
        const dx = spec.dx !== undefined ? Math.round(toMm(spec.dx) * 10) / 10 : cur.dx;
        const dy = spec.dy !== undefined ? Math.round(toMm(spec.dy) * 10) / 10 : cur.dy;
        const deltaX = dx - cur.dx;
        const deltaY = dy - cur.dy;
        const anchor = spec.anchor === undefined ? cur.anchor : spec.anchor === null ? undefined : { x: Math.round(toMm(spec.anchor.x) * 10) / 10, y: Math.round(toMm(spec.anchor.y) * 10) / 10 };
        let elbow: { x: number; y: number } | undefined;
        if (spec.elbow === null) {
          elbow = undefined;
        } else if (spec.elbow !== undefined) {
          elbow = { x: Math.round(toMm(spec.elbow.x) * 10) / 10, y: Math.round(toMm(spec.elbow.y) * 10) / 10 };
        } else if (cur.elbow) {
          // Mirror interactive DiagramLayer/textOffsetCommand behavior: translate existing elbow with label moves,
          // and slide 90°-aligned elbows when moving the anchor point without an explicit elbow override.
          let ex = cur.elbow.x + deltaX;
          let ey = cur.elbow.y + deltaY;
          if (anchor && cur.anchor && deltaX === 0 && deltaY === 0) {
            if (Math.abs(cur.elbow.x - cur.anchor.x) <= 1.5) ex = anchor.x;
            if (Math.abs(cur.elbow.y - cur.anchor.y) <= 1.5) ey = anchor.y;
          }
          elbow = { x: Math.round(ex * 10) / 10, y: Math.round(ey * 10) / 10 };
        }
        const leader = spec.leader !== undefined ? spec.leader : cur.leader;
        if (Math.hypot(dx, dy) < 0.2 && elbow === undefined && anchor === undefined && leader === undefined) {
          delete offsets[textKey];
        } else {
          offsets[textKey] = {
            dx,
            dy,
            ...(leader !== undefined ? { leader } : {}),
            ...(elbow ? { elbow } : {}),
            ...(anchor ? { anchor } : {}),
          };
        }
      }
      return {
        viewId: view.id,
        nextDiagram: {
          ...view.props.diagram,
          hints: {
            ...hints,
            textOffsets: offsets,
          },
        },
      };
    });
    ctx.edit({ type: "set_view_properties", viewId, props: { diagram: nextDiagram } });
  },
  /** A one-line, riser, or live pack diagram in a new drafting view; returns the view's id. Put it on a sheet with `documents.place`. */
  oneLine(ctx: ScriptContext, spec: OneLineDiagramSpec): string {
    const viewId = spec.id ?? ctx.id("view");
    if ("live" in spec) {
      const hints = mergeDiagramHints(spec);
      ctx.edit({ type: "create_view", viewId, name: spec.name, viewType: "detail", props: { diagram: { kind: spec.live, ...(hints ? { hints } : {}) } } });
      return viewId;
    }
    const layout = layoutOneLine(spec.diagram);
    ctx.edit({ type: "create_view", viewId, name: spec.name, viewType: "detail", props: { scale: 1 } });
    for (const step of oneLineCommands(viewId, layout, ctx.id("sld"), ONE_LINE_TEXT_MM)) ctx.edit(step);
    ctx.edit(oneLineCropCommand(viewId, layout));
    return viewId;
  },
  /** The form schedule kinds the model's add-ons offer, and whether each is bound to one element (a panel). */
  formKinds(ctx: ScriptContext): readonly { readonly kind: string; readonly boundToElement: boolean }[] {
    return onWorking(ctx, "documents.formKinds", () => formScheduleKinds().map((kind) => ({ kind, boundToElement: isBoundFormKind(kind) })));
  },
  /** A form schedule view with the add-on's built-in form; returns its id. Put it on a sheet with `documents.place`. Leave name off and a schedule of one element is named for that element. */
  formSchedule(ctx: ScriptContext, spec: FormScheduleSpec): string {
    const viewId = spec.id ?? ctx.id("schedule");
    const planned = onWorking(ctx, "documents.formSchedule", (model) => {
      if (!formScheduleKinds().includes(spec.kind)) throw new ScriptRunError(`No form schedule "${spec.kind}" on this model. documents.formKinds(ctx) lists them.`);
      const resolvedElementId = resolveFormScheduleElementId(spec);
      if (isBoundFormKind(spec.kind) && !resolvedElementId) {
        throw new ScriptRunError(`A ${spec.kind} schedule is the schedule of one element: pass element or elementId (an element id string or { id } handle).`);
      }
      const formSchedule = {
        kind: spec.kind,
        ...(resolvedElementId ? { elementId: resolvedElementId } : {}),
        template: builtinFormTemplate(spec.kind),
        ...(spec.rules ? { rules: spec.rules } : {}),
        ...(spec.graphics ? { graphics: spec.graphics } : {}),
      };
      return { formSchedule, name: formScheduleViewName(model, spec) };
    });
    ctx.edit({ type: "create_view", viewId, name: planned.name, viewType: "schedule", props: { formSchedule: planned.formSchedule } });
    return viewId;
  },
  /** The 2D detail library: components (with their default size, mm), hatch and line patterns, line styles and weights. */
  detailLibrary(ctx: ScriptContext) {
    return onWorking(ctx, "documents.detailLibrary", () => ({
      components: detailComponents().map((c) => ({ id: c.id, name: c.name, category: c.category, widthMm: c.widthMm, heightMm: c.heightMm, linear: c.linear === true })),
      hatchPatterns: HATCH_PATTERNS,
      linePatterns: LINE_PATTERNS,
      lineStyles: DETAIL_LINE_STYLES.map((x) => ({ id: x.id, name: x.name })),
      lineWeights: LINE_WEIGHTS_2D,
    }));
  },
  /** Lists registered 2D detail assemblies (`DETAIL_ASSEMBLY_POINT`) from active packs, optionally filtered by discipline, category, or search text. */
  detailAssemblies(ctx: ScriptContext, filter?: DetailAssemblyFilterSpec): readonly DetailAssemblySummary[] {
    return onWorking(ctx, "documents.detailAssemblies", () =>
      detailAssemblies(filter).map((a) => ({
        id: a.id,
        name: a.name,
        discipline: a.discipline,
        category: a.category,
        widthMm: a.widthMm,
        heightMm: a.heightMm,
        ...(a.defaultScale !== undefined ? { defaultScale: a.defaultScale } : {}),
        ...(a.standardRef !== undefined ? { standardRef: a.standardRef } : {}),
      })),
    );
  },
  /**
   * Reads a drawn detail view as a reusable drawing definition (the same one the editor's "Save as reusable detail" uses).
   * Returns `{ ok: false, message, unsupported }` and captures nothing when the view holds something a reusable detail cannot carry
   * (tags, callouts, clouds, figures, markups, plain-text notes); it never drops content silently.
   */
  captureDetailAssembly(ctx: ScriptContext, viewRef: string, opts: CaptureDetailOptions): CapturedDetailAssembly {
    return onWorking(ctx, "documents.captureDetailAssembly", (model) => {
      const viewId = detailOwnerIdIn(model, viewRef);
      const slice = sliceOf(ctx);
      // Views created here are complete even when the script starts with no reads.
      if (slice?.elements[viewId] && !opts.itemIds && !sliceHoldsAll(slice, "drawing_item")) {
        throw new ScriptReadError('Include "drawing_item" in reads.kinds to save the whole detail, or select specific itemIds.');
      }
      const out = captureDetailAssembly(model, viewId, opts);
      if (out.ok) return { ok: true, definition: out.definition, itemCount: out.itemCount, notices: out.notices };
      return { ok: false, message: out.message, unsupported: out.unsupported.map((u) => ({ itemId: u.itemId, shape: u.shape, message: u.reason })) };
    });
  },
  /**
   * Draws a detail as an SVG picture without placing it: a registered assembly id, or a whole drawing definition
   * (from `captureDetailAssembly` or a library item). Throws, in words, when the drawing is not valid.
   */
  detailAssemblyPreview(ctx: ScriptContext, assembly: string | DetailAssemblyDef): DetailAssemblyPreviewResult {
    return onWorking(ctx, "documents.detailAssemblyPreview", (model) => {
      const def = typeof assembly === "string" ? detailAssemblyById(assembly) : assembly;
      if (!def) throw new ScriptRunError(`Detail assembly "${String(assembly)}" is not registered in active packs. Call documents.detailAssemblies(ctx) to list available assemblies.`);
      const out = detailAssemblyPreview(def, unitSystemOf(model));
      if (!out.ok) throw new ScriptRunError(out.message);
      return { svg: out.svg, widthMm: out.widthMm, heightMm: out.heightMm };
    });
  },
  /**
   * Expands a registered 2D detail assembly onto a detail view or sheet via `detailAssemblyCommands`; returns created item ids.
   * `assembly` is a registered assembly id, or a whole drawing definition (from `captureDetailAssembly` or a library item).
   */
  placeDetailAssembly(
    ctx: ScriptContext,
    ownerRef: string,
    assemblyId: string | DetailAssemblyDef,
    opts?: PlaceDetailAssemblyOptions,
  ): readonly string[] {
    const idPrefix = opts?.idPrefix?.trim() || ctx.id("dtl");
    const origin = opts?.origin
      ? {
          x: lengthMm(opts.origin.x, "Detail assembly origin x"),
          y: lengthMm(opts.origin.y, "Detail assembly origin y"),
        }
      : { x: 0, y: 0 };
    const steps = onWorking(ctx, "documents.placeDetailAssembly", (model) => {
      const ownerId = detailOwnerIdIn(model, ownerRef);
      let assembly: DetailAssemblyDef | undefined;
      if (typeof assemblyId === "string") assembly = detailAssemblyById(assemblyId);
      else {
        const problems = detailAssemblyDefProblems(assemblyId);
        if (problems.length > 0) throw new ScriptRunError(`The detail drawing is not valid: ${problems.join("; ")}`);
        assembly = assemblyId;
      }
      if (!assembly) {
        throw new ScriptRunError(
          `Detail assembly "${String(assemblyId)}" is not registered in active packs. Call documents.detailAssemblies(ctx) to list available assemblies.`,
        );
      }
      const placed = detailAssemblyCommands(assembly, {
        ownerId,
        idPrefix,
        origin,
        ...(opts?.scale !== undefined ? { scale: opts.scale } : {}),
        ...(opts?.rotationDeg !== undefined ? { rotationDeg: opts.rotationDeg } : {}),
        detailGroup: opts?.detailGroup ?? idPrefix,
      });
      if (opts?.source === undefined) return placed;
      const owner = model.elements[ownerId];
      if (owner?.kind !== "view" || owner.viewType !== "detail") throw new ScriptRunError("A library source can only be recorded on a detail view, not a sheet.");
      if (owner.props?.detailSource || detailViewItems(model, ownerId).length > 0) throw new ScriptRunError("Record a source only on an empty detail view. Use updatePlacedDetail to revise an existing copy.");
      if (opts.scale !== undefined && opts.scale !== 1 || opts.rotationDeg) throw new ScriptRunError("Place a detail at scale 1 and no rotation to record its library source; a resized or turned copy no longer matches the library drawing.");
      return [...placed, { type: "set_view_properties", viewId: ownerId, props: { detailSource: { ...opts.source, placedDigest: detailDrawingDigest(assembly) } } }] as typeof placed;
    });
    const createdIds: string[] = [];
    for (const step of steps) {
      ctx.edit(step);
      if ("itemId" in step && typeof step.itemId === "string") createdIds.push(step.itemId);
    }
    return createdIds;
  },
  /**
   * Whether a detail view still matches the library drawing it was placed from: `none` (no source recorded),
   * `unchanged`, or `modified` (changed here since it was placed), with the recorded source (item, scope, revision, hash).
   */
  placedDetailState(ctx: ScriptContext, viewRef: string): PlacedDetailState {
    return onWorking(ctx, "documents.placedDetailState", (model) => {
      const state = detailLocalState(model, detailOwnerIdIn(model, viewRef));
      return state.state === "none" ? { state: "none" } : { state: state.state, source: state.source };
    });
  },
  /**
   * Replaces a placed detail's drawing with a newer definition and moves its recorded source to `source`, as one edit.
   * Refuses, naming what would be lost, when the copy was changed here, unless `replaceLocalChanges: true`.
   * Nothing is merged and the library item is never read or changed.
   */
  updatePlacedDetail(ctx: ScriptContext, viewRef: string, definition: DetailAssemblyDef, source: DetailSourceInput, opts?: { readonly replaceLocalChanges?: boolean }): { readonly itemCount: number } {
    const planned = onWorking(ctx, "documents.updatePlacedDetail", (model) => {
      const viewId = detailOwnerIdIn(model, viewRef);
      const state = detailLocalState(model, viewId);
      if (state.state === "none") throw new ScriptRunError("This detail view has no recorded library source, so there is nothing to update. Place a library detail with a source first.");
      if (state.state === "modified" && opts?.replaceLocalChanges !== true) {
        throw new ScriptRunError("This detail was changed here after it was placed, and updating would replace those changes. Pass replaceLocalChanges: true to replace them, or save the changed copy as its own detail first.");
      }
      const out = detailUpdateCommand(model, viewId, definition, { idPrefix: ctx.id("upd"), replaceLocalChanges: opts?.replaceLocalChanges === true, source: { ...source, placedDigest: detailDrawingDigest(definition) } });
      if (!out.ok) throw new ScriptRunError(out.message);
      return out.command.commands as readonly Record<string, unknown>[];
    });
    for (const step of planned) ctx.edit(step as never);
    return { itemCount: definition.items.length };
  },
  /** Lists available specification sheets, live discipline legends, and 2D detail assemblies from the built-in library and active packs. */
  sheetContentLibrary(ctx: ScriptContext, filter?: SheetContentLibraryFilter): readonly SheetContentLibrarySummary[] {
    return onWorking(ctx, "documents.sheetContentLibrary", () => {
      const bundle = builtinLibraryBundle();
      const entries: SheetContentLibrarySummary[] = [];
      const seenAssemblyIds = new Set<string>();

      for (const raw of bundle.specSheets ?? []) {
        const parsed = specSheetItemSchema.safeParse(raw);
        if (!parsed.success || parsed.data.deprecated) continue;
        const item = parsed.data;
        entries.push({
          kind: "spec_sheet",
          id: item.id,
          name: item.name,
          discipline: item.discipline ?? "general",
          subtitle: item.codeBasis ?? item.description ?? (item.csiDivision ? `CSI Division ${item.csiDivision}` : "Specification sheet"),
        });
      }

      for (const raw of bundle.standardLegends ?? []) {
        const parsed = standardLegendItemSchema.safeParse(raw);
        if (!parsed.success || parsed.data.deprecated) continue;
        const item = parsed.data;
        entries.push({
          kind: "standard_legend",
          id: item.id,
          name: item.name,
          discipline: item.discipline ?? item.definition.discipline ?? "general",
          subtitle: item.description ?? "Live model-driven symbol and system legend",
        });
      }

      for (const raw of bundle.detailAssemblies ?? []) {
        const parsed = detailAssemblyItemSchema.safeParse(raw);
        if (!parsed.success || parsed.data.deprecated) continue;
        const item = parsed.data;
        const assembly = detailAssemblyOf(item, detailAssemblyById);
        if (!assembly) continue;
        seenAssemblyIds.add(assembly.id);
        entries.push({
          kind: "detail_assembly",
          id: item.id,
          name: item.name,
          discipline: item.discipline ?? assembly.discipline,
          subtitle: assembly.standardRef ?? item.description ?? assembly.description ?? assembly.category,
          assemblyId: assembly.id,
        });
      }

      for (const assembly of detailAssemblies()) {
        if (seenAssemblyIds.has(assembly.id)) continue;
        seenAssemblyIds.add(assembly.id);
        entries.push({
          kind: "detail_assembly",
          id: `assembly:${assembly.id}`,
          name: assembly.name,
          discipline: assembly.discipline,
          subtitle: assembly.standardRef ?? assembly.description ?? assembly.category,
          assemblyId: assembly.id,
        });
      }

      if (!filter) return entries;
      const wantKind = filter.kind;
      const wantDiscipline = filter.discipline?.trim().toLowerCase();
      const needle = filter.search?.trim().toLowerCase();
      return entries.filter((entry) => {
        if (wantKind && entry.kind !== wantKind) return false;
        if (wantDiscipline && entry.discipline.toLowerCase() !== wantDiscipline) return false;
        if (needle) {
          const hay = `${entry.id} ${entry.name} ${entry.subtitle} ${entry.discipline} ${entry.kind}`.toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      });
    });
  },
  /** A tag on one element in a plan view; returns the tag's id. */
  tag(ctx: ScriptContext, spec: TagSpec): string {
    const itemId = spec.id ?? ctx.id("tag");
    // A saved 3D view: it must be locked, and the leader's landing point is a place on the element's body.
    const anchor3d = onWorking(ctx, "documents.tag", (model) => {
      const view = model.elements[spec.view];
      if (view?.kind !== "view" || view.viewType !== "three_d") {
        if (spec.anchor3d !== undefined) throw new ScriptRunError("documents.tag: anchor3d is for a tag on a saved 3D view. In a plan or a section use anchorPoint (a point on the drawing) or anchorT (along a run).");
        return undefined;
      }
      view3dForAnnotation(view, "documents.tag");
      if (spec.anchor3d === undefined) return undefined;
      const on = resolveModel3dTarget(model, view, { element: spec.element, at: spec.anchor3d }, "Tag anchor3d").anchor;
      return on.point;
    });
    const elbow =
      spec.elbow === "auto"
        ? ("auto" as const)
        : spec.elbow
          ? { x: mm(spec.elbow.x, "Tag elbow x"), y: mm(spec.elbow.y, "Tag elbow y") }
          : undefined;
    ctx.edit({
      type: "add_drawing_item",
      itemId,
      ownerId: spec.view,
      shape: "tag",
      points: [{ x: mm(spec.at.x, "Tag x"), y: mm(spec.at.y, "Tag y") }],
      tag: {
        elementId: spec.element,
        template: spec.template ?? (spec.fields ? "fields" : "auto"),
        leader: spec.leader ?? true,
        ...(spec.fields ? { fields: [...spec.fields] } : {}),
        ...(spec.leaderOverride !== undefined ? { leaderOverride: spec.leaderOverride } : {}),
        ...(spec.mask !== undefined ? { mask: spec.mask } : {}),
        ...(spec.textSizeMm !== undefined ? { textSizeMm: spec.textSizeMm } : {}),
        ...(spec.styleId !== undefined ? { styleId: spec.styleId } : {}),
        ...(elbow !== undefined ? { elbow } : {}),
        ...(spec.anchorT !== undefined ? { anchorT: spec.anchorT } : {}),
        ...(spec.anchorPoint !== undefined
          ? { anchorPoint: { x: mm(spec.anchorPoint.x, "Tag anchor x"), y: mm(spec.anchorPoint.y, "Tag anchor y") } }
          : {}),
        ...(spec.showDetailRef !== undefined ? { showDetailRef: spec.showDetailRef } : {}),
        ...(spec.detailViewId !== undefined ? { detailViewId: spec.detailViewId } : {}),
        ...(anchor3d ? { anchor3d } : {}),
      },
    });
    return itemId;
  },
  /**
   * A dimension between two points in a view (tied to elements with `refs`); returns its id.
   * On a locked, orthographic saved 3D view give model points or points on elements (`from`, `to`),
   * or one edge of an element's body (`along`): it prints the true distance in the model, not the
   * shortened length on paper. A perspective view, or a direction the view looks straight along, is refused.
   */
  dimension(ctx: ScriptContext, spec: DimensionSpec): string {
    const itemId = spec.id ?? ctx.id("dim");
    const in3d = onWorking(ctx, "documents.dimension", (model) => {
      const view = model.elements[spec.view];
      if (view?.kind !== "view" || view.viewType !== "three_d") return null;
      view3dForAnnotation(view, "documents.dimension");
      const d = spec as Dimension3dSpec;
      const given = d.offset ? mm(d.offset, "Dimension offset") : undefined;
      if (d.along) {
        if (d.from || d.to) throw new ScriptRunError("documents.dimension: give the two ends (from, to) or an edge (along), not both.");
        const edge = bodyEdgeDimension(model, view, d.along.element, d.along.edge, given ?? 8);
        if (!edge) throw new ScriptRunError(`documents.dimension: "${d.along.element}" has no body a 3D view draws, so it has no ${d.along.edge} to dimension. Give its id, and add its kind to reads.kinds.`);
        return edge;
      }
      if (!d.from || !d.to || !isModel3dTarget(d.from) || !isModel3dTarget(d.to)) {
        throw new ScriptRunError("documents.dimension: on a 3D view give the two ends as model points ({ x, y, z }) or points on elements ({ element, at }), or an edge (along: { element, edge }). Points in the picture would measure the paper, not the model.");
      }
      const from = resolveModel3dTarget(model, view, d.from, "Dimension start");
      const to = resolveModel3dTarget(model, view, d.to, "Dimension end");
      return { points: [from.at, to.at], anchors3d: [from.anchor, to.anchor], offsetMm: given ?? -8 };
    });
    if (in3d) {
      const axis = (spec as Dimension3dSpec).axis;
      ctx.edit({ type: "add_drawing_item", itemId, ownerId: spec.view, shape: "dimension", points: in3d.points, dim: { kind: "aligned", offsetMm: in3d.offsetMm, anchors3d: in3d.anchors3d, ...(axis ? { axis3d: axis } : {}) } });
      return itemId;
    }
    if (!("from" in spec) || !spec.from || !spec.to || isModel3dTarget(spec.from) || isModel3dTarget(spec.to) || "along" in spec) {
      throw new ScriptRunError("documents.dimension: model points ({ x, y, z }), points on elements and edges (along) are for a locked saved 3D view. In a plan or a section give the two ends on the drawing ({ x, y }) and tie them to elements with refs.");
    }
    const flat = spec as DimensionInViewSpec;
    ctx.edit({
      type: "add_drawing_item",
      itemId,
      ownerId: spec.view,
      shape: "dimension",
      points: [
        { x: mm(flat.from.x, "Dimension start x"), y: mm(flat.from.y, "Dimension start y") },
        { x: mm(flat.to.x, "Dimension end x"), y: mm(flat.to.y, "Dimension end y") },
      ],
      dim: { kind: flat.kind ?? "aligned", offsetMm: flat.offset ? mm(flat.offset, "Dimension offset") : -8, ...(flat.direction ? { direction: flat.direction } : {}), ...(flat.refs ? { refs: flat.refs } : {}) },
    });
    return itemId;
  },
  /**
   * Where a place in the model is in a saved 3D view's picture: the frame its notes' and tags' text is
   * placed in (lengths right of and above the point the camera looks at). Pass the result as a note's or
   * tag's `at`. `offset` moves it on paper at the view's scale (`right`, `up`), so text can sit a fixed
   * paper distance from what it describes.
   */
  pointIn3dView(ctx: ScriptContext, viewRef: string, target: Model3dTarget, offset?: { readonly right?: Measure; readonly up?: Measure }): { readonly x: Measure; readonly y: Measure } {
    return onWorking(ctx, "documents.pointIn3dView", (model) => {
      const view = viewIn(model, viewRef, "3D view");
      if (view.viewType !== "three_d" || !view.props?.camera3d) throw new ScriptRunError(`documents.pointIn3dView: "${view.name}" is not a saved 3D view with a camera.`);
      const { at } = resolveModel3dTarget(model, view, target, "documents.pointIn3dView");
      const scale = view.props.scale ?? DEFAULT_PLAN_SCALE;
      return pictureMeasures({ x: at.x + (offset?.right ? mm(offset.right, "Offset right") : 0) * scale, y: at.y + (offset?.up ? mm(offset.up, "Offset up") : 0) * scale });
    });
  },
  /** Starter tag style presets registered by the model's active add-ons (e.g. `general.space_occupancy`, `mechanical.duct_size_cfm`). */
  tagStylePresets(ctx: ScriptContext): readonly TagStylePresetSummary[] {
    return onWorking(ctx, "documents.tagStylePresets", () => tagStylePresets());
  },
  /** Tag fields a tag style line can print (`{name}`, `{number}`, `{area}`, `{occupants}`, `{cfm}`, field paths, and part parameters). */
  tagFields(ctx: ScriptContext): TagFieldCatalog {
    return onWorking(ctx, "documents.tagFields", (model) => ({
      common: TAG_FIELDS.map((f) => ({ name: f.name, label: f.label })),
      available: tagFieldNames(model),
    }));
  },
  /** Built-in and saved project tag styles in the model. */
  tagStyles(ctx: ScriptContext): readonly TagStyleSummary[] {
    return onWorking(ctx, "documents.tagStyles", (model) => {
      const orgStyles = organizationOf(model).tagStyles;
      const toSummary = (
        id: string,
        entry: (typeof orgStyles)[number]["entry"],
        builtIn: boolean,
      ): TagStyleSummary => ({
        id,
        name: entry.name,
        builtIn,
        lines: [...entry.lines],
        ...(entry.columns ? { columns: [...entry.columns] } : {}),
        textSizeMm: entry.textSizeMm,
        leader: entry.leader,
        box: entry.box,
        orientation: entry.orientation,
        units: entry.units,
        ...(entry.leaderEnd ? { leaderEnd: entry.leaderEnd } : {}),
        ...(entry.prefix ? { prefix: entry.prefix } : {}),
        ...(entry.suffix ? { suffix: entry.suffix } : {}),
        ...(entry.appliesTo ? { appliesTo: [...entry.appliesTo] } : {}),
        defaultFor: [...entry.defaultFor],
        ...(entry.arrow ? { arrow: entry.arrow } : {}),
        ...(entry.mask !== undefined ? { mask: entry.mask } : {}),
        ...(entry.textStyleId ? { textStyleId: entry.textStyleId } : {}),
      });
      const seen = new Set<string>();
      const out: TagStyleSummary[] = [];
      for (const { id, entry, builtIn } of orgStyles) {
        seen.add(id);
        out.push(toSummary(id, entry, builtIn));
      }
      // Also surface any saved project tag_style elements stored outside the organization partition.
      for (const el of elementsOfKind(model.elements, "organization")) {
        if (el.deleted || seen.has(el.id) || el.entry.type !== "tag_style") continue;
        seen.add(el.id);
        out.push(toSummary(el.id, el.entry, false));
      }
      return out;
    });
  },
  /** A new tag style, either from a starter `preset` (`documents.tagStylePresets(ctx)`) or custom `name` + `lines`; returns its id. */
  tagStyle(ctx: ScriptContext, spec: TagStyleSpec): string {
    const styleId = spec.id ?? ctx.id("tag-style");
    if (typeof spec.preset === "string") {
      const { id: _id, preset: presetId, ...rawOverrides } = spec;
      const overrides = Object.fromEntries(Object.entries(rawOverrides).filter(([, v]) => v !== undefined)) as Partial<CreateTagStyleFields>;
      const command = onWorking(ctx, "documents.tagStyle", (model) => {
        const preset = tagStylePreset(presetId);
        if (!preset) {
          const available = tagStylePresets().map((p) => p.id);
          throw new ScriptRunError(
            `No tag style preset "${presetId}".${available.length > 0 ? ` Available: ${available.join(", ")}.` : " No presets are registered on this model."}`,
          );
        }
        const base = createTagStyleFromPreset(
          preset,
          styleId,
          organizationOf(model).tagStyles.map((t) => t.entry.name),
        );
        return { ...base, ...overrides };
      });
      ctx.edit(command);
      return styleId;
    }
    const { id: _id, preset: _preset, ...style } = spec as CreateTagStyleFields & { readonly id?: string; readonly preset?: undefined };
    ctx.edit({ type: "create_tag_style", styleId, ...style });
    return styleId;
  },
  /** Changes a tag style's look: lines, box, orientation, applies-to, mask, textStyleId or its arrow (`"none"` removes it). */
  setTagStyle(ctx: ScriptContext, styleId: string, changes: TagStyleChanges): void {
    ctx.edit({ type: "update_tag_style", styleId, ...changes });
  },
  /** Deletes an unused project tag style by id. */
  deleteTagStyle(ctx: ScriptContext, styleId: string): void {
    ctx.edit({ type: "delete_tag_style", styleId });
  },
  /** Creates a model-wide Text Type (font, cap height on paper, bold/italic/uppercase, opaque or transparent background, default roles); returns its id. */
  textStyle(ctx: ScriptContext, spec: TextStyleSpec): string {
    const { id, ...style } = spec;
    const styleId = id ?? ctx.id("text-style");
    ctx.edit({ type: "create_text_style", styleId, ...style });
    return styleId;
  },
  /** Updates a model-wide Text Type (updates every mark, circuit label, tag, dimension or room title inheriting it). */
  setTextStyle(ctx: ScriptContext, styleId: string, changes: TextStyleChanges): void {
    ctx.edit({ type: "update_text_style", styleId, ...changes });
  },
  /** Deletes an unused model-wide Text Type. */
  deleteTextStyle(ctx: ScriptContext, styleId: string): void {
    ctx.edit({ type: "delete_text_style", styleId });
  },
  /** Configures a plan view's circuit & switch-leg display (style, home runs, switch legs/labels, NECA 100 hash marks & placement) while preserving existing wire/home-run routing hints. */
  setCircuitGraphics(ctx: ScriptContext, viewRef: string, settings: CircuitGraphicsSettingsSpec): void {
    const view = onWorking(ctx, "documents.setCircuitGraphics", (m) => viewIn(m, viewRef, "plan view"));
    const cur = (view.props as { readonly circuitGraphics?: Record<string, unknown> } | undefined)?.circuitGraphics ?? {};
    const next: Record<string, unknown> = {
      ...cur,
      ...(settings.style !== undefined ? { style: settings.style } : {}),
      ...(settings.showCircuits !== undefined ? { showCircuits: settings.showCircuits } : {}),
      ...(settings.homeRuns !== undefined ? { homeRuns: settings.homeRuns } : {}),
      ...(settings.switchLegs !== undefined ? { switchLegs: settings.switchLegs } : {}),
      ...(settings.switchLegLabels !== undefined ? { switchLegLabels: settings.switchLegLabels } : {}),
      ...(settings.allCopies !== undefined ? { allCopies: settings.allCopies } : {}),
      ...(settings.hashMarks !== undefined ? { hashMarks: settings.hashMarks } : {}),
      ...(settings.hashMarksOn !== undefined ? { hashMarksOn: settings.hashMarksOn } : {}),
      ...(settings.typLabelsOnce !== undefined ? { typLabelsOnce: settings.typLabelsOnce } : {}),
    };
    ctx.edit({ type: "set_view_properties", viewId: view.id, props: { circuitGraphics: next } as ViewProps });
  },
  /**
   * Pins multi-vertex spline/orthogonal waypoints on one circuit or switch-leg wire span in a plan view.
   * Pass 1 point for a custom arc, 2+ points for a smooth Catmull-Rom spline, or `null` / `[]` to reset to automatic routing.
   */
  setWirePath(
    ctx: ScriptContext,
    viewRef: string,
    hintKey: string,
    fromElementId: string,
    toElementId: string,
    waypoints: readonly { readonly x: Measure; readonly y: Measure }[] | null,
  ): void {
    const view = onWorking(ctx, "documents.setWirePath", (m) => viewIn(m, viewRef, "plan view"));
    const cur = ((view.props as { readonly circuitGraphics?: Record<string, unknown> } | undefined)?.circuitGraphics ?? {}) as Record<string, unknown>;
    const hints = { ...((cur.hints as Record<string, Record<string, unknown>> | undefined) ?? {}) };
    const hint = { ...(hints[hintKey] ?? {}) };
    const spanKey = fromElementId < toElementId ? `${fromElementId}|${toElementId}` : `${toElementId}|${fromElementId}`;
    const bends = { ...((hint.bends as Record<string, unknown> | undefined) ?? {}) };
    delete bends[spanKey];
    const wps = { ...((hint.waypoints as Record<string, unknown> | undefined) ?? {}) };
    if (waypoints && waypoints.length > 0) {
      const mmPts = waypoints.map((pt, i) => ({ x: Math.round(mm(pt.x, `Waypoint ${i + 1} x`)), y: Math.round(mm(pt.y, `Waypoint ${i + 1} y`)) }));
      wps[spanKey] = fromElementId < toElementId ? mmPts : [...mmPts].reverse();
    } else {
      delete wps[spanKey];
    }
    const nextHint: Record<string, unknown> = { ...hint };
    if (Object.keys(bends).length > 0) nextHint.bends = bends;
    else delete nextHint.bends;
    if (Object.keys(wps).length > 0) nextHint.waypoints = wps;
    else delete nextHint.waypoints;
    if (Object.keys(nextHint).length > 0) hints[hintKey] = nextHint;
    else delete hints[hintKey];
    ctx.edit({ type: "set_view_properties", viewId: view.id, props: { circuitGraphics: { ...cur, hints } } as ViewProps });
  },
  /** Flips (or explicitly sets) the automatic wire arc bulge side on one circuit or switch-leg span. */
  flipWireArc(ctx: ScriptContext, viewRef: string, hintKey: string, fromElementId: string, toElementId: string, flipped?: boolean): void {
    const view = onWorking(ctx, "documents.flipWireArc", (m) => viewIn(m, viewRef, "plan view"));
    const cur = ((view.props as { readonly circuitGraphics?: Record<string, unknown> } | undefined)?.circuitGraphics ?? {}) as Record<string, unknown>;
    const hints = { ...((cur.hints as Record<string, Record<string, unknown>> | undefined) ?? {}) };
    const hint = { ...(hints[hintKey] ?? {}) };
    const spanKey = fromElementId < toElementId ? `${fromElementId}|${toElementId}` : `${toElementId}|${fromElementId}`;
    const bends = { ...((hint.bends as Record<string, unknown> | undefined) ?? {}) };
    const wps = { ...((hint.waypoints as Record<string, unknown> | undefined) ?? {}) };
    delete bends[spanKey];
    delete wps[spanKey];
    const flipMap = { ...((hint.flipArc as Record<string, boolean> | undefined) ?? {}) };
    const next = flipped ?? !flipMap[spanKey];
    if (next) flipMap[spanKey] = true;
    else delete flipMap[spanKey];
    const nextHint: Record<string, unknown> = { ...hint };
    if (Object.keys(bends).length > 0) nextHint.bends = bends;
    else delete nextHint.bends;
    if (Object.keys(wps).length > 0) nextHint.waypoints = wps;
    else delete nextHint.waypoints;
    if (Object.keys(flipMap).length > 0) nextHint.flipArc = flipMap;
    else delete nextHint.flipArc;
    if (Object.keys(nextHint).length > 0) hints[hintKey] = nextHint;
    else delete hints[hintKey];
    ctx.edit({ type: "set_view_properties", viewId: view.id, props: { circuitGraphics: { ...cur, hints } } as ViewProps });
  },
  /** Aims, resizes, curves, re-attaches, or repositions a circuit's home run arrow & label (relative to its host device so it auto-follows moves). Pass `null` to reset. */
  setHomeRun(ctx: ScriptContext, viewRef: string, linkId: string, spec: HomeRunSpec | null): void {
    const view = onWorking(ctx, "documents.setHomeRun", (m) => viewIn(m, viewRef, "plan view"));
    const cur = ((view.props as { readonly circuitGraphics?: Record<string, unknown> } | undefined)?.circuitGraphics ?? {}) as Record<string, unknown>;
    const hints = { ...((cur.hints as Record<string, Record<string, unknown>> | undefined) ?? {}) };
    const hint = { ...(hints[linkId] ?? {}) };
    if (spec === null) {
      delete hint.homeRun;
    } else {
      const hr: Record<string, unknown> = {};
      if (spec.member !== undefined) hr.memberId = spec.member;
      if (spec.tipOffset !== undefined) hr.tipOffset = { x: Math.round(mm(spec.tipOffset.x, "Home run tip offset x")), y: Math.round(mm(spec.tipOffset.y, "Home run tip offset y")) };
      if (spec.bendOffset !== undefined) hr.bendOffset = { x: Math.round(mm(spec.bendOffset.x, "Home run bend offset x")), y: Math.round(mm(spec.bendOffset.y, "Home run bend offset y")) };
      if (spec.labelOffset !== undefined) hr.labelOffset = { x: Math.round(mm(spec.labelOffset.x, "Home run label offset x")), y: Math.round(mm(spec.labelOffset.y, "Home run label offset y")) };
      if (Object.keys(hr).length > 0) hint.homeRun = hr;
      else delete hint.homeRun;
    }
    if (Object.keys(hint).length > 0) hints[linkId] = hint;
    else delete hints[linkId];
    ctx.edit({ type: "set_view_properties", viewId: view.id, props: { circuitGraphics: { ...cur, hints } } as ViewProps });
  },
  /** Repositions (or resets with `null`) a switch-leg designation ("a", "b") relative to its member device in typed length units. */
  setSwitchLegLabelOffset(
    ctx: ScriptContext,
    viewRef: string,
    hintKey: string,
    memberId: string,
    offset: { readonly x: Measure; readonly y: Measure } | null,
  ): void {
    const view = onWorking(ctx, "documents.setSwitchLegLabelOffset", (m) => viewIn(m, viewRef, "plan view"));
    const cur = ((view.props as { readonly circuitGraphics?: Record<string, unknown> } | undefined)?.circuitGraphics ?? {}) as Record<string, unknown>;
    const hints = { ...((cur.hints as Record<string, Record<string, unknown>> | undefined) ?? {}) };
    const hint = { ...(hints[hintKey] ?? {}) };
    const offsets = { ...((hint.memberLabelOffsets as Record<string, unknown> | undefined) ?? {}) };
    if (offset === null) {
      delete offsets[memberId];
    } else {
      offsets[memberId] = { x: Math.round(mm(offset.x, "Switch-leg label offset x")), y: Math.round(mm(offset.y, "Switch-leg label offset y")) };
    }
    if (Object.keys(offsets).length > 0) hint.memberLabelOffsets = offsets;
    else delete hint.memberLabelOffsets;
    if (Object.keys(hint).length > 0) hints[hintKey] = hint;
    else delete hints[hintKey];
    ctx.edit({ type: "set_view_properties", viewId: view.id, props: { circuitGraphics: { ...cur, hints } } as ViewProps });
  },
  /** Combines (or splits with `null`) branch circuits on the same panel into a shared-neutral Multi-Wire Branch Circuit (MWBC, NEC 210.4) multi-arrowhead home run. */
  setMwbcGroup(ctx: ScriptContext, viewRef: string, linkIds: readonly string[], groupName: string | null): void {
    const view = onWorking(ctx, "documents.setMwbcGroup", (m) => viewIn(m, viewRef, "plan view"));
    const cur = ((view.props as { readonly circuitGraphics?: Record<string, unknown> } | undefined)?.circuitGraphics ?? {}) as Record<string, unknown>;
    const hints = { ...((cur.hints as Record<string, Record<string, unknown>> | undefined) ?? {}) };
    const trimmed = groupName?.trim() || undefined;
    for (const id of linkIds) {
      const hint = { ...(hints[id] ?? {}) };
      if (trimmed) hint.mwbcGroup = trimmed;
      else delete hint.mwbcGroup;
      if (Object.keys(hint).length > 0) hints[id] = hint;
      else delete hints[id];
    }
    ctx.edit({ type: "set_view_properties", viewId: view.id, props: { circuitGraphics: { ...cur, hints } } as ViewProps });
  },
  /**
   * Updates an existing tag in place: reassign its host `element`, swap or clear its
   * `styleId` (`null` clears), change `template`/`fields`, move `at`/`elbow`/`anchorT`/`anchorPoint`,
   * or toggle `leader`, `mask`, `textSizeMm`, and `showDetailRef` (`SEE DETAIL`).
   */
  updateTag(
    ctx: ScriptContext,
    tagId: string,
    changes: {
      readonly element?: string;
      readonly at?: { readonly x: Measure; readonly y: Measure };
      readonly template?: TagSpecOf["template"];
      readonly fields?: readonly string[] | null;
      readonly styleId?: string | null;
      readonly leader?: boolean;
      readonly leaderOverride?: boolean | null;
      readonly mask?: boolean | null;
      readonly textSizeMm?: number | null;
      readonly elbow?: "auto" | { readonly x: Measure; readonly y: Measure } | null;
      readonly anchorT?: number | null;
      readonly anchorPoint?: { readonly x: Measure; readonly y: Measure } | null;
      readonly showDetailRef?: boolean;
      readonly detailViewId?: string | null;
    },
  ): void {
    const existing = onWorking(ctx, "documents.updateTag", (m) => {
      const el = m.elements[tagId];
      if (!el || el.kind !== "drawing_item" || el.shape !== "tag" || !el.tag) {
        throw new ScriptRunError(`No tag "${tagId}" on this model.`);
      }
      return el;
    });
    const cur = existing.tag!;
    const nextTag: Record<string, unknown> = {
      ...cur,
      ...(changes.element !== undefined ? { elementId: changes.element } : {}),
      ...(changes.template !== undefined ? { template: changes.template } : {}),
      ...(changes.leader !== undefined ? { leader: changes.leader } : {}),
      ...(changes.showDetailRef !== undefined ? { showDetailRef: changes.showDetailRef } : {}),
    };
    if (changes.fields === null) delete nextTag.fields;
    else if (changes.fields !== undefined) nextTag.fields = [...changes.fields];
    if (changes.styleId === null) delete nextTag.styleId;
    else if (changes.styleId !== undefined) nextTag.styleId = changes.styleId;
    if (changes.leaderOverride === null) delete nextTag.leaderOverride;
    else if (changes.leaderOverride !== undefined) nextTag.leaderOverride = changes.leaderOverride;
    if (changes.mask === null) delete nextTag.mask;
    else if (changes.mask !== undefined) nextTag.mask = changes.mask;
    if (changes.textSizeMm === null) delete nextTag.textSizeMm;
    else if (changes.textSizeMm !== undefined) nextTag.textSizeMm = changes.textSizeMm;
    if (changes.elbow === null) delete nextTag.elbow;
    else if (changes.elbow === "auto") nextTag.elbow = "auto";
    else if (changes.elbow !== undefined) nextTag.elbow = { x: mm(changes.elbow.x, "Tag elbow x"), y: mm(changes.elbow.y, "Tag elbow y") };
    if (changes.anchorT === null) delete nextTag.anchorT;
    else if (changes.anchorT !== undefined) nextTag.anchorT = changes.anchorT;
    if (changes.anchorPoint === null) delete nextTag.anchorPoint;
    else if (changes.anchorPoint !== undefined) nextTag.anchorPoint = { x: mm(changes.anchorPoint.x, "Tag anchor x"), y: mm(changes.anchorPoint.y, "Tag anchor y") };
    if (changes.detailViewId === null) delete nextTag.detailViewId;
    else if (changes.detailViewId !== undefined) nextTag.detailViewId = changes.detailViewId;

    ctx.edit({
      type: "update_drawing_item",
      itemId: tagId,
      ...(changes.at ? { points: [{ x: mm(changes.at.x, "Tag x"), y: mm(changes.at.y, "Tag y") }] } : {}),
      tag: nextTag as Extract<Command, { type: "update_drawing_item" }>["tag"],
    });
  },
  /** Batch-assigns (or clears with `null`) a named Tag Style across one or more existing tags. */
  assignTagStyle(ctx: ScriptContext, tagIds: string | readonly string[], styleId: string | null): number {
    const ids = typeof tagIds === "string" ? [tagIds] : tagIds;
    for (const id of ids) {
      documents.updateTag(ctx, id, { styleId });
    }
    return ids.length;
  },
  /** Moves an existing tag in a plan view to `at` (and optionally toggles its leader). */
  moveTag(ctx: ScriptContext, tagId: string, at: { readonly x: Measure; readonly y: Measure }, opts?: { readonly leader?: boolean }): void {
    const existing = onWorking(ctx, "documents.moveTag", (m) => {
      const el = m.elements[tagId];
      if (!el || el.kind !== "drawing_item" || el.shape !== "tag") throw new ScriptRunError(`No tag "${tagId}" on this model.`);
      return el;
    });
    const nx = mm(at.x, "Tag x");
    const ny = mm(at.y, "Tag y");
    const oldHead = existing.points[0];
    const translatedElbow =
      existing.tag?.elbow && existing.tag.elbow !== "auto" && oldHead
        ? {
            x: Math.round((existing.tag.elbow.x + (nx - oldHead.x)) * 1000) / 1000,
            y: Math.round((existing.tag.elbow.y + (ny - oldHead.y)) * 1000) / 1000,
          }
        : existing.tag?.elbow;
    ctx.edit({
      type: "update_drawing_item",
      itemId: tagId,
      points: [{ x: nx, y: ny }],
      ...(opts?.leader !== undefined && existing.tag
        ? { tag: { ...existing.tag, leader: opts.leader, ...(translatedElbow ? { elbow: translatedElbow } : {}) } }
        : {}),
    });
  },
  /**
   * Every text label rendered on a plan view (paper mm, including rotated tags
   * and laid-out text blocks) plus any colliding pairs, so a script can verify
   * legibility and move overlapping tags.
   */
  planLabels(ctx: ScriptContext, viewRef: string): {
    readonly viewId: string;
    readonly scale: number;
    readonly labels: readonly {
      readonly text: string;
      readonly at: { readonly xMm: number; readonly yMm: number };
      readonly sizeMm: number;
      readonly anchor: "start" | "middle" | "end";
      readonly box: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
    }[];
    readonly overlaps: readonly { readonly a: string; readonly b: string; readonly overlapAreaMm2: number }[];
  } {
    return onWorking(ctx, "documents.planLabels", (m) => {
      const v = viewIn(m, viewRef, "planLabels");
      const { scene, frame } = buildViewScene(m, v.id);
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const rotatedBounds = (
        origin: { readonly x: number; readonly y: number },
        x0: number,
        y0: number,
        x1: number,
        y1: number,
        deg: number,
      ) => {
        if (!deg) return { minX: r2(x0), minY: r2(y0), maxX: r2(x1), maxY: r2(y1) };
        const rad = (deg * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const corners = [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ] as const;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const [cx, cy] of corners) {
          const dx = cx - origin.x;
          const dy = cy - origin.y;
          const rx = origin.x + dx * c - dy * s;
          const ry = origin.y + dx * s + dy * c;
          if (rx < minX) minX = rx;
          if (ry < minY) minY = ry;
          if (rx > maxX) maxX = rx;
          if (ry > maxY) maxY = ry;
        }
        return { minX: r2(minX), minY: r2(minY), maxX: r2(maxX), maxY: r2(maxY) };
      };
      const labels: {
        readonly text: string;
        readonly at: { readonly xMm: number; readonly yMm: number };
        readonly sizeMm: number;
        readonly anchor: "start" | "middle" | "end";
        readonly box: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
      }[] = scene.primitives
        .filter((p): p is Extract<typeof p, { kind: "text" }> => p.kind === "text")
        .map((p) => {
          const w = Math.max(p.size * 0.65, p.text.length * p.size * 0.6);
          const x0 = p.anchor === "start" ? p.at.x : p.anchor === "end" ? p.at.x - w : p.at.x - w / 2;
          const y0 = p.at.y - p.size;
          const x1 = x0 + w;
          const y1 = p.at.y + p.size * 0.25;
          return {
            text: p.text,
            at: { xMm: r2(p.at.x), yMm: r2(p.at.y) },
            sizeMm: p.size,
            anchor: p.anchor,
            box: rotatedBounds(p.at, x0, y0, x1, y1, p.rotate ?? 0),
          };
        });
      for (const block of scene.textBlocks ?? []) {
        for (const line of block.layout.lines) {
          const text = line.pieces.map((pc) => pc.text).join("").trim();
          if (!text) continue;
          const x0 = block.origin.x + line.left;
          const y0 = block.origin.y + line.top;
          const x1 = block.origin.x + line.right;
          const y1 = block.origin.y + line.top + line.height;
          labels.push({
            text,
            at: { xMm: r2(x0), yMm: r2(block.origin.y + line.baseline) },
            sizeMm: r2(line.height),
            anchor: "start",
            box: rotatedBounds(block.origin, x0, y0, x1, y1, block.rotation),
          });
        }
      }
      const overlaps: { readonly a: string; readonly b: string; readonly overlapAreaMm2: number }[] = [];
      for (let i = 0; i < labels.length; i++) {
        for (let j = i + 1; j < labels.length; j++) {
          const a = labels[i]!;
          const b = labels[j]!;
          const ox = Math.min(a.box.maxX, b.box.maxX) - Math.max(a.box.minX, b.box.minX);
          const oy = Math.min(a.box.maxY, b.box.maxY) - Math.max(a.box.minY, b.box.minY);
          if (ox > 0.1 && oy > 0.1) {
            overlaps.push({ a: a.text, b: b.text, overlapAreaMm2: r2(ox * oy) });
          }
        }
      }
      return { viewId: v.id, scale: frame.scale, labels, overlaps };
    });
  },
  /** Gives elements a keynote (its key, "P1"): a keynote tag on a view prints it and the sheet's keynote list words it. */
  keynote(ctx: ScriptContext, elementIds: readonly string[], key: string): void {
    editElementValues(ctx, elementIds, { [KEYNOTE_FIELD]: key });
  },
  /** Places a keynote (Plan Reference Note) tag on an element in a view, optionally assigning `spec.key` first; returns the tag id. */
  keynoteTag(ctx: ScriptContext, spec: KeynoteTagSpec): string {
    if (spec.key !== undefined) {
      documents.keynote(ctx, [spec.element], spec.key);
    }
    return documents.tag(ctx, {
      id: spec.id ?? ctx.id("ktag"),
      view: spec.view,
      element: spec.element,
      at: spec.at,
      template: "fields",
      fields: [KEYNOTE_FIELD],
      leader: spec.leader ?? true,
      ...(spec.elbow !== undefined ? { elbow: spec.elbow } : {}),
      ...(spec.mask !== undefined ? { mask: spec.mask } : {}),
      ...(spec.textSizeMm !== undefined ? { textSizeMm: spec.textSizeMm } : {}),
    });
  },
  /** Places a live sheet Keynote List (Plan Reference Notes table) onto a sheet; automatically lists only keys present on views placed on that sheet. */
  keynoteList(
    ctx: ScriptContext,
    sheetRef: string,
    at: { readonly x: Measure; readonly y: Measure },
    opts: KeynoteListOptions,
  ): string {
    const sheetId = onWorking(ctx, "documents.keynoteList", (m) => resolveSheetElement(ctx, m, sheetRef).id);
    const itemId = opts.id ?? ctx.id("keynotes");
    const title = opts.title ?? "PLAN REFERENCE NOTES (KEYNOTES)";
    ctx.edit({
      type: "add_field_block",
      itemId,
      sheetId,
      at: { x: measureIn(at.x, "mm"), y: measureIn(at.y, "mm") },
      ...(opts.textSize !== undefined ? { textSize: measureIn(opts.textSize, "mm") } : { textSize: 2.0 }),
      block: {
        template: title,
        title,
        table: {
          kind: "keynotes",
          sheetId,
          table: {
            id: opts.tableId ?? "project:keynotes",
            revision: 1,
            name: opts.tableName ?? title,
            keynotes: opts.keynotes.map((k) => ({
              key: k.key,
              text: k.text,
              ...(k.group !== undefined ? { group: k.group } : {}),
            })),
          },
          ...(opts.keyBadge !== undefined ? { keyBadge: opts.keyBadge } : {}),
          ...(opts.showGroups !== undefined ? { showGroups: opts.showGroups } : {}),
          ...(opts.showColumnHeaders !== undefined ? { showColumnHeaders: opts.showColumnHeaders } : {}),
          ...(opts.graphics !== undefined ? { graphics: opts.graphics } : {}),
        },
      },
    });
    return itemId;
  },
  /** Updates an existing live sheet Keynote List's title, dictionary rows, badge shape, group/header toggles, or table graphics in place. */
  updateKeynoteList(
    ctx: ScriptContext,
    itemId: string,
    changes: UpdateKeynoteListOptions,
  ): void {
    const hasKeynotePatch = Boolean(changes.upsertKeynotes?.length || changes.removeKeynotes?.length || changes.keynoteReplace?.length);
    if (changes.keynotes !== undefined && hasKeynotePatch) {
      throw new Error("documents.updateKeynoteList: pass either full keynotes or targeted patch fields (upsertKeynotes/removeKeynotes/keynoteReplace), not both.");
    }
    const hasTableLayoutChange =
      changes.tableName !== undefined ||
      changes.keynotes !== undefined ||
      changes.keyBadge !== undefined ||
      changes.showGroups !== undefined ||
      changes.showColumnHeaders !== undefined;
    if (hasKeynotePatch && !hasTableLayoutChange) {
      // Pure kernel-level keyed patch: no full table replacement required.
      ctx.edit({
        type: "edit_field_block",
        itemId,
        ...(changes.title !== undefined ? { title: changes.title, template: changes.title } : {}),
        keynotePatch: {
          ...(changes.upsertKeynotes ? { upsert: changes.upsertKeynotes } : {}),
          ...(changes.removeKeynotes ? { remove: changes.removeKeynotes } : {}),
          ...(changes.keynoteReplace ? { replace: changes.keynoteReplace } : {}),
        },
        ...(changes.graphics !== undefined ? { graphics: changes.graphics } : {}),
      });
      return;
    }
    const existing = onWorking(ctx, "documents.updateKeynoteList", (m) => {
      const el = m.elements[itemId];
      if (!el || el.kind !== "drawing_item" || el.shape !== "field_block" || el.block?.table?.kind !== "keynotes") {
        throw new Error(`No live keynote list drawing item "${itemId}" in the script's reads.`);
      }
      return el.block;
    });
    const cur = existing.table!;
    if (cur.kind !== "keynotes") throw new Error(`Drawing item "${itemId}" is not a keynote list block.`);
    const nextKeyBadge = changes.keyBadge !== undefined ? changes.keyBadge : cur.keyBadge;
    const nextShowGroups = changes.showGroups !== undefined ? changes.showGroups : cur.showGroups;
    const nextShowColumnHeaders = changes.showColumnHeaders !== undefined ? changes.showColumnHeaders : cur.showColumnHeaders;
    const nextGraphics = changes.graphics === null ? undefined : changes.graphics !== undefined ? changes.graphics : cur.graphics;
    const baseKeynotes = (changes.keynotes ?? cur.table.keynotes).map((k) => ({
      key: k.key,
      text: k.text,
      ...(k.group !== undefined ? { group: k.group } : {}),
    }));
    ctx.edit({
      type: "edit_field_block",
      itemId,
      ...(changes.title !== undefined ? { title: changes.title, template: changes.title } : {}),
      table: {
        kind: "keynotes",
        sheetId: cur.sheetId,
        table: {
          id: cur.table.id,
          revision: cur.table.revision,
          name: changes.tableName ?? changes.title ?? cur.table.name,
          keynotes: baseKeynotes,
        },
        ...(nextKeyBadge !== undefined ? { keyBadge: nextKeyBadge } : {}),
        ...(nextShowGroups !== undefined ? { showGroups: nextShowGroups } : {}),
        ...(nextShowColumnHeaders !== undefined ? { showColumnHeaders: nextShowColumnHeaders } : {}),
        ...(nextGraphics !== undefined ? { graphics: nextGraphics } : {}),
      },
      ...(changes.graphics === null ? { graphics: null } : {}),
    });
    if (hasKeynotePatch) {
      ctx.edit({
        type: "edit_field_block",
        itemId,
        keynotePatch: {
          ...(changes.upsertKeynotes ? { upsert: changes.upsertKeynotes } : {}),
          ...(changes.removeKeynotes ? { remove: changes.removeKeynotes } : {}),
          ...(changes.keynoteReplace ? { replace: changes.keynoteReplace } : {}),
        },
      });
    }
  },
  /** Lists the reusable standard general-notes & specification sets available by discipline so scripts never rewrite boilerplate from scratch. */
  listStandardNoteSets(discipline?: string): readonly StandardNoteSetSummary[] {
    return listStandardNoteSets(discipline);
  },
  /** Places a formatted, code-grounded standard general-notes block from the reusable library onto a sheet or view. `at` is the block's top-left corner: on a sheet, paper millimetres from the sheet's top-left corner (y down); in a view, view coordinates. */
  placeStandardNotes(
    ctx: ScriptContext,
    ownerRef: string,
    setId: string,
    at: { readonly x: Measure; readonly y: Measure },
    opts: FormatStandardNoteOptions & { readonly id?: string; readonly width?: Measure } = {},
  ): string {
    const text = formatStandardNoteSet(setId, opts);
    const itemId = opts.id ?? ctx.id(`notes-${setId}`);
    const paragraphs = text.split("\n").map((line, idx) => ({
      runs: [{ text: line, ...(idx === 0 ? { bold: true } : {}) }],
    }));
    ctx.edit({
      type: "create_text_note",
      itemId,
      ownerId: ownerRef,
      at: { x: measureIn(at.x, "mm"), y: measureIn(at.y, "mm") },
      width: opts.width ? measureIn(opts.width, "mm") : 165,
      paragraphs,
    });
    return itemId;
  },
  /** Creates a static custom-rows schedule view (`source: { kind: "static" }`) that places on sheets, renders identically in SVG and PDF, and supports filtering/sorting/totals like any live schedule. */
  staticTable(ctx: ScriptContext, spec: StaticTableSpec): string {
    nameFits("Static table name", spec.name, VIEW_NAME_MAX_CHARS);
    checkStaticColumns(spec.name, spec.columns, onWorking(ctx, "documents.staticTable", (model) => unitSystemOf(model)));
    const viewId = spec.id ?? ctx.id("static-table");
    const columns = spec.columns.map((c) => ({
      id: c.key,
      kind: "field" as const,
      path: c.key,
      heading: c.label,
      ...(c.widthMm !== undefined ? { widthMm: c.widthMm } : {}),
    }));
    const definition: ScheduleDefinitionV2 = {
      name: spec.name,
      source: {
        kind: "static",
        columns: spec.columns.map((c) => ({
          key: c.key,
          label: c.label,
          ...(c.align !== undefined ? { align: c.align } : {}),
          ...(c.widthMm !== undefined ? { widthMm: c.widthMm } : {}),
        })),
        rows: spec.rows.map((r) => ({ ...r })),
      },
      columns,
      filters: [],
      sort: [],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: {
        textSizeMm: 2.5,
        emptyText: "—",
        ...(spec.graphics ? { graphics: spec.graphics } : {}),
      },
      ...(spec.footerNotes && spec.footerNotes.length > 0 ? { footerNotes: [...spec.footerNotes] } : {}),
    };
    ctx.edit({ type: "create_view", viewId, name: spec.name, viewType: "schedule", props: { scheduleV2: definition } });
    return viewId;
  },
  /**
   * Changes a static table's rows in one undo step: `update` cells of rows picked by index or by cell values,
   * `remove` rows, `add` rows (at `at`), or replace every row with `rows`. Row targets are found in the rows as they
   * stand before the edit. Where the table is placed, its sheet shows the new rows.
   */
  editStaticTable(ctx: ScriptContext, table: string, spec: EditStaticTableSpec): EditStaticTableResult {
    const planned = onWorking(ctx, "documents.editStaticTable", (model) => {
      const view = viewIn(model, table, "static table");
      const def = view.viewType === "schedule" ? storedDefinition(view) : null;
      if (!def || def.source.kind !== "static") throw new ScriptRunError(`${view.name} isn't a static table (documents.staticTable makes one). A schedule of elements changes with documents.editScheduleCells.`);
      const source = def.source;
      const keys = new Set(source.columns.map((c) => c.key));
      const patches = spec.update ?? [];
      const removals = spec.remove ?? [];
      const additions = spec.add ?? [];
      if (spec.rows !== undefined && (patches.length > 0 || removals.length > 0 || additions.length > 0)) throw new ScriptRunError("Give either rows (every row) or update/remove/add, not both.");
      if (spec.rows === undefined && patches.length === 0 && removals.length === 0 && additions.length === 0) throw new ScriptRunError("Nothing to change: give update, remove, add or rows.");
      let rows: StaticScheduleRow[];
      let removed = source.rows.length;
      const updated = new Set<number>();
      if (spec.rows !== undefined) {
        rows = spec.rows.map((r, i) => staticCells(view.name, keys, r, `rows[${i}]`));
      } else {
        const before = source.rows;
        const next: StaticScheduleRow[] = before.map((r) => ({ ...r }));
        patches.forEach((p, i) => {
          const at = staticRowIndex(view.name, before, p.row, `update[${i}]`);
          updated.add(at);
          next[at] = { ...next[at], ...staticCells(view.name, keys, p.values, `update[${i}]`) };
        });
        const gone = new Set(removals.map((r, i) => staticRowIndex(view.name, before, r, `remove[${i}]`)));
        // Two selectors can identify the same original row. Count it once, as removed if it is gone.
        removed = gone.size;
        for (const i of gone) updated.delete(i);
        rows = next.filter((_, i) => !gone.has(i));
        const added = additions.map((r, i) => staticCells(view.name, keys, r, `add[${i}]`));
        const at = spec.at ?? rows.length;
        if (!Number.isInteger(at) || at < 0 || at > rows.length) throw new ScriptRunError(`at: rows can go at 0 to ${rows.length}, not ${at}.`);
        rows.splice(at, 0, ...added);
      }
      return { viewId: view.id, definition: { ...def, source: { ...source, rows } }, result: { viewId: view.id, rows: rows.length, updated: updated.size, removed, added: spec.rows === undefined ? additions.length : rows.length } };
    });
    ctx.edit({ type: "set_view_properties", viewId: planned.viewId, props: { scheduleV2: planned.definition } });
    return planned.result;
  },
  /** Places a multi-column CSI specification / general notes block (`table: { kind: "spec_sheet" }`) onto a sheet with deterministic auto-flow across 2–4 columns. `at` is paper millimetres from the sheet's top-left corner (y down). */
  placeSpecSheet(
    ctx: ScriptContext,
    sheetRef: string,
    at: { readonly x: Measure; readonly y: Measure },
    opts: PlaceSpecSheetOptions,
  ): string {
    const sheetId = onWorking(ctx, "documents.placeSpecSheet", (m) => resolveSheetElement(ctx, m, sheetRef).id);
    const itemId = opts.id ?? ctx.id("spec-sheet");
    const columns = opts.columns ?? 3;
    ctx.edit({
      type: "add_field_block",
      itemId,
      sheetId,
      at: { x: measureIn(at.x, "mm"), y: measureIn(at.y, "mm") },
      ...(opts.textSize !== undefined ? { textSize: measureIn(opts.textSize, "mm") } : { textSize: 2.0 }),
      block: {
        template: opts.title,
        title: opts.title,
        table: {
          kind: "spec_sheet",
          title: opts.title,
          columns,
          ...(opts.columnGapMm !== undefined ? { columnGapMm: opts.columnGapMm } : {}),
          ...(opts.maxHeightMm !== undefined ? { maxHeightMm: opts.maxHeightMm } : {}),
          ...(opts.widthMm !== undefined ? { widthMm: opts.widthMm } : {}),
          sections: opts.sections.map((s) => ({
            ...(s.code !== undefined ? { code: s.code } : {}),
            heading: s.heading,
            paragraphs: [...s.paragraphs],
          })),
          ...(opts.graphics !== undefined ? { graphics: opts.graphics } : {}),
        },
      },
    });
    return itemId;
  },
  /** Places a live, model-driven legend (active system line styles + actual 2D part symbols & live counts) onto a sheet. */
  placeLegend(
    ctx: ScriptContext,
    sheetRef: string,
    at: { readonly x: Measure; readonly y: Measure },
    opts: PlaceLegendOptions = {},
  ): string {
    const sheetId = onWorking(ctx, "documents.placeLegend", (m) => resolveSheetElement(ctx, m, sheetRef).id);
    const itemId = opts.id ?? ctx.id(opts.discipline ? `legend-${opts.discipline}` : "legend");
    const defaultTitle = opts.discipline ? `${opts.discipline.toUpperCase()} LEGEND` : "MODEL LEGEND";
    const title = opts.title ?? defaultTitle;
    ctx.edit({
      type: "add_field_block",
      itemId,
      sheetId,
      at: { x: measureIn(at.x, "mm"), y: measureIn(at.y, "mm") },
      ...(opts.textSize !== undefined ? { textSize: measureIn(opts.textSize, "mm") } : { textSize: 2.0 }),
      block: {
        template: title,
        title,
        table: {
          kind: "legend",
          ...(opts.discipline !== undefined ? { discipline: opts.discipline } : {}),
          ...(opts.includeSystems !== undefined
            ? { includeSystems: typeof opts.includeSystems === "boolean" ? opts.includeSystems : [...opts.includeSystems] }
            : {}),
          ...(opts.includeRiseDrop !== undefined
            ? { includeRiseDrop: typeof opts.includeRiseDrop === "boolean" ? opts.includeRiseDrop : [...opts.includeRiseDrop] }
            : {}),
          ...(opts.riseDropDetail !== undefined ? { riseDropDetail: opts.riseDropDetail } : {}),
          ...(opts.includeParts !== undefined ? { includeParts: opts.includeParts } : {}),
          ...(opts.includeCategories !== undefined ? { includeCategories: [...opts.includeCategories] } : {}),
          ...(opts.excludeCategories !== undefined ? { excludeCategories: [...opts.excludeCategories] } : {}),
          ...(opts.showQuantities !== undefined ? { showQuantities: opts.showQuantities } : {}),
          ...(opts.groupBy !== undefined ? { groupBy: opts.groupBy } : {}),
          ...(opts.sortBy !== undefined ? { sortBy: opts.sortBy } : {}),
          ...(opts.showDescriptions !== undefined ? { showDescriptions: opts.showDescriptions } : {}),
          ...(opts.lineSeparator !== undefined ? { lineSeparator: opts.lineSeparator } : {}),
          ...(opts.columns !== undefined ? { columns: opts.columns } : {}),
          ...(opts.monochromeLines !== undefined ? { monochromeLines: opts.monochromeLines } : {}),
          ...(opts.graphics !== undefined ? { graphics: opts.graphics } : {}),
        },
      },
    });
    return itemId;
  },
  /** Updates an existing live legend's filters, grouping, sorting, quantities, line styling, or table graphics without replacing it. */
  updateLegend(
    ctx: ScriptContext,
    itemId: string,
    changes: Omit<PlaceLegendOptions, "id" | "textSize" | "graphics"> & { readonly graphics?: SheetTableGraphics | null },
  ): void {
    const existing = onWorking(ctx, "documents.updateLegend", (m) => {
      const el = m.elements[itemId];
      if (!el || el.kind !== "drawing_item" || el.shape !== "field_block" || el.block?.table?.kind !== "legend") {
        throw new Error(`No live legend drawing item "${itemId}" in the script's reads.`);
      }
      return el.block;
    });
    const cur = existing.table!;
    if (cur.kind !== "legend") throw new Error(`Drawing item "${itemId}" is not a legend block.`);
    const { graphics: graphicsChange, ...restChanges } = changes;
    const merged = { ...cur, ...restChanges };
    const nextGraphics = graphicsChange === null ? undefined : graphicsChange !== undefined ? graphicsChange : cur.graphics;
    ctx.edit({
      type: "edit_field_block",
      itemId,
      ...(changes.title !== undefined ? { title: changes.title, template: changes.title } : {}),
      table: {
        kind: "legend",
        ...(merged.discipline !== undefined ? { discipline: merged.discipline } : {}),
        ...(merged.includeSystems !== undefined
          ? { includeSystems: typeof merged.includeSystems === "boolean" ? merged.includeSystems : [...merged.includeSystems] }
          : {}),
        ...(merged.includeRiseDrop !== undefined
          ? { includeRiseDrop: typeof merged.includeRiseDrop === "boolean" ? merged.includeRiseDrop : [...merged.includeRiseDrop] }
          : {}),
        ...(merged.riseDropDetail !== undefined ? { riseDropDetail: merged.riseDropDetail } : {}),
        ...(merged.includeParts !== undefined ? { includeParts: merged.includeParts } : {}),
        ...(merged.includeCategories !== undefined ? { includeCategories: [...merged.includeCategories] } : {}),
        ...(merged.excludeCategories !== undefined ? { excludeCategories: [...merged.excludeCategories] } : {}),
        ...(merged.showQuantities !== undefined ? { showQuantities: merged.showQuantities } : {}),
        ...(merged.groupBy !== undefined ? { groupBy: merged.groupBy } : {}),
        ...(merged.sortBy !== undefined ? { sortBy: merged.sortBy } : {}),
        ...(merged.showDescriptions !== undefined ? { showDescriptions: merged.showDescriptions } : {}),
        ...(merged.lineSeparator !== undefined ? { lineSeparator: merged.lineSeparator } : {}),
        ...(merged.columns !== undefined ? { columns: merged.columns } : {}),
        ...(merged.monochromeLines !== undefined ? { monochromeLines: merged.monochromeLines } : {}),
        ...(nextGraphics !== undefined ? { graphics: nextGraphics } : {}),
      },
      ...(graphicsChange === null ? { graphics: null } : {}),
    });
  },
  /** Places a live calculation sheet table block (rendered identically in browser and PDF) onto a sheet. */
  placeCalcBlock(
    ctx: ScriptContext,
    sheetRef: string,
    templateId: string,
    at: { readonly x: Measure; readonly y: Measure },
    opts: PlaceCalcBlockOptions = {},
  ): string {
    const sheetId = onWorking(ctx, "documents.placeCalcBlock", (m) => resolveSheetElement(ctx, m, sheetRef).id);
    const itemId = opts.id ?? ctx.id(`calc-${templateId}`);
    const mergedOptions: Record<string, string | number | boolean> = {
      ...((opts.options ?? {}) as Record<string, string | number | boolean>),
      ...(opts.useBuiltinFallback ? { useBuiltinFallback: true } : {}),
    };
    const hasOptions = Object.keys(mergedOptions).length > 0;
    const title = opts.title;
    const templateCaption = opts.caption ?? title ?? templateId;
    ctx.edit({
      type: "add_field_block",
      itemId,
      sheetId,
      at: { x: measureIn(at.x, "mm"), y: measureIn(at.y, "mm") },
      ...(opts.textSize !== undefined ? { textSize: measureIn(opts.textSize, "mm") } : { textSize: 1.9 }),
      block: {
        template: templateCaption,
        ...(title !== undefined ? { title } : {}),
        ...(opts.subjectId !== undefined ? { subjectId: opts.subjectId } : {}),
        calc: {
          template: templateId,
          ...(hasOptions ? { options: mergedOptions } : {}),
        },
        ...(opts.graphics !== undefined ? { graphics: opts.graphics } : {}),
      },
    });
    return itemId;
  },
  /** Updates a live calculation block's configurable options (e.g. `hunterCurve`, `supplyPsi`, `maxVelocityFps`, `maxFrictionPsi`, `useBuiltinFallback`) and optional `graphics` (`null` resets). */
  updateCalcBlock(
    ctx: ScriptContext,
    itemId: string,
    changes: Pick<PlaceCalcBlockOptions, "title" | "subjectId" | "useBuiltinFallback" | "options"> & { readonly graphics?: SheetTableGraphics | null },
  ): void {
    const existing = onWorking(ctx, "documents.updateCalcBlock", (m) => {
      const el = m.elements[itemId];
      if (!el || el.kind !== "drawing_item" || el.shape !== "field_block" || !el.block?.calc) {
        throw new Error(`No live calculation block "${itemId}" in the script's reads.`);
      }
      return el.block;
    });
    const nextOptions: Record<string, string | number | boolean> = {
      ...((existing.calc?.options ?? {}) as Record<string, string | number | boolean>),
      ...((changes.options ?? {}) as Record<string, string | number | boolean>),
      ...(changes.useBuiltinFallback !== undefined ? { useBuiltinFallback: changes.useBuiltinFallback } : {}),
    };
    ctx.edit({
      type: "edit_field_block",
      itemId,
      ...(changes.title !== undefined ? { title: changes.title } : {}),
      ...(changes.subjectId !== undefined ? { subjectId: changes.subjectId } : {}),
      calc: {
        template: existing.calc!.template,
        ...(Object.keys(nextOptions).length > 0 ? { options: nextOptions } : {}),
      },
      ...(changes.graphics !== undefined ? { graphics: changes.graphics } : {}),
    });
  },
  /** Places a live printable sheet chart (e.g. `"plumbing.hunter_curve"` or `"plumbing.friction_loss_chart"`) on `sheet` within `[x, y, width, height]` (paper units); returns the item id. */
  placeChart(
    ctx: ScriptContext,
    sheet: string,
    chart: string,
    box: { readonly x: Measure; readonly y: Measure; readonly width: Measure; readonly height: Measure },
    options?: { readonly id?: string; readonly title?: string; readonly params?: Readonly<Record<string, string | number | boolean>> },
  ): string {
    const sheetId = onWorking(ctx, "documents.placeChart", (m) => resolveSheetElement(ctx, m, sheet).id);
    const x = measureIn(box.x, "mm");
    const y = measureIn(box.y, "mm");
    const w = measureIn(box.width, "mm");
    const h = measureIn(box.height, "mm");
    const itemId = options?.id ?? ctx.id("fig");
    ctx.edit({
      type: "add_drawing_item",
      itemId,
      ownerId: sheetId,
      shape: "figure",
      points: [{ x, y }, { x: x + w, y: y + h }],
      figure: {
        kind: "chart",
        chart,
        ...(options?.title ? { title: options.title } : {}),
        ...(options?.params && Object.keys(options.params).length > 0 ? { params: { ...options.params } } : {}),
      },
    });
    return itemId;
  },
  /** Returns every detail view linked to an element or system (with sheet/detail number `refCode`, e.g. `"1/P-501"`). */
  linkedDetails(ctx: ScriptContext, elementId: string): readonly LinkedDetailRef[] {
    return onWorking(ctx, "documents.linkedDetails", (m) => detailsLinkedToElement(m, elementId));
  },
  /** Returns every model element and system linked to a detail view. */
  detailLinkedElements(ctx: ScriptContext, detailViewId: string): readonly LinkedDetailElementRef[] {
    return onWorking(ctx, "documents.detailLinkedElements", (m) => elementsLinkedToDetail(m, detailViewId));
  },
  /**
   * Inspects the rendered paper-space bounding boxes of every viewport, expanded
   * calculation table, live legend, and sheet note on a sheet, reporting any
   * overlapping pairs or items encroaching on the margins/title block. Boxes
   * are paper millimetres from the sheet's top-left corner, y down (`xMm`,
   * `yMm` are a box's top-left), the frame `documents.place` and sheet notes use.
   * `drawingArea` is the sheet's drawing area as every check uses it (inside the
   * border, left of or above the title block, less a 6 mm clear band), with the
   * same 0.5 mm tolerance as the warning an edit gets and Print Proof's
   * `viewport_overhang`.
   */
  inspectSheetLayout(ctx: ScriptContext, sheetRef: string): SheetLayoutInspection {
    return onWorking(ctx, "documents.inspectSheetLayout", (model) => {
      const sheet = resolveSheetElement(ctx, model, sheetRef);
      const scene = buildSheetSceneFor(model, sheet.id, { projectName: "" });
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const items: SheetLayoutItemBox[] = [];
      const seenIds = new Set<string>();

      for (const { viewport, view } of sheetViewports(model, sheet)) {
        const frame = frameForViewport(model, viewport, view);
        items.push({
          id: viewport.id,
          kind: "viewport",
          label: view.name,
          box: {
            xMm: r2(frame.center.x - frame.size.x / 2),
            yMm: r2(frame.center.y - frame.size.y / 2),
            widthMm: r2(frame.size.x),
            heightMm: r2(frame.size.y),
          },
        });
        seenIds.add(viewport.id);
      }

      for (const [itemId, b] of Object.entries(scene.itemBounds ?? {})) {
        const el = model.elements[itemId];
        const blockSpec = el && el.kind === "drawing_item" ? el.block : undefined;
        const kind: SheetLayoutItemBox["kind"] =
          blockSpec?.table?.kind === "legend"
            ? "legend"
            : blockSpec?.calc
              ? "calc"
              : blockSpec !== undefined
                ? "block"
                : "note";
        const label = blockSpec?.title ?? blockSpec?.template ?? itemId;
        items.push({
          id: itemId,
          kind,
          label,
          box: { xMm: r2(b.x), yMm: r2(b.y), widthMm: r2(b.w), heightMm: r2(b.h) },
        });
        seenIds.add(itemId);
      }

      for (const tb of scene.textBlocks ?? []) {
        const id = tb.itemId ?? "";
        if (!id || seenIds.has(id)) continue;
        // Only treat top-level sheet drawing items as sheet layout boxes; skip text blocks inside viewports (e.g. riser diagram labels).
        const ownerEl = model.elements[id];
        if (!ownerEl || ownerEl.kind !== "drawing_item" || ownerEl.ownerId !== sheet.id) continue;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const line of tb.layout.lines) {
          minX = Math.min(minX, tb.origin.x + line.left);
          minY = Math.min(minY, tb.origin.y + line.top);
          maxX = Math.max(maxX, tb.origin.x + line.right);
          maxY = Math.max(maxY, tb.origin.y + line.top + line.height);
        }
        if (!Number.isFinite(minX)) continue;
        const firstText = tb.layout.lines[0]?.pieces.map((p) => p.text).join("").trim() ?? id;
        items.push({
          id,
          kind: "note",
          label: firstText,
          box: { xMm: r2(minX), yMm: r2(minY), widthMm: r2(maxX - minX), heightMm: r2(maxY - minY) },
        });
        seenIds.add(id);
      }

      const overlaps: { readonly a: string; readonly b: string; readonly overlapAreaMm2: number }[] = [];
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i]!;
          const b = items[j]!;
          const ox = Math.min(a.box.xMm + a.box.widthMm, b.box.xMm + b.box.widthMm) - Math.max(a.box.xMm, b.box.xMm);
          const oy = Math.min(a.box.yMm + a.box.heightMm, b.box.yMm + b.box.heightMm) - Math.max(a.box.yMm, b.box.yMm);
          if (ox > 0.5 && oy > 0.5) {
            overlaps.push({ a: a.id, b: b.id, overlapAreaMm2: r2(ox * oy) });
          }
        }
      }

      const tbRow = sheet.props?.titleBlockRow;
      // The same drawing area and tolerance as the warning an edit gets and Print Proof's viewport_overhang (`frameOverhang`).
      const drawingArea = sheetDrawingArea(sheet);
      const t = OVERHANG_TOLERANCE_MM;
      const orientation = tbRow ? titleBlockOrientationOf(tbRow.definition) : "right";
      const paper = (mmVal: number): string => paperLengthText(mmVal, unitSystemOf(model));
      const outOfBounds: { readonly id: string; readonly reason: string }[] = [];
      for (const item of items) {
        const right = item.box.xMm + item.box.widthMm;
        const bottom = item.box.yMm + item.box.heightMm;
        if (item.box.xMm < drawingArea.min.x - t)
          outOfBounds.push({ id: item.id, reason: `left edge ${paper(item.box.xMm)} < ${paper(drawingArea.min.x)} margin` });
        else if (item.box.yMm < drawingArea.min.y - t)
          outOfBounds.push({ id: item.id, reason: `top edge ${paper(item.box.yMm)} < ${paper(drawingArea.min.y)} margin` });
        else if (right > drawingArea.max.x + t)
          outOfBounds.push({
            id: item.id,
            reason:
              orientation === "right"
                ? `right edge ${paper(right)} encroaches on title block (${paper(drawingArea.max.x)})`
                : `right edge ${paper(right)} exceeds drawing area (${paper(drawingArea.max.x)})`,
          });
        else if (bottom > drawingArea.max.y + t)
          outOfBounds.push({
            id: item.id,
            reason:
              orientation === "bottom"
                ? `bottom edge ${paper(bottom)} encroaches on title block (${paper(drawingArea.max.y)})`
                : `bottom edge ${paper(bottom)} exceeds drawing area (${paper(drawingArea.max.y)})`,
          });
      }

      return {
        sheetId: sheet.id,
        sheetNumber: sheet.number,
        paper: { widthMm: r2(scene.paper.x), heightMm: r2(scene.paper.y) },
        drawingArea: {
          xMm: r2(drawingArea.min.x),
          yMm: r2(drawingArea.min.y),
          widthMm: r2(drawingArea.max.x - drawingArea.min.x),
          heightMm: r2(drawingArea.max.y - drawingArea.min.y),
        },
        items,
        overlaps,
        outOfBounds,
      };
    });
  },
  /** Queues a sheet PNG image to be rasterized by the host and attached to `bim_run_script`'s answer (with review markups included by default). */
  renderSheet(
    ctx: ScriptContext,
    sheetRef: string,
    opts: {
      readonly label?: string;
      /** Crop to this paper box: millimetres from the sheet's top-left corner, y down. */
      readonly regionMm?: RenderBox;
      readonly includeMarkups?: boolean;
      readonly includeResolvedMarkups?: boolean;
      readonly monochromeSheet?: boolean;
      readonly highlightIds?: readonly string[];
      /** Saved 3D views: draw linked models (the architect's IFC) as halftone context. Default true. */
      readonly linkedModels?: boolean;
      readonly dpi?: number;
      readonly maxPx?: number;
    } = {},
  ): ScriptRenderRequest {
    const req = onWorking(ctx, "documents.renderSheet", (model): ScriptRenderRequest => {
      const sheet = resolveSheetElement(ctx, model, sheetRef);
      return {
        kind: "sheet",
        targetId: sheet.id,
        label: opts.label ?? `Sheet ${sheet.number} (${sheet.title})`,
        ...(opts.regionMm ? { regionMm: renderBox(opts.regionMm, "regionMm", false) } : {}),
        includeMarkups: opts.includeMarkups ?? true,
        ...(opts.includeResolvedMarkups ? { includeResolvedMarkups: true } : {}),
        ...(opts.monochromeSheet !== undefined ? { monochromeSheet: opts.monochromeSheet } : {}),
        ...(opts.highlightIds && opts.highlightIds.length > 0 ? { highlightIds: [...opts.highlightIds] } : {}),
        ...(opts.linkedModels === false ? { linkedModels: false } : {}),
        ...(opts.dpi !== undefined ? { dpi: opts.dpi } : {}),
        ...(opts.maxPx !== undefined ? { maxPx: opts.maxPx } : {}),
      };
    });
    ctx.render(req);
    return req;
  },
  /**
   * Queues a view PNG image to be rasterized by the host and attached to `bim_run_script`'s answer.
   * `regionMm` is in PAPER mm of the view's printed frame (not model mm). A saved 3D view prints
   * from its camera, clipped to its 3D crop box, with linked models as halftone context.
   */
  renderView(
    ctx: ScriptContext,
    viewRef: string,
    opts: {
      readonly label?: string;
      /** Paper millimetres from the image's top-left corner, not model millimetres (use `modelRegion` or `around` to crop by the model). */
      readonly regionMm?: RenderBox;
      readonly modelRegion?: RenderBox;
      readonly around?: readonly string[];
      readonly padding?: Measure;
      readonly highlightIds?: readonly string[];
      /** Saved 3D views: draw linked models (the architect's IFC) as halftone context. Default true. */
      readonly linkedModels?: boolean;
      readonly dpi?: number;
      readonly maxPx?: number;
    } = {},
  ): ScriptRenderRequest {
    const crops = [opts.regionMm, opts.modelRegion, opts.around].filter((c) => c !== undefined).length;
    if (crops > 1) throw new ScriptRunError("documents.renderView takes one crop: regionMm (paper millimetres), modelRegion (model coordinates) or around (element ids).");
    if (opts.around !== undefined && (!Array.isArray(opts.around) || opts.around.length === 0)) throw new ScriptRunError("documents.renderView around is a list of element ids.");
    const req = onWorking(ctx, "documents.renderView", (model): ScriptRenderRequest => {
      const trimmed = viewRef.trim();
      const direct = model.elements[trimmed];
      let view = direct && direct.kind === "view" && !direct.deleted ? direct : undefined;
      if (!view) {
        const lower = trimmed.toLowerCase();
        for (const el of Object.values(model.elements)) {
          if (el.kind === "view" && !el.deleted && el.name.toLowerCase() === lower) {
            view = el;
            break;
          }
        }
      }
      if (!view) throw new ScriptRunError(`View "${viewRef}" was not found.`);
      return {
        kind: "view",
        targetId: view.id,
        label: opts.label ?? `View ${view.name}`,
        ...(opts.regionMm ? { regionMm: renderBox(opts.regionMm, "regionMm", false) } : {}),
        ...(opts.modelRegion ? { modelRegionMm: renderBox(opts.modelRegion, "modelRegion", true) } : {}),
        ...(opts.around ? { aroundIds: [...opts.around], ...(opts.padding ? { aroundPadMm: mm(opts.padding, "padding") } : {}) } : {}),
        ...(opts.highlightIds && opts.highlightIds.length > 0 ? { highlightIds: [...opts.highlightIds] } : {}),
        ...(opts.linkedModels === false ? { linkedModels: false } : {}),
        ...(opts.dpi !== undefined ? { dpi: opts.dpi } : {}),
        ...(opts.maxPx !== undefined ? { maxPx: opts.maxPx } : {}),
      };
    });
    ctx.render(req);
    return req;
  },
  /**
   * Queues a 3D mesh, BIM, CAD or sheet export (`glb`, `obj`, `stl`, `ifc`, `dwg`,
   * `dxf`, `pdf`, or an add-on export target) to be written by the host and returned
   * with a download URL or file path in `bim_run_script`'s answer.
   */
  exportModel(ctx: ScriptContext, spec: ExportModelSpec = {}): ScriptExportRequest {
    const target = (spec.format ?? "glb").trim().toLowerCase();
    if (!target) throw new ScriptRunError('documents.exportModel requires a non-empty format such as "glb", "obj", "stl", "ifc", "dwg", or "dxf".');
    if (target === "pdf" && (!spec.scope || spec.scope === "model" || (!("sheet" in spec.scope) && !("sheets" in spec.scope)))) {
      throw new ScriptRunError('PDF requires scope: { sheet: "M-101" } or scope: { sheets: ["M-101", "A-101"] }.');
    }
    const req = onWorking(ctx, "documents.exportModel", (model): ScriptExportRequest => {
      let scope: ScriptExportRequest["scope"];
      let defaultLabel: string;
      const rawScope = spec.scope ?? "model";
      if (rawScope === "model") {
        scope = { kind: "model" };
        defaultLabel = `Model export (${target.toUpperCase()})`;
      } else if ("level" in rawScope) {
        const wanted = rawScope.level.trim();
        const direct = model.elements[wanted];
        let level = direct && direct.kind === "level" ? direct : undefined;
        if (!level) {
          const lower = wanted.toLowerCase();
          for (const el of Object.values(model.elements)) {
            if (el.kind === "level" && el.name.toLowerCase() === lower) {
              level = el;
              break;
            }
          }
        }
        if (!level) throw new ScriptRunError(`Level "${rawScope.level}" was not found.`);
        scope = { kind: "level", levelId: level.id };
        defaultLabel = `${level.name} (${target.toUpperCase()})`;
      } else if ("view" in rawScope) {
        const v = viewIn(model, rawScope.view, "exportModel");
        scope = { kind: "view", viewId: v.id };
        defaultLabel = `${v.name} (${target.toUpperCase()})`;
      } else if ("sheets" in rawScope) {
        if (target !== "pdf") throw new ScriptRunError("A sheet set requires PDF format.");
        if (!Array.isArray(rawScope.sheets) || !rawScope.sheets.length || rawScope.sheets.length > MAX_SCRIPT_PDF_SHEETS) {
          throw new ScriptRunError(`Choose 1 to ${MAX_SCRIPT_PDF_SHEETS} sheets for a PDF set.`);
        }
        const numbers = new Map<string, string>();
        for (const el of Object.values(model.elements)) {
          if (el.kind === "sheet" && !el.deleted) {
            numbers.set(el.number.trim().toLowerCase(), el.id);
          }
        }
        const sheetIds = rawScope.sheets.map(ref => {
          const key = typeof ref === "string" ? ref.trim() : "";
          const direct = model.elements[key];
          const id = direct?.kind === "sheet" && !direct.deleted ? direct.id : numbers.get(key.toLowerCase());
          if (!id) throw new ScriptRunError(`No sheet "${key}" in what the script reads. Use a sheet id or number.`);
          return id;
        });
        scope = { kind: "sheets", sheetIds };
        defaultLabel = `${sheetIds.length} sheets (PDF)`;
      } else if ("sheet" in rawScope) {
        const sheetId = sheetIdIn(model, rawScope.sheet);
        const s = model.elements[sheetId];
        scope = { kind: "sheet", sheetId };
        defaultLabel = `Sheet ${s && s.kind === "sheet" ? s.number : rawScope.sheet} (${target.toUpperCase()})`;
      } else {
        if (!Array.isArray(rawScope.elements) || rawScope.elements.length === 0) {
          throw new ScriptRunError("documents.exportModel elements scope requires at least one element id, part type id, or part mark.");
        }
        const resolvedIds: string[] = [];
        const seen = new Set<string>();
        for (const ref of rawScope.elements) {
          const trimmed = ref.trim();
          if (!trimmed) continue;
          const direct = model.elements[trimmed];
          if (direct && !("deleted" in direct && direct.deleted)) {
            if (!seen.has(direct.id)) {
              seen.add(direct.id);
              resolvedIds.push(direct.id);
            }
            continue;
          }
          const lower = trimmed.toLowerCase();
          let matchedId: string | null = null;
          for (const el of Object.values(model.elements)) {
            if ("deleted" in el && el.deleted) continue;
            if (el.kind === "part" && el.mark.trim().toLowerCase() === lower) {
              matchedId = el.id;
              break;
            }
            if (el.kind === "part_type" && el.definition.typeName.trim().toLowerCase() === lower) {
              matchedId = el.id;
              break;
            }
          }
          const finalId = matchedId ?? trimmed;
          if (!seen.has(finalId)) {
            seen.add(finalId);
            resolvedIds.push(finalId);
          }
        }
        if (resolvedIds.length === 0) {
          throw new ScriptRunError("documents.exportModel elements scope resolved no non-empty ids.");
        }
        scope = { kind: "elements", ids: resolvedIds };
        defaultLabel =
          resolvedIds.length === 1
            ? `${resolvedIds[0]} (${target.toUpperCase()})`
            : `${resolvedIds.length} elements (${target.toUpperCase()})`;
      }
      return {
        target,
        scope,
        label: spec.label?.trim() || defaultLabel,
        ...(spec.fileName?.trim() ? { fileName: spec.fileName.trim() } : {}),
        ...(spec.detail !== undefined ? { detail: spec.detail } : {}),
        ...(spec.centerAtOrigin !== undefined ? { centerAtOrigin: spec.centerAtOrigin } : {}),
        ...(spec.unit !== undefined ? { unit: spec.unit } : {}),
        ...(spec.upAxis !== undefined ? { upAxis: spec.upAxis } : {}),
        ...(spec.version !== undefined ? { version: spec.version } : {}),
        ...(spec.mode !== undefined ? { mode: spec.mode } : {}),
      };
    });
    ctx.export(req);
    return req;
  },
  /** Lists every linked CAD (`.dwg` / `.dxf`), vector PDF, or image underlay on the model with its 3D host plane and layer table. */
  underlays(ctx: ScriptContext): readonly UnderlaySummary[] {
    return onWorking(ctx, "documents.underlays", (model) =>
      allUnderlays(model.elements).map((u): UnderlaySummary => {
        const frame = resolveUnderlayFrame(model.elements, u);
        return {
          id: u.id,
          ...(u.source.provider === "model.files" ? { modelFileId: u.source.ref } : {}),
          ...(u.source.page ? { page: u.source.page } : {}),
          name: u.source.name,
          format: u.source.format,
          ...(u.source.sourceFileDigest !== undefined ? { sourceFileDigest: u.source.sourceFileDigest } : {}),
          hostKind: u.placement?.kind ?? "level",
          hostLevelId: underlayHostLevelId(u) ?? null,
          hostLabel: frame?.hostLabel ?? u.levelId,
          orientation: frame?.orientation ?? null,
          calibrated: isCalibrated(u),
          visible: u.hidden !== true,
          locked: u.locked ?? false,
          opacityPct: u.opacityPct ?? 50,
          displayMode: u.displayMode ?? "background",
          colorMode: u.colorMode ?? "preserve",
          viewOnlyId: u.viewOnlyId ?? null,
          layers: u.vectors?.layers.map((l) => l.name) ?? [],
          hiddenLayers: u.hiddenLayers ? [...u.hiddenLayers] : [],
          segmentCount: u.vectors?.segments.length ?? 0,
          textCount: u.vectors?.texts?.length ?? 0,
          ...(u.vectors?.externalDrawingCount !== undefined ? { externalDrawingCount: u.vectors.externalDrawingCount } : {}),
        };
      }),
    );
  },
  /**
   * Links a scaled CAD (`.dwg` / `.dxf`) or vector PDF underlay onto a Level,
   * Reference Plane, Section/Elevation View Plane, or explicit 3D Plane.
   */
  linkCad(ctx: ScriptContext, spec: LinkCadUnderlaySpec): string {
    if (spec.modelFileId !== undefined && (spec.ref !== undefined || !spec.sourceFileDigest || !/^[a-zA-Z0-9_-]{1,128}$/.test(spec.modelFileId)))
      throw new ScriptRunError("Supply a model file id with its original digest and omit ref.");
    const underlayId = spec.id ?? ctx.id("cad-underlay");
    const resolved = onWorking(ctx, "documents.linkCad", (model) => {
      const findLevelId = (ref: string): ElementId => {
        const direct = model.elements[ref];
        if (direct && direct.kind === "level") return direct.id;
        const lower = ref.trim().toLowerCase();
        for (const el of Object.values(model.elements)) {
          if (el.kind === "level" && el.name.toLowerCase() === lower) return el.id;
        }
        throw new ScriptRunError(`Level "${ref}" was not found.`);
      };
      const firstLevelId = (): ElementId => {
        const levels = Object.values(model.elements)
          .filter((el): el is Extract<typeof el, { kind: "level" }> => el.kind === "level")
          .sort((a, b) => a.elevationMm - b.elevationMm);
        if (levels.length === 0) throw new ScriptRunError("Create at least one level before linking a CAD underlay.");
        return levels[0]!.id;
      };

      let levelId: ElementId;
      let placement: UnderlayPlacement;
      if (spec.host.kind === "level") {
        levelId = findLevelId(spec.host.level);
        placement = {
          kind: "level",
          levelId,
          ...(spec.host.elevationOffset !== undefined ? { elevationOffsetMm: mm(spec.host.elevationOffset, "Elevation offset") } : {}),
        };
      } else if (spec.host.kind === "reference_plane") {
        const wanted = spec.host.referencePlane.trim();
        const direct = model.elements[wanted];
        let rp = direct && direct.kind === "reference_plane" ? direct : undefined;
        if (!rp) {
          const lower = wanted.toLowerCase();
          for (const el of Object.values(model.elements)) {
            if (el.kind === "reference_plane" && el.name?.toLowerCase() === lower) {
              rp = el;
              break;
            }
          }
        }
        if (!rp) throw new ScriptRunError(`Reference plane "${spec.host.referencePlane}" was not found.`);
        levelId = rp.levelId;
        placement = {
          kind: "reference_plane",
          referencePlaneId: rp.id,
          ...(spec.host.baseElevation !== undefined ? { baseElevationMm: mm(spec.host.baseElevation, "Base elevation") } : {}),
        };
      } else if (spec.host.kind === "view_plane") {
        const v = viewIn(model, spec.host.view, "linkCad");
        levelId = v.props?.level ? findLevelId(v.props.level) : firstLevelId();
        placement = {
          kind: "view_plane",
          viewId: v.id,
        };
      } else {
        levelId = firstLevelId();
        placement = {
          kind: "plane",
          origin: {
            x: mm(spec.host.origin.x, "Plane origin x"),
            y: mm(spec.host.origin.y, "Plane origin y"),
            z: mm(spec.host.origin.z, "Plane origin z"),
          },
          uAxis: spec.host.uAxis,
          vAxis: spec.host.vAxis,
        };
      }
      const viewOnlyId = spec.viewOnly ? viewIn(model, spec.viewOnly, "linkCad").id : undefined;
      return { levelId, placement, viewOnlyId };
    });

    const format = spec.format ?? "dwg";
    const normalizeVectors = (input: UnderlayVectorData | LinkCadVectorInput): UnderlayVectorData => {
      if ("bounds" in input) return input;
      const layerList = [...input.layers];
      const layerIdxByName = new Map<string, number>();
      layerList.forEach((l, i) => layerIdxByName.set(l.name.toUpperCase(), i));
      const idxOf = (name?: string): number => {
        const key = (name?.trim() || "0").toUpperCase();
        const hit = layerIdxByName.get(key);
        if (hit !== undefined) return hit;
        const idx = layerList.length;
        layerList.push({ name: name?.trim() || "0", visible: true });
        layerIdxByName.set(key, idx);
        return idx;
      };
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const segments = input.segments.map((s): readonly [number, number, number, number, number] => {
        minX = Math.min(minX, s.x1, s.x2);
        minY = Math.min(minY, s.y1, s.y2);
        maxX = Math.max(maxX, s.x1, s.x2);
        maxY = Math.max(maxY, s.y1, s.y2);
        return [s.x1, s.y1, s.x2, s.y2, idxOf(s.layer)];
      });
      const texts = input.texts?.map((t) => {
        minX = Math.min(minX, t.x);
        minY = Math.min(minY, t.y);
        maxX = Math.max(maxX, t.x);
        maxY = Math.max(maxY, t.y);
        return {
          x: t.x,
          y: t.y,
          text: t.text,
          height: t.height ?? 1,
          ...(t.rotationDeg !== undefined ? { rotationDeg: t.rotationDeg } : {}),
          layerIndex: idxOf(t.layer),
        };
      });
      return {
        layers: layerList,
        segments,
        ...(texts && texts.length > 0 ? { texts } : {}),
        bounds: Number.isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 0, maxY: 0 },
        ...(input.unit ? { cadUnit: input.unit } : {}),
      };
    };

    const vectors = normalizeVectors(spec.vectors);
    const calibration = spec.paperScale
      ? { method: "stated_scale" as const, scale: spec.paperScale }
      : { method: "cad_units" as const, unit: spec.cadUnit ?? vectors.cadUnit ?? "in" };

    ctx.edit({
      type: "place_underlay",
      underlayId,
      levelId: resolved.levelId,
      source: {
        format,
        provider: spec.modelFileId ? "model.files" : "local.cad",
        ref: spec.modelFileId ?? (spec.ref?.trim() || `${underlayId}.${format}`),
        ...(format === "pdf" ? { page: spec.page ?? 1 } : {}),
        name: spec.name.trim(),
        ...(spec.sourceFileDigest !== undefined ? { sourceFileDigest: spec.sourceFileDigest } : {}),
      },
      placement: resolved.placement,
      ...(resolved.viewOnlyId ? { viewOnlyId: resolved.viewOnlyId } : {}),
      displayMode: spec.displayMode ?? "background",
      colorMode: spec.colorMode ?? "preserve",
      ...(spec.hiddenLayers && spec.hiddenLayers.length > 0 ? { hiddenLayers: [...spec.hiddenLayers] } : {}),
      vectors,
      calibration,
      ...(spec.modelAt ? { modelAt: { x: mm(spec.modelAt.x, "modelAt.x"), y: mm(spec.modelAt.y, "modelAt.y") } } : {}),
      ...(spec.rotationDeg !== undefined ? { rotationDeg: spec.rotationDeg } : {}),
      opacityPct: spec.opacityPct ?? 55,
      locked: spec.locked ?? true,
    });
    return underlayId;
  },
  /** Replace one pinned source in place. The previous digest prevents stale reloads. */
  reloadCad(ctx: ScriptContext, underlayId: string, spec: ReloadCadSpec): void {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(spec.modelFileId)) throw new ScriptRunError("Supply an opaque model file id.");
    const { modelFileId, vectors, ...source } = spec;
    ctx.edit({ type: "edit_underlay", underlayId, vectors, replacement: { ...source, provider: "model.files", ref: modelFileId } });
  },
  /** Updates a linked CAD/PDF underlay's 3D host plane, layer visibility, display mode, color mode, opacity, lock, or offset. */
  editUnderlay(ctx: ScriptContext, underlayRef: string, patch: EditCadUnderlayPatch): void {
    const resolved = onWorking(ctx, "documents.editUnderlay", (model) => {
      const target =
        allUnderlays(model.elements).find((u) => u.id === underlayRef || u.source.name.toLowerCase() === underlayRef.trim().toLowerCase()) ??
        null;
      if (!target) throw new ScriptRunError(`Underlay "${underlayRef}" was not found.`);

      let placement: UnderlayPlacement | undefined;
      if (patch.host) {
        if (patch.host.kind === "level") {
          const wanted = patch.host.level.trim();
          const lv = Object.values(model.elements).find((el) => el.kind === "level" && (el.id === wanted || el.name.toLowerCase() === wanted.toLowerCase()));
          if (!lv || lv.kind !== "level") throw new ScriptRunError(`Level "${patch.host.level}" was not found.`);
          placement = {
            kind: "level",
            levelId: lv.id,
            ...(patch.host.elevationOffset !== undefined ? { elevationOffsetMm: mm(patch.host.elevationOffset, "Elevation offset") } : {}),
          };
        } else if (patch.host.kind === "reference_plane") {
          const wanted = patch.host.referencePlane.trim();
          const rp = Object.values(model.elements).find((el) => el.kind === "reference_plane" && (el.id === wanted || el.name?.toLowerCase() === wanted.toLowerCase()));
          if (!rp || rp.kind !== "reference_plane") throw new ScriptRunError(`Reference plane "${patch.host.referencePlane}" was not found.`);
          placement = {
            kind: "reference_plane",
            referencePlaneId: rp.id,
            ...(patch.host.baseElevation !== undefined ? { baseElevationMm: mm(patch.host.baseElevation, "Base elevation") } : {}),
          };
        } else if (patch.host.kind === "view_plane") {
          const v = viewIn(model, patch.host.view, "editUnderlay");
          placement = {
            kind: "view_plane",
            viewId: v.id,
          };
        } else {
          placement = {
            kind: "plane",
            origin: {
              x: mm(patch.host.origin.x, "Plane origin x"),
              y: mm(patch.host.origin.y, "Plane origin y"),
              z: mm(patch.host.origin.z, "Plane origin z"),
            },
            uAxis: patch.host.uAxis,
            vAxis: patch.host.vAxis,
          };
        }
      }
      const viewOnlyId =
        patch.viewOnly === null ? null : patch.viewOnly !== undefined ? viewIn(model, patch.viewOnly, "editUnderlay").id : undefined;
      return { underlayId: target.id, placement, viewOnlyId };
    });

    ctx.edit({
      type: "edit_underlay",
      underlayId: resolved.underlayId,
      ...(resolved.placement ? { placement: resolved.placement } : {}),
      ...(resolved.viewOnlyId !== undefined ? { viewOnlyId: resolved.viewOnlyId } : {}),
      ...(patch.displayMode !== undefined ? { displayMode: patch.displayMode } : {}),
      ...(patch.colorMode !== undefined ? { colorMode: patch.colorMode } : {}),
      ...(patch.hiddenLayers !== undefined ? { hiddenLayers: [...patch.hiddenLayers] } : {}),
      ...(patch.visible !== undefined ? { hidden: !patch.visible } : {}),
      ...(patch.opacityPct !== undefined ? { opacityPct: patch.opacityPct } : {}),
      ...(patch.locked !== undefined ? { locked: patch.locked } : {}),
      ...(patch.modelAt ? { modelAt: { x: mm(patch.modelAt.x, "modelAt.x"), y: mm(patch.modelAt.y, "modelAt.y") } } : {}),
      ...(patch.rotationDeg !== undefined ? { rotationDeg: patch.rotationDeg } : {}),
    });
  },
  /**
   * Checks whether native 3D modeled elements (walls, columns, beams, slabs,
   * equipment, duct/pipe runs) align with a linked CAD or vector PDF underlay
   * in its 3D plane (floor plan, reference plane, or section/elevation).
   */
  checkUnderlayAlignment(
    ctx: ScriptContext,
    underlayRef: string,
    opts?: {
      readonly elementIds?: readonly string[];
      readonly kinds?: UnderlayAlignmentOptions["kinds"];
      readonly tolerance?: Measure;
      readonly searchRadius?: Measure;
      readonly angleToleranceDeg?: number;
      readonly planeThickness?: Measure;
    },
  ): UnderlayAlignmentReport {
    return onWorking(ctx, "documents.checkUnderlayAlignment", (model) => {
      const target =
        allUnderlays(model.elements).find((u) => u.id === underlayRef || u.source.name.toLowerCase() === underlayRef.trim().toLowerCase()) ??
        null;
      if (!target) throw new ScriptRunError(`Underlay "${underlayRef}" was not found.`);
      const kernelOpts: UnderlayAlignmentOptions = {
        ...(opts?.elementIds ? { elementIds: opts.elementIds.map((id) => asElementId(id)) } : {}),
        ...(opts?.kinds ? { kinds: opts.kinds } : {}),
        ...(opts?.tolerance !== undefined ? { toleranceMm: mm(opts.tolerance, "Alignment tolerance") } : {}),
        ...(opts?.searchRadius !== undefined ? { searchRadiusMm: mm(opts.searchRadius, "Search radius") } : {}),
        ...(opts?.angleToleranceDeg !== undefined ? { angleToleranceDeg: opts.angleToleranceDeg } : {}),
        ...(opts?.planeThickness !== undefined ? { planeThicknessMm: mm(opts.planeThickness, "Plane thickness") } : {}),
      };
      return checkUnderlayAlignment(model, target.id, kernelOpts);
    });
  },
  /**
   * Lists every drawing sheet impacted by the script's staged edits (or by a
   * specific list of element ids), with paper-space highlight boxes (mm) for
   * each affected viewport, schedule, or sheet note.
   */
  impactedSheets(ctx: ScriptContext, elementIds?: readonly string[]): readonly ImpactedSheet[] {
    return onWorking(ctx, "documents.impactedSheets", (afterModel) => {
      const beforeModel = onUneditedInput(ctx, "documents.impactedSheets", (m) => m) ?? afterModel;
      if (elementIds && elementIds.length > 0) {
        const synthetic = {
          added: [],
          modified: elementIds.map((id) => ({
            id,
            kind: (afterModel.elements[id] ?? beforeModel.elements[id])?.kind ?? "element",
            label: id,
            status: "modified" as const,
            fields: [],
          })),
          removed: [],
          counts: { added: 0, modified: elementIds.length, removed: 0, total: elementIds.length },
          changedIds: [...elementIds],
        };
        return impactedSheetsForDiff(beforeModel, afterModel, synthetic);
      }
      return impactedSheetsForDiff(beforeModel, afterModel);
    });
  },
  /** Compares the stored linework of two placed drawing underlays, without editing either. */
  compareUnderlayLinework(ctx: ScriptContext, beforeId: string, afterId: string, opts: { readonly grid: Measure; readonly limit?: number }): UnderlayLineworkComparison {
    return onWorking(ctx, "documents.compareUnderlayLinework", (model) =>
      compareUnderlayLinework(model, beforeId, afterId, mm(opts.grid, "Comparison grid"), opts.limit));
  },
  /** Checks only the persisted input snapshot, never an unapplied opening or drawing. */
  reviewUnderlayOpeningImpacts(ctx: ScriptContext, beforeId: string, afterId: string, opts: { readonly openingIds: readonly string[]; readonly grid: Measure }): UnderlayOpeningImpactReport {
    const slice = sliceOf(ctx);
    if (!slice) throw new ScriptRunError("Read the saved opening, host wall, level and both underlays before checking revision impacts.");
    return reviewUnderlayOpeningImpacts(sliceAsModel(slice), beforeId, afterId, opts.openingIds, mm(opts.grid, "Comparison grid"));
  },
  /** Checks points on a saved underlay against exact native site benchmarks, without editing the model. */
  reviewUnderlayControls(ctx: ScriptContext, spec: UnderlayControlReviewSpec): UnderlayControlReview {
    const slice = sliceOf(ctx);
    if (!slice) throw new ScriptRunError("Open the saved drawing and site before reviewing controls.");
    return underlayControlReview(sliceAsModel(slice), spec);
  },
};
