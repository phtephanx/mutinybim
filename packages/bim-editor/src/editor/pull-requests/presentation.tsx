import { ArrowRight, CircleCheck, CircleDashed, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, MessageSquareWarning } from 'lucide-react'
import type { PullPerson, PullRequestAction, PullRequestView } from '@permitzip/bim-sync'
import { Badge } from '../../ui/badge'

export type Pull = PullRequestView
export type Save = (action: PullRequestAction) => Promise<boolean>
/** Display names can collide. The existing account ID stays stable when the
 * candidate list is reordered, unlike a numbered suffix. */
export function personChoices(candidates: readonly PullPerson[], selected: readonly string[] = []) {
  const people = new Map(candidates.map(person => [person.id, person.name]))
  for (const id of selected) if (!people.has(id)) people.set(id, 'Former editor (remove to save)')
  const key = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  const counts = new Map<string, number>()
  for (const name of people.values()) {
    const normalized = key(name)
    counts.set(normalized, (counts.get(normalized) ?? 0) + 1)
  }
  return Array.from(people, ([id, name]) => ({
    id,
    name: counts.get(key(name)) === 1 && key(name) ? name : `${name} (${id})`,
  }))
}

export const statuses = {
  open: { label: 'Open', icon: GitPullRequest },
  draft: { label: 'Draft', icon: GitPullRequestDraft },
  merged: { label: 'Merged', icon: GitMerge },
  closed: { label: 'Closed', icon: GitPullRequestClosed },
}
export const reviews = {
  approved: { label: 'Approved', icon: CircleCheck },
  changes_requested: { label: 'Changes requested', icon: MessageSquareWarning },
  pending: { label: 'Review requested', icon: CircleDashed },
}
export function reviewState(pull: Pull) {
  if (pull.reviewers.some(r => r.state === 'changes_requested')) return 'changes_requested'
  if (!pull.reviewers.length || pull.reviewers.some(r => r.state === 'pending')) return 'pending'
  return 'approved'
}
export function checkState(checks: Pull['checks']) {
  if (!checks) return 'No checks'
  if (!checks.complete) return 'Checks incomplete'
  if (checks.counts.error) return 'Checks failed'
  if (checks.counts.warning) return 'Warnings'
  if (checks.removed) return 'Review removals'
  return 'Source checks passed'
}

export function Status({ status }: { status: Pull['status'] }) {
  const { icon: Icon, label } = statuses[status]
  return <Badge variant={status === 'open' ? 'default' : 'secondary'} className="gap-1 rounded-full px-2 py-1">
    <Icon aria-hidden className="size-3.5" />{label}
  </Badge>
}
export function Branches({ pull }: { pull: Pull }) {
  return <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
    <GitBranch className="size-3.5" aria-hidden />
    <bdi className="font-medium text-foreground">{pull.branchName}</bdi> Rev {pull.branchHead}
    <ArrowRight className="size-3.5" aria-label="into" />
    <bdi className="font-medium text-foreground">{pull.targetName}</bdi> Rev {pull.mainHead}
  </span>
}
export function DateLabel({ at }: { at: string }) {
  const date = new Date(at)
  return <time dateTime={at} title={date.toLocaleString()}>{date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
}
export function Author({ author, agent }: { author: PullPerson; agent?: PullPerson }) {
  return <span><bdi className="font-semibold">{author.name}</bdi>{agent && <> via <bdi>{agent.name}</bdi></>}</span>
}


export function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  const words = name.trim().split(/\s+/)
  const initials = [words[0], words.length > 1 ? words.at(-1) : ''].map(word => Array.from(word ?? '')[0]).join('').toUpperCase()
  return <span aria-hidden className={`inline-flex shrink-0 items-center justify-center rounded-full bg-secondary font-semibold text-secondary-foreground ring-1 ring-border ${small ? 'size-6 text-[10px]' : 'size-8 text-xs'}`}>
    {initials || '?'}
  </span>
}
