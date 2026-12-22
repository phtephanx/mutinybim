// @mutinybim-bare-kernel
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  asElementId,
  type BimElement,
  type Command,
  type ModelState,
  type Revision,
  type ViewElement,
} from '@permitzip/bim-kernel'
import { DEFAULT_LINT_CONFIG } from '@permitzip/bim-lint'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import { GovernanceImpactBanner } from '../src/editor/checklist/GovernanceImpactBanner'
import { MergesWaiting } from '../src/editor/checklist/MergesWaiting'
import { ProvenanceStorybook } from '../src/editor/checklist/ProvenanceStorybook'
import { CoordinationPane } from '../src/editor/coordination/CoordinationPane'
import { LintRulesPanel } from '../src/editor/coordination/LintRulesPanel'
import { ViewsSheetsPanel } from '../src/editor/views-sheets/ViewsSheetsPanel'

const eid = (s: string) => asElementId(s)

function modelWithDetails(): ModelState {
  const docPartition = { level: 'project', zone: 'documents', discipline: 'general' as const }
  const level: BimElement = {
    id: eid('lvl-1'),
    kind: 'level',
    version: 1,
    authoredRev: { elevationMm: 1 },
    name: 'Level 1',
    elevationMm: 0,
  }
  const staleDetail: ViewElement = {
    id: eid('det-stale'),
    kind: 'view',
    version: 1,
    authoredRev: {},
    partition: docPartition,
    name: 'Mounting Detail (Stale)',
    viewType: 'detail',
    cropMin: { x: 0, y: 0 },
    cropMax: { x: 3000, y: 3000 },
    props: { linkedElementIds: [eid('missing-eq')] },
  }
  const freshDetail: ViewElement = {
    id: eid('det-fresh'),
    kind: 'view',
    version: 1,
    authoredRev: {},
    partition: docPartition,
    name: 'Mounting Detail (Current)',
    viewType: 'detail',
    cropMin: { x: 0, y: 0 },
    cropMax: { x: 3000, y: 3000 },
    props: { linkedElementIds: [eid('lvl-1')], lastReviewedRevision: 2 },
  }
  return {
    modelId: 'ws6-ui-test',
    revision: 2 as Revision,
    elements: {
      'lvl-1': level,
      'det-stale': staleDetail,
      'det-fresh': freshDetail,
    },
    connections: [],
    settings: DEFAULT_SETTINGS,
  }
}

describe('WS-6 Governance UI', () => {
  it('GovernanceImpactBanner renders self_clashes, decision_impacts with 1-click supersede, and detail_impacts', async () => {
    const onSupersede = jest.fn()
    const onOpenView = jest.fn()
    const onSelect = jest.fn()

    render(
      <GovernanceImpactBanner
        impacts={{
          self_clashes: [{ id: 'sc-1', message: 'Run A crosses Run B by 2 in.', elementIds: ['seg-a', 'seg-b'] }],
          decision_impacts: [
            {
              id: 'det-basis-1',
              kind: 'determination',
              subjectId: 'eq-1',
              key: 'sizing_basis',
              title: 'Approved equipment sizing basis',
              publicNote: 'Signed off at DD milestone',
              superseded: false,
            },
          ],
          detail_impacts: [
            {
              viewId: 'det-stale',
              viewName: 'Mounting Detail (Stale)',
              notice: 'Detail "Mounting Detail (Stale)" may be stale: linked element eq-1 changed.',
            },
          ],
        }}
        onSupersedeDecision={onSupersede}
        onOpenView={onOpenView}
        onSelectElements={onSelect}
      />,
    )

    expect(screen.getByTestId('governance-self-clashes')).toBeInTheDocument()
    expect(screen.getByTestId('governance-self-clashes-count')).toHaveTextContent('1 self-clash')
    expect(screen.getByText(/Run A crosses Run B/)).toBeInTheDocument()

    expect(screen.getByTestId('governance-decision-impacts')).toBeInTheDocument()
    expect(screen.getByText('Approved equipment sizing basis')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('governance-supersede-decision'))
    await waitFor(() => {
      expect(onSupersede).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('governance-decision-superseded-det-basis-1')).toHaveTextContent('Superseded')
    })

    expect(screen.getByTestId('governance-detail-impacts')).toBeInTheDocument()
    expect(screen.getByText('Linked detail may be stale')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('governance-open-detail-det-stale'))
    expect(onOpenView).toHaveBeenCalledWith('det-stale')
  })

  it('MergesWaiting renders GovernanceImpactBanner for standalone/BYO-AI pending governance impacts', async () => {
    const host = createLocalEditorHost({ authorityUrl: 'http://localhost:3100', token: 'test-token' })
    const okJson = (data: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => data })
    const answer = { modelId: 'proj-1', viewerId: 'u', powers: { canName: false, canApprove: true, canPropose: true } }
    const customHost = {
      ...host,
      data: {
        ...host.data,
        responsibilities: {
          list: () => okJson({ ...answer, responsibilities: [], deciders: [], leads: [], candidates: [], firms: [], canDecideRequests: false }),
          merges: () => okJson({ ...answer, proposals: [] }),
          name: () => okJson({}),
          remove: () => okJson({}),
          accept: () => okJson({}),
          take: () => okJson({}),
          decideRequest: () => okJson({}),
          decideMergePart: () => okJson({}),
        },
      },
    }

    render(
      <EditorHostProvider host={customHost as never}>
        <MergesWaiting
          projectId="proj-1"
          model={modelWithDetails()}
          pendingGovernanceImpacts={{
            self_clashes: [{ message: 'Branch run crosses main run.' }],
            decision_impacts: [
              { id: 'det-1', subjectId: 'eq-1', key: 'basis', title: 'Prior basis decision', superseded: false },
            ],
            detail_impacts: [
              { viewId: 'det-stale', viewName: 'Mounting Detail', notice: 'Linked element changed.' },
            ],
          }}
        />
      </EditorHostProvider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('governance-impact-banner')).toBeInTheDocument()
    })
    expect(screen.getByTestId('governance-self-clashes')).toBeInTheDocument()
    expect(screen.getByTestId('governance-decision-impacts')).toBeInTheDocument()
    expect(screen.getByTestId('governance-detail-impacts')).toBeInTheDocument()
  })

  it('ViewsSheetsPanel displays a Stale badge only on detail views flagged by linked-detail-stale', () => {
    render(
      <TooltipProvider>
        <ViewsSheetsPanel
          model={modelWithDetails()}
          canEdit={true}
          blockedReason=""
          open={{ kind: 'model', mode: '3d' }}
          onOpen={() => {}}
          onRequest={() => {}}
        />
      </TooltipProvider>,
    )

    expect(screen.getByTestId('view-stale-badge-det-stale')).toHaveTextContent('Stale')
    expect(screen.queryByTestId('view-stale-badge-det-fresh')).not.toBeInTheDocument()
  })

  it('LintRulesPanel lists active rules with Kernel/Add-on source, severity, overrides, and Strict Provenance toggle', () => {
    const onConfigChange = jest.fn()
    const submitted: Command[] = []
    const submit = (cmd: Command) => {
      submitted.push(cmd)
      return null
    }

    render(
      <LintRulesPanel
        config={{
          ...DEFAULT_LINT_CONFIG,
          disabled_rules: ['view-shows-nothing'],
          rule_overrides: {
            'equipment-requirements-drift': { params: { numericRelativeTolerance: 0.05 } },
          },
        }}
        onConfigChange={onConfigChange}
        model={modelWithDetails()}
        submit={submit}
      />,
    )

    expect(screen.getByTestId('lint-rules-panel')).toBeInTheDocument()
    expect(screen.getByTestId('lint-rule-row-linked-detail-stale')).toHaveAttribute('data-source', 'kernel')
    expect(screen.getByTestId('lint-rule-row-equipment-requirements-drift')).toHaveAttribute('data-source', 'kernel')
    expect(screen.getByTestId('lint-rule-params-equipment-requirements-drift')).toHaveTextContent('numericRelativeTolerance=0.05')
    expect(screen.getByTestId('lint-rule-override-view-shows-nothing')).toHaveTextContent('Disabled')

    // Toggle strict provenance enforcement -> submits set_strict_provenance command
    expect(screen.getByTestId('strict-provenance-status')).toHaveTextContent('Off')
    fireEvent.click(screen.getByTestId('strict-provenance-toggle'))
    expect(screen.getByTestId('strict-provenance-status')).toHaveTextContent('On')
    expect(submitted).toEqual([{ type: 'set_strict_provenance', enabled: true }])

    // Toggle a rule off -> updates disabled_rules via onConfigChange
    fireEvent.click(screen.getByTestId('lint-rule-switch-linked-detail-stale'))
    expect(onConfigChange).toHaveBeenCalledWith(
      expect.objectContaining({
        disabled_rules: expect.arrayContaining(['view-shows-nothing', 'linked-detail-stale']),
      }),
    )
  })

  it('LintRulesPanel highlights strict provenance enforcement when enabled on the model', () => {
    const strictModel: ModelState = {
      ...modelWithDetails(),
      settings: { ...DEFAULT_SETTINGS, strictProvenance: true },
    }
    render(
      <LintRulesPanel
        config={DEFAULT_LINT_CONFIG}
        onConfigChange={() => {}}
        model={strictModel}
      />,
    )

    expect(screen.getByTestId('strict-provenance-row')).toHaveAttribute('data-strict-active', 'true')
    expect(screen.getByTestId('strict-provenance-status')).toHaveTextContent('On')
    expect(screen.getByText(/Active: edits to elements or systems governed/i)).toBeInTheDocument()
  })

  it('ProvenanceStorybook displays chronological decisions, Public vs Private (internal) badges, superseded history, and clickable targets', () => {
    const onSelect = jest.fn()
    const base = modelWithDetails()
    const detOld: BimElement = {
      id: eid('det-gas-v1'),
      kind: 'determination',
      version: 1,
      authoredRev: {},
      partition: { level: 'project', zone: 'general', discipline: 'general' },
      determination: {
        subject: { kind: 'element', id: 'lvl-1' },
        key: 'gas_pressure_architecture',
        value: '7 in. w.c. single-stage',
        inputs: [],
        reasoning: 'Initial concept',
        publicNote: 'Initial single-stage gas concept.',
        decidedBy: 'MutinyBIM Plumbing Agent',
        decidedAt: '2026-11-26T11:05:00Z',
        confidence: 'medium',
        status: 'superseded',
      },
    }
    const detNew: BimElement = {
      id: eid('det-gas-v2'),
      kind: 'determination',
      version: 1,
      authoredRev: {},
      partition: { level: 'project', zone: 'general', discipline: 'general' },
      determination: {
        subject: { kind: 'element', id: 'lvl-1' },
        key: 'gas_pressure_architecture',
        value: '2 PSI Main -> 7 in. w.c. GR-1',
        inputs: [],
        reasoning: 'Hybrid 2 psi architecture',
        publicNote: 'Hybrid 2 psi gas distribution per IFGC 402.4.',
        privateNote: 'Internal QA: Utility confirmed 25 psig street main.',
        decidedBy: 'K. Engineer, PE',
        decidedAt: '2026-11-27T09:10:00Z',
        confidence: 'high',
        status: 'recorded',
        supersedes: 'det-gas-v1',
      },
    }
    const model: ModelState = {
      ...base,
      settings: { ...DEFAULT_SETTINGS, strictProvenance: true },
      elements: { ...base.elements, 'det-gas-v1': detOld, 'det-gas-v2': detNew },
    }

    render(<ProvenanceStorybook model={model} onSelect={onSelect} />)

    expect(screen.getByTestId('provenance-storybook')).toBeInTheDocument()
    expect(screen.getByTestId('storybook-strict-badge')).toHaveTextContent('Strict provenance active')
    expect(screen.getByTestId('storybook-status-det-gas-v2')).toHaveTextContent('Active')
    expect(screen.getByTestId('storybook-status-det-gas-v1')).toHaveTextContent('Superseded')
    expect(screen.getByTestId('storybook-supersedes-det-gas-v2')).toHaveTextContent('det-gas-v1')
    expect(screen.getByTestId('storybook-superseded-by-det-gas-v1')).toHaveTextContent('det-gas-v2')
    expect(screen.getByTestId('storybook-public-note-det-gas-v2')).toHaveTextContent('Public')
    expect(screen.getByTestId('storybook-public-note-det-gas-v2')).toHaveTextContent('IFGC 402.4')
    expect(screen.getByTestId('storybook-private-note-det-gas-v2')).toHaveTextContent('Private (internal)')
    expect(screen.getByTestId('storybook-private-note-det-gas-v2')).toHaveTextContent('25 psig street main')

    // Target element link triggers selection
    fireEvent.click(screen.getByTestId('storybook-target-det-gas-v2-lvl-1'))
    expect(onSelect).toHaveBeenCalledWith(['lvl-1'])

    // Filtering to Private hides entries without privateNote
    fireEvent.click(screen.getByTestId('storybook-filter-private'))
    expect(screen.getByTestId('storybook-entry-det-gas-v2')).toBeInTheDocument()
    expect(screen.queryByTestId('storybook-entry-det-gas-v1')).not.toBeInTheDocument()
  })

  it('CoordinationPane exposes Storybook tab alongside Rules and displays Strict provenance header badge', async () => {
    const host = createLocalEditorHost({ authorityUrl: 'http://localhost:3100', token: 'test-token' })
    const okJson = (data: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => data })
    const customHost = {
      ...host,
      data: {
        ...host.data,
        coordination: {
          read: () => okJson({ settings: DEFAULT_LINT_CONFIG, acceptances: [] }),
          saveSettings: () => okJson({}),
          accept: () => okJson({}),
          retract: () => okJson({}),
        },
      },
    }
    const base = modelWithDetails()
    const det: BimElement = {
      id: eid('det-rpz'),
      kind: 'determination',
      version: 1,
      authoredRev: {},
      partition: { level: 'project', zone: 'general', discipline: 'general' },
      determination: {
        subject: { kind: 'element', id: 'lvl-1' },
        key: 'backflow_protection',
        value: 'ASSE 1013 RPZ',
        inputs: [],
        reasoning: 'IPC 608.15.2',
        publicNote: 'High-hazard protection.',
        privateNote: 'Internal check: verify test cock tag.',
        decidedBy: 'MutinyBIM Plumbing Agent',
        decidedAt: '2026-11-26T14:15:00Z',
        confidence: 'high',
        status: 'recorded',
      },
    }
    const strictModel: ModelState = {
      ...base,
      settings: { ...DEFAULT_SETTINGS, strictProvenance: true },
      elements: { ...base.elements, 'det-rpz': det },
    }

    render(
      <EditorHostProvider host={customHost as never}>
        <CoordinationPane
          projectId="proj-1"
          modelId="ws6-ui-test"
          model={strictModel}
          acceptBlocked={null}
          onSelect={() => {}}
          onClose={() => {}}
          needs={{ node: <div>Needs body</div>, count: 1 }}
        />
      </EditorHostProvider>,
    )

    expect(screen.getByTestId('coordination-strict-provenance-badge')).toHaveTextContent('Strict provenance')
    fireEvent.click(screen.getByTestId('checklist-filter-storybook'))
    expect(screen.getByTestId('provenance-storybook')).toBeInTheDocument()
    expect(screen.getByTestId('storybook-entry-det-rpz')).toBeInTheDocument()
  })
})
