'use client'
// SPDX-License-Identifier: Apache-2.0
import { useId, useMemo, useState } from 'react'
import type { ModelState } from '@permitzip/bim-kernel'
import { planRtuDrawings } from '@permitzip/bim-pack-mechanical'
import { Alert, Button, Card, FieldHint, Input, Label } from '@permitzip/bim-ui'
import type { RailSectionProps } from '../contributions/types'

type Props = {
  elements: ModelState['elements']
  equipmentId: string
  canCreate: boolean
  onCommand: RailSectionProps['onCommand']
  open: RailSectionProps['onOpenView']
}

export function AutomationDrawings({ elements, equipmentId, canCreate, onCommand, open }: Props) {
  const id = useId()
  const [start, setStart] = useState('101')
  const [error, setError] = useState<string | null>(null)
  const plan = useMemo(() => planRtuDrawings(elements, equipmentId, Number(start)), [elements, equipmentId, start])
  const titles = ['Control flow', 'Sequence', 'Alarms and tests', 'BACnet and trends', 'State points and EnergyPlus']
  return (
    <Card className="gap-2 p-3">
      <h3 className="font-medium">Rooftop unit drawings</h3>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={id} className="text-xs">Start at BA</Label>
        <Input id={id} className="h-7 w-24 text-xs" type="number" min={1} step={1} value={start}
          onChange={e => { setError(null); setStart(e.target.value) }} />
      </div>
      {'refused' in plan ? <FieldHint>{plan.refused}</FieldHint> : plan.commands.length ? (
        <>
          <FieldHint>{plan.sheets.map(s => s.number).join(' · ')}<br />Flow, sequence, testing, BACnet mapping and EnergyPlus results for the selected unit.</FieldHint>
          <Button size="sm" variant="outline" disabled={!canCreate || !onCommand} onClick={() => {
            if (!canCreate || !onCommand) return
            const label = 'Create Building Automation drawings'
            setError(onCommand({ type: 'batch_edits', commands: plan.commands, label }, label))
          }}>Generate five sheets</Button>
        </>
      ) : (
        <div className="grid gap-1 @[500px]:grid-cols-2">
          {plan.sheets.map((s, i) => <Button key={s.viewId} variant="link" size="sm" disabled={!open}
            className="h-auto justify-start whitespace-normal px-0 text-left text-xs"
            onClick={() => open?.(s.viewId)}>{s.number} · {titles[i]}</Button>)}
        </div>
      )}
      {error && <Alert variant="destructive">{error}</Alert>}
    </Card>
  )
}
