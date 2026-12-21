'use client'

import { useState } from 'react'
import { Save, ShieldCheck, Trash2 } from 'lucide-react'
import { dedicatedSpaceInstance, dedicatedSpaceZone } from '@permitzip/bim-pack-electrical'
import { partClearances, type ClearanceOverride, type ModelState, type PartInstance } from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import type { SubmitCommand } from '../views-sheets/types'

const MM_PER_FT = 304.8
const ft = (mm: number) => String(Math.round((mm / MM_PER_FT) * 100) / 100)

/** The placed part's override that adds the NEC 110.26(E) dedicated space (the shared clearance model's dedicated variant). */
export function dedicatedSpaceOverride(extra: Pick<ClearanceOverride, 'suspendedCeilingMm' | 'structureMm'> = {}): { readonly id: string; readonly override: ClearanceOverride } {
  const zone = dedicatedSpaceZone(null)
  return { id: zone.id, override: dedicatedSpaceInstance(zone, extra) }
}

/**
 * New dedicated spaces use the electrical pack's policy. Editing building
 * heights on a saved zone preserves its existing limits and citation.
 */
export function DedicatedSpaceForm({ model, part, canEdit, editBlocked, submit }: { readonly model: ModelState; readonly part: PartInstance; readonly canEdit: boolean; readonly editBlocked: string | null; readonly submit: SubmitCommand }) {
  const zone = partClearances(model, part).find((z) => z.excludes === 'foreign_systems')
  const [ceilingDraft, setCeiling] = useState<string>()
  const [structureDraft, setStructure] = useState<string>()
  const [error, setError] = useState<string | null>(null)
  const name = part.mark || part.id
  const send = (overrides: Record<string, ClearanceOverride | null>, label: string) => {
    const issue = submit({ type: 'set_part_clearances', id: part.id, scope: 'instance', overrides }, label)
    setError(issue)
    if (!issue) {
      setCeiling(undefined)
      setStructure(undefined)
    }
  }
  if (!zone) {
    const { id, override } = dedicatedSpaceOverride()
    return (
      <div className="flex flex-col gap-1" data-testid="dedicated-space">
        <Button variant="outline" size="sm" disabled={!canEdit} title={canEdit ? 'Check for ducts and pipes from the floor to 6 ft above the equipment or to lower structure' : (editBlocked ?? undefined)} onClick={() => send({ [id]: override }, `keep the dedicated space for ${name} clear`)} data-testid="dedicated-space-add">
          <ShieldCheck data-icon="inline-start" />
          Check dedicated space (NEC 110.26(E))
        </Button>
        {error && (
          <span className="text-xs text-danger-600" role="alert">
            {error}
          </span>
        )}
      </div>
    )
  }
  const type = model.elements[part.typeId]
  const inherited = type?.kind === 'part_type' && type.definition.clearances?.some((z) => z.id === zone.id)
  // An untouched value keeps its original precision, even when displayed in rounded feet.
  const heightMm = (draft: string | undefined, saved: number | undefined) => (draft === undefined ? saved ?? null : draft.trim() === '' ? null : Number(draft) * MM_PER_FT)
  const c = heightMm(ceilingDraft, zone.suspendedCeilingMm)
  const s = heightMm(structureDraft, zone.structureMm)
  const bad = (c !== null && (!Number.isFinite(c) || c <= 0)) || (s !== null && (!Number.isFinite(s) || s <= 0))
  const save = (e: React.FormEvent) => {
    e.preventDefault()
    if (bad) return
    const { suspendedCeilingMm: _ceiling, structureMm: _structure, ...saved } = part.clearances?.[zone.id] ?? {}
    const override = { ...saved, ...(c !== null ? { suspendedCeilingMm: c } : {}), ...(s !== null ? { structureMm: s } : {}) }
    send({ [zone.id]: Object.keys(override).length ? override : null }, `say what is above ${name}`)
  }
  return (
    <form className="flex flex-col gap-2 rounded-md border p-2" onSubmit={save} data-testid="dedicated-space">
      <FieldDescription className="text-xs">
        Check the footprint of {name} from {zone.fromFloor ? 'the floor' : 'the enclosure top'} to {ft(zone.max[2] - zone.min[2])} ft above {zone.fromFloor && !zone.depthFromFace ? 'the floor' : 'the enclosure'}{zone.toStructure && ' or to the structure if lower'} ({zone.cite ?? 'NEC 110.26(E)(1)(a)'}).{' '}
        {zone.endsAtSuspendedCeiling ? 'This saved zone stops at a suspended ceiling. Review this limit.' : 'The check continues above removable ceiling tiles.'}
      </FieldDescription>
      <FieldGroup className="grid grid-cols-2 gap-2">
        <Field>
          <FieldLabel htmlFor={`bm-ded-ceiling-${part.id}`} className="text-xs">
            Suspended ceiling (ft above floor)
          </FieldLabel>
          <Input id={`bm-ded-ceiling-${part.id}`} inputMode="decimal" placeholder="none" value={ceilingDraft ?? (zone.suspendedCeilingMm !== undefined ? ft(zone.suspendedCeilingMm) : '')} onChange={(e) => setCeiling(e.target.value)} disabled={!canEdit} data-testid="dedicated-space-ceiling" />
        </Field>
        <Field>
          <FieldLabel htmlFor={`bm-ded-structure-${part.id}`} className="text-xs">
            Structure above (ft above floor)
          </FieldLabel>
          <Input id={`bm-ded-structure-${part.id}`} inputMode="decimal" placeholder="from the model" value={structureDraft ?? (zone.structureMm !== undefined ? ft(zone.structureMm) : '')} onChange={(e) => setStructure(e.target.value)} disabled={!canEdit} data-testid="dedicated-space-structure" />
        </Field>
      </FieldGroup>
      {bad && <FieldDescription className="text-xs text-danger-600">Heights are feet above the floor, numbers above 0.</FieldDescription>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="outline" disabled={!canEdit || bad} title={canEdit ? undefined : (editBlocked ?? undefined)} data-testid="dedicated-space-save">
          <Save data-icon="inline-start" />
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={!canEdit || (inherited && !zone.overridden)} title={canEdit ? undefined : (editBlocked ?? undefined)} onClick={() => send({ [zone.id]: null }, `reset the dedicated space for ${name}`)} data-testid="dedicated-space-remove">
          <Trash2 data-icon="inline-start" />
          {inherited ? 'Reset to type' : 'Remove'}
        </Button>
      </div>
      {error && (
        <span className="text-xs text-danger-600" role="alert">
          {error}
        </span>
      )}
    </form>
  )
}
