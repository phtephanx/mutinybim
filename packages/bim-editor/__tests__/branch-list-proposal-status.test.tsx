import '@testing-library/jest-dom'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import type { BranchRef } from '@permitzip/bim-kernel'
import type { BranchRequest, BranchServerMessage } from '@permitzip/bim-sync'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { jsonAnswer } from '../src/host/local-data'
import { TooltipProvider } from '../src/ui/tooltip'
import { proposalReview } from '../src/contracts/bim/merge/model'
import { BranchBanner } from '../src/editor/branches/BranchBanner'
import { BranchHeader } from '../src/editor/branches/BranchHeader'
import { BranchPicker, branchStatusWords } from '../src/editor/branches/BranchPicker'
import { MERGE_PROPOSED_WORDS, pendingProposalsByBranch, proposalWords, pullProposalsByBranch } from '../src/editor/branches/useBranchProposals'
import { useBranches, type BranchChannel } from '../src/editor/branches/useBranches'

/**
 * A branch whose merge waits for approval stays `open` on the server; the
 * Branch menu must still list it, say it waits, and lead to the proposal.
 * Merged and closed branches are listed with their state, never dropped, and
 * the list is read again when the menu opens (another session may have
 * started a branch) without blanking in between.
 */

const ref = (branchId: string, name: string, state: BranchRef['state'] = 'open', createdAt = '2026-12-01T00:00:00Z'): BranchRef => ({
  branchId, modelId: `demo~${branchId}`, baseModelId: 'demo', name, state, baseRevision: 10, createdBy: 'Designer', createdAt,
})

const PROPOSED = ref('west', 'West hall condensate')
const PLAIN = ref('east', 'East hall condensate')
const MERGED = ref('ups', 'UPS feeders', 'merged')
const CLOSED = ref('alt', 'Single loop study', 'closed')

async function openMenu(name: RegExp) {
  const trigger = screen.getByRole('button', { name })
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'Enter' })
  return screen.findByRole('menu')
}

describe('Branch menu: every branch, with its status', () => {
  it('marks a branch awaiting approval, links to its proposal, and lists merged and closed branches', async () => {
    const onReviewProposal = jest.fn()
    const proposals = new Map([[PROPOSED.branchId, { id: 'p-1', status: 'open', review: 'waiting' as const }]])
    render(
      <BranchPicker current={null} state={{ status: 'ready', branches: [PROPOSED, PLAIN, MERGED, CLOSED] }} proposals={proposals}
        onReviewProposal={onReviewProposal} onOpen={() => {}} onNewBranch={() => {}} onRetry={() => {}} cantStartReason={null} />,
    )
    const menu = await openMenu(/Branch: Main/)
    const rows = within(menu).getAllByTestId('branch-row')
    // Nothing is hidden: the four branches the server listed are all there.
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('West hall condensate'),
      expect.stringContaining('East hall condensate'),
      expect.stringContaining('UPS feeders'),
      expect.stringContaining('Single loop study'),
    ])
    expect(rows[0]).toHaveAttribute('data-proposal', 'waiting')
    expect(within(rows[0]!).getByTestId('branch-status')).toHaveTextContent(MERGE_PROPOSED_WORDS)
    // Control: an open branch with nothing waiting carries no badge.
    expect(within(rows[1]!).queryByTestId('branch-status')).toBeNull()
    expect(within(rows[2]!).getByTestId('branch-status')).toHaveTextContent('Merged')
    expect(within(rows[3]!).getByTestId('branch-status')).toHaveTextContent('Closed')
    expect(menu).toHaveTextContent('Merged or closed')

    fireEvent.click(within(menu).getByTestId('branch-review-proposal'))
    expect(onReviewProposal).toHaveBeenCalledWith(PROPOSED, { id: 'p-1', status: 'open', review: 'waiting' as const })
  })

  it('says why a branch shows no open entries instead of "No branches yet" when only ended ones exist', async () => {
    render(<BranchPicker current={null} state={{ status: 'ready', branches: [MERGED] }} onOpen={() => {}} onNewBranch={() => {}} onRetry={() => {}} cantStartReason={null} />)
    const menu = await openMenu(/Branch: Main/)
    expect(menu).toHaveTextContent('No open branches')
    expect(menu).toHaveTextContent('UPS feeders')
  })

  it('words each state, and a proposal never outranks merged or closed', () => {
    const waiting = { id: 'p', status: 'open' }
    expect(branchStatusWords(PLAIN, undefined)).toBeNull()
    expect(branchStatusWords(PLAIN, waiting)).toBe('Pending merge')
    expect(branchStatusWords({ ...PLAIN, state: 'merge_proposed' }, undefined)).toBe('Pending merge')
    expect(branchStatusWords(MERGED, waiting)).toBe('Merged')
    expect(branchStatusWords(CLOSED, waiting)).toBe('Closed')
  })

  it('keeps only proposals that still wait, the newest per branch', () => {
    const byBranch = pendingProposalsByBranch([
      { id: 'old', branchId: 'west', status: 'open', createdAt: '2026-12-01T00:00:00Z' },
      { id: 'new', branchId: 'west', status: 'partly_merged', createdAt: '2026-12-02T00:00:00Z' },
      { id: 'done', branchId: 'ups', status: 'merged', createdAt: '2026-12-03T00:00:00Z' },
    ])
    expect([...byBranch]).toEqual([['west', { id: 'new', status: 'partly_merged', review: 'pending' }]])
  })

  it('uses the approval gate for each remaining part, independently of what already merged', () => {
    const approved = { waiting: null, approvers: [{ state: 'approved' as const }] }
    const waiting = { waiting: 'Needs review', approvers: [{ state: 'waiting' as const }] }
    const words = (parts: { waiting: string | null; approvers: { state: 'approved' | 'waiting' }[] }[], status = 'open') =>
      branchStatusWords(PROPOSED, pendingProposalsByBranch([{ id: 'p', branchId: 'west', status, parts, conflicts: [] }]).get('west'))
    expect(words([])).toBe('Pending merge')
    expect(words([approved, waiting])).toBe('Partly approved, pending merge')
    expect(words([{ ...waiting, approvers: [...approved.approvers, ...waiting.approvers] }])).toBe('Partly approved, pending merge')
    // With an any-one rule a second reviewer need not decide.
    expect(words([{ ...approved, approvers: [...approved.approvers, ...waiting.approvers] }])).toBe('Approved, pending merge')
    expect(words([approved], 'partly_merged')).toBe('Partly merged, remainder approved')
    expect(words([], 'partly_merged')).toBe('Partly merged')
  })

  it('keeps incomplete evidence neutral and does not claim a conflicted proposal is approved', () => {
    const approved = { waiting: null, approvers: [{ state: 'approved' as const }] }
    expect(proposalReview({ parts: [approved] })).toBe('pending')
    expect(proposalReview({ conflicts: [], parts: [{ waiting: null }] })).toBe('pending')
    expect(proposalReview({ conflicts: [], parts: [approved, { approvers: [] }] })).toBe('pending')
    expect(proposalReview({ conflicts: [], parts: [{ waiting: null, approvers: [{ state: 'stale' }] }] })).toBe('pending')
    expect(proposalReview({ conflicts: [{}], parts: [approved] })).toBe('conflict')
  })

  it('announces approved work as pending merge in both the picker and banner', () => {
    const proposal = { id: 'p', status: 'open', review: 'approved' as const }
    render(<>
      <BranchPicker current={PROPOSED} state={{ status: 'ready', branches: [PROPOSED] }} proposals={new Map([['west', proposal]])}
        onOpen={() => {}} onNewBranch={() => {}} onRetry={() => {}} cantStartReason={null} />
      <BranchBanner branch={PROPOSED} onBackToMain={() => {}} proposal={proposal} />
    </>)
    expect(screen.getByRole('button', { name: /Branch: West hall condensate, approved, pending merge/i })).toBeInTheDocument()
    expect(screen.getByTestId('branch-banner-proposal')).toHaveTextContent('Approved, pending merge')
    expect(screen.queryByText(/awaiting approval/i)).toBeNull()
  })

  it('drops the unchanged Main message when another session merges some or all of the branch', () => {
    const { rerender } = render(<BranchBanner branch={PROPOSED} onBackToMain={() => {}} />)
    const banner = screen.getByRole('status')
    expect(banner).toHaveTextContent('Main is not changed.')

    rerender(<BranchBanner branch={PROPOSED} onBackToMain={() => {}} proposal={{ id: 'p', status: 'partly_merged' }} />)
    expect(banner).toHaveTextContent('Partly merged')
    expect(banner).not.toHaveTextContent('Main is not changed.')

    rerender(<BranchBanner branch={{ ...PROPOSED, state: 'merged' }} onBackToMain={() => {}} />)
    expect(banner).toHaveTextContent('This branch was merged. Start a new branch to keep working.')
    expect(banner).not.toHaveTextContent('Main is not changed.')
    expect(within(banner).getByRole('button', { name: 'Back to Main' })).toBeInTheDocument()
  })

  it('keeps the branch origin separate from the merge destination and preserves closed branch guidance', () => {
    const { rerender } = render(<BranchBanner branch={{ ...MERGED, parentBranchId: 'team' }} parentName="Coordination" onBackToMain={() => {}} />)
    expect(screen.getByText('Branch: UPS feeders (from “Coordination” version 10).')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('This branch was merged.')
    rerender(<BranchBanner branch={CLOSED} onBackToMain={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent('Main is not changed.')
    expect(screen.getByRole('status')).toHaveTextContent('This branch was closed.')
  })

  it('the branch banner says the merge waits and opens the proposal', () => {
    const onReview = jest.fn()
    render(<BranchBanner branch={PROPOSED} onBackToMain={() => {}} proposal={{ id: 'p', status: 'open', review: 'waiting' }} onReviewProposal={onReview} />)
    expect(screen.getByTestId('branch-banner-proposal')).toHaveTextContent(MERGE_PROPOSED_WORDS)
    expect(screen.getByTestId('branch-banner-proposal')).toHaveTextContent('Approval alone does not merge changes into Main.')
    fireEvent.click(screen.getByTestId('branch-banner-review-proposal'))
    expect(onReview).toHaveBeenCalled()
  })
})

/** A model server whose branch list the test controls; `hold` keeps the next list answer pending. */
function serverChannel(initial: readonly BranchRef[]) {
  let listed = [...initial]
  const asked: string[] = []
  let held: Array<() => void> = []
  let hold = false
  const channel: BranchChannel = {
    branchesAvailable: () => true,
    mergeIntoAvailable: () => false,
    branch: () => null,
    request: async (msg: BranchRequest): Promise<BranchServerMessage> => {
      asked.push(msg.type)
      if (msg.type === 'branch_create') {
        const made = ref('new', msg.name, 'open', '2026-12-05T00:00:00Z')
        listed = [made, ...listed]
        return { type: 'branch_saved', requestId: 'r', branch: made }
      }
      const snapshot = [...listed]
      if (hold) await new Promise<void>((resolve) => held.push(resolve))
      return { type: 'branches', requestId: 'r', branches: snapshot }
    },
  }
  return {
    channel,
    asked,
    /** Another session starts a branch on the server. */
    addElsewhere: (b: BranchRef) => { listed = [b, ...listed] },
    holdLists: (on: boolean) => { hold = on },
    release: () => { const waiting = held; held = []; waiting.forEach((r) => r()) },
  }
}

function showHeader(channel: BranchChannel, merges: () => unknown = () => ({ modelId: 'demo', viewerId: 'me', powers: {}, proposals: [] })) {
  const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  const responsibilities = local.data.responsibilities!
  const host = { ...local, data: { ...local.data, responsibilities: { ...responsibilities, merges: async () => jsonAnswer(merges()) } } }
  render(
    <EditorHostProvider host={host}>
      <TooltipProvider>
        <BranchHeader channel={channel} connected canEdit revision={10} versions={[]} projectId="demo" onReviewProposal={() => {}} />
      </TooltipProvider>
    </EditorHostProvider>,
  )
}

describe('Branch list freshness', () => {
  it('reads the list again when the menu opens, so a branch another session started shows up', async () => {
    const server = serverChannel([PLAIN])
    showHeader(server.channel)
    let menu = await openMenu(/Branch: Main/)
    expect(await within(menu).findByText('East hall condensate')).toBeInTheDocument()
    fireEvent.keyDown(menu, { key: 'Escape' })

    server.addElsewhere(ref('agent', 'Agent study', 'open', '2026-12-04T00:00:00Z'))
    const before = server.asked.filter((t) => t === 'branch_list').length
    menu = await openMenu(/Branch: Main/)
    expect(await within(menu).findByText('Agent study')).toBeInTheDocument()
    expect(server.asked.filter((t) => t === 'branch_list').length).toBeGreaterThan(before)
  })

  it('shows a waiting proposal from the review store on an open branch', async () => {
    const server = serverChannel([PROPOSED, PLAIN])
    showHeader(server.channel, () => ({
      modelId: 'demo', viewerId: 'me', powers: {},
      proposals: [{ id: 'p-9', branchId: 'west', branchName: PROPOSED.name, status: 'open', createdAt: '2026-12-02T00:00:00Z', parts: [{ waiting: 'Review needed', approvers: [{ state: 'waiting' }] }], conflicts: [] }],
    }))
    const menu = await openMenu(/Branch: Main/)
    const row = (await within(menu).findAllByTestId('branch-row')).find((r) => r.textContent?.includes('West hall condensate'))!
    expect(await within(row).findByText(MERGE_PROPOSED_WORDS)).toBeInTheDocument()
    expect(within(menu).getByTestId('branch-review-proposal')).toBeInTheDocument()
  })

  it('keeps the last list on screen while a refresh is on its way (no "Loading" gap, no vanished branch)', async () => {
    const server = serverChannel([PLAIN])
    showHeader(server.channel)
    let menu = await openMenu(/Branch: Main/)
    expect(await within(menu).findByText('East hall condensate')).toBeInTheDocument()
    fireEvent.keyDown(menu, { key: 'Escape' })

    server.holdLists(true)
    menu = await openMenu(/Branch: Main/)
    expect(await within(menu).findByTestId('branch-list-refreshing')).toBeInTheDocument()
    expect(within(menu).getByText('East hall condensate')).toBeInTheDocument()
    expect(within(menu).queryByText('Loading branches…')).toBeNull()
    await act(async () => {
      server.holdLists(false)
      server.release()
    })
    expect(within(await screen.findByRole('menu')).queryByTestId('branch-list-refreshing')).toBeNull()
  })
})

describe('useBranches after this page starts a branch', () => {
  it('lists the new branch at once, before the next list answer comes back', async () => {
    const server = serverChannel([PLAIN])
    const { result } = renderHook(() => useBranches(server.channel, true, 'demo'))
    await waitFor(() => expect(result.current.state.status).toBe('ready'))
    server.holdLists(true)
    await act(async () => {
      await result.current.create('Started here')
    })
    const state = result.current.state
    expect(state).toMatchObject({ status: 'ready', refreshing: true })
    expect(state.status === 'ready' && state.branches.map((b) => b.name)).toEqual(['Started here', 'East hall condensate'])
    await act(async () => {
      server.holdLists(false)
      server.release()
    })
    await waitFor(() => expect(result.current.state).toEqual({ status: 'ready', branches: expect.arrayContaining([expect.objectContaining({ name: 'Started here' })]) }))
  })

  it('keeps the last list when a refresh fails, and says so', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const server = serverChannel([PLAIN])
    let fail = false
    const channel: BranchChannel = { ...server.channel, request: async (msg) => (fail && msg.type === 'branch_list' ? Promise.reject(new Error('The model server is restarting.')) : server.channel.request(msg)) }
    const { result } = renderHook(() => useBranches(channel, true, 'demo'))
    await waitFor(() => expect(result.current.state.status).toBe('ready'))
    fail = true
    act(() => result.current.reload())
    await waitFor(() => expect(result.current.state).toMatchObject({ status: 'ready', refreshError: 'The model server is restarting.' }))
    expect(result.current.state.status === 'ready' && result.current.state.branches.map((b) => b.name)).toEqual(['East hall condensate'])
  })
})

describe('branch list ownership and live state', () => {
  it('never reuses a previous connection or project as the new one loads', async () => {
    const first = serverChannel([PLAIN])
    const next = serverChannel([PROPOSED])
    const { result, rerender } = renderHook(({ channel, scope }) => useBranches(channel, true, scope), { initialProps: { channel: first.channel, scope: 'demo' } })
    await waitFor(() => expect(result.current.state.status).toBe('ready'))
    next.holdLists(true)
    rerender({ channel: next.channel, scope: 'demo' })
    expect(result.current.state).toEqual({ status: 'loading' })
    await act(async () => next.release())
    await waitFor(() => expect(result.current.state).toEqual({ status: 'ready', branches: [PROPOSED] }))
    rerender({ channel: next.channel, scope: 'other' })
    expect(result.current.state).toEqual({ status: 'loading' })
    await act(async () => next.release())
  })

  it('drops the last list on a server refusal', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    const server = serverChannel([PLAIN])
    let denied = false
    const channel: BranchChannel = { ...server.channel, request: async (msg) => denied ? { type: 'request_refused', requestId: 'r', reason: 'Access revoked' } : server.channel.request(msg) }
    const { result } = renderHook(() => useBranches(channel, true, 'demo'))
    await waitFor(() => expect(result.current.state.status).toBe('ready'))
    denied = true
    act(() => result.current.reload())
    await waitFor(() => expect(result.current.state).toEqual({ status: 'error', message: 'Access revoked' }))
  })

  it('a live close notification wins over an earlier list and triggers a refresh', async () => {
    const server = serverChannel([PROPOSED])
    let current = PROPOSED
    const channel = { ...server.channel, branch: () => current }
    const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const header = () => <EditorHostProvider host={host}><TooltipProvider><BranchHeader channel={channel} connected canEdit revision={10} versions={[]} /></TooltipProvider></EditorHostProvider>
    const { rerender } = render(header())
    await act(async () => {})
    const count = server.asked.length
    current = { ...current, state: 'closed' }
    rerender(header())
    expect(screen.getByText(/This branch was closed/)).toBeInTheDocument()
    expect(server.asked.length).toBeGreaterThan(count)
  })

  it('never advertises a waiting merge on a closed branch even if the review store is stale', () => {
    const proposals = new Map([[CLOSED.branchId, { id: 'old-proposal', status: 'open' }]])
    render(<BranchPicker current={CLOSED} state={{ status: 'ready', branches: [CLOSED] }} proposals={proposals}
      onOpen={() => {}} onNewBranch={() => {}} onRetry={() => {}} cantStartReason={null} />)
    expect(screen.getByRole('button', { name: /Branch: Single loop study/ })).not.toHaveAccessibleName(/awaiting approval/)
  })
})

test('the branch badge links to the stable discussion and never calls a blocked request ready', () => {
  const open = { branchId: 'east', id: 'discussion', number: 7, status: 'open' as const, blockers: [], reviewers: [] }
  const badges = pullProposalsByBranch([
    open,
    { ...open, branchId: 'west', number: 8, blockers: ['Review changed'] },
    { ...open, branchId: 'study', number: 9, status: 'draft' },
    { ...open, branchId: 'archived', status: 'closed' },
  ])
  expect(badges.get('east')?.id).toBe('discussion')
  expect(proposalWords(badges.get('east'))).toBe('#7 · Ready to merge')
  expect(proposalWords(badges.get('west'))).toBe('Open pull request #8')
  expect(proposalWords(badges.get('study'))).toBe('Draft #9')
  expect(badges.has('archived')).toBe(false)
})
