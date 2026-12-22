/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { buildViewScene } from '@permitzip/bim-kernel'
import { twoLevels } from '../../bim-kernel/__tests__/a13a-fixtures'
import { DrawingCanvas } from '../src/editor/views-sheets/DrawingCanvas'
import { TooltipProvider } from '../src/ui/tooltip'

jest.mock('../src/editor/views-sheets/notes/note-fonts', () => ({ useNoteFonts: () => 'fallback' }))

it('hits the printed grid shaft and keeps shifted heads connected while extending the datum', () => {
  const m = twoLevels('drawing-grid')
  m.ok({ type: 'create_element', elementId: 'grid-b', kind: 'grid', levelId: 'L1', label: 'B', placement: { kind: 'line', start: { x: 0, y: 0 }, end: { x: 12000, y: 0 } } })
  m.ok({ type: 'create_view', viewId: 'plan', name: 'Plan', viewType: 'floor_plan', props: { level: 'Level 1', scale: 96, gridHeadOffsetsMm: { 'grid-b': 14 } } })
  const { scene } = buildViewScene(m.head, 'plan')
  const shaft = scene.primitives.find(p => p.kind === 'line' && p.dash?.length === 4)
  if (shaft?.kind !== 'line') throw Error('Missing dashed grid')
  const submit = jest.fn()
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  render(
    <TooltipProvider>
      <DrawingCanvas target={{ kind: 'detail', viewId: 'plan' }} model={m.head} sheetTitle={{ projectName: 'Grid', projectNumber: '1', firmName: 'MutinyBIM' }}
        canEdit blockedReason="" submit={submit} onOpenView={() => undefined} tool="select" />
    </TooltipProvider>,
  )
  const head = screen.getByTestId('grid-bubble-B-grid-start')
  const grip = screen.getByText('Drag Grid B sideways to relocate').parentElement!
  expect(Number(grip.getAttribute('x1'))).toBeCloseTo(shaft.a.x)
  expect(Number(grip.getAttribute('x2'))).toBeCloseTo(shaft.b.x)
  expect(Number(head.getAttribute('cy'))).toBeCloseTo(shaft.a.y + 14)
  // The datum extends beyond the plan crop. Its grip and printed bubble
  // have separate SVG roots, both of which need to show that extension.
  const drawing = screen.getByTestId('drawing-paper').firstElementChild!
  expect(drawing.classList.contains('[&>svg]:overflow-visible')).toBe(true)
  const svg = head.closest('svg')!
  expect(svg.classList.contains('overflow-visible')).toBe(true)
  jest.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: scene.paper.x, height: scene.paper.y } as DOMRect)
  head.setPointerCapture = jest.fn()
  const pointer = (type: string, x: number, y: number, shiftKey = false) => fireEvent(head, new MouseEvent(type, { bubbles: true, shiftKey, clientX: x, clientY: y }))
  pointer('pointerdown', 10, 20)
  pointer('pointermove', 15, 25)
  const preview = grip.parentElement!.querySelectorAll(':scope > g > line')
  expect(preview).toHaveLength(3)
  expect(Number(preview[1]!.getAttribute('x1'))).toBeCloseTo(shaft.a.x + 5)
  expect(Number(preview[1]!.getAttribute('x2'))).toBeCloseTo(Number(head.getAttribute('cx')))
  pointer('pointerup', 15, 25)
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ type: 'set_element_placement', elementId: 'grid-b', placement: { start: { x: 480, y: 0 }, end: { x: 12000, y: 0 } } })
  // The horizontal start head begins 14 mm below the axis. Shift-drag moves
  // down another 5 mm. Only the view changes, even on an existing paired jog.
  pointer('pointerdown', 10, 20, true)
  pointer('pointermove', 15, 25, true)
  pointer('pointerup', 15, 25, true)
  expect(submit.mock.calls[1]?.[0]).toEqual({ type: 'set_view_properties', viewId: 'plan', props: { gridHeads: { auto: true, manual: { 'grid-b': { a: -19 } } } } })
  pointer('pointerdown', 10, 20, true)
  pointer('pointerup', 10, 20, true)
  expect(submit.mock.calls[2]?.[0]).toEqual({ type: 'set_view_properties', viewId: 'plan', props: { gridHeads: { auto: true } } })
  expect(submit).toHaveBeenCalledTimes(3)
})
