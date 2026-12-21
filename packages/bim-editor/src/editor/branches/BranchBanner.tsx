'use client'

import type { ReactNode } from 'react'
import type { BranchRef, MergeConflict } from '@permitzip/bim-kernel'
import { Badge, Button } from '@permitzip/bim-ui'
import GitBranchIcon from 'lucide-react/icons/git-branch'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { proposalWords, type BranchProposal } from './useBranchProposals'

export interface BranchRebaseConflictBanner {
  readonly message: string
  readonly conflicts: readonly MergeConflict[]
}

export interface BranchBannerProps {
  readonly branch: BranchRef
  readonly parentName?: string
  readonly onBackToMain: () => void
  /** Absent: the person can't close branches (the button is not shown). */
  readonly onClose?: () => void
  /** Absent: the person can't update this branch from Main. */
  readonly onUpdateFromMain?: () => void
  readonly updatingFromMain?: boolean
  /** Primary merge action callback when no custom `proposeMergeAction` node is supplied. */
  readonly onProposeMerge?: () => void
  /** Custom primary merge action element (e.g. a tooltip-wrapped Propose merge button). */
  readonly proposeMergeAction?: ReactNode
  readonly rebaseConflict?: BranchRebaseConflictBanner | null
  readonly onDismissConflict?: () => void
  /** #1339: absent: this person or server can't merge branches into branches (the button is not shown). */
  readonly onMergeIntoBranch?: () => void
  /** The proposal for this branch, including the review state when known. */
  readonly proposal?: BranchProposal
  /** Opens that proposal. Absent: the badge shows without the button. */
  readonly onReviewProposal?: () => void
}

/** Embedded branch controls and expanded warnings: branch origin, current status and available actions. */
export function BranchBanner({
  branch,
  parentName = 'Main',
  onBackToMain,
  onClose,
  onUpdateFromMain,
  updatingFromMain,
  onProposeMerge,
  proposeMergeAction,
  rebaseConflict,
  onDismissConflict,
  onMergeIntoBranch,
  proposal,
  onReviewProposal,
}: BranchBannerProps) {
  const ended = branch.state === 'merged' || branch.state === 'closed'
  const hasLandedChanges = branch.state === 'merged' || proposal?.status === 'partly_merged'
  const shownConflicts = rebaseConflict?.conflicts.slice(0, 5) ?? []
  const hiddenCount = rebaseConflict ? Math.max(0, rebaseConflict.conflicts.length - shownConflicts.length) : 0
  const hasProposeMerge = !ended && Boolean(proposeMergeAction || onProposeMerge)
  const pending = !ended && (proposal || branch.state === 'merge_proposed')
  return (
    <Alert role="status" aria-live="polite">
      <GitBranchIcon aria-hidden />
      <AlertTitle>
        Branch: {branch.name} (from {parentName === 'Main' ? '' : `“${parentName}” `}version {branch.baseRevision}).
        {!hasLandedChanges && ' Main is not changed.'}
      </AlertTitle>
      {ended ? (
        <AlertDescription>
          {branch.state === 'merged' ? 'This branch was merged. Start a new branch to keep working.' : 'This branch was closed. Start a new branch to keep working.'}
        </AlertDescription>
      ) : rebaseConflict ? (
        <AlertDescription data-testid="branch-rebase-conflicts">
          <p>{rebaseConflict.message}</p>
          {shownConflicts.length > 0 ? (
            <ul className="mt-1 list-disc pl-4 text-xs">
              {shownConflicts.map((conflict, idx) => {
                const fields = conflict.fields?.map((f) => f.path).filter(Boolean).join(', ')
                return (
                  <li key={`${conflict.elementId}-${fields || idx}`}>
                    <span className="font-mono">{conflict.elementId}{fields ? `.${fields}` : ''}</span>: {conflict.words}
                  </li>
                )
              })}
              {hiddenCount > 0 ? <li>And {hiddenCount} more conflict{hiddenCount === 1 ? '' : 's'}.</li> : null}
            </ul>
          ) : null}
          {onDismissConflict ? (
            <Button size="sm" variant="ghost" className="mt-1 h-6 px-2 text-xs" onClick={onDismissConflict}>
              Dismiss
            </Button>
          ) : null}
        </AlertDescription>
      ) : null}
      {pending ? (
        <AlertDescription className="flex flex-wrap items-center gap-1.5" data-testid="branch-banner-proposal">
          <Badge>{proposalWords(proposal)}</Badge>
          <span>Approval alone does not merge changes into {parentName === 'Main' ? 'Main' : `“${parentName}”`}.</span>
          {onReviewProposal ? (
            <Button size="sm" variant="outline" onClick={onReviewProposal} data-testid="branch-banner-review-proposal">
              Review the merge proposal
            </Button>
          ) : null}
        </AlertDescription>
      ) : null}
      <div className="col-span-full mt-1 flex flex-wrap items-center gap-1.5" data-testid="branch-banner-actions">
        {onUpdateFromMain && !ended ? (
          <Button size="sm" variant="outline" disabled={updatingFromMain} onClick={onUpdateFromMain} data-testid="branch-update-from-main">
            {parentName === 'Main' ? (updatingFromMain ? 'Updating from Main…' : 'Update from Main') : updatingFromMain ? `Updating from “${parentName}”…` : `Update from “${parentName}”`}
          </Button>
        ) : null}
        {!ended && proposeMergeAction ? (
          proposeMergeAction
        ) : !ended && onProposeMerge ? (
          <Button size="sm" onClick={onProposeMerge} data-testid="branch-propose-merge">
            Propose merge
          </Button>
        ) : null}
        {onMergeIntoBranch && !ended ? (
          <Button size="sm" variant="outline" onClick={onMergeIntoBranch} data-testid="branch-merge-into">
            Merge into branch…
          </Button>
        ) : null}
        <Button size="sm" variant={hasProposeMerge ? 'outline' : 'default'} onClick={onBackToMain}>
          Back to Main
        </Button>
        {onClose && !ended ? (
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close branch…
          </Button>
        ) : null}
      </div>
    </Alert>
  )
}
