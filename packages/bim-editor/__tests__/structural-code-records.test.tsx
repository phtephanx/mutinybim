/** @jest-environment jsdom */

import '@testing-library/jest-dom'
import { randomUUID } from 'node:crypto'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  codeOfRecordDecision,
  codesOfRecord,
  elementsOfKind,
  executeCommand,
  readRecordedCode,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type Revision,
} from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { structuralCodeRecordStates, structuralCodeSummary } from '../src/editor/code-change/structural-code-records'
import { CodesOfRecordDialog } from '../src/editor/code-change/CodesOfRecordDialog'
import { TooltipProvider } from '../src/ui/tooltip'

const AUTHORITY = 'ws://127.0.0.1:3095/sync'
const SOURCE = 'Synthetic project Code Study record'

async function chooseSelectOption(testId: string, label: string) {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'ArrowDown' })
  const option = await screen.findByRole('option', { name: label })
  fireEvent.click(option)
}

function emptyModel(): ModelState {
  return { modelId: 'structural-code-records', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
}

function apply(model: ModelState, command: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command))
  if (!result.ok) throw new Error(`Command ${command.type} failed: ${result.error.message}`)
  return { ...result.model, revision: (model.revision + 1) as Revision }
}

function recordCode(model: ModelState, discipline: string, instrument: string, edition: string, id: string): ModelState {
  const code = { discipline, instrument, edition } as const
  const decision = codeOfRecordDecision(code)
  return apply(model, {
    type: 'record_determination',
    determinationId: id,
    subject: { kind: 'model' },
    ...decision,
    inputs: [...decision.inputs, { key: 'source_reference', value: SOURCE }],
    reasoning: `Synthetic record for ${instrument} ${edition}.`,
    decidedBy: 'Structural fixture',
    decidedAt: new Date(Date.now() + model.revision + 1).toISOString(),
    confidence: 'high',
  })
}

describe('Structural Code of Record slots', () => {
  it('records IBC, ASCE 7, AISC 360 and ACI 318 independently and reads them after save/reload', () => {
    let model = emptyModel()
    model = recordCode(model, 'structural', 'IBC', '2021', 'det-structural-ibc')
    model = recordCode(model, 'structural.asce7', 'ASCE 7', '2016', 'det-structural-asce7')
    model = recordCode(model, 'structural.aisc360', 'AISC 360', '2016', 'det-structural-aisc360')
    model = recordCode(model, 'structural.aci318', 'ACI 318', '2019', 'det-structural-aci318')

    const reloaded = JSON.parse(JSON.stringify(model)) as ModelState
    expect(codesOfRecord(reloaded.elements)).toEqual(expect.arrayContaining([
      { discipline: 'structural', instrument: 'IBC', edition: '2021' },
      { discipline: 'structural.asce7', instrument: 'ASCE 7', edition: '2016' },
      { discipline: 'structural.aisc360', instrument: 'AISC 360', edition: '2016' },
      { discipline: 'structural.aci318', instrument: 'ACI 318', edition: '2019' },
    ]))
    for (const [discipline, instrument, edition, id] of [
      ['structural', 'IBC', '2021', 'det-structural-ibc'],
      ['structural.asce7', 'ASCE 7', '2016', 'det-structural-asce7'],
      ['structural.aisc360', 'AISC 360', '2016', 'det-structural-aisc360'],
      ['structural.aci318', 'ACI 318', '2019', 'det-structural-aci318'],
    ] as const) {
      expect(readRecordedCode(reloaded.elements, discipline)?.code).toEqual({ discipline, instrument, edition })
      const record = reloaded.elements[id]
      expect(record?.kind).toBe('determination')
      if (record?.kind === 'determination') {
        expect(record.determination.inputs).toContainEqual({ key: 'source_reference', value: SOURCE })
      }
    }
    expect(structuralCodeRecordStates(reloaded.elements).every((record) => record.current?.confirmation === 'confirmed')).toBe(true)
  })

  it('exposes Structural in the Codes discipline picker and keeps an unconfirmed draft out of the recorded code', async () => {
    if (globalThis.crypto && !globalThis.crypto.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', { value: randomUUID, configurable: true })
    if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false
    HTMLElement.prototype.scrollIntoView = () => undefined

    let model = emptyModel()
    const host = createLocalEditorHost({ authorityUrl: AUTHORITY })
    const submit = jest.fn((command: Command) => {
      model = apply(model, command)
      return null
    })
    const dialog = () => (
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <CodesOfRecordDialog projectId="p" modelId={model.modelId} model={model} canEdit actorName="Structural reviewer" submit={submit} onClose={jest.fn()} />
        </TooltipProvider>
      </EditorHostProvider>
    )
    const { rerender } = render(dialog())

    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Discipline' }), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Structural' }))
    expect(screen.getByTestId('codes-structural-family')).toBeInTheDocument()
    expect(screen.getByText('Unresolved: no edition has been recorded for this family.')).toBeInTheDocument()
    expect(screen.getByLabelText('Source or project reference')).toBeRequired()

    await chooseSelectOption('codes-structural-edition', 'IBC 2024')
    fireEvent.change(screen.getByLabelText('Source or project reference'), { target: { value: SOURCE } })
    await chooseSelectOption('codes-structural-confirmation', 'Confirmed and recorded')
    fireEvent.click(screen.getByTestId('codes-save'))
    await screen.findByText(/^Saved\. Nobody was notified/)
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'record_determination',
      key: 'code_of_record.structural',
      inputs: expect.arrayContaining([{ key: 'source_reference', value: SOURCE }]),
    }), 'set the Structural code to IBC 2024')
    rerender(dialog())

    fireEvent.keyDown(screen.getByTestId('codes-structural-family'), { key: 'ArrowDown' })
    const structuralOptions = await screen.findAllByRole('option')
    expect(structuralOptions.map((option) => option.textContent)).toEqual(['IBC', 'ASCE 7', 'AISC 360', 'ACI 318'])
    fireEvent.click(screen.getByRole('option', { name: 'ASCE 7' }))
    await chooseSelectOption('codes-structural-edition', 'ASCE 7 2022')
    fireEvent.change(screen.getByLabelText('Source or project reference'), { target: { value: 'ASCE 7 Code Study source' } })
    fireEvent.click(screen.getByTestId('codes-save'))
    await screen.findByText(/Saved as an unconfirmed draft/)

    expect(codesOfRecord(model.elements)).toEqual([{ discipline: 'structural', instrument: 'IBC', edition: '2024' }])
    const draft = elementsOfKind(model.elements, 'determination').find((element) => element.determination.key === 'code_of_record.structural.asce7')
    expect(draft?.determination.status).toBe('draft')
    expect(readRecordedCode(model.elements, 'structural.asce7')).toBeNull()
    expect(structuralCodeRecordStates(model.elements).find((record) => record.family === 'asce7')?.pending?.sourceReference).toBe('ASCE 7 Code Study source')
    expect(structuralCodeSummary(structuralCodeRecordStates(model.elements))).toContain('ASCE 7: draft ASCE 7 2022 (unconfirmed)')

    rerender(dialog())
    await chooseSelectOption('codes-structural-confirmation', 'Confirmed and recorded')
    fireEvent.click(screen.getByTestId('codes-save'))
    await waitFor(() => expect(readRecordedCode(model.elements, 'structural.asce7')?.code?.edition).toBe('2022'))
    expect(readRecordedCode(model.elements, 'structural')?.code?.edition).toBe('2024')
  })
})
