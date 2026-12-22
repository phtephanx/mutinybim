/** @jest-environment jsdom */

import '@testing-library/jest-dom'
import { randomUUID } from 'node:crypto'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { codeOfRecordCalcBasis, supportedCodeOfRecordEditions } from '@permitzip/bim-calc'
import {
  DEFAULT_SETTINGS,
  codeOfRecordDecision,
  codesOfRecord,
  executeCommand,
  withUpgradePolicy,
  type CodeOfRecord,
  type Command,
  type ModelState,
  type Revision,
} from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { CodesOfRecordDialog } from '../src/editor/code-change/CodesOfRecordDialog'
import { CODE_OF_RECORD_PLACEHOLDERS } from '../src/editor/code-change/CodesOfRecordForm'
import { CODE_OF_RECORD_DISCIPLINE_LABELS } from '../src/contracts/bim/code-change/words'
import { TooltipProvider } from '../src/ui/tooltip'

const AUTHORITY = 'ws://127.0.0.1:3095/sync'
const SAVED_LOCALLY = 'Saved. Nobody was notified, because no record is kept here of which code each approval was checked against.'
const ANOTHER = 'Another code (type it)'

beforeAll(() => {
  if (globalThis.crypto && !globalThis.crypto.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', { value: randomUUID, configurable: true })
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false
  HTMLElement.prototype.scrollIntoView = () => undefined
})

function emptyModel(): ModelState {
  return { modelId: 'codes-supported-editions', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
}

function apply(model: ModelState, command: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command))
  if (!result.ok) throw new Error(`Command ${command.type} failed: ${result.error.message}`)
  return { ...result.model, revision: (model.revision + 1) as Revision }
}

function withPlace(model: ModelState, place: string): ModelState {
  return apply(model, { type: 'record_determination', determinationId: 'det-place', subject: { kind: 'model' }, key: 'jurisdiction', value: place, reasoning: 'Where the project is.', decidedBy: 'fixture', confidence: 'high' })
}

function withCode(model: ModelState, code: CodeOfRecord, id: string): ModelState {
  const decision = codeOfRecordDecision(code)
  return apply(model, { type: 'record_determination', determinationId: id, subject: { kind: 'model' }, ...decision, inputs: [...decision.inputs], reasoning: 'fixture', decidedBy: 'fixture', confidence: 'high' })
}

function open(initial: ModelState) {
  let model = initial
  const submit = jest.fn((command: Command) => {
    model = apply(model, command)
    return null
  })
  const host = createLocalEditorHost({ authorityUrl: AUTHORITY })
  const view = () => (
    <EditorHostProvider host={host}>
      <TooltipProvider>
        <CodesOfRecordDialog projectId="p" modelId={model.modelId} model={model} canEdit actorName="Reviewer" submit={submit} onClose={jest.fn()} />
      </TooltipProvider>
    </EditorHostProvider>
  )
  const utils = render(view())
  return { submit, model: () => model, rerender: () => utils.rerender(view()) }
}

async function choose(trigger: HTMLElement, label: string) {
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: label }))
}

async function pickDiscipline(discipline: string) {
  await choose(screen.getByRole('combobox', { name: 'Discipline' }), CODE_OF_RECORD_DISCIPLINE_LABELS[discipline] ?? discipline)
}

describe('Codes of Record: supported editions for electrical, plumbing and fuel gas', () => {
  it.each(['electrical', 'plumbing', 'fuel_gas'])('%s lists the editions MutinyBIM has tables for, and each one saves in words that resolve', async (discipline) => {
    const options = supportedCodeOfRecordEditions(discipline)
    expect(options.length).toBeGreaterThan(0)
    const form = open(withPlace(emptyModel(), 'US-VA'))
    await pickDiscipline(discipline)

    fireEvent.keyDown(screen.getByTestId('codes-supported-edition'), { key: 'ArrowDown' })
    const listed = await screen.findAllByRole('option')
    expect(listed.map((o) => o.textContent)).toEqual([...options.map((o) => o.label), ANOTHER])
    fireEvent.keyDown(listed[0]!, { key: 'Escape' })

    for (const option of options) {
      await choose(screen.getByTestId('codes-supported-edition'), option.label)
      expect(screen.queryByLabelText('Code')).toBeNull()
      expect(screen.queryByTestId('codes-no-tables')).toBeNull()
      const basis = codeOfRecordCalcBasis({ discipline, instrument: option.instrument, edition: option.edition }, 'US-VA')
      expect(basis).toMatchObject({ runs: true, family: option.family, edition: option.edition })
      if (basis?.runs) expect(screen.getByTestId('codes-tables-used')).toHaveTextContent(`calculations will use the ${basis.tables} ${option.edition} tables by default.`)
    }
    const last = options[options.length - 1]!
    fireEvent.click(screen.getByTestId('codes-save'))
    await screen.findByText(SAVED_LOCALLY)
    expect(form.submit).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'record_determination', key: `code_of_record.${discipline}`, value: last.label, edition: last.edition }), expect.any(String))
    expect(codesOfRecord(form.model().elements)).toContainEqual(expect.objectContaining({ discipline, instrument: last.instrument, edition: last.edition }))
  })

  it('says before saving that a typed electrical code with no tables will stop automatic calculations', async () => {
    open(withPlace(emptyModel(), 'US-VA'))
    await pickDiscipline('electrical')
    await choose(screen.getByTestId('codes-supported-edition'), ANOTHER)
    expect(screen.queryByTestId('codes-no-tables')).toBeNull()
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'IBC' } })
    fireEvent.change(screen.getByLabelText('Edition'), { target: { value: '2021' } })
    const notice = screen.getByTestId('codes-no-tables')
    expect(within(notice).getByText('Electrical calculations won’t run under this code')).toBeInTheDocument()
    expect(notice).toHaveTextContent('MutinyBIM cannot select electrical tables for IBC 2021. You can still record it. Calculations that rely on this code will stop unless you request an explicit comparison.')
    expect(screen.getByTestId('codes-save')).toBeEnabled()

    // A typed code the resolver recognises gets no warning.
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'NEC' } })
    fireEvent.change(screen.getByLabelText('Edition'), { target: { value: '2020' } })
    expect(screen.queryByTestId('codes-no-tables')).toBeNull()
    expect(screen.getByTestId('codes-tables-used')).toHaveTextContent('Electrical calculations will use the NEC 2020 tables by default.')

    // An edition MutinyBIM doesn't bundle is warned about.
    fireEvent.change(screen.getByLabelText('Edition'), { target: { value: '2017' } })
    expect(screen.getByTestId('codes-no-tables')).toHaveTextContent('cannot select electrical tables for NEC 2017')
  })

  it('warns when what the code is adopted as names a code with no tables', async () => {
    open(emptyModel())
    await pickDiscipline('electrical')
    await choose(screen.getByTestId('codes-supported-edition'), 'NFPA 70 (NEC) 2023')
    fireEvent.change(screen.getByLabelText('Adopted as (optional)'), { target: { value: 'Canadian Electrical Code 2024' } })
    expect(screen.getByTestId('codes-no-tables')).toHaveTextContent('Canadian Electrical Code 2024 (NFPA 70 (NEC) 2023)')
  })

  it('keeps an existing record as it is: a listed edition shows as that option, anything else as typed text', async () => {
    let model = withPlace(emptyModel(), 'US-VA')
    model = withCode(model, { discipline: 'electrical', instrument: 'NFPA 70 (NEC)', edition: '2023' }, 'det-e')
    model = withCode(model, { discipline: 'plumbing', instrument: 'UPC', edition: '2021', adoptedAs: 'California Plumbing Code 2022' }, 'det-p')
    model = withCode(model, { discipline: 'fuel_gas', instrument: 'NFPA 54', edition: '2021' }, 'det-g')
    open(model)

    await pickDiscipline('electrical')
    expect(screen.getByTestId('codes-supported-edition')).toHaveTextContent('NFPA 70 (NEC) 2023')
    expect(screen.queryByLabelText('Code')).toBeNull()
    expect(screen.getByTestId('codes-why')).toHaveTextContent('Nothing changed yet.')

    await pickDiscipline('plumbing')
    expect(screen.getByTestId('codes-supported-edition')).toHaveTextContent(ANOTHER)
    expect(screen.getByLabelText('Code')).toHaveValue('UPC')
    expect(screen.getByLabelText('Edition')).toHaveValue('2021')
    expect(screen.getByLabelText('Adopted as (optional)')).toHaveValue('California Plumbing Code 2022')
    expect(screen.getByTestId('codes-no-tables')).toHaveTextContent('MutinyBIM cannot select plumbing tables for California Plumbing Code 2022 (UPC 2021).')
    expect(screen.getByTestId('codes-why')).toHaveTextContent('Nothing changed yet.')

    // What the resolver decides for a typed code is what the form says, whichever way it goes.
    await pickDiscipline('fuel_gas')
    expect(screen.getByLabelText('Code')).toHaveValue('NFPA 54')
    const runs = codeOfRecordCalcBasis({ discipline: 'fuel_gas', instrument: 'NFPA 54', edition: '2021' }, 'US-VA')?.runs
    expect(screen.queryByTestId('codes-no-tables') === null).toBe(runs)
  })

  it('restores a manual code after trying a listed one and saves its amendment and authority intact', async () => {
    const original: CodeOfRecord = {
      discipline: 'plumbing', instrument: 'UPC', edition: '2021', adoptedAs: 'Local code',
      amendment: { id: 'county', version: '3' }, jurisdiction: { country: 'US', subdivision: 'US-MD' },
    }
    const form = open(withCode(withPlace(emptyModel(), 'US-VA'), original, 'det-p'))
    await pickDiscipline('plumbing')
    fireEvent.change(screen.getByLabelText('Adopted as (optional)'), { target: { value: 'Local revision' } })
    await choose(screen.getByTestId('codes-supported-edition'), 'IPC 2021')
    expect(screen.getByLabelText('Adopted as (optional)')).toHaveValue('')
    expect(screen.getByTestId('codes-tables-used')).toHaveTextContent('Virginia’s adoption')
    await choose(screen.getByTestId('codes-supported-edition'), ANOTHER)
    expect(screen.getByLabelText('Adopted as (optional)')).toHaveValue('Local revision')
    expect(screen.getByLabelText('Code')).toHaveValue('UPC')
    expect(screen.getByTestId('codes-no-tables')).toBeVisible()
    fireEvent.click(screen.getByTestId('codes-save'))
    await screen.findByText(SAVED_LOCALLY)
    expect(codesOfRecord(form.model().elements)).toEqual([{ ...original, adoptedAs: 'Local revision' }])
    form.rerender()
    await pickDiscipline('fuel_gas')
    await pickDiscipline('plumbing')
    expect(screen.getByLabelText('Adopted as (optional)')).toHaveValue('Local revision')
  })

  it('explains a location fallback and never attaches an unsaved project location to a code', async () => {
    const form = open(withPlace(emptyModel(), 'US-VA'))
    fireEvent.click(screen.getByText('Where the project is'))
    fireEvent.change(screen.getByLabelText('Region (optional)'), { target: { value: 'US-MD' } })
    fireEvent.click(screen.getByText('Codes', { selector: 'button' }))
    await pickDiscipline('fuel_gas')
    await choose(screen.getByTestId('codes-supported-edition'), ANOTHER)
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'IFGC' } })
    fireEvent.change(screen.getByLabelText('Edition'), { target: { value: 'current' } })
    expect(screen.getByTestId('codes-tables-used')).toHaveTextContent('The project location supplies the default')
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'NFPA 54' } })
    fireEvent.change(screen.getByLabelText('Edition'), { target: { value: '2021' } })
    expect(screen.getByTestId('codes-no-tables')).toBeVisible()
    fireEvent.click(screen.getByTestId('codes-save'))
    await screen.findByText(SAVED_LOCALLY)
    expect(codesOfRecord(form.model().elements)[0]).toMatchObject({ instrument: 'NFPA 54', edition: '2021', jurisdiction: { subdivision: 'US-VA' } })
  })

  it('shows each discipline its own placeholders; only Building suggests the IBC', async () => {
    open(emptyModel())
    for (const discipline of ['building', 'fire', 'energy', 'mechanical', 'plumbing', 'fuel_gas', 'electrical']) {
      await pickDiscipline(discipline)
      if (supportedCodeOfRecordEditions(discipline).length > 0) {
        expect(screen.getByTestId('codes-supported-edition')).toHaveTextContent('Select a code edition')
        expect(screen.getByTestId('codes-why')).toHaveTextContent('Choose a code edition first.')
        await choose(screen.getByTestId('codes-supported-edition'), ANOTHER)
      }
      const words = CODE_OF_RECORD_PLACEHOLDERS[discipline]!
      expect(screen.getByLabelText('Code')).toHaveAttribute('placeholder', words.code)
      expect(screen.getByLabelText('Edition')).toHaveAttribute('placeholder', words.edition)
      expect(screen.getByLabelText('Adopted as (optional)')).toHaveAttribute('placeholder', words.adoptedAs)
      expect(words.adoptedAs).not.toMatch(/Virginia|20[0-9]{2}/)
      if (discipline !== 'building') expect(`${words.code} ${words.adoptedAs}`).not.toMatch(/\bIBC\b|USBC/)
    }
    expect(CODE_OF_RECORD_PLACEHOLDERS.electrical).toMatchObject({ code: 'NFPA 70 (NEC)' })
  })
})
