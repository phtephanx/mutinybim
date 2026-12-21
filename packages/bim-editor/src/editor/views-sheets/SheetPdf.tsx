'use client'

import { useEffect, useState } from 'react'
import { FileDropzone } from '@permitzip/bim-ui'
import { FULL_PDF_PAGE, pdfAspect, pdfCropSchema, sheetPaper, type Sheet, type SheetImage, type SheetPdf, type Vec2 } from '@permitzip/bim-kernel'
import type { EditorDataHost } from '@permitzip/bim-editor-host'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Input } from '../../ui/input'
import { Field, FieldLabel } from '../../ui/field'
import { newId, type SubmitCommand } from './types'

type Crop = SheetPdf['crop']
type Source = { name: string; blob: Blob; fileId?: string }

async function preview(source: Blob | string, page: number, crop: Crop) {
  const [{ pdfjs }, { PDF_WORKER_SRC, PDF_DOCUMENT_OPTIONS }] = await Promise.all([import('react-pdf'), import('@permitzip/bim-editor/assets/pdf-worker')])
  pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC
  const data = typeof source === 'string' ? Uint8Array.from(atob(source.slice(source.indexOf(',') + 1)), c => c.charCodeAt(0)) : new Uint8Array(await source.arrayBuffer())
  const task = pdfjs.getDocument({ ...PDF_DOCUMENT_OPTIONS, data })
  try {
    const pdf = await task.promise
    const selected = await pdf.getPage(page)
    const full = selected.getViewport({ scale: 1 })
    const scale = 1400 / Math.max(full.width, full.height)
    const viewport = selected.getViewport({ scale, offsetX: -crop.left * full.width * scale, offsetY: -crop.top * full.height * scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(viewport.width * (1 - crop.left - crop.right)))
    canvas.height = Math.max(1, Math.round(viewport.height * (1 - crop.top - crop.bottom)))
    await selected.render({ canvas, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE }).promise
    return { url: canvas.toDataURL(), aspect: full.width / full.height, pages: pdf.numPages }
  } finally {
    await task.destroy()
  }
}

/** Only the SVG needs a bitmap. Never use the preview as the print source. */
export function usePdfPreviews(images: readonly SheetImage[] | undefined) {
  const [cache, setCache] = useState(new Map<string, { pdf: SheetPdf; url: string }>())
  useEffect(() => {
    let current = true
    const pages = (images ?? []).filter(im => im.pdf)
    if (!pages.length && !cache.size) return
    const next = new Map<string, { pdf: SheetPdf; url: string }>()
    async function render() {
      for (const { itemId, pdf } of pages) {
        if (!current || !pdf) return
        const saved = cache.get(itemId)
        if (saved?.pdf === pdf) next.set(itemId, saved)
        else {
          const url = await preview(pdf.uri, pdf.page, pdf.crop).then(p => p.url, () => '')
          next.set(itemId, { pdf, url })
        }
      }
      if (current && (cache.size !== next.size || [...next].some(([key, val]) => cache.get(key) !== val))) setCache(next)
    }
    void render()
    return () => { current = false }
  }, [images, cache])
  return cache
}

export function PdfMargins({ crop, change, disabled }: { crop: Crop; change: (value: Crop) => void; disabled: boolean }) {
  return <div className="grid grid-cols-2 gap-2">
    {(['left', 'right', 'top', 'bottom'] as const).map(edge => (
      <Field key={edge}>
        <FieldLabel htmlFor={'trim-' + edge}>Crop {edge} (%)</FieldLabel>
        <Input id={'trim-' + edge} type="number" min={0} max={99} step="any" disabled={disabled}
          value={Number((crop[edge] * 100).toFixed(4))}
          onChange={e => change({ ...crop, [edge]: Number(e.target.value) / 100 })} />
      </Field>
    ))}
  </div>
}

export function SheetPdfDialog({ sheet, initial, projectId, files, submit, close, placed }: {
  sheet: Sheet; initial?: { file: File; at: Vec2 }; projectId: string; files?: EditorDataHost['drawingFiles']
  submit: SubmitCommand; close: () => void; placed: (id: string) => void
}) {
  const [source, setSource] = useState<Source | null>(initial ? { name: initial.file.name, blob: initial.file } : null)
  const [page, setPage] = useState(1)
  const [crop, setCrop] = useState<Crop>(FULL_PDF_PAGE)
  const [view, setView] = useState<Awaited<ReturnType<typeof preview>> | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [choices, setChoices] = useState<readonly { id: string; name: string }[]>([])
  useEffect(() => {
    if (!files) return
    const controller = new AbortController()
    void files.list(projectId, controller.signal).then(list => setChoices(list.filter(f => /\.pdf$/i.test(f.name))), () => {
      if (!controller.signal.aborted) setError('Project files could not be listed. Choose a local PDF.')
    })
    return () => controller.abort()
  }, [files, projectId])
  useEffect(() => {
    if (!source) return
    let active = true
    setError('')
    void preview(source.blob, page, FULL_PDF_PAGE).then(result => {
      if (active) setView(result)
    }, () => { if (active) setError('Unable to open this page. Choose a readable, unencrypted PDF.') })
    return () => { active = false }
  }, [source, page])
  const choose = (value: Source) => {
    setSource(value)
    setPage(1)
    setView(null)
    setCrop(FULL_PDF_PAGE)
  }
  const valid = pdfCropSchema.safeParse(crop).success
  async function place() {
    if (!view || !source || !valid) return
    setBusy(true)
    try {
      const { copySheetPdfPage } = await import('@permitzip/bim-sheets/pdf-core')
      const uri = await copySheetPdfPage(new Uint8Array(await source.blob.arrayBuffer()), page)
      const pdf = { name: source.name.slice(0, 200), page: 1, originalPage: page, uri, aspect: view.aspect, crop, fileId: source.fileId }
      const ratio = pdfAspect(pdf)
      const paper = sheetPaper(sheet)
      const w = Math.min(150, paper.x - 40, (paper.y - 40) * ratio)
      const h = w / ratio
      const center = initial?.at ?? { x: paper.x / 2, y: paper.y / 2 }
      const x = Math.max(0, Math.min(paper.x - w, center.x - w / 2))
      const y = Math.max(0, Math.min(paper.y - h, center.y - h / 2))
      const itemId = newId('pdf')
      const refusal = submit({ type: 'add_drawing_item', ownerId: sheet.id, itemId, shape: 'figure', points: [{ x, y }, { x: x + w, y: y + h }], figure: { kind: 'pdf', pdf } }, 'place PDF page')
      if (refusal) setError(refusal)
      else placed(itemId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Choose a readable PDF.')
    } finally {
      setBusy(false)
    }
  }
  return <Dialog open onOpenChange={open => !open && !busy && close()}>
    <DialogContent className="max-h-[90vh] overflow-auto" data-testid="sheet-pdf-dialog">
      <DialogHeader>
        <DialogTitle>Place PDF on {sheet.number}</DialogTitle>
        <DialogDescription>The model keeps a copy of the full selected page. Cropping hides content and can be undone.</DialogDescription>
      </DialogHeader>
      <FileDropzone id="sheet-pdf-file" accept=".pdf,application/pdf" hint="Choose a PDF" disabled={busy} onChange={e => {
        const file = e.target.files?.[0]
        if (file) choose({ name: file.name, blob: file })
      }} />
      {files && choices.length > 0 && <div className="max-h-24 overflow-auto">
        <p className="text-sm">Project PDFs</p>
        {choices.map(f => <Button key={f.id} variant="outline" disabled={busy} onClick={() => {
          setBusy(true)
          void files.read(projectId, f.id).then(blob => choose({ name: f.name, blob, fileId: f.id }), () => setError('Source file missing or unavailable.')).finally(() => setBusy(false))
        }}>{f.name}</Button>)}
      </div>}
      {source && !view && !error && <p role="status">Reading page…</p>}
      {view && <>
        <div className="flex items-center justify-between gap-2">
          <Button variant="outline" disabled={busy || page <= 1} onClick={() => { setView(null); setPage(page - 1) }}>Previous</Button>
          <span>Page {page} of {view.pages}</span>
          <Button variant="outline" disabled={busy || page >= view.pages} onClick={() => { setView(null); setPage(page + 1) }}>Next</Button>
        </div>
        <img className="mx-auto max-h-48 max-w-full" alt={source?.name} src={view.url} style={{ clipPath: 'inset(' + [crop.top, crop.right, crop.bottom, crop.left].map(n => n * 100 + '%').join(' ') + ')' }} />
        <PdfMargins crop={crop} change={setCrop} disabled={busy} />
      </>}
      {(!valid || error) && <p role="alert">{valid ? error : 'Keep part of the page visible.'}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>
        <Button disabled={!view || busy || !valid} onClick={() => void place()}>Place page</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
