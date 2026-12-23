import { guardKitNamespaces } from "./kit-ctx";

export * from "./define";
export * from "./determinism";
export { scriptRefusalOf, scriptRefusalSchema, type ScriptRefusal, type ScriptRepairHint } from "./refusal";
export * from "./next-step";
export {
  SLICE_FORMAT,
  MAX_SLICE_LIBRARY_PARTS,
  MAX_SLICE_UNDO_CHANGESETS,
  RECENT_UNDO_CHANGESETS,
  modelAddOns,
  modelSliceSchema,
  MAX_LINKED_FOOTPRINT_POINTS,
  ScriptReadError,
  globMatch,
  sliceModel,
  sliceAsModel,
  sliceReader,
  type LinkedPointSample,
  type LinkedElementsFilter,
  type LinkedModelElement,
  type LinkedModelSummary,
  type LinkedOpeningsFilter,
  type LinkedSpacesFilter,
  type LinkedWallSnapScriptOptions,
  type LinkedWallsFilter,
  type ModelSlice,
  type ScriptAddOn,
  type SliceBranchInfo,
  type SliceBranchProposal,
  type SliceModelOptions,
  type SliceReader,
  type ScriptUndoHistory,
} from "./slice";
export * from "./output";
export * from "./consequences";
export { scriptPullRequestSchema, scriptPullConflictSchema, type ScriptPullRequest, type ScriptPullAnchor, type ScriptPullComment, type ScriptPullConflict } from "./pull-requests";
export * from "./render-job";
// Automated checks on a merge proposal (the host runs them when a branch is proposed; `branches.list` carries them on the branch).
export { mergeProposalChecks, mergeProposalChecksAsync, type MergeCheckFinding, type MergeCheckKind, type MergeCheckSummary, type MergeProposalCheckOptions, type MergeProposalChecks } from "@permitzip/bim-lint";
export * from "./context";
export * from "./check";
export * from "./provenance";
export * from "./runner";
export * from "./conformance";
export * from "./schemas";
export * from "./kit-parts";
export * from "./kit-acoustics";
export * from "./kit-anchorage";
export * from "./kit-routes";
export * from "./kit-building";
export type { PlaceWoodTrussesSpec, WoodTrussBearingSpec, WoodTrussChordSpec, WoodTrussDesignLoads, WoodTrussInfo, WoodTrussLumber, WoodTrussMemberInfo, WoodTrussPlateSpec, WoodTrussPoint, WoodTrussRecord, WoodTrussSpec, WoodTrussWebSpec } from "./kit-wood-truss";
export type { AnchorSpec, AnchorRead } from "./kit-foundation-anchors";
export type { StoreyWallFacePartCopyBasis, StoreyWallFacePartCopySpec, StoreyWallFacePartCopyReview } from "./storey-wall-face-part-copy";
export type { PathOfTravelFrom, PathOfTravelKeepOut, PathOfTravelNarrowest, PathOfTravelPlace, PathOfTravelResult, PathOfTravelRoute, PathOfTravelSpec } from "./kit-path-of-travel";
export type { MaterialFlowZone, MaterialFlowRoute, MaterialFlowEquipment, MaterialFlowFootprints, MaterialFlowSpec, MaterialFlowReport } from "./kit-material-flow";
export type { FloorRoomCoverage, FloorRoomCoverageAreas, FloorRoomCoverageExclusion, FloorRoomCoverageRegion, ConnectorDisposition, ConnectorDispositionStatus, ConnectorRole, OpenEnd, OpenEndDisposition, OpenEndKind } from "@permitzip/bim-kernel";
export type { ZoneAssemblyComparison, ZoneAssemblyFact, ZoneAssemblySource, ZoneCeilingAssemblyReport, ZoneCeilingAssemblyRoom, ZoneCeilingAssemblySpec } from "./zone-ceiling-assembly";
export type { SpaceRejoinEffect, SpaceRejoinList, SpaceRejoinReference, SpaceRejoinReview, SpaceRejoinSnapshot, SpaceRejoinSpec } from "./space-rejoin-review";
export * from "./kit-documents";
export type { BodySpot, Model3dTarget, ModelPoint3 } from "./view3d-targets";
export type { DesignOptionBrief, DesignOptionEvidence } from "@permitzip/bim-kernel";
export * from "./kit-markups";
export * from "./kit-drafting";
export * from "./kit-workcells";
export type { StraightSliderAttachment, SavedSliderStatus } from "@permitzip/bim-kernel";
export * from "./kit-checks";
export { reviewFloorFinishChange, type FloorFinishReview, type FloorFinishConfirmation } from "@permitzip/bim-pack-architecture";
export type { CompareRegistersSpec, RegisterCell, RegisterComparison, RegisterDifference, RegisterRow, RegisterSide } from "@permitzip/bim-kernel";
export * from "./landed";
export { BUILDING_CODE_RULE_IDS, evaluateBuildingCode, type BuildingCodeReport, type BuildingCodeRuleState, type BuildingCodeSpec } from "./kit-building-code";
export type { OrphanRunsOptions, OrphanRunsReport, ReachableFromOptions, RunReachability } from "./kit-reachability";
export type { BlockedResultInput, BlockingInput, BlockingInputsReport } from "@permitzip/bim-kernel";
export type { ClearDuctSize, DuctAcousticsResult, DuctAcousticsSpec, OctaveBandHz, OctaveBandLevels, OctaveBandValues, RoomCrosstalkResult, RoomCrosstalkSpec, SoundAbsorption, SoundIssue, SoundPathPiece, SoundPathResult, SoundRoomSpec, SoundSurfaceSpec } from "./kit-duct-acoustics";
export type { ScheduledFlowSource, UnitFlowLoadPoint, UnitFlowRow, UnitFlowTerminal, UnitFlowsOptions, UnitFlowsReport } from "./kit-unit-flow";
export type { WhichChangedGroup, WhichChangedReport, WhichChangedSpec } from "./which-changed";
export * from "./kit-cost";
export * from "./kit-schedule";
export * from "./kit-electrical";
export * from "./kit-fire-alarm";
export * from "./kit-plumbing";
export * from "./kit-structural";
export { PAD_DESIGN_KEYS, type PadFootingAssemblyInputSpec, type PadFootingAssemblyDetail, type PadFootingAssemblyResult, type PadFootingFromModelSpec, type PadFootingFromModelResult, type PadFootingApplySpec, type PadFootingApplyResult, type PadFootingStaleResult } from "./kit-pad-footing";
export type { ServiceAmenityKind, ServiceAmenitySpec, ServiceDemandReport, ServiceDemandRow, ServiceDemandSpec, ServiceSewerRatesSpec, ServiceUnitTypeSpec, SewerRateBasis } from "./kit-service-demand";
export * from "./kit-mechanical";
export type { ProvisionSet, ProvisionSetInput } from "@permitzip/bim-calc";
export * from "./kit-controls";
export * from "./kit-sequence";
export * from "./kit-automation";
export * from "./kit-thermal";
export * from "./kit-civil";
export * from "./kit-rendering";
export * from "./kit-sightlines";
export { pullRequests } from "./kit-pull-requests";
export * from "./kit-ifc";
export { branches, MERGE_INTO_MAIN_SCRIPT_ERROR, type OwnRevision, type BranchUndoSpec, type BranchApprovalsSpec, type BranchDiscardSpec, type BranchCheckoutSpec, type BranchCloseSpec, type BranchCreateSpec, type BranchMergeIntoSpec, type BranchProposeMergeSpec, type BranchRebaseFromMainSpec, type BranchRebaseResolution, type BranchRebaseSpec } from "./kit-branches";
export * from "./self-clash";
export * from "./native-first-check";
export * from "./sheet-values-check";
export * from "./lint";
export { sheetNameWarnings, sheetReadsWarnings, type SheetCheckWarning } from "./sheet-check";
export * from "./preflight";
export { ctxFirstKitCalls, type CtxFirstKitCall } from "./kit-ctx";
export * from "./reference";
export * from "./discovery";
export * from "./recipe-catalog";
export * from "./starters";
export * from "./examples";
export * from "./standard-notes";
export type { HandoffSnapshot, HandoffSourcePin, HandoffSourceReceipt, HandoffValue } from "./handoff-evidence";

export type { NativeSubsystemAssembly, NativeSubsystemAssemblyReceipt } from "@permitzip/bim-kernel";
export { stairArrivalDependencies } from "./stair-reads";

// Every ctx-first namespace function says so when a script leaves ctx out (kit-ctx.ts).
guardKitNamespaces();
