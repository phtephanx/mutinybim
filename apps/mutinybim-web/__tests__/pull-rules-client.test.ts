import { hostedPullRequests } from '../client/merges'

const result = { viewerId: 'owner', canConfigure: true, pulls: [], candidates: [] }
const answer = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response

test('the hosted review port binds both the model and signed-in person', async () => {
  const send = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => answer(result))
  const port = hostedPullRequests('building', 'owner', send)
  await expect(port.request({ action: 'pullList' })).resolves.toEqual(result)
  const [url, init] = send.mock.calls[0]!
  expect(url).toBe('/api/hosted/merges')
  expect(init?.headers).toMatchObject({ 'X-Merge-User': 'owner' })
  expect(JSON.parse(String(init?.body))).toEqual({ projectId: 'building', request: { action: 'pullList' } })
})

test('refusals and a changed viewer prevent displaying stale results', async () => {
  const port = hostedPullRequests('building', 'editor', async () => answer(result))
  await expect(port.request({ action: 'pullList' })).rejects.toThrow('Reopen this model')
  const refused = hostedPullRequests('building', 'editor', async () => answer({ error: 'Review withdrawn' }, false))
  await expect(refused.request({ action: 'pullList' })).rejects.toThrow('Review withdrawn')
})

test('hosted landing pins the review and rejects an incomplete or wrong-account receipt', async () => {
  const pin = { id: 'review', version: 3, proposalId: 'saved', branchId: 'east', targetId: null, branchHead: 4, mainHead: 11 }
  const send = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => answer({ viewerId: 'owner', allLanded: true }))
  await hostedPullRequests('building', 'owner', send).land!(pin)
  expect(JSON.parse(String(send.mock.calls[0]![1]?.body))).toEqual({ projectId: 'building', request: { action: 'landReview', ...pin } })
  await expect(hostedPullRequests('building', 'other', send).land!(pin)).rejects.toThrow('Reload')
  await expect(hostedPullRequests('building', 'owner', async () => answer({ viewerId: 'owner', allLanded: false })).land!(pin))
    .rejects.toThrow('incomplete')
})

test('a merge that left parts out says what landed, what did not and why', async () => {
  const pin = { id: 'review', version: 3, proposalId: 'saved', branchId: 'east', targetId: null, branchHead: 4, mainHead: 11 }
  const said = (body: object, ok = true) => hostedPullRequests('building', 'owner', async () => answer({ viewerId: 'owner', allLanded: false, ...body }, ok)).land!(pin)
    .then(() => '', (error: Error) => error.message)
  const needs = 'Circuit 1 needs run segment old. Clear or replace the assignment first.'
  const waits = "Architecture waits: what it depends on couldn't land just now. Try Merge approved parts again."
  expect(await said({ landed: [], waiting: [{ part: 'Electrical', words: needs }, { part: 'Architecture', words: waits }] }))
    .toBe(`Nothing was merged.\nElectrical: ${needs}\n${waits}`)
  expect(await said({ landed: ['Mechanical'], waiting: [{ part: 'Electrical', words: needs }, { part: 'Architecture', words: needs }] }))
    .toBe(`Merged: Mechanical. Not merged: Electrical, Architecture.\nElectrical, Architecture: ${needs}`)
  expect(await said({ landed: [], waiting: [{ part: '', words: 'Nothing can land yet.' }] })).toBe('Nothing was merged.\nNothing can land yet.')
  // Lost, unreadable or someone else's: it may have landed, so never say it didn't.
  const unsure = 'The merge may be incomplete. Reload the review before trying again.'
  const waiting = [{ part: 'Electrical', words: needs }]
  for (const body of [{}, { landed: [] }, { landed: [], waiting: [] }, { landed: [], waiting: [{}] }, { viewerId: 'other', landed: [], waiting }]) expect(await said(body)).toBe(unsure)
  expect(await said({ viewerId: 'other', landed: [], waiting, error: 'Another user’s record' }, false)).toBe(unsure)
  expect(await said({ error: 'Review changed.' }, false)).toBe('Review changed.')
  expect(await said({ landed: [], waiting }, false)).toBe(unsure)
  await expect(hostedPullRequests('building', 'owner', async () => ({ ok: true, json: async () => { throw new Error('cut off') } }) as unknown as Response).land!(pin)).rejects.toThrow(unsure)
})

test('a comparison is asked for as changes and read back as two whole models', async () => {
  const pin = { branchHead: 4, mainHead: 11 }
  const before = { modelId: 'building', revision: 11, elements: { a: { id: 'a' }, b: { id: 'b' }, c: { id: 'c' } }, connections: [], settings: {} }
  const change = { state: { modelId: 'building~east', revision: 4, connections: [], settings: {} }, elements: { b: { id: 'b', name: 'New' }, d: { id: 'd' } }, removed: ['c'] }
  const send = jest.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => answer({ ...result, comparison: { before, change } }))
  const { comparison } = await hostedPullRequests('building', 'owner', send).request({ action: 'pullGet', id: 'review', live: true, compare: pin })
  expect(JSON.parse(String(send.mock.calls[0]![1]?.body)).request.compare).toEqual({ ...pin, changesOnly: true })
  expect(comparison).toEqual({ before, after: { ...change.state, elements: { a: { id: 'a' }, b: { id: 'b', name: 'New' }, d: { id: 'd' } } } })

  // A server that still answers with both models is read as it is.
  const whole = { before, after: { ...before, revision: 4 } }
  const older = hostedPullRequests('building', 'owner', async () => answer({ ...result, comparison: whole }))
  expect((await older.request({ action: 'pullGet', id: 'review', live: true, compare: pin })).comparison).toEqual(whole)
})

test('an incomplete or ambiguous comparison never reaches the review screen', async () => {
  const before = { modelId: 'building', revision: 11, elements: {}, connections: [], settings: {} }
  const change = { state: { ...before, revision: 4 }, elements: {}, removed: [] }
  for (const comparison of [{ before, change, after: before }, { before, change: { ...change, removed: [2] } }, { before, change: null }, { before }]) {
    const port = hostedPullRequests('building', 'owner', async () => answer({ ...result, comparison }))
    await expect(port.request({ action: 'pullGet', id: 'review', compare: { branchHead: 4, mainHead: 11 } })).rejects.toThrow('Reopen this model')
  }
})
