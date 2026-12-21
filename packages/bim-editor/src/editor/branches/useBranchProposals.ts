'use client'

import { useCallback, useEffect, useState } from 'react'
import type { PullRequestView } from '@permitzip/bim-sync'
import { useOptionalEditorHost } from '@permitzip/bim-editor/host'
import { EditorServiceUnavailableError } from '@permitzip/bim-editor/host/unavailable'
import { proposalReview, type ProposalEvidence, type ProposalReview } from '../../contracts/bim/merge/model'
import { fetchMergesFrom } from '../../contracts/bim/responsibilities/client'

/** What the branch list and banner say of a branch whose merge waits for people. */
export const MERGE_PROPOSED_WORDS = 'Merge proposed, awaiting approval'

/** A proposed merge into the branch's parent that has not completely landed. */
export interface BranchProposal {
  readonly id: string
  /** As the proposal store keeps it: `open` (nothing landed yet) or `partly_merged`. */
  readonly status: string
  readonly review?: ProposalReview
  readonly pullNumber?: number
}

export function proposalWords(proposal?: BranchProposal): string {
  if (proposal?.pullNumber !== undefined) {
    const number = '#' + proposal.pullNumber
    if (proposal.status === 'draft') return 'Draft ' + number
    if (proposal.review === 'declined') return number + ' · Changes requested'
    if (proposal.review === 'approved') return number + ' · Ready to merge'
    return 'Open pull request ' + number
  }
  const partial = proposal?.status === 'partly_merged'
  switch (proposal?.review) {
    case 'approved': return partial ? 'Partly merged, remainder approved' : 'Approved, pending merge'
    case 'partly_approved': return partial ? 'Partly merged, remainder partly approved' : 'Partly approved, pending merge'
    case 'waiting': return partial ? 'Partly merged, awaiting approval' : MERGE_PROPOSED_WORDS
    case 'declined': return partial ? 'Partly merged, review declined' : 'Review declined'
    case 'conflict': return partial ? 'Partly merged, conflict' : 'Merge conflict'
    default: return partial ? 'Partly merged' : 'Pending merge'
  }
}

/** Pending proposal states: the branch's work is not (all) on its parent yet. */
function proposalPending(status: string): boolean {
  return status === 'open' || status === 'partly_merged'
}

type StoredProposal = ProposalEvidence & {
  readonly id: string
  readonly branchId: string
  readonly status: string
  readonly createdAt?: string
}

/** The newest pending proposal per branch. Only project review state for the retained rows. */
export function pendingProposalsByBranch(proposals: readonly StoredProposal[]): ReadonlyMap<string, BranchProposal> {
  const newest = new Map<string, StoredProposal>()
  for (const p of proposals) {
    if (!proposalPending(p.status)) continue
    const prev = newest.get(p.branchId)
    if (!prev || (prev.createdAt ?? '') < (p.createdAt ?? '')) newest.set(p.branchId, p)
  }
  return new Map([...newest].map(([branchId, p]) => [branchId, { id: p.id, status: p.status, review: proposalReview(p) }]))
}

// A pull request keeps its own stable discussion id across refreshed proposals.
// A neutral open badge is safer than inferring approval from a partial vote.
export function pullProposalsByBranch(pulls: readonly Pick<PullRequestView, 'branchId' | 'id' | 'number' | 'status' | 'reviewers' | 'blockers'>[]) {
  const proposals = new Map<string, BranchProposal>()
  for (const pull of pulls) {
    if (pull.status !== 'open' && pull.status !== 'draft') continue
    const changes = pull.reviewers.some(reviewer => reviewer.state === 'changes_requested')
    proposals.set(pull.branchId, {
      id: pull.id, status: pull.status, pullNumber: pull.number,
      review: changes ? 'declined' : !pull.blockers.length && pull.status === 'open' ? 'approved' : undefined,
    })
  }
  return proposals
}

const NONE: ReadonlyMap<string, BranchProposal> = new Map()

/**
 * Which branches of the project have a pending merge proposal,
 * from the same store Checklist › Merges reads. A host without merge review
 * (or a failed read) gives no badges; it never hides a branch. A failed
 * refresh clears the badges because access may have changed.
 */
export function useBranchProposals(projectId: string | undefined, enabled: boolean, channel: object | null) {
  const data = useOptionalEditorHost()?.data
  const port = data?.pullRequests ?? data?.responsibilities
  const [nonce, setNonce] = useState(0)
  const [answer, setAnswer] = useState<{ readonly projectId: string; readonly port: typeof port; readonly channel: typeof channel; readonly proposals: ReadonlyMap<string, BranchProposal> } | null>(null)

  useEffect(() => {
    if (!enabled || !projectId || !port) return
    const controller = new AbortController()
    const load = 'request' in port
      ? port.request({ action: 'pullList' }).then(answer => pullProposalsByBranch(answer.pulls))
      : fetchMergesFrom(port, projectId, controller.signal).then(merges => pendingProposalsByBranch(merges.proposals))
    load.then(
      (proposals) => {
        if (!controller.signal.aborted) setAnswer({ projectId, port, channel, proposals })
      },
      (err: unknown) => {
        if (controller.signal.aborted) return
        setAnswer(null)
        if (err instanceof EditorServiceUnavailableError) return
        console.warn('[branches] reading merge proposals failed; the branch list shows no proposal badges', err)
      },
    )
    return () => controller.abort()
  }, [port, projectId, channel, enabled, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  return { proposals: enabled && answer && answer.projectId === projectId && answer.port === port && answer.channel === channel ? answer.proposals : NONE, reload }
}
