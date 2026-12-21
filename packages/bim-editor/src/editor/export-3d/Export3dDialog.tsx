'use client'

import { useEffect, useMemo, useRef, useState, type Ref } from 'react'
import { Box, Download } from 'lucide-react'
import { toast } from 'sonner'
import {
  allUnderlays,
  asElementId,
  elementsOfKind,
  sheetsByNumber,
  type ModelState,
} from '@permitzip/bim-kernel'
import {
  exportTo,
  type ExportArtifactRow,
  type ExportScope,
  type MeshArtifactManifest,
  type MeshExclusion,
  type MeshIdSample,
} from '@permitzip/bim-kernel/formats'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Label } from '../../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Spinner } from '../../ui/spinner'
import { initPartGeometry } from '../../contracts/bim/part-geometry'

type Export3dFormat = 'glb' | 'obj' | 'stl' | 'dwg' | 'dxf'
type Export3dDetail = 'fine' | 'medium' | 'coarse'
type Export3dUnit = 'm' | 'mm' | 'in' | 'ft'
type Export3dUpAxis = 'y' | 'z'
type CadVersion = 'AC1015' | 'AC1018' | 'AC1024' | 'AC1032'
type CadMode = '3d' | '2d'
type ScopeChoice = 'selected' | 'model' | `level:${string}` | `view:${string}` | `sheet:${string}`

const isCadFormat = (f: Export3dFormat): f is 'dwg' | 'dxf' => f === 'dwg' || f === 'dxf'

interface ReferenceExclusions {
  readonly ifcLinks: readonly string[]
  readonly drawingUnderlays: readonly string[]
}

interface ExportContext {
  readonly model: ModelState
  readonly key: string
}

type ExportReview =
  | { readonly state: 'preparing'; readonly context: ExportContext }
  | { readonly state: 'outdated'; readonly context: ExportContext }
  | { readonly state: 'failed'; readonly context: ExportContext; readonly message: string }
  | { readonly state: 'review'; readonly context: ExportContext; readonly row: ExportArtifactRow; readonly manifest: MeshArtifactManifest | null;
      readonly scopeName: string; readonly blob: Blob | null; readonly references: ReferenceExclusions }
  | { readonly state: 'downloaded'; readonly context: ExportContext; readonly fileName: string }

const sameContext = (a: ExportContext, b: ExportContext) => a.model === b.model && a.key === b.key
const NO_GEOMETRY = 'No 3D geometry matched the selected scope. Select a placed part, wall, slab, or duct/pipe run, or export the entire model.'
const EXCLUSION_LABELS: Record<MeshExclusion, string> = {
  missing: 'Not found in this model',
  planned: 'Planned, not placed',
  'no-geometry': 'No 3D geometry',
  'no-provider': 'No geometry provider',
  'non-physical': 'Not a physical object',
  'void-only': 'Void only',
}
const SOURCE_FRAMES: Record<MeshArtifactManifest['sourceFrame'], string> = {
  model: 'Model coordinates',
  'part-type-local': 'Part type local coordinates',
  mixed: 'Model and part type local coordinates',
  empty: 'No written geometry',
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function safeStem(raw: string): string {
  return (
    raw
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9._ -]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/^[.-]+/, '')
      .slice(0, 64) || 'mutinybim-export'
  )
}

function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  try {
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
  } finally {
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
}

function MeshIds({ sample }: { readonly sample: MeshIdSample }) {
  return <>
    {sample.ids.length > 0 && <span className="block break-all text-muted-foreground">{sample.ids.join(', ')}</span>}
    {sample.ids.length < sample.count && <span className="block text-muted-foreground">Showing {sample.ids.length} of {sample.count.toLocaleString()} IDs.</span>}
  </>
}

function ArtifactReview({ row, manifest, scopeName, references, sectionRef }: Pick<Extract<ExportReview, { state: 'review' }>, 'row' | 'manifest' | 'scopeName' | 'references'> & {
  readonly sectionRef: Ref<HTMLElement>
}) {
  if (!manifest) {
    const entities = row.counts.entities ?? 0
    const layers = row.counts.layers ?? 0
    return <section ref={sectionRef} aria-label="Prepared CAD export" className="flex min-w-0 flex-col gap-2 rounded-md border border-border px-3 py-2 text-sm">
      <h3 className="font-medium">Review prepared CAD file</h3>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{row.fileName}</Badge>
        <span>{formatBytes(row.byteLength)} · {entities.toLocaleString()} entities · {layers.toLocaleString()} layers</span>
      </div>
      <dl className="grid gap-1">
        <div><dt className="inline font-medium">Scope </dt><dd className="inline">{scopeName} · saved model revision {row.revision}</dd></div>
        <div><dt className="inline font-medium">Saved model ID </dt><dd className="inline break-all">{row.modelId}</dd></div>
        <div><dt className="inline font-medium">Format </dt><dd className="inline">{row.target.toUpperCase()} ({row.mediaType})</dd></div>
      </dl>
      {row.warnings.length > 0 && <div>
        <strong>Writer notes ({row.warnings.length.toLocaleString()})</strong>
        <ul>{row.warnings.slice(0, 3).map((text, i) => <li key={i} className="break-words text-muted-foreground">{text}</li>)}</ul>
        {row.warnings.length > 3 && <p className="text-muted-foreground">Showing the first 3 notes.</p>}
      </div>}
      <p className="break-all text-xs text-muted-foreground">File digest {row.digest}</p>
    </section>
  }
  const origin = manifest.originMm
  const originLabel = origin ? `${manifest.centered ? 'Recentered' : 'Preserved'}. Export origin in source coordinates: (${origin.join(', ')}) mm.` : 'No origin was written.'
  return <section ref={sectionRef} aria-label="Prepared 3D export" className="flex min-w-0 flex-col gap-2 rounded-md border border-border px-3 py-2 text-sm">
    <h3 className="font-medium">Review prepared file</h3>
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="secondary">{row.fileName}</Badge>
      <span>{formatBytes(row.byteLength)} · {(row.counts.triangles ?? 0).toLocaleString()} triangles</span>
    </div>
    <dl className="grid gap-1">
      <div><dt className="inline font-medium">Scope </dt><dd className="inline">{scopeName} · saved model revision {row.revision}</dd></div>
      <div><dt className="inline font-medium">Saved model ID </dt><dd className="inline break-all">{row.modelId}</dd></div>
      <div><dt className="inline font-medium">Coordinates </dt><dd className="inline">{manifest.unit}, {manifest.upAxis.toUpperCase()}-up, right handed · {SOURCE_FRAMES[manifest.sourceFrame]}. {originLabel}
        {row.target === 'stl' ? ' STL does not store a unit label.' : ''}</dd></div>
      <div><dt className="inline font-medium">Geometry detail </dt><dd className="inline">{manifest.detail}</dd></div>
    </dl>
    <div>
      <strong>Included {manifest.included.count.toLocaleString()} {manifest.included.count === 1 ? 'object' : 'objects'}</strong>
      <MeshIds sample={manifest.included} />
    </div>
    {manifest.excluded.length > 0 ? <div>
      <strong>Not written in this scope</strong>
      <ul className="grid gap-1">
        {manifest.excluded.map((sample) => <li key={sample.reason}>
          {EXCLUSION_LABELS[sample.reason]} ({sample.count.toLocaleString()})
          <MeshIds sample={sample} />
        </li>)}
      </ul>
    </div> : <p>No exclusions reported in this scope.</p>}
    <div>
      <strong>References outside this native export</strong>
      <p>Linked IFC models and drawing underlays are not geometry from the saved model.</p>
      <ul className="grid gap-1">
        <li>Linked IFC references not written: {references.ifcLinks.length.toLocaleString()}</li>
        <li>Drawing underlays not written: {references.drawingUnderlays.length.toLocaleString()}</li>
      </ul>
    </div>
    {row.warnings.length > 0 && <div>
      <strong>Writer notes ({row.warnings.length.toLocaleString()})</strong>
      <ul>{row.warnings.slice(0, 3).map((text, i) => <li key={i} className="break-words text-muted-foreground">{text}</li>)}</ul>
      {row.warnings.length > 3 && <p className="text-muted-foreground">Showing the first 3 notes.</p>}
    </div>}
    <p className="break-all text-xs text-muted-foreground">File digest {row.digest}</p>
  </section>
}

export function Export3dDialog({
  model,
  isCurrentSavedModel,
  referenceIds = [],
  projectName,
  selectedIds = [],
  onClose,
}: {
  readonly model: ModelState
  readonly isCurrentSavedModel: () => boolean
  readonly referenceIds?: readonly string[]
  readonly projectName?: string
  readonly selectedIds?: readonly string[]
  readonly onClose: () => void
}) {
  const references = useMemo<ReferenceExclusions>(() => ({
    ifcLinks: [...new Set(referenceIds)].sort(),
    drawingUnderlays: allUnderlays(model.elements).filter((underlay) => !('deleted' in underlay && underlay.deleted)).map((underlay) => underlay.id).sort(),
  }), [model.elements, referenceIds])
  const levels = useMemo(
    () =>
      elementsOfKind(model.elements, 'level')
        .filter((l) => !('deleted' in l && l.deleted))
        .sort((a, b) => a.elevationMm - b.elevationMm),
    [model.elements],
  )
  const views = useMemo(
    () =>
      elementsOfKind(model.elements, 'view')
        .filter((v) => !('deleted' in v && v.deleted))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [model.elements],
  )
  const sheets = useMemo(
    () =>
      sheetsByNumber(elementsOfKind(model.elements, 'sheet').filter((s) => !('deleted' in s && s.deleted))),
    [model.elements],
  )
  const hasSelection = selectedIds.length > 0
  const [format, setFormat] = useState<Export3dFormat>('glb')
  const [scopeChoice, setScopeChoice] = useState<ScopeChoice>(hasSelection ? 'selected' : 'model')
  const [detail, setDetail] = useState<Export3dDetail>('fine')
  const [unit, setUnit] = useState<Export3dUnit>('in')
  const [upAxis, setUpAxis] = useState<Export3dUpAxis>('y')
  const [cadVersion, setCadVersion] = useState<CadVersion>('AC1018')
  const [cadMode, setCadMode] = useState<CadMode>('3d')
  const [centerAtOrigin, setCenterAtOrigin] = useState<boolean>(hasSelection && selectedIds.length === 1)
  const [result, setResult] = useState<ExportReview | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const inputKey = JSON.stringify([model.modelId, model.revision, projectName, selectedIds, scopeChoice, format, detail, unit, upAxis, cadVersion, cadMode, centerAtOrigin, references])
  const context: ExportContext = { model, key: inputKey }
  const latest = useRef(context)
  latest.current = context
  const active = useRef<ExportContext | null>(null)
  const downloadable = useRef<Extract<ExportReview, { state: 'review' }> | null>(null)
  const reviewSection = useRef<HTMLElement | null>(null)
  const current = result && sameContext(result.context, context) ? result : null
  const preparing = current?.state === 'preparing'
  const ready = current?.state === 'review' && current.blob !== null
  const scopeProblem = scopeChoice === 'selected' && !hasSelection ? 'The selection is now empty. Pick another export scope.' :
    scopeChoice.startsWith('level:') && !levels.some((level) => `level:${level.id}` === scopeChoice) ? 'That level is no longer available. Pick another export scope.' :
    scopeChoice.startsWith('view:') && (!isCadFormat(format) || !views.some((v) => `view:${v.id}` === scopeChoice)) ? 'Pick DWG or DXF format (or another scope) to export a 2D view.' :
    scopeChoice.startsWith('sheet:') && (!isCadFormat(format) || !sheets.some((s) => `sheet:${s.id}` === scopeChoice)) ? 'Pick DWG or DXF format (or another scope) to export a paper-space sheet.' : null
  useEffect(() => {
    const now = { model, key: inputKey }
    if (active.current && !sameContext(active.current, now)) active.current = null
    if (downloadable.current && !sameContext(downloadable.current.context, now)) downloadable.current = null
    setResult((old) => {
      if (!old || sameContext(old.context, now)) return old
      return old.state === 'review' || old.state === 'preparing' || old.state === 'outdated' ? { state: 'outdated', context: now } : null
    })
    setDownloadError(null)
  }, [model, inputKey])
  useEffect(() => () => { active.current = null; downloadable.current = null }, [])
  useEffect(() => {
    if (current?.state === 'review') reviewSection.current?.scrollIntoView?.({ block: 'nearest' })
  }, [current])

  const resetReview = () => {
    active.current = null
    downloadable.current = null
    setResult(null)
    setDownloadError(null)
  }
  const handleScopeChange = (next: ScopeChoice) => {
    resetReview()
    setScopeChoice(next)
    setCenterAtOrigin(next === 'selected' && selectedIds.length === 1)
  }

  const prepare = async () => {
    if (active.current || scopeProblem) return
    if (!isCurrentSavedModel()) {
      setResult({ state: 'outdated', context })
      return
    }
    const request = context
    active.current = request
    downloadable.current = null
    const isCurrent = () => active.current === request && sameContext(latest.current, request)
    const stillSaved = () => {
      if (isCurrentSavedModel()) return true
      if (isCurrent()) setResult({ state: 'outdated', context: request })
      return false
    }
    setResult({ state: 'preparing', context: request })
    setDownloadError(null)
    try {
      let scope: ExportScope
      let scopeName: string
      let stem = safeStem(projectName || model.modelId || 'building-model')
      if (scopeChoice === 'selected') {
        scope = { kind: 'elements', ids: selectedIds.map((id) => asElementId(id)) }
        scopeName = `Selected elements (${scope.ids.length.toLocaleString()})`
        if (selectedIds.length === 1) {
          const el = model.elements[selectedIds[0]!]
          if (el && el.kind === 'part' && el.mark.trim()) stem = safeStem(el.mark)
          else if (el && el.kind === 'part_type' && el.definition.typeName.trim()) stem = safeStem(el.definition.typeName)
          else stem = safeStem(selectedIds[0]!)
        } else {
          stem = `${stem}-${selectedIds.length}-selected`
        }
      } else if (scopeChoice.startsWith('level:')) {
        const levelId = scopeChoice.slice('level:'.length)
        const level = levels.find((l) => l.id === levelId)
        scope = { kind: 'level', levelId: asElementId(levelId) }
        scopeName = `Level: ${level?.name ?? levelId} (${levelId})`
        stem = `${stem}-${safeStem(level?.name ?? levelId)}`
      } else if (scopeChoice.startsWith('view:')) {
        const viewId = scopeChoice.slice('view:'.length)
        const view = views.find((v) => v.id === viewId)
        scope = { kind: 'view', viewId: asElementId(viewId) }
        scopeName = `2D View: ${view?.name ?? viewId}`
        stem = `${stem}-${safeStem(view?.name ?? viewId)}`
      } else if (scopeChoice.startsWith('sheet:')) {
        const sheetId = scopeChoice.slice('sheet:'.length)
        const sheet = sheets.find((s) => s.id === sheetId)
        scope = { kind: 'sheet', sheetId: asElementId(sheetId) }
        scopeName = `Sheet: ${sheet ? `${sheet.number} ${sheet.title}` : sheetId}`
        stem = `${stem}-${safeStem(sheet?.number ?? sheetId)}`
      } else {
        scope = { kind: 'model' }
        scopeName = 'Entire model'
      }
      if (isCadFormat(format)) {
        await import('@permitzip/bim-cad')
      }
      await initPartGeometry()
      if (!isCurrent() || !stillSaved()) return
      const fileName = `${stem}.${format}`
      const { bytes, row } = exportTo(format, {
        model,
        project: { id: model.modelId || 'model', name: projectName || model.modelId || 'Building Model' },
        timeStamp: new Date().toISOString(),
        scope,
        fileName,
        options: {
          detail,
          centerAtOrigin,
          ...(format !== 'glb' ? { unit } : {}),
          ...(format === 'obj' ? { upAxis } : {}),
          ...(isCadFormat(format) ? { version: cadVersion, mode: cadMode } : {}),
        },
      })
      if (row.modelId !== model.modelId || row.revision !== model.revision || row.target !== format ||
          JSON.stringify(row.scope) !== JSON.stringify(scope) || row.byteLength !== bytes.byteLength) {
        throw new Error('The prepared file did not match the saved model and selected scope. No file was downloaded.')
      }
      const manifest = row.meshManifest ?? null
      if (!isCadFormat(format) && !manifest) throw new Error('The writer did not return review evidence. No file was downloaded.')
      // Blob snapshots the bytes now. Confirmation only sends this one cached file, never runs the writer again.
      const hasContent = isCadFormat(format)
        ? bytes.byteLength > 0 && (row.counts.entities ?? 0) > 0
        : (manifest?.included.count ?? 0) > 0 && (row.counts.triangles ?? 0) > 0
      const blob = hasContent ? new Blob([new Uint8Array(bytes)], { type: row.mediaType }) : null
      if (isCurrent() && stillSaved()) {
        const review = { state: 'review', context: request, row, manifest, scopeName, references, blob } as const
        downloadable.current = blob ? review : null
        setResult(review)
      }
    } catch (err) {
      if (isCurrent()) {
        console.error('[Export3dDialog] 3D export failed', err)
        const message = err instanceof Error ? err.message : '3D export failed.'
        setResult({ state: 'failed', context: request, message })
        toast.error(message)
      }
    } finally {
      if (active.current === request) active.current = null
    }
  }

  const downloadPrepared = () => {
    if (current?.state !== 'review' || !current.blob || downloadable.current !== current || !sameContext(latest.current, current.context)) return
    downloadable.current = null
    if (!isCurrentSavedModel()) {
      setResult({ state: 'outdated', context })
      return
    }
    try {
      triggerDownload(current.blob, current.row.fileName)
      setResult({ state: 'downloaded', context: current.context, fileName: current.row.fileName })
      toast.success(`Download started for ${current.row.fileName} (${formatBytes(current.row.byteLength)}).`)
    } catch (err) {
      if (sameContext(latest.current, current.context)) downloadable.current = current
      setDownloadError(err instanceof Error ? err.message : 'The download failed. Try the prepared file again.')
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
        <DialogContent className="max-h-[85vh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Box className="size-4 text-muted-foreground" />
            Export 3D Model / AutoCAD DWG
          </DialogTitle>
          <DialogDescription>
            Export from saved revision {model.revision}. Working edits and previews are not included. Choose the model, a level, selected objects, or a 2D view/sheet.
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 min-w-0 grid-cols-1 gap-4 overflow-y-auto py-2">
          <div className="grid gap-2">
            <Label htmlFor="export-3d-format">Format</Label>
            <Select value={format} onValueChange={(v) => { resetReview(); const next = v as Export3dFormat; setFormat(next); if (!isCadFormat(next) && (scopeChoice.startsWith('view:') || scopeChoice.startsWith('sheet:'))) setScopeChoice('model') }}>
              <SelectTrigger id="export-3d-format" className="w-full min-w-0" data-testid="export-3d-format">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="dwg">DWG — AutoCAD Binary Drawing (3D model, 2D plan/section, or sheet)</SelectItem>
                <SelectItem value="dxf">DXF — AutoCAD Drawing Exchange (universal CAD interoperability)</SelectItem>
                <SelectItem value="glb">GLB — glTF 2.0 Binary (SketchUp, Blender, Rhino, PBR materials)</SelectItem>
                <SelectItem value="obj">OBJ — Wavefront OBJ (SketchUp, Rhino, custom units)</SelectItem>
                <SelectItem value="stl">STL — Binary STL (3D printing, mesh CAD)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="export-3d-scope">What to export</Label>
            <Select value={scopeChoice} onValueChange={(v) => handleScopeChange(v as ScopeChoice)}>
              <SelectTrigger id="export-3d-scope" data-testid="export-3d-scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(hasSelection || scopeChoice === 'selected') && (
                  <SelectItem value="selected">
                    Selected elements ({selectedIds.length})
                  </SelectItem>
                )}
                <SelectItem value="model">Entire model</SelectItem>
                {levels.map((l) => (
                  <SelectItem key={l.id} value={`level:${l.id}`}>
                    Level: {l.name}
                  </SelectItem>
                ))}
                {isCadFormat(format) && views.map((v) => (
                  <SelectItem key={v.id} value={`view:${v.id}`}>
                    2D View: {v.name}
                  </SelectItem>
                ))}
                {isCadFormat(format) && sheets.map((s) => (
                  <SelectItem key={s.id} value={`sheet:${s.id}`}>
                    Sheet: {s.number} — {s.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {isCadFormat(format) && (
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="export-cad-version">AutoCAD release</Label>
                <Select value={cadVersion} onValueChange={(v) => { resetReview(); setCadVersion(v as CadVersion) }}>
                  <SelectTrigger id="export-cad-version" data-testid="export-cad-version">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="AC1018">AutoCAD 2004 (AC1018 · broadest compatibility)</SelectItem>
                    <SelectItem value="AC1032">AutoCAD 2018 (AC1032)</SelectItem>
                    <SelectItem value="AC1015">AutoCAD 2000 (AC1015)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {!scopeChoice.startsWith('view:') && !scopeChoice.startsWith('sheet:') && (
                <div className="grid gap-2">
                  <Label htmlFor="export-cad-mode">CAD geometry</Label>
                  <Select value={cadMode} onValueChange={(v) => { resetReview(); setCadMode(v as CadMode) }}>
                    <SelectTrigger id="export-cad-mode" data-testid="export-cad-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="3d">3D geometry (AIA discipline layers)</SelectItem>
                      <SelectItem value="2d">2D flat XY projection</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="export-3d-detail">Geometry detail</Label>
              <Select value={detail} onValueChange={(v) => { resetReview(); setDetail(v as Export3dDetail) }}>
                <SelectTrigger id="export-3d-detail" data-testid="export-3d-detail">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="fine">Fine (highest detail)</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="coarse">Coarse (lightweight)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {format === 'glb' ? (
              <div className="grid gap-2">
                <Label>Scale &amp; Axis</Label>
                <div className="flex h-9 items-center rounded-md border border-input px-3 text-xs text-muted-foreground">
                  Metres, Y-up (glTF 2.0 standard)
                </div>
              </div>
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="export-3d-unit">Unit</Label>
                <Select value={unit} onValueChange={(v) => { resetReview(); setUnit(v as Export3dUnit) }}>
                  <SelectTrigger id="export-3d-unit" data-testid="export-3d-unit">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="in">Inches (in)</SelectItem>
                    <SelectItem value="ft">Feet (ft)</SelectItem>
                    <SelectItem value="mm">Millimetres (mm)</SelectItem>
                    <SelectItem value="m">Metres (m)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {format === 'obj' && (
            <div className="grid gap-2">
              <Label htmlFor="export-3d-up">Up axis</Label>
              <Select value={upAxis} onValueChange={(v) => { resetReview(); setUpAxis(v as Export3dUpAxis) }}>
                <SelectTrigger id="export-3d-up">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="y">Y-up (SketchUp, Blender, standard OBJ)</SelectItem>
                  <SelectItem value="z">Z-up (AutoCAD / Rhino CAD coordinates)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="flex items-start gap-2.5 pt-1">
            <Checkbox
              id="export-3d-center"
              checked={centerAtOrigin}
              onCheckedChange={(checked) => { resetReview(); setCenterAtOrigin(checked === true) }}
            />
            <div className="grid gap-0.5 leading-snug">
              <Label htmlFor="export-3d-center" className="cursor-pointer font-normal">
                Center at origin (0, 0, 0) resting on the ground plane
              </Label>
              <p className="text-xs text-muted-foreground">
                Recommended when importing a single piece of equipment into SketchUp or another model. Turn off to preserve building coordinates.
              </p>
            </div>
          </div>

          {(scopeProblem || downloadError || current?.state === 'failed' || (current?.state === 'review' && current.blob === null)) && (
            <Alert variant="destructive">
              <AlertTitle>Export failed</AlertTitle>
              <AlertDescription>{scopeProblem ?? downloadError ?? (current?.state === 'failed' ? current.message : NO_GEOMETRY)}</AlertDescription>
            </Alert>
          )}

          {current?.state === 'review' && <ArtifactReview row={current.row} manifest={current.manifest} scopeName={current.scopeName} references={current.references} sectionRef={reviewSection} />}
          {current?.state === 'outdated' && <p role="status" className="text-sm">The model or selection changed. Prepare another export preview.</p>}
          {current?.state === 'downloaded' && <p role="status" className="text-sm">Download started for {current.fileName}.</p>}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          {ready ? <Button type="button" onClick={downloadPrepared} data-testid="export-3d-download">
            <Download className="mr-2 size-4" />Confirm and download {format.toUpperCase()}
          </Button> : <Button type="button" onClick={() => void prepare()} disabled={preparing || Boolean(scopeProblem)} data-testid="export-3d-prepare">
            {preparing ? (
              <>
                <Spinner className="mr-2 size-4" aria-hidden="true" />
                Preparing file…
              </>
            ) : 'Prepare export preview'}
          </Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
