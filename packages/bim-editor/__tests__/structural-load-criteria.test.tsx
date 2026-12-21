/** @jest-environment jsdom */
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { DEFAULT_SETTINGS, GLOBAL_PARTITION, asElementId, asRevision, catalogElementId, type ModelState } from '@permitzip/bim-kernel'
import { useStructuralWorkflow } from '../src/editor/structural/use-structural-workflow'
import { StructuralLoadCriteriaDialog } from '../src/editor/structural/StructuralLoadCriteriaDialog'
import type { SubmitCommand } from '../src/editor/views-sheets/types'

function model(extra: ModelState['elements'] = {}): ModelState {
  const id = asElementId('L1')
  return {
    modelId: 'structural-load-criteria-ui', revision: asRevision(1), settings: DEFAULT_SETTINGS, connections: [],
    elements: { [id]: { id, version: 1, authoredRev: {}, kind: 'level', name: 'Roof', elevationMm: 4000, buildingStory: true, partition: GLOBAL_PARTITION } as ModelState['elements'][string], ...extra },
  }
}

function openDialog({ editBlocked = null, submit = jest.fn<ReturnType<SubmitCommand>, Parameters<SubmitCommand>>(() => null) }: { editBlocked?: string | null; submit?: SubmitCommand } = {}) {
  render(<StructuralLoadCriteriaDialog open onOpenChange={jest.fn()} model={model()} editBlocked={editBlocked} submit={submit} />)
  return submit
}

async function chooseClassification(value: 'Floor' | 'Roof') {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Level classification' }), { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('option', { name: value }), { key: 'Enter' })
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Level classification' })).toHaveTextContent(value))
}

describe('Structural Load Criteria project dialog', () => {
  it('leaves the model-wide evidence reader unmounted until the ribbon opens the dialog', () => {
    const { result } = renderHook(() => useStructuralWorkflow({ model: model(), editBlocked: null, submit: jest.fn(() => null) }))
    expect(result.current.overlay).toBeNull()
  })

  it('requires an explicit classification even when the level name and building-story flag suggest a floor', () => {
    openDialog()
    expect(screen.getByTestId('structural-loading-standard')).toHaveAttribute('data-status', 'unconfigured')
    expect(screen.getByTestId('structural-loading-standard')).toHaveTextContent('No ASCE 7 Structural Code of Record is configured')
    expect(screen.getByRole('combobox', { name: 'Level classification' })).toHaveTextContent('Choose Floor or Roof')
    expect(screen.getByTestId('structural-level-evidence-L1')).toHaveTextContent('Model suggests Floor')
    expect(screen.getByText('Choose Floor or Roof explicitly before entering level criteria. No classification is inferred from the level name.')).toBeInTheDocument()
    expect(screen.queryByTestId('structural-load-L1-floorLiveLoad')).not.toBeInTheDocument()
  })

  it('shows a recorded ASCE 7 edition and source from the existing Code of Record', () => {
    const id = asElementId('COR-ASCE7')
    const determination = {
      id, version: 1, authoredRev: {}, kind: 'determination', partition: GLOBAL_PARTITION,
      determination: {
        subject: { kind: 'model' }, key: 'code_of_record.structural.asce7', value: 'ASCE/SEI 7 2022', edition: '2022',
        inputs: [
          { key: 'instrument', value: 'ASCE/SEI 7' }, { key: 'edition', value: '2022' },
          { key: 'source_reference', value: 'Owner-adopted code schedule, item 3' },
        ],
        reasoning: 'Synthetic UI fixture.', decidedBy: 'Test reviewer', decidedAt: '2026-01-01T00:00:00.000Z', confidence: 'high', status: 'recorded',
      },
    } as unknown as ModelState['elements'][string]
    render(<StructuralLoadCriteriaDialog open onOpenChange={jest.fn()} model={model({ [id]: determination })} editBlocked={null} submit={jest.fn(() => null)} />)
    expect(screen.getByTestId('structural-loading-standard')).toHaveAttribute('data-status', 'recorded')
    expect(screen.getByTestId('structural-loading-standard')).toHaveTextContent('ASCE/SEI 7, edition 2022')
    expect(screen.getByTestId('structural-loading-standard')).toHaveTextContent('Owner-adopted code schedule, item 3')
  })

  it('saves an explicit zero and its source in the existing model catalog command', async () => {
    const submit = openDialog()
    await chooseClassification('Floor')
    fireEvent.change(screen.getByTestId('structural-load-L1-superimposedDeadLoad'), { target: { value: '0' } })
    fireEvent.change(screen.getByTestId('structural-load-source-L1-superimposedDeadLoad'), { target: { value: 'Owner confirmed no superimposed dead load' } })
    fireEvent.click(screen.getByTestId('structural-load-criteria-save'))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'save_catalog_entry',
      entry: { type: 'structural_load_criteria', name: 'Project', levels: { L1: { classification: 'floor', superimposedDeadLoad: { value: 0, unit: 'psf', source: 'Owner confirmed no superimposed dead load' } } } },
    }), 'save Structural Load Criteria')
    expect(await screen.findByTestId('structural-load-criteria-notice')).toHaveTextContent('does not assign loads or start a calculation')
  })

  it('clears a zero back to unset without dropping the level classification', async () => {
    const submit = openDialog()
    await chooseClassification('Floor')
    const field = screen.getByTestId('structural-load-L1-floorLiveLoad')
    fireEvent.change(field, { target: { value: '0' } })
    expect(field).toHaveValue(0)
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.click(screen.getByTestId('structural-load-criteria-save'))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      entry: { type: 'structural_load_criteria', name: 'Project', levels: { L1: { classification: 'floor' } } },
    }), 'save Structural Load Criteria')
  })

  it('preserves an unsaved zero through unrelated edits and prevents overwriting a newer criteria record', async () => {
    const submit = jest.fn(() => null)
    const dialog = (state: ModelState) => <StructuralLoadCriteriaDialog open onOpenChange={jest.fn()} model={state} editBlocked={null} submit={submit} />
    const { rerender } = render(dialog(model()))
    await chooseClassification('Floor')
    const field = () => screen.getByTestId('structural-load-L1-floorLiveLoad')
    fireEvent.change(field(), { target: { value: '0' } })
    rerender(dialog({ ...model(), revision: asRevision(2) }))
    expect(field()).toHaveValue(0)

    const id = catalogElementId('structural_load_criteria', 'Project')
    const withFloorLoad = (value: number, revision: number) => ({
      ...model({
        [id]: {
          id, kind: 'service_catalog', trade: 'structural', version: revision - 2, authoredRev: {}, partition: GLOBAL_PARTITION,
          entry: { type: 'structural_load_criteria', name: 'Project', levels: { L1: { classification: 'floor', floorLiveLoad: { value, unit: 'psf' } } } },
        },
      }),
      revision: asRevision(revision),
    })
    rerender(dialog(withFloorLoad(40, 3)))
    expect(field()).toHaveValue(0)
    const save = screen.getByTestId('structural-load-criteria-save')
    expect(save).toBeDisabled()
    expect(submit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft and reload' }))
    expect(field()).toHaveValue(40)
    expect(save).toBeEnabled()

    fireEvent.change(field(), { target: { value: '0' } })
    fireEvent.click(save)
    expect(field()).toHaveValue(0)
    rerender(dialog(withFloorLoad(0, 4)))
    expect(save).toBeEnabled()
    expect(field()).toHaveValue(0)
    rerender(dialog(withFloorLoad(40, 5)))
    expect(field()).toHaveValue(40)
  })

  it('blocks negative numeric values before submitting a command', async () => {
    const submit = openDialog()
    await chooseClassification('Roof')
    const input = screen.getByTestId('structural-load-L1-snowLoad')
    fireEvent.change(input, { target: { value: '-1' } })
    fireEvent.click(screen.getByTestId('structural-load-criteria-save'))
    expect(await screen.findByTestId('structural-load-criteria-error')).toHaveTextContent('must be a finite, nonnegative value in psf')
    expect(submit).not.toHaveBeenCalled()
  })

  it('respects read-only state and explains the unsupported lateral scope', async () => {
    const submit = openDialog({ editBlocked: 'This model is read-only.' })
    expect(screen.getByTestId('structural-level-class-L1')).toBeDisabled()
    expect(screen.getByTestId('structural-load-criteria-save')).toBeDisabled()
    expect(screen.getByText('This model is read-only.')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Lateral' }), { button: 0 })
    expect(screen.getByRole('tab', { name: 'Lateral' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByTestId('structural-lateral-placeholder')).toHaveTextContent('Lateral criteria are not supported yet')
    expect(submit).not.toHaveBeenCalled()
  })

  it('shows an empty state when the project has no model levels', () => {
    const empty: ModelState = { ...model(), elements: {} }
    render(<StructuralLoadCriteriaDialog open onOpenChange={jest.fn()} model={empty} editBlocked={null} submit={jest.fn(() => null)} />)
    expect(screen.getByTestId('structural-load-criteria-empty-levels')).toHaveTextContent('No model levels')
  })
})
