import { act, renderHook, waitFor } from '@testing-library/react'
import { asElementId, type Command } from '@permitzip/bim-kernel'
import { actionReply } from '../src/editor/proposals/schemas'
import { useAgentProposalQueue, type QueuedAgentProposal } from '../src/editor/proposals/use-agent-proposal-queue'

// B24: opening another model must not leave the last model's proposals on
// screen, and a reply that arrives late for the old model must be dropped.

function proposal(id: string, modelId: string): QueuedAgentProposal {
  return {
    id, reviewVersion: 'test-review', title: `Proposal ${id}`, summary: '', agent: 'test agent', modelId, baseRevision: 1, currentRevision: 1,
    stale: false, createdAt: '2026-12-08T00:00:00.000Z', status: 'pending', stepCount: 1,
    diff: { changedIds: [], added: [], removed: [], modified: [], counts: { added: 0, modified: 0, removed: 0, total: 0 } },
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
        const text = typeof body === 'string' ? body : JSON.stringify(body)
        resolve({ ok: true, status: 200, text: async () => text, json: async () => body } as unknown as Response)
      },
    })
  })) as unknown as typeof fetch
})

/** Bad answers are also named in the console, with the fields that were wrong. */
const quiet = () => jest.spyOn(console, 'error').mockImplementation(() => {})

afterEach(() => {
  jest.restoreAllMocks()
  globalThis.fetch = realFetch
})

function answer(model: string, body: unknown): void {
  const at = pending.findIndex((p) => p.url.includes(`model=${encodeURIComponent(model)}`))
  if (at < 0) throw new Error(`No request waiting for ${model}`)
  const [p] = pending.splice(at, 1)
  p?.resolve(body)
}

const valid = proposal('a1', 'model-a')
const added = { id: 'l1', kind: 'level', label: 'Level 1', status: 'added', fields: [] }
const diff = { ...valid.diff, added: [added], changedIds: ['l1'], counts: { ...valid.diff.counts, added: 1, total: 1 } }
const preview = { ...valid, diff, beforeElements: { l1: null }, afterElements: { l1: { id: 'l1', kind: 'level' } } }

test.each([
  ['duplicate proposal', { proposals: [preview, preview] }],
  ['null addition', { proposals: [{ ...preview, afterElements: { l1: null } }] }],
  ['deleted addition', { proposals: [{ ...preview, afterElements: { l1: { id: 'l1', kind: 'level', deleted: true } } }] }],
  ['different kind', { proposals: [{ ...preview, afterElements: { l1: { id: 'l1', kind: 'wall' } } }] }],
  ['duplicate row', { proposals: [{ ...preview, diff: { ...diff, added: [added, added], counts: { ...diff.counts, added: 2 } } }] }],
  ['missing list', {}],
  ['non-array list', { proposals: {} }],
  ['incomplete pending proposal', { proposals: [{ modelId: 'model-a', status: 'pending' }] }],
  ['empty review version', { proposals: [{ ...valid, reviewVersion: '' }] }],
  ['unknown status', { proposals: [{ ...valid, status: 'waiting' }] }],
  ['non-iterable endpoints', { proposals: [{ ...valid, diff: { ...valid.diff, connectionEndpointIds: 5 } }] }],
  ['invalid settings flag', { proposals: [{ ...valid, diff: { ...valid.diff, settingsChanged: 'no' } }] }],
  ['invalid connections flag', { proposals: [{ ...valid, diff: { ...valid.diff, connectionsChanged: 1 } }] }],
  ['missing counts', { proposals: [{ ...valid, diff: { ...valid.diff, counts: null } }] }],
  ['broken diff row', { proposals: [{ ...preview, diff: { ...diff, added: [null] } }] }],
  ['missing snapshot', { proposals: [{ ...preview, afterElements: {} }] }],
  ['snapshot of another element', { proposals: [{ ...preview, afterElements: { l1: { id: 'l2', kind: 'level' } } }] }],
  ['mismatched diff', { proposals: [{ ...preview, diff: { ...diff, changedIds: ['other'] } }] }],
  ['broken conflict', { proposals: [{ ...valid, conflicts: [{}] }] }],
  ['mixed list', { proposals: [valid, null] }],
])('rejects the entire queue for %s', async (_, body) => {
  quiet()
  const { result } = renderHook(() => useAgentProposalQueue('model-a', true))
  await act(async () => answer('model-a', body))
  expect(result.current.pendingCount).toBe(0)
  expect(result.current.proposals).toEqual([])
  expect(result.current.error).toMatch(/^Couldn't load the agent proposals/)
})

test.each(['{', '', '{"proposals":[{}]}'])('repeated bad responses (%j) stay failed until a valid poll', async (bad) => {
  quiet()
  const { result } = renderHook(() => useAgentProposalQueue('model-a', true))
  const good = { proposals: [preview] }
  await act(async () => answer('model-a', good))
  expect(result.current.pendingCount).toBe(1)

  async function refresh(body: unknown) {
    await act(async () => {
      const done = result.current.refresh()
      answer('model-a', body)
      await done
    })
  }

  await refresh(bad)
  expect(result.current.error).toBeTruthy()
  await refresh(bad)
  expect(result.current.error).toBeTruthy()
  expect(result.current.proposals).toEqual([])
  expect(result.current.pendingCount).toBe(0)

  // Recovery can be byte-for-byte identical to the last good response.
  await refresh(good)
  expect(result.current.error).toBeNull()
  expect(result.current.proposals).toEqual([preview])
  const restored = result.current.proposals
  await refresh(good)
  expect(result.current.proposals).toBe(restored)
  await refresh({ proposals: [] })
  expect(result.current.proposals).toEqual([])
  expect(result.current.error).toBeNull()
})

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

describe('queues the dev server really sends', () => {
  const modelId = 'editor-proposals-test'

  async function showcaseQueue() {
    const { createShowcaseDemoModel } = await import('@permitzip/bim-first-party/seed')
    const { InMemoryBranchHost } = await import('@permitzip/bim-sync')
    const { DevProposalQueue, seedShowcaseProposals } = await import('@permitzip/bim-devserver/src/showcase-proposals')
    const queue = new DevProposalQueue(await InMemoryBranchHost.start(createShowcaseDemoModel(modelId)))
    await seedShowcaseProposals(queue, modelId)
    return queue
  }

  test('accepts the Showcase proposals', async () => {
    const proposals = await (await showcaseQueue()).list(modelId)
    expect(proposals.length).toBeGreaterThan(0)
    const { result } = renderHook(() => useAgentProposalQueue(modelId, true))
    await act(async () => answer(modelId, { proposals }))
    expect(result.current.error).toBeNull()
    expect(result.current.proposals.map(p => p.id)).toEqual(proposals.map(p => p.id))
  }, 60_000)

  test('accepts a conflict over a value one side cleared, beside approved and declined proposals', async () => {
    const queue = await showcaseQueue()
    const propose = (id: string, chwLoop: string | null, extra: readonly Command[] = []) => queue.enqueue({
      id, title: id, summary: '', agent: 'test agent', modelId,
      commands: [{ type: 'set_parameters', id: asElementId('dc-crah-1'), scope: 'instance', values: { chw_loop: chwLoop } }, ...extra],
    })
    await propose('changes-loop', 'Secondary CHW')
    // The recorded decision is what stops the other proposal from replaying over the cleared value.
    await propose('clears-loop', null, [{
      type: 'record_determination', determinationId: asElementId('det-loop'), subject: { kind: 'element', id: asElementId('dc-crah-1') }, key: 'chw_loop',
      title: 'Loop to be decided', value: 'Undecided', reasoning: 'Waiting on the loop study.', publicNote: 'Waiting on the loop study.', decidedBy: 'Reviewer', confidence: 'high',
    }])
    expect((await queue.approve('clears-loop')).ok).toBe(true)
    expect((await queue.decline('prop-mep-schedule-notes-detail')).ok).toBe(true)

    const { result } = renderHook(() => useAgentProposalQueue(modelId, true))
    const proposals = await queue.list(modelId)
    await act(async () => answer(modelId, { proposals }))
    expect(result.current.error).toBeNull()
    const shown = (id: string) => result.current.proposals.find((p) => p.id === id)
    expect(shown('changes-loop')).toMatchObject({
      status: 'pending', rebaseStatus: 'conflict',
      conflicts: [{ fieldConflicts: [{ path: 'values.chw_loop', base: 'Primary CHW', ours: null, theirs: 'Secondary CHW' }] }],
    })
    expect(shown('clears-loop')?.status).toBe('approved')
    expect(shown('prop-mep-schedule-notes-detail')?.status).toBe('declined')
  }, 60_000)
})

test('a late poll cannot undo a denial or restore an already decided proposal', async () => {
  const { result } = renderHook(() => useAgentProposalQueue('model-a', true))
  const good = { proposals: [preview] }
  await act(async () => answer('model-a', good))
  const first = result.current.refresh()
  await act(async () => {
    jest.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 403 } as Response)
    await result.current.refresh()
  })
  expect(result.current.proposals).toEqual([])
  await act(async () => { answer('model-a', good); await first })
  expect(result.current.pendingCount).toBe(0)
  expect(result.current.error).toContain('403')
  await act(async () => { const retry = result.current.refresh(); answer('model-a', good); await retry })
  expect(result.current.pendingCount).toBe(1)
})

test('action receipts confirm the reviewed item, decision and landed revision', () => {
  const schema = actionReply(valid, 'approve').schema
  const approved = { ...valid, status: 'approved', landedRevision: 7 }
  expect(schema.safeParse({ ok: true, revision: 7, proposal: approved }).success).toBe(true)
  for (const proposal of [valid, { ...approved, reviewVersion: 'other' }, { ...approved, id: 'other' }, { ...approved, modelId: 'other' }, { ...approved, landedRevision: 6 }]) {
    expect(schema.safeParse({ ok: true, revision: 7, proposal }).success).toBe(false)
  }
  expect(schema.safeParse({}).success).toBe(false)
})
