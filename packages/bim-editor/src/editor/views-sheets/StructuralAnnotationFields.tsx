'use client'

import type { ModelState, UnitSystem, ViewElement, ViewPropsPatch } from '@permitzip/bim-kernel'
import { referenceElevationText, STRUCTURAL_ANNOTATION_HINTS_KEY, structuralAnnotationOf, type StructuralAnnotationViewProps, type TosReference } from '@permitzip/bim-pack-structural/annotation'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { NativeSelect } from '@permitzip/bim-ui'
import { Alert, AlertDescription } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '../../ui/field'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'

/**
 * A framing plan's structural annotation settings: whether beams print the compact key, and the reference top-of-steel
 * elevations the key's offsets are measured from. Each reference is a level plus an offset (so it follows the level) or
 * one stated elevation, a marker position, and optionally the region of the plan it governs. The record is saved on the
 * view in one edit, so undo, redo, save and reload cover it.
 */

const LEVEL = '__level__:'
const STATED = '__stated__'

interface Props {
  readonly view: ViewElement
  readonly elements: ModelState['elements']
  readonly units: UnitSystem
  readonly hostLevelId: string | null
  readonly canEdit: boolean
  readonly disabledHint?: string | undefined
  readonly set: (patch: ViewPropsPatch, label: string) => void
}

const FT = 304.8
/** Plan distances are typed in feet (imperial) or metres (metric); offsets in inches or millimetres. */
const plan = (units: UnitSystem) => ({ perMm: units === 'metric' ? 1 / 1000 : 1 / FT, label: units === 'metric' ? 'm' : 'ft' })
const small = (units: UnitSystem) => ({ perMm: units === 'metric' ? 1 : 1 / 25.4, label: units === 'metric' ? 'mm' : 'in' })
const roundTo = (n: number, d = 4): number => Math.round(n * 10 ** d) / 10 ** d

function NumberField({ id, label, mm, perMm, unit, disabled, onCommit }: { readonly id: string; readonly label: string; readonly mm: number; readonly perMm: number; readonly unit: string; readonly disabled: boolean; readonly onCommit: (mm: number) => void }): ReactNode {
  const shown = String(roundTo(mm * perMm))
  const [draft, setDraft] = useState(shown)
  useEffect(() => setDraft(shown), [shown])
  const commit = () => {
    const n = Number(draft)
    if (draft.trim() === '' || !Number.isFinite(n)) return setDraft(shown)
    const next = n / perMm
    if (Math.abs(next - mm) > 1e-6) onCommit(next)
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label} ({unit})</FieldLabel>
      <Input id={id} inputMode="decimal" value={draft} disabled={disabled} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
    </Field>
  )
}

export function StructuralAnnotationFields({ view, elements, units, hostLevelId, canEdit, disabledHint, set }: Props): ReactNode {
  const record: StructuralAnnotationViewProps = structuralAnnotationOf((view.props as Record<string, unknown> | undefined)?.[STRUCTURAL_ANNOTATION_HINTS_KEY]) ?? {}
  const refs = record.references ?? []
  const levels = useMemo(() => Object.values(elements).flatMap((e) => (e.kind === 'level' ? [e] : [])).sort((a, b) => a.elevationMm - b.elevationMm), [elements])
  const planUnit = plan(units)
  const smallUnit = small(units)
  const write = (next: StructuralAnnotationViewProps, label: string) => set({ [STRUCTURAL_ANNOTATION_HINTS_KEY]: next } as ViewPropsPatch, label)
  const replace = (id: string, ref: TosReference, label: string) => write({ ...record, references: refs.map((r) => (r.id === id ? ref : r)) }, label)
  const notation = record.notation ?? 'legacy'

  const add = () => {
    let n = refs.length + 1
    while (refs.some((r) => r.id === `tos-${n}`)) n++
    const levelId = hostLevelId ?? levels[0]?.id
    const base = { id: `tos-${n}`, at: { x: view.cropMin.x + 1000, y: view.cropMax.y - 1000 }, label: `Reference ${n}` }
    write({ ...record, notation: record.notation ?? 'compact', references: [...refs, levelId ? { ...base, levelId, offsetMm: 0 } : { ...base, elevationMm: 0 }] }, 'add a reference TOS')
  }

  return (
    <FieldSet data-testid="view-structural-annotation">
      <FieldLegend variant="label">Structural annotation</FieldLegend>
      <FieldGroup className="gap-3">
        <Field>
          <FieldLabel>Beam and column keys</FieldLabel>
          <ToggleGroup type="single" variant="outline" size="sm" value={notation} disabled={!canEdit} data-testid="view-structural-notation" onValueChange={(v) => { if (v === 'compact' || v === 'legacy') write({ ...record, notation: v }, 'change the structural key') }}>
            <ToggleGroupItem value="compact" aria-label="Compact">Compact</ToggleGroupItem>
            <ToggleGroupItem value="legacy" aria-label="As before">As before</ToggleGroupItem>
          </ToggleGroup>
          <FieldDescription>Compact prints the section, studs, camber, each end's reaction, the offset from the reference TOS and a typed grade note. Switching it back restores the older label; nothing stored is lost.</FieldDescription>
        </Field>
        {refs.map((ref, i) => {
          const where = ref.levelId !== undefined ? `${LEVEL}${ref.levelId}` : STATED
          const resolved = referenceElevationText({ elements }, ref, units === 'metric' ? 'metric' : 'imperial')
          const key = `struct-ref-${ref.id}`
          const region = ref.region
          return (
            <div key={ref.id} className="flex flex-col gap-2 rounded border p-2" data-testid={`view-tos-reference-${ref.id}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">TOS EL {resolved ?? '?'}</span>
                <Button type="button" size="sm" variant="ghost" disabled={!canEdit} onClick={() => write({ ...record, references: refs.filter((r) => r.id !== ref.id) }, 'remove a reference TOS')}>Remove</Button>
              </div>
              {resolved === null ? <Alert variant="destructive" role="alert"><AlertDescription>This reference's level is gone, so its elevation is unknown and beams measured from it print no offset. Pick a level or state an elevation.</AlertDescription></Alert> : null}
              <Field>
                <FieldLabel htmlFor={`${key}-name`}>Name</FieldLabel>
                <Input id={`${key}-name`} defaultValue={ref.label ?? ''} disabled={!canEdit} onBlur={(e) => { const label = e.target.value.trim(); if (label === (ref.label ?? '')) return; const { label: _old, ...rest } = ref; replace(ref.id, label ? { ...rest, label } : rest, 'rename a reference TOS') }} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${key}-datum`}>Datum</FieldLabel>
                <NativeSelect id={`${key}-datum`} value={where} disabled={!canEdit} onChange={(e) => {
                  const { levelId: _l, offsetMm: _o, elevationMm: _e, ...rest } = ref
                  const v = e.target.value
                  replace(ref.id, v === STATED ? { ...rest, elevationMm: referenceElevationMmOr(ref, elements) } : { ...rest, levelId: v.slice(LEVEL.length), offsetMm: 0 }, 'change the datum of a reference TOS')
                }}>
                  {levels.map((l) => <option key={l.id} value={`${LEVEL}${l.id}`}>{l.name}</option>)}
                  {ref.levelId !== undefined && !levels.some((l) => l.id === ref.levelId) ? <option value={where}>(missing level)</option> : null}
                  <option value={STATED}>A stated elevation</option>
                </NativeSelect>
              </Field>
              {ref.levelId !== undefined ? (
                <NumberField id={`${key}-offset`} label="Offset from the level" mm={ref.offsetMm ?? 0} perMm={smallUnit.perMm} unit={smallUnit.label} disabled={!canEdit} onCommit={(mm) => replace(ref.id, { ...ref, offsetMm: mm }, 'change a reference TOS')} />
              ) : (
                <NumberField id={`${key}-elevation`} label="Elevation" mm={ref.elevationMm ?? 0} perMm={planUnit.perMm} unit={planUnit.label} disabled={!canEdit} onCommit={(mm) => replace(ref.id, { ...ref, elevationMm: mm }, 'change a reference TOS')} />
              )}
              <div className="grid grid-cols-2 gap-2">
                <NumberField id={`${key}-x`} label="Marker X" mm={ref.at.x} perMm={planUnit.perMm} unit={planUnit.label} disabled={!canEdit} onCommit={(mm) => replace(ref.id, { ...ref, at: { ...ref.at, x: mm } }, 'move a reference TOS marker')} />
                <NumberField id={`${key}-y`} label="Marker Y" mm={ref.at.y} perMm={planUnit.perMm} unit={planUnit.label} disabled={!canEdit} onCommit={(mm) => replace(ref.id, { ...ref, at: { ...ref.at, y: mm } }, 'move a reference TOS marker')} />
              </div>
              <div className="flex items-center gap-2">
                <Checkbox id={`${key}-region`} checked={region !== undefined} disabled={!canEdit} onCheckedChange={(on) => {
                  const { region: _r, ...rest } = ref
                  replace(ref.id, on === true ? { ...rest, region: { minX: view.cropMin.x, minY: view.cropMin.y, maxX: (view.cropMin.x + view.cropMax.x) / 2, maxY: view.cropMax.y } } : rest, on === true ? 'limit a reference TOS to a region' : 'make a reference TOS govern the whole plan')
                }} />
                <Label htmlFor={`${key}-region`}>Governs one region only</Label>
              </div>
              {region ? (
                <div className="grid grid-cols-2 gap-2">
                  <NumberField id={`${key}-minx`} label="Region min X" mm={region.minX} perMm={planUnit.perMm} unit={planUnit.label} disabled={!canEdit} onCommit={(mm) => replace(ref.id, { ...ref, region: { ...region, minX: mm } }, 'resize a reference TOS region')} />
                  <NumberField id={`${key}-maxx`} label="Region max X" mm={region.maxX} perMm={planUnit.perMm} unit={planUnit.label} disabled={!canEdit} onCommit={(mm) => replace(ref.id, { ...ref, region: { ...region, maxX: mm } }, 'resize a reference TOS region')} />
                  <NumberField id={`${key}-miny`} label="Region min Y" mm={region.minY} perMm={planUnit.perMm} unit={planUnit.label} disabled={!canEdit} onCommit={(mm) => replace(ref.id, { ...ref, region: { ...region, minY: mm } }, 'resize a reference TOS region')} />
                  <NumberField id={`${key}-maxy`} label="Region max Y" mm={region.maxY} perMm={planUnit.perMm} unit={planUnit.label} disabled={!canEdit} onCommit={(mm) => replace(ref.id, { ...ref, region: { ...region, maxY: mm } }, 'resize a reference TOS region')} />
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">Reference {i + 1} of {refs.length}. A beam is measured from this one when it lies inside its region, or when it is the only plan-wide reference; a beam on a boundary needs one chosen in its own properties.</p>
            </div>
          )
        })}
        <Button type="button" size="sm" variant="outline" disabled={!canEdit} onClick={add}>Add a reference TOS</Button>
        {refs.length === 0 ? <FieldDescription>No reference yet: beams print no offset. A reference is the typical top-of-steel elevation of this plan or one region of it.</FieldDescription> : null}
        {!canEdit && disabledHint ? <p className="text-xs text-muted-foreground">{disabledHint}</p> : null}
      </FieldGroup>
    </FieldSet>
  )
}

/** The elevation a reference currently resolves to, mm, so switching to "a stated elevation" starts from what it already meant. */
function referenceElevationMmOr(ref: TosReference, elements: ModelState['elements']): number {
  if (ref.elevationMm !== undefined) return ref.elevationMm
  const level = ref.levelId !== undefined ? elements[ref.levelId] : undefined
  return level?.kind === 'level' ? level.elevationMm + (ref.offsetMm ?? 0) : 0
}
