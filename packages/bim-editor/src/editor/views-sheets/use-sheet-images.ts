'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { readAnswer } from '../../contracts/read-answer'
import { elementsOfKind, type ModelState } from '@permitzip/bim-kernel'
import type { SheetImageSource } from '@permitzip/bim-sheets/pdf-core'
import type { EditorDataHost } from '@permitzip/bim-editor-host'
import { EditorServiceUnavailableError, unavailableWords } from '@permitzip/bim-editor/host/unavailable'

type SheetImagesPort = EditorDataHost['sheetImages']
const PICTURES = 'Pictures on sheets'

/** What a sheet needs from the host to show and print its pictures. */
export interface SheetImages {
  /** A loaded picture's URL for the screen; null while it loads or when it couldn't be read. */
  readonly url: (fileId: string) => string | null
  /** Why a picture couldn't be read (gone, no access), by file id. */
  readonly errors: ReadonlyMap<string, string>
  /** Bytes for Print PDF and the printed preview. */
  readonly source: SheetImageSource
  /** Put a picture into the project's workspace (Workspace › project root); its workspace file id, or why not. */
  readonly upload: (file: File) => Promise<{ readonly fileId: string } | { readonly error: string }>
}

/** An upload can finish after the user switches project, sheet or selection, or loses edit access. */
export function usePictureTarget(images: SheetImages | null, id: string, canEdit: boolean) {
  const upload = images?.upload
  const target = useMemo(() => ({ id, upload, canEdit }), [id, upload, canEdit])
  const current = useRef<typeof target | null>(null)
  useLayoutEffect(() => {
    current.current = target
    return () => { current.current = null }
  }, [target])
  return () => target.canEdit && current.current === target
}

const NO_LINKS: ReadonlyMap<string, string> = new Map()

const linkReply = z.looseObject({ download_url: z.string().trim().min(1).nullish(), download_error: z.string().nullish() })
const uploadReply = z.looseObject({
  results: z.tuple([z.discriminatedUnion('ok', [
    z.looseObject({ ok: z.literal(true), id: z.string().trim().min(1) }),
    z.looseObject({ ok: z.literal(false), error: z.string().optional() }),
  ])]),
  error: z.string().optional(),
})

/** A picture's short-lived download link, read through the workspace file route (the person's own access decides). */
async function signedUrl(port: SheetImagesPort, projectId: string, fileId: string): Promise<string> {
  if (!port) throw new EditorServiceUnavailableError(PICTURES)
  const res = await port.link({ projectId, fileId })
  if (res.status === 404) throw new Error('The picture is no longer in the workspace')
  const body = await readAnswer(res, linkReply, 'load the sheet picture')
  if (!body.download_url) throw new Error(body.download_error ?? 'The picture has no file to show')
  return body.download_url
}

/**
 * Pictures placed on this model's sheets: their links for the screen, their
 * bytes for print, and the upload that puts a new one in the project's
 * workspace. Links are signed for an hour; a model edit re-reads only new ids.
 */
export function useSheetImagesFrom(port: SheetImagesPort, projectId: string, model: ModelState | null, files?: EditorDataHost['drawingFiles']): SheetImages {
  const { fileIds, pdfFiles } = useMemo(() => {
    const images = new Set<string>()
    const pages = new Set<string>()
    if (model) for (const it of elementsOfKind(model.elements, 'drawing_item')) {
      if (it.deleted) continue
      if (it.figure?.kind === 'image' && it.figure.image.fileId) images.add(it.figure.image.fileId)
      if (it.figure?.kind === 'pdf' && it.figure.pdf.fileId) pages.add(it.figure.pdf.fileId)
    }
    // Stable key: unrelated edits must not request another file listing.
    return { fileIds: [...images].sort(), pdfFiles: JSON.stringify([...pages].sort()) }
  }, [model])
  const [missing, setMissing] = useState<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    const parsed: unknown = JSON.parse(pdfFiles)
    if (!Array.isArray(parsed)) return
    const ids = parsed.filter((id): id is string => typeof id === 'string')
    const controller = new AbortController()
    const check = (available: readonly { id: string }[]) => {
      if (controller.signal.aborted) return
      const found = new Set(available.map(file => file.id))
      setMissing(new Map(ids.filter(id => !found.has(id)).map(id => [id, 'Source PDF missing or inaccessible. Printing uses the saved page.'])))
    }
    if (files && ids.length) void files.list(projectId, controller.signal).then(check, () => check([]))
    else check([])
    return () => controller.abort()
  }, [files, projectId, pdfFiles])
  // A file id is meaningful only for the project and host that issued its signed link.
  const scope = useMemo(() => ({ port, projectId, modelId: model?.modelId, requested: new Set<string>() }), [port, projectId, model?.modelId])
  const active = useRef<typeof scope | null>(null)
  useLayoutEffect(() => {
    active.current = scope
    return () => { active.current = null }
  }, [scope])
  const [links, setLinks] = useState({ scope, urls: NO_LINKS, errors: NO_LINKS })
  const urls = links.scope === scope ? links.urls : NO_LINKS
  const errors = links.scope === scope ? links.errors : NO_LINKS

  useEffect(() => {
    function record(id: string, key: 'urls' | 'errors', value: string) {
      if (active.current !== scope) return
      setLinks((last) => {
        const base = last.scope === scope ? last : { scope, urls: NO_LINKS, errors: NO_LINKS }
        return { ...base, [key]: new Map(base[key]).set(id, value) }
      })
    }
    for (const id of fileIds) {
      if (scope.requested.has(id)) continue
      scope.requested.add(id)
      signedUrl(scope.port, scope.projectId, id)
        .then((url) => record(id, 'urls', url))
        .catch((err: unknown) => {
          console.error('[use-sheet-images] loading a sheet picture failed', { projectId: scope.projectId, fileId: id, err })
          record(id, 'errors', err instanceof Error ? err.message : String(err))
        })
    }
  }, [scope, fileIds])

  const url = useCallback((fileId: string) => urls.get(fileId) ?? null, [urls])
  const source = useMemo<SheetImageSource>(
    () => ({
      load: async (fileId) => {
        if (!port) throw new EditorServiceUnavailableError(PICTURES)
        const requireCurrent = () => {
          if (active.current !== scope) throw new Error('The open model changed. Reopen the sheet before printing.')
        }
        requireCurrent()
        const link = urls.get(fileId) ?? (await signedUrl(port, projectId, fileId))
        requireCurrent()
        const res = await port.bytes({ url: link })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const bytes = new Uint8Array(await res.arrayBuffer())
        requireCurrent()
        return bytes
      },
    }),
    [port, projectId, urls, scope],
  )
  const upload = useCallback(
    async (file: File) => {
      if (active.current !== scope) return { error: 'The open model changed. Choose the picture again.' }
      if (!port) return { error: unavailableWords('Adding pictures to the project') }
      let res: Awaited<ReturnType<typeof port.upload>>
      try {
        res = await port.upload({ projectId, file })
      } catch (err) {
        console.error('[use-sheet-images] uploading a sheet picture failed', { projectId, err })
        return { error: "Couldn't reach the app to upload the picture. Check your connection and try again." }
      }
      if (res.status === 403) return { error: "You can't add files to this project's workspace; ask a project lead." }
      try {
        const body = await readAnswer(res, uploadReply, 'upload the picture')
        const [first] = body.results
        return first.ok ? { fileId: first.id } : { error: first.error ?? body.error ?? 'The picture upload failed.' }
      } catch (err) {
        return { error: !res.ok && err instanceof Error ? err.message : "Couldn't confirm the upload. Check the project's files before trying again." }
      }
    },
    [port, projectId, scope],
  )
  return { url, errors: missing.size ? new Map([...errors, ...missing]) : errors, source, upload }
}
