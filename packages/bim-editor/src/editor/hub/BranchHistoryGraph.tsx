'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildHistoryGraph,
  collapseHistoryRows,
  HISTORY_MAIN_LINEAGE_ID,
  type BranchRef,
  type HistoryCommitSummary,
  type HistoryGraphNode,
  type ModelState,
  type SavedVersion,
} from '@permitzip/bim-kernel'
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  Star,
  Search,
  Focus,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  GitMerge,
  GitPullRequestArrow,
  Plus,
  RefreshCw,
  Tag,
  User,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Spinner } from '../../ui/spinner'
import { ask, branchParent, isOpenBranch, type BranchChannel } from '../branches/useBranches'

export interface BranchHistoryGraphProps {
  readonly model: ModelState | null
  readonly channel: BranchChannel | null
  readonly connected: boolean
  readonly branches: readonly BranchRef[]
  readonly currentBranch: BranchRef | null
  readonly versions: readonly SavedVersion[]
  readonly canEdit: boolean
  readonly onSaveVersion?: (name: string) => Promise<void>
  readonly onOpenBranch?: (branch: BranchRef | null) => void
  readonly onCompareBranch?: (branchId: string) => void
  readonly onProposeMerge?: () => void
  readonly onCreateBranchFrom?: (revision: number, versionName?: string) => void
  readonly onShowInModel: (ids: readonly string[], label?: string) => void
  readonly onOpenVersionsDialog?: () => void
}

interface HistoryLogPayload {
  readonly hasOlder?: boolean
  readonly mainHead: number
  readonly mainCommits: readonly HistoryCommitSummary[]
  readonly branchCommits: Readonly<Record<string, readonly HistoryCommitSummary[]>>
}

const ROW_H = 52
const LANE_W = 17
const PAGE_SIZE = 4
const HISTORY_LIMIT = 80
const MAX_HISTORY_LIMIT = 200 // history_log protocol ceiling
type Scope = 'Open' | 'Watching' | 'All'

function readWatchlist(key: string): ReadonlySet<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(ids)) return new Set(ids.filter((id): id is string => typeof id === 'string'))
  } catch { /* Storage may be unavailable in private windows. */ }
  return new Set()
}

const PAD_X = 16

function laneX(laneIndex: number): number {
  return PAD_X + laneIndex * LANE_W
}

function rowY(rowIndex: number): number {
  return rowIndex * ROW_H + ROW_H / 2
}

/**
 * SVG path for a commit or fork edge. Fork edges (`x0 !== x1`) curve out onto
 * the branch's own lane within at most one row (`ROW_H`) and then travel
 * straight along `x1` so long-lived branches never visually hug Main's rail.
 */
export function historyGraphEdgePath(x0: number, y0: number, x1: number, y1: number): string {
  if (x0 === x1) return `M ${x0} ${y0} L ${x1} ${y1}`
  const span = Math.abs(y0 - y1)
  const dir = y1 < y0 ? -1 : 1
  const bendSpan = Math.min(44, span)
  const bendY = y0 + dir * bendSpan
  const midY = y0 + dir * (bendSpan / 2)
  const curve = `M ${x0} ${y0} C ${x0} ${midY}, ${x1} ${midY}, ${x1} ${bendY}`
  return span > bendSpan ? `${curve} L ${x1} ${y1}` : curve
}

function formatShortTime(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t) || t <= 0) return 'baseline'
  const diffSec = Math.max(0, Math.round((Date.now() - t) / 1000))
  if (diffSec < 60) return 'just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// Project changes must clear the old socket response and preferences before paint.
export function BranchHistoryGraph(props: BranchHistoryGraphProps) {
  return <HistoryBrowser key={props.model?.modelId} {...props} />
}

function HistoryBrowser({
  model,
  channel,
  connected,
  branches,
  currentBranch,
  versions,
  canEdit,
  onSaveVersion,
  onOpenBranch,
  onCompareBranch,
  onProposeMerge,
  onCreateBranchFrom,
  onShowInModel,
  onOpenVersionsDialog,
}: BranchHistoryGraphProps) {
  const [log, setLog] = useState<HistoryLogPayload | null>(null)
  const [fetchedBranches, setFetchedBranches] = useState<readonly BranchRef[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [historyLimit, setHistoryLimit] = useState(HISTORY_LIMIT)
  const [scope, setScope] = useState<Scope>('Open')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  const mainModelId = currentBranch?.baseModelId ?? model?.modelId?.split('~')[0] ?? 'main'
  const watchKey = 'mutiny.history.watch.' + mainModelId
  const [watching, setWatching] = useState(() => readWatchlist(watchKey))

  function toggleWatch(id: string) {
    const next = new Set(watching)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setWatching(next)
    try {
      localStorage.setItem(watchKey, JSON.stringify([...next]))
    } catch {
      toast.info('Watch list changes will last only while this screen is open.')
    }
  }

  function showPage(index: number) {
    setPage(index)
    setSelectedNodeId(null)
    if (scroller.current) scroller.current.scrollTop = 0
  }
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set())
  const [tagName, setTagName] = useState('')
  const [savingTag, setSavingTag] = useState(false)
  const [rebasing, setRebasing] = useState(false)
  const [nonce, setNonce] = useState(0)

  const refresh = useCallback(() => setNonce((n) => n + 1), [])

  const branchesKey = useMemo(
    () => branches.map((b) => `${b.branchId}:${b.state}:${b.baseRevision}:${b.parentBranchId ?? ""}:${b.name}`).join('|'),
    [branches],
  )

  useEffect(() => {
    setSelectedNodeId(null)
  }, [currentBranch?.branchId])

  useEffect(() => {
    if (!channel || !connected || !channel.branchesAvailable()) return
    let live = true
    ask(channel, { type: 'branch_list' }, 'branches')
      .then(r => { if (live) setFetchedBranches(r.branches) })
      .catch(() => { if (live) setFetchedBranches(null) })
    return () => { live = false }
  }, [channel, connected, model?.modelId, model?.revision, branchesKey, nonce])

  const effectiveBranches = useMemo(() => {
    const byId = new Map<string, BranchRef>()
    for (const b of branches) byId.set(b.branchId, b)
    if (fetchedBranches) {
      for (const b of fetchedBranches) byId.set(b.branchId, b)
    }
    if (currentBranch) {
      // The live session owns state and revision. Older session messages
      // omit the parent carried by the authoritative branch list.
      const parentBranchId = currentBranch.parentBranchId ?? byId.get(currentBranch.branchId)?.parentBranchId
      byId.set(currentBranch.branchId, parentBranchId ? { ...currentBranch, parentBranchId } : currentBranch)
    }
    return [...byId.values()]
  }, [branches, fetchedBranches, currentBranch])

  const branchById = useMemo(() => new Map(effectiveBranches.map((b) => [b.branchId, b])), [effectiveBranches])
  const { id: rootId, name: rootName } = branchParent(currentBranch, effectiveBranches)
  const branchLabels = useMemo(() => {
    const labels = new Map(effectiveBranches.map(b => [b.branchId, b.name]))
    for (const b of effectiveBranches) {
      if (b.parentBranchId && !labels.has(b.parentBranchId)) labels.set(b.parentBranchId, 'Parent branch')
    }
    return labels
  }, [effectiveBranches])
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return effectiveBranches.filter(b => {
      if (b.branchId === rootId) return false
      if (scope === 'Open' && !isOpenBranch(b)) return false
      if (scope === 'Watching' && !watching.has(b.branchId)) return false
      return !needle || [b.name, b.createdBy, b.branchId].some(label => label.toLowerCase().includes(needle))
    }).sort((a, b) =>
      Number(b.branchId === currentBranch?.branchId) - Number(a.branchId === currentBranch?.branchId)
      || b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name) || a.branchId.localeCompare(b.branchId))
  }, [effectiveBranches, rootId, scope, watching, query, currentBranch?.branchId])
  const currentPage = Math.min(page, Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1))
  const offset = currentPage * PAGE_SIZE
  // Recompute lane numbers, fork anchors and edges together. Hiding individual
  // nodes in a project-wide layout still allocates space for every old lane.
  const pageBranches = useMemo(() => matches.slice(offset, offset + PAGE_SIZE), [matches, offset])

  // The request depends on lane identities, not on every keystroke or list refresh.
  const pageKey = JSON.stringify(pageBranches.map(b => b.branchId))
  const requestGeneration = useRef(0)
  useEffect(() => {
    if (!channel || !connected) return
    const generationRef = requestGeneration
    const generation = ++generationRef.current
    setLoading(true)
    setError(null)
    setHistoryLimit(HISTORY_LIMIT)
    const lanes = (JSON.parse(pageKey) as string[]).map(branchId => ({ branchId }))
    ask(channel, { type: 'history_log', limit: HISTORY_LIMIT, lanes }, 'history_log_result')
      .then(res => { if (generation === generationRef.current) setLog(res) })
      .catch((err: unknown) => {
        if (generation !== generationRef.current) return
        setLog(null)
        setError(err instanceof Error ? err.message : 'Could not load revision history.')
      })
      .finally(() => { if (generation === generationRef.current) setLoading(false) })
    return () => { generationRef.current++ }
  }, [pageKey, channel, connected, model?.modelId, model?.revision, currentBranch?.branchId, currentBranch?.state, currentBranch?.baseRevision, branchesKey, versions.length, nonce])

  async function loadOlder() {
    if (!channel || !connected || !log || loading) return
    const generation = ++requestGeneration.current
    setLoading(true)
    setError(null)
    try {
      const lanes = pageBranches.map(({ branchId }) => ({ branchId, before: log.branchCommits[branchId]?.[0]?.revision ?? 0 }))
      const res = await ask(channel, {
        type: 'history_log', limit: MAX_HISTORY_LIMIT,
        ...(log.hasOlder !== undefined ? { mainBefore: log.mainCommits[0]?.revision ?? 0, lanes } : { lanes: lanes.map(({ branchId }) => ({ branchId })) }),
      }, 'history_log_result')
      if (generation !== requestGeneration.current) return
      // Older servers return a replacement window, without cursor support.
      if (log.hasOlder === undefined || res.hasOlder === undefined) {
        setLog({ ...res, hasOlder: false })
        setHistoryLimit(MAX_HISTORY_LIMIT)
        return
      }
      if (res.mainHead !== log.mainHead) { refresh(); return }
      const branchCommits = Object.fromEntries(lanes.flatMap(({ branchId }) => {
        const earlier = res.branchCommits[branchId]
        return earlier ? [[branchId, [...earlier, ...(log.branchCommits[branchId] ?? [])]]] : []
      }))
      setLog({ ...res, mainCommits: [...res.mainCommits, ...log.mainCommits], branchCommits })
      setHistoryLimit(n => n + MAX_HISTORY_LIMIT)
    } catch (err) {
      if (generation === requestGeneration.current) setError(err instanceof Error ? err.message : 'Could not load older edits.')
    } finally {
      if (generation === requestGeneration.current) setLoading(false)
    }
  }

  const graph = useMemo(() => {
    const mainHead = log?.mainHead ?? (currentBranch ? currentBranch.baseRevision : Number(model?.revision ?? 0))
    return buildHistoryGraph({
      mainModelId: rootId ? branchById.get(rootId)?.modelId ?? mainModelId + '~' + rootId : mainModelId,
      rootBranch: rootId ? { branchId: rootId, name: rootName } : undefined,
      branchLabels,
      mainHead,
      mainCommits: log?.mainCommits ?? [],
      branches: pageBranches,
      branchCommits: log?.branchCommits ?? {},
      versions,
      activeLineageId: currentBranch ? currentBranch.branchId : HISTORY_MAIN_LINEAGE_ID,
    })
  }, [log, mainModelId, rootId, rootName, branchById, branchLabels, currentBranch, model?.revision, pageBranches, versions])

  const hasOlderEdits = log?.hasOlder ?? (graph.lanes.some(lane => lane.laneIndex > 0 && lane.headRevision - (lane.baseRevision ?? 0) > lane.aheadCount)
    || (log?.mainCommits.length ?? 0) >= historyLimit)
  const laneMap = useMemo(() => new Map(graph.lanes.map((l) => [l.lineageId, l])), [graph.lanes])
  const activeBranchHeadRev = currentBranch ? Math.max(
    Number(model?.revision ?? currentBranch.baseRevision),
    laneMap.get(currentBranch.branchId)?.headRevision ?? currentBranch.baseRevision,
  ) : null
  const tips = useMemo(() => new Map(graph.nodes.filter(n => n.branchTips.length).map(n => [n.lineageId, n])), [graph.nodes])

  const selectedNode: HistoryGraphNode | null = useMemo(() => {
    if (selectedNodeId) {
      const hit = graph.nodes.find((n) => n.id === selectedNodeId)
      if (hit) return hit
    }
    return graph.nodes.find((n) => n.isActiveHead) ?? graph.nodes[0] ?? null
  }, [graph.nodes, selectedNodeId])

  const selectedLane = selectedNode ? laneMap.get(selectedNode.lineageId) ?? null : null
  const parentId = selectedLane?.parentLineageId
  const parentName = parentId && parentId !== HISTORY_MAIN_LINEAGE_ID ? branchLabels.get(parentId) ?? 'Parent branch' : 'Main'
  const parentVisible = parentId && laneMap.has(parentId)
  const selectedBranch = selectedNode && selectedNode.lineageId !== HISTORY_MAIN_LINEAGE_ID
    ? branchById.get(selectedNode.lineageId) ?? null
    : null

  const collapsed = useMemo(
    () => collapseHistoryRows(graph.nodes, graph.edges, { expandedGroupIds: expandedGroups }),
    [graph.nodes, graph.edges, expandedGroups],
  )

  const toggleGroup = useCallback((groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
  }, [])

  const svgWidth = PAD_X * 2 + (graph.lanes.length - 1) * LANE_W
  const svgHeight = Math.max(ROW_H, collapsed.rows.length * ROW_H)
  const visibleRowById = collapsed.rowIndexByNodeId

  function selectTip(id: string) {
    const node = tips.get(id)
    if (!node) return
    setSelectedNodeId(node.id)
    const row = visibleRowById.get(node.id)
    const view = scroller.current
    if (row !== undefined && view) view.scrollTop = Math.max(0, rowY(row) - view.clientHeight / 2)
  }

  const canForkHere = selectedLane?.lineageId === (currentBranch?.branchId ?? HISTORY_MAIN_LINEAGE_ID)
  const openCount = effectiveBranches.filter(isOpenBranch).length
  const watchedCount = effectiveBranches.filter(b => watching.has(b.branchId)).length

  async function handleSaveCheckpoint() {
    const trimmed = tagName.trim()
    if (!trimmed || !onSaveVersion || !canEdit) return
    setSavingTag(true)
    try {
      await onSaveVersion(trimmed)
      setTagName('')
      toast.success(`Saved version tag “${trimmed}” at Rev ${model?.revision ?? graph.mainHead}.`)
      refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save version.')
    } finally {
      setSavingTag(false)
    }
  }

  async function handleRebaseSelected() {
    if (!channel || !connected || !currentBranch || !canEdit || rebasing) return
    setRebasing(true)
    try {
      const reply = await ask(channel, { type: 'branch_rebase' }, 'branch_rebase_result')
      if (reply.status === 'conflict') {
        toast.warning(reply.message)
      } else if (reply.status === 'up_to_date') {
        toast.info(reply.message)
      } else {
        toast.success(reply.message)
      }
      refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not update branch from ${rootName}.`)
    } finally {
      setRebasing(false)
    }
  }

  return (
    <div className="@container flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card/40 p-3" data-testid="branch-history-graph">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <GitBranch className="size-4 text-primary" aria-hidden />
          <h2 className="text-sm font-semibold">Revision history</h2>
          <Badge variant="outline" className="max-w-full whitespace-normal break-all font-mono text-[11px]">
            {rootName} @ Rev {graph.mainHead}
          </Badge>
          {currentBranch && activeBranchHeadRev !== null ? (
            <Badge variant="outline" className="max-w-full whitespace-normal break-all font-mono text-[11px]" data-testid="graph-active-branch-badge">
              {currentBranch.name} @ Rev {activeBranchHeadRev}
            </Badge>
          ) : null}
          <Badge variant="secondary" className="text-[11px]">
            {openCount} open branch{openCount === 1 ? '' : 'es'}
          </Badge>
          <Badge variant="secondary" className="text-[11px]">
            {versions.length} saved version{versions.length === 1 ? '' : 's'}
          </Badge>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {onSaveVersion && canEdit ? (
            <form
              className="flex min-w-0 items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault()
                void handleSaveCheckpoint()
              }}
            >
              <Input
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                aria-label="Checkpoint name" placeholder="Checkpoint name"
                className="h-7 w-44 text-xs"
                data-testid="graph-save-version-input"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={savingTag || tagName.trim().length === 0}
                data-testid="graph-save-version-submit"
              >
                {savingTag ? <Spinner /> : <Tag className="mr-1 size-3" aria-hidden />}
                Tag Rev
              </Button>
            </form>
          ) : null}
          {onCreateBranchFrom ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={!canEdit}
              onClick={() => onCreateBranchFrom(Number(model?.revision ?? graph.mainHead))}
              data-testid="graph-new-branch"
            >
              <Plus className="mr-1 size-3" aria-hidden />
              New branch
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 w-7 px-0"
            onClick={refresh}
            title="Refresh branch & commit graph"
            aria-label="Refresh branch & commit graph"
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden />
          </Button>
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="relative min-w-32 flex-1">
          <Search className="absolute top-2 left-2.5 size-3.5 text-muted-foreground" aria-hidden />
          <Input type="search" value={query} aria-label="Search branches" placeholder="Find a branch or author"
            onChange={event => { setQuery(event.target.value); showPage(0) }} className="h-8 pl-8 text-xs" />
        </div>
        <div className="flex flex-wrap gap-0.5 rounded-md bg-muted p-0.5" role="group" aria-label="Branch visibility">
          {(['Open', 'Watching', 'All'] as const).map(label => (
            <Button key={label} size="sm" variant="ghost" aria-pressed={scope === label}
              className="px-2 text-xs aria-pressed:bg-background aria-pressed:shadow-sm"
              title={label === 'All' ? 'Include closed and merged branches' : undefined}
              onClick={() => { setScope(label); showPage(0) }}>
              {label}{label === 'Watching' ? ' · ' + watchedCount : ''}
            </Button>
          ))}
        </div>
        {matches.length > PAGE_SIZE && <div className="flex items-center gap-1 text-xs tabular-nums">
          <Button variant="outline" size="icon-sm" aria-label="Previous branches" disabled={!offset} onClick={() => showPage(currentPage - 1)}><ChevronLeft /></Button>
          <span>{offset + 1}–{offset + pageBranches.length} of {matches.length}</span>
          <Button variant="outline" size="icon-sm" aria-label="Next branches" disabled={offset + PAGE_SIZE >= matches.length} onClick={() => showPage(currentPage + 1)}><ChevronRight /></Button>
        </div>}
      </div>

      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="grid min-w-0 grid-cols-1 gap-2 @[680px]:grid-cols-[minmax(0,1fr)_268px] @[960px]:grid-cols-[220px_minmax(0,1fr)_272px]">
        <div className="grid min-w-0 content-start gap-1 @[480px]:grid-cols-2 @[680px]:col-span-2 @[960px]:col-span-1 @[960px]:grid-cols-1" data-testid="graph-lane-pills">
          {graph.lanes.map(lane => {
            const id = lane.lineageId
            const watched = watching.has(id)
            const active = selectedLane?.lineageId === id
            return (
              <div key={id} className={`flex min-w-0 items-center rounded-md border pr-1 ${active ? 'border-(--mutiny-selection) bg-(--mutiny-accent-subtle)' : 'border-border bg-background'}`}>
                <Button variant="ghost" size="sm" className="h-auto min-w-0 flex-1 shrink items-start justify-start gap-2 px-2 py-2 text-left"
                  onClick={() => selectTip(id)} aria-pressed={active} title={lane.label} data-testid={`graph-lane-${id}`}>
                  <svg className="mt-1 size-2.5" aria-hidden><circle cx="5" cy="5" r="4" fill={lane.colorToken} /></svg>
                  <span className="min-w-0 text-xs">
                    <span className="line-clamp-2 whitespace-normal [overflow-wrap:anywhere] font-semibold">{lane.label}</span>
                    <span className="mt-0.5 block text-[11px] font-normal whitespace-normal text-muted-foreground tabular-nums">
                      {lane.laneIndex === 0 ? `Revision ${lane.headRevision}` :
                        lane.state === 'closed' || lane.state === 'merged' ? lane.state === 'merged' ? 'Merged' : 'Closed' :
                        lane.parentLineageId && !laneMap.has(lane.parentLineageId)
                          ? `From ${branchLabels.get(lane.parentLineageId) ?? 'Main'} · r${lane.baseRevision}`
                          : `+${lane.headRevision - (lane.baseRevision ?? 0)} ahead · ${lane.behindCount} behind`}
                      {lane.state === 'merge_proposed' && ' · In review'}
                    </span>
                  </span>
                </Button>
                {!lane.isMain && <Button variant="ghost" size="icon-sm" aria-label={`Watch ${lane.label}`} aria-pressed={watched}
                  title={watched ? 'Stop watching' : 'Watch on this device'} onClick={() => toggleWatch(id)}>
                  <Star className="size-3.5" fill={watched ? 'currentColor' : 'none'} />
                </Button>}
              </div>
            )
          })}
          {matches.length === 0 && <p className="px-1 py-2 text-xs text-muted-foreground" role="status">
            {query ? 'No matching branches in this view.' : scope === 'Watching' ? 'Star branches in Open or All to follow them here.' : 'No branches in this view.'}
          </p>}
        </div>
        <div ref={scroller} className="max-h-[min(60vh,520px)] min-w-0 overflow-x-hidden overflow-y-auto rounded-md border border-border bg-background" data-testid="graph-dag-scroll">
          <div className="relative flex min-w-0">
            <svg width={svgWidth} height={svgHeight} className="shrink-0 select-none" aria-label="Branch and revision DAG">
              {/* Commit chains, smooth cubic Bezier fork curves & solid merge curves to the receiving lane */}
              {graph.edges.map((edge) => {
                const r0 = visibleRowById.get(edge.fromNodeId)
                const r1 = visibleRowById.get(edge.toNodeId)
                if (r0 === undefined || r1 === undefined) return null
                if (r0 === r1 && edge.fromLane === edge.toLane) return null
                const x0 = laneX(edge.fromLane)
                const y0 = rowY(r0)
                const x1 = laneX(edge.toLane)
                const y1 = rowY(r1)
                // Only draw recorded merges. A target estimated outside the
                // history window would imply that an unrelated commit merged it.
                if (edge.kind === 'merge' && graph.nodes[edge.toRow]?.commit.mergedFromBranchId !== edge.lineageId) return null
                const d = edge.kind === 'merge' ? historyGraphEdgePath(x1, y1, x0, y0) : historyGraphEdgePath(x0, y0, x1, y1)
                return (
                  <path
                    key={edge.id}
                    d={d}
                    fill="none"
                    stroke={edge.colorToken}
                    strokeWidth={edge.kind === 'merge' ? 2.6 : edge.kind === 'fork' ? 2.2 : 2.5}
                    strokeDasharray={edge.kind === 'fork' ? '4 2.5' : undefined}
                    strokeLinecap="round"
                    data-edge-kind={edge.kind}
                    data-edge-from={edge.fromNodeId}
                    data-edge-to={edge.toNodeId}
                  />
                )
              })}

              {/* Commit nodes & collapsed micro-commit groups */}
              {collapsed.rows.map((row, rowIdx) => {
                const cy = rowY(rowIdx)
                if (row.kind === 'group') {
                  const lane = laneMap.get(row.lineageId)
                  const color = lane?.colorToken ?? 'currentColor'
                  const cx = laneX(row.laneIndex)
                  return (
                    <g
                      key={row.id}
                      className="cursor-pointer"
                      onClick={() => toggleGroup(row.id)}
                    >
                      <rect
                        x={cx - 6}
                        y={cy - 6}
                        width={12}
                        height={12}
                        rx={3}
                        fill="var(--background)"
                        stroke={color}
                        strokeWidth={2}
                      />
                    </g>
                  )
                }
                const node = row.node
                const lane = laneMap.get(node.lineageId)
                const color = lane?.colorToken ?? 'currentColor'
                const cx = laneX(node.laneIndex)
                const isSelected = selectedNode?.id === node.id
                const source = node.commit.mergedFromBranchId
                return (
                  <g
                    key={node.id}
                    className="cursor-pointer"
                    onClick={() => setSelectedNodeId(node.id)}
                  >
                    {source && !laneMap.has(source) && (
                      <path data-edge-kind="merge" d={`M ${cx} ${cy} q 11 0 11 14`} stroke={color} strokeWidth={2} fill="none" />
                    )}
                    {node.isActiveHead || isSelected ? (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isSelected ? 8.5 : 7.5}
                        fill="none"
                        stroke={color}
                        strokeOpacity={isSelected ? 0.9 : 0.45}
                        strokeWidth={2}
                      />
                    ) : null}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={node.commit.synthetic ? 4.5 : node.isMergeCommit ? 6 : 5.5}
                      fill={node.commit.synthetic ? 'var(--background)' : color}
                      stroke={color}
                      strokeWidth={2}
                    />
                    {node.isMergeCommit ? (
                      <circle cx={cx} cy={cy} r={2.2} fill="var(--background)" />
                    ) : null}
                  </g>
                )
              })}
            </svg>

            <div className="min-w-0 flex-1 divide-y divide-border/50">
              {collapsed.rows.map(row => {
                const node = row.kind === 'node' ? row.node : null
                const lane = laneMap.get(row.kind === 'node' ? row.node.lineageId : row.lineageId)
                const source = node?.commit.mergedFromBranchId
                const sourceLabel = source ? branchById.get(source)?.name : undefined
                const selected = selectedNode?.id === row.id
                const summary = row.kind === 'node' ? row.node.commit.summary : row.summary
                return (
                  <Button key={row.id} type="button" variant="ghost"
                    onClick={() => row.kind === 'group' ? toggleGroup(row.id) : setSelectedNodeId(row.id)}
                    style={{ height: ROW_H }} title={summary}
                    aria-pressed={node ? selected : undefined}
                    className={`flex w-full min-w-0 flex-col items-stretch justify-center gap-0.5 rounded-none px-2 text-left text-xs font-normal ${selected ? 'bg-(--mutiny-accent-subtle)' : ''}`}
                    data-testid={`graph-${row.kind}-${row.id}`}>
                    <span className="flex min-w-0 items-center gap-1">
                      {row.kind === 'group' && <ChevronRight className="size-3.5" />}
                      {node?.branchTips.length ? <GitBranch className="size-3" /> : null}
                      <span className="truncate font-medium">{summary}</span>
                      {node?.tags.length ? <Tag className="size-3" /> : null}
                    </span>
                    <span className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                      <span className="truncate font-medium" title={lane?.label}>{lane?.label}</span>
                      {node?.isMergeCommit && <span className="truncate" data-testid={`graph-merge-badge-${node.id}`}>
                        {sourceLabel ? 'Merged ' + sourceLabel : 'Merged'}
                      </span>}
                      {node?.commit.rebased && <span data-testid={`graph-rebased-badge-${node.id}`}>updated</span>}
                      {row.kind === 'group' && <span className="shrink-0">{row.count} commits</span>}
                      <span className="ml-auto shrink-0 font-mono">{row.kind === 'group' ? `r${row.fromRevision}–${row.toRevision}` : `r${row.node.revision}`}</span>
                    </span>
                  </Button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Right: Commit & Branch Inspector */}
        <div className="flex min-w-0 flex-col gap-3 rounded-md border border-border bg-background p-3 text-xs [overflow-wrap:anywhere]" data-testid="graph-node-inspector">
          {selectedNode && selectedLane ? (
            <>
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <svg className="size-2.5 shrink-0" aria-hidden><circle cx="5" cy="5" r="4" fill={selectedLane.colorToken} /></svg>
                    <strong className="text-xs font-semibold">{selectedLane.label}</strong>
                  </div>
                  <Badge variant="outline" className="shrink-0 whitespace-nowrap font-mono text-[10px]">
                    Rev {selectedNode.revision}
                  </Badge>
                </div>

                <p className="font-medium leading-snug text-foreground">{selectedNode.commit.summary}</p>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    {selectedNode.commit.actorKind === 'agent' ? (
                      <Bot className="size-3" aria-hidden />
                    ) : (
                      <User className="size-3" aria-hidden />
                    )}
                    {selectedNode.commit.actorName}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <GitCommitHorizontal className="size-3" aria-hidden />
                    <code>{selectedNode.commit.commandType}</code>
                  </span>
                  <span title={selectedNode.commit.committedAt}>
                    {formatShortTime(selectedNode.commit.committedAt)}
                  </span>
                </div>

                {selectedNode.isMergeCommit && selectedNode.commit.mergedFromBranchId && (
                  <p className="text-[11px] text-muted-foreground">
                    Merged from {branchLabels.get(selectedNode.commit.mergedFromBranchId) ?? 'another branch'}
                    {selectedNode.commit.mergedFromRevision !== undefined && ` Rev ${selectedNode.commit.mergedFromRevision}`}
                  </p>
                )}

                {selectedLane.laneIndex > 0 ? (
                  <div className="rounded border border-border bg-muted/40 p-2 text-[11px] text-muted-foreground">
                    Forked from <strong className="text-foreground">{parentName} Rev {selectedLane.baseRevision}</strong> ·{' '}
                    <span className="font-mono text-foreground">+{selectedLane.headRevision - (selectedLane.baseRevision ?? 0)} ahead</span>
                    {!parentVisible ? (
                      <> · {parentName} outside this view</>
                    ) : selectedLane.behindCount > 0 ? (
                      <>
                        {' '}· <span className="font-mono text-warning-700 dark:text-warning-400">-{selectedLane.behindCount} behind {parentName}</span>
                      </>
                    ) : (
                      <> · up to date with {parentName}</>
                    )}
                  </div>
                ) : null}

                {selectedNode.tags.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {selectedNode.tags.map((t) => (
                      <Badge key={t.versionId} variant="secondary" className="max-w-full whitespace-normal break-all text-[10px]">
                        <Tag className="mr-1 size-2.5" aria-hidden />
                        {t.name}
                      </Badge>
                    ))}
                  </div>
                ) : null}

                {selectedNode.commit.changedIds.length > 0 ? (
                  <details key={selectedNode.id}>
                    <summary className="cursor-pointer text-muted-foreground">Touched records ({selectedNode.commit.elementCount})</summary>
                    <div className="mt-2 flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                      {selectedNode.commit.changedIds.map(id => (
                        <code key={id} className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{id}</code>
                      ))}
                    </div>
                    {selectedNode.commit.changedIds.length < selectedNode.commit.elementCount &&
                      <p className="mt-1 text-muted-foreground">Showing the first {selectedNode.commit.changedIds.length} records.</p>}
                  </details>
                ) : null}
              </div>

              <div className="flex flex-col gap-1.5 border-t border-border pt-2.5 [&_button]:h-auto [&_button]:min-h-7 [&_button]:max-w-full [&_button]:whitespace-normal">
                {selectedBranch && isOpenBranch(selectedBranch) && currentBranch?.branchId === selectedBranch.branchId && selectedLane.behindCount > 0 && canEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={rebasing || !connected || !channel}
                    onClick={() => void handleRebaseSelected()}
                    data-testid="graph-inspect-rebase"
                  >
                    {rebasing ? <Spinner /> : <GitPullRequestArrow className="mr-1.5 size-3.5" aria-hidden />}
                    {rebasing ? `Updating from ${rootName}…` : `Update from ${rootName} (-${selectedLane.behindCount} behind)`}
                  </Button>
                ) : null}

                {selectedBranch && isOpenBranch(selectedBranch) && currentBranch?.branchId === selectedBranch.branchId && onProposeMerge && canEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={onProposeMerge}
                    data-testid="graph-inspect-merge"
                  >
                    <GitMerge className="mr-1.5 size-3.5" aria-hidden />
                    Merge into {rootName}
                  </Button>
                ) : null}

                {selectedBranch && selectedLane.laneIndex > 0 && onCompareBranch ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => onCompareBranch(selectedBranch.branchId)}
                    data-testid="graph-inspect-compare"
                  >
                    <GitCompare className="mr-1.5 size-3.5" aria-hidden />
                    Compare vs {rootName} (3D + Sheets)
                  </Button>
                ) : null}

                {selectedBranch && selectedBranch.branchId !== currentBranch?.branchId && onOpenBranch ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onOpenBranch(selectedBranch)}
                    data-testid="graph-inspect-open-branch"
                  >
                    <GitBranch className="mr-1.5 size-3.5" aria-hidden />
                    Switch to branch
                  </Button>
                ) : currentBranch && selectedLane.isMain && onOpenBranch ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onOpenBranch(null)}
                  >
                    <GitBranch className="mr-1.5 size-3.5" aria-hidden />
                    Switch back to Main
                  </Button>
                ) : null}

                {selectedNode.commit.changedIds.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onShowInModel(selectedNode.commit.changedIds, `Rev ${selectedNode.revision}: ${selectedNode.commit.summary}`)
                    }
                    data-testid="graph-inspect-show-3d"
                  >
                    <Focus className="mr-1.5 size-3.5" aria-hidden />
                    Inspect touched elements in 3D
                  </Button>
                ) : null}

                <div className="flex flex-wrap items-center gap-1.5">
                  {onCreateBranchFrom && canForkHere ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="flex-1 text-xs"
                      disabled={!canEdit}
                      onClick={() => onCreateBranchFrom(selectedNode.revision, selectedNode.tags[0]?.name)}
                    >
                      <Plus className="mr-1 size-3" aria-hidden />
                      Branch here
                    </Button>
                  ) : null}
                  {onOpenVersionsDialog ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="flex-1 text-xs"
                      onClick={onOpenVersionsDialog}
                    >
                      All versions
                    </Button>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <p className="text-muted-foreground">Select any node in the graph to inspect its commit details, compare branches, or fork.</p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
        <span>Up to {historyLimit} recent edits per branch · {rootName} always shown</span>
        {hasOlderEdits && (
          <Button size="xs" variant="outline" disabled={loading || !connected} onClick={() => void loadOlder()}>
            Load older edits
          </Button>
        )}
        {expandedGroups.size > 0 && <Button size="xs" variant="ghost" onClick={() => setExpandedGroups(new Set())}>Collapse groups</Button>}
      </div>
    </div>
  )
}
