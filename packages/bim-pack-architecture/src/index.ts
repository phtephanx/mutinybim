/**
 * `@permitzip/bim-pack-architecture`: the Architecture add-on (namespace
 * `architecture`, first-party). Grids, walls, doors, windows, openings,
 * floors, ceilings, roofs, columns and stairs with their types, built only
 * through the add-on contract; the kernel imports nothing from it.
 */
export { sprinkleredDecision, sprinkleredEvidence, type SprinklerEvidenceState, type SprinkleredReport, type SprinkleredSpec } from "./sprinklered";
export { evaluateExitWidth, type ExitMeasurement, type ExitWidthSpec, type ExitWidthRow, type ExitWidthReport } from "./exit-width";
export { checkInsulationPenetration, checkInsulationFit, type InsulationPenetrationSpec, type InsulationPenetrationResult, type InsulationFitSpec, type InsulationFitResult } from "./insulation";
export { evaluateFloorFinishCoverage, type FloorFinishCoverage, type FloorFinishCoverageSpec } from "./floor-finish-coverage";
export { checkStairArrival, type StairArrivalResult } from "./stair-arrival";
export { STAIR_ARRIVAL_RULE } from "./stair-arrival-rule";
export { INSULATION_THICKNESS, RAFTER_INSULATION_KIND } from "./rafter-insulation";
export { DOOR_CLEARANCE_RULE, DOOR_CLEARANCE_RULES, EXTERIOR_DOOR_LANDING_RULE, DOOR_LANDING_BASES, doorLandingOf, type DoorLandingBasis } from "./door-clearance-rule";
export {
  BUILDING_CODE_CHECKS, CODE_EDITION, GARAGE_CLEAR_HEIGHT_RULE, GARAGE_OPENNESS_RULE, GARAGE_VEHICLE_BARRIER_RULE, GUARD_HEIGHT_RULE,
  STAIR_FLIGHT_RISE_RULE, STAIR_HEADROOM_RULE, STAIR_LANDING_RULE, STAIR_RISER_TREAD_RULE, STAIR_WIDTH_RULE, isVehicleSlab, scanEdge, tierOpenness, vehicleDeckGroups,
  type BuildingCodeCheck, type CodeCheckItem, type CodeMarker, type CodeParams, type CodeStatus, type EdgeScan, type TierOpenness,
} from "./building-code";
export { BUILDING_CODE_RULES, BUILDING_CODE_UNVERIFIED_RULE, reviewBuildingCode, type BuildingCodeReviewOptions } from "./building-code-rules";
export { lintScene, modelScene, spansAt, type CodeScene, type CodeSolid } from "./building-code-geometry";
export { ARCHITECTURE_PACK, ARCHITECTURE_CONTRIBUTIONS, ARCHITECTURE_KIND_ROWS } from "./pack";
export {
  ARCHITECTURE_LINKED_PLAN_DISPLAY,
  DEFAULT_DOOR_OPERATION_SYMBOL_MAP,
  DEFAULT_LINKED_DOOR_SYMBOL_CONFIG,
  createArchitectureDoorDisplayRow,
  synthesizeLinkedDoorPlanSymbol,
  type LinkedDoorPlanSymbolConfig,
  type LinkedDoorSymbolKind,
} from "./linked-plan-display";
export { ARCHITECTURE_CLASSES } from "./classes";
export { encodeGlazingDividers, readGlazingDividers, type GlazingDividers } from "./glazing-dividers";
export { ARCHITECTURE_PARAMETER_SET, GLAZED_LEAF_KEY, GLAZING_DIVIDERS_KEY, DOOR_HANDINGS, DOOR_HANDING_KEY, DOOR_OPERATIONS, DOOR_POCKET_KEY, DOOR_SWING_DIRECTIONS, DOOR_SWING_KEY, RAILING_STYLES, ROOM_BOUNDING_KEY, SMOKE_BARRIER_KEY, WINDOW_PARTITIONING, WINDOW_PARTITIONING_KEY } from "./parameters";
export { sectionalDoorCommands } from "./sectional-placement";
export { newCasedOpeningValues } from "./opening-dimensions";
export { POCKET_OPERATIONS, ARCHITECTURE_PLAN_GRAPHICS, CASED_OPENING_PLAN_GRAPHICS, DOOR_PLAN_GRAPHICS, WINDOW_PLAN_GRAPHICS, DOOR_OPERATION_KEY, doorLeafSweeps, type DoorLeafSweep, flipDoorOperation, isPocketDoor, resolveDoorHanding, resolveDoorOperation, resolveDoorSide } from "./graphics";
export { COMPONENT_FOOTPRINTS_KEY, COMPONENT_FOOTPRINT_PLAN_GRAPHICS, COMPONENT_FOOTPRINT_VIEW_ROW, componentFootprintsOf, type ComponentFootprints } from "./component-footprints";
export { ROOF_KIND, STAIR_KIND, ROOF_KIND_ROW, STAIR_KIND_ROW, MAX_RISER_MM, asRoof, asStair, stairGeometry, stairLayout, roofBlocks, roofPlane, roofFacets, roofFaceAt, ROOF_SURFACE_FACE_ROW, type RoofRecord, type StairRecord, type StairForm, type StairTurn, type StairGeometry, type StairLayout, type StairFlightLayout, type StairLandingLayout, type RoofSlope, type RoofFacet } from "./kinds";
export { RAILING_KIND, RAILING_KIND_ROW, RAILING_STYLE_KEY, RAILING_HEIGHT_KEY, RAILING_POST_SPACING_KEY, RAILING_BALUSTER_SPACING_KEY, RAILING_HANDRAIL_KEY, RAILING_PATH_KEY, RAILING_PATH_MAX_POINTS, IBC_COMMERCIAL_GUARD_MM, IBC_RESIDENTIAL_GUARD_MM, IBC_MAX_OPENING_MM, DEFAULT_POST_SPACING_MM, DEFAULT_BALUSTER_SPACING_MM, asRailing, encodeRailingPath, parseRailingPath, railingPath, railingPathClosed, railingPathForDrawing, railingPlacementEnd, railingSpec, railingCompliance, railingClassParts, type RailingRecord, type RailingStyle, type RailingSpec, type RailingCompliance } from "./railing";
export { SWEEP_KIND, SWEEP_KIND_ROW, SWEEP_PATH_KEY, SWEEP_SECTION_KEY, SWEEP_SECTION_MAX_LENGTH, asSweep, encodeSweepPoints, parseSweepPoints, sweepBody, sweepClosed, sweepLengthMm, sweepPath, sweepSectionSize, TRIM_PROFILE_SHAPES, trimProfileSection, type SweepRecord, type TrimProfileShape } from "./sweep";
export { CREATION_ONLY_VALUES, creationOnlyValueRefusal } from "./creation-only";
export { ARCHITECTURE_RATINGS, FIRE_RESISTANCE_RATING, SMOKE_BARRIER_RATING, FIRE_RESISTANCE_KEY, DOOR_FIRE_RATING_KEY, ratingHours } from "./ratings";
// Plain data for host screens (tab ids, labels, slots); a host imports `ADDON_UI` under its own name.
export { ARCHITECTURE_FIELD_PROVIDER } from "./fields";
export { ARCHITECTURE_IFC_RELATIONS, OPENING_IFC_RELATIONS, ROOF_IFC_RELATIONS, STAIR_IFC_RELATIONS } from "./ifc";
export { ADDON_UI } from "./ui";
export { ARCHITECTURE_BODIES, CASED_OPENING_BODY, DOOR_BODY, WINDOW_BODY, RAILING_BODY, FRAME_DEPTH_KEY } from "./bodies";
export { ARCHITECTURE_SCHEDULE_TEMPLATES, DOOR_SCHEDULE, WINDOW_SCHEDULE, WALL_TYPES_SCHEDULE } from "./schedules";
export { ARCHITECTURE_STARTER_TYPES } from "./starter-types";
export { ARCHITECTURE_MATERIALS } from "./materials";
export { ARCHITECTURE_LAYER_SETS } from "./layer-sets";
export { acousticPanel, TREATMENT_GROUP, treatmentTakeoff, type AcousticPanelSpec, type AcousticReport } from "./acoustic-treatment";
export { TREATMENT_SCHEDULE } from "./schedules";
export { reflectionPaths, exchangeTreatment, type ReflectionStudy } from "./reflection-paths";
export { roomResponse, previewImpulse, type ResponsePreview } from "./room-response";
export { MAX_WAVE_BYTES, readMonoWave, earlyTrace, octaveDecay, type MonoWave } from "./response-import";
export { listeningMap, compareListeningMaps, samePositions, type ListeningMap, type ListeningStudy, type ListeningChange } from "./listening-map";
export { readFieldSummary, checkReadingFile, reviewReading, compareDecay, type FieldReading } from "./field-review";
export { floorFinishEntry, reviewFloorFinishChange, type FloorFinishConfirmation, type FloorFinishReview } from "./floor-finish-guard";
