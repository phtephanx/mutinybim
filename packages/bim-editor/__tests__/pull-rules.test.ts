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
