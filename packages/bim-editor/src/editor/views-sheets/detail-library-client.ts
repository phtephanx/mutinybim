import { withModelStatePacks } from '@permitzip/bim-kernel/packs'
import { captureDetailAssembly, detailLocalState, detailSourceSchema, type CaptureProblem, type DetailLocalState, type DetailSource, type ModelState } from '@permitzip/bim-kernel'
import type { EditorDataAnswer, EditorFirmLibraryPort } from '@permitzip/bim-editor-host'
import {
  buildDetailAssemblyItem,
  builtinLibraryBundle,
  detailAssemblyItemSchema,
  detailSourceOf,
  detailItemHash,
  detailUpdateState,
  lookupDetailSource,
  reviseDetailItem,
  type DetailSourceLookup,
  type DetailUpdateState,
  newDetailItemId,
  type DetailAssemblyItem,
  type DetailLibraryLayer,
} from '@permitzip/bim-library'

/**
 * The editor's one way to read and write reusable details: through the host's
 * library port (the same one the schedule library uses), so a firm's or
 * project's details come from wherever the host keeps them. The editor never
 * keeps a detail store of its own.
 */

export interface DetailLibraryAccess {
  readonly port: EditorFirmLibraryPort | undefined
  /** The open project, so its own library scope is included. */
  readonly projectId: string
}

export interface LibraryScopeState {
  readonly id: string
  readonly kind: 'builtin' | 'firm' | 'project' | 'file'
  readonly name: string
  readonly canPublish: boolean
  /** Why it can't be saved to, in words. */
  readonly reason?: string
}

export interface LoadedDetailLibrary {
  readonly layers: readonly DetailLibraryLayer[]
  readonly scopes: readonly LibraryScopeState[]
  /** Things a person should know: a scope that could not be read, items whose drawing could not be fetched. */
  readonly notes: readonly string[]
}

const NONE: LoadedDetailLibrary = { layers: [], scopes: [], notes: [] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

async function bodyOf(answer: EditorDataAnswer): Promise<unknown> {
  try {
    return await answer.json()
  } catch {
    return null
  }
}

function messageOf(body: unknown, fallback: string): string {
  if (isRecord(body)) {
    if (typeof body.message === 'string') return body.message
    if (typeof body.error === 'string') return body.error
  }
  return fallback
}

/** One port call; a refusal or a thrown error becomes a plain `Error`, never an unhandled rejection. */
async function attempt(call: () => Promise<EditorDataAnswer>): Promise<EditorDataAnswer | Error> {
  try {
    return await call()
  } catch (err) {
    return err instanceof Error ? err : new Error('The library did not answer.')
  }
}

/** Resolve current permissions without fetching drawings just to show a save destination. */
export async function detailLibraryScopes(access: DetailLibraryAccess | undefined): Promise<LoadedDetailLibrary> {
  const port = access?.port
  if (!access || !port) return NONE
  const notes: string[] = []
  const scopeAnswer = await attempt(() => port.scopes({ projectId: access.projectId }))
  if (scopeAnswer instanceof Error || !scopeAnswer.ok) {
    return { layers: [], scopes: [], notes: [scopeAnswer instanceof Error ? scopeAnswer.message : 'The library could not be reached, so only built-in and add-on details are listed.'] }
  }
  const body = await bodyOf(scopeAnswer)
  const rawScopes = isRecord(body) && Array.isArray(body.scopes) ? body.scopes : []
  const rawCaps = isRecord(body) && Array.isArray(body.capabilities) ? body.capabilities : []
  const scopes: LibraryScopeState[] = rawScopes.flatMap((raw) => {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return []
    const kind = raw.kind === 'builtin' || raw.kind === 'firm' || raw.kind === 'project' || raw.kind === 'file' ? raw.kind : 'file'
    const cap = rawCaps.find((c): c is Record<string, unknown> => isRecord(c) && c.scope === raw.id)
    if (cap?.read !== true) return []
    return [{ id: raw.id, kind, name: raw.name, canPublish: kind !== 'builtin' && cap.publish === true, ...(typeof cap?.reason === 'string' ? { reason: cap.reason } : {}) }]
  })
  return { scopes, layers: [], notes }
}

/** Resolve drawings through the current host on every open. Credentials and grants can change even if item revisions do not. */
export async function loadDetailLibrary(access: DetailLibraryAccess | undefined, source?: Pick<DetailSource, 'scope' | 'itemId'>): Promise<LoadedDetailLibrary> {
  const port = access?.port
  if (!access || !port) return NONE
  const resolved = await detailLibraryScopes(access)
  const { scopes } = resolved
  const notes = [...resolved.notes]
  const layers: DetailLibraryLayer[] = []
  for (const scope of scopes) {
    if (scope.kind === 'builtin' || (source && scope.id !== source.scope)) continue
    const listed = await attempt(() => port.listOfType({ scope: scope.id, type: 'detail_assembly' }))
    if (listed instanceof Error || !listed.ok) {
      notes.push(`${scope.name} could not be read${listed instanceof Error ? `: ${listed.message}` : ''}.`)
      continue
    }
    const listBody = await bodyOf(listed)
    const summaries = isRecord(listBody) && Array.isArray(listBody.items) ? listBody.items : []
    const items: DetailAssemblyItem[] = []
    for (const raw of summaries) {
      if (!isRecord(raw) || typeof raw.id !== 'string' || raw.deprecated === true || (source && raw.id !== source.itemId)) continue
      const revision = typeof raw.revision === 'number' ? raw.revision : undefined
      if (!port.get) {
        notes.push(`${scope.name} lists "${typeof raw.name === 'string' ? raw.name : raw.id}", but this host cannot hand over its drawing.`)
        continue
      }
      const getOne = port.get.bind(port)
      const one = await attempt(() => getOne({ id: raw.id as string, ...(revision !== undefined ? { revision } : {}), projectId: access.projectId }))
      if (one instanceof Error || !one.ok) {
        notes.push(`"${typeof raw.name === 'string' ? raw.name : raw.id}" in ${scope.name} could not be read.`)
        continue
      }
      const oneBody = await bodyOf(one)
      const stored = isRecord(oneBody) ? oneBody.item : undefined
      const parsed = isRecord(stored) && stored.scope === scope.id && stored.type === 'detail_assembly' ? detailAssemblyItemSchema.safeParse(stored.body) : null
      if (!parsed?.success || parsed.data.id !== raw.id || (revision !== undefined && parsed.data.revision !== revision) ||
        (raw.contentHash && parsed.data.contentHash !== raw.contentHash)) {
        notes.push(`"${typeof raw.name === 'string' ? raw.name : raw.id}" in ${scope.name} is not a valid detail, so it is not listed.`)
        continue
      }
      items.push(parsed.data)
    }
    layers.push({ scope: { id: scope.id, kind: scope.kind, name: scope.name }, items })
  }
  return { layers, scopes, notes }
}

export interface SaveDetailForm {
  readonly name: string
  readonly discipline: string
  readonly category: string
  readonly description?: string
  readonly defaultScale?: number
  /** The scope to save into. */
  readonly scope: LibraryScopeState
}

export type SaveDetailOutcome =
  | { readonly ok: true; readonly itemId: string; readonly scopeName: string; readonly notices: readonly string[] }
  | { readonly ok: false; readonly message: string; readonly unsupported?: readonly CaptureProblem[] }

/** Every id a new detail must not reuse: items in every scope, the built-in ones and the add-ons' registered assemblies. */
async function takenIds(access: DetailLibraryAccess, scopes: readonly LibraryScopeState[]): Promise<Set<string>> {
  const taken = new Set<string>()
  for (const raw of builtinLibraryBundle().detailAssemblies ?? []) {
    const id = isRecord(raw) ? raw.id : undefined
    if (typeof id === 'string') taken.add(id)
  }
  const port = access.port
  if (!port) return taken
  for (const scope of scopes) {
    const listed = await attempt(() => port.listOfType({ scope: scope.id, type: 'detail_assembly' }))
    if (listed instanceof Error || !listed.ok) continue
    const body = await bodyOf(listed)
    for (const raw of isRecord(body) && Array.isArray(body.items) ? body.items : []) if (isRecord(raw) && typeof raw.id === 'string') taken.add(raw.id)
  }
  return taken
}

/**
 * Saves the drawn detail view as a new reusable detail in `form.scope`: a new
 * item id (never one in use, so nothing is overwritten), revision 1. Refuses,
 * naming the items, when the drawing holds something a reusable detail cannot
 * carry.
 */
export async function saveReusableDetail(access: DetailLibraryAccess, model: ModelState, viewId: string, form: SaveDetailForm, allScopes: readonly LibraryScopeState[]): Promise<SaveDetailOutcome> {
  const port = access.port
  if (!port) return { ok: false, message: 'There is no library to save to here. Open the project where a firm or project library is connected.' }
  if (!form.scope.canPublish) return { ok: false, message: form.scope.reason ?? `${form.scope.name} can't be saved to.` }
  const name = form.name.trim()
  if (!name) return { ok: false, message: 'Give the detail a name.' }
  const captured = captureDetailAssembly(model, viewId, {
    id: 'pending',
    name,
    discipline: form.discipline,
    category: form.category,
    ...(form.description ? { description: form.description } : {}),
    ...(form.defaultScale !== undefined ? { defaultScale: form.defaultScale } : {}),
  })
  if (!captured.ok) return { ok: false, message: captured.message, unsupported: captured.unsupported }
  const current = await detailLibraryScopes(access)
  const allowed = (scope: LibraryScopeState) => scope.id === form.scope.id && scope.kind === form.scope.kind && scope.canPublish
  if (!allScopes.some(allowed) || !current.scopes.some(allowed)) return { ok: false, message: 'This destination is no longer writable. Reopen the library and choose a destination.' }
  const id = newDetailItemId(form.scope, name, await takenIds(access, current.scopes))
  let item: DetailAssemblyItem
  try {
    item = buildDetailAssemblyItem({ id, name, discipline: form.discipline, category: form.category, ...(form.description ? { description: form.description } : {}), ...(form.defaultScale !== undefined ? { defaultScale: form.defaultScale } : {}), definition: captured.definition })
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'The detail could not be prepared.' }
  }
  const answer = await attempt(() => port.publish({ scope: form.scope.id, item: { type: 'detail_assembly', body: item }, baseRevision: 0 }))
  if (answer instanceof Error) return { ok: false, message: answer.message }
  const body = await bodyOf(answer)
  if (answer.ok && isRecord(body) && body.ok === true) return { ok: true, itemId: id, scopeName: form.scope.name, notices: captured.notices }
  return { ok: false, message: messageOf(body, `${form.scope.name} did not accept the detail.`) }
}

/** Where a placed detail stands against the library, read fresh. */
export interface DetailStanding {
  readonly source: DetailSource
  readonly canPublish: boolean
  readonly local: DetailLocalState
  readonly lookup: DetailSourceLookup
  readonly update: DetailUpdateState
  /** Things a person should know about reading the library (a scope that could not be read). */
  readonly notes: readonly string[]
}

/** Reads the library and works out the standing of one placed detail view. Reads only: nothing in the model or the library changes. */
export async function readDetailStanding(access: DetailLibraryAccess | undefined, model: ModelState, viewId: string): Promise<DetailStanding | null> {
  const local = withModelStatePacks(model, () => detailLocalState(model, viewId))
  if (local.state === 'none') return null
  const loaded = await loadDetailLibrary(access, local.source)
  const lookup = lookupDetailSource(loaded.layers, local.source, access?.port !== undefined && loaded.notes.length === 0)
  const canPublish = loaded.scopes.some((scope) => scope.id === local.source.scope && scope.canPublish)
  return { source: local.source, canPublish, local, lookup, update: detailUpdateState(local.source, lookup, local), notes: loaded.notes }
}

export type RevisionOutcome =
  | { readonly ok: true; readonly source: DetailSource; readonly message: string }
  | { readonly ok: false; readonly message: string; readonly unsupported?: readonly CaptureProblem[] }

/**
 * Publishes the drawing in a placed detail as the next revision of the item it
 * came from. Refuses, in words, when the library has moved on since the copy
 * was placed (review the newer revision first), when the scope cannot be
 * written to, or when the drawing holds something a reusable detail cannot carry.
 * The library, not this code, assigns the revision number and refuses a stale base.
 */
export async function publishDetailRevision(access: DetailLibraryAccess, model: ModelState, viewId: string, isCurrent: () => boolean = () => true): Promise<RevisionOutcome> {
  const local = withModelStatePacks(model, () => detailLocalState(model, viewId))
  if (local.state === 'none') return { ok: false, message: 'This detail was not placed from a library item, so there is nothing to make a new revision of. Save it as a new reusable detail instead.' }
  const port = access.port
  if (!port) return { ok: false, message: 'There is no library to save to here.' }
  const loaded = await loadDetailLibrary(access, local.source)
  const scope = loaded.scopes.find((s) => s.id === local.source.scope)
  if (!scope) return { ok: false, message: 'The library this detail came from is not available here, so a new revision cannot be saved to it. Save it as a new reusable detail instead.' }
  if (!scope.canPublish) return { ok: false, message: scope.reason ?? `${scope.name} can't be saved to.` }
  const lookup = lookupDetailSource(loaded.layers, local.source, loaded.notes.length === 0)
  if (!lookup.found) return { ok: false, message: lookup.reason === 'missing' ? 'The library no longer holds this detail. Save it as a new reusable detail instead.' : 'The library could not be read, so nothing was saved.' }
  if (lookup.item.revision < local.source.revision || detailItemHash(lookup.item) !== local.source.contentHash) {
    return { ok: false, message: `The library already has revision ${lookup.item.revision} of this detail, and this copy was made from revision ${local.source.revision}. The versions differ. Review the library drawing first, so its changes are not overwritten.` }
  }
  if (local.state !== 'modified') return { ok: false, message: 'There are no local changes to publish.' }
  const captured = withModelStatePacks(model, () => captureDetailAssembly(model, viewId, { id: lookup.item.id, name: lookup.item.name, discipline: lookup.item.discipline ?? 'general', category: lookup.item.category ?? 'general' }))
  if (!captured.ok) return { ok: false, message: captured.message, unsupported: captured.unsupported }
  let next: DetailAssemblyItem
  let expected: DetailSource
  try {
    next = withModelStatePacks(model, () => reviseDetailItem(lookup.item, captured.definition))
    expected = withModelStatePacks(model, () => detailSourceSchema.parse(detailSourceOf({ ...next, revision: lookup.item.revision + 1 }, scope, captured.definition)))
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'The new revision could not be prepared.' }
  }
  const current = await detailLibraryScopes(access)
  if (!current.scopes.some((s) => s.id === scope.id && s.canPublish) || !isCurrent()) {
    return { ok: false, message: 'The drawing or its permissions changed. Check the revision again before saving.' }
  }
  const answer = await attempt(() => port.publish({ scope: scope.id, item: { type: 'detail_assembly', body: next }, baseRevision: lookup.item.revision }))
  if (answer instanceof Error) return { ok: false, message: answer.message }
  const body = await bodyOf(answer)
  if (!(answer.ok && isRecord(body) && body.ok === true)) return { ok: false, message: messageOf(body, `${scope.name} did not accept the new revision.`) }
  const after = await loadDetailLibrary(access, local.source)
  const found = lookupDetailSource(after.layers, local.source, after.notes.length === 0)
  if (!found.found || found.item.revision !== expected.revision || detailItemHash(found.item) !== expected.contentHash) {
    return { ok: false, message: 'The library accepted the save, but its current revision could not be confirmed. This copy was not relinked. Check the library before retrying.' }
  }
  const message = `Saved as revision ${found.item.revision} of "${found.item.name}" in ${found.scope.name}.`
  return { ok: true, source: expected, message: [message, ...captured.notices].join(' ') }
}
