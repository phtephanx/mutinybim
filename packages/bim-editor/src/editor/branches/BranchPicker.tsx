'use client'

import type { ReactNode } from 'react'
import type { BranchRef } from '@permitzip/bim-kernel'
import { Badge } from '@permitzip/bim-ui'
import CheckIcon from 'lucide-react/icons/check'
import ChevronDownIcon from 'lucide-react/icons/chevron-down'
import GitBranchIcon from 'lucide-react/icons/git-branch'
import GitPullRequestIcon from 'lucide-react/icons/git-pull-request'
import PlusIcon from 'lucide-react/icons/plus'
import RotateCwIcon from 'lucide-react/icons/rotate-cw'
import { Button } from '../../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/dropdown-menu'
import { Spinner } from '../../ui/spinner'
import { isOpenBranch, parentNameOf, type BranchListState } from './useBranches'
import { MERGE_PROPOSED_WORDS, proposalWords, type BranchProposal } from './useBranchProposals'

export type BranchWithOptionalHead = BranchRef & { readonly headRevision?: number }

/** Clarifies that `baseRevision` is the parent's snapshot the branch started from (Main, or a parent branch, #1339), not the branch's own latest commit. */
export function branchRevisionLabel(branch: BranchWithOptionalHead, parentName = 'Main'): string {
  const head = branch.headRevision
  const from = parentName === 'Main' ? 'Main' : `“${parentName}”`
  const base =
    typeof head === 'number' && Number.isFinite(head)
      ? `Rev ${head} · branched from ${from} v${branch.baseRevision}`
      : `Branched from ${from} v${branch.baseRevision}`
  return `${base}${branch.state === 'merge_proposed' ? ', merge proposed' : ''}`
}

export interface BranchPickerProps {
  /** The branch this page has open (null: Main). */
  readonly current: BranchRef | null
  /** Actions for the current standalone branch, above the list of destinations. */
  readonly currentActions?: ReactNode
  readonly state: BranchListState
  /** Open a branch, or Main (null). */
  readonly onOpen: (branch: BranchRef | null) => void
  readonly onNewBranch: () => void
  readonly onApprovals?: () => void
  readonly onRetry: () => void
  /** Null when the person can start branches; otherwise why they can't (shown on the disabled item). */
  readonly cantStartReason: string | null
  /** Branches with a pending merge proposal, by branch id (absent: this host has no merge review). */
  readonly proposals?: ReadonlyMap<string, BranchProposal>
  /** Opens a branch's waiting merge proposal. Absent: the badge shows without an action. */
  readonly onReviewProposal?: (branch: BranchRef, proposal: BranchProposal) => void
  /** The menu opened or closed (the header asks the server for a fresh list as it opens). */
  readonly onOpenChange?: (open: boolean) => void
}

/** What a branch's row says beside its name: null for an open branch with nothing waiting. */
export function branchStatusWords(branch: BranchRef, proposal: BranchProposal | undefined): string | null {
  if (branch.state === 'merged') return 'Merged'
  if (branch.state === 'closed') return 'Closed'
  if (proposal || branch.state === 'merge_proposed') return proposalWords(proposal)
  return null
}

function BranchStatusBadge({ words }: { readonly words: string | null }) {
  if (!words) return null
  return (
    <Badge variant={words === MERGE_PROPOSED_WORDS ? 'default' : 'secondary'} className="w-fit font-medium" data-testid="branch-status">
      {words}
    </Badge>
  )
}

/**
 * Building Model › header › Branch: Main ▾. Main first, then every open
 * branch (a branch whose merge waits for approval says so, with a way to the
 * proposal), then merged and closed branches with their state: a branch
 * never leaves the list without saying why. Loading, error with Retry and
 * "No branches yet" are shown in the menu. A server without branches shows
 * nothing (`unavailable`).
 */
export function BranchPicker({ current, currentActions, state, onOpen, onNewBranch, onApprovals, onRetry, cantStartReason, proposals, onReviewProposal, onOpenChange }: BranchPickerProps) {
  if (state.status === 'unavailable') return null
  const others = state.status === 'ready' ? state.branches.filter((b) => !currentActions || b.modelId !== current?.modelId) : []
  const open = others.filter(isOpenBranch)
  const ended = others.filter((b) => !isOpenBranch(b))
  const currentProposal = current && isOpenBranch(current) ? proposals?.get(current.branchId) : undefined
  const progress = current && isOpenBranch(current) ? branchStatusWords(current, currentProposal) : null
  const row = (b: BranchRef) => {
    const proposal = isOpenBranch(b) ? proposals?.get(b.branchId) : undefined
    return (
      <DropdownMenuGroup key={b.modelId}>
        <DropdownMenuItem onSelect={() => onOpen(b)} data-testid="branch-row" data-branch-state={b.state} data-proposal={proposal && (proposal.review ?? 'pending')}>
          {current?.modelId === b.modelId ? <CheckIcon aria-hidden /> : <span aria-hidden className="size-4 shrink-0" />}
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate">{b.name}</span>
            <span className="text-xs text-muted-foreground" data-testid="branch-parent-label">{branchRevisionLabel(b, parentNameOf(b, state.status === 'ready' ? state.branches : []))}</span>
            <BranchStatusBadge words={branchStatusWords(b, proposal)} />
          </span>
        </DropdownMenuItem>
        {proposal && onReviewProposal ? (
          <DropdownMenuItem className="pl-8 text-xs" onSelect={() => onReviewProposal(b, proposal)} data-testid="branch-review-proposal">
            <GitPullRequestIcon aria-hidden />
            Review the merge proposal
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuGroup>
    )
  }
  return (
    <DropdownMenu {...(onOpenChange ? { onOpenChange } : {})}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="min-w-0 shrink gap-1.5 px-1.5 text-xs data-[branch]:bg-(--mutiny-subtle) data-[branch]:text-(--mutiny-accent)" data-branch={current ? 'active' : undefined} title={current?.name ?? 'Main'} aria-label={`Branch: ${current ? current.name : 'Main'}${progress ? `, ${progress.toLowerCase()}` : ''}. Change branch`}>
          <GitBranchIcon aria-hidden />
          <span className="min-w-0 max-w-44 truncate max-sm:hidden">{current ? current.name : 'Main'}</span>
          <ChevronDownIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[min(80dvh,var(--radix-dropdown-menu-content-available-height))] w-[min(21rem,92vw)] overflow-y-auto">
        {current && currentActions ? (
          <>
            <DropdownMenuLabel className="break-words">
              {current.name}
              <span className="block text-xs font-normal text-muted-foreground">{branchRevisionLabel(current)}</span>
              <span className="block text-xs font-normal text-muted-foreground">Changes here leave Main untouched.</span>
              <span className="mt-1 block font-normal"><BranchStatusBadge words={branchStatusWords(current, currentProposal)} /></span>
            </DropdownMenuLabel>
            <DropdownMenuGroup>{currentActions}</DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={() => onOpen(null)}>
            {current === null ? <CheckIcon aria-hidden /> : <span aria-hidden className="size-4 shrink-0" />}
            {currentActions ? 'Back to Main' : 'Main'}
          </DropdownMenuItem>
          {current === null && onApprovals && <DropdownMenuItem onSelect={onApprovals}>Branch approvals…</DropdownMenuItem>}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="flex items-center gap-2">
          {currentActions ? 'Other branches' : 'Branches'}
          {state.status === 'ready' && state.refreshing ? (
            <span role="status" className="flex items-center gap-1 text-xs font-normal text-muted-foreground" data-testid="branch-list-refreshing">
              <Spinner aria-hidden className="size-3" /> Refreshing…
            </span>
          ) : null}
        </DropdownMenuLabel>
        {state.status === 'loading' ? (
          <div role="status" className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
            <Spinner aria-hidden /> Loading branches…
          </div>
        ) : null}
        {state.status === 'error' || (state.status === 'ready' && state.refreshError) ? (
          <div role="alert" className="flex flex-col gap-2 px-2 py-1.5 text-sm">
            <span>
              {state.status === 'error' ? <>Couldn&apos;t load branches: {state.message}</> : <>Couldn&apos;t refresh branches: {state.refreshError} The list below is from the last answer.</>}
            </span>
            <Button variant="outline" size="sm" onClick={onRetry}>
              <RotateCwIcon aria-hidden /> Retry
            </Button>
          </div>
        ) : null}
        {state.status === 'ready' && open.length === 0 ? (
          <div className="px-2 py-1.5 text-sm text-muted-foreground">{currentActions ? 'No other open branches' : ended.length > 0 ? 'No open branches' : 'No branches yet'}</div>
        ) : null}
        {open.map(row)}
        {ended.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Merged or closed</DropdownMenuLabel>
            {ended.map(row)}
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={cantStartReason !== null} onSelect={onNewBranch} title={cantStartReason ?? undefined}>
          <PlusIcon aria-hidden />
          <span className="flex flex-col">
            <span>New branch…</span>
            {cantStartReason ? <span className="text-xs text-muted-foreground">{cantStartReason}</span> : null}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
