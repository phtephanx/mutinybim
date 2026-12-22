'use client'

import { DrawingScaleSelect } from './DrawingScaleSelect'
import { TooltipHint } from '../../ui/tooltip'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Lock, Plus, RefreshCw, Settings2, Trash2, Unlink } from 'lucide-react'
import {
  isReadonlyArray,
  KNOWN_VIEW_TEMPLATE_KERNEL_KEYS,
  type UnitSystem,
  VIEW_TEMPLATE_LOCK_GROUP_KEYS,
  VIEW_TEMPLATE_LOCK_KEYS,
  disciplineLabel,
  elementsOfKind,
  extractTemplateProps,
  firstPartyServiceRegistry,
  scaleLabel,
  type Level,
  type ModelState,
  type ViewElement,
  type ViewProps,
  type ViewPropsPatch,
  type ViewTemplateElement,
  type ViewTemplateLockKey,
  type ViewType,
} from '@permitzip/bim-kernel'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Separator } from '../../ui/separator'
import { CategoryGraphicsTable } from '../graphics/CategoryGraphicsTable'
import { CircuitGraphicsFields } from './CircuitGraphicsFields'
import { PhotometricsFields } from './PhotometricsFields'
import {
  AnnotationsFields,
  DraftingCategoriesFields,
  HeightRangeFields,
  LinesFields,
  VISUAL_STYLE_LABEL,
  viewDisciplineChoices,
  type QuickProps,
} from './ViewPropertyFields'
import { VIEW_TYPE_LABEL, newId, type SubmitCommand } from './types'

export const TEMPLATE_LOCK_LABELS: Readonly<Record<ViewTemplateLockKey, string>> = {
  view_range: 'View range',
  category_overrides: 'Visibility / Graphics',
  detail_level: 'Detail & scale',
  visual_style: 'Visual style',
  discipline: 'Discipline',
  annotations: 'Annotations',
  pack_props: 'Trade graphics',
}

export const TEMPLATE_LOCK_HINTS: Readonly<Record<ViewTemplateLockKey, string>> = {
  view_range: 'Top plane, cut height, bottom, view depth, and RCP underlay.',
  category_overrides: 'Category visibility, halftones, pens, and drafting categories.',
  detail_level: 'Detail level, scale, symbol size, line codes, stacked-run offsets, and cut pattern.',
  visual_style: 'Visual style and hidden-line display.',
  discipline: 'Discipline, browser group, and reference disciplines.',
  annotations: 'Clearance labels and repetitive device marks.',
  pack_props: 'Add-on graphics, overlays, and custom view properties.',
}

const DETACH_PRESERVE_HINT = "Detaches the template while keeping this view's current settings."

const NULLABLE_TEMPLATE_KEYS = [
  'discipline',
  'viewBottomMm',
  'viewTopMm',
  'viewTopRef',
  'browserGroup',
  'sortOrder',
  'atmosphere',
] as const

const ARRAY_TEMPLATE_KEYS = [
  'hiddenCategories',
  'hiddenDraftingCategories',
  'hiddenLineCategories',
  'showReferenceDisciplines',
] as const

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !isReadonlyArray(value)
}

function cloneValue<T>(value: T): T {
  if (isReadonlyArray(value)) return value.map((item) => cloneValue(item)) as unknown as T
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = cloneValue(v)
    return out as unknown as T
  }
  return value
}

function sameTemplateValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === undefined && b === undefined) return true
  if (isReadonlyArray(a) && isReadonlyArray(b)) {
    return a.length === b.length && a.every((item, idx) => sameTemplateValue(item, b[idx]))
  }
  if (isPlainRecord(a) && isPlainRecord(b)) {
    const aKeys = Object.keys(a).filter((k) => a[k] !== undefined)
    const bKeys = Object.keys(b).filter((k) => b[k] !== undefined)
    if (aKeys.length !== bKeys.length) return false
    return aKeys.every((k) => sameTemplateValue(a[k], b[k]))
  }
  return false
}

/**
 * Extract reusable template properties from a view's resolved props for the chosen lock groups.
 * Delegates to the canonical kernel helper (`extractTemplateProps`).
 */
export function extractTemplatePropsFromView(
  resolvedProps: ViewProps,
  locks: readonly ViewTemplateLockKey[],
): ViewPropsPatch {
  return extractTemplateProps(resolvedProps, locks) as ViewPropsPatch
}

/** Whether the view currently carries any explicit settings for a given lock group. */
export function viewHasGroupSettings(resolvedProps: ViewProps, group: ViewTemplateLockKey): boolean {
  const raw = resolvedProps as Readonly<Record<string, unknown>>
  if (group === 'pack_props') {
    return Object.entries(raw).some(([key, value]) => {
      if (KNOWN_VIEW_TEMPLATE_KERNEL_KEYS.has(key) || value === undefined) return false
      if (isPlainRecord(value)) {
        return Object.keys(value).some((subKey) => subKey !== 'hints' && value[subKey] !== undefined)
      }
      return true
    })
  }
  return VIEW_TEMPLATE_LOCK_GROUP_KEYS[group].some((key) => {
    const v = raw[key]
    if (v === undefined) return false
    if (Array.isArray(v)) return v.length > 0
    if (isPlainRecord(v)) return Object.keys(v).length > 0
    return true
  })
}

/** Sensible initial lock groups when creating a new template from the active view. */
export function defaultLocksForView(view: ViewElement, resolvedProps: ViewProps): ViewTemplateLockKey[] {
  const isPlan = view.viewType === 'floor_plan' || view.viewType === 'ceiling_plan'
  const out: ViewTemplateLockKey[] = ['category_overrides']
  if (view.viewType !== 'detail') {
    out.push('discipline', 'visual_style')
  }
  if (view.viewType !== 'three_d') {
    out.push('detail_level')
  }
  if (isPlan) {
    out.push('view_range', 'annotations')
  }
  if (viewHasGroupSettings(resolvedProps, 'pack_props')) {
    out.push('pack_props')
  }
  return out
}

function applyDraftPropsPatch(current: ViewProps, patch: ViewPropsPatch): ViewProps {
  const next: Record<string, unknown> = { ...(cloneValue(current) as Record<string, unknown>) }
  for (const [key, value] of Object.entries(patch as Readonly<Record<string, unknown>>)) {
    if (value === undefined) continue
    if (value === null) {
      delete next[key]
      continue
    }
    if (key === 'categoryOverrides' && isPlainRecord(value) && Object.keys(value).length === 0) {
      delete next[key]
      continue
    }
    if (!KNOWN_VIEW_TEMPLATE_KERNEL_KEYS.has(key) && isPlainRecord(value)) {
      const cleaned: Record<string, unknown> = {}
      for (const [subKey, subVal] of Object.entries(value)) {
        if (subKey === 'hints' || subVal === undefined) continue
        cleaned[subKey] = cloneValue(subVal)
      }
      if (Object.keys(cleaned).length > 0) next[key] = cleaned
      else delete next[key]
      continue
    }
    next[key] = cloneValue(value)
  }
  return next as ViewProps
}

function buildTemplatePropsPatch(before: ViewProps, after: ViewProps): ViewPropsPatch {
  const beforeRec = before as Readonly<Record<string, unknown>>
  const afterRec = after as Readonly<Record<string, unknown>>
  const patch: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(afterRec)) {
    if (value === undefined) continue
    if (!KNOWN_VIEW_TEMPLATE_KERNEL_KEYS.has(key) && isPlainRecord(value)) {
      const cleaned: Record<string, unknown> = {}
      for (const [subKey, subVal] of Object.entries(value)) {
        if (subKey === 'hints' || subVal === undefined) continue
        cleaned[subKey] = cloneValue(subVal)
      }
      if (Object.keys(cleaned).length > 0) patch[key] = cleaned
    } else {
      patch[key] = cloneValue(value)
    }
  }

  for (const key of NULLABLE_TEMPLATE_KEYS) {
    if (beforeRec[key] !== undefined && afterRec[key] === undefined) {
      patch[key] = null
    }
  }
  if (beforeRec.categoryOverrides !== undefined && afterRec.categoryOverrides === undefined) {
    patch.categoryOverrides = {}
  }
  if (beforeRec.lineWeights !== undefined && afterRec.lineWeights === undefined) {
    patch.lineWeights = {}
  }
  for (const key of ARRAY_TEMPLATE_KEYS) {
    if (beforeRec[key] !== undefined && afterRec[key] === undefined) {
      patch[key] = []
    }
  }

  return patch as ViewPropsPatch
}

function summarizeGroupProps(props: ViewProps, group: ViewTemplateLockKey, units: UnitSystem): string {
  switch (group) {
    case 'detail_level': {
      const parts: string[] = []
      if (props.detailLevel) parts.push(props.detailLevel.charAt(0).toUpperCase() + props.detailLevel.slice(1))
      if (props.scale !== undefined) parts.push(scaleLabel(props.scale, units))
      return parts.length > 0 ? parts.join(' · ') : 'Default'
    }
    case 'visual_style': {
      const style = props.visualStyle ? VISUAL_STYLE_LABEL[props.visualStyle].label : 'Default'
      return props.showHiddenLines ? `${style} · Hidden lines` : style
    }
    case 'discipline': {
      const parts: string[] = []
      parts.push(props.discipline ? disciplineLabel(props.discipline) : 'All in ink')
      if (props.browserGroup) parts.push(props.browserGroup)
      return parts.join(' · ')
    }
    case 'view_range': {
      if (props.viewTopRef === 'level_above') return 'Top: level above'
      if (props.viewTopRef === 'unlimited') return 'Top: unlimited'
      if (props.cutHeightMm !== undefined) return `Cut ${(props.cutHeightMm / 304.8).toFixed(1)} ft`
      return 'Default'
    }
    case 'category_overrides': {
      const ovCount = Object.keys(props.categoryOverrides ?? {}).length + (props.hiddenCategories?.length ?? 0)
      const draftCount = props.hiddenDraftingCategories?.length ?? 0
      const parts: string[] = []
      if (ovCount > 0) parts.push(`${ovCount} override${ovCount === 1 ? '' : 's'}`)
      if (draftCount > 0) parts.push(`${draftCount} drafting hidden`)
      return parts.length > 0 ? parts.join(' · ') : 'Default'
    }
    case 'annotations': {
      const parts: string[] = []
      if (props.hideDeviceMarks) parts.push('Hide device marks')
      if (props.showClearanceLabels === false) parts.push('No clearance labels')
      return parts.length > 0 ? parts.join(' · ') : 'Default'
    }
    case 'pack_props': {
      const raw = props as Readonly<Record<string, unknown>>
      const count = Object.keys(raw).filter((k) => !KNOWN_VIEW_TEMPLATE_KERNEL_KEYS.has(k) && raw[k] !== undefined).length
      return count > 0 ? `${count} add-on setting${count === 1 ? '' : 's'}` : 'Default'
    }
  }
}

function viewTypeLabel(viewType: ViewType): string {
  if (viewType === 'profile') return 'Profile'
  return VIEW_TYPE_LABEL[viewType]
}

function makeTemplateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return newId('vt')
  }
  return `vt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function suggestTemplateName(view: ViewElement, existing: readonly ViewTemplateElement[]): string {
  const taken = new Set(existing.map((t) => t.name.trim().toLowerCase()))
  const base = `${view.name} Template`.trim()
  if (!taken.has(base.toLowerCase())) return base
  for (let i = 2; i <= 50; i += 1) {
    const candidate = `${base} ${i}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${base} (${Date.now().toString(36)})`
}

function isTemplateCompatibleWithView(template: ViewTemplateElement, viewType: ViewType): boolean {
  return !template.viewTypes || template.viewTypes.length === 0 || template.viewTypes.includes(viewType)
}

export interface TemplateLockNoticeProps {
  readonly template: ViewTemplateElement
  readonly group: ViewTemplateLockKey
  readonly canEdit: boolean
  readonly onEditLocks: () => void
  readonly onDetach: () => void
  /** Optional suffix to keep test IDs unique when one lock group governs multiple sections. */
  readonly testIdSuffix?: string
}

/**
 * Compact inline notice shown inside inspector sections locked by the active View Template
 * so engineers immediately see why controls are disabled and can edit the template or detach in one click.
 */
export function TemplateLockNotice({ template, group, canEdit, onEditLocks, onDetach, testIdSuffix }: TemplateLockNoticeProps) {
  const key = testIdSuffix ?? group
  return (
    <div
      className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md border border-border/70 bg-muted/40 px-2 py-1.5 text-xs text-muted-foreground"
      data-testid={`vp-lock-notice-${key}`}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <Lock className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 break-words whitespace-normal">
          Locked by <span className="font-medium text-foreground">{template.name}</span>.
        </span>
      </span>
      {canEdit && (
        <span className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="link"
            size="xs"
            className="h-auto p-0 text-xs text-foreground"
            data-testid={`vp-lock-notice-edit-${key}`}
            onClick={onEditLocks}
          >
            Edit template
          </Button>
          <Button
            type="button"
            variant="link"
            size="xs"
            className="h-auto p-0 text-xs text-foreground"
            title={DETACH_PRESERVE_HINT}
            data-testid={`vp-lock-notice-detach-${key}`}
            onClick={onDetach}
          >
            Detach
          </Button>
        </span>
      )}
    </div>
  )
}

export interface ManageTemplateRequest {
  readonly templateId: string | null
  readonly focusGroup?: ViewTemplateLockKey
  readonly nonce: number
}

interface ViewTemplateSectionProps {
  readonly units: UnitSystem
  readonly view: ViewElement
  readonly resolvedProps: ViewProps
  readonly boundTemplate: ViewTemplateElement | null
  readonly elements?: ModelState['elements']
  readonly canEdit: boolean
  readonly disabledHint?: string
  readonly submit: SubmitCommand
  readonly onApplyTemplate: (templateId: string | null) => void
  /** External request from a locked section's "Edit template" button to open the Manage dialog focused on that group. */
  readonly manageRequest?: ManageTemplateRequest | null
}

/**
 * View Template controls inside ViewPropertiesPanel:
 * - Assign / switch / detach a compatible template on the active view (non-destructive detach)
 * - Inspect active template lock badges with one-click Edit template or Detach
 * - Create a reusable View Template from the current view's settings
 * - Manage existing templates (rename, edit locked groups and properties directly, sync settings from view, delete)
 */
export function ViewTemplateSection({
  units,
  view,
  resolvedProps,
  boundTemplate,
  elements,
  canEdit,
  disabledHint,
  submit,
  onApplyTemplate,
  manageRequest,
}: ViewTemplateSectionProps) {
  const [createOpen, setCreateOpen] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  const [manageInitialId, setManageInitialId] = useState<string | null>(null)
  const [manageFocusGroup, setManageFocusGroup] = useState<ViewTemplateLockKey | null>(null)

  const allTemplates = useMemo<readonly ViewTemplateElement[]>(() => {
    if (!elements) return []
    return elementsOfKind(elements, 'view_template')
      .filter((el) => !el.deleted)
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [elements])

  const levels = useMemo<readonly Level[]>(
    () => (elements ? elementsOfKind(elements, 'level') : []),
    [elements],
  )

  const compatibleTemplates = useMemo<readonly ViewTemplateElement[]>(
    () => allTemplates.filter((t) => isTemplateCompatibleWithView(t, view.viewType)),
    [allTemplates, view.viewType],
  )

  const boundViewsByTemplate = useMemo<ReadonlyMap<string, readonly ViewElement[]>>(() => {
    const map = new Map<string, ViewElement[]>()
    if (!manageOpen || !elements) return map
    for (const el of elementsOfKind(elements, 'view')) {
      if (el.deleted) continue
      const tid = el.props?.viewTemplateId
      if (!tid) continue
      const list = map.get(tid) ?? []
      list.push(el)
      map.set(tid, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name))
    }
    return map
  }, [elements, manageOpen])

  useEffect(() => {
    if (!manageRequest) return
    setManageInitialId(manageRequest.templateId)
    setManageFocusGroup(manageRequest.focusGroup ?? null)
    setManageOpen(true)
  }, [manageRequest])

  const openManage = (
    templateId: string | null = boundTemplate?.id ?? allTemplates[0]?.id ?? null,
    focusGroup: ViewTemplateLockKey | null = null,
  ) => {
    setManageInitialId(templateId)
    setManageFocusGroup(focusGroup)
    setManageOpen(true)
  }

  return (
    <>
      <Field data-testid="vp-view-template-section" className="gap-1">
        <div className="flex flex-wrap items-center gap-1">
          <FieldLabel className="mr-auto text-xs" htmlFor="vp-view-template">View template</FieldLabel>
          <TooltipHint text={disabledHint ?? 'Save view as a template'}>
            <span className="inline-flex">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={!canEdit}
                aria-label="Save view as a template"
                data-testid="vp-template-create"
                onClick={() => setCreateOpen(true)}
              >
                <Plus aria-hidden />
              </Button>
            </span>
          </TooltipHint>
          <TooltipHint text="Manage view templates">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Manage view templates"
              data-testid="vp-template-manage"
              onClick={() => openManage(boundTemplate?.id ?? compatibleTemplates[0]?.id ?? allTemplates[0]?.id ?? null)}
            >
              <Settings2 aria-hidden />
            </Button>
          </TooltipHint>
        </div>
        <Select
          value={boundTemplate?.id ?? '__none__'}
          onValueChange={(v) => onApplyTemplate(v === '__none__' ? null : v)}
          disabled={!canEdit}
        >
          <SelectTrigger id="vp-view-template" size="sm" data-testid="vp-view-template" title={disabledHint}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="__none__" data-testid="vp-view-template-none">
                None (custom)
              </SelectItem>
              {compatibleTemplates.map((t) => (
                <SelectItem key={t.id} value={t.id} data-testid={`vp-view-template-${t.id}`}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {boundTemplate && (
          <div
            className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border/70 bg-muted/35 p-2 text-xs"
            data-testid="vp-template-lock-banner"
          >
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                <Lock className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                <TooltipHint text={boundTemplate.name}>
                  <span className="truncate">
                    {boundTemplate.name}
                  </span>
                </TooltipHint>
              </span>
              {canEdit && (
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="h-auto p-0 text-xs text-foreground"
                    data-testid="vp-template-edit-locks"
                    onClick={() => openManage(boundTemplate.id)}
                  >
                    Edit template
                  </Button>
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="h-auto p-0 text-xs text-foreground"
                    title={DETACH_PRESERVE_HINT}
                    data-testid="vp-template-detach"
                    onClick={() => onApplyTemplate(null)}
                  >
                    Detach
                  </Button>
                </div>
              )}
            </div>
            {boundTemplate.description && (
              <p className="min-w-0 break-words whitespace-normal text-muted-foreground">{boundTemplate.description}</p>
            )}
            <div className="flex flex-wrap items-center gap-1" data-testid="vp-template-lock-badges">
              {boundTemplate.locks.length > 0 ? (
                boundTemplate.locks.map((key) => (
                  <Badge
                    key={key}
                    variant="secondary"
                    className="px-1.5 py-0 text-[11px] font-normal"
                    data-testid={`vp-template-lock-badge-${key}`}
                  >
                    {TEMPLATE_LOCK_LABELS[key]}
                  </Badge>
                ))
              ) : (
                <span className="text-muted-foreground">No property groups locked.</span>
              )}
            </div>
          </div>
        )}
      </Field>

      {createOpen && (
        <CreateViewTemplateDialog
          view={view}
          resolvedProps={resolvedProps}
          existingTemplates={allTemplates}
          submit={submit}
          onClose={() => setCreateOpen(false)}
        />
      )}

      {manageOpen && (
        <ManageViewTemplatesDialog
          units={units}
          view={view}
          resolvedProps={resolvedProps}
          boundTemplate={boundTemplate}
          templates={allTemplates}
          levels={levels}
          boundViewsByTemplate={boundViewsByTemplate}
          initialTemplateId={manageInitialId}
          initialFocusGroup={manageFocusGroup}
          canEdit={canEdit}
          submit={submit}
          onApplyTemplate={onApplyTemplate}
          onOpenCreate={() => {
            setManageOpen(false)
            setCreateOpen(true)
          }}
          onClose={() => setManageOpen(false)}
        />
      )}
    </>
  )
}

interface CreateDialogProps {
  readonly view: ViewElement
  readonly resolvedProps: ViewProps
  readonly existingTemplates: readonly ViewTemplateElement[]
  readonly submit: SubmitCommand
  readonly onClose: () => void
}

function CreateViewTemplateDialog({ view, resolvedProps, existingTemplates, submit, onClose }: CreateDialogProps) {
  const [name, setName] = useState(() => suggestTemplateName(view, existingTemplates))
  const [description, setDescription] = useState('')
  const [restrictType, setRestrictType] = useState(true)
  const [applyNow, setApplyNow] = useState(true)
  const [locks, setLocks] = useState<readonly ViewTemplateLockKey[]>(() => defaultLocksForView(view, resolvedProps))
  const [error, setError] = useState<string | null>(null)

  const trimmedName = name.trim()
  const duplicate = existingTemplates.some((t) => t.name.trim().toLowerCase() === trimmedName.toLowerCase())

  const toggleLock = (key: ViewTemplateLockKey, checked: boolean) => {
    setLocks((prev) => (checked ? (prev.includes(key) ? prev : [...prev, key]) : prev.filter((k) => k !== key)))
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!trimmedName) {
      setError('Enter a name for the view template.')
      return
    }
    if (duplicate) {
      setError(`A view template named "${trimmedName}" already exists. Pick another name.`)
      return
    }
    setError(null)
    const viewTemplateId = makeTemplateId()
    const props = extractTemplatePropsFromView(resolvedProps, locks)
    const trimmedDesc = description.trim()
    const createRefusal = submit(
      {
        type: 'create_view_template',
        viewTemplateId,
        name: trimmedName,
        ...(trimmedDesc ? { description: trimmedDesc } : {}),
        ...(restrictType ? { viewTypes: [view.viewType] } : {}),
        locks: [...locks],
        props,
      },
      `create view template ${trimmedName}`,
    )
    if (createRefusal) {
      setError(createRefusal)
      return
    }
    if (applyNow) {
      const applyRefusal = submit(
        {
          type: 'set_view_properties',
          viewId: view.id,
          props: { viewTemplateId },
        },
        `apply view template ${trimmedName}`,
      )
      if (applyRefusal) {
        setError(applyRefusal)
        return
      }
    }
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto" data-testid="create-view-template-dialog">
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Create view template from view</DialogTitle>
            <DialogDescription>
              Captures the current Visibility / Graphics and display settings from <span className="font-medium text-foreground">{view.name}</span> into a reusable template.
            </DialogDescription>
          </DialogHeader>

          <FieldGroup className="gap-3">
            <Field>
              <FieldLabel htmlFor="vt-create-name">Template name</FieldLabel>
              <Input
                id="vt-create-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  if (error) setError(null)
                }}
                placeholder="e.g. Level 1 Floor Plan, Reflected Ceiling Plan"
                maxLength={120}
                autoFocus
                data-testid="vt-create-name"
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="vt-create-description">Description (optional)</FieldLabel>
              <Input
                id="vt-create-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What views should use this template?"
                maxLength={400}
                data-testid="vt-create-description"
              />
            </Field>

            <Field>
              <FieldLabel>Property groups to lock</FieldLabel>
              <FieldDescription className="text-xs">
                Locked groups are controlled by the template on every bound view; unchecked groups remain editable per view.
              </FieldDescription>
              <div className="flex flex-col gap-2 pt-1">
                {VIEW_TEMPLATE_LOCK_KEYS.map((key) => {
                  const checked = locks.includes(key)
                  const hasValues = viewHasGroupSettings(resolvedProps, key)
                  return (
                    <Field key={key} orientation="horizontal">
                      <Checkbox
                        id={`vt-create-lock-${key}`}
                        checked={checked}
                        data-testid={`vt-create-lock-${key}`}
                        onCheckedChange={(v) => toggleLock(key, v === true)}
                      />
                      <FieldContent>
                        <FieldLabel htmlFor={`vt-create-lock-${key}`} className="font-normal">
                          <span>{TEMPLATE_LOCK_LABELS[key]}</span>
                          {hasValues && (
                            <span className="ml-1.5 text-[11px] text-muted-foreground">(from view)</span>
                          )}
                        </FieldLabel>
                        <FieldDescription className="text-xs">{TEMPLATE_LOCK_HINTS[key]}</FieldDescription>
                      </FieldContent>
                    </Field>
                  )
                })}
              </div>
            </Field>

            <Separator />

            <FieldGroup className="gap-2">
              <Field orientation="horizontal">
                <Checkbox
                  id="vt-create-restrict-type"
                  checked={restrictType}
                  data-testid="vt-create-restrict-type"
                  onCheckedChange={(v) => setRestrictType(v === true)}
                />
                <FieldContent>
                  <FieldLabel htmlFor="vt-create-restrict-type" className="font-normal">
                    Restrict to {viewTypeLabel(view.viewType).toLowerCase()} views
                  </FieldLabel>
                  <FieldDescription className="text-xs">
                    Uncheck to allow binding this template to any view type.
                  </FieldDescription>
                </FieldContent>
              </Field>

              <Field orientation="horizontal">
                <Checkbox
                  id="vt-create-apply"
                  checked={applyNow}
                  data-testid="vt-create-apply"
                  onCheckedChange={(v) => setApplyNow(v === true)}
                />
                <FieldContent>
                  <FieldLabel htmlFor="vt-create-apply" className="font-normal">
                    Apply to this view immediately
                  </FieldLabel>
                </FieldContent>
              </Field>
            </FieldGroup>
          </FieldGroup>

          {error && (
            <p className="text-xs text-danger-600" role="alert" data-testid="vt-create-error">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" data-testid="vt-create-submit">
              {applyNow ? 'Create & apply' : 'Create template'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface ManageDialogProps {
  readonly units: UnitSystem
  readonly view: ViewElement
  readonly resolvedProps: ViewProps
  readonly boundTemplate: ViewTemplateElement | null
  readonly templates: readonly ViewTemplateElement[]
  readonly levels: readonly Level[]
  readonly boundViewsByTemplate: ReadonlyMap<string, readonly ViewElement[]>
  readonly initialTemplateId: string | null
  readonly initialFocusGroup: ViewTemplateLockKey | null
  readonly canEdit: boolean
  readonly submit: SubmitCommand
  readonly onApplyTemplate: (templateId: string | null) => void
  readonly onOpenCreate: () => void
  readonly onClose: () => void
}

function ManageViewTemplatesDialog({
  units,
  view,
  resolvedProps,
  boundTemplate,
  templates,
  levels,
  boundViewsByTemplate,
  initialTemplateId,
  initialFocusGroup,
  canEdit,
  submit,
  onApplyTemplate,
  onOpenCreate,
  onClose,
}: ManageDialogProps) {
  const [selectedId, setSelectedId] = useState<string | null>(
    () =>
      (initialTemplateId && templates.some((t) => t.id === initialTemplateId) ? initialTemplateId : null) ??
      boundTemplate?.id ??
      templates[0]?.id ??
      null,
  )

  const selected = useMemo(
    () => templates.find((t) => t.id === selectedId) ?? templates[0] ?? null,
    [templates, selectedId],
  )

  const [draftName, setDraftName] = useState(selected?.name ?? '')
  const [draftDescription, setDraftDescription] = useState(selected?.description ?? '')
  const [draftLocks, setDraftLocks] = useState<readonly ViewTemplateLockKey[]>(selected?.locks ?? [])
  const [draftProps, setDraftProps] = useState<ViewProps>(() => cloneValue((selected?.props ?? {}) as ViewProps))
  const [openGroups, setOpenGroups] = useState<ReadonlySet<ViewTemplateLockKey>>(() => {
    if (initialFocusGroup) return new Set<ViewTemplateLockKey>([initialFocusGroup])
    const first = selected?.locks[0] ?? 'detail_level'
    return new Set<ViewTemplateLockKey>([first])
  })
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const groupRefs = useRef<Partial<Record<ViewTemplateLockKey, HTMLDivElement | null>>>({})

  useEffect(() => {
    setDraftName(selected?.name ?? '')
    setDraftDescription(selected?.description ?? '')
    setDraftLocks(selected?.locks ?? [])
    setDraftProps(cloneValue((selected?.props ?? {}) as ViewProps))
  }, [selected?.id, selected?.name, selected?.description, selected?.locks, selected?.props])

  useEffect(() => {
    setConfirmDelete(false)
    setError(null)
    setStatus(null)
  }, [selected?.id])

  useEffect(() => {
    if (!initialFocusGroup) return
    setOpenGroups((prev) => (prev.has(initialFocusGroup) ? prev : new Set<ViewTemplateLockKey>([...prev, initialFocusGroup])))
    groupRefs.current[initialFocusGroup]?.scrollIntoView?.({ block: 'nearest' })
  }, [initialFocusGroup])

  const boundViews = selected ? (boundViewsByTemplate.get(selected.id) ?? []) : []
  const isBoundToCurrent = Boolean(selected && boundTemplate?.id === selected.id)
  const compatibleWithCurrent = Boolean(selected && isTemplateCompatibleWithView(selected, view.viewType))

  const sameLocks = (a: readonly ViewTemplateLockKey[], b: readonly ViewTemplateLockKey[]) =>
    a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',')

  const propsDirty = Boolean(selected && !sameTemplateValue(draftProps, (selected.props ?? {}) as ViewProps))
  const isDirty = Boolean(
    selected &&
      (draftName.trim() !== selected.name.trim() ||
        draftDescription.trim() !== (selected.description ?? '').trim() ||
        !sameLocks(draftLocks, selected.locks) ||
        propsDirty),
  )

  const toggleLock = (key: ViewTemplateLockKey, checked: boolean) => {
    setDraftLocks((prev) => (checked ? (prev.includes(key) ? prev : [...prev, key]) : prev.filter((k) => k !== key)))
    if (status) setStatus(null)
  }

  const toggleGroupOpen = (key: ViewTemplateLockKey) => {
    setOpenGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const patchDraft = (patch: ViewPropsPatch) => {
    setDraftProps((prev) => applyDraftPropsPatch(prev, patch))
    if (error) setError(null)
    if (status) setStatus(null)
  }

  const patchDraftQuick = (patch: QuickProps) => patchDraft(patch)

  const templateViewType: ViewType = useMemo(() => {
    const vts = selected?.viewTypes
    if (!vts || vts.length === 0) return view.viewType
    if (vts.includes(view.viewType)) return view.viewType
    return vts[0] ?? view.viewType
  }, [selected?.viewTypes, view.viewType])

  const supportsPlan = Boolean(
    !selected?.viewTypes?.length || selected.viewTypes.some((vt) => vt === 'floor_plan' || vt === 'ceiling_plan'),
  )
  const supportsCeilingPlan = Boolean(
    !selected?.viewTypes?.length || selected.viewTypes.includes('ceiling_plan'),
  )
  const supportsSection = Boolean(
    !selected?.viewTypes?.length || selected.viewTypes.includes('section'),
  )

  const templateView = useMemo<ViewElement>(
    () => ({
      ...view,
      viewType: templateViewType,
      props: {
        ...(view.props?.level ? { level: view.props.level } : {}),
        ...(view.props?.levelElevationMm !== undefined ? { levelElevationMm: view.props.levelElevationMm } : {}),
        ...draftProps,
      },
    }),
    [view, templateViewType, draftProps],
  )

  const disciplineChoices = useMemo(() => viewDisciplineChoices(draftProps.discipline), [draftProps.discipline])

  const handleSave = (includeCurrentViewProps = false) => {
    if (!selected) return
    const trimmedName = draftName.trim()
    if (!trimmedName) {
      setError('Template name cannot be empty.')
      return
    }
    const clash = templates.find(
      (t) => t.id !== selected.id && t.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    )
    if (clash) {
      setError(`A view template named "${clash.name}" already exists. Pick another name.`)
      return
    }
    setError(null)
    const trimmedDesc = draftDescription.trim()
    const propsPatch = includeCurrentViewProps
      ? extractTemplatePropsFromView(resolvedProps, draftLocks)
      : propsDirty
        ? buildTemplatePropsPatch((selected.props ?? {}) as ViewProps, draftProps)
        : undefined
    const refusal = submit(
      {
        type: 'update_view_template',
        viewTemplateId: selected.id,
        name: trimmedName,
        description: trimmedDesc ? trimmedDesc : null,
        locks: [...draftLocks],
        ...(propsPatch ? { props: propsPatch } : {}),
      },
      includeCurrentViewProps ? `update view template ${trimmedName} from ${view.name}` : `update view template ${trimmedName}`,
    )
    if (refusal) {
      setError(refusal)
      return
    }
    setStatus(includeCurrentViewProps ? `Updated "${trimmedName}" from ${view.name}.` : `Saved "${trimmedName}".`)
  }

  const handleDelete = () => {
    if (!selected) return
    const deletingId = selected.id
    const deletingName = selected.name
    const remaining = templates.filter((t) => t.id !== deletingId)
    const refusal = submit(
      {
        type: 'delete_view_template',
        viewTemplateId: deletingId,
      },
      `delete view template ${deletingName}`,
    )
    if (refusal) {
      setError(refusal)
      return
    }
    setConfirmDelete(false)
    setError(null)
    setStatus(`Deleted "${deletingName}".`)
    setSelectedId(remaining[0]?.id ?? null)
  }

  const renderGroupEditor = (group: ViewTemplateLockKey) => {
    switch (group) {
      case 'detail_level':
        return (
          <div className="flex flex-col gap-3">
            <Field>
              <FieldLabel htmlFor="vt-prop-scale">Scale</FieldLabel>
              <DrawingScaleSelect
                id="vt-prop-scale"
                units={units}
                value={draftProps.scale}
                disabled={!canEdit}
                onChange={(scale) => patchDraft({ scale })}
              />
            </Field>
            <LinesFields
              view={templateView}
              canEditDetail={canEdit}
              canEditVisual={false}
              showVisual={false}
              showDetail
              showPlanDetailOptions={supportsPlan}
              showCutPattern={supportsSection}
              showVisibilityGraphicsLink={false}
              set={patchDraft}
              setQuick={patchDraftQuick}
              idPrefix="vt-prop"
            />
          </div>
        )
      case 'visual_style':
        return (
          <LinesFields
            view={templateView}
            canEditDetail={false}
            canEditVisual={canEdit}
            showVisual
            showDetail={false}
            showVisibilityGraphicsLink={false}
            set={patchDraft}
            setQuick={patchDraftQuick}
            idPrefix="vt-prop"
          />
        )
      case 'discipline':
        return (
          <FieldGroup className="gap-2.5">
            <Field>
              <FieldLabel htmlFor="vt-prop-discipline">Discipline</FieldLabel>
              <Select
                value={draftProps.discipline ?? 'all'}
                disabled={!canEdit}
                onValueChange={(v) => {
                  const picked = disciplineChoices.find((d) => d.value === v)
                  if (picked) patchDraft({ discipline: picked.value === 'all' ? null : picked.value })
                }}
              >
                <SelectTrigger id="vt-prop-discipline" size="sm" data-testid="vt-prop-discipline">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {disciplineChoices.map((d) => (
                      <SelectItem key={d.value} value={d.value}>
                        {d.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="vt-prop-browser-group">Project Browser group</FieldLabel>
              <Input
                id="vt-prop-browser-group"
                data-testid="vt-prop-browser-group"
                value={draftProps.browserGroup ?? ''}
                disabled={!canEdit}
                maxLength={80}
                placeholder="Optional folder label (e.g. Mechanical)"
                onChange={(e) => {
                  const val = e.target.value
                  patchDraft({ browserGroup: val.trim() ? val : null })
                }}
              />
            </Field>
          </FieldGroup>
        )
      case 'view_range':
        return (
          <HeightRangeFields
            view={templateView}
            levels={levels}
            canEdit={canEdit}
            set={patchDraft}
            showFloorUnderlayOption={supportsCeilingPlan}
            idPrefix="vt-prop"
          />
        )
      case 'category_overrides':
        return (
          <div className="flex flex-col gap-3">
            <div data-testid="vt-prop-category-graphics">
              <CategoryGraphicsTable
                view={templateView}
                services={firstPartyServiceRegistry().rows}
                canEdit={canEdit}
                onPatch={(patch) => {
                  patchDraft(patch)
                  return null
                }}
              />
            </div>
            <Separator />
            <div className="flex flex-col gap-2">
              <div className="text-xs font-medium text-foreground">Drafting categories</div>
              <DraftingCategoriesFields
                props={draftProps}
                canEdit={canEdit}
                setQuick={patchDraftQuick}
                idPrefix="vt-prop"
              />
            </div>
          </div>
        )
      case 'annotations':
        return (
          <AnnotationsFields
            props={draftProps}
            canEdit={canEdit}
            setQuick={patchDraftQuick}
            idPrefix="vt-prop"
          />
        )
      case 'pack_props':
        return (
          <div className="flex flex-col gap-3" data-testid="vt-prop-pack-props">
            <CircuitGraphicsFields
              view={templateView}
              canEdit={canEdit}
              disabledHint={canEdit ? undefined : 'Read-only access'}
              set={patchDraft}
            />
            <Separator />
            <PhotometricsFields
              view={templateView}
              canEdit={canEdit}
              disabledHint={canEdit ? undefined : 'Read-only access'}
              set={patchDraft}
            />
          </div>
        )
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex flex-col sm:max-w-3xl max-h-[85vh] overflow-hidden" data-testid="manage-view-templates-dialog">
        <DialogHeader className="shrink-0">
          <DialogTitle>Manage view templates</DialogTitle>
          <DialogDescription>
            Edit template properties directly across all bound views, adjust locked property groups, capture updates from the active view, or remove unused templates.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {templates.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground" data-testid="vt-manage-empty">
            <p>This model has no view templates yet.</p>
            {canEdit && (
              <Button type="button" size="sm" variant="outline" onClick={onOpenCreate} data-testid="vt-manage-create-first">
                <Plus data-icon="inline-start" aria-hidden />
                Create template from {view.name}…
              </Button>
            )}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="flex flex-col gap-1 sm:border-r sm:pr-3" role="listbox" aria-label="View templates" data-testid="vt-manage-list">
              {templates.map((t) => {
                const count = boundViewsByTemplate.get(t.id)?.length ?? 0
                const isSelected = selected?.id === t.id
                const isActive = boundTemplate?.id === t.id
                return (
                  <Button
                    key={t.id}
                    type="button"
                    variant="ghost"
                    role="option"
                    aria-selected={isSelected}
                    data-testid={`vt-manage-item-${t.id}`}
                    onClick={() => setSelectedId(t.id)}
                    className={`h-auto w-full min-w-0 flex-col items-stretch justify-start gap-0.5 rounded-md border px-2.5 py-2 text-left text-xs font-normal transition-colors ${
                      isSelected
                        ? 'border-border bg-muted font-medium text-foreground hover:bg-muted'
                        : 'border-transparent hover:bg-muted/50 text-foreground'
                    }`}
                  >
                    <div className="flex min-w-0 items-center justify-between gap-1.5">
                      <span className="truncate">{t.name}</span>
                      {isActive && (
                        <Badge variant="secondary" className="shrink-0 px-1 py-0 text-[10px]">
                          Active
                        </Badge>
                      )}
                    </div>
                    <span className="text-[11px] font-normal text-muted-foreground">
                      {count === 0 ? 'Unused' : count === 1 ? '1 view' : `${count} views`} · {t.locks.length} lock{t.locks.length === 1 ? '' : 's'}
                    </span>
                  </Button>
                )
              })}
              {canEdit && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="mt-1 justify-start"
                  onClick={onOpenCreate}
                  data-testid="vt-manage-new"
                >
                  <Plus data-icon="inline-start" aria-hidden />
                  New from this view…
                </Button>
              )}
            </div>

            {selected && (
              <div className="flex min-w-0 flex-col gap-3" data-testid="vt-manage-editor">
                <FieldGroup className="gap-2.5">
                  <Field>
                    <FieldLabel htmlFor="vt-manage-name">Name</FieldLabel>
                    <Input
                      id="vt-manage-name"
                      value={draftName}
                      disabled={!canEdit}
                      maxLength={120}
                      data-testid="vt-manage-name"
                      onChange={(e) => {
                        setDraftName(e.target.value)
                        if (error) setError(null)
                        if (status) setStatus(null)
                      }}
                    />
                  </Field>

                  <Field>
                    <FieldLabel htmlFor="vt-manage-description">Description</FieldLabel>
                    <Input
                      id="vt-manage-description"
                      value={draftDescription}
                      disabled={!canEdit}
                      maxLength={400}
                      placeholder="Optional note for engineers"
                      data-testid="vt-manage-description"
                      onChange={(e) => {
                        setDraftDescription(e.target.value)
                        if (status) setStatus(null)
                      }}
                    />
                  </Field>

                  <Field>
                    <FieldLabel>Locked property groups</FieldLabel>
                    <FieldDescription className="text-xs">
                      Uncheck a group to make it editable per view while keeping this template assigned.
                    </FieldDescription>
                    <div className="grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-2">
                      {VIEW_TEMPLATE_LOCK_KEYS.map((key) => (
                        <Field key={key} orientation="horizontal">
                          <Checkbox
                            id={`vt-manage-lock-${key}`}
                            checked={draftLocks.includes(key)}
                            disabled={!canEdit}
                            data-testid={`vt-manage-lock-${key}`}
                            onCheckedChange={(v) => toggleLock(key, v === true)}
                          />
                          <FieldLabel htmlFor={`vt-manage-lock-${key}`} className="font-normal text-xs">
                            {TEMPLATE_LOCK_LABELS[key]}
                          </FieldLabel>
                        </Field>
                      ))}
                    </div>
                  </Field>
                </FieldGroup>

                <div className="flex flex-col gap-1.5" data-testid="vt-manage-settings">
                  <div className="text-xs font-medium text-foreground">Template properties</div>
                  <p className="text-xs text-muted-foreground">
                    Changes saved here update every bound view live for locked groups.
                  </p>
                  <div className="flex flex-col gap-1.5 pt-0.5">
                    {VIEW_TEMPLATE_LOCK_KEYS.map((key) => {
                      const isLocked = draftLocks.includes(key)
                      const isOpen = openGroups.has(key)
                      const isFocused = initialFocusGroup === key
                      return (
                        <div
                          key={key}
                          ref={(node) => {
                            groupRefs.current[key] = node
                          }}
                          data-testid={`vt-prop-group-${key}`}
                          data-open={isOpen ? 'true' : 'false'}
                          data-focused={isFocused ? 'true' : undefined}
                          className={`rounded-md border transition-colors ${
                            isFocused ? 'border-foreground/40 bg-muted/20' : 'border-border/70 bg-background'
                          }`}
                        >
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            data-testid={`vt-prop-group-toggle-${key}`}
                            aria-expanded={isOpen}
                            onClick={() => toggleGroupOpen(key)}
                            className="flex h-auto w-full items-center justify-between gap-2 rounded-none px-2.5 py-2 text-left text-xs hover:bg-muted/40"
                          >
                            <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                              {isOpen ? (
                                <ChevronDown data-icon="inline-start" className="shrink-0 text-muted-foreground" aria-hidden />
                              ) : (
                                <ChevronRight data-icon="inline-start" className="shrink-0 text-muted-foreground" aria-hidden />
                              )}
                              <span className="truncate">{TEMPLATE_LOCK_LABELS[key]}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              <span className="max-w-[11rem] truncate text-[11px] font-normal text-muted-foreground">
                                {summarizeGroupProps(draftProps, key, units)}
                              </span>
                              <Badge
                                variant={isLocked ? 'secondary' : 'outline'}
                                className="px-1.5 py-0 text-[10px] font-normal"
                              >
                                {isLocked ? 'Locked' : 'Unlocked'}
                              </Badge>
                            </span>
                          </Button>
                          {isOpen && (
                            <div
                              className="flex flex-col gap-2.5 border-t border-border/60 px-3 py-2.5"
                              data-testid={`vt-prop-group-body-${key}`}
                            >
                              {!isLocked && (
                                <p className="text-[11px] text-muted-foreground">
                                  This group is currently unchecked above — check it in Locked property groups to enforce these values on bound views.
                                </p>
                              )}
                              {renderGroupEditor(key)}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>

                <div className="rounded-md border border-border/70 bg-muted/30 px-2.5 py-2 text-xs text-muted-foreground" data-testid="vt-manage-bound-views">
                  <div className="font-medium text-foreground">
                    Applies to:{' '}
                    <span className="font-normal text-muted-foreground">
                      {selected.viewTypes && selected.viewTypes.length > 0
                        ? selected.viewTypes.map(viewTypeLabel).join(', ')
                        : 'All view types'}
                    </span>
                  </div>
                  <div className="mt-1">
                    {boundViews.length === 0 ? (
                      <span>Not applied to any views.</span>
                    ) : (
                      <span>
                        Bound views ({boundViews.length}): {boundViews.map((v) => v.name).join(', ')}
                      </span>
                    )}
                  </div>
                </div>

                {error && (
                  <p className="text-xs text-danger-600" role="alert" data-testid="vt-manage-error">
                    {error}
                  </p>
                )}
                {status && (
                  <p className="flex items-center gap-1 text-xs text-muted-foreground" role="status" data-testid="vt-manage-status">
                    <Check className="size-3 shrink-0" aria-hidden />
                    {status}
                  </p>
                )}

                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!isDirty}
                      data-testid="vt-manage-save"
                      onClick={() => handleSave(false)}
                    >
                      Save changes
                    </Button>
                    {compatibleWithCurrent && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="vt-manage-sync-from-view"
                        title={`Capture current settings from "${view.name}" into this template`}
                        onClick={() => handleSave(true)}
                      >
                        <RefreshCw data-icon="inline-start" aria-hidden />
                        Update from this view
                      </Button>
                    )}
                    {compatibleWithCurrent && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        data-testid="vt-manage-apply-toggle"
                        title={isBoundToCurrent ? DETACH_PRESERVE_HINT : `Apply "${selected.name}" to "${view.name}"`}
                        onClick={() => onApplyTemplate(isBoundToCurrent ? null : selected.id)}
                      >
                        {isBoundToCurrent ? (
                          <>
                            <Unlink data-icon="inline-start" aria-hidden />
                            Detach from this view
                          </>
                        ) : (
                          'Apply to this view'
                        )}
                      </Button>
                    )}
                  </div>
                )}

                {canEdit && (
                  <>
                    <Separator />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {!confirmDelete ? (
                        <>
                          <span className="text-xs text-muted-foreground">
                            {boundViews.length === 0
                              ? 'Unused template — safe to delete.'
                              : `Deleting will detach ${boundViews.length} bound ${boundViews.length === 1 ? 'view' : 'views'} and keep their current settings.`}
                          </span>
                          <Button
                            type="button"
                            size="xs"
                            variant="destructive"
                            data-testid="vt-manage-delete"
                            onClick={() => setConfirmDelete(true)}
                          >
                            <Trash2 data-icon="inline-start" aria-hidden />
                            Delete template
                          </Button>
                        </>
                      ) : (
                        <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-xs">
                          <span className="min-w-0 break-words whitespace-normal text-foreground">
                            Delete <span className="font-medium">{selected.name}</span>?
                            {boundViews.length > 0
                              ? ` ${boundViews.length} bound ${boundViews.length === 1 ? 'view' : 'views'} will be detached and keep their current settings.`
                              : ''}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              data-testid="vt-manage-delete-cancel"
                              onClick={() => setConfirmDelete(false)}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="button"
                              size="xs"
                              variant="destructive"
                              data-testid="vt-manage-delete-confirm"
                              onClick={handleDelete}
                            >
                              Confirm delete
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
        </div>

        <DialogFooter className="shrink-0 border-t border-border pt-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
