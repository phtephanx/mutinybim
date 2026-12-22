import type { EditorHost } from '@permitzip/bim-editor-host'
import type { MaterialDef, VisualAssetDef } from '@permitzip/bim-kernel'
import { useState, useSyncExternalStore } from 'react'
import type { GlbAssetSubmission } from './GlbUploadSection'
import type { AuthoredMaterialSubmission } from './MaterialAuthorDialog'

/**
 * What a person added to the library server on this page, and which of it the
 * server didn't save. The library panel unmounts whenever the Library closes,
 * so this lives with the editor's host: an item stays usable, and can be sent
 * again, until the page goes away.
 */

export type LibrarySubmission =
  | { readonly kind: 'material'; readonly submission: AuthoredMaterialSubmission }
  | { readonly kind: 'asset'; readonly submission: GlbAssetSubmission }

export type UnsavedLibraryItem = LibrarySubmission & {
  readonly reason: string
  /** The server said no, so only a corrected item can be saved. */
  readonly refused: boolean
  readonly forbidden: boolean
}

interface AddedItems {
  /** Saved or not. These win over the server's own list until it is read after the save. */
  readonly materials: ReadonlyMap<string, MaterialDef>
  readonly assets: ReadonlyMap<string, VisualAssetDef>
  readonly unsaved: ReadonlyMap<string, UnsavedLibraryItem>
  readonly saving: ReadonlyMap<string, Promise<unknown>>
}

export const libraryItemKey = ({ kind, submission }: LibrarySubmission): string =>
  JSON.stringify([kind, submission.scope, kind === 'material' ? submission.material.id : submission.asset.id])

export const libraryItemName = ({ kind, submission }: LibrarySubmission): string =>
  kind === 'material' ? submission.material.name : submission.asset.name

function put<T>(map: ReadonlyMap<string, T>, key: string, value: T | undefined): ReadonlyMap<string, T> {
  const next = new Map(map)
  if (value === undefined) next.delete(key)
  else next.set(key, value)
  return next
}

export class AddedLibraryItems {
  private state: AddedItems = { materials: new Map(), assets: new Map(), unsaved: new Map(), saving: new Map() }
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly get = (): AddedItems => this.state

  /** Keep the draft key for retries, but display the confirmed definition and ID. */
  saved(key: string, item: LibrarySubmission): void {
    this.show(key, item, undefined)
  }

  /** The server listed `rows`, asked for at `before`: what was saved by then is in its own list now, perhaps changed since. */
  listed(kind: 'materials' | 'assets', rows: readonly { readonly id: string }[], before: AddedItems): void {
    const ids = new Set(rows.map((row) => row.id))
    const current: ReadonlyMap<string, MaterialDef | VisualAssetDef> = this.state[kind]
    for (const [key, item] of before[kind]) {
      if (ids.has(item.id) && !before.unsaved.has(key) && current.get(key) === item) this.remove(key)
    }
  }

  failed(item: UnsavedLibraryItem): void {
    this.show(libraryItemKey(item), item, item)
  }

  remove(key: string): void {
    const { materials, assets, unsaved } = this.state
    this.update({ materials: put(materials, key, undefined), assets: put(assets, key, undefined), unsaved: put(unsaved, key, undefined) })
  }

  /** One save per item at a time, so an older version can't land on top of a newer one. */
  async save<T>(key: string, send: () => Promise<T>): Promise<T> {
    const before = this.state.saving.get(key)
    const mine = (async () => {
      await before?.catch(() => undefined)
      return send()
    })()
    this.update({ saving: put(this.state.saving, key, mine) })
    try {
      return await mine
    } finally {
      if (this.state.saving.get(key) === mine) this.update({ saving: put(this.state.saving, key, undefined) })
    }
  }

  private show(key: string, item: LibrarySubmission, unsaved: UnsavedLibraryItem | undefined): void {
    // Never expose a card when the server denies permission to add it.
    this.update({
      ...(item.kind === 'material'
        ? { materials: put(this.state.materials, key, unsaved?.forbidden ? undefined : item.submission.material) }
        : { assets: put(this.state.assets, key, unsaved?.forbidden ? undefined : item.submission.asset) }),
      unsaved: put(this.state.unsaved, key, unsaved),
    })
  }

  private update(patch: Partial<AddedItems>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
}

const byOwner = new WeakMap<object, Map<string, AddedLibraryItems>>()

function itemsOf(owner: object, server: string): AddedLibraryItems {
  const byServer = byOwner.get(owner) ?? new Map<string, AddedLibraryItems>()
  byOwner.set(owner, byServer)
  const store = byServer.get(server) ?? new AddedLibraryItems()
  byServer.set(server, store)
  return store
}

/** The items added to the library `server` on this host, or in this component where there is no host. */
export function useAddedLibraryItems(host: EditorHost | null, server: string | null) {
  const [own] = useState(() => ({}))
  const store = itemsOf(host ?? own, server ?? '')
  return { store, ...useSyncExternalStore(store.subscribe, store.get, store.get) }
}
