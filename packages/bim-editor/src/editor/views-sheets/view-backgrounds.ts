'use client'

import { useEffect, useMemo, useState } from 'react'
import { isReadonlyArray, isReferencePlan, modelLevels, sheetViewports, type ModelState, type Sheet, type Level, type SheetReference, type ViewBackgrounds, type ViewElement } from '@permitzip/bim-kernel'
import { getDeviceBudgets } from '@permitzip/bim-viewer-3d/startup'
import type { EditorDataHost } from '@permitzip/bim-editor-host'
import { backgroundCutFor, sheetReferenceOf, type BackgroundCutContext, type ViewBackgroundCut } from '../../contracts/building-model/view-background-request'

/**
 * Linked-model backgrounds for the drawing views on screen: each plan's cut of
 * the linked models at its level, each section's cut along its line, fetched
 * once per distinct cut and shared by the sheet canvas, the printed preview
 * and Print PDF (the server caches the cut; this keeps the answer per tab).
 *
 * A cut takes the server about 1.6 s per view on a large architect's floor
 * (scripts/perf/mutinybim/linked-background-switch.ts), so:
 *  - `useWarmViewBackgrounds` cuts every drawing view's background one at a
 *    time once the model is open, and opening a sheet reads them from this tab;
 *  - while a view's settings change (cut height, leaving small things out) it
 *    keeps drawing the background it had until the new cut arrives.
 */

export interface BackgroundNote {
  readonly referenceId: string
  readonly label: string
  readonly reason: string
  /** The linked model's levels could not be told apart from the view's: the person picks one, kept on the level for that link. */
  readonly levelChoice?: { readonly linkId: string; readonly level: string; readonly options: readonly string[] }
}

export type BackgroundState =
  | { readonly state: 'loading' }
  /** The view's settings changed: the previous background still draws while the new cut is made. */
  | { readonly state: 'updating'; readonly drawn: readonly string[] }
  | {
      readonly state: 'ready'
      readonly drawn: readonly string[]
      readonly notes: readonly BackgroundNote[]
      /** The linked models drew something under the view's previous settings and nothing under these. */
      readonly leftNothing: boolean
    }
  | { readonly state: 'error'; readonly message: string }

interface Answer {
  readonly references: readonly SheetReference[]
  readonly drawn: readonly string[]
  readonly notes: readonly BackgroundNote[]
}

function isLevelChoice(value: unknown): value is NonNullable<BackgroundNote['levelChoice']> {
  if (typeof value !== 'object' || value === null || !('linkId' in value) || !('level' in value) || !('options' in value)) return false
  return typeof value.linkId === 'string' && typeof value.level === 'string' && Array.isArray(value.options) && value.options.every((o: unknown) => typeof o === 'string')
}

function isNote(value: unknown): value is BackgroundNote {
  if (typeof value !== 'object' || value === null || !('referenceId' in value) || !('label' in value) || !('reason' in value)) return false
  return !('levelChoice' in value) || value.levelChoice === undefined || isLevelChoice(value.levelChoice)
}

type ViewBackgroundsPort = EditorDataHost['viewBackgrounds']

/** A host with no linked-model cuts draws no linked models under any view (it serves no linked models to cut). */
const NO_BACKGROUND: Answer = { references: [], drawn: [], notes: [] }

async function fetchBackgrounds(port: ViewBackgroundsPort, projectId: string, req: ViewBackgroundCut): Promise<Answer> {
  if (!port) return NO_BACKGROUND
  const res = await port.cut({ projectId, request: req })
  const body: unknown = await res.json()
  if (!res.ok) {
    const message = typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : `HTTP ${res.status}`
    throw new Error(message)
  }
  const backgrounds = typeof body === 'object' && body !== null && 'backgrounds' in body && isReadonlyArray(body.backgrounds) ? body.backgrounds : []
  const skipped = typeof body === 'object' && body !== null && 'skipped' in body && isReadonlyArray(body.skipped) ? body.skipped : []
  const references: SheetReference[] = []
  const drawn: string[] = []
  for (const b of backgrounds) {
    const plan: unknown = typeof b === 'object' && b !== null && 'plan' in b ? b.plan : null
    if (!isReferencePlan(plan)) continue
    references.push(sheetReferenceOf(plan))
    drawn.push(typeof b === 'object' && b !== null && 'label' in b ? String(b.label) : plan.id)
  }
  return { references, drawn, notes: skipped.filter(isNote) }
}

/** Line segments a background draws (0: nothing of the linked models shows). */
export function backgroundSegmentCount(references: readonly SheetReference[]): number {
  let n = 0
  for (const r of references) {
    for (const l of r.plan.layers) n += l.segments.length
    n += r.plan.labels.length
  }
  return n
}

/** Cut answers this tab holds, per project and cut, newest last; bounded so linked-model cuts don't accumulate indefinitely. */
export const CACHE_MAX = 16
/** Cap eager background pre-warming so large projects (50+ views) don't saturate tab RAM on open. */
export const WARM_MAX = 8
interface CachedCut {
  readonly keepKey: string
  readonly pending: Promise<Answer>
  answer?: Answer
}
const cache = new Map<string, CachedCut>()
/** Only mounted views with failed cuts listen for a successful retry from the print path. */
const recoveries = new Set<(key: string, answer: Answer) => void>()

// A new host may have different access to the same project, or no cut port.
// Scope the tab cache and mounted fallback together without retaining hosts.
const portIds = new WeakMap<NonNullable<ViewBackgroundsPort>, number>()
let nextPortId = 1
function portId(port: ViewBackgroundsPort): number {
  if (!port) return 0
  let id = portIds.get(port)
  if (id === undefined) {
    id = nextPortId++
    portIds.set(port, id)
  }
  return id
}

function cacheKey(port: ViewBackgroundsPort, projectId: string, key: string): string {
  return JSON.stringify([portId(port), projectId, key])
}

/** The answer for one cut: from this tab when held or on its way, otherwise asked once. A failure is forgotten so the next look asks again. */
export function backgroundForFrom(
  port: ViewBackgroundsPort,
  projectId: string,
  req: ViewBackgroundCut,
  key = JSON.stringify(req),
  projectReferenceIds?: readonly string[],
): Promise<Answer> {
  const k = cacheKey(port, projectId, key)
  const held = cache.get(k)
  if (held) {
    cache.delete(k)
    cache.set(k, held)
    return held.pending
  }
  // Keep the result on its own entry. A late response after eviction must
  // neither repopulate the cache nor delete a replacement for the same cut.
  const entry: CachedCut = {
    keepKey: `${projectId}|${key}`,
    pending: fetchBackgrounds(port, projectId, req).then(
      (answer) => {
        if (cache.get(k) !== entry) return answer
        // A partial HTTP 200 can still explain a failed cut on the canvas.
        // Release it just like an HTTP error so reopening or printing can retry.
        if (answer.notes.length || missingPlan(req, projectReferenceIds, answer)) cache.delete(k)
        else {
          entry.answer = answer
          for (const recover of recoveries) recover(k, answer)
        }
        return answer
      },
      (err: unknown) => {
        if (cache.get(k) === entry) cache.delete(k)
        throw err
      },
    ),
  }
  cache.set(k, entry)
  const maxEntries = getDeviceBudgets().viewBackgroundCacheMax
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next()
    if (oldest.done) break
    cache.delete(oldest.value)
  }
  return entry.pending
}

/** Forget every held cut (tests; a linked model's new version arrives as a new cut key anyway). */
export function clearViewBackgroundCache(): void {
  cache.clear()
}

/** Evict cached cuts not in `keepKeys` (called under live heap pressure to reclaim linked-model linework). */
export function pruneViewBackgroundCache(keepKeys?: ReadonlySet<string>): number {
  let evicted = 0
  for (const [key, entry] of cache) {
    if (keepKeys?.has(entry.keepKey)) continue
    cache.delete(key)
    evicted++
  }
  return evicted
}

function cutKey(req: ViewBackgroundCut, revision?: string) {
  return revision ? JSON.stringify([revision, req]) : JSON.stringify(req)
}

/** A returned plan can legitimately have zero lines. A missing plan is different. */
function missingPlan(req: ViewBackgroundCut, ids: readonly string[] | undefined, answer: Answer): string | undefined {
  if (req.kind !== 'plan' || !ids?.length) return undefined
  const accounted = new Set(req.excludeReferenceIds)
  for (const ref of answer.references) accounted.add(ref.plan.id)
  for (const note of answer.notes) accounted.add(note.referenceId)
  const missing = ids.some(id => !accounted.has(id))
  return missing ? 'A visible linked model did not return a plan. Reload and check the linked models.' : undefined
}

/** A linked cut may have failed even when the view inspector is closed. */
export function sheetBackgroundNotice(views: readonly ViewElement[], states: Readonly<Record<string, BackgroundState>>): string | undefined {
  for (const view of views) {
    const result = states[view.id]
    if (result?.state === 'error') return `${view.name} — Linked background unavailable. Reopen the view to retry. ${result.message}`
    if (result?.state !== 'ready') continue
    const skipped = result.notes[0]
    if (skipped) return `${view.name} — Missing linked background for ${skipped.label}. ${skipped.reason} Check the view properties.`
    if (result.leftNothing) return `${view.name} — No linked lines remain after the last change. Check the view properties.`
  }
  return undefined
}

/**
 * The canvas can show an empty or earlier cut while a new one loads. A PDF
 * must wait for the views of the revision being printed, which may differ
 * from the one on screen when edits are pending. Share each in-flight cut.
 */
export async function sheetPrintBackgrounds(
  port: ViewBackgroundsPort,
  projectId: string,
  model: ModelState,
  sheet: Sheet,
  context: Omit<BackgroundCutContext, 'elements'>,
): Promise<ViewBackgrounds> {
  if (!port && !context.projectReferenceIds?.length) return {}
  const levels = modelLevels(model)
  const backgrounds: Record<string, readonly SheetReference[]> = {}
  for (const { view } of sheetViewports(model, sheet)) {
    const req = backgroundCutFor(view, levels, [], { ...context, elements: model.elements })
    if (!req) continue
    try {
      const answer = await backgroundForFrom(port, projectId, req, cutKey(req, context.referenceRevision), context.projectReferenceIds)
      const skipped = answer.notes[0]
      if (skipped) throw new Error(`${skipped.label} — ${skipped.reason}`)
      const missing = missingPlan(req, context.projectReferenceIds, answer)
      if (missing) throw new Error(missing)
      backgrounds[view.id] = answer.references
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Try again.'
      throw new Error(`Could not print the linked background for “${view.name}”. ${reason}`)
    }
  }
  return backgrounds
}

const NO_LEVELS: readonly Level[] = []

type Slot = { readonly kind: 'ready'; readonly answer: Answer } | { readonly kind: 'error'; readonly message: string }

/** Backgrounds keyed by view id for `views`, and each view's loading state. */
/** `levels`: the model's levels, so a plan's cut carries the linked levels a person chose for its level. */
export function useViewBackgroundsFrom(
  port: ViewBackgroundsPort,
  projectId: string,
  views: readonly ViewElement[],
  levels: readonly Level[] = NO_LEVELS,
  context?: BackgroundCutContext,
): { backgrounds: ViewBackgrounds; states: Readonly<Record<string, BackgroundState>> } {
  const elements = context?.elements
  const projectReferenceIds = context?.projectReferenceIds
  const keyed = useMemo(
    () =>
      views.flatMap((v) => {
        const req = backgroundCutFor(v, levels, [], elements || projectReferenceIds ? { elements, projectReferenceIds } : undefined)
        if (!req) return []
        const cut = cutKey(req, context?.referenceRevision)
        const scope = JSON.stringify([portId(port), projectId, context?.referenceRevision, v.id])
        return [{ viewId: v.id, req, cut, scope, key: cacheKey(port, projectId, cut) }]
      }),
    [views, levels, elements, projectReferenceIds, context?.referenceRevision, projectId, port],
  )
  const [slots, setSlots] = useState<Readonly<Record<string, Slot>>>(() => {
    const held: Record<string, Slot> = {}
    for (const { key } of keyed) {
      const answer = cache.get(key)?.answer
      if (answer) held[key] = { kind: 'ready', answer }
    }
    return held
  })
  /** Keep old cuts during view edits only. Never show an obsolete placement after source replacement. */
  const shown = useMemo(() => new Map<string, string>(), [])

  useEffect(() => {
    // Prune stale cut slots from previously visited views (or views where all linked models were hidden) so React state doesn't retain evicted backgrounds forever.
    const activeScopes = new Set<string>(keyed.map((entry) => entry.scope))
    for (const scope of [...shown.keys()]) {
      if (!activeScopes.has(scope)) shown.delete(scope)
    }
    const activeKeys = new Set<string>()
    for (const { scope, key } of keyed) {
      activeKeys.add(key)
      const previousKey = shown.get(scope)
      if (previousKey) activeKeys.add(previousKey)
    }
    setSlots((prev) => {
      let pruned = false
      for (const k of Object.keys(prev)) {
        if (!activeKeys.has(k)) {
          pruned = true
          break
        }
      }
      if (!pruned) return prev
      const next: Record<string, Slot> = {}
      for (const k of Object.keys(prev)) {
        if (activeKeys.has(k)) next[k] = prev[k]!
      }
      return next
    })
  }, [keyed, shown])

  useEffect(() => {
    let live = true
    for (const { req, key, cut } of keyed) {
      if (slots[key] || cache.get(key)?.answer) continue
      backgroundForFrom(port, projectId, req, cut, projectReferenceIds)
        .then((answer) => {
          if (live) setSlots((prev) => (prev[key]?.kind === 'ready' ? prev : { ...prev, [key]: { kind: 'ready', answer } }))
        })
        .catch((err: unknown) => {
          console.error('[useViewBackgrounds] linked-model background failed', { projectId, req, err })
          if (live) setSlots((prev) => ({ ...prev, [key]: { kind: 'error', message: err instanceof Error ? err.message : 'The linked models could not be cut for this view.' } }))
        })
    }
    return () => {
      live = false
    }
  }, [keyed, port, projectId, slots, projectReferenceIds])

  useEffect(() => {
    const failed = new Set<string>()
    for (const { key, req } of keyed) {
      const slot = slots[key]
      if (slot && (slot.kind === 'error' || slot.answer.notes.length || missingPlan(req, projectReferenceIds, slot.answer))) failed.add(key)
    }
    if (!failed.size) return
    const recover = (key: string, answer: Answer) => {
      if (failed.has(key)) setSlots(prev => ({ ...prev, [key]: { kind: 'ready', answer } }))
    }
    recoveries.add(recover)
    return () => { recoveries.delete(recover) }
  }, [keyed, slots, projectReferenceIds])

  const result = useMemo(() => {
    const backgrounds: Record<string, readonly SheetReference[]> = {}
    const states: Record<string, BackgroundState> = {}
    const slotOf = (key: string): Slot | undefined => {
      const held = cache.get(key)?.answer
      return slots[key] ?? (held ? { kind: 'ready', answer: held } : undefined)
    }
    for (const { viewId, scope, key, req } of keyed) {
      const slot = slotOf(key)
      const previousKey = shown.get(scope)
      const previous = previousKey && previousKey !== key ? slotOf(previousKey) : undefined
      if (slot?.kind === 'ready') {
        backgrounds[viewId] = slot.answer.references
        const missing = missingPlan(req, projectReferenceIds, slot.answer)
        if (missing) {
          states[viewId] = { state: 'error', message: missing }
          continue
        }
        const leftNothing = previous?.kind === 'ready' && backgroundSegmentCount(previous.answer.references) > 0 && backgroundSegmentCount(slot.answer.references) === 0
        states[viewId] = { state: 'ready', drawn: slot.answer.drawn, notes: slot.answer.notes, leftNothing }
      } else if (slot?.kind === 'error') {
        backgrounds[viewId] = previous?.kind === 'ready' ? previous.answer.references : []
        states[viewId] = { state: 'error', message: slot.message }
      } else if (previous?.kind === 'ready') {
        backgrounds[viewId] = previous.answer.references
        states[viewId] = { state: 'updating', drawn: previous.answer.drawn }
      } else {
        backgrounds[viewId] = []
        states[viewId] = { state: 'loading' }
      }
    }
    return { backgrounds, states }
  }, [keyed, slots, shown, projectReferenceIds])

  // Remember what each view drew, once its cut arrived; a later change keeps it on screen until the next one does.
  useEffect(() => {
    for (const { scope, key } of keyed) if (slots[key]?.kind === 'ready' || cache.get(key)?.answer) shown.set(scope, key)
  }, [keyed, slots, shown])

  return result
}

/** Cuts warmed per project in this tab, so a re-render never queues them twice. */
const warming = new Set<string>()

/**
 * Cut every drawing view's linked background once the model is open, one at
 * a time, starting when the browser is idle: opening a sheet then draws its
 * plans from this tab instead of waiting on the server. Never blocks the view.
 */
export function useWarmViewBackgroundsFrom(
  port: ViewBackgroundsPort,
  projectId: string,
  views: readonly ViewElement[],
  enabled = true,
  levels: readonly Level[] = NO_LEVELS,
  context?: BackgroundCutContext,
): void {
  const warmMax = getDeviceBudgets().viewBackgroundWarmMax
  const elements = context?.elements
  const projectReferenceIds = context?.projectReferenceIds
  const pending = useMemo(() => {
    if (warmMax <= 0) return []
    const cutContext = elements || projectReferenceIds ? { elements, projectReferenceIds } : undefined
    const seen = new Set<string>()
    const out: { readonly req: ViewBackgroundCut; readonly key: string }[] = []
    for (const v of views) {
      if (out.length >= warmMax) break
      const req = backgroundCutFor(v, levels, [], cutContext)
      if (!req) continue
      const key = cutKey(req, context?.referenceRevision)
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ req, key })
    }
    return out
  }, [views, levels, warmMax, elements, projectReferenceIds, context?.referenceRevision])

  useEffect(() => {
    if (!port || !enabled || pending.length === 0) return
    let stopped = false
    const run = async () => {
      for (const { req, key } of pending) {
        if (stopped) return
        const k = cacheKey(port, projectId, key)
        if (warming.has(k) || cache.has(k)) continue
        warming.add(k)
        try {
          await backgroundForFrom(port, projectId, req, key, projectReferenceIds)
        } catch (err) {
          console.error('[useWarmViewBackgrounds] warming a linked-model background failed (it is cut again when the view opens)', { projectId, req, err })
        } finally {
          warming.delete(k)
        }
      }
    }
    const start = () => {
      run().catch((err: unknown) => console.error('[useWarmViewBackgrounds] warming stopped', { projectId, err }))
    }
    const idle = typeof window !== 'undefined' && 'requestIdleCallback' in window ? window.requestIdleCallback(start, { timeout: 3000 }) : null
    const timer = idle === null ? setTimeout(start, 500) : null
    return () => {
      stopped = true
      if (idle !== null) window.cancelIdleCallback(idle)
      if (timer !== null) clearTimeout(timer)
    }
  }, [enabled, pending, port, projectId, projectReferenceIds])
}
