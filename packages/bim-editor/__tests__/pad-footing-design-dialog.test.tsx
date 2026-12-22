/** @jest-environment jsdom */
/**
 * The Design pad footing dialog end to end on a real model: inputs, Auto Design,
 * the confirmation, Apply as one batch (the footing resized in place), save and
 * reopen through JSON, the inputs restored from the stored calc record, a hand
 * edit, the stale flag, Recheck and a second apply. Synthetic data only.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, elementsFromRows, type BimElement, type Command, type ModelState, type Revision } from '@permitzip/bim-kernel'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { padCalcRecordFor, readAnchorAssembly } from '@permitzip/bim-pack-structural'
import { Log } from '../../bim-kernel/__tests__/a13a-fixtures'
import { PadFootingDesignDialog } from '../src/editor/structural/PadFootingDesignDialog'
import { resolvePadTarget, type PadTarget } from '../src/editor/structural/pad-footing-design'

beforeAll(() => installFirstPartyAddOns())

const NOW = '2026-12-21T12:00:00.000Z'
/** Save and reopen: the rows through JSON, as the hosted file store writes and reads them. */
const reopen = (head: ModelState): ModelState => ({ ...head, elements: elementsFromRows(JSON.parse(JSON.stringify(Object.values(head.elements))) as BimElement[]), connections: JSON.parse(JSON.stringify(head.connections)) as ModelState['connections'] })

function startModel(): Log {
  const log = new Log({ modelId: 'pad-dialog', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS })
  log.ok({ type: 'create_level', levelId: 'L1', name: 'Level 1', elevationMm: 0 } as never)
  log.ok({ type: 'create_element', elementId: 'c1', levelId: 'L1', kind: 'column', placement: { kind: 'point', position: { x: 3048, y: 6096 } }, size: { widthMm: 250, depthMm: 250, heightMm: 3658 }, values: { 'struct.section': 'W10X33', mark: 'C1' } } as never)
  log.ok({ type: 'create_element', elementId: 'f1', levelId: 'L1', kind: 'component', category: 'footing', classId: 'struct.footing_pad', baseOffsetMm: -(1.5 + 1.125) * 25.4, placement: { kind: 'point', position: { x: 3048, y: 6096 } }, size: { widthMm: 1500, depthMm: 1500 }, values: { 'struct.footing_thickness_mm': 457.2, mark: 'F1' } } as never)
  log.ok({ type: 'set_element_supports', elementId: 'f1', supports: ['c1'] } as never)
  return log
}

const submitTo = (log: Log) => jest.fn((command: Command) => {
  const r = log.submit(JSON.parse(JSON.stringify(command)) as never)
  return r.ok ? null : r.message
})

function open(model: ModelState, target: PadTarget, submit: ReturnType<typeof submitTo>) {
  return render(<PadFootingDesignDialog open onOpenChange={jest.fn()} model={model} target={target} editBlocked={null} submit={submit} now={() => NOW} />)
}
const showTab = (name: RegExp) => fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0, ctrlKey: false })
const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } })

function fillInputs() {
  type('pad-soil-allowable_bearing', '3000')
  type('pad-soil-bearing_basis', 'gross')
  type('pad-soil-friction_coefficient', '0.35')
  type('pad-soil-unit_weight', '120')
  type('pad-soil-embedment_depth', '4')
  type('pad-soil-groundwater', 'none')
  type('pad-materials-fc', '4000')
  type('pad-materials-fy', '60000')
  type('pad-materials-plate_grade', 'A36')
  type('pad-materials-rod_grade', 'F1554-36')
  // Checked W10X33 dimensions: the catalogue row alone leaves the run UNVERIFIED.
  type('pad-column-d', '9.73')
  type('pad-column-bf', '7.96')
  type('pad-column-tf', '0.435')
  type('pad-column-tw', '0.29')
  type('pad-plate-grout_thickness', '1.5')
  type('pad-anchors-diameter', '0.75')
  type('pad-anchors-embedment', '12')
  type('pad-anchors-hole_diameter', '1.3125')
  type('pad-anchors-shear_transfer', 'friction')
  showTab(/Reaction sets/)
  fireEvent.click(screen.getByTestId('pad-add-service'))
  fireEvent.click(screen.getByTestId('pad-add-strength'))
  for (const [i, p] of [[0, '200'], [1, '280']] as const) {
    type(`pad-reaction-${i}-compression`, p)
    for (const k of ['uplift', 'vx', 'vy', 'mx', 'my', 'torsion']) type(`pad-reaction-${i}-${k}`, '0')
  }
}

describe('Design pad footing dialog', () => {
  it('resolves the column, footing and base plate assembly from any of the three', () => {
    const log = startModel()
    expect(resolvePadTarget(log.head, ['f1'])).toEqual({ column: 'c1', footing: 'f1', anchorAssembly: null })
    expect(resolvePadTarget(log.head, ['c1'])).toEqual({ column: 'c1', footing: 'f1', anchorAssembly: null })
    expect(resolvePadTarget(log.head, ['L1'])).toEqual({ refused: expect.stringContaining('select a pad footing') })
    expect(resolvePadTarget(log.head, [])).toEqual({ refused: expect.stringContaining('Select a pad footing') })
  })

  it('never takes a blank moment or uplift as zero', () => {
    const log = startModel()
    const submit = submitTo(log)
    open(log.head, { column: 'c1', footing: 'f1', anchorAssembly: null }, submit)
    fillInputs()
    type('pad-reaction-1-mx', '')
    fireEvent.click(screen.getByTestId('pad-auto'))
    expect(screen.getByTestId('pad-refusal')).toHaveTextContent('Moment Mx is blank. Enter 0 where there is none.')
    expect(submit).not.toHaveBeenCalled()
  })

  it('invalidates previews on changed loads, added reactions, soil edits and a newer revision', () => {
    const log = startModel()
    const submit = submitTo(log)
    const target = resolvePadTarget(log.head, ['f1']) as PadTarget
    const view = open(log.head, target, submit)
    fillInputs()
    const calculate = () => fireEvent.click(screen.getByTestId('pad-auto'))
    calculate()
    expect(screen.getByTestId('pad-check-osha_rods')).toHaveTextContent('Unverified')
    showTab(/Reaction sets/)
    type('pad-reaction-0-compression', '210')
    expect(screen.getByTestId('pad-apply')).toBeDisabled()
    calculate()
    showTab(/Inputs/)
    type('pad-soil-allowable_bearing', '2750')
    expect(screen.getByTestId('pad-apply')).toBeDisabled()
    calculate()
    fireEvent.click(screen.getByTestId('pad-apply'))
    expect(screen.getByTestId('pad-confirm')).toBeInTheDocument()
    const changed = { ...log.head, revision: (log.head.revision + 1) as Revision }
    view.rerender(<PadFootingDesignDialog open onOpenChange={jest.fn()} model={changed} target={target} editBlocked={null} submit={submit} />)
    expect(screen.queryByTestId('pad-confirm')).toBeNull()
    expect(screen.getByTestId('pad-apply')).toBeDisabled()
    calculate()
    showTab(/Reaction sets/)
    fireEvent.click(screen.getByTestId('pad-add-service'))
    expect(screen.getByTestId('pad-apply')).toBeDisabled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('designs, confirms, applies in place, survives save and reopen, goes stale after an edit and rechecks', () => {
    const log = startModel()
    const submit = submitTo(log)
    const target = resolvePadTarget(log.head, ['f1']) as PadTarget
    const first = open(log.head, target, submit)
    fillInputs()
    fireEvent.click(screen.getByTestId('pad-auto'))
    expect(screen.getByTestId('pad-status')).toHaveTextContent('UNVERIFIED')
    expect(screen.getByTestId('pad-governing')).toHaveTextContent('Governing:')
    expect(screen.getByTestId('pad-checks').querySelectorAll('tbody tr').length).toBeGreaterThan(20)
    expect(screen.getByTestId('pad-methodology')).toHaveTextContent('Tekla Structural Designer 2026 (US)')
    // Nothing is written until the engineer confirms.
    fireEvent.click(screen.getByTestId('pad-apply'))
    expect(submit).not.toHaveBeenCalled()
    const confirm = screen.getByTestId('pad-confirm')
    expect(confirm).toHaveTextContent('footing f1 resized in place')
    expect(confirm).toHaveTextContent('anchor assembly')
    fireEvent.click(screen.getByTestId('pad-confirm-apply'))
    expect(submit).toHaveBeenCalledTimes(1)
    expect((submit.mock.calls[0]![0] as { type: string }).type).toBe('batch_edits')
    expect(screen.getByTestId('pad-notice')).toHaveTextContent('Applied')
    first.unmount()

    const f1 = log.head.elements['f1'] as unknown as { size: { x: number; y: number }; supports: string[]; values: Record<string, unknown> }
    expect(f1.size.x).toBeGreaterThan(1500)
    expect(f1.supports).toEqual(['c1'])
    expect(f1.values['mark']).toBe('F1')
    expect(f1.values['struct.pad_design_status']).toBe('UNVERIFIED')
    const anchorId = String(f1.values['struct.pad_design_anchor_assembly'])
    expect(readAnchorAssembly(log.head.elements[anchorId]!)?.supportId).toBe('f1')
    const record = padCalcRecordFor(log.head, 'f1')
    expect(record?.status).toBe('UNVERIFIED')
    expect(record?.savedAt).toBe(NOW)

    // Save, close and reopen: the inputs come back from the stored record, and the stored design is current.
    const reopened = new Log(reopen(log.head))
    expect(padCalcRecordFor(reopened.head, 'f1')).toEqual(record)
    const target2 = resolvePadTarget(reopened.head, ['c1']) as PadTarget
    expect(target2).toEqual({ column: 'c1', footing: 'f1', anchorAssembly: anchorId })
    const second = open(reopened.head, target2, submitTo(reopened))
    expect(screen.getByTestId('pad-stored-state')).toHaveAttribute('data-stale', 'false')
    expect(screen.getByTestId('pad-stored-state')).toHaveTextContent('UNVERIFIED')
    expect(screen.getByTestId('pad-soil-allowable_bearing')).toHaveValue('3000')
    expect(screen.getByTestId('pad-code-critical_section')).toHaveValue('column_face')
    showTab(/Reaction sets/)
    expect(screen.getByTestId('pad-reaction-0-compression')).toHaveValue('200')
    // Check Existing on the applied design reads it back exactly and passes (a 3/16 in. weld once came back as 0.187 in. and failed its own minimum).
    fireEvent.click(screen.getByTestId('pad-check'))
    expect(screen.getByTestId('pad-status')).toHaveTextContent('UNVERIFIED')
    second.unmount()

    // A hand edit: the footing cut to 12 in. The stored design is stale; Recheck reflects the change.
    reopened.ok({ type: 'set_element_values', elementIds: ['f1'], values: { 'struct.footing_thickness_mm': 304.8 } } as never)
    const submit3 = submitTo(reopened)
    open(reopened.head, target2, submit3)
    expect(screen.getByTestId('pad-stored-state')).toHaveAttribute('data-stale', 'true')
    fireEvent.click(screen.getByTestId('pad-recheck'))
    expect(screen.getByTestId('pad-status')).toHaveTextContent('FAIL')
    expect(within(screen.getByTestId('pad-proposed')).getByText('12.0 in.')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('pad-apply'))
    fireEvent.click(screen.getByTestId('pad-confirm-apply'))
    expect(submit3).toHaveBeenCalledTimes(1)
    expect((reopened.head.elements['f1'] as unknown as { values: Record<string, unknown> }).values['struct.pad_design_status']).toBe('FAIL')
    expect(padCalcRecordFor(reopened.head, 'f1')?.status).toBe('FAIL')
    expect((reopened.head.elements['f1'] as unknown as { values: Record<string, unknown> }).values['struct.footing_thickness_mm']).toBe(304.8)
  })
})
