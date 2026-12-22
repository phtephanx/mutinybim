// SPDX-License-Identifier: Apache-2.0
/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { createShowcaseDemoModel } from '@permitzip/bim-first-party/seed'
import { executeCommand, type Command } from '@permitzip/bim-kernel'
import { ScheduleProperties } from '../src/editor/electrical/schedules/ScheduleProperties'
import { FormScheduleViewer } from '../src/editor/schedules/FormScheduleViewer'
import { NewScheduleWindow } from '../src/editor/schedules/NewListScheduleDialog'
import { TooltipProvider } from '../src/ui/tooltip'

installFirstPartyAddOns()
const model = createShowcaseDemoModel('bound-subject-forms')
const examples = [
  ['view-bas-points', 'mechanical.rtu_points', 'Points', '2.7 mm'],
  ['view-bas-air', 'mechanical.rtu_spaces', 'System', '2.7 mm'],
  ['view-bas-proof', 'mechanical.rtu_proof', 'Proof', '2.7 mm'],
  ['view-bas-sequence', 'mechanical.rtu_sequence', 'Sequence', '3.5 mm'],
  ['view-bas-bacnet', 'mechanical.rtu_bacnet', 'BACnet', '3.5 mm'],
  ['view-bas-alarms', 'mechanical.rtu_alarms', 'Alarms', '3.5 mm'],
  ['view-bas-commissioning', 'mechanical.rtu_commissioning', 'Commissioning', '3.5 mm'],
] as const

function open(id: string) {
  const view = model.elements[id]
  if (view?.kind !== 'view' || !view.props?.formSchedule) throw new Error('Missing test form')
  const form = view.props.formSchedule
  const submit = jest.fn(() => null)
  const onOpen = jest.fn(() => true)
  const templates = { status: 'ready' as const, canWrite: false, problem: null, firm: [], firmDefault: () => null, save: jest.fn() }
  render(<TooltipProvider>
    <ScheduleProperties model={model} view={view} def={form} templates={templates} canEdit blockedReason="" submit={submit} onEditTemplate={jest.fn()} />
    <FormScheduleViewer view={view} model={model} form={form} submit={submit} editBlocked={null} onOpenFormEditor={onOpen} onShowInModel={jest.fn()} />
  </TooltipProvider>)
  return { submit, onOpen }
}

it.each(examples)('uses the registered subject and read-only instructions in %s', (id, kind, section, textSize) => {
  const { submit } = open(id)
  const picker = screen.getByLabelText('Rooftop unit')
  expect(picker).toHaveValue('rtu-1')
  expect(screen.getByText(textSize)).toBeVisible()
  expect(screen.getByText(new RegExp('Building Automation under ' + section))).toBeVisible()
  expect(screen.queryByText(/No longer in the model|Switchboard or transformer|Demand figures|Click a cell to edit|Edit circuits/)).toBeNull()
  expect(screen.queryByTestId(/^form-cell-edit-/)).toBeNull()
  fireEvent.change(picker, { target: { value: 'm403-erv' } })
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    type: 'set_view_properties', viewId: id, props: { formSchedule: expect.objectContaining({ kind, elementId: 'm403-erv' }) },
  }), expect.any(String))
})

it.each(examples)('creates %s for the selected unit without an electrical workflow', (_id, kind) => {
  const submit = jest.fn((command: Command) => {
    const result = executeCommand(model, command)
    if (!result.ok) throw new Error(result.error.message)
    return null
  })
  const created = jest.fn()
  render(<NewScheduleWindow model={model} initialCategory="mechanical_equipment" initialPick={'form:' + kind}
    submit={submit} onCreated={created} onClose={jest.fn()} />)
  const create = screen.getByTestId('list-schedule-create')
  expect(create).toBeDisabled()
  expect(screen.queryByText('Demand figures')).toBeNull()
  fireEvent.change(screen.getByLabelText('Rooftop unit'), { target: { value: 'rtu-1' } })
  expect(screen.getByTestId<HTMLInputElement>('list-schedule-name').value).toMatch(/^RTU-1 /)
  expect(create).toBeEnabled()
  fireEvent.click(create)
  const cmd = submit.mock.calls[0]?.[0]
  if (cmd?.type !== 'batch_documents') throw new Error('Expected a new sheet and form')
  expect(cmd.commands[0]).toMatchObject({ type: 'create_sheet', name: 'Schedules' })
  const view = cmd.commands.find(c => c.type === 'create_view')
  if (view?.type !== 'create_view') throw new Error('Missing form view')
  expect(view.props?.formSchedule).toMatchObject({ kind, elementId: 'rtu-1' })
  expect(view.props?.formSchedule?.rules).toBeUndefined()
  expect(created).toHaveBeenCalled()
})

it('keeps circuit editing and demand settings on a panel schedule', () => {
  const { onOpen } = open('view-sched-hp1')
  expect(screen.getByText('Demand figures')).toBeVisible()
  fireEvent.click(screen.getByTestId('model-schedule-open-form'))
  expect(onOpen).toHaveBeenCalledWith('panel', 'hp-1')
})
