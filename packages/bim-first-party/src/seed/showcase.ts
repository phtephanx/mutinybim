import { showcaseAutomation } from "./showcase-automation";
import { SEQUENCE_GROUP, SEQUENCE_PART_IDS, SEQUENCE_STAGES } from "./showcase-sequence";
import { REGISTER_DETAIL_GROUP, REGISTER_DETAIL_IDS, showcaseRegisterRuns, showcaseRegisterSheet } from "./showcase-duct-registers";
import { DRACO_COFFEE_TABLE_URI } from "./showcase-draco-table";
import { SHOWCASE_SITE_AERIAL_BOUNDS, SHOWCASE_SITE_AERIAL_CREDIT, SHOWCASE_SITE_AERIAL_URI } from "./showcase-site-aerial";
import { OPENING_SHAPE_KEY, OPENING_SILL_KEY, roundBore } from "@permitzip/bim-kernel";
import { showcaseSiteDem } from "./showcase-site-dem";
import {
  AUTO_TAG_CATEGORIES,
  builtinFormTemplate,
  builtinPartType,
  buildSiteImageryDrapeFromGeoBounds,
  checkUnderlayAlignment,
  commandIssueMessage,
  commandSchema,
  compareElementRemovals,
  compareRegisters,
  createTagStyleFromPreset,
  DEFAULT_SETTINGS,
  detailAssemblyById,
  detailAssemblyCommands,
  designOptionPairSheetCommands,
  designOptionSelectedIds,
  elementValues,
  exampleFoldingLeaves,
  END_INVERT_KEY,
  evaluateRoutingZones,
  executeCommand,
  extractLinkedWalls,
  fineLengthText,
  lineStyleFor,
  rectangleLines,
  snapToLinkedWallFace,
  layoutDesignOptionPair,
  measureDesignOption,
  installModelSetupHost,
  HANDOFF_FROM_SYSTEM_KEY,
  HANDOFF_TARGET_ID_KEY,
  HANDOFF_TO_SYSTEM_KEY,
  autoDimensionCommand,
  planAutoTags,
  querySurfaceElevation,
  START_INVERT_KEY,
  tagStylePreset,
  TILE_2FT_MM,
  TILE_4FT_MM,
  titleBlockRowSchema,
  unitSystemOf,
  withUpgradePolicy,
  type Command,
  type DesignOptionBrief,
  type ModelState,
  type PartSection,
  type PartTypeDefinition,
  type Revision,
  type RunSize,
  type TagSpec,
  type UnitSystem,
  type Vec2,
  type ViewElement,
  flythroughSchema,
  viewCamera3d,
} from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { measure, readDurationText } from "@permitzip/bim-units";
import { PACK_READ_POINT, PackSet, WHOLE_MODEL_READ_SCOPE, isPackRefusal, withModelStatePacks, type Pack } from "@permitzip/bim-kernel/packs";
import { requiredFixturesOf, densityLoads, noTablesForCode, pinSpaceUse, pinnedUseForCommand, recordedCodeOutsideNec } from "@permitzip/bim-calc";
import { assignDataHallMepStageCommands, showcaseDataHall } from "./showcase-data-hall";
import { activityMapShowcaseCommands } from "./activity-map-showcase";
import { showcaseBudgetReview } from "./showcase-budget-review";
import { sourceIntakeShowcaseCommands } from "./source-intake-showcase";
import { showcaseDeliverableMatrix } from "./showcase-deliverable-matrix";
import { showcaseSweptTerrain } from "./showcase-swept-terrain";
import { showcaseCivilTypes } from "./showcase-civil-parts";
import { EXCLUDE_FRAMING_STUDIES, EXCLUDE_SHOWCASE_STUDIES, isShowcaseStudyGroup, showcaseTakeoffSchedule, WALL_DEVICE_TRIAL_GROUP } from "./showcase-takeoff";
import { sectionalDoorCommands, DOOR_SCHEDULE, encodeGlazingDividers, GLAZING_DIVIDERS_KEY, WALL_TYPES_SCHEDULE, WINDOW_SCHEDULE, evaluateExitWidth, floorFinishEntry, sprinkleredDecision, sprinkleredEvidence } from "@permitzip/bim-pack-architecture";
import {
  BUILD_GRADING_SURFACE,
  CIVIL_CLASS,
  CIVIL_MATERIAL,
  CIVIL_PARAM,
  CIVIL_RCP,
  CIVIL_SITE_CONSTRAINTS_READ,
  CIVIL_SITE_EVIDENCE_PINS_READ,
  CIVIL_STORM_SERVICE,
  CREATE_FEATURE_LINE,
  CREATE_SPOT_ELEVATION,
  CREATE_TERRAIN_WALL_CONTACT,
  GRADING_SURFACE_SCHEDULE,
  IMPORT_LANDXML_SURFACES,
  INLET_CAPACITY_CHART_KIND_ID,
  SITE_EASEMENT_SCHEDULE,
  SITE_LAYOUT_CLASS,
  SITE_LAYOUT_PARAM,
  SITE_PARKING_BAY_SCHEDULE,
  SITE_PLANT_SCHEDULE,
  SITE_UTILITY_PIPE_SCHEDULE,
  SITE_UTILITY_STRUCTURE_SCHEDULE,
  STORM_CATCHMENT_SCHEDULE,
  STORM_HGL_SCHEDULE,
  STORM_PIPE_CAPACITY_SCHEDULE,
  STORM_PIPE_SCHEDULE,
  STORM_STRUCTURE_SCHEDULE,
  UTILITY_CLASS,
  UTILITY_MATERIAL,
  UTILITY_PARAM,
  UTILITY_SERVICE,
  analyzeSiteUtilities,
  computeEarthworkBalance,
  computeIsoFireFlow,
  computePressureHydraulics,
  computeSanitaryHydraulics,
  computeUtilityDemand,
  cutFillBetween,
  readGradingSurfaces,
  runDetentionRouting,
  sizeRiprapApron,
  solveStormHydraulics,
  stormProfileHydraulicSeries,
} from "@permitzip/bim-pack-civil";
import { unitAirPath } from "@permitzip/bim-pack-thermal";
import { LIGHTING_FIXTURE_SCHEDULE, conduitInternalAreas, conduitOutsideDiameterMm, evaluateEgressPhotometrics, evaluateNormalPhotometrics } from "@permitzip/bim-pack-electrical";
import { convert, measureIn, parseQuantity, PROFILE_METRIC_MM, to } from "@permitzip/bim-units";
import { SCHOOL_LIGHTING_2020, SPACE_USE_RATE_TARGETS, spaceUseCatalog, spaceUseRateTargets, standardNoteParagraphs } from "@permitzip/bim-library";
import {
  AIR_DEVICE_SCHEDULE,
  BUILDING_ENVELOPE_THERMAL_SCHEDULE,
  MECHANICAL_EQUIPMENT_SCHEDULE,
  SPACE_THERMAL_LOADS_SCHEDULE,
  previewAirConnect,
} from "@permitzip/bim-pack-mechanical";
import {
  GAS_SIZING_TEMPLATE_ID,
  OUTFALL_AUDIT_TEMPLATE_ID,
  PLUMBING_FIXTURE_SCHEDULE,
  VENT_LAYOUT_RULES,
  analyzeVentLayout,
  PUMP_SCHEDULE,
  SANITARY_SIZING_TEMPLATE_ID,
  WATER_HEATER_SCHEDULE,
  WATER_PRESSURE_LOSS_TEMPLATE_ID,
} from "@permitzip/bim-pack-plumbing";
import { BEAM_SCHEDULE, COLUMN_SCHEDULE, CREATE_COLUMN_HEAD_CONTACT, FOOTING_SCHEDULE, PRESTRESSED_MEMBER_EXAMPLE, PRESTRESSED_MEMBER_SHEET_ID, ROOF_ORDINARY_USE, SPREAD_FOOTING_SHEET_ID, sectionById } from "@permitzip/bim-pack-structural";
import { installFirstPartyAddOns } from "../index";
import { publicationMetadataShowcaseCommands } from "./publication-metadata-showcase";
import { SHOWCASE_ISSUE_VARIANT_COMMANDS } from "./showcase-issue-variants";
import { audienceDatesShowcaseCommands } from "./audience-dates-showcase";
import { showcaseProjectTemplatePlate } from "./showcase-project-templates";
import { showcaseIntakeBriefs } from "./showcase-project-intake";
import { actionReviewShowcaseCommands } from "./action-review-showcase";
import { approvalConsequencesShowcaseCommands } from "./approval-consequences-showcase";
import { branchCloseShowcaseCommands } from "./branch-close-showcase";
import { branchMergeIntoShowcaseCommands } from "./branch-merge-into-showcase";
import { mergeChecksShowcaseCommands } from "./merge-checks-showcase";
import { branchProposalsShowcaseCommands } from "./branch-proposals-showcase";
import { branchRebaseStoredShowcaseCommands } from "./branch-rebase-stored-showcase";
import {
  SHOWCASE_CAFE_ISLAND,
  SHOWCASE_COFFEE_TABLE,
  SHOWCASE_CONF_TABLE,
  SHOWCASE_DIFFUSER,
  SHOWCASE_DOWNLIGHT_6,
  SHOWCASE_EXTERIOR_SCONCE,
  SHOWCASE_ROOF_DOWNLIGHT,
  SHOWCASE_BALCONY_SCONCE,
  SHOWCASE_GAS_SERVICE_REGULATOR,
  SHOWCASE_GRAVITY_HOOD,
  SHOWCASE_INLINE_FAN,
  SHOWCASE_KITCHENETTE_COUNTER,
  SHOWCASE_LAV_UNDERMOUNT,
  SHOWCASE_LOUNGE_ARMCHAIR,
  SHOWCASE_LOUNGE_SOFA,
  SHOWCASE_OLIVE_TREE,
  SHOWCASE_PART_TYPES,
  SHOWCASE_RTU,
  SHOWCASE_SINK_KITCHENETTE,
  SHOWCASE_TROFFER_2X4,
  SHOWCASE_VANITY_DUAL,
  SHOWCASE_WATER_HEATER,
  SHOWCASE_WC_COMMERCIAL,
  SHOWCASE_WORKTABLE,
} from "./showcase-parts";
import { showcaseRtuBranches, showcaseRtuDamper, showcaseRtuOpenings, showcaseReturnDucts, showcaseCurbOpenings } from "./showcase-rtu-air";
import { siteLight } from "./showcase-lighting";
import { SHOWCASE_SHEET_MARKUPS } from "./showcase-markups";
import { appendShowcaseDetails } from "./showcase-details";
import { appendShowcasePrecastDetails } from "./showcase-precast-details";
import { appendShowcaseStepSymbol } from "./showcase-step-symbol";
import { showcaseAssetBasisPlate } from "./showcase-asset-basis";
import { showcaseTechnicalRoomPlate } from "./showcase-technical-room";
import { showcaseSpaceRegionReview } from "./showcase-space-region";
import { showcaseAcoustics } from "./showcase-acoustics";
import { showcaseReceivingHall } from "./showcase-receiving-hall";
import { showcaseSavedSliderSheet } from "./showcase-saved-slider";
import { showcasePlenumRooftopSheet } from "./showcase-plenum-rooftop";
import { showcaseSchoolVentilationSheet } from "./showcase-school-ventilation";
import { showcaseInverseTrigAngleSheet } from "./showcase-inverse-trig";
import { showcaseSheetScripting } from "./showcase-sheet-scripting";
import { showcaseOpeningSills } from "./showcase-opening-sills";
import { showcaseCeilingPlanHeaders } from "./showcase-ceiling-plan-headers";
import { showcaseDoorHoles } from "./showcase-door-holes";
import { EXCLUDE_STOREFRONT, showcaseStorefront } from "./showcase-storefront";
import { EXCLUDE_RENOVATION_PHASES, showcaseRenovationPhases } from "./showcase-renovation-phases";
import { showcaseWallTops } from "./showcase-wall-tops";
import { SHOWCASE_PRECAST_GROUP, showcasePrecastBearing } from "./showcase-precast-bearing";
import { showcaseSteelConnectivity } from "./showcase-steel-connectivity";
import { DOUBLE_TEE_TROUGH_GROUP, showcaseDoubleTeeTroughs } from "./showcase-double-tee-trough";
import { showcaseWoodTrusses } from "./showcase-wood-trusses";
import { STRUCTURAL_FRAME_PARTS_SYSTEMS, showcaseStructuralFrameParts } from "./showcase-structural-frame-parts";
import { showcaseSecondaryGirder } from "./showcase-secondary-girder";
import { showcaseShellCrossings } from "./showcase-shell-crossings";
import { showcaseWallHeadGap } from "./showcase-wall-head-gap";
import { showcaseBuildingCodeGarage, showcaseBuildingCodeSheet } from "./showcase-building-code";
import { showcaseDeckLoop, showcaseDeckLoopSheet } from "./showcase-deck-loop";
import { showcaseMediterraneanFacade, showcaseMediterraneanFacadeSheet } from "./showcase-mediterranean-facade";
import { showcaseWaterFeatures, showcaseWaterFeaturesSheet } from "./showcase-water-features";
import { showcaseLandscape, showcaseLandscapeSheet } from "./showcase-landscape";
import { showcaseProjectMaterials, showcaseProjectMaterialsSheet } from "./showcase-project-materials";
import { showcaseProFormaMassing, showcaseProFormaSheet } from "./showcase-pro-forma";
import { showcaseDisciplineLabelsRoom, showcaseDisciplineLabelsSheet } from "./showcase-discipline-plan-labels";
import { showcaseSightlines } from "./showcase-sightlines";
import { showcaseThermalShell, showcaseThermalShellSheet } from "./showcase-thermal-shell";
import { showcaseKeptIfcDataSheet, showcaseKeptIfcWall } from "./showcase-kept-ifc-data";
import { showcaseIfcHoles, showcaseIfcHolesSheet } from "./showcase-ifc-holes";
import { showcaseLinkedRoomDataSheet } from "./showcase-linked-rooms";
import { showcaseIfcRooms, showcaseIfcRoomsSheet } from "./showcase-ifc-rooms";
import { showcaseHiddenLinkedElementsSheet } from "./showcase-hidden-linked-elements";
import { showcaseLinkedPropertiesAdviceSheet } from "./showcase-linked-properties-advice";
import { showcaseIfcMeshParts, showcaseIfcMeshSheet } from "./showcase-ifc-mesh";
import { showcasePathOfTravel } from "./showcase-path-of-travel";
import { showcaseEnvelopeCodeSheet } from "./showcase-envelope-code";
import { showcaseSheetImagesSheet } from "./showcase-sheet-images";
import { showcasePresentationRenderSheet } from "./showcase-presentation-render";
import { showcaseDesignDayLoads } from "./showcase-design-day-loads";
import { showcaseLoadReportSheet } from "./showcase-load-report";
import { showcaseHeatingDutyNote } from "./showcase-heating-duty";
import { showcaseHvacZonesSheet } from "./showcase-hvac-zones";
import { showcaseEnergyCodeEdits, showcaseEnergyCodeSheet } from "./showcase-energy-code";
import { showcaseUnitEnergy } from "./showcase-unit-energy";
import { showcaseUnitSchematicSheet, showcaseUnitSchematicView, UNIT_SCHEMATIC_UNIT } from "./showcase-unit-schematic";
import { showcaseUnitSelectionSheet } from "./showcase-unit-selection";
import { showcaseReturnPlenum, showcaseReturnPlenumSheet } from "./showcase-return-plenum";
import { NECK_SWAP_GROUP, NECK_SWAP_SYSTEM, showcaseTerminalNeckSwap, showcaseTerminalNeckSwapRuns, showcaseTerminalNeckSwapSheet } from "./showcase-terminal-neck-swap";
import { AIRFLOW_GROUP, AIRFLOW_SYSTEM, showcaseAirTerminalAirflowRuns, showcaseAirTerminalAirflowSheet } from "./showcase-air-terminal-airflow";
import {
  DUCT_PRESSURE_GROUP,
  DUCT_PRESSURE_SYSTEM,
  showcaseDuctPressureAttenuator,
  showcaseDuctPressureBranch,
  showcaseDuctPressureDamper,
  showcaseDuctPressureRuns,
  showcaseDuctPressureSheet,
  showcaseDuctPressureValues,
} from "./showcase-duct-pressure-parts";
import { LINED_RETURN_GROUP, LINED_RETURN_SYSTEMS, showcaseLinedReturnRuns, showcaseLinedReturnSheet } from "./showcase-lined-return-sound";
import { SHORT_TAKEOFF_SYSTEM, showcaseShortTakeoffRuns, showcaseShortTakeoffSheet } from "./showcase-short-takeoff";
import { showcaseCrossBusLineup } from "./showcase-cross-bus";
import { showcaseDualRatedUnit } from "./showcase-dual-rated";
import { TYPICAL_FLOOR_GROUP, TYPICAL_FLOOR_SYSTEM, showcaseTypicalFloorCopy, showcaseTypicalFloorSheet, showcaseTypicalFloorUnit } from "./showcase-typical-floors";
import { showcaseWallOpeningRuns, showcaseWallOpeningSheet, WALL_OPENINGS_SYSTEM_EA, WALL_OPENINGS_SYSTEM_OA } from "./showcase-wall-openings";
import { AIR_SCHEMATIC_FIT_GROUP, AIR_SCHEMATIC_FIT_STEPS, AIR_SCHEMATIC_FIT_SYSTEM, showcaseAirSchematicFitDamper, showcaseAirSchematicFitPlanTags, showcaseAirSchematicFitRuns, showcaseAirSchematicFitSheet } from "./showcase-air-schematic-fit";
import { CHANGE_HEIGHT_GROUP, CHANGE_HEIGHT_SYSTEM, showcaseChangeHeight, showcaseChangeHeightRuns, showcaseChangeHeightSheet } from "./showcase-change-height";
import { showcaseConnectorFrameReceptor, showcaseConnectorFrameRuns, showcaseConnectorFrameSheet, showcaseConnectorFrameUnits } from "./showcase-connector-frame";
import { PART_LEVEL_GROUP, PART_LEVEL_SCHEMATIC_HIDDEN, showcasePartLevelEquipment, showcasePartLevelMove, showcasePartLevelSheet } from "./showcase-part-level";
import { UNIT_DROP_SCHEMATIC_HIDDEN, showcaseUnitDrops, showcaseUnitDropSheet } from "./showcase-unit-drop";
import { REJOIN_GROUP, REJOIN_SYSTEM, showcaseTypicalFloorRejoinCopy, showcaseTypicalFloorRejoinSheet, showcaseTypicalFloorRejoinUnit } from "./showcase-typical-floor-rejoin";
import { showcasePrecastBay, showcasePrecastBeam, showcasePrecastSheet, showcasePrecastTags } from "./showcase-precast";
import { showcaseBeamConcreteSheet, showcaseConcreteTieBeams } from "./showcase-beam-concrete";
import { EXCLUDE_FOOTING_BODIES, showcaseFootingBodies, showcaseFootingBodiesSheet } from "./showcase-footing-bodies";
import { showcaseSlabEdges, showcaseSlabEdgesSheet } from "./showcase-slab-edges";
import { EXCLUDE_FOUNDATION_ANCHORS, showcaseFoundationAnchors, showcaseFoundationAnchorsSheet } from "./showcase-foundation-anchors";
import { showcaseSectionOutlines, showcaseSectionOutlinesSheet } from "./showcase-section-outlines";
import { showcaseHssTubes, showcaseHssTubesSheet } from "./showcase-hss-tubes";
import { showcaseTypicalDetailSheet, showcaseTypicalDetailSource } from "./showcase-typical-details";
import { showcaseBeamEndStretch, showcaseBeamEndStretchMembers, showcaseBeamEndStretchSheet } from "./showcase-beam-end-stretch";
import { MEMBER_MOVE_GROUP, showcaseMemberMoveCopy, showcaseMemberMoveCopySheet } from "./showcase-member-move-copy";
import { showcaseSlabTypes } from "./showcase-slab-types";
import { FOUNDATION_TYPES_GROUP, showcaseFoundationTypes } from "./showcase-foundation-types";
import { showcaseStemWalls, STEM_WALLS_GROUP } from "./showcase-stem-walls";
import { showcaseGridHeads } from "./showcase-grid-heads";
import { showcaseFurniturePlans } from "./showcase-furniture-plans";
import { showcasePlanSymbolSlab, showcasePlanSymbols } from "./showcase-plan-symbols";
import { showcaseOwnSectionMembers, showcaseOwnSectionSheet } from "./showcase-own-sections";
import { showcaseColumnResection, showcaseColumnResectionMembers, showcaseColumnResectionSheet } from "./showcase-column-resection";
import { POST_ON_BEAM_GROUP, showcasePostOnBeam } from "./showcase-post-on-beam";
import { EXCLUDE_ANCHORAGE, showcaseAnchorage, showcaseAnchorageSheet } from "./showcase-anchorage";
import { showcaseStructuralAnnotationMembers, showcaseStructuralAnnotationSheet } from "./showcase-structural-annotation";
import { EXCLUDE_PAD_STUDIES, showcasePadFootingDesign, showcasePadFootingMembers, showcasePadFootingSheet } from "./showcase-pad-footing";
import { PARTS_ON_SIDE_SYSTEM, showcasePartsOnSide, showcasePartsOnSideSheet } from "./showcase-parts-on-side";
import { showcaseRailingPieces, showcaseRailingPiecesSheet } from "./showcase-railing-pieces";
import { showcaseTypeEditReach, showcaseTypeEditReachSheet } from "./showcase-type-edit-reach";
import { landIfcLayers, showcaseIfcLayersSheet } from "./showcase-ifc-layers";
import { showcaseSunkenBasin, showcaseSunkenBasinSheet } from "./showcase-sunken-basin";
import { RISER_TAKEOFF_SYSTEM, showcaseDuctRiserTakeoffRuns, showcaseDuctRiserTakeoffSheet, showcaseRiserDamper } from "./showcase-duct-riser-takeoffs";
import { RISER_CAP_SYSTEM, showcaseDuctRiserCap, showcaseDuctRiserCapRuns, showcaseDuctRiserCapSheet } from "./showcase-duct-riser-cap";
import { FLAT_REDUCER_SYSTEM, showcaseFlatReducerRuns, showcaseFlatReducerSheet, showcaseFlatReducerSwaps } from "./showcase-flat-reducers";
import { SHORT_LEG_OA_SYSTEM, SHORT_LEG_SA_SYSTEM, showcaseShortLegRuns, showcaseShortLegSheet } from "./showcase-short-leg-elbows";
import { SMALL_AIR_TERMINALS_GROUP, SMALL_AIR_TERMINALS_PART_IDS, SMALL_AIR_TERMINALS_SYSTEMS, showcaseSmallAirTerminals, showcaseSmallAirTerminalsSheet, showcaseSmallAirTerminalsTags } from "./showcase-small-air-terminals";
import { DWV_MATERIAL_SYSTEM, DWV_RULES_SYSTEM, showcaseDwvFittingRuleRuns, showcaseDwvFittingRuleSheet } from "./showcase-dwv-fitting-rules";
import { showcaseIndirectOpenEndRuns, showcaseIndirectOpenEndSheet } from "./showcase-indirect-open-end";
import { AAV_SYSTEMS, showcaseAavTrapArmRuns, showcaseAavTrapArmSheet } from "./showcase-aav-trap-arm";
import { DOUBLE_FITTINGS_SYSTEM, showcaseDoubleFittingRuns, showcaseDoubleFittingSheet } from "./showcase-double-fittings";
import { CLOSET_BEND_SYSTEM, CLOSET_BEND_VENT_SYSTEM, showcaseClosetBendRuns, showcaseClosetBendSheet, showcaseClosetBendVents } from "./showcase-closet-bend";
import { MOVED_STACK_SYSTEM, showcaseMovedStackBranches, showcaseMovedStackMove, showcaseMovedStackRuns, showcaseMovedStackSheet } from "./showcase-moved-stack";
import { VENT_DEAD_LEG_DRAIN_SYSTEM, VENT_DEAD_LEG_SYSTEM, showcaseVentDeadLegRuns, showcaseVentDeadLegSheet, showcaseVentDeadLegTrim } from "./showcase-vent-dead-leg";
import { CLEANOUT_SYSTEMS, CLEANOUT_VENT_SYSTEM, showcaseCleanoutProposal, showcaseCleanoutRuns, showcaseCleanoutSheet, showcaseCleanoutTubVent } from "./showcase-cleanouts";
import { showcaseUtilityDemandSheet, showcaseUtilityDemandTemplates } from "./showcase-utility-demand";
import { showcasePipeIsoSheet } from "./showcase-pipe-iso";
import { DOOR_CLEARANCE_SYSTEM, showcaseDoorClearance, showcaseDoorClearanceSheet } from "./showcase-door-clearance";
import { showcaseRooftopFootprint, showcaseRooftopFootprintSheet } from "./showcase-rooftop-footprint";
import { showcaseWindowTrim, showcaseWindowTrimSheet } from "./showcase-window-trim";
import { showcaseAnnotated3dView, showcaseAnnotated3dViewSheet, showcaseAnnotated3dViewTags } from "./showcase-annotated-3d-view";
import { CURB_DROP_SCHEMATIC_HIDDEN, FAN_OVER_SHAFT_GROUP, showcaseFanOverShaft, showcaseFanOverShaftSheet } from "./showcase-fan-over-shaft";
import { showcasePrinted3dFloors, showcasePrinted3dFloorsSheet } from "./showcase-printed-3d-floors";
import { CONTROL_POINTS_GROUP, CONTROL_POINTS_PART_IDS, showcaseControlPointEquipment, showcaseControlPoints, showcaseControlPointSheet, showcaseControlPointViews } from "./showcase-control-points";
import { showcaseSchematicFitSheet, showcaseSchematicFitViews } from "./showcase-schematic-fit";
import { VENT_HEADER_DRAIN_SYSTEM, VENT_HEADER_GROUP, VENT_HEADER_SYSTEM, showcaseVentHeaderDrains, showcaseVentHeaderFixtures, showcaseVentHeaderHeader, showcaseVentHeaderNames, showcaseVentHeaderSheet, showcaseVentHeaderSize, showcaseVentHeaderSizing, showcaseVentHeaderStackVents } from "./showcase-vent-header";
import { VENT_HEADER_SLOPE_DRAIN_SYSTEM, VENT_HEADER_SLOPE_SYSTEM, showcaseVentHeaderRegrade, showcaseVentHeaderRuns, showcaseVentHeaderSheet as showcaseVentHeaderSlopeSheet } from "./showcase-vent-header-slope";
import { RISER_DATUM_SYSTEM, showcaseRiserDatumRuns, showcaseRiserDatumSheet } from "./showcase-riser-datum";
import { EXCLUDE_GENERIC_IMPORT_STUDY, showcaseGenericImportCategoryCommands } from "./showcase-generic-import-category";
import { showcaseStructural3dDisciplineCommands } from "./showcase-structural-3d-discipline";

/**
 * MutinyBIM flagship default showcase model:
 * **Two-Story Creative Office & Architecture Studio** (56'-0" × 28'-0", ~2,600 sq ft)
 *
 * Coordinated multi-discipline commercial architecture + MEP showcase:
 * - Architecture: 12'-0" L1 commercial studio (9'-6" ACT cloud / soffit + 1'-10" MEP plenum)
 *   + 10'-0" L2 conference/loft, board-formed concrete & 2-hr CMU MEP core, dark-bronze
 *   storefront glazing, cedar upper studio, oak U-stair, cut-out quartz dual vanities,
 *   cut-out oak kitchenette counter, and legged studio worktables.
 * - Mechanical: Trane YHK072 candidate on east flat parapet roof with vertical curb
 *   supply/return drops into 10'-8" plenum trunks (zero ceiling clash), real `connect_into`
 *   takeoff taps + curved 8" flex ducts into Titus TMS diffusers, project roof exhaust
 *   fan with vertical shaft riser to stacked restrooms, Equipment + Air Device schedules,
 *   and live Air Schematic (`air_schematic`).
 * - Electrical: Dedicated MEP Room 101 with 480Y/277V MDP → HP-1 (serving RTU-1, WH-1 & 277V
 *   lighting) + 75 kVA transformer T-1 → 208Y/120V LP-1 (serving NEC-spaced receptacles, GFCIs,
 *   plotter quads & EF-1), flush recessed Lithonia 2GTL4/LDN6 interior luminaires + bronze WDGE2
 *   exterior wall sconces, live One-Line Diagram + live Lighting Controls Diagram (`controls_diagram`).
 * - Plumbing: Exterior Water Meter MTR-1 → 2" DCW service → RPZ Backflow Preventer → A.O. Smith
 *   DRE-52 50-gal electric water heater + Expansion Tank ET-1; stacked L1/L2 commercial restrooms
 *   on an interior 8" wet chase wall (Kohler K-4350 WCs + recessed K-2210 lavatories) + Elkay
 *   LR2522 8"-deep stainless kitchenette sink; 4" sanitary lateral w/ cleanout to exterior Manhole
 *   MH-1; 3" VTR; system-filtered Domestic Water vs Sanitary/Vent plans + live Risers & Isometric.
 */

const FT = 304.8;
const IN = 25.4;
const pvc4: RunSize = { shape: "conduit", tradeSizeMm: 4 * IN, conduitType: "pvc" };
const dbOutsideMm = conduitOutsideDiameterMm(pvc4);
const dbArea = conduitInternalAreas(pvc4).find((row) => row.type === "pvc40");

// Keep both wings of the level-change study off the building's mechanical
// schedules, even when a demonstration unit uses a building mark or type.
const EXCLUDE_PART_LEVEL_STUDY = { path: "group_id", op: "not_equals", value: PART_LEVEL_GROUP } as const;
const EXCLUDE_CONTROLS_STUDY = { path: "group_id", op: "not_equals", value: CONTROL_POINTS_GROUP } as const;
const EXCLUDE_SEQUENCE_STUDY = { path: "group_id", op: "not_equals", value: SEQUENCE_GROUP } as const;

const OVERHEAD_DOOR_SUPPLY_SYSTEM = "showcase-ohdoor-supply";

// These detail sheets illustrate isolated runs without equipment. Keep them out of
// the building air schematics while preserving normal disconnected-unit checks.
const STANDALONE_AIR_SYSTEMS = [
  OVERHEAD_DOOR_SUPPLY_SYSTEM,
  RISER_TAKEOFF_SYSTEM,
  RISER_DATUM_SYSTEM,
  RISER_CAP_SYSTEM,
  FLAT_REDUCER_SYSTEM,
  AIRFLOW_SYSTEM,
  DUCT_PRESSURE_SYSTEM,
  ...LINED_RETURN_SYSTEMS,
  NECK_SWAP_SYSTEM,
  TYPICAL_FLOOR_SYSTEM,
  REJOIN_SYSTEM,
  WALL_OPENINGS_SYSTEM_OA,
  WALL_OPENINGS_SYSTEM_EA,
  CHANGE_HEIGHT_SYSTEM,
  AIR_SCHEMATIC_FIT_SYSTEM,
  ...CURB_DROP_SCHEMATIC_HIDDEN,
  SHORT_LEG_OA_SYSTEM,
  SHORT_LEG_SA_SYSTEM,
  ...PART_LEVEL_SCHEMATIC_HIDDEN,
  ...REGISTER_DETAIL_IDS,
  ...UNIT_DROP_SCHEMATIC_HIDDEN,
  ...Object.values(SMALL_AIR_TERMINALS_SYSTEMS),
  // S-604's two trial ducts across a frame bay.
  ...STRUCTURAL_FRAME_PARTS_SYSTEMS,
  // M-403's ERV and terminals, most of them unrouted: hidden by id, as the schematics would otherwise draw them.
  ...SMALL_AIR_TERMINALS_PART_IDS,
  // M-701's controls demo, on no duct system: hidden by id.
  ...CONTROL_POINTS_PART_IDS,
  ...SEQUENCE_PART_IDS,
];

const EXT_T = Math.round(10 * IN);
const CORE_T = Math.round(8 * IN);
const WET_T = Math.round(8 * IN);
const INT_T = Math.round(5 * IN);
const CW_T = Math.round(5 * IN);
const STALL_T = Math.round(2 * IN);
const HALF_EXT = EXT_T / 2;

const W_WEST = 18 * FT;
const W_MAIN = 34 * FT;
const W_ALL = 56 * FT;
const D_ALL = 28 * FT;
const Y_WET = 21 * FT; // 8" interior wet chase dividing MEP 101 (south) & Restroom 102 (north)
const H1 = Math.round(12 * FT); // 12'-0" L1 commercial floor-to-floor -> clean 1'-10" MEP plenum above 9'-6" ceiling
const H2 = Math.round(10 * FT); // 10'-0" L2 floor-to-roof height
const PARAPET_H = Math.round(3 * FT);
const GUARD_H = Math.round(3.5 * FT);

const pt = (x: number, y: number): Vec2 => ({ x: Math.round(x), y: Math.round(y) });

const SHOWCASE_SEED_ACTOR = { actorId: "campus-eor", actor: { id: "campus-eor", name: "Campus EOR", kind: "human" as const } };

function runCmds(model: ModelState, commands: readonly Command[]): ModelState {
  let cur = model;
  for (const command of commands) {
    const res = executeCommand(cur, command, SHOWCASE_SEED_ACTOR);
    if (!res.ok) {
      const hint = "idPrefix" in command ? ` (${command.idPrefix})` : "partId" in command ? ` (${command.partId})` : "";
      throw new Error(`showcase command ${command.type}${hint} failed: ${res.error.code} — ${res.error.message}`);
    }
    cur = { ...res.model, revision: (cur.revision + 1) as Revision };
  }
  return cur;
}

/** G-025 runs a small landing study separately so none of its trial parts
 * enter campus schedules or shade the building's lighting calculations. */
function landingLightingStudy() {
  const light = mustBuiltin("builtin:troffer-2x4-led@1");
  const vav = mustBuiltin("builtin:vav-8@2");
  const outlet = mustBuiltin("builtin:duplex-receptacle@1");
  const levelId = "L1";
  const baseline = runCmds({ modelId: "g025-landing", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }, [
    { type: "create_level", levelId, name: "Level 1", elevationMm: 0 },
    { type: "create_space", spaces: [{
      spaceId: "landing", levelId, number: "S0", name: "Stair landing", ceilingHeightMm: 10 * FT,
      outline: [pt(0, 0), pt(16 * FT, 0), pt(16 * FT, 8 * FT), pt(0, 8 * FT)],
    }] },
    { type: "save_part_types", types: [light, vav, outlet].map(({ id, definition }) => ({ typeId: id, definition })) },
    { type: "place_part", partId: "L-1", typeId: light.id, levelId, position: pt(8 * FT, 4 * FT), offsetMm: Math.round(9 * FT), mark: "L-1" },
  ]);
  const added = runCmds(baseline, [
    { type: "place_part", partId: "VAV-1", typeId: vav.id, levelId, position: pt(8 * FT, 4 * FT), offsetMm: Math.round(7 * FT), mark: "VAV-1" },
    { type: "place_part", partId: "R-1", typeId: outlet.id, levelId, position: pt(0.5 * FT, 4 * FT), offsetMm: Math.round(1.5 * FT), mark: "R-1" },
  ]);
  const average = (model: ModelState) => evaluateNormalPhotometrics(model, {
    spaceIds: ["landing"], gridSpacingFt: 2, workplaneHeightIn: 0, calculationMode: "detailed",
  }).overallAvgFc;
  const trials = ["VAV-1", "R-1"].map(group => ({
    group, ids: [group], removed: true as const,
    value: average(runCmds(added, [{ type: "delete_elements", ids: [group], policy: "cascade" }])),
  }));
  const before = average(baseline);
  const comparison = compareElementRemovals(average(added), trials, 0.01, before);
  const fc = (value: number) => value.toFixed(2) + " fc";
  return [
    "This 16 by 8 ft landing has no modeled walls. VAV-1 hangs below the light and receptacle R-1 sits near the edge.",
    `Average lighting on a 2 ft floor grid was ${fc(before)} before and ${fc(comparison.now)} with both additions.`,
    trials.map(t => `Without ${t.group} the average is ${fc(t.value)}.`).join(" "),
    comparison.restoredBy.length
      ? `Removing ${comparison.restoredBy.join(" or ")} restores the earlier reading within 0.01 fc. Try which-elements-changed for a walled room.`
      : "Neither removal restores the earlier reading within 0.01 fc. Try which-elements-changed for a walled room.",
  ];
}

function mustBuiltin(id: string) {
  const entry = builtinPartType(id);
  if (!entry) throw new Error(`showcase: missing built-in part type ${id}`);
  return entry;
}

/**
 * The P-102 venting note: the fixtures as the plumbing venting rules read them (how each trap is
 * vented, and its distance to the vent against IPC Table 909.1), and what the rules found.
 * Worked out from the model when the Showcase is built, so the note says what the design is.
 * It names no lengths: the note is text, and the model's display units can change after it is written.
 */
export function showcaseVentingCheckNote(model: ModelState): { runs: { text: string; bold?: boolean }[] }[] {
  const { fixtures, findings } = analyzeVentLayout(model);
  const names = (list: readonly { readonly mark: string }[]) => list.map((f) => f.mark).join(", ");
  const own = fixtures.filter((f) => f.ventedBy === "own");
  const wet = fixtures.filter((f) => f.ventedBy === "wet");
  const other = fixtures.filter((f) => f.ventedBy !== "own" && f.ventedBy !== "wet");
  const longest = own.filter((f) => f.limitMm !== null).reduce<(typeof own)[number] | null>((m, f) => (!m || f.trapArmMm > m.trapArmMm ? f : m), null);
  const lines = [
    `${fixtures.length} fixtures, ${VENT_LAYOUT_RULES.length} venting layout rules, ${findings.length === 0 ? "no findings" : `${findings.length} finding${findings.length === 1 ? "" : "s"}`}.`,
    ...(own.length > 0 ? [`Dry vent at the fixture: ${names(own)}.${longest ? ` Longest trap to vent: ${longest.mark}, at ${Math.round((100 * longest.trapArmMm) / (longest.limitMm || 1))}% of its Table 909.1 length.` : ""}`] : []),
    ...(wet.length > 0 ? [`Horizontal wet vent (912): ${names(wet)}, each joined on its own, downstream of a dry-vented lavatory on its floor. Water closets are not limited by Table 909.1.`] : []),
    ...(other.length > 0 ? [`Other: ${other.map((f) => `${f.mark} (${f.ventedBy ?? "no vent found"})`).join(", ")}.`] : []),
    "KS-1 joins the building drain downstream of the Level 1 wet vent (912.1). The vent stack starts at the Level 1 branch vent and drains back to the fixtures (905.2).",
    ...findings.slice(0, 4).map((f) => f.message),
  ];
  return [{ runs: [{ text: "VENTING CHECK (IPC CHAPTER 9)", bold: true }] }, ...lines.map((text) => ({ runs: [{ text }] }))];
}

function findSeg(
  model: ModelState,
  prefix: string,
  pred: (s: { start: { x: number; y: number; z: number }; end: { x: number; y: number; z: number } }) => boolean,
): string {
  for (const el of elementValues(model.elements)) {
    if (el.kind === "run_segment" && !("deleted" in el && el.deleted) && el.id.startsWith(`${prefix}-`) && pred(el)) {
      return el.id;
    }
  }
  throw new Error(`showcase: no segment matching prefix "${prefix}"`);
}

const STRUCT_HIDE_OTHER = {
  "struct.beam": { visible: false },
  "struct.footing": { visible: false },
  "struct.pile": { visible: false },
  "struct.roof_deck": { visible: false },
} as const;

const CIVIL_SITE_HIDE = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  electrical_devices: { visible: false },
  lighting_fixtures: { visible: false },
  opening_tags: { visible: false },
  furniture: { visible: false },
  casework: { visible: false },
  walls: { halftone: true },
  slabs: { halftone: true },
  "mep.mechanical_equipment": { visible: false },
  "mep.electrical_equipment": { visible: false },
  "mep.plumbing_fixture": { visible: false },
  "service:domestic_hot_water": { visible: false },
  "service:domestic_hot_water_return": { visible: false },
  "service:natural_gas": { visible: false },
  "service:vent": { visible: false },
  "service:condensate": { visible: false },
} as const;

function buildShowcaseCivilLandXml(): string {
  // Unified 12 × 8 campus lot grid spanning x = -48'..264', y = -40'..108' covering the full 300' × 140'
  // PermitZIP Technology Campus (-44..256', -36..104'): Building A Studio (0..56', 0..28') on the west
  // and Building B Tier III Data Center (112..232', -4..76') + North Equipment Yard (76..92') on the east.
  // Building A pad & Building B pad both level cleanly at -1.10' subgrade while preserving exact Building A
  // slopes & invert cover (-1.10'..-2.25') and sloping gently outward around Building B toward perimeter swales.
  const xs = [-48, -24, 0, 28, 56, 76, 96, 112, 160, 208, 232, 264] as const;
  const ys = [-40, -22, 0, 28, 50, 68, 88, 108] as const;
  const existingZ = (x: number, y: number): number => Number((-1.75 + 0.0045 * (x - 22) + 0.0075 * (y - 14)).toFixed(2));
  const proposedGrid: readonly (readonly number[])[] = [
    // y = -40 (south street frontage / perimeter edge)
    [-2.25, -2.05, -1.90, -1.75, -1.62, -1.52, -1.45, -1.42, -1.40, -1.42, -1.48, -1.55],
    // y = -22 (south parking swale draining west to SW outfall & east along campus drive)
    [-2.05, -1.85, -1.68, -1.52, -1.42, -1.35, -1.30, -1.26, -1.24, -1.26, -1.32, -1.40],
    // y = 0 (Building A & Building B south pad edge: flat -1.10' under both buildings)
    [-1.85, -1.58, -1.10, -1.10, -1.10, -1.32, -1.38, -1.10, -1.10, -1.10, -1.10, -1.35],
    // y = 28 (Building A north edge & Building B mid-hall: flat -1.10' under both buildings)
    [-1.60, -1.42, -1.10, -1.10, -1.10, -1.28, -1.34, -1.10, -1.10, -1.10, -1.10, -1.32],
    // y = 50 (Building A north swale & Building B north gallery: flat -1.10' under Building B)
    [-1.48, -1.35, -1.25, -1.18, -1.14, -1.10, -1.24, -1.10, -1.10, -1.10, -1.10, -1.28],
    // y = 68 (Building A north buffer & Building B north edge: flat -1.10' under Building B)
    [-1.38, -1.28, -1.20, -1.14, -1.10, -1.08, -1.18, -1.10, -1.10, -1.10, -1.10, -1.24],
    // y = 88 (Building B North Generator/Chiller Yard pad: -1.18' flat drainage)
    [-1.32, -1.24, -1.18, -1.12, -1.08, -1.06, -1.16, -1.16, -1.16, -1.16, -1.18, -1.26],
    // y = 108 (north campus perimeter buffer edge)
    [-1.28, -1.20, -1.15, -1.10, -1.06, -1.04, -1.12, -1.14, -1.14, -1.16, -1.20, -1.28],
  ];
  const makeSurface = (name: string, zAt: (ix: number, iy: number, x: number, y: number) => number): string => {
    const pnts: string[] = [];
    let id = 1;
    for (let iy = 0; iy < ys.length; iy++) {
      for (let ix = 0; ix < xs.length; ix++) {
        const x = xs[ix]!;
        const y = ys[iy]!;
        pnts.push(`<P id="${id++}">${y} ${x} ${zAt(ix, iy, x, y).toFixed(2)}</P>`);
      }
    }
    const faces: string[] = [];
    const stride = xs.length;
    for (let iy = 0; iy < ys.length - 1; iy++) {
      for (let ix = 0; ix < xs.length - 1; ix++) {
        const a = iy * stride + ix + 1;
        const b = a + 1;
        const c = a + stride + 1;
        const d = a + stride;
        faces.push(`<F>${a} ${b} ${c}</F>`, `<F>${a} ${c} ${d}</F>`);
      }
    }
    return `<Surface name="${name}"><Definition surfType="TIN"><Pnts>${pnts.join("")}</Pnts><Faces>${faces.join("")}</Faces></Definition></Surface>`;
  };
  return `<?xml version="1.0"?><LandXML version="1.2"><Units><Imperial linearUnit="foot"/></Units><Surfaces>${makeSurface("Existing Grade", (_ix, _iy, x, y) => existingZ(x, y))}${makeSurface("Proposed Pad", (ix, iy) => proposedGrid[iy]![ix]!)}</Surfaces></LandXML>`;
}

const ARCH_HIDE_MEP = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  pipe: { visible: false },
  electrical_devices: { visible: false },
  lighting_fixtures: { visible: false },
  "mep.mechanical_equipment": { visible: false },
  "mep.electrical_equipment": { visible: false },
} as const;

const RCP_HIDE_NON_CEILING = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  pipe: { visible: false },
  electrical_devices: { visible: false },
  "mep.mechanical_equipment": { visible: false },
  "mep.electrical_equipment": { visible: false },
  "mep.plumbing_fixture": { visible: false },
} as const;

const MECH_HIDE_NON_HVAC = {
  ...STRUCT_HIDE_OTHER,
  duct_fitting: { detailLevel: "fine" }, // Show the backing walls of the sa-rec tee on M-101.
  pipe: { visible: false },
  electrical_devices: { visible: false },
  lighting_fixtures: { visible: false },
  opening_tags: { visible: false },
  "mep.electrical_equipment": { visible: false },
  "mep.plumbing_fixture": { visible: false },
} as const;

// M-302 uses load and velocity values in place of the duct sizes printed on M-101.
const MECH_ANALYSIS_PLAN = {
  discipline: "mechanical", visualStyle: "hidden_line",
  viewBottomMm: 0, cutHeightMm: Math.round(4 * FT), viewTopRef: "level_above",
  categoryOverrides: { ...MECH_HIDE_NON_HVAC, run_labels: { visible: false } },
} as const;

const ELEC_POWER_HIDE = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  pipe: { visible: false },
  lighting_fixtures: { visible: false },
  opening_tags: { visible: false },
  "electrical.lighting_control": { visible: false },
  "mep.mechanical_equipment": { visible: false },
} as const;

const ELEC_POWER_L2_HIDE = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  pipe: { visible: false },
  lighting_fixtures: { visible: false },
  opening_tags: { visible: false },
  "electrical.lighting_control": { visible: false },
} as const;

const ELEC_LTG_HIDE = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  pipe: { visible: false },
  opening_tags: { visible: false },
  "mep.mechanical_equipment": { visible: false },
  "mep.electrical_equipment": { visible: false },
  "mep.plumbing_fixture": { visible: false },
  "electrical.receptacle": { visible: false },
  "electrical.lighting_control": { visible: false },
} as const;

const ELEC_CTRL_HIDE = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  pipe: { visible: false },
  opening_tags: { visible: false },
  "mep.mechanical_equipment": { visible: false },
  "mep.electrical_equipment": { visible: false },
  "mep.plumbing_fixture": { visible: false },
  "electrical.receptacle": { visible: false },
} as const;

const PLUMB_WATER_HIDE = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  electrical_devices: { visible: false },
  lighting_fixtures: { visible: false },
  opening_tags: { visible: false },
  "mep.mechanical_equipment": { visible: false },
  "mep.electrical_equipment": { visible: false },
  "service:sanitary": { visible: false },
  "service:vent": { visible: false },
  "service:storm": { visible: false },
  "service:natural_gas": { visible: false },
  "service:condensate": { visible: false },
} as const;

const PLUMB_DWV_HIDE = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  electrical_devices: { visible: false },
  lighting_fixtures: { visible: false },
  opening_tags: { visible: false },
  "mep.mechanical_equipment": { visible: false },
  "mep.electrical_equipment": { visible: false },
  [`service:${UTILITY_SERVICE.water}`]: { visible: false },
  "service:domestic_cold_water": { visible: false },
  "service:domestic_hot_water": { visible: false },
  "service:domestic_hot_water_return": { visible: false },
  "service:natural_gas": { visible: false },
} as const;

const PLUMB_GAS_HIDE = {
  ...STRUCT_HIDE_OTHER,
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  electrical_devices: { visible: false },
  lighting_fixtures: { visible: false },
  opening_tags: { visible: false },
  "mep.electrical_equipment": { visible: false },
  "service:domestic_cold_water": { visible: false },
  "service:domestic_hot_water": { visible: false },
  "service:domestic_hot_water_return": { visible: false },
  "service:sanitary": { visible: false },
  "service:vent": { visible: false },
  "service:storm": { visible: false },
  "service:condensate": { visible: false },
} as const;

const STRUCT_FND_HIDE = {
  duct: { visible: false },
  duct_fitting: { visible: false },
  air_terminal: { visible: false },
  pipe: { visible: false },
  electrical_devices: { visible: false },
  lighting_fixtures: { visible: false },
  opening_tags: { visible: false },
  furniture: { visible: false },
  casework: { visible: false },
  "mep.mechanical_equipment": { visible: false },
  "mep.electrical_equipment": { visible: false },
  "mep.plumbing_fixture": { visible: false },
  "arch.casework": { visible: false },
  "arch.furniture": { visible: false },
} as const;

const STRUCT_FRAMING_HIDE = {
  ...STRUCT_FND_HIDE,
  // Architectural labels and guardrails otherwise overprint the framing and deck loads.
  "arch.railing": { visible: false },
  space_labels: { visible: false },
  "struct.footing": { visible: false },
  "struct.pile": { visible: false },
  "mep.mechanical_equipment": { visible: true, halftone: true },
} as const;

const pvc = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "pvc" as const });
const copper = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "copper" as const });
const blackSteel = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "black_steel" as const });
const castIron = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "cast_iron" as const });

/**
 * The Showcase campus. `unitSystem: "metric"` opens it as a metric model
 * (`BIM_DEV_UNITS=metric npm run demo`): Properties, Selection, the Spaces
 * list and messages read in millimetres and m² (#659).
 */
/**
 * The Showcase project's own check rule settings (#1128), saved as its "Project" `lint_settings`
 * record and printed on G-027. One reviewed detail is kept stale on purpose (P-501): this project
 * treats that as an error. The drift tolerance shows a declared parameter set for a project.
 */
export const SHOWCASE_RULE_SETTINGS = {
  "linked-detail-stale": { severity: "error" },
  "equipment-requirements-drift": { params: { numericRelativeTolerance: 0.02 } },
} as const satisfies Readonly<Record<string, { readonly severity?: "error" | "warning" | "info"; readonly enabled?: boolean; readonly params?: Readonly<Record<string, number | string | boolean>> }>>;

const SHOWCASE_RULE_SETTINGS_NOTE = "Synthetic Showcase standard, for demonstration only";

function showcaseRuleSettingWords(setting: { readonly severity?: string; readonly enabled?: boolean; readonly params?: Readonly<Record<string, number | string | boolean>> }): string {
  const words: string[] = [];
  if (setting.enabled !== undefined) words.push(setting.enabled ? "on" : "off");
  if (setting.severity) words.push(`severity ${setting.severity}`);
  for (const [name, value] of Object.entries(setting.params ?? {})) words.push(`${name} = ${String(value)}`);
  return words.join(", ");
}

export function createShowcaseDemoModel(modelId = "showcase-demo", options: { optIn?: readonly Pack[]; unitSystem?: UnitSystem } = {}): ModelState {
  installFirstPartyAddOns();
  return withUpgradePolicy(
    () => true,
    () => {
      const model = addStructuralGridDimensions(addStructuralTags(addOverviewTags(buildShowcase(modelId))));
      const withPacks = options.optIn?.length ? addShowcasePacks(model, options.optIn) : model;
      return options.unitSystem ? showcaseInUnits(withPacks, options.unitSystem) : withPacks;
    },
  );
}

function addOverviewTags(model: ModelState): ModelState {
  // A-105 shows the result of the same automatic placement used by Tag all.
  // The sheet chooses which hosts and tag styles to present, not their positions.
  const overview = "view-plan-l1-overview";
  const overviewTags = new Map<string, TagSpec>();
  // The wet core is crowded: WC-102's mark has no clear spot until the repair pass moves a
  // neighbouring mark aside (#718), so the sheet shows that pass live.
  for (const elementId of ["win-101", "win-102", "wc-101", "wc-102", "lav-101", "lav-102", "wh-2", "ks-101"])
    overviewTags.set(elementId, { elementId, template: "mark", styleId: "tst-mark-clean", leader: false });
  for (const [elementId, textSizeMm] of [["sp-101", 2.5], ["sp-103", 1.9], ["sp-104", 2.5]] as const)
    overviewTags.set(elementId, { elementId, template: "name_number", textSizeMm, leader: false });
  const overviewPlan = planAutoTags(model, overview, {
    categories: AUTO_TAG_CATEGORIES,
    idPrefix: "tag-a105-auto",
    onlyElementIds: new Set(overviewTags.keys()),
    specFor: (id) => overviewTags.get(id) ?? null,
  });
  return runCmds(model, [{
    type: "batch_documents",
    label: "Auto-tag Level 1 overview",
    commands: overviewPlan.items.map((item) => ({
      type: "add_drawing_item", itemId: item.itemId, ownerId: overview, shape: "tag", points: [item.at], tag: item.tag,
    })),
  }]);
}

/** S-101 dimensions its grid lines the way a framing plan is dimensioned (#1239). */
export const SHOWCASE_S101_GRID_DIMENSIONS = { numbers: "dim-s101-grid-1-4", letters: "dim-s101-grid-a-c" } as const;

function addStructuralGridDimensions(model: ModelState): ModelState {
  // The same edit as documents.autoDimension: bay strings just inside the grid bubbles,
  // numbers along the top with the overall further out, letters down the left. The
  // letters carry no overall: its words would print on the grid B section head.
  const view = model.elements["view-struct-fnd"];
  if (view?.kind !== "view") throw new Error("showcase: missing the S-101 foundation plan");
  const chains = [
    { idPrefix: SHOWCASE_S101_GRID_DIMENSIONS.numbers, grids: ["grid-1", "grid-2", "grid-3", "grid-4"], side: "top" as const, overall: true },
    { idPrefix: SHOWCASE_S101_GRID_DIMENSIONS.letters, grids: ["grid-a", "grid-b", "grid-c"], side: "left" as const, overall: false },
  ];
  return runCmds(model, chains.map((c) => {
    // The top string must clear the north edge of the 5 ft pad footings.
    const command = autoDimensionCommand(model, view.id, view, c.grids, {
      mode: "chain", side: c.side, overall: c.overall, idPrefix: c.idPrefix,
      ...(c.overall ? { offsetMm: IN / 5, overallSpacingMm: IN / 4 } : {}),
    });
    if (typeof command === "string") throw new Error(`showcase: S-101 grid dimensions: ${command}`);
    return command;
  }));
}

/**
 * S-103, the Level 2 piece-mark plan (#1238): the Level 2 framing plan again, each beam and column
 * tagged with its piece mark (values.mark) instead of its size. S-102 keeps the sizes: a placed tag
 * replaces the plan's own label for its element, so the marks get their own plan, as an erection plan does.
 */
export const SHOWCASE_PIECE_MARK_PLAN = { viewId: "view-struct-l2-marks", sheetId: "sheet-s103", categories: ["beam", "column"] } as const;

function addStructuralTags(model: ModelState): ModelState {
  const { viewId, sheetId, categories } = SHOWCASE_PIECE_MARK_PLAN;
  const withPlan = runCmds(model, [
    {
      type: "create_view",
      viewId,
      name: "Level 2 Framing Piece-Mark Plan",
      viewType: "floor_plan",
      crop: { min: pt(-7 * FT, -10 * FT), max: pt(W_ALL + 7 * FT, D_ALL + 7 * FT) },
      props: { level: "Level 2", scale: 48, discipline: "structure", categoryOverrides: STRUCT_FRAMING_HIDE },
    },
    { type: "create_sheet", sheetId, number: "S-103", name: "LEVEL 2 FRAMING PIECE-MARK PLAN", discipline: "structure", group: "Structural", sortOrder: 352.5 },
    { type: "place_viewport", viewportId: "vp-struct-l2-marks", sheetId, viewId, center: { x: 400, y: 300 } },
  ]);
  // The same automatic placement as documents.autoTag: each beam's tag at midspan, clear of the beams
  // beside it, the grid lines, the section cuts and the other tags; one tag per mark.
  const tagged = planAutoTags(withPlan, viewId, { categories, idPrefix: `tag-${viewId}-auto`, dedupeBy: "mark" });
  return runCmds(withPlan, [{
    type: "batch_documents",
    label: "Tag Level 2 piece marks",
    commands: tagged.items.map((item) => ({ type: "add_drawing_item", itemId: item.itemId, ownerId: viewId, shape: "tag", points: [item.at], tag: item.tag })),
  }]);
}

/** The Showcase switched to other display units, as Model settings would switch it (one recorded edit). */
export function showcaseInUnits(model: ModelState, unitSystem: UnitSystem): ModelState {
  const current = unitSystemOf(model);
  return current === unitSystem ? model : runCmds(model, [{ type: "set_model_unit_system", unitSystem, expected: current }]);
}

function addShowcasePacks(model: ModelState, packs: readonly Pack[]): ModelState {
  const set = PackSet.create(packs);
  let current: ModelState = { ...model, settings: { ...model.settings, packs: set.pins() } };
  const restore = installModelSetupHost(() => packs, { resolveSettingsPins: true });
  try {
    return withModelStatePacks(current, () => {
      for (const { packId, rows } of set.rowsByPack(PACK_READ_POINT)) {
        if (!packs.some((p) => p.manifest.id === packId)) continue;
        const hook = rows.find((r) => r.id === `${packId}.showcase_commands`);
        if (!hook) continue;
        const answer = hook.run(current, { levelId: "L1" }, WHOLE_MODEL_READ_SCOPE);
        if (isPackRefusal(answer)) throw new Error(`${hook.id}: ${answer.refused}`);
        if (!answer || typeof answer !== "object" || !("commands" in answer) || !Array.isArray(answer.commands)) {
          throw new Error(`${hook.id}: return { commands } with an array of edits for the Showcase.`);
        }
        const commands = answer.commands.map((raw: unknown, index: number) => {
          const result = commandSchema.safeParse(raw);
          if (!result.success) throw new Error(`${hook.id}, command ${index + 1}: ${commandIssueMessage(result.error, raw)}`);
          return result.data;
        });
        current = runCmds(current, commands);
      }
      return current;
    });
  } finally {
    restore();
  }
}

function buildShowcase(modelId: string): ModelState {
  const halfFlange = to(sectionById("W12x26")!.flangeWidth, "mm") / 2;
  const bayLeft = Math.round(W_MAIN) + halfFlange, bayRight = Math.round(W_ALL) - halfFlange;
  const wall = (
    elementId: string,
    levelId: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    thicknessMm: number,
    heightMm: number,
    typeId: string,
  ): Command => ({
    type: "create_element",
    elementId,
    levelId,
    kind: "wall",
    typeId,
    placement: { kind: "line", start: pt(x1, y1), end: pt(x2, y2) },
    size: { thicknessMm, heightMm },
  });

  const opening = (
    openingId: string,
    levelId: string,
    wallId: string,
    kind: "door" | "window",
    offsetMm: number,
    widthMm: number,
    heightMm: number,
    mark: string,
    values: Record<string, string | number | boolean> = {},
  ): Command[] => [
    {
      type: "add_architecture",
      levelId,
      walls: [],
      rooms: [],
      casework: [],
      openings: [{ openingId, wallId, kind, offsetMm: Math.round(offsetMm), widthMm: Math.round(widthMm), heightMm: Math.round(heightMm), mark }],
    },
    ...(Object.keys(values).length > 0 ? [{ type: "set_element_values" as const, elementIds: [openingId], values }] : []),
  ];

  const stairwellHole: Vec2[] = [
    pt(26.7 * FT, 15.2 * FT),
    pt(33.5 * FT, 15.2 * FT),
    pt(33.5 * FT, 27.4 * FT),
    pt(26.7 * FT, 27.4 * FT),
  ];

  let m: ModelState = { modelId, revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };

  // =========================================================================
  // 1. ARCHITECTURE — Levels, Types, Slabs, Walls, Openings, Stair, Roofs, Ceilings, Spaces
  // =========================================================================
  m = runCmds(m, [
    // Levels (L1 Ceiling is a non-story datum — Level 1 plans still reach up to Level 2, 12 ft)
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    { type: "create_level", levelId: "L1_CLG", name: "L1 Ceiling", elevationMm: Math.round(9 * FT), buildingStory: false },
    { type: "create_level", levelId: "L2", name: "Level 2", elevationMm: H1 },
    { type: "create_level", levelId: "ROOF", name: "Roof", elevationMm: H1 + H2 },

    // Project Site Location, Climate Zone & Multi-Basis ASHRAE Design Conditions (Richmond, VA — Climate Zone 4A, KRIC)
    {
      type: "set_site_location",
      location: {
        latitudeDeg: 37.5407,
        longitudeDeg: -77.436,
        elevationMm: 49987.2, // 164 ft above sea level
        timeZoneOffsetHours: -5,
        label: "Richmond, VA",
      },
      climate: {
        climateZone: "4A",
        stationId: "KRIC",
        stationName: "Richmond Intl AP",
        source: "ASHRAE 2021, WMO 724010 (1994-2019): peak enthalpy day. Other design days illustrative.",
      },
      designConditions: [
        {
          id: "summer-0.4-db",
          label: "Summer 0.4% Cooling DB / MCWB",
          season: "summer",
          basis: "cooling_dry_bulb",
          dryBulbC: Number(convert(95, "degF", "degC").toFixed(2)),
          wetBulbC: Number(convert(76, "degF", "degC").toFixed(2)),
          dailyRangeC: Number(convert(20, "delta_degF", "delta_degC").toFixed(2)),
          month: 7,
          day: 21,
          windSpeedMPerS: Number(convert(7.5, "mph", "m/s").toFixed(2)),
          windDirectionDeg: 225,
          skyClearness: 1.0,
        },
        {
          id: "summer-0.4-enth",
          label: "Summer 0.4% Peak Enthalpy",
          season: "summer",
          basis: "peak_enthalpy",
          // ASHRAE Handbook 2021, Fundamentals ch. 14, Richmond Intl AP (WMO 724010, 1994-2019).
          // Annual 0.4% enthalpy and mean coincident dry bulb, with July's mean daily dry-bulb range.
          dryBulbC: 31.9,
          enthalpyKJPerKg: 79.8,
          dailyRangeC: 10.3,
          month: 7,
          day: 21,
          windSpeedMPerS: Number(convert(7.5, "mph", "m/s").toFixed(2)),
          skyClearness: 1.0,
        },
        {
          id: "winter-99.6",
          label: "Winter 99.6% Heating DB",
          season: "winter",
          basis: "heating_dry_bulb",
          dryBulbC: Number(convert(14, "degF", "degC").toFixed(2)),
          month: 1,
          day: 21,
          windSpeedMPerS: Number(convert(10, "mph", "m/s").toFixed(2)),
          skyClearness: 0.0,
        },
      ],
    },

    // Architectural Element Types (Multi-Face PBR Materials + ASHRAE 90.1-2019 Climate Zone 4A Envelope Thermal Props)
    { type: "create_element_type", typeId: "type-wall-concrete", name: 'Exterior Wall — Board-Formed Concrete', forKinds: ["wall"], values: { "material.layer_set": "architecture.ext_wall_precast_insulated", "material.id": "architecture.board_concrete", "material.exterior_id": "architecture.board_concrete", "material.interior_id": "architecture.plaster_warm", "architecture.wall_function": "EXTERIOR", "architecture.thermal_transmittance": 0.28, "architecture.r_value": 3.40 } },
    { type: "create_element_type", typeId: "type-wall-stucco", name: 'Exterior Wall — Smooth White Stucco (R-24)', forKinds: ["wall"], values: { "material.layer_set": "architecture.ext_wall_stucco_r20", "material.id": "architecture.stucco_white", "material.exterior_id": "architecture.stucco_white", "material.interior_id": "architecture.plaster_warm", "architecture.wall_function": "EXTERIOR", "architecture.thermal_transmittance": 0.22, "architecture.r_value": 4.38 } },
    { type: "create_element_type", typeId: "type-wall-cedar", name: 'Exterior Wall — Natural Cedar Slats (R-24)', forKinds: ["wall"], values: { "material.layer_set": "architecture.ext_wall_cedar_rainscreen", "material.id": "architecture.cedar_siding", "material.exterior_id": "architecture.cedar_siding", "material.interior_id": "architecture.plaster_warm", "architecture.wall_function": "EXTERIOR", "architecture.thermal_transmittance": 0.24, "architecture.r_value": 4.00 } },
    { type: "create_element_type", typeId: "type-wall-charcoal", name: 'Exterior Wall — Charcoal Matte Metal', forKinds: ["wall"], values: { "material.id": "architecture.charcoal_metal", "material.exterior_id": "architecture.charcoal_metal", "material.interior_id": "architecture.plaster_warm", "architecture.wall_function": "EXTERIOR", "architecture.thermal_transmittance": 0.23, "architecture.r_value": 4.18 } },
    { type: "create_element_type", typeId: "type-wall-curtain", name: "Storefront Curtain Wall — Dark Bronze + Low-E Glass", forKinds: ["wall"], values: { "material.id": "architecture.curtain_wall_glass", "architecture.wall_function": "CURTAIN", "architecture.mullion_material": "architecture.bronze_mullion", "architecture.thermal_transmittance": 1.6, "architecture.shgc": 0.34 } },
    { type: "create_element_type", typeId: "type-wall-cmu", name: 'Core Wall — 8" 2-Hr Reinforced CMU', forKinds: ["wall"], values: { "material.id": "architecture.cmu_concrete", "architecture.wall_function": "SHEAR", "arch.fire_resistance": 2 } },
    { type: "create_element_type", typeId: "type-wall-wet", name: 'Interior Wet Chase — 8" Double-Stud Plumbing Wall', forKinds: ["wall"], values: { "material.layer_set": "architecture.int_partition_gypsum", "material.id": "architecture.gypsum_partition", "architecture.wall_function": "INTERIOR" } },
    { type: "create_element_type", typeId: "type-wall-interior", name: 'Interior Partition — 5" Acoustic Gypsum', forKinds: ["wall"], values: { "material.layer_set": "architecture.int_partition_gypsum", "material.id": "architecture.gypsum_partition", "architecture.wall_function": "INTERIOR" } },
    { type: "create_element_type", typeId: "type-wall-stall", name: 'Commercial Restroom Stall Partition — 2" Powder-Coat', forKinds: ["wall"], values: { "material.id": "architecture.bronze_fixture", "architecture.wall_function": "INTERIOR" } },
    { type: "create_element_type", typeId: "type-slab-terrazzo", name: 'Ground Floor Slab — Honed Terrazzo (R-10 Perim.)', forKinds: ["slab"], values: { "material.layer_set": "architecture.floor_terrazzo_on_concrete", "material.id": "architecture.terrazzo", "material.top_id": "architecture.terrazzo", "material.bottom_id": "architecture.concrete_slab", "architecture.thermal_transmittance": 0.42, "architecture.r_value": 1.76 } },
    { type: "create_element_type", typeId: "type-slab-concrete", name: 'Elevated Concrete Floor Slab — 8"', forKinds: ["slab"], values: { "material.id": "architecture.concrete_slab" } },
    { type: "create_element_type", typeId: "type-slab-oak", name: 'Elevated Floor — Wide-Plank White Oak', forKinds: ["slab"], values: { "material.id": "architecture.wood_oak", "material.top_id": "architecture.wood_oak", "material.bottom_id": "architecture.plaster_warm" } },
    { type: "create_element_type", typeId: "type-slab-limestone", name: 'Terrace & Entry Apron — Honed Limestone Pavers', forKinds: ["slab"], values: { "material.id": "architecture.limestone" } },
    // Roof types: an add-on kind (architecture.roof) takes a type like a wall or a slab.
    { type: "create_element_type", typeId: "type-roof-flat-concrete", name: 'Flat Concrete Roof Deck — Polyiso (R-31)', forKinds: ["architecture.roof"], values: { "architecture.assembly_name": 'Flat Concrete Roof Deck — Polyiso (R-31)', "material.id": "architecture.concrete_slab", "architecture.thermal_transmittance": 0.18, "architecture.r_value": 5.38 } },
    { type: "create_element_type", typeId: "type-roof-standing-seam", name: 'Standing-Seam Metal Shed Roof — Polyiso (R-33)', forKinds: ["architecture.roof"], values: { "architecture.assembly_name": 'Standing-Seam Metal Shed Roof — Polyiso (R-33)', "material.layer_set": "architecture.roof_standing_seam_r30", "material.id": "architecture.standing_seam_metal", "architecture.thermal_transmittance": 0.17, "architecture.r_value": 5.71 } },

    // Structural Element Types (AISC W-Shapes + Reinforced Concrete Footings)
    { type: "create_element_type", typeId: "type-col-w10x33", name: "Steel Column — W10×33 (ASTM A992)", forKinds: ["column"], values: { "struct.section": "W10x33", "struct.grade": "A992", "material.id": "architecture.bronze_mullion" } },
    { type: "create_element_type", typeId: "type-col-w8x31", name: "Steel Column — W8×31 (ASTM A992)", forKinds: ["column"], values: { "struct.section": "W8x31", "struct.grade": "A992", "material.id": "architecture.bronze_mullion" } },
    { type: "create_element_type", typeId: "type-bm-w18x35", name: "Steel Girder — W18×35 (ASTM A992)", forKinds: ["beam"], values: { "struct.section": "W18x35", "struct.grade": "A992", "struct.elastic_modulus": 29000, "material.id": "architecture.charcoal_metal" } },
    // A small illustrative settings example: the other design inputs stay unset, and no calculation consumes these two entries.
    { type: "create_element_type", typeId: "type-bm-w16x26", name: "Steel Beam — W16×26 (ASTM A992)", forKinds: ["beam"], values: { "struct.section": "W16x26", "struct.grade": "A992", "struct.elastic_modulus": 29000, "struct.section_behavior": "Non-composite", "struct.boundary_condition": "Pinned–Pinned", "material.id": "architecture.charcoal_metal" } },
    { type: "create_element_type", typeId: "type-bm-w14x22", name: "Steel Roof Beam — W14×22 (ASTM A992)", forKinds: ["beam"], values: { "struct.section": "W14x22", "struct.grade": "A992", "struct.elastic_modulus": 29000, "material.id": "architecture.charcoal_metal" } },
    { type: "create_element_type", typeId: "type-bm-w8x10", name: "Steel Tie Beam — W8×10 (ASTM A992)", forKinds: ["beam"], values: { "struct.section": "W8x10", "struct.grade": "A992", "struct.elastic_modulus": 29000, "material.id": "architecture.charcoal_metal" } },
    { type: "create_element_type", typeId: "type-bm-w12x26", name: "Steel Tie Beam — W12×26 (ASTM A992)", forKinds: ["beam"], values: { "struct.section": "W12x26", "struct.grade": "A992", "struct.elastic_modulus": 29000, "material.id": "architecture.charcoal_metal" } },
    { type: "create_element_type", typeId: "type-bm-conc-300x500", name: "Concrete Beam — 300 × 500", forKinds: ["beam"], size: { widthMm: 300, depthMm: 500 }, values: { "material.id": "architecture.concrete_slab" } },
    { type: "create_element_type", typeId: "type-pile-cap-6x6", name: `Pile Cap — 6'-0" × 6'-0" × 20" (4000 PSI)`, forKinds: ["component"], values: { "struct.footing_thickness_mm": Math.round(20 * IN), "material.id": "architecture.concrete_slab" } },
    { type: "create_element_type", typeId: "type-ftg-6x6", name: `Pad Footing — 6'-0" × 6'-0" × 20" (4000 PSI)`, forKinds: ["component"], values: { "struct.footing_thickness_mm": Math.round(20 * IN), "material.id": "architecture.concrete_slab" } },
    { type: "create_element_type", typeId: "type-ftg-5x5", name: `Pad Footing — 5'-0" × 5'-0" × 18" (4000 PSI)`, forKinds: ["component"], values: { "struct.footing_thickness_mm": Math.round(18 * IN), "material.id": "architecture.concrete_slab" } },
    { type: "create_element_type", typeId: "type-ftg-4x4", name: `Pad Footing — 4'-0" × 4'-0" × 16" (4000 PSI)`, forKinds: ["component"], values: { "struct.footing_thickness_mm": Math.round(16 * IN), "material.id": "architecture.concrete_slab" } },

    // Studio 104 sample finish is a separate authored patch, not the structural slab material.
    { type: "create_element", elementId: "studio-finish-sample", levelId: "L1", kind: "component", category: "floor_finish",
      label: "Studio 104 sheet vinyl finish sample", values: { "material.id": "architecture.sheet_vinyl", "material.layer_set": "showcase:studio-vinyl" },
      placement: { kind: "point", position: pt(44 * FT, 12 * FT) }, size: { widthMm: 1800, depthMm: 1200 } },

    // Floor Slabs
    {
      type: "create_element",
      elementId: "slab-l1-main",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-terrazzo",
      placement: { kind: "area", outline: [pt(-HALF_EXT, -HALF_EXT), pt(W_ALL + HALF_EXT, -HALF_EXT), pt(W_ALL + HALF_EXT, D_ALL + HALF_EXT), pt(-HALF_EXT, D_ALL + HALF_EXT)] },
      size: { thicknessMm: Math.round(8 * IN) },
    },
    {
      type: "create_element",
      elementId: "slab-l1-apron",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-limestone",
      placement: { kind: "area", outline: [pt(W_WEST - HALF_EXT, -5.5 * FT), pt(W_ALL + HALF_EXT, -5.5 * FT), pt(W_ALL + HALF_EXT, -HALF_EXT), pt(W_WEST - HALF_EXT, -HALF_EXT)] },
      size: { thicknessMm: Math.round(6 * IN) },
    },
    {
      type: "create_element",
      elementId: "slab-l2-main",
      levelId: "L2",
      kind: "slab",
      classId: "struct.floor_deck",
      typeId: "type-slab-oak",
      placement: { kind: "area", outline: [pt(0, 0), pt(W_MAIN, 0), pt(W_MAIN, D_ALL), pt(0, D_ALL)], holes: [stairwellHole, roundBore(pt(5.6 * FT, 19.6 * FT), 4 * IN), roundBore(pt(15.6 * FT, 19.3 * FT), 4 * IN), ...showcaseRtuOpenings()], spanDirectionDeg: 90 },
      size: { thicknessMm: Math.round(8 * IN) },
      values: { "struct.occupancy": "office_space" },
    },
    {
      type: "create_element",
      elementId: "deck-roof-east",
      levelId: "L2",
      kind: "slab",
      classId: "struct.roof_deck",
      typeId: "type-slab-concrete",
      // The level describes the top face. Slab thickness extends below that datum.
      baseOffsetMm: 0,
      placement: { kind: "area", outline: [pt(W_MAIN, 0), pt(W_ALL, 0), pt(W_ALL, D_ALL), pt(W_MAIN, D_ALL)], holes: [...showcaseCurbOpenings(), roundBore(pt(13750, 3700), 2 * IN)], spanDirectionDeg: 90 },
      size: { thicknessMm: Math.round(4 * IN) },
      values: { "struct.occupancy": ROOF_ORDINARY_USE },
    },
    {
      type: "create_element",
      elementId: "deck-roof-west",
      levelId: "ROOF",
      kind: "slab",
      classId: "struct.roof_deck",
      typeId: "type-slab-concrete",
      placement: { kind: "area", outline: [pt(0, 0), pt(W_MAIN, 0), pt(W_MAIN, D_ALL), pt(0, D_ALL)], spanDirectionDeg: 90 },
      size: { thicknessMm: Math.round(4 * IN) },
      values: { "struct.occupancy": ROOF_ORDINARY_USE },
    },
    {
      type: "create_element",
      elementId: "slab-l2-terrace",
      levelId: "L2",
      kind: "slab",
      classId: "struct.floor_deck",
      typeId: "type-slab-limestone",
      placement: { kind: "area", outline: [pt(W_WEST - HALF_EXT, -5.0 * FT), pt(W_MAIN + HALF_EXT, -5.0 * FT), pt(W_MAIN + HALF_EXT, 0), pt(W_WEST - HALF_EXT, 0)], spanDirectionDeg: 90 },
      size: { thicknessMm: Math.round(8 * IN) },
      values: { "struct.occupancy": "corridor" },
    },

    // Level 1 Exterior & Interior Walls
    wall("w-l1-s-west", "L1", 0, 0, W_WEST, 0, EXT_T, H1, "type-wall-charcoal"),
    wall("w-l1-s-main", "L1", W_WEST, 0, W_MAIN, 0, CW_T, H1, "type-wall-curtain"),
    wall("w-l1-s-east-solid", "L1", W_MAIN, 0, 40 * FT, 0, EXT_T, H1, "type-wall-stucco"),
    wall("w-l1-s-east-glass", "L1", 40 * FT, 0, W_ALL, 0, CW_T, H1, "type-wall-curtain"),
    wall("w-l1-e-glass", "L1", W_ALL, 0, W_ALL, 15 * FT, CW_T, H1, "type-wall-curtain"),
    wall("w-l1-e-solid", "L1", W_ALL, 15 * FT, W_ALL, D_ALL, EXT_T, H1, "type-wall-stucco"),
    wall("w-l1-n-east", "L1", W_MAIN, D_ALL, W_ALL, D_ALL, EXT_T, H1, "type-wall-stucco"),
    wall("w-l1-n-main", "L1", W_WEST, D_ALL, W_MAIN, D_ALL, EXT_T, H1, "type-wall-concrete"),
    wall("w-l1-n-west", "L1", 0, D_ALL, W_WEST, D_ALL, EXT_T, H1, "type-wall-concrete"),
    wall("w-l1-w", "L1", 0, 0, 0, D_ALL, EXT_T, H1, "type-wall-concrete"),
    {
      type: "create_element",
      elementId: "w-l1-core",
      levelId: "L1",
      kind: "wall",
      typeId: "type-wall-cmu",
      placement: { kind: "line", start: pt(W_WEST, 0), end: pt(W_WEST, D_ALL) },
      baseSurface: { to: "floor", elementId: "slab-l1-main", offsetMm: 0 },
      topSurface: { to: "structure", elementId: "slab-l2-main" },
      size: { thicknessMm: CORE_T },
    },
    wall("w-l1-wet", "L1", 0, Y_WET, W_WEST, Y_WET, WET_T, H1, "type-wall-wet"),
    wall("w-l1-studio-div", "L1", W_MAIN, 0, W_MAIN, D_ALL, INT_T, H1, "type-wall-interior"),
    wall("w-l1-print-w", "L1", 47 * FT, 20.5 * FT, 47 * FT, D_ALL, INT_T, H1, "type-wall-interior"),
    wall("w-l1-print-s", "L1", 47 * FT, 20.5 * FT, W_ALL, 20.5 * FT, INT_T, H1, "type-wall-interior"),
    { type: "set_wall_end_attachment", wallId: "w-l1-print-w", end: "start", target: { wallId: "w-l1-print-s", part: "start" } },
    // Real kernel construction phases for Phased E&SC + early site/demo review plans so temporary
    // clearing/grading/review elements appear ONLY on their proper phases and disappear on permanent
    // New Construction, Phase 2, Site, Grading, Utility, Landscape, and Photometric sheets.
    { type: "create_phase", phaseId: "phase-esc-1", name: "Site E&SC 1 — Clearing & Grading", after: "phase-existing" },
    { type: "create_phase", phaseId: "phase-esc-2", name: "Site E&SC 2 — Stabilization", after: "phase-esc-1" },
    // Isolated fixture for the Overlapping pick review plan. Hover the
    // crossing in Model view and press Tab to see both walls in turn.
    wall("pick-horizontal", "L1", 22000, 13000, 26000, 13000, 150, H1, "type-wall-interior"),
    wall("pick-vertical", "L1", 24000, 11000, 24000, 15000, 150, H1, "type-wall-interior"),
    { type: "set_element_phases", ids: ["pick-horizontal", "pick-vertical"], phaseCreated: "phase-existing", phaseDemolished: "phase-new" },
    // Isolated fixture for the Group assignment review plan. Phased as existing/demolished
    // before New Construction so the review plan (phase-esc-1 / pf-all) shows all three walls
    // while New Construction & Phase 2 3D views stay clean of temporary test walls.
    wall("group-review-eligible", "L1", 3900, 25800, 8200, 25800, 150, H1, "type-wall-interior"),
    wall("group-review-locked", "L1", 3900, 27400, 8200, 27400, 150, H1, "type-wall-interior"),
    wall("group-review-already", "L1", 3900, 29000, 8200, 29000, 150, H1, "type-wall-interior"),
    { type: "create_group", groupId: "bulk-review-target", name: "Review target" },
    { type: "create_group", groupId: "bulk-review-held", name: "Review held" },
    { type: "assign_elements_to_group", groupId: "bulk-review-target", ids: ["group-review-already"] },
    { type: "assign_elements_to_group", groupId: "bulk-review-held", ids: ["group-review-locked"] },
    { type: "set_element_phases", ids: ["group-review-eligible"], phaseCreated: "phase-existing", phaseDemolished: "phase-new" },
    { type: "set_element_phases", ids: ["group-review-locked", "group-review-already"], phaseCreated: "phase-esc-1", phaseDemolished: "phase-new" },
    { type: "lock_group", groupId: "bulk-review-held", locked: true },
    // Isolated fixture for the Wall gap review plan (demolished before New Construction so 3D campus stays clean).
    wall("wall-gap-south", "L1", 0, 17000, 6000, 17000, 150, H1, "type-wall-interior"),
    wall("wall-gap-east", "L1", 6000, 17000, 6000, 20750, 150, H1, "type-wall-interior"),
    wall("wall-gap-north", "L1", 6000, 21000, 0, 21000, 150, H1, "type-wall-interior"),
    wall("wall-gap-west", "L1", 0, 21000, 0, 17000, 150, H1, "type-wall-interior"),
    { type: "set_element_phases", ids: ["wall-gap-south", "wall-gap-east", "wall-gap-north", "wall-gap-west"], phaseCreated: "phase-existing", phaseDemolished: "phase-new" },
    // Isolated fixture for changing a wall's type (A-103, "Type swap"). Both
    // walls are drawn with the starter 4 7/8" partition; the second is then
    // retyped to the starter 8" CMU and takes its 7 5/8" thickness and name.
    ...(["type-swap-partition", "type-swap-cmu"] as const).map((elementId, i): Command => ({
      type: "create_element", elementId, levelId: "L1", kind: "wall", typeId: "architecture.type.interior_partition",
      placement: { kind: "line", start: pt(-22000, 17500 + i * 1500), end: pt(-18000, 17500 + i * 1500) }, size: { heightMm: H1 },
    })),
    { type: "set_element_type", elementIds: ["type-swap-cmu"], typeId: "architecture.type.exterior_cmu_8" },
    { type: "set_element_phases", ids: ["type-swap-partition", "type-swap-cmu"], phaseCreated: "phase-existing", phaseDemolished: "phase-new" },
    // Commercial toilet privacy partitions in Restroom 102
    wall("w-l1-stall-1", "L1", 5.75 * FT, Y_WET + 4 * IN, 5.75 * FT, 26.0 * FT, STALL_T, Math.round(6 * FT), "type-wall-stall"),
    wall("w-l1-stall-2", "L1", 9.25 * FT, Y_WET + 4 * IN, 9.25 * FT, 26.0 * FT, STALL_T, Math.round(6 * FT), "type-wall-stall"),

    // Structural Column Grids (1-4 East-West, A-C North-South)
    { type: "create_element", elementId: "grid-1", levelId: "L1", kind: "grid", label: "1", placement: { kind: "line", start: pt(0, -3.5 * FT), end: pt(0, D_ALL + 3.5 * FT) } },
    { type: "create_element", elementId: "grid-2", levelId: "L1", kind: "grid", label: "2", placement: { kind: "line", start: pt(W_WEST, -3.5 * FT), end: pt(W_WEST, D_ALL + 3.5 * FT) } },
    { type: "create_element", elementId: "grid-3", levelId: "L1", kind: "grid", label: "3", placement: { kind: "line", start: pt(W_MAIN, -3.5 * FT), end: pt(W_MAIN, D_ALL + 3.5 * FT) } },
    { type: "create_element", elementId: "grid-4", levelId: "L1", kind: "grid", label: "4", placement: { kind: "line", start: pt(W_ALL, -3.5 * FT), end: pt(W_ALL, D_ALL + 3.5 * FT) } },
    { type: "create_element", elementId: "grid-a", levelId: "L1", kind: "grid", label: "A", placement: { kind: "line", start: pt(-3.5 * FT, 0), end: pt(W_ALL + 3.5 * FT, 0) } },
    { type: "create_element", elementId: "grid-b", levelId: "L1", kind: "grid", label: "B", placement: { kind: "line", start: pt(-3.5 * FT, 14 * FT), end: pt(W_ALL + 3.5 * FT, 14 * FT) } },
    { type: "create_element", elementId: "grid-c", levelId: "L1", kind: "grid", label: "C", placement: { kind: "line", start: pt(-3.5 * FT, D_ALL), end: pt(W_ALL + 3.5 * FT, D_ALL) } },

    // =========================================================================
    // STRUCTURAL STEEL FRAME & CONCRETE PAD FOOTINGS
    // Exercises every @permitzip/bim-pack-structural capability:
    // - Level-tied columns (L1→L2 & L2→ROOF with topOffsetMm under deck/slab)
    // - Multi-story continuous column (col-l1-1, L1→ROOF, visible on both L1 & L2 plans)
    // - Fixed-height exterior balcony columns (size.heightMm under L2 south terrace)
    // - Rotated strong-axis wide-flange I-sections, cambered W18x35 girders, W16x26/W14x22 beams
    // - Full gravity load path (Roof + Floor decks + RTU-1 equipment weight → Beams → Columns → Pad Footings)
    // =========================================================================
    // Continuous 2-story interior column on Grid B (L1 → ROOF); East Studio stays column-free under the 22' clear-span roof girder G2-B4
    { type: "create_element", elementId: "col-l1-1", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(26 * FT, 14 * FT), rotationDeg: 90 }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C25B" } },
    // Level 1 Grid 1–4 × A–C steel columns (top tied to L2 underside)
    { type: "create_element", elementId: "col-l1-1a", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(0, 0) }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C1A" } },
    { type: "create_element", elementId: "col-l1-1b", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(0, 14 * FT), rotationDeg: 90 }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C1B" } },
    { type: "create_element", elementId: "col-l1-1c", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(0, D_ALL) }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C1C" } },
    { type: "create_element", elementId: "col-l1-2a", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(W_WEST, 0) }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C2A" } },
    { type: "create_element", elementId: "col-l1-2b", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(W_WEST, 14 * FT), rotationDeg: 90 }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C2B" } },
    { type: "create_element", elementId: "col-l1-2c", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(W_WEST, D_ALL) }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C2C" } },
    { type: "create_element", elementId: "col-l1-3a", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(W_MAIN, 0) }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C3A" } },
    { type: "create_element", elementId: "col-l1-3b", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(W_MAIN, 14 * FT), rotationDeg: 90 }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C3B" } },
    { type: "create_element", elementId: "col-l1-3c", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w10x33", material: "steel", placement: { kind: "point", position: pt(W_MAIN, D_ALL) }, size: { widthMm: 254, depthMm: 254 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C3C" } },
    { type: "create_element", elementId: "col-l1-4a", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_ALL, 0) }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C4A" } },
    { type: "create_element", elementId: "col-l1-4b", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_ALL, 14 * FT), rotationDeg: 90 }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C4B" } },
    { type: "create_element", elementId: "col-l1-4c", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_ALL, D_ALL) }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "L2", topOffsetMm: -Math.round(4 * IN), values: { mark: "C4C" } },
    // Explicit fixed-height exterior balcony columns supporting L2 South Terrace (11'-4" clear underside)
    { type: "create_element", elementId: "col-l1-2s", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_WEST, -4.5 * FT) }, size: { widthMm: 203, depthMm: 203, heightMm: H1 - Math.round(8 * IN) }, values: { mark: "C2S" } },
    { type: "create_element", elementId: "col-l1-3s", levelId: "L1", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_MAIN, -4.5 * FT) }, size: { widthMm: 203, depthMm: 203, heightMm: H1 - Math.round(8 * IN) }, values: { mark: "C3S" } },

    // Level 2 West Wing steel columns (spliced above L2 floor, top tied to ROOF underside)
    { type: "create_element", elementId: "col-l2-1a", levelId: "L2", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(0, 0) }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C1A-2" } },
    { type: "create_element", elementId: "col-l2-1b", levelId: "L2", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(0, 14 * FT), rotationDeg: 90 }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C1B-2" } },
    { type: "create_element", elementId: "col-l2-1c", levelId: "L2", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(0, D_ALL) }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C1C-2" } },
    { type: "create_element", elementId: "col-l2-2a", levelId: "L2", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_WEST, 0) }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C2A-2" } },
    { type: "create_element", elementId: "col-l2-2b", levelId: "L2", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_WEST, 14 * FT), rotationDeg: 90 }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C2B-2" } },
    { type: "create_element", elementId: "col-l2-2c", levelId: "L2", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_WEST, D_ALL) }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C2C-2" } },
    { type: "create_element", elementId: "col-l2-3a", levelId: "L2", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_MAIN, 0) }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C3A-2" } },
    { type: "create_element", elementId: "col-l2-3b", levelId: "L2", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_MAIN, 14 * FT), rotationDeg: 90 }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C3B-2" } },
    { type: "create_element", elementId: "col-l2-3c", levelId: "L2", kind: "column", classId: "struct.column_steel", typeId: "type-col-w8x31", material: "steel", placement: { kind: "point", position: pt(W_MAIN, D_ALL) }, size: { widthMm: 203, depthMm: 203 }, topLevelId: "ROOF", topOffsetMm: -Math.round(4 * IN), values: { mark: "C3C-2" } },

    { type: CREATE_COLUMN_HEAD_CONTACT, id: "c2b-head", columnId: "col-l2-2b", targetId: "deck-roof-west" } as unknown as Command,

    // Reinforced Concrete Pad Footings (one under every L1 column, top at -8" under ground slab)
    { type: "create_element", elementId: "ftg-1a", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-5x5", placement: { kind: "point", position: pt(0, 0) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: "F1A" } },
    { type: "create_element", elementId: "ftg-1b", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-5x5", placement: { kind: "point", position: pt(0, 14 * FT) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: "F1B" } },
    { type: "create_element", elementId: "ftg-1c", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-5x5", placement: { kind: "point", position: pt(0, D_ALL) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: "F1C" } },
    { type: "create_element", elementId: "ftg-2a", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-5x5", placement: { kind: "point", position: pt(W_WEST, 0) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: "F2A" } },
    { type: "create_element", elementId: "ftg-2b", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-6x6", placement: { kind: "point", position: pt(W_WEST, 14 * FT) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(6 * FT), depthMm: Math.round(6 * FT) }, values: { mark: "F2B" } },
    { type: "create_element", elementId: "ftg-2c", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-5x5", placement: { kind: "point", position: pt(W_WEST, D_ALL) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: "F2C" } },
    { type: "create_element", elementId: "ftg-25b", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-6x6", placement: { kind: "point", position: pt(26 * FT, 14 * FT) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(6 * FT), depthMm: Math.round(6 * FT) }, values: { mark: "F25B" } },
    { type: "create_element", elementId: "ftg-3a", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-5x5", placement: { kind: "point", position: pt(W_MAIN, 0) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: "F3A" } },
    { type: "create_element", elementId: "ftg-3b", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-6x6", placement: { kind: "point", position: pt(W_MAIN, 14 * FT) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(6 * FT), depthMm: Math.round(6 * FT) }, values: { mark: "F3B" } },
    { type: "create_element", elementId: "ftg-3c", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-5x5", placement: { kind: "point", position: pt(W_MAIN, D_ALL) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(5 * FT), depthMm: Math.round(5 * FT) }, values: { mark: "F3C" } },
    { type: "create_element", elementId: "ftg-4a", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-4x4", placement: { kind: "point", position: pt(W_ALL, 0) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(4 * FT), depthMm: Math.round(4 * FT) }, values: { mark: "F4A" } },
    { type: "create_element", elementId: "ftg-4b", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-4x4", placement: { kind: "point", position: pt(W_ALL, 14 * FT) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(4 * FT), depthMm: Math.round(4 * FT) }, values: { mark: "F4B" } },
    { type: "create_element", elementId: "ftg-4c", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-4x4", placement: { kind: "point", position: pt(W_ALL, D_ALL) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(4 * FT), depthMm: Math.round(4 * FT) }, values: { mark: "F4C" } },
    { type: "create_element", elementId: "ftg-2s", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-4x4", placement: { kind: "point", position: pt(W_WEST, -4.5 * FT) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(4 * FT), depthMm: Math.round(4 * FT) }, values: { mark: "F2S" } },
    { type: "create_element", elementId: "ftg-3s", levelId: "L1", kind: "component", category: "footing", classId: "struct.footing_pad", typeId: "type-ftg-4x4", placement: { kind: "point", position: pt(W_MAIN, -4.5 * FT) }, baseOffsetMm: -Math.round(8 * IN), size: { widthMm: Math.round(4 * FT), depthMm: Math.round(4 * FT) }, values: { mark: "F3S" } },

    // Level 2 Floor Framing & East Studio Roof Framing (top-of-steel at -4" embedded into composite deck)
    // E-W Primary Gravity Beams & Girders (receiving N-S one-way slab-l2-main, slab-l2-terrace & deck-roof-east + RTU-1)
    { type: "create_element", elementId: "bm-l2-a1", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w16x26", label: "W16x26", placement: { kind: "line", start: pt(0, 0), end: pt(W_WEST, 0) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "B2-A1" } },
    { type: "create_element", elementId: "bm-l2-a2", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w16x26", label: "W16x26", placement: { kind: "line", start: pt(W_WEST, 0), end: pt(W_MAIN, 0) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "B2-A2" } },
    { type: "create_element", elementId: "bm-l2-a3", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w18x35", label: "W18x35", placement: { kind: "line", start: pt(W_MAIN, 0), end: pt(W_ALL, 0) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "B2-A3" } },
    { type: "create_element", elementId: "bm-l2-b1", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w14x22", label: "W14x22", placement: { kind: "line", start: pt(0, 14 * FT), end: pt(W_WEST, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "G2-B1" } },
    { type: "create_element", elementId: "bm-l2-b2", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w16x26", label: "W16x26", placement: { kind: "line", start: pt(W_WEST, 14 * FT), end: pt(26 * FT, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "G2-B2" } },
    { type: "create_element", elementId: "bm-l2-b3", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w16x26", label: "W16x26", placement: { kind: "line", start: pt(26 * FT, 14 * FT), end: pt(W_MAIN, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "G2-B3" } },
    // 22' clear-span East Studio roof girder carrying deck-roof-east live load + RTU-1 equipment point load
    { type: "create_element", elementId: "bm-l2-b4", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w14x22", label: "W14x22", placement: { kind: "line", start: pt(W_MAIN, 14 * FT), end: pt(W_ALL, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "G2-B4" } },
    { type: "create_element", elementId: "bm-l2-c1", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w16x26", label: "W16x26", placement: { kind: "line", start: pt(0, D_ALL), end: pt(W_WEST, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "B2-C1" } },
    { type: "create_element", elementId: "bm-l2-c2", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w16x26", label: "W16x26", placement: { kind: "line", start: pt(W_WEST, D_ALL), end: pt(W_MAIN, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "B2-C2" } },
    { type: "create_element", elementId: "bm-l2-c3", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w16x26", label: "W16x26", placement: { kind: "line", start: pt(W_MAIN, D_ALL), end: pt(W_ALL, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "B2-C3" } },
    // South Balcony Framing + N-S Tie/Collector Beams at Level 2
    { type: "create_element", elementId: "bm-l2-s1", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w14x22", label: "W14x22", placement: { kind: "line", start: pt(W_WEST, -4.5 * FT), end: pt(W_MAIN, -4.5 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "B2-S1" } },
    { type: "create_element", elementId: "bm-l2-1s", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(0, 0), end: pt(0, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-1S" } },
    { type: "create_element", elementId: "bm-l2-1n", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(0, 14 * FT), end: pt(0, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-1N" } },
    { type: "create_element", elementId: "bm-l2-2s", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_WEST, 0), end: pt(W_WEST, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-2S" } },
    { type: "create_element", elementId: "bm-l2-2n", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_WEST, 14 * FT), end: pt(W_WEST, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-2N" } },
    { type: "create_element", elementId: "bm-l2-3s", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_MAIN, 0), end: pt(W_MAIN, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-3S" } },
    { type: "create_element", elementId: "bm-l2-3n", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_MAIN, 14 * FT), end: pt(W_MAIN, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-3N" } },
    { type: "create_element", elementId: "bm-l2-4s", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_ALL, 0), end: pt(W_ALL, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-4S" } },
    { type: "create_element", elementId: "bm-l2-4n", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_ALL, 14 * FT), end: pt(W_ALL, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-4N" } },
    { type: "create_element", elementId: "bm-l2-bal-w", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w8x10", label: "W8x10", placement: { kind: "line", start: pt(W_WEST, -4.5 * FT), end: pt(W_WEST, 0) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-BW" } },
    { type: "create_element", elementId: "bm-l2-bal-e", levelId: "L2", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w8x10", label: "W8x10", placement: { kind: "line", start: pt(W_MAIN, -4.5 * FT), end: pt(W_MAIN, 0) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "T2-BE" } },

    // Roof Level West Wing Framing (supporting deck-roof-west)
    { type: "create_element", elementId: "bm-rf-a1", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w14x22", label: "W14x22", placement: { kind: "line", start: pt(0, 0), end: pt(W_WEST, 0) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "BR-A1" } },
    { type: "create_element", elementId: "bm-rf-a2", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w14x22", label: "W14x22", placement: { kind: "line", start: pt(W_WEST, 0), end: pt(W_MAIN, 0) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "BR-A2" } },
    { type: "create_element", elementId: "bm-rf-b1", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w16x26", label: "W16x26", placement: { kind: "line", start: pt(0, 14 * FT), end: pt(W_WEST, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "GR-B1" } },
    { type: "create_element", elementId: "bm-rf-b2", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w14x22", label: "W14x22", placement: { kind: "line", start: pt(W_WEST, 14 * FT), end: pt(26 * FT, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "GR-B2" } },
    { type: "create_element", elementId: "bm-rf-b3", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w14x22", label: "W14x22", placement: { kind: "line", start: pt(26 * FT, 14 * FT), end: pt(W_MAIN, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "GR-B3" } },
    { type: "create_element", elementId: "bm-rf-c1", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w14x22", label: "W14x22", placement: { kind: "line", start: pt(0, D_ALL), end: pt(W_WEST, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "BR-C1" } },
    { type: "create_element", elementId: "bm-rf-c2", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w14x22", label: "W14x22", placement: { kind: "line", start: pt(W_WEST, D_ALL), end: pt(W_MAIN, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "BR-C2" } },
    { type: "create_element", elementId: "bm-rf-1s", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(0, 0), end: pt(0, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "TR-1S" } },
    { type: "create_element", elementId: "bm-rf-1n", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(0, 14 * FT), end: pt(0, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "TR-1N" } },
    { type: "create_element", elementId: "bm-rf-2s", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_WEST, 0), end: pt(W_WEST, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "TR-2S" } },
    { type: "create_element", elementId: "bm-rf-2n", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_WEST, 14 * FT), end: pt(W_WEST, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "TR-2N" } },
    { type: "create_element", elementId: "bm-rf-3s", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_MAIN, 0), end: pt(W_MAIN, 14 * FT) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "TR-3S" } },
    { type: "create_element", elementId: "bm-rf-3n", levelId: "ROOF", kind: "beam", classId: "struct.beam_steel", typeId: "type-bm-w12x26", label: "W12x26", placement: { kind: "line", start: pt(W_MAIN, 14 * FT), end: pt(W_MAIN, D_ALL) }, baseOffsetMm: -Math.round(4 * IN), values: { mark: "TR-3N" } },

    // Level 1 Doors & Windows (ASHRAE 90.1-2019 CZ 4A thermal properties authored on exterior openings)
    ...opening("d-101", "L1", "w-l1-s-west", "door", 9 * FT, 6 * FT, 7.5 * FT, "D101", { "architecture.door_operation": "DOUBLE_DOOR_SINGLE_SWING", "host.side": -1, "architecture.thermal_transmittance": 2.95, "architecture.shgc": 0.34 }),
      ...opening("d-102", "L1", "w-l1-core", "door", 6 * FT, 3 * FT, 7 * FT, "D102", {
        "architecture.glazed_leaf": true, "architecture.door_operation": "SINGLE_SWING_LEFT", "architecture.door_handing": "LHR", "host.side": -1,
        [GLAZING_DIVIDERS_KEY]: encodeGlazingDividers({ horizontal: [0.4], vertical: [0.5] }, Math.round(3 * FT), Math.round(7 * FT), unitSystemOf(m)),
      }),
    ...opening("d-103", "L1", "w-l1-core", "door", 25 * FT, 3 * FT, 7 * FT, "D103", { "architecture.door_operation": "SINGLE_SWING_LEFT", "host.side": -1 }),
    ...opening("d-104", "L1", "w-l1-studio-div", "door", 10.5 * FT, 3.5 * FT, 8 * FT, "D104", { "architecture.door_operation": "SINGLE_SWING_RIGHT", "host.side": -1 }),
    ...opening("d-105", "L1", "w-l1-n-main", "door", 1.8 * FT, 3.0 * FT, 8 * FT, "D105", { "architecture.door_operation": "SINGLE_SWING_LEFT", "host.side": 1, "architecture.thermal_transmittance": 1.98 }),
    // The way in: a glazed door in the entry storefront, centered under the balcony.
    ...opening("d-107", "L1", "w-l1-s-main", "door", 8 * FT, 3.5 * FT, 8 * FT, "D107", { "architecture.glazed_leaf": true, "architecture.door_operation": "SINGLE_SWING_LEFT", "host.side": -1, "architecture.thermal_transmittance": 2.95, "architecture.shgc": 0.34 }),
    ...opening("d-106", "L1", "w-l1-print-s", "door", 4.5 * FT, 3 * FT, 7 * FT, "D106", { "architecture.door_operation": "SINGLE_SWING_LEFT", "host.side": 1 }),
    // W101 uses the same grouped width that A-103 prints in metric (5 ft).
    // Sills go under opening.sill_mm, the key the hole, 3D, energy and daylight all read. The restroom windows
    // (W101, W102, W204) sit at 5'-6": their 3 ft glass heads out at 8'-6", under the 9'-0" restroom ceiling.
    ...opening("win-101", "L1", "w-l1-w", "window", 24.5 * FT, to(parseQuantity("1 524 mm", "length", PROFILE_METRIC_MM), "mm"), 3 * FT, "W101", { "architecture.window_partitioning": "DOUBLE_PANEL_VERTICAL", [OPENING_SILL_KEY]: Math.round(5.5 * FT), "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 }),
    ...opening("win-102", "L1", "w-l1-n-west", "window", 9 * FT, 6 * FT, 3 * FT, "W102", { "architecture.window_partitioning": "DOUBLE_PANEL_VERTICAL", [OPENING_SILL_KEY]: Math.round(5.5 * FT), "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 }),
    ...opening("win-103", "L1", "w-l1-n-east", "window", 5.5 * FT, 8 * FT, 6 * FT, "W103", { "architecture.window_partitioning": "TRIPLE_PANEL_VERTICAL", [OPENING_SILL_KEY]: Math.round(2.5 * FT), "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 }),
    ...opening("win-104", "L1", "w-l1-e-solid", "window", 4 * FT, 4.5 * FT, 6.5 * FT, "W104", { "architecture.window_partitioning": "SINGLE_PANEL", [OPENING_SILL_KEY]: Math.round(2.5 * FT), "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 }),

    // Level 1 Ceilings (9'-6" real-scale 2'×4' ACT Cloud in Studio 104 + 9'-6" GWB Soffit in Reception/Break 103 + 9'-0" GWB in Restroom 102)
    // Leaves a generous 1'-10" clear commercial MEP plenum (9'-6" to 11'-4") for ductwork & flex drops!
    // Explicit 2'×4' (1219.2 × 609.6 mm) ACT grid aligned to (36', 2') so every 2×4 troffer and 2×2 diffuser drops dead-center in real tiles.
    {
      type: "create_ceiling",
      ceilings: [
        {
          ceilingId: "clg-l1-studio",
          levelId: "L1",
          heightMm: Math.round(9.5 * FT),
          // Its own thickness, up from the 9'-6" underside: a 3/4" tile resting in a 1-1/2" grid.
          thicknessMm: Math.round(1.5 * IN * 10) / 10,
          form: "cloud",
          outline: [pt(36.0 * FT, 2.0 * FT), pt(54.0 * FT, 2.0 * FT), pt(54.0 * FT, 20.0 * FT), pt(36.0 * FT, 20.0 * FT)],
          grid: { spacingXMm: TILE_4FT_MM, spacingYMm: TILE_2FT_MM, origin: pt(36.0 * FT, 2.0 * FT), rotationDeg: 0 },
        },
        {
          ceilingId: "clg-l1-reception", levelId: "L1", heightMm: Math.round(9.5 * FT), form: "soffit",
          outline: [pt(W_WEST + 4 * IN, 13.5 * FT), pt(26.5 * FT, 13.5 * FT), pt(26.5 * FT, 19.8 * FT), pt(W_WEST + 4 * IN, 19.8 * FT)],
          // A-104, F1-6 and F1-7. The 7⅛ in openings fit inside the 7½ in downlight trim.
          holes: [20.5, 26].map((x) => Array.from({ length: 32 }, (_, i) => {
            const angle = i * Math.PI / 16, radius = 7.125 * IN / 2;
            return pt(x * FT + radius * Math.cos(angle), 17.5 * FT + radius * Math.sin(angle));
          })),
        },
        // One 5/8" gypsum board, thinner than the usual 20 mm; the Reception soffit keeps the usual thickness.
        // A-104 marks the exposed service room. Its overhead runs stay visible in 3D.
        { ceilingId: "clg-l1-service-open", levelId: "L1", heightMm: H1 - 4 * IN, form: "open_to_structure", outline: [pt(6 * IN, 6 * IN), pt(W_WEST - 4 * IN, 6 * IN), pt(W_WEST - 4 * IN, Y_WET - 4 * IN), pt(6 * IN, Y_WET - 4 * IN)] },
        { ceilingId: "clg-l1-restroom", levelId: "L1", heightMm: Math.round(9.0 * FT), thicknessMm: Math.round((5 / 8) * IN * 10) / 10, form: "flat", outline: [pt(6 * IN, Y_WET + 4 * IN), pt(W_WEST - 4 * IN, Y_WET + 4 * IN), pt(W_WEST - 4 * IN, D_ALL - 6 * IN), pt(6 * IN, D_ALL - 6 * IN)] },
      ],
    },
    { type: "set_element_values", elementIds: ["clg-l1-studio"], values: { "material.id": "architecture.act_ceiling" } },
    { type: "set_element_values", elementIds: ["clg-l1-reception", "clg-l1-restroom"], values: { "material.id": "architecture.gypsum_partition" } },

    // Code-Compliant 180° U-Turn Oak Stair (L1 0'-0" → L2 12'-0": 22 risers @ 6.55", 10+10 treads @ 11.02", 3'-0" width & mid-landing; climbs North along East wall, turns Left onto NE mid-landing, and arrives heading South onto the wide-open L2 Loft at y = 15.2' with 15' clear ahead & 8'-6" gallery to West!)
    {
      type: "create_element",
      kind: "architecture.stair",
      elementId: "stair-main",
      levelId: "L1",
      // The first layout misses the opening by 100 mm. Align the saved stair below.
      placement: { kind: "line", start: pt(31.8 * FT, 15.2 * FT + 100), end: pt(31.8 * FT, 24.386 * FT + 100) },
      size: { widthMm: Math.round(3.0 * FT) },
      values: {
        "architecture.arrival_slab": "slab-l2-main",
        "architecture.stair_form": "u_shape",
        "architecture.stair_turn": "left",
        "architecture.risers": 22,
        "architecture.landing_depth_mm": Math.round(3.0 * FT),
        "architecture.well_gap_mm": Math.round(0.5 * FT),
        "material.id": "architecture.wood_oak",
      },
    },
    {
      type: "set_element_placement",
      elementId: "stair-main",
      placement: {
        kind: "line", levelId: "L1",
        start: pt(31.8 * FT, 15.2 * FT), end: pt(31.8 * FT, 24.386 * FT),
        startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom",
      },
    },

    // Architectural Roofs:
    // 1. East Studio flat concrete roof deck at L2 (12'-0", thickness 8" -> underside at 11'-4" — CLEAR above 10'-8" ductwork!)
    // 2. West Upper Wing standing-seam metal shed roof at ROOF (22'-0")
    {
      type: "create_element",
      kind: "architecture.roof",
      elementId: "roof-east-flat",
      levelId: "L2",
      typeId: "type-roof-flat-concrete",
      placement: { kind: "area", outline: [pt(W_MAIN, 0), pt(W_ALL, 0), pt(W_ALL, D_ALL), pt(W_MAIN, D_ALL)] },
      size: { thicknessMm: Math.round(8 * IN) },
      values: { "architecture.assembly_name": 'Flat Concrete Roof Deck — Polyiso (R-31)', "architecture.roof_form": "flat", "material.id": "architecture.concrete_slab", "architecture.thermal_transmittance": 0.18, "architecture.r_value": 5.38 },
    },
    {
      type: "create_element",
      kind: "architecture.roof",
      elementId: "roof-west-shed",
      levelId: "ROOF",
      typeId: "type-roof-standing-seam",
      placement: { kind: "area", outline: [pt(-2.5 * FT, -2.5 * FT), pt(W_MAIN + 2.5 * FT, -2.5 * FT), pt(W_MAIN + 2.5 * FT, D_ALL + 2.5 * FT), pt(-2.5 * FT, D_ALL + 2.5 * FT)] },
      size: { thicknessMm: Math.round(10 * IN) },
      values: { "architecture.assembly_name": 'Standing-Seam Metal Shed Roof — Polyiso (R-33)', "architecture.roof_form": "shed", "architecture.slope_rise": 2.0 / 12, "architecture.slope_direction_deg": 90, "material.layer_set": "architecture.roof_standing_seam_r30", "material.id": "architecture.standing_seam_metal", "architecture.thermal_transmittance": 0.17, "architecture.r_value": 5.71 },
    },

    // A-201 east-west section through one bay between the existing W12×26 roof beams.
    {
      type: "create_element", kind: "architecture.rafter_insulation", elementId: "east-bay-insulation", levelId: "L2",
      placement: { kind: "area", outline: [{ x: bayLeft, y: 400 }, { x: bayRight, y: 400 }, { x: bayRight, y: 3800 }, { x: bayLeft, y: 3800 }] },
      values: { "architecture.roof_id": "roof-east-flat", "architecture.rafter_a": "bm-l2-3s", "architecture.rafter_b": "bm-l2-4s",
        "architecture.insulation_thickness_mm": 160, "material.id": "architecture.batt_insulation" },
    },

    // Level 2 Walls (main volume attached to sloped roof + East Studio 3'-0" parapet walls screening RTU-1 + Balcony glass guardrail!)
    wall("w-l2-s-west", "L2", 0, 0, W_WEST, 0, EXT_T, H2, "type-wall-stucco"),
    wall("w-l2-s-cedar", "L2", W_WEST, 0, W_MAIN, 0, EXT_T, H2, "type-wall-cedar"),
    wall("w-l2-e", "L2", W_MAIN, 0, W_MAIN, D_ALL, EXT_T, H2, "type-wall-cedar"),
    wall("w-l2-n", "L2", 0, D_ALL, W_MAIN, D_ALL, EXT_T, H2, "type-wall-stucco"),
    wall("w-l2-w", "L2", 0, 0, 0, D_ALL, EXT_T, H2, "type-wall-charcoal"),
    wall("w-l2-core", "L2", W_WEST, 0, W_WEST, D_ALL, INT_T, H2, "type-wall-interior"),
    wall("w-l2-wet", "L2", 0, Y_WET, W_WEST, Y_WET, WET_T, H2, "type-wall-wet"),
    wall("w-l2-stall-1", "L2", 5.75 * FT, Y_WET + 4 * IN, 5.75 * FT, 26.0 * FT, STALL_T, Math.round(6 * FT), "type-wall-stall"),
    wall("w-l2-stall-2", "L2", 9.25 * FT, Y_WET + 4 * IN, 9.25 * FT, 26.0 * FT, STALL_T, Math.round(6 * FT), "type-wall-stall"),
    // East Studio Parapet Walls (3'-0" tall, screening RTU-1 from street level!)
    wall("w-l2-para-s", "L2", W_MAIN, 0, W_ALL, 0, EXT_T, PARAPET_H, "type-wall-concrete"),
    wall("w-l2-para-e", "L2", W_ALL, 0, W_ALL, D_ALL, EXT_T, PARAPET_H, "type-wall-concrete"),
    wall("w-l2-para-n", "L2", W_MAIN, D_ALL, W_ALL, D_ALL, EXT_T, PARAPET_H, "type-wall-concrete"),
    // L2 South Balcony 42" Architectural Glass Guardrail (first-class `architecture.railing` → `IfcRailing`, continuous U-polyline).
    // Drawn the older way, a line and its path as text, which still loads: a path of a few points fits in the value.
    {
      type: "create_element",
      elementId: "rail-l2-balcony",
      levelId: "L2",
      kind: "architecture.railing",
      placement: { kind: "line", start: pt(W_WEST, 0), end: pt(W_MAIN, 0) },
      size: { heightMm: GUARD_H },
      values: {
        "architecture.railing_style": "glass",
        "architecture.railing_height_mm": GUARD_H,
        "architecture.post_spacing_mm": Math.round(5 * FT),
        "architecture.railing_path": [pt(W_WEST, 0), pt(W_WEST, -4.8 * FT), pt(W_MAIN, -4.8 * FT), pt(W_MAIN, 0)].map((p) => `${p.x},${p.y}`).join(";"),
        "material.id": "architecture.aluminum_frame",
      },
    },
    // L2 Stairwell Opening 42" Architectural Glass Guardrails (West edge + South edge over Flight 1; leaves Flight 2 arrival 26.7'..29.8' open)
    {
      type: "create_element",
      elementId: "rail-l2-stair-w",
      levelId: "L2",
      kind: "architecture.railing",
      placement: { kind: "line", start: pt(26.7 * FT, 15.2 * FT), end: pt(26.7 * FT, 27.4 * FT) },
      size: { heightMm: GUARD_H },
      values: {
        "architecture.railing_style": "glass",
        "architecture.railing_height_mm": GUARD_H,
        "architecture.post_spacing_mm": Math.round(4.5 * FT),
        "material.id": "architecture.aluminum_frame",
      },
    },
    {
      type: "create_element",
      elementId: "rail-l2-stair-s",
      levelId: "L2",
      kind: "architecture.railing",
      placement: { kind: "line", start: pt(29.8 * FT, 15.2 * FT), end: pt(33.5 * FT, 15.2 * FT) },
      size: { heightMm: GUARD_H },
      values: {
        "architecture.railing_style": "glass",
        "architecture.railing_height_mm": GUARD_H,
        "architecture.post_spacing_mm": Math.round(4 * FT),
        "material.id": "architecture.aluminum_frame",
      },
    },

    // Level 2 Doors & Windows (ASHRAE 90.1-2019 CZ 4A thermal properties authored on exterior openings)
    // D201 is a pocket door (idea bank #394). Its leaf slides north into a pocket in the core wall, clear of R-201 and the wet-wall tee; A-102 draws the pocket dashed and A-103's door schedule reads "Pocket, sliding to right".
    // Leafless opening to the floor at 3 ft, before the receptacle at 6 ft and D201 at 8.75 ft. Keep the pocket south of column C2B-2 at 14 ft.
    { type: "create_hosted", elementId: "co-201", kind: "opening", openingType: "cased_opening", hostId: "w-l2-core", s: Math.round(3 * FT), side: 1, size: { widthMm: Math.round(3 * FT), heightMm: Math.round(7 * FT) }, mark: "CO201", values: { [OPENING_SILL_KEY]: 0 } },
    ...opening("d-201", "L2", "w-l2-core", "door", 8.75 * FT, 3 * FT, 7 * FT, "D201", { "architecture.door_operation": "SLIDING_TO_RIGHT", "architecture.door_pocket": true, "host.side": -1 }),
    ...opening("d-202", "L2", "w-l2-s-cedar", "door", 8 * FT, 7 * FT, 8 * FT, "D202", { "architecture.door_operation": "SLIDING_TO_RIGHT", "host.side": -1, "architecture.thermal_transmittance": 2.04, "architecture.shgc": 0.34 }),
    ...opening("d-203", "L2", "w-l2-core", "door", 25 * FT, 3 * FT, 7 * FT, "D203", { "architecture.door_operation": "SINGLE_SWING_LEFT", "host.side": -1 }),
    ...opening("win-201", "L2", "w-l2-s-west", "window", 9 * FT, 8 * FT, 5.5 * FT, "W201", { "architecture.window_partitioning": "TRIPLE_PANEL_VERTICAL", [OPENING_SILL_KEY]: Math.round(2.5 * FT), "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 }),
    ...opening("win-202", "L2", "w-l2-e", "window", 10 * FT, 8 * FT, 5.5 * FT, "W202", { "architecture.window_partitioning": "TRIPLE_PANEL_VERTICAL", [OPENING_SILL_KEY]: Math.round(2.5 * FT), "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 }),
    ...opening("win-203", "L2", "w-l2-w", "window", 10 * FT, 8 * FT, 5.5 * FT, "W203", { "architecture.window_partitioning": "TRIPLE_PANEL_VERTICAL", [OPENING_SILL_KEY]: Math.round(2.5 * FT), "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 }),
    ...opening("win-204", "L2", "w-l2-n", "window", 9 * FT, 6 * FT, 3 * FT, "W204", { "architecture.window_partitioning": "DOUBLE_PANEL_VERTICAL", [OPENING_SILL_KEY]: Math.round(5.5 * FT), "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 }),
    // The parapet would hold water on the east roof if RD-1 clogs: an overflow scupper 2 in. above the roofing.
    { type: "create_hosted", elementId: "scup-1", kind: "opening", openingType: "opening", hostId: "w-l2-para-n", s: Math.round(11 * FT), side: 1, size: { widthMm: Math.round(12 * IN), heightMm: Math.round(4 * IN) }, mark: "OFS-1", values: { [OPENING_SILL_KEY]: Math.round(10 * IN) } },

    // Program Spaces (L1 + L2) — pinned built-in space uses + typed overrides to exercise
    // both typed occupancy and use-default density in `{occupants}` space tags & schedules.
    {
      type: "create_space",
      spaces: (() => {
        const { catalog } = spaceUseCatalog();
        const targets = spaceUseRateTargets();
        const useOf = (useId: string) => {
          const row = catalog.get(useId);
          if (!row) throw new Error(`Missing built-in space use ${useId}`);
          const pinned = pinSpaceUse(catalog.libraryId, row, targets);
          if (typeof pinned === "string") throw new Error(pinned);
          return pinnedUseForCommand(pinned);
        };
        return [
          { spaceId: "sp-101", levelId: "L1", number: "101", name: "MEP / ELECTRICAL", use: useOf("storage"), ceilingHeightMm: 2743, outline: [pt(0, 0), pt(W_WEST, 0), pt(W_WEST, Y_WET), pt(0, Y_WET)] },
          { spaceId: "sp-102", levelId: "L1", number: "102", name: "RESTROOM", use: useOf("toilet_public"), ceilingHeightMm: 2743, outline: [pt(0, Y_WET), pt(W_WEST, Y_WET), pt(W_WEST, D_ALL), pt(0, D_ALL)] },
          { spaceId: "sp-103", levelId: "L1", number: "103", name: "RECEPTION & BREAK", use: useOf("office_space"), ceilingHeightMm: 2743, outline: [pt(W_WEST, 0), pt(W_MAIN, 0), pt(W_MAIN, D_ALL), pt(W_WEST, D_ALL)] },
          { spaceId: "sp-104", levelId: "L1", number: "104", name: "DESIGN STUDIO", use: useOf("office_space"), occupants: 12, ceilingHeightMm: 3353, outline: [pt(W_MAIN, 0), pt(W_ALL, 0), pt(W_ALL, 20.5 * FT), pt(47 * FT, 20.5 * FT), pt(47 * FT, D_ALL), pt(W_MAIN, D_ALL)] },
          { spaceId: "sp-105", levelId: "L1", number: "105", name: "PRINT / PLOTTER", use: useOf("office_space"), ceilingHeightMm: 2743, outline: [pt(47 * FT, 20.5 * FT), pt(W_ALL, 20.5 * FT), pt(W_ALL, D_ALL), pt(47 * FT, D_ALL)] },
          { spaceId: "sp-201", levelId: "L2", number: "201", name: "CONFERENCE", use: useOf("conference_meeting"), ceilingHeightMm: 2743, outline: [pt(0, 0), pt(W_WEST, 0), pt(W_WEST, Y_WET), pt(0, Y_WET)] },
          { spaceId: "sp-202", levelId: "L2", number: "202", name: "RESTROOM", use: useOf("toilet_public"), ceilingHeightMm: 2743, outline: [pt(0, Y_WET), pt(W_WEST, Y_WET), pt(W_WEST, D_ALL), pt(0, D_ALL)] },
          { spaceId: "sp-203", levelId: "L2", number: "203", name: "MEZZANINE LOFT", use: useOf("office_space"), ceilingHeightMm: 2743, outline: [pt(W_WEST, 0), pt(W_MAIN, 0), pt(W_MAIN, D_ALL), pt(W_WEST, D_ALL)] },
          { spaceId: "sp-204", levelId: "L2", number: "204", name: "BALCONY TERRACE", occupants: 6, ceilingHeightMm: 2743, outline: [pt(W_WEST, -5.0 * FT), pt(W_MAIN, -5.0 * FT), pt(W_MAIN, 0), pt(W_WEST, 0)] },
        ];
      })(),
    },
    // Architect's rooms (no stated ceiling height). IFC export (#61) sweeps each to a body:
    // Stair 1 on L1 rises 12'-0" to L2 ("Level to level"; the L1 ceiling datum isn't a storey);
    // Roof Mechanical has no storey above, so it gets 9'-0" for display only and an export warning.
    // Its duct shaft stays open, so the room's net area comes back on import. Sheets A-101 and A-106.
    { type: "add_architecture", levelId: "L1", walls: [], openings: [], casework: [], rooms: [{ roomId: "rm-stair-1", number: "S1", name: "Stair 1", outline: stairwellHole }] },
    { type: "add_architecture", levelId: "ROOF", walls: [], openings: [], casework: [], rooms: [{ roomId: "rm-roof-mech", number: "R1", name: "Roof Mechanical", outline: [pt(4 * FT, 6 * FT), pt(14 * FT, 6 * FT), pt(14 * FT, 14 * FT), pt(4 * FT, 14 * FT)] }] },
    {
      type: "set_element_placement",
      elementId: "rm-roof-mech",
      placement: {
        kind: "area",
        levelId: "ROOF",
        outline: [pt(4 * FT, 6 * FT), pt(14 * FT, 6 * FT), pt(14 * FT, 14 * FT), pt(4 * FT, 14 * FT)],
        holes: [[pt(8 * FT, 9 * FT), pt(10 * FT, 9 * FT), pt(10 * FT, 11 * FT), pt(8 * FT, 11 * FT)]],
        offsetMm: 0,
        vertical: "bottom",
      },
    },
    // Authored ASHRAE 90.1-2019 / 183 space load basis assumptions (wired identically into EnergyPlus 26.1 epJSON, Sheet M-303 & editable Space Thermal Loads Schedule)
    { type: "set_element_values", elementIds: ["sp-102", "sp-202"], values: { "mechanical.lighting_w_per_m2": 6.8, "mechanical.plug_load_w_per_m2": 1.1, "mechanical.infiltration_ach": 0.3 } },
    { type: "set_element_values", elementIds: ["sp-103"], values: { "mechanical.lighting_w_per_m2": 8.5, "mechanical.plug_load_w_per_m2": 10.8, "mechanical.infiltration_ach": 0.4 } },
    { type: "set_element_values", elementIds: ["sp-104"], values: { "mechanical.lighting_w_per_m2": 8.5, "mechanical.plug_load_w_per_m2": 12.9, "mechanical.infiltration_ach": 0.35 } },
    { type: "set_element_values", elementIds: ["sp-105"], values: { "mechanical.lighting_w_per_m2": 7.0, "mechanical.plug_load_w_per_m2": 26.9, "mechanical.infiltration_ach": 0.3 } },
    { type: "set_element_values", elementIds: ["sp-201"], values: { "mechanical.lighting_w_per_m2": 9.7, "mechanical.plug_load_w_per_m2": 5.4, "mechanical.infiltration_ach": 0.3 } },
    { type: "set_element_values", elementIds: ["sp-203"], values: { "mechanical.lighting_w_per_m2": 8.5, "mechanical.plug_load_w_per_m2": 10.8, "mechanical.infiltration_ach": 0.35 } },
  ]);

  // Sheet M-303: the conference room states what its people do and how its lights hang, and the electrical room's lights go off at night.
  m = runCmds(m, [
    { type: "set_element_values", elementIds: ["sp-201"], values: { "mechanical.people_activity": "seated_quiet", "mechanical.light_mounting": "pendant" } },
    { type: "set_element_values", elementIds: ["sp-101"], values: { "mechanical.lighting_schedule": "occ_showcase_office" } },
  ]);

  // Attach Level 2 main-volume walls tightly up to the sloped standing-seam roof underside
  const l2Attach: Record<string, [Vec2, Vec2]> = {
    "w-l2-s-west": [pt(0, 0), pt(W_WEST, 0)],
    "w-l2-s-cedar": [pt(W_WEST, 0), pt(W_MAIN, 0)],
    "w-l2-e": [pt(W_MAIN, 0), pt(W_MAIN, D_ALL)],
    "w-l2-n": [pt(0, D_ALL), pt(W_MAIN, D_ALL)],
    "w-l2-w": [pt(0, 0), pt(0, D_ALL)],
    "w-l2-core": [pt(W_WEST, 0), pt(W_WEST, D_ALL)],
    "w-l2-wet": [pt(0, Y_WET), pt(W_WEST, Y_WET)],
  };
  m = runCmds(
    m,
    Object.entries(l2Attach).map(([elementId, [start, end]]) => ({
      type: "set_element_placement" as const,
      elementId,
      placement: {
        kind: "line" as const,
        levelId: "L2",
        start,
        end,
        startOffsetMm: 0,
        endOffsetMm: 0,
        lateral: "center" as const,
        vertical: "bottom" as const,
        topSurface: { to: "roof" as const, elementId: "roof-west-shed" },
      },
    })),
  );

  // =========================================================================
  // 2. REGISTER PART TYPES (Cut-Sheet Custom Parts + Built-In Electrical / HVAC / Plumbing)
  // =========================================================================
  const rgRaw = mustBuiltin("builtin:return-grille-24@1");
  const rg = { ...rgRaw, definition: { ...rgRaw.definition, typeMark: "RG-1" } };
  const egRaw = mustBuiltin("builtin:exhaust-grille-12@1");
  const eg = { ...egRaw, definition: { ...egRaw.definition, typeMark: "EG-1" } };
  const swb = mustBuiltin("builtin:switchboard-800-480@3");
  // E-101: retain HP-1's scheduled feeder and model two rows of spare conduit entries.
  // Use a local type so the library dimensions and all other users of the original stay unchanged.
  const hpBase = mustBuiltin("builtin:panelboard-225-480@3");
  const hpnl = {
    ...hpBase, id: "showcase.hp1.entries",
    definition: {
      ...hpBase.definition, typeName: hpBase.definition.typeName + " · 24 spare entries",
      connectors: [...hpBase.definition.connectors], geometry: [...hpBase.definition.geometry],
    },
  };
  for (let i = 0; i < 24; i++) {
    const x = (i % 12 - 5.5) * 38;
    const y = i < 12 ? 42 : 104;
    hpnl.definition.geometry.push({
      kind: "cylinder", axis: "z", center: [x, y, { param: "height", add: -3 }], height: 10, radius: 13,
    });
    hpnl.definition.connectors.push({
      id: "entry" + (i + 1), label: "Spare entry " + (i + 1), domain: "electrical", systemKind: "power",
      position: [x, y, { param: "height", add: 2 }], direction: [0, 0, 1],
      role: "passthrough", openAsDesigned: true, shape: "round", diameter: 19.05,
    });
  }
  const xfmr = mustBuiltin("builtin:transformer-75kva@1");
  const lpnl = mustBuiltin("builtin:panelboard-225@1");
  const discFused = mustBuiltin("builtin:disconnect-fused-100-480@1");
  const discNf30 = mustBuiltin("builtin:disconnect-nf-30-480@1");
  // E-201 compares an enclosed breaker at SD-1(E) with the fused switch at SD-2(D).
  const discBreaker: PartTypeDefinition = {
    ...discNf30.definition,
    familyName: "Disconnect, enclosed circuit breaker",
    typeName: "100A 480V 3P, NEMA 3R",
    typeParams: [...discNf30.definition.typeParams, { name: "mains", kind: "text", label: "Mains" }],
    typeValues: { ...discNf30.definition.typeValues, bus_rating: 100, mains: "100A MCB" },
  };
  const rec = mustBuiltin("builtin:duplex-receptacle@1");
  // A standalone IFC cut detail to the west of the building on E-101.
  const studioMin = pt(-7 * FT, 17 * FT);
  const studioMax = pt(studioMin.x + INT_T, 24 * FT);
  const studioWalls = extractLinkedWalls([{ modelId: "showcase-architecture", label: "Studio IFC", elements: [{
    globalId: "7YvctVUKr0kugbFTf53O9L", name: "Studio divider", ifcClass: "IFCWALL", kind: "wall",
    box: [studioMin.x, studioMin.y, 0, studioMax.x, studioMax.y, H1],
  }] }]);
  const studioDevice = pt(studioMin.x - FT, 20.5 * FT);
  const studioSnap = snapToLinkedWallFace(studioDevice, studioWalls);
  if (!studioSnap) throw new Error("Missing studio partition face");
  const gfci = mustBuiltin("builtin:gfci-receptacle@1");
  const quad = mustBuiltin("builtin:quad-receptacle@1");
  const floorRec = mustBuiltin("builtin:floor-receptacle@1");
  const floorQuad = mustBuiltin("builtin:floor-receptacle-quad@1");
  const nema620 = mustBuiltin("builtin:receptacle-nema-6-20r@1");
  const twistLock = mustBuiltin("builtin:receptacle-twist-lock@1");
  const hardwired = mustBuiltin("builtin:hardwired-connection@1");
  const sw1 = mustBuiltin("builtin:switch-single-pole@1");
  const sw3 = mustBuiltin("builtin:switch-three-way@1");
  const swD = mustBuiltin("builtin:switch-dimmer@1");
  const occ = mustBuiltin("builtin:occupancy-sensor-ceiling@1");
  const exit = mustBuiltin("builtin:exit-sign-led@1");
  const linearPendant = mustBuiltin("builtin:linear-pendant-led@1");
  const exitCombo = mustBuiltin("builtin:exit-combo-wall-pack@1");
  const withCutSheetParam = (entry: ReturnType<typeof mustBuiltin>) => ({
    ...entry,
    id: entry.id.replace(/^builtin:/, "showcase:"),
    definition: {
      ...entry.definition,
      instanceParams: [...entry.definition.instanceParams, { name: "cut_sheet", label: "Cut sheet URL", kind: "text" as const }],
    },
  });
  const waterMeter = mustBuiltin("builtin:plumbing-water-meter@1");
  const rpz = withCutSheetParam(mustBuiltin("builtin:plumbing-rpz@1"));
  const expTank = mustBuiltin("builtin:plumbing-expansion-tank@1");
  const recircPump = withCutSheetParam(mustBuiltin("builtin:plumbing-recirc-pump@1"));
  const floorCo = mustBuiltin("builtin:plumbing-cleanout-floor@1");
  const vtr = mustBuiltin("builtin:plumbing-vtr@1");
  const roofDrain = mustBuiltin("builtin:plumbing-roof-drain@1");
  const manholeRaw = mustBuiltin("builtin:plumbing-sanitary-manhole-existing@1");
  const manhole = {
    ...manholeRaw,
    id: "showcase:plumbing-sanitary-manhole@1",
    definition: {
      ...manholeRaw.definition,
      typeParams: manholeRaw.definition.typeParams.some((p) => p.name === "material_id")
        ? manholeRaw.definition.typeParams
        : [...manholeRaw.definition.typeParams, { name: "material_id", label: "Material", kind: "text" as const }],
      typeValues: {
        ...manholeRaw.definition.typeValues,
        material_id: "architecture.concrete_slab",
      },
    },
  };
  const gasMeter = mustBuiltin("builtin:plumbing-gas-meter@1");
  const gasReg = mustBuiltin("builtin:plumbing-gas-regulator@1");
  const sedimentTrap = mustBuiltin("builtin:plumbing-sediment-trap@1");
  const whGasTankless = withCutSheetParam(mustBuiltin("builtin:plumbing-water-heater-gas-tankless@1"));
  const condNeutralizer = mustBuiltin("builtin:plumbing-condensate-neutralizer@1");
  m = runCmds(m, [
    {
      type: "save_part_types",
      types: [
        // A-101, Studio 104. Exercise real Draco decoding while retaining the
        // existing plan symbol and fallback solids for offline viewers.
        ...SHOWCASE_PART_TYPES.map((t) => ({
          typeId: t.id,
          definition: t.id === SHOWCASE_COFFEE_TABLE.id
            ? { ...t.definition, visualAsset: { format: "glb" as const, uri: DRACO_COFFEE_TABLE_URI } }
            : t.definition,
        })),
        { typeId: "showcase-hinge-stop-type", definition: {
          familyName: "Showcase Hinge Stop", typeName: "600 x 300 x 1200", category: "generic",
          typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
          geometry: [{ kind: "box", center: [0, 0, 600], size: [600, 300, 1200] }],
          symbol: [{ kind: "rect", center: [0, 0], size: [600, 300] }],
          tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "showcase-1" },
        } },
        ...[rg, eg, swb, hpnl, xfmr, lpnl, discFused, discNf30, rec, gfci, quad, floorRec, floorQuad, nema620, twistLock, hardwired, sw1, sw3, swD, occ, exit, linearPendant, exitCombo, waterMeter, rpz, expTank, recircPump, floorCo, vtr, roofDrain, manhole, gasMeter, gasReg, sedimentTrap, whGasTankless, condNeutralizer].map((t) => ({
          typeId: t.id,
          definition: t.definition,
        })),
        ...showcaseCivilTypes(),
        {
          typeId: "elec-site-pole-20ft-led",
          definition: siteLight("pole", CIVIL_MATERIAL.darkBronzeMetal),
        },
        {
          typeId: "elec-site-bollard-led",
          definition: siteLight("bollard", CIVIL_MATERIAL.darkBronzeMetal),
        },
      ],
    },
  ]);

  // =========================================================================
  // 3. ARCHITECTURAL MILLWORK & STUDIO WORKTABLES (Real Basin Cutouts & Legged Tables!)
  // =========================================================================
  const Y_WET_NORTH_FACE = Y_WET + 4 * IN; // north face of 8" wet chase wall (21'-4")
  const X_CORE_EAST_FACE = W_WEST + 4 * IN; // east face of 8" CMU wall (18'-4")

  m = runCmds(m, [
    // Dual quartz vanities with TWO real undermount basin cutouts (x = 12.8' ± 1.80' = 11.0' & 14.6')
    { type: "place_part", partId: "vanity-l1", typeId: SHOWCASE_VANITY_DUAL.id, levelId: "L1", position: pt(12.8 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "" },
    { type: "place_part", partId: "vanity-l2", typeId: SHOWCASE_VANITY_DUAL.id, levelId: "L2", position: pt(12.8 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "" },
    // Oak kitchenette base & counter with REAL sink cutout centered at (18'-4", 15'-0") facing East (270°)
    { type: "place_part", partId: "kitchen-l1", typeId: SHOWCASE_KITCHENETTE_COUNTER.id, levelId: "L1", position: pt(X_CORE_EAST_FACE, 15.0 * FT), rotationDeg: 270, mark: "" },
    // 4 Real legged oak studio drafting worktables + Quartz Café Island + Plotter table + L2 Oak Conference Table
    { type: "place_part", partId: "cafe-island-l1", typeId: SHOWCASE_CAFE_ISLAND.id, levelId: "L1", position: pt(26.5 * FT, 9.5 * FT), rotationDeg: 0, mark: "" },
    { type: "place_part", partId: "tbl-studio-1", typeId: SHOWCASE_WORKTABLE.id, levelId: "L1", position: pt(40.0 * FT, 6.5 * FT), rotationDeg: 0, mark: "" },
    { type: "place_part", partId: "tbl-studio-2", typeId: SHOWCASE_WORKTABLE.id, levelId: "L1", position: pt(50.0 * FT, 6.5 * FT), rotationDeg: 0, mark: "" },
    { type: "place_part", partId: "tbl-studio-3", typeId: SHOWCASE_WORKTABLE.id, levelId: "L1", position: pt(40.0 * FT, 17.5 * FT), rotationDeg: 0, mark: "" },
    { type: "place_part", partId: "tbl-studio-4", typeId: SHOWCASE_WORKTABLE.id, levelId: "L1", position: pt(50.0 * FT, 16.5 * FT), rotationDeg: 0, mark: "" },
    { type: "place_part", partId: "tbl-plotter-l1", typeId: SHOWCASE_WORKTABLE.id, levelId: "L1", position: pt(51.5 * FT, 25.5 * FT), rotationDeg: 0, mark: "" },
    { type: "place_part", partId: "tbl-conf-l2", typeId: SHOWCASE_CONF_TABLE.id, levelId: "L2", position: pt(9.0 * FT, 10.0 * FT), rotationDeg: 0, mark: "" },
    // A-101, Reception & Break 103: casework and furniture with heights of their own, between door D105 and the
    // stair. A base cabinet, an upper cabinet starting 1,400 mm up, and a counter-height table; 3D draws each at its height.
    { type: "create_element", elementId: "case-break-base", levelId: "L1", kind: "component", category: "casework", label: "Base cabinet", placement: { kind: "point", position: pt(24.6 * FT, 28 * FT - EXT_T / 2 - 300), rotationDeg: 0 }, size: { widthMm: 1050, depthMm: 600, heightMm: 900 } },
    { type: "create_element", elementId: "case-break-upper", levelId: "L1", kind: "component", category: "casework", label: "Upper cabinet", placement: { kind: "point", position: pt(24.6 * FT, 28 * FT - EXT_T / 2 - 175), rotationDeg: 0 }, baseOffsetMm: 1400, size: { widthMm: 1050, depthMm: 350, heightMm: 750 } },
    { type: "create_element", elementId: "furn-break-table", levelId: "L1", kind: "component", category: "furniture", label: "Counter-height table", placement: { kind: "point", position: pt(24.6 * FT, 23.0 * FT), rotationDeg: 0 }, size: { widthMm: 1200, depthMm: 600, heightMm: 1050 } },
    // Sculpted GLB Lounge Seating, Marble Coffee Tables & Potted Olive Trees (Photorealistic Showcase Interiors — clear of NFPA 101 egress corridors)
    { type: "place_part", partId: "sofa-studio-l1", typeId: SHOWCASE_LOUNGE_SOFA.id, levelId: "L1", position: pt(40.2 * FT, 25.4 * FT), rotationDeg: 180, mark: "", values: { room: "Design Studio 104" } },
    { type: "place_part", partId: "coffee-studio-l1", typeId: SHOWCASE_COFFEE_TABLE.id, levelId: "L1", position: pt(40.2 * FT, 22.0 * FT), rotationDeg: 0, mark: "", values: { room: "Design Studio 104" } },
    { type: "place_part", partId: "chair-studio-l1", typeId: SHOWCASE_LOUNGE_ARMCHAIR.id, levelId: "L1", position: pt(36.2 * FT, 21.7 * FT), rotationDeg: 35, mark: "", values: { room: "Design Studio 104" } },
    { type: "place_part", partId: "tree-studio-l1", typeId: SHOWCASE_OLIVE_TREE.id, levelId: "L1", position: pt(53.8 * FT, 2.4 * FT), rotationDeg: 30, mark: "", values: { room: "Design Studio 104" } },
    { type: "place_part", partId: "tree-conf-l2", typeId: SHOWCASE_OLIVE_TREE.id, levelId: "L2", position: pt(2.4 * FT, 2.6 * FT), rotationDeg: 15, mark: "", values: { room: "Conference 201" } },
    { type: "place_part", partId: "sofa-mezzanine-l2", typeId: SHOWCASE_LOUNGE_SOFA.id, levelId: "L2", position: pt(26.0 * FT, 11.4 * FT), rotationDeg: 180, mark: "", values: { room: "Mezzanine Gallery 203" } },
    { type: "place_part", partId: "coffee-mezzanine-l2", typeId: SHOWCASE_COFFEE_TABLE.id, levelId: "L2", position: pt(26.0 * FT, 7.8 * FT), rotationDeg: 0, mark: "", values: { room: "Mezzanine Gallery 203" } },
    { type: "place_part", partId: "chair-mezzanine-l2", typeId: SHOWCASE_LOUNGE_ARMCHAIR.id, levelId: "L2", position: pt(22.8 * FT, 5.4 * FT), rotationDeg: 35, mark: "", values: { room: "Mezzanine Gallery 203" } },
    { type: "place_part", partId: "tree-mezzanine-l2", typeId: SHOWCASE_OLIVE_TREE.id, levelId: "L2", position: pt(31.8 * FT, 2.4 * FT), rotationDeg: 45, mark: "", values: { room: "Mezzanine Gallery 203" } },
  ]);

  // =========================================================================
  // 4. MECHANICAL — Precedent by Trane YHK072 candidate + Project exhaust EF-1 + Vertical Plenum Drops
  //                 + Real `connect_into` Takeoff Taps & Curved 8" FLEX DUCTS!
  // =========================================================================
  const SA_SYS = { id: "sys-sa", kind: "supply_air" as const, name: "Supply Air" };
  const RA_SYS = { id: "sys-ra", kind: "return_air" as const, name: "Return Air" };
  const EA_SYS = { id: "sys-ea", kind: "exhaust_air" as const, name: "Exhaust Air" };
  const PLENUM_Z = 3200;
  const CEILING_Z = Math.round(9.5 * FT);

  m = runCmds(m, [
    // RTU-1 on the east roof. The project allows 1,300 lb for the unit and accessories.
    { type: "place_part", partId: "rtu-1", typeId: SHOWCASE_RTU.id, levelId: "L2", position: pt(14210, 4100), offsetMm: 0, host: { kind: "slab", elementId: "deck-roof-east" }, mark: "RTU-1", values: { circuit: "HP-1-1,3,5", serves: "102–105 and 201–203", room: "East Roof", "electrical.disconnect_required": true, "electrical.local_disconnect": "required", "electrical.disconnect_note": "NEC 440.14 — served via wall-mounted SD-RTU-1 within sight on east parapet" } },
    { type: "place_part", partId: "ef-1", typeId: SHOWCASE_INLINE_FAN.id, levelId: "L2", position: pt(13.0 * FT, 23.5 * FT), offsetMm: Math.round(12.2 * FT), host: { kind: "slab", elementId: "deck-roof-west" }, mark: "EF-1", values: { circuit: "LP-1-7", serves: "Restrooms 102 & 202", room: "Restroom 202 Ceiling Plenum (Indoor)" } },
    { type: "place_part", partId: "gv-1", typeId: SHOWCASE_GRAVITY_HOOD.id, levelId: "ROOF", position: pt(13.0 * FT, 23.5 * FT), offsetMm: Math.round(4.4 * FT), mark: "GV-1", values: { serves: "EF-1 Exhaust Discharge", room: "Upper Roof" } },

    // 4 Titus TMS 24×24 louvered supply diffusers (Type Mark SD-1 shared across instances; each keeps its unique id & individual airflow!)
    { type: "place_part", partId: "sd-1", typeId: SHOWCASE_DIFFUSER.id, levelId: "L1", position: pt(45 * FT, 7 * FT), offsetMm: CEILING_Z, mark: "", values: { airflow: 320, room: "Design Studio 104" } },
    { type: "place_part", partId: "sd-2", typeId: SHOWCASE_DIFFUSER.id, levelId: "L1", position: pt(37.0 * FT, 5.0 * FT), offsetMm: CEILING_Z, mark: "", values: { airflow: 320, room: "Design Studio 104" } },
    { type: "place_part", partId: "sd-3", typeId: SHOWCASE_DIFFUSER.id, levelId: "L1", position: pt(23.5 * FT, 6.5 * FT), offsetMm: CEILING_Z, mark: "", values: { airflow: 170, room: "Reception & Break 103" } },
    { type: "place_part", partId: "sd-4", typeId: SHOWCASE_DIFFUSER.id, levelId: "L1", position: pt(29.5 * FT, 6.5 * FT), offsetMm: CEILING_Z, mark: "", values: { airflow: 170, room: "Reception & Break 103" } },

    // Stacked Restroom Exhaust Grilles (Type Mark EG-1; L1 9'-0" & L2 8'-6" over open restroom aisle north of vanity)
    { type: "place_part", partId: "eg-2", typeId: eg.id, levelId: "L1", position: pt(11.6 * FT, 25.2 * FT), offsetMm: Math.round(9.0 * FT), mark: "", values: { airflow: 150 } },
    { type: "place_part", partId: "eg-1", typeId: eg.id, levelId: "L2", position: pt(10.2 * FT, 23.5 * FT), offsetMm: Math.round(8.5 * FT), mark: "", values: { airflow: 150 } },

    // Design supply of 2,000 CFM. Drop below the grid 3 beam at the Studio partition.
    {
      type: "route_run",
      idPrefix: "sa-main",
      levelId: "L1",
      domain: "duct",
      size: { shape: "rect", width: 20 * IN, height: 10 * IN },
      elevationMm: PLENUM_Z,
      insulation: { kind: "liner", thicknessMm: 0.5 * IN },
      fittings: { elbow_rect: { family: "duct.elbow.radius", params: { r_over_w: 0.75 } } },
      system: SA_SYS,
      from: { kind: "part", partId: "rtu-1", connectorId: "supply" },
      riseStyle: "45",
      points: [pt(47.12 * FT, 10.5 * FT), { ...pt(35.8 * FT, 10.5 * FT), elevationMm: 3048 },
        { ...pt(32.9 * FT, 10.5 * FT), elevationMm: PLENUM_Z }, pt(22.0 * FT, 10.5 * FT)],
    },
    // Reception / Break sub-trunk off SA main via SMACNA rectangular tee with double-wall turning vanes
    {
      type: "route_run",
      idPrefix: "sa-rec",
      levelId: "L1",
      domain: "duct",
      size: { shape: "rect", width: 10 * IN, height: 8 * IN },
      elevationMm: PLENUM_Z,
      insulation: null,
      system: SA_SYS,
      fittings: { branch_rect: { family: "duct.tee.rect_vanes", params: { vanes: "double" } } },
      from: { kind: "run_branch", segmentId: "sa-main-s7" },
      points: [pt(26.5 * FT, 10.5 * FT), pt(26.5 * FT, 8.2 * FT)],
      capEnd: true,
    },
    // East Studio South sub-trunk off SA main via SMACNA curved pants (twin-elbow) wye (clear of DESIGN STUDIO label)
    {
      type: "route_run",
      idPrefix: "sa-studio-n",
      levelId: "L1",
      domain: "duct",
      size: { shape: "rect", width: 10 * IN, height: 8 * IN },
      elevationMm: PLENUM_Z,
      insulation: null,
      system: SA_SYS,
      fittings: { branch_rect: { family: "duct.wye.pants", params: { r_over_w: 1 } } },
      from: { kind: "run_branch", segmentId: "sa-main-s3" },
      points: [pt(40.5 * FT, 10.5 * FT), pt(40.5 * FT, 5.0 * FT)],
      capEnd: true,
    },

    // Return intake and Studio pickup, followed by a shallower main for the remaining 940 CFM.
    {
      type: "route_run",
      idPrefix: "ra-curb",
      levelId: "L1",
      domain: "duct",
      size: { shape: "rect", width: 18 * IN, height: 12 * IN },
      elevationMm: 3245,
      fittings: { elbow_rect: { family: "duct.elbow.mitred_vanes" } },
      insulation: { kind: "liner", thicknessMm: 0.5 * IN },
      system: RA_SYS,
      from: { kind: "part", partId: "rtu-1", connectorId: "return" },
      points: [pt(47.12 * FT, 18.7 * FT), pt(42 * FT, 18.7 * FT)],
    },

    // Exhaust Air: indoor inline EF-1 in Restroom 202 ceiling plenum (100% clear of walls & D203) → straight L2 plenum header to EG-1 + bottom-face drop to L1 EG-2 + vertical roof discharge to GV-1!
    {
      type: "route_run",
      idPrefix: "ea-l2",
      levelId: "L2",
      domain: "duct",
      size: { shape: "round", diameter: 8 * IN },
      elevationMm: Math.round(10.3 * FT),
      system: EA_SYS,
      from: { kind: "part", partId: "ef-1", connectorId: "inlet" },
      points: [pt(13.0 * FT, 23.5 * FT), pt(10.2 * FT, 23.5 * FT)],
      to: { kind: "part", partId: "eg-1", connectorId: "neck" },
    },
    {
      type: "route_run",
      idPrefix: "ea-stack",
      levelId: "L2",
      domain: "duct",
      size: { shape: "round", diameter: 6 * IN },
      elevationMm: Math.round(10.3 * FT),
      system: EA_SYS,
      from: { kind: "run_branch", segmentId: "ea-l2-s2" },
      points: [pt(11.6 * FT, 23.5 * FT), pt(11.6 * FT, 25.2 * FT)],
      to: { kind: "part", partId: "eg-2", connectorId: "neck" },
    },
    {
      type: "route_run",
      idPrefix: "ea-disch",
      levelId: "L2",
      domain: "duct",
      size: { shape: "round", diameter: 8 * IN },
      elevationMm: Math.round(13.5 * FT),
      system: EA_SYS,
      from: { kind: "part", partId: "ef-1", connectorId: "discharge" },
      points: [],
      to: { kind: "part", partId: "gv-1", connectorId: "throat" },
    },
  ]);

  // Keep an explicit short takeoff for the close Studio tile, then auto-connect the longer flex runs.
  m = runCmds(m, [
    {
      type: "route_run", idPrefix: "hvac-flex-studio", domain: "duct", levelId: "L1",
      system: SA_SYS, size: { shape: "round", diameter: 8 * IN }, elevationMm: PLENUM_Z,
      from: { kind: "run_branch", segmentId: "sa-main-s3" },
      points: [pt(45 * FT, 10.5 * FT), pt(45 * FT, 8.5 * FT)],
    },
    { type: "route_flex", segmentId: "hvac-flex-studio-flex", from: { elementId: "hvac-flex-studio-s1", port: "end" }, to: { partId: "sd-1", connectorId: "neck" } },
  ]);
  const airPlan = previewAirConnect(m, ["sd-2", "sd-3", "sd-4"], "hvac-flex");
  if ("refused" in airPlan) {
    throw new Error(`showcase flex connect refused: ${airPlan.refused}`);
  }
  if (airPlan.joinable < 3) {
    throw new Error(`showcase flex connect incomplete (${airPlan.joinable}/3): ${airPlan.lines.filter((l) => !l.ok).map((l) => `${l.elementId}: ${l.text}`).join(" | ")}`);
  }
  m = runCmds(m, airPlan.plan.commands);
  m = runCmds(m, showcaseRtuBranches(H1, PLENUM_Z));
  m = runCmds(m, showcaseRtuDamper(m));
  m = runCmds(m, showcaseReturnDucts(H1, rg));

  // =========================================================================
  // 5. PLUMBING — Exterior Water Meter MTR-1 → RPZ-1 → WH-1 + ET-1 + RP-1 (DHWR) → Stacked L1/L2 Wet Wall
  //               + Sanitary Building Sewer Lateral w/ Cleanout to Exterior Manhole MH-1
  //               + 3" Vent Through Roof (VTR-1) + 4" Roof Drain & Storm Leader (RD-1)
  //               + 2 PSI Natural Gas Service GM-1 → GR-1 (7" w.c.) → WH-2 (+ CN-1) & RTU-1 w/ Sediment Traps
  //   (Placed BEFORE Electrical circuits so WH-1 & RP-1 exist when circuited!)
  // =========================================================================
  const SAN_SYS = { id: "sys-san", kind: "sanitary" as const, name: "Sanitary" };
  const VENT_SYS = { id: "sys-vent", kind: "vent" as const, name: "Vent" };
  const PLUMB_STORM_SYS = { id: "sys-plumb-storm", kind: "storm" as const, name: "Roof Storm Drainage" };
  const DCW_SYS = { id: "sys-dcw", kind: "domestic_cold_water" as const, name: "Domestic Cold Water" };
  const DHW_SYS = { id: "sys-dhw", kind: "domestic_hot_water" as const, name: "Domestic Hot Water" };
  const DHWR_SYS = { id: "sys-dhwr", kind: "domestic_hot_water_return" as const, name: "Domestic Hot Water Return" };
  const GAS_SYS = { id: "sys-gas", kind: "natural_gas" as const, name: "Natural Gas" };
  const COND_SYS = { id: "sys-cond", kind: "condensate" as const, name: "Condensate" };

  const Y_SAN = Y_WET - 1.0 * FT; // 4" under-slab sanitary trunk 12" south of wet wall -> clean horizontal plan separation from vent chase!
  const Y_VENT = Y_WET; // 2" vent headers centered inside 8" wet chase (clear of DCW/DHW risers & lavatory faces!)
  const Y_WATER = 12.2 * FT; // Street domestic water service clear of Grid B column (14') & separated 7'-10" horizontally from sanitary sewer/manhole (IPC 603.2 >= 5'-0"!)
  m = runCmds(m, [
    // Exterior Site Utilities + MEP Room Water Service Entry (buried below proposed grade at -800 mm, ZERO water/sewer/column clash!)
    { type: "place_part", partId: "mtr-1", typeId: waterMeter.id, levelId: "L1", position: pt(-6.0 * FT, Y_WATER), offsetMm: -800, mark: "MTR-1", values: { room: "Site West" } },
    { type: "place_part", partId: "rpz-1", typeId: rpz.id, levelId: "L1", position: pt(1.6 * FT, Y_WATER), offsetMm: Math.round(3.0 * FT), mark: "RPZ-1", values: { room: "MEP / Electrical 101", cut_sheet: "[Watts 009M2-QT RPZ](https://www.watts.com/products/plumbing-flow-control-solutions/backflow-preventers/reduced-pressure-zone-assemblies/009)" } },
    { type: "place_part", partId: "wh-1", typeId: SHOWCASE_WATER_HEATER.id, levelId: "L1", position: pt(13.5 * FT, 18.0 * FT), offsetMm: 0, mark: "WH-1", values: { room: "MEP / Electrical 101", circuit: "HP-1-2,4,6", "electrical.disconnect_required": false, "electrical.local_disconnect": "not_required", "electrical.disconnect_note": "NEC 422.31(B) — lockable breaker in HP-1 within MEP Room 101" } },
    // Thermal expansion tank ET-1 positioned west of WH-1 (clear of dhw-riser) and piped cleanly onto the cold-water inlet dcw-wh (IPC 607.3)
    { type: "place_part", partId: "et-1", typeId: expTank.id, levelId: "L1", position: pt(11.6 * FT, 18.0 * FT), offsetMm: Math.round(3.8 * FT), mark: "ET-1", values: { room: "MEP / Electrical 101" } },
    // Inline DHW recirculation pump RP-1 tucked inline on DHWR piping inside MEP Room 101 right beside WH-1 (circuited on LP-1-15)
    { type: "place_part", partId: "rp-1", typeId: recircPump.id, levelId: "L1", position: pt(12.5 * FT, 16.4 * FT), offsetMm: 560, rotationDeg: 0, mark: "RP-1", values: { room: "MEP / Electrical 101", cut_sheet: "[Bell & Gossett ecocirc E3](https://www.xylem.com/en-us/products--services/pumps-packaged-pump-systems/pumps/circulator-pumps/ecocirc-e3/)" } },
    // Sanitary manhole MH-1 precast gray concrete rim flush with proposed grade (-305 mm = -1'-0" at x = -10', y = 20'), verified invert -4'-6" (-1372 mm) below 4" sewer lateral entry (-3'-4")
    { type: "place_part", partId: "mh-1", typeId: manhole.id, levelId: "L1", position: pt(-10.0 * FT, Y_SAN), offsetMm: -940, rotationDeg: 180, mark: "MH-1", values: { room: "Public Sewer", sewer_invert: Math.round(-4.5 * FT), sewer_rim: Math.round(-1.0 * FT), elevation_confidence: "verified" } },
    // Exterior Grade Cleanout flush with proposed grading surface (-251 mm at x = -3', y = 20') with riser reaching sloped 4" sanitary lateral!
    { type: "place_part", partId: "fco-1", typeId: floorCo.id, levelId: "L1", position: pt(-3.0 * FT, Y_SAN), offsetMm: -251, mark: "GCO-1", values: { room: "Exterior West", riser_height: 687 } },
    // The vent outlet stands above the sloped upper roof over it (roof top 4'-9" over the ROOF level here), which the vent-roof-terminal rule checks.
    { type: "place_part", partId: "vtr-1", typeId: vtr.id, levelId: "ROOF", position: pt(9.5 * FT, Y_VENT), offsetMm: Math.round(5.5 * FT), mark: "VTR-1", values: { room: "Upper Roof" } },
    // Primary 4" Cast-Iron Roof Drain on the flat East Roof (28' x 22'), set in the 8" roof build-up. The sloped West Roof sheds at its eave.
    // Its leader drops in the Studio's northwest corner, clear of the footing at grid 3/C, and runs out to the buried storm outfall.
    { type: "place_part", partId: "rd-1", typeId: roofDrain.id, levelId: "L2", position: pt(35.25 * FT, 25.2 * FT), offsetMm: 47, mark: "RD-1", values: { room: "East Roof", roof_area_sqft: 616 } },
    // Exterior Utility Gas Service Regulator GR-SVC (25 PSI -> 2 PSI) inline on buried-to-riser inlet + 2 PSI Commercial Gas Meter GM-1 + Interior Line Regulator GR-1 (2 PSI -> 7" w.c.) + Condensing Tankless WH-2 w/ CN-1
    { type: "place_part", partId: "gr-svc", typeId: SHOWCASE_GAS_SERVICE_REGULATOR.id, levelId: "L1", position: pt(-1.2 * FT, 8.2 * FT), offsetMm: 380, rotationDeg: 90, mark: "GR-SVC", values: { room: "Site West" } },
    { type: "place_part", partId: "gm-1", typeId: gasMeter.id, levelId: "L1", position: pt(-1.2 * FT, 9.8 * FT), offsetMm: 457, rotationDeg: 90, mark: "GM-1", values: { room: "Site West" } },
    { type: "place_part", partId: "gr-1", typeId: gasReg.id, levelId: "L1", position: pt(4.5 * FT, 9.8 * FT), offsetMm: 2600, mark: "GR-1", values: { room: "MEP / Electrical 101" } },
    { type: "place_part", partId: "wh-2", typeId: whGasTankless.id, levelId: "L1", position: pt(7.5 * FT, 19.6 * FT), offsetMm: Math.round(4.5 * FT), mark: "WH-2", values: { room: "MEP / Electrical 101", cut_sheet: "[Navien NPE-240A2](https://www.navieninc.com/downloads/npe-a2-spec-sheet)" } },
    { type: "place_part", partId: "cn-1", typeId: condNeutralizer.id, levelId: "L1", position: pt(9.0 * FT, 19.6 * FT), offsetMm: Math.round(2.5 * FT), mark: "CN-1", values: { room: "MEP / Electrical 101" } },

    // Level 1 Restroom 102 commercial fixtures (aligned with vanity-l1 cutouts at 11.0' & 14.6')
    { type: "place_part", partId: "wc-101", typeId: SHOWCASE_WC_COMMERCIAL.id, levelId: "L1", position: pt(4.0 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "WC-1", values: { room: "Restroom 102", accessible: true } },
    { type: "place_part", partId: "wc-102", typeId: SHOWCASE_WC_COMMERCIAL.id, levelId: "L1", position: pt(7.5 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "WC-2", values: { room: "Restroom 102", accessible: false } },
    { type: "place_part", partId: "lav-101", typeId: SHOWCASE_LAV_UNDERMOUNT.id, levelId: "L1", position: pt(11.0 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "L-1", values: { room: "Restroom 102" } },
    { type: "place_part", partId: "lav-102", typeId: SHOWCASE_LAV_UNDERMOUNT.id, levelId: "L1", position: pt(14.6 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "L-2", values: { room: "Restroom 102" } },

    // P-101 schedules the inner bowl dimensions used by the sizing sheet. The counter cutout is larger.
    { type: "place_part", partId: "ks-101", typeId: SHOWCASE_SINK_KITCHENETTE.id, levelId: "L1", position: pt(X_CORE_EAST_FACE, 15.0 * FT), rotationDeg: 270, mark: "KS-1", values: { room: "Reception & Break 103" } },

    // Level 2 Restroom 202 stacked directly above L1 (aligned with vanity-l2 cutouts!)
    { type: "place_part", partId: "wc-201", typeId: SHOWCASE_WC_COMMERCIAL.id, levelId: "L2", position: pt(4.0 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "WC-3", values: { room: "Restroom 202", accessible: true } },
    { type: "place_part", partId: "wc-202", typeId: SHOWCASE_WC_COMMERCIAL.id, levelId: "L2", position: pt(7.5 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "WC-4", values: { room: "Restroom 202", accessible: false } },
    { type: "place_part", partId: "lav-201", typeId: SHOWCASE_LAV_UNDERMOUNT.id, levelId: "L2", position: pt(11.0 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "L-3", values: { room: "Restroom 202" } },
    { type: "place_part", partId: "lav-202", typeId: SHOWCASE_LAV_UNDERMOUNT.id, levelId: "L2", position: pt(14.6 * FT, Y_WET_NORTH_FACE), rotationDeg: 0, mark: "L-4", values: { room: "Restroom 202" } },

    // ---- DOMESTIC COLD WATER (Buried Under-Grade Street Main at -800 mm → MTR-1 → Slab Sleeve Riser → 2" Inline RPZ-1 → Straight L1 & L2 Wet Chase Headers!) ----
    {
      type: "route_run",
      idPrefix: "dcw-street",
      levelId: "L1",
      domain: "pipe",
      size: copper(2),
      elevationMm: -800,
      system: DCW_SYS,
      points: [pt(-10.0 * FT, Y_WATER)],
      to: { kind: "part", partId: "mtr-1", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-svc",
      levelId: "L1",
      domain: "pipe",
      size: copper(2),
      system: DCW_SYS,
      from: { kind: "part", partId: "mtr-1", connectorId: "out" },
      points: [
        { x: Math.round(0.1 * FT), y: Math.round(Y_WATER), elevationMm: -800 },
        { x: Math.round(0.1 * FT), y: Math.round(Y_WATER), elevationMm: Math.round(3.0 * FT) },
      ],
      to: { kind: "part", partId: "rpz-1", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-main",
      levelId: "L1",
      domain: "pipe",
      size: copper(2),
      system: DCW_SYS,
      from: { kind: "part", partId: "rpz-1", connectorId: "out" },
      points: [
        { x: Math.round(3.1 * FT), y: Math.round(Y_WATER), elevationMm: Math.round(3.0 * FT) },
        { x: Math.round(3.1 * FT), y: Math.round(Y_WATER), elevationMm: 520 },
        { x: Math.round(3.1 * FT), y: Math.round(20.6 * FT), elevationMm: 520 },
        { x: Math.round(17.25 * FT), y: Math.round(20.6 * FT), elevationMm: 520 },
        { x: Math.round(17.25 * FT), y: Math.round(15.0 * FT) - 120, elevationMm: 520 },
        { x: Math.round(17.25 * FT), y: Math.round(15.0 * FT) - 120, elevationMm: 916 },
      ],
      to: { kind: "part", partId: "ks-101", connectorId: "cw" },
    },
  ]);

  const dcwL1Header = () => findSeg(m, "dcw-main", (s) => Math.abs(s.start.z - 520) < 20 && Math.abs(s.end.x - s.start.x) > 500 && s.start.x <= 4 * FT && s.end.x >= 15 * FT);
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "dcw-wc1",
      levelId: "L1",
      domain: "pipe",
      size: copper(1),
      elevationMm: 520,
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwL1Header() },
      points: [{ x: Math.round(4.0 * FT) - 120, y: Math.round(20.6 * FT), elevationMm: 520 }],
      to: { kind: "part", partId: "wc-101", connectorId: "cw" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-wc2",
      levelId: "L1",
      domain: "pipe",
      size: copper(1),
      elevationMm: 520,
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwL1Header() },
      points: [{ x: Math.round(7.5 * FT) - 120, y: Math.round(20.6 * FT), elevationMm: 520 }],
      to: { kind: "part", partId: "wc-102", connectorId: "cw" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-lav1",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.5),
      elevationMm: 520,
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwL1Header() },
      points: [
        { x: Math.round(11.0 * FT) + 100, y: Math.round(20.6 * FT), elevationMm: 520 },
        { x: Math.round(11.0 * FT) + 100, y: Math.round(20.6 * FT) + 165, elevationMm: 520 },
        { x: Math.round(11.0 * FT) + 100, y: Math.round(20.6 * FT) + 165, elevationMm: 700 },
      ],
      to: { kind: "part", partId: "lav-101", connectorId: "cw" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-lav2",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.5),
      elevationMm: 520,
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwL1Header() },
      points: [
        { x: Math.round(14.6 * FT) + 100, y: Math.round(20.6 * FT), elevationMm: 520 },
        { x: Math.round(14.6 * FT) + 100, y: Math.round(20.6 * FT) + 165, elevationMm: 520 },
        { x: Math.round(14.6 * FT) + 100, y: Math.round(20.6 * FT) + 165, elevationMm: 700 },
      ],
      to: { kind: "part", partId: "lav-102", connectorId: "cw" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-wh",
      levelId: "L1",
      domain: "pipe",
      size: copper(1.25),
      elevationMm: 520,
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwL1Header() },
      points: [
        { x: Math.round(13.5 * FT) - 102, y: Math.round(20.6 * FT), elevationMm: 520 },
        { x: Math.round(13.5 * FT) - 102, y: Math.round(19.0 * FT), elevationMm: 520 },
        { x: Math.round(13.5 * FT) - 102, y: Math.round(19.0 * FT), elevationMm: Math.round(6.0 * FT) },
        { x: Math.round(13.5 * FT) - 102, y: Math.round(18.0 * FT), elevationMm: Math.round(6.0 * FT) },
      ],
      to: { kind: "part", partId: "wh-1", connectorId: "cw" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-riser",
      levelId: "L1",
      domain: "pipe",
      size: copper(1),
      elevationMm: 520,
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwL1Header() },
      points: [
        { x: Math.round(5.6 * FT), y: Math.round(20.6 * FT), elevationMm: 520 },
        { x: Math.round(5.6 * FT), y: Math.round(19.6 * FT), elevationMm: 520 },
        { x: Math.round(5.6 * FT), y: Math.round(19.6 * FT), elevationMm: H1 + 520 },
        { x: Math.round(5.6 * FT), y: Math.round(20.6 * FT), elevationMm: H1 + 520 },
        { x: Math.round(14.6 * FT) + 100, y: Math.round(20.6 * FT), elevationMm: H1 + 520 },
        { x: Math.round(14.6 * FT) + 100, y: Math.round(20.6 * FT) + 165, elevationMm: H1 + 520 },
        { x: Math.round(14.6 * FT) + 100, y: Math.round(20.6 * FT) + 165, elevationMm: H1 + 700 },
      ],
      to: { kind: "part", partId: "lav-202", connectorId: "cw" },
    },
  ]);

  const dcwL2NS = findSeg(m, "dcw-riser", (s) => Math.abs(s.start.z - (H1 + 520)) < 20 && Math.abs(s.end.z - (H1 + 520)) < 20 && Math.abs(s.end.y - s.start.y) > 200);
  const dcwL2EW = findSeg(m, "dcw-riser", (s) => Math.abs(s.start.z - (H1 + 520)) < 20 && Math.abs(s.end.x - s.start.x) > 500);
  const dcwWhTopHoriz = findSeg(m, "dcw-wh", (s) => Math.abs(s.start.z - Math.round(6.0 * FT)) < 20 && Math.abs(s.end.z - Math.round(6.0 * FT)) < 20 && Math.abs(s.end.y - s.start.y) > 200);
  m = runCmds(m, [
    // Structural Load Criteria is a persistent project record, shown only as criteria. These synthetic values are not adopted design loads and are not applied to the gravity load path.
    {
      type: "save_catalog_entry",
      entry: {
        type: "structural_load_criteria",
        name: "Project",
        levels: {
          L1: {
            classification: "floor",
            superimposedDeadLoad: { value: 0, unit: "psf", source: "Synthetic Showcase explicit-zero example; not an engineering criterion." },
          },
          L2: {
            classification: "floor",
            floorLiveLoad: { value: 40, unit: "psf", source: "Synthetic Showcase script demonstration only; not an adopted or engineering criterion." },
          },
          ROOF: {
            classification: "roof",
            superimposedDeadLoad: { value: 5, unit: "psf", source: "Synthetic Showcase example; not an engineering criterion." },
            equipmentAllowance: { value: 0, unit: "psf", source: "Synthetic Showcase explicit-zero example; not an equipment weight." },
          },
        },
      },
    },
    // Configure project plumbing demand curve (ASHRAE Curve D for office/studio occupancy) + municipal design limits on sys-dcw for live Water Pressure Loss Calc Sheet, Hunter's Curve & Friction Loss charts
    {
      type: "save_catalog_entry",
      entry: {
        type: "plumbing_settings",
        name: "Project",
        sizingMode: "check",
        buildingType: "office",
        demandCurve: "ashrae_d",
        pipeInsulation: [
          { systemKinds: ["domestic_cold_water"], belowNominalIn: 2, thicknessIn: 0.5, material: "fiberglass" },
          { systemKinds: ["domestic_hot_water"], belowNominalIn: 1.5, thicknessIn: 1.0, material: "fiberglass" },
          { systemKinds: ["domestic_hot_water_return"], belowNominalIn: 1.5, thicknessIn: 1.0, material: "fiberglass" },
        ],
      },
    },
    {
      type: "set_system_design",
      systemId: "sys-dcw",
      design: {
        pipe: {
          supplyPressurePsi: 65,
          minFixturePressurePsi: 25,
          demandCurve: "ashrae_d",
        },
      },
    },
    // Seed project Code Study determinations (jurisdiction + adopted IPC 2021 & IFGC 2021 editions) so plumbing.gasReport & plumbing.waterReport pass out of the box
    {
      type: "record_determination",
      determinationId: "det-jurisdiction",
      subject: { kind: "model" },
      key: "jurisdiction",
      value: "US-VA",
      reasoning: "Showcase commercial studio project located in Virginia (USBC 2021).",
      decidedBy: "Showcase Seed",
      confidence: "high",
    },
    {
      type: "record_determination",
      determinationId: "det-code-plumbing",
      subject: { kind: "model" },
      key: "code_of_record.plumbing",
      value: "IPC 2021",
      edition: "2021",
      inputs: [
        { key: "instrument", value: "IPC" },
        { key: "edition", value: "2021" },
        { key: "jurisdiction", value: "US-VA" },
      ],
      reasoning: "Adopted 2021 International Plumbing Code (Virginia Plumbing Code) for commercial plumbing sizing and hydraulics.",
      decidedBy: "Showcase Seed",
      confidence: "high",
    },
    {
      type: "record_determination",
      determinationId: "det-code-fuel-gas",
      subject: { kind: "model" },
      key: "code_of_record.fuel_gas",
      value: "IFGC 2021",
      edition: "2021",
      inputs: [
        { key: "instrument", value: "IFGC" },
        { key: "edition", value: "2021" },
        { key: "jurisdiction", value: "US-VA" },
      ],
      reasoning: "Adopted 2021 International Fuel Gas Code (Virginia Fuel Gas Code) for hybrid 2 psi / 7 in. w.c. natural gas sizing.",
      decidedBy: "Showcase Seed",
      confidence: "high",
    },
    {
      type: "record_determination",
      determinationId: "det-code-energy",
      subject: { kind: "model" },
      key: "code_of_record.energy",
      value: "IECC 2021",
      edition: "2021",
      inputs: [
        { key: "instrument", value: "IECC" },
        { key: "edition", value: "2021" },
        { key: "jurisdiction", value: "US-VA" },
      ],
      reasoning: "Demonstration record: the model edition, without Virginia's amendments. It picks the energy code data the HVAC check uses (M-313).",
      decidedBy: "Showcase Seed",
      confidence: "medium",
    },
    // Pipe thermal expansion tank ET-1 cleanly onto the cold-water water-heater inlet (IPC 607.3 — zero clash, connected on 3D & Water Riser!)
    {
      type: "route_run",
      idPrefix: "dcw-et1",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.75),
      elevationMm: Math.round(6.0 * FT),
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwWhTopHoriz },
      points: [
        { x: Math.round(13.5 * FT) - 102, y: Math.round(18.6 * FT), elevationMm: Math.round(6.0 * FT) },
        { x: Math.round(11.6 * FT), y: Math.round(18.6 * FT), elevationMm: Math.round(6.0 * FT) },
        { x: Math.round(11.6 * FT), y: Math.round(18.0 * FT), elevationMm: Math.round(6.0 * FT) },
      ],
      to: { kind: "part", partId: "et-1", connectorId: "cw" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-wc3",
      levelId: "L1",
      domain: "pipe",
      size: copper(1),
      elevationMm: H1 + 520,
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwL2NS },
      points: [
        { x: Math.round(5.6 * FT), y: Math.round(20.1 * FT), elevationMm: H1 + 520 },
        { x: Math.round(4.0 * FT) - 120, y: Math.round(20.1 * FT), elevationMm: H1 + 520 },
      ],
      to: { kind: "part", partId: "wc-201", connectorId: "cw" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-wc4",
      levelId: "L1",
      domain: "pipe",
      size: copper(1),
      elevationMm: H1 + 520,
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwL2EW },
      points: [{ x: Math.round(7.5 * FT) - 120, y: Math.round(20.6 * FT), elevationMm: H1 + 520 }],
      to: { kind: "part", partId: "wc-202", connectorId: "cw" },
    },
    {
      type: "route_run",
      idPrefix: "dcw-lav3",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.5),
      elevationMm: H1 + 520,
      system: DCW_SYS,
      from: { kind: "run_branch", segmentId: dcwL2EW },
      points: [
        { x: Math.round(11.0 * FT) + 100, y: Math.round(20.6 * FT), elevationMm: H1 + 520 },
        { x: Math.round(11.0 * FT) + 100, y: Math.round(20.6 * FT) + 165, elevationMm: H1 + 520 },
        { x: Math.round(11.0 * FT) + 100, y: Math.round(20.6 * FT) + 165, elevationMm: H1 + 700 },
      ],
      to: { kind: "part", partId: "lav-201", connectorId: "cw" },
    },

    // Core the wet chase at the four actual cold-water closet takeoffs.
    ...["w-l1-wet", "w-l2-wet"].flatMap((hostId, floor) =>
      [4, 7.5].map((x, i) => ({
        type: "create_hosted" as const, elementId: `wc-core-${floor + 1}-${i + 1}`, hostId,
        kind: "opening" as const, openingType: "opening", side: 1 as const,
        s: Math.round(x * FT) - 120, size: { widthMm: 76, heightMm: 76 },
        values: { "opening.shape": "round", "opening.sill_mm": 520 - 38 },
      }))),

    // ---- DOMESTIC HOT WATER (WH-1 → Straight L1 & L2 Wet Chase Headers at 700 mm, staggered 7" above DCW 520 mm & horizontally offset for clean pipe tags!) ----
    {
      type: "route_run",
      idPrefix: "dhw-main",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.75),
      elevationMm: Math.round(6.0 * FT),
      system: DHW_SYS,
      from: { kind: "part", partId: "wh-1", connectorId: "hw" },
      points: [
        { x: Math.round(13.5 * FT) + 102, y: Math.round(20.6 * FT), elevationMm: Math.round(6.0 * FT) },
        { x: Math.round(13.5 * FT) + 102, y: Math.round(20.6 * FT), elevationMm: 700 },
        { x: Math.round(15.8 * FT), y: Math.round(20.6 * FT), elevationMm: 700 },
        { x: Math.round(15.8 * FT), y: Math.round(15.0 * FT) + 120, elevationMm: 700 },
        { x: Math.round(17.8 * FT), y: Math.round(15.0 * FT) + 120, elevationMm: 700 },
        { x: Math.round(17.8 * FT), y: Math.round(15.0 * FT) + 120, elevationMm: 916 },
      ],
      to: { kind: "part", partId: "ks-101", connectorId: "hw" },
    },
  ]);

  const dhwL1EW = findSeg(m, "dhw-main", (s) => Math.abs(s.start.z - 700) < 20 && Math.abs(s.end.x - s.start.x) > 500);
  const dhwL1NS = findSeg(m, "dhw-main", (s) => Math.abs(s.start.z - Math.round(6.0 * FT)) < 20 && Math.abs(s.end.y - s.start.y) > 200);
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "dhw-l1-lav1",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.5),
      elevationMm: Math.round(6.0 * FT),
      system: DHW_SYS,
      from: { kind: "run_branch", segmentId: dhwL1NS },
      points: [
        { x: Math.round(13.5 * FT) + 102, y: Math.round(19.65 * FT), elevationMm: Math.round(6.0 * FT) },
        { x: Math.round(11.0 * FT) - 100, y: Math.round(19.65 * FT), elevationMm: Math.round(6.0 * FT) },
        { x: Math.round(11.0 * FT) - 100, y: Math.round(19.65 * FT), elevationMm: 700 },
      ],
      to: { kind: "part", partId: "lav-101", connectorId: "hw" },
    },
    {
      type: "route_run",
      idPrefix: "dhw-lav2",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.5),
      elevationMm: 700,
      system: DHW_SYS,
      from: { kind: "run_branch", segmentId: dhwL1EW },
      points: [
        { x: Math.round(14.6 * FT) - 100, y: Math.round(20.6 * FT), elevationMm: 700 },
      ],
      to: { kind: "part", partId: "lav-102", connectorId: "hw" },
    },
    {
      type: "route_run",
      idPrefix: "dhw-riser",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.75),
      elevationMm: 700,
      system: DHW_SYS,
      from: { kind: "run_branch", segmentId: dhwL1EW },
      points: [
        { x: Math.round(15.6 * FT), y: Math.round(20.6 * FT), elevationMm: 700 },
        { x: Math.round(15.6 * FT), y: Math.round(19.3 * FT), elevationMm: 700 },
        { x: Math.round(15.6 * FT), y: Math.round(19.3 * FT), elevationMm: H1 + 700 },
        { x: Math.round(15.6 * FT), y: Math.round(20.6 * FT), elevationMm: H1 + 700 },
        { x: Math.round(11.0 * FT) - 100, y: Math.round(20.6 * FT), elevationMm: H1 + 700 },
      ],
      to: { kind: "part", partId: "lav-201", connectorId: "hw" },
    },
  ]);

  const dhwL2EW = findSeg(m, "dhw-riser", (s) => Math.abs(s.start.z - (H1 + 700)) < 20 && Math.abs(s.end.x - s.start.x) > 500);
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "dhw-lav4",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.5),
      elevationMm: H1 + 700,
      system: DHW_SYS,
      from: { kind: "run_branch", segmentId: dhwL2EW },
      points: [
        { x: Math.round(14.6 * FT) - 100, y: Math.round(20.6 * FT), elevationMm: H1 + 700 },
      ],
      to: { kind: "part", partId: "lav-202", connectorId: "hw" },
    },
    // Configure supply pressure & demand curve on sys-dhw (65 psi street minus ~10 psi meter/RPZ/WH drop) so plumbing.waterReport passes cleanly
    {
      type: "set_system_design",
      systemId: "sys-dhw",
      design: {
        pipe: {
          supplyPressurePsi: 55,
          minFixturePressurePsi: 15,
          demandCurve: "ashrae_d",
        },
      },
    },

    // ---- DOMESTIC HOT WATER RECIRCULATION (DHWR) LOOP — Far L2 Return Header → Vertical Drop → Inline Pump RP-1 beside WH-1 → WH-1#hwr ----
    {
      type: "route_run",
      idPrefix: "dhwr-return",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.75),
      elevationMm: H1 + 700,
      system: DHWR_SYS,
      points: [
        { x: Math.round(11.4 * FT), y: Math.round(18.8 * FT), elevationMm: H1 + 700 },
        { x: Math.round(11.4 * FT), y: Math.round(18.8 * FT), elevationMm: 560 },
        { x: Math.round(11.4 * FT), y: Math.round(16.4 * FT), elevationMm: 560 },
      ],
      to: { kind: "part", partId: "rp-1", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "dhwr-discharge",
      levelId: "L1",
      domain: "pipe",
      size: copper(0.75),
      elevationMm: 560,
      system: DHWR_SYS,
      from: { kind: "part", partId: "rp-1", connectorId: "out" },
      points: [
        { x: Math.round(13.5 * FT), y: Math.round(16.4 * FT), elevationMm: 560 },
      ],
      to: { kind: "part", partId: "wh-1", connectorId: "hwr" },
    },

    // ---- SANITARY DWV (4" Sloped Building Drain + Exterior Sewer Lateral to MH-1 + 3" L2 Stack + Fixture Branches) ----
    {
      type: "route_run",
      idPrefix: "san-main",
      levelId: "L1",
      domain: "pipe",
      size: pvc(4),
      slopeInPerFt: 0.125,
      system: SAN_SYS,
      points: [pt(19.5 * FT, Y_SAN)],
      to: { kind: "part", partId: "mh-1", connectorId: "in" },
    },
    { type: "place_run_accessory", accessoryId: "co-head", segmentId: "san-main-s1", atMm: Math.round(0.7 * FT), family: "dwv.cleanout_wye" },
    { type: "place_run_accessory", accessoryId: "co-ext", segmentId: "san-main-s1", atMm: Math.round(22.5 * FT), family: "dwv.cleanout_wye" },
  ]);

  const sanZ = (xMm: number) => Math.round(-867 - (19.5 * FT - xMm) / 96);
  const sanSeg = () => findSeg(m, "san-main", (s) => Math.abs(s.end.x - s.start.x) > 500);
  /** Where the kitchenette sink joins the building drain: between WC-1 (4'-0") and the L2 stack (2'-2"), below the wet vent. */
  const KS_JOIN_X = 3.1 * FT;
  /** Where the sink's 2" drain turns level under the slab: 19'-7" of pipe at 1/4" per ft above the building drain at the joint (the route sets the fall). */
  const KS_UNDER_SLAB_Z = Math.round(sanZ(KS_JOIN_X) + (17.7 * FT - KS_JOIN_X + (Y_SAN - 15.0 * FT)) / 48);
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "san-ks1",
      levelId: "L1",
      domain: "pipe",
      size: pvc(2),
      elevationMm: 450,
      system: SAN_SYS,
      from: { kind: "part", partId: "ks-101", connectorId: "w" },
      // IPC 912.1: only the bathroom group drains into the horizontal wet vent (lavatories down to WC-1 at 4'-0").
      // The kitchenette sink runs under the slab on its own and joins the building drain downstream of WC-1.
      points: [
        { x: Math.round(X_CORE_EAST_FACE + 349), y: Math.round(15.0 * FT), elevationMm: 450 },
        { x: Math.round(17.7 * FT), y: Math.round(15.0 * FT), elevationMm: 450 },
        { x: Math.round(17.7 * FT), y: Math.round(15.0 * FT), elevationMm: KS_UNDER_SLAB_Z },
        { x: Math.round(KS_JOIN_X), y: Math.round(15.0 * FT), elevationMm: KS_UNDER_SLAB_Z },
        { x: Math.round(KS_JOIN_X), y: Math.round(Y_SAN), elevationMm: KS_UNDER_SLAB_Z },
      ],
      to: { kind: "run_branch", segmentId: sanSeg() },
    },
    {
      type: "route_run",
      idPrefix: "san-wc1",
      levelId: "L1",
      domain: "pipe",
      size: pvc(3),
      elevationMm: sanZ(4.0 * FT),
      system: SAN_SYS,
      from: { kind: "part", partId: "wc-101", connectorId: "w" },
      points: [
        { x: Math.round(4.0 * FT), y: Math.round(Y_WET_NORTH_FACE + 305), elevationMm: sanZ(4.0 * FT) },
        { x: Math.round(4.0 * FT), y: Math.round(Y_SAN), elevationMm: sanZ(4.0 * FT) },
      ],
      to: { kind: "run_branch", segmentId: sanSeg() },
    },
    {
      type: "route_run",
      idPrefix: "san-wc2",
      levelId: "L1",
      domain: "pipe",
      size: pvc(3),
      elevationMm: sanZ(7.5 * FT),
      system: SAN_SYS,
      from: { kind: "part", partId: "wc-102", connectorId: "w" },
      points: [
        { x: Math.round(7.5 * FT), y: Math.round(Y_WET_NORTH_FACE + 305), elevationMm: sanZ(7.5 * FT) },
        { x: Math.round(7.5 * FT), y: Math.round(Y_SAN), elevationMm: sanZ(7.5 * FT) },
      ],
      to: { kind: "run_branch", segmentId: sanSeg() },
    },
    {
      type: "route_run",
      idPrefix: "san-lav1",
      levelId: "L1",
      domain: "pipe",
      size: pvc(2),
      elevationMm: 400,
      system: SAN_SYS,
      from: { kind: "part", partId: "lav-101", connectorId: "w" },
      points: [
        { x: Math.round(11.0 * FT), y: Math.round(Y_WET_NORTH_FACE + 315), elevationMm: 400 },
        { x: Math.round(11.0 * FT), y: Math.round(Y_WET), elevationMm: 400 },
        { x: Math.round(11.0 * FT), y: Math.round(Y_WET), elevationMm: sanZ(11.0 * FT) },
        { x: Math.round(11.0 * FT), y: Math.round(Y_SAN), elevationMm: sanZ(11.0 * FT) },
      ],
      to: { kind: "run_branch", segmentId: sanSeg() },
    },
    {
      type: "route_run",
      idPrefix: "san-lav2",
      levelId: "L1",
      domain: "pipe",
      size: pvc(2),
      elevationMm: 400,
      system: SAN_SYS,
      from: { kind: "part", partId: "lav-102", connectorId: "w" },
      points: [
        { x: Math.round(14.6 * FT), y: Math.round(Y_WET_NORTH_FACE + 315), elevationMm: 400 },
        { x: Math.round(14.6 * FT), y: Math.round(Y_WET), elevationMm: 400 },
        { x: Math.round(14.6 * FT), y: Math.round(Y_WET), elevationMm: sanZ(14.6 * FT) },
        { x: Math.round(14.6 * FT), y: Math.round(Y_SAN), elevationMm: sanZ(14.6 * FT) },
      ],
      to: { kind: "run_branch", segmentId: sanSeg() },
    },
    {
      type: "route_run",
      idPrefix: "san-stack",
      levelId: "L1",
      domain: "pipe",
      size: pvc(3),
      elevationMm: sanZ(2.2 * FT),
      system: SAN_SYS,
      from: { kind: "run_branch", segmentId: sanSeg() },
      points: [
        { x: Math.round(2.2 * FT), y: Math.round(Y_SAN), elevationMm: sanZ(2.2 * FT) },
        { x: Math.round(2.2 * FT), y: Math.round(Y_SAN - 1.6 * FT), elevationMm: sanZ(2.2 * FT) },
        { x: Math.round(2.2 * FT), y: Math.round(Y_SAN - 1.6 * FT), elevationMm: H1 - 350 },
        { x: Math.round(2.2 * FT), y: Math.round(Y_SAN), elevationMm: H1 - 350 },
        { x: Math.round(16.0 * FT), y: Math.round(Y_SAN), elevationMm: H1 - 350 },
      ],
      // Left open: the typical unit's sanitary load point (lp-typical-unit-201-san, UNIT-1BR) ties in on this end.
    },
  ]);

  const sanL2Header = () => findSeg(m, "san-stack", (s) => s.start.z > H1 - 600 && Math.abs(s.end.x - s.start.x) > 500);
  const sanMainEl = m.elements[sanSeg()];
  const sanStackBaseAtMm =
    sanMainEl?.kind === "run_segment" ? Math.round(Math.abs(sanMainEl.start.x - 1.2 * FT)) : Math.round(18.3 * FT);
  const sanL2Z = (xMm: number) => {
    const el = m.elements[sanL2Header()];
    if (!el || el.kind !== "run_segment") return H1 - 350;
    const t = (xMm - el.start.x) / (el.end.x - el.start.x);
    return Math.round(el.start.z + t * (el.end.z - el.start.z));
  };
  m = runCmds(m, [
    // P-102: cleanouts on the lavatory drains preserve the horizontal wet vent for WC-1 and WC-2.
    { type: "place_run_accessory", accessoryId: "co-lav1", segmentId: findSeg(m, "san-lav1", (s) => s.start.z > 0 && s.end.z < 0), atMm: 225, family: "dwv.cleanout_tee" },
    { type: "place_run_accessory", accessoryId: "co-lav2", segmentId: findSeg(m, "san-lav2", (s) => s.start.z > 0 && s.end.z < 0), atMm: 225, family: "dwv.cleanout_tee" },
    // IPC 708.1.5 stack-base cleanout (within 2 ft of base of 3" drainage stack) & IPC 708.1.4 L2 horizontal direction-change cleanout (within 3 ft of 90° bend, between WC-3 & WC-4)
    { type: "place_run_accessory", accessoryId: "co-stack-base", segmentId: sanSeg(), atMm: sanStackBaseAtMm, family: "dwv.cleanout_wye" },
    { type: "place_run_accessory", accessoryId: "co-stack-l2", segmentId: sanL2Header(), atMm: Math.round(2.8 * FT), family: "dwv.cleanout_wye" },
    // IPC 708.1.4: the kitchenette sink's drain turns 90° under the slab on its way round the wet vent; a cleanout just past the turn.
    { type: "place_run_accessory", accessoryId: "co-ks-bend", segmentId: findSeg(m, "san-ks1", (s) => s.start.z < 0 && Math.abs(s.end.y - s.start.y) > 500), atMm: Math.round(1.0 * FT), family: "dwv.cleanout_wye" },
    {
      type: "route_run",
      idPrefix: "san-wc3",
      levelId: "L1",
      domain: "pipe",
      size: pvc(3),
      elevationMm: sanL2Z(4.0 * FT),
      system: SAN_SYS,
      from: { kind: "part", partId: "wc-201", connectorId: "w" },
      points: [
        { x: Math.round(4.0 * FT), y: Math.round(Y_WET_NORTH_FACE + 305), elevationMm: sanL2Z(4.0 * FT) },
        { x: Math.round(4.0 * FT), y: Math.round(Y_SAN), elevationMm: sanL2Z(4.0 * FT) },
      ],
      to: { kind: "run_branch", segmentId: sanL2Header() },
    },
    {
      type: "route_run",
      idPrefix: "san-wc4",
      levelId: "L1",
      domain: "pipe",
      size: pvc(3),
      elevationMm: sanL2Z(7.5 * FT),
      system: SAN_SYS,
      from: { kind: "part", partId: "wc-202", connectorId: "w" },
      points: [
        { x: Math.round(7.5 * FT), y: Math.round(Y_WET_NORTH_FACE + 305), elevationMm: sanL2Z(7.5 * FT) },
        { x: Math.round(7.5 * FT), y: Math.round(Y_SAN), elevationMm: sanL2Z(7.5 * FT) },
      ],
      to: { kind: "run_branch", segmentId: sanL2Header() },
    },
    {
      type: "route_run",
      idPrefix: "san-lav3",
      levelId: "L1",
      domain: "pipe",
      size: pvc(2),
      elevationMm: H1 + 400,
      system: SAN_SYS,
      from: { kind: "part", partId: "lav-201", connectorId: "w" },
      points: [
        { x: Math.round(11.0 * FT), y: Math.round(Y_WET_NORTH_FACE + 315), elevationMm: H1 + 400 },
        { x: Math.round(11.0 * FT), y: Math.round(Y_WET), elevationMm: H1 + 400 },
        { x: Math.round(11.0 * FT), y: Math.round(Y_WET), elevationMm: sanL2Z(11.0 * FT) },
        { x: Math.round(11.0 * FT), y: Math.round(Y_SAN), elevationMm: sanL2Z(11.0 * FT) },
      ],
      to: { kind: "run_branch", segmentId: sanL2Header() },
    },
    {
      type: "route_run",
      idPrefix: "san-lav4",
      levelId: "L1",
      domain: "pipe",
      size: pvc(2),
      elevationMm: H1 + 400,
      system: SAN_SYS,
      from: { kind: "part", partId: "lav-202", connectorId: "w" },
      points: [
        { x: Math.round(14.6 * FT), y: Math.round(Y_WET_NORTH_FACE + 315), elevationMm: H1 + 400 },
        { x: Math.round(14.6 * FT), y: Math.round(Y_WET), elevationMm: H1 + 400 },
        { x: Math.round(14.6 * FT), y: Math.round(Y_WET), elevationMm: sanL2Z(14.6 * FT) },
        { x: Math.round(14.6 * FT), y: Math.round(Y_SAN), elevationMm: sanL2Z(14.6 * FT) },
      ],
      to: { kind: "run_branch", segmentId: sanL2Header() },
    },

    // ---- IPC 912 HORIZONTAL WET VENTING (3" VTR-1 + L1 & L2 2" Horizontal Branch Vents at 5'-0" AFF serving Lavatories L-1..L-4 + KS-1; WCs wet-vented via lavatory drains per IPC 912!) ----
    {
      type: "route_run",
      idPrefix: "vent-stack",
      levelId: "L1",
      domain: "pipe",
      size: pvc(3),
      // IPC 905.2: the stack starts one elbow above the L1 branch vent (5'-0") and turns into it, so no capped leg hangs below the branch holding water.
      elevationMm: Math.round(5.0 * FT) + 230,
      system: VENT_SYS,
      points: [{ x: Math.round(9.5 * FT), y: Math.round(Y_VENT) }],
      to: { kind: "part", partId: "vtr-1", connectorId: "v" },
    },
    // L1 Horizontal Branch Vent (Vent Stack 9.5' → LAV-101, LAV-102, KS-101; cleanly offset north of SAN trunk!)
    {
      type: "route_run",
      idPrefix: "vent-l1-east",
      levelId: "L1",
      domain: "pipe",
      size: pvc(2),
      elevationMm: Math.round(5.0 * FT),
      system: VENT_SYS,
      from: { kind: "run_end", elementId: "vent-stack-s1", port: "start" },
      points: [
        pt(17.5 * FT, Y_VENT),
        pt(17.5 * FT, 15.0 * FT),
        { x: Math.round(17.5 * FT), y: Math.round(15.0 * FT), elevationMm: 916 },
      ],
      to: { kind: "part", partId: "ks-101", connectorId: "v" },
    },
  ]);

  const ventL1EastSeg = findSeg(m, "vent-l1-east", (s) => Math.abs(s.end.x - s.start.x) > 500);
  const ventUpperSeg = findSeg(m, "vent-stack", (s) => Math.max(s.start.z, s.end.z) > H1 + 6 * FT);
  m = runCmds(m, [
    // L1 lavatory dry vents (2" L-1 wet-venting L1 bathroom-group WCs per IPC 912 + 1-1/2" L-2)
    {
      type: "route_run",
      idPrefix: "vent-lav101",
      levelId: "L1",
      domain: "pipe",
      size: pvc(2),
      elevationMm: Math.round(5.0 * FT),
      system: VENT_SYS,
      from: { kind: "run_branch", segmentId: ventL1EastSeg },
      points: [pt(11.0 * FT, Y_VENT), pt(11.0 * FT, Y_WET_NORTH_FACE + 50)],
      to: { kind: "part", partId: "lav-101", connectorId: "v" },
    },
    {
      type: "route_run",
      idPrefix: "vent-lav102",
      levelId: "L1",
      domain: "pipe",
      size: pvc(1.5),
      elevationMm: Math.round(5.0 * FT),
      system: VENT_SYS,
      from: { kind: "run_branch", segmentId: ventL1EastSeg },
      points: [pt(14.6 * FT, Y_VENT), pt(14.6 * FT, Y_WET_NORTH_FACE + 50)],
      to: { kind: "part", partId: "lav-102", connectorId: "v" },
    },
    // L2 Horizontal Branch Vent at L2 + 5'-0" AFF (serving L-3 & L-4, wet-venting L2 bathroom-group WCs per IPC 912!)
    {
      type: "route_run",
      idPrefix: "vent-l2-east",
      levelId: "L1",
      domain: "pipe",
      size: pvc(2),
      elevationMm: H1 + Math.round(5.0 * FT),
      system: VENT_SYS,
      from: { kind: "run_branch", segmentId: ventUpperSeg },
      points: [pt(9.5 * FT, Y_VENT), pt(14.6 * FT, Y_VENT), pt(14.6 * FT, Y_WET_NORTH_FACE + 50)],
      to: { kind: "part", partId: "lav-202", connectorId: "v" },
    },
  ]);

  const ventL2EastSeg = findSeg(m, "vent-l2-east", (s) => Math.abs(s.end.x - s.start.x) > 500);
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "vent-lav201",
      levelId: "L1",
      domain: "pipe",
      size: pvc(2),
      elevationMm: H1 + Math.round(5.0 * FT),
      system: VENT_SYS,
      from: { kind: "run_branch", segmentId: ventL2EastSeg },
      points: [pt(11.0 * FT, Y_VENT), pt(11.0 * FT, Y_WET_NORTH_FACE + 50)],
      to: { kind: "part", partId: "lav-201", connectorId: "v" },
    },

    // ---- STORM ROOF DRAINAGE (4" Roof Drain RD-1 → Vertical Cast-Iron Leader → Buried Exterior West Storm Connection to Site Storm Trunk) ----
    // P-102 keeps the buried main on L1 after the coincident preliminary grade is retired.
    { type: "create_level", levelId: "A-grade", name: "Preliminary grade", elevationMm: 0 },
    {
      type: "route_run",
      idPrefix: "storm-rd1",
      levelId: "L1",
      domain: "pipe",
      size: castIron(4),
      elevationMm: -1000,
      slopeInPerFt: 0.125,
      system: PLUMB_STORM_SYS,
      from: { kind: "part", partId: "rd-1", connectorId: "out" },
      points: [
        { x: Math.round(35.25 * FT), y: Math.round(25.2 * FT), elevationMm: -1000 },
        { x: Math.round(-10.0 * FT), y: Math.round(25.2 * FT), elevationMm: -1000 },
        { x: Math.round(-13.0 * FT), y: Math.round(25.2 * FT), elevationMm: -1600 },
      ],
    },
    { type: "delete_elements", ids: ["A-grade"], policy: "refuse" },

    // ---- CONDENSATE DRAINAGE (Condensing Tankless WH-2 → Calcium Carbonate Neutralizer CN-1 → Indirect Floor Drain Stub) ----
    {
      type: "route_run",
      idPrefix: "cond-wh2",
      levelId: "L1",
      domain: "pipe",
      size: pvc(0.75),
      elevationMm: Math.round(2.5 * FT),
      system: COND_SYS,
      from: { kind: "part", partId: "wh-2", connectorId: "condensate" },
      points: [
        { x: Math.round(7.5 * FT) + 45, y: Math.round(19.6 * FT), elevationMm: Math.round(2.5 * FT) },
      ],
      to: { kind: "part", partId: "cn-1", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "cond-cn1-out",
      levelId: "L1",
      domain: "pipe",
      size: pvc(0.75),
      elevationMm: Math.round(2.5 * FT),
      system: COND_SYS,
      from: { kind: "part", partId: "cn-1", connectorId: "out" },
      points: [
        { x: Math.round(10.25 * FT), y: Math.round(19.6 * FT), elevationMm: Math.round(2.5 * FT) },
        { x: Math.round(10.25 * FT), y: Math.round(19.6 * FT), elevationMm: 150 },
      ],
    },

    // ---- FUEL GAS (Buried 25 PSI Street Service → Vertical Riser w/ Utility Regulator GR-SVC (25 PSI → 2 PSI) → GM-1 → Line Regulator GR-1 (2 PSI → 7" w.c.) → WH-2 & RTU-1 w/ Sediment Traps!) ----
    {
      type: "route_run",
      idPrefix: "gas-street",
      levelId: "L1",
      domain: "pipe",
      size: blackSteel(1.25),
      elevationMm: -950,
      system: GAS_SYS,
      points: [
        { x: Math.round(-10.0 * FT), y: Math.round(8.2 * FT), elevationMm: -950 },
        { x: Math.round(-1.2 * FT), y: Math.round(8.2 * FT), elevationMm: -950 },
      ],
      to: { kind: "part", partId: "gr-svc", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "gas-meter-feed",
      elevationMm: Math.round(457 + 18 * IN * 0.92),
      levelId: "L1",
      domain: "pipe",
      size: blackSteel(1.25),
      system: GAS_SYS,
      from: { kind: "part", partId: "gr-svc", connectorId: "out" },
      points: [
        { x: Math.round(-1.2 * FT), y: Math.round(8.2 * FT), elevationMm: Math.round(457 + 18 * IN * 0.92) },
      ],
      to: { kind: "part", partId: "gm-1", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "gas-main-2psi",
      levelId: "L1",
      domain: "pipe",
      size: blackSteel(1.25),
      system: GAS_SYS,
      from: { kind: "part", partId: "gm-1", connectorId: "out" },
      points: [
        { x: Math.round(-1.2 * FT), y: Math.round(11.2 * FT), elevationMm: Math.round(457 + 18 * IN * 0.92) },
        { x: Math.round(1.0 * FT), y: Math.round(11.2 * FT), elevationMm: Math.round(457 + 18 * IN * 0.92) },
        { x: Math.round(1.0 * FT), y: Math.round(9.8 * FT), elevationMm: Math.round(457 + 18 * IN * 0.92) },
        { x: Math.round(1.0 * FT), y: Math.round(9.8 * FT), elevationMm: 2600 },
      ],
      to: { kind: "part", partId: "gr-1", connectorId: "in" },
    },
    // Sleeves for the header. The rated core requires a listed firestop assembly by submittal.
    ...["w-l1-core", "w-l1-studio-div"].map((hostId): Command => ({
      type: "create_hosted", elementId: `gas-opening-${hostId}`, kind: "opening", openingType: "opening", hostId,
      side: 1, s: Math.round(8.2 * FT), size: { widthMm: 102, heightMm: 102 },
      values: { [OPENING_SILL_KEY]: 2949, [OPENING_SHAPE_KEY]: "round" },
    })),
    {
      type: "route_run",
      idPrefix: "gas-7in-hdr",
      levelId: "L1",
      domain: "pipe",
      size: blackSteel(1.25),
      elevationMm: 2600,
      system: GAS_SYS,
      from: { kind: "part", partId: "gr-1", connectorId: "out" },
      points: [
        { x: Math.round(12.0 * FT), y: Math.round(9.8 * FT), elevationMm: 2600 },
        { x: Math.round(12.0 * FT), y: Math.round(8.2 * FT), elevationMm: 2600 },
        { x: Math.round(12.0 * FT), y: Math.round(8.2 * FT), elevationMm: 3000 },
        { x: 13750, y: Math.round(8.2 * FT), elevationMm: 3000 },
        { x: 13750, y: 3700, elevationMm: 3000 },
      ],
      to: { kind: "part", partId: "rtu-1", connectorId: "g" },
    },
    {
      type: "set_system_design",
      systemId: "sys-gas",
      design: {
        pipe: {
          gasType: "natural",
          inletPressureInWc: 55.4,
          allowableDropInWc: 27.7,
          gasSizing: "longest_run",
        },
      },
    },
    // Match monochrome CAD plan & legend line style for Fuel Gas (black dash-dot with inline G code)
    {
      type: "set_system_graphics",
      systemId: "sys-gas",
      colour: "#111111",
      pattern: "dash_dot",
    },
  ]);

  const gas7inMepSeg = findSeg(m, "gas-7in-hdr", (s) => Math.abs(s.start.z - 2600) < 20 && Math.abs(s.end.x - s.start.x) > 500);
  const gasRtuRiserSeg = findSeg(m, "gas-7in-hdr", (s) => Math.abs(s.end.z - s.start.z) > 500);
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "gas-wh2",
      levelId: "L1",
      domain: "pipe",
      size: blackSteel(1),
      elevationMm: 2600,
      system: GAS_SYS,
      from: { kind: "run_branch", segmentId: gas7inMepSeg },
      points: [
        { x: Math.round(7.5 * FT) - 45, y: Math.round(9.8 * FT), elevationMm: 2600 },
        { x: Math.round(7.5 * FT) - 45, y: Math.round(18.6 * FT), elevationMm: 2600 },
        { x: Math.round(7.5 * FT) - 45, y: Math.round(18.6 * FT), elevationMm: 1000 },
        { x: Math.round(7.5 * FT) - 45, y: Math.round(19.6 * FT), elevationMm: 1000 },
      ],
      to: { kind: "part", partId: "wh-2", connectorId: "g" },
    },
    // Inline sediment trap / drip leg on vertical riser to RTU-1 (IFGC 408.4)
    { type: "place_run_accessory", accessoryId: "drip-rtu1", segmentId: gasRtuRiserSeg, atMm: 330, family: "pipe.gas.drip_leg" },
  ]);

  const gasWh2DropSeg = findSeg(m, "gas-wh2", (s) => Math.abs(s.end.z - s.start.z) > 500);
  m = runCmds(m, [
    // Inline sediment trap / drip leg on vertical drop to WH-2 (IFGC 408.4)
    { type: "place_run_accessory", accessoryId: "drip-wh2", segmentId: gasWh2DropSeg, atMm: 1200, family: "pipe.gas.drip_leg" },
    // Category IV condensing flue & combustion air intake from WH-2 out west exterior wall (IFGC 501.2 / 304)
    {
      type: "route_run",
      idPrefix: "wh2-flue",
      levelId: "L1",
      domain: "duct",
      size: { shape: "round", diameter: 3 * IN },
      elevationMm: 3060,
      system: EA_SYS,
      from: { kind: "part", partId: "wh-2", connectorId: "flue" },
      points: [
        { x: Math.round(7.5 * FT) - 85, y: Math.round(19.6 * FT), elevationMm: 3060 },
        { x: Math.round(7.5 * FT) - 85, y: Math.round(16.8 * FT), elevationMm: 3060 },
      ],
    },
  ]);

  // The flue's run out through the west wall continues from its open end, turning right on that end
  // (`turnAtStart`, routes.along({ turnAtStart: true }) in the script kit): the elbow sits on the end, with no straight piece first.
  const flueSouthSeg = findSeg(m, "wh2-flue", (s) => Math.abs(s.end.y - Math.round(16.8 * FT)) < 1 && Math.abs(s.end.z - s.start.z) < 1);
  m = runCmds(m, [
    {
      type: "route_run",
      idPrefix: "wh2-flue-out",
      levelId: "L1",
      domain: "duct",
      size: { shape: "round", diameter: 3 * IN },
      system: EA_SYS,
      from: { kind: "run_end", elementId: flueSouthSeg, port: "end" },
      turnAtStart: true,
      points: [pt(-0.6 * FT, 16.8 * FT)],
    },
    {
      type: "route_run",
      idPrefix: "wh2-intake",
      levelId: "L1",
      domain: "duct",
      size: { shape: "round", diameter: 3 * IN },
      elevationMm: 2950,
      system: { id: "sys-oa", kind: "outside_air" as const, name: "Combustion & Outdoor Air" },
      from: { kind: "part", partId: "wh-2", connectorId: "intake" },
      points: [
        { x: Math.round(7.5 * FT) + 85, y: Math.round(19.6 * FT), elevationMm: 2950 },
        { x: Math.round(7.5 * FT) + 85, y: Math.round(15.8 * FT), elevationMm: 2950 },
        { x: Math.round(-0.6 * FT), y: Math.round(15.8 * FT), elevationMm: 2950 },
      ],
    },
  ]);

  // =========================================================================
  // 6. ELECTRICAL — MEP Room 101 Distribution + Full Circuiting (RTU-1, WH-1, EF-1, Lighting, Receptacles)
  //                 Zero-clash coordinated lighting + bronze exterior wall sconces!
  // =========================================================================
  m = runCmds(m, [
    // Distribution gear inside MEP / Electrical Room 101 — MDP & HP-1 sit adjacent so their NEC 110.26 working clearances merge cleanly!
    { type: "place_part", partId: "mdp", typeId: swb.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-w", stationMm: Math.round(4.2 * FT), side: -1 }, mark: "MDP", values: { available_fault_current: 42000, aic: 65000 } },
    { type: "place_part", partId: "hp-1", typeId: hpnl.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-w", stationMm: Math.round(7.1 * FT), side: -1 }, offsetMm: 300, mark: "HP-1", values: { aic: 42000 } },
    { type: "place_part", partId: "sd-1e", typeId: "showcase-enclosed-breaker", partType: discBreaker, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(6.8 * FT), side: 1 }, mark: "SD-1(E)" },
    { type: "place_part", partId: "sd-2d", typeId: discFused.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(5.0 * FT), side: 1 }, mark: "SD-2(D)" },
    // Local NEMA 3R non-fused disconnect wall-mounted on the East Roof parapet beside RTU-1 (NEC 440.14 within sight of equipment)
    { type: "place_part", partId: "disc-rtu-1", typeId: discNf30.id, levelId: "L2", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l2-para-e", stationMm: Math.round(19.0 * FT), side: 1 }, offsetMm: Math.round(16 * IN), mark: "SD-RTU-1", values: { panel_name: "SD-RTU-1", serves: "RTU-1" } },
    { type: "place_part", partId: "t-1", typeId: xfmr.id, levelId: "L1", position: pt(15.2 * FT, 2.1 * FT), mark: "T-1", values: { impedance_pct: 4.5 } },
    { type: "place_part", partId: "lp-1", typeId: lpnl.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(10.5 * FT), side: 1 }, mark: "LP-1", values: { aic: 22000 } },

    // Wall-face NEC-spaced receptacles (mounted on the room-facing side, clear of MDP/HP-1, windows & lavatory marks!)
    { type: "place_part", partId: "rec-101", typeId: gfci.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-w", stationMm: Math.round(1.5 * FT), side: -1 }, offsetMm: Math.round(18 * IN), mark: "GFCI-M1" },
    { type: "place_part", partId: "rec-102", typeId: gfci.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-wet", stationMm: Math.round(16.6 * FT), side: 1 }, offsetMm: Math.round(44 * IN), mark: "GFCI-R1" },
    { type: "place_part", partId: "rec-103", typeId: gfci.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(12.2 * FT), side: -1 }, offsetMm: Math.round(44 * IN), mark: "GFCI-K1" },
    { type: "place_part", partId: "rec-104", typeId: gfci.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(17.8 * FT), side: -1 }, offsetMm: Math.round(44 * IN), mark: "GFCI-K2" },
    // E-101: set out R-17 from the rough wall end, then trim the divider
    // back to the perimeter. Its station drops to 900 mm, its box stays put.
    { type: "move_line_end", elementId: "w-l1-studio-div", end: "start", to: pt(W_MAIN, -100), disjoin: true },
    { type: "place_part", partId: "rec-remap", typeId: rec.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-studio-div", stationMm: 1000, side: -1, faceOffsetMm: 20 }, offsetMm: Math.round(18 * IN), mark: "R-17" },
    { type: "move_line_end", elementId: "w-l1-studio-div", end: "start", to: pt(W_MAIN, 0), disjoin: true },
    { type: "place_part", partId: "rec-105", typeId: "showcase-recessed-duplex", partType: {
      ...rec.definition, typeName: "Recessed duplex, 50 mm box", source: { kind: "script" },
      typeValues: { ...rec.definition.typeValues, wall_recess_width: 60, wall_recess_height: 100, wall_recess_depth: 50, wall_recess_offset: 0 },
      geometry: [
        { kind: "box", center: [0, -25, 0], size: [55, 50, 95] },
        { kind: "box", center: [0, 3, 0], size: [70, 6, 115] },
      ],
      connectors: rec.definition.connectors.map(port => ({ ...port, position: [0, -50, 0] as [number, number, number] })),
    }, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(3.0 * FT), side: -1 }, offsetMm: Math.round(18 * IN), mark: "R-01" },
    { type: "place_part", partId: "rec-106", typeId: rec.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-studio-div", stationMm: Math.round(5.5 * FT), side: 1 }, offsetMm: Math.round(18 * IN), mark: "R-02" },
    { type: "place_part", partId: "rec-ifc", typeId: rec.id, levelId: "L1", position: studioDevice, offsetMm: Math.round(18 * IN), mark: "R-IFC" },
    { type: "set_part_host", ids: ["rec-ifc"], host: studioSnap.host, seat: true },
    { type: "place_part", partId: "rec-107", typeId: rec.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-studio-div", stationMm: Math.round(17.5 * FT), side: 1 }, offsetMm: Math.round(18 * IN), mark: "R-03" },
    // Stagger Q-01 to station 8.2' on east face so it never collides with R-02 (5.5' on west face)!
    { type: "place_part", partId: "rec-108", typeId: quad.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-studio-div", stationMm: Math.round(8.2 * FT), side: -1 }, offsetMm: Math.round(18 * IN), mark: "Q-01" },
    { type: "place_part", partId: "rec-109", typeId: quad.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-studio-div", stationMm: Math.round(17.5 * FT), side: -1 }, offsetMm: Math.round(18 * IN), mark: "Q-02" },
    { type: "place_part", partId: "rec-110", typeId: rec.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-e-solid", stationMm: Math.round(1.2 * FT), side: 1 }, offsetMm: Math.round(18 * IN), mark: "R-04" },
    // R-05 placed cleanly east of W103 (W103 is centered at station 5.5' w/ 8' width -> 1.5'..9.5', so station 11.2' is completely clear!)
    { type: "place_part", partId: "rec-111", typeId: rec.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-n-east", stationMm: Math.round(11.2 * FT), side: -1 }, offsetMm: Math.round(18 * IN), mark: "R-05" },
    { type: "place_part", partId: "rec-112", typeId: quad.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-print-w", stationMm: Math.round(4.0 * FT), side: -1 }, offsetMm: Math.round(18 * IN), mark: "Q-03" },
    // Level 2 Conference 201 & Mezzanine Loft 203 convenience receptacles
    { type: "place_part", partId: "rec-201", typeId: rec.id, levelId: "L2", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l2-core", stationMm: Math.round(6.0 * FT), side: 1 }, offsetMm: Math.round(18 * IN), mark: "R-201" },
    { type: "place_part", partId: "rec-202", typeId: quad.id, levelId: "L2", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l2-core", stationMm: Math.round(16.0 * FT), side: -1 }, offsetMm: Math.round(18 * IN), mark: "Q-201" },
    { type: "place_part", partId: "rec-203", typeId: gfci.id, levelId: "L2", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l2-wet", stationMm: Math.round(16.4 * FT), side: 1 }, offsetMm: Math.round(44 * IN), mark: "GFCI-R2" },
    // Floor-hosted duplex & quad floor boxes (slab/floor-mounted without requiring a wall host)
    { type: "place_part", partId: "fb-studio-1", typeId: floorRec.id, levelId: "L1", position: pt(42.5 * FT, 9.0 * FT), mark: "FB-1" },
    { type: "place_part", partId: "fb-conf-1", typeId: floorQuad.id, levelId: "L2", position: pt(9.0 * FT, 10.5 * FT), mark: "FB-2" },
    // Special-purpose NEMA 6-20R (240V), Twist-Lock (L6-20R), and Hardwired Equipment Connection symbols (cleanly separated along Print Room wall)
    { type: "place_part", partId: "rec-240v", typeId: nema620.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-print-w", stationMm: Math.round(3.5 * FT), side: -1 }, offsetMm: Math.round(18 * IN), mark: "R-240V" },
    { type: "place_part", partId: "rec-tl", typeId: twistLock.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-print-w", stationMm: Math.round(6.0 * FT), side: -1 }, offsetMm: Math.round(18 * IN), mark: "R-TL" },
    { type: "place_part", partId: "hw-mep-1", typeId: hardwired.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(3.0 * FT), side: 1 }, offsetMm: Math.round(48 * IN), mark: "EC-1" },

    // Lighting Control Devices (0-10V dimmers, 3-way travelers, ceiling occupancy sensor, exterior photocell/timeclock)
    { type: "place_part", partId: "sw-a1", typeId: swD.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(21.5 * FT), side: -1 }, offsetMm: Math.round(44 * IN), mark: "SW-A1", values: { switch_leg: "a", control_type: "0-10v" } },
    { type: "place_part", partId: "sw-b1", typeId: sw3.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-studio-div", stationMm: Math.round(13.5 * FT), side: -1 }, offsetMm: Math.round(44 * IN), mark: "SW-B1", values: { switch_leg: "b", control_type: "0-10v" } },
    { type: "place_part", partId: "sw-b2", typeId: sw3.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-print-w", stationMm: Math.round(2.5 * FT), side: 1 }, offsetMm: Math.round(44 * IN), mark: "SW-B2", values: { switch_leg: "b", control_type: "0-10v" } },
    { type: "place_part", partId: "os-b1", typeId: occ.id, levelId: "L1", position: pt(49.5 * FT, 11.5 * FT), offsetMm: CEILING_Z, mark: "OS-1", values: { switch_leg: "b", control_type: "low_voltage" } },
    { type: "place_part", partId: "sw-c1", typeId: sw1.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(8.2 * FT), side: 1 }, offsetMm: Math.round(44 * IN), mark: "SW-C1", values: { switch_leg: "c", control_type: "line_voltage" } },
    { type: "place_part", partId: "sw-d1", typeId: sw1.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-core", stationMm: Math.round(15.0 * FT), side: 1 }, offsetMm: Math.round(44 * IN), mark: "PC-1", values: { switch_leg: "d", control_type: "low_voltage" } },
    { type: "place_part", partId: "sw-e1", typeId: swD.id, levelId: "L2", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l2-core", stationMm: Math.round(6.75 * FT), side: 1 }, offsetMm: Math.round(44 * IN), mark: "SW-E1", values: { switch_leg: "e", control_type: "0-10v" } },

    // ZERO-CLASH Coordinated Recessed LED Luminaires (277V from HP-1) — photometrically verified for IES normal & NFPA 101 egress!
    // Zone A — Reception & Break 103 architectural downlight grid (clear of col-l1-1 (26,14), SD-3/4, RG-2!)
    { type: "place_part", partId: "lt-1", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(20.5 * FT, 3.0 * FT), offsetMm: CEILING_Z, mark: "F1-1", values: { switch_leg: "a", control_type: "0-10v", type_mark: "F1" } },
    { type: "place_part", partId: "lt-2", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(26.0 * FT, 3.0 * FT), offsetMm: CEILING_Z, mark: "F1-2", values: { switch_leg: "a", control_type: "0-10v", type_mark: "F1" } },
    { type: "place_part", partId: "lt-3", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(31.5 * FT, 3.0 * FT), offsetMm: CEILING_Z, mark: "F1-3", values: { switch_leg: "a", control_type: "0-10v", emergency: true, emergency_mode: "switched", type_mark: "F1E" } },
    { type: "place_part", partId: "lt-16", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(20.5 * FT, 9.25 * FT), offsetMm: CEILING_Z, mark: "F1-4", values: { switch_leg: "a", control_type: "0-10v", emergency: true, emergency_mode: "switched", type_mark: "F1E" } },
    { type: "place_part", partId: "lt-17", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(32 * FT, 9.25 * FT), offsetMm: CEILING_Z, mark: "F1-5", values: { switch_leg: "a", control_type: "0-10v", type_mark: "F1" } },
    { type: "place_part", partId: "lt-13", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(20.5 * FT, 17.5 * FT), offsetMm: CEILING_Z, mark: "F1-6", values: { switch_leg: "a", control_type: "0-10v", type_mark: "F1" } },
    { type: "place_part", partId: "lt-14", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(26.0 * FT, 17.5 * FT), offsetMm: CEILING_Z, mark: "F1-7", values: { switch_leg: "a", control_type: "0-10v", emergency: true, emergency_mode: "switched", type_mark: "F1E" } },
    { type: "place_part", partId: "lt-15", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(23.5 * FT, 22.5 * FT), offsetMm: CEILING_Z, mark: "F1-8", values: { switch_leg: "a", control_type: "0-10v", type_mark: "F1" } },
    { type: "place_part", partId: "lt-18", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(20.5 * FT, 24.5 * FT), offsetMm: CEILING_Z, mark: "F1-9", values: { switch_leg: "a", control_type: "0-10v", emergency: true, emergency_mode: "unswitched", type_mark: "F1E" } },
    { type: "place_part", partId: "lt-19", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(26.5 * FT, 24.5 * FT), offsetMm: CEILING_Z, mark: "F1-10", values: { switch_leg: "a", control_type: "0-10v", emergency: true, emergency_mode: "unswitched", type_mark: "F1E" } },
    { type: "place_part", partId: "lt-20", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(34.95 * FT, 23.5 * FT), offsetMm: Math.round(10.8 * FT), mark: "F1-11", values: { switch_leg: "a", control_type: "0-10v", emergency: true, emergency_mode: "unswitched", type_mark: "F1E" } },
    // Suspended linear task pendants over 8'-6" Oak Kitchenette Counter (FDA/IES 50 fc food-prep) & Quartz Break Island (30+ fc) — clear of Grid 2B column!
    { type: "place_part", partId: "lt-kit-1", typeId: linearPendant.id, levelId: "L1", position: pt(19.4 * FT, 11.7 * FT), offsetMm: Math.round(7.5 * FT), rotationDeg: 90, mark: "F3-5", values: { switch_leg: "a", control_type: "0-10v", type_mark: "F3" } },
    { type: "place_part", partId: "lt-kit-2", typeId: linearPendant.id, levelId: "L1", position: pt(19.4 * FT, 17.3 * FT), offsetMm: Math.round(7.5 * FT), rotationDeg: 90, mark: "F3-6", values: { switch_leg: "a", control_type: "0-10v", type_mark: "F3" } },
    { type: "place_part", partId: "lt-isl-1", typeId: linearPendant.id, levelId: "L1", position: pt(26.5 * FT, 9.5 * FT), offsetMm: Math.round(7.5 * FT), rotationDeg: 0, mark: "F3-7", values: { switch_leg: "a", control_type: "0-10v", type_mark: "F3" } },

    // Zone B — Design Studio 104 2×4 volumetric LED troffers seated DEAD-CENTER in exact 2'×4' ACT cloud tiles (origin 36', 2')!
    { type: "place_part", partId: "lt-4", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(42 * FT, 3 * FT), offsetMm: CEILING_Z, mark: "F2-1", values: { switch_leg: "b", control_type: "0-10v", emergency: true, emergency_mode: "unswitched", type_mark: "F2E" } },
    { type: "place_part", partId: "lt-5", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(50.0 * FT, 5.0 * FT), offsetMm: CEILING_Z, mark: "F2-2", values: { switch_leg: "b", control_type: "0-10v", type_mark: "F2" } },
    { type: "place_part", partId: "lt-21", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(42 * FT, 13 * FT), offsetMm: CEILING_Z, mark: "F2-3", values: { switch_leg: "b", control_type: "0-10v", type_mark: "F2" } },
    { type: "place_part", partId: "lt-22", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(50 * FT, 13 * FT), offsetMm: CEILING_Z, mark: "F2-4", values: { switch_leg: "b", control_type: "0-10v", type_mark: "F2" } },
    { type: "place_part", partId: "lt-6", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(42 * FT, 17 * FT), offsetMm: CEILING_Z, mark: "F2-5", values: { switch_leg: "b", control_type: "0-10v", type_mark: "F2" } },
    { type: "place_part", partId: "lt-7", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(50.0 * FT, 17.0 * FT), offsetMm: CEILING_Z, mark: "F2-6", values: { switch_leg: "b", control_type: "0-10v", emergency: true, emergency_mode: "switched", type_mark: "F2E" } },
    { type: "place_part", partId: "lt-23", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(42.0 * FT, 21.0 * FT), offsetMm: CEILING_Z, mark: "F2-7", values: { switch_leg: "b", control_type: "0-10v", type_mark: "F2" } },
    { type: "place_part", partId: "lt-24", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(40.5 * FT, 24.5 * FT), offsetMm: CEILING_Z, mark: "F2-8", values: { switch_leg: "b", control_type: "0-10v", type_mark: "F2" } },
    // Print / Plotter 105 centered troffer (8'-6" ACT ceiling for task illuminance >= 20 fc)
    { type: "place_part", partId: "lt-8", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(51.5 * FT, 24.5 * FT), offsetMm: Math.round(8.5 * FT), mark: "F2-9", values: { switch_leg: "b", control_type: "0-10v", type_mark: "F2" } },

    // Zone C — MEP Room 101 evenly spaced working-aisle troffers + Restroom 102 downlights (clear of EG-2 at 11.6, 25.2!)
    { type: "place_part", partId: "lt-9", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(9.0 * FT, 4.5 * FT), offsetMm: Math.round(10.5 * FT), mark: "F2-10", values: { switch_leg: "c", control_type: "line_voltage", type_mark: "F2" } },
    { type: "place_part", partId: "lt-10", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(9.0 * FT, 11.0 * FT), offsetMm: Math.round(10.5 * FT), mark: "F2-11", values: { switch_leg: "c", control_type: "line_voltage", emergency: true, emergency_mode: "unswitched", type_mark: "F2E" } },
    { type: "place_part", partId: "lt-9b", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L1", position: pt(9.0 * FT, 17.5 * FT), offsetMm: Math.round(10.5 * FT), mark: "F2-12", values: { switch_leg: "c", control_type: "line_voltage", type_mark: "F2" } },
    { type: "place_part", partId: "lt-11", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(3.5 * FT, 24.5 * FT), offsetMm: Math.round(9.0 * FT), mark: "F1-12", values: { switch_leg: "c", control_type: "line_voltage", type_mark: "F1" } },
    { type: "place_part", partId: "lt-11b", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(7.5 * FT, 25.5 * FT), offsetMm: Math.round(9.0 * FT), mark: "F1-13", values: { switch_leg: "c", control_type: "line_voltage", type_mark: "F1" } },
    { type: "place_part", partId: "lt-12b", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(14.8 * FT, 26.0 * FT), offsetMm: Math.round(9.0 * FT), mark: "F1-14", values: { switch_leg: "c", control_type: "line_voltage", type_mark: "F1" } },
    { type: "place_part", partId: "lt-12", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(16.6 * FT, 24.5 * FT), offsetMm: Math.round(9.0 * FT), mark: "F1-15", values: { switch_leg: "c", control_type: "line_voltage", type_mark: "F1" } },

    // Level 2 — Conference 201 direct/indirect linear pendants, Restroom 202 downlights, Mezzanine Loft 203 troffers + Exit/EM Combo
    { type: "place_part", partId: "lt-201", typeId: linearPendant.id, levelId: "L2", position: pt(5.5 * FT, 6.0 * FT), offsetMm: Math.round(8.0 * FT), mark: "F3-1", values: { switch_leg: "e", control_type: "0-10v", type_mark: "F3" } },
    { type: "place_part", partId: "lt-202", typeId: linearPendant.id, levelId: "L2", position: pt(12.5 * FT, 6.0 * FT), offsetMm: Math.round(8.0 * FT), mark: "F3-2", values: { switch_leg: "e", control_type: "0-10v", type_mark: "F3" } },
    { type: "place_part", partId: "lt-203", typeId: linearPendant.id, levelId: "L2", position: pt(5.5 * FT, 15.0 * FT), offsetMm: Math.round(8.0 * FT), mark: "F3-3", values: { switch_leg: "e", control_type: "0-10v", type_mark: "F3" } },
    { type: "place_part", partId: "lt-204", typeId: linearPendant.id, levelId: "L2", position: pt(12.5 * FT, 15.0 * FT), offsetMm: Math.round(8.0 * FT), mark: "F3-4", values: { switch_leg: "e", control_type: "0-10v", type_mark: "F3" } },
    { type: "place_part", partId: "lt-205", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L2", position: pt(3.5 * FT, 24.5 * FT), offsetMm: Math.round(9.0 * FT), mark: "F1-16", values: { switch_leg: "e", control_type: "line_voltage", type_mark: "F1" } },
    { type: "place_part", partId: "lt-206", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L2", position: pt(8.0 * FT, 25.5 * FT), offsetMm: Math.round(9.0 * FT), mark: "F1-17", values: { switch_leg: "e", control_type: "line_voltage", type_mark: "F1" } },
    { type: "place_part", partId: "lt-207", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L2", position: pt(14.8 * FT, 26.0 * FT), offsetMm: Math.round(9.0 * FT), mark: "F1-18", values: { switch_leg: "e", control_type: "line_voltage", type_mark: "F1" } },
    { type: "place_part", partId: "lt-208", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L2", position: pt(16.6 * FT, 24.5 * FT), offsetMm: Math.round(9.0 * FT), mark: "F1-19", values: { switch_leg: "e", control_type: "line_voltage", type_mark: "F1" } },
    { type: "place_part", partId: "lt-209", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L2", position: pt(22.0 * FT, 5.5 * FT), offsetMm: Math.round(9.25 * FT), mark: "F2-13", values: { switch_leg: "e", control_type: "0-10v", emergency: true, emergency_mode: "switched", type_mark: "F2E" } },
    { type: "place_part", partId: "lt-210", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L2", position: pt(30.0 * FT, 5.5 * FT), offsetMm: Math.round(9.25 * FT), mark: "F2-14", values: { switch_leg: "e", control_type: "0-10v", type_mark: "F2" } },
    { type: "place_part", partId: "lt-211", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L2", position: pt(22.0 * FT, 15.5 * FT), offsetMm: Math.round(9.25 * FT), mark: "F2-15", values: { switch_leg: "e", control_type: "0-10v", type_mark: "F2" } },
    { type: "place_part", partId: "lt-212", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L2", position: pt(30.0 * FT, 15.5 * FT), offsetMm: Math.round(9.25 * FT), mark: "F2-16", values: { switch_leg: "e", control_type: "0-10v", emergency: true, emergency_mode: "unswitched", type_mark: "F2E" } },
    { type: "place_part", partId: "lt-213", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L2", position: pt(22.0 * FT, 23.0 * FT), offsetMm: Math.round(9.25 * FT), mark: "F2-17", values: { switch_leg: "e", control_type: "0-10v", emergency: true, emergency_mode: "unswitched", type_mark: "F2E" } },
    { type: "place_part", partId: "lt-214", typeId: SHOWCASE_TROFFER_2X4.id, levelId: "L2", position: pt(30.0 * FT, 23.0 * FT), offsetMm: Math.round(9.25 * FT), mark: "F2-18", values: { switch_leg: "e", control_type: "0-10v", type_mark: "F2" } },
    // Dedicated L2 stairwell emergency downlight centered inside the stairwell shaft above the U-stair mid-landing & upper flight (NFPA 101 3D tread compliance!)
    { type: "place_part", partId: "lt-215", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L2", position: pt(30.0 * FT, 20.3 * FT), offsetMm: Math.round(9.15 * FT), mark: "F1-20", values: { switch_leg: "e", control_type: "0-10v", emergency: true, emergency_mode: "unswitched", type_mark: "F1E" } },

    // Roof Mechanical R1 (rooftop room on the Roof level, sheet A-106)
    { type: "place_part", partId: "lt-r1", typeId: SHOWCASE_ROOF_DOWNLIGHT.id, levelId: "ROOF", position: pt(6.0 * FT, 10.0 * FT), offsetMm: Math.round(8.0 * FT), mark: "F1-21", values: { switch_leg: "e", control_type: "line_voltage", type_mark: "F1R" } },
    { type: "place_part", partId: "lt-r2", typeId: SHOWCASE_ROOF_DOWNLIGHT.id, levelId: "ROOF", position: pt(12.0 * FT, 10.0 * FT), offsetMm: Math.round(8.0 * FT), mark: "F1-22", values: { switch_leg: "e", control_type: "line_voltage", type_mark: "F1R" } },

    // Emergency Exit / Combo Units above Studio corridor door D104 & L2 Stair Head
    { type: "place_part", partId: "exit-1", typeId: exit.id, levelId: "L1", position: pt(34.5 * FT, 10.5 * FT), offsetMm: Math.round(8.5 * FT), mark: "EX-1", values: { emergency: true, emergency_mode: "unswitched", type_mark: "EX" } },
    { type: "place_part", partId: "exit-2", typeId: exitCombo.id, levelId: "L1", position: pt(26.5 * FT, 26.8 * FT), offsetMm: Math.round(8.5 * FT), mark: "EX-2", values: { emergency: true, emergency_mode: "unswitched", type_mark: "EXC" } },

    // Zone D — Exterior Architectural Dark-Bronze LED Wall Sconces (Lithonia WDGE2, Photocell/Timeclock + Exit Discharge EM!)
    { type: "place_part", partId: "wp-1", typeId: SHOWCASE_EXTERIOR_SCONCE.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-s-west", stationMm: Math.round(6.5 * FT), side: -1 }, offsetMm: Math.round(8.0 * FT), mark: "WP-1", values: { switch_leg: "d", control_type: "low_voltage", emergency: true, emergency_mode: "switched", type_mark: "WP" } },
    { type: "place_part", partId: "wp-2", typeId: SHOWCASE_EXTERIOR_SCONCE.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-n-main", stationMm: Math.round(4.0 * FT), side: 1 }, offsetMm: Math.round(8.0 * FT), mark: "WP-2", values: { switch_leg: "d", control_type: "low_voltage", emergency: true, emergency_mode: "switched", type_mark: "WP" } },
    { type: "place_part", partId: "wp-3", typeId: SHOWCASE_EXTERIOR_SCONCE.id, levelId: "L1", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l1-e-solid", stationMm: Math.round(9.5 * FT), side: -1 }, offsetMm: Math.round(8.0 * FT), mark: "WP-3", values: { switch_leg: "d", control_type: "low_voltage", emergency: false, emergency_mode: "none", type_mark: "WP" } },
    { type: "place_part", partId: "wp-4", typeId: SHOWCASE_BALCONY_SCONCE.id, levelId: "L2", position: pt(0, 0), host: { kind: "wall_face", elementId: "w-l2-s-cedar", stationMm: Math.round(3.0 * FT), side: -1 }, offsetMm: Math.round(7.5 * FT), mark: "WP-4", values: { switch_leg: "d", control_type: "low_voltage", emergency: false, emergency_mode: "none", type_mark: "WP1" } },
    // The storefront has no solid wall for a sconce, so the entry light is in the balcony soffit over D107's landing.
    { type: "place_part", partId: "lt-25", typeId: SHOWCASE_DOWNLIGHT_6.id, levelId: "L1", position: pt(26.0 * FT, -2.5 * FT), offsetMm: Math.round(10.85 * FT), mark: "F1-23", values: { switch_leg: "d", control_type: "low_voltage", emergency: true, emergency_mode: "switched", type_mark: "F1E" } },

    // Attach explicit IES LM-63 photometric profiles, LLF (0.90 × 0.92 = 0.828), and fictional 90-minute battery ratings for this demonstration only
    {
      type: "set_element_values",
      elementIds: ["lt-1", "lt-2", "lt-13", "lt-15", "lt-17", "lt-11", "lt-11b", "lt-12b", "lt-12", "lt-205", "lt-206", "lt-207", "lt-208", "lt-r1", "lt-r2"],
      values: { "electrical.photometric_profile": "downlight_6_led", "electrical.emergency_mode": "none", "electrical.lld": 0.9, "electrical.ldd": 0.92 },
    },
    {
      type: "set_element_values",
      elementIds: ["lt-3", "lt-14", "lt-16", "lt-18", "lt-19", "lt-20", "lt-215", "lt-25"],
      values: { "electrical.photometric_profile": "downlight_6_led", "electrical.emergency_mode": "battery_pack", "electrical.emergency_runtime_min": 90, "electrical.emergency_end_factor": 0.6, "electrical.emergency_lumens": 1400, "electrical.egress_fixture": true, "electrical.lld": 0.9, "electrical.ldd": 0.92 },
    },
    {
      type: "set_element_values",
      elementIds: ["lt-5", "lt-6", "lt-8", "lt-9", "lt-9b", "lt-21", "lt-22", "lt-23", "lt-24", "lt-210", "lt-211", "lt-214"],
      values: { "electrical.photometric_profile": "troffer_2x4_led", "electrical.emergency_mode": "none", "electrical.lld": 0.9, "electrical.ldd": 0.92 },
    },
    {
      type: "set_element_values",
      elementIds: ["lt-4", "lt-7", "lt-10", "lt-209", "lt-212", "lt-213"],
      values: { "electrical.photometric_profile": "troffer_2x4_led", "electrical.emergency_mode": "battery_pack", "electrical.emergency_runtime_min": 90, "electrical.emergency_end_factor": 0.6, "electrical.emergency_lumens": 1400, "electrical.egress_fixture": true, "electrical.lld": 0.9, "electrical.ldd": 0.92 },
    },
    {
      type: "set_element_values",
      elementIds: ["lt-201", "lt-202", "lt-203", "lt-204", "lt-kit-1", "lt-kit-2", "lt-isl-1"],
      values: { "electrical.photometric_profile": "linear_pendant_led", "electrical.emergency_mode": "none", "electrical.lld": 0.9, "electrical.ldd": 0.92 },
    },
    {
      type: "set_element_values",
      elementIds: ["exit-1"],
      values: { "electrical.emergency_role": "exit_sign", "electrical.emergency_mode": "battery_pack", "electrical.egress_fixture": true },
    },
    {
      type: "set_element_values",
      elementIds: ["exit-2"],
      values: { "electrical.emergency_role": "emergency_heads", "electrical.photometric_profile": "exit_combo_wall_pack", "electrical.emergency_mode": "battery_pack", "electrical.emergency_runtime_min": 90, "electrical.emergency_end_factor": 0.6, "electrical.emergency_lumens": 450, "electrical.egress_fixture": true, "electrical.lld": 0.95, "electrical.ldd": 0.95 },
    },
    {
      type: "set_element_values",
      elementIds: ["wp-1", "wp-2"],
      values: { "electrical.photometric_profile": "exterior_wall_pack_led", "electrical.emergency_mode": "battery_pack", "electrical.emergency_runtime_min": 90, "electrical.emergency_end_factor": 0.6, "electrical.emergency_lumens": 1800, "electrical.egress_fixture": true, "electrical.lld": 0.9, "electrical.ldd": 0.9 },
    },
    // ASHRAE 90.1 / IECC controlled studio workstation receptacles bound to Zone B (OS-1) via pack electrical control parameters
    {
      type: "set_element_values",
      elementIds: ["rec-110", "rec-111"],
      values: { "electrical.switch_leg": "b", "electrical.control_type": "low_voltage" },
    },
    {
      type: "set_element_values",
      elementIds: ["wp-3", "wp-4"],
      values: { "electrical.photometric_profile": "exterior_wall_pack_led", "electrical.emergency_mode": "none", "electrical.lld": 0.9, "electrical.ldd": 0.9 },
    },

    // Electrical Feeders (MDP → HP-1, MDP → T-1 → LP-1, MDP → Existing SD-1(E)) with NEC-sized copper conductors (live 3D length & AFC auto-calculated!)
    // The schedule on E-101 has one shared type and one single-use type.
    // LP-1 keeps its explicit conductor override when the shared type changes.
    {
      type: "save_catalog_entry",
      entry: {
        type: "feeder_type", mark: "F225", ratingA: 225, poles: 3,
        conductors: { sets: 1, phaseSize: "4/0", neutralSize: "4/0", groundSize: "4", material: "cu" },
        insulation: "THHN", conduit: { type: "EMT", tradeSize: "2-1/2" }, conduitBelowGrade: null, description: "Panel feeders",
      },
    },
    {
      type: "save_catalog_entry",
      entry: {
        type: "feeder_type", mark: "F125", ratingA: 125, poles: 3,
        conductors: { sets: 1, phaseSize: "1", groundSize: "6", material: "cu" },
        insulation: "THHN", conduit: { type: "RMC", tradeSize: "2" }, conduitBelowGrade: null, description: "Transformer primary",
      },
    },
    { type: "create_service_link", linkId: "fdr-hp1", sourceId: "mdp", positions: [1, 3, 5], electrical: { ratingA: 225, feederType: "F225" }, description: "Feeder to Panel HP-1 (480Y/277V)", members: [{ elementId: "hp-1", connector: "feeder" }] },
    { type: "create_service_link", linkId: "fdr-t1", sourceId: "mdp", positions: [2, 4, 6], electrical: { ratingA: 125, feederType: "F125" }, description: "Feeder to 75 kVA Transformer T-1", members: [{ elementId: "t-1" }] },
    { type: "create_service_link", linkId: "fdr-sd1e", sourceId: "mdp", positions: [7, 9, 11], electrical: { ratingA: 100, conductors: { sets: 1, phaseSize: "3", groundSize: "8", material: "cu" } }, description: "Existing Enclosed Breaker SD-1(E) (Halftone Phase Demo)", members: [{ elementId: "sd-1e" }] },
    { type: "create_service_link", linkId: "fdr-sd2d", sourceId: "mdp", positions: [8, 10, 12], electrical: { ratingA: 100, conductors: { sets: 1, phaseSize: "3", groundSize: "8", material: "cu" } }, description: "Demolished Fused Disconnect SD-2(D) (Dashed Demo Phase)", members: [{ elementId: "sd-2d" }] },
    { type: "create_service_link", linkId: "fdr-lp1", sourceId: "t-1", electrical: { ratingA: 225, feederType: "F225", conductors: { sets: 1, phaseSize: "4/0", neutralSize: "4/0", groundSize: "4", material: "cu" } }, description: "Secondary Feeder to Panel LP-1 (208Y/120V)", members: [{ elementId: "lp-1" }] },

    // Panel HP-1 (480Y/277V) Branch Circuits — EVERY heavy MEP & lighting load circuited (RTU-1 routed via local rooftop NEMA 3R disconnect SD-RTU-1 per NEC 440.14)!
    { type: "create_service_link", linkId: "ckt-hp-rtu", sourceId: "hp-1", positions: [1, 3, 5], electrical: { ratingA: 25 }, description: "RTU-1 via Local Disconnect SD-RTU-1", members: [{ elementId: "disc-rtu-1" }] },
    { type: "create_service_link", linkId: "ckt-disc-rtu1", sourceId: "disc-rtu-1", electrical: { ratingA: 25 }, description: "RTU-1 (Trane YHK072, 6 ton)", members: [{ elementId: "rtu-1" }] },
    { type: "create_service_link", linkId: "ckt-hp-wh", sourceId: "hp-1", positions: [2, 4, 6], electrical: { ratingA: 30 }, description: "WH-1 (A.O. Smith DRE-52 18 kW Electric Water Heater)", members: [{ elementId: "wh-1", connector: "power" }] },
    { type: "create_service_link", linkId: "ckt-hp-ltg1", sourceId: "hp-1", positions: [7], electrical: { ratingA: 20 }, description: "L1 Reception & Studio 277V Lighting + Emergency", members: [{ elementId: "lt-1", connector: "power" }, { elementId: "lt-2", connector: "power" }, { elementId: "lt-3", connector: "power" }, { elementId: "lt-16", connector: "power" }, { elementId: "lt-17", connector: "power" }, { elementId: "lt-13", connector: "power" }, { elementId: "lt-14", connector: "power" }, { elementId: "lt-15", connector: "power" }, { elementId: "lt-18", connector: "power" }, { elementId: "lt-19", connector: "power" }, { elementId: "lt-20", connector: "power" }, { elementId: "lt-kit-1", connector: "power" }, { elementId: "lt-kit-2", connector: "power" }, { elementId: "lt-isl-1", connector: "power" }, { elementId: "lt-4", connector: "power" }, { elementId: "lt-5", connector: "power" }, { elementId: "lt-21", connector: "power" }, { elementId: "lt-22", connector: "power" }, { elementId: "lt-6", connector: "power" }, { elementId: "lt-7", connector: "power" }, { elementId: "lt-23", connector: "power" }, { elementId: "lt-24", connector: "power" }, { elementId: "lt-8", connector: "power" }, { elementId: "exit-1" }, { elementId: "exit-2" }] },
    { type: "create_service_link", linkId: "ckt-hp-ltg2", sourceId: "hp-1", positions: [9], electrical: { ratingA: 20 }, description: "L1 MEP Room & Restroom 277V Lighting", members: [{ elementId: "lt-9", connector: "power" }, { elementId: "lt-10", connector: "power" }, { elementId: "lt-9b", connector: "power" }, { elementId: "lt-11", connector: "power" }, { elementId: "lt-11b", connector: "power" }, { elementId: "lt-12b", connector: "power" }, { elementId: "lt-12", connector: "power" }] },
    { type: "create_service_link", linkId: "ckt-hp-ltg3", sourceId: "hp-1", positions: [13], electrical: { ratingA: 20 }, description: "L2 Conference, Restroom, Mezzanine & Roof Mechanical 277V Lighting + Emergency", members: [{ elementId: "lt-201", connector: "power" }, { elementId: "lt-202", connector: "power" }, { elementId: "lt-203", connector: "power" }, { elementId: "lt-204", connector: "power" }, { elementId: "lt-205", connector: "power" }, { elementId: "lt-206", connector: "power" }, { elementId: "lt-207", connector: "power" }, { elementId: "lt-208", connector: "power" }, { elementId: "lt-209", connector: "power" }, { elementId: "lt-210", connector: "power" }, { elementId: "lt-211", connector: "power" }, { elementId: "lt-212", connector: "power" }, { elementId: "lt-213", connector: "power" }, { elementId: "lt-214", connector: "power" }, { elementId: "lt-215", connector: "power" }, { elementId: "lt-r1", connector: "power" }, { elementId: "lt-r2", connector: "power" }] },
    { type: "create_service_link", linkId: "ckt-hp-ext", sourceId: "hp-1", positions: [11], electrical: { ratingA: 20 }, description: "Exterior Wall Sconces & Entry Light VIA TIME CLOCK", members: [{ elementId: "wp-1", connector: "power" }, { elementId: "wp-2", connector: "power" }, { elementId: "wp-3", connector: "power" }, { elementId: "wp-4", connector: "power" }, { elementId: "lt-25", connector: "power" }] },

    // Panel LP-1 (208Y/120V) Branch Circuits — Receptacles, GFCIs, Studio Quads, Plotter, NEMA 240V/TL & Exhaust Fan EF-1!
    { type: "create_service_link", linkId: "ckt-lp-remap", sourceId: "lp-1", positions: [17], description: "Dedicated receptacle R-17", members: [{ elementId: "rec-remap" }] },
    { type: "create_service_link", linkId: "ckt-lp-gfci", sourceId: "lp-1", positions: [1], electrical: { ratingA: 20 }, description: "Kitchenette, Restroom & MEP GFCI Receptacles", members: [{ elementId: "rec-101" }, { elementId: "rec-102" }, { elementId: "rec-103" }, { elementId: "rec-104" }] },
    { type: "create_service_link", linkId: "ckt-lp-rec", sourceId: "lp-1", positions: [3], electrical: { ratingA: 20 }, description: "Reception & Perimeter Convenience Receptacles", members: [{ elementId: "rec-105" }, { elementId: "rec-106" }, { elementId: "rec-107" }, { elementId: "rec-110" }, { elementId: "rec-111" }] },
    { type: "create_service_link", linkId: "ckt-lp-studio", sourceId: "lp-1", positions: [5], electrical: { ratingA: 20, conductors: { sets: 1, phaseSize: "10", neutralSize: "10", groundSize: "10", material: "cu" } }, description: "Design Studio Workstations, Floor Box & Plotter Quads", members: [{ elementId: "rec-108" }, { elementId: "rec-109" }, { elementId: "rec-112" }, { elementId: "fb-studio-1" }] },
    { type: "create_service_link", linkId: "ckt-lp-ef1", sourceId: "lp-1", positions: [7], electrical: { ratingA: 15 }, description: "EF-1 (Project inline Indoor Inline Exhaust Fan)", members: [{ elementId: "ef-1" }] },
    { type: "create_service_link", linkId: "ckt-lp-l2", sourceId: "lp-1", positions: [9], electrical: { ratingA: 20 }, description: "Level 2 Conference Floor Box, Mezzanine & Restroom 202 Receptacles", members: [{ elementId: "rec-201" }, { elementId: "rec-202" }, { elementId: "rec-203" }, { elementId: "fb-conf-1" }] },
    { type: "create_service_link", linkId: "ckt-lp-240v", sourceId: "lp-1", positions: [11, 13], electrical: { ratingA: 20 }, description: "Studio 240V NEMA 6-20R, Twist-Lock & Hardwired Connection [BL]", members: [{ elementId: "rec-240v" }, { elementId: "rec-tl" }, { elementId: "hw-mep-1" }] },
    { type: "create_service_link", linkId: "ckt-lp-rp1", sourceId: "lp-1", positions: [15], electrical: { ratingA: 15 }, description: "RP-1 (DHW Recirculation Pump — Inline Bronze)", members: [{ elementId: "rp-1", connector: "power" }] },
  ]);

  // =========================================================================
  // 7. SAVED 2D / 3D VIEWS, SCHEDULES, LIVE DIAGRAMS & ARCH D PERMIT SET
  // =========================================================================
  // The building's fixtures, each in its room: the sheet details (P-001's valve, P-112's cleanouts) have fixtures in no room, and stay off it.
  const plumbingScheduleDef = { ...PLUMBING_FIXTURE_SCHEDULE, filters: [{ path: "room", op: "present" as const }] };
  const waterHeaterScheduleDef = {
    ...WATER_HEATER_SCHEDULE,
    columns: [
      ...WATER_HEATER_SCHEDULE.columns,
      { id: "cut_sheet", kind: "parameter" as const, path: "cut_sheet", heading: "CUT SHEET", hideWhenEmpty: true },
    ],
  };
  const pumpScheduleDef = {
    ...PUMP_SCHEDULE,
    columns: [
      ...PUMP_SCHEDULE.columns,
      { id: "cut_sheet", kind: "parameter" as const, path: "cut_sheet", heading: "CUT SHEET", hideWhenEmpty: true },
    ],
  };

  // Equipment on a stand: a spare water heater (WH-3) on an 18 in. stand over the Level 1 slab, placed with its slab host
  // and curb the way `equipment.place({ onSlab, curb })` does. The stand is drawn under its footprint and stored on the part
  // (`curbMm`). It states how high the unit stands, not what holds it: stand strength, anchorage, any pan and the clearances
  // are the engineer's. Free-standing and unpiped, so the plumbing around it is unchanged.
  const standHost = { kind: "slab" as const, elementId: "slab-l1-main" };
  m = runCmds(m, [
    { type: "place_part", partId: "wh-3", typeId: SHOWCASE_WATER_HEATER.id, levelId: "L1", position: pt(13.5 * FT, 13.0 * FT), mark: "WH-3", host: standHost, values: { room: "MEP / Electrical 101" } },
    { type: "set_part_host", ids: ["wh-3"], host: standHost, curbMm: 18 * 25.4 },
  ]);
  // The P-102 riser and isometric show the building, excluding the same separate worked examples.
  const dwvExampleSystems = [
    DWV_RULES_SYSTEM, DWV_MATERIAL_SYSTEM, ...AAV_SYSTEMS, MOVED_STACK_SYSTEM, DOUBLE_FITTINGS_SYSTEM, CLOSET_BEND_SYSTEM, CLOSET_BEND_VENT_SYSTEM,
    VENT_DEAD_LEG_SYSTEM, VENT_DEAD_LEG_DRAIN_SYSTEM, VENT_HEADER_SLOPE_SYSTEM, VENT_HEADER_SLOPE_DRAIN_SYSTEM,
    VENT_HEADER_SYSTEM, VENT_HEADER_DRAIN_SYSTEM, DOOR_CLEARANCE_SYSTEM, ...CLEANOUT_SYSTEMS,
  ];
  // Fire-alarm connectivity on Level 1: a control panel, two smoke detectors, a pull station and a horn/strobe,
  // an SLC for the initiating devices and an NAC for the notification appliance. Free-standing in the open
  // east bay, clear of the plumbing. Connectivity only (the fire-alarm-connectivity check finds this model whole);
  // no spacing, capacity, coverage or code check is implied.
  {
    const fa = (kind: string) => mustBuiltin(`builtin:fire-alarm-${kind}@1`);
    const facp = fa("control-panel"), smoke = fa("smoke-detector"), pull = fa("pull-station"), horn = fa("horn-strobe");
    m = runCmds(m, [
      { type: "save_part_types", types: [facp, smoke, pull, horn].map(({ id, definition }) => ({ typeId: id, definition })) },
      { type: "place_part", partId: "facp-1", typeId: facp.id, levelId: "L1", position: pt(31 * FT, 26 * FT), offsetMm: Math.round(4 * FT), mark: "FACP-1" },
      { type: "place_part", partId: "fa-sd-1", typeId: smoke.id, levelId: "L1", position: pt(24 * FT, 22 * FT), offsetMm: Math.round(9 * FT), mark: "FA-SD-1" },
      { type: "place_part", partId: "fa-sd-2", typeId: smoke.id, levelId: "L1", position: pt(28 * FT, 22 * FT), offsetMm: Math.round(9 * FT), mark: "FA-SD-2" },
      { type: "place_part", partId: "fa-ps-1", typeId: pull.id, levelId: "L1", position: pt(31 * FT, 22 * FT), offsetMm: Math.round(4 * FT), mark: "FA-PS-1" },
      { type: "place_part", partId: "fa-hs-1", typeId: horn.id, levelId: "L1", position: pt(26 * FT, 25 * FT), offsetMm: Math.round(7 * FT), mark: "FA-HS-1" },
    ]);
    m = withUpgradePolicy(() => true, () => runCmds(m, [
      { type: "create_service_link", linkId: "fa-slc-1", sourceId: "facp-1", adapter: "fire_alarm", members: [{ elementId: "fa-sd-1" }, { elementId: "fa-sd-2" }, { elementId: "fa-ps-1" }], description: "SLC-1", design: { fire_alarm: { name: "SLC-1", circuitType: "SLC" } } },
      { type: "create_service_link", linkId: "fa-nac-1", sourceId: "facp-1", adapter: "fire_alarm", members: [{ elementId: "fa-hs-1" }], description: "NAC-1", design: { fire_alarm: { name: "NAC-1", circuitType: "NAC" } } },
    ]));
  }

  // The Level 2 sanitary header's open east end (x = 16 ft), where the typical unit's sanitary load point ties in.
  const sanL2HeaderEastEnd = findSeg(m, "san-stack", (s) => s.start.z > H1 - 600 && Math.abs(s.end.x - Math.round(16.0 * FT)) < 2 && Math.abs(s.end.x - s.start.x) > 100);
  const stormLeader = findSeg(m, "storm-rd1", (s) => s.start.z > H1 / 2 && s.end.z < H1 / 2);
  const stormMain = findSeg(m, "storm-rd1", (s) => s.start.z < 0 && Math.abs(s.end.x - s.start.x) > 20 * FT);
  const kitchenDrain = findSeg(m, "san-ks1", (s) => s.start.z < 0 && Math.abs(s.end.x - s.start.x) > 500);
  const kitchenDrainTurn = findSeg(m, "san-ks1", (s) => s.start.z < 0 && Math.abs(s.end.y - s.start.y) > 500);

  m = runCmds(m, [
    // ---- First-Class View Templates (Kernel Bedrock — live-bound across discipline plans) ----
    {
      type: "create_view_template",
      viewTemplateId: "vt-arch-plan",
      name: "Arch — Floor Plan",
      description: "Standard architectural floor plan hiding MEP runs and equipment.",
      viewTypes: ["floor_plan"],
      locks: ["discipline", "category_overrides"],
      props: { discipline: "architecture", categoryOverrides: ARCH_HIDE_MEP },
    },
    {
      type: "create_view_template",
      viewTemplateId: "vt-mech-hvac",
      name: "Mech — HVAC Plan (Level Above)",
      description: "Mechanical floor plan using Revit-standard Level Above view top so overhead ductwork and air devices always cut cleanly.",
      viewTypes: ["floor_plan"],
      locks: ["discipline", "view_range", "visual_style", "category_overrides"],
      props: {
        discipline: "mechanical",
        visualStyle: "hidden_line",
        viewBottomMm: 0,
        cutHeightMm: Math.round(4 * FT),
        viewTopRef: "level_above",
        categoryOverrides: MECH_HIDE_NON_HVAC,
      },
    },
    {
      type: "create_view_template",
      viewTemplateId: "vt-elec-power",
      name: "Elec — Power Plan",
      description: "Electrical power plan locking orthogonal circuit graphics and clean device marks.",
      viewTypes: ["floor_plan"],
      locks: ["discipline", "annotations", "pack_props"],
      props: {
        discipline: "electrical",
        hideDeviceMarks: true,
        circuitGraphics: { style: "chamfered", hashMarksOn: "home_runs" },
      },
    },
    {
      type: "create_view_template",
      viewTemplateId: "vt-elec-lighting",
      name: "Elec — Lighting Plan",
      description: "Electrical lighting RCP locking orthogonal wiring and lighting visibility filters.",
      viewTypes: ["ceiling_plan"],
      locks: ["discipline", "category_overrides", "pack_props"],
      props: {
        discipline: "electrical",
        categoryOverrides: ELEC_LTG_HIDE,
        circuitGraphics: { style: "chamfered", hashMarksOn: "home_runs", switchLegs: false },
      },
    },
    {
      type: "create_view_template",
      viewTemplateId: "vt-plumb-water",
      name: "Plumb — Domestic Water Plan",
      description: "Plumbing domestic hot/cold water plan hiding DWV and non-plumbing trades.",
      viewTypes: ["floor_plan"],
      locks: ["discipline", "category_overrides"],
      props: { discipline: "plumbing", categoryOverrides: PLUMB_WATER_HIDE },
    },
    {
      type: "create_view_template",
      viewTemplateId: "vt-plumb-dwv",
      name: "Plumb — Sanitary, Vent & Storm Plan",
      description: "Plumbing sanitary, vent & storm DWV plan hiding pressurized water, gas, and non-plumbing trades.",
      viewTypes: ["floor_plan"],
      locks: ["discipline", "category_overrides"],
      props: { discipline: "plumbing", categoryOverrides: PLUMB_DWV_HIDE },
    },
    {
      type: "create_view_template",
      viewTemplateId: "vt-plumb-gas",
      name: "Plumb — Fuel Gas Plan",
      description: "Plumbing fuel gas plan hiding domestic water, DWV, and non-plumbing trades.",
      viewTypes: ["floor_plan"],
      locks: ["discipline", "category_overrides"],
      props: { discipline: "plumbing", categoryOverrides: PLUMB_GAS_HIDE },
    },

    // ---- Saved 3D Perspective Views (Realistic Hero + Interior Walkthroughs + MEP Cutaways) ----
    {
      type: "create_3d_view",
      viewId: "view-3d-hero",
      name: "3D Perspective — Unified Campus Hero (Buildings A & B)",
      projection: "perspective",
      camera: {
        eye: { x: Math.round(108 * FT), y: Math.round(-155 * FT), z: Math.round(92 * FT) },
        target: { x: Math.round(108 * FT), y: Math.round(32 * FT), z: Math.round(10 * FT) },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 40,
        orthoHeightMm: Math.round(110 * FT),
      },
    },
    {
      type: "set_view_properties",
      viewId: "view-3d-hero",
      props: {
        discipline: "architecture",
        visualStyle: "realistic",
        detailLevel: "fine",
        atmosphere: {
          lightingPreset: "noon",
          useSolarTime: true,
          localTimeHours: 13.5,
          dayOfYear: 172,
          hdriMode: "auto",
          exposureOffset: 0,
        },
      },
    },
    {
      type: "create_3d_view",
      viewId: "view-3d-realistic-exterior",
      name: "3D Realistic — Building A Architectural Exterior Hero",
      projection: "perspective",
      camera: {
        eye: { x: Math.round(74 * FT), y: Math.round(-34 * FT), z: Math.round(16 * FT) },
        target: { x: Math.round(28 * FT), y: Math.round(14 * FT), z: Math.round(9 * FT) },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 42,
        orthoHeightMm: Math.round(44 * FT),
      },
    },
    {
      type: "set_view_properties",
      viewId: "view-3d-realistic-exterior",
      props: {
        discipline: "architecture",
        visualStyle: "realistic",
        detailLevel: "fine",
        atmosphere: {
          lightingPreset: "afternoon",
          useSolarTime: true,
          localTimeHours: 16.5,
          dayOfYear: 172,
          hdriMode: "golden_hour",
          hdriAsBackground: true,
          exposureOffset: 0.1,
        },
      },
    },
    {
      type: "create_3d_view",
      viewId: "view-3d-walkthrough-reception",
      name: "3D Walkthrough — Reception & Lounge (Realistic Eye-Level)",
      projection: "perspective",
      camera: {
        eye: { x: Math.round(27.5 * FT), y: Math.round(2.6 * FT), z: Math.round(5.5 * FT) },
        target: { x: Math.round(23.2 * FT), y: Math.round(18.5 * FT), z: Math.round(4.4 * FT) },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 62,
        orthoHeightMm: Math.round(18 * FT),
      },
    },
    {
      type: "set_view_properties",
      viewId: "view-3d-walkthrough-reception",
      props: {
        discipline: "architecture",
        visualStyle: "realistic",
        detailLevel: "fine",
        atmosphere: {
          lightingPreset: "evening",
          useSolarTime: false,
          emitterDimmer: 1.25,
          emitterColorTempK: 3000,
          interiorSpotShadows: true,
          exposureOffset: 0.15,
        },
      },
    },
    // Walk north to stair-main. The low body stops short of the first riser.
    {
      type: "create_3d_view",
      viewId: "view-3d-walkthrough-low-body",
      name: "3D Walkthrough [Low body] — Stair 1 approach",
      walkProfile: { eyeHeightMm: 1200, bandsMm: [50, 250, 450, 740, 1100], maxStepMm: 13 },
      cropBox: { center: { x: Math.round(30 * FT), y: Math.round(18 * FT), z: 1800 }, halfSize: { x: 1950, y: 3200, z: 2000 }, rotationDeg: 0 },
      showCropBox: false,
      projection: "perspective",
      camera: {
        eye: { x: Math.round(31.8 * FT), y: Math.round(9 * FT), z: 1200 },
        target: { x: Math.round(31.8 * FT), y: Math.round(15.2 * FT), z: 300 },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 62,
        orthoHeightMm: 2400,
      },
    },
    {
      type: "create_3d_view",
      viewId: "view-3d-studio-table",
      name: "3D — Studio coffee table",
      projection: "perspective",
      camera: {
        eye: { x: 13450, y: 6030, z: 970 },
        target: { x: 12348, y: 6875, z: 245 },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 55,
        orthoHeightMm: 1600,
      },
    },
    { type: "set_view_properties", viewId: "view-3d-studio-table", props: { discipline: "architecture", visualStyle: "realistic", detailLevel: "fine" } },
    {
      type: "create_3d_view",
      viewId: "view-3d-walkthrough-studio",
      name: "3D Walkthrough — Design Studio Interior (Realistic Eye-Level)",
      projection: "perspective",
      camera: {
        eye: { x: Math.round(35.8 * FT), y: Math.round(3.2 * FT), z: Math.round(5.5 * FT) },
        target: { x: Math.round(48.5 * FT), y: Math.round(14.5 * FT), z: Math.round(4.6 * FT) },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 62,
        orthoHeightMm: Math.round(20 * FT),
      },
    },
    {
      type: "set_view_properties",
      viewId: "view-3d-walkthrough-studio",
      props: {
        discipline: "architecture",
        visualStyle: "realistic",
        detailLevel: "fine",
        atmosphere: {
          lightingPreset: "noon",
          hdriMode: "studio",
          hdriAsBackground: false,
          emitterDimmer: 1.0,
          emitterColorTempK: 4000,
          interiorSpotShadows: true,
        },
      },
    },
    {
      type: "create_3d_view",
      viewId: "view-3d-walkthrough-conference",
      name: "3D Walkthrough — Level 2 Conference & Mezzanine (Realistic)",
      projection: "perspective",
      camera: {
        eye: { x: Math.round(15.5 * FT), y: Math.round(4.0 * FT), z: Math.round(17.5 * FT) },
        target: { x: Math.round(6.5 * FT), y: Math.round(11.5 * FT), z: Math.round(15.6 * FT) },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 60,
        orthoHeightMm: Math.round(18 * FT),
      },
    },
    { type: "set_view_properties", viewId: "view-3d-walkthrough-conference", props: { discipline: "architecture", visualStyle: "realistic", detailLevel: "fine" } },
    {
      type: "create_3d_view",
      viewId: "view-3d-data-center",
      name: "3D Perspective — Building B Tier III Data Center",
      projection: "perspective",
      camera: {
        eye: { x: Math.round(172 * FT), y: Math.round(-72 * FT), z: Math.round(58 * FT) },
        target: { x: Math.round(172 * FT), y: Math.round(38 * FT), z: Math.round(8 * FT) },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 40,
        orthoHeightMm: Math.round(64 * FT),
      },
    },
    { type: "set_view_properties", viewId: "view-3d-data-center", props: { discipline: "architecture", visualStyle: "realistic", detailLevel: "fine" } },
    {
      type: "create_3d_view",
      viewId: "view-3d-mep",
      name: "3D Perspective — North-West MEP Core",
      projection: "perspective",
      camera: {
        eye: { x: Math.round(-36 * FT), y: Math.round(54 * FT), z: Math.round(34 * FT) },
        target: { x: Math.round(18 * FT), y: Math.round(14 * FT), z: Math.round(10 * FT) },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 42,
        orthoHeightMm: Math.round(36 * FT),
      },
    },
    {
      type: "create_3d_view",
      viewId: "view-3d-mep-core",
      name: "3D - Mechanical / Plumbing Core",
      projection: "perspective",
      cropBox: {
        center: { x: Math.round(9.5 * FT), y: Math.round(17.5 * FT), z: Math.round(5.5 * FT) },
        halfSize: { x: Math.round(11.5 * FT), y: Math.round(11.5 * FT), z: Math.round(7.5 * FT) },
        rotationDeg: 0,
      },
      cropView: true,
      showCropBox: false,
      camera: {
        eye: { x: Math.round(6.5 * FT), y: Math.round(3.5 * FT), z: Math.round(8.5 * FT) },
        target: { x: Math.round(11.5 * FT), y: Math.round(17.5 * FT), z: Math.round(4.0 * FT) },
        up: { x: 0, y: 0, z: 1 },
        fovDeg: 45,
        orthoHeightMm: Math.round(18 * FT),
      },
    },

    // ---- Starter Space Occupancy Tag Style (Architecture preset `general.space_occupancy`) ----
    (() => {
      const occPreset = tagStylePreset("general.space_occupancy");
      if (!occPreset) throw new Error("Missing Architecture starter preset general.space_occupancy");
      return {
        ...createTagStyleFromPreset(occPreset, "tst-space-occupancy", []),
        defaultFor: ["space" as const],
        mask: true,
      };
    })(),
    // ---- Mechanical Air-Terminal Pill Tag Style (`mechanical.terminal_pill_mark_cfm`: `S2 | 210` with vertical divider) ----
    (() => {
      const pillPreset = tagStylePreset("mechanical.terminal_pill_mark_cfm");
      if (!pillPreset) throw new Error("Missing Mechanical preset mechanical.terminal_pill_mark_cfm");
      return {
        ...createTagStyleFromPreset(pillPreset, "tst-terminal-pill", ["Space occupancy"]),
        mask: true,
      };
    })(),

    // ---- Architectural Views & Sheets (A-101 .. A-302) ----
    { type: "create_view", viewId: "view-plan-l1", name: "Level 1 — Floor Plan", viewType: "floor_plan", crop: { min: pt(-11 * FT, -11 * FT), max: pt(W_ALL + 11 * FT, D_ALL + 11 * FT) }, props: { level: "Level 1", scale: 48, viewTemplateId: "vt-arch-plan" } },
    { type: "create_view", viewId: "view-overlap-picks", name: "Overlapping pick review", viewType: "floor_plan", crop: { min: pt(21000, 10000), max: pt(27000, 16000) }, props: { level: "Level 1", scale: 24, viewTemplateId: "vt-arch-plan", phaseId: "phase-esc-1", phaseFilterId: "pf-all" } },
    { type: "create_view", viewId: "view-bulk-group-review", name: "Group assignment review", viewType: "floor_plan", crop: { min: pt(3100, 24800), max: pt(9100, 30000) }, props: { level: "Level 1", scale: 24, viewTemplateId: "vt-arch-plan", phaseId: "phase-esc-1", phaseFilterId: "pf-all" } },
    { type: "create_view", viewId: "view-type-swap", name: "Type swap: partition to 8 in CMU", viewType: "floor_plan", crop: { min: pt(-22600, 16900), max: pt(-17400, 19600) }, props: { level: "Level 1", scale: 48, viewTemplateId: "vt-arch-plan", phaseId: "phase-esc-1", phaseFilterId: "pf-all" } },
    { type: "create_view", viewId: "view-wall-gap", name: "Wall gap review", viewType: "floor_plan", crop: { min: pt(-1500, 15500), max: pt(7500, 22500) }, props: { level: "Level 1", scale: 24, viewTemplateId: "vt-arch-plan", phaseId: "phase-esc-1", phaseFilterId: "pf-all" } },
    { type: "create_view", viewId: "view-plan-l2", name: "Level 2 — Floor Plan", viewType: "floor_plan", crop: { min: pt(-4 * FT, -7 * FT), max: pt(W_ALL + 4 * FT, D_ALL + 4 * FT) }, props: { level: "Level 2", scale: 64, viewTemplateId: "vt-arch-plan" } },
    // Space occupancy tags on Level 1 & Level 2 Architectural Plans using `general.space_occupancy`
    { type: "add_drawing_item", itemId: "tag-sp-101-l1", ownerId: "view-plan-l1", shape: "tag", points: [pt(9.0 * FT, 8.0 * FT)], tag: { elementId: "sp-101", template: "fields", leader: false, mask: true, styleId: "tst-space-occupancy" } },
    { type: "add_drawing_item", itemId: "tag-sp-102-l1", ownerId: "view-plan-l1", shape: "tag", points: [pt(12.2 * FT, 25.4 * FT)], tag: { elementId: "sp-102", template: "fields", leader: false, mask: true, styleId: "tst-space-occupancy" } },
    { type: "add_drawing_item", itemId: "tag-sp-103-l1", ownerId: "view-plan-l1", shape: "tag", points: [pt(26.8 * FT, 5.2 * FT)], tag: { elementId: "sp-103", template: "fields", leader: false, mask: true, styleId: "tst-space-occupancy" } },
    { type: "add_drawing_item", itemId: "tag-sp-104-l1", ownerId: "view-plan-l1", shape: "tag", points: [pt(41.0 * FT, 13.0 * FT)], tag: { elementId: "sp-104", template: "fields", leader: false, mask: true, styleId: "tst-space-occupancy" } },
    { type: "add_drawing_item", itemId: "tag-sp-105-l1", ownerId: "view-plan-l1", shape: "tag", points: [pt(51.5 * FT, 24.5 * FT)], tag: { elementId: "sp-105", template: "fields", leader: false, mask: true, styleId: "tst-space-occupancy" } },
    { type: "add_drawing_item", itemId: "tag-sp-201-l2", ownerId: "view-plan-l2", shape: "tag", points: [pt(9.0 * FT, 15.5 * FT)], tag: { elementId: "sp-201", template: "fields", leader: false, mask: true, styleId: "tst-space-occupancy" } },
    { type: "add_drawing_item", itemId: "tag-sp-202-l2", ownerId: "view-plan-l2", shape: "tag", points: [pt(12.2 * FT, 25.4 * FT)], tag: { elementId: "sp-202", template: "fields", leader: false, mask: true, styleId: "tst-space-occupancy" } },
    { type: "add_drawing_item", itemId: "tag-sp-203-l2", ownerId: "view-plan-l2", shape: "tag", points: [pt(27.5 * FT, 6.5 * FT)], tag: { elementId: "sp-203", template: "fields", leader: false, mask: true, styleId: "tst-space-occupancy" } },
    { type: "add_drawing_item", itemId: "tag-sp-204-l2", ownerId: "view-plan-l2", shape: "tag", points: [pt(26.0 * FT, -2.5 * FT)], tag: { elementId: "sp-204", template: "fields", leader: false, mask: true, styleId: "tst-space-occupancy" } },
    { type: "create_view", viewId: "view-enlarged-rr", name: "Enlarged Restroom 202", viewType: "floor_plan", crop: { min: pt(-1 * FT, 19.5 * FT), max: pt(19 * FT, 29 * FT) }, props: { level: "Level 2", scale: 24, viewTemplateId: "vt-arch-plan" } },
    // Live parametric enlarged-plan callout box on Level 2 Floor Plan referencing Enlarged Restroom 202 (2 / A-102)
    { type: "add_drawing_item", itemId: "co-rr-l2", ownerId: "view-plan-l2", shape: "callout", points: [pt(-0.5 * FT, 19.5 * FT), pt(18.5 * FT, 28.5 * FT), pt(-3.0 * FT, 29.8 * FT)], callout: { viewId: "view-enlarged-rr", showLabel: false } },
    { type: "create_view", viewId: "view-rcp-l1", name: "Level 1 — Reflected Ceiling Plan", viewType: "ceiling_plan", crop: { min: pt(-2 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) }, props: { level: "Level 1", scale: 48, discipline: "architecture", categoryOverrides: RCP_HIDE_NON_CEILING } },
    {
      type: "create_view",
      viewId: "view-sec-ew",
      name: "Building Section — East-West",
      viewType: "section",
      crop: { min: pt(-2 * FT, -3 * FT), max: pt(W_ALL + 14 * FT, 31 * FT) },
      props: {
        scale: 64,
        discipline: "architecture",
        categoryOverrides: { pipe: { detailLevel: "fine" } },
        section: { start: pt(-4 * FT, 11.5 * FT), end: pt(W_ALL + 4 * FT, 11.5 * FT), depthMm: Math.round(18 * FT), direction: 1, referencingViewId: "view-plan-l1", showInDisciplines: ["architecture"] },
      },
    },
    {
      type: "create_view",
      viewId: "view-sec-ns",
      name: "Building Section — North-South",
      viewType: "section",
      crop: { min: pt(-2 * FT, -3 * FT), max: pt(D_ALL + 14 * FT, 31 * FT) },
      props: {
        // 3/32" = 1'-0" (1:128): a standard architect's scale, so A-201 titles it as one rather than 1:128.
        scale: 128,
        discipline: "architecture",
        categoryOverrides: { pipe: { detailLevel: "fine" } },
        section: { start: pt(24 * FT, -4 * FT), end: pt(24 * FT, D_ALL + 4 * FT), depthMm: Math.round(22 * FT), direction: -1, referencingViewId: "view-plan-l1", showInDisciplines: ["architecture"] },
      },
    },
    // A partial section: its cut line starts and ends inside the floor plate, and the slabs still draw for the stretch under it.
    {
      type: "create_view",
      viewId: "view-sec-partial-west",
      name: "Partial Section — West Bay",
      viewType: "section",
      crop: { min: pt(-2 * FT, -3 * FT), max: pt(24 * FT, 31 * FT) },
      props: {
        scale: 64,
        discipline: "architecture",
        section: { start: pt(6 * FT, 20 * FT), end: pt(28 * FT, 20 * FT), depthMm: Math.round(8 * FT), direction: 1, referencingViewId: "view-plan-l1", showInDisciplines: ["architecture"] },
      },
    },
    {
      type: "create_view",
      viewId: "view-elev-south",
      name: "South Elevation",
      viewType: "elevation",
      crop: { min: pt(-2 * FT, -1 * FT), max: pt(W_ALL + 16 * FT, 31 * FT) },
      props: {
        scale: 64,
        discipline: "architecture",
        categoryOverrides: { pipe: { visible: false } },
        section: { start: pt(-6 * FT, -8 * FT), end: pt(W_ALL + 6 * FT, -8 * FT), depthMm: Math.round(45 * FT), direction: 1, referencingViewId: "view-plan-l1", showInDisciplines: ["architecture"] },
      },
    },
    {
      type: "create_view",
      viewId: "view-elev-east",
      name: "East Elevation",
      viewType: "elevation",
      crop: { min: pt(-2 * FT, -1 * FT), max: pt(D_ALL + 16 * FT, 31 * FT) },
      props: {
        scale: 64,
        discipline: "architecture",
        categoryOverrides: { pipe: { visible: false } },
        section: { start: pt(W_ALL + 8 * FT, -6 * FT), end: pt(W_ALL + 8 * FT, D_ALL + 6 * FT), depthMm: Math.round(68 * FT), direction: 1, referencingViewId: "view-plan-l1", showInDisciplines: ["architecture"] },
      },
    },
    {
      type: "create_view",
      viewId: "view-elev-north",
      name: "North Elevation",
      viewType: "elevation",
      crop: { min: pt(-2 * FT, -1 * FT), max: pt(W_ALL + 16 * FT, 31 * FT) },
      props: {
        scale: 64,
        discipline: "architecture",
        categoryOverrides: { pipe: { visible: false } },
        section: { start: pt(W_ALL + 6 * FT, D_ALL + 8 * FT), end: pt(-6 * FT, D_ALL + 8 * FT), depthMm: Math.round(45 * FT), direction: 1, referencingViewId: "view-plan-l1", showInDisciplines: ["architecture"] },
      },
    },
    {
      type: "create_view",
      viewId: "view-elev-west",
      name: "West Elevation",
      viewType: "elevation",
      crop: { min: pt(-2 * FT, -1 * FT), max: pt(D_ALL + 16 * FT, 31 * FT) },
      props: {
        scale: 64,
        discipline: "architecture",
        categoryOverrides: { pipe: { visible: false } },
        section: { start: pt(-8 * FT, D_ALL + 6 * FT), end: pt(-8 * FT, -6 * FT), depthMm: Math.round(68 * FT), direction: 1, referencingViewId: "view-plan-l1", showInDisciplines: ["architecture"] },
      },
    },

    {
      type: "create_view",
      viewId: "view-sched-rooms",
      name: "Room Schedule",
      viewType: "schedule",
      props: {
        discipline: "architecture",
        scheduleV2: {
          ...DOOR_SCHEDULE,
          name: "ROOM SCHEDULE",
          source: { kind: "classes", classes: ["gen.space"], includeSubclasses: true },
          filters: [],
          columns: [
            { kind: "field", id: "number", heading: "NO.", path: "number" },
            { kind: "field", id: "name", heading: "ROOM NAME", path: "name" },
            { kind: "field", id: "level", heading: "LEVEL", path: "level" },
            { kind: "field", id: "space_use", heading: "USE", path: "space_use" },
            { kind: "field", id: "area", heading: "AREA", path: "area" },
            { kind: "field", id: "occupants", heading: "OCCUPANTS", path: "occupants" },
          ],
          sort: [{ path: "number", direction: "asc" }],
        },
      },
    },
    { type: "create_view", viewId: "view-sched-doors", name: "Door Schedule", viewType: "schedule", props: { discipline: "architecture", scheduleV2: {
      ...DOOR_SCHEDULE,
      source: { kind: "classes", classes: ["arch.door", "arch.cased_opening"], includeSubclasses: true },
      // The Architecture add-on's editable value, next to the read-only swing evidence.
      columns: [
        ...DOOR_SCHEDULE.columns,
        { id: "handing", kind: "field", path: "architecture.door_handing", heading: "HANDING" },
        { id: "leaf", kind: "field", path: "architecture.glazed_leaf", heading: "GLAZED LEAF" },
        // One face, nominal inches. D104 has two 96 in jambs and a 42 in head, or 19.5 ft. Round in feet and display in project units.
        { id: "trim", kind: "formula", heading: "EST. TRIM", expression: "round(2 * round({height}, 1 in) + round({width}, 1 in), 1 ft)", precision: { kind: "decimals", digits: 2 } },
      ],
      filters: [...DOOR_SCHEDULE.filters, EXCLUDE_RENOVATION_PHASES, EXCLUDE_STOREFRONT],
    } } },
    { type: "create_view", viewId: "view-sched-windows", name: "Window Schedule", viewType: "schedule", props: { discipline: "architecture", scheduleV2: { ...WINDOW_SCHEDULE, filters: [...WINDOW_SCHEDULE.filters, EXCLUDE_STOREFRONT] } } },
    { type: "create_view", viewId: "view-sched-walls", name: "Wall Type Schedule", viewType: "schedule", props: { discipline: "architecture", scheduleV2: {
      ...WALL_TYPES_SCHEDULE,
      // Use the same building inventory as the campus quantity schedules.
      filters: [...WALL_TYPES_SCHEDULE.filters, EXCLUDE_SHOWCASE_STUDIES],
    } } },

    { type: "create_sheet", sheetId: "sheet-a101", number: "A-101", name: "LEVEL 1 ARCHITECTURAL FLOOR PLAN", discipline: "architecture", group: "Architectural", sortOrder: 101 },
    { type: "place_viewport", viewportId: "vp-plan-l1", sheetId: "sheet-a101", viewId: "view-plan-l1", center: { x: 410, y: 305 } },

    {
      type: "create_text_note", itemId: "note-a101-studio-finish", ownerId: "sheet-a101",
      at: { x: 220, y: 144 }, width: 160, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "DESIGN STUDIO 104 / FLOOR SAMPLE", bold: true }] },
        { runs: [{ text: "Registered slab build-up: terrazzo on concrete." }] },
        { runs: [{ text: "Sample catalogue: 3 mm sheet vinyl over 25 mm levelling screed." }] },
        { runs: [{ text: "Run zone-ceiling-evidence with showcase=true to trace both sources." }] },
      ],
    },
    {
      type: "create_text_note", itemId: "note-a101-print-corner", ownerId: "sheet-a101",
      at: { x: 520, y: 144 }, width: 130, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "PRINT / PLOTTER 105", bold: true }] },
        { runs: [{ text: "Join the west and south partitions at the southwest corner." }] },
        { runs: [{ text: "CAD reference · A-101_Arch_Floor_Plan.dwg" }] },
      ],
    },

    { type: "create_sheet", sheetId: "sheet-a102", number: "A-102", name: "LEVEL 2 PLAN & ENLARGED RESTROOM", discipline: "architecture", group: "Architectural", sortOrder: 102 },
    { type: "place_viewport", viewportId: "vp-plan-l2", sheetId: "sheet-a102", viewId: "view-plan-l2", center: { x: 235, y: 305 } },
    { type: "place_viewport", viewportId: "vp-enlarged-rr", sheetId: "sheet-a102", viewId: "view-enlarged-rr", center: { x: 615, y: 305 } },

    {
      type: "create_text_note", itemId: "note-a102-stair-arrival", ownerId: "view-plan-l2",
      at: pt(39 * FT, 10.1 * FT), width: 65, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "STAIR 1 • MOVED 100 mm SOUTH", bold: true }] },
        { runs: [{ text: "Keep the south edge of the opening flush across the full exit width." }] },
      ],
      leaders: [{ to: pt(28.3 * FT, 15.2 * FT) }],
    },

    { type: "create_sheet", sheetId: "sheet-a103", number: "A-103", name: "ARCHITECTURAL SCHEDULES", discipline: "architecture", group: "Architectural", sortOrder: 103 },
    {
      type: "create_text_note", itemId: "a103-passage-widths", ownerId: "sheet-a103",
      at: { x: 125, y: 295 }, width: 215, textSize: 2.8,
      paragraphs: [
        { runs: [{ text: "SELECTED WIDTHS  /  PRINT ROOM 105", bold: true }] },
        { runs: [{ text: "East-west section at Y = 7400 mm measures 2743 mm. Door D106 limits this comparison to 914 mm." }] },
        { runs: [{ text: "Modeled dimensions only. Run passage-widths with Showcase enabled to check the current model." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-sched-rooms", sheetId: "sheet-a103", viewId: "view-sched-rooms", center: { x: 225, y: 163 } },
    {
      type: "add_question",
      questions: [{
        questionId: "q-a103-d104-width", number: "RFI-104", type: "question", askOf: "Architect",
        text: "The A-101 plan shows D104 at 42 in. The sample hardware schedule lists 36 in. The model follows A-101 pending review. Which width governs?",
        anchor: { elementIds: ["d-104"] }, blocksIssue: false,
        externalRefs: [
          { provider: "conflict.about", ref: "D104 width" },
          { provider: "conflict.a", ref: "A-101 plan" },
          { provider: "conflict.a.says", ref: "42 in" },
          { provider: "conflict.b", ref: "Sample hardware schedule" },
          { provider: "conflict.b.says", ref: "36 in" },
          { provider: "conflict.follows", ref: "a" },
        ],
      }],
    },
    { type: "place_viewport", viewportId: "vp-sched-doors", sheetId: "sheet-a103", viewId: "view-sched-doors", center: { x: 225, y: 420 } },
    {
      type: "create_text_note", itemId: "note-a103-resize", ownerId: "sheet-a103",
      at: { x: 125, y: 581 }, width: 215, textSize: 2.5,
      paragraphs: [{ runs: [{ text: "Preview resize-door with showcase set to true on a copy. Compare D102 in the door schedule after approval. Its mark, centre and wall stay the same." }] }],
    },
    { type: "place_viewport", viewportId: "vp-sched-windows", sheetId: "sheet-a103", viewId: "view-sched-windows", center: { x: 605, y: 175 } },
    { type: "place_viewport", viewportId: "vp-sched-walls", sheetId: "sheet-a103", viewId: "view-sched-walls", center: { x: 605, y: 408 } },
    { type: "place_viewport", viewportId: "vp-type-swap", sheetId: "sheet-a103", viewId: "view-type-swap", center: { x: 431, y: 205 } },
    {
      type: "create_text_note", itemId: "note-a103-room-identity", ownerId: "sheet-a103", at: { x: 376, y: 332 }, width: 110, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "ROOM IDS AND REJOIN STUDY", bold: true }] },
        { runs: [{ text: "Run room-rejoin-review with showcase=true to compare restrooms 102 and 202 and preview a rejoin without edits. The stem wall below 219 leaves 219A and 219B intact. Rejoining removes both from the lighting zone." }] },
      ],
    },
    {
      type: "create_text_note", itemId: "note-a103-door-class", ownerId: "sheet-a103", at: { x: 376, y: 307 }, width: 110, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "SHOWCASE EXERCISE: DOOR SCHEDULE CLASS", bold: true }] },
        { runs: [{ text: "Try the door-schedule-category script. A door is a class (arch.door), and the column for the door rating is fire_rating." }] },
      ],
    },
    {
      type: "create_text_note", itemId: "note-a103-rating-durations", ownerId: "sheet-a103", at: { x: 376, y: 110 }, width: 100, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "FIRE RATINGS AS DURATIONS", bold: true }] },
        ...["60 min", "1 h", "1-hour", "90"].map(source => {
          const reading = readDurationText(source);
          const result = reading.s === "minutes" ? reading.minutes + " minutes" : reading.s === "no_unit" ? "no unit" : reading.s;
          return { runs: [{ text: source + " = " + result }] };
        }),
        { runs: [{ text: "Run fire-rating-durations for the door example." }] },
      ],
    },
    {
      type: "create_text_note",
      itemId: "note-a103-type-swap",
      ownerId: "sheet-a103",
      at: { x: 376, y: 275 },
      width: 110,
      textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "TYPE SWAP: PARTITION TO 8\" CMU", bold: true }] },
        { runs: [{ text: "Both walls were drawn as Interior partition 4 7/8\". The upper one was then given the Exterior 8\" CMU type and is now 7 5/8\" thick. The Wall Types schedule lists both." }] },
      ],
    },

    { type: "create_sheet", sheetId: "sheet-a104", number: "A-104", name: "REFLECTED CEILING PLAN", discipline: "architecture", group: "Architectural", sortOrder: 104 },
    { type: "place_viewport", viewportId: "vp-rcp-l1", sheetId: "sheet-a104", viewId: "view-rcp-l1", center: { x: 410, y: 305 } },

    { type: "create_view", viewId: "view-plan-l1-overview", name: "Level 1 — 1:100 overview", viewType: "floor_plan",
      crop: { min: pt(-11 * FT, -11 * FT), max: pt(W_ALL + 11 * FT, D_ALL + 11 * FT) },
      // Keep access outlines on the small-scale overview. Repeated service labels obscure the D106 mark.
      props: { level: "Level 1", scale: 100, viewTemplateId: "vt-arch-plan", showClearanceLabels: false } },
    // Restroom 102 and Print Room 105 are too small at 1:100 for the planner to find their names a
    // spot inside the room, so A-105 keeps those two by hand; the planner places the rest around them.
    ...([
      ["sp-102", 10.4, 26.4, 2.2],
      ["sp-105", 51.5, 25.5, 1.9],
    ] as const).map(([elementId, xFt, yFt, textSizeMm]): Command => ({
      type: "add_drawing_item", itemId: `tag-a105-${elementId}`, ownerId: "view-plan-l1-overview",
      shape: "tag", points: [pt(xFt * FT, yFt * FT)],
      tag: { elementId, template: "name_number", textSizeMm, leader: false, mask: false },
    })),
    { type: "create_sheet", sheetId: "sheet-a105", number: "A-105", name: "LEVEL 1 OVERVIEW", discipline: "architecture",
      group: "Architectural", sortOrder: 105, titleBlock: "iso_a3_mutinybim" },
    { type: "place_viewport", viewportId: "vp-plan-l1-overview", sheetId: "sheet-a105", viewId: "view-plan-l1-overview", center: { x: 175, y: 140 }, titleOffsetMm: { x: 0, y: 16 } },

    // Roof plan: Roof Mechanical R1 and its duct shaft (the #61 9'-0" display-only room body).
    { type: "create_view", viewId: "view-plan-roof", name: "Roof — Plan", viewType: "floor_plan", crop: { min: pt(-6 * FT, -6 * FT), max: pt(W_ALL + 6 * FT, D_ALL + 6 * FT) }, props: { level: "Roof", scale: 48, viewTemplateId: "vt-arch-plan" } },
    { type: "create_sheet", sheetId: "sheet-a106", number: "A-106", name: "ROOF PLAN", discipline: "architecture", group: "Architectural", sortOrder: 106 },
    { type: "place_viewport", viewportId: "vp-plan-roof", sheetId: "sheet-a106", viewId: "view-plan-roof", center: { x: 410, y: 305 } },

    // A flat room-hosted finish inside Print 105. The cut crosses its 1800 mm width at y = 7300.
    { type: "create_element_type", typeId: "type-print-cloud", name: "Print room finish", forKinds: ["ceiling"] },
    { type: "create_ceiling", ceilings: [{
      ceilingId: "clg-print-cloud", levelId: "L1", spaceId: "sp-105", form: "cloud", typeId: "type-print-cloud",
      heightMm: 2700, outline: [pt(14800, 6750), pt(16600, 6750), pt(16600, 7850), pt(14800, 7850)],
    }] },
    { type: "create_view", viewId: "view-sec-print-cloud", name: "Print 105 finish", viewType: "section",
      crop: { min: pt(0, 1700), max: pt(2400, 3900) },
      props: { scale: 24, levelRightExtMm: 3, discipline: "architecture", section: { start: pt(14500, 7300), end: pt(17000, 7300), depthMm: 200, direction: 1 } } },
    { type: "create_sheet", sheetId: "sheet-a201", number: "A-201", name: "BUILDING SECTIONS", discipline: "architecture", group: "Architectural", sortOrder: 201 },
    { type: "create_text_note", itemId: "note-print-cloud", ownerId: "sheet-a201", at: { x: 65, y: 245 }, width: 120, textSize: 2.8,
      paragraphs: [
        { runs: [{ text: "PRINT 105   |   HOSTED FINISH", bold: true }] },
        { runs: [{ text: "1800 mm cut at 2700 mm above Level 1." }] },
        { runs: [{ text: "Finish only. Supports require separate design." }] },
        { runs: [{ text: "Run hosted-finish for an isolated review." }] },
      ] },
    { type: "place_viewport", viewportId: "vp-sec-ew", sheetId: "sheet-a201", viewId: "view-sec-ew", center: { x: 390, y: 185 } },
    { type: "place_viewport", viewportId: "vp-sec-ns", sheetId: "sheet-a201", viewId: "view-sec-ns", center: { x: 390, y: 430 } },
    { type: "place_viewport", viewportId: "vp-sec-partial-west", sheetId: "sheet-a201", viewId: "view-sec-partial-west", center: { x: 660, y: 430 } },
    { type: "place_viewport", viewportId: "vp-sec-print-cloud", sheetId: "sheet-a201", viewId: "view-sec-print-cloud", center: { x: 120, y: 170 } },
    {
      type: "create_text_note",
      itemId: "note-a201-west-wall-heads",
      ownerId: "sheet-a201",
      at: { x: 610, y: 185 },
      width: 120,
      textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "WEST WING — LEVEL 2", bold: true }] },
        { runs: [{ text: "Extend wall heads to the underside of the shed roof." }] },
        { runs: [{ text: "WEST WING — LEVEL 1", bold: true }] },
        { runs: [{ text: "Seat the core wall on the main ground-floor slab." }] },
        { runs: [{ text: "At grid 2, its head meets the underside of the Level 2 slab." }] },
        { runs: [{ text: "DATA HALL — INSULATION FIT EXAMPLE", bold: true }] },
        { runs: [{ text: "Run insulation-fit with the flat roof and deck as proxies." }] },
        { runs: [{ text: "Compare required contact with a 102 mm gap." }] },
      ],
    },

    { type: "create_sheet", sheetId: "sheet-a301", number: "A-301", name: "EXTERIOR ELEVATIONS — SOUTH & EAST", discipline: "architecture", group: "Architectural", sortOrder: 301 },
    { type: "place_viewport", viewportId: "vp-elev-south", sheetId: "sheet-a301", viewId: "view-elev-south", center: { x: 390, y: 185 } },
    { type: "place_viewport", viewportId: "vp-elev-east", sheetId: "sheet-a301", viewId: "view-elev-east", center: { x: 390, y: 430 } },

    { type: "create_sheet", sheetId: "sheet-a302", number: "A-302", name: "EXTERIOR ELEVATIONS — NORTH & WEST", discipline: "architecture", group: "Architectural", sortOrder: 302 },
    { type: "place_viewport", viewportId: "vp-elev-north", sheetId: "sheet-a302", viewId: "view-elev-north", center: { x: 390, y: 185 } },
    { type: "place_viewport", viewportId: "vp-elev-west", sheetId: "sheet-a302", viewId: "view-elev-west", center: { x: 390, y: 430 } },

    // ---- Structural Views & Sheets (S-101 Foundation & Column Plan; S-102 Level 2 & Roof Framing; S-201 Framing Sections; S-301 Structural Schedules) ----
    {
      type: "create_view",
      viewId: "view-struct-fnd",
      name: "Foundation & Level 1 Column Plan",
      viewType: "floor_plan",
      crop: { min: pt(-8 * FT, -10 * FT), max: pt(W_ALL + 8 * FT, D_ALL + 8 * FT) },
      // The architectural CAD reference labels these same grid lines A-D. Print only the structural grids here.
      props: { level: "Level 1", scale: 48, discipline: "structure", categoryOverrides: STRUCT_FND_HIDE, hiddenElementIds: ["cad-arch-plan-l1"], gridHeadOffsetsMm: { "grid-b": 14 } },
    },
    {
      type: "create_view",
      viewId: "view-struct-l2",
      name: "Level 2 Floor & East Roof Framing Plan",
      viewType: "floor_plan",
      crop: { min: pt(-7 * FT, -10 * FT), max: pt(W_ALL + 7 * FT, D_ALL + 7 * FT) },
      props: { level: "Level 2", scale: 64, discipline: "structure", categoryOverrides: STRUCT_FRAMING_HIDE },
    },
    {
      type: "create_view",
      viewId: "view-struct-roof",
      name: "Upper Roof Framing Plan",
      viewType: "floor_plan",
      crop: { min: pt(-7 * FT, -10 * FT), max: pt(W_MAIN + 9 * FT, D_ALL + 7 * FT) },
      props: { level: "Roof", scale: 64, discipline: "structure", categoryOverrides: STRUCT_FRAMING_HIDE },
    },
    {
      type: "create_view",
      viewId: "view-struct-sec-ew",
      name: "Structural Framing Section — Grid B (E-W)",
      viewType: "section",
      crop: { min: pt(-3 * FT, -5 * FT), max: pt(W_ALL + 14 * FT, 30 * FT) },
      props: {
        scale: 48,
        discipline: "structure",
        categoryOverrides: STRUCT_FND_HIDE,
        section: { start: pt(-4 * FT, 14 * FT), end: pt(W_ALL + 4 * FT, 14 * FT), depthMm: Math.round(16 * FT), direction: 1, referencingViewId: "view-struct-fnd", showInDisciplines: ["structure"] },
      },
    },
    {
      type: "create_view",
      viewId: "view-struct-sec-ns",
      name: "Structural Framing Section — Grid 3 (N-S)",
      viewType: "section",
      crop: { min: pt(-8 * FT, -5 * FT), max: pt(D_ALL + 12 * FT, 30 * FT) },
      props: {
        scale: 48,
        discipline: "structure",
        categoryOverrides: STRUCT_FND_HIDE,
        // Extend only the annotation beyond the grid bubble, with no stem through the balcony tie.
        section: { start: pt(W_MAIN, -7 * FT), end: pt(W_MAIN, D_ALL + 4 * FT), depthMm: Math.round(18 * FT), direction: 1, referencingViewId: "view-struct-fnd", showInDisciplines: ["structure"], splitGap: true, headExtMm: Math.round(2.9 * FT) },
      },
    },
    {
      type: "create_view", viewId: "view-sched-footings", name: "Footing and Pile Cap Schedule", viewType: "schedule",
      props: {
        discipline: "structure",
        // Keep separate study groups off S-101 regardless of their footing marks or types.
        scheduleV2: {
          ...FOOTING_SCHEDULE,
          filters: [
            ...FOOTING_SCHEDULE.filters,
            {
              path: "group_id",
              op: "not_in",
              value: [
                SHOWCASE_PRECAST_GROUP,
                EXCLUDE_FOOTING_BODIES.value,
                POST_ON_BEAM_GROUP,
                ...EXCLUDE_FRAMING_STUDIES.value,
                DOUBLE_TEE_TROUGH_GROUP,
                EXCLUDE_FOUNDATION_ANCHORS.value,
                EXCLUDE_ANCHORAGE.value,
                FOUNDATION_TYPES_GROUP,
                MEMBER_MOVE_GROUP,
                STEM_WALLS_GROUP,
                ...EXCLUDE_PAD_STUDIES.map((filter) => filter.value),
              ],
            },
          ],
        },
      },
    },
    // Catalogue columns only (steel and S-501's precast): S-601's bearing-bay columns (#1226) are drawn as plain concrete envelopes with no section.
    { type: "create_view", viewId: "view-sched-columns", name: "Structural Column Schedule", viewType: "schedule", props: { discipline: "structure", scheduleV2: { ...COLUMN_SCHEDULE, filters: [...(COLUMN_SCHEDULE.filters ?? []), EXCLUDE_FRAMING_STUDIES, ...EXCLUDE_PAD_STUDIES, { path: "section", op: "present" }] } } },
    // Piece schedule by section (itemize off, grouped): QTY counts each section's pieces and TOTAL LENGTH,
    // a total column, shows the sum of their lengths on the grouped row; HEIGHT has no total, so it reads <varies>
    // where the pieces differ.
    {
      type: "create_view",
      viewId: "view-sched-column-pieces",
      name: "Steel Column Pieces (By Section)",
      viewType: "schedule",
      props: {
        discipline: "structure",
        scheduleV2: {
          ...COLUMN_SCHEDULE,
          name: "STEEL COLUMN PIECES (BY SECTION)",
          itemize: false,
          grandTotals: true,
          groups: [{ path: "section", header: false, footer: false, totals: false }],
          sort: [{ path: "section", direction: "asc" }],
          // Steel only: a steel section has a grade (A992); the S-501 precast columns (PC24X24) have a section but none.
          filters: [{ path: "section", op: "present" }, EXCLUDE_FRAMING_STUDIES, ...EXCLUDE_PAD_STUDIES, { path: "grade", op: "present" }],
          columns: [
            { id: "section", kind: "field", path: "section", heading: "SECTION" },
            { id: "grade", kind: "field", path: "grade", heading: "GRADE" },
            { id: "count", kind: "field", path: "count", heading: "QTY", total: true },
            { id: "height", kind: "field", path: "height", heading: "HEIGHT" },
            { id: "total_length", kind: "field", path: "qto.length", heading: "TOTAL LENGTH", total: true },
          ],
        },
      },
    },
    // The steel framing schedule: precast members (ramp, precast bay) carry no steel grade and print on their own sheets.
    { type: "create_view", viewId: "view-sched-beams", name: "Structural Beam Framing Schedule", viewType: "schedule", props: { discipline: "structure", scheduleV2: { ...BEAM_SCHEDULE, filters: [...(BEAM_SCHEDULE.filters ?? []), EXCLUDE_FRAMING_STUDIES, { path: "grade", op: "present" }] } } },

    { type: "create_sheet", sheetId: "sheet-s101", number: "S-101", name: "FOUNDATION & LEVEL 1 COLUMN PLAN", discipline: "structure", group: "Structural", sortOrder: 351 },
    { type: "place_viewport", viewportId: "vp-struct-fnd", sheetId: "sheet-s101", viewId: "view-struct-fnd", center: { x: 275, y: 300 } },
    { type: "place_viewport", viewportId: "vp-sched-footings", sheetId: "sheet-s101", viewId: "view-sched-footings", center: { x: 670, y: 295 } },
    // The footing-clash example previews a pipe through F2B and a second one below this same S-101 pad.
    // Live ACI 318-19 spread footing check (struct.spread_footing, #1225) on the most heavily loaded pad, F2B: its plan size,
    // thickness and load-path dead and live load come from the model; the allowable bearing pressure and the bars are the
    // block's options (assumed for the demo; on a project they come from the geotechnical report and the footing schedule).
    {
      type: "add_field_block",
      itemId: "calc-footing-f2b",
      sheetId: "sheet-s101",
      // Above the footing schedule, clear of the plan's grid bubbles and the title block.
      at: { x: 597, y: 24 },
      textSize: 1.6,
      block: {
        template: "Spread Footing Check (ACI 318-19)",
        subjectId: "ftg-2b",
        title: "SPREAD FOOTING F2B — ACI 318-19 CHECK",
        calc: { template: SPREAD_FOOTING_SHEET_ID, options: { allowable_bearing_psf: 2500, bars_x_size: "#6", bars_x_count: 7, base_plate_x_in: 14, base_plate_y_in: 14 } },
      },
    },

    { type: "create_sheet", sheetId: "sheet-s102", number: "S-102", name: "LEVEL 2 & ROOF FRAMING PLANS", discipline: "structure", group: "Structural", sortOrder: 352 },
    { type: "place_viewport", viewportId: "vp-struct-l2", sheetId: "sheet-s102", viewId: "view-struct-l2", center: { x: 245, y: 300 } },
    { type: "place_viewport", viewportId: "vp-struct-roof", sheetId: "sheet-s102", viewId: "view-struct-roof", center: { x: 615, y: 300 } },

    { type: "create_sheet", sheetId: "sheet-s201", number: "S-201", name: "STRUCTURAL FRAMING SECTIONS", discipline: "structure", group: "Structural", sortOrder: 353 },
    { type: "place_viewport", viewportId: "vp-struct-sec-ew", sheetId: "sheet-s201", viewId: "view-struct-sec-ew", center: { x: 400, y: 170 } },
    { type: "place_viewport", viewportId: "vp-struct-sec-ns", sheetId: "sheet-s201", viewId: "view-struct-sec-ns", center: { x: 400, y: 440 } },

    { type: "create_sheet", sheetId: "sheet-s301", number: "S-301", name: "STRUCTURAL SCHEDULES - COLUMN SCHEDULE & BEAM SCHEDULE", discipline: "structure", group: "Structural", sortOrder: 354 },
    { type: "place_viewport", viewportId: "vp-sched-columns", sheetId: "sheet-s301", viewId: "view-sched-columns", center: { x: 205, y: 145 } },
    { type: "place_viewport", viewportId: "vp-sched-beams", sheetId: "sheet-s301", viewId: "view-sched-beams", center: { x: 590, y: 150 } },
    { type: "place_viewport", viewportId: "vp-sched-column-pieces", sheetId: "sheet-s301", viewId: "view-sched-column-pieces", center: { x: 368, y: 120 } },
    {
      type: "create_text_note",
      itemId: "note-s301-basis",
      ownerId: "sheet-s301",
      at: { x: 132, y: 440 },
      width: 245,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "STRUCTURAL DEFLECTION & LOAD PATH BASIS", bold: true }] },
        { runs: [{ text: "1. STEEL FRAMING: ASTM A992 (E = 29,000 KSI), STRONG-AXIS CATALOG Ix, SIMPLY SUPPORTED CONSTANT-EI EULER-BERNOULLI BENDING (NO SHEAR DEFORMATION)." }] },
        { runs: [{ text: "2. LIVE DEFL. / LIVE L/Δ: MODELED ONE-WAY DECK LIVE LOAD ONLY (50 PSF OFFICE FLOOR, 100 PSF BALCONY CORRIDOR, 20 PSF ORDINARY ROOF)." }] },
        { runs: [{ text: "3. TOTAL DEFL. / TOTAL L/Δ: SERVICE-LEVEL DEAD (BEAM SELF-WEIGHT) + LIVE + EQUIPMENT POINT LOADS (RTU-1 ON 22' CLEAR-SPAN GIRDER G2-B4, EF-1 BELOW THE WEST ROOF)." }] },
        { runs: [{ text: "4. SPAN RATIOS ARE UNFACTORED INFORMATIONAL L/Δ VALUES. NO CODE SERVICEABILITY LIMIT IS EVALUATED. DECK AND FOOTING SELF-WEIGHT ARE EXCLUDED." }] },
        { runs: [{ text: "5. GEOMETRY CHECK: VERIFY THE FULL HEAD OF COLUMN C2B-2 AGAINST THE UNDERSIDE OF THE WEST ROOF DECK." }] },
        { runs: [{ text: "6. SCRIPT READ: RUN structural-load-path WITH showcase = true TO READ THESE BEAM REACTIONS, DEFLECTIONS AND FOOTING LOADS (ctx.read(\"struct.load_path\")). IT CHANGES NOTHING." }] },
      ],
    },

    // ---- S-502: a pretensioned precast member checked live (struct.prestressed_member, #1224) ----
    // A field-topped 12DT34-like double tee over a 60 ft parking bay (idealised section, not the PCI table),
    // the same member scripts check with ctx.calc and packages/bim-script/examples/prestressed-double-tee.ts places.
    { type: "create_sheet", sheetId: "sheet-s502", number: "S-502", name: "PRESTRESSED DOUBLE TEE", discipline: "structure", group: "Structural", sortOrder: 357 },
    {
      type: "add_field_block",
      itemId: "calc-s502-dt1",
      sheetId: "sheet-s502",
      at: { x: 40, y: 50 },
      textSize: 1.85,
      block: {
        template: "Prestressed precast member (ACI 318-19)",
        title: "DT-1 PRESTRESSED DOUBLE TEE CHECK (ACI 318-19)",
        calc: { template: PRESTRESSED_MEMBER_SHEET_ID, options: { ...PRESTRESSED_MEMBER_EXAMPLE } },
      },
    },
    {
      type: "create_text_note",
      itemId: "note-s502-basis",
      ownerId: "sheet-s502",
      at: { x: 250, y: 60 },
      width: 260,
      textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "PRECAST PRESTRESSED MEMBER BASIS", bold: true }] },
        { runs: [{ text: "1. DT-1: 12DT34-LIKE DOUBLE TEE (IDEALISED SECTION: 144 x 2 IN. FLANGE, TWO 32 IN. STEMS 3.75 TO 5.75 IN.), 3 IN. CIP TOPPING, 60 FT SIMPLE SPAN, 40 PSF PARKING LIVE LOAD." }] },
        { runs: [{ text: "2. 12 x 1/2 IN. 270 KSI LOW-RELAXATION STRANDS AT 0.75 FPU, DEPRESSED AT MIDSPAN; F'CI 4,500 PSI, F'C 6,000 PSI, TOPPING 5,000 PSI; 20% LUMP-SUM LOSS, ELASTIC SHORTENING COMPUTED." }] },
        { runs: [{ text: "3. ACI 318-19: STRAND STRESSES, TRANSFER AND SERVICE STRESSES (CLASS U/T/C), PHI MN WITH APPROXIMATE FPS, 1.2 MCR, SIMPLIFIED SHEAR AT H/2, LIVE DEFLECTION L/360; CAMBER BY PCI LONG-TIME MULTIPLIERS." }] },
        { runs: [{ text: "4. NOT CHECKED: VCI/VCW AND STIRRUP DESIGN, TOPPING INTERFACE SHEAR, DEVELOPMENT REGION, LEDGES, BEARING, CONNECTIONS, HANDLING. NEEDS LICENSED REVIEW." }] },
      ],
    },

    // G-058 describes the intentionally synthetic, runnable native subsystem example.
    { type: "create_sheet", sheetId: "sheet-g058", number: "G-058", name: "NATIVE SUBSYSTEM INTERFACES", discipline: "general", group: "General", sortOrder: 98 },
    {
      type: "create_text_note",
      itemId: "note-g058-interface-review",
      ownerId: "sheet-g058",
      at: { x: 70, y: 120 },
      width: 650,
      textSize: 4,
      paragraphs: [
        { runs: [{ text: "NATIVE SUBSYSTEM REVIEW", bold: true }] },
        { runs: [{ text: "Run the native-subsystem-layout kit example. It places exact catalog parts and checks the named native connectors and routes on two levels." }] },
        { runs: [{ text: "GREENHOUSE: confirm the hydronic buffer-to-growpipe and gutter-to-drain runs. The screen and climate references align. The fertigation route is unresolved." }] },
        { runs: [{ text: "ASSEMBLY BOUNDARIES: separately named equipment groups pass only when their exact native path is joined." }] },
        { runs: [{ text: "MECHANICAL ROOM: the same contract checks the air-handler-to-supply-terminal route." }] },
        { runs: [{ text: "Run native-equipment-interface for mounted ports across two levels. Verified geometry and reciprocal joins are reported separately." }] },
        { runs: [{ text: "Run angled-connectors. The outward pipe connector at the centre of the diagonal end cap should report no placement warnings." }] },
        { runs: [{ text: "Aligned references are not connections. This review does not select, size or approve equipment." }] },
      ],
    },
    // Show only the retained placement from wall-device-trial, outside the campus and hidden on other views.
    { type: "create_group", groupId: WALL_DEVICE_TRIAL_GROUP, name: "G-058 Wall device", defaultVisibility: "hide" },
    {
      type: "create_element", elementId: "g058-wall", kind: "wall", levelId: "L1",
      placement: { kind: "line", start: pt(528000, -520000), end: pt(530000, -520000) },
      size: { thicknessMm: 150, heightMm: 2600 },
    },
    {
      type: "place_part", partId: "g058-station", typeId: "g058.sample.pull-station", levelId: "L1",
      position: pt(529200, -519925), offsetMm: 1100, mark: "PS-1",
      host: { kind: "wall_face", elementId: "g058-wall", stationMm: 1200, side: 1 },
      partType: {
        familyName: "Sample pull station", typeName: "Training box", category: "electrical_device", hosting: "wall_face",
        typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
        geometry: [{ kind: "box", center: [0, 30, 0], size: [110, 60, 140] }],
        symbol: [{ kind: "rect", center: [0, 30], size: [110, 60] }],
        source: { kind: "builtin", libraryVersion: "showcase" },
      },
    },
    { type: "assign_elements_to_group", groupId: WALL_DEVICE_TRIAL_GROUP, ids: ["g058-wall", "g058-station"] },
    {
      type: "create_view", viewId: "view-g058-trial", name: "G-058 Retained wall device", viewType: "floor_plan",
      crop: { min: pt(527500, -520500), max: pt(530500, -519500) },
      props: { level: "Level 1", scale: 6, discipline: "electrical", groupDisplay: { [WALL_DEVICE_TRIAL_GROUP]: "show" }, hiddenCategories: ["part_marks", "grids"] },
    },
    {
      type: "add_drawing_item", itemId: "tag-g058-station", ownerId: "view-g058-trial", shape: "tag",
      points: [pt(529510, -519670)], tag: { elementId: "g058-station", template: "mark", leader: true, textSizeMm: 4 },
    },
    { type: "place_viewport", viewportId: "vp-g058-trial", sheetId: "sheet-g058", viewId: "view-g058-trial", center: pt(370, 375) },
    {
      type: "create_text_note",
      itemId: "note-g058-wall-device-trial",
      ownerId: "sheet-g058",
      at: { x: 70, y: 200 },
      width: 650,
      textSize: 4,
      paragraphs: [
        { runs: [{ text: "WALL DEVICE TRIAL", bold: true }] },
        { runs: [{ text: "The wall-device-trial example uses ctx.history.undo to discard the 350 mm trial. The plan below shows PS-1 retained at 1,200 mm from the left end of the wall." }] },
        { runs: [{ text: "The pull station type is defined inline in equipment.place. The back of its box touches the wall finish face." }] },
        { runs: [{ text: "The trial never leaves the script run. To take back a saved revision of your own, use branches.undo." }] },
      ],
    },
    // ---- Mechanical Views & Sheets (M-101 + M-201) ----
    // The export-sheet-pdf example prints this live plan with its schedules at the original paper size.
    // Separate Rooftop Unit Schedule, Exhaust Fan Schedule (only relevant columns per equipment type!), and Type-Based Air Device Schedule!
    {
      type: "create_view",
      viewId: "view-mech-l1",
      name: "Level 1 — Mechanical HVAC Plan",
      viewType: "floor_plan",
      crop: { min: pt(-2 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) },
      props: {
        level: "Level 1",
        scale: 64,
        viewTemplateId: "vt-mech-hvac",
        hiddenElementIds: ["cafe-island-l1"],
      },
    },
    {
      type: "create_view",
      viewId: "view-mech-roof",
      name: "Level 2 & Roof — Mechanical Equipment Plan",
      viewType: "floor_plan",
      crop: { min: pt(-2 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) },
      props: { level: "Level 2", scale: 80, viewTemplateId: "vt-mech-hvac" },
    },
    {
      type: "create_view",
      viewId: "view-sched-air",
      name: "Air Device Schedule (By Type)",
      viewType: "schedule",
      props: {
        discipline: "mechanical",
        scheduleV2: {
          ...AIR_DEVICE_SCHEDULE,
          name: "AIR DEVICE SCHEDULE (BY TYPE)",
          // Exclude only these study groups before totaling by type. A building
          // terminal may use the same product or mark as one on a detail sheet.
          filters: [
            ...AIR_DEVICE_SCHEDULE.filters,
            {
              path: "group_id",
              op: "not_in",
              value: [
                TYPICAL_FLOOR_GROUP,
                REJOIN_GROUP,
                CHANGE_HEIGHT_GROUP,
                AIR_SCHEMATIC_FIT_GROUP,
                AIRFLOW_GROUP,
                DUCT_PRESSURE_GROUP,
                LINED_RETURN_GROUP,
                NECK_SWAP_GROUP,
                REGISTER_DETAIL_GROUP,
                SMALL_AIR_TERMINALS_GROUP,
                FAN_OVER_SHAFT_GROUP,
                PART_LEVEL_GROUP,
                SEQUENCE_GROUP,
              ],
            },
          ],
          itemize: false,
          groups: [],
          columns: [
            { id: "type_mark", kind: "field", path: "type_mark", heading: "MARK" },
            { id: "type_name", kind: "field", path: "type_name", heading: "TYPE" },
            { id: "family", kind: "field", path: "family", heading: "DESCRIPTION" },
            { id: "count", kind: "field", path: "count", heading: "QTY", total: true },
            { id: "neck_diameter", kind: "parameter", path: "neck_diameter", heading: "NECK", hideWhenEmpty: true },
            { id: "face_size", kind: "parameter", path: "face_size", heading: "FACE", hideWhenEmpty: true },
            { id: "vendor.manufacturer", kind: "field", path: "vendor.manufacturer", heading: "MANUFACTURER", hideWhenEmpty: true },
            { id: "vendor.model", kind: "field", path: "vendor.model", heading: "MODEL", hideWhenEmpty: true },
          ],
          sort: [{ path: "type_mark", direction: "asc" }],
          display: {
            ...AIR_DEVICE_SCHEDULE.display,
            graphics: {
              border: "box",
              rowDivider: "hairline",
              columnDivider: "hairline",
              headerFill: "light",
              zebraStripe: true,
              titleAlign: "left",
            },
          },
        },
      },
    },
    {
      type: "create_view",
      viewId: "view-sched-rtu",
      name: "Rooftop Unit Schedule",
      viewType: "schedule",
      props: {
        discipline: "mechanical",
        scheduleV2: {
          ...MECHANICAL_EQUIPMENT_SCHEDULE,
          name: "ROOFTOP UNIT SCHEDULE",
          filters: [{ path: "mark", op: "contains", value: "RTU" }, EXCLUDE_PART_LEVEL_STUDY, EXCLUDE_CONTROLS_STUDY, EXCLUDE_SEQUENCE_STUDY, EXCLUDE_GENERIC_IMPORT_STUDY],
          // Compare the actual joined diffusers with each unit's declared supply outlet.
          columns: MECHANICAL_EQUIPMENT_SCHEDULE.columns.filter((c) => c.id !== "own.exhaust_cfm").flatMap((c) =>
            c.id === "own.cfm" ? [c, { kind: "field" as const, id: "supply.terminal_flow", path: "supply.terminal_flow", heading: "JOINED SUPPLY" }] : [c]),
          display: {
            ...MECHANICAL_EQUIPMENT_SCHEDULE.display,
            graphics: {
              border: "box",
              rowDivider: "hairline",
              columnDivider: "hairline",
              headerFill: "light",
              zebraStripe: true,
              titleAlign: "left",
            },
          },
        },
      },
    },
    {
      type: "create_view",
      viewId: "view-sched-ef",
      name: "Exhaust Fan Schedule",
      viewType: "schedule",
      props: {
        discipline: "mechanical",
        scheduleV2: {
          ...MECHANICAL_EQUIPMENT_SCHEDULE,
          name: "EXHAUST FAN SCHEDULE",
          filters: [{ path: "mark", op: "contains", value: "EF" }, EXCLUDE_PART_LEVEL_STUDY, EXCLUDE_CONTROLS_STUDY, EXCLUDE_SEQUENCE_STUDY, EXCLUDE_GENERIC_IMPORT_STUDY],
          columns: MECHANICAL_EQUIPMENT_SCHEDULE.columns.filter(
            (c) => c.id !== "own.cooling_capacity" && c.id !== "own.heating_capacity" && c.id !== "own.cfm" && c.id !== "own.outdoor_cfm" && c.id !== "vendor.curb_size",
          ),
          display: {
            ...MECHANICAL_EQUIPMENT_SCHEDULE.display,
            graphics: {
              border: "box",
              rowDivider: "hairline",
              columnDivider: "hairline",
              headerFill: "light",
              zebraStripe: true,
              titleAlign: "left",
            },
          },
        },
      },
    },
    { type: "create_view", viewId: "view-sched-space-thermal", name: "Space Thermal Loads Schedule", viewType: "schedule", props: { discipline: "mechanical", scheduleV2: SPACE_THERMAL_LOADS_SCHEDULE } },
    { type: "create_view", viewId: "view-sched-envelope-thermal", name: "Building Envelope Thermal Schedule", viewType: "schedule", props: { discipline: "mechanical", scheduleV2: BUILDING_ENVELOPE_THERMAL_SCHEDULE } },
    {
      type: "create_view",
      viewId: "view-sched-equipment-by-type",
      name: "Mechanical Equipment Summary (By Type)",
      viewType: "schedule",
      props: {
        discipline: "mechanical",
        scheduleV2: {
          ...MECHANICAL_EQUIPMENT_SCHEDULE,
          name: "MECHANICAL EQUIPMENT SUMMARY (BY TYPE)",
          itemize: false,
          groups: [{ path: "type_mark", header: false, footer: false, totals: false }],
          columns: [
            { id: "type_mark", kind: "field", path: "type_mark", heading: "TYPE MARK" },
            { id: "type_name", kind: "field", path: "type_name", heading: "TYPE" },
            { id: "count", kind: "field", path: "count", heading: "QTY", total: true },
            { id: "cooling_capacity", kind: "parameter", path: "cooling_capacity", heading: "COOLING", hideWhenEmpty: true },
            { id: "heating_capacity", kind: "parameter", path: "heating_capacity", heading: "HEATING", hideWhenEmpty: true },
            { id: "vendor.manufacturer", kind: "field", path: "vendor.manufacturer", heading: "MANUFACTURER", hideWhenEmpty: true },
            { id: "vendor.model", kind: "field", path: "vendor.model", heading: "MODEL", hideWhenEmpty: true },
          ],
          filters: [{ path: "type_mark", op: "present" }, EXCLUDE_PART_LEVEL_STUDY, EXCLUDE_GENERIC_IMPORT_STUDY],
          sort: [{ path: "type_mark", direction: "asc" }],
        },
      },
    },
    {
      type: "edit_schedule",
      viewId: "view-sched-equipment-by-type",
      steps: [
        {
          op: "set_footer_notes",
          notes: [
            "1. Coordinate electrical disconnect, starter, and roof curb dimensions with submitted equipment shop drawings.",
            "2. Verify final airflow balancing and static pressure against preliminary test-and-balance report.",
            "3. Temporary coordination note removed by edit_schedule.",
          ],
        },
        { op: "patch_footer_note", index: 1, replace: [{ old: "preliminary", new: "approved" }] },
        { op: "remove_footer_note", index: 2 },
      ],
    },
    { type: "create_view", viewId: "view-diag-air", name: "Live Air Schematic", viewType: "detail", props: { discipline: "mechanical", diagram: { kind: "air_schematic", hints: { highlightCriticalPath: true, hidden: STANDALONE_AIR_SYSTEMS } } } },
    { type: "create_sheet", sheetId: "sheet-m101", number: "M-101", name: "MECHANICAL HVAC PLAN & SCHEDULES", discipline: "mechanical", group: "Mechanical", sortOrder: 401 },
    { type: "place_viewport", viewportId: "vp-mech-l1", sheetId: "sheet-m101", viewId: "view-mech-l1", center: { x: 245, y: 195 } },
    { type: "place_viewport", viewportId: "vp-sched-air", sheetId: "sheet-m101", viewId: "view-sched-air", center: { x: 635, y: 185 } },
    { type: "place_viewport", viewportId: "vp-sched-rtu", sheetId: "sheet-m101", viewId: "view-sched-rtu", center: { x: 410, y: 395 } },
    { type: "place_viewport", viewportId: "vp-sched-ef", sheetId: "sheet-m101", viewId: "view-sched-ef", center: { x: 410, y: 515 } },
    // Plan Reference Notes (Keynotes) on placed mechanical parts in view-mech-l1 + live Keynotes table on M-101
    { type: "set_element_values", elementIds: ["sd-1"], values: { keynote: "M1" } },
    { type: "set_element_values", elementIds: ["rg-1"], values: { keynote: "M2" } },
    { type: "set_element_values", elementIds: ["eg-2"], values: { keynote: "M3" } },
    { type: "add_drawing_item", itemId: "ktag-m1", ownerId: "view-mech-l1", shape: "tag", points: [pt(48.5 * FT, 2.0 * FT)], tag: { elementId: "sd-1", template: "fields", fields: ["keynote"], leader: true } },
    { type: "add_drawing_item", itemId: "ktag-m2", ownerId: "view-mech-l1", shape: "tag", points: [pt(48.5 * FT, 30.2 * FT)], tag: { elementId: "rg-1", template: "fields", fields: ["keynote"], leader: true } },
    { type: "add_drawing_item", itemId: "ktag-m3", ownerId: "view-mech-l1", shape: "tag", points: [pt(6.0 * FT, 30.2 * FT)], tag: { elementId: "eg-2", template: "fields", fields: ["keynote"], leader: true } },
    {
      type: "add_field_block",
      itemId: "keynotes-m101",
      sheetId: "sheet-m101",
      at: { x: 500, y: 232 },
      textSize: 2.3,
      block: {
        template: "PLAN REFERENCE NOTES (KEYNOTES)",
        title: "PLAN REFERENCE NOTES (KEYNOTES)",
        table: {
          kind: "keynotes",
          sheetId: "sheet-m101",
          keyBadge: "box",
          showColumnHeaders: true,
          showGroups: true,
          graphics: {
            border: "box",
            rowDivider: "hairline",
            columnDivider: "hairline",
            headerFill: "light",
            titleAlign: "left",
            maxWidthMm: 165,
          },
          table: {
            id: "showcase:keynote_table:mechanical",
            revision: 1,
            name: "Mechanical Plan Reference Notes",
            keynotes: [
              { key: "M1", text: "Provide manual balancing damper at branch takeoff; balance diffuser to scheduled CFM.", group: "Air Distribution" },
              { key: "M2", text: "Center return grille in 2'x2' ACT ceiling tile; coordinate with reflected ceiling plan.", group: "Air Distribution" },
              { key: "M3", text: "Route restroom exhaust duct up through plenum to EF-1; seal joints SMACNA Class A.", group: "Exhaust" },
            ],
          },
        },
      },
    },
    { type: "create_sheet", sheetId: "sheet-m201", number: "M-201", name: "ROOF PLAN & AIR SCHEMATIC", discipline: "mechanical", group: "Mechanical", sortOrder: 402 },
    { type: "place_viewport", viewportId: "vp-mech-roof", sheetId: "sheet-m201", viewId: "view-mech-roof", center: { x: 153, y: 305 } },
    { type: "place_viewport", viewportId: "vp-diag-air", sheetId: "sheet-m201", viewId: "view-diag-air", center: { x: 543, y: 305 } },
    { type: "add_drawing_item", itemId: "tag-m201-loft", ownerId: "view-mech-roof", shape: "tag",
      points: [pt(25 * FT, 19 * FT)], tag: { elementId: "sp-203", template: "name_number", leader: false, mask: true, textSizeMm: 1.9 } },
    { type: "add_drawing_item", itemId: "tag-m201-restroom", ownerId: "view-mech-roof", shape: "tag",
      points: [pt(5 * FT, 26 * FT)], tag: { elementId: "sp-202", template: "name_number", leader: false, mask: true, textSizeMm: 1.9 } },
    { type: "add_drawing_item", itemId: "tag-m201-exhaust", ownerId: "view-mech-roof", shape: "tag",
      points: [pt(14.8 * FT, 26 * FT)], tag: { elementId: "eg-1", template: "mark", leader: true } },

    {
      type: "create_text_note", itemId: "note-m201-roof-seat", ownerId: "sheet-m201",
      at: { x: 60, y: 63 }, width: 280, textSize: 3,
      paragraphs: [
        { runs: [{ text: "ROOF SUPPORT   /   RTU-1", bold: true }] },
        { runs: [{ text: "Run export-sheet-set-pdf to print this roof plan and M-101 together in one PDF." }] },
        { runs: [{ text: "Run linked-roof-seats for deck height and linked-clearance for service access. Linked depths measure bounds overlap. Verify in section." }] },
      ],
    },

    // ---- Typical Unit Load Template + Synced Load Points (#656) ----
    {
      type: "save_catalog_entry",
      entry: {
        type: "load_template",
        key: "UNIT-1BR",
        name: "1-Bedroom Typical Unit",
        description: "Reusable multifamily unit load profile (1 WC, 1 LAV, 1 SHW, 1 KS + unit electrical demand)",
        items: [
          { count: 1, label: "Water closet", service: "cold_water", values: { wsfu_cold: 2.2, wsfu_total: 2.2 } },
          // The unit's bathroom group drains as one (IPC Table 709.1: water closet 1.6 gpf, lavatory and shower, 5 DFU). Its water closet's
          // 3 in. waste connection travels with the template, so no drain below a typical unit is sized under 3 in. (#1114).
          { count: 1, label: "Bathroom group waste (water closet 1.6 gpf, lavatory, shower)", service: "sanitary", values: { dfu: 5, sizes: { w: '3"' } } },
          { count: 1, label: "Lavatory", service: "cold_water", values: { wsfu_cold: 0.7, wsfu_total: 1.0 } },
          { count: 1, label: "Lavatory hot", service: "hot_water", values: { wsfu_hot: 0.7 } },
          { count: 1, label: "Kitchen sink", service: "cold_water", values: { wsfu_cold: 1.5, wsfu_total: 2.0 } },
          { count: 1, label: "Kitchen sink hot", service: "hot_water", values: { wsfu_hot: 1.5 } },
          { count: 1, label: "Kitchen sink waste", service: "sanitary", values: { dfu: 2 } },
          { count: 1, label: "Unit electrical demand", service: "power", values: { va: 11500 } },
        ],
      },
    },
    {
      type: "create_load",
      loads: [
        {
          id: "lp-typical-unit-201-cw",
          anchor: { kind: "none" },
          templateKey: "UNIT-1BR",
          service: "cold_water",
          mark: "UNIT-201-CW",
          note: "Synced typical 1BR cold-water riser tie-in",
        },
        {
          id: "lp-typical-unit-202-cw",
          anchor: { kind: "none" },
          templateKey: "UNIT-1BR",
          service: "cold_water",
          mark: "UNIT-202-CW",
          note: "Synced typical 1BR cold-water riser tie-in",
        },
        {
          id: "lp-typical-unit-201-san",
          // On the open east end of the Level 2 sanitary header, so the stack and building drain below carry and are sized for it.
          anchor: { kind: "run_end", hostId: sanL2HeaderEastEnd, port: "end" },
          templateKey: "UNIT-1BR",
          service: "sanitary",
          mark: "U-201",
          note: "Synced typical 1BR sanitary stack tie-in",
        },
        {
          id: "lp-typical-unit-202-san",
          anchor: { kind: "none" },
          templateKey: "UNIT-1BR",
          service: "sanitary",
          mark: "UNIT-202-SAN",
          note: "Synced typical 1BR sanitary stack tie-in",
        },
      ],
    },
    // ---- Mechanical Thermal & Ventilation Zones, Calculated HVAC Load Points & Sheet M-301 (#307) ----
    // Partition conditioned L1 (sp-102..105) and L2 (sp-201..203) spaces across two RTU-1 zones (excluding exterior sp-204 Balcony Terrace)
    // so ASHRAE 62.1-2019 Normative Appendix A evaluates real multi-zone system ventilation efficiency Ev without double-counting OA.
    { type: "create_zone", zoneId: "zone-thermal-rtu1", name: "RTU-1 Level 1 Thermal Zone", purpose: "thermal", spaceIds: ["sp-102", "sp-103", "sp-104", "sp-105"], servedBy: "rtu-1" },
    { type: "create_zone", zoneId: "zone-vent-rtu1", name: "RTU-1 Level 2 Thermal & Vent Zone", purpose: "ventilation", spaceIds: ["sp-201", "sp-202", "sp-203"], servedBy: "rtu-1" },
    // The rooms' loads and the sheet's basis note are worked from the finished model: showcaseDesignDayLoads.
    { type: "create_sheet", sheetId: "sheet-m301", number: "M-301", name: "HVAC LOAD CALCULATIONS & VENTILATION", discipline: "mechanical", group: "Mechanical", sortOrder: 403 },
    {
      type: "add_field_block",
      itemId: "blk-m301-loads",
      sheetId: "sheet-m301",
      at: { x: 45, y: 100 },
      block: {
        template: "HVAC heating and cooling loads schedule",
        title: "HVAC HEATING & COOLING LOADS SCHEDULE",
        table: { kind: "mech.thermal_loads_table", scope: { kind: "model" } },
      },
    },
    {
      type: "add_field_block",
      itemId: "blk-m301-psych",
      sheetId: "sheet-m301",
      at: { x: 45, y: 270 },
      block: {
        template: "Psychrometric design conditions and coil check",
        title: "PSYCHROMETRIC DESIGN CONDITIONS & COIL SCHEDULE",
        table: { kind: "mech.psychrometric_coil_table", scope: { kind: "zone", zoneId: "zone-thermal-rtu1" } },
      },
    },
    {
      type: "add_field_block",
      itemId: "blk-m301-vent",
      sheetId: "sheet-m301",
      at: { x: 422, y: 100 },
      block: {
        template: "ASHRAE 62.1 / IMC ventilation schedule",
        title: "OUTDOOR AIR & EXHAUST VENTILATION SCHEDULE",
        table: { kind: "ventilation", scope: { kind: "model" } },
      },
    },

    {
      type: "add_field_block",
      itemId: "blk-m301-zone-air",
      sheetId: "sheet-m301",
      at: { x: 422, y: 350 },
      block: {
        template: "Outdoor air shared by the two RTU-1 zones",
        title: "ZONE AIR BALANCE • RTU-1 SHARED OUTDOOR AIR",
        table: { kind: "pressurization", scope: { kind: "zone", zoneId: "zone-thermal-rtu1" } },
      },
    },

    {
      type: "create_text_note", itemId: "note-m301-selection", ownerId: "sheet-m301",
      at: { x: 45, y: 443 }, width: 340, textSize: 4,
      paragraphs: [
        { runs: [{ text: "RTU-1    /    EQUIPMENT REVIEW    •    HOLD FOR SELECTION", bold: true }] },
        { runs: [{ text: "Trane Precedent YHK072A4S0M, six tons nominal. This candidate needs a factory selection at the building peak and at part load. Confirm sensible cooling, moisture removal, fan heat and available external static pressure before release." }] },
        { runs: [{ text: "BA-101 through BA-105 use the proposed terminal flows for balance and controls. Compare each outlet with the calculated room airflow above. Verify supply temperature, ventilation and transfer paths before final balancing." }] },
      ],
    },
    {
      type: "create_text_note", itemId: "note-m301-connections", ownerId: "sheet-m301",
      at: { x: 422, y: 443 }, width: 345, textSize: 4,
      paragraphs: [
        { runs: [{ text: "RTU-1    /    OCCUPIED AIR BALANCE    •    CFM", bold: true }] },
        { runs: [{ text: "Supply 2,000. Return 1,070 on Level 1 and 630 on Level 2. Exhaust 150 on each floor through EF-1. At minimum outdoor air, relieve 100 of the 1,700 return and mix 1,600 recirculated with 400 outdoor." }] },
        { runs: [{ text: "Verify transfers with doors closed. Print to studio 120, reception to restroom 30, loft to restroom 50. Confirm 400 relief at boost and 1,700 at full economizer." }] },
      ],
    },

    // ---- Sheet M-302: Live Color-Coded HVAC Thermal & Duct Analysis Plans (#354) ----
    {
      type: "create_view",
      viewId: "view-mech-l1-cooling",
      name: "Level 1 — Cooling Load Density",
      viewType: "floor_plan",
      crop: { min: pt(-2 * FT, -7 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) },
      props: {
        level: "Level 1",
        scale: 80,
        ...MECH_ANALYSIS_PLAN,
        hiddenElementIds: ["cafe-island-l1"],
        hvacOverlay: { mode: "cooling_density", showLegend: true, showLabels: true },
      },
    },
    {
      type: "create_view",
      viewId: "view-mech-l1-critical",
      name: "Level 1 — Duct Critical Path",
      viewType: "floor_plan",
      crop: { min: pt(-2 * FT, -7 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) },
      props: {
        level: "Level 1",
        scale: 80,
        ...MECH_ANALYSIS_PLAN,
        hiddenElementIds: ["cafe-island-l1"],
        hvacOverlay: { mode: "duct_critical_path", showLegend: true, showLabels: true },
      },
    },
    {
      type: "create_view",
      viewId: "view-mech-l1-velocity",
      name: "Level 1 — Duct Air Velocity",
      viewType: "floor_plan",
      crop: { min: pt(-2 * FT, -7 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) },
      props: {
        level: "Level 1",
        scale: 80,
        ...MECH_ANALYSIS_PLAN,
        hiddenElementIds: ["cafe-island-l1"],
        hvacOverlay: { mode: "duct_velocity", showLegend: true, showLabels: true },
      },
    },
    {
      type: "create_view",
      viewId: "view-mech-l2-cooling",
      name: "Level 2 — Cooling Load Density",
      viewType: "floor_plan",
      crop: { min: pt(-2 * FT, -7 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) },
      props: {
        level: "Level 2",
        scale: 80,
        ...MECH_ANALYSIS_PLAN,
        hvacOverlay: { mode: "cooling_density", showLegend: true, showLabels: true },
      },
    },
    { type: "create_sheet", sheetId: "sheet-m302", number: "M-302", name: "HVAC THERMAL & DUCT ANALYSIS", discipline: "mechanical", group: "Mechanical", sortOrder: 404 },
    { type: "place_viewport", viewportId: "vp-m302-l1-cool", sheetId: "sheet-m302", viewId: "view-mech-l1-cooling", center: { x: 225, y: 170 } },
    { type: "place_viewport", viewportId: "vp-m302-l1-crit", sheetId: "sheet-m302", viewId: "view-mech-l1-critical", center: { x: 595, y: 170 } },
    { type: "place_viewport", viewportId: "vp-m302-l1-vel", sheetId: "sheet-m302", viewId: "view-mech-l1-velocity", center: { x: 225, y: 425 } },
    { type: "place_viewport", viewportId: "vp-m302-l2-cool", sheetId: "sheet-m302", viewId: "view-mech-l2-cooling", center: { x: 595, y: 425 } },

    // ---- Sheet M-303: ASHRAE 90.1 / 183 Building Envelope & EnergyPlus 26.1 Load Assumptions ----
    { type: "create_sheet", sheetId: "sheet-m303", number: "M-303", name: "ENVELOPE & HVAC LOAD ASSUMPTIONS", discipline: "mechanical", group: "Mechanical", sortOrder: 405 },
    {
      type: "create_text_note",
      itemId: "note-m303-basis",
      ownerId: "sheet-m303",
      at: { x: 45, y: 38 },
      width: 720,
      paragraphs: [
        { runs: [{ text: "BUILDING ENVELOPE & HVAC LOAD MODELING BASIS — ASHRAE 90.1-2019 / STANDARD 183 / ENERGYPLUS 26.1", bold: true }] },
        { runs: [{ text: "1. THE SCHEDULES USE THE ENERGYPLUS MODEL. DESIGN-DAY SOLAR GAINS USE TRUE BEARINGS. SUBTRACT THE CLOCKWISE TURN FROM PLAN NORTH TO TRUE NORTH FROM EACH PLAN AZIMUTH." }] },
        { runs: [{ text: "2. PRESCRIPTIVE ENVELOPE COMPLIANCE (ASHRAE 90.1-2019 SEC. 5.5, CLIMATE ZONE 4A): OPAQUE WALLS U <= 0.064, ROOFS U <= 0.032, VERTICAL GLAZING U <= 0.36 & SHGC <= 0.36, OVERALL VERTICAL FENESTRATION WWR <= 40%." }] },
        { runs: [{ text: "3. DESIGN-DAY EVIDENCE: REVIEW THE INPUT DIGEST AND UNRESOLVED FACTS BEFORE COMPARING NATIVE ZONE SENSIBLE LOADS." }] },
      ],
    },
    {
      type: "add_field_block",
      itemId: "blk-m303-envelope",
      sheetId: "sheet-m303",
      at: { x: 45, y: 58 },
      block: {
        template: "ASHRAE 90.1 building envelope and fenestration schedule",
        title: "BUILDING ENVELOPE & FENESTRATION SCHEDULE (ASHRAE 90.1 / 183)",
        table: { kind: "mech.building_envelope_table", scope: { kind: "model" } },
      },
    },
    {
      type: "add_field_block",
      itemId: "blk-m303-assumptions",
      sheetId: "sheet-m303",
      at: { x: 45, y: 374 },
      block: {
        template: "ASHRAE 183 / 62.1 HVAC load basis and EnergyPlus 26.1 assumptions schedule",
        title: "HVAC LOAD BASIS & ENERGYPLUS 26.1 ASSUMPTIONS SCHEDULE",
        table: { kind: "mech.load_assumptions_table", scope: { kind: "model" } },
      },
    },

    // ---- Electrical Views & Sheets (E-101 L1 & L2/Roof Power + Panels; E-102 Separate Lighting & Controls Plans; E-201 One-Line + Controls Diagram + Schedules) ----
    {
      type: "create_view",
      viewId: "view-elec-power",
      name: "Level 1 — Electrical Power Plan",
      viewType: "floor_plan",
      crop: { min: pt(-14 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) },
      props: {
        level: "Level 1",
        scale: 96,
        viewTemplateId: "vt-elec-power",
        viewBottomMm: 0,
        cutHeightMm: Math.round(4 * FT),
        viewTopMm: Math.round(10 * FT),
        categoryOverrides: ELEC_POWER_HIDE,
      },
    },
    {
      type: "create_view",
      viewId: "view-elec-power-l2",
      name: "Level 2 & Roof — Electrical Power Plan",
      viewType: "floor_plan",
      crop: { min: pt(-2 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) },
      props: {
        level: "Level 2",
        scale: 96,
        viewTemplateId: "vt-elec-power",
        categoryOverrides: ELEC_POWER_L2_HIDE,
      },
    },
    {
      type: "create_view",
      viewId: "view-elec-ltg",
      name: "Level 1 — Lighting Plan",
      viewType: "ceiling_plan",
      crop: { min: pt(-4 * FT, -4 * FT), max: pt(W_ALL + 4 * FT, D_ALL + 4 * FT) },
      props: {
        level: "Level 1",
        scale: 64,
        viewBottomMm: 7.5 * FT,
        showFloorUnderlay: true,
        viewTemplateId: "vt-elec-lighting",
      },
    },
    {
      type: "create_view",
      viewId: "view-elec-ctrl",
      name: "Level 1 — Lighting Controls Plan",
      viewType: "ceiling_plan",
      crop: { min: pt(-4 * FT, -4 * FT), max: pt(W_ALL + 4 * FT, D_ALL + 4 * FT) },
      props: {
        level: "Level 1",
        scale: 64,
        discipline: "electrical",
        categoryOverrides: ELEC_CTRL_HIDE,
        circuitGraphics: { style: "chamfered", hashMarksOn: "home_runs_and_switch_legs", showCircuits: false, switchLegs: true },
      },
    },
    { type: "create_view", viewId: "view-sched-feeders", name: "Feeder schedule", viewType: "schedule", props: { discipline: "electrical", formSchedule: { kind: "feeder", template: builtinFormTemplate("feeder") } } },
    { type: "create_view", viewId: "view-sched-hp1", name: "Panel HP-1 Schedule (480Y/277V)", viewType: "schedule", props: { discipline: "electrical", formSchedule: { kind: "panel", elementId: "hp-1", template: builtinFormTemplate("panel"), rules: "nec-2023" } } },
    { type: "create_view", viewId: "view-sched-lp1", name: "Panel LP-1 Schedule (208Y/120V)", viewType: "schedule", props: { discipline: "electrical", formSchedule: { kind: "panel", elementId: "lp-1", template: builtinFormTemplate("panel"), rules: "nec-2023" } } },
    { type: "create_view", viewId: "view-sched-lctrl", name: "Lighting Controls Schedule", viewType: "schedule", props: { discipline: "electrical", formSchedule: { kind: "lighting_controls", template: builtinFormTemplate("lighting_controls") } } },
    {
      type: "create_view",
      viewId: "view-sched-ltg",
      name: "Lighting Fixture Schedule",
      viewType: "schedule",
      props: {
        discipline: "electrical",
        scheduleV2: {
          ...LIGHTING_FIXTURE_SCHEDULE,
          name: "LIGHTING FIXTURE SCHEDULE (BY TYPE)",
          itemize: false,
          groups: [],
          sort: [{ path: "type_name", direction: "asc" }],
          columns: [
            { id: "type_name", kind: "field", path: "type_name", heading: "TYPE" },
            { id: "family", kind: "field", path: "family", heading: "DESCRIPTION" },
            { id: "count", kind: "field", path: "count", heading: "QTY", total: true },
            { id: "lumens", kind: "parameter", path: "lumens", heading: "LUMENS", hideWhenEmpty: true },
            // Print hundredths for both columns so the published fixture inputs reconcile with the grouped totals.
            { id: "watts", kind: "parameter", path: "watts", heading: "WATTS", precision: { kind: "decimals", digits: 2 }, hideWhenEmpty: true },
            { id: "total_watts", kind: "parameter", path: "watts", heading: "TOTAL W", precision: { kind: "decimals", digits: 2 }, total: true, hideWhenEmpty: true },
            { id: "voltage", kind: "parameter", path: "voltage", heading: "VOLTS", hideWhenEmpty: true },
            { id: "emergency", kind: "parameter", path: "emergency", heading: "EM", hideWhenEmpty: true },
            { id: "cut_sheet", kind: "parameter", path: "cut_sheet", heading: "CUT SHEET", hideWhenEmpty: true },
          ],
        },
      },
    },
    // E-201 shows the entire MDP tree. The separate data center adds unrelated roots after this sheet is placed.
    { type: "create_view", viewId: "view-oneline", name: "Electrical One-Line Diagram", viewType: "detail", props: { discipline: "electrical", diagram: { kind: "one_line", hints: { title: "ELECTRICAL ONE-LINE DIAGRAM", roots: ["mdp"], showLoads: true, showLinkLoads: true, showWarnings: true, faultCurrent: true, lengthMode: "shortest" } } } },
    {
      type: "create_view",
      viewId: "view-oneline-dist",
      name: "Electrical Distribution One-Line (≥ 60A)",
      viewType: "detail",
      props: {
        discipline: "electrical",
        diagram: {
          kind: "one_line",
          hints: {
            title: "DISTRIBUTION ONE-LINE DIAGRAM (≥ 60A FEEDERS)",
            showLoads: true,
            showLinkLoads: true,
            showWarnings: true,
            faultCurrent: true,
            compact: true,
            maxWidthMm: 780,
            minLoadRatingA: 60,
            phaseScope: "new",
            includeEquipmentIds: ["rtu-1"],
          },
        },
      },
    },
    {
      type: "create_view",
      viewId: "view-controls",
      name: "Lighting Controls Diagram",
      viewType: "detail",
      props: {
        discipline: "electrical",
        diagram: {
          kind: "controls_diagram",
          hints: {
            title: "LIGHTING CONTROLS & SWITCHING DIAGRAM",
            notes: [
              "Provide UL 924 automatic load control relay on switched emergency fixtures (Zones A, B & D).",
              "Exterior wall sconces (Zone D) controlled via roof-mounted photocell + astronomic timeclock.",
            ],
          },
        },
      },
    },

    { type: "create_sheet", sheetId: "sheet-e001", number: "E-001", name: "ELECTRICAL GENERAL NOTES & STANDARDS", discipline: "electrical", group: "Electrical", sortOrder: 500 },

    { type: "create_sheet", sheetId: "sheet-e101", number: "E-101", name: "POWER PLANS & PANEL SCHEDULES", discipline: "electrical", group: "Electrical", sortOrder: 501 },
    { type: "create_text_note", itemId: "note-e101-remap", ownerId: "sheet-e101", at: { x: 486, y: 302 }, width: 250, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "R-17 / DEDICATED BRANCH REMAP", bold: true }] },
        { runs: [{ text: "Run storey-wall-face-part-copy with showcase=true to review LP-1 position 17 to 19. Only the receptacle and its branch copy to Level 2." }] },
        { runs: [{ text: "WALL RECESSES / R-01 50 mm, R-02 AND GFCI-M1 20 mm", bold: true }] },
        { runs: [{ text: "Preview wall-recess with showcase=true and the Studio IFC. Check the linked wall in section even when the box fits its native recess." }] },
      ] },
    // The wall-symbol-under-run example reuses R-01 from this plan for
    // a side-by-side proof with and without a double-line overhead run.
    { type: "place_viewport", viewportId: "vp-elec-power", sheetId: "sheet-e101", viewId: "view-elec-power", center: { x: 225, y: 175 } },
    { type: "place_viewport", viewportId: "vp-elec-power-l2", sheetId: "sheet-e101", viewId: "view-elec-power-l2", center: { x: 225, y: 425 } },
    { type: "place_viewport", viewportId: "vp-sched-feeders", sheetId: "sheet-e101", viewId: "view-sched-feeders", center: { x: 225, y: 300 }, title: "none" },
    { type: "place_viewport", viewportId: "vp-sched-hp1", sheetId: "sheet-e101", viewId: "view-sched-hp1", center: { x: 615, y: 185 } },
    { type: "place_viewport", viewportId: "vp-sched-lp1", sheetId: "sheet-e101", viewId: "view-sched-lp1", center: { x: 615, y: 425 } },

    { type: "create_sheet", sheetId: "sheet-e102", number: "E-102", name: "LIGHTING & CONTROLS PLANS", discipline: "electrical", group: "Electrical", sortOrder: 502 },
    { type: "place_viewport", viewportId: "vp-elec-ltg", sheetId: "sheet-e102", viewId: "view-elec-ltg", center: { x: 230, y: 305 } },
    { type: "place_viewport", viewportId: "vp-elec-ctrl", sheetId: "sheet-e102", viewId: "view-elec-ctrl", center: { x: 600, y: 305 } },

    // Sheet E-104: Site power duct bank DB-1 (conduit routing), plan of the bank from the transformer pad into MEP / Electrical Room 101.
    {
      type: "create_view",
      viewId: "view-elec-site-power",
      name: "Site Power — Duct Bank DB-1",
      viewType: "floor_plan",
      crop: { min: pt(-52 * FT, -8 * FT), max: pt(24 * FT, 26 * FT) },
      props: { level: "Level 1", discipline: "electrical", scale: 96, visualStyle: "wireframe", viewBottomMm: Math.round(-12 * FT), viewDepthMm: 0 },
    },
    { type: "create_sheet", sheetId: "sheet-e104", number: "E-104", name: "SITE POWER DUCT BANK & CONDUIT", discipline: "electrical", group: "Electrical", sortOrder: 506 },
    { type: "place_viewport", viewportId: "vp-elec-site-power", sheetId: "sheet-e104", viewId: "view-elec-site-power", center: { x: 330, y: 260 } },
    {
      type: "create_text_note",
      itemId: "note-e104-duct-bank",
      ownerId: "sheet-e104",
      at: { x: 55, y: 470 },
      width: 560,
      paragraphs: [
        { runs: [{ text: "DUCT BANK DB-1: 1 x 3 WAYS, 4\" SCH 40 PVC AT 7-1/2\" CENTRES, 2'-0\" MIN COVER", bold: true }] },
        { runs: [{ text: "Each way turns 45° at a 24-inch radius (NEC Chapter 9 Table 2, other bends, 16 inches for one-shot). Continuing Way 1 carries its 45° toward the 360° limit between pull points." }] },
        { runs: [{ text: "Way 1 ends open under the slab of MEP / Electrical Room 101 for the service stub-up; spare ways are capped. Passes under storm Line B and over the sanitary lateral." }] },
        { runs: [{ text: dbOutsideMm !== null && dbArea
          ? `Schedule 40 PVC per way — standard OD ${dbOutsideMm} mm (NEMA TC 2). Total internal area ${dbArea.totalIn2} in² (NEC 2023 Chapter 9, Table 4). Apply fill limits separately.`
          : "Confirm the Schedule 40 PVC outside diameter and internal area before checking spacing and fill." }] },
        { runs: [{ text: "Way 1 pull length: use the conductor-path example to measure both tangents and the bend. Add stub-up and terminal tails separately." }] },
        { runs: [{ text: "NOTE: Built-in conduit sizes and bend radii are preliminary and require review by a licensed electrical engineer prior to permit." }] },
      ],
    },

    { type: "create_sheet", sheetId: "sheet-e201", number: "E-201", name: "ELECTRICAL ONE-LINE DIAGRAM", discipline: "electrical", group: "Electrical", sortOrder: 503 },
    { type: "place_viewport", viewportId: "vp-oneline", sheetId: "sheet-e201", viewId: "view-oneline", center: { x: 420, y: 295 } },
    {
      type: "create_view",
      viewId: "view-e201-outage",
      name: "Breaker outage and project standby supply",
      viewType: "schedule",
      props: {
        discipline: "electrical",
        scheduleV2: {
          name: "OUTAGE AND STANDBY CHECK",
          source: { kind: "classes", classes: ["mep.service_link"], includeSubclasses: true },
          filters: [{ path: "name", op: "equals", value: "MDP-1,3,5" }],
          columns: [
            { id: "name", kind: "field", path: "name", heading: "BREAKER OPEN", widthMm: 32 },
            { id: "outage.summary", kind: "field", path: "outage.summary", heading: "OUTAGE IMPACT", widthMm: 100 },
            { id: "standby.summary", kind: "field", path: "standby.summary", heading: "PROJECT STANDBY INVENTORY AND EMERGENCY LOADS", widthMm: 162 },
          ],
          sort: [], groups: [], itemize: true, grandTotals: false,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.3, emptyText: "—" },
          footerNotes: ["Connectivity only. Check the standby role on UPS-A1. Run electrical-outage and standby-sources with showcase = true."],
        },
      },
    },
    { type: "place_viewport", viewportId: "vp-e201-outage", sheetId: "sheet-e201", viewId: "view-e201-outage", center: { x: 190, y: 546 } },

    // ---- Sheet E-204: one panel under two registered demand rule sets (#1098) ----
    // The same panel, the same connected loads, two sets of rules a schedule can store by id. Each schedule prints the rules it used.
    { type: "create_view", viewId: "view-sched-hp1-demand-standard", name: "Panel HP-1 Demand: NEC 2023 Standard Method", viewType: "schedule", props: { discipline: "electrical", formSchedule: { kind: "panel", elementId: "hp-1", template: builtinFormTemplate("panel"), rules: "nec-2023" } } },
    { type: "create_view", viewId: "view-sched-hp1-demand-hospital", name: "Panel HP-1 Demand: NEC 2023 Hospital Lighting", viewType: "schedule", props: { discipline: "electrical", formSchedule: { kind: "panel", elementId: "hp-1", template: builtinFormTemplate("panel"), rules: "nec-2023-hospital" } } },
    // A profile saved in the project: the standard method with one line changed and the reason for it. A schedule names it like any registered rule set.
    {
      type: "save_catalog_entry",
      entry: {
        type: "demand_profile",
        name: "showcase.hp1-lighting-controls",
        description: "Showcase example of a project demand profile. The figure is made up, not a code value.",
        edition: "2023",
        profile: {
          id: "showcase.hp1-lighting-controls",
          label: "Showcase project profile: lighting controls",
          version: "1",
          base: "nec-2023",
          overrides: [{ line: "lighting", rule: { kind: "factor", factor: 0.9 }, reason: "Showcase example: a made-up figure standing in for the engineer's decision, not a code value", by: "MutinyBIM Showcase" }],
        },
      },
    },
    // A panel can name its own profile, with the reason. LP-1's schedule on E-101 prints it. The figure changes nothing today
    // (LP-1's receptacles are under 10 kVA); it is here to show the mechanism, and says it is not a code value.
    {
      type: "save_catalog_entry",
      entry: {
        type: "demand_profile",
        name: "showcase.lp1-receptacles",
        description: "Showcase example of a profile a panel names for itself. Not a code value.",
        edition: "2023",
        profile: {
          id: "showcase.lp1-receptacles",
          label: "Showcase project profile: receptacles at 100%",
          version: "1",
          base: "nec-2023",
          overrides: [{ line: "receptacle", rule: { kind: "full" }, reason: "Showcase example: every receptacle counted at 100%, a made-up project decision, not a code value", by: "MutinyBIM Showcase" }],
        },
      },
    },
    { type: "set_element_values", elementIds: ["lp-1"], values: { "electrical.demand_profile": "showcase.lp1-receptacles", "electrical.demand_profile_reason": "Showcase example: studio bench receptacles run together" } },
    { type: "create_view", viewId: "view-sched-hp1-demand-project", name: "Panel HP-1 Demand: Project Profile", viewType: "schedule", props: { discipline: "electrical", formSchedule: { kind: "panel", elementId: "hp-1", template: builtinFormTemplate("panel"), rules: "showcase.hp1-lighting-controls" } } },
    {
      type: "save_catalog_entry",
      entry: {
        type: "demand_profile", name: "showcase.hp1-inventory", description: "Review HP-1 allowances before equipment selection.", edition: "2023",
        profile: { id: "showcase.hp1-inventory", label: "HP-1 allowance review", version: "1", base: "showcase.hp1-lighting-controls", overrides: [], inventoryOnly: true },
      },
    },
    { type: "create_view", viewId: "view-sched-hp1-inventory", name: "Panel HP-1 Inventory Only", viewType: "schedule", props: { discipline: "electrical", formSchedule: { kind: "panel", elementId: "hp-1", template: builtinFormTemplate("panel"), rules: "showcase.hp1-inventory" } } },
    { type: "create_sheet", sheetId: "sheet-e204", number: "E-204", name: "DEMAND PROFILES: PANEL HP-1 COMPARED", discipline: "electrical", group: "Electrical", sortOrder: 507 },
    { type: "place_viewport", viewportId: "vp-sched-hp1-demand-standard", sheetId: "sheet-e204", viewId: "view-sched-hp1-demand-standard", center: { x: 225, y: 250 } },
    { type: "place_viewport", viewportId: "vp-sched-hp1-demand-hospital", sheetId: "sheet-e204", viewId: "view-sched-hp1-demand-hospital", center: { x: 615, y: 250 } },
    { type: "place_viewport", viewportId: "vp-sched-hp1-inventory", sheetId: "sheet-e204", viewId: "view-sched-hp1-inventory", center: { x: 615, y: 455 } },
    { type: "place_viewport", viewportId: "vp-sched-hp1-demand-project", sheetId: "sheet-e204", viewId: "view-sched-hp1-demand-project", center: { x: 225, y: 455 } },
    {
      type: "create_text_note",
      itemId: "note-e204-demand-profiles",
      ownerId: "sheet-e204",
      at: { x: 60, y: 90 },
      width: 700,
      paragraphs: [
        { runs: [{ text: "DEMAND PROFILES", bold: true }] },
        { runs: [{ text: "A demand profile is the set of rules that turns everything connected below a panel into its calculated load. All four schedules read panel HP-1; only the rules differ. Each schedule names the rules it used." }] },
        { runs: [{ text: "Left: the NEC 2023 standard method. Right: the same method with the hospital lighting demand steps, so only the lighting line and the total change. Below left, a project profile changes the lighting line and records why. Below right, the same estimates appear as inventory only, with sizing withheld. A schedule's Demand figures setting lists every registered rule set and every profile saved in the project." }] },
        { runs: [{ text: "SHOWCASE EXERCISE: A PROJECT PROFILE", bold: true }] },
        { runs: [{ text: "Run the demand-profile example, or read HP-1 with ctx.read(\"electrical.loads\", { panel: \"HP-1\", nec_edition: \"2023\", profile }). Give a profile derived from nec-2023 with one line changed and a reason; the reason prints as that line's citation. Nothing is saved by the read. To keep one, save it as a demand_profile catalog record: its name is what a schedule stores." }] },
        { runs: [{ text: "A panel can also name its own profile with a reason (select the panel; in its Electrical properties, the Demand profile control takes the profile and its reason). Panel LP-1 does: its schedule on E-101 prints the profile and the reason. Without a reason the profile is not used, and the schedule says so. Demand facts typed on a panel feed a profile that reads them. They are written like floor_area=120; laundry_circuits=1 (made-up example values; no Showcase panel sets any)." }] },
        { runs: [{ text: `Separate school example  /  NEC 2020 Table 220.12  /  1,000 ft² gives ${Math.round(densityLoads(SCHOOL_LIGHTING_2020, SPACE_USE_RATE_TARGETS, { areaM2: measure("area", 1000, "ft2").value, occupants: null }).lines[0]!.value)} VA minimum including continuous loading. Verify the adopted rate. Run school-lighting to check another area.` }] },
        { runs: [{ text: "The figures in a project profile are the engineer's decision, not code values. A profile whose values are not yet checked against its source says UNVERIFIED on every schedule that uses it." }] },
      ],
    },

    // What a schedule prints on a project recorded under another wiring code (#1512), in the shared rule's own words.
    // The Showcase's own code of record stays the NEC, so every schedule here keeps its NEC figures.
    {
      type: "create_text_note",
      itemId: "note-e204-recorded-code",
      ownerId: "sheet-e204",
      at: { x: 60, y: 45 },
      width: 700,
      paragraphs: [
        { runs: [{ text: "RECORDED CODES OTHER THAN THE NEC", bold: true }] },
        { runs: [{ text: `The Showcase records the NEC, so its schedules print NEC demand. The same panel in a project recorded under another wiring code keeps its connected loads, and a schedule with no NEC method chosen prints: "Connected loads only. ${noTablesForCode(recordedCodeOutsideNec({ codeName: "I.S. 10101", edition: "2020", status: "confirmed" }) ?? "NEC")}"` }] },
        { runs: [{ text: "SHOWCASE EXERCISE: A CODE WITH NO TABLES", bold: true }] },
        { runs: [{ text: "Run the non-nec-code example in a new model. It records the Canadian Electrical Code, shows the calculation refused by that name, and prints a panel schedule with connected loads only." }] },
      ],
    },

    { type: "create_sheet", sheetId: "sheet-e202", number: "E-202", name: "LIGHTING CONTROLS & FIXTURE SCHEDULES", discipline: "electrical", group: "Electrical", sortOrder: 504 },
    { type: "place_viewport", viewportId: "vp-controls", sheetId: "sheet-e202", viewId: "view-controls", center: { x: 420, y: 175 } },
    { type: "place_viewport", viewportId: "vp-sched-lctrl", sheetId: "sheet-e202", viewId: "view-sched-lctrl", center: { x: 225, y: 440 } },
    { type: "place_viewport", viewportId: "vp-sched-ltg", sheetId: "sheet-e202", viewId: "view-sched-ltg", center: { x: 615, y: 440 } },

    // ---- Sheet E-203: Photometrics & Life-Safety Egress Compliance Plans + Schedules ----
    {
      type: "create_view",
      viewId: "view-elec-photometrics",
      name: "Level 1 — Lighting Photometrics Plan",
      viewType: "ceiling_plan",
      crop: { min: pt(-4 * FT, -4 * FT), max: pt(W_ALL + 4 * FT, D_ALL + 6 * FT) },
      props: {
        level: "Level 1",
        scale: 64,
        discipline: "electrical",
        categoryOverrides: ELEC_LTG_HIDE,
        hiddenElementIds: ["clg-l1-reception", "clg-l1-studio", "clg-l1-restroom"],
        circuitGraphics: { style: "off" },
        photometrics: { photometricsMode: "normal", showContours: true, showGridValues: true, gridSpacingFt: 2 },
      },
    },
    {
      type: "create_view",
      viewId: "view-elec-egress",
      name: "Level 1 — Emergency Egress Lighting Plan",
      viewType: "floor_plan",
      crop: { min: pt(-4 * FT, -7 * FT), max: pt(W_ALL + 4 * FT, D_ALL + 8 * FT) },
      props: {
        level: "Level 1",
        scale: 64,
        discipline: "electrical",
        categoryOverrides: ELEC_LTG_HIDE,
        circuitGraphics: { style: "off" },
        photometrics: { photometricsMode: "egress", showContours: true, showGridValues: true, gridSpacingFt: 2 },
      },
    },
    {
      type: "create_view",
      viewId: "view-sched-photometrics",
      name: "Photometric Summary Schedule",
      viewType: "schedule",
      props: { discipline: "electrical", formSchedule: { kind: "photometric_summary", template: builtinFormTemplate("photometric_summary") } },
    },
    {
      type: "create_view",
      viewId: "view-sched-egress",
      name: "Emergency / Egress Lighting Compliance Schedule",
      viewType: "schedule",
      props: { discipline: "electrical", formSchedule: { kind: "egress_lighting_compliance", template: builtinFormTemplate("egress_lighting_compliance") } },
    },
    { type: "create_sheet", sheetId: "sheet-e203", number: "E-203", name: "PHOTOMETRICS & EGRESS COMPLIANCE", discipline: "electrical", group: "Electrical", sortOrder: 505 },
    // On E-203, mask the contours in the gap between F2-12 and the 15 ft reading row.
    ...["view-rcp-l1", "view-elec-ltg", "view-elec-ctrl", "view-elec-photometrics"].map((ownerId): Command => {
      const photometrics = ownerId === "view-elec-photometrics";
      return {
        type: "add_drawing_item", itemId: `tag-open-service-${ownerId}`, ownerId, shape: "tag", points: [pt(2700, photometrics ? 4825 : 4530)],
        tag: { elementId: "clg-l1-service-open", template: "mark", textSizeMm: 2.5, leader: false, mask: photometrics },
      };
    }),
    // With the new supply outlets, the automatic room labels compete with the ceiling
    // heights on A-104. Put the studio height west of 104 and stack 105 above its height.
    { type: "add_drawing_item", itemId: "tag-a104-studio-cloud", ownerId: "view-rcp-l1", shape: "tag", points: [pt(12192, 3353)],
      tag: { elementId: "clg-l1-studio", template: "mark", textSizeMm: 2.5, leader: false, mask: false } },
    { type: "add_drawing_item", itemId: "tag-a104-sp-105", ownerId: "view-rcp-l1", shape: "tag", points: [pt(15700, 8300)],
      tag: { elementId: "sp-105", template: "name_number", textSizeMm: 2, leader: false, mask: false } },
    // The Print 105 finish hangs over troffer F2-9, so its height is tagged beside the fixture on every ceiling plan.
    ...["view-rcp-l1", "view-elec-ltg", "view-elec-ctrl", "view-elec-photometrics"].map((ownerId): Command => ({
      type: "add_drawing_item", itemId: `tag-print-cloud-${ownerId}`, ownerId, shape: "tag", points: [pt(15700, ownerId === "view-rcp-l1" ? 8000 : 8090)],
      tag: { elementId: "clg-print-cloud", template: "mark", textSizeMm: 2.5, leader: false, mask: false },
    })),
    { type: "place_viewport", viewportId: "vp-elec-photometrics", sheetId: "sheet-e203", viewId: "view-elec-photometrics", center: { x: 235, y: 175 } },
    { type: "place_viewport", viewportId: "vp-elec-egress", sheetId: "sheet-e203", viewId: "view-elec-egress", center: { x: 235, y: 445 } },
    { type: "place_viewport", viewportId: "vp-sched-photometrics", sheetId: "sheet-e203", viewId: "view-sched-photometrics", center: { x: 635, y: 185 } },
    { type: "place_viewport", viewportId: "vp-sched-egress", sheetId: "sheet-e203", viewId: "view-sched-egress", center: { x: 635, y: 430 } },

    // ---- Flagship 5-Sheet Commercial Plumbing Set (P-001 Notes & Legend; P-101 Water/DHWR/Calc/Schedules; P-102 DWV/Storm/Iso; P-103 Fuel Gas/Riser/IFGC Calc; P-501 Linked Details) ----
    { type: "create_sheet", sheetId: "sheet-p001", number: "P-001", name: "PLUMBING GENERAL NOTES, SYMBOLS & LEGEND", discipline: "plumbing", group: "Plumbing", sortOrder: 600 },
    {
      type: "create_text_note",
      itemId: "note-p001-short-takeoff",
      ownerId: "sheet-p001",
      at: { x: 420, y: 440 },
      width: 350,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: SHORT PIPE TAKEOFF (VIEW BELOW)", bold: true }] },
        { runs: [{ text: "The 1\" branch below stopped 30 mm short of its 2\" main, less than the shortest straight piece. Its end was continued into the main's side (routes.continueToSide): it was pulled back and one shortest piece runs into the takeoff, in one edit, with no short stub." }] },
        { runs: [{ text: "The short-pipe-takeoff script does the same in a demo copy." }] },
        { runs: [{ text: "A skewed pipe is refused. The message names both the angle and the sideways miss." }] },
      ],
    },
    {
      type: "create_text_note",
      itemId: "note-p001-general",
      ownerId: "sheet-p001",
      at: { x: 45, y: 55 },
      width: 340,
      paragraphs: standardNoteParagraphs("plumbing-general", {
        extraNotes: [
          "PROVIDE ASSE 1013 REDUCED PRESSURE ZONE (RPZ) BACKFLOW PREVENTER AT BUILDING WATER SERVICE ENTRY WITH FULL-SIZE AIR-GAP FUNNEL PIPED INDIRECTLY TO FLOOR DRAIN (IPC 608.15.2).",
          "PROVIDE PRECHARGED THERMAL EXPANSION TANK (ET-1) ON COLD WATER INLET OF CLOSED HOT WATER SYSTEM SET TO STATIC STREET PRESSURE (IPC 607.3).",
          "INSTALL INLINE BRONZE RECIRCULATION PUMP (RP-1) AND BALANCING VALVE ON DHWR RETURN LOOP; INSULATE ALL HW & HWR PIPING PER IECC C404.4.",
        ],
      }),
    },
    {
      type: "create_text_note",
      itemId: "note-p001-gas",
      ownerId: "sheet-p001",
      at: { x: 420, y: 55 },
      width: 350,
      paragraphs: [
        { runs: [{ text: "FUEL GAS & TESTING NOTES (IFGC 2021 / IPC 2021)", bold: true }] },
        { runs: [{ text: "1. FUEL GAS PIPING SHALL BE SCHEDULE 40 ASTM A53 BLACK STEEL WITH MALLEABLE IRON THREADED FITTINGS (2\" & SMALLER) OR WELDED FITTINGS (2-1/2\" & LARGER)." }] },
        { runs: [{ text: "2. EXTERIOR UTILITY SERVICE REGULATOR GR-SVC REDUCES 25 PSI STREET MAIN TO 2 PSI DELIVERY AT METER GM-1; MEDIUM-PRESSURE 2 PSI GAS MAIN FROM GM-1 TO INTERIOR LINE REGULATOR GR-1 SHALL BE LABELED \"2 PSI GAS\" EVERY 5'-0\" PER IFGC 401.5; LINE REGULATOR GR-1 REDUCES PRESSURE TO 7\" W.C. WITH INTEGRAL VENT LIMITER." }] },
        { runs: [{ text: "3. PROVIDE FULL-SIZE SEDIMENT TRAP (DRIP LEG, MIN 3\" LONG) AND MANUAL SHUTOFF VALVE IMMEDIATELY UPSTREAM OF EACH AUTOMATIC GAS APPLIANCE (WH-2, RTU-1) PER IFGC 408.4." }] },
        { runs: [{ text: "4. ROUTE CONDENSING WATER HEATER (WH-2) ACIDIC CONDENSATE THROUGH INLINE CALCIUM CARBONATE NEUTRALIZER (CN-1) PRIOR TO INDIRECT SANITARY DRAIN DISCHARGE." }] },
        { runs: [{ text: "5. PRESSURE-TEST 2 PSI GAS PIPING AT MINIMUM 10 PSIG FOR 30 MINUTES AND 7\" W.C. PIPING AT MINIMUM 3 PSIG FOR 15 MINUTES PRIOR TO CONCEALMENT (IFGC 406.4)." }] },
      ],
    },

    {
      type: "create_view",
      viewId: "view-plumb-water-l1",
      name: "Level 1 — Overall Domestic Water Plan",
      viewType: "floor_plan",
      crop: { min: pt(-12 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 3 * FT) },
      // Tags off on this overall plan only. The enlarged water-core plan keeps its tags, and the callout stays because callouts are their own drafting category.
      props: { level: "Level 1", scale: 96, viewBottomMm: Math.round(-4 * FT), viewDepthMm: 0, viewTemplateId: "vt-plumb-water", hiddenDraftingCategories: ["tags"] },
    },
    // Live L-shape P-line callout & polygonal crop on P-101 wrapping Restroom 102 + MEP Room 101 + Break Room KS-1 while excluding dry corridor/stairwell!
    {
      type: "create_view",
      viewId: "view-plumb-water-enlarged",
      name: "Enlarged L1 — Water Core",
      viewType: "floor_plan",
      crop: { min: pt(-0.5 * FT, 11.0 * FT), max: pt(22.5 * FT, D_ALL + 1.0 * FT) },
      props: {
        level: "Level 1",
        scale: 48,
        viewBottomMm: Math.round(-4 * FT),
        viewDepthMm: 0,
        viewTemplateId: "vt-plumb-water",
        showClearanceLabels: false,
        offsetStackedRuns: true,
        stackedRunSpacingMm: 1.8,
        stackedRunCallout: true,
        cropPolygon: [
          pt(-0.5 * FT, 11.0 * FT),
          pt(22.5 * FT, 11.0 * FT),
          pt(22.5 * FT, 20.0 * FT),
          pt(19.5 * FT, 20.0 * FT),
          pt(19.5 * FT, D_ALL + 1.0 * FT),
          pt(-0.5 * FT, D_ALL + 1.0 * FT),
        ],
      },
    },
    // Cleanly staggered explicit tags with leaders in the enlarged water core so WH-1, ET-1, RP-1 & RPZ-1 never overlap!
    { type: "add_drawing_item", itemId: "tag-wh1-enl", ownerId: "view-plumb-water-enlarged", shape: "tag", points: [pt(15.6 * FT, 18.8 * FT)], tag: { elementId: "wh-1", template: "mark", leader: true } },
    { type: "add_drawing_item", itemId: "tag-et1-enl", ownerId: "view-plumb-water-enlarged", shape: "tag", points: [pt(9.6 * FT, 18.0 * FT)], tag: { elementId: "et-1", template: "mark", leader: true } },
    { type: "add_drawing_item", itemId: "tag-rp1-enl", ownerId: "view-plumb-water-enlarged", shape: "tag", points: [pt(10.8 * FT, 14.5 * FT)], tag: { elementId: "rp-1", template: "mark", leader: true } },
    { type: "add_drawing_item", itemId: "tag-rpz1-enl", ownerId: "view-plumb-water-enlarged", shape: "tag", points: [pt(3.8 * FT, 13.6 * FT)], tag: { elementId: "rpz-1", template: "mark", leader: true } },
    // Live L-shape P-line callout on Overall Water Plan pointing to Enlarged Domestic Water Wet Core
    {
      type: "add_drawing_item",
      itemId: "co-water-l1",
      ownerId: "view-plumb-water-l1",
      shape: "callout",
      points: [pt(-0.5 * FT, 11.0 * FT), pt(22.5 * FT, D_ALL + 1.0 * FT), pt(25.0 * FT, D_ALL + 2.5 * FT)],
      callout: {
        viewId: "view-plumb-water-enlarged",
        showLabel: false,
        boundary: [
          pt(-0.5 * FT, 11.0 * FT),
          pt(22.5 * FT, 11.0 * FT),
          pt(22.5 * FT, 20.0 * FT),
          pt(19.5 * FT, 20.0 * FT),
          pt(19.5 * FT, D_ALL + 1.0 * FT),
          pt(-0.5 * FT, D_ALL + 1.0 * FT),
        ],
      },
    },
    {
      type: "create_view",
      viewId: "view-plumb-water-l2",
      name: "Level 2 — Domestic Water Plan",
      viewType: "floor_plan",
      crop: { min: pt(-2 * FT, 18.5 * FT), max: pt(21 * FT, D_ALL + 2 * FT) },
      props: { level: "Level 2", scale: 48, viewTemplateId: "vt-plumb-water", offsetStackedRuns: true, stackedRunSpacingMm: 1.8, stackedRunCallout: true },
    },
    {
      type: "create_view",
      viewId: "view-plumb-riser-water",
      name: "Domestic Water & DHWR Riser Diagram",
      viewType: "detail",
      props: { discipline: "plumbing", diagram: { kind: "plumbing_riser", hints: { systemKinds: ["domestic_cold_water", "domestic_hot_water", "domestic_hot_water_return"], showLoads: true, hidden: [SHORT_TAKEOFF_SYSTEM, PARTS_ON_SIDE_SYSTEM] } } },
    },
    { type: "create_view", viewId: "view-sched-plumb", name: "Plumbing Fixture Schedule", viewType: "schedule", props: { discipline: "plumbing", scheduleV2: plumbingScheduleDef } },
    { type: "create_view", viewId: "view-sched-wh", name: "Water Heater Schedule", viewType: "schedule", props: { discipline: "plumbing", scheduleV2: waterHeaterScheduleDef } },
    { type: "create_view", viewId: "view-sched-pumps", name: "Plumbing Pump Schedule", viewType: "schedule", props: { discipline: "plumbing", scheduleV2: pumpScheduleDef } },
    { type: "create_view", viewId: "view-sched-pipe-insulation", name: "Pipe Insulation Schedule", viewType: "schedule", props: { discipline: "plumbing", formSchedule: { kind: "pipe_insulation", template: builtinFormTemplate("pipe_insulation") } } },
    { type: "create_sheet", sheetId: "sheet-p101", number: "P-101", name: "DOMESTIC WATER PLANS, RISER & SCHEDULES", discipline: "plumbing", group: "Plumbing", sortOrder: 601 },
    { type: "place_viewport", viewportId: "vp-water-l1", sheetId: "sheet-p101", viewId: "view-plumb-water-l1", center: { x: 145, y: 100 } },
    { type: "place_viewport", viewportId: "vp-water-enlarged", sheetId: "sheet-p101", viewId: "view-plumb-water-enlarged", center: { x: 145, y: 265 } },
    { type: "place_viewport", viewportId: "vp-water-l2", sheetId: "sheet-p101", viewId: "view-plumb-water-l2", center: { x: 145, y: 420 } },
    { type: "place_viewport", viewportId: "vp-riser-water", sheetId: "sheet-p101", viewId: "view-plumb-riser-water", center: { x: 600, y: 155 } },
    // Align the live schedule's right edge with the water riser and leave space above the Hunter curve.
    { type: "place_viewport", viewportId: "vp-sched-plumb", sheetId: "sheet-p101", viewId: "view-sched-plumb", center: { x: 575, y: 340 } },
    { type: "place_viewport", viewportId: "vp-sched-wh", sheetId: "sheet-p101", viewId: "view-sched-wh", center: { x: 600, y: 460 } },
    { type: "place_viewport", viewportId: "vp-sched-pumps", sheetId: "sheet-p101", viewId: "view-sched-pumps", center: { x: 600, y: 525 } },
    {
      type: "add_field_block",
      itemId: "calc-water-loss",
      sheetId: "sheet-p101",
      at: { x: 45, y: 492 },
      textSize: 1.85,
      block: {
        template: "Domestic Water Pressure Loss Calculation (ASHRAE Modified Hunter's Curve)",
        subjectId: "sys-dcw",
        title: "WATER PRESSURE LOSS CALCULATION",
        calc: { template: WATER_PRESSURE_LOSS_TEMPLATE_ID },
      },
    },
    {
      type: "add_drawing_item",
      itemId: "fig-hunter-curve",
      ownerId: "sheet-p101",
      shape: "figure",
      points: [{ x: 246, y: 424 }, { x: 398, y: 504 }],
      figure: {
        kind: "chart",
        chart: "plumbing.hunter_curve",
        title: "MODIFIED HUNTER'S CURVE",
      },
    },
    {
      type: "add_drawing_item",
      itemId: "fig-friction-loss",
      ownerId: "sheet-p101",
      shape: "figure",
      points: [{ x: 246, y: 508 }, { x: 398, y: 588 }],
      figure: {
        kind: "chart",
        chart: "plumbing.friction_loss_chart",
        title: "PIPE FRICTION LOSS (HAZEN-WILLIAMS C=130)",
      },
    },

    // Stop both Level 1 plans below the Level 2 sanitary header and its U-201 load point.
    {
      type: "create_view",
      viewId: "view-plumb-dwv-l1",
      name: "Level 1 — Overall Sanitary, Vent & Storm Plan",
      viewType: "floor_plan",
      crop: { min: pt(-15 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 3 * FT) },
      props: { level: "Level 1", scale: 96, viewTopMm: Math.round(10.5 * FT), viewBottomMm: Math.round(-6 * FT), viewDepthMm: 0, viewTemplateId: "vt-plumb-dwv" },
    },
    {
      type: "create_view",
      viewId: "view-plumb-dwv-enlarged",
      name: "Enlarged L1 — DWV Core",
      viewType: "floor_plan",
      crop: { min: pt(-1 * FT, 11.5 * FT), max: pt(22 * FT, D_ALL + 1.5 * FT) },
      props: { level: "Level 1", scale: 48, viewTopMm: Math.round(10.5 * FT), viewBottomMm: Math.round(-6 * FT), viewDepthMm: 0, viewTemplateId: "vt-plumb-dwv" },
    },
    // P-102 at 1:96. Keep both fixture marks clear and set the storm label over the stair, clear of the A-201 section mark.
    { type: "add_drawing_item", itemId: "tag-dwv-restroom", ownerId: "view-plumb-dwv-l1", shape: "tag", points: [pt(9.3 * FT, 26.5 * FT)], tag: { elementId: "sp-102", template: "name_number", leader: false } },
    { type: "add_drawing_item", itemId: "tag-dwv-reception", ownerId: "view-plumb-dwv-l1", shape: "tag", points: [pt(26 * FT, 7 * FT)], tag: { elementId: "sp-103", template: "name_number", leader: false } },
    {
      type: "add_drawing_item", itemId: "tag-dwv-storm", ownerId: "view-plumb-dwv-l1", shape: "tag", points: [pt(29 * FT, 26.8 * FT)],
      tag: { elementId: stormLeader, template: "pipe_size", leader: true, mask: true },
    },
    {
      type: "add_drawing_item", itemId: "tag-dwv-vent", ownerId: "view-plumb-dwv-l1", shape: "tag", points: [pt(16.5 * FT, 26.5 * FT)],
      tag: { elementId: ventL1EastSeg, template: "pipe_size", leader: true, mask: true },
    },
    // At 1:48 the automatic pipe labels cover the heater clearance and SAN line text.
    {
      type: "add_drawing_item", itemId: "tag-dwv-enlarged-storm", ownerId: "view-plumb-dwv-enlarged", shape: "tag", points: [pt(8 * FT, 28.9 * FT)],
      tag: { elementId: stormMain, template: "pipe_size", leader: true, mask: true },
    },
    {
      type: "add_drawing_item", itemId: "tag-dwv-enlarged-san", ownerId: "view-plumb-dwv-enlarged", shape: "tag", points: [pt(15 * FT, 16.6 * FT)],
      tag: { elementId: kitchenDrain, template: "pipe_size", leader: true, mask: true },
    },
    {
      type: "add_drawing_item", itemId: "tag-dwv-enlarged-san-turn", ownerId: "view-plumb-dwv-enlarged", shape: "tag", points: [pt(5.5 * FT, 17.75 * FT)],
      tag: { elementId: kitchenDrainTurn, template: "pipe_size", leader: true, mask: true },
    },
    { type: "add_drawing_item", itemId: "tag-san-outfall", ownerId: "view-plumb-dwv-l1", shape: "tag", points: [pt(-7 * FT, 25 * FT)], tag: { elementId: sanSeg(), template: "fields", fields: ["pipe.flow"], leader: true, anchorT: 0.92, mask: true } },
    // Live callout box on Overall Sanitary & Vent Plan pointing to Enlarged Sanitary & Vent Wet Core
    { type: "add_drawing_item", itemId: "co-dwv-l1", ownerId: "view-plumb-dwv-l1", shape: "callout", points: [pt(-0.5 * FT, 12.0 * FT), pt(21.5 * FT, D_ALL + 1 * FT), pt(25.0 * FT, D_ALL + 2.5 * FT)], callout: { viewId: "view-plumb-dwv-enlarged", showLabel: false } },
    {
      type: "create_view",
      viewId: "view-plumb-dwv-l2",
      name: "Level 2 — Sanitary, Vent & Storm Plan",
      viewType: "floor_plan",
      crop: { min: pt(-2 * FT, 16.5 * FT), max: pt(21 * FT, D_ALL + 2 * FT) },
      props: { level: "Level 2", scale: 48, viewBottomMm: Math.round(-2 * FT), viewDepthMm: Math.round(1 * FT), viewTemplateId: "vt-plumb-dwv" },
    },
    {
      type: "create_view",
      viewId: "view-plumb-riser-dwv",
      name: "Sanitary, Vent & Storm Riser Diagram",
      viewType: "detail",
      props: { discipline: "plumbing", diagram: { kind: "plumbing_riser", hints: { systemKinds: ["sanitary", "vent", "storm"], compact: true, maxWidthMm: 460, hidden: dwvExampleSystems } } },
    },
    {
      type: "create_view",
      viewId: "view-plumb-iso",
      name: "Sanitary, Vent & Storm Isometric Diagram",
      viewType: "detail",
      props: { discipline: "plumbing", diagram: { kind: "plumbing_isometric", hints: { systemKinds: ["sanitary", "vent", "storm"], hidden: dwvExampleSystems } } },
    },
    { type: "create_sheet", sheetId: "sheet-p102", number: "P-102", name: "SANITARY, VENT & STORM PLANS, RISER & ISO", discipline: "plumbing", group: "Plumbing", sortOrder: 602 },
    { type: "place_viewport", viewportId: "vp-dwv-l1", sheetId: "sheet-p102", viewId: "view-plumb-dwv-l1", center: { x: 145, y: 100 } },
    { type: "place_viewport", viewportId: "vp-dwv-enlarged", sheetId: "sheet-p102", viewId: "view-plumb-dwv-enlarged", center: { x: 145, y: 270 } },
    { type: "place_viewport", viewportId: "vp-dwv-l2", sheetId: "sheet-p102", viewId: "view-plumb-dwv-l2", center: { x: 145, y: 450 } },
    // Leave room on the right for the live riser to grow when the typical bath-group example adds a stack.
    { type: "place_viewport", viewportId: "vp-riser-dwv", sheetId: "sheet-p102", viewId: "view-plumb-riser-dwv", center: { x: 500, y: 145 } },
    { type: "place_viewport", viewportId: "vp-plumb-iso", sheetId: "sheet-p102", viewId: "view-plumb-iso", center: { x: 530, y: 425 } },
    {
      type: "add_field_block",
      itemId: "calc-outfall-audit",
      sheetId: "sheet-p102",
      at: { x: 276, y: 478 },
      textSize: 1.85,
      block: {
        template: "Gravity Outfall & Backwater Audit (MH-1)",
        subjectId: "mh-1",
        title: "GRAVITY OUTFALL & BACKWATER AUDIT",
        calc: { template: OUTFALL_AUDIT_TEMPLATE_ID },
      },
    },
    // Live sanitary sizing (plumbing.size_system) beside the DWV plans: drains laid at the nominal 1/4 in per ft read their
    // own column of Table 710.1(1), and no drain below a water closet is under 3 in. (#1113, #1114). It counts the typical
    // 1BR unit piped to the Level 2 header (U-201).
    {
      type: "add_field_block",
      itemId: "calc-sanitary-sizing",
      sheetId: "sheet-p102",
      // East of the isometric, below its RD-1 mark.
      at: { x: 662, y: 300 },
      textSize: 1.85,
      block: {
        template: "Sanitary Drain Sizing (IPC 710.1)",
        subjectId: "sys-san",
        title: "SANITARY DRAIN SIZING",
        graphics: { cellPaddingMm: 0.9 },
        calc: { template: SANITARY_SIZING_TEMPLATE_ID },
      },
    },

    {
      type: "create_text_note",
      itemId: "note-p102-slope-units",
      ownerId: "sheet-p102",
      at: { x: 276, y: 344 },
      width: 185,
      paragraphs: [
        { runs: [{ text: "DRAINAGE COORDINATION", bold: true }] },
        { runs: [{ text: "Metric routing messages show the drain grade as a percentage. Changing message units does not change the pipe slope." }] },
      ],
    },

    // IPC Chapter 9 venting check (#1128): what the venting rules read on this model, as a note beside the plans.
    {
      type: "create_text_note",
      itemId: "note-p102-venting-check",
      ownerId: "sheet-p102",
      at: { x: 276, y: 392 },
      width: 185,
      paragraphs: showcaseVentingCheckNote(m),
    },

    // ---- Sheet P-103: Level 1 & Roof Fuel Gas Plans (cleanly split so zero L2 furniture bleeds!), ASPE Fuel Gas Riser, Gas Schedules, and Live IFGC Gas Sizing Calc Sheet ----
    {
      type: "create_view",
      viewId: "view-plumb-gas-l1",
      name: "Level 1 — Fuel Gas Plan",
      viewType: "floor_plan",
      crop: { min: pt(-12 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 3 * FT) },
      props: { level: "Level 1", scale: 96, viewTopMm: Math.round(10.5 * FT), viewTemplateId: "vt-plumb-gas" },
    },
    {
      type: "create_view",
      viewId: "view-plumb-gas-roof",
      name: "Roof — Fuel Gas Plan",
      viewType: "floor_plan",
      crop: { min: pt(20 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 3 * FT) },
      props: {
        level: "Level 2",
        scale: 96,
        viewBottomMm: 0,
        cutHeightMm: Math.round(4 * FT),
        viewTopMm: Math.round(12 * FT),
        viewTemplateId: "vt-plumb-gas",
      },
    },
    {
      type: "create_view",
      viewId: "view-plumb-riser-gas",
      name: "ASPE Fuel Gas Riser Diagram",
      viewType: "detail",
      props: { discipline: "plumbing", diagram: { kind: "plumbing_riser", hints: { systemKinds: ["natural_gas"] } } },
    },
    {
      type: "create_view",
      viewId: "view-sched-gas-equip",
      name: "Gas Equipment Schedule",
      viewType: "schedule",
      props: { discipline: "plumbing", formSchedule: { kind: "gas_equipment", template: builtinFormTemplate("gas_equipment") } },
    },
    {
      type: "create_view",
      viewId: "view-sched-gas-conn",
      name: "Gas Connection Schedule",
      viewType: "schedule",
      props: { discipline: "plumbing", formSchedule: { kind: "gas_connections", template: builtinFormTemplate("gas_connections") } },
    },
    { type: "create_sheet", sheetId: "sheet-p103", number: "P-103", name: "FUEL GAS PLAN, RISER & SCHEDULES", discipline: "plumbing", group: "Plumbing", sortOrder: 603 },
    { type: "place_viewport", viewportId: "vp-gas-l1", sheetId: "sheet-p103", viewId: "view-plumb-gas-l1", center: { x: 155, y: 120 } },
    { type: "place_viewport", viewportId: "vp-gas-roof", sheetId: "sheet-p103", viewId: "view-plumb-gas-roof", center: { x: 348, y: 120 } },
    { type: "place_viewport", viewportId: "vp-riser-gas", sheetId: "sheet-p103", viewId: "view-plumb-riser-gas", center: { x: 608, y: 150 } },
    { type: "place_viewport", viewportId: "vp-sched-gas-equip", sheetId: "sheet-p103", viewId: "view-sched-gas-equip", center: { x: 220, y: 350 } },
    { type: "place_viewport", viewportId: "vp-sched-gas-conn", sheetId: "sheet-p103", viewId: "view-sched-gas-conn", center: { x: 220, y: 490 } },
    {
      type: "add_field_block",
      itemId: "calc-gas-sizing",
      sheetId: "sheet-p103",
      at: { x: 445, y: 325 },
      textSize: 1.85,
      block: {
        template: "IFGC Fuel Gas Pipe Sizing Calculation (2 PSI / 7\" w.c.)",
        subjectId: "sys-gas",
        title: "IFGC GAS PIPE SIZING CALCULATION",
        calc: { template: GAS_SIZING_TEMPLATE_ID, options: { useBuiltinFallback: true } },
      },
    },

    ...rectangleLines(studioMin, studioMax).map(([a, b], i): Command => ({
      type: "add_drawing_item", itemId: `studio-ifc-face-${i}`, ownerId: "view-elec-power",
      shape: "line", points: [a, b], lineStyle: { ...lineStyleFor("medium"), tone: "halftone" },
    })),
    {
      type: "create_text_note", itemId: "studio-ifc-label", ownerId: "view-elec-power",
      at: pt(-11 * FT, 26.5 * FT), width: 30, textSize: 1.8,
      paragraphs: [
        { runs: [{ text: "IFC WALL MOUNT", bold: true }] },
        { runs: [{ text: "On Main or a branch." }] },
      ],
    },
    // ---- New-feature annotations & locks showcase ----
    // Multi-line leader callouts (auto-snapped leader landing + always-draggable elbow grip)
    {
      type: "create_text_note",
      itemId: "note-elec-fb1",
      ownerId: "view-elec-power",
      at: pt(47.5 * FT, 11.5 * FT),
      width: 65,
      paragraphs: [
        { runs: [{ text: "FB-1: FLOOR-HOSTED DUPLEX FLOOR BOX", bold: true }] },
        { runs: [{ text: "FLUSH BRASS COVER IN TERRAZZO SLAB" }] },
        { runs: [{ text: "CIRCUIT LP-1-5 (20A/1P)" }] },
      ],
      leaders: [{ to: pt(42.5 * FT, 9.0 * FT) }],
    },
    // Multi-line leader callout placed cleanly between Grid Bubbles A and B pointing at the merged MDP + HP-1 NEC 110.26 clearance zone (always-draggable elbow grip)
    {
      type: "create_text_note",
      itemId: "note-elec-clearance",
      ownerId: "view-elec-power",
      at: pt(-13.2 * FT, 10.6 * FT),
      width: 30,
      textSize: 1.8,
      paragraphs: [
        { runs: [{ text: "NEC 110.26 WORKING SPACE", bold: true }] },
        { runs: [{ text: "42\" MIN CLEAR FRONT OF MDP & HP-1" }] },
      ],
      leaders: [{ to: pt(3.2 * FT, 6.2 * FT), elbow: pt(-1.2 * FT, 13.5 * FT) }],
    },
    // Standard Electrical General Notes & Demolition Notes from the shared @permitzip/bim-library catalog placed on Sheet E-001
    {
      type: "create_text_note",
      itemId: "note-e001-general",
      ownerId: "sheet-e001",
      at: { x: 45, y: 55 },
      width: 320,
      paragraphs: standardNoteParagraphs("electrical-general"),
    },
    {
      type: "create_text_note",
      itemId: "note-e001-demo",
      ownerId: "sheet-e001",
      at: { x: 410, y: 55 },
      width: 320,
      paragraphs: standardNoteParagraphs("electrical-demolition"),
    },
    // One existing, isolated review wall; no circuit, systems or protected proof records to delete.
    {
      type: "create_view",
      viewId: "view-undo-phase-review",
      name: "Undo exercise wall",
      viewType: "floor_plan",
      crop: { min: pt(3500, 28300), max: pt(8600, 29700) },
      props: { discipline: "architecture", level: "Level 1", scale: 50, phaseId: "phase-new", phaseFilterId: "pf-all" },
    },
    { type: "place_viewport", viewportId: "vp-undo-phase-review", sheetId: "sheet-e001", viewId: "view-undo-phase-review", center: { x: 150, y: 450 } },
    {
      type: "create_text_note",
      itemId: "note-e001-type-undo-demo",
      ownerId: "sheet-e001",
      at: { x: 410, y: 440 },
      width: 290,
      paragraphs: [
        { runs: [{ text: "SHOWCASE EXERCISE: UNDO AN EQUIPMENT TYPE CHANGE", bold: true }] },
        { runs: [{ text: "Swap SD-RTU-1 to the 60 A fused switch for 480 V. Compare E-201 with the 208 V switch in the insert-disconnect example." }] },
        { runs: [{ text: "Undo that change. The original disconnect and its circuit return, and the newly added type is removed if no other equipment uses it." }] },
        { runs: [{ text: "SHOWCASE EXERCISE: DELETE AND UNDO IN ANOTHER PHASE", bold: true }] },
        { runs: [{ text: "In a fresh demo copy run undo-delete-keeps-phase (prepare-defaults). The inset wall is General / New construction; Undo exercise / Existing is active." }] },
        { runs: [{ text: "Open the Undo exercise wall view, delete its wall, then Undo your own delete without switching context. Inspect: General / New construction returns." }] },
        { runs: [{ text: "Optional named case: prepare-authored, delete and Undo. Review target / Site E&SC 2 must return." }] },
        { runs: [{ text: "SHOWCASE EXERCISE: AN AGENT UNDOES ITS OWN SAVED REVISION", bold: true }] },
        { runs: [{ text: "In a fresh demo copy an agent runs undo-own-revision (save), then undo: the preview lists the inset wall restored with its original id, and one undo step lands after approval. Another person's revision is refused." }] },
        { runs: [{ text: "SHOWCASE EXERCISE: DISCARD A BRANCH'S CHANGES", bold: true }] },
        { runs: [{ text: "Run discard-branch-changes: branch, then change (delete the inset wall, rename its view, add a level) and discard with branch \"Discard exercise\"; starting a branch never moves another agent. All three go back to Main at the branch's start in one step; the wall keeps its id. Refused on Main." }] },
      ],
    },
    // The part-headroom script reads this 1:1 sheet outline as its actual extrusion profile.
    {
      type: "add_drawing_item", itemId: "e001-part-outline", ownerId: "sheet-e001", shape: "polyline", closed: true,
      points: Array.from({ length: 120 }, (_, i) => {
        const angle = 2 * Math.PI * i / 120;
        const radius = i % 4 < 2 ? 24 : 20;
        return { x: 70 + radius * Math.cos(angle), y: 520 + radius * Math.sin(angle) };
      }),
    },
    {
      type: "create_text_note", itemId: "note-e001-part-headroom", ownerId: "sheet-e001",
      at: { x: 108, y: 510 }, width: 240,
      paragraphs: [
        { runs: [{ text: "PART LIMITS   /   30-TOOTH WHEEL   /   1:1", bold: true }] },
        { runs: [{ text: "Run part-headroom to check a 5 mm extrusion of this outline. Each tooth uses four corners, filling all 120 polygon corners." }] },
        { runs: [{ text: "Compare the remaining outline edges and sketches in the report. The script leaves the model unchanged." }] },
      ],
    },
    // Mark SD-1(E) as Existing (halftone solid) and SD-2(D) as Demolished (dotted halftone + TO BE DEMOLISHED) on the One-Line Diagram
    {
      type: "set_element_phases",
      ids: ["sd-1e"],
      phaseCreated: "phase-existing",
    },
    {
      type: "set_element_phases",
      ids: ["sd-2d"],
      phaseCreated: "phase-existing",
      phaseDemolished: "phase-new",
    },
    // Protect service switchboard MDP via model-wide element lock (right-click -> Unlock element to edit)
    {
      type: "set_element_locks",
      ids: ["mdp"],
      locked: true,
    },
    // Seeded human review markups (non-printing on permit PDFs; vivid colour on screen & agent renders)
    ...SHOWCASE_SHEET_MARKUPS,
  ]);

  // A-103 captures a second reading against the door schedule at seed time.
  // The register-crosswalk script repeats this check against the current model.
  const doorRegister = withModelStatePacks(m, () => {
    const view = m.elements["view-sched-doors"];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("Missing Showcase door schedule");
    const rows = openScheduleWithFallback(m, view.props.scheduleV2, { viewId: view.id, revision: m.revision }).rows();
    const marks = rows.values.get("mark")?.values;
    const handing = rows.values.get("handing")?.values;
    const doors = rows.rowKeys.map((_, i) => ({ mark: marks?.[i], handing: handing?.[i] }))
      .filter((row) => ["D101", "D102", "D103"].includes(String(row.mark)));
    const second = [{ mark: "D102", handing: "LHR" }, { mark: "D101", handing: "RHR" }, { mark: "D999", handing: "RH" }];
    return compareRegisters({ a: { rows: doors }, b: { rows: second }, key: "mark", fields: ["handing"] });
  });
  const handingDiffs = doorRegister.differences.map((d) => `${d.key} (${d.a ?? "blank"} vs ${d.b ?? "blank"})`);
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-a103-registers", ownerId: "sheet-a103",
    at: { x: 125, y: 335 }, width: 215, textSize: 2.5,
    paragraphs: [
      { runs: [{ text: "DOOR HANDING CHECK  /  SAMPLE SECOND READING AT SETUP", bold: true }] },
      { runs: [{ text: `Agrees ${doorRegister.agree.join(", ")}. Differs ${handingDiffs.join(", ")}. Schedule only ${doorRegister.onlyA.join(", ")}. Second reading only ${doorRegister.onlyB.join(", ")}.` }] },
      { runs: [{ text: "Recheck the current schedule with register-crosswalk (showcase=true)." }] },
    ],
  }]);

  // Append CAD-standard Mechanical & Plumbing Drafting Details sheets (M-501 & P-501 + live P-001 Plumbing Legend)
  // P-501 details include the projected indirect discharge gap at RPZ-1.
  m = appendShowcaseDetails(m);
  m = runCmds(m, showcaseGenericImportCategoryCommands());

  // Structural S-504: precast connection details drawn with the Structural add-on's parametric detail components
  m = appendShowcasePrecastDetails(m);
  // S-523: the structural step symbol, a drafting note placed on a footing plan detail.
  m = appendShowcaseStepSymbol(m);

  // Expand two registered SMACNA 2D detail assemblies onto Mechanical Details sheet M-501 via `detailAssemblyCommands`
  const smacnaDetailCmds = withModelStatePacks(m, (): Command[] => {
    const takeoff = detailAssemblyById("mechanical.duct_branch_takeoff_45");
    const trapeze = detailAssemblyById("mechanical.duct_trapeze_hanger");
    if (!takeoff || !trapeze) {
      throw new Error("showcase: missing registered SMACNA mechanical detail assemblies");
    }
    const takeoffScale = takeoff.defaultScale ?? 12;
    const trapezeScale = trapeze.defaultScale ?? 8;
    return [
      {
        type: "create_view",
        viewId: "view-detail-smacna-takeoff",
        name: takeoff.name,
        viewType: "detail",
        props: { scale: takeoffScale, discipline: "mechanical" },
      },
      ...detailAssemblyCommands(takeoff, {
        ownerId: "view-detail-smacna-takeoff",
        idPrefix: "dtl-smacna-takeoff",
        origin: { x: 0, y: 0 },
        detailGroup: takeoff.id,
      }),
      { type: "set_view_crop", viewId: "view-detail-smacna-takeoff", fit: true },
      {
        type: "place_viewport",
        viewportId: "vp-detail-smacna-takeoff",
        sheetId: "sheet-m501",
        viewId: "view-detail-smacna-takeoff",
        center: { x: 670, y: 425 },
      },
      {
        type: "create_view",
        viewId: "view-detail-smacna-trapeze",
        name: trapeze.name,
        viewType: "detail",
        props: { scale: trapezeScale, discipline: "mechanical" },
      },
      ...detailAssemblyCommands(trapeze, {
        ownerId: "view-detail-smacna-trapeze",
        idPrefix: "dtl-smacna-trapeze",
        origin: { x: 0, y: 0 },
        detailGroup: trapeze.id,
      }),
      { type: "set_view_crop", viewId: "view-detail-smacna-trapeze", fit: true },
      {
        type: "place_viewport",
        viewportId: "vp-detail-smacna-trapeze",
        sheetId: "sheet-m501",
        viewId: "view-detail-smacna-trapeze",
        center: { x: 664, y: 185 },
      },
    ];
  });
  m = runCmds(m, smacnaDetailCmds);

  // =========================================================================
  // 8. CIVIL SITE GRADING (LandXML TINs) & EXTERIOR STORM DRAINAGE PACKAGE
  // =========================================================================
  const rcpSize = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "pe" as const, materialId: CIVIL_RCP });
  const stormSys = { id: "sys-storm", kind: CIVIL_STORM_SERVICE, name: "Site Storm Drainage" };

  m = runCmds(m, [
    { type: IMPORT_LANDXML_SURFACES, landXml: buildShowcaseCivilLandXml(), levelId: "L1" } as unknown as Command,
  ]);

  const grading = readGradingSurfaces(m.elements);
  const existingTin = grading.surfaces.find((s) => s.role === "existing");
  const proposedTin = grading.surfaces.find((s) => s.role === "proposed");
  if (!existingTin || !proposedTin) throw new Error("showcase: missing Civil LandXML grading surfaces");
  const northCurbY = Math.round(44 * FT);
  const lawnWallY = northCurbY + HALF_EXT;

  const proposedGradeMm = (xFt: number, yFt: number, fallbackFt: number): number => {
    const hit = querySurfaceElevation(m.elements, xFt * FT, yFt * FT, { elementId: proposedTin.id as never });
    return Math.round(hit ? hit.elevationMm : fallbackFt * FT);
  };
  const pavedRimMm = (xFt: number, yFt: number, fallbackFt: number): number =>
    Math.max(proposedGradeMm(xFt, yFt, fallbackFt), -130);
  const ci1RimMm = pavedRimMm(40, -14, -1.33);
  const ci2RimMm = pavedRimMm(-14, 38, -0.91);
  const smh1RimMm = pavedRimMm(-14, -14, -1.77);
  const of1RimMm = proposedGradeMm(-32, -14, -2.20);
  // 3D cylinder center Z is offsetMm (-1900) + barrel_height/2 - 600, so top sits at offsetMm - 600 + barrel_height; solve barrel_height so 3D rim sits flush with proposed grade.
  const barrelHeightForRim = (rimMm: number) => Math.max(1200, Math.round(rimMm - (-1900 - 600)));

  m = runCmds(m, [
    // Exterior precast gray concrete storm structures with rims dead-flush with proposed TIN grade and level -1600 mm pipe connections straight into barrels!
    { type: "place_part", partId: "ci-1", typeId: "civil-inlet-grate", levelId: "L1", discipline: "civil", position: pt(40 * FT, -14 * FT), offsetMm: -1900, rotationDeg: 0, mark: "CI-1", values: { barrel_height: barrelHeightForRim(ci1RimMm) } },
    { type: "place_part", partId: "ci-2", typeId: "civil-inlet-grate", levelId: "L1", discipline: "civil", position: pt(-14 * FT, 38 * FT), offsetMm: -1900, rotationDeg: 90, mark: "CI-2", values: { barrel_height: barrelHeightForRim(ci2RimMm) } },
    { type: "place_part", partId: "smh-1", typeId: "civil-manhole-48", levelId: "L1", discipline: "civil", position: pt(-14 * FT, -14 * FT), offsetMm: -1900, rotationDeg: 0, mark: "SMH-1", values: { barrel_height: barrelHeightForRim(smh1RimMm) } },
    { type: "place_part", partId: "of-1", typeId: "civil-outfall-hw", levelId: "L1", discipline: "civil", position: pt(-32 * FT, -14 * FT), offsetMm: -1900, rotationDeg: 0, mark: "OF-1", values: { barrel_height: barrelHeightForRim(of1RimMm) } },
    // Reinforced concrete storm pipes routed connector-to-connector on sys-storm with positive gravity slope (>= 0.55% min)
    { type: "route_run", idPrefix: "st-101", levelId: "L1", domain: "pipe", size: rcpSize(15), system: stormSys, points: [], slopeInPerFt: 0.125, from: { kind: "part", partId: "ci-1", connectorId: "out" }, to: { kind: "part", partId: "smh-1", connectorId: "in_e" } },
    { type: "route_run", idPrefix: "st-102", levelId: "L1", domain: "pipe", size: rcpSize(15), system: stormSys, points: [], slopeInPerFt: 0.125, from: { kind: "part", partId: "ci-2", connectorId: "out" }, to: { kind: "part", partId: "smh-1", connectorId: "in_n" } },
    { type: "route_run", idPrefix: "st-103", levelId: "L1", domain: "pipe", size: rcpSize(18), system: stormSys, points: [], slopeInPerFt: 0.125, from: { kind: "part", partId: "smh-1", connectorId: "out" }, to: { kind: "part", partId: "of-1", connectorId: "in" } },
    { type: "set_element_class", elementIds: ["ci-1", "ci-2"], classId: CIVIL_CLASS.stormInlet },
    { type: "set_element_class", elementIds: ["smh-1"], classId: CIVIL_CLASS.manhole },
    { type: "set_element_class", elementIds: ["of-1"], classId: CIVIL_CLASS.outfall },
    { type: "set_element_class", elementIds: ["sys-storm"], classId: CIVIL_CLASS.stormSystem },
    { type: "set_element_values", elementIds: ["ci-1"], values: { [CIVIL_PARAM.rimElevation]: ci1RimMm, [CIVIL_PARAM.invertElevation]: Math.round(-4.40 * FT), [CIVIL_PARAM.inletCapacity]: 2.5 } },
    { type: "set_element_values", elementIds: ["ci-2"], values: { [CIVIL_PARAM.rimElevation]: ci2RimMm, [CIVIL_PARAM.invertElevation]: Math.round(-4.45 * FT), [CIVIL_PARAM.inletCapacity]: 2.5 } },
    { type: "set_element_values", elementIds: ["smh-1"], values: { [CIVIL_PARAM.rimElevation]: smh1RimMm, [CIVIL_PARAM.invertElevation]: Math.round(-4.95 * FT) } },
    { type: "set_element_values", elementIds: ["of-1"], values: { [CIVIL_PARAM.invertElevation]: Math.round(-5.25 * FT) } },
    { type: "set_element_values", elementIds: ["sys-storm"], values: { [CIVIL_PARAM.designIntensity]: 4.0, [CIVIL_PARAM.minSlope]: 0.5 } },
    { type: "create_zone", zoneId: "catchment-c1", name: "C-1 South Apron & Roof", purpose: "drainage_catchment", outline: { levelId: "L1", outline: [pt(0, -22 * FT), pt(76 * FT, -22 * FT), pt(76 * FT, 28 * FT), pt(0, 28 * FT)] }, servedBy: "ci-1" },
    { type: "create_zone", zoneId: "catchment-c2", name: "C-2 North & West Lawn", purpose: "drainage_catchment", outline: { levelId: "L1", outline: [pt(-34 * FT, 28 * FT), pt(56 * FT, 28 * FT), pt(56 * FT, 50 * FT), pt(-34 * FT, 50 * FT)] }, servedBy: "ci-2" },
    { type: "set_element_class", elementIds: ["catchment-c1", "catchment-c2"], classId: CIVIL_CLASS.catchment },
    { type: "set_element_values", elementIds: ["catchment-c1"], values: { [CIVIL_PARAM.surface]: "paved" } },
    { type: "set_element_values", elementIds: ["catchment-c2"], values: { [CIVIL_PARAM.surface]: "lawn_heavy_average" } },
    // Geodetic CRS, vertical datum, US survey feet, combined grid scale factor, and synthetic benchmark (Issue #312).
    {
      type: "set_site_crs",
      crs: {
        crsCode: "EPSG:2283",
        crsLabel: "NAD83 / State Plane North (ftUS)",
        horizontalDatum: "NAD83",
        verticalDatum: "NAVD88",
        linearUnit: "ftUS",
        gridScaleFactor: 0.99995,
        benchmarks: [
          {
            id: "bm-1",
            name: "BM-1",
            elevationMm: Math.round(100.0 * FT),
            description: "Synthetic site control monument (NAVD88)",
          },
        ],
      },
    },
    // Vertical tie (Bug #7): project zero — the Level 1 slab top, FFE — reads 102.00' NAVD88. Civil plans print contours,
    // spot grades and FFE in NAVD88 from this tie (`building.setSiteCrs({ projectBaseElevation })`); BM-1 is only a monument.
    { type: "set_project_origin", mode: "relocate_project", shared: { eastWest: 0, northSouth: 0, elevation: 102 * FT } },
    // Multi-port per-pipe end inverts on storm runs (Issue #314): SMH-1 receives CI-1 at -4.85' and CI-2 at -4.75', discharging at -4.95'.
    { type: "set_element_values", elementIds: ["st-101-s1"], values: { [START_INVERT_KEY]: Math.round(-4.40 * FT), [END_INVERT_KEY]: Math.round(-4.85 * FT) } },
    { type: "set_element_values", elementIds: ["st-102-s1"], values: { [START_INVERT_KEY]: Math.round(-4.45 * FT), [END_INVERT_KEY]: Math.round(-4.75 * FT) } },
    { type: "set_element_values", elementIds: ["st-103-s1"], values: { [START_INVERT_KEY]: Math.round(-4.95 * FT), [END_INVERT_KEY]: Math.round(-5.25 * FT) } },
    // Authored 3D grading feature lines (Issue #315): building pad FFE, north curb, south drainage swale, and ADA entry walk.
    {
      type: CREATE_FEATURE_LINE,
      id: "fl-building-pad",
      name: "Building Pad FFE",
      role: "building_pad",
      closed: true,
      levelId: "L1",
      priority: 100,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: 0, label: "FFE" },
        { xMm: Math.round(66 * FT), yMm: 0, elevationMm: 0, label: "FFE" },
        { xMm: Math.round(66 * FT), yMm: Math.round(38 * FT), elevationMm: 0, label: "FFE" },
        { xMm: 0, yMm: Math.round(38 * FT), elevationMm: 0, label: "FFE" },
      ],
    } as unknown as Command,
    {
      type: CREATE_FEATURE_LINE,
      id: "fl-north-curb",
      name: "North Apron Curb",
      role: "curb_top",
      levelId: "L1",
      priority: 60,
      vertices: [
        { xMm: Math.round(52 * FT), yMm: northCurbY, elevationMm: Math.round(-0.35 * FT), label: "TC" },
        // The curb runs flush with the ground at the lawn wall. Its design heights
        // are independent of the terrain, so a change to either can be detected.
        { xMm: Math.round(22 * FT), yMm: northCurbY, elevationMm: Math.round(-1.13 * FT), label: "TC" },
        { xMm: Math.round(6 * FT), yMm: northCurbY, elevationMm: Math.round(-1.22 * FT), label: "TC" },
        { xMm: Math.round(-14 * FT), yMm: northCurbY, elevationMm: Math.round(-0.91 * FT), label: "TC" },
      ],
    } as unknown as Command,
    {
      type: CREATE_FEATURE_LINE,
      id: "fl-south-swale",
      name: "South Drainage Swale",
      role: "swale",
      levelId: "L1",
      priority: 50,
      vertices: [
        { xMm: Math.round(74 * FT), yMm: Math.round(-14 * FT), elevationMm: Math.round(-0.55 * FT), label: "HP" },
        { xMm: Math.round(40 * FT), yMm: Math.round(-14 * FT), elevationMm: ci1RimMm, label: "LP" },
        { xMm: Math.round(-14 * FT), yMm: Math.round(-14 * FT), elevationMm: smh1RimMm, label: "LP" },
      ],
    } as unknown as Command,
    {
      type: CREATE_FEATURE_LINE,
      id: "fl-ada-walk",
      name: "South ADA Entry Walk",
      role: "ada_route",
      levelId: "L1",
      priority: 80,
      crossSlopePct: 1.5,
      vertices: [
        { xMm: Math.round(33 * FT), yMm: 0, elevationMm: 0, label: "FFE" },
        { xMm: Math.round(33 * FT), yMm: Math.round(-10 * FT), gradePctFromPrev: -2.0, label: "EP" },
      ],
    } as unknown as Command,
    // Check the middle eight feet of the wall's south face against the north curb.
    {
      type: "create_element", elementId: "w-north-lawn", levelId: "L1", kind: "wall",
      label: "North lawn wall", typeId: "type-wall-concrete", baseOffsetMm: -600,
      placement: { kind: "line", start: pt(6 * FT, lawnWallY), end: pt(22 * FT, lawnWallY) },
      size: { thicknessMm: EXT_T, heightMm: 800 },
    },
    {
      type: CREATE_TERRAIN_WALL_CONTACT, id: "twc-north-lawn",
      wallId: "w-north-lawn", wallSide: "right", terrainId: proposedTin.id,
      from: { xMm: Math.round(10 * FT), yMm: lawnWallY }, to: { xMm: Math.round(18 * FT), yMm: lawnWallY },
      gradeLineId: "fl-north-curb",
    } as unknown as Command,
  ]);

  // Civil spot elevations (idea 83): a design top of curb on the north curb, a design finished grade on the
  // south apron, and a surveyed meet-existing shot at the west edge. Each sits on its own TIN's grade and prints
  // in project elevations on C-101 and in NAVD88 on C-106; `civil.build_grading_surface` takes them as TIN vertices.
  const existingGradeMm = (xFt: number, yFt: number): number => {
    const hit = querySurfaceElevation(m.elements, xFt * FT, yFt * FT, { elementId: existingTin.id as never });
    if (!hit) throw new Error(`showcase: no existing grade at ${xFt}, ${yFt} ft`);
    return Math.round(hit.elevationMm);
  };
  m = runCmds(m, [
    { type: CREATE_SPOT_ELEVATION, id: "spot-c101-tc", role: "top_of_curb", basis: "design", levelId: "L1", xMm: Math.round(30 * FT), yMm: northCurbY, elevationMm: proposedGradeMm(30, 44, -0.5) },
    { type: CREATE_SPOT_ELEVATION, id: "spot-c101-fg", role: "grade", basis: "design", levelId: "L1", xMm: Math.round(12 * FT), yMm: Math.round(-36 * FT), elevationMm: proposedGradeMm(12, -36, -1.5) },
    { type: CREATE_SPOT_ELEVATION, id: "spot-c101-me", role: "meet", basis: "survey", levelId: "L1", xMm: Math.round(-37 * FT), yMm: Math.round(97 * FT), elevationMm: existingGradeMm(-37, 97) },
    // Two design grades beside the ME shot, and a small west-lawn tie-in TIN built from those three named spots alone
    // (`spotElevationIds`, no feature lines). It prints on C-101 and is listed in its grading surface schedule.
    { type: CREATE_SPOT_ELEVATION, id: "spot-c101-fg-w1", role: "grade", basis: "design", levelId: "L1", xMm: Math.round(-37 * FT), yMm: Math.round(77 * FT), elevationMm: proposedGradeMm(-37, 77, -1.5) },
    { type: CREATE_SPOT_ELEVATION, id: "spot-c101-fg-w2", role: "grade", basis: "design", levelId: "L1", xMm: Math.round(-31 * FT), yMm: Math.round(87 * FT), elevationMm: proposedGradeMm(-31, 87, -1.4) },
    {
      type: BUILD_GRADING_SURFACE, id: "gs-west-lawn-spots", name: "West Lawn Tie-In (Spots)", role: "proposed", levelId: "L1",
      featureLineIds: [], spotElevationIds: ["spot-c101-me", "spot-c101-fg-w1", "spot-c101-fg-w2"],
    },
  ] as unknown as Command[]);

  const earthwork = cutFillBetween(existingTin, proposedTin);
  const earthworkBal = computeEarthworkBalance(existingTin, proposedTin, {
    topsoilDepthMm: Math.round(6 * IN),
    cutShrinkFactor: 0.85,
    fillSwellFactor: 1.15,
  });
  const cutYd3 = to(earthwork.cut, "yd3");
  const fillYd3 = to(earthwork.fill, "yd3");
  const netYd3 = to(earthwork.net, "yd3");
  const adjCutYd3 = to(earthworkBal.adjustedCut, "yd3");
  const adjFillYd3 = to(earthworkBal.compactedFill, "yd3");
  const adjNetYd3 = to(earthworkBal.netImportExport, "yd3");
  const topsoilYd3 = to(earthworkBal.topsoilStrip, "yd3");
  const overlapFt2 = to(earthwork.overlapArea, "ft2");

  // Solve live FHWA HEC-22 10-yr hydraulics on the Showcase storm network and generate live HGL/EGL profile overlays (Issue #316).
  const showcaseHydraulics = solveStormHydraulics(m.elements, { returnPeriodYr: 10, useIdf: true });
  const lineAHydraulicSeries = stormProfileHydraulicSeries(
    showcaseHydraulics,
    { "ci-1": Math.round(10 * FT), "smh-1": Math.round(64 * FT), "of-1": Math.round(82 * FT) },
    { returnPeriodYr: 10, includeEgl: true },
  );
  const lineBHydraulicSeries = stormProfileHydraulicSeries(
    showcaseHydraulics,
    { "ci-2": Math.round(10 * FT), "smh-1": Math.round(62 * FT) },
    { returnPeriodYr: 10, includeEgl: false },
  );
  const showcaseDetention = runDetentionRouting({
    area_acres: 1.8,
    rainfall_in: 4.2,
    curve_number: 84,
    tc_min: 12,
    basin: {
      kind: "pond",
      stages: [
        { stage_ft: 90, area_ft2: 3200 },
        { stage_ft: 93, area_ft2: 6800 },
        { stage_ft: 95, area_ft2: 9600 },
      ],
    },
    outlets: [
      { kind: "orifice_circular", invert_ft: 90, diameter_ft: 0.75 },
      { kind: "weir_rectangular", crest_ft: 93.5, length_ft: 5.0 },
    ],
  });
  const showcaseApron = sizeRiprapApron({
    pipeDiameterFt: 1.5,
    dischargeCfs: Math.max(2.0, showcaseHydraulics.structures.find((s) => s.id === "of-1")?.accumQ ?? 4.0),
    tailwaterFt: 0.5,
  });

  // Sample real Existing Grade and Proposed Grade elevations along Storm Line A (CI-1 at STA 0+10 / x=40' -> SMH-1 at STA 0+64 / x=-14' -> OF-1 at STA 0+82 / x=-32', y=-14')
  // and Storm Branch B (CI-2 at STA 0+10 / y=38' -> SMH-1 at STA 0+62 / y=-14', x=-14') via kernel `querySurfaceElevation`.
  // Lead-in/lead-out padding keeps every structure barrel strictly inside the profile grid, and band elevations sample at exact major grid stations.
  const sampleProfileLine = (
    surfaceId: string,
    stationsFt: readonly number[],
    xyAtStationFt: (staFt: number) => { readonly x: number; readonly y: number },
    fallbackElevFt: number,
  ) =>
    stationsFt.map((staFt) => {
      const p = xyAtStationFt(staFt);
      const hit = querySurfaceElevation(m.elements, p.x * FT, p.y * FT, { elementId: surfaceId as never });
      return { stationMm: Math.round(staFt * FT), elevationMm: Math.round(hit ? hit.elevationMm : fallbackElevFt * FT) };
    });

  const lineABandStations = [0, 20, 40, 60, 80, 100] as const;
  const lineAXy = (staFt: number) => ({ x: Math.max(-36, Math.min(80, 50 - staFt)), y: -14 });
  const lineAEg = sampleProfileLine(existingTin.id, lineABandStations, lineAXy, -1.5);
  const lineAFg = sampleProfileLine(proposedTin.id, lineABandStations, lineAXy, -1.6);

  const lineBBandStations = [0, 20, 40, 60, 80] as const;
  const lineBXy = (staFt: number) => ({ x: -14, y: Math.max(-22, Math.min(50, 48 - staFt)) });
  const lineBEg = sampleProfileLine(existingTin.id, lineBBandStations, lineBXy, -1.2);
  const lineBFg = sampleProfileLine(proposedTin.id, lineBBandStations, lineBXy, -1.4);

  // =========================================================================
  // 8b. SITE UTILITIES PACKAGE (Issue #317 — Potable Water, Dedicated Fire Main,
  //     Gravity Sanitary Sewer, Appurtenances, Handoffs & Quantity Schedules)
  // =========================================================================
  const dipSize = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "steel" as const, materialId: UTILITY_MATERIAL.dip });
  const sdr26Size = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "pvc" as const, materialId: UTILITY_MATERIAL.pvcSdr26 });
  const sdr35Size = (inches: number) => ({ shape: "pipe" as const, nominalMm: inches * IN, material: "pvc" as const, materialId: UTILITY_MATERIAL.pvcSdr35 });
  const waterSiteSys = { id: "sys-water-site", kind: UTILITY_SERVICE.water, name: "Site Potable Water" };
  const fireSiteSys = { id: "sys-fire-site", kind: UTILITY_SERVICE.fireWater, name: "Site Fire Main" };
  const sanSiteSys = { id: "sys-san-site", kind: UTILITY_SERVICE.sanitary, name: "Site Sanitary Sewer" };

  const gv1GradeMm = proposedGradeMm(-26, 49, -0.95);
  const piv1GradeMm = proposedGradeMm(20, 49, -0.60);
  const fdc1GradeMm = proposedGradeMm(52, 42, -0.35);
  const fh1GradeMm = proposedGradeMm(74, 49, -0.45);
  const tsv1GradeMm = proposedGradeMm(40, 45, -0.55);
  const wmv1GradeMm = proposedGradeMm(4, 33, -0.55);
  const sanCo1GradeMm = proposedGradeMm(-10, 6, -1.45);
  const sanMh2RimMm = proposedGradeMm(-10, -24, -1.95);
  const sanMh1RimMm = proposedGradeMm(70, -24, -1.48);

  m = runCmds(m, [
    // Dedicated 8" DIP Fire Main (y = 49', EL -5.60', >= 3.7' frost cover, >= 11' north of storm CI-2, > 40' clear of sanitary)
    // Routed connector-to-connector so pipes trim cleanly at every appurtenance symbol and generate real 3D + schematic fittings (tees & elbows).
    { type: "place_part", partId: "cgv-1", typeId: "civil-fire-gate-valve", levelId: "L1", discipline: "civil", position: pt(-26 * FT, 49 * FT), offsetMm: Math.round(-5.60 * FT), rotationDeg: 0, mark: "GV-1" },
    { type: "place_part", partId: "cpiv-1", typeId: "civil-piv", levelId: "L1", discipline: "civil", position: pt(20 * FT, 49 * FT), offsetMm: Math.round(-5.60 * FT) + 1067, rotationDeg: 0, mark: "PIV-1" },
    { type: "place_part", partId: "cfdc-1", typeId: "civil-fdc", levelId: "L1", discipline: "civil", position: pt(52 * FT, 42 * FT), offsetMm: Math.round(-5.60 * FT) + 1067, rotationDeg: 0, mark: "FDC-1" },
    { type: "place_part", partId: "cfh-1", typeId: "civil-fire-hydrant", levelId: "L1", discipline: "civil", position: pt(72 * FT, 45 * FT), offsetMm: Math.round(-5.60 * FT) + 1067, rotationDeg: -90, mark: "FH-1" },
    {
      type: "route_run",
      idPrefix: "fm-101a",
      levelId: "L1",
      domain: "pipe",
      elevationMm: Math.round(-5.60 * FT),
      size: dipSize(8),
      system: fireSiteSys,
      from: { kind: "part", partId: "cgv-1", connectorId: "out" },
      points: [],
      to: { kind: "part", partId: "cpiv-1", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "fm-101b",
      levelId: "L1",
      domain: "pipe",
      elevationMm: Math.round(-5.60 * FT),
      size: dipSize(8),
      system: fireSiteSys,
      from: { kind: "part", partId: "cpiv-1", connectorId: "out" },
      points: [pt(76 * FT, 49 * FT)],
    },
    {
      type: "route_run",
      idPrefix: "fm-102",
      levelId: "L1",
      domain: "pipe",
      elevationMm: Math.round(-5.60 * FT),
      size: dipSize(4),
      system: fireSiteSys,
      from: { kind: "run_branch", segmentId: "fm-101b-s1" },
      points: [pt(52 * FT, 49 * FT)],
      to: { kind: "part", partId: "cfdc-1", connectorId: "out" },
    },
    {
      type: "route_run",
      idPrefix: "fm-103",
      levelId: "L1",
      domain: "pipe",
      elevationMm: Math.round(-5.60 * FT),
      size: dipSize(6),
      system: fireSiteSys,
      from: { kind: "run_branch", segmentId: "fm-101b-s1" },
      points: [pt(72 * FT, 49 * FT)],
      to: { kind: "part", partId: "cfh-1", connectorId: "in" },
    },
    // Site Potable Water Service (4" DIP north apron y = 45', EL -5.20', >= 3.8' cover, >= 14' east of storm/sanitary;
    // feeds WMV-1 5' outside MEP Room 101 north wall and runs straight into the building water service entrance!)
    { type: "place_part", partId: "ctsv-1", typeId: "civil-tapping-sleeve", levelId: "L1", discipline: "civil", position: pt(40 * FT, 45 * FT), offsetMm: Math.round(-5.20 * FT), rotationDeg: 90, mark: "TSV-1" },
    { type: "place_part", partId: "cwmv-1", typeId: "civil-water-meter-vault", levelId: "L1", discipline: "civil", position: pt(4 * FT, 33 * FT), offsetMm: Math.round(-5.20 * FT) + 900, rotationDeg: -90, mark: "WMV-1", values: { [HANDOFF_TARGET_ID_KEY]: "mtr-1", [HANDOFF_FROM_SYSTEM_KEY]: UTILITY_SERVICE.water, [HANDOFF_TO_SYSTEM_KEY]: "domestic_cold_water" } },
    {
      type: "route_run",
      idPrefix: "wm-101",
      levelId: "L1",
      domain: "pipe",
      elevationMm: Math.round(-5.20 * FT),
      size: dipSize(4),
      system: waterSiteSys,
      from: { kind: "part", partId: "ctsv-1", connectorId: "branch" },
      points: [pt(4 * FT, 45 * FT)],
      to: { kind: "part", partId: "cwmv-1", connectorId: "in" },
    },
    {
      type: "route_run",
      idPrefix: "wm-102",
      levelId: "L1",
      domain: "pipe",
      elevationMm: Math.round(-5.20 * FT),
      size: dipSize(4),
      system: waterSiteSys,
      from: { kind: "part", partId: "cwmv-1", connectorId: "out" },
      points: [pt(4 * FT, 28 * FT), pt(4 * FT, Y_WATER), pt(1.6 * FT, Y_WATER)],
    },
    // Gravity Site Sanitary Sewer — unified directly with plumbing building exit MH-1 (-10', Y_SAN)
    // dropping cleanly below 15" storm trunk st-101 (-1600 mm) to -2150 mm (-7.05') via SAN CO-1 (-10', 6') ->
    // SAN MH-2 (-10', -24') -> east along south frontage to SAN MH-1 (70', -24') (>= 5' cover, >= 14' horizontal separation from water/fire!).
    { type: "place_part", partId: "csan-co-1", typeId: "civil-sanitary-cleanout", levelId: "L1", discipline: "civil", position: pt(-10 * FT, 6 * FT), offsetMm: -2150 + 900, rotationDeg: -90, mark: "SAN CO-1" },
    { type: "place_part", partId: "csan-mh-2", typeId: "civil-sanitary-manhole", levelId: "L1", discipline: "civil", position: pt(-10 * FT, -24 * FT), offsetMm: -2150 - 300, rotationDeg: 180, mark: "SAN MH-2", values: { [HANDOFF_TARGET_ID_KEY]: "mh-1", [HANDOFF_FROM_SYSTEM_KEY]: UTILITY_SERVICE.sanitary, [HANDOFF_TO_SYSTEM_KEY]: "sanitary" } },
    { type: "place_part", partId: "csan-mh-1", typeId: "civil-sanitary-manhole", levelId: "L1", discipline: "civil", position: pt(70 * FT, -24 * FT), offsetMm: -2150 - 300, rotationDeg: 180, mark: "SAN MH-1" },
    {
      type: "route_run",
      idPrefix: "san-site-100",
      levelId: "L1",
      domain: "pipe",
      size: sdr26Size(6),
      system: sanSiteSys,
      points: [pt(-10 * FT, Y_SAN)],
      to: { kind: "part", partId: "csan-co-1", connectorId: "in" },
      slopeInPerFt: 0.25,
    },
    {
      type: "route_run",
      idPrefix: "san-site-101",
      levelId: "L1",
      domain: "pipe",
      size: sdr26Size(6),
      system: sanSiteSys,
      from: { kind: "part", partId: "csan-co-1", connectorId: "out" },
      points: [pt(-10 * FT, 4 * FT), pt(-14 * FT, 4 * FT), pt(-14 * FT, -24 * FT)],
      to: { kind: "part", partId: "csan-mh-2", connectorId: "in_e" },
      slopeInPerFt: 0.25,
    },
    {
      type: "route_run",
      idPrefix: "san-site-102",
      levelId: "L1",
      domain: "pipe",
      size: sdr35Size(8),
      system: sanSiteSys,
      from: { kind: "part", partId: "csan-mh-2", connectorId: "out" },
      points: [],
      to: { kind: "part", partId: "csan-mh-1", connectorId: "in_e" },
    },
    // Assign site utility classes, per-pipe end inverts, pressure/flow basis, and building-to-site handoffs
    { type: "set_element_class", elementIds: ["sys-water-site"], classId: UTILITY_CLASS.waterSystem },
    { type: "set_element_class", elementIds: ["sys-fire-site"], classId: UTILITY_CLASS.fireWaterSystem },
    { type: "set_element_class", elementIds: ["sys-san-site"], classId: UTILITY_CLASS.sanitarySystem },
    { type: "set_element_class", elementIds: ["cgv-1"], classId: UTILITY_CLASS.gateValve },
    { type: "set_element_class", elementIds: ["cpiv-1"], classId: UTILITY_CLASS.piv },
    { type: "set_element_class", elementIds: ["cfdc-1"], classId: UTILITY_CLASS.fdc },
    { type: "set_element_class", elementIds: ["cfh-1"], classId: UTILITY_CLASS.fireHydrant },
    { type: "set_element_class", elementIds: ["ctsv-1"], classId: UTILITY_CLASS.tappingSleeve },
    { type: "set_element_class", elementIds: ["cwmv-1"], classId: UTILITY_CLASS.waterMeterVault },
    { type: "set_element_class", elementIds: ["csan-co-1"], classId: UTILITY_CLASS.sanitaryCleanout },
    { type: "set_element_class", elementIds: ["csan-mh-1", "csan-mh-2"], classId: UTILITY_CLASS.sanitaryManhole },
    {
      type: "set_element_values",
      elementIds: ["sys-water-site"],
      values: { [UTILITY_PARAM.staticPressure]: 65, [UTILITY_PARAM.designFlowGpm]: 42, [UTILITY_PARAM.hazenWilliamsC]: 140, [UTILITY_PARAM.pipeClass]: "AWWA C151 Class 52" },
    },
    {
      type: "set_element_values",
      elementIds: ["sys-fire-site"],
      values: { [UTILITY_PARAM.staticPressure]: 65, [UTILITY_PARAM.designFlowGpm]: 1500, [UTILITY_PARAM.hazenWilliamsC]: 140, [UTILITY_PARAM.pipeClass]: "AWWA C151 Class 52", [UTILITY_PARAM.jointRestraint]: "AWWA M41 Restrained MJ" },
    },
    {
      type: "set_element_values",
      elementIds: ["sys-san-site"],
      values: { [UTILITY_PARAM.sanitaryFlowGpd]: 1850, [UTILITY_PARAM.pipeClass]: "ASTM D3034 SDR-26 / SDR-35" },
    },
    { type: "set_element_values", elementIds: ["san-site-100-s1"], values: { [START_INVERT_KEY]: Math.round(-6.75 * FT), [END_INVERT_KEY]: Math.round(-7.05 * FT) } },
    { type: "set_element_values", elementIds: ["san-site-101-s1"], values: { [START_INVERT_KEY]: Math.round(-7.05 * FT), [END_INVERT_KEY]: Math.round(-7.62 * FT) } },
    { type: "set_element_values", elementIds: ["san-site-102-s1"], values: { [START_INVERT_KEY]: Math.round(-7.72 * FT), [END_INVERT_KEY]: Math.round(-8.62 * FT) } },
    { type: "set_element_values", elementIds: ["csan-mh-2"], values: { [CIVIL_PARAM.rimElevation]: sanMh2RimMm, [CIVIL_PARAM.invertElevation]: Math.round(-7.72 * FT) } },
    { type: "set_element_values", elementIds: ["csan-mh-1"], values: { [CIVIL_PARAM.rimElevation]: sanMh1RimMm, [CIVIL_PARAM.invertElevation]: Math.round(-8.62 * FT) } },
    { type: "set_element_values", elementIds: ["cwmv-1"], values: { [CIVIL_PARAM.rimElevation]: wmv1GradeMm } },
    { type: "set_element_values", elementIds: ["cgv-1"], values: { [CIVIL_PARAM.rimElevation]: gv1GradeMm } },
    { type: "set_element_values", elementIds: ["cpiv-1"], values: { [CIVIL_PARAM.rimElevation]: piv1GradeMm } },
    { type: "set_element_values", elementIds: ["cfdc-1"], values: { [CIVIL_PARAM.rimElevation]: fdc1GradeMm } },
    { type: "set_element_values", elementIds: ["cfh-1"], values: { [CIVIL_PARAM.rimElevation]: fh1GradeMm, [UTILITY_PARAM.designFlowGpm]: 1500 } },
    { type: "set_element_values", elementIds: ["ctsv-1"], values: { [CIVIL_PARAM.rimElevation]: tsv1GradeMm } },
    { type: "set_element_values", elementIds: ["csan-co-1"], values: { [CIVIL_PARAM.rimElevation]: sanCo1GradeMm } },
    // Explicit connector dispositions (#844) on intentional utility tie-in boundaries, future knockouts, and capped cleanouts
    { type: "set_parameters", id: "fco-1", scope: "instance", connectorDispositions: { w: { status: "capped", reason: "Threaded brass cleanout plug at finished grade" } } },
    { type: "set_parameters", id: "cgv-1", scope: "instance", connectorDispositions: { in: { status: "open_as_designed", reason: "Existing municipal 8\" fire main tie-in boundary" } } },
    {
      type: "set_parameters",
      id: "ctsv-1",
      scope: "instance",
      connectorDispositions: {
        main_e: { status: "open_as_designed", reason: "Existing municipal 8\" water main east boundary" },
        main_w: { status: "open_as_designed", reason: "Existing municipal 8\" water main west boundary" },
      },
    },
    {
      type: "set_parameters",
      id: "csan-mh-1",
      scope: "instance",
      connectorDispositions: {
        in_n: { status: "future", reason: "Future north pad sanitary lateral knockout" },
        out: { status: "open_as_designed", reason: "Municipal sanitary sewer discharge boundary" },
      },
    },
  ]);

  // Site power duct bank DB-1 (sheet E-104): a 1 x 3 bank of 4" PVC conduit at 7.5" centres, 6'-3" below the floor datum to
  // centre (well over 2'-0" cover, the Civil add-on's dry utility minimum), from the utility transformer pad west of the site, a 45° bend, then east under the
  // west wall into MEP / Electrical Room 101 between pad footings F1A and F1B, passing under storm Line B (st-102) and over
  // the sanitary lateral, 3'-5" south of the buried gas service. Each way is a conduit run bent at the NEC Chapter 9 Table 2 radius for 4" (24"), and way
  // R1C1 is left open under the slab of Room 101 for the building service stub-up; the spares are capped. Conduit routing (Electrical add-on): EMT, RMC, IMC, PVC and FMC trade sizes.
  const dbCentre = [pt(-44.25 * FT, 13 * FT), pt(-36 * FT, 4.75 * FT), pt(3 * FT, 4.75 * FT)];
  const dbSpacing = 7.5 * IN;
  const dbOffset = (by: number) => {
    const dirs = dbCentre.slice(1).map((b, i) => {
      const a = dbCentre[i]!;
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    });
    return dbCentre.map((p, i) => {
      const ns = [dirs[i - 1], dirs[i]].filter((d): d is { x: number; y: number } => d !== undefined).map((d) => ({ x: -d.y, y: d.x }));
      const m = { x: ns.reduce((t, n) => t + n.x, 0), y: ns.reduce((t, n) => t + n.y, 0) };
      const ml = Math.hypot(m.x, m.y);
      const cos = (m.x * ns[0]!.x + m.y * ns[0]!.y) / ml;
      return { x: Math.round((p.x + (m.x / ml) * (by / cos)) * 1000) / 1000, y: Math.round((p.y + (m.y / ml) * (by / cos)) * 1000) / 1000 };
    });
  };
  const sitePowerSys = { id: "sys-site-power", kind: UTILITY_SERVICE.electricSite, name: "Site Power" } as const;
  const dbWays = [1, 2, 3].map((col) => ({ row: 1, col, across: (2 - col) * dbSpacing, up: 0 }));
  m = runCmds(m, [
    ...dbWays.map((w): Command => ({
      type: "route_run",
      idPrefix: `db-1-r${w.row}c${w.col}`,
      levelId: "L1",
      domain: "conduit",
      size: pvc4,
      system: sitePowerSys,
      elevationMm: Math.round(-6.25 * FT + w.up),
      points: dbOffset(w.across),
      ...(w.row === 1 && w.col === 1 ? {} : { capEnd: true }),
    })),
  ]);

  // Short coordination span above MDP and HP-1. No drops or endpoint connections are implied.
  // Leave the transformer feeder unassigned so the distinction is visible in the service-runs example.
  m = runCmds(m, [
    {
      type: "route_run", idPrefix: "hp1-raceway", levelId: "L1", domain: "conduit",
      size: { shape: "conduit", tradeSizeMm: 2.5 * IN, conduitType: "emt" },
      system: { id: "sys-hp1-raceway", kind: "power", name: "HP-1 feeder" },
      elevationMm: Math.round(8 * FT), points: [pt(FT, 4.2 * FT), pt(FT, 7.1 * FT)],
    },
    { type: "edit_service_link", linkId: "fdr-hp1", realizedBy: ["hp1-raceway-s1"] },
    // E-104. Only this span bears on the channel. No ports or flow are added.
    {
      type: "place_part", partId: "hp1-saddle", typeId: "showcase-saddle-type", levelId: "L1", mark: "RS-1",
      position: pt(FT, 5.65 * FT), offsetMm: Math.round(8 * FT), partType: {
        familyName: "Raceway support", typeName: "Channel and keeper", category: "generic",
        typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
        source: { kind: "builtin", libraryVersion: "showcase-1" },
        symbol: [{ kind: "rect", center: [0, 0], size: [220, 41] }],
        geometry: [
          { kind: "box", center: [0, 0, -39], size: [220, 41, 4] },
          { kind: "box", center: [0, 19, -55], size: [220, 3, 30] },
          { kind: "box", center: [0, -19, -55], size: [220, 3, 30] },
          { kind: "box", center: [0, 0, 39], size: [103, 20, 4] },
          { kind: "cylinder", axis: "z", center: [-44, 0, 0], radius: 4, height: 98 },
          { kind: "cylinder", axis: "z", center: [44, 0, 0], radius: 4, height: 98 },
        ],
      },
    },
    { type: "set_run_support", partId: "hp1-saddle", segmentId: "hp1-raceway-s1" },
    {
      type: "create_3d_view", viewId: "view-hp1-contact", name: "RS-1 · HP-1 feeder support",
      lookFrom: "south_east", projection: "orthographic", cropView: true, showCropBox: false,
      cropBox: { center: { x: FT, y: 5.65 * FT, z: 8 * FT }, halfSize: { x: 132, y: 145, z: 92 }, rotationDeg: 0 },
    },
    { type: "place_viewport", viewportId: "vp-hp1-contact", viewId: "view-hp1-contact", sheetId: "sheet-e104", center: { x: 694, y: 230 }, scale: 4 },
    { type: "create_text_note", itemId: "note-hp1-contact", ownerId: "sheet-e104", at: { x: 635, y: 305 }, width: 119, paragraphs: [
      { runs: [{ text: "RS-1    /    CONTACT STUDY", bold: true }] },
      { runs: [{ text: "Channel and keeper at the HP-1 span. Verify anchorage separately." }] },
    ] },
  ]);

  const showcaseFireFlow = computeIsoFireFlow({ areaFt2: 18_000, constructionType: "IIB", sprinklerReductionPct: 50 });
  const showcaseUtilityDemand = computeUtilityDemand({
    uses: [
      { label: "Commercial Office", useType: "office", areaFt2: 12_000 },
      { label: "Service & Storage", useType: "warehouse", areaFt2: 6_000 },
    ],
  });
  const showcaseFireHyd = computePressureHydraulics({
    lengthFt: 98,
    diameterIn: 8,
    flowGpm: showcaseFireFlow.requiredFireFlowGpm,
    material: UTILITY_MATERIAL.dip,
    inletPressurePsi: 65,
    fitting: "bend_90",
    testPressurePsi: 150,
    soilBearingPsf: 2000,
    coverDepthFt: 4.0,
  });
  const showcaseSanHyd = computeSanitaryHydraulics({
    diameterIn: 8,
    slopePct: 1.0,
    peakFlowGpm: Math.max(15, showcaseUtilityDemand.sanitaryPeakGpm),
    material: UTILITY_MATERIAL.pvcSdr35,
    pipeRole: "main",
  });
  const showcaseSiteUtilAnalysis = analyzeSiteUtilities(m);

  const fireLineStations = [0, 20, 40, 60, 80, 100] as const;
  const fireLineXy = (staFt: number) => ({ x: Math.max(-26, Math.min(74, -26 + staFt)), y: 49 });
  const fireLineEg = sampleProfileLine(existingTin.id, fireLineStations, fireLineXy, -0.7);
  const fireLineFg = sampleProfileLine(proposedTin.id, fireLineStations, fireLineXy, -0.6);

  // Clean sheet separation: C-101 focuses on Grading & Storm Drainage; C-102 focuses on Site Water, Fire Main & Sanitary with Storm screened as coordination underlay.
  // Compute a real read-only evidence receipt for C-101. The synthetic review
  // criteria illustrate the tool without certifying a project or a standard.
  const evidencePins = CIVIL_SITE_EVIDENCE_PINS_READ.run(m, ["site", "fl-ada-walk"]);
  const [sitePin, walkPin] = Array.isArray(evidencePins) ? evidencePins : [];
  const siteReview = sitePin && walkPin ? CIVIL_SITE_CONSTRAINTS_READ.run(m, {
    site: sitePin, datum: "NAVD88", rules: [
      { id: "south-access", basis: "Showcase test criteria rev 1", kind: "access_grade", line: walkPin, maxGradePct: 3, maxCrossSlopePct: 2 },
      { id: "utility-owner", basis: "Showcase test criteria rev 1", kind: "external_evidence", role: "utility_owner_approval", reference: "Utility-owner decision not provided" },
    ],
  }) : null;
  const siteReviewWords = siteReview && "counts" in siteReview
    ? "SITE CONSTRAINT REVIEW: " + siteReview.counts.meets + " meets supplied criteria, " + siteReview.counts.unresolved + " unresolved. Not a design approval."
    : "SITE CONSTRAINT REVIEW: exact site evidence is not available.";

  const CIVIL_GRADING_SITE_HIDE = {
    ...CIVIL_SITE_HIDE,
    rooms: { visible: false },
    [`service:${UTILITY_SERVICE.electricSite}`]: { visible: false },
    doors_windows: { visible: false },
    "mep.plumbing_equipment": { visible: false },
    [`service:${UTILITY_SERVICE.water}`]: { visible: false },
    [`service:${UTILITY_SERVICE.fireWater}`]: { visible: false },
    [`service:${UTILITY_SERVICE.sanitary}`]: { visible: false },
    [UTILITY_CLASS.waterPipe]: { visible: false },
    [UTILITY_CLASS.fireWaterPipe]: { visible: false },
    [UTILITY_CLASS.sanitaryPipe]: { visible: false },
    [UTILITY_CLASS.fireHydrant]: { visible: false },
    [UTILITY_CLASS.gateValve]: { visible: false },
    [UTILITY_CLASS.piv]: { visible: false },
    [UTILITY_CLASS.fdc]: { visible: false },
    [UTILITY_CLASS.tappingSleeve]: { visible: false },
    [UTILITY_CLASS.waterMeterVault]: { visible: false },
    [UTILITY_CLASS.sanitaryManhole]: { visible: false },
    [UTILITY_CLASS.sanitaryCleanout]: { visible: false },
    [SITE_LAYOUT_CLASS.escConstructionEntrance]: { visible: false },
    [SITE_LAYOUT_CLASS.escInletProtection]: { visible: false },
    [SITE_LAYOUT_CLASS.plant]: { visible: false },
    [SITE_LAYOUT_CLASS.adaCurbRamp]: { visible: false },
    [SITE_LAYOUT_CLASS.bollard]: { visible: false },
    [SITE_LAYOUT_CLASS.dumpsterEnclosure]: { visible: false },
    [SITE_LAYOUT_CLASS.fireLaneSign]: { visible: false },
  } as const;
  const CIVIL_UTILITIES_HIDE = {
    ...CIVIL_SITE_HIDE,
    rooms: { visible: false },
    doors_windows: { visible: false },
    "mep.plumbing_equipment": { visible: false },
    "service:domestic_cold_water": { halftone: true },
    "service:sanitary": { halftone: true },
    [CIVIL_CLASS.gradingSurface]: { visible: false },
    [SITE_LAYOUT_CLASS.escConstructionEntrance]: { visible: false },
    [SITE_LAYOUT_CLASS.escInletProtection]: { visible: false },
    [SITE_LAYOUT_CLASS.plant]: { visible: false },
    [SITE_LAYOUT_CLASS.adaCurbRamp]: { visible: false },
    [SITE_LAYOUT_CLASS.bollard]: { visible: false },
    [SITE_LAYOUT_CLASS.dumpsterEnclosure]: { visible: false },
    [SITE_LAYOUT_CLASS.fireLaneSign]: { visible: false },
    "service:civil.storm": { halftone: true },
    [CIVIL_CLASS.stormPipe]: { halftone: true },
    [CIVIL_CLASS.manhole]: { halftone: true },
    [CIVIL_CLASS.stormInlet]: { halftone: true },
    [CIVIL_CLASS.outfall]: { halftone: true },
  } as const;

  m = runCmds(m, [
    {
      type: "create_view",
      viewId: "view-civil-site",
      name: "Civil Site — Grading & Storm Drainage Plan",
      viewType: "floor_plan",
      crop: { min: pt(-52 * FT, -44 * FT), max: pt(264 * FT, 112 * FT) },
      props: {
        level: "Level 1",
        discipline: "civil",
        scale: 240,
        visualStyle: "wireframe",
        phaseId: "phase-new",
        phaseFilterId: "pf-complete",
        viewBottomMm: Math.round(-12 * FT),
        viewDepthMm: 0,
        categoryOverrides: CIVIL_GRADING_SITE_HIDE,
        showClearanceLabels: false,
        hiddenElementIds: ["cad-arch-plan-l1"],
        // Storm schedules on C-101 read project elevations, so this plan does too;
        // C-106 prints the same grading in NAVD88.
        civilSite: {
          mode: "grading",
          maskBuildingInterior: true,
          elevations: "project",
          finishedFloorSlabId: "slab-l1-main",
        },
      },
    },
    { type: "create_view", viewId: "view-sched-civil-structures", name: "Storm Structure Schedule", viewType: "schedule", props: { discipline: "civil", scheduleV2: STORM_STRUCTURE_SCHEDULE } },
    { type: "create_view", viewId: "view-sched-civil-pipes", name: "Storm Pipe Schedule", viewType: "schedule", props: { discipline: "civil", scheduleV2: STORM_PIPE_SCHEDULE } },
    { type: "create_view", viewId: "view-sched-civil-catchments", name: "Storm Catchment Schedule", viewType: "schedule", props: { discipline: "civil", scheduleV2: STORM_CATCHMENT_SCHEDULE } },
    { type: "create_view", viewId: "view-sched-civil-surfaces", name: "Grading Surface Schedule", viewType: "schedule", props: { discipline: "civil", scheduleV2: GRADING_SURFACE_SCHEDULE } },
    // Keep this long storm size tag clear of the finished-grade contour in both unit systems.
    {
      type: "add_drawing_item",
      itemId: "tag-storm-101",
      ownerId: "view-civil-site",
      shape: "tag",
      points: [pt(27 * FT, -22 * FT)],
      tag: { elementId: "st-101-s1", template: "pipe_size", leader: true, mask: true, textSizeMm: 2 },
    },
    // Movable kernel spot-elevation annotations on the Civil Site plan — live-sampled from the proposed TIN surface via querySurfaceElevation.
    ...([
      { id: "spot-civil-fg-ne", prefix: "FG ", at: pt(66 * FT, 38 * FT), head: pt(71 * FT, 43 * FT) },
      { id: "spot-civil-tc-nw", prefix: "TC ", at: pt(-14 * FT, 44 * FT), head: pt(-21 * FT, 48 * FT) },
      { id: "spot-civil-tc-ne", prefix: "TC ", at: pt(52 * FT, 44 * FT), head: pt(58 * FT, 48 * FT) },
      { id: "spot-civil-ep-ada", prefix: "EP ", at: pt(33 * FT, -10 * FT), head: pt(39 * FT, -7 * FT) },
      { id: "spot-civil-lp-ci1", prefix: "LP ", at: pt(40 * FT, -14 * FT), head: pt(46 * FT, -20 * FT) },
      { id: "spot-civil-hp-swale", prefix: "HP ", at: pt(74 * FT, -14 * FT), head: pt(68 * FT, -20 * FT) },
    ] as const).map((s): Command => ({
      type: "add_drawing_item",
      itemId: s.id,
      ownerId: "view-civil-site",
      shape: "dimension",
      points: [s.at, s.head],
      dim: {
        kind: "spot_elevation",
        offsetMm: 0,
        prefix: s.prefix,
        style: { units: "ft", roundTo: 0.01, textSizeMm: 2.0 },
      },
    })),
    { type: "create_sheet", sheetId: "sheet-c101", number: "C-101", name: "CIVIL SITE, GRADING & DRAINAGE PLAN", discipline: "civil", group: "Civil", sortOrder: 50 },
    { type: "place_viewport", viewportId: "vp-civil-site", sheetId: "sheet-c101", viewId: "view-civil-site", center: { x: 255, y: 245 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-structures", sheetId: "sheet-c101", viewId: "view-sched-civil-structures", center: { x: 660, y: 120 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-pipes", sheetId: "sheet-c101", viewId: "view-sched-civil-pipes", center: { x: 660, y: 230 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-catchments", sheetId: "sheet-c101", viewId: "view-sched-civil-catchments", center: { x: 660, y: 335 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-surfaces", sheetId: "sheet-c101", viewId: "view-sched-civil-surfaces", center: { x: 660, y: 440 } },
    {
      type: "create_text_note",
      itemId: "note-c101-earthwork",
      ownerId: "sheet-c101",
      at: { x: 55, y: 470 },
      width: 420,
      paragraphs: [
        { runs: [{ text: "EARTHWORK CUT & FILL SUMMARY (LANDXML 1.2 TIN PRISMOIDAL)", bold: true }] },
        { runs: [{ text: `Existing Grade (${existingTin.id}) vs. Proposed Pad (${proposedTin.id}) — Overlap: ${overlapFt2.toFixed(0)} ft²` }] },
        { runs: [{ text: `RAW CUT: ${cutYd3.toFixed(1)} yd³   |   RAW FILL: ${fillYd3.toFixed(1)} yd³   |   RAW NET: ${netYd3 >= 0 ? "+" : ""}${netYd3.toFixed(1)} yd³` }] },
        { runs: [{ text: `ADJUSTED (6" TOPSOIL ${topsoilYd3.toFixed(0)} yd³, 0.85 SHRINK / 1.15 SWELL): CUT ${adjCutYd3.toFixed(1)} yd³ | FILL ${adjFillYd3.toFixed(1)} yd³ | NET ${adjNetYd3 >= 0 ? "+" : ""}${adjNetYd3.toFixed(1)} yd³ (${earthworkBal.haulDirection.toUpperCase()})` }] },
        { runs: [{ text: "DESIGN STORM: 10-YR IDF Rational Method + FHWA HEC-22 HGL/EGL, Min Pipe Slope: 0.50%, ASTM C76 Class III RCP." }] },
        { runs: [{ text: "DATUM & CRS: NAD83 / State Plane North (ftUS, EPSG:2283, Grid Factor 0.99995). SEE PLAN FOR PROJECT ZERO. C-106 SHOWS DATUM ELEVATIONS." }] },
        { runs: [{ text: siteReviewWords }] },
        { runs: [{ text: "NORTH LAWN WALL: Check ground contact and finish grade along the middle 8 ft of its south face." }] },
        { runs: [{ text: "The west lawn tie-in TIN is built from a survey shot (ME) and two design grades (FG). TC is design curb height. C-101 uses project elevations. C-106 uses the site datum." }] },
        { runs: [{ text: "NOTE: Preliminary engine takeoff — requires review by a licensed civil engineer prior to permit or bid." }] },
      ],
    },
    // Sheet C-106: the same grading in the NAVD88 vertical datum (Bug #7) — contours on whole NAVD88 feet, FFE read from the
    // Level 1 slab top through the project base point's datum elevation, and the elevation datum note. The view's civil
    // graphics are what `civil.setSitePlanGraphics(ctx, view, { mode: "grading", elevations: "datum" })` stores.
    {
      type: "create_view",
      viewId: "view-civil-grading-navd88",
      name: "Grading Plan — NAVD88 Datum Elevations",
      viewType: "floor_plan",
      crop: { min: pt(-52 * FT, -44 * FT), max: pt(264 * FT, 112 * FT) },
      props: {
        level: "Level 1",
        discipline: "civil",
        scale: 240,
        visualStyle: "wireframe",
        phaseId: "phase-new",
        phaseFilterId: "pf-complete",
        viewBottomMm: Math.round(-12 * FT),
        viewDepthMm: 0,
        categoryOverrides: CIVIL_GRADING_SITE_HIDE,
        showClearanceLabels: false,
        hiddenElementIds: ["cad-arch-plan-l1"],
      },
    },
    { type: "set_view_properties", viewId: "view-civil-grading-navd88", props: { civilSite: { mode: "grading", maskBuildingInterior: true, showLegend: true, elevations: "datum", finishedFloorSlabId: "slab-l1-main" } } },
    { type: "create_sheet", sheetId: "sheet-c106", number: "C-106", name: "GRADING PLAN (NAVD88 DATUM)", discipline: "civil", group: "Civil", sortOrder: 56 },
    { type: "place_viewport", viewportId: "vp-civil-grading-navd88", sheetId: "sheet-c106", viewId: "view-civil-grading-navd88", center: { x: 255, y: 245 } },
    {
      type: "create_text_note",
      itemId: "note-c106-datum",
      ownerId: "sheet-c106",
      at: { x: 560, y: 120 },
      width: 240,
      paragraphs: [
        { runs: [{ text: "VERTICAL DATUM", bold: true }] },
        { runs: [{ text: "SEE THE PLAN FOR THE ELEVATION REFERENCE AND PROJECT ZERO." }] },
        { runs: [{ text: "THE PROJECT BASE POINT TIES MODEL ELEVATIONS TO THE SITE." }] },
        { runs: [{ text: "BM-1 IS A CONTROL MONUMENT. VERIFY THE TIE AGAINST THE SURVEY." }] },
        { runs: [{ text: "FFE IS READ FROM THE SELECTED LEVEL 1 FINISHED FLOOR." }] },
        { runs: [{ text: "C-101 SHOWS THE SAME GRADING IN PROJECT ELEVATIONS." }] },
      ],
    },
    // Sheet C-102: Commercial Site Utility Plan, Pipe/Appurtenance Schedules, ISO Fire Flow & Water/Sanitary Design Summary (Issue #317).
    {
      type: "create_view",
      viewId: "view-civil-utilities",
      name: "Site Utility Plan — Water, Fire & Sanitary",
      viewType: "floor_plan",
      crop: { min: pt(-52 * FT, -44 * FT), max: pt(264 * FT, 112 * FT) },
      props: {
        level: "Level 1",
        discipline: "civil",
        scale: 240,
        visualStyle: "wireframe",
        phaseId: "phase-new",
        phaseFilterId: "pf-complete",
        viewBottomMm: Math.round(-12 * FT),
        viewDepthMm: 0,
        categoryOverrides: CIVIL_UTILITIES_HIDE,
        civilSite: {
          mode: "utilities",
          maskBuildingInterior: true,
          showLegend: true,
        },
      },
    },
    { type: "create_view", viewId: "view-sched-civil-util-pipes", name: "Site Utility Pipe Schedule", viewType: "schedule", props: { discipline: "civil", scheduleV2: SITE_UTILITY_PIPE_SCHEDULE } },
    { type: "create_view", viewId: "view-sched-civil-util-structs", name: "Site Utility Appurtenance Schedule", viewType: "schedule", props: { discipline: "civil", scheduleV2: SITE_UTILITY_STRUCTURE_SCHEDULE } },
    ...([
      { id: "tag-util-gv1", el: "cgv-1", at: pt(-30 * FT, 54 * FT) },
      { id: "tag-util-piv1", el: "cpiv-1", at: pt(20 * FT, 55 * FT) },
      { id: "tag-util-fdc1", el: "cfdc-1", at: pt(52 * FT, 37 * FT) },
      { id: "tag-util-fh1", el: "cfh-1", at: pt(78 * FT, 52 * FT) },
      { id: "tag-util-tsv1", el: "ctsv-1", at: pt(40 * FT, 40 * FT) },
      { id: "tag-util-wmv1", el: "cwmv-1", at: pt(12 * FT, 35 * FT) },
      { id: "tag-util-sanco1", el: "csan-co-1", at: pt(-20 * FT, 6 * FT) },
      { id: "tag-util-sanmh2", el: "csan-mh-2", at: pt(-22 * FT, -24 * FT) },
      { id: "tag-util-sanmh1", el: "csan-mh-1", at: pt(76 * FT, -28 * FT) },
    ] as const).map((t): Command => ({
      type: "add_drawing_item",
      itemId: t.id,
      ownerId: "view-civil-utilities",
      shape: "tag",
      points: [t.at],
      tag: { elementId: t.el, template: "mark", leader: true },
    })),
    { type: "create_sheet", sheetId: "sheet-c102", number: "C-102", name: "SITE UTILITY PLAN & QUANTITIES", discipline: "civil", group: "Civil", sortOrder: 51 },
    { type: "place_viewport", viewportId: "vp-civil-utilities", sheetId: "sheet-c102", viewId: "view-civil-utilities", center: { x: 255, y: 230 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-util-pipes", sheetId: "sheet-c102", viewId: "view-sched-civil-util-pipes", center: { x: 645, y: 155 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-util-structs", sheetId: "sheet-c102", viewId: "view-sched-civil-util-structs", center: { x: 645, y: 380 } },
    {
      type: "create_text_note",
      itemId: "note-c102-utilities",
      ownerId: "sheet-c102",
      at: { x: 55, y: 445 },
      width: 425,
      paragraphs: [
        { runs: [{ text: "SITE UTILITIES DESIGN BASIS & QUANTITIES (WATER, FIRE MAIN & SANITARY)", bold: true }] },
        { runs: [{ text: `ISO / IFC APP. B FIRE FLOW (18,000 ft² TYPE IIB, 50% SPRINKLER): ${showcaseFireFlow.requiredFireFlowGpm} GPM FOR ${showcaseFireFlow.requiredDurationHr} HR (${(showcaseFireFlow.storageVolumeGal / 1000).toFixed(0)}k GAL)` }] },
        { runs: [{ text: `HAZEN-WILLIAMS 8" DIP FIRE MAIN (C=140, ${showcaseFireFlow.requiredFireFlowGpm} GPM): V = ${showcaseFireHyd.velocityFps.toFixed(1)} FPS, HL = ${showcaseFireHyd.headLossPsi.toFixed(2)} PSI, RESIDUAL = ${(showcaseFireHyd.residualPressurePsi ?? 0).toFixed(1)} PSI` }] },
        { runs: [{ text: `THRUST RESTRAINT (90° BEND @ 150 PSI TEST, 2000 PSF SOIL): F = ${Math.round(showcaseFireHyd.thrust?.thrustForceLbf ?? 0)} LBF, BEARING = ${(showcaseFireHyd.thrust?.bearingAreaFt2 ?? 0).toFixed(1)} FT² (RESTRAINED MJ ${(showcaseFireHyd.thrust?.restrainedLengthFt ?? 0).toFixed(0)} LF)` }] },
        { runs: [{ text: `WATER / SANITARY DEMAND: AVG ${Math.round(showcaseUtilityDemand.waterAvgGpd)} GPD WATER (${showcaseUtilityDemand.waterPeakHourGpm.toFixed(1)} GPM PEAK HR) | SANITARY ${Math.round(showcaseUtilityDemand.sanitaryAvgGpd)} GPD AVG (${showcaseUtilityDemand.sanitaryPeakGpm.toFixed(1)} GPM PEAK, 8" PVC @ 1.00%, Vfull = ${showcaseSanHyd.fullVelocityFps.toFixed(1)} FPS)` }] },
        { runs: [{ text: `TAKEOFF & TEN STATES COMPLIANCE: ${showcaseSiteUtilAnalysis.quantities.totalPipeLengthFt.toFixed(0)} LF SITE PIPING, ${showcaseSiteUtilAnalysis.quantities.totalStructureCount} APPURTENANCES, ${showcaseSiteUtilAnalysis.handoffs.length} BUILDING HANDOFFS, 0 SEPARATION VIOLATIONS, >= 3.5' COVER.` }] },
        { runs: [{ text: "NOTE: Preliminary site utility sizing & takeoff — requires review by a licensed civil engineer prior to permit." }] },
      ],
    },
    // Sheet C-301: Civil Storm & Utility Profiles with differential H:V scaling (1" = 10' H, 1" = 2' V), multi-invert SMH-1, live HEC-22 10-yr HGL/EGL, pressurized fire main profile, and crossing ellipse (Issues #312/#313/#314/#316/#317).
    {
      type: "create_view",
      viewId: "view-civil-profile-main",
      name: "Storm Line A Profile (CI-1 to SMH-1 to OF-1)",
      viewType: "profile",
      props: {
        discipline: "civil",
        scale: 120,
        profile: {
          horizontalScale: 120,
          verticalScale: 24,
          startStationMm: 0,
          endStationMm: Math.round(100 * FT),
          minElevationMm: Math.round(-7 * FT),
          maxElevationMm: Math.round(1 * FT),
          stationMajorStepMm: Math.round(20 * FT),
          elevationMajorStepMm: Math.round(2 * FT),
          stationStyle: "us_feet",
          series: [
            { id: "eg-main", label: "EXISTING GRADE", style: "dashed", points: lineAEg },
            { id: "fg-main", label: "PROPOSED GRADE", style: "solid", points: lineAFg },
            ...lineAHydraulicSeries,
          ],
          structures: [
            { id: "ci-1", label: "CI-1", stationMm: Math.round(10 * FT), topMm: ci1RimMm, bottomMm: Math.round(-4.50 * FT), widthMm: Math.round(4 * FT), inverts: [{ label: "INV OUT (15\")", elevationMm: Math.round(-4.40 * FT) }] },
            {
              id: "smh-1",
              label: "SMH-1",
              stationMm: Math.round(64 * FT),
              topMm: smh1RimMm,
              bottomMm: Math.round(-5.10 * FT),
              widthMm: Math.round(4 * FT),
              inverts: [
                { label: "INV IN E (15\")", elevationMm: Math.round(-4.85 * FT) },
                { label: "INV IN N (15\")", elevationMm: Math.round(-4.75 * FT) },
                { label: "INV OUT (18\")", elevationMm: Math.round(-4.95 * FT) },
              ],
            },
            { id: "of-1", label: "OF-1", stationMm: Math.round(82 * FT), topMm: of1RimMm, bottomMm: Math.round(-5.35 * FT), widthMm: Math.round(4 * FT), inverts: [{ label: "INV IN (18\")", elevationMm: Math.round(-5.25 * FT) }] },
          ],
          runs: [
            { id: "st-101", label: "54 LF 15\" RCP CL III", startStationMm: Math.round(10 * FT), startInvertMm: Math.round(-4.40 * FT), endStationMm: Math.round(64 * FT), endInvertMm: Math.round(-4.85 * FT), diameterMm: Math.round(15 * IN), slopeLabel: "0.83%" },
            { id: "st-103", label: "18' 18\" RCP", startStationMm: Math.round(64 * FT), startInvertMm: Math.round(-4.95 * FT), endStationMm: Math.round(82 * FT), endInvertMm: Math.round(-5.25 * FT), diameterMm: Math.round(18 * IN), slopeLabel: "1.67%" },
          ],
          crossings: [
            { id: "xing-san-1", label: "4\" SANITARY CROSSING", stationMm: Math.round(42 * FT), elevationMm: Math.round(-2.60 * FT), diameterMm: Math.round(4 * IN) },
          ],
          bands: [
            { label: "PROPOSED", values: lineAFg.map((pt) => ({ stationMm: pt.stationMm, text: (pt.elevationMm / FT).toFixed(2) })) },
            { label: "EXISTING", values: lineAEg.map((pt) => ({ stationMm: pt.stationMm, text: (pt.elevationMm / FT).toFixed(2) })) },
          ],
        },
      },
    },
    {
      type: "create_view",
      viewId: "view-civil-profile-branch",
      name: "Storm Branch B Profile (CI-2 to SMH-1)",
      viewType: "profile",
      props: {
        discipline: "civil",
        scale: 120,
        profile: {
          horizontalScale: 120,
          verticalScale: 24,
          startStationMm: 0,
          endStationMm: Math.round(80 * FT),
          minElevationMm: Math.round(-7 * FT),
          maxElevationMm: Math.round(1 * FT),
          stationMajorStepMm: Math.round(20 * FT),
          elevationMajorStepMm: Math.round(2 * FT),
          stationStyle: "us_feet",
          series: [
            { id: "eg-branch", label: "EXISTING GRADE", style: "dashed", points: lineBEg },
            { id: "fg-branch", label: "PROPOSED GRADE", style: "solid", points: lineBFg },
            ...lineBHydraulicSeries,
          ],
          structures: [
            { id: "ci-2", label: "CI-2", stationMm: Math.round(10 * FT), topMm: ci2RimMm, bottomMm: Math.round(-4.55 * FT), widthMm: Math.round(4 * FT), inverts: [{ label: "INV OUT (15\")", elevationMm: Math.round(-4.45 * FT) }] },
            { id: "smh-1-b", label: "SMH-1", stationMm: Math.round(62 * FT), topMm: smh1RimMm, bottomMm: Math.round(-5.10 * FT), widthMm: Math.round(4 * FT), inverts: [{ label: "INV IN N (15\")", elevationMm: Math.round(-4.75 * FT) }, { label: "INV OUT (18\")", elevationMm: Math.round(-4.95 * FT) }] },
          ],
          runs: [
            { id: "st-102", label: "52 LF 15\" RCP CL III", startStationMm: Math.round(10 * FT), startInvertMm: Math.round(-4.45 * FT), endStationMm: Math.round(62 * FT), endInvertMm: Math.round(-4.75 * FT), diameterMm: Math.round(15 * IN), slopeLabel: "0.58%" },
          ],
          bands: [
            { label: "PROPOSED", values: lineBFg.map((pt) => ({ stationMm: pt.stationMm, text: (pt.elevationMm / FT).toFixed(2) })) },
            { label: "EXISTING", values: lineBEg.map((pt) => ({ stationMm: pt.stationMm, text: (pt.elevationMm / FT).toFixed(2) })) },
          ],
        },
      },
    },
    {
      type: "create_view",
      viewId: "view-civil-profile-fire",
      name: "8\" DIP Fire Main Profile (GV-1 to PIV-1 to FH-1)",
      viewType: "profile",
      props: {
        discipline: "civil",
        scale: 120,
        profile: {
          horizontalScale: 120,
          verticalScale: 24,
          startStationMm: 0,
          endStationMm: Math.round(100 * FT),
          minElevationMm: Math.round(-7 * FT),
          maxElevationMm: Math.round(1 * FT),
          stationMajorStepMm: Math.round(20 * FT),
          elevationMajorStepMm: Math.round(2 * FT),
          stationStyle: "us_feet",
          series: [
            { id: "eg-fire", label: "EXISTING GRADE", style: "dashed", points: fireLineEg },
            { id: "fg-fire", label: "PROPOSED GRADE", style: "solid", points: fireLineFg },
          ],
          structures: [
            { id: "gv-1-p", label: "GV-1", stationMm: Math.round(8 * FT), topMm: gv1GradeMm, bottomMm: Math.round(-5.25 * FT), widthMm: Math.round(2 * FT), inverts: [{ label: "CL", elevationMm: Math.round(-4.85 * FT) }] },
            { id: "piv-1-p", label: "PIV-1", stationMm: Math.round(48 * FT), topMm: piv1GradeMm, bottomMm: Math.round(-5.25 * FT), widthMm: Math.round(2 * FT), inverts: [{ label: "CL", elevationMm: Math.round(-4.85 * FT) }] },
            { id: "fh-1-p", label: "FH-1", stationMm: Math.round(92 * FT), topMm: fh1GradeMm, bottomMm: Math.round(-5.25 * FT), widthMm: Math.round(2 * FT), inverts: [{ label: "SHOE", elevationMm: Math.round(-4.85 * FT) }] },
          ],
          runs: [
            { id: "fm-101a-p", label: "44 LF 8\" DIP CL 52", startStationMm: Math.round(8 * FT), startInvertMm: Math.round(-5.18 * FT), endStationMm: Math.round(48 * FT), endInvertMm: Math.round(-5.18 * FT), diameterMm: Math.round(8 * IN), slopeLabel: "0.00%" },
            { id: "fm-101b-p", label: "54 LF 8\" DIP CL 52", startStationMm: Math.round(48 * FT), startInvertMm: Math.round(-5.18 * FT), endStationMm: Math.round(92 * FT), endInvertMm: Math.round(-5.18 * FT), diameterMm: Math.round(8 * IN), slopeLabel: "0.00%" },
          ],
          bands: [
            { label: "PROPOSED", values: fireLineFg.map((pt) => ({ stationMm: pt.stationMm, text: (pt.elevationMm / FT).toFixed(2) })) },
            { label: "EXISTING", values: fireLineEg.map((pt) => ({ stationMm: pt.stationMm, text: (pt.elevationMm / FT).toFixed(2) })) },
          ],
        },
      },
    },
    { type: "create_sheet", sheetId: "sheet-c301", number: "C-301", name: "CIVIL STORM & UTILITY PROFILES", discipline: "civil", group: "Civil", sortOrder: 54 },
    { type: "place_viewport", viewportId: "vp-civil-profile-main", sheetId: "sheet-c301", viewId: "view-civil-profile-main", center: { x: 245, y: 155 } },
    { type: "place_viewport", viewportId: "vp-civil-profile-branch", sheetId: "sheet-c301", viewId: "view-civil-profile-branch", center: { x: 615, y: 155 } },
    { type: "place_viewport", viewportId: "vp-civil-profile-fire", sheetId: "sheet-c301", viewId: "view-civil-profile-fire", center: { x: 245, y: 405 } },
    {
      type: "create_text_note",
      itemId: "note-c301-profiles",
      ownerId: "sheet-c301",
      at: { x: 470, y: 315 },
      width: 345,
      paragraphs: [
        { runs: [{ text: "CIVIL STORM & UTILITY PROFILE NOTES", bold: true }] },
        { runs: [{ text: "1. HORIZONTAL DATUM: NAD83 / State Plane North (ftUS, EPSG:2283, Grid Factor 0.99995). VERTICAL DATUM: NAVD88 (BM-1 EL = 100.00')." }] },
        { runs: [{ text: "2. SCALES: 1\" = 10' H, 1\" = 2' V (5X EXAGGERATION). EG & FG SAMPLED LIVE FROM LANDXML TIN SURFACES." }] },
        { runs: [{ text: "3. LIVE 10-YR HGL & EGL OVERLAYS VIA FHWA HEC-22 BACKWATER ENERGY METHOD (SEE C-302 TABLES)." }] },
        { runs: [{ text: "4. SMH-1 MULTI-PORT INVERTS: INV IN E (-4.85'), INV IN N (-4.75'), INV OUT (-4.95') WITH 0.10' DROP." }] },
        { runs: [{ text: "5. CROSSING CLEARANCE: 4\" SANITARY CROSSING AT STA 0+42 ABOVE 15\" RCP CROWN; 8\" DIP FIRE MAIN MAINTAINS >= 3.5' FROST COVER." }] },
      ],
    },
    // Sheet C-302: Permit-ready 19-col Pipe Capacity, 17-col HEC-22 HGL/EGL schedules, live HEC-22 Inlet Capacity Curve chart, and TR-55 detention routing summary (Issue #316).
    { type: "create_view", viewId: "view-sched-civil-pipe-cap", name: "10-Yr Storm Pipe Capacity Computations", viewType: "schedule", props: { discipline: "civil", scheduleV2: STORM_PIPE_CAPACITY_SCHEDULE } },
    { type: "create_view", viewId: "view-sched-civil-hgl", name: "10-Yr HEC-22 HGL / EGL Computations", viewType: "schedule", props: { discipline: "civil", scheduleV2: STORM_HGL_SCHEDULE } },
    { type: "create_sheet", sheetId: "sheet-c302", number: "C-302", name: "STORM HYDRAULICS & DETENTION", discipline: "civil", group: "Civil", sortOrder: 55 },
    { type: "place_viewport", viewportId: "vp-sched-civil-pipe-cap", sheetId: "sheet-c302", viewId: "view-sched-civil-pipe-cap", center: { x: 430, y: 95 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-hgl", sheetId: "sheet-c302", viewId: "view-sched-civil-hgl", center: { x: 430, y: 215 } },
    {
      type: "add_drawing_item",
      itemId: "fig-civil-inlet-curve",
      ownerId: "sheet-c302",
      shape: "figure",
      points: [{ x: 48, y: 315 }, { x: 430, y: 545 }],
      figure: {
        kind: "chart",
        chart: INLET_CAPACITY_CHART_KIND_ID,
        title: "FHWA HEC-22 INLET CAPACITY CURVE (STD GRATE & COMBO)",
        params: {
          curve: "grate_24x24",
          autoZoom: true,
        },
      },
    },
    {
      type: "create_text_note",
      itemId: "note-c302-detention",
      ownerId: "sheet-c302",
      at: { x: 455, y: 325 },
      width: 365,
      paragraphs: [
        { runs: [{ text: "STORMWATER DETENTION ROUTING (NRCS TR-55 & MODIFIED PULS)", bold: true }] },
        { runs: [{ text: `BASIN: 1.80 ac, CN = 84, 24-hr P = 4.20 in, Tc = 12.0 min -> TR-55 Runoff Q = ${showcaseDetention.detail.runoff.runoffDepthIn.toFixed(2)} in` }] },
        { runs: [{ text: `INFLOW PEAK: ${showcaseDetention.detail.routing.peakInflowCfs.toFixed(2)} cfs   |   ROUTED OUTFLOW PEAK: ${showcaseDetention.detail.routing.peakOutflowCfs.toFixed(2)} cfs (${showcaseDetention.detail.routing.attenuationPct.toFixed(1)}% ATTENUATION)` }] },
        { runs: [{ text: `PEAK WSEL: ${showcaseDetention.detail.routing.peakStageFt.toFixed(2)} ft   |   MAX STORAGE: ${showcaseDetention.detail.routing.maxStorageFt3.toFixed(0)} ft³ (${showcaseDetention.detail.routing.maxStorageAcFt.toFixed(3)} ac-ft)` }] },
        { runs: [{ text: `OUTFALL RIPRAP APRON (FHWA HEC-14, 18" RCP): L = ${showcaseApron.apronLengthFt.toFixed(1)} ft, W = ${showcaseApron.upstreamWidthFt.toFixed(1)}' to ${showcaseApron.downstreamWidthFt.toFixed(1)}', D50 = ${showcaseApron.d50In.toFixed(1)}" (${showcaseApron.riprapClass})` }] },
        { runs: [{ text: "NOTE: Preliminary hydraulic & detention calculations — requires review by a licensed civil engineer prior to permit." }] },
      ],
    },
  ]);

  // =========================================================================
  // 8B. COMMERCIAL SITE PLAN, ZONING, PHASED E&SC, LANDSCAPING, SWEPT PATH &
  //     EXTERIOR SITE PHOTOMETRICS (Issue #318 — Sheets C-100, C-103, C-104)
  // =========================================================================
  m = runCmds(m, [
    // Phased E&SC construction stages (linked directly to Site E&SC design phases)
    { type: "add_construction_stage", stageId: "esc-stage-1", name: "E&SC Stage 1 — Initial Clearing & Grading", order: 1, phaseId: "phase-esc-1", plannedStart: "2026-04-01", plannedFinish: "2026-06-15" },
    { type: "add_construction_stage", stageId: "esc-stage-2", name: "E&SC Stage 2 — Utility & Final Stabilization", order: 2, phaseId: "phase-esc-2", plannedStart: "2026-06-16", plannedFinish: "2026-09-30" },

    // Unified Two-Building Campus Parcel & Zoning Controls (300' × 140' = 42,000 ft² = 0.964 ac Parcel B-1)
    {
      type: "create_zone",
      zoneId: "civil-parcel-1",
      name: "Parcel B-1 Unified Campus Site (Buildings A & B)",
      purpose: SITE_LAYOUT_CLASS.parcel,
      outline: { levelId: "L1", outline: [pt(-44 * FT, -36 * FT), pt(256 * FT, -36 * FT), pt(256 * FT, 104 * FT), pt(-44 * FT, 104 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["civil-parcel-1"],
      values: {
        [SITE_LAYOUT_PARAM.parcelNumber]: "PARCEL-B1",
        [SITE_LAYOUT_PARAM.zoningDistrict]: "C-2",
        [SITE_LAYOUT_PARAM.deedRef]: "DB 2026 / PG 101 (Synthetic)",
        [SITE_LAYOUT_PARAM.maxFar]: 0.65,
        [SITE_LAYOUT_PARAM.maxImperviousPct]: 78,
        [SITE_LAYOUT_PARAM.minOpenSpacePct]: 20,
        [SITE_LAYOUT_PARAM.iteLandUseCode]: "710",
        [SITE_LAYOUT_PARAM.parkingRatioPer1000Sf]: 3.0,
        [SITE_LAYOUT_PARAM.requiredLoadingSpaces]: 1,
        [SITE_LAYOUT_PARAM.frontSetbackFt]: 15,
        [SITE_LAYOUT_PARAM.sideSetbackFt]: 10,
        [SITE_LAYOUT_PARAM.rearSetbackFt]: 12,
        [SITE_LAYOUT_PARAM.soilSeries]: "Glenelg Silt Loam",
        [SITE_LAYOUT_PARAM.soilHsg]: "B",
        [SITE_LAYOUT_PARAM.soilKFactor]: 0.32,
        [SITE_LAYOUT_PARAM.waterTableDepthFt]: 6.5,
      },
    },
    // Unified Campus Building Setback Envelope (15' front/south, 10' sides, 12' rear/north — encloses both buildings cleanly)
    {
      type: "create_zone",
      zoneId: "civil-setback-1",
      name: "C-2 Campus Building Setback Envelope",
      purpose: SITE_LAYOUT_CLASS.setback,
      outline: { levelId: "L1", outline: [pt(-34 * FT, -21 * FT), pt(246 * FT, -21 * FT), pt(246 * FT, 92 * FT), pt(-34 * FT, 92 * FT)] },
    },
    // Legal Site Easements (non-overlapping with building footprints)
    {
      type: "create_zone",
      zoneId: "easement-pue-north",
      name: "10' Public Utility Easement (North)",
      purpose: SITE_LAYOUT_CLASS.easement,
      outline: { levelId: "L1", outline: [pt(-44 * FT, 94 * FT), pt(256 * FT, 94 * FT), pt(256 * FT, 104 * FT), pt(-44 * FT, 104 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["easement-pue-north"],
      values: {
        [SITE_LAYOUT_PARAM.easementType]: "public_utility",
        [SITE_LAYOUT_PARAM.easementGrantee]: "Municipal Utility Authority",
        [SITE_LAYOUT_PARAM.easementWidthFt]: 10,
        [SITE_LAYOUT_PARAM.instrumentRef]: "DB 2026 / PG 104",
      },
    },
    {
      type: "create_zone",
      zoneId: "easement-fire-west",
      name: "24' Fire Lane & Access Easement (West)",
      purpose: SITE_LAYOUT_CLASS.easement,
      outline: { levelId: "L1", outline: [pt(-42 * FT, -34 * FT), pt(-18 * FT, -34 * FT), pt(-18 * FT, 52 * FT), pt(-42 * FT, 52 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["easement-fire-west"],
      values: {
        [SITE_LAYOUT_PARAM.easementType]: "private_fire",
        [SITE_LAYOUT_PARAM.easementGrantee]: "Municipal Fire Marshal",
        [SITE_LAYOUT_PARAM.easementWidthFt]: 24,
        [SITE_LAYOUT_PARAM.instrumentRef]: "PLAT 2026-07",
      },
    },
    // Parametric Parking Bays (20 total stalls, 2 ADA incl. 1 van-accessible, 1 loading — satisfies 2010 ADA §208.2)
    {
      type: "create_zone",
      zoneId: "parking-bay-south",
      name: "South Customer Parking Bay",
      purpose: SITE_LAYOUT_CLASS.parkingBay,
      outline: { levelId: "L1", outline: [pt(-14 * FT, -34 * FT), pt(68 * FT, -34 * FT), pt(68 * FT, -16 * FT), pt(-14 * FT, -16 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["parking-bay-south"],
      values: {
        [SITE_LAYOUT_PARAM.stallType]: "mixed",
        [SITE_LAYOUT_PARAM.stallCount]: 14,
        [SITE_LAYOUT_PARAM.adaStallCount]: 2,
        [SITE_LAYOUT_PARAM.adaVanStallCount]: 1,
        [SITE_LAYOUT_PARAM.loadingSpaceCount]: 1,
        [SITE_LAYOUT_PARAM.pavementSection]: '2" SM-9.5A / 3" BM-25A / 8" 21A Stone',
      },
    },
    {
      type: "create_zone",
      zoneId: "parking-bay-east",
      name: "East Staff Parking Bay",
      purpose: SITE_LAYOUT_CLASS.parkingBay,
      outline: { levelId: "L1", outline: [pt(70 * FT, -14 * FT), pt(88 * FT, -14 * FT), pt(88 * FT, 40 * FT), pt(70 * FT, 40 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["parking-bay-east"],
      values: {
        [SITE_LAYOUT_PARAM.stallType]: "standard",
        [SITE_LAYOUT_PARAM.stallCount]: 6,
        [SITE_LAYOUT_PARAM.adaStallCount]: 0,
        [SITE_LAYOUT_PARAM.adaVanStallCount]: 0,
        [SITE_LAYOUT_PARAM.loadingSpaceCount]: 0,
        [SITE_LAYOUT_PARAM.pavementSection]: '2" SM-9.5A / 3" BM-25A / 8" 21A Stone',
      },
    },
    // Paved Fire Lane / Drive Aisle & Front Concrete Sidewalk
    {
      type: "create_zone",
      zoneId: "pave-fire-lane-west",
      name: "West Fire Lane & Drive Aisle",
      purpose: SITE_LAYOUT_CLASS.pavementArea,
      outline: { levelId: "L1", outline: [pt(-40 * FT, -34 * FT), pt(-16 * FT, -34 * FT), pt(-16 * FT, 48 * FT), pt(-40 * FT, 48 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["pave-fire-lane-west"],
      values: {
        [SITE_LAYOUT_PARAM.pavementRole]: "fire_lane",
        [SITE_LAYOUT_PARAM.pavementSection]: '2" SM-9.5A / 4" BM-25A / 8" 21A Heavy Duty',
      },
    },
    {
      type: "create_zone",
      zoneId: "sidewalk-front",
      name: "South Entry Concrete Sidewalk",
      purpose: SITE_LAYOUT_CLASS.sidewalk,
      outline: { levelId: "L1", outline: [pt(-2 * FT, -6 * FT), pt(66 * FT, -6 * FT), pt(66 * FT, 0 * FT), pt(-2 * FT, 0 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["sidewalk-front"],
      values: { [SITE_LAYOUT_PARAM.pavementSection]: '4" 3500 PSI Broom-Finish Concrete / 4" 21A Stone' },
    },
    // Qualifying Open Space Zones (North Landscape Buffer + Northeast Turf + South Perimeter = >22% of Parcel)
    {
      type: "create_zone",
      zoneId: "open-space-north",
      name: "North Turf & Perimeter Landscape Buffer",
      purpose: SITE_LAYOUT_CLASS.openSpace,
      outline: { levelId: "L1", outline: [pt(-42 * FT, 48 * FT), pt(90 * FT, 48 * FT), pt(90 * FT, 62 * FT), pt(-42 * FT, 62 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["open-space-north"],
      values: { [SITE_LAYOUT_PARAM.openSpaceType]: "landscape_buffer" },
    },
    {
      type: "create_zone",
      zoneId: "open-space-south-lawn",
      name: "South Entry Turf & Stormwater Lawn",
      purpose: SITE_LAYOUT_CLASS.openSpace,
      outline: { levelId: "L1", outline: [pt(-14 * FT, -15 * FT), pt(68 * FT, -15 * FT), pt(68 * FT, -7 * FT), pt(-14 * FT, -7 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["open-space-south-lawn"],
      values: { [SITE_LAYOUT_PARAM.openSpaceType]: "turf_lawn" },
    },
    {
      type: "create_zone",
      zoneId: "open-space-nw-lawn",
      name: "Northwest Detention & Buffer Lawn",
      purpose: SITE_LAYOUT_CLASS.openSpace,
      outline: { levelId: "L1", outline: [pt(-15 * FT, 20 * FT), pt(-1 * FT, 20 * FT), pt(-1 * FT, 47 * FT), pt(-15 * FT, 47 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["open-space-nw-lawn"],
      values: { [SITE_LAYOUT_PARAM.openSpaceType]: "detention_basin" },
    },

    // Realistic 3D Site Surfaces (Asphalt Parking/Drives, Broom Concrete Sidewalks & Dark Hardwood Mulch Beds)
    // The continuous graded TIN (`gs-proposed-pad`) carries the textured `CIVIL_MATERIAL.turfLawn` ground surface,
    // so paving/sidewalk/mulch slabs embed cleanly into the graded terrain without a second overlapping turf plane.
    { type: "create_element_type", typeId: "type-slab-civil-turf", name: "Site Turf Lawn", forKinds: ["slab"], values: { "material.id": CIVIL_MATERIAL.turfLawn } },
    { type: "create_element_type", typeId: "type-slab-civil-asphalt", name: "Heavy-Duty Asphalt Paving", forKinds: ["slab"], values: { "material.id": CIVIL_MATERIAL.asphaltPaving } },
    { type: "create_element_type", typeId: "type-slab-civil-concrete", name: "Broom-Finish Site Concrete Sidewalk", forKinds: ["slab"], values: { "material.id": CIVIL_MATERIAL.concreteSidewalk } },
    { type: "create_element_type", typeId: "type-slab-civil-mulch", name: "Shredded Hardwood Mulch Planting Bed", forKinds: ["slab"], values: { "material.id": CIVIL_MATERIAL.mulchBed } },
    {
      type: "create_element",
      elementId: "site-slab-asphalt-south",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-asphalt",
      baseOffsetMm: -130,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(-36 * FT, -32 * FT), pt(84 * FT, -32 * FT), pt(84 * FT, -8 * FT), pt(-36 * FT, -8 * FT)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-asphalt-west",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-asphalt",
      baseOffsetMm: -130,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(-36 * FT, -8 * FT), pt(-12 * FT, -8 * FT), pt(-12 * FT, 44 * FT), pt(-36 * FT, 44 * FT)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-asphalt-east",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-asphalt",
      baseOffsetMm: -130,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(64 * FT, -8 * FT), pt(84 * FT, -8 * FT), pt(84 * FT, 44 * FT), pt(64 * FT, 44 * FT)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-concrete-walk",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-concrete",
      baseOffsetMm: -25,
      size: { thicknessMm: 450 },
      placement: { kind: "area", outline: [pt(0, -8 * FT), pt(64 * FT, -8 * FT), pt(64 * FT, 0), pt(0, 0)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-mulch-island-w",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-mulch",
      baseOffsetMm: -60,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(-10 * FT, -32 * FT), pt(0, -32 * FT), pt(0, -14 * FT), pt(-10 * FT, -14 * FT)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-mulch-island-e",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-mulch",
      baseOffsetMm: -60,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(54 * FT, -32 * FT), pt(64 * FT, -32 * FT), pt(64 * FT, -14 * FT), pt(54 * FT, -14 * FT)] },
    },
    {
      type: "create_element",
      elementId: "site-slab-mulch-buffer-n",
      levelId: "L1",
      kind: "slab",
      typeId: "type-slab-civil-mulch",
      baseOffsetMm: -60,
      size: { thicknessMm: 520 },
      placement: { kind: "area", outline: [pt(-42 * FT, 52 * FT), pt(88 * FT, 52 * FT), pt(88 * FT, 62 * FT), pt(-42 * FT, 62 * FT)] },
    },

    // Site Furnishings (Dumpster Enclosure facing south into East Staff lot, ADA Curb Ramp, Safety Bollards outside gate apron)
    { type: "place_part", partId: "site-de-1", typeId: "civil-dumpster-enclosure", levelId: "L1", discipline: "civil", position: pt(78 * FT, 46 * FT), offsetMm: 0, rotationDeg: 0, mark: "DE-1" },
    { type: "place_part", partId: "site-cr-1", typeId: "civil-ada-curb-ramp", levelId: "L1", discipline: "civil", position: pt(30 * FT, -8 * FT), offsetMm: 0, rotationDeg: 0, mark: "CR-1" },
    { type: "place_part", partId: "site-bol-1", typeId: "civil-site-bollard", levelId: "L1", discipline: "civil", position: pt(71.5 * FT, 38.5 * FT), offsetMm: 0, rotationDeg: 0, mark: "BOL-1" },
    { type: "place_part", partId: "site-bol-2", typeId: "civil-site-bollard", levelId: "L1", discipline: "civil", position: pt(84.5 * FT, 38.5 * FT), offsetMm: 0, rotationDeg: 0, mark: "BOL-2" },
    { type: "set_element_class", elementIds: ["site-de-1"], classId: SITE_LAYOUT_CLASS.dumpsterEnclosure },
    { type: "set_element_class", elementIds: ["site-cr-1"], classId: SITE_LAYOUT_CLASS.adaCurbRamp },
    { type: "set_element_class", elementIds: ["site-bol-1", "site-bol-2"], classId: SITE_LAYOUT_CLASS.bollard },

    // Phased E&SC Zones, Linear Controls & Point BMPs (Phase 1 Clearing/Grading & Phase 2 Stabilization)
    {
      type: "create_zone",
      zoneId: "esc-lod-1",
      name: "Limit of Disturbance (LOD)",
      purpose: SITE_LAYOUT_CLASS.escLod,
      outline: { levelId: "L1", outline: [pt(-42 * FT, -34 * FT), pt(254 * FT, -34 * FT), pt(254 * FT, 102 * FT), pt(-42 * FT, 102 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["esc-lod-1"],
      values: {
        [SITE_LAYOUT_PARAM.escMeasureCode]: "LOD",
        [SITE_LAYOUT_PARAM.soilSeries]: "Glenelg Silt Loam",
        [SITE_LAYOUT_PARAM.soilHsg]: "B",
        [SITE_LAYOUT_PARAM.soilKFactor]: 0.32,
        [SITE_LAYOUT_PARAM.waterTableDepthFt]: 6.5,
      },
    },
    {
      type: "create_zone",
      zoneId: "esc-stockpile-1",
      name: "Topsoil Stockpile (TS-SP)",
      purpose: SITE_LAYOUT_CLASS.escStockpile,
      outline: { levelId: "L1", outline: [pt(68 * FT, 48 * FT), pt(86 * FT, 48 * FT), pt(86 * FT, 58 * FT), pt(68 * FT, 58 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["esc-stockpile-1"],
      values: { [SITE_LAYOUT_PARAM.escMeasureCode]: "TS-SP", [SITE_LAYOUT_PARAM.stockpileHeightFt]: 5.0 },
    },
    {
      type: "create_zone",
      zoneId: "esc-ts-1",
      name: "Phase 1 Temporary Seeding",
      purpose: SITE_LAYOUT_CLASS.escSeedingZone,
      outline: { levelId: "L1", outline: [pt(-40 * FT, 44 * FT), pt(64 * FT, 44 * FT), pt(64 * FT, 58 * FT), pt(-40 * FT, 58 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["esc-ts-1"],
      values: { [SITE_LAYOUT_PARAM.escMeasureCode]: "TS", [SITE_LAYOUT_PARAM.seedingType]: "temporary_seeding" },
    },
    {
      type: "create_zone",
      zoneId: "esc-ps-1",
      name: "Phase 2 Permanent Seeding & Mulch",
      purpose: SITE_LAYOUT_CLASS.escSeedingZone,
      outline: { levelId: "L1", outline: [pt(-40 * FT, 48 * FT), pt(88 * FT, 48 * FT), pt(88 * FT, 60 * FT), pt(-40 * FT, 60 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["esc-ps-1"],
      values: { [SITE_LAYOUT_PARAM.escMeasureCode]: "PS", [SITE_LAYOUT_PARAM.seedingType]: "permanent_seeding" },
    },
    {
      type: CREATE_FEATURE_LINE,
      id: "fl-esc-sf-south",
      name: "Silt Fence (SF) — South & East Perimeter",
      role: "silt_fence",
      stageId: "esc-stage-1",
      closed: false,
      levelId: "L1",
      vertices: [
        { xMm: Math.round(-16 * FT), yMm: Math.round(-34 * FT), elevationMm: 0 },
        { xMm: Math.round(254 * FT), yMm: Math.round(-34 * FT), elevationMm: 0 },
        { xMm: Math.round(254 * FT), yMm: Math.round(102 * FT), elevationMm: 0 },
      ],
    } as unknown as Command,
    {
      type: CREATE_FEATURE_LINE,
      id: "fl-esc-ssf-west",
      name: "Super Silt Fence (SSF) — West Outfall Perimeter",
      role: "super_silt_fence",
      stageId: "esc-stage-1",
      closed: false,
      levelId: "L1",
      vertices: [
        { xMm: Math.round(-42 * FT), yMm: Math.round(-20 * FT), elevationMm: 0 },
        { xMm: Math.round(-42 * FT), yMm: Math.round(58 * FT), elevationMm: 0 },
      ],
    } as unknown as Command,
    {
      type: CREATE_FEATURE_LINE,
      id: "fl-esc-dd-north",
      name: "Temporary Diversion Dike (DD) — North Upslope",
      role: "diversion_dike",
      stageId: "esc-stage-1",
      closed: false,
      levelId: "L1",
      vertices: [
        { xMm: Math.round(-38 * FT), yMm: Math.round(58 * FT), elevationMm: 0 },
        { xMm: Math.round(64 * FT), yMm: Math.round(58 * FT), elevationMm: 0 },
      ],
    } as unknown as Command,
    { type: "place_part", partId: "esc-ce-1", typeId: "civil-esc-ce", levelId: "L1", discipline: "civil", position: pt(44 * FT, -28 * FT), offsetMm: 0, rotationDeg: 90, mark: "CE-1" },
    { type: "place_part", partId: "esc-ip-1", typeId: "civil-esc-ip", levelId: "L1", discipline: "civil", position: pt(40 * FT, -14 * FT), offsetMm: 0, rotationDeg: 0, mark: "IP-1" },
    { type: "place_part", partId: "esc-ip-2", typeId: "civil-esc-ip", levelId: "L1", discipline: "civil", position: pt(-14 * FT, 38 * FT), offsetMm: 0, rotationDeg: 0, mark: "IP-2" },
    { type: "set_element_class", elementIds: ["esc-ce-1"], classId: SITE_LAYOUT_CLASS.escConstructionEntrance },
    { type: "set_element_class", elementIds: ["esc-ip-1", "esc-ip-2"], classId: SITE_LAYOUT_CLASS.escInletProtection },
    { type: "set_construction_stage", elementIds: ["esc-lod-1", "esc-stockpile-1", "esc-ts-1", "esc-ce-1", "esc-ip-1", "esc-ip-2"], stageId: "esc-stage-1" },
    { type: "set_construction_stage", elementIds: ["esc-ps-1"], stageId: "esc-stage-2" },
    // Assign real kernel phases to E&SC controls so Phase 1 clearing/grading BMPs, Phase 2 stabilization,
    // and permanent post-construction sheets automatically filter via the kernel phase engine!
    // Storm structures & drainage pipes are installed during Phase 1 Grading so CI-1/CI-2/SMH-1/OF-1 appear
    // on both E&SC Phase 1/2 plans (with IP-1/IP-2 inlet protection) and remain permanent in New Construction!
    {
      type: "set_element_phases",
      ids: ["ci-1", "ci-2", "smh-1", "of-1", "st-101-s1", "st-102-s1", "st-103-s1"],
      phaseCreated: "phase-esc-1",
    },
    {
      type: "set_element_phases",
      ids: ["esc-stockpile-1", "esc-ts-1", "fl-esc-dd-north"],
      phaseCreated: "phase-esc-1",
      phaseDemolished: "phase-esc-2",
    },
    {
      type: "set_element_phases",
      ids: ["esc-lod-1", "esc-ce-1", "esc-ip-1", "esc-ip-2", "fl-esc-sf-south", "fl-esc-ssf-west"],
      phaseCreated: "phase-esc-1",
      phaseDemolished: "phase-new",
    },
    {
      type: "set_element_phases",
      ids: ["esc-ps-1"],
      phaseCreated: "phase-esc-2",
      phaseDemolished: "phase-new",
    },

    // Landscaping Beds & Plant Schedule Placements (Interior Parking Islands + Street Buffer)
    {
      type: "create_zone",
      zoneId: "ls-island-south",
      name: "South Parking Landscape Island",
      purpose: SITE_LAYOUT_CLASS.landscapeBed,
      outline: { levelId: "L1", outline: [pt(20 * FT, -34 * FT), pt(32 * FT, -34 * FT), pt(32 * FT, -16 * FT), pt(20 * FT, -16 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["ls-island-south"],
      values: { [SITE_LAYOUT_PARAM.landscapeRole]: "interior_parking" },
    },
    {
      type: "create_zone",
      zoneId: "ls-island-east",
      name: "East Parking Landscape Island",
      purpose: SITE_LAYOUT_CLASS.landscapeBed,
      outline: { levelId: "L1", outline: [pt(70 * FT, 6 * FT), pt(88 * FT, 6 * FT), pt(88 * FT, 14 * FT), pt(70 * FT, 14 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["ls-island-east"],
      values: { [SITE_LAYOUT_PARAM.landscapeRole]: "interior_parking" },
    },
    {
      type: "create_zone",
      zoneId: "ls-buffer-north",
      name: "North Street Perimeter Buffer",
      purpose: SITE_LAYOUT_CLASS.landscapeBed,
      outline: { levelId: "L1", outline: [pt(-40 * FT, 52 * FT), pt(88 * FT, 52 * FT), pt(88 * FT, 60 * FT), pt(-40 * FT, 60 * FT)] },
    },
    {
      type: "set_element_values",
      elementIds: ["ls-buffer-north"],
      values: { [SITE_LAYOUT_PARAM.landscapeRole]: "street_buffer" },
    },
    ...([
      { id: "plant-tr-1", typeId: "civil-tree-deciduous", x: 26, y: -25, z: -130, mark: "AR-1", bot: "Acer rubrum", com: "Red Maple", cat: "shade_tree", cal: 2.5, ht: 12, spr: 20, qty: 1, cont: "B&B", role: "interior_parking" },
      { id: "plant-tr-2", typeId: "civil-tree-deciduous", x: 79, y: 10, z: -130, mark: "AR-2", bot: "Acer rubrum", com: "Red Maple", cat: "shade_tree", cal: 2.5, ht: 12, spr: 20, qty: 1, cont: "B&B", role: "interior_parking" },
      { id: "plant-tr-3", typeId: "civil-tree-deciduous", x: -24, y: 56, z: -60, mark: "QR-1", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-tr-4", typeId: "civil-tree-deciduous", x: 10, y: 56, z: -60, mark: "QR-2", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-tr-5", typeId: "civil-tree-deciduous", x: 44, y: 56, z: -60, mark: "QR-3", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-tr-6", typeId: "civil-tree-deciduous", x: 76, y: 56, z: -60, mark: "QR-4", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-ev-1", typeId: "civil-tree-evergreen", x: -6, y: 56, z: -60, mark: "TO-1", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 8, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-ev-2", typeId: "civil-tree-evergreen", x: 28, y: 56, z: -60, mark: "TO-2", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 8, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-ev-3", typeId: "civil-tree-evergreen", x: 60, y: 56, z: -60, mark: "TO-3", bot: "Thuja standishii × plicata", com: "Green Giant Arborvitae", cat: "evergreen_tree", cal: 2.0, ht: 8, spr: 10, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-tr-7", typeId: "civil-tree-deciduous", x: -38, y: 20, z: proposedGradeMm(-38, 20, -1.5), mark: "QR-5", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-tr-8", typeId: "civil-tree-deciduous", x: -38, y: -12, z: proposedGradeMm(-38, -12, -1.5), mark: "QR-6", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-tr-9", typeId: "civil-tree-deciduous", x: 86, y: -22, z: proposedGradeMm(86, -22, -1.5), mark: "QR-7", bot: "Quercus rubra", com: "Northern Red Oak", cat: "shade_tree", cal: 2.5, ht: 12, spr: 25, qty: 1, cont: "B&B", role: "street_buffer" },
      { id: "plant-sh-1", typeId: "civil-shrub-mass", x: 10, y: -10, z: -130, mark: "IG-1", bot: "Ilex glabra", com: "Inkberry Holly", cat: "shrub", cal: 0, ht: 2.5, spr: 3, qty: 6, cont: "#3 Cont.", role: "foundation" },
      { id: "plant-sh-2", typeId: "civil-shrub-mass", x: 50, y: -10, z: -130, mark: "IG-2", bot: "Ilex glabra", com: "Inkberry Holly", cat: "shrub", cal: 0, ht: 2.5, spr: 3, qty: 6, cont: "#3 Cont.", role: "foundation" },
      { id: "plant-sh-3", typeId: "civil-shrub-mass", x: 26, y: -20, z: -130, mark: "IG-3", bot: "Ilex glabra", com: "Inkberry Holly", cat: "shrub", cal: 0, ht: 2.5, spr: 3, qty: 6, cont: "#3 Cont.", role: "interior_parking" },
    ] as const).flatMap((pl): Command[] => [
      { type: "place_part", partId: pl.id, typeId: pl.typeId, levelId: "L1", discipline: "civil", position: pt(pl.x * FT, pl.y * FT), offsetMm: pl.z, rotationDeg: 0, mark: pl.mark,
        values: { plant_height: pl.ht * FT, canopy_width: pl.spr * FT, ...(pl.cal > 0 ? { trunk_caliper: pl.cal * 25.4 } : {}) } },
      { type: "set_element_class", elementIds: [pl.id], classId: SITE_LAYOUT_CLASS.plant },
      {
        type: "set_element_values",
        elementIds: [pl.id],
        values: {
          [SITE_LAYOUT_PARAM.botanicalName]: pl.bot,
          [SITE_LAYOUT_PARAM.commonName]: pl.com,
          [SITE_LAYOUT_PARAM.plantCategory]: pl.cat,
          ...(pl.cal > 0 ? { [SITE_LAYOUT_PARAM.plantCaliperIn]: pl.cal } : {}),
          [SITE_LAYOUT_PARAM.plantHeightFt]: pl.ht,
          [SITE_LAYOUT_PARAM.plantSpreadFt]: pl.spr,
          [SITE_LAYOUT_PARAM.plantQuantity]: pl.qty,
          [SITE_LAYOUT_PARAM.plantContainer]: pl.cont,
          [SITE_LAYOUT_PARAM.landscapeRole]: pl.role,
        },
      },
    ]),

    // Fire Apparatus Swept-Path Centerline (along 24' West Fire Lane & North Turnout)
    {
      type: CREATE_FEATURE_LINE,
      id: "fl-swept-fire",
      name: "Fire Apparatus Access Route (40' Ladder Truck)",
      role: "swept_path",
      closed: false,
      levelId: "L1",
      vertices: [
        { xMm: Math.round(-24 * FT), yMm: Math.round(0 * FT), elevationMm: 0 },
        { xMm: Math.round(-24 * FT), yMm: Math.round(16 * FT), elevationMm: 0 },
        { xMm: Math.round(-24 * FT), yMm: Math.round(32 * FT), elevationMm: 0 },
      ],
    } as unknown as Command,

    // Exterior Full-Cutoff LED Site Lighting Poles & Entry Bollards (BUG U0 Dark-Sky Compliant, ≤ 0.50 fc at PL)
    // Placed at offsetMm: 0 so poles & bollards sit solidly on the site paving/islands (18' / 3.5' height is in part geometry!).
    ...([
      { id: "ext-lp-1", typeId: "elec-site-pole-20ft-led", x: -12, y: -11, z: -130, rot: 270, mark: "LP-1", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-2", typeId: "elec-site-pole-20ft-led", x: 24, y: -11, z: -130, rot: 270, mark: "LP-2", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-3", typeId: "elec-site-pole-20ft-led", x: 56, y: -11, z: -130, rot: 270, mark: "LP-3", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-4", typeId: "elec-site-pole-20ft-led", x: 65, y: 12, z: -130, rot: 0, mark: "LP-4", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-5", typeId: "elec-site-pole-20ft-led", x: -18, y: 12, z: -130, rot: 180, mark: "LP-5", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-6", typeId: "elec-site-pole-20ft-led", x: 65, y: 36, z: -130, rot: 0, mark: "LP-6", profile: "site_area_pole_type5_led" },
      { id: "ext-lp-7", typeId: "elec-site-pole-20ft-led", x: -18, y: 36, z: -130, rot: 180, mark: "LP-7", profile: "site_area_pole_type5_led" },
      { id: "ext-bl-1", typeId: "elec-site-bollard-led", x: 22, y: -4, z: -25, rot: 0, mark: "BL-1", profile: "exterior_wall_pack_led" },
      { id: "ext-bl-2", typeId: "elec-site-bollard-led", x: 44, y: -4, z: -25, rot: 0, mark: "BL-2", profile: "exterior_wall_pack_led" },
    ] as const).flatMap((lum): Command[] => [
      {
        type: "place_part",
        partId: lum.id,
        typeId: lum.typeId,
        levelId: "L1",
        discipline: "electrical",
        position: pt(lum.x * FT, lum.y * FT),
        offsetMm: lum.z,
        rotationDeg: lum.rot,
        mark: lum.mark,
        values: {
          "electrical.photometric_profile": lum.profile,
          "electrical.exterior_luminaire": true,
        },
      },
    ]),
  ]);

  // Dedicated per-sheet civil/site visibility filters so each deliverable shows ONLY what belongs on that sheet!
  const CIVIL_BASE_HIDE_BUILDING_INTERIOR = {
    ...CIVIL_GRADING_SITE_HIDE,
    rooms: { visible: false },
    doors_windows: { visible: false },
    opening_tags: { visible: false },
    tags: { visible: false },
    "mep.plumbing_fixture": { visible: false },
    "mep.plumbing_equipment": { visible: false },
    "mep.mechanical_equipment": { visible: false },
    "mep.electrical_equipment": { visible: false },
    "electrical.receptacle": { visible: false },
    "electrical.lighting_control": { visible: false },
    "service:civil.storm": { visible: false },
    [CIVIL_CLASS.stormPipe]: { visible: false },
    [CIVIL_CLASS.manhole]: { visible: false },
    [CIVIL_CLASS.stormInlet]: { visible: false },
    [CIVIL_CLASS.outfall]: { visible: false },
  } as const;

  const CIVIL_C100_SITE_PLAN_HIDE = {
    ...CIVIL_BASE_HIDE_BUILDING_INTERIOR,
    [CIVIL_CLASS.gradingSurface]: { visible: false },
    [SITE_LAYOUT_CLASS.escConstructionEntrance]: { visible: false },
    [SITE_LAYOUT_CLASS.escInletProtection]: { visible: false },
    [SITE_LAYOUT_CLASS.plant]: { visible: false },
    [SITE_LAYOUT_CLASS.adaCurbRamp]: { visible: true },
    [SITE_LAYOUT_CLASS.bollard]: { visible: true },
    [SITE_LAYOUT_CLASS.dumpsterEnclosure]: { visible: true },
    lighting_fixtures: { visible: false },
  } as const;

  const CIVIL_C103_ESC_HIDE = {
    ...CIVIL_BASE_HIDE_BUILDING_INTERIOR,
    [CIVIL_CLASS.stormInlet]: { visible: true },
    [CIVIL_CLASS.manhole]: { visible: true },
    [CIVIL_CLASS.outfall]: { visible: true },
    [SITE_LAYOUT_CLASS.escConstructionEntrance]: { visible: true },
    [SITE_LAYOUT_CLASS.escInletProtection]: { visible: true },
    [SITE_LAYOUT_CLASS.plant]: { visible: false },
    [SITE_LAYOUT_CLASS.dumpsterEnclosure]: { visible: false },
    [SITE_LAYOUT_CLASS.bollard]: { visible: false },
    [SITE_LAYOUT_CLASS.adaCurbRamp]: { visible: false },
    lighting_fixtures: { visible: false },
  } as const;

  const CIVIL_C104_LANDSCAPE_HIDE = {
    ...CIVIL_BASE_HIDE_BUILDING_INTERIOR,
    [CIVIL_CLASS.gradingSurface]: { visible: false },
    [SITE_LAYOUT_CLASS.escConstructionEntrance]: { visible: false },
    [SITE_LAYOUT_CLASS.escInletProtection]: { visible: false },
    [SITE_LAYOUT_CLASS.plant]: { visible: true },
    lighting_fixtures: { visible: false },
  } as const;

  const ELEC_C105_SITE_PHOTOMETRICS_HIDE = {
    ...CIVIL_BASE_HIDE_BUILDING_INTERIOR,
    [CIVIL_CLASS.gradingSurface]: { visible: false },
    [SITE_LAYOUT_CLASS.escConstructionEntrance]: { visible: false },
    [SITE_LAYOUT_CLASS.escInletProtection]: { visible: false },
    [SITE_LAYOUT_CLASS.plant]: { visible: false },
    lighting_fixtures: { visible: true },
  } as const;

  m = runCmds(m, [
    // Sheet C-100: Unified Two-Building Campus Site Plan, Zoning Compliance, Parking/ADA §208.2 & Easements
    {
      type: "create_view",
      viewId: "view-civil-site-plan",
      name: "Site Plan — Unified Campus Zoning, Parking & Easements",
      viewType: "floor_plan",
      crop: { min: pt(-52 * FT, -44 * FT), max: pt(264 * FT, 112 * FT) },
      props: {
        level: "Level 1",
        discipline: "civil",
        scale: 240,
        visualStyle: "wireframe",
        phaseId: "phase-new",
        phaseFilterId: "pf-complete",
        viewBottomMm: Math.round(-6 * FT),
        viewDepthMm: 0,
        categoryOverrides: CIVIL_C100_SITE_PLAN_HIDE,
        civilSite: {
          mode: "site_plan",
          maskBuildingInterior: true,
          showParkingStriping: true,
          showMetesAndBounds: true,
          showSweptPath: true,
          showLegend: true,
        },
      },
    },
    { type: "create_view", viewId: "view-sched-civil-easements", name: "Site Easement Schedule", viewType: "schedule", props: { discipline: "civil", scheduleV2: SITE_EASEMENT_SCHEDULE } },
    { type: "create_view", viewId: "view-sched-civil-parking", name: "Parking Bay Summary Schedule", viewType: "schedule", props: { discipline: "civil", scheduleV2: SITE_PARKING_BAY_SCHEDULE } },
    {
      type: "create_view",
      viewId: "view-sched-civil-site-stats",
      name: "Site Statistics & Zoning Compliance Summary",
      viewType: "schedule",
      props: {
        discipline: "civil",
        formSchedule: { kind: "civil_site_statistics", template: builtinFormTemplate("civil_site_statistics") },
      },
    },
    { type: "create_sheet", sheetId: "sheet-c100", number: "C-100", name: "SITE PLAN & ZONING COMPLIANCE", discipline: "civil", group: "Civil", sortOrder: 49 },
    { type: "place_viewport", viewportId: "vp-civil-site-plan", sheetId: "sheet-c100", viewId: "view-civil-site-plan", center: { x: 255, y: 235 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-parking", sheetId: "sheet-c100", viewId: "view-sched-civil-parking", center: { x: 650, y: 120 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-easements", sheetId: "sheet-c100", viewId: "view-sched-civil-easements", center: { x: 650, y: 245 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-site-stats", sheetId: "sheet-c100", viewId: "view-sched-civil-site-stats", center: { x: 650, y: 420 } },

    // Sheet C-103: Phased Erosion & Sediment Control (E&SC) Plan — driven by real kernel phases (Phase 1 vs Phase 2)
    {
      type: "create_view",
      viewId: "view-civil-esc",
      name: "E&SC Plan — Phase 1 (Clearing & Grading)",
      viewType: "floor_plan",
      crop: { min: pt(-52 * FT, -44 * FT), max: pt(264 * FT, 112 * FT) },
      props: {
        level: "Level 1",
        discipline: "civil",
        scale: 240,
        visualStyle: "wireframe",
        phaseId: "phase-esc-1",
        phaseFilterId: "pf-all",
        viewBottomMm: Math.round(-6 * FT),
        viewDepthMm: 0,
        categoryOverrides: CIVIL_C103_ESC_HIDE,
        civilSite: {
          mode: "esc",
          maskBuildingInterior: true,
          escStageId: "esc-stage-1",
          showLegend: true,
        },
      },
    },
    {
      type: "create_view",
      viewId: "view-civil-esc-p2",
      name: "E&SC Plan — Phase 2 (Stabilization)",
      viewType: "floor_plan",
      crop: { min: pt(-52 * FT, -44 * FT), max: pt(264 * FT, 112 * FT) },
      props: {
        level: "Level 1",
        discipline: "civil",
        scale: 360,
        visualStyle: "wireframe",
        phaseId: "phase-esc-2",
        phaseFilterId: "pf-complete",
        viewBottomMm: Math.round(-6 * FT),
        viewDepthMm: 0,
        categoryOverrides: CIVIL_C103_ESC_HIDE,
        civilSite: {
          mode: "esc",
          maskBuildingInterior: true,
          escStageId: "esc-stage-2",
          showLegend: false,
        },
      },
    },
    {
      type: "create_view",
      viewId: "view-sched-civil-esc",
      name: "Phased E&SC Quantity Takeoff",
      viewType: "schedule",
      props: {
        discipline: "civil",
        formSchedule: { kind: "civil_esc_takeoff", template: builtinFormTemplate("civil_esc_takeoff") },
      },
    },
    { type: "create_sheet", sheetId: "sheet-c103", number: "C-103", name: "EROSION & SEDIMENT CONTROL PLAN", discipline: "civil", group: "Civil", sortOrder: 52 },
    { type: "place_viewport", viewportId: "vp-civil-esc", sheetId: "sheet-c103", viewId: "view-civil-esc", center: { x: 255, y: 245 } },
    { type: "place_viewport", viewportId: "vp-civil-esc-p2", sheetId: "sheet-c103", viewId: "view-civil-esc-p2", center: { x: 648, y: 155 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-esc", sheetId: "sheet-c103", viewId: "view-sched-civil-esc", center: { x: 648, y: 385 } },
    {
      type: "create_text_note", itemId: "note-c103-playback", ownerId: "sheet-c103", at: { x: 45, y: 440 }, width: 350, textSize: 3,
      paragraphs: [
        { runs: [{ text: "4D PLAYBACK   |   Manage > Groups & phases > Play 4D schedule. Select Follow linked phases.", bold: true }] },
        { runs: [{ text: "Compare clearing on 2026-04-01 with stabilization on 2026-06-20. Halftone shows planned work in progress." }] },
        { runs: [{ text: "Run play-4d-schedule to inspect both stages. Playback leaves the drawing and site progress unchanged." }] },
      ],
    },

    // Sheet C-104: Dedicated Unified Campus Site Landscape Plan
    {
      type: "create_view",
      viewId: "view-civil-landscape",
      name: "Site Landscape & Buffer Planting Plan (Unified Campus)",
      viewType: "floor_plan",
      crop: { min: pt(-52 * FT, -44 * FT), max: pt(264 * FT, 112 * FT) },
      props: {
        level: "Level 1",
        discipline: "civil",
        scale: 240,
        visualStyle: "wireframe",
        phaseId: "phase-new",
        phaseFilterId: "pf-complete",
        viewBottomMm: Math.round(-6 * FT),
        viewDepthMm: 0,
        categoryOverrides: CIVIL_C104_LANDSCAPE_HIDE,
        civilSite: {
          mode: "landscaping",
          maskBuildingInterior: true,
          showLegend: true,
        },
      },
    },
    { type: "create_view", viewId: "view-sched-civil-plants", name: "Plant Schedule", viewType: "schedule", props: { discipline: "civil", scheduleV2: SITE_PLANT_SCHEDULE } },
    {
      type: "create_view",
      viewId: "view-sched-civil-landscape",
      name: "Landscape & Buffer Compliance Summary",
      viewType: "schedule",
      props: {
        discipline: "civil",
        formSchedule: { kind: "civil_landscape_compliance", template: builtinFormTemplate("civil_landscape_compliance") },
      },
    },
    { type: "create_sheet", sheetId: "sheet-c104", number: "C-104", name: "SITE LANDSCAPE PLAN", discipline: "civil", group: "Civil", sortOrder: 53 },
    { type: "place_viewport", viewportId: "vp-civil-landscape", sheetId: "sheet-c104", viewId: "view-civil-landscape", center: { x: 255, y: 245 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-plants", sheetId: "sheet-c104", viewId: "view-sched-civil-plants", center: { x: 648, y: 165 } },
    { type: "place_viewport", viewportId: "vp-sched-civil-landscape", sheetId: "sheet-c104", viewId: "view-sched-civil-landscape", center: { x: 648, y: 375 } },

    // Sheet C-105: Dedicated Exterior Site Photometric Plan (halftoned civil background + live luminaire & photometric compliance tables)
    {
      type: "create_view",
      viewId: "view-civil-landscape-lighting",
      name: "Exterior Site Photometrics & Dark-Sky Plan (Unified Campus)",
      viewType: "floor_plan",
      crop: { min: pt(-52 * FT, -44 * FT), max: pt(264 * FT, 112 * FT) },
      props: {
        level: "Level 1",
        discipline: "civil",
        scale: 240,
        visualStyle: "wireframe",
        phaseId: "phase-new",
        phaseFilterId: "pf-complete",
        viewBottomMm: Math.round(-6 * FT),
        viewDepthMm: 0,
        categoryOverrides: ELEC_C105_SITE_PHOTOMETRICS_HIDE,
        civilSite: {
          mode: "photometrics",
          maskBuildingInterior: true,
          showLegend: false,
        },
        photometrics: {
          photometricsMode: "site",
          showContours: true,
          showGridValues: true,
          showFailingHighlights: true,
          gridSpacingFt: 6, // Match the sample points in the live C-105 summary.
          contourLevels: [0.5, 1.0, 2.0, 4.0],
        },
      },
    },
    {
      type: "create_view",
      viewId: "view-sched-exterior-luminaires",
      name: "Exterior Site Luminaire Schedule",
      viewType: "schedule",
      props: {
        discipline: "electrical",
        formSchedule: { kind: "exterior_luminaire_schedule", template: builtinFormTemplate("exterior_luminaire_schedule") },
      },
    },
    {
      type: "create_view",
      viewId: "view-sched-exterior-photometrics",
      name: "Exterior Site Photometrics Summary",
      viewType: "schedule",
      props: {
        discipline: "electrical",
        formSchedule: { kind: "exterior_photometrics_summary", template: builtinFormTemplate("exterior_photometrics_summary") },
      },
    },
    { type: "create_sheet", sheetId: "sheet-c105", number: "C-105", name: "EXTERIOR SITE PHOTOMETRIC PLAN", discipline: "civil", group: "Civil", sortOrder: 54 },
    { type: "place_viewport", viewportId: "vp-civil-landscape-lighting", sheetId: "sheet-c105", viewId: "view-civil-landscape-lighting", center: { x: 255, y: 245 } },
    { type: "place_viewport", viewportId: "vp-sched-exterior-luminaires", sheetId: "sheet-c105", viewId: "view-sched-exterior-luminaires", center: { x: 648, y: 155 } },
    { type: "place_viewport", viewportId: "vp-sched-exterior-photometrics", sheetId: "sheet-c105", viewId: "view-sched-exterior-photometrics", center: { x: 648, y: 375 } },
  ]);

  // =========================================================================
  // 9. AGENT PROVENANCE STORYBOOK, LINKED DETAIL STALENESS & STRICT GOVERNANCE
  // =========================================================================
  // Record realistic engineering determinations (public rationale + private internal QA notes + superseded history)
  // and stamp all 4 P-501 details reviewed before performing one intentional post-review edit on ET-1 so
  // `view-detail-wh-assembly` surfaces an immediate live Stale badge while the other 3 details stay fresh.
  // Synthetic review only. The original author PDF is checked separately by the local plot receipt command.
  m = runCmds(m, [
    { type: "create_sheet", sheetId: "sheet-g024-plot", number: "G-024", name: "EXTERNAL PLOT RECEIPT",
      discipline: "general", group: "Coordination", sortOrder: 810, titleBlock: "ansi_b_mutinybim",
      // #716: six title fields and three issues on ANSI B. The rows close up so all six print; on paper too short even
      // for that, the block says "+n FIELDS NOT SHOWN" and the title-field-not-printing check names them.
      fields: { client: "Synthetic Client Ltd", address: "1 Example Street", drawn_by: "AB", checked_by: "CD", date: "2026-12-09", status: "FOR REVIEW" },
      revisions: [
        { number: "1", date: "2026-11-02", description: "Plot receipt draft" },
        { number: "2", date: "2026-11-16", description: "Scale check added" },
        { number: "3", date: "2026-12-01", description: "Metadata checklist" },
      ] },
    { type: "add_drawing_item", itemId: "g024-frame", ownerId: "sheet-g024-plot", shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 230 }] },
    { type: "add_drawing_item", itemId: "g024-hdr-rule", ownerId: "sheet-g024-plot", shape: "line", points: [{ x: 20, y: 40 }, { x: 336, y: 40 }] },
    { type: "create_text_note", itemId: "note-g024-plot", ownerId: "sheet-g024-plot", at: { x: 28, y: 26 }, width: 300, textSize: 3.9,
      paragraphs: [
        { runs: [{ text: "AUTHOR PDF REVIEW  •  THIS SHEET IS NOT AN AUTHOR PLOT", bold: true }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "RECEIVED PLOT SCALE & METADATA CHECKLIST", bold: true }] },
        { runs: [{ text: "Run print-proof on a demo copy. Compare scene hashes with documents.pageRevisionSet and verify the issued files separately." }] },
        { runs: [{ text: "• Compare the received page itself: A1 is 841 × 594 mm in landscape. A paper that opens is not necessarily to scale." }] },
        { runs: [{ text: "• At 1:100 the 10 m control interval is 100 mm on paper. A 90 mm interval needs review even when the page is A1." }] },
        { runs: [{ text: "• Check sheet number, title and revision in the selected title block. Pin the original PDF bytes and keep the result separate from native sheet receipts." }] },
        { runs: [{ text: "• Use the external-plot-review script for the supplied measurements demo. The local plot-receipt command reads the actual author PDF." }] },
      ],
    },
  ]);

  // A synthetic worksheet, kept separate from the building's own exit design.
  const exitMm = (value: number) => measure("length", value, "mm");
  const exitReading = (value: number, verified: boolean) => ({ value: exitMm(value), verified, source: "Synthetic field log S-69" });
  const exitReview = evaluateExitWidth({
    criteria: {
      source: "Station 0 synthetic worksheet W-69", maxCreditShare: 0.5,
      maxRise: exitMm(175), minRun: exitMm(270), qualifyingStairPerPerson: exitMm(7),
      otherStairPerPerson: exitMm(9), levelPerPerson: exitMm(5.5),
    },
    exits: ["A", "B"].map((id) => ({
      id, kind: "stair", minimum: exitMm(1050), rise: exitReading(170, id === "A"),
      run: exitReading(300, true), clearWidth: exitReading(1130, true),
    })),
    scenarios: [{ name: "Day", occupants: 160, assigned: { A: 80, B: 80 } }],
  });
  const dayScenario = exitReview.scenarios.find((scenario) => scenario.name === "Day");
  if (!dayScenario) throw new Error("showcase: missing Day scenario for the exit width exercise");
  const exitRows = dayScenario.rows.map((row) => {
    const details = row.demand && row.credited && row.perPerson
      ? `${measureIn(row.perPerson, "mm")} mm/person needs ${measureIn(row.demand, "mm")} mm, credited ${measureIn(row.credited, "mm")} mm. ${row.message}`
      : row.message;
    return { runs: [{ text: `Stair ${row.id} (${row.assigned} people) — ${details}` }] };
  });
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-g024-exit-width", ownerId: "sheet-g024-plot", at: { x: 28, y: 145 }, width: 290, textSize: 3.9,
    paragraphs: [
      { runs: [{ text: "STATION 0 • EXIT WIDTH EXERCISE", bold: true }] },
      { runs: [{ text: exitReview.source + ". Each stair can credit at most half the demand. Stair B has an unverified riser." }] },
      ...exitRows,
      { runs: [{ text: "Run the exit-width example for both occupant scenarios. " + exitReview.review }] },
    ],
  }]);

  m = runCmds(m, [
    { type: "create_sheet", sheetId: "sheet-g023-audience", number: "G-023", name: "ISSUE AUDIENCE PREFLIGHT",
      discipline: "general", group: "Coordination", sortOrder: 811, titleBlock: "ansi_b_mutinybim" },
    { type: "add_drawing_item", itemId: "g023-frame", ownerId: "sheet-g023-audience", shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 230 }] },
    { type: "add_drawing_item", itemId: "g023-hdr-rule", ownerId: "sheet-g023-audience", shape: "line", points: [{ x: 20, y: 40 }, { x: 336, y: 40 }] },
    { type: "create_text_note", itemId: "note-g023-duplicates", ownerId: "sheet-g023-audience",
      at: { x: 28, y: 145 }, width: 295, textSize: 3.9, paragraphs: [
        { runs: [{ text: "MODEL COORDINATION  /  DUPLICATE REVIEW", bold: true }] },
        { runs: [{ text: "The south asphalt slab overlaps the east and west mulch islands in plan. Check the intended paving limits before counting materials. An overlap alone does not prove a duplicate." }] },
        { runs: [{ text: "Hot water pipes dhw-main-s5 and dhw-riser-s1 run within 150 mm of each other for 396 mm. Verify both runs before counting them." }] },
        { runs: [{ text: "Run the duplicate-review example to compare overlapping and separated placements." }] },
      ] },
    { type: "create_text_note", itemId: "note-g023-audience", ownerId: "sheet-g023-audience", at: { x: 28, y: 26 }, width: 300, textSize: 3.9,
      paragraphs: [
        { runs: [{ text: "SYNTHETIC SUBMISSION PREFLIGHT  •  DO NOT ISSUE", bold: true }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "ASSISTANT SELECTION REVIEW", bold: true }] },
        { runs: [{ text: "Select a wall in plan and choose Ask assistant about selection. Check the project, model, branch, revision, view and IDs." }] },
        { runs: [{ text: "Run assistant-selection with the draft receipt to list only selected IDs. Attach a fresh selection after switching projects." }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "AUDIENCE PRIVACY & ARTIFACT SCAN FINDINGS (LOCATIONS ONLY)", bold: true }] },
        { runs: [{ text: "• Review original output files. A finding names its location without copying sensitive text into the report." }] },
        { runs: [{ text: "• PDF page 2, text line 4: internal note. Worksheet 3 cell C9: old supplier code. Worksheet 3: hidden worksheet." }] },
        { runs: [{ text: "• Do not stage if anything is unresolved. A local receipt ties the selected audience and check to those exact output bytes." }] },
        { runs: [{ text: "• Run the audience-issue-review script for the supplied observations or the local audience-preflight command on original files." }] },
      ],
    },
  ]);

  // #1063: Custom graphic TitleBlockDefinition wired onto G-025 (ANSI B right-edge strip) combining
  // composable vector graphic slots (rects, lines, polygon accent badge, {field} bindings) with
  // standard revisions and sheet_data slots so reviewed identifiers print with zero value mismatches.
  const g025GraphicTitleBlockRow = titleBlockRowSchema.parse({
    id: "showcase:title_block:ansi_b_graphic",
    revision: 1,
    name: "MutinyBIM Graphic ANSI B",
    definition: {
      schema: 1,
      paperName: "ANSI B",
      paperMm: { x: 17 * 25.4, y: 11 * 25.4 },
      marginsMm: { top: 10, right: 10, bottom: 10, left: 12.7 },
      orientation: "right",
      stripWidthMm: 76,
      colors: { ink: "#1C1E1B", label: "#5B6157", accent: "#9DB01C", tint: "#F4F7E1" },
      fonts: {
        display: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
        displayBold: { family: "Liberation Sans", weight: 700, file: "/mutinybim/fonts/LiberationSans-Bold.ttf", capHeight: 0.716 },
        body: { family: "Liberation Sans", weight: 400, file: "/mutinybim/fonts/LiberationSans-Regular.ttf", capHeight: 0.716 },
      },
      lines: { borderMm: 0.7, dividerMm: 0.35, ruleMm: 0.18, accentRuleMm: 0.55 },
      slots: [
        {
          kind: "graphic",
          heightMm: 62,
          label: "Graphic cover banner",
          rects: [
            { x: 0, y: 0, width: 76, height: 12, fill: "#F4F7E1" },
            { x: 4, y: 17, width: 68, height: 41, stroke: "#1C1E1B", weightMm: 0.25 },
          ],
          polygons: [
            {
              points: [
                { x: 4, y: 2.5 },
                { x: 11, y: 2.5 },
                { x: 7.5, y: 9.5 },
              ],
              fill: "#9DB01C",
              stroke: "#1C1E1B",
              weightMm: 0.25,
            },
          ],
          lines: [
            { x1: 4, y1: 12, x2: 72, y2: 12, weightMm: 0.55, color: "#9DB01C" },
            { x1: 6, y1: 37, x2: 70, y2: 37, weightMm: 0.18, dashed: true, color: "#5B6157" },
          ],
          texts: [
            { text: "GRAPHIC COVER", x: 14, y: 8.5, capMm: 2.8, font: "displayBold", color: "#1C1E1B", maxWidthMm: 58 },
            { text: "PROJECT", x: 6, y: 22.5, capMm: 1.8, font: "body", color: "#5B6157" },
            { field: "project_name", x: 6, y: 31, capMm: 2.8, font: "displayBold", uppercase: true, maxWidthMm: 64 },
            { template: "STATUS: {issue_purpose}", x: 6, y: 44.5, capMm: 2.1, font: "display", color: "#1C1E1B", maxWidthMm: 64 },
            { field: "date", text: "DRAFT ISSUE", x: 6, y: 53, capMm: 2.0, font: "body", color: "#5B6157", maxWidthMm: 64 },
          ],
        },
        { kind: "revisions" },
        { kind: "sheet_data", heightMm: 30 },
        {
          kind: "graphic",
          heightMm: 50,
          label: "Graphic sheet ID badge",
          rects: [{ x: 4, y: 20, width: 68, height: 24, fill: "#F4F7E1", stroke: "#1C1E1B", weightMm: 0.45 }],
          lines: [{ x1: 4, y1: 17, x2: 72, y2: 17, weightMm: 0.25, color: "#9DB01C" }],
          texts: [
            { text: "SHEET TITLE", x: 4, y: 6, capMm: 1.8, font: "body", color: "#5B6157" },
            { field: "sheet_title", x: 4, y: 13.5, capMm: 2.7, font: "display", uppercase: true, maxWidthMm: 68 },
            { template: "{sheet_number}", x: 38, y: 37, capMm: 10.5, anchor: "middle", font: "displayBold", color: "#1C1E1B", maxWidthMm: 60 },
          ],
        },
      ],
    },
  });

  m = runCmds(m, [
    { type: "create_sheet", sheetId: "sheet-g025-title", number: "G-025", name: "COVER AND DRAWING INDEX",
      discipline: "general", group: "Coordination", sortOrder: 812, titleBlock: "ansi_b_mutinybim",
      titleBlockRow: g025GraphicTitleBlockRow,
      fields: { project_name: "Synthetic title review", project_number: "P-SYN-025", contract_number: "AG-SYN-462" } },
    { type: "add_drawing_item", itemId: "g025-frame", ownerId: "sheet-g025-title", shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 250 }] },
    { type: "add_drawing_item", itemId: "g025-hdr-rule", ownerId: "sheet-g025-title", shape: "line", points: [{ x: 20, y: 37 }, { x: 336, y: 37 }] },
    { type: "create_text_note", itemId: "note-g025-title", ownerId: "sheet-g025-title", at: { x: 28, y: 26 }, width: 300, textSize: 3.9,
      paragraphs: [
        { runs: [{ text: "SYNTHETIC COVER AND DRAWING INDEX  •  NOT ISSUED", bold: true }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "REVIEWED TITLE BLOCK METADATA SEPARATION", bold: true }] },
        { runs: [{ text: "• The native title block shows the project identifier (P-SYN-025) and contract identifier (AG-SYN-462) under separate labels." }] },
        { runs: [{ text: "• An administrative cover can have an explicit blank engineer field. That does not assign a person or verify a seal." }] },
        { runs: [{ text: "• Review the original received or stamped PDF against selected value cells. Leave the original unchanged if a value needs review." }] },
        { runs: [{ text: "• Try the reviewed-title-block script. It stages only the three typed metadata values on the draft cover." }] },
      ],
    },
  ]);

  // Keep y=189 free for verify-saved-edit directly below its instructions.
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-g025-script-reads", ownerId: "sheet-g025-title", at: { x: 28, y: 154.5 }, width: 290, textSize: 3.4,
    paragraphs: [
      { runs: [{ text: "CHECK A SAVED SCRIPT EDIT", bold: true }] },
      { runs: [{ text: "Run verify-saved-edit on a disposable copy. Preview one draft note or set largeEdit to true for 60 notes. After approval, compare revisions and reopen G-025. Check all 60 numbers if the agent could only verify part of the edit." }] },
      { runs: [{ text: "If code creates an ID already in the model, the check leaves the model unchanged. Read that ID before you reuse, edit or replace it. Run refusal-repair-hints or follow-next-step to see the next call and the revision it read." }] },
    ],
  }]);
  m = runCmds(m, [{
    type: "record_determination", determinationId: "det-station-0-sprinklered",
    ...sprinkleredDecision({
      sprinklered: true, state: "specified", source: "Station 0 specification FP-01",
      decidedBy: "Showcase Seed", reasoning: "The design calls for sprinklers. Field evidence is pending.",
    }),
    confidence: "medium",
  }]);
  const sprinklerReview = sprinkleredEvidence(m, ["Area review assumption", "Egress review assumption"]);
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-g025-sprinklered", ownerId: "sheet-g025-title", at: { x: 28, y: 91.5 }, width: 290, textSize: 3.4,
    paragraphs: [
      { runs: [{ text: "STATION 0 CODE REVIEW • DESIGN ASSUMPTIONS", bold: true }] },
      ...sprinklerReview.notes.map((note) => ({ runs: [{ text: note.printed }] })),
      { runs: [{ text: "Source — " + sprinklerReview.source + ". Field evidence is pending." }] },
    ],
  }]);
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-g025-which-changed", ownerId: "sheet-g025-title", at: { x: 28, y: 120 }, width: 290, textSize: 3.4,
    paragraphs: [
      { runs: [{ text: "WHICH ADDED ELEMENTS CHANGED A RESULT", bold: true }] },
      ...landingLightingStudy().map(text => ({ runs: [{ text }] })),
    ],
  }]);
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-g025-sheet-values", ownerId: "sheet-g025-title", at: { x: 28, y: 201 }, width: 290, textSize: 3.9,
    paragraphs: [
      { runs: [{ text: "CHECK A GENERATOR AGAINST ITS SHEETS", bold: true }] },
      { runs: [{ text: "Run sheet-values, then remove its ASSUMED comment and check again to see the typed 28 mm margin flagged." }] },
      { runs: [{ text: "Add M-999 to the @sheet-values line and check again to see an unread sheet flagged." }] },
    ],
  }]);
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-g025-ai-check", ownerId: "sheet-g025-title", at: { x: 28, y: 226.5 }, width: 290, textSize: 3.4,
    paragraphs: [
      { runs: [{ text: "CHECK AN AI SUMMARY", bold: true }] },
      { runs: [{ text: "Run ai-summary-check for the saved level names and wall count. It needs no AI service or key. Compare the Ask AI or CLI agent answer at the same revision." }] },
    ],
  }]);
  const reviewedAtRev = m.revision;
  m = runCmds(m, [
    {
      type: "record_determination",
      determinationId: "det-rpz-selection",
      subject: { kind: "element", id: "rpz-1" },
      key: "backflow_protection",
      value: "ASSE 1013 RPZ (Watts 009M2-QT, 2\")",
      reasoning: "High-hazard commercial service protection per IPC 608.15.2 with full-size air-gap funnel piped indirectly to floor drain.",
      publicNote: "High-hazard commercial service protection per IPC 608.15.2 with full-size air-gap funnel piped indirectly to floor drain.",
      privateNote: "Internal QA: Owner hydrant flow test allows 12 psi RPZ loss margin; verify local utility test-cock tagging prior to final CO.",
      decidedBy: "MutinyBIM Plumbing Agent",
      decidedAt: "2026-11-26T14:15:00Z",
      confidence: "high",
    },
    {
      type: "record_determination",
      determinationId: "det-dhwr-basis",
      subject: { kind: "element", id: "rp-1" },
      key: "dhwr_recirculation_basis",
      value: "2 GPM @ 12 ft HD (Inline Bronze RP-1)",
      reasoning: "Inline bronze circulator RP-1 mounted beside WH-1 sized for 10°F loop ΔT on insulated 3/4\" Type L copper DHWR return per IECC C404.4.",
      publicNote: "Inline bronze circulator RP-1 mounted beside WH-1 sized for 10°F loop ΔT on insulated 3/4\" Type L copper DHWR return per IECC C404.4.",
      decidedBy: "MutinyBIM Plumbing Agent",
      decidedAt: "2026-11-26T14:32:00Z",
      confidence: "high",
    },
    {
      type: "record_determination",
      determinationId: "det-gas-pressure-v1",
      subject: { kind: "element", id: "sys-gas" },
      key: "gas_pressure_architecture",
      value: "7 in. w.c. single-stage distribution",
      reasoning: "Initial single-stage 7 in. w.c. concept from exterior meter GM-1.",
      publicNote: "Initial single-stage 7 in. w.c. concept from exterior meter GM-1.",
      decidedBy: "MutinyBIM Plumbing Agent",
      decidedAt: "2026-11-26T11:05:00Z",
      confidence: "medium",
    },
    {
      type: "supersede_determination",
      determinationId: "det-gas-pressure-v1",
      newDeterminationId: "det-gas-pressure-v2",
      value: "Hybrid 2 PSI Main (GR-SVC 25→2 PSI) → 7 in. w.c. Interior Line Regulator (GR-1)",
      reasoning: "Upgraded to 2 psi medium-pressure main from utility regulator GR-SVC (25 psi → 2 psi) to interior line regulator GR-1 (2 psi → 7\" w.c.), keeping main at 1-1/4\" Sch 40 black steel per IFGC 402.4.",
      publicNote: "Hybrid 2 psi medium-pressure main from utility service regulator GR-SVC (25 psi → 2 psi at GM-1) to interior line regulator GR-1 (2 psi → 7\" w.c.) keeps trunk at 1-1/4\" Sch 40 black steel per IFGC 402.4.",
      privateNote: "Internal QA: Gas utility confirmed 25 psig street main & utility-furnished service regulator GR-SVC; preserve 2 PSI piping label note on P-001.",
      decidedBy: "K. Engineer, PE",
      decidedAt: "2026-11-27T09:10:00Z",
      confidence: "high",
    },
    // Mark all 4 P-501 details reviewed at `reviewedAtRev`, then perform a post-review edit on `et-1`
    // (stamped with `authoredRev`) so `view-detail-wh-assembly` surfaces an immediate live Stale badge while RPZ/FCO/VTR stay fresh!
    { type: "set_view_properties", viewId: "view-detail-wh-assembly", props: { lastReviewedRevision: reviewedAtRev } },
    { type: "set_view_properties", viewId: "view-detail-rpz", props: { lastReviewedRevision: reviewedAtRev } },
    { type: "set_view_properties", viewId: "view-detail-fco", props: { lastReviewedRevision: reviewedAtRev } },
    { type: "set_view_properties", viewId: "view-detail-vtr", props: { lastReviewedRevision: reviewedAtRev } },
    { type: "set_parameters", id: "et-1", scope: "instance", values: { room: "MEP / Electrical 101 (Precharge 65 psi Verified)" } },
    ...publicationMetadataShowcaseCommands(m),
    ...showcaseProjectTemplatePlate(),
    ...showcaseIntakeBriefs(),
    ...audienceDatesShowcaseCommands(),
    ...showcaseDataHall(),
  ]);

  // Assign Building B Data Hall MEP segments to Phase 2B stage, then derive Campus 4D / 5D / BEP sheets
  // from the live Showcase model state, and finally enable strict provenance governance out of the box.
  m = runCmds(m, assignDataHallMepStageCommands(m));

  // =========================================================================
  // WAVE 3 — Project Operating Schedule, Shared Performance Curve, Composable
  //          Modular HVAC/Hydronic Sections, Mechanical Logical Link & Live
  //          HVAC System Schematic View (seeded after Data Hall, before strict
  //          provenance lock)
  // =========================================================================
  const wave3PartTypeSaves: Array<{ readonly typeId: string; readonly definition: PartTypeDefinition }> = [];
  const rtuTypeEl = m.elements[SHOWCASE_RTU.id];
  if (rtuTypeEl?.kind === "part_type") {
    // One list of sections: the cutaway, BA-101 and the energy model all read it.
    const rtuPath = unitAirPath({ fan: "draw_through", economizer: true, economizerHighLimitF: 70, damperActuators: "linked", relief: "barometric", heat: "gas", coolingStages: 2, connectors: { supply: "supply", return: "return" } });
    const rtuSectionData: Readonly<Record<string, Partial<PartSection>>> = {
      filter: { params: { merv: 13, cleanPdInWc: 0.08 } },
      cooling_coil: { params: { medium: "dx", stages: 2, cooling_tons: 6 } },
      heating_section: { params: { medium: "gas", heating_mbh: 97.2, input_mbh: 120 } },
      supply_fan: {
        connectorIds: ["supply"],
        params: { supply_cfm: 2000, esp_in_wc: 1.0, fan_pressure_rise_pa: 249.1 },
        curves: {
          power_fraction: {
            kind: "cubic",
            independentVar: "flow_fraction",
            dependentVar: "power_fraction",
            coefficients: [0.04, 0.16, 0.1, 0.7],
            minX: 0.2,
            maxX: 1.0,
            minY: 0.05,
            maxY: 1.1,
          },
        },
      },
    };
    wave3PartTypeSaves.push({
      typeId: SHOWCASE_RTU.id,
      definition: {
        ...rtuTypeEl.definition,
        connectors: [...rtuTypeEl.definition.connectors, {
          id: "bas", label: "Showcase control interface", domain: "electrical", systemKind: "electrical.controls",
          flowDirection: "in", shape: "none", position: [-676, -500, 650], direction: [-1, 0, 0],
        }],
        scheduleKey: "occ_showcase_office",
        ...rtuPath,
        sections: rtuPath.sections.map((section) => ({ ...section, ...rtuSectionData[section.id] })),
      },
    });
  }
  const chillerTypeEl = m.elements["showcase:dc-chiller-air@1"];
  if (chillerTypeEl?.kind === "part_type") {
    wave3PartTypeSaves.push({
      typeId: "showcase:dc-chiller-air@1",
      definition: {
        ...chillerTypeEl.definition,
        scheduleKey: "occ_showcase_datacenter_24x7",
        curves: { eir_fplr: "chiller_eir_fplr_showcase" },
        sections: [
          { id: "evap", name: "Evaporator Barrel", role: "evaporator", order: 0, params: { cooling_tons: 250, flow_gpm: 600 } },
          { id: "comp", name: "Magnetic-Bearing Compressor", role: "compressor", order: 1, curves: { eir_fplr: "chiller_eir_fplr_showcase" } },
          { id: "cond", name: "V-Bank Condenser Coil", role: "condenser", order: 2 },
        ],
        sectionLinks: [
          { id: "ch-l1", from: { kind: "section", sectionId: "evap" }, to: { kind: "section", sectionId: "comp" }, kind: "flow" },
          { id: "ch-l2", from: { kind: "section", sectionId: "comp" }, to: { kind: "section", sectionId: "cond" }, kind: "thermal_coupling" },
        ],
        schematic: { mode: "auto" },
      },
    });
  }
  const crahTypeEl = m.elements["showcase:dc-crah-unit@1"];
  if (crahTypeEl?.kind === "part_type") {
    wave3PartTypeSaves.push({
      typeId: "showcase:dc-crah-unit@1",
      definition: {
        ...crahTypeEl.definition,
        scheduleKey: "occ_showcase_datacenter_24x7",
        sections: [
          { id: "intake", name: "Return Air Plenum", role: "intake", order: 0 },
          { id: "filter", name: "MERV-13 Filter Bank", role: "filter", order: 1, params: { merv: 13 } },
          { id: "cooling_coil", name: "Chilled Water Coil", role: "cooling_coil", order: 2, params: { medium: "chw", sensible_kw: 150 } },
          { id: "supply_fan", name: "EC Plug Fan Array", role: "fan", order: 3, params: { supply_cfm: 24000 } },
        ],
        sectionLinks: [
          { id: "crah-l1", from: { kind: "section", sectionId: "intake" }, to: { kind: "section", sectionId: "filter" }, kind: "flow" },
          { id: "crah-l2", from: { kind: "section", sectionId: "filter" }, to: { kind: "section", sectionId: "cooling_coil" }, kind: "flow" },
          { id: "crah-l3", from: { kind: "section", sectionId: "cooling_coil" }, to: { kind: "section", sectionId: "supply_fan" }, kind: "flow" },
        ],
        schematic: { mode: "auto" },
      },
    });
  }

  m = runCmds(m, [
    {
      type: "upsert_operating_schedule",
      schedule: {
        id: "occ_showcase_datacenter_24x7",
        name: "Showcase Data Center 24/7 Continuous",
        valueType: "fraction",
        description: "Continuous 24/7 mission-critical cooling plant and CRAH availability schedule.",
        minValue: 0,
        maxValue: 1,
        rules: [
          {
            dayTypes: ["all_days"],
            periods: [{ untilHour: 24, value: 1 }],
          },
        ],
      },
    },
    {
      type: "upsert_operating_schedule",
      schedule: {
        id: "occ_showcase_office",
        name: "Showcase Office HVAC Occupancy",
        valueType: "fraction",
        description: "ASHRAE 90.1 commercial office occupancy and HVAC availability schedule.",
        minValue: 0,
        maxValue: 1,
        rules: [
          {
            dayTypes: ["weekday", "summer_design_day", "winter_design_day"],
            periods: [
              { untilHour: 6, value: 0 },
              { untilHour: 8, value: 0.2 },
              { untilHour: 18, value: 1 },
              { untilHour: 21, value: 0.25 },
              { untilHour: 24, value: 0 },
            ],
          },
          {
            dayTypes: ["saturday"],
            periods: [
              { untilHour: 8, value: 0 },
              { untilHour: 14, value: 0.35 },
              { untilHour: 24, value: 0 },
            ],
          },
          {
            dayTypes: ["all_other_days"],
            periods: [{ untilHour: 24, value: 0 }],
          },
        ],
      },
    },
    {
      type: "upsert_performance_curve",
      key: "chiller_eir_fplr_showcase",
      name: "Showcase Chiller EIR-f(PLR)",
      curve: {
        kind: "quadratic",
        independentVar: "part_load_ratio",
        dependentVar: "eir_fplr",
        coefficients: [0.16, 0.34, 0.5],
        minX: 0.1,
        maxX: 1.0,
        minY: 0.15,
        maxY: 1.2,
      },
    },
    ...(wave3PartTypeSaves.length > 0
      ? [{ type: "save_part_types" as const, label: "Enrich Showcase HVAC equipment with composable sections and curves", types: wave3PartTypeSaves }]
      : []),
    ...(m.elements["dc-ch-1"] && m.elements["dc-crah-1"] && m.elements["dc-crah-2"]
      ? [
          {
            type: "create_service_link" as const,
            linkId: "mlink-ch1-chw-loop",
            adapter: "mechanical",
            sourceId: "dc-ch-1",
            sourcePort: "chw_out",
            role: "branch",
            members: [
              { elementId: "dc-crah-1", connector: "chw_in" },
              { elementId: "dc-crah-2", connector: "chw_in" },
            ],
            description: "Primary CHW Loop — CH-1 to Data Hall CRAH-1 & CRAH-2",
            design: {
              mechanical: {
                kind: "flow",
                service: "chilled_water_supply",
                flowGpm: 600,
                pipeSize: '6" Sch 40',
                label: "Primary",
              },
            },
          },
          {
            type: "create_service_link" as const,
            linkId: "mlink-ch1-chwr-loop",
            adapter: "mechanical",
            sourceId: "dc-crah-1",
            sourcePort: "chw_out",
            role: "branch",
            members: [{ elementId: "dc-ch-1", connector: "chw_in" }],
            description: "Primary CHWR Return — Data Hall 01 to CH-1",
            design: {
              mechanical: {
                kind: "return",
                service: "chilled_water_return",
                flowGpm: 600,
                pipeSize: '6" Sch 40',
                label: "Primary",
              },
            },
          },
        ]
      : []),
    ...(m.elements["dc-ch-2"] && m.elements["dc-crah-3"] && m.elements["dc-crah-4"]
      ? [
          {
            type: "create_service_link" as const,
            linkId: "mlink-ch2-chw-loop",
            adapter: "mechanical",
            sourceId: "dc-ch-2",
            sourcePort: "chw_out",
            role: "branch",
            members: [
              { elementId: "dc-crah-3", connector: "chw_in" },
              { elementId: "dc-crah-4", connector: "chw_in" },
            ],
            description: "Primary CHW Loop — CH-2 to Data Hall CRAH-3 & CRAH-4",
            design: {
              mechanical: {
                kind: "flow",
                service: "chilled_water_supply",
                flowGpm: 600,
                pipeSize: '6" Sch 40',
                label: "Primary",
              },
            },
          },
          {
            type: "create_service_link" as const,
            linkId: "mlink-ch2-chwr-loop",
            adapter: "mechanical",
            sourceId: "dc-crah-3",
            sourcePort: "chw_out",
            role: "branch",
            members: [{ elementId: "dc-ch-2", connector: "chw_in" }],
            description: "Primary CHWR Return — Data Hall 02 to CH-2",
            design: {
              mechanical: {
                kind: "return",
                service: "chilled_water_return",
                flowGpm: 600,
                pipeSize: '6" Sch 40',
                label: "Primary",
              },
            },
          },
        ]
      : []),
    ...(m.elements["dc-crah-1"] && m.elements["sp-214"]
      ? [
          {
            type: "create_zone" as const,
            zoneId: "zone-thermal-dc-hall1",
            name: "Data Hall 01 CHW Cooling Zone",
            purpose: "thermal" as const,
            spaceIds: ["sp-214"],
            servedBy: "dc-crah-1",
          },
        ]
      : []),
    ...(m.elements["dc-crah-3"] && m.elements["sp-217"]
      ? [
          {
            type: "create_zone" as const,
            zoneId: "zone-thermal-dc-hall2",
            name: "Data Hall 02 CHW Cooling Zone",
            purpose: "thermal" as const,
            spaceIds: ["sp-217"],
            servedBy: "dc-crah-3",
          },
        ]
      : []),
    // Include the actual DDC and sensor in the graph before sizing the M-202 viewport.
    ...showcaseAutomation(),
    {
      type: "create_view",
      viewId: "view-diag-hvac-system",
      name: "HVAC System Schematic",
      viewType: "detail",
      props: {
        discipline: "mechanical",
        diagram: {
          kind: "hvac_system_schematic",
          hints: {
            systemScope: "air",
            showInternalSections: true,
            showControls: true,
            // M-201 covers EF-1 and both restroom exhausts. The data hall units appear with their chillers at right.
            hidden: [...STANDALONE_AIR_SYSTEMS, "sys-ea", "dc-crah-1", "dc-crah-2", "dc-crah-3", "dc-crah-4", UNIT_SCHEMATIC_UNIT],
          },
        },
      },
    },
    // Wave 3 schematics print on their own mechanical sheet next to M-201's air schematic.
    {
      type: "create_view",
      viewId: "view-diag-chw-hydronic",
      name: "Chilled Water Hydronic Schematic",
      viewType: "detail",
      props: {
        discipline: "mechanical",
        // The M-215 demo's heat pumps feed their air handlers through mechanical line sets; they stay off the building's schematic.
        diagram: { kind: "hydronic_schematic", hints: { showInternalSections: true, showControls: true, hidden: [...PART_LEVEL_SCHEMATIC_HIDDEN, ...CONTROL_POINTS_PART_IDS, ...SEQUENCE_PART_IDS] } },
      },
    },
    { type: "create_sheet", sheetId: "sheet-m202", number: "M-202", name: "HVAC SYSTEM & CHILLED WATER SCHEMATICS", discipline: "mechanical", group: "Mechanical", sortOrder: 403 },
    { type: "place_viewport", viewportId: "vp-diag-hvac-system", sheetId: "sheet-m202", viewId: "view-diag-hvac-system", center: { x: 280, y: 280 }, titleOffsetMm: { x: 0, y: -30 } },
    { type: "place_viewport", viewportId: "vp-diag-chw-hydronic", sheetId: "sheet-m202", viewId: "view-diag-chw-hydronic", center: { x: 645, y: 315 } },
    // The campus 3D views were created before Building B existed: their crop boxes were fitted to
    // Building A only and they showed no phase, so Building B (Phase 2 new construction) never drew.
    { type: "set_view_properties", viewId: "view-3d-hero", props: { phaseId: "phase-2-data-center" } },
    { type: "set_view_properties", viewId: "view-3d-data-center", props: { phaseId: "phase-2-data-center" } },
    { type: "set_3d_crop_box", viewId: "view-3d-hero", box: { center: { x: 35500, y: 13000, z: 7000 }, halfSize: { x: 41000, y: 21000, z: 9000 }, rotationDeg: 0 } },
    { type: "set_3d_crop_box", viewId: "view-3d-data-center", box: { center: { x: 52700, y: 12800, z: 7000 }, halfSize: { x: 22500, y: 18500, z: 9000 }, rotationDeg: 0 } },
    { type: "set_3d_view_camera", viewId: "view-3d-hero", camera: { eye: { x: -18000, y: -52000, z: 46000 }, target: { x: 34000, y: 13000, z: 2000 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 40, orthoHeightMm: 45000 } },
    { type: "set_3d_view_camera", viewId: "view-3d-data-center", camera: { eye: { x: 30000, y: -30000, z: 30000 }, target: { x: 52700, y: 12800, z: 2000 }, up: { x: 0, y: 0, z: 1 }, fovDeg: 40, orthoHeightMm: 30000 } },
  ]);

  m = runCmds(m, [
    ...activityMapShowcaseCommands(m),
    ...showcaseBudgetReview(m),
    // On both campus plans the lawn wall displaces the automatic utility marks
    // onto the grid and lights. Keep the labels beside their parts with leaders.
    ...["view-campus-overview", "view-5d-campus-key"].flatMap(ownerId => [
      { elementId: "cwmv-1", at: pt(1 * FT, 77 * FT) },
      { elementId: "cpiv-1", at: pt(23 * FT, 77 * FT) },
    ].map(({ elementId, at }): Command => ({
      type: "add_drawing_item", itemId: `tag-${ownerId}-${elementId}`, ownerId,
      shape: "tag", points: [at], tag: { elementId, template: "mark", leader: true },
    }))),
    ...sourceIntakeShowcaseCommands(),
    ...showcaseDeliverableMatrix(m),
    ...showcaseAssetBasisPlate(),
    ...actionReviewShowcaseCommands(),
    ...approvalConsequencesShowcaseCommands(),
    ...branchCloseShowcaseCommands(),
    ...branchMergeIntoShowcaseCommands(),
    ...mergeChecksShowcaseCommands(),
    ...branchProposalsShowcaseCommands(),
    ...branchRebaseStoredShowcaseCommands(),
    ...showcaseSpaceRegionReview(m),
    // Enable strict provenance by default on Showcase so governance & Storybook transparency are live out of the box
    ...showcaseTechnicalRoomPlate(),
    { type: "set_strict_provenance", enabled: true },
  ]);

  const etAfter = m.elements["et-1"];
  if (etAfter) {
    m = {
      ...m,
      elements: {
        ...m.elements,
        "et-1": {
          ...etAfter,
          version: (etAfter.version ?? 0) + 1,
          authoredRev: { ...(etAfter.authoredRev ?? {}), values: m.revision },
        },
      },
    };
  }

  m = runCmds(m, SHOWCASE_ISSUE_VARIANT_COMMANDS);
  const hero = m.elements["view-3d-hero"] as ViewElement | undefined;
  if (!hero) throw new Error("showcase: missing view-3d-hero");
  const takeoff = showcaseTakeoffSchedule();
  // The discipline files the schedule in Showcase's browser; its rows still cover every trade.
  m = runCmds(m, [{ type: "create_view", viewId: "view-quantity-handoff", name: takeoff.name, viewType: "schedule", props: { discipline: "architecture", scheduleV2: takeoff } }]);

  const designBrief: DesignOptionBrief = { title: "Synthetic office fit-out", sources: ["Showcase G-905"],
    envelopeId: "slab-l1-main", levelIds: ["L1"], program: [
      { id: "sp-102", label: "Retained services room", minimumArea: measure("area", 4, "m2"), priority: "required", retainOutline: true },
      { id: "sp-104", label: "Studio", minimumArea: measure("area", 35, "m2"), priority: "preferred" },
    ] };
  const picked = (state: ModelState) => measureDesignOption(designBrief,
    Object.fromEntries(designOptionSelectedIds(designBrief).map((id) => [id, state.elements[id] ?? null])));
  const optionBase = picked(m);
  const previewOption = (id: "sp-102" | "sp-104", dxMm: number) => {
    const space = m.elements[id];
    if (space?.kind !== "space" || space.bounds.kind !== "outline") throw new Error("Showcase option sheet needs its native space outline.");
    const preview = runCmds(m, [{ type: "edit_space", spaceId: id,
      outline: space.bounds.outline.map((point) => ({ ...point, x: point.x + dxMm })) }]);
    return picked(preview);
  };
  const optionPair = layoutDesignOptionPair(designBrief, optionBase, previewOption("sp-104", -300), previewOption("sp-102", 300));
  if (optionPair.status !== "laid_out") throw new Error(`Showcase option sheet: ${optionPair.reason}`);
  m = runCmds(m, designOptionPairSheetCommands(optionPair, { sheetId: "sheet-design-option-brief", number: "G-905",
    titles: ["A — move the studio 300 mm left (synthetic preview)", "B — move the retained room 300 mm right (synthetic preview)"] }));

  // Linked CAD (.dwg) architectural underlays — Level 1 floor plan + vertical East-West building section.
  // Demonstrates 3D-placed CAD backgrounds in 3D, floor plans, and sections plus AI alignment verification.
  const l1WallSegs: Array<readonly [number, number, number, number, number]> = [];
  for (const el of elementValues(m.elements)) {
    if (el.kind === "wall" && !isShowcaseStudyGroup(el.groupId) && (el.partition?.level === "Level 1" || el.partition?.level === "L1")) {
      const dx = el.end.x - el.start.x;
      const dy = el.end.y - el.start.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const nx = (-dy / len) * (el.thickness / 2);
      const ny = (dx / len) * (el.thickness / 2);
      // Both wall faces in feet on layer 0 (A-WALL)
      l1WallSegs.push(
        [(el.start.x + nx) / FT, (el.start.y + ny) / FT, (el.end.x + nx) / FT, (el.end.y + ny) / FT, 0],
        [(el.start.x - nx) / FT, (el.start.y - ny) / FT, (el.end.x - nx) / FT, (el.end.y - ny) / FT, 0],
      );
    }
  }
  const gridSegs: Array<readonly [number, number, number, number, number]> = [
    // Column grids X = 0, 17, 34, 56 ft on layer 1 (A-GRID)
    ...[0, 17, 34, 56].map((x): readonly [number, number, number, number, number] => [x, -3, x, 31, 1]),
    // Column grids Y = 0, 14, 21, 28 ft on layer 1 (A-GRID)
    ...[0, 14, 21, 28].map((y): readonly [number, number, number, number, number] => [-3, y, 59, y, 1]),
  ];
  // Building Section — East-West runs from x = -4 ft to x = 60 ft at y = 11.5 ft, so building x = 0..56 sits at u = 4..60 ft.
  const secOffsetFt = 4;
  // Layers: 0 = A-SECT-OUTLINE, 1 = A-SECT-LEVEL, 2 = A-SECT-STRUC
  const secSegs: Array<readonly [number, number, number, number, number]> = [
    [0, 0, 64, 0, 1],
    [1, 9, 63, 9, 1],
    [1, 12, 63, 12, 1],
    [1, 22, 41, 22, 1],
    [secOffsetFt, 0, secOffsetFt, 25, 0],
    [secOffsetFt, 25, secOffsetFt + 34, 25, 0],
    [secOffsetFt + 34, 0, secOffsetFt + 34, 25, 0],
    [secOffsetFt, 12, secOffsetFt + 34, 12, 0],
    [secOffsetFt, 22, secOffsetFt + 34, 22, 0],
    [secOffsetFt + 34, 12, secOffsetFt + 56, 12, 0],
    [secOffsetFt + 34, 15, secOffsetFt + 56, 15, 0],
    [secOffsetFt + 56, 0, secOffsetFt + 56, 15, 0],
    [secOffsetFt + 17, 0, secOffsetFt + 17, 22, 2],
    [secOffsetFt, 11.2, secOffsetFt + 56, 11.2, 2],
    [secOffsetFt, 21.2, secOffsetFt + 34, 21.2, 2],
  ];

  m = runCmds(m, [
    {
      type: "place_underlay",
      underlayId: "cad-arch-plan-l1",
      levelId: "L1",
      source: { format: "dwg", provider: "local.cad", ref: "showcase/A-101_Arch_Floor_Plan.dwg", name: "A-101_Arch_Floor_Plan.dwg" },
      placement: { kind: "level", levelId: "L1", elevationOffsetMm: -5 },
      displayMode: "background",
      colorMode: "halftone",
      opacityPct: 55,
      locked: true,
      calibration: { method: "cad_units", unit: "ft" },
      vectors: {
        cadUnit: "ft",
        layers: [
          { name: "A-WALL", color: "#334155", visible: true },
          { name: "A-GRID", color: "#94a3b8", visible: true },
          { name: "A-ANNO-TEXT", color: "#475569", visible: true },
        ],
        segments: [...l1WallSegs, ...gridSegs],
        texts: [
          { x: 0, y: 31.8, text: "GRID A", height: 0.75, layerIndex: 2 },
          { x: 17, y: 31.8, text: "GRID B", height: 0.75, layerIndex: 2 },
          { x: 34, y: 31.8, text: "GRID C", height: 0.75, layerIndex: 2 },
          { x: 56, y: 31.8, text: "GRID D", height: 0.75, layerIndex: 2 },
        ],
        bounds: { minX: -3, minY: -3, maxX: 59, maxY: 32.5 },
      },
    },
    {
      type: "place_underlay",
      underlayId: "cad-arch-sec-ew",
      levelId: "L1",
      source: { format: "dwg", provider: "local.cad", ref: "showcase/A-301_Building_Section_EW.dwg", name: "A-301_Building_Section_EW.dwg" },
      placement: { kind: "view_plane", viewId: "view-sec-ew" },
      displayMode: "background",
      colorMode: "preserve",
      opacityPct: 65,
      locked: true,
      calibration: { method: "cad_units", unit: "ft" },
      vectors: {
        cadUnit: "ft",
        layers: [
          { name: "A-SECT-OUTLINE", color: "#0284c7", visible: true },
          { name: "A-SECT-LEVEL", color: "#64748b", visible: true },
          { name: "A-SECT-STRUC", color: "#d97706", visible: true },
        ],
        segments: secSegs,
        texts: [
          { x: 0.5, y: 0.3, text: "L1 0'-0\"", height: 0.65, layerIndex: 1 },
          { x: 0.5, y: 12.3, text: "L2 +12'-0\"", height: 0.65, layerIndex: 1 },
          { x: 0.5, y: 22.3, text: "ROOF +22'-0\"", height: 0.65, layerIndex: 1 },
        ],
        bounds: { minX: 0, minY: 0, maxX: 64, maxY: 25 },
      },
    },
  ]);

  // A-103 prints an issue-time snapshot from the saved question. The question remains open for the architect.
  const conflict = m.elements["q-a103-d104-width"];
  if (conflict?.kind !== "question") throw new Error("A-103 needs the D104 width question");
  const refs = new Map(conflict.externalRefs?.map(r => [r.provider, r.ref]));
  const columns = [
    { key: "number", label: "RFI", widthMm: 22 },
    { key: "about", label: "SUBJECT", widthMm: 33 },
    { key: "plan", label: "SOURCE A", widthMm: 42 },
    { key: "schedule", label: "SOURCE B", widthMm: 84 },
    { key: "follows", label: "MODEL FOLLOWS", widthMm: 42 },
    { key: "ask", label: "ASK OF", widthMm: 29 },
    { key: "status", label: "STATUS", widthMm: 22 },
  ];
  const conflictRef = (key: string) => {
    const value = refs.get("conflict." + key);
    if (!value) throw new Error("Missing A-103 conflict reference: " + key);
    return value;
  };
  const source = (key: string) => `${conflictRef(key)} — ${conflictRef(key + ".says")}`;
  m = runCmds(m, [
    {
      type: "create_view", viewId: "view-a103-conflict", name: "Door width RFI", viewType: "schedule",
      props: { discipline: "architecture", scheduleV2: {
        name: "DOCUMENT CONFLICTS AT ISSUE",
        source: { kind: "static", columns, rows: [{
          number: conflict.number, about: conflictRef("about"), plan: source("a"), schedule: source("b"),
          follows: conflictRef(conflictRef("follows")), ask: conflict.askOf, status: conflict.status,
        }] },
        columns: columns.map(c => ({ kind: "field" as const, id: c.key, path: c.key, heading: c.label, widthMm: c.widthMm })),
        filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
        presentation: { kind: "list" }, display: { textSizeMm: 2.5, emptyText: "—" },
        footerNotes: ["See document-conflicts for the script. Read documents.conflictTable for the current register."],
      } },
    },
    { type: "place_viewport", viewportId: "vp-a103-conflict", sheetId: "sheet-a103", viewId: "view-a103-conflict", center: pt(550, 55) },
  ]);

  // Show one measured offset once the linked plan and its column are both in the model.
  const planLink = m.elements["cad-arch-plan-l1"];
  const columnC2S = m.elements["col-l1-2s"];
  if (planLink?.kind !== "drawing_underlay" || columnC2S?.kind !== "column") throw new Error("A-103 needs the A-101 plan and column C2S");
  const [sample] = checkUnderlayAlignment(m, planLink.id, { elementIds: [columnC2S.id] }).items;
  if (sample?.status !== "shifted" || sample.offsetMm === null) throw new Error("A-103 needs a shifted column on the linked plan");
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-a103-drawing-offsets", ownerId: "sheet-a103",
    at: { x: 125, y: 318 }, width: 215, textSize: 2.5,
    paragraphs: [
      { runs: [{ text: `A-101 linked plan. Column C2S is ${fineLengthText(sample.offsetMm, unitSystemOf(m))} off the nearest line on ${sample.nearestLayer}.` }] },
      { runs: [{ text: "Review the grid before moving the column. Run drawing-offsets with showcase = true for the other findings." }] },
    ],
  }]);

  m = runCmds(m, showcaseInverseTrigAngleSheet());
  m = runCmds(m, showcaseSavedSliderSheet());
  // G-061: sheet edits a script makes with the kit: a viewport moved down the sheet, a static table's rows edited, a sheet note on the frame, a custom title block.
  m = runCmds(m, showcaseSheetScripting());
  m = runCmds(m, showcaseOpeningSills());
  // A-1098: one door size in three holes: its own, a frame opening past it, and one off to a side.
  m = runCmds(m, showcaseDoorHoles());
  // A-1105: the wall over an opening, in a ceiling plan beside the floor plan and elevation of the same wall.
  m = runCmds(m, showcaseCeilingPlanHeaders());
  // A-1111: a storefront whose mullions, bars and glass stop at its double door and window.
  m = runCmds(m, showcaseStorefront());
  // A-1103: a renovation in plan and elevation, its walls joined and cut by what stands in each view's phase.
  m = runCmds(m, showcaseRenovationPhases());
  // A-1077: partitions drawn short of the slab above, two raised to it (building.setWallTop).
  m = runCmds(m, showcaseWallTops());
  m = runCmds(m, showcasePrecastBearing());
  m = runCmds(m, showcaseSecondaryGirder());
  // S-602: conceptual steel connected on its centerlines.
  m = runCmds(m, showcaseSteelConnectivity());
  // S-603: jet fans in double tee troughs, clash-tested by the tees' section.
  m = runCmds(m, showcaseDoubleTeeTroughs());
  // S-604: a frame drawn as parts, classed as structure: clear in its walls, a duct through a brace rod still a clash.
  m = runCmds(m, showcaseStructuralFrameParts());
  // S-606: prefabricated wood trusses from their shop drawings: a framed bay, their schedule and each named shape.
  m = runCmds(m, showcaseWoodTrusses());
  // A-202: partitions whose tops stop short of the slab or flat roof over them (wall-top-structure-gap).
  m = runCmds(m, showcaseWallHeadGap());
  // A-203: a ceiling out through a roof, a truss through brick and one through a roof, each beside a clear one.
  m = runCmds(m, showcaseShellCrossings());
  m = runCmds(m, showcaseBuildingCodeGarage());
  m = runCmds(m, showcaseBuildingCodeSheet(m));
  m = runCmds(m, showcaseDeckLoop());
  m = runCmds(m, showcaseDeckLoopSheet());
  // A-1110: a cornice, a sill course and a ridge cap swept along paths, on a clay barrel tile roof.
  m = runCmds(m, showcaseMediterraneanFacade());
  m = runCmds(m, showcaseMediterraneanFacadeSheet());
  // A-1095: a pool and a pond, each a basin floor with a water slab at its water line (civil water materials).
  m = runCmds(m, showcaseWaterFeatures());
  m = runCmds(m, showcaseWaterFeaturesSheet());
  // A-1102: the Civil landscape library on an amenity deck at dusk (palms, shrubs, groundcover, amenities, figures, emissive site lights).
  m = runCmds(m, showcaseLandscape());
  m = runCmds(m, showcaseLandscapeSheet());
  // A-501: the model's own materials and envelope assemblies (project records), on a sample pavilion.
  m = runCmds(m, showcaseProjectMaterials());
  m = runCmds(m, showcaseProjectMaterialsSheet(m));
  // G-908: a schematic development pro forma worked from a two-building massing (cost.proForma).
  m = runCmds(m, showcaseProFormaMassing());
  m = runCmds(m, showcaseProFormaSheet(m));
  // G-075: a cover sheet with a raster logo, a title block panel picture and solid black and grey fills.
  m = runCmds(m, showcaseSheetImagesSheet());
  // E-106: a panel's tag kept off its working space's name, and the campus girders compared across mechanical and framing plans.
  m = runCmds(m, showcaseDisciplineLabelsRoom());
  m = runCmds(m, showcaseDisciplineLabelsSheet(m));
  m = runCmds(m, showcaseAirTerminalAirflowRuns());
  m = runCmds(m, showcaseAirTerminalAirflowSheet(Object.keys(m.elements).filter((id) => /^m401-/.test(id))));
  m = runCmds(m, showcaseTerminalNeckSwapRuns());
  m = runCmds(m, showcaseTerminalNeckSwap(m));
  m = runCmds(m, showcaseTerminalNeckSwapSheet(m));
  m = runCmds(m, showcaseShortTakeoffRuns());
  m = runCmds(m, showcaseShortTakeoffSheet(m));
  m = runCmds(m, showcaseCrossBusLineup());
  // E-205 compares a passive wireway with the buses in the two boards it serves.
  const trough = mustBuiltin("builtin:wire-trough-480@1");
  const ctCabinet = mustBuiltin("builtin:ct-cabinet-meter-800-480@1");
  m = runCmds(m, [
    { type: "place_part", partId: "ct-x", typeId: ctCabinet.id, partType: ctCabinet.definition, levelId: "L1", position: { x: 360000, y: 254000 }, values: { panel_name: "CT-X" } },
    { type: "place_part", partId: "tap-x", typeId: trough.id, partType: trough.definition, levelId: "L1", position: { x: 362000, y: 254000 }, values: { panel_name: "WIREWAY-X" } },
    { type: "create_service_link", linkId: "to-tap-x", sourceId: "ct-x", members: [{ elementId: "tap-x" }] },
    ...["a", "b"].flatMap((suffix, i): Command[] => [
      { type: "place_part", partId: "swb-x-" + suffix, typeId: swb.id, levelId: "L1", position: { x: 364000 + i * 3000, y: 254000 }, values: { panel_name: "SWB-X-" + suffix.toUpperCase() } },
      { type: "create_service_link", linkId: "to-swb-x-" + suffix, sourceId: "tap-x", members: [{ elementId: "swb-x-" + suffix }] },
    ]),
    { type: "create_view", viewId: "view-wireway", name: "Service wireway", viewType: "detail", props: { discipline: "electrical", diagram: { kind: "one_line", hints: { roots: ["ct-x"], utility: false } } } },
    { type: "place_viewport", viewportId: "vp-wireway", sheetId: "sheet-e205", viewId: "view-wireway", center: { x: 420, y: 105 } },
  ]);
  // E-205: a 208/230 V air handler on a 120/208 V single-phase unit panel (dual-rated voltage).
  m = runCmds(m, showcaseDualRatedUnit());
  // S-501: a precast parking bay from the Structural pack's precast catalogue (#1209).
  m = runCmds(m, showcasePrecastBay());
  m = runCmds(m, showcasePrecastSheet(m));
  // S-503: the bay's beam concrete from the takeoff, with two tie beams drawn as plain beams that name their section.
  m = runCmds(m, showcaseConcreteTieBeams());
  m = runCmds(m, showcaseBeamConcreteSheet(m));
  // S-501's framing plan tagged with piece marks, each double tee's on the tee itself, clear of the S-503 cut drawn on it.
  m = runCmds(m, showcasePrecastTags(m));
  // S-505: a pad, a strip and a turned footing drawn at their thickness, with their concrete takeoff.
  m = runCmds(m, showcaseFootingBodies());
  m = runCmds(m, showcaseFootingBodiesSheet(m));
  // S-514: turned-down and thickened slab edges (building.slabEdge) on an L-shaped slab and a rectangular one, with their concrete takeoff.
  m = runCmds(m, showcaseSlabEdges());
  m = runCmds(m, showcaseSlabEdgesSheet(m));
  // S-520: footings anchored to a column and a grid intersection (a combined footing left free), with dimensions that follow them.
  m = runCmds(m, showcaseFoundationAnchors());
  m = runCmds(m, showcaseFoundationAnchorsSheet(m));
  m = runCmds(m, showcaseSectionOutlines());
  m = runCmds(m, showcaseSectionOutlinesSheet(m));
  // S-510: square and rectangular steel tubes drawn hollow (a void inside the section outline).
  m = runCmds(m, showcaseHssTubes());
  m = runCmds(m, showcaseHssTubesSheet(m));
  // S-507: a precast column and tee re-sectioned in place (struct.section redraws the member; building.setSection).
  m = runCmds(m, showcaseColumnResectionMembers());
  m = runCmds(m, showcaseColumnResection());
  m = runCmds(m, showcaseColumnResectionSheet(m));
  // S-533: steel members with wide-flange sections the catalogue lacks, given with their own dimensions (WideFlangeSpec).
  m = runCmds(m, showcaseOwnSectionMembers());
  m = runCmds(m, showcaseOwnSectionSheet(m));
  // S-522: a rolled beam stretched and a second beam shortened from one end, as dragging the end grips (building.moveBeamEnd) does.
  m = runCmds(m, showcaseBeamEndStretchMembers());
  m = runCmds(m, showcaseBeamEndStretch(m));
  m = runCmds(m, showcaseBeamEndStretchSheet(m));
  // S-532: a bay of columns and girder moved whole, then copied with its anchored footings.
  m = runCmds(m, showcaseMemberMoveCopy());
  m = runCmds(m, showcaseMemberMoveCopySheet());
  // S-526: a typical detail drawn once, saved as a reusable drawing (captureDetailAssembly) and placed again.
  m = runCmds(m, showcaseTypicalDetailSource());
  m = runCmds(m, showcaseTypicalDetailSheet(m));
  // S-508 (#1513): a post standing on a beam, named in a warning, beside posts on posts and on footings.
  m = runCmds(m, showcasePostOnBeam());
  // S-509: the compact structural annotation (beam keys, reference TOS, moment ends, column and footing annotations).
  m = runCmds(m, showcaseStructuralAnnotationMembers());
  m = runCmds(m, showcaseStructuralAnnotationSheet());
  // S-521: base plates with anchor rods from stated sizes: plan, section, 3D, an anchor rod schedule and a base plate schedule.
  m = runCmds(m, showcaseAnchorage());
  m = runCmds(m, showcaseAnchorageSheet(m));
  // S-524: slab types (mark, thickness, reinforcement), model-linked slab notes or a type key, the legend and thickness detail by type.
  m = runCmds(m, showcaseSlabTypes());
  // S-527: foundation construction types, one schedule row per type, the type marks on the plan, and the concrete quantity summary.
  m = runCmds(m, showcaseFoundationTypes());
  // S-525: deck and reinforcement plan symbols (bare deck, composite deck, negative-moment note), one linked to a slab and one manual.
  m = runCmds(m, showcasePlanSymbolSlab());
  // S-530: grid head jogging, automatic and hand-placed, on the same synthetic grids.
  m = runCmds(m, showcaseGridHeads());
  // A-1104: furniture and casework footprints on an architectural and a plumbing plan of one synthetic room.
  m = runCmds(m, showcaseFurniturePlans());
  m = runCmds(m, showcasePlanSymbols(m));
  // S-528 and S-529: a pad footing, base plate and anchor rods designed by struct.pad_footing_assembly under a W and under a rectangular HSS column, applied in place, with stored calc records and calc sheets.
  m = runCmds(m, showcasePadFootingMembers());
  m = runCmds(m, showcasePadFootingDesign(m));
  m = runCmds(m, showcasePadFootingSheet(m));
  // S-531: concrete stem walls on continuous footings: perimeter, face alignment and a fixed wall; plan, section and 3D.
  m = runCmds(m, showcaseStemWalls());
  // G-909: a sloping bar clears the sleeper and the pipe clears the L. Check the two inner faces separately.
  // TR-1, a transition between two rectangles of different proportions, has four flat sides.
  m = runCmds(m, showcasePartsOnSide());
  m = runCmds(m, showcasePartsOnSideSheet(m));
  // G-910: a stair railing and a balcony railing as an IFC railing of several solids comes in, each piece exact.
  m = runCmds(m, showcaseRailingPieces());
  m = runCmds(m, showcaseRailingPiecesSheet(m));
  // G-911: two pergola frames of one type and a cornice over one; a type edit's touched clash check reads both frames.
  m = runCmds(m, showcaseTypeEditReach());
  m = runCmds(m, showcaseTypeEditReachSheet(m));
  // G-917: walls and a slab from a synthetic IFC file keep their material layers; a wall whose layers don't fit comes in without them.
  const ifcLayers = landIfcLayers(m);
  m = runCmds(ifcLayers.model, showcaseIfcLayersSheet(ifcLayers.model, ifcLayers.notes));
  m = runCmds(m, showcaseDuctRiserTakeoffRuns());
  m = runCmds(m, showcaseRiserDamper(m));
  m = runCmds(m, showcaseDuctRiserTakeoffSheet(m));
  m = runCmds(m, showcaseTypicalFloorUnit(m));
  m = runCmds(m, showcaseTypicalFloorCopy(m));
  m = runCmds(m, showcaseTypicalFloorSheet(m));
  // M-207 (#1372): unit 1A copied to Level 2 and rejoined to the air handler already standing there.
  m = runCmds(m, showcaseTypicalFloorRejoinUnit(m));
  m = runCmds(m, showcaseTypicalFloorRejoinCopy(m));
  m = runCmds(m, showcaseTypicalFloorRejoinSheet(m));
  // M-210: condensate drains routed square to fan coil units turned 6° and 0.41° off the model's axes (parts.connectorAt).
  m = runCmds(m, showcaseConnectorFrameUnits());
  m = runCmds(m, showcaseConnectorFrameRuns(m));
  m = runCmds(m, showcaseConnectorFrameReceptor(m));
  m = runCmds(m, showcaseConnectorFrameSheet(m));
  // M-208 (#1377): a unit supply tree lowered 250 mm with its tee and registers; its riser shrinks.
  m = runCmds(m, showcaseChangeHeightRuns());
  m = runCmds(m, showcaseChangeHeight(m));
  m = runCmds(m, showcaseChangeHeightSheet(m));
  // M-217: an air schematic fitted to its sheet (maxWidthMm, sheets, title, notes); one station per part, capped ends as caps.
  m = runCmds(m, showcaseAirSchematicFitRuns());
  for (let k = 1; k <= AIR_SCHEMATIC_FIT_STEPS; k++) m = runCmds(m, showcaseAirSchematicFitDamper(m, k));
  // M-215: a wing's roof equipment moved down to its lowered roof (set_part_level), keeping its cap slab host, line set and riser.
  m = runCmds(m, showcasePartLevelEquipment());
  m = runCmds(m, showcasePartLevelMove());
  m = runCmds(m, showcasePartLevelSheet(m));
  // M-209: short duct legs on the gentlest elbow that fits; an unvaned mitred elbow only as a last resort.
  m = runCmds(m, showcaseShortLegRuns());
  m = runCmds(m, showcaseShortLegSheet(m));
  m = runCmds(m, showcaseRegisterRuns());
  m = runCmds(m, showcaseRegisterSheet(m));
  // M-218: rectangular drops routed straight from a unit's bottom opening into the box below take their width from the openings.
  m = runCmds(m, showcaseUnitDrops());
  m = runCmds(m, showcaseUnitDropSheet(m));
  // M-206 (#1345): open duct riser feet capped in place, at the tap's end clearance and at a chosen height.
  m = runCmds(m, showcaseDuctRiserCapRuns());
  m = runCmds(m, showcaseDuctRiserCap(m));
  m = runCmds(m, showcaseDuctRiserCapSheet(m));
  // M-220: stepped supply trunks whose eccentric reducers carry the run: flat on top by swap, flat on the tap side as drawn.
  m = runCmds(m, showcaseFlatReducerRuns());
  m = runCmds(m, showcaseFlatReducerSwaps(m));
  m = runCmds(m, showcaseFlatReducerSheet(m));
  // M-211: ducts through wall openings made for them are penetrations, not hard clashes, even ending inside the wall.
  m = runCmds(m, showcaseWallOpeningRuns());
  m = runCmds(m, showcaseWallOpeningSheet(m));
  // M-403: an apartment's air terminals, wall caps and intake hood from the built-in small air terminals, served by an ERV.
  m = runCmds(m, showcaseSmallAirTerminals(m));
  m = runCmds(m, showcaseSmallAirTerminalsSheet(m));
  m = runCmds(m, showcaseSmallAirTerminalsTags(m));
  m = runCmds(m, showcaseDwvFittingRuleRuns());
  m = runCmds(m, showcaseDwvFittingRuleSheet(m));
  m = runCmds(m, showcaseIndirectOpenEndRuns());
  m = runCmds(m, showcaseIndirectOpenEndSheet());
  m = runCmds(m, showcaseAavTrapArmRuns());
  m = runCmds(m, showcaseAavTrapArmSheet(m, ["sys-vent", VENT_DEAD_LEG_SYSTEM, CLOSET_BEND_VENT_SYSTEM, VENT_HEADER_SLOPE_SYSTEM, VENT_HEADER_SYSTEM, CLEANOUT_VENT_SYSTEM]));
  m = runCmds(m, showcaseDoubleFittingRuns());
  m = runCmds(m, showcaseDoubleFittingSheet(m));
  m = runCmds(m, showcaseClosetBendRuns());
  m = runCmds(m, showcaseClosetBendVents(m));
  m = runCmds(m, showcaseClosetBendSheet(m));
  m = runCmds(m, showcaseMovedStackRuns(H1));
  m = runCmds(m, showcaseMovedStackBranches(m));
  m = runCmds(m, showcaseMovedStackMove(m));
  m = runCmds(m, showcaseMovedStackSheet(m));
  m = runCmds(m, showcaseVentDeadLegRuns(m));
  m = runCmds(m, showcaseVentDeadLegTrim(m));
  m = runCmds(m, showcaseVentDeadLegSheet(m));
  m = runCmds(m, showcasePipeIsoSheet(m));
  m = runCmds(m, showcaseDoorClearance(m));
  m = runCmds(m, showcaseDoorClearanceSheet(m));
  // M-212: rooftop condensers against the modeled footprint; the coordination check reads the wing's roof, not only slabs.
  m = runCmds(m, showcaseRooftopFootprint());
  m = runCmds(m, showcaseRooftopFootprintSheet());
  m = runCmds(m, showcaseSweptTerrain());
  // M-214: roof exhaust fans curb-mounted over shaft openings in their host cap slabs; a host with an opening is not a host that is gone.
  m = runCmds(m, showcaseFanOverShaft());
  m = runCmds(m, showcaseFanOverShaftSheet());
  // A-1097: printed 3D views draw the pavilion's floors, roof and ceiling as solids that hide what is behind them.
  m = runCmds(m, showcasePrinted3dFloors());
  m = runCmds(m, showcasePrinted3dFloorsSheet());
  // M-219: a locked isometric of RTU-1 that owns its dimensions, note and tags; they print with the view wherever it is placed.
  m = runCmds(m, showcaseAnnotated3dView(m));
  m = runCmds(m, showcaseAnnotated3dViewSheet(m));
  m = runCmds(m, showcaseAnnotated3dViewTags(m));
  // A-1101: window surrounds and install kits on a facade's outside face; neither is outside the building, and a kit in a window's opening meets no wall.
  m = runCmds(m, showcaseWindowTrim());
  m = runCmds(m, showcaseWindowTrimSheet(m));
  // A-1100 uses the saved camera and the existing main stair. No extra obstacles or quantities.
  m = runCmds(m, [
    { type: "create_sheet", sheetId: "sheet-a1100", number: "A-1100", name: "STAIR 1 WALKTHROUGH", discipline: "architecture", group: "Architectural", sortOrder: 1100, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-a1100", sheetId: "sheet-a1100", viewId: "view-3d-walkthrough-low-body", center: { x: 232, y: 135 }, scale: 32 },
    {
      type: "create_text_note", itemId: "note-a1100", ownerId: "sheet-a1100", at: { x: 20, y: 30 }, width: 140, textSize: 3,
      paragraphs: [
        { runs: [{ text: "STAIR 1   /   LOW BODY", bold: true }] },
        { runs: [{ text: "Open the saved 3D Walkthrough [Low body] view. Press W to approach Stair 1. The body should stop before the first riser. Press Escape to leave the walk." }] },
        { runs: [{ text: "WALK PROFILE", bold: true }] },
        { runs: [{ text: "The lowest ray passes just above the allowed step. Higher rays sample the body up to just below eye level. A thin ledge can fit between rays." }] },
        { runs: [{ text: "Use rendering.walkthroughPreset in BIMScript to set the eye height, probe bands and maximum step for another room. This is a navigation preview only." }] },
      ],
    },
  ]);
  m = runCmds(m, showcaseVentHeaderRuns(m));
  m = runCmds(m, showcaseVentHeaderRegrade(m));
  m = runCmds(m, showcaseVentHeaderSlopeSheet(m));
  // P-112 (#1301-#1306): cleanouts where the code asks for them; fixture traps as cleanout equivalents.
  m = runCmds(m, showcaseCleanoutRuns(m));
  m = runCmds(m, showcaseCleanoutTubVent(m));
  m = runCmds(m, showcaseCleanoutProposal(m));
  m = runCmds(m, showcaseCleanoutSheet(m));
  // P-113: water and sewer demand for a utility service-availability letter (plumbing.serviceDemand), from a small multifamily mix.
  m = runCmds(m, showcaseUtilityDemandTemplates());
  m = runCmds(m, showcaseUtilityDemandSheet(m));
  // M-204 (#1251): a supply riser cut only at building stories, with a branch tapped 6" above the L1 Ceiling datum.
  m = runCmds(m, showcaseRiserDatumRuns(m));
  m = runCmds(m, showcaseRiserDatumSheet(m));
  // P-111 (#1288): three stacks whose stack vents join a vent header; sized on each stack's DFU at its base (906.1, 904.5).
  m = runCmds(m, showcaseVentHeaderDrains(m));
  m = runCmds(m, showcaseVentHeaderFixtures(m));
  m = runCmds(m, showcaseVentHeaderNames(m));
  m = runCmds(m, showcaseVentHeaderStackVents(m));
  m = runCmds(m, showcaseVentHeaderHeader(m));
  const ventHeaderAsDrawn = showcaseVentHeaderSizing(m);
  m = runCmds(m, showcaseVentHeaderSize(m));
  m = runCmds(m, showcaseVentHeaderSheet(m, ventHeaderAsDrawn));
  m = runCmds(m, showcaseAcoustics());
  m = runCmds(m, showcaseReceivingHall(m));
  // M-306: a classroom (ages 5 to 8), an art room that must be exhausted and a gym, each on its IMC Table 403.3.1.1 space use.
  // The rooms are drawn in a copy that is not saved; the sheet prints what the ventilation engine says of them.
  m = runCmds(m, showcaseSchoolVentilationSheet(m, runCmds));
  // M-311: a rooftop unit from the library with its return open to the ceiling plenum, also drawn in a copy that is not saved.
  m = runCmds(m, showcasePlenumRooftopSheet(m, runCmds));
  const foldingDoor = exampleFoldingLeaves();
  const foldingDoorAt = pt(W_ALL + 4 * FT, D_ALL / 2);
  m = runCmds(m, [
    { type: "place_part", partId: "showcase-folding-door", typeId: "showcase-folding-door-type", levelId: "L1",
      position: foldingDoorAt, mark: "FD-1", discipline: "architecture",
      partType: { ...foldingDoor, familyName: "Showcase folding door", typeName: "900 x 2100", typeValues: { ...foldingDoor.typeValues, leaf_width: 900 } } },
    // On A-101, the bollard clears FD-1 when parked and is inside its folding travel enclosure.
    { type: "place_part", partId: "showcase-folding-door-bollard", typeId: "civil-site-bollard", levelId: "L1",
      position: pt(foldingDoorAt.x + 330, foldingDoorAt.y + 550), mark: "FD-1 Bollard", discipline: "architecture" },
    // Phase 3 photorealistic site visual context: off-site surrounding massing (strictly outside the -48..264' × -40..108' campus lot) + GPU-instanced streetscape trees & bollards
    {
      type: "set_site_visual_context",
      // Public-domain USDA NAIP ortho (via USGS US Topo), georeferenced by its WGS84 box: drapes on the
      // terrain in 3D and prints under sheet C-001's plan (view prop `siteImagery`).
      imageryDrape: buildSiteImageryDrapeFromGeoBounds(
        SHOWCASE_SITE_AERIAL_URI,
        SHOWCASE_SITE_AERIAL_BOUNDS,
        { latitudeDeg: 37.5407, longitudeDeg: -77.436 },
        { opacity: 1, ...SHOWCASE_SITE_AERIAL_CREDIT },
      ),
      surroundingMassing: [
        {
          id: "ctx-west-studio",
          label: "West Annex Office",
          outline: [
            { x: Math.round(-128 * FT), y: Math.round(-12 * FT) },
            { x: Math.round(-76 * FT), y: Math.round(-12 * FT) },
            { x: Math.round(-76 * FT), y: Math.round(52 * FT) },
            { x: Math.round(-128 * FT), y: Math.round(52 * FT) },
          ],
          baseElevationMm: -400,
          heightMm: Math.round(28 * FT),
          materialId: "architecture.concrete_board_formed",
        },
        {
          id: "ctx-north-research",
          label: "North Campus Lab",
          outline: [
            { x: Math.round(-16 * FT), y: Math.round(134 * FT) },
            { x: Math.round(108 * FT), y: Math.round(134 * FT) },
            { x: Math.round(108 * FT), y: Math.round(180 * FT) },
            { x: Math.round(-16 * FT), y: Math.round(180 * FT) },
          ],
          baseElevationMm: -400,
          heightMm: Math.round(36 * FT),
          materialId: "architecture.plaster_warm",
        },
        {
          id: "ctx-east-atelier",
          label: "East Commercial Block",
          outline: [
            { x: Math.round(288 * FT), y: Math.round(4 * FT) },
            { x: Math.round(344 * FT), y: Math.round(4 * FT) },
            { x: Math.round(344 * FT), y: Math.round(74 * FT) },
            { x: Math.round(288 * FT), y: Math.round(74 * FT) },
          ],
          baseElevationMm: -400,
          heightMm: Math.round(34 * FT),
          materialId: "architecture.concrete_board_formed",
        },
        {
          id: "ctx-southwest-corner",
          label: "South-West Corner Lofts",
          outline: [
            { x: Math.round(-116 * FT), y: Math.round(-102 * FT) },
            { x: Math.round(-68 * FT), y: Math.round(-102 * FT) },
            { x: Math.round(-68 * FT), y: Math.round(-62 * FT) },
            { x: Math.round(-116 * FT), y: Math.round(-62 * FT) },
          ],
          baseElevationMm: -400,
          heightMm: Math.round(24 * FT),
          materialId: "architecture.plaster_warm",
        },
      ],
      scatterGroups: [
        // Off-site municipal right-of-way streetscape trees (all on-lot trees are real scheduled Landscape Plan PartElements with attached `.glb` meshes!)
        {
          id: "showcase-street-trees",
          assetId: "civil.deciduous_tree",
          label: "Off-Site Right-of-Way Street Trees",
          instances: [
            { x: Math.round(-36 * FT), y: Math.round(-48 * FT), z: -400, rotationDeg: 18, scale: 1.05 },
            { x: Math.round(4 * FT), y: Math.round(-48 * FT), z: -400, rotationDeg: 112, scale: 0.96 },
            { x: Math.round(44 * FT), y: Math.round(-48 * FT), z: -400, rotationDeg: 245, scale: 1.1 },
            { x: Math.round(88 * FT), y: Math.round(-48 * FT), z: -400, rotationDeg: 64, scale: 1.0 },
            { x: Math.round(134 * FT), y: Math.round(-48 * FT), z: -400, rotationDeg: 140, scale: 1.06 },
            { x: Math.round(182 * FT), y: Math.round(-48 * FT), z: -400, rotationDeg: 275, scale: 1.08 },
            { x: Math.round(230 * FT), y: Math.round(-48 * FT), z: -400, rotationDeg: 55, scale: 0.98 },
          ],
        },
        {
          id: "showcase-perimeter-cypress",
          assetId: "civil.evergreen_cypress",
          label: "Off-Site North Greenbelt Screen",
          instances: [
            { x: Math.round(-30 * FT), y: Math.round(116 * FT), z: -400, rotationDeg: 12, scale: 1.02 },
            { x: Math.round(10 * FT), y: Math.round(118 * FT), z: -400, rotationDeg: 85, scale: 1.1 },
            { x: Math.round(52 * FT), y: Math.round(118 * FT), z: -400, rotationDeg: 160, scale: 0.96 },
            { x: Math.round(136 * FT), y: Math.round(116 * FT), z: -400, rotationDeg: 230, scale: 1.08 },
            { x: Math.round(186 * FT), y: Math.round(116 * FT), z: -400, rotationDeg: 305, scale: 1.04 },
            { x: Math.round(234 * FT), y: Math.round(116 * FT), z: -400, rotationDeg: 42, scale: 0.98 },
          ],
        },
        {
          id: "showcase-entry-bollards",
          assetId: "civil.architectural_bollard",
          label: "Entry Plaza Illuminated Bollards",
          instances: [
            { x: Math.round(6 * FT), y: Math.round(-8 * FT), z: -25, rotationDeg: 0, scale: 1.0 },
            { x: Math.round(16 * FT), y: Math.round(-8 * FT), z: -25, rotationDeg: 0, scale: 1.0 },
            { x: Math.round(48 * FT), y: Math.round(-8 * FT), z: -25, rotationDeg: 0, scale: 1.0 },
            { x: Math.round(58 * FT), y: Math.round(-8 * FT), z: -25, rotationDeg: 0, scale: 1.0 },
          ],
        },
      ],
      decals: [
        {
          id: "showcase-lobby-signage",
          label: "Main Entry Signage",
          kind: "signage",
          imageUri: "preset:signage",
          positionMm: { x: Math.round(32 * FT), y: Math.round(-0.15 * FT), z: Math.round(10.5 * FT) },
          normal: { x: 0, y: -1, z: 0 },
          widthMm: Math.round(8 * FT),
          heightMm: Math.round(1.6 * FT),
          opacity: 0.95,
          roughness: 0.35,
        },
        {
          id: "showcase-entry-crosswalk",
          label: "Entry Plaza Crosswalk Striping",
          kind: "pavement",
          imageUri: "preset:crosswalk",
          positionMm: { x: Math.round(32 * FT), y: Math.round(-16 * FT), z: 0 },
          normal: { x: 0, y: 0, z: 1 },
          widthMm: Math.round(14 * FT),
          heightMm: Math.round(6 * FT),
          opacity: 0.9,
          roughness: 0.8,
        },
      ],
    },
  ]);
  // U3 hinge acceptance: one rectangular door leaf rotating about its left
  // vertical edge, with a native rectangular stop in its swept path.
  const hingeDoor = exampleFoldingLeaves();
  const hingeModel = hingeDoor.model;
  if (!hingeModel || !("schema" in hingeModel) || hingeModel.schema !== 3) throw new Error("Showcase hinge door requires a schema 3 part model");
  // Place the exercise beyond both campus key plans so the door and stop labels stay off the printed sheets.
  const hingeDoorAt = pt(W_ALL + 8 * FT, 125 * FT);
  const hingeDoorType: PartTypeDefinition = {
    ...hingeDoor,
    familyName: "Showcase hinge door",
    typeName: "900 x 2100 single leaf",
    description: "Single door leaf rotating about its left vertical edge",
    positions: [
      { id: "closed", name: "Closed", role: "closed", envelopes: [], values: { fold_q: 0 } },
      { id: "open", name: "Open", role: "open", envelopes: [], values: { fold_q: 1 } },
      { id: "swing", name: "Door swing", role: "travel", envelopes: [], sweep: { param: "fold_q", from: 0, to: 1, reportAs: "swing_deg" } },
    ],
    instanceParams: [
      { name: "fold_q", label: "Swing (0 to 90 degrees)", kind: "number", min: 0, max: 1, default: 0 },
      { name: "swing_deg", label: "Swing angle", kind: "angle", formula: "90 * fold_q" },
    ],
    typeValues: { ...hingeDoor.typeValues, leaf_width: 900, leaf_height: 2100, leaf_thickness: 40 },
    model: {
      ...hingeModel,
      id: "showcase_hinge_door",
      sketches: hingeModel.sketches.filter((sketch) => sketch.id === "first"),
      profiles: hingeModel.profiles.filter((profile) => profile.id === "first_outline"),
      features: hingeModel.features.filter((feature) => feature.id === "first_leaf"),
      bodies: hingeModel.bodies.filter((body) => body.id === "first"),
      joints: hingeModel.joints.filter((joint) => joint.id === "pivot").map((joint) => ({ ...joint, value: { param: "fold_q", scale: 90 }, limits: { min: 0, max: 90 } })),
      closures: [],
    },
  };
  m = runCmds(m, [
    { type: "place_part", partId: "showcase-hinge-door", typeId: "showcase-hinge-door-type", levelId: "L1",
      position: hingeDoorAt, mark: "HD-1", discipline: "architecture",
      partType: hingeDoorType },
    { type: "place_part", partId: "showcase-hinge-stop", typeId: "showcase-hinge-stop-type", levelId: "L1",
      position: pt(hingeDoorAt.x + 500, hingeDoorAt.y + 500), mark: "HD-1 Stop", discipline: "architecture" },
  ]);

  // Sheet C-001: the georeferenced aerial (USDA NAIP, public domain) as a halftone underlay under the
  // site plan, printed with its credit line. The same drape lies on the terrain in the 3D view.
  m = runCmds(m, [
    {
      type: "create_view",
      viewId: "view-civil-site-aerial",
      name: "Site Context — Aerial Underlay",
      viewType: "floor_plan",
      crop: { min: pt(-300 * FT, -250 * FT), max: pt(500 * FT, 350 * FT) },
      props: {
        level: "Level 1",
        // Architecture, so the building prints in full ink over the photo (civil screens it).
        discipline: "architecture",
        scale: 600,
        visualStyle: "wireframe",
        viewBottomMm: Math.round(-6 * FT),
        viewDepthMm: 0,
        // A context plan at 1" = 50': the building and site outlines over the aerial, no labels.
        categoryOverrides: CIVIL_C100_SITE_PLAN_HIDE,
        hiddenCategories: ["tags", "dimensions", "opening_tags", "run_labels", "part_marks", "space_labels", "explicit_tags", "grids", "rooms", "doors_windows",
          "duct", "duct_fitting", "pipe", "air_terminal", "equipment", "insulation", "electrical_devices", "lighting_fixtures", "electrical_equipment"],
        showReferenceDisciplines: ["civil"],
        siteImagery: { show: true, opacityPct: 50, halftone: true },
      },
    },
    { type: "create_sheet", sheetId: "sheet-c001", number: "C-001", name: "SITE CONTEXT — AERIAL", discipline: "civil", group: "Civil", sortOrder: 48 },
    { type: "place_viewport", viewportId: "vp-civil-site-aerial", sheetId: "sheet-c001", viewId: "view-civil-site-aerial", center: { x: 400, y: 300 } },
    ...showcaseSiteDem(),
  ]);

  // Wave 8 showcase sheet G-026: multi-column CSI spec sheet (#835.3), static custom table (#835.1),
  // generalized mep.system schedule (#835.1), and mep.riser plumbing stack schedule (#836.2).
  m = runCmds(m, [
    {
      type: "create_sheet",
      sheetId: "sheet-g026",
      number: "G-026",
      name: "STANDARDS, SPECS & STATIC TABLES",
      discipline: "general",
      group: "Coordination",
      sortOrder: 813,
    },
    {
      type: "add_field_block",
      itemId: "blk-g026-spec-sheet",
      sheetId: "sheet-g026",
      at: { x: 45, y: 28 },
      textSize: 2.0,
      block: {
        template: "MEP GENERAL SPECIFICATIONS",
        title: "MEP GENERAL SPECIFICATIONS",
        table: {
          kind: "spec_sheet",
          title: "MEP GENERAL SPECIFICATIONS",
          columns: 3,
          columnGapMm: 8,
          widthMm: 740,
          maxHeightMm: 78,
          sections: [
            {
              code: "22 05 00",
              heading: "COMMON WORK RESULTS FOR PLUMBING",
              paragraphs: [
                "1.01 Furnish all labor, materials, and equipment required for complete domestic water, sanitary DWV, storm, and condensate piping systems per IPC 2021.",
                "1.02 Pressure-test domestic water piping at 100 psig minimum for 4 hours with zero pressure drop prior to concealing or insulating; hydro-test DWV stacks to 10 ft head.",
                "1.03 Insulate domestic hot water supply, recirculation, and exposed cold water mains per IECC Table C403.12.3 with vapor-retarder jacketing.",
              ],
            },
            {
              code: "23 05 00",
              heading: "COMMON WORK RESULTS FOR HVAC",
              paragraphs: [
                "1.01 Construct and seal sheet-metal ductwork in accordance with SMACNA HVAC Duct Construction Standards (2 in. w.g. static pressure class minimum, Seal Class A).",
                "1.02 Insulate concealed supply and outdoor-air ductwork per IECC R-6 minimum; balance all air terminals and RTU supply/return trunks within +/-10% of scheduled CFM.",
                "1.03 Provide seismic/vibration isolation curbs, flexible duct connectors, and accessible fire/smoke or balancing dampers at all shaft and branch transitions.",
              ],
            },
            {
              code: "26 05 00",
              heading: "COMMON WORK RESULTS FOR ELECTRICAL",
              paragraphs: [
                "1.01 Install all raceways, feeders, branch circuits, and grounding electrode conductors in strict accordance with NFPA 70 (NEC 2023) and local amendments.",
                "1.02 Label all panelboards, transformers, disconnects, and feeders with engraved phenolic nameplates matching the Single-Line Diagram and circuit directories.",
                "1.03 Perform insulation-resistance (megger) testing on all feeders 100A and above and verify ground-fault protection and arc-flash warning labels prior to energization.",
              ],
            },
          ],
        },
      },
    },
    {
      type: "create_view",
      viewId: "sched-design-basis-static",
      name: "Design Basis & Applicable Codes",
      viewType: "schedule",
      props: {
        discipline: "general",
        scheduleV2: {
          name: "DESIGN BASIS & APPLICABLE CODES",
          source: {
            kind: "static",
            columns: [
              { key: "discipline", label: "DISCIPLINE", widthMm: 36 },
              { key: "code", label: "GOVERNING CODE", widthMm: 62 },
              { key: "criteria", label: "DESIGN BASIS", widthMm: 92 },
            ],
            rows: [
              { discipline: "Plumbing", code: "IPC 2021", criteria: "Domestic 65 psi static, copper Type L, cast-iron / PVC DWV" },
              { discipline: "Mechanical", code: "IMC 2021 / ASHRAE 62.1", criteria: "Climate Zone 4A (95F DB / 14F DB), 2 in. w.g. SMACNA" },
              { discipline: "Electrical", code: "NFPA 70 (NEC 2023)", criteria: "208Y/120V 3-phase 4-wire, EMT raceways, copper feeders" },
              { discipline: "Energy", code: "IECC 2021 / ASHRAE 90.1", criteria: "Pipe & duct thermal insulation per Tables C403.12.1 / C403.12.3" },
            ],
          },
          columns: [
            { id: "discipline", kind: "field", path: "discipline", heading: "DISCIPLINE", widthMm: 36 },
            { id: "code", kind: "field", path: "code", heading: "GOVERNING CODE", widthMm: 62 },
            { id: "criteria", kind: "field", path: "criteria", heading: "DESIGN BASIS", widthMm: 92 },
          ],
          filters: [],
          sort: [],
          groups: [],
          grandTotals: false,
          itemize: true,
          presentation: { kind: "list" },
          display: {
            textSizeMm: 2.3,
            emptyText: "—",
            graphics: { border: "box", headerFill: "light", zebraStripe: true },
          },
        },
      },
    },
    {
      type: "place_viewport",
      viewportId: "vp-g026-design-basis",
      sheetId: "sheet-g026",
      viewId: "sched-design-basis-static",
      center: { x: 145, y: 315 },
    },
    {
      type: "create_view",
      viewId: "sched-plumbing-riser-loads",
      name: "Plumbing Riser & Stack Loads",
      viewType: "schedule",
      props: {
        discipline: "plumbing",
        scheduleV2: {
          name: "PLUMBING RISER & STACK LOADS",
          source: { kind: "classes", classes: ["mep.pipe"], includeSubclasses: true },
          columns: [
            { id: "system", kind: "field", path: "system", heading: "SYSTEM", widthMm: 46 },
            { id: "size", kind: "field", path: "size", heading: "SIZE", widthMm: 22 },
            // Building stories only: the L1 Ceiling and Roof datums are not floors (#1290).
            { id: "level_range", kind: "field", path: "stack.level_range", heading: "LEVELS", widthMm: 42 },
            { id: "floors", kind: "field", path: "stack.floors", heading: "FLOORS", widthMm: 22 },
            // Each stack's DFU once in its row and in the total, never once per piece (#1291).
            { id: "dfu", kind: "field", path: "stack.dfu", heading: "DFU", widthMm: 20, total: true },
            { id: "wsfu", kind: "field", path: "stack.wsfu", heading: "WSFU", widthMm: 20 },
          ],
          filters: [
            { path: "stack.level_range", op: "present" },
            // The three stacks on P-111 are a separate worked example.
            { path: "group_id", op: "not_equals", value: VENT_HEADER_GROUP },
          ],
          sort: [{ path: "system", direction: "asc" }, { path: "stack.level_range", direction: "asc" }],
          groups: [
            { path: "system", header: false, footer: false, totals: false },
            { path: "stack.level_range", header: false, footer: false, totals: false },
          ],
          grandTotals: true,
          // A pipe piece count would be misleading on a stack schedule.
          showAutoCount: false,
          itemize: false,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.3, emptyText: "—" },
        },
      },
    },
    {
      type: "place_viewport",
      viewportId: "vp-g026-riser-loads",
      sheetId: "sheet-g026",
      viewId: "sched-plumbing-riser-loads",
      center: { x: 355, y: 350 },
    },
    // Individual power and data circuits make the directory too long for G-026.
    // Keep every system name accessible in the browser and print counts by service.
    {
      type: "create_view",
      viewId: "sched-mep-systems-directory",
      name: "MEP Systems Directory",
      viewType: "schedule",
      props: {
        discipline: "general",
        scheduleV2: {
          name: "MEP SYSTEMS DIRECTORY",
          source: { kind: "classes", classes: ["mep.system"], includeSubclasses: true },
          columns: [
            { id: "name", kind: "field", path: "name", heading: "SYSTEM NAME", widthMm: 62 },
            { id: "system_kind", kind: "field", path: "system_kind", heading: "SYSTEM KIND", widthMm: 48 },
            { id: "domain", kind: "field", path: "domain", heading: "DOMAIN", widthMm: 26 },
          ],
          filters: [],
          sort: [{ path: "domain", direction: "asc" }, { path: "name", direction: "asc" }],
          groups: [],
          grandTotals: false,
          itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.3, emptyText: "—" },
        },
      },
    },
    {
      type: "create_view",
      viewId: "sched-mep-systems-summary",
      name: "MEP Systems Schedule",
      viewType: "schedule",
      props: {
        discipline: "general",
        scheduleV2: {
          name: "MEP SYSTEMS BY SERVICE",
          source: { kind: "classes", classes: ["mep.system"], includeSubclasses: true },
          columns: [
            { id: "domain", kind: "field", path: "domain", heading: "DOMAIN", widthMm: 36 },
            { id: "system_kind", kind: "field", path: "system_kind", heading: "SERVICE", widthMm: 74 },
            { id: "count", kind: "field", path: "count", heading: "SYSTEMS", widthMm: 26, total: true },
          ],
          filters: [],
          sort: [{ path: "domain", direction: "asc" }, { path: "system_kind", direction: "asc" }],
          groups: [
            { path: "domain", header: false, footer: false, totals: false },
            { path: "system_kind", header: false, footer: false, totals: false },
          ],
          grandTotals: true,
          itemize: false,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.3, emptyText: "—" },
          footerNotes: ["For individual system names, see the MEP Systems Directory in the model."],
        },
      },
    },
    {
      type: "place_viewport",
      viewportId: "vp-g026-systems",
      sheetId: "sheet-g026",
      viewId: "sched-mep-systems-summary",
      center: { x: 565, y: 375 },
    },
  ]);

  // Sheet S-202 (#1208): a short precast parking ramp east of the parcel. Two 59.5 ft double tees and two
  // spandrels slope 5% (each end's top offset differs), and a 3 in topping slopes with them (one plane rising
  // east from its low edge). The plan shows the slope arrow; the section cuts the topping as a sloped band.
  // The tees are field-topped (12DT30+3, a 2 in. flange under the topping), and DT-R2 is cut down to 9'-6"
  // as an erection plan sizes the last tee of a bay; its stems stay 6 ft apart.
  const RAMP_X0 = 290 * FT;
  const RAMP_FT = 59.5;
  const RAMP_RISE = Math.round(RAMP_FT * 0.05 * FT);
  const rampPt = (xFt: number, yFt: number) => pt(RAMP_X0 + xFt * FT, yFt * FT);
  // The ramp's width: a 12 ft tee and one cut down to 9'-6".
  const RAMP_W_FT = 12 + 9.5;
  const rampBeam = (id: string, yFt: number, mark: string, section: string, startMm: number, flangeWidthMm?: number) =>
    showcasePrecastBeam(id, section, mark, rampPt(0, yFt), rampPt(RAMP_FT, yFt), startMm, "L1", startMm + RAMP_RISE, flangeWidthMm);
  m = runCmds(m, [
    rampBeam("ramp-dt-1", 6, "DT-R1", "12DT30+3", 0),
    rampBeam("ramp-dt-2", 12 + 9.5 / 2, "DT-R2", "12DT30+3", 0, 114 * IN),
    rampBeam("ramp-sp-s", -1 / 3, "SP-S", "SP60/8", 3 * FT),
    rampBeam("ramp-sp-n", RAMP_W_FT + 1 / 3, "SP-N", "SP60/8", 3 * FT),
    {
      type: "create_element", elementId: "ramp-topping", levelId: "L1", kind: "slab",
      placement: { kind: "area", outline: [rampPt(0, 0), rampPt(RAMP_FT, 0), rampPt(RAMP_FT, RAMP_W_FT), rampPt(0, RAMP_W_FT)], slope: { directionDeg: 0, rise: 0.05 } },
      size: { thicknessMm: Math.round(3 * IN) }, baseOffsetMm: Math.round(3 * IN), values: { mark: "RAMP TOPPING" },
    },
    {
      type: "create_view", viewId: "view-ramp-plan", name: "Parking Ramp — Framing Plan", viewType: "floor_plan",
      crop: { min: rampPt(-6, -6), max: rampPt(RAMP_FT + 6, 30) },
      props: { level: "Level 1", scale: 96, discipline: "structure" },
    },
    {
      type: "create_view", viewId: "view-ramp-sec", name: "Parking Ramp — Section Along the Ramp", viewType: "section",
      crop: { min: pt(-1 * FT, -4 * FT), max: pt((RAMP_FT + 6.5) * FT, 9 * FT) },
      props: {
        scale: 48,
        discipline: "structure",
        section: { start: rampPt(-4, 9), end: rampPt(RAMP_FT + 4, 9), depthMm: Math.round(20 * FT), direction: 1, referencingViewId: "view-ramp-plan", showInDisciplines: ["structure"] },
      },
    },
    {
      type: "create_view", viewId: "view-ramp-xsec", name: "Parking Ramp — Transverse Section", viewType: "section",
      crop: { min: pt(3 * FT, -4 * FT), max: pt(34 * FT, 9 * FT) },
      props: {
        scale: 48,
        discipline: "structure",
        section: { start: rampPt(38, 30), end: rampPt(38, -6), depthMm: Math.round(10 * FT), direction: 1, referencingViewId: "view-ramp-plan", showInDisciplines: ["structure"] },
      },
    },
    { type: "create_sheet", sheetId: "sheet-s202", number: "S-202", name: "SLOPED PRECAST PARKING RAMP", discipline: "structure", group: "Structural", sortOrder: 355 },
    { type: "place_viewport", viewportId: "vp-ramp-plan", sheetId: "sheet-s202", viewId: "view-ramp-plan", center: { x: 230, y: 190 } },
    { type: "place_viewport", viewportId: "vp-ramp-sec", sheetId: "sheet-s202", viewId: "view-ramp-sec", center: { x: 320, y: 430 } },
    { type: "place_viewport", viewportId: "vp-ramp-xsec", sheetId: "sheet-s202", viewId: "view-ramp-xsec", center: { x: 680, y: 430 } },
    {
      type: "create_text_note", itemId: "note-s202-ramp", ownerId: "sheet-s202", at: { x: 470, y: 110 }, width: 250, textSize: 2.3,
      paragraphs: [
        { runs: [{ text: "SLOPED RAMP FRAMING", bold: true }] },
        { runs: [{ text: "1. DOUBLE TEES DT-R1, DT-R2: 12DT30+3 FIELD-TOPPED (2\" FLANGE), 59'-6\" LONG, TOP RISING 5% (2'-11 3/4\") FROM LEVEL 1 AT THE WEST END. DT-R2 CUT DOWN TO 9'-6\" WIDE, STEMS 6'-0\" APART AS DT-R1." }] },
        { runs: [{ text: "2. SPANDRELS SP-S, SP-N: 8\" × 5'-0\", FOLLOWING THE SAME SLOPE, TOP 3'-0\" ABOVE THE TEES." }] },
        { runs: [{ text: "3. TOPPING: 3\" CAST-IN-PLACE, ONE PLANE RISING 5% EAST, 3\" ABOVE LEVEL 1 ALONG ITS LOW EDGE." }] },
        { runs: [{ text: "4. BEAM VOLUME USES SECTION AREA × PLAN LENGTH FOR PLUMB ENDS. TOPPING IS MEASURED SEPARATELY." }] },
        { runs: [{ text: "SYNTHETIC DEMO FRAMING: NOT FOR CONSTRUCTION.", bold: true }] },
      ],
    },
  ]);

  // Snapshot the actual L1 header against the nominal wall faces without
  // adding a blanket wall-only policy to unrelated distribution runs.
  const headerId = dcwL1Header();
  const headerCheck = evaluateRoutingZones(m, {
    segmentIds: [headerId], onlyRuleIds: ["sample.header"],
    rules: [{ id: "sample.header", label: "Wet wall fit", severity: "warning",
      citation: { source: "Showcase coordination example" }, appliesTo: { domains: ["pipe"] },
      allowedZones: ["wall_cavity"], wallFaceClearanceMm: 5 }],
  });
  // Compare the same header against a hypothetical pair in a disposable
  // model snapshot. These walls never become part of the campus.
  const headerY = Math.round(20.6 * FT);
  const option = runCmds(m, [
    wall("option-a", "L1", 0, headerY - 125, 6000, headerY - 125, 100, 3000, "type-wall-interior"),
    wall("option-b", "L1", 0, headerY + 125, 6000, headerY + 125, 100, 3000, "type-wall-interior"),
  ]);
  const chaseCheck = evaluateRoutingZones(option, {
    segmentIds: [headerId], onlyRuleIds: ["sample.chase"],
    rules: [{ id: "sample.chase", label: "Two-wall chase", severity: "warning",
      citation: { source: "Showcase coordination example" }, appliesTo: { domains: ["pipe"] },
      allowedZones: ["service_chase"], serviceChases: [{ wallIds: ["option-a", "option-b"], maxGapMm: 150, clearanceMm: 10 }] }],
  });
  // The paver strip on A-101 is a confirmed zone, independent of the slab's outline.
  const paverPoint = (x: number, y: number) => ({ x: measure("length", x, "mm"), y: measure("length", y, "mm") });
  const pavers = floorFinishEntry(m, {
    confirmed: true, phaseId: "phase-new", finishIds: ["slab-l1-apron"],
    target: { zone: { levelId: "L1", outline: [
      paverPoint(6000, -1676), paverPoint(9000, -1676), paverPoint(9000, -676), paverPoint(6000, -676),
    ] } },
  });
  // Sheet G-027 (#1128): the project's own check rule settings, kept in the model as the "Project"
  // `lint_settings` record, so every check of the Showcase (the Coordination pane, a script, the tool
  // server) starts from them. The sheet prints the same settings the record holds.
  m = runCmds(m, [
    { type: "save_catalog_entry", entry: pavers },
    { type: "save_catalog_entry", entry: { type: "lint_settings", name: "Project", note: SHOWCASE_RULE_SETTINGS_NOTE, rules: SHOWCASE_RULE_SETTINGS } },
    { type: "create_sheet", sheetId: "sheet-g027-rules", number: "G-027", name: "CHECK RULE SETTINGS", discipline: "general", group: "Coordination", sortOrder: 814 },
    { type: "add_drawing_item", itemId: "g027-frame", ownerId: "sheet-g027-rules", shape: "rect", points: [{ x: 20, y: 20 }, { x: 336, y: 230 }] },
    { type: "add_drawing_item", itemId: "g027-hdr-rule", ownerId: "sheet-g027-rules", shape: "line", points: [{ x: 20, y: 36 }, { x: 336, y: 36 }] },
    { type: "create_text_note", itemId: "note-g027-rules", ownerId: "sheet-g027-rules", at: { x: 28, y: 26 }, width: 300, textSize: 3.9,
      paragraphs: [
        { runs: [{ text: "PROJECT CHECK RULE SETTINGS  •  KEPT IN THE MODEL", bold: true }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "WHAT THIS PROJECT CHANGED", bold: true }] },
        ...Object.entries(SHOWCASE_RULE_SETTINGS).map(([ruleId, setting]) => ({ runs: [{ text: `• ${ruleId}: ${showcaseRuleSettingWords(setting)}` }] })),
        { runs: [{ text: "" }] },
        { runs: [{ text: "HOW IT WORKS", bold: true }] },
        { runs: [{ text: "• Settings merge firm, then project, then a session's own. The later one wins rule by rule." }] },
        { runs: [{ text: "• They are a record in the model: a branch has its own, a change is one undo, and every check starts from them." }] },
        { runs: [{ text: "• Set them in Manage, Coordination, Rules (open a rule), or from a script with checks.configureRules. List them with checks.rules." }] },
        { runs: [{ text: "• A script's change is a staged edit: nothing is saved until a person approves the preview." }] },
        { runs: [{ text: `• Basis: ${SHOWCASE_RULE_SETTINGS_NOTE}` }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "FLOOR FINISH   /   A-101", bold: true }] },
        { runs: [{ text: "The 3 m × 1 m strip at the south edge of the limestone apron must stay covered. Preview an edit to see any gap before saving." }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "WET WALL   /   L1 COLD WATER HEADER AT SETUP", bold: true }] },
        { runs: [{ text: `${headerId}   •   ${headerCheck.checkedSegments === 0 ? "Unchecked" : headerCheck.violations.length ? "Review route" : "Fits"}   •   Sample allowance of 5 mm from the outside surface to each wall face.` }] },
        { runs: [{ text: "Run checks.routingZones with wallFaceClearanceMm set to 5. Review fittings and framing separately." }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "SERVICE CHASE   /   TWO-WALL OPTION FOR THE SAME HEADER", bold: true }] },
        { runs: [{ text: `${chaseCheck.checkedSegments === 0 ? "Unchecked" : chaseCheck.violations.length ? "Review route" : "Fits"}   •   Hypothetical walls centered around the header, 150 mm clear between faces, with 10 mm reserved around the pipe.` }] },
        { runs: [{ text: "Use the service-chase script example to compare centered and offset insulated pipes." }] },
      ],
    },
  ]);

  // Sheet M-213: two typical-floor HVAC schematics placed from the size they print at (a live diagram takes no drawing scale).
  m = runCmds(m, showcaseSchematicFitViews());
  m = runCmds(m, showcaseSchematicFitSheet(m));
  // Sheet M-217: its two schematics draw only the M-217 unit (hints.roots), so systems built before or after stay off them.
  m = runCmds(m, showcaseAirSchematicFitSheet(m));
  // Its plan: three diffusers tagged as Tag all places them; each damper 1'-6" up the branch keeps its mark, clear of the tag.
  m = runCmds(m, showcaseAirSchematicFitPlanTags(m));

  // Sheet A-1096: a fountain basin and sump pit below Level 1 in a 3D view fitted to their floors, with the
  // model's default 3D box (a foot past its deepest body) printed from the model as it stands here.
  m = runCmds(m, showcaseSunkenBasin());
  m = runCmds(m, showcaseSunkenBasinSheet(m));

  // M-404: a supply fan's external static pressure with the sound attenuator, balancing damper and diffuser on
  // the path counted from the pressure drop entered for each, and the diffuser with nothing entered named instead.
  m = runCmds(m, showcaseDuctPressureRuns(m));
  m = runCmds(m, showcaseDuctPressureBranch(m));
  m = runCmds(m, showcaseDuctPressureAttenuator(m));
  m = runCmds(m, showcaseDuctPressureDamper(m));
  m = runCmds(m, showcaseDuctPressureValues());

  // M-405: two ceiling returns with lined elbows, up and over, with what each takes off per octave band, the unit
  // noise left in the office and the speech carried between the offices, read live from the ducts drawn.
  m = runCmds(m, showcaseLinedReturnRuns());
  m = runCmds(m, showcaseLinedReturnSheet(m));

  // Sheet A-1090: a line-of-sight study of the rooftop equipment from the street, computed last so every
  // screen, tree and building in the Showcase stands between the eye and the equipment.
  m = runCmds(m, showcaseSightlines(m));
  // Sheet G-912: a partition brought in from an IFC file, landed as the importer lands it, keeping every property and
  // quantity set the file gave it; the sheet's table is read from the wall.
  m = showcaseKeptIfcWall(m);
  m = runCmds(m, showcaseKeptIfcDataSheet(m));
  // Sheet G-913: an architect's linked IFC as a script reads it: rooms by number and name on their own outline, and
  // walls, windows and doors with what the file states about the envelope.
  m = runCmds(m, showcaseLinkedRoomDataSheet());
  // Sheet G-918: the same linked file printed twice in 3D, the second view hiding one of its two exterior walls by
  // GlobalId while the other, of the same category and type, still prints.
  m = runCmds(m, showcaseHiddenLinkedElementsSheet());
  // Sheet G-923: a linked element with no properties; the panel's advice names the program the file says wrote it.
  m = runCmds(m, showcaseLinkedPropertiesAdviceSheet());
  // Sheet G-914: a wall and a slab from an IFC file whose openings nothing fills, landed as the importer lands them:
  // the wall's openings are its own, the slab's are holes in it.
  m = showcaseIfcHoles(m);
  m = runCmds(m, showcaseIfcHolesSheet());
  // Sheet G-916: rooms brought in from an IFC file keep their height and their floor's offset from the storey, and a
  // room drawn with more corners than a room keeps comes in cut to fewer within tolerance.
  const ifcRooms = showcaseIfcRooms(m);
  m = runCmds(ifcRooms.model, showcaseIfcRoomsSheet(ifcRooms.model, ifcRooms.notes));

  // Sheet G-921: site objects shaped by a free-form mesh in their IFC file, each kept exactly as a mesh file.
  m = showcaseIfcMeshParts(m);
  m = runCmds(m, showcaseIfcMeshSheet(m));
  // Sheet A-1099: path of travel from each Level 1 room to its exterior doors, past every wall, desk and table placed above.
  m = runCmds(m, showcasePathOfTravel(m));
  // E-203: compare a one-door scenario against the schedule without narrowing the building-wide check.
  const egressGrid = { gridSpacingFt: 2, workplaneHeightIn: 0 };
  const allDoors = evaluateEgressPhotometrics(m, egressGrid);
  const selected = evaluateEgressPhotometrics(m, { ...egressGrid, exitDoorIds: ["d-101"] });
  const pad = selected.paths.find((path) => path.pathId === "egress_discharge:d-101");
  const reading = pad && pad.evidence.status !== "not_checked"
    ? `D101 minimum across ${pad.gridPoints.length} points: ${pad.minFc} fc initially and ${pad.minFc90Min} fc after 90 minutes.`
    : "D101 lighting was not checked. Review the door and emergency fixture data.";
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-e203-designated-exits", ownerId: "sheet-e203", at: { x: 380, y: 305 }, width: 166, textSize: 2.8,
    paragraphs: [
      { runs: [{ text: "DESIGNATED EXIT LIGHTING  /  SAMPLE AT MODEL CREATION", bold: true }] },
      { runs: [{ text: `The schedule samples ${allDoors.coverage.exitDoors.sampled.length} exterior door pads. Selecting D101 alone samples ${selected.coverage.exitDoors.sampled.length}. ${reading}` }] },
      { runs: [{ text: "Try a projecting exit over a buried slab in egress-designated-exits." }] },
    ],
  }]);
  // M-301: the loads and airflows of the rooms RTU-1 serves, calculated from the finished model.
  m = runCmds(m, showcaseDesignDayLoads(m));
  // M-301: 201 Conference's winter heating duty and heat pump input, worked last from the finished model.
  m = runCmds(m, [showcaseHeatingDutyNote(m)]);
  // M-304: the finished envelope checked against IECC 2021 C402 as a Group R building in climate zone 1A (an alternate).
  m = runCmds(m, showcaseEnvelopeCodeSheet(m, ARCH_HIDE_MEP, { min: pt(-2 * FT, -2 * FT), max: pt(W_ALL + 2 * FT, D_ALL + 2 * FT) }));
  // Model the ceiling return over room 103 before the M-309 and M-305 energy snapshots.
  m = runCmds(m, showcaseReturnPlenum());

  m = addPresentationFlythrough(m);
  m = runCmds(m, showcaseStructural3dDisciplineCommands());
  // G-029: path-traced stills a script asked the server for (rendering.renderStill), placed as sheet pictures:
  // the campus hero in sun, and the A-1102 amenity deck at dusk lit by its glowing lights.
  m = runCmds(m, showcasePresentationRenderSheet());
  // M-307: a synthetic linked wing's walls and windows drawn as analytical stand-ins (building.thermalShellFromLink),
  // and the rooms they close. No space is placed, so the wing joins none of the building's loads or checks.
  m = runCmds(m, showcaseThermalShell());
  m = runCmds(m, showcaseThermalShellSheet(m));
  // M-308: a rooftop unit type with published capacity tables, checked at three humidity setpoints.
  m = runCmds(m, showcaseUnitSelectionSheet());
  // M-309: RTU-1's return path in the energy export.
  m = runCmds(m, showcaseReturnPlenumSheet(m));
  // M-312: the M-308 unit placed on no duct system, and its airside schematic with the air states solved from the load it keeps.
  m = runCmds(m, showcaseUnitSchematicView());
  m = runCmds(m, showcaseUnitSchematicSheet(m));
  // M-310: the building's load calculation report as live tables (mechanical.placeLoadReport).
  m = runCmds(m, showcaseLoadReportSheet());
  // M-313: four rooftop unit types checked against IECC 2021 C403, one of them a size over the economizer limit. The types are saved, not placed.
  m = runCmds(m, showcaseEnergyCodeEdits());
  m = runCmds(m, showcaseEnergyCodeSheet(m));
  // Read the finished campus so all placed fixtures participate, including later studies.
  const check = requiredFixturesOf(m, {
    occupantLoad: 20, occupantLoadSource: "Synthetic exercise G-001",
    table: { source: "Synthetic fixture table A", rows: [
      { fromOccupants: 0, required: { wc: 1, lavatory: 1 } },
      { fromOccupants: 16, required: { wc: 2, lavatory: 1 } },
    ] },
  });
  m = runCmds(m, [{
    type: "create_text_note", itemId: "note-p001-fixture-count", ownerId: "sheet-p001",
    at: { x: 45, y: 108 }, width: 340,
    paragraphs: [
      { runs: [{ text: "SHOWCASE EXERCISE / FIXTURE COUNTS", bold: true }] },
      { runs: [{ text: `${check.occupantLoadSource}, ${check.occupantLoad} occupants. ${check.tableSource}, row from ${check.row}. Campus at ${check.phaseId} — ${check.status}.` }] },
      ...check.groups.map(g => ({ runs: [{ text: `${g.group.toUpperCase()} (${g.designators.join(", ")}). ${g.required} required, ${g.modelled ?? "unknown"} modelled — ${g.status}.` }] })),
      { runs: [{ text: "For the shortfall case, run fixture-count-review on a new model. Verify the adopted table and fixture eligibility with a licensed reviewer." }] },
    ],
  }]);

  // Synthetic high-lift door example: its headroom zone catches the duct while
  // the duct clears each fixed horizontal track by 70 mm vertically.
  m = runCmds(m, [
    { type: "create_element_type", typeId: "showcase-ohdoor-high-lift", name: "Synthetic 15 in high-lift sectional door", classId: "arch.sectional_door", forKinds: ["opening"], size: { widthMm: 3000, heightMm: 2400 }, values: {
      "architecture.sectional_track_radius_mm": 381,
      "architecture.sectional_lift_type": "high_lift",
      "architecture.sectional_section_count": 4,
      "architecture.sectional_operator": "jackshaft",
      "architecture.keep_out_headroom_mm": 900,
      "architecture.keep_out_backroom_mm": 2400 - 381,
      "architecture.keep_out_sideroom_left_mm": 381,
      "architecture.keep_out_sideroom_right_mm": 381,
      "architecture.keep_out_operator_service_mm": 700,
      "architecture.keep_out_operator_side": "right",
    } },
    { type: "create_element", elementId: "showcase-ohdoor-wall", kind: "wall", levelId: "L1", size: { thicknessMm: 200, heightMm: 5000 }, placement: { kind: "line", start: pt(100000, 50000), end: pt(112000, 50000) } },
    ...sectionalDoorCommands({ type: "create_hosted", elementId: "showcase-ohdoor-door", kind: "opening", openingType: "door", mark: "OH-1", hostId: "showcase-ohdoor-wall", s: 6000, side: 1, typeId: "showcase-ohdoor-high-lift", size: { widthMm: 3000, heightMm: 2400 }, values: { "opening.cut_start_mm": 40, "opening.cut_end_mm": 75, "opening.cut_above_mm": 90 } }),
    ...sectionalDoorCommands({ type: "create_hosted", elementId: "showcase-ohdoor-control", kind: "opening", openingType: "door", mark: "OH-2", hostId: "showcase-ohdoor-wall", s: 10000, side: 1, typeId: "showcase-ohdoor-high-lift", size: { widthMm: 3000, heightMm: 2400 } }),
    // Edit the shared type after placement, as a designer would in a schedule.
    { type: "set_element_values", elementIds: ["showcase-ohdoor-high-lift"], values: { "architecture.sectional_section_count": 6 } },
    { type: "route_run", idPrefix: "showcase-ohdoor-duct", levelId: "L1", domain: "duct", size: { shape: "rect", width: 600, height: 400 }, elevationMm: 3300, insulation: null, system: { id: OVERHEAD_DOOR_SUPPLY_SYSTEM, kind: "supply_air", name: "Supply air" }, points: [pt(104300, 51000), pt(107700, 51000)] },
    // A coordination plan must show the overhead run. The architectural
    // floor-plan template deliberately hides it. Cut through the right track.
    { type: "create_view", viewId: "view-ohdoor-high-lift", name: "Overhead duct at door OH-1", viewType: "floor_plan",
      crop: { min: pt(103700, 48100), max: pt(112300, 54300) },
      props: { level: "Level 1", scale: 24, discipline: "mechanical", viewTopMm: 5000, cutHeightMm: 1200, visualStyle: "hidden_line" } },
    { type: "create_view", viewId: "view-ohdoor-track-section", name: "OH-1 • Section through the track", viewType: "section",
      crop: { min: pt(0, -300), max: pt(4000, 4400) },
      props: { scale: 12, discipline: "mechanical",
        section: { start: pt(107525, 49500), end: pt(107525, 53500), direction: 1, depthMm: 450, referencingViewId: "view-ohdoor-high-lift" } } },
    { type: "create_view", viewId: "view-ohdoor-panels", name: "OH-1 and OH-2 after shared type edit", viewType: "elevation",
      crop: { min: pt(0, -150), max: pt(8600, 2850) },
      props: { scale: 32, discipline: "architecture",
        section: { start: pt(103700, 49000), end: pt(112300, 49000), direction: 1, depthMm: 1400 } } },
    { type: "create_sheet", sheetId: "sheet-a109", number: "A-109", name: "HIGH-LIFT GARAGE DOOR CLEARANCES", discipline: "architecture", group: "Architectural", sortOrder: 109 },
    { type: "place_viewport", viewportId: "vp-ohdoor-high-lift", sheetId: "sheet-a109", viewId: "view-ohdoor-high-lift", center: { x: 207, y: 300 } },
    { type: "place_viewport", viewportId: "vp-ohdoor-section", sheetId: "sheet-a109", viewId: "view-ohdoor-track-section", center: { x: 585, y: 245 } },
    { type: "place_viewport", viewportId: "vp-ohdoor-panels", sheetId: "sheet-a109", viewId: "view-ohdoor-panels", center: { x: 207, y: 85 } },
    { type: "create_text_note", itemId: "note-ohdoor-high-lift", ownerId: "sheet-a109", at: { x: 55, y: 488 }, width: 300, textSize: 4, paragraphs: [
      { runs: [{ text: "OH-1   /   SUPPLY DUCT IN THE HEADROOM ZONE", bold: true }] },
      { runs: [{ text: "The 600 × 400 mm duct clears the track by 70 mm but extends 200 mm into the reserved headroom. Coordinate the route before installation." }] },
      { runs: [{ text: "Illustrative dimensions. Verify track geometry and required clearances with the selected manufacturer." }] },
    ] },
    { type: "create_text_note", itemId: "note-ohdoor-levels", ownerId: "sheet-a109", at: { x: 430, y: 488 }, width: 270, textSize: 4, paragraphs: [
      { runs: [{ text: "OH-1 AND OH-2   /   TYPE EDIT FROM 4 TO 6 PANELS", bold: true }] },
      { runs: [{ text: "Headroom limit   3300 mm     /     Bottom of duct   3100 mm" }] },
      { runs: [{ text: "Top of track   3030 mm     /     Door head   2400 mm" }] },
      { runs: [{ text: "Both doors are 3000 × 2400 mm. OH-1 has 40 mm left, 75 mm right and 90 mm head lining. OH-2 fits its opening without lining." }] },
    ] },
  ]);

  // Build M-404 last so its SF-1 schematic can exclude every other duct system,
  // including standalone coordination studies such as A-109.
  m = runCmds(m, showcaseDuctPressureSheet(m));

  // M-701: control points tagged on the schematic and listed beside it, from the same records. Last, so its
  // equipment joins none of the building's calculations above.
  m = runCmds(m, showcaseControlPointEquipment(m));
  m = runCmds(m, showcaseControlPoints(m));
  m = runCmds(m, showcaseControlPointViews());
  m = runCmds(m, showcaseControlPointSheet(m));

  // BA-102, BA-103 and BA-201 to BA-205: sequences of operation from step records and control points.
  for (const stage of SEQUENCE_STAGES) m = runCmds(m, stage(m));
  // M-305: the zone each HVAC unit goes to in the energy export, and every unit it can't map, from the finished model.
  m = runCmds(m, showcaseHvacZonesSheet(m));
  // BA-105: RTU-1's recorded EnergyPlus run. Last, so it is the run of the finished campus.
  return runCmds(m, showcaseUnitEnergy(m));
}

/** The Showcase presentation flythrough: shots framed by the saved realistic views, captions, title cards and a soundtrack. */
export const SHOWCASE_FLYTHROUGH_VIEW_ID = "view-3d-flythrough-campus";

const SHOWCASE_FLYTHROUGH_SHOTS: readonly { readonly viewId: string; readonly label: string; readonly caption: string; readonly holdSec?: number }[] = [
  { viewId: "view-3d-hero", label: "Campus aerial", caption: "Showcase Campus: Building A studios and offices, Building B data center" },
  { viewId: "view-3d-realistic-exterior", label: "Building A entry", caption: "Building A at golden hour: the entry facade and plaza", holdSec: 2 },
  { viewId: "view-3d-walkthrough-reception", label: "Reception", caption: "Reception and lounge, warm evening light", holdSec: 2 },
  { viewId: "view-3d-walkthrough-studio", label: "Design studio", caption: "Design studio: open benching under daylight", holdSec: 1.5 },
  { viewId: "view-3d-walkthrough-conference", label: "Conference", caption: "Level 2 conference room overlooks the mezzanine", holdSec: 1.5 },
  { viewId: "view-3d-data-center", label: "Building B", caption: "Building B: Tier III data hall with 2N cooling", holdSec: 2 },
];

/** Soundtrack served by the local demo server (`npm run demo`): a short synthetic theme generated for the demo. */
export const SHOWCASE_FLYTHROUGH_SOUNDTRACK_URI = "/media/showcase-flythrough-theme.ogg";

function addPresentationFlythrough(model: ModelState): ModelState {
  // The same storyboard rendering.saveFlythrough saves: each shot is a saved realistic view's camera and light.
  const shots = SHOWCASE_FLYTHROUGH_SHOTS.map((shot, i) => {
    const view = model.elements[shot.viewId];
    if (view?.kind !== "view") throw new Error(`showcase: missing ${shot.viewId}`);
    const cam = viewCamera3d(model, view);
    if (!cam) throw new Error(`showcase: ${shot.viewId} has no camera`);
    return {
      timeSec: i * 5,
      eyeMm: cam.eye,
      targetMm: cam.target,
      fovDeg: Math.min(110, Math.max(15, cam.fovDeg)),
      easing: "ease_in_out" as const,
      label: shot.label,
      caption: shot.caption,
      ...(shot.holdSec ? { holdSec: shot.holdSec } : {}),
      ...(view.props?.atmosphere ? { atmosphere: view.props.atmosphere } : {}),
    };
  });
  const flythrough = flythroughSchema.parse({
    fps: 30,
    shots,
    titleCards: [
      { title: "Showcase Campus", subtitle: "Presentation flythrough · synthetic demo model", durationSec: 3, atShot: 0 },
      { title: "Made with MutinyBIM", subtitle: "Saved from a script with rendering.saveFlythrough", durationSec: 2.5, atShot: shots.length },
    ],
    soundtrack: {
      uri: SHOWCASE_FLYTHROUGH_SOUNDTRACK_URI,
      title: "Showcase theme (synthetic)",
      credit: "Generated for the MutinyBIM demo, Apache-2.0",
      volume: 0.7,
      fadeInSec: 1.5,
      fadeOutSec: 2.5,
    },
  });
  const first = flythrough.shots[0]!;
  const hero = model.elements["view-3d-hero"];
  if (hero?.kind !== "view") throw new Error("showcase: missing view-3d-hero");
  const shotLines = SHOWCASE_FLYTHROUGH_SHOTS.map((shot, i) => ({ runs: [{ text: `${i + 1}. ${shot.label}${shot.holdSec ? ` (hold ${shot.holdSec} s)` : ""}: "${shot.caption}"` }] }));
  return runCmds(model, [
    {
      type: "create_view",
      viewId: SHOWCASE_FLYTHROUGH_VIEW_ID,
      name: "3D Flythrough — Showcase Campus Presentation",
      viewType: "three_d",
      props: { discipline: "architecture", visualStyle: "realistic", projection: "perspective", detailLevel: "fine", scale: 240, flythrough, ...(first.atmosphere ? { atmosphere: first.atmosphere } : {}) },
    },
    {
      type: "set_3d_view_camera",
      viewId: SHOWCASE_FLYTHROUGH_VIEW_ID,
      camera: { eye: first.eyeMm, target: first.targetMm, up: { x: 0, y: 0, z: 1 }, fovDeg: first.fovDeg, orthoHeightMm: Math.round(110 * FT) },
      projection: "perspective",
    },
    // The campus hero's 3D box, so the sheet viewport frames the campus rather than the whole site.
    ...(hero.props?.cropBox3d ? [{ type: "set_3d_crop_box" as const, viewId: SHOWCASE_FLYTHROUGH_VIEW_ID, box: hero.props.cropBox3d }] : []),
    // Sheet G-028: the flythrough's opening frame and its storyboard. Render Export plays and exports it.
    { type: "create_sheet", sheetId: "sheet-g028-flythrough", number: "G-028", name: "PRESENTATION FLYTHROUGH STORYBOARD", discipline: "general", group: "Presentation", sortOrder: 815 },
    { type: "place_viewport", viewportId: "vp-g028-flythrough", sheetId: "sheet-g028-flythrough", viewId: SHOWCASE_FLYTHROUGH_VIEW_ID, center: { x: 225, y: 170 } },
    { type: "create_text_note", itemId: "note-g028-storyboard", ownerId: "sheet-g028-flythrough", at: { x: 445, y: 30 }, width: 170, textSize: 3.2,
      paragraphs: [
        { runs: [{ text: "PRESENTATION FLYTHROUGH  •  SAVED IN THE MODEL", bold: true }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: `OPENING CARD: "Showcase Campus" (3 s)`, bold: true }] },
        ...shotLines,
        { runs: [{ text: `END CARD: "Made with MutinyBIM" (2.5 s)`, bold: true }] },
        { runs: [{ text: "" }] },
        { runs: [{ text: "HOW IT WORKS", bold: true }] },
        { runs: [{ text: "• Each shot is a saved realistic 3D view's camera and light. Captions burn into the video from their shot until the next." }] },
        { runs: [{ text: "• Open 3D, Render & Export, Flythrough: pick this flythrough to preview it or export WebM with its soundtrack, or PNG frames." }] },
        { runs: [{ text: "• A script saves the same thing with rendering.saveFlythrough and reads it back with rendering.flythroughs." }] },
        { runs: [{ text: "• The viewport shows the opening shot from the view's 3D box." }] },
      ],
    },
  ]);
}
