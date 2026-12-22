'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { visibleUnderlayLayerSet, type DrawingUnderlay } from '@permitzip/bim-kernel'
import type { EditorDataAnswer, EditorDataHost } from '@permitzip/bim-editor-host'
import { useOptionalEditorHost } from '@permitzip/bim-editor/host'
import { EditorServiceUnavailableError, unavailableWords } from '@permitzip/bim-editor/host/unavailable'
import { underlayRoutes, type UnderlayCandidate, type UnderlayPageInfo, type UnderlaySegment } from '../../contracts/bim/underlays/formats'

/**
 * The host side of underlays (`underlays` port): the project's workspace
 * drawings to pick from, and for a placed underlay its page picture and
 * linework. Every read goes through the host, which checks the person's
 * access each time.
 */

type UnderlaysPort = EditorDataHost['underlays']
const DRAWINGS = 'Drawings to trace over'
const NO_LINES: readonly UnderlaySegment[] = []

export type Loadable<T> = { readonly state: 'loading' } | { readonly state: 'error'; readonly message: string } | { readonly state: 'ready'; readonly value: T }

async function readJson<T>(url: string, request: () => Promise<EditorDataAnswer>, what: string): Promise<T> {
  const res = await request()
  const body: unknown = await res.json().catch((err: unknown) => {
    console.error('[use-underlays] reading the reply failed', { url, err })
    return null
  })
  if (!res.ok) throw new Error(underlayReplyMessage(res.status, body, what))
  return body as T
}

/** What a refused underlay request says to the person: access in plain words, otherwise the server's own reason. */
export function underlayReplyMessage(status: number, body: unknown, what: string): string {
  if (status === 401) return 'You’re signed out. Sign in again, then reopen the drawings.'
  if (status === 403) return 'You can’t see this project’s drawings. Ask the project lead to add you to the project.'
  const said = typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined
  return typeof said === 'string' && said.trim() !== '' ? said : `${what} didn’t load (error ${status}). Try again in a moment.`
}

/** The workspace drawings the person can place, newest first. `reload` after an upload. */
export function useUnderlayCandidatesFrom(port: UnderlaysPort, projectId: string, enabled: boolean): { readonly files: Loadable<readonly UnderlayCandidate[]>; readonly reload: () => void } {
  const capabilities = useOptionalEditorHost()?.capabilities ?? null
  const [files, setFiles] = useState<Loadable<readonly UnderlayCandidate[]>>({ state: 'loading' })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!enabled || !port) return
    let live = true
    setFiles({ state: 'loading' })
    readJson<{ files: UnderlayCandidate[] }>('underlay candidates', () => port.candidates({ projectId }), 'The drawings list')
      .then((r) => live && setFiles({ state: 'ready', value: r.files }))
      .catch((err: unknown) => {
        console.error('[use-underlays] listing drawings failed', { projectId, err })
        if (live) setFiles({ state: 'error', message: err instanceof Error ? err.message : String(err) })
      })
    return () => {
      live = false
    }
  }, [port, projectId, enabled, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { files: port ? files : { state: 'error', message: unavailableWords(DRAWINGS, capabilities) }, reload }
}

const UNDERLAY_CACHE_MAX = 24
const infoCache = new Map<string, Promise<UnderlayPageInfo>>()
const lineworkCache = new Map<string, Promise<readonly UnderlaySegment[]>>()

function setLru<T>(map: Map<string, T>, key: string, value: T, max = UNDERLAY_CACHE_MAX): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > max) {
    const oldest = map.keys().next()
    if (oldest.done) break
    map.delete(oldest.value)
  }
}

export function underlayPageInfoFrom(port: UnderlaysPort, projectId: string, fileId: string, page: number, fresh = false): Promise<UnderlayPageInfo> {
  if (!port) return Promise.reject(new EditorServiceUnavailableError(DRAWINGS))
  const url = underlayRoutes(projectId, fileId, page).info
  if (fresh) return readJson<UnderlayPageInfo>(url, () => port.pageInfo({ projectId, fileId, page }), 'The drawing page')
  const cached = infoCache.get(url)
  if (cached) {
    setLru(infoCache, url, cached)
    return cached
  }
  const p = readJson<UnderlayPageInfo>(url, () => port.pageInfo({ projectId, fileId, page }), 'The drawing page')
  p.catch(() => {
    if (infoCache.get(url) === p) infoCache.delete(url)
  })
  setLru(infoCache, url, p)
  return p
}

export function underlayLineworkFrom(port: UnderlaysPort, url: string): Promise<readonly UnderlaySegment[]> {
  if (!port) return Promise.reject(new EditorServiceUnavailableError(DRAWINGS))
  const cached = lineworkCache.get(url)
  if (cached) {
    setLru(lineworkCache, url, cached)
    return cached
  }
  const p = readJson<{ segments: UnderlaySegment[] }>(url, () => port.linework({ url }), 'The drawing linework').then((r) => r.segments)
  p.catch(() => {
    if (lineworkCache.get(url) === p) lineworkCache.delete(url)
  })
  setLru(lineworkCache, url, p)
  return p
}

/** Vector imports already carry their geometry. Keep coordinates in source units
 * so snapping and room detection apply calibration exactly once. */
function embeddedLinework(underlay: DrawingUnderlay): readonly UnderlaySegment[] | null {
  const { vectors } = underlay
  if (!vectors) return null
  const visible = visibleUnderlayLayerSet(underlay)
  const lines: UnderlaySegment[] = []
  for (const [x1, y1, x2, y2, layer] of vectors.segments) {
    if (!vectors.layers.length || visible.has(layer)) lines.push([x1, y1, x2, y2])
  }
  for (const [x1, y1, , x2, y2, , layer] of vectors.segments3d ?? []) {
    if (!vectors.layers.length || visible.has(layer)) lines.push([x1, y1, x2, y2])
  }
  return lines
}

export async function drawingLineworkFrom(port: UnderlaysPort, projectId: string, underlay: DrawingUnderlay): Promise<readonly UnderlaySegment[] | null> {
  const embedded = embeddedLinework(underlay)
  if (embedded) return embedded
  const info = await underlayPageInfoFrom(port, projectId, underlay.source.ref, underlay.source.page ?? 1)
  return info.lineworkUrl ? underlayLineworkFrom(port, info.lineworkUrl) : null
}

/** Embedded CAD and vector PDFs draw in the kernel's vector layer. They have no host page. */
export function useUnderlayPageFrom(port: UnderlaysPort, projectId: string, underlay: DrawingUnderlay | null): { readonly page: Loadable<UnderlayPageInfo> | null; readonly linework: readonly UnderlaySegment[] } {
  const [page, setPage] = useState<Loadable<UnderlayPageInfo>>({ state: 'loading' })
  const [linework, setLinework] = useState<readonly UnderlaySegment[]>([])
  const embedded = useMemo(() => underlay && embeddedLinework(underlay), [underlay])
  const ref = embedded ? null : underlay?.source.ref ?? null
  const pageNo = underlay?.source.page ?? 1
  useEffect(() => {
    if (!ref) return
    let live = true
    setPage({ state: 'loading' })
    setLinework([])
    underlayPageInfoFrom(port, projectId, ref, pageNo)
      .then((info) => {
        if (!live) return
        setPage({ state: 'ready', value: info })
        if (info.lineworkUrl)
          underlayLineworkFrom(port, info.lineworkUrl)
            .then((s) => live && setLinework(s))
            .catch((err: unknown) => console.error('[use-underlays] linework failed; tracing still works, without snapping to the drawing', { ref, err }))
      })
      .catch((err: unknown) => {
        console.error('[use-underlays] page info failed', { projectId, ref, err })
        if (live) setPage({ state: 'error', message: err instanceof Error ? err.message : String(err) })
      })
    return () => {
      live = false
    }
  }, [port, projectId, ref, pageNo])
  return ref ? { page, linework } : { page: null, linework: embedded ?? NO_LINES }
}
