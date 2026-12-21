'use client'

import { useMemo } from 'react'
import { documentIndex, type BranchRef, type ModelState } from '@permitzip/bim-kernel'
import type { PullAnchor, PullChecks, PullRequestView } from '@permitzip/bim-sync'
import { Badge, Button } from '@permitzip/bim-ui'
import { FileText, Focus } from 'lucide-react'
import { VisualBranchDiff, type PinnedBranchComparison } from '../branches/VisualBranchDiff'
import { onComparedSource } from '../branches/pinned-comparison'
import type { BranchChannel } from '../branches/useBranches'

interface ReviewProps {
  readonly pullRequest: PullRequestView
  readonly locate?: (anchor: PullAnchor) => void
  readonly branchChannel: BranchChannel | null
  readonly model: ModelState | null
  readonly currentBranch: BranchRef | null
  readonly branches: readonly BranchRef[]
  readonly onShowInModel: (ids: readonly string[], label?: string) => void
  readonly onOpenSheet: (sheetId: string) => void
}

interface ChangesProps extends ReviewProps {
  readonly onCompare: (comparison: PinnedBranchComparison) => void
  readonly onComment?: (anchor: PullAnchor) => void
}

export function PullRequestChanges({
  pullRequest, branchChannel, model, currentBranch, branches, onShowInModel, onOpenSheet, onCompare, onComment,
}: ChangesProps) {
  const { id, branchId, branchName, branchHead, targetId, targetName, mainHead } = pullRequest
  // Comment and activity refreshes do not change either snapshot.
  const pinned = useMemo(() => ({ id, branchId, branchName, branchHead, targetId, targetName, mainHead }),
    [id, branchId, branchName, branchHead, targetId, targetName, mainHead])
  const archived = pullRequest.status === 'merged' || pullRequest.status === 'closed'
  const current = onComparedSource(pinned, model, currentBranch, branches, branchChannel)
  const count = pullRequest.elementIds.length
  return (
    <section data-testid="pull-request-changes" aria-label="Changes" className="min-w-0">
      {archived && !current ? (
        <div role="status" className="space-y-2 rounded-md border p-4 text-sm">
          <p className="font-medium">
            {count} {count === 1 ? 'record' : 'records'} · {branchName} Rev {branchHead} against {targetName} Rev {mainHead}
          </p>
          <p>
            {!branchChannel ? 'Reconnect to view the saved revisions.'
              : currentBranch?.branchId !== branchId ? `Open ${branchName} to compare the reviewed revisions.`
              : 'The open copy no longer matches the reviewed revision. The comparison is unavailable.'}
            {' '}See Conversation for the review history.
          </p>
        </div>
      ) : <VisualBranchDiff
        docked open pinned={pinned}
        connected={!!branchChannel} channel={branchChannel} model={model}
        branches={branches} currentBranch={currentBranch} viewer={null}
        onShowInModel={onShowInModel} onOpenSheet={onOpenSheet} onCompare={onCompare}
        onOpenChange={() => {}}
        {...(onComment && pullRequest.canComment ? {
          onComment: (kind: 'element' | 'sheet', itemId: string, label: string) => onComment({ kind, id: itemId, label, revision: branchHead }),
        } : {})}
      />}
    </section>
  )
}

type Finding = PullChecks['top'][number]

/** Resolve a finding on the reviewed model only. Drawing item ids belong to a
 * sheet or view, and must not be passed to a 3D element picker. */
export function findingTarget(model: ModelState, finding: Pick<Finding, 'sheet' | 'elementIds'>) {
  const docs = documentIndex(model)
  const sheet = finding.sheet && docs.sheets.find(s => s.number === finding.sheet)
  if (sheet) return { sheetId: sheet.id }
  const ids: string[] = []
  for (const id of finding.elementIds) {
    const item = model.elements[id]
    if (!item || ('deleted' in item && item.deleted)) continue
    if (item.kind === 'sheet') return { sheetId: item.id }
    if (item.kind === 'viewport') return { sheetId: item.sheetId }
    if (item.kind === 'view' || item.kind === 'drawing_item') {
      const owner = item.kind === 'view' ? item : model.elements[item.ownerId]
      if (owner?.kind === 'sheet' && !owner.deleted) return { sheetId: owner.id }
      const viewport = owner && docs.viewportByView.get(owner.id)
      if (viewport) return { sheetId: viewport.sheetId }
    } else ids.push(id)
  }
  return ids.length ? { ids } : null
}

export function PullRequestFindings({
  pullRequest, branchChannel, model, currentBranch, branches, onShowInModel, onOpenSheet, locate,
}: ReviewProps) {
  const { checks, branchName, branchHead } = pullRequest
  if (!checks?.top.length) return null
  const current = checks.revision === branchHead && onComparedSource(pullRequest, model, currentBranch, branches, branchChannel)
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label="Findings">
      {checks.total > checks.top.length && <p className="text-xs text-muted-foreground">Showing {checks.top.length} priority findings of {checks.total}.</p>}
      {!current && !locate && <p role="status" className="text-sm text-muted-foreground">
        {checks.revision !== branchHead ? 'These findings refer to another revision.'
          : currentBranch?.branchId === pullRequest.branchId ? 'The open copy does not match the checked revision.'
          : `Open ${branchName} at revision ${branchHead} to locate these findings.`}
      </p>}
      <ul className="flex min-w-0 flex-col gap-2">
        {checks.top.map((finding, index) => {
          const target = current && model ? findingTarget(model, finding) : null
          const jump: PullAnchor | undefined = locate && checks.revision === branchHead
            ? finding.sheet ? { kind: 'sheet', label: finding.sheet, id: finding.sheet, revision: branchHead }
              : finding.elementIds[0] ? { kind: 'element', id: finding.elementIds[0], revision: branchHead } : undefined
            : undefined
          const open = () => {
            if (jump && locate) return locate(jump)
            if (target?.sheetId) onOpenSheet(target.sheetId)
            else if (target?.ids) onShowInModel(target.ids, finding.message)
          }
          return (
            <li key={index}>
              <Button onClick={open} disabled={!target && !jump} variant="outline" data-testid="pull-request-finding"
                className="h-auto w-full min-w-0 items-start justify-start gap-2 whitespace-normal py-2 text-left">
                <Badge variant={finding.severity === 'error' ? 'destructive' : 'secondary'}>{finding.severity}</Badge>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <span className="block text-xs text-muted-foreground">
                    {finding.check === 'sheet' ? 'Print Proof' : finding.check === 'clash' ? 'Clash' : 'Validation'}
                    {finding.sheet && ` · ${finding.sheet}`}{finding.level && ` · ${finding.level}`}
                  </span>
                  {finding.message}
                  {(current || locate) && !target && !jump && <span className="block text-xs">No location in this revision</span>}
                </span>
                {target?.sheetId || jump?.kind === 'sheet' ? <FileText aria-label="Open sheet" /> : target?.ids || jump ? <Focus aria-label="Show in model" /> : null}
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
