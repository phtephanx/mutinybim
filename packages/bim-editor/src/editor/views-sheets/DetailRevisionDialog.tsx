'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { History } from 'lucide-react'
import { DETAIL_SOURCE_FEATURE, commandSchema, executeCommand, unitSystemOf, withUpgradePolicy, detailAssemblyById, detailAssemblyPreview, detailUpdateCommand, type DetailAssemblyDef, type ModelState, type ViewElement } from '@permitzip/bim-kernel'
import { withModelStatePacks } from '@permitzip/bim-kernel/packs'
import { detailAssemblyOf, detailSourceOf } from '@permitzip/bim-library'
import { Alert, AlertDescription } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { publishDetailRevision, readDetailStanding, type DetailLibraryAccess, type DetailStanding } from './detail-library-client'
import { newId, type SubmitCommand } from './types'

export interface DetailRevisionDialogProps {
  readonly model: ModelState
  readonly view: ViewElement
  readonly library: DetailLibraryAccess | undefined
  readonly submit: SubmitCommand
  readonly getServerFeatures: () => readonly string[] | undefined
  readonly blockedReason?: string | null
  readonly onClose: () => void
  readonly onDone: (message: string) => void
}

function svgSrc(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/**
 * Library revision of a placed detail: where it came from, whether the library
 * has a newer revision, and whether this copy was changed here. A newer
 * revision is only ever offered. Updating replaces this copy's drawing in one
 * undoable step and says so first when the copy was changed; keeping the
 * current drawing changes nothing. Nothing here says a detail was reviewed or
 * approved, because library details carry no such status.
 */
export function DetailRevisionDialog(props: DetailRevisionDialogProps) {
  const { model, view, library } = props
  const current = model.elements[view.id]
  if (current?.kind !== 'view' || current.deleted || current.viewType !== 'detail') return null
  return <RevisionCheck key={JSON.stringify([library?.projectId, model.modelId, model.revision, view.id])} {...props} view={current} />
}

function RevisionCheck({ model, view, library, submit, onClose, onDone, getServerFeatures, blockedReason }: DetailRevisionDialogProps) {
  const request = useMemo(() => ({ library, model, viewId: view.id, blockedReason }), [library, model, view.id, blockedReason])
  const active = useRef<typeof request | null>(null)
  const [result, setResult] = useState<{ request: typeof request; standing: DetailStanding | null }>()
  const standing = result?.request === request ? result.standing : undefined
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const unavailable = () => blockedReason || (!getServerFeatures()?.includes(DETAIL_SOURCE_FEATURE) ? 'This model server cannot record detail revisions yet.' : null)
  const isCurrent = () => active.current === request && !unavailable()

  useLayoutEffect(() => {
    active.current = request
    return () => { active.current = null }
  }, [request])

  useEffect(() => {
    let live = true
    setBusy(false)
    setError(null)
    void readDetailStanding(request.library, request.model, request.viewId).then(
      (value) => { if (live) setResult({ request, standing: value }) },
      () => { if (live) setError('The drawing could not be compared. Nothing was changed.') },
    )
    return () => { live = false }
  }, [request])

  const latest = standing?.lookup.found ? standing.lookup : null
  const newerDef: DetailAssemblyDef | undefined = useMemo(
    () => (latest ? withModelStatePacks(model, () => detailAssemblyOf(latest.item, detailAssemblyById)) : undefined),
    [latest, model],
  )
  const preview = useMemo(() => (standing?.update.kind === 'newer' && newerDef ? withModelStatePacks(model, () => detailAssemblyPreview(newerDef, unitSystemOf(model))) : null), [standing, newerDef, model])

  const update = async () => {
    if (!standing || !latest || !newerDef || !preview?.ok || busy || standing.update.kind !== 'newer' || !isCurrent()) return
    setError(null)
    setBusy(true)
    try {
      const fresh = await readDetailStanding(library, model, view.id)
      if (!isCurrent()) return
      if (fresh?.update.kind !== 'newer' || fresh.update.latest.contentHash !== standing.update.latest.contentHash ||
        fresh.update.latest.revision !== standing.update.latest.revision || fresh.update.locallyModified !== standing.update.locallyModified) {
        setError('The drawing or library changed. Reopen the revision to review it again.')
        return
      }
      const source = withModelStatePacks(model, () => detailSourceOf(latest.item, latest.scope, newerDef))
      const planned = withModelStatePacks(model, () => detailUpdateCommand(model, view.id, newerDef, {
        idPrefix: newId(`${view.id}-u`), source, replaceLocalChanges: standing.local.state === 'modified',
      }))
      if (!planned.ok) return setError(planned.message)
      const command = commandSchema.parse(planned.command)
      const features = getServerFeatures()
      const checked = withUpgradePolicy((feature) => features?.includes(feature) === true, () => executeCommand(model, command))
      if (!checked.ok) return setError(checked.error.message)
      const refused = submit(command, `Update detail to revision ${latest.item.revision}`)
      if (refused) return setError(refused)
      onDone(`Updated “${view.name}” to revision ${latest.item.revision}. Undo brings the earlier drawing back.`)
    } catch (err) {
      if (active.current === request) setError(err instanceof Error ? err.message : 'The detail could not be updated.')
    } finally {
      if (active.current === request) setBusy(false)
    }
  }

  const saveRevision = async () => {
    if (!library || !standing?.canPublish || busy || !isCurrent()) return
    setBusy(true)
    setError(null)
    try {
      const outcome = await publishDetailRevision(library, model, view.id, isCurrent)
      if (!isCurrent()) return
      if (!outcome.ok) {
        setError([outcome.message, ...(outcome.unsupported ?? []).map((u) => `${u.shape}: ${u.reason}`)].join(' '))
        return
      }
      const refused = submit({ type: 'set_view_properties', viewId: view.id, props: { detailSource: outcome.source } }, 'Record detail revision')
      if (refused) return setError(`${outcome.message} This copy could not be linked to it: ${refused}`)
      onDone(outcome.message)
    } catch (err) {
      if (active.current === request) setError(err instanceof Error ? err.message : 'The revision could not be confirmed. Check the library before retrying.')
    } finally {
      if (active.current === request) setBusy(false)
    }
  }

  const modified = standing?.local.state === 'modified'
  const kind = standing?.update.kind

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="detail-revision-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="size-4 text-muted-foreground" />
            Library revision
          </DialogTitle>
          <DialogDescription>“{view.name}” is its own copy. The library never changes it, and it never changes the library.</DialogDescription>
        </DialogHeader>
        {error && <Alert variant="destructive" data-testid="detail-revision-error"><AlertDescription>{error}</AlertDescription></Alert>}
        {standing === undefined && !error && <p className="text-sm text-muted-foreground">Checking the library…</p>}
        {standing === null && (
          <p className="text-sm" data-testid="detail-revision-none">
            This detail was not placed from a library item, so there is no revision to compare. Use Save as reusable detail to add it to a library.
          </p>
        )}
        {standing && (
          <div className="flex flex-col gap-3 text-sm">
            <p data-testid="detail-revision-placed">
              Placed from revision {standing.source.revision} of{' '}
              <strong>{standing.lookup.found ? standing.lookup.item.name : view.name}</strong> in {standing.source.scopeName ?? standing.source.scope}.
            </p>
            {kind === 'current' && <p data-testid="detail-revision-state">The library has no newer revision.</p>}
            {kind === 'newer' && standing.update.kind === 'newer' && (
              <Alert data-testid="detail-revision-state">
                <AlertDescription>
                  Newer library revision available: revision {standing.update.latest.revision}. This copy keeps revision {standing.source.revision} until you choose to update.
                </AlertDescription>
              </Alert>
            )}
            {kind === 'differs' && (
              <p data-testid="detail-revision-state">
                The library now holds a different revision ({standing.update.kind === 'differs' ? standing.update.latest.revision : ''}) than the one this copy was made from, and it is not newer, so no update is offered.
              </p>
            )}
            {kind === 'source_missing' && (
              <p data-testid="detail-revision-state">
                The library no longer has this detail. This copy keeps its drawing exactly as it is. Use Save as reusable detail to add it to a library again.
              </p>
            )}
            {kind === 'unavailable' && (
              <p data-testid="detail-revision-state">The library could not be read right now, so nothing is known about newer revisions. Nothing was changed.</p>
            )}
            {modified && (
              <Alert data-testid="detail-revision-modified">
                <AlertDescription>
                  This copy was changed here after it was placed.
                  {kind === 'newer' ? ' Updating replaces those changes with the library drawing. Save it as its own reusable detail first if you want to keep them.' : ''}
                </AlertDescription>
              </Alert>
            )}
            {standing.notes.length > 0 && <p className="text-muted-foreground">{standing.notes.join(' ')}</p>}
            {preview?.ok && (
              <div className="rounded-md border bg-white p-2" data-testid="detail-revision-preview">
                <p className="mb-1 text-xs text-muted-foreground">Revision {standing.update.kind === 'newer' ? standing.update.latest.revision : ''} as it will be drawn</p>
                {/* An image, so a library item's text can never run as script. */}
                <img src={svgSrc(preview.svg)} alt={`Revision preview of ${view.name}`} className="max-h-56 w-full object-contain" />
              </div>
            )}
            {kind === 'newer' && !preview?.ok && <p>{preview?.message ?? 'The library drawing is unavailable. This copy cannot be updated.'}</p>}
            {unavailable() && <p>{unavailable()}</p>}
            {kind === 'current' && modified && !standing.canPublish && <p>You cannot publish to this library.</p>}
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-2">
          {kind === 'current' && modified && (
            <Button type="button" variant="outline" disabled={busy || !!unavailable() || !standing?.canPublish} onClick={() => void saveRevision()} data-testid="detail-revision-publish">
              Save my changes as the next revision
            </Button>
          )}
          {kind === 'newer' && (
            <Button type="button" variant="outline" onClick={onClose} data-testid="detail-revision-keep">
              Keep current
            </Button>
          )}
          {kind === 'newer' && (
            <Button type="button" disabled={busy || !!unavailable() || !preview?.ok} onClick={() => void update()} data-testid="detail-revision-update">
              {modified ? 'Replace my changes and update' : `Update to revision ${standing?.update.kind === 'newer' ? standing.update.latest.revision : ''}`}
            </Button>
          )}
          {kind !== 'newer' && (
            <Button type="button" variant={kind === 'current' && modified ? 'ghost' : 'default'} onClick={onClose} data-testid="detail-revision-close">
              Close
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
