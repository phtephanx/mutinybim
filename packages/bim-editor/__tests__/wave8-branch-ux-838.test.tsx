/**
 * @jest-environment jsdom
 *
 * Wave 8 (#838.3): Rename remaining "Rebase" UI strings to "Update from Main"
 * and surface "Update from Main" + "Propose merge" cleanly side-by-side.
 */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  asRevision,
  DEFAULT_SETTINGS,
  type BranchRef,
  type ModelDiffSummary,
  type ModelState,
} from '@permitzip/bim-kernel'
import { Button } from '@permitzip/bim-ui'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import { BranchBanner } from '../src/editor/branches/BranchBanner'
import { BranchHeader } from '../src/editor/branches/BranchHeader'
import type { BranchChannel } from '../src/editor/branches/useBranches'
import { BranchHistoryGraph } from '../src/editor/hub/BranchHistoryGraph'
import {
  AgentProposalQueueDrawer,
  type QueuedAgentProposal,
  type UseAgentProposalQueueResult,
} from '../src/editor/proposals/AgentProposalQueue'

const BASE_MODEL_ID = 'wave8-branch-ux-838'

const OPEN_BRANCH: BranchRef = {
  branchId: 'br-duct-opt',
  modelId: `${BASE_MODEL_ID}~br-duct-opt`,
  baseModelId: BASE_MODEL_ID,
  name: 'Duct Option B',
  state: 'open',
  baseRevision: 10,
  createdBy: 'Engineer',
  createdAt: '2026-12-14T10:00:00.000Z',
}

function makeModel(modelId = OPEN_BRANCH.modelId, revision = 12): ModelState {
  return {
    modelId,
    revision: asRevision(revision),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  }
}

function emptyDiff(): ModelDiffSummary {
  return {
    added: [],
    modified: [],
    removed: [],
    counts: { added: 0, modified: 0, removed: 0, total: 0 },
    changedIds: [],
  }
}

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

describe('Wave 8 (#838.3): "Update from Main" terminology & clear Propose merge UX', () => {
  it('BranchHistoryGraph shows "Update from Main" and zero user-facing "Rebase" labels', async () => {
    const channel: BranchChannel = {
      branchesAvailable: () => true,
      branch: () => OPEN_BRANCH,
      request: async (msg) => {
        if (msg.type === 'branch_list') {
          return { type: 'branches', requestId: 'r', branches: [OPEN_BRANCH] }
        }
        return {
          type: 'history_log_result',
          requestId: 'r',
          mainHead: 14,
          mainCommits: [
            {
              revision: 14,
              lineageId: 'main',
              actorName: 'Lead',
              actorKind: 'human',
              committedAt: '2026-12-14T11:00:00.000Z',
              summary: 'Main update',
              commandType: 'batch_edits',
              elementCount: 1,
              changedIds: ['w-1'],
              rebased: false,
            },
          ],
          branchCommits: {
            [OPEN_BRANCH.branchId]: [
              {
                revision: 11,
                lineageId: OPEN_BRANCH.branchId,
                actorName: 'Engineer',
                actorKind: 'human',
                committedAt: '2026-12-14T10:30:00.000Z',
                summary: 'Updated branch commit',
                commandType: 'batch_edits',
                elementCount: 1,
                changedIds: ['w-2'],
                rebased: true,
              },
            ],
          },
        }
      },
    }

    const { container } = render(
      <BranchHistoryGraph
        model={makeModel()}
        channel={channel}
        connected={true}
        branches={[OPEN_BRANCH]}
        currentBranch={OPEN_BRANCH}
        versions={[]}
        canEdit={true}
        onProposeMerge={jest.fn()}
        onShowInModel={jest.fn()}
      />,
    )

    await waitFor(() => {
      expect(screen.getByTestId('graph-inspect-rebase')).toBeInTheDocument()
    })

    expect(screen.getByTestId('graph-inspect-rebase')).toHaveTextContent('Update from Main (-4 behind)')
    expect(screen.getByTestId(`graph-rebased-badge-${OPEN_BRANCH.branchId}@11`)).toHaveTextContent('updated')
    expect(container.textContent).not.toMatch(/\brebas(e|ed|ing)\b/i)
  })

  it('AgentProposalQueueDrawer uses "Updated from Main", "Update conflict", and "Update onto Rev" with zero "Rebase" labels', () => {
    const rebasedProposal: QueuedAgentProposal = {
      id: 'prop-updated',
      title: 'Resize supply trunk',
      summary: 'Updates main supply trunk sizing.',
      agent: 'Design Assistant',
      modelId: BASE_MODEL_ID,
      baseRevision: 10,
      currentRevision: 14,
      stale: false,
      rebaseStatus: 'rebased',
      diffBasis: 'head',
      createdAt: '2026-12-14T10:00:00.000Z',
      status: 'pending',
      stepCount: 1,
      diff: emptyDiff(),
      beforeElements: {},
      afterElements: {},
    }

    const conflictProposal: QueuedAgentProposal = {
      id: 'prop-conflict', reviewVersion: 'test-review',
      title: 'Move diffuser layout',
      summary: 'Adjusts diffuser positions.',
      agent: 'Design Assistant',
      modelId: BASE_MODEL_ID,
      baseRevision: 10,
      currentRevision: 14,
      stale: true,
      rebaseStatus: 'conflict',
      diffBasis: 'base',
      canAutoRebaseWithOverrides: true,
      blockingDeterminationIds: ['det-1'],
      conflicts: [
        {
          stepIndex: 0,
          commandType: 'move_element',
          code: 'conflict',
          message: 'Element modified on Main.',
          elementIds: ['el-1'],
          blockingDeterminationIds: ['det-1'],
          canResolveWithOverride: true,
          fieldConflicts: [],
        },
      ],
      createdAt: '2026-12-14T10:05:00.000Z',
      status: 'pending',
      stepCount: 1,
      diff: emptyDiff(),
      beforeElements: {},
      afterElements: {},
    }

    const queue: UseAgentProposalQueueResult = {
      available: true,
      proposals: [rebasedProposal, conflictProposal],
      pendingCount: 2,
      loading: false,
      error: null,
      refresh: jest.fn(async () => {}),
      isCurrent: () => true,
    }

    const { container } = render(
      <AgentProposalQueueDrawer
        queue={queue}
        model={makeModel(BASE_MODEL_ID, 14)}
        viewer={null}
        selectedIds={[]}
        open={true}
        onOpenChange={jest.fn()}
        onShowInModel={jest.fn()}
      />,
    )

    // First proposal (rebasedStatus === 'rebased')
    expect(screen.getByTestId('proposal-rebased-badge')).toHaveTextContent('Updated from Main → Rev 14')
    expect(container.textContent).not.toMatch(/\brebas(e|ed|ing)\b/i)

    // Switch to second proposal (rebaseStatus === 'conflict')
    fireEvent.click(screen.getByTestId('proposal-item-prop-conflict'))
    expect(screen.getByTestId('proposal-rebase-conflict-badge')).toHaveTextContent('Update conflict · Rev 10 → 14')
    expect(screen.getByTestId('proposal-conflict-box')).toHaveTextContent('Update conflict onto Rev 14')
    expect(screen.getByTestId('proposal-rebase')).toHaveTextContent('Update onto Rev 14 & acknowledge')
    expect(container.textContent).not.toMatch(/\brebas(e|ed|ing)\b/i)
  })

  it('BranchBanner and BranchHeader surface "Update from Main" and "Propose merge" side-by-side without overflow hiding', () => {
    const onUpdateFromMain = jest.fn()
    const onProposeMerge = jest.fn()
    const onBackToMain = jest.fn()

    const { container: bannerContainer } = render(
      <BranchBanner
        branch={OPEN_BRANCH}
        onBackToMain={onBackToMain}
        onUpdateFromMain={onUpdateFromMain}
        onProposeMerge={onProposeMerge}
      />,
    )

    const bannerActions = screen.getByTestId('branch-banner-actions')
    const updateBtn = screen.getByTestId('branch-update-from-main')
    const proposeBtn = screen.getByTestId('branch-propose-merge')

    expect(bannerActions).toContainElement(updateBtn)
    expect(bannerActions).toContainElement(proposeBtn)
    expect(updateBtn).toHaveTextContent('Update from Main')
    expect(proposeBtn).toHaveTextContent('Propose merge')
    expect(bannerContainer.textContent).not.toMatch(/\brebas(e|ed|ing)\b/i)

    fireEvent.click(updateBtn)
    fireEvent.click(proposeBtn)
    expect(onUpdateFromMain).toHaveBeenCalledTimes(1)
    expect(onProposeMerge).toHaveBeenCalledTimes(1)

    // Also verify BranchHeader surfaces trailing "Propose merge" inside BranchBanner (not an overflow-x-auto header strip).
    const channel: BranchChannel = {
      branchesAvailable: () => true,
      branch: () => OPEN_BRANCH,
      request: async (msg) => {
        if (msg.type === 'branch_list') return { type: 'branches', requestId: 'r', branches: [OPEN_BRANCH] }
        return { type: 'branches', requestId: 'r', branches: [OPEN_BRANCH] }
      },
    }
    const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const { container: headerContainer } = render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <BranchHeader
            channel={channel}
            connected={true}
            canEdit={true}
            revision={12}
            versions={[]}
            trailing={
              <Button size="sm" onClick={onProposeMerge} data-testid="propose-merge-open">
                Propose merge to Main
              </Button>
            }
          />
        </TooltipProvider>
      </EditorHostProvider>,
    )

    const headerBannerActions = headerContainer.querySelector('[data-testid="branch-banner-actions"]')
    const headerProposeBtn = headerContainer.querySelector('[data-testid="propose-merge-open"]')
    const headerUpdateBtn = headerContainer.querySelector('[data-testid="branch-update-from-main"]')
    expect(headerBannerActions).not.toBeNull()
    expect(headerBannerActions).toContainElement(headerUpdateBtn as HTMLElement)
    expect(headerBannerActions).toContainElement(headerProposeBtn as HTMLElement)
    expect(headerContainer.textContent).not.toMatch(/\brebas(e|ed|ing)\b/i)
  })
})
