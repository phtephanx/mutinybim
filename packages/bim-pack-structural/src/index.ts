/**
 * `@permitzip/bim-pack-structural`: the Structural add-on (namespace
 * `struct`), first-party since round 14. Built only through
 * `@permitzip/bim-pack`, `@permitzip/bim-units`, zod and the kernel's
 * published subpaths.
 */
export { STRUCTURAL_PACK, STRUCT_PACK_ID, STRUCT_PACK_VERSION, COLUMN_ON_BEAM_RULE, BEAM_SECTION_UNRESOLVED_RULE, FOOTING_UNSUPPORTED_RULE, MEMBER_CLASH_RULE, BEARING_LENGTH_RULE, BEAM_END_UNSUPPORTED_RULE } from "./pack";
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
export { WIDE_FLANGE_SECTIONS, sectionById, memberSectionById, memberSectionNamed, isPrecastSection, sectionDefinitionText, sectionProblem, steelSectionNamed, type MemberSection, type SteelSection, type WideFlangeSection } from "./sections";
export { SECTION_DEFINITION_KEY, readSectionDefinition, statedSectionNamed, wideFlangeOutline, type StatedWideFlangeSection, type WideFlangeDefinition } from "./sections-stated";
export { STRUCT_SECTION_PARAMETER } from "./section-parameter";
export * from "./steel-catalogue";
export * from "./steel-catalogue/lookup-table";
export { PRECAST_FAMILIES, PRECAST_SECTIONS, doubleTeeOfWidth, doubleTeeWidthRange, withFlangeWidth, precastSectionById, precastFamiliesText, profileProperties, sectionKey, type PrecastFamily, type PrecastSection, type ProfilePoint } from "./sections-precast";
export { LIVE_LOAD_RATES, LIVE_LOAD_RATE_KEY, LIVE_LOAD_RATE_TARGET, ROOF_ORDINARY_USE, STRUCT_RATE_VALUES, STRUCT_SPACE_USES, liveLoadRate, type LiveLoadRate } from "./live-loads";
export { simpleBeam, simpleBeamCalcInputSchema, SimpleBeamInputError, SIMPLE_BEAM_CALC_ID, SIMPLE_BEAM_CALC_VERSION, type PointLoad, type SimpleBeamInput, type SimpleBeamResult, type SimpleBeamCalcInput } from "./simple-beam";
export { SIMPLE_BEAM_CALC, SIMPLE_BEAM_METHOD, runSimpleBeam } from "./calc";
export { GRAVITY_LOAD_PATH_CALC, GRAVITY_LOAD_PATH_CALC_ID, GRAVITY_LOAD_PATH_CALC_VERSION } from "./gravity-load-path-calc";
export { straightBarMat, type RebarMatSpec } from "./rebar";
export { REBAR, beta1, developmentLength, oneWayShearVc, requiredFlexuralSteel, slabMinSteelRatio, factoredFromService, LICENSED_REVIEW_NOTICE, type BarSize } from "./aci-concrete";
export { spreadFooting, runSpreadFooting, spreadFootingInputSchema, SPREAD_FOOTING_CALC, SPREAD_FOOTING_CALC_ID, SPREAD_FOOTING_EXAMPLE, type SpreadFootingInput, type SpreadFootingResult, type FootingDirection } from "./spread-footing";
export {
  designPadAssembly,
  runPadAssembly,
  padCheckStatus,
  padCheckInputOf,
  padDesignSizesOf,
  PAD_ASSEMBLY_CALC,
  PAD_ASSEMBLY_CALC_ID,
  PAD_ASSEMBLY_CALC_VERSION,
  PAD_ASSEMBLY_EXAMPLE,
  type PadAssemblyDetail,
  type PadCheckRow,
  type PadDesign,
  type PadStatus,
  type PadEngineOptions,
} from "./pad-assembly";
export { padAssemblySheetSpec, PAD_ASSEMBLY_SHEET, PAD_ASSEMBLY_SHEET_ID } from "./pad-assembly-sheet";
export { padFootingAssemblyInputSchema, normalisePadInput, parseHssDesignation, type ColumnShape, type PadFootingAssemblyInput, type PadParsed } from "./pad-assembly-input";
export { PAD_METHODS, ROD_TABLE, ROD_GRADES, rodStressArea, nutBearingArea, type PadMethod, type PadMethodId, type PadMethodRegistry, type MethodEvidence } from "./pad-assembly-basis";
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
export { equipmentWeight, type EquipmentWeightInput, type EquipmentWeightResult } from "./equipment-weight";
export { equipmentOperatingMass, frameOf, frameSupportsOf, sectionNameOf, STRUCT_KEYS, OPERATING_WEIGHT_STORAGE, STANDARD_GRAVITY, type Frame, type FrameBeam, type FrameColumn, type FrameDeck, type FrameEquipment, type FrameFooting, type FrameSupportColumn, type FrameSupports } from "./frame";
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
  LOAD_PATH_DEAD_LOAD_COMPLETE,
  LOAD_PATH_DEAD_LOAD_GAP,
  type Bearing,
  type BeamLoadResult,
  type CaseLoads,
  type ColumnLoadResult,
  type FootingLoadResult,
  type LoadCase,
  type LoadPathResult,
  type MemberSupport,
} from "./load-path";
export { STRUCTURAL_READS, LOAD_PATH_READ_ID } from "./reads";
export { beamSectionUnresolved, BEAM_SECTION_UNRESOLVED_RULE_ID, footingUnsupported, footingUnsupportedAll, COLUMN_ON_BEAM_RULE_ID, FOOTING_UNSUPPORTED_RULE_ID, type StructFinding } from "./lint";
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
export { ANCHOR_FIELD_PROVIDER, GEOMETRY_OK, ANCHOR_ASSEMBLY_MEASURE_RULE, ANCHOR_ROD_SCHEDULE, BASE_PLATE_SCHEDULE, ANCHOR_SCHEDULE_TEMPLATES } from "./anchorage-fields";
export { ANCHOR_GEOMETRY_RULE_ID, ANCHOR_REVIEW_RULE_ID } from "./anchorage-lint";
export { ANCHOR_GEOMETRY_RULE, ANCHOR_REVIEW_RULE } from "./pack";

export * from "./plan-symbols";
export { PAD_CALC_RECORD, SAVE_PAD_CALC, DELETE_PAD_CALC, PAD_CALC_RECORD_MAX_BYTES, PAD_CALC_RECORD_ROW, SAVE_PAD_CALC_COMMAND, DELETE_PAD_CALC_COMMAND, readPadCalcRecord, padCalcRecordFor, padCalcRecordCommand, padMethodologyOf, padCalcRecordId, type PadCalcRecord, type SavePadCalcCommand } from "./pad-calc-record";
export { PAD_DESIGN_KEYS, PAD_SIZE_TYPE_PREFIX, PLATE_SIZE_TYPE_PREFIX, PadModelError, padApplyPlan, padGeometryDigest, padInputFromModel, padOrientationOf, padStaleOf, type FindElement, type PadApplyPlan, type PadApplyPlanSpec, type PadFromModelResult, type PadFromModelSpec, type PadPlannedCommand, type PadStaleResult } from "./pad-model";

export * from "./foundation-types";
export {
  CONTINUOUS_ASPECT, STRUCT_STEM_WALL_CLASS, STRUCT_WALL_CLASS, WALL_ALIGNMENT_KEY, WALL_FC_KEY, WALL_MARK_KEY, WALL_MATERIAL_ID, WALL_OFFSET_KEY, WALL_REINF_NOTES_KEY, WALL_SUPPORT_KEY, WALL_SUPPORT_MODE_KEY,
  footingFacts, footingRun, isStructuralWall, isWallFooting, overFooting, planStemWall, planStemWallPerimeter, planWallAlignment, planWallSupport, wallSupportStatus,
  type FootingRun, type PerimeterInput, type Plan, type PlannedWall, type StemWallInput, type StructuralWallKind, type SupportState, type SupportStatus, type WallAlignment, type WallSupportMode,
} from "./stem-walls";
export { FOOTING_SURFACE_FACE_ROW, STEM_WALL_SUPPORT_RULE_ID, stemWallSupportRule } from "./stem-wall-rules";
