'use client'

import { DrawingScaleSelect } from './DrawingScaleSelect'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeftRight, Box, ChevronsDownUp, ChevronsUpDown, Eye, FileText, Pencil, Scan, Undo2 } from 'lucide-react'
import {
  isReadonlyArray,
  elementsOfKind,
  DEFAULT_PLAN_SCALE,
  DEFAULT_UNIT_SYSTEM,
  type UnitSystem,
  firstPartyServiceRegistry,
  VIEW_PROJECTIONS,
  type BimElement,
  type Command,
  type Level,
  type ModelState,
  type Rect,
  type ViewElement,
  type ViewProps,
  type ViewPropsPatch,
  type ViewTemplateLockKey,
  resolveViewProps,
  referenceSurfaceOf,
  withReferenceDisplay,
  type LinkedModelDiscipline,
} from '@permitzip/bim-kernel'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '../../ui/field'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Separator } from '../../ui/separator'
import { Spinner } from '../../ui/spinner'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'
import { Tooltip, TooltipContent, TooltipHint, TooltipTrigger } from '../../ui/tooltip'
import { VIEW_TYPE_LABEL, type SubmitCommand } from './types'
import type { BackgroundNote, BackgroundState } from './view-backgrounds'
import { Crop3dFields, type Crop3dControls } from './Crop3dFields'
import { CircuitGraphicsFields } from './CircuitGraphicsFields'
import { StructuralAnnotationFields } from './StructuralAnnotationFields'
import { SheetTableGraphicsSection } from './SheetTableGraphicsSection'
import { PhotometricsFields } from './PhotometricsFields'
import {
  AnnotationsFields,
  DraftingCategoriesFields,
  FT,
  HeightRangeFields,
  LinesFields,
  NumberField,
  viewDisciplineChoices,
  type QuickProps,
} from './ViewPropertyFields'
import { TemplateLockNotice, ViewTemplateSection, type ManageTemplateRequest } from './ViewTemplateSection'
import { LinkedModelDisplayFields } from '../linked-display/LinkedModelDisplayControls'
import { makeLinkedDisplay } from '../linked-display/use-linked-display'
import { CategoryGraphicsTable } from '../graphics/CategoryGraphicsTable'
import { LayoutSection } from '../layout/LayoutSection'
import { useLayoutPrefs } from '../layout/LayoutPrefsProvider'
import { PROPERTIES_SURFACE } from '../layout/ResizableSideRail'
import { DetailLinkedElements } from '../LinkedDetailsSection'

export type { QuickProps }

const DISPLAY_OPTION = 'h-7 gap-1 rounded-sm px-1 text-xs text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm [&_svg]:size-3.5'
const PROPERTY_ROW = 'gap-1.5 @[240px]/properties:grid @[240px]/properties:grid-cols-[5.25rem_minmax(0,1fr)] @[240px]/properties:items-center'

/** Size below which linked objects can be left out of drawings, inches across in plan. */
const SMALL_OBJECT_CHOICES_IN = [0, 3, 6, 12, 18] as const

export type ViewDisplay = 'model' | 'drawing'

interface Props {
  readonly units?: UnitSystem
  readonly view: ViewElement
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly submit: SubmitCommand
  readonly references: ReadonlyArray<{ readonly id: string; readonly label: string; readonly discipline?: LinkedModelDiscipline }>
  readonly display: ViewDisplay
  readonly onDisplay: (display: ViewDisplay) => void
  readonly onRename: () => void
  /** The linked models cut for this view's drawing, when it has been drawn. */
  readonly background?: BackgroundState
  /** The model level this view stands on, where a linked level choice is kept; null when its level is only a name. */
  readonly hostLevelId?: string | null
  /** The level's name, also for a view that stored its level's id; absent: the view's level as stored. */
  readonly levelName?: string | null
  /** The view's Phase and Phase filter (organization/ViewPhaseFields). */
  readonly phaseFields?: ReactNode
  /** 3D views: their 3D crop box and camera. */
  readonly crop3d?: Crop3dControls
  /** Form schedules (panel, feeder…): their panel, code rules and template (electrical/schedules/ScheduleProperties). */
  readonly schedule?: ReactNode
  /** Live diagrams: their own properties (diagrams/DiagramProperties). */
  readonly diagram?: ReactNode
  /** Open the model's Text Types dialog (font, paper height, opaque/transparent background). */
  readonly onOpenTextStyles?: () => void
  /** Model elements (used to label individually hidden elements and linked detail elements). */
  readonly elements?: ModelState['elements']
  /** Jump to / select a linked model element from a detail view's Linked model elements list. */
  readonly onSelectElement?: (elementId: string) => void
}

type QuickKey = keyof QuickProps
type QuickSet = (patch: QuickProps, send: () => string | null) => void

function sameValue(a: unknown, b: unknown): boolean {
  if (isReadonlyArray(a) && isReadonlyArray(b)) return a.length === b.length && [...a].map(String).sort().join('\u0000') === [...b].map(String).sort().join('\u0000')
  return (a ?? null) === (b ?? null)
}

/**
 * A checkbox ticks the moment it is clicked; the edit is sent on the next
 * task, after the tick has painted (a tick used to wait for the kernel's
 * prediction and the whole drawing's redraw, Electrical Demo 2 4:58). The
 * shown value is the view's own as soon as the view has caught up; a refusal
 * puts the box back and says why.
 */
export function useQuickViewProps(view: ViewElement, onRefused: (message: string) => void): { readonly view: ViewElement; readonly updating: boolean; readonly setQuick: QuickSet } {
  const [pending, setPending] = useState<QuickProps>({})
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const live = timers.current
    return () => {
      for (const t of live) clearTimeout(t)
    }
  }, [])
  // Drop a pending value once the view shows it (or another edit replaced it).
  useEffect(() => {
    setPending((prev) => {
      const keys = Object.keys(prev) as QuickKey[]
      const left = keys.filter((k) => !sameValue(view.props?.[k], prev[k]))
      if (left.length === keys.length) return prev
      const next: QuickProps = {}
      for (const k of left) Object.assign(next, { [k]: prev[k] })
      return next
    })
  }, [view])
  const setQuick = useCallback<QuickSet>(
    (patch, send) => {
      setPending((prev) => ({ ...prev, ...patch }))
      const timer = setTimeout(() => {
        timers.current.delete(timer)
        const refusal = send()
        if (!refusal) return
        setPending((prev) => {
          const next: QuickProps = { ...prev }
          for (const k of Object.keys(patch) as QuickKey[]) delete next[k]
          return next
        })
        onRefused(refusal)
      }, 0)
      timers.current.add(timer)
    },
    [onRefused],
  )
  const shown = useMemo<ViewElement>(() => (Object.keys(pending).length === 0 ? view : { ...view, props: { ...(view.props ?? {}), ...pending } }), [view, pending])
  return { view: shown, updating: Object.keys(pending).length > 0, setQuick }
}

/** The linked elements a view hides one by one, per linked model (its label when it is loaded, else its id). */
export function hiddenLinkedElementsOf(
  stored: ViewProps['references'],
  references: ReadonlyArray<{ readonly id: string; readonly label: string }>,
): { readonly id: string; readonly label: string; readonly globalIds: readonly string[] }[] {
  return Object.entries(stored ?? {})
    .filter(([, d]) => (d?.hiddenElements?.length ?? 0) > 0)
    .map(([id, d]) => ({ id, label: references.find((r) => r.id === id)?.label ?? id, globalIds: [...(d.hiddenElements ?? [])].sort() }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

function hiddenElementLabel(elements: ModelState['elements'] | undefined, id: string): string {
  const el: BimElement | undefined = elements?.[id]
  if (!el) return id
  if ('mark' in el && typeof el.mark === 'string' && el.mark) return el.mark
  if (el.kind === 'part') {
    const type = elements?.[el.typeId]
    if (type?.kind === 'part_type') return type.definition.typeName
  }
  return id
}

export function ViewPropertiesPanel({ view: saved, units = DEFAULT_UNIT_SYSTEM, canEdit, blockedReason, submit, references, display, onDisplay, onRename, background, hostLevelId = null, levelName = null, phaseFields, crop3d, schedule, diagram, onOpenTextStyles, elements, onSelectElement }: Props) {
  const [error, setError] = useState<string | null>(null)
  const [manageTemplateReq, setManageTemplateReq] = useState<ManageTemplateRequest | null>(null)
  const quick = useQuickViewProps(saved, setError)
  const rawView = quick.view
  const resolvedTemplate = useMemo(
    () => (elements ? resolveViewProps(elements, rawView) : { props: rawView.props ?? {}, template: null, lockedGroups: new Set<ViewTemplateLockKey>() }),
    [elements, rawView],
  )
  const view = useMemo<ViewElement>(
    () => (resolvedTemplate.template ? { ...rawView, props: resolvedTemplate.props } : rawView),
    [rawView, resolvedTemplate],
  )
  const props = resolvedTemplate.props
  const boundTemplate = resolvedTemplate.template
  const locked = resolvedTemplate.lockedGroups
  const disabledHint = canEdit ? undefined : blockedReason
  const lockHint = (group: ViewTemplateLockKey) =>
    locked.has(group) && boundTemplate ? `Controlled by view template "${boundTemplate.name}". Edit template or detach to change here.` : disabledHint
  const send = (patch: ViewPropsPatch, label: string): string | null =>
    submit({ type: 'set_view_properties', viewId: view.id, props: patch, ...(view.viewType === 'schedule' ? { keepViewportCenter: true } : {}) }, label)
  const set = (patch: ViewPropsPatch, label: string) => setError(send(patch, label))
  const applyTemplate = (templateId: string | null) =>
    set({ viewTemplateId: templateId }, templateId === null ? 'detach view template' : 'apply view template')
  const openManageTemplate = (focusGroup?: ViewTemplateLockKey) =>
    setManageTemplateReq((prev) => ({
      templateId: boundTemplate?.id ?? null,
      ...(focusGroup ? { focusGroup } : {}),
      nonce: (prev?.nonce ?? 0) + 1,
    }))
  const disciplineChoices = useMemo(() => viewDisciplineChoices(props.discipline), [props.discipline])
  const setQuick = (patch: QuickProps, label: string) => {
    setError(null)
    quick.setQuick(patch, () => send(patch, label))
  }
  const setCrop = (change: Omit<Extract<Command, { type: 'set_view_crop' }>, 'type' | 'viewId'>, label: string) => {
    setError(submit({ type: 'set_view_crop', viewId: view.id, ...change }, label))
  }
  const setQuickCrop = (patch: QuickProps, change: Omit<Extract<Command, { type: 'set_view_crop' }>, 'type' | 'viewId'>, label: string) => {
    setError(null)
    quick.setQuick(patch, () => submit({ type: 'set_view_crop', viewId: view.id, ...change }, label))
  }
  /** The linked-model simplification before the last change here, for Undo when it left nothing. */
  const [simplifyBefore, setSimplifyBefore] = useState<{ readonly linkedMinObjectMm: number } | null>(null)
  const isPlan = view.viewType === 'floor_plan' || view.viewType === 'ceiling_plan'
  const levels = useMemo<readonly Level[]>(
    () => (isPlan && elements ? elementsOfKind(elements, 'level') : []),
    [isPlan, elements],
  )

  const showWiringSection = Boolean(props.discipline?.toLowerCase().startsWith('elec'))
  const showPhases = Boolean(phaseFields) && view.viewType !== 'detail'
  const showStructuralSection = Boolean(props.discipline?.toLowerCase().startsWith('struct') || (props as Record<string, unknown>).structuralAnnotation)
  const showPhotometricsSection = Boolean(props.photometrics?.photometricsMode && props.photometrics.photometricsMode !== 'off')
  const layoutPrefs = useLayoutPrefs()
  const hiddenElementCount = props.hiddenElementIds?.length ?? 0
  const hiddenLinked = hiddenLinkedElementsOf(props.references, references)
  const hiddenLinkedCount = hiddenLinked.reduce((n, l) => n + l.globalIds.length, 0)
  const linkedDisplay = makeLinkedDisplay({
    targetLabel: view.props?.workingFor ? 'your 3D view' : 'this view',
    surface: referenceSurfaceOf(view),
    stored: (id) => props.references?.[id],
    discipline: (id) => references.find((r) => r.id === id)?.discipline ?? 'architecture',
    save: (id, next, label) => set({ references: withReferenceDisplay(props.references, id, next) }, label),
  })
  const visibleSections = useMemo<readonly { readonly id: string; readonly defaultCollapsed: boolean }[]>(() => {
    if (view.viewType === 'schedule') return []
    const sections: { readonly id: string; readonly defaultCollapsed: boolean }[] = [
      { id: 'vp-general', defaultCollapsed: false },
    ]
    if (showPhases) sections.push({ id: 'vp-phases', defaultCollapsed: true })
    if (isPlan) {
      sections.push(
        { id: 'vp-view-range', defaultCollapsed: false },
        { id: 'vp-annotations', defaultCollapsed: true },
        { id: 'vp-wiring', defaultCollapsed: !showWiringSection },
        { id: 'vp-photometrics', defaultCollapsed: !showPhotometricsSection },
        { id: 'vp-structural', defaultCollapsed: !showStructuralSection },
      )
    }
    if (view.viewType !== 'detail') {
      sections.push(
        { id: 'vp-lines', defaultCollapsed: false },
        { id: 'vp-visibility-graphics', defaultCollapsed: true },
      )
    }
    if (view.viewType !== 'three_d') {
      sections.push({ id: 'vp-drafting', defaultCollapsed: true })
    }
    if (view.viewType !== 'detail' && references.length > 0) {
      sections.push({ id: 'vp-linked-models', defaultCollapsed: false })
    }
    if (view.viewType !== 'detail' && hiddenElementCount > 0) {
      sections.push({ id: 'vp-hidden-elements', defaultCollapsed: false })
    }
    if (view.viewType !== 'detail' && hiddenLinkedCount > 0) {
      sections.push({ id: 'vp-hidden-linked-elements', defaultCollapsed: false })
    }
    sections.push({ id: 'vp-crop', defaultCollapsed: false })
    return sections
  }, [view.viewType, isPlan, showPhases, showWiringSection, showPhotometricsSection, showStructuralSection, references.length, hiddenElementCount, hiddenLinkedCount])
  const allCollapsed =
    visibleSections.length > 0 &&
    visibleSections.every((s) => layoutPrefs.isCollapsed(PROPERTIES_SURFACE, s.id, s.defaultCollapsed))
  const SectionsIcon = allCollapsed ? ChevronsUpDown : ChevronsDownUp
  const sectionsAction = allCollapsed ? 'Expand all' : 'Collapse all'
  return (
    <div className="@container/properties flex min-w-0 flex-col gap-1.5" data-testid="view-properties">
      <div className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
        <span className="mr-auto min-w-0 break-words whitespace-normal font-medium">
          {view.viewType === 'profile' ? 'Profile' : VIEW_TYPE_LABEL[view.viewType]}
          {props.level && view.viewType !== 'detail' && <span data-testid="view-properties-level"> · {levelName ?? props.level}</span>}
        </span>
        <TooltipHint text={disabledHint ?? 'Rename view'}>
          <span className="inline-flex">
            <Button variant="ghost" size="icon-sm" onClick={onRename} disabled={!canEdit} aria-label="Rename">
              <Pencil className="size-3.5" aria-hidden />
            </Button>
          </span>
        </TooltipHint>
        {visibleSections.length > 0 && (
          <TooltipHint text={sectionsAction}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-testid="vp-toggle-all-sections"
              onClick={() => layoutPrefs.setManyCollapsed(PROPERTIES_SURFACE, visibleSections.map((s) => s.id), !allCollapsed)}
            >
              <SectionsIcon aria-hidden />
              <span className="sr-only">{sectionsAction}</span>
            </Button>
          </TooltipHint>
        )}
      </div>
      <h3 className="min-w-0 break-words whitespace-normal text-[15px] leading-snug font-semibold">{view.name}</h3>
      {quick.updating && (
        <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" role="status" aria-live="polite" data-testid="view-updating">
          <Spinner className="size-3 shrink-0" />
          <span className="min-w-0 break-words whitespace-normal">Updating the view…</span>
        </p>
      )}
      {error && (
        <p className="min-w-0 break-words whitespace-normal text-xs text-danger-600" role="alert" data-testid="view-properties-error">
          {error}
        </p>
      )}

      {schedule}
      {diagram}
      {view.viewType === 'detail' && !diagram && elements && (
        <DetailLinkedElements model={{ elements }} viewId={view.id} onSelectElement={onSelectElement} />
      )}
      {view.viewType === 'section' && <p className="min-w-0 break-words whitespace-normal text-xs text-muted-foreground">A section opens as its drawing: the cut at the line, what is beyond it, and its levels. Show the live model to edit in it.</p>}
      {view.viewType !== 'detail' && (
        <ToggleGroup
          type="single"
          size="sm"
          className="my-1 grid grid-cols-1 gap-0.5 rounded-md bg-muted p-0.5 @[240px]/properties:grid-cols-2"
          value={display}
          onValueChange={(v) => (v === 'model' || v === 'drawing') && onDisplay(v)}
          aria-label="Show the live model or the printed drawing"
          data-testid="view-display"
        >
          <ToggleGroupItem value="model" className={DISPLAY_OPTION}>
            <Box aria-hidden />{view.viewType === 'schedule' ? 'Spreadsheet' : 'Live model'}
          </ToggleGroupItem>
          <ToggleGroupItem value="drawing" className={DISPLAY_OPTION}>
            <FileText aria-hidden />Printed drawing
          </ToggleGroupItem>
        </ToggleGroup>
      )}

      {/* A schedule is a table: it has no scale, crop, discipline, linked models or lines to set. */}
      {view.viewType === 'schedule' ? (
        <>
          {!props.formSchedule && props.scheduleV2 && (
            <SheetTableGraphicsSection
              graphics={props.scheduleV2.display.graphics}
              canEdit={canEdit}
              defaults={{
                border: 'box',
                rowDivider: 'hairline',
                columnDivider: 'hairline',
                headerFill: 'none',
                zebraStripe: false,
                titleAlign: 'center',
                textSizeMm: props.scheduleV2.display.textSizeMm,
                cellPaddingMm: 1.5,
              }}
              onChange={(next, label) => {
                const v2 = props.scheduleV2!
                const { graphics: _prev, ...restDisplay } = v2.display
                const display = next ? { ...restDisplay, graphics: next } : restDisplay
                set({ scheduleV2: { ...v2, display } }, `${view.name}: ${label}`)
              }}
            />
          )}
          {!props.formSchedule && !props.scheduleV2 && props.schedule && (
            <SheetTableGraphicsSection
              graphics={props.schedule.graphics}
              canEdit={canEdit}
              defaults={{
                border: 'box',
                rowDivider: 'hairline',
                columnDivider: 'hairline',
                headerFill: 'none',
                zebraStripe: false,
                titleAlign: 'center',
                textSizeMm: props.schedule.textSizeMm ?? 2.5,
                cellPaddingMm: 1.5,
              }}
              onChange={(next, label) => {
                const v1 = props.schedule!
                const { graphics: _prev, ...rest } = v1
                set({ schedule: next ? { ...rest, graphics: next } : rest }, `${view.name}: ${label}`)
              }}
            />
          )}
          {error && (
            <p className="text-xs text-danger-600" role="alert">
              {error}
            </p>
          )}
        </>
      ) : (
      <>
      <Separator />
      <LayoutSection surface={PROPERTIES_SURFACE} id="vp-general" title="General & scale">
        {!props.diagram && (
          <ViewTemplateSection
            units={units}
            view={view}
            resolvedProps={props}
            boundTemplate={boundTemplate}
            elements={elements}
            canEdit={canEdit}
            disabledHint={disabledHint}
            submit={submit}
            onApplyTemplate={applyTemplate}
            manageRequest={manageTemplateReq}
          />
        )}
        {props.diagram && <p className="text-xs text-muted-foreground">Scale: none. A live diagram prints at its own size on any sheet, like a schedule.</p>}
        {view.viewType !== 'three_d' && !props.diagram && (
          <Field className={PROPERTY_ROW}>
            <FieldLabel className="text-xs" htmlFor="vp-view-scale">Scale</FieldLabel>
            <DrawingScaleSelect
              id="vp-view-scale"
              units={units}
              value={props.scale ?? DEFAULT_PLAN_SCALE}
              onChange={(scale) => set({ scale }, 'change the scale')}
              disabled={!canEdit || locked.has('detail_level')}
            />
            {lockHint('detail_level') && <FieldDescription className="col-span-full text-xs">{lockHint('detail_level')}</FieldDescription>}
          </Field>
        )}

        {view.viewType !== 'detail' && (
          <Field className={PROPERTY_ROW}>
            <FieldLabel className="text-xs" htmlFor="vp-disc">Discipline</FieldLabel>
            <Select value={props.discipline ?? 'all'} onValueChange={(v) => {
                const picked = disciplineChoices.find((d) => d.value === v)
                if (picked) set({ discipline: picked.value === 'all' ? null : picked.value }, 'change the discipline')
              }} disabled={!canEdit || locked.has('discipline')}>
              <SelectTrigger id="vp-disc" size="sm" data-testid="vp-disc">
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
            {(lockHint('discipline') || props.discipline) && (
              <FieldDescription className="col-span-full text-xs">{lockHint('discipline') ?? 'Other disciplines print in halftone. Plans omit their runs.'}</FieldDescription>
            )}
          </Field>
        )}

        {view.viewType === 'three_d' && (
          <Field>
            <FieldLabel>Projection</FieldLabel>
            <ToggleGroup
              type="single"
              size="sm"
              variant="outline"
              value={props.projection ?? 'perspective'}
              disabled={!canEdit}
              aria-label="Projection"
              data-testid="view-projection"
              onValueChange={(v) => {
                const picked = VIEW_PROJECTIONS.find((p) => p === v)
                if (picked) set({ projection: picked }, picked === 'orthographic' ? 'switch to orthographic' : 'switch to perspective')
              }}
            >
              <ToggleGroupItem value="perspective">Perspective</ToggleGroupItem>
              <ToggleGroupItem value="orthographic">Orthographic</ToggleGroupItem>
            </ToggleGroup>
            <FieldDescription className="text-xs">
              {disabledHint ??
                ((props.projection ?? 'perspective') === 'orthographic'
                  ? 'Parallel lines stay parallel on screen and on paper.'
                  : 'Sheets always use orthographic projection.')}
            </FieldDescription>
          </Field>
        )}

        {view.viewType === 'three_d' && props.camera3d && (
          <Field orientation="horizontal">
            <Checkbox
              id="vp-view-locked"
              data-testid="view-locked"
              checked={props.locked === true}
              disabled={!canEdit}
              onCheckedChange={(v) => set({ locked: v === true }, v === true ? 'lock the view' : 'unlock the view')}
            />
            <FieldContent>
              <FieldLabel htmlFor="vp-view-locked" className="font-normal">
                Lock for annotation
              </FieldLabel>
              <FieldDescription className="text-xs">
                {props.locked === true
                  ? 'Camera, projection and crop box are frozen. Its notes, tags and dimensions print with it on any sheet. Unlock to turn the camera.'
                  : 'Freezes the camera, projection and crop box, so the view can take notes, tags and dimensions that print with it.'}
              </FieldDescription>
            </FieldContent>
          </Field>
        )}

        {view.viewType === 'section' && props.section && (
          <>
            <NumberField
              key={`vp-depth:${props.section.depthMm}`}
              id="vp-depth"
              label="Far clip depth (ft)"
              value={props.section.depthMm / FT}
              disabled={!canEdit}
              description="How far past the cut line the section sees. Drag the depth grip on the plan, too."
              onCommit={(ft) => setCrop({ farClipMm: Math.max(1, ft) * FT }, 'change how far the section sees')}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    disabled={!canEdit}
                    onClick={() => props.section && set({ section: { ...props.section, direction: props.section.direction === 1 ? -1 : 1 } }, 'flip the section')}
                  >
                    <ArrowLeftRight data-icon="inline-start" />
                    Look the other way
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{disabledHint ?? 'Flip which side of the cut line the section shows'}</TooltipContent>
            </Tooltip>
          </>
        )}
      </LayoutSection>

      {showPhases && (
        <>
          <Separator />
          <LayoutSection surface={PROPERTIES_SURFACE} id="vp-phases" title="Phase & filter" defaultCollapsed>
            {phaseFields}
          </LayoutSection>
        </>
      )}

      {isPlan && (
        <>
          <Separator />
          <LayoutSection surface={PROPERTIES_SURFACE} id="vp-view-range" title="View range" meta={locked.has('view_range') ? 'Template' : undefined}>
            {locked.has('view_range') && boundTemplate && (
              <TemplateLockNotice template={boundTemplate} group="view_range" canEdit={canEdit} onEditLocks={() => openManageTemplate('view_range')} onDetach={() => applyTemplate(null)} />
            )}
            <HeightRangeFields view={view} levels={levels} canEdit={canEdit && !locked.has('view_range')} set={set} />
          </LayoutSection>
        </>
      )}

      {isPlan && (
        <>
          <Separator />
          <LayoutSection surface={PROPERTIES_SURFACE} id="vp-annotations" defaultCollapsed title="Annotations & clearances" meta={locked.has('annotations') ? 'Template' : undefined}>
            {locked.has('annotations') && boundTemplate && (
              <TemplateLockNotice template={boundTemplate} group="annotations" canEdit={canEdit} onEditLocks={() => openManageTemplate('annotations')} onDetach={() => applyTemplate(null)} />
            )}
            <AnnotationsFields props={props} canEdit={canEdit && !locked.has('annotations')} setQuick={setQuick} />
          </LayoutSection>
        </>
      )}

      {isPlan && (
        <>
          <Separator />
          <LayoutSection surface={PROPERTIES_SURFACE} id="vp-wiring" title="Wiring graphics" meta={locked.has('pack_props') ? 'Template' : undefined} defaultCollapsed={!showWiringSection}>
            {locked.has('pack_props') && boundTemplate && (
              <TemplateLockNotice template={boundTemplate} group="pack_props" canEdit={canEdit} onEditLocks={() => openManageTemplate('pack_props')} onDetach={() => applyTemplate(null)} />
            )}
            <CircuitGraphicsFields view={view} canEdit={canEdit && !locked.has('pack_props')} disabledHint={lockHint('pack_props')} set={set} />
          </LayoutSection>
          <Separator />
          <LayoutSection surface={PROPERTIES_SURFACE} id="vp-photometrics" title="Photometrics" meta={locked.has('pack_props') ? 'Template' : undefined} defaultCollapsed={!showPhotometricsSection}>
            {locked.has('pack_props') && boundTemplate && (
              <TemplateLockNotice template={boundTemplate} group="pack_props" testIdSuffix="photometrics" canEdit={canEdit} onEditLocks={() => openManageTemplate('pack_props')} onDetach={() => applyTemplate(null)} />
            )}
            <PhotometricsFields view={view} canEdit={canEdit && !locked.has('pack_props')} disabledHint={lockHint('pack_props')} set={set} />
          </LayoutSection>
          {elements && (
            <>
              <Separator />
              <LayoutSection surface={PROPERTIES_SURFACE} id="vp-structural" title="Structural annotation" meta={locked.has('pack_props') ? 'Template' : undefined} defaultCollapsed={!showStructuralSection}>
                <StructuralAnnotationFields view={view} elements={elements} units={units} hostLevelId={hostLevelId} canEdit={canEdit && !locked.has('pack_props')} disabledHint={lockHint('pack_props')} set={set} />
              </LayoutSection>
            </>
          )}
        </>
      )}

      {view.viewType !== 'detail' && (
        <>
          <Separator />
          <LayoutSection surface={PROPERTIES_SURFACE} id="vp-lines" title="Lines & appearance" meta={locked.has('detail_level') || locked.has('visual_style') ? 'Template' : undefined}>
            {boundTemplate && locked.has('visual_style') && (
              <TemplateLockNotice template={boundTemplate} group="visual_style" canEdit={canEdit} onEditLocks={() => openManageTemplate('visual_style')} onDetach={() => applyTemplate(null)} />
            )}
            {boundTemplate && locked.has('detail_level') && (
              <TemplateLockNotice template={boundTemplate} group="detail_level" canEdit={canEdit} onEditLocks={() => openManageTemplate('detail_level')} onDetach={() => applyTemplate(null)} />
            )}
            <LinesFields
              view={view}
              canEditDetail={canEdit && !locked.has('detail_level')}
              canEditVisual={canEdit && !locked.has('visual_style')}
              set={set}
              setQuick={setQuick}
              onOpenTextStyles={onOpenTextStyles}
            />
          </LayoutSection>

          <Separator />
          <LayoutSection surface={PROPERTIES_SURFACE} id="vp-visibility-graphics" title="Visibility / Graphics" meta={locked.has('category_overrides') ? 'Template' : undefined} defaultCollapsed>
            {locked.has('category_overrides') && boundTemplate && (
              <TemplateLockNotice template={boundTemplate} group="category_overrides" canEdit={canEdit} onEditLocks={() => openManageTemplate('category_overrides')} onDetach={() => applyTemplate(null)} />
            )}
            <CategoryGraphicsTable
              view={view}
              services={firstPartyServiceRegistry().rows}
              canEdit={canEdit && !locked.has('category_overrides')}
              {...(lockHint('category_overrides') ? { disabledHint: lockHint('category_overrides') } : {})}
              onPatch={(patch, label) => {
                const keys = Object.keys(patch)
                if (patch.hiddenCategories && keys.length === 1) {
                  setQuick({ hiddenCategories: patch.hiddenCategories }, label)
                  return null
                }
                if (patch.hiddenLineCategories && (keys.length === 1 || (keys.length === 2 && patch.showHiddenLines !== undefined))) {
                  setQuick(
                    {
                      hiddenLineCategories: patch.hiddenLineCategories,
                      ...(patch.showHiddenLines !== undefined ? { showHiddenLines: patch.showHiddenLines } : {}),
                    },
                    label,
                  )
                  return null
                }
                return send(patch, label)
              }}
            />
          </LayoutSection>
        </>
      )}

      {view.viewType !== 'three_d' && (
        <>
          <Separator />
          <LayoutSection surface={PROPERTIES_SURFACE} id="vp-drafting" defaultCollapsed title="Drafting categories" meta={locked.has('category_overrides') ? 'Template' : undefined}>
            {locked.has('category_overrides') && boundTemplate && (
              <TemplateLockNotice template={boundTemplate} group="category_overrides" testIdSuffix="drafting" canEdit={canEdit} onEditLocks={() => openManageTemplate('category_overrides')} onDetach={() => applyTemplate(null)} />
            )}
            <DraftingCategoriesFields props={props} canEdit={canEdit && !locked.has('category_overrides')} setQuick={setQuick} />
          </LayoutSection>
        </>
      )}

      {view.viewType !== 'detail' && references.length > 0 && (
        <>
          <Separator />
          <LayoutSection surface={PROPERTIES_SURFACE} id="vp-linked-models" title="Linked models" meta={references.length}>
            <FieldSet id="view-linked-models" data-testid="view-linked-models">
              <BackgroundStatus
                background={background}
                choice={{ canEdit, blockedReason, hostLevelId, submit }}
                onUndo={
                  simplifyBefore && (props.linkedMinObjectMm ?? 0) !== simplifyBefore.linkedMinObjectMm
                    ? () => {
                        set({ linkedMinObjectMm: simplifyBefore.linkedMinObjectMm }, simplifyBefore.linkedMinObjectMm === 0 ? 'draw every linked object' : `leave out linked objects under ${Math.round(simplifyBefore.linkedMinObjectMm / 25.4)}"`)
                        setSimplifyBefore(null)
                      }
                    : null
                }
              />
              {view.viewType !== 'three_d' && <LinkedSimplifyFields view={view} canEdit={canEdit} set={set} setQuick={setQuick} onChangeSmall={(previousMm) => setSimplifyBefore({ linkedMinObjectMm: previousMm })} />}
              <LinkedModelDisplayFields
                display={linkedDisplay}
                references={references}
                canEdit={canEdit}
                disabledHint={disabledHint ?? null}
              />
            </FieldSet>
          </LayoutSection>
        </>
      )}

      {view.viewType !== 'detail' && (props.hiddenElementIds?.length ?? 0) > 0 && (
        <>
          <Separator />
          <LayoutSection
            surface={PROPERTIES_SURFACE}
            id="vp-hidden-elements"
            title="Hidden elements"
            meta={props.hiddenElementIds?.length ?? 0}
            action={
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                disabled={!canEdit}
                onClick={() => setQuick({ hiddenElementIds: [] }, 'show all hidden elements in this view')}
              >
                <Eye data-icon="inline-start" className="size-3" />
                Show all
              </Button>
            }
            testId="view-hidden-elements"
          >
            <FieldDescription className="text-xs">Elements hidden individually in this view (right-click › Hide element in view).</FieldDescription>
            <div className="flex max-h-36 flex-col gap-1 overflow-y-auto pt-1">
              {(props.hiddenElementIds ?? []).map((id) => {
                const label = hiddenElementLabel(elements, id)
                return (
                  <div key={id} className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-xs">
                    <span className="truncate font-medium" title={label === id ? id : `${label} (${id})`}>
                      {label}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-5 px-1.5 text-xs"
                      disabled={!canEdit}
                      onClick={() =>
                        setQuick(
                          { hiddenElementIds: (props.hiddenElementIds ?? []).filter((x) => x !== id) },
                          `show ${label} in this view`,
                        )
                      }
                    >
                      Show
                    </Button>
                  </div>
                )
              })}
            </div>
          </LayoutSection>
        </>
      )}

      {view.viewType !== 'detail' && hiddenLinkedCount > 0 && (
        <>
          <Separator />
          <LayoutSection
            surface={PROPERTIES_SURFACE}
            id="vp-hidden-linked-elements"
            title="Hidden linked elements"
            meta={hiddenLinkedCount}
            testId="view-hidden-linked-elements"
          >
            <FieldDescription className="text-xs">Linked elements hidden one by one in this view (right-click › Hide in this view). The rest of their category still draws.</FieldDescription>
            <div className="flex max-h-36 flex-col gap-1 overflow-y-auto pt-1">
              {hiddenLinked.map((link) => (
                <div key={link.id} className="flex flex-col gap-1" data-testid="view-hidden-linked-model">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-muted-foreground" title={link.id}>{link.label}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-5 px-1.5 text-xs"
                      disabled={!canEdit}
                      onClick={() => linkedDisplay.setElementsHidden(link.id, link.label, 'all', false)}
                    >
                      <Eye data-icon="inline-start" className="size-3" />
                      Show all
                    </Button>
                  </div>
                  {link.globalIds.map((globalId) => (
                    <div key={globalId} className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-xs">
                      <span className="truncate font-mono" title={`IFC GlobalId ${globalId}`}>{globalId}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-5 px-1.5 text-xs"
                        disabled={!canEdit}
                        onClick={() => linkedDisplay.setElementsHidden(link.id, link.label, [globalId], false)}
                      >
                        Show
                      </Button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </LayoutSection>
        </>
      )}

      <Separator />
      <LayoutSection surface={PROPERTIES_SURFACE} id="vp-crop" title="Crop region">
        {view.viewType === 'three_d' && crop3d ? <Crop3dFields controls={crop3d} canEdit={canEdit} disabledHint={disabledHint} /> : <CropFields view={view} canEdit={canEdit} disabledHint={disabledHint} onCrop={setCrop} onQuickCrop={setQuickCrop} />}
      </LayoutSection>
      </>
      )}
    </div>
  )
}

interface LinkedLevelChoiceContext {
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly hostLevelId: string | null
  readonly submit: SubmitCommand
}

type ChoiceNote = BackgroundNote & { readonly levelChoice: NonNullable<BackgroundNote['levelChoice']> }

/** At most this many storeys as buttons; a linked model rarely has more near one level. */
const MAX_LEVEL_BUTTONS = 8

/**
 * "Which level of the architect's model is ROOF?": one button per linked
 * level, nearest first. The choice is kept on our level for that linked model,
 * so every plan of the level draws it; undo takes it back.
 */
function LinkedLevelChoice({ note, ctx }: { note: ChoiceNote; ctx: LinkedLevelChoiceContext }) {
  const [error, setError] = useState<string | null>(null)
  const why = !ctx.canEdit
    ? ctx.blockedReason
    : ctx.hostLevelId === null
      ? `${note.levelChoice.level} isn't one of this model's levels yet, so the choice has nowhere to be kept. Add it as a level first (Model › Add level), at its height.`
      : null
  const options = note.levelChoice.options.slice(0, MAX_LEVEL_BUTTONS)
  return (
    <div className="flex flex-col gap-1" data-testid="linked-level-choice" role="group" aria-label={`Which level of ${note.label} is ${note.levelChoice.level}`}>
      <FieldDescription className="text-xs text-warning-700">
        {note.label}: {note.reason}
      </FieldDescription>
      {options.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {options.map((o) => (
            <Button
              key={o}
              size="sm"
              variant="outline"
              disabled={why !== null}
              title={why ?? `Draw ${note.label}'s ${o} on ${note.levelChoice.level}`}
              onClick={() => {
                if (ctx.hostLevelId === null) return
                setError(ctx.submit({ type: 'set_level_linked_storey', levelId: ctx.hostLevelId, linkId: note.levelChoice.linkId, storeyName: o }, `${note.levelChoice.level} draws ${note.label}'s ${o}`))
              }}
            >
              {o}
            </Button>
          ))}
        </div>
      )}
      {why !== null && <FieldDescription className="text-xs">{why}</FieldDescription>}
      {error && (
        <p className="text-xs text-danger-600" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

/** What the linked models drew in this view's printed drawing, or why one drew nothing. */
function BackgroundStatus({ background, onUndo, choice }: { background: BackgroundState | undefined; onUndo: (() => void) | null; choice: LinkedLevelChoiceContext }) {
  if (!background) return null
  if (background.state === 'loading') {
    return <FieldDescription className="text-xs" data-testid="view-background-status">Cutting the linked models for this view…</FieldDescription>
  }
  if (background.state === 'updating') {
    return (
      <FieldDescription className="flex items-center gap-1.5 text-xs" data-testid="view-background-status" data-state="updating">
        <Spinner className="size-3" />
        Redrawing the linked models with the new settings. The old drawing stays until it&apos;s ready.
      </FieldDescription>
    )
  }
  if (background.state === 'ready' && background.leftNothing) {
    return (
      <Alert data-testid="view-background-left-nothing">
        <AlertTitle>Nothing of the linked models is left in this view</AlertTitle>
        <AlertDescription>
          <p>The last change leaves out every line they drew here. Undo it to bring them back.</p>
          {onUndo && (
            <Button size="sm" variant="outline" className="mt-2" onClick={onUndo} data-testid="view-background-undo">
              <Undo2 data-icon="inline-start" />
              Undo
            </Button>
          )}
        </AlertDescription>
      </Alert>
    )
  }
  if (background.state === 'error') {
    return (
      <FieldDescription className="text-xs text-danger-600" data-testid="view-background-status" role="alert">
        The linked models couldn&apos;t be cut for this drawing ({background.message}). Reopen this view to retry. Print PDF also retries before creating the file.
      </FieldDescription>
    )
  }
  return (
    <div className="flex flex-col gap-0.5" data-testid="view-background-status">
      {background.drawn.length > 0 && <FieldDescription className="text-xs">Drawn under this view: {background.drawn.join(', ')}.</FieldDescription>}
      {background.notes.map((n) =>
        n.levelChoice ? (
          <LinkedLevelChoice key={n.referenceId} note={{ ...n, levelChoice: n.levelChoice }} ctx={choice} />
        ) : (
          <FieldDescription key={n.referenceId} className="text-xs text-warning-700">
            {n.label}: {n.reason}
          </FieldDescription>
        ),
      )}
    </div>
  )
}

/** How a view simplifies its linked models on paper: hidden lines removed, and small things left out. */
function LinkedSimplifyFields({
  view,
  canEdit,
  set,
  setQuick,
  onChangeSmall,
}: {
  view: ViewElement
  canEdit: boolean
  set: (patch: ViewPropsPatch, label: string) => void
  setQuick: (patch: QuickProps, label: string) => void
  /** The size it was before this change, mm (for Undo if the change leaves nothing). */
  onChangeSmall: (previousMm: number) => void
}) {
  const props = view.props ?? {}
  const hidden = props.linkedHiddenLines !== false
  const minIn = (props.linkedMinObjectMm ?? 0) / 25.4
  return (
    <FieldGroup className="gap-2" data-testid="linked-simplify">
      <Field orientation="horizontal">
        <Checkbox id="vp-linked-hidden" checked={hidden} disabled={!canEdit} onCheckedChange={(v) => setQuick({ linkedHiddenLines: v === true }, v === true ? "hide linked lines under nearer things" : 'draw every linked line')} />
        <FieldContent>
          <FieldLabel htmlFor="vp-linked-hidden" className="font-normal">
            Hide what is underneath
          </FieldLabel>
          <FieldDescription className="text-xs">A chair under a table, a counter under a shelf: lines covered by something nearer are left out of the drawing.</FieldDescription>
        </FieldContent>
      </Field>
      <Field>
        <FieldLabel htmlFor="vp-linked-small">Leave out things smaller than</FieldLabel>
        <Select value={String(minIn)} disabled={!canEdit} onValueChange={(v) => {
            const inches = Number(v)
            if (!Number.isFinite(inches) || inches === minIn) return
            onChangeSmall(props.linkedMinObjectMm ?? 0)
            set({ linkedMinObjectMm: inches * 25.4 }, inches === 0 ? 'draw every linked object' : `leave out linked objects under ${inches}"`)
          }}>
          <SelectTrigger id="vp-linked-small" size="sm" data-testid="linked-min-object">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {SMALL_OBJECT_CHOICES_IN.map((inches) => (
                <SelectItem key={inches} value={String(inches)}>
                  {inches === 0 ? 'Draw everything' : `${inches}" across`}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <FieldDescription className="text-xs">Simplifies a busy architect&apos;s model: cups, outlets, small accessories. Walls and anything the cut passes through are always drawn, and your selection stays.</FieldDescription>
      </Field>
    </FieldGroup>
  )
}

/** Crop box: on/off, whether editors see it, annotation crop, its edges in feet, and fit to content. */
function CropFields({
  view,
  canEdit,
  disabledHint,
  onCrop,
  onQuickCrop,
}: {
  view: ViewElement
  canEdit: boolean
  disabledHint: string | undefined
  onCrop: (change: Omit<Extract<Command, { type: 'set_view_crop' }>, 'type' | 'viewId'>, label: string) => void
  /** An on/off crop setting: ticks at once, saved right after. */
  onQuickCrop: (patch: QuickProps, change: Omit<Extract<Command, { type: 'set_view_crop' }>, 'type' | 'viewId'>, label: string) => void
}) {
  const props = view.props ?? {}
  const cropOn = props.cropView !== false
  const crop: Rect = { min: view.cropMin, max: view.cropMax }
  const section = view.viewType === 'section'
  const edge = (key: 'minX' | 'maxX' | 'minY' | 'maxY', ft: number) => {
    const mm = Math.round(ft * FT)
    const next: Rect = {
      min: { x: key === 'minX' ? mm : crop.min.x, y: key === 'minY' ? mm : crop.min.y },
      max: { x: key === 'maxX' ? mm : crop.max.x, y: key === 'maxY' ? mm : crop.max.y },
    }
    onCrop({ crop: next }, 'change the crop box')
  }
  const labels = section
    ? { minX: 'Start along cut (ft)', maxX: 'End along cut (ft)', minY: 'Bottom elevation (ft)', maxY: 'Top elevation (ft)' }
    : { minX: 'Left edge (ft)', maxX: 'Right edge (ft)', minY: 'Bottom edge (ft)', maxY: 'Top edge (ft)' }
  const fields: ReadonlyArray<{ key: 'minX' | 'maxX' | 'minY' | 'maxY'; value: number }> = [
    { key: 'minX', value: crop.min.x },
    { key: 'maxX', value: crop.max.x },
    { key: 'minY', value: crop.min.y },
    { key: 'maxY', value: crop.max.y },
  ]
  return (
    <FieldSet data-testid="crop-properties">
      <FieldLegend variant="label">Crop box</FieldLegend>
      <FieldGroup className="gap-2">
        <Field orientation="horizontal">
          <Checkbox id="vp-crop-on" checked={cropOn} disabled={!canEdit} onCheckedChange={(v) => onQuickCrop({ cropView: v === true }, { cropView: v === true }, v === true ? 'crop the view' : 'stop cropping the view')} />
          <FieldContent>
            <FieldLabel htmlFor="vp-crop-on" className="font-normal">
              Crop view
            </FieldLabel>
            <FieldDescription className="text-xs">{cropOn ? 'Only what is inside the crop box draws and prints.' : 'Showing everything; the viewport on a sheet fits all of it.'}</FieldDescription>
          </FieldContent>
        </Field>
        <Field orientation="horizontal">
          <Checkbox id="vp-crop-show" checked={props.showCropBox !== false} disabled={!canEdit} onCheckedChange={(v) => onQuickCrop({ showCropBox: v === true }, { showCropBox: v === true }, v === true ? 'show the crop box' : 'hide the crop box')} />
          <FieldContent>
            <FieldLabel htmlFor="vp-crop-show" className="font-normal">
              Show crop box
            </FieldLabel>
            <FieldDescription className="text-xs">Its boundary and grips show while editing. It never prints.</FieldDescription>
          </FieldContent>
        </Field>
        <Field orientation="horizontal">
          <Checkbox id="vp-crop-notes" checked={props.annotationCrop === true} disabled={!canEdit} onCheckedChange={(v) => onQuickCrop({ annotationCrop: v === true }, { annotationCrop: v === true }, v === true ? 'let notes reach past the crop' : 'clip notes at the crop')} />
          <FieldContent>
            <FieldLabel htmlFor="vp-crop-notes" className="font-normal">
              Annotation crop
            </FieldLabel>
            <FieldDescription className="text-xs">Notes, tags and dimensions may reach 1/4&quot; past the crop box instead of being cut at it.</FieldDescription>
          </FieldContent>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          {fields.map((f) => (
            <NumberField
              key={`${f.key}:${f.value}`}
              id={`vp-crop-${f.key}`}
              label={labels[f.key]}
              value={f.value / FT}
              disabled={!canEdit}
              allowNegative
              description=""
              onCommit={(ft) => edge(f.key, ft)}
            />
          ))}
        </div>
        <FieldDescription className="text-xs">
          {disabledHint ?? `${((crop.max.x - crop.min.x) / FT).toFixed(1)} × ${((crop.max.y - crop.min.y) / FT).toFixed(1)} ft. Drag its edges or corners in the view, or the viewport's edges on a sheet.`}
        </FieldDescription>
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <Button variant="outline" size="sm" className="w-full" disabled={!canEdit} onClick={() => onCrop({ fit: true }, 'fit the crop box')}>
                <Scan data-icon="inline-start" />
                {view.viewType === 'detail' ? 'Fit crop to the drawing' : 'Fit crop to content'}
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{disabledHint ?? (view.viewType === 'detail' ? 'Size the crop box around the lines, text and dimensions drawn here' : 'Size the crop box around everything on this level')}</TooltipContent>
        </Tooltip>
      </FieldGroup>
    </FieldSet>
  )
}
