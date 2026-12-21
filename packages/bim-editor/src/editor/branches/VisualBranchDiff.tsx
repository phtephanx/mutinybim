'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  asRevision,
  branchModelId,
  compareModelSnapshots,
  findImpactedSheets,
  unitSystemOf,
  type BimElement,
  type BranchRef,
  type ImpactedSheet,
  type ModelDiffSummary,
  type ModelState,
} from '@permitzip/bim-kernel'
import { STATE_AT_MAX_IDS } from '@permitzip/bim-sync/branch-limits'
import { NativeSelect } from '@permitzip/bim-ui'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import { ArrowLeftRight, Eye, FileText, Focus, GitCompare, X } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Dialog, DialogContent, DialogTitle } from '../../ui/dialog'
import { Button } from '../../ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../ui/empty'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Spinner } from '../../ui/spinner'
import { applyElementOverrides, buildDiffSolids } from './diff-solids'
import { comparisonSheets, onComparedSource, readPinnedComparison, reviewFields, type PinnedBranchComparison } from './pinned-comparison'
import { SheetDiffViewer, type SheetDiffMode } from './SheetDiffViewer'
import { ask, type BranchChannel } from './useBranches'

export type { PinnedBranchComparison }

export type VisualCompareViewer = Pick<
  ModelViewer3D,
  'setRedlineComparison' | 'setRedlineComparisonSide' | 'setHighlight' | 'setFocusIsolation' | 'frameElements'
> & Partial<Pick<ModelViewer3D, 'frameRedlineComparison'>>

type CompareTarget =
  | { readonly kind: 'main'; readonly label: string }
  | { readonly kind: 'branch'; readonly branchId: string; readonly label: string }

type CompareLoadState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly message: string }
  | {
      readonly status: 'ready'
      readonly targetRevision: number
      readonly diff: ModelDiffSummary
      readonly beforeElements: Readonly<Record<string, BimElement | null>>
      readonly afterElements: Readonly<Record<string, BimElement | null>>
      readonly truncated: boolean
    }

const MAIN_VALUE = '__main__'
const SIDES = [
  { side: 'both', label: 'Both' },
  { side: 'before', label: 'Base' },
  { side: 'after', label: 'Target' },
] as const

export interface VisualBranchDiffProps {
  readonly channel: BranchChannel | null
  readonly connected: boolean
  readonly model: ModelState | null
  readonly currentBranch: BranchRef | null
  readonly branches: readonly BranchRef[]
  readonly viewer: VisualCompareViewer | null
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onShowInModel: (ids: readonly string[], label?: string) => void
  readonly onOpenSheet?: (sheetId: string) => void
  /** Render flush inside the right-hand `]` ResizableSideRail instead of as a floating pop-out. */
  readonly docked?: boolean
  /** Canvas overlay mount element where `SheetDiffViewer` renders so it isn't clipped by the rail. */
  readonly overlayHost?: HTMLElement | null
  /** Live pixel width of the docked right-hand `]` rail for `SheetDiffViewer` layout. */
  readonly rightInsetPx?: number
  /** Optional pre-selected branch id when opened from the Branch & History Graph. */
  readonly initialCompareBranchId?: string | null
  readonly pinned?: PinnedBranchComparison | null
  /** From the project desk, hand off the pinned comparison to the model canvas. */
  readonly onCompare?: (comparison: PinnedBranchComparison) => void
  readonly onComment?: (kind: 'element' | 'sheet', id: string, label: string) => void
}

export function VisualBranchDiff(props: VisualBranchDiffProps) {
  const { pinned, connected, channel, model, currentBranch, branches } = props
  if (!pinned || !props.open) return <Comparison {...props} />
  if (!connected || !onComparedSource(pinned, model, currentBranch, branches, channel)) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
        Open {pinned.branchName} at revision {pinned.branchHead} to compare these changes. If it has moved, refresh the pull request.
        {!props.onCompare && <Button size="sm" variant="outline" onClick={() => props.onOpenChange(false)}>Close comparison</Button>}
      </div>
    )
  }
  const key = JSON.stringify([pinned.id, model?.modelId, pinned.branchHead, pinned.targetId, pinned.mainHead])
  return <Comparison key={key} {...props} />
}

const RECORDS_PER_PAGE = 100

function Comparison({
  channel,
  connected,
  model,
  currentBranch,
  branches,
  viewer,
  open,
  onOpenChange,
  onShowInModel,
  onOpenSheet,
  docked = false,
  overlayHost = null,
  rightInsetPx = 0,
  initialCompareBranchId = null,
  pinned,
  onCompare,
  onComment,
}: VisualBranchDiffProps) {
  const allTargets = useMemo<readonly { readonly value: string; readonly target: CompareTarget }[]>(() => {
    const list: { value: string; target: CompareTarget }[] = [{ value: MAIN_VALUE, target: { kind: 'main', label: 'Main' } }]
    const openBranches = branches.filter((b) => b.state === 'open')
    // Put branches with actual edits (headRevision > baseRevision) first so opening Compare shows a real diff immediately.
    openBranches.sort((a, b) => {
      const aHead = (a as { headRevision?: number }).headRevision
      const bHead = (b as { headRevision?: number }).headRevision
      const aChanged = typeof aHead === 'number' ? aHead > a.baseRevision : false
      const bChanged = typeof bHead === 'number' ? bHead > b.baseRevision : false
      if (aChanged !== bChanged) return aChanged ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const b of openBranches) {
      list.push({ value: b.branchId, target: { kind: 'branch', branchId: b.branchId, label: b.name } })
    }
    return list
  }, [branches])

  const defaultBaseValue = MAIN_VALUE
  const defaultCompareValue = useMemo(() => {
    if (currentBranch) return currentBranch.branchId
    return allTargets.find((t) => t.value !== MAIN_VALUE)?.value ?? MAIN_VALUE
  }, [allTargets, currentBranch])

  const [baseValue, setBaseValue] = useState<string>('')
  const [pickedValue, setPickedValue] = useState<string>(initialCompareBranchId ?? '')
  const userPickedRef = useRef(Boolean(initialCompareBranchId))
  const autoProbedRef = useRef(false)

  useEffect(() => {
    if (initialCompareBranchId) {
      userPickedRef.current = true
      setBaseValue(MAIN_VALUE)
      setPickedValue(initialCompareBranchId)
      setActiveSheetId(null)
      setFocusRequest(null)
    }
  }, [initialCompareBranchId])
  const activeBase = useMemo(
    () => allTargets.find((o) => o.value === baseValue) ?? allTargets.find((o) => o.value === defaultBaseValue) ?? allTargets[0] ?? null,
    [allTargets, baseValue, defaultBaseValue],
  )
  const activeOption = useMemo(
    () =>
      allTargets.find((o) => o.value === pickedValue && o.value !== activeBase?.value) ??
      allTargets.find((o) => o.value === defaultCompareValue && o.value !== activeBase?.value) ??
      allTargets.find((o) => o.value !== activeBase?.value) ??
      null,
    [allTargets, pickedValue, defaultCompareValue, activeBase],
  )
  const options = useMemo(
    () => allTargets.filter((o) => o.value !== activeBase?.value),
    [allTargets, activeBase],
  )
  const [side, setSide] = useState<(typeof SIDES)[number]['side']>('both')
  const [sheetMode, setSheetMode] = useState<SheetDiffMode>('overlay')
  const [isolate, setIsolate] = useState(true)
  const [nonce, setNonce] = useState(0)
  const [liveLoad, setLoad] = useState<CompareLoadState>({ status: 'idle' })
  const [saved, setSaved] = useState<{ channel: BranchChannel; nonce: number; result: CompareLoadState } | null>(null)
  const load = useMemo<CompareLoadState>(
    () => (pinned ? (saved?.channel === channel && saved.nonce === nonce ? saved.result : { status: 'loading' as const }) : liveLoad),
    [pinned, saved, channel, nonce, liveLoad],
  )
  useEffect(() => {
    if (!open || !pinned || !channel) return
    const controller = new AbortController()
    readPinnedComparison(channel, pinned, controller.signal).then(result => {
      if (!controller.signal.aborted) setSaved({ channel, nonce, result })
    }, err => {
      if (!controller.signal.aborted) setSaved({ channel, nonce, result: { status: 'error', message: err instanceof Error ? err.message : 'Could not load the saved revisions.' } })
    })
    return () => controller.abort()
  }, [open, channel, pinned, nonce])
  const [activeSheetId, setActiveSheetId] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState<{ readonly elementId: string; readonly nonce: number } | null>(null)

  const retry = useCallback(() => setNonce((n) => n + 1), [])

  const handleSelectBase = useCallback((value: string) => {
    userPickedRef.current = true
    setBaseValue(value)
    setActiveSheetId(null)
    setFocusRequest(null)
  }, [])

  const handleSelectOption = useCallback((value: string) => {
    userPickedRef.current = true
    setPickedValue(value)
    setActiveSheetId(null)
    setFocusRequest(null)
  }, [])

  const handleSwapSides = useCallback(() => {
    if (!activeBase || !activeOption) return
    userPickedRef.current = true
    setBaseValue(activeOption.value)
    setPickedValue(activeBase.value)
    setActiveSheetId(null)
    setFocusRequest(null)
  }, [activeBase, activeOption])

  // Reset auto-probe whenever drawer closes
  useEffect(() => {
    if (!open) {
      userPickedRef.current = false
      autoProbedRef.current = false
      setActiveSheetId(null)
      setFocusRequest(null)
    }
  }, [open])

  useEffect(() => {
    if (pinned) return
    if (!open || !connected || !channel || !model || !activeBase || !activeOption) {
      setLoad({ status: 'idle' })
      return
    }
    let live = true
    setLoad({ status: 'loading' })
    const toEndpoint = (t: CompareTarget) =>
      t.kind === 'main'
        ? ({ model: 'main' as const, revision: 'head' as const })
        : ({ branchId: t.branchId, revision: 'head' as const })
    const isCurrentSession = (t: CompareTarget) =>
      (t.kind === 'main' && !currentBranch) || (t.kind === 'branch' && currentBranch?.branchId === t.branchId)
    const stateModelOf = (t: CompareTarget) => (t.kind === 'main' ? ('main' as const) : ({ branchId: t.branchId }))

    const fromMsg = toEndpoint(activeBase.target)
    const toMsg = isCurrentSession(activeOption.target) ? ('head' as const) : toEndpoint(activeOption.target)

    ask(channel, { type: 'changed_between', from: fromMsg, to: toMsg }, 'changed_between_result')
      .then(async (changed) => {
        if (!live) return
        const ids = changed.ids.slice(0, STATE_AT_MAX_IDS)
        const truncated = changed.ids.length > STATE_AT_MAX_IDS
        if (ids.length === 0) {
          if (!userPickedRef.current && !autoProbedRef.current && options.length > 1) {
            autoProbedRef.current = true
            for (const candidate of options) {
              if (candidate.value === activeOption.value) continue
              const cTo = isCurrentSession(candidate.target) ? ('head' as const) : toEndpoint(candidate.target)
              try {
                const probe = await ask(channel, { type: 'changed_between', from: fromMsg, to: cTo }, 'changed_between_result')
                if (!live) return
                if (probe.ids.length > 0) {
                  setPickedValue(candidate.value)
                  return
                }
              } catch {
                // ignore individual branch probe errors
              }
            }
          }
          setLoad({
            status: 'ready',
            targetRevision: model.revision,
            diff: { added: [], modified: [], removed: [], counts: { added: 0, modified: 0, removed: 0, total: 0 }, changedIds: [] },
            beforeElements: {},
            afterElements: {},
            truncated: false,
          })
          return
        }
        const readSide = async (t: CompareTarget): Promise<{ readonly revision: number; readonly elements: Readonly<Record<string, BimElement | null>> }> => {
          if (isCurrentSession(t)) {
            const slice: Record<string, BimElement | null> = {}
            for (const id of ids) slice[id] = model.elements[id] ?? null
            return { revision: Number(model.revision), elements: slice }
          }
          const res = await ask(channel, { type: 'state_at', model: stateModelOf(t), revision: 'head', ids }, 'state_at_result')
          return { revision: res.revision, elements: res.elements }
        }
        const [leftSnap, rightSnap] = await Promise.all([readSide(activeBase.target), readSide(activeOption.target)])
        if (!live) return
        const diff = compareModelSnapshots(leftSnap.elements, rightSnap.elements, ids)
        setLoad({
          status: 'ready',
          targetRevision: rightSnap.revision,
          diff,
          beforeElements: leftSnap.elements,
          afterElements: rightSnap.elements,
          truncated,
        })
      })
      .catch((err: unknown) => {
        if (!live) return
        setLoad({ status: 'error', message: err instanceof Error ? err.message : 'Could not compare branches.' })
      })
    return () => {
      live = false
    }
  }, [open, connected, channel, model, activeBase, activeOption, currentBranch, nonce, options, pinned])

  // For multi-batch reviews, list the union immediately. Projecting thousands of
  // changes onto every viewport can otherwise block even opening the sheet list.
  const onDemand = !!pinned && load.status === 'ready' && load.diff.counts.total > STATE_AT_MAX_IDS
  const { beforeModel, afterModel, impactedSheets } = useMemo<{
    readonly beforeModel: ModelState | null
    readonly afterModel: ModelState | null
    readonly impactedSheets: readonly ImpactedSheet[]
  }>(() => {
    if (!open || !model || load.status !== 'ready' || (!pinned && load.diff.changedIds.length === 0)) {
      return { beforeModel: null, afterModel: null, impactedSheets: [] }
    }
    const base = applyElementOverrides(model, load.beforeElements, load.diff.changedIds)
    const before = pinned && currentBranch ? {
      ...base, revision: asRevision(pinned.mainHead),
      modelId: pinned.targetId === null ? currentBranch.baseModelId : branchModelId(currentBranch.baseModelId, pinned.targetId),
    } : base
    const after = pinned ? model : applyElementOverrides(model, load.afterElements, load.diff.changedIds)
    const impacted = onDemand ? [] : findImpactedSheets(before, after, load.diff)
    return {
      beforeModel: before, afterModel: after,
      impactedSheets: pinned ? comparisonSheets(before, after, impacted) : impacted,
    }
  }, [open, model, load, pinned, currentBranch, onDemand])

  const activeSheet = useMemo(() => {
    const sheet = activeSheetId ? impactedSheets.find(s => s.sheetId === activeSheetId) : null
    if (!sheet || !onDemand || !beforeModel || !afterModel || load.status !== 'ready') return sheet ?? null
    return findImpactedSheets(beforeModel, afterModel, load.diff, { sheetId: sheet.sheetId })[0] ?? sheet
  }, [activeSheetId, impactedSheets, onDemand, beforeModel, afterModel, load])

  const solids = useMemo(() => {
    if (!open || !model || onCompare || load.status !== 'ready' || load.diff.changedIds.length === 0) return null
    return buildDiffSolids(model, load.beforeElements, load.afterElements, load.diff.changedIds)
  }, [open, model, load, onCompare])

  useLayoutEffect(() => {
    if (!viewer) return
    if (!open || load.status !== 'ready' || load.diff.changedIds.length === 0) {
      viewer.setRedlineComparison(null)
      viewer.setHighlight(null)
      if (isolate) viewer.setFocusIsolation(null)
      return
    }
    const idSet = new Set(load.diff.changedIds)
    viewer.setRedlineComparison(solids && solids.geometricCount > 0 ? { before: solids.before, after: solids.after } : null)
    // Do not paint blue hover highlight over the crimson Base / emerald Target diff overlays.
    viewer.setHighlight(null)
    if (isolate && (!pinned || solids?.geometricCount)) viewer.setFocusIsolation(idSet)
    else viewer.setFocusIsolation(null)
    return () => {
      viewer.setRedlineComparison(null)
      viewer.setHighlight(null)
      viewer.setFocusIsolation(null)
    }
  }, [viewer, open, load, solids, isolate, pinned])

  useLayoutEffect(() => {
    if (!viewer || !open) return
    viewer.setRedlineComparisonSide(side)
  }, [viewer, open, side])

  const frameComparison = useCallback(async (focusIds?: readonly string[]) => {
    if (!viewer || load.status !== 'ready' || !load.diff.changedIds.length) return
    if (focusIds?.length && await viewer.frameElements(focusIds, true)) return
    // Frame the union of both outlines. The current model alone can omit
    // removed elements and the former location of a moved wall.
    if (pinned && solids?.after.length && viewer.frameRedlineComparison) {
      const proposed = [...new Set(solids.after.map(s => s.elementId))]
      if (await viewer.frameRedlineComparison(proposed)) return
    }
    await viewer.frameElements(load.diff.changedIds, true)
  }, [viewer, load, pinned, solids])

  useEffect(() => {
    if (!pinned || !viewer || !open || load.status !== 'ready') return
    const frame = requestAnimationFrame(() => { void frameComparison(pinned.focusIds) })
    return () => cancelAnimationFrame(frame)
  }, [pinned, viewer, open, load, frameComparison, rightInsetPx])

  const frameAllChanges = useCallback(() => {
    if (load.status !== 'ready' || load.diff.changedIds.length === 0) return
    setActiveSheetId(null)
    if (!pinned) onShowInModel(load.diff.changedIds, `Branch diff (${load.diff.counts.total})`)
    void frameComparison()
  }, [load, pinned, onShowInModel, frameComparison])

  const allRows = useMemo(() => load.status === 'ready' ? [...load.diff.added, ...load.diff.modified, ...load.diff.removed] : [], [load])
  // Only page the list. Sheet impact, 3D and totals always use the entire pinned diff.
  const [recordPage, setRecordPage] = useState(0)

  if (!open) return null

  const baseLabel = pinned?.targetName ?? activeBase?.target.label ?? 'Main'
  const targetLabel = pinned?.branchName ?? activeOption?.target.label ?? 'Branch'
  const pages = pinned ? Math.ceil(allRows.length / RECORDS_PER_PAGE) : 1
  const page = Math.min(recordPage, Math.max(0, pages - 1))
  const visibleRows = pages > 1 ? allRows.slice(page * RECORDS_PER_PAGE, (page + 1) * RECORDS_PER_PAGE) : allRows

  const currentSheet = activeSheet && afterModel?.elements[activeSheet.sheetId]
  const sheetOverlay =
    activeSheet && beforeModel && afterModel ? (
      <SheetDiffViewer
        sheet={activeSheet}
        beforeModel={beforeModel}
        afterModel={afterModel}
        baseLabel={baseLabel}
        targetLabel={targetLabel}
        mode={sheetMode}
        onModeChange={(m) => {
          setSheetMode(m)
          if (m === 'overlay') setSide('both')
          else if (m === 'before') setSide('before')
          else if (m === 'after') setSide('after')
        }}
        focusRequest={focusRequest}
        rightInsetPx={pinned ? 0 : docked ? rightInsetPx : 408}
        closeLabel={onCompare ? 'Back to changes' : 'Back to model'}
        onClose={() => {
          setActiveSheetId(null)
          setFocusRequest(null)
        }}
        {...(onOpenSheet && (!pinned || currentSheet?.kind === 'sheet' && !currentSheet.deleted)
          ? {
              onOpenSheet: (sheetId: string) => {
                setActiveSheetId(null)
                onOpenSheet(sheetId)
              },
            }
          : {})}
      />
    ) : null

  return (
    <>
      {sheetOverlay && pinned ? (
        <Dialog open onOpenChange={next => { if (!next) setActiveSheetId(null) }}>
          <DialogContent className="h-[94dvh] w-[96vw] max-w-none overflow-hidden p-0 [&>button]:hidden" aria-describedby={undefined}>
            <DialogTitle className="sr-only">Compare sheet {activeSheet?.number}</DialogTitle>
            {sheetOverlay}
          </DialogContent>
        </Dialog>
      ) : sheetOverlay && overlayHost ? createPortal(sheetOverlay, overlayHost) : sheetOverlay}

      <aside
        aria-label="Visual branch comparison"
        data-testid="visual-branch-diff-drawer"
        className={
          docked
            ? 'flex min-h-0 flex-1 flex-col text-foreground'
            : 'pointer-events-auto absolute right-3 top-3 z-30 flex max-h-[82vh] w-96 flex-col rounded-md border border-border bg-background text-foreground shadow-md'
        }
      >
        {!onCompare && <div className={docked ? 'flex items-center justify-between gap-2 border-b border-border pb-2' : 'flex items-center justify-between gap-2 border-b border-border px-3 py-2'}>
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <GitCompare className="size-4 text-muted-foreground" aria-hidden />
            <span>{pinned ? 'Pull request comparison' : 'Compare branches'}</span>
          </div>
          <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)} aria-label="Close branch comparison">
            <X className="size-4" />
          </Button>
        </div>}

        <div className={docked ? 'flex flex-col gap-2 border-b border-border py-2 text-xs' : 'flex flex-col gap-2 border-b border-border px-3 py-2 text-xs'}>
          {pinned ? (
            <>
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-medium [overflow-wrap:anywhere]">
                <span>Before · {pinned.targetName} Rev {pinned.mainHead}</span>
                <span>After · {pinned.branchName} Rev {pinned.branchHead}</span>
              </div>
              {onCompare ? (
                <Button size="sm" className="self-start" disabled={load.status !== 'ready' || !load.diff.changedIds.length}
                  data-testid="pull-request-compare-3d" onClick={() => onCompare(pinned)}>
                  <GitCompare aria-hidden /> Compare in 3D
                </Button>
              ) : (
                <div className="flex flex-wrap gap-1" role="group" aria-label="Comparison outlines">
                  {solids && load.status === 'ready' && solids.geometricCount < load.diff.counts.total && (
                    <p className="w-full text-muted-foreground">
                      {solids.geometricCount} of {load.diff.counts.total} changes have 3D outlines. Review the remaining records below.
                    </p>
                  )}
                  {SIDES.map(({ side: value }) => (
                    <Button key={value} size="sm" variant={side === value ? 'secondary' : 'outline'} aria-pressed={side === value}
                      onClick={() => { setSide(value); setSheetMode(value === 'both' ? 'overlay' : value) }}>
                      {value === 'before' ? 'Before' : value === 'after' ? 'After' : 'Both'}
                    </Button>
                  ))}
                  <Button size="sm" variant="outline" onClick={frameAllChanges} disabled={load.status !== 'ready'}>
                    <Focus aria-hidden /> Frame
                  </Button>
                  <Button size="sm" variant="outline" aria-pressed={isolate} onClick={() => setIsolate(!isolate)}>
                    {isolate ? 'Show context' : 'Isolate changes'}
                  </Button>
                </div>
              )}
            </>
          ) : allTargets.length < 2 ? (
            <p className="text-muted-foreground">No other open working copies to compare yet. Create a branch to compare changes.</p>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Base</span>
                  <Select value={activeBase?.value ?? ''} onValueChange={handleSelectBase}>
                    <SelectTrigger className="h-7 flex-1 text-xs" aria-label="Base" data-testid="visual-branch-diff-base">
                      <SelectValue placeholder="Choose base" />
                    </SelectTrigger>
                    <SelectContent>
                      {allTargets.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.target.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 shrink-0 px-0"
                    onClick={handleSwapSides}
                    title="Swap base and compare branches"
                    aria-label="Swap base and compare branches"
                    data-testid="visual-branch-diff-swap"
                  >
                    <ArrowLeftRight className="size-3.5" aria-hidden />
                  </Button>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-14 shrink-0 text-[11px] text-muted-foreground">Compare</span>
                  <Select value={activeOption?.value ?? ''} onValueChange={handleSelectOption}>
                    <SelectTrigger className="h-7 flex-1 text-xs" aria-label="Compare" data-testid="visual-branch-diff-select">
                      <SelectValue placeholder="Choose branch" />
                    </SelectTrigger>
                    <SelectContent>
                      {options.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.target.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                <span className="truncate">
                  {baseLabel} → <strong className="font-medium text-foreground">{targetLabel}</strong>
                </span>
                {load.status === 'ready' ? <span>Rev {load.targetRevision}</span> : null}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <div className="flex items-center gap-1" role="group" aria-label="Comparison outlines">
                  {SIDES.map(({ side: value, label }) => (
                    <Button
                      key={value}
                      type="button"
                      size="sm"
                      variant={side === value ? 'secondary' : 'outline'}
                      className="h-6 px-2 text-xs"
                      aria-pressed={side === value}
                      onClick={() => {
                        setSide(value)
                        if (activeSheetId) {
                          setSheetMode(value === 'both' ? 'overlay' : value)
                        }
                      }}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-xs"
                    disabled={load.status !== 'ready' || load.diff.changedIds.length === 0}
                    onClick={frameAllChanges}
                    data-testid="visual-branch-diff-frame"
                  >
                    <Focus className="mr-1 size-3" aria-hidden />
                    Frame
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={isolate ? 'secondary' : 'outline'}
                    className="h-6 px-2 text-xs"
                    aria-pressed={isolate}
                    onClick={() => {
                      const next = !isolate
                      setIsolate(next)
                      if (next && load.status === 'ready' && load.diff.changedIds.length > 0) {
                        setActiveSheetId(null)
                        if (viewer) void viewer.frameElements(load.diff.changedIds, true)
                      }
                    }}
                    data-testid="visual-branch-diff-isolate"
                  >
                    <Eye className="mr-1 size-3" aria-hidden />
                    {isolate ? 'Showing changed' : 'Isolate'}
                  </Button>
                </div>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block size-2 rounded-xs bg-danger-600" /> Base
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block size-2 rounded-xs bg-success-600" /> Target
                </span>
                <span className="ml-auto text-[10px]">3D overlays · Click a sheet below for sheet diff</span>
              </div>
            </>
          )}
        </div>

        <div className={docked ? 'flex w-full min-w-0 flex-col gap-3 pt-2.5 text-xs' : 'min-h-0 flex-1 overflow-y-auto overflow-x-hidden'}>
          <div className={docked ? 'flex w-full min-w-0 flex-col gap-3 text-xs' : 'flex w-full min-w-0 flex-col gap-3 p-3 text-xs'}>
            {load.status === 'loading' ? (
              <div className="flex items-center gap-2 py-4 text-muted-foreground">
                <Spinner />
                <span>Comparing model records…</span>
              </div>
            ) : load.status === 'error' ? (
              <Alert variant="destructive">
                <AlertTitle>Comparison unavailable</AlertTitle>
                <AlertDescription>{load.message}</AlertDescription>
                <AlertAction>
                  <Button type="button" size="sm" variant="outline" onClick={retry}>
                    Retry
                  </Button>
                </AlertAction>
              </Alert>
            ) : load.status === 'ready' && !pinned && load.diff.counts.total === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>No differences</EmptyTitle>
                  <EmptyDescription>Both copies currently match on every compared element.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : load.status === 'ready' ? (
              <>
                <div className="flex flex-wrap items-center gap-1.5" data-testid="visual-branch-diff-counts">
                  <Badge variant="secondary">+{load.diff.counts.added} added</Badge>
                  <Badge variant="outline">~{load.diff.counts.modified} modified</Badge>
                  <Badge variant="destructive">-{load.diff.counts.removed} removed</Badge>
                </div>

                {/* Impacted Sheets — engineering legal documents affected by this diff */}
                <div className="flex flex-col gap-1.5" data-testid="visual-branch-diff-impacted-sheets">
                  <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <FileText className="size-3.5" aria-hidden />
                      {pinned ? 'Sheets' : 'Impacted sheets'} ({impactedSheets.length})
                    </span>
                    {activeSheet ? (
                      <Button type="button" size="sm" variant="ghost" className="h-5 px-1.5 text-[11px]" onClick={() => setActiveSheetId(null)}>
                        Exit sheet diff
                      </Button>
                    ) : null}
                  </div>
                  {impactedSheets.length === 0 ? (
                    <p className="rounded-md border border-dashed border-border px-2 py-1.5 text-[11px] text-muted-foreground">
                      {pinned ? 'Neither revision has sheets.' : 'No placed sheets reference these changed elements.'}
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1">
                      {impactedSheets.map((s) => {
                        const isOpenSheet = activeSheetId === s.sheetId
                        return (
                          <div key={s.sheetId} className="flex min-w-0 items-center gap-1">
                            <Button
                              type="button"
                              variant={isOpenSheet ? 'secondary' : 'outline'}
                              size="sm"
                              className="h-auto min-w-0 flex-1 flex-col items-start gap-0.5 overflow-hidden whitespace-normal px-2 py-1.5 text-left"
                              onClick={() => {
                                setActiveSheetId(isOpenSheet ? null : s.sheetId)
                                setFocusRequest(null)
                              }}
                              data-testid={`impacted-sheet-${s.number}`}
                            >
                              <div className="flex w-full min-w-0 items-center justify-between gap-2">
                                <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                                  <span className="font-mono">{s.number}</span> · {s.name}
                                </span>
                                <Badge variant={isOpenSheet ? 'default' : 'secondary'} className="shrink-0 text-[10px]">
                                  {isOpenSheet ? 'Viewing diff' : 'Sheet diff'}
                                </Badge>
                              </div>
                              <span className="w-full truncate text-[11px] font-normal text-muted-foreground">
                                {onDemand ? 'Open to compare revisions' : s.reasons[0] ?? (s.changedElementIds.length ? `${s.changedElementIds.length} changed element(s)` : 'No changes identified')}
                              </span>
                            </Button>
                            {onComment && <Button size="sm" variant="ghost" onClick={() => onComment('sheet', s.sheetId, s.number)}>Comment</Button>}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {load.truncated ? (
                  <p className="text-[11px] text-muted-foreground">Showing the first {STATE_AT_MAX_IDS.toLocaleString('en-US')} changed records.</p>
                ) : null}

                <div className="flex flex-col gap-1.5">
                  <div className="text-[11px] font-medium text-muted-foreground">
                    Changed records ({allRows.length})
                  </div>
                  {pages > 1 && (
                    <NativeSelect aria-label="Changed record range" value={page} onChange={event => setRecordPage(Number(event.target.value))}>
                      {Array.from({ length: pages }, (_, index) => (
                        <option key={index} value={index}>
                          Records {index * RECORDS_PER_PAGE + 1}–{Math.min((index + 1) * RECORDS_PER_PAGE, allRows.length)}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                  {visibleRows.map((row) => (
                    <div key={row.id} className="rounded-md border border-border p-2" data-testid="visual-branch-diff-row">
                      <div className="flex items-center justify-between gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-auto min-w-0 flex-1 justify-start px-1 py-0.5 text-left text-xs font-medium"
                          onClick={() => {
                            if (pinned && row.kind === 'sheet') {
                              setActiveSheetId(row.id)
                              setFocusRequest(null)
                            } else if (activeSheetId) {
                              setFocusRequest((prev) => ({ elementId: row.id, nonce: (prev?.nonce ?? 0) + 1 }))
                            } else if (onCompare && pinned) {
                              onCompare({ ...pinned, focusIds: [row.id] })
                            } else {
                              onShowInModel([row.id], `${row.label} (${row.status})`)
                            }
                          }}
                        >
                          <span className="truncate">{row.label}</span>
                        </Button>
                        {onComment && <Button size="sm" variant="ghost" onClick={() => onComment(row.kind === 'sheet' ? 'sheet' : 'element', row.id, row.label)}>Comment</Button>}
                        <Badge variant={row.status === 'removed' ? 'destructive' : row.status === 'added' ? 'secondary' : 'outline'}>
                          {row.status}
                        </Badge>
                      </div>
                      <div className="px-1 text-[11px] text-muted-foreground">
                        {row.kind}{!pinned && <> · <code>{row.id}</code></>}
                      </div>
                      {row.fields.length > 0 ? (
                        <ul className="mt-1.5 space-y-1 border-t border-border pt-1.5 px-1 text-[11px]">
                          {(pinned ? reviewFields(row.fields, unitSystemOf(model)) : row.fields).slice(0, 5).map((f) => (
                            <li key={f.path} className="break-words first-letter:uppercase">
                              <span className="font-medium text-foreground">{f.path}</span>:{' '}
                              <span className="text-muted-foreground line-through">{f.before}</span> →{' '}
                              <span className="text-foreground">{f.after}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </aside>
    </>
  )
}
