import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, type BranchRef } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import { BranchHeader } from '../src/editor/branches/BranchHeader'
import { NewBranchDialog } from '../src/editor/branches/NewBranchDialog'
import type { BranchChannel } from '../src/editor/branches/useBranches'
import { WorkspaceProvider } from '../src/editor/layout/Workspace'

const branch: BranchRef = {
  branchId: 'dd', modelId: 'demo~dd', baseModelId: 'demo', name: 'Owner review (DD)',
  state: 'open', baseRevision: 10, createdBy: 'Designer', createdAt: '2026-01-01T00:00:00Z',
}

function showHeader(canEdit = true, current = branch, mergeAvailable = false) {
  const onProposeMerge = jest.fn()
  const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const channel: BranchChannel = {
    branchesAvailable: () => true,
    mergeIntoAvailable: () => mergeAvailable,
    branch: () => current,
    request: async () => ({ type: 'branches', requestId: 'r', branches: [current] }),
  }
  render(
    <EditorHostProvider host={host}>
      <TooltipProvider>
        <WorkspaceProvider>
          <BranchHeader channel={channel} connected canEdit={canEdit} revision={11} versions={[]}
            onProposeMerge={onProposeMerge} mergeBlocked={canEdit ? null : 'View only'} />
        </WorkspaceProvider>
      </TooltipProvider>
    </EditorHostProvider>,
  )
  return onProposeMerge
}

async function openPicker() {
  const trigger = screen.getByRole('button', { name: /Branch: Owner review/ })
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  return screen.findByRole('menu')
}

test.each([[true, true, true], [true, false, false], [false, true, false]] as const)(
  'compact picker respects edit access %s and server support %s for merge into branch',
  async (canEdit, available, visible) => {
    showHeader(canEdit, branch, available)
    const menu = await openPicker()
    expect(menu.textContent?.includes('Merge into branch…')).toBe(visible)
  },
)

test('branch commands share the picker without repeating the active branch below the header', async () => {
  const propose = showHeader()
  expect(screen.queryByTestId('branch-banner-actions')).toBeNull()
  const menu = await openPicker()
  expect(menu).toHaveTextContent('Branched from Main v10')
  expect(menu).toHaveTextContent('Back to Main')
  expect(menu).toHaveTextContent('Update from Main')
  expect(menu).toHaveTextContent('Close branch')
  expect(screen.queryByRole('menuitem', { name: /Owner review/ })).toBeNull()
  fireEvent.click(screen.getByTestId('propose-merge-open'))
  expect(propose).toHaveBeenCalledTimes(1)
})

test('a viewer can leave a branch and sees why proposing a merge is unavailable', async () => {
  const propose = showHeader(false)
  const menu = await openPicker()
  expect(menu).toHaveTextContent('Back to Main')
  expect(menu).not.toHaveTextContent('Close branch')
  expect(menu).not.toHaveTextContent('Update from Main')
  const merge = screen.getByTestId('propose-merge-open')
  expect(merge).toHaveAttribute('aria-disabled', 'true')
  expect(merge).toHaveTextContent('View only')
  fireEvent.click(merge)
  expect(propose).not.toHaveBeenCalled()
})

test('a closed branch still shows its warning and a way back', async () => {
  showHeader(true, { ...branch, state: 'closed' })
  expect(await screen.findByRole('status')).toHaveTextContent('This branch was closed')
  expect(screen.getByRole('button', { name: 'Back to Main' })).toBeVisible()
})

test('Now can start while saved versions load, but a missing historical selection never silently starts from Now', async () => {
  const create = jest.fn().mockResolvedValue(undefined)
  const retry = jest.fn()
  const props = { open: true, onOpenChange: jest.fn(), onCreate: create, versions: null }
  const { rerender } = render(<NewBranchDialog {...props} />)
  fireEvent.change(screen.getByPlaceholderText('Lobby option B'), { target: { value: ' New option ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Start branch' }))
  await waitFor(() => expect(create).toHaveBeenCalledWith('New option', undefined))
  rerender(<NewBranchDialog {...props} fromKey="saved:1" versionError="History unavailable" retryVersions={retry} />)
  fireEvent.change(screen.getByPlaceholderText('Lobby option B'), { target: { value: 'Old option' } })
  expect(screen.getByRole('button', { name: 'Start branch' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(retry).toHaveBeenCalledTimes(1)
  rerender(<NewBranchDialog {...props} fromKey="saved:1" versions={[]} />)
  expect(screen.getByRole('button', { name: 'Start branch' })).toBeDisabled()
  expect(create).toHaveBeenCalledTimes(1)
})

test('a branch from a history node starts at that revision even without a saved version', async () => {
  const create = jest.fn().mockResolvedValue(undefined)
  const now = { key: 'now', kind: 'now', revision: 1648, label: 'Now', detail: 'Current' } as const
  render(<NewBranchDialog open onOpenChange={jest.fn()} onCreate={create} versions={[now]} fromKey="history:1574" />)
  expect(screen.getByText('Start at revision 1574.')).toBeVisible()
  fireEvent.change(screen.getByPlaceholderText('Lobby option B'), { target: { value: 'Earlier' } })
  fireEvent.click(screen.getByRole('button', { name: 'Start branch' }))
  await waitFor(() => expect(create).toHaveBeenCalledWith('Earlier', 1574))
})

test('only Main with manager access offers branch approvals and access loss discards the draft', async () => {
  const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const channel: BranchChannel = {
    branchesAvailable: () => true,
    branch: () => null,
    request: async () => ({ type: 'branches', requestId: 'r', branches: [branch] }),
  }
  const submit = jest.fn(() => null)
  const main = { modelId: 'demo', revision: asRevision(11), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  const show = (manager: boolean) => (
    <EditorHostProvider host={host}>
      <TooltipProvider>
        <WorkspaceProvider>
          <BranchHeader channel={channel} connected canEdit revision={11} versions={[]}
            {...(manager ? { approvals: { main, pending: false, submit } } : {})} />
        </WorkspaceProvider>
      </TooltipProvider>
    </EditorHostProvider>
  )
  const menu = async () => {
    fireEvent.keyDown(screen.getByRole('button', { name: /Branch: Main/ }), { key: 'ArrowDown' })
    return screen.findByRole('menu')
  }
  const view = render(show(true))
  await menu()
  fireEvent.click(await screen.findByRole('menuitem', { name: /Branch approvals/ }))
  fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'none' } })
  view.rerender(show(false))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(await menu()).not.toHaveTextContent('Branch approvals')
  view.rerender(show(true))
  fireEvent.click(await screen.findByRole('menuitem', { name: /Branch approvals/ }))
  expect(await screen.findByRole('combobox')).toHaveValue('each_step')
  expect(submit).not.toHaveBeenCalled()
})
