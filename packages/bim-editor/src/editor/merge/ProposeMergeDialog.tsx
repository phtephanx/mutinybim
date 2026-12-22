'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { GitMerge, Hand, RefreshCw } from 'lucide-react'
import { MODEL_SETTINGS_DISCIPLINE, disciplineLabel, type ModelState } from '@permitzip/bim-kernel'
import type { LandedPart, MergePreview, WaitingPart } from '@permitzip/bim-sync'
import type { BranchChannel } from '../branches/useBranches'
import { useProposalComparison } from './useProposalComparison'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { ConfirmAction } from '../../ui/confirm-action'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../../ui/empty'
import { Skeleton } from '../../ui/skeleton'
import { Spinner } from '../../ui/spinner'
import { Textarea } from '../../ui/textarea'
import { MergeItems } from './MergeItems'
import { MergeChecksPanel } from './MergeChecksPanel'
import type { ProposalView } from '../../contracts/bim/merge/model'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { decideMergePartFrom, fetchMergesFrom, proposeMergeFrom, recordLandedFrom, takeResponsibilityFrom } from '../../contracts/bim/responsibilities/client'
import { takeOutcomeWords } from '../responsibilities/signoff-words'

/**
 * In a branch › header › Propose merge to the parent. Shows what would merge, by
 * part, with who approves each ("Waiting for approval from: <discipline>
 * (J. Rao), <discipline> (K. The product owner)") and any conflicts in words. Proposing
 * puts it in each approver's Checklist › Merges waiting for you; the
 * proposer then presses Merge approved parts, and the model server lands
 * only what every covering person approved and nothing that hangs on a part
 * still waiting. A merge is never a change order and never a cost. Before
 * the parts, Automated checks shows the clash, validation and Print Proof
 * findings over what the branch changed. They do not block proposing.
 *
 * The model-server calls come in as props (lane B's branch session sends
 * `merge_preview` / `merge_apply`), so this screen holds no socket.
 */

export interface MergeApplyResult {
  readonly landed: readonly LandedPart[]
  readonly waiting: readonly WaitingPart[]
  readonly allLanded: boolean
}

export interface ProposeMergeDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly model?: ModelState | null
  readonly projectId: string
  readonly branchId: string
  readonly targetName?: string
  readonly targetId?: string | null
  readonly branchChannel?: BranchChannel | null
  /** Null: the person may propose and merge; else why not (shown on the disabled buttons). */
  readonly blockedReason: string | null
  readonly requestPreview: () => Promise<MergePreview>
  readonly requestApply: (proposalId: string) => Promise<MergeApplyResult>
  readonly onReview?: () => void
  readonly onMain?: () => void
  readonly labelOf?: (discipline: string) => string
}

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'error'; readonly message: string }
  | { readonly state: 'ready'; readonly preview: MergePreview; readonly proposal: ProposalView | null; readonly viewerId: string }

export function ProposeMergeDialog({ open, onOpenChange, model, projectId, branchId, targetName = 'Main', targetId, branchChannel = null, blockedReason, requestPreview, requestApply, onReview, onMain, labelOf = disciplineLabel }: ProposeMergeDialogProps) {
  const host = useEditorHost()
  const responsibilities = host.data.responsibilities
  const [attempt, setAttempt] = useState(0)
  const key = `${projectId}|${branchId}|${attempt}`
  // Answers are kept with the request they belong to; any other request reads as loading.
  const [answer, setAnswer] = useState<{ readonly key: string; readonly load: Load } | null>(null)
  const load: Load = open && answer && answer.key === key ? answer.load : { state: 'loading' }
  const [busy, setBusy] = useState<'propose' | 'merge' | 'approve' | null>(null)
  const [notice, setNotice] = useState<{ readonly tone: 'ok' | 'error'; readonly text: string } | null>(null)
  const [result, setResult] = useState<MergeApplyResult | null>(null)
  const [decline, setDecline] = useState<{ digest: string; note: string } | null>(null)
  const [sentTo, setSentTo] = useState<Readonly<Record<string, string>>>({})
  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    if (!open) return
    let live = true
    Promise.all([requestPreview(), fetchMergesFrom(responsibilities, projectId)])
      .then(([preview, merges]) => {
        if (!live) return
        if (preview.branchId !== branchId) throw new Error('The open branch changed. Reopen the merge from the current branch.')
        const proposal = merges.proposals.find((p) => p.branchId === branchId && (p.status === 'open' || p.status === 'partly_merged')) ?? null
        setAnswer({ key, load: { state: 'ready', preview, proposal, viewerId: merges.viewerId } })
      })
      .catch((err: unknown) => {
        if (!live) return
        console.error('[ProposeMerge] loading the merge failed', err)
        setAnswer({ key, load: { state: 'error', message: err instanceof Error ? err.message : 'The merge preview didn’t load.' } })
      })
    return () => {
      live = false
    }
  }, [responsibilities, open, key, projectId, branchId, requestPreview])

  const changeOpen = (next: boolean) => {
    if (!next) {
      setNotice(null)
      setResult(null)
      setDecline(null)
      setAnswer(null)
    }
    onOpenChange(next)
  }

  async function propose(preview: MergePreview) {
    setBusy('propose')
    setNotice(null)
    try {
      const saved = await proposeMergeFrom(responsibilities, projectId, preview)
      setNotice({ tone: 'ok', text: host.capabilities.devProposalQueue
        ? 'Local review saved. Approve each part you want to merge.'
        : saved.refreshed ? 'Proposal updated. Approvers see this version.' : 'Proposed. Each approver sees it in Checklist › Merges waiting for you.' })
      reload()
    } catch (err) {
      console.error('[ProposeMerge] proposing failed', err)
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Couldn’t propose the merge. Try again.' })
    } finally {
      setBusy(null)
    }
  }

  async function take(discipline: string) {
    setNotice(null)
    try {
      const out = await takeResponsibilityFrom(responsibilities, projectId, { discipline })
      if (out.outcome === 'requested') setSentTo((m) => ({ ...m, [discipline]: out.sentTo.join(', ') || 'the project lead' }))
      setNotice({ tone: 'ok', text: takeOutcomeWords(out, labelOf(discipline)) })
      reload()
    } catch (err) {
      console.error('[ProposeMerge] taking responsibility failed', err)
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Couldn’t take responsibility. Try again.' })
    }
  }

  // The in-process demo has a single local reviewer. Hosted projects use
  // Checklist, which captures checking context and optional signature proof.
  async function decideLocal(proposal: ProposalView, deltaDigest: string, note?: string) {
    setBusy('approve')
    setNotice(null)
    try {
      await decideMergePartFrom(responsibilities, projectId, proposal.id, {
        responsibilityId: null, branchHead: proposal.branchHead, deltaDigest,
        ...(note ? { decision: 'declined', note } : { decision: 'approved' }),
      })
      setDecline(null)
      reload()
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Could not record your decision.' })
    } finally { setBusy(null) }
  }

  async function merge(proposal: ProposalView) {
    setBusy('merge')
    setNotice(null)
    try {
      const out = await requestApply(proposal.id)
      setResult(out)
      if (out.landed.length > 0) {
        try {
          await recordLandedFrom(responsibilities, projectId, proposal.id, { landed: out.landed, allLanded: out.allLanded })
        } catch (err) {
          setNotice({ tone: 'error', text: proposal.decisionLog === 'proposal'
            ? `${targetName} was updated. We couldn't confirm the saved merge receipt. Reopen the target to check the new revision.`
            : `${targetName} was updated, but the review record didn't save. ` + (err instanceof Error ? err.message : '') })
        }
      }
      // An all-landed branch closes on the server. Its next preview may be
      // empty or refused, which used to replace the success receipt.
      if (!out.allLanded) reload()
    } catch (err) {
      console.error('[ProposeMerge] merging failed', err)
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'The merge didn’t finish. Try again.' })
    } finally {
      setBusy(null)
    }
  }

  const ready = load.state === 'ready' ? load : null
  const proposal = ready?.proposal ?? null
  const mine = proposal !== null && ready !== null && proposal.proposedBy === ready.viewerId
  const liveMoved = !!model && !!ready && model.revision !== ready.preview.branchHead
  const source = branchChannel?.branch()
  const matched = source && source.branchId === branchId && source.modelId === model?.modelId && !liveMoved
  const comparison = useMemo(() => {
    if (!matched || !ready || targetId === undefined || result?.allLanded) return undefined
    return {
      targetId, mainHead: ready.preview.mainHead,
      parts: ready.preview.parts.map(part => ({ discipline: part.discipline, sampleElementIds: part.elementIds })),
    }
  }, [matched, ready, targetId, result?.allLanded])
  const parent = useProposalComparison(branchChannel, comparison)
  const comparing = targetId !== undefined && !parent
  const nothing = ready !== null && ready.preview.parts.length === 0 && ready.preview.conflicts.length === 0
  const blocked = blockedReason ?? (liveMoved ? 'The branch changed. Refresh to review the current version.'
    : comparing && ready && !nothing ? comparison && parent === undefined ? 'Comparing the saved revisions…'
      : 'Could not compare the saved revisions. Refresh merge status before continuing.' : null)
  const proposeBlocked = blocked ?? (nothing ? `This branch has no changes ${targetName} doesn’t already have.` : proposal && !mine ? `${proposal.proposedByLabel} already proposed this branch.` : null)
  // Equal discipline and element counts do not prove that two parts are
  // the same. Match the digest the server uses when applying approvals.
  const byDigest = new Map(proposal?.parts.map(p => [p.deltaDigest, p]))
  const current = ready?.preview.parts.flatMap(p => {
    const view = byDigest.get(p.deltaDigest)
    return view && view.discipline === p.discipline ? [view] : []
  }) ?? []
  const changed = proposal && current.length !== ready?.preview.parts.length
  // A hosted proposal pins both sides. Even unchanged parts need a new
  // preview if the target advanced or the set of proposed parts changed.
  const stale = proposal?.targetId !== undefined && ready && (
    proposal.baseRevision !== ready.preview.baseRevision || proposal.branchHead !== ready.preview.branchHead ||
    proposal.mainHead !== ready.preview.mainHead || changed || current.length !== proposal.parts.length ||
    new Set(current.map(p => p.deltaDigest)).size !== proposal.parts.length
  )
  const update = !stale || !proposal ? null : mine
    ? 'This preview differs from the saved proposal. Choose Update proposal before merging.'
    : `${proposal.proposedByLabel} must update this proposal before review.`
  const anyApproved = current.some(p => p.waiting === null)
  const mergeBlocked =
    blocked ?? update ??
    (proposal === null
      ? 'Propose it first, so the approvers can see it.'
      : !mine
        ? `Only ${proposal.proposedByLabel}, who proposed it, merges it.`
        : !anyApproved
          ? 'No part is approved yet. Each part says whom it waits for.'
          : null)

  const landedRevision = proposal?.decisionLog && result?.allLanded ? result.landed.at(-1)?.revision : undefined
  const total = ready?.preview.parts.reduce((n, part) =>
    n + (part.discipline === MODEL_SETTINGS_DISCIPLINE ? ready.preview.settingsChange?.changedKeys.length || 1 : part.elementIds.length), 0) ?? 0
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="max-h-[94dvh] max-w-2xl overflow-y-auto [overflow-wrap:anywhere]" data-testid="propose-merge-dialog">
        <DialogHeader>
          <DialogTitle>Propose merge to {targetName}</DialogTitle>
          <DialogDescription>{ready ? `${ready.preview.branchName} · Rev ${ready.preview.branchHead} → ${targetName} · Rev ${landedRevision ?? ready.preview.mainHead}` : 'Only approved changes can merge.'}</DialogDescription>
        </DialogHeader>
        {ready && !result?.allLanded && !nothing && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-semibold">{total} {total === 1 ? 'change' : 'changes'} to review</span>
            {ready.preview.alreadyOnMain > 0 && <span className="text-muted-foreground">{ready.preview.alreadyOnMain} already on {targetName}</span>}
            {proposal && <span className="text-muted-foreground">{current.filter(p => p.waiting === null).length} of {ready.preview.parts.length} parts approved</span>}
          </div>
        )}
        {blocked && !result?.allLanded && <p role="status" className="text-sm text-muted-foreground">{blocked}</p>}
        {result ? (
          <Alert data-testid="propose-merge-result">
            <AlertTitle>{result.allLanded ? `Merged into ${targetName}` : result.landed.length > 0 ? `Some parts merged into ${targetName}` : 'Nothing landed yet'}</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-4">
                {result.landed.map((l) => (
                  <li key={`${l.discipline}-${l.deltaDigest}-${l.revision}`}>
                    {labelOf(l.discipline)} landed as version {l.revision}.
                  </li>
                ))}
                {result.waiting.map((w, i) => (
                  <li key={`${w.discipline}-${i}`}>{w.words}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}
        {result?.allLanded ? null : load.state === 'loading' ? (
          <div aria-busy="true" className="flex flex-col gap-2">
            <span className="sr-only">Comparing this branch with {targetName}</span>
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </div>
        ) : load.state === 'error' ? (
          <Alert variant="destructive" data-testid="propose-merge-error">
            <AlertTitle>The merge preview didn’t load</AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-2">
              <span>{load.message}</span>
              <Button size="sm" variant="outline" onClick={reload}>
                <RefreshCw data-icon="inline-start" />
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : nothing ? (
          <Empty data-testid="propose-merge-empty">
            <EmptyHeader>
              <EmptyTitle>Nothing to merge</EmptyTitle>
              <EmptyDescription>This branch has no changes {targetName} doesn’t already have.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
            {load.preview.conflicts.length > 0 ? (
              <Alert data-testid="propose-merge-conflicts">
                <AlertTitle>{load.preview.conflicts.length === 1 ? '1 conflict' : `${load.preview.conflicts.length} conflicts`} to resolve on the branch first</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-4">
                    {load.preview.conflicts.map((c) => (
                      <li key={c.elementId}>{c.words}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            ) : null}
            {model && !liveMoved ? (
              <MergeChecksPanel
                model={model}
                removedOpeningHostIds={load.preview.removedOpeningHostIds}
                baseRevision={load.preview.baseRevision}
                mainHead={load.preview.mainHead}
                changedIds={load.preview.parts.filter((p) => p.discipline !== MODEL_SETTINGS_DISCIPLINE).flatMap((p) => p.elementIds)}
              />
            ) : null}
            <p className="text-sm" data-testid="propose-merge-waiting-for">
              {(() => {
                const pending = current.filter(p => p.waiting !== null)
                if (update) return update
                if (changed) return mine ? 'This branch has changed. Update the proposal to request approval for the changed parts.' : 'The author must update this proposal to include the latest changes.'
                if (proposal === null) {
                  const who = load.preview.parts.map((p) => `${labelOf(p.discipline)} (${p.approvers.length > 0 ? p.approvers.join(', ') : 'no one named and no project lead'})`)
                  return `Will need approval from: ${who.join(', ')}`
                }
                if (pending.length === 0) return 'Every part is approved.'
                return `Waiting for approval from: ${pending.map((p) => `${labelOf(p.discipline)} (${p.approvers.filter((a) => a.state !== 'approved').map((a) => a.label).join(', ') || 'no one named'})`).join(', ')}`
              })()}
            </p>
            {parent && <p className="text-xs text-muted-foreground">Differences compare the saved copies. The merge keeps compatible changes from the parent.</p>}
            <ul className="divide-y" aria-label="Parts">
              {load.preview.parts.map((p) => {
                const view = byDigest.get(p.deltaDigest)
                const isSettings = p.discipline === MODEL_SETTINGS_DISCIPLINE
                const changedSettingKeys = isSettings ? (load.preview.settingsChange?.changedKeys ?? []) : []
                return (
                  <li key={p.deltaDigest} className="flex min-w-0 flex-wrap items-center gap-2 py-3" data-testid="propose-merge-part">
                    <span className="text-sm font-medium">{labelOf(p.discipline)}</span>
                    <span className="text-xs text-muted-foreground">
                      {isSettings
                        ? changedSettingKeys.length > 0
                          ? `${changedSettingKeys.length} ${changedSettingKeys.length === 1 ? 'setting' : 'settings'} (${changedSettingKeys.join(', ')})`
                          : 'Model settings'
                        : `${p.elementIds.length} ${p.elementIds.length === 1 ? 'change' : 'changes'}`}
                    </span>
                    {view ? <Badge variant={view.waiting === null ? 'secondary' : 'outline'}>{view.waiting === null ? 'Approved' : view.waiting}</Badge> : null}
                    {model && !liveMoved && !isSettings && !comparing && <MergeItems model={model} ids={p.elementIds} parent={parent ?? undefined} />}
                    {view?.approvers.filter(a => a.state === 'declined' && a.note).map(a => (
                      <p key={a.responsibilityId ?? 'lead'} className="basis-full text-sm [overflow-wrap:anywhere]">{a.label} requested changes. {a.note}</p>
                    ))}
                    {host.capabilities.devProposalQueue && proposal && mine && view?.discipline === p.discipline && view.mine?.asLead && view.waiting !== null ? (
                      decline?.digest === p.deltaDigest ? (
                        <div className="flex basis-full flex-wrap gap-2">
                          <Textarea aria-label="What needs to change?" placeholder="What needs to change?" maxLength={2000}
                            value={decline.note} onChange={event => setDecline({ digest: p.deltaDigest, note: event.target.value })} />
                          <Button size="sm" variant="outline" disabled={!!blocked || busy !== null || !decline.note.trim()}
                            onClick={() => void decideLocal(proposal, p.deltaDigest, decline.note.trim())}>Confirm decline</Button>
                          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setDecline(null)}>Cancel</Button>
                        </div>
                      ) : (
                        <>
                          <Button size="sm" variant="outline" disabled={!!blocked || busy !== null}
                            onClick={() => void decideLocal(proposal, p.deltaDigest)} data-testid="propose-merge-approve">
                            Approve this part
                          </Button>
                          {view.mine.state !== 'declined' && <Button size="sm" variant="ghost" disabled={!!blocked || busy !== null}
                            onClick={() => setDecline({ digest: p.deltaDigest, note: '' })}>Decline</Button>}
                        </>
                      )
                    ) : null}
                    {p.approvers.length === 0 && !isSettings ? (
                      sentTo[p.discipline] ? (
                        <span className="text-xs" data-testid="propose-merge-take-sent">
                          Request sent to {sentTo[p.discipline]}
                        </span>
                      ) : (
                        <ConfirmAction
                          title={`Take responsibility for ${labelOf(p.discipline)}?`}
                          description={`No one is named for ${labelOf(p.discipline)} and no project lead is named. You become responsible for all of it on this model (narrow it later in Manage › Responsibilities); if you can edit the project it counts at once, otherwise the project lead is asked.`}
                          confirmLabel="Take responsibility"
                          onConfirm={() => take(p.discipline)}
                        >
                          <Button size="sm" variant="outline" data-testid="propose-merge-take">
                            <Hand data-icon="inline-start" />
                            Take responsibility for this
                          </Button>
                        </ConfirmAction>
                      )
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        {notice ? (
          <p role="status" className={notice.tone === 'error' ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'} data-testid="propose-merge-notice">
            {notice.text}
          </p>
        ) : null}
        <DialogFooter className="flex-wrap">
          <DialogClose asChild>
            <Button variant="ghost">Close</Button>
          </DialogClose>
          {result?.allLanded && onMain && <Button onClick={() => { changeOpen(false); onMain() }} className="h-auto max-w-full whitespace-normal">Back to {targetName}</Button>}
          {ready && !result?.allLanded && !nothing ? (
            <>
              <Button size="sm" variant="ghost" disabled={busy !== null} aria-label="Refresh merge status" onClick={reload}><RefreshCw /></Button>
              {!stale && !host.capabilities.devProposalQueue && onReview && current.some(p => p.mine && p.waiting) &&
                <Button variant="outline" onClick={() => { changeOpen(false); onReview() }}>Review in Checklist</Button>}
              <Button variant="outline" disabled={proposeBlocked !== null || busy !== null} title={proposeBlocked ?? undefined} onClick={() => void propose(ready.preview)} data-testid="propose-merge-propose">
                {busy === 'propose' ? <Spinner aria-hidden /> : null}
                {proposal && mine ? 'Update proposal' : 'Propose merge'}
              </Button>
              <Button disabled={mergeBlocked !== null || busy !== null} title={mergeBlocked ?? undefined} onClick={() => proposal && void merge(proposal)} data-testid="propose-merge-merge">
                {busy === 'merge' ? <Spinner aria-hidden /> : <GitMerge data-icon="inline-start" />}
                Merge approved parts
              </Button>
            </>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
