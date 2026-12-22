/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  MODEL_SETTINGS_DISCIPLINE,
  MODEL_SETTINGS_MERGE_ID,
  asElementId,
  asRevision,
  executeCommand,
  type ElementId,
  type ModelState,
  type ViewElement,
} from '@permitzip/bim-kernel'
import type { MergePreview } from '@permitzip/bim-sync'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import { SheetCodeChangeBanner } from '../src/editor/code-change/SheetCodeChangeBanner'
import { ScheduleErrorBoundary } from '../src/editor/schedules/ModelSchedulePane'
import { LayoutPrefsProviderFrom } from '../src/editor/layout/LayoutPrefsProvider'
import { ViewPropertiesPanel } from '../src/editor/views-sheets/ViewPropertiesPanel'
import { ViewsSheetsPanel } from '../src/editor/views-sheets/ViewsSheetsPanel'
import { BranchHistoryGraph } from '../src/editor/hub/BranchHistoryGraph'
import { ProposeMergeDialog } from '../src/editor/merge/ProposeMergeDialog'
import { proposalView } from '../src/contracts/bim/merge/model'
import { MergesWaiting } from '../src/editor/checklist/MergesWaiting'

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = jest.fn()
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = jest.fn()
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false
})

const BASE_MODEL: ModelState = {
  modelId: 'site-1~branch123',
  revision: asRevision(1),
  elements: {},
  connections: [],
  settings: DEFAULT_SETTINGS,
}

const SHEET = { id: 'sheet-1' as ElementId, number: 'P-101' }

function makePlanView(): ViewElement {
  return {
    id: asElementId('v-plan-1'),
    kind: 'view',
    name: 'Level 1 - Plumbing',
    viewType: 'floor_plan',
    version: 1,
    authoredRev: {},
    cropMin: { x: 0, y: 0 },
    cropMax: { x: 10000, y: 10000 },
    props: {
      level: 'Level 1',
      scale: 48,
      discipline: 'plumbing',
    },
  }
}

describe('branch approvals normalization, schedule pane resilience, and properties panel UX', () => {
  it('SheetCodeChangeBanner normalizes branch modelId site-1~branch123 to base modelId site-1', async () => {
    const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    // Use the editor port's JSON response shape. jsdom has no Fetch Response.
    const signoffs = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ modelId: 'site-1', records: [], dispositions: [], departed: [] }),
    }))
    const host = {
      ...local,
      data: {
        ...local.data,
        codeChange: {
          notices: jest.fn(),
          markRead: jest.fn(),
          signoffs,
          record: jest.fn(),
          override: jest.fn(),
        },
      },
    } as unknown as ReturnType<typeof createLocalEditorHost>

    render(
      <EditorHostProvider host={host}>
        <SheetCodeChangeBanner
          projectId="proj-1"
          modelId="site-1~branch123"
          model={BASE_MODEL}
          sheet={SHEET}
          viewerId="user-1"
          onRecheck={() => {}}
        />
      </EditorHostProvider>,
    )

    await waitFor(() =>
      expect(signoffs).toHaveBeenCalledWith({ projectId: 'proj-1', modelId: 'site-1' }, expect.anything()),
    )
    await waitFor(() => expect(screen.queryByTestId('code-change-banner-loading')).toBeNull())
    expect(screen.queryByTestId('code-change-banner-error')).toBeNull()
  })

  it('ScheduleErrorBoundary catches render errors in ModelSchedulePane instead of leaving a blank pane', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {})
    let shouldThrow = true
    const onRetry = jest.fn(() => {
      shouldThrow = false
    })

    function FlakyScheduleGrid() {
      if (shouldThrow) throw new Error('Bad unit on custom typeParam column')
      return <div data-testid="recovered-grid">Schedule loaded</div>
    }

    try {
      render(
        <ScheduleErrorBoundary resetKey="sched-1" onRetry={onRetry}>
          <FlakyScheduleGrid />
        </ScheduleErrorBoundary>,
      )

      const alert = screen.getByTestId('model-schedule-error')
      expect(alert).toBeInTheDocument()
      expect(alert).toHaveTextContent("This schedule couldn't be drawn")
      expect(alert).toHaveTextContent('Bad unit on custom typeParam column')

      fireEvent.click(screen.getByRole('button', { name: /retry/i }))
      expect(onRetry).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('recovered-grid')).toHaveTextContent('Schedule loaded')
    } finally {
      spy.mockRestore()
    }
  })

  it('ViewPropertiesPanel Collapse all / Expand all updates sections even after toggling an individual section, and clarifies Batt insulation', () => {
    const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const view = makePlanView()

    render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <LayoutPrefsProviderFrom port={undefined}>
            <ViewPropertiesPanel
              view={view}
              canEdit
              blockedReason=""
              submit={() => null}
              references={[]}
              display="drawing"
              onDisplay={() => {}}
              onRename={() => {}}
              elements={{ [view.id]: view }}
            />
          </LayoutPrefsProviderFrom>
        </TooltipProvider>
      </EditorHostProvider>,
    )

    // Drafting insulation label is clarified as drafted batt insulation only.
    expect(screen.getByLabelText('Batt insulation (drafted)')).toBeInTheDocument()
    expect(screen.getByText(/Graphic run insulation is under Visibility \/ Graphics/i)).toBeInTheDocument()

    // Manually collapse vp-crop and expand vp-visibility-graphics first.
    const cropSection = screen.getByTestId('panel-section-vp-crop')
    const vgSection = screen.getByTestId('panel-section-vp-visibility-graphics')
    const generalSection = screen.getByTestId('panel-section-vp-general')

    expect(cropSection).toHaveAttribute('data-collapsed', 'false')
    expect(vgSection).toHaveAttribute('data-collapsed', 'true')

    fireEvent.click(screen.getByTestId('panel-section-toggle-vp-crop'))
    fireEvent.click(screen.getByTestId('panel-section-toggle-vp-visibility-graphics'))

    expect(cropSection).toHaveAttribute('data-collapsed', 'true')
    expect(vgSection).toHaveAttribute('data-collapsed', 'false')

    // Collapse all must collapse every visible section, including vgSection that was just toggled open.
    const toggleAll = screen.getByTestId('vp-toggle-all-sections')
    expect(toggleAll).toHaveTextContent('Collapse all')
    fireEvent.click(toggleAll)

    expect(generalSection).toHaveAttribute('data-collapsed', 'true')
    expect(cropSection).toHaveAttribute('data-collapsed', 'true')
    expect(vgSection).toHaveAttribute('data-collapsed', 'true')
    expect(toggleAll).toHaveTextContent('Expand all')

    // Expand all must reopen every visible section, including cropSection that was previously toggled closed.
    fireEvent.click(toggleAll)

    expect(generalSection).toHaveAttribute('data-collapsed', 'false')
    expect(cropSection).toHaveAttribute('data-collapsed', 'false')
    expect(vgSection).toHaveAttribute('data-collapsed', 'false')
    expect(toggleAll).toHaveTextContent('Collapse all')
  })

  it('hides duplicate Approve button in MergesWaiting once the viewer has already approved their lead slot', async () => {
    const digest = 'a'.repeat(64)
    const pv = proposalView({
      proposal: {
        id: 'prop-1',
        branch_id: 'br-1',
        branch_name: 'HVAC routing',
        base_revision: 10,
        branch_head: 12,
        main_head: 10,
        parts: [{ discipline: 'mechanical', responsibilityIds: [], elementIds: ['el-1'], deltaDigest: digest }],
        conflicts: [],
        status: 'open',
        proposed_by: 'user-proposer',
        created_at: '2026-12-09T16:00:00Z',
      },
      approvals: [
        {
          proposal_id: 'prop-1',
          responsibility_id: null,
          approver_id: 'user-reviewer-a',
          decision: 'approved',
          note: null,
          branch_head: 12,
          delta_digest: digest,
          signoff_seq: 30,
          decided_at: '2026-12-09T16:10:00Z',
        },
      ],
      responsibilities: [],
      leads: [
        { ref: 'user-reviewer-a', label: 'Reviewer A' },
        { ref: 'user-reviewer-b', label: 'Reviewer B' },
      ],
      viewerId: 'user-reviewer-a',
      labelOf: (id) => (id === 'user-reviewer-a' ? 'Reviewer A' : id === 'user-reviewer-b' ? 'Reviewer B' : 'Proposer'),
    })
    expect(pv.parts[0]?.mine?.state).toBe('approved')

    const jsonRes = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response
    const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const host = {
      ...local,
      data: {
        ...local.data,
        responsibilities: {
          list: jest.fn(async () => jsonRes({ modelId: 'site-1', viewerId: 'user-reviewer-a', powers: { canName: true, canApprove: true, canPropose: true }, leads: [], deciders: [], canDecideRequests: false, candidates: [], firms: [], responsibilities: [] })),
          merges: jest.fn(async () => jsonRes({ modelId: 'site-1', viewerId: 'user-reviewer-a', powers: { canName: true, canApprove: true, canPropose: true }, proposals: [pv] })),
          accept: jest.fn(),
          take: jest.fn(),
          decideRequest: jest.fn(),
          decideMergePart: jest.fn(),
        },
      },
    } as unknown as ReturnType<typeof createLocalEditorHost>

    render(
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <MergesWaiting projectId="proj-1" />
        </TooltipProvider>
      </EditorHostProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('merge-approved-by-you')).toHaveTextContent('Approved by you')
    })
    expect(screen.queryByTestId('merge-approve')).toBeNull()
    expect(screen.getByTestId('merge-decline')).toBeInTheDocument()
  })

  test('ViewsSheetsPanel Collapse all / Expand all toggles Views and Sheets groups cleanly', () => {
    let model: ModelState = { modelId: 'site-1', revision: asRevision(0), settings: DEFAULT_SETTINGS, connections: [], elements: {} }
    for (const cmd of [
      { type: 'create_level' as const, levelId: 'lvl-1', name: 'Level 1', elevationMm: 0 },
      { type: 'create_view' as const, viewId: 'v-1', name: 'Level 1 — Floor Plan', viewType: 'floor_plan' as const, props: { level: 'lvl-1', scale: 48 } },
      { type: 'create_sheet' as const, sheetId: 's-1', number: 'M-101', name: 'Mechanical Plan' },
    ]) {
      const res = executeCommand(model, cmd)
      if (!res.ok) throw new Error(res.error.message)
      model = res.model
    }
    render(
      <TooltipProvider>
        <ViewsSheetsPanel
          model={model}
          canEdit
          blockedReason=""
          open={{ kind: 'model', mode: '3d' }}
          onOpen={jest.fn()}
          onRequest={jest.fn()}
        />
      </TooltipProvider>,
    )

    expect(screen.getByTestId('view-row-v-1')).toBeVisible()
    const btn = screen.getByTestId('views-sheets-collapse-all')
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-label', 'Expand all groups')
    expect(screen.queryByTestId('view-row-v-1')).toBeNull()
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-label', 'Collapse all groups')
    expect(screen.getByTestId('view-row-v-1')).toBeVisible()
  })

  test('BranchHistoryGraph renders solid merge curves, merge badges, and expandable collapsed micro-commit groups', async () => {
    const channel = {
      branchesAvailable: () => false,
      request: jest.fn(async () => ({
        type: 'history_log_result',
        requestId: 'req-1',
        mainHead: 205,
        mainCommits: [
          ...[201, 202, 203, 204].map((rev) => ({
            revision: rev,
            lineageId: 'main',
            actorName: 'Engineer A',
            actorKind: 'human',
            committedAt: `2026-12-09T16:4${rev - 200}:00.000Z`,
            summary: 'Delete drawing item (1 record)',
            commandType: 'delete_drawing_item',
            elementCount: 1,
            changedIds: [`item-${rev}`],
            rebased: false,
          })),
          {
            revision: 205,
            lineageId: 'main',
            actorName: 'Lead Reviewer',
            actorKind: 'human',
            committedAt: '2026-12-09T16:47:00.000Z',
            summary: 'Merge Sheet Cleanup: Mechanical (1 record)',
            commandType: 'merge_branch_part',
            elementCount: 1,
            changedIds: ['note-1'],
            rebased: false,
            mergedFromBranchId: 'br-sheets',
            mergedDiscipline: 'mechanical',
          },
        ],
        branchCommits: {
          'br-sheets': [
            {
              revision: 201,
              lineageId: 'br-sheets',
              actorName: 'Engineer A',
              actorKind: 'human',
              committedAt: '2026-12-09T16:45:00.000Z',
              summary: 'Cleaned title notes',
              commandType: 'edit_text_note',
              elementCount: 2,
              changedIds: ['n-1', 'n-2'],
              rebased: false,
            },
          ],
        },
      })),
    } as unknown as Parameters<typeof BranchHistoryGraph>[0]['channel']

    const { container } = render(
      <BranchHistoryGraph
        model={{ modelId: 'site-1', revision: asRevision(205), settings: DEFAULT_SETTINGS, elements: {}, connections: [] }}
        channel={channel}
        connected
        branches={[
          {
            branchId: 'br-sheets',
            modelId: 'site-1~br-sheets',
            baseModelId: 'site-1',
            baseRevision: 200,
            name: 'Sheet Cleanup',
            createdBy: 'Engineer A',
            createdAt: '2026-12-09T16:40:00.000Z',
            state: 'merged',
          },
        ]}
        currentBranch={null}
        versions={[]}
        canEdit
        onShowInModel={jest.fn()}
      />,
    )

    await waitFor(() => {
      expect(screen.getByTestId('graph-merge-badge-main@205')).toHaveTextContent('Merged Sheet Cleanup')
    })
    // Main retains its merge label while the merged branch is hidden by default.
    expect(screen.queryByTestId('graph-lane-br-sheets')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(screen.getByTestId('graph-lane-br-sheets')).toHaveTextContent('Merged')
    expect(container.querySelector('path[data-edge-kind="merge"]')).not.toBeNull()
    const groupRow = screen.getByTestId('graph-group-group:main:202-204')
    expect(groupRow).toHaveTextContent('Delete drawing item ×3')
    fireEvent.click(groupRow)
    expect(screen.getByTestId('graph-node-main@202')).toBeInTheDocument()
  })

  test('#828 & #848 ProposeMergeDialog displays settings-only parts without take-responsibility and renders multi-discipline SCC landings sharing one revision without duplicate keys', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const local = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
    const jsonOk = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response
    const merges = jest.fn(async () =>
      jsonOk({
        modelId: 'site-1',
        powers: { canName: false, canApprove: true, canPropose: true },
        viewerId: 'user-1',
        proposals: [
          {
            id: 'prop-1',
            branchId: 'br-1',
            branchName: 'Units & SCC',
            baseRevision: 10,
            branchHead: 11,
            mainHead: 10,
            proposedBy: 'user-1',
            proposedByLabel: 'User 1',
            createdAt: '2026-12-01T00:00:00Z',
            status: 'open',
            parts: [
              {
                discipline: MODEL_SETTINGS_DISCIPLINE,
                responsibilityIds: [],
                elementIds: [MODEL_SETTINGS_MERGE_ID],
                deltaDigest: 'a'.repeat(64),
                lastChangedRevision: 11,
                uncovered: true,
                elementCount: 1,
                waiting: null,
                approvers: [],
              },
            ],
            conflicts: [],
          },
        ],
      }),
    )
    const recordLanded = jest.fn(async () => jsonOk({ id: 'prop-1', status: 'merged' }))
    const host = {
      ...local,
      data: {
        ...local.data,
        responsibilities: {
          ...local.data.responsibilities,
          merges,
          recordLanded,
        },
      },
    } as unknown as ReturnType<typeof createLocalEditorHost>

    const preview: MergePreview = {
      branchId: 'br-1',
      branchName: 'Units & SCC',
      baseRevision: 10,
      branchHead: 11,
      mainHead: 10,
      parts: [
        {
          discipline: MODEL_SETTINGS_DISCIPLINE,
          responsibilityIds: [],
          elementIds: [MODEL_SETTINGS_MERGE_ID],
          deltaDigest: 'a'.repeat(64),
          lastChangedRevision: 11,
          approvers: [],
        },
      ],
      conflicts: [],
      alreadyOnMain: 0,
      settingsChange: { changedKeys: ['unitSystem', 'strictProvenance'] },
    }

    const requestApply = jest.fn(async () => ({
      allLanded: true,
      waiting: [],
      landed: [
        { discipline: 'mechanical', revision: 12, elementIds: [asElementId('sd-1')], deltaDigest: 'b'.repeat(64) },
        { discipline: 'plumbing', revision: 12, elementIds: [asElementId('sd-2')], deltaDigest: 'c'.repeat(64) },
      ],
    }))

    try {
      render(
        <EditorHostProvider host={host}>
          <ProposeMergeDialog
            open
            onOpenChange={jest.fn()}
            projectId="proj-1"
            branchId="br-1"
            blockedReason={null}
            requestPreview={async () => preview}
            requestApply={requestApply}
          />
        </EditorHostProvider>,
      )

      await waitFor(() => {
        expect(screen.getByText('2 settings (unitSystem, strictProvenance)')).toBeInTheDocument()
      })
      // Model settings are project-lead governed; never offer "Take responsibility for this".
      expect(screen.queryByTestId('propose-merge-take')).toBeNull()

      fireEvent.click(screen.getByTestId('propose-merge-merge'))
      await waitFor(() => {
        expect(screen.getByTestId('propose-merge-result')).toBeInTheDocument()
      })
      expect(screen.getByText(/Mechanical landed as version 12\./)).toBeInTheDocument()
      expect(screen.getByText(/Plumbing landed as version 12\./)).toBeInTheDocument()
      expect(errorSpy.mock.calls.some((call) => String(call[0] ?? '').includes('same key'))).toBe(false)
    } finally {
      errorSpy.mockRestore()
    }
  })
})
