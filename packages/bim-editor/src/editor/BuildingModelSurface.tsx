'use client'

import { ProjectBar, ToolDock, ToolTray } from './ribbon/Studio'
import { WorkspaceBand, WorkspaceProvider } from './layout/Workspace'
import { confirmedExportSource } from './export-3d/saved-export-source'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactElement } from 'react'
import { clientOnly as dynamic } from '@permitzip/bim-editor/client-only'
import { useEditorNavigation } from '@permitzip/bim-editor/host'
import { toast } from 'sonner'
import type { SampledCameraPose } from '@permitzip/bim-kernel'
import Check from 'lucide-react/icons/check'
import ChevronDown from 'lucide-react/icons/chevron-down'
import Compass from 'lucide-react/icons/compass'
import Focus from 'lucide-react/icons/focus'
import RefreshCw from 'lucide-react/icons/refresh-cw'
import Sparkles from 'lucide-react/icons/sparkles'
import TableProperties from 'lucide-react/icons/table-properties'
import Wind from 'lucide-react/icons/wind'
import X from 'lucide-react/icons/x'
import ArrowLeft from 'lucide-react/icons/arrow-left'
import { AUTO_TAG_CATEGORIES, ORGANIZATION_ZONE, VIEW_CATEGORY_LABELS, activeCategoryRegistry, elementCategoryChain, elementViewCategory, elementsOfKind, planAutoTags, portInfo, resolveViewProps, runLabel, siteOf, siteOriginFromElement, type CategoryId, type RunFitting, type RunSegment, SYSTEM_KINDS, disciplineLabel, displayContextOf, documentIndex, viewCamera3d, type Aabb3, normalizeLevelName, organizationOf, sheetDependsOn, sheetViewports, type Actor, type DisplayContext, type GroupVisibility, type ModelState, type PartInstance, type PartTypeDefinition, type SectionCut, type Sheet, type Vec2, type ViewCategory, type ViewElement, type ViewPropsPatch, originPointPosition, viewFloorMm, viewModelLevel, canonicalViewLevel, modelLevels, viewRotationDeg, type OriginPoint, diagramKindLabel, type StoredDiagramKind, type ScheduleCategory, type ElementId, type WorkFrame, asElementId, type AuthorRef, type BranchRef, parseBranchModelId, type SubmittalCommand, matchingPlanCrop, projectParametersOf } from '@permitzip/bim-kernel'
import { siteContextImportCommand } from './lighting/site-context-import-command'
import type { AtmosphereControlsValue } from './lighting/AtmosphereControlsPopover'
import { atmosphereControlsFromView, viewAtmosphereFromControls } from './lighting/view-atmosphere-adapter'
import { useRenderExportController } from './lighting/useRenderExportController'
import type { ConnectionStatus, Presence, SaveState } from '@permitzip/bim-sync'
import { AWAITING_WRITE_ACCESS, type ConnectionProblem } from './operator-messages'
import { SHEET_FIRM_NAME, type SheetTitle } from '../contracts/building-model/sheet-title'
import { BUTTONS_RIGHT, panButtonOf } from '@permitzip/bim-viewer-3d/pan-buttons'
import type { LoadedReference, ModelViewer3D, Pick as ViewerPick, SceneLightingPreset } from '@permitzip/bim-viewer-3d'
import { currentHeapUtilization, elevationCut, getDeviceBudgets, kernelToScene, type Projection } from '@permitzip/bim-viewer-3d/startup'
import { Alert, AlertDescription, AlertTitle } from '../ui/alert'
import { Avatar, AvatarFallback } from '../ui/avatar'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Spinner } from '../ui/spinner'
import GitCompare from 'lucide-react/icons/git-compare'
import Inbox from 'lucide-react/icons/inbox'
import ShieldCheck from 'lucide-react/icons/shield-check'
import { useAgentProposalQueue } from './proposals/use-agent-proposal-queue'
import { usePendingMergeApprovals } from './checklist/usePendingMergeApprovals'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { undrawnLoadHint } from './schedules/loads-list'
import { BUILTIN_LIST_DESCRIPTIONS, BUILTIN_LIST_LABELS, LOAD_SCHEDULE_IDS, builtinListBlocked, builtinListCommand, findBuiltinListView, type BuiltinListId } from './schedules/builtin-lists'
import type { EquipmentListDialog as EquipmentListDialogComponent, EquipmentListTrade } from './equipment-list/EquipmentListDialog'
import type { FormScheduleEditors } from './schedules/FormScheduleViewer'
import type { NewScheduleFormSlot } from './schedules/new-schedule-plan'
import { useEquipmentLibraryFrom } from '@permitzip/bim-editor/editor/equipment-list/library-fields'
import { disciplinesForTab } from './planned/place-surface'
import { armPlanned, clickPlaces, clickPlanned, drawingPlacingNow, placeSurfaceNow, plannedPlacingFor, toolNeedsLiveModel, type ClickClaimer, type PlannedPlacing } from './place-planned-live'
import { useBlockFreshnessFrom } from './blocks/use-block-freshness'
import { placeLoadSummary } from './blocks/insert'
import { useSpacesTool } from './spaces/use-spaces-tool'
import { useRoomChords } from './spaces/use-room-chords'
import { useCeilingTool } from './ceilings/use-ceiling-tool'
import { LoadsLayer } from './electrical/allocated-actual-engine'
import { loadsBreakdown } from './loads/loads-breakdown'
import { announceModelSchedules } from './schedules/use-model-schedule-tree'
import { ModelSession, isNudgeKey, type CatalogEntry, type PlusHandle, type ProposalGhost, type DeletePlan, type ReferenceInfo, type RouteCheck, type Selection, type SlideDrag, type UndoState, type UnplacedState } from './model-session'
import { confirmedProposalObject, type ProposalObjectFocus } from './ifc-import/proposal-object-focus'
import { LayoutPrefsProviderFrom } from '@permitzip/bim-editor/editor/layout/LayoutPrefsProvider'
import { SurfaceRail, RAIL_DEFAULT_WIDTH_PX, type SurfaceRailProps } from './SurfaceRail'
import { SIDE_RAIL_STRIP_PX } from './layout/ResizableSideRail'
import { revealControl } from './layout/reveal-control'
import { ModelStore, selectElement, selectUnitSystem, shallowArrayEqual, type ModelSelector } from './model-store'
import { RunEndMeasurement, type RunEndPins } from './RunEndMeasurement'
import { createModelForIdsSelector, createSurfaceChromeSelector } from './surface-selectors-chrome'
import { createCatalogSelector, createSystemsSelector, sameCounts, selectAddons, selectModelLevelNames, selectPlannedCounts, selectSite } from './state/surface-selectors'
import { useModelSelector } from './use-model-selector'
import { ModelFromStore } from './state/model-from-store'
import { reloadPage, STALE_CHUNK_RELOAD_ACTION } from './contributions/chunk-error'
import { useDocumentIndex, useDocumentsModel } from './state/use-canvas-model'
import { useStableHandlers } from './stable-props'
import type { QuestionCommand } from '../contracts/bim/questions/kernel'
import { selectionLabel as questionSelectionLabel } from './questions/question-rows'
import { ask as askBranch, branchParent, type BranchChannel } from './branches/useBranches'
import { placementHint, catalogTarget, isCatalogPlan } from './parts-list/placement-target'
import { useFirmPartLibrary } from './part-editor/use-firm-part-library'
import { BranchHeader, CANT_START_BRANCHES } from './branches/BranchHeader'
import { useFollowThreadBranchFrom } from '@permitzip/bim-editor/editor/branches/useFollowThreadBranch'
import { useVersions } from './versions/useVersions'
import { branchIdFromHref, withBranch } from '../contracts/building-model/branch-href'
import type { MergeApplyResult } from './merge/ProposeMergeDialog'
import type { LineageRequest, MergePreview } from '@permitzip/bim-sync'

const EditCatalogPart = dynamic(() => import('./parts-list/EditCatalogPart').then(m => m.EditCatalogPart), { ssr: false })
const PartLibrary = dynamic(() => import('./parts-list/PartLibrary'), { ssr: false })
const PartEditorWindow = dynamic(() => import('./part-editor/PartEditorWindow'), { ssr: false })
const ModelSchedulePane = dynamic(() => import('./schedules/ModelSchedulePane').then((m) => m.ModelSchedulePane), { ssr: false })
const ChecklistPane = dynamic(() => import('./checklist/ChecklistPane').then((m) => m.ChecklistPane), { ssr: false })
const DivergenceBadge = dynamic(() => import('./submittals/DivergenceBadge').then((m) => m.DivergenceBadge), { ssr: false })
// Sheets and detail views only: the model view never needs the drawing canvas on first load.
const DrawingCanvas = dynamic(() => import('./views-sheets/DrawingCanvas').then((m) => m.DrawingCanvas), { ssr: false })
const PublishedModelReviewPanel = dynamic(() => import('./proposals/PublishedModelReview').then((m) => m.PublishedModelReviewPanel), { ssr: false })
const RedlineReview3D = dynamic(() => import('./views-sheets/RedlineReview3D').then((m) => m.RedlineReview3D), { ssr: false })
import type { PinnedBranchComparison } from './branches/VisualBranchDiff'
import { mergeResultWords } from '../contracts/bim/merge/model'
import { recordLandedFrom } from '../contracts/bim/responsibilities/client'
const VisualBranchDiff = dynamic(() => import('./branches/VisualBranchDiff').then((m) => m.VisualBranchDiff), { ssr: false })
const AgentProposalQueueDrawer = dynamic(() => import('./proposals/AgentProposalQueue').then((m) => m.AgentProposalQueueDrawer), { ssr: false })
const ProjectHubSurface = dynamic(() => import('./hub/ProjectHubSurface').then((m) => m.ProjectHubSurface), { ssr: false })
const ResponsibilitiesDialog = dynamic(() => import('./responsibilities/ResponsibilitiesDialog').then((m) => m.ResponsibilitiesDialog), { ssr: false })
const ChangeOrdersDialog = dynamic(() => import('./change-orders/ChangeOrdersDialog').then((m) => m.ChangeOrdersDialog), { ssr: false })
const ProposeMergeDialog = dynamic(() => import('./merge/ProposeMergeDialog').then((m) => m.ProposeMergeDialog), { ssr: false })
const CopiesDialog = dynamic(() => import('./copies/CopiesDialog').then((m) => m.CopiesDialog), { ssr: false })
import { ConstructionPlaybackBar, firstPlannedDate } from './construction/ConstructionPlaybackBar'
const ConstructionStagesDialog = dynamic(() => import('./construction/ConstructionStagesDialog').then((m) => m.ConstructionStagesDialog), { ssr: false })
// Round 10 S10 (`ui.first_chunk.kb`): opened on demand, so off the page's first download.
const EquipmentListDialog = dynamic(() => import('./equipment-list/EquipmentListDialog').then((m) => m.EquipmentListDialog), { ssr: false })
const AddonsPreview = dynamic(() => import('./settings/AddonsPreview').then((m) => m.AddonsPreview), { ssr: false })
const TagStylesDialog = dynamic(() => import('./organization/TagStylesDialog').then((m) => m.TagStylesDialog), { ssr: false })
const ProvenanceOverrideDialog = dynamic(() => import('./checklist/ProvenanceOverrideDialog').then((m) => m.ProvenanceOverrideDialog), { ssr: false })
const TextStylesDialog = dynamic(() => import('./organization/TextStylesDialog').then((m) => m.TextStylesDialog), { ssr: false })
const ManageGroupsDialog = dynamic(() => import('./organization/ManageGroupsDialog').then((m) => m.ManageGroupsDialog), { ssr: false })
const ManageMembersDialog = dynamic(() => import('./membership/ManageMembersDialog').then((m) => m.ManageMembersDialog), { ssr: false })
const NewListScheduleDialog = dynamic(() => import('./schedules/NewListScheduleDialog').then((m) => m.NewScheduleWindow), { ssr: false })
const SheetPdfDialog = dynamic(() => import('./views-sheets/SheetPdf').then(m => m.SheetPdfDialog), { ssr: false })
const SheetFigureDialog = dynamic(() => import('./views-sheets/SheetFigureDialog').then((m) => m.SheetFigureDialog), { ssr: false })
const DetailRevisionDialog = dynamic(() => import('./views-sheets/DetailRevisionDialog').then((m) => m.DetailRevisionDialog), { ssr: false })
const SaveDetailDialog = dynamic(() => import('./views-sheets/SaveDetailDialog').then((m) => m.SaveDetailDialog), { ssr: false })
const SheetContentLibraryDialog = dynamic(() => import('./views-sheets/SheetContentLibraryDialog').then((m) => m.SheetContentLibraryDialog), { ssr: false })
const InsertCalculationDialog = dynamic(() => import('./calc-sheets/InsertCalculationDialog').then((m) => m.InsertCalculationDialog), { ssr: false })
// The one-time trackpad tip reads the person's saved preferences (the database client): on demand, never on the first download.
const TrackpadHint = dynamic(() => import('./input/TrackpadHint').then((m) => m.TrackpadHint), { ssr: false })
const PhaseFiltersDialog = dynamic(() => import('./organization/PhaseFiltersDialog').then((m) => m.PhaseFiltersDialog), { ssr: false })
const ManagePhasesDialog = dynamic(() => import('./organization/ManagePhasesDialog').then((m) => m.ManagePhasesDialog), { ssr: false })
const CoordinatesDialog = dynamic(() => import('./orientation/CoordinatesDialog').then((m) => m.CoordinatesDialog), { ssr: false })
const NewViewDialog = dynamic(() => import('./views-sheets/ViewsSheetsDialogs').then((m) => m.NewViewDialog), { ssr: false })
const SheetDialog = dynamic(() => import('./views-sheets/ViewsSheetsDialogs').then((m) => m.SheetDialog), { ssr: false })
const ProjectInfoDialog = dynamic(() => import('./views-sheets/ProjectInfoDialog').then((m) => m.ProjectInfoDialog), { ssr: false })
const RenameViewDialog = dynamic(() => import('./views-sheets/ViewsSheetsDialogs').then((m) => m.RenameViewDialog), { ssr: false })
const DeleteDialog = dynamic(() => import('./views-sheets/ViewsSheetsDialogs').then((m) => m.DeleteDialog), { ssr: false })
const PrintDialog = dynamic(() => import('./views-sheets/ViewsSheetsDialogs').then((m) => m.PrintDialog), { ssr: false })
// Round 10 C10 / T10: Manage › Model settings › Codes and Manage › Connect an agent, opened on demand.
const CodesOfRecordDialog = dynamic(() => import('./code-change/CodesOfRecordDialog').then((m) => m.CodesOfRecordDialog), { ssr: false })
const MessageUnitsDialog = dynamic(() => import('./organization/MessageUnitsDialog').then((m) => m.MessageUnitsDialog), { ssr: false })
const SheetCodeChangeBanner = dynamic(() => import('./code-change/SheetCodeChangeBanner').then((m) => m.SheetCodeChangeBanner), { ssr: false })
const ConnectAgentDialog = dynamic(() => import('./connect-agent/ConnectAgentDialog').then((m) => m.ConnectAgentDialog), { ssr: false })
const AssistantSelectionDialog = dynamic(() => import('./connect-agent/AssistantSelectionDialog').then((m) => m.AssistantSelectionDialog), { ssr: false })
const ViewProperties = dynamic(() => import('./views-sheets/ViewPropertiesPanel').then((m) => m.ViewPropertiesPanel), { ssr: false, loading: () => <LoadingLine label="Loading view properties…" /> })
// Round 11 R11-pre: the diagram properties panel loads when a diagram is first open (`ui.first_chunk.kb`).
const DiagramProperties = dynamic(() => import('./diagrams/DiagramProperties').then((m) => m.DiagramProperties), { ssr: false, loading: () => <LoadingLine label="Loading diagram properties…" /> })
const SelectionPanel = dynamic(() => import('./SelectionPanel').then((m) => m.SelectionPanel), { ssr: false, loading: () => <LoadingLine label="Loading properties…" /> })
const GroupProperties = dynamic(() => import('./GroupProperties').then((m) => m.GroupProperties), { ssr: false, loading: () => <LoadingLine label="Loading selection properties…" /> })
const StructuralMemberDesignSettings = dynamic(() => import('./structural/StructuralMemberDesignSettings').then((m) => m.StructuralMemberDesignSettings), { ssr: false, loading: () => <LoadingLine label="Loading structural settings…" /> })
const ElementOrganizationFields = dynamic(() => import('./organization/ElementOrganizationFields').then((m) => m.ElementOrganizationFields), { ssr: false, loading: () => <LoadingLine label="Loading groups and phases…" /> })
const LoadsBreakdownPopover = dynamic(() => import('./loads/LoadsBreakdownPopover').then((m) => m.LoadsBreakdownPopover), { ssr: false, loading: () => <LoadingLine label="Loading loads…" /> })
const OriginOverlay = dynamic(() => import('./orientation/OriginOverlay').then((m) => m.OriginOverlay), {
  ssr: false,
  loading: () => (
    <div className="absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-md border bg-background/95 px-3 py-1.5 shadow-sm">
      <LoadingLine label="Loading origin tools…" />
    </div>
  ),
})
const MountingPlaneDialog = dynamic(() => import('./MountingPlaneDialog').then((m) => m.MountingPlaneDialog), { ssr: false })
const SelectionContextMenu = dynamic(() => import('./views-sheets/SelectionContextMenu').then((m) => m.SelectionContextMenu), { ssr: false })
const StaleAnswerNoticesHost = dynamic(() => import('./state/surface-store-hosts').then((m) => m.StaleAnswerNoticesHost), { ssr: false })
const LevelTools = dynamic(() => import('./levels/LevelTools').then((m) => m.LevelTools), { ssr: false })
const DeleteConfirmDialog = dynamic(() => import('./DeleteConfirmDialog').then((m) => m.DeleteConfirmDialog), { ssr: false })
const CodeStudyModelLinkHost = dynamic(() => import('./code-study/CodeStudyModelLinkHost').then((m) => m.CodeStudyModelLinkHost), { ssr: false })
const SectionCutOverlay = dynamic(() => import('./views-sheets/SectionCutOverlay').then((m) => m.SectionCutOverlay), { ssr: false })
const SheetBlockFreshnessChip = dynamic(() => import('./blocks/SheetBlockFreshnessChip').then((m) => m.SheetBlockFreshnessChip), { ssr: false, loading: () => <LoadingLine label="Checking the sheet's blocks…" /> })
// The schedule evaluator imports the sync client. Load it only for an authored selection.
const ShowInScheduleButton = dynamic(
  () => import('./schedules/ShowInScheduleButton').then((m) => m.ShowInScheduleButton).catch(() => ScheduleActionUnavailable),
  { ssr: false },
)
const SheetLinkedRecords = dynamic(() => import('./views-sheets/SheetLinkedRecords').then((m) => m.SheetLinkedRecords), { ssr: false })
const VersionsDialog = dynamic(() => import('./versions/VersionsDialog').then((m) => m.VersionsDialog), { ssr: false })
const AtmosphereControlsPopover = dynamic(() => import('./lighting/AtmosphereControlsPopover').then((m) => m.AtmosphereControlsPopover), { ssr: false })
const RenderExportDialog = dynamic(() => import('./lighting/RenderExportDialog').then((m) => m.RenderExportDialog), { ssr: false })
const SiteContextImportDialog = dynamic(() => import('./lighting/SiteContextImportDialog').then((m) => m.SiteContextImportDialog), { ssr: false })
const DecalPlacementDialog = dynamic(() => import('./lighting/DecalPlacementDialog').then((m) => m.DecalPlacementDialog), { ssr: false })
type LibrarySection = 'parts' | import('./architecture/AssetLibraryPanel').AssetLibraryTab
const AssetLibraryPanel = dynamic(() => import('./architecture/AssetLibraryPanel').then((m) => m.AssetLibraryPanel), { ssr: false })
const CropBox3dOverlay = dynamic(() => import('./views-sheets/CropBox3dOverlay').then((m) => m.CropBox3dOverlay), {
  ssr: false,
  loading: () => (
    <div className="absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-md border bg-background/95 px-3 py-1.5 shadow-sm">
      <LoadingLine label="Loading the crop box…" />
    </div>
  ),
})
import type { SaveLabel } from './PartProperties'
import { LoadingLine } from './LoadingLine'
import { DEFAULT_ROUTE, routeFittings, routeSize, systemKindsFor, type ExistingSystem, type RouteChoices } from './route-config'
import { choicesWithDefaults } from './route-defaults'
import { useRoofOff } from './use-roof-off'
import { useRouteDefaultsFrom } from './use-route-defaults'
import { routeInsulationChoice } from './route-design'
import { axisLockHint, type AxisLock } from './route-axis'
import { MM_PER_FT, describeElement, feetInches, newElementId } from './placement'
import { routeChoicesForPartConnector, routeChoicesLike } from './route-like'
import { isVerticalDirection, verticalStubElevationMm } from './plus-tee'
import { isElementPinnedInModel, resolve3dPinCommands } from './views-sheets/pin-commands'
import { ANGLE_SNAP_OPTIONS, angleSnapLabel, setAngleSnap, setSnapGridMm, useAngleSnap, useSnapGridMm } from './snap-grid'
import { getSelectionLocks, setSelectionLocks } from './selection-locks'
import { readLastOpenItem, readOpenTabs, writeLastOpenItem, writeOpenTabs } from './views-sheets/last-open-view'
import type { PublishedModelReview } from './proposals/published-comparison'
import type { RedlineReviewRequest } from './views-sheets/redline-review'
import { routeSlope, slopeChoiceOf } from './route-slope'
import type { ClickHandler, InheritPick } from './model-session'
import type { DrawingTool } from './views-sheets/DrawingCanvas'
import type { PartPositionPreview } from './inspector/PartPositionControls'
import { privatePartPositionPreviewFor, type PrivatePartPositionPreview } from './views-sheets/private-part-position-preview'
import { useDraftController } from './views-sheets/draft/useDraftController'
import { printSheetPdf } from './views-sheets/print-sheet'
import { pruneViewBackgroundCache, sheetBackgroundNotice, sheetPrintBackgrounds, useViewBackgroundsFrom, useWarmViewBackgroundsFrom } from './views-sheets/view-backgrounds'
import { ConnectionStatusChip } from './connection-status/ConnectionStatusChip'
import { ViewerStatsFeed, ViewerStatsReadout } from './ViewerStatsReadout'
import { CropBoxOverlay } from './views-sheets/CropBoxOverlay'
import { placeStandardNoteSet } from './views-sheets/notes/place-standard-notes'
import { useCrop3d } from './views-sheets/use-crop-3d'
import { linkDescription, linkSourcesOf, linkUnavailableReason } from './linked-api'
import { drawingSetsUnavailableReason, ifcExportUnavailableReason } from './host-capability-reasons'
import { useLinkedDisplay } from './linked-display/use-linked-display'
import { clearLinkedReference, setLinkedReferenceError, setLinkedReferenceLoading } from './linked-reference/linked-reference-store'
import { linkedPickVisibility } from './linked-display/linked-pick-visibility'
import { contextMenuSurface } from './views-sheets/context-menu-surface'
import { useLinkedReferenceLoader } from './linked-reference/use-linked-reference'
import { clipOf, copiedHint, currentClip, pasteBlocked, pasteIds, pasteNear, rememberClip, subscribeClip, typingIn } from './views-sheets/draft/copy-paste'
import { isDetailShape, type DetailShape } from './ribbon/annotate-tab'
import type { PrintChoice } from './views-sheets/ViewsSheetsDialogs'
import { DrawingSetRequests } from './views-sheets/DrawingSetRequests'
import { captureAssistantSelection, sameAssistantTarget } from './connect-agent/selection-context'
import { ASSISTANT_SELECTION_MAX, applyLibraryMaterialCommand, checkAssistantSelection, type AssistantSelectionContext } from '@permitzip/bim-kernel'
import type { PanelRequest } from './views-sheets/ViewsSheetsPanel'
import { sheetCategoryCommandFields } from './views-sheets/sheet-category'
import { besidePropertiesRight, propertiesSurfaceClass } from './layout/properties-cover'
import type { ViewDisplay } from './views-sheets/ViewPropertiesPanel'
import { newViewDisplay, useViewDisplayPrefsFrom } from './views-sheets/use-view-display-prefs'
import { useViewCameraMemoryFrom } from './views-sheets/use-view-camera-memory'
import { CameraPlacement, cameraMemoryKey, framingSignature, startsGameWalk } from './views-sheets/view-camera-memory'
import { FREE_3D_KEY } from '../contracts/building-model/view-camera-prefs'
import { VIEW_TYPE_LABEL, newId, sameOpen, type CreatableViewType, type OpenItem, type ProjectHubSection, type SubmitCommand } from './views-sheets/types'
import { DocumentTabBar } from './views-sheets/DocumentTabBar'
import { closeOpenTab, documentTabText, openItemKey, restoredTabSession, retainOpenTabs, sameTabList, tabStillThere, withOpenedTab } from './views-sheets/document-tabs'
import { useSheetImagesFrom } from '@permitzip/bim-editor/editor/views-sheets/use-sheet-images'
import { addOns, loadAddOns } from '../contracts/building-model/add-ons'

import { MemoRibbon, useStableCommands, useStableRibbonTabs } from './ribbon/stable-ribbon'
import { useModelPacks } from './state/use-model-packs'
import { buildingModelQuickCommands, buildingModelRibbon, PROJECTION_SHORTCUT, type BoxCategory, type BuildingModelTool, type RibbonSelection } from './building-model-ribbon'
const OrientationControls = dynamic(() => import('./orientation/OrientationControls').then((m) => m.OrientationControls), { ssr: false })
import { OrbitPointMarker } from './orientation/OrbitPointMarker'
import { OrbitPointClicks } from './orbit-point'
import { walkKeyAction, WALKING_HINT } from './walk-keys'
import { PlusHandles, plusHandlesViewFor, type FaceHandle } from './PlusHandles'
import { useCopyChord } from './copy-chord'
import { useTrimAlignChords } from './trim-align-chord'
import { PROPERTIES_DEFAULT_WIDTH_PX, PROPERTIES_SURFACE, ResizableSideRail } from './layout/ResizableSideRail'
import { isPlaneLockKey, isTurnKey } from './placement-keys'
import { LivePlanConnectGrip } from './connect-grip/LivePlanConnectGrip'
import { LivePlanRouteTicks, type LivePlanRouteTicksProps } from './LivePlanRouteTicks'
import { RunGrabHandle } from './RunGrabHandle'
import type { ModelEditBridge } from './view-input/bridge'
import { useHintRef } from './view-input/use-deduped-hint'
import { planPointsOffOnSheet, type PlanPointer } from './view-input/plan-pointer'
import { inPlaceWords, modelInPlaceCommand, type InPlaceSpot } from './part-editor/model-in-place'
import { emptyDragFor, GestureArbiter } from './input/gesture-arbiter'
import { orderedSteps } from './input/ordered-steps'
import { resultHold } from './input/result-hold'
import { autoRibbonTab, ribbonContextKey, useRibbonTabMemory } from './ribbon/use-ribbon-tab-memory'
import { tabForPoint, type CoordinatesTab } from './orientation/coordinates-tab'
import { useWorkingAngle } from './orientation/use-working-angle'
import { movableOriginPoint, type OriginMoveMode } from './coordinates'
import type { LevelRequest } from './levels/LevelTools'
import { ToolHintBar } from './ToolHintBar'
import { SelectionLocksBar } from './SelectionLocksBar'
import type { ProvenanceBlockedEdit } from './checklist/ProvenanceOverrideDialog'
import { proposedSystemName } from './system-name'
import { runCreateSimilar, useCreateSimilar } from './create-similar'
import { ToolReadinessNotice } from './ToolReadinessNotice'
import { ZoomThroughNotice } from './ZoomThroughNotice'
import { toolBlocker } from './tool-readiness'
import { escapeLeavesField, leftFieldHint } from './escape-step'
import { drawingToolStopsModelTool, stoppedByModelTool } from './tool-switch'
import { TopDownPlanMemory, openWholeModel } from './open-whole-model'
import { groupSelectionKeys } from './selection-keys'
import { deleteKeyTarget } from './delete-key'
import { heightAfterChoosingPart, type TypedPlaceHeight } from './place-height'
import { useContributionsVersion } from './contributions/AddonComponent'
import { sharedValue, useAddonWorkflows } from './contributions/host-slots'
import type { WorkflowServices } from './contributions/types'
import { useAutoSize, useRoutePipeTypes } from './plumbing/surface'
import { createDiagramCommand, diagramViews } from './diagrams/diagram-commands'
import { OrganizationStatusBar } from './organization/OrganizationStatusBar'
import { ViewPhaseFields } from './organization/ViewPhaseFields'
import { Portal } from 'radix-ui'
import type { EditorFileChrome } from '@permitzip/bim-editor-host'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { ScrollStrip, useStudioAppearance, MutinyMark, MutinySplash, WindowControls, useFullscreen, useMutinyPortalContainer, useMutinyPresentation, useMutinyTheme } from '@permitzip/bim-ui'
import { SessionChromeStore, useSessionChrome } from './state/session-chrome-store'
import { partTypeEditBlockedReason } from './parts-list/part-edit'
import { catalogSketchCopy, type CatalogSketchAction } from './parts-list/catalog-sketch'

/** The session's sync channel (branch, version and merge requests). */
type SurfaceSyncChannel = NonNullable<ReturnType<ModelSession['syncChannel']>>

/** Views whose drawing shows the model, so Tag all has something to tag. */
const TAGGABLE_VIEW_TYPES: ReadonlySet<string> = new Set(['floor_plan', 'ceiling_plan', 'section'])

/** The status bar reads only the active group and phase: an edit elsewhere skips it. */
const ORGANIZATION_ZONES: ReadonlySet<string> = new Set([ORGANIZATION_ZONE])

export type BuildingModelView = '3d' | 'plan' | 'sheet'

export type { BuildingModelTool } from './building-model-ribbon'

/** Keys typed into a field are the field's, not the view's. */
function typingInField(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
}

interface Props {
  projectId: string
  projectName: string
  /** Printed as PROJECT NO. in the title block unless a sheet sets its own. */
  projectNumber?: string
  userName: string
  userId: string
  initialView: BuildingModelView
  /** An explicit sheet link takes priority over the last open document. */
  initialSheetNumber?: string
  initialHubSection?: ProjectHubSection
  /** Navigation and actions supplied by a standalone web host. */
  workspaceActions?: ReactElement
  /** The standalone native host can end the current tab's session. */
  onSignOut?: () => void
  /** Open this view (a schedule from the project tree) as soon as the model shows it; a new id opens that one. */
  openViewId?: string
  /** Optional single-key shortcuts for collapsing the left/right sidebars (defaults: `[` and `]`, avoiding host Cmd+B / Cmd+Shift+K / Cmd+J). Pass `null` to disable either side. */
  sidebarShortcuts?: { readonly left?: string | null; readonly right?: string | null }
  /** Called after "Open in new window" launches standalone MutinyBIM so an embedded host can suspend its inline copy. */
  onOpenedNewWindow?: () => void
  /** Host-owned watched publication; cleared immediately on access/context loss. */
  publishedReview?: PublishedModelReview | null
  onClosePublishedReview?: () => void
  onPublishedReviewDetails?: () => void
  publishedReviewDetailsLabel?: string
  /** Compare the merge preview against the parent through authorized history reads. */
  compareMergeItems?: boolean
  /** Display the connected branch in host controls. Clear it on disconnect or navigation. */
  onBranchChange?: (branch: Pick<BranchRef, 'branchId' | 'name'> | null) => void
}

interface SurfaceConfig {
  projectNumber: string | null
  references: ReferenceInfo[]
  authority: { url: string; modelId: string } | null
  revitParametersUrl?: string
}

function isSurfaceConfig(value: unknown): value is SurfaceConfig {
  return typeof value === 'object' && value !== null && 'references' in value && Array.isArray(value.references) && 'authority' in value
}

/** What a saved view's camera frames from (type, crop and props), leaving out its projection. A 3D view frames from its saved camera only: moving its crop box never moves the camera. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => p[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

/** What shared dialogs read from the add-ons' workflows (sizing rules, the code edition), typed by the dialog. */
type ListProps = ComponentProps<typeof EquipmentListDialogComponent>

/** Bring a section of the open view's properties into sight and put the keyboard on its first control. */
function focusViewSection(root: HTMLElement | null, id: string): void {
  if (!revealControl(root, `#${id}`, { block: 'start' })) {
    toast.info('Open the view’s properties on the right to see this.')
  }
}

/** No host header around the editor: its title and status sit in its own ribbon. */
function useNoFileChrome(): EditorFileChrome | null {
  return null
}

/** The open title and status in the ribbon's own trailing slot, so they update without re-rendering the ribbon. */
function RibbonTrailing({ targetId, children }: { targetId: string; children: ReactElement }) {
  const [target, setTarget] = useState<HTMLElement | null>(null)
  useEffect(() => {
    setTarget(document.getElementById(targetId))
  }, [targetId])
  if (!target) return null
  return (
    <Portal.Root asChild container={target}>
      {children}
    </Portal.Root>
  )
}

/** The project's black-only printing choice (Sheets › Black only), re-read only when the model changes. */
const printBlackOnlySelector: ModelSelector<boolean> = (snapshot) => (snapshot.model ? organizationOf(snapshot.model).printBlackOnly : false)

export function BuildingModelSurface({ projectId, projectName, projectNumber, userName, userId, initialView, initialSheetNumber, initialHubSection, workspaceActions, openViewId, sidebarShortcuts, onSignOut, onOpenedNewWindow, onBranchChange, compareMergeItems, publishedReview, onClosePublishedReview, onPublishedReviewDetails, publishedReviewDetailsLabel }: Props) {
  const host = useEditorHost()
  const { openConfig: openModelConfig, getAccessToken } = host.session
  const referencesPort = host.data.references
  const hostCapabilities = host.capabilities
  const { dracoDecoderPath, ktx2TranscoderPath } = host.shell.visualAssetDecoderConfig ?? {}
  const linkedModelsPort = host.data.linkedModels
  const linkSources = useMemo(() => linkSourcesOf(linkedModelsPort), [linkedModelsPort])
  const firmLibraryPort = host.data.firmLibrary
  const detailLibrary = useMemo(() => ({ port: firmLibraryPort, projectId }), [firmLibraryPort, projectId])
  const [saveDetailView, setSaveDetailView] = useState<ViewElement | null>(null)
  const [revisionView, setRevisionView] = useState<ViewElement | null>(null)
  const [membersOpen, setMembersOpen] = useState(false)
  const mainModelId = (rawModelId: string): string => parseBranchModelId(rawModelId)?.baseModelId ?? rawModelId
  const membersModelId = mainModelId(projectId)
  const sheetTitle = useMemo<SheetTitle>(() => ({ projectName, projectNumber: projectNumber ?? '', firmName: SHEET_FIRM_NAME }), [projectName, projectNumber])
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const sessionRef = useRef<ModelSession | null>(null)
  const autoSize = useAutoSize(projectId, (command, label) => (sessionRef.current ? sessionRef.current.submitCommand(command, label) : "Live editing isn't connected, so changes can't be saved."))
  const dragRef = useRef<{ drag: SlideDrag; s: number | null } | null>(null)
  const initialOpenRef = useRef({ initialView, openViewId })
  /** What the person has open now, so a session reopened by a branch switch can skip 3D links while on a sheet or 2D view. */
  const currentOpenRef = useRef<OpenItem | null>(null)
  const openViewTypeRef = useRef<ViewElement['viewType'] | null>(null)
  const visibleReferenceIdsRef = useRef<ReadonlySet<string> | null>(null)
  const startingOpen: OpenItem = { kind: 'model', mode: initialView === 'plan' ? 'plan' : '3d' }
  const [requested, setOpen] = useState<OpenItem>(startingOpen)
  const [tabs, setTabs] = useState<readonly OpenItem[]>([startingOpen])
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const [railWidth, setRailWidth] = useState(RAIL_DEFAULT_WIDTH_PX)
  const [viewDisplay, setViewDisplay] = useState<ViewDisplay>('model')
  const viewDisplayPrefs = useViewDisplayPrefsFrom(host.data.viewPrefs, projectId)
  const cameraMemory = useViewCameraMemoryFrom(host.data.viewPrefs, projectId)
  /** The person picked live model or printed drawing since this view opened (their saved choice arriving late must not undo it). */
  const displayChosenRef = useRef(false)
  const [verticalViewTool, setVerticalViewTool] = useState<'section' | 'elevation' | null>(null)
  const [request, setRequest] = useState<PanelRequest | null>(null)
  /** Sheets › Project info, open over whatever else is open (the sheet dialog keeps what was typed). */
  const [projectInfoOpen, setProjectInfoOpen] = useState(false)
  /** Print dialog: the saved revision and how many of your unsaved edits touch the sheet, taken when it opened. */
  const [printing, setPrinting] = useState<{ savedRevision: number; pendingOnSheet: number } | null>(null)
  const [viewer, setViewer] = useState<ModelViewer3D | null>(null)
  const [lightingPreset, setLightingPresetState] = useState<SceneLightingPreset>('noon')
  const [renderQuality, setRenderQualityState] = useState<'draft' | 'standard' | 'high'>('standard')
  const [exportingGlb, setExportingGlb] = useState(false)
  const [librarySection, setLibrarySection] = useState<LibrarySection>('parts')
  const [renderExportOpen, setRenderExportOpen] = useState(false)
  const [siteContextOpen, setSiteContextOpen] = useState(false)
  const [decalPlacementOpen, setDecalPlacementOpen] = useState(false)
  useEffect(() => {
    const q = viewer?.getRenderQuality?.()
    if (q) setRenderQualityState(q)
  }, [viewer])
  const handleRenderQualityChange = useCallback((next: 'draft' | 'standard' | 'high') => {
    setRenderQualityState(next)
    viewer?.setRenderQuality?.(next)
  }, [viewer])
  const handleExportGlb = useCallback(() => {
    if (!viewer?.exportGlb || exportingGlb) return
    setExportingGlb(true)
    void viewer
      .exportGlb()
      .then((bytes) => {
        const buf = new ArrayBuffer(bytes.byteLength)
        new Uint8Array(buf).set(bytes)
        const blob = new Blob([buf], { type: 'model/gltf-binary' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'mutinybim-scene.glb'
        a.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'GLB export failed.')
      })
      .finally(() => setExportingGlb(false))
  }, [viewer, exportingGlb])
  const [atmosphereControls, setAtmosphereControls] = useState<AtmosphereControlsValue>({
    preset: 'noon',
    useSolarTime: false,
    localTimeHours: 14.0,
    dayOfYear: 172,
    hdriPreset: 'physical_sky',
    customHdriUrl: '',
    hdriAsBackground: false,
    emitterDimmer: 1.0,
    emitterColorTempK: null,
    spotShadows: true,
    siteLayers: { terrain: true, imagery: true, massing: true, scatter: true },
  })
  const applyLightingPreset = useCallback((next: SceneLightingPreset) => {
    setLightingPresetState(next)
    setAtmosphereControls((prev) => ({ ...prev, preset: next, useSolarTime: false }))
    viewer?.setLightingPreset(next)
  }, [viewer])
  const applyAtmosphereControls = useCallback((next: AtmosphereControlsValue) => {
    setAtmosphereControls(next)
    setLightingPresetState(next.preset)
    const hdriMode =
      next.hdriPreset === 'physical_sky'
        ? 'auto'
        : next.hdriPreset === 'studio-neutral'
          ? 'studio'
          : next.hdriPreset === 'overcast-daylight'
            ? 'overcast'
            : next.hdriPreset === 'golden-hour'
              ? 'golden_hour'
              : 'custom'
    viewer?.setAtmosphere({
      useSolarTime: next.useSolarTime,
      preset: next.preset,
      localTimeHours: next.localTimeHours,
      dayOfYear: next.dayOfYear,
      hdriMode,
      hdriUri: next.customHdriUrl.trim() ? next.customHdriUrl.trim() : null,
      hdriAsBackground: next.hdriAsBackground,
      exposureOffset: next.exposureOffset ?? 0,
      emitterDimmer: next.emitterDimmer,
      emitterColorTempK: next.emitterColorTempK,
      interiorSpotShadows: next.spotShadows,
      siteContext: {
        terrain: next.siteLayers.terrain,
        imagery: next.siteLayers.imagery,
        massing: next.siteLayers.massing,
        scatter: next.siteLayers.scatter,
      },
    })
  }, [viewer])
  const [activeScalarHeatmap, setActiveScalarHeatmap] = useState<Parameters<ModelViewer3D['setScalarHeatmap']>[0]>(null)
  const setViewerScalarHeatmap = useCallback(
    (overlay: Parameters<ModelViewer3D['setScalarHeatmap']>[0]) => {
      setActiveScalarHeatmap(overlay)
      viewer?.setScalarHeatmap(overlay)
    },
    [viewer],
  )
  useEffect(() => {
    viewer?.setScalarHeatmap(activeScalarHeatmap)
  }, [viewer, activeScalarHeatmap])
  const setViewerLightEmitters = useCallback(
    (emitters: Parameters<ModelViewer3D['setLightEmitters']>[0]) => viewer?.setLightEmitters(emitters),
    [viewer],
  )
  const mutinyTheme = useMutinyTheme()
  const presentation = useMutinyPresentation()
  const bimRoot = useMutinyPortalContainer()
  const surfaceRef = useRef<HTMLDivElement>(null)
  const { active: fullscreen } = useFullscreen(bimRoot)
  const viewerColorsRef = useRef(mutinyTheme.viewer)
  const [levelElevations, setLevelElevations] = useState<Record<string, number>>({})
  const [config, setConfig] = useState<SurfaceConfig | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [viewerError, setViewerError] = useState<string | null>(null)
  const [phase, setPhase] = useState<string>('Opening the model…')
  // The trade add-ons are their own download, fetched beside the model's config; the session opens once they are installed.
  const [addOnsReady, setAddOnsReady] = useState(() => addOns() !== null)
  useEffect(() => {
    if (addOnsReady) return
    let cancelled = false
    loadAddOns()
      .then(() => {
        if (!cancelled) setAddOnsReady(true)
      })
      .catch((err: unknown) => {
        console.error('[BuildingModelSurface] the add-ons failed to load', err)
        if (!cancelled) setLoadError(`The trade tools for this model didn't load (${err instanceof Error ? err.message : String(err)}).`)
      })
    return () => {
      cancelled = true
    }
  }, [addOnsReady])
  const [references, setReferences] = useState<(LoadedReference & { bytes: number })[]>([])
  const [loadingReferenceIds, setLoadingReferenceIds] = useState<ReadonlySet<string>>(() => new Set())
  const [loadingReferenceLabel, setLoadingReferenceLabel] = useState<string | null>(null)
  const [restoredOpenScope, setRestoredOpenScope] = useState<string | null>(null)
  const [openedFromTreeDone, setOpenedFromTreeDone] = useState<string | null>(null)
  /** The free 3D model's phase, filter and group visibility (this tab only; saved views keep their own). Defaults to Show complete so multi-phase models open solid rather than halftoned. */
  const [freeDisplay, setFreeDisplay] = useState<DisplayContext>({ phaseFilterId: 'pf-complete' })
  /** 4D playback: the planned day the live model shows (Manage, then Play 4D schedule); null when playback is closed. */
  const [playback, setPlayback] = useState<{ scope: string; date: string; followPhase: boolean } | null>(null)
  // Start with the same visible geometry the first view will show, even on reconnect.
  const freeDisplayRef = useRef(freeDisplay)
  freeDisplayRef.current = freeDisplay
  const [organizationDialog, setOrganizationDialog] = useState<'groups' | 'phases' | 'filters' | 'stages' | 'addons' | 'codes' | 'message-units' | null>(null)
  const [coordinationOpen, setCoordinationOpen] = useState(false)
  /** Tag styles open: on which style, previewed on which element. */
  const [tagStylesOpen, setTagStylesOpen] = useState<{ readonly styleId: string | null; readonly sampleElementId: string | null } | null>(null)
  const [textStylesOpen, setTextStylesOpen] = useState(false)
  const [level, setLevel] = useState<string>('all')
  const [connection, setStatus] = useState<ConnectionStatus>('connecting')
  const [problem, setProblem] = useState<ConnectionProblem | null>(null)
  const [save, setSave] = useState<SaveState>({ pending: 0, retrying: 0, message: null })
  const [people, setPeople] = useState<ReadonlyMap<string, Presence>>(new Map())
  const [selection, setSelection] = useState<Selection | null>(null)
  const [privatePartPositionPreview, setPrivatePartPositionPreview] = useState<PrivatePartPositionPreview | null>(null)
  /** The open model as the session last showed it (drag preview included), for every panel through selectors. */
  const [modelStore] = useState(() => new ModelStore())
  /** The session's committed view (no drag preview): the part and run properties in the Inspector read it. */
  const [viewStore] = useState(() => new ModelStore())
  // Saved geometry only. Inspector predictions and drag previews must not become measure pins.
  const [measureStore] = useState(() => new ModelStore())
  const [runEndPins, setRunEndPins] = useState<RunEndPins | null>(null)
  /** Edits paused, the branch and merge availability from the session, updated on its events (not on re-renders). */
  const [sessionChromeStore] = useState(() => new SessionChromeStore<SurfaceSyncChannel, BranchRef>())
  const sessionChrome = useSessionChrome(sessionChromeStore)
  // An add-on's workflow code arriving (or failing) changes what its ribbon commands say.
  useContributionsVersion()
  /**
   * The model for the surface's own chrome (levels, part types, systems, the site, documents,
   * organization), refreshed only by an edit to those: an ordinary edit doesn't re-render the surface.
   * Readers of other elements read the store (`ModelFromStore`), or `currentModel()` when they run.
   */
  const [chromeSelector] = useState(createSurfaceChromeSelector)
  const model = useModelSelector(modelStore, chromeSelector)
  const printBlackOnly = useModelSelector(modelStore, printBlackOnlySelector)
  const unitSystem = useModelSelector(modelStore, selectUnitSystem)
  /** The newest model, for handlers and effects; reading it never re-renders the surface. */
  const currentModel = useCallback((): ModelState | null => modelStore.getSnapshot().model, [modelStore])
  const selectedIds = useMemo<readonly string[]>(() => (selection?.kind === 'authored' ? [selection.element.id] : selection?.kind === 'group' ? selection.ids : []), [selection])
  /** The model for readers of the selection (label, totals, copy, the "+" handles): refreshed when a selected element changes. */
  const selectionModelSelector = useMemo(() => createModelForIdsSelector(selectedIds), [selectedIds])
  const selectionModel = useModelSelector(modelStore, selectionModelSelector)
  const { router, pathname, searchParams } = useEditorNavigation()
  /** New list schedule dialog, open on this category; null: closed. */
  const [listScheduleFor, setListScheduleFor] = useState<ScheduleCategory | null>(null)
  // The one New schedule window's starting pick when a trade's button opened it (`form:<kind>`); undefined: what it lists by category.
  const [schedulePick, setSchedulePick] = useState<string | undefined>(undefined)
  const [equipmentListFor, setEquipmentListFor] = useState<EquipmentListTrade | null>(null)
  /** Firm and project equipment fields over the built-in baseline (equipment list columns, Inspector sections). */
  const equipmentLibrary = useEquipmentLibraryFrom(host.data.firmLibrary, projectId)
  /** The Not placed yet list, opened from this ribbon tab's Plan group; null: closed. */
  const [notPlacedFor, setNotPlacedFor] = useState<string | null>(null)
  /** A part from Not placed yet being placed in the live view; null: none. */
  const [plannedPlacing, setPlannedPlacing] = useState<PlannedPlacing | null>(null)
  /** Spaces and zones in the left panel (Plan › Spaces). */
  const [spacesOpen, setSpacesOpen] = useState(false)
  /** The add-on rail section open in the left panel (its id); null: none. */
  const [openRail, setOpenRail] = useState<string | null>(null)
  const [questionFocus, setQuestionFocus] = useState<{ readonly questionId: ElementId } | null>(null)
  const openQuestion = useCallback((questionId: ElementId) => {
    setQuestionFocus({ questionId })
    setCoordinationOpen(true)
  }, [])
  /** One loads engine per open model, advanced from each edit (k2-loads). */
  const [loadsLayer] = useState(() => new LoadsLayer())
  const [sectionOn, setSectionOn] = useState(false)
  const [freeProjection, setFreeProjection] = useState<Projection>('perspective')
  /** Someone without edit access switched a saved 3D view's projection: shown here only, not saved. */
  const [projectionLook, setProjectionLook] = useState<{ key: string; value: Projection } | null>(null)
  const [showStats, setShowStats] = useState(false)
  const [statsFeed] = useState(() => new ViewerStatsFeed())
  const [dragHint, setDragHint] = useState<string | null>(null)
  const [referenceList, setReferenceList] = useState<ReferenceInfo[] | null>(null)
  const currentReferences = useMemo(() => referenceList ?? config?.references ?? [], [referenceList, config?.references])
  const projectReferenceIds = useMemo(() => currentReferences.map((r) => r.id), [currentReferences])
  const [linkOpen, setLinkOpen] = useState(false)
  const [connectAgentOpen, setConnectAgentOpen] = useState(false)
  const [assistantSelection, setAssistantSelection] = useState<AssistantSelectionContext | null>(null)
  const [canLink, setCanLink] = useState(false)
  const [unplaced, setUnplaced] = useState<ReadonlyMap<string, UnplacedState>>(new Map())
  const [tool, setTool] = useState<BuildingModelTool>('select')
  const [placeType, setPlaceType] = useState<CatalogEntry | null>(null)
  const [placeLevel, setPlaceLevel] = useState<string | null>(null)
  /** The sheet a view was opened from by double-clicking it there (the way back). */
  const [returnSheet, setReturnSheet] = useState<string | null>(null)
  const [redlineReview, setRedlineReview] = useState<RedlineReviewRequest | null>(null)
  /** Active 3D Focus / X-Ray isolation state (dimming non-focused model geometry while framing target elements). */
  const [focusIsolation, setFocusIsolation] = useState<{
    readonly ids: readonly string[]
    readonly label: string
    readonly returnTo?: { readonly kind: 'hub'; readonly section: ProjectHubSection; readonly recordId?: string } | { readonly kind: 'sheet'; readonly sheetId: string }
  } | null>(null)
  /** Highlighted record id inside Project Hub when navigated from a drawing sheet's coordination strip. */
  const [hubFocusRecordId, setHubFocusRecordId] = useState<string | null>(null)
  /** The plan or section opened for editing in place on the open sheet (double-click), null when none. */
  const [sheetModelView, setSheetModelView] = useState<string | null>(null)
  /** That view's screen ↔ plan points through the sheet's paper, when it is a floor or ceiling plan (plan tools draw in it). */
  const [sheetPlanPointer, setSheetPlanPointer] = useState<PlanPointer | null>(null)
  const [placeHeightFt, setPlaceHeightFt] = useState('0')
  /** The Place height the person typed and what for: choosing the same kind of part keeps it. */
  const placeHeightTyped = useRef<TypedPlaceHeight>(null)
  const [routeChoices, setRouteChoices] = useState<RouteChoices>(DEFAULT_ROUTE)
  /** Tracks when the user explicitly set route choices (e.g. via Create similar or manual edit) so late-arriving saved defaults don't clobber inherited elevation/level. */
  const routeChoicesTouchedRef = useRef(false)
  // The Route panel opens on the person's saved defaults (database, per person and project).
  const routeDefaults = useRouteDefaultsFrom(host.data.routeDefaults, projectId, (rows) => {
    if (routeChoicesTouchedRef.current) return
    setRouteChoices((c) => rows.reduce((acc, r) => (r.effective ? choicesWithDefaults(acc, r.domain, r.effective) : acc), c))
  })
  /** Id a new system gets when the next route creates it (kept while you draw, so retries make one system). */
  const [newSystemId, setNewSystemId] = useState(() => newElementId('sys'))
  const [routePoints, setRoutePoints] = useState(0)
  const [toolHint, setToolHint] = useState<string | null>(null)
  const hintRef = useHintRef(toolHint)
  /** The last refusal, so the hint line shows it in the warning tone while it is still the hint. */
  const [refusal, setRefusal] = useState<string | null>(null)
  const [provenanceBlocked, setProvenanceBlocked] = useState<ProvenanceBlockedEdit | null>(null)
  /** The origin marker (Show origin & axes), which point it sits on, and Move origin. */
  const [showOrigin, setShowOrigin] = useState(false)
  const [originPoint, setOriginPoint] = useState<OriginPoint>('project_base_point')
  const [movingOrigin, setMovingOrigin] = useState(false)
  /** How the last origin move applied (this session); the next move offers it first. */
  const [originMode, setOriginMode] = useState<OriginMoveMode>('move_point')
  /** While dragging the origin, a click in the view places it instead of selecting. */
  const movingOriginRef = useRef(false)
  const [coordinatesOpen, setCoordinatesOpen] = useState<CoordinatesTab | null>(null)
  const [pickingNorth, setPickingNorth] = useState(false)
  const [undoState, setUndoState] = useState<UndoState>({ undo: null, redo: null })
  const [pendingDelete, setPendingDelete] = useState<{ ids: string[]; title: string; plan: DeletePlan } | null>(null)
  /** The tab you picked, for what was open when you picked it; opening something else (or selecting) shows its own tab. */
  /** The drawing tool, for the drawing it was picked in; a newly opened drawing starts on Select. */
  const [drawingPick, setDrawingPick] = useState<{ readonly openKey: string; readonly tool: DrawingTool }>({ openKey: '', tool: 'select' })
  const [lastDetailShape, setLastDetailShape] = useState<DetailShape>('line')
  const [drawingTools, setDrawingTools] = useState<readonly DrawingTool[]>([])
  const [levelRequest, setLevelRequest] = useState<LevelRequest | null>(null)
  const [routeChecks, setRouteChecks] = useState<readonly RouteCheck[]>([])
  const [routeTickMarks, setRouteTickMarks] = useState<Pick<LivePlanRouteTicksProps, 'ticks' | 'pieces'> | null>(null)
  const [planeDialogOpen, setPlaneDialogOpen] = useState(false)
  const [showLevels, setShowLevels] = useState(false)
  /** Bumped by the ribbon's Edit type, so the part's properties open the type editor. */
  const [editTypeRequest, setEditTypeRequest] = useState(0)
  /** The part editor; `spot`: Model in place, whose first save also places the part there. */
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [partEditor, setPartEditor] = useState<{ definition: PartTypeDefinition | null; projectDefinition?: PartTypeDefinition; freshCopy?: boolean; sketchAction?: CatalogSketchAction; spot?: InPlaceSpot | null } | null>(null)
  const [shapeEditor,setShapeEditor] = useState<{ entry: CatalogEntry; partId?: string } | null>(null)
  const partPage = libraryOpen || partEditor !== null || shapeEditor !== null
  function browseLibrary(section: LibrarySection) {
    setLibrarySection(section)
    setLibraryOpen(true)
  }
  const editProjectPart = (definition: PartTypeDefinition) => {
    if (!definition.model && selection?.kind === 'authored' && selection.element.kind === 'part') {
      const part = selection.element
      const entry = sessionRef.current?.partCatalog().find(t => t.typeId === part.typeId)
      if (entry && canEdit) setShapeEditor({ entry, partId: part.id })
      return
    }
    setPartEditor({ definition, projectDefinition: sessionRef.current?.partFamilyForEditing(definition) ?? definition })
  }
  /** Model in place is waiting for the click that says where the part goes. */
  const [inPlacePick, setInPlacePick] = useState(false)
  const movingRef = useRef(false)
  /** A box being dragged (window / crossing), in client pixels. */
  const [boxDrag, setBoxDrag] = useState<BoxDrag | null>(null)
  const boxRef = useRef<BoxDrag | null>(null)
  const runDragRef = useRef(false)
  const routeDragRef = useRef<{ x: number; y: number; started: boolean } | null>(null)
  const [boxFilter, setBoxFilter] = useState<Readonly<Record<BoxCategory, boolean>>>({ duct: true, pipe: true, parts: true })
  const [axisLock, setAxisLockState] = useState<AxisLock>('auto')
  /** The lock to go back to when Alt (any angle) is let go; null while Alt isn't held. */
  const altLockRef = useRef<AxisLock | null>(null)
  const [axisBadge, setAxisBadge] = useState<{ text: string; x: number; y: number } | null>(null)
  const [grabHandle, setGrabHandle] = useState<{ x: number; y: number; kind: 'segment' | 'corner' | 'end'; hint: string } | null>(null)
  useEffect(() => viewer?.onCameraChange(() => setGrabHandle(null)), [viewer])
  const [plusHandles, setPlusHandles] = useState<readonly PlusHandle[]>([])
  /** A "+" was picked: once the Route tool is armed with the piece's choices, start on this open end. */
  const pendingRouteStart = useRef<{ readonly elementId: string; readonly port: string } | null>(null)
  /** A part connector "+" was picked (including vertical ports like bottom-port expansion tanks). */
  const pendingConnectorStart = useRef<{ readonly partId: string; readonly connectorId: string } | null>(null)
  const [faceHandles, setFaceHandles] = useState<readonly FaceHandle[]>([])
  /** A top / bottom "+" was picked: once the Route tool is armed with the run's choices, start off that face. */
  const pendingFaceStart = useRef<FaceHandle | null>(null)
  // A "+" on a sloped pipe's side, waiting for the Route tool to arm.
  const pendingSideStart = useRef<{ readonly elementId: string; readonly s: number } | null>(null)
  // Pipe run › Add elbow: once the Route tool is armed with the run's choices, start an elbow turn off its open end.
  const pendingElbowRun = useRef<string | null>(null)
  // Free 3D model view (no saved ViewElement): per-tab hidden elements & categories set from the 3D right-click menu.
  const [freeCategoryProps, setFreeCategoryProps] = useState<{
    readonly hiddenElementIds?: readonly string[]
    readonly hiddenCategories?: readonly ViewCategory[]
    readonly categoryOverrides?: NonNullable<NonNullable<ViewElement['props']>['categoryOverrides']>
  }>({})
  const hasFreeCategoryHide =
    (freeCategoryProps.hiddenElementIds?.length ?? 0) > 0 ||
    (freeCategoryProps.hiddenCategories?.length ?? 0) > 0 ||
    Object.keys(freeCategoryProps.categoryOverrides ?? {}).length > 0
  const [offsetArmed, setOffsetArmed] = useState(false)
  // Route › Inherit: the next click in the view takes what is clicked's height, size, system and slope.
  const [inheritArmed, setInheritArmed] = useState(false)
  const applyInheritRef = useRef<(pick: InheritPick) => void>(() => undefined)
  /** The live session once it has a model (state, so render can read levels and types from it). */
  const [live, setLive] = useState<ModelSession | null>(null)
  const publishActivity = useCallback((activity: Presence['activity']) => live?.publishActivity(activity), [live])

  const actor = useMemo<Actor>(() => ({ id: userId, name: userName, kind: 'human' }), [userId, userName])

  // The open branch rides on the address (`?branch=`): the route answers that branch's model id, and a new one reopens the session.
  const pageBranch = branchIdFromHref(`?${searchParams.toString()}`)
  // Round 9 lane Q9: who you are to a question (Ask again, the bell), and stale answers told once.
  const questionMe = useMemo<AuthorRef>(() => ({ provider: 'unsigned', subject: userId, kind: 'person', displayName: userName }), [userId, userName])
  // Round 9 lane Q9: the bell's "Questions for you" opens a thread by `?question=<id>`.
  const pageQuestion = searchParams.get('question')
  const [seenPageQuestion, setSeenPageQuestion] = useState<string | null>(null)
  if (pageQuestion && pageQuestion !== seenPageQuestion && /^[A-Za-z0-9._:-]{1,200}$/.test(pageQuestion)) {
    setSeenPageQuestion(pageQuestion)
    setQuestionFocus({ questionId: asElementId(pageQuestion) })
    setCoordinationOpen(true)
  }
  useEffect(() => {
    let cancelled = false
    openModelConfig(projectId, { branch: pageBranch })
      .then((body: unknown) => {
        if (!isSurfaceConfig(body)) throw new Error('The model service sent an unexpected answer.')
        if (!cancelled) setConfig((prev) => (prev && prev.authority?.modelId === body.authority?.modelId && prev.authority?.url === body.authority?.url ? prev : body))
      })
      .catch((err: unknown) => {
        console.error('[BuildingModelSurface] config load failed', err)
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Couldn't open the model.")
      })
    return () => {
      cancelled = true
    }
  }, [projectId, pageBranch, openModelConfig])

  // The session opens once per model server (or none); another branch of the same model rides
  // `ModelSession.reconnect` below, so the 3D view, linked models and camera stay put.
  const [openConfig, setOpenConfig] = useState<SurfaceConfig | null>(null)
  if (config !== openConfig && (openConfig === null || config === null || (config.authority?.url ?? null) !== (openConfig.authority?.url ?? null))) setOpenConfig(config)

  useEffect(() => {
    const container = canvasRef.current
    if (!openConfig || !container || !addOnsReady) return
    const session = new ModelSession(container, actor, {
      onPhase: setPhase,
      onReferenceLoaded: (info) => setReferences((prev) => [...prev.filter((r) => r.id !== info.id), info]),
      onReferenceRemoved: (id) => setReferences((prev) => prev.filter((r) => r.id !== id)),
      onModel: (accepted, current, changedIds) => {
        loadsLayer.noteChanged(changedIds)
        modelStore.publish(current, changedIds)
        viewStore.publish(session.currentView(), null)
        measureStore.publish(accepted, null)
        setLive(session)
        sessionChromeStore.notify()
      },
      onStatus: (next) => {
        setStatus(next)
        sessionChromeStore.notify()
      },
      onSaveState: (next) => {
        setSave(next)
        sessionChromeStore.notify()
      },
      onBranchState: () => sessionChromeStore.notify(),
      onPresence: setPeople,
      onActivity: (message) => toast(message),
      onProblem: (next) => {
        setProblem(next)
        sessionChromeStore.notify()
      },
      onSelection: setSelection,
      onStats: statsFeed.publish,
      onUnplaced: (referenceId, state) => setUnplaced((prev) => new Map(prev).set(referenceId, state)),
      onUndoState: setUndoState,
      onSaved: autoSize,
      onRefused: (message) => {
        setRefusal(message)
        setToolHint(message)
      },
      onProvenanceBlocked: (blocked) => {
        setProvenanceBlocked(blocked)
      },
      onRouteChecks: (checks) => {
        setRouteChecks(checks)
        setRouteTickMarks(checks.length > 0 ? { ticks: session.routeTicks(), pieces: session.routeTickPieces() } : null)
      },
      onViewerError: setViewerError,
      onReferenceLoading: (ids, label) => {
        setLoadingReferenceIds(ids)
        setLoadingReferenceLabel(label)
      },
    }, getAccessToken, referencesPort, hostCapabilities, { dracoDecoderPath, ktx2TranscoderPath })
    session.setViewerColors(viewerColorsRef.current)
    session.setDisplayContext(freeDisplayRef.current)
    sessionRef.current = session
    sessionChromeStore.setSource(session)
    const { initialView: startView, openViewId: startOpenViewId } = initialOpenRef.current
    // A branch switch reopens the session while the person stays on whatever they had open; reuse that.
    const current = currentOpenRef.current
    const savedInitial = current ?? (startOpenViewId
      ? null
      : readLastOpenItem({ projectId, modelId: openConfig.authority?.modelId ?? null, userId }))
    const deferReferences = current
      ? current.kind === 'sheet' || current.kind === 'hub' || (current.kind === 'view' && openViewTypeRef.current !== 'three_d')
      : startView === 'sheet' ||
        Boolean(startOpenViewId) ||
        (startView !== 'plan' && (savedInitial?.kind === 'sheet' || savedInitial?.kind === 'hub' || savedInitial?.kind === 'view'))
    session
      .open({
        ...openConfig,
        ...(deferReferences ? { deferReferences: true } : {}),
        ...(visibleReferenceIdsRef.current !== null ? { visibleReferenceIds: visibleReferenceIdsRef.current } : {}),
      })
      .then(() => setViewer(session.viewer))
      .catch((err: unknown) => {
        console.error('[BuildingModelSurface] model open failed', err)
        setLoadError(err instanceof Error ? err.message : "Couldn't open the model.")
        setPhase('')
      })
    return () => {
      session.dispose()
      sessionRef.current = null
      sessionChromeStore.setSource(null)
      setViewer(null)
      setLoadingReferenceIds(new Set())
      setLoadingReferenceLabel(null)
      measureStore.publish(null, null)
    }
  }, [openConfig, addOnsReady, actor, statsFeed, autoSize, loadsLayer, modelStore, viewStore, measureStore, sessionChromeStore, getAccessToken, referencesPort, hostCapabilities, dracoDecoderPath, ktx2TranscoderPath, projectId, userId])

  // Route checks read the firm's and the project's design limits (clearances); until they load, the add-ons' defaults.
  useEffect(() => {
    if (!live) return
    let gone = false
    import('@permitzip/bim-editor/editor/design-limits/design-limits-client')
      .then((m) => m.loadDesignLimitSourcesFrom(firmLibraryPort, projectId))
      .then((limits) => {
        if (!gone) live.setDesignLimits(limits)
      })
      .catch((err: unknown) => {
        console.error('[BuildingModelSurface] design limits failed to load for route checks', err)
        if (!gone) toast.error("The firm's design limits couldn't be loaded, so route checks use the add-ons' defaults. Reload the page to try again.")
      })
    return () => {
      gone = true
    }
  }, [live, projectId, firmLibraryPort])

  /** A linked model became ready, switched version, moved or was unlinked: update the 3D view in place. */
  const refreshRequest = useRef(0)
  const [referenceGeneration, setReferenceGeneration] = useState(0)
  const refreshReferences = useCallback(() => {
    // Withdraw old evidence before awaiting config. Same-URL replacements and
    // placement changes still require a new coordination read.
    const request = ++refreshRequest.current
    setLinkedReferenceLoading()
    openModelConfig(projectId, { fresh: true })
      .then(async (body: unknown) => {
        if (!isSurfaceConfig(body)) throw new Error('The model service sent an unexpected answer.')
        if (request !== refreshRequest.current) return
        if (!body.references.length) clearLinkedReference()
        setReferenceGeneration(request)
        setReferenceList(body.references)
        await sessionRef.current?.syncReferences(body.references)
      })
      .catch((err: unknown) => {
        if (request !== refreshRequest.current) return
        setLinkedReferenceError('The linked model changed. Reload to check its geometry.')
        console.error('[BuildingModelSurface] reference refresh failed', err)
        toast.error("The linked models changed, but the 3D view couldn't update. Reload the page to see them.")
      })
  }, [projectId, openModelConfig])
  useEffect(() => () => { refreshRequest.current++ }, [projectId])

  /** Views, sheets and what is placed on them: unchanged (same object) while an edit touches no document. */
  const documentsModel = useDocumentsModel(modelStore)
  const index = useDocumentIndex(modelStore)
  useModelPacks(model)
  const requestedView = requested.kind === 'view' ? index?.views.find((v) => v.id === requested.id) ?? null : null
  const requestedSheet = requested.kind === 'sheet' ? index?.sheets.find((s) => s.id === requested.id) ?? null : null
  /** The open view or sheet was removed (by someone else, or deleted here): show the 3D model; undo brings it back open. */
  const vanished = index !== null && ((requested.kind === 'view' && !requestedView) || (requested.kind === 'sheet' && !requestedSheet))
  const open: OpenItem = useMemo(() => (vanished ? { kind: 'model', mode: '3d' } : requested), [vanished, requested])
  useEffect(() => {
    currentOpenRef.current = open
  }, [open])
  /** The drawing a click just asked for. Effects read this, because `open` is still the previous one until the next render. */
  const shownRef = useRef(open)
  shownRef.current = open
  const openView = vanished ? null : requestedView
  openViewTypeRef.current = openView?.viewType ?? null
  const renderExport = useRenderExportController(viewer, model, openView?.name, pageBranch ? undefined : host.data.saveRender)
  const openSheet = vanished ? null : requestedSheet
  const openViewAtmosphere = useMemo(() => {
    if (!model || !openView || openView.viewType !== 'three_d') return undefined
    return resolveViewProps(model.elements, openView).props.atmosphere
  }, [model, openView])
  const openViewAtmosphereKey = useMemo(
    () => (openView && openViewAtmosphere ? `${openView.id}:${JSON.stringify(openViewAtmosphere)}` : null),
    [openView, openViewAtmosphere],
  )
  const lastAppliedViewAtmKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!openViewAtmosphereKey || !openViewAtmosphere) return
    if (lastAppliedViewAtmKeyRef.current === openViewAtmosphereKey) return
    lastAppliedViewAtmKeyRef.current = openViewAtmosphereKey
    applyAtmosphereControls(atmosphereControlsFromView(openViewAtmosphere))
  }, [openViewAtmosphereKey, openViewAtmosphere, applyAtmosphereControls])
  const sheetImages = useSheetImagesFrom(host.data.sheetImages, projectId, documentsModel, host.data.drawingFiles)
  const [figureDialog, setFigureDialog] = useState<'chart' | 'picture' | 'pdf' | null>(null)
  const [contentLibraryDialog, setContentLibraryDialog] = useState(false)
  const [calcDialog, setCalcDialog] = useState(false)
  const [placedFigure, setPlacedFigure] = useState<{ readonly id: string } | null>(null)
  // Detail views are only a drawing; ALL schedule views (scheduleV2, legacy list schedules, and form schedules such as panel / gas / lighting controls) open directly in the unified interactive schedule viewer unless the user switches to Print Preview (`viewDisplay === 'drawing'`).
  const showDrawing = open.kind === 'sheet' || (openView !== null && (openView.viewType === 'detail' || viewDisplay === 'drawing'))
  /** A schedule view on its live side opens as the editable grid. */
  const scheduleGridOpen = openView !== null && openView.viewType === 'schedule' && !showDrawing
  const savedInitialItem = useMemo(
    () =>
      !openViewId && initialView !== 'plan'
        ? readLastOpenItem({ projectId, modelId: config?.authority?.modelId ?? null, userId })
        : null,
    [openViewId, initialView, projectId, config?.authority?.modelId, userId],
  )
  const openScopeKey = `${projectId}:${config?.authority?.modelId ?? 'default'}`
  const awaitingSavedRestore =
    !openViewId &&
    initialView !== 'plan' &&
    (initialView === 'sheet' ||
      savedInitialItem?.kind === 'sheet' ||
      savedInitialItem?.kind === 'hub' ||
      savedInitialItem?.kind === 'view') &&
    (index === null || restoredOpenScope !== openScopeKey)
  const awaitingTreeViewOpen =
    Boolean(openViewId) &&
    openedFromTreeDone !== openViewId &&
    (index === null || index.views.some((v) => v.id === openViewId))
  const awaitingInitialViewRestore = awaitingSavedRestore || awaitingTreeViewOpen
  useEffect(() => {
    // The hub and part workspace also cover the project renderer completely.
    const is2d = showDrawing || scheduleGridOpen || open.kind === 'hub'
    const session = sessionRef.current
    if (!session) return
    session.setCanvasCovered(is2d || partPage)
    session.set2dDrawingActive(is2d)
    if (!is2d) {
      if (awaitingInitialViewRestore) return
      void session.resume3dReferences().catch((err: unknown) => {
        console.error('[BuildingModelSurface] resuming linked 3D models failed', err)
      })
      return
    }
    session.abortInFlightReferences()
    // Park linked 3D Fragments models after the tier's idle window on pure 2D sheet/schedule views (15 s constrained / 60 s standard / 180 s workstation).
    const suspendDelayMs = getDeviceBudgets().idle3dSuspendMs
    const timer = setTimeout(() => {
      void session.suspend3dReferences().catch((err: unknown) => {
        console.error('[BuildingModelSurface] suspending linked 3D models failed', err)
      })
    }, suspendDelayMs)
    return () => clearTimeout(timer)
  }, [viewer, showDrawing, scheduleGridOpen, open.kind, awaitingInitialViewRestore, partPage])

  // Live heap-pressure watchdog: on Chromium browsers exposing performance.memory, proactively prune
  // cached 2D backgrounds and suspend idle 3D references before the renderer hits Chrome's OOM ceiling.
  useEffect(() => {
    const check = () => {
      const heap = currentHeapUtilization()
      if (!heap) return
      const budgets = getDeviceBudgets()
      if (heap.ratio < budgets.heapPressureThreshold) return
      pruneViewBackgroundCache()
      if (showDrawing || scheduleGridOpen) {
        void sessionRef.current?.suspend3dReferences().catch(() => {})
      }
    }
    const timer = setInterval(check, 10_000)
    return () => clearInterval(timer)
  }, [showDrawing, scheduleGridOpen])
  /** A saved view with a live model is showing its drawing: the model tools switch it to the live model. */
  const liveViewOnDrawing = openView !== null && openView.viewType !== 'detail' && showDrawing
  const planOpen = openView !== null && (openView.viewType === 'floor_plan' || openView.viewType === 'ceiling_plan') && viewDisplay === 'model'
  /** Views drawn on screen as they print: every view on the open sheet, or the open view's drawing. */
  const drawingViews = useMemo(() => {
    if (!documentsModel) return []
    if (openSheet) return sheetViewports(documentsModel, openSheet).map((e) => e.view)
    return openView && showDrawing ? [openView] : []
  }, [documentsModel, openSheet, openView, showDrawing])
  /** The model's levels: a plan's linked background follows the linked level a person chose for its level. */
  const backgroundLevels = useMemo(() => (documentsModel ? modelLevels(documentsModel) : []), [documentsModel])
  const backgroundCutContext = useMemo(
    () => ({
      elements: documentsModel?.elements, projectReferenceIds,
      referenceRevision: JSON.stringify(currentReferences.map(r => [r.id, r.url, r.ifcPlacement, r.discipline])),
    }),
    [documentsModel?.elements, projectReferenceIds, currentReferences],
  )
  const { backgrounds, states: backgroundStates } = useViewBackgroundsFrom(
    host.data.viewBackgrounds,
    projectId,
    drawingViews,
    backgroundLevels,
    backgroundCutContext,
  )
  /** Active sheet/view cuts always take priority over idle background warming so multi-viewport sheets never starve. */
  const activeBackgroundsLoading = Object.values(backgroundStates).some((s) => s.state === 'loading' || s.state === 'updating')
  /** Every plan and section, so opening a sheet draws the architect's background from this tab. */
  const warmViews = useMemo(() => (documentsModel ? elementsOfKind(documentsModel.elements, 'view') : []), [documentsModel])
  useWarmViewBackgroundsFrom(
    host.data.viewBackgrounds,
    projectId,
    warmViews,
    currentReferences.length > 0 && !activeBackgroundsLoading,
    backgroundLevels,
    backgroundCutContext,
  )
  const drawingSection = verticalViewTool !== null && planOpen
  /** A 3D camera (the free model, a 3D view or a section's live model) fills the canvas. */
  const live3dOpen = open.kind !== 'hub' && !showDrawing && !planOpen && !(open.kind === 'model' && open.mode === 'plan')
  const authorityModelId = config?.authority?.modelId ?? null
  const [reviewDrawer, setReviewDrawer] = useState<'none' | 'branch_diff' | 'proposals'>('none')
  const [reviewRailExpandNonce, setReviewRailExpandNonce] = useState(0)
  const [sheetDiffHost, setSheetDiffHost] = useState<HTMLDivElement | null>(null)
  const [knownBranches, setKnownBranches] = useState<readonly BranchRef[]>([])
  const [pinnedComparison, setPinnedComparison] = useState<PinnedBranchComparison | null>(null)
  const [compareBranchSeed, setCompareBranchSeed] = useState<string | null>(null)
  const assistantScope = JSON.stringify([projectId, hostCapabilities.agentProjectId, authorityModelId, pageBranch, userId])
  const proposalQueue = useAgentProposalQueue(authorityModelId, Boolean(host.capabilities.devProposalQueue), assistantScope)
  useLayoutEffect(() => {
    setAssistantSelection(null)
    setSelection(null)
  }, [assistantScope])
  const pendingMergeApprovals = usePendingMergeApprovals(projectId, Boolean(authorityModelId))
  const lastAnnouncedApprovalCountRef = useRef(0)
  useEffect(() => {
    if (pendingMergeApprovals.count > lastAnnouncedApprovalCountRef.current) {
      const n = pendingMergeApprovals.count
      toast.info(`${n} merge approval${n === 1 ? '' : 's'} waiting for you`, {
        action: {
          label: 'Open approvals',
          onClick: () => setCoordinationOpen(true),
        },
      })
    }
    lastAnnouncedApprovalCountRef.current = pendingMergeApprovals.count
  }, [pendingMergeApprovals.count])
  const reviewRailActive = !!publishedReview || !redlineReview && (reviewDrawer === 'branch_diff' || (reviewDrawer === 'proposals' && proposalQueue.available))
  const canShowRunMeasure = live3dOpen && !scheduleGridOpen
  const propertiesOpen = reviewRailActive || selection !== null || (!showDrawing && openView !== null) || (canShowRunMeasure && runEndPins !== null)
  const livePlanOpen = !showDrawing && (planOpen || (open.kind === 'model' && open.mode === 'plan'))
  // A saved 3D view keeps its projection; the free model and sections use this tab's choice.
  const viewItemKey = open.kind === 'model' || open.kind === 'hub' ? null : `${open.kind}:${open.id}`
  const savedProjection: Projection | null = openView?.viewType === 'three_d' ? (openView.props?.projection ?? 'perspective') : null
  const projection: Projection = (projectionLook && projectionLook.key === viewItemKey ? projectionLook.value : null) ?? savedProjection ?? freeProjection

  useEffect(() => {
    if (vanished) toast(`That ${requested.kind} was removed, so the 3D model is showing. Ctrl+Z brings it back if you removed it.`)
  }, [vanished, requested.kind])

  /** Floor elevation of a level: the same-floor model level's, else the linked models' storey (cached); 0 when neither has it. */
  const elevationOf = useCallback(
    async (levelName: string | undefined): Promise<number> => {
      if (!levelName) return 0
      const own = model ? viewModelLevel(model, levelName) : null
      if (own) return own.elevationMm
      const cached = levelElevations[levelName]
      if (cached !== undefined) return cached
      const found = (await sessionRef.current?.viewer?.levelElevationMm(levelName)) ?? null
      const value = found ?? 0
      setLevelElevations((prev) => ({ ...prev, [levelName]: value }))
      return value
    },
    [levelElevations, model],
  )
  /** The open view's floor, the one its drawing and the live canvas both cut from. */
  const openFloorMm = openView ? ((model ? viewFloorMm(model, openView.props?.level, openView.props?.levelElevationMm) : null) ?? levelElevations[openView.props?.level ?? ''] ?? 0) : 0

  const site = useModelSelector(modelStore, selectSite)
  const originVisible = showOrigin && !showDrawing
  // The marker sits on the chosen point; with nothing selected or loaded the 3D view orbits around the project base point.
  useEffect(() => {
    if (!viewer) return
    const p = originPointPosition(site, originPoint)
    viewer.setOriginGizmo(kernelToScene(p.x, p.y, p.z), originVisible)
    viewer.setProjectOrigin(kernelToScene(site.basePoint.x, site.basePoint.y, site.basePoint.z))
  }, [viewer, site, originPoint, originVisible])
  // Before the camera effect, so a turned plan (true north or the working angle) opens already turned.
  const planUpDeg = planOpen && openView ? viewRotationDeg(site, openView) : 0
  useEffect(() => {
    viewer?.setPlanUp(planUpDeg)
  }, [viewer, planUpDeg])

  // Latest values for the camera effect, which runs only when what is open changes (not on every revision).
  const latest = useRef({ openView, level, elevationOf, cameraFor: cameraMemory.cameraFor })
  useEffect(() => {
    latest.current = { openView, level, elevationOf, cameraFor: cameraMemory.cameraFor }
  })
  const openKey = open.kind === 'model' ? `model:${open.mode}` : open.kind === 'hub' ? `hub:${open.section}` : `${open.kind}:${open.id}:${openView?.version ?? 0}`
  const travelViewOpen = livePlanOpen || (live3dOpen && !scheduleGridOpen)
  const privatePositionTargetKey = `${openKey}:${viewDisplay}:${sheetModelView ?? ''}`
  const previewPositionForDrawing = useCallback((partId: string, preview: PartPositionPreview | null) => {
    setPrivatePartPositionPreview((current) => preview
      ? { partId, preview, targetKey: privatePositionTargetKey }
      : current?.partId === partId && current.targetKey === privatePositionTargetKey ? null : current)
  }, [privatePositionTargetKey])
  const drawingPositionPreview = privatePartPositionPreviewFor(privatePartPositionPreview, privatePositionTargetKey)
  // Switching projection keeps the picture, so saving it on the view must not re-frame the camera to the crop box.
  const cameraKey = open.kind === 'model' || open.kind === 'hub' || !openView ? openKey : `${open.kind}:${open.id}:${framingSignature(openView)}`

  // Before the camera effect, so a saved orthographic view opens orthographic.
  useEffect(() => {
    viewer?.setProjection(projection)
  }, [viewer, projection])

  // What the canvas last showed (a drawing doesn't move it), so coming back to the same whole-model plan keeps its camera.
  const shownCamera = useRef<{ readonly viewer: unknown; readonly key: string } | null>(null)
  // Where the Top-down plan was left, for this tab: it reopens there after other views.
  const topDownPlan = useRef(new TopDownPlanMemory())
  // A settle while a placement is still running says where the camera was, not where this person is.
  const cameraPlacing = useRef(new CameraPlacement())
  const [witness, setWitness] = useState<string | null>(null)
  useEffect(() => {
    if (!viewer || !live3dOpen || !witness) return
    viewer.setXrayOverlay(witness)
    return () => viewer.setXrayOverlay(null)
  }, [viewer, live3dOpen, witness])
  const pendingInspection = useRef<SampledCameraPose | null>(null)
  const publicationPreview = publishedReview?.publicationPreview ? publishedReview : null
  const [previewCanvas, setPreviewCanvas] = useState<{ review: PublishedModelReview; viewer: ModelViewer3D } | null>(null)
  // Read before the canvas resizes under the drawing and the viewer re-fits the plan beneath it.
  useLayoutEffect(() => {
    if (viewer && showDrawing && shownCamera.current?.viewer === viewer) topDownPlan.current.coveredByDrawing(viewer, shownCamera.current.key)
  }, [viewer, showDrawing])
  // Save the probes with the camera so renaming the view never changes its body.
  const walkProfile = !showDrawing && openView?.viewType === 'three_d' ? openView.props?.walkProfile : undefined
  useEffect(() => {
    if (!viewer || !walkProfile) return
    viewer.setGameWalkProfile({ eyeHeightM: walkProfile.eyeHeightMm / 1000, bands: walkProfile.bandsMm, maxStepMm: walkProfile.maxStepMm })
    return () => viewer.setGameWalkProfile()
  }, [viewer, walkProfile])
  // The camera follows what is open; drawings are drawn by the sheet engine instead.
  useEffect(() => {
    setPreviewCanvas(null)
    if (cameraKey !== 'model:3d' || showDrawing) pendingInspection.current = null
    if (!viewer || showDrawing) return
    const previousKey = shownCamera.current?.viewer === viewer ? shownCamera.current.key : null
    const returning = previousKey === cameraKey
    if (shownCamera.current?.viewer === viewer) topDownPlan.current.switching(viewer, shownCamera.current.key, cameraKey)
    shownCamera.current = { viewer, key: cameraKey }
    const { openView: view, level: levelFilter, elevationOf: elevation, cameraFor } = latest.current
    const current = currentModel()
    const placement = cameraPlacing.current.startView()
    const run = async () => {
      if (cameraKey.startsWith('model:')) {
        const planCamera = topDownPlan.current.cameraFor(viewer, cameraKey)
        placement.beginMove()
        await openWholeModel(viewer, cameraKey === 'model:plan' ? 'plan' : '3d', levelFilter, { frame: !returning, planCamera })
        // The model's own 3D reopens where this person left it.
        if (cameraKey !== 'model:3d' || placement.cancelled) return
        // Let the publication overlay frame its own bounds after the mode switch.
        // Restoring a saved camera or fitting the site can hide a proposed addition.
        if (publicationPreview) {
          setPreviewCanvas({ review: publicationPreview, viewer })
          return
        }
        // A check opened from plan owns the first shot after the mode switch.
        // Restoring the previous camera or fitting the site would erase it.
        if (pendingInspection.current) {
          const pose = pendingInspection.current
          pendingInspection.current = null
          await viewer.previewCameraPose(pose)
          if (!placement.cancelled) cameraPlacing.current.didFitFree3d(viewer)
          return
        }
        const left = cameraFor(FREE_3D_KEY)
        const fit = cameraPlacing.current.openFree3d(viewer, previousKey, Boolean(left))
        if (left) await viewer.setCamera3d(left)
        else if (fit) {
          const session = sessionRef.current
          if (session?.viewer !== viewer) return
          const applied = await session.frameWork(() => !placement.cancelled && sessionRef.current === session && shownRef.current.kind === 'model' && shownRef.current.mode === '3d')
          if (applied) cameraPlacing.current.didFitFree3d(viewer)
        }
        return
      }
      if (!view || !current) return
      // Saved plans need native solids to set their cut. Keep that geometry
      // out of the editor shell and ignore a late import after a tab change.
      const { livePlanCutMm, liveView } = await import('@permitzip/bim-viewer-3d/light')
      if (placement.cancelled) return
      const props = view.props ?? {}
      // The same levels and floor the view's drawing uses, so what prints is what you edit.
      const shown = liveView(current, view)
      const floor = shown.floorMm ?? (await elevation(props.level))
      if (placement.cancelled) return
      placement.beginMove()
      viewer.setAuthoredLevels(shown.levels)
      if (view.viewType === 'floor_plan' || view.viewType === 'ceiling_plan') {
        await viewer.setVerticalSection(null)
        if (placement.cancelled) return
        await viewer.isolateLevel(props.level ?? null)
        if (placement.cancelled) return
        const cut = livePlanCutMm(current, view, floor)
        viewer.setMode('plan', cut)
        viewer.setPlanCut(cut)
        await viewer.framePlanRect(view.cropMin, view.cropMax, { animate: false })
        // Crop view on: the live model is cut at the crop box too, as it prints.
        if (!placement.cancelled) viewer.setPlanCrop(props.cropView === false ? null : { min: view.cropMin, max: view.cropMax })
      } else if ((view.viewType === 'section' || view.viewType === 'elevation') && props.section) {
        await viewer.isolateLevel(null)
        if (placement.cancelled) return
        await viewer.setVerticalSection({ ...props.section, eyeElevationMm: floor + 1600 })
      } else if (view.viewType === 'three_d') {
        await viewer.setVerticalSection(null)
        if (placement.cancelled) return
        viewer.setMode('3d')
        viewer.setPlanCrop(null)
        await viewer.isolateLevel(props.level ?? null)
        if (placement.cancelled) return
        // The 3D crop box itself is applied by useCrop3d.
        // Where this person left this view last, else the view's own camera (what prints).
        const camera = cameraFor(view.id) ?? viewCamera3d(current, view)
        if (camera) await viewer.setCamera3d(camera)
        else await viewer.framePlanRect(view.cropMin, view.cropMax)
        if (!placement.cancelled && startsGameWalk(view)) {
          viewer.setGameWalk?.(true)
        }
      }
    }
    void run().catch((err: unknown) => {
      if (placement.cancelled) return
      console.error('[BuildingModelSurface] opening the view in the canvas failed', { cameraKey, err })
      toast.error("The view couldn't be shown in the canvas. Its printed drawing is still available.")
    }).finally(placement.finish)
    return placement.cancel
  }, [cameraKey, showDrawing, viewer, currentModel, cameraMemory.loaded, publicationPreview])

  // Remember where this person is in a 3D view each time the camera rests (saved per person, per view, in the database).
  const cameraRememberKey = redlineReview || publicationPreview ? null : cameraMemoryKey(open, openView, showDrawing)
  const rememberCamera = cameraMemory.remember
  useEffect(() => {
    if (!viewer || !cameraRememberKey || !cameraMemory.loaded) return
    return viewer.onCameraSettled(() => {
      // Opening a view moves the camera in steps: a settle that lands while the placement is still
      // running says where the camera was before the view opened (the previous view's position),
      // not where this person is — remembering it would make the view open at the previous view's
      // camera from then on.
      if (cameraPlacing.current.inFlight) return
      const camera = viewer.camera3dState()
      if (camera) rememberCamera(cameraRememberKey, camera)
    })
  }, [viewer, cameraRememberKey, cameraMemory.loaded, rememberCamera])

  // A walk shows its keys while it holds, however it started (the toolbar's Walk button or W); they leave with it.
  useEffect(() => {
    if (!viewer) return
    const GAME_WALK_HINT = 'Game Walk — WASD / Arrows move · Click viewport for mouse look · Shift sprint · C crouch · Esc exit'
    const offWalk = viewer.onWalkChange((walking) => setToolHint((hint) => (walking ? WALKING_HINT : hint === WALKING_HINT ? null : hint)))
    const offGameWalk = viewer.onGameWalkChange((active) => setToolHint((hint) => (active ? GAME_WALK_HINT : hint === GAME_WALK_HINT ? null : hint)))
    return () => {
      offWalk()
      offGameWalk()
    }
  }, [viewer])

  // Live 3D visual style: open view's style (if any), or the user's quick-toggle on the free 3D model tab.
  const [freeVisualStyle, setFreeVisualStyle] = useState<'shaded_edges' | 'realistic'>('shaded_edges')
  const liveStyle = openView && !showDrawing ? openView.props?.visualStyle ?? 'shaded_edges' : freeVisualStyle
  useEffect(() => {
    viewer?.setVisualStyle(liveStyle)
  }, [viewer, liveStyle])

  const [walkDropMode, setWalkDropMode] = useState(false)
  const [gameWalking, setGameWalking] = useState(false)

  useEffect(() => {
    if (!viewer) {
      setGameWalking(false)
      return
    }
    setGameWalking(viewer.gameWalking?.() ?? false)
    const unsub = viewer.onGameWalkChange?.((active) => {
      setGameWalking(active)
      if (active) {
        sessionRef.current?.clearHover()
        setToolHint(null)
      }
    })
    return () => { unsub?.() }
  }, [viewer])

  useEffect(() => {
    if (!walkDropMode) {
      viewer?.setWalkDropPreview?.(null)
      return
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        setWalkDropMode(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      viewer?.setWalkDropPreview?.(null)
    }
  }, [walkDropMode, viewer])

  useEffect(() => {
    if (showDrawing || planOpen) setWalkDropMode(false)
  }, [showDrawing, planOpen])

  const dropAtGroundFloor = useCallback(() => {
    if (!viewer) return
    let xM = 0
    let yM = 0
    let zM = 0
    if (model) {
      const levels = elementsOfKind(model.elements, 'level')
      const sortedLevels = [...levels].sort((a, b) => a.elevationMm - b.elevationMm)
      const groundLevel = sortedLevels.find((l) => l.elevationMm >= -100) ?? sortedLevels[0]
      const groundElevMm = groundLevel?.elevationMm ?? 0
      const groundLevelId = groundLevel?.id
      const groundLevelName = groundLevel?.name
      const onGround = (lvl?: string) => !groundLevel || !lvl || lvl === groundLevelId || lvl === groundLevelName
      const rooms = elementsOfKind(model.elements, 'room').filter(
        (e) => e.outline.length >= 3 && onGround(e.partition?.level),
      )
      const pickRoom = rooms.find((r) => /lobby|reception|entry|living|studio/i.test(r.name)) ?? rooms[0]
      if (pickRoom) {
        let sx = 0
        let sy = 0
        for (const p of pickRoom.outline) {
          sx += p.x
          sy += p.y
        }
        xM = sx / pickRoom.outline.length / 1000
        yM = groundElevMm / 1000
        zM = -(sy / pickRoom.outline.length) / 1000
      } else {
        const slabs = elementsOfKind(model.elements, 'slab').filter(
          (e) => e.outline.length >= 3 && e.partition?.discipline !== 'civil' && onGround(e.partition?.level),
        )
        const slab = slabs[0]
        if (slab) {
          let sx = 0
          let sy = 0
          for (const p of slab.outline) {
            sx += p.x
            sy += p.y
          }
          xM = sx / slab.outline.length / 1000
          yM = groundElevMm / 1000
          zM = -(sy / slab.outline.length) / 1000
        }
      }
    }
    setWalkDropMode(false)
    if (projection !== 'perspective') viewer.setProjection('perspective')
    viewer.dropIntoGameWalk?.({ x: xM, y: yM, z: zM })
  }, [viewer, model, projection])

  const handleWalkToggle = useCallback(() => {
    if (!viewer) return
    if (viewer.gameWalking?.()) {
      viewer.setGameWalk(false)
      return
    }
    if (viewer.walking()) {
      viewer.setWalk(false)
      return
    }
    if (walkDropMode) {
      setWalkDropMode(false)
      return
    }
    if (projection !== 'perspective') {
      viewer.setProjection('perspective')
    }
    if (viewer.isCameraAerial?.()) {
      setWalkDropMode(true)
    } else {
      viewer.setGameWalk(true)
    }
  }, [viewer, walkDropMode, projection])

  const saved3dViews = useMemo(() => {
    if (!model) return []
    const views = documentIndex(model).views
      .filter((v) => v.viewType === 'three_d')
      .map((v) => ({ id: v.id, name: v.name, realistic: v.props?.visualStyle === 'realistic' }))
    // Walkthroughs & realistic views first so they are one click away in the 3D orientation menu.
    return views.sort((a, b) => {
      const aWalk = a.name.toLowerCase().includes('walkthrough') ? 0 : a.realistic ? 1 : 2
      const bWalk = b.name.toLowerCase().includes('walkthrough') ? 0 : b.realistic ? 1 : 2
      return aWalk - bWalk || a.name.localeCompare(b.name)
    })
  }, [model])

  // The live model draws by the open view's phase, phase filter and groups (or the free model's own choices).
  // 4D playback narrows the live model only, on top of the view's own choices; drawings never read it.
  const playbackScope = (key: string) => JSON.stringify([projectId, pageBranch, key])
  // A saved view's version changes when its visibility or projection changes.
  const scope = playbackScope(showDrawing ? 'drawing' : openItemKey(open))
  const frame = playback?.scope === scope ? playback : null
  useEffect(() => {
    if (playback && !frame) setPlayback(null)
  }, [playback, frame])
  const displayContext = useMemo<DisplayContext>(() => {
    const base = openView ? displayContextOf(openView) : freeDisplay
    return frame ? { ...base, plannedDate: frame.date, followPlannedPhase: frame.followPhase } : base
  }, [openView, freeDisplay, frame])
  useEffect(() => {
    sessionRef.current?.setDisplayContext(displayContext)
  }, [viewer, displayContext])
  // …and by the open view's Visibility/Graphics switches (or free 3D view's right-click hides), the same answer its printed drawing reads.
  useEffect(() => {
    sessionRef.current?.setCategoryView(openView ?? (hasFreeCategoryHide ? { props: freeCategoryProps } : null))
  }, [viewer, openView, hasFreeCategoryHide, freeCategoryProps])

  // The level filter applies to the free 3D model; an open view isolates its own level.
  const modelOpen = open.kind === 'model'
  useEffect(() => {
    if (modelOpen) void sessionRef.current?.viewer?.isolateLevel(level === 'all' ? null : level)
  }, [level, modelOpen])

  useRoofOff(sessionRef, sectionOn, setSectionOn)

  const referenceLevels = useMemo(() => {
    const names = new Set<string>()
    for (const r of references) for (const l of r.levels) names.add(l.name)
    return [...names]
  }, [references])

  /**
   * Levels a new plan can be for: the linked models' storeys, plus the model's
   * own levels that no storey already names (the same floor written "LEVEL 1"
   * and "Level 1" is one entry; drawing matches them either way).
   */
  const ownLevelNames = useModelSelector(modelStore, selectModelLevelNames, shallowArrayEqual)
  const planLevels = useMemo(() => {
    const names = [...referenceLevels]
    const seen = new Set(names.map(normalizeLevelName))
    for (const name of ownLevelNames) {
      if (seen.has(normalizeLevelName(name))) continue
      seen.add(normalizeLevelName(name))
      names.push(name)
    }
    return names
  }, [referenceLevels, ownLevelNames])

  const status: ConnectionStatus | 'read_only' = config && !config.authority ? 'read_only' : connection
  const nativeBlocked = hostCapabilities.requireWriteGrant ? (live ? sessionChrome.editPaused : AWAITING_WRITE_ACCESS) : null
  const canEdit = status !== 'read_only' && model !== null && problem?.kind !== 'no_access' && status !== 'denied' && !nativeBlocked
  const blockedReason =
    status === 'read_only' || problem?.kind === 'no_model'
      ? "Live editing isn't connected for this project, so views and sheets can't be made here yet."
      : problem?.kind === 'no_access' || status === 'denied'
        ? "You can look, but you don't have editing access to this model. Ask a project lead."
        : nativeBlocked ?? 'Connecting to the model server…'

  // Branches, versions, responsibilities, merges and change orders (round 8b) ride the same model socket.
  const syncChannel = sessionChrome.channel
  const socketLive = connection === 'live' || connection === 'degraded'
  const readConfirmedHead = useCallback((channel: BranchChannel) => {
    const session = sessionRef.current
    return session?.syncChannel() === channel ? session.confirmedModel() : null
  }, [])
  const assistantProjectId = hostCapabilities.agentProjectId ?? projectId
  const activeDraft = assistantSelection && sameAssistantTarget(assistantSelection, assistantProjectId, authorityModelId, open, selectedIds)
  useLayoutEffect(() => {
    if (assistantSelection && !activeDraft) setAssistantSelection(null)
  }, [assistantSelection, activeDraft])
  const assistantViewBlocked = !socketLive || !authorityModelId ? 'Wait for the model to connect before attaching a selection.' : save.pending > 0 ? 'Wait for your edits to finish saving before attaching a selection.' : null
  const assistantSelectionBlocked = selectedIds.length > ASSISTANT_SELECTION_MAX
    ? `Select at most ${ASSISTANT_SELECTION_MAX} model elements to attach.`
    : assistantViewBlocked
  const openAssistantSelection = () => {
    const session = sessionRef.current
    const shown = session?.confirmedModel()
    if (!shown || !authorityModelId || assistantSelectionBlocked || (session?.syncChannel()?.pendingCount() ?? 0) > 0) {
      toast.error(assistantSelectionBlocked ?? 'Wait for the model and your edits to finish saving, then attach the selection.')
      return
    }
    const got = captureAssistantSelection({
      model: shown, projectId: assistantProjectId, modelId: authorityModelId,
      branchId: pageBranch ?? parseBranchModelId(projectId)?.branchId ?? null, open, ids: selectedIds,
    })
    if ('error' in got) toast.error(got.error)
    else setAssistantSelection(got.context)
  }
  const assistantReceiptBlocked = (receipt: AssistantSelectionContext): string | null => {
    const session = sessionRef.current
    const shown = session?.confirmedModel()
    if (!shown || !authorityModelId || assistantViewBlocked || (session?.syncChannel()?.pendingCount() ?? 0) > 0)
      return assistantViewBlocked ?? 'Wait for the model and your edits to finish saving, then attach the selection again.'
    if (authorityModelId !== receipt.model_id || (pageBranch ?? parseBranchModelId(projectId)?.branchId ?? null) !== receipt.branch_id)
      return 'The open model or branch changed. Close this draft and attach the selection again.'
    return checkAssistantSelection(receipt, assistantProjectId, shown)?.message ?? null
  }
  const versions = useVersions({ channel: syncChannel, connected: socketLive, projectId, modelId: authorityModelId })
  const versionEntries = versions.state.status === 'ready' ? versions.state.entries : null
  const [historyDialog, setHistoryDialog] = useState<'versions' | 'responsibilities' | 'change_orders' | 'propose_merge' | 'copies' | null>(null)
  // Bumped when the Propose merge dialog closes, so the branch list reads its "awaiting approval" badges again.
  const [proposalsRefreshKey, setProposalsRefreshKey] = useState(0)
  const [startFrom, setStartFrom] = useState<{ readonly key: string; readonly nonce: number } | null>(null)
  const [proposalFocus, setProposalFocus] = useState<{ readonly projectId: string; readonly startingBranch: string | null; readonly request: ProposalObjectFocus } | null>(null)
  const openBranch = useCallback((branchId: string | null) => router.replace(withBranch(`${pathname}?${searchParams.toString()}`, branchId)), [pathname, router, searchParams])
  const inspectProposalObject = useCallback((request: ProposalObjectFocus) => {
    const base = authorityModelId ? parseBranchModelId(authorityModelId)?.baseModelId ?? authorityModelId : null
    if (!base || parseBranchModelId(request.modelId)?.baseModelId !== base) {
      toast('This imported object is not from this model.')
      return
    }
    setProposalFocus({ projectId, startingBranch: pageBranch, request })
    if (pageBranch !== request.branchId) openBranch(request.branchId)
  }, [authorityModelId, openBranch, pageBranch, projectId])
  // A branch switch on the same model server keeps the session; edits still saving make it wait, and the address goes back.
  const switchAuthorityUrl = config?.authority?.url ?? null
  const switchModelId = config?.authority?.modelId ?? null
  const readSavedExportModel = useCallback((shownModelId: string | null) =>
    confirmedExportSource(sessionRef.current?.syncChannel(), switchModelId, shownModelId), [switchModelId])
  useEffect(() => {
    const session = sessionRef.current
    if (!session || switchAuthorityUrl === null || switchModelId === null) return
    const stayingOn = session.liveModelId()
    const why = session.reconnect({ url: switchAuthorityUrl, modelId: switchModelId })
    if (!why) return
    setProposalFocus(null)
    toast(why)
    openBranch(stayingOn ? (parseBranchModelId(stayingOn)?.branchId ?? null) : null)
  }, [switchAuthorityUrl, switchModelId, openBranch])
  const { personChose } = useFollowThreadBranchFrom({ agent: host.agent, threadBranch: host.data.threadBranch }, { projectId, pageBranch, navigate: openBranch })
  const onBranch = sessionChrome.branch
  const mergeTarget = branchParent(onBranch, knownBranches)
  const connectedBranch = socketLive && onBranch?.branchId === pageBranch && !loadError && !problem ? onBranch : null
  const connectedId = connectedBranch?.branchId
  const connectedName = connectedBranch?.name
  useLayoutEffect(() => {
    if (!onBranchChange || !connectedId || !connectedName) return
    onBranchChange({ branchId: connectedId, name: connectedName })
    return () => onBranchChange(null)
  }, [connectedId, connectedName, onBranchChange])
  const showBranches = syncChannel !== null && (onBranch !== null || (socketLive && sessionChrome.branchesAvailable))
  const mergeBlocked = !canEdit ? blockedReason
    : !connectedBranch ? 'Wait for the branch to finish connecting.'
      : !sessionChrome.mergeAvailable ? 'Merge reviews are unavailable. Ask the model server administrator to connect an approval provider.'
        : save.pending > 0 ? 'Wait for your edits to finish saving before reviewing the merge.' : null
  /** Manage › Copies: one copy question to the model server. */
  const askCopies = useCallback((msg: LineageRequest) => (syncChannel ? syncChannel.lineageRequest(msg) : Promise.reject(new Error('Not connected to the model server yet. Try again in a moment.'))), [syncChannel])
  const requestMergePreview = useCallback(async (): Promise<MergePreview> => {
    if (!syncChannel) throw new Error('Not connected to the model server yet. Try again in a moment.')
    const answer = await syncChannel.mergeRequest({ type: 'merge_preview' })
    if (answer.type === 'merge_preview_result') return answer.preview
    throw new Error(answer.type === 'merge_refused' ? answer.message : "The model server's answer didn't match the question. Try again.")
  }, [syncChannel])
  const requestMergeApply = useCallback(
    async (proposalId: string): Promise<MergeApplyResult> => {
      if (!syncChannel) throw new Error('Not connected to the model server yet. Try again in a moment.')
      const answer = await syncChannel.mergeRequest({ type: 'merge_apply', proposalId })
      if (answer.type === 'merge_apply_result') return { landed: answer.landed, waiting: answer.waiting, allLanded: answer.allLanded }
      throw new Error(answer.type === 'merge_refused' ? answer.message : "The model server's answer didn't match the question. Try again.")
    },
    [syncChannel],
  )

  const submit = useCallback<SubmitCommand>((command, label) => {
    const session = sessionRef.current
    if (!session) return "Live editing isn't connected, so changes can't be saved."
    return session.submitCommand(command, label)
  }, [])

  /** Undo your newest edit, whether a part, ductwork, view or sheet change (Ctrl+Z does the same). */
  const undo = useCallback(() => {
    const refused = sessionRef.current?.undo() ?? null
    if (refused) toast.error(refused)
  }, [])

  const openItem = useCallback(
    (item: OpenItem, display?: ViewDisplay, remember = true) => {
      setLibraryOpen(false)
      const from = requested.kind === 'view' ? index?.views.find((v) => v.id === requested.id) : undefined
      if (item.kind === 'hub' && item.section === 'pull-requests') {
        setReviewDrawer('none')
        setPinnedComparison(null)
        setCompareBranchSeed(null)
      }
      shownRef.current = item
      setOpen(item)
      setRedlineReview(null)
      const scope = { projectId, modelId: authorityModelId, userId }
      if (remember) writeLastOpenItem(scope, item)
      const nextTabs = withOpenedTab(tabsRef.current, item)
      if (!sameTabList(nextTabs, tabsRef.current)) {
        tabsRef.current = nextTabs
        setTabs(nextTabs)
        writeOpenTabs(scope, nextTabs)
      }
      const view = item.kind === 'view' ? index?.views.find((v) => v.id === item.id) : undefined
      displayChosenRef.current = display !== undefined
      const nextDisplay = display ?? (view ? viewDisplayPrefs.displayFor(view) : 'model')
      setViewDisplay(nextDisplay)
      setVerticalViewTool(null)
      // Equipment picked on a live diagram stays picked in the plan or 3D (and the other way): the diagram is the model.
      // Keep the selected part and its travel overlay when switching between live model cameras.
      const travelView = item.kind === 'model' || (nextDisplay === 'model' && (view?.viewType === 'floor_plan' || view?.viewType === 'ceiling_plan' || view?.viewType === 'three_d'))
      const keepTravel = travelView && sessionRef.current?.viewer?.hasTravelGhost()
      if (!keepTravel && !view?.props?.diagram && !from?.props?.diagram) setSelection(null)
      setPlaceLevel(null)
      setReturnSheet(null)
    },
    [index, viewDisplayPrefs, requested, projectId, authorityModelId, userId],
  )

  // The desk has its own Back and list navigation. Re-selecting a badge is
  // a new navigation even when the requested discussion id hasn't changed.
  const [pullNavigation, setPullNavigation] = useState(0)
  const openPullRequest = (id: string) => {
    setHubFocusRecordId(id)
    setPullNavigation(n => n + 1)
    openItem({ kind: 'hub', section: 'pull-requests' })
  }
  const openMergeReview = () => {
    if (!host.data.pullRequests || !connectedBranch) {
      setHistoryDialog('propose_merge')
      return
    }
    openPullRequest('branch:' + connectedBranch.branchId)
  }

  const prevInitialViewRef = useRef(initialView)
  useEffect(() => {
    if (prevInitialViewRef.current === initialView) return
    prevInitialViewRef.current = initialView
    openItem({ kind: 'model', mode: initialView === 'plan' ? 'plan' : '3d' })
  }, [initialView, openItem])

  useEffect(() => {
    if (!proposalFocus) return
    const { request, startingBranch } = proposalFocus
    if (proposalFocus.projectId !== projectId || pageBranch !== startingBranch && pageBranch !== request.branchId) {
      setProposalFocus(null)
      return
    }
    if (pageBranch !== request.branchId) return
    if (connection === 'denied' || loadError) { setProposalFocus(null); return }
    if (connection !== 'live' || !live || !viewer) return
    if (authorityModelId !== request.modelId) return
    const confirmed = live.confirmedModel()
    if (confirmed?.modelId !== authorityModelId || model?.modelId !== authorityModelId) return
    setProposalFocus(null)
    if (!confirmedProposalObject(confirmed, authorityModelId, request)) {
      toast('The exact import revision or object is no longer open. No object was selected.')
      return
    }
    openItem({ kind: 'model', mode: '3d' })
    void live.selectProposalObject(request, authorityModelId).then((outcome) => {
      if (outcome === 'locked') toast('Selection filters exclude this object. Update the selection filters and try again.')
      if (outcome === 'unavailable') toast('This imported object is no longer available in the proposal.')
    }).catch((error: unknown) => console.error('[BuildingModelSurface] selecting the imported object failed', error))
  }, [authorityModelId, connection, live, loadError, model?.modelId, openItem, pageBranch, projectId, proposalFocus, viewer])

  // Restore open tabs once the document index arrives. A link to one view skips this. A plan opening stays on the plan and brings a saved strip back around it.
  const restoredOpenScopeRef = useRef<string | null>(null)
  useEffect(() => {
    if (!index || openViewId) return
    const scopeKey = `${projectId}:${authorityModelId ?? 'default'}`
    if (restoredOpenScopeRef.current === scopeKey) return
    restoredOpenScopeRef.current = scopeKey
    setRestoredOpenScope(scopeKey)
    const scope = { projectId, modelId: authorityModelId, userId }
    const savedTabs = (readOpenTabs(scope) ?? []).filter((item) => tabStillThere(item, index))
    const requested = initialView === 'sheet' && initialSheetNumber ? index.sheets.find(sheet => sheet.number === initialSheetNumber) : null
    const item: OpenItem | null = requested ? { kind: 'sheet', id: requested.id } : initialHubSection ? { kind: 'hub', section: initialHubSection } : null
    if (item) {
      const next = withOpenedTab(savedTabs, item)
      tabsRef.current = next
      setTabs(next)
      openItem(item)
      return
    }
    const saved = readLastOpenItem(scope)
    const session = restoredTabSession(savedTabs, saved !== null && tabStillThere(saved, index) ? saved : null, initialView === 'plan')
    if (!session) return
    tabsRef.current = session.tabs
    setTabs(session.tabs)
    writeOpenTabs(scope, session.tabs)
    openItem(session.active)
  }, [index, openViewId, initialView, initialSheetNumber, initialHubSection, projectId, authorityModelId, userId, openItem])

  const closeTab = useCallback(
    (item: OpenItem) => {
      const result = closeOpenTab(tabsRef.current, item, open)
      if (!result.closed) return
      tabsRef.current = result.tabs
      setTabs(result.tabs)
      writeOpenTabs({ projectId, modelId: authorityModelId, userId }, result.tabs)
      if (!sameOpen(result.active, open)) openItem(result.active)
    },
    [open, openItem, projectId, authorityModelId, userId],
  )

  // A deleted view or sheet leaves the tab strip. Runs after the restore above has had its turn for this model.
  useEffect(() => {
    if (!index) return
    const scopeKey = `${projectId}:${authorityModelId ?? 'default'}`
    if (!openViewId && restoredOpenScopeRef.current !== scopeKey) return
    const next = retainOpenTabs(tabsRef.current, index, shownRef.current)
    if (sameTabList(next, tabsRef.current)) return
    tabsRef.current = next
    setTabs(next)
    writeOpenTabs({ projectId, modelId: authorityModelId, userId }, next)
  }, [index, open, projectId, authorityModelId, userId, openViewId])

  // Sync the user's configurable snap grid increment and angle snap mode to the live ModelSession.
  const snapGridMm = useSnapGridMm(userId)
  useEffect(() => {
    sessionRef.current?.setSnapGridMm(snapGridMm)
  }, [snapGridMm, live])
  const angleSnap = useAngleSnap(userId)
  useEffect(() => {
    sessionRef.current?.setAngleSnap(angleSnap)
  }, [angleSnap, live])
  // Keep ribbon/toolbar undo state synced with ModelSession across view and sheet navigation.
  useEffect(() => {
    const session = sessionRef.current
    if (session) setUndoState(session.undoState())
  }, [open, sheetModelView, live])

  // The project tree's Building model › Schedules follows every schedule view (v2, legacy, and form schedules) live.
  const scheduleListKey = useMemo(
    () => JSON.stringify((index?.views ?? []).filter((v) => v.viewType === 'schedule' && (v.props?.schedule || v.props?.scheduleV2 || v.props?.formSchedule)).map((v) => [v.id, v.name])),
    [index],
  )
  useEffect(() => {
    if (!index) return
    const parsed: unknown = JSON.parse(scheduleListKey)
    const items = Array.isArray(parsed) ? parsed.flatMap((p) => (Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string' ? [{ id: p[0], name: p[1] }] : [])) : []
    announceModelSchedules({ projectId, items })
  }, [index, scheduleListKey, projectId])
  const openedFromTree = useRef<string | null>(null)
  useEffect(() => {
    if (!openViewId || openedFromTree.current === openViewId || !index?.views.some((v) => v.id === openViewId)) return
    openedFromTree.current = openViewId
    setOpenedFromTreeDone(openViewId)
    openItem({ kind: 'view', id: openViewId })
  }, [openViewId, index, openItem])

  // A view opened before the saved choices arrived takes its saved choice once they do, unless the person already picked.
  const displayPrefsApplied = useRef(false)
  useEffect(() => {
    if (!viewDisplayPrefs.loaded || displayPrefsApplied.current) return
    displayPrefsApplied.current = true
    if (!displayChosenRef.current && requestedView) setViewDisplay(viewDisplayPrefs.displayFor(requestedView))
  }, [viewDisplayPrefs, requestedView])

  /** The person picked live model or printed drawing for the open view: show it and remember it for them. */
  const chooseDisplay = useCallback(
    (display: ViewDisplay) => {
      displayChosenRef.current = true
      setViewDisplay(display)
      if (requestedView) viewDisplayPrefs.remember(requestedView.id, display)
    },
    [requestedView, viewDisplayPrefs],
  )

  /** After an edit, a toast with Undo (Ctrl+Z does the same). */
  const submitWithUndo = useCallback<SubmitCommand>(
    (command, label = 'change') => {
      const refusal = submit(command, label)
      if (!refusal) toast(`${label.charAt(0).toUpperCase()}${label.slice(1)}`, { action: { label: 'Undo', onClick: undo } })
      return refusal
    },
    [submit, undo],
  )

  // Sync 3D Focus / X-Ray isolation to ModelViewer3D and allow Escape to exit focus cleanly.
  useEffect(() => {
    const v = viewer ?? sessionRef.current?.viewer ?? null
    if (!v) return
    if (!focusIsolation || !live3dOpen) {
      v.setFocusIsolation(null)
      return
    }
    const idSet = new Set(focusIsolation.ids)
    v.setFocusIsolation(idSet)
    const timer = window.setTimeout(() => {
      v.setFocusIsolation(idSet)
      void v.frameElements(focusIsolation.ids, true).catch(() => {})
    }, 60)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setFocusIsolation(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKeyDown)
      v.setFocusIsolation(null)
    }
  }, [focusIsolation, live3dOpen, viewer])

  const focusElementsIn3d = useCallback(
    (
      ids: readonly string[],
      label?: string,
      returnTo?: { readonly kind: 'hub'; readonly section: ProjectHubSection; readonly recordId?: string } | { readonly kind: 'sheet'; readonly sheetId: string },
    ) => {
      const session = sessionRef.current
      const first = ids[0]
      if (!first) return
      openItem({ kind: 'model', mode: '3d' })
      setFocusIsolation({ ids: [...ids], label: label ?? `${ids.length} element${ids.length === 1 ? '' : 's'}`, returnTo })
      if (!session) return
      void (ids.length === 1 ? session.selectElement(first) : session.selectGroup('box', ids, null)).catch((err: unknown) =>
        console.error('[BuildingModelSurface] focusing elements in 3D failed', { ids, err }),
      )
    },
    [openItem],
  )

  const crop3d = useCrop3d({
    viewer,
    model,
    views: index?.views ?? [],
    openView3d: openView?.viewType === 'three_d' && !showDrawing ? openView : null,
    free3d: !showDrawing && open.kind === 'model' && open.mode === '3d',
    selection,
    userId,
    userName,
    canEdit,
    blockedReason,
    submit: submitWithUndo,
    onOpenView: (id) => openItem({ kind: 'view', id }),
    notify: (message, kind = 'info') => (kind === 'error' ? toast.error(message) : toast(message)),
  })
  /** What the crop box's faces snap to: everything loaded, linked models included. */
  const [sceneExtent, setSceneExtent] = useState<Aabb3 | null>(null)
  const handleReferenceVisibilityChange = useCallback((visibleIds: ReadonlySet<string>) => {
    visibleReferenceIdsRef.current = visibleIds
    sessionRef.current?.setVisibleReferences(visibleIds)
  }, [])
  const linkedDisplay = useLinkedDisplay({
    scopeKey: openScopeKey,
    viewer,
    references: currentReferences,
    openView: openView ?? null,
    views: index?.views ?? [],
    elements: model?.elements,
    userId,
    userName,
    canEdit,
    blockedReason,
    submit: submitWithUndo,
    notify: (message, kind = 'info') => (kind === 'error' ? toast.error(message) : toast(message)),
    cachedExtent: () => sceneExtent ?? undefined,
    onVisibilityChange: handleReferenceVisibilityChange,
  })
  /** What a right-click on the canvas opens: the 3D menu, the plan's (no crop), or nothing. */
  const menuSurface = contextMenuSurface({ crop3dActive: crop3d.active, planViewOpen: planOpen, tool })
  const crop3dRef = useRef(crop3d)
  useEffect(() => {
    crop3dRef.current = crop3d
  })
  const crop3dControls = {
    box: crop3d.box,
    on: crop3d.on,
    shown: crop3d.shown,
    set: crop3d.set,
    setBox: crop3d.setBox,
    reset: () => void crop3d.reset(),
    workingAngleDeg: crop3d.workingAngleDeg,
    alignToWorkingAngle: crop3d.alignToWorkingAngle,
    alignToEdge: () => workingAngle.startPick({ kind: 'crop', label: openView?.name ?? 'the 3D view' }),
    alignBlocked: crop3d.alignBlocked,
    useCamera: (): string | null => {
      const camera = viewer?.camera3dState()
      if (!camera || !openView || openView.viewType !== 'three_d') return 'Open the 3D view in the canvas first.'
      return submitWithUndo({ type: 'set_3d_view_camera', viewId: openView.id, camera, projection }, `save the camera of ${openView.name}`)
    },
  }
  useEffect(() => {
    if (!viewer || !crop3d.shown) return
    let cancelled = false
    viewer
      .sceneExtentMm()
      .then((e) => !cancelled && setSceneExtent(e))
      .catch((err: unknown) => console.error('[BuildingModelSurface] reading the model extent for crop snapping failed', err))
    return () => {
      cancelled = true
    }
  }, [viewer, crop3d.shown, references])
  /** Right-click on the canvas without dragging: the selection's menu. */
  // A delayed pick from another view must never offer actions against this one.
  const menuScope = useMemo(() => ({ openScopeKey, viewId: openView?.id, menuSurface }), [openScopeKey, openView?.id, menuSurface])
  type MenuPoint = { x: number; y: number; scope: typeof menuScope }
  const [contextMenu, setContextMenu] = useState<MenuPoint | null>(null)
  const rightDownAt = useRef<MenuPoint | null>(null)
  /** This press became a left + right chord pan: its release opens no menu. */
  const chordPressRef = useRef(false)

  /** Perspective or orthographic: saved on an open 3D view, or for the free model and sections in this tab. */
  const changeProjection = (next: Projection) => {
    if (!live3dOpen) {
      toast.info('Plans and sheets are always orthographic. Open the 3D model or a 3D view to switch projection.')
      return
    }
    if (next === projection) return
    const label = next === 'orthographic' ? 'orthographic' : 'perspective'
    if (openView?.viewType !== 'three_d' || !viewItemKey) {
      setFreeProjection(next)
      return
    }
    if (!canEdit) {
      setProjectionLook({ key: viewItemKey, value: next })
      toast.info(`Showing ${openView.name} ${label} here only. ${blockedReason}`)
      return
    }
    setProjectionLook(null)
    const refusal = submitWithUndo({ type: 'set_view_properties', viewId: openView.id, props: { projection: next } }, `switch ${openView.name} to ${label}`)
    if (refusal) toast.error(refusal)
  }
  const toggleProjection = () => changeProjection(projection === 'orthographic' ? 'perspective' : 'orthographic')
  const toggleProjectionRef = useRef(toggleProjection)
  useEffect(() => {
    toggleProjectionRef.current = toggleProjection
  })

  /** Show, halftone or hide a group: saved on the open view, or for the free 3D model in this tab. */
  const setGroupVisibility = (groupId: string, visibility: GroupVisibility): string | null => {
    const name = model ? (organizationOf(model).groupById.get(groupId)?.entry.name ?? 'the group') : 'the group'
    if (!openView) {
      setFreeDisplay((prev) => ({ ...prev, groupDisplay: { ...prev.groupDisplay, [groupId]: visibility } }))
      return null
    }
    const refusal = submitWithUndo({ type: 'set_view_properties', viewId: openView.id, props: { groupDisplay: { ...openView.props?.groupDisplay, [groupId]: visibility } } }, `${visibility} ${name} in ${openView.name}`)
    if (refusal) toast.error(refusal)
    return refusal
  }

  const viewPhaseFields = (view: ViewElement) => (
    <ModelFromStore store={modelStore}>
      {(shown) =>
        shown && (
          <ViewPhaseFields
            idPrefix="view"
            model={shown}
            context={displayContextOf(view)}
            disabledReason={canEdit ? null : blockedReason}
            onEditFilters={() => setOrganizationDialog('filters')}
            onChange={(change) => submitWithUndo({ type: 'set_view_properties', viewId: view.id, props: change }, change.phaseId ? 'change the view phase' : 'change the phase filter')}
          />
        )
      }
    </ModelFromStore>
  )

  const startVerticalView = useCallback(
    (kind: 'section' | 'elevation') => {
      if (planOpen) {
        setVerticalViewTool(kind)
        return
      }
      const plan = index?.views.find((v) => v.viewType === 'floor_plan')
      if (plan) {
        openItem({ kind: 'view', id: plan.id })
        setVerticalViewTool(kind)
        toast(kind === 'elevation' ? `Opened ${plan.name}. Drag across it where the elevation looks.` : `Opened ${plan.name}. Drag across it where the section cuts.`)
      } else {
        toast(kind === 'elevation' ? 'Elevations are placed on a floor plan. Make one first.' : 'Sections are drawn on a floor plan. Make one first.')
        setRequest({ kind: 'new_view', viewType: 'floor_plan' })
      }
    },
    [planOpen, index, openItem],
  )
  const startSection = useCallback(() => startVerticalView('section'), [startVerticalView])

  /** Open the live diagram of a kind, making it (one undoable view, no line work) when there is none yet or `forceNew`. */
  const openDiagram = useCallback(
    (kind: StoredDiagramKind, forceNew = false): string | null => {
      const now = currentModel()
      if (!now) return "The model isn't open yet."
      const existing = forceNew ? undefined : diagramViews(now, kind)[0]
      if (existing) {
        openItem({ kind: 'view', id: existing.id })
        return null
      }
      if (!canEdit) return blockedReason
      const id = newId('view')
      const refusal = submitWithUndo(createDiagramCommand(now, kind, id), `make a live ${diagramKindLabel(kind).toLowerCase()}`)
      if (refusal) return refusal
      openItem({ kind: 'view', id })
      return null
    },
    [currentModel, openItem, canEdit, blockedReason, submitWithUndo],
  )

  const onPanelRequest = useCallback(
    (r: PanelRequest) => {
      if (r.kind === 'new_diagram') {
        const refusal = openDiagram(r.diagramKind, true)
        if (refusal) toast.error(refusal)
      } else if (r.kind === 'new_schedule') setListScheduleFor('mechanical_equipment')
      else if (r.kind === 'project_info') setProjectInfoOpen(true)
      else if (r.kind === 'new_view' && (r.viewType === 'section' || r.viewType === 'elevation')) startVerticalView(r.viewType)
      else if (r.kind === 'duplicate_view') {
        const id = newId('view')
        const refusal = submitWithUndo({ type: 'duplicate_view', viewId: r.view.id, newViewId: id }, `duplicate ${r.view.name}`)
        if (refusal) toast.error(refusal)
        else openItem({ kind: 'view', id })
      } else if (r.kind === 'save_detail') setSaveDetailView(r.view)
      else if (r.kind === 'detail_revision') setRevisionView(r.view)
      else if (r.kind === 'set_sheet_discipline') {
        const refusal = submitWithUndo({ type: 'set_sheet_properties', sheetId: r.sheet.id, discipline: r.discipline }, r.discipline ? `categorize sheet ${r.sheet.number}` : `clear sheet ${r.sheet.number} category`)
        if (refusal) toast.error(refusal)
      } else setRequest(r)
    },
    [startVerticalView, submitWithUndo, openItem, openDiagram],
  )

  const downAt = useRef<{ x: number; y: number } | null>(null)
  const [arbiter] = useState(() => new GestureArbiter())
  /** Where the pointer last was over the canvas, so a wheel zoom or orbit can re-run the preview under it. */
  const lastPointer = useRef<{ x: number; y: number; shift: boolean; alt: boolean } | null>(null)
  const toolRef = useRef(tool)
  useEffect(() => {
    toolRef.current = tool
  }, [tool])
  const plannedPlacingRef = useRef<PlannedPlacing | null>(null)
  useEffect(() => {
    plannedPlacingRef.current = plannedPlacing
  }, [plannedPlacing])
  const stopPlannedPlacing = useCallback((hint: string | null) => {
    plannedPlacingRef.current = null
    sessionRef.current?.armPlacement(null)
    setPlannedPlacing(null)
    setToolHint(hint)
  }, [])
  /** The session's own ghost for the part from Not placed yet: the surface under the pointer (slab, linked roof, mounting plane), snapped as Place part is. */
  const previewPlanned = useCallback((session: ModelSession, x: number, y: number): string | null => (plannedPlacingRef.current ? session.previewPlacement(x, y) : null), [])
  const showPlannedClick = useCallback(
    (click: ReturnType<typeof clickPlanned>) => {
      if (click.refused) {
        setToolHint(click.refused)
        toast.error(click.refused)
      } else if (click.placed) stopPlannedPlacing(click.hint)
      else setToolHint(click.hint)
    },
    [stopPlannedPlacing],
  )
  const commitPlanned = useCallback(
    (session: ModelSession, x: number, y: number) => {
      const p = plannedPlacingRef.current
      if (!p) return
      showPlannedClick(clickPlanned(session, p, x, y))
    },
    [showPlannedClick],
  )
  useEffect(() => {
    arbiter.attach(viewer)
    return () => {
      arbiter.cancel()
    }
  }, [arbiter, viewer])
  const [orbitClicks] = useState(() => new OrbitPointClicks())

  const orbitPointClicked = useCallback((hit: ViewerPick | null | undefined) => {
    orbitClicks.clicked(sessionRef.current?.viewer, hit ?? null, { tool, planOpen })
  }, [orbitClicks, tool, planOpen])

  // Off the canvas, the hover hint no longer describes anything (it named the duct last hovered while the pointer sat on Properties).
  const hoverHintRef = useRef<string | null>(null)
  // Route clicks land in order, each once the surface under it is known; Finish and Enter wait for them,
  // so click, click, Enter never finishes before the points it was given.
  const [routeSteps] = useState(() => orderedSteps('BuildingModelSurface route'))
  // "Routed." stays up while the pointer is still; the still-pointer refresh below would otherwise replace it at once.
  const [routeResult] = useState(resultHold)
  const finishRouteAfterClicks = useCallback(() => {
    void routeSteps(() => {
      setToolHint(sessionRef.current?.finishRoute() ?? null)
      setRoutePoints(sessionRef.current?.routePointCount() ?? 0)
      routeResult.hold(lastPointer.current)
    })
  }, [routeSteps, routeResult])
  const onPointerLeave = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 0 || hoverHintRef.current === null) return
    const stale = hoverHintRef.current
    hoverHintRef.current = null
    sessionRef.current?.clearHover()
    setGrabHandle(null)
    setToolHint((prev) => (prev === stale ? null : prev))
  }, [])

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    lastPointer.current = { x: e.clientX, y: e.clientY, shift: e.shiftKey, alt: e.altKey }
    const session = sessionRef.current
    if (!session || movingOriginRef.current || session.viewer?.gameWalking?.()) return
    const wasDrag = arbiter.active()?.moved === true
    arbiter.move(e.pointerId, e.clientX, e.clientY)
    if (boxRef.current) {
      // Select's box keeps the hover (and its Tab pre-highlight) until the press turns into a drag.
      if (!wasDrag && arbiter.active()?.moved) session.clearHover()
      boxRef.current = { ...boxRef.current, end: { x: e.clientX, y: e.clientY } }
      setBoxDrag(boxRef.current)
      return
    }
    if (runDragRef.current) {
      // The Tab pre-highlight must survive a press that turns out to be a click.
      const start = downAt.current
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return
      session.clearHover()
      setToolHint(session.previewRunDrag(e.clientX, e.clientY, e.shiftKey, e.altKey))
      return
    }
    if (tool === 'split') {
      setToolHint(session.previewSplit(e.clientX, e.clientY))
      return
    }
    if (plannedPlacingRef.current && e.buttons === 0) {
      setToolHint(previewPlanned(session, e.clientX, e.clientY))
      return
    }
    if (tool === 'select' && e.buttons === 0 && !dragRef.current) {
      const hint = session.hoverAt(e.clientX, e.clientY)
      hoverHintRef.current = hint
      setToolHint((prev) => (prev === hint ? prev : hint))
      const handle = session.grabHandle()
      setGrabHandle((prev) => (prev && handle && prev.kind === handle.kind && Math.abs(prev.x - handle.x) < 0.5 && Math.abs(prev.y - handle.y) < 0.5 ? prev : handle))
      return
    }
    if (tool === 'place') {
      // Shift from the pointer, as Route reads it: with the Height field focused, the Shift keydown goes to the
      // field and never reaches the canvas, and the mounting plane under the pointer took the part.
      session.setShiftHeld(e.shiftKey)
      setToolHint(session.previewPlacement(e.clientX, e.clientY))
      return
    }
    if (tool === 'route') {
      session.setShiftHeld(e.shiftKey)
      setToolHint(session.previewRoute(e.clientX, e.clientY))
      const badge = session.routeAxisBadge()
      const rect = e.currentTarget.getBoundingClientRect()
      setAxisBadge(badge ? { text: badge, x: e.clientX - rect.left + 16, y: e.clientY - rect.top + 16 } : null)
      return
    }
    if (tool === 'move' && movingRef.current) {
      setToolHint(session.previewMove(e.clientX, e.clientY))
      return
    }
    const current = dragRef.current
    if (!current) return
    const res = session.previewSlide(current.drag, e.clientX, e.clientY)
    if (!res) return
    current.s = res.s
    setDragHint(res.limited && res.reason ? `Stopped: ${res.reason}` : `${(res.s / 304.8).toFixed(1)} ft from the start of the trunk`)
  }, [arbiter, tool, previewPlanned])


  /** A click (no camera drag) acts with the current tool: select, place, or measure. */
  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const start = downAt.current
    downAt.current = null
    // The gesture ends here: the camera gets the pointer back before anything is committed.
    arbiter.release(e.pointerId, e.clientX, e.clientY)
    // Only a completed click sets the orbit point, from what it hit; a press or a drag never does.
    const completedClick = orbitClicks.release(e.clientX, e.clientY)
    const session = sessionRef.current
    if (!session || movingOriginRef.current) return
    const box = boxRef.current
    if (box) {
      boxRef.current = null
      setBoxDrag(null)
      const categories = new Set((Object.keys(boxFilter) as BoxCategory[]).filter((c) => boxFilter[c]))
      if (Math.hypot(box.end.x - box.start.x, box.end.y - box.start.y) < 4) {
        void session.selectAt(e.clientX, e.clientY).then((hit) => {
          if (completedClick) orbitPointClicked(hit)
        })
        return
      }
      void session.boxSelect(box.start, box.end, categories).then(setToolHint)
      return
    }
    if (runDragRef.current) {
      runDragRef.current = false
      // A press without a drag on a duct is a click: select it (Tab widens what a click selects).
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) {
        session.endRunDrag(false)
        setToolHint(null)
        void session.selectAt(e.clientX, e.clientY).then((hit) => {
          if (completedClick) orbitPointClicked(hit)
        })
        return
      }
      const refused = session.endRunDrag(true)
      setToolHint(refused)
      if (refused) toast.error(refused)
      return
    }
    if (routeDragRef.current) {
      const from = routeDragRef.current
      routeDragRef.current = null
      setToolHint(session.endRouteDrag(e.clientX, e.clientY, Math.hypot(e.clientX - from.x, e.clientY - from.y) >= 6, from.started))
      setRoutePoints(session.routePointCount())
      return
    }
    if (tool === 'move' && movingRef.current) {
      movingRef.current = false
      const refused = session.endMove(true)
      setToolHint(refused ?? 'Click a part and drag it to move it. Esc to stop.')
      return
    }
    if (dragRef.current) {
      // A press on a branch takeoff that never moved is a click (it selected on the press).
      if (completedClick) void session.viewer?.pick(e.clientX, e.clientY).then(orbitPointClicked)
      return
    }
    const click = start && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4
    if (!click) return
    // A click lands on the surface under it, linked models included: it waits only when that pixel's linked-model cast hasn't come back yet.
    // A placement click waiting on its surface still places if Esc or another tool comes first (the session holds what was armed).
    const settled = session.surfaceSettledAt(e.clientX, e.clientY)
    const planned = plannedPlacingRef.current
    if (planned) {
      if (settled) commitPlanned(session, e.clientX, e.clientY)
      else
        void session.placeWhenSurfaceKnown(e.clientX, e.clientY, () => clickPlanned(session, planned, e.clientX, e.clientY)).then((click) => {
          if (!click) return
          if (plannedPlacingRef.current === planned) showPlannedClick(click)
          else if (click.refused) toast.error(click.refused)
        })
      return
    }
    if (tool === 'place') {
      const place = () => {
        const hint = session.previewPlacement(e.clientX, e.clientY)
        return { hint, refused: session.commitPlacement() }
      }
      if (settled) {
        const { hint, refused } = place()
        setToolHint(refused ?? hint)
        return
      }
      void session.placeWhenSurfaceKnown(e.clientX, e.clientY, place).then((click) => {
        if (!click) return
        if (toolRef.current === tool) setToolHint(click.refused ?? click.hint)
        else if (click.refused) toast.error(click.refused)
      })
      return
    }
    if (tool === 'route' && inheritArmed) {
      setInheritArmed(false)
      const pick = session.inheritAt(e.clientX, e.clientY)
      if (typeof pick === 'string') setToolHint(pick)
      else applyInheritRef.current(pick)
      return
    }
    if (tool === 'route' && offsetArmed) {
      setOffsetArmed(false)
      void session.offsetAround(e.clientX, e.clientY).then((hint) => {
        if (toolRef.current !== 'route') return
        setToolHint(hint)
        setRoutePoints(session.routePointCount())
      })
      return
    }
    if (tool === 'route') {
      const { clientX, clientY } = e
      void routeSteps(async () => {
        if (!session.surfaceSettledAt(clientX, clientY)) {
          await session.settleSurfaceAt(clientX, clientY)
          if (toolRef.current !== 'route') return
        }
        setToolHint(session.clickRoute(clientX, clientY))
        setRoutePoints(session.routePointCount())
      })
      return
    }
    if (tool === 'split') {
      setToolHint(session.clickSplit(e.clientX, e.clientY))
      return
    }
    if (tool === 'measure') {
      setToolHint(session.measureAt(e.clientX, e.clientY, session.levels()[0]?.elevationMm ?? 0))
      return
    }
    void session.selectAt(e.clientX, e.clientY).then((hit) => {
      if (completedClick) orbitPointClicked(hit)
    })
  }, [arbiter, tool, boxFilter, offsetArmed, inheritArmed, orbitClicks, orbitPointClicked, commitPlanned, showPlannedClick, routeSteps])

  const finishDrag = useCallback((commit: boolean) => {
    const current = dragRef.current
    if (!current) return
    dragRef.current = null
    if (arbiter.active()?.kind === 'slide') arbiter.cancel()
    setDragHint(null)
    sessionRef.current?.endSlide(current.drag, commit ? current.s : null)
  }, [arbiter])

  /** Pointercancel or a lost capture mid-edit: drop the gesture; nothing is saved. */
  const cancelGesture = useCallback(() => {
    const session = sessionRef.current
    arbiter.cancel()
    downAt.current = null
    if (dragRef.current) finishDrag(false)
    if (runDragRef.current) {
      runDragRef.current = false
      setToolHint(session?.endRunDrag(false) ?? null)
    }
    if (movingRef.current) {
      movingRef.current = false
      session?.endMove(false)
    }
    if (boxRef.current) {
      boxRef.current = null
      setBoxDrag(null)
    }
    routeDragRef.current = null
  }, [arbiter, finishDrag])

  // A wheel zoom or an orbit moves what is under a still pointer: re-run the live preview there, once per frame.
  useEffect(() => {
    if (!viewer) return
    let frame: number | null = null
    const refresh = () => {
      frame = null
      const session = sessionRef.current
      const p = lastPointer.current
      if (!session || !p) return
      const moved = arbiter.active()?.moved ?? false
      if (runDragRef.current) {
        if (moved) setToolHint(session.previewRunDrag(p.x, p.y, p.shift, p.alt))
      } else if (movingRef.current) {
        setToolHint(session.previewMove(p.x, p.y))
      } else if (toolRef.current === 'route') {
        if (routeResult.mayRefresh(p)) setToolHint(session.previewRoute(p.x, p.y))
      } else if (plannedPlacingRef.current) {
        setToolHint(previewPlanned(session, p.x, p.y))
      } else if (toolRef.current === 'place') {
        setToolHint(session.previewPlacement(p.x, p.y))
      }
    }
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(refresh)
    }
    const off = viewer.onCameraChange(schedule)
    // A linked model's surface under a still pointer came back: the ghost moves onto it.
    const offSurface = viewer.onSurfaceHit(schedule)
    return () => {
      off()
      offSurface()
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [viewer, arbiter, previewPlanned, routeResult])

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const session = sessionRef.current
    if (!session || e.button !== 0 || movingOriginRef.current || session.viewer?.gameWalking?.()) return
    routeResult.release()
    arbiter.attach(session.viewer ?? null)
    // One owner per press, decided here: tool > grab > click > camera (input/gesture-arbiter.ts).
    const took: { route?: { readonly started: boolean; readonly hint: string }; move?: string; grab?: string; slide?: SlideDrag } = {}
    const emptyDrag = emptyDragFor(e.pointerType, session.viewer?.getMode() ?? null)
    const gesture = arbiter.press(e.pointerId, e.clientX, e.clientY, { tool: plannedPlacingRef.current ? 'place' : tool, shiftKey: e.shiftKey, offsetArmed: offsetArmed || inheritArmed, emptyDrag }, {
      box: () => true,
      'route-stroke': () => (took.route = session.beginRouteDragAt(e.clientX, e.clientY) ?? undefined) !== undefined,
      move: () => (took.move = session.beginMoveAt(e.clientX, e.clientY) ?? undefined) !== undefined,
      'run-drag': () => (took.grab = session.beginRunDragAt(e.clientX, e.clientY) ?? undefined) !== undefined,
      'move-selection': () => (took.grab = session.beginSelectionDragAt(e.clientX, e.clientY) ?? undefined) !== undefined,
      slide: () => (took.slide = session.beginSlideAt(e.clientX, e.clientY) ?? undefined) !== undefined,
    })
    if (!gesture) return
    downAt.current = { x: e.clientX, y: e.clientY }
    orbitClicks.press(e.clientX, e.clientY)
    setGrabHandle(null)
    if (gesture.owner !== 'click') e.currentTarget.setPointerCapture(e.pointerId)
    switch (gesture.kind) {
      case 'box': {
        if (tool !== 'select') session.clearHover()
        const r = e.currentTarget.getBoundingClientRect()
        boxRef.current = { start: { x: e.clientX, y: e.clientY }, end: { x: e.clientX, y: e.clientY }, origin: { x: r.left, y: r.top } }
        setBoxDrag(boxRef.current)
        return
      }
      case 'route-stroke':
        if (!took.route) return
        routeDragRef.current = { x: e.clientX, y: e.clientY, started: took.route.started }
        setToolHint(took.route.hint)
        setRoutePoints(session.routePointCount())
        return
      case 'move':
        movingRef.current = true
        setToolHint(`Moving ${took.move}. Release to save, Esc to cancel.`)
        return
      case 'run-drag':
      case 'move-selection':
        // A straight piece, an end or an elbow of a routed run (what it meets follows), or the whole selection pressed on.
        runDragRef.current = true
        setToolHint(took.grab ?? null)
        return
      case 'slide': {
        const drag = took.slide
        if (!drag) return
        dragRef.current = { drag, s: null }
        setDragHint('Slide along the trunk. Release to save, Esc to cancel.')
        // The quick check only sees new ductwork; if a wall or roof is actually in front, this was not a grab.
        void session.selectAt(e.clientX, e.clientY).then((pick) => {
          if (pick?.source !== 'native' && dragRef.current?.drag === drag) finishDrag(false)
        })
        return
      }
      case 'click':
        return
    }
  }, [arbiter, finishDrag, tool, offsetArmed, inheritArmed, orbitClicks, routeResult])

  const chooseTool = useCallback((next: BuildingModelTool) => {
    setLibraryOpen(false)
    const session = sessionRef.current
    arbiter.cancel()
    if (plannedPlacingRef.current) {
      plannedPlacingRef.current = null
      setPlannedPlacing(null)
    }
    if (movingRef.current) {
      movingRef.current = false
      session?.endMove(false)
    }
    session?.armPlacement(null)
    session?.resetMeasure()
    if (next !== 'route') session?.armRoute(null)
    session?.armSplit(next === 'split')
    session?.clearHover()
    setOffsetArmed(false)
    setAxisBadge(null)
    setRoutePoints(0)
    setTool(next)
    setToolHint(
      next === 'place'
        ? 'Choose a part on the left, then click in the view to place it.'
        : next === 'route'
          ? 'Click a connector, a run, or a point to start the route.'
          : next === 'move'
          ? 'Click a part and drag it to move it. Esc to stop.'
          : next === 'measure'
            ? 'Click two points to measure between them.'
            : next === 'box'
              ? 'Drag a box: left to right picks what is fully inside, right to left what it touches. Esc to stop.'
              : next === 'split'
                ? 'Click on a straight duct or pipe where it should be split. Esc to stop.'
                : null,
    )
    if (next !== 'place') {
      setPlaceType(null)
      placeHeightTyped.current = null
    }
  }, [arbiter])

  const levels = useMemo(() => (live && model ? live.levels() : []), [live, model])
  const firmLibrary = useFirmPartLibrary(libraryOpen || tool === 'place' || partEditor !== null)
  const catalog = useMemo(() => {
    if (!live || !model || (!libraryOpen && tool !== 'place')) return []
    const own = live.partCatalog()
    const seen = new Set(own.map((e) => e.typeId))
    return [...own, ...firmLibrary.entries.filter((e) => !seen.has(e.typeId))]
  }, [live, model, tool, libraryOpen, firmLibrary.entries])
  const [systemsSelector] = useState(createSystemsSelector)
  const systemRecords = useModelSelector(modelStore, systemsSelector, shallowArrayEqual)
  const [catalogSelector] = useState(createCatalogSelector)
  const catalogRecordsNow = useModelSelector(modelStore, catalogSelector, shallowArrayEqual)
  const pipeTypes = useRoutePipeTypes(tool === 'route', catalogRecordsNow, currentModel)
  const systems = useMemo<ExistingSystem[]>(
    () => (tool === 'route' ? systemRecords.flatMap((el) => (el.kind === 'mep_system' ? [{ id: el.id, name: el.name, kind: el.systemKind, domain: el.domain, ...(el.design ? { design: el.design } : {}) }] : [])) : []),
    [systemRecords, tool],
  )
  const routeSizeOrReason = useMemo(() => routeSize(routeChoices), [routeChoices])
  // In a saved view, new work goes on the view's own model level unless you pick another (a view opened on a sheet too).
  const sheetOpenedView = model && sheetModelView ? model.elements[sheetModelView] : undefined
  const levelView = openView ?? (sheetOpenedView?.kind === 'view' && !sheetOpenedView.deleted ? sheetOpenedView : null)
  const viewLevelId = model && levelView ? (viewModelLevel(model, levelView.props?.level, levelView.props?.levelElevationMm)?.id ?? null) : null
  const activeLevel =
    placeLevel && levels.some((l) => l.id === placeLevel) ? placeLevel : viewLevelId && levels.some((l) => l.id === viewLevelId) ? viewLevelId : (levels[0]?.id ?? null)
  const workingAngle = useWorkingAngle({
    viewer,
    model,
    currentModel,
    openView,
    applyFrame: useCallback((frame: WorkFrame | null) => {
      sessionRef.current?.setWorkFrame(frame)
    }, []),
    workPlaneMm: levels.find((l) => l.id === activeLevel)?.elevationMm ?? site.basePoint.z,
    drawingShown: showDrawing,
    submit: submitWithUndo,
    alignCropToEdge: crop3d.alignToEdge,
    onHint: setToolHint,
  })

  const routeKindKnown = systems.some((sys) => sys.id === routeChoices.system) || SYSTEM_KINDS.some((k) => `new:${k}` === routeChoices.system)
  const editPaused = sessionChrome.editPaused
  // Every view answers why a tool can't act: the 3D model, a live plan, a printed drawing and a sheet.
  const modelToolsOff = showDrawing && !liveViewOnDrawing && sheetModelView === null
  const sheetLabel = openSheet?.number ?? null
  const architectLevelsAvailable = canEdit && references.length > 0
  const blocker = useMemo(
    () =>
      toolBlocker({
        tool,
        canEdit,
        blockedReason,
        editPaused,
        levelCount: levels.length,
        partChosen: placeType !== null || plannedPlacing !== null,
        routeSizeProblem: typeof routeSizeOrReason === 'string' ? routeSizeOrReason : null,
        routeSystemKnown: routeKindKnown,
        modelToolsOff,
        sheetLabel,
        architectLevelsAvailable,
      }),
    [tool, canEdit, blockedReason, levels.length, placeType, plannedPlacing, routeSizeOrReason, routeKindKnown, editPaused, modelToolsOff, sheetLabel, architectLevelsAvailable],
  )

  // Keep the armed placement in step with the panel's choices.
  useEffect(() => {
    const session = sessionRef.current
    if (!session) return
    if (plannedPlacing) {
      // On a printed drawing the drawing's own layer shows the outline and takes the click.
      if (showDrawing) {
        session.armPlacement(null)
        return
      }
      const refused = armPlanned(session, plannedPlacing)
      if (refused) stopPlannedPlacing(refused)
      return
    }
    const heightFt = Number(placeHeightFt)
    // On a printed drawing a new part is placed by the drawing's own layer too.
    if (showDrawing || tool !== 'place' || !placeType || !activeLevel || !Number.isFinite(heightFt)) {
      session.armPlacement(null)
      return
    }
    session.armPlacement({ typeId: placeType.typeId, definition: placeType.definition, inModel: placeType.inModel, levelId: activeLevel, heightMm: heightFt * MM_PER_FT, rotationDeg: 0 })
  }, [tool, placeType, activeLevel, placeHeightFt, plannedPlacing, showDrawing, stopPlannedPlacing])

  // Not placed yet › Place: in the view you are on, never another.
  const openKind = open.kind
  const openModelMode = open.kind === 'model' ? open.mode : undefined
  const sheetEditView = useMemo(() => (sheetModelView ? (index?.views.find((v) => v.id === sheetModelView) ?? null) : null), [sheetModelView, index])
  const placeSurface = useMemo(
    () =>
      placeSurfaceNow({
        openKind: openKind === 'hub' ? 'model' : openKind,
        modelMode: openModelMode,
        view: openView ? { name: openView.name, viewType: openView.viewType } : null,
        showDrawing,
        sheetLabel: openSheet?.number ?? null,
        sheetView: sheetEditView ? { name: sheetEditView.name, viewType: sheetEditView.viewType } : null,
      }),
    [openKind, openModelMode, openView, showDrawing, openSheet, sheetEditView],
  )
  /** A part from the list, or a new part from Place part, placed on the printed drawing: the drawing's own layer takes the click (the 3D ghost stays off). */
  const drawingPlacing = useMemo(
    () => drawingPlacingNow({ surface: placeSurface, planned: plannedPlacing, tool, newPart: placeType, heightMm: Number(placeHeightFt) * MM_PER_FT }),
    [placeSurface, plannedPlacing, tool, placeType, placeHeightFt],
  )
  const placingNewOnDrawing = drawingPlacing?.kind === 'new'
  const startPlannedPlacement = useCallback(
    (partId: string) => {
      const now = currentModel()
      if (!now) return
      if (!placeSurface.canPlace) {
        setToolHint(placeSurface.reason)
        return
      }
      const next = plannedPlacingFor(now, partId, planOpen ? viewLevelId : null, activeLevel)
      if (typeof next === 'string') {
        setToolHint(next)
        toast.error(next)
        return
      }
      chooseTool('select')
      plannedPlacingRef.current = next
      setPlannedPlacing(next)
      setToolHint(`Click in ${placeSurface.label} to place ${next.label}. R turns it, Esc stops.`)
    },
    [currentModel, placeSurface, planOpen, viewLevelId, activeLevel, chooseTool],
  )
  // Moving to a view that can't take it, or someone else placing it, ends the placement.
  const plannedPartSelector = useMemo(() => selectElement(plannedPlacing?.partId ?? null), [plannedPlacing?.partId])
  const plannedPart = useModelSelector(modelStore, plannedPartSelector)
  useEffect(() => {
    if (!plannedPlacing) return
    const el = plannedPart ?? undefined
    if (!placeSurface.canPlace) stopPlannedPlacing(`Stopped placing ${plannedPlacing.label}: ${placeSurface.reason ?? 'this view cannot take parts.'}`)
    else if (model && el?.kind !== 'part') stopPlannedPlacing(`${plannedPlacing.label} is no longer in the model.`)
    else if (el?.kind === 'part' && el.planned === undefined) stopPlannedPlacing(`${plannedPlacing.label} is placed.`)
  }, [plannedPlacing, placeSurface, model, plannedPart, stopPlannedPlacing])
  const notPlacedDisciplines = useMemo(() => (notPlacedFor ? disciplinesForTab(notPlacedFor) : undefined), [notPlacedFor])
  const plannedCountsByTab = useModelSelector(modelStore, selectPlannedCounts, sameCounts)

  // Plan › Spaces: spaces and zones typed, made from the architect's rooms, or traced over a PDF.
  const spacesLevelEl = viewLevelId && model ? model.elements[viewLevelId] : undefined
  const spacesLevelName = spacesLevelEl?.kind === 'level' ? spacesLevelEl.name : null
  const spacesLevelId = spacesLevelEl?.kind === 'level' ? spacesLevelEl.id : null
  const spacesTool = useSpacesTool({ projectId, model, viewId: levelView?.id, levelId: spacesLevelId, levelName: spacesLevelName, submit: submitWithUndo, planCentre: { x: 0, y: 0 }, currentModel })
  const spaceLoads = useCallback(
    (spaceId: ElementId) => {
      const now = currentModel()
      return now ? loadsLayer.spaceLoads(now, spaceId) : null
    },
    [currentModel, loadsLayer],
  )
  /** Tracing happens on the plan's drawing (over its PDF): a plan shown as the live model switches to its drawing, and no other tool keeps the clicks. */
  const { onDrawSpace: armDrawSpace, onRedrawSpace: armRedrawSpace, drawing: spacesDrawing } = spacesTool.panel
  const traceOnDrawing = useCallback(
    (arm: () => void) => {
      if (planOpen) setViewDisplay('drawing')
      chooseTool('select')
      arm()
    },
    [planOpen, chooseTool],
  )
  const drawSpace = useCallback(() => traceOnDrawing(armDrawSpace), [traceOnDrawing, armDrawSpace])
  const redrawSpace = useCallback((spaceId: ElementId) => traceOnDrawing(() => armRedrawSpace(spaceId)), [traceOnDrawing, armRedrawSpace])
  // Rooms from walls work on the plan's drawing like Draw space; each opens Spaces so the room it makes is in view.
  const { onRoomFromWalls: armRoomFromWalls, onSeparationLine: armSeparationLine, propose: spacesPropose } = spacesTool.panel
  const roomFromWalls = useCallback(() => {
    setSpacesOpen(true)
    traceOnDrawing(armRoomFromWalls)
  }, [traceOnDrawing, armRoomFromWalls])
  const separationLine = useCallback(() => {
    setSpacesOpen(true)
    traceOnDrawing(armSeparationLine)
  }, [traceOnDrawing, armSeparationLine])
  const findRoomsFromWalls = useCallback(() => {
    setSpacesOpen(true)
    spacesPropose.startFromWalls()
  }, [spacesPropose])
  useRoomChords({ active: canEdit && tool === 'select' && !plannedPlacing && model !== null, run: (chord) => (chord === 'room_from_walls' ? roomFromWalls() : findRoomsFromWalls()) })

  // Once a route has created the new system, later routes continue it (choosing "New …" again starts another).
  const routeSystem = routeChoices.system.startsWith('new:') && systems.some((sys) => sys.id === newSystemId) ? newSystemId : routeChoices.system
  const chooseRoute = useCallback((next: RouteChoices) => {
    routeChoicesTouchedRef.current = true
    if (next.system.startsWith('new:') && next.system !== routeChoices.system) setNewSystemId(newElementId('sys'))
    setRouteChoices(next)
  }, [routeChoices.system])

  /** "Route another like this": the Route tool with the piece's kind, system, size, insulation, exact elevation and level. */
  const routeLike = useCallback(
    (el: RunSegment | RunFitting, opts?: { readonly overrideElevationMm?: number }) => {
      const resolved = resolveCreateSimilarRoute(el, routeChoices, opts?.overrideElevationMm)
      if (typeof resolved === 'string') {
        setToolHint(resolved)
        return
      }
      routeChoicesTouchedRef.current = true
      chooseTool('route')
      chooseRoute(resolved.choices)
      setPlaceLevel(resolved.levelId)
      const view = sessionRef.current?.currentView()
      const label = view ? runLabel(view.elements, el) : 'piece'
      setToolHint(`Routing another like the ${label}: same size, insulation and system, at ${feetInches(resolved.elevationMm)}. Click where it starts.`)
    },
    [routeChoices, chooseTool, chooseRoute],
  )
  // Inherit: the clicked piece's height there, and its size, system and slope (a part: its connector's height).
  const applyInherit = useCallback((pick: InheritPick) => {
    const base = pick.element ? routeChoicesLike(pick.element, routeChoices) : routeChoices
    if (typeof base === 'string') {
      setToolHint(base)
      return
    }
    const slope = pick.slopeInPerFt !== undefined ? slopeChoiceOf(pick.slopeInPerFt) : ''
    chooseRoute({ ...base, elevationFt: String(Math.round((pick.elevationMm / MM_PER_FT) * 10000) / 10000), ...(slope ? { slopeInPerFt: slope } : {}) })
    setPlaceLevel(pick.levelId)
    setToolHint(`Inherited from the ${pick.label}: ${feetInches(pick.elevationMm)}${pick.element ? ', its size and system' : ''}${slope ? ` and ${slope}" per ft` : ''}. Click where the route starts.`)
  }, [routeChoices, chooseRoute])
  useEffect(() => {
    applyInheritRef.current = applyInherit
  }, [applyInherit])
  const placeLikePart = useCallback(
    (part: PartInstance): string | null => {
      const entry = sessionRef.current?.partCatalog().find((e) => e.typeId === part.typeId)
      if (!entry) return "That part's type isn't in the parts list. Reload the page and try again."
      setPlaceType(entry)
      placeHeightTyped.current = { forCategory: entry.definition.category }
      setPlaceHeightFt(String(Math.round((part.offsetMm / MM_PER_FT) * 100) / 100))
      setPlaceLevel(part.levelId)
      chooseTool('place')
      setToolHint(`Placing another ${entry.definition.typeName} at ${feetInches(part.offsetMm)} on its level. Click where it goes; R or Space rotates, Esc stops.`)
      return null
    },
    [chooseTool],
  )
  const autoMarkTagSimilarRef = useRef<(() => void) | null>(null)
  const createSimilar = useCreateSimilar({
    active: canEdit && tool === 'select' && !showDrawing,
    selected: selection?.kind === 'authored' ? selection.element : null,
    routeLike,
    placeLike: placeLikePart,
    onHint: setToolHint,
  })

  // Keep the armed route in step with the panel's choices.
  useEffect(() => {
    const session = sessionRef.current
    if (!session) return
    const elevationFt = Number(routeChoices.elevationFt)
    if (tool !== 'route' || !activeLevel || typeof routeSizeOrReason === 'string' || !Number.isFinite(elevationFt)) {
      session.armRoute(null)
      return
    }
    const existing = systems.find((sys) => sys.id === routeSystem)
    const newKind = routeSystem.startsWith('new:') ? routeSystem.slice(4) : null
    const kind = existing?.kind ?? SYSTEM_KINDS.find((k) => k === newKind) ?? null
    if (!kind) {
      session.armRoute(null)
      return
    }
    const insulation = routeInsulationChoice(routeChoices)
    const hint = session.armRoute({
      domain: routeChoices.kind,
      levelId: activeLevel,
      elevationMm: elevationFt * MM_PER_FT,
      size: routeSizeOrReason,
      system: existing ? { id: existing.id, kind } : { id: newSystemId, kind, name: routeChoices.systemName.trim() || proposedSystemName(kind, systems) },
      riseStyle: routeChoices.riseStyle,
      fittings: routeFittings(routeChoices, pipeTypes, kind),
      ...(routeChoices.tapFace && routeChoices.tapFace !== 'side' ? { tapFace: routeChoices.tapFace } : {}),
      ...(insulation !== undefined ? { insulation } : {}),
      ...routeSlope(routeChoices, kind),
      ...(routeChoices.lastStretchFlex ? { lastStretchFlex: true } : {}),
    })
    const pending = pendingRouteStart.current
    if (pending) {
      pendingRouteStart.current = null
      setToolHint(session.startRouteOn(pending.elementId, pending.port))
      setRoutePoints(session.routePointCount())
      return
    }
    const pendingConn = pendingConnectorStart.current
    if (pendingConn) {
      pendingConnectorStart.current = null
      setToolHint(session.startRouteOnConnector(pendingConn.partId, pendingConn.connectorId))
      setRoutePoints(session.routePointCount())
      return
    }
    const face = pendingFaceStart.current
    if (face) {
      pendingFaceStart.current = null
      setToolHint(session.startBranchFromFace(face))
      setRoutePoints(session.routePointCount())
      return
    }
    const onSide = pendingSideStart.current
    if (onSide) {
      pendingSideStart.current = null
      setToolHint(session.startBranchOnSide(onSide.elementId, onSide.s))
      setRoutePoints(session.routePointCount())
      return
    }
    const elbowRunId = pendingElbowRun.current
    if (elbowRunId) {
      pendingElbowRun.current = null
      setToolHint(session.startElbowOnRun(elbowRunId))
      setRoutePoints(session.routePointCount())
      return
    }
    if (hint) setToolHint(hint)
  }, [tool, activeLevel, routeChoices, routeSystem, routeSizeOrReason, systems, newSystemId, pipeTypes])

  // Whether the camera is still easing (a wheel zoom, an orbit), on the canvas as data-camera for people's tools and tests.
  const [cameraStill, setCameraStill] = useState(true)
  useEffect(() => {
    if (!viewer) return undefined
    const offMove = viewer.onCameraChange(() => setCameraStill(false))
    const offStill = viewer.onCameraSettled(() => setCameraStill(true))
    return () => {
      offMove()
      offStill()
    }
  }, [viewer])

  // The live plan's "+" grip goes on the one selected element, else the hovered one, as on plan drawings.
  const [hoverIds, setHoverIds] = useState<readonly string[] | null>(null)
  useEffect(() => sessionRef.current?.onHoverChange(setHoverIds), [viewer])

  // The "+" buttons follow the selected piece and the camera.
  useEffect(() => {
    const session = sessionRef.current
    if (!session || tool !== 'select' || showDrawing || selection?.kind !== 'authored') {
      setPlusHandles([])
      setFaceHandles([])
      return
    }
    setPlusHandles(session.plusHandles())
    setFaceHandles(session.faceHandles())
    let frame = 0
    const off = viewer?.onCameraChange(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        setPlusHandles(sessionRef.current?.plusHandles() ?? [])
        setFaceHandles(sessionRef.current?.faceHandles() ?? [])
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      off?.()
    }
  }, [selection, selectionModel, viewer, tool, showDrawing, canEdit])

  const pickPlus = useCallback(
    (h: Pick<PlusHandle, 'kind' | 'elementId' | 'port' | 'face' | 's'>) => {
      const session = sessionRef.current
      if (!session) return
      if (h.kind === 'connector') {
        const view = session.currentView()
        const el = session.element(h.elementId)
        if (!view || el?.kind !== 'part') return
        const next = routeChoicesForPartConnector(view.elements, el, h.port, routeChoices)
        if (typeof next === 'string') {
          setToolHint(next)
          return
        }
        pendingConnectorStart.current = { partId: h.elementId, connectorId: h.port }
        chooseTool('route')
        chooseRoute(next.choices)
        setPlaceLevel(el.levelId)
        return
      }
      if (h.kind === 'side') {
        const el = session.element(h.elementId)
        if (el?.kind !== 'run_segment' || h.s === undefined) return
        pendingSideStart.current = { elementId: h.elementId, s: h.s }
        routeLike(el)
        return
      }
      let open: { elementId: string; port: string } = { elementId: h.elementId, port: h.port }
      if (h.kind === 'tee') {
        const made = session.teeAtElbow(h.elementId, h.port, h.face)
        if ('refused' in made) {
          toast.error(made.refused)
          setToolHint(made.refused)
          return
        }
        if ('joined' in made) {
          setToolHint(made.hint)
          return
        }
        open = made.open
      }
      const el = session.element(open.elementId)
      if (el?.kind !== 'run_segment' && el?.kind !== 'run_fitting') return
      pendingRouteStart.current = open
      const view = session.currentView()
      const pInfo = view ? portInfo(view.elements, { elementId: el.id, port: open.port }) : null
      if (pInfo && isVerticalDirection(pInfo.direction)) {
        const size = el.kind === 'run_segment' ? el.size : el.ports[0]?.size
        routeLike(el, { overrideElevationMm: verticalStubElevationMm(pInfo.position.z, pInfo.direction.z, size) })
        return
      }
      routeLike(el)
    },
    [routeLike, routeChoices, chooseTool, chooseRoute],
  )

  const pickFace = useCallback(
    (h: FaceHandle) => {
      const el = sessionRef.current?.element(h.elementId)
      if (el?.kind !== 'run_segment') return
      pendingFaceStart.current = h
      routeLike(el)
    },
    [routeLike],
  )

  const requestDelete = useCallback((id: string) => {
    const session = sessionRef.current
    const el = session?.element(id)
    const now = currentModel()
    if (!session || !el || !now) return
    setPendingDelete({ ids: [id], title: describeElement(now, el), plan: session.planDelete([id]) })
  }, [currentModel])

  const requestGroupDelete = useCallback((ids: readonly string[]) => {
    const session = sessionRef.current
    if (!session || ids.length === 0) return
    if (ids.length > 500) {
      toast.error(`That is ${ids.length} elements; delete at most 500 at once. Select a branch or a smaller box.`)
      return
    }
    setPendingDelete({ ids: [...ids], title: `these ${ids.length} elements`, plan: session.planDelete(ids) })
  }, [])

  const confirmDelete = useCallback((policy: 'refuse' | 'disconnect' | 'cascade') => {
    const target = pendingDelete
    setPendingDelete(null)
    if (!target) return
    const refused = sessionRef.current?.deleteElements(target.ids, policy) ?? null
    if (refused) toast.error(refused)
  }, [pendingDelete])

  const runUndo = useCallback((direction: 'undo' | 'redo') => {
    const session = sessionRef.current
    if (!session) return
    const refused = direction === 'undo' ? session.undo() : session.redo()
    if (refused) toast.error(refused)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingInField(e.target)) {
        // Esc in a tool's own field (Route's width) leaves the field; the next Esc stops the tool. Drawings do this in their own layer.
        const field = showDrawing ? null : escapeLeavesField(e, tool !== 'select' || plannedPlacingRef.current !== null)
        if (field) {
          field.blur()
          setToolHint(leftFieldHint(plannedPlacingRef.current ? 'place' : tool))
        }
        return
      }
      const session = sessionRef.current
      if ((e.metaKey || e.ctrlKey) && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) {
        e.preventDefault()
        runUndo(e.key === 'y' || e.shiftKey ? 'redo' : 'undo')
        return
      }
      const toDelete = deleteKeyTarget(e.key, selection, e.defaultPrevented)
      if (toDelete) {
        e.preventDefault()
        if (toDelete.kind === 'group') requestGroupDelete(toDelete.ids)
        else requestDelete(toDelete.id)
        return
      }
      // `T` starts the Text drafting tool on any open drawing or sheet (Annotate › Text › Text).
      if (showDrawing && !scheduleGridOpen && canEdit && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 't' && drawingToolsRef.current.includes('text')) {
        e.preventDefault()
        setDrawingToolRef.current('text')
        return
      }
      // Drawings and open schedule grids handle their own keyboard navigation and Escape.
      if (showDrawing || scheduleGridOpen) return
      // Walking the 3D view with W A S D, E and Q (`walk-keys.ts`): the camera has those keys, and Esc leaves the walk before anything else.
      const walker = session?.viewer
      if (walker?.gameWalking?.()) {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault()
          walker.setGameWalk(false)
        }
        return
      }
      if (walker) {
        const walk = walkKeyAction(e, walker.walking())
        if (walk === 'start') {
          if (live3dOpen && projection === 'perspective') {
            e.preventDefault()
            walker.setWalk(true)
            walker.walkKey(e.code, true)
            return
          }
        } else if (walk === 'move') {
          e.preventDefault()
          walker.walkKey(e.code, true)
          return
        } else if (walk === 'stop') {
          e.preventDefault()
          walker.setWalk(false)
          return
        }
      }
      if (tool === 'select' && session && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const ids = selection?.kind === 'group' ? selection.ids : selection?.kind === 'authored' ? [selection.element.id] : []
        if (ids.length > 0 && !e.defaultPrevented && isNudgeKey(e.key)) {
          e.preventDefault()
          setToolHint(session.nudgeSelection(ids, e.key, e.shiftKey))
          return
        }
      }
      if (tool === 'select' && session && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if ((e.key === 'a' || e.key === 'A') && canEdit && selection?.kind === 'authored' && (selection.element.kind === 'run_segment' || selection.element.kind === 'run_fitting')) {
          e.preventDefault()
          routeLike(selection.element)
          return
        }
      }
      if (e.key === 'Tab' && tool === 'select' && session?.hovering()) {
        e.preventDefault()
        const hint = session.tabCycle(e.shiftKey ? -1 : 1)
        hoverHintRef.current = hint
        setToolHint(hint)
        setGrabHandle(session.grabHandle())
        return
      }
      // Holding Alt (Option) temporarily overrides snap increment to Free (1 mm) while dragging, placing, moving, or routing.
      if (e.key === 'Alt') {
        session?.setAltHeld(true)
        if (tool === 'route' && session && session.axisLockState() !== 'free') {
          e.preventDefault()
          altLockRef.current = session.axisLockState()
          session.setAxisLock('free')
          setAxisLockState('free')
          setToolHint(axisLockHint('free'))
          return
        }
      }
      if (tool === 'route' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const key = e.key.toLowerCase()
        if (key === 'x' || key === 'y' || key === 'z') {
          e.preventDefault()
          if (session) {
            session.setAxisLock(key)
            setAxisLockState(session.axisLockState())
            setToolHint(axisLockHint(session.axisLockState()))
          }
          return
        }
        if (key === 'shift') session?.setShiftHeld(true)
        if (key === ']' || key === '[') {
          e.preventDefault()
          const ft = Number(routeChoices.elevationFt)
          if (Number.isFinite(ft)) chooseRoute({ ...routeChoices, elevationFt: String(Math.round((ft + (key === ']' ? 1 : -1)) * 100) / 100) })
          return
        }
        if (key === 'o') {
          e.preventDefault()
          setOffsetArmed(true)
          setToolHint('Click the beam, pipe or wall in the way of the leg you are drawing.')
          return
        }
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const key = e.key.toLowerCase()
        const next: BuildingModelTool | null = key === 'p' ? 'place' : key === 'd' ? 'route' : key === 'm' ? 'move' : key === 't' ? 'measure' : key === 'b' ? 'box' : key === 's' ? 'split' : null
        if (next && (next === 'measure' || next === 'box' || canEdit)) {
          e.preventDefault()
          chooseTool(next)
          return
        }
        if (key === 'f') {
          e.preventDefault()
          void session?.viewer?.frame().catch((err: unknown) => console.error('[BuildingModelSurface] fit failed', err))
          return
        }
        if (key === PROJECTION_SHORTCUT) {
          e.preventDefault()
          toggleProjectionRef.current()
          return
        }
      }
      // R or Space (as in Revit) turns what is being placed; Space on the Move tool turns the selected part.
      const turnKey = isTurnKey(e)
      if (turnKey && plannedPlacingRef.current) {
        e.preventDefault()
        setPlannedPlacing((p) => (p ? { ...p, rotationDeg: (p.rotationDeg + 90) % 360 } : p))
        return
      }
      if (turnKey && tool === 'place') {
        e.preventDefault()
        session?.rotatePlacement(90)
        return
      }
      if (e.key === ' ' && turnKey && tool === 'move' && session && selection?.kind === 'authored' && selection.element.kind === 'part') {
        e.preventDefault()
        const refused = session.rotatePart(selection.element.id, 90)
        setToolHint(refused ?? 'Turned it 90°. Space again to keep turning; Undo takes it back.')
        return
      }
      if (isPlaneLockKey(e) && session && (tool === 'place' || tool === 'route')) {
        e.preventDefault()
        setToolHint(session.togglePlaneLock())
        return
      }
      if (e.key === 'Enter' && tool === 'route') {
        e.preventDefault()
        finishRouteAfterClicks()
        return
      }
      // Sheets and detail drawings handle their own Escape; the section tool cancels itself.
      // Ignore Escape already consumed by an open menu, popover, or dialog (e.g. Radix DismissableLayer)
      // so closing a ribbon menu does not also clear selection or reset the active ribbon tab.
      if (e.key !== 'Escape' || e.defaultPrevented || showDrawing || drawingSection) return
      arbiter.cancel()
      if (plannedPlacingRef.current) {
        stopPlannedPlacing(`Stopped placing ${plannedPlacingRef.current.label}; nothing changed.`)
        return
      }
      if (session?.cancelNudge()) setToolHint('Nudge dropped; nothing was saved.')
      else if (dragRef.current) finishDrag(false)
      else if (runDragRef.current) {
        runDragRef.current = false
        setToolHint(session?.endRunDrag(false) ?? null)
      } else if (boxRef.current) {
        boxRef.current = null
        setBoxDrag(null)
      } else if (tool === 'route' && inheritArmed) {
        setInheritArmed(false)
        setToolHint('Inherit cancelled; the route choices are unchanged.')
      } else if (tool === 'route' && offsetArmed) {
        setOffsetArmed(false)
        setToolHint('Offset cancelled.')
      } else if (tool === 'route' && session?.cancelRoute()) {
        setRoutePoints(0)
        setToolHint('Route cancelled; nothing was saved. Click to start another, or Esc again to stop routing.')
      } else if (movingRef.current) {
        movingRef.current = false
        session?.endMove(false)
        setToolHint('Move cancelled. Click a part and drag it to move it.')
      } else if (tool !== 'select') chooseTool('select')
      else void session?.clearSelection()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      // A walk key came up wherever the focus is by then (a field too): the camera must not keep walking.
      const walker = sessionRef.current?.viewer
      if (walker?.walking()) walker.walkKey(e.code, false)
      if (e.key === 'Shift') sessionRef.current?.setShiftHeld(false)
      if (e.key === 'Alt') {
        sessionRef.current?.setAltHeld(false)
        const before = altLockRef.current
        if (before !== null) {
          altLockRef.current = null
          const s = sessionRef.current
          if (s && s.axisLockState() === 'free') {
            s.setAxisLock(before === 'auto' ? 'free' : before)
            setAxisLockState(s.axisLockState())
            setToolHint(axisLockHint(s.axisLockState()))
          }
        }
      }
    }
    const onBlur = () => {
      sessionRef.current?.setShiftHeld(false)
      sessionRef.current?.setAltHeld(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [arbiter, finishDrag, tool, selection, chooseTool, requestDelete, requestGroupDelete, runUndo, showDrawing, scheduleGridOpen, live3dOpen, projection, drawingSection, canEdit, routeChoices, chooseRoute, offsetArmed, inheritArmed, routeLike, stopPlannedPlacing, finishRouteAfterClicks])
  const createView = useCallback(
    async (viewType: Exclude<CreatableViewType, 'section'>, input: { name: string; level: string | null; scale: number; discipline?: string | null }): Promise<string | null> => {
      const viewer = sessionRef.current?.viewer
      if (viewType === 'three_d') {
        // What you are looking at now: this camera and projection, and the crop box that is cropping it (else the whole model).
        const camera = viewer?.camera3dState() ?? undefined
        const extent = (await viewer?.sceneExtentMm()) ?? undefined
        const box = crop3dRef.current.active && crop3dRef.current.on ? crop3dRef.current.box : null
        const id = newId('view')
        const createCmd = { type: 'create_3d_view' as const, viewId: id, name: input.name, projection, ...(camera ? { camera } : {}), ...(box ? { cropBox: box } : extent ? { extent } : {}) }
        const refusal = input.discipline
          ? submitWithUndo(
              {
                type: 'batch_documents',
                label: `Create ${input.name}`,
                commands: [createCmd, { type: 'set_view_properties', viewId: id, props: { discipline: input.discipline } }],
              },
              `create ${input.name}`,
            )
          : submitWithUndo(createCmd, `create ${input.name}`)
        if (!refusal) openItem({ kind: 'view', id })
        return refusal
      }
      // A level that already has a plan: the same crop, so a ceiling plan lines up with its floor plan on sheets.
      // Otherwise the new work and a few metres around it, so the view fits a sheet at its scale.
      const shown = currentModel()
      const crop = viewType === 'detail' ? undefined : ((shown ? matchingPlanCrop(shown, viewType, input.level) : null) ?? (await viewer?.workRectMm(3)) ?? undefined)
      const levelElevationMm = input.level ? await elevationOf(input.level) : undefined
      const id = newId('view')
      const refusal = submitWithUndo(
        {
          type: 'create_view',
          viewId: id,
          name: input.name,
          viewType,
          ...(crop ? { crop } : {}),
          props: {
            scale: input.scale,
            ...(input.level ? { level: input.level } : {}),
            ...(levelElevationMm !== undefined ? { levelElevationMm } : {}),
            ...(input.discipline ? { discipline: input.discipline } : {}),
            // A new structural floor plan starts on the compact beam and column key; the view's properties turn it off.
            ...(input.discipline === 'structure' && viewType === 'floor_plan' ? { structuralAnnotation: { notation: 'compact' as const, references: [] } } : {}),
          },
        },
        `create ${input.name}`,
      )
      if (refusal) return refusal
      // A new plan opens as the printed drawing (Show › Live model to edit in the model); remembered like a pick.
      const display = newViewDisplay(viewType)
      if (display === 'drawing') viewDisplayPrefs.remember(id, display)
      openItem({ kind: 'view', id }, display)
      return null
    },
    [elevationOf, submitWithUndo, openItem, projection, currentModel, viewDisplayPrefs],
  )

  const createSection = useCallback(
    (cut: SectionCut, name: string): string | null => {
      const plan = openView
      const id = newId('view')
      const props = plan?.props ?? {}
      const kind = verticalViewTool ?? 'section'
      const refusal = submitWithUndo(
        {
          type: 'create_view',
          viewId: id,
          name,
          viewType: kind,
          props: {
            section: cut,
            scale: props.scale ?? 48,
            ...(props.level ? { level: props.level } : {}),
            ...(props.levelElevationMm !== undefined ? { levelElevationMm: props.levelElevationMm } : levelElevations[props.level ?? ''] !== undefined ? { levelElevationMm: levelElevations[props.level ?? ''] } : {}),
          },
        },
        `create ${name}`,
      )
      if (!refusal) {
        setVerticalViewTool(null)
        toast(kind === 'elevation' ? `${name} created. It's in the Views browser under Elevations; click its mark to open it.` : `${name} created. It's in the Views browser under Sections; click its cut line to open it.`)
      }
      return refusal
    },
    [openView, verticalViewTool, submitWithUndo, levelElevations],
  )

  /** The orientation controls' "elevation from here": a section just outside the model on the camera's side, looking across all of it. */
  const createElevation = useCallback(
    async (side: 'north' | 'south' | 'east' | 'west') => {
      const rect = await sessionRef.current?.viewer?.sceneRectMm()
      if (!rect) {
        toast.error('There is nothing in the model to make an elevation of yet. Link a model or draw something first.')
        return
      }
      const title = `${side.charAt(0).toUpperCase()}${side.slice(1)} elevation`
      const taken = new Set((index?.views ?? []).map((v) => v.name.toLowerCase()))
      let name = title
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${title} ${n}`
      const id = newId('view')
      const refusal = submitWithUndo({ type: 'create_view', viewId: id, name, viewType: 'elevation', props: { section: elevationCut(side, rect), scale: 48 } }, `create ${name}`)
      if (refusal) toast.error(refusal)
      else {
        openItem({ kind: 'view', id })
        toast(`${name} created. It's in the Views browser under Elevations.`)
      }
    },
    [index, submitWithUndo, openItem],
  )

  // The properties panel covers the canvas's right side: a framed plan keeps its crop box clear of it.
  const propertiesRef = useRef<HTMLElement | null>(null)
  // Properties is as wide as this person dragged it (or a strip when collapsed); the canvas and hint line keep clear of it.
  const [propertiesWidth, setPropertiesWidth] = useState(PROPERTIES_DEFAULT_WIDTH_PX)
  useLayoutEffect(() => {
    viewer?.setFrameInsets({ left: 0, top: 0, bottom: 0, right: propertiesOpen ? propertiesWidth : 0 })
  }, [viewer, propertiesOpen, propertiesWidth])

  const waitForSaved = useCallback((ms: number) => sessionRef.current?.waitForSaved(ms) ?? Promise.resolve(false), [])
  const setSaveState = useMemo(() => ({ pending: save.pending, waitForSaved }), [save.pending, waitForSaved])

  const openPrint = useCallback(() => {
    const session = sessionRef.current
    const now = currentModel()
    if (!session || !openSheet || !now) return
    const depends = sheetDependsOn(now, openSheet.id)
    setPrinting({ savedRevision: session.confirmedModel()?.revision ?? 0, pendingOnSheet: session.pendingChanges().filter((c) => depends(c.id, c.element)).length })
  }, [openSheet, currentModel])

  const printBackgrounds = useCallback(
    (snapshot: ModelState, sheet: Sheet) => sheetPrintBackgrounds(host.data.viewBackgrounds, projectId, snapshot, sheet, backgroundCutContext),
    [host.data.viewBackgrounds, projectId, backgroundCutContext],
  )

  const print = useCallback(
    async (choice: PrintChoice): Promise<string | null> => {
      const session = sessionRef.current
      if (!session || !openSheet) return 'Open a sheet to print it.'
      if (choice === 'wait' && !(await session.waitForSaved(30_000))) {
        return "Your edits still aren't saved after 30 seconds. Print the last saved revision, or try again once the status says All changes saved."
      }
      const saved = session.confirmedModel()
      if (!saved) return "The model isn't loaded yet. Try again in a moment."
      if (saved.elements[openSheet.id]?.kind !== 'sheet') return "This sheet isn't saved yet. Wait for it to save, then print."
      try {
        const printed = await printSheetPdf(saved, openSheet.id, sheetTitle, printBackgrounds, sheetImages.source)
        toast.success(`Printed ${openSheet.number} from Rev ${printed.revision} (${printed.fileName})`)
        return null
      } catch (err) {
        console.error('[BuildingModelSurface] printing the sheet failed', { sheetId: openSheet.id, err })
        return err instanceof Error ? `The PDF couldn't be drawn: ${err.message}` : "The PDF couldn't be drawn. Try again."
      }
    },
    [openSheet, sheetTitle, printBackgrounds, sheetImages.source],
  )

  const others = [...people.entries()].filter(([, p]) => p.actor.id !== userId)
  // The linked models as reference geometry: Wall, Draw space, Route, Place and Dimension snap to their walls; Find rooms uses them.
  useLinkedReferenceLoader({ port: host.data.coordination, projectId, modelId: authorityModelId ?? model?.modelId ?? null, model, linkedKey: currentReferences.length ? JSON.stringify([referenceGeneration, currentReferences.map(r => [r.id, r.url, r.ifcPlacement])]) : '' })
  const fixtureReferences = currentReferences.filter((r) => r.source === 'fixture')
  const editBlocked = canEdit ? null : blockedReason
  useEffect(() => {
    movingOriginRef.current = movingOrigin && canEdit
  }, [movingOrigin, canEdit])
  /** Start dragging the origin: the marker moves the project base point when it shows the fixed internal origin. */
  const startOriginMove = () => {
    if (editBlocked) {
      toast.error(editBlocked)
      return
    }
    setOriginPoint((p) => movableOriginPoint(p))
    setShowOrigin(true)
    setPickingNorth(false)
    setMovingOrigin(true)
  }
  const saveLabel: SaveLabel = save.retrying > 0 || save.message ? 'not_saved' : save.pending > 0 ? 'saving' : 'saved'
  const sectionsOnPlan = useMemo(
    () =>
      planOpen && openView
        ? (index?.views ?? []).filter(
            (v) =>
              (v.viewType === 'section' || v.viewType === 'elevation') &&
              (!v.props?.level || !openView.props?.level || v.props.level === openView.props.level),
          )
        : [],
    [planOpen, openView, index],
  )
  const backSheet = returnSheet && open.kind === 'view' ? (index?.sheets.find((s) => s.id === returnSheet) ?? null) : null
  const openTitle =
    open.kind === 'model'
      ? open.mode === 'plan'
        ? 'Top-down plan'
        : '3D model'
      : openSheet
        ? `${openSheet.number} · ${openSheet.title}`
        : openView
          ? `${openView.name} · ${openView.viewType === 'profile' ? 'Profile' : VIEW_TYPE_LABEL[openView.viewType]}`
          : ''

  useEffect(() => {
    viewerColorsRef.current = mutinyTheme.viewer
    sessionRef.current?.setViewerColors(mutinyTheme.viewer)
  }, [mutinyTheme.viewer])

  const useHostFileChrome = host.shell.useFileChrome ?? useNoFileChrome
  const chrome = useHostFileChrome()
  // Full screen shows only the BIM root, so the host's header (where the status would portal) is off screen.
  const hosted = chrome !== null && !fullscreen
  const HostHeaderTrailing = chrome?.HeaderTrailing ?? null
  const standaloneHref = `/mutinybim/${projectId}?view=${open.kind === 'model' && open.mode === 'plan' ? 'plan' : '3d'}`
  const setHostTitle = chrome?.setTitle
  useEffect(() => {
    setHostTitle?.(openTitle || null)
  }, [setHostTitle, openTitle])
  useEffect(() => {
    if (!setHostTitle) return
    return () => setHostTitle(null)
  }, [setHostTitle])

  /** Model editing on plan, section and elevation drawings: the same session, selection and commands as the 3D view. */
  /** What takes plan clicks before selection now (a previewed room's parts), so the drawing can show the hand over it. */
  const clickClaimerRef = useRef<ClickClaimer | null>(null)
  const modelEdit = useMemo<ModelEditBridge | null>(
    () =>
      live
        ? {
            canEdit,
            blockedReason,
            tool,
            selectedIds,
            hover: (id) => sessionRef.current?.hoverElement(id) ?? null,
            highlighted: () => sessionRef.current?.highlightedIds() ?? null,
            clickPlaces: () => clickPlaces(clickClaimerRef.current, sessionRef.current?.highlightedIds() ?? null),
            tab: (direction) => sessionRef.current?.tabCycle(direction) ?? null,
            select: (id) => {
              const session = sessionRef.current
              if (!session) return
              void session.selectElement(id).catch((err: unknown) => console.error('[BuildingModelSurface] selecting in the drawing failed', { id, err }))
            },
            claimEmptyClick: () => sessionRef.current?.takeEmptyClick() ?? false,
            selectBox: (ids, mode) => {
              const session = sessionRef.current
              if (!session) return "The model isn't open yet."
              const categories = new Set((Object.keys(boxFilter) as BoxCategory[]).filter((c) => boxFilter[c]))
              void session
                .selectBoxIds(ids, mode, categories)
                .then(setToolHint)
                .catch((err: unknown) => console.error('[BuildingModelSurface] box select in the drawing failed', err))
              return `${ids.length} in the box.`
            },
            moveBy: (ids, delta) => (sessionRef.current ? sessionRef.current.moveGroupBy(ids, { x: delta.x, y: delta.y }, delta.z) : "Live editing isn't connected, so nothing can be moved."),
            nudge: (ids, key, big, axis) => (sessionRef.current ? sessionRef.current.nudgeSelection(ids, key, big, axis) : "Live editing isn't connected, so nothing can be nudged."),
            cancelNudge: () => sessionRef.current?.cancelNudge() ?? false,
            submit: submitWithUndo,
            runDrag: {
              begin: (id, at) => sessionRef.current?.beginRunDragOn(id, at) ?? null,
              preview: (delta, strict) => (sessionRef.current ? sessionRef.current.previewRunDragBy(delta, strict) : "Live editing isn't connected, so the duct can't be changed."),
              previewModel: () => sessionRef.current?.runDragPreview() ?? null,
              previewChangedIds: () => sessionRef.current?.getPreviewChangedIds() ?? null,
              end: (commit) => sessionRef.current?.endRunDrag(commit) ?? null,
              toLength: (mm) => sessionRef.current?.runDragToLength(mm) ?? null,
            },
            tools: {
              previewSplit: (id, at) => (sessionRef.current ? sessionRef.current.previewSplitOn(id, at) : "Live editing isn't connected."),
              split: (id, at) => (sessionRef.current ? sessionRef.current.splitOn(id, at) : "Live editing isn't connected, so nothing can be split."),
              previewRoute: (p, vertical, end, side) => sessionRef.current?.previewRouteOnDrawing(p, vertical, end, side) ?? null,
              clickRoute: (p, vertical, end, side) => {
                const hint = sessionRef.current ? sessionRef.current.clickRouteOnDrawing(p, vertical, end, side) : "Live editing isn't connected, so nothing can be routed."
                setRoutePoints(sessionRef.current?.routePointCount() ?? 0)
                return hint
              },
              finishRoute: () => {
                const hint = sessionRef.current?.finishRoute() ?? null
                setRoutePoints(sessionRef.current?.routePointCount() ?? 0)
                return hint
              },
              cancelRoute: () => {
                const had = sessionRef.current?.cancelRoute() ?? false
                setRoutePoints(0)
                return had
              },
              routeLastPoint: () => sessionRef.current?.routeLastPoint() ?? null,
              routePreviewModel: () => sessionRef.current?.routePreviewModel() ?? null,
              routePreviewChangedIds: () => sessionRef.current?.getPreviewChangedIds() ?? null,
              routeTicks: () => sessionRef.current?.routeTicks() ?? [],
            },
            hint: setToolHint,
            hintRef,
            stopTool: () => chooseTool('select'),
            plus: pickPlus,
            serverFeatures: sessionRef.current?.serverFeatures() ?? [],
          }
        : null,
    [live, canEdit, blockedReason, tool, selectedIds, boxFilter, submitWithUndo, chooseTool, pickPlus, hintRef],
  )

  const groupSelection = selection?.kind === 'group' ? selection : null
  const groupTotals = useMemo(() => (groupSelection && live && selectionModel ? live.groupSummary(groupSelection.ids) : null), [groupSelection, live, selectionModel])
  const ribbonSelection: RibbonSelection = (() => {
    if (groupSelection) {
      const word = groupSelection.scope === 'box' ? 'Box selection' : groupSelection.scope === 'run' ? 'Run' : groupSelection.scope === 'branch' ? 'Branch' : 'System'
      const movable = groupSelection.ids.filter((id) => {
        const k = selectionModel?.elements[id]?.kind
        return k === 'part' || k === 'run_segment' || k === 'run_fitting' || k === 'equipment' || k === 'wall' || k === 'component' || k === 'column' || k === 'beam'
      }).length
      return { kind: 'group', label: `${word} (${groupSelection.ids.length})`, count: groupSelection.ids.length, runs: groupTotals?.summary.segments ?? 0, movable }
    }
    if (selection?.kind !== 'authored' || !selectionModel) return null
    const el = selection.element
    const label = describeElement(selectionModel, el)
    if (el.kind === 'part' || el.kind === 'equipment') return { kind: 'part', label }
    if (el.kind === 'run_segment' || el.kind === 'run_fitting') return { kind: 'run', label, domain: 'domain' in el && el.domain === 'pipe' ? 'pipe' : 'duct', fitting: el.kind === 'run_fitting' }
    if (el.kind === 'tap' || el.kind === 'duct_segment') return { kind: 'branch', label }
    return null
  })()
  const selectedId = selection?.kind === 'authored' ? selection.element.id : null
  const liveGripId = selectedId ?? (hoverIds?.length === 1 ? (hoverIds[0] ?? null) : null)
  /** Open the plan or section being edited on the sheet by itself, for the model tools that need its live model; Back returns. */
  const openSheetModelView = (): boolean => {
    if (!sheetModelView || !openSheet) return false
    const from = openSheet.id
    openItem({ kind: 'view', id: sheetModelView })
    setViewDisplay('model')
    setReturnSheet(from)
    return true
  }
  const drawingOpen: 'sheet' | 'detail' | null = !showDrawing ? null : open.kind === 'sheet' ? 'sheet' : 'detail'
  const drawingTool: DrawingTool = drawingPick.openKey === openKey ? drawingPick.tool : 'select'
  const setDrawingTool = useCallback(
    (next: DrawingTool) => {
      if (isDetailShape(next)) setLastDetailShape(next)
      setDrawingPick({ openKey, tool: next })
      // One tool takes the clicks: a dimension or tag picked while Route is on ends the route tool.
      if (drawingToolStopsModelTool(next, tool)) chooseTool('select')
    },
    [openKey, tool, chooseTool],
  )
  const drawingToolsRef = useRef<readonly DrawingTool[]>(drawingTools)
  const setDrawingToolRef = useRef<(next: DrawingTool) => void>(setDrawingTool)
  useEffect(() => {
    drawingToolsRef.current = drawingTools
    setDrawingToolRef.current = setDrawingTool
  }, [drawingTools, setDrawingTool])
  // Default `Select: Rooms` to locked (false) when entering sheet or enlarged MEP plan views so tags win clicks; user can re-enable in one click.
  const autoLockedRoomsKeysRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    const viewKey = `${openKey}:${sheetModelView ?? ''}`
    if (autoLockedRoomsKeysRef.current.has(viewKey)) return
    const targetView = openView ?? (sheetOpenedView?.kind === 'view' && !sheetOpenedView.deleted ? sheetOpenedView : null)
    if (!shouldLockRoomsByDefault(open, targetView, sheetModelView)) return
    autoLockedRoomsKeysRef.current.add(viewKey)
    const cur = getSelectionLocks()
    if (cur.rooms) setSelectionLocks({ ...cur, rooms: false })
  }, [open, openKey, openView, sheetModelView, sheetOpenedView])
  const draft = useDraftController()
  const drawnSelected = drawingOpen !== null && draft.selectedIds.length > 0
  const ribbonContext = ribbonContextKey({ openKey, drawingOpen, selectedIds: selectedId ? [selectedId] : (groupSelection?.ids ?? []), drawnIds: drawnSelected ? draft.selectedIds : [], routing: tool === 'route', drawingTool })
  const ribbonMemory = useRibbonTabMemory(ribbonContext)
  const previewProposal = useCallback((ghosts: readonly ProposalGhost[] | null) => sessionRef.current?.showProposalGhosts(ghosts), [])
  const frameProposal = useCallback((points: readonly Vec2[]) => sessionRef.current?.framePlan(points), [])
  /** Route duct / Route pipe: the Route tool on that kind, keeping the system when it is already that kind. */
  const routeAs = useCallback(
    (kind: 'duct' | 'pipe') => {
      if (routeChoices.kind !== kind) {
        const existing = systems.find((sys) => sys.domain === kind)
        chooseRoute({ ...routeChoices, kind, system: existing ? existing.id : `new:${systemKindsFor(kind)[0]?.kind ?? 'other'}` })
      }
      chooseTool('route')
    },
    [routeChoices, systems, chooseRoute, chooseTool],
  )
  /** A floor or ceiling plan opened on the open sheet: plan tools take their points through the sheet. */
  const sheetPlan = showDrawing && open.kind === 'sheet' && sheetPlanPointer && sheetPlanPointer.viewId === sheetModelView ? sheetPlanPointer : null
  const sheetOpenedViewType = sheetOpenedView?.kind === 'view' ? sheetOpenedView.viewType : null
  const workflowServices: WorkflowServices = {
    planPointsOff: showDrawing && open.kind === 'sheet' ? planPointsOffOnSheet(openSheet?.number ?? 'this sheet', sheetPlan ? 'floor_plan' : sheetOpenedViewType) : null,
    projectId,
    model,
    selectedIds,
    editBlocked,
    modelToolsOff: showDrawing && !liveViewOnDrawing && sheetModelView === null,
    submit: submitWithUndo,
    placeType: (typeId) => {
      const entry = sessionRef.current?.partCatalog().find((e) => e.typeId === typeId)
      if (!entry) return "That part isn't in the catalog. Reload the page and try again."
      if (toolNeedsLiveModel('place', placeSurface) && !openSheetModelView() && liveViewOnDrawing) setViewDisplay('model')
      setPlaceType(entry)
      const next = heightAfterChoosingPart(placeHeightFt, placeHeightTyped.current, entry.definition.category)
      placeHeightTyped.current = next.typed
      setPlaceHeightFt(next.heightFt)
      chooseTool('place')
      setToolHint(placementHint(entry.definition))
      return null
    },
    activeTab: ribbonMemory.picked ?? '',
    notify: (message, kind = 'info') => (kind === 'error' ? toast.error(message) : toast(message)),
    openSheetId: open.kind === 'sheet' ? open.id : null,
    onOpenSheet: (id) => openItem({ kind: 'sheet', id }),
    newScheduleRequested: request?.kind === 'new_schedule',
    onNewScheduleClosed: () => setRequest(null),
    openNewSchedule: (pick) => {
      setSchedulePick(pick)
      setListScheduleFor('mechanical_equipment')
    },
    openDiagram,
    choosePlace: () => chooseTool('place'),
    routeAs,
    previewParts: previewProposal,
    ...(live3dOpen && viewer && !scheduleGridOpen ? { view3d: viewer } : {}),
    setScalarHeatmap: setViewerScalarHeatmap,
    setLightEmitters: setViewerLightEmitters,
    setLightingPreset: applyLightingPreset,
    lightingPreset,
    subscribeHover: (listener) => sessionRef.current?.onHoverChange(listener) ?? (() => undefined),
    setClickHandler: (claimer) => {
      clickClaimerRef.current = claimer
      const unregister = sessionRef.current?.setClickHandler(claimer) ?? (() => undefined)
      return () => {
        if (clickClaimerRef.current === claimer) clickClaimerRef.current = null
        unregister()
      }
    },
    framePlan: frameProposal,
    levelId: activeLevel || null,
    requestLevel: () => setLevelRequest('add'),
    serverFeatures: sessionRef.current?.serverFeatures(),
    select: (ids) => {
      const session = sessionRef.current
      if (!session || ids.length === 0) return
      const first = ids[0] ?? ''
      void (ids.length === 1 ? session.selectElement(first) : session.selectGroup('box', ids, null)).catch((err: unknown) => console.error('[BuildingModelSurface] selecting a finding failed', { ids, err }))
    },
    pickPartAt: (x, y) => sessionRef.current?.partIdAt(x, y) ?? null,
    pickPlanPointAt: (x, y) => {
      if (sheetPlan) return sheetPlan.toPlan(x, y)
      if (showDrawing) return null
      const session = sessionRef.current
      const levels = session?.levels() ?? []
      const level = levels.find((l) => l.id === activeLevel) ?? levels[0]
      return session?.viewer?.planPointAt(x, y, level?.elevationMm ?? 0) ?? null
    },
    planPointOnScreen: (p) => {
      if (sheetPlan) {
        // Overlays sit in the canvas's own box, over the sheet.
        const at = sheetPlan.toClient(p)
        const host = canvasRef.current?.parentElement?.getBoundingClientRect()
        return at && host ? { x: at.x - host.left, y: at.y - host.top } : null
      }
      // A drawing is showing (the 3D canvas is hidden): only a plan opened on a sheet has points on screen.
      if (showDrawing) return null
      const session = sessionRef.current
      const levels = session?.levels() ?? []
      const level = levels.find((l) => l.id === activeLevel) ?? levels[0]
      return session?.viewer?.canvasPointOf(p.x, p.y, level?.elevationMm ?? 0) ?? null
    },
    ...(liveViewOnDrawing
      ? {
          showLiveModel: () => {
            if (!openSheetModelView()) setViewDisplay('model')
          },
        }
      : {}),
    propertiesOpen,
  }
  const addons = useModelSelector(modelStore, selectAddons)
  const workflows = useAddonWorkflows(workflowServices, addons, modelStore)

  // Model in place: the next click in a plan, the 3D model or a plan opened on a sheet says where; Esc cancels.
  const inPlacePoint = useRef(workflowServices.pickPlanPointAt)
  useLayoutEffect(() => {
    inPlacePoint.current = workflowServices.pickPlanPointAt
  })
  const inPlaceLevel = levels.find((l) => l.id === activeLevel) ?? null
  useEffect(() => {
    if (!inPlacePick) return undefined
    const session = sessionRef.current
    if (!session || !inPlaceLevel) {
      setInPlacePick(false)
      toast.error(inPlaceLevel ? "The model isn't open yet." : 'Add a level first: Model in place puts the part on a level.')
      return undefined
    }
    const pointer = { x: Number.NaN, y: Number.NaN }
    const move = (e: PointerEvent) => {
      pointer.x = e.clientX
      pointer.y = e.clientY
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setInPlacePick(false)
      setToolHint('Model in place cancelled.')
    }
    const claimer: ClickHandler = {
      claims: () => true,
      click: () => {
        const at = inPlacePoint.current(pointer.x, pointer.y)
        if (!at) {
          toast(`Click inside a plan or the 3D model on ${inPlaceLevel.name}. Esc cancels.`)
          return true
        }
        setInPlacePick(false)
        setToolHint(null)
        setPartEditor({ definition: null, spot: { levelId: inPlaceLevel.id, levelName: inPlaceLevel.name, at } })
        return true
      },
    }
    setToolHint(`Click where the new part goes on ${inPlaceLevel.name}. Esc cancels.`)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerdown', move, true)
    window.addEventListener('keydown', key, true)
    clickClaimerRef.current = claimer
    const unregister = session.setClickHandler(claimer)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerdown', move, true)
      window.removeEventListener('keydown', key, true)
      if (clickClaimerRef.current === claimer) clickClaimerRef.current = null
      unregister()
    }
  }, [inPlacePick, inPlaceLevel])

  const autoTab = autoRibbonTab({ routing: tool === 'route', drawingOpen, drawingTool, drawnSelected, modelSelected: ribbonSelection !== null, selectionTab: workflows.autoTab ?? null, scheduleOpen: openView?.viewType === 'schedule' })

  /** Resolve the selected part to its project type for either editor. */
  const selectedPartType = (() => {
    if (selection?.kind !== 'authored' || selection.element.kind !== 'part' || !live) return null
    const type = live.element(selection.element.typeId)
    return type?.kind === 'part_type' ? type.definition : null
  })()
  const editPartBlocked = !canEdit
    ? blockedReason
    : selection?.kind !== 'authored' || selection.element.kind !== 'part'
      ? 'Select a placed part to edit its type, or open Place part and press the pencil beside one.'
        : partTypeEditBlockedReason(selectedPartType)
  const editSelectedPart = () => {
    if (editPartBlocked === null && selectedPartType) editProjectPart(selectedPartType)
  }

  /** Tag all untagged in the open plan or section: the same deterministic placement agents preview, as one undoable edit. */
  const tagAllView = drawingOpen === 'detail' && openView && TAGGABLE_VIEW_TYPES.has(openView.viewType) ? openView : null
  const tagAll = tagAllView
    ? {
        disabledReason: editBlocked,
        run: () => {
          const now = currentModel()
          if (!now) return
          const plan = planAutoTags(now, tagAllView.id, { categories: [...AUTO_TAG_CATEGORIES], idPrefix: newId('tag') })
          if (plan.items.length === 0) {
            toast(plan.alreadyTagged > 0 ? 'Everything in this view is already tagged.' : 'Nothing in this view to tag.')
            return
          }
          const n = plan.items.length
          const refusal = submitWithUndo(
            { type: 'batch_documents', label: `Tag ${n} element${n === 1 ? '' : 's'}`, commands: plan.items.slice(0, 500).map((it) => ({ type: 'add_drawing_item' as const, itemId: it.itemId, ownerId: tagAllView.id, shape: 'tag' as const, points: [it.at], tag: it.tag })) },
            `tag ${n} element${n === 1 ? '' : 's'}`,
          )
          if (refusal) toast.error(refusal)
          else if (plan.skipped.length > 0) toast(`${plan.skipped.length} couldn't be tagged: no clear spot beside them. Tag those by hand.`)
        },
      }
    : null

  const standardNotesOwnerId = drawingOpen === 'sheet' && openSheet ? openSheet.id : drawingOpen === 'detail' && openView ? openView.id : null
  const placeStandardNotes = standardNotesOwnerId
    ? {
        disabledReason: editBlocked,
        run: (setId: string) => void placeStandardNoteSet(setId, { id: standardNotesOwnerId, isSheet: drawingOpen === 'sheet' }, submitWithUndo),
      }
    : null

  /** Views › Schedules › Load schedules: each opens the model's own, or says why it can't be made yet. */
  // Checking a definition opens it (every row), so that runs on the click, not on every edit.
  const loadScheduleLists = LOAD_SCHEDULE_IDS.map((id) => ({
    id,
    label: BUILTIN_LIST_LABELS[id],
    description: BUILTIN_LIST_DESCRIPTIONS[id],
    blocked: !model ? 'The model is still loading.' : findBuiltinListView(model, id) ? null : editBlocked,
  }))
  /** Open the model's Equipment list (or Not placed yet, Loads) schedule, making it the first time. */
  const openBuiltinList = (id: BuiltinListId) => {
    const now = currentModel()
    if (!now) return
    const existing = findBuiltinListView(now, id)
    const viewId = existing ?? newId('view')
    if (!existing) {
      const refusal = submitWithUndo(builtinListCommand(now, viewId, BUILTIN_LIST_LABELS[id], id), `make the ${BUILTIN_LIST_LABELS[id]} schedule`)
      if (refusal) {
        toast.error(`The ${BUILTIN_LIST_LABELS[id]} schedule wasn't made: ${refusal}`)
        return
      }
    }
    openItem({ kind: 'view', id: viewId })
    setViewDisplay('model')
  }

  // Copy and paste of placed parts (Ctrl+C / Ctrl+V): one clipboard for this tab, shared with every drawing.
  const partClip = useSyncExternalStore(subscribeClip, currentClip, () => null)
  const clipNow = useMemo(() => (selectionModel ? clipOf(selectionModel, selectedIds) : 'The model is still loading.'), [selectionModel, selectedIds])
  const copyBlocked = typeof clipNow === 'string' ? clipNow : null
  const partPasteBlocked = pasteBlocked(partClip, editBlocked) ?? (showDrawing ? 'On a drawing, point where the copies go and press Ctrl+V (⌘V on a Mac).' : null)
  const copyParts = useCallback(() => {
    if (typeof clipNow === 'string') {
      setToolHint(clipNow)
      toast.info(clipNow)
      return
    }
    rememberClip(clipNow)
    setToolHint(copiedHint(clipNow))
  }, [clipNow])
  const pasteParts = useCallback(() => {
    const clip = currentClip()
    const blocked = pasteBlocked(clip, editBlocked)
    if (blocked || !clip) {
      setToolHint(blocked)
      toast.error(blocked ?? 'Nothing to paste.')
      return
    }
    const level = activeLevel ? model?.elements[activeLevel] : undefined
    const pointer = lastPointer.current
    // Read the pointer on the copies' own height (a ceiling device's), so they land under it rather than where its ray meets the floor.
    const planeMm = clip.heightMm ?? (level?.kind === 'level' ? level.elevationMm : null)
    const at = pointer && planeMm !== null ? (sessionRef.current?.viewer?.planPointAt(pointer.x, pointer.y, planeMm) ?? null) : null
    const paste = pasteNear(clip, at, pasteIds())
    const refused = submitWithUndo(paste.command, paste.label)
    if (refused) toast.error(refused)
    setToolHint(refused ?? paste.hint)
  }, [editBlocked, activeLevel, model, submitWithUndo])
  // C then C copies too (Revit's CC), in every view and drawing.
  useCopyChord({ active: selectedIds.length > 0, onCopy: copyParts })
  // TR toggles Trim/Extend to corner; AL toggles Align (Issue #1056).
  useTrimAlignChords({
    active: canEdit && (!showDrawing || Boolean(liveViewOnDrawing)),
    onTrimExtend: () => chooseTool(tool === 'trim_extend_corner' ? 'select' : 'trim_extend_corner'),
    onAlign: () => chooseTool(tool === 'align' ? 'select' : 'align'),
  })
  // Drawings answer Ctrl+C / Ctrl+V themselves (where the pointer is on the paper); this is the 3D and live plan view.
  useEffect(() => {
    if (showDrawing) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || typingIn(e.target)) return
      const key = e.key.toLowerCase()
      if (key === 'c' && selectedIds.length > 0) {
        e.preventDefault()
        copyParts()
      } else if (key === 'v' && currentClip()) {
        e.preventDefault()
        pasteParts()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showDrawing, selectedIds, copyParts, pasteParts])

  const startCeilingTool = useCallback(() => traceOnDrawing(() => undefined), [traceOnDrawing])
  const ceilingTool = useCeilingTool({ model, openView, editBlocked, onStart: startCeilingTool })
  // Picking a model tool (Place part, Route…) stops whatever else holds the clicks: Draw space, the ceiling tracer, a drawing tool.
  const toolPicked = useRef(tool)
  const stopSpacesTool = spacesTool.stop
  const stopCeilingTool = ceilingTool.stop
  useEffect(() => {
    if (toolPicked.current === tool) return
    toolPicked.current = tool
    for (const other of stoppedByModelTool(tool, { spacesDrawing, ceilingTracing: ceilingTool.active, drawingTool })) {
      if (other === 'spaces') stopSpacesTool()
      else if (other === 'ceiling') stopCeilingTool()
      else setDrawingPick({ openKey, tool: 'select' })
    }
  }, [tool, spacesDrawing, ceilingTool.active, drawingTool, stopSpacesTool, stopCeilingTool, openKey])
  const ribbonInput: Parameters<typeof buildingModelRibbon>[0] = {
    openManageMembers: host.data.modelMembers ? () => setMembersOpen(true) : undefined,
    signOut: onSignOut ? () => {
      sessionRef.current?.dispose()
      sessionRef.current = null
      onSignOut()
    } : undefined,
    addons,
    ceiling: ceilingTool.ribbon,
    clipboard: { copyBlocked, copy: copyParts, pasteBlocked: partPasteBlocked, paste: pasteParts },
    plan: {
      equipmentList: setEquipmentListFor,
      equipmentListBlocked: model ? null : 'The model is still loading.',
      notPlacedYet: { open: setNotPlacedFor, counts: plannedCountsByTab, blocked: model ? null : 'The model is still loading.' },
      spaces: { open: () => setSpacesOpen(true), blocked: model ? null : 'The model is still loading.', roomFromWalls, findFromWalls: findRoomsFromWalls, split: separationLine },
      openRail: { open: setOpenRail, blocked: model ? null : 'The model is still loading.' },
    },
    schedules: {
      views: (index?.views ?? []).filter((v) => v.viewType === 'schedule').map((v) => ({ id: v.id, name: v.name })),
      newSchedule: setListScheduleFor,
      open: (viewId) => {
        openItem({ kind: 'view', id: viewId })
        setViewDisplay('model')
      },
      openLibrary: () => {
        // Pass `noopener,noreferrer` so Settings opens in its own Chromium renderer process and V8 heap.
        const url = '/settings/mutinybim-library'
        try {
          window.open(url, '_blank', 'noopener,noreferrer')
          toast.success('Opened Settings › MutinyBIM library in a new tab.')
        } catch {
          toast.info('Your browser blocked the new tab.', { action: { label: 'Open here', onClick: () => router.push(url) } })
        }
      },
      editBlocked: canEdit ? null : blockedReason,
      loadSchedules: {
        lists: loadScheduleLists,
        open: (id) => {
          const list = LOAD_SCHEDULE_IDS.find((l) => l === id)
          if (!list) return
          const now = currentModel()
          const problem = now && !findBuiltinListView(now, list) ? builtinListBlocked(now, list) : null
          if (problem) {
            toast.error(problem)
            return
          }
          openBuiltinList(list)
        },
      },
    },
    tool,
    chooseTool: (next) => {
      // Select, box, Split, Route and (on a printed plan or section) Place part work on the drawing itself; the other tools draw in the live model.
      if (toolNeedsLiveModel(next, placeSurface) && !openSheetModelView() && liveViewOnDrawing) setViewDisplay('model')
      chooseTool(next)
    },
    editBlocked,
    drawingOpen,
    liveViewOnDrawing: liveViewOnDrawing || sheetModelView !== null,
    showLiveModel: () => {
      if (!openSheetModelView()) setViewDisplay('model')
    },
    undoLabel: undoState.undo,
    redoLabel: undoState.redo,
    undo,
    redo: () => runUndo('redo'),
    fit: () => void viewer?.frame().catch((err: unknown) => console.error('[BuildingModelSurface] fit failed', err)),
    model3dOpen: !showDrawing && open.kind === 'model' && open.mode === '3d',
    roofOff: sectionOn,
    setRoofOff: setSectionOn,
    showStats,
    setShowStats,
    projection: live3dOpen ? { value: projection, toggle: toggleProjection } : null,
    drawingTool,
    drawingTools,
    setDrawingTool,
    lastDetailShape,
    draft,
    tagAll,
    placeStandardNotes,
    request: onPanelRequest,
    sectionDrawing: drawingSection,
    toggleSection: () => (drawingSection ? setVerticalViewTool(null) : startSection()),
    planOpen,
    openModel: (mode) => openItem({ kind: 'model', mode }),
    crop:
      (() => {
        const targetView = resolveActiveInspectedView(openView, openSheet, sheetModelView, index?.views ?? [], model?.elements)
        return targetView && targetView.viewType !== 'detail'
          ? {
              on: targetView.props?.cropView !== false,
              shown: targetView.props?.showCropBox !== false,
              set: (change: { cropView?: boolean; showCropBox?: boolean }) => {
                const refusal = submitWithUndo({ type: 'set_view_crop', viewId: targetView.id, ...change }, change.cropView === undefined ? (change.showCropBox ? 'show the crop box' : 'hide the crop box') : change.cropView ? 'crop the view' : 'stop cropping the view')
                if (refusal) toast.error(refusal)
              },
            }
          : null
      })(),
    crop3d: crop3d.active
      ? {
          on: crop3d.on,
          shown: crop3d.shown,
          set: crop3d.set,
          toSelection: () => void crop3d.toSelection(),
          reset: () => void crop3d.reset(),
          selectionBlocked: crop3d.selectionBlocked,
          alignToWorkingAngle: () => {
            const refusal = crop3d.alignToWorkingAngle()
            if (refusal) toast(refusal)
          },
          alignToEdge: () => workingAngle.startPick({ kind: 'crop', label: openView?.name ?? 'the 3D view' }),
          alignBlocked: crop3d.alignBlocked,
        }
      : null,
    sheet: openSheet
      ? {
          number: openSheet.number,
          editTitleBlock: () => setRequest({ kind: 'edit_sheet', sheet: openSheet }),
          print: openPrint,
          arrange: () => setRequest({ kind: 'arrange_sheet', sheet: openSheet }),
          revisions: () => setRequest({ kind: 'sheet_revisions', sheet: openSheet }),
          chart: () => setFigureDialog('chart'),
          pdf: () => setFigureDialog('pdf'),
          picture: () => setFigureDialog('picture'),
          contentLibrary: () => setContentLibraryDialog(true),
          calculation: () => setCalcDialog(true),
          loadSummary: () => {
            const placed = placeLoadSummary(openSheet, submitWithUndo)
            if ('refusal' in placed) toast.error(placed.refusal)
            else setPlacedFigure({ id: placed.itemId })
          },
          placeTable: (place) => {
            const placed = place(openSheet, submitWithUndo, spacesLevelId)
            if ('refusal' in placed) toast.error(placed.refusal)
            else setPlacedFigure({ id: placed.itemId })
          },
        }
      : null,
    hasSheets: (index?.sheets.length ?? 0) > 0,
    printBlackOnly,
    setPrintBlackOnly: (on) => {
      const err = submit({ type: 'set_print_black_only', blackOnly: on }, on ? 'Print sheets black only' : 'Print sheets in colour')
      if (err) toast.error(err)
    },
    canLink,
    openLink: () => setLinkOpen(true),
    linkDescription: linkDescription(linkSources),
    linkUnavailableReason: linkUnavailableReason(linkSources, hostCapabilities.hostName),
    ifcExportUnavailableReason: ifcExportUnavailableReason(host.data, hostCapabilities),
    drawingSetsUnavailableReason: drawingSetsUnavailableReason(host.data, hostCapabilities),
    openConnectAgent: () => setConnectAgentOpen(true),
    addLevel: () => setLevelRequest('add'),
    addMountingPlane: () => setPlaneDialogOpen(true),
    useArchitectLevels: () => setLevelRequest('architect'),
    showLevels,
    setShowLevels,
    parts: {
      newPart: () => setPartEditor({ definition: null }),
      newBlocked: canEdit ? null : blockedReason,
      modelInPlace: () => {
        chooseTool('select')
        setInPlacePick(true)
      },
      editSelected: editSelectedPart,
      editBlocked: editPartBlocked,
    },
    selection: ribbonSelection,
    rotateSelected: (deg) => {
      const refused = selectedId ? sessionRef.current?.rotatePart(selectedId, deg) : null
      if (refused) toast.error(refused)
    },
    editType: () => setEditTypeRequest((n) => n + 1),
    createSimilar: () => {
      if (showDrawing && autoMarkTagSimilarRef.current) {
        autoMarkTagSimilarRef.current()
        return
      }
      createSimilar()
    },
    addElbowOnRun:
      selection?.kind === 'authored' && selection.element.kind === 'run_segment' && selection.element.domain === 'pipe'
        ? () => {
            const el = selection.element
            if (el.kind !== 'run_segment') return
            pendingElbowRun.current = el.id
            routeLike(el)
          }
        : undefined,
    snapGrid: { mm: snapGridMm, set: (mm) => setSnapGridMm(mm, userId) },
    angleSnap: { mode: angleSnap, set: (mode) => setAngleSnap(mode, userId) },
    resizeSelected: () => revealControl(surfaceRef.current, ribbonSelection?.kind === 'group' ? '#bm-group-size' : ribbonSelection?.kind === 'run' ? '#bm-run-a' : '#bm-w'),
    chooseFittingType: () => {
      if (revealControl(surfaceRef.current, '#bm-fitting-type')) return
      toast.info(surfaceRef.current?.querySelector('[data-testid="run-pressure-unavailable"]')?.textContent || "This fitting's type can't be chosen until it is on a duct system with a fan.")
    },
    reducerShape: () => {
      if (revealControl(surfaceRef.current, '#bm-group-transition')) return
      if (ribbonSelection?.kind === 'run' && ribbonSelection.fitting && revealControl(surfaceRef.current, '#bm-fitting-type')) return
      setToolHint('Press Tab until the whole run is selected, then pick a reducer shape under "Transitions where it meets another size".')
    },
    focusRunInsulation: () => {
      if (!revealControl(surfaceRef.current, '#bm-run-insulation')) {
        toast.info('Insulation is set on routed duct. Select a duct piece to set its wrap or liner.')
      }
    },
    viewGraphics: (() => {
      const targetView = resolveActiveInspectedView(openView, openSheet, sheetModelView, index?.views ?? [], model?.elements)
      return targetView
        ? {
            lines: () => focusViewSection(surfaceRef.current, 'view-lines'),
            range: targetView.viewType === 'floor_plan' || targetView.viewType === 'ceiling_plan' ? () => focusViewSection(surfaceRef.current, 'view-range') : null,
            linked: currentReferences.length > 0 && targetView.viewType !== 'detail' ? () => focusViewSection(surfaceRef.current, 'view-linked-models') : null,
          }
        : null
    })(),
    showPressure: () => {
      if (!revealControl(surfaceRef.current, '[data-testid="run-pressure"], [data-testid="run-pressure-unavailable"]', { focus: false })) {
        toast.info("No pressure to show: this piece isn't on a duct system with a fan yet.")
      }
    },
    deleteSelected: () => (groupSelection ? requestGroupDelete(groupSelection.ids) : selectedId && requestDelete(selectedId)),
    clearSelection: () => void sessionRef.current?.clearSelection(),
    splitSelected: () => chooseTool(tool === 'split' ? 'select' : 'split'),
    moveSelected: () => revealControl(surfaceRef.current, '#bm-group-dx'),
    boxFilter,
    toggleBoxFilter: (c) => setBoxFilter((prev) => ({ ...prev, [c]: !prev[c] })),
    coordination: { open: () => openItem({ kind: 'hub', section: 'coordination' }) },
    history: {
      openVersions: () => openItem({ kind: 'hub', section: 'versions' }),
      openResponsibilities: () => openItem({ kind: 'hub', section: 'governance' }),
      ...(syncChannel ? { openCopies: () => setHistoryDialog('copies') } : {}),
      openChangeOrders: () => openItem({ kind: 'hub', section: 'change-orders' }),
    },
    organization: {
      openGroups: () => openItem({ kind: 'hub', section: 'versions' }),
      openPhases: () => openItem({ kind: 'hub', section: 'schedule' }),
      openFilters: () => setOrganizationDialog('filters'),
      openConstructionStages: () => openItem({ kind: 'hub', section: 'schedule' }),
      openConstructionPlayback: () => {
        const model = currentModel()
        const live3d = !showDrawing && ((open.kind === 'model' && open.mode === '3d') || openView?.viewType === 'three_d')
        if (!live3d) openItem({ kind: 'model', mode: '3d' })
        const date = (model ? firstPlannedDate(model) : null) ?? new Date().toISOString().slice(0, 10)
        setPlayback(frame ?? { scope: live3d ? scope : playbackScope('model:3d'), date, followPhase: false })
      },
      openPricing: () => openItem({ kind: 'hub', section: 'pricing' }),
      openAddons: () => setOrganizationDialog('addons'),
      openCodes: () => openItem({ kind: 'hub', section: 'governance' }),
      openMessageUnits: () => setOrganizationDialog('message-units'),
      openTagStyles: () => setTagStylesOpen({ styleId: null, sampleElementId: null }),
    },
    route:
      tool === 'route'
        ? {
            riseStyle: routeChoices.riseStyle,
            setRiseStyle: (style) => chooseRoute({ ...routeChoices, riseStyle: style }),
            rise: (ft) => {
              const now = Number(routeChoices.elevationFt)
              if (Number.isFinite(now)) chooseRoute({ ...routeChoices, elevationFt: String(Math.round((now + ft) * 100) / 100) })
            },
            lock: axisLock,
            setLock: (lock) => {
              const session = sessionRef.current
              if (!session) return
              session.setAxisLock(lock)
              setAxisLockState(session.axisLockState())
              setToolHint(axisLockHint(session.axisLockState()))
            },
            chooseElbow: () => revealControl(surfaceRef.current, '#bm-route-elbow'),
            chooseTakeoff: () => revealControl(surfaceRef.current, '#bm-route-takeoff'),
            offsetArmed,
            armOffset: () => {
              setOffsetArmed((on) => !on)
              setToolHint(offsetArmed ? 'Offset cancelled.' : 'Click the beam, pipe or wall in the way of the leg you are drawing.')
            },
            finish: finishRouteAfterClicks,
            cancel: () => {
              sessionRef.current?.cancelRoute()
              setRoutePoints(0)
              setToolHint('Route cancelled; nothing was saved.')
            },
            finishBlocked: routePoints === 0 ? 'Click where the route starts first.' : null,
            riseBlocked: routePoints === 0 ? 'Click a first point along the run, then rise or drop there.' : null,
          }
        : null,
    coordinates: {
      showOrigin,
      setShowOrigin: (on) => {
        setShowOrigin(on)
        if (!on) setMovingOrigin(false)
      },
      moving: movingOrigin,
      toggleMove: () => (movingOrigin ? setMovingOrigin(false) : startOriginMove()),
      openTrueNorth: () => setCoordinatesOpen('north'),
      openWorkingAngle: () => setCoordinatesOpen('working_angle'),
      openOrigin: () => {
        setOriginPoint('project_base_point')
        setShowOrigin(true)
        setCoordinatesOpen('origin')
      },
      alignAxes: () => {
        workingAngle.startPick(planOpen && openView && openView.props?.workingAngleDeg !== undefined ? { kind: 'view', viewId: openView.id, viewName: openView.name } : { kind: 'model' })
      },
      aligningAxes: workingAngle.picking !== null && workingAngle.picking.kind !== 'crop',
      openSurveyPoint: () => {
        setOriginPoint('survey_point')
        setShowOrigin(true)
        setCoordinatesOpen('site_point')
      },
      orientation: (() => {
        const targetView = resolveActiveInspectedView(openView, openSheet, sheetModelView, index?.views ?? [], model?.elements)
        const isPlan = targetView && (targetView.viewType === 'floor_plan' || targetView.viewType === 'ceiling_plan')
        return isPlan
          ? {
              value: targetView.props?.orientation ?? 'plan_north',
              set: (value) => {
                const refusal = submitWithUndo({ type: 'set_view_properties', viewId: targetView.id, props: { orientation: value } }, value === 'true_north' ? 'turn the plan to true north' : value === 'working_angle' ? 'turn the plan to the working angle' : 'turn the plan to plan north')
                if (refusal) toast.error(refusal)
              },
            }
          : null
      })(),
    },
    addonInputs: workflows.ribbonInputs,
    routeAs,
    routeKind: routeChoices.kind,
  }
  const ribbonTabs = useStableRibbonTabs(buildingModelRibbon(ribbonInput))
  const ribbonQuick = useStableCommands(buildingModelQuickCommands({ undoLabel: undoState.undo, redoLabel: undoState.redo, undo, redo: () => runUndo('redo'), editBlocked }))
  const studio = useStudioAppearance()
  const ribbonTrailingId = useId()
  const onRibbonTab = ribbonMemory.pick
  const ribbonTab = ribbonMemory.picked !== null && ribbonTabs.some((t) => t.id === ribbonMemory.picked) ? ribbonMemory.picked : autoTab
  const loadsListMissing = model ? findBuiltinListView(model, 'loads') === null : true
  const selectFromBreakdown = (ids: readonly ElementId[], label: string) => {
    const session = sessionRef.current
    const first = ids[0]
    if (!session || !first) {
      toast.error(`Couldn't select ${label}: live editing isn't connected.`)
      return
    }
    void (ids.length === 1 ? session.selectElement(first) : session.selectGroup('box', ids, null)).catch((err: unknown) => {
      console.error('[BuildingModelSurface] selecting from the Loads breakdown failed', { ids, err })
      toast.error(`Couldn't select ${label}. It may have nothing drawn yet; find it in the Loads list.`)
    })
  }
  const headerStatus = (
    <div className="flex shrink-0 items-center gap-2">
      {others.length > 0 && (
        <div className="flex -space-x-2" aria-label={`${others.length} other ${others.length === 1 ? 'person' : 'people'} here`}>
          {others.slice(0, 5).map(([id, p]) => (
            <Tooltip key={id}>
              <TooltipTrigger asChild>
                <Avatar size="sm" className="ring-2 ring-background">
                  <AvatarFallback>{initials(p.actor.name)}</AvatarFallback>
                </Avatar>
              </TooltipTrigger>
              <TooltipContent>{p.activity.kind === 'dragging_tap' ? `${p.actor.name} is moving a branch` : p.activity.kind === 'editing_note' ? `${p.actor.name} is editing a note` : `${p.actor.name} is here`}</TooltipContent>
            </Tooltip>
          ))}
        </div>
      )}
      {open.kind === 'sheet' && openSheet ? (
        <ModelFromStore store={modelStore}>
          {(shown) => (shown ? <SheetFreshness projectId={projectId} modelId={mainModelId(config?.authority?.modelId ?? shown.modelId)} sheetNumber={openSheet.number} revision={shown.revision} /> : null)}
        </ModelFromStore>
      ) : null}
      <ModelFromStore store={modelStore}>
        {(shown) => {
          const loadsChip = shown ? loadsLayer.chipLine(shown, ribbonTab) : null
          return loadsChip && shown ? (
            <LoadsBreakdownPopover
              chip={loadsChip}
              breakdown={() => loadsBreakdown(shown, loadsLayer.advanceNoted(shown))}
              onSelect={selectFromBreakdown}
              openListBlocked={loadsListMissing && editBlocked ? `it can't be made yet: ${editBlocked}` : null}
              onOpenList={() => openBuiltinList('loads')}
            />
          ) : null
        }}
      </ModelFromStore>
      <ConnectionStatusChip status={status} save={save} problem={problem} editPaused={editPaused} onRetry={() => live?.retry()} />
      {presentation === 'embedded' ? <MutinyMark className="hidden lg:inline-flex" /> : null}
      <WindowControls
        fullscreenTarget={bimRoot}
        newWindowHref={presentation === 'embedded' ? standaloneHref : undefined}
        newWindowName={`mutinybim-${projectId}`}
        onProblem={(message) => toast.error(message)}
        onOpenedNewWindow={onOpenedNewWindow}
      />
    </div>
  )

  const selectSpace = (id: ElementId) => void live?.selectElement(id).catch((err: unknown) => console.error('[BuildingModelSurface] selecting the space failed', err))
  // Remember the last actual visits independently of the order of the tabs.
  const recentPlans = useRef<{ scope: string; ids: string[] }>({ scope: openScopeKey, ids: [] })
  useEffect(() => {
    const previous = recentPlans.current
    const ids = previous.scope === openScopeKey ? previous.ids : []
    const kept = new Set(tabs.flatMap(tab => tab.kind === 'view' ? [tab.id] : []))
    const visited = ids.filter(id => kept.has(id) && id !== openView?.id)
    if (openView && isCatalogPlan(openView)) visited.unshift(openView.id)
    recentPlans.current = { scope: openScopeKey, ids: visited }
  }, [openView, tabs, openScopeKey])
  const placementTarget = libraryOpen ? catalogTarget({
    open, active: placeSurface, tabs,
    drawingOnly: !!viewerError && placeSurface.on !== 'drawing',
    recentPlanIds: recentPlans.current.scope === openScopeKey ? recentPlans.current.ids : [],
    views: index?.views ?? [],
    frames: openSheet ? index?.viewportsBySheet.get(openSheet.id) ?? [] : [],
  }) : null
  const placementInPlan = !!placementTarget?.item
  const placementLabel = placementTarget?.label ?? placeSurface.label
  const openPlacementTarget = () => {
    if (!placementTarget?.item) return
    // Stay on paper when placing from a sheet. The drawing canvas accepts
    // placement itself, even on machines that cannot start the WebGL viewer.
    const onPaper = placementTarget.item.kind === 'view' && (openSheet || viewerError)
    openItem(placementTarget.item, onPaper ? 'drawing' : undefined)
    if (openSheet && placementTarget.item.kind === 'view') setReturnSheet(openSheet.id)
  }
  const pickPart = (entry: CatalogEntry) => {
    setPlaceType(entry)
    setToolHint(placementHint(entry.definition))
    const next = heightAfterChoosingPart(placeHeightFt, placeHeightTyped.current, entry.definition.category)
    placeHeightTyped.current = next.typed
    setPlaceHeightFt(next.heightFt)
  }
  const editCatalogPart = (entry: CatalogEntry) => {
    if (!entry.definition.model) setShapeEditor({ entry })
    else if (entry.inModel) editProjectPart(entry.definition)
    else setPartEditor({ definition: entry.definition })
  }
  const rail = useStableHandlers<SurfaceRailProps>({
    store: modelStore,
    onOpenChecklist: () => setCoordinationOpen(true),
    projectId,
    onInspectProposalObject: inspectProposalObject,
    userId,
    loadError,
    canEdit,
    blockedReason,
    open,
    onOpen: openItem,
    onRequest: onPanelRequest,
    onRenameView: (view, name) => submitWithUndo({ type: 'rename_view', viewId: view.id, name }, `rename to ${name}`),
    spaces: spacesOpen
      ? {
          levelId: spacesLevelId,
          levelName: spacesLevelName,
          submit: submitWithUndo,
          ...spacesTool.panel,
          onDrawSpace: drawSpace,
          onRedrawSpace: redrawSpace,
          onRoomFromWalls: roomFromWalls,
          onSeparationLine: separationLine,
          onSelectSpace: selectSpace,
          onSelectElements: (ids: readonly ElementId[]) => selectFromBreakdown(ids, ids.length === 1 ? 'that' : 'those'),
          onUndo: undo,
          loads: spaceLoads,
          onClose: () => {
            spacesTool.stop()
            setSpacesOpen(false)
          },
        }
      : null,
    addonRail: openRail
      ? {
          id: openRail,
          props: {
            levelId: spacesLevelId,
            levelName: spacesLevelName,
            selectedIds,
            onSelectSpace: selectSpace,
            onOpenSpaces: () => setSpacesOpen(true),
            onOpenView: (id: string) => openItem({ kind: 'view', id }, 'model'),
            onClose: () => setOpenRail(null),
            projectId,
            canEdit,
            blockedReason: editBlocked,
            onCommand: submitWithUndo,
          },
        }
      : null,
    notPlaced:
      notPlacedFor !== null
        ? {
            circuitRules: sharedValue<ListProps['circuitRules']>(workflows.shared, 'circuitRules'),
            disciplines: notPlacedDisciplines,
            surface: placeSurface,
            placingId: plannedPlacing?.partId ?? null,
            onPlace: startPlannedPlacement,
            onStopPlacing: () => stopPlannedPlacing(plannedPlacing ? `Stopped placing ${plannedPlacing.label}; nothing changed.` : null),
            submit: submitWithUndo,
            onClose: () => {
              if (plannedPlacing) stopPlannedPlacing(`Stopped placing ${plannedPlacing.label}; nothing changed.`)
              setNotPlacedFor(null)
            },
          }
        : null,
    parts:
      tool === 'place' && (!showDrawing || placeSurface.on === 'drawing')
        ? {
            catalog,
            levels,
            selectedTypeId: placeType?.typeId ?? null,
            selectedPart: placeType,
            onSelectType: pickPart,
            onBrowse: () => browseLibrary('parts'),
            levelId: activeLevel,
            onLevel: setPlaceLevel,
            heightFt: placeHeightFt,
            onHeight: (value) => {
              placeHeightTyped.current = { forCategory: placeType?.definition.category ?? null }
              setPlaceHeightFt(value)
            },
            onAddLevel: (name, elevationMm) => (sessionRef.current ? sessionRef.current.createLevel(name, elevationMm) : "Live editing isn't connected."),
            onStop: () => chooseTool('select'),
            firmLibrary: { status: firmLibrary.status, retry: () => void firmLibrary.retry() },
            onNewPart: canEdit ? () => setPartEditor({ definition: null }) : undefined,
            onUseArchitectLevels: canEdit ? () => setLevelRequest('architect') : undefined,
            onEditPart: canEdit ? editCatalogPart : undefined,
          }
        : null,
    route:
      tool === 'route'
        ? {
            choices: { ...routeChoices, system: routeSystem },
            onChange: chooseRoute,
            systems,
            levels,
            levelId: activeLevel,
            onLevel: setPlaceLevel,
            pointCount: routePoints,
            finishBlocked: routePoints === 0 ? 'Click where the route starts first.' : null,
            onFinish: finishRouteAfterClicks,
            onStop: () => chooseTool('select'),
            myDefaults: routeDefaults,
            checks: routeChecks,
            pipeTypes,
            inheritArmed,
            onAddLevel: (name, elevationMm) => (sessionRef.current ? sessionRef.current.createLevel(name, elevationMm) : "Live editing isn't connected."),
            onUseArchitectLevels: canEdit ? () => setLevelRequest('architect') : undefined,
            onInherit: () => {
              setInheritArmed((on) => !on)
              setToolHint(inheritArmed ? 'Inherit cancelled.' : 'Click a pipe, a fitting or a part: the route takes its height there, and its size, system and slope.')
            },
          }
        : null,
    level,
    onLevel: setLevel,
    referenceLevels,
    openView,
    showDrawing,
    displayContext,
    onGroupVisibility: setGroupVisibility,
    freeDisplay,
    onFreeDisplay: (change) => setFreeDisplay((prev) => ({ ...prev, ...change })),
    onEditFilters: () => setOrganizationDialog('filters'),
    references: currentReferences,
    loadingReferenceIds,
    linkedDisplay,
    unplaced,
    linkOpen,
    onLinkOpenChange: setLinkOpen,
    onViewChange: refreshReferences,
    onCanEditChange: setCanLink,
    fixtureReferences,
    collapseShortcut: sidebarShortcuts?.left,
    onWidthChange: (px: number) => setRailWidth((width) => (width === px ? width : px)),
  })

  const documentTabs = <DocumentTabBar tabs={tabs.map((item) => ({ item, ...documentTabText(item, index) }))} active={open} onActivate={openItem} onClose={closeTab} />

  const documents = showBranches ? (
        <ModelFromStore store={modelStore}>
          {(shown) => {
            const main = sessionChrome.canSetBranchApprovals && !pageBranch && !problem && !loadError && syncChannel ? readConfirmedHead(syncChannel) : null
            return <BranchHeader
              channel={syncChannel}
              connected={socketLive}
              canEdit={canEdit}
              revision={shown?.revision ?? null}
              {...(live && main && main.modelId === authorityModelId && shown?.modelId === main.modelId ? {
                approvals: { main, pending: save.pending > 0, submit: rule => live.setBranchApprovals(main, rule) },
              } : {})}
              versions={versionEntries}
              versionError={versions.state.status === 'error' ? versions.state.message : undefined}
              retryVersions={versions.reload}
              startFrom={startFrom}
              onPersonChose={personChose}
              onBranchesLoaded={setKnownBranches}
              projectName={projectName}
              projectId={projectId}
              proposalsRefreshKey={open.kind === 'hub' && open.section === 'pull-requests' ? -1 : proposalsRefreshKey}
              onReviewProposal={(_branch, proposal) => {
                if (host.data.pullRequests && proposal.pullNumber !== undefined) {
                  openPullRequest(proposal.id)
                } else setCoordinationOpen(true)
              }}
              mergeBlocked={mergeBlocked}
              onProposeMerge={openMergeReview}
              railWidth={studio ? 264 : railWidth <= SIDE_RAIL_STRIP_PX ? undefined : railWidth}
              actions={
                <>
                  <Button
                    size="sm"
                    variant={reviewDrawer === 'branch_diff' ? 'secondary' : 'ghost'}
                    onClick={() => {
                      setPinnedComparison(null)
                      setReviewDrawer((cur) => {
                        const next = cur === 'branch_diff' ? 'none' : 'branch_diff'
                        if (next !== 'none') setReviewRailExpandNonce((n) => n + 1)
                        return next
                      })
                    }}
                    aria-label="Compare" title="Compare" className="gap-1.5 px-1.5 text-xs"
                    data-testid="visual-branch-diff-toggle"
                  >
                    <GitCompare className="size-4" aria-hidden />
                    <span className="hidden 2xl:inline">Compare</span>
                  </Button>
                  {pendingMergeApprovals.count > 0 ? (
                    <Button
                      size="sm"
                      variant={coordinationOpen ? 'secondary' : 'ghost'}
                      onClick={() => setCoordinationOpen(true)}
                      aria-label="Approvals" title="Approvals" className="gap-1.5 px-1.5 text-xs"
                      data-testid="merge-approvals-badge"
                    >
                      <ShieldCheck className="size-4" aria-hidden />
                      <span className="hidden 2xl:inline">Approvals</span>
                      <Badge className="ml-1.5 px-1.5 py-0 text-[10px]" variant="default">
                        {pendingMergeApprovals.count}
                      </Badge>
                    </Button>
                  ) : null}
                  {proposalQueue.available ? (
                    <Button
                      size="sm"
                      variant={reviewDrawer === 'proposals' ? 'secondary' : 'ghost'}
                      onClick={() => {
                        setReviewDrawer((cur) => {
                          const next = cur === 'proposals' ? 'none' : 'proposals'
                          if (next !== 'none') setReviewRailExpandNonce((n) => n + 1)
                          return next
                        })
                      }}
                      aria-label={proposalQueue.pendingCount > 0 ? `Review queue ${proposalQueue.pendingCount} waiting` : 'Review queue'} title="Review queue" className="gap-1.5 px-1.5 text-xs"
                      data-testid="agent-proposal-queue-toggle"
                    >
                      <Inbox className="size-4" aria-hidden />
                      <span className="hidden 2xl:inline">Review queue</span>
                      {proposalQueue.pendingCount > 0 ? (
                        <Badge className="ml-1.5 px-1.5 py-0 text-[10px]" variant="default">
                          {proposalQueue.pendingCount}
                        </Badge>
                      ) : null}
                    </Button>
                  ) : null}
                </>
              }
              trailing={
                mergeBlocked ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span tabIndex={0}>
                        <Button size="sm" variant="outline" disabled data-testid="propose-merge-open">
                          Propose merge to {mergeTarget.name}
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{mergeBlocked}</TooltipContent>
                  </Tooltip>
                ) : (
                  <Button size="sm" variant="outline" onClick={openMergeReview} data-testid="propose-merge-open">
                    Propose merge to {mergeTarget.name}
                  </Button>
                )
              }
            >
              {documentTabs}
            </BranchHeader>
          }}
        </ModelFromStore>
      ) : (
        <div className={studio ? "flex h-12 min-w-0 items-center" : "flex min-w-0 items-center border-b border-border bg-(--mutiny-panel)"}>
          <div className="max-w-[35%] shrink-0 truncate border-r border-border px-3 text-[13px] font-semibold" style={{ width: studio ? 176 : railWidth }}>{(studio || railWidth > SIDE_RAIL_STRIP_PX) && projectName}</div>
          {documentTabs}
        </div>
      )

  // A host page has its own main region, and each hub page has its own heading.
  const Workspace = hosted ? 'div' : 'main'
  const OpenTitle = open.kind === 'hub' ? 'span' : 'h1'

  return (
    <WorkspaceProvider enabled={!!studio}>
    <LayoutPrefsProviderFrom port={host.data.layoutPrefs}>
    <div
      ref={surfaceRef}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      data-rail-container=""
      data-testid="building-model-root"
      data-phase={loadError ? 'error' : phase ? 'loading' : 'ready'}
      data-open={open.kind === 'model' ? open.mode : open.kind === 'hub' ? `hub:${open.section}` : `${open.kind}:${open.id}`}
    >
      <div className={partEditor || shapeEditor ? 'hidden' : 'contents'} inert={!!partEditor || !!shapeEditor}>
      {hosted && HostHeaderTrailing ? <HostHeaderTrailing>{headerStatus}</HostHeaderTrailing> : null}
      {!studio && <MemoRibbon showBrand={presentation === 'standalone'} tabs={ribbonTabs} quick={ribbonQuick} value={ribbonTab} onValueChange={onRibbonTab} trailingSlotId={hosted ? undefined : ribbonTrailingId} />}
      {hosted || studio ? null : (
        <RibbonTrailing targetId={ribbonTrailingId}>
          <div className="flex min-w-0 items-center">
            <OpenTitle className="sr-only" data-testid="open-title">
              {openTitle}
            </OpenTitle>
            {headerStatus}
          </div>
        </RibbonTrailing>
      )}
      <CodeStudyModelLinkHost projectId={projectId} modelId={model?.modelId ?? null} session={live} />
      <StaleAnswerNoticesHost store={modelStore} me={questionMe} projectId={projectId} modelId={authorityModelId} />
      <WorkspaceBand>
        {studio ? (
          <ProjectBar status={hosted ? null : <><OpenTitle className="sr-only" data-testid="open-title">{openTitle}</OpenTitle>{headerStatus}</>} actions={workspaceActions}>
            {documents}
          </ProjectBar>
        ) : documents}
      </WorkspaceBand>

      <Workspace className="relative flex min-h-0 flex-1">
        {studio && <ToolDock libraryOpen={libraryOpen} openLibrary={() => libraryOpen ? setLibraryOpen(false) : browseLibrary('parts')} tabs={ribbonTabs} value={ribbonTab} onValueChange={id => { setLibraryOpen(false); onRibbonTab(id) }} quick={ribbonQuick} />}
        {libraryOpen && (
          <PartLibrary
            section={librarySection}
            onSectionChange={setLibrarySection}
            placementLabel={placementLabel}
            onSaveCopy={entry => {
              const err = submitWithUndo({
                type: 'save_part_types',
                label: 'Save library copy',
                types: [{ typeId: entry.typeId, definition: entry.definition }],
              }, 'Save library copy')
              if (!err) toast.success('Saved to project parts')
              return err
            }}
            entries={catalog}
            selectedId={placeType?.typeId ?? null}
            title={openTitle}
            canEdit={canEdit}
            usePlan={placementInPlan}
            firm={firmLibrary.status}
            retry={() => void firmLibrary.retry()}
            onClose={() => setLibraryOpen(false)}
            onNew={() => setPartEditor({ definition: null })}
            onOpenSketch={(definition, sketchAction) => setPartEditor({ definition, freshCopy: true, sketchAction })}
            onEdit={editCatalogPart}
            onPlace={entry => {
              if (viewerError && placementTarget?.item?.kind === 'model') {
                toast.error('Create a floor plan or retry the 3D view before placing a part.')
                return
              }
              openPlacementTarget()
              chooseTool('place')
              pickPart(entry)
              setLibraryOpen(false)
            }}
          >
            {librarySection !== 'parts' && model && (() => {
              const selectedSingle = selection?.kind === 'authored' ? selection.element : null
              const selectedPart = selectedSingle?.kind === 'part' ? selectedSingle : null
              const selectedPartTypeEl = selectedPart ? model.elements[selectedPart.typeId] : null
              const selectedPartType = selectedPartTypeEl?.kind === 'part_type' ? selectedPartTypeEl : null
              const layerHostKinds = new Set(['wall', 'slab', 'ceiling', 'roof', 'floor'])
              const hasLayerHost = selectedIds.some((id) => {
                const el = model.elements[id]
                return el !== undefined && layerHostKinds.has(el.kind)
              })
              return (
                <AssetLibraryPanel
                  activeTab={librarySection}
                  onTabChange={setLibrarySection}
                  integrated
                  className="p-3"
                  hasSelectedPart={selectedPartType !== null}
                  selectedPartLabel={selectedPartType ? selectedPartType.definition.typeName : null}
                  hasSelectedElement={selectedIds.length > 0}
                  selectedElementLabel={selectedSingle ? `${selectedSingle.kind} ${selectedSingle.id}` : selectedIds.length > 0 ? `${selectedIds.length} elements` : null}
                  hasSelectedLayerHost={hasLayerHost}
                  disabledReason={!canEdit ? (blockedReason ?? 'Read-only view') : null}
                  onApplyMaterial={(material) => {
                    if (!canEdit || selectedIds.length === 0 || !model) return
                    const label = `Apply material ${material.name}`
                    // A library material is copied into the model first (a project material naming the library item),
                    // so every client, the renderer and the energy model read the same definition.
                    const plan = applyLibraryMaterialCommand(model.elements, material, selectedIds, { label })
                    if (!plan) {
                      toast.error(`${material.name} can't be used: it has no name or colour.`)
                      return
                    }
                    const err = submitWithUndo(plan.command, label)
                    if (err) toast.error(err)
                    else toast.success(plan.copied ? `Applied ${material.name} (saved in this model as ${plan.materialId}).` : `Applied ${material.name}.`)
                  }}
                  onApplyLayerSet={(layerSet) => {
                    if (!canEdit || selectedIds.length === 0) return
                    const label = `Apply assembly ${layerSet.name}`
                    const err = submitWithUndo({ type: 'set_element_values', elementIds: [...selectedIds], values: { 'material.layer_set': layerSet.id } }, label)
                    if (err) toast.error(err)
                    else toast.success(`Applied ${layerSet.name}.`)
                  }}
                  onAttachVisualAsset={(asset) => {
                    if (!canEdit || !selectedPartType) return
                    const label = `Attach visual asset ${asset.name} to ${selectedPartType.definition.typeName}`
                    const err = submitWithUndo(
                      {
                        type: 'save_part_types',
                        label,
                        types: [
                          {
                            typeId: selectedPartType.id,
                            definition: {
                              ...selectedPartType.definition,
                              visualAsset: { format: asset.format ?? 'glb', uri: asset.uri },
                            },
                          },
                        ],
                      },
                      label,
                    )
                    if (err) toast.error(err)
                    else toast.success(`Attached ${asset.name} to ${selectedPartType.definition.typeName}.`)
                  }}
                  onScatterAsset={(asset) => {
                    if (!canEdit) return
                    const currentSite = site
                    const prevCtx = currentSite.visualContext ?? {}
                    const existingGroups = prevCtx.scatterGroups ?? []
                    const groupId = `scatter-${asset.id.replace(/[^a-zA-Z0-9_-]+/g, '-')}`
                    const ringRadiusMm = 18000
                    const count = 8
                    const instances = Array.from({ length: count }, (_, idx) => {
                      const angle = (idx / count) * Math.PI * 2 + 0.35
                      return {
                        x: Math.round(Math.cos(angle) * ringRadiusMm),
                        y: Math.round(Math.sin(angle) * ringRadiusMm),
                        rotationDeg: Math.round((idx * 47) % 360),
                        scale: Number((0.9 + (idx % 3) * 0.12).toFixed(2)),
                      }
                    })
                    const nextGroups = [
                      ...existingGroups.filter((g) => g.id !== groupId),
                      { id: groupId, assetId: asset.id, label: asset.name, instances },
                    ]
                    const err = submitWithUndo(
                      {
                        type: 'set_site_visual_context',
                        scatterGroups: nextGroups.map((g) => ({
                          ...g,
                          instances: [...g.instances],
                        })),
                      },
                      `Scatter ${asset.name} on site`,
                    )
                    if (err) toast.error(err)
                    else toast.success(`Scattered ${count} instances of ${asset.name} on site.`)
                  }}
                />
              )
            })()}
          </PartLibrary>
        )}
        <div className={libraryOpen ? 'hidden' : 'contents'} inert={libraryOpen}>
        <SurfaceRail {...rail} />

        <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative min-w-0 flex-1 bg-muted/40">
          <div
            ref={canvasRef}
            data-testid="building-model-canvas"
            style={pinnedComparison && reviewDrawer === 'branch_diff' && live3dOpen
              ? { right: besidePropertiesRight(propertiesOpen, propertiesWidth) } : undefined}
            data-camera={cameraStill ? 'still' : 'moving'}
            className={showDrawing ? 'hidden' : 'absolute inset-0 touch-none'}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerLeave={onPointerLeave}
            onPointerUp={(e) => {
              onPointerUp(e)
              finishDrag(true)
            }}
            onPointerCancel={cancelGesture}
            onLostPointerCapture={() => {
              if (arbiter.editing()) cancelGesture()
            }}
            onPointerDownCapture={(e) => {
              if (panButtonOf(e.nativeEvent) === null) chordPressRef.current = false
              if (e.button === 2) rightDownAt.current = { x: e.clientX, y: e.clientY, scope: menuScope }
            }}
            onPointerMoveCapture={(e) => {
              // Left + right held together pans (the camera does it); whatever the left press started gives way, nothing is selected or moved.
              if (chordPressRef.current || panButtonOf(e.nativeEvent) !== 'chord') return
              chordPressRef.current = true
              rightDownAt.current = null
              cancelGesture()
            }}
            onPointerUpCapture={(e) => {
              if (e.button !== 2) return
              const from = rightDownAt.current
              rightDownAt.current = null
              // A right-drag or a chord pans; only a right-click opens the menu.
              if (chordPressRef.current || from?.scope !== menuScope || Math.hypot(e.clientX - from.x, e.clientY - from.y) >= 4 || !menuSurface) return
              const rect = e.currentTarget.getBoundingClientRect()
              const at = { x: e.clientX - rect.left, y: e.clientY - rect.top, scope: menuScope }
              if (selection) setContextMenu(at)
              else void sessionRef.current?.selectAt(e.clientX, e.clientY).then((hit) => {
                if (hit !== undefined) setContextMenu(at)
              })
            }}
            onWheelCapture={(e) => {
              // Right-button + scroll adjusts walk speed while walking: release must not open the right-click menu.
              if (rightDownAt.current && (e.buttons & BUTTONS_RIGHT) !== 0 && sessionRef.current?.viewer?.walking()) {
                rightDownAt.current = null
              }
            }}
            onContextMenu={(e) => e.preventDefault()}
            onDoubleClick={(e) => void orbitClicks.doubleClicked(sessionRef.current?.viewer, e.clientX, e.clientY, { tool, planOpen })}
            aria-label="3D model view. Drag to orbit; scroll or pinch to zoom toward the pointer, which then becomes the point the view orbits around. Click a spot to orbit around it; double-click empty space to go back to the middle of the model. Drag a branch takeoff to slide it, or a selection to move it."
            role="application"
            data-tool={tool}
            data-plan-up={planUpDeg}
          />
          {viewer && openView && !showDrawing && !drawingSection && openView.viewType !== 'detail' && openView.viewType !== 'three_d' && openView.props?.cropView !== false && openView.props?.showCropBox !== false && (
            <CropBoxOverlay
              key={openView.id}
              viewer={viewer}
              view={openView}
              crop={{ min: openView.cropMin, max: openView.cropMax }}
              elevationMm={openFloorMm}
              canEdit={canEdit}
              blockedReason={blockedReason}
              submit={submitWithUndo}
            />
          )}
          {viewer && model && crop3d.active && crop3d.box && crop3d.shown && !showDrawing && (
            <CropBox3dOverlay
              viewer={viewer}
              model={model}
              box={crop3d.box}
              cropOn={crop3d.on}
              extent={sceneExtent}
              canEdit
              blockedReason={blockedReason}
              onCommit={crop3d.setBox}
            />
          )}
          <SelectionContextMenu
            at={contextMenu?.scope === menuScope ? contextMenu : null}
            onClose={() => setContextMenu(null)}
            selectionLabel={selection?.kind === 'authored' && selectionModel ? describeElement(selectionModel, selection.element) : selection?.kind === 'group' ? `${selection.ids.length} selected` : selection?.kind === 'reference' ? selection.referenceLabel : null}
            blocked={crop3d.selectionBlocked ?? (canEdit ? null : blockedReason)}
            onCrop={menuSurface === '3d' ? () => void crop3d.toSelection() : undefined}
            onNewView={menuSurface === '3d' ? () => void crop3d.newViewOfSelection() : undefined}
            visibility={(() => {
              if (selection?.kind === 'reference') return linkedPickVisibility(selection, linkedDisplay, () => void sessionRef.current?.clearSelection(), (message) => toast.info(message))
              const authoredIds =
                selection?.kind === 'authored'
                  ? [selection.element.id]
                  : selection?.kind === 'group'
                    ? selection.ids
                    : []
              const primaryEl =
                selection?.kind === 'authored'
                  ? selection.element
                  : selection?.kind === 'group' && selectionModel && selection.ids[0]
                    ? (selectionModel.elements[selection.ids[0]] ?? null)
                    : null
              const hideBlocked = authoredIds.length === 0 ? 'Select a model element to hide it.' : openView && !canEdit ? blockedReason : null
              const viewLike = openView ?? { props: freeCategoryProps }
              const catInfo = primaryEl && selectionModel ? resolve3dCategoryTarget(selectionModel, viewLike, primaryEl) : null
              const hideElementRun = () => {
                if (authoredIds.length === 0) return
                const existing = viewLike.props?.hiddenElementIds ?? []
                const next = [...existing]
                for (const id of authoredIds) if (!next.includes(id)) next.push(id)
                if (openView) {
                  const refusal = submitWithUndo({ type: 'set_view_properties', viewId: openView.id, props: { hiddenElementIds: next } }, `hide ${authoredIds.length === 1 ? 'element' : `${authoredIds.length} elements`} in ${openView.name}`)
                  if (refusal) {
                    toast.error(refusal)
                    return
                  }
                } else {
                  setFreeCategoryProps((prev) => ({ ...prev, hiddenElementIds: next }))
                }
                void sessionRef.current?.clearSelection()
                toast.info(authoredIds.length === 1 ? 'Hidden in this view.' : `Hidden ${authoredIds.length} elements in this view.`)
              }
              const hideCategoryRun = () => {
                if (!catInfo) return
                if (openView) {
                  const refusal = submitWithUndo({ type: 'set_view_properties', viewId: openView.id, props: catInfo.patch }, `hide ${catInfo.label} in ${openView.name}`)
                  if (refusal) {
                    toast.error(refusal)
                    return
                  }
                } else {
                  setFreeCategoryProps((prev) => ({
                    ...prev,
                    ...(catInfo.patch.hiddenCategories ? { hiddenCategories: catInfo.patch.hiddenCategories } : {}),
                    ...(catInfo.patch.categoryOverrides ? { categoryOverrides: { ...(prev.categoryOverrides ?? {}), ...catInfo.patch.categoryOverrides } } : {}),
                  }))
                }
                void sessionRef.current?.clearSelection()
                toast.info(`Hidden category "${catInfo.label}" in this view.`)
              }
              return {
                hideElement: {
                  label: authoredIds.length > 1 ? `Hide ${authoredIds.length} elements in this view` : 'Hide in this view',
                  blocked: hideBlocked,
                  run: hideElementRun,
                },
                hideCategory: {
                  label: catInfo ? `Hide category (${catInfo.label}) in this view` : 'Hide category in this view',
                  blocked: hideBlocked ?? (!catInfo ? 'Select a model element to hide its category.' : null),
                  run: hideCategoryRun,
                },
              }
            })()}
            pin={(() => {
              const authoredIds =
                selection?.kind === 'authored'
                  ? [selection.element.id]
                  : selection?.kind === 'group'
                    ? selection.ids
                    : []
              const pinBlocked = authoredIds.length === 0 ? 'Select a model element to pin or unpin it.' : !canEdit ? blockedReason : null
              const plan = selectionModel ? resolve3dPinCommands(selectionModel, authoredIds) : { pinned: false, nextLocked: true, commands: [], label: 'Pin / Lock' }
              return {
                pinned: plan.pinned,
                label: plan.label,
                blocked: pinBlocked,
                run: () => {
                  if (!selectionModel || authoredIds.length === 0) return
                  const actionLabel = plan.nextLocked ? 'Pin selection' : 'Unpin selection'
                  for (const cmd of plan.commands) {
                    const refusal = submitWithUndo(cmd, actionLabel)
                    if (refusal) {
                      toast.error(refusal)
                      return
                    }
                  }
                },
              }
            })()}
            editDefinition={selection?.kind === 'authored' && selection.element.kind === 'part' ? { blocked: editPartBlocked, run: editSelectedPart } : null}
            copy={{ blocked: copyBlocked, run: copyParts }}
            paste={{ blocked: pasteBlocked(partClip, editBlocked), run: pasteParts }}
          />
          {planOpen && viewer && openView && (
            <SectionCutOverlay
              key={verticalViewTool ?? 'marks'}
              viewer={viewer}
              elevationMm={openFloorMm + (openView.props?.cutHeightMm ?? 1219.2)}
              drawing={drawingSection}
              kind={verticalViewTool ?? 'section'}
              sections={sectionsOnPlan}
              suggestedName={verticalViewTool === 'elevation' ? nextElevationName(index?.views ?? []) : nextSectionName(index?.views ?? [])}
              onOpenSection={(id) => openItem({ kind: 'view', id })}
              onCreate={createSection}
              onCancel={() => setVerticalViewTool(null)}
              onFarClip={canEdit ? (viewId, depthMm) => submitWithUndo({ type: 'set_view_crop', viewId, farClipMm: depthMm }, 'change how far the view sees') : undefined}
            />
          )}
          {viewer && model && !showDrawing && (showOrigin || pickingNorth) && (
            <ModelFromStore store={modelStore}>
              {(originModel) =>
                originModel && (
            <OriginOverlay
              viewer={viewer}
              model={originModel}
              site={site}
              which={originPoint}
              editing={movingOrigin && canEdit}
              toolArmed={tool !== 'select'}
              editBlocked={editBlocked}
              mode={originMode}
              onModeChange={setOriginMode}
              pickingNorth={pickingNorth}
              onCommit={submitWithUndo}
              onStartMove={startOriginMove}
              onOpenDialog={() => setCoordinatesOpen(tabForPoint(originPoint))}
              onHide={() => {
                setShowOrigin(false)
                setMovingOrigin(false)
              }}
              onSetTrueNorth={() => setCoordinatesOpen('north')}
              onExit={() => {
                setMovingOrigin(false)
                setPickingNorth(false)
              }}
              onHint={setToolHint}
            />
                )
              }
            </ModelFromStore>
          )}
          {frame && !showDrawing && (
            <ModelFromStore store={modelStore}>
              {(shown) => shown && <ConstructionPlaybackBar model={shown} date={frame.date} followPhase={frame.followPhase} rightInset={besidePropertiesRight(propertiesOpen, propertiesWidth)}
                onDate={(date) => setPlayback({ ...frame, date })} onFollowPhase={(followPhase) => setPlayback({ ...frame, followPhase })} onClose={() => setPlayback(null)} />}
            </ModelFromStore>
          )}
          {pickingNorth && !showDrawing && (
            <div className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2 rounded-md border bg-background/95 p-1.5 shadow-sm" data-testid="true-north-bar">
              <span className="px-1 text-xs text-muted-foreground">Set true north: click a point, then a second point toward true north.</span>
              <Button size="sm" variant="outline" onClick={() => setPickingNorth(false)}>
                Cancel (Esc)
              </Button>
            </div>
          )}
          {workingAngle.overlay}
          {coordinatesOpen && (
            <CoordinatesDialog
              site={site}
              initialTab={coordinatesOpen}
              initialMode={originMode}
              editBlocked={editBlocked}
              view={openView ? { id: openView.id, name: openView.name, isPlan: openView.viewType === 'floor_plan' || openView.viewType === 'ceiling_plan', orientation: openView.props?.orientation ?? 'plan_north', ownWorkingAngleDeg: openView.props?.workingAngleDeg } : null}
              onCancel={() => setCoordinatesOpen(null)}
              onSubmit={submitWithUndo}
              onPickTrueNorth={() => {
                setCoordinatesOpen(null)
                setPickingNorth(true)
              }}
              onPickWorkingAngle={() => {
                setCoordinatesOpen(null)
                if (showDrawing && !openSheetModelView()) setViewDisplay('model')
                workingAngle.startPick(openView && openView.props?.workingAngleDeg !== undefined ? { kind: 'view', viewId: openView.id, viewName: openView.name } : { kind: 'model' })
              }}
              onPointChange={(point) => {
                setOriginPoint(point)
                setShowOrigin(true)
              }}
            />
          )}
          {viewer && !showDrawing && !scheduleGridOpen && !planOpen && open.kind !== 'hub' && !(open.kind === 'model' && open.mode === 'plan') && !loadError && (
            <OrientationControls
              trueNorthDeg={site.trueNorthDeg}
              viewer={viewer}
              rightInset={propertiesOpen ? propertiesWidth : 0}
              canCreateViews={canEdit}
              blockedReason={blockedReason}
              onCreatePlan={() => setRequest({ kind: 'new_view', viewType: 'floor_plan' })}
              onCreateElevation={(side) => void createElevation(side)}
              projection={projection}
              onProjectionChange={changeProjection}
              saved3dViews={saved3dViews}
              onOpen3dView={(id) => openItem({ kind: 'view', id })}
              walkDropActive={walkDropMode}
              onWalkToggle={handleWalkToggle}
            />
          )}
          {walkDropMode && viewer && live3dOpen && (
            <>
              <div
                className="absolute inset-0 z-20 cursor-crosshair"
                data-testid="walk-drop-capture"
                onPointerMove={(e) => {
                  const pt = viewer.pickWalkDropPoint?.(e.clientX, e.clientY) ?? null
                  viewer.setWalkDropPreview?.(pt)
                }}
                onPointerLeave={() => viewer.setWalkDropPreview?.(null)}
                onClick={(e) => {
                  e.stopPropagation()
                  const pt = viewer.pickWalkDropPoint?.(e.clientX, e.clientY) ?? null
                  if (pt) {
                    setWalkDropMode(false)
                    viewer.dropIntoGameWalk?.(pt)
                  }
                }}
              />
              <div
                className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center"
                data-testid="walk-drop-hud"
              >
                <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-full border bg-background/95 px-3 py-1.5 text-xs shadow-md backdrop-blur">
                  <span className="font-medium">Click any floor or room to walk from there</span>
                  <Button
                    size="sm"
                    variant="default"
                    className="h-6 px-2.5 text-xs"
                    onClick={dropAtGroundFloor}
                    data-testid="walk-drop-ground-floor"
                  >
                    Drop at Ground Floor
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs"
                    onClick={() => setWalkDropMode(false)}
                  >
                    Cancel (Esc)
                  </Button>
                </div>
              </div>
            </>
          )}
          {redlineReview && live3dOpen && (
            <ModelFromStore store={modelStore}>
              {(shown) => (
                <RedlineReview3D
                  model={shown === sessionRef.current?.confirmedModel() ? shown : null}
                  request={redlineReview}
                  viewer={viewer}
                  channel={syncChannel}
                  onBack={() => openItem({ kind: 'sheet', id: redlineReview.sheetId }, 'drawing', false)}
                />
              )}
            </ModelFromStore>
          )}
          {focusIsolation && live3dOpen && (
            <div
              className="pointer-events-none absolute inset-x-3 top-3 z-20 flex justify-center"
              data-testid="focus-isolation-hud"
            >
              <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-full border bg-background/95 px-3 py-1.5 text-xs shadow-md backdrop-blur">
                <Focus className="size-3.5 text-primary" aria-hidden />
                <span className="font-medium">
                  X-Ray Focus: {focusIsolation.ids.length} element{focusIsolation.ids.length === 1 ? '' : 's'}
                </span>
                <span className="max-w-xs truncate text-muted-foreground">({focusIsolation.label})</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => {
                    const v = viewer ?? sessionRef.current?.viewer
                    if (v) void v.frameElements(focusIsolation.ids, true)
                  }}
                >
                  Reframe
                </Button>
                {focusIsolation.returnTo && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-xs"
                    onClick={() => {
                      const back = focusIsolation.returnTo!
                      setFocusIsolation(null)
                      if (back.kind === 'hub') {
                        setHubFocusRecordId(back.recordId ?? null)
                        openItem({ kind: 'hub', section: back.section })
                      } else {
                        openItem({ kind: 'sheet', id: back.sheetId }, 'drawing')
                      }
                    }}
                  >
                    <ArrowLeft className="size-3" data-icon="inline-start" />
                    {focusIsolation.returnTo.kind !== 'hub' ? 'Back to Sheet'
                      : focusIsolation.returnTo.section === 'pull-requests' ? 'Back to pull request' : 'Back to Hub'}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-6 px-2 text-xs"
                  onClick={() => setFocusIsolation(null)}
                  data-testid="exit-focus-isolation"
                >
                  <X className="size-3" data-icon="inline-start" />
                  Exit focus
                </Button>
              </div>
            </div>
          )}
          {showDrawing && open.kind === 'sheet' && openSheet && (
            <ModelFromStore store={modelStore}>
              {(shownModel) => {
                if (!shownModel) return null
                return (
                  <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-col items-center gap-1.5">
                    <div className="pointer-events-auto max-w-xl">
                      <SheetCodeChangeBanner projectId={projectId} modelId={mainModelId(config?.authority?.modelId ?? shownModel.modelId)} model={shownModel} sheet={openSheet} viewerId={userId} onRecheck={() => setHistoryDialog('responsibilities')} />
                    </div>
                  </div>
                )
              }}
            </ModelFromStore>
          )}
          {showDrawing && openView?.viewType === 'schedule' && (
            <div className="pointer-events-none absolute top-3 right-3 z-20 flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                className="pointer-events-auto shadow-sm"
                onClick={() => chooseDisplay('model')}
                data-testid="schedule-interactive-toggle"
              >
                <TableProperties data-icon="inline-start" />
                Interactive schedule
              </Button>
            </div>
          )}
          {showDrawing && model && (open.kind === 'sheet' || openView) && (
            <ModelFromStore store={modelStore}>
              {(shownModel) =>
                shownModel && (
            <div className="absolute inset-0">
              <DrawingCanvas
                onCreateSimilar={(id) => runCreateSimilar({ selected: shownModel.elements[id] ?? null, routeLike, placeLike: placeLikePart, onHint: setToolHint })}
                onAutoMarkTagSimilarChange={(fn) => { autoMarkTagSimilarRef.current = fn }}
                key={open.kind === 'sheet' ? open.id : openView?.id}
                target={open.kind === 'sheet' ? { kind: 'sheet', sheetId: open.id } : { kind: 'detail', viewId: openView?.id ?? '' }}
                model={shownModel}
                modelCoverage={syncChannel && syncChannel.currentInterest() === undefined ? 'whole-model' : 'visible-slice'}
                privatePartPositionPreview={drawingPositionPreview ?? undefined}
                historyChannel={syncChannel}
                onCompareRedline3D={(request) => {
                  openItem({ kind: 'model', mode: '3d' }, 'model', false)
                  chooseTool('select')
                  setRedlineReview(request)
                }}
                sheetTitle={sheetTitle}
                canEdit={canEdit}
                blockedReason={blockedReason}
                submit={submitWithUndo}
                onOpenView={(id) => {
                  const clickedView = index?.views.find((v) => v.id === id)
                  const from = openSheet?.id ?? null
                  // Double-clicking any schedule viewport or live schedule table on a sheet always opens its interactive spreadsheet grid (not Print Preview).
                  openItem({ kind: 'view', id }, clickedView?.viewType === 'schedule' ? 'model' : undefined)
                  setReturnSheet(from)
                }}
                onOpenSheet={(sheetId) => openItem({ kind: 'sheet', id: sheetId })}
                onEditSheet={openSheet ? () => setRequest({ kind: 'edit_sheet', sheet: openSheet }) : undefined}
                tool={drawingTool}
                onToolChange={setDrawingTool}
                onToolsAvailable={setDrawingTools}
                draft={draft}
                people={people}
                selfActorId={userId}
                onActivity={publishActivity}
                backgrounds={backgrounds}
                printBackgrounds={printBackgrounds}
                backgroundNotice={openSheet ? sheetBackgroundNotice(drawingViews, backgroundStates) : undefined}
                printedPreview
                sheetImages={sheetImages}
                pdfProject={{ projectId, files: host.data.drawingFiles }}
                focusItem={placedFigure}
                modelEdit={modelEdit}
                placing={drawingPlacing}
                onPlaced={() => {
                  // A new part stays armed for the next click; a part from the list is placed once.
                  if (!placingNewOnDrawing) stopPlannedPlacing(plannedPlacing ? `Placed ${plannedPlacing.label} on ${placeSurface.label}. Undo takes it back.` : null)
                }}
                onPlacingCancel={() => {
                  if (placingNewOnDrawing) chooseTool('select')
                  else stopPlannedPlacing(plannedPlacing ? `Stopped placing ${plannedPlacing.label}; nothing changed.` : null)
                }}
                spaces={{ projectId, mode: spacesTool.mode, drawerOpen: spacesOpen, onDrawn: spacesTool.onDrawn, onCancel: spacesTool.stop, onSeparatorLine: spacesTool.onSeparatorLine }}
                ceilings={ceilingTool.canvas}
                questions={{ onOpen: openQuestion, focusedQuestionId: questionFocus?.questionId ?? null }}
                blockFreshness={openSheet ? (itemId) => <SheetFreshness projectId={projectId} modelId={mainModelId(config?.authority?.modelId ?? shownModel.modelId)} sheetNumber={openSheet.number} revision={shownModel.revision} blockId={itemId} /> : undefined}
                linkedRecords={openSheet && (
                  <SheetLinkedRecords
                    model={shownModel}
                    sheetId={openSheet.id}
                    onOpen={(section, id) => {
                      setHubFocusRecordId(id)
                      openItem({ kind: 'hub', section })
                    }}
                    onFocus={(ids) => focusElementsIn3d(ids, `Sheet ${openSheet.number} linked items`, { kind: 'sheet', sheetId: openSheet.id })}
                  />
                )}
                onActiveViewChange={setSheetModelView}
                onPlanPointer={setSheetPlanPointer}
                suppressHint={Boolean(toolHint || dragHint || blocker)}
                scalarHeatmap={activeScalarHeatmap}
                onOpenTagStyles={(styleId, sampleElementId) => setTagStylesOpen({ styleId, sampleElementId })}
                viewportProperties={(viewId) => {
                  const liveEl = shownModel.elements[viewId]
                  const view = liveEl?.kind === 'view' && !liveEl.deleted ? liveEl : (index?.views.find((v) => v.id === viewId) ?? null)
                  if (!view) return null
                  const extra = workflows.viewProperties(view)
                  // When the viewport is already open for on-sheet editing (`sheetModelView === viewId`), `viewProperties` below renders full ViewProperties.
                  if (sheetModelView === viewId) return extra
                  const vpLevelId = viewModelLevel(shownModel, view.props?.level, view.props?.levelElevationMm)?.id ?? null
                  return (
                    <>
                      <ViewProperties
                        units={unitSystem}
                        view={view}
                        canEdit={canEdit}
                        blockedReason={blockedReason}
                        submit={submitWithUndo}
                        references={currentReferences.map((r) => ({ id: r.id, label: r.label, discipline: r.discipline }))}
                        display="drawing"
                        onDisplay={() => {}}
                        onRename={() => setRequest({ kind: 'rename_view', view })}
                        background={backgroundStates[view.id]}
                        hostLevelId={vpLevelId}
                        levelName={canonicalViewLevel(shownModel, view.props?.level) ?? null}
                        phaseFields={viewPhaseFields(view)}
                        onOpenTextStyles={() => setTextStylesOpen(true)}
                        elements={shownModel.elements}
                        onSelectElement={(id) => modelEdit?.select(id)}
                        schedule={extra}
                        diagram={
                          view.props?.diagram ? (
                            <DiagramProperties
                              model={shownModel}
                              view={view}
                              selectedIds={selectedIds}
                              canEdit={canEdit}
                              blockedReason={blockedReason}
                              submit={submitWithUndo}
                              onSelect={(id) => modelEdit?.select(id)}
                            />
                          ) : undefined
                        }
                      />
                    </>
                  )
                }}
                propertiesShortcut={sidebarShortcuts?.right}
                viewProperties={(() => {
                  const inspectedView = resolveActiveInspectedView(openView, openSheet, sheetModelView, index?.views ?? [], shownModel.elements)
                  if (!inspectedView) return undefined
                  const inspectedLevelId = viewModelLevel(shownModel, inspectedView.props?.level, inspectedView.props?.levelElevationMm)?.id ?? viewLevelId
                  return (
                    <ViewProperties
                      units={unitSystem}
                      view={inspectedView}
                      canEdit={canEdit}
                      blockedReason={blockedReason}
                      submit={submitWithUndo}
                      references={currentReferences.map((r) => ({ id: r.id, label: r.label, discipline: r.discipline }))}
                      display={openView ? viewDisplay : 'drawing'}
                      onDisplay={openView ? chooseDisplay : () => {}}
                      onRename={() => setRequest({ kind: 'rename_view', view: inspectedView })}
                      background={backgroundStates[inspectedView.id]}
                      hostLevelId={inspectedLevelId}
                      levelName={canonicalViewLevel(shownModel, inspectedView.props?.level) ?? null}
                      phaseFields={viewPhaseFields(inspectedView)}
                      onOpenTextStyles={() => setTextStylesOpen(true)}
                      elements={shownModel.elements}
                      onSelectElement={(id) => modelEdit?.select(id)}
                      schedule={workflows.viewProperties(inspectedView)}
                      diagram={
                        inspectedView.props?.diagram ? (
                          <DiagramProperties
                            model={shownModel}
                            view={inspectedView}
                            selectedIds={selectedIds}
                            canEdit={canEdit}
                            blockedReason={blockedReason}
                            submit={submitWithUndo}
                            onSelect={(id) => modelEdit?.select(id)}
                          />
                        ) : undefined
                      }
                    />
                  )
                })()}
              />
            </div>
                )
              }
            </ModelFromStore>
          )}
          {open.kind === 'hub' && (
            <div className="absolute inset-0 z-10 overflow-hidden bg-background" onKeyDown={(e) => e.stopPropagation()} data-testid="project-hub-pane">
              <ModelFromStore store={modelStore}>
                {(hubModel) => (
                  <ProjectHubSurface
                    key={open.section === 'pull-requests' ? pullNavigation : 'hub'}
                    projectId={projectId}
                    projectName={projectName ?? 'Building Model'}
                    model={hubModel}
                    section={open.section}
                    onSectionChange={(section) => {
                      setHubFocusRecordId(null)
                      openItem({ kind: 'hub', section })
                    }}
                    canEdit={canEdit}
                    blockedReason={blockedReason}
                    submit={submitWithUndo}
                    selectedIds={selectedIds}
                    focusRecordId={hubFocusRecordId}
                    onShowInModel={(ids, label, pullId) => {
                      if (pullId) setHubFocusRecordId(pullId)
                      focusElementsIn3d(ids, label, { kind: 'hub', section: open.section, recordId: pullId ?? hubFocusRecordId ?? undefined })
                    }}
                    onOpenSheet={(sheetId, pullId) => {
                      if (pullId) setHubFocusRecordId(pullId)
                      openItem({ kind: 'sheet', id: sheetId }, 'drawing')
                    }}
                    onOpenView={(viewId) => openItem({ kind: 'view', id: viewId }, 'model')}
                    onOpenDialog={(dialog) => {
                      if (dialog === 'phases') setOrganizationDialog('phases')
                      else if (dialog === 'filters') setOrganizationDialog('filters')
                      else if (dialog === 'groups') setOrganizationDialog('groups')
                      else if (dialog === 'codes') setOrganizationDialog('codes')
                      else if (dialog === 'versions') setHistoryDialog('versions')
                      else if (dialog === 'responsibilities') setHistoryDialog('responsibilities')
                      else if (dialog === 'change_orders') setHistoryDialog('change_orders')
                      else if (dialog === 'coordination') setCoordinationOpen(true)
                    }}
                    branchChannel={syncChannel}
                    connected={socketLive}
                    saving={save.pending > 0}
                    branches={knownBranches}
                    currentBranch={onBranch}
                    versions={(versionEntries ?? []).flatMap((e) =>
                      e.kind === 'saved'
                        ? [e.version]
                        : e.kind === 'issued'
                          ? [{
                              versionId: `issued:${e.set.issueId}`,
                              modelId: authorityModelId ?? hubModel?.modelId ?? 'main',
                              revision: e.set.modelRevision,
                              name: `Issued: ${e.set.name}`,
                              savedBy: e.set.issuedByName ?? 'Issued set',
                              savedAt: e.set.issuedAt,
                            }]
                          : [],
                    )}
                    onSaveVersion={versions.save}
                    onOpenBranch={(branch) => {
                      const targetId = branch ? branch.branchId : null
                      personChose(targetId)
                      openBranch(targetId)
                      openItem({ kind: 'model', mode: '3d' })
                    }}
                    requestMergePreview={requestMergePreview}
                    onOpenPullRequestBranch={(branchId, pullId) => {
                      personChose(branchId)
                      setHubFocusRecordId(pullId ?? null)
                      openBranch(branchId)
                    }}
                    onComparePullRequest={(comparison) => {
                      setHubFocusRecordId(comparison.id)
                      setPinnedComparison(comparison)
                      setCompareBranchSeed(comparison.branchId)
                      openItem({ kind: 'model', mode: '3d' })
                      setReviewDrawer('branch_diff')
                      setReviewRailExpandNonce((n) => n + 1)
                    }}
                    onMergePullRequest={async (proposalId) => {
                      if (mergeBlocked) throw new Error(mergeBlocked)
                      if (!host.data.responsibilities) throw new Error('Merge review is unavailable for this model.')
                      const result = await requestMergeApply(proposalId)
                      if (result.landed.length) {
                        try {
                          await recordLandedFrom(host.data.responsibilities, projectId, proposalId, result)
                        } catch {
                          throw new Error('The target changed. Reopen it to confirm the saved merge before trying again.')
                        }
                      }
                      if (!result.allLanded) throw new Error(mergeResultWords({
                        landed: result.landed.map(p => disciplineLabel(p.discipline)),
                        waiting: result.waiting.map(p => ({ part: p.discipline && disciplineLabel(p.discipline), words: p.words })),
                      }))
                    }}
                    onCompareBranch={(branchId) => {
                      setPinnedComparison(null)
                      setCompareBranchSeed(branchId)
                      openItem({ kind: 'model', mode: '3d' })
                      setReviewDrawer('branch_diff')
                      setReviewRailExpandNonce((n) => n + 1)
                    }}
                    onProposeMerge={() => mergeBlocked ? toast(mergeBlocked) : openMergeReview()}
                    onCreateBranchFrom={(revision) => {
                      // A graph node is a concrete snapshot even if nobody saved a named version.
                      setStartFrom({ key: `history:${revision}`, nonce: Date.now() })
                    }}
                  />
                )}
              </ModelFromStore>
            </div>
          )}
          {scheduleGridOpen && openView && (
            // Keys typed in the grid stay in the grid: the model's shortcuts (undo, delete, tools) must not also fire.
            <div className="absolute inset-y-0 left-0 bg-background" style={{ right: besidePropertiesRight(propertiesOpen, propertiesWidth) }} onKeyDown={(e) => e.stopPropagation()} data-testid="model-schedule-pane">
              <ModelFromStore store={modelStore}>
                {(scheduleModel) => (
              <ModelSchedulePane
                projectId={projectId}
                session={live}
                branchChannel={syncChannel}
                connected={connection === 'live' || connection === 'catching_up' || connection === 'degraded'}
                view={openView}
                actor={actor}
                model={scheduleModel}
                onShowInModel={(ids) => {
                  const session = sessionRef.current
                  const first = ids[0]
                  if (!session || !first) return
                  const now = currentModel()
                  const undrawn = now ? undrawnLoadHint(now, ids) : null
                  if (undrawn) {
                    toast.info(undrawn)
                    return
                  }
                  openItem({ kind: 'model', mode: '3d' })
                  void (ids.length === 1 ? session.selectElement(first) : session.selectGroup('box', ids, null)).catch((err: unknown) => console.error('[BuildingModelSurface] showing schedule rows in the model failed', { ids, err }))
                }}
                onUndo={() => runUndo('undo')}
                onRedo={() => runUndo('redo')}
                submit={submitWithUndo}
                editBlocked={canEdit ? null : blockedReason}
                onOpenSheet={(sheetId) => openItem({ kind: 'sheet', id: sheetId })}
                formEditors={sharedValue<FormScheduleEditors>(workflows.shared, 'formScheduleEditors') ?? undefined}
                onOpenFormEditor={sharedValue<(kind: string, elementId: string) => boolean>(workflows.shared, 'openFormView') ?? undefined}
                onTogglePrintPreview={() => chooseDisplay('drawing')}
                backSheet={backSheet ? { number: backSheet.number, onBack: () => openItem({ kind: 'sheet', id: backSheet.id }) } : null}
              />
                )}
              </ModelFromStore>
            </div>
          )}
          {phase && !loadError && !showDrawing && !scheduleGridOpen && open.kind !== 'hub' && !(model !== null && loadingReferenceIds.size > 0) && (
            <div
              className={
                presentation === 'standalone'
                  ? 'pointer-events-none absolute inset-0 flex items-center justify-center bg-(--mutiny-canvas)'
                  : 'pointer-events-none absolute inset-0 flex items-center justify-center'
              }
            >
              <MutinySplash status={phase} className={presentation === 'standalone' ? undefined : 'rounded-md border bg-background/95 px-4 py-3 shadow-sm'} />
            </div>
          )}
          {loadingReferenceIds.size > 0 && !loadError && (
            <div
              className="pointer-events-none absolute bottom-3 right-3 z-20 flex items-center gap-2 rounded-full border border-(--mutiny-border) bg-background/95 px-3 py-1 text-xs text-muted-foreground shadow-sm backdrop-blur-sm"
              style={propertiesOpen ? { right: propertiesWidth + 16 } : undefined}
              role="status"
              aria-live="polite"
              data-testid="linked-model-loading-pill"
            >
              <Spinner className="size-3.5 shrink-0 text-(--mutiny-accent)" />
              <span>{loadingReferenceLabel ?? `Loading linked model${loadingReferenceIds.size === 1 ? '' : 's'}…`}</span>
            </div>
          )}
          {loadError && (
            <div className="absolute inset-x-4 top-4">
              <Alert variant="destructive">
                <AlertTitle>The model didn&apos;t open</AlertTitle>
                <AlertDescription>{loadError} Reload the page to try again; if it keeps happening, tell the software team.</AlertDescription>
              </Alert>
            </div>
          )}
          {!loadError && viewerError && !showDrawing && !scheduleGridOpen && (
            <div className="absolute inset-x-4 top-4 z-10 max-w-lg" data-testid="viewer-webgl-unavailable">
              <Alert>
                <AlertTitle>3D view temporarily unavailable (WebGL)</AlertTitle>
                <AlertDescription>
                  <p>{viewerError} 2D floor plans, sheets, one-line diagrams and schedules remain live in the left browser.</p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => {
                      const next = sessionRef.current?.retry3d() ?? null
                      if (next) setViewer(next)
                    }}
                  >
                    <RefreshCw data-icon="inline-start" />
                    Retry 3D view
                  </Button>
                </AlertDescription>
              </Alert>
            </div>
          )}
          {problem && status !== 'read_only' && status !== 'live' && !showDrawing && (
            <div className="absolute bottom-3 left-3 max-w-md" data-testid="building-model-connection-problem">
              <Alert variant={problem.kind === 'no_model' || problem.kind === 'loading' ? 'default' : 'destructive'}>
                <Wind />
                <AlertTitle>{problem.title}</AlertTitle>
                <AlertDescription>
                  <p>{problem.message}</p>
                  {problem.kind !== 'no_model' && problem.kind !== 'loading' && (
                    <Button size="sm" variant="outline" className="mt-2" onClick={() => sessionRef.current?.retry()}>
                      <RefreshCw data-icon="inline-start" />
                      Try again
                    </Button>
                  )}
                </AlertDescription>
              </Alert>
            </div>
          )}
          {status === 'read_only' && !phase && !showDrawing && (
            <div className="absolute bottom-14 left-3 max-w-sm">
              <Alert>
                <Wind />
                <AlertTitle>View only</AlertTitle>
                <AlertDescription>Live editing isn&apos;t connected for this project yet, so ductwork, views and sheets can&apos;t be changed here.</AlertDescription>
              </Alert>
            </div>
          )}
          {blocker && (
            <ToolReadinessNotice
              blocker={blocker}
              onCreateLevel={(name, elevationMm) => (sessionRef.current ? sessionRef.current.createLevel(name, elevationMm) : "Live editing isn't connected, so the level can't be saved.")}
              onOpenAddLevel={() => setLevelRequest('add')}
              onRetry={() => live?.retry()}
              onUseArchitectLevels={() => setLevelRequest('architect')}
            />
          )}
          {gameWalking && !showDrawing && !planOpen && (
            <div
              className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border bg-background/95 px-3.5 py-1.5 text-xs text-foreground shadow-md backdrop-blur-sm"
              data-testid="walk-controls-hud"
              style={propertiesOpen ? { marginLeft: -(propertiesWidth / 2) } : undefined}
            >
              <span className="font-semibold">WASD / Arrows</span> Move
              <span className="mx-2 text-muted-foreground">·</span>
              <span className="font-semibold">Click or Drag</span> Look
              <span className="mx-2 text-muted-foreground">·</span>
              <span className="font-semibold">Shift</span> Sprint
              <span className="mx-2 text-muted-foreground">·</span>
              <span className="font-semibold">C</span> Crouch
              <span className="mx-2 text-muted-foreground">·</span>
              <span className="font-semibold">Scroll</span> Speed
              <span className="mx-2 text-muted-foreground">·</span>
              <span className="font-semibold">Esc</span> Exit
            </div>
          )}
          {!gameWalking && toolHint && !dragHint && !blocker && (
            <ToolHintBar text={toolHint} tone={toolHint === refusal ? 'warning' : 'info'} style={propertiesOpen ? { right: propertiesWidth + 24 } : undefined} />
          )}
          {showDrawing && <TrackpadHint />}
          {viewer && !showDrawing && !scheduleGridOpen && <OrbitPointMarker viewer={viewer} enabled={!planOpen && !gameWalking} />}
          {viewer && !showDrawing && !scheduleGridOpen && !gameWalking && <ZoomThroughNotice viewer={viewer} />}
          {backSheet && !showDrawing && !drawingSection && !scheduleGridOpen && (
            <Button size="sm" variant="secondary" className="absolute left-3 top-3 shadow-sm" onClick={() => openItem({ kind: 'sheet', id: backSheet.id })} data-testid="back-to-sheet">
              <ArrowLeft data-icon="inline-start" />
              Back to {backSheet.number}
            </Button>
          )}
          {boxDrag && <BoxOverlay drag={boxDrag} />}
          {grabHandle && tool === 'select' && !showDrawing && <RunGrabHandle handle={grabHandle} />}
          {viewer && model && livePlanOpen && tool === 'select' && canEdit && (
            // The grip reads what a source already serves and has spare: the newest model, not the chrome's.
            <ModelFromStore store={modelStore}>{(live) => live && <LivePlanConnectGrip viewer={viewer} model={live} elementId={liveGripId} submit={submitWithUndo} hint={setToolHint} />}</ModelFromStore>
          )}
          {viewer && livePlanOpen && tool === 'route' && routeTickMarks && (
            <LivePlanRouteTicks viewer={viewer} ticks={routeTickMarks.ticks} pieces={routeTickMarks.pieces} />
          )}
          {(plusHandles.length > 0 || faceHandles.length > 0) && (
            <PlusHandles handles={plusHandles} onPick={pickPlus} faceHandles={faceHandles} view={plusHandlesViewFor(faceHandles)} onPickFace={pickFace} onCancel={() => void sessionRef.current?.clearSelection().catch((err) => console.error('[BuildingModelSurface] clearing the selection on Esc failed', err))} />
          )}
          {axisBadge && tool === 'route' && !showDrawing && (
            <div
              className="pointer-events-none absolute rounded-sm border bg-background/95 px-1.5 py-0.5 font-mono text-xs shadow-sm"
              style={{ left: axisBadge.x, top: axisBadge.y }}
              data-testid="route-axis-badge"
              aria-hidden
            >
              {axisBadge.text}
            </div>
          )}
          {dragHint && (
            <ToolHintBar
              text={dragHint}
              tone={dragHint.startsWith('Stopped:') ? 'warning' : 'info'}
              testId="building-model-drag-hint"
              style={propertiesOpen ? { right: propertiesWidth + 24 } : undefined}
            />
          )}
          {workflows.overlays}
          {/* Paint docked sheet comparisons above OrientationControls, Walk overlays and
              X-Ray Focus (orientation options use a separate z-70 portal outside this host),
              while keeping the docked ResizableSideRail (z-30, later in DOM order) above the
              comparison. */}
          <div
            ref={setSheetDiffHost}
            data-testid="sheet-diff-host"
            className="pointer-events-none absolute inset-0 z-30"
          />
          {propertiesOpen && (
            // Opaque over a drawing, schedule pane, or docked review drawer: what sits underneath must not show through.
            <ResizableSideRail
              ref={propertiesRef}
              side="right"
              surface={PROPERTIES_SURFACE}
              title={
                publishedReview ? (publishedReview.publicationPreview ? 'Publication preview' : 'Published comparison') : !redlineReview && reviewDrawer === 'branch_diff'
                  ? 'Compare branches'
                  : !redlineReview && reviewDrawer === 'proposals' && proposalQueue.available
                    ? 'Agent review queue'
                    : 'Properties'
              }
              defaultWidthPx={PROPERTIES_DEFAULT_WIDTH_PX}
              shortcut={sidebarShortcuts?.right}
              expandNonce={reviewRailExpandNonce}
              keepMounted
              onWidthChange={setPropertiesWidth}
              className={`absolute inset-y-0 right-0 z-30 border-l shadow-sm ${propertiesSurfaceClass(showDrawing, scheduleGridOpen || reviewRailActive)}`}
              bodyClassName="gap-3 p-3"
            >
              {publishedReview ? (
                <ModelFromStore store={modelStore}>
                  {(shown) => <PublishedModelReviewPanel
                    review={publishedReview} model={shown} connected={socketLive && !loadError && !problem}
                    branchId={pageBranch}
                    onClose={() => onClosePublishedReview?.()} onDetails={onPublishedReviewDetails} detailsLabel={publishedReviewDetailsLabel}
                    docked overlayHost={sheetDiffHost} rightInsetPx={besidePropertiesRight(propertiesOpen, propertiesWidth)}
                    viewer={live3dOpen && (!publicationPreview ||
                      (previewCanvas?.review === publicationPreview && previewCanvas.viewer === viewer)) ? viewer : null}
                    selectedIds={selectedIds}
                    onShowInModel={() => {
                      // Free-view display only: show the proposed phase and
                      // already-authorized affected groups, never edit a view.
                      const phases = new Set(publishedReview.comparison.changes.map(change =>
                        change.after.phaseCreated ?? shown?.elements[change.id]?.phaseCreated).filter((id): id is string => !!id))
                      const groups = publishedReview.comparison.changes.map(change => shown?.elements[change.id]?.groupId).filter((id): id is string => !!id)
                      setFreeDisplay(prev => ({ ...prev,
                        ...(phases.size === 1 ? { phaseId: [...phases][0] } : {}),
                        groupDisplay: { ...prev.groupDisplay, ...Object.fromEntries(groups.map(id => [id, 'show' as const])) },
                      }))
                      // The temporary review owns its overlays. Global X-Ray outlives the review.
                      setFocusIsolation(null)
                      openItem({ kind: 'model', mode: '3d' })
                    }}
                    onOpenSheet={(sheetId) => {
                      onClosePublishedReview?.()
                      openItem({ kind: 'sheet', id: sheetId }, 'drawing', false)
                    }}
                  />}
                </ModelFromStore>
              ) : !redlineReview && reviewDrawer === 'branch_diff' ? (
                <ModelFromStore store={modelStore}>
                  {(shown) => (
                    <>
                      {pinnedComparison && <Button variant="outline" size="sm" onClick={() => {
                        openPullRequest(pinnedComparison.id)
                      }}>Back to pull request</Button>}
                      <VisualBranchDiff
                        key={pinnedComparison?.id ?? 'manual'}
                        pinned={pinnedComparison}
                        docked
                        overlayHost={sheetDiffHost}
                        rightInsetPx={besidePropertiesRight(propertiesOpen, propertiesWidth)}
                        channel={syncChannel}
                        connected={socketLive}
                        model={shown}
                        currentBranch={onBranch}
                        branches={knownBranches}
                        initialCompareBranchId={compareBranchSeed}
                        viewer={viewer}
                        open
                        onOpenChange={(isOpen) => {
                          if (!isOpen) {
                            setReviewDrawer('none')
                            setPinnedComparison(null)
                            setCompareBranchSeed(null)
                          }
                        }}
                        onShowInModel={(ids, label) => {
                          openItem({ kind: 'model', mode: '3d' })
                          focusElementsIn3d(ids, label)
                        }}
                        onOpenSheet={(sheetId) => {
                          setReviewDrawer('none')
                          openItem({ kind: 'sheet', id: sheetId }, 'drawing', false)
                        }}
                      />
                    </>
                  )}
                </ModelFromStore>
              ) : !redlineReview && reviewDrawer === 'proposals' && proposalQueue.available ? (
                <ModelFromStore store={modelStore}>
                  {(shown) => (
                    <AgentProposalQueueDrawer
                      key={assistantScope}
                      docked
                      overlayHost={sheetDiffHost}
                      rightInsetPx={besidePropertiesRight(propertiesOpen, propertiesWidth)}
                      queue={proposalQueue}
                      model={shown}
                      viewer={viewer}
                      selectedIds={selectedIds}
                      open
                      onOpenChange={(isOpen) => {
                        if (!isOpen) setReviewDrawer('none')
                      }}
                      onShowInModel={(ids, label) => {
                        openItem({ kind: 'model', mode: '3d' })
                        focusElementsIn3d(ids, label)
                      }}
                      onOpenSheet={(sheetId) => {
                        setReviewDrawer('none')
                        openItem({ kind: 'sheet', id: sheetId }, 'drawing', false)
                      }}
                    />
                  )}
                </ModelFromStore>
              ) : (
                <>
                  {canShowRunMeasure && (runEndPins || (selection?.kind === 'authored' && selection.element.kind === 'run_segment')) && (
                <RunEndMeasurement
                  savedStore={measureStore}
                  selectedRunId={selection?.kind === 'authored' && selection.element.kind === 'run_segment' ? selection.element.id : null}
                  unready={connection !== 'live' ? 'Reconnect to the model server to confirm the saved revision.' : save.pending > 0 ? 'Wait for pending edits to finish.' : null}
                  pins={runEndPins}
                  onPins={setRunEndPins}
                />
              )}
              {selection ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Selection</span>
                    <Button variant="ghost" size="icon-sm" aria-label="Close properties" onClick={() => {
                      setRunEndPins(null)
                      void sessionRef.current?.clearSelection()
                    }}>
                      <X />
                    </Button>
                  </div>
                  {selectedIds.length > 0 && (
                    <>
                      <Button type="button" size="sm" variant="outline" disabled={assistantSelectionBlocked !== null} onClick={openAssistantSelection}>
                        Ask assistant about selection
                      </Button>
                      {assistantSelectionBlocked ? <p className="text-xs text-muted-foreground">{assistantSelectionBlocked}</p> : null}
                    </>
                  )}
                  <SelectionScheduleAction
                    store={modelStore}
                    selection={selection}
                    onOpen={(viewId) => {
                      openItem({ kind: 'view', id: viewId })
                      setViewDisplay('model')
                    }}
                  />
                  {selection.kind === 'group' ? (
                    <>
                      <GroupProperties
                        key={groupSelectionKeys(selection).properties}
                        scope={selection.scope}
                        count={selection.ids.length}
                        totals={groupTotals}
                        units={unitSystem}
                        canEdit={canEdit}
                        onMove={(delta, upMm) => {
                          // null is success; only a missing session is "not connected".
                          const session = sessionRef.current
                          return session ? session.moveGroupBy(selection.ids, delta, upMm) : "Live editing isn't connected."
                        }}
                        onResize={(size, transition) => {
                          const session = sessionRef.current
                          return session ? session.resizeGroup(selection.ids, size, transition) : "Live editing isn't connected."
                        }}
                        onDelete={() => requestGroupDelete(selection.ids)}
                      />
                      <ModelFromStore store={viewStore}>
                        {(shown) => shown && <StructuralMemberDesignSettings
                          model={shown}
                          selectedIds={selection.ids}
                          canEdit={canEdit}
                          onSubmit={(command, label) => {
                            const session = sessionRef.current
                            return session ? session.submitCommand(command, label) : "Live editing isn't connected."
                          }}
                        />}
                      </ModelFromStore>
                    </>
                  ) : (
                  <SelectionPanel
                    key={selection.kind === 'authored' && selection.element.kind === 'part'
                      ? `${travelViewOpen ? 'live-travel' : privatePositionTargetKey}:${selection.element.id}`
                      : undefined}
                    projectId={projectId}
                    backgrounds={backgrounds?.[openView?.id ?? sheetModelView ?? '']}
                    onPartPositionPreview={previewPositionForDrawing}
                    travelViewOpen={travelViewOpen}
                    equipmentParameters={equipmentLibrary.parameters}
                    selection={selection}
                    session={live}
                    viewStore={viewStore}
                    onResize={(id, w, h) => sessionRef.current?.resizeRun(id, w, h) ?? null}
                    canEdit={canEdit}
                    saveLabel={saveLabel}
                    saveMessage={save.message}
                    onDelete={requestDelete}
                    editTypeRequest={editTypeRequest}
                    onEditDefinition={editProjectPart}
                    onRouteLike={routeLike}
                    onOpenView={(id) => openItem({ kind: 'view', id })}
                  />
                  )}
                  {workflows.properties}
                  {openView?.props?.diagram && selection.kind === 'authored' && (
                    <ModelFromStore store={modelStore}>
                      {(shown) => shown && <DiagramProperties model={shown} view={openView} selectedIds={selectedIds} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onSelect={(id) => modelEdit?.select(id)} />}
                    </ModelFromStore>
                  )}
                  {(selection.kind === 'authored' || selection.kind === 'group') && (
                    <ModelFromStore store={modelStore}>
                      {(shown) =>
                        shown && (
                          <ElementOrganizationFields
                            key={selection.kind === 'authored' ? selection.element.id : groupSelectionKeys(selection).organization}
                            model={shown}
                            ids={selection.kind === 'authored' ? [selection.element.id] : selection.ids}
                            canEdit={canEdit}
                            blockedReason={blockedReason}
                            submit={submitWithUndo}
                          />
                        )
                      }
                    </ModelFromStore>
                  )}
                  {selection.kind === 'authored' && (
                    <ModelFromStore store={modelStore}>
                      {(shown) =>
                        shown && (
                          <DivergenceBadge
                            model={shown}
                            elementId={selection.element.id}
                            canEdit={canEdit && showBranches}
                            blockedReason={canEdit ? "This model server doesn't open branches yet, so the design can't be updated here." : blockedReason}
                            onUpdateDesign={() => setStartFrom({ key: 'now', nonce: Date.now() })}
                          />
                        )
                      }
                    </ModelFromStore>
                  )}
                </>
              ) : (() => {
                const inspectedView = resolveActiveInspectedView(openView, openSheet, sheetModelView, index?.views ?? [], model?.elements)
                if (!inspectedView) return null
                return (
                  <ViewProperties
                    units={unitSystem}
                    view={inspectedView}
                    canEdit={canEdit}
                    blockedReason={blockedReason}
                    submit={submitWithUndo}
                    references={currentReferences.map((r) => ({ id: r.id, label: r.label, discipline: r.discipline }))}
                    display={openView ? viewDisplay : 'drawing'}
                    onDisplay={openView ? chooseDisplay : () => {}}
                    onRename={() => setRequest({ kind: 'rename_view', view: inspectedView })}
                    phaseFields={viewPhaseFields(inspectedView)}
                    crop3d={inspectedView.viewType === 'three_d' ? crop3dControls : undefined}
                    elements={model?.elements}
                    onSelectElement={(id) => void sessionRef.current?.selectElement(id)}
                    schedule={workflows.viewProperties(inspectedView)}
                  />
                )
              })()}
                </>
              )}
            </ResizableSideRail>
          )}
          {showStats && !showDrawing && <ViewerStatsReadout feed={statsFeed} />}
          {coordinationOpen && (
            <ModelFromStore store={modelStore}>
              {(shown) =>
                shown && (
                  <ChecklistPane
                    projectId={projectId}
                    branchChannel={syncChannel}
                    modelId={mainModelId(config?.authority?.modelId ?? shown.modelId)}
                    model={shown}
                    canEdit={canEdit}
                    blockedReason={blockedReason ?? "Changing the checklist needs edit access to this project's model; ask a project lead."}
                    manageBlocked={sessionChrome.manageBlocked}
                    actorName={userName}
                    submit={(command, label) => submitWithUndo(command, label)}
                    onWitness={setWitness}
                    onPreviewDecision={(pose) => {
                      if (showDrawing || open.kind !== 'model' || open.mode !== '3d') {
                        pendingInspection.current = pose
                        openItem({ kind: 'model', mode: '3d' }, 'model', false)
                      } else if (pendingInspection.current) {
                        pendingInspection.current = pose
                      } else {
                        void sessionRef.current?.viewer?.previewCameraPose(pose)
                      }
                    }}
                    onSelect={(ids) => void sessionRef.current?.selectGroup('box', ids, null)}
                    onClose={() => setCoordinationOpen(false)}
                    onReviewMerge={connectedBranch && !mergeBlocked ? () => {
                      setCoordinationOpen(false)
                      openMergeReview()
                    } : undefined}
                    questions={{
                      model: shown,
                      projectName,
                      canEdit,
                      blockedReason: blockedReason ?? "Asking questions needs edit access to this project's model; ask a project lead.",
                      submit: (command: QuestionCommand, label: string) => submitWithUndo(command, label),
                      selection: selectedIds.map(asElementId),
                      selectionLabel: questionSelectionLabel(shown, selectedIds),
                      focusRequest: questionFocus,
                      onSelect: (ids) => void sessionRef.current?.selectGroup('box', ids, null),
                      // Round 9 lane Q9: who you are (Ask again, the bell), where notices go, and Revise the design opening a branch.
                      me: questionMe,
                      notices: { projectId, modelId: mainModelId(config?.authority?.modelId ?? shown.modelId) },
                      revise: syncChannel
                        ? { create: async (name: string) => (await askBranch(syncChannel, { type: 'branch_create', name }, 'branch_saved')).branch.branchId, open: (branchId: string) => openBranch(branchId) }
                        : null,
                    }}
                    submittals={{
                      model: shown,
                      canEdit,
                      blockedReason: blockedReason ?? "Recording submittals needs edit access to this project's model; ask a project lead.",
                      submit: (command: SubmittalCommand, label: string) => submitWithUndo(command, label),
                      selection: selectedIds.map(asElementId),
                      selectionLabel: questionSelectionLabel(shown, selectedIds),
                    }}
                  />
                )
              }
            </ModelFromStore>
          )}
        </div>
        {studio && <ToolTray tabs={ribbonTabs} value={ribbonTab} title={openTitle} />}
        </div>
        </div>
      </Workspace>
      <div className={libraryOpen ? 'hidden' : 'contents'} inert={libraryOpen}>
      <WorkspaceBand settings>
      <div className="flex h-8 shrink-0 items-center border-t bg-(--mutiny-field) px-2 text-xs">
        <ScrollStrip label="view settings" rowClassName="justify-between gap-2 px-1 [&_button]:px-1.5 [&_button]:text-xs [&_button[data-variant=outline]]:border-transparent [&_button[data-variant=outline]]:bg-transparent [&_button[data-variant=outline]]:hover:bg-muted">
          <ModelFromStore store={modelStore} zones={ORGANIZATION_ZONES}>
            {(shown) => <OrganizationStatusBar model={shown} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onRefused={(message) => toast.error(message)} />}
          </ModelFromStore>
          {!scheduleGridOpen && (
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    variant={angleSnap === 'free' ? 'default' : 'outline'}
                    title={`Angle snap: ${angleSnapLabel(angleSnap)}. Click to switch between 90°, 45°, and Free (any angle).`}
                    aria-label={`Angle snap: ${angleSnapLabel(angleSnap)}`}
                    data-testid="angle-snap-trigger"
                  >
                    <Compass className="size-3" />
                    Angle: {angleSnapLabel(angleSnap)}
                    <ChevronDown className="size-3" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44" data-testid="angle-snap-menu">
                  <DropdownMenuLabel className="text-xs">Angle snap</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {ANGLE_SNAP_OPTIONS.map((opt) => {
                    const active = opt.mode === angleSnap
                    return (
                      <DropdownMenuItem
                        key={opt.mode}
                        onSelect={() => setAngleSnap(opt.mode, userId)}
                        data-testid={`angle-snap-option-${opt.mode}`}
                        className="flex items-center justify-between text-xs"
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="size-3 text-primary" />}
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
              <SelectionLocksBar
                viewer={viewer}
                lightingPreset={lightingPreset}
                onLightingPresetChange={applyLightingPreset}
                realistic={liveStyle === 'realistic'}
                onToggleRealistic={() => {
                  const next = liveStyle === 'realistic' ? 'shaded_edges' : 'realistic'
                  if (openView && !showDrawing) {
                    if (canEdit) {
                      submitWithUndo({ type: 'set_view_properties', viewId: openView.id, props: { visualStyle: next } }, `set ${openView.name} visual style to ${next}`)
                    } else {
                      viewer?.setVisualStyle(next)
                    }
                  } else {
                    setFreeVisualStyle(next)
                  }
                }}
                is3d={!showDrawing && !planOpen}
                hide3dRenderControls={!showDrawing && !planOpen}
                userId={userId}
                hasSelection={selectedIds.length > 0}
                selectionLocked={model !== null && selectedIds.length > 0 && selectedIds.every((id) => isElementPinnedInModel(model, id))}
                canEdit={canEdit}
                lockedCategories={model ? organizationOf(model).lockedCategories : undefined}
                onLockCategory={(category, locked) => {
                  const refusal = submitWithUndo({ type: 'lock_category', category, locked }, `${locked ? 'lock' : 'unlock'} ${category.replace(/_/g, ' ')}`)
                  if (refusal) toast.error(refusal)
                  else toast.success(`${locked ? 'Locked' : 'Unlocked'} ${category.replace(/_/g, ' ')}.`)
                }}
                onTogglePin={() => {
                  if (!model || selectedIds.length === 0) return
                  const plan = resolve3dPinCommands(model, selectedIds)
                  const actionLabel = plan.nextLocked ? 'Pin selection' : 'Unpin selection'
                  for (const cmd of plan.commands) {
                    submitWithUndo(cmd, actionLabel)
                  }
                }}
              />
              {!showDrawing && !planOpen && (
                <>
                  <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
                  <AtmosphereControlsPopover
                    value={atmosphereControls}
                    onChange={applyAtmosphereControls}
                    site={site}
                    align="end"
                    className="bg-background/95 shadow-xs"
                    realistic={liveStyle === 'realistic'}
                    onToggleRealistic={() => {
                      const next = liveStyle === 'realistic' ? 'shaded_edges' : 'realistic'
                      if (openView && !showDrawing) {
                        if (canEdit) {
                          submitWithUndo({ type: 'set_view_properties', viewId: openView.id, props: { visualStyle: next } }, `set ${openView.name} visual style to ${next}`)
                        } else {
                          viewer?.setVisualStyle(next)
                        }
                      } else {
                        setFreeVisualStyle(next)
                      }
                    }}
                    renderQuality={renderQuality}
                    onRenderQualityChange={handleRenderQualityChange}
                    onExportGlb={viewer?.exportGlb ? handleExportGlb : undefined}
                    exportingGlb={exportingGlb}
                    savedViewName={openView?.viewType === 'three_d' ? openView.name : undefined}
                    canSaveToView={canEdit}
                    onSaveToView={
                      openView?.viewType === 'three_d'
                        ? () => {
                            const nextAtmosphere = viewAtmosphereFromControls(atmosphereControls)
                            submitWithUndo(
                              {
                                type: 'set_view_properties',
                                viewId: openView.id,
                                props: { atmosphere: nextAtmosphere },
                              },
                              `save atmosphere onto ${openView.name}`,
                            )
                            toast.success(`Saved atmosphere to "${openView.name}"`)
                          }
                        : undefined
                    }
                    onOpenRenderExport={viewer ? () => setRenderExportOpen(true) : undefined}
                    onOpenSiteContext={canEdit && model ? () => setSiteContextOpen(true) : undefined}
                    onOpenDecals={canEdit && model ? () => setDecalPlacementOpen(true) : undefined}
                    decalCount={site.visualContext?.decals?.length ?? 0}
                  />
                  <RenderExportDialog
                    {...renderExport}
                    open={renderExportOpen}
                    onOpenChange={setRenderExportOpen}
                    hideTrigger
                    disabled={!viewer}
                    className="bg-background/95 shadow-xs"
                  />
                  <SiteContextImportDialog
                    open={siteContextOpen}
                    onOpenChange={setSiteContextOpen}
                    hideTrigger
                    disabled={!canEdit || !model}
                    initialOrigin={siteOriginFromElement(site) ?? { trueNorthDeg: site.trueNorthDeg, basePointMm: site.basePoint }}
                    siteContextPort={host.data.siteContext}
                    className="bg-background/95 shadow-xs"
                    onApply={(payload) => {
                      const live = currentModel()
                      if (!canEdit || !live) throw new Error('You need edit access to import site context.')
                      if (siteOf(live) !== site) throw new Error('The site changed. Preview the import again.')
                      const command = siteContextImportCommand(live, payload)
                      const err = submitWithUndo(command, command.label)
                      if (err) throw new Error(err)
                    }}
                  />
                  <DecalPlacementDialog
                    open={decalPlacementOpen}
                    onOpenChange={setDecalPlacementOpen}
                    hideTrigger
                    disabled={!canEdit || !model}
                    decals={site.visualContext?.decals ?? []}
                    className="bg-background/95 shadow-xs"
                    onSaveDecals={(nextDecals) => {
                      if (!canEdit || !model) return
                      const err = submitWithUndo(
                        {
                          type: 'set_site_visual_context',
                          decals: nextDecals.length > 0
                            ? nextDecals.map((d) => ({ ...d, positionMm: { ...d.positionMm }, normal: { ...d.normal } }))
                            : null,
                        },
                        'Update surface decals',
                      )
                      if (err) {
                        toast.error(err)
                      } else {
                        toast.success(`Saved ${nextDecals.length} surface decal${nextDecals.length === 1 ? '' : 's'}.`)
                      }
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => browseLibrary('materials')}
                    data-testid="asset-library-trigger"
                    className="h-7 gap-1 bg-background/95 px-2.5 text-xs shadow-xs"
                    title="Browse curated Visual Assets, PBR Materials, and Layer Assemblies across all trades"
                  >
                    <Sparkles className="size-3.5" />
                    <span>Library</span>
                  </Button>
                </>
              )}
            </div>
          )}
        </ScrollStrip>
      </div>
      </WorkspaceBand>
      </div>
      </div>
      {membersOpen && host.data.modelMembers && (
        <ManageMembersDialog key={JSON.stringify([membersModelId, userId])} port={host.data.modelMembers} modelId={membersModelId}
          actorId={userId} onClose={() => setMembersOpen(false)} />
      )}
      {organizationDialog !== null && (
        <ModelFromStore store={modelStore}>
          {(shown) =>
            shown &&
            (organizationDialog === 'groups' ? (
              <ManageGroupsDialog model={shown} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onClose={() => setOrganizationDialog(null)} />
            ) : organizationDialog === 'phases' ? (
              <ManagePhasesDialog model={shown} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onClose={() => setOrganizationDialog(null)} />
            ) : organizationDialog === 'addons' ? (
              <AddonsPreview model={shown} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onClose={() => setOrganizationDialog(null)} />
            ) : organizationDialog === 'codes' ? (
              <CodesOfRecordDialog projectId={projectId} modelId={mainModelId(config?.authority?.modelId ?? shown.modelId)} model={shown} canEdit={canEdit} actorName={userName} submit={submitWithUndo} onClose={() => setOrganizationDialog(null)} />
            ) : organizationDialog === 'message-units' ? (
              <MessageUnitsDialog model={shown} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onClose={() => setOrganizationDialog(null)} />
            ) : organizationDialog === 'stages' ? (
              <ConstructionStagesDialog model={shown} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onClose={() => setOrganizationDialog(null)} selectedIds={selection?.kind === 'authored' ? [selection.element.id] : selection?.kind === 'group' ? selection.ids : []} />
            ) : (
              <PhaseFiltersDialog model={shown} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onClose={() => setOrganizationDialog(null)} />
            ))
          }
        </ModelFromStore>
      )}
      {connectAgentOpen && <ConnectAgentDialog open onOpenChange={setConnectAgentOpen} />}
      {assistantSelection && activeDraft && (
        <AssistantSelectionDialog
          context={assistantSelection}
          blocked={() => assistantReceiptBlocked(assistantSelection)}
          onClose={() => setAssistantSelection(null)}
          draft={host.agent?.seedComposer ? (text) => host.agent?.seedComposer?.({ text, modelRef: projectId }) : undefined}
        />
      )}
      {provenanceBlocked && (
        <ModelFromStore store={modelStore}>
          {(shown) => (
            <ProvenanceOverrideDialog
              blocked={provenanceBlocked}
              model={shown}
              actorName={userName}
              canEdit={canEdit}
              submit={(cmd, label) => {
                const refusal = submitWithUndo(cmd, label)
                if (!refusal) sessionRef.current?.cancelRoute()
                return refusal
              }}
              onClose={() => setProvenanceBlocked(null)}
            />
          )}
        </ModelFromStore>
      )}
      {tagStylesOpen && (
        <ModelFromStore store={modelStore}>
          {(shown) => shown && <TagStylesDialog model={shown} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} initialStyleId={tagStylesOpen.styleId} sampleElementId={tagStylesOpen.sampleElementId} onClose={() => setTagStylesOpen(null)} />}
        </ModelFromStore>
      )}
      {textStylesOpen && (
        <ModelFromStore store={modelStore}>
          {(shown) => shown && <TextStylesDialog model={shown} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onClose={() => setTextStylesOpen(false)} />}
        </ModelFromStore>
      )}
      {shapeEditor && (
        <EditCatalogPart entry={shapeEditor.entry} placed={!!shapeEditor.partId} onClose={() => setShapeEditor(null)}
          onOpenSketch={shapeEditor.partId || !canEdit ? undefined : (def, sketchAction) => {
            const copy = catalogSketchCopy(def)
            if (typeof copy === 'string') return copy
            setShapeEditor(null)
            setPartEditor({ definition: copy, freshCopy: true, sketchAction })
            return null
          }}
          onSave={copy => {
            if (!canEdit) return blockedReason ?? 'This project is read-only.'
            const { partId, entry } = shapeEditor
            if (partId) {
              const part = sessionRef.current?.element(partId)
              if (part?.kind !== 'part' || part.typeId !== entry.typeId) return 'This part changed. Reopen it before saving.'
            }
            const error = partId
              ? submitWithUndo({ type: 'set_part_type', partIds: [partId], typeId: copy.typeId, partType: copy.definition, label: 'Edit placed part' }, 'Edit placed part')
              : submitWithUndo({ type: 'save_part_types', types: [{ typeId: copy.typeId, definition: copy.definition }], label: 'Save library copy' }, 'Save library copy')
            if (!error) {
              setShapeEditor(null)
              if (!partId) pickPart({ ...copy, inModel: true })
              toast.success(partId ? 'Updated this part only' : 'Saved to project parts')
            }
            return error
          }} />
      )}
      {partEditor && (
        <PartEditorWindow
          backLabel={libraryOpen ? 'Library' : openTitle}
          initial={partEditor.definition}
          freshCopy={partEditor.freshCopy}
          sketchAction={partEditor.sketchAction}
          projectDefinition={partEditor.projectDefinition}
          canEdit={canEdit}
          onSave={(definition, baseline) => {
            const session = sessionRef.current
            if (!session) return "Live editing isn't connected."
            const spot = partEditor.spot
            if (!spot) return session.savePartDefinition(definition, baseline)
            const command = modelInPlaceCommand(definition, spot, newId('part'))
            if (typeof command === 'string') return command
            const refused = session.submitCommand(command, command.type === 'batch_edits' ? command.label : undefined)
            // Placed once: later saves in this window only update the type.
            if (!refused) setPartEditor({ definition, spot: null })
            return refused
          }}
          placesAt={partEditor.spot ? inPlaceWords(partEditor.spot) : null}
          {...(partEditor.spot ? { newCategory: 'generic' as const } : {})}
          firmLibrary={
            firmLibrary.status.state === 'ready'
              ? { canWrite: firmLibrary.canWrite, itemsById: firmLibrary.itemsById, ...(firmLibrary.canWrite ? {} : { reason: 'Your role can place firm library parts but not add them' }), save: firmLibrary.afterPublish }
              : undefined
          }
          onClose={() => setPartEditor(null)}
        />
      )}
      {historyDialog === 'versions' ? (
        <VersionsDialog
          onOpenChange={(isOpen) => !isOpen && setHistoryDialog(null)}
          projectId={projectId}
          modelId={authorityModelId}
          state={versions.state}
          onRetry={versions.reload}
          cantEditReason={canEdit ? null : CANT_START_BRANCHES}
          onSaveVersion={versions.save}
          onNewBranchFrom={(entry) => {
            setHistoryDialog(null)
            setStartFrom({ key: entry.key, nonce: Date.now() })
          }}
          channel={syncChannel}
          store={modelStore}
          {...(selection?.kind === 'authored' && selection.element.kind === 'wall' ? {
            playback: { wallId: selection.element.id, connected: socketLive, historySupported: syncChannel?.revisionReadsAvailable() ?? false, confirmedHead: readConfirmedHead },
          } : {})}
        />
      ) : null}
      {historyDialog === 'responsibilities' && model ? (
        <ModelFromStore store={modelStore}>{(shown) => shown && <ResponsibilitiesDialog open onOpenChange={(isOpen) => !isOpen && setHistoryDialog(null)} projectId={projectId} model={shown} />}</ModelFromStore>
      ) : null}
      {historyDialog === 'change_orders' ? (
        <ModelFromStore store={modelStore}>{(shown) => <ChangeOrdersDialog open onOpenChange={(isOpen) => !isOpen && setHistoryDialog(null)} projectId={projectId} model={shown} channel={syncChannel} versions={versionEntries} onSelectQuantitySource={(id) => {
          const element = currentModel()?.elements[id]
          const session = sessionRef.current
          if (!element || !session) {
            toast.info('That element is not available in the current model. Use the earlier revision for evidence.')
            return false
          }
          setHistoryDialog(null)
          openItem({ kind: 'model', mode: '3d' })
          void session.selectElement(element.id).catch((err: unknown) => {
            console.error('[BuildingModelSurface] selecting a quantity contributor failed', { id, err })
            toast.error('That element could not be selected in the current model.')
          })
          return true
        }} />}</ModelFromStore>
      ) : null}
      {historyDialog === 'copies' && syncChannel ? (
        <CopiesDialog open onOpenChange={(isOpen) => !isOpen && setHistoryDialog(null)} projectId={projectId} ask={askCopies} />
      ) : null}
      {historyDialog === 'propose_merge' && onBranch ? (
        <ModelFromStore store={modelStore}>{(live) => (
          <ProposeMergeDialog
            key={onBranch.branchId}
            open
            model={live}
            onOpenChange={(isOpen) => {
              if (isOpen) return
              setHistoryDialog(null)
              setProposalsRefreshKey((k) => k + 1)
            }}
            projectId={projectId}
            branchId={onBranch.branchId}
            targetName={mergeTarget.name}
            targetId={compareMergeItems ? mergeTarget.id : undefined}
            branchChannel={compareMergeItems && connectedBranch && !mergeBlocked ? syncChannel : null}
            blockedReason={mergeBlocked}
            requestPreview={requestMergePreview}
            requestApply={requestMergeApply}
            onReview={() => setCoordinationOpen(true)}
            onMain={() => { personChose(mergeTarget.id); openBranch(mergeTarget.id) }}
          />
        )}</ModelFromStore>
      ) : null}
      <DeleteConfirmDialog pending={pendingDelete} onClose={() => setPendingDelete(null)} onConfirm={confirmDelete} />

      {request?.kind === 'new_view' && request.viewType !== 'section' && request.viewType !== 'elevation' && (
        <NewViewDialog
          units={unitSystem}
          viewType={request.viewType}
          levels={planLevels}
          onCancel={() => setRequest(null)}
          onCreate={(input) => createView(request.viewType === 'section' || request.viewType === 'elevation' ? 'floor_plan' : request.viewType, input)}
        />
      )}
      {(request?.kind === 'new_sheet' || request?.kind === 'edit_sheet') && (
        <SheetDialog
          sheet={request.kind === 'edit_sheet' ? request.sheet : null}
          suggestedNumber={nextSheetNumber(index?.sheets ?? [])}
          projectValues={model ? projectParametersOf(model).values : undefined}
          onProjectInfo={() => setProjectInfoOpen(true)}
          onCancel={() => setRequest(null)}
          onSave={(input) => {
            if (request.kind === 'edit_sheet') {
              const old = request.sheet.props?.fields ?? {}
              const fields: Record<string, string> = { ...input.fields }
              for (const key of Object.keys(old)) if (!(key in fields)) fields[key] = ''
              return submitWithUndo({ type: 'set_sheet_properties', sheetId: request.sheet.id, number: input.number, name: input.name, titleBlock: input.titleBlock, ...(input.showAlignmentGuides !== undefined ? { showAlignmentGuides: input.showAlignmentGuides } : {}), titleBlockRow: input.titleBlockRow, fields, ...sheetCategoryCommandFields(input, 'edit') }, `update sheet ${input.number}`)
            }
            const id = newId('sheet')
            const fields = Object.fromEntries(Object.entries(input.fields).filter(([, v]) => v.trim() !== ''))
            const refusal = submitWithUndo({ type: 'create_sheet', sheetId: id, number: input.number, name: input.name, titleBlock: input.titleBlock, ...(input.showAlignmentGuides !== undefined ? { showAlignmentGuides: input.showAlignmentGuides } : {}), ...(input.titleBlockRow ? { titleBlockRow: input.titleBlockRow } : {}), fields, ...sheetCategoryCommandFields(input, 'create') }, `create sheet ${input.number}`)
            if (!refusal) openItem({ kind: 'sheet', id })
            return refusal
          }}
        />
      )}
      {projectInfoOpen && model && (
        <ProjectInfoDialog model={model} host={{ projectName, ...(projectNumber ? { projectNumber } : {}) }} canEdit={canEdit} blockedReason={blockedReason} submit={submitWithUndo} onClose={() => setProjectInfoOpen(false)} />
      )}
      {figureDialog === 'pdf' && openSheet && (
        <SheetPdfDialog sheet={openSheet} projectId={projectId} files={host.data.drawingFiles}
          submit={submitWithUndo} close={() => setFigureDialog(null)}
          placed={id => { setFigureDialog(null); setPlacedFigure({ id }) }} />
      )}
      {figureDialog && figureDialog !== 'pdf' && openSheet && (
        <ModelFromStore store={modelStore}>
          {(shown) =>
            shown && (
              <SheetFigureDialog
                key={JSON.stringify([projectId, shown.modelId, openSheet.id, figureDialog])}
                canEdit={canEdit}
                mode={figureDialog}
                sheet={openSheet}
                model={shown}
                images={sheetImages}
                submit={submitWithUndo}
                onClose={() => setFigureDialog(null)}
                onPlaced={(itemId) => {
                  setFigureDialog(null)
                  setPlacedFigure({ id: itemId })
                  toast.success(figureDialog === 'chart' ? 'Chart placed. Drag it to move, drag a corner to resize; Ctrl+Z takes it off.' : 'Picture placed. Drag it to move, drag a corner to resize; Ctrl+Z takes it off.')
                }}
              />
            )
          }
        </ModelFromStore>
      )}
      {revisionView && (
        <ModelFromStore store={modelStore}>
          {(shown) =>
            shown && (
              <DetailRevisionDialog
                model={shown}
                view={revisionView}
                getServerFeatures={() => sessionRef.current?.serverFeatures()}
                blockedReason={editBlocked}
                library={detailLibrary}
                submit={submitWithUndo}
                onClose={() => setRevisionView(null)}
                onDone={(message) => {
                  setRevisionView(null)
                  toast.success(message)
                }}
              />
            )
          }
        </ModelFromStore>
      )}
      {saveDetailView && (
        <ModelFromStore store={modelStore}>
          {(shown) =>
            shown && (
              <SaveDetailDialog
                model={shown}
                view={saveDetailView}
                library={detailLibrary}
                onClose={() => setSaveDetailView(null)}
                onSaved={(message) => {
                  setSaveDetailView(null)
                  toast.success(message)
                }}
              />
            )
          }
        </ModelFromStore>
      )}
      {contentLibraryDialog && openSheet && (
        <ModelFromStore store={modelStore}>
          {(shown) =>
            shown && (
              <SheetContentLibraryDialog
                getServerFeatures={() => sessionRef.current?.serverFeatures()}
                detailLibrary={detailLibrary}
                sheet={openSheet}
                model={shown}
                submit={submitWithUndo}
                onClose={() => setContentLibraryDialog(false)}
                onPlaced={(placedIds) => {
                  setContentLibraryDialog(false)
                  const itemId = placedIds.find((id) => !id.startsWith('vp-'))
                  if (itemId) setPlacedFigure({ id: itemId })
                  toast.success(
                    placedIds.length === 1
                      ? 'Library item placed on sheet. Drag to move; Ctrl+Z removes it.'
                      : `${placedIds.length} library items placed on sheet. Drag to move; Ctrl+Z removes them.`,
                  )
                }}
              />
            )
          }
        </ModelFromStore>
      )}
      {calcDialog && openSheet && (
        <ModelFromStore store={modelStore}>
          {(shown) =>
            shown && (
              <InsertCalculationDialog
                sheet={openSheet}
                model={shown}
                selectedId={selectedId}
                submit={submitWithUndo}
                onClose={() => setCalcDialog(false)}
                onPlaced={(itemId) => {
                  setCalcDialog(false)
                  setPlacedFigure({ id: itemId })
                  toast.success('Calculation placed. It updates with every edit and freezes when the set is issued; Ctrl+Z takes it off.')
                }}
              />
            )
          }
        </ModelFromStore>
      )}
      {request?.kind === 'rename_view' && (
        <RenameViewDialog view={request.view} onCancel={() => setRequest(null)} onRename={(name) => submitWithUndo({ type: 'rename_view', viewId: request.view.id, name }, `rename to ${name}`)} />
      )}
      {request?.kind === 'delete_view' && (
        <ModelFromStore store={modelStore}>
          {(shown) => <DeleteViewConfirm view={request.view} model={shown} onCancel={() => setRequest(null)} onDelete={(placed) => submitWithUndo({ type: 'delete_view', viewId: request.view.id, placed }, `delete ${request.view.name}`)} />}
        </ModelFromStore>
      )}
      {request?.kind === 'delete_sheet' && (
        <DeleteDialog
          title={`Delete sheet ${request.sheet.number}?`}
          description={`Its notes and lines go with it. The ${index?.viewportsBySheet.get(request.sheet.id)?.length ?? 0} views on it stay in the panel, just off the sheet. Ctrl+Z brings the sheet back.`}
          confirmLabel="Delete sheet"
          onCancel={() => setRequest(null)}
          onConfirm={() => submitWithUndo({ type: 'delete_sheet', sheetId: request.sheet.id }, `delete sheet ${request.sheet.number}`)}
        />
      )}
      <LevelTools
        projectId={projectId}
        model={model}
        levels={levels}
        viewer={viewer}
        live3d={live3dOpen}
        showPlanes={showLevels}
        extentKey={references.length}
        canEdit={canEdit}
        blockedReason={blockedReason}
        submit={submitWithUndo}
        request={levelRequest}
        onRequest={setLevelRequest}
        hint={setToolHint}
      />
      {spacesTool.dialogs}
      {ceilingTool.bar}
      {equipmentListFor && (
        <ModelFromStore store={modelStore}>
          {(shown) => (
            <EquipmentListDialog
              model={shown}
              circuitRules={sharedValue<ListProps['circuitRules']>(workflows.shared, 'circuitRules')}
              necEdition={sharedValue<ListProps['necEdition']>(workflows.shared, 'necEdition')}
              computedColumns={sharedValue<ListProps['computedColumns']>(workflows.shared, 'equipmentListColumns') ?? undefined}
              trade={equipmentListFor}
              editBlocked={editBlocked}
              submit={submitWithUndo}
              onClose={() => setEquipmentListFor(null)}
              projectId={projectId}
              library={equipmentLibrary}
              onAdded={(ids) => toast.success(`Added ${ids.length} planned item${ids.length === 1 ? '' : 's'}. They're in Not placed yet.`)}
              onOpenSchedule={() => {
                setEquipmentListFor(null)
                openBuiltinList('equipment_list')
              }}
            />
          )}
        </ModelFromStore>
      )}
      {listScheduleFor && (
        <ModelFromStore store={modelStore}>
          {(shown) =>
            shown && (
              <NewListScheduleDialog
                model={shown}
                initialCategory={listScheduleFor}
                initialPick={schedulePick}
                initialSheetId={open.kind === 'sheet' ? open.id : null}
                formSlot={sharedValue<NewScheduleFormSlot>(workflows.shared, 'newScheduleForms')}
                submit={submitWithUndo}
                onClose={() => {
                  setListScheduleFor(null)
                  setSchedulePick(undefined)
                }}
                onCreated={(viewId, sheetId) => {
                  setListScheduleFor(null)
                  setSchedulePick(undefined)
                  // The new view (and its sheet) is already in this tab's model (the edit applies here before it saves).
                  openItem(sheetId ? { kind: 'sheet', id: sheetId } : { kind: 'view', id: viewId })
                }}
              />
            )
          }
        </ModelFromStore>
      )}
      <ModelFromStore store={modelStore}>
        {(shown) => (
          <DrawingSetRequests
            request={request}
            onDone={() => setRequest(null)}
            onRequest={setRequest}
            projectId={projectId}
            projectName={projectName}
            projectNumber={projectNumber ?? null}
            modelId={config?.authority?.modelId ?? null}
            model={shown}
            sheets={index?.sheets ?? []}
            selectedIds={selectedIds}
            readSavedExportModel={readSavedExportModel}
            meshReferenceIds={request?.kind === 'export_3d' ? currentReferences.map((reference) => reference.id) : undefined}
            save={setSaveState}
            canEdit={canEdit}
            blockedReason={blockedReason}
            submit={submitWithUndo}
          />
        )}
      </ModelFromStore>
      {printing && openSheet && (
        <PrintDialog sheet={openSheet} savedRevision={printing.savedRevision} pendingOnSheet={printing.pendingOnSheet} onCancel={() => setPrinting(null)} onPrint={print} />
      )}
      {planeDialogOpen && live && (
        <MountingPlaneDialog
          levels={live.levels().map((l) => ({ id: l.id, name: l.name }))}
          initialLevelId={live.levels().find((l) => openView?.props?.level !== undefined && l.name === openView.props.level)?.id ?? null}
          rectFor={(levelId) => live.planeRectFor(levelId)}
          onCancel={() => setPlaneDialogOpen(false)}
          onAdd={(levelId, name, heightMm, corner1, corner2) => {
            const refused = live.createMountingPlane(levelId, name, heightMm, corner1, corner2)
            if (!refused) setPlaneDialogOpen(false)
            return refused
          }}
        />
      )}
    </div>
    </LayoutPrefsProviderFrom>
    </WorkspaceProvider>
  )
}

function ScheduleActionUnavailable() {
  return (
    <Alert>
      <AlertTitle>Show in schedule couldn’t load</AlertTitle>
      <AlertDescription>
        <Button type="button" size="sm" variant="outline" onClick={reloadPage}>{STALE_CHUNK_RELOAD_ACTION}</Button>
      </AlertDescription>
    </Alert>
  )
}

export function SelectionScheduleAction({ store, selection, onOpen }: {
  store: ModelStore
  selection: Selection
  onOpen: (viewId: string) => void
}) {
  if (selection.kind !== 'authored') return null
  return (
    <ModelFromStore store={store}>
      {(model) => model && <ShowInScheduleButton model={model} elementId={selection.element.id} onOpen={onOpen} />}
    </ModelFromStore>
  )
}

/** The selection box while dragging: solid for window (left to right), dashed for crossing (right to left). */
interface BoxDrag {
  readonly start: { readonly x: number; readonly y: number }
  readonly end: { readonly x: number; readonly y: number }
  /** The canvas's top-left on screen when the drag began. */
  readonly origin: { readonly x: number; readonly y: number }
}

function BoxOverlay({ drag }: { drag: BoxDrag }) {
  const r = { left: drag.origin.x, top: drag.origin.y }
  const crossing = drag.end.x < drag.start.x
  return (
    <div
      className={`pointer-events-none absolute border-2 ${crossing ? 'border-dashed border-success-600 bg-success-50/30' : 'border-primary bg-primary-100/30'}`}
      style={{ left: Math.min(drag.start.x, drag.end.x) - r.left, top: Math.min(drag.start.y, drag.end.y) - r.top, width: Math.abs(drag.end.x - drag.start.x), height: Math.abs(drag.end.y - drag.start.y) }}
      data-testid="box-select-rect"
      data-mode={crossing ? 'crossing' : 'window'}
      aria-hidden
    />
  )
}

function DeleteViewConfirm({ view, model, onCancel, onDelete }: { view: ViewElement; model: ModelState | null; onCancel: () => void; onDelete: (placed: 'refuse' | 'remove_from_sheet') => string | null }) {
  const placedOn = useMemo(() => {
    if (!model) return null
    const index = documentIndex(model)
    const vp = index.viewportByView.get(view.id)
    return vp ? index.sheets.find((s) => s.id === vp.sheetId)?.number ?? 'a sheet' : null
  }, [model, view.id])
  return (
    <DeleteDialog
      title={`Delete view "${view.name}"?`}
      description={
        placedOn
          ? `It's placed on sheet ${placedOn}. Deleting it takes it off that sheet too. Ctrl+Z brings both back.`
          : `${view.viewType === 'detail' ? 'Its lines, text and dimensions go with it. ' : ''}Ctrl+Z brings it back.`
      }
      confirmLabel={placedOn ? `Delete and take off ${placedOn}` : 'Delete view'}
      onCancel={onCancel}
      onConfirm={() => onDelete(placedOn ? 'remove_from_sheet' : 'refuse')}
    />
  )
}

function nextSheetNumber(sheets: readonly Sheet[]): string {
  const taken = new Set(sheets.map((s) => s.number.toUpperCase()))
  for (let n = 101; n < 1000; n++) if (!taken.has(`M-${n}`)) return `M-${n}`
  return 'M-1000'
}

function nextSectionName(views: readonly ViewElement[]): string {
  const taken = new Set(views.map((v) => v.name.toLowerCase()))
  for (let i = 0; i < 26; i++) {
    const name = `Section ${String.fromCharCode(65 + i)}`
    if (!taken.has(name.toLowerCase())) return name
  }
  return `Section ${views.length + 1}`
}

function nextElevationName(views: readonly ViewElement[]): string {
  const taken = new Set(views.map((v) => v.name.toLowerCase()))
  for (let n = 1; n < 100; n++) {
    const name = `Elevation ${n}`
    if (!taken.has(name.toLowerCase())) return name
  }
  return `Elevation ${views.length + 1}`
}


/** The open sheet's live blocks against their last issue ("Matches SD issue" / "Changed since SD issue"); nothing when the sheet has no block. */
function SheetFreshness({ projectId, modelId, sheetNumber, revision, blockId }: { projectId: string; modelId: string; sheetNumber: string; revision: number; blockId?: string }) {
  const sheets = useMemo(() => [sheetNumber], [sheetNumber])
  const blocksPort = useEditorHost().data.blocks
  const freshness = useBlockFreshnessFrom(blocksPort, projectId, modelId, sheets, revision)
  return <SheetBlockFreshnessChip freshness={freshness} {...(blockId ? { blockId } : {})} />
}

const MEP_ROOM_LOCK_DISCIPLINES = new Set(['plumbing', 'mechanical', 'electrical', 'fire_protection', 'hvac'])

/**
 * True when opening this view/sheet should default `Select: Rooms` to locked (`false`)
 * so enlarged plan & sheet tag clicks are never intercepted by room polygons.
 */
export function shouldLockRoomsByDefault(
  open: OpenItem,
  view: Pick<ViewElement, 'viewType' | 'name' | 'props'> | null,
  sheetModelView: string | null = null,
): boolean {
  if (open.kind === 'sheet' || sheetModelView !== null) return true
  if (!view) return false
  if (view.viewType !== 'floor_plan' && view.viewType !== 'ceiling_plan') return false
  if (/enlarged/i.test(view.name)) return true
  if (typeof view.props?.scale === 'number' && view.props.scale <= 24) return true
  const disc = view.props?.discipline?.toLowerCase()
  return Boolean(disc && MEP_ROOM_LOCK_DISCIPLINES.has(disc))
}

/** Resolve the category hide patch for a 3D context menu target (standard `ViewCategory` or custom add-on kind like `civil.grading_surface`). */
function resolve3dCategoryTarget(
  model: Pick<ModelState, 'elements'>,
  view: Pick<ViewElement, 'props'> | null | undefined,
  el: ModelState['elements'][string],
): { readonly label: string; readonly patch: ViewPropsPatch } {
  const viewCat: ViewCategory | null = elementViewCategory(model.elements, el)
  if (viewCat) {
    const hidden = view?.props?.hiddenCategories ?? []
    const next: ViewCategory[] = hidden.includes(viewCat) ? [...hidden] : [...hidden, viewCat]
    return { label: VIEW_CATEGORY_LABELS[viewCat], patch: { hiddenCategories: next } }
  }
  const registry = activeCategoryRegistry()
  const chain = elementCategoryChain(model.elements, el, registry)
  const explicitClass = 'classId' in el && typeof el.classId === 'string' ? el.classId : null
  const categoryId: CategoryId = chain[0] ?? explicitClass ?? el.kind
  const regEntry = registry.get(categoryId)
  const leaf = categoryId.includes('.') ? categoryId.slice(categoryId.indexOf('.') + 1) : categoryId
  const spaced = leaf.replace(/[_-]+/g, ' ').trim()
  const label = regEntry?.label ?? (spaced ? `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}` : categoryId)
  const existingOverrides = (view?.props?.categoryOverrides ?? {}) as NonNullable<ViewPropsPatch['categoryOverrides']>
  const current = existingOverrides[categoryId]
  return {
    label,
    patch: {
      categoryOverrides: {
        ...existingOverrides,
        [categoryId]: { ...(current ?? {}), visible: false },
      },
    },
  }
}

/**
 * Resolve `Create similar` (`C S` / `A`) route parameters from a selected pipe, duct,
 * or fitting so BOTH pipes and ducts strictly inherit the source element's exact level
 * and elevation (never falling back to default 9 ft / level 0).
 */
export function resolveCreateSimilarRoute(
  el: RunSegment | RunFitting,
  current: RouteChoices,
  overrideElevationMm?: number,
): { readonly choices: RouteChoices; readonly levelId: string; readonly elevationMm: number } | string {
  const base = routeChoicesLike(el, current)
  if (typeof base === 'string') return base
  const sourceElevationMm =
    overrideElevationMm !== undefined && Number.isFinite(overrideElevationMm)
      ? overrideElevationMm
      : el.kind === 'run_segment'
        ? Math.abs(el.start.z - el.end.z) < 1
          ? el.start.z
          : Math.round(((el.start.z + el.end.z) / 2) * 1000) / 1000
        : el.position.z
  const elevationFt = String(Math.round((sourceElevationMm / MM_PER_FT) * 10000) / 10000)
  return {
    choices: { ...base, elevationFt },
    levelId: el.levelId,
    elevationMm: sourceElevationMm,
  }
}

/**
 * Resolve the active `ViewElement` whose full view properties (discipline, level,
 * visibility/graphics, view range, risers) should be exposed in the inspector and ribbon:
 * returns the standalone `openView`, or the active on-sheet viewport's live `ViewElement`
 * when editing a viewport directly on a sheet (`EDITING ON THE SHEET`).
 */
export function resolveActiveInspectedView(
  openView: ViewElement | null,
  openSheet: Sheet | null,
  sheetModelView: string | null,
  views: readonly ViewElement[],
  elements?: Readonly<Record<string, ModelState['elements'][string]>>,
): ViewElement | null {
  if (openView) {
    const live = elements?.[openView.id]
    return live?.kind === 'view' && !live.deleted ? live : openView
  }
  if (openSheet && sheetModelView) {
    const live = elements?.[sheetModelView]
    if (live?.kind === 'view' && !live.deleted) return live
    return views.find((v) => v.id === sheetModelView && !v.deleted) ?? null
  }
  return null
}
