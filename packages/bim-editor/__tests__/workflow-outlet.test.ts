import { WorkflowOutlet } from '../src/editor/contributions/host-slots'

test('a retained ribbon action forwards arguments to the current workflow and returns its result', () => {
  type Workflow = { selection: { label: (prefix: string, id: number) => string } }
  const outlet = new WorkflowOutlet<Workflow, Workflow>(workflow => workflow)
  outlet.publish({ selection: { label: () => 'old' } })
  const actions = outlet.data()
  outlet.publish({ selection: { label: (prefix, id) => prefix + id } })
  expect(outlet.data()).toBe(actions)
  expect(actions?.selection.label('wall-', 3)).toBe('wall-3')
})
