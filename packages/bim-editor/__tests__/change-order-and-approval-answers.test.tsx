/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { asRevision, DEFAULT_SETTINGS, type ModelState } from '@permitzip/bim-kernel'
import type { EditorChangeOrdersPort, EditorDataAnswer, EditorResponsibilitiesPort } from '@permitzip/bim-editor-host'
import {
  classifyChangeFrom, fetchChangeOrderFrom, fetchChangeOrdersFrom, fetchChangeOrdersForMeFrom, fetchChangeSignificanceFrom, inviteAddresseeFrom,
  openChangeOrderFrom, searchAddresseesFrom, setChangeOrderStatusFrom,
} from '../src/contracts/bim/change-orders/client'
import { changeOrderView, type ChangeOrderListRowForView } from '../src/contracts/bim/change-orders/model'
import { proposalView } from '../src/contracts/bim/merge/model'
import {
  acceptResponsibilityFrom, decideMergePartFrom, decideRequestFrom, fetchMergesFrom, fetchResponsibilitiesFrom, recordLandedFrom, removeResponsibleFrom, takeResponsibilityFrom,
} from '../src/contracts/bim/responsibilities/client'
import { ChangeOrdersDialog } from '../src/editor/change-orders/ChangeOrdersDialog'
import { MergesWaiting } from '../src/editor/checklist/MergesWaiting'
import { ProjectHubSurface } from '../src/editor/hub/ProjectHubSurface'
import { ResponsibilitiesDialog } from '../src/editor/responsibilities/ResponsibilitiesDialog'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost, jsonAnswer } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'

/**
 * Change orders, responsibilities and merge approvals are commitments between people. An answer
 * that is missing part of itself must never read as "none", "accepted" or "recorded".
 */

const UNREADABLE = "this page can't read the app's answer. Reload the page and check before you try again."
const model: ModelState = { modelId: 'demo', revision: asRevision(1), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
const noop = () => {}

const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync', showcaseSeed: true })
const orderPort = local.data.changeOrders as EditorChangeOrdersPort
const peoplePort = local.data.responsibilities as EditorResponsibilitiesPort
const answers = (body: unknown, status = 200) => async (): Promise<EditorDataAnswer> => jsonAnswer(body, status)

const PERSON = {
  id: 'r1', partyKind: 'person', personId: 'u1', organizationId: null, firmEntryId: null, label: 'J. Rao', discipline: 'mechanical', scope: {}, wholeDiscipline: true,
  scopeWords: 'All of it', approvalRule: 'each', namedAt: '2026-12-01T00:00:00Z', acceptedAt: null, acceptedSignoffSeq: null, pendingRequest: false, counts: false, isMine: true,
}
const PEOPLE = {
  modelId: 'demo', viewerId: 'u1', powers: { canName: true, canApprove: true, canPropose: true }, leads: [], deciders: [], canDecideRequests: true, candidates: [], firms: [], responsibilities: [PERSON],
}
const PROPOSAL = {
  id: 'p1', branchId: 'b', branchName: 'Option B', status: 'open', baseRevision: 1, branchHead: 2, mainHead: 1, proposedBy: 'u2', proposedByLabel: 'Lee', createdAt: '2026-12-02T00:00:00Z', conflicts: [],
  parts: [{
    discipline: 'mechanical', deltaDigest: 'd'.repeat(64), uncovered: false, elementCount: 3, waiting: 'Waiting for approval from J. Rao', mine: { responsibilityId: 'r1', asLead: false, state: 'waiting' },
    approvers: [{ responsibilityId: 'r1', label: 'J. Rao', state: 'waiting', group: 'r1', rule: 'each' }],
  }],
}
const MERGES = { modelId: 'demo', viewerId: 'u1', powers: PEOPLE.powers, proposals: [PROPOSAL] }

const ORDER_ROW: ChangeOrderListRowForView = {
  id: 'o1', model_id: 'demo', target_kind: 'branch', from_revision: null, to_revision: null, branch_id: 'b', branch_head: 2, title: 'Reroute', description: null, addressee_kind: 'contact', addressee_id: 'c1',
  addressee_label: 'Owner', status: 'sent', reason: null, citation: null, delta_digest: null, opened_by: 'u2', opened_by_label: 'Lee', opened_at: '2026-12-02T00:00:00Z', sent_at: null, decided_at: null,
  i_am_addressee: true, addressee_has_login: true, addressee_invite_pending: false, addressee_email: null,
}

function show(ui: ReactNode, ports: { readonly orders?: Partial<EditorChangeOrdersPort>; readonly people?: Partial<EditorResponsibilitiesPort> }) {
  const host = { ...local, data: { ...local.data, changeOrders: { ...orderPort, ...ports.orders }, responsibilities: { ...peoplePort, ...ports.people } } }
  return render(<EditorHostProvider host={host}><TooltipProvider>{ui}</TooltipProvider></EditorHostProvider>)
}
const hub = (section: 'change-orders' | 'governance') => (
  <ProjectHubSurface projectId="demo" projectName="Demo" model={model} section={section} onSectionChange={noop} canEdit blockedReason="" submit={() => null} selectedIds={[]}
    onShowInModel={noop} onOpenSheet={noop} onOpenView={noop} onOpenDialog={noop} />
)
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el) }) }

let logged: jest.SpyInstance
beforeEach(() => {
  logged = jest.spyOn(console, 'error').mockImplementation(noop)
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
})

describe('Project hub › Change orders', () => {
  it.each([
    ['is empty', {}, 200, `Couldn't load change orders: ${UNREADABLE}`],
    ['lost part of an order', { orders: [{ id: 'o1', title: 'Reroute' }] }, 200, `Couldn't load change orders: ${UNREADABLE}`],
    ['is a refusal', { error: 'Ask the project lead for change-order access.' }, 403, 'Ask the project lead for change-order access.'],
  ])('never says there are none when the reply %s', async (_how, body, status, words) => {
    show(hub('change-orders'), { orders: { list: answers(body, status) } })
    await settle()
    expect(screen.queryByText(/No commercial records/)).toBeNull()
    expect(screen.getByTestId('hub-load-error')).toHaveTextContent(words)
    expect(screen.getByRole('button', { name: 'All Records' })).toBeInTheDocument()
  })

  it('still says there are none for a real empty list, and loads again on Retry', async () => {
    let body: unknown = {}
    show(hub('change-orders'), { orders: { list: async () => jsonAnswer(body) } })
    await settle()
    body = { orders: [] }
    await press(screen.getByRole('button', { name: 'Retry' }))
    expect(screen.getByText(/No commercial records/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All Records (0)' })).toBeInTheDocument()
  })

  it.each(['draft', 'withdrawn', 'future_status'])('cannot execute a %s order by choosing the owner role', async (status) => {
    const order = { ...changeOrderView(ORDER_ROW, 'u1'), status, statusKnown: status }
    show(hub('change-orders'), { orders: { list: answers({ orders: [order] }), read: answers({ order, events: [] }) } })
    await settle()
    expect(screen.getByTestId('co-list-item-o1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Approve & Execute CO/ })).toBeNull()
  })

  it.each(['duplicate', 'contradictory'])('rejects a %s order before using its id for an approval', async (failure) => {
    const order = changeOrderView(ORDER_ROW, 'u1')
    const list = answers({ modelId: 'demo', powers: { canOpen: true, canInvite: false, onProject: true },
      orders: failure === 'duplicate' ? [order, order] : [{ ...order, status: 'accepted', statusKnown: 'sent' }] })
    await expect(fetchChangeOrdersFrom({ ...orderPort, list }, 'demo')).rejects.toThrow(UNREADABLE)
    show(hub('change-orders'), { orders: { list } })
    await settle()
    expect(screen.getByTestId('hub-load-error')).toHaveTextContent(UNREADABLE)
    expect(screen.queryByRole('button', { name: /Approve & Execute CO/ })).toBeNull()
  })

  it('does not grant new orders or approval rights based on the chosen role', async () => {
    const order = { ...changeOrderView(ORDER_ROW, 'u1'), iAmAddressee: false }
    show(hub('change-orders'), { orders: { list: answers({ orders: [order], powers: { canOpen: false, onProject: true } }), read: answers({ order, events: [] }) } })
    await settle()
    expect(screen.getByTestId('co-toggle-new')).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Approve & Execute CO/ })).toBeNull()
  })

  it('lets an addressee answer without opening rights, then freezes their draft if the list is refused', async () => {
    const order = changeOrderView(ORDER_ROW, 'u1')
    const list = jest.fn().mockImplementationOnce(answers({ orders: [order], powers: { canOpen: true, onProject: true } }))
      .mockImplementationOnce(answers({ error: 'Access revoked' }, 403))
      .mockImplementation(answers({ orders: [order], powers: { canOpen: false, onProject: false } }))
    show(hub('change-orders'), { orders: { list, read: answers({ order, events: [] }), setStatus: answers({ id: 'o1', status: 'no_cost' }) } })
    await settle()
    await press(screen.getByTestId('co-toggle-new'))
    const title = screen.getByPlaceholderText(/^Title/)
    fireEvent.change(title, { target: { value: 'Keep this draft' } })
    await press(screen.getByRole('button', { name: /Mark No Cost/ }))
    expect(screen.getByTestId('hub-load-error')).toHaveTextContent('Access revoked')
    expect(title).toBeDisabled()
    await press(screen.getByRole('button', { name: 'Retry' }))
    expect(title).toHaveValue('Keep this draft')
    expect(title).toBeDisabled()
    expect(screen.getByRole('button', { name: /Approve & Execute CO/ })).toBeEnabled()
  })

  it('takes an approval back off the screen when the list can’t be read after it', async () => {
    let body: unknown = null
    show(hub('change-orders'), { orders: { list: async (...a) => (body ? jsonAnswer(body) : orderPort.list(...a)), setStatus: answers({ id: 'pco-campus-001', status: 'no_cost' }) } })
    await settle()
    body = {}
    await press(screen.getByRole('button', { name: /Mark No Cost/ }))
    expect(screen.getByTestId('hub-load-error')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Approve & Execute CO/ })).toBeNull()
  })

  it('takes no second decision on an order while the list catches up with the first', async () => {
    let finish = (_: EditorDataAnswer) => {}
    let held = false
    const list = jest.fn((...a: Parameters<EditorChangeOrdersPort['list']>) => (held ? new Promise<EditorDataAnswer>((r) => { finish = r }) : orderPort.list(...a)))
    show(hub('change-orders'), { orders: { list, setStatus: answers({ id: 'pco-campus-001', status: 'no_cost' }) } })
    await settle()
    held = true
    await press(screen.getByRole('button', { name: /Mark No Cost/ }))
    expect(screen.getByRole('button', { name: /Approve & Execute CO/ })).toBeDisabled()
    const back = await orderPort.list({ projectId: 'demo' }, {})
    await act(async () => finish(back))
    expect(screen.getByRole('button', { name: /Approve & Execute CO/ })).toBeEnabled()
  })

  it.each([[{}], [{ order: { id: 'another' }, events: [] }]])('says the history didn’t load for %j', async (body) => {
    show(hub('change-orders'), { orders: { read: answers(body) } })
    await settle()
    expect(screen.getByTestId('co-inline-detail')).toHaveTextContent(`Couldn't load this change order's history: ${UNREADABLE}`)
  })

  it('reads an order from a host that sends only what the shared contract has, and tracks it doesn’t know', async () => {
    const plain = changeOrderView(ORDER_ROW, 'u1')
    show(hub('change-orders'), { orders: { list: answers({ orders: [plain, { ...plain, id: 'o2', title: 'Later', contractTrack: 'added_later', quantityDeltas: null }] }), read: answers({ order: plain, events: [] }) } })
    await settle()
    expect(screen.getByTestId('co-list-item-o1')).toHaveTextContent('Reroute')
    expect(screen.getByTestId('co-list-item-o2')).toHaveTextContent('Later')
    expect(screen.queryByTestId('hub-load-error')).toBeNull()
  })
})

describe('Project hub › Discipline responsibilities', () => {
  it('names each person and says who hasn’t accepted yet', async () => {
    const row = (over: object) => ({ ...PERSON, ...over })
    show(hub('governance'), { people: { list: answers({ ...PEOPLE, responsibilities: [
      PERSON,
      row({ id: 'r2', label: 'A. Chen', acceptedAt: '2026-12-02T00:00:00Z', counts: true }),
      row({ id: 'r3', label: 'M. Diaz', acceptedAt: '2026-12-02T00:00:00Z', pendingRequest: true }),
      row({ id: 'r4', label: 'Acme Fire', partyKind: 'firm' }),
    ] }) } })
    await settle()
    const rowOf = (name: string) => screen.getByText(name).closest('tr')
    expect(rowOf('J. Rao')).toHaveTextContent('Waiting for them to accept')
    expect(rowOf('A. Chen')).toHaveTextContent('Accepted')
    expect(rowOf('M. Diaz')).toHaveTextContent('Asked to be responsible')
    expect(rowOf('Acme Fire')).toHaveTextContent('Each of its people approves')
    expect(screen.getByText('1 active')).toBeInTheDocument()
  })

  it('never says no one is assigned when the reply can’t be read', async () => {
    show(hub('governance'), { people: { list: answers({}) } })
    await settle()
    expect(screen.queryByText(/No discipline leads assigned/)).toBeNull()
    expect(screen.getByTestId('hub-load-error')).toHaveTextContent(`Couldn't load who is responsible: ${UNREADABLE}`)
  })
})

describe('Manage › Change orders', () => {
  const dialog = <ChangeOrdersDialog open onOpenChange={noop} projectId="demo" model={null} channel={null} versions={null} />

  it('shows an unreadable list as an error, not a blank screen', async () => {
    show(dialog, { orders: { list: answers({}) } })
    await settle()
    expect(screen.getByRole('alert')).toHaveTextContent(`Couldn't load change orders: ${UNREADABLE}`)
  })

  it('opens an order in a state this release doesn’t know, with nothing to press', async () => {
    const order = { ...changeOrderView(ORDER_ROW, 'u1'), status: 'eor_reviewed', statusKnown: 'eor_reviewed', statusWords: 'Reviewed by the engineer' }
    show(dialog, { orders: { list: answers({ modelId: 'demo', powers: { canOpen: true, canInvite: false, onProject: true }, orders: [order] }), read: answers({ order, events: [] }) } })
    await settle()
    await press(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByText('Reviewed by the engineer')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Accept/ })).toBeNull()
  })
})

describe('accepting, deciding and approving', () => {
  it.each([[{}], [null], [{ id: 'r1', acceptedAt: '2026-12-02T00:00:00Z' }], [{ id: ' ', acceptedAt: '2026-12-02T00:00:00Z', signoffSeq: 4 }]])('never says an acceptance was recorded for %j', async (body) => {
    show(<ResponsibilitiesDialog open onOpenChange={noop} projectId="demo" model={model} />, { people: { list: answers(PEOPLE), accept: answers(body) } })
    await settle()
    await press(screen.getByTestId('responsibility-accept'))
    expect(screen.getByTestId('responsibilities-notice')).toHaveTextContent(`Couldn't accept it: ${UNREADABLE}`)
  })

  it('never says a merge part was approved without a receipt for that decision', async () => {
    let body: unknown = {}
    show(<MergesWaiting projectId="demo" model={model} />, { people: { list: answers(PEOPLE), merges: answers(MERGES), decideMergePart: async () => jsonAnswer(body) } })
    await settle()
    await press(screen.getByTestId('merge-approve'))
    expect(screen.getByTestId('merges-waiting-notice')).toHaveTextContent(`Couldn't save your decision: ${UNREADABLE}`)
    body = { id: 'p1', decision: 'approved', signoffSeq: 9 }
    await press(screen.getByTestId('merge-approve'))
    expect(screen.getByTestId('merges-waiting-notice')).toHaveTextContent(/^Approved .* entry 9 in this model’s sign-off log\.$/)
  })

  it('shows proposals that lost their parts as an error, not a blank screen', async () => {
    show(<MergesWaiting projectId="demo" model={model} />, { people: { list: answers(PEOPLE), merges: answers({ ...MERGES, proposals: [{ ...PROPOSAL, parts: undefined }] }) } })
    await settle()
    expect(screen.getByTestId('merges-waiting-error')).toHaveTextContent(`Couldn't load merges: ${UNREADABLE}`)
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('unexpected answer'), [expect.objectContaining({ path: ['proposals', 0, 'parts'] })])
  })
})

describe('the clients', () => {
  const orders = (over: Partial<EditorChangeOrdersPort>) => ({ ...orderPort, ...over })
  const people = (over: Partial<EditorResponsibilitiesPort>) => ({ ...peoplePort, ...over })
  const target = { kind: 'branch', modelId: 'demo', branchId: 'b', branchHead: 2 } as const
  const empty = answers({})

  it.each<[string, () => Promise<unknown>]>([
    ['one order that is another', () => fetchChangeOrderFrom(orders({ read: answers({ order: changeOrderView(ORDER_ROW, 'u1'), events: [] }) }), 'demo', 'o9')],
    ['orders waiting for you', () => fetchChangeOrdersForMeFrom(orders({ forMe: empty }))],
    ['kinds of change', () => fetchChangeSignificanceFrom(orders({ significance: empty }), 'demo')],
    ['a saved kind of change', () => classifyChangeFrom(orders({ classify: empty }), 'demo', { target, kind: 'k', reason: 'r', responsibilityId: 'r1', elements: [] })],
    ['the contact list', () => searchAddresseesFrom(orders({ searchAddressees: empty }), 'demo', 'q')],
    ['an invite', () => inviteAddresseeFrom(orders({ invite: empty }), 'demo', 'person@example.com', 'c1')],
    ['a decision that says the opposite', () => decideRequestFrom(people({ decideRequest: answers({ id: 'r1', granted: false }) }), 'demo', 'r1', { grant: true })],
    ['an approval that says declined', () => decideMergePartFrom(people({ decideMergePart: answers({ id: 'p1', decision: 'declined', signoffSeq: 1 }) }), 'demo', 'p1', { responsibilityId: 'r1', decision: 'approved', branchHead: 2, deltaDigest: 'd' })],
    ['an approval of another proposal', () => decideMergePartFrom(people({ decideMergePart: answers({ id: 'p2', decision: 'approved', signoffSeq: 1 }) }), 'demo', 'p1', { responsibilityId: 'r1', decision: 'approved', branchHead: 2, deltaDigest: 'd' })],
    ['a responsibility with a broken scope', () => fetchChangeSignificanceFrom(orders({ significance: answers({ modelId: 'demo', viewerId: 'u1', current: [], mine: [{ scopeWords: 'L1', responsibility: { id: 'r1', party: { kind: 'person', ref: 'u1', label: 'Rao' }, discipline: 'mechanical', scope: { levels: 'L1' } } }] }) }), 'demo')],
    ['a removal', () => removeResponsibleFrom(people({ remove: empty }), 'demo', 'r1')],
    ['taking responsibility', () => takeResponsibilityFrom(people({ take: empty }), 'demo', { discipline: 'mechanical' })],
    ['a landing receipt', () => recordLandedFrom(people({ recordLanded: empty }), 'demo', 'p1', { landed: [], allLanded: true })],
  ])('refuse an answer that doesn’t hold %s', async (_what, read) => {
    await expect(read()).rejects.toThrow(UNREADABLE)
  })

  it('take any id on accepting, removing and deciding a request: the host may name its own record', async () => {
    const id = 'signoff-9'
    await expect(acceptResponsibilityFrom(people({ accept: answers({ id, acceptedAt: '2026-12-02T00:00:00Z', signoffSeq: 9 }) }), 'demo', 'r1')).resolves.toMatchObject({ signoffSeq: 9 })
    await expect(removeResponsibleFrom(people({ remove: answers({ id }) }), 'demo', 'r1')).resolves.toMatchObject({ id })
    await expect(decideRequestFrom(people({ decideRequest: answers({ id, granted: true }) }), 'demo', 'r1', { grant: true })).resolves.toMatchObject({ granted: true })
  })

  it('keep fields a newer server adds, and answers the shared contract builds', async () => {
    const view = proposalView({
      proposal: {
        id: 'p1', branch_id: 'b', branch_name: 'Option B', base_revision: 1, branch_head: 2, main_head: 1, status: 'open', proposed_by: 'u2', created_at: '2026-12-02T00:00:00Z', conflicts: [{ elementId: 'w1', words: 'Both moved it' }],
        parts: [{ discipline: 'mechanical', responsibilityIds: [], elementIds: ['ahu'], deltaDigest: 'd'.repeat(64), suggestedScope: { levels: ['L1'] }, suggestedScopeWords: 'Level 1' }],
      },
      approvals: [], responsibilities: [], leads: [{ ref: 'u1', label: 'Rao' }], viewerId: 'u1', labelOf: (id) => id,
    })
    const merges = { ...MERGES, proposals: [{ ...view, addedLater: 1 }], alsoLater: 'x' }
    await expect(fetchMergesFrom(people({ merges: answers(merges) }), 'demo')).resolves.toEqual(JSON.parse(JSON.stringify(merges)))
    const list = { modelId: null, powers: { canOpen: false, canInvite: false, onProject: false }, orders: [{ ...changeOrderView(ORDER_ROW, 'u1'), addedLater: 1 }] }
    await expect(fetchChangeOrdersFrom(orders({ list: answers(list) }), 'demo')).resolves.toEqual(list)
  })

  it('isolates local projects, including histories and decisions on the same sample id', async () => {
    const port = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync', showcaseSeed: true }).data.changeOrders
    const { id } = await openChangeOrderFrom(port, 'demo', { target, title: 'Private draft', addressee: { kind: 'contact', id: 'c1' } })
    expect((await fetchChangeOrdersFrom(port, 'other')).orders.map((o) => o.id)).not.toContain(id)
    await expect(fetchChangeOrderFrom(port, 'other', id)).rejects.toThrow(/not found/)
    await expect(setChangeOrderStatusFrom(port, 'other', id, { status: 'sent' })).rejects.toThrow(/not found/)
    await expect(setChangeOrderStatusFrom(port, 'demo', id, { status: 'accepted' })).rejects.toThrow()
    const sample = 'pco-campus-001'
    const before = await fetchChangeOrderFrom(port, 'other', sample)
    await setChangeOrderStatusFrom(port, 'demo', sample, { status: 'no_cost', reason: 'Already covered' })
    await expect(setChangeOrderStatusFrom(port, 'demo', sample, { status: 'accepted' })).rejects.toThrow()
    await expect(fetchChangeOrderFrom(port, 'other', sample)).resolves.toEqual(before)
  })

  it('read everything the Showcase answers, through opening, review and approval', async () => {
    await expect(fetchResponsibilitiesFrom(peoplePort, 'demo')).resolves.toMatchObject({ responsibilities: [{ counts: true }, { counts: true }] })
    await expect(fetchMergesFrom(peoplePort, 'demo')).resolves.toMatchObject({ proposals: [] })
    await expect(acceptResponsibilityFrom(peoplePort, 'demo', 'r1')).resolves.toMatchObject({ id: 'r1', signoffSeq: 4 })
    await expect(decideRequestFrom(peoplePort, 'demo', 'r1', { grant: true })).resolves.toMatchObject({ granted: true })
    await expect(removeResponsibleFrom(peoplePort, 'demo', 'r1')).resolves.toMatchObject({ id: 'r1' })
    const { options } = await searchAddresseesFrom(orderPort, 'demo', '')
    const { id } = await openChangeOrderFrom(orderPort, 'demo', { target, title: 'Reroute', addressee: { kind: options[0]!.kind, id: options[0]!.id } })
    await setChangeOrderStatusFrom(orderPort, 'demo', id, { status: 'sent' })
    await setChangeOrderStatusFrom(orderPort, 'demo', id, { status: 'eor_reviewed' })
    const order = { id, status: 'eor_reviewed', statusKnown: null, target, addressee: { label: options[0]!.label } }
    await expect(fetchChangeOrderFrom(orderPort, 'demo', id)).resolves.toMatchObject({ order, events: [{ to: 'draft' }, { to: 'sent' }, { to: 'eor_reviewed' }] })
    await expect(fetchChangeOrdersFrom(orderPort, 'demo')).resolves.toMatchObject({ orders: expect.arrayContaining([expect.objectContaining({ id })]) })
  })
})
