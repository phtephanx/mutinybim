import { fireEvent, render } from '@testing-library/react'
import { airModel, diagramView, withView } from '../../bim-pack-mechanical/__tests__/m14-air-fixtures'
import { DiagramLayer } from '../src/editor/diagrams/DiagramLayer'

const view = diagramView('air', 'air_schematic', 'Air schematic')
const model = withView(airModel(), view)

function beginPress() {
  const onSelect = jest.fn()
  const submit = jest.fn(() => null)
  const layer = (active = view, canEdit = true) => (
    <svg viewBox="0 0 400 300">
      <DiagramLayer
        model={model} view={active} selectedIds={[]} canEdit={canEdit} blockedReason="Read only"
        toPaper={(p) => ({ x: p.x + 100, y: 150 - p.y })}
        toDrawing={(p) => ({ x: p.x - 100, y: 150 - p.y })}
        paperOf={() => ({ x: 245, y: 150 })}
        onSelect={onSelect} submit={submit} hint={() => undefined}
      />
    </svg>
  )
  const { getByTestId, rerender } = render(layer())
  const node = getByTestId('diagram-node-sd-a')
  const svg = node.closest('svg')!
  Object.defineProperty(svg, 'viewBox', { value: { baseVal: { x: 0, y: 0, width: 400, height: 300 } } })
  jest.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1600, 1200))
  const pointer = (kind: string, travel: number, pointerId = 1) => {
    const event = new MouseEvent(kind, { bubbles: true, clientX: 980, clientY: 600 + 4 * travel })
    Object.defineProperty(event, 'pointerId', { value: pointerId })
    fireEvent(kind === 'pointerdown' ? node : window, event)
  }
  pointer('pointerdown', 0)
  return { onSelect, submit, pointer, changeView: () => rerender(layer(diagramView('other', 'air_schematic', 'Other'))),
    lock: () => rerender(layer(view, false)) }
}

function pressDiffuser(travel: number) {
  const press = beginPress()
  press.pointer('pointerup', travel)
  return press
}

// SD-1 lies 3.5 mm from the adjacent branch's alignment guide.
it.each([0, 0.75])('selects the diffuser without pinning it after %s mm of pointer travel', (travel) => {
  const { onSelect, submit } = pressDiffuser(travel)
  expect(onSelect).toHaveBeenCalledWith('sd-a')
  expect(submit).not.toHaveBeenCalled()
})

it('snaps an intentional drag to the branch and saves the aligned position once', () => {
  const { onSelect, submit } = pressDiffuser(2)
  expect(onSelect).not.toHaveBeenCalled()
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    type: 'set_view_properties',
    props: { diagram: { kind: 'air_schematic', hints: { pins: { 'sd-a': { dx: 0, dy: -3.5 } } } } },
  }), expect.any(String))
})

it('ignores other pointers until the original press ends', () => {
  const { pointer, onSelect, submit } = beginPress()
  pointer('pointerdown', 0, 2)
  pointer('pointermove', 2, 2)
  pointer('pointercancel', 0, 2)
  pointer('pointerup', 2, 2)
  expect(onSelect).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
  pointer('pointerup', 0)
  expect(onSelect).toHaveBeenCalledWith('sd-a')
  expect(submit).not.toHaveBeenCalled()
})

it.each(['pointercancel', 'blur', 'view switch', 'lock'])('abandons a pending move on %s', (reason) => {
  const { pointer, onSelect, submit, changeView, lock } = beginPress()
  pointer('pointermove', 2)
  if (reason === 'view switch') changeView()
  else if (reason === 'lock') lock()
  else if (reason === 'blur') fireEvent(window, new Event('blur'))
  else pointer('pointercancel', 2)
  pointer('pointerup', 2)
  expect(onSelect).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})
