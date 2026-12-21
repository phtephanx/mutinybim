'use client'

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { lineLengthsMm, unitSystemOf, type Command, type ModelState, type Vec2 } from '@permitzip/bim-kernel'
import { feetInches } from '../placement'
import { ToolHintBar } from '../ToolHintBar'
import { beamEndDropCommand, snapBeamEnd, type BeamEnd, type BeamLine, type BeamSnap } from './beam-ends'

type ToScreen = (p: Vec2) => { readonly x: number; readonly y: number } | null

/** How near (screen pixels) the pointer must come to snap. Fixed in pixels, so the reach in model units shrinks as you zoom in. */
export const BEAM_SNAP_PX = 12

/** What the hint says while a beam end is held. */
export function beamEndHint(snap: BeamSnap | null, length: string | null): string {
  return `Drag the beam's end${length ? ` · ${length} long` : ''} · the other end stays put${snap && snap.kind !== 'free' ? ` · ${snap.label}` : ''} · Esc cancels`
}

interface Props {
  readonly model: ModelState
  readonly levelId: string
  readonly beam: BeamLine
  readonly toScreen: ToScreen
  readonly pickPlanPointAt: (clientX: number, clientY: number) => Vec2 | null
  readonly submit: (command: Command, label: string) => string | null
  readonly notify: (message: string, kind?: 'info' | 'error') => void
  readonly hintClassName?: string
}

interface Grip {
  readonly pointerId: number
  readonly x: number
  readonly y: number
  readonly end: BeamEnd
}

interface Drag {
  readonly end: BeamEnd
  readonly at: Vec2 | null
  readonly snap: BeamSnap | null
}

/**
 * A grip at each end of the one selected straight beam in the plan. Dragging
 * one stretches or shortens the beam from that end only; the other end, the
 * section, material, rotation and elevations stay as they are. The end snaps
 * to column centres, beam ends and crossings, and grid crossings. A snap is a
 * coincidence of points, not a stored connection. Esc while dragging cancels;
 * a drop is one undoable change.
 */
export function BeamEndGrips({ model, levelId, beam, toScreen, pickPlanPointAt, submit, notify, hintClassName }: Props): ReactNode {
  const [drag, setDrag] = useState<Drag | null>(null)
  const [hover, setHover] = useState<BeamEnd | null>(null)
  const active = useRef<Grip | null>(null)
  const cancel = () => {
    active.current = null
    setDrag(null)
  }
  // Capture belongs to one selection and one immutable model snapshot. A
  // collaborator's edit must not transplant an old drag onto another line.
  useLayoutEffect(() => {
    cancel()
  }, [beam.id, levelId, model.modelId, model.revision, model.elements])
  // The camera moves under still grips (wheel zoom, pan): redraw on the next frame.
  const [, setFrame] = useState(0)
  useEffect(() => {
    let raf = 0
    const redraw = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => setFrame((n) => n + 1))
    }
    window.addEventListener('wheel', redraw, { passive: true })
    window.addEventListener('pointermove', redraw)
    window.addEventListener('resize', redraw)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('wheel', redraw)
      window.removeEventListener('pointermove', redraw)
      window.removeEventListener('resize', redraw)
    }
  }, [])
  useEffect(() => {
    if (!drag) return undefined
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [drag])

  const fixedOf = (end: BeamEnd): Vec2 => (end === 'start' ? beam.end : beam.start)
  const aim = (end: BeamEnd, clientX: number, clientY: number): Drag => {
    const raw = pickPlanPointAt(clientX, clientY)
    if (!raw) return { end, at: null, snap: null }
    const beside = pickPlanPointAt(clientX + BEAM_SNAP_PX, clientY) ?? pickPlanPointAt(clientX - BEAM_SNAP_PX, clientY)
    const toleranceMm = beside ? Math.hypot(beside.x - raw.x, beside.y - raw.y) : 0
    const snap = snapBeamEnd({ model, levelId, beamId: beam.id, raw, toleranceMm })
    return { end, at: snap.point, snap }
  }

  const down = (end: BeamEnd) => (e: ReactPointerEvent<SVGCircleElement>) => {
    if (e.button !== 0 || active.current) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    active.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, end }
    setDrag({ end, at: beam[end], snap: null })
  }
  const move = (e: ReactPointerEvent<SVGCircleElement>) => {
    const grip = active.current
    if (!grip || grip.pointerId !== e.pointerId) return
    e.stopPropagation()
    setDrag(aim(grip.end, e.clientX, e.clientY))
  }
  const interrupted = (e: ReactPointerEvent<SVGCircleElement>) => {
    if (active.current?.pointerId === e.pointerId) cancel()
  }
  const up = (e: ReactPointerEvent<SVGCircleElement>) => {
    const grip = active.current
    if (!grip || grip.pointerId !== e.pointerId) return
    e.stopPropagation()
    cancel()
    // A click off the centre of the grip must not stretch or snap a beam.
    if (grip.x === e.clientX && grip.y === e.clientY) return
    const d = aim(grip.end, e.clientX, e.clientY)
    if (!d.at) {
      notify("That is off the plan; the beam's end stayed where it was.", 'info')
      return
    }
    const command = beamEndDropCommand(model.elements, beam.id, d.end, d.at)
    if (typeof command === 'string') {
      if (!command.startsWith('The end is where')) notify(command, 'info')
      return
    }
    const err = submit(command, "Move the beam's end")
    if (err) {
      console.error('[BeamEndGrips] moving a beam end was refused', { beamId: beam.id, end: d.end, err })
      notify(err, 'error')
    }
  }

  const ends: readonly BeamEnd[] = ['start', 'end']
  const fixed = drag ? toScreen(fixedOf(drag.end)) : null
  const tip = drag?.at ? toScreen(drag.at) : null
  const shown = drag?.end ?? hover
  const lengthMm = drag?.at ? lineLengthsMm({ start: fixedOf(drag.end), end: drag.at, placement: beam.placement }).lengthMm : null
  return (
    <>
      <svg className="pointer-events-none absolute inset-0 z-10 size-full overflow-visible" data-testid="architecture-beam-end-grips" data-beam={beam.id} data-dragging={drag?.end ?? ''}>
        {fixed && tip && <path d={`M${fixed.x.toFixed(1)} ${fixed.y.toFixed(1)} L${tip.x.toFixed(1)} ${tip.y.toFixed(1)}`} className="fill-none stroke-primary" strokeWidth={2} strokeDasharray="8 5" data-testid="architecture-beam-end-preview" />}
        {tip && drag?.snap && drag.snap.kind !== 'free' && <rect x={tip.x - 5} y={tip.y - 5} width={10} height={10} className="fill-none stroke-warning-500" strokeWidth={2} data-testid="architecture-beam-end-snap" data-kind={drag.snap.kind} />}
        {ends.map((end) => {
          const p = toScreen(end === 'start' ? beam.start : beam.end)
          if (!p) return null
          return (
            <circle
              key={end}
              cx={p.x}
              cy={p.y}
              r={7}
              role="button"
              aria-label={`Drag the beam's ${end === 'start' ? 'first' : 'second'} end`}
              className="cursor-grab fill-background stroke-primary"
              strokeWidth={2}
              style={{ pointerEvents: 'auto', touchAction: 'none' }}
              data-testid="architecture-beam-end-grip"
              data-end={end}
              onPointerEnter={() => setHover(end)}
              onPointerLeave={() => setHover(null)}
              onPointerDown={down(end)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={interrupted}
              onLostPointerCapture={interrupted}
              onClick={(e) => e.stopPropagation()}
            />
          )
        })}
      </svg>
      {shown ? <ToolHintBar text={beamEndHint(drag?.snap ?? null, lengthMm === null ? null : feetInches(lengthMm, unitSystemOf(model)))} tone="info" testId="architecture-beam-end-hint" className={hintClassName} /> : null}
    </>
  )
}
