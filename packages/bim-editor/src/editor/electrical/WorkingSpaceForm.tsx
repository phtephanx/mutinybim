'use client'

import { useState } from 'react'
import { noTablesForCode } from '@permitzip/bim-calc'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { clearanceFaceWidth, localBounds, resolveGeometry, type Command, type ModelState, type PartInstance, type PartTypeDefinition } from '@permitzip/bim-kernel'
import { modelElectricalCodeContext, workingSpaceZone } from '@permitzip/bim-pack-electrical/host'
import { Button } from '../../ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip'
import { NEC_EDITIONS, useNecRulesFrom } from './use-nec-rules'

export function offersWorkingSpace(type: PartTypeDefinition) {
  return type.category === 'electrical_equipment' || type.connectors.some((c) => c.domain === 'electrical')
}

export function WorkingSpaceForm({ projectId, model, part, type, disabledReason, send }: {
  projectId: string
  model: ModelState
  part: PartInstance
  type: PartTypeDefinition
  disabledReason: string | null
  send: (command: Command) => void
}) {
  const canEdit = disabledReason === null
  const nec = useNecRulesFrom(useEditorHost().data.codeAdoption, projectId, modelElectricalCodeContext(model))
  const inherited = type.clearances?.find((z) => z.id === 'working_space')
  const current = part.clearances?.working_space
  const saved = current?.basis ?? inherited?.basis
  const face = current?.face ?? inherited?.face ?? 'front'
  const [volts, setVolts] = useState(String(saved?.voltageToGround ?? 120))
  const [condition, setCondition] = useState<'1' | '2' | '3'>(saved ? (String(saved.condition) as '1' | '2' | '3') : '1')
  const [multiplier, setMultiplier] = useState(String(saved?.depthMultiplier ?? 1))
  const [error, setError] = useState<string | null>(null)
  const add = (e: React.FormEvent) => {
    e.preventDefault()
    if (!canEdit) return
    const v = Number(volts)
    if (!nec.necEdition) {
      setError(nec.outsideNec ? `Choose an NEC edition first. ${noTablesForCode(nec.outsideNec)}` : 'Choose the NEC edition first: the Code Study has none.')
      return
    }
    const b = localBounds(resolveGeometry(type, part.values))
    const depthMultiplier = Number(multiplier)
    const made = workingSpaceZone(nec.necEdition, {
      voltageToGround: v, condition: Number(condition) as 1 | 2 | 3,
      equipmentWidthMm: clearanceFaceWidth(face, b), equipmentHeightMm: b.max[2] - b.min[2],
      depthMultiplier,
    }, { face })
    if (!made.zone) {
      setError(made.reason)
      return
    }
    setError(null)
    const { space, zone } = made
    // A zone override replaces the entire entry. Retain the placed alignment,
    // including an explicitly centred offset, when recalculating the dimensions.
    const override = {
      ...current, ...(current?.off ? { off: false } : {}),
      name: current?.name ?? inherited?.name ?? zone.name, purpose: zone.purpose, face: zone.face,
      depth: space.depthMm, width: space.widthMm, height: space.heightMm, fromFloor: true,
      ...(zone.basis ? { basis: zone.basis } : {}),
    }
    send({ type: 'set_part_clearances', id: part.id, scope: 'instance', overrides: { [zone.id]: override } })
  }
  return (
    <form onSubmit={add} className="flex flex-col gap-2" data-testid="working-space-form">
      <FieldGroup className="grid grid-cols-2 gap-2">
        <Field>
          <FieldLabel htmlFor="bm-ws-volts">Volts to ground</FieldLabel>
          <Input id="bm-ws-volts" inputMode="decimal" value={volts} onChange={(e) => setVolts(e.target.value)} disabled={!canEdit} />
        </Field>
        <Field>
          <FieldLabel htmlFor="bm-ws-condition">Condition</FieldLabel>
          <Select value={condition} onValueChange={(v) => setCondition(v as '1' | '2' | '3')} disabled={!canEdit}>
            <SelectTrigger id="bm-ws-condition" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="1">1: nothing opposite</SelectItem>
                <SelectItem value="2">2: grounded parts opposite</SelectItem>
                <SelectItem value="3">3: live parts opposite</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </FieldGroup>
      <FieldDescription className="text-xs">{nec.label}</FieldDescription>
      {nec.source !== 'project' && (
        <Field>
          <FieldLabel htmlFor="bm-ws-edition">NEC edition</FieldLabel>
          <Select value={nec.edition ?? undefined} onValueChange={(v) => nec.pick(NEC_EDITIONS.find((e) => e === v) ?? null)} disabled={!canEdit}>
            <SelectTrigger id="bm-ws-edition" size="sm">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {NEC_EDITIONS.map((e) => (
                  <SelectItem key={e} value={e}>
                    NEC {e}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor="bm-ws-depth">Depth multiplier</FieldLabel>
        <Input id="bm-ws-depth" type="number" step="any" required inputMode="decimal" value={multiplier}
          onChange={(e) => setMultiplier(e.target.value)} disabled={!canEdit} />
        <FieldDescription>Use 1 for the table depth or 2 for double depth. Working face is {face}.</FieldDescription>
      </Field>
      <Tooltip>
        <TooltipTrigger asChild>
          <span>
            <Button type="submit" size="sm" variant="outline" className="w-full" disabled={!canEdit} data-testid="working-space-add">
              Set NEC 110.26 working space
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{canEdit ? 'Depth from Table 110.26(A)(1); at least 30 in. wide and 6½ ft high, from the floor' : disabledReason}</TooltipContent>
      </Tooltip>
      {error && (
        <FieldDescription className="text-danger-600" role="alert">
          {error}
        </FieldDescription>
      )}
    </form>
  )
}
