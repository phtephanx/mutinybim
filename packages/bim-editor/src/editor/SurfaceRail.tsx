'use client'

import { memo, useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import BookOpen from 'lucide-react/icons/book-open'
import BookOpenCheck from 'lucide-react/icons/book-open-check'
import Calculator from 'lucide-react/icons/calculator'
import CalendarRange from 'lucide-react/icons/calendar-range'
import FilePen from 'lucide-react/icons/file-pen'
import Files from 'lucide-react/icons/files'
import GitBranch from 'lucide-react/icons/git-branch'
import GitPullRequest from 'lucide-react/icons/git-pull-request'
import LayoutGrid from 'lucide-react/icons/layout-grid'
import MessageSquareWarning from 'lucide-react/icons/message-square-exclamation-point'
import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal'
import { clientOnly as dynamic } from '@permitzip/bim-editor/client-only'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { codesOfRecord, constructionStages, DOCUMENT_ZONE, elementsOfKind, GLOBAL_PARTITION, ORGANIZATION_ZONE, organizationOf, recordsOfKinds, stageMembersOf, type DisplayContext, type GroupVisibility, type ViewElement } from '@permitzip/bim-kernel'
import { Badge } from '../ui/badge'
import { Checkbox } from '../ui/checkbox'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '../ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs'
import { Separator } from '../ui/separator'
import { Alert, AlertDescription } from '../ui/alert'
import { Button } from '../ui/button'
import { Spinner } from '../ui/spinner'
import { useLayoutPrefs } from './layout/LayoutPrefsProvider'
import { LayoutSection } from './layout/LayoutSection'
import { ResizableSideRail } from './layout/ResizableSideRail'
import { openModelPackSet } from './linked-display/open-model-disciplines'
import type { LinkedDisplay } from './linked-display/use-linked-display'
import type { UnplacedState } from './model-session'
import { GroupVisibilityList } from './organization/GroupVisibilityList'
import { ViewPhaseFields } from './organization/ViewPhaseFields'
import { LoadingLine } from './LoadingLine'
import { selectModel, selectModelForZones, selectNothing, type ModelStore } from './model-store'
import { stablePropsEqual } from './stable-props'
import { useModelSelector } from './use-model-selector'
import { convertedSources } from '@permitzip/bim-viewer-3d/startup'
import { AddonComponent } from './contributions/AddonComponent'
import { componentContributions } from './contributions/registry'
import { RAIL_SECTION } from './contributions/slots'
import type { RailSectionProps } from './contributions/types'
import { NewViewOrSheetMenu, ViewsSheetsPanel } from './views-sheets/LazyViewsSheetsPanel'
import { ChecklistRailButton } from './checklist/ChecklistRailButton'

// Off the page's first download (`ui.first_chunk.kb`): the linked-models list (and its link, import and IFC dialogs), rooms list, parts and route drawers load on demand.
const LinkedModels = dynamic(() => import('./LinkedModelsPanel').then((m) => m.LinkedModelsPanel), { ssr: false, loading: () => <LoadingLine label="Loading linked models…" /> })
const RoomsAndSpaces = dynamic(() => import('./spaces/SpacesPanel').then((m) => m.SpacesPanel), { ssr: false, loading: () => <LoadingLine label="Loading rooms and spaces…" /> })
const NotPlacedYetPanel = dynamic(() => import('./planned/NotPlacedYetPanel').then((m) => m.NotPlacedYetPanel), { ssr: false, loading: () => <LoadingLine label="Loading not placed yet…" /> })
const PartsPanel = dynamic(() => import('./PartsPanel').then((m) => m.PartsPanel), { ssr: false, loading: () => <LoadingLine label="Loading parts…" /> })
const RoutePanel = dynamic(() => import('./RoutePanel').then((m) => m.RoutePanel), { ssr: false, loading: () => <LoadingLine label="Loading route…" /> })
const LinkedModelDisplaySelect = dynamic(() => import('./linked-display/LinkedModelDisplayControls').then((m) => m.LinkedModelDisplaySelect), { ssr: false, loading: () => <LoadingLine label="Loading display choices…" /> })

/** The rail's saved layout (`bim_ui_layout_prefs.surface`). */
export const RAIL_SURFACE = 'rail'
/** The rail's sections across all browser pages. Ids are saved with the person's layout: never rename one. */
export const RAIL_SECTIONS = { projectHub: 'project-hub', viewsSheets: 'views-sheets', show: 'show', linkedModels: 'linked-models' } as const
export const RAIL_DEFAULT_WIDTH_PX = 264

const HUB_ZONES: ReadonlySet<string> = new Set([GLOBAL_PARTITION.zone, ORGANIZATION_ZONE])
const BROWSER_PAGES = [
  { id: 'drawings', label: 'Drawings', icon: Files },
  { id: 'display', label: 'Display', icon: SlidersHorizontal },
  { id: 'project', label: 'Project', icon: LayoutGrid },
] as const
const DOCUMENT_ZONES: ReadonlySet<string> = new Set([DOCUMENT_ZONE])

type ViewsSheetsProps = ComponentProps<typeof ViewsSheetsPanel>
type SpacesProps = ComponentProps<typeof RoomsAndSpaces>
type NotPlacedProps = ComponentProps<typeof NotPlacedYetPanel>
type LinkedModelsProps = ComponentProps<typeof LinkedModels>

/** A side tool's own props, given while it is open (null: closed). Rebuilt each render, so an open one re-renders as before. */
export type SpacesRailPanel = Omit<SpacesProps, 'model' | 'error' | 'canEdit' | 'blockedReason'>
/** An add-on's rail section, open: its id (`ADDON_UI` slots) and what the surface gives it. */
export interface AddonRailOpen {
  readonly id: string
  readonly props: Omit<RailSectionProps, 'model' | 'error'>
}
export type NotPlacedRailPanel = Omit<NotPlacedProps, 'model' | 'error' | 'canEdit' | 'blockedReason'>

export interface SurfaceRailProps {
  readonly store: ModelStore
  readonly projectId: string
  readonly userId: ViewsSheetsProps['userId']
  readonly loadError: string | null
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly open: ViewsSheetsProps['open']
  readonly onOpen: ViewsSheetsProps['onOpen']
  readonly onRequest: ViewsSheetsProps['onRequest']
  readonly onRenameView?: ViewsSheetsProps['onRenameView']
  readonly spaces: SpacesRailPanel | null
  readonly addonRail: AddonRailOpen | null
  readonly notPlaced: NotPlacedRailPanel | null
  readonly parts: ComponentProps<typeof PartsPanel> | null
  readonly route: ComponentProps<typeof RoutePanel> | null
  readonly level: string
  readonly onLevel: (level: string) => void
  readonly referenceLevels: readonly string[]
  readonly openView: ViewElement | null
  readonly showDrawing: boolean
  readonly displayContext: DisplayContext
  readonly onGroupVisibility: (groupId: string, visibility: GroupVisibility) => string | null
  readonly freeDisplay: DisplayContext
  readonly onFreeDisplay: (change: Parameters<ComponentProps<typeof ViewPhaseFields>['onChange']>[0]) => void
  readonly onEditFilters: () => void
  readonly references: readonly { readonly id: string; readonly label: string; readonly discipline?: 'architecture' | 'mep'; readonly bytes?: number }[]
  /** Linked-model ids currently downloading into the 3D viewer, for per-row inline loading indicators. */
  readonly loadingReferenceIds?: ReadonlySet<string>
  readonly linkedDisplay: LinkedDisplay
  readonly unplaced: ReadonlyMap<string, UnplacedState>
  readonly linkOpen: LinkedModelsProps['linkOpen']
  readonly onLinkOpenChange: LinkedModelsProps['onLinkOpenChange']
  readonly onViewChange: LinkedModelsProps['onViewChange']
  readonly onCanEditChange: LinkedModelsProps['onCanEditChange']
  readonly fixtureReferences: LinkedModelsProps['fixtureReferences']
  readonly onInspectProposalObject?: LinkedModelsProps['onInspectProposalObject']
  /** Rail › Checklist (what the code studies say still needs attention). */
  readonly onOpenChecklist?: () => void
  /** Optional override for the left rail collapse shortcut (default `[`; pass `null` to disable). */
  readonly collapseShortcut?: string | null
  /** The width the rail takes now, including the strip it leaves when collapsed, so the band above can line up. */
  readonly onWidthChange?: (px: number) => void
}

const NO_SOURCES: ReadonlySet<string> = new Set()

/** The linked versions the open model has converted elements from, read again only when its elements change. */
function selectConvertedSources(): (s: Parameters<typeof selectModel>[0]) => ReadonlySet<string> {
  let elements: unknown = null
  let last = NO_SOURCES
  return (s) => {
    const model = s.model
    if (!model) return NO_SOURCES
    if (model.elements !== elements) {
      elements = model.elements
      last = convertedSources(model)
    }
    return last
  }
}

function sameSourceSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a === b || (a.size === b.size && [...a].every((x) => b.has(x)))
}

/**
 * The surface's left rail: side tools, views and sheets, what shows, linked
 * models. Memoised over `useStableHandlers` props and reading the model
 * through selectors, so an edit outside the documents and organization zones
 * (moving a run) does not re-render it while no side tool is open.
 */
export const SurfaceRail = memo<(props: SurfaceRailProps) => ReactNode>(function SurfaceRail(props: SurfaceRailProps): ReactNode {
  const { store, canEdit, blockedReason, loadError, linkedDisplay } = props
  const hasPullRequests = !!useEditorHost().data.pullRequests
  const liveNeeded = props.spaces !== null || props.addonRail !== null || props.notPlaced !== null
  const live = useModelSelector(store, liveNeeded ? selectModel : selectNothing)
  // One selector per rail: each remembers the last snapshot version it saw. The surface creates its store once and never replaces it.
  const [documentsSelector] = useState(() => selectModelForZones(DOCUMENT_ZONES))
  const documents = useModelSelector(store, documentsSelector)
  const [convertedSelector] = useState(selectConvertedSources)
  const converted = useModelSelector(store, convertedSelector, sameSourceSet)
  const prefs = useLayoutPrefs()
  const [page, setPage] = useState(props.open.kind === 'hub' ? 'project' : 'drawings')
  const [expandNonce, setExpandNonce] = useState(0)
  // These panels are launched from the ribbon even when the browser is folded.
  const tool = props.addonRail?.id ?? (props.spaces ? 'spaces' : props.notPlaced ? 'not-placed' : props.parts ? 'parts' : props.route ? 'route' : null)
  useEffect(() => {
    if (tool || props.linkOpen) setExpandNonce((n) => n + 1)
    if (props.linkOpen) setPage('display')
  }, [tool, props.linkOpen])
  return (
    <ResizableSideRail
      side="left"
      surface={RAIL_SURFACE}
      title="Browser"
      defaultWidthPx={RAIL_DEFAULT_WIDTH_PX}
      shortcut={props.collapseShortcut}
      onWidthChange={props.onWidthChange}
      testId="building-model-rail"
      className="min-h-0 border-r"
      bodyClassName="gap-2"
      keepMounted
      expandNonce={expandNonce}
    >
      <div className="contents" data-layout={prefs.status}>
        {prefs.status === 'error' && (
          <Alert className="mx-3 w-auto" data-testid="rail-layout-load-error">
            <AlertDescription className="text-xs">
              Showing the default layout: {prefs.loadError}.{' '}
              <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={prefs.retryLoad}>
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {/* The side tool the ribbon opened (Spaces, Not placed yet, Parts, Route, an add-on's): first, with its own Close. */}
        {props.spaces && (
          <ToolPanel>
            <RoomsAndSpaces model={live} error={loadError} canEdit={canEdit} blockedReason={blockedReason} projectId={props.projectId} {...props.spaces} />
          </ToolPanel>
        )}
        {props.addonRail && (
          <ToolPanel>
            <AddonRail model={live} error={loadError} open={props.addonRail} />
          </ToolPanel>
        )}
        {props.notPlaced && (
          <ToolPanel>
            <NotPlacedYetPanel model={live} error={loadError} canEdit={canEdit} blockedReason={blockedReason} {...props.notPlaced} />
          </ToolPanel>
        )}
        {props.parts && (
          <ToolPanel>
            <PartsPanel {...props.parts} />
          </ToolPanel>
        )}
        {props.route && (
          <ToolPanel>
            <RoutePanel {...props.route} />
          </ToolPanel>
        )}
        <Tabs value={page} onValueChange={setPage} className="@container flex min-h-48 min-w-0 flex-1 flex-col">
          <TabsList variant="line" className="grid h-9 shrink-0 grid-cols-3 gap-0 px-2" aria-label="Browser sections">
            {BROWSER_PAGES.map(({ id, label, icon: Icon }) => (
              <TabsTrigger key={id} value={id} className="h-9 gap-1 px-1 text-xs data-[state=active]:font-semibold data-[state=active]:after:bg-(--mutiny-selection)">
                <Icon className="size-3.5 @[215px]:hidden @[300px]:block" aria-hidden />
                <span className="sr-only @[215px]:not-sr-only">{label}</span>
              </TabsTrigger>
            ))}
          </TabsList>
          {/* Keep search, group state and the reference loader alive across page changes. */}
          <TabsContent value="drawings" forceMount className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5 pb-4 [scrollbar-width:thin] data-[state=inactive]:hidden">
            <LayoutSection
              surface={RAIL_SURFACE}
              id={RAIL_SECTIONS.viewsSheets}
              title="Views and sheets"
              testId="views-sheets-panel"
              action={<NewViewOrSheetMenu onRequest={props.onRequest} canEdit={canEdit} blockedReason={blockedReason} />}
            >
              <ViewsSheetsPanel headerless model={documents} canEdit={canEdit} blockedReason={blockedReason} open={props.open} onOpen={props.onOpen} onRequest={props.onRequest} onRenameView={props.onRenameView} userId={props.userId} />
            </LayoutSection>
          </TabsContent>
          <TabsContent value="display" forceMount className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pb-4 [scrollbar-width:thin] data-[state=inactive]:hidden">
            <LayoutSection surface={RAIL_SURFACE} id={RAIL_SECTIONS.linkedModels} title="Linked models" meta={props.references.length > 0 ? props.references.length : undefined}>
              <LinkedModels
                headerless
                projectId={props.projectId}
                linkOpen={props.linkOpen}
                onLinkOpenChange={props.onLinkOpenChange}
                onViewChange={props.onViewChange}
                onCanEditChange={props.onCanEditChange}
                fixtureReferences={props.fixtureReferences}
                onInspectProposalObject={props.onInspectProposalObject}
                convertedSources={converted}
                displayControl={(ref) => <LinkedModelDisplaySelect display={linkedDisplay} referenceId={ref.id} label={ref.label} />}
                disciplineSet={() => openModelPackSet(props.store)}
              />
            </LayoutSection>
            {page === 'display' && (
              <>
                <Separator />
                <DisplaySettings {...props} />
              </>
            )}
          </TabsContent>
          <TabsContent value="project" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pb-4 [scrollbar-width:thin]">
            <LayoutSection surface={RAIL_SURFACE} id={RAIL_SECTIONS.projectHub} title={hasPullRequests ? 'Management' : 'Project hub'} testId="project-hub-rail-section">
              <ProjectHub store={store} projectId={props.projectId} open={props.open} onOpen={props.onOpen} />
            </LayoutSection>
            {props.onOpenChecklist && <ChecklistRailButton store={store} onOpen={props.onOpenChecklist} />}
          </TabsContent>
        </Tabs>
      </div>
    </ResizableSideRail>
  )
}, stablePropsEqual)

/** Only Display needs phase and work group data. Keep stage membership live
 * because edits anywhere in the model can change a stage's element count. */
function DisplaySettings(props: SurfaceRailProps) {
  const { store, canEdit, blockedReason, openView, showDrawing, displayContext, linkedDisplay } = props
  const organization = useModelSelector(store, selectModel)
  return (
    <LayoutSection surface={RAIL_SURFACE} id={RAIL_SECTIONS.show} title={`Show${openView ? ` in ${openView.name}` : ''}`}>
      <Field>
        <FieldLabel htmlFor="bm-level">Level (3D model)</FieldLabel>
        <Select value={props.level} onValueChange={props.onLevel} disabled={props.referenceLevels.length === 0}>
          <SelectTrigger id="bm-level" size="sm">
            <SelectValue placeholder="All levels" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="all">All levels</SelectItem>
              {props.referenceLevels.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <FieldSet className="min-w-0 gap-2">
        <FieldLegend variant="label">Work groups</FieldLegend>
        <p className="text-[11px] text-muted-foreground">Show, dim or hide each group in this view.</p>
        {organization && (
          <GroupVisibilityList
            model={organization}
            scope={openView ? openView.name : 'the 3D model'}
            visibility={(id) => displayContext.groupDisplay?.[id] ?? organizationOf(organization).groupById.get(id)?.entry.defaultVisibility ?? 'show'}
            blockedReason={openView && !canEdit ? blockedReason : null}
            onChange={(id, visibility) => props.onGroupVisibility(id, visibility)}
          />
        )}
      </FieldSet>
      <FieldSet className="min-w-0 gap-2 [&_[role=combobox]]:min-w-0">
        <FieldLegend variant="label">Phases &amp; 4D build stages</FieldLegend>
        {organization && !openView && !showDrawing && (
          <ViewPhaseFields
            idPrefix="free"
            model={organization}
            context={props.freeDisplay}
            disabledReason={null}
            onEditFilters={props.onEditFilters}
            onChange={(change) => {
              props.onFreeDisplay(change)
              return null
            }}
          />
        )}
        {organization && (() => {
          const org = organizationOf(organization)
          const elements = organization.elements
          const stages = constructionStages(elements)
          const members = stageMembersOf(elements)
          if (org.phases.length === 0 && stages.length === 0) return null
          const viewedPhaseId = displayContext.phaseId ?? org.phases[org.phases.length - 1]?.id
          const canPickPhase = !openView && !showDrawing
          // Preserve stage order and avoid a scan of all stages per phase.
          const byPhase = new Map<string, typeof stages>()
          const unlinked: typeof stages = []
          for (const stage of stages) {
            const id = stage.stage.phaseId
            if (!id || !org.phaseIndex.has(id)) unlinked.push(stage)
            else {
              const bucket = byPhase.get(id)
              if (bucket) bucket.push(stage)
              else byPhase.set(id, [stage])
            }
          }
          return (
            <div className="mt-1 flex flex-col gap-1.5 rounded-md border bg-muted/20 p-2 text-xs" data-testid="phases-and-stages-tree">
              <div className="text-[11px] font-medium text-muted-foreground">
                Timeline ({org.phases.length} phases · {stages.length} 4D stages)
              </div>
              {org.phases.map((phase) => {
                const children = byPhase.get(phase.id) ?? []
                const isViewed = phase.id === viewedPhaseId
                const isAuthoring = phase.id === org.activePhaseId
                return (
                  <div key={phase.id} className="flex flex-col gap-0.5">
                    <Button
                      type="button"
                      variant={isViewed ? 'secondary' : 'ghost'}
                      size="sm"
                      disabled={!canPickPhase}
                      onClick={() => canPickPhase && props.onFreeDisplay({ phaseId: phase.id })}
                      className="h-auto w-full flex-col items-start justify-between gap-1 px-1 py-0.5 text-left text-xs font-medium @[240px]:flex-row @[240px]:items-center"
                      title={canPickPhase ? `View model as of ${phase.entry.name}` : undefined}
                    >
                      <span className="max-w-full truncate">{phase.entry.name}</span>
                      <span className="flex shrink-0 items-center gap-1 text-[10px] font-normal text-muted-foreground">
                        {isViewed && <span>viewing</span>}
                        {isAuthoring && <span>authoring</span>}
                      </span>
                    </Button>
                    {children.map((st) => {
                      const count = members.byStage.get(st.id)?.size ?? 0
                      const dates = st.stage.plannedStart && st.stage.plannedFinish ? `${st.stage.plannedStart} → ${st.stage.plannedFinish}` : null
                      return (
                        <div key={st.id} className="ml-2.5 flex flex-col border-l pl-2 text-[11px] text-muted-foreground">
                          <span className="truncate text-foreground">{st.stage.name}</span>
                          <span>
                            {count} el{count === 1 ? '' : 's'}
                            {dates ? ` · ${dates}` : ''}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )
              })}
              {unlinked.length > 0 && (
                <div className="flex flex-col gap-0.5 border-t pt-1">
                  <div className="text-[11px] font-medium text-muted-foreground">Unlinked stages</div>
                  {unlinked.map((st) => {
                    const count = members.byStage.get(st.id)?.size ?? 0
                    return (
                      <div key={st.id} className="ml-2.5 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="truncate">{st.stage.name}</span>
                        <span>{count}</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })()}
      </FieldSet>
      {props.references.length > 0 && (
        <FieldSet className="min-w-0 gap-2">
          {/* The Linked models section manages the links; this set only shows or hides them when references exist. */}
          <FieldLegend variant="label">Linked models</FieldLegend>
          <FieldGroup className="gap-2">
            {props.references.map((ref) => {
              const loading = props.loadingReferenceIds?.has(ref.id) ?? false
              return (
                <Field key={ref.id} orientation="horizontal">
                  <Checkbox
                    id={`bm-ref-${ref.id}`}
                    checked={linkedDisplay.entry(ref.id).resolved.visible}
                    onCheckedChange={(v) => linkedDisplay.setVisible(ref.id, ref.label, v === true)}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor={`bm-ref-${ref.id}`} className="flex items-center gap-1.5 font-normal">
                      <span className="truncate">{ref.label}</span>
                      {loading && (
                        <Spinner
                          className="size-3 shrink-0 text-muted-foreground"
                          aria-label={`Loading ${ref.label}`}
                          data-testid={`bm-ref-loading-${ref.id}`}
                        />
                      )}
                    </FieldLabel>
                    <UnplacedNote state={props.unplaced.get(ref.id)} />
                  </FieldContent>
                </Field>
              )
            })}
          </FieldGroup>
        </FieldSet>
      )}
    </LayoutSection>
  )
}

/** Subscribe to the global records only while Project is visible. The document and
 * organization snapshots alone can be stale after an RFI or submittal changes. */
function ProjectHub(props: Pick<SurfaceRailProps, 'store' | 'projectId' | 'open' | 'onOpen'>) {
  const [selector] = useState(() => selectModelForZones(HUB_ZONES))
  const model = useModelSelector(props.store, selector)
  const host = useEditorHost()
  const [changeOrderCount, setChangeOrderCount] = useState<number | null>(null)
  const [costBookCount, setCostBookCount] = useState<number | null>(null)
  const openHubSection = props.open.kind === 'hub' ? props.open.section : null

  useEffect(() => {
    let active = true
    const coPort = host.data.changeOrders
    if (coPort) {
      coPort
        .list({ projectId: props.projectId }, {})
        .then((r) => r.json())
        .then((body) => {
          if (!active || typeof body !== 'object' || body === null) return
          const rows = (body as { readonly orders?: readonly unknown[] }).orders
          if (Array.isArray(rows)) setChangeOrderCount(rows.length)
        })
        .catch(() => {})
    }
    const costPort = host.data.costSource
    if (costPort) {
      costPort
        .list({ projectId: props.projectId })
        .then((r) => r.json())
        .then((body) => {
          if (!active || typeof body !== 'object' || body === null) return
          const rows = (body as { readonly books?: readonly unknown[] }).books
          if (Array.isArray(rows)) setCostBookCount(rows.length)
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [host.data.changeOrders, host.data.costSource, props.projectId, openHubSection])

  const elements = model?.elements
  const storyCount = elements ? elementsOfKind(elements, 'determination', 'requirement_state', 'rule', 'issued_artifact').filter((el) => !('deleted' in el && el.deleted)).length : 0
  const stageCount = elements ? elementsOfKind(elements, 'construction_stage').length : 0
  const qCount = elements ? elementsOfKind(elements, 'question').length : 0
  const subCount = elements ? recordsOfKinds(elements, ['submittal', 'divergence']).filter((el) => !('deleted' in el && el.deleted)).length : 0
  const codeCount = elements ? codesOfRecord(elements).length + elementsOfKind(elements, 'rule', 'issued_artifact').length : 0
  const groupCount = model ? organizationOf(model).groups.length : 0
  const hubItems = [
    ...(host.data.pullRequests ? [{ id: 'pull-requests' as const, label: 'Pull requests', icon: GitPullRequest, badge: undefined }] : []),
    { id: 'storybook' as const, label: 'Storybook & Decisions', badge: storyCount > 0 ? String(storyCount) : undefined, icon: BookOpen },
    { id: 'schedule' as const, label: '4D Schedule & Gantt', badge: stageCount > 0 ? String(stageCount) : undefined, icon: CalendarRange },
    { id: 'pricing' as const, label: '5D Pricing & Bids', badge: costBookCount !== null && costBookCount > 0 ? String(costBookCount) : undefined, icon: Calculator },
    { id: 'coordination' as const, label: 'RFIs & Submittals', badge: qCount + subCount > 0 ? String(qCount + subCount) : undefined, icon: MessageSquareWarning },
    { id: 'change-orders' as const, label: 'Change Orders', badge: changeOrderCount !== null && changeOrderCount > 0 ? String(changeOrderCount) : undefined, icon: FilePen },
    { id: 'governance' as const, label: 'Codes & Sign-off', badge: codeCount > 0 ? String(codeCount) : undefined, icon: BookOpenCheck },
    { id: 'versions' as const, label: 'Versions & Groups', badge: groupCount > 0 ? String(groupCount) : undefined, icon: GitBranch },
  ]
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Project hub sections">
      {hubItems.map((item) => {
        const Icon = item.icon
        const active = props.open.kind === 'hub' && props.open.section === item.id
        return (
          <Button
            key={item.id}
            variant={active ? 'secondary' : 'ghost'}
            size="sm"
            aria-current={active ? 'page' : undefined}
            className="h-8 justify-between px-2 text-xs font-medium aria-[current=page]:bg-(--mutiny-accent-subtle) aria-[current=page]:shadow-[inset_2px_0_var(--mutiny-selection)]"
            onClick={() => props.onOpen({ kind: 'hub', section: item.id })}
            data-testid={`rail-hub-${item.id}`}
          >
            <span className="flex items-center gap-2 truncate">
              <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{item.label}</span>
            </span>
            {item.badge !== undefined && (
              <Badge variant={active ? 'default' : 'secondary'} className="h-5 px-1.5 text-[10px]">
                {item.badge}
              </Badge>
            )}
          </Button>
        )
      })}
    </nav>
  )
}

/** A side tool the ribbon opened: framed the same way whichever it is, above the rail's sections. */
function ToolPanel({ children }: { children: ReactNode }) {
  return (
    <div className="mx-3 flex shrink-0 flex-col gap-3 rounded-md border bg-card p-2" data-testid="rail-tool-panel">
      {children}
    </div>
  )
}

function UnplacedNote({ state }: { state: UnplacedState | undefined }) {
  if (state?.status === 'ready' && state.count > 0) {
    return (
      <FieldDescription className="text-xs">
        {state.count} device{state.count === 1 ? '' : 's'} with no 3D shape shown as symbols
      </FieldDescription>
    )
  }
  if (state?.status === 'error') {
    return (
      <FieldDescription className="text-xs text-danger-600" role="alert">
        {state.message}
      </FieldDescription>
    )
  }
  return null
}

/** An add-on's rail section (Model › Plan opens it): loading and a failed load show in the rail. */
function AddonRail({ model, error, open }: { model: RailSectionProps['model']; error: string | null; open: AddonRailOpen }) {
  const contribution = componentContributions(RAIL_SECTION).find((c) => c.id === open.id)
  if (!contribution) {
    console.error('[SurfaceRail] no rail section is registered under this id', { id: open.id })
    return null
  }
  return <AddonComponent contribution={contribution} props={{ model, error, ...open.props }} />
}
