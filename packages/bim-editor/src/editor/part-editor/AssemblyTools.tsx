'use client'

import { useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from 'lucide-react'
import {
  orderedPartSections, PART_SECTION_LINK_KINDS, PART_SECTION_PORT_DIRECTIONS,
  type PartGraphEndpoint, type PartSection, type PartSectionLink, type PartTypeDefinition,
} from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Input } from '../../ui/input'
import { Entry, namedId, PickField, Point, ValueList } from './AssemblyFields'
import { Performance } from './AssemblyPerformance'
import { AssemblyPreview } from './AssemblyPreview'
import { Diagram, VisualAsset } from './AssemblyDiagram'

type Props = { def: PartTypeDefinition; change: (next: PartTypeDefinition) => void }
const pages = ['Components', 'Internal links', 'Performance', 'Diagram', '3D asset'] as const

export function AssemblyTools({ def, change, canEdit }: Props & { canEdit: boolean }) {
  const [page, setPage] = useState<typeof pages[number]>('Components')
  const [selected, select] = useState('')
  const [scope, setScope] = useState('')
  const sections = orderedPartSections(def.sections)
  const component = sections.find(s => s.id === scope)
  const update = (patch: Partial<PartTypeDefinition>) => { if (canEdit) change({ ...def, ...patch }) }
  const editComponent = (section: PartSection, patch: Partial<PartSection>) =>
    update({ sections: def.sections?.map(s => s.id === section.id ? { ...s, ...patch } : s) })
  return <div className="flex flex-col gap-3 text-xs">
    <PickField label="Assembly" options={pages} value={page} change={setPage} />
    {(page === 'Performance' || page === 'Diagram') && !!sections.length &&
      <PickField label="Apply to" value={component?.id ?? ''} change={v => setScope(v)}
        options={['', ...sections.map(s => s.id)]}
        names={Object.fromEntries([['', 'Whole part'], ...sections.map(s => [s.id, s.name] as const)])} />}
    {(page === 'Components' || page === 'Diagram' || page === 'Internal links') && <AssemblyPreview def={def}
      selected={page === 'Components' ? (sections.find(s => s.id === selected) ?? sections[0])?.id : component?.id}
      choose={page === 'Components' ? select : page === 'Diagram' ? setScope : undefined} />}
    <fieldset className="flex min-w-0 flex-col gap-3" disabled={!canEdit}>
      {page === 'Components' && <Components def={def} change={change} selected={selected} select={select}/>}
      {page === 'Internal links' && <Links def={def} change={change}/>}
      {page === 'Performance' && <Performance key={component?.id ?? ''} owner={component ?? def}
        change={patch => component ? editComponent(component, patch) : update(patch)}/>}
      {page === 'Diagram' && <Diagram key={component?.id ?? ''} def={def} section={component}
        setPart={schematic => update({ schematic })}
        setSection={schematic => component && editComponent(component, { schematic })}/>}
      {page === '3D asset' && <VisualAsset key={JSON.stringify(def.visualAsset)} asset={def.visualAsset} save={visualAsset => update({ visualAsset })}/>}
    </fieldset>
  </div>
}

function Components({ def, change, selected, select }: Props & { selected: string; select: (id: string) => void }) {
  const [name, setName] = useState('')
  const [drag, setDrag] = useState('')
  const sections = orderedPartSections(def.sections)
  const active = sections.find(s => s.id === selected) ?? sections[0]
  const save = (next: PartSection[]) => change({ ...def, sections: next.length ? next : undefined })
  const move = (from: number, to: number) => {
    if (from === to || !sections[from] || !sections[to]) return
    const next = [...sections]
    next.splice(from, 1)
    next.splice(to, 0, sections[from])
    save(next.map((s, order) => ({ ...s, order })))
  }
  function add() {
    const id = namedId(name, sections)
    const order = sections.length ? (sections.at(-1)?.order ?? sections.length - 1) + 1 : 0
    const next = [...sections, { id, name: name.trim(), role: 'component', order }]
    save(order > 1000 ? next.map((s, order) => ({ ...s, order })) : next)
    setName('')
    select(id)
  }
  const linked = (id: string, port?: string) => def.sectionLinks?.some(l => [l.from, l.to].some(
    e => e.kind === 'section' && e.sectionId === id && (!port || e.portId === port)))
  return <>
    <p className="text-muted-foreground">List the components inside this part for takeoffs and diagrams. Drag to reorder them. Use Internal links to connect them.</p>
    <div className="flex flex-col gap-1">
      {sections.map((s, i) => <div key={s.id} className="flex min-w-0 items-center gap-1 rounded-md border p-1"
        onDragOver={e => { if (drag) e.preventDefault() }}
        onDrop={e => { if (drag) { e.preventDefault(); move(sections.findIndex(v => v.id === drag), i); setDrag('') } }}>
        <Button type="button" draggable onDragStart={e => { e.dataTransfer.setData('text/plain', s.name); setDrag(s.id) }} onDragEnd={() => setDrag('')}
          className="min-w-0 flex-1 justify-start" variant={s.id === active?.id ? 'secondary' : 'ghost'} aria-pressed={s.id === active?.id}
          size="sm" onClick={() => select(s.id)}><GripVertical className="cursor-grab"/><span className="truncate">{s.name}</span> × {s.quantity ?? 1}</Button>
        <Button type="button" variant="ghost" size="xs" aria-label={'Move ' + s.name + ' up'} disabled={!i} onClick={() => move(i, i - 1)}><ArrowUp/></Button>
        <Button type="button" variant="ghost" size="xs" aria-label={'Move ' + s.name + ' down'} disabled={i === sections.length - 1} onClick={() => move(i, i + 1)}><ArrowDown/></Button>
      </div>)}
    </div>
    <div className="flex gap-1">
      <Input aria-label="New component name" value={name} maxLength={120} placeholder="Filter, pump, fan…" onChange={e => setName(e.target.value)} />
      <Button type="button" variant="outline" size="sm" disabled={!name.trim() || sections.length >= 64} onClick={add}><Plus/>Add component</Button>
    </div>
    {active && <ComponentFields key={active.id} def={def} section={active} linked={port => !!linked(active.id, port)}
      remove={() => save(sections.filter(s => s !== active))}
      update={patch => save((def.sections ?? []).map(s => s.id === active.id ? { ...s, ...patch } : s))} />}
  </>
}

function ComponentFields({ def, section: s, linked, remove, update }: {
  def: PartTypeDefinition; section: PartSection; linked: (port?: string) => boolean; remove: () => void; update: (patch: Partial<PartSection>) => void
}) {
  const ports = s.ports ?? []
  const ids = s.connectorIds ?? []
  return <div className="flex flex-col gap-3 border-t pt-3">
    <Entry label="Component name" value={s.name} required save={name => update({ name })}/>
    <div className="grid grid-cols-2 gap-2">
      <Entry label="Role" value={s.role} required max={64} save={role => update({ role })}/>
      <Entry label="Quantity" value={s.quantity ?? 1} required numeric={[1, 1000, 'integer']} save={v => update({ quantity: Number(v) })}/>
      <Entry label="Classification" value={s.classification} max={80} save={v => update({ classification: v || undefined })}/>
      <Entry label="Library part ID" value={s.partTypeId} save={v => update({ partTypeId: v || undefined })}/>
    </div>
    {!!def.connectors.length && <details>
      <summary className="cursor-pointer py-1 font-medium">External connections · {ids.length}</summary>
      <div className="mt-1 flex flex-col gap-1">
        {def.connectors.map(c => <label key={c.id} className="flex items-center gap-1">
          <Checkbox checked={ids.includes(c.id)} disabled={!ids.includes(c.id) && ids.length >= 16}
            onCheckedChange={v => update({ connectorIds: v === true ? [...ids, c.id] : ids.filter(id => id !== c.id) })}/>
          {c.label}
        </label>)}
      </div>
    </details>}
    <ValueList values={s.params} change={params => update({ params })}/>
    <div className="flex flex-col gap-2 border-t pt-2">
      <h4 className="font-medium">Internal ports · {ports.length}</h4>
      {ports.map((p, i) => {
        const patch = (fields: Partial<typeof p>) => update({ ports: ports.map(q => p.id === q.id ? { ...p, ...fields } : q) })
        return <div key={p.id} className="flex flex-col gap-2 rounded-lg border p-2">
          <div className="grid grid-cols-2 gap-2">
            <Entry label="Port label" value={p.label ?? p.id} max={24} save={v => patch({ label: v || undefined })}/>
            <PickField label="Direction" value={p.direction} options={PART_SECTION_PORT_DIRECTIONS} change={direction => patch({ direction })}/>
          </div>
          <Entry label="Stream" value={p.stream} max={40} save={v => patch({ stream: v || undefined })}/>
          <label className="flex items-center gap-1"><Checkbox checked={!!p.at} onCheckedChange={v => patch({ at: v === true ? [0,0] : undefined })}/>Set diagram anchor</label>
          {p.at && <Point label="Anchor" value={p.at} change={at => patch({ at })}/>}
          {linked(p.id) ? <p className="text-muted-foreground">Disconnect this port in Internal links before removing it.</p>
            : <Button type="button" variant="ghost" size="xs" onClick={() => update({ ports: ports.filter((_, n) => n !== i) })}>Remove port</Button>}
        </div>
      })}
      <Button type="button" variant="outline" size="sm" disabled={ports.length >= 16} onClick={() => update({ ports: [...ports,
        { id: namedId('port', ports), direction: 'bidirectional', label: 'Port ' + (ports.length + 1) }] })}><Plus/>Add internal port</Button>
    </div>
    {linked() ? <p className="text-muted-foreground">Disconnect this component in Internal links before removing it.</p>
      : <Button type="button" size="sm" variant="ghost" onClick={remove}>Remove component</Button>}
  </div>
}

function Links({ def, change }: Props) {
  const endpoints: { name: string; value: PartGraphEndpoint }[] = def.connectors.map(c => ({ name: 'External · ' + c.label, value: { kind: 'connector', connectorId: c.id } }))
  for (const s of orderedPartSections(def.sections)) {
    endpoints.push({ name: s.name, value: { kind: 'section', sectionId: s.id } })
    for (const p of s.ports ?? []) endpoints.push({ name: s.name + ' · ' + (p.label ?? p.id), value: { kind: 'section', sectionId: s.id, portId: p.id } })
  }
  const links = def.sectionLinks ?? []
  const [editing, setEditing] = useState<PartSectionLink>()
  const [adding, setAdding] = useState(false)
  const save = (next: PartSectionLink[]) => {
    change({ ...def, sectionLinks: next.length ? next : undefined })
    setEditing(undefined)
  }
  const index = (v: PartGraphEndpoint) => String(endpoints.findIndex(({value: ep}) => ep.kind === 'connector'
    ? v.kind === 'connector' && ep.connectorId === v.connectorId
    : v.kind === 'section' && ep.sectionId === v.sectionId && ep.portId === v.portId))
  const names = Object.fromEntries(endpoints.map((e, i) => [String(i), e.name]))
  const start = endpoints[0]?.value
  const end = endpoints[1]?.value
  return <>
    <p className="text-muted-foreground">Choose how flow, power or controls travel between components and external connections.</p>
    {links.map(link => <div key={link.id} className="flex items-center rounded-md border p-1">
      <Button type="button" variant="ghost" className="h-auto min-w-0 flex-1 flex-col items-start justify-start whitespace-normal break-words p-1 text-left font-normal hover:underline" onClick={() => { setAdding(false); setEditing(link) }}>
        {names[index(link.from)] ?? 'Missing'} → {names[index(link.to)] ?? 'Missing'}
        <span className="block text-muted-foreground">{[link.label, link.kind ?? 'flow', link.stream].filter(Boolean).join(' · ')}</span>
      </Button>
      <Button type="button" variant="ghost" size="sm" aria-label={'Remove link ' + link.id} onClick={() => save(links.filter(l => l !== link))}><X/></Button>
    </div>)}
    {editing ? <div className="flex flex-col gap-2 rounded-md border p-2">
      {(['from', 'to'] as const).map(side => <PickField key={side} label={side === 'from' ? 'From' : 'To'} value={index(editing[side])}
        names={{ ...names, '-1': 'Choose a connection' }} options={index(editing[side]) === '-1' ? ['-1', ...Object.keys(names)] : Object.keys(names)}
        change={v => { const endpoint = endpoints[Number(v)]; if (endpoint) setEditing({ ...editing, [side]: endpoint.value }) }}/>)}
      <PickField label="Link type" value={editing.kind ?? 'flow'} options={PART_SECTION_LINK_KINDS} change={kind => setEditing({ ...editing, kind })}/>
      <label className="block">Link name<Input value={editing.label ?? ''} maxLength={48} onChange={e => setEditing({ ...editing, label: e.target.value })}/></label>
      <label className="block">Stream<Input value={editing.stream ?? ''} maxLength={40} onChange={e => setEditing({ ...editing, stream: e.target.value })}/></label>
      <div className="flex gap-1"><Button type="button" size="sm" disabled={index(editing.from) === index(editing.to) || index(editing.from) === '-1' || index(editing.to) === '-1'
        || adding === links.some(l => l.id === editing.id)} onClick={() => {
          const next = { ...editing, label: editing.label?.trim() || undefined, stream: editing.stream?.trim() || undefined }
          save(adding ? [...links, next] : links.map(l => l.id === next.id ? next : l))
        }}>Save link</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(undefined)}>Cancel</Button></div>
    </div> : start && end ? <Button type="button" size="sm" variant="outline" disabled={links.length >= 128}
      onClick={() => { setAdding(true); setEditing({ id: namedId('link', links), from: start, to: end }) }}><Plus/>Add link</Button>
      : <p>Add at least two components or connections first.</p>}
  </>
}
