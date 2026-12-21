'use client'

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { dedicatedSpaceZone } from '@permitzip/bim-pack-electrical'
import {
  CLEARANCE_FACES, clearancePurposeLabel, clearancePurposeTable, localBounds, placeClearance, resolveClearances, resolveDim, resolveGeometry,
  type ClearanceZone as Zone, type Dim, type PartTypeDefinition as Definition,
} from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { DimField } from './DimField'

interface Props {
  def: Definition
  unit: 'in' | 'mm'
  canEdit: boolean
  change: (zones: Zone[] | undefined) => void
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function newZone(purpose: string, zones: Zone[], unit: Props['unit']): Zone {
  const stem = purpose === 'service_access' ? 'service' : purpose.replace(/[^a-z0-9_-]/g, '_').slice(0, 35)
  let id = stem
  for (let n = 2; zones.some(z => z.id === id); ++n) id = stem + '_' + n
  if (purpose === 'dedicated_space') return dedicatedSpaceZone(null, { id })
  return { id, name: clearancePurposeLabel(purpose).slice(0, 120), purpose, face: 'front', depth: unit === 'mm' ? 900 : 914.4,
    ...(purpose === 'working_space' ? { fromFloor: true } : {}) }
}

// Show the actual zone and its mounting face using the kernel's part-local bounds.
// A draft can have unfinished geometry or a formula that is still being typed.
function preview(def: Definition, zone: Zone) {
  try {
    const geometry = resolveGeometry(def)
    if (!geometry.length) return
    const body = localBounds(geometry)
    const local = resolveClearances([zone], undefined, body, d => resolveDim(def, {}, d))[0]
    if (!local) return
    // The type has no mounting elevation yet. Preview it on its insertion plane.
    const placed = placeClearance(local, { id: zone.id, position: { x: 0, y: 0 }, rotationDeg: 0 }, 0, 0)
    const space: typeof body = {
      min: [local.min[0], local.min[1], placed.bottomMm],
      max: [local.max[0], local.max[1], placed.topMm],
    }
    const projection = (a: 0 | 1, b: 1 | 2, name: string) => {
      const left = Math.min(body.min[a], space.min[a]), right = Math.max(body.max[a], space.max[a])
      const bottom = Math.min(body.min[b], space.min[b]), top = Math.max(body.max[b], space.max[b])
      const k = Math.min(108 / Math.max(right - left, 1), 68 / Math.max(top - bottom, 1))
      const rect = (box: typeof body, color: string, dashed = false) => <rect
        x={62 + k * (box.min[a] - (left + right) / 2)} y={40 - k * (box.max[b] - (bottom + top) / 2)}
        width={Math.max(0, (box.max[a] - box.min[a]) * k)} height={Math.max(0, (box.max[b] - box.min[b]) * k)}
        fill={color} fillOpacity={0.18} stroke={color} strokeDasharray={dashed ? '4 2' : undefined} strokeWidth={1.5} />
      return <figure className="min-w-0 flex-1 text-center">
        <svg viewBox="0 0 124 80" role="img" aria-label={name + ' clearance preview'} className="w-full">
          {rect(body, 'currentColor')}
          {rect(space, 'var(--mutiny-selection)', true)}
        </svg>
        <figcaption>{name}</figcaption>
      </figure>
    }
    const alongY = zone.face === 'left' || zone.face === 'right'
    return <div className="flex divide-x rounded-md border bg-muted/30 py-1.5 text-[11px] text-muted-foreground">
      {projection(0, 1, 'Plan')}
      {projection(alongY ? 1 : 0, 2, alongY ? 'Front' : 'Side')}
    </div>
  } catch { return null }
}

export function ClearancesPanel({ def, unit, canEdit, change }: Props) {
  const [purpose, setPurpose] = useState('service_access')
  const [active, setActive] = useState('')
  const zones = def.clearances ?? []
  const zone = zones.find(z => z.id === active) ?? zones[0]
  const params = [...def.typeParams, ...def.instanceParams]
  const update = (patch: Partial<Zone>) => {
    if (!zone || !canEdit) return
    change(zones.map(z => z === zone ? { ...z, ...patch } : z))
  }
  const overhead = zone?.face === 'top'
  const upperOrLower = overhead || zone?.face === 'bottom'
  const fixed = !!zone?.basis
  const check = (d: Dim, positive: boolean) => {
    try {
      const n = resolveDim(def, {}, d)
      if (!Number.isFinite(n) || positive && n <= 0) return 'Choose a size greater than zero.'
      return undefined
    } catch { return 'This value cannot be calculated for this size.' }
  }
  const dimension = (key: 'width' | 'height' | 'depth' | 'offset', label: string) => {
    if (!zone) return
    const optional = key === 'width' || key === 'height'
    return <div className="flex flex-col gap-1.5" key={key}>
      <DimField id={'pe-zone-' + zone.id + '-' + key} label={label + ' (' + unit + ')'} params={params}
        value={zone[key] ?? 0} unit={unit} disabled={!canEdit || fixed && key !== 'offset'}
        validate={d => check(d, key !== 'offset')} onChange={v => update({ [key]: v })} />
      {optional && <Button type="button" size="xs" variant="outline" disabled={fixed}
        onClick={() => update({ [key]: undefined })}>Match part {label.toLowerCase()}</Button>}
    </div>
  }
  const size = (key: 'width' | 'height', label: string) => {
    if (!zone) return
    if (zone[key] !== undefined) return dimension(key, label)
    return <Button type="button" variant="outline" size="sm" disabled={fixed} className="w-full justify-between"
      onClick={() => {
        let value = 0
        try {
          const box = localBounds(resolveGeometry(def))
          const axis = key === 'height' ? upperOrLower ? 0 : 2 : zone.face === 'left' || zone.face === 'right' ? 0 : 1
          value = box.max[axis] - box.min[axis]
        } catch { /* An empty draft has no face to measure yet. */ }
        update({ [key]: Number.isFinite(value) && value > 0 ? value : 100 })
      }}>{label} matches part <span className="text-muted-foreground">Customize</span></Button>
  }
  return <fieldset disabled={!canEdit} className="min-w-0 text-xs" data-testid="part-editor-clearances">
    <div className="flex min-w-0 flex-col gap-3">
    <div className="flex justify-between"><h3 className="text-sm font-semibold">Clearances</h3><span>{zones.length} / 12</span></div>
    <p className="leading-relaxed text-muted-foreground">Reserve space around the part. Dashed outlines show which area to keep clear.</p>
    <div className="flex items-center gap-1">
      <Select value={purpose} onValueChange={setPurpose} disabled={!canEdit}>
        <SelectTrigger id="pe-zone-purpose" size="sm" className="h-8 min-w-0 flex-1 text-xs" aria-label="New clearance purpose">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {Array.from(clearancePurposeTable().values()).map(p => <SelectItem value={p.id} key={p.id}>{p.label}</SelectItem>)}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Button type="button" size="sm" variant="outline" aria-label="Add clearance" disabled={zones.length >= 12}
        data-testid="part-editor-add-clearance" onClick={() => {
          const next = newZone(purpose, zones, unit)
          change([...zones, next])
          setActive(next.id)
        }}><Plus data-icon="inline-start" />Add</Button>
    </div>
    {zone && <div key={zone.id} className="flex flex-col gap-3 border-t pt-3">
      <div className="flex items-center gap-1">
        <Select value={zone.id} onValueChange={setActive} disabled={!canEdit}>
          <SelectTrigger size="sm" className="h-8 min-w-0 flex-1 text-xs" aria-label="Selected clearance">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {zones.map((z,i) => <SelectItem value={z.id} key={z.id}>{i + 1}. {z.name} · {capitalize(z.face)}</SelectItem>)}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={'Remove ' + zone.name} onClick={() => {
          const remaining = zones.filter(z => z !== zone)
          change(remaining.length ? remaining : undefined)
        }}><Trash2 /></Button>
      </div>
      {preview(def, zone)}
      <div className="grid grid-cols-[1fr_5rem] gap-2">
        <label className="flex min-w-0 flex-col gap-1"><span>Zone name</span>
          <Input key={zone.name} maxLength={120} defaultValue={zone.name} onBlur={e => {
            const name = e.target.value.trim()
            if (name && name !== zone.name) update({ name })
            else e.target.value = zone.name
          }} />
        </label>
        <label className="flex min-w-0 flex-col gap-1"><span>Face</span>
          <Select value={zone.face} disabled={!canEdit || zone.purpose === 'dedicated_space' || fixed} onValueChange={v => {
            const face = v as Zone['face']
            update({ face, ...(face !== 'top' ? { toStructure: undefined, endsAtSuspendedCeiling: undefined } : {}) })
          }}>
            <SelectTrigger id="pe-zone-face" size="sm" className="h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {CLEARANCE_FACES.map(face => <SelectItem key={face} value={face}>{capitalize(face)}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </label>
      </div>
      {fixed && <p className="text-muted-foreground">NEC {zone.basis?.edition} · {zone.basis?.voltageToGround} V to ground. Recalculate working space in the placed part’s properties.</p>}
      {dimension('depth', 'Depth')}
      <details>
        <summary className="cursor-pointer font-medium">Width, height and offset</summary>
        <div className="mt-3 flex flex-col gap-3">
          {size('width', 'Width')}
          {size('height', upperOrLower ? 'Length' : 'Height')}
          {dimension('offset', 'Offset')}
          <p className="text-muted-foreground">Positive offsets shift toward the part’s {zone.face === 'front' || zone.face === 'back' ? 'left' : 'front'}.</p>
          {!upperOrLower && <label className="flex items-center gap-2"><Checkbox disabled={!canEdit || fixed} aria-label="Measure from the floor"
            checked={!!zone.fromFloor} onCheckedChange={v => update({ fromFloor: v === true })} />Measure from the floor</label>}
        </div>
      </details>
      <details>
        <summary className="cursor-pointer font-medium">Coordination rules and source</summary>
        <div className="mt-2.5 flex flex-col gap-2.5">
          <p>{clearancePurposeLabel(zone.purpose)}</p>
          <label className="flex flex-col gap-1"><span>Keep out</span>
            <Select value={zone.excludes ?? 'solid'} disabled={!canEdit} onValueChange={v => update({ excludes: v as Zone['excludes'] })}>
              <SelectTrigger size="sm" className="h-8 w-full text-xs" aria-label="Keep out">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="solid">All solid objects</SelectItem>
                  <SelectItem value="foreign_systems">Other systems only</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </label>
          {overhead && <>
            <label className="flex flex-col gap-1"><span>Vertical extent</span>
              <Select disabled={!canEdit || fixed} value={!zone.fromFloor ? 'top' : zone.depthFromFace ? 'extend' : 'floor'}
                onValueChange={v => update({ fromFloor: v !== 'top', depthFromFace: v === 'extend' })}>
                <SelectTrigger size="sm" className="h-8 w-full text-xs" aria-label="Vertical extent">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="top">Above part only</SelectItem>
                    <SelectItem value="extend">Floor to depth above part</SelectItem>
                    <SelectItem value="floor">Measure depth from floor</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </label>
            {zone.fromFloor && <p className="text-muted-foreground">Preview assumes the part is mounted at floor level.</p>}
            <label className="flex items-center gap-2"><Checkbox disabled={!canEdit} aria-label="Stop at structure above" checked={!!zone.toStructure} onCheckedChange={v => update({ toStructure: v === true })} />Stop at structure above</label>
            <label className="flex items-center gap-2"><Checkbox disabled={!canEdit} aria-label="Stop at a suspended ceiling" checked={!!zone.endsAtSuspendedCeiling} onCheckedChange={v => update({ endsAtSuspendedCeiling: v === true })} />Stop at a suspended ceiling</label>
            {zone.purpose === 'dedicated_space' && zone.endsAtSuspendedCeiling &&
              <p role="status">A removable ceiling does not normally limit dedicated space. Verify this exception before issue.</p>}
          </>}
          <label className="flex flex-col gap-1"><span>Code or installation reference</span>
            <Input key={zone.cite} defaultValue={zone.cite} maxLength={80} placeholder="e.g. Installation guide, page 4"
              onBlur={e => { const cite = e.target.value.trim() || undefined; if (cite !== zone.cite) update({ cite }) }} />
          </label>
        </div>
      </details>
    </div>}
    </div>
  </fieldset>
}
