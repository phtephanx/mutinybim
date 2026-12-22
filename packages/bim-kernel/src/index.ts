export * from "./types";
export * from "./store";
export * from "./geometry";
export * from "./display-units";
export { lengthLabelText, type LengthLabel } from "./length-label";
export * from "./model";
export type { StoryRead } from "./story-reads";
export * from "./topology";
export * from "./derived";
export * from "./tree-network";
export * from "./kinds";
export * from "./validate";
export * from "./validate-state";
export * from "./solver";
export * from "./commands";
export * from "./parts";
export * from "./straight-slider";
export * from "./part-model/travel-contact";
export * from "./services";
export * from "./ids";
export * from "./derived-id";
export { isReadonlyArray } from "./is-readonly-array";
export { editDistance } from "./edit-distance";
export * from "./part-commands";
export { planWallFacePartCopy, wallFacePartCopyInputSchema, type WallFacePartCopyBasis, type WallFacePartCopyInput, type WallFacePartCopyOptions, type WallFacePartCopyPlan } from "./part-model/storey-wall-face-copy";
export * from "./part-model";
export * from "./part-mount";
export * from "./part-lying";
export * from "./part-placed";
export * from "./part-model/intake-hood";
export * from "./mounting-plane";
export * from "./routing/flex";
export * from "./routing/levels-across";
export * from "./routing/end-measurement";
export * from "./library/builtin";
export * from "./library/product";
export * from "./library/refresh";
export * from "./library/revit-convert";
export * from "./canonical";
export * from "./partition";
export * from "./disciplines";
export * from "./responsibility";
export * from "./authorship";
export { compareAssetBases, generateAssetBasis, type AssetDesignBasis, type GeneratedAssetBasis } from "./coordination/asset-basis";
export * from "./coordination/project-intake";
export * from "./coordination/blocking-inputs";
export * from "./coordination/source-intake";
export * from "./coordination/project-template";
export * from "./assistant-selection";
export * from "./branches";
export * from "./import";
export * from "./change-orders";
export * from "./changeset";
export * from "./warm";
export * from "./reference";
export * from "./reference-display";
export * from "./drawing/sheet";
export * from "./drawing/svg";
export * from "./documents";
export * from "./documents/component-catalog";
export * from "./commands/views";
export * from "./commands/batch";
export * from "./schedules/schedule";
export * from "./schedules/definition";
export { SCHEDULES_LIST_FILTERS_FEATURE, isListFilter } from "./schedules/filter-list";
// The schedule engine is on `@permitzip/bim-kernel/schedules` (round 13): schedules open on demand, so the first download leaves it out.
export * from "./schedules/paper";
export { SCHEDULE_COLUMN_MAX_MM, SCHEDULE_COLUMN_MIN_MM, clampScheduleColumnWidth, scheduleViewColumns, type ScheduleViewColumn } from "./schedules/view";
export * from "./layout/sheet-layout";
export * from "./layout/one-line";
export * from "./drawing/views";
export * from "./drawing/linked-3d";
export * from "./drawing/plan-visibility";
export { hasPartPlanSymbol } from "./drawing/part-outline";
export { liftTextOverColour, overlayLabelWriter } from "./drawing/text-over-colour";
export * from "./drawing/sheet-proof";
export * from "./drawing/print-hash";
export { STANDARD_SHEET_CAP_RATIO, usesCourier } from "./drawing/printed-text";
export * from "./drawing/title-block-definition";
export * from "./drawing/inline-picture";
export * from "./drawing/title-block";
export * from "./drawing/title-block-fit";
export * from "./project-parameters";
export * from "./project-publication";
export * from "./construction/calendar-review";
export * from "./annotation/keynotes";
export * from "./drawing/insulation";
export { FaceIndex, planeOf, signedArea, splitHidden, type Face, type ProjPoint } from "./drawing/projection";
export * from "./crop";
export * from "./view3d";
export * from "./reference-contact";
export * from "./commands/view3d";
export * from "./levels";
export * from "./linked-levels";
export * from "./reference-geometry";
export * from "./commands/levels";
export * from "./routing/types";
export * from "./routing/rules";
export * from "./routing/geometry";
export { BRANCH_PORT, OPPOSITE_BRANCH_PORT, DOUBLE_STATION_TOL_MM, doubleFamiliesOf, doubleFamilyFor, isDoubleBranch, singleFamilyOf } from "./routing/hosted-double";
export * from "./routing/topology";
export { collectHeightChange, type HeightChangeSet } from "./routing/height-change";
export * from "./routing/commands";
export * from "./routing/run-face";
export * from "./routing/last-resort";
export { routeFittingSlots, routeFittingSlotsFor } from "./routing/route-fitting-slots";
export * from "./routing/route-height";
export * from "./routing/connect-commands";
export * from "./routing/trim-align-commands";
export * from "./routing/flow-direction";
export * from "./routing/run-index";
export * from "./routing/validate";
export * from "./routing/takeoff-faces";
export * from "./routing/route-review";
export * from "./routing/derive";
export * from "./routing/terminal-flow";
export * from "./routing/fittings/library";
export * from "./routing/fittings/coefficients";
export * from "./routing/fittings/geometry";
export { faceOpeningMesh } from "./routing/fittings/face-openings";
export * from "./routing/orientation";
export * from "./routing/pressure";
export * from "./routing/run-insulation";
export * from "./routing/fitting-commands";
export * from "./selection-scopes";
export * from "./routing/stretch-commands";
export * from "./routing/route-angles";
export * from "./routing/pipe/turn-angles";
export * from "./routing/fitting-follow";
export * from "./routing/pipe/specs";
export { inchesOfDn, nominalDn, nominalDnText } from "./routing/pipe/nominal-size";
export { BUILTIN_PIPE_MATERIAL_CODES, pipeMaterialOf, pipeMaterialShortCode } from "./routing/pipe/material-rows";
export * from "./routing/pipe/design";
export * from "./routing/pipe/sizing-core";
export * from "./routing/pipe/families";
export * from "./routing/pipe/geometry";
export * from "./routing/pipe/gravity";
export * from "./routing/pipe/run-checks";
export * from "./routing/system-label";
export * from "./routing/pipe/commands";
export * from "./routing/system-graphics";
export * from "./annotation/rich-text";
export * from "./annotation/text-patch";
export * from "./annotation/text-layout";
export * from "./annotation/glyph-fallback";
export * from "./annotation/text-note";
export * from "./annotation/text-note-commands";
export * from "./annotation/annotations";
export * from "./annotation/view3d-anchors";
export * from "./annotation/auto-tag";
export * from "./annotation/auto-dimension";
export * from "./annotation/elbow-leader";
export * from "./annotation/elbow-layout";
export * from "./organization/typicals-totals";
export * from "./organization/typical-copies";
export * from "./annotation/tag-types";
export * from "./annotation/detailing";
export * from "./annotation/component-forms";
export * from "./annotation/detail-modify";
export * from "./annotation/detail-curves";
export * from "./annotation/detail-lines";
export * from "./annotation/detail-assemblies";
export * from "./annotation/detail-assembly-capture";
export * from "./annotation/detail-assembly-preview";
export * from "./annotation/detail-source";
export * from "./annotation/detail-source-state";
export * from "./annotation/drafting-migrations";
export * from "./schema-version";
export * from "./annotation/detail-snaps";
export * from "./drawing/detail-check";
export * from "./drawing/detail-staleness";
export { NOTE_FONT_FACES, NOTE_FONT_FILES } from "./annotation/font-metrics.generated";
export * from "./organization/model";
export { explicitGroupMemberIds } from "./organization/members";
export * from "./organization/rules";
export * from "./organization/existing-conditions";
export { laterPhaseWork, laterPhaseWorkWarning, type PhaseWork } from "./organization/phase-order";
export * from "./organization/commands";
export * from "./organization/setup";
export * from "./organization/interop";
export * from "./site";
export * from "./site-context-ingestion";
export * from "./rendering-photometrics";
export * from "./solar";
export * from "./work-frame";
export * from "./commands/site";
export * from "./drawing/north";
export * from "./drawing/set-order";
export * from "./view-mapping";
export * from "./connections";
export * from "./fields";
export * from "./schedules/forms";
export * from "./diagrams";
// Plumbing wave 1: load points, quantities, the trade-neutral catalog's starter plumbing library.
export * from "./quantities";
export * from "./quantities/input";
export * from "./load-points";
export * from "./part-model/clearance";
export * from "./spatial";
export * from "./commands/spatial";
export * from "./annotation/callouts";
export * from "./annotation/grid-heads";
export * from "./drawing/polygon-clip";
export * from "./annotation/figures";
export * from "./organization/typicals";
export * from "./propose";
export * from "./commands/architecture";
export * from "./registry";
export * from "./categories";

export * from "./placement";
export * from "./requirements";
export * from "./balance";
export * from "./spaces";
export { previewWallGapRepair, type WallGapEnd, type WallGapRepairPreview } from "./spaces/wall-gap-repair";
export * from "./surfaces";
export * from "./placement/slab-edge-thickening";
export { flatSlabTopOffsetMm, footprintOverOpening, slabIsSloped, slabSlopeGradient, slabTop, slabTopAt, slabTopRange, type FootprintOverOpening, type SlabTop } from "./placement/slab-top";
export * from "./blocks";
export * from "./questions";
export * from "./submittals";
export * from "./validity";
export * from "./jurisdiction";
export * from "./findings";
export * from "./elements";
export * from "./routing/pipe/materials";
export * from "./revision-carry";
export { directTouchedIdsOf, recordDirectTouched } from "./command-core";
// Contract 1.4.0: requirements graph, ceilings, quantities and cost slots.
export * from "./graph/types";
export * from "./graph/source";
export * from "./graph";
export * from "./graph/sensitivity";
export * from "./ceilings/types";
export * from "./ceilings";
export * from "./commands/copy-to-levels";
export * from "./qto/types";
export * from "./qto";
export * from "./drawing/issue-variants";
export * from "./drawing/deliverable-matrix";
export * from "./drawing/deliverable-approval";
export * from "./drawing/phase-readiness";
// Authoring helpers for add-ons: field-provider writers and readers, form-schedule grids, room-outline geometry.
export { pushTo } from "./collections";
export * as fieldProviderSupport from "./fields/providers/support";
export * as formScheduleSupport from "./schedules/forms/support";
export * as outlineGeometry from "./propose/perimeter";
export type { Perimeter } from "./propose/perimeter";
// Contract 1.10.0 (round 12 wave 0): catalog record types, diagram layouts, view graphics,
// source candidates and translate faces, kind row faces, rating kinds, route constraints,
// fitting families and mirrored typicals. Calculation sheets, design limits, picture intake,
// rating kinds with route constraints, and typical-to graphics with assembly stubs are on their
// own subpaths (`/calc-sheets`, `/policy`, `/intake`, `/rated-routes`, `/typicals`).
export * from "./catalog/entry-point";
export * from "./layout/diagram-layout-point";
export * from "./layout/view-graphics-point";
export { PartLabelIndex, drawPartClearancesBatch, drawPartSymbol, drawRunFitting, drawRunSegment, partPlanOutline, type BatchedClearanceZone, type DrawPartSymbolOptions, type FillFn, type PartLabelBox, type PartLabelStore, type PlanOutline } from "./drawing/runs";
export type * from "./connections/faces";
export type * from "./registry/kind-row-faces";
export { kindRowFaceProblems } from "./registry/kind-row-faces";
export * from "./registry/fitting-family-point";
// Contract 1.11.0 (round 13 wave 0): datums, line joins, host voids, bounding
// elements, bounded / nested spaces and separation lines, boundary facts, IFC
// relationships, connector faces, connection fields, gravity outfalls and
// diagram selection. Firm lookup tables are on `/policy`.
export * from "./datums/point";
export * from "./joins/point";
export * from "./hosting/void-point";
export * from "./spaces/boundaries/point";
export * from "./spaces/nesting";
export * from "./spaces/separators";
export * from "./spaces/boundary-facts";
export * from "./export/ifc-relation-point";
export * from "./connections/connector-faces";
export * from "./catalog/connection-field-point";
export * from "./networks/outfall-point";
export * from "./diagrams/selection";
// Contract 1.12.0 (round 14 wave 0): add-on library rows, the diagram layout row reader,
// rated segments that don't bound rooms, tap offsets across a face and parts inserted on a run.
export * from "./library/rows-point";
export * from "./library/schedule-templates";
export { layoutRowFor } from "./diagrams/evaluate";
export * from "./routing/insert-part";
export * from "./registry/class-plan-graphics-point";
export * from "./elements/section-parameter-point";
export * from "./connections/run-faces";
export * from "./elements/create-feature";
export * from "./datums/rows";
export { REFERENCE_PLANE_KIND, isReferencePlane, referencePlaneLabel, type ReferencePlane as DatumReferencePlane } from "./datums/reference-plane";
export * from "./datums/grid-labels";
export { createCommandSchemas, CREATE_COMMAND_TYPES, isCreateCommand, type CreateCommand } from "./elements/create";
export { wallEndAttachmentContact, lineJoinsOf, joinsChangeNothing, joinLinesNear, JOIN_TOLERANCE_MM, type LineJoins, type WallEndAttachmentContact } from "./joins/solve";
export { WALL_JOIN_ROW, JOIN_PRIORITY_KEY } from "./joins/rows";
export { lineJoinPlanGraphics } from "./joins/plan";
export { openingBottomOffsetMm, hostVoidsOf, planHostHoles, voidAreaM2, hostSolidBlocks, planGapsOf, PLAN_CUT_HEIGHT_MM, type HostBlock } from "./hosting/voids";
export { OPENING_CUT_KEYS, OPENING_VOID_ROW, OPENING_SHAPE_KEY, OPENING_SILL_KEY, hostLineOf, openingCutOf, openingCutValuesProblem, openingHoleProblem, openingHoleSpan, openingSillMm, openingSillProblem, type OpeningCut, type OpeningCutSide } from "./hosting/rows";
export { type KindCreateFace, type KindCreateInput, type KindCreateValueDef, KIND_CREATE_PLACEMENTS, kindCreateValueMax } from "./registry/kind-row-faces";
export { hostedIds, hostIdOf } from "./qto/hosted";
export { describedRecordWords, recordsDescribing } from "./kinds/describes";
export { OPENING_KEEP_OUT_RULE, openingKeepOutZones } from "./opening-keep-out";
// Contract 1.13.0 (round 15, A15): bodies by class (`kernel.class_solids`), with a see-through `glazing` look.
export * from "./kinds/class-solids-point";
// Round 15 (A15): the live plan draws the same plan graphics the printed drawing draws.
export { planGraphicsOf, planGraphicsContext, graphicSegments, rectCorners } from "./drawing/plan-graphics";
// Contract 1.13.0 (round 15 wave 0): connect into a run, the solid program (part model schema 2),
// sheet sets, schedule edit steps, library views and the round's peer feature ids.
export * from "./routing/connect-into";
export * from "./part-model/schema-2";
// Part model schema 3: bodies, joints and closures (a part that moves), with every schema version's union and guards.
export * from "./part-model/schema-3";
export * from "./commands/sheet-sets";
export * from "./commands/document-steps";
export * from "./contract-features";
// Nov 7 follow-ups: a line-placed body's top tied to a level (a wall up to Level 2).
export * from "./placement/top-tie";
// Nov 8: a wall's top and base bound to surfaces (the structure above, a ceiling, a roof, the floor under it).
export * from "./placement/surface-bind";
export { followSurfaceEdits } from "./placement/surface-follow";
export * from "./placement/anchor";
export { followAnchors } from "./placement/anchor-follow";
export { anchorCommandSchemas, type AnchorCommand } from "./placement/anchor-commands";
export * from "./placement/anchor-read";
export { surfaceBindingSchema, toBinding } from "./elements/create";
export { joinLinesInBox } from "./joins/solve";
// Nov 7 follow-ups: starter element types an add-on ships, adopted by the drawing that names one.
export * from "./elements/starter-types";
// Nov 7 follow-ups: drag one end of a wall (or any joinable line); the lines joined at that end follow.
export { lineEndCommandSchemas, isLineEndCommand, type LineEndCommand } from "./joins/end-commands";
export { joinedEndFollowers, carryJoinedEndsOfReshape } from "./joins/carry";
// Shared material definitions (`kernel.material` v1): 2D plan/section poché and 3D appearance.
export * from "./materials";
// Sheet review markups: non-printing felt-tip marker & highlighter ink on sheets (`documents:sheet_markups`).
export * from "./annotation/markups";
export * from "./annotation/markup-owners";
export * from "./annotation/markup-commands";
// Station-elevation profile views (`views:profile`), graphic scale bars, and survey/plan annotation primitives.
export * from "./drawing/profile-view";
export * from "./drawing/scale-bar";
export * from "./annotation/survey-primitives";
// Async analysis-run metadata, deterministic fingerprinting, and O(touched) staleness (#306).
export * from "./analysis";
export * from "./analysis/weather-asset";
export * from "./requirements/scenario";
// Generic 1D/2D piecewise-linear lookup tables (`TableLookup`).
export * from "./math/table-lookup";
export * from "./math/complete-sum";
export * from "./performance";
export * from "./part-model/sections";
export * from "./part-model/schematic";
export * from "./diagrams/schematic-glyphs";
export * from "./drawing/reviewed-title-block";
export * from "./drawing/audience-issue";
export * from "./drawing/external-plot";
// Unified Record Bedrock: typed cross-record links, party-scoped private notes, universal evidence, PE-issued deliverables & unified Storybook.
export * from "./graph/record-bedrock";
export * from "./graph/audience-projection";
export * from "./model-change";
export * from "./graph/model-diff";
export * from "./drawing/sheet-impact";
export * from "./graph/unified-storybook";
export { recordValidityOf, registerBedrockRelianceSources } from "./validity/record-reliance";
export * from "./coordination/technical-room-fit";
export * from "./coordination/element-removals";
export * from "./coordination/register-crosswalk";
// Field-level 3-way merge, conflict resolution & command/proposal rebase primitives.
export { hasMergeResolutionValue, mergeResolutionInputSchema } from "./branches/merge-types";
export { threeWayMerge, resolveThreeWayMerge, landMergePart, mergeParts, partDeltaDigest } from "./branches/merge";
export type {
  ConnectionChanges,
  ElementAt,
  LandingPlan,
  MergeConflict,
  MergeConflictKind,
  MergeFieldConflict,
  MergePart,
  MergeProposal,
  MergeResolution,
  MergeWrite,
  PartVerdict,
  PartWait,
  ThreeWayMerge,
} from "./branches/merge-types";
export * from "./branches/rebase";
export * from "./branches/history-graph";
// Dated coordination over explicitly supplied, content-pinned native models.
export * from "./coordination/federation";
export * from "./coordination/federation-scene";
export * from "./coordination/native-subsystems";
// Shared revision-carried 3D spatial occlusion, convex visibility culling & surface-material index.
export * from "./spatial-occlusion";
export * from "./sightline";
// Paths of travel across a level: the bodies in a height band, and routes past them checked exactly.
export * from "./circulation";
// Active model-level jurisdiction & code_of_record.<domain> determination reader.
export { readActiveCodeAdoptions, recordedModelCode, type ActiveCodeAdoption, type ModelCodeAdoptionRecords } from "./basis/code-adoptions";
export {
  samePlanBoundary, outlineProblem as planOutlineProblem, unionPolygons as unionPlanOutlines, unionRegion as unionPlanRegion,
  containsPoint as planOutlineContains, SNAP_MM as PLAN_OUTLINE_SNAP_MM,
  OUTLINE_MIN_VERTICES as PLAN_OUTLINE_MIN_VERTICES, OUTLINE_MAX_VERTICES as PLAN_OUTLINE_MAX_VERTICES,
  MIN_AREA_MM2 as PLAN_OUTLINE_MIN_AREA_MM2, type UnionResult as PlanUnionResult, type RegionResult as PlanRegionResult,
} from "./placement/outline-union";
export { areaConvexPieces, convexIntersectionArea, isConvexRing, signedPolygonArea, subtractPlanPrisms, type PlanPrism, type PlanPoint } from "./placement/area-pieces";
export { areaRingsProblem, roundBore } from "./placement/area-holes";
export { planAreaCoverage, type PlanAreaCoverage } from "./placement/plan-coverage";
// Saved 3D view lighting, solar time, HDRI, exposure, and site-context atmosphere state.
export * from "./view-atmosphere";
export * from "./camera-path";
export * from "./flythrough";
export * from "./drawing/spec-sheet";
// Configurable spatial containment and routing-zone policy rules.
export * from "./policy/routing-zones";
export * from "./discard-branch-changes";
export * from "./words";
