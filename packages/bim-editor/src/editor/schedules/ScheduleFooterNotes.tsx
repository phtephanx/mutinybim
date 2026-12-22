'use client'

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { Command } from '@permitzip/bim-kernel'
import { SCHEDULE_FOOTER_NOTES_MAX_ITEMS, SCHEDULE_FOOTER_NOTE_MAX_LENGTH } from '@permitzip/bim-kernel/schedules'
import { Button } from '../../ui/button'
import { Textarea } from '../../ui/textarea'
import type { SubmitCommand } from '../views-sheets/types'

type Step = Extract<Command, { type: 'edit_schedule' }>['steps'][number]
type Draft = { index: number; value: string; before: readonly string[] }

interface Props {
  readonly viewId: string
  readonly notes: readonly string[]
  readonly submit: SubmitCommand
  readonly blocked: string | null
}

/** Edit the same ordered notes that print below the list, in one undoable step per change. */
export function ScheduleFooterNotes({ viewId, notes, submit, blocked }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const stale = draft && (notes.length !== draft.before.length || notes.some((note, i) => note !== draft.before[i]))
  const editable = blocked === null
  if (!editable && !draft && !notes.length) return null

  function cancel() {
    setDraft(null)
    setError(null)
  }

  function start(index: number) {
    if (!editable || draft) return
    setError(null)
    setDraft({ index, value: notes[index] ?? '', before: notes })
  }

  function send(step: Step, label: string) {
    if (!editable || stale) return
    const refused = submit({ type: 'edit_schedule', viewId, steps: [step] }, label)
    if (refused) setError(refused)
    else cancel()
  }

  function save() {
    if (!draft || !editable || stale) return
    const { before, index } = draft
    const value = draft.value.trim()
    if (!value) return setError('Enter a note or cancel the edit. Use Remove to delete a note.')
    if (value.length > SCHEDULE_FOOTER_NOTE_MAX_LENGTH) return setError(`Keep this note within ${SCHEDULE_FOOTER_NOTE_MAX_LENGTH} characters.`)
    const old = before[index]
    if (value === old) return cancel()
    const expectedNotes = [...before]
    if (old === undefined) {
      send({ op: 'set_footer_notes', expectedNotes, notes: [...before, value] }, 'add schedule footer note')
    } else {
      send({ op: 'patch_footer_note', expectedNotes, index, replace: [{ old, new: value }] }, 'edit schedule footer note')
    }
  }

  const row = draft?.index
  const editor = draft && (
    <div className="space-y-2 py-2">
      <Textarea autoFocus rows={2} aria-label={draft.index === draft.before.length ? 'New footer note' : `Footer note ${draft.index + 1}`}
        value={draft.value} readOnly={!editable || Boolean(stale)}
        onChange={event => { setError(null); setDraft({ ...draft, value: event.target.value }) }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || (event.key !== 'Escape' && (event.key !== 'Enter' || event.shiftKey))) return
          event.preventDefault()
          event.stopPropagation()
          if (event.key === 'Escape') cancel()
          else save()
        }} />
      <div className="flex flex-wrap items-center gap-2">
        {editable && !stale && <Button size="sm" onClick={save}>Save note</Button>}
        <Button size="sm" variant="outline" onClick={cancel}>Cancel</Button>
        <span className="text-xs text-muted-foreground">{draft.value.length}/{SCHEDULE_FOOTER_NOTE_MAX_LENGTH}</span>
        {editable && !stale && <span className="text-xs text-muted-foreground">Enter to save · Shift+Enter for a new line · Esc to cancel</span>}
      </div>
      {(stale || blocked) && <p role="alert">{blocked ?? 'The notes changed while you were typing. Copy your draft, then cancel to edit the current list.'}</p>}
    </div>
  )

  return (
    <section aria-label="Schedule footer notes" className="mt-2 rounded-md border px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">Footer notes</h3>
        {editable && !draft && (notes.length < SCHEDULE_FOOTER_NOTES_MAX_ITEMS
          ? <Button size="sm" variant="ghost" onClick={() => start(notes.length)}><Plus />Add note</Button>
          : <span className="text-xs text-muted-foreground">Limit of {SCHEDULE_FOOTER_NOTES_MAX_ITEMS} notes</span>)}
      </div>
      {notes.map((note, index) => (
        <div key={index} className="border-t">
          {!stale && row === index ? editor : (
            <div className="flex items-start gap-2 py-1">
              {editable && !draft ? (
                <>
                  <button type="button" className="min-w-0 flex-1 rounded p-1 text-left whitespace-pre-wrap break-words hover:bg-muted focus-visible:ring-2" onClick={() => start(index)}>{note}</button>
                  <Button size="icon-sm" variant="ghost" aria-label={`Remove footer note ${index + 1}`}
                    onClick={() => send({ op: 'remove_footer_note', expectedNotes: [...notes], index }, 'remove schedule footer note')}><Trash2 /></Button>
                </>
              ) : <p className="min-w-0 p-1 whitespace-pre-wrap break-words">{note}</p>}
            </div>
          )}
        </div>
      ))}
      {(stale || row === notes.length) && editor}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </section>
  )
}
