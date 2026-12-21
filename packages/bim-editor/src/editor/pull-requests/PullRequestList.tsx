import { useState } from 'react'
import { MessagesSquare, Search, SearchX } from 'lucide-react'
import { NativeSelect } from '@permitzip/bim-ui'
import { Button } from '../../ui/button'
import { Card } from '../../ui/card'
import { Input } from '../../ui/input'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../ui/empty'
import { Avatar, Branches, DateLabel, Status, checkState, reviews, reviewState, statuses, type Pull } from './presentation'

export interface Filters {
  state: 'all' | Pull['status']
  search: string
  author: string
  reviewer: string
  target: string
  review: string
  checks: string
  discussions: string
}
export const initialFilters: Filters = { state: 'all', search: '', author: '', reviewer: '', target: '', review: '', checks: '', discussions: '' }

function listChecks(p: Pull) {
  return p.outdated ? 'Verify latest revisions' : checkState(p.checks)
}

function matches(p: Pull, f: Filters) {
  const words = f.search.trim().toLowerCase().split(/\s+/)
  const text = ['#' + p.number, p.title, p.body, p.branchName, p.targetName, p.author.name, ...p.reviewers.map(r => r.name)].join(' ').toLowerCase()
  return words.every(word => text.includes(word))
    && (!f.author || f.author === p.author.id)
    && (!f.reviewer || p.reviewers.some(r => r.id === f.reviewer))
    && (!f.target || (p.targetId ?? '~') === f.target)
    && (!f.review || reviewState(p) === f.review)
    && (!f.checks || listChecks(p) === f.checks)
    && (!f.discussions || p.threads.some(t => !t.resolved))
}

type Option = readonly [string, string]
const PAGE = 30

export function PullRequestList({ viewerId, pulls, open, filters, onFilter }: {
  viewerId: string
  pulls: readonly Pull[]
  open: (id: string) => void
  filters: Filters
  onFilter: (next: Filters) => void
}) {
  const [limit, setLimit] = useState(PAGE)
  function change(update: Partial<Filters>) {
    setLimit(PAGE)
    onFilter({ ...filters, ...update })
  }
  const mine = filters.reviewer === viewerId && filters.state === 'open'
  const assigned = pulls.filter(p => p.status === 'open' && p.reviewers.some(r => r.id === viewerId)).length
  const filtered = pulls.filter(p => matches(p, filters))
  const shown = filtered.filter(p => filters.state === 'all' || p.status === filters.state)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.number - a.number)
  function select(field: Exclude<keyof Filters, 'search' | 'state'>, title: string, options: readonly Option[]) {
    return <NativeSelect aria-label={title} data-testid={'pr-filter-' + field} className="h-8 w-auto max-w-full text-xs"
      value={filters[field]} onChange={e => change({ [field]: e.target.value })}>
      <option value="">{title}</option>
      {[...new Map(options)].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </NativeSelect>
  }
  return <>
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden />
        <Input aria-label="Search pull requests" data-testid="pr-search" type="search" placeholder="Search by title, number, branch or person"
          className="h-9 pl-9" value={filters.search} onChange={e => change({ search: e.target.value })} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {select('author', 'Author', pulls.map(p => [p.author.id, p.author.name]))}
        {select('reviewer', 'Reviewer', pulls.flatMap(p => p.reviewers.map(r => [r.id, r.name] as const)))}
        {select('target', 'Target branch', pulls.map(p => [p.targetId ?? '~', p.targetName]))}
        {select('review', 'Review status', Object.entries(reviews).map(([key, r]) => [key, r.label]))}
        {select('checks', 'Checks', pulls.map(p => [listChecks(p), listChecks(p)]))}
        {select('discussions', 'Comments', [['unresolved', 'Unresolved threads']])}
        {Object.entries(filters).some(([key, v]) => key === 'state' ? v !== 'all' : !!v) &&
          <Button size="sm" variant="ghost" onClick={() => change(initialFilters)}>Clear filters</Button>}
      </div>
    </div>
    <Card className="gap-0 py-0">
      <nav aria-label="Pull request status" className="flex flex-wrap items-center gap-1 border-b bg-muted/40 p-2">
        {(['all', 'open', 'draft', 'merged', 'closed'] as const).map(key => {
          const active = filters.state === key
          return <Button variant={active ? 'outline' : 'ghost'} size="sm" key={key} aria-pressed={active}
            onClick={() => change({ state: key })} data-testid={'pr-filter-' + key}>
            {key === 'all' ? 'All' : statuses[key].label}
            <span className="ml-1 text-xs text-muted-foreground tabular-nums">{key === 'all' ? filtered.length : filtered.filter(p => p.status === key).length}</span>
          </Button>
        })}
        <Button size="sm" variant={mine ? 'outline' : 'ghost'} aria-pressed={mine} className="ml-auto"
          data-testid="pr-filter-mine" onClick={() => change(mine ? initialFilters : { ...initialFilters, state: 'open', reviewer: viewerId })}>
          Assigned to me <span className="ml-1 text-xs text-muted-foreground tabular-nums">{assigned}</span>
        </Button>
      </nav>
      {!shown.length ? <Empty className="py-12">
        <EmptyHeader>
          <SearchX className="size-6 text-muted-foreground" aria-hidden />
          <EmptyTitle>{pulls.length ? 'No matching pull requests' : 'No pull requests yet'}</EmptyTitle>
          <EmptyDescription>{pulls.length ? 'Try another search or clear the filters.' : 'Open a branch with saved changes to start a review.'}</EmptyDescription>
        </EmptyHeader>
        {!!pulls.length && <Button variant="outline" size="sm" onClick={() => change(initialFilters)}>Show all</Button>}
      </Empty> : <ul className="divide-y">
        {shown.slice(0, limit).map(p => {
          const outstanding = p.threads.filter(t => !t.resolved).length
          return <li key={p.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 hover:bg-muted/30">
            <div className="flex min-w-0 flex-1 basis-72 flex-col items-start gap-1.5">
              <div className="flex max-w-full flex-wrap items-center gap-2">
                <Status status={p.status} />
                <Button variant="link" data-testid={'pr-row-' + p.number} onClick={() => open(p.id)}
                  className="h-auto max-w-full p-0 text-left font-semibold whitespace-normal text-foreground [overflow-wrap:anywhere]">
                  {p.title} <span className="shrink-0 font-normal text-muted-foreground">#{p.number}</span>
                </Button>
              </div>
              <Branches pull={p} />
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"><Avatar small name={p.author.name} />Opened by <bdi>{p.author.name}</bdi> · Updated <DateLabel at={p.updatedAt} /></p>
            </div>
            <div className="flex min-w-0 flex-col gap-1 text-xs">
              <span className="font-medium">{!p.reviewers.length ? 'Unassigned' : p.status === 'draft' ? 'Assigned' : reviews[reviewState(p)].label}</span>
              <span className="max-w-56 truncate text-muted-foreground">{p.reviewers.map(r => r.name).join(', ')}</span>
              <span>{listChecks(p)}</span>
            </div>
            <span className="flex items-center gap-1 text-xs text-muted-foreground" title="Unresolved threads">
              <MessagesSquare aria-hidden className="size-4" />{outstanding} unresolved
            </span>
          </li>
        })}
      </ul>}
      {shown.length > limit && <Button className="m-2" variant="ghost" onClick={() => setLimit(n => n + PAGE)}>Show more ({shown.length - limit} remaining)</Button>}
    </Card>
  </>
}
