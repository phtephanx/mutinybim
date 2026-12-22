import { BRANCH_SEPARATOR, branchModelId, isBranchId } from '@permitzip/bim-kernel'
import type {
  EditorHost,
  EditorDrawingSetsPort,
  EditorUnderlaysPort,
  EditorLocation,
  EditorModelMembersPort,
  EditorPreferenceState,
  EditorPreferences,
  EditorPreferenceValue,
  EditorRouter,
  EditorResponsibilitiesPort,
  EditorIfcExportPort,
  EditorIfcImportPort,
  EditorLinkedModelsPort,
  EditorReferenceInfo,
  EditorReferencesPort,
} from '@permitzip/bim-editor-host'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { createLocalDataHost, type LocalFirmPartsPort } from './local-data'
import { createLocalShellHost } from './local-shell'
import { sonnerNotifier } from './sonner-notifier'

// The standalone host's whole surface. It imports the kernel, so it is its own entry
// (`@permitzip/bim-editor/host/local`), never part of `@permitzip/bim-editor/host`.
export { createLocalDataHost, jsonAnswer, type LocalDataHostOptions, type LocalFirmPartsPort } from './local-data'
export { createBrowserIfcExport, type BrowserIfcExportOptions } from './browser-ifc-export'
export { CONNECT_AGENT_DOC_HREF, MUTINYBIM_REPOSITORY_URL, createLocalShellHost, type LocalShellHostOptions } from './local-shell'
export { sonnerNotifier }

/**
 * The standalone host: one person on this computer, the local model server,
 * no built-in agent. Outside AIs connect to the model
 * through the tool server, not through the editor.
 */
export interface LocalEditorHostOptions {
  readonly partPreview?: boolean
  /** Trusted decoder directories for Draco geometry and KTX2 textures. */
  readonly visualAssetDecoderConfig?: EditorHost['shell']['visualAssetDecoderConfig']
  /** The authority issued this tab a native session and serves model memberships. */
  readonly nativeMembership?: boolean
  readonly requireWriteGrant?: boolean
  /** True when running against the local dev server that serves /api/dev/proposals. */
  readonly devProposalQueue?: boolean
  /** Seed Showcase demo records (Change Orders, reference price books, responsibilities). Must stay false for real projects. */
  readonly showcaseSeed?: boolean
  /** The local model server's WebSocket address, e.g. `ws://127.0.0.1:3095/sync`. */
  readonly authorityUrl: string
  readonly userId?: string
  readonly displayName?: string
  /** What the local model server accepts; the in-process dev server accepts anything. */
  readonly token?: string | null
  /** The local host's versioned parts catalog, when connected. */
  readonly firmParts?: LocalFirmPartsPort
  /** Print and issue to local files, when the standalone server supplies storage. */
  readonly drawingSets?: EditorDrawingSetsPort
  /** Export IFC, when the app offers it: `createBrowserIfcExport()` writes the file in this browser from the saved model. */
  readonly ifcExport?: EditorIfcExportPort
  readonly underlays?: EditorUnderlaysPort
  /** Link IFC files from this computer, when the standalone server keeps them: the panel's port, the 3D files, and what a session loads. */
  readonly linked?: {
    readonly linkedModels: EditorLinkedModelsPort
    readonly references: EditorReferencesPort
    /** Propose changes from a linked model, when the standalone server lands imports on its branches. */
    readonly ifcImport?: EditorIfcImportPort
    sessionReferences(projectId: string, signal?: AbortSignal): Promise<readonly EditorReferenceInfo[]>
  }
  /** Where to connect missing services (for example, "Settings › Integrations"). Leave null if only an AI assistant can be connected. */
  readonly connectHint?: string | null
}

const SERVER_LOCATION: EditorLocation = { pathname: '/', search: '' }
const LOCATION_CHANGED = 'mutinybim:location'

let cachedKey = ''
let cachedLocation: EditorLocation = SERVER_LOCATION

function currentLocation(): EditorLocation {
  const { pathname, search } = window.location
  const key = `${pathname}?${search}`
  if (key !== cachedKey) {
    cachedKey = key
    cachedLocation = { pathname, search: search.startsWith('?') ? search.slice(1) : search }
  }
  return cachedLocation
}

function subscribeLocation(listener: () => void): () => void {
  window.addEventListener('popstate', listener)
  window.addEventListener(LOCATION_CHANGED, listener)
  return () => {
    window.removeEventListener('popstate', listener)
    window.removeEventListener(LOCATION_CHANGED, listener)
  }
}

/** The browser's own history, for a page that is not inside a framework router. */
export const historyRouter: EditorRouter = {
  useLocation() {
    return useSyncExternalStore(subscribeLocation, currentLocation, () => SERVER_LOCATION)
  },
  push(href) {
    window.history.pushState(null, '', href)
    window.dispatchEvent(new Event(LOCATION_CHANGED))
  },
  replace(href) {
    window.history.replaceState(null, '', href)
    window.dispatchEvent(new Event(LOCATION_CHANGED))
  },
}

type Stored = Readonly<Record<string, EditorPreferenceValue | undefined>>

/** Preferences for this tab only: the standalone app has one local person and nothing to sign in to. */
export function memoryPreferences(): EditorPreferences {
  const namespaces = new Map<string, Stored>()
  const listeners = new Set<() => void>()
  const EMPTY: Stored = {}
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  return {
    usePreferences<T extends Record<string, EditorPreferenceValue | undefined>>(namespace: string, defaults: T): EditorPreferenceState<T> {
      const stored = useSyncExternalStore(subscribe, () => namespaces.get(namespace) ?? EMPTY, () => EMPTY)
      const set = useCallback(
        async <K extends keyof T & string>(key: K, value: T[K]) => {
          namespaces.set(namespace, { ...(namespaces.get(namespace) ?? EMPTY), [key]: value })
          for (const listener of listeners) listener()
        },
        [namespace],
      )
      return useMemo(() => ({ values: { ...defaults, ...stored } as T, loaded: true, set }), [defaults, stored, set])
    },
  }
}

function nativeModelMembers(authorityUrl: string, token: string): EditorModelMembersPort {
  const origin = new URL(authorityUrl)
  if (origin.protocol === 'wss:') origin.protocol = 'https:'
  else if (origin.protocol === 'ws:') origin.protocol = 'http:'
  const address = (modelId: string) => new URL('/models/' + encodeURIComponent(modelId) + '/members', origin)
  const auth = { Authorization: 'Bearer ' + token }
  return {
    read(modelId, personId, signal) {
      const url = address(modelId)
      if (personId !== undefined) url.searchParams.set('personId', personId)
      return fetch(url, { headers: auth, signal, credentials: 'omit', cache: 'no-store', redirect: 'error' })
    },
    change(modelId, input) {
      return fetch(address(modelId), { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(input), credentials: 'omit', cache: 'no-store', redirect: 'error' })
    },
  }
}

function devMergePort(userId: string): Pick<EditorResponsibilitiesPort, 'merges' | 'proposeMerge' | 'decideMergePart' | 'recordLanded'> {
  const send = (projectId: string, request: unknown, signal?: AbortSignal) => fetch('/api/dev/merges', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal,
    body: JSON.stringify({ userId, projectId, request }),
  })
  return {
    merges: ({ projectId }, { signal }) => send(projectId, { action: 'list' }, signal),
    proposeMerge: ({ projectId, body }) => send(projectId, { action: 'propose', body }),
    decideMergePart: ({ projectId, proposalId, input }) => send(projectId, { action: 'decide', proposalId, input }),
    recordLanded: ({ projectId, proposalId, input }) => send(projectId, { action: 'record', proposalId, input }),
  }
}

export function createLocalEditorHost(options: LocalEditorHostOptions): EditorHost {
  const token = options.token === undefined ? 'local' : options.token
  const data = createLocalDataHost(options.firmParts, options.drawingSets, { showcaseSeed: options.showcaseSeed })
  const merges = options.devProposalQueue && data.responsibilities
    ? { responsibilities: { ...data.responsibilities, ...devMergePort(options.userId ?? 'local-user') } } : {}
  return {
    ...(options.partPreview ? {
      previewPartScript: async (source: string, values: Readonly<Record<string, number | string | boolean>>, signal: AbortSignal) => {
        const response = await fetch('/api/part-preview', {
          method: 'POST', signal, credentials: 'same-origin', redirect: 'error',
          headers: { 'content-type': 'application/json', 'x-part-user': options.userId ?? 'local-user' },
          body: JSON.stringify({ source, values }),
        })
        const result: unknown = await response.json()
        if (!response.ok && (!result || typeof result !== 'object' || !('error' in result))) throw new Error('Could not preview the script.')
        return result
      },
    } : {}),
    data: { ...data, ...merges, ...(options.underlays ? { underlays: options.underlays } : {}), ...(options.ifcExport ? { ifcExport: options.ifcExport } : {}),
      ...(options.linked ? { linkedModels: options.linked.linkedModels, references: options.linked.references, ...(options.linked.ifcImport ? { ifcImport: options.linked.ifcImport } : {}) } : {}), ...(options.nativeMembership && options.token
      ? { modelMembers: nativeModelMembers(options.authorityUrl, options.token) } : {}) },
    shell: createLocalShellHost({ visualAssetDecoderConfig: options.visualAssetDecoderConfig }),
    identity: { userId: options.userId ?? 'local-user', displayName: options.displayName ?? 'You' },
    session: {
      async openConfig(modelRef, openOptions) {
        const branch = openOptions?.branch ?? null
        // A branch of this model lives on the same local model server under `<model>~<branch>`.
        const modelId = branch && isBranchId(branch) && !modelRef.includes(BRANCH_SEPARATOR) ? branchModelId(modelRef, branch) : modelRef
        // Linked models belong to the project, so every branch of it shows the same ones.
        const projectId = modelRef.includes(BRANCH_SEPARATOR) ? modelRef.slice(0, modelRef.indexOf(BRANCH_SEPARATOR)) : modelRef
        const references = options.linked ? await options.linked.sessionReferences(projectId, openOptions?.signal) : []
        return { references, authority: { url: options.authorityUrl, modelId } }
      },
      async getAccessToken() {
        return token
      },
    },
    router: historyRouter,
    links: { hrefFor: () => null },
    notify: sonnerNotifier,
    preferences: memoryPreferences(),
    capabilities: { hostName: 'this computer', connectHint: options.connectHint ?? null, requireWriteGrant: options.requireWriteGrant, ...(options.devProposalQueue ? { devProposalQueue: true } : {}), agentProjectId: 'local' },
  }
}
