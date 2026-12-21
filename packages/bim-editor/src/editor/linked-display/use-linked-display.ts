'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  REFERENCE_PRESET_LABEL,
  referenceDisplayPreset,
  referencePresetDisplay,
  withPens,
  referenceSurfaceOf,
  resolveCanvasDisplay,
  resolveReferenceDisplay,
  resolveViewProps,
  withCategoryDisplay,
  withHiddenLinkedElements,
  withReferenceDisplay,
  workingViewOf,
  type BimElement,
  type LineWeight,
  type LinkedModelDiscipline,
  type ReferenceCategoryDisplay,
  type ReferenceDisplay,
  type ReferenceDisplayPreset,
  type ReferenceSurface,
  type ResolvedReferenceDisplay,
  type Aabb3,
  type ViewElement,
} from '@permitzip/bim-kernel'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import { referenceTone } from '@permitzip/bim-viewer-3d/startup'
import { workingViewName } from '../views-sheets/use-crop-3d'
import { newId, type SubmitCommand } from '../views-sheets/types'

/**
 * How each linked model draws in whatever is open: the open view's own
 * setting, or in the free model your working 3D view's ("{3D - you}"), which
 * is made the first time you change one (crop off, so nothing else moves).
 * The live canvas follows it; drawings and prints read the same view props.
 * Without edit access a change still shows, in this tab only, and says so.
 */

export interface LinkedDisplayEntry {
  readonly stored: ReferenceDisplay | undefined
  readonly resolved: ResolvedReferenceDisplay
  readonly preset: ReferenceDisplayPreset | 'custom'
}

/** A refusal or a tab-only preview has already been explained by the host. */
type DisplaySaveResult = 'refused' | 'local' | void

export interface LinkedDisplay {
  /** Where changes are saved, in words ("this view", "your 3D view"). */
  readonly targetLabel: string
  readonly surface: ReferenceSurface
  readonly entry: (referenceId: string) => LinkedDisplayEntry
  readonly setPreset: (referenceId: string, label: string, preset: ReferenceDisplayPreset) => void
  readonly setTransparency: (referenceId: string, label: string, pct: number) => void
  readonly setVisible: (referenceId: string, label: string, visible: boolean) => void
  readonly setCategory: (referenceId: string, label: string, category: string, next: ReferenceCategoryDisplay | null) => DisplaySaveResult
  /** Drawings: the pen for the model's cut or beyond lines; null goes back to the drawing default. */
  readonly setPen: (referenceId: string, label: string, kind: 'cut' | 'beyond', pen: LineWeight | null) => void
  /** Hide (or show again) linked elements one by one, by IFC GlobalId; `'all'` with `hidden: false` shows every one. The rest of their category stays. */
  readonly setElementsHidden: (referenceId: string, label: string, globalIds: readonly string[] | 'all', hidden: boolean) => DisplaySaveResult
}

export interface LinkedDisplayReference {
  readonly id: string
  readonly discipline: LinkedModelDiscipline
}

interface Args {
  /** Project and branch hosting the canvas. The same view and link IDs may exist on another branch. */
  readonly scopeKey?: string
  readonly viewer: ModelViewer3D | null
  readonly references: readonly LinkedDisplayReference[]
  /** The view open in the canvas or as a drawing (null: the free model). */
  readonly openView: ViewElement | null
  readonly views: readonly ViewElement[]
  /** Optional model elements so bound view templates resolve cleanly via `resolveViewProps`. */
  readonly elements?: Readonly<Record<string, BimElement>>
  readonly userId: string
  readonly userName: string
  readonly canEdit: boolean
  readonly blockedReason: string
  readonly submit: SubmitCommand
  readonly notify: (message: string, kind?: 'info' | 'error') => void
  /** Optional synchronous cached bounds for a new working view's crop box (starts with crop off); never awaits the Fragments worker. */
  readonly cachedExtent?: () => Aabb3 | undefined
  /** @deprecated Never awaited on toggle (stalls the Fragments worker). Kept optional for caller compatibility. */
  readonly extent?: () => Promise<Aabb3 | undefined>
  /** Notified immediately on visibility toggles and view changes so in-flight loads abort on uncheck and lazy-start on check. */
  readonly onVisibilityChange?: (visibleIds: ReadonlySet<string>) => void
}

export function useLinkedDisplay(args: Args): LinkedDisplay {
  const { viewer, references, openView, views, elements, userId, userName, canEdit, blockedReason, submit, notify, cachedExtent, onVisibilityChange } = args
  const working = useMemo(() => workingViewOf(views, userId), [views, userId])
  const target = openView ?? working
  const targetKey = JSON.stringify([args.scopeKey, userId, openView?.id ?? null])
  const surface = referenceSurfaceOf(openView)
  const targetLabel = openView ? (openView.props?.workingFor ? 'your 3D view' : 'this view') : 'your 3D view'
  /** Changes kept in this tab only (no edit access), per what is open. */
  const [local, setLocal] = useState<Readonly<Record<string, ReferenceDisplay>>>({})
  /** Optimistic checkbox flips so toggling a linked model updates on the click frame before model round-trip. */
  const [pendingVisible, setPendingVisible] = useState<Readonly<Record<string, boolean>>>({})

  const effectiveTargetRefs = useMemo(
    () => (target ? (elements ? resolveViewProps(elements, target).props.references : target.props?.references) : undefined),
    [elements, target],
  )

  const discipline = useCallback((id: string): LinkedModelDiscipline => references.find((r) => r.id === id)?.discipline ?? 'architecture', [references])

  // A read-only preview must never enter a saved references map when access
  // changes. Ignore it immediately and discard it for later read-only sessions.
  useEffect(() => {
    if (canEdit) setLocal((prev) => Object.keys(prev).length ? {} : prev)
  }, [canEdit])
  const rawStored = useCallback(
    (id: string): ReferenceDisplay | undefined => (canEdit ? undefined : local[`${targetKey}:${id}`]) ?? effectiveTargetRefs?.[id],
    [canEdit, local, targetKey, effectiveTargetRefs],
  )

  const stored = useCallback(
    (id: string): ReferenceDisplay | undefined => {
      const base = rawStored(id)
      const pending = pendingVisible[`${targetKey}:${id}`]
      if (pending === undefined) return base
      return { ...(base ?? referencePresetDisplay('halftone')), visible: pending }
    },
    [rawStored, pendingVisible, targetKey],
  )

  // Clear optimistic pending overrides once resolved model state matches (or when switching views).
  useEffect(() => {
    setPendingVisible((prev) => {
      const entries = Object.entries(prev)
      if (entries.length === 0) return prev
      const prefix = `${targetKey}:`
      let changed = false
      const next: Record<string, boolean> = {}
      for (const [key, desired] of entries) {
        if (!key.startsWith(prefix)) {
          changed = true
          continue
        }
        const id = key.slice(prefix.length)
        const resolved = resolveReferenceDisplay(rawStored(id), surface, discipline(id)).visible
        if (resolved === desired) {
          changed = true
        } else {
          next[key] = desired
        }
      }
      return changed ? next : prev
    })
  }, [targetKey, rawStored, surface, discipline])

  // The canvas follows the view's display, resolved for the canvas (a drawing view's display applies when its live model is in the canvas).
  const tones = useMemo(() => references.map((r) => ({ id: r.id, tone: referenceTone(resolveCanvasDisplay(stored(r.id), surface, discipline(r.id))) })), [references, stored, surface, discipline])
  const notifyRef = useRef(notify)
  const onVisibilityChangeRef = useRef(onVisibilityChange)
  useEffect(() => {
    notifyRef.current = notify
    onVisibilityChangeRef.current = onVisibilityChange
  })
  useEffect(() => {
    if (references.length === 0) return
    const visibleIds = new Set<string>()
    for (const { id, tone } of tones) {
      if (tone.visible) visibleIds.add(id)
    }
    onVisibilityChangeRef.current?.(visibleIds)
  }, [references.length, tones])
  useEffect(() => {
    if (!viewer) return
    for (const { id, tone } of tones) {
      viewer.setReferenceTone(id, tone).catch((err: unknown) => {
        console.error('[useLinkedDisplay] applying the linked model display failed', { id, err })
        notifyRef.current("The linked model's display couldn't be applied in the canvas. Its printed drawing still follows the setting.", 'error')
      })
    }
  }, [viewer, tones])

  const emitVisibleWithOverride = useCallback(
    (overrideId?: string, overrideVisible?: boolean) => {
      if (!onVisibilityChangeRef.current || references.length === 0) return
      const visibleIds = new Set<string>()
      for (const r of references) {
        const vis =
          r.id === overrideId && overrideVisible !== undefined
            ? overrideVisible
            : resolveCanvasDisplay(stored(r.id), surface, discipline(r.id)).visible
        if (vis) visibleIds.add(r.id)
      }
      onVisibilityChangeRef.current(visibleIds)
    },
    [references, stored, surface, discipline],
  )

  const clearPending = useCallback((key: string) => {
    setPendingVisible((prev) => {
      if (!(key in prev)) return prev
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
  }, [])

  const save = useCallback(
    (id: string, next: ReferenceDisplay, label: string): DisplaySaveResult => {
      const key = `${targetKey}:${id}`
      const nextVis = next.visible
      if (nextVis !== undefined) {
        emitVisibleWithOverride(id, nextVis)
      }
      if (!canEdit) {
        clearPending(key)
        setLocal((prev) => ({ ...prev, [key]: next }))
        notify(`Showing it this way in this tab only. ${blockedReason}`, 'info')
        return 'local'
      }
      const currentResolvedVis = resolveReferenceDisplay(rawStored(id), surface, discipline(id)).visible
      const hasOptimisticVis = nextVis !== undefined && nextVis !== currentResolvedVis
      if (hasOptimisticVis) {
        setPendingVisible((prev) => (prev[key] === nextVis ? prev : { ...prev, [key]: nextVis }))
      }
      if (target) {
        const refusal = submit({ type: 'set_view_properties', viewId: target.id, props: { references: withReferenceDisplay(effectiveTargetRefs, id, next) } }, label)
        if (refusal) {
          if (hasOptimisticVis) {
            clearPending(key)
            emitVisibleWithOverride(id, currentResolvedVis)
          }
          notify(refusal, 'error')
          return 'refused'
        }
        return
      }
      // Create the working 3D view synchronously without awaiting `viewer.sceneExtentMm()` (which stalls on the Fragments worker).
      const camera = viewer?.camera3dState() ?? undefined
      const box = cachedExtent?.()
      const refusal = submit(
        {
          type: 'create_3d_view',
          viewId: newId('view'),
          name: workingViewName(userName, views),
          workingFor: userId,
          ...(camera ? { camera } : {}),
          ...(box ? { extent: box } : {}),
          cropView: false,
          showCropBox: false,
          references: { [id]: next },
        },
        label,
      )
      if (refusal) {
        if (hasOptimisticVis) {
          clearPending(key)
          emitVisibleWithOverride(id, currentResolvedVis)
        }
        notify(refusal, 'error')
        return 'refused'
      }
    },
    [
      canEdit,
      targetKey,
      emitVisibleWithOverride,
      clearPending,
      notify,
      blockedReason,
      rawStored,
      surface,
      discipline,
      target,
      effectiveTargetRefs,
      submit,
      viewer,
      cachedExtent,
      userName,
      views,
      userId,
    ],
  )

  return useMemo(() => makeLinkedDisplay({ targetLabel, surface, stored, discipline, save }), [targetLabel, surface, stored, discipline, save])
}

export function linkedDisplayEntry(stored: ReferenceDisplay | undefined, surface: ReferenceSurface, discipline: LinkedModelDiscipline): LinkedDisplayEntry {
  return { stored, resolved: resolveReferenceDisplay(stored, surface, discipline), preset: referenceDisplayPreset(stored) }
}

interface MakeArgs {
  readonly targetLabel: string
  readonly surface: ReferenceSurface
  readonly stored: (referenceId: string) => ReferenceDisplay | undefined
  readonly discipline: (referenceId: string) => LinkedModelDiscipline
  readonly save: (referenceId: string, next: ReferenceDisplay, undoLabel: string) => DisplaySaveResult
}

/** The panel controls over any store of linked model display (the canvas hook, or a view's properties). */
export function makeLinkedDisplay({ targetLabel, surface, stored, discipline, save }: MakeArgs): LinkedDisplay {
  const base = (id: string): ReferenceDisplay => stored(id) ?? referencePresetDisplay('halftone')
  return {
    targetLabel,
    surface,
    entry: (id) => linkedDisplayEntry(stored(id), surface, discipline(id)),
    setPreset: (id, label, preset) => save(id, withPens(referencePresetDisplay(preset), stored(id)), `show ${label} ${REFERENCE_PRESET_LABEL[preset].toLowerCase()}`),
    setTransparency: (id, label, pct) => save(id, { ...base(id), transparencyPct: Math.round(pct) }, `make ${label} ${Math.round(pct)}% see-through`),
    setVisible: (id, label, visible) => save(id, { ...base(id), visible }, `${visible ? 'show' : 'hide'} ${label}`),
    setCategory: (id, label, category, next) => save(id, withCategoryDisplay(base(id), category, next), `change how ${label} draws its ${categoryNoun(category)}`),
    setPen: (id, label, kind, pen) => {
      const key = kind === 'cut' ? 'cutPen' : 'beyondPen'
      const { [key]: _old, ...rest } = base(id)
      save(id, pen ? { ...rest, [key]: pen } : rest, `change ${label}'s ${kind === 'cut' ? 'cut' : 'beyond'} line weight`)
    },
    setElementsHidden: (id, label, globalIds, hidden) => {
      const count = globalIds === 'all' ? null : globalIds.length
      const what = count === null ? `every hidden element of ${label}` : count === 1 ? `an element of ${label}` : `${count} elements of ${label}`
      return save(id, withHiddenLinkedElements(stored(id), globalIds, hidden, { surface, discipline: discipline(id) }), `${hidden ? 'hide' : 'show'} ${what} in ${targetLabel}`)
    },
  }
}

/** "IFCWALL" → "walls", for undo labels. */
export function categoryNoun(category: string): string {
  return `${category.replace(/^IFC/, '').toLowerCase()}s`
}
