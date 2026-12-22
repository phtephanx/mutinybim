'use client'
// SPDX-License-Identifier: Apache-2.0
import { useId, useState } from 'react'
import { Download } from 'lucide-react'
import type { reviewRtu, RtuChanges } from '@permitzip/bim-pack-mechanical'
import { Badge, Button, Field, FieldHint, Input, Label } from '@permitzip/bim-ui'

type Review = NonNullable<ReturnType<typeof reviewRtu>>
type Mapping = NonNullable<RtuChanges['bacnet']>

// Preserve incomplete entries while typing. Only valid integers are sent to the pack.
export function validInstance(n: number): boolean {
  return Number.isInteger(n) && n >= 0 && n <= 4194302
}

function Instance({ label, value, disabled, change }: {
  label: string; value: number | null; disabled: boolean; change: (value: number) => void
}) {
  const invalid = value !== null && !validInstance(value)
  return (
    <Input type="number" min={0} max={4194302} step={1} inputMode="numeric" placeholder="ID" aria-label={label}
      className="h-8 px-1 text-center text-xs tabular-nums" disabled={disabled} aria-invalid={invalid}
      value={value === null || Number.isNaN(value) ? '' : value} onChange={e => change(e.currentTarget.valueAsNumber)} />
  )
}

export function BacnetMapping({ review, changes, edit, disabled, download }: {
  review: Review; changes?: Mapping; edit: (update: RtuChanges) => void; disabled: boolean; download?: () => void
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const { points, deviceId } = review.bacnet
  const visible = points.filter(point => [point.tag, point.name, point.device, point.objectType, point.channel]
    .some(text => text.toLowerCase().includes(query.trim().toLowerCase())))
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">BACnet objects</h3>
        <Button size="sm" variant="outline" disabled={!download} onClick={download}><Download aria-hidden /> BACnet CSV</Button>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-2">
        <div>
          <strong>Device ID</strong>
          <FieldHint>{review.controllerMark || 'No controller'} · {review.network || 'No network'}</FieldHint>
        </div>
        <Instance label="BACnet device ID" value={changes?.deviceId ?? deviceId} disabled={disabled}
          change={value => edit({ bacnet: { ...changes, deviceId: value } })} />
      </div>
      <FieldHint>These are the unit’s control points. Verify the factory interface separately. Instance numbers are independent of terminals and unique within each object type.</FieldHint>
      <Field>
        <Label htmlFor={id} className="text-xs">Find an object · {visible.length} of {points.length}</Label>
        <Input id={id} type="search" placeholder="Tag, type or terminal" className="h-8 text-xs"
          value={query} onChange={e => setQuery(e.target.value)} />
      </Field>
      {!visible.length && <FieldHint>No matching objects.</FieldHint>}
      <div className="grid gap-x-5 gap-y-2 @[570px]:grid-cols-2">
        {visible.map(p => (
          <div key={p.id ?? p.device + p.tag} className="border-t border-(--mutiny-border) pt-2">
            <div className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-1">
              <div>
                <strong>{p.tag}</strong>
                <FieldHint>{p.objectType}</FieldHint>
              </div>
              <Instance label={p.tag + ' instance'} value={(p.key === null ? undefined : changes?.instances?.[p.key]) ?? p.instance} disabled={disabled || p.key === null}
                change={instance => { if (p.key !== null) edit({ bacnet: { ...changes, instances: { ...changes?.instances, [p.key]: instance } } }) }} />
            </div>
            <details className="mt-1">
              <summary className="cursor-pointer">{p.name}</summary>
              <div className="mt-1 flex flex-col gap-1">
                <Badge variant="outline" className="w-fit">{p.key === null ? 'Proposed' : p.mapped ? 'Assigned' : 'Open'}</Badge>
                <span>{p.device}</span>
                <span>{p.property} · {p.access}</span>
                <span>{[p.wired ? p.channel || 'No terminal' : 'Network value', p.unit, p.setpoint].filter(Boolean).join(' · ')}</span>
                {(p.trend || p.alarm) && <span>{[p.trend && 'Trend ' + p.trend.toLowerCase(), p.alarm && 'Alarm ' + p.alarm].filter(Boolean).join(' · ')}</span>}
                {p.description && <FieldHint>{p.description}</FieldHint>}
              </div>
            </details>
          </div>
        ))}
      </div>
    </>
  )
}
