'use client'

import { clientOnly as dynamic } from '@permitzip/bim-editor/client-only'
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { elementClass, elementKindTable, fieldProviderRegistry, kindNatureOf, quantityText, displayProfileOf, unitSystemOf, type SheetReference, type BimElement, type ModelState, type ParamValue, type PartTypeDefinition, type RunFitting, type RunSegment, type UnitSystem } from '@permitzip/bim-kernel'
import { Button } from '../ui/button'
import { Field, FieldGroup, FieldLabel } from '../ui/field'
import { Input } from '../ui/input'
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../ui/item'
import { Separator } from '../ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { linkedSupplyOf, syncLuminaireEmergencyEdits } from './electrical/linked-supply'
import type { EquipmentParameter } from './equipment-list/parameters'
import { confirmedExportSource } from './export-3d/saved-export-source'
import { LinkedElementProperties } from './LinkedElementProperties'
import { selectionRows } from './selection-rows'
import type { ModelSession, Selection } from './model-session'
import type { ModelStore } from './model-store'
import { MountingPlaneProperties } from './MountingPlaneDialog'
import { AddonComponent, useContributionsVersion } from './contributions/AddonComponent'
import { componentContributions } from './contributions/registry'
import { INSPECTOR_SECTION, PART_SECTION } from './contributions/slots'
import type { InspectorSectionProps, PartSectionProps } from './contributions/types'
import { PartProperties, type SaveLabel } from './PartProperties'
import { savedSliderSource } from './inspector/saved-slider-source'
import type { PartPositionPreview } from './inspector/PartPositionControls'
import { PartSpaceProperties } from './PartSpaceProperties'
import { ElementLinkedDetails } from './LinkedDetailsSection'
import { PipeLoadRow } from './schedules/PipeLoadRow'
import { useInspectorModel } from './state/use-inspector-model'

const ClassificationSection = dynamic(() => import('./construction/ClassificationSection').then((m) => m.ClassificationSection), { ssr: false })
const MaterialFinishPanel = dynamic(() => import('./architecture/MaterialFinishPanel').then((m) => m.MaterialFinishPanel), { ssr: false })
const WhySection = dynamic(() => import('./graph/WhySection').then((m) => m.WhySection), { ssr: false })
const SpaceBoundaryProperties = dynamic(() => import('./spaces/SpaceBoundaryProperties').then((m) => m.SpaceBoundaryProperties), { ssr: false })
const StructuralWallControls = dynamic(() => import('./structural/StructuralWallControls').then((m) => m.StructuralWallControls), { ssr: false })
const StructuralAnnotationControls = dynamic(() => import('./structural/StructuralAnnotationControls').then((m) => m.StructuralAnnotationControls), { ssr: false })
const StructuralMemberDesignSettings = dynamic(() => import('./structural/StructuralMemberDesignSettings').then((m) => m.StructuralMemberDesignSettings), { ssr: false })
// Only when a run is selected: its sizing and hydraulics stay out of the page's first load.
const RunProperties = dynamic(() => import('./RunProperties').then((m) => m.RunProperties), { ssr: false })
// Reads the firm library only when a placed part is selected.
const PartUpdateReview = dynamic(() => import('./part-editor/PartUpdateReview').then((m) => m.PartUpdateReview), { ssr: false })
const SavedSliderCard = dynamic(() => import('./inspector/SavedSliderCard').then((m) => m.SavedSliderCard), { ssr: false })

const INSPECTOR_BLOCKED = "Live editing isn't connected, so changes can't be saved"

const NON_SURFACE_KINDS: ReadonlySet<string> = new Set([
  'room',
  'space',
  'zone',
  'level',
  'grid',
  'view',
  'sheet',
  'tag',
  'dimension',
  'viewport',
  'drawing_item',
  'site',
  'organization',
  'mep_system',
  'load_point',
  'service_link',
  'reference_plane',
  'element_type',
  'part_type',
  'determination',
])

function notifyMaterial(msg: string, kind?: 'error' | 'info') {
  if (kind === 'error') toast.error(msg)
  else toast.info(msg)
}

const MM_PER_INCH = 25.4

/**
 * The Inspector for one selected element. Reads the session's committed view
 * (no drag preview) from `viewStore` while rendering, so it re-renders when
 * that view changes whether or not the surface does; `session` is only for
 * edits and the kernel's formatting.
 */
export function SelectionPanel({
  projectId,
  backgrounds,
  travelViewOpen,
  equipmentParameters,
  selection,
  session,
  viewStore,
  editTypeRequest,
  onResize,
  canEdit,
  saveLabel,
  saveMessage,
  onDelete,
  onEditDefinition,
  onRouteLike,
  onOpenView,
  onPartPositionPreview,
}: {
  projectId: string
  backgrounds?: readonly SheetReference[]
  travelViewOpen: boolean
  /** Library fields the part Inspector shows (baseline, firm, project). */
  equipmentParameters: readonly EquipmentParameter[]
  selection: Exclude<Selection, { kind: 'group' }>
  session: ModelSession | null
  /** The session's committed view, published beside the shown model on every change. */
  viewStore: ModelStore
  onResize: (segmentId: string, widthMm: number, heightMm: number) => string | null
  canEdit: boolean
  saveLabel: SaveLabel
  saveMessage: string | null
  onDelete: (id: string) => void
  editTypeRequest: number
  onEditDefinition: (definition: PartTypeDefinition) => void
  onRouteLike: (el: RunSegment | RunFitting) => void
  /** Jump straight to a detail view linked to the selected element. */
  onOpenView?: (viewId: string) => void
  onPartPositionPreview?: (partId: string, preview: PartPositionPreview | null) => void
}) {
  const view = useInspectorModel(viewStore)
  const units = unitSystemOf(view)
  const partId = selection.kind === 'authored' && selection.element.kind === 'part' ? selection.element.id : null
  const previewPosition = useCallback((preview: PartPositionPreview | null) => {
    const refusal = partId ? session?.previewPartPosition(partId, preview) ?? null : null
    if (!refusal && partId) onPartPositionPreview?.(partId, preview)
    return refusal
  }, [session, partId, onPartPositionPreview])
  const showTravel = useCallback((enabled: boolean) => {
    if (!session?.viewer || !partId) return enabled ? 'Open a live model view to see the travel.' : null
    return session.viewer.setTravelGhost(partId, enabled)
  }, [session, partId])
  if (selection.kind === 'reference') {
    return (
      <LinkedElementProperties
        referenceLabel={selection.referenceLabel}
        properties={selection.properties}
        problem={selection.problem}
        revit={selection.revit}
        unplaced={selection.unplaced}
        authoringTool={selection.authoringTool ?? null}
      />
    )
  }
  const el = selection.element
  if ((el.kind === 'run_segment' || el.kind === 'run_fitting') && session) {
    if (view)
      return (
        <>
          <RunProperties key={`${el.id}:${el.version}`} element={el} model={view} canEdit={canEdit} onResize={(id, size) => session.resizeGroup([id], size)} onDelete={onDelete} onCommand={(c) => session.submitCommand(c)} actorName={session.actorName()} onRouteLike={() => onRouteLike(el)} projectId={projectId} onOpenView={onOpenView} />
          <PipeLoadRow key={`pipe-load-row:${el.id}:${el.version}`} model={view} element={el} canEdit={canEdit} onCommand={(c) => session.submitCommand(c)} />
          <Separator />
          <MaterialFinishPanel
            model={view}
            el={el}
            what={el.domain}
            submit={(c, label) => session.submitCommand(c, label)}
            editBlocked={canEdit ? null : INSPECTOR_BLOCKED}
            notify={notifyMaterial}
          />
          <WhySection model={view} elementId={el.id} canEdit={canEdit} blockedReason={INSPECTOR_BLOCKED} actorName={session.actorName()} submit={(c) => session.submitCommand(c)} />
        </>
      )
  }
  if (el.kind === 'mounting_plane' && session) {
    const level = view?.elements[el.levelId] ?? null
    return (
      <MountingPlaneProperties
        key={`${el.id}:${el.version}`}
        plane={el}
        levelName={level?.kind === 'level' ? level.name : 'No level'}
        partsOnIt={session.partsOnPlane(el.id)}
        canEdit={canEdit}
        onSave={(change) => session.setMountingPlane(el.id, change)}
        onDelete={() => onDelete(el.id)}
      />
    )
  }
  if (el.kind === 'part' && session) {
    const type = view?.elements[el.typeId] ?? null
    const level = view?.elements[el.levelId] ?? null
    const definition = type?.kind === 'part_type' ? type.definition : null
    const sliderModel = el.straightSlider !== undefined ? savedSliderSource(view, session.syncChannel(), saveLabel === 'saved') : null

    const submitInstance = (
      values: Record<string, ParamValue | null>,
      mark: string | undefined,
      dzMm: number,
      packValues?: Record<string, ParamValue | null>,
    ): string | null => {
      const synced = syncLuminaireEmergencyEdits(el, definition, values, packValues ?? {}, view?.elements)
      if (Object.keys(synced.partValues).length > 0 || mark !== undefined) {
        const refused = session.setPartValues(el.id, 'instance', synced.partValues, mark)
        if (refused) return refused
      }
      if (Object.keys(synced.packValues).length > 0) {
        const refused = session.submitCommand({ type: 'set_element_values', elementIds: [el.id], values: synced.packValues })
        if (refused) return refused
      }
      return dzMm !== 0 ? session.movePartBy(el.id, { x: 0, y: 0 }, dzMm) : null
    }
    return (
      <PartProperties
        key={`${el.id}:${el.version}:${type?.version ?? 0}`}
        part={el}
        type={definition}
        typeId={el.typeId}
        elements={view?.elements}
        levelName={level?.kind === 'level' ? level.name : 'No level'}
        {...(units === 'metric' ? { profile: displayProfileOf(units) } : {})}
        canEdit={canEdit}
        saving={saveLabel}
        onPositionPreview={previewPosition}
        getTravelModel={() => {
          const channel = session?.syncChannel()
          if (!session || !channel || channel.pendingCount()) return null
          return confirmedExportSource(channel, session.liveModelId(), viewStore.getSnapshot().model?.modelId ?? null)
        }}
        onShowTravel={travelViewOpen ? showTravel : undefined}
        saveMessage={saveMessage}
        formatValue={(def, value) => session.formatValue(def, value)}
        partsOfType={() => session.partsOfType(el.typeId)}
        typeChoices={definition ? session.partCatalog().filter((t) => t.definition.category === definition.category).map((t) => ({ typeId: t.typeId, label: `${t.definition.familyName} — ${t.definition.typeName}` })).sort((a, b) => a.label.localeCompare(b.label)) : []}
        onChangeType={(typeId) => {
          const entry = session.partCatalog().find((t) => t.typeId === typeId)
          if (!entry) return "That type isn't in the library."
          return session.submitCommand(
            { type: 'set_part_type', partIds: [el.id], typeId, ...(entry.inModel ? {} : { partType: entry.definition }), label: `Change ${el.mark || 'part'} to ${entry.definition.typeName}` },
            `Change ${el.mark || 'part'} to ${entry.definition.familyName}`,
          )
        }}
        onInstance={submitInstance}
        onType={(values) => session.setPartValues(el.id, 'type', values)}
        onRotate={(deg) => session.rotatePart(el.id, deg)}
        onDelete={() => onDelete(el.id)}
        editTypeRequest={editTypeRequest}
        onEditDefinition={definition ? () => onEditDefinition(definition) : undefined}
        spatial={
          view ? (
            <>
              {definition && (
                <PartUpdateReview
                  modelTypes={[{ typeId: el.typeId, definition }]}
                  focus={{ model: view, partId: el.id }}
                  placedCopies={{ [el.typeId]: session.partsOfType(el.typeId) }}
                  canEdit={canEdit}
                  editBlockedReason={INSPECTOR_BLOCKED}
                  onApply={async (command) => session.submitCommand(command, command.label)}
                />
              )}
              <PartSpaceProperties backgrounds={backgrounds} projectId={projectId} model={view} part={el} type={definition} canEdit={canEdit} onCommand={(c) => session.submitCommand(c)} />
              <MaterialFinishPanel
                model={view}
                el={el}
                what={el.mark || definition?.typeName || 'part'}
                submit={(c, label) => session.submitCommand(c, label)}
                editBlocked={canEdit ? null : INSPECTOR_BLOCKED}
                notify={notifyMaterial}
              />
              <ElementLinkedDetails model={view} elementId={el.id} onOpenView={onOpenView} />
              <WhySection model={view} elementId={el.id} canEdit={canEdit} blockedReason={INSPECTOR_BLOCKED} actorName={session.actorName()} submit={(c) => session.submitCommand(c)} />
            </>
          ) : undefined
        }
        airSide={
          definition ? (
            <PartSections
              part={el}
              type={definition}
              model={view}
              canEdit={canEdit}
              onCommand={(c, label) => session.submitCommand(c, label)}
              onMount={(mount) => session.setPartMount(el.id, mount)}
              onIntake={(connectorId, choice) => session.setPartIntake(el.id, connectorId, choice)}
              flexCandidates={() => session.flexCandidates(el.id)}
              onFlex={(from, connectorId) => session.routeFlex({ elementId: from.elementId, port: from.port }, { partId: el.id, connectorId })}
            />
          ) : undefined
        }
        linkedSupply={linkedSupplyOf(view, el.id)}
        library={equipmentParameters}
        onCommand={(c) => session.submitCommand(c)}
      >
        {el.straightSlider !== undefined && (
          <SavedSliderCard model={sliderModel} part={el}
            onPark={canEdit ? () => session.submitCommand({ type: 'park_straight_slider', childId: el.id }, 'Realign saved slider') : undefined} />
        )}
      </PartProperties>
    )
  }
  const info = selectionRows(selection.element, units)
  return (
    <>
      <span className="min-w-0 break-words whitespace-normal text-sm font-medium">{info.title}</span>
      <ItemGroup className="min-w-0 gap-1">
        {info.rows.map(([k, v]) => (
          <Item key={k} size="sm" className="min-w-0">
            <ItemContent className="min-w-0">
              <ItemDescription className="line-clamp-none min-w-0 break-words whitespace-normal text-xs">{k}</ItemDescription>
              <ItemTitle className="line-clamp-none block min-w-0 break-words whitespace-normal text-xs font-normal">{v}</ItemTitle>
            </ItemContent>
          </Item>
        ))}
      </ItemGroup>
      {view && session && <RecordSections model={view} elementId={el.id} elementKind={el.kind} canEdit={canEdit} onCommand={(c) => session.submitCommand(c)} />}
      {view && <ElementLinkedDetails model={view} elementId={el.id} onOpenView={onOpenView} />}
      {view && <ComputedFieldsSection model={view} element={el} />}
      {view && session && <StructuralWallControls model={view} selectedIds={[el.id]} canEdit={canEdit} onSubmit={(command, label) => session.submitCommand(command, label)} />}
      {view && session && <StructuralAnnotationControls model={view} selectedIds={[el.id]} canEdit={canEdit} onSubmit={(command, label) => session.submitCommand(command, label)} />}
      {view && session && <StructuralMemberDesignSettings model={view} selectedIds={[el.id]} canEdit={canEdit} onSubmit={(command, label) => session.submitCommand(command, label)} />}
      {view && session && !NON_SURFACE_KINDS.has(el.kind) && !isRecordKind(el.kind) && (
        <>
          <Separator />
          <MaterialFinishPanel
            model={view}
            el={el}
            what={el.kind.replace(/_/g, ' ')}
            submit={(c, label) => session.submitCommand(c, label)}
            editBlocked={canEdit ? null : INSPECTOR_BLOCKED}
            notify={notifyMaterial}
          />
        </>
      )}
      {view && session && (
        <ClassificationSection
          key={`classification:${el.id}:${el.version}`}
          model={view}
          elementId={el.id}
          canEdit={canEdit}
          blockedReason={INSPECTOR_BLOCKED}
          submit={(c) => session.submitCommand(c)}
        />
      )}
      {view && session && <WhySection model={view} elementId={el.id} canEdit={canEdit} blockedReason={INSPECTOR_BLOCKED} actorName={session.actorName()} submit={(c) => session.submitCommand(c)} />}
      {view && el.kind === 'space' ? (
        <SpaceBoundaryProperties
          model={view}
          spaceId={el.id}
          canEdit={canEdit}
          blockedReason={INSPECTOR_BLOCKED}
          onDispatch={session ? (c) => session.submitCommand(c) : undefined}
          onSelectElement={session ? (id) => void session.selectElement(id).catch((err: unknown) => console.error('[SelectionPanel] selecting a wall of the space failed', { id, err })) : undefined}
        />
      ) : null}
      {selection.element.kind === 'tap' && <p className="min-w-0 break-words whitespace-normal text-xs text-muted-foreground">Drag it in the view to slide the branch along the trunk.</p>}
      {selection.element.kind === 'duct_segment' && selection.element.profile.shape === 'rect' && (
        <ResizeForm key={`${selection.element.id}:${selection.element.version}:${units}`} element={selection.element} units={units} onResize={onResize} canEdit={canEdit} />
      )}
    </>
  )
}

const SKIP_COMPUTED_GROUPS: ReadonlySet<string> = new Set(['Identity', 'Location', 'Quantities'])

/** Read-only computed fields contributed by active field providers for the selected element's class, grouped generically. */
function ComputedFieldsSection({ model, element }: { readonly model: ModelState; readonly element: BimElement }) {
  const cls = elementClass(model.elements, element)
  if (!cls) return null
  const groups = new Map<string, [string, string][]>()
  const ctx = { elements: model.elements, connectorToleranceMm: model.settings.connectorToleranceMm }
  for (const f of fieldProviderRegistry().fieldsFor(cls)) {
    if (f.writer.kind !== 'none' || !f.read || !f.group || SKIP_COMPUTED_GROUPS.has(f.group)) continue
    const raw = f.read(element, ctx)
    if (raw === null || raw === '' || Array.isArray(raw)) continue
    let text: string
    if (typeof raw === 'number' && f.valueType === 'quantity' && f.kind) {
      text = quantityText(model, f.kind, raw, f.unit)
    } else if (typeof raw === 'boolean') {
      text = raw ? 'Yes' : 'No'
    } else {
      text = String(raw)
    }
    const list = groups.get(f.group) ?? []
    list.push([f.label, text])
    groups.set(f.group, list)
  }
  if (groups.size === 0) return null
  return (
    <>
      {[...groups.entries()].map(([group, rows]) => (
        <div key={group} className="flex min-w-0 flex-col gap-1.5">
          <Separator />
          <span className="min-w-0 break-words whitespace-normal text-xs font-medium text-muted-foreground">{group}</span>
          <ItemGroup className="min-w-0 gap-1">
            {rows.map(([k, v]) => (
              <Item key={k} size="sm" className="min-w-0">
                <ItemContent className="min-w-0">
                  <ItemDescription className="line-clamp-none min-w-0 break-words whitespace-normal text-xs">{k}</ItemDescription>
                  <ItemTitle className="line-clamp-none block min-w-0 break-words whitespace-normal text-xs font-normal">{v}</ItemTitle>
                </ItemContent>
              </Item>
            ))}
          </ItemGroup>
        </div>
      ))}
    </>
  )
}

function ResizeForm({
  element,
  units,
  onResize,
  canEdit,
}: {
  element: Extract<BimElement, { kind: 'duct_segment' }>
  /** The model's units: whole inches, or millimetres in a metric model. */
  units: UnitSystem
  onResize: (segmentId: string, widthMm: number, heightMm: number) => string | null
  canEdit: boolean
}) {
  const profile = element.profile.shape === 'rect' ? element.profile : null
  const mmPerUnit = units === 'metric' ? 1 : MM_PER_INCH
  const unitWord = units === 'metric' ? 'mm' : 'in'
  const [width, setWidth] = useState(profile ? String(Math.round(profile.width / mmPerUnit)) : '')
  const [height, setHeight] = useState(profile ? String(Math.round(profile.height / mmPerUnit)) : '')
  const [error, setError] = useState<string | null>(null)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const w = Number(width)
    const h = Number(height)
    if (!(w > 0 && h > 0)) {
      setError(`Enter a width and height in ${units === 'metric' ? 'millimetres' : 'inches'}.`)
      return
    }
    const refusal = onResize(element.id, w * mmPerUnit, h * mmPerUnit)
    setError(refusal)
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <Separator />
      <FieldGroup className="grid grid-cols-2 gap-2">
        <Field>
          <FieldLabel htmlFor="bm-w">Width ({unitWord})</FieldLabel>
          <Input id="bm-w" inputMode="numeric" value={width} onChange={(e) => setWidth(e.target.value)} disabled={!canEdit} />
        </Field>
        <Field>
          <FieldLabel htmlFor="bm-h">Height ({unitWord})</FieldLabel>
          <Input id="bm-h" inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value)} disabled={!canEdit} />
        </Field>
      </FieldGroup>
      {error && <p className="text-xs text-danger-600" role="alert">{error}</p>}
      <Tooltip>
        <TooltipTrigger asChild>
          <span>
            <Button type="submit" size="sm" disabled={!canEdit} className="w-full">
              Resize run
            </Button>
          </span>
        </TooltipTrigger>
        {!canEdit && <TooltipContent>Live editing isn&apos;t connected, so changes can&apos;t be saved</TooltipContent>}
      </Tooltip>
    </form>
  )
}

/** An add-on's record (a control point) has no surface to finish. */
function isRecordKind(kind: string): boolean {
  const row = elementKindTable().row(kind)
  return row !== undefined && kindNatureOf(row) === 'record'
}

/** The add-on sections that edit an element of this kind (`inspector-section`). */
function RecordSections({ elementKind, ...props }: InspectorSectionProps & { readonly elementKind: string }) {
  useContributionsVersion()
  return (
    <>
      {componentContributions(INSPECTOR_SECTION)
        .filter((c) => c.elementKind === elementKind)
        .map((c) => (
          <AddonComponent key={`${c.id}:${props.elementId}`} contribution={c} props={props} />
        ))}
    </>
  )
}

/** Every add-on's sections of a part's Inspector (`part-section`), each behind `import()` with its loading line, or its error and Retry. */
function PartSections(props: PartSectionProps) {
  useContributionsVersion()
  return (
    <>
      {componentContributions(PART_SECTION).map((c) => (
        <AddonComponent key={c.id} contribution={c} props={props} />
      ))}
    </>
  )
}
