import { fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, asElementId, asRevision, planCommit, validateModel, type Command, type ModelState, type RunSegment } from '@permitzip/bim-kernel'
import { RunTopHeightForm } from '../src/editor/RunMoveForm'

const riser: RunSegment = {
  id: asElementId('riser'), version: 1, authoredRev: {}, kind: 'run_segment',
  systemId: asElementId('supply'), levelId: asElementId('floor'), domain: 'duct',
  size: { shape: 'round', diameter: 150 }, flow: 0, branches: [], links: {},
  start: { x: 0, y: 0, z: 0 }, end: { x: 0, y: 0, z: 1800 },
}

test('submitting the rounded display height leaves the exact riser height alone', () => {
  const command = jest.fn(() => null)
  render(<RunTopHeightForm element={riser} canEdit onCommand={command} />)
  expect(screen.getByLabelText('Top height (ft)')).toHaveValue('5.91')
  fireEvent.click(screen.getByText('Set top height'))
  expect(command).not.toHaveBeenCalled()
  expect(screen.getByRole('alert')).toHaveTextContent('already at')
})

test('an edited height moves the upper grip from its exact position, even for a downward run', () => {
  const command = jest.fn(() => null)
  const downward = { ...riser, start: riser.end, end: riser.start }
  render(<RunTopHeightForm element={downward} canEdit onCommand={command} />)
  fireEvent.change(screen.getByLabelText('Top height (ft)'), { target: { value: '6' } })
  fireEvent.click(screen.getByText('Set top height'))
  expect(command).toHaveBeenCalledWith({
    type: 'drag_run', elementId: riser.id, grip: 'start', delta: { x: 0, y: 0, z: 28.8 },
  })
})

test('retyping the displayed height is an intentional edit', () => {
  const command = jest.fn(() => null)
  render(<RunTopHeightForm element={riser} canEdit onCommand={command} />)
  const input = screen.getByLabelText('Top height (ft)')
  fireEvent.change(input, { target: { value: '6' } })
  fireEvent.change(input, { target: { value: '5.91' } })
  fireEvent.click(screen.getByText('Set top height'))
  expect(command).toHaveBeenCalledWith({
    type: 'drag_run', elementId: riser.id, grip: 'end', delta: { x: 0, y: 0, z: 1.368 },
  })
})

test('only an intentional change moves the upper elbow and connected run, using the model tolerance', () => {
  let model: ModelState = { modelId: 'duct', revision: asRevision(0), elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem: 'metric' } }
  const commit = (command: Command) => {
    const decision = planCommit(model, [], {
      idempotencyKey: `run-${model.revision}`, baseRevision: model.revision, actor: { id: 'editor', name: 'Editor', kind: 'human' }, command,
    }, () => new Date(0).toISOString())
    if (!decision.ok) return decision.error.message
    model = decision.model
    return null
  }
  expect(commit({ type: 'create_level', levelId: 'floor', name: 'Floor', elevationMm: 0 })).toBeNull()
  expect(commit({
    type: 'route_run', idPrefix: 'z', levelId: 'floor', domain: 'duct', size: riser.size, elevationMm: 400,
    system: { id: 'supply', kind: 'supply_air', name: 'Supply air' },
    points: [{ x: 0, y: 0 }, { x: 3000, y: 0, elevationMm: 1800 }, { x: 6000, y: 0 }],
  })).toBeNull()
  const before = model
  const vertical = before.elements['z-s2']
  if (vertical?.kind !== 'run_segment') throw new Error('Missing vertical leg')
  render(<RunTopHeightForm element={vertical} units="metric" canEdit onCommand={commit} />)
  const input = screen.getByLabelText('Top height (mm)')
  expect(input).toHaveValue('1800')
  const submit = () => fireEvent.click(screen.getByText('Set top height'))
  submit()
  expect(model).toBe(before)
  expect(screen.getByRole('alert')).toHaveTextContent('already at')
  fireEvent.change(input, { target: { value: '1800.25' } })
  expect(screen.queryByRole('alert')).toBeNull()
  submit()
  expect(screen.getByRole('alert')).toHaveTextContent('Drag it further')
  expect(model).toBe(before)
  fireEvent.change(input, { target: { value: '1800.75' } })
  submit()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(model.elements['z-s1']).toEqual(before.elements['z-s1'])
  expect(model.elements['z-s2']).toMatchObject({ start: vertical.start, end: { z: 1800.75 } })
  expect(model.elements['z-s3']).toMatchObject({ start: { z: 1800.75 }, end: { z: 1800.75 } })
  expect(validateModel(model)).toEqual([])
})

test('a pending height cannot dispatch after editing is disabled', () => {
  const command = jest.fn(() => null)
  const { rerender } = render(<RunTopHeightForm element={riser} canEdit onCommand={command} />)
  fireEvent.change(screen.getByLabelText('Top height (ft)'), { target: { value: '6' } })
  rerender(<RunTopHeightForm element={riser} canEdit={false} onCommand={command} />)
  fireEvent.submit(screen.getByTestId('run-top-height'))
  expect(command).not.toHaveBeenCalled()
})
