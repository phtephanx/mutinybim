/** @jest-environment jsdom */

import '@testing-library/jest-dom'
import { randomUUID } from 'node:crypto'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  buildCheckingContext,
  codeOfRecordDecision,
  codesOfRecord,
  executeCommand,
  withUpgradePolicy,
  writeCheckingContext,
  type CodeOfRecord,
  type Command,
  type ModelState,
  type Revision,
  type RuleRecord,
} from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import type { ModelSignoffsResponse } from '../src/contracts/bim/code-change/api'
import type { BimJson } from '../src/contracts/bim/json'
import { signedByWords, useApprovalsLog } from '../src/editor/code-change/CodeChangeImpact'
import { CodesOfRecordDialog, tellSignersAfterCodeSaved } from '../src/editor/code-change/CodesOfRecordDialog'
import { TooltipProvider } from '../src/ui/tooltip'

/**
 * Changing the code of record: the dialog says before saving which approvals the new code leaves "checked against an
 * older rule" and whose, and after saving who was told, or that nobody was and why. All people and records are made up.
 */

const AUTHORITY = 'ws://127.0.0.1:3095/sync'
const IBC_2021: CodeOfRecord = { discipline: 'building', instrument: 'IBC', edition: '2021' }
const IBC_2024: CodeOfRecord = { ...IBC_2021, edition: '2024' }
const NOT_KEPT = 'Saved. Nobody was notified, because no record is kept here of which code each approval was checked against.'

function apply(model: ModelState, command: Command): ModelState {
  const result = withUpgradePolicy(() => true, () => executeCommand(model, command))
  if (!result.ok) throw new Error(`Command ${command.type} failed: ${result.error.message}`)
  return { ...result.model, revision: (model.revision + 1) as Revision }
}

function modelWith(...codes: CodeOfRecord[]): ModelState {
  const empty: ModelState = { modelId: 'code-change-impact', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  return codes.reduce((model, code, i) => apply(model, {
    type: 'record_determination',
    determinationId: `det-${i}`,
    subject: { kind: 'model' },
    ...codeOfRecordDecision(code),
    inputs: [...codeOfRecordDecision(code).inputs, { key: 'source_reference', value: 'Sample study' }],
    reasoning: 'Sample.',
    decidedBy: 'Sample',
    confidence: 'high',
  }), empty)
}

function rule(edition: string, instrument = 'IBC'): RuleRecord {
  return { ruleId: `${instrument}-${edition}-903`, provider: 'test.codes', citation: { instrument, edition, section: '903.2' }, title: 'Sample', summary: 'Sample.', discipline: 'architecture', applies: {}, reads: [], produces: [], verification: { status: 'verified' } }
}

/** A payload as the log returns it: through JSON. */
const stored = (payload: unknown): BimJson => JSON.parse(JSON.stringify(payload)) as BimJson

/** One approval per entry: who signed it and the edition they checked against. */
function logOf(...signed: ReadonlyArray<readonly [signer: string, name: string, edition: string, instrument?: string]>): ModelSignoffsResponse {
  return {
    modelId: 'code-change-impact',
    records: signed.map(([actorUserId, actorName, edition, instrument], i) => ({
      id: `rec-${i}`,
      seq: i + 1,
      recordKind: 'responsibility_accepted',
      subjectId: `subject-${i}`,
      actorUserId,
      actorName,
      payload: stored({ checking_context: writeCheckingContext(buildCheckingContext({ jurisdiction: null, codesOfRecord: [IBC_2021], rules: [rule(edition, instrument)] })) }),
      createdAt: '2026-12-01T00:00:00Z',
    })),
    dispositions: [],
    departed: [],
  }
}

const SIX = logOf(['u1', 'Ana Ruiz', '2021'], ['u1', 'Ana Ruiz', '2021'], ['u2', 'Ben Cole', '2021'], ['u3', 'Cam Diaz', '2021'], ['u4', 'Dee Park', '2021'], ['u5', 'Eli Moss', '2024'])

// The port's JSON answer shape. jsdom has no fetch Response.
const answer = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body })

function portWith(signoffs: jest.Mock, written = 4) {
  return { notices: jest.fn(), markRead: jest.fn(), signoffs, record: jest.fn(async () => answer({ written })), override: jest.fn() }
}

function show(start: ModelState, port?: ReturnType<typeof portWith>) {
  const local = createLocalEditorHost({ authorityUrl: AUTHORITY })
  const host = { ...local, data: { ...local.data, codeChange: port } } as unknown as typeof local
  const state = { model: start }
  const ui = () => (
    <EditorHostProvider host={host}>
      <TooltipProvider>
        <CodesOfRecordDialog projectId="p" modelId="code-change-impact" model={state.model} canEdit actorName="Sam" submit={submit} onClose={jest.fn()} />
      </TooltipProvider>
    </EditorHostProvider>
  )
  const submit = jest.fn((command: Command) => {
    state.model = apply(state.model, command)
    return null
  })
  const view = render(ui())
  return { submit, state, unmount: view.unmount, refresh: () => view.rerender(ui()) }
}

function field(id: string): HTMLElement {
  const el = document.getElementById(id)
  if (!el) throw new Error(`No field ${id}`)
  return el
}

const type = (id: string, value: string) => fireEvent.change(field(id), { target: { value } })
const impact = () => screen.getByTestId('codes-impact')
/** Let typing settle and pending answers arrive. */
const settle = (ms = 600) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })

async function pickOption(trigger: HTMLElement, name: string) {
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  fireEvent.click(screen.getByRole('option', { name }))
  await settle()
}

beforeAll(() => {
  if (globalThis.crypto && !globalThis.crypto.randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', { value: randomUUID, configurable: true })
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false
  HTMLElement.prototype.scrollIntoView = () => undefined
})
beforeEach(() => jest.useFakeTimers())
afterEach(() => {
  cleanup()
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe('before saving: what the new code affects', () => {
  it('counts the approvals and names each signer once, posts nothing, and the count matches what the save reports', async () => {
    const port = portWith(jest.fn(async () => answer(SIX)))
    const { submit, refresh } = show(modelWith(IBC_2021), port)
    await settle()
    expect(impact()).toBeEmptyDOMElement()

    type('codes-edition', '2024')
    await settle()
    expect(impact()).toHaveTextContent('Saving IBC 2024 in place of IBC 2021 means 5 approvals will read “checked against an older rule”.')
    expect(impact()).toHaveTextContent('Signed by Ana Ruiz, Ben Cole, Cam Diaz and 1 more.')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(port.record).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('codes-save'))
    await settle()
    expect(screen.getByText('Saved. 5 approvals now read “checked against an older rule”; 4 people were told.')).toBeInTheDocument()
    expect(port.record).toHaveBeenCalledTimes(1)
    expect(port.record).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ recordIds: ['rec-0', 'rec-1', 'rec-2', 'rec-3', 'rec-4'] }) }))
    refresh()
    expect(impact()).toBeEmptyDOMElement()

    // Back to the old code: only the approval signed under the newer one is affected.
    type('codes-edition', '2021')
    await settle()
    expect(impact()).toHaveTextContent('Saving IBC 2021 in place of IBC 2024 means 1 approval will read “checked against an older rule”.')
    expect(impact()).toHaveTextContent('Signed by Eli Moss.')
  })

  it('waits until typing stops, and shows nothing for an unchanged or incomplete code', async () => {
    show(modelWith(IBC_2021), portWith(jest.fn(async () => answer(SIX))))
    await settle()
    for (const text of ['202', '2024']) {
      type('codes-edition', text)
      await settle(200)
      expect(impact()).toBeEmptyDOMElement()
    }
    await settle()
    expect(impact()).toHaveTextContent('5 approvals')
    type('codes-edition', '')
    expect(impact()).toBeEmptyDOMElement()
    await settle()
    expect(impact()).toBeEmptyDOMElement()
    type('codes-edition', '2021')
    await settle()
    expect(impact()).toBeEmptyDOMElement()
  })

  it('hides the previous signer list immediately and explains replacements before typing settles', async () => {
    const port = portWith(jest.fn(async () => answer(SIX)), 0)
    show(modelWith(IBC_2021), port)
    type('codes-edition', '2024')
    await settle()
    expect(impact()).toHaveTextContent('Ana Ruiz')
    type('codes-instrument', 'NBC')
    expect(impact()).not.toHaveTextContent('Ana Ruiz')
    expect(impact()).toHaveTextContent('Approvals checked against IBC rules aren’t compared with NBC.')
    expect(port.record).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('codes-save'))
    await settle()
    expect(screen.getByText(/^Saved\./)).toHaveTextContent('Review those approvals separately.')
    expect(port.record).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ recordIds: [] }) }))
  })

  it('previews notices without predicting which conflicting edition a legacy pin will use', async () => {
    const port = portWith(jest.fn(async () => answer(SIX)))
    show(modelWith(IBC_2021, { ...IBC_2021, discipline: 'structural' }), port)
    type('codes-edition', '2024')
    await settle()
    expect(impact()).toHaveTextContent('would flag 5 approvals for notification.')
    expect(impact()).toHaveTextContent('Review each discipline separately.')
    expect(impact()).not.toHaveTextContent('will read')
    expect(port.record).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('codes-save'))
    await settle()
    expect(screen.getByText(/^Saved\./)).toHaveTextContent('Saved. 4 people were told. Different records')
    expect(port.record).toHaveBeenCalledTimes(1)
  })

  it('keeps both discipline records and flags an ambiguous instrument even without a sign-off log', async () => {
    const { state } = show(modelWith(IBC_2021, { ...IBC_2021, discipline: 'structural' }))
    type('codes-edition', '2024')
    expect(impact()).toHaveTextContent('building (IBC 2024) and structural (IBC 2021)')
    expect(impact()).toHaveTextContent('Approval checks match IBC by name only.')
    fireEvent.click(screen.getByTestId('codes-save'))
    await settle()
    expect(screen.getByText(/^Saved\./)).toHaveTextContent('Review each discipline separately.')
    expect(codesOfRecord(state.model.elements)).toMatchObject([IBC_2024, { ...IBC_2021, discipline: 'structural' }])
  })

  it.each(['model', 'project', 'host'] as const)('never reuses another %s’s signers during a pending request', async (change) => {
    const signoffs = jest.fn().mockResolvedValueOnce(answer(SIX)).mockImplementation(() => new Promise(() => undefined))
    const first = { project: 'p', model: SIX.modelId, host: portWith(signoffs) }
    const { result, rerender } = renderHook(({ host, model, project }) => useApprovalsLog(host as never, project, model), { initialProps: first })
    await settle()
    expect(result.current.state).toBe('ready')
    rerender({ ...first, [change]: change === 'host' ? portWith(signoffs) : 'next' })
    expect(result.current).toEqual({ state: 'loading' })
    expect(signoffs).toHaveBeenCalledTimes(2)
  })

  it('says a change marks no approvals, and that a different code altogether is not compared', async () => {
    show(modelWith(IBC_2021), portWith(jest.fn(async () => answer(logOf(['u1', 'Ana Ruiz', '2021'])))))
    type('codes-instrument', 'NBC')
    await settle()
    expect(impact()).toHaveTextContent('Saving NBC 2021 in place of IBC 2021 won’t mark any approvals “checked against an older rule”. Approvals checked against IBC rules aren’t compared with NBC.')
  })

  it('while loading, and after a failure, never reads as zero and never blocks saving; the save checks again', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    let fail: (err: Error) => void = () => undefined
    const signoffs = jest.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
      .mockImplementation(async () => answer(SIX))
    const { submit } = show(modelWith(IBC_2021), portWith(signoffs))
    type('codes-edition', '2024')
    await settle()
    expect(impact()).toHaveTextContent('Checking which approvals this affects…')
    expect(impact()).not.toHaveTextContent(/any approvals|no approvals|0 approvals/i)
    expect(screen.getByTestId('codes-save')).toBeEnabled()

    await act(async () => fail(new Error('The approvals could not be loaded.')))
    expect(impact()).toHaveTextContent('Couldn’t check which approvals this affects. Couldn\'t reach the app to load the approvals. Check your connection and try again. You can still save; the approvals are checked again then.')
    expect(impact()).not.toHaveTextContent(/any approvals|no approvals|0 approvals/i)
    fireEvent.click(screen.getByTestId('codes-save'))
    await settle()
    expect(submit).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/^Saved\. 5 approvals now read/)).toBeInTheDocument()
  })

  it('keeps a delayed building receipt off a new plumbing edit', async () => {
    let finish!: () => void
    const port = portWith(jest.fn(async () => answer(SIX)))
    port.record.mockImplementationOnce(() => new Promise<ReturnType<typeof answer>>((resolve) => {
      finish = () => resolve(answer({ written: 4 }))
    }))
    const { submit, refresh } = show(modelWith(IBC_2021), port)
    await settle()
    type('codes-edition', '2024')
    fireEvent.click(screen.getByTestId('codes-save'))
    await settle()
    refresh()
    expect(port.record).toHaveBeenCalledTimes(1)
    await pickOption(screen.getByRole('combobox', { name: 'Discipline' }), 'Plumbing')
    await pickOption(screen.getByTestId('codes-supported-edition'), 'IPC 2021')
    await act(async () => finish())
    await settle()
    expect(screen.queryByText(/^Saved\./)).toBeNull()
    expect(screen.getByTestId('codes-save')).toBeEnabled()
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('saves while the approvals are still loading', async () => {
    const signoffs = jest.fn().mockImplementationOnce(() => new Promise(() => undefined)).mockImplementation(async () => answer(SIX))
    const { submit } = show(modelWith(IBC_2021), portWith(signoffs))
    type('codes-edition', '2024')
    fireEvent.click(screen.getByTestId('codes-save'))
    await settle()
    expect(submit).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/^Saved\. 5 approvals now read/)).toBeInTheDocument()
  })

  it('treats an answer without a list of approvals as a failure, not as none', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    show(modelWith(IBC_2021), portWith(jest.fn(async () => answer({}))))
    type('codes-edition', '2024')
    await settle()
    expect(impact()).toHaveTextContent('Couldn’t check which approvals this affects.')
  })

  it('stops loading the approvals when the dialog closes', async () => {
    const signoffs = jest.fn((_input: unknown, _options: { readonly signal: AbortSignal }) => new Promise(() => undefined))
    const { unmount } = show(modelWith(IBC_2021), portWith(signoffs))
    const signal = signoffs.mock.calls[0]?.[1].signal
    expect(signal?.aborted).toBe(false)
    unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('claims no impact for an unconfirmed structural draft, and shows it once confirmed', async () => {
    const structural: CodeOfRecord = { ...IBC_2021, discipline: 'structural' }
    const port = portWith(jest.fn(async () => answer(SIX)))
    const { state, submit } = show(modelWith(structural), port)
    await settle()
    await pickOption(screen.getByRole('combobox', { name: 'Discipline' }), 'Structural')
    await pickOption(screen.getByTestId('codes-structural-confirmation'), 'Unconfirmed draft')
    await pickOption(screen.getByTestId('codes-structural-edition'), 'IBC 2024')
    expect(screen.getByTestId('codes-save')).toBeEnabled()
    expect(impact()).toBeEmptyDOMElement()
    await pickOption(screen.getByTestId('codes-structural-confirmation'), 'Confirmed and recorded')
    expect(impact()).toHaveTextContent('5 approvals will read')
    await pickOption(screen.getByTestId('codes-structural-confirmation'), 'Unconfirmed draft')
    fireEvent.click(screen.getByTestId('codes-save'))
    await settle()
    expect(screen.getByText('Saved as an unconfirmed draft. The current code of record is unchanged; approvers were not notified.')).toBeInTheDocument()
    expect(submit).toHaveBeenCalledTimes(1)
    expect(port.record).not.toHaveBeenCalled()
    expect(codesOfRecord(state.model.elements)).toEqual([structural])
  })

  it('where no approvals are kept, says so before and after saving instead of showing none', async () => {
    show(modelWith(IBC_2021))
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/Changing a code here notifies nobody, because no record is kept/)
    type('codes-edition', '2024')
    await settle()
    expect(impact()).toHaveTextContent('Which approvals this affects can’t be shown, because no record is kept here of which code each approval was checked against.')
    fireEvent.click(screen.getByTestId('codes-save'))
    await settle()
    expect(screen.getByText(NOT_KEPT)).toBeInTheDocument()
  })

  it('the description says signers are told only where approvals are kept', async () => {
    show(modelWith(IBC_2021), portWith(jest.fn(async () => answer(SIX))))
    await settle()
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAccessibleDescription(/tells each person whose approvals it leaves “checked against an older rule”, once/)
    expect(dialog).not.toHaveAccessibleDescription(/notifies nobody/)
  })
})

describe('signers in words', () => {
  it.each([
    [['Ana Ruiz'], 'Signed by Ana Ruiz.'],
    [['Ben Cole', 'Ana Ruiz'], 'Signed by Ana Ruiz and Ben Cole.'],
    [['A', 'B', 'C'], 'Signed by A, B and C.'],
    [['A', 'B', 'C', 'D', 'E', 'F'], 'Signed by A, B, C and 3 more.'],
    [['A', ' '], 'Signed by A and 1 more.'],
    [[''], 'Signed by 1 person.'],
  ])('%j', (names, words) => {
    expect(signedByWords(names.map((signerName) => ({ signerName })))).toBe(words)
  })
})

describe('after saving: who was told', () => {
  const after = (log: ModelSignoffsResponse, written: number, codes = [IBC_2024]) => {
    const port = portWith(jest.fn(async () => answer(log)), written)
    return tellSignersAfterCodeSaved(port as never, { projectId: 'p', modelId: 'code-change-impact', before: [IBC_2021], after: codes, current: { codesOfRecord: codes, rules: [] } })
  }

  it('one person told; already told; nobody affected; the code itself unchanged', async () => {
    const one = logOf(['u1', 'Ana Ruiz', '2021'])
    await expect(after(one, 1)).resolves.toBe('Saved. 1 approval now reads “checked against an older rule”; 1 person was told.')
    await expect(after(one, 0)).resolves.toBe('Saved. 1 approval now reads “checked against an older rule”; their signers already heard about this change.')
    await expect(after(logOf(['u1', 'Ana Ruiz', '2024']), 0)).resolves.toBe('Saved. This change marked no approvals “checked against an older rule”, so nobody was notified.')
    await expect(after(one, 0, [IBC_2021])).resolves.toBe('Saved. The code itself didn’t change, so nobody was notified.')
  })
})
