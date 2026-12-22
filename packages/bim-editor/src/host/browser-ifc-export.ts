import type { EditorDataAnswer, EditorIfcExportPort } from '@permitzip/bim-editor-host'
import type { ModelState } from '@permitzip/bim-kernel'
import type { IfcExportSummaryCounts, IfcExportView } from '../contracts/building-model/ifc-export-contract'
import { jsonAnswer } from './local-data'

/**
 * Export IFC for the open apps (the local demo and the web app): the IFC 4.3 writer runs in this browser on the
 * saved model the editor holds, the same writer a script's `documents.exportModel` with format "ifc" runs, and
 * nothing is uploaded. An imported part whose mesh file this tab hasn't loaded is written without a body, and noted. Each file is kept in this tab until it closes (the last few),
 * and is downloaded from there. The answer carries the review: what the file holds, the kinds of record it
 * left out with why, and the writer's notes.
 */

/** How many files one tab keeps per project; older ones are let go. */
const KEPT_PER_PROJECT = 5

const START_NEEDS_MODEL = 'This app writes the IFC file in your browser from the model open in the editor. Press Export IFC in the editor.'

interface KeptExport {
  readonly view: IfcExportView
  readonly blob: Blob | null
  url: string | null
}

export interface BrowserIfcExportOptions {
  /** Who the exports list as their author. */
  readonly byName?: string
  /** A fresh, dedicated file worker. Hosts without a worker keep the inline path. */
  readonly createWorker?: () => Worker
  /** The clock that stamps each file. Defaults to the system clock. */
  readonly now?: () => Date
}

function isModelState(value: unknown): value is ModelState {
  if (typeof value !== 'object' || value === null) return false
  const modelId: unknown = Reflect.get(value, 'modelId')
  const revision: unknown = Reflect.get(value, 'revision')
  const elements: unknown = Reflect.get(value, 'elements')
  return typeof modelId === 'string' && typeof revision === 'number' && typeof elements === 'object' && elements !== null
}

/** A file name a person's computer accepts, from the project's name. */
function fileStem(raw: string): string {
  return raw.normalize('NFKD').replace(/[^A-Za-z0-9._ -]/g, '').trim().replace(/\s+/g, '-').replace(/^[.-]+/, '').slice(0, 64) || 'building-model'
}

function countsOf(counts: Readonly<Record<string, number>>): IfcExportSummaryCounts {
  const n = (key: string) => counts[key] ?? 0
  return { storeys: n('storeys'), spaces: n('spaces'), zones: n('zones'), systems: n('systems'), circuits: n('circuits'), elements: n('elements'), planned: n('planned'), ports: n('ports') }
}

function newJobId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `ifc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function createBrowserIfcExport(options: BrowserIfcExportOptions = {}): EditorIfcExportPort {
  const now = options.now ?? (() => new Date())
  let busy = false
  const byProject = new Map<string, KeptExport[]>()
  const kept = (projectId: string) => byProject.get(projectId) ?? []
  const release = (entry: KeptExport) => {
    if (entry.url) URL.revokeObjectURL(entry.url)
    entry.url = null
  }

  return {
    async list({ projectId, modelId }) {
      return jsonAnswer({ exports: kept(projectId).filter((e) => e.view.modelId === modelId).map((e) => e.view) })
    },
    async start() {
      return jsonAnswer({ error: START_NEEDS_MODEL }, 409)
    },
    async download({ projectId, modelId, artifactId }): Promise<EditorDataAnswer> {
      const entry = kept(projectId).find((e) => e.view.modelId === modelId && e.view.file?.artifactId === artifactId)
      if (!entry?.blob) return jsonAnswer({ error: 'That IFC file is no longer kept in this tab. Export IFC again.' }, 404)
      entry.url ??= URL.createObjectURL(entry.blob)
      return jsonAnswer({ url: entry.url, expiresInSeconds: 0 })
    },
    async startFromModel({ projectId, modelId, model, project, isCurrent, signal }) {
      if (!isModelState(model) || model.modelId !== modelId) return jsonAnswer({ error: "The saved model isn't open in this editor. Reload, then export again." }, 409)
      if (busy) return jsonAnswer({ error: 'An IFC export is already running.' }, 409)
      const invalid = () => signal?.aborted || (isCurrent && !isCurrent())
      const outdated = () => jsonAnswer({ error: signal?.aborted ? 'Export cancelled.' : 'The saved model changed. Check the open branch and export again.' }, 409)
      if (invalid()) return outdated()
      const startedAt = now().toISOString()
      const jobId = newJobId()
      const name = project?.name.trim() || modelId
      const fileName = `${fileStem(project?.number ? `${project.number} ${name}` : name)}.ifc`
      const base = { jobId, modelId, revision: model.revision, startedAt, byName: options.byName ?? null, workspace: null }
      let entry: KeptExport
      busy = true
      try {
        const details = { id: projectId, name, ...(project?.number ? { number: project.number } : {}) }
        const write = async () => {
          if (options.createWorker) {
            const { writeIfcInWorker } = await import('./ifc-worker-client')
            const { fileSnapshot } = await import('./browser-file-worker')
            if (invalid()) return null
            return writeIfcInWorker(options.createWorker, { ...fileSnapshot(model), jobId, project: details, startedAt, fileName }, signal)
          }
          const { writeIfc } = await import('./write-ifc')
          return invalid() ? null : writeIfc(model, details, startedAt, fileName)
        }
        const result = await write()
        if (!result || invalid()) return outdated()
        const { bytes, row, schema } = result
        // Blob copies the bytes now: the download sends exactly the file the review describes.
        const blob = new Blob([bytes.buffer instanceof ArrayBuffer ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes)], { type: row.mediaType })
        entry = {
          blob,
          url: null,
          view: {
            ...base, status: 'ready', finishedAt: now().toISOString(), error: null,
            file: { artifactId: jobId, name: row.fileName, bytes: row.byteLength },
            counts: countsOf(row.counts), warnings: row.warnings.length,
            review: { schema, skipped: [...(row.skipped ?? [])], warnings: [...row.warnings] },
          },
        }
      } catch (err) {
        if (invalid()) return outdated()
        console.error('[browser-ifc-export] the IFC writer failed', err)
        const reason = err instanceof Error && err.message ? err.message : 'The IFC writer stopped for a reason it did not name.'
        entry = { blob: null, url: null, view: { ...base, status: 'failed', finishedAt: now().toISOString(), error: `${reason} No file was written.`, file: null, counts: null, warnings: 0 } }
      } finally {
        busy = false
      }
      const list = [entry, ...kept(projectId)]
      for (const old of list.slice(KEPT_PER_PROJECT)) release(old)
      byProject.set(projectId, list.slice(0, KEPT_PER_PROJECT))
      return jsonAnswer(entry.view)
    },
  }
}
