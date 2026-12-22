'use client'

import { useCallback, useMemo, useState } from 'react'
import { ArrowUpDown, Box, ChevronDown, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, Compass, FileText, Folder, FolderOpen, Layers, MoreHorizontal, Network, PenLine, Plus, Printer, Scissors, Search, Sparkles, SquareDashed, Stamp, TableProperties, type LucideIcon } from 'lucide-react'
import { canonicalViewLevel, compareSheetNumbers, disciplineLabel, documentIndex, formScheduleSupport, linkedDetailStaleness, listDisciplines, resolveViewProps, sheetsByNumber, type ModelState, type Sheet, type StoredDiagramKind, type ViewElement } from '@permitzip/bim-kernel'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { cn } from '../../ui/cn'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../ui/empty'
import { Input } from '../../ui/input'
import { Item, ItemActions } from '../../ui/item'
import { Tooltip, TooltipContent, TooltipHint, TooltipTrigger } from '../../ui/tooltip'
import { useOptionalEditorHost } from '@permitzip/bim-editor/host'
import { drawingSetsUnavailableReason } from '../host-capability-reasons'
import { startsGameWalk } from './view-camera-memory'
import { VIEW_DRAG_TYPE, VIEW_TYPE_LABEL, sameOpen, type CreatableViewType, type OpenItem } from './types'
import { SHEET_DISCIPLINE_NONE, disciplineDisplayLabel, sheetDisciplineChoices, sheetGroupLabel, suggestSheetDiscipline } from './sheet-category'
import { availableDiagramKinds } from '../diagrams/diagram-commands'

export type PanelRequest =
  | { readonly kind: 'new_view'; readonly viewType: CreatableViewType }
  /** A live diagram drawn from the model (one-line, electrical riser, controls diagram, plumbing riser…). */
  | { readonly kind: 'new_diagram'; readonly diagramKind: StoredDiagramKind }
  | { readonly kind: 'new_sheet' }
  | { readonly kind: 'new_schedule' }
  | { readonly kind: 'rename_view'; readonly view: ViewElement }
  | { readonly kind: 'duplicate_view'; readonly view: ViewElement }
  | { readonly kind: 'save_detail'; readonly view: ViewElement }
  | { readonly kind: 'detail_revision'; readonly view: ViewElement }
  | { readonly kind: 'delete_view'; readonly view: ViewElement }
  | { readonly kind: 'edit_sheet'; readonly sheet: Sheet }
  /**
   * Set or clear the sheet's discipline from the row menu. Null clears it.
   * The menu stays in this file and uses `onRequest`, the browser's existing
   * channel, so the shared screen handles one request instead of a second callback.
   * A browser group is left as it is: it still names the heading.
   */
  | { readonly kind: 'set_sheet_discipline'; readonly sheet: Sheet; readonly discipline: string | null }
  | { readonly kind: 'delete_sheet'; readonly sheet: Sheet }
  | { readonly kind: 'arrange_sheet'; readonly sheet: Sheet }
  | { readonly kind: 'sheet_revisions'; readonly sheet: Sheet }
  | { readonly kind: 'print_set' }
  | { readonly kind: 'issue_set' }
  | { readonly kind: 'export_ifc' }
  | { readonly kind: 'export_3d' }
  /** Sheets › Project info: the facts every title block prints, filled in once. */
  | { readonly kind: 'project_info' }
  /** Open Cmd+J on a new thread with a drafted prompt to make sheets, views and schedules by script (nothing is sent or changed until the person approves). */
  | { readonly kind: 'agent_make' }

interface Props {
  readonly model: ModelState | null
  readonly canEdit: boolean
  /** Why editing is off, said the way the person can act on it. */
  readonly blockedReason: string
  readonly open: OpenItem
  readonly onOpen: (item: OpenItem) => void
  readonly onRequest: (request: PanelRequest) => void
  /** Inline rename on double-click of a view row; returns refusal reason or null. Falls back to `rename_view` dialog when omitted. */
  readonly onRenameView?: (view: ViewElement, name: string) => string | null
  /** Who is looking: their own working 3D view is listed, other people's are not. */
  readonly userId?: string
  /** The rail draws the title and the New button in its section header. */
  readonly headerless?: boolean
}

/** The list's "+" (New view or sheet) button and menu. */
export function NewViewOrSheetMenu({ onRequest, canEdit, blockedReason }: { onRequest: (request: PanelRequest) => void; canEdit: boolean; blockedReason: string }) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="New view or sheet">
              <Plus />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{canEdit ? 'New view or sheet' : blockedReason}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        <NewMenuItems onRequest={onRequest} disabled={!canEdit} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const GROUPS: ReadonlyArray<{ type: ViewElement['viewType']; title: string }> = [
  { type: 'floor_plan', title: 'Floor plans' },
  { type: 'ceiling_plan', title: 'Ceiling plans' },
  { type: 'section', title: 'Sections' },
  { type: 'elevation', title: 'Elevations' },
  { type: 'profile', title: 'Profiles' },
  { type: 'three_d', title: '3D views' },
  { type: 'detail', title: 'Detail views' },
  { type: 'schedule', title: 'Schedules' },
]

/** The New menu, shared by the toolbar and the list's header. */
export function NewMenuItems({ onRequest, disabled }: { onRequest: (request: PanelRequest) => void; disabled: boolean }) {
  return (
    <>
      <DropdownMenuLabel>New view</DropdownMenuLabel>
      <DropdownMenuGroup>
        <DropdownMenuItem disabled={disabled} onSelect={() => onRequest({ kind: 'new_view', viewType: 'floor_plan' })}>
          <Layers data-icon="inline-start" />
          Floor plan for a level
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled} onSelect={() => onRequest({ kind: 'new_view', viewType: 'ceiling_plan' })}>
          <SquareDashed data-icon="inline-start" />
          Ceiling plan
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled} onSelect={() => onRequest({ kind: 'new_view', viewType: 'section' })}>
          <Scissors data-icon="inline-start" />
          Section (draw a cut line)
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled} onSelect={() => onRequest({ kind: 'new_view', viewType: 'elevation' })}>
          <Compass data-icon="inline-start" />
          Elevation (draw view plane)
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled} onSelect={() => onRequest({ kind: 'new_view', viewType: 'three_d' })}>
          <Box data-icon="inline-start" />
          3D view
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled} onSelect={() => onRequest({ kind: 'new_view', viewType: 'detail' })}>
          <PenLine data-icon="inline-start" />
          Detail view (drawing-only)
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled} onSelect={() => onRequest({ kind: 'new_schedule' })} data-testid="new-menu-schedule">
          <TableProperties data-icon="inline-start" />
          New schedule…
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Diagrams from the model</DropdownMenuLabel>
      <DropdownMenuGroup>
        {availableDiagramKinds().map((item) => (
          <DropdownMenuItem
            key={item.kind}
            disabled={disabled}
            onSelect={() => onRequest({ kind: 'new_diagram', diagramKind: item.kind })}
            data-testid={`new-view-${item.kind.replace(/_/g, '-')}`}
          >
            <Network data-icon="inline-start" />
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={disabled} onSelect={() => onRequest({ kind: 'new_sheet' })}>
        <FileText data-icon="inline-start" />
        New sheet
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={disabled} onSelect={() => onRequest({ kind: 'agent_make' })} data-testid="new-menu-agent-make">
        <Sparkles data-icon="inline-start" />
        Make sheets, views and schedules with the agent…
      </DropdownMenuItem>
    </>
  )
}

type ViewGroupMode = 'type' | 'discipline' | 'level' | 'sheet'
type ViewSortMode = 'default' | 'name' | 'discipline'

const DISCIPLINE_ORDER: Readonly<Record<string, number>> = {
  Architectural: 10,
  Structural: 20,
  ...Object.fromEntries(listDisciplines().map((d, i) => [disciplineLabel(d.id), 30 + i * 10])),
  'Coordination / All': 90,
}

function viewCategoryHeading(v: ViewElement): string {
  if (v.props?.diagram) return 'Diagrams'
  return GROUPS.find((g) => g.type === v.viewType)?.title ?? 'Views'
}

const VIEW_CATEGORY_ORDER: Readonly<Record<string, number>> = {
  'Floor plans': 10,
  'Ceiling plans': 20,
  Sections: 30,
  Elevations: 40,
  Details: 50,
  Diagrams: 60,
  Schedules: 70,
  '3D views': 80,
}

export function ViewsSheetsPanel({ model, canEdit, blockedReason, open, onOpen, onRequest, onRenameView, userId, headerless = false }: Props) {
  const host = useOptionalEditorHost()
  // Where the host prints no sets, say so on the buttons before anyone presses them.
  const setsUnavailable = host ? drawingSetsUnavailableReason(host.data, host.capabilities) : null
  // A filter temporarily replaces the tree. Keep expansion choices here so clearing
  // the search or toggling a parent restores the same set of expanded groups.
  const [query, setQuery] = useState('')
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [bulkOpen, setBulkOpen] = useState<boolean | null>(null)
  function groupState(id: string, defaultOpen = true) {
    return {
      open: overrides.get(id) ?? bulkOpen ?? defaultOpen,
      onOpenChange: (next: boolean) => setOverrides((prev) => new Map(prev).set(id, next)),
    }
  }
  const [viewGroupChoice, setViewGroupChoice] = useState<ViewGroupMode | null>(null)
  const [viewSortBy, setViewSortBy] = useState<ViewSortMode>('default')
  const index = useMemo(() => (model ? documentIndex(model) : null), [model])
  const staleDetailReasons = useMemo(() => {
    const map = new Map<string, string>()
    if (!model || !index) return map
    for (const v of index.views) {
      const stale = linkedDetailStaleness(model, v)
      if (stale) map.set(v.id, stale.message)
    }
    return map
  }, [model, index])
  const sheetNumberOf = useMemo(() => {
    const map = new Map<string, string>()
    if (!index) return map
    const numbers = new Map(index.sheets.map((s) => [s.id as string, s.number]))
    for (const [viewId, vp] of index.viewportByView) map.set(viewId, numbers.get(vp.sheetId) ?? '')
    return map
  }, [index])
  const visibleViews = useMemo(
    () => (index?.views ?? []).filter((v) => !v.props?.workingFor || v.props.workingFor === userId),
    [index, userId],
  )
  // Keep Views expanded while a sheet is open unless the project is large and
  // the sheet already has viewports, so dragging views onto a new sheet stays direct.
  const openSheetViewportCount = open.kind === 'sheet' ? (index?.viewportsBySheet.get(open.id)?.length ?? 0) : 0
  const viewsState = groupState('views', open.kind !== 'sheet' || visibleViews.length <= 20 || openSheetViewportCount === 0)
  const sheetsState = groupState('sheets')
  const allCollapsed = !viewsState.open && !sheetsState.open
  function toggleCollapseAll() {
    setBulkOpen(allCollapsed)
    setOverrides(new Map())
  }
  const effectivePropsOf = useCallback(
    (v: ViewElement) => (model ? resolveViewProps(model.elements, v).props : (v.props ?? {})),
    [model],
  )
  const hasDisciplinedViews = useMemo(() => {
    const distinct = new Set<string>()
    for (const v of visibleViews) {
      const ep = effectivePropsOf(v)
      const label = ep.browserGroup?.trim() || ep.discipline?.trim()
      if (label) distinct.add(label.toLowerCase())
      if (distinct.size >= 2) return true
    }
    return false
  }, [visibleViews, effectivePropsOf])
  const viewGroupBy: ViewGroupMode = viewGroupChoice ?? (hasDisciplinedViews ? 'discipline' : 'type')
  const setViewGroupBy = setViewGroupChoice
  const sortViews = useMemo(() => {
    const base = model ? byLevelThenName(model) : (a: ViewElement, b: ViewElement) => a.name.localeCompare(b.name, undefined, { numeric: true })
    return (a: ViewElement, b: ViewElement): number => {
      if (viewSortBy === 'name') return a.name.localeCompare(b.name, undefined, { numeric: true })
      const pa = effectivePropsOf(a)
      const pb = effectivePropsOf(b)
      if (viewSortBy === 'discipline') {
        const da = disciplineDisplayLabel(pa.discipline)
        const db = disciplineDisplayLabel(pb.discipline)
        return da.localeCompare(db) || base(a, b)
      }
      const sa = pa.sortOrder ?? Number.MAX_SAFE_INTEGER
      const sb = pb.sortOrder ?? Number.MAX_SAFE_INTEGER
      return sa - sb || base(a, b)
    }
  }, [model, viewSortBy, effectivePropsOf])
  const customViewGroups = useMemo(() => {
    if (!model || viewGroupBy === 'type') return null
    const buckets = new Map<string, { readonly label: string; readonly number: string; minSort: number; readonly items: ViewElement[] }>()
    for (const v of visibleViews) {
      const ep = effectivePropsOf(v)
      let label: string
      let number = ''
      if (viewGroupBy === 'discipline') {
        label = ep.browserGroup?.trim() || disciplineDisplayLabel(ep.discipline)
      } else if (viewGroupBy === 'level') {
        label = viewLevelLabel(model, v) ?? 'Unassociated (Diagrams / Schedules)'
      } else {
        number = sheetNumberOf.get(v.id) ?? ''
        label = number ? `Sheet ${number}` : 'Unplaced views'
      }
      const sort = ep.sortOrder ?? Number.MAX_SAFE_INTEGER
      let b = buckets.get(label)
      if (!b) {
        b = { label, number, minSort: sort, items: [] }
        buckets.set(label, b)
      }
      b.minSort = Math.min(b.minSort, sort)
      b.items.push(v)
    }
    for (const b of buckets.values()) b.items.sort(sortViews)
    return [...buckets.values()]
      .sort((a, b) => {
        if (viewGroupBy === 'sheet') return compareSheetNumbers(a, b)
        if (viewGroupBy === 'discipline') {
          const da = DISCIPLINE_ORDER[a.label] ?? 80
          const db = DISCIPLINE_ORDER[b.label] ?? 80
          if (da !== db) return da - db
        }
        return a.minSort - b.minSort || a.label.localeCompare(b.label, undefined, { numeric: true })
      })
      .map((b) => {
        if (viewGroupBy !== 'discipline') return { ...b, subgroups: null as null | ReadonlyArray<{ readonly label: string; readonly items: readonly ViewElement[] }> }
        const subs = new Map<string, ViewElement[]>()
        for (const v of b.items) {
          const cat = viewCategoryHeading(v)
          const list = subs.get(cat)
          if (list) list.push(v)
          else subs.set(cat, [v])
        }
        const ordered = [...subs.entries()]
          .sort(([ca], [cb]) => (VIEW_CATEGORY_ORDER[ca] ?? 99) - (VIEW_CATEGORY_ORDER[cb] ?? 99) || ca.localeCompare(cb))
          .map(([label, items]) => ({ label, items }))
        return { ...b, subgroups: ordered.length > 1 ? ordered : null }
      })
  }, [model, visibleViews, viewGroupBy, sheetNumberOf, sortViews, effectivePropsOf])
  // Natural sheet-number order, the same everywhere sheets are listed. A sheet's stored `sortOrder` does not reorder this list.
  const sheets = useMemo(() => sheetsByNumber(index?.sheets ?? []), [index])
  const sheetGroups = useMemo(() => {
    const labelOf = (s: Sheet): string => sheetGroupLabel(s.props?.group, s.props?.discipline, s.number)
    const hasGrouping = sheets.some(
      (s) => Boolean(s.props?.group?.trim() || s.props?.discipline?.trim() || suggestSheetDiscipline(s.number)),
    )
    if (!hasGrouping) return null
    const buckets = new Map<string, { readonly label: string; readonly items: Sheet[] }>()
    for (const s of sheets) {
      const label = labelOf(s)
      let b = buckets.get(label)
      if (!b) {
        b = { label, items: [] }
        buckets.set(label, b)
      }
      b.items.push(s)
    }
    // Groups follow their first sheet in number order; the sheets inside are already in it.
    return [...buckets.values()]
  }, [sheets])

  // On large projects, mount just the group headings and the active branch.
  // The list can grow to hundreds of interactive rows, each with its own menu.
  const viewGroup = (label: string, items: readonly ViewElement[]) =>
    groupState(`views:${viewGroupBy}:${label}`, visibleViews.length <= 20 || (open.kind === 'view' && items.some((v) => v.id === open.id)))
  const sheetGroup = (label: string, items: readonly Sheet[]) =>
    groupState(`sheets:${label}`, sheets.length <= 20 || (open.kind === 'sheet' && items.some((s) => s.id === open.id)))
  // Page in exactly the same order as the tree, including grouped drawing sets.
  const sequence = useMemo(() => sheetGroups?.flatMap(group => group.items) ?? sheets, [sheets, sheetGroups])
  const position = open.kind === 'sheet' ? sequence.findIndex(sheet => sheet.id === open.id) : -1
  const current = sequence[position]
  const previous = sequence[position - 1]
  const next = sequence[position + 1]
  const terms = query.trim().toLowerCase()
  const results = useMemo(() => {
    if (!terms) return null
    const words = terms.split(/\s+/)
    function matches(fields: readonly (string | null | undefined)[]) {
      const text = fields.join(' ').toLowerCase()
      return words.every((word) => text.includes(word))
    }
    return {
      views: visibleViews.filter((v) => {
        const props = effectivePropsOf(v)
        return matches([v.name, viewCategoryHeading(v), props.browserGroup, disciplineDisplayLabel(props.discipline), viewLevelLabel(model, v), viewBoundElementLabel(model, v), sheetNumberOf.get(v.id)])
      }).sort(sortViews),
      sheets: sheets.filter((sheet) => matches([sheet.number, sheet.title, sheetGroupLabel(sheet.props?.group, sheet.props?.discipline, sheet.number)])),
    }
  }, [terms, visibleViews, sheets, model, effectivePropsOf, sheetNumberOf, sortViews])

  const renderView = (view: ViewElement) => (
    <ViewRow
      key={view.id}
      view={view}
      levelName={viewLevelLabel(model, view)}
      boundElementName={viewBoundElementLabel(model, view)}
      groupedByLevel={!terms && viewGroupBy === 'level'}
      onSheet={sheetNumberOf.get(view.id) ?? null}
      staleReason={staleDetailReasons.get(view.id) ?? null}
      active={open.kind === 'view' && open.id === view.id}
      canEdit={canEdit}
      blockedReason={blockedReason}
      onOpen={() => onOpen({ kind: 'view', id: view.id })}
      onRequest={onRequest}
      onRenameView={onRenameView}
    />
  )
  const renderSheet = (sheet: Sheet) => (
    <SheetRow
      key={sheet.id}
      sheet={sheet}
      viewCount={index?.viewportsBySheet.get(sheet.id)?.length ?? 0}
      active={open.kind === 'sheet' && open.id === sheet.id}
      canEdit={canEdit}
      blockedReason={blockedReason}
      onOpen={() => onOpen({ kind: 'sheet', id: sheet.id })}
      onRequest={onRequest}
    />
  )

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label="Views and sheets" data-testid={headerless ? undefined : 'views-sheets-panel'}>
      {!headerless && (
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium">Views and sheets</h2>
          <NewViewOrSheetMenu onRequest={onRequest} canEdit={canEdit} blockedReason={blockedReason} />
        </div>
      )}

      <div className="grid grid-cols-1 gap-1.5 @[245px]:grid-cols-2">
        <OpenRow icon={Box} label="3D model" description="Everything, live" testId="open-row-3d" active={sameOpen(open, { kind: 'model', mode: '3d' })} onOpen={() => onOpen({ kind: 'model', mode: '3d' })} />
        <OpenRow icon={Layers} label="Top-down plan" description="All levels, looking down" testId="open-row-plan" active={sameOpen(open, { kind: 'model', mode: 'plan' })} onOpen={() => onOpen({ kind: 'model', mode: 'plan' })} />
      </div>

      {model && (
        <div className="sticky top-0 z-10 bg-(--mutiny-surface)">
          <Search aria-hidden className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search views and sheets"
            placeholder="Search views and sheets"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.stopPropagation()
                const sheet = results.sheets[0]
                const view = results.views[0]
                if (sheet) onOpen({ kind: 'sheet', id: sheet.id })
                else if (view) {
                  // Walk keys intentionally ignore inputs. Release search before the controller starts.
                  if (startsGameWalk(view)) e.currentTarget.blur()
                  onOpen({ kind: 'view', id: view.id })
                }
              } else if (e.key === 'Escape' && query) {
                e.preventDefault()
                e.stopPropagation()
                setQuery('')
              }
            }}
            className="bg-(--mutiny-panel) pl-8 text-xs shadow-none md:text-xs"
          />
        </div>
      )}
      {!model ? (
        <Empty className="border p-3">
          <EmptyHeader>
            <EmptyTitle className="text-sm">No saved views yet</EmptyTitle>
            <EmptyDescription className="text-xs">{blockedReason}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : results ? (
        <div className="flex flex-col gap-0.5">
          <p role="status" className="px-1 py-1 text-xs text-muted-foreground">
            {results.views.length + results.sheets.length === 0 ? 'No matching views or sheets' : `${results.views.length} ${results.views.length === 1 ? 'view' : 'views'} · ${results.sheets.length} ${results.sheets.length === 1 ? 'sheet' : 'sheets'}`}
          </p>
          {results.sheets.map(renderSheet)}
          {results.views.map(renderView)}
        </div>
      ) : (
        <>
          {current && sequence.length > 1 && (
            <div className="flex items-center gap-1 rounded-lg border bg-(--mutiny-panel) p-1" role="group" aria-label="Browse drawing set">
              <Button variant="ghost" size="icon-sm" aria-label="Previous sheet" title={previous?.number} disabled={!previous} onClick={() => previous && onOpen({ kind: 'sheet', id: previous.id })}>
                <ChevronLeft />
              </Button>
              <div className="min-w-0 flex-1 truncate text-center text-xs tabular-nums">
                <strong>{current.number}</strong>
                <span className="ml-2 text-muted-foreground">{position + 1} of {sequence.length}</span>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Next sheet" title={next?.number} disabled={!next} onClick={() => next && onOpen({ kind: 'sheet', id: next.id })}>
                <ChevronRight />
              </Button>
            </div>
          )}
          <Collapsible {...viewsState} data-testid="views-section">
            <div className="flex items-center justify-between gap-1" data-testid="views-browser-controls">
              <CollapsibleTrigger asChild>
                <Button variant="ghost" size="sm" className={cn(HEADING_CLASS, 'text-[11px] tracking-wider text-muted-foreground uppercase')} data-testid="views-section-toggle">
                  {viewsState.open ? <ChevronDown data-icon="inline-start" /> : <ChevronRight data-icon="inline-start" />}
                  Views
                  <span className="ml-1 text-xs font-normal text-muted-foreground tabular-nums">{visibleViews.length}</span>
                </Button>
              </CollapsibleTrigger>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="h-6 w-6 shrink-0 text-muted-foreground"
                    onClick={toggleCollapseAll}
                    aria-label={allCollapsed ? 'Expand all groups' : 'Collapse all groups'}
                    data-testid="views-sheets-collapse-all"
                  >
                    {allCollapsed ? <ChevronsUpDown className="size-3.5" /> : <ChevronsDownUp className="size-3.5" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{allCollapsed ? 'Expand all groups' : 'Collapse all groups'}</TooltipContent>
              </Tooltip>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-7 shrink-0 px-1.5 text-[11px] text-muted-foreground" aria-label={`Group and sort views, grouped by ${viewGroupBy}`} data-testid="views-group-sort-trigger">
                    <ArrowUpDown className="size-3.5" />
                    <span className="hidden @[245px]:inline">{viewGroupBy === 'type' ? 'By type' : viewGroupBy === 'discipline' ? 'By discipline' : viewGroupBy === 'level' ? 'By level' : 'By sheet'}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuLabel className="text-xs">Group views by</DropdownMenuLabel>
                  <DropdownMenuGroup>
                    {([
                      ['type', 'View type'],
                      ['discipline', 'Discipline'],
                      ['level', 'Level'],
                      ['sheet', 'Sheet placement'],
                    ] as const).map(([mode, label]) => (
                      <DropdownMenuItem key={mode} onSelect={() => setViewGroupBy(mode)}>
                        {viewGroupBy === mode ? `✓ ${label}` : label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs">Sort within group</DropdownMenuLabel>
                  <DropdownMenuGroup>
                    {([
                      ['default', 'Order / Level'],
                      ['name', 'Name (A–Z)'],
                      ['discipline', 'Discipline'],
                    ] as const).map(([mode, label]) => (
                      <DropdownMenuItem key={mode} onSelect={() => setViewSortBy(mode)}>
                        {viewSortBy === mode ? `✓ ${label}` : label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <CollapsibleContent className="flex flex-col" data-testid="views-section-content">
              {customViewGroups
                ? customViewGroups.map((g) => (
                    <Group key={g.label} title={g.label} count={g.items.length} {...viewGroup(g.label, g.items)}>
                      {() => g.subgroups
                        ? g.subgroups.map((sg) => (
                            <div key={`${g.label}:${sg.label}`} className="flex flex-col gap-0.5 pt-1 first:pt-0">
                              <span className="px-2 pt-1 text-[11px] font-medium text-muted-foreground">
                                {sg.label} ({sg.items.length})
                              </span>
                              {sg.items.map(renderView)}
                            </div>
                          ))
                        : g.items.map(renderView)}
                    </Group>
                  ))
                : GROUPS.map((group) => {
                    const views = visibleViews.filter((v) => v.viewType === group.type).sort(sortViews)
                    if (views.length === 0) return null
                    return (
                      <Group key={group.type} title={group.title} count={views.length} {...viewGroup(group.type, views)}>
                        {() => views.map(renderView)}
                      </Group>
                    )
                  })}
            </CollapsibleContent>
          </Collapsible>
          <Group title="Sheets" count={sheets.length} root {...sheetsState}>
            {sheets.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground">No sheets yet. Use + to make one, then drag views onto it, or have the agent make the set.</p>
            ) : sheetGroups ? (
              <div className="flex flex-col" data-testid="sheet-groups">
                {sheetGroups.map((g) => (
                  <Group key={g.label} title={g.label} count={g.items.length} {...sheetGroup(g.label, g.items)}>
                    {() => g.items.map(renderSheet)}
                  </Group>
                ))}
              </div>
            ) : (
              sheets.map(renderSheet)
            )}
            <div className="px-1 pt-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="flex">
                    <Button variant="outline" size="sm" className="h-auto flex-1 py-1.5 whitespace-normal" disabled={!canEdit} onClick={() => onRequest({ kind: 'agent_make' })} data-testid="views-agent-make">
                      <Sparkles data-icon="inline-start" />
                      Make with the agent…
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{canEdit ? 'Opens Cmd+J with a drafted request for sheets, views and schedules. Edit it, send it; nothing changes until you approve.' : blockedReason}</TooltipContent>
              </Tooltip>
            </div>
            {sheets.length > 0 && (
              <div className="flex flex-wrap gap-1 px-1 pt-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="flex flex-1">
                      <Button variant="outline" size="sm" className="flex-1" disabled={setsUnavailable !== null} onClick={() => onRequest({ kind: 'print_set' })} data-testid="panel-print-set">
                        <Printer data-icon="inline-start" />
                        Print set…
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{setsUnavailable ?? 'Print the drawing set to one PDF, a page per sheet, at scale'}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="flex flex-1">
                      <Button variant="outline" size="sm" className="flex-1" disabled={!canEdit || setsUnavailable !== null} onClick={() => onRequest({ kind: 'issue_set' })} data-testid="panel-issue-set">
                        <Stamp data-icon="inline-start" />
                        Issue set…
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{setsUnavailable ?? (canEdit ? 'Check the set against its last print, add the revision row and issue it' : blockedReason)}</TooltipContent>
                </Tooltip>
              </div>
            )}
          </Group>
          {(index?.views.length ?? 0) === 0 && (
            <p className="text-xs text-muted-foreground">Make a floor plan for a level, draw a section in it, then put both on a sheet.</p>
          )}
        </>
      )}
    </section>
  )
}

/** The level a views-list row names: the level's name, also for a view that stored its level's id. */
export function viewLevelLabel(model: ModelState | null, view: ViewElement): string | null {
  const level = view.props?.level
  if (!level || view.viewType === 'detail') return null
  return (model ? canonicalViewLevel(model, level) : level) ?? null
}

/**
 * Current label of the bound element for a native form schedule view, resolved
 * by `formSchedule.elementId` through the same `formScheduleSupport` path the
 * live schedule form uses. Returns null when unbound or missing.
 */
export function viewBoundElementLabel(model: ModelState | null, view: ViewElement): string | null {
  if (!model || view.viewType !== 'schedule') return null
  const fs = view.props?.formSchedule
  if (!fs) return null
  return formScheduleSupport.boundElementLabel(model, fs)
}

/**
 * Level suffix shown beside a view name in the sidebar: omitted when already grouped
 * by level or when the view name already contains the level name (case-insensitive),
 * so long view titles keep horizontal room instead of repeating the level.
 */
export function viewRowLevelSuffix(viewName: string, levelName: string | null, groupedByLevel = false): string | null {
  if (groupedByLevel || !levelName) return null
  const trimmedLevel = levelName.trim()
  if (!trimmedLevel) return null
  if (viewName.trim().toLowerCase().includes(trimmedLevel.toLowerCase())) return null
  return trimmedLevel
}

function byLevelThenName(model: ModelState | null) {
  return (a: ViewElement, b: ViewElement): number =>
    (viewLevelLabel(model, a) ?? '').localeCompare(viewLevelLabel(model, b) ?? '', undefined, { numeric: true }) || a.name.localeCompare(b.name, undefined, { numeric: true })
}

const HEADING_CLASS = 'h-7 min-w-0 flex-1 justify-start gap-1.5 px-1 text-[13px] font-semibold aria-expanded:bg-transparent aria-expanded:hover:bg-muted'
const ACTIVE_ROW = 'bg-(--mutiny-accent-subtle) shadow-[inset_2px_0_var(--mutiny-selection)]'
const ROW_CLASS = 'min-h-7 min-w-0 flex-nowrap gap-0.5 rounded-md border-0 py-0 pl-1.5 pr-0.5 hover:bg-muted'
const ROW_ACTIONS = 'shrink-0 text-muted-foreground [@media(hover:hover)]:opacity-0 group-hover/item:opacity-100 group-focus-within/item:opacity-100 has-aria-expanded:opacity-100'

function Group({ title, count, root = false, open, onOpenChange, children }: {
  title: string
  count: number
  root?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  children: React.ReactNode | (() => React.ReactNode)
}) {
  const Icon = open ? FolderOpen : Folder
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className={cn('min-w-0', root && 'border-t pt-1.5')}>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className={cn(HEADING_CLASS, 'w-full', root ? 'text-[11px] tracking-wider text-muted-foreground uppercase' : 'gap-2 pl-2 text-xs font-medium')}>
          {open ? <ChevronDown className="size-3.5 text-muted-foreground" /> : <ChevronRight className="size-3.5 text-muted-foreground" />}
          {!root && <Icon className={cn('size-4', open ? 'fill-(--mutiny-accent-subtle) text-(--mutiny-selection)' : 'text-muted-foreground')} aria-hidden />}
          <span className="min-w-0 truncate">{title}</span>
          <span className={cn('shrink-0 text-xs font-normal text-muted-foreground tabular-nums', root ? 'ml-1' : 'ml-auto')}>{count}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className={cn('flex min-w-0 flex-col', !root && 'ml-3.5 border-l pl-1')}>
        {open && (typeof children === 'function' ? children() : children)}
      </CollapsibleContent>
    </Collapsible>
  )
}

function OpenRow({ icon: Icon, label, description, active, onOpen, testId }: { icon: LucideIcon; label: string; description: string; active: boolean; onOpen: () => void; testId: string }) {
  return (
    <TooltipHint text={`${label} — ${description}`}>
      <Button variant="outline" size="sm" className={cn('h-8 min-w-0 gap-1.5 px-1 text-xs', active && 'border-(--mutiny-selection) bg-(--mutiny-accent-subtle) hover:bg-(--mutiny-accent-subtle) dark:border-(--mutiny-selection) dark:bg-(--mutiny-accent-subtle)')} aria-current={active ? 'page' : undefined} data-testid={testId} onClick={onOpen}>
        <Icon aria-hidden className={cn('size-4', active && 'text-(--mutiny-selection)')} />
        {label}
      </Button>
    </TooltipHint>
  )
}

const VIEW_ICONS: Record<ViewElement['viewType'], LucideIcon> = {
  floor_plan: Layers, ceiling_plan: SquareDashed, section: Scissors, elevation: Compass,
  profile: PenLine, three_d: Box, detail: PenLine, schedule: TableProperties,
}

function ViewRow({
  view,
  levelName,
  boundElementName,
  groupedByLevel,
  onSheet,
  staleReason,
  active,
  canEdit,
  blockedReason,
  onOpen,
  onRequest,
  onRenameView,
}: {
  view: ViewElement
  levelName: string | null
  boundElementName?: string | null
  groupedByLevel: boolean
  onSheet: string | null
  staleReason: string | null
  active: boolean
  canEdit: boolean
  blockedReason: string
  onOpen: () => void
  onRequest: (request: PanelRequest) => void
  onRenameView?: (view: ViewElement, name: string) => string | null
}) {
  const Icon = view.props?.diagram ? Network : VIEW_ICONS[view.viewType] ?? Layers
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState(view.name)
  const draggable = canEdit && onSheet === null && !renaming
  const viewTypeLabel = view.viewType === 'profile' ? 'Profile' : VIEW_TYPE_LABEL[view.viewType]
  const levelSuffix = viewRowLevelSuffix(view.name, levelName, groupedByLevel)
  const boundElementSuffix = boundElementName?.trim() || null
  const metaParts = [boundElementSuffix, levelSuffix].filter((part): part is string => Boolean(part))
  const tooltipHeading = metaParts.length > 0 ? `${view.name} (${metaParts.join(' · ')})` : view.name

  const beginInlineRename = () => {
    if (!canEdit) return
    if (!onRenameView) {
      onRequest({ kind: 'rename_view', view })
      return
    }
    setDraftName(view.name)
    setRenaming(true)
  }

  const commitInlineRename = () => {
    const trimmed = draftName.trim()
    setRenaming(false)
    if (!trimmed || trimmed === view.name || !onRenameView) return
    onRenameView(view, trimmed)
  }

  return (
    <Item size="xs" className={cn(ROW_CLASS, active && ACTIVE_ROW)} data-testid={`view-row-${view.id}`}>
      {renaming ? (
        <Input
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onBlur={commitInlineRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commitInlineRename()
            } else if (e.key === 'Escape') {
              e.preventDefault()
              setRenaming(false)
              setDraftName(view.name)
            }
          }}
          maxLength={120}
          aria-label={`Rename view ${view.name}`}
          className="h-7 min-w-0 flex-1 px-1.5 text-xs"
          autoFocus
          data-testid={`view-rename-input-${view.id}`}
        />
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 min-w-0 flex-1 justify-start gap-1.5 overflow-hidden px-1 text-xs font-normal hover:bg-transparent"
              aria-current={active ? 'page' : undefined}
              onClick={onOpen}
              draggable={draggable}
              onDragStart={(e) => {
                e.dataTransfer.setData(VIEW_DRAG_TYPE, view.id)
                e.dataTransfer.effectAllowed = 'copy'
              }}
            >
              <Icon className="size-3.5 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-left">{view.name}</span>
              {boundElementSuffix && (
                <span className="min-w-0 max-w-[35%] shrink truncate text-[11px] text-muted-foreground" data-testid={`view-bound-element-${view.id}`}>
                  {boundElementSuffix}
                </span>
              )}
              {levelSuffix && (
                <span className="min-w-0 max-w-[35%] shrink truncate text-[11px] text-muted-foreground" data-testid={`view-level-${view.id}`}>
                  {levelSuffix}
                </span>
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {onSheet
              ? `${tooltipHeading} · ${viewTypeLabel}. On sheet ${onSheet}. Click to open it in a tab.${canEdit ? ' Rename it from the menu.' : ''}`
              : canEdit
                ? `${tooltipHeading} · ${viewTypeLabel}. Click to open it in a tab. Rename it from the menu, or drag it onto an open sheet.`
                : `${tooltipHeading} · ${viewTypeLabel}. Click to open it in a tab.`}
          </TooltipContent>
        </Tooltip>
      )}
      {staleReason && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge
              variant="destructive"
              className="shrink-0 px-1.5 py-0 text-[10px]"
              data-testid={`view-stale-badge-${view.id}`}
            >
              Stale
            </Badge>
          </TooltipTrigger>
          <TooltipContent>{staleReason}</TooltipContent>
        </Tooltip>
      )}
      {onSheet && (
        <Badge variant="outline" className="shrink-0 border-0 px-0.5 py-0 text-[10px] text-muted-foreground">
          {onSheet}
        </Badge>
      )}
      <ItemActions className={ROW_ACTIONS}>
        <RowMenu
          label={`Actions for view ${view.name}`}
          canEdit={canEdit}
          blockedReason={blockedReason}
          items={[
            { label: 'Rename…', onSelect: () => beginInlineRename() },
            { label: 'Duplicate', onSelect: () => onRequest({ kind: 'duplicate_view', view }) },
            ...(view.viewType === 'detail' ? [{ label: 'Save as reusable detail…', onSelect: () => onRequest({ kind: 'save_detail', view }) }] : []),
            ...(view.viewType === 'detail' && (view.props as { detailSource?: unknown } | undefined)?.detailSource ? [{ label: 'Library revision…', onSelect: () => onRequest({ kind: 'detail_revision', view }) }] : []),
            { label: 'Delete…', destructive: true, onSelect: () => onRequest({ kind: 'delete_view', view }) },
          ]}
        />
      </ItemActions>
    </Item>
  )
}

function SheetRow({
  sheet,
  viewCount,
  active,
  canEdit,
  blockedReason,
  onOpen,
  onRequest,
}: {
  sheet: Sheet
  viewCount: number
  active: boolean
  canEdit: boolean
  blockedReason: string
  onOpen: () => void
  onRequest: (request: PanelRequest) => void
}) {
  const fullName = sheet.title ? `${sheet.number} — ${sheet.title}` : sheet.number
  return (
    <Item size="xs" className={cn(ROW_CLASS, active && ACTIVE_ROW)} data-testid={`sheet-row-${sheet.number}`}>
      <TooltipHint text={fullName}>
        <Button
          variant="ghost"
          size="sm"
          className="h-auto min-h-8 min-w-0 flex-1 justify-start gap-2 overflow-hidden px-1 py-1.5 text-xs font-normal hover:bg-transparent"
          aria-current={active ? 'page' : undefined}
          onClick={onOpen}
        >
          <span className={cn('shrink-0 font-mono text-xs font-semibold', active && 'text-(--mutiny-text)')}>{sheet.number}</span>
          <span className={cn("line-clamp-2 min-w-0 flex-1 text-left text-[11px] leading-[14px] whitespace-normal", !active && 'text-muted-foreground')}>{sheet.title}</span>
        </Button>
      </TooltipHint>
      <TooltipHint text={`${viewCount} ${viewCount === 1 ? 'view' : 'views'} placed`}>
        <span className="shrink-0 px-0.5 text-[10px] text-muted-foreground tabular-nums" aria-label={`${viewCount} views placed`}>
          {viewCount}
        </span>
      </TooltipHint>
      <ItemActions className={ROW_ACTIONS}>
        <SheetRowMenu sheet={sheet} canEdit={canEdit} blockedReason={blockedReason} onRequest={onRequest} />
      </ItemActions>
    </Item>
  )
}

function SheetRowMenu({
  sheet,
  canEdit,
  blockedReason,
  onRequest,
}: {
  sheet: Sheet
  canEdit: boolean
  blockedReason: string
  onRequest: Parameters<typeof ViewsSheetsPanel>[0]['onRequest']
}) {
  const stored = sheet.props?.discipline?.trim() || ''
  const current = stored || SHEET_DISCIPLINE_NONE
  const choices = sheetDisciplineChoices(stored ? [stored] : [])
  const browserGroup = sheet.props?.group?.trim() ?? ''
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`Actions for sheet ${sheet.number}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {!canEdit && <DropdownMenuLabel className="max-w-56 text-xs font-normal text-muted-foreground">{blockedReason}</DropdownMenuLabel>}
        <DropdownMenuGroup>
          <DropdownMenuItem disabled={!canEdit} data-testid={`sheet-properties-${sheet.number}`} onSelect={() => onRequest({ kind: 'edit_sheet', sheet })}>
            Properties and title block…
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={!canEdit} data-testid={`sheet-category-${sheet.number}`}>
              Category
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {browserGroup ? (
                <DropdownMenuLabel className="max-w-56 text-xs font-normal text-muted-foreground" data-testid={`sheet-category-group-note-${sheet.number}`}>
                  Browser group &ldquo;{browserGroup}&rdquo; is the heading. Change it in Properties.
                </DropdownMenuLabel>
              ) : null}
              <DropdownMenuRadioGroup
                value={current}
                onValueChange={(value) => onRequest({ kind: 'set_sheet_discipline', sheet, discipline: value === SHEET_DISCIPLINE_NONE ? null : value })}
              >
                <DropdownMenuRadioItem value={SHEET_DISCIPLINE_NONE} disabled={!canEdit} data-testid={`sheet-category-${sheet.number}-none`}>
                  None (Other)
                </DropdownMenuRadioItem>
                {choices.map((d) => (
                  <DropdownMenuRadioItem key={d.value} value={d.value} disabled={!canEdit} data-testid={`sheet-category-${sheet.number}-${d.value}`}>
                    {d.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem disabled={!canEdit} onSelect={() => onRequest({ kind: 'arrange_sheet', sheet })}>
            Arrange views…
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!canEdit} onSelect={() => onRequest({ kind: 'sheet_revisions', sheet })}>
            Revisions…
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!canEdit} className="text-danger-600" onSelect={() => onRequest({ kind: 'delete_sheet', sheet })}>
            Delete…
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function RowMenu({ label, canEdit, blockedReason, items }: { label: string; canEdit: boolean; blockedReason: string; items: ReadonlyArray<{ label: string; destructive?: boolean; onSelect: () => void }> }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={label}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {!canEdit && <DropdownMenuLabel className="max-w-56 text-xs font-normal text-muted-foreground">{blockedReason}</DropdownMenuLabel>}
        <DropdownMenuGroup>
          {items.map((item) => (
            <DropdownMenuItem key={item.label} disabled={!canEdit} className={item.destructive ? 'text-danger-600' : undefined} onSelect={item.onSelect}>
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
