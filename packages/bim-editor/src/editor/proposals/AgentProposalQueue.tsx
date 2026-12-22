'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  findImpactedSheets,
  type ImpactedSheet,
  type ModelState,
} from '@permitzip/bim-kernel'
import { Check, Eye, FileText, Focus, GitBranch, Inbox, MessageSquareWarning, RefreshCw, X, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { readAnswer } from '../../contracts/read-answer'
import { actionReply } from './schemas'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../ui/empty'
import { Spinner } from '../../ui/spinner'
import { Textarea } from '../../ui/textarea'
import { applyElementOverrides, buildDiffSolids } from '../branches/diff-solids'
import { SheetDiffViewer, type SheetDiffMode } from '../branches/SheetDiffViewer'
import type { VisualCompareViewer } from '../branches/VisualBranchDiff'
import {
  useAgentProposalQueue,
  type QueuedAgentProposal,
  type UseAgentProposalQueueResult,
} from './use-agent-proposal-queue'

export { useAgentProposalQueue, type QueuedAgentProposal, type UseAgentProposalQueueResult }

function displayConflict(value: unknown): string {
  return typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value)
}

const SIDES = [
  { side: 'both', label: 'Both' },
  { side: 'before', label: 'Before' },
  { side: 'after', label: 'After' },
] as const

export interface AgentProposalQueueDrawerProps {
  /** Published comparisons are observation only, never dev queue actions. */
  readonly readOnly?: boolean
  readonly publicationPreview?: boolean
  readonly rationales?: Readonly<Record<string, string>>
  readonly queue: UseAgentProposalQueueResult
  readonly model: ModelState | null
  readonly viewer: VisualCompareViewer | null
  readonly selectedIds: readonly string[]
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
}

export function AgentProposalQueueDrawer({
  queue,
  readOnly = false,
  publicationPreview = false,
  rationales,
  model,
  viewer,
  selectedIds,
  open,
  onOpenChange,
  onShowInModel,
  onOpenSheet,
  docked = false,
  overlayHost = null,
  rightInsetPx = 0,
}: AgentProposalQueueDrawerProps) {
  const [activeId, setActiveId] = useState<string | null>(null)
  const [side, setSide] = useState<(typeof SIDES)[number]['side']>('both')
  const [sheetMode, setSheetMode] = useState<SheetDiffMode>('overlay')
  const [isolate, setIsolate] = useState(!readOnly)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [returningId, setReturningId] = useState<string | null>(null)
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(new Map())
  const [pin, setPin] = useState<{ key: string; id: string } | null>(null)
  const [activeSheetId, setActiveSheetId] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState<{ readonly elementId: string; readonly nonce: number } | null>(null)

  const active = useMemo(() => {
    if (queue.proposals.length === 0) return null
    return queue.proposals.find((p) => p.id === activeId) ?? queue.proposals.find((p) => p.status === 'pending') ?? queue.proposals[0] ?? null
  }, [queue.proposals, activeId])
  const reviewKey = JSON.stringify([active?.modelId, active?.id, active?.reviewVersion])
  const note = notes.get(reviewKey) ?? ''
  const pinnedId = pin?.key === reviewKey ? pin.id : null

  useEffect(() => {
    if (!open) {
      setActiveSheetId(null)
      setFocusRequest(null)
    }
  }, [open])

  const { beforeModel, afterModel, impactedSheets } = useMemo<{
    readonly beforeModel: ModelState | null
    readonly afterModel: ModelState | null
    readonly impactedSheets: readonly ImpactedSheet[]
  }>(() => {
    if (!open || !model || !active || active.status !== 'pending' || active.diff.changedIds.length === 0) {
      return { beforeModel: null, afterModel: null, impactedSheets: [] }
    }
    const bModel = applyElementOverrides(model, active.beforeElements, active.diff.changedIds)
    const aModel = applyElementOverrides(model, active.afterElements, active.diff.changedIds)
    return {
      beforeModel: bModel,
      afterModel: aModel,
      impactedSheets: findImpactedSheets(bModel, aModel, active.diff),
    }
  }, [open, model, active])

  const activeSheet = useMemo(
    () => (activeSheetId ? impactedSheets.find((s) => s.sheetId === activeSheetId) ?? null : null),
    [activeSheetId, impactedSheets],
  )

  const solids = useMemo(() => {
    if (!open || !model || !active || active.status !== 'pending' || active.diff.changedIds.length === 0) return null
    return buildDiffSolids(model, active.beforeElements, active.afterElements, active.diff.changedIds)
  }, [open, model, active])

  useLayoutEffect(() => {
    if (!viewer) return
    if (!open || !active || active.status !== 'pending' || active.diff.changedIds.length === 0) {
      viewer.setRedlineComparison(null)
      viewer.setHighlight(null)
      if (isolate) viewer.setFocusIsolation(null)
      return
    }
    const idSet = new Set(active.diff.changedIds)
    viewer.setRedlineComparison(solids && solids.geometricCount > 0 ? { before: solids.before, after: solids.after } : null)
    viewer.setHighlight(null)
    if (isolate) viewer.setFocusIsolation(idSet)
    else viewer.setFocusIsolation(null)
    return () => {
      viewer.setRedlineComparison(null)
      viewer.setHighlight(null)
      viewer.setFocusIsolation(null)
    }
  }, [viewer, open, active, solids, isolate])

  useLayoutEffect(() => {
    if (!viewer || !open) return
    viewer.setRedlineComparisonSide(side)
  }, [viewer, open, side])

  function framePreview(ids: readonly string[]) {
    if (!viewer) return
    if (publicationPreview) void viewer.frameRedlineComparison?.(ids).catch(() => {})
    else void viewer.frameElements(ids, true)
  }

  const act = useCallback(
    async (id: string, action: 'approve' | 'rebase' | 'return' | 'decline', payload?: Record<string, unknown>) => {
      if (readOnly || busyId || queue.error || !queue.isCurrent()) return
      const proposal = queue.proposals.find(item => item.id === id && item.status === 'pending')
      if (!proposal?.reviewVersion) return
      setBusyId(id)
      try {
        const res = await fetch(`/api/dev/proposals/${encodeURIComponent(id)}/${action}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, reviewVersion: proposal.reviewVersion }),
        })
        if (!queue.isCurrent()) return
        const { schema, refusal } = actionReply(proposal, action)
        const data = await readAnswer(res, schema, 'confirm the proposal decision', { refusal })
        if (!queue.isCurrent()) return
        if (!data.ok) {
          toast.error(data.message)
          return
        }
        setActiveSheetId(null)
        if (action === 'approve') toast.success(`Applied to model at Rev ${data.revision ?? 'head'}.`)
        else if (action === 'rebase') toast.success('Updated from Main cleanly onto current head.')
        else if (action === 'return') {
          toast.info('Returned proposal to agent with your note.')
          setReturningId(null)
          setNotes(old => { const next = new Map(old); next.delete(reviewKey); return next })
          setPin(null)
        } else {
          toast.info('Proposal declined. Nothing changed.')
        }
      } catch (err) {
        const actionLabel = action === 'rebase' ? 'update' : action
        if (queue.isCurrent()) toast.error(err instanceof Error ? err.message : `Could not ${actionLabel} proposal.`)
      } finally {
        // A damaged acknowledgement does not prove that the edit failed.
        // Read back once, without ever repeating the action.
        if (queue.isCurrent()) await queue.refresh()
        if (queue.isCurrent()) setBusyId(null)
      }
    },
    [queue, readOnly, busyId, reviewKey],
  )

  if (!open) return null

  const diffRows = active ? [...active.diff.added, ...active.diff.modified, ...active.diff.removed] : []
  const effectivePin = pinnedId ?? selectedIds[0] ?? diffRows[0]?.id ?? null

  const sheetOverlay =
    activeSheet && beforeModel && afterModel && active ? (
      <SheetDiffViewer
        sheet={activeSheet}
        beforeModel={beforeModel}
        afterModel={afterModel}
        baseLabel={active.diffBasis === 'base' ? `Base (Rev ${active.baseRevision})` : `Current (Rev ${active.currentRevision})`}
        targetLabel={`Proposal (${active.agent})`}
        mode={sheetMode}
        onModeChange={(m) => {
          setSheetMode(m)
          if (m === 'overlay') setSide('both')
          else if (m === 'before') setSide('before')
          else if (m === 'after') setSide('after')
        }}
        focusRequest={focusRequest}
        rightInsetPx={docked ? rightInsetPx : 440}
        onClose={() => {
          setActiveSheetId(null)
          setFocusRequest(null)
        }}
        {...(onOpenSheet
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
      {sheetOverlay ? (overlayHost ? createPortal(sheetOverlay, overlayHost) : sheetOverlay) : null}

      <aside
        aria-label={readOnly ? publicationPreview ? "Publication preview comparison" : "Published model comparison" : "Agent change review queue"}
        data-testid="agent-proposal-queue-drawer"
        className={
          docked
            ? 'flex min-h-0 flex-1 flex-col text-foreground'
            : 'pointer-events-auto absolute right-3 top-3 z-30 flex max-h-[82vh] w-[26rem] flex-col rounded-md border border-border bg-background text-foreground shadow-md'
        }
      >
        <div className={docked ? 'flex items-center justify-between gap-2 border-b border-border pb-2' : 'flex items-center justify-between gap-2 border-b border-border px-3 py-2'}>
          <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
            <Inbox className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{readOnly ? publicationPreview ? 'Publication preview' : 'Published comparison' : docked ? 'Review queue' : 'Agent review queue'}</span>
            <Badge className="shrink-0 whitespace-nowrap" variant={queue.pendingCount > 0 ? 'default' : 'secondary'}>
              {readOnly ? 'Proposed' : <>{queue.pendingCount} pending</>}
            </Badge>
          </div>
          <Button type="button" size="sm" variant="ghost" className="shrink-0" onClick={() => onOpenChange(false)} aria-label="Close review queue">
            <X className="size-4" />
          </Button>
        </div>

        <div className={docked ? 'flex w-full min-w-0 flex-col gap-3 pt-2.5 text-xs' : 'min-h-0 flex-1 overflow-y-auto overflow-x-hidden'}>
          <div className={docked ? 'flex w-full min-w-0 flex-col gap-3 text-xs' : 'flex w-full min-w-0 flex-col gap-3 p-3 text-xs'}>
            {queue.loading && queue.proposals.length === 0 ? (
              <div className="flex items-center gap-2 py-4 text-muted-foreground">
                <Spinner />
                <span>Loading proposals…</span>
              </div>
            ) : queue.error ? (
              <Alert variant="destructive">
                <AlertTitle>Queue unavailable</AlertTitle>
                <AlertDescription>{queue.error}</AlertDescription>
              </Alert>
            ) : queue.proposals.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>No agent proposals</EmptyTitle>
                  <EmptyDescription>When an assistant stages model changes for review, they appear here with live 3D and sheet diffs.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <>
                {(!readOnly || queue.proposals.length > 1) && <div className="flex flex-col gap-1.5">
                  {queue.proposals.map((item) => {
                    const isSelected = active?.id === item.id
                    return (
                      <Button
                        key={item.id}
                        type="button"
                        variant={isSelected ? 'secondary' : 'outline'}
                        className="h-auto flex-col items-start gap-1 whitespace-normal px-2.5 py-2 text-left"
                        onClick={() => {
                          setActiveId(item.id)
                          setActiveSheetId(null)
                          setFocusRequest(null)
                        }}
                        data-testid={`proposal-item-${item.id}`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="font-medium text-foreground">{item.title}</span>
                          <Badge variant={item.status === 'pending' ? 'default' : item.status === 'approved' ? 'secondary' : 'outline'}>
                            {item.status}
                          </Badge>
                        </div>
                        <div className="flex w-full items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span>{readOnly ? 'Proposed changes · not applied' : <>{item.agent} · {item.stepCount} step{item.stepCount === 1 ? '' : 's'}</>}</span>
                          {item.status === 'pending' ? (
                            <span>+{item.diff.counts.added} / ~{item.diff.counts.modified} / -{item.diff.counts.removed}</span>
                          ) : item.landedRevision !== undefined ? (
                            <span>Landed Rev {item.landedRevision}</span>
                          ) : null}
                        </div>
                      </Button>
                    )
                  })}
                </div>}

                {active ? (
                  <div className="flex flex-col gap-2 rounded-md border border-border p-2.5" data-testid="proposal-detail">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-xs font-semibold text-foreground">{active.title}</strong>
                        {active.rebaseStatus === 'conflict' ? (
                          <Badge variant="destructive" data-testid="proposal-rebase-conflict-badge">Update conflict · Rev {active.baseRevision} → {active.currentRevision}</Badge>
                        ) : active.rebaseStatus === 'rebased' ? (
                          <Badge variant="secondary" data-testid="proposal-rebased-badge">Updated from Main → Rev {active.currentRevision}</Badge>
                        ) : active.stale ? (
                          <Badge variant="destructive">Model moved</Badge>
                        ) : null}
                      </div>
                      <p className="text-muted-foreground">{active.summary}</p>
                      {readOnly && <ul aria-label={publicationPreview ? "Selected changes" : "Published changes"} className="space-y-1.5 py-2">
                        {diffRows.map(row => <li key={row.id} className="text-xs">
                          <strong>{row.label}</strong>{rationales?.[row.id] && <p className="text-muted-foreground">{rationales[row.id]}</p>}
                        </li>)}
                      </ul>}
                      <p className="text-[11px] text-muted-foreground">
                        {readOnly ? publicationPreview ? 'Not yet published' : 'Published proposal' : <>Proposed by <strong className="font-medium text-foreground">{active.agent}</strong></>} at Rev {active.baseRevision}
                        {active.diffBasis === 'base' ? ` · showing original diff at Rev ${active.baseRevision} until updated` : active.rebaseStatus === 'rebased' ? ` · cleanly updated onto Rev ${active.currentRevision}` : ''}
                      </p>
                      {active.rebaseStatus === 'conflict' && active.conflicts && active.conflicts.length > 0 ? (
                        <div className="mt-1.5 space-y-1.5 rounded border border-destructive/40 bg-destructive/5 p-2 text-[11px]" data-testid="proposal-conflict-box">
                          <div className="flex items-center gap-1 font-semibold text-destructive">
                            <GitBranch className="size-3.5 shrink-0" aria-hidden />
                            <span>Update conflict onto Rev {active.currentRevision}</span>
                          </div>
                          {active.conflicts.map((c, idx) => (
                            <div key={`${c.stepIndex}-${idx}`} className="space-y-1 text-foreground">
                              <p className="break-words leading-snug">{c.message}</p>
                              {c.fieldConflicts.length > 0 ? (
                                <ul className="space-y-0.5 pl-2 text-[10px] text-muted-foreground">
                                  {c.fieldConflicts.slice(0, 4).map((fc) => (
                                    <li key={fc.path}>
                                      <code>{fc.path}</code>: head=<code>{displayConflict(fc.ours)}</code> vs proposal=<code>{displayConflict(fc.theirs)}</code>
                                    </li>
                                  ))}
                                </ul>
                              ) : null}
                            </div>
                          ))}
                          {!readOnly && active.reviewVersion && active.canAutoRebaseWithOverrides ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              disabled={busyId !== null}
                              onClick={() =>
                                void act(active.id, 'rebase', {
                                  overrideDeterminationIds: active.blockingDeterminationIds ?? [],
                                })
                              }
                              data-testid="proposal-rebase"
                            >
                              {busyId === active.id ? <Spinner /> : <RefreshCw className="mr-1 size-3" aria-hidden />}
                              Update onto Rev {active.currentRevision} &amp; acknowledge
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    {active.status === 'pending' ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-1 border-y border-border py-1.5">
                          <div className="flex items-center gap-1" role="group" aria-label="Proposal visual diff mode">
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
                              disabled={active.diff.changedIds.length === 0}
                              onClick={() => {
                                setActiveSheetId(null)
                                if (readOnly) onShowInModel(active.diff.changedIds)
                                else onShowInModel(active.diff.changedIds, active.title)
                                framePreview(active.diff.changedIds)
                              }}
                            >
                              <Focus className="mr-1 size-3" aria-hidden />
                              {readOnly ? 'Open in model' : 'Frame'}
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
                                if (next && active.diff.changedIds.length > 0) {
                                  setActiveSheetId(null)
                                  framePreview(active.diff.changedIds)
                                }
                              }}
                            >
                              <Eye className="mr-1 size-3" aria-hidden />
                              {isolate ? 'Isolated' : 'Isolate'}
                            </Button>
                          </div>
                        </div>

                        {/* Impacted Sheets for this agent proposal */}
                        <div className="flex flex-col gap-1" data-testid="proposal-impacted-sheets">
                          <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <FileText className="size-3.5" aria-hidden />
                              Impacted sheets ({impactedSheets.length})
                            </span>
                            {activeSheet ? (
                              <Button type="button" size="sm" variant="ghost" className="h-5 px-1.5 text-[11px]" onClick={() => setActiveSheetId(null)}>
                                Exit sheet diff
                              </Button>
                            ) : null}
                          </div>
                          {impactedSheets.length > 0 ? (
                            <div className="flex flex-col gap-1">
                              {impactedSheets.map((s) => {
                                const isOpenSheet = activeSheetId === s.sheetId
                                return (
                                  <Button
                                    key={s.sheetId}
                                    type="button"
                                    variant={isOpenSheet ? 'secondary' : 'outline'}
                                    size="sm"
                                    className="h-auto w-full min-w-0 flex-col items-start gap-0.5 overflow-hidden whitespace-normal px-2 py-1.5 text-left"
                                    onClick={() => {
                                      setActiveSheetId(isOpenSheet ? null : s.sheetId)
                                      setFocusRequest(null)
                                    }}
                                    data-testid={`proposal-sheet-${s.number}`}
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
                                      {s.reasons[0] ?? `${s.changedElementIds.length} changed element(s)`}
                                    </span>
                                  </Button>
                                )
                              })}
                            </div>
                          ) : (
                            <p className="text-[11px] text-muted-foreground">No placed sheets reference these changed elements.</p>
                          )}
                        </div>

                        <div className="flex flex-col gap-1.5">
                          {diffRows.map((row) => (
                            <div key={row.id} className="rounded border border-border p-1.5">
                              <div className="flex items-center justify-between gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-auto px-1 py-0.5 text-left text-xs font-medium"
                                  onClick={() => {
                                    setPin({ key: reviewKey, id: row.id })
                                    if (activeSheetId) {
                                      setFocusRequest((prev) => ({ elementId: row.id, nonce: (prev?.nonce ?? 0) + 1 }))
                                    } else if (readOnly) {
                                      onShowInModel([row.id])
                                      framePreview([row.id])
                                    } else {
                                      onShowInModel([row.id], `${row.label} (${row.status})`)
                                    }
                                  }}
                                >
                                  {row.label}
                                </Button>
                                <Badge variant={row.status === 'removed' ? 'destructive' : row.status === 'added' ? 'secondary' : 'outline'}>
                                  {row.status}
                                </Badge>
                              </div>
                              <div className="px-1 text-[11px] text-muted-foreground">
                                {row.kind}{!readOnly && <> · <code>{row.id}</code></>}
                              </div>
                              {rationales?.[row.id] && <p className="px-1 py-1 text-xs">{rationales[row.id]}</p>}
                              {row.fields.length > 0 ? (
                                <ul className="mt-1 space-y-0.5 border-t border-border pt-1 px-1 text-[11px]">
                                  {row.fields.slice(0, 4).map((f) => (
                                    <li key={f.path} className="break-words">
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

                        {readOnly ? <p className="border-t border-border pt-2 text-xs text-muted-foreground">Comparison only. The saved model is unchanged.</p> : !active.reviewVersion ? (
                          <p className="text-xs text-muted-foreground">Reload the review queue with an updated server before deciding.</p>
                        ) : returningId === reviewKey ? (
                          <div className="flex flex-col gap-2 border-t border-border pt-2">
                            <div className="text-[11px] text-muted-foreground">
                              Pinned element: <code>{effectivePin ?? 'none'}</code> (click any diff item above to pin)
                            </div>
                            <Textarea
                              value={note}
                              disabled={busyId !== null}
                              onChange={(e) => { const value = e.target.value; setNotes(old => new Map(old).set(reviewKey, value)) }}
                              placeholder="Tell the agent what to revise before applying…"
                              rows={2}
                              className="text-xs"
                              data-testid="proposal-return-note"
                            />
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                disabled={busyId !== null || note.trim().length === 0}
                                onClick={() => void act(active.id, 'return', { note, ...(effectivePin ? { elementId: effectivePin } : {}) })}
                                data-testid="proposal-return-submit"
                              >
                                Send feedback
                              </Button>
                              <Button type="button" size="sm" variant="ghost" disabled={busyId !== null} onClick={() => setReturningId(null)}>
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={busyId !== null || active.rebaseStatus === 'conflict'}
                              onClick={() => void act(active.id, 'approve')}
                              data-testid="proposal-approve"
                            >
                              {busyId === active.id ? <Spinner /> : <Check className="mr-1 size-3.5" aria-hidden />}
                              Approve &amp; apply
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busyId !== null}
                              onClick={() => setReturningId(reviewKey)}
                              data-testid="proposal-return-open"
                            >
                              <MessageSquareWarning className="mr-1 size-3.5" aria-hidden />
                              Return
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busyId !== null}
                              onClick={() => void act(active.id, 'decline')}
                              data-testid="proposal-decline"
                            >
                              <XCircle className="mr-1 size-3.5" aria-hidden />
                              Decline
                            </Button>
                          </div>
                        )}
                      </>
                    ) : active.feedback ? (
                      <Alert>
                        <AlertTitle>Returned for changes</AlertTitle>
                        <AlertDescription>
                          {active.feedback.note}
                          {active.feedback.elementId ? <> (pinned <code>{active.feedback.elementId}</code>)</> : null}
                        </AlertDescription>
                      </Alert>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </aside>
    </>
  )
}
