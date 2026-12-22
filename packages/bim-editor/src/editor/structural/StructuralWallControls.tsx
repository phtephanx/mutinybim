'use client'

import { convert } from '@permitzip/bim-units'
import { unitSystemOf, elementsOfKind, type BimElement, type Command, type ModelState, type ParamValue } from '@permitzip/bim-kernel'
import {
  STRUCT_STEM_WALL_CLASS, STRUCT_WALL_CLASS, WALL_FC_KEY, WALL_ALIGNMENT_KEY, WALL_MARK_KEY, WALL_OFFSET_KEY, WALL_REINF_NOTES_KEY, WALL_SUPPORT_MODE_KEY,
  isStructuralWall, isWallFooting, planWallAlignment, planWallSupport, wallSupportStatus, type WallSupportMode,
  foundationDisplayMark,
} from '@permitzip/bim-pack-structural'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { NativeSelect } from '@permitzip/bim-ui'
import { Alert, AlertDescription } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Separator } from '../../ui/separator'
import type { SubmitCommand } from '../views-sheets/types'

/**
 * A concrete wall's structural side, set from the Inspector with no scripts: make a wall a structural concrete wall or a
 * stem wall, type its mark, the engineer's f'c and reinforcement note, and say which footing it stands on and whether its
 * base follows that footing's top. Thickness, height and base are the wall's own Inspector fields, as for any wall. Every
 * control writes through the same commands a script uses, so undo, redo, save and reload cover it. The footing is only read.
 */

const NONE = '__none__'

interface Props {
  readonly model: ModelState
  readonly selectedIds: readonly string[]
  readonly canEdit: boolean
  readonly onSubmit: SubmitCommand
}

const valuesOf = (el: BimElement): Readonly<Record<string, unknown>> => (el as { readonly values?: Readonly<Record<string, unknown>> }).values ?? {}

function ValueInput({ id, label, description, placeholder, value, disabled, inputMode, onApply }: { readonly id: string; readonly label: string; readonly description?: string; readonly placeholder: string; readonly value: string; readonly disabled: boolean; readonly inputMode?: 'text' | 'numeric' | 'decimal'; readonly onApply: (value: string) => void }): ReactNode {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex items-center gap-2">
        <Input id={id} value={draft} placeholder={placeholder} inputMode={inputMode ?? 'text'} disabled={disabled} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onApply(draft) }} onKeyDown={(e) => { if (e.key === 'Enter') onApply(draft) }} />
        <Button type="button" size="sm" variant="ghost" disabled={disabled || (value === '' && draft === '')} onClick={() => { setDraft(''); onApply('') }}>Clear</Button>
      </div>
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  )
}

export function StructuralWallControls({ model, selectedIds, canEdit, onSubmit }: Props): ReactNode {
  const wall = useMemo(() => {
    if (selectedIds.length !== 1) return null
    const el = model.elements[selectedIds[0] ?? '']
    return el && el.kind === 'wall' && !('deleted' in el && el.deleted) ? el : null
  }, [model, selectedIds])
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => setProblem(null), [selectedIds])
  const structural = isStructuralWall(wall ?? undefined)
  const footings = useMemo(() => structural ? elementsOfKind(model.elements, 'component').filter((c) => isWallFooting(c)) : [], [model, structural])
  if (!wall) return null

  const write = (values: Record<string, ParamValue | null>, label: string) => setProblem(onSubmit({ type: 'set_element_values', elementIds: [wall.id], values }, label))
  const classify = (classId: string | null, label: string) => setProblem(onSubmit({ type: 'set_element_class', elementIds: [wall.id], classId }, label))
  const text = (key: string): string => (typeof valuesOf(wall)[key] === 'string' ? (valuesOf(wall)[key] as string) : '')
  const typed = (key: string, label: string) => (value: string) => write({ [key]: value.trim() === '' ? null : value.trim() }, value.trim() === '' ? `Clear ${label}` : `Set ${label}`)

  if (!structural) {
    return (
      <section className="flex min-w-0 flex-col gap-3" aria-label="Structural wall" data-testid="structural-wall-controls">
        <Separator />
        <h3 className="text-sm font-medium">Structural wall</h3>
        <p className="text-xs text-muted-foreground">Mark this wall as concrete the structural engineer owns. Its geometry, joins and openings do not change.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={!canEdit} onClick={() => classify(STRUCT_WALL_CLASS, 'Make a structural concrete wall')}>Make structural concrete wall</Button>
          <Button type="button" size="sm" variant="outline" disabled={!canEdit} onClick={() => classify(STRUCT_STEM_WALL_CLASS, 'Make a concrete stem wall')}>Make concrete stem wall</Button>
        </div>
        {problem ? <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert> : null}
      </section>
    )
  }

  const units = unitSystemOf(model)
  const status = wallSupportStatus(model.elements, wall, units)
  const footingId = status.footingId ?? ''
  const mode: WallSupportMode = status.mode ?? 'associative'
  const footingLabel = (f: BimElement): string => {
    const mark = foundationDisplayMark(model.elements, f)
    return mark ? `${mark} (${f.id})` : f.id
  }
  const stand = (nextFooting: string | null, nextMode: WallSupportMode) => {
    const plan = planWallSupport(model.elements, wall.id, nextFooting, nextMode)
    if (!plan.ok) return setProblem(plan.reason)
    let failure: string | null = null
    for (const command of plan.commands) {
      failure = onSubmit(command as Command, nextFooting === null ? 'Free the wall from its footing' : 'Stand the wall on its footing')
      if (failure) break
    }
    setProblem(failure)
  }
  const alignTo = (to: { readonly alignment?: 'center' | 'left' | 'right'; readonly offsetMm?: number }, label: string) => {
    const plan = planWallAlignment(model.elements, wall.id, to, units)
    if (!plan.ok) return setProblem(plan.reason)
    let failure: string | null = null
    for (const command of plan.commands) {
      failure = onSubmit(command as Command, label)
      if (failure) break
    }
    setProblem(failure)
  }
  const alignment = text(WALL_ALIGNMENT_KEY) || 'as-drawn'
  const offsetMm = typeof valuesOf(wall)[WALL_OFFSET_KEY] === 'number' ? (valuesOf(wall)[WALL_OFFSET_KEY] as number) : null
  const metric = units === 'metric'
  const lengthUnit = metric ? 'mm' : 'in'
  const stressUnit = metric ? 'MPa' : 'psi'
  const strength = valuesOf(wall)[WALL_FC_KEY]
  const fc = typeof strength === 'number' ? String(Number(convert(strength, 'psi', stressUnit).toFixed(4))) : ''

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label="Structural wall" data-testid="structural-wall-controls">
      <Separator />
      <h3 className="text-sm font-medium">{wall.classId === STRUCT_STEM_WALL_CLASS ? 'Concrete stem wall' : 'Structural concrete wall'}</h3>
      <p className="text-xs text-muted-foreground">Thickness, height and base are this wall's fields above. Every value here is yours: nothing is calculated or filled in for you.</p>
      <FieldGroup className="gap-3">
        <ValueInput id="struct-wall-mark" label="Mark" placeholder="None" value={text(WALL_MARK_KEY)} disabled={!canEdit} onApply={typed(WALL_MARK_KEY, 'the wall mark')} />
        <ValueInput id="struct-wall-fc" label={`Concrete strength f'c (${stressUnit})`} placeholder="Unspecified" value={fc} disabled={!canEdit} inputMode="decimal"
          onApply={(v) => {
            const t = v.trim()
            if (t === '') return write({ [WALL_FC_KEY]: null }, "Clear f'c")
            const n = Number(t)
            if (!Number.isFinite(n) || n <= 0) return setProblem(`Enter a strength in ${stressUnit} above zero or leave it blank.`)
            write({ [WALL_FC_KEY]: convert(n, stressUnit, 'psi') }, "Set f'c")
          }} />
        <ValueInput id="struct-wall-reinf" label="Reinforcement notes" placeholder="None" value={text(WALL_REINF_NOTES_KEY)} disabled={!canEdit} description="Typed by you, as the engineer states it. No bars or spacing are suggested." onApply={typed(WALL_REINF_NOTES_KEY, 'the reinforcement notes')} />
        <Field>
          <FieldLabel htmlFor="struct-wall-footing">Footing it stands on</FieldLabel>
          <NativeSelect id="struct-wall-footing" value={footingId || NONE} disabled={!canEdit} onChange={(e) => stand(e.target.value === NONE ? null : e.target.value, mode)}>
            <option value={NONE}>None</option>
            {footingId && !footings.some((f) => f.id === footingId) ? <option value={footingId} disabled>{footingId} (not in the model)</option> : null}
            {footings.map((f) => <option key={f.id} value={f.id}>{footingLabel(f)}</option>)}
          </NativeSelect>
          <FieldDescription>Choosing a footing sets the wall's base to its top. The footing is never moved or resized.</FieldDescription>
        </Field>
        {footingId ? (
          <Field>
            <FieldLabel htmlFor="struct-wall-mode">Base</FieldLabel>
            <NativeSelect id="struct-wall-mode" value={mode} disabled={!canEdit} onChange={(e) => stand(footingId, e.target.value === 'fixed' ? 'fixed' : 'associative')}>
              <option value="associative">Follows the footing top</option>
              <option value="fixed">Fixed where it is</option>
            </NativeSelect>
            <FieldDescription>{`Stored as ${text(WALL_SUPPORT_MODE_KEY) || 'associative'}. A fixed wall keeps its own elevation and says so if the footing top moves.`}</FieldDescription>
          </Field>
        ) : null}
        {footingId ? (
          <>
            <Field>
              <FieldLabel htmlFor="struct-wall-align">Across the footing</FieldLabel>
              <NativeSelect id="struct-wall-align" value={alignment} disabled={!canEdit} onChange={(e) => { const v = e.target.value; if (v === 'center' || v === 'left' || v === 'right') alignTo({ alignment: v }, 'Align the wall on its footing') }}>
                {alignment === 'as-drawn' ? <option value="as-drawn" disabled>As drawn</option> : null}
                <option value="center">Centered</option>
                <option value="left">Left face flush with the footing edge</option>
                <option value="right">Right face flush with the footing edge</option>
                {alignment === 'offset' ? <option value="offset" disabled>Off-center by a distance</option> : null}
              </NativeSelect>
            </Field>
            <ValueInput id="struct-wall-offset" label={`Offset from footing centerline (${lengthUnit})`} placeholder="0" value={offsetMm === null ? '' : String(Number(convert(offsetMm, 'mm', lengthUnit).toFixed(4)))} disabled={!canEdit} inputMode="decimal"
              description="Positive moves left along the footing direction, negative moves right. Clear to center. Moving one wall can separate a joined corner. Check both ends."
              onApply={(v) => {
                const t = v.trim()
                if (t === '') return alignTo({ alignment: 'center' }, 'Center the wall on its footing')
                const n = Number(t)
                if (!Number.isFinite(n)) return setProblem(`Enter a signed offset in ${lengthUnit} or clear it to center the wall.`)
                alignTo({ offsetMm: Math.round(convert(n, lengthUnit, 'mm') * 10) / 10 }, 'Offset the wall on its footing')
              }} />
          </>
        ) : null}
        {status.state !== 'ok' && status.state !== 'unlinked' ? <Alert role="status" data-testid="structural-wall-status"><AlertDescription>{status.message}</AlertDescription></Alert> : null}
        {status.footingId && status.state !== 'ok' && status.state !== 'unlinked' && canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => stand(status.footingId, mode)}>Stand on footing again</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => stand(null, mode)}>Free from footing</Button>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={!canEdit} onClick={() => classify(null, 'Make this an ordinary wall')}>Make an ordinary wall again</Button>
        </div>
        {problem ? <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert> : null}
      </FieldGroup>
    </section>
  )
}
