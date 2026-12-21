import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, GitBranch, GitPullRequest } from 'lucide-react'
import { Field, Input, Label, NativeSelect, Textarea } from '@permitzip/bim-ui'
import type { MergePreview, PullRequestResult } from '@permitzip/bim-sync'
import { Alert } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Card } from '../../ui/card'
import { Checkbox } from '../../ui/checkbox'
import { Spinner } from '../../ui/spinner'
import { branchParent, isOpenBranch } from '../branches/useBranches'
import { MODEL_SETTINGS_DISCIPLINE } from '@permitzip/bim-kernel'
import { useProposalComparison } from '../merge/useProposalComparison'
import { MergeItems } from '../merge/MergeItems'
import type { DeskProps } from './PullRequestDesk'
import { personChoices, type Pull, type Save } from './presentation'

export function PullRequestForm({ desk, result, pull, save, busy, cancel, preselected }: {
  desk: DeskProps
  result: PullRequestResult
  pull?: Pull
  preselected?: string
  save: Save
  busy: boolean
  cancel: () => void
}) {
  const { branches = [], currentBranch = null, requestMergePreview, model, onOpenPullRequestBranch, connected } = desk
  const [source, setSource] = useState(preselected ?? currentBranch?.branchId ?? '')
  const [title, setTitle] = useState(pull?.title ?? '')
  const [body, setBody] = useState(pull?.body ?? '')
  const [draft, setDraft] = useState(false)
  const [reviewers, setReviewers] = useState(pull?.requestedReviewerIds?.filter(id => id !== pull.author.id) ?? [])
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<MergePreview>()
  const [error, setError] = useState('')
  const choices = branches.filter(isOpenBranch)
  if (currentBranch && isOpenBranch(currentBranch) && !choices.some(b => b.branchId === currentBranch.branchId)) choices.push(currentBranch)
  const matched = !!source && connected && currentBranch?.branchId === source && model?.modelId === currentBranch.modelId
  const parent = branchParent(currentBranch, branches)
  const current = matched && preview?.branchId === source && preview?.branchHead === model?.revision
  const comparison = useMemo(() => {
    if (!preview || !current) return
    const parts = preview.parts.filter(p => p.discipline !== MODEL_SETTINGS_DISCIPLINE).slice(0, 4)
    return { targetId: parent.id, mainHead: preview.mainHead,
      parts: parts.map(p => ({ discipline: p.discipline, sampleElementIds: p.elementIds.slice(0, 4) })) }
  }, [preview, current, parent.id])
  const channel = desk.branchChannel
  const sourceRef = channel?.branch()
  const matchedChannel = channel && sourceRef?.branchId === source && sourceRef.modelId === model?.modelId ? channel : null
  const sample = useProposalComparison(matchedChannel, comparison)
  const ready = current && !!preview && (draft || !!preview.parts.length) && (!comparison?.parts.length || !!sample)
  useEffect(() => {
    if (pull || !matched || !requestMergePreview) return
    let live = true
    setPreview(undefined)
    setError('')
    requestMergePreview().then(p => {
      if (!live) return
      if (p.branchId !== source) setError('The source branch changed. Refresh the preview.')
      else setPreview(p)
    }).catch(() => {
      if (live) setError('Could not load this comparison. Check your access and refresh the preview.')
    })
    return () => { live = false }
  }, [matched, source, attempt, pull, requestMergePreview])

  const candidates = personChoices(result.candidates.filter(c => c.id !== (pull?.author.id ?? result.viewerId)))
  const canSubmit = !busy && !!title.trim() && (pull || (desk.canEdit && ready))
  return <form className="flex flex-col gap-5" onSubmit={e => {
    e.preventDefault()
    if (!canSubmit) return
    const fields = { title: title.trim(), body: body.trim() }
    if (pull) {
      const initial = pull.requestedReviewerIds?.filter(id => id !== pull.author.id) ?? []
      const changed = initial.length !== reviewers.length || initial.some(id => !reviewers.includes(id))
      void save({ action: 'pullEdit', id: pull.id, version: pull.version, ...fields, ...(changed && { reviewerIds: reviewers }) })
    } else if (ready && preview) void save({
      action: 'pullCreate', branchId: source, branchHead: preview.branchHead, mainHead: preview.mainHead, draft, reviewerIds: reviewers, ...fields,
    })
  }}>
    <h1 className="text-xl font-semibold">{pull ? 'Edit pull request #' + pull.number : 'New pull request'}</h1>
    {!pull && <Card className="gap-3 px-4">
      <div className="flex flex-wrap items-center gap-3">
        <GitBranch className="size-4" aria-hidden />
        <Label htmlFor="pr-source">Source branch</Label>
        <NativeSelect id="pr-source" data-testid="pr-source" className="w-auto max-w-full" value={source}
          disabled={busy || !onOpenPullRequestBranch} onChange={e => {
            const id = e.target.value
            setPreview(undefined)
            setSource(id)
            onOpenPullRequestBranch?.(id)
          }}>
          <option value="" disabled>Choose a branch</option>
          {choices.map(b => <option key={b.branchId} value={b.branchId}>{b.name}</option>)}
        </NativeSelect>
        {matched && <><ArrowRight className="size-4" aria-label="into" /><bdi className="font-medium">{parent.name}</bdi></>}
        {matched && <Button type="button" variant="outline" size="sm" onClick={() => setAttempt(n => n + 1)}>Refresh preview</Button>}
      </div>
      {!choices.length ? <p>Create a branch and save changes before opening a pull request.</p>
        : !matched ? <p>Select an editable source. Its parent will receive the approved changes.</p>
          : !desk.canEdit ? <Alert>{desk.blockedReason}</Alert>
            : error || !requestMergePreview ? <Alert>{error || 'Merge previews are unavailable.'}</Alert>
              : !preview ? <p className="flex items-center gap-2" role="status"><Spinner /> Comparing revisions…</p>
                : preview.branchHead !== model?.revision ? <Alert>The branch changed. Refresh the preview.</Alert>
                  : <>
                    <p><strong>{preview.branchName}</strong> · Rev {preview.branchHead} → <strong>{parent.name}</strong> · Rev {preview.mainHead}</p>
                    {!preview.parts.length && <p>No changes to propose yet. You can still open a draft.</p>}
                    {!!preview.conflicts.length && <Alert>{preview.conflicts.length} conflicts need attention on the branch.</Alert>}
                    {preview.settingsChange && <p>Model settings · {preview.settingsChange.changedKeys.join(', ')}</p>}
                    {model && comparison && !!comparison.parts.length && (
                      sample ? <>
                        <p className="text-xs text-muted-foreground">Sample of differences between saved revisions</p>
                        <MergeItems model={model} parent={sample} ids={comparison.parts.flatMap(part => part.sampleElementIds).slice(0, 4)} />
                      </> : sample === null || !matchedChannel ? <Alert>Cannot compare these revisions. Refresh the preview.</Alert>
                        : <p role="status">Comparing saved revisions…</p>
                    )}
                  </>}
    </Card>}
    <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="flex flex-col gap-4">
        <Field><Label htmlFor="pr-title">Title</Label>
          <Input id="pr-title" data-testid="pr-title" maxLength={180} required value={title} placeholder="Summarize the proposed changes"
            onChange={e => setTitle(e.target.value)} /></Field>
        <Field><Label htmlFor="pr-description">Description</Label>
          <Textarea id="pr-description" data-testid="pr-description" className="min-h-32" maxLength={8000} value={body}
            placeholder="Explain what changed, why, and what needs review." onChange={e => setBody(e.target.value)} /></Field>
        {!pull && <Label className="flex items-center gap-2"><Checkbox data-testid="pr-draft" checked={draft}
          onCheckedChange={v => setDraft(v === true)} />Create as draft</Label>}
      </div>
      <fieldset className="min-w-0 border-t pt-2">
        <legend className="pr-3 text-sm font-semibold">Reviewers</legend>
        <div className="flex max-h-60 flex-col gap-2.5 overflow-y-auto p-1">
          {candidates.map(c => <Label key={c.id} className="flex items-center gap-2">
            <Checkbox aria-label={c.name} data-testid={'pr-reviewer-' + c.id} checked={reviewers.includes(c.id)}
              onCheckedChange={v => setReviewers(ids => v ? [...ids, c.id] : ids.filter(id => id !== c.id))} />
            <bdi className="min-w-0 break-words">{c.name}</bdi>
          </Label>)}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Branch rules may require additional approvals.</p>
      </fieldset>
    </div>
    <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
      <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
      <Button type="submit" disabled={!canSubmit} data-testid="pr-create"><GitPullRequest aria-hidden />
        {pull ? 'Save changes' : draft ? 'Create draft' : 'Create pull request'}</Button>
    </div>
  </form>
}
