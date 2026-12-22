'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, FileBox, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../../ui/empty'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '../../ui/item'
import { Spinner } from '../../ui/spinner'
import type { ModelState } from '@permitzip/bim-kernel'
import type { IfcExportView } from '../../contracts/building-model/ifc-export-contract'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { fetchIfcExportsFrom, ifcExportDownloadUrlFrom, startIfcExportFrom, writesInBrowser } from './ifc-export-client'
import { ifcExportUnavailableReason } from '../host-capability-reasons'

/**
 * Building Model › Sheets › Issue › Export IFC. Writes the last saved model
 * as an IFC 4.3 file (spaces, zones, systems, circuits, equipment with its
 * parameters; planned equipment without a body) and lists this project's
 * exports with their state: exporting, ready to download, or failed with
 * the reason and Retry. Where the host writes the file in this browser
 * (`startFromModel`), each export also shows its review before the download:
 * what the file holds, each kind of record it left out and why, and the
 * writer's notes.
 */

const STATUS_WORDS: Readonly<Record<IfcExportView['status'], string>> = { exporting: 'Exporting', ready: 'Ready', failed: 'Failed' }

function sizeWords(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function whenWords(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString()
}

/** A file made in this browser downloads under its own name; a host's link opens in a new tab as before. */
function saveFile(url: string, name: string): void {
  if (!url.startsWith('blob:')) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  const a = document.createElement('a')
  try {
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
  } finally {
    a.remove()
  }
}

/** The kinds left out, grouped under the reason they share, in the writer's order (most first). */
function leftOutByReason(review: NonNullable<IfcExportView['review']>): { readonly reason: string; readonly kinds: string }[] {
  const groups = new Map<string, string[]>()
  for (const s of review.skipped) {
    const words = `${s.label} (${s.count.toLocaleString()})`
    const had = groups.get(s.reason)
    if (had) had.push(words)
    else groups.set(s.reason, [words])
  }
  return [...groups].map(([reason, kinds]) => ({ reason, kinds: kinds.join(', ') }))
}

/** Notes shown; one row stands for every element the writer said the same of. */
const NOTES_SHOWN = 50

/** The writer's notes, one row per wording in the writer's order, with the elements it was said of ("<id>: <note>"). */
export function notesByWording(warnings: readonly string[]): { readonly note: string; readonly count: number; readonly ids: readonly string[] }[] {
  const groups = new Map<string, { count: number; ids: string[] }>()
  for (const text of warnings) {
    const named = /^(\S+): (.+)$/s.exec(text)
    const note = named?.[2] ?? text
    const group = groups.get(note) ?? { count: 0, ids: [] }
    group.count += 1
    if (named?.[1]) group.ids.push(named[1])
    groups.set(note, group)
  }
  return [...groups].map(([note, group]) => ({ note, ...group }))
}

function IfcExportReview({ e }: { readonly e: IfcExportView }) {
  const review = e.review
  if (!review) return null
  const c = e.counts
  const leftOut = review.skipped.reduce((n, s) => n + s.count, 0)
  const notes = notesByWording(review.warnings)
  return (
    <section aria-label="What the IFC file holds" data-testid="ifc-export-review" className="flex max-h-72 min-w-0 flex-col gap-2 overflow-y-auto rounded-md border border-border px-3 py-2 text-sm">
      <h3 className="font-medium">Review {e.file?.name ?? 'the file'}</h3>
      <p className="text-muted-foreground">{review.schema}{e.revision !== null ? ` · saved model revision ${e.revision}` : ''}</p>
      {c && (
        <div>
          <strong>In the file</strong>
          <p>{c.storeys} storeys, {c.spaces} spaces, {c.zones} zones, {c.systems} systems, {c.circuits} circuits, {c.elements.toLocaleString()} building elements ({c.planned} planned, listed without a body) and {c.ports.toLocaleString()} connection ports.</p>
        </div>
      )}
      {review.skipped.length > 0 ? (
        <div data-testid="ifc-export-left-out">
          <strong>Left out of the file ({leftOut.toLocaleString()} records)</strong>
          <ul className="grid gap-1">
            {leftOutByReason(review).map((g) => (
              <li key={g.reason}>
                {g.kinds}
                <span className="block text-muted-foreground">{g.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p>The writer listed no skipped records.</p>
      )}
      {review.warnings.length > 0 && (
        <div>
          <strong>Writer notes ({review.warnings.length.toLocaleString()})</strong>
          <ul className="grid gap-1">
            {notes.slice(0, NOTES_SHOWN).map((n) => (
              <li key={n.note} className="break-words">
                {n.note}
                {n.ids.length > 0 && <span className="block text-muted-foreground">{n.ids.slice(0, 3).join(', ')}{n.ids.length > 3 ? ` and ${(n.ids.length - 3).toLocaleString()} more` : ''}</span>}
              </li>
            ))}
          </ul>
          {notes.length > NOTES_SHOWN && <p className="text-muted-foreground">Showing {NOTES_SHOWN} of {notes.length.toLocaleString()} kinds of note. A script&apos;s documents.exportModel with format &quot;ifc&quot; lists every note.</p>}
        </div>
      )}
    </section>
  )
}

function summary(e: IfcExportView): string {
  const parts = [e.revision !== null ? `Rev ${e.revision}` : null, e.byName, whenWords(e.startedAt)]
  const c = e.counts
  if (c) parts.push(`${c.spaces} spaces, ${c.systems} systems, ${c.elements} elements (${c.planned} planned)`)
  return parts.filter((p): p is string => !!p).join(' · ')
}

interface IfcExportDialogProps {
  projectId: string
  /** Null when no model server serves this project. */
  modelId: string | null
  /** Edits not saved yet: the export writes the last saved revision. */
  pendingEdits: number
  /** The complete saved model this editor holds, or null while it isn't loaded: what a host that writes in the browser exports. */
  readSavedModel?: () => ModelState | null
  /** The project as the file names it. */
  projectName?: string
  projectNumber?: string | null
  onClose: () => void
}

export function IfcExportDialog(props: IfcExportDialogProps) {
  // Do not carry another branch’s list, review or download across navigation.
  return <ModelExports key={JSON.stringify([props.projectId, props.modelId])} {...props} />
}

function ModelExports({ projectId, modelId, pendingEdits, readSavedModel, projectName, projectNumber, onClose }: IfcExportDialogProps) {
  const active = useRef(false)
  const job = useRef<AbortController | null>(null)
  useEffect(() => {
    active.current = true
    return () => { active.current = false; job.current?.abort() }
  }, [])
  const host = useEditorHost()
  const ifcExport = host.data.ifcExport
  const inBrowser = writesInBrowser(ifcExport)
  const browserModel = inBrowser && modelId ? modelId : undefined
  const hasSource = !inBrowser || Boolean(modelId && readSavedModel?.()?.modelId === modelId)
  // Where the host has no IFC export the ribbon shows Export IFC disabled; a request that still arrives says why and asks nothing.
  const unavailable = ifcExportUnavailableReason(host.data, host.capabilities)
  const [exports, setExports] = useState<IfcExportView[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [reviewed, setReviewed] = useState<string | null>(null)

  const fetchList = useCallback(
    () =>
      fetchIfcExportsFrom(ifcExport, projectId, browserModel).then(
        (list) => ({ list: inBrowser ? list.filter((e) => e.modelId === browserModel) : list, error: null }),
        (err: unknown) => {
          console.error('[IfcExportDialog] loading exports failed', err)
          return { list: null, error: err instanceof Error ? err.message : "This project's IFC exports couldn't be loaded. Try again." }
        },
      ),
    [ifcExport, projectId, browserModel, inBrowser],
  )

  const load = async () => {
    setLoadError(null)
    const got = await fetchList()
    if (got.list) setExports(got.list)
    setLoadError(got.error)
  }

  useEffect(() => {
    if (unavailable) return
    let live = true
    void fetchList().then((got) => {
      if (!live) return
      if (got.list) setExports(got.list)
      setLoadError(got.error)
    })
    return () => {
      live = false
    }
  }, [fetchList, unavailable])

  const run = async () => {
    if (!modelId || job.current) return
    const saved = inBrowser ? (readSavedModel?.() ?? null) : null
    if (inBrowser && !saved) {
      toast.error("The saved model isn't loaded in this editor yet. Wait for it to open or reconnect, then export again.")
      return
    }
    const controller = new AbortController()
    job.current = controller
    setRunning(true)
    try {
      const project = projectName?.trim() ? { name: projectName.trim(), ...(projectNumber?.trim() ? { number: projectNumber.trim() } : {}) } : undefined
      const done = await startIfcExportFrom(ifcExport, projectId, modelId, saved ? {
        model: saved,
        signal: controller.signal,
        isCurrent: () => active.current && readSavedModel?.() === saved,
        ...(project ? { project } : {}),
      } : undefined)
      if (!active.current || controller.signal.aborted) return
      // The browser evicts old blobs. Only offer files that it still keeps.
      if (inBrowser) await load()
      else setExports((list) => [done, ...(list ?? []).filter((e) => e.jobId !== done.jobId)])
      setReviewed(done.jobId)
      if (done.status === 'ready') toast.success(`IFC file ready${done.file ? `: ${done.file.name}` : ''}.`)
      else toast.error(done.error ?? "The IFC export didn't finish.")
    } catch (err) {
      if (!active.current || controller.signal.aborted) return
      console.error('[IfcExportDialog] export failed', err)
      toast.error(err instanceof Error ? err.message : "The IFC export couldn't start. Try again.")
      await load()
    } finally {
      job.current = null
      setRunning(false)
    }
  }

  const download = async (e: IfcExportView) => {
    if (!e.file) return
    setDownloading(e.jobId)
    try {
      const current = () => active.current && (!inBrowser || (modelId && e.modelId === modelId && readSavedModel?.()?.modelId === modelId))
      if (!current()) return
      const url = await ifcExportDownloadUrlFrom(ifcExport, projectId, e.file.artifactId, browserModel)
      if (current()) saveFile(url, e.file.name)
    } catch (err) {
      console.error('[IfcExportDialog] download link failed', err)
      toast.error(err instanceof Error ? err.message : "The download link couldn't be made. Try again.")
    } finally {
      setDownloading(null)
    }
  }

  const exportDisabled = unavailable ?? (!modelId ? "This project's model server isn't connected, so there is no saved model to export. Reload, or ask an admin to connect it." : running ? 'An export is running.' : null)
  const anyRunning = running || (exports ?? []).some((e) => e.status === 'exporting')
  // The export just made, or else the newest one with a review: what its download holds and leaves out.
  const shownReview = reviewed
    ? exports?.find((e) => e.jobId === reviewed && e.review)
    : exports?.find((e) => e.status === 'ready' && e.review)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto" data-testid="ifc-export-dialog">
        <DialogHeader>
          <DialogTitle>Export IFC</DialogTitle>
          <DialogDescription>
            An IFC 4.3 file of the last saved model for Revit, Navisworks and contractors: levels, spaces, zones, systems and circuits, and building elements with their parameters. Planned equipment is listed without a body. Exporting again keeps every element&apos;s IFC id.
            {inBrowser && ' This app writes the file in your browser and keeps the last five project exports in this tab until you close it. Each export lists what it left out of the file and why.'}
          </DialogDescription>
        </DialogHeader>
        {pendingEdits > 0 && <p className="text-xs text-muted-foreground">{pendingEdits} of your changes {pendingEdits === 1 ? "isn't" : "aren't"} saved yet; the export writes the model as last saved.</p>}
        {loadError && (
          <Alert variant="destructive">
            <AlertTitle>Couldn&apos;t load the exports</AlertTitle>
            <AlertDescription className="flex flex-col gap-2">
              {loadError}
              <Button variant="outline" size="sm" className="self-start" onClick={() => void load()}>
                <RotateCcw data-icon="inline-start" />
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {unavailable ? null : !hasSource && exports?.length ? (
          <p>Reconnect to the saved model to see its exports.</p>
        ) : exports === null && !loadError ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            Loading exports…
          </div>
        ) : exports && exports.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileBox />
              </EmptyMedia>
              <EmptyTitle>No IFC exports yet</EmptyTitle>
              <EmptyDescription>{inBrowser ? 'Export IFC writes the first one here, with what it holds and what it left out.' : 'Export IFC writes the first one; it is kept here for everyone on the project.'}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : exports ? (
          <ItemGroup className="max-h-80 overflow-y-auto" data-testid="ifc-export-list">
            {exports.map((e) => (
              <Item key={e.jobId} variant="outline" size="sm" data-testid="ifc-export-row" data-status={e.status}>
                <ItemContent>
                  <ItemTitle>
                    {e.file?.name ?? (e.status === 'exporting' ? 'Writing the file…' : 'No file')}
                    <Badge variant={e.status === 'failed' ? 'destructive' : e.status === 'ready' ? 'secondary' : 'outline'}>{STATUS_WORDS[e.status]}</Badge>
                  </ItemTitle>
                  <ItemDescription>{e.status === 'failed' ? e.error : `${summary(e)}${e.file ? ` · ${sizeWords(e.file.bytes)}` : ''}${e.warnings > 0 ? ` · ${e.warnings} writer notes` : ''}`}</ItemDescription>
                  {e.status === 'ready' && e.workspace && (
                    <ItemDescription data-testid="ifc-export-files-status">
                      {e.workspace.status === 'filed' ? `Also in the project's Files › ${e.workspace.folder} as ${e.workspace.name}` : `Not added to the project's Files: ${e.workspace.reason}. Download it here instead.`}
                    </ItemDescription>
                  )}
                </ItemContent>
                <ItemActions>
                  {e.status === 'exporting' && <Spinner />}
                  {e.status === 'ready' && e.file && (e.review && e.jobId !== shownReview?.jobId ? (
                    <Button variant="outline" size="sm" onClick={() => setReviewed(e.jobId)} data-testid="ifc-export-review-file">Review</Button>
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => void download(e)} disabled={downloading !== null} data-testid="ifc-export-download">
                      {downloading === e.jobId ? <Spinner data-icon="inline-start" /> : <Download data-icon="inline-start" />}
                      Download
                    </Button>
                  ))}
                  {e.status === 'failed' && (
                    <Button variant="outline" size="sm" onClick={() => void run()} disabled={exportDisabled !== null || anyRunning} title={exportDisabled ?? (anyRunning ? 'An export is running.' : undefined)} data-testid="ifc-export-retry">
                      <RotateCcw data-icon="inline-start" />
                      Retry
                    </Button>
                  )}
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        ) : null}
        {!unavailable && hasSource && shownReview && <IfcExportReview e={shownReview} />}
        {exportDisabled && !running && <p className="text-xs text-muted-foreground">{exportDisabled}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {inBrowser && running && (
            <Button variant="outline" onClick={() => job.current?.abort()} data-testid="ifc-export-cancel">Cancel export</Button>
          )}
          <Button onClick={() => void run()} disabled={exportDisabled !== null || anyRunning} data-testid="ifc-export-start">
            {running ? <Spinner data-icon="inline-start" /> : <FileBox data-icon="inline-start" />}
            {running ? 'Exporting…' : 'Export IFC'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
