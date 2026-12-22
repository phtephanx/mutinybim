/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { asElementId } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost, jsonAnswer } from '../src/host/local'
import { ProposeMergeDialog } from '../src/editor/merge/ProposeMergeDialog'

const part = { discipline: 'mechanical', elementIds: [asElementId('ahu')], responsibilityIds: [], approvers: ['Rao'], lastChangedRevision: 2, deltaDigest: 'd'.repeat(64) }
const ANSWER = { modelId: 'site', viewerId: 'u', powers: { canName: false, canApprove: true, canPropose: true } }
const preview = { branchId: 'b', branchName: 'Option', baseRevision: 1, branchHead: 2, mainHead: 1, parts: [part], conflicts: [], alreadyOnMain: 0 }
function review(digest: string, targetName?: string) {
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const proposal = { ...preview, id: 'p', status: 'open', proposedBy: 'u', proposedByLabel: 'Rao', createdAt: '2026-12-01T00:00:00Z',
    parts: [{ discipline: part.discipline, uncovered: true, deltaDigest: digest, waiting: null, elementCount: 1, approvers: [] }] }
  const recordLanded = jest.fn(async () => jsonAnswer({ id: 'p', status: 'merged' }))
  const host = { ...local, data: { ...local.data, responsibilities: { ...local.data.responsibilities!,
    merges: async () => jsonAnswer({ ...ANSWER, proposals: [{ ...proposal, id: 'old', status: 'merged' }, proposal] }),
    recordLanded,
  } } }
  const requestPreview = jest.fn(async () => preview)
  const requestApply = jest.fn(async () => ({ allLanded: true, landed: [{ ...part, revision: 3 }], waiting: [] }))
  const onMain = jest.fn()
  render(
    <EditorHostProvider host={host}>
      <ProposeMergeDialog open onOpenChange={jest.fn()} projectId="site" branchId="b" targetName={targetName} blockedReason={null} requestPreview={requestPreview} requestApply={requestApply} onMain={onMain} />
    </EditorHostProvider>,
  )
  return { requestPreview, requestApply, onMain, recordLanded }
}

test('an approval for a same-sized previous edit cannot enable merging a different part', async () => {
  const { requestApply } = review('a'.repeat(64))
  expect(await screen.findByTestId('propose-merge-merge')).toBeDisabled()
  expect(screen.getByTestId('propose-merge-waiting-for')).toHaveTextContent('Update the proposal')
  expect(screen.queryByText('Approved')).toBeNull()
  expect(requestApply).not.toHaveBeenCalled()
})

test('a successful merge keeps its receipt and returns to Main without re-previewing the closed branch', async () => {
  const { requestPreview, requestApply, recordLanded, onMain } = review(part.deltaDigest)
  fireEvent.click(await screen.findByTestId('propose-merge-merge'))
  expect(await screen.findByTestId('propose-merge-result')).toHaveTextContent('Merged into Main')
  expect(requestApply).toHaveBeenCalledWith('p')
  expect(recordLanded).toHaveBeenCalledTimes(1)
  expect(requestPreview).toHaveBeenCalledTimes(1)
  expect(screen.queryByTestId('propose-merge-merge')).toBeNull()
  fireEvent.click(screen.getByText('Back to Main'))
  expect(onMain).toHaveBeenCalledTimes(1)
})

test('a nested branch names its actual merge target in preview, receipt and return action', async () => {
  const { onMain } = review(part.deltaDigest, 'Mechanical')
  fireEvent.click(await screen.findByTestId('propose-merge-merge'))
  expect(await screen.findByTestId('propose-merge-result')).toHaveTextContent('Merged into Mechanical')
  expect(screen.getByText('Propose merge to Mechanical')).toBeVisible()
  expect(screen.getByText(/Option · Rev 2 → Mechanical · Rev 1/)).toBeVisible()
  fireEvent.click(screen.getByText('Back to Mechanical'))
  expect(onMain).toHaveBeenCalledTimes(1)
})

function localReview({ blockedReason = null, revision = 2 }: { blockedReason?: string | null; revision?: number } = {}) {
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync', devProposalQueue: true })
  const ink = { ...part, discipline: 'documentation', elementIds: [asElementId('ink')] }
  const reviewPreview = { ...preview, parts: [ink], alreadyOnMain: 3 }
  const proposal = { ...reviewPreview, id: 'p', status: 'open', proposedBy: 'u', proposedByLabel: 'Rao', createdAt: '2026-12-01T00:00:00Z',
    parts: [{ ...ink, uncovered: true, waiting: 'Waiting', elementCount: 1, mine: { asLead: true, responsibilityId: null }, approvers: [] }] }
  const decideMergePart = jest.fn(async ({ input }: { readonly input: unknown }) => jsonAnswer({ id: 'p', decision: (input as { decision: string }).decision, signoffSeq: 1 }))
  const host = { ...local, data: { ...local.data, responsibilities: { ...local.data.responsibilities!,
    merges: async () => jsonAnswer({ ...ANSWER, proposals: [proposal] }), decideMergePart,
  } } }
  const model = { revision, elements: {
    ink: { kind: 'drawing_item', ownerId: 'sheet', shape: 'markup', markup: { status: 'open', tool: 'marker' } },
    sheet: { kind: 'sheet', title: 'First floor', number: 'A-101' },
  } } as unknown as import('@permitzip/bim-kernel').ModelState
  render(
    <EditorHostProvider host={host}>
      <ProposeMergeDialog open onOpenChange={jest.fn()} projectId="site" branchId="b" blockedReason={blockedReason}
        model={model} requestPreview={async () => reviewPreview} requestApply={jest.fn()} />
    </EditorHostProvider>,
  )
  return decideMergePart
}

test('local reviewer sees the changed markup, its actual sheet and counts before approving the exact digest', async () => {
  const decide = localReview()
  expect(await screen.findByText('1 change to review')).toBeVisible()
  expect(screen.getByText('3 already on Main')).toBeVisible()
  expect(screen.getByText('A-101 · First floor')).toBeVisible()
  expect(screen.getByText('Markup · open')).toBeVisible()
  fireEvent.click(screen.getByTestId('propose-merge-approve'))
  expect(decide).toHaveBeenCalledWith(expect.objectContaining({ input: {
    decision: 'approved', branchHead: 2, deltaDigest: part.deltaDigest, responsibilityId: null,
  } }))
})

test('declining needs a reason and cancelling sends nothing', async () => {
  const decide = localReview()
  fireEvent.click(await screen.findByRole('button', { name: 'Decline' }))
  expect(screen.getByText('Confirm decline')).toBeDisabled()
  fireEvent.click(screen.getByText('Cancel'))
  expect(decide).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Decline' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Check the stair. ' } })
  fireEvent.click(screen.getByText('Confirm decline'))
  expect(decide).toHaveBeenCalledWith(expect.objectContaining({ input: {
    decision: 'declined', note: 'Check the stair.', branchHead: 2, deltaDigest: part.deltaDigest, responsibilityId: null,
  } }))
})

test.each([{ blockedReason: 'View only' }, { revision: 3 }])('blocked or stale reviewers cannot decide or apply %p', async options => {
  const decide = localReview(options)
  expect(await screen.findByTestId('propose-merge-approve')).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Decline' })).toBeDisabled()
  expect(screen.getByTestId('propose-merge-propose')).toBeDisabled()
  expect(screen.getByTestId('propose-merge-merge')).toBeDisabled()
  expect(decide).not.toHaveBeenCalled()
})
