'use client'

import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  BookmarkPlus,
  BookOpen,
  CheckCircle2,
  FileCheck2,
  FileText,
  Focus,
  Globe,
  GripVertical,
  Library,
  Link2,
  Lock,
  Paperclip,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import {
  isReadonlyArray,
  documentLocatorWords,
  unifiedStorybook,
  type DeterminationElement,
  type IssuedArtifactType,
  type ModelState,
  type RecordKind,
  type UnifiedStorybookEntry,
} from '@permitzip/bim-kernel'
import {
  BUILTIN_FIRM_DECISION_TEMPLATES,
  decisionTemplateFromDetermination,
  decisionTemplateItemSchema,
  type DecisionTemplateItem,
} from '@permitzip/bim-library'
import { DocumentFingerprint, type Fingerprint } from './DocumentFingerprint'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { newId, type ProjectHubSection, type SubmitCommand } from '../views-sheets/types'

export interface UnifiedStorybookBoardProps {
  readonly projectId: string
  readonly userId?: string
  readonly sampleTemplates?: boolean
  readonly lineageId: string
  readonly model: ModelState | null
  readonly readerPartyId: string | null
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly submit: SubmitCommand
  readonly focusRecordId?: string | null
  readonly onFocusRecord?: (section: ProjectHubSection, recordId: string) => void
  readonly onShowInModel: (ids: readonly string[], label?: string) => void
  readonly onOpenSheet: (sheetId: string) => void
}

// Older v1 data had no owner or project. Leave it intact and never adopt
// it automatically into whichever project happens to open this browser.
function libraryKey(props: UnifiedStorybookBoardProps) {
  return 'mutinybim.firm-decision-library.v2.' + JSON.stringify([
    props.sampleTemplates === true, props.userId, props.projectId, props.readerPartyId,
  ])
}

const KIND_LABELS: Record<string, string> = {
  determination: 'Decision',
  requirement_state: 'Requirement',
  question: 'RFI',
  submittal: 'Submittal',
  divergence: 'Divergence',
  construction_stage: '4D Stage',
  issued_artifact: 'PE Sign-Off',
  change_order: 'Change Order',
}

function loadSavedFirmTemplates(key: string): readonly DecisionTemplateItem[] {
  try {
    if (typeof window === 'undefined') return []
    const raw = window.localStorage.getItem(key)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!isReadonlyArray(parsed)) return []
    return parsed.flatMap(value => {
      const item = decisionTemplateItemSchema.safeParse(value)
      return item.success ? [item.data] : []
    })
  } catch {
    return []
  }
}

function saveFirmTemplates(key: string, items: readonly DecisionTemplateItem[]): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(items))
    return true
  } catch {
    return false
  }
}

function hubSectionForKind(kind: RecordKind): ProjectHubSection {
  if (kind === 'question' || kind === 'submittal' || kind === 'divergence') return 'coordination'
  if (kind === 'construction_stage') return 'schedule'
  if (kind === 'change_order') return 'change-orders'
  return 'storybook'
}

function defaultRelationFor(sourceKind: RecordKind, targetKind: RecordKind): string {
  if (sourceKind === 'determination' && targetKind === 'question') return 'decided_from'
  if (sourceKind === 'determination' && targetKind === 'submittal') return 'verifies'
  if (sourceKind === 'divergence') return 'diverges_from'
  if (sourceKind === 'construction_stage') return 'schedules'
  if (sourceKind === 'issued_artifact') return 'seals'
  if (sourceKind === 'question') return 'resolves'
  return 'relates_to'
}

export function UnifiedStorybookBoard(props: UnifiedStorybookBoardProps) {
  const storageKey = libraryKey(props)
  return <ScopedStorybook key={storageKey} {...props} storageKey={storageKey} />
}

function ScopedStorybook({
  storageKey,
  userId,
  sampleTemplates,
  lineageId,
  model,
  readerPartyId,
  canEdit,
  blockedReason,
  submit,
  focusRecordId,
  onFocusRecord,
  onShowInModel,
  onOpenSheet,
}: UnifiedStorybookBoardProps & { storageKey: string }) {
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [showLibrary, setShowLibrary] = useState(false)
  const [showSealForm, setShowSealForm] = useState(false)
  const [customTemplates, setCustomTemplates] = useState<readonly DecisionTemplateItem[]>(() => userId ? loadSavedFirmTemplates(storageKey) : [])
  const [dragSource, setDragSource] = useState<{ readonly id: string; readonly kind: RecordKind; readonly title: string } | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const [editingNotesId, setEditingNotesId] = useState<string | null>(null)
  const [draftPublicNote, setDraftPublicNote] = useState('')
  const [draftPrivateNote, setDraftPrivateNote] = useState('')
  const [attachingEvidenceId, setAttachingEvidenceId] = useState<string | null>(null)
  const [evidencePage, setEvidencePage] = useState('1')
  const [sealType, setSealType] = useState<IssuedArtifactType>('drawing_set')
  const [sealTitle, setSealTitle] = useState('')
  const [sealNumber, setSealNumber] = useState('')
  const [sealBy, setSealBy] = useState('')
  const [sealLicence, setSealLicence] = useState('')
  const [feedback, setFeedback] = useState<string | null>(null)

  const allTemplates = useMemo(() => {
    const byId = new Map<string, DecisionTemplateItem>()
    if (sampleTemplates) {
      for (const t of BUILTIN_FIRM_DECISION_TEMPLATES) byId.set(t.id, t)
    }
    for (const t of customTemplates) byId.set(t.id, t)
    return [...byId.values()]
  }, [customTemplates, sampleTemplates])

  const storybook = useMemo(() => {
    if (!model) return null
    return unifiedStorybook(model, {
      readerPartyId,
      includeLegacyUnownedPrivateNotes: Boolean(readerPartyId),
      includeSuperseded: true,
      limit: 120,
    })
  }, [model, readerPartyId])

  const visibleEntries = useMemo(() => {
    if (!storybook) return []
    const q = search.trim().toLowerCase()
    return storybook.entries.filter((e) => {
      if (kindFilter === 'stale' && e.validity?.state !== 'may_not_hold') return false
      if (kindFilter !== 'all' && kindFilter !== 'stale' && e.kind !== kindFilter) return false
      if (!q) return true
      return (
        e.title.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        e.numberOrKey.toLowerCase().includes(q) ||
        e.author.toLowerCase().includes(q) ||
        (e.publicNote?.toLowerCase().includes(q) ?? false) ||
        e.privateNotes.some((n) => n.text.toLowerCase().includes(q))
      )
    })
  }, [storybook, kindFilter, search])

  const handleDropLink = (target: UnifiedStorybookEntry) => {
    const src = dragSource
    setDragSource(null)
    setDropTargetId(null)
    if (!canEdit || !src || src.id === target.id) return
    const relation = defaultRelationFor(src.kind, target.kind)
    const err = submit(
      {
        type: 'link_records',
        recordId: src.id,
        link: {
          target: { kind: target.kind, id: target.id, ...(target.lineageId ? { lineageId: target.lineageId } : {}) },
          relation,
          note: `Linked via Storybook drag-and-drop (${src.title.slice(0, 48)} → ${target.title.slice(0, 48)})`,
        },
      },
      `link ${src.id} → ${target.id}`,
    )
    setFeedback(err ? `Could not link: ${err}` : `Linked ${src.title} (${relation.replace(/_/g, ' ')}) → ${target.title}`)
  }

  const handleStampTemplate = (tpl: DecisionTemplateItem) => {
    if (!canEdit) return
    const detId = newId('det')
    const firmParty = readerPartyId && readerPartyId !== '*' ? readerPartyId : 'firm:mep-eor'
    const err = submit(
      {
        type: 'record_determination',
        determinationId: detId,
        subject: { kind: 'model' },
        key: tpl.key,
        title: tpl.name,
        value: tpl.defaultValue,
        ...(tpl.unit ? { unit: tpl.unit } : {}),
        reasoning: tpl.reasoning,
        ...(tpl.publicNote ? { publicNote: tpl.publicNote } : {}),
        ...(tpl.firmPrivateNote && readerPartyId && readerPartyId !== '*'
          ? {
              privateNotes: [
                {
                  partyId: firmParty,
                  text: tpl.firmPrivateNote,
                  updatedBy: 'Firm Library',
                  updatedAt: new Date().toISOString(),
                },
              ],
            }
          : {}),
        libraryTemplateRef: { id: tpl.id, revision: tpl.revision, ...(tpl.contentHash ? { contentHash: tpl.contentHash } : {}) },
        decidedBy: 'Project Lead (from Firm Library)',
        decidedAt: new Date().toISOString(),
        ...(tpl.edition ? { edition: tpl.edition } : {}),
        confidence: tpl.confidence,
      },
      `stamp firm decision "${tpl.name}"`,
    )
    setFeedback(err ? err : `Stamped "${tpl.name}" from Firm Decision Library (pinned v${tpl.revision}).`)
  }

  const handleSaveToFirmLibrary = (entry: UnifiedStorybookEntry) => {
    if (!model || !userId || entry.kind !== 'determination') return
    const raw = model.elements[entry.id]
    if (!raw || raw.kind !== 'determination') return
    const det = (raw as DeterminationElement).determination
    const tpl = decisionTemplateFromDetermination(det, {
      name: entry.title,
      discipline: entry.discipline ?? 'general',
      firmPrivateNote: entry.privateNotes.find(n => n.partyId === readerPartyId)?.text,
      tags: ['project-promoted'],
    })
    if (!decisionTemplateItemSchema.safeParse(tpl).success) {
      setFeedback('This decision cannot be saved as a template. Check its title, discipline and reasoning.')
      return
    }
    const next = [...customTemplates.filter((t) => t.id !== tpl.id), tpl]
    if (!saveFirmTemplates(storageKey, next)) {
      setFeedback('Unable to save the template. Check browser storage permissions and space.')
      return
    }
    setCustomTemplates(next)
    setShowLibrary(true)
    setFeedback(`Saved "${tpl.name}" for this project on this device.`)
  }

  const openNoteEditor = (entry: UnifiedStorybookEntry) => {
    setEditingNotesId(entry.id)
    setDraftPublicNote(entry.publicNote ?? '')
    const party = readerPartyId && readerPartyId !== '*' ? readerPartyId : 'firm:mep-eor'
    setDraftPrivateNote(entry.privateNotes.find((n) => n.partyId === party)?.text ?? '')
  }

  const saveNotes = (entry: UnifiedStorybookEntry) => {
    if (!canEdit) return
    const party = readerPartyId && readerPartyId !== '*' ? readerPartyId : 'firm:mep-eor'
    const err = submit(
      {
        type: 'set_record_notes',
        recordId: entry.id,
        publicNote: draftPublicNote.trim() ? draftPublicNote.trim() : null,
        privateNote: {
          partyId: party,
          text: draftPrivateNote.trim() ? draftPrivateNote.trim() : null,
          updatedBy: 'Project User',
          updatedAt: new Date().toISOString(),
        },
      },
      `update notes on ${entry.title}`,
    )
    if (!err) {
      setEditingNotesId(null)
      setFeedback(`Updated public & ${party} private notes on ${entry.numberOrKey}.`)
    } else {
      setFeedback(err)
    }
  }

  const saveEvidence = (entry: UnifiedStorybookEntry, file: Fingerprint) => {
    if (!canEdit) return
    const pageNum = Math.max(1, Number.parseInt(evidencePage, 10) || 1)
    const cleanRef = file.name.trim().replace(/[^A-Za-z0-9_.-]/g, '-') || 'document.pdf'
    const err = submit(
      {
        type: 'attach_record_evidence',
        recordId: entry.id,
        evidence: {
          assetRef: cleanRef,
          digest: file.digest,
          reading: 'direct',
          locator: { kind: 'pdf_page', page: pageNum },
        },
      },
      `attach evidence ${cleanRef} p.${pageNum} to ${entry.numberOrKey}`,
    )
    if (!err) {
      setAttachingEvidenceId(null)
      setFeedback(`Pinned ${cleanRef} (Page ${pageNum}) to ${entry.numberOrKey}.`)
    } else {
      setFeedback(err)
    }
  }

  const canRecord = canEdit && !!model && !!sealBy.trim() && !!sealNumber.trim() && !!sealTitle.trim()
  const submitIssuedSeal = (file: Fingerprint) => {
    if (!canRecord || !model) return
    const artifactId = newId('issued')
    const err = submit(
      {
        type: 'record_issued_artifact',
        artifactId,
        artifact: {
          artifactType: sealType,
          title: sealTitle.trim(),
          issueNumber: sealNumber.trim(),
          lineageId,
          revision: model.revision,
          contentDigest: file.digest,
          sealedBy: sealBy.trim(),
          licenceRef: sealLicence.trim() || undefined,
          sealedAt: new Date().toISOString(),
          publicNote: `Formal PE-issued ${sealType.replace(/_/g, ' ')} sealed at Rev ${model.revision}.`,
        },
      },
      `record PE-issued ${sealNumber}`,
    )
    if (!err) {
      setShowSealForm(false)
      setFeedback(`Recorded PE-sealed ${sealType.replace(/_/g, ' ')} "${sealNumber}" with SHA-384 digest & Reliance pin.`)
    } else {
      setFeedback(err)
    }
  }

  const counts = storybook?.countsByKind ?? {}

  return (
    <div className="flex flex-col gap-4" data-testid="unified-storybook-board">
      {/* Toolbar: Search, Filters, Firm Decision Library, PE Sign-Off */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" aria-hidden />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search decisions, RFIs, notes..."
              className="h-8 pl-8 text-xs"
            />
          </div>
          {(['all', 'determination', 'question', 'submittal', 'divergence', 'construction_stage', 'issued_artifact', 'stale'] as const).map((k) => {
            const count =
              k === 'all'
                ? storybook?.total ?? 0
                : k === 'stale'
                  ? storybook?.staleCount ?? 0
                  : counts[k] ?? 0
            const label = k === 'all' ? 'All' : k === 'stale' ? 'Needs Review' : KIND_LABELS[k] ?? k
            return (
              <Button
                key={k}
                size="sm"
                variant={kindFilter === k ? 'default' : 'outline'}
                className="h-7 px-2 text-xs"
                onClick={() => setKindFilter(k)}
              >
                {label}
                <Badge variant="secondary" className="ml-1.5 h-4 px-1 text-[10px]">
                  {count}
                </Badge>
              </Button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={showLibrary ? 'default' : 'outline'}
            onClick={() => setShowLibrary((v) => !v)}
            data-testid="toggle-firm-decision-library"
          >
            <Library className="size-3.5" data-icon="inline-start" />
            Firm Decision Library ({allTemplates.length})
          </Button>
          <Button
            size="sm"
            variant={showSealForm ? 'default' : 'outline'}
            disabled={!canEdit}
            title={canEdit ? 'Record a PE-sealed drawing set, calculation, or engineering report' : blockedReason}
            onClick={() => setShowSealForm((v) => !v)}
            data-testid="toggle-seal-deliverable"
          >
            <FileCheck2 className="size-3.5" data-icon="inline-start" />
            Record issued deliverable
          </Button>
        </div>
      </div>

      {/* Drag-to-link hint & feedback banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Link2 className="size-3.5 text-primary" aria-hidden />
          <span>
            <strong>Drag &amp; Drop to link:</strong> drag any card handle onto another record to create a typed traceability link (commercial firewall enforced automatically).
          </span>
        </span>
        {feedback && (
          <Badge variant="secondary" className="gap-1 text-[11px]">
            <Sparkles className="size-3" aria-hidden />
            {feedback}
          </Badge>
        )}
      </div>

      {/* Firm Decision Library Drawer */}
      {showLibrary && (
        <div className="rounded-lg border bg-card p-4" data-testid="firm-decision-library-drawer">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                <Library className="size-4 text-primary" aria-hidden />
                Firm Decision Library
              </h2>
              <p className="text-xs text-muted-foreground">
                Templates you save here are stored for this project and user in this browser.
                {sampleTemplates && ' Showcase includes example templates.'}
              </p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setShowLibrary(false)}>
              Close
            </Button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {!allTemplates.length && <p className="text-sm text-muted-foreground md:col-span-2">
              No saved templates. Choose Save to Library on a project decision to reuse it here.
            </p>}
            {allTemplates.map((tpl) => (
              <div key={tpl.id} className="flex flex-col justify-between gap-2 rounded-md border bg-background p-3">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{tpl.name}</span>
                    {sampleTemplates && BUILTIN_FIRM_DECISION_TEMPLATES.includes(tpl) && <Badge variant="secondary">Example</Badge>}
                    <Badge variant="outline" className="text-[10px] capitalize">
                      {tpl.discipline.replace(/_/g, ' ')} · v{tpl.revision}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{tpl.reasoning}</p>
                  {tpl.codeCitations && tpl.codeCitations.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {tpl.codeCitations.map((c) => (
                        <Badge key={c} variant="secondary" className="text-[10px]">
                          {c}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {tpl.firmPrivateNote && readerPartyId && readerPartyId !== '*' && (
                    <div className="mt-1 flex items-start gap-1 rounded bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground">
                      <Lock className="mt-0.5 size-3 shrink-0" aria-hidden />
                      <span>Firm QA note (party-scoped on stamp): {tpl.firmPrivateNote}</span>
                    </div>
                  )}
                </div>
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canEdit}
                    title={canEdit ? 'Stamp this firm decision into the project Storybook' : blockedReason}
                    onClick={() => handleStampTemplate(tpl)}
                  >
                    <Plus className="size-3.5" data-icon="inline-start" />
                    Stamp into Project
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* PE Sign-Off (Issued Deliverable Only) Form */}
      {showSealForm && (
        <div className="rounded-lg border bg-card p-4" data-testid="seal-deliverable-form">
          <div className="mb-3">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <ShieldCheck className="size-4 text-primary" aria-hidden />
              Record an issued deliverable
            </h2>
            <p className="text-xs text-muted-foreground">
              Select an already sealed file to record its SHA-384 digest. This does not sign or verify the document.
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">Deliverable Type</label>
              <Select value={sealType} onValueChange={(v) => setSealType(v as IssuedArtifactType)}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="drawing_set">Issued Record Drawing Set</SelectItem>
                  <SelectItem value="calculation">Formal Engineering Calculation</SelectItem>
                  <SelectItem value="engineering_report">Signed Engineering Report</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">Issue Number</label>
              <Input aria-label="Issue number" value={sealNumber} onChange={(e) => setSealNumber(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">Title</label>
              <Input aria-label="Deliverable title" value={sealTitle} onChange={(e) => setSealTitle(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">Sealed By (PE / RA)</label>
              <Input aria-label="Sealed by" value={sealBy} onChange={(e) => setSealBy(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-muted-foreground">Licence Reference</label>
              <Input aria-label="Licence reference" value={sealLicence} onChange={(e) => setSealLicence(e.target.value)} className="h-8 text-xs" />
            </div>
            <DocumentFingerprint algorithm="SHA-384" label="Sealed file">
              {file => <Button size="sm" className="self-end" disabled={!canRecord || !file} onClick={() => file && submitIssuedSeal(file)}>
                Record PE Seal
              </Button>}
            </DocumentFingerprint>
            <div className="flex items-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setShowSealForm(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Unified Chronological Timeline Cards */}
      {visibleEntries.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">
          No records match the current filters.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {visibleEntries.map((entry) => {
            const focused = focusRecordId === entry.id
            const isDropTarget = dropTargetId === entry.id && dragSource?.id !== entry.id
            return (
              <article
                key={entry.id}
                draggable={canEdit && !entry.commercial}
                onDragStart={(e) => {
                  setDragSource({ id: entry.id, kind: entry.kind, title: entry.title })
                  e.dataTransfer.effectAllowed = 'link'
                }}
                onDragEnd={() => {
                  setDragSource(null)
                  setDropTargetId(null)
                }}
                onDragOver={(e) => {
                  if (!dragSource || dragSource.id === entry.id) return
                  e.preventDefault()
                  setDropTargetId(entry.id)
                }}
                onDragLeave={() => {
                  if (dropTargetId === entry.id) setDropTargetId(null)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  handleDropLink(entry)
                }}
                className={`rounded-lg border bg-card p-4 transition-colors ${
                  isDropTarget
                    ? 'border-primary bg-primary/5 ring-2 ring-primary/40'
                    : focused
                      ? 'border-primary/60 bg-primary/5 ring-1 ring-primary/30'
                      : ''
                }`}
                data-testid={`unified-storybook-card-${entry.id}`}
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    {canEdit && !entry.commercial && (
                      <span className="mt-0.5 cursor-grab text-muted-foreground" title="Drag onto another card to link">
                        <GripVertical className="size-4" aria-hidden />
                      </span>
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={entry.kind === 'issued_artifact' ? 'default' : 'secondary'} className="text-[10px]">
                          {KIND_LABELS[entry.kind] ?? entry.kind}
                        </Badge>
                        <span className="font-mono text-[11px] text-muted-foreground">{entry.numberOrKey}</span>
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {entry.status.replace(/_/g, ' ')}
                        </Badge>
                        {entry.lineageId && (
                          <Badge variant="outline" className="font-mono text-[10px]">
                            branch:{entry.lineageId}
                          </Badge>
                        )}
                        {entry.libraryTemplateRef && (
                          <Badge variant="secondary" className="gap-1 text-[10px]">
                            <BookOpen className="size-2.5" aria-hidden />
                            Firm Library v{entry.libraryTemplateRef.revision}
                          </Badge>
                        )}
                        {entry.validity?.state === 'holds' && (
                          <Badge variant="secondary" className="gap-1 text-[10px]">
                            <CheckCircle2 className="size-2.5 text-primary" aria-hidden />
                            Reliance holds
                          </Badge>
                        )}
                        {entry.validity?.state === 'may_not_hold' && (
                          <Badge variant="destructive" className="gap-1 text-[10px]" title={entry.validity.words}>
                            <AlertTriangle className="size-2.5" aria-hidden />
                            May no longer hold
                          </Badge>
                        )}
                      </div>
                      <h3 className="mt-1 text-sm font-semibold">{entry.title}</h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">{entry.summary}</p>
                      {entry.validity?.state === 'may_not_hold' && (
                        <p className="mt-1 text-[11px] font-medium text-destructive">{entry.validity.words}</p>
                      )}
                    </div>
                  </div>

                  {/* Action Controls */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {entry.elementIds.length > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => onShowInModel(entry.elementIds, entry.title)}
                      >
                        <Focus className="size-3" data-icon="inline-start" />
                        Focus {entry.elementIds.length} in 3D
                      </Button>
                    )}
                    {canEdit && !entry.commercial && (
                      <>
                        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => openNoteEditor(entry)}>
                          Notes
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => setAttachingEvidenceId(attachingEvidenceId === entry.id ? null : entry.id)}
                        >
                          <Paperclip className="size-3" data-icon="inline-start" />
                          Evidence
                        </Button>
                      </>
                    )}
                    {entry.kind === 'determination' && userId && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        title="Save this decision to your reusable Firm Decision Library"
                        onClick={() => handleSaveToFirmLibrary(entry)}
                      >
                        <BookmarkPlus className="size-3" data-icon="inline-start" />
                        Save to Library
                      </Button>
                    )}
                  </div>
                </div>

                {/* Public & Party-Scoped Private Notes */}
                {(entry.publicNote || entry.privateNotes.length > 0) && (
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {entry.publicNote && (
                      <div className="rounded-md border bg-background px-3 py-2 text-xs">
                        <div className="mb-0.5 flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          <Globe className="size-3" aria-hidden />
                          Public Rationale (permit-safe)
                        </div>
                        <p>{entry.publicNote}</p>
                      </div>
                    )}
                    {entry.privateNotes.map((pn) => (
                      <div key={`${pn.partyId}-${pn.text}`} className="rounded-md border border-dashed bg-muted/40 px-3 py-2 text-xs">
                        <div className="mb-0.5 flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          <Lock className="size-3" aria-hidden />
                          Private ({pn.partyId})
                        </div>
                        <p>{pn.text}</p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Inline Note Editor */}
                {editingNotesId === entry.id && (
                  <div className="mt-3 grid gap-2 rounded-md border bg-muted/20 p-3 md:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-medium">Public Rationale (visible across firms &amp; exports)</label>
                      <Input value={draftPublicNote} onChange={(e) => setDraftPublicNote(e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-medium">
                        Firm Private QA Note ({readerPartyId && readerPartyId !== '*' ? readerPartyId : 'firm:mep-eor'} only)
                      </label>
                      <Input value={draftPrivateNote} onChange={(e) => setDraftPrivateNote(e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="flex items-center gap-2 md:col-span-2">
                      <Button size="sm" onClick={() => saveNotes(entry)}>
                        Save Notes
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditingNotesId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}

                {/* Inline Evidence Attachment */}
                {attachingEvidenceId === entry.id && (
                  <div className="mt-3 flex flex-wrap items-end gap-2 rounded-md border bg-muted/20 p-3">

                    <div className="flex flex-col gap-1">
                      <label className="text-[11px] font-medium">PDF Page</label>
                      <Input value={evidencePage} onChange={(e) => setEvidencePage(e.target.value)} className="h-8 w-20 text-xs" />
                    </div>
                    <DocumentFingerprint algorithm="SHA-256" label="Evidence PDF">
                      {file => <Button size="sm" disabled={!canEdit || !file} onClick={() => file && saveEvidence(entry, file)}>
                        Attach Digest Pin
                      </Button>}
                    </DocumentFingerprint>
                    <Button size="sm" variant="ghost" onClick={() => setAttachingEvidenceId(null)}>
                      Cancel
                    </Button>
                  </div>
                )}

                {/* Linked Records, Drawing Sheets & Pinned Evidence Chips */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-2.5 text-[11px]">
                  <span className="text-muted-foreground">
                    {entry.author}
                    {entry.timestamp ? ` · ${entry.timestamp.slice(0, 10)}` : ''}
                  </span>

                  {entry.sheets.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-muted-foreground">Sheets:</span>
                      {entry.sheets.slice(0, 5).map((s) => (
                        <Button
                          key={s.sheetId}
                          size="sm"
                          variant="secondary"
                          className="h-5 px-1.5 font-mono text-[10px]"
                          onClick={() => onOpenSheet(s.sheetId)}
                        >
                          {s.sheetNumber}
                        </Button>
                      ))}
                    </div>
                  )}

                  {entry.evidence.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-muted-foreground">Evidence:</span>
                      {entry.evidence.map((ev, idx) => (
                        <Badge key={`${ev.assetRef}-${idx}`} variant="outline" className="gap-1 font-mono text-[10px]">
                          <FileText className="size-2.5" aria-hidden />
                          {ev.assetRef} · {documentLocatorWords(ev)}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {entry.links.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-muted-foreground">Linked:</span>
                      {entry.links.slice(0, 6).map((lnk) => (
                        <Button
                          key={`${lnk.direction}-${lnk.relation}-${lnk.targetId}`}
                          size="sm"
                          variant="outline"
                          className="h-5 gap-1 px-1.5 text-[10px]"
                          title={lnk.note ?? `${lnk.relation} ${lnk.targetTitle}`}
                          onClick={() => onFocusRecord?.(hubSectionForKind(lnk.targetKind), lnk.targetId)}
                        >
                          <Link2 className="size-2.5" aria-hidden />
                          <span className="text-muted-foreground">{lnk.relation.replace(/_/g, ' ')}:</span>
                          <span>{lnk.targetTitle.slice(0, 32)}</span>
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
