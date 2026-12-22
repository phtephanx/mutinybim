'use client'

import type { DiagramHints } from '@permitzip/bim-kernel'
import { Field, FieldLabel } from '../../ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import type { hintsCommand } from './diagram-commands'

interface Props {
  readonly hints: DiagramHints
  readonly canEdit: boolean
  readonly set: (patch: Parameters<typeof hintsCommand>[1], label: string) => void
  readonly fullLabel: string
}

export function DiagramDetailField({ hints, canEdit, set, fullLabel }: Props) {
  return (
    <Field>
      <FieldLabel htmlFor="diagram-detail">Detail</FieldLabel>
      <Select value={hints.detail ?? 'full'} onValueChange={(v) => set({ detail: v === 'schematic' ? 'schematic' : undefined }, v === 'schematic' ? 'show schematic detail' : 'show full detail')} disabled={!canEdit}>
        <SelectTrigger id="diagram-detail" size="sm" data-testid="diagram-detail">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="full">{fullLabel}</SelectItem>
            <SelectItem value="schematic">Schematic</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}
