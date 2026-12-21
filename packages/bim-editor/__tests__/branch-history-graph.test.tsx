/**
 * @jest-environment jsdom
 *
 * Regression tests for History Graph branch commits and Project Hub header lineage pill (#675):
 * - Header lineage badge shows the active branch name and live branch revision instead of hardcoded "main".
 * - Commits saved on an open branch (`<baseModelId>~<branchId>`) are loaded and rendered on the branch lane
 *   with accurate `+ahead` counts (never stuck on "(no edits yet)" / "+0").
 * - When the active branch's live revision increases (e.g. a commit from an agent or another client),
 *   BranchHistoryGraph automatically re-fetches history_log and displays the new commit node and `+ahead` count.
 * - BranchService on a branch returns the active branch's own commits even without `historyOfBranch`.
 */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  asRevision,
  planCommit,
  withUpgradePolicy,
  type BranchRef,
  type Changeset,
  type Command,
  type ModelState,
} from '@permitzip/bim-kernel'
import {
  BranchService,
  InMemoryBranchHost,
  InMemoryBranchRegistry,
  InMemoryCommitStore,
  branchHistory,
  storeHistory,
  type BranchRequest,
  type Sequencer,
} from '@permitzip/bim-sync'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { BranchHistoryGraph, historyGraphEdgePath } from '../src/editor/hub/BranchHistoryGraph'
import { ProjectHubSurface } from '../src/editor/hub/ProjectHubSurface'
import type { BranchChannel } from '../src/editor/branches/useBranches'

const MODEL_ID = 'history-graph-test'
const now = () => '2026-12-07T12:00:00.000Z'

function initialModel(): ModelState {
  return {
    modelId: MODEL_ID,
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  }
}

async function commitOnHost(
  sequencer: Sequencer,
  command: Command,
  key: string,
  actor: { id: string; name: string; kind: 'human' | 'agent' } = { id: 'agent-1', name: 'Design Agent', kind: 'agent' },
): Promise<ModelState> {
  const cur = await sequencer.head()
  const res = await withUpgradePolicy(
    () => true,
    () => sequencer.submit({ idempotencyKey: key, baseRevision: cur.revision, actor, command }),
  )
  if (res.status !== 'committed') {
    throw new Error(`Commit failed: ${JSON.stringify(res)}`)
  }
  return sequencer.head()
}

describe('ProjectHubSurface lineage pill & BranchHistoryGraph live branch commits (#675)', () => {
  it('renders the active branch name and live revision in the ProjectHubSurface header lineage badge', async () => {
    const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const branch: BranchRef = {
      branchId: 'opt-b',
      modelId: `${MODEL_ID}~opt-b`,
      baseModelId: MODEL_ID,
      baseRevision: 2,
      name: 'Option B Layout',
      createdBy: 'editor',
      createdAt: now(),
      state: 'open',
    }
    const mainModel: ModelState = { ...initialModel(), revision: asRevision(2) }
    const branchModel: ModelState = { ...initialModel(), modelId: branch.modelId, revision: asRevision(5) }
    const noop = () => {}

    const { rerender } = render(
      <EditorHostProvider host={host}>
        <ProjectHubSurface
          projectId="proj-1"
          projectName="Demo Building"
          model={mainModel}
          section="versions"
          onSectionChange={noop}
          canEdit={true}
          blockedReason=""
          submit={() => null}
          selectedIds={[]}
          onShowInModel={noop}
          onOpenSheet={noop}
          onOpenView={noop}
          onOpenDialog={noop}
          branchChannel={null}
          connected={false}
          branches={[branch]}
          currentBranch={null}
          versions={[]}
        />
      </EditorHostProvider>,
    )

    expect(screen.getByTestId('hub-lineage-badge')).toHaveTextContent('lineage: main · rev 2')

    rerender(
      <EditorHostProvider host={host}>
        <ProjectHubSurface
          projectId="proj-1"
          projectName="Demo Building"
          model={branchModel}
          section="versions"
          onSectionChange={noop}
          canEdit={true}
          blockedReason=""
          submit={() => null}
          selectedIds={[]}
          onShowInModel={noop}
          onOpenSheet={noop}
          onOpenView={noop}
          onOpenDialog={noop}
          branchChannel={null}
          connected={false}
          branches={[branch]}
          currentBranch={branch}
          versions={[]}
        />
      </EditorHostProvider>,
    )

    expect(screen.getByTestId('hub-lineage-badge')).toHaveTextContent('lineage: Option B Layout · rev 5')
  })

  it('loads branch commits on an open branch and refreshes live when the branch revision increases', async () => {
    const branchHost = await InMemoryBranchHost.start(initialModel())
    await commitOnHost(
      branchHost.main.sequencer,
      { type: 'create_level', levelId: 'L1', name: 'Level 1', elevationMm: 0 },
      'main-1',
      { id: 'u1', name: 'Architect', kind: 'human' },
    )
    const mainHead = await commitOnHost(
      branchHost.main.sequencer,
      { type: 'create_element', elementId: 'w-base', kind: 'wall', levelId: 'L1', placement: { kind: 'line', start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } } },
      'main-2',
      { id: 'u1', name: 'Architect', kind: 'human' },
    )

    const branch = await branchHost.registry.create({
      baseModelId: MODEL_ID,
      name: 'Agent Exploration',
      baseRevision: mainHead.revision,
      createdBy: 'u1',
    })
    const openedBranch = await branchHost.open(branch.modelId)
    expect(openedBranch).not.toBeNull()
    if (!openedBranch) return

    // First commit on the branch
    const branchRev1 = await commitOnHost(
      openedBranch.sequencer,
      {
        type: 'create_element',
        elementId: 'w-opt-1',
        kind: 'wall',
        levelId: 'L1',
        placement: { kind: 'line', start: { x: 0, y: 3000 }, end: { x: 5000, y: 3000 } },
      },
      'branch-1',
    )

    // Wire a BranchChannel directly to the branch hub's BranchService via InMemoryBranchHost
    const branchService = new BranchService({
      modelId: branch.modelId,
      registry: branchHost.registry,
      history: (await branchHost.line(branch.branchId)).history,
      main: storeHistory(branchHost.main.store),
      historyOfBranch: async (branchId) => {
        const ref = await branchHost.registry.get(`${MODEL_ID}~${branchId}`)
        if (!ref) return null
        const line = await branchHost.line(branchId)
        return { history: line.history, branch: ref }
      },
      branch,
      head: () => openedBranch.sequencer.head(),
    })

    const request = jest.fn((msg: BranchRequest) =>
      branchService.handle({ ...msg, requestId: `req-${Math.random()}` }, { actorId: 'u1', canWrite: true }),
    )
    const channel: BranchChannel = {
      request,
      branchesAvailable: () => true,
      branch: () => branch,
    }

    const { rerender } = render(
      <BranchHistoryGraph
        model={branchRev1}
        channel={channel}
        connected={true}
        branches={[branch]}
        currentBranch={branch}
        versions={[]}
        canEdit={true}
        onShowInModel={() => {}}
      />,
    )

    // First commit on branch renders on the branch lane with +1 ahead (never "(no edits yet)" / "+0")
    await waitFor(() => {
      expect(screen.getByTestId(`graph-node-${branch.branchId}@${branchRev1.revision}`)).toBeInTheDocument()
    })
    expect(screen.queryByText(/no edits yet/i)).toBeNull()
    expect(screen.getByTestId(`graph-lane-${branch.branchId}`)).toHaveTextContent('+1')
    expect(screen.getByTestId('graph-active-branch-badge')).toHaveTextContent(`Agent Exploration @ Rev ${branchRev1.revision}`)

    // Simulate a second commit landing on the active branch (e.g., from an agent or another client)
    const branchRev2 = await commitOnHost(
      openedBranch.sequencer,
      {
        type: 'create_level',
        levelId: 'L2',
        name: 'Level 2',
        elevationMm: 3600,
      },
      'branch-2',
    )

    rerender(
      <BranchHistoryGraph
        model={branchRev2}
        channel={channel}
        connected={true}
        branches={[branch]}
        currentBranch={branch}
        versions={[]}
        canEdit={true}
        onShowInModel={() => {}}
      />,
    )

    // History Graph auto-refreshes when model.revision increases, showing the new commit node and +2 ahead
    await waitFor(() => {
      expect(screen.getByTestId(`graph-node-${branch.branchId}@${branchRev2.revision}`)).toBeInTheDocument()
    })
    expect(screen.getByTestId(`graph-lane-${branch.branchId}`)).toHaveTextContent('+2')
    expect(screen.getByTestId('graph-active-branch-badge')).toHaveTextContent(`Agent Exploration @ Rev ${branchRev2.revision}`)
  })

  it('BranchService history_log returns active branch commits even when historyOfBranch is not configured', async () => {
    let mainModel = initialModel()
    const mainChanges: Changeset[] = []
    const stepMain = (cmd: Command, key: string) => {
      const d = withUpgradePolicy(() => true, () =>
        planCommit(mainModel, [], { idempotencyKey: key, baseRevision: mainModel.revision, actor: { id: 'u1', name: 'Human', kind: 'human' }, command: cmd }, now),
      )
      if (!d.ok) throw new Error(d.error.message)
      mainModel = d.model
      mainChanges.push(d.changeset)
    }
    stepMain({ type: 'create_level', levelId: 'L1', name: 'Level 1', elevationMm: 0 }, 'm1')

    const registry = new InMemoryBranchRegistry(now)
    const branch = await registry.create({ baseModelId: MODEL_ID, name: 'Solo Branch', baseRevision: mainModel.revision, createdBy: 'u1' })
    let branchModel: ModelState = { ...mainModel, modelId: branch.modelId }
    const branchChanges: Changeset[] = []
    const dBranch = withUpgradePolicy(() => true, () =>
      planCommit(
        branchModel,
        [],
        {
          idempotencyKey: 'b1',
          baseRevision: branchModel.revision,
          actor: { id: 'agent-1', name: 'Agent', kind: 'agent' },
          command: { type: 'create_level', levelId: 'L2', name: 'Level 2', elevationMm: 3600 },
        },
        now,
      ),
    )
    if (!dBranch.ok) throw new Error(dBranch.error.message)
    branchModel = dBranch.model
    branchChanges.push(dBranch.changeset)

    const mainStore = new InMemoryCommitStore(mainModel, mainChanges)
    const branchStore = new InMemoryCommitStore(branchModel, branchChanges)
    const mainHist = storeHistory(mainStore)

    // Note: intentionally NO historyOfBranch callback passed!
    const service = new BranchService({
      modelId: branch.modelId,
      registry,
      history: branchHistory(branch, branchStore, mainHist),
      main: mainHist,
      branch,
    })

    const res = await service.handle({ type: 'history_log', requestId: 'r1', includeBranches: true }, { actorId: 'u1', canWrite: true })
    expect(res.type).toBe('history_log_result')
    if (res.type !== 'history_log_result') return
    expect(res.branchCommits[branch.branchId]).toHaveLength(1)
    expect(res.branchCommits[branch.branchId]![0]!.revision).toBe(2)
    const skipped = await service.handle({
      type: 'history_log', requestId: 'r2', lanes: [{ branchId: 'unrelated' }],
    }, { actorId: 'u1', canWrite: true })
    expect(skipped).toMatchObject({ type: 'history_log_result', branchCommits: {} })
    if (skipped.type !== 'history_log_result') return
    expect(Object.keys(skipped.branchCommits)).toHaveLength(0)
    const older = await service.handle({
      type: 'history_log', requestId: 'r3', mainBefore: 1, lanes: [{ branchId: branch.branchId, before: 2 }],
    }, { actorId: 'u1', canWrite: true })
    expect(older).toMatchObject({ type: 'history_log_result', mainCommits: [], branchCommits: { [branch.branchId]: [] }, hasOlder: false })
  })

  it('historyGraphEdgePath curves off Main within one row instead of hugging Main across many rows', () => {
    // Same lane -> straight vertical line
    expect(historyGraphEdgePath(16, 462, 16, 22)).toBe('M 16 462 L 16 22')
    // Long fork (10 rows up): bends from x=16 to x=38 within 1 row (44px) then straight vertical along x=38
    expect(historyGraphEdgePath(16, 462, 38, 22)).toBe('M 16 462 C 16 440, 38 440, 38 418 L 38 22')
    // Short 1-row fork: single smooth S-curve with no extra line segment
    expect(historyGraphEdgePath(16, 66, 38, 22)).toBe('M 16 66 C 16 44, 38 44, 38 22')
  })

  it('BranchHistoryGraph inspector shows Rebase from Main and Merge into Main buttons for a behind active branch and shows rebased badge', async () => {
    const branch: BranchRef = {
      branchId: 'br-4d',
      modelId: `${MODEL_ID}~br-4d`,
      baseModelId: MODEL_ID,
      name: 'Schedule 4D',
      state: 'open',
      baseRevision: 10,
      createdBy: 'Engineer',
      createdAt: '2026-12-08T10:00:00.000Z',
    }
    const model = { ...initialModel(), modelId: branch.modelId, revision: asRevision(11) }
    const sent: unknown[] = []
    const onProposeMerge = jest.fn()
    const channel: BranchChannel = {
      branchesAvailable: () => true,
      branch: () => branch,
      request: async (msg) => {
        sent.push(msg)
        if (msg.type === 'branch_list') {
          return { type: 'branches', requestId: 'r', branches: [branch] }
        }
        if (msg.type === 'branch_rebase') {
          return {
            type: 'branch_rebase_result',
            requestId: 'r',
            status: 'rebased',
            branch: { ...branch, baseRevision: 15 },
            previousBaseRevision: 10,
            baseRevision: 15,
            branchHead: 16,
            mainHead: 15,
            autoMergedIds: [],
            conflicts: [],
            message: 'Rebased onto Main Rev 15',
          }
        }
        return {
          type: 'history_log_result',
          requestId: 'r',
          mainHead: 15,
          mainCommits: [
            {
              revision: 15,
              lineageId: 'main',
              actorName: 'Lead',
              actorKind: 'human',
              committedAt: '2026-12-08T11:00:00.000Z',
              summary: 'Main update',
              commandType: 'batch_edits',
              elementCount: 2,
              changedIds: ['w-1'],
              rebased: false,
            },
          ],
          branchCommits: {
            'br-4d': [
              {
                revision: 11,
                lineageId: 'br-4d',
                actorName: 'Engineer',
                actorKind: 'human',
                committedAt: '2026-12-08T10:30:00.000Z',
                summary: 'Rebased branch commit',
                commandType: 'merge_branch_part',
                elementCount: 3,
                changedIds: ['w-2'],
                rebased: true,
              },
            ],
          },
        }
      },
    }

    render(
      <BranchHistoryGraph
        model={model}
        channel={channel}
        connected={true}
        branches={[branch]}
        currentBranch={branch}
        versions={[]}
        canEdit={true}
        onProposeMerge={onProposeMerge}
        onShowInModel={() => {}}
      />,
    )

    await waitFor(() => {
      expect(screen.getByTestId('graph-inspect-rebase')).toBeInTheDocument()
    })
    expect(screen.getByTestId('graph-inspect-rebase')).toHaveTextContent('Update from Main (-5 behind)')
    expect(screen.getByTestId('graph-inspect-merge')).toHaveTextContent('Merge into Main')
    expect(screen.getByTestId('graph-rebased-badge-br-4d@11')).toHaveTextContent('updated')

    fireEvent.click(screen.getByTestId('graph-inspect-merge'))
    expect(onProposeMerge).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByTestId('graph-inspect-rebase'))
    await waitFor(() => {
      expect(sent.some((m) => (m as { type?: string }).type === 'branch_rebase')).toBe(true)
    })
  })
})

describe('Large project history', () => {
  const branches = Array.from({ length: 105 }, (_, i): BranchRef => ({
    branchId: 'wave-' + i, modelId: MODEL_ID + '~wave-' + i, baseModelId: MODEL_ID,
    baseRevision: 1500 + i, name: 'Plumbing ' + i, createdBy: 'Author-' + i,
    createdAt: new Date(1700000000000 + i * 1000).toISOString(),
    state: i === 104 ? 'closed' : i === 103 ? 'merged' : i === 102 ? 'merge_proposed' : 'open',
  }))
  const model = { ...initialModel(), revision: asRevision(2100) }
  const props = {
    model, channel: null, connected: false, branches, currentBranch: null,
    versions: [], canEdit: true, onShowInModel: jest.fn(),
  }
  const lane = (i: number) => screen.queryByTestId('graph-lane-wave-' + i)
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const search = (value: string) => fireEvent.change(screen.getByLabelText('Search branches'), { target: { value } })

  afterEach(() => localStorage.removeItem('mutiny.history.watch.' + MODEL_ID))

  it('compacts selected lanes, edges and anchors together and never lets old lanes displace commit labels', () => {
    const open = jest.fn()
    const compare = jest.fn()
    const { container } = render(<BranchHistoryGraph {...props} onOpenBranch={open} onCompareBranch={compare} />)
    expect(lane(104)).toBeNull()
    expect(lane(103)).toBeNull()
    expect(lane(102)).toHaveTextContent('In review')
    expect(screen.getByLabelText('Branch and revision DAG')).toHaveAttribute('width', '100')
    expect(container.querySelectorAll('path[data-edge-kind="fork"]')).toHaveLength(4)
    expect(screen.queryByTestId('graph-node-main@1604')).toBeNull()
    click('Next branches')
    expect(lane(102)).toBeNull()
    expect(lane(98)).toBeInTheDocument()
    click('Previous branches')
    search('author-101')
    expect(screen.getByLabelText('Branch and revision DAG')).toHaveAttribute('width', '49')
    expect(container.querySelectorAll('path[data-edge-kind="fork"]')).toHaveLength(1)
    fireEvent.click(lane(101)!)
    expect(screen.getByTestId('graph-node-inspector')).toHaveTextContent('Plumbing 101')
    fireEvent.click(screen.getByTestId('graph-inspect-open-branch'))
    fireEvent.click(screen.getByTestId('graph-inspect-compare'))
    expect(open).toHaveBeenCalledWith(branches[101])
    expect(compare).toHaveBeenCalledWith('wave-101')
    search('nonexistent')
    expect(screen.getByTestId('graph-node-inspector')).toHaveTextContent('Main')
    expect(screen.queryByTestId('graph-inspect-open-branch')).toBeNull()
    expect(container.querySelectorAll('path[data-edge-kind="fork"]')).toHaveLength(0)
  })

  it('requests only the four visible branches and reads past 200 without skipping a revision', async () => {
    const reads: Array<{ id: string; before?: number }[]> = []
    const channel: BranchChannel = {
      branchesAvailable: () => false, branch: () => null,
      request: async msg => {
        if (msg.type !== 'history_log') throw new Error(msg.type)
        const lanes = msg.lanes ?? []
        reads.push(lanes.map(l => ({ id: l.branchId, before: l.before })))
        const head = branches[102]!
        const end = (lanes[0]?.before ?? head.baseRevision + 302) - head.baseRevision - 1
        const length = Math.min(msg.limit!, end)
        const commits = Array.from({ length }, (_, i) => ({
          revision: head.baseRevision + end - length + i + 1,
          lineageId: head.branchId, actorName: 'Agent', actorKind: 'agent' as const, committedAt: now(),
          commandType: 'set_parameters', summary: 'Batch ' + (end - length + i + 1),
          elementCount: 1, changedIds: ['rack'], rebased: false,
        }))
        return { type: 'history_log_result', requestId: 'r', mainHead: model.revision, mainCommits: [],
          branchCommits: { [head.branchId]: commits }, hasOlder: end > length }
      },
    }
    render(<BranchHistoryGraph {...props} channel={channel} connected />)
    await screen.findByText('Load older edits')
    expect(reads[0]!.map(r => r.id)).toEqual(['wave-102', 'wave-101', 'wave-100', 'wave-99'])
    click('Load older edits')
    await screen.findByText('Batch 22')
    click('Load older edits')
    await screen.findByText('Batch 1')
    expect(screen.getByText('299 commits')).toBeInTheDocument()
    expect(screen.queryByText('Load older edits')).toBeNull()
    expect(reads.map(page => page[0]?.before)).toEqual([undefined, 1602 + 222, 1602 + 22])
    click('Next branches')
    await waitFor(() => expect(reads.at(-1)!.map(r => r.id)).toEqual(['wave-98', 'wave-97', 'wave-96', 'wave-95']))
  })

  it('loads a longer history on demand without losing the selected branch', async () => {
    const branch = branches[0]!
    const limits: number[] = []
    const channel: BranchChannel = {
      branchesAvailable: () => false, branch: () => null,
      request: async msg => {
        if (msg.type !== 'history_log') throw new Error(msg.type)
        limits.push(msg.limit!)
        const commits = Array.from({ length: 96 }, (_, i) => ({
          revision: branch.baseRevision + i + 1, lineageId: branch.branchId,
          actorName: 'Agent', actorKind: 'agent' as const, committedAt: now(),
          commandType: 'set_parameters', summary: 'Audit ' + i,
          elementCount: 1, changedIds: ['rack-' + i], rebased: false,
        }))
        return { type: 'history_log_result', requestId: 'r', mainHead: model.revision, mainCommits: [],
          branchCommits: { [branch.branchId]: commits.slice(-msg.limit!) } }
      },
    }
    render(<BranchHistoryGraph {...props} branches={[branch]} channel={channel} connected />)
    await screen.findByText('Load older edits')
    expect(screen.queryByText('Audit 0')).toBeNull()
    fireEvent.click(lane(0)!)
    click('Load older edits')
    // The first and last edits remain visible on either side of the folded run.
    await screen.findByText('Audit 0')
    expect(screen.getByText('94 commits')).toBeInTheDocument()
    expect(limits).toEqual([80, 200])
    expect(lane(0)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('Load older edits')).toBeNull()
  })

  it('opens merge review only for the current editable branch, including proposals', () => {
    const current = branches[102]!
    const propose = jest.fn()
    const fork = jest.fn()
    render(<BranchHistoryGraph {...props} model={{ ...model, modelId: current.modelId }} currentBranch={current}
      onProposeMerge={propose} onCreateBranchFrom={fork} />)
    fireEvent.click(screen.getByTestId('graph-inspect-merge'))
    expect(propose).toHaveBeenCalledTimes(1)
    fireEvent.click(lane(101)!)
    expect(screen.queryByTestId('graph-inspect-merge')).toBeNull()
    expect(screen.queryByText('Branch here')).toBeNull()
    fireEvent.click(screen.getByTestId('graph-new-branch'))
    expect(fork).toHaveBeenCalledWith(model.revision)
  })

  it('persists explicit watches including closed branches, isolated by project, with a reversible empty state', () => {
    const { unmount } = render(<BranchHistoryGraph {...props} />)
    click('All')
    click('Watch Plumbing 104')
    click('Watch Plumbing 102')
    unmount()
    const { rerender } = render(<BranchHistoryGraph {...props} />)
    expect(lane(104)).toBeNull()
    click('Watching · 2')
    expect(lane(104)).toHaveTextContent('Closed')
    expect(lane(102)).toHaveTextContent('In review')
    expect(lane(101)).toBeNull()
    expect(screen.getByTestId('graph-lane-main')).toBeInTheDocument()
    rerender(<BranchHistoryGraph {...props} model={{ ...model, modelId: 'other' }} />)
    click('Watching · 0')
    expect(lane(102)).toBeNull()
    rerender(<BranchHistoryGraph {...props} />)
    click('Watching · 2')
    click('Watch Plumbing 104')
    expect(lane(104)).toBeNull()
    click('Watch Plumbing 102')
    expect(screen.getByRole('status')).toHaveTextContent('Star branches')
    click('Open')
    expect(lane(102)).toBeInTheDocument()
  })
})

describe('Nested branch history', () => {
  const parent: BranchRef = {
    branchId: 'struct', name: 'Structure', baseRevision: 3, baseModelId: MODEL_ID,
    modelId: MODEL_ID + '~struct', state: 'open', createdAt: now(), createdBy: 'Kai',
  }
  const child: BranchRef = {
    ...parent, branchId: 'detail', name: 'Detail', baseRevision: 8,
    modelId: MODEL_ID + '~detail', parentBranchId: 'struct',
  }
  const props = {
    model: { ...initialModel(), revision: asRevision(5) }, branches: [parent, child],
    channel: null, connected: false, currentBranch: null, versions: [], canEdit: true, onShowInModel: jest.fn(),
  }
  const inspect = () => screen.getByTestId('graph-node-inspector')

  it('does not reassign a child to Main when the search hides the parent', () => {
    const { container } = render(<BranchHistoryGraph {...props} />)
    fireEvent.change(screen.getByLabelText('Search branches'), { target: { value: 'Detail' } })
    fireEvent.click(screen.getByTestId('graph-lane-detail'))
    expect(screen.queryByTestId('graph-lane-struct')).toBeNull()
    expect(screen.queryByTestId('graph-node-main@8')).toBeNull()
    expect(container.querySelectorAll('[data-edge-kind="fork"]')).toHaveLength(0)
    expect(inspect()).toHaveTextContent('Forked from Structure Rev 8')
    expect(inspect()).not.toHaveTextContent(/from Main|behind Main|up to date with Main/)
  })

  it('uses parent history once and shows the correct merge and rebase destination even with an older session ref', async () => {
    const current = { ...child, parentBranchId: undefined }
    const model = { ...props.model, modelId: child.modelId, revision: asRevision(11) }
    const commit = (revision: number, lineageId: string) => ({
      revision, lineageId, actorName: 'Kai', actorKind: 'human' as const, committedAt: now(),
      commandType: 'batch_edits', summary: 'Edit ' + revision, elementCount: 1, changedIds: ['wall'], rebased: false,
    })
    const channel: BranchChannel = {
      branchesAvailable: () => true, branch: () => current,
      request: async msg => {
        if (msg.type === 'branch_list') return { type: 'branches', requestId: 'r', branches: [parent, child] }
        if (msg.type !== 'history_log') throw new Error(msg.type)
        return {
          type: 'history_log_result', requestId: 'r', mainHead: 10,
          mainCommits: [commit(8, 'main'), {
            ...commit(10, 'main'), commandType: 'merge_branch_part', mergedFromBranchId: 'detail', mergedFromRevision: 9,
          }],
          branchCommits: { detail: [commit(9, 'detail'), commit(11, 'detail')] },
        }
      },
    }
    const propose = jest.fn()
    const { container } = render(<BranchHistoryGraph {...props} branches={[]} model={model} channel={channel}
      currentBranch={current} connected onProposeMerge={propose} />)
    expect(await screen.findByTestId('graph-node-struct@10')).toBeVisible()
    expect(screen.queryByTestId('graph-lane-main')).toBeNull()
    expect(screen.getAllByTestId('graph-lane-struct')).toHaveLength(1)
    expect(container.querySelector('[data-edge-from="struct@8"][data-edge-to="detail@9"]')).toBeInTheDocument()
    expect(container.querySelector('[data-edge-from="detail@9"][data-edge-to="struct@10"]')).toBeInTheDocument()
    expect(screen.getByTestId('graph-inspect-rebase')).toHaveTextContent('Update from Structure (-2 behind)')
    fireEvent.click(screen.getByRole('button', { name: 'Merge into Structure' }))
    expect(propose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('graph-node-struct@10'))
    expect(inspect()).toHaveTextContent('Merged from Detail Rev 9')
  })
})

describe('Tracing a merge across branch filters', () => {
  const ref = (id: string, state: BranchRef['state']): BranchRef => ({
    branchId: id, name: id, modelId: MODEL_ID + '~' + id, baseModelId: MODEL_ID,
    baseRevision: 5, createdBy: 'Pat', createdAt: now(), state,
  })
  const edit = (lineageId: string, revision: number) => ({
    lineageId, revision, actorName: 'Pat', actorKind: 'human' as const, committedAt: now(),
    commandType: 'set_parameters', summary: 'Edit ' + revision, elementCount: 1, changedIds: ['wall'], rebased: false,
  })
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const search = (value: string) => fireEvent.change(screen.getByLabelText('Search branches'), { target: { value } })

  it('reveals the precise source on demand, jumps in both directions and restores the filtered page', async () => {
    const requests: string[][] = []
    const channel: BranchChannel = {
      branchesAvailable: () => false, branch: () => null,
      request: async msg => {
        if (msg.type !== 'history_log') throw new Error(msg.type)
        const ids = (msg.lanes ?? []).map(l => l.branchId)
        requests.push(ids)
        return {
          type: 'history_log_result', requestId: 'r', mainHead: 5, mainCommits: [], hasOlder: false,
          branchCommits: {
            ...(ids.includes('Assembly') ? { Assembly: [{
              ...edit('Assembly', 6), commandType: 'merge_branch_part', mergedFromBranchId: 'Detail', mergedFromRevision: 11,
            }] } : {}),
            ...(ids.includes('Detail') ? { Detail: [edit('Detail', 11), edit('Detail', 12)] } : {}),
          },
        }
      },
    }
    const { container } = render(<BranchHistoryGraph model={initialModel()} connected channel={channel}
      branches={[ref('Assembly', 'open'), ref('Detail', 'merged'), ref('Old', 'closed')]}
      currentBranch={null} versions={[]} canEdit={false} onShowInModel={jest.fn()} />)
    search('assembly')
    fireEvent.click(await screen.findByTestId('graph-node-Assembly@6'))
    expect(container.querySelector('[data-edge-kind="merge"]')).toBeNull()
    expect(screen.getByTestId('graph-node-inspector')).toHaveTextContent('Merged from Detail Rev 11')
    click('Merges only')
    expect(screen.getByTestId('graph-node-main@5')).toBeVisible()
    expect(container.querySelector('[data-edge-kind="fork"][data-edge-from="main@5"][data-edge-to="Assembly@6"]')).toBeInTheDocument()
    click('Show connection')
    await screen.findByText('Back to results')
    expect(requests).toEqual([['Assembly'], ['Detail']])
    expect(screen.queryByTestId('graph-node-Detail@12')).toBeNull()
    expect(screen.getByTestId('graph-node-main@5')).toBeVisible()
    expect(container.querySelector('[data-edge-kind="fork"][data-edge-from="main@5"][data-edge-to="Assembly@6"]')).toBeInTheDocument()
    const edge = container.querySelector('[data-edge-kind="merge"]')
    expect(edge).toHaveAttribute('data-edge-from', 'Detail@11')
    expect(edge).toHaveAttribute('data-edge-to', 'Assembly@6')
    click('Go to source · r11')
    expect(screen.getByTestId('graph-node-Detail@11')).toHaveAttribute('aria-pressed', 'true')
    click('Merged into Assembly · r6')
    click('Back to results')
    expect(screen.getByLabelText('Search branches')).toHaveValue('assembly')
    expect(screen.getByTestId('graph-node-Assembly@6')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('graph-lane-Detail')).toBeNull()
    click('Merges only')
    search('detail')
    expect(screen.getByRole('status')).toHaveTextContent('No matching')
    click('Search all branches')
    expect(await screen.findByTestId('graph-node-Detail@12')).toHaveAttribute('aria-pressed', 'true')
    search('')
    click('Closed')
    expect(screen.getByTestId('graph-lane-Old')).toBeVisible()
    expect(screen.queryByTestId('graph-lane-Detail')).toBeNull()
    click('Merged')
    expect(screen.getByTestId('graph-lane-Detail')).toBeVisible()
    expect(screen.queryByTestId('graph-lane-Old')).toBeNull()
    await waitFor(() => expect(requests.at(-1)).toEqual(['Detail']))
  })

  it('selects the matching merge while keeping an unrelated Main tip visible for context', async () => {
    const channel: BranchChannel = {
      branchesAvailable: () => false, branch: () => null,
      request: async msg => {
        if (msg.type !== 'history_log') throw new Error(msg.type)
        return {
          type: 'history_log_result', requestId: 'r', mainHead: 7, hasOlder: false,
          mainCommits: [
            { ...edit('main', 6), commandType: 'merge_branch_part', mergedFromBranchId: 'Detail', mergedFromRevision: 6 },
            { ...edit('main', 7), commandType: 'merge_branch_part', mergedFromBranchId: 'Other', mergedFromRevision: 6 },
          ],
          branchCommits: { Detail: [edit('Detail', 6)] },
        }
      },
    }
    render(<BranchHistoryGraph model={initialModel()} connected channel={channel}
      branches={[ref('Detail', 'merged'), ref('Other', 'merged')]} currentBranch={null}
      versions={[]} canEdit={false} onShowInModel={jest.fn()} />)
    search('detail')
    click('Merged')
    await screen.findByTestId('graph-node-Detail@6')
    click('Merges only')
    expect(screen.getByTestId('graph-node-main@7')).toBeVisible()
    expect(screen.getByTestId('graph-node-main@6')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('graph-node-inspector')).toHaveTextContent('Merged from Detail Rev 6')
  })

  it('uses a fresh branch list after access is removed, even with stale parent props', async () => {
    const channel: BranchChannel = {
      branchesAvailable: () => true, branch: () => null,
      request: async msg => {
        if (msg.type === 'branch_list') return { type: 'branches', requestId: 'r', branches: [] }
        if (msg.type !== 'history_log') throw new Error(msg.type)
        return {
          type: 'history_log_result', requestId: 'r', mainHead: 6, hasOlder: false, branchCommits: {},
          mainCommits: [{ ...edit('main', 6), commandType: 'merge_branch_part', mergedFromBranchId: 'Private', mergedFromRevision: 81 }],
        }
      },
    }
    render(<BranchHistoryGraph model={initialModel()} connected channel={channel}
      branches={[ref('Private', 'merged')]} currentBranch={null} versions={[]} canEdit={false} onShowInModel={jest.fn()} />)
    fireEvent.click(await screen.findByTestId('graph-node-main@6'))
    expect(screen.getByTestId('graph-node-inspector')).not.toHaveTextContent(/Private|Rev 81/)
    expect(screen.queryByText('Show connection')).toBeNull()
    click('Merged')
    expect(screen.queryByTestId('graph-lane-Private')).toBeNull()
  })

  it('keeps a missing source disconnected until the exact revision is loaded', async () => {
    const channel: BranchChannel = {
      branchesAvailable: () => false, branch: () => null,
      request: async msg => {
        if (msg.type !== 'history_log') throw new Error(msg.type)
        const before = msg.lanes?.[0]?.before
        return {
          type: 'history_log_result', requestId: 'r', mainHead: 6, hasOlder: before === undefined,
          mainCommits: before ? [] : [{
            ...edit('main', 6), commandType: 'merge_branch_part', mergedFromBranchId: 'Detail', mergedFromRevision: 8,
          }],
          branchCommits: { Detail: [edit('Detail', before ? 8 : 9)] },
        }
      },
    }
    const { container } = render(<BranchHistoryGraph model={initialModel()} connected channel={channel}
      branches={[ref('Detail', 'open')]} currentBranch={null} versions={[]} canEdit={false} onShowInModel={jest.fn()} />)
    await screen.findByText('Source unavailable')
    expect(container.querySelector('[data-edge-kind="merge"]')).toBeNull()
    click('Merges only')
    click('Load older edits')
    await screen.findByText('Go to source · r8')
    expect(container.querySelector('[data-edge-kind="merge"]')).toHaveAttribute('data-edge-from', 'Detail@8')
    expect(screen.queryByTestId('graph-node-Detail@9')).toBeNull()
    expect(screen.queryByText('Source unavailable')).toBeNull()
    expect(container.querySelector('line[data-lineage="main"]')).toBeInTheDocument()
  })
})
