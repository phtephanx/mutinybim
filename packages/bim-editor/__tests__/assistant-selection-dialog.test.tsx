import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { asElementId, asRevision, DEFAULT_SETTINGS, type AssistantSelectionContext, type ModelState } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { AssistantSelectionDialog } from '../src/editor/connect-agent/AssistantSelectionDialog'
import { assistantSelectionPrompt, captureAssistantSelection, sameAssistantTarget } from '../src/editor/connect-agent/selection-context'

const receipt: AssistantSelectionContext = {
  version: 1, project_id: 'workspace', model_id: 'demo~alternate', branch_id: 'alternate', revision: 7,
  view: { kind: 'plan' }, element_ids: ['L1'],
}

test('capture validates the saved view, element set and exact branch and does not include properties', () => {
  const model: ModelState = {
    modelId: receipt.model_id,
    revision: asRevision(7),
    elements: { L1: { id: asElementId('L1'), kind: 'level', elevationMm: 0, name: 'Private level name', version: 1, authoredRev: {} } },
    connections: [],
    settings: DEFAULT_SETTINGS,
  }
  const input = {
    model, projectId: 'workspace', modelId: 'demo~alternate', branchId: 'alternate',
    ids: ['L1', 'L1'], open: { kind: 'model', mode: 'plan' } as const,
  }
  expect(captureAssistantSelection(input)).toEqual({ context: receipt })
  expect(assistantSelectionPrompt(receipt)).not.toContain('Private level name')
  expect(captureAssistantSelection({ ...input, branchId: null })).toMatchObject({ error: expect.stringContaining('branch') })
  expect(captureAssistantSelection({ ...input, ids: ['missing'] })).toMatchObject({ error: expect.stringContaining('not available') })
  expect(captureAssistantSelection({ ...input, open: { kind: 'view', id: 'missing' } })).toMatchObject({ error: expect.stringContaining('view') })
})

test.each(['light', 'dark'] as const)('shows the unsent draft and refuses stale delivery in %s mode', async (colorScheme) => {
  const draft = jest.fn()
  const close = jest.fn()
  const copy = jest.fn(async (_text: string) => {})
  const prior = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } })
  let why: string | null = null
  try {
    render(
      <MutinyThemeProvider initialColorScheme={colorScheme} initialSystemScheme={colorScheme}>
        <AssistantSelectionDialog context={receipt} blocked={() => why} onClose={close} draft={draft} />
      </MutinyThemeProvider>,
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Rev 7')).toBeInTheDocument()
    expect(screen.getByText('alternate')).toBeInTheDocument()
    expect(screen.getByRole('textbox')).toHaveValue(assistantSelectionPrompt(receipt))
    expect(copy).not.toHaveBeenCalled()
    expect(draft).not.toHaveBeenCalled()
    why = 'This selection is stale. Attach it again.'
    fireEvent.click(screen.getByRole('button', { name: 'Copy draft' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open assistant draft' }))
    expect(screen.getByText(why)).toBeInTheDocument()
    expect(copy).not.toHaveBeenCalled()
    expect(draft).not.toHaveBeenCalled()
    why = null
    fireEvent.click(screen.getByRole('button', { name: 'Copy draft' }))
    await waitFor(() => expect(copy).toHaveBeenCalledWith(assistantSelectionPrompt(receipt)))
    expect(draft).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open assistant draft' }))
    expect(draft).toHaveBeenCalledWith(assistantSelectionPrompt(receipt))
    expect(close).toHaveBeenCalledTimes(1)
  } finally {
    if (prior) Object.defineProperty(navigator, 'clipboard', prior)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

test('a saved draft is hidden if the project, model, open view or selection changes', () => {
  const plan = { kind: 'model', mode: 'plan' } as const
  const matches = (project: string, model: string | null, ids: string[]) => sameAssistantTarget(receipt, project, model, plan, ids)
  expect(matches('workspace', receipt.model_id, ['L1'])).toBe(true)
  expect(matches('other', receipt.model_id, ['L1'])).toBe(false)
  expect(matches('workspace', null, ['L1'])).toBe(false)
  expect(matches('workspace', receipt.model_id, ['L2'])).toBe(false)
  expect(sameAssistantTarget(receipt, 'workspace', receipt.model_id, { kind: 'sheet', id: 'A' }, ['L1'])).toBe(false)
})
