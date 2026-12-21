'use client'

import { localShortcut } from '../escape-step'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Box, Cylinder, PenLine, Scissors, Rotate3D, ZoomIn, ZoomOut, Maximize2, Zap, Wind, Droplets, MousePointer2, GripVertical, Scan, ArrowLeft, ChevronLeft, ChevronRight, Copy, FlipVertical2, Plus, Redo2, RotateCcw, RotateCw, Save, Trash2, Undo2 } from 'lucide-react'
import {
  CONNECTOR_ROLES, PART_CONNECTOR_LIMIT, PART_CATEGORIES, PART_CATEGORY_LABELS, allMaterials, connectorEndTypeTable, localBounds, materialOf,
  partTypeDefinitionSchema, partTypeImportReport, partTypeIssues, resolveDim, resolveGeometry, routeServiceChoices,
  type Dim, type ParamDef, type PartConnector, type PartPrimitive, type PartTypeDefinition as Definition,
} from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import type { CatalogEntry } from '../model-session'
import { LoadClassField, continuousDefault } from '../part-editor/LoadClassField'
import { VoltageField, clearRatings, useVoltageValidity, type VoltageValidity } from '../part-editor/VoltageField'
import { PartSnap } from '../part-editor/PartSnap'
import { usePartHistory } from '../part-editor/use-part-history'
import { CatalogSize, SizeButtons } from './CatalogSize'
import type { Axis } from './catalog-dimensions'
import { paramKey } from '../part-editor/draft'
import { newId } from '../views-sheets/types'
import { PartElevation } from './PartElevation'
import { CatalogViewport, type ViewCommands } from './CatalogViewport'
import { FaceOffsets } from './FaceOffsets'
import { connectorFace, placeOnSurface, type Hit } from './catalog-surface'
import { turnSolid } from './transform-solid'
import { ProfileTool } from './ProfileTool'
import { ClearancesPanel } from '../part-editor/ClearancesPanel'
import { ScriptTools } from '../part-editor/ScriptTools'
import { connectorInUse } from '../part-editor/AssemblyFields'
import { InstanceTools, TypeSettings } from '../part-editor/InstanceTools'
import { TypeFormula } from '../part-editor/TypeFormula'
import { ConnectionTools } from '../part-editor/ConnectionTools'
import { AssemblyTools } from '../part-editor/AssemblyTools'
import { MoreShapes } from '../part-editor/BodyToolbar'
import type { CatalogSketchAction } from './catalog-sketch'
import { PartPreview } from './PartPreview'

const tabs = ['Parameters', 'Solids', 'Ports', 'Access', 'Assembly', 'Script'] as const
const tabLabel = { Parameters: 'Part', Solids: 'Shapes', Ports: 'Connections', Access: 'Clearance', Assembly: 'Assembly', Script: 'Script' }
const tools = [
  { id: 'box', label: 'Box', icon: Box }, { id: 'cylinder', label: 'Cylinder', icon: Cylinder },
  { id: 'duct', label: 'Duct', icon: Wind }, { id: 'pipe', label: 'Pipe', icon: Droplets },
  { id: 'electrical', label: 'Power', icon: Zap },
] as const
const views = { '3d': '3D', plan: 'Plan', front: 'Front', side: 'Side' } as const
type View = keyof typeof views
type Point = [number, number, number]
const faces = { '+X': 'Front', '−X': 'Back', '+Y': 'Left', '−Y': 'Right', '+Z': 'Top', '−Z': 'Bottom' }
type Tab = typeof tabs[number]
type Change = (patch: Partial<Definition>, replacement?: Definition) => void
const field = 'h-8 min-w-0 w-full rounded-md px-2 text-xs md:text-xs tabular-nums'
const NONE = '__none__'
const pair = 'grid grid-cols-2 gap-2'
const triple = 'grid grid-cols-3 gap-2'
const words = (text: string) => text.replaceAll('_', ' ')
const replace = <T,>(list: T[], index: number, item: T) => list.map((old, i) => i === index ? item : old)
const omit = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index)
const numberText = (n: number) => +n.toFixed(3)

function Field({ name, children }: { name: string; children: ReactNode }) {
  return <label className="flex min-w-0 flex-col gap-1 has-[[data-material]]:col-span-2"><span className="block leading-snug text-muted-foreground" title={name}>{name}</span>{children}</label>
}

function Options<T extends string>({ name, value, choices, change }: {
  name: string; value: T; choices: readonly T[]; change: (v: T) => void
}) {
  return <Field name={name}><Select value={value || NONE} onValueChange={v => change((v === NONE ? '' : v) as T)}>
    <SelectTrigger size="sm" aria-label={name} className="h-8 w-full text-xs">
      <SelectValue />
    </SelectTrigger>
    <SelectContent>
      {choices.map(v => <SelectItem value={v || NONE} key={v || NONE}>{v ? words(v) : 'Default'}</SelectItem>)}
    </SelectContent>
  </Select></Field>
}

function Material({ name, value, change }: { name: string; value: string; change: (v: string) => void }) {
  const materials = useMemo(() => [...allMaterials()].sort((a,b) => a.name.localeCompare(b.name)), [])
  const swatch = materialOf(value)
  return <Field name={name}><span className="flex items-center gap-2">
    <span className="size-5 shrink-0 rounded border" style={{ background: swatch?.color }} />
    <Select value={value || NONE} onValueChange={v => change(v === NONE ? '' : v)}>
      <SelectTrigger size="sm" data-material="" aria-label={name} className="h-8 w-full text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>Default</SelectItem>
        {value && !swatch && <SelectItem value={value}>{value}</SelectItem>}
        {materials.map(m => <SelectItem value={m.id} key={m.id}>{m.name}</SelectItem>)}
      </SelectContent>
    </Select>
  </span></Field>
}

// The preview and validation both read the same expression as the saved type.
// Editing only one dimension must leave every other parameter binding intact.
function expression(dim: Dim): string {
  if (typeof dim === 'number') return String(dim)
  if ('formula' in dim) return dim.formula
  return dim.param + (dim.scale == null || dim.scale === 1 ? '' : ' * ' + dim.scale) + (dim.add ? (dim.add > 0 ? ' + ' : ' - ') + Math.abs(dim.add) : '')
}

function Dimension({ name, value, def, change }: { name: string; value: Dim; def: Definition; change: (v: Dim) => void }) {
  const raw = expression(value)
  let result = ''
  if (typeof value !== 'number') {
    try { result = ' = ' + numberText(resolveDim(def, {}, value)) } catch { result = ' …' }
  }
  return <Field name={name + result}>
    <Input aria-label={name} className={field} title={raw} list="part-dimension-names" value={raw} onChange={e => {
      const s = e.target.value
      // Keep incomplete expressions (e.g. a trailing decimal) editable.
      change(s !== '' && Number.isFinite(Number(s)) && String(Number(s)) === s ? Number(s) :
        [...def.typeParams, ...def.instanceParams].some(p => p.name === s) ? { param: s } : { formula: s })
    }} />
  </Field>
}

type Vector = [Dim, Dim, Dim]
function VectorFields({ name, value, def, change }: { name: string; value: Vector; def: Definition; change: (v: Vector) => void }) {
  return <div className={triple}>{value.map((v,i) => <Dimension key={i} def={def} name={name + ' ' + 'XYZ'[i]} value={v} change={dim => {
    const next: Vector = [...value]
    next[i] = dim
    change(next)
  }} />)}</div>
}

function Pager({ name, items, index, pick }: { name: string; items: string[]; index: number; pick: (n: number) => void }) {
  if (!items.length) return null
  return <div className="flex items-center gap-1">
    <Button type="button" variant="outline" size="icon" aria-label={'Previous ' + name} disabled={index <= 0} onClick={() => pick(index - 1)}><ChevronLeft /></Button>
    <Select value={String(index)} onValueChange={v => pick(Number(v))}>
      <SelectTrigger size="sm" aria-label={name} className="h-8 flex-1 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item, i) => <SelectItem key={i} value={String(i)}>{i+1} · {item}</SelectItem>)}
      </SelectContent>
    </Select>
    <Button type="button" variant="outline" size="icon" aria-label={'Next ' + name} disabled={index >= items.length-1} onClick={() => pick(index + 1)}><ChevronRight /></Button>
  </div>
}

const internal = new Set(['size_options_mm','reference_type','size_parameter','connection_types_by_size','retain_base','reference_notes','cut_sheet'])
function Parameters({ def, update }: { def: Definition; update: Change }) {
  const [label, setLabel] = useState('')
  const key = paramKey(label)
  const exists = [...def.typeParams,...def.instanceParams].some(p => p.name === key)
  const render = (p: ParamDef, instance = false) => {
    const name = p.label + (p.unit && p.unit !== 'none' ? ' (' + p.unit + ')' : '')
    const v = instance ? p.default : def.typeValues[p.name] ?? p.default
    const change = (value: string | number | boolean) => {
      if (instance) return update({ instanceParams: def.instanceParams.map(x => x === p ? { ...x, default: value } : x) })
      const values = { ...def.typeValues, [p.name]: value }
      if (p.name === values.size_parameter && values.connection_types_by_size) {
        const i = String(values.size_options_mm).split(',').map(Number).indexOf(Number(value))
        const connection = String(values.connection_types_by_size).split(',')[i]
        if (connection) values.default_connection_type = connection
      }
      update({ typeValues: values })
    }
    if (p.name === def.typeValues.size_parameter && def.typeValues.size_options_mm) {
      const options = String(def.typeValues.size_options_mm).split(',').filter(Boolean)
      return <Field name={name} key={p.name}><Select value={String(v)} onValueChange={val => change(Number(val))}>
        <SelectTrigger size="sm" aria-label={name} className="h-8 w-full text-xs tabular-nums">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(mm => <SelectItem key={mm} value={mm}>{mm} mm · {numberText(Number(mm)/25.4)} in</SelectItem>)}
        </SelectContent>
      </Select></Field>
    }
    if (p.kind === 'material' || p.name === 'material_id') return <Material key={p.name} name={name} value={String(v ?? '')} change={change} />
    if (p.kind === 'choice') return <Options key={p.name} name={name} choices={p.choices ?? []} value={String(v ?? '')} change={change} />
    if (p.kind === 'boolean') return <label key={p.name} className="flex items-center gap-2"><Checkbox checked={!!v} onCheckedChange={checked => change(checked === true)} />{name}</label>
    const numeric = p.kind !== 'text'
    return <Field name={name} key={p.name}><Input className={field} title={p.name} readOnly={!!p.formula}
      type={numeric && !p.formula ? 'number' : 'text'} step="any" min={p.min} max={p.max}
      value={p.formula ?? (v == null || Number.isNaN(v) ? '' : String(v))}
      onChange={e => change(numeric ? e.target.valueAsNumber : e.target.value)} /></Field>
  }
  const editable = def.typeParams.filter(p => !internal.has(p.name))
  const common = editable.filter(p => ['length','material','choice'].includes(p.kind) || p.name === 'material_id')
  const more = editable.filter(p => !common.includes(p))
  return <>
    <Field name="Type name"><Input className={field} maxLength={200} value={def.typeName} onChange={e => update({ typeName: e.target.value })} /></Field>
    {!!common.length && <>
      <h3 className="border-t pt-3 font-semibold">Size and finish</h3>
      <div className={pair}>{common.map(p => render(p))}</div>
    </>}
    <details className="group border-t pt-3">
    <summary className="cursor-pointer font-semibold">Product details and specifications</summary>
    <div className="mt-3 flex flex-col gap-3">
      <div className={pair}>
        <Field name="Family"><Input className={field} maxLength={200} value={def.familyName} onChange={e => update({ familyName: e.target.value })} /></Field>
        <Field name="Type mark"><Input className={field} maxLength={48} value={def.typeMark ?? ''} onChange={e => update({ typeMark: e.target.value })} /></Field>
      </div>
      <Field name="Category"><Select value={def.category}
        onValueChange={v => update({ category: v as Definition['category'] })}>
        <SelectTrigger size="sm" aria-label="Category" className="h-8 w-full text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PART_CATEGORIES.map(id => <SelectItem value={id} key={id}>{PART_CATEGORY_LABELS[id]}</SelectItem>)}
        </SelectContent>
      </Select></Field>
      <div className={pair}>{more.map(p => render(p))}</div>
    </div>
    </details>
    <details className="border-t pt-3">
    <summary className="cursor-pointer font-semibold">Add a custom dimension</summary>
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex items-end gap-2">
        <Field name="New length parameter"><Input className={field} placeholder="e.g. Collar depth" value={label} onChange={e => setLabel(e.target.value)} /></Field>
        <Button type="button" variant="outline" disabled={!key || exists || def.typeParams.length >= 80} onClick={() => {
          if (!key) return
          update({ typeParams: [...def.typeParams, { name: key, kind: 'length', label: label.trim(), unit: 'mm' }], typeValues: { ...def.typeValues, [key]: 100 } })
          setLabel('')
        }}><Plus />Add</Button>
      </div>
      {label && <p className="text-muted-foreground">{!key ? 'Start with a letter and use a short name.' : exists ? 'This parameter already exists.' : 'Use ' + key + ' in dimension formulas.'}</p>}
    </div>
    </details>
    <TypeSettings definition={def} change={next => update({}, next)} />
    <TypeFormula def={def} change={next => update({}, next)} />
    <details className="border-t pt-3">
      <summary className="cursor-pointer font-semibold">Placement, tags and instance fields</summary>
      <div className="mt-3 flex flex-col gap-3">
        <InstanceTools definition={def} unit="mm" change={next => update({}, next)} />
      </div>
    </details>
    {!!def.instanceParams.length && <details className="border-t pt-3">
      <summary className="cursor-pointer font-semibold">Defaults for new placements</summary>
      <div className={pair + ' mt-3'}>{def.instanceParams.map(p => render(p, true))}</div>
    </details>}
  </>
}

interface EditorFields {
  def: Definition
  update: Change
  index: number
  pick: (n: number) => void
}

const dimensionHelp = <p className="leading-relaxed text-muted-foreground">Dimensions are in millimetres. A name links a field to a part dimension. Enter a number to set a fixed value.</p>

function Solids({ def, update, index, pick, editOutline }: EditorFields & {editOutline?: () => void}) {
  const list = def.geometry, s = list[index]
  const set = (geometry: PartPrimitive[], target: number) => { update({ geometry }); pick(target) }
  const edit = (next: PartPrimitive) => update({ geometry: replace(list, index, next) })
  const add = (solid: PartPrimitive) => set([...list, solid], list.length)
  const full = list.length >= 64
  return <>
    <Pager name="Solid" items={list.map(g => [g.kind, materialOf(g.material)?.name].filter(Boolean).join(' · '))} index={index} pick={pick} />
    <div className="flex flex-wrap gap-1">
      {s?.kind === 'extrusion' && <Button type="button" variant="outline" size="sm" disabled={!editOutline} onClick={editOutline}><PenLine />Edit outline</Button>}
      {s && <>
        <Button type="button" variant="outline" size="sm" aria-label="Turn shape 90°" title="Turn shape 90° about its vertical axis" onClick={() => update(turnSolid(def,index,true))}><RotateCw />Turn 90°</Button>
        <Button type="button" variant="outline" size="sm" aria-label="Duplicate solid" title="Duplicate solid" disabled={full} onClick={() => add(s)}><Copy />Duplicate</Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Delete solid" title="Delete solid" disabled={list.length <= 1} onClick={() => set(omit(list,index), Math.max(0,index-1))}><Trash2 /></Button>
      </>}
    </div>
    {full && <p>All 64 solid slots are in use.</p>}
    {s && <>
      <Material name="Solid material" value={s.material ?? ''} change={value => edit({ ...s, material: value || undefined })} />

      <p className="text-muted-foreground">Click a size below the drawing to enter a value or link it to a parameter.</p>
      <details className="border-t pt-3"><summary className="cursor-pointer font-semibold">Geometry and formulas</summary>
      <div className="mt-2 flex flex-col gap-2">
      {s.kind === 'box' && <VectorFields name="Size" value={s.size} def={def} change={size => edit({ ...s, size })} />}
      {s.kind === 'cylinder' && <div className={triple}>
        <Dimension name="Radius" value={s.radius} def={def} change={radius => edit({ ...s, radius })} />
        <Dimension name="Height" value={s.height} def={def} change={height => edit({ ...s, height })} />
        <Options name="Axis" choices={['x','y','z'] as const} value={s.axis} change={axis => edit({ ...s, axis })} />
      </div>}
      {s.kind === 'extrusion' && <>
        <div className={pair}>
          <Dimension name="Base Z" value={s.z} def={def} change={z => edit({ ...s, z })} />
          <Dimension name="Height" value={s.height} def={def} change={height => edit({ ...s, height })} />
        </div>
        <details><summary className="cursor-pointer py-2 font-medium">Profile · {s.profile.length} points</summary>
          {s.profile.map(([x,y],i) => <div key={i} className={pair}>
            <Dimension name={'X' + (i+1)} value={x} def={def} change={v => edit({ ...s, profile: replace(s.profile,i,[v,y]) })} />
            <Dimension name={'Y' + (i+1)} value={y} def={def} change={v => edit({ ...s, profile: replace(s.profile,i,[x,v]) })} />
          </div>)}
        </details>
      </>}
      </div>
      </details>
      {s.kind !== 'extrusion' && s.kind !== 'oriented_extrusion' && <details className="border-t pt-3"><summary className="cursor-pointer font-semibold">Exact position</summary>
        <div className="mt-3"><VectorFields name="Center" value={s.center} def={def} change={center => edit({ ...s, center })} /></div></details>}
    </>}
  </>
}

function nextId(prefix: string, list: readonly { id: string }[]) {
  let n = list.length + 1
  while (list.some(item => item.id === prefix+n)) n++
  return prefix+n
}

// Choose the largest exposed piece on the requested side. The overall
// bounding box centre can be empty on stepped bodies and open curbs.
function faceCenter(def: Definition, direction: PartConnector['direction']): Vector | null {
  const axis = direction.findIndex(n => Math.abs(n) === 1)
  if (axis < 0) return null
  const sign = direction[axis]!
  try {
    const body = resolveGeometry(def)
    const extreme = sign > 0 ? 'max' : 'min'
    const limit = localBounds(body)[extreme][axis]
    const surfaces = body.map(g => localBounds([g])).filter(b => b[extreme][axis] === limit)
    const area = (b: typeof surfaces[number]) => b.max.reduce((a, n, i) => i === axis ? a : a * (n - b.min[i]!), 1)
    const face = surfaces.sort((a,b) => area(b) - area(a))[0]
    if (!face) return null
    const coordinate = (i: number) => i === axis ? face[extreme][i]! : (face.min[i]! + face.max[i]!) / 2
    return [coordinate(0), coordinate(1), coordinate(2)]
  } catch {
    return null
  }
}

function newPort(domain: 'duct' | 'pipe' | 'electrical', id: string, def: Definition): PartConnector {
  const direction: PartConnector['direction'] = domain === 'duct' ? [1,0,0] : domain === 'pipe' ? [0,1,0] : [0,0,1]
  const base: PartConnector = { id, label: words(id), domain, position: faceCenter(def, direction) ?? [0,0,0], direction, shape: 'none', systemKind: 'power' }
  if (domain === 'electrical') return { ...base, voltage: 120, poles: 1 }
  if (domain === 'pipe') return { ...base, shape: 'round', systemKind: 'domestic_cold_water', diameter: 12.7, endType: 'plumbing_gas.threaded' }
  return { ...base, shape: 'round', systemKind: 'supply_air', diameter: 152.4, endType: 'mechanical.slip' }
}

function Ports({ def, update, index, pick, place, placing, report }: EditorFields & { report: VoltageValidity; place: () => void; placing: boolean }) {
  const list = def.connectors, c = list[index]
  const edit = (patch: Partial<PartConnector>) => {
    if (c) update({ connectors: replace(list, index, { ...c, ...patch }) })
  }
  const surface = c && faceCenter(def,c.direction)
  const systems = c ? routeServiceChoices(c.domain) : []
  const ends = c ? connectorEndTypeTable().forDomain(c.domain) : []
  const electrical = c?.domain === 'electrical'
  const power = electrical && (c?.systemKind === 'power' || c?.systemKind === 'lighting')
  const directions: Record<string, PartConnector['direction']> = {
    '+X': [1,0,0], '−X': [-1,0,0], '+Y': [0,1,0], '−Y': [0,-1,0], '+Z': [0,0,1], '−Z': [0,0,-1],
  }
  const facing = Object.keys(directions).find(key => directions[key]?.join() === c?.direction.join())
  return <>
    <Pager name="Port" items={list.map(conn => conn.label)} index={index} pick={pick} />
    <div className="flex flex-wrap gap-1">
      {(['duct','pipe','electrical'] as const).map(domain =>
        <Button type="button" key={domain} size="sm" variant="outline" className="capitalize" disabled={list.length >= PART_CONNECTOR_LIMIT} onClick={() => {
          update({ connectors: [...list, newPort(domain, nextId(domain + '_',list), def)] })
          pick(list.length)
        }}><Plus />{domain}</Button>)}
      {c && <Button type="button" variant="ghost" size="icon-sm" aria-label="Delete port" disabled={connectorInUse(def, c.id)}
        title={connectorInUse(def, c.id) ? 'Disconnect it from the assembly first' : 'Delete port'} onClick={() => {
        update({ connectors: omit(list,index) })
        pick(Math.max(0,index-1))
      }}><Trash2 /></Button>}
    </div>
    {!c ? <p>Add a connection for a duct, pipe or electrical service.</p> : <>
      <Button type="button" variant={placing ? 'default' : 'outline'} className="w-full" size="sm" aria-pressed={placing} onClick={place}><MousePointer2 />{placing ? 'Cancel placement' : 'Pick a face in 3D'}</Button>
      <FaceOffsets def={def} index={index} update={update} />
      <ConnectionTools connector={c} params={[...def.typeParams,...def.instanceParams]} change={edit} compact />
      <Field name="Port label"><Input className={field} value={c.label} maxLength={80} onChange={e => edit({ label: e.target.value })} /></Field>
      <div className={pair}>
        <Field name="Service"><Select value={c.systemKind} onValueChange={systemKind => {
          edit({
            systemKind,
            ...(!['outside_air','exhaust_air'].includes(systemKind) && { intake: undefined }),
            ...(electrical && systemKind !== 'power' && systemKind !== 'lighting' && { ...clearRatings(c), voltage: undefined, poles: undefined, motorHp: undefined, continuous: undefined, loadClass: undefined, flow: undefined }),
          })
        }}>
          <SelectTrigger size="sm" aria-label="Service" className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {!systems.some(s => s.kind === c.systemKind) && <SelectItem value={c.systemKind}>{words(c.systemKind)}</SelectItem>}
            {systems.map(s => <SelectItem key={s.kind} value={s.kind}>{s.label}</SelectItem>)}
          </SelectContent>
        </Select></Field>
        <Field name="Facing"><Select value={facing ?? NONE} onValueChange={v => { if (v !== NONE) edit({ direction: directions[v], widthAxis: undefined }) }}>
          <SelectTrigger size="sm" aria-label="Facing" className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {!facing && <SelectItem value={NONE}>{c.direction.join(', ')}</SelectItem>}
            {Object.keys(directions).map(key => <SelectItem key={key} value={key}>{faces[key as keyof typeof faces]} ({key})</SelectItem>)}
          </SelectContent>
        </Select></Field>
      </div>
      {surface && facing && !connectorFace(def,index) && <Button type="button" variant="outline" size="sm" onClick={() => edit({ position: surface })}><Scan />Center on {faces[facing as keyof typeof faces]?.toLowerCase()} face</Button>}
      <div className={pair}>
        {!electrical && <Options name="Profile" choices={['round','rect','none'] as const} value={c.shape} change={shape => edit({
          shape, width: shape === 'rect' ? c.width ?? 150 : undefined, height: shape === 'rect' ? c.height ?? 150 : undefined,
          diameter: shape === 'round' ? c.diameter ?? 100 : undefined, widthAxis: undefined,
        })} />}
        {!!ends.length && <Field name="End type"><Select value={c.endType || NONE} onValueChange={v => edit({ endType: v === NONE ? undefined : v })}>
          <SelectTrigger size="sm" aria-label="End type" className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Choose end</SelectItem>
            {ends.map(row => <SelectItem value={row.id} key={row.id}>{row.label}</SelectItem>)}
          </SelectContent>
        </Select></Field>}
        {c.shape === 'round' && <Dimension name="Diameter" value={c.diameter ?? 0} def={def} change={diameter => edit({ diameter })} />}
        {c.shape === 'rect' && <>
          <Dimension name="Width" value={c.width ?? 0} def={def} change={width => edit({ width })} />
          <Dimension name="Height" value={c.height ?? 0} def={def} change={height => edit({ height })} />
        </>}
        {power && <>
          <VoltageField key={c.id} id={'catalog-voltage-' + c.id} connector={c} params={[...def.typeParams, ...def.instanceParams]} onChange={edit} report={report} />
          <Options name="Poles" choices={['','1','2','3']} value={String(c.poles ?? '')} change={v => edit({ poles: v ? Number(v) : undefined })} />
          <LoadClassField id={`catalog-load-${c.id}`} value={c.loadClass} change={loadClass => edit({ loadClass })} />
          <Dimension name="Motor (hp)" value={c.motorHp ?? 0} def={def} change={motorHp => edit({ motorHp: motorHp === 0 ? undefined : motorHp })} />
        </>}
        {(!electrical || power) && <Dimension name={power ? 'Load (VA)' : c.domain === 'duct' ? 'Flow (CFM)' : 'Flow (GPM)'} value={c.flow ?? 0} def={def} change={flow => edit({ flow })} />}
      </div>
      <details className="border-t pt-3"><summary className="cursor-pointer font-semibold">Exact position and routing</summary>
      <div className="mt-3 flex flex-col gap-3">
      <VectorFields name="Position" value={c.position} def={def} change={position => edit({ position })} />
      <div className={pair}>
        <Options name="Flow direction" choices={['','in','out','bidirectional'] as const} value={c.flowDirection ?? ''} change={v => edit({ flowDirection: v || undefined })} />
        <Options name="Network role" choices={['',...CONNECTOR_ROLES] as const} value={c.role ?? ''} change={v => edit({ role: v || undefined })} />
      </div>
      {power && <label className="flex items-center gap-2"><Checkbox checked={c.continuous ?? continuousDefault(c.loadClass)} onCheckedChange={checked => edit({ continuous: checked === true })} />Continuous load</label>}
      <label className="flex items-center gap-2"><Checkbox checked={c.openAsDesigned ?? false} onCheckedChange={checked => edit({ openAsDesigned: checked === true })} />Open by design</label>
      {dimensionHelp}
      </div>
      </details>
    </>}
  </>
}

function inspect(def: Definition) {
  try {
    if (!def.typeName.trim() || !def.familyName.trim()) return { error: 'Enter both the type name and family.' }
    const parsed = partTypeDefinitionSchema.safeParse(def)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!
      return { error: issue.path.join(' · ') + ' — ' + issue.message }
    }
    const issue = partTypeIssues(def)[0]
    if (issue) return { error: issue.message }
    const body = resolveGeometry(def)
    for (const [i,solid] of body.entries()) {
      const dims = solid.kind === 'box' ? solid.size : solid.kind === 'cylinder' ? [solid.radius,solid.height] : solid.kind === 'lying_extrusion' ? [solid.length] : [solid.height]
      if (dims.some(n => !Number.isFinite(n) || n <= 0)) return { error: 'Solid ' + (i+1) + ' needs positive dimensions.' }
    }
    for (const z of def.clearances ?? []) {
      if (!(resolveDim(def, {}, z.depth) > 0)) return { error: z.name + ' needs a positive depth.' }
    }
    const { min, max } = localBounds(body)
    const extent = max.map((x,i) => numberText(x - min[i]!)).join(' × ') + ' mm'
    const problem = partTypeImportReport(def).problems[0]
    return { extent, error: problem?.message, port: problem?.connectorId }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Check dimensions and connection sizes.' }
  }
}

interface Props {
  entry: CatalogEntry
  onClose: () => void
  onSave?: (entry: CatalogEntry) => string | null
  onPlace?: (entry: CatalogEntry) => void
  placementLabel?: string
  placed?: boolean
  onOpenSketch?: (def: Definition, action?: CatalogSketchAction) => string | null
}

export function EditCatalogPart({ entry, onClose, onSave, onPlace, placementLabel, placed, onOpenSketch }: Props) {
  const [initial] = useState<Definition>(() => ({ ...entry.definition, typeName: entry.definition.typeName.slice(0,190) + ' · Copy' }))
  const [drafts,setDrafts] = useState([initial])
  const [step,setStep] = useState(0)
  const def = drafts[step]!
  const [partSource, setPartSource] = useState('')
  const [tab,setTab] = useState<Tab>('Parameters')
  const [solid,setSolid] = useState(0)
  const [port,setPort] = useState(0)
  const [view,setView] = useState<View>('3d')
  const [dragging,setDragging] = useState<string | null>(null)
  const [dimension, setDimension] = useState<Axis | null>(null)
  const [snapMm,setSnapMm] = useState(10)
  const viewport = useRef<ViewCommands>(null)
  const [placing, setPlacing] = useState(false)
  const [profile,setProfile] = useState<number | 'new' | null>(null)
  const profiling = profile != null
  const [discard,setDiscard] = useState(false)
  const [failure,setFailure] = useState<string | null>(null)
  const voltage = useVoltageValidity()
  const check = useMemo(() => inspect(def), [def])
  const solidIndex = Math.max(0, Math.min(solid,def.geometry.length-1))
  const portIndex = Math.max(0, Math.min(port,def.connectors.length-1))
  const pickPort = (id: string) => { setDimension(null); setPort(def.connectors.findIndex(c => c.id === id)); setTab('Ports') }
  const groupEdit = usePartHistory(() => go(Math.max(0,step-1)), () => go(Math.min(drafts.length-1,step+1)), discard || profiling)
  function go(next: number) {
    setPlacing(false)
    setDimension(null)
    setFailure(null)
    setDiscard(false)
    setStep(next)
  }
  function update(patch: Partial<Definition>, replacement?: Definition) {
    const end = groupEdit() && step ? step : step+1
    const history = drafts.slice(Math.max(0,end-80),end)
    setDrafts([...history, replacement ?? { ...def, ...patch }])
    go(history.length)
  }
  function select(kind: 'solid' | 'port', index: number) {
    setPlacing(false)
    setDimension(null)
    if (kind === 'solid') { setSolid(index); setTab('Solids') }
    else { setPort(index); setTab('Ports') }
  }
  function add(id: string, point?: Point, normal?: Point, hit?: Hit, tolerance = 0) {
    if (!check.extent) return
    const position: Point = point ? [numberText(point[0]),numberText(point[1]),numberText(point[2])] : [0,0,0]
    const facing: Point = normal ?? (view === 'front' ? [1,0,0] : view === 'side' ? [0,-1,0] : [0,0,1])
    if (id === 'box' || id === 'cylinder') {
      if (def.geometry.length >= 64) return
      const { min,max } = localBounds(resolveGeometry(def))
      const size = Math.max(10, Math.min(100, Math.round(Math.max(...max.map((n,i) => n-min[i]!))/4)))
      if (!point) position[2] = max[2] + size/2
      // Put a dropped shape on the visible surface so it stays visible and selectable.
      if (point) facing.forEach((n,i) => { position[i] = numberText(position[i]! + n*size/2) })
      const shape: PartPrimitive = id === 'box'
        ? { kind: 'box', center: position, size: [size,size,size] }
        : { kind: 'cylinder', axis: 'z', center: position, radius: size/2, height: size }
      update({ geometry: [...def.geometry,shape] })
      select('solid',def.geometry.length)
    } else if (id === 'duct' || id === 'pipe' || id === 'electrical') {
      if (def.connectors.length >= PART_CONNECTOR_LIMIT) return
      const c = newPort(id, nextId(id + '_',def.connectors),def)
      if (hit) {
        const snapped = placeOnSurface(def,c,hit,tolerance ? snapMm : 0,tolerance)
        if (!snapped) return
        Object.assign(c,snapped.connector)
      } else if (point) {
        c.position = position
        c.direction = facing
      }
      update({ connectors: [...def.connectors, c] })
      select('port',def.connectors.length)
    }
  }
  function save(place = false) {
    if (!onSave || check.error || voltage.error) return
    const copy = { typeId: newId('part-type'), definition: partTypeDefinitionSchema.parse(def), inModel: false, categoryLabel: PART_CATEGORY_LABELS[def.category] }
    const error = onSave(copy)
    setFailure(error)
    if (place && !error) onPlace?.({ ...copy, inModel: true })
  }
  return (
    <section className="flex h-full min-h-0 flex-1 flex-col bg-background text-xs" aria-label="Edit catalog part" onKeyDown={e => {
      e.stopPropagation()
      if (!localShortcut(e)) return
      if (e.key === 'Escape') {
        if (placing) setPlacing(false)
        else if (profiling) setProfile(null)
        else if (dimension != null) setDimension(null)
        else if (discard) setDiscard(false)
        else if (def !== initial) setDiscard(true)
        else onClose()
      }
    }}>
      <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <Button type="button" variant="ghost" size="sm" aria-label={profiling ? 'Back to part' : placed ? 'Back to drawing' : 'Back to library'} onClick={() => profiling ? setProfile(null) : def !== initial ? setDiscard(true) : onClose()}><ArrowLeft /><span className="hidden md:inline">{profiling ? 'Part' : placed ? 'Drawing' : 'Library'}</span></Button>
        <div className="min-w-0 flex-1 truncate border-l pl-3 text-sm font-semibold">{def.typeName}</div>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Undo edit" title="Undo part edit (⌘Z / Ctrl+Z)" disabled={profiling || !step} onClick={() => go(step-1)}><Undo2 /></Button>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Redo edit" title="Redo part edit (⇧⌘Z / Ctrl+Shift+Z)" disabled={profiling || step >= drafts.length-1} onClick={() => go(step+1)}><Redo2 /></Button>
        <Button type="button" className="max-sm:px-2" variant={onPlace ? 'outline' : 'default'} disabled={!onSave || profiling || !!check.error || !!voltage.error} onClick={() => save()}><Save />{placed ? 'Apply to this part' : 'Save copy'}</Button>
        {onPlace && <Button type="button" disabled={!onSave || profiling || !!check.error || !!voltage.error} onClick={() => save(true)} title={placementLabel ? 'Save and place in ' + placementLabel : undefined}><MousePointer2 />Save &amp; place</Button>}
      </header>
      {!onSave && <p role="status" className="px-3 py-1">Read-only. Your copy is still open, but saving and placement are unavailable.</p>}
      {discard && <div className="flex flex-wrap items-center justify-end gap-2 border-b bg-muted px-3 py-2">
        <strong className="mr-auto">Discard your changes?</strong>
        <Button type="button" variant="outline" size="sm" onClick={() => setDiscard(false)}>Keep editing</Button>
        <Button type="button" variant="destructive" size="sm" onClick={onClose}>Discard copy</Button>
      </div>}
      {profiling ? <div className="flex min-h-0 flex-1 flex-col">
        <ProfileTool index={typeof profile === 'number' ? profile : undefined} def={def} snapMm={snapMm} onClose={() => setProfile(null)} onAdd={shape => {
          const i = typeof profile === 'number' ? profile : def.geometry.length
          const geometry = def.geometry.slice()
          geometry[i] = shape
          update({geometry})
          select('solid',i)
          setView('3d')
          setProfile(null)
        }} />
        <div className="flex shrink-0 items-center gap-3 border-t px-3 py-1"><PartSnap unit="mm" value={snapMm} change={setSnapMm} />Hold Alt to draw freely.</div>
      </div> : <div className="grid min-h-0 flex-1 grid-rows-[minmax(240px,48%)_minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_clamp(340px,29%,390px)] md:grid-rows-1">
        <div className="flex min-h-0 min-w-0 flex-col bg-(--mutiny-panel)">
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b bg-background px-2 py-1.5">
            <span className="hidden items-center gap-1 px-2 text-muted-foreground xl:flex"><GripVertical className="size-3.5" />Drag or click</span>
            <Button type="button" variant="outline" size="sm" className="gap-1.5 px-2 text-xs" disabled={!check.extent || def.geometry.length >= 64}
              onClick={() => { setPlacing(false); setDimension(null); setDiscard(false); setProfile('new') }} title="Draw a profile or pick a shape and give it height"><PenLine />Extrude</Button>
            {onOpenSketch && <>
              <Button type="button" variant="ghost" size="sm" disabled={!!check.error} className="gap-1.5 px-2 text-xs" title="Sketch a through cut in a new modeled copy" onClick={() => setFailure(onOpenSketch(def,'cut'))}><Scissors />Cut</Button>
              <Button type="button" variant="ghost" size="sm" disabled={!!check.error} className="gap-1.5 px-2 text-xs" title="Spin a profile around an axis in a new modeled copy" onClick={() => setFailure(onOpenSketch(def,'revolve'))}><Rotate3D />Revolve</Button>
            </>}
            {onOpenSketch && <MoreShapes disabled={!!check.error} onChoose={action => setFailure(onOpenSketch(def,action))} />}
            {tools.map(({id,label,icon:Icon},i) => {
              const full = i < 2 ? def.geometry.length >= 64 : def.connectors.length >= PART_CONNECTOR_LIMIT
              return <Button type="button" size="sm" variant="ghost" key={id} data-testid={'add-' + id}
                draggable={!!check.extent && !full} disabled={full || !check.extent} onClick={() => add(id)}
                title={full ? 'No more space for this component' : 'Drag onto the part or click to add ' + label.toLowerCase()}
                className={'cursor-grab gap-1.5 px-2 text-xs active:cursor-grabbing ' + (i === 2 ? 'ml-1 border-l pl-3' : '')}
                onDragStart={e => {
                  e.dataTransfer.setData('text/plain', 'part:' + id)
                  e.dataTransfer.effectAllowed = 'copy'
                  setDragging(label)
                }} onDragEnd={() => setDragging(null)}>
                <Icon />{label}
              </Button>
            })}
            {onOpenSketch && <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={!!check.error}
              title="Continue in a new project copy to draw profiles, extrude, cut voids or revolve."
              onClick={() => setFailure(onOpenSketch(def))}><PenLine />Sketch &amp; cut</Button>}
          </div>
          <div className="flex shrink-0 items-center gap-2 overflow-x-auto px-3 pt-3">
            <div className="flex rounded-lg border bg-background p-0.5 shadow-sm" role="group" aria-label="View part">
              {(Object.keys(views) as View[]).map(key => <Button type="button" variant="ghost" key={key} size="sm" aria-pressed={view === key}
                className="h-7 px-2 text-xs aria-pressed:bg-(--mutiny-accent-subtle) aria-pressed:font-semibold" onClick={() => { setPlacing(false); setDimension(null); setView(key) }}>{views[key]}</Button>)}
            </div>
            <PartSnap unit="mm" value={snapMm} change={setSnapMm} />
            <span className="ml-auto hidden min-w-0 truncate text-muted-foreground tabular-nums lg:inline">{check.extent}</span>
            {view === '3d' && check.extent && <div className="flex gap-0.5">
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Rotate left" title="Rotate left" onClick={() => viewport.current?.rotate(-1)}><RotateCcw /></Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Rotate right" title="Rotate right" onClick={() => viewport.current?.rotate(1)}><RotateCw /></Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="View opposite side" title="View opposite side" onClick={() => viewport.current?.flip()}><FlipVertical2 /></Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom out" title="Zoom out" onClick={() => viewport.current?.zoom(1.3)}><ZoomOut /></Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom in" title="Zoom in" onClick={() => viewport.current?.zoom(1/1.3)}><ZoomIn /></Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Fit part" title="Fit part" onClick={() => viewport.current?.fit()}><Maximize2 /></Button>
            </div>}
          </div>
          <div className={'relative m-2 flex min-h-0 flex-1 items-center justify-center rounded-lg [container-type:size] ' + (dragging ? 'ring-2 ring-inset ring-(--mutiny-selection)' : '')}
            onDragOver={e => { if (dragging) e.preventDefault() }}
            onDrop={e => { if (dragging && !e.defaultPrevented) { e.preventDefault(); add(e.dataTransfer.getData('text/plain').slice(5)) } }}>
            {!check.extent ? <PartPreview large definition={initial} className="aspect-[1.5] w-[min(90%,132cqh)]" />
              : view === '3d' ? <CatalogViewport ref={viewport} def={def} select={select} placing={placing} clear={() => { setPlacing(false); setTab('Parameters') }}
                snapMm={snapMm} update={update} add={add} onDimension={setDimension}
                solid={tab === 'Solids' ? solidIndex : undefined} port={tab === 'Ports' ? portIndex : undefined} />
              : <PartElevation def={def} view={view} selection={tab === 'Solids' ? { kind: 'solid', index: solidIndex } : tab === 'Ports' ? { kind: 'port', index: portIndex } : null}
                onDimension={setDimension} snapMm={snapMm} onSelect={select} onAdd={add} update={update} />}
            {dimension != null && tab === 'Solids' && check.extent && <CatalogSize key={solidIndex+'-'+dimension} index={solidIndex} def={def} open={setDimension} update={update} axis={dimension} step={snapMm || 1} />}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 px-3 pb-3 text-center text-muted-foreground">
            {!check.extent ? 'Showing original until dimensions are valid.' : dragging ? 'Drop ' + dragging.toLowerCase() + ' onto the part.' : tab === 'Solids' ?
              <><SizeButtons index={solidIndex} def={def} open={setDimension} />{view === '3d' && <span><Button type="button" variant="outline" size="sm" className="mr-2" onClick={() => viewport.current?.fit(solidIndex)}>Focus shape</Button>Drag face to move · Drag handle to resize · Drag background to orbit</span>}</> :
              view === '3d' ? 'Drag to orbit · Shift-drag to pan · Scroll to zoom · Drag a connection onto a face' : tab === 'Ports' ? 'Drag a connection or click its edge measurements to enter distances.' : 'Select a shape to edit its dimensions. Drag to move.'}
          </div>
        </div>
        <div className="flex min-h-0 flex-col border-t md:border-t-0 md:border-l">
          <nav className="flex flex-wrap shrink-0 justify-between gap-1 overflow-x-auto border-b px-3">
            {tabs.map(t => <Button key={t} type="button" variant="ghost" size="sm" aria-pressed={tab === t} onClick={() => { setPlacing(false); setDimension(null); setTab(t) }} className="h-auto rounded-none border-b-2 border-transparent px-1 py-3 text-xs font-medium text-muted-foreground hover:bg-transparent aria-pressed:border-(--mutiny-selection) aria-pressed:text-foreground">{tabLabel[t]}</Button>)}
          </nav>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4" key={tab + ':' + (tab === 'Ports' ? portIndex : tab === 'Solids' ? solidIndex : '')}>
            <datalist id="part-dimension-names">{[...def.typeParams,...def.instanceParams].filter(p => ['length','number','angle'].includes(p.kind)).map(p => <option key={p.name} value={p.name}>{p.label}</option>)}</datalist>
            {tab === 'Parameters' && <>
              <Parameters def={def} update={update} />
              {!!def.connectors.length && <div className="flex flex-col gap-1 border-t pt-3">
                <h3 className="mb-2 font-semibold">Connections · {def.connectors.length}</h3>
                {def.connectors.map((c,i) => <Button type="button" variant="outline" key={c.id} onClick={() => select('port',i)}
                  className="h-auto w-full justify-start gap-2 px-2 py-2 text-left text-xs font-normal">
                  {c.domain === 'electrical' ? <Zap className="text-warning-500" /> : c.domain === 'pipe' ? <Droplets className="text-info-500" /> : <Wind className="text-success-600" />}
                  <span className="flex-1 truncate">{c.label}</span><span className="truncate capitalize text-muted-foreground">{words(c.systemKind)}</span><ChevronRight />
                </Button>)}
              </div>}
            </>}
            {tab === 'Solids' && <Solids def={def} editOutline={check.extent ? () => { setDimension(null); setProfile(solidIndex) } : undefined} update={update} index={solidIndex} pick={n => select('solid',n)} />}
            {tab === 'Ports' && <Ports report={voltage.report} def={def} update={update} index={portIndex} pick={n => select('port',n)} placing={placing} place={() => { setView('3d'); setPlacing(!placing) }} />}
            {tab === 'Script' && <ScriptTools original={partSource} remember={setPartSource} def={def} change={next => { update({}, next); setTab('Parameters') }} />}
            {tab === 'Assembly' && <AssemblyTools def={def} canEdit change={next => update({}, next)} />}
            {tab === 'Access' && <ClearancesPanel def={def} unit="mm" canEdit change={clearances => update({ clearances })} />}
          </div>
          <div className="max-h-32 shrink-0 overflow-y-auto border-t px-4 py-3 leading-relaxed text-muted-foreground">
            {check.error || failure ? <div role="alert" className="text-destructive">{check.error || failure}
              {check.port && <Button type="button" variant="link" size="xs" className="ml-2 h-auto p-0 text-xs text-destructive underline" onClick={() => pickPort(check.port!)}>Inspect port</Button>}
            </div> : placed ? 'Creates a new project type for this placement only. Other parts stay unchanged.' : placementLabel ? <>Save a project copy and place it in <strong>{placementLabel}</strong>. The original stays unchanged.</> : 'Save a project copy. The original stays unchanged.'}
          </div>
        </div>
      </div>}
    </section>
  )
}
