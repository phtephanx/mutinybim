'use client'

import { useEffect, useImperativeHandle, useMemo, useReducer, useRef, useState, type ReactNode, type Ref } from 'react'
import { explicitGroupMemberIds, organizationOf, partGroupName, type ModelState } from '@permitzip/bim-kernel'
import { listeningMap, roomResponse, exchangeTreatment, reflectionPaths, treatmentTakeoff, TREATMENT_GROUP } from '@permitzip/bim-pack-architecture'
import { measure, measureIn, type Measure } from '@permitzip/bim-units'
import { Alert, AlertDescription, Button, Label, NativeSelect } from '@permitzip/bim-ui'
import { ArrowLeftRight, X } from 'lucide-react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../../ui/alert-dialog'
import { RoomResponse } from './RoomResponse'
import type { WorkflowServices } from '../contributions/types'

type Viewer = NonNullable<WorkflowServices['view3d']>
type Paths = Extract<ReturnType<typeof reflectionPaths>, { status: 'Geometry only' }>
type Props = { model: ModelState; viewer: Viewer; services: Pick<WorkflowServices, 'submit' | 'editBlocked'>; close: () => void }
const metres = (x: Measure) => measureIn(x, 'm').toFixed(3) + ' m'

type StudyGroup = { id: string; name: string; seats: string[]; panels: string[] }

// The shared membership index follows local and remote revisions. Only classify the requested group.
function studyGroup(model: ModelState, id: string): StudyGroup | null {
  const name = organizationOf(model).groupById.get(id)?.entry.name
  if (!name) return null
  const seats: string[] = [], panels: string[] = []
  for (const member of explicitGroupMemberIds(model.elements, id)) {
    const p = model.elements[member]
    if (p?.kind !== 'part' || p.planned) continue
    const type = model.elements[p.typeId]
    if (type?.kind !== 'part_type') continue
    if (partGroupName(type.definition) === TREATMENT_GROUP) panels.push(p.id)
    else if (!p.host && !p.planeId) seats.push(p.id)
  }
  return seats.length >= 2 && panels.length ? { id, name, seats, panels } : null
}

// Capture study IDs once at open. A moved or deleted member cannot silently become a different seat.
function scopes(model: ModelState) {
  return organizationOf(model).groups.map(({ id }) => studyGroup(model, id)).filter((g) => g !== null)
}

function sameMembers(original: string[], live: string[]) {
  const expected = new Set(original)
  return live.length === expected.size && live.every((id) => expected.has(id))
}

function mark(model: ModelState, id: string) {
  const el = model.elements[id]
  return el?.kind === 'part' ? el.mark || id : id
}

function Rays({ paths, viewer, from, to }: { paths: Paths; viewer: Viewer; from: string; to: string }) {
  const [, repaint] = useReducer((n: number) => n + 1, 0)
  useEffect(() => viewer.onProjectionChange(repaint), [viewer])
  const project = (q: Paths['speakerMm']) => viewer.canvasPointOf(q.x, q.y, q.z)
  const a = project(paths.speakerMm), b = project(paths.listenerMm)
  if (!a || !b) return null
  function node(p: { x: number; y: number }, text: string, fill: string) {
    return <g transform={`translate(${p.x},${p.y})`}>
      <circle r={6} className={fill + ' stroke-background'} strokeWidth={2} />
      <text y={-13} textAnchor="middle" paintOrder="stroke" strokeWidth={4} className="fill-foreground stroke-background text-xs font-semibold">{text}</text>
    </g>
  }
  function ray(points: string, color: string, dashed: boolean) {
    return <g fill="none" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={dashed ? '9 6' : undefined}>
      <polyline points={points} className="stroke-background" strokeWidth={5} />
      <polyline points={points} className={color} strokeWidth={3} />
    </g>
  }
  return <svg className="pointer-events-none absolute inset-0 size-full overflow-hidden" data-testid="reflection-rays" aria-hidden>
    {paths.reflections.map((r) => {
      const p = project(r.hitMm)
      if (!p || r.blockedBy.length) return null
      const soft = r.role === 'absorber'
      return <g key={r.panelId} data-panel={r.panelId} data-role={r.role}>
        {ray(`${a.x},${a.y} ${p.x},${p.y} ${b.x},${b.y}`, soft ? 'stroke-info-500' : 'stroke-warning-500', soft)}
        {node(p, (r.mark || r.panelId) + ' · ' + r.role, soft ? 'fill-info-500' : 'fill-warning-500')}
      </g>
    })}
    {!paths.direct.blockedBy.length && ray(`${a.x},${a.y} ${b.x},${b.y}`, 'stroke-success-500', false)}
    {node(a, from + ' · Talk', 'fill-success-500')}
    {node(b, to + ' · Listen', 'fill-success-500')}
  </svg>
}

function Study({ model, viewer, services, group, frame, onSessionChange }: Props & { onSessionChange: (hasData: boolean) => void; frame: (children: ReactNode) => ReactNode; group: StudyGroup }) {
  const [ids] = useState(() => {
    const order = (a: string, b: string) => mark(model, a).localeCompare(mark(model, b))
    const seats = [...group.seats].sort(order)
    const panels = [...group.panels].sort(order)
    const speaker = seats[0], listener = seats[Math.ceil(seats.length / 2)], firstPanel = panels[0]
    // studyGroup admits only groups with two seats and a panel.
    if (speaker === undefined || listener === undefined || firstPanel === undefined) throw new Error('Incomplete study group.')
    return { seats, panels, speaker, listener, firstPanel }
  })
  const [from, setFrom] = useState(ids.speaker)
  const [to, setTo] = useState(ids.listener)
  const [pair, setPair] = useState<string[] | null>(null)
  const [reference, setReference] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [listen, setListen] = useState<boolean | null>(null)
  const study = useMemo(() => ({
    speakerId: from, listenerId: to, height: measure('length', 1200, 'mm'), panelIds: ids.panels,
  }), [ids, from, to])
  const paths = useMemo(() => {
    const live = studyGroup(model, group.id)
    if (!live || !sameMembers(ids.seats, live.seats) || !sameMembers(ids.panels, live.panels)) {
      return { status: 'Not proven' as const, reason: 'Group membership changed. Restore the group or reopen Reflection paths.' }
    }
    return reflectionPaths(model, study)
  }, [model, study, group.id, ids])
  const valid = paths.status === 'Geometry only'
  const map = useMemo(() => listen && valid ? listeningMap(model, {
    seatIds: ids.seats, panelIds: ids.panels, height: measure('length', 1200, 'mm'),
  }) : null, [model, ids, listen, valid])
  const response = useMemo(() => {
    if (paths.status === 'Not proven') return paths
    return listen === null ? null : roomResponse(model, study)
  }, [model, study, paths, listen])
  const choose = (label: string, options: string[], value: string, set: (id: string) => void, except?: string) => (
    <Label className="flex min-w-0 flex-col items-stretch gap-1 text-xs">{label}
      <NativeSelect aria-label={label} value={value} onChange={(e) => { set(e.target.value); setError('') }}>
        {options.map((id) => <option key={id} value={id} disabled={except === id}>{mark(model, id)}</option>)}
      </NativeSelect>
    </Label>
  )
  const seats = <div className="grid grid-cols-2 gap-2">
    {choose('Speaker', ids.seats, from, setFrom, to)}
    {choose('Listener', ids.seats, to, setTo, from)}
  </div>
  // Keep the player mounted through transient refusals. It owns session-only pins and recordings.
  const renderStudy = (controls?: ReactNode) => <>
    {valid && <Rays paths={paths} viewer={viewer} from={mark(model, from)} to={mark(model, to)} />}
    {frame(<>
      {seats}
      <p className="text-muted-foreground">Assumed height 1,200 mm above each seat origin</p>
      {valid && <Button size="sm" variant="outline" aria-expanded={!!listen} onClick={() => setListen(!listen)}>{listen ? 'Back to lengths' : 'Room response'}</Button>}
      {response && <RoomResponse onSessionChange={onSessionChange}
        seatMap={map && { map, seats: ids.seats.map((id) => ({ id, label: mark(model, id) })),
          select: (a, b) => { setFrom(a); setTo(b); setError('') } }}
        result={response} revision={model.revision} active={!!listen} />}
      {controls}
    </>)}
  </>
  if (!valid) return renderStudy()
  const stock = treatmentTakeoff(model.elements, ids.panels)
  const order = JSON.stringify(stock.cuts.sort((a, b) => a.typeId.localeCompare(b.typeId)))
  const hits = paths.reflections.filter((r) => !r.blockedBy.length)
  const first = pair?.[0] ?? hits[0]?.panelId ?? ids.firstPanel
  const next = ids.panels.indexOf(first) + 1
  const second = pair?.[1] ?? [...ids.panels.slice(next), ...ids.panels.slice(0, next)].find((id) => {
    const a = model.elements[first], b = model.elements[id]
    return a?.kind === 'part' && b?.kind === 'part' && a.typeId !== b.typeId && a.host?.kind === b.host?.kind
  }) ?? ids.panels[next] ?? ids.firstPanel
  const swap = () => {
    try {
      const commands = exchangeTreatment(model, first, second)
      const label = 'Exchange ' + mark(model, first) + ' and ' + mark(model, second)
      const refusal = services.submit({ type: 'batch_edits', label, commands }, label)
      setError(refusal ?? '')
      if (!refusal) {
        setPair([first, second])
        setReference(order)
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Check both mounts.') }
  }
  return renderStudy(<>
    {!listen && <div className="space-y-2 border-y py-2" aria-live="polite">
      <div className="flex justify-between font-medium"><span>Direct</span><span>{paths.direct.blockedBy.length ? 'Panel in path' : metres(paths.direct.length)}</span></div>
      {paths.reflections.map((r) => <div key={r.panelId}>
        <div className="flex justify-between gap-2 font-medium"><span>{r.mark || r.panelId} · {r.product}</span><span>{r.blockedBy.length ? 'Blocked' : metres(r.length)}</span></div>
        <div className="text-muted-foreground">{r.role} · {r.evidence}</div>
        <div>{r.blockedBy.length ? 'Obstructed by ' + r.blockedBy.map((id) => mark(model, id)).join(', ') : '+' + metres(r.extra) + ' over direct'}</div>
      </div>)}
      {!paths.reflections.length && <p>No reflection off the selected panels.</p>}
    </div>}
    <div className="flex justify-between font-medium"><span>{stock.rows.length} panels</span><span>{measureIn(stock.faceArea, 'm2').toFixed(2)} m² stock</span></div>
    {reference && <strong role="status">{reference === order ? 'Cut list unchanged' : 'Cut list changed'}</strong>}
    <div className="text-muted-foreground">{stock.cuts.map((c) => c.count + ' × ' + c.product).join(' · ')}</div>
    {ids.panels.length > 1 && <>
      <div className="grid grid-cols-2 gap-2">
        {choose('Panel A', ids.panels, first, (id) => setPair([id, second]), second)}
        {choose('Panel B', ids.panels, second, (id) => setPair([first, id]), first)}
      </div>
      <Button size="sm" onClick={swap} disabled={!!services.editBlocked}><ArrowLeftRight />Exchange types</Button>
      {(error || services.editBlocked) && <Alert variant="destructive"><AlertDescription>{error || services.editBlocked}</AlertDescription></Alert>}
    </>}
    <p className="text-muted-foreground">X-ray geometry · Only the chosen panels are checked for obstructions. Sound levels are unknown.</p>
  </>)
}

export function ReflectionOverlay(props: Props & { closeRequest?: Ref<() => void> }) {
  const [groups] = useState(() => scopes(props.model))
  const [index, setIndex] = useState(0)
  const [hasSession, setHasSession] = useState(false)
  const [pending, setPending] = useState<number | 'close' | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const selector = useRef<HTMLSelectElement | null>(null)
  const leave = (target: number | 'close') => {
    if (target === 'close') return props.close()
    setHasSession(false)
    setIndex(target)
  }
  const requestLeave = (target: number | 'close', control: HTMLElement | null) => {
    if (target === index) return
    if (!hasSession) return leave(target)
    opener.current = control
    setPending(target)
  }
  // The ribbon toggle leaves the same session as the overlay's close button.
  useImperativeHandle(props.closeRequest, () => () => {
    const control = document.activeElement
    requestLeave('close', control instanceof HTMLElement ? control : null)
  })
  const group = groups[index]
  const { groupById } = organizationOf(props.model)
  const frame = (children: ReactNode) => <aside className="absolute top-3 left-3 z-10 flex max-h-[92%] w-80 max-w-[90%] flex-col gap-2 overflow-auto rounded-lg border bg-background p-3 text-xs shadow-md" data-testid="reflection-study">
    <div className="flex items-center justify-between"><strong className="text-sm">Reflection paths</strong>
      <Button size="sm" variant="ghost" aria-label="Close reflection paths" onClick={(e) => requestLeave('close', e.currentTarget)}><X /></Button>
    </div>
    {groups.length > 1 && <NativeSelect ref={selector} aria-label="Study group" value={index} onChange={(e) => requestLeave(Number(e.target.value), e.currentTarget)}>
      {groups.map((g, i) => <option value={i} key={g.id}>
        {groupById.get(g.id)?.entry.name ?? `${g.name} (removed)`}
      </option>)}
    </NativeSelect>}
    <AlertDialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null) }}>
      <AlertDialogContent onCloseAutoFocus={(event) => {
        event.preventDefault()
        // A confirmed switch remounts the selector with the new study.
        const target = opener.current?.isConnected ? opener.current : selector.current
        target?.focus()
      }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard this listening session?</AlertDialogTitle>
          <AlertDialogDescription>
            Leaving clears pins, loaded audio, notes and the reading from this session.
            Cancel to save the original summary first. Your source files stay unchanged.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => { if (pending !== null) leave(pending) }}>
            {pending === 'close' ? 'Close study' : 'Switch group'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    {children}
  </aside>
  return group ? <Study {...props} key={index} onSessionChange={setHasSession} group={group} frame={frame} /> : frame(<p>Group the treatment panels with at least two freestanding seat parts, then reopen this tool.</p>)
}
