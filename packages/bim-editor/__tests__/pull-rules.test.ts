/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { PullRequestRules } from '../src/editor/pull-requests/PullRequestRules'
import type { PullRequestResult } from '@permitzip/bim-sync'

const defaults = { reviewerIds: [], minimumApprovals: 0, requireChecks: true, requireResolved: false, blockDirectEdits: false }
const result: PullRequestResult = {
  viewerId: 'owner', canConfigure: true, rules: { version: 4, defaults, branches: { east: { ...defaults, requireResolved: true } } },
  candidates: [{ id: 'editor', name: 'Editor' }], pulls: [],
}
test('owner can protect Main without changing inherited checks or sibling rules', async () => {
  const port = { request: jest.fn().mockResolvedValue(result) }
  render(createElement(PullRequestRules, { port, result, branches: [{ id: 'east', name: 'East' }], onChange: jest.fn() }))
  fireEvent.click(screen.getByRole('checkbox', { name: /Block direct edits/ }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Editor' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(await screen.findByText('Saved rules for Main.')).toBeVisible()
  expect(port.request).toHaveBeenCalledWith({ action: 'pullRules', rules: {
      ...result.rules, branches: { ...result.rules!.branches, main: { ...defaults, blockDirectEdits: true, reviewerIds: ['editor'] } },
  } })
})

test('rules are absent for a contributor', async () => {
  const port = { request: jest.fn() }
  render(createElement(PullRequestRules, { port, result: { ...result, canConfigure: false }, branches: [], onChange: jest.fn() }))
  expect(screen.queryByText('Save rules')).toBeNull()
})

test('merge permissions are opt-in and independent of required reviewers', async () => {
  const port = { request: jest.fn().mockResolvedValue(result) }
  const owner = { ...result, candidates: [...result.candidates, { id: result.viewerId, name: 'Lead' }] }
  render(createElement(PullRequestRules, { port, result: owner, branches: [], onChange: jest.fn() }))
  const ownerBox = screen.getByRole('checkbox', { name: 'Allow the model owner to merge' })
  const editorBox = screen.getByRole('checkbox', { name: 'Allow Editor to merge' })
  expect(ownerBox).not.toBeChecked()
  expect(editorBox).not.toBeChecked()
  expect(screen.queryByRole('checkbox', { name: 'Allow Lead to merge' })).toBeNull()
  fireEvent.click(ownerBox)
  expect(editorBox).not.toBeChecked()
  fireEvent.click(editorBox)
  expect(screen.getByRole('checkbox', { name: 'Editor' })).not.toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(await screen.findByText('Saved rules for Main.')).toBeVisible()
  expect(port.request).toHaveBeenCalledWith({ action: 'pullRules', rules: {
    ...result.rules, branches: { ...result.rules!.branches, main: { ...defaults, allowOwnerMerge: true, mergeAdminIds: ['editor'] } },
  } })
})

test('can revoke inherited merge access on Main and retain unsaved edits on refusal', async () => {
  const port = { request: jest.fn().mockRejectedValue(new Error('Rules changed.')) }
  const rules = { ...result.rules!, defaults: { ...defaults, allowOwnerMerge: true, mergeAdminIds: ['removed'] } }
  const onChange = jest.fn()
  render(createElement(PullRequestRules, { port, result: { ...result, rules }, branches: [], onChange }))
  const ownerBox = screen.getByRole('checkbox', { name: 'Allow the model owner to merge' })
  const removed = screen.getByRole('checkbox', { name: /Allow Former editor/ })
  expect(ownerBox).toBeChecked()
  expect(removed).toBeChecked()
  fireEvent.click(ownerBox)
  fireEvent.click(removed)
  fireEvent.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Rules changed.')
  expect(port.request).toHaveBeenCalledWith({ action: 'pullRules', rules: {
    ...rules, branches: { ...rules.branches, main: { ...defaults, allowOwnerMerge: false, mergeAdminIds: [] } },
  } })
  expect(onChange).not.toHaveBeenCalled()
  expect(ownerBox).not.toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: 'Discard edits' }))
  expect(ownerBox).toBeChecked()
})

test('the owner can distinguish equal editor names and grant only the selected account', async () => {
  const port = { request: jest.fn().mockResolvedValue(result) }
  const people = [
    { id: 'editor-west', name: 'Alex Gray' },
    { id: 'editor-east', name: 'Alex Gray' },
    { id: 'editor-north', name: ' ALEX  GRAY ' },
  ]
  const options = { port, branches: [], onChange: jest.fn() }
  const { rerender } = render(createElement(PullRequestRules, { ...options, result: { ...result, candidates: people } }))
  const byId = (id: string) => screen.getByRole('checkbox', { name: 'Allow Alex Gray (' + id + ') to merge' })
  expect(screen.getAllByText('Alex Gray (editor-east)')).toHaveLength(2)
  expect(screen.getAllByText(/editor-north/)).toHaveLength(2)
  fireEvent.click(byId('editor-east'))
  rerender(createElement(PullRequestRules, { ...options, result: { ...result, candidates: [...people].reverse() } }))
  expect(byId('editor-west')).not.toBeChecked()
  expect(byId('editor-east')).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Alex Gray (editor-east)' })).not.toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: 'Save rules' }))
  expect(await screen.findByText('Saved rules for Main.')).toBeVisible()
  expect(port.request).toHaveBeenCalledWith({ action: 'pullRules', rules: {
    ...result.rules, branches: { ...result.rules?.branches, main: { ...defaults, mergeAdminIds: ['editor-east'] } },
  } })
})
