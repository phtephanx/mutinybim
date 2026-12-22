/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { asElementId, asRevision, DEFAULT_SETTINGS, executeCommand, type BranchRef, type ModelState } from '@permitzip/bim-kernel'
import type { PullRequestView } from '@permitzip/bim-sync'
import { STATE_AT_MAX_IDS } from '@permitzip/bim-sync/branch-limits'
import { PullRequestChanges, PullRequestFindings } from '../src/editor/pull-requests/PullRequestChanges'
import { ReviewSurface } from '../src/editor/pull-requests/ReviewSurface'
import { readPinnedComparison, reviewFields } from '../src/editor/branches/pinned-comparison'

function fixture() {
  const currentBranch: BranchRef = {
    branchId: 'office', name: 'Office', parentBranchId: 'west', baseModelId: 'hall', modelId: 'hall~office',
    baseRevision: 1, createdAt: '', createdBy: 'editor', state: 'open',
  }
  const empty: ModelState = {
    modelId: currentBranch.modelId, revision: asRevision(0), elements: {}, settings: DEFAULT_SETTINGS, connections: [],
  }
  const sheet = executeCommand(empty, { type: 'create_sheet', sheetId: 'plan', name: 'Mechanical plan', number: 'M-101' })
  if (!sheet.ok) throw new Error(sheet.error.message)
  const source = executeCommand(sheet.model, { type: 'create_level', levelId: 'upper', name: 'Upper floor', elevationMm: 4200 })
  if (!source.ok) throw new Error(source.error.message)
  const model = { ...source.model, revision: asRevision(2) }
  const pullRequest: PullRequestView = {
    id: 'review', number: 2, proposalId: 'proposal', title: 'Upper floor', body: '', status: 'open', version: 1,
    author: { id: 'editor', name: 'Rae' }, createdAt: '', updatedAt: '', branchId: 'office', branchName: 'Office',
    targetId: 'west', targetName: 'West wing', branchHead: 2, mainHead: 4, baseRevision: 1, elementIds: ['upper'],
    reviewers: [], blockers: [], threads: [], events: [], canMerge: false, canReview: true, canManage: false, canComment: true,
    checks: {
      revision: 2, complete: true, total: 2, counts: { error: 0, warning: 2, info: 0 }, words: 'Two warnings',
      top: [
        { check: 'validation', rule: 'height', severity: 'warning', message: 'Check upper height', elementIds: ['upper'] },
        { check: 'sheet', rule: 'fit', severity: 'warning', message: 'Check title block', sheet: 'M-101', elementIds: [] },
      ],
    },
  }
  const request = jest.fn()
    .mockResolvedValueOnce({ type: 'changed_between_result', ids: ['upper'], truncated: false })
    .mockResolvedValueOnce({ type: 'state_at_result', revision: 4, elements: { upper: null } })
    .mockResolvedValueOnce({ type: 'state_at_result', revision: 2, elements: { upper: model.elements.upper } })
  return {
    model, pullRequest, currentBranch, branches: [currentBranch],
    branchChannel: { request, branch: () => currentBranch, branchesAvailable: () => true },
    onShowInModel: jest.fn(), onOpenSheet: jest.fn(), onCompare: jest.fn(), onComment: jest.fn(),
  }
}

test('the nested parent and source are pinned in history, sheet comparison and 3D handoff', async () => {
  const props = fixture()
  const { rerender } = render(<PullRequestChanges {...props} />)
  // A sheet outside the impact list stays reachable.
  expect(await screen.findByTestId('impacted-sheet-M-101')).toBeEnabled()
  expect(props.branchChannel.request.mock.calls).toEqual([
    [{ type: 'changed_between', from: { branchId: 'west', revision: 4 }, to: { branchId: 'office', revision: 2 } }],
    [{ type: 'state_at', model: { branchId: 'west' }, revision: 4, ids: ['upper'] }],
    [{ type: 'state_at', model: { branchId: 'office' }, revision: 2, ids: ['upper'] }],
  ])
  expect(screen.queryByTestId('visual-branch-diff-swap')).not.toBeInTheDocument()
  const sheets = within(screen.getByTestId('visual-branch-diff-impacted-sheets'))
  fireEvent.click(sheets.getByRole('button', { name: 'Comment' }))
  expect(props.onComment).toHaveBeenCalledWith({ kind: 'sheet', id: 'plan', label: 'M-101', revision: 2 })
  fireEvent.click(screen.getByTestId('impacted-sheet-M-101'))
  const dialog = within(screen.getByRole('dialog', { name: 'Compare sheet M-101' }))
  fireEvent.click(dialog.getByTestId('sheet-diff-mode-swipe'))
  const slider = dialog.getByTestId('sheet-diff-swipe-slider')
  fireEvent.change(slider, { target: { value: '35' } })
  expect(slider).toHaveValue('35')
  fireEvent.click(dialog.getByTestId('sheet-diff-close'))
  fireEvent.click(screen.getByTestId('pull-request-compare-3d'))
  expect(props.onCompare).toHaveBeenCalledWith(expect.objectContaining({ targetId: 'west', mainHead: 4, branchId: 'office', branchHead: 2 }))
  rerender(<PullRequestChanges {...props} model={{ ...props.model, revision: asRevision(3) }} />)
  expect(screen.queryByTestId('impacted-sheet-M-101')).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('revision 2')
})

test('no fallback to a sibling or a later head after an empty, refused or incomplete comparison', async () => {
  const { pullRequest, branchChannel } = fixture()
  const pin = { ...pullRequest, targetId: null, targetName: 'Main' }
  const request = branchChannel.request.mockReset()
  request.mockResolvedValueOnce({ type: 'changed_between_result', ids: [], truncated: false })
  expect((await readPinnedComparison(branchChannel, pin)).diff.counts.total).toBe(0)
  expect(request).toHaveBeenCalledTimes(1)
  expect(request.mock.calls[0]?.[0]?.from).toEqual({ model: 'main', revision: 4 })
  request.mockResolvedValueOnce({ type: 'request_refused', reason: 'Access removed' })
  await expect(readPinnedComparison(branchChannel, pin)).rejects.toThrow('Access removed')
  for (const reply of [{ revision: 5, elements: { upper: null } }, { revision: 4, elements: {} }]) {
    request.mockResolvedValueOnce({ type: 'changed_between_result', ids: ['upper'], truncated: false })
      .mockResolvedValueOnce({ type: 'state_at_result', ...reply })
      .mockResolvedValueOnce({ type: 'state_at_result', revision: 2, elements: { upper: null } })
    await expect(readPinnedComparison(branchChannel, pin)).rejects.toThrow('could not be verified')
  }
  request.mockResolvedValueOnce({ type: 'changed_between_result', ids: ['upper'], truncated: true })
  await expect(readPinnedComparison(branchChannel, pin)).rejects.toThrow('too large')
})

test('a large review opens all sheets and can focus the last record without mounting thousands of rows', async () => {
  const props = fixture()
  const levelIds = Array.from({ length: 7028 }, (_, i) => `level-${i.toString().padStart(4, '0')}`)
  const level = props.model.elements.upper
  if (level?.kind !== 'level') throw new Error('Expected the upper level')
  const levels = Object.fromEntries(levelIds.map(id => [id, { ...level, id: asElementId(id), name: id }]))
  const plan = props.model.elements.plan
  if (plan?.kind !== 'sheet') throw new Error('Expected the mechanical plan')
  const removed = { ...plan, id: asElementId('old-plan'), number: 'M-100' }
  const ids = [...levelIds, removed.id]
  const model = { ...props.model, elements: { ...props.model.elements, ...levels } }
  const request = props.branchChannel.request.mockReset()
    .mockResolvedValueOnce({ type: 'changed_between_result', ids, truncated: false })
    .mockImplementation(async ({ revision, ids: batch }: { revision: number; ids: string[] }) => ({
      type: 'state_at_result', revision,
      elements: Object.fromEntries(batch.map(id => {
        const before = id === removed.id ? removed : null
        return [id, revision === 4 ? before : levels[id] ?? null]
      })),
    }))
  render(<PullRequestChanges {...props} model={model} pullRequest={{ ...props.pullRequest, elementIds: ids }} />)
  expect(await screen.findByTestId('impacted-sheet-M-101')).toBeEnabled()
  expect(screen.getByTestId('pull-request-compare-3d')).toBeEnabled()
  expect(screen.getByTestId('visual-branch-diff-counts')).toHaveTextContent('+7028 added')
  expect(screen.getByTestId('visual-branch-diff-counts')).toHaveTextContent('-1 removed')
  const removedSheet = screen.getByTestId('impacted-sheet-M-100')
  expect(removedSheet).toHaveTextContent('Open to compare revisions')
  fireEvent.click(removedSheet)
  expect(screen.getByRole('dialog', { name: 'Compare sheet M-100' })).toHaveTextContent('Sheet removed')
  fireEvent.click(screen.getByTestId('sheet-diff-close'))
  expect(request.mock.calls.slice(1).map(([message]) => message)).toEqual(
    [ids.slice(0, STATE_AT_MAX_IDS), ids.slice(STATE_AT_MAX_IDS)].flatMap(batch => [
      { type: 'state_at', model: { branchId: 'west' }, revision: 4, ids: batch },
      { type: 'state_at', model: { branchId: 'office' }, revision: 2, ids: batch },
    ]),
  )
  expect(screen.getAllByTestId('visual-branch-diff-row')).toHaveLength(100)
  const ranges = screen.getByLabelText<HTMLSelectElement>('Changed record range')
  fireEvent.change(ranges, { target: { value: ranges.options[ranges.length - 1]!.value } })
  fireEvent.click(screen.getByText('level-7027'))
  expect(props.onCompare).toHaveBeenCalledWith(expect.objectContaining({ focusIds: ['level-7027'] }))
  expect(request).toHaveBeenCalledTimes(5)
})

test('a missing record on a later page invalidates the whole comparison and stops further reads', async () => {
  const { branchChannel, pullRequest } = fixture()
  const ids = Array.from({ length: 2 * STATE_AT_MAX_IDS + 1 }, (_, i) => String(i))
  const request = branchChannel.request.mockReset()
    .mockResolvedValueOnce({ type: 'changed_between_result', ids, truncated: false })
    .mockImplementation(async ({ revision, ids: batch }: { revision: number; ids: string[] }) => ({
      type: 'state_at_result', revision,
      elements: Object.fromEntries(batch.filter(id => revision !== 2 || id !== String(STATE_AT_MAX_IDS)).map(id => [id, null])),
    }))
  await expect(readPinnedComparison(branchChannel, { ...pullRequest, targetId: null })).rejects.toThrow('could not be verified')
  expect(request).toHaveBeenCalledTimes(5)
  expect(request.mock.calls[3]?.[0]).toMatchObject({ model: 'main', revision: 4 })
})

test('leaving a review stops the next pair of snapshot reads', async () => {
  const { branchChannel, pullRequest } = fixture()
  const controller = new AbortController()
  const ids = Array.from({ length: STATE_AT_MAX_IDS + 1 }, (_, i) => String(i))
  const elements = Object.fromEntries(ids.slice(0, STATE_AT_MAX_IDS).map(id => [id, null]))
  const request = branchChannel.request.mockReset()
    .mockResolvedValueOnce({ type: 'changed_between_result', ids, truncated: false })
    .mockResolvedValueOnce({ type: 'state_at_result', revision: 4, elements })
    .mockImplementationOnce(async () => {
      controller.abort()
      return { type: 'state_at_result', revision: 2, elements }
    })
  await expect(readPinnedComparison(branchChannel, pullRequest, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(request).toHaveBeenCalledTimes(3)
})

test('check findings open the reviewed element or numbered sheet, never another working copy', () => {
  const props = fixture()
  const { rerender } = render(<PullRequestFindings {...props} />)
  fireEvent.click(screen.getByText('Check upper height'))
  fireEvent.click(screen.getByText('Check title block'))
  expect(props.onShowInModel).toHaveBeenCalledWith(['upper'], 'Check upper height')
  expect(props.onOpenSheet).toHaveBeenCalledWith('plan')
  rerender(<PullRequestFindings {...props} currentBranch={{ ...props.currentBranch, parentBranchId: 'east' }} />)
  for (const item of screen.getAllByTestId('pull-request-finding')) expect(item).toBeDisabled()
})

test('wall translation reports one coordinate in model units and stretching preserves distinct endpoints', () => {
  const move = (path: string, after = '5600') => ({ path, before: '4500', after })
  const fields = reviewFields(['end.x', 'placement.end.x', 'placement.start.x', 'start.x'].map(path => move(path)), 'metric')
  expect(fields).toHaveLength(1)
  expect(fields[0]?.path).toBe('Position X')
  expect(fields[0]?.after.replace(/\s/g, '')).toBe('5600mm')
  const stretch = reviewFields([move('start.x'), move('end.x', '5400')], 'imperial')
  expect(stretch.map(row => row.path)).toEqual(['start X', 'end X'])
  expect(stretch[0]?.after).toContain("'")
})

test('archived comparisons require the exact reviewed source and remain read-only', async () => {
  const props = fixture()
  const pullRequest = { ...props.pullRequest, status: 'merged' as const, canComment: false }
  const merged = { ...props.currentBranch, state: 'merged' as const }
  const channel = { ...props.branchChannel, branch: () => merged }
  const review = { ...props, currentBranch: merged, branchChannel: channel, pullRequest }
  const { rerender } = render(<PullRequestChanges {...review} model={{ ...props.model, revision: asRevision(3) }} />)
  expect(screen.getByRole('status')).toHaveTextContent('1 record · Office Rev 2 against West wing Rev 4')
  expect(screen.getByRole('status')).toHaveTextContent('Conversation')
  expect(channel.request).not.toHaveBeenCalled()
  rerender(<PullRequestChanges {...review} />)
  expect(await screen.findByTestId('impacted-sheet-M-101')).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Comment' })).not.toBeInTheDocument()
})

test('live review from Main opens nested revisions inline and keeps the selected sheet and swipe on comment refresh', async () => {
  const { model, pullRequest, onComment } = fixture()
  const added = executeCommand(model, { type: 'create_sheet', sheetId: 'section', name: 'Section', number: 'M-102' })
  if (!added.ok) throw new Error(added.error.message)
  const before = { ...model, modelId: 'hall~west', revision: asRevision(4) }
  const after = { ...added.model, revision: asRevision(2) }
  const request = jest.fn(async () => ({ pull: pullRequest, comparison: { before, after },
    viewerId: 'editor', canConfigure: false, candidates: [], pulls: [pullRequest] }))
  const props = { port: { live: true, request }, pull: pullRequest, comment: onComment }
  const { rerender } = render(<ReviewSurface {...props} />)
  expect(await screen.findByTestId('sheet-diff-mode-side-by-side')).toHaveAttribute('aria-pressed', 'true')
  expect(request).toHaveBeenCalledWith({ action: 'pullGet', live: true, id: 'review', compare: { branchHead: 2, mainHead: 4 } })
  expect(screen.getByTestId('impacted-sheet-M-102')).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByTestId('sheet-diff-mode-swipe'))
  fireEvent.click(screen.getByLabelText('Next sheet'))
  rerender(<ReviewSurface {...props} visible={false} />)
  expect(screen.queryByTestId('sheet-diff-viewer')).toBeNull()
  rerender(<ReviewSurface {...props} pull={{ ...pullRequest, version: 2 }} />)
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByLabelText('Expand comparison'))
  expect(await screen.findByRole('dialog')).toHaveAccessibleName(/Upper floor/)
  expect(screen.getByTestId('impacted-sheet-M-101')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByTestId('sheet-diff-swipe-slider')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
  expect(onComment).toHaveBeenCalledWith({ kind: 'sheet', id: 'plan', label: 'M-101', revision: 2 })
  rerender(<ReviewSurface {...props} pull={{ ...pullRequest, branchHead: 3 }} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('revisions changed')
  expect(screen.queryByTestId('sheet-diff-viewer')).toBeNull()
})

test('pinned comparisons keep element IDs that match inherited object keys', async () => {
  const { pullRequest, branchChannel } = fixture()
  const ids = ['__proto__', 'constructor', 'toString']
  const elements = Object.fromEntries(ids.map(id => [id, null]))
  branchChannel.request.mockReset()
    .mockResolvedValueOnce({ type: 'changed_between_result', ids, truncated: false })
    .mockResolvedValueOnce({ type: 'state_at_result', revision: 4, elements })
    .mockResolvedValueOnce({ type: 'state_at_result', revision: 2, elements })
  const result = await readPinnedComparison(branchChannel, pullRequest)
  for (const side of [result.beforeElements, result.afterElements]) {
    expect(Object.getPrototypeOf(side)).toBeNull()
    expect(Object.keys(side)).toEqual(ids)
  }
})
