'use client'

import { useMemo, useState } from 'react'
import { z } from 'zod'
import { hubChangeOrderMoves } from '../../contracts/bim/change-orders/model'
import { hasConsistentOrderStatus, hasDistinctOrderIds, savedIdSchema } from '../../contracts/bim/change-orders/schemas'
import { readAnswer } from '../../contracts/read-answer'
import { openChangeOrderBodyFrom, setChangeOrderStatusFrom, type ChangeOrderAction } from '../../contracts/bim/change-orders/client'
import { Alert, AlertDescription } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { Textarea } from '../../ui/textarea'
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  DollarSign,
  FilePlus2,
  Focus,
  Lock,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import type { ModelState, QuantityDelta } from '@permitzip/bim-kernel'
import type { EditorChangeOrdersPort } from '@permitzip/bim-editor-host'
import type { ProjectHubSection } from '../views-sheets/types'
import { HubLoadError, useHubRead, type HubLoadState } from './HubRead'
import { PriceDeltaWith } from '../change-orders/PriceDeltaWith'

/**
 * One quantity line of a change order. A shared record carries quantities and
 * scope only, never a rate: each reader prices it with their own book.
 */
export interface HubQuantityDeltaRow {
  readonly csiCode: string
  readonly description: string
  /** The change, in `unit` (negative: less). */
  readonly deltaQty: number
  /** bim-units code ("ft", "ea", "h"). */
  readonly unit: string
  /** The classification system `csiCode` belongs to ("firm:csi_2018"); without it the line can't meet a rate. */
  readonly system?: string | null
  /** The `qto.*` measure the quantity is ("qto.length"); without it the line can't meet a rate. */
  readonly measure?: string | null
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n)
}

/** The rows as kernel quantity deltas, so `PriceDeltaWith` prices them; a row missing its system or measure is listed as unpriced. */
export function hubRowsAsQuantityDeltas(rows: readonly HubQuantityDeltaRow[]): QuantityDelta[] {
  return rows.map((r) => ({
    group: r.system ? `code:${r.system}:${r.csiCode}` : `uncoded:${r.csiCode}`,
    measure: r.measure ?? 'unmeasured',
    unit: r.unit,
    delta: r.deltaQty,
    label: `${signed(r.deltaQty)} ${r.unit} of ${r.csiCode} (${r.description})`,
  }))
}

export interface HubChangeOrderRow {
  readonly id: string
  readonly number?: string | null
  /** `construction_co` or `design_asr`; none reads as a construction change order. */
  readonly contractTrack?: string | null
  readonly title: string
  readonly description?: string | null
  readonly status: string
  readonly statusWords: string
  readonly iOpenedIt?: boolean
  readonly iAmAddressee?: boolean
  readonly canReviewScope?: boolean
  readonly targetWords: string
  readonly addressee?: { readonly label?: string | null } | null
  readonly openedByLabel?: string | null
  readonly citation?: string | null
  readonly linkedRecordIds?: readonly string[] | null
  readonly elementIds?: readonly string[] | null
  readonly quantityDeltas?: readonly HubQuantityDeltaRow[] | null
}

interface ChangeOrderEventRow {
  readonly from?: string | null
  readonly to: string
  readonly reason?: string | null
  readonly citation?: string | null
  readonly at: string
}

const words = z.string().nullish()
const ids = z.array(z.string()).nullish()

const hubOrdersSchema = z.looseObject({
  modelId: words,
  powers: z.looseObject({ canOpen: z.boolean(), onProject: z.boolean() }).optional(),
  orders: z.array(z.looseObject({
    id: savedIdSchema.shape.id,
    iOpenedIt: z.boolean().optional(),
    iAmAddressee: z.boolean().optional(),
    canReviewScope: z.boolean().optional(),
    number: words,
    contractTrack: words,
    title: z.string(),
    description: words,
    status: z.string(),
    statusKnown: words,
    statusWords: z.string(),
    targetWords: z.string(),
    addressee: z.looseObject({ label: words }).nullish(),
    openedByLabel: words,
    citation: words,
    linkedRecordIds: ids,
    elementIds: ids,
    quantityDeltas: z.array(z.looseObject({
      csiCode: z.string(),
      description: z.string(),
      deltaQty: z.number(),
      unit: z.string(),
      system: words,
      measure: words,
    })).nullish(),
  }).refine(hasConsistentOrderStatus, 'contradictory change order status')).refine(hasDistinctOrderIds, 'ambiguous change order id'),
})

const historySchema = (id: string): z.ZodType<{ readonly events: readonly ChangeOrderEventRow[] }> =>
  z.looseObject({
    order: z.looseObject({ id: z.literal(id) }),
    events: z.array(z.looseObject({ from: words, to: z.string(), reason: words, citation: words, at: z.string() })),
  })

/** The hub reads the list on its own: a host may add tracks, quantities and links to an order, or leave them out. */
export async function fetchHubChangeOrders(port: EditorChangeOrdersPort, projectId: string, signal: AbortSignal) {
  const { orders, modelId, powers } = await readAnswer(port.list({ projectId }, { signal }), hubOrdersSchema, 'load change orders')
  return { orders, canOpen: powers?.onProject === true && powers.canOpen && modelId !== null }
}

type ActingRole = 'owner' | 'gc' | 'eor'
function stepIndexFor(status: string): number {
  if (status === 'draft') return 0
  if (status === 'sent') return 1
  if (status === 'eor_reviewed') return 2
  if (status === 'accepted' || status === 'refused' || status === 'no_cost') return 3
  return 1
}

interface HubProps {
  projectId: string
  model: ModelState | null
  port: EditorChangeOrdersPort | undefined
  orders: readonly HubChangeOrderRow[]
  canOpen?: boolean
  /** How the list stands; `orders` is empty unless it is ready. */
  loadState?: HubLoadState
  onOrdersChanged: () => void
  onShowInModel: (elementIds: readonly string[], label: string) => void
  onFocusRecord: (section: ProjectHubSection, recordId: string) => void
}

const READY: HubLoadState = { status: 'ready', refreshing: false }

// A delayed reply or typed draft from one project must never be shown in another project.
export function ChangeOrdersHubSection(props: HubProps) {
  return <ProjectOrders key={props.projectId} {...props} />
}

function ProjectOrders({
  projectId,
  model,
  port,
  orders,
  canOpen = false,
  loadState = READY,
  onOrdersChanged,
  onShowInModel,
  onFocusRecord,
}: HubProps) {
  const [trackFilter, setTrackFilter] = useState<'all' | 'construction_co' | 'design_asr'>('all')
  const [actingRole, setActingRole] = useState<ActingRole>('owner')
  const [selectedId, setSelectedId] = useState<string | null>(orders[0]?.id ?? null)
  const [decisions, setDecisions] = useState(() => new Map<string, { note: string; error?: string }>())
  const [busy, setBusy] = useState(false)
  const [openError, setOpenError] = useState<string | null>(null)
  const [composerOpen, setComposerOpen] = useState(false)
  const [newTrack, setNewTrack] = useState<'construction_co' | 'design_asr'>('construction_co')
  const [newTitle, setNewTitle] = useState('')
  const [newScope, setNewScope] = useState('')
  const [newCitation, setNewCitation] = useState('')
  const [newDesc, setNewDesc] = useState('')

  const filtered = useMemo(
    () =>
      orders.filter((o) => {
        if (trackFilter === 'all') return true
        return (o.contractTrack ?? 'construction_co') === trackFilter
      }),
    [orders, trackFilter],
  )

  const selected = useMemo(
    () => filtered.find((o) => o.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  )

  const decisionKey = actingRole + '/' + selected?.id
  const decision = decisions.get(decisionKey)
  const actionNote = decision?.note ?? ''
  function saveDecision(note: string, error?: string) {
    setDecisions((current) => {
      const next = new Map(current)
      if (note || error) next.set(decisionKey, { note, ...(error ? { error } : {}) })
      else next.delete(decisionKey)
      return next
    })
  }

  const shownId = selected?.id ?? null
  const shownStatus = selected?.status ?? null
  const history = useHubRead(
    useMemo(() => {
      // A new status means a new entry in the history.
      void shownStatus
      if (!port || shownId === null) return null
      return async (signal: AbortSignal) => (await readAnswer(port.read({ projectId, id: shownId }, { signal }), historySchema(shownId), "load this change order's history")).events
    }, [port, projectId, shownId, shownStatus]),
  )
  const events = history.data ?? []

  // Until the list is back, the order on screen may already have been decided.
  const locked = busy || loadState.status !== 'ready' || loadState.refreshing
  const moves = selected ? hubChangeOrderMoves(selected) : []

  async function transition(nextStatus: ChangeOrderAction, defaultReason: string) {
    if (!selected || locked || !moves.includes(nextStatus)) return
    const { id, citation } = selected
    setBusy(true)
    saveDecision(actionNote)
    try {
      await setChangeOrderStatusFrom(port, projectId, id, {
        status: nextStatus,
        reason: actionNote.trim() || defaultReason,
        citation: citation ?? undefined,
      })
      saveDecision('')
    } catch (err) {
      saveDecision(actionNote, err instanceof Error ? err.message : "Couldn't update the change order. Try again.")
      return
    } finally {
      setBusy(false)
    }
    onOrdersChanged()
  }

  async function createOrder() {
    if (locked || !canOpen || !newTitle.trim()) return
    setBusy(true)
    setOpenError(null)
    try {
      const openedByLabel =
        newTrack === 'design_asr'
          ? 'Design Firm (EOR)'
          : actingRole === 'owner'
            ? 'Owner / Developer (RFP / PR)'
            : 'General Contractor (GC)'
      const body = {
        contractTrack: newTrack,
        title: newTitle.trim(),
        targetWords: newScope.trim() || 'Model scope delta (working revision)',
        description: newDesc.trim() || 'Quantity-only commercial scope envelope; priced privately per party.',
        citation: newCitation.trim() || undefined,
        openedByLabel,
        addressee: {
          kind: 'organization',
          id: '00000000-0000-4000-8000-000000000001',
          label: 'Owner / Developer',
        },
      }
      const created = await openChangeOrderBodyFrom(port, projectId, body)
      setNewTitle('')
      setNewScope('')
      setNewCitation('')
      setNewDesc('')
      setComposerOpen(false)
      setSelectedId(created.id)
    } catch (err) {
      setOpenError(err instanceof Error ? err.message : "Couldn't open the change order. Try again.")
      return
    } finally {
      setBusy(false)
    }
    onOrdersChanged()
  }

  const liveElementIds = useMemo(() => {
    if (!selected?.elementIds?.length || !model) return []
    return selected.elementIds.filter((id) => {
      const el = model.elements[id]
      return Boolean(el && !('deleted' in el && el.deleted))
    })
  }, [model, selected])

  const quantityDeltas = useMemo(() => hubRowsAsQuantityDeltas(selected?.quantityDeltas ?? []), [selected])

  const activeStep = selected ? stepIndexFor(selected.status) : 0
  const isDesignAsr = (selected?.contractTrack ?? 'construction_co') === 'design_asr'

  return (
    <section className="flex flex-col gap-5" data-testid="hub-section-change-orders">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div className="max-w-3xl">
          <h1 className="text-lg font-semibold">Change Orders &amp; Additional Services</h1>
          <p className="text-xs text-muted-foreground">
            A design change is never automatically a change order. Shared records hold <strong>quantities &amp; scope only</strong> — each party evaluates dollars privately with its own cost book.
            <strong> Construction COs (Owner ↔ GC)</strong> stay strictly separate from <strong>Additional Services (Owner ↔ Design Firm)</strong>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-xs">
            <span className="text-[11px] font-medium text-muted-foreground">Acting as:</span>
            <Select value={actingRole} onValueChange={(v) => setActingRole(v as ActingRole)}>
              <SelectTrigger className="h-6 w-48 border-0 bg-transparent px-1 text-xs shadow-none" data-testid="co-role-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="owner">Owner (Approver)</SelectItem>
                <SelectItem value="gc">General Contractor (Prices CO)</SelectItem>
                <SelectItem value="eor">Engineer of Record (Reviews Scope)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button size="sm" disabled={busy || (!composerOpen && (locked || !canOpen))} onClick={() => setComposerOpen((v) => !v)} data-testid="co-toggle-new">
            <FilePlus2 className="size-3.5" data-icon="inline-start" />
            {composerOpen ? 'Close Form' : 'New PCO / ASR'}
          </Button>
        </div>
      </div>

      {/* Inline New PCO / ASR Form (Zero Modals!) */}
      {composerOpen && (
        <fieldset disabled={locked || !canOpen} className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4" data-testid="co-inline-composer">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold">Open New Commercial Record</div>
            <div className="flex gap-1.5">
              <Button
                size="sm"
                variant={newTrack === 'construction_co' ? 'default' : 'outline'}
                onClick={() => setNewTrack('construction_co')}
              >
                Construction PCO (Owner ↔ GC)
              </Button>
              <Button
                size="sm"
                variant={newTrack === 'design_asr' ? 'default' : 'outline'}
                onClick={() => setNewTrack('design_asr')}
              >
                Additional Services (Owner ↔ Design Firm)
              </Button>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <Input
              placeholder={newTrack === 'design_asr' ? 'Title (e.g., ASR-002 — Site Yard Redesign)' : 'Title (e.g., PCO-002 — Routing Revision per RFI-102)'}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <Input
              placeholder="Model scope / revision range (e.g., Bulletin ASI-003)"
              value={newScope}
              onChange={(e) => setNewScope(e.target.value)}
            />
            <Input
              placeholder="Citations (e.g., RFI-101 / Sheet E-152)"
              value={newCitation}
              onChange={(e) => setNewCitation(e.target.value)}
            />
          </div>
          <Textarea
            rows={2}
            placeholder="Describe technical scope change (quantities only — never write private pricing into the shared scope)..."
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
          />
          {openError ? (
            <Alert variant="destructive" data-testid="co-open-error">
              <AlertDescription>{openError}</AlertDescription>
            </Alert>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setComposerOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" disabled={locked || !canOpen || !newTitle.trim()} onClick={() => void createOrder()}>
              Create {newTrack === 'design_asr' ? 'Additional Services Draft' : 'Construction PCO Draft'}
            </Button>
          </div>
        </fieldset>
      )}

      {/* Contract Track Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all', label: loadState.status === 'ready' ? `All Records (${orders.length})` : 'All Records' },
            { id: 'construction_co', label: 'Construction COs (Owner ↔ GC)' },
            { id: 'design_asr', label: 'Additional Services (Owner ↔ Design Firm)' },
          ] as const
        ).map((tab) => (
          <Button
            key={tab.id}
            size="sm"
            variant={trackFilter === tab.id ? 'default' : 'outline'}
            onClick={() => setTrackFilter(tab.id)}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      {/* Inline Master / Detail Split (NO nested modal popups!) */}
      {loadState.status === 'error' ? (
        <HubLoadError title="Change orders didn’t load" message={loadState.message} onRetry={onOrdersChanged} />
      ) : loadState.status === 'loading' ? (
        <p role="status" className="rounded-lg border p-6 text-sm text-muted-foreground">Loading change orders…</p>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border p-6 text-sm text-muted-foreground">
          No commercial records in this track yet.{canOpen && <> Click <strong>New PCO / ASR</strong> above to open one.</>}
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left Master List */}
          <div className="flex flex-col gap-2.5 lg:col-span-5">
            {filtered.map((co) => {
              const isSelected = selected?.id === co.id
              const track = co.contractTrack ?? 'construction_co'
              return (
                <Button
                  key={co.id}
                  type="button"
                  variant="ghost"
                  onClick={() => setSelectedId(co.id)}
                  className={`h-auto w-full flex-col items-stretch gap-1.5 whitespace-normal rounded-lg border p-3.5 text-left transition-colors ${
                    isSelected ? 'border-primary bg-primary/5 ring-1 ring-primary/40 hover:bg-primary/5' : 'bg-card hover:bg-muted/40'
                  }`}
                  data-testid={`co-list-item-${co.id}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge variant={track === 'design_asr' ? 'outline' : 'secondary'} className="text-[10px]">
                      {track === 'design_asr' ? 'Additional Services (Owner ↔ Design)' : 'Construction CO (Owner ↔ GC)'}
                    </Badge>
                    <Badge
                      variant={
                        co.status === 'accepted'
                          ? 'default'
                          : co.status === 'refused'
                            ? 'destructive'
                            : 'outline'
                      }
                      className="text-[10px]"
                    >
                      {co.statusWords}
                    </Badge>
                  </div>
                  <div className="text-sm font-semibold leading-snug">{co.title}</div>
                  <div className="text-[11px] font-normal text-muted-foreground">
                    Opened by <strong>{co.openedByLabel ?? 'Party'}</strong> → Addressed to <strong>{co.addressee?.label ?? 'Owner'}</strong>
                  </div>
                  <div className="text-[11px] font-normal text-muted-foreground">{co.targetWords}</div>
                </Button>
              )
            })}
          </div>

          {/* Right Inline Detail Panel */}
          {selected && (
            <div className="flex flex-col gap-4 rounded-lg border bg-card p-5 lg:col-span-7" data-testid="co-inline-detail">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
                <div>
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <Badge variant={isDesignAsr ? 'outline' : 'secondary'}>
                      {isDesignAsr ? 'Owner ↔ Design Firm (ASR)' : 'Owner ↔ GC (Construction CO)'}
                    </Badge>
                    <Badge variant={selected.status === 'accepted' ? 'default' : selected.status === 'refused' ? 'destructive' : 'outline'}>
                      {selected.statusWords}
                    </Badge>
                  </div>
                  <h2 className="text-base font-semibold">{selected.title}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Opened by <strong>{selected.openedByLabel ?? 'Unknown'}</strong> · Addressed to{' '}
                    <strong>{selected.addressee?.label ?? 'Owner'}</strong> · Scope: {selected.targetWords}
                  </p>
                </div>
                {liveElementIds.length > 0 && (
                  <Button size="sm" variant="outline" onClick={() => onShowInModel(liveElementIds, selected.title)}>
                    <Focus className="size-3.5" data-icon="inline-start" />
                    Focus {liveElementIds.length} in 3D
                  </Button>
                )}
              </div>

              {/* 4-Step Workflow Bar: Who Opens → Who Prices → Who Reviews → Who Approves */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="co-workflow-stepper">
                {(isDesignAsr
                  ? [
                      { label: '1. Scope Change', who: 'Owner / EOR' },
                      { label: '2. Fee Proposal', who: 'Design Firm' },
                      { label: '3. Scope Check', who: 'PM / Owner Rep' },
                      { label: '4. Execution', who: 'Owner Approves' },
                    ]
                  : [
                      { label: '1. Design Bulletin', who: 'EOR (0 Dollars)' },
                      { label: '2. Private Pricing', who: 'GC Submits PCO' },
                      { label: '3. Tech Review', who: 'EOR Checks Qty' },
                      { label: '4. Approval', who: 'Owner Executes' },
                    ]
                ).map((step, i) => {
                  const done = i < activeStep
                  const current = i === activeStep
                  return (
                    <div
                      key={step.label}
                      className={`rounded-md border px-2.5 py-2 text-xs ${
                        current
                          ? 'border-primary bg-primary/10'
                          : done
                            ? 'border-border bg-muted/40'
                            : 'border-dashed text-muted-foreground'
                      }`}
                    >
                      <div className="font-semibold">{step.label}</div>
                      <div className="text-[10px] text-muted-foreground">{step.who}</div>
                    </div>
                  )
                })}
              </div>

              {selected.description && <p className="text-xs leading-relaxed text-foreground/90">{selected.description}</p>}

              {/* Linked Engineering Records (Commercial Firewall: read-only one-way citations) */}
              {(selected.linkedRecordIds?.length ?? 0) > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-medium text-muted-foreground">Cited engineering records:</span>
                  {selected.linkedRecordIds!.map((rid) => (
                    <Button
                      key={rid}
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() =>
                        onFocusRecord(
                          rid.startsWith('q-') || rid.startsWith('sub-') || rid.startsWith('div-') ? 'coordination' : 'storybook',
                          rid,
                        )
                      }
                    >
                      <BookOpen className="size-3" data-icon="inline-start" />
                      {rid}
                    </Button>
                  ))}
                </div>
              )}

              {/* Quantity Deltas + Private In-Browser Cost Book Pricing */}
              <div className="flex flex-col gap-2.5 rounded-md border bg-muted/20 p-3.5" data-testid="co-quantity-pricing">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <DollarSign className="size-3.5 text-primary" aria-hidden />
                    Quantity Deltas &amp; Private Price Evaluation
                  </div>
                  <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Lock className="size-2.5" aria-hidden />
                    Priced in your browser with a price book you can read — never written into the shared BIM model.
                  </div>
                </div>

                {quantityDeltas.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No itemized quantity deltas attached to this draft yet. Open 5D Pricing &amp; Bids to run a CSI takeoff delta.
                  </p>
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>CSI Code</TableHead>
                          <TableHead>Scope Item</TableHead>
                          <TableHead className="text-right">Qty Delta</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {selected.quantityDeltas!.map((row, idx) => (
                          <TableRow key={`${row.csiCode}-${idx}`}>
                            <TableCell className="font-mono text-xs">{row.csiCode}</TableCell>
                            <TableCell className="text-xs">{row.description}</TableCell>
                            <TableCell className="text-right font-mono text-xs">
                              {signed(row.deltaQty)} {row.unit}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <PriceDeltaWith projectId={projectId} deltas={quantityDeltas} />
                  </>
                )}
              </div>

              {/* Role-Aware Action Bar */}
              <div className="flex flex-col gap-2 rounded-md border p-3">
                <div className="text-xs font-semibold">
                  Actions for active role:{' '}
                  <span className="text-primary">
                    {actingRole === 'owner'
                      ? 'Owner (Final Approver)'
                      : actingRole === 'gc'
                        ? 'General Contractor (Submits Pricing)'
                        : 'Engineer of Record (Technical Scope Reviewer)'}
                  </span>
                </div>
                <Input
                  placeholder="Optional review note or basis for decision..."
                  value={actionNote}
                  disabled={locked || moves.length === 0}
                  onChange={(e) => saveDecision(e.target.value)}
                />
                {decision?.error ? (
                  <Alert variant="destructive" data-testid="co-decision-error">
                    <AlertDescription>{decision.error}</AlertDescription>
                  </Alert>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {(actingRole === 'gc' || (isDesignAsr && actingRole === 'eor')) && moves.includes('sent') && (
                    <Button
                      size="sm"
                      disabled={locked}
                      onClick={() => void transition('sent', 'Submitted private pricing proposal for review')}
                    >
                      <ArrowRight className="size-3.5" data-icon="inline-start" />
                      Submit Proposal for Review
                    </Button>
                  )}
                  {actingRole === 'eor' && !isDesignAsr && moves.includes('eor_reviewed') && (
                    <Button
                      size="sm"
                      disabled={locked}
                      onClick={() => void transition('eor_reviewed', 'EOR verified quantity delta against referenced scope')}
                    >
                      <ShieldCheck className="size-3.5" data-icon="inline-start" />
                      Record EOR Technical Review
                    </Button>
                  )}
                  {actingRole === 'owner' && moves.includes('accepted') && (
                    <>
                      <Button
                        size="sm"
                        disabled={locked}
                        onClick={() => void transition('accepted', 'Owner executed Change Order')}
                      >
                        <CheckCircle2 className="size-3.5" data-icon="inline-start" />
                        Approve &amp; Execute CO
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={locked}
                        onClick={() => void transition('no_cost', 'Closed at no cost impact — within base contract scope')}
                      >
                        Mark No Cost
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={locked}
                        onClick={() => void transition('refused', 'Owner declined proposed change order')}
                      >
                        <XCircle className="size-3.5" data-icon="inline-start" />
                        Refuse
                      </Button>
                    </>
                  )}
                  {actingRole !== 'owner' && moves.includes('accepted') && selected.status === 'eor_reviewed' && (
                    <span className="self-center text-xs text-muted-foreground">
                      Switch &quot;Acting as&quot; to <strong>Owner</strong> above to execute or refuse this reviewed CO.
                    </span>
                  )}
                </div>
              </div>

              {/* Audit Trail */}
              {history.state.status === 'error' && <HubLoadError title="This change order’s history didn’t load" message={history.state.message} onRetry={history.reload} />}
              {events.length > 0 && (
                <div className="border-t pt-3">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Audit History
                  </div>
                  <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                    {events.map((ev, idx) => (
                      <div key={idx}>
                        <span className="font-mono text-[11px]">{new Date(ev.at).toLocaleString()}</span> ·{' '}
                        <strong className="text-foreground">{ev.to.replace(/_/g, ' ')}</strong>{ev.reason ? `: ${ev.reason}` : ''}
                        {ev.citation ? ` (${ev.citation})` : ''}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
