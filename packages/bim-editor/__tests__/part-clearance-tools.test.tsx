import '@testing-library/jest-dom'
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { partDefinition, type ClearanceZone } from '@permitzip/bim-kernel'
import { ClearancesPanel } from '../src/editor/part-editor/ClearancesPanel'

const plate = partDefinition('Box', {
  category: 'generic', typeName: 'Plate', typeParams: [{ name: 'reach', kind: 'length', label: 'Reach' }],
  typeValues: { reach: 1100 }, instanceParams: [], connectors: [], symbol: [], tagFields: ['mark'],
  geometry: [{ kind: 'box', size: [500, 600, 700], center: [0, 0, 350] }], source: { kind: 'builtin', libraryVersion: '1' },
})
function open() {
  const changed = jest.fn()
  function Test() {
    const [zones, set] = useState<ClearanceZone[]>()
    return <ClearancesPanel def={{ ...plate, clearances: zones }} unit="mm" canEdit
      change={next => { changed(next); set(next) }} />
  }
  render(<Test />)
  return changed
}

function pick(label: string, option: string | RegExp) {
  fireEvent.keyDown(screen.getByLabelText(label), { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' })
}

test('new clearance previews the selected face, links its depth, matches the part width and retains a negative offset', () => {
  const change = open()
  fireEvent.click(screen.getByRole('button', { name: 'Add clearance' }))
  expect(screen.getByRole('img', { name: 'Plan clearance preview' })).toBeVisible()
  pick('Link Depth (mm) to parameter', /Reach/)
  fireEvent.click(screen.getByText('Width, height and offset'))
  fireEvent.click(screen.getByRole('button', { name: /Width matches part/ }))
  expect(change).toHaveBeenLastCalledWith([expect.objectContaining({ depth: { param: 'reach' }, width: 600 })])
  const offset = screen.getByLabelText('Offset (mm)')
  fireEvent.change(offset, { target: { value: '-2"' } })
  fireEvent.blur(offset)
  expect(change).toHaveBeenLastCalledWith([expect.objectContaining({ offset: -50.8 })])
  fireEvent.click(screen.getByText('Match part width'))
  expect(change).toHaveBeenLastCalledWith([expect.objectContaining({ width: undefined, offset: -50.8 })])
  fireEvent.click(screen.getByRole('button', { name: 'Remove Service access' }))
  expect(change).toHaveBeenLastCalledWith(undefined)
})

test('dedicated equipment space retains its purpose and ceiling rules', () => {
  const change = open()
  pick('New clearance purpose', /Dedicated/i)
  fireEvent.click(screen.getByRole('button', { name: 'Add clearance' }))
  expect(change).toHaveBeenLastCalledWith([expect.objectContaining({ face: 'top', excludes: 'foreign_systems', toStructure: true,
    fromFloor: true, depthFromFace: true, endsAtSuspendedCeiling: false })])
  fireEvent.click(screen.getByText('Coordination rules and source'))
  const extent = screen.getByLabelText('Vertical extent')
  expect(extent).toHaveTextContent('Floor to depth above part')
  const ceiling = screen.getByLabelText('Stop at a suspended ceiling')
  expect(ceiling).not.toBeChecked()
  fireEvent.click(ceiling)
  expect(change).toHaveBeenLastCalledWith([expect.objectContaining({ endsAtSuspendedCeiling: true, toStructure: true })])
  expect(screen.getByRole('status')).toHaveTextContent('removable ceiling')
  pick('Vertical extent', 'Measure depth from floor')
  expect(change).toHaveBeenLastCalledWith([expect.objectContaining({ fromFloor: true, depthFromFace: false, endsAtSuspendedCeiling: true })])
  pick('Vertical extent', 'Above part only')
  expect(change).toHaveBeenLastCalledWith([expect.objectContaining({ fromFloor: false, depthFromFace: false })])
  pick('Vertical extent', 'Floor to depth above part')
  expect(change).toHaveBeenLastCalledWith([expect.objectContaining({ fromFloor: true, depthFromFace: true })])
  fireEvent.click(ceiling)
  expect(change).toHaveBeenLastCalledWith([expect.objectContaining({ endsAtSuspendedCeiling: false, toStructure: true })])
})
