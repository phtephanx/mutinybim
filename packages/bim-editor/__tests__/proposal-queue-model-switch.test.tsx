import { act, renderHook, waitFor } from '@testing-library/react'
import { useAgentProposalQueue, type QueuedAgentProposal } from '../src/editor/proposals/use-agent-proposal-queue'

// B24: opening another model must not leave the last model's proposals on
// screen, and a reply that arrives late for the old model must be dropped.

function proposal(id: string, modelId: string): QueuedAgentProposal {
  return {
    id, title: `Proposal ${id}`, summary: '', agent: 'test agent', modelId, baseRevision: 1, currentRevision: 1,
    stale: false, createdAt: '2026-12-08T00:00:00.000Z', status: 'pending', stepCount: 1,
    diff: { changedIds: [], added: [], removed: [], modified: [] } as unknown as QueuedAgentProposal['diff'],
    beforeElements: {}, afterElements: {},
  }
}

interface Pending { readonly url: string; readonly resolve: (body: unknown) => void }

let pending: Pending[] = []
const realFetch = globalThis.fetch

beforeEach(() => {
  pending = []
  globalThis.fetch = jest.fn((input: RequestInfo | URL) => new Promise<Response>((resolve) => {
    pending.push({
      url: String(input),
      resolve: (body) => {
        const text = JSON.stringify(body)
        resolve({ ok: true, status: 200, text: async () => text, json: async () => body } as unknown as Response)
      },
    })
  })) as unknown as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
})

function answer(model: string, body: unknown): void {
  const at = pending.findIndex((p) => p.url.includes(`model=${encodeURIComponent(model)}`))
  if (at < 0) throw new Error(`No request waiting for ${model}`)
  const [p] = pending.splice(at, 1)
  p?.resolve(body)
}

test('a late reply for the model the person left never shows on the model they opened', async () => {
  const { result, rerender } = renderHook(({ id }) => useAgentProposalQueue(id, true), { initialProps: { id: 'model-a' } })
  await waitFor(() => expect(pending.some((p) => p.url.includes('model=model-a'))).toBe(true))

  rerender({ id: 'model-b' })
  await waitFor(() => expect(pending.some((p) => p.url.includes('model=model-b'))).toBe(true))

  await act(async () => answer('model-b', { proposals: [proposal('b1', 'model-b')] }))
  await waitFor(() => expect(result.current.proposals.map((p) => p.id)).toEqual(['b1']))

  // Model A's first request comes back only now.
  await act(async () => answer('model-a', { proposals: [proposal('a1', 'model-a')] }))
  expect(result.current.proposals.map((p) => p.id)).toEqual(['b1'])
  expect(result.current.proposals.every((p) => p.modelId === 'model-b')).toBe(true)
})

test('opening another model clears the old proposals before the new model answers', async () => {
  const { result, rerender } = renderHook(({ id }) => useAgentProposalQueue(id, true), { initialProps: { id: 'model-a' } })
  await waitFor(() => expect(pending.length).toBe(1))
  await act(async () => answer('model-a', { proposals: [proposal('a1', 'model-a')] }))
  await waitFor(() => expect(result.current.pendingCount).toBe(1))

  rerender({ id: 'model-b' })
  expect(result.current.proposals).toEqual([])
  expect(result.current.pendingCount).toBe(0)
})

test('a proposal recorded for another model is left out of this model’s queue', async () => {
  const { result } = renderHook(() => useAgentProposalQueue('model-b', true))
  await waitFor(() => expect(pending.length).toBe(1))
  await act(async () => answer('model-b', { proposals: [proposal('a1', 'model-a'), proposal('b1', 'model-b')] }))
  await waitFor(() => expect(result.current.proposals.map((p) => p.id)).toEqual(['b1']))
})

test('each project visit drops old tool callbacks and late replies even when model IDs repeat', async () => {
  const { result, rerender, unmount } = renderHook(({ project }) => useAgentProposalQueue('shared', true, project), { initialProps: { project: 'one' } })
  const first = result.current
  rerender({ project: 'two' })
  const second = result.current
  expect(first.isCurrent()).toBe(false)
  expect(second.isCurrent()).toBe(true)
  rerender({ project: 'one' })
  expect(first.isCurrent()).toBe(false)
  expect(second.isCurrent()).toBe(false)
  await first.refresh()
  expect(pending).toHaveLength(3)
  await act(async () => pending[2]?.resolve({ proposals: [proposal('new', 'shared')] }))
  await act(async () => pending[0]?.resolve({ proposals: [proposal('late', 'shared')] }))
  await act(async () => pending[1]?.resolve({ proposals: [proposal('other', 'shared')] }))
  expect(result.current.proposals.map((p) => p.id)).toEqual(['new'])
  const last = result.current
  unmount()
  expect(last.isCurrent()).toBe(false)
})
