'use client'

import { useMemo, useState } from 'react'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { Textarea } from '../../ui/textarea'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Focus,
  Link2,
  Plug,
  Plus,
  ShieldCheck,
  UserCheck,
} from 'lucide-react'
import {
  boundSnapshots,
  elementsOfKind,
  isRuleRecordElement,
  linksOfRecord,
  publicNoteOf,
  recordValidityOf,
  type Command,
  type ModelState,
  type RuleRecord,
} from '@permitzip/bim-kernel'
import type { ResponsibilityItem } from '../../contracts/bim/responsibilities/api'
import type { ProjectHubSection } from '../views-sheets/types'
import { HubLoadError, type HubLoadState } from './HubRead'

export interface GovernanceCodeRow {
  readonly discipline: string
  readonly instrument: string
  readonly edition: string
}

/** Where a named party stands, in the words Manage › Responsibilities uses. Only an accepted person approves merges. */
function standingWords(r: ResponsibilityItem): string {
  if (r.partyKind === 'firm') return r.approvalRule === 'any_one' ? 'Any one of its people approves' : 'Each of its people approves'
  if (r.pendingRequest) return 'Asked to be responsible'
  return r.acceptedAt ? 'Accepted' : 'Waiting for them to accept'
}

interface UnifiedCodeRefRow {
  readonly id: string
  readonly sourceId: string
  readonly sourceLabel: string
  readonly rule: RuleRecord
  readonly anchorIds: readonly string[]
  readonly linksCount: number
  readonly publicNote?: string
}

export function CodesGovernanceHubSection({
  model,
  codes,
  responsibilities,
  responsibilitiesState,
  onReloadResponsibilities,
  selectedElementIds,
  canEdit,
  blockedReason,
  onSubmitCommand,
  onOpenDialog,
  onShowInModel,
  onFocusRecord,
}: {
  model: ModelState | null
  codes: readonly GovernanceCodeRow[]
  responsibilities: readonly ResponsibilityItem[]
  /** How the list stands; `responsibilities` is empty unless it is ready. */
  responsibilitiesState: HubLoadState
  onReloadResponsibilities: () => void
  selectedElementIds: readonly string[]
  canEdit: boolean
  blockedReason?: string
  onSubmitCommand: (cmd: Command, label: string) => void
  onOpenDialog: (dialog: 'codes' | 'responsibilities') => void
  onShowInModel: (elementIds: readonly string[], label: string) => void
  onFocusRecord: (section: ProjectHubSection, recordId: string) => void
}) {
  const [disciplineFilter, setDisciplineFilter] = useState<string>('all')
  const [addingRef, setAddingRef] = useState(false)
  const [instrument, setInstrument] = useState('IBC')
  const [edition, setEdition] = useState('2024')
  const [sectionNum, setSectionNum] = useState('')
  const [discipline, setDiscipline] = useState(() => codes[0]?.discipline ?? 'general')
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [anchorToSelection, setAnchorToSelection] = useState(true)

  const boundSnaps = useMemo(() => (model ? boundSnapshots(model.modelId) : []), [model])

  const codeRefs = useMemo<readonly UnifiedCodeRefRow[]>(() => {
    if (!model) return []
    const rows: UnifiedCodeRefRow[] = []
    for (const el of elementsOfKind(model.elements, 'rule')) {
      if (!isRuleRecordElement(el)) continue
      const r = el.rule
      rows.push({
        id: el.id,
        sourceId: r.sourceRef?.provider ?? 'local',
        sourceLabel: r.sourceRef?.provider ? `Host Connector (${r.sourceRef.provider})` : 'Project Local Study',
        rule: r,
        anchorIds: (r.appliesAt?.anchors ?? []).flatMap((a) => (a.id ? [a.id] : [])),
        linksCount: linksOfRecord(el).length,
        publicNote: publicNoteOf(el),
      })
    }
    for (const snap of boundSnaps) {
      for (const r of snap.rules) {
        rows.push({
          id: `ext:${snap.source.id}:${r.ruleId}`,
          sourceId: snap.source.id,
          sourceLabel: snap.source.label,
          rule: r,
          anchorIds: (r.appliesAt?.anchors ?? []).flatMap((a) => (a.id ? [a.id] : [])),
          linksCount: Array.isArray(r.links) ? r.links.length : 0,
          publicNote: r.publicNote,
        })
      }
    }
    return rows
  }, [model, boundSnaps])

  const issuedArtifacts = useMemo(() => {
    if (!model) return []
    return elementsOfKind(model.elements, 'issued_artifact').map((el) => ({
      el,
      validity: recordValidityOf(model, el.id),
    }))
  }, [model])

  const filteredRefs = useMemo(
    () => codeRefs.filter((r) => disciplineFilter === 'all' || r.rule.discipline === disciplineFilter),
    [codeRefs, disciplineFilter],
  )

  const disciplines = useMemo(
    () => Array.from(new Set(codeRefs.map((r) => r.rule.discipline))).sort(),
    [codeRefs],
  )

  const selectableDisciplines = useMemo(
    () =>
      Array.from(
        new Set([
          'general',
          'architecture',
          'structural',
          'civil',
          'fire_protection',
          ...codes.map((c) => c.discipline),
          ...responsibilities.map((r) => r.discipline),
          ...disciplines,
        ]),
      ).sort(),
    [codes, responsibilities, disciplines],
  )

  function handleSaveCodeRef() {
    if (!title.trim() || !sectionNum.trim() || !summary.trim()) return
    const slug = `${discipline}.${instrument.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${sectionNum.replace(/[^a-z0-9]+/gi, '_')}_${Date.now().toString(36)}`
    const anchors = anchorToSelection && selectedElementIds.length > 0
      ? selectedElementIds.map((id) => ({ kind: 'element' as const, id }))
      : []
    onSubmitCommand(
      {
        type: 'add_local_rule',
        rule: {
          ruleId: slug,
          title: title.trim(),
          summary: summary.trim(),
          discipline,
          citation: { instrument: instrument.trim(), edition: edition.trim(), section: sectionNum.trim() },
          reads: [],
          produces: [],
          manual: true,
          verification: { status: 'unverified' },
          ...(anchors.length > 0 ? { appliesAt: { anchors } } : {}),
        },
      },
      `add code reference ${instrument} ${edition} §${sectionNum}`,
    )
    setSectionNum('')
    setTitle('')
    setSummary('')
    setAddingRef(false)
  }

  return (
    <section className="flex flex-col gap-6" data-testid="hub-section-governance">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div className="max-w-3xl">
          <h1 className="text-lg font-semibold">Codes of Record, Code References &amp; PE Sign-Off</h1>
          <p className="text-xs text-muted-foreground">
            Applicable codes per discipline, model-linked code section references (local studies or plugged-in external firm/host code libraries via{' '}
            <code className="font-mono">kernel.requirements_source</code>), discipline responsibilities, and PE-sealed issued deliverables.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => onOpenDialog('codes')}>
            Edit Codes of Record
          </Button>
          <Button size="sm" variant="outline" onClick={() => onOpenDialog('responsibilities')}>
            Manage Responsibilities
          </Button>
          <Button
            size="sm"
            disabled={!canEdit}
            title={canEdit ? 'Record a new model-linked code reference in your own words' : blockedReason}
            onClick={() => setAddingRef((v) => !v)}
            data-testid="gov-add-code-ref-btn"
          >
            <Plus className="size-3.5" data-icon="inline-start" />
            Add Code Reference
          </Button>
        </div>
      </div>

      {/* Connected Code Library Sources (Open-Source Extensibility Architecture) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 text-xs" data-testid="gov-code-sources">
        <div className="flex flex-wrap items-center gap-2">
          <Plug className="size-4 text-primary" aria-hidden />
          <span className="font-semibold">Code Library Connectors:</span>
          <Badge variant="secondary">local · Project Code Studies ({codeRefs.filter((r) => r.sourceId === 'local').length})</Badge>
          {boundSnaps.length > 0 ? (
            boundSnaps.map((s) => (
              <Badge key={s.source.id} variant="default">
                {s.source.label} ({s.rules.length} rules · rev {s.revision})
              </Badge>
            ))
          ) : (
            <Badge variant="outline">External Host Code Library: Plug-in ready (kernel.requirements_source v1)</Badge>
          )}
        </div>
        <span className="text-[11px] text-muted-foreground">
          No copyrighted code books ship in open-source models — record citations in your own words or plug in your firm&apos;s library.
        </span>
      </div>

      {/* Inline Add Code Reference Form */}
      {addingRef && (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4" data-testid="gov-add-code-ref-form">
          <div className="text-sm font-semibold">Record Project Code Reference (Author&apos;s Own Words + Citation)</div>
          <div className="grid gap-2.5 md:grid-cols-4">
            <Input placeholder="Code (e.g., IBC)" value={instrument} onChange={(e) => setInstrument(e.target.value)} />
            <Input placeholder="Edition (e.g., 2024)" value={edition} onChange={(e) => setEdition(e.target.value)} />
            <Input placeholder="Section (e.g., 1010.1)" value={sectionNum} onChange={(e) => setSectionNum(e.target.value)} />
            <Select value={discipline} onValueChange={setDiscipline}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {selectableDisciplines.map((d) => (
                  <SelectItem key={d} value={d} className="capitalize">
                    {d.replace(/_/g, ' ')}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Input placeholder="Title (e.g., Overhead Clearance & Support)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea
            rows={2}
            placeholder="Summarize the engineering requirement in your own words (never paste third-party copyrighted code text)..."
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={anchorToSelection}
                onCheckedChange={(checked) => setAnchorToSelection(checked === true)}
                disabled={selectedElementIds.length === 0}
              />
              {selectedElementIds.length > 0
                ? `Anchor to current 3D selection (${selectedElementIds.length} element${selectedElementIds.length === 1 ? '' : 's'})`
                : 'Select elements in 3D first to anchor this code reference to specific model parts'}
            </label>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setAddingRef(false)}>
                Cancel
              </Button>
              <Button size="sm" disabled={!title.trim() || !sectionNum.trim() || !summary.trim()} onClick={handleSaveCodeRef}>
                Save Code Reference
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Row 1: Codes of Record + Discipline Responsibilities */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-lg border p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Codes of Record</h2>
            <Badge variant="secondary">{codes.length} configured</Badge>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Discipline</TableHead>
                <TableHead>Code &amp; Edition</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {codes.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={2} className="text-xs text-muted-foreground">
                    No discipline codes set yet. Click &quot;Edit Codes of Record&quot; to configure governing building and trade code editions.
                  </TableCell>
                </TableRow>
              ) : (
                codes.map((c) => (
                  <TableRow key={c.discipline}>
                    <TableCell className="capitalize">{c.discipline.replace(/_/g, ' ')}</TableCell>
                    <TableCell className="font-medium">
                      {c.instrument} {c.edition}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <div className="flex flex-col gap-2 rounded-lg border p-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <UserCheck className="size-4 text-muted-foreground" aria-hidden />
              Discipline Responsibilities
            </h2>
            {responsibilitiesState.status === 'ready' && <Badge variant="secondary">{responsibilities.filter((r) => r.counts).length} active</Badge>}
          </div>
          {responsibilitiesState.status === 'error' ? (
            <HubLoadError title="Who is responsible didn’t load" message={responsibilitiesState.message} onRetry={onReloadResponsibilities} />
          ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Discipline</TableHead>
                <TableHead>Responsible Party</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {responsibilities.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={3} className="text-xs text-muted-foreground">
                    {responsibilitiesState.status === 'loading' ? 'Loading who is responsible…' : 'No discipline leads assigned yet.'}
                  </TableCell>
                </TableRow>
              ) : (
                responsibilities.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="capitalize">{r.discipline.replace(/_/g, ' ')}</TableCell>
                    <TableCell className="font-medium">{r.label}</TableCell>
                    <TableCell>
                      <Badge variant={r.counts ? 'secondary' : 'outline'}>{standingWords(r)}</Badge>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          )}
        </div>
      </div>

      {/* Row 2: Model-Linked Code Section References & Project Studies */}
      <div className="flex flex-col gap-3 rounded-lg border p-4" data-testid="gov-code-references">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Project Code References &amp; Model-Linked Rules</h2>
            <p className="text-[11px] text-muted-foreground">
              Specific code sections linked directly to model elements, Storybook decisions, and submittals. Agents can also record references via{' '}
              <code className="font-mono">documents.addCodeReference()</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant={disciplineFilter === 'all' ? 'default' : 'outline'} onClick={() => setDisciplineFilter('all')}>
              All ({codeRefs.length})
            </Button>
            {disciplines.map((d) => (
              <Button
                key={d}
                size="sm"
                variant={disciplineFilter === d ? 'default' : 'outline'}
                className="capitalize"
                onClick={() => setDisciplineFilter(d)}
              >
                {d.replace(/_/g, ' ')}
              </Button>
            ))}
          </div>
        </div>

        {filteredRefs.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No model-linked code references yet. Click <strong>Add Code Reference</strong> above or connect an external code library provider.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Citation &amp; Source</TableHead>
                <TableHead>Requirement Summary (Own Words)</TableHead>
                <TableHead>Verification</TableHead>
                <TableHead className="text-right">Model &amp; Storybook</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredRefs.map((row) => {
                const liveAnchors = model
                  ? row.anchorIds.filter((id) => Boolean(model.elements[id] && !('deleted' in model.elements[id]! && model.elements[id]!.deleted)))
                  : []
                return (
                  <TableRow key={row.id} data-testid={`gov-code-ref-${row.rule.ruleId}`}>
                    <TableCell className="align-top">
                      <div className="font-mono text-xs font-semibold">
                        {row.rule.citation.instrument} {row.rule.citation.edition} §{row.rule.citation.section}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {row.rule.discipline.replace(/_/g, ' ')}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px]">
                          {row.sourceLabel}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-xl align-top text-xs">
                      <div className="font-medium text-foreground">{row.rule.title}</div>
                      <p className="mt-0.5 text-muted-foreground">{row.rule.summary}</p>
                      {row.publicNote && <div className="mt-1 text-[11px] text-muted-foreground">Note: {row.publicNote}</div>}
                    </TableCell>
                    <TableCell className="align-top text-xs">
                      <Badge variant={row.rule.verification.status === 'verified' ? 'default' : 'outline'} className="gap-1">
                        {row.rule.verification.status === 'verified' && <CheckCircle2 className="size-3" aria-hidden />}
                        {row.rule.verification.status}
                      </Badge>
                      {row.rule.verification.by && (
                        <div className="mt-1 text-[11px] text-muted-foreground">by {row.rule.verification.by}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-right align-top">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {liveAnchors.length > 0 && (
                          <Button size="sm" variant="outline" onClick={() => onShowInModel(liveAnchors, row.rule.title)}>
                            <Focus className="size-3.5" data-icon="inline-start" />
                            3D ({liveAnchors.length})
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => onFocusRecord('storybook', row.id)}>
                          <BookOpen className="size-3.5" data-icon="inline-start" />
                          Storybook {row.linksCount > 0 ? `(${row.linksCount})` : ''}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </div>

      {/* Row 3: PE-Sealed Issued Deliverables (Record Drawings, Formal Calcs, Reports) */}
      <div className="flex flex-col gap-3 rounded-lg border p-4" data-testid="gov-issued-artifacts">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <ShieldCheck className="size-4 text-primary" aria-hidden />
              PE-Sealed Issued Deliverables
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Engineers seal formal issued drawing sets, calculations, and engineering reports — never the live working model. Reliance checks automatically detect if underlying model elements change after issue.
            </p>
          </div>
          <Badge variant="secondary">{issuedArtifacts.length}</Badge>
        </div>

        {issuedArtifacts.length === 0 ? (
          <p className="text-xs text-muted-foreground">No PE-sealed issued deliverables recorded yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Issue # &amp; Deliverable</TableHead>
                <TableHead>PE Seal &amp; Digest</TableHead>
                <TableHead>Model Reliance Status</TableHead>
                <TableHead className="text-right">Traceability</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {issuedArtifacts.map(({ el, validity }) => {
                const art = el.artifact
                const stale = validity?.state === 'may_not_hold'
                return (
                  <TableRow key={el.id}>
                    <TableCell className="text-xs">
                      <div className="font-semibold">
                        {art.issueNumber} — {art.title}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {art.artifactType.replace(/_/g, ' ')} · lineage <span className="font-mono">{art.lineageId}</span> rev {art.revision}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="font-medium">
                        {art.sealedBy} {art.licenceRef ? <span className="text-muted-foreground">({art.licenceRef})</span> : null}
                      </div>
                      <div className="font-mono text-[10px] text-muted-foreground">{art.contentDigest.slice(0, 28)}…</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <Badge variant={stale ? 'destructive' : 'default'} className="gap-1">
                        {stale ? <AlertTriangle className="size-3" aria-hidden /> : <CheckCircle2 className="size-3" aria-hidden />}
                        {stale ? 'May no longer hold' : 'Holds against model'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" onClick={() => onFocusRecord('storybook', el.id)}>
                        <Link2 className="size-3.5" data-icon="inline-start" />
                        Inspect in Storybook
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </div>
    </section>
  )
}
