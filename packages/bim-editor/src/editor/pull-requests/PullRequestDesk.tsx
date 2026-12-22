'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, GitPullRequest, Plus, RefreshCw, Settings2 } from 'lucide-react'
import { useEditorHost } from '@permitzip/bim-editor/host'
import type { BranchRef, ModelState } from '@permitzip/bim-kernel'
import type { MergePreview, PullRequestAction, PullRequestPort, PullRequestResult } from '@permitzip/bim-sync'
import { Alert, AlertDescription } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Spinner } from '../../ui/spinner'
import type { BranchChannel } from '../branches/useBranches'
import type { PinnedBranchComparison } from '../branches/VisualBranchDiff'
import { PullRequestDetail } from './PullRequestDetail'
import { PullRequestForm } from './PullRequestForm'
import { PullRequestList, initialFilters } from './PullRequestList'
import { PullRequestRules } from './PullRequestRules'

export interface PullRequestActions {
  readonly saving?: boolean
  readonly requestMergePreview?: () => Promise<MergePreview>
  readonly onOpenPullRequestBranch?: (branchId: string | null, pullId?: string) => void
  readonly onComparePullRequest?: (comparison: PinnedBranchComparison) => void
  readonly onMergePullRequest?: (proposalId: string) => Promise<void>
}

export interface DeskProps extends PullRequestActions {
  readonly projectId: string
  readonly projectName: string
  readonly model: ModelState | null
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly focusRecordId?: string | null
  readonly branchChannel?: BranchChannel | null
  readonly connected?: boolean
  readonly branches?: readonly BranchRef[]
  readonly currentBranch?: BranchRef | null
  readonly onShowInModel: (ids: readonly string[], label?: string, pullId?: string) => void
  readonly onOpenSheet: (sheetId: string, pullId?: string) => void
}

type Page = 'list' | 'detail' | 'create' | 'edit' | 'rules'

export function PullRequestDesk(desk: DeskProps) {
  const host = useEditorHost()
  const port = host.data.pullRequests
  return port
    ? <Workspace key={JSON.stringify([desk.projectId, host.identity?.userId])} desk={desk} port={port} />
    : <p className="p-5 text-sm">Pull requests are unavailable for this model.</p>
}

function lostAccess(error: unknown) {
  return error instanceof Error && 'status' in error && [401, 403, 404].includes(Number(error.status))
}

function Workspace({ desk, port }: { desk: DeskProps; port: PullRequestPort }) {
  const [preselected, setPreselected] = useState<string>()
  const [result, setResult] = useState<PullRequestResult>()
  const [page, setPage] = useState<Page>('list')
  const [filters, setFilters] = useState(initialFilters)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const sequence = useRef(0)
  const top = useRef<HTMLDivElement>(null)
  const pull = result?.pull
  const request = useCallback(async (action: PullRequestAction, beforeRead?: () => Promise<void>, branchId?: string) => {
    const turn = ++sequence.current
    setBusy(true)
    setError('')
    const read = action.action === 'pullList' || action.action === 'pullGet'
    if (read) setResult(previous => action.action === 'pullGet' && previous?.pull?.id === action.id ? previous : undefined)
    try {
      await beforeRead?.()
      if (sequence.current !== turn) return false
      let next = await port.request(action)
      if (branchId && sequence.current === turn) {
        // A branch has one review record. Reopen the existing discussion
        // even when it was closed instead of attempting a second creation.
        const existing = next.pulls.find(p => p.branchId === branchId)
        if (existing) next = await port.request({ action: 'pullGet', id: existing.id })
      }
      if (sequence.current !== turn) return false
      // A write returns the durable proposal. Refresh its live projection
      // before displaying it, without retrying an already committed write.
      let reconnecting = false
      if (!read && next.pull && port.live) {
        try {
          next = await port.request({ action: 'pullGet', id: next.pull.id, live: true })
        } catch (error) {
          if (lostAccess(error)) throw error
          reconnecting = true
        }
      }
      if (sequence.current !== turn) return false
      setOffline(reconnecting)
      setResult(next)
      setPreselected(branchId)
      setPage(next.pull ? 'detail' : branchId ? 'create' : 'list')
      return true
    } catch (e) {
      if (sequence.current === turn) {
        if (lostAccess(e)) setResult(undefined)
        setError(e instanceof Error ? e.message : 'Unable to update pull requests. Reload to check the latest status.')
        if (top.current) top.current.scrollTop = 0
      }
      return false
    } finally {
      if (sequence.current === turn) setBusy(false)
    }
  }, [port])
  const invalidate = useCallback(() => {
    ++sequence.current
  }, [])
  useEffect(() => {
    const id = desk.focusRecordId
    if (id?.startsWith('branch:')) void request({ action: 'pullList' }, undefined, id.slice(7))
    else void request(id ? { action: 'pullGet', id } : { action: 'pullList' })
    // Invalidate every in-flight turn, including actions started after this effect ran.
    return invalidate
  }, [request, invalidate, desk.focusRecordId])
  useEffect(() => {
    if (top.current) top.current.scrollTop = 0
  }, [page, pull?.id])
  // Background reads never replace a newer action, navigate, or unmount a draft.
  // Pause hidden tabs, forms and writes. Resume immediately on return.
  const polling = !!result && !busy && (page === 'detail' || page === 'list')
  useEffect(() => {
    if (!polling) return
    let disposed = false
    let reading = false
    const refresh = async () => {
      if (reading || document.hidden) return
      const turn = sequence.current
      reading = true
      try {
        const fresh = await port.request(pull?.id ? { action: 'pullGet', id: pull.id } : { action: 'pullList' })
        if (disposed || sequence.current !== turn) return
        setOffline(false)
        setResult(fresh)
      } catch (e) {
        if (disposed || sequence.current !== turn) return
        if (lostAccess(e)) {
          setResult(undefined)
          setError('Access to this review changed. Reload pull requests.')
        } else setOffline(true)
      } finally {
        reading = false
      }
    }
    const onRefresh = () => void refresh()
    const timer = window.setInterval(onRefresh, 5000)
    document.addEventListener('visibilitychange', onRefresh)
    window.addEventListener('focus', onRefresh)
    return () => {
      disposed = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onRefresh)
      window.removeEventListener('focus', onRefresh)
    }
  }, [polling, port, pull?.id])
  const list = () => void request({ action: 'pullList' })
  const open = (id: string) => void request({ action: 'pullGet', id })
  const save = (action: PullRequestAction) => request(action)
  const merge = () => {
    if (!pull?.canMerge || !desk.connected || desk.saving) return
    if (port.land) {
      const { id, version, proposalId, branchId, targetId, branchHead, mainHead } = pull
      const land = port.land
      void request({ action: 'pullGet', id }, () => land({ id, version, proposalId, branchId, targetId, branchHead, mainHead }))
      return
    }
    const land = desk.onMergePullRequest
    if (pull?.canMerge && land) void request({ action: 'pullGet', id: pull.id }, () => land(pull.proposalId))
  }
  const navigate = (to: Page) => { setError(''); setPage(to) }
  return <div ref={top} data-testid="pull-request-desk" className="h-full min-h-0 min-w-0 flex-1 overflow-auto bg-background text-sm [overflow-wrap:anywhere]">
    <div className="mx-auto flex max-w-[1500px] flex-col gap-4 p-4 lg:px-7">
      <header className="flex flex-wrap items-center gap-2 border-b pb-2">
        <div className="mr-auto">
          <p className="inline-flex items-center gap-2 pr-4 text-xs text-muted-foreground"><bdi>{desk.projectName}</bdi> / Management</p>
          {page === 'list' && result ? <h1 className="flex items-center gap-2 text-xl font-semibold">
            <GitPullRequest className="size-5" aria-hidden /> Pull requests
          </h1> : <Button variant="ghost" className="-ml-2" size="sm" data-testid="pr-back" disabled={busy} onClick={list}><ArrowLeft />Pull requests</Button>}
        </div>
        {polling && <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Updates every five seconds while visible">
          <span className={offline ? 'size-2 rounded-full bg-destructive' : 'size-2 rounded-full bg-primary ring-1 ring-border'} />
          {offline ? 'Reconnecting…' : 'Auto-updating'}
        </span>}
        {page !== 'create' && page !== 'edit' &&
          <Button size="sm" variant="outline" disabled={busy} data-testid="pr-reload" onClick={() => pull ? open(pull.id) : list()}>
            {busy ? <Spinner /> : <RefreshCw />} Reload
          </Button>}
        {page === 'list' && result && <>
          {result.canConfigure && <Button variant="outline" size="sm" data-testid="pr-rules" disabled={busy} onClick={() => navigate('rules')}>
            <Settings2 />Branch rules</Button>}
          <Button size="sm" data-testid="pr-new" disabled={busy} onClick={() => navigate('create')}><Plus />New pull request</Button>
        </>}
      </header>
      {error && <Alert variant="destructive"><AlertDescription className="whitespace-pre-line">{error}</AlertDescription></Alert>}
      {busy && !result && <p role="status" className="flex items-center gap-2"><Spinner />Loading pull requests…</p>}
      {result && <>
        {page === 'list' && <PullRequestList viewerId={result.viewerId} pulls={result.pulls} filters={filters} onFilter={setFilters} open={open} />}
        {page === 'rules' && result.canConfigure && <PullRequestRules port={port} result={result} onChange={setResult}
          branches={(desk.branches ?? []).map(b => ({ id: b.branchId, name: b.name }))} />}
        {(page === 'create' || page === 'edit') &&
          <PullRequestForm desk={desk} preselected={preselected} result={result} pull={pull} save={save} busy={busy}
            cancel={() => navigate(pull ? 'detail' : 'list')} />}
        {page === 'detail' && pull &&
          <PullRequestDetail port={port} key={pull.id} pull={pull} viewerId={result.viewerId} canConfigure={result.canConfigure} desk={desk}
            save={save} busy={busy} edit={() => navigate('edit')} merge={merge} />}
      </>}
    </div>
  </div>
}
