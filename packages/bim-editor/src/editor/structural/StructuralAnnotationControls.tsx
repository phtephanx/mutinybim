'use client'

import { elementClass, elementsOfKind, type BimElement, type ModelState, type ParamValue } from '@permitzip/bim-kernel'
import { footingCandidates, footingFor, N_PER_KIP, STRUCTURAL_ANNOTATION_HINTS_KEY, structuralAnnotationOf, type TosReference } from '@permitzip/bim-pack-structural/annotation'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { NativeSelect } from '@permitzip/bim-ui'
import { Alert, AlertDescription } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { Separator } from '../../ui/separator'
import type { SubmitCommand } from '../views-sheets/types'

/**
 * What a structural beam or column prints on a framing plan, set from the Inspector with no scripts: which beam
 * ends are moment connections (a checkbox each), the reaction at each end, the stud count, a grade note you type,
 * which reference TOS the beam is measured from, and, for a column, the footing and base plate its annotation reads.
 * Each control writes the member's own value through `set_element_values`, so undo, redo, save and reload cover it.
 */

const AUTO = '__auto__'
const MIXED = '__mixed__'

interface Props {
  readonly model: ModelState
  readonly selectedIds: readonly string[]
  readonly canEdit: boolean
  readonly onSubmit: SubmitCommand
}

const valuesOf = (el: BimElement): Readonly<Record<string, unknown>> => (el as { readonly values?: Readonly<Record<string, unknown>> }).values ?? {}

/** The steel beams and columns in a selection, by the class the Structural add-on gives them. */
export function annotatableMembers(model: ModelState, selectedIds: readonly string[]): { readonly beams: readonly BimElement[]; readonly columns: readonly BimElement[] } {
  const beams: BimElement[] = []
  const columns: BimElement[] = []
  for (const id of new Set(selectedIds)) {
    const el = model.elements[id]
    if (!el || ('deleted' in el && el.deleted)) continue
    const classId = elementClass(model.elements, el)
    if (el.kind === 'beam' && classId === 'struct.beam_steel') beams.push(el)
    else if (el.kind === 'column' && classId?.startsWith('struct.column')) columns.push(el)
  }
  return { beams, columns }
}

/** What one stored value is across a selection: one shared value, mixed, or unset on all. */
export function commonValue(members: readonly BimElement[], key: string): { readonly state: 'common'; readonly value: unknown } | { readonly state: 'mixed' } | { readonly state: 'unset' } {
  const seen = members.map((m) => valuesOf(m)[key])
  if (seen.every((v) => v === undefined)) return { state: 'unset' }
  const first = seen[0]
  return seen.every((v) => v === first) ? { state: 'common', value: first } : { state: 'mixed' }
}

/** Every reference on every view of the model, so a beam can be told which one it is measured from. */
export function tosReferencesOf(model: ModelState): readonly { readonly viewName: string; readonly reference: TosReference }[] {
  const out: { viewName: string; reference: TosReference }[] = []
  for (const el of elementsOfKind(model.elements, 'view')) {
    const record = structuralAnnotationOf((el.props as Record<string, unknown> | undefined)?.[STRUCTURAL_ANNOTATION_HINTS_KEY])
    for (const reference of record?.references ?? []) out.push({ viewName: el.name, reference })
  }
  return out
}

function ValueInput({ id, label, description, placeholder, value, disabled, onApply, onClear, inputMode }: { readonly id: string; readonly label: string; readonly description?: string; readonly placeholder: string; readonly value: string; readonly disabled: boolean; readonly onApply: (text: string) => void; readonly onClear: () => void; readonly inputMode?: 'decimal' | 'numeric' | 'text' }): ReactNode {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex items-center gap-2">
        <Input id={id} value={draft} placeholder={placeholder} inputMode={inputMode ?? 'text'} disabled={disabled} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onApply(draft) }} onBlur={() => { if (draft !== value) onApply(draft) }} />
        <Button type="button" size="sm" variant="ghost" disabled={disabled || (value === '' && draft === '')} onClick={() => { setDraft(''); onClear() }}>Clear</Button>
      </div>
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  )
}

export function StructuralAnnotationControls({ model, selectedIds, canEdit, onSubmit }: Props): ReactNode {
  const { beams, columns } = useMemo(() => annotatableMembers(model, selectedIds), [model, selectedIds])
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => setProblem(null), [selectedIds])
  if (beams.length === 0 && columns.length === 0) return null

  const write = (members: readonly BimElement[], values: Record<string, ParamValue | null>, label: string) => {
    const ids = members.map((m) => m.id)
    setProblem(onSubmit({ type: 'set_element_values', elementIds: ids, values }, `${label} for ${ids.length} member${ids.length === 1 ? '' : 's'}`))
  }
  const text = (members: readonly BimElement[], key: string): string => {
    const c = commonValue(members, key)
    return c.state === 'common' && typeof c.value === 'string' ? c.value : ''
  }
  const typed = (members: readonly BimElement[], key: string, label: string) => ({
    onApply: (value: string) => (value.trim() === '' ? write(members, { [key]: null }, `Clear ${label}`) : write(members, { [key]: value.trim() }, `Set ${label}`)),
    onClear: () => write(members, { [key]: null }, `Clear ${label}`),
  })

  const momentBox = (end: 'start' | 'end') => {
    const key = end === 'start' ? 'struct.connection_start' : 'struct.connection_end'
    const c = commonValue(beams, key)
    const checked: boolean | 'indeterminate' = c.state === 'mixed' ? 'indeterminate' : c.state === 'common' && c.value === 'moment'
    const id = `struct-moment-${end}`
    return (
      <div className="flex items-center gap-2">
        <Checkbox id={id} checked={checked} disabled={!canEdit} onCheckedChange={(next) => write(beams, { [key]: next === true ? 'moment' : 'shear' }, `Set the ${end} end ${next === true ? 'to a moment connection' : 'to a shear connection'}`)} />
        <Label htmlFor={id}>Moment connection — {end === 'start' ? 'Start' : 'End'}</Label>
      </div>
    )
  }

  const kips = (members: readonly BimElement[], key: string): string => {
    const c = commonValue(members, key)
    return c.state === 'common' && typeof c.value === 'number' ? String(Math.round((c.value / N_PER_KIP) * 100) / 100) : ''
  }
  const kipsApply = (key: string, label: string) => ({
    onApply: (value: string) => {
      const trimmed = value.trim()
      if (trimmed === '') return write(beams, { [key]: null }, `Clear ${label}`)
      const n = Number(trimmed)
      if (!Number.isFinite(n) || n < 0) return setProblem(`${label} is a number of kips, zero or more. Leave it empty if it isn't known.`)
      write(beams, { [key]: Math.round(n * N_PER_KIP * 1000) / 1000 }, `Set ${label}`)
    },
    onClear: () => write(beams, { [key]: null }, `Clear ${label}`),
  })

  const refs = tosReferencesOf(model)
  const refValue = ((): string => {
    const c = commonValue(beams, 'struct.tos_reference')
    return c.state === 'mixed' ? MIXED : c.state === 'common' && typeof c.value === 'string' ? c.value : AUTO
  })()

  const studsText = ((): string => {
    const c = commonValue(beams, 'struct.stud_count')
    return c.state === 'common' && typeof c.value === 'number' ? String(c.value) : ''
  })()

  const single = columns.length === 1 && beams.length === 0 ? columns[0] : undefined
  const choice = single ? footingFor(model, single) : null
  const candidates = single ? footingCandidates(model, single.id) : []
  const footingLabel = (id: string): string => {
    const f = model.elements[id]
    const mark = f ? (typeof valuesOf(f).mark === 'string' ? (valuesOf(f).mark as string) : '') : ''
    return mark ? `${mark} (${id})` : id
  }

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label="Structural annotation" data-testid="structural-annotation-controls">
      <Separator />
      <h3 className="text-sm font-medium">Structural annotation</h3>
      <p className="text-xs text-muted-foreground">What this member prints on a framing plan. Each value is yours: nothing here is calculated, and an empty box prints nothing.</p>
      <FieldGroup className="gap-3">
        {beams.length > 0 ? (
          <>
            <div className="flex flex-col gap-2" data-testid="structural-moment-connections">
              {momentBox('start')}
              {momentBox('end')}
              <p className="text-xs text-muted-foreground">A checked end draws the moment triangle there. Unchecked ends draw nothing; nothing is guessed from where members meet.</p>
            </div>
            <ValueInput id="struct-reaction-start" label="Reaction at the start end (kips)" placeholder={commonValue(beams, 'struct.reaction_start').state === 'mixed' ? 'Mixed' : 'Unknown'} value={kips(beams, 'struct.reaction_start')} disabled={!canEdit} inputMode="decimal" {...kipsApply('struct.reaction_start', 'the start reaction')} />
            <ValueInput id="struct-reaction-end" label="Reaction at the end end (kips)" placeholder={commonValue(beams, 'struct.reaction_end').state === 'mixed' ? 'Mixed' : 'Unknown'} value={kips(beams, 'struct.reaction_end')} disabled={!canEdit} inputMode="decimal" description="Enter a value you know, from your own check or a verified analysis. Empty is unknown, not zero." {...kipsApply('struct.reaction_end', 'the end reaction')} />
            <ValueInput id="struct-studs" label="Shear studs" placeholder="Unspecified" value={studsText} disabled={!canEdit} inputMode="numeric"
              onApply={(v) => {
                const t = v.trim()
                if (t === '') return write(beams, { 'struct.stud_count': null }, 'Clear the stud count')
                const n = Number(t)
                if (!Number.isInteger(n) || n <= 0) return setProblem('The stud count is a whole number above zero. Leave it empty if unspecified.')
                write(beams, { 'struct.stud_count': n }, 'Set the stud count')
              }}
              onClear={() => write(beams, { 'struct.stud_count': null }, 'Clear the stud count')} />
            <Field>
              <FieldLabel htmlFor="struct-tos-reference">Top of steel is measured from</FieldLabel>
              <NativeSelect id="struct-tos-reference" value={refValue} disabled={!canEdit} onChange={(e) => write(beams, { 'struct.tos_reference': e.target.value === AUTO ? null : e.target.value }, 'Choose the TOS reference')}>
                {refValue === MIXED ? <option value={MIXED} disabled>Mixed</option> : null}
                <option value={AUTO}>The plan decides</option>
                {refs.map(({ viewName, reference }) => <option key={`${viewName}:${reference.id}`} value={reference.id}>{reference.label ? `${reference.label} (${viewName})` : `${reference.id} (${viewName})`}</option>)}
              </NativeSelect>
              <FieldDescription>Choose one for a beam that crosses regions or sits where two references apply. Otherwise the plan decides, and prints no offset where it can't.</FieldDescription>
            </Field>
          </>
        ) : null}
        <ValueInput id="struct-grade-note" label="Special grade note" placeholder="None" value={text([...beams, ...columns], 'struct.grade_note')} disabled={!canEdit} description="Typed by you, for example 65 KSI. Not the engineering grade, and never filled in for you." {...typed([...beams, ...columns], 'struct.grade_note', 'the grade note')} />
        {single ? (
          <>
            <Field>
              <FieldLabel htmlFor="struct-footing">Footing under this column</FieldLabel>
              <NativeSelect id="struct-footing" value={text(columns, 'struct.footing') || AUTO} disabled={!canEdit} onChange={(e) => write(columns, { 'struct.footing': e.target.value === AUTO ? null : e.target.value }, 'Choose the footing')}>
                <option value={AUTO}>{choice?.kind === 'ok' && choice.how === 'geometry' ? `Directly under it: ${footingLabel(choice.footingId)}` : 'Directly under it'}</option>
                {candidates.map((f) => <option key={f.id} value={f.id}>{footingLabel(f.id)}</option>)}
              </NativeSelect>
              {choice?.kind === 'ambiguous' ? <Alert role="status"><AlertDescription>Two or more footings are under this column. Pick the one it stands on; until then its annotation shows ?.</AlertDescription></Alert> : null}
              {choice?.kind === 'none' ? <FieldDescription>No footing is under this column, so none is printed.</FieldDescription> : null}
              {choice?.kind === 'named_missing' ? <Alert variant="destructive" role="alert"><AlertDescription>The footing named here is no longer in the model. Pick another, or choose Directly under it.</AlertDescription></Alert> : null}
            </Field>
            <ValueInput id="struct-base-plate" label="Base plate mark" placeholder="None" value={text(columns, 'struct.base_plate')} disabled={!canEdit} {...typed(columns, 'struct.base_plate', 'the base plate mark')} />
            <ValueInput id="struct-base-plate-size" label="Base plate size" placeholder="None" value={text(columns, 'struct.base_plate_size')} disabled={!canEdit} {...typed(columns, 'struct.base_plate_size', 'the base plate size')} />
            <ValueInput id="struct-base-note" label="Foundation note" placeholder="None" value={text(columns, 'struct.base_note')} disabled={!canEdit} {...typed(columns, 'struct.base_note', 'the foundation note')} />
          </>
        ) : null}
      </FieldGroup>
      {problem ? <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert> : null}
    </section>
  )
}
