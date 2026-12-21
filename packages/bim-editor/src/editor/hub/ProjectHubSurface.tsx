'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Focus,
  GitBranch,
  Globe,
  GripVertical,
  Kanban,
  Layers3,
  Lock,
  ShieldCheck,
  Sparkles,
  Table2,
  Unlock,
} from 'lucide-react'
import {
  constructionStages,
  currentCodesFor,
  divergencesIn,
  elementsOfKind,
  organizationOf,
  sheetsByNumber,
  sheetsShowingElements,
  stageMembersOf,
  submittalsIn,
  type BranchRef,
  type ModelState,
  type Question,
  type SavedVersion,
} from '@permitzip/bim-kernel'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { PriceWith } from '../schedules/PriceWith'
import { newId, type ProjectHubSection, type SubmitCommand } from '../views-sheets/types'
import { InteractiveGantt } from './InteractiveGantt'
import { UnifiedStorybookBoard } from './UnifiedStorybookBoard'
import { ChangeOrdersHubSection, type HubChangeOrderRow } from './ChangeOrdersHubSection'
import { CodesGovernanceHubSection } from './CodesGovernanceHubSection'
import { BranchHistoryGraph } from './BranchHistoryGraph'
import { PullRequestDesk, type PullRequestActions } from '../pull-requests/PullRequestDesk'
import type { BranchChannel } from '../branches/useBranches'

export type HubDialogRequest =
  | 'phases'
  | 'filters'
  | 'groups'
  | 'codes'
  | 'versions'
  | 'responsibilities'
  | 'change_orders'
  | 'coordination'

interface Props extends PullRequestActions {
  readonly projectId: string
  readonly projectName: string
  readonly model: ModelState | null
  readonly section: ProjectHubSection
  readonly onSectionChange: (section: ProjectHubSection) => void
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly submit: SubmitCommand
  readonly selectedIds: readonly string[]
  readonly focusRecordId?: string | null
  readonly onShowInModel: (ids: readonly string[], label?: string, pullId?: string) => void
  readonly onOpenSheet: (sheetId: string, pullId?: string) => void
  readonly onOpenView: (viewId: string) => void
  readonly onOpenDialog: (dialog: HubDialogRequest) => void
  /** Live branch/version/history graph wiring for `Versions & Groups`. */
  readonly branchChannel?: BranchChannel | null
  readonly connected?: boolean
  readonly branches?: readonly BranchRef[]
  readonly currentBranch?: BranchRef | null
  readonly versions?: readonly SavedVersion[]
  readonly onSaveVersion?: (name: string) => Promise<void>
  readonly onOpenBranch?: (branch: BranchRef | null) => void
  readonly onCompareBranch?: (branchId: string) => void
  readonly onProposeMerge?: () => void
  readonly onCreateBranchFrom?: (revision: number, versionName?: string) => void
}

interface SubmittalRecord {
  readonly id: string
  readonly title: string
  readonly revision?: string
  readonly itemCount: number
  readonly elementIds: readonly string[]
  readonly requirementRefs: readonly string[]
  readonly state?: string
  readonly notes?: string
}

interface DivergenceRecord {
  readonly id: string
  readonly approvedLabel: string
  readonly submittalId?: string
  readonly notes: string
  readonly responsibleParty?: string
  readonly responsibilityNote?: string
  readonly elementIds: readonly string[]
}

interface LocalResponsibilityRow {
  readonly id: string
  readonly discipline: string
  readonly assigneeLabel?: string
  readonly scopeLabel?: string
  readonly state?: string
}

function readSubmittalsAndDivergences(model: ModelState | null): {
  readonly submittals: readonly SubmittalRecord[]
  readonly divergences: readonly DivergenceRecord[]
} {
  if (!model) return { submittals: [], divergences: [] }
  const submittals: SubmittalRecord[] = submittalsIn(model.elements).map((el) => {
    const s = el.submittal
    const firstReviewed = s.review ?? s.items.find((i) => i.review)?.review
    return {
      id: String(el.id),
      title: s.title || String(el.id),
      revision: s.revision,
      itemCount: s.items.length,
      elementIds: s.offeredFor.elementIds ?? [],
      requirementRefs: s.offeredFor.requirementRefs ?? [],
      state: firstReviewed?.state,
      notes: firstReviewed?.notes,
    }
  })
  const divergences: DivergenceRecord[] = divergencesIn(model.elements).map((el) => {
    const d = el.divergence
    return {
      id: String(el.id),
      approvedLabel: d.approvedProduct.label || String(el.id),
      submittalId: d.approvedProduct.submittalId,
      notes: d.notes,
      responsibleParty: d.responsibleParty?.label,
      responsibilityNote: d.responsibilityNote,
      elementIds: d.designBasis.elementIds ?? [],
    }
  })
  return { submittals, divergences }
}

/**
 * Full-width Procore-style Project Hub workspace tab.
 * Navigation lives in the main collapsible left rail (`SurfaceRail` › Project Hub) so there is never a double sidebar.
 */
export function ProjectHubSurface(props: Props) {
  // Pull requests have their own access-scoped feed. Neither the demo privacy
  // selector nor the other hub sections' model scans participate in review.
  if (props.section === 'pull-requests') {
    return <PullRequestDesk key={props.projectId} {...props} />
  }
  return <ProjectRecords {...props} />
}

function ProjectRecords({
  projectId,
  projectName,
  model,
  section,
  onSectionChange,
  canEdit,
  blockedReason,
  submit,
  selectedIds,
  focusRecordId = null,
  onShowInModel,
  onOpenSheet,
  onOpenView,
  onOpenDialog,
  branchChannel = null,
  connected = false,
  branches = [],
  currentBranch = null,
  versions = [],
  onSaveVersion,
  onOpenBranch,
  onCompareBranch,
  onProposeMerge,
  onCreateBranchFrom,
}: Props) {
  const host = useEditorHost()
  const stages = useMemo(() => (model ? constructionStages(model.elements) : []), [model])
  const members = useMemo(() => (model ? stageMembersOf(model.elements) : null), [model])
  const org = useMemo(() => (model ? organizationOf(model) : null), [model])
  const questions = useMemo(() => (model ? elementsOfKind(model.elements, 'question') : []), [model])
  const { submittals, divergences } = useMemo(() => readSubmittalsAndDivergences(model), [model])
  const sheets = useMemo(() => (model ? sheetsByNumber(elementsOfKind(model.elements, 'sheet').filter((s) => !s.deleted)) : []), [model])
  const views = useMemo(() => (model ? elementsOfKind(model.elements, 'view').filter((v) => !v.deleted) : []), [model])
  const codes = useMemo(() => (model ? currentCodesFor(model).codesOfRecord : []), [model])

  const elementIdsByStage = useMemo(() => {
    const m = new Map<string, readonly string[]>()
    if (!members) return m
    for (const [sid, set] of members.byStage.entries()) m.set(String(sid), [...set])
    return m
  }, [members])

  const phases = useMemo(() => (org?.phases ?? []).map((p) => ({ id: String(p.id), name: p.entry.name })), [org])

  const sheetByNumber = (num: string) => sheets.find((s) => s.number === num)?.id ?? null
  const qtoScheduleId = useMemo(
    () => views.find((v) => v.viewType === 'schedule' && v.props?.scheduleV2?.groups?.[0]?.path === 'qto.code')?.id ?? null,
    [views],
  )

  const [orderList, setOrderList] = useState<{ projectId: string; rows: readonly HubChangeOrderRow[] } | null>(null)
  const changeOrders = orderList?.projectId === projectId && host.data.changeOrders ? orderList.rows : []
  const [coReloadNonce, setCoReloadNonce] = useState(0)
  const [responsibilities, setResponsibilities] = useState<readonly LocalResponsibilityRow[]>([])

  useEffect(() => {
    let live = true
    const coPort = host.data.changeOrders
    if (coPort) {
      coPort
        .list({ projectId }, {})
        .then((r) => r.json())
        .then((body) => {
          if (!live || typeof body !== 'object' || body === null) return
          const rows = (body as { readonly orders?: readonly HubChangeOrderRow[] }).orders ?? []
          setOrderList({ projectId, rows })
        })
        .catch(() => {})
    }
    const respPort = host.data.responsibilities
    if (respPort) {
      respPort
        .list({ projectId }, {})
        .then((r) => r.json())
        .then((body) => {
          if (!live || typeof body !== 'object' || body === null) return
          const rows = (body as { readonly responsibilities?: readonly LocalResponsibilityRow[] }).responsibilities ?? []
          setResponsibilities(rows)
        })
        .catch(() => {})
    }
    return () => {
      live = false
    }
  }, [host.data.changeOrders, host.data.responsibilities, projectId, coReloadNonce])

  const g721 = sheetByNumber('G-721')
  const g901 = sheetByNumber('G-901')
  const g902 = sheetByNumber('G-902')
  const [privacyParty, setPrivacyParty] = useState<string>('firm:mep-eor')
  const [localFocusId, setLocalFocusId] = useState<string | null>(null)
  const effectiveFocusRecordId = localFocusId ?? focusRecordId ?? null
  const readerPartyId = privacyParty === '__public__' ? null : privacyParty

  const handleFocusRecord = (nextSection: ProjectHubSection, recordId: string) => {
    setLocalFocusId(recordId)
    onSectionChange(nextSection)
  }

  const activeLineageLabel = currentBranch ? currentBranch.name : 'main'
  const activeLineageRev = model?.revision ?? (currentBranch ? currentBranch.baseRevision : 0)

  return (
    <div className="h-full w-full min-w-0 overflow-y-auto bg-background p-6 text-foreground" data-testid="project-hub-surface">
      <div className="mx-auto flex max-w-[1440px] flex-col gap-6">
        {/* Hub-Wide Lineage & Multi-Firm Privacy Perspective Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3.5 py-2 text-xs"
          data-testid="hub-lineage-privacy-bar"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="gap-1 font-mono text-[11px]" data-testid="hub-lineage-badge">
              <GitBranch className="size-3 text-primary" aria-hidden />
              lineage: {activeLineageLabel} · rev {activeLineageRev}
            </Badge>
            <span className="text-muted-foreground">
              {projectName} · Commercial firewall active (prices &amp; Change Orders stay separate from engineering records)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              {readerPartyId ? <Lock className="size-3" aria-hidden /> : <Globe className="size-3" aria-hidden />}
              Privacy View:
            </span>
            <Select value={privacyParty} onValueChange={setPrivacyParty}>
              <SelectTrigger className="h-7 w-52 text-xs" aria-label="Privacy view" data-testid="hub-privacy-perspective-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__public__">Public External (0 private notes)</SelectItem>
                <SelectItem value="firm:mep-eor">Firm: MEP EOR (firm:mep-eor)</SelectItem>
                <SelectItem value="firm:gc">Firm: General Contractor (firm:gc)</SelectItem>
                <SelectItem value="*">All Internal Parties (Demo)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        {section === 'schedule' && (
          <section className="flex flex-col gap-5" data-testid="hub-section-schedule">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
              <div>
                <h1 className="text-lg font-semibold">4D Schedule, CPM Gantt &amp; Project Phases</h1>
                <p className="text-xs text-muted-foreground">
                  Drag bars to reschedule, drag edges to resize, drag rows to reorder, or click any bar to edit FS/SS/FF/SF links, baseline, and recorded progress.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => onOpenDialog('phases')}>
                  Edit Phases ({org?.phases.length ?? 0})
                </Button>
                <Button size="sm" variant="outline" onClick={() => onOpenDialog('filters')}>
                  Phase Filters ({org?.filters.length ?? 0})
                </Button>
                {g721 && (
                  <Button size="sm" variant="outline" onClick={() => onOpenSheet(g721)}>
                    <FileSpreadsheet className="size-3.5" data-icon="inline-start" />
                    Open Sheet G-721
                  </Button>
                )}
              </div>
            </div>

            <InteractiveGantt
              model={model}
              stages={stages}
              phases={phases}
              elementIdsByStage={elementIdsByStage}
              canEdit={canEdit}
              blockedReason={blockedReason}
              submit={submit}
              selectedIds={selectedIds}
              onShowInModel={onShowInModel}
            />
          </section>
        )}

        {section === 'pricing' && (
          <section className="flex flex-col gap-4" data-testid="hub-section-pricing">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
              <div>
                <h1 className="text-lg font-semibold">5D Estimating, Bid Leveling &amp; Pricing Integrity</h1>
                <p className="text-xs text-muted-foreground">
                  Live quantities come straight from the 3D model; prices stay strictly private in party-scoped books and are never written to the model.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {qtoScheduleId && (
                  <Button size="sm" variant="outline" onClick={() => onOpenView(qtoScheduleId)}>
                    <ExternalLink className="size-3.5" data-icon="inline-start" />
                    Open Takeoff Schedule
                  </Button>
                )}
                {g901 && (
                  <Button size="sm" variant="outline" onClick={() => onOpenSheet(g901)}>
                    <FileSpreadsheet className="size-3.5" data-icon="inline-start" />
                    Open Sheet G-901
                  </Button>
                )}
              </div>
            </div>
            <PriceWith projectId={projectId} model={model} onShowInModel={onShowInModel} />
          </section>
        )}

        {section === 'storybook' && (
          <section className="flex flex-col gap-4" data-testid="hub-section-storybook">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
              <div>
                <h1 className="flex items-center gap-2 text-lg font-semibold">
                  <BookOpen className="size-4 text-primary" aria-hidden />
                  Unified Storybook, Engineering Decisions &amp; PE Sign-Offs
                </h1>
                <p className="text-xs text-muted-foreground">
                  One cross-linked timeline across Basis-of-Design decisions, RFIs, submittals, divergences, 4D stages, PE-sealed deliverables, and your Firm Decision Library — with fail-closed party-scoped privacy.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {g902 && (
                  <Button size="sm" variant="outline" onClick={() => onOpenSheet(g902)}>
                    <FileSpreadsheet className="size-3.5" data-icon="inline-start" />
                    Open Sheet G-902 (BEP)
                  </Button>
                )}
              </div>
            </div>
            <UnifiedStorybookBoard
              projectId={projectId}
              userId={host.identity?.userId}
              sampleTemplates={host.data.sampleDecisionTemplates === true}
              lineageId={currentBranch?.branchId ?? 'main'}
              model={model}
              readerPartyId={readerPartyId}
              canEdit={canEdit}
              blockedReason={blockedReason}
              submit={submit}
              focusRecordId={effectiveFocusRecordId}
              onFocusRecord={handleFocusRecord}
              onShowInModel={onShowInModel}
              onOpenSheet={onOpenSheet}
            />
          </section>
        )}

        {section === 'coordination' && (
          <CoordinationHubSection
            model={model}
            questions={questions}
            submittals={submittals}
            divergences={divergences}
            g902={g902}
            canEdit={canEdit}
            blockedReason={blockedReason}
            submit={submit}
            focusRecordId={effectiveFocusRecordId}
            onFocusRecord={handleFocusRecord}
            onShowInModel={onShowInModel}
            onOpenSheet={onOpenSheet}
            onOpenDialog={onOpenDialog}
          />
        )}

        {section === 'change-orders' && (
          <ChangeOrdersHubSection
            projectId={projectId}
            model={model}
            port={host.data.changeOrders}
            orders={changeOrders}
            onOrdersChanged={() => setCoReloadNonce((n) => n + 1)}
            onShowInModel={onShowInModel}
            onFocusRecord={handleFocusRecord}
          />
        )}

        {section === 'governance' && (
          <CodesGovernanceHubSection
            model={model}
            codes={codes}
            responsibilities={responsibilities}
            selectedElementIds={selectedIds}
            canEdit={canEdit}
            blockedReason={blockedReason}
            onSubmitCommand={submit}
            onOpenDialog={(dlg) => onOpenDialog(dlg)}
            onShowInModel={onShowInModel}
            onFocusRecord={handleFocusRecord}
          />
        )}

        {section === 'versions' && (
          <section className="flex flex-col gap-6" data-testid="hub-section-versions">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
              <div>
                <h1 className="text-lg font-semibold">Branches, Versions &amp; Work Groups</h1>
                <p className="text-xs text-muted-foreground">
                  Inspect live revision history, branch lanes, and saved version checkpoints in the graph below; manage model visibility &amp; edit-lock Work Groups separately.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => onOpenDialog('versions')}>
                  <GitBranch className="size-3.5" data-icon="inline-start" />
                  Versions &amp; Issued Sets
                </Button>
                <Button size="sm" variant="outline" onClick={() => onOpenDialog('groups')}>
                  <Layers3 className="size-3.5" data-icon="inline-start" />
                  Manage Work Groups
                </Button>
              </div>
            </div>

            <BranchHistoryGraph
              model={model}
              channel={branchChannel}
              connected={connected}
              branches={branches}
              currentBranch={currentBranch}
              versions={versions}
              canEdit={canEdit}
              onSaveVersion={onSaveVersion}
              onOpenBranch={onOpenBranch}
              onCompareBranch={onCompareBranch}
              onProposeMerge={onProposeMerge}
              onCreateBranchFrom={onCreateBranchFrom}
              onShowInModel={onShowInModel}
              onOpenVersionsDialog={() => onOpenDialog('versions')}
            />

            {org && (
              <div className="rounded-lg border p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">Work Groups (Visibility &amp; Edit-Lock Buckets)</h2>
                    <p className="text-xs text-muted-foreground">
                      Scope buckets for hiding or locking parts of the model independently of Git branches and 4D project phases.
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => onOpenDialog('groups')}>
                    <Layers3 className="size-3.5" data-icon="inline-start" />
                    Configure groups
                  </Button>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Group</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Lock State</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {org.groups.map((g) => (
                      <TableRow key={g.id}>
                        <TableCell className="font-medium">{g.entry.name}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{g.entry.description ?? '—'}</TableCell>
                        <TableCell>
                          <Badge variant={g.entry.locked ? 'destructive' : 'secondary'}>
                            {g.entry.locked ? 'Locked' : 'Unlocked'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!canEdit}
                            onClick={() =>
                              submit(
                                { type: 'lock_group', groupId: g.id, locked: !g.entry.locked },
                                `${g.entry.locked ? 'unlock' : 'lock'} ${g.entry.name}`,
                              )
                            }
                          >
                            {g.entry.locked ? <Unlock className="size-3.5" data-icon="inline-start" /> : <Lock className="size-3.5" data-icon="inline-start" />}
                            {g.entry.locked ? 'Unlock' : 'Lock'}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

function CoordinationHubSection({
  model,
  questions,
  submittals,
  divergences,
  g902,
  canEdit,
  blockedReason,
  submit,
  focusRecordId,
  onFocusRecord,
  onShowInModel,
  onOpenSheet,
  onOpenDialog,
}: {
  readonly model: ModelState | null
  readonly questions: readonly Question[]
  readonly submittals: readonly SubmittalRecord[]
  readonly divergences: readonly DivergenceRecord[]
  readonly g902: string | null
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly submit: SubmitCommand
  readonly focusRecordId: string | null
  readonly onFocusRecord: (section: ProjectHubSection, recordId: string) => void
  readonly onShowInModel: (ids: readonly string[], label?: string) => void
  readonly onOpenSheet: (sheetId: string) => void
  readonly onOpenDialog: (dialog: HubDialogRequest) => void
}) {
  const [viewMode, setViewMode] = useState<'table' | 'board'>('board')
  const [draggingSubId, setDraggingSubId] = useState<string | null>(null)
  const [dropSubLane, setDropSubLane] = useState<string | null>(null)
  const [boardMessage, setBoardMessage] = useState<string | null>(null)

  const promoteRfiToDecision = (q: Question) => {
    if (!canEdit) return
    const detId = newId('det')
    const anchorEl = q.anchor.elementIds?.[0]
    const err = submit(
      {
        type: 'record_determination',
        determinationId: detId,
        subject: anchorEl ? { kind: 'element', id: anchorEl } : { kind: 'model' },
        key: `rfi.${q.number.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        title: `Decision from ${q.number}`,
        value: q.answer?.trim() || 'Coordinated per RFI resolution',
        reasoning: q.text,
        publicNote: `Promoted from ${q.number} (${q.askOf}).`,
        links: [{ target: { kind: 'question', id: q.id }, relation: 'decided_from', note: `Promoted from ${q.number}` }],
        decidedBy: q.askOf,
        decidedAt: new Date().toISOString(),
        confidence: 'high',
      },
      `promote ${q.number} to Storybook decision`,
    )
    if (!err) {
      setBoardMessage(`Promoted ${q.number} → linked Storybook decision.`)
      onFocusRecord('storybook', detId)
    } else {
      setBoardMessage(err)
    }
  }

  const handleDropSubmittalLane = (targetState: 'pending' | 'approved_as_noted' | 'approved' | 'revise_and_resubmit') => {
    const subId = draggingSubId
    setDraggingSubId(null)
    setDropSubLane(null)
    if (!canEdit || !subId) return
    const err = submit(
      {
        type: 'review_submittal',
        submittalId: subId,
        state: targetState,
        notes: `Status updated via Project Hub Kanban board (${targetState.replace(/_/g, ' ')}).`,
        at: new Date().toISOString(),
      },
      `move submittal ${subId} to ${targetState.replace(/_/g, ' ')}`,
    )
    setBoardMessage(err ? err : `Moved submittal to ${targetState.replace(/_/g, ' ')}.`)
  }

  const splitIds = (ids: readonly string[]) => {
    const live: string[] = []
    const orphaned: string[] = []
    for (const id of ids) {
      const el = model?.elements[id]
      if (el && !(el as { deleted?: boolean }).deleted) live.push(id)
      else orphaned.push(id)
    }
    return { live, orphaned }
  }

  const renderSheetChips = (ids: readonly string[], recordId: string) => {
    if (!model || ids.length === 0) return null
    const matchedSheets = sheetsShowingElements(model, ids).slice(0, 5)
    if (matchedSheets.length === 0) return null
    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <span className="text-[10px] font-medium text-muted-foreground">Sheets:</span>
        {matchedSheets.map((s) => (
          <Button
            key={s.sheetId}
            size="sm"
            variant="secondary"
            className="h-5 px-1.5 font-mono text-[10px]"
            title={`Open Sheet ${s.sheetNumber} — ${s.sheetTitle}`}
            onClick={() => onOpenSheet(s.sheetId)}
            data-testid={`hub-coord-sheet-${recordId}-${s.sheetId}`}
          >
            {s.sheetNumber}
          </Button>
        ))}
      </div>
    )
  }

  return (
    <section className="flex flex-col gap-6" data-testid="hub-section-coordination">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div>
          <h1 className="text-lg font-semibold">RFIs, Submittals, Divergences &amp; Coordination</h1>
          <p className="text-xs text-muted-foreground">
            Construction administration records anchored directly to live 3D model elements, sheets, and specification sections.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border bg-background p-0.5">
            <Button
              size="sm"
              variant={viewMode === 'board' ? 'secondary' : 'ghost'}
              className="h-7 px-2 text-xs"
              onClick={() => setViewMode('board')}
              data-testid="coord-view-board"
            >
              <Kanban className="size-3.5" data-icon="inline-start" />
              DnD Board
            </Button>
            <Button
              size="sm"
              variant={viewMode === 'table' ? 'secondary' : 'ghost'}
              className="h-7 px-2 text-xs"
              onClick={() => setViewMode('table')}
              data-testid="coord-view-table"
            >
              <Table2 className="size-3.5" data-icon="inline-start" />
              Table
            </Button>
          </div>
          <Button size="sm" variant="outline" onClick={() => onOpenDialog('coordination')}>
            <ShieldCheck className="size-3.5" data-icon="inline-start" />
            Open Clashes &amp; Checklist
          </Button>
          {g902 && (
            <Button size="sm" variant="outline" onClick={() => onOpenSheet(g902)}>
              <FileSpreadsheet className="size-3.5" data-icon="inline-start" />
              Open Sheet G-902 (BEP)
            </Button>
          )}
        </div>
      </div>

      {boardMessage && (
        <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-1.5 text-xs">
          <Sparkles className="size-3.5 text-primary" aria-hidden />
          <span>{boardMessage}</span>
        </div>
      )}

      {viewMode === 'board' && (
        <div className="flex flex-col gap-5" data-testid="coord-dnd-board">
          {/* Interactive Submittals Review Kanban (Drag cards between lanes to issue review_submittal) */}
          <div className="rounded-lg border p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Submittal Review Board (Drag &amp; Drop)</h2>
                <p className="text-[11px] text-muted-foreground">
                  Drag any submittal card across review lanes to record an auditable `review_submittal` state transition.
                </p>
              </div>
              <Badge variant="secondary">{submittals.length}</Badge>
            </div>
            <div className="grid gap-3 md:grid-cols-4">
              {(
                [
                  { id: 'pending', label: 'Pending Review' },
                  { id: 'approved_as_noted', label: 'Approved as Noted' },
                  { id: 'approved', label: 'Approved' },
                  { id: 'revise_and_resubmit', label: 'Revise & Resubmit' },
                ] as const
              ).map((lane) => {
                const cards = submittals.filter((s) => (s.state ?? 'pending') === lane.id)
                const isOver = dropSubLane === lane.id
                return (
                  <div
                    key={lane.id}
                    onDragOver={(e) => {
                      if (!draggingSubId) return
                      e.preventDefault()
                      setDropSubLane(lane.id)
                    }}
                    onDragLeave={() => setDropSubLane((cur) => (cur === lane.id ? null : cur))}
                    onDrop={(e) => {
                      e.preventDefault()
                      handleDropSubmittalLane(lane.id)
                    }}
                    className={`flex min-h-32 flex-col gap-2 rounded-md border p-2.5 transition-colors ${
                      isOver ? 'border-primary bg-primary/10 ring-1 ring-primary/40' : 'bg-muted/20'
                    }`}
                    data-testid={`submittal-lane-${lane.id}`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{lane.label}</span>
                      <Badge variant="outline" className="text-[10px]">
                        {cards.length}
                      </Badge>
                    </div>
                    {cards.length === 0 ? (
                      <div className="flex flex-1 items-center justify-center rounded border border-dashed p-3 text-[11px] text-muted-foreground">
                        Drop submittal here
                      </div>
                    ) : (
                      cards.map((sub) => {
                        const { live } = splitIds(sub.elementIds)
                        return (
                          <div
                            key={sub.id}
                            draggable={canEdit}
                            onDragStart={(e) => {
                              setDraggingSubId(sub.id)
                              e.dataTransfer.effectAllowed = 'move'
                            }}
                            onDragEnd={() => {
                              setDraggingSubId(null)
                              setDropSubLane(null)
                            }}
                            className={`flex flex-col gap-1.5 rounded-md border bg-card p-2.5 text-xs shadow-xs ${
                              focusRecordId === sub.id ? 'border-primary ring-1 ring-primary/40' : ''
                            }`}
                            data-testid={`submittal-card-${sub.id}`}
                          >
                            <div className="flex items-start gap-1.5">
                              {canEdit && <GripVertical className="mt-0.5 size-3.5 shrink-0 cursor-grab text-muted-foreground" aria-hidden />}
                              <div className="font-medium leading-snug">{sub.title}</div>
                            </div>
                            {sub.notes && <p className="text-[11px] text-muted-foreground">{sub.notes}</p>}
                            {renderSheetChips(live, sub.id)}
                            <div className="flex flex-wrap items-center gap-1 pt-1">
                              {live.length > 0 && (
                                <Button size="sm" variant="outline" className="h-6 px-1.5 text-[10px]" onClick={() => onShowInModel(live, sub.title)}>
                                  <Focus className="size-2.5" data-icon="inline-start" />
                                  3D ({live.length})
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-1.5 text-[10px]"
                                onClick={() => onFocusRecord('storybook', sub.id)}
                              >
                                Storybook
                              </Button>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* RFIs & Questions */}
      <div className="rounded-lg border p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">RFIs &amp; Model Questions</h2>
          <Badge variant="secondary">{questions.length}</Badge>
        </div>
        {questions.length === 0 ? (
          <p className="text-xs text-muted-foreground">No open questions or RFIs recorded on this model.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Question / RFI &amp; Linked Sheets</TableHead>
                <TableHead>Asked Of</TableHead>
                <TableHead>Due / Status</TableHead>
                <TableHead className="text-right">3D Focus</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {questions.map((q) => {
                const ids = q.anchor.elementIds ?? []
                const { live, orphaned } = splitIds(ids)
                const focused = focusRecordId === q.id
                return (
                  <TableRow
                    key={q.id}
                    className={focused ? 'bg-primary/10 ring-1 ring-primary/40' : undefined}
                    data-testid={`hub-rfi-row-${q.id}`}
                  >
                    <TableCell className="font-medium">
                      <div>{q.number}</div>
                      {q.blocksIssue && <Badge variant="destructive" className="mt-1 text-[10px]">Blocks issue</Badge>}
                      {focused && <Badge variant="default" className="mt-1 text-[10px]">Linked from sheet</Badge>}
                    </TableCell>
                    <TableCell className="max-w-xl text-xs">
                      <div>{q.text}</div>
                      {orphaned.length > 0 && (
                        <Badge variant="destructive" className="mt-1 gap-1 text-[10px]">
                          <AlertTriangle className="size-2.5" aria-hidden />
                          {orphaned.length} orphaned anchor{orphaned.length === 1 ? '' : 's'} (deleted)
                        </Badge>
                      )}
                      {renderSheetChips(live, q.id)}
                    </TableCell>
                    <TableCell className="text-xs">{q.askOf}</TableCell>
                    <TableCell className="text-xs">
                      <Badge variant="secondary">{q.status}</Badge>
                      {q.closeBy && <div className="mt-0.5 text-[11px] text-muted-foreground">Due {q.closeBy}</div>}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!canEdit}
                          title={canEdit ? 'Promote this RFI into a linked Storybook engineering decision' : blockedReason}
                          onClick={() => promoteRfiToDecision(q)}
                        >
                          <BookOpen className="size-3.5" data-icon="inline-start" />
                          Promote → Decision
                        </Button>
                        {live.length > 0 && (
                          <Button size="sm" variant="outline" onClick={() => onShowInModel(live, q.number ?? q.id)}>
                            <Focus className="size-3.5" data-icon="inline-start" />
                            Focus {live.length} in 3D
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </div>

      {/* Submittals */}
      <div className="rounded-lg border p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Vendor Submittals</h2>
          <Badge variant="secondary">{submittals.length}</Badge>
        </div>
        {submittals.length === 0 ? (
          <p className="text-xs text-muted-foreground">No submittals recorded yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Submittal &amp; Linked Sheets</TableHead>
                <TableHead>Spec Refs</TableHead>
                <TableHead>Review State</TableHead>
                <TableHead className="text-right">3D Focus</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {submittals.map((sub) => {
                const { live, orphaned } = splitIds(sub.elementIds)
                const focused = focusRecordId === sub.id
                return (
                  <TableRow
                    key={sub.id}
                    className={focused ? 'bg-primary/10 ring-1 ring-primary/40' : undefined}
                    data-testid={`hub-submittal-row-${sub.id}`}
                  >
                    <TableCell className="font-medium">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span>
                          {sub.title} {sub.revision ? <span className="text-xs text-muted-foreground">({sub.revision})</span> : null}
                        </span>
                        {focused && <Badge variant="default" className="text-[10px]">Linked from sheet</Badge>}
                      </div>
                      {sub.notes && <div className="mt-0.5 text-xs font-normal text-muted-foreground">{sub.notes}</div>}
                      {orphaned.length > 0 && (
                        <Badge variant="destructive" className="mt-1 gap-1 text-[10px]">
                          <AlertTriangle className="size-2.5" aria-hidden />
                          {orphaned.length} orphaned anchor{orphaned.length === 1 ? '' : 's'} (deleted)
                        </Badge>
                      )}
                      {renderSheetChips(live, sub.id)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{sub.requirementRefs.join(', ') || '—'}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="gap-1">
                        <CheckCircle2 className="size-3" aria-hidden />
                        {(sub.state ?? 'submitted').replace(/_/g, ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {live.length > 0 && (
                        <Button size="sm" variant="outline" onClick={() => onShowInModel(live, sub.title)}>
                          <Focus className="size-3.5" data-icon="inline-start" />
                          Focus {live.length} in 3D
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </div>

      {/* Cut-Sheet Divergences */}
      <div className="rounded-lg border p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Approved Product / Cut-Sheet Divergences</h2>
          <Badge variant={divergences.length > 0 ? 'destructive' : 'secondary'}>{divergences.length}</Badge>
        </div>
        {divergences.length === 0 ? (
          <p className="text-xs text-muted-foreground">No cut-sheet divergences from basis of design recorded.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {divergences.map((div) => {
              const { live, orphaned } = splitIds(div.elementIds)
              const focused = focusRecordId === div.id
              return (
                <div
                  key={div.id}
                  className={`flex flex-wrap items-start justify-between gap-3 rounded-md border p-3 ${focused ? 'border-primary bg-primary/10' : 'bg-muted/20'}`}
                  data-testid={`hub-divergence-row-${div.id}`}
                >
                  <div className="flex max-w-2xl flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                      <span>{div.approvedLabel}</span>
                      {focused && <Badge variant="default" className="text-[10px]">Linked from sheet</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">{div.notes}</p>
                    {div.responsibleParty && (
                      <div className="text-xs">
                        <strong>Responsible party:</strong> {div.responsibleParty}
                        {div.responsibilityNote ? ` — ${div.responsibilityNote}` : ''}
                      </div>
                    )}
                    {orphaned.length > 0 && (
                      <Badge variant="destructive" className="mt-1 w-fit gap-1 text-[10px]">
                        <AlertTriangle className="size-2.5" aria-hidden />
                        {orphaned.length} orphaned anchor{orphaned.length === 1 ? '' : 's'} (deleted)
                      </Badge>
                    )}
                    {renderSheetChips(live, div.id)}
                  </div>
                  {live.length > 0 && (
                    <Button size="sm" variant="outline" onClick={() => onShowInModel(live, div.approvedLabel)}>
                      <Focus className="size-3.5" data-icon="inline-start" />
                      Focus {live.length} in 3D
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
