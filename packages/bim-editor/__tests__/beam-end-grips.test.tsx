import '@testing-library/jest-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { feetInches } from '../src/editor/placement'
import { DEFAULT_SETTINGS, unitSystemOf, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision, type Vec2 } from '@permitzip/bim-kernel'
import { BeamEndGrips, BEAM_SNAP_PX } from '../src/editor/architecture/BeamEndGrips'
import { beamEndDropCommand, beamLine, snapBeamEnd } from '../src/editor/architecture/beam-ends'

function run(model: ModelState, cmd: Record<string, unknown>): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd as Command))
  if (!res.ok) throw new Error(`${String(cmd.type)} failed: ${res.error.message}`)
  return { ...res.model, revision: (model.revision + 1) as Revision }
}

const line = (start: Vec2, end: Vec2) => ({ kind: 'line', start, end })

/** Level 1; beam b1 (0,0)→(6000,0); a column at (9000,0); beam b2 (9000,−3000)→(9000,3000) across the column; beam b3 (0,4000)→(6000,4000) parallel; a level 2 beam that must be ignored. */
function frame(): ModelState {
  let m: ModelState = { modelId: 'beam-grips', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  m = run(m, { type: 'create_level', levelId: 'L1', name: 'Level 1', elevationMm: 0 })
  m = run(m, { type: 'create_level', levelId: 'L2', name: 'Level 2', elevationMm: 4000 })
  m = run(m, { type: 'create_element', elementId: 'b1', kind: 'beam', levelId: 'L1', placement: line({ x: 0, y: 0 }, { x: 6000, y: 0 }), size: { widthMm: 203, depthMm: 457 } })
  m = run(m, { type: 'create_element', elementId: 'c1', kind: 'column', levelId: 'L1', placement: { kind: 'point', position: { x: 9000, y: 0 } }, size: { widthMm: 400, depthMm: 400, heightMm: 3000 } })
  m = run(m, { type: 'create_element', elementId: 'b2', kind: 'beam', levelId: 'L1', placement: line({ x: 9000, y: -3000 }, { x: 9000, y: 3000 }), size: { widthMm: 203, depthMm: 457 } })
  m = run(m, { type: 'create_element', elementId: 'b3', kind: 'beam', levelId: 'L1', placement: line({ x: 0, y: 4000 }, { x: 6000, y: 4000 }), size: { widthMm: 203, depthMm: 457 } })
  m = run(m, { type: 'create_element', elementId: 'bUp', kind: 'beam', levelId: 'L2', placement: line({ x: 2000, y: 0 }, { x: 2000, y: 100 }), size: { widthMm: 203, depthMm: 457 } })
  return m
}

const snap = (m: ModelState, raw: Vec2, toleranceMm = 100) => snapBeamEnd({ model: m, levelId: 'L1', beamId: 'b1', raw, toleranceMm })

describe('beam end snapping', () => {
  const m = frame()

  it('snaps to a column centre first, even over a beam that also passes there', () => {
    const s = snap(m, { x: 9040, y: 30 })
    expect(s).toMatchObject({ kind: 'column', point: { x: 9000, y: 0 } })
  })

  it("snaps to another beam's end", () => {
    expect(snap(m, { x: 20, y: 4010 })).toMatchObject({ kind: 'beam_end', point: { x: 0, y: 4000 } })
  })

  it('snaps to where two other beams cross', () => {
    let two = run(m, { type: 'create_element', elementId: 'x1', kind: 'beam', levelId: 'L1', placement: line({ x: 1000, y: 7000 }, { x: 5000, y: 9000 }), size: { widthMm: 203, depthMm: 457 } })
    two = run(two, { type: 'create_element', elementId: 'x2', kind: 'beam', levelId: 'L1', placement: line({ x: 1000, y: 9000 }, { x: 5000, y: 7000 }), size: { widthMm: 203, depthMm: 457 } })
    expect(snap(two, { x: 3030, y: 8020 })).toMatchObject({ kind: 'crossing', point: { x: 3000, y: 8000 } })
  })

  it('keeps fractional mm at snapped ends and along a run and never extends a run to invent a crossing', () => {
    const precise = run(m, { type: 'create_element', elementId: 'fraction', kind: 'beam', levelId: 'L1',
      placement: line({ x: 1200.125, y: 6800.25 }, { x: 4300, y: 6800.25 }), size: { widthMm: 100, depthMm: 150 } })
    expect(snap(precise, { x: 1200, y: 6800 }).point).toEqual({ x: 1200.125, y: 6800.25 })
    expect(snap(precise, { x: 3500.062, y: 6800 }).point).toEqual({ x: 3500.062, y: 6800.25 })
    expect(snap(precise, { x: 9000, y: 6800 }).kind).toBe('free')
  })

  it('snaps to a grid intersection', () => {
    let g = run(m, { type: 'create_element', elementId: 'g1', kind: 'grid', levelId: 'L1', label: 'A', placement: line({ x: 12000, y: -1000 }, { x: 12000, y: 9000 }) })
    g = run(g, { type: 'create_element', elementId: 'g2', kind: 'grid', levelId: 'L1', label: '1', placement: line({ x: 11000, y: 5000 }, { x: 15000, y: 5000 }) })
    expect(snap(g, { x: 12040, y: 4980 })).toMatchObject({ kind: 'grid_crossing', point: { x: 12000, y: 5000 } })
  })

  it('snaps along another beam, and is free when nothing is in reach', () => {
    expect(snap(m, { x: 3000, y: 4040 })).toMatchObject({ kind: 'beam_line', point: { x: 3000, y: 4000 } })
    expect(snap(m, { x: 3000, y: 2000 })).toMatchObject({ kind: 'free', point: { x: 3000, y: 2000 } })
  })

  it('ignores the dragged beam itself and beams on other levels', () => {
    expect(snap(m, { x: 6020, y: 10 }).kind).toBe('free')
    expect(snap(m, { x: 2000, y: 60 }, 100).kind).toBe('free')
  })

  it('reach is the tolerance given: the same pointer snaps at one zoom and not at another', () => {
    expect(snap(m, { x: 9300, y: 0 }, 400).kind).toBe('column')
    expect(snap(m, { x: 9300, y: 0 }, 100).kind).toBe('free')
  })
})

describe('beam end drop', () => {
  const m = frame()

  it('only a straight beam on the level has grips', () => {
    expect(beamLine(m.elements, 'b1', 'L1')).toMatchObject({ id: 'b1', start: { x: 0, y: 0 }, end: { x: 6000, y: 0 } })
    expect(beamLine(m.elements, 'b1', 'L2')).toBeNull()
    expect(beamLine(m.elements, 'c1', 'L1')).toBeNull()
    expect(beamLine(m.elements, 'nope', 'L1')).toBeNull()
  })

  it('the command moves one end of the stored placement and nothing else, and runs', () => {
    const cmd = beamEndDropCommand(m.elements, 'b1', 'end', { x: 9000, y: 0 })
    if (typeof cmd === 'string') throw new Error(cmd)
    const next = run(m, cmd as unknown as Record<string, unknown>)
    const b = next.elements['b1']
    if (b?.kind !== 'beam') throw new Error('not a beam')
    expect([b.start, b.end]).toEqual([{ x: 0, y: 0 }, { x: 9000, y: 0 }])
    expect(b.depthMm).toBe(457)
    // The column and the crossing beam are untouched.
    expect(next.elements['c1']).toEqual(m.elements['c1'])
    expect(next.elements['b2']).toEqual(m.elements['b2'])
  })

  it('says why when there is nothing to do', () => {
    expect(beamEndDropCommand(m.elements, 'b1', 'end', { x: 6000, y: 0 })).toMatch(/where it was/)
    expect(beamEndDropCommand(m.elements, 'b1', 'end', { x: 0, y: 0 })).toMatch(/no length/)
    expect(beamEndDropCommand(m.elements, 'c1', 'end', { x: 1, y: 1 })).toMatch(/straight beam/)
  })
})

describe('BeamEndGrips', () => {
  beforeAll(() => {
    // jsdom has no PointerEvent: without one, button and client position are dropped.
    if (!('PointerEvent' in window)) {
      class PointerEventShim extends MouseEvent {
        readonly pointerId: number
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init)
          this.pointerId = init.pointerId ?? 0
        }
      }
      Object.defineProperty(window, 'PointerEvent', { value: PointerEventShim, configurable: true })
    }
    ;(Element.prototype as unknown as { setPointerCapture: () => void }).setPointerCapture = () => undefined
  })
  const m = frame()
  // 1 px = 10 mm; the plan origin is at screen (100, 300).
  const MM_PER_PX = 10
  const toScreen = (p: Vec2) => ({ x: 100 + p.x / MM_PER_PX, y: 300 + p.y / MM_PER_PX })
  const pick = (cx: number, cy: number): Vec2 => ({ x: (cx - 100) * MM_PER_PX, y: (cy - 300) * MM_PER_PX })

  function setup(initial = m) {
    const submit = jest.fn<string | null, [Command, string]>(() => null)
    const notify = jest.fn()
    const grips = (model: ModelState, id: string) => {
      const beam = beamLine(model.elements, id, 'L1')
      if (!beam) throw new Error('no beam')
      return <BeamEndGrips model={model} levelId="L1" beam={beam} toScreen={toScreen} pickPlanPointAt={pick} submit={submit} notify={notify} />
    }
    const { rerender } = render(grips(initial, 'b1'))
    return { submit, notify, change: (model: ModelState, id = 'b1') => rerender(grips(model, id)) }
  }
  const grip = (end: 'start' | 'end') => screen.getAllByTestId('architecture-beam-end-grip').find((g) => g.getAttribute('data-end') === end) as Element

  it('shows a grip at each end', () => {
    setup()
    expect(screen.getAllByTestId('architecture-beam-end-grip')).toHaveLength(2)
  })

  it('dragging the end to a column shows the snap, previews, and commits once on release; the start stays', () => {
    const { submit } = setup()
    const to = toScreen({ x: 9000, y: 0 })
    fireEvent.pointerDown(grip('end'), { button: 0, pointerId: 1, clientX: 700, clientY: 300 })
    fireEvent.pointerMove(grip('end'), { pointerId: 1, clientX: to.x + 2, clientY: to.y + 1 })
    expect(screen.getByTestId('architecture-beam-end-preview')).toBeInTheDocument()
    expect(screen.getByTestId('architecture-beam-end-snap')).toHaveAttribute('data-kind', 'column')
    expect(screen.getByTestId('architecture-beam-end-hint')).toHaveTextContent('Column centre')
    expect(submit).not.toHaveBeenCalled()
    fireEvent.pointerUp(grip('end'), { pointerId: 1, clientX: to.x + 2, clientY: to.y + 1 })
    expect(submit).toHaveBeenCalledTimes(1)
    const [cmd] = submit.mock.calls[0]!
    expect(cmd).toMatchObject({ type: 'set_element_placement', elementId: 'b1', placement: { start: { x: 0, y: 0 }, end: { x: 9000, y: 0 } } })
  })

  it('the pixel reach is the same at any zoom: a pointer 20 px away does not snap, 8 px does', () => {
    expect(BEAM_SNAP_PX).toBe(12)
    const { submit } = setup()
    const col = toScreen({ x: 9000, y: 0 })
    fireEvent.pointerDown(grip('start'), { button: 0, pointerId: 1, clientX: 100, clientY: 300 })
    fireEvent.pointerMove(grip('start'), { pointerId: 1, clientX: col.x + 20, clientY: col.y })
    expect(screen.queryByTestId('architecture-beam-end-snap')).toBeNull()
    fireEvent.pointerMove(grip('start'), { pointerId: 1, clientX: col.x + 8, clientY: col.y })
    expect(screen.getByTestId('architecture-beam-end-snap')).toHaveAttribute('data-kind', 'column')
    fireEvent.pointerUp(grip('start'), { pointerId: 1, clientX: col.x + 8, clientY: col.y })
    const [cmd] = submit.mock.calls[0]!
    expect(cmd).toMatchObject({ placement: { start: { x: 9000, y: 0 }, end: { x: 6000, y: 0 } } })
  })

  it('keeps the elevated endpoints and reports sloped length instead of plan length', () => {
    const elevated = run(m, { type: 'set_element_placement', elementId: 'b1', placement: {
      ...line({ x: 0, y: 0 }, { x: 6000, y: 0 }), levelId: 'L1', startOffsetMm: 500, endOffsetMm: 4500, rollDeg: 15, lateral: 'center', vertical: 'top',
    } })
    const { submit } = setup(elevated)
    fireEvent.pointerDown(grip('end'), { button: 0, pointerId: 1, clientX: 700, clientY: 300 })
    fireEvent.pointerMove(grip('end'), { pointerId: 1, clientX: 400, clientY: 300 })
    expect(screen.getByTestId('architecture-beam-end-hint')).toHaveTextContent(feetInches(5000, unitSystemOf(elevated)))
    fireEvent.pointerUp(grip('end'), { pointerId: 1, clientX: 400, clientY: 300 })
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ placement: {
      startOffsetMm: 500, endOffsetMm: 4500, rollDeg: 15, start: { x: 0, y: 0 }, end: { x: 3000, y: 0 },
    } })
  })

  it('does not transfer a drag to another selected beam or a new model revision', () => {
    const { submit, change } = setup()
    const begin = () => {
      fireEvent.pointerDown(grip('end'), { button: 0, pointerId: 1, clientX: 700, clientY: 300 })
      fireEvent.pointerMove(grip('end'), { pointerId: 1, clientX: 900, clientY: 300 })
    }
    const drop = () => fireEvent.pointerUp(grip('end'), { pointerId: 1, clientX: 900, clientY: 300 })
    begin()
    change(m, 'b2')
    drop()
    change(m)
    begin()
    change({ ...m, revision: (m.revision + 1) as Revision })
    drop()
    expect(submit).not.toHaveBeenCalled()
    expect(screen.queryByTestId('architecture-beam-end-preview')).toBeNull()
  })

  it('ignores a click off centre and a cancelled drag, then uses the owning pointer’s release coordinates', () => {
    const { submit } = setup()
    const begin = () => fireEvent.pointerDown(grip('end'), { button: 0, pointerId: 1, clientX: 705, clientY: 300 })
    const drop = (pointerId: number, clientX: number) => fireEvent.pointerUp(grip('end'), { pointerId, clientX, clientY: 300 })
    begin()
    drop(1, 705)
    begin()
    fireEvent.pointerCancel(grip('end'), { pointerId: 1 })
    drop(1, 800)
    begin()
    fireEvent.pointerMove(grip('end'), { pointerId: 1, clientX: 800, clientY: 300 })
    drop(2, 850)
    expect(submit).not.toHaveBeenCalled()
    drop(1, 1001)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ placement: { end: { x: 9000, y: 0 } } })
  })

  it('Escape cancels without a command', () => {
    const { submit } = setup()
    fireEvent.pointerDown(grip('end'), { button: 0, pointerId: 1, clientX: 700, clientY: 300 })
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' })
    })
    fireEvent.pointerUp(grip('end'), { pointerId: 1, clientX: 800, clientY: 300 })
    expect(submit).not.toHaveBeenCalled()
  })

  it('dropping an end onto the other end is refused in words, with no command', () => {
    const { submit, notify } = setup()
    fireEvent.pointerDown(grip('end'), { button: 0, pointerId: 1, clientX: 700, clientY: 300 })
    fireEvent.pointerMove(grip('end'), { pointerId: 1, clientX: 100, clientY: 300 })
    fireEvent.pointerUp(grip('end'), { pointerId: 1, clientX: 100, clientY: 300 })
    expect(submit).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(expect.stringMatching(/no length/), 'info')
  })

  it('a refusal from the model is shown as an error', () => {
    const submit = jest.fn<string | null, [Command, string]>(() => 'Nope')
    const notify = jest.fn()
    const beam = beamLine(m.elements, 'b1', 'L1')!
    render(<BeamEndGrips model={m} levelId="L1" beam={beam} toScreen={toScreen} pickPlanPointAt={pick} submit={submit} notify={notify} />)
    const g = grip('end')
    fireEvent.pointerDown(g, { button: 0, pointerId: 1, clientX: 700, clientY: 300 })
    fireEvent.pointerMove(g, { pointerId: 1, clientX: 800, clientY: 320 })
    fireEvent.pointerUp(g, { pointerId: 1, clientX: 800, clientY: 320 })
    expect(notify).toHaveBeenCalledWith('Nope', 'error')
  })
})
