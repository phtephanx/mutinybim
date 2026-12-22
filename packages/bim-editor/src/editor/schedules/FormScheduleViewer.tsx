'use client'

import { useEffect, useId, useMemo, useState } from 'react'
import { ArrowLeft, Crosshair, FileText, Pencil, Plus, Printer, Search, SlidersHorizontal } from 'lucide-react'
import {
  documentIndex,
  evaluateFormSchedule,
  formScheduleKindLabel,
  formScheduleRow,
  parseFieldTemplate,
  parseScheduleCellLink,
  type Command,
  type FormScheduleDefinition,
  type ModelState,
  type ParamDef,
  type ParamValue,
  type ViewElement,
} from '@permitzip/bim-kernel'
import { partsAffectedByTypeEdit } from '@permitzip/bim-kernel/schedules'
import { FormGridCell, type ActiveFormCell, type FormCellWriter } from './FormGridCell'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import type { SubmitCommand } from '../views-sheets/types'

export interface EditableFormBinding {
  readonly elementId: string
  readonly kind: 'mark' | 'param'
  readonly scope?: 'instance' | 'type'
  readonly paramName?: string
  readonly paramDef?: ParamDef
  readonly rawValue: string
}

/**
 * Determine whether a single-field template string (e.g. `{mark}`, `{gas_id}`,
 * `{param.notes}`, `{notes}`, `{voltage}`) resolves to an editable field on a
 * single backing `part` element. Returns null for computed/read-only cells or
 * multi-element aggregated rows.
 */
export function editableFieldOfTemplate(
  model: ModelState,
  elementId: string | undefined,
  template: string | undefined,
): EditableFormBinding | null {
  if (!elementId || !template) return null
  const el = model.elements[elementId]
  if (el?.kind !== 'part') return null
  const parsed = parseFieldTemplate(template.trim())
  if (!parsed.ok || parsed.parts.length !== 1 || parsed.parts[0]?.kind !== 'field') return null
  const path = parsed.parts[0].path.trim()
  if (path === 'mark' || path === 'gas_id') {
    return { elementId: el.id, kind: 'mark', rawValue: el.mark ?? '' }
  }
  const paramName = path.startsWith('param.') ? path.slice(6) : path
  const typeEl = model.elements[el.typeId]
  if (typeEl?.kind !== 'part_type') return null
  const instDef = typeEl.definition.instanceParams.find((p) => p.name === paramName)
  const typeDef = instDef ? undefined : typeEl.definition.typeParams.find((p) => p.name === paramName)
  const paramDef = instDef ?? typeDef
  if (!paramDef || paramDef.formula) return null
  const scope: 'instance' | 'type' = instDef ? 'instance' : 'type'
  const current = (instDef ? el.values[paramName] : undefined) ?? typeEl.definition.typeValues[paramName] ?? paramDef.default
  return {
    elementId: el.id,
    kind: 'param',
    scope,
    paramName,
    paramDef,
    rawValue: current === undefined || current === null ? '' : String(current),
  }
}

/** Build the `set_parameters` command for an edited form cell, or a plain refusal reason. */
export function formCellEditCommand(binding: EditableFormBinding, draft: string): Command | string {
  const trimmed = draft.trim()
  if (binding.kind === 'mark') {
    return { type: 'set_parameters', id: binding.elementId, scope: 'instance', mark: trimmed }
  }
  const name = binding.paramName
  const def = binding.paramDef
  if (!name || !def) return 'This field cannot be edited here.'
  let value: ParamValue | null
  if (trimmed === '') {
    value = null
  } else if (def.kind === 'number' || def.kind === 'length' || def.kind === 'angle') {
    const n = Number(trimmed.replace(/,/g, ''))
    if (!Number.isFinite(n)) return `${def.label} must be a number.`
    value = n
  } else if (def.kind === 'boolean') {
    const lower = trimmed.toLowerCase()
    if (lower === 'true' || lower === 'yes' || lower === '1' || lower === 'on') value = true
    else if (lower === 'false' || lower === 'no' || lower === '0' || lower === 'off') value = false
    else return `${def.label} must be yes/no or true/false.`
  } else {
    value = trimmed
  }
  return {
    type: 'set_parameters',
    id: binding.elementId,
    scope: binding.scope ?? 'instance',
    values: { [name]: value },
  }
}

// A grouped row may still have one editable type. Never fan an instance edit out
// across a group or take the first of several distinct types as the target.
function parameterWriter(model: ModelState, ids: readonly string[], template: string | undefined): FormCellWriter | null {
  const binding = editableFieldOfTemplate(model, ids[0], template)
  if (!binding) return null
  const part = model.elements[binding.elementId]
  if (part?.kind !== 'part') return null
  const typeId = binding.scope === 'type' ? part.typeId : undefined
  if (ids.length > 1 && (!typeId || !ids.every((id) => {
    const el = model.elements[id]
    return el?.kind === 'part' && el.typeId === typeId
  }))) return null
  return {
    source: JSON.stringify([typeId ?? part.id, binding.scope, binding.kind, binding.paramName]),
    rawValue: binding.rawValue,
    typeId,
    command: (value) => formCellEditCommand(binding, value),
  }
}

interface FormAction {
  readonly label: string
  readonly run: () => void
}

/** Add-on editors for a form and its source rows, independent of the visible columns. */
export interface FormScheduleEditors {
  readonly editTemplate: (viewId: string) => void
  /** Resolve against the unfiltered row, regardless of column order or visible labels. */
  readonly cell?: (model: ModelState, form: FormScheduleDefinition, row: number, col: number, field?: string) => FormCellWriter | null
  readonly rows: (model: ModelState, kind: string) => {
    readonly add: FormAction
    readonly forRow: (index: number) => FormAction | null
  } | null
}

interface Props {
  readonly view: ViewElement
  readonly form: FormScheduleDefinition
  readonly model: ModelState
  readonly submit: SubmitCommand
  readonly editBlocked: string | null
  readonly onShowInModel: (elementIds: readonly string[]) => void
  readonly onOpenSheet?: (sheetId: string) => void
  readonly formEditors?: FormScheduleEditors
  readonly onOpenFormEditor?: (kind: string, elementId: string) => boolean
  readonly onTogglePrintPreview?: () => void
  readonly backSheet?: { readonly number: string; readonly onBack: () => void } | null
}

/**
 * Unified center-pane interactive viewer for `formSchedule` views (panel
 * schedules, gas equipment/connections, lighting controls, feeder schedules,
 * etc.). Opens directly in the interactive workspace with live filtering,
 * inline parameter editing where supported, model click-through, and a
 * one-click Print Preview toggle — never forcing users out to a sheet first.
 */
export function FormScheduleViewer({
  view,
  form,
  model,
  submit,
  editBlocked,
  onShowInModel,
  onOpenSheet,
  formEditors,
  onOpenFormEditor,
  onTogglePrintPreview,
  backSheet = null,
}: Props) {
  const [query, setQuery] = useState('')
  const [selectedRow, setSelectedRow] = useState<number | null>(null)
  const [active, activate] = useState<ActiveFormCell | null>(null)
  useEffect(() => {
    if (editBlocked !== null) activate(null)
  }, [editBlocked])
  const statusId = useId()
  const typeId = active?.typeId
  // The count covers the entire model, not just the rows left by a filter.
  const instances = useMemo(() => typeId ? partsAffectedByTypeEdit(model.elements, [typeId]).length : 0, [model.elements, typeId])
  const impact = typeId ? `Type parameter · Updates ${instances} instance${instances === 1 ? '' : 's'}` : active?.impact
  const cellProps = { active, activate, submit, viewName: view.name, statusId }

  const evaluated = useMemo(() => evaluateFormSchedule(model, form), [model, form])
  const kindLabel = formScheduleKindLabel(form.kind)
  const viewport = useMemo(() => documentIndex(model).viewportByView.get(view.id), [model, view.id])
  const sheet = useMemo(() => (viewport ? documentIndex(model).sheets.find((s) => s.id === viewport.sheetId) : undefined), [model, viewport])
  const readOnlyHint = formScheduleRow(form.kind)?.readOnlyHint
  const canOpenFormEditor = Boolean(!readOnlyHint && form.kind && form.elementId && onOpenFormEditor)

  const rowEditors = readOnlyHint ? null : formEditors?.rows(model, form.kind)
  const rowTemplates = form.template.body.layout === 'rows' ? form.template.body.columns : null
  const headerTemplates = form.template.header.fields

  const visibleRowIndices = useMemo(() => {
    const q = query.trim().toLowerCase()
    const out: number[] = []
    for (let i = 0; i < evaluated.grid.rows.length; i++) {
      const row = evaluated.grid.rows[i]!
      if (!q || row.some((c) => c.toLowerCase().includes(q))) out.push(i)
    }
    return out
  }, [evaluated.grid.rows, query])

  const fields = useMemo(() => rowTemplates?.map((col) => {
    const parsed = parseFieldTemplate(col.value.trim())
    return parsed.ok && parsed.parts.length === 1 && parsed.parts[0]?.kind === 'field' ? parsed.parts[0].path.trim() : undefined
  }), [rowTemplates])

  const alignClass = (align: 'left' | 'center' | 'right' | undefined) =>
    align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'

  return (
    <div className="flex h-full flex-col overflow-hidden bg-background" data-testid="form-schedule-interactive">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {backSheet && (
            <Button size="sm" variant="secondary" onClick={backSheet.onBack} data-testid="back-to-sheet">
              <ArrowLeft data-icon="inline-start" />
              Back to {backSheet.number}
            </Button>
          )}
          <h2 className="truncate text-sm font-semibold">{evaluated.title || view.name}</h2>
          <Badge variant="secondary" className="shrink-0 text-[11px]" data-testid="form-schedule-kind">
            {kindLabel}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter rows…"
              aria-label="Filter schedule rows"
              className="h-7 w-44 pl-7 text-xs"
              data-testid="form-schedule-filter"
            />
          </div>
          {rowEditors && (
            <Button size="sm" disabled={editBlocked !== null} title={editBlocked ?? undefined} onClick={rowEditors.add.run}>
              <Plus data-icon="inline-start" />
              {rowEditors.add.label}
            </Button>
          )}
          {formEditors && view.props?.formSchedule && (
            <Button size="sm" variant="outline" disabled={editBlocked !== null} title={editBlocked ?? undefined} onClick={() => formEditors.editTemplate(view.id)}>
              <SlidersHorizontal data-icon="inline-start" />
              Edit template…
            </Button>
          )}
          {canOpenFormEditor && (
            <Button size="sm" variant="default" onClick={() => onOpenFormEditor!(form.kind, form.elementId!)} data-testid="model-schedule-open-form">
              <SlidersHorizontal data-icon="inline-start" />
              Edit circuits / form
            </Button>
          )}
          {onTogglePrintPreview && (
            <Button size="sm" variant="outline" onClick={onTogglePrintPreview} data-testid="schedule-print-preview-toggle">
              <Printer data-icon="inline-start" />
              Print preview
            </Button>
          )}
          {sheet && onOpenSheet && (
            <Button size="sm" variant="ghost" onClick={() => onOpenSheet(sheet.id)} data-testid="model-schedule-open-sheet">
              <FileText data-icon="inline-start" />
              Sheet {sheet.number}
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4">
        <div className="mx-auto flex max-w-6xl flex-col gap-4">
          {evaluated.problem && (
            <Alert variant="destructive" data-testid="form-schedule-problem">
              <AlertTitle>Schedule notice</AlertTitle>
              <AlertDescription>{evaluated.problem}</AlertDescription>
            </Alert>
          )}

          {readOnlyHint ? (
            <p className="text-xs text-muted-foreground">{readOnlyHint}</p>
          ) : !editBlocked && (
            <div id={statusId} role="status" className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-background py-1 text-xs text-muted-foreground">
              {impact && <span className="rounded border border-warning-300 bg-warning-50 px-2 py-1 font-medium text-warning-800">{impact}</span>}
              <span>{active?.hint ?? (active ? 'Enter moves down · Tab moves across · Esc cancels' : 'Click a cell to edit · Enter moves down · Tab moves across')}</span>
            </div>
          )}

          {evaluated.header.length > 0 && (
            <div
              className="grid gap-2 rounded-md border bg-muted/20 p-3 text-xs"
              style={{ gridTemplateColumns: `repeat(${Math.max(1, Math.min(4, evaluated.headerColumns || 2))}, minmax(0, 1fr))` }}
              data-testid="form-schedule-header"
            >
              {evaluated.header.map((field, idx) => {
                const writer = !readOnlyHint && !editBlocked && form.elementId ? parameterWriter(model, [form.elementId], headerTemplates[idx]?.value) : null
                return (
                  <div key={`${field.label}-${idx}`} className="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 hover:bg-muted/40">
                    <span className="font-medium text-muted-foreground">{field.label}:</span>
                    {writer ? (
                      <FormGridCell {...cellProps} cellKey={`h-${idx}`} shown={field.value} label={field.label} writer={writer} />
                    ) : (
                      <span className="truncate font-medium">{field.value || '—'}</span>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          <div className="overflow-x-auto rounded-md border">
            <Table className="text-xs" data-testid="form-schedule-table">
              <TableCaption className="sr-only">{view.name} schedule items</TableCaption>
              {evaluated.grid.headings.length > 0 && (
                <TableHeader className="bg-muted/50 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                  <TableRow>
                    {evaluated.grid.headings.map((heading, colIdx) => (
                      <TableHead
                        key={`${heading}-${colIdx}`}
                        className={`h-auto px-2.5 py-2 whitespace-nowrap ${alignClass(evaluated.grid.aligns[colIdx])} ${evaluated.grid.splitAt === colIdx ? 'border-l-2 border-l-border' : ''}`}
                      >
                        {heading}
                      </TableHead>
                    ))}
                    <TableHead className="h-auto w-10 px-2 py-2 text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
              )}
              <TableBody>
                {visibleRowIndices.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={Math.max(1, evaluated.grid.headings.length + 1)} className="px-4 py-6 text-center text-muted-foreground">
                      {query.trim() ? `No rows match "${query.trim()}".` : form.emptyText || 'No items in this schedule yet.'}
                    </TableCell>
                  </TableRow>
                ) : (
                  visibleRowIndices.map((rowIdx) => {
                    const cells = evaluated.grid.rows[rowIdx]!
                    const rowIds = evaluated.grid.rowIds[rowIdx] ?? []
                    const rowEditor = rowEditors?.forRow(rowIdx)
                    const isSelected = selectedRow === rowIdx
                    return (
                      <TableRow
                        key={rowIdx}
                        onClick={() => setSelectedRow(rowIdx)}
                        className={`transition-colors ${isSelected ? 'bg-accent/50' : 'hover:bg-muted/30'}`}
                        data-testid={`form-schedule-row-${rowIdx}`}
                      >
                        {cells.map((rawCell, colIdx) => {
                          const link = parseScheduleCellLink(rawCell)
                          const shownText = link ? link.label : rawCell
                          const colTemplate = rowTemplates?.[colIdx]?.value
                          const writer = readOnlyHint || editBlocked || link ? null
                            : formEditors?.cell?.(model, form, rowIdx, colIdx, fields?.[colIdx]) ?? parameterWriter(model, rowIds, colTemplate)
                          const splitBorder = evaluated.grid.splitAt === colIdx ? 'border-l-2 border-l-border' : ''
                          return (
                            <TableCell
                              key={colIdx}
                              className={`px-2.5 py-1.5 ${alignClass(evaluated.grid.aligns[colIdx])} ${splitBorder}`}
                            >
                              {writer ? (
                                <FormGridCell
                                  {...cellProps}
                                  cellKey={`${rowIdx}-${colIdx}`}
                                  label={evaluated.grid.headings[colIdx] ?? 'field'}
                                  shown={shownText}
                                  writer={writer}
                                />
                              ) : link ? (
                                <a href={link.href} target="_blank" rel="noreferrer" className="text-primary underline hover:opacity-80" onClick={(e) => e.stopPropagation()}>
                                  {link.label}
                                </a>
                              ) : (
                                <span>{shownText}</span>
                              )}
                            </TableCell>
                          )
                        })}
                        <TableCell className="px-2 py-1 text-right">
                          {rowEditor && (
                            <Button size="xs" variant="outline" disabled={editBlocked !== null} title={editBlocked ?? undefined} onClick={rowEditor.run}>
                              <Pencil data-icon="inline-start" />
                              {rowEditor.label}
                            </Button>
                          )}
                          {rowIds.length > 0 && (
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              title="Show in 3D model"
                              aria-label="Show row in model"
                              onClick={(e) => {
                                e.stopPropagation()
                                onShowInModel(rowIds)
                              }}
                              data-testid={`form-row-locate-${rowIdx}`}
                            >
                              <Crosshair />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {(evaluated.summary || evaluated.totals.length > 0) && (
            <div className="grid gap-4 md:grid-cols-2">
              {evaluated.summary && evaluated.summary.rows.length > 0 && (
                <div className="overflow-x-auto rounded-md border">
                  <Table className="text-xs">
                    <TableCaption className="sr-only">{view.name} summary</TableCaption>
                    <TableHeader className="bg-muted/50 text-[11px] font-semibold text-muted-foreground uppercase">
                      <TableRow>
                        {evaluated.summary.headings.map((h, i) => (
                          <TableHead key={i} className="h-auto px-2.5 py-1.5 text-left">
                            {h}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {evaluated.summary.rows.map((r, ri) => (
                        <TableRow key={ri}>
                          {r.map((c, ci) => (
                            <TableCell key={ci} className="px-2.5 py-1.5">
                              {c}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
              {evaluated.totals.length > 0 && (
                <div className="rounded-md border bg-muted/20 p-3 text-xs" data-testid="form-schedule-totals">
                  <div className="flex flex-col gap-1.5">
                    {evaluated.totals.map((t, i) => (
                      <div key={i} className="flex items-center justify-between gap-4">
                        <span className="font-semibold text-muted-foreground">{t.label}</span>
                        <span className="font-mono font-semibold tabular-nums">{t.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {evaluated.notes.length > 0 && (
            <div className="rounded-md border p-3 text-xs text-muted-foreground">
              <div className="mb-1 font-medium text-foreground">Notes</div>
              <ul className="list-disc space-y-0.5 pl-4">
                {evaluated.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          )}

          {evaluated.footer && <p className="text-[11px] text-muted-foreground">{evaluated.footer}</p>}
        </div>
      </div>
    </div>
  )
}
