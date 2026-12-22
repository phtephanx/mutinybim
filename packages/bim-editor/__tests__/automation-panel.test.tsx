// SPDX-License-Identifier: Apache-2.0
/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { createShowcaseDemoModel } from '@permitzip/bim-first-party/seed'
import { asElementId, executeCommand, withUpgradePolicy, type Command } from '@permitzip/bim-kernel'
import { controlsVersion, fieldLogCsv, POINT, reviewRtu, sequenceProgramOf, STEP } from '@permitzip/bim-pack-mechanical'
import { AutomationPanel } from '../src/editor/ventilation/AutomationPanel'

installFirstPartyAddOns()
const model = createShowcaseDemoModel('automation-panel')
const props = () => ({
  model, error: null, canEdit: true, levelId: null, levelName: null, selectedIds: ['rtu-1'], onClose: jest.fn(),
  onCommand: jest.fn(() => null), onOpenView: jest.fn(), onSelectSpace: jest.fn(), onOpenSpaces: jest.fn(),
})
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const tab = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))
const CO2 = 'seq-rtu-1-space.co2'
const all = reviewRtu(model.elements, 'rtu-1')!.points.length
const channel = () => screen.getByLabelText('ZCO2 channel')

it('locates linked records and opens only the selected unit’s drawings', () => {
  const p = props()
  render(<AutomationPanel {...p} />)
  expect(screen.getByText(all + '/' + all + ' assigned')).toBeVisible()
  expect(screen.getAllByText('2,000')).toHaveLength(2)
  expect(screen.getByText('0')).toBeVisible()
  fireEvent.click(screen.getByText(/^Served spaces/))
  expect(screen.getAllByText(/^Connected .* CFM$/)).toHaveLength(7)
  expect(screen.queryByText(/^Assumed .* CFM$/)).toBeNull()
  click('201 CONFERENCE')
  expect(p.onSelectSpace).toHaveBeenCalledWith('sp-201')
  click('ZTS-1')
  expect(p.onSelectSpace).toHaveBeenCalledWith('zts-1')
  click('Open RTU-1 Controls Schematic')
  expect(p.onOpenView).toHaveBeenCalledWith('view-bas-rtu')
  tab('Points')
  click('Open RTU-1 Control Points')
  expect(p.onOpenView).toHaveBeenCalledWith('view-bas-points')
  fireEvent.change(screen.getByLabelText('Supply unit'), { target: { value: screen.getByRole('option', { name: 'ERV-1' }).getAttribute('value') } })
  expect(screen.queryByText('Open RTU-1 Control Points')).toBeNull()
  for (const field of screen.queryAllByLabelText(/ channel$/)) expect(field).toBeDisabled()
  expect(p.onCommand).not.toHaveBeenCalled()
})

it('opens on the unit selected in the model, then the last one viewed, then the first', () => {
  const own = { ...model, modelId: 'automation-panel-units' }
  const unit = () => screen.getByRole('combobox', { name: 'Supply unit' })
  const open = (selectedIds: readonly string[]) => render(<AutomationPanel {...props()} model={own} selectedIds={selectedIds} initial="points" />)
  // Nothing viewed yet and no unit selected: the first.
  let ui = open(['ef-1'])
  expect(unit()).toHaveValue('rtu-1')
  ui.unmount()
  ui = open(['ba201-rtu'])
  expect(unit()).toHaveValue('ba201-rtu')
  expect(screen.getByLabelText('HT1 channel')).toHaveValue('BO4')
  ui.unmount()
  // A room, or two units at once, says nothing: the last one viewed.
  for (const ids of [[], ['sp-201'], ['rtu-1', 'erv-1', 'ba201-rtu']]) {
    ui = open(ids)
    expect(unit()).toHaveValue('ba201-rtu')
    ui.unmount()
  }
})

it('follows the selected unit while open, but never leaves an unsaved edit', () => {
  const p = props()
  const { rerender } = render(<AutomationPanel {...p} initial="points" />)
  const select = (id: string) => rerender(<AutomationPanel {...p} selectedIds={[id]} initial="points" />)
  const unit = () => screen.getByRole('combobox', { name: 'Supply unit' })
  select('ba201-rtu')
  expect(unit()).toHaveValue('ba201-rtu')
  // The list still answers until the selection changes again.
  fireEvent.change(unit(), { target: { value: 'rtu-1' } })
  expect(unit()).toHaveValue('rtu-1')
  fireEvent.change(channel(), { target: { value: 'AI8' } })
  select('rtu-1')
  select('ba201-rtu')
  expect(unit()).toHaveValue('rtu-1')
  click('Discard')
  select('rtu-1')
  tab('Sequence')
  click('Edit Supply fan')
  fireEvent.change(screen.getByLabelText('Step text'), { target: { value: 'Mine' } })
  select('ba201-rtu')
  expect(screen.getByLabelText('Step text')).toHaveValue('Mine')
  click('Discard step')
  expect(unit()).toHaveValue('ba201-rtu')
})

it('retains a refused assignment, submits a corrected one through the host and shows saved state', () => {
  let current = model
  const submit = jest.fn((command: Command) => {
    const result = executeCommand(current, command)
    if (!result.ok) return result.error.message
    current = result.model
    return null
  })
  const p = { ...props(), onCommand: submit }
  const { rerender } = render(<AutomationPanel {...p} initial="points" />)
  expect(channel()).toHaveValue('AI3')
  fireEvent.change(channel(), { target: { value: 'AI2' } })
  expect(screen.getByText('Download CSV')).toBeDisabled()
  expect(submit).not.toHaveBeenCalled()
  click('Save changes')
  expect(screen.getByRole('alert')).toHaveTextContent('already assigned')
  expect(channel()).toHaveValue('AI2')
  expect(current).toBe(model)
  fireEvent.change(channel(), { target: { value: 'ai8' } })
  click('Save changes')
  expect(submit.mock.calls[1]?.[0]).toEqual({
    type: 'mechanical.configure_rtu', equipmentId: 'rtu-1', controllerId: 'ddc-1', expectedVersion: controlsVersion(model.elements, 'rtu-1'), changes: { channels: { [CO2]: 'AI8' } },
  })
  rerender(<AutomationPanel {...p} model={current} initial="points" />)
  expect(screen.getByText(all + '/' + all + ' assigned')).toBeVisible()
  expect(channel()).toHaveValue('AI8')
  expect(screen.getByText('Download CSV')).toBeEnabled()
  expect(reviewRtu(current.elements, 'rtu-1')?.csv).toContain('"AI8"')
})

it('keeps editing disabled during a block while allowing offline tests without a write', () => {
  const p = props()
  render(<AutomationPanel {...p} canEdit={false} blockedReason="Read-only branch" initial="points" />)
  expect(screen.getByText('Read-only branch')).toBeVisible()
  expect(channel()).toBeDisabled()
  tab('System')
  expect(screen.getByLabelText('Controller network')).toBeDisabled()
  expect(screen.getByLabelText('Room sensor and control space')).toBeDisabled()
  tab('Sequence')
  expect(screen.getByText(/Prove airflow at/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Edit Supply fan' })).toBeDisabled()
  click('Check fan proof')
  expect(screen.getByText('inconclusive')).toBeVisible()
  const feedback = screen.getByLabelText(/Independent feedback/)
  fireEvent.change(feedback, { target: { value: 'off' } })
  expect(screen.getByText('pending')).toBeVisible()
  fireEvent.click(screen.getByRole('switch', { name: 'Proof delay elapsed' }))
  expect(screen.getByText('mismatch')).toBeVisible()
  fireEvent.change(feedback, { target: { value: 'on' } })
  expect(screen.getByText('pass')).toBeVisible()
  tab('BACnet')
  expect(screen.getByLabelText('BACnet device ID')).toBeDisabled()
  expect(screen.getByLabelText('ZCO2 instance')).toBeDisabled()
  expect(screen.getByText('BACnet CSV')).toBeEnabled()
  tab('Commissioning')
  expect(screen.getByLabelText('Checklist category')).toBeEnabled()
  expect(screen.getByLabelText('Witness')).toBeDisabled()
  expect(screen.getByLabelText('Field observation')).toBeDisabled()
  expect(screen.getByText('Save field check')).toBeDisabled()
  expect(p.onCommand).not.toHaveBeenCalled()
})

it('blocks a pending save when permission changes and keeps a discard path', () => {
  const p = props()
  const { rerender } = render(<AutomationPanel {...p} />)
  fireEvent.change(screen.getByLabelText('Controller network'), { target: { value: 'New bus' } })
  rerender(<AutomationPanel {...p} blockedReason="Edit grant expired" />)
  expect(screen.getByText('Save changes')).toBeDisabled()
  click('Discard')
  expect(screen.getByLabelText('Controller network')).toHaveValue('BAS-01')
  expect(p.onCommand).not.toHaveBeenCalled()
})

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

function editable() {
  let current = model
  const submit = jest.fn((command: Command) => {
    // The isolated kernel defaults to a legacy peer. Simulate a host that stores field tests.
    const saved = withUpgradePolicy(() => true, () => executeCommand(current, command))
    if (!saved.ok) return saved.error.message
    current = saved.model
    return null
  })
  const p = { ...props(), onCommand: submit }
  const ui = render(<AutomationPanel {...p} />)
  return {
    submit,
    show: () => ui.rerender(<AutomationPanel {...p} model={current} />),
    read: () => reviewRtu(current.elements, 'rtu-1')!,
    program: () => sequenceProgramOf(current.elements, 'rtu-1')!,
  }
}

it('maps BACnet objects independently of physical I/O and validates every pending number', () => {
  const { submit, show, read } = editable()
  tab('BACnet')
  expect(screen.getByLabelText('BACnet device ID')).toHaveValue(1001)
  expect(screen.getByLabelText('ZCO2 instance')).toHaveValue(3)
  change('BACnet device ID', '4194303')
  expect(screen.getByText('Save changes')).toBeDisabled()
  change('BACnet device ID', '1200')
  change('ZCO2 instance', '1')
  expect(screen.getByText('BACnet CSV')).toBeDisabled()
  click('Save changes')
  expect(screen.getByRole('alert')).toHaveTextContent('already assigned')
  expect(read().bacnet.deviceId).toBe(1001)
  change('ZCO2 instance', '0')
  click('Save changes')
  show()
  expect(submit.mock.calls[1]?.[0]).toMatchObject({
    type: 'mechanical.configure_rtu', changes: { bacnet: { deviceId: 1200, instances: { [CO2]: 0 } } },
  })
  expect(read().bacnet.points.find(point => point.tag === 'ZCO2')).toMatchObject({ channel: 'AI3', instance: 0 })
  expect(screen.getByLabelText('ZCO2 instance')).toHaveValue(0)
  expect(screen.getByText('BACnet CSV')).toBeEnabled()
  expect(read().bacnet.csv).toContain('"1200"')
  expect(read().csv).not.toContain('"1200"')
})

it('keeps the selected simulation across alarms and trends, without recording field evidence', () => {
  const p = props()
  render(<AutomationPanel {...p} initial="proof" />)
  click('Expand automation')
  expect(screen.getByRole('dialog')).toBeVisible()
  tab('Scenarios')
  const scenario = screen.getByLabelText<HTMLSelectElement>('Offline scenario')
  expect(scenario.options.length).toBeGreaterThan(1)
  const selection = 'fan-failure'
  change('Offline scenario', selection)
  expect(screen.getByText('Step history')).toBeVisible()
  expect(screen.getByText('Offline result')).toBeVisible()
  tab('Alarms')
  expect(screen.getByLabelText('Offline scenario')).toHaveValue(selection)
  expect(screen.getByText('Event history')).toBeVisible()
  const events = screen.getByRole('list', { name: 'Simulated alarm events' })
  expect(events).toHaveTextContent(/30 s.*FAN-START.*active/)
  expect(events).toHaveTextContent(/35 s.*FAN-START.*normal/)
  tab('Trends')
  expect(screen.getByLabelText('Offline scenario')).toHaveValue(selection)
  change('Offline scenario', 'trends')
  change('Trend point', 'SAT')
  const samples = screen.getByRole('table', { name: 'Simulated readings for SAT' })
  expect(samples).toHaveTextContent(/10 s.*No reading/)
  expect(samples).toHaveTextContent(/600 s.*59/)
  expect(screen.getByText('Quality')).toBeVisible()
  tab('Commissioning')
  expect(screen.getByText('No field observations recorded.')).toBeVisible()
  expect(screen.getByLabelText('Observed result')).toHaveValue('')
  expect(p.onCommand).not.toHaveBeenCalled()
})

function enterObservation(result: 'pass' | 'fail', note: string) {
  change('Witness', 'Demo technician')
  change('Field test date', '2026-10-20')
  change('Observed result', result)
  change('Field observation', note)
}

it('prints the unit’s own steps and edits their words, not the values in them', () => {
  const { show, submit, program } = editable()
  tab('Sequence')
  const fan = program().steps.find(s => s.step.starter === 'supply_fan')!
  expect(screen.getByText(fan.text)).toBeVisible()
  expect(fan.text).toMatch(/for 10 s/)
  click('Edit ' + fan.step.title)
  expect(screen.getByLabelText('Step text')).toHaveValue(fan.step.text)
  change('Step text', 'Prove the fan for {proof.setpoint}.')
  click('Save step')
  show()
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ type: 'set_element_values', elementIds: [fan.step.id], values: { [STEP.text]: 'Prove the fan for {proof.setpoint}.' } })
  expect(screen.getByText('Prove the fan for 10 s.')).toBeVisible()
  click('Edit ' + fan.step.title)
  change('Step text', 'Prove the fan for {proof.setpoint')
  click('Save step')
  expect(screen.getByRole('alert')).toHaveTextContent(/closing/)
  click('Discard step')
  expect(screen.getByText('Prove the fan for 10 s.')).toBeVisible()
})

it('lists alarms with the marks and limits of the unit’s own points', () => {
  const { program } = editable()
  tab('Alarms')
  const alarm = program().alarms.find(a => a.key === 'fan_start')!
  expect(alarm.trigger).toMatch(/30 s/)
  expect(screen.getByText(alarm.trigger)).toBeVisible()
})

it('retains field history across a failed observation, retest and later design edit', () => {
  const { show, program, submit } = editable()
  tab('Commissioning')
  change('Field checklist', 'fan_failure')
  const test = () => program().tests.find(t => t.key === 'fan_failure')!
  const { basis } = test()
  expect(screen.getByText('Save field check')).toBeDisabled()
  enterObservation('fail', '  ')
  expect(screen.getByText('Save field check')).toBeDisabled()
  change('Field observation', 'Synthetic failure')
  click('Save field check')
  show()
  expect(submit.mock.calls[0]?.[0]).toMatchObject({
    type: 'mechanical.record_sequence_test', unitId: 'rtu-1', basis,
    testKey: 'fan_failure', result: 'fail', observation: 'Synthetic failure',
  })
  expect(test().status).toBe('fail')
  enterObservation('pass', 'Synthetic correction')
  click('Save retest')
  show()
  expect(test().status).toBe('pass')
  expect(screen.getByText('Synthetic correction')).toBeVisible()
  expect(screen.getByText('Synthetic failure')).toBeVisible()
  expect(submit({ type: 'set_element_values', elementIds: [asElementId('seq-rtu-1-supply_fan.proof_delay')], values: { [POINT.setpoint]: '20' } })).toBeNull()
  show()
  expect(test().status).toBe('retest')
  expect(screen.getAllByText('Earlier design')).toHaveLength(2)
})

it('blocks a field draft whose design changed under it', () => {
  const { submit, show } = editable()
  tab('Commissioning')
  change('Checklist category', 'Readiness')
  change('Field checklist', 'balance')
  enterObservation('fail', 'An earlier design')
  expect(submit({ type: 'set_parameters', id: 'sd-1', scope: 'instance', values: { airflow: 500 } })).toBeNull()
  show()
  expect(screen.getByText('Save field check')).toBeDisabled()
  expect(screen.getByText(/design changed/)).toBeVisible()
  click('Discard')
  expect(screen.getByLabelText('Field observation')).toHaveValue('')
  expect(submit).toHaveBeenCalledTimes(1)
})

it('groups every field check, records point checks and exports the saved log separately', async () => {
  const { show, read, program, submit } = editable()
  const { tests } = program()
  tab('Commissioning')
  expect(screen.getByText('0/' + tests.length + ' passed')).toBeVisible()
  for (const group of ['Readiness', 'Functional', 'Turnover', 'Point check']) {
    change('Checklist category', group)
    const field = screen.getByLabelText<HTMLSelectElement>('Field checklist')
    const keys = tests.filter(t => t.category === group).map(t => t.key)
    expect(keys.length).toBeGreaterThan(0)
    expect(Array.from(field.options, option => option.value)).toEqual(keys)
  }
  const co2 = 'point_seq-rtu-1-space.co2'
  change('Field checklist', co2)
  enterObservation('pass', 'Synthetic verification of the CO2 sensor')
  expect(screen.getByText('Download field log')).toBeDisabled()
  expect(screen.getByLabelText('Checklist category')).toBeDisabled()
  click('Save field check')
  show()
  expect(submit.mock.calls[0]?.[0]).toMatchObject({ type: 'mechanical.record_sequence_test', testKey: co2 })
  expect(screen.getByText('1/' + tests.length + ' passed')).toBeVisible()
  const { bacnet, csv } = read()
  const log = fieldLogCsv(program())
  expect(log).toContain('Synthetic verification of the CO2 sensor')
  const files: string[] = []
  const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
  const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  const download = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    files.push(this.download)
  })
  const create = jest.fn((_blob: Blob) => 'blob:sample')
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() })
  try {
    click('Download field log')
    tab('BACnet')
    click('BACnet CSV')
    tab('Points')
    click('Download CSV')
    expect(files).toEqual(['RTU-1-field-log.csv', 'RTU-1-bacnet.csv', 'RTU-1-points.csv'])
    const contents = await Promise.all(create.mock.calls.map(([blob]) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(blob)
    })))
    expect(contents).toEqual([log, bacnet.csv, csv])
  } finally {
    download.mockRestore()
    if (originalCreate) Object.defineProperty(URL, 'createObjectURL', originalCreate)
    else Reflect.deleteProperty(URL, 'createObjectURL')
    if (originalRevoke) Object.defineProperty(URL, 'revokeObjectURL', originalRevoke)
    else Reflect.deleteProperty(URL, 'revokeObjectURL')
  }
})

it('creates a coordinated set as one undo step, then opens the new views', () => {
  const p = props()
  let current = model
  const onCommand = jest.fn((command: Command) => {
    // The isolated kernel defaults to a legacy peer. Simulate a host supporting these diagram kinds.
    const result = withUpgradePolicy(() => true, () => executeCommand(current, command))
    if (!result.ok) throw new Error(result.error.message)
    current = result.model
    return null
  })
  const ui = render(<AutomationPanel {...p} onCommand={onCommand} />)
  click('BA-101 · Control flow')
  expect(p.onOpenView).toHaveBeenCalledWith('view-ba101')
  expect(screen.queryByText('Generate five sheets')).toBeNull()
  const number = screen.getByLabelText('Start at BA')
  fireEvent.change(number, { target: { value: '102' } })
  expect(screen.getByText(/conflicts with/)).toBeVisible()
  fireEvent.change(number, { target: { value: '301' } })
  click('Generate five sheets')
  expect(onCommand).toHaveBeenCalledTimes(1)
  expect(onCommand.mock.calls[0]?.[0]).toMatchObject({ type: 'batch_edits' })
  expect(current.elements['sheet-ba304']).toMatchObject({ kind: 'sheet', number: 'BA-304' })
  ui.rerender(<AutomationPanel {...p} model={current} onCommand={onCommand} />)
  click('BA-304 · BACnet and trends')
  expect(p.onOpenView).toHaveBeenCalledWith('view-ba304')
  fireEvent.change(number, { target: { value: '401' } })
  ui.rerender(<AutomationPanel {...p} canEdit={false} model={current} onCommand={onCommand} />)
  expect(screen.getByRole('button', { name: 'Generate five sheets' })).toBeDisabled()
})

it('stores independent proof and exhaust assignments with the unit', () => {
  const p = props()
  render(<AutomationPanel {...p} />)
  const method = screen.getByLabelText('Independent supply fan proof')
  expect(method).toHaveValue('differential-pressure')
  fireEvent.change(method, { target: { value: 'airflow-switch' } })
  fireEvent.change(screen.getByLabelText('Interlocked exhaust fan'), { target: { value: '' } })
  click('Save changes')
  expect(p.onCommand).toHaveBeenCalledWith(expect.objectContaining({
    changes: { fanProof: 'airflow-switch', exhaustId: '' },
  }), 'Update rooftop controls')
})
