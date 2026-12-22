'use client'

import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Eye, Layers, LayoutList, Puzzle, Search } from 'lucide-react'
import {
  BLOCK_MAX_LINES,
  DEFAULT_DETAIL_SCALE,
  DETAIL_SOURCE_FEATURE,
  buildSheetSceneFor,
  detailAssemblies,
  detailAssemblyById,
  detailAssemblyCommands,
  detailAssemblyPreview,
  scaleLabel,
  MAX_EDIT_BATCH_STEPS,
  detailItemBounds,
  unitSystemOf,
  disciplineLabel,
  documentIndex,
  executeCommand,
  frameForViewport,
  listDisciplines,
  referencingSheet,
  sheetDrawingArea,
  sheetViewports,
  textBlockCorners,
  viewportHasTitle,
  viewportTitleLayout,
  withUpgradePolicy,
  type Command,
  type DetailAssemblyDef,
  type ModelState,
  type Sheet,
  type SheetItemBox,
  type Vec2,
} from '@permitzip/bim-kernel'
import { withModelStatePacks } from '@permitzip/bim-kernel/packs'
import {
  builtinLibraryBundle,
  detailAssemblyItemSchema,
  detailAssemblyOf,
  detailSourceOf,
  mergeDetailEntries,
  specSheetItemSchema,
  standardLegendItemSchema,
  type DetailAssemblyItem,
  type SpecSheetItem,
  type StandardLegendItem,
} from '@permitzip/bim-library'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { FieldDescription } from '../../ui/field'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { newId, type SubmitCommand } from './types'
import { loadDetailLibrary, type DetailLibraryAccess, type LoadedDetailLibrary } from './detail-library-client'

export type SheetContentKind = 'spec_sheet' | 'standard_legend' | 'detail_assembly'

export type SheetContentLibraryEntry =
  | {
      readonly kind: 'spec_sheet'
      readonly id: string
      readonly name: string
      readonly discipline: string
      readonly subtitle: string
      readonly item: SpecSheetItem
    }
  | {
      readonly kind: 'standard_legend'
      readonly id: string
      readonly name: string
      readonly discipline: string
      readonly subtitle: string
      readonly item: StandardLegendItem
    }
  | {
      readonly kind: 'detail_assembly'
      readonly id: string
      readonly name: string
      readonly discipline: string
      readonly subtitle: string
      readonly assembly: DetailAssemblyDef
      readonly libraryItem?: DetailAssemblyItem
      /** Where a firm or project detail lives, as a person sees it ("Project", "My library"). Absent for built-in and add-on details. */
      readonly source?: { readonly kind: 'firm' | 'project' | 'file'; readonly scopeName: string; readonly scopeId?: string }
    }

export interface SheetContentLibraryDialogProps {
  readonly sheet: Sheet
  readonly model: ModelState
  readonly submit: SubmitCommand
  readonly onClose: () => void
  readonly onPlaced: (placedIds: readonly string[]) => void
  /** The host's library port and open project, so firm and project details are listed too. */
  readonly detailLibrary?: DetailLibraryAccess
  /** Read at placement time, including after a reconnect while the dialog is open. */
  readonly getServerFeatures?: () => readonly string[] | undefined
}

type BatchStep = Extract<Command, { readonly type: 'batch_edits' }>['commands'][number]

const ALL_DISCIPLINES = '__all__'
const PLACEMENT_GAP_MM = 12
const MAX_LINE_CHARS = 380

function escapeTemplateChars(text: string): string {
  return text.replace(/([\\{}\[\]])/g, '\\$1')
}

function clampLine(text: string): string {
  const clean = escapeTemplateChars(text.replace(/\s+/g, ' ').trim())
  return clean.length <= MAX_LINE_CHARS ? clean : `${clean.slice(0, MAX_LINE_CHARS - 1)}…`
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())
}

/**
 * Flatten a `spec_sheet` library item's `definition` into field-block template
 * lines, preserving CSI section numbers, headings, and clauses cleanly within
 * `BLOCK_MAX_LINES`.
 */
export function flattenSpecSheetToTemplate(name: string, definition: Readonly<Record<string, unknown>>): string {
  const lines: string[] = []
  const codeBasis = typeof definition.codeBasis === 'string' ? definition.codeBasis.trim() : ''
  if (codeBasis) lines.push(clampLine(`CODE BASIS: ${codeBasis}`))

  const rawSections = definition.sections
  if (Array.isArray(rawSections) && rawSections.length > 0) {
    for (const raw of rawSections) {
      if (typeof raw !== 'object' || raw === null) continue
      const sec = raw as Readonly<Record<string, unknown>>
      const csi = typeof sec.csiNumber === 'string' ? sec.csiNumber.trim() : ''
      const heading = typeof sec.heading === 'string' ? sec.heading.trim() : typeof sec.title === 'string' ? sec.title.trim() : ''
      const headerLine = [csi, heading].filter(Boolean).join(' - ')
      if (headerLine) lines.push(clampLine(headerLine))
      const clauses = [...asStringList(sec.clauses), ...asStringList(sec.notes), ...asStringList(sec.items)]
      clauses.forEach((clause, idx) => {
        lines.push(clampLine(`${idx + 1}. ${clause}`))
      })
    }
  } else {
    const flatNotes = asStringList(definition.notes)
    if (flatNotes.length > 0) {
      flatNotes.forEach((note, idx) => {
        lines.push(clampLine(`${idx + 1}. ${note}`))
      })
    } else if (typeof definition.template === 'string' && definition.template.trim().length > 0) {
      for (const rawLine of definition.template.split(/\r?\n/)) {
        const trimmed = rawLine.trim()
        if (trimmed) lines.push(clampLine(trimmed))
      }
    }
  }

  if (lines.length === 0) return clampLine(name)
  return lines.slice(0, BLOCK_MAX_LINES).join('\n')
}

/** Collect every built-in, add-on, and registered sheet-content item for `model`. */
export function collectSheetContentEntries(model: ModelState): readonly SheetContentLibraryEntry[] {
  return withModelStatePacks(model, () => {
    const bundle = builtinLibraryBundle()
    const entries: SheetContentLibraryEntry[] = []
    const seenAssemblyIds = new Set<string>()

    for (const raw of bundle.specSheets ?? []) {
      const parsed = specSheetItemSchema.safeParse(raw)
      if (!parsed.success || parsed.data.deprecated) continue
      const item = parsed.data
      entries.push({
        kind: 'spec_sheet',
        id: item.id,
        name: item.name,
        discipline: item.discipline ?? 'general',
        subtitle: item.codeBasis ?? item.description ?? (item.csiDivision ? `CSI Division ${item.csiDivision}` : 'Specification sheet'),
        item,
      })
    }

    for (const raw of bundle.standardLegends ?? []) {
      const parsed = standardLegendItemSchema.safeParse(raw)
      if (!parsed.success || parsed.data.deprecated) continue
      const item = parsed.data
      entries.push({
        kind: 'standard_legend',
        id: item.id,
        name: item.name,
        discipline: item.discipline ?? item.definition.discipline ?? 'general',
        subtitle: item.description ?? 'Live model-driven symbol and system legend',
        item,
      })
    }

    for (const raw of bundle.detailAssemblies ?? []) {
      const parsed = detailAssemblyItemSchema.safeParse(raw)
      if (!parsed.success || parsed.data.deprecated) continue
      const item = parsed.data
      const assembly = detailAssemblyOf(item, detailAssemblyById)
      if (!assembly) continue
      seenAssemblyIds.add(assembly.id)
      entries.push({
        kind: 'detail_assembly',
        id: item.id,
        name: item.name,
        discipline: item.discipline ?? assembly.discipline,
        subtitle: assembly.standardRef ?? item.description ?? assembly.description ?? assembly.category,
        assembly,
        libraryItem: item,
      })
    }

    for (const assembly of detailAssemblies()) {
      if (seenAssemblyIds.has(assembly.id)) continue
      seenAssemblyIds.add(assembly.id)
      entries.push({
        kind: 'detail_assembly',
        id: `assembly:${assembly.id}`,
        name: assembly.name,
        discipline: assembly.discipline,
        subtitle: assembly.standardRef ?? assembly.description ?? assembly.category,
        assembly,
      })
    }

    return entries
  })
}

// Use the same paper bounds as the drawing canvas. Legend widths, fitted crops
// and title rules can all exceed the nominal sizes in a library definition.
function contentBoxes(model: ModelState, sheet: Sheet): Map<string, SheetItemBox> {
  const scene = buildSheetSceneFor(model, sheet.id, { projectName: '' })
  const boxes = new Map<string, SheetItemBox>(Object.entries(scene.itemBounds ?? {}))
  const notes = new Map(scene.textBlocks?.map((block) => [block.itemId, block]))
  for (const item of documentIndex(model).itemsByOwner.get(sheet.id) ?? []) {
    if (boxes.has(item.id)) continue
    const note = notes.get(item.id)
    const bounds = note ? null : detailItemBounds(item, (point) => point, unitSystemOf(model))
    const points = note ? textBlockCorners(note) : bounds ? [bounds.min, bounds.max] : []
    if (!points.length) continue
    const xs = points.map((p) => p.x)
    const ys = points.map((p) => p.y)
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    boxes.set(item.id, { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y })
  }
  for (const { viewport, view } of sheetViewports(model, sheet)) {
    const frame = frameForViewport(model, viewport, view)
    const left = frame.center.x - frame.size.x / 2
    const top = frame.center.y - frame.size.y / 2
    const title = view.viewType !== 'schedule' && viewportHasTitle(viewport.title)
      ? viewportTitleLayout(frame, viewport, view.name, !!referencingSheet(model, view)).hitRect
      : null
    const x = Math.min(left, title?.x ?? left)
    const y = Math.min(top, title?.y ?? top)
    boxes.set(viewport.id, {
      x, y,
      w: Math.max(left + frame.size.x, title ? title.x + title.w : left) - x,
      h: Math.max(top + frame.size.y, title ? title.y + title.h : top) - y,
    })
  }
  return boxes
}

// At each possible row start, skip occupied horizontal intervals from left
// to right. Never clamp a full row back onto an already occupied one.
function freeSlot(area: ReturnType<typeof sheetDrawingArea>, occupied: SheetItemBox[], size: SheetItemBox): Vec2 | null {
  const rows = new Set([area.min.y, ...occupied.map((b) => b.y + b.h + PLACEMENT_GAP_MM)])
  occupied.sort((a, b) => a.x - b.x)
  for (const y of [...rows].sort((a, b) => a - b)) {
    if (y < area.min.y || y + size.h > area.max.y) continue
    let x = area.min.x
    for (const b of occupied) {
      if (b.y + b.h + PLACEMENT_GAP_MM <= y || y + size.h + PLACEMENT_GAP_MM <= b.y) continue
      if (x + size.w + PLACEMENT_GAP_MM <= b.x) break
      x = Math.max(x, b.x + b.w + PLACEMENT_GAP_MM)
    }
    if (x + size.w <= area.max.x) return { x, y }
  }
  return null
}

/**
 * Pack selected sheet-content items inside `sheetDrawingArea(sheet)` and build
 * a single atomic `batch_edits` command placing every selected spec sheet,
 * live legend, and detail assembly viewport.
 */
export function buildSheetContentPlacementBatch(
  sheet: Sheet,
  model: ModelState,
  entries: readonly SheetContentLibraryEntry[],
  makeId: (prefix: string) => string = newId,
  serverFeatures: readonly string[] = [],
): { readonly command: Extract<Command, { readonly type: 'batch_edits' }>; readonly placedIds: readonly string[] } | null {
  if (entries.length === 0) return null
  const area = sheetDrawingArea(sheet)
  const knownDisciplines = withModelStatePacks(model, () => new Set(listDisciplines().map((d) => d.id)))

  const steps: BatchStep[] = []
  const placedIds: string[] = []

  for (const entry of entries) {
    if (entry.kind === 'spec_sheet') {
      const itemId = makeId('spec')
      // Flatten `definition.sections` into a live field block template so placement succeeds
      // atomically and prints cleanly on screen and in PDF.
      steps.push({
        type: 'add_field_block',
        itemId,
        sheetId: sheet.id,
        at: area.min,
        block: {
          template: flattenSpecSheetToTemplate(entry.item.name, entry.item.definition),
          title: entry.item.name.slice(0, 120),
        },
      })
      placedIds.push(itemId)
      continue
    }

    if (entry.kind === 'standard_legend') {
      const itemId = makeId('leg')
      steps.push({
        type: 'add_field_block',
        itemId,
        sheetId: sheet.id,
        at: area.min,
        block: {
          template: entry.item.name,
          title: (entry.item.title ?? entry.item.name).slice(0, 120),
          table: entry.item.definition,
        },
      })
      placedIds.push(itemId)
      continue
    }

    const assembly = entry.assembly
    const scale = assembly.defaultScale ?? DEFAULT_DETAIL_SCALE
    const viewId = makeId('detview')
    const viewportId = makeId('vp')
    const viewDiscipline = knownDisciplines.has(assembly.discipline) ? assembly.discipline : undefined

    steps.push({
      type: 'create_view',
      viewId,
      name: assembly.name.slice(0, 120),
      viewType: 'detail',
      props: {
        scale,
        ...(viewDiscipline ? { discipline: viewDiscipline } : {}),
      },
    })
    const expanded = withModelStatePacks(model, () =>
      detailAssemblyCommands(assembly, {
        ownerId: viewId,
        idPrefix: `${viewId}-d`,
        origin: { x: 0, y: 0 },
        detailGroup: assembly.id,
      }),
    )
    for (const cmd of expanded) steps.push(cmd)
    steps.push({
      type: 'set_view_crop',
      viewId,
      fit: true,
    })
    // A detail from the firm or project library remembers which item and revision it was
    // copied from, so a newer revision can be offered later. The copy itself stays independent.
    if (serverFeatures.includes(DETAIL_SOURCE_FEATURE) && entry.libraryItem && entry.source?.scopeId) {
      const placed = withModelStatePacks(model, () => detailSourceOf(entry.libraryItem as DetailAssemblyItem, { id: entry.source?.scopeId ?? '', name: entry.source?.scopeName ?? '' }, assembly))
      steps.push({ type: 'set_view_properties', viewId, props: { detailSource: placed } })
    }
    steps.push({
      type: 'place_viewport',
      viewportId,
      sheetId: sheet.id,
      viewId,
      center: area.min,
      scale,
    })
    placedIds.push(viewportId)
  }

  if (steps.length > MAX_EDIT_BATCH_STEPS) throw new Error(`These details require ${steps.length} edits. Select fewer items or split the drawing to fit the ${MAX_EDIT_BATCH_STEPS}-edit limit.`)
  // Preview on an immutable model. Only the final positions are submitted,
  // and a failed fit leaves the sheet untouched.
  const measure = (commands: BatchStep[]) => {
    const preview = withUpgradePolicy(
      (feature) => serverFeatures.includes(feature),
      () => executeCommand(model, { type: 'batch_edits', commands }),
    )
    if (!preview.ok) throw new Error(preview.error.message)
    return withModelStatePacks(preview.model, () => contentBoxes(preview.model, sheet))
  }
  const boxes = measure(steps)
  const selected = new Set(placedIds)
  const occupied = [...boxes].filter(([id]) => !selected.has(id)).map(([, box]) => box)
  const commands: BatchStep[] = []
  for (const step of steps) {
    if (step.type !== 'add_field_block' && step.type !== 'place_viewport') {
      commands.push(step)
      continue
    }
    const box = boxes.get(step.type === 'add_field_block' ? step.itemId : step.viewportId)
    if (!box) return null
    const slot = freeSlot(area, occupied, box)
    if (!slot) return null
    occupied.push({ ...box, ...slot })
    const translate = (point: Vec2) => ({ x: point.x + slot.x - box.x, y: point.y + slot.y - box.y })
    commands.push(step.type === 'add_field_block'
      ? { ...step, at: translate(step.at) }
      : { ...step, center: translate(step.center) })
  }
  // Live legends and tables reflow next to other blocks and viewport edges.
  // Check the actual destination layout before accepting a multi-item sheet.
  if (occupied.length > 1) {
    const final = measure(commands)
    for (const id of selected) {
      const box = final.get(id)
      if (!box || box.x < area.min.x - 0.001 || box.y < area.min.y - 0.001 ||
          box.x + box.w > area.max.x + 0.001 || box.y + box.h > area.max.y + 0.001) return null
      for (const [otherId, other] of final) {
        if (otherId !== id && box.x < other.x + other.w && other.x < box.x + box.w &&
            box.y < other.y + other.h && other.y < box.y + box.h) return null
      }
    }
  }
  return {
    command: {
      type: 'batch_edits',
      label: `Place ${entries.length} sheet content item${entries.length === 1 ? '' : 's'} on ${sheet.number}`,
      commands,
    },
    placedIds,
  }
}

const KIND_META: Readonly<Record<SheetContentKind, { readonly label: string; readonly icon: typeof BookOpen }>> = {
  spec_sheet: { label: 'Spec sheet', icon: BookOpen },
  standard_legend: { label: 'Legend', icon: LayoutList },
  detail_assembly: { label: 'Detail assembly', icon: Puzzle },
}

/**
 * Sheets › Content Library: multi-select browser for reusable specification
 * sheets, live discipline legends, and 2D detail assemblies. Places every
 * checked item inside `sheetDrawingArea(sheet)` as a single atomic
 * `batch_edits` command so one Ctrl+Z removes the entire placement cleanly.
 */
/** The firm and project details a host's library holds, as dialog entries (a detail the built-in or add-on list already has is not repeated). */
export function libraryDetailEntries(
  layers: readonly import('@permitzip/bim-library').DetailLibraryLayer[],
  model: ModelState,
  already: ReadonlySet<string>,
): readonly SheetContentLibraryEntry[] {
  return withModelStatePacks(model, () => {
    const out: SheetContentLibraryEntry[] = []
    const { entries } = mergeDetailEntries(layers, [], detailAssemblyById)
    for (const entry of entries) {
      const { source, item, assembly } = entry
      if (!item || source.kind === 'builtin' || source.kind === 'pack' || already.has(entry.id)) continue
      out.push({
        kind: 'detail_assembly',
        id: entry.id,
        name: entry.name,
        discipline: entry.discipline,
        subtitle: entry.description ?? entry.category,
        assembly,
        libraryItem: item,
        source: { kind: source.kind, scopeName: source.scopeName, scopeId: source.scope },
      })
    }
    return out
  })
}

export function SheetContentLibraryDialog({ sheet, model, submit, onClose, onPlaced, detailLibrary, getServerFeatures }: SheetContentLibraryDialogProps) {
  const baseEntries = useMemo(() => collectSheetContentEntries(model), [model])
  const [resolved, setResolved] = useState<{ access: DetailLibraryAccess; data: LoadedDetailLibrary } | null>(null)
  const library = resolved && resolved.access === detailLibrary ? resolved.data : null
  const libraryNotes = library?.notes ?? []
  useEffect(() => {
    if (!detailLibrary?.port) return
    let live = true
    void loadDetailLibrary(detailLibrary).then((loaded) => {
      if (!live) return
      setResolved({ access: detailLibrary, data: loaded })
    })
    return () => {
      live = false
    }
  }, [detailLibrary])
  const entries = useMemo(
    () => [...baseEntries, ...libraryDetailEntries(library?.layers ?? [], model, new Set(baseEntries.map((e) => e.id)))],
    [baseEntries, library, model],
  )
  const [search, setSearch] = useState('')
  const [discipline, setDiscipline] = useState<string>(ALL_DISCIPLINES)
  const [kindFilter, setKindFilter] = useState<SheetContentKind | 'all'>('all')
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [error, setError] = useState<string | null>(null)

  const disciplineOptions = useMemo(() => {
    const ids = Array.from(new Set(entries.map((e) => e.discipline))).sort()
    return ids.map((id) => ({ id, label: disciplineLabel(id) }))
  }, [entries])

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return entries.filter((entry) => {
      if (discipline !== ALL_DISCIPLINES && entry.discipline !== discipline) return false
      if (kindFilter !== 'all' && entry.kind !== kindFilter) return false
      if (!needle) return true
      const hay = `${entry.name} ${entry.subtitle} ${entry.discipline} ${KIND_META[entry.kind].label}`.toLowerCase()
      return hay.includes(needle)
    })
  }, [entries, discipline, kindFilter, search])

  const selectedEntries = useMemo(() => entries.filter((e) => selectedIds.has(e.id)), [entries, selectedIds])
  const [previewId, setPreviewId] = useState<string | null>(null)
  const previewEntry = previewId ? entries.find((e) => e.id === previewId) : undefined
  // Drawn only for the one detail being looked at, by the renderer sheets and PDFs use.
  const preview = useMemo(() => {
    if (previewEntry?.kind !== 'detail_assembly') return null
    return withModelStatePacks(model, () => detailAssemblyPreview(previewEntry.assembly, unitSystemOf(model)))
  }, [model, previewEntry])
  const previewSrc = preview?.ok ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.svg)}` : null

  const toggleItem = (id: string) => {
    setError(null)
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (selectedEntries.length === 0) return
    setError(null)
    let built: ReturnType<typeof buildSheetContentPlacementBatch>
    try {
      built = buildSheetContentPlacementBatch(sheet, model, selectedEntries, newId, getServerFeatures?.())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not measure the selected items.')
      return
    }
    if (!built) {
      setError('Not enough space on this sheet. Select fewer items or free up space and try again.')
      return
    }
    const refusal = submit(built.command, built.command.label)
    if (refusal) {
      setError(refusal)
      return
    }
    onPlaced(built.placedIds)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex max-h-[min(82vh,720px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        data-testid="sheet-content-library-dialog"
      >
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          {/* Pinned header */}
          <div className="shrink-0 border-b border-border bg-background px-6 pt-6 pb-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Layers className="size-4 text-muted-foreground" />
                Sheet Content Library
              </DialogTitle>
              <DialogDescription>
                Choose specifications, live legends, and standard detail assemblies to place on {sheet.number}. Checked items pack into the sheet drawing area as one atomic edit.
              </DialogDescription>
            </DialogHeader>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search specifications, legends, or details…"
                  className="pl-8"
                  data-testid="sheet-content-library-search"
                />
              </div>
              <Select value={discipline} onValueChange={setDiscipline}>
                <SelectTrigger className="w-full sm:w-48" data-testid="sheet-content-library-discipline">
                  <SelectValue placeholder="All disciplines" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={ALL_DISCIPLINES}>All disciplines</SelectItem>
                    {disciplineOptions.map((opt) => (
                      <SelectItem key={opt.id} value={opt.id}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'All'],
                  ['spec_sheet', 'Spec sheets'],
                  ['standard_legend', 'Legends'],
                  ['detail_assembly', 'Detail assemblies'],
                ] as const
              ).map(([value, label]) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={kindFilter === value ? 'secondary' : 'ghost'}
                  onClick={() => setKindFilter(value)}
                  data-testid={`sheet-content-filter-${value}`}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          {previewEntry?.kind === 'detail_assembly' && (
            <div className="shrink-0 border-b border-border bg-muted/30 px-6 py-3" data-testid="sheet-content-preview">
              <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {previewEntry.name} · {scaleLabel(previewEntry.assembly.defaultScale ?? DEFAULT_DETAIL_SCALE, unitSystemOf(model))}
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setPreviewId(null)} data-testid="sheet-content-preview-close">
                  Close preview
                </Button>
              </div>
              {previewSrc ? (
                // Paper is white whatever the screen theme: this is the drawing as it prints.
                <img src={previewSrc} alt={`Preview of ${previewEntry.name}`} className="mx-auto max-h-56 w-full rounded-md border border-border bg-white object-contain" data-testid="sheet-content-preview-image" />
              ) : (
                <p className="text-sm text-destructive" role="alert" data-testid="sheet-content-preview-error">
                  {preview && !preview.ok ? preview.message : 'No preview.'}
                </p>
              )}
            </div>
          )}

          {/* Scrollable body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-3" data-testid="sheet-content-library-list">
            {libraryNotes.length > 0 && (
              <FieldDescription className="mb-2" role="status" data-testid="sheet-content-library-notes">
                {libraryNotes.join(' ')}
              </FieldDescription>
            )}
            {filtered.length === 0 ? (
              <div
                className="flex flex-col items-center justify-center rounded-md border border-dashed border-border py-10 text-center text-sm text-muted-foreground"
                data-testid="sheet-content-library-empty"
              >
                No sheet content items match this filter.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {filtered.map((entry) => {
                  const checked = selectedIds.has(entry.id)
                  const meta = KIND_META[entry.kind]
                  const Icon = meta.icon
                  return (
                    <label
                      key={entry.id}
                      className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-card px-3 py-2.5 transition-colors hover:bg-muted/50"
                      data-testid={`sheet-content-row-${entry.id}`}
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleItem(entry.id)}
                        className="mt-0.5"
                        data-testid={`sheet-content-check-${entry.id}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="text-sm font-medium text-foreground">{entry.name}</span>
                          <Badge variant="outline" className="text-[11px]">
                            {meta.label}
                          </Badge>
                          <Badge variant="secondary" className="text-[11px]">
                            {disciplineLabel(entry.discipline)}
                          </Badge>
                          {entry.kind === 'detail_assembly' && entry.source && (
                            <Badge variant="outline" className="text-[11px]" data-testid={`sheet-content-source-${entry.id}`}>
                              {entry.source.kind === 'project' ? 'Project' : entry.source.kind === 'file' ? 'File' : 'Firm'} · {entry.source.scopeName}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{entry.subtitle}</p>
                      </div>
                      {entry.kind === 'detail_assembly' && (
                        <Button
                          type="button"
                          variant={previewId === entry.id ? 'secondary' : 'ghost'}
                          size="sm"
                          aria-label={`Preview ${entry.name}`}
                          onClick={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            setPreviewId((cur) => (cur === entry.id ? null : entry.id))
                          }}
                          data-testid={`sheet-content-preview-${entry.id}`}
                        >
                          <Eye className="size-3.5" />
                          Preview
                        </Button>
                      )}
                    </label>
                  )
                })}
              </div>
            )}
          </div>

          {/* Pinned footer */}
          <div className="shrink-0 border-t border-border bg-muted/30 px-6 py-4">
            {error && (
              <FieldDescription className="mb-3 text-destructive" role="alert" data-testid="sheet-content-library-error">
                {error}
              </FieldDescription>
            )}
            <DialogFooter className="flex items-center justify-between gap-2 sm:justify-between">
              <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="sheet-content-library-count">
                <span>
                  {selectedEntries.length} item{selectedEntries.length === 1 ? '' : 's'} selected
                </span>
                {selectedEntries.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedIds(new Set())}
                    data-testid="sheet-content-library-clear"
                  >
                    Clear
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={selectedEntries.length === 0}
                  data-testid="sheet-content-library-place"
                >
                  Place on {sheet.number}
                </Button>
              </div>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
