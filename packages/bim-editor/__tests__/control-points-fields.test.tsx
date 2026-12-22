import '@testing-library/jest-dom'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Command, LibraryEntry, PartTypeDefinition } from '@permitzip/bim-kernel'
import { controlsIndexOf } from '@permitzip/bim-pack-mechanical'
import { FT, K15Model } from '../../bim-kernel/__tests__/k15-fixtures'
import { DeleteConfirmDialog } from '../src/editor/DeleteConfirmDialog'
import { ControlPointSection, ControlPointsFields } from '../src/editor/ventilation/ControlPointsFields'

// jsdom has none; the shared Switch measures itself with it.
if (typeof globalThis.ResizeObserver === 'undefined') globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }

const definition: PartTypeDefinition = {
  familyName: 'Rooftop unit', typeName: 'Standard', category: 'mechanical_equipment', typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
  geometry: [{ kind: 'box', center: [0, 0, 300], size: [900, 600, 600] }], symbol: [{ kind: 'rect', center: [0, 0], size: [900, 600] }], tagFields: ['mark'],
  source: { kind: 'builtin', libraryVersion: '1.0.0' },
  sections: [
    { id: 'supply_fan', name: 'Supply fan', role: 'fan', order: 0 },
    { id: 'controller', name: 'Unit controller', role: 'controls', order: 1 },
  ],
}
const UNIT: LibraryEntry = { id: 't-unit', definition }

function open() {
  const m = new K15Model()
  m.place('unit', UNIT, 0, 0, 12 * FT, 'RTU-1')
  const labels: string[] = []
  const view = () => {
    const part = m.head.elements.unit
    if (part?.kind !== 'part') throw new Error('the unit is placed')
    return <ControlPointsFields model={m.head} part={part} type={definition} canEdit onCommand={send} />
  }
  const send = (command: Command, label?: string): string | null => {
    m.ok(command)
    labels.push(label ?? '')
    screenView.rerender(view())
    return null
  }
  const screenView = render(view())
  const points = () => controlsIndexOf(m.head.elements).points.map((r) => r.point)
  return { m, labels, points, unmount: screenView.unmount }
}

test("a person adds, edits and deletes a device's points where the device is", () => {
  const { points, labels } = open()
  fireEvent.click(screen.getByTestId('control-point-add'))
  fireEvent.change(screen.getByLabelText('Point name'), { target: { value: 'Supply fan proof' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(points()).toEqual([expect.objectContaining({ name: 'Supply fan proof', tag: 'SFP', type: 'BI', hostId: 'unit' })])

  // The new point opens to edit, with every value a points list prints.
  const id = points()[0]!.id
  const editor = within(screen.getByTestId(`control-point-editor-${id}`))
  fireEvent.change(editor.getByLabelText('Controller terminal'), { target: { value: 'BI-2' } })
  fireEvent.change(editor.getByLabelText('Alarm limits'), { target: { value: 'Off for 30 s' } })
  fireEvent.click(editor.getByLabelText('On graphics'))
  fireEvent.click(editor.getByRole('button', { name: 'Save point' }))
  expect(points()[0]).toMatchObject({ terminal: 'BI-2', alarmLimits: 'Off for 30 s', graphic: true })
  expect(screen.getByText('Wired to RTU-1 BI-2')).toBeInTheDocument()

  fireEvent.click(screen.getByTestId(`control-point-delete-${id}`))
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
  expect(points()).toEqual([])
  expect(labels).toEqual(['add control point Supply fan proof', 'change control point SFP', 'delete control point SFP'])
})

test('a unit with no points offers the usual ones its sections call for', () => {
  const { points } = open()
  fireEvent.click(screen.getByTestId('control-point-add-usual'))
  expect(points().map((p) => p.name)).toEqual(expect.arrayContaining(['Supply fan start/stop', 'Supply fan proof', 'Occupied mode']))
  expect(points().every((p) => p.terminal === '' && p.setpoint === '')).toBe(true)
})

test('a point picked on the schematic or a list shows its device and the same fields', () => {
  const { m, points, unmount } = open()
  fireEvent.click(screen.getByTestId('control-point-add-usual'))
  const mode = points().find((p) => p.name === 'Occupied mode')!
  unmount()
  render(<ControlPointSection model={m.head} elementId={mode.id} canEdit={false} onCommand={() => null} />)
  expect(screen.getByText('RTU-1 · Network on RTU-1')).toBeInTheDocument()
  expect(screen.getByLabelText('Network object')).toBeDisabled()
})

test("deleting a device lists its points, to delete with it or to keep", () => {
  const confirm = jest.fn()
  const plan = { kind: 'dependents' as const, dependents: [], unlinked: [{ id: 'p', label: 'Control point SAT AI' }], canTakeAll: true, connections: 0, message: '' }
  act(() => void render(<DeleteConfirmDialog pending={{ title: 'RTU-1', plan }} onClose={() => {}} onConfirm={confirm} />))
  expect(screen.getByText('Control point SAT AI')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Delete it, keep these' }))
  expect(confirm).toHaveBeenLastCalledWith('disconnect')
  fireEvent.click(screen.getByTestId('delete-take-all'))
  expect(confirm).toHaveBeenLastCalledWith('cascade')
})
