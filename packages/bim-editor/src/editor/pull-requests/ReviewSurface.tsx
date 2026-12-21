import { useEffect, useMemo, useState } from 'react'
import { Box, ChevronLeft, ChevronRight, FileText, Maximize2, MessageSquarePlus, Search } from 'lucide-react'
import {
  compareModels, findImpactedSheets, parseBranchModelId, unitSystemOf, type ModelState,
} from '@permitzip/bim-kernel'
import type { PullAnchor, PullRequestPort } from '@permitzip/bim-sync'
import { NativeSelect } from '@permitzip/bim-ui'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../ui/dialog'
import { Input } from '../../ui/input'
import { Spinner } from '../../ui/spinner'
import { SheetDiffViewer, type SheetDiffMode } from '../branches/SheetDiffViewer'
import { comparisonSheets, reviewFields } from '../branches/pinned-comparison'
import { findingTarget } from './PullRequestChanges'
import { ReviewModel } from './ReviewModel'
import type { Pull } from './presentation'

interface Props {
  port: PullRequestPort
  pull: Pull
  visible?: boolean
  initial?: PullAnchor
  comment: (anchor: PullAnchor) => void
}
interface Pair { before: ModelState; after: ModelState }

function verified(before: ModelState | undefined, after: ModelState | undefined, pin: Pick<Pull, 'branchHead' | 'mainHead' | 'branchId' | 'targetId'>): Pair {
  const source = after && parseBranchModelId(after.modelId)
  const parent = before && parseBranchModelId(before.modelId)
  if (!before || !after || !source || source.branchId !== pin.branchId ||
    (parent?.baseModelId ?? before.modelId) !== source.baseModelId || (parent?.branchId ?? null) !== pin.targetId ||
    before.revision !== pin.mainHead || after.revision !== pin.branchHead) {
    throw new Error('The revisions changed while loading. Retry to compare the latest saved copies.')
  }
  return { before, after }
}

export function ReviewSurface(props: Props) {
  const { pull: { id, branchId, branchHead, mainHead, targetId }, port } = props
  const [expanded, setExpanded] = useState(false)
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([id, branchId, branchHead, mainHead, targetId, retry])
  const [load, setLoad] = useState<{ key: string; pair?: Pair; error?: string }>()
  const [selection, select] = useState(props.initial)
  const [mode, setMode] = useState<SheetDiffMode>('side-by-side')
  // Retain one verified pair through tab changes. Keep hidden canvases and
  // background downloads out of the conversation and checks tabs.
  const visible = props.visible !== false
  const ready = load?.key === key
  useEffect(() => {
    if (props.initial) select(props.initial)
    if (!visible) setExpanded(false)
  }, [props.initial, visible])
  useEffect(() => {
    if (!visible || ready) return
    let current = true
    void port.request({ action: 'pullGet', id, live: true, compare: { branchHead, mainHead } }).then(result => {
      if (!current) return
      if (result.pull?.id !== id) throw new Error('This review is no longer available.')
      const pair = verified(result.comparison?.before, result.comparison?.after, { branchId, targetId, branchHead, mainHead })
      setLoad({ key, pair })
    }).catch(error => {
      if (current) setLoad({ key, error: error instanceof Error ? error.message : 'Could not load the comparison.' })
    })
    return () => { current = false }
  }, [visible, ready, port, key, id, branchId, targetId, branchHead, mainHead])
  if (!visible) return null
  if (load?.key !== key) return <p role="status" className="flex items-center gap-2 py-6"><Spinner />Comparing revisions {mainHead} and {branchHead}…</p>
  if (!load.pair) return <p role="alert">{load.error} <Button variant="outline" size="sm" onClick={() => setRetry(n => n + 1)}>Retry</Button></p>
  return <Comparison {...props} {...load.pair} {...{ selection, select, mode, setMode, expanded, setExpanded }} />
}

const pageSize = 75

function Comparison({ pull, comment, before, after, selection, select, mode, setMode, expanded, setExpanded }: Props & Pair & {
  expanded: boolean; setExpanded: (value: boolean) => void
  selection?: PullAnchor; select: (anchor: PullAnchor) => void
  mode: SheetDiffMode; setMode: (mode: SheetDiffMode) => void
}) {
  const { diff, sheets, rows, touched } = useMemo(() => {
    const diff = compareModels(before, after)
    // Rank direct edits cheaply. Project geometry only for the sheet on screen.
    const sheets = comparisonSheets(before, after, [])
    const rows = [...diff.added, ...diff.modified, ...diff.removed]
    const touched = new Set<string>()
    for (const row of rows) {
      if (!['sheet', 'viewport', 'view', 'drawing_item'].includes(row.kind)) continue
      for (const model of [after, before]) {
        const target = findingTarget(model, { elementIds: [row.id] })
        if (target?.sheetId) touched.add(target.sheetId)
      }
    }
    sheets.sort((a, b) => Number(touched.has(b.sheetId)) - Number(touched.has(a.sheetId)))
    return { diff, sheets, rows, touched }
  }, [before, after])
  const target = selection && selection.kind !== 'revision'
    ? findingTarget(after, { elementIds: [selection.id], sheet: selection.kind === 'sheet' ? selection.label : undefined })
      ?? findingTarget(before, { elementIds: [selection.id] })
    : null
  const [records, setRecords] = useState(!sheets.length || (!!selection && !target?.sheetId))
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const search = query.toLowerCase().trim()
  const filtered = useMemo(() => sheets.filter(s => [s.number, s.name].join(' ').toLowerCase().includes(search)), [sheets, search])
  const changes = useMemo(() => rows.filter(r => [r.label, r.kind, r.status, r.id].join(' ').toLowerCase().includes(search)), [rows, search])
  const sheet = selection ? sheets.find(s => s.sheetId === target?.sheetId) : sheets[0]
  const active = useMemo(() => sheet && (findImpactedSheets(before, after, diff, { sheetId: sheet.sheetId })[0] ?? sheet),
    [before, after, diff, sheet])
  const focus = target?.ids?.[0]
  const row = focus && rows.find(r => r.id === focus)
  const revision = pull.branchHead
  const openSheet = (s: typeof sheets[number]) => select({ kind: 'sheet', id: s.sheetId, revision, label: s.number })
  const index = sheet ? sheets.indexOf(sheet) : -1
  const anchor: PullAnchor | undefined = sheet ? { kind: 'sheet', id: sheet.sheetId, revision, label: sheet.number } :
    row ? { kind: 'element', id: row.id, label: row.label, revision } : undefined
  const surface = <section data-testid="pull-request-changes" className="@container flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-background">
    <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
      <Button variant={sheet ? 'outline' : 'secondary'} size="sm" data-testid="pull-request-compare-3d"
        onClick={() => { select({ kind: 'revision', id: String(revision), revision }); setRecords(true); setQuery(''); setPage(0) }}>
        <Box />Compare in 3D
      </Button>
      <span className="mr-auto text-muted-foreground tabular-nums">+{diff.counts.added} added · {diff.counts.modified} modified · −{diff.counts.removed} removed</span>
      {sheet && <div className="flex items-center gap-1">
        <Button aria-label="Previous sheet" size="icon-xs" variant="ghost" disabled={!index} onClick={() => openSheet(sheets[index - 1]!)}><ChevronLeft /></Button>
        <span className="tabular-nums">{index + 1} of {sheets.length}</span>
        <Button aria-label="Next sheet" size="icon-xs" variant="ghost" disabled={index === sheets.length - 1} onClick={() => openSheet(sheets[index + 1]!)}><ChevronRight /></Button>
      </div>}
      {pull.canComment && anchor && after.elements[anchor.id] &&
        <Button size="sm" variant="outline" onClick={() => comment(anchor)}><MessageSquarePlus />Comment</Button>}
      {!expanded && <Button size="icon-sm" variant="outline" aria-label="Expand comparison" title="Expand comparison" onClick={() => setExpanded(true)}><Maximize2 /></Button>}
    </div>
    <div className={'grid grid-cols-1 overflow-auto @2xl:grid-cols-[15rem_minmax(0,1fr)] ' + (expanded ? 'min-h-0 flex-1' : 'min-h-[32rem] @2xl:h-[60vh]')}>
      <nav aria-label="Review drawings and records" className="flex max-h-64 min-h-0 min-w-0 flex-col border-r @2xl:max-h-none">
        <div className="space-y-2 border-b p-2">
          <div className="flex gap-1">
            {[false, true].map(value => <Button key={String(value)} size="xs" aria-pressed={value === records}
              className="flex-1" variant={value === records ? 'secondary' : 'ghost'}
              onClick={() => { setRecords(value); setQuery(''); setPage(0) }}>
              {value ? 'Records' : 'Sheets'} {value ? rows.length : sheets.length}
            </Button>)}
          </div>
          <div className="relative">
            <Search aria-hidden className="absolute top-2 left-2 size-4 text-muted-foreground" />
            <Input type="search" aria-label={records ? 'Find records' : 'Find sheets'} value={query}
              placeholder={records ? 'Name, type or status' : 'Sheet number or title'}
              className="h-8 pl-8 text-xs" onChange={e => { setQuery(e.target.value); setPage(0) }} />
          </div>
          {records && changes.length > pageSize && <NativeSelect aria-label="Changed record range" className="h-8 text-xs"
            value={page} onChange={e => setPage(Number(e.target.value))}>
            {Array.from({ length: Math.ceil(changes.length / pageSize) }, (_, i) =>
              <option key={i} value={i}>{i * pageSize + 1}–{Math.min((i + 1) * pageSize, changes.length)} of {changes.length}</option>)}
          </NativeSelect>}
        </div>
        <div key={JSON.stringify([records, page, query])} className="min-h-0 flex-1 space-y-1 overflow-auto p-1.5">
          {!records && filtered.map(s => <Button key={s.sheetId} variant={sheet === s ? 'secondary' : 'ghost'}
            data-testid={'impacted-sheet-' + s.number} aria-pressed={sheet === s} onClick={() => openSheet(s)}
            className="h-auto w-full justify-start gap-2 px-2 py-2 text-left">
            <FileText className="size-4 shrink-0" />
            <span className="min-w-0 text-xs"><span className="block font-semibold">{s.number}
                {touched.has(s.sheetId) && <span className="ml-2 text-[10px] font-normal">Edited</span>}
              </span>
              <span className="block truncate font-normal text-muted-foreground" title={s.name}>{s.name}</span></span>
          </Button>)}
          {records && changes.slice(page * pageSize, (page + 1) * pageSize).map(r =>
            <Button key={r.id} variant={focus === r.id ? 'secondary' : 'ghost'} className="h-auto w-full flex-col items-start gap-1 px-2 py-2 text-xs"
              onClick={() => select({ kind: r.kind === 'sheet' ? 'sheet' : 'element', id: r.id, revision, label: r.label })}>
              <span className="w-full truncate text-left">{r.label}</span>
              <span className="font-normal text-muted-foreground">{r.kind} · {r.status}</span>
            </Button>)}
          {!(records ? changes : filtered).length && <p className="p-3 text-xs text-muted-foreground">No matching {records ? 'records' : 'sheets'}.</p>}
        </div>
      </nav>
      <div className="relative min-h-[28rem] min-w-0 overflow-hidden @2xl:min-h-0">
        {selection && selection.kind !== 'revision' && !sheet && !focus
          ? <p role="status" className="p-4">This location is unavailable in these revisions. Select a sheet or record.</p>
          : active ? <SheetDiffViewer sheet={active} beforeModel={before} afterModel={after}
          baseLabel={pull.targetName + ' · Rev ' + pull.mainHead} targetLabel={pull.branchName + ' · Rev ' + revision}
          mode={mode} onModeChange={setMode} /> :
          <ReviewModel before={before} after={after} ids={diff.changedIds} focus={focus} />}
      </div>
    </div>
    {row && <div className="max-h-44 overflow-auto border-t p-3 text-xs">
      <b>{row.label}</b> · {row.status}
      {reviewFields(row.fields, unitSystemOf(after)).map(field => <p key={field.path}>{field.path} · {field.before} → {field.after}</p>)}
    </div>}
  </section>
  if (!expanded) return surface
  return <Dialog open onOpenChange={setExpanded}>
    <DialogContent className="h-[98dvh] w-[98vw] max-w-none grid-rows-[auto_minmax(0,1fr)] gap-2 p-3" aria-describedby={undefined}>
      <DialogTitle className="truncate pr-8 text-sm">{pull.title} · {pull.targetName} Rev {pull.mainHead} → {pull.branchName} Rev {revision}</DialogTitle>
      {surface}
    </DialogContent>
  </Dialog>
}
