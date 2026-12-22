import { useEffect, useRef, useState } from 'react'
import { CheckCheck, ChevronRight, CircleDot, GitCommitHorizontal, MessageSquare, X } from 'lucide-react'
import type { PullAnchor, PullThread, PullCommit, PullEvent } from '@permitzip/bim-sync'
import { Field, Label, Textarea } from '@permitzip/bim-ui'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Card } from '../../ui/card'
import { Reactions } from './Reactions'
import { Avatar, Author, DateLabel, type Pull, type Save } from './presentation'

function eventLabel(kind: string) {
  switch (kind) {
    case 'ready': return 'marked ready for review'
    case 'request_review': return 'requested review'
    case 'finding': return 'reported a finding'
    case 'draft': return 'marked as draft'
    case 'close': return 'closed this pull request'
    case 'reopen': return 'reopened this pull request'
    case 'refreshed': return 'updated revisions and checks'
    case 'resolved': return 'resolved a thread'
    case 'reopened_thread': return 'reopened a thread'
    case 'changes_requested': return 'requested changes'
    default: return kind.replaceAll('_', ' ')
  }
}

function CommentBox({ pull, save, busy, thread, anchor, cancel }: {
  pull: Pull
  save: Save
  busy: boolean
  thread?: PullThread
  anchor?: PullAnchor
  cancel?: () => void
}) {
  const [body, setBody] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (thread?.id !== undefined || anchor) ref.current?.focus()
  }, [thread?.id, anchor])
  const id = thread ? 'reply-' + thread.id : 'pr-comment-body'
  const submit = async () => {
    if (busy || !body.trim() || (anchor && anchor.revision !== pull.branchHead)) return
    const saved = await save({ action: 'pullComment', id: pull.id, version: pull.version, body: body.trim(),
      ...(thread ? { threadId: thread.id } : { anchor }) })
    if (saved) {
      setBody('')
      cancel?.()
    }
  }
  return <form className="flex flex-col gap-2" onSubmit={e => {
    e.preventDefault()
    void submit()
  }}>
    {anchor && <div className="flex items-center gap-2 text-xs">
      <Badge variant="secondary">{anchor.kind} · Rev {anchor.revision}</Badge>{anchor.label}
      {anchor.revision !== pull.branchHead && <span role="status">Earlier revision. Remove this location or choose it again.</span>}
      <Button type="button" variant="ghost" size="icon-xs" aria-label="Remove comment anchor" onClick={cancel}><X /></Button>
    </div>}
    <Field>
      <Label htmlFor={id}>{thread ? 'Reply to thread' : 'Add a comment'}</Label>
      <Textarea ref={ref} id={id} data-testid={thread ? 'pr-reply-body' : 'pr-comment-body'} maxLength={4000} value={body}
        placeholder={thread ? 'Write a reply' : 'Ask a question or share feedback'} onChange={e => setBody(e.target.value)} />
    </Field>
    <div className="flex justify-end gap-2">
      {thread && <Button type="button" variant="ghost" size="sm" onClick={cancel}>Cancel</Button>}
      <Button type="submit" size="sm" disabled={busy || !body.trim() || (!!anchor && anchor.revision !== pull.branchHead)} data-testid={thread ? 'pr-reply-submit' : 'pr-comment-submit'}>
        {thread ? 'Send reply' : 'Comment'}
      </Button>
    </div>
  </form>
}

interface Actions {
  pull: Pull
  save: Save
  busy: boolean
  canResolve: boolean
  viewerId: string
  reactions: boolean
  locate: (anchor: PullAnchor) => void
}

function Thread({ pull, thread, save, busy, canResolve, viewerId, reactions, locate }: Actions & { thread: PullThread }) {
  const [reply, setReply] = useState(false)
  const [expanded, setExpanded] = useState<boolean>()
  const visible = expanded ?? !thread.resolved
  const anchor = thread.anchor
  const first = thread.comments[0]
  return <Card className="gap-0 py-0" data-testid="pr-thread">
    <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2 text-xs">
      <Button size="xs" variant="ghost" className="gap-1" aria-expanded={visible} onClick={() => setExpanded(!visible)}>
        <ChevronRight className={visible ? 'rotate-90' : ''} />
        {thread.resolved ? <CheckCheck /> : <MessageSquare />}
        {thread.resolved ? 'Resolved' : 'Unresolved'} · {thread.comments.length}
      </Button>
      {first?.purpose && <Badge variant="outline">{first.purpose === 'request_review' ? 'Review requested' : 'Finding'}</Badge>}
      {first?.purpose === 'request_review' && !!first.recipients?.length &&
        <span>For <bdi>{first.recipients.map(r => r.name).join(', ')}</bdi></span>}
      {anchor && <Button size="xs" variant="link" className="max-w-full truncate"
        disabled={anchor.revision !== pull.branchHead} onClick={() => locate(anchor)}>
        {anchor.label || anchor.kind} · Rev {anchor.revision}{anchor.revision !== pull.branchHead && ' · Earlier revision'}
      </Button>}
      {canResolve && <Button className="ml-auto" size="xs" variant="outline" data-testid="pr-resolve" disabled={busy}
        onClick={() => void save({ action: 'pullResolve', id: pull.id, version: pull.version, threadId: thread.id, resolved: !thread.resolved })}>
        {thread.resolved ? 'Reopen thread' : 'Resolve thread'}</Button>}
    </div>
    {!visible && <p className="truncate px-4 py-2 text-xs text-muted-foreground">{first?.author.name} · {first?.body}</p>}
    <div hidden={!visible}>
      {thread.comments.map((c, index) => <div key={c.id} className={'flex gap-3 border-b p-3 last:border-b-0' + (index ? ' ml-6 border-l' : '')}>
        <Avatar name={c.agent?.name ?? c.author.name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs"><Author {...c} /><DateLabel at={c.createdAt} /></div>
          <p className="mt-1 whitespace-pre-wrap">{c.body}</p>
          {reactions && <Reactions {...{ comment: c, pull, viewerId, save, busy }} />}
        </div>
      </div>)}
      {pull.canComment && !thread.resolved && <div className="border-t px-3 py-1.5">
        {reply ? <CommentBox pull={pull} save={save} thread={thread} busy={busy} cancel={() => setReply(false)} /> :
          <Button size="sm" variant="ghost" data-testid="pr-reply" onClick={() => setReply(true)}>Reply</Button>}
      </div>}
    </div>
  </Card>
}

type Item = { kind: 'event'; event: PullEvent } | { kind: 'thread'; thread: PullThread } | { kind: 'commit'; commit: PullCommit }
type Group = Exclude<Item, { kind: 'commit' }> | { kind: 'commits'; commits: PullCommit[] }

function history(pull: Pull) {
  const items: (Item & { at: string })[] = []
  for (const event of pull.events) {
    if (['commented', 'replied', 'request_review', 'finding'].includes(event.kind)) continue
    items.push({ kind: 'event', event, at: event.createdAt })
  }
  for (const thread of pull.threads) items.push({ kind: 'thread', thread, at: thread.comments[0]?.createdAt ?? pull.createdAt })
  for (const commit of pull.commits ?? []) items.push({ kind: 'commit', commit, at: commit.committedAt })
  const groups: Group[] = []
  for (const item of items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (item.kind !== 'commit') {
      groups.push(item)
      continue
    }
    const last = groups.at(-1)
    if (last?.kind === 'commits') last.commits.push(item.commit)
    else groups.push({ kind: 'commits', commits: [item.commit] })
  }
  return groups
}

function Commits({ commits }: { commits: PullCommit[] }) {
  const [expanded, setExpanded] = useState(false)
  const fold = commits.length > 3
  const last = commits.at(-1)!
  return <li className="relative">
    <GitCommitHorizontal aria-hidden className="absolute top-1.5 -left-7 size-5 bg-background text-muted-foreground" />
    {fold && <Button variant="ghost" size="xs" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <ChevronRight className={expanded ? 'rotate-90' : ''} />{commits.length} commits · Rev {commits[0]!.revision}–{last.revision}
    </Button>}
    <ol className="divide-y rounded-lg border bg-card px-3">
      {(fold && !expanded ? [last] : commits).map(c =>
        <li key={c.revision} className="flex flex-wrap items-center gap-2 py-2 text-xs">
          <Avatar small name={c.actorName} />
          <div className="min-w-0 flex-1 basis-40">
            <p className="font-medium">{c.summary}</p>
            <p className="mt-0.5 text-muted-foreground"><bdi>{c.actorName}</bdi>{c.actorKind === 'agent' && ' · Agent'} · <DateLabel at={c.committedAt} /></p>
          </div>
          <Badge variant="secondary" className="font-mono">Rev {c.revision}</Badge>
        </li>)}
    </ol>
  </li>
}

export function PullRequestTimeline({ anchor, clearAnchor, ...actions }: Actions & {
  anchor?: PullAnchor
  clearAnchor: () => void
}) {
  const { pull, save, busy } = actions
  return <div className="flex min-w-0 flex-col gap-4">
    <Card className="gap-2 px-4">
      <div className="flex items-center gap-2 text-xs">
        <Avatar name={pull.author.name} /><Author author={pull.author} />
        <span className="text-muted-foreground">Description</span>
      </div>
      <p className="whitespace-pre-wrap leading-relaxed">{pull.body || 'No description provided.'}</p>
    </Card>
    {pull.earlierCommits && <p className="text-xs text-muted-foreground">Showing the latest 200 branch revisions.</p>}
    <ol className="ml-3 space-y-3 border-l pl-5">
      {history(pull).map(row => {
        if (row.kind === 'commits') return <Commits key={'commits-' + row.commits[0]!.revision} commits={row.commits} />
        if (row.kind === 'thread') return <li key={row.thread.id}><Thread {...actions} thread={row.thread} /></li>
        const event = row.event
        return <li key={event.id} className="relative py-1 text-sm">
          <CircleDot aria-hidden className="absolute top-1.5 -left-7 size-4 bg-background text-muted-foreground" />
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Author {...event} /><span>{eventLabel(event.kind)}</span>
            <span>Rev {event.branchHead}</span><DateLabel at={event.createdAt} />
          </div>
          {event.body && ['approved', 'changes_requested', 'refreshed', 'merged'].includes(event.kind) &&
            <p className="mt-1 whitespace-pre-wrap">{event.body}</p>}
          {event.kind === 'edited' && event.body && <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">Show edit</summary><p className="whitespace-pre-wrap">{event.body}</p>
          </details>}
        </li>
      })}
    </ol>
    {pull.canComment && <CommentBox pull={pull} save={save} busy={busy} anchor={anchor} cancel={clearAnchor} />}
  </div>
}
