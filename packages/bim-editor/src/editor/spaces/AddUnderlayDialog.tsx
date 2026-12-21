'use client'

import { FileDropzone, NativeSelect } from '@permitzip/bim-ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileImage, FileText, FileX, Layers, Upload } from 'lucide-react'
import {
  elementsOfKind,
  payloadDigest,
  type CadUnit,
  type Command,
  type ElementId,
  type ModelState,
  type UnderlayColorMode,
  type UnderlayDisplayMode,
  type UnderlayPlacement,
  type UnderlayVectorData,
} from '@permitzip/bim-kernel'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../../ui/empty'
import { Field, FieldDescription, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '../../ui/item'
import { Label } from '../../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Skeleton } from '../../ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs'
import type { UnderlayCandidate } from '../../contracts/bim/underlays/formats'
import { newElementId } from '../placement'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { underlayPageInfoFrom, useUnderlayCandidatesFrom } from './use-underlays'

interface Props {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly projectId: string
  /** Optional full model state so the user can pick any level, reference plane, or section/elevation view plane. */
  readonly model?: ModelState | null
  /** The level it goes on by default (the plan the person is on). */
  readonly levelId: ElementId | null
  readonly levelName: string | null
  readonly submit: (command: Command, undoLabel: string) => string | null
  /** Placed: open calibration for it next (for uncalibrated raster/workspace drawings). */
  readonly onPlaced: (underlayId: ElementId) => void
}

type HostChoice = `level:${string}` | `ref:${string}` | `view:${string}`

interface ParsedLocalCad {
  readonly storedId?: string
  readonly fileName: string
  readonly format: 'dwg' | 'dxf' | 'pdf'
  readonly sourceFileDigest: string
  readonly page?: number
  readonly pageCount?: number
  readonly vectors: UnderlayVectorData
  readonly warnings: readonly string[]
}

const PAPER_SCALES = [
  `1/8" = 1'-0"`,
  `1/4" = 1'-0"`,
  `3/16" = 1'-0"`,
  `3/32" = 1'-0"`,
  `1/2" = 1'-0"`,
  `1" = 1'-0"`,
  '1:100',
  '1:50',
  '1:200',
] as const

/**
 * Link CAD (`.dwg` / `.dxf`), scaled vector PDF, or workspace PDF/image underlays
 * onto a Level, vertical Reference Plane, or Section/Elevation View Plane.
 */
export function AddUnderlayDialog({ open, onOpenChange, projectId, model, levelId, levelName, submit, onPlaced }: Props) {
  const { underlays, drawingFiles } = useEditorHost().data
  const { files } = useUnderlayCandidatesFrom(underlays, projectId, open)
  const [tab, setTab] = useState<'local' | 'workspace'>(() => (underlays ? 'workspace' : 'local'))

  // Workspace tab state
  const [picked, setPicked] = useState<UnderlayCandidate | null>(null)
  const [page, setPage] = useState('1')
  const [pageCount, setPageCount] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Local CAD / Vector PDF tab state
  const [localParsed, setLocalParsed] = useState<ParsedLocalCad | null>(null)
  const [localBusy, setLocalBusy] = useState(false)
  const [reload, setReload] = useState<{ id: ElementId; digest: string } | null>(null)
  const links = useMemo(() => model && localParsed?.storedId
    ? elementsOfKind(model.elements, 'drawing_underlay').filter(u =>
      u.vectors && u.source.sourceFileDigest && !u.source.sourceDigest &&
      u.source.format === localParsed.format && u.source.page === localParsed.page)
    : [], [model, localParsed])
  const reading = useRef(0)
  const [pdfPage, setPdfPage] = useState('1')
  const [cadUnit, setCadUnit] = useState<CadUnit>('in')
  const [paperScale, setPaperScale] = useState<string>(`1/8" = 1'-0"`)
  const [displayMode, setDisplayMode] = useState<UnderlayDisplayMode>('background')
  const [colorMode, setColorMode] = useState<UnderlayColorMode>('halftone')
  const [hostChoice, setHostChoice] = useState<HostChoice | ''>('')
  const [viewOnlyId, setViewOnlyId] = useState<string>('__all__')

  const levels = useMemo(
    () =>
      model
        ? elementsOfKind(model.elements, 'level')
            .slice()
            .sort((a, b) => a.elevationMm - b.elevationMm)
        : [],
    [model],
  )
  const refPlanes = useMemo(
    () => (model ? elementsOfKind(model.elements, 'reference_plane') : []),
    [model],
  )
  const sectionViews = useMemo(
    () =>
      model
        ? elementsOfKind(model.elements, 'view').filter(
            (v) => v.viewType === 'section' || v.viewType === 'elevation',
          )
        : [],
    [model],
  )
  const allViews = useMemo(
    () => (model ? elementsOfKind(model.elements, 'view') : []),
    [model],
  )

  // The defaults apply once per opening. `levels` changes identity on every model save, so
  // re-applying them on each change would snap the person's chosen tab back.
  const defaultsApplied = useRef(false)
  useEffect(() => {
    if (!open) {
      reading.current++
      defaultsApplied.current = false
      setPicked(null)
      setPage('1')
      setPageCount(null)
      setError(null)
      setLocalParsed(null)
      setReload(null)
      setLocalBusy(false)
      setPdfPage('1')
      setViewOnlyId('__all__')
      return
    }
    const defaultHost: HostChoice | '' = levelId
      ? `level:${levelId}`
      : levels[0]
        ? `level:${levels[0].id}`
        : ''
    if (!defaultsApplied.current) {
      defaultsApplied.current = true
      setTab(underlays ? 'workspace' : 'local')
      setHostChoice(defaultHost)
    } else {
      // A chosen host stays while it is still offered (a level, ref plane or section deleted
      // meanwhile falls back to the default); an empty one takes the default as levels arrive.
      const offered = new Set<string>([
        ...levels.map((l) => `level:${l.id}`),
        ...refPlanes.map((r) => `ref:${r.id}`),
        ...sectionViews.map((v) => `view:${v.id}`),
      ])
      setHostChoice((current) => (current && offered.has(current) ? current : defaultHost))
    }
  }, [open, levelId, levels, refPlanes, sectionViews, underlays])

  useEffect(() => {
    if (!picked || picked.format !== 'pdf') {
      setPageCount(picked ? 1 : null)
      return
    }
    let live = true
    setPageCount(null)
    underlayPageInfoFrom(underlays, projectId, picked.fileId, 1)
      .then((info) => live && setPageCount(info.pageCount))
      .catch((err: unknown) => {
        console.error('[AddUnderlayDialog] reading the PDF failed', { fileId: picked.fileId, err })
        if (live) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      live = false
    }
  }, [underlays, projectId, picked])

  const [drawings, setDrawings] = useState<readonly { id: string; name: string }[]>([])
  useEffect(() => {
    setDrawings([])
    if (!open || !drawingFiles) return
    const abort = new AbortController()
    void drawingFiles.list(projectId, abort.signal).then(rows => {
      if (!abort.signal.aborted) setDrawings(rows)
    }).catch(() => { if (!abort.signal.aborted) setError('Model drawings are unavailable. You can still choose a local file.') })
    return () => abort.abort()
  }, [drawingFiles, open, projectId])

  const handleLocalFile = async (file: File | { id: string; name: string } | undefined) => {
    if (!file) return
    setError(null)
    const ticket = ++reading.current
    setReload(null)
    setLocalBusy(true)
    try {
      const storedId = 'id' in file ? file.id : undefined
      const source = 'id' in file ? await drawingFiles?.read(projectId, file.id) : file
      if (ticket !== reading.current) return
      if (!source) throw new Error('The drawing is no longer available.')
      const bytes = new Uint8Array(await source.arrayBuffer())
      // Hash before opening the vectors. The digest identifies the actual file,
      // even when two revisions produce identical supported linework.
      const sourceFileDigest = payloadDigest(bytes)
      const lower = file.name.toLowerCase()
      const cad = await import('@permitzip/bim-cad')
      if (ticket !== reading.current) return
      if (lower.endsWith('.dwg') || lower.endsWith('.dxf')) {
        const parsed = cad.parseCadFile(bytes, { fileName: file.name })
        setLocalParsed({
          fileName: file.name,
          storedId,
          format: parsed.format,
          sourceFileDigest,
          vectors: parsed.vectors,
          warnings: parsed.warnings,
        })
        setCadUnit(parsed.cadUnit ?? 'in')
      } else if (lower.endsWith('.pdf')) {
        const wantedPage = Number(pdfPage)
        if (!Number.isInteger(wantedPage) || wantedPage < 1) throw new Error('Enter a positive page number.')
        // A drawing may be the first PDF opened in this editor session.
        const [{ PDF_WORKER_SRC }, pdfjs] = await Promise.all([import('../../assets/pdf-worker'), import('pdfjs-dist')])
        pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC
        const parsed = await cad.parseVectorPdf(bytes, { page: wantedPage })
        if (ticket !== reading.current) return
        if (parsed.page !== wantedPage) throw new Error(`Choose a page from 1 to ${parsed.pageCount}.`)
        setLocalParsed({
          fileName: file.name,
          storedId,
          format: 'pdf',
          sourceFileDigest,
          page: parsed.page,
          pageCount: parsed.pageCount,
          vectors: parsed.vectors,
          warnings: parsed.warnings,
        })
      } else {
        throw new Error('Pick a .dwg, .dxf, or vector .pdf file.')
      }
    } catch (err) {
      if (ticket !== reading.current) return
      console.error('[AddUnderlayDialog] parsing CAD/PDF file failed', err)
      setLocalParsed(null)
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (ticket === reading.current) setLocalBusy(false)
    }
  }

  const placeLocalCad = () => {
    if (!localParsed) return
    if (reload && localParsed.storedId) {
      const { storedId, sourceFileDigest, format, fileName, page, vectors } = localParsed
      const refused = submit({
        type: 'edit_underlay', underlayId: reload.id,
        replacement: {
          provider: 'model.files', ref: storedId, sourceFileDigest, format, name: fileName,
          expectedDigest: reload.digest, ...(page ? { page } : {}),
        },
        vectors: format === 'pdf' ? vectors : { ...vectors, cadUnit },
      }, `Reload drawing from ${fileName}`)
      if (refused) setError(refused)
      else onOpenChange(false)
      return
    }
    const fallbackLevel = levelId ?? levels[0]?.id ?? null
    if (!fallbackLevel) {
      setError('Create a level first before linking a CAD or PDF drawing.')
      return
    }
    let targetLevelId: ElementId = fallbackLevel
    let placement: UnderlayPlacement = { kind: 'level', levelId: fallbackLevel }
    if (hostChoice.startsWith('level:')) {
      targetLevelId = hostChoice.slice('level:'.length) as ElementId
      placement = { kind: 'level', levelId: targetLevelId }
    } else if (hostChoice.startsWith('ref:')) {
      const refId = hostChoice.slice('ref:'.length) as ElementId
      const rp = refPlanes.find((r) => r.id === refId)
      targetLevelId = rp?.levelId ?? fallbackLevel
      placement = { kind: 'reference_plane', referencePlaneId: refId }
    } else if (hostChoice.startsWith('view:')) {
      const viewId = hostChoice.slice('view:'.length) as ElementId
      placement = { kind: 'view_plane', viewId }
    }

    const underlayId = newElementId('underlay') as ElementId
    const calibration =
      localParsed.format === 'pdf'
        ? { method: 'stated_scale' as const, scale: paperScale }
        : { method: 'cad_units' as const, unit: cadUnit }
    const vectors: UnderlayVectorData =
      localParsed.format === 'pdf' ? localParsed.vectors : { ...localParsed.vectors, cadUnit }

    const refused = submit(
      {
        type: 'place_underlay',
        underlayId,
        levelId: targetLevelId,
        source: {
          format: localParsed.format,
          provider: localParsed.storedId ? 'model.files' : 'local.cad',
          ref: localParsed.storedId ?? `${underlayId}.${localParsed.format}`,
          ...(localParsed.format === 'pdf' ? { page: localParsed.page ?? 1 } : {}),
          name: localParsed.fileName,
          sourceFileDigest: localParsed.sourceFileDigest,
        },
        placement,
        ...(viewOnlyId !== '__all__' ? { viewOnlyId: viewOnlyId as ElementId } : {}),
        displayMode,
        colorMode,
        vectors,
        calibration,
        opacityPct: colorMode === 'halftone' ? 55 : 80,
        locked: true,
      },
      `Link ${localParsed.format.toUpperCase()} (${localParsed.fileName})`,
    )
    if (refused) {
      setError(refused)
      return
    }
    onOpenChange(false)
  }

  const pageNo = Number.parseInt(page, 10)
  const pageProblem = picked?.format === 'pdf' && pageCount !== null && (!Number.isInteger(pageNo) || pageNo < 1 || pageNo > pageCount) ? `Pick a page from 1 to ${pageCount}.` : null
  const placeReason = !levelId ? 'Open a floor plan first: the drawing goes on that plan’s level.' : !picked ? 'Pick a drawing first.' : pageProblem ?? (picked.format === 'pdf' && pageCount === null && !error ? 'Reading the PDF…' : null)

  const placeWorkspace = async () => {
    if (!picked || !levelId || placeReason) return
    setBusy(true)
    try {
      const info = await underlayPageInfoFrom(underlays, projectId, picked.fileId, picked.format === 'pdf' ? pageNo : 1)
      const underlayId = newElementId('underlay') as ElementId
      const refused = submit(
        {
          type: 'place_underlay',
          underlayId,
          levelId,
          // oss-clean: legacy-host-id: the underlay source id stored on models today; a host-supplied id replaces this in a later change.
          source: { format: info.format, provider: 'polygnotos.workspace', ref: picked.fileId, ...(info.format === 'pdf' ? { page: info.page } : {}), name: picked.name },
          placement: { kind: 'level', levelId },
          opacityPct: 50,
        },
        'Add underlay',
      )
      if (refused) {
        setError(refused)
        return
      }
      onOpenChange(false)
      onPlaced(underlayId)
    } catch (err) {
      console.error('[AddUnderlayDialog] placing the drawing failed', { fileId: picked.fileId, err })
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl" data-testid="add-underlay-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="size-4 text-muted-foreground" />
            Link CAD (DWG / DXF) or Scaled PDF
          </DialogTitle>
          <DialogDescription>
            Place a scaled DWG, DXF, or vector PDF on a level, reference plane, or section/elevation plane — visible in 3D, plans, and sections.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => { setTab(v as 'local' | 'workspace'); setError(null) }}>
          {underlays && <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="local" data-testid="underlay-tab-local">Link CAD / Vector PDF</TabsTrigger>
            <TabsTrigger value="workspace" data-testid="underlay-tab-workspace">Project Workspace</TabsTrigger>
          </TabsList>}

          <TabsContent value="local" className="flex flex-col gap-3 pt-2">
            <div className="grid gap-1.5">
              {drawings.length > 0 && <>
                <Label htmlFor="cad-model-file">Model files</Label>
                <NativeSelect id="cad-model-file" aria-label="Open a model drawing" disabled={localBusy}
                value={localParsed?.storedId ?? ''} onChange={e => void handleLocalFile(drawings.find(f => f.id === e.target.value))}>
                <option value="" disabled>Choose a drawing from model files</option>
                {drawings.map(f => <option value={f.id} key={f.id}>{f.name}</option>)}
                </NativeSelect>
              </>}
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="cad-file-input">{drawings.length ? 'Or choose a local file' : 'Local file'}</Label>
                <div className="flex items-center gap-2">
                  <Label htmlFor="cad-page">PDF page</Label>
                  <Input id="cad-page" type="number" min={1} max={10000} value={pdfPage} className="w-20"
                    disabled={localBusy} onChange={e => {
                      setPdfPage(e.target.value)
                      if (localParsed?.format === 'pdf') {
                        setLocalParsed(null)
                        setReload(null)
                      }
                    }} />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <FileDropzone
                  id="cad-file-input"
                  hint="DWG, DXF or PDF"
                  accept=".dwg,.dxf,.pdf,application/pdf,image/vnd.dwg,image/vnd.dxf"
                  onChange={e => { void handleLocalFile(e.target.files?.[0]); e.target.value = '' }}
                  disabled={localBusy}
                  data-testid="cad-file-input"
                />
              </div>
              {localBusy && <p className="text-xs text-muted-foreground">Reading vector geometry and layers…</p>}
            </div>

            {localParsed && (
              <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs" data-testid="cad-parsed-summary">
                <Upload className="size-3.5 text-muted-foreground" />
                <span className="font-medium">{localParsed.fileName}</span>
                <Badge variant="secondary">{localParsed.format.toUpperCase()}</Badge>
                {localParsed.page && <span>Page {localParsed.page} of {localParsed.pageCount}</span>}
                <span>{localParsed.vectors.segments.length.toLocaleString()} {localParsed.vectors.segments.length === 1 ? 'segment' : 'segments'}</span>
                <span>· {localParsed.vectors.layers.length} {localParsed.vectors.layers.length === 1 ? 'layer' : 'layers'}</span>
                {localParsed.vectors.texts && localParsed.vectors.texts.length > 0 && (
                  <span>· {localParsed.vectors.texts.length} {localParsed.vectors.texts.length === 1 ? 'label' : 'labels'}</span>
                )}
              </div>
            )}

            {localParsed && localParsed.warnings.length > 0 && (
              <Alert data-testid="cad-intake-warnings">
                <AlertTitle>Some drawing content may not be shown</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-4">
                    {localParsed.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            {links.length > 0 && <div className="grid gap-1.5">
              <Label htmlFor="cad-target">Drawing link</Label>
              <NativeSelect id="cad-target" value={reload?.id ?? ''} onChange={e => {
                const link = links.find(u => u.id === e.target.value)
                setReload(link?.source.sourceFileDigest ? { id: link.id, digest: link.source.sourceFileDigest } : null)
              }}>
                <option value="">Add a new link</option>
                {links.map(u => <option key={u.id} value={u.id}>Reload {u.source.name} · {u.id}</option>)}
              </NativeSelect>
              {reload && <p className="text-xs text-muted-foreground">Keeps the current scale, position and display settings. Drawing units must match.</p>}
            </div>}
            <div className="grid grid-cols-2 gap-3">
              <div hidden={!!reload} className={reload ? 'hidden' : 'grid gap-1.5'}>
                <Label htmlFor="cad-host-plane">3D Host Plane</Label>
                <Select value={hostChoice} onValueChange={(v) => setHostChoice(v as HostChoice)}>
                  <SelectTrigger id="cad-host-plane" data-testid="cad-host-plane">
                    <SelectValue placeholder="Pick a level, ref plane, or section" />
                  </SelectTrigger>
                  <SelectContent>
                    {levels.map((l) => (
                      <SelectItem key={l.id} value={`level:${l.id}`}>Level: {l.name}</SelectItem>
                    ))}
                    {refPlanes.map((r) => (
                      <SelectItem key={r.id} value={`ref:${r.id}`}>Ref Plane: {r.name ?? r.id}</SelectItem>
                    ))}
                    {sectionViews.map((v) => (
                      <SelectItem key={v.id} value={`view:${v.id}`}>Section/Elev: {v.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {localParsed?.format === 'pdf' ? (
                <div className={reload ? 'hidden' : 'grid gap-1.5'}>
                  <Label htmlFor="cad-paper-scale">Drawing scale</Label>
                  <Select value={paperScale} onValueChange={setPaperScale}>
                    <SelectTrigger id="cad-paper-scale" data-testid="cad-paper-scale">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PAPER_SCALES.map((s) => (
                        <SelectItem key={s} value={s}>{s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="grid gap-1.5">
                  <Label htmlFor="cad-unit">CAD drawing units</Label>
                  <Select value={cadUnit} onValueChange={(v) => setCadUnit(v as CadUnit)}>
                    <SelectTrigger id="cad-unit" data-testid="cad-unit">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="in">Inches (in)</SelectItem>
                      <SelectItem value="ft">Feet (ft)</SelectItem>
                      <SelectItem value="mm">Millimetres (mm)</SelectItem>
                      <SelectItem value="cm">Centimetres (cm)</SelectItem>
                      <SelectItem value="m">Metres (m)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className={reload ? 'hidden' : 'grid gap-1.5'}>
                <Label htmlFor="cad-display-mode">Draw order</Label>
                <Select value={displayMode} onValueChange={(v) => setDisplayMode(v as UnderlayDisplayMode)}>
                  <SelectTrigger id="cad-display-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="background">Background</SelectItem>
                    <SelectItem value="foreground">Foreground</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className={reload ? 'hidden' : 'grid gap-1.5'}>
                <Label htmlFor="cad-color-mode">Colors</Label>
                <Select value={colorMode} onValueChange={(v) => setColorMode(v as UnderlayColorMode)}>
                  <SelectTrigger id="cad-color-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="halftone">Halftone</SelectItem>
                    <SelectItem value="preserve">Preserve CAD</SelectItem>
                    <SelectItem value="monochrome">Monochrome</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className={reload ? 'hidden' : 'grid gap-1.5'}>
                <Label htmlFor="cad-view-only">Visibility</Label>
                <Select value={viewOnlyId} onValueChange={setViewOnlyId}>
                  <SelectTrigger id="cad-view-only">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">3D &amp; matching views</SelectItem>
                    {allViews.map((v) => (
                      <SelectItem key={v.id} value={v.id}>Only: {v.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="workspace" className="flex flex-col gap-3 pt-2">
            {files.state === 'loading' ? (
              <div className="flex flex-col gap-2" aria-busy="true">
                <span className="sr-only">Loading the project’s drawings</span>
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
              </div>
            ) : files.state === 'error' ? (
              <Alert variant="destructive">
                <AlertTitle>The drawings didn’t load</AlertTitle>
                <AlertDescription>{files.message}</AlertDescription>
              </Alert>
            ) : files.value.length === 0 ? (
              <Empty className="border" data-testid="add-underlay-empty">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileText />
                  </EmptyMedia>
                  <EmptyTitle>No drawings in this project yet</EmptyTitle>
                  <EmptyDescription>Switch to <strong>Link CAD / Vector PDF</strong> to link a DWG, DXF, or PDF directly from your computer, or upload files to the project Workspace.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ItemGroup className="max-h-72 overflow-auto" role="listbox" aria-label="Drawings">
                {files.value.map((f) => (
                  <Item
                    key={f.fileId}
                    variant={picked?.fileId === f.fileId ? 'outline' : 'default'}
                    size="sm"
                    role="option"
                    aria-selected={picked?.fileId === f.fileId}
                    aria-disabled={f.unsupportedReason !== null}
                    data-testid="add-underlay-file"
                    data-file={f.fileId}
                    onClick={() => {
                      if (f.unsupportedReason) return
                      setPicked(f)
                      setError(null)
                      setPage('1')
                    }}
                    className={f.unsupportedReason ? 'opacity-70' : 'cursor-pointer'}
                  >
                    <ItemMedia variant="icon">{f.unsupportedReason ? <FileX /> : f.format === 'image' ? <FileImage /> : <FileText />}</ItemMedia>
                    <ItemContent>
                      <ItemTitle>{f.name}</ItemTitle>
                      <ItemDescription>{f.unsupportedReason ?? (f.format === 'pdf' ? 'PDF' : f.format === 'image' ? 'Picture' : f.format.toUpperCase())}</ItemDescription>
                    </ItemContent>
                    {picked?.fileId === f.fileId ? <ItemActions className="text-xs text-muted-foreground">Picked</ItemActions> : null}
                  </Item>
                ))}
              </ItemGroup>
            )}
            {picked?.format === 'pdf' ? (
              <Field>
                <FieldLabel htmlFor="underlay-page">Page</FieldLabel>
                <Input id="underlay-page" inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value)} className="w-24" data-testid="add-underlay-page" />
                <FieldDescription>{pageCount === null ? 'Reading the PDF…' : `This PDF has ${pageCount} page${pageCount === 1 ? '' : 's'}.`}</FieldDescription>
              </Field>
            ) : null}
          </TabsContent>
        </Tabs>

        {error ? (
          <Alert variant="destructive" data-testid="add-underlay-error">
            <AlertTitle>That drawing can’t be linked</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {tab === 'local' ? (
            <Button onClick={placeLocalCad} disabled={!localParsed || localBusy} data-testid="add-underlay-link-cad">
              {reload ? 'Reload drawing' : 'Link into model'}
            </Button>
          ) : (
            <Button onClick={() => void placeWorkspace()} disabled={placeReason !== null || busy} title={placeReason ?? undefined} data-testid="add-underlay-place">
              {busy ? 'Placing…' : `Place under ${levelName ?? 'the plan'}`}
            </Button>
          )}
        </DialogFooter>
        {tab === 'workspace' && placeReason && picked ? <p className="text-xs text-muted-foreground">{placeReason}</p> : null}
      </DialogContent>
    </Dialog>
  )
}
