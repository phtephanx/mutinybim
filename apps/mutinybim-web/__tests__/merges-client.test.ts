/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, asElementId, asRevision, executeCommand, type ModelState } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '@permitzip/bim-editor/host'
import { createLocalEditorHost, historyRouter, jsonAnswer } from '@permitzip/bim-editor/host/local'
import { proposalView } from '@permitzip/bim-editor/contracts/bim/merge/model'
import { ProposeMergeDialog } from '@permitzip/bim-editor/editor/merge/ProposeMergeDialog'
import { MergesWaiting } from '@permitzip/bim-editor/editor/checklist/MergesWaiting'
import { proposeMergeFrom, recordLandedFrom } from '@permitzip/bim-editor/contracts/bim/responsibilities/client'
import { hostedResponsibilities } from '../client/merges'

const deltaDigest = 'a'.repeat(64)
const heads = { branchId: 'east', branchName: 'East lobby', mainHead: 3, branchHead: 1, baseRevision: 0 }
const part = { discipline: 'mechanical', responsibilityIds: [], elementIds: ['level'], deltaDigest }
const viewerId = 'owner'
const modelId = 'hall'
const reviewInput = {
  proposal: {
    id: 'review', branch_id: heads.branchId, branch_name: heads.branchName, base_revision: 0,
    branch_head: 1, main_head: 3, parts: [part], conflicts: [], status: 'open',
    proposed_by: 'editor', created_at: '2026-01-01T00:00:00Z',
  },
  targetId: 'renovation', targetName: 'Renovation', decisionLog: 'proposal',
  approvals: [], responsibilities: [], leads: [{ ref: viewerId, label: 'Owner' }], viewerId, labelOf: (id: string) => id === viewerId ? 'Owner' : 'Designer',
} satisfies Parameters<typeof proposalView>[0]
const proposal = proposalView(reviewInput)
const branchChannel = (request: jest.Mock) => ({
  request, branchesAvailable: () => true,
  branch: () => ({ branchId: 'east', modelId: 'hall~east', baseModelId: 'hall', baseRevision: 0,
    name: heads.branchName, createdBy: 'editor', createdAt: reviewInput.proposal.created_at, state: 'open' as const }),
})
const people = { modelId, viewerId, powers: { canApprove: true, canPropose: true, canName: false }, leads: [{ ref: viewerId, label: 'Owner' }], responsibilities: [], deciders: [], canDecideRequests: false, candidates: [], firms: [] }
const merges = { modelId, viewerId, powers: people.powers }
const reply = (body: unknown, status = 200) => jsonAnswer(body, status) as Response

afterEach(() => historyRouter.replace('/'))

test('hosted proposal and landing pin the reviewed parts without uploading model contents or a claimed author', async () => {
  const send = jest.fn().mockResolvedValueOnce(reply({ id: 'review', refreshed: false })).mockResolvedValue(reply({ id: 'review', status: 'merged' }))
  const port = hostedResponsibilities(modelId, viewerId, send)
  const elementIds = [asElementId('level')]
  await proposeMergeFrom(port, modelId, {
    ...heads, alreadyOnMain: 0, conflicts: [], parts: [{ ...part, elementIds, lastChangedRevision: 1, approvers: ['Owner'] }],
  })
  await recordLandedFrom(port, modelId, 'review', { allLanded: true, landed: [{ ...part, elementIds, revision: 4 }] })
  const requests = send.mock.calls.map(([path, init]) => {
    expect(path).toBe('/api/hosted/merges')
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Merge-User': viewerId } })
    return JSON.parse(init.body)
  })
  expect(requests).toEqual([
    { projectId: modelId, request: { action: 'propose', body: { ...heads, digests: [deltaDigest] } } },
    { projectId: modelId, request: { action: 'record', proposalId: 'review', input: { allLanded: true, digests: [deltaDigest] } } },
  ])
  expect((await port.merges({ projectId: 'another' }, {})).ok).toBe(false)
  expect((await port.take({ projectId: modelId, input: {} })).ok).toBe(false)
  expect(send).toHaveBeenCalledTimes(2)
})

test('hosted proposal preserves a nested destination when pinning equal revision numbers', async () => {
  const send = jest.fn().mockResolvedValue(reply({ id: 'review', refreshed: false }))
  await proposeMergeFrom(hostedResponsibilities(modelId, viewerId, send), modelId, {
    ...heads, targetId: 'renovation', alreadyOnMain: 0, conflicts: [],
    parts: [{ ...part, elementIds: [asElementId('level')], lastChangedRevision: 1, approvers: ['Owner'] }],
  })
  expect(JSON.parse(send.mock.calls[0]![1].body).request.body).toEqual({ ...heads, targetId: 'renovation', digests: [deltaDigest] })
})

test('Checklist only resolves names and permits decisions on the proposed source revision, then clears a refused review', async () => {
  historyRouter.replace('/m/hall?view=plan')
  const empty: ModelState = { modelId, revision: asRevision(0), settings: DEFAULT_SETTINGS, connections: [], elements: {} }
  const result = executeCommand(empty, { type: 'create_level', levelId: 'level', name: 'Lobby mezzanine', elevationMm: 3000 })
  if (!result.ok) throw new Error(result.error.message)
  let visible = true
  const send = jest.fn().mockImplementation(async (_path: string, init: RequestInit) => {
    const { request } = JSON.parse(String(init.body))
    if (request.action === 'responsibilities') return reply(people)
    if (request.action === 'list') return reply({
      ...merges, proposals: visible ? [{ ...proposal, parts: proposal.parts.map(part => ({ ...part, lastDecisionSeq: 7 })) }] : [],
    })
    visible = false
    return reply({ error: 'This proposal has changed. Refresh the review.' }, 409)
  })
  const base = createLocalEditorHost({ authorityUrl: 'ws://localhost/sync', userId: viewerId })
  const host = { ...base, data: { ...base.data, responsibilities: hostedResponsibilities(modelId, viewerId, send) } }
  const signing = jest.spyOn(base.data.signing!, 'keys')
  const open = jest.fn()
  const request = jest.fn().mockResolvedValue({ type: 'state_at_result', revision: 3, elements: { level: null } })
  const channel = branchChannel(request)
  const tree = (modelId: string, revision = 1) => createElement(EditorHostProvider, { host,
    children: createElement(MergesWaiting, { projectId: 'hall', model: { ...result.model, modelId, revision: asRevision(revision) }, onReviewMerge: open, branchChannel: channel }),
  })
  const { rerender } = render(tree('hall'))
  expect(await screen.findByTestId('merge-proposal')).toHaveTextContent('East lobby · Rev 1 → Renovation · Rev 3')
  expect(screen.queryByText('Lobby mezzanine')).toBeNull()
  expect(screen.queryByTestId('merge-approve')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Open branch to review' }))
  expect(window.location.search).toBe('?view=plan&branch=east')
  rerender(tree('hall~west'))
  expect(screen.queryByText('Lobby mezzanine')).toBeNull()
  rerender(tree('hall~east', 2))
  expect(screen.getByText(/revision differs/)).toBeVisible()
  expect(screen.queryByTestId('merge-approve')).toBeNull()
  expect(request).not.toHaveBeenCalled()
  rerender(tree('hall~east'))
  expect(await screen.findByText('Lobby mezzanine')).toBeVisible()
  expect(screen.getByText('Added · Level · 3,000 mm')).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith({ type: 'state_at', model: { branchId: 'renovation' }, revision: 3, ids: ['level'] })
  fireEvent.click(screen.getByRole('button', { name: 'Review all changes' }))
  expect(open).toHaveBeenCalledTimes(1)
  expect(signing).not.toHaveBeenCalled()
  expect(screen.queryByTestId('merge-approve-signed')).toBeNull()
  fireEvent.click(screen.getByTestId('merge-decline'))
  expect(screen.getByTestId('merge-decline-confirm')).toBeDisabled()
  expect(screen.queryByTestId('merge-decline-signed')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  fireEvent.click(screen.getByTestId('merge-approve'))
  expect(await screen.findByText(/This proposal has changed/)).toBeVisible()
  expect(JSON.parse(send.mock.calls[2]![1].body)).toMatchObject({
    projectId: modelId, request: { action: 'decide', proposalId: 'review', input: { decision: 'approved', branchHead: 1, deltaDigest, expectedDecisionSeq: 7 } },
  })
  expect(screen.queryByTestId('merge-approved-by-you')).toBeNull()
  expect(screen.queryByText('Lobby mezzanine')).toBeNull()
})

test('a prior hosted approval still needs the proposer to merge and never claims a signature', async () => {
  historyRouter.replace('/m/hall?branch=east')
  const approved = proposalView({
    ...reviewInput, targetId: null, targetName: 'Main',
    approvals: [{ proposal_id: 'review', responsibility_id: null, approver_id: viewerId, decision: 'approved', note: null,
      branch_head: 1, delta_digest: deltaDigest, signoff_seq: 8, decided_at: '2026-01-01T00:05:00Z' }],
  })
  const send = jest.fn().mockResolvedValue(reply({ ...people, proposals: [approved] }))
  const base = createLocalEditorHost({ authorityUrl: 'ws://localhost/sync', userId: viewerId })
  const host = { ...base, data: { ...base.data, responsibilities: hostedResponsibilities(modelId, viewerId, send) } }
  const model: ModelState = { modelId: 'hall~east', revision: asRevision(1), settings: DEFAULT_SETTINGS, connections: [], elements: {} }
  const request = jest.fn().mockResolvedValue({ type: 'state_at_result', revision: 3, elements: {
    level: { id: 'level', kind: 'level', name: 'Upper', elevationMm: 4200 },
  } })
  render(createElement(EditorHostProvider, { host,
    children: createElement(MergesWaiting, { projectId: modelId, model, onReviewMerge: jest.fn(), branchChannel: branchChannel(request) }),
  }))
  expect(await screen.findByTestId('merge-approved-by-you')).toBeVisible()
  expect(request).toHaveBeenCalledWith({ type: 'state_at', model: 'main', revision: 3, ids: ['level'] })
  expect(screen.getByText('Removed · Level · 4,200 mm')).toBeVisible()
  expect(screen.getByText(/Awaiting merge. Designer can merge approved parts into Main/)).toBeVisible()
  expect(screen.getByTestId('merges-waiting-empty')).toHaveTextContent('No approvals are waiting for you.')
  expect(screen.queryByTestId('merge-recorded')).toBeNull()
  expect(screen.queryByTestId('merge-approve')).toBeNull()
})

const livePart = { ...part, elementIds: [asElementId('level')], lastChangedRevision: 1, approvers: ['Owner'] }
const preview = { ...heads, alreadyOnMain: 0, conflicts: [], parts: [livePart] }

function renderApprovedMerge(current = preview) {
  const approved = { ...proposal, proposedBy: viewerId, parts: proposal.parts.map(p => ({ ...p, waiting: null })) }
  const send = jest.fn().mockResolvedValueOnce(reply({ ...merges, proposals: [approved] }))
    .mockResolvedValue(reply({ error: 'Receipt unavailable.' }, 503))
  const base = createLocalEditorHost({ authorityUrl: 'ws://localhost/sync', userId: viewerId })
  const host = { ...base, data: { ...base.data, responsibilities: hostedResponsibilities(modelId, viewerId, send) } }
  const requestApply = jest.fn().mockResolvedValue({ allLanded: true, waiting: [], landed: [{ ...livePart, revision: 4 }] })
  render(createElement(EditorHostProvider, { host,
    children: createElement(ProposeMergeDialog, {
      open: true, projectId: modelId, branchId: heads.branchId, targetName: 'Renovation',
      onOpenChange: jest.fn(), blockedReason: null, requestPreview: async () => current, requestApply,
    }),
  }))
  return requestApply
}

test.each([
  { ...preview, baseRevision: 1 },
  { ...preview, branchHead: 2 },
  { ...preview, mainHead: 4 },
  { ...preview, parts: [livePart, { ...livePart, discipline: 'electrical', deltaDigest: 'b'.repeat(64) }] },
])('a changed hosted preview needs an updated proposal before landing (#%#)', async current => {
  const requestApply = renderApprovedMerge(current)
  expect(await screen.findByTestId('propose-merge-merge')).toBeDisabled()
  expect(screen.getByTestId('propose-merge-waiting-for')).toHaveTextContent('Choose Update proposal')
  expect(screen.getByTestId('propose-merge-propose')).toBeEnabled()
  expect(requestApply).not.toHaveBeenCalled()
})

test('the landing stands when the hosted receipt cannot be confirmed', async () => {
  const requestApply = renderApprovedMerge()
  fireEvent.click(await screen.findByTestId('propose-merge-merge'))
  expect(await screen.findByTestId('propose-merge-notice')).toHaveTextContent("couldn't confirm the saved merge receipt")
  expect(screen.getByTestId('propose-merge-result')).toHaveTextContent('Merged into Renovation')
  expect(screen.getByText(/East lobby · Rev 1 → Renovation · Rev 4/)).toBeVisible()
  expect(requestApply).toHaveBeenCalledWith('review')
})

test('a stale read blocks approval, then a branch rename and concurrent parent height change show both saved values', async () => {
  historyRouter.replace('/m/hall?branch=east')
  const empty: ModelState = { modelId: 'hall~east', revision: asRevision(0), settings: DEFAULT_SETTINGS, connections: [], elements: {} }
  const result = executeCommand(empty, { type: 'create_level', levelId: 'level', name: 'Upper renamed', elevationMm: 3000 })
  if (!result.ok) throw new Error(result.error.message)
  const send = jest.fn().mockResolvedValue(reply({ ...people, proposals: [proposal] }))
  const base = createLocalEditorHost({ authorityUrl: 'ws://localhost/sync', userId: viewerId })
  const host = { ...base, data: { ...base.data, responsibilities: hostedResponsibilities(modelId, viewerId, send) } }
  const request = jest.fn().mockResolvedValueOnce({ type: 'state_at_result', revision: 4, elements: { level: null } })
    .mockResolvedValueOnce({ type: 'state_at_result', revision: 3, elements: {
      level: { ...result.model.elements[asElementId('level')], name: 'Upper', elevationMm: 4200 },
    } })
  render(createElement(EditorHostProvider, { host,
    children: createElement(MergesWaiting, { projectId: modelId, model: { ...result.model, revision: asRevision(heads.branchHead) }, onReviewMerge: jest.fn(), branchChannel: branchChannel(request) }),
  }))
  expect(await screen.findByText(/Could not compare/)).toBeVisible()
  expect(screen.queryByTestId('merge-approve')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh merge reviews' }))
  expect(await screen.findByText('Changed · Level · Parent · 4,200 mm / Branch · 3,000 mm')).toBeVisible()
  expect(screen.getByText('Upper renamed')).toBeVisible()
  expect(screen.getByText(/The merge keeps compatible changes from the parent/)).toBeVisible()
  expect(screen.getByTestId('merge-approve')).toBeEnabled()
})

test('preview identifies a removed roof on the exact parent before proposing and applying, never from a denied read', async () => {
  const model: ModelState = { modelId: 'hall~east', revision: asRevision(1), settings: DEFAULT_SETTINGS, connections: [], elements: {} }
  const before = { type: 'state_at_result', revision: 3, elements: {
    level: { id: 'level', kind: 'level', name: 'Old roof', elevationMm: 7500 },
  } }
  const request = jest.fn().mockResolvedValueOnce({ type: 'request_refused', reason: 'Access changed.' }).mockResolvedValue(before)
  const approved = { ...proposal, proposedBy: viewerId, parts: proposal.parts.map(p => ({ ...p, waiting: null })) }
  const send = jest.fn().mockResolvedValueOnce(reply({ ...merges, proposals: [] })).mockResolvedValueOnce(reply({ ...merges, proposals: [] }))
    .mockResolvedValueOnce(reply({ id: 'review', refreshed: false })).mockResolvedValue(reply({ ...merges, proposals: [approved] }))
  const base = createLocalEditorHost({ authorityUrl: 'ws://localhost/sync', userId: viewerId })
  const host = { ...base, data: { ...base.data, responsibilities: hostedResponsibilities(modelId, viewerId, send) } }
  render(createElement(EditorHostProvider, { host,
    children: createElement(ProposeMergeDialog, {
      open: true, projectId: modelId, branchId: heads.branchId, targetName: 'Renovation', targetId: 'renovation',
      model, branchChannel: branchChannel(request), onOpenChange: jest.fn(), blockedReason: null,
      requestPreview: async () => preview, requestApply: jest.fn(),
    }),
  }))
  expect(await screen.findByText(/Could not compare/)).toBeVisible()
  expect(screen.queryByText(/Removed/)).toBeNull()
  expect(screen.queryByText('level')).toBeNull()
  expect(screen.getByTestId('propose-merge-propose')).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh merge status' }))
  expect(await screen.findByText('Old roof')).toBeVisible()
  expect(screen.getByText('Removed · Level · 7,500 mm')).toBeVisible()
  fireEvent.click(screen.getByTestId('propose-merge-propose'))
  expect(await screen.findByText('Update proposal')).toBeVisible()
  expect(await screen.findByText('Old roof')).toBeVisible()
  expect(screen.getByTestId('propose-merge-merge')).toBeEnabled()
  expect(request).toHaveBeenCalledTimes(3)
  expect(request).toHaveBeenLastCalledWith({ type: 'state_at', model: { branchId: 'renovation' }, revision: 3, ids: ['level'] })
})
