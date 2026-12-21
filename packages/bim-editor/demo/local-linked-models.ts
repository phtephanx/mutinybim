import type { EditorLinkedModelsPort, EditorReferenceInfo, EditorReferencesPort, EditorUploadHandle } from '@permitzip/bim-editor-host'

/**
 * Linked models in the local demo: IFC files linked from this computer, kept
 * and converted by the demo server (`packages/bim-devserver/src/linked-models.ts`).
 * Uploads go to the one address the server handed back; the page never names
 * a file on the server.
 */

const ROUTE = '/api/local/linked-models/'

/** Send the file to the server with progress; a cancelled upload rejects with an Error named `AbortError`. */
export type LinkedUploader = (address: string, file: Blob, onProgress: (fraction: number) => void) => EditorUploadHandle

function abortError(): Error {
  const err = new Error('Upload cancelled.')
  err.name = 'AbortError'
  return err
}

/** In a browser: XMLHttpRequest, the one way to see upload progress. */
const xhrUploader: LinkedUploader = (address, file, onProgress) => {
  const xhr = new XMLHttpRequest()
  const done = new Promise<void>((resolve, reject) => {
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total) }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve()
      let message = `The upload failed (HTTP ${xhr.status}).`
      try {
        const body: unknown = JSON.parse(xhr.responseText)
        if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') message = body.error
      } catch { /* keep the status message */ }
      reject(new Error(message))
    }
    xhr.onerror = () => reject(new Error("The upload didn't reach the local server. Is it still running?"))
    xhr.onabort = () => reject(abortError())
  })
  xhr.open('PUT', address)
  xhr.setRequestHeader('Content-Type', 'application/octet-stream')
  xhr.send(file)
  return { done, cancel: () => xhr.abort() }
}

/** Anywhere else (tests): fetch, with no progress until the end. */
function fetchUploader(fetcher: typeof fetch): LinkedUploader {
  return (address, file, onProgress) => {
    const controller = new AbortController()
    const done = (async () => {
      let res: Response
      try {
        res = await fetcher(address, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal: controller.signal })
      } catch (err) {
        if (controller.signal.aborted) throw abortError()
        throw err
      }
      if (!res.ok) {
        const body: unknown = await res.json().catch(() => null)
        throw new Error(typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string' ? body.error : `The upload failed (HTTP ${res.status}).`)
      }
      onProgress(1)
    })()
    return { done, cancel: () => controller.abort() }
  }
}

export interface DemoLinkedModels {
  readonly linkedModels: EditorLinkedModelsPort
  readonly references: EditorReferencesPort
  /** The linked models the session loads in 3D, for `openConfig`. */
  sessionReferences(projectId: string, signal?: AbortSignal): Promise<readonly EditorReferenceInfo[]>
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

function isReferenceInfo(v: unknown): v is EditorReferenceInfo {
  return isObject(v) && typeof v.id === 'string' && typeof v.label === 'string' && (v.discipline === 'architecture' || v.discipline === 'mep')
    && typeof v.bytes === 'number' && typeof v.url === 'string' && v.url.startsWith(ROUTE)
    && (v.ifcPlacement === null || (Array.isArray(v.ifcPlacement) && v.ifcPlacement.length === 4))
    && (v.versionIds === undefined || (Array.isArray(v.versionIds) && v.versionIds.every((id) => typeof id === 'string')))
}

export function createDemoLinkedModels(name: string, fetcher: typeof fetch = fetch, uploader?: LinkedUploader): DemoLinkedModels {
  const byName = name.slice(0, 60).trim() || 'You'
  const upload = uploader ?? (typeof XMLHttpRequest === 'undefined' ? fetchUploader(fetcher) : xhrUploader)
  const post = (action: string, body: unknown) =>
    fetcher(`${ROUTE}${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const get = (action: 'list' | 'references', projectId: string, signal?: AbortSignal) =>
    fetcher(`${ROUTE}${action}?projectId=${encodeURIComponent(projectId)}`, { signal, cache: 'no-store' })
  return {
    linkedModels: {
      list: ({ projectId }, { signal }) => get('list', projectId, signal),
      startUpload: ({ projectId, request }) => post('start-upload', { projectId, byName, request }),
      async putFile({ sourcePath, file }, onProgress) {
        // Only the server's own upload address, never one built from elsewhere.
        if (!/^upload\/[0-9a-f-]{36}$/.test(sourcePath)) throw new Error('The local server gave an upload address this page does not use.')
        return upload(`${ROUTE}${sourcePath}`, file, onProgress)
      },
      convert: ({ projectId, versionId }) => post('convert', { projectId, versionId }),
      update: ({ projectId, referenceId, patch }) => post('update', { projectId, referenceId, patch }),
      unlink: ({ projectId, referenceId }) => post('unlink', { projectId, referenceId }),
    },
    references: {
      bytes: ({ url }, options) => {
        if (!url.startsWith(ROUTE)) return Promise.resolve({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) })
        return fetcher(url, { signal: options?.signal, cache: 'no-store' })
      },
      // Mesh files (imported objects' exact shapes) the dev server keeps beside the linked files.
      meshFile: ({ digest }, options) => fetcher(`/api/local/mesh-files/${encodeURIComponent(digest)}`, { signal: options?.signal }),
      // Local links carry no Revit parameters (they set no `parametersSource`).
      read: async () => {
        const text = JSON.stringify({ available: false })
        return { ok: true, status: 200, json: async () => JSON.parse(text) as unknown, text: async () => text }
      },
    },
    async sessionReferences(projectId, signal) {
      const res = await get('references', projectId, signal)
      const body: unknown = await res.json().catch(() => null)
      if (!res.ok) throw new Error(isObject(body) && typeof body.error === 'string' ? body.error : `Loading the linked models failed (HTTP ${res.status}).`)
      if (!isObject(body) || !Array.isArray(body.references) || !body.references.every(isReferenceInfo)) throw new Error('The local server sent linked models this page does not understand.')
      return body.references
    },
  }
}
