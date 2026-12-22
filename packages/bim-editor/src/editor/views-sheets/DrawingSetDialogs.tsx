'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, Download, Plus, Printer, Stamp, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { elementsOfKind, scaleLabel, unitSystemOf, setOrder, sheetPaperSize, type ModelState, type Sheet, type SheetRevision } from '@permitzip/bim-kernel'
import {
  Badge, Dialog as SetDialog, DialogContent as SetDialogContent, DialogDescription as SetDialogDescription,
  DialogFooter as SetDialogFooter, DialogHeader as SetDialogHeader, DialogTitle as SetDialogTitle,
} from '@permitzip/bim-ui'
import { DEFAULT_LINT_CONFIG, LintEngine } from '@permitzip/bim-lint'
import { requireAddOns } from '../../contracts/building-model/add-ons'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '../../ui/field'
import { Input } from '../../ui/input'
import { Spinner } from '../../ui/spinner'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'
import { usePortalContainer } from '../../ui/overlay-boundary'
import { nextRevisionNumber, revisionTableProblem, sheetLayoutCommand } from '../../contracts/building-model/sheet-commands'
import type { IssueSetResult, PrintSetResult, SetSheetPage } from '../../contracts/bim/drawing-set-results'
import { fetchSetStatusFrom, issueSetFrom, printSetFrom, type SetStatus } from './drawing-set-client'
import type { SubmitCommand } from './types'
import { useEditorHost, useOptionalEditorHost } from '@permitzip/bim-editor/host'
import { IssueBlockedNotice } from '../code-change/IssueBlockedNotice'
import { isoSheetPaperLabel } from './sheet-paper-label'

/**
 * A person's drawing-set workflow in Views & Sheets: arrange a sheet's views,
 * keep its revision table, print the set and issue it. Arrange and the
 * revision table send the same kernel commands as the agent's
 * bim_auto_layout_sheet and bim_set_sheet_properties; Print set and Issue set
 * run on the server through the agent's own print and issue path.
 */

const IN = 25.4
const today = () => new Date().toISOString().slice(0, 10)

/** Refusal shown in the dialog, or null when the edit went through. */
type Submit = SubmitCommand

// ── Arrange views ────────────────────────────────────────────────────────────

export function ArrangeSheetDialog({ model, sheet, onCancel, submit }: { model: ModelState; sheet: Sheet; onCancel: () => void; submit: Submit }) {
  const [mode, setMode] = useState<'pack' | 'grid'>('pack')
  const [columns, setColumns] = useState('2')
  const [gapIn, setGapIn] = useState('0.5')
  const [fitScales, setFitScales] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const gap = Number(gapIn)
  const cols = Number(columns)
  const valid = Number.isFinite(gap) && gap >= 0 && gap <= 4 && (mode === 'pack' || (Number.isInteger(cols) && cols >= 1 && cols <= 12))
  const plan = useMemo(() => {
    if (!valid) return null
    try {
      return sheetLayoutCommand(model, sheet.id, { mode, gapMm: gap * IN, fitScales, ...(mode === 'grid' ? { columns: cols } : {}) })
    } catch (err) {
      console.error('[ArrangeSheetDialog] working out the layout failed', { sheetId: sheet.id, err })
      return null
    }
  }, [model, sheet.id, mode, gap, cols, fitScales, valid])
  const apply = () => {
    if (!plan?.command) return
    const refusal = submit(plan.command, `arrange the views on ${sheet.number}`)
    if (refusal) setError(refusal)
    else {
      toast(`${sheet.number} arranged. Ctrl+Z puts the views back.`)
      onCancel()
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent data-testid="arrange-sheet-dialog">
        <DialogHeader>
          <DialogTitle>Arrange views on {sheet.number}</DialogTitle>
          <DialogDescription>Places every view and schedule inside the border and left of the title block, with room for each view&apos;s title. Same sheet, same answer every time.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel>Arrangement</FieldLabel>
            <ToggleGroup type="single" variant="outline" value={mode} onValueChange={(v) => (v === 'pack' || v === 'grid') && setMode(v)}>
              <ToggleGroupItem value="pack">Rows, in order</ToggleGroupItem>
              <ToggleGroupItem value="grid">Even grid</ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {mode === 'grid' && (
              <Field>
                <FieldLabel htmlFor="ar-cols">Columns</FieldLabel>
                <Input id="ar-cols" inputMode="numeric" value={columns} onChange={(e) => setColumns(e.target.value)} />
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="ar-gap">Space between (in)</FieldLabel>
              <Input id="ar-gap" inputMode="decimal" value={gapIn} onChange={(e) => setGapIn(e.target.value)} />
            </Field>
          </div>
          <Field orientation="horizontal">
            <Checkbox id="ar-fit" checked={fitScales} onCheckedChange={(c) => setFitScales(c === true)} />
            <FieldLabel htmlFor="ar-fit" className="font-normal">Shrink a view to the next standard scale when it doesn&apos;t fit (never enlarges)</FieldLabel>
          </Field>
          {!valid ? (
            <FieldError>Space is 0 to 4 inches; a grid has 1 to 12 columns.</FieldError>
          ) : plan === null ? (
            <FieldError>The layout couldn&apos;t be worked out for this sheet. Check its views, then try again.</FieldError>
          ) : (
            <div className="flex flex-col gap-1 text-sm" data-testid="arrange-preview">
              <p>{plan.command ? `${plan.layout.moves.length} view${plan.layout.moves.length === 1 ? '' : 's'} move${plan.layout.moves.length === 1 ? 's' : ''}.` : 'Everything is already where this arrangement puts it.'}</p>
              {plan.layout.moves.filter((m) => m.scale !== undefined).map((m) => (
                <p key={m.viewportId} className="text-xs text-muted-foreground">{m.viewName} drops to {scaleLabel(m.scale ?? 1, unitSystemOf(model))} to fit.</p>
              ))}
              {plan.layout.unplaced.map((u) => (
                <p key={u.viewportId} className="text-xs text-danger-600">{u.viewName} can&apos;t fit: {u.reason}</p>
              ))}
            </div>
          )}
          {error && <FieldError>{error}</FieldError>}
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button onClick={apply} disabled={!plan?.command} data-testid="arrange-apply">Arrange</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Revision table ───────────────────────────────────────────────────────────

export function RevisionsDialog({ sheet, allSheets, onCancel, submit }: { sheet: Sheet; allSheets: readonly Sheet[]; onCancel: () => void; submit: Submit }) {
  const [rows, setRows] = useState<SheetRevision[]>(() => [...(sheet.props?.revisions ?? [])])
  const [error, setError] = useState<string | null>(null)
  const set = (i: number, key: keyof SheetRevision, value: string) => setRows((prev) => prev.map((r, j) => (j === i ? { ...r, [key]: value } : r)))
  const add = () => setRows((prev) => [...prev, { number: nextRevisionNumber([{ props: { revisions: prev } }, ...allSheets.filter((s) => s.id !== sheet.id)]), date: today(), description: '' }])
  const save = () => {
    const trimmed = rows.map((r) => ({ number: r.number.trim(), date: r.date.trim(), description: r.description.trim() }))
    const problem = revisionTableProblem(sheet.number, trimmed)
    if (problem) {
      setError(problem)
      return
    }
    const refusal = submit({ type: 'set_sheet_properties', sheetId: sheet.id, revisions: trimmed }, `update the revisions on ${sheet.number}`)
    if (refusal) setError(refusal)
    else onCancel()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-w-2xl" data-testid="revisions-dialog">
        <DialogHeader>
          <DialogTitle>Revisions on {sheet.number}</DialogTitle>
          <DialogDescription>The revision table printed in the title block, oldest first. Issue set adds one row to every issued sheet for you.</DialogDescription>
        </DialogHeader>
        <Table>
          <TableCaption className="sr-only">Revision rows on {sheet.number}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead className="w-20">Rev</TableHead>
              <TableHead className="w-36">Date</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="w-10"><span className="sr-only">Remove</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-sm text-muted-foreground">No revisions yet. Add one, or let Issue set add it.</TableCell>
              </TableRow>
            ) : (
              rows.map((r, i) => (
                <TableRow key={i}>
                  <TableCell><Input aria-label={`Revision ${i + 1} number`} value={r.number} maxLength={10} onChange={(e) => set(i, 'number', e.target.value)} /></TableCell>
                  <TableCell><Input aria-label={`Revision ${i + 1} date`} value={r.date} maxLength={20} onChange={(e) => set(i, 'date', e.target.value)} /></TableCell>
                  <TableCell><Input aria-label={`Revision ${i + 1} description`} value={r.description} maxLength={80} placeholder="ISSUED FOR PERMIT" onChange={(e) => set(i, 'description', e.target.value)} /></TableCell>
                  <TableCell>
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove revision ${r.number || i + 1}`} onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}>
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        <div>
          <Button variant="outline" size="sm" onClick={add} disabled={rows.length >= 20} data-testid="revisions-add">
            <Plus data-icon="inline-start" />
            Add revision
          </Button>
        </div>
        {error && <FieldError>{error}</FieldError>}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button onClick={save} data-testid="revisions-save">Save revisions</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Shared: which sheets, and saving first ──────────────────────────────────

function SheetPicker({ sheets, picked, disabled, onChange }: { sheets: readonly Sheet[]; picked: ReadonlySet<string>; disabled?: boolean; onChange: (next: Set<string>) => void }) {
  let page = 0
  const inches = (mm: number) => Math.round(mm / IN * 100) / 100
  return (
    <FieldSet>
      <FieldLegend variant="label">Sheets ({sheets.filter((s) => picked.has(s.id)).length} of {sheets.length}, in printed order)</FieldLegend>
      <div className="flex max-h-44 flex-col gap-1.5 overflow-y-auto rounded-md border p-2" data-testid="set-sheet-picker">
        {sheets.map((s) => {
          const included = picked.has(s.id)
          const paper = sheetPaperSize(s)
          const paperLabel = isoSheetPaperLabel(s) ?? `${inches(paper.x)} × ${inches(paper.y)} in`
          const position = included ? `Planned page ${++page}` : 'Not selected'
          return <Field key={s.id} orientation="horizontal">
            <Checkbox
              id={`set-sheet-${s.id}`}
              checked={included}
              disabled={disabled}
              onCheckedChange={(c) => {
                const next = new Set(picked)
                if (c === true) next.add(s.id)
                else next.delete(s.id)
                onChange(next)
              }}
            />
            <FieldLabel htmlFor={`set-sheet-${s.id}`} className="min-w-0 flex-col items-start gap-0 font-normal">
              <span className="break-words"><span className="font-medium">{s.number}</span> {s.title}</span>
              <span className="text-xs text-muted-foreground">{position} · {paperLabel}</span>
            </FieldLabel>
          </Field>
        })}
      </div>
      <FieldDescription>This is the sheet selection, not a finished PDF. The receipt shows the pages actually returned.</FieldDescription>
    </FieldSet>
  )
}

/** Use the returned pages, not the preflight or a successful HTTP response, as the output receipt. */
function SetPages({ revision, pages, requested, action }: {
  revision: number
  pages: readonly (SetSheetPage & { readonly revision?: string | null })[]
  requested: readonly string[]
  action: 'Printed' | 'Issued'
}) {
  const returned = new Set(pages.map((sheet) => sheet.number))
  const notConfirmed = requested.filter((number) => !returned.has(number))
  return (
    <div className="flex flex-col gap-2" data-testid="drawing-set-receipt">
      <p className="text-xs text-muted-foreground">{pages.length} confirmed {pages.length === 1 ? 'page' : 'pages'} from saved model Rev {revision}.</p>
      <ol className="flex max-h-44 flex-col gap-1.5 overflow-y-auto rounded-md border p-2" aria-label={`${action} pages`}>
        {pages.map((sheet) => <li key={sheet.page} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
          <Badge variant="secondary">{action} · Page {sheet.page}</Badge>
          <span className="min-w-0 break-words"><strong>{sheet.number}</strong> {sheet.title}{sheet.revision ? ` · Sheet rev ${sheet.revision}` : ''}</span>
        </li>)}
      </ol>
      {notConfirmed.length > 0 && <Alert data-testid="drawing-set-output-not-confirmed">
        <AlertTitle>Some selected sheets weren&apos;t confirmed</AlertTitle>
        <AlertDescription>{notConfirmed.join(', ')} did not appear in the returned page list. Check the PDF before relying on them.</AlertDescription>
      </Alert>}
    </div>
  )
}

/** The selected sheets in printed order. Omit the ID list only for the complete set. */
function sheetSelection(sheets: readonly Sheet[], picked: ReadonlySet<string>) {
  const selected = sheets.filter((s) => picked.has(s.id))
  const list = selected.length === sheets.length ? undefined : selected.map((s) => s.id)
  return { selected, list }
}

export interface SaveState {
  /** Your own edits still on their way to the model server. */
  readonly pending: number
  /** Resolves true once they're saved, false after the wait. */
  readonly waitForSaved: (ms: number) => Promise<boolean>
}

async function saveFirst(save: SaveState): Promise<string | null> {
  if (save.pending === 0) return null
  return (await save.waitForSaved(30_000)) ? null : "Your edits still aren't saved after 30 seconds. Wait until the status says All changes saved, then try again."
}

/** Where a host lists an issued set's Verify pages, when this one has none. */
const NO_ISSUED_SHEET_LINKS = 'This app keeps no published copies of issued sheets, so there are no Verify pages to open here. The issued PDF is the record of the set.'

function when(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

// ── Pre-print quality gate (live model lint summary) ─────────────────────────

export interface PrePrintQualityReport {
  readonly errors: ReadonlyArray<{ readonly id: string; readonly severity: string; readonly message: string }>
  readonly warnings: ReadonlyArray<{ readonly id: string; readonly severity: string; readonly message: string }>
}

/** Run the live model lint engine inside the model's pinned packs for pre-print / pre-issue QA. */
export function runPrePrintQualityGate(model: ModelState): PrePrintQualityReport | null {
  try {
    const findings = requireAddOns().host.withPinnedPacks(model, () => {
      const engine = new LintEngine()
      engine.build(model, [])
      return engine.check({ config: DEFAULT_LINT_CONFIG })
    })
    return {
      errors: findings.filter((f) => f.severity === 'error'),
      warnings: findings.filter((f) => f.severity === 'warning'),
    }
  } catch {
    return null
  }
}

/** Format pre-print QA findings as plain-text checklist lines for review notes or clipboard export. */
export function formatPrePrintQualityReport(report: PrePrintQualityReport): string {
  const lines = [
    `Pre-Print Quality Gate — ${report.errors.length} error(s), ${report.warnings.length} warning(s)`,
    ...report.errors.map((f) => `[ERROR] ${f.message}`),
    ...report.warnings.map((f) => `[WARN] ${f.message}`),
  ]
  return lines.join('\n')
}

function PrePrintQualityGate({
  model,
  report: externalReport,
  errorsAccepted,
  onErrorsAcceptedChange,
}: {
  readonly model: ModelState
  readonly report?: PrePrintQualityReport | null
  readonly errorsAccepted?: boolean
  readonly onErrorsAcceptedChange?: (checked: boolean) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const computed = useMemo(() => (externalReport !== undefined ? externalReport : runPrePrintQualityGate(model)), [model, externalReport])
  if (!computed) return null
  const { errors, warnings } = computed
  const total = errors.length + warnings.length
  const top = [...errors, ...warnings].slice(0, 8)
  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(formatPrePrintQualityReport(computed))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch (err) {
      console.error('[PrePrintQualityGate] copying the report failed', err)
      toast.error("Couldn't copy: your browser blocked the clipboard. Allow it for this site and try again, or choose Review to read the findings here.")
    }
  }
  return (
    <div
      className={`rounded-md border px-3 py-2 text-xs ${
        errors.length > 0
          ? 'border-destructive/40 bg-destructive/5 text-destructive'
          : warnings.length > 0
            ? 'border-amber-500/40 bg-amber-500/5 text-amber-800 dark:text-amber-300'
            : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-800 dark:text-emerald-300'
      }`}
      data-testid="preprint-quality-gate"
      data-error-count={errors.length}
      data-warning-count={warnings.length}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium">
          {total === 0 ? <CheckCircle2 className="size-3.5 shrink-0" /> : <AlertTriangle className="size-3.5 shrink-0" />}
          <span>
            {total === 0
              ? 'Quality gate clear — 0 errors, 0 warnings'
              : `Quality gate: ${errors.length} ${errors.length === 1 ? 'error' : 'errors'}, ${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}`}
          </span>
        </div>
        {total > 0 && (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto p-0 text-[11px] text-current"
              onClick={() => void copyReport()}
              data-testid="preprint-copy-report"
            >
              {copied ? 'Copied' : 'Copy report'}
            </Button>
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto p-0 text-[11px] text-current"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
            >
              {expanded ? 'Hide details' : 'Review'}
              <ChevronDown data-icon="inline-end" className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
            </Button>
          </div>
        )}
      </div>
      {expanded && top.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 border-t border-current/15 pt-2 text-[11px]">
          {top.map((f) => (
            <li key={f.id} className="flex items-baseline gap-1.5">
              <span className="shrink-0 font-semibold uppercase">{f.severity === 'error' ? 'ERR' : 'WARN'}</span>
              <span className="min-w-0 flex-1">{f.message}</span>
            </li>
          ))}
          {total > top.length && <li className="opacity-75">…and {total - top.length} more in Manage › Coordination.</li>}
        </ul>
      )}
      {errors.length > 0 && onErrorsAcceptedChange && (
        <div className="mt-2 border-t border-current/15 pt-2">
          <Field orientation="horizontal">
            <Checkbox
              id="is-accept-errors"
              checked={errorsAccepted === true}
              onCheckedChange={(c) => onErrorsAcceptedChange(c === true)}
              data-testid="issue-accept-errors"
            />
            <FieldLabel htmlFor="is-accept-errors" className="text-[11px] font-normal">
              Acknowledge {errors.length} {errors.length === 1 ? 'error' : 'errors'} and issue anyway
            </FieldLabel>
          </Field>
        </div>
      )}
    </div>
  )
}

// ── Print set ────────────────────────────────────────────────────────────────

export function PrintSetDialog({ projectId, modelId, model, save, onCancel }: { projectId: string; modelId: string; model: ModelState; save: SaveState; onCancel: () => void }) {
  const drawingSets = useEditorHost().data.drawingSets
  const portal = usePortalContainer()
  const sheets = useMemo(() => setOrder(elementsOfKind(model.elements, 'sheet').filter((e) => !e.deleted)), [model])
  const [picked, setPicked] = useState<Set<string>>(() => new Set(sheets.map((s) => s.id)))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [printed, setPrinted] = useState<Extract<PrintSetResult, { status: 'printed' }> | null>(null)
  const [submitted, setSubmitted] = useState<readonly string[]>([])
  const { list, selected } = sheetSelection(sheets, picked)
  const run = async () => {
    if (selected.length === 0) return
    setError(null)
    setBusy(save.pending > 0 ? 'Waiting for your edits to save…' : 'Drawing the set…')
    try {
      const notSaved = await saveFirst(save)
      if (notSaved) return setError(notSaved)
      setBusy('Drawing the set…')
      const result = await printSetFrom(drawingSets, projectId, modelId, { sheets: list })
      if (result.status === 'refused') return setError(result.message)
      setSubmitted(selected.map((s) => s.number))
      setPrinted(result)
      toast.success(`Printed ${result.sheets.length} sheet${result.sheets.length === 1 ? '' : 's'} from Rev ${result.revision}.`)
    } catch (err) {
      console.error('[PrintSetDialog] printing the set failed', err)
      setError(err instanceof Error ? err.message : "The set couldn't be printed. Try again.")
    } finally {
      setBusy(null)
    }
  }
  return (
    <SetDialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <SetDialogContent container={portal} className="max-h-[90vh] max-w-lg overflow-y-auto" data-testid="print-set-dialog">
        <SetDialogHeader>
          <SetDialogTitle>Print the set</SetDialogTitle>
          <SetDialogDescription>One vector PDF at true scale, a page per sheet, from the last saved revision. Printing doesn&apos;t issue; Issue set checks against this print.</SetDialogDescription>
        </SetDialogHeader>
        {sheets.length === 0 ? (
          <p className="text-sm">This model has no sheets yet. Make one with + in Views and sheets.</p>
        ) : printed ? (
          <div className="flex flex-col gap-2 text-sm" data-testid="print-set-result">
            <SetPages action="Printed" revision={printed.revision} pages={printed.sheets} requested={submitted} />
            {printed.titleBlockNote && <p className="text-xs text-warning-700">{printed.titleBlockNote}</p>}
            {printed.backgroundsMissing.length > 0 && <p className="text-xs text-warning-700">Printed without some linked backgrounds: {printed.backgroundsMissing.join('; ')}</p>}
            {printed.printNotes.map((note) => <p key={note} className="text-xs text-warning-700">{note}</p>)}
            <Button asChild variant="outline" className="self-start">
              <a href={printed.downloadUrl} target="_blank" rel="noopener noreferrer" data-testid="print-set-download">
                <Download data-icon="inline-start" />
                Open the PDF
              </a>
            </Button>
            <p className="text-xs text-muted-foreground">The link works for {Math.round(printed.expiresInSeconds / 60)} minutes.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <PrePrintQualityGate model={model} />
            <SheetPicker sheets={sheets} picked={picked} disabled={busy !== null} onChange={setPicked} />
          </div>
        )}
        {save.pending > 0 && !printed && <p className="text-xs text-muted-foreground">{save.pending} of your changes {save.pending === 1 ? "isn't" : "aren't"} saved yet; the set prints once they are.</p>}
        {error && <p className="text-sm text-danger-600" role="alert">{error}</p>}
        <SetDialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy !== null}>{printed ? 'Done' : 'Cancel'}</Button>
          {!printed && (
            <Button onClick={() => void run()} disabled={busy !== null || selected.length === 0} data-testid="print-set-confirm">
              {busy ? <Spinner data-icon="inline-start" /> : <Printer data-icon="inline-start" />}
              {busy ?? 'Print set'}
            </Button>
          )}
        </SetDialogFooter>
      </SetDialogContent>
    </SetDialog>
  )
}

// ── Issue set ────────────────────────────────────────────────────────────────

/** How long the sheets picked must rest before the set is checked again: checking a large set takes the host seconds. */
const SHEETS_SETTLE_MS = 600

interface IssueSetDialogProps {
  projectId: string
  modelId: string
  model: ModelState
  save: SaveState
  canIssue: boolean
  blockedReason: string
  onCancel: () => void
  /** Close and open Print set. */
  onPrintAgain: () => void
}

export function IssueSetDialog(props: IssueSetDialogProps) {
  // A receipt, confirmation or in-flight check belongs to one project and branch.
  return <ModelIssueSetDialog key={JSON.stringify([props.projectId, props.modelId, props.model.modelId])} {...props} />
}

function ModelIssueSetDialog({ projectId, modelId, model, save, canIssue, blockedReason, onCancel, onPrintAgain }: IssueSetDialogProps) {
  const IssuedSheetLinks = useOptionalEditorHost()?.shell.IssuedSheetLinks
  const drawingSets = useEditorHost().data.drawingSets
  const portal = usePortalContainer()
  const sheets = useMemo(() => setOrder(elementsOfKind(model.elements, 'sheet').filter((e) => !e.deleted)), [model])
  const [picked, setPicked] = useState<Set<string>>(() => new Set(sheets.map((s) => s.id)))
  const [issueError, setIssueError] = useState<string | null>(null)
  const [name, setName] = useState('Issued for permit')
  const [addRow, setAddRow] = useState(true)
  const [revNumber, setRevNumber] = useState(() => nextRevisionNumber(sheets))
  const [revDate, setRevDate] = useState(today)
  const [revText, setRevText] = useState('ISSUED FOR PERMIT')
  const [accepted, setAccepted] = useState(false)
  const qualityReport = useMemo(() => runPrePrintQualityGate(model), [model])
  const [issued, setIssued] = useState<Extract<IssueSetResult, { status: 'issued' | 'already_issued' }> | null>(null)
  const [submitted, setSubmitted] = useState<readonly string[]>([])
  const [verifyIssue, setVerifyIssue] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { pending, waitForSaved } = save
  const [checkRun, setCheckRun] = useState(0)
  // Keep IDs opaque. The check and the issue must use the same ordered selection,
  // even for IDs such as "all" or "one,two", or if a picked sheet was deleted.
  const request = useMemo(() => ({
    ...sheetSelection(sheets, picked), drawingSets, revision: model.revision, pending, waitForSaved, checkRun,
  }), [sheets, picked, drawingSets, model.revision, pending, waitForSaved, checkRun])
  const [answer, setAnswer] = useState<{ request: typeof request; status: SetStatus } | null>(null)
  const [failure, setFailure] = useState<{ request: typeof request; message: string } | null>(null)
  const status = answer?.status
  const { list, selected } = request
  const checkedOnce = useRef(false)
  /** A number typed by the person stays; otherwise each check suggests the next one. */
  const revTyped = useRef(false)
  const recheck = () => {
    setIssueError(null)
    setCheckRun((n) => n + 1)
  }
  const pick = (next: Set<string>) => {
    setIssueError(null)
    setPicked(next)
  }

  useEffect(() => {
    if (issued || busy || request.selected.length === 0) return
    const { selected, list, drawingSets, pending, waitForSaved } = request
    const fail = (message: string) => setFailure({ request, message })
    let live = true
    const run = async () => {
      try {
        const notSaved = await saveFirst({ pending, waitForSaved })
        if (!live) return
        if (notSaved) return fail(notSaved)
        // The pending count will trigger a fresh check against the saved revision.
        if (pending > 0) return
        const next = await fetchSetStatusFrom(drawingSets, projectId, modelId, list)
        if (!live) return
        const check = next.check
        if (check.status === 'refused') return fail(check.message)
        if (check.revision < request.revision || check.sheets.length !== selected.length ||
          check.sheets.some((s, i) => s.number !== selected[i]?.number || s.title !== selected[i]?.title)) {
          return fail('The saved set differs from the selected sheets. Wait for the model to sync, then check again.')
        }
        setFailure(null)
        setAnswer({ status: next, request })
        if (!revTyped.current) setRevNumber(check.nextRevision)
        setAccepted(false)
      } catch (err) {
        console.error('[IssueSetDialog] checking the set failed', err)
        if (live) fail(err instanceof Error ? err.message : "The set couldn't be checked. Try again.")
      }
    }
    const timer = setTimeout(() => void run(), checkedOnce.current ? SHEETS_SETTLE_MS : 0)
    checkedOnce.current = true
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [projectId, modelId, request, issued, busy])

  const ready = status?.check.status === 'ready' ? status.check : null
  /** The check on screen is finished and answers for the sheets picked now. */
  const current = pending === 0 && answer?.request === request
  const checkError = failure?.request === request ? failure.message : null
  const error = checkError ?? issueError
  const loading = current || checkError || selected.length === 0 ? null : pending > 0 ? 'Waiting for your edits to save…' : 'Checking the set…'
  const differs = ready && ready.comparison.status !== 'matches_print'
  const issue = async () => {
    if (!ready || !current || busy || reason !== null) return
    setBusy(true)
    setIssueError(null)
    try {
      const result = await issueSetFrom(drawingSets, projectId, modelId, {
        name: name.trim(),
        expectedRevision: ready.revision,
        ...(list ? { sheets: list } : {}),
        ...(addRow ? { addRevision: { number: revNumber.trim(), date: revDate.trim(), description: revText.trim() } } : {}),
        ...(differs ? { acceptChangesSincePrint: accepted } : {}),
      })
      if (result.status === 'issued' || result.status === 'already_issued') {
        setSubmitted(ready.sheets.map((s) => s.number))
        setIssued(result)
        toast.success(result.message)
      } else {
        setIssueError(result.message)
      }
    } catch (err) {
      console.error('[IssueSetDialog] issuing the set failed', err)
      setIssueError(err instanceof Error ? err.message : "The set couldn't be issued. Try again.")
    } finally {
      // Even a failed response can follow a model change. Never retry on an older check.
      setCheckRun((n) => n + 1)
      setBusy(false)
    }
  }
  const rowMissing = addRow && (!revNumber.trim() || !revDate.trim() || !revText.trim())
  const codeBlocked = status?.codeCheck && !status.codeCheck.ok ? status.codeCheck.words : null
  const reason = !canIssue ? blockedReason : !ready ? null : selected.length === 0 ? 'Pick at least one sheet.' : codeBlocked ? `${codeBlocked}. Each signer opens the sheet and chooses Re-check and sign, or Override with a reason.` : !name.trim() ? 'Name the issue.' : rowMissing ? 'The revision row needs a number, a date and a description.' : differs && !accepted ? 'Print the set again, or confirm you checked the sheets that changed.' : null
  /** A reason from the last answer keeps its line while the next is worked out, so a scrolled dialog doesn't shift. */
  const reasonHidden = canIssue && selected.length > 0 && !current

  return (
    <SetDialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <SetDialogContent container={portal} className="max-h-[90vh] max-w-xl overflow-y-auto" data-testid="issue-set-dialog">
        <SetDialogHeader>
          <SetDialogTitle>Issue the set</SetDialogTitle>
          <SetDialogDescription>
            {issued
              ? 'The PDF records the set as issued. Later edits never change it.'
              : 'Issue a PDF of the selected sheets from a snapshot of the model. You can add a revision row before issuing and open the issued PDF here afterward. Later edits never change an issued set.'}
          </SetDialogDescription>
        </SetDialogHeader>
        {issued ? (
          <div className="flex flex-col gap-2 text-sm" data-testid="issue-set-result">
            <p>{issued.message}</p>
            <SetPages action="Issued" revision={issued.revision} pages={issued.sheets} requested={submitted} />
            <Button asChild variant="outline" className="self-start">
              <a href={issued.downloadUrl} target="_blank" rel="noopener noreferrer" data-testid="issue-set-download">
                <Download data-icon="inline-start" />
                Open the issued PDF
              </a>
            </Button>
            {/* V10: each sheet's Verify page and own PDF. */}
            {IssuedSheetLinks ? (
              <IssuedSheetLinks modelRef={projectId} issueId={issued.issueId} />
            ) : (
              <p className="text-xs text-muted-foreground" data-testid="issued-sheet-links-unavailable">{NO_ISSUED_SHEET_LINKS}</p>
            )}
          </div>
        ) : loading && !ready && !failure ? (
          <p className="flex items-center gap-2 text-sm"><Spinner />{loading}</p>
        ) : ready ? (
          <FieldGroup>
            <PrePrintQualityGate
              model={model}
              report={qualityReport}
            />
            {/* The last answer keeps its space while the next one is worked out, so the sheet list below doesn't move under the pointer. */}
            <div className="relative" aria-busy={loading !== null}>
              {!current && (
                <div className="absolute inset-0 flex flex-wrap content-start items-center gap-2 text-sm" role="status" data-testid="issue-check-pending">
                  {loading ? <><Spinner />{loading}</> : selected.length === 0 ? 'Pick at least one sheet to check the set.' : (
                    <>
                      The sheets picked haven&apos;t been checked.
                      <Button variant="outline" size="sm" onClick={recheck}>Check again</Button>
                    </>
                  )}
                </div>
              )}
              <div className={current ? 'flex flex-col gap-4' : 'invisible flex flex-col gap-4'}>
                <Alert className={differs ? 'border-warning-300 bg-warning-50' : 'border-success-300 bg-success-50'} data-testid="issue-print-check" data-status={ready.comparison.status}>
                  <AlertTitle>{differs ? 'Changed since the last print' : 'Matches the last print'}</AlertTitle>
                  <AlertDescription>
                    <p>{ready.message}</p>
                    {status?.history.lastPrint && (
                      <p className="text-xs">
                        Last set print: Rev {status.history.lastPrint.modelRevision}, {when(status.history.lastPrint.printedAt)}
                        {status.history.lastPrint.printedByName ? ` by ${status.history.lastPrint.printedByName}` : ''}.{' '}
                        <a className="underline" href={status.history.lastPrint.downloadUrl} target="_blank" rel="noopener noreferrer">Open it</a>
                      </p>
                    )}
                    {differs && (
                      <div className="mt-2 flex flex-col gap-2">
                        <Button variant="outline" size="sm" className="self-start" disabled={busy} onClick={onPrintAgain} data-testid="issue-print-again">
                          <Printer data-icon="inline-start" />
                          Print the set again
                        </Button>
                        <Field orientation="horizontal">
                          <Checkbox id="is-accept" disabled={busy} checked={accepted} onCheckedChange={(c) => setAccepted(c === true)} data-testid="issue-accept-changes" />
                          <FieldLabel htmlFor="is-accept" className="font-normal">I&apos;ve checked these sheets as they draw now. Issue them anyway.</FieldLabel>
                        </Field>
                      </div>
                    )}
                  </AlertDescription>
                </Alert>
                {/* C10: approvals checked against an older rule block a reissue until their signer acts. */}
                {status?.codeCheck && <IssueBlockedNotice check={status.codeCheck} />}
              </div>
            </div>
            <Field>
              <FieldLabel htmlFor="is-name">Issue</FieldLabel>
              <Input id="is-name" disabled={busy} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
              <FieldDescription>Prints as the PDF title, e.g. Issued for permit, Bid set, Addendum 1.</FieldDescription>
            </Field>
            <Field orientation="horizontal">
              <Checkbox id="is-row" disabled={busy} checked={addRow} onCheckedChange={(c) => setAddRow(c === true)} />
              <FieldLabel htmlFor="is-row" className="font-normal">Add a revision row to every issued sheet</FieldLabel>
            </Field>
            {addRow && (
              <div className="grid grid-cols-[5rem_8rem_1fr] gap-2">
                <Field>
                  <FieldLabel htmlFor="is-rev">Rev</FieldLabel>
                  <Input id="is-rev" disabled={busy} value={revNumber} maxLength={10} onChange={(e) => { revTyped.current = true; setRevNumber(e.target.value) }} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="is-date">Date</FieldLabel>
                  <Input id="is-date" disabled={busy} value={revDate} maxLength={20} onChange={(e) => setRevDate(e.target.value)} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="is-desc">Description</FieldLabel>
                  <Input id="is-desc" disabled={busy} value={revText} maxLength={80} onChange={(e) => setRevText(e.target.value)} />
                </Field>
              </div>
            )}
            <SheetPicker
              sheets={sheets}
              picked={picked}
              disabled={busy}
              onChange={pick}
            />
            <p className={current ? 'text-xs text-muted-foreground' : 'invisible text-xs text-muted-foreground'}>Issues from saved Rev {ready.revision}. If anyone saves before you press Issue, nothing is issued and you&apos;re asked to check again.</p>
            {status && status.history.issues.length > 0 && (
              <FieldSet>
                <FieldLegend variant="label">Earlier issues</FieldLegend>
                <ul className="flex flex-col gap-1 text-xs" data-testid="issue-history">
                  {status.history.issues.map((i) => (
                    <li key={i.issueId}>
                      <a className="underline" href={i.downloadUrl} target="_blank" rel="noopener noreferrer">{i.name}</a>, Rev {i.modelRevision}, {when(i.issuedAt)}
                      {i.issuedByName ? ` by ${i.issuedByName}` : ''} ({i.sheets.length} sheet{i.sheets.length === 1 ? '' : 's'})
                      {/* V10: the issue's Verify pages, on demand. */}
                      {IssuedSheetLinks && (
                        <Button variant="link" size="sm" onClick={() => setVerifyIssue(verifyIssue === i.issueId ? null : i.issueId)} aria-expanded={verifyIssue === i.issueId} data-testid="issue-history-verify">
                          {verifyIssue === i.issueId ? 'Hide Verify pages' : 'Verify pages'}
                        </Button>
                      )}
                      {IssuedSheetLinks && verifyIssue === i.issueId && <IssuedSheetLinks modelRef={projectId} issueId={i.issueId} withdraw={{ issueName: i.name, disabledReason: canIssue ? null : blockedReason }} />}
                    </li>
                  ))}
                </ul>
              </FieldSet>
            )}
          </FieldGroup>
        ) : sheets.length === 0 ? (
          <p>This model has no sheets to issue yet.</p>
        ) : (
          <>
            <SheetPicker sheets={sheets} picked={picked} onChange={pick} />
            {loading ? <p role="status">{loading}</p> : selected.length > 0 ? (
              <Button variant="outline" onClick={recheck}>Check again</Button>
            ) : <p>Pick at least one sheet to check the set.</p>}
          </>
        )}
        {error && <p className="text-sm text-danger-600" role="alert">{error}</p>}
        <SetDialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>{issued ? 'Done' : 'Cancel'}</Button>
          {!issued && (
            <Button onClick={() => void issue()} disabled={busy || !current || !ready || reason !== null} title={reasonHidden ? undefined : reason ?? undefined} data-testid="issue-set-confirm">
              {busy ? <Spinner data-icon="inline-start" /> : <Stamp data-icon="inline-start" />}
              {busy ? 'Issuing…' : 'Issue set'}
            </Button>
          )}
        </SetDialogFooter>
        {!issued && reason && ready && <p className={reasonHidden ? 'invisible text-right text-xs text-muted-foreground' : 'text-right text-xs text-muted-foreground'} data-testid="issue-blocked-reason">{reason}</p>}
      </SetDialogContent>
    </SetDialog>
  )
}
