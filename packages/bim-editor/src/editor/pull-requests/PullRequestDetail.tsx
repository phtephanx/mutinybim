import { useState } from 'react'
import { mergeCheckScopeWords, mergeCheckRemovalWords, onlyMergeRemovals } from '@permitzip/bim-lint'
import { ArrowUpRight, Check, CircleCheck, GitMerge, GitPullRequestDraft, ListChecks, MessagesSquare, Pencil, RefreshCw, ScanEye } from 'lucide-react'
import { Field, Label, Textarea } from '@permitzip/bim-ui'
import type { PullAnchor, PullRequestPort } from '@permitzip/bim-sync'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Card } from '../../ui/card'
import { ConfirmAction } from '../../ui/confirm-action'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs'
import { PullRequestChanges, PullRequestFindings } from './PullRequestChanges'
import type { DeskProps } from './PullRequestDesk'
import { PullRequestTimeline } from './PullRequestTimeline'
import { ReviewSurface } from './ReviewSurface'
import { Avatar, Branches, DateLabel, Status, checkState, reviews, type Pull, type Save } from './presentation'

interface Props {
  port: PullRequestPort
  pull: Pull
  viewerId: string
  canConfigure: boolean
  desk: DeskProps
  save: Save
  busy: boolean
  edit: () => void
  merge: () => void
}

function CheckCoverage({ checks }: { checks: NonNullable<Pull['checks']> }) {
  const groups = checks.checks
  const removals = checks.removed ? <p>{mergeCheckRemovalWords(checks.removed)}</p> : null
  if (onlyMergeRemovals(checks)) return removals
  if (!groups) return <p>{checks.words}</p>
  return <>
    {removals}
    <ul className="grid gap-2 md:grid-cols-3">
      {([['clash', 'Clashes'], ['validation', 'Model validation'], ['sheet', 'Print proof']] as const).map(([kind, label]) => {
        const group = groups[kind]
        const total = group.error + group.warning + group.info
        return <li key={kind} className="rounded-lg border bg-background p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <b>{label}</b><Badge variant={group.note || !group.ran ? 'outline' : 'secondary'}>
              {!group.ran ? 'Skipped' : group.note ? 'Partial coverage' : 'Complete'}
            </Badge>
          </div>
          {group.ran && <p className="mt-1">{total} {total === 1 ? 'finding' : 'findings'}</p>}
          {group.note && <p className="mt-1 text-muted-foreground">{group.note}</p>}
        </li>
      })}
    </ul>
    <details className="text-xs"><summary className="cursor-pointer">Check summary</summary><p className="mt-1">{checks.words}</p></details>
  </>
}

function Decisions({ pull, save, desk, busy, merge, viewerId, canConfigure, port }: Props) {
  const [note, setNote] = useState('')
  const { id, version, reviewers, canManage, status, branchId, branchName, targetName } = pull
  const { currentBranch, model } = desk
  const active = status === 'draft' || status === 'open'
  const lacksMergeAccess = status === 'open' && !pull.canMerge && !pull.blockers.length
  const landing = status === 'merged' ? pull.events.find(event => event.kind === 'merged') : undefined
  const onSource = currentBranch?.branchId === branchId && currentBranch.modelId === model?.modelId
  const moved = onSource && pull.branchHead !== model?.revision && !pull.submitted
  const decide = async (decision: 'approved' | 'changes_requested') => {
    if (await save({ action: 'pullReview', id, version, decision, ...(note.trim() && { note: note.trim() }) })) setNote('')
  }
  const transition = (event: 'ready' | 'draft' | 'close' | 'reopen' | 'refresh') =>
    void save({ action: 'pullTransition', id, version, event,
      ...(event === 'refresh' && !moved && { expected: { branchHead: pull.branchHead, mainHead: pull.mainHead } }) })
  return <aside aria-label="Review and merge" className="flex min-w-0 flex-col gap-4">
    <Card className="gap-3 px-4">
      <h2 className="font-semibold">Reviewers</h2>
      {!reviewers.length && <p className="text-xs text-muted-foreground">No reviewers assigned.</p>}
      {reviewers.map(r => {
        const { icon: Icon, label } = reviews[r.state]
        return <div key={r.id} className="flex flex-wrap items-center justify-between gap-1">
          <span className="inline-flex items-center gap-2"><Avatar name={r.name} small /><bdi>{r.name}</bdi>{r.id === viewerId && ' (you)'}</span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground"><Icon className="size-3.5" aria-hidden /> {status === 'draft' ? 'Assigned' : label}</span>
        </div>
      })}
      {active && moved && <p role="status" className="text-xs">The source is now at Rev {model?.revision}. Update the pull request before deciding.</p>}
      {pull.canReview && status === 'open' && !moved && <>
        <Field><Label htmlFor="pr-review-body">Review Rev {pull.branchHead}</Label>
          <Textarea id="pr-review-body" data-testid="pr-review-body" value={note} maxLength={4000}
            placeholder="Explain any changes you need" onChange={e => setNote(e.target.value)} /></Field>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} data-testid="pr-approve" onClick={() => void decide('approved')}><Check /> Approve</Button>
          <Button size="sm" variant="outline" disabled={busy || !note.trim()} data-testid="pr-request-changes"
            onClick={() => void decide('changes_requested')}>Request changes</Button>
        </div>
      </>}
    </Card>
    <Card className="gap-3 px-4" data-testid="pr-merge-status">
      <h2 className="flex items-center gap-2 font-semibold"><GitMerge className="size-4" aria-hidden />{
        status === 'merged' ? 'Merged into ' + targetName : status === 'closed' ? 'Closed without merging'
          : status === 'draft' ? 'Draft' : pull.canMerge && !moved ? 'Ready to merge' : 'Merge status'
      }</h2>
      {landing && <p className="text-xs">Saved on {targetName} at Rev {landing.mainHead} · <DateLabel at={landing.createdAt} /></p>}
      {status === 'draft' && <p className="text-xs">{canManage ? 'Mark this draft ready for review.' : 'Waiting for the author to request review.'}</p>}
      {status === 'open' && !!pull.blockers.length && <ul className="list-disc space-y-1.5 pl-4 text-xs">
        {pull.blockers.map((reason, i) => <li key={i}>{reason}</li>)}
      </ul>}
      {lacksMergeAccess && !moved && <p className="text-xs">
        You don’t have permission to merge this pull request into <bdi>{targetName}</bdi>.
        {canConfigure && ' Open Branch rules in the pull request list to check who can merge.'}
      </p>}
      {status === 'open' && pull.canMerge && !desk.connected && <p role="status" className="text-xs">Reconnect to {port.land ? 'the model' : branchName} before merging into {targetName}.</p>}
      {status === 'open' && pull.canMerge && desk.connected && !port.land && !onSource && <p className="text-xs">Open {branchName} to merge into {targetName}.</p>}
      {status === 'open' && pull.canMerge && desk.saving && <p role="status" className="text-xs">Wait for your edits to finish saving before merging.</p>}
      {status === 'open' && (canManage || pull.canMerge) && <ConfirmAction
        key={JSON.stringify([id, version, pull.proposalId, pull.targetId, pull.branchHead, pull.mainHead, pull.canMerge])}
        title={'Merge into ' + targetName + '?'}
        description={'Apply approved changes from ' + branchName + ' at Rev ' + pull.branchHead + ' to ' + targetName + ' at Rev ' + pull.mainHead + '.'}
        confirmLabel="Confirm merge" onConfirm={merge}>
        <Button data-testid="pr-merge" disabled={busy || !desk.connected || !pull.canMerge || desk.saving || moved || (!port.land && (!onSource || !desk.onMergePullRequest))}>
          <GitMerge aria-hidden />Merge pull request</Button>
      </ConfirmAction>}
      {canManage && active && <>
        {status === 'draft' ? <Button disabled={busy || !!pull.submitted} data-testid="pr-ready" onClick={() => transition('ready')}>Ready for review</Button> :
          <Button size="sm" variant="outline" disabled={busy} data-testid="pr-to-draft" onClick={() => transition('draft')}>
            <GitPullRequestDraft />Convert to draft</Button>}
        {!pull.submitted && <Button size="sm" variant="outline" disabled={busy} data-testid="pr-refresh" onClick={() => transition('refresh')}>
          <RefreshCw />Recheck revisions</Button>}
        <Button size="sm" variant="ghost" disabled={busy} data-testid="pr-close" onClick={() => transition('close')}>Close pull request</Button>
      </>}
      {canManage && status === 'closed' && <Button disabled={busy} data-testid="pr-reopen" onClick={() => transition('reopen')}>Reopen pull request</Button>}
    </Card>
  </aside>
}

export function PullRequestDetail(props: Props) {
  const { pull, save, busy, desk, edit, port, viewerId } = props
  const [tab, setTab] = useState('conversation')
  const [anchor, setAnchor] = useState<PullAnchor>()
  const [location, setLocation] = useState<PullAnchor>()
  const locate = (next: PullAnchor) => { setLocation(next); setTab('changes') }
  const comment = (next: PullAnchor) => { setAnchor(next); setTab('conversation') }
  const { checks, branchId, branchName, id } = pull
  const passed = checks?.complete && !checks.counts.error && !checks.removed
  const onSource = desk.currentBranch?.branchId === branchId && desk.currentBranch.modelId === desk.model?.modelId
  const discussions = pull.threads.filter(t => !t.resolved).length
  const context = {
    pullRequest: pull, model: desk.model, branchChannel: desk.connected ? desk.branchChannel ?? null : null, currentBranch: desk.currentBranch ?? null,
    branches: desk.branches ?? [],
    onShowInModel: (ids: readonly string[], label?: string) => desk.onShowInModel(ids, label, id),
    onOpenSheet: (sheetId: string) => desk.onOpenSheet(sheetId, id),
  }
  const timeline = {
    pull, save, busy, anchor, viewerId, reactions: !!port.live, locate, clearAnchor: () => setAnchor(undefined),
    canResolve: pull.canComment && (pull.canManage || pull.canReview),
  }
  const sections = [
    { id: 'conversation', label: 'Conversation', icon: MessagesSquare, count: pull.threads.length },
    { id: 'changes', label: 'Changes', icon: ScanEye, count: pull.elementIds.length },
    { id: 'checks', label: 'Checks', icon: ListChecks, count: checks?.total },
  ]
  return <>
    <header className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Status status={pull.status} />
        <h1 className="mr-auto min-w-0 text-2xl font-semibold tracking-tight">{pull.title} <span className="font-normal text-muted-foreground">#{pull.number}</span></h1>
        {desk.onOpenPullRequestBranch && !onSource &&
          <Button size="sm" variant="ghost" data-testid="pr-open-branch" disabled={busy}
            className="h-auto max-w-full py-1.5 whitespace-normal" onClick={() => desk.onOpenPullRequestBranch?.(branchId, id)}>
            <ArrowUpRight aria-hidden />Open {branchName}
          </Button>}
        {pull.canManage && (pull.status === 'draft' || pull.status === 'open') &&
          <Button size="sm" variant="outline" data-testid="pr-edit" disabled={busy} onClick={edit}><Pencil />Edit</Button>}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {pull.status === 'merged' && <span className="text-xs text-muted-foreground">Reviewed revisions</span>}
        <Branches pull={pull} />
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Avatar name={pull.author.name} small />Opened by <bdi>{pull.author.name}</bdi> · <DateLabel at={pull.createdAt} /></span>
        <span className="flex flex-wrap items-center gap-3 text-xs">
        <span className="flex items-center gap-1">{passed && <CircleCheck aria-hidden className="size-3.5" />}{checkState(checks)}</span><span>{discussions} unresolved {discussions === 1 ? 'thread' : 'threads'}</span>
        </span>
      </div>
      {pull.submitted && <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
        <RefreshCw className="size-4" aria-hidden />
        <span className="mr-auto">Showing the latest changes and checks. Last submitted pair · Rev {pull.submitted.branchHead} into Rev {pull.submitted.mainHead}.</span>
        {pull.canManage && <Button size="sm" disabled={busy} data-testid="pr-refresh"
          onClick={() => void save({ action: 'pullTransition', event: 'refresh', id, version: pull.version,
            expected: { branchHead: pull.branchHead, mainHead: pull.mainHead } })}>Submit current revisions for review</Button>}
      </div>}
    </header>
    <Tabs value={tab} onValueChange={next => { setTab(next); setLocation(undefined) }} className="min-w-0">
      <TabsList aria-label="Pull request details" variant="line" className="h-auto w-full flex-wrap justify-start">
        {sections.map(({ id, icon: Icon, label, count }) => <TabsTrigger value={id} key={id} data-testid={'pr-tab-' + id} className="gap-2 px-2 py-2">
          <Icon className="size-4" aria-hidden />{label}
          {count !== undefined && <Badge variant="secondary" className="px-1.5 text-xs">{count}</Badge>}
        </TabsTrigger>)}
      </TabsList>
      <TabsContent value="conversation" forceMount className="mt-4 grid min-w-0 items-start gap-5 data-[state=inactive]:hidden lg:grid-cols-[minmax(0,1fr)_19rem]">
        <PullRequestTimeline {...timeline} />
        <Decisions {...props} />
      </TabsContent>
      <TabsContent value="changes" forceMount={port.live ? true : undefined} className="mt-4 min-w-0 data-[state=inactive]:hidden">
        {port.live ? <ReviewSurface visible={tab === 'changes'} port={port} pull={pull} initial={location} comment={comment} />
          : desk.onComparePullRequest ? <PullRequestChanges {...context} onCompare={desk.onComparePullRequest}
          onComment={comment} /> : <p>Visual comparison is unavailable here.</p>}
      </TabsContent>
      <TabsContent value="checks" className="mt-4 space-y-4">
        <Card className="gap-2 px-4">
          <h2 className="flex items-center gap-2 font-semibold">{passed && <CircleCheck className="size-4" />}{checkState(checks)}</h2>
          {checks ? <>
            <p className="text-xs text-muted-foreground">{mergeCheckScopeWords(checks.revision, checks.scope)} · {checks.total} {checks.total === 1 ? 'finding' : 'findings'} · {checks.counts.error} errors · {checks.counts.warning} warnings · {checks.counts.info} informational</p>
            <CheckCoverage checks={checks} />
          </> : <p>Checks have not run for this revision.</p>}
        </Card>
        <PullRequestFindings {...context} locate={port.live ? locate : undefined} />
      </TabsContent>
    </Tabs>
  </>
}
