/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost, jsonAnswer } from '../src/host/local'
import { fetchMergesFrom } from '../src/contracts/bim/responsibilities/client'
import { usePendingMergeApprovals } from '../src/editor/checklist/usePendingMergeApprovals'

const ANSWER = { modelId: 'site', viewerId: 'u', powers: { canName: false, canApprove: true, canPropose: true } }
const PROPOSAL = {
  id: 'p', branchId: 'b', branchName: 'Option', status: 'open', baseRevision: 1, branchHead: 2, mainHead: 1, proposedBy: 'v', proposedByLabel: 'Lee', createdAt: '2026-12-01T00:00:00Z', conflicts: [],
  parts: [{ discipline: 'mechanical', deltaDigest: 'd', uncovered: false, elementCount: 1, approvers: [], waiting: 'review', mine: { responsibilityId: 'r', asLead: false, state: 'waiting' } }],
}
const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })

test('a slow review queue gets to finish, then resumes polling', async () => {
  jest.useFakeTimers()
  try {
    let finish!: () => void
    const delay = new Promise<void>(resolve => { finish = resolve })
    const merges = jest.fn(async () => {
      await delay
      return jsonAnswer({ ...ANSWER, proposals: [PROPOSAL] })
    })
    const list = async () => jsonAnswer({ ...ANSWER, leads: [], deciders: [], canDecideRequests: false, candidates: [], firms: [], responsibilities: [] })
    const host = { ...local, data: { ...local.data, responsibilities: { ...local.data.responsibilities!, merges, list } } }
    const { result, unmount } = renderHook(() => usePendingMergeApprovals('site', true), {
      wrapper: ({ children }) => <EditorHostProvider host={host}>{children}</EditorHostProvider>,
    })
    await act(async () => { jest.advanceTimersByTime(120_000) })
    expect(merges).toHaveBeenCalledTimes(1)
    await act(async () => finish())
    expect(result.current.count).toBe(1)
    await act(async () => { jest.advanceTimersByTime(60_000) })
    expect(merges).toHaveBeenCalledTimes(2)
    unmount()
  } finally {
    jest.useRealTimers()
  }
})

test('leaving a project while reading a response preserves cancellation', async () => {
  const controller = new AbortController()
  const cancel = new DOMException('View closed', 'AbortError')
  const merges = async () => ({
    ...jsonAnswer({}),
    json: async () => { controller.abort(); throw cancel },
  })
  await expect(fetchMergesFrom({ ...local.data.responsibilities!, merges }, 'site', controller.signal)).rejects.toBe(cancel)
})
