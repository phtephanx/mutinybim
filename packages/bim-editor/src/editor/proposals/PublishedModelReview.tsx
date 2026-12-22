import { useEffect, useMemo, useRef, useState } from 'react'
import { branchModelId, compareModelSnapshots, type BimElement, type ModelState, type PartInstance } from '@permitzip/bim-kernel'
import { AgentProposalQueueDrawer, type AgentProposalQueueDrawerProps, type QueuedAgentProposal } from './AgentProposalQueue'
import { Button } from '../../ui/button'
import type { PublishedModelReview } from './published-comparison'

/** All context and referenced catalogs come from this connected authorized model.
 * Only selected fields change. Never hydrate a seller's private branch here. */
export function publishedProposal(model: ModelState, review: PublishedModelReview): QueuedAgentProposal | null {
  const expected = review.branchId ? branchModelId(review.modelId, review.branchId) : review.modelId
  if (model.modelId !== expected || model.revision !== review.revision) return null
  const before: Record<string, BimElement | null> = {}, after: Record<string, BimElement | null> = {}
  for (const change of review.comparison.changes) {
    const current = model.elements[change.id]
    const part = change.after
    const type = model.elements[part.typeId], level = model.elements[part.levelId]
    const phase = part.phaseCreated ? model.elements[part.phaseCreated] : undefined
    if ([current, type, level, phase].some(item => item && 'deleted' in item && item.deleted === true)) return null
    if ((!current && !part.partition) || (current && current.kind !== 'part') || type?.kind !== 'part_type' ||
        level?.kind !== 'level' ||
        (part.phaseCreated && (phase?.kind !== 'organization' || phase.entry.type !== 'phase'))) return null
    before[change.id] = current ?? null
    after[change.id] = {
      ...(current ?? { id: change.id, version: 0, authoredRev: {} }), ...part,
      values: { ...(current?.kind === 'part' ? current.values : {}), ...part.values },
    } as PartInstance
  }
  const ids = review.comparison.changes.map(change => change.id)
  const diff = compareModelSnapshots(before, after, ids)
  const labels = new Map(review.comparison.changes.map(change => [change.id, change.label]))
  const rows = (items: typeof diff.added) => items.map(item => ({ ...item, label: labels.get(item.id) ?? item.label }))
  return {
    id: 'published-comparison', title: review.comparison.title, summary: review.comparison.summary,
    agent: review.publicationPreview ? 'Publication preview' : 'Published review', modelId: review.modelId, baseRevision: review.revision, currentRevision: review.revision,
    stale: false, createdAt: '', status: 'pending', stepCount: 0,
    diff: { ...diff, added: rows(diff.added), modified: rows(diff.modified), removed: rows(diff.removed) },
    beforeElements: before, afterElements: after,
  }
}

type Props = Omit<AgentProposalQueueDrawerProps, 'queue' | 'readOnly' | 'rationales' | 'open' | 'onOpenChange'> & {
  readonly review: PublishedModelReview
  readonly connected: boolean
  readonly branchId: string | null
  readonly onClose: () => void
  readonly onDetails?: () => void
  readonly detailsLabel?: string
}

export function PublishedModelReviewPanel({ review, connected, branchId, onClose, onDetails, detailsLabel, ...props }: Props) {
  const proposal = useMemo(() => props.model && connected && branchId === review.branchId
    ? publishedProposal(props.model, review) : null, [props.model, connected, branchId, review])
  useEffect(() => { if (!proposal) onClose() }, [proposal, onClose])
  const queue = useMemo(() => ({ available: !!proposal, proposals: proposal ? [proposal] : [], pendingCount: proposal ? 1 : 0,
    loading: false, error: null, refresh: async () => {}, isCurrent: () => true }), [proposal])
  const { onShowInModel } = props
  const opened = useRef<PublishedModelReview | null>(null)
  useEffect(() => {
    if (!proposal || opened.current === review) return
    opened.current = review
    onShowInModel(proposal.diff.changedIds)
  }, [proposal, review, onShowInModel])
  // Wait for the 3D canvas when opening from a sheet. Cancel on access loss.
  const viewer = props.viewer
  const [framed, setFramed] = useState<{ viewer: typeof viewer; proposal: typeof proposal; ok: boolean } | null>(null)
  useEffect(() => {
    setFramed(null)
    if (!proposal || !viewer) return
    let current = true
    const frameChanges = async () => {
      if (!review.publicationPreview) {
        if (proposal.diff.changedIds.length) await viewer.frameElements(proposal.diff.changedIds, true).catch(() => {})
        return
      }
      // Never count a missing canvas, a partial overlay, or a stale camera move as review.
      const ids = review.comparison.changes.map(change => change.id)
      const ok = await viewer.frameRedlineComparison?.(ids).catch(() => false)
      if (current) setFramed({ viewer, proposal, ok: ok === true })
    }
    const frame = requestAnimationFrame(() => void frameChanges())
    return () => { current = false; cancelAnimationFrame(frame) }
  }, [proposal, viewer, review])
  const preview = framed?.proposal === proposal && framed.viewer === viewer ? framed : null
  const rationales = useMemo(() => Object.fromEntries(review.comparison.changes.map(change => [change.id, change.rationale])), [review])
  if (!proposal) return null
  return <>
    {review.publicationPreview && !preview?.ok && <p role="status">
      {preview ? 'Some proposed geometry could not be displayed. Close the preview and check the selected changes.' : 'Waiting for the 3D comparison before publication.'}
    </p>}
    {onDetails && <Button type="button" variant="outline" size="sm" disabled={review.publicationPreview && !preview?.ok} onClick={onDetails}>{detailsLabel ?? 'Review details / respond'}</Button>}
    <AgentProposalQueueDrawer {...props} queue={queue} readOnly publicationPreview={review.publicationPreview}
      rationales={rationales} open onOpenChange={open => { if (!open) onClose() }} />
  </>
}
