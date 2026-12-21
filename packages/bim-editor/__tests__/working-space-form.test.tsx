import { fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, asElementId, asRevision, partDefinition, type PartInstance } from '@permitzip/bim-kernel'
import { WorkingSpaceForm } from '../src/editor/electrical/WorkingSpaceForm'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost, jsonAnswer } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'

it('preserves the working face, shift and custom depth until the engineer changes the factor', async () => {
  const local = createLocalEditorHost({ authorityUrl: 'ws://localhost:9000' })
  const host = { ...local, data: { ...local.data, codeAdoption: { read: async () => jsonAnswer({
    adopted_codes: [{ discipline: 'electrical', instrument: 'NEC', code_name: 'NEC', edition: '2023', status: 'confirmed' }],
  }) } } }
  const model = { modelId: 'demo', revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  const type = partDefinition('Test panel', {
    typeName: 'Wide', category: 'electrical_equipment', geometry: [{ kind: 'box', center: [0, 0, 0], size: [1200, 300, 900] }],
    typeParams: [], typeValues: {}, instanceParams: [], tagFields: ['mark'], connectors: [],
    source: { kind: 'builtin', libraryVersion: '1' }, symbol: [],
    clearances: [{ id: 'working_space', name: 'Access', purpose: 'working_space', face: 'left', depth: 914.4 }],
  })
  const basis = { code: 'nec_110_26', edition: '2023', voltageToGround: 120, condition: 1, depthMultiplier: 3 } as const
  const part: PartInstance = {
    id: asElementId('panel'), typeId: asElementId('panel-type'), levelId: asElementId('L1'), values: {}, kind: 'part',
    version: 1, authoredRev: {}, position: { x: 0, y: 0 }, rotationDeg: 0, offsetMm: 0, mark: 'P1',
    clearances: { working_space: { basis, depth: 2743.2, offset: 45 } },
  }
  const send = jest.fn()
  render(<EditorHostProvider host={host}><TooltipProvider>
    <WorkingSpaceForm projectId="demo" model={model} part={part} type={type} disabledReason={null} send={send} />
  </TooltipProvider></EditorHostProvider>)
  await screen.findByText(/NEC 2023 \(Code Study/)
  const depth = screen.getByLabelText('Depth multiplier')
  expect(depth).toHaveValue(3)
  const submit = screen.getByTestId('working-space-add')
  fireEvent.click(submit)
  expect(send.mock.calls[0]?.[0]).toMatchObject({ type: 'set_part_clearances', scope: 'instance', id: 'panel',
    overrides: { working_space: { basis, face: 'left', name: 'Access', width: 1200, depth: 2743.2, offset: 45 } } })
  fireEvent.change(depth, { target: { value: '1.5' } })
  fireEvent.click(submit)
  expect(send.mock.calls[1]?.[0].overrides.working_space).toMatchObject({ basis: { ...basis, depthMultiplier: 1.5 },
    face: 'left', width: 1200, depth: 1371.6, offset: 45 })
  fireEvent.change(depth, { target: { value: '4' } })
  fireEvent.click(submit)
  expect(screen.getByRole('alert')).toHaveTextContent('from 1 to 3')
  expect(send).toHaveBeenCalledTimes(2)
})
