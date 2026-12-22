/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, withUpgradePolicy, type Command, type ModelState, type Revision } from '@permitzip/bim-kernel'
import { PackSet, withPackSet } from '@permitzip/bim-kernel/packs'
import { executeCommand } from '@permitzip/bim-kernel/commands'
import { FIRST_PARTY_ADDONS } from '@permitzip/bim-first-party'
import { planStemWall } from '@permitzip/bim-pack-structural'
import { StructuralWallControls } from '../src/editor/structural/StructuralWallControls'
import type { SubmitCommand } from '../src/editor/views-sheets/types'

const PACKS = PackSet.create(FIRST_PARTY_ADDONS)
const inPacks = <T,>(fn: () => T): T => withPackSet(PACKS, fn)
const FT = 304.8
const IN = 25.4

beforeAll(() => {
  if (typeof globalThis.PointerEvent === 'undefined') (globalThis as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.scrollIntoView ??= () => undefined
  if (typeof globalThis.ResizeObserver === 'undefined') globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
})

function run(model: ModelState, ...commands: Command[]): ModelState {
  return inPacks(() => withUpgradePolicy(() => true, () => {
    let m = model
    for (const c of commands) {
      const res = executeCommand(m, c)
      if (!res.ok) throw new Error(`${c.type}: ${res.error.message}`)
      m = { ...res.model, revision: (m.revision + 1) as Revision }
    }
    return m
  }))
}

const start = (): ModelState => run(
  { modelId: 'wall-controls', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS },
  { type: 'create_level', levelId: 'L1', name: 'Level 1', elevationMm: 0 },
  { type: 'create_element', elementId: 'cf1', levelId: 'L1', kind: 'component', category: 'footing', classId: 'struct.footing', placement: { kind: 'point', position: { x: 10 * FT, y: 0 } }, baseOffsetMm: -8 * IN, size: { widthMm: 20 * FT, depthMm: 24 * IN }, values: { mark: 'CF1', 'struct.footing_thickness_mm': 12 * IN } },
  { type: 'create_element', elementId: 'plain', levelId: 'L1', kind: 'wall', placement: { kind: 'line', start: { x: 0, y: 10 * FT }, end: { x: 10 * FT, y: 10 * FT } }, size: { thicknessMm: 8 * IN, heightMm: 9 * FT } },
)

function mount(selected: string, initial: ModelState) {
  let model = initial
  const sent: Command[] = []
  const submit: SubmitCommand = (command) => {
    sent.push(command)
    try {
      model = run(model, command)
      return null
    } catch (e) {
      return (e as Error).message
    }
  }
  const ui = () => <StructuralWallControls model={model} selectedIds={[selected]} canEdit onSubmit={submit} />
  const view = render(ui())
  return { get model() { return model }, sent, rerender: () => view.rerender(ui()) }
}
const values = (m: ModelState, id: string) => (m.elements[id] as { values?: Record<string, unknown> }).values ?? {}

describe('structural wall controls', () => {
  it('shows nothing for something that is not a wall', () => {
    mount('cf1', start())
    expect(screen.queryByTestId('structural-wall-controls')).toBeNull()
  })

  it('offers to classify an ordinary wall, and does so without touching its geometry', () => {
    const s = mount('plain', start())
    const geometry = (m: ModelState) => { const w = m.elements.plain as { start: unknown; end: unknown; thickness: number; height: number; placement: unknown }; return JSON.stringify({ start: w.start, end: w.end, thickness: w.thickness, height: w.height, placement: w.placement }) }
    const before = geometry(s.model)
    fireEvent.click(screen.getByText('Make concrete stem wall')); s.rerender()
    expect(s.sent[0]).toMatchObject({ type: 'set_element_class', elementIds: ['plain'], classId: 'struct.stem_wall' })
    expect((s.model.elements.plain as { classId?: string }).classId).toBe('struct.stem_wall')
    expect(geometry(s.model)).toBe(before)
    expect(screen.getByText('Concrete stem wall')).toBeTruthy()
  })

  it("writes the engineer's mark, f'c and reinforcement note, and refuses a bad f'c in words", () => {
    const s = mount('plain', run(start(), { type: 'set_element_class', elementIds: ['plain'], classId: 'struct.wall' }))
    fireEvent.change(screen.getByLabelText('Mark'), { target: { value: 'W3' } }); fireEvent.keyDown(screen.getByLabelText('Mark'), { key: 'Enter' }); s.rerender()
    expect(values(s.model, 'plain')['struct.wall_mark']).toBe('W3')
    fireEvent.change(screen.getByLabelText("Concrete strength f'c (psi)"), { target: { value: '4000' } }); fireEvent.keyDown(screen.getByLabelText("Concrete strength f'c (psi)"), { key: 'Enter' }); s.rerender()
    expect(values(s.model, 'plain')['struct.wall_fc']).toBe(4000)
    fireEvent.change(screen.getByLabelText("Concrete strength f'c (psi)"), { target: { value: 'abc' } }); fireEvent.keyDown(screen.getByLabelText("Concrete strength f'c (psi)"), { key: 'Enter' })
    expect(screen.getByRole('alert').textContent).toMatch(/psi above zero/)
    expect(values(s.model, 'plain')['struct.wall_fc']).toBe(4000)
  })

  it('stands a wall on a footing, says when the footing is gone, and never touches the footing', () => {
    const planned = inPacks(() => planStemWall(start().elements, { wallId: 'sw', footingId: 'cf1', thicknessMm: 10 * IN, heightMm: 3 * FT }))
    if (!planned.ok) throw new Error(planned.reason)
    const withWall = run(start(), planned.command as Command)
    const footingBefore = JSON.stringify(withWall.elements.cf1)
    const s = mount('sw', withWall)
    expect(screen.queryByTestId('structural-wall-status')).toBeNull()
    expect((screen.getByLabelText('Footing it stands on') as HTMLSelectElement).value).toBe('cf1')
    fireEvent.change(screen.getByLabelText('Base'), { target: { value: 'fixed' } }); s.rerender()
    expect(values(s.model, 'sw')['struct.wall_support_mode']).toBe('fixed')
    expect(JSON.stringify(s.model.elements.cf1)).toBe(footingBefore)
    // The footing goes: the panel says so in words and offers the way out.
    const gone = run(s.model, { type: 'delete_elements', ids: ['cf1'], policy: 'disconnect' })
    const t = mount('sw', gone)
    expect(screen.getAllByTestId('structural-wall-status').at(-1)?.textContent).toMatch(/no longer in the model/)
    fireEvent.click(screen.getAllByText('Free from footing').at(-1) as HTMLElement); t.rerender()
    expect(values(t.model, 'sw')['struct.wall_support_id']).toBeUndefined()
  })

  it('moves the wall off-center by a typed distance, refuses one that overhangs, and centers it again when cleared', () => {
    const planned = inPacks(() => planStemWall(start().elements, { wallId: 'sw', footingId: 'cf1', thicknessMm: 10 * IN, heightMm: 3 * FT }))
    if (!planned.ok) throw new Error(planned.reason)
    const s = mount('sw', run(start(), planned.command as Command))
    const field = () => screen.getByLabelText('Offset from footing centerline (in)')
    fireEvent.change(field(), { target: { value: '2.5' } }); fireEvent.keyDown(field(), { key: 'Enter' }); s.rerender()
    const wall = () => s.model.elements.sw as { start: { y: number }; end: { y: number } }
    expect(wall().start.y).toBeCloseTo(2.5 * IN, 0)
    expect(values(s.model, 'sw')['struct.wall_offset_mm']).toBeCloseTo(2.5 * IN, 0)
    fireEvent.change(field(), { target: { value: '30' } }); fireEvent.keyDown(field(), { key: 'Enter' })
    expect(screen.getByRole('alert').textContent).toMatch(/past the edge/)
    expect(wall().start.y).toBeCloseTo(2.5 * IN, 0)
    fireEvent.change(field(), { target: { value: '' } }); fireEvent.keyDown(field(), { key: 'Enter' }); s.rerender()
    expect(wall().start.y).toBeCloseTo(0, 0)
    expect(values(s.model, 'sw')['struct.wall_offset_mm']).toBeUndefined()
  })
})

it('uses millimetres and MPa on a metric model', () => {
  const plan = inPacks(() => planStemWall(start().elements, { wallId: 'sw', footingId: 'cf1', thicknessMm: 254, heightMm: 914.4 }))
  if (!plan.ok) throw new Error(plan.reason)
  const s = mount('sw', run(start(), plan.command as Command, { type: 'set_model_unit_system', unitSystem: 'metric', expected: 'imperial' }))
  const enter = (label: string, value: string) => {
    const field = screen.getByLabelText(label)
    fireEvent.change(field, { target: { value } })
    fireEvent.keyDown(field, { key: 'Enter' })
    s.rerender()
  }
  enter('Offset from footing centerline (mm)', '75')
  expect(values(s.model, 'sw')['struct.wall_offset_mm']).toBe(75)
  enter("Concrete strength f'c (MPa)", '30')
  expect(values(s.model, 'sw')['struct.wall_fc']).toBeCloseTo(4351.13, 1)
})
