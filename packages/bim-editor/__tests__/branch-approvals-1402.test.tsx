/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, executeCommand, branchApprovalsOf, type ModelState } from '@permitzip/bim-kernel'
import { PROTOCOL_FEATURES } from '@permitzip/bim-sync'
import { BranchApprovalDialog } from '../src/editor/branches/BranchApprovalDialog'
import { ModelSession } from '../src/editor/model-session'
import { SessionChromeStore } from '../src/editor/state/session-chrome-store'

const main: ModelState = { modelId: 'sample', revision: asRevision(8), elements: {}, connections: [], settings: DEFAULT_SETTINGS }

function connection() {
  const session = new ModelSession(document.createElement('div'), { id: 'manager', name: 'Owner', kind: 'human' },
    {} as ConstructorParameters<typeof ModelSession>[2], async () => null)
  const client = {
    confirmedModel: () => main, branch: () => null, branchesAvailable: () => true, mergeAvailable: () => false,
    serverProtocolOf: () => ({ features: [PROTOCOL_FEATURES.scriptExactReview] }), saveState: () => ({ pending: 0 }),
  }
  Object.assign(session, { syncModule: { PROTOCOL_FEATURES }, client, status: 'live', authority: { modelId: 'sample' }, copyCanWrite: true, copyCanManage: true })
  const send = jest.spyOn(session, 'submitCommand').mockReturnValue(null)
  return { session, client, send }
}

it('requires a live, explicit manager and write grant on this confirmed Main, even at submit time', () => {
  const { session, client, send } = connection()
  expect(session.canSetBranchApprovals()).toBe(true)
  for (const props of [{ copyCanManage: false }, { copyCanManage: undefined }, { copyCanManage: null }, { copyCanWrite: false }, { copyCanWrite: undefined }, { status: 'offline' }, { status: 'degraded' }]) {
    Object.assign(session, { copyCanManage: true, copyCanWrite: true, status: 'live' }, props)
    expect(session.canSetBranchApprovals()).toBe(false)
    expect(session.setBranchApprovals(main, 'none')).toBeTruthy()
  }
  Object.assign(session, { status: 'live' })
  for (const model of [{ ...main, modelId: 'sample~a' }, { ...main, modelId: 'other' }, { ...main, revision: asRevision(9) }]) {
    client.confirmedModel = () => model
    expect(session.setBranchApprovals(main, 'none')).toBeTruthy()
  }
  client.confirmedModel = () => main
  client.saveState = () => ({ pending: 1 })
  expect(session.setBranchApprovals(main, 'none')).toBeTruthy()
  Object.assign(client, { saveState: () => ({ pending: 0 }), serverProtocolOf: () => ({ features: [] }) })
  expect(session.canSetBranchApprovals()).toBe(false)
  expect(send).not.toHaveBeenCalled()
})

it('refreshes the branch menu even when a manager becomes an editor or an unverified viewer', () => {
  const { session } = connection()
  const store = new SessionChromeStore()
  store.setSource(session)
  expect(store.getSnapshot().canSetBranchApprovals).toBe(true)
  Object.assign(session, { copyCanManage: undefined })
  store.notify()
  expect(store.getSnapshot().canSetBranchApprovals).toBe(false)
})

it('sends only an explicit choice against the exact Main revision, using the same rule as BIMScript', () => {
  const { session, send } = connection()
  const submit = jest.fn((rule: 'none' | 'each_step') => session.setBranchApprovals(main, rule))
  const view = render(<BranchApprovalDialog main={main} pending={false} submit={submit} onClose={jest.fn()} />)
  const select = screen.getByRole('combobox', { name: 'Agent work on development branches' })
  expect(select).toHaveValue('each_step')
  fireEvent.change(select, { target: { value: 'none' } })
  expect(screen.getByText(/delete/i)).toBeVisible()
  expect(screen.getByText(/closing a branch/i)).toBeVisible()
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Allow unattended work' }))
  expect(send).toHaveBeenCalledTimes(1)
  const command = send.mock.calls[0]![0]
  expect(command).toMatchObject({ type: 'batch_edits', expectedHeadRevision: 8,
    commands: [{ type: 'set_branch_approvals', approvals: 'none', expected: 'each_step' }] })
  const result = executeCommand(main, command)
  if (!result.ok) throw new Error(result.error.message)
  expect(branchApprovalsOf(result.model.settings)).toBe('none')
  view.rerender(<BranchApprovalDialog main={main} pending submit={submit} onClose={jest.fn()} />)
  expect(screen.getByText(/Saved rule.*each step/)).toBeVisible()
  expect(select).toBeDisabled()
  view.rerender(<BranchApprovalDialog main={{ ...result.model, revision: asRevision(9) }} pending={false} submit={submit} onClose={jest.fn()} />)
  expect(screen.getByText(/Saved rule.*unattended/)).toBeVisible()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'each_step' } })
  fireEvent.click(screen.getByRole('button', { name: 'Require approval at each step' }))
  expect(submit).toHaveBeenLastCalledWith('each_step')
})

it('keeps refusals visible and discards unattended consent when Main changes', () => {
  const submit = jest.fn(() => 'Your access has changed.')
  const dialog = (model: ModelState) => <BranchApprovalDialog main={model} pending={false} submit={submit} onClose={jest.fn()} />
  const view = render(dialog(main))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'none' } })
  fireEvent.click(screen.getByRole('button', { name: 'Allow unattended work' }))
  expect(screen.getByText('Your access has changed.')).toBeVisible()
  view.rerender(dialog({ ...main, revision: asRevision(9) }))
  expect(screen.getByRole('combobox')).toHaveValue('each_step')
  expect(screen.queryByRole('button', { name: 'Allow unattended work' })).toBeNull()
})
