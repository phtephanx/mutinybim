/**
 * `@permitzip/bim-pack-structural`: the Structural add-on (namespace
 * `struct`), first-party since round 14. Built only through
 * `@permitzip/bim-pack`, `@permitzip/bim-units`, zod and the kernel's
 * published subpaths.
 */
export { STRUCTURAL_PACK, STRUCT_PACK_ID, STRUCT_PACK_VERSION, COLUMN_ON_BEAM_RULE, FOOTING_UNSUPPORTED_RULE, MEMBER_CLASH_RULE, BEARING_LENGTH_RULE, BEAM_END_UNSUPPORTED_RULE } from "./pack";
export { ADDON_UI } from "./ui";
export { MEMBER_CLASH_RULE_ID, BEARING_LENGTH_RULE_ID, BEAM_END_UNSUPPORTED_RULE_ID } from "./member-checks";
export { COLUMN_HEAD_CONTACT, CREATE_COLUMN_HEAD_CONTACT, readColumnHeadContact, type ColumnHeadContact } from "./column-head-contact";
export { STRUCTURAL_LINKED_PLAN_DISPLAY } from "./linked-plan-display";
export { STRUCTURAL_LINKED_REFERENCE } from "./linked-reference";
export { STRUCT_LIBRARY_ROWS } from "./library-rows";
export { BEAM_SCHEDULE, COLUMN_SCHEDULE, FOOTING_SCHEDULE, PEDESTAL_SCHEDULE, PRECAST_SCHEDULE, STRUCTURAL_SCHEDULE_TEMPLATES } from "./schedules";
export { FLOOR_DECK_PLAN_GRAPHICS, FOOTING_PLAN_GRAPHICS, PAD_FOOTING_PLAN_GRAPHICS, PRECAST_BEAM_PLAN_GRAPHICS, ROOF_DECK_PLAN_GRAPHICS, STEEL_BEAM_PLAN_GRAPHICS, STEEL_COLUMN_PLAN_GRAPHICS, STRUCTURAL_PLAN_GRAPHICS } from "./graphics";
export { FOOTING_BODY, PAD_FOOTING_BODY, PEDESTAL_BODY, PILE_BODY, PILE_CAP_BODY, PRECAST_BEAM_BODY, STEEL_BEAM_BODY, STEEL_COLUMN_BODY, STRUCTURAL_BODIES, beamTopZ, convexSections, extrudeProfile, precastBlockoutsOf, precastSectionOf, sweptConvexPieces } from "./bodies";
export { BLOCKOUTS_KEY, BLOCKOUT_SIDES, MAX_BLOCKOUTS, blockedOutPlanOutline, blockedOutSweep, blockedOutVolumeMm3, blockoutSegments, blockoutsProblem, encodeBlockouts, parseBlockouts, readBlockouts, type Blockout, type BlockoutSegment, type BlockoutSide } from "./blockouts";
export { NAMED_SECTION_BEAM_MEASURE_RULE, PAD_FOOTING_MEASURE_RULE, SECTIONED_BEAM_MEASURE_RULE, SECTIONED_COLUMN_MEASURE_RULE, STRUCTURAL_MEASURE_RULES } from "./measure";
export { STRUCTURAL_CLASSES } from "./classes";
export { STRUCTURAL_FIELD_PROVIDER } from "./fields";
export * from "./slab-types";
export { FRAMING_PART_CLASS_ID, STRUCT_CLASSES, STRUCT_PARAMETER_SET, GRAVITY_LOAD_SERVICE, GRAVITY_LOAD_SERVICE_ID, LOAD_KEYS, LOAD_PATH_ADAPTER_ID } from "./catalog";
export {
  DEFAULT_STRUCTURAL_LOAD_CRITERIA,
  STRUCTURAL_LOAD_CRITERIA_NAME,
  STRUCTURAL_LOAD_CRITERIA_TYPE,
  structuralAreaLoadSchema,
  structuralLevelLoadCriteriaSchema,
  structuralLoadCriteriaEntrySchema,
  structuralLoadCriteriaRecordState,
  structuralLoadClassificationEvidence,
  structuralLoadValueRead,
  type StructuralAreaLoad,
  type StructuralLevelClassification,
  type StructuralLevelClassificationEvidence,
  type StructuralLevelLoadCriteria,
  type StructuralLoadCriteriaEntry,
  type StructuralLoadCriteriaRecordState,
  type StructuralLoadValueRead,
} from "./load-criteria";
export { STRUCTURAL_LOAD_CRITERIA_READ } from "./load-criteria-read";
export type { StructuralLoadCriterionKey, StructuralLoadCriteriaReadResult, StructuralLoadCriteriaLevelRead, StructuralLoadCriterionValueRead } from "./load-criteria-read";
export { STRUCTURAL_LOADING_STANDARD_DOMAIN, STRUCTURAL_LOADING_STANDARD_KEY, structuralLoadingStandardOfRecord } from "./governing-loading-standard";
export type { StructuralLoadingStandardRead } from "./governing-loading-standard";
export { STRUCTURAL_CATALOG_ENTRY_ROWS } from "./catalog/entry-rows";
export { WIDE_FLANGE_SECTIONS, sectionById, memberSectionById, isPrecastSection, sectionProblem, type MemberSection, type WideFlangeSection } from "./sections";
export { STRUCT_SECTION_PARAMETER } from "./section-parameter";
export * from "./steel-catalogue";
export * from "./steel-catalogue/lookup-table";
export { PRECAST_FAMILIES, PRECAST_SECTIONS, doubleTeeOfWidth, doubleTeeWidthRange, withFlangeWidth, precastSectionById, precastFamiliesText, profileProperties, sectionKey, type PrecastFamily, type PrecastSection, type ProfilePoint } from "./sections-precast";
export { LIVE_LOAD_RATES, LIVE_LOAD_RATE_KEY, LIVE_LOAD_RATE_TARGET, ROOF_ORDINARY_USE, STRUCT_RATE_VALUES, STRUCT_SPACE_USES, liveLoadRate, type LiveLoadRate } from "./live-loads";
export { simpleBeam, simpleBeamCalcInputSchema, SimpleBeamInputError, SIMPLE_BEAM_CALC_ID, SIMPLE_BEAM_CALC_VERSION, type PointLoad, type SimpleBeamInput, type SimpleBeamResult, type SimpleBeamCalcInput } from "./simple-beam";
export { SIMPLE_BEAM_CALC, SIMPLE_BEAM_METHOD, runSimpleBeam } from "./calc";
export { straightBarMat, type RebarMatSpec } from "./rebar";
export { REBAR, beta1, developmentLength, oneWayShearVc, requiredFlexuralSteel, slabMinSteelRatio, factoredFromService, LICENSED_REVIEW_NOTICE, type BarSize } from "./aci-concrete";
export { spreadFooting, runSpreadFooting, spreadFootingInputSchema, SPREAD_FOOTING_CALC, SPREAD_FOOTING_CALC_ID, SPREAD_FOOTING_EXAMPLE, type SpreadFootingInput, type SpreadFootingResult, type FootingDirection } from "./spread-footing";
export { wallFooting, runWallFooting, wallFootingInputSchema, WALL_FOOTING_CALC, WALL_FOOTING_CALC_ID, WALL_FOOTING_EXAMPLE, type WallFootingInput, type WallFootingResult } from "./wall-footing";
export { SPREAD_FOOTING_SHEET, SPREAD_FOOTING_SHEET_ID, FOOTING_BLOCK_DEPENDENCY, spreadFootingSheetSpec } from "./footing-sheet";
export { rcColumn, runRcColumn, rcColumnInputSchema, RC_COLUMN_CALC, RC_COLUMN_CALC_ID, RC_COLUMN_EXAMPLE, type RcColumnInput, type RcColumnResult, type InteractionPoint } from "./rc-column";
export {
  prestressedMember,
  prestressedMemberInputSchema,
  concreteModulusKsi,
  gammaP,
  LONG_TIME_MULTIPLIERS,
  PrestressedMemberInputError,
  PRESTRESSED_MEMBER_CALC_ID,
  PRESTRESSED_MEMBER_CALC_VERSION,
  PRESTRESSED_MEMBER_TYPES,
  type PrestressedCheck,
  type PrestressedMemberCalcInput,
  type PrestressedMemberInput,
  type PrestressedMemberResult,
  type PrestressedMemberType,
} from "./prestressed";
export { PRESTRESSED_MEMBER_CALC, PRESTRESSED_MEMBER_EXAMPLE, PRESTRESSED_CITES, PRESTRESSED_REVIEW_NOTICE, runPrestressedMember } from "./prestressed-calc";
export { PRESTRESSED_MEMBER_SHEET, PRESTRESSED_MEMBER_SHEET_ID, prestressedMemberSheetSpec } from "./prestressed-sheet";
export { tributaryStrips, carriesDeck, deckPointShares, type DeckSpan, type SpanSupport, type TributaryStrip, type DeckPointShare } from "./tributary";
export { TRIBUTARY_RULE, TRIBUTARY_RULE_ID, TRIBUTARY_PURPOSE, beamStrips, deckStrips } from "./tributary-zone";
export { frameOf, frameSupportsOf, STRUCT_KEYS, OPERATING_WEIGHT_STORAGE, STANDARD_GRAVITY, type Frame, type FrameBeam, type FrameColumn, type FrameDeck, type FrameEquipment, type FrameFooting, type FrameSupportColumn, type FrameSupports } from "./frame";
export {
  LOAD_PATH_READ_KINDS,
  structuralLoadPath,
  beamEndColumn,
  columnBearings,
  supportBearings,
  LOAD_PATH_ADAPTER,
  LOAD_PATH_AGGREGATION,
  LOAD_CASES,
  LOAD_PATH_BASIS,
  type Bearing,
  type BeamLoadResult,
  type CaseLoads,
  type ColumnLoadResult,
  type FootingLoadResult,
  type LoadCase,
  type LoadPathResult,
} from "./load-path";
export { STRUCTURAL_READS, LOAD_PATH_READ_ID } from "./reads";
export { footingUnsupported, footingUnsupportedAll, COLUMN_ON_BEAM_RULE_ID, FOOTING_UNSUPPORTED_RULE_ID, type StructFinding } from "./lint";
export { STRUCTURAL_MATERIAL, STRUCTURAL_MATERIALS } from "./materials";
export { STRUCTURAL_COMPONENT_FORMS, STRUCTURAL_DETAIL_COMPONENTS, STRUCTURAL_DETAIL_SYMBOLS, BAR_SIZES, barDiameterMm, standardHook, hookCenterline, hatchBox, type StandardHook } from "./detail-components";
export * from "./annotation-public";
export { FOOTING_JOINED_KEY, FOOTING_OUTLINE_KEY, containsPoint, outlineProblem, outlineText, perimeter as footingPerimeter, polygonArea, readFootingOutline, unionPolygons, unionRegion, FOOTING_STEPS_KEY, readFootingSteps, stepsText, stepsProblem, stepsVolumeMm3, stepsDeepestMm, type FootingStep, type StepsRead, type OutlineRead, type UnionResult } from "./footing-outline";
export { footingButt, footingButtReads, footingFootprintMm2, footingPlanFootprint, type FootingPlanFootprint, footingMeasuredAreaMm2, footingPlanOutline, footingTopMm, footingVolumeMm3, drawnFootingThicknessMm, statedFootingThicknessMm } from "./bodies";
export { toLocal, toWorld } from "./footing-outline";
export { outlineExtent } from "./footing-outline";
export { FOOTING_BUTTS_KEY, buttsText, readFootingButts, type Butts, type ButtResult, type ButtsRead } from "./footing-butt";
export * from "./anchorage";
export { ANCHOR_ASSEMBLY_BODY, ANCHOR_ASSEMBLY_PLAN_GRAPHICS } from "./anchorage-views";
export { ANCHOR_FIELD_PROVIDER, ANCHOR_ASSEMBLY_MEASURE_RULE, ANCHOR_ROD_SCHEDULE, BASE_PLATE_SCHEDULE, ANCHOR_SCHEDULE_TEMPLATES } from "./anchorage-fields";
export { ANCHOR_GEOMETRY_RULE_ID, ANCHOR_REVIEW_RULE_ID } from "./anchorage-lint";
export { ANCHOR_GEOMETRY_RULE, ANCHOR_REVIEW_RULE } from "./pack";

export * from "./plan-symbols";
