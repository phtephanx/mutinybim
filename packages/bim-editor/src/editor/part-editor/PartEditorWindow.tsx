'use client'

import { localShortcut } from '../escape-step'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, PanelLeft, PanelRight, Box, Cylinder, Circle, Cable, Eye, ListChecks, FlaskConical, Layers, Library, Maximize, PenLine, Plus, Redo2, Ruler, RotateCw, Save, Slash, Spline, Square, Trash2, Undo2 } from 'lucide-react'
import {
  PART_CATEGORIES,
  PART_CATEGORY_LABELS,
  routeServiceChoices,
  allPlanes,
  allMaterials,
  connectorEndTypeTable,
  partTypeImportReport,
  partMesh,
  partTypeIssues,
  partViewLinework,
  resolveConnectors,
  resolveDim,
  resolvePartModel,
  type Dim,
  type ParamDef,
  type PartCategory,
  type PartTypeDefinition,
  type PartViewLinework,
  type ResolvedPartModel,
  type SystemKind,
} from '@permitzip/bim-kernel'
import type { TriangleMesh } from '@permitzip/bim-geometry'
import { initPartGeometry } from '../../contracts/bim/part-geometry'
import { draftBaseRevision, drawnPartItemId, type LibraryPartTypeEntry } from '../../contracts/bim/firm-part-versions'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '../../ui/alert-dialog'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { MutinyIcon, ScrollStrip, useStudioAppearance } from '@permitzip/bim-ui'
import { cn } from '../../ui/cn'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../../ui/empty'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/item'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Separator } from '../../ui/separator'
import { Spinner } from '../../ui/spinner'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip'
import { useVoltageValidity, type VoltageValidity } from './VoltageField'
import { ElectricalConnectorFields } from './ElectricalConnectorFields'
import { ConnectorReport } from './ConnectorReport'
import { ClearancesPanel } from './ClearancesPanel'
import { DimField } from './DimField'
import { AXIS_VIEW, PartCanvas, VIEW_AXIS, type DrawTool, type FlatView } from './PartCanvas'
import { ConnectionShelf, DrawingUnits, QuickModel } from './QuickModel'
import { connectAt, defaultEnd, moveConnectorAt, starterCylinder, starterProfile, type QuickService } from './quick-model'
import { usePartHistory } from './use-part-history'
import { bodyTools } from './BodyToolbar'
import { ConnectionTools } from './ConnectionTools'
import { TypeFormula } from './TypeFormula'
import { InstanceTools, TypeSettings } from './InstanceTools'
import { BodyPanel } from './BodyPanel'
import { programDefinition } from './program-model'
import { MotionTools } from './MotionTools'
import { AssetTools } from './AssetTools'
import { ScriptTools } from './ScriptTools'
import { connectorInUse } from './AssemblyFields'
import { AssemblyTools } from './AssemblyTools'
import { catalogSketchCopy, type BodyTool, type CatalogSketchAction } from '../parts-list/catalog-sketch'
import { PartSnap } from './PartSnap'
import { FeatureLinks } from './FeatureLinks'
import { PartView3D } from './PartView3D'
import { PublishPartDialog } from './PublishPartDialog'
import {
  FACE_FRAMES,
  MM_PER_IN,
  addAxisLine,
  addCircle,
  addConnector,
  addExtrude,
  addParameter,
  addPolyline,
  addRectangle,
  addReferencePlane,
  addRevolve,
  addSketch,
  addStarterBox,
  addType,
  bindDimension,
  blankDraft,
  dimLength,
  lengthInputText,
  draftDefinition,
  draftFromDefinition,
  editorModel,
  paramKey,
  planeDimensions,
  planeLines,
  planes3d,
  removeConnector,
  setConnectorEndType,
  removeFeature,
  removeSketch,
  removeType,
  renameType,
  setDimensionLength,
  setTypeValue,
  sizedDefinition,
  unbindDimension,
  updateConnector,
  updateFeature,
  updateReferencePlane,
  type Draft,
  type EditorView,
  type Face,
  type PlaneDim,
} from './draft'

/** Sentinel value for Select pickers' "none" / unset row (Radix Select values can't be empty). */
const NO_END_TYPE = '__none__'

/** Whether the firm library (every project's shared parts) can take this part. */
export interface FirmLibraryAccess {
  readonly canWrite: boolean
  /** Revisions seen in the catalog when opening a draft on a versioned host. */
  readonly itemsById?: ReadonlyMap<string, LibraryPartTypeEntry>
  /** Why not, in plain words, when it can't. */
  readonly reason?: string
  /** Updates Place part after a confirmed publish; resolves to a refusal in words, or null. */
  readonly save: (definition: PartTypeDefinition) => Promise<string | null>
}

interface Props {
  /** The definition to edit, or null for a new part. */
  initial: PartTypeDefinition | null
  freshCopy?: boolean
  sketchAction?: CatalogSketchAction
  backLabel?: string
  /** Project row values at open; initial still identifies the library revision for publishing. */
  projectDefinition?: PartTypeDefinition
  canEdit: boolean
  /** Save to the project library; returns the refusal in plain words, or null. */
  onSave: (definition: PartTypeDefinition, baseline: PartTypeDefinition | null) => string | null
  /** The firm library; absent where there is none (the standalone harness without it). */
  firmLibrary?: FirmLibraryAccess
  onClose: () => void
  /** Model in place: the first save also places the part here (in words, "the spot you clicked on Level 1"). */
  placesAt?: string | null
  /** What a new part starts as (Model in place starts generic). */
  newCategory?: PartCategory
}

const DIM_PREFIX = 'dim:'

type Panel = 'assembly' | 'motion' | 'symbol' | 'script' | 'create' | 'parameters' | 'connectors' | 'clearances' | 'test'
type EngineState = { status: 'loading' } | { status: 'ready' } | { status: 'failed'; message: string }

/**
 * The part editor: its own full-window workspace over the Building Model.
 * Reference planes, sketches on them, extrudes and revolves (solid or void),
 * parameters and sizes, connectors, plan / front / side / 3D views, and a Test
 * tab that flexes every size. Save writes every size to the project library.
 */
export default function PartEditorWindow({ backLabel, initial, freshCopy, sketchAction, projectDefinition, canEdit, onSave, firmLibrary, onClose, placesAt = null, newCategory }: Props) {
  const studio = useStudioAppearance()
  const [guides, setGuides] = useState(false)
  const [contents, setContents] = useState(() => typeof window === 'undefined' || window.innerWidth >= 960)
  const [inspector, setInspector] = useState(() => typeof window === 'undefined' || window.innerWidth >= 760)
  // Opening a tool starts a profile in this unsaved copy only. No effect
  // runs on later model updates, so undo cannot create another sketch.
  const requested = freshCopy && initial && canEdit ? sketchAction : undefined
  const [opening] = useState(() => {
    const base = initial ? draftFromDefinition(projectDefinition ?? initial) : blankDraft(undefined, newCategory)
    const action = requested === 'cut' || requested === 'revolve' || requested === 'extrude' ? requested : undefined
    if (!action) return { draft: base, id: null, action }
    const profile = action === 'revolve'
      ? addSketch(base, 'center_lr', 'Revolve profile')
      : addSketch(base, 'base', action === 'cut' ? 'Cut profile' : 'Extrusion profile')
    return { ...profile, action }
  })
  const [draft, setDraft] = useState<Draft>(opening.draft)
  const modelId = draft.definition.model?.id
  const [baseRevision, setBaseRevision] = useState<number>()
  // Pin the original definition's revision once, even if the catalog arrives after editing starts.
  if (baseRevision === undefined && modelId && firmLibrary?.itemsById) {
    setBaseRevision(draftBaseRevision(firmLibrary.itemsById.get(drawnPartItemId(modelId)), initial))
  }
  const [past, setPast] = useState<Draft[]>([])
  const [future, setFuture] = useState<Draft[]>([])
  const [saved, setSaved] = useState<Draft | null>(initial && !freshCopy ? draft : null)
  const [flatOnly, setFlatOnly] = useState(false)
  const noWebGL = useCallback(() => setFlatOnly(true), [])
  const [preferredView, setView] = useState<EditorView>(opening.action === 'revolve' ? 'front' : opening.action ? 'plan' : '3d')
  const view = flatOnly && preferredView === '3d' ? 'plan' : preferredView
  const [unit, setUnit] = useState<'in' | 'mm'>(freshCopy ? 'mm' : 'in')
  const [snap, setSnap] = useState(freshCopy ? 10 : 1)
  const snapMm = unit === 'in' ? snap * 25.4 : snap
  const [tool, setTool] = useState<DrawTool>(opening.action ? 'rectangle' : 'select')
  const [partSource, setPartSource] = useState('')
  const [panel, setPanel] = useState<Panel>(requested === 'motion' || requested === 'symbol' ? requested : 'create')
  const createTabActive = panel === 'create'
  const connectorsTabActive = panel === 'connectors'
  const parametersTabActive = panel === 'parameters'
  const [bodyTool,setBodyTool] = useState<BodyTool | undefined>(() => bodyTools.find(b => b.id === requested)?.id)
  const [pose,setPose] = useState<Record<string,number|string|boolean>>({})
  const [generation,resetPanel] = useState(0)
  const resetTool = () => { setPose({}); setBodyTool(undefined); resetPanel(n => n+1) }
  const [showTools, setShowTools] = useState(!!opening.action)
  const [service, setService] = useState<QuickService | null>(null)
  const [movingPort, setMovingPort] = useState<string | null>(null)
  const moving = movingPort ? draft.definition.connectors.find(c => c.id === movingPort) : null
  const [portFocus, setPortFocus] = useState<{ id: string } | null>(null)
  const selectedPort = connectorsTabActive ? portFocus?.id : null
  const [activeSketch, setActiveSketch] = useState<string | null>(opening.id)
  const [selected, setSelected] = useState<string | null>(opening.id)
  const [operation, setOperation] = useState<'join' | 'cut'>(opening.action === 'cut' ? 'cut' : 'join')
  const [engine, setEngine] = useState<EngineState>({ status: 'loading' })
  const [saveMessage, setSaveMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const [fitKey, setFitKey] = useState(0)

  useEffect(() => {
    let live = true
    initPartGeometry().then(
      () => live && setEngine({ status: 'ready' }),
      (err: unknown) => live && setEngine({ status: 'failed', message: err instanceof Error ? err.message : String(err) }),
    )
    return () => {
      live = false
    }
  }, [])

  // The latest draft, so edits made in one event build on each other and return ids at once.
  const current = useRef(draft)
  const show = useCallback((d: Draft) => {
    current.current = d
    setDraft(d)
  }, [])
  const [publishing, setPublishing] = useState(false)
  const groupEdit = usePartHistory(undo, redo, confirmClose || publishing)
  const edit = useCallback(
    (next: Draft | ((d: Draft) => Draft)): Draft => {
      const d = current.current
      const n = typeof next === 'function' ? next(d) : next
      if (n === d) return d
      if (!groupEdit()) setPast((p) => [...p.slice(-99), d])
      setFuture([])
      setSaveMessage(null)
      show(n)
      return n
    },
    [show, groupEdit],
  )
  function undo() {
    resetTool()
    setSaveMessage(null)
    const prev = past[past.length - 1]
    if (!prev) return
    setPast(past.slice(0, -1))
    setFuture([current.current, ...future])
    show(prev)
  }
  function redo() {
    resetTool()
    setSaveMessage(null)
    const next = future[0]
    if (!next) return
    setFuture(future.slice(1))
    setPast([...past, current.current])
    show(next)
  }

  const model = editorModel(draft.definition)
  const full = draft.definition.model
  const definition = useMemo(() => draftDefinition(draft),[draft])
  const program = useMemo(() => programDefinition(definition),[definition])
  const applyDefinition = (next: PartTypeDefinition) => {
    const nextDraft = draftFromDefinition(next)
    edit(next.model?.types.some(r => r.name === draft.typeName) ? {...nextDraft,typeName:draft.typeName} : nextDraft)
    setFitKey(k => k+1)
    setPose({})
  }
  // Keyed on the definition and size shown only: typing the part's name must not rebuild the solid.
  const { definition: draftDef, typeName } = draft
  const sized = useMemo(() => sizedDefinition({ groupName: '', definition: draftDef, typeName }), [draftDef, typeName])
  const params: readonly ParamDef[] = useMemo(() => [...draft.definition.typeParams, ...draft.definition.instanceParams], [draft.definition])
  const resolved: ResolvedPartModel | null = useMemo(() => (full ? resolvePartModel(full, (d) => resolveDim(sized, pose, d)) : null), [full, sized, pose])
  const allIssues = useMemo(() => partTypeIssues(draftDefinition(draft)), [draft])
  const ports = useMemo(() => {
    try { return resolveConnectors(sized,pose) }
    catch { return [] } // A draft can have an incomplete formula. Validation below explains why.
  }, [sized,pose])
  const shownPlanes = useMemo(() => planes3d({ groupName: '', definition: draftDef, typeName }), [draftDef, typeName])
  const paramLabels = useMemo(() => new Map(params.map((p) => [p.name, p.label])), [params])
  const sizeIssues = resolved?.issues ?? []
  const drawable = engine.status === 'ready' && !!full && full.features.length > 0 && sizeIssues.length === 0

  const geometry = useMemo((): { linework: Partial<Record<FlatView, PartViewLinework>>; mesh: TriangleMesh | null; error: string | null } => {
    if (!drawable) return { linework: {}, mesh: null, error: null }
    try {
      return {
        linework: { plan: partViewLinework(sized, 'plan',pose), front: partViewLinework(sized, 'front',pose), side: partViewLinework(sized, 'side',pose) },
        mesh: partMesh(sized,pose),
        error: null,
      }
    } catch (err) {
      console.error('[part-editor] the part could not be built', err)
      return { linework: {}, mesh: null, error: err instanceof Error ? err.message : String(err) }
    }
  }, [drawable, sized, pose])

  const planes = model ? allPlanes(model) : []
  const activeSketchRow = model?.sketches.find((s) => s.id === activeSketch) ?? null
  const activePlane = activeSketchRow ? planes.find((p) => p.id === activeSketchRow.plane) : undefined
  const flatView: FlatView = view === '3d' ? 'plan' : view
  const viewPlanes = planeLines(draft, VIEW_AXIS[flatView])
  const viewDims = planeDimensions(draft, VIEW_AXIS[flatView])
  const selectedObject = !!selected && (model?.features.some(f => f.id === selected) || planes.some(p => p.id === selected) || model?.sketches.some(s => s.id === selected))
  const selectedDim = selected?.startsWith(DIM_PREFIX) ? selected.slice(DIM_PREFIX.length) : null
  const viewSketches = resolved
    ? [...resolved.sketches.values()].filter((rs) => planes.find((p) => p.id === rs.sketch.plane)?.axis === VIEW_AXIS[flatView])
    : []
  const dirty = saved === null || saved.definition !== draft.definition || saved.groupName !== draft.groupName

  const openTool = (name: BodyTool) => {
    setBodyTool(name)
    setPanel('create')
    setActiveSketch(null)
    setTool('select')
    setView('3d')
    setService(null)
    setInspector(true)
    if (window.innerWidth < 960) setContents(false)
  }
  const featureIndex = full?.features.findIndex(f => f.id === selected) ?? -1
  const currentFeature = full?.features[featureIndex]
  const editTool = currentFeature?.kind === 'imported' ? 'import' : currentFeature?.kind
  const activeBody = bodyTool ?? (editTool !== 'extrude' && editTool !== 'revolve' ? editTool : undefined)
  const inspect = (id: string | null) => {
    setBodyTool(undefined)
    if (panel === 'motion') setPose({})
    setSelected(id)
    setService(null)
    setInspector(true)
    setPanel('create')
    if (window.innerWidth < 960) setContents(false)
  }
  function inspectPort(id: string) {
    resetTool()
    setService(null)
    setPortFocus({ id })
    setPanel('connectors')
    setInspector(true)
    if (window.innerWidth < 960) setContents(false)
  }
  const startSketch = (planeId: string) => {
    const plane = planes.find((p) => p.id === planeId)
    if (!plane) return
    const r = addSketch(current.current, planeId, `Sketch on ${plane.name}`)
    edit(r.draft)
    setActiveSketch(r.id)
    inspect(r.id)
    setShowTools(true)
    setView(AXIS_VIEW[plane.axis])
    setTool('rectangle')
  }

  const startBody = (shape: 'box' | 'cylinder') => {
    const d = current.current
    edit(shape === 'box' ? addStarterBox(d).draft : starterCylinder(d))
    inspect(null)
    setActiveSketch(null)
    setTool('select')
    setView('3d')
    setFitKey((k) => k + 1)
  }

  const startBox = () => startBody('box')
  const chooseService = (s: QuickService | null) => {
    setService(s)
    if (s) setView('3d')
  }

  const connectorProblems = useMemo(() => {
    try {
      return partTypeImportReport(draftDefinition(draft)).problems.length
    } catch (err) {
      console.error('[part-editor] the connector report could not be built', err)
      return 0
    }
  }, [draft])
  const reportNote = connectorProblems === 0 ? '' : ` ${connectorProblems === 1 ? '1 connector problem goes' : `${connectorProblems} connector problems go`} with it (Connectors › Check connectors).`
  const sizeCount = Math.max(1, model?.types.length ?? 1)
  const sizesText = `${sizeCount} size${sizeCount === 1 ? '' : 's'}`
  const save = () => {
    // A focused input can commit on the same Ctrl+S that reaches this window.
    const latest = current.current
    const issue = (latest === draft ? allIssues : partTypeIssues(draftDefinition(latest)))[0]
    if (issue) {
      setSaveMessage({ ok: false, text: `Not saved: ${issue.message}` })
      return
    }
    const refused = onSave(draftDefinition(latest), saved ? draftDefinition(saved) : null)
    if (refused) setSaveMessage({ ok: false, text: refused })
    else {
      setSaved(latest)
      setSaveMessage({ ok: true, text: placesAt ? `Saved to the project library (${sizesText}) and placed at ${placesAt}. Undo removes both.${reportNote}` : `Saved to the project library (${sizesText}). Placed parts update.${reportNote}` })
    }
  }
  const openPublish = () => {
    const issue = allIssues[0]
    if (issue) {
      setSaveMessage({ ok: false, text: `Not published: ${issue.message}` })
      return
    }
    setSaveMessage(null)
    setPublishing(true)
  }
  const requestClose = () => (dirty && canEdit ? setConfirmClose(true) : onClose())

  const voltage = useVoltageValidity()
  const saveBlocked = voltage.error || (!canEdit ? 'You can view this part but not change the project library' : allIssues[0] ? `Fix first: ${allIssues[0].message}` : !dirty ? 'No unsaved changes' : null)
  const firmBlocked = voltage.error || (!firmLibrary ? null : !firmLibrary.canWrite ? (firmLibrary.reason ?? 'You can’t add parts to the firm library') : allIssues[0] ? `Fix first: ${allIssues[0].message}` : publishing ? 'Publishing…' : null)
  const noFeatures = (full?.features.length ?? 0) === 0
  const activeAction = activeSketchRow && activeSketch === opening.id ? opening.action : undefined
  const hasProfile = activeSketchRow?.entities.some(e => e.kind !== 'line' || !e.construction)
  const hasAxis = activeSketchRow?.entities.some(e => e.kind === 'line' && e.construction)
  const drawBlocked = activeSketchRow ? null : 'Choose Sketch on plane first'
  const sketchesWithProfile = model?.sketches.filter((s) => s.entities.some((e) => e.kind !== 'line' || !e.construction)) ?? []

  return (
    <section
      aria-label="Part editor"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      data-testid="part-editor"
      onKeyDown={event => {
        event.stopPropagation()
        if (confirmClose || publishing || !localShortcut(event)) return
        if (event.key === 'Escape') {
          if (moving) setMovingPort(null)
          else if (service) setService(null)
          else if (tool !== 'select') setTool('select')
          else requestClose()
        }
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault()
          if (!saveBlocked || (current.current !== draft && canEdit && !voltage.error)) save()
        }
      }}
    >
        <header className={cn(studio?.darkChrome && 'dark', 'flex min-h-12 shrink-0 items-center gap-2 border-b bg-(--mutiny-panel) px-3 text-(--mutiny-text)')} style={studio?.headerVars}>
          {studio && <MutinyIcon className="mr-2 size-6 max-sm:hidden" />}
          <Button autoFocus onClick={requestClose} aria-label="Close" title={backLabel ? 'Back to ' + backLabel : 'Close part editor'} variant="ghost" size="sm" className="min-w-0 shrink px-2">
            <ArrowLeft /><span className="max-w-40 truncate max-sm:hidden">{backLabel ?? 'Close'}</span>
          </Button>
          <div className="flex min-w-0 items-center gap-2 border-l pl-3 text-sm font-semibold">
            <Box className="size-4 shrink-0 text-(--mutiny-accent)" />
            <span className="truncate">{draft.groupName || 'Untitled part'}</span>
            {dirty && <span aria-label="Unsaved" className="size-1.5 shrink-0 rounded-full bg-(--mutiny-accent)" />}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="icon-sm" aria-label="Undo" title="Undo part edit (⌘Z / Ctrl+Z)" disabled={past.length === 0} onClick={undo}>
              <Undo2 />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Redo" title="Redo part edit (⇧⌘Z / Ctrl+Shift+Z)" disabled={future.length === 0} onClick={redo}>
              <Redo2 />
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button onClick={save} disabled={saveBlocked !== null} data-testid="pe-save">
                    <Save data-icon="inline-start" />
                    Save<span className="max-lg:hidden"> to project library</span>
                  </Button>
                </span>
              </TooltipTrigger>
              {saveBlocked && <TooltipContent>{saveBlocked}</TooltipContent>}
            </Tooltip>
            {firmLibrary && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button variant="outline" onClick={openPublish} disabled={firmBlocked !== null} data-testid="pe-save-firm">
                      <Library data-icon="inline-start" />
                      <span className="max-sm:sr-only">Publish…</span>
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{firmBlocked ?? 'Publish a new revision to the firm library: every project can place it, and placed copies are offered the update'}</TooltipContent>
              </Tooltip>
            )}
          </div>
        </header>
          {placesAt && (
            <p className="border-b px-3 py-1 text-xs text-muted-foreground" data-testid="pe-places-at">
              Model in place: Save adds this part to the project and places it at {placesAt}. Publish… also makes it a reusable part in the firm library.
            </p>
          )}
        {firmLibrary && publishing && (
          <PublishPartDialog
            open
            onOpenChange={setPublishing}
            definition={draftDefinition(draft)}
            baseRevision={baseRevision}
            partName={draft.groupName || 'this part'}
            sizesText={sizesText}
            alsoSaveForPlacePart={firmLibrary.save}
            onDone={(m) => {
              setBaseRevision(m.revision)
              setSaveMessage({ ok: m.ok, text: `${m.text}${m.ok ? reportNote : ''}` })
            }}
          />
        )}

        <Tabs value={panel} onValueChange={v => { resetTool(); setPanel(v as Panel); if (v === 'motion') setView('3d'); setService(null); setInspector(true); if (window.innerWidth < 960) setContents(false) }} className="min-w-0 flex-none gap-0 border-b px-2 pt-1.5">
          <div className="flex items-center gap-2 pb-1.5">
            <Button size="icon-sm" variant="ghost" aria-label="Part contents" aria-pressed={contents} onClick={() => { setContents(!contents); if (window.innerWidth < 960) setInspector(false) }}><PanelLeft /></Button>
            <ScrollStrip label="part editor tabs">
          <TabsList>
            <TabsTrigger value="create">Create</TabsTrigger>
            <TabsTrigger value="parameters">Parameters</TabsTrigger>
            <TabsTrigger value="connectors">Connectors</TabsTrigger>
            <TabsTrigger value="clearances">Clearances</TabsTrigger>
            <TabsTrigger value="assembly">Assembly</TabsTrigger>
            <TabsTrigger value="symbol">Symbols</TabsTrigger>
            <TabsTrigger value="motion">Motion</TabsTrigger>
            <TabsTrigger value="script">Script</TabsTrigger>
            <TabsTrigger value="test">Test sizes</TabsTrigger>
          </TabsList>
            </ScrollStrip>
            {createTabActive && canEdit && !activeSketchRow && !noFeatures && <div className="flex items-center gap-1">
              <Button size="sm" variant="outline" onClick={() => { setOperation('join'); startSketch('base') }} title="Draw a profile on the base, then extrude or revolve it"><Box />Add solid</Button>
              <Button size="sm" variant="outline" onClick={() => { setOperation('cut'); startSketch('base') }} title="Draw a profile on the base to cut material away"><Cylinder />Cut void</Button>
            </div>}
            {createTabActive && (
              <Button size="sm" variant="outline" aria-expanded={showTools} onClick={() => setShowTools(!showTools)}>
                <PenLine /><span className="max-sm:sr-only">Sketch tools</span>
              </Button>
            )}
            <Button size="icon-sm" variant="ghost" aria-label="Part properties" aria-pressed={inspector} onClick={() => { setInspector(!inspector); if (window.innerWidth < 960) setContents(false) }}><PanelRight /></Button>
          </div>
          {!activeSketchRow && !showTools && (!noFeatures || activeBody || view !== '3d') && canEdit && <TabsContent value="create" className="min-w-0 border-t py-1">
            <ScrollStrip label="Solid features" rowClassName="gap-1">
              {bodyTools.map(({id,label,icon:Icon,hint}) => <Button key={id} size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs aria-pressed:bg-muted" onClick={() => openTool(id)}
                aria-pressed={activeBody === id} title={hint} disabled={noFeatures && (id === 'mirror' || id === 'pattern')}><Icon />{label}</Button>)}
            </ScrollStrip>
          </TabsContent>}
          {showTools && <TabsContent value="create" className="flex min-w-0 border-t py-1">
            <ScrollStrip label="part tools" rowClassName="gap-2 px-1 [&>*]:shrink-0">
            {noFeatures && !activeSketchRow && <Button size="sm" variant="outline" disabled={!canEdit || !noFeatures} title={noFeatures ? 'A box on the Base plane, locked to Front, Back, Left and Right, as tall as Height' : 'Only for a part with nothing drawn yet'} onClick={startBox} data-testid="pe-start-box">
              <Box data-icon="inline-start" />
              Start with a box
            </Button>}
            {!activeSketchRow && <NewPlane unit={unit} params={params} disabled={!canEdit} onAdd={(name, axis, offset) => edit((d) => addReferencePlane(d, name, axis, offset).draft)} />}
            <Separator orientation="vertical" className="h-6" />
            {!activeSketchRow && <Select value="" onValueChange={startSketch} disabled={!canEdit}>
              <SelectTrigger size="sm" className="w-48" aria-label="Sketch on plane" data-testid="pe-sketch-on">
                <PenLine data-icon="inline-start" />
                <SelectValue placeholder="Sketch on plane…" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {planes.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>}
            <ToggleGroup type="single" variant="outline" size="sm" value={tool} onValueChange={(v) => v && setTool(v as DrawTool)} disabled={!!drawBlocked || !canEdit} aria-label="Drawing tool">
              <ToggleGroupItem value="rectangle" aria-label="Rectangle" title={drawBlocked ?? 'Rectangle: drag; corners near a reference plane lock to it'} data-testid="pe-tool-rectangle">
                <Square /><span className="hidden xl:inline">Rectangle</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="circle" aria-label="Circle" title={drawBlocked ?? 'Circle: drag from the centre'}>
                <Circle /><span className="hidden xl:inline">Circle</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="polyline" aria-label="Polyline" title={drawBlocked ?? 'Polyline: click points, click the first to close'}>
                <Spline /><span className="hidden xl:inline">Polyline</span>
              </ToggleGroupItem>
              <ToggleGroupItem value="axis" aria-label="Axis line" title={drawBlocked ?? 'Axis line for a revolve'}>
                <Slash /><span className="hidden xl:inline">Axis</span>
              </ToggleGroupItem>
            </ToggleGroup>
            <Separator orientation="vertical" className="h-6" />
            <ToggleGroup type="single" variant="outline" size="sm" value={operation} onValueChange={(v) => v && setOperation(v as 'join' | 'cut')} aria-label="Solid or void">
              <ToggleGroupItem value="join">Solid</ToggleGroupItem>
              <ToggleGroupItem value="cut">Void</ToggleGroupItem>
            </ToggleGroup>
            <Button
              size="sm"
              variant={hasProfile && activeAction !== 'revolve' ? 'default' : 'outline'}
              disabled={!canEdit || !hasProfile}
              title={activeSketchRow ? undefined : 'Draw a closed shape in a sketch first'}
              data-testid="pe-extrude"
              onClick={() => {
                if (!activeSketchRow) return
                const bounds = activeAction && activeSketchRow.plane === 'base' ? geometry.mesh?.bounds : undefined
                // Cover the entire existing body, even below the insertion
                // level. An additive extrusion rises above the existing top.
                const start = bounds ? (operation === 'cut' ? Math.floor(bounds.min[2]) - 1 : Math.min(0, bounds.min[2])) : 0
                const end = bounds ? Math.ceil(bounds.max[2]) + (operation === 'cut' ? 1 : 25)
                  : params.some(p => p.name === 'height') ? { param: 'height' } : 12 * MM_PER_IN
                const r = addExtrude(current.current, activeSketchRow.id, operation, start, end)
                edit(r.draft)
                setSelected(r.id)
                setShowTools(false)
                setActiveSketch(null)
                setTool('select')
                setView('3d')
              }}
            >
              <Box data-icon="inline-start" />
              {operation === 'cut' ? 'Extrude cut' : 'Extrude'}
            </Button>
            <Button
              size="sm"
              variant={hasAxis && hasProfile ? 'default' : 'outline'}
              disabled={!canEdit || !hasAxis || !hasProfile}
              title="Draw an axis line in the sketch first"
              onClick={() => {
                const axis = activeSketchRow?.entities.find((e) => e.kind === 'line' && e.construction)
                if (!activeSketchRow || !axis) return
                const r = addRevolve(current.current, activeSketchRow.id, axis.id, operation)
                edit(r.draft)
                setSelected(r.id)
                setShowTools(false)
                setActiveSketch(null)
                setTool('select')
                setView('3d')
              }}
            >
              <RotateCw data-icon="inline-start" />
              Revolve
            </Button>
            </ScrollStrip>
          </TabsContent>}
          <TabsContent value="parameters" className="max-h-16 overflow-y-auto border-t px-2 py-2 text-xs text-muted-foreground">
            Set values for each size on the right. Choose a dimension in Plan, Front or Side to link it to a parameter.
          </TabsContent>
          <TabsContent value="connectors" className="max-h-16 overflow-y-auto border-t px-2 py-2 text-xs text-muted-foreground">
            {flatOnly ? 'Select a connection to edit its position, size and settings.' : 'Drag a connection to move it. Click for its dimensions and settings.'}
          </TabsContent>
          <TabsContent value="clearances" className="max-h-16 overflow-y-auto border-t px-2 py-2 text-xs text-muted-foreground">
            Reserve space around the part for service or access. Coordination flags objects inside this space.
          </TabsContent>
          <TabsContent value="test" className="max-h-16 overflow-y-auto border-t px-2 py-2 text-xs text-muted-foreground">
            Every size is built and checked. Pick one to see it in the views.
          </TabsContent>
        </Tabs>

        <div className="relative flex min-h-0 flex-1">
          <aside className={cn("flex w-60 max-w-[84vw] shrink-0 flex-col gap-2 overflow-y-auto border-r bg-background p-3 max-[960px]:absolute max-[960px]:inset-y-0 max-[960px]:left-0 max-[960px]:z-20 max-[960px]:shadow-xl", !contents && 'hidden')} aria-label="Part contents">
            <Field className="min-w-0">
              <FieldLabel htmlFor="pe-name">Part name</FieldLabel>
              <Input id="pe-name" value={draft.groupName} disabled={!canEdit} onChange={(e) => edit((d) => ({ ...d, groupName: e.target.value }))} />
            </Field>
            <Field className="min-w-0">
              <FieldLabel htmlFor="pe-category">Category</FieldLabel>
              <Select value={draft.definition.category} onValueChange={(v) => edit((d) => ({ ...d, definition: { ...d.definition, category: v as PartCategory } }))} disabled={!canEdit}>
                <SelectTrigger id="pe-category" size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {PART_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {PART_CATEGORY_LABELS[c]}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field className="min-w-0">
              <FieldLabel htmlFor="pe-size">Size shown</FieldLabel>
              <Select value={draft.typeName} onValueChange={(v) => show({ ...current.current, typeName: v })}>
                <SelectTrigger id="pe-size" size="sm" data-testid="pe-size">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {(model?.types.length ? model.types.map((t) => t.name) : [draft.definition.typeName]).map((n) => (
                      <SelectItem key={n} value={n}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Separator className="my-1" />
            <span className="text-xs font-medium text-muted-foreground">Shapes</span>
            <ItemGroup className="gap-1">
              {full?.features.map((f) => (
                <Item key={f.id} size="sm" variant={selected === f.id ? 'outline' : 'default'} asChild>
                  <Button variant="ghost" className="h-auto min-w-0 justify-start text-left whitespace-normal" onClick={() => inspect(f.id)} data-testid={`pe-feature-${f.id}`}>
                    <ItemContent>
                      <ItemTitle className="text-xs">{f.name}</ItemTitle>
                      <ItemDescription className="text-xs">
                        {f.kind === 'extrude' ? 'Extrusion' : f.kind[0]!.toUpperCase()+f.kind.slice(1)}{'operation' in f ? ' · '+(f.operation === 'join' ? 'solid' : f.operation === 'cut' ? 'void' : 'intersect') : ''}
                      </ItemDescription>
                    </ItemContent>
                  </Button>
                </Item>
              ))}
            </ItemGroup>
            {noFeatures && <p className="text-xs text-muted-foreground">Choose a shape to begin.</p>}
            <Separator />
            <details open={activeSketchRow !== null || undefined}>
              <summary className="cursor-pointer py-1 text-xs font-medium text-muted-foreground">Sketches ({model?.sketches.length ?? 0})</summary>
              <ItemGroup className="gap-1">
                {model?.sketches.map((s) => (
                  <Item key={s.id} size="sm" variant={activeSketch === s.id ? 'outline' : 'default'} asChild>
                    <Button
                      variant="ghost"
                      className="h-auto justify-start text-left"
                      onClick={() => {
                        setActiveSketch(s.id)
                        inspect(s.id)
                        setShowTools(true)
                        const axis = planes.find((p) => p.id === s.plane)?.axis
                        if (axis) setView(AXIS_VIEW[axis])
                      }}
                    >
                      <ItemContent>
                        <ItemTitle className="text-xs">{s.name}</ItemTitle>
                        <ItemDescription className="text-xs">{sketchState(resolved, s.id)}</ItemDescription>
                      </ItemContent>
                    </Button>
                  </Item>
                ))}
              </ItemGroup>
            </details>
            <details>
              <summary className="cursor-pointer py-1 text-xs font-medium text-muted-foreground">Reference planes ({planes.length})</summary>
              <ItemGroup className="gap-1">
                {planes.map((p) => (
                  <Item key={p.id} size="sm" variant={selected === p.id ? 'outline' : 'default'} asChild>
                    <Button variant="ghost" className="h-auto justify-start text-left" onClick={() => { inspect(p.id); setGuides(true) }}>
                      <ItemContent>
                        <ItemTitle className="text-xs">{p.name}</ItemTitle>
                      </ItemContent>
                    </Button>
                  </Item>
                ))}
              </ItemGroup>
            </details>
          </aside>

          <main className="flex min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b px-3 py-1.5">
              <ToggleGroup type="single" size="sm" value={view} onValueChange={v => { if (v) { setService(null); setView(v as EditorView) } }} aria-label="View">
                <ToggleGroupItem value="plan" data-testid="pe-view-plan">Plan</ToggleGroupItem>
                <ToggleGroupItem value="front" data-testid="pe-view-front">Front</ToggleGroupItem>
                <ToggleGroupItem value="side" data-testid="pe-view-side">Side</ToggleGroupItem>
                <ToggleGroupItem value="3d" data-testid="pe-view-3d" disabled={flatOnly}>3D</ToggleGroupItem>
              </ToggleGroup>
              {flatOnly && <span role="status" className="text-xs text-muted-foreground">3D requires WebGL</span>}
              <DrawingUnits unit={unit} onChange={u => {
                setUnit(u)
                if (u !== unit && snap) setSnap(u === 'in' ? 1 : 10)
              }} />
              {canEdit && <PartSnap unit={unit} value={snap} change={setSnap} />}
              {activeSketchRow && (
                <Badge variant="outline" className="ml-2">
                  Drawing on {activePlane?.name ?? activeSketchRow.plane} ({AXIS_VIEW[activePlane?.axis ?? 'z']} view)
                </Badge>
              )}
              {activeSketchRow && (
                <Button size="sm" variant="ghost" onClick={() => { setActiveSketch(null); setTool('select') }}>
                  Finish sketch
                </Button>
              )}
              <Button variant="ghost" size="sm" aria-pressed={guides} onClick={() => setGuides(!guides)} className="ml-auto aria-pressed:bg-muted">
                <Layers />Planes
              </Button>
              <Button size="sm" variant="ghost" className={view === '3d' ? '' : 'ml-auto'} onClick={() => setFitKey((k) => k + 1)} data-testid="pe-fit">
                <Maximize data-icon="inline-start" />
                Fit
              </Button>
            </div>
            <div className="relative min-h-0 flex-1 bg-(--mutiny-canvas)">
              {engine.status === 'loading' && (
                <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Spinner /> Loading the geometry engine…
                </div>
              )}
              {engine.status === 'failed' && (
                <Empty className="absolute inset-0">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Layers />
                    </EmptyMedia>
                    <EmptyTitle>The geometry engine didn&apos;t load</EmptyTitle>
                    <EmptyDescription>{engine.message}. Reload the page to try again; your unsaved part is lost on reload.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
              {engine.status === 'ready' && !flatOnly && <PartView3D onUnavailable={noWebGL}
                draft={draft} onResize={canEdit ? edit : undefined} selectedFeatureId={selected} unit={unit} snapMm={snapMm}
                mesh={geometry.mesh} guides={guides} planes={shownPlanes} selectedPlane={selected} visible={view === '3d'} fitKey={fitKey}
                portLabels={connectorsTabActive} ports={ports} onSelectPort={inspectPort} selectedPort={selectedPort}
                movingPort={!!moving} placing={canEdit && view === '3d' ? moving?.label ?? service?.label ?? null : null}
                onPlace={hit => {
                  if (!canEdit) return
                  if (moving) {
                    edit(d => moveConnectorAt(d, moving.id, hit))
                    setMovingPort(null)
                    return
                  }
                  if (!service) return
                  edit(d => connectAt(d, service, hit).draft)
                  setService(null)
                }}
              />}
              {engine.status === 'ready' && view !== '3d' && (
                <PartCanvas
                  ports={ports} mesh={geometry.mesh} onSelectPort={inspectPort} selectedPort={selectedPort}
                  portLabels={connectorsTabActive} guides={guides} draft={draft} edit={canEdit ? edit : undefined} resolved={resolved} selected={selected} onSelect={inspect} unit={unit} snapMm={snapMm}
                  view={view}
                  linework={geometry.linework[view] ?? null}
                  planes={viewPlanes}
                  dims={viewDims}
                  paramLabels={paramLabels}
                  selectedDim={selectedDim}
                  onDim={(id) => {
                    inspect(`${DIM_PREFIX}${id}`)
                  }}
                  sketches={viewSketches}
                  activeSketchId={activePlane && AXIS_VIEW[activePlane.axis] === view ? activeSketch : null}
                  tool={tool}
                  fitKey={fitKey}
                  onRectangle={(a, b, tol) => activeSketch && edit((d) => addRectangle(d, activeSketch, a, b, tol))}
                  onCircle={(c, r) => activeSketch && edit((d) => addCircle(d, activeSketch, c, +r.toFixed(6)))}
                  onPolyline={(pts) => activeSketch && edit((d) => addPolyline(d, activeSketch, pts))}
                  onAxis={(a, b) => activeSketch && edit((d) => addAxisLine(d, activeSketch, a, b).draft)}
                />
              )}
              {engine.status === 'ready' && view === '3d' && noFeatures && createTabActive && !activeBody && (
                <section className="absolute inset-0 flex flex-col items-center justify-center gap-4 overflow-auto p-4" data-testid="pe-start-card">
                  <h2 className="text-base font-semibold">Choose a starting shape</h2>
                  <div className="flex max-w-full flex-wrap justify-center gap-2">
                    <Button variant="outline" size="sm" className="h-24 w-28 flex-col gap-3 bg-background [&_svg:not([class*='size-'])]:size-8" onClick={startBox} disabled={!canEdit} data-testid="pe-start-box-card">
                      <Box strokeWidth={1.4} />Box
                    </Button>
                    <Button variant="outline" size="sm" className="h-24 w-28 flex-col gap-3 bg-background [&_svg:not([class*='size-'])]:size-8" onClick={() => startBody('cylinder')} disabled={!canEdit} data-testid="pe-start-cylinder">
                      <Cylinder strokeWidth={1.4} />Cylinder
                    </Button>
                    <Button variant="outline" size="sm" className="h-24 w-28 flex-col gap-3 bg-background [&_svg:not([class*='size-'])]:size-8" disabled={!canEdit} onClick={() => startSketch('base')}>
                      <PenLine strokeWidth={1.4} />Custom sketch
                    </Button>
                  </div>
                  <div className="flex max-w-full flex-wrap justify-center gap-1">
                    {bodyTools.filter(t => t.id !== 'mirror' && t.id !== 'pattern').map(({id,label,icon:Icon}) => <Button key={id} variant="outline" size="sm" className="bg-background" disabled={!canEdit} onClick={() => openTool(id)}><Icon />{label}</Button>)}
                  </div>
                  <p className="text-center text-xs text-muted-foreground">Sketch a profile to extrude, revolve or cut. Open Script to load an existing part.</p>
                </section>
              )}
              {engine.status === 'ready' && view === '3d' && !noFeatures && !geometry.mesh && (
                <Empty className="pointer-events-none absolute inset-x-0 top-0">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Box />
                    </EmptyMedia>
                    <EmptyTitle>This size can’t be built yet</EmptyTitle>
                    <EmptyDescription>{geometry.error ?? sizeIssues[0]?.message ?? 'Fix the problem shown below, or pick another size.'}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
            </div>
            {activeAction && createTabActive && <div className="border-t bg-muted px-3 py-2 text-xs" data-testid="pe-action-hint">
              {activeAction === 'revolve'
                ? !hasProfile ? 'Draw a closed profile on one side of the axis you want to turn around.'
                  : !hasAxis ? 'Choose Axis and drag a line outside the profile, then click Revolve.' : 'Click Revolve to turn the profile around the axis.'
                : operation === 'cut' ? 'Draw a closed shape over the part, then click Extrude cut to cut through it.'
                  : 'Draw a closed shape, then click Extrude. Drag the height handle in 3D to adjust it.'}
            </div>}
            <footer className="flex flex-wrap items-center gap-3 border-t px-3 py-1.5 text-xs" role="status" data-testid="pe-status">
              {geometry.error ? <span role="alert" className="text-destructive">{geometry.error}</span> : sizeIssues.length > 0 ? (
                <span className="text-danger-600">{sizeIssues.length} problem{sizeIssues.length === 1 ? '' : 's'} in {draft.typeName}: {sizeIssues[0]?.message}</span>
              ) : allIssues.length > 0 ? (
                <span className="text-warning-700">Another size has a problem: {allIssues[0]?.message}</span>
              ) : (
                <span className="text-success-700">Every size builds</span>
              )}
              {resolved?.notes[0] && <span className="text-muted-foreground">{resolved.notes[0]}</span>}
              {saveMessage && <span className={saveMessage.ok ? 'text-success-700' : 'text-danger-600'} role={saveMessage.ok ? undefined : 'alert'}>{saveMessage.text}</span>}
              {!saveMessage && dirty && canEdit && <span className="text-muted-foreground">Unsaved changes</span>}
            </footer>
          </main>

          <aside className={cn("flex w-80 max-w-[88vw] shrink-0 flex-col gap-3 overflow-y-auto border-l bg-background p-3 max-[760px]:absolute max-[760px]:inset-y-0 max-[760px]:right-0 max-[760px]:z-20 max-[760px]:shadow-xl", (panel === 'script' || panel === 'assembly') && 'min-[960px]:w-[min(42vw,42rem)]', !inspector && 'hidden')} aria-label="Properties" key={panel+'-'+(activeBody ?? '')+'-'+(selected ?? '')}>
            {panel === 'script' && <ScriptTools original={partSource} remember={setPartSource} def={definition} convert={catalogSketchCopy} change={canEdit ? next => {
              applyDefinition(next); setActiveSketch(null); setSelected(null); setTool('select'); setShowTools(false); setView('3d')
            } : undefined} />}
            {panel === 'assembly' && <AssemblyTools def={definition} canEdit={canEdit} change={applyDefinition} />}
            {panel === 'motion' && canEdit && <MotionTools key={generation} def={program} change={applyDefinition} preview={setPose} />}
            {panel === 'symbol' && canEdit && <AssetTools key={generation} def={program} change={applyDefinition} tool="symbol" />}
            {createTabActive && activeBody && canEdit ? <BodyPanel key={generation+'-'+activeBody+'-'+(bodyTool ? 'new' : selected)}
              def={program} tool={activeBody} unit={unit} index={bodyTool ? undefined : featureIndex} sourceId={currentFeature?.id}
              change={next => {
                applyDefinition(next)
                const added = next.model?.features[bodyTool ? next.model.features.length-1 : featureIndex]
                setSelected(added?.id ?? null)
                setBodyTool(undefined)
                setShowTools(false)
                setView('3d')
                resetPanel(n => n+1)
              }} close={() => inspect(null)} /> :
            createTabActive && !selectedDim && !selectedObject ? (
              <QuickModel unit={unit} draft={draft} canEdit={canEdit} edit={edit} service={service} hasBody={!!geometry.mesh}
                choose={chooseService}
                onSelectPort={inspectPort} surfacePlacement={!flatOnly} onPortDrag={id => {
                  setMovingPort(id)
                  if (id) { setService(null); setView('3d') }
                }}
                onConnectors={() => { setService(null); setPanel('connectors') }} />
            ) : createTabActive && (
              <Button variant="outline" size="sm" onClick={() => inspect(null)}><ArrowLeft />Size & connections</Button>
            )}
            {createTabActive && !activeBody && selectedDim !== null && (
              <DimensionProperties unit={unit} key={`${selectedDim}-${draft.typeName}`} dim={viewDims.find((d) => d.id === selectedDim) ?? null} draft={draft} canEdit={canEdit} edit={edit} onGone={() => setSelected(null)} />
            )}
            {createTabActive && !activeBody && selectedObject && !selectedDim && <FeatureLinks draft={draft} selected={selected} canEdit={canEdit} edit={edit} unit={unit} />}
            {createTabActive && !activeBody && selectedObject && selectedDim === null && <FeatureProperties unit={unit} draft={draft} selected={selected} params={params} canEdit={canEdit} edit={edit} onRemoved={() => setSelected(null)} sketchesWithProfile={sketchesWithProfile.map((s) => s.id)} />}
            {parametersTabActive && <ParametersPanel unit={unit} draft={draft} canEdit={canEdit} edit={edit} setShown={(name) => show({ ...current.current, typeName: name })} />}
            {connectorsTabActive && !flatOnly && !!geometry.mesh && <ConnectionShelf canEdit={canEdit} service={service}
              choose={chooseService} />}
            {parametersTabActive && <TypeSettings definition={definition} canEdit={canEdit} unit={unit} change={applyDefinition} />}
            {parametersTabActive && canEdit && <TypeFormula def={definition} change={applyDefinition} />}
            {parametersTabActive && <InstanceTools definition={definition} change={applyDefinition} unit={unit} canEdit={canEdit} />}
            {connectorsTabActive && <ConnectorsPanel unit={unit} report={voltage.report} focus={portFocus} draft={draft} params={params} canEdit={canEdit} edit={edit} />}
            {panel === 'clearances' && <ClearancesPanel def={sized} unit={unit} canEdit={canEdit}
              change={clearances => edit(d => ({ ...d, definition: { ...d.definition, clearances } }))} />}
            {panel === 'test' && <TestPanel unit={unit} draft={draft} engineReady={engine.status === 'ready'} onShow={(name) => show({ ...current.current, typeName: name })} />}
          </aside>
        </div>

        <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Close without saving?</AlertDialogTitle>
              <AlertDialogDescription>Your changes to {draft.groupName} aren’t in the project library yet. Closing throws them away.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep editing</AlertDialogCancel>
              <AlertDialogAction onClick={onClose}>Close and discard</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
    </section>
  )
}

function sketchState(resolved: ResolvedPartModel | null, id: string): string {
  const rs = resolved?.sketches.get(id)
  if (!rs) return 'Has a problem'
  if (rs.sketch.entities.length === 0) return 'Empty: draw a shape'
  if (rs.solution.status === 'failed') return 'Constraints disagree'
  return rs.solution.freeDirections === 0 ? 'Fully defined' : `${rs.solution.freeDirections} directions free`
}

function NewPlane({ unit, params, disabled, onAdd }: { unit: 'in' | 'mm'; params: readonly ParamDef[]; disabled: boolean; onAdd: (name: string, axis: 'x' | 'y' | 'z', offset: Dim) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [axis, setAxis] = useState<'x' | 'y' | 'z'>('z')
  const [offset, setOffset] = useState<Dim>(0)
  if (!open)
    return (
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => setOpen(true)} data-testid="pe-new-plane">
        <Plus data-icon="inline-start" />
        Reference plane
      </Button>
    )
  return (
    <div className="flex items-end gap-2 rounded-md border p-2">
      <Field className="w-36">
        <FieldLabel htmlFor="pe-plane-name">Name</FieldLabel>
        <Input id="pe-plane-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Curb top" />
      </Field>
      <Field className="w-36">
        <FieldLabel htmlFor="pe-plane-axis">Square to</FieldLabel>
        <Select value={axis} onValueChange={(v) => setAxis(v as 'x' | 'y' | 'z')}>
          <SelectTrigger id="pe-plane-axis" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="x">Front–back (x)</SelectItem>
              <SelectItem value="y">Left–right (y)</SelectItem>
              <SelectItem value="z">Up (a level, z)</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <div className="w-48">
        <DimField unit={unit} id="pe-plane-offset" label="Offset" value={offset} params={params} onChange={setOffset} />
      </div>
      <Button size="sm" disabled={name.trim() === ''} title={name.trim() === '' ? 'Give the plane a name' : undefined} onClick={() => { onAdd(name.trim(), axis, offset); setOpen(false); setName('') }}>
        Add
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </div>
  )
}

interface PanelProps {
  unit: 'in' | 'mm'
  draft: Draft
  canEdit: boolean
  edit: (next: Draft | ((d: Draft) => Draft)) => void
}

function FeatureProperties({ unit, draft, selected, params, canEdit, edit, onRemoved, sketchesWithProfile }: PanelProps & { selected: string | null; params: readonly ParamDef[]; onRemoved: () => void; sketchesWithProfile: readonly string[] }) {
  const model = editorModel(draft.definition)
  const feature = model?.features.find((f) => f.id === selected)
  const plane = model?.referencePlanes.find((p) => p.id === selected)
  const sketch = model?.sketches.find((s) => s.id === selected)
  if (feature) {
    const full = draft.definition.model
    const usedBy = full?.features.find(f => 'features' in f && f.features.includes(feature.id)) ??
      (full && 'bodies' in full ? full.bodies.find(b => b.features.includes(feature.id)) : undefined)
    const materials = allMaterials()
    return (
      <FieldGroup className="gap-3">
        <span className="text-sm font-medium">{feature.name}</span>
        <Field>
          <FieldLabel htmlFor="pe-f-name">Name</FieldLabel>
          <Input id="pe-f-name" value={feature.name} disabled={!canEdit} onChange={(e) => edit((d) => updateFeature(d, feature.id, (f) => ({ ...f, name: e.target.value || f.name })))} />
        </Field>
        <Field>
          <FieldLabel>Makes</FieldLabel>
          <ToggleGroup type="single" variant="outline" size="sm" value={feature.operation} onValueChange={(v) => v && edit((d) => updateFeature(d, feature.id, (f) => ({ ...f, operation: v as typeof f.operation })))} disabled={!canEdit}>
            <ToggleGroupItem value="join">Solid</ToggleGroupItem>
            <ToggleGroupItem value="cut">Void</ToggleGroupItem>
            <ToggleGroupItem value="intersect">Overlap only</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        {feature.kind === 'extrude' ? (
          <>
            <DimField unit={unit} id="pe-f-start" label="Starts at (along the sketch's normal)" value={feature.start} params={params} disabled={!canEdit} onChange={(dim) => edit((d) => updateFeature(d, feature.id, (f) => (f.kind === 'extrude' ? { ...f, start: dim } : f)))} />
            <DimField unit={unit} id="pe-f-end" label="Ends at" value={feature.end} params={params} disabled={!canEdit} onChange={(dim) => edit((d) => updateFeature(d, feature.id, (f) => (f.kind === 'extrude' ? { ...f, end: dim } : f)))} />
          </>
        ) : (
          <>
            <DimField id="pe-f-a0" label="From angle" unit="deg" value={feature.startAngle} params={params} disabled={!canEdit} onChange={(dim) => edit((d) => updateFeature(d, feature.id, (f) => (f.kind === 'revolve' ? { ...f, startAngle: dim } : f)))} />
            <DimField id="pe-f-a1" label="To angle" unit="deg" value={feature.endAngle} params={params} disabled={!canEdit} onChange={(dim) => edit((d) => updateFeature(d, feature.id, (f) => (f.kind === 'revolve' ? { ...f, endAngle: dim } : f)))} />
          </>
        )}
        <Field>
          <FieldLabel>Shows at detail</FieldLabel>
          <ToggleGroup type="multiple" variant="outline" size="sm" value={feature.visibility ?? ['coarse', 'medium', 'fine']} onValueChange={(v) => v.length > 0 && edit((d) => updateFeature(d, feature.id, (f) => ({ ...f, visibility: v.length === 3 ? undefined : (v as Array<'coarse' | 'medium' | 'fine'>) })))} disabled={!canEdit}>
            <ToggleGroupItem value="coarse">Coarse</ToggleGroupItem>
            <ToggleGroupItem value="medium">Medium</ToggleGroupItem>
            <ToggleGroupItem value="fine">Fine</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <Field>
          <FieldLabel htmlFor="pe-material">Material</FieldLabel>
          <Select value={feature.material || NO_END_TYPE} disabled={!canEdit}
            onValueChange={v => edit(d => updateFeature(d, feature.id, f => ({ ...f, material: v === NO_END_TYPE ? undefined : v })))}>
            <SelectTrigger id="pe-material" size="sm" className="h-8 w-full text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value={NO_END_TYPE}>Default</SelectItem>
                {feature.material && !materials.some(m => m.id === feature.material) && <SelectItem value={feature.material}>{feature.material}</SelectItem>}
                {materials.map(m => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        {usedBy && <FieldDescription>Remove this shape from {usedBy.name} before deleting it.</FieldDescription>}
        <Button variant="outline" size="sm" disabled={!canEdit || !!usedBy} onClick={() => { edit((d) => removeFeature(d, feature.id)); onRemoved() }}>
          <Trash2 data-icon="inline-start" />
          Delete feature
        </Button>
      </FieldGroup>
    )
  }
  if (plane) {
    return (
      <FieldGroup className="gap-3">
        <span className="text-sm font-medium">{plane.name}</span>
        <DimField unit={unit} id="pe-p-offset" label="Offset from the insertion point" value={plane.offset} params={params} disabled={!canEdit} onChange={(dim) => edit((d) => updateReferencePlane(d, plane.id, { offset: dim }))} />
        <FieldDescription>Sketch corners locked to this plane follow it when the offset or its parameter changes.</FieldDescription>
      </FieldGroup>
    )
  }
  if (sketch) {
    const full = draft.definition.model
    const owner = full && 'profiles' in full && (
      full.symbols.some(s => s.sketch === sketch.id) ||
      full.features.some(f => (f.kind === 'sweep' && f.path.sketch === sketch.id) ||
        full.profiles.some(p => p.sketch === sketch.id && (
          (f.kind === 'loft' && f.profiles.includes(p.id)) ||
          (f.kind === 'sweep' && f.profile === p.id) ||
          ('profile' in f && f.profile === p.id && (
            full.features.some(r => 'features' in r && r.features.includes(f.id)) ||
            ('bodies' in full && full.bodies.some(b => b.features.includes(f.id)))
          ))
        ))
      )
    )
    return (
      <FieldGroup className="gap-3">
        <span className="text-sm font-medium">{sketch.name}</span>
        <FieldDescription>{sketch.entities.length} shape{sketch.entities.length === 1 ? '' : 's'}, {sketch.constraints.length} constraint{sketch.constraints.length === 1 ? '' : 's'}. {sketchesWithProfile.includes(sketch.id) ? 'Extrude or Revolve it from the Create tab.' : 'Draw a closed shape.'}</FieldDescription>
        {owner && <FieldDescription>Remove references to this sketch from other shapes, moving groups or symbols before deleting it.</FieldDescription>}
        <Button variant="outline" size="sm" disabled={!canEdit || !!owner} onClick={() => { edit((d) => removeSketch(d, sketch.id)); onRemoved() }}>
          <Trash2 data-icon="inline-start" />
          Delete sketch and its features
        </Button>
      </FieldGroup>
    )
  }
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Eye />
        </EmptyMedia>
        <EmptyTitle>Nothing selected</EmptyTitle>
        <EmptyDescription>Pick a feature, sketch or reference plane on the left to change it.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

const NO_PARAM = '__none__'
const NEW_PARAM = '__new__'

/**
 * A clicked dimension: type its length, or link it to a length parameter so
 * the planes it measures (and what is locked to them) follow that parameter
 * for every size. A link is only what the person picks here.
 */
function DimensionProperties({ unit, dim, draft, canEdit, edit, onGone }: PanelProps & { dim: PlaneDim | null; onGone: () => void }) {
  const lengthParams = draft.definition.typeParams.filter((p) => p.kind === 'length' && !p.formula)
  const factor = unit === 'in' ? MM_PER_IN : 1
  const shown = dim ? Math.round((dimLength(dim) / factor) * 1000) / 1000 : 0
  const [text, setText] = useState(String(shown))
  const [lastShown, setLastShown] = useState(shown)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [error, setError] = useState<string | null>(null)
  if (lastShown !== shown) {
    setLastShown(shown)
    setText(String(shown))
  }
  if (!dim) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Ruler />
          </EmptyMedia>
          <EmptyTitle>That dimension isn’t in this view</EmptyTitle>
          <EmptyDescription>Its planes changed or you switched views. Click a dimension in this view.</EmptyDescription>
        </EmptyHeader>
        <Button size="sm" variant="outline" onClick={onGone}>
          Done
        </Button>
      </Empty>
    )
  }
  const label = dim.param ? (lengthParams.find((p) => p.name === dim.param)?.label ?? dim.param) : null
  const commitLength = () => {
    const n = Number(text)
    if (!Number.isFinite(n) || n <= 0) {
      setError('Enter a length greater than zero')
      return
    }
    setError(null)
    if (Math.abs(n - shown) < 1e-6) return
    edit((d) => setDimensionLength(d, dim, n * factor))
  }
  const link = (value: string) => {
    setError(null)
    if (value === NEW_PARAM) {
      setCreating(true)
      return
    }
    setCreating(false)
    if (value === NO_PARAM) edit((d) => unbindDimension(d, dim))
    else edit((d) => bindDimension(d, dim, value))
  }
  const createAndLink = () => {
    const key = paramKey(newName)
    if (!key) return setError('Start with a letter; letters, digits and spaces only')
    if ([...draft.definition.typeParams, ...draft.definition.instanceParams].some((p) => p.name === key)) return setError(`There is already a parameter ${key}; pick it from the list`)
    const length = Math.round(dimLength(dim) * 1000) / 1000
    edit((d) => bindDimension(addParameter(d, { name: key, label: newName.trim(), kind: 'length', unit: 'mm', min: 0 }, length), dim, key))
    setCreating(false)
    setNewName('')
  }
  return (
    <FieldGroup className="gap-3" data-testid="pe-dim-properties">
      <span className="text-sm font-medium">Dimension: {dim.names}</span>
      <FieldDescription>
        {dim.formula
          ? `A formula places this plane (${dim.formula}). Change the formula on the plane itself.`
          : label
            ? `Follows ${label}. Changing the length here changes ${label} for ${draft.typeName}; the planes and everything locked to them move.`
            : 'A fixed distance. Link it to a parameter to make it change per size.'}
      </FieldDescription>
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor="pe-dim-length">Length ({unit}){label ? ` · ${label} for ${draft.typeName}` : ''}</FieldLabel>
        <Input
          id="pe-dim-length"
          value={text}
          disabled={!canEdit || dim.formula !== null}
          aria-invalid={error ? true : undefined}
          onChange={(e) => setText(e.target.value)}
          onBlur={commitLength}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitLength()
          }}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="pe-dim-param">Linked to parameter</FieldLabel>
        <Select value={creating ? NEW_PARAM : (dim.param ?? NO_PARAM)} onValueChange={link} disabled={!canEdit || dim.formula !== null}>
          <SelectTrigger id="pe-dim-param" size="sm" data-testid="pe-dim-param">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={NO_PARAM}>Nothing (a fixed distance)</SelectItem>
              {lengthParams.map((p) => (
                <SelectItem key={p.name} value={p.name}>
                  {p.label}
                </SelectItem>
              ))}
              <SelectItem value={NEW_PARAM}>New parameter…</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <FieldDescription>A parameter is a size you can change per size row (Parameters tab). Linking makes this distance follow it.</FieldDescription>
      </Field>
      {creating && (
        <div className="flex items-end gap-2">
          <Field className="flex-1">
            <FieldLabel htmlFor="pe-dim-new-param">New parameter name</FieldLabel>
            <Input id="pe-dim-new-param" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Curb height" />
          </Field>
          <Button size="sm" disabled={newName.trim() === ''} title={newName.trim() === '' ? 'Name the parameter' : undefined} onClick={createAndLink} data-testid="pe-dim-new-param-add">
            Add and link
          </Button>
        </div>
      )}
      {error && (
        <FieldDescription className="text-danger-600" role="alert">
          {error}
        </FieldDescription>
      )}
    </FieldGroup>
  )
}

function ParametersPanel({ draft, canEdit, edit, setShown, unit }: PanelProps & { setShown: (name: string) => void }) {
  const scale = unit === 'in' ? MM_PER_IN : 1
  const model = editorModel(draft.definition)
  const rows = model?.types ?? []
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ParamDef['kind']>('length')
  // Keep the unit at entry. A display change must not reinterpret an unfinished
  // length or round-trip it through the displayed, possibly recurring decimal.
  const [entry, setEntry] = useState({ text: '', unit })
  const setValue = (text: string) => setEntry({ text, unit })
  const lengthMm = Number(entry.text) * (entry.unit === 'in' ? MM_PER_IN : 1)
  const value = kind === 'length' && entry.unit !== unit && entry.text.trim() && Number.isFinite(lengthMm)
    ? lengthInputText(lengthMm / scale) : entry.text
  const [error, setError] = useState<string | null>(null)
  const params = draft.definition.typeParams
  const add = () => {
    const key = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    if (!/^[a-z][a-z0-9_]{0,47}$/.test(key)) return setError('Start with a letter; letters, digits and spaces only')
    if ([...params, ...draft.definition.instanceParams].some((p) => p.name === key)) return setError(`There is already a parameter ${key}`)
    const n = Number(value)
    const choices = value.split(',').map(v => v.trim()).filter(Boolean)
    if (kind === 'choice' && (!choices.length || choices.length > 50 || choices.some(v => v.length > 80) || new Set(choices).size !== choices.length)) {
      return setError('List 1 to 50 distinct choices, each up to 80 characters.')
    }
    const v = kind === 'choice' ? choices[0] : kind === 'text' || kind === 'material' ? value : kind === 'boolean' ? value === 'yes' : Number.isFinite(n) ? (kind === 'length' ? lengthMm : n) : undefined
    edit((d) => addParameter(d, { name: key, label: name.trim(), kind, ...(kind === 'choice' ? { choices } : {}), ...(kind === 'length' ? { unit: 'mm' as const } : {}) }, v))
    setName('')
    setValue('')
    setError(null)
  }
  const cell = (row: { name: string; values: Record<string, unknown> }, p: ParamDef) => {
    const v = row.values[p.name] ?? draft.definition.typeValues[p.name]
    if (typeof v === 'number') return p.kind === 'length' ? String(Number((v / scale).toFixed(4))) : String(v)
    return v === undefined ? '' : String(v)
  }
  return (
    <FieldGroup className="gap-3">
      <span className="text-sm font-medium">Parameters and sizes</span>
      <Table>
        <TableCaption className="sr-only">Values of every parameter for every size (lengths in {unit})</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Size</TableHead>
            {params.map((p) => (
              <TableHead key={p.name}>{p.label}{p.kind === 'length' ? ' ('+unit+')' : ''}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.name}>
              <TableCell>
                <Input aria-label={`Size name ${row.name}`} className="h-7 w-24" defaultValue={row.name} disabled={!canEdit} onBlur={(e) => e.target.value.trim() && e.target.value !== row.name && edit((d) => renameType(d, row.name, e.target.value.trim()))} />
              </TableCell>
              {params.map((p) => (
                <TableCell key={p.name}>
                  {p.formula ? (
                    <span className="text-xs text-muted-foreground" title={p.formula}>= {p.formula}</span>
                  ) : p.kind === 'choice' || p.kind === 'boolean' ? (
                    <Select disabled={!canEdit} value={cell(row, p)}
                      onValueChange={v => {
                        if (!canEdit) return
                        edit(d => setTypeValue(d, row.name, p.name, p.kind === 'boolean' ? v === 'true' : v))
                        setShown(row.name)
                      }}>
                      <SelectTrigger aria-label={p.label + ' for ' + row.name} size="sm" className="h-7 max-w-32 text-xs">
                        <SelectValue placeholder="Choose" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {p.kind === 'choice' ? p.choices?.filter(Boolean).map(v => <SelectItem key={v} value={v}>{v}</SelectItem>) :
                            <><SelectItem value="true">Yes</SelectItem><SelectItem value="false">No</SelectItem></>}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      aria-label={`${p.label} for ${row.name}`}
                      data-testid={`pe-cell-${row.name}-${p.name}`}
                      className="h-7 w-20"
                      defaultValue={cell(row, p)}
                      key={`${row.name}-${p.name}-${cell(row, p)}`}
                      disabled={!canEdit}
                      onBlur={(e) => {
                        const t = e.target.value.trim()
                        if (t === cell(row,p)) return
                        const n = Number(t)
                        const v = p.kind === 'length' ? n * scale : p.kind === 'number' || p.kind === 'angle' ? n : t
                        if ((p.kind === 'length' || p.kind === 'number' || p.kind === 'angle') && !Number.isFinite(n)) return
                        edit((d) => setTypeValue(d, row.name, p.name, v))
                        setShown(row.name)
                      }}
                    />
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!canEdit} data-testid="pe-add-size" onClick={() => {
          const base = draft.typeName
          let n = rows.length + 1
          while (rows.some((r) => r.name === `Size ${n}`)) n++
          edit((d) => addType(d, `Size ${n}`, base))
        }}>
          <Plus data-icon="inline-start" />
          Add size (copy of {draft.typeName})
        </Button>
        <Button size="sm" variant="ghost" disabled={!canEdit || rows.length <= 1} title={rows.length <= 1 ? 'A part keeps at least one size' : undefined} onClick={() => edit((d) => removeType(d, d.typeName))}>
          <Trash2 data-icon="inline-start" />
          Remove {draft.typeName}
        </Button>
      </div>
      <Separator />
      <span className="text-xs font-medium">Add a parameter</span>
      <FieldGroup className="grid grid-cols-2 gap-2">
        <Field>
          <FieldLabel htmlFor="pe-param-name">Name</FieldLabel>
          <Input id="pe-param-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Curb height" />
        </Field>
        <Field>
          <FieldLabel htmlFor="pe-param-kind">Kind</FieldLabel>
          <Select value={kind} onValueChange={(v) => setKind(v as ParamDef['kind'])}>
            <SelectTrigger id="pe-param-kind" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="length">Length</SelectItem>
                <SelectItem value="angle">Angle</SelectItem>
                <SelectItem value="number">Number</SelectItem>
                <SelectItem value="boolean">Yes / no</SelectItem>
                <SelectItem value="text">Text</SelectItem>
                <SelectItem value="choice">Choice</SelectItem>
                <SelectItem value="material">Material</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field className="col-span-2">
          <FieldLabel htmlFor="pe-param-value">{kind === 'choice' ? 'Choices, separated by commas (first is default)' : 'Value for every size'}{kind === 'length' ? unit === 'in' ? ' (inches)' : ' (mm)' : ''}</FieldLabel>
          {kind === 'boolean' ? (
            <Select value={value === 'yes' ? 'yes' : 'no'} onValueChange={setValue}>
              <SelectTrigger id="pe-param-value" size="sm" className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="no">No</SelectItem>
                  <SelectItem value="yes">Yes</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          ) : <Input id="pe-param-value" value={value} onChange={(e) => setValue(e.target.value)} />}
          {error && <FieldDescription className="text-danger-600" role="alert">{error}</FieldDescription>}
        </Field>
      </FieldGroup>
      <Button size="sm" disabled={!canEdit || name.trim() === ''} onClick={add}>
        <Plus data-icon="inline-start" />
        Add parameter
      </Button>
    </FieldGroup>
  )
}

function ConnectorsPanel({ unit, draft, params, canEdit, edit, focus, report: reportVoltage }: PanelProps & { report: VoltageValidity; params: readonly ParamDef[]; focus: { id: string } | null }) {
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focus) card.current?.scrollIntoView?.({ block: 'nearest' })
  }, [focus])
  const [domain, setDomain] = useState<'duct' | 'pipe' | 'electrical'>('duct')
  const [face, setFace] = useState<Face>('bottom')
  const [system, setSystem] = useState<SystemKind>('supply_air')
  const has = (n: string) => params.some((p) => p.name === n)
  const add = () => {
    const frame = FACE_FRAMES[face]
    const frontDimension = starterProfile(draft) === 'cylinder' ? 'width' : 'length'
    const half = (n: string, sign: number): Dim => (has(n) ? { param: n, scale: 0.5 * sign } : 0)
    const position: [Dim, Dim, Dim] =
      face === 'top' ? [0, 0, has('height') ? { param: 'height' } : 0] : face === 'bottom' ? [0, 0, 0] : face === 'front' ? [half(frontDimension, 1), 0, has('height') ? { param: 'height', scale: 0.5 } : 0] : face === 'back' ? [half(frontDimension, -1), 0, has('height') ? { param: 'height', scale: 0.5 } : 0] : face === 'left' ? [0, half('width', 1), has('height') ? { param: 'height', scale: 0.5 } : 0] : [0, half('width', -1), has('height') ? { param: 'height', scale: 0.5 } : 0]
    const label = domain === 'electrical' ? 'Power' : system.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
    edit((d) =>
      addConnector(d, {
        label,
        domain,
        ...defaultEnd(domain),
        systemKind: domain === 'electrical' ? 'power' : system,
        position,
        direction: frame.direction,
        ...(domain === 'duct' ? { shape: 'rect' as const, width: 12 * MM_PER_IN, height: 8 * MM_PER_IN, widthAxis: frame.widthAxis } : domain === 'pipe' ? { shape: 'round' as const, diameter: 2 * MM_PER_IN } : { shape: 'none' as const, voltage: 208, poles: 3 as const }),
        flowDirection: domain === 'electrical' ? 'in' : 'bidirectional',
      }).draft,
    )
  }
  const [checking, setChecking] = useState(false)
  const endTypes = connectorEndTypeTable()
  const report = useMemo(() => (checking ? partTypeImportReport(draftDefinition(draft)) : null), [checking, draft])
  return (
    <FieldGroup className="gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">Connectors</span>
        <Button size="sm" variant="outline" disabled={draft.definition.connectors.length === 0} title={draft.definition.connectors.length === 0 ? 'Add a connector first' : undefined} onClick={() => setChecking(true)} data-testid="pe-check-connectors">
          <ListChecks data-icon="inline-start" />
          Check connectors
        </Button>
      </div>
      <Dialog open={checking} onOpenChange={setChecking}>
        <DialogContent>
          <DialogTitle>Check connectors</DialogTitle>
          <DialogDescription>Size, direction, system and end type of every connector on {draft.definition.typeName}, before you save it.</DialogDescription>
          {report ? <ConnectorReport report={report} /> : null}
        </DialogContent>
      </Dialog>
      <ItemGroup className="gap-2">
        {draft.definition.connectors.map((c) => (
          <Item key={c.id} variant="outline" size="sm" data-testid={'pe-connector-' + c.id}
            ref={focus?.id === c.id ? card : undefined}
            className={cn('flex-col items-stretch scroll-my-3', focus?.id === c.id && 'border-success-600 ring-1 ring-success-600')}>
            <div className="flex items-center gap-2">
              <ItemContent>
                <ItemTitle className="text-xs">{c.label}</ItemTitle>
                <ItemDescription className="text-xs">{c.domain} · {c.systemKind.replace(/_/g, ' ')}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${c.label}`} disabled={!canEdit || connectorInUse(draft.definition, c.id)}
                  title={connectorInUse(draft.definition, c.id) ? 'Disconnect it from the assembly first' : undefined} onClick={() => edit((d) => removeConnector(d, c.id))}>
                  <Trash2 />
                </Button>
              </ItemActions>
            </div>
            <div className="grid gap-1">
              {(['x', 'y', 'z'] as const).map((axis, i) => (
                <DimField unit={unit} inline key={axis} id={`pe-c-${c.id}-${axis}`} label={['Forward', 'Left', 'Up'][i] ?? axis} value={c.position[i] ?? 0} params={params} disabled={!canEdit} onChange={(dim) => edit((d) => updateConnector(d, c.id, { position: [i === 0 ? dim : c.position[0], i === 1 ? dim : c.position[1], i === 2 ? dim : c.position[2]] }))} />
              ))}
            </div>
            <ConnectionTools connector={c} params={params} disabled={!canEdit} change={next => edit(d => ({
              ...d, definition:{...d.definition, connectors:d.definition.connectors.map(port => port.id === c.id ? next : port)}
            }))} />
            {c.shape === 'rect' && (
              <div className="grid gap-1">
                <DimField unit={unit} inline id={`pe-c-${c.id}-w`} label="Width" value={c.width ?? 0} params={params} disabled={!canEdit} onChange={(dim) => edit((d) => updateConnector(d, c.id, { width: dim }))} />
                <DimField unit={unit} inline id={`pe-c-${c.id}-h`} label="Height" value={c.height ?? 0} params={params} disabled={!canEdit} onChange={(dim) => edit((d) => updateConnector(d, c.id, { height: dim }))} />
              </div>
            )}
            {c.shape === 'round' && <DimField unit={unit} inline id={`pe-c-${c.id}-d`} label="Diameter" value={c.diameter ?? 0} params={params} disabled={!canEdit} onChange={(dim) => edit((d) => updateConnector(d, c.id, { diameter: dim }))} />}
            {c.domain === 'electrical' && <ElectricalConnectorFields report={reportVoltage} connector={c} params={params} disabled={!canEdit} onChange={(patch) => edit((d) => updateConnector(d, c.id, patch))} />}
            {(endTypes.declaresDomain(c.domain) || c.endType !== undefined) && (
              <Field>
                <FieldLabel htmlFor={`pe-c-${c.id}-end`}>End type</FieldLabel>
                <Select value={c.endType ?? NO_END_TYPE} disabled={!canEdit} onValueChange={(v) => edit((d) => setConnectorEndType(d, c.id, v === NO_END_TYPE ? null : v))}>
                  <SelectTrigger id={`pe-c-${c.id}-end`} size="sm" data-testid={`pe-c-${c.id}-end`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={NO_END_TYPE}>Not set</SelectItem>
                      {endTypes.forDomain(c.domain).map((row) => (
                        <SelectItem key={row.id} value={row.id}>
                          {row.label}
                        </SelectItem>
                      ))}
                      {c.endType !== undefined && !endTypes.row(c.endType) ? <SelectItem value={c.endType}>{c.endType} (no add-on here declares it)</SelectItem> : null}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            )}
          </Item>
        ))}
      </ItemGroup>
      {draft.definition.connectors.length === 0 && <p className="text-xs text-muted-foreground">No connections yet. Ducts, pipes and power route to these.</p>}
      <Separator />
      <FieldGroup className="grid grid-cols-2 gap-2">
        <Field>
          <FieldLabel htmlFor="pe-c-domain">Kind</FieldLabel>
          <Select value={domain} onValueChange={v => { setDomain(v as typeof domain); setSystem(v === 'pipe' ? 'domestic_cold_water' : 'supply_air') }}>
            <SelectTrigger id="pe-c-domain" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="duct">Duct</SelectItem>
                <SelectItem value="pipe">Pipe</SelectItem>
                <SelectItem value="electrical">Power</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="pe-c-face">On face</FieldLabel>
          <Select value={face} onValueChange={(v) => setFace(v as Face)}>
            <SelectTrigger id="pe-c-face" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {(['top', 'bottom', 'front', 'back', 'left', 'right'] as const).map((f) => (
                  <SelectItem key={f} value={f}>
                    {f[0]?.toUpperCase()}{f.slice(1)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        {domain !== 'electrical' && (
          <Field className="col-span-2">
            <FieldLabel htmlFor="pe-c-system">System</FieldLabel>
            <Select value={system} onValueChange={(v) => setSystem(v as SystemKind)}>
              <SelectTrigger id="pe-c-system" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {routeServiceChoices(domain).map(({ kind, label }) => (
                    <SelectItem key={kind} value={kind}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
        )}
      </FieldGroup>
      <Button size="sm" disabled={!canEdit} onClick={add} data-testid="pe-add-connector">
        <Cable data-icon="inline-start" />
        Add connector
      </Button>
    </FieldGroup>
  )
}

function TestPanel({ unit, draft, engineReady, onShow }: { unit: 'in' | 'mm'; draft: Draft; engineReady: boolean; onShow: (name: string) => void }) {
  const results = useMemo(
    () =>
      (draft.definition.model?.types ?? []).map((row) => {
        const def = { ...draft.definition, typeName: row.name, typeValues: { ...draft.definition.typeValues, ...row.values } }
        const r = def.model ? resolvePartModel(def.model, (d) => resolveDim(def, {}, d)) : null
        let triangles = 0
        let problem = r?.issues[0]?.message ?? null
        if (!problem && engineReady && def.model && def.model.features.length > 0) {
          try {
            triangles = partMesh(def).triangleCount
          } catch (err) {
            console.error('[part-editor] size failed to build', row.name, err)
            problem = err instanceof Error ? err.message : String(err)
          }
        }
        const extent = [0, 1, 2].map((k) => {
          const lo = Math.min(...(r?.featureBounds.map((b) => b.min[k] ?? 0) ?? []))
          const hi = Math.max(...(r?.featureBounds.map((b) => b.max[k] ?? 0) ?? []))
          return Number.isFinite(lo) && Number.isFinite(hi) ? Math.round(((hi - lo) / (unit === 'in' ? MM_PER_IN : 1)) * 10) / 10 : null
        })
        const size = extent.every((e) => e !== null) ? extent.join(' × ') : '–'
        return { name: row.name, problem, triangles, size }
      }),
    [draft.definition, engineReady, unit],
  )
  return (
    <FieldGroup className="gap-3">
      <span className="text-sm font-medium">Test sizes</span>
      <ItemGroup className="gap-1">
        {results.map((r) => (
          <Item key={r.name} size="sm" variant={r.name === draft.typeName ? 'outline' : 'default'} asChild>
            <Button variant="ghost" className="h-auto justify-start text-left whitespace-normal" onClick={() => onShow(r.name)} data-testid={`pe-test-${r.name}`}>
              <ItemContent>
                <ItemTitle className="text-xs">
                  <FlaskConical data-icon="inline-start" />
                  {r.name}
                </ItemTitle>
                <ItemDescription className={r.problem ? 'text-xs text-danger-600' : 'text-xs'}>{r.problem ?? `Builds · ${r.size} ${unit} · ${r.triangles} triangles`}</ItemDescription>
              </ItemContent>
            </Button>
          </Item>
        ))}
      </ItemGroup>
    </FieldGroup>
  )
}
