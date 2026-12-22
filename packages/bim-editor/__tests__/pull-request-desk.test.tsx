/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_SETTINGS, asElementId, asRevision, type BranchRef } from '@permitzip/bim-kernel'
import type { PullRequestAction, PullRequestResult, PullRequestView } from '@permitzip/bim-sync'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { PullRequestDesk, type DeskProps } from '../src/editor/pull-requests/PullRequestDesk'

// Radix measures its form checkboxes. jsdom has no layout observer.
beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

const author = { id: 'designer', name: 'Designer' }
const reviewer = { id: 'owner', name: 'Lead' }
const date = '2026-07-02T20:01:00Z'
const source: BranchRef = {
  branchId: 'east', modelId: 'model~east', baseModelId: 'model', parentBranchId: 'wing', baseRevision: 3,
  name: 'East lobby', createdAt: date, createdBy: author.id, state: 'open',
}
const pull: PullRequestView = {
  id: 'review', proposalId: 'approval-set', number: 4, version: 7, status: 'open',
  author, title: 'Lobby partitions', body: 'Adjust clearance', createdAt: date, updatedAt: date,
  branchId: source.branchId, branchName: source.name, branchHead: 5, mainHead: 9, targetName: 'Wing',
  baseRevision: 3, targetId: 'wing', reviewers: [{ ...reviewer, state: 'pending' }],
  checks: null, blockers: ['Owner approval needed'], elementIds: ['wall'],
  threads: [{ id: 'thread-secret', comments: [{ id: 'question', author, body: 'Clearance?', createdAt: date }], resolved: false }],
  events: [{ id: 'comment', author, body: 'Clearance?', createdAt: date, kind: 'commented', branchHead: 5, mainHead: 9 },
    { id: 'event', author, body: 'thread-secret', createdAt: date, kind: 'reopened_thread', branchHead: 5, mainHead: 9 }],
  canReview: true, canManage: false, canComment: true, canMerge: false,
}
const result: PullRequestResult = { viewerId: reviewer.id, canConfigure: false, candidates: [author, reviewer], pulls: [pull] }

function mount(reply: (action: PullRequestAction) => PullRequestResult, options: Partial<DeskProps> = {}, live = false, land?: () => Promise<void>) {
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const request = jest.fn(async (action: PullRequestAction) => reply(action))
  const host = { ...local, data: { ...local.data, pullRequests: { request, live, land } } }
  render(<EditorHostProvider host={host}>
    <PullRequestDesk projectId="project" projectName="Studio" currentBranch={source} branches={[source]}
      model={{ modelId: source.modelId, revision: asRevision(5), settings: DEFAULT_SETTINGS, elements: {}, connections: [] }}
      connected canEdit blockedReason="" onShowInModel={jest.fn()} onOpenSheet={jest.fn()} {...options} />
  </EditorHostProvider>)
  return request
}
const click = (id: string) => fireEvent.click(screen.getByTestId('pr-' + id))
const fill = (id: string, value: string) => fireEvent.change(screen.getByTestId('pr-' + id), { target: { value } })

it('filters by state and reviewer, replies with the current version and preserves a refused review note', async () => {
  const request = mount(action => {
    if (action.action === 'pullList') return { ...result, pulls: [pull, { ...pull, id: 'other', number: 2, status: 'closed', reviewers: [] }] }
    if (action.action === 'pullReview') throw new Error('A newer revision needs review.')
    if (action.action === 'pullComment') return { ...result, pull: { ...pull, version: 8 } }
    return { ...result, pull }
  })
  expect(await screen.findByTestId('pr-row-2')).toBeVisible()
  click('filter-closed')
  expect(screen.queryByTestId('pr-row-4')).toBeNull()
  click('filter-all')
  fill('search', '#4 wing')
  fill('filter-reviewer', reviewer.id)
  expect(screen.queryByTestId('pr-row-2')).toBeNull()
  click('row-4')
  expect(await screen.findByText('Clearance?')).toBeVisible()
  expect(screen.queryByText('thread-secret')).toBeNull()
  expect(screen.queryByTestId('pr-merge')).toBeNull()
  click('reply')
  fill('reply-body', 'Check the latch side.')
  click('reply-submit')
  await waitFor(() => expect(screen.queryByTestId('pr-reply-body')).toBeNull())
  expect(request).toHaveBeenCalledWith({ action: 'pullComment', id: pull.id, version: 7, threadId: 'thread-secret', body: 'Check the latch side.' })
  expect(screen.getByTestId('pr-request-changes')).toBeDisabled()
  fill('review-body', 'Widen the door')
  click('request-changes')
  expect(await screen.findByRole('alert')).toHaveTextContent('A newer revision needs review.')
  expect(request).toHaveBeenCalledWith({ action: 'pullReview', id: pull.id, version: 8, decision: 'changes_requested', note: 'Widen the door' })
  expect(screen.getByTestId('pr-review-body')).toHaveValue('Widen the door')
})

it('opens an existing branch review, preserving implicit reviewers on a title edit', async () => {
  const request = mount(action => action.action === 'pullList' ? result :
    { ...result, pull: { ...pull, author: reviewer, canManage: true } }, { focusRecordId: 'branch:east' })
  fireEvent.click(await screen.findByTestId('pr-edit'))
  expect(request).toHaveBeenCalledWith({ action: 'pullGet', id: pull.id })
  expect(screen.queryByTestId('pr-reviewer-owner')).toBeNull()
  fill('title', 'Move partitions')
  click('create')
  await waitFor(() => expect(request).toHaveBeenLastCalledWith({
    action: 'pullEdit', id: pull.id, version: 7, title: 'Move partitions', body: pull.body,
  }))
})

it('compares with the real parent and submits a draft pinned to those revisions', async () => {
  const read = jest.fn(async () => ({ type: 'state_at_result' as const, revision: 9, requestId: 'read', elements: { wall: null } }))
  const request = mount(action => action.action === 'pullList' ? { ...result, pulls: [] } : { ...result, pull },
    { focusRecordId: 'branch:east', branchChannel: { branch: () => source, request: read, branchesAvailable: () => true },
      requestMergePreview: async () => ({
        branchId: source.branchId, branchName: source.name, branchHead: 5, baseRevision: 3, mainHead: 9,
        conflicts: [], alreadyOnMain: 0, parts: [{ discipline: 'architecture', responsibilityIds: [],
          elementIds: [asElementId('wall')], deltaDigest: 'one', lastChangedRevision: 5, approvers: [] }],
      }) })
  expect(await screen.findByText(/Sample of differences/)).toBeVisible()
  expect(read).toHaveBeenCalledWith({ type: 'state_at', model: { branchId: 'wing' }, revision: 9, ids: ['wall'] })
  fill('title', 'Check lobby')
  click('draft')
  click('reviewer-designer')
  click('create')
  await waitFor(() => expect(request).toHaveBeenLastCalledWith({
    action: 'pullCreate', branchId: 'east', branchHead: 5, mainHead: 9, title: 'Check lobby', body: '', draft: true, reviewerIds: ['designer'],
  }))
})

it('keeps draft assignment distinct from a review request, preserving creation in Conversation', async () => {
  const draft: PullRequestView = {
    ...pull, status: 'draft', canReview: false, canManage: true, threads: [],
    events: [{ id: 'creation', author, kind: 'draft', createdAt: date, branchHead: 5, mainHead: 9, body: pull.title }],
  }
  mount(() => ({ ...result, pull: draft }), { focusRecordId: draft.id })
  expect(await screen.findByText('Assigned')).toBeVisible()
  expect(screen.getByTestId('pr-ready')).toBeEnabled()
  expect(screen.queryByTestId('pr-approve')).toBeNull()
  expect(screen.queryByText('Owner approval needed')).toBeNull()
  expect(screen.getAllByText(pull.title)).toHaveLength(1)
  expect(screen.queryByTestId('pr-tab-activity')).toBeNull()
  expect(await screen.findByText('marked as draft')).toBeVisible()
})

it('requires merge confirmation and uses the returned review status even after a successful landing request', async () => {
  const land = jest.fn(async () => {})
  const request = mount(() => ({ ...result, viewerId: author.id, pull: {
    ...pull, canMerge: true, canManage: true, canReview: false, blockers: [], reviewers: [{ ...reviewer, state: 'approved' }],
  } }), { focusRecordId: pull.id, onMergePullRequest: land })
  fireEvent.click(await screen.findByTestId('pr-merge'))
  expect(land).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Confirm merge' }))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  expect(land).toHaveBeenCalledWith('approval-set')
  expect(request).toHaveBeenLastCalledWith({ action: 'pullGet', id: pull.id })
  expect(screen.queryByText('Merged into Wing')).toBeNull()
})

it('keeps the review open and says what a merge left out, one reason per line', async () => {
  const words = 'Nothing was merged.\nElectrical: Circuit 1 needs run segment old.\nArchitecture waits: what it depends on couldn\'t land just now.'
  const request = mount(() => ({ ...result, viewerId: author.id, pull: {
    ...pull, canMerge: true, canManage: true, canReview: false, blockers: [], reviewers: [{ ...reviewer, state: 'approved' }],
  } }), { focusRecordId: pull.id }, true, async () => { throw new Error(words) })
  fireEvent.click(await screen.findByTestId('pr-merge'))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm merge' }))
  const alert = await screen.findByText(/Nothing was merged/)
  expect(alert.textContent).toBe(words)
  expect(alert).toHaveClass('whitespace-pre-line')
  expect(screen.getByTestId('pr-merge')).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
})

it('provides the source branch and review together while reading checks on Main', async () => {
  const onOpenPullRequestBranch = jest.fn()
  mount(() => ({ ...result, pull }), { currentBranch: null, onOpenPullRequestBranch, focusRecordId: pull.id })
  fireEvent.mouseDown(await screen.findByTestId('pr-tab-checks'), { button: 0 })
  expect(await screen.findByText('Checks have not run for this revision.')).toBeVisible()
  expect(screen.getByTestId('pr-open-branch')).toBeVisible()
  click('open-branch')
  expect(onOpenPullRequestBranch).toHaveBeenCalledWith(source.branchId, pull.id)
})

it('finds assigned open requests and distinguishes reviewer requests and findings in threads', async () => {
  const threads = (['request_review', 'finding'] as const).map(purpose => ({
    id: purpose, resolved: false, comments: [{ id: purpose, createdAt: date, author, body: 'Check clearance', purpose, recipients: purpose === 'request_review' ? [reviewer] : undefined }],
  }))
  mount(action => action.action === 'pullList'
    ? { ...result, pulls: [pull, { ...pull, id: 'unassigned', number: 2, reviewers: [] }, { ...pull, id: 'later', number: 3, status: 'draft' }] }
    : { ...result, pull: { ...pull, threads } })
  fireEvent.click(await screen.findByTestId('pr-filter-mine'))
  expect(screen.queryByTestId('pr-row-2')).toBeNull()
  expect(screen.queryByTestId('pr-row-3')).toBeNull()
  click('row-4')
  const rows = await screen.findAllByTestId('pr-thread')
  expect(rows[0]).toHaveTextContent('Review requested')
  expect(rows[0]).toHaveTextContent('For Lead')
  expect(rows[1]).toHaveTextContent('Finding')
})

it('directs owners without merge permission to branch rules after approval', async () => {
  mount(() => ({ ...result, canConfigure: true, pull: { ...pull, blockers: [], canManage: true, reviewers: [{ ...reviewer, state: 'approved' }] } }),
    { focusRecordId: pull.id })
  expect(await screen.findByTestId('pr-merge-status')).toHaveTextContent('Open Branch rules')
  expect(screen.getByTestId('pr-merge')).toBeDisabled()
})

it('guides a disconnected author to reconnect before merging', async () => {
  mount(() => ({ ...result, viewerId: author.id, pull: { ...pull, blockers: [], canManage: true, canMerge: true } }),
    { focusRecordId: pull.id, connected: false })
  expect(await screen.findByTestId('pr-merge-status')).toHaveTextContent('Reconnect to East lobby before merging into Wing.')
  expect(screen.getByTestId('pr-merge')).toBeDisabled()
})

it('clears the old project’s review list immediately when the same reviewer changes project', async () => {
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const request = jest.fn().mockResolvedValueOnce(result).mockResolvedValue({ ...result, pulls: [] })
  const host = { ...local, data: { ...local.data, pullRequests: { request } } }
  const desk = (projectId: string) => <EditorHostProvider host={host}>
    <PullRequestDesk projectId={projectId} projectName={projectId} model={null}
      connected canEdit blockedReason="" onShowInModel={jest.fn()} onOpenSheet={jest.fn()} />
  </EditorHostProvider>
  const { rerender } = render(desk('east'))
  expect(await screen.findByTestId('pr-row-4')).toBeVisible()
  rerender(desk('west'))
  expect(screen.queryByTestId('pr-row-4')).toBeNull()
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
})

it('interleaves agent edits with discussion and preserves drafts while the live preview advances', async () => {
  let current = pull
  const request = mount(() => ({ ...result, pull: current }), { focusRecordId: pull.id }, true)
  await screen.findByText('Clearance?')
  fill('comment-body', 'Keep my question')
  const commits = Array.from({ length: 4 }, (_, i) => ({
    actorName: 'Design assistant', actorKind: 'agent' as const, committedAt: new Date(Date.parse(date) + 1000 * (i + 1)).toISOString(),
    summary: 'Adjust wall ' + i, elementCount: 1, revision: i + 6,
  }))
  current = { ...pull, branchHead: 9, submitted: { branchHead: 5, mainHead: 9 }, canReview: false, version: 8, commits,
    checks: { revision: 9, complete: true, counts: { error: 0, warning: 2, info: 0 }, total: 2, words: 'Check doors', top: [] } }
  fireEvent.focus(window)
  const last = await screen.findByText('Adjust wall 3')
  expect(screen.getByText('Clearance?').compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.queryByText('Adjust wall 0')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /4 commits/ }))
  expect(screen.getByText('Adjust wall 0')).toBeVisible()
  expect(screen.getByTestId('pr-comment-body')).toHaveValue('Keep my question')
  expect(screen.queryByTestId('pr-approve')).toBeNull()
  expect(screen.getByTestId('pr-tab-checks')).toHaveTextContent('2')
  expect(screen.queryByTestId('pr-tab-activity')).toBeNull()
  fireEvent.click(screen.getByLabelText('Add a reaction'))
  fireEvent.click(await screen.findByLabelText('Heart'))
  await waitFor(() => expect(request).toHaveBeenCalledWith({
    action: 'pullReact', id: pull.id, version: 8, commentId: 'question', kind: 'heart', active: true,
  }))
  await waitFor(() => expect(screen.getByTestId('pr-reload')).toBeEnabled())
  expect(screen.getByTestId('pr-comment-body')).toHaveValue('Keep my question')
})

it('identifies partial coverage separately from the revision and finding count', async () => {
  const group = { ran: true, error: 0, warning: 0, info: 0 }
  const checks = { revision: 5, total: 1, words: 'Partial check', complete: false,
    counts: { error: 0, warning: 1, info: 0 }, top: [],
    checks: { clash: { ...group, note: 'Checked 5000 of 7029 changes.' }, sheet: { ...group, warning: 1 }, validation: group },
  }
  mount(() => ({ ...result, pull: { ...pull, checks } }), { focusRecordId: pull.id }, true)
  fireEvent.mouseDown(await screen.findByTestId('pr-tab-checks'), { button: 0 })
  expect(screen.getByText('Partial coverage')).toBeVisible()
  expect(screen.getByText('Checked 5000 of 7029 changes.')).toBeVisible()
  expect(screen.getByText(/Source branch r5 only\. Rebase and refresh to include target changes\. · 1 finding/)).toBeVisible()
  expect(screen.getAllByText('Complete')).toHaveLength(2)
})

it.each([0, 2])('keeps a skipped removal visible alongside %s live changes', async (checked) => {
  const group = { ran: true, error: 0, warning: 0, info: 0 }
  const checks = { revision: 5, total: 0, complete: true, checked, removed: 1,
    scope: { model: 'source' as const, baseRevision: 3, targetRevision: 9 },
    counts: { error: 0, warning: 0, info: 0 }, top: [], words: 'Inspect the comparison.',
    checks: { clash: group, sheet: group, validation: group },
  }
  mount(() => ({ ...result, pull: { ...pull, checks } }), { focusRecordId: pull.id }, true)
  expect(await screen.findByText('Review removals')).toBeVisible()
  fireEvent.mouseDown(screen.getByTestId('pr-tab-checks'), { button: 0 })
  expect(screen.getByText(/Source branch r5 only\. Base r3, target r9\. Rebase/)).toBeVisible()
  expect(screen.getByText(/1 removed element was not checked/)).toBeVisible()
  expect(screen.queryByText('Source checks passed')).toBeNull()
  expect(screen.queryAllByText('Complete')).toHaveLength(checked ? 3 : 0)
})


it.each([
  { viewerId: author.id, canManage: true },
  { viewerId: 'merge-admin', canManage: false },
])('confirms the reviewed pair from Main as $viewerId without navigating to the source', async ({ viewerId, canManage }) => {
  const land = jest.fn(async () => {})
  const onOpenPullRequestBranch = jest.fn()
  const request = mount(() => ({ ...result, viewerId, pull: {
    ...pull, canMerge: true, canManage, canReview: false, blockers: [],
  } }), { currentBranch: null, focusRecordId: pull.id, onOpenPullRequestBranch }, false, land)
  fireEvent.click(await screen.findByTestId('pr-merge'))
  expect(land).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Confirm merge' }))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  expect(land).toHaveBeenCalledWith({
    id: 'review', version: 7, proposalId: 'approval-set', branchId: 'east', targetId: 'wing', branchHead: 5, mainHead: 9,
  })
  expect(onOpenPullRequestBranch).not.toHaveBeenCalled()
  expect(request).toHaveBeenLastCalledWith({ action: 'pullGet', id: pull.id })
})
