'use client'

import { useEffect, useMemo, useState } from 'react'
import { BookmarkPlus } from 'lucide-react'
import { DEFAULT_DETAIL_SCALE, disciplineLabel, listDisciplines, unitSystemOf, type ModelState, type ViewElement } from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Field, FieldDescription, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Textarea } from '../../ui/textarea'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { DrawingScaleSelect } from './DrawingScaleSelect'
import { detailLibraryScopes, saveReusableDetail, type DetailLibraryAccess, type LibraryScopeState } from './detail-library-client'

export interface SaveDetailDialogProps {
  readonly model: ModelState
  readonly view: ViewElement
  readonly library: DetailLibraryAccess | undefined
  readonly onClose: () => void
  readonly onSaved: (message: string) => void
}

function scopeLabel(scope: LibraryScopeState): string {
  return scope.kind === 'project' ? `This project · ${scope.name}` : scope.kind === 'firm' ? `Firm library · ${scope.name}` : scope.name
}

/** Names a drawn detail view and saves it as a reusable detail in a library the person can write to. */
export function SaveDetailDialog({ model, view, library, onClose, onSaved }: SaveDetailDialogProps) {
  const disciplines = useMemo(() => listDisciplines().map((d) => d.id), [])
  const [name, setName] = useState(view.name)
  const [discipline, setDiscipline] = useState<string>(view.props?.discipline ?? disciplines[0] ?? 'general')
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [scale, setScale] = useState<number>(() => {
    const raw = view.props?.scale
    return typeof raw === 'number' && raw > 0 ? raw : DEFAULT_DETAIL_SCALE
  })
  const [resolved, setResolved] = useState<{ library: DetailLibraryAccess | undefined; scopes: readonly LibraryScopeState[] } | null>(null)
  const scopes = resolved && resolved.library === library ? resolved.scopes : null
  const [notes, setNotes] = useState<readonly string[]>([])
  const [scopeId, setScopeId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState<readonly string[]>([])

  useEffect(() => {
    let live = true
    void detailLibraryScopes(library).then((loaded) => {
      if (!live) return
      setResolved({ library, scopes: loaded.scopes })
      setNotes(loaded.notes)
      const writable = loaded.scopes.filter((s) => s.canPublish)
      setScopeId((writable.find((s) => s.kind === 'project') ?? writable[0])?.id ?? '')
    })
    return () => {
      live = false
    }
  }, [library])

  const writable = (scopes ?? []).filter((s) => s.canPublish)
  const chosen = writable.find((s) => s.id === scopeId)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!library || !chosen || busy) return
    setBusy(true)
    setError(null)
    setUnsupported([])
    const outcome = await saveReusableDetail(
      library,
      model,
      view.id,
      { name, discipline, category: category.trim() || 'General', ...(description.trim() ? { description: description.trim() } : {}), defaultScale: scale, scope: chosen },
      scopes ?? [],
    )
    setBusy(false)
    if (outcome.ok) {
      onSaved([`Saved “${name.trim()}” to ${outcome.scopeName}. Find it in the Content Library.`, ...outcome.notices].join(' '))
      return
    }
    setError(outcome.message)
    setUnsupported((outcome.unsupported ?? []).map((u) => `${u.shape}: ${u.reason}`))
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="save-detail-dialog">
        <form onSubmit={(e) => void save(e)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookmarkPlus className="size-4 text-muted-foreground" />
              Save as reusable detail
            </DialogTitle>
            <DialogDescription>
              Saves what is drawn in “{view.name}” as a typical detail you can find in the Content Library and place on any sheet.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="save-detail-name">Name</FieldLabel>
            <Input id="save-detail-name" value={name} onChange={(e) => setName(e.target.value)} data-testid="save-detail-name" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel>Discipline</FieldLabel>
              <Select value={discipline} onValueChange={setDiscipline}>
                <SelectTrigger data-testid="save-detail-discipline"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {disciplines.map((d) => (
                      <SelectItem key={d} value={d}>{disciplineLabel(d)}</SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="save-detail-category">Category</FieldLabel>
              <Input id="save-detail-category" value={category} placeholder="e.g. Footings" onChange={(e) => setCategory(e.target.value)} data-testid="save-detail-category" />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="save-detail-description">Description</FieldLabel>
            <Textarea id="save-detail-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} data-testid="save-detail-description" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="save-detail-scale">Default scale</FieldLabel>
              <DrawingScaleSelect id="save-detail-scale" value={scale} units={unitSystemOf(model)} onChange={setScale} />
            </Field>
            <Field>
              <FieldLabel>Save to</FieldLabel>
              <Select value={scopeId} onValueChange={setScopeId} disabled={writable.length === 0}>
                <SelectTrigger data-testid="save-detail-destination"><SelectValue placeholder={scopes === null ? 'Loading…' : 'No library available'} /></SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {writable.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{scopeLabel(s)}</SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <FieldDescription>
            A project library stays with this project. A firm library is the one place other projects can reuse it from.
          </FieldDescription>
          {scopes !== null && writable.length === 0 && (
            <FieldDescription className="text-destructive" role="alert" data-testid="save-detail-no-destination">
              {library?.port ? 'No library here accepts new details.' : 'No library is connected to this editor, so there is nowhere to save to.'}
            </FieldDescription>
          )}
          {notes.length > 0 && <FieldDescription>{notes.join(' ')}</FieldDescription>}
          {error && (
            <div role="alert" className="flex flex-col gap-1 text-sm text-destructive" data-testid="save-detail-error">
              <span>{error}</span>
              {unsupported.length > 0 && (
                <ul className="list-disc pl-5 text-xs" data-testid="save-detail-unsupported">
                  {unsupported.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy || !chosen || !name.trim()} data-testid="save-detail-submit">
              {busy ? 'Saving…' : 'Save detail'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
