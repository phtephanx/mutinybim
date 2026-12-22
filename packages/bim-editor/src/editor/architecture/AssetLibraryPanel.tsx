'use client'

import {
  allMaterialLayerSets,
  allMaterials,
  allVisualAssets,
  assemblyMissingLayerWords,
  assemblyThermalSummary,
  layerSetThicknessMm,
  materialOf,
  type AssemblyThermalSummary,
  type MaterialDef,
  type MaterialLayerSet,
  type VisualAssetBoundsMm,
  type VisualAssetDef,
} from '@permitzip/bim-kernel'
import { withPackSet, type PackSet } from '@permitzip/bim-kernel/packs'
import { getCachedVisualAssetThumbnail, renderVisualAssetThumbnail } from '@permitzip/bim-viewer-3d'
import { Box, Download, Layers, Palette, Plus, Search, Sparkles, Star, Trees, Upload, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { GlbUploadSection, type GlbAssetSubmission } from './GlbUploadSection'
import { MaterialAuthorDialog, type AuthoredMaterialSubmission } from './MaterialAuthorDialog'
import { UnsavedLibraryAlert } from './UnsavedLibraryAlert'
import {
  libraryItemKey,
  libraryItemName,
  useAddedLibraryItems,
  type LibrarySubmission,
  type UnsavedLibraryItem,
} from './added-library-items'
import { LibrarySaveError, loadLibraryAssets, loadLibraryMaterials, saveLibraryAsset, saveLibraryMaterial, uploadLibraryFile } from '../../contracts/bim/library/definitions-client'
import { useOptionalEditorHost } from '../../host/context'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '../../ui/card'
import { cn } from '../../ui/cn'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../ui/dialog'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../../ui/empty'
import { Input } from '../../ui/input'
import { Separator } from '../../ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs'

export type AssetLibraryTab = 'assets' | 'materials' | 'assemblies'

export type AssetLibraryDiscipline = string

const MM_PER_FOOT = 304.8

export interface AssetLibraryPanelProps {
  /** The workspace library supplies one tab bar shared with the part browser. */
  readonly integrated?: boolean
  /** Controlled active tab. When omitted, the panel manages its own tab state. */
  readonly activeTab?: AssetLibraryTab
  /** Initial active tab when uncontrolled (defaults to `'assets'`). */
  readonly defaultTab?: AssetLibraryTab
  /** Called when the user switches tabs. */
  readonly onTabChange?: (tab: AssetLibraryTab) => void
  /** Optional pack set override; defaults to the currently active kernel pack set. */
  readonly packSet?: PackSet
  /** Optional extra visual assets (e.g. hosted community catalog feeds). */
  readonly extraAssets?: readonly VisualAssetDef[]
  /** Optional extra PBR materials (e.g. hosted community catalog feeds). */
  readonly extraMaterials?: readonly MaterialDef[]
  /** Optional extra material layer assemblies. */
  readonly extraLayerSets?: readonly MaterialLayerSet[]
  /** True when a part is currently selected and can receive a visual asset. */
  readonly hasSelectedPart?: boolean
  /** Optional display label for the currently selected part. */
  readonly selectedPartLabel?: string | null
  /** True when an element is currently selected and can receive a PBR material. */
  readonly hasSelectedElement?: boolean
  /** Optional display label for the currently selected element. */
  readonly selectedElementLabel?: string | null
  /** True when a layered host (wall, slab, ceiling, roof) is selected. */
  readonly hasSelectedLayerHost?: boolean
  /** Optional global read-only or edit-blocked reason. */
  readonly disabledReason?: string | null
  /** Unit system used to lead dimension readouts (default `'metric'`). */
  readonly unitSystem?: 'metric' | 'imperial'
  /** Called when the user clicks "Attach to Selected" on a visual asset card. */
  readonly onAttachVisualAsset?: (asset: VisualAssetDef) => void
  /** Called when the user clicks "Scatter on Site" on a vegetation or context visual asset card. */
  readonly onScatterAsset?: (asset: VisualAssetDef) => void
  /** Called when the user clicks "Apply to Selected" on a PBR material card. */
  readonly onApplyMaterial?: (material: MaterialDef) => void
  /** Called when the user clicks "Apply Assembly" on a layer assembly card. */
  readonly onApplyLayerSet?: (layerSet: MaterialLayerSet) => void
  /** Optional base URL for the hosted/local library REST endpoints (defaults to `'/api/library'`). Set to `null` to disable HTTP sync. */
  readonly libraryApiBase?: string | null
  /** Optional callback when the user authors a new custom PBR material. */
  readonly onCreateMaterial?: (submission: AuthoredMaterialSubmission) => Promise<void> | void
  /** Optional callback when the user uploads a new `.glb` visual asset. */
  readonly onUploadVisualAsset?: (submission: GlbAssetSubmission) => Promise<void> | void
  /** Optional container className. */
  readonly className?: string
}

function normalizeDomainId(raw: string | undefined): string | null {
  if (!raw) return null
  const token = raw.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!token) return null
  if (token === 'arch' || token === 'architectural') return 'architecture'
  if (token === 'struct' || token === 'structure') return 'structural'
  if (token === 'plumbing_gas') return 'plumbing'
  return token
}

function idPrefixOf(id: string): string {
  const dot = id.indexOf('.')
  return dot > 0 ? id.slice(0, dot).toLowerCase() : ''
}

function inferAssetDiscipline(asset: VisualAssetDef): string | null {
  return normalizeDomainId(asset.domain) ?? normalizeDomainId(idPrefixOf(asset.id))
}

function inferMaterialDiscipline(mat: MaterialDef): string | null {
  return normalizeDomainId(idPrefixOf(mat.id)) ?? normalizeDomainId(mat.category)
}

function inferLayerSetDiscipline(set: MaterialLayerSet): string | null {
  const fromPrefix = normalizeDomainId(idPrefixOf(set.id))
  if (fromPrefix) return fromPrefix
  for (const layer of set.layers) {
    const fromLayer = normalizeDomainId(idPrefixOf(layer.materialId))
    if (fromLayer) return fromLayer
  }
  return null
}

function formatLabel(raw: string): string {
  return raw.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function layerSetLabel(set: MaterialLayerSet): string {
  if (typeof set.name === 'string' && set.name.trim().length > 0) return set.name.trim()
  const tail = set.id.includes('.') ? set.id.slice(set.id.indexOf('.') + 1) : set.id
  return formatLabel(tail)
}

function formatFeet(mm: number): string {
  const ft = mm / MM_PER_FOOT
  return ft >= 10 ? ft.toFixed(1) : ft.toFixed(2).replace(/0$/, '')
}

function formatBoundsDimensions(bounds: VisualAssetBoundsMm, unitSystem: 'metric' | 'imperial'): string {
  const mmText = `${Math.round(bounds.widthMm)} × ${Math.round(bounds.depthMm)} × ${Math.round(bounds.heightMm)} mm`
  const ftText = `${formatFeet(bounds.widthMm)} × ${formatFeet(bounds.depthMm)} × ${formatFeet(bounds.heightMm)} ft`
  return unitSystem === 'imperial' ? `${ftText} (${mmText})` : `${mmText} (${ftText})`
}

function formatDownloadCount(count: number): string {
  return Math.max(0, Math.round(count)).toLocaleString('en-US')
}

function mergeById<T extends { readonly id: string }>(
  base: readonly T[],
  extra?: readonly T[],
): readonly T[] {
  if (!extra || extra.length === 0) return base
  const map = new Map<string, T>()
  for (const item of base) {
    map.set(item.id, item)
  }
  for (const item of extra) {
    map.set(item.id, item)
  }
  return Array.from(map.values())
}

function isScatterEligible(asset: VisualAssetDef): boolean {
  return asset.catalogKind === 'vegetation' || asset.catalogKind === 'context'
}

function patternImageFor(pattern: MaterialDef['pattern']): string | null {
  switch (pattern) {
    case 'brick':
      return 'repeating-linear-gradient(0deg, rgba(255,255,255,0.24) 0 1px, transparent 1px 8px), repeating-linear-gradient(90deg, rgba(0,0,0,0.16) 0 1px, transparent 1px 14px)'
    case 'wood':
      return 'repeating-linear-gradient(90deg, rgba(0,0,0,0.12) 0 1px, transparent 1px 5px, rgba(255,255,255,0.08) 5px 8px)'
    case 'tile':
      return 'repeating-linear-gradient(0deg, rgba(0,0,0,0.18) 0 1px, transparent 1px 10px), repeating-linear-gradient(90deg, rgba(0,0,0,0.18) 0 1px, transparent 1px 10px)'
    case 'glass':
      return 'linear-gradient(135deg, rgba(255,255,255,0.52) 0%, rgba(255,255,255,0.08) 45%, rgba(255,255,255,0.38) 58%, transparent 100%)'
    case 'metal':
      return 'linear-gradient(135deg, rgba(255,255,255,0.44) 0%, rgba(0,0,0,0.12) 48%, rgba(255,255,255,0.32) 100%)'
    case 'concrete':
    case 'stone':
    case 'earth':
      return 'radial-gradient(rgba(0,0,0,0.14) 1px, transparent 1px), radial-gradient(rgba(255,255,255,0.15) 1px, transparent 1px)'
    case 'insulation':
      return 'repeating-linear-gradient(45deg, rgba(0,0,0,0.14) 0 2px, transparent 2px 7px)'
    case 'fabric':
      return 'repeating-linear-gradient(45deg, rgba(255,255,255,0.14) 0 1px, transparent 1px 5px), repeating-linear-gradient(-45deg, rgba(0,0,0,0.1) 0 1px, transparent 1px 5px)'
    case 'foliage':
      return 'radial-gradient(circle at 25% 30%, rgba(255,255,255,0.16) 0 14%, transparent 15%), radial-gradient(circle at 70% 65%, rgba(0,0,0,0.18) 0 18%, transparent 19%)'
    default:
      return null
  }
}

function pbrSwatchStyleFor(mat: MaterialDef): CSSProperties {
  const roughness = mat.roughness ?? 0.8
  const metalness = mat.metalness ?? 0
  const clearcoat = mat.clearcoat ?? 0
  const transmission = mat.transmission ?? 0
  const opacity = mat.opacity !== undefined ? Math.max(0.35, Math.min(1, mat.opacity)) : 1

  const gloss = Math.max(0, Math.min(1, 1 - roughness))
  const specPeak = Math.min(0.75, 0.1 + gloss * 0.35 + metalness * 0.22 + clearcoat * 0.25)
  const specSpread = Math.round(14 + roughness * 38)

  const layers: string[] = []

  // Emissive self-illumination bloom when present.
  if (mat.emissive && (mat.emissiveIntensity ?? 1) > 0) {
    layers.push(
      `radial-gradient(circle at 50% 50%, ${mat.emissive}cc 0%, ${mat.emissive}55 45%, transparent 78%)`,
    )
  }

  // Specular + metalness/clearcoat highlight gradient.
  layers.push(
    `linear-gradient(128deg, rgba(255,255,255,${specPeak.toFixed(2)}) 0%, rgba(255,255,255,0.06) ${specSpread}%, rgba(0,0,0,${(0.08 + metalness * 0.16).toFixed(2)}) 68%, rgba(255,255,255,${(specPeak * 0.55).toFixed(2)}) 100%)`,
  )

  const patternLayer = patternImageFor(mat.pattern)
  if (patternLayer) {
    layers.push(patternLayer)
  }

  // Subtle checkerboard behind transmissive glazing so optical transmission reads immediately.
  if (transmission > 0) {
    layers.push(
      'repeating-conic-gradient(rgba(255,255,255,0.22) 0% 25%, rgba(0,0,0,0.12) 0% 50%)',
    )
  }

  const style: CSSProperties = {
    backgroundColor: mat.color,
    opacity: transmission > 0 ? Math.max(0.55, opacity - transmission * 0.25) : opacity,
    backgroundImage: layers.join(', '),
  }

  if (mat.pattern === 'concrete' || mat.pattern === 'stone' || mat.pattern === 'earth') {
    style.backgroundSize = 'auto, 8px 8px, 8px 8px'
  } else if (transmission > 0) {
    style.backgroundSize = 'auto, auto, 12px 12px'
  }

  if (mat.emissive && (mat.emissiveIntensity ?? 1) > 0) {
    style.boxShadow = `inset 0 0 18px ${mat.emissive}99, 0 0 10px ${mat.emissive}55`
  }

  return style
}

function layerSwatchStyleFor(mat: MaterialDef | null): CSSProperties {
  if (!mat) return {}
  const patternLayer = patternImageFor(mat.pattern)
  return {
    backgroundColor: mat.color,
    ...(patternLayer ? { backgroundImage: patternLayer } : {}),
  }
}

function assetPreviewStyleFor(asset: VisualAssetDef): CSSProperties {
  const baseColor = asset.previewColor ?? '#7c8691'
  return {
    backgroundColor: baseColor,
    backgroundImage:
      'radial-gradient(circle at 28% 24%, rgba(255,255,255,0.34) 0%, transparent 56%), linear-gradient(135deg, rgba(255,255,255,0.18) 0%, rgba(0,0,0,0.22) 100%)',
  }
}

function AssetKindIcon({ kind }: { readonly kind: VisualAssetDef['catalogKind'] }): ReactNode {
  if (kind === 'vegetation') return <Trees className="size-6 opacity-80" />
  if (kind === 'assembly') return <Layers className="size-6 opacity-80" />
  if (kind === 'context') return <Sparkles className="size-6 opacity-80" />
  return <Box className="size-6 opacity-80" />
}

function VisualAssetPreview({ asset }: { readonly asset: VisualAssetDef }): ReactNode {
  const [renderedUri, setRenderedUri] = useState<string | null>(() => {
    if (asset.thumbnailUri) return asset.thumbnailUri
    return asset.uri ? getCachedVisualAssetThumbnail(asset.uri) : null
  })

  useEffect(() => {
    if (asset.thumbnailUri) {
      setRenderedUri(asset.thumbnailUri)
      return
    }
    if (!asset.uri) {
      setRenderedUri(null)
      return
    }
    const cached = getCachedVisualAssetThumbnail(asset.uri)
    if (cached) {
      setRenderedUri(cached)
      return
    }
    let cancelled = false
    void renderVisualAssetThumbnail(asset.uri).then((dataUrl) => {
      if (!cancelled && dataUrl) {
        setRenderedUri(dataUrl)
      }
    })
    return () => {
      cancelled = true
    }
  }, [asset.thumbnailUri, asset.uri])

  if (renderedUri) {
    return (
      <div className="flex size-full items-center justify-center bg-gradient-to-b from-muted/35 to-muted/85 p-1.5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={renderedUri}
          alt={asset.name}
          data-testid={`asset-thumbnail-${asset.id}`}
          className={asset.thumbnailUri ? 'size-full object-cover' : 'size-full object-contain drop-shadow-xs'}
        />
      </div>
    )
  }

  return (
    <div
      data-testid={`asset-swatch-${asset.id}`}
      className="flex size-full items-center justify-center text-foreground"
      style={assetPreviewStyleFor(asset)}
    >
      <div className="flex size-10 items-center justify-center rounded-lg border border-border/50 bg-background/75 text-foreground shadow-xs">
        <AssetKindIcon kind={asset.catalogKind} />
      </div>
    </div>
  )
}

/**
 * Curated cross-trade PBR Material, Visual Asset, and Layer Assembly browser.
 * Reads directly from the active kernel registries (`VISUAL_ASSET_POINT`,
 * `MATERIAL_POINT`, `MATERIAL_LAYER_SET_POINT`) and merges optional hosted
 * community catalog feeds (`extraAssets`, `extraMaterials`, `extraLayerSets`).
 */
export function AssetLibraryPanel({
  integrated = false,
  activeTab,
  defaultTab = 'assets',
  onTabChange,
  packSet,
  extraAssets,
  extraMaterials,
  extraLayerSets,
  hasSelectedPart,
  selectedPartLabel,
  hasSelectedElement,
  selectedElementLabel,
  hasSelectedLayerHost,
  disabledReason = null,
  unitSystem = 'metric',
  onAttachVisualAsset,
  onScatterAsset,
  onApplyMaterial,
  onApplyLayerSet,
  libraryApiBase = '/api/library',
  onCreateMaterial,
  onUploadVisualAsset,
  className,
}: AssetLibraryPanelProps): ReactNode {
  const [internalTab, setInternalTab] = useState<AssetLibraryTab>(defaultTab)
  const [searchQuery, setSearchQuery] = useState('')
  const [discipline, setDiscipline] = useState<AssetLibraryDiscipline>('all')
  const [featuredOnly, setFeaturedOnly] = useState(false)
  const [hostedAssets, setHostedAssets] = useState<readonly VisualAssetDef[]>([])
  const [hostedMaterials, setHostedMaterials] = useState<readonly MaterialDef[]>([])
  const [authorMaterialOpen, setAuthorMaterialOpen] = useState(false)
  const [showGlbUpload, setShowGlbUpload] = useState(false)
  const host = useOptionalEditorHost()
  const server = libraryApiBase && typeof fetch === 'function' ? libraryApiBase : null
  const added = useAddedLibraryItems(host, server)
  /** The refused item each form still holds. Saving that form again replaces it, whatever it's called by then. */
  const refusedInForm = useRef<Partial<Record<LibrarySubmission['kind'], string>>>({})
  const currentTab: AssetLibraryTab = activeTab ?? internalTab

  // Another tab, or hiding the upload, throws the form away. What it held is an item of its own from then on.
  useEffect(() => () => {
    refusedInForm.current = {}
  }, [currentTab, showGlbUpload, server])

  const [loadError, setLoadError] = useState<string | null>(null)
  useEffect(() => {
    setHostedAssets([])
    setHostedMaterials([])
    setLoadError(null)
    if (!server) return
    const controller = new AbortController()
    const { signal } = controller
    const failed = (err: unknown) => {
      if (!signal.aborted) setLoadError(err instanceof Error ? err.message : "Couldn't load the library. Reopen it to try again.")
    }
    // A late list must not replace a newer save. A failed list must not hide the other kind.
    const before = added.store.get()
    void loadLibraryAssets(server, signal)
      .then(({ assets }) => {
        if (signal.aborted) return
        setHostedAssets((saved) => mergeById(assets, saved))
        added.store.listed('assets', assets, before)
      })
      .catch(failed)
    void loadLibraryMaterials(server, signal)
      .then(({ materials }) => {
        if (signal.aborted) return
        setHostedMaterials((saved) => mergeById(materials, saved))
        added.store.listed('materials', materials, before)
      })
      .catch(failed)
    return () => controller.abort()
  }, [server, added.store])

  /** Null once the library server has it. Otherwise the item stays in the list, marked as not saved. */
  const saveToLibrary = (base: string, item: LibrarySubmission): Promise<UnsavedLibraryItem | null> =>
    added.store.save(libraryItemKey(item), async () => {
      let sent = item
      const key = libraryItemKey(item)
      try {
        if (sent.kind === 'material') {
          const { material, license, tags, scope } = sent.submission
          const saved = await saveLibraryMaterial(base, scope, { ...material, license, tags })
          added.store.saved(key, { kind: 'material', submission: { ...sent.submission, material: saved } })
        } else {
          const { scope, bytes, filename } = sent.submission
          const file = await uploadLibraryFile(base, bytes, filename)
          const asset = { ...sent.submission.asset, uri: file.url }
          // Show the uploaded file even if the next step fails, so a model never holds the whole file in the address.
          sent = { kind: 'asset', submission: { ...sent.submission, asset } }
          const saved = await saveLibraryAsset(base, scope, asset, file.sha256)
          added.store.saved(key, { kind: 'asset', submission: { ...sent.submission, asset: saved } })
        }
        return null
      } catch (err) {
        const failed: UnsavedLibraryItem = {
          ...sent,
          reason: err instanceof Error ? err.message : "The library didn't save it.",
          refused: err instanceof LibrarySaveError && err.refused,
          forbidden: err instanceof LibrarySaveError && err.forbidden,
        }
        added.store.failed(failed)
        return failed
      }
    })

  /** Throws when the save is refused, so the form stays open with everything still filled in. */
  const addToLibrary = async (base: string, item: LibrarySubmission) => {
    const form = refusedInForm.current
    const failed = await saveToLibrary(base, item)
    const key = libraryItemKey(item)
    const replaced = form[item.kind]
    if (replaced && replaced !== key) added.store.remove(replaced)
    form[item.kind] = failed?.refused ? key : undefined
    if (failed?.forbidden) throw new Error(failed.reason)
    if (failed?.refused) throw new Error(`${failed.reason} Correct it here and save again. Until then it's only available on this page.`)
  }

  const handleSaveMaterial = async (submission: AuthoredMaterialSubmission) => {
    if (server && !onCreateMaterial) {
      await addToLibrary(server, { kind: 'material', submission })
    } else {
      await onCreateMaterial?.(submission)
      setHostedMaterials((prev) => [submission.material, ...prev.filter((m) => m.id !== submission.material.id)])
    }
    setAuthorMaterialOpen(false)
  }

  const handleUploadVisualAsset = async (submission: GlbAssetSubmission) => {
    const form = refusedInForm.current
    if (server && !onUploadVisualAsset) {
      await addToLibrary(server, { kind: 'asset', submission })
    } else {
      await onUploadVisualAsset?.(submission)
      setHostedAssets((prev) => [submission.asset, ...prev.filter((a) => a.id !== submission.asset.id)])
    }
    // By now the upload may have been hidden and opened again for another file.
    if (refusedInForm.current === form) setShowGlbUpload(false)
  }

  const retryUnsaved = async (item: UnsavedLibraryItem) => {
    if (!server || await saveToLibrary(server, item)) return
    host?.notify.success(`Saved ${libraryItemName(item)} to the library.`)
  }

  const handleTabChange = (value: string) => {
    if (value === 'assets' || value === 'materials' || value === 'assemblies') {
      if (activeTab === undefined) setInternalTab(value)
      onTabChange?.(value)
    }
  }

  const registeredAssets = allVisualAssets(packSet)
  const registeredMaterials = allMaterials(packSet)
  const registeredLayerSets = allMaterialLayerSets(packSet)

  const mergedAssets = useMemo(
    () => mergeById(mergeById(mergeById(registeredAssets, extraAssets), hostedAssets), [...added.assets.values()]),
    [registeredAssets, extraAssets, hostedAssets, added.assets],
  )
  const mergedMaterials = useMemo(
    () => mergeById(mergeById(mergeById(registeredMaterials, extraMaterials), hostedMaterials), [...added.materials.values()]),
    [registeredMaterials, extraMaterials, hostedMaterials, added.materials],
  )
  const mergedLayerSets = useMemo(
    () => mergeById(registeredLayerSets, extraLayerSets),
    [registeredLayerSets, extraLayerSets],
  )

  const disciplineOptions = useMemo(() => {
    const seen = new Set<string>()
    for (const a of mergedAssets) {
      const d = inferAssetDiscipline(a)
      if (d) seen.add(d)
    }
    for (const m of mergedMaterials) {
      const d = inferMaterialDiscipline(m)
      if (d) seen.add(d)
    }
    for (const s of mergedLayerSets) {
      const d = inferLayerSetDiscipline(s)
      if (d) seen.add(d)
    }
    return [
      { id: 'all', label: 'All' },
      ...[...seen].sort().map((id) => ({ id, label: formatLabel(id) })),
    ]
  }, [mergedAssets, mergedMaterials, mergedLayerSets])

  const normalizedQuery = searchQuery.trim().toLowerCase()

  const filteredAssets = useMemo(() => {
    return mergedAssets.filter((asset) => {
      if (featuredOnly && !asset.featured) return false
      if (discipline !== 'all') {
        const assetDiscipline = inferAssetDiscipline(asset)
        if (assetDiscipline !== discipline) return false
      }
      if (normalizedQuery) {
        const haystack = [
          asset.id,
          asset.name,
          asset.domain ?? '',
          asset.category ?? '',
          asset.catalogKind ?? '',
          asset.description ?? '',
          asset.author ?? '',
          asset.license ?? '',
          ...(asset.tags ?? []),
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(normalizedQuery)) return false
      }
      return true
    })
  }, [mergedAssets, featuredOnly, discipline, normalizedQuery])

  const filteredMaterials = useMemo(() => {
    const anyFeatured = mergedMaterials.some(
      (mat) => (mat as MaterialDef & { readonly featured?: boolean }).featured === true,
    )
    return mergedMaterials.filter((mat) => {
      if (featuredOnly && anyFeatured) {
        if ((mat as MaterialDef & { readonly featured?: boolean }).featured !== true) return false
      }
      if (discipline !== 'all') {
        const matDiscipline = inferMaterialDiscipline(mat)
        if (matDiscipline !== discipline) return false
      }
      if (normalizedQuery) {
        const haystack = [
          mat.id,
          mat.name,
          mat.category ?? '',
          mat.pattern ?? '',
          inferMaterialDiscipline(mat) ?? '',
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(normalizedQuery)) return false
      }
      return true
    })
  }, [mergedMaterials, featuredOnly, discipline, normalizedQuery])

  const filteredLayerSets = useMemo(() => {
    return mergedLayerSets.filter((set) => {
      if (discipline !== 'all') {
        const setDiscipline = inferLayerSetDiscipline(set)
        if (setDiscipline !== discipline) return false
      }
      if (normalizedQuery) {
        const layerNames = set.layers
          .map((l) => materialOf(l.materialId, packSet)?.name ?? l.materialId)
          .join(' ')
        const haystack = [
          set.id,
          layerSetLabel(set),
          inferLayerSetDiscipline(set) ?? '',
          layerNames,
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(normalizedQuery)) return false
      }
      return true
    })
  }, [mergedLayerSets, discipline, normalizedQuery, packSet])

  const assemblySummaries = useMemo(() => {
    const out = new Map<string, { readonly totalMm: number; readonly thermal: AssemblyThermalSummary }>()
    for (const set of filteredLayerSets) {
      const totalMm = layerSetThicknessMm(set)
      const thermal = packSet
        ? withPackSet(packSet, () => assemblyThermalSummary(set))
        : assemblyThermalSummary(set)
      out.set(set.id, { totalMm, thermal })
    }
    return out
  }, [filteredLayerSets, packSet])

  const partSelected = hasSelectedPart ?? Boolean(selectedPartLabel)
  const elementSelected = hasSelectedElement ?? true
  const layerHostSelected = hasSelectedLayerHost ?? elementSelected

  const canAttachAsset = !disabledReason && Boolean(onAttachVisualAsset) && partSelected
  const canScatterAsset = !disabledReason && Boolean(onScatterAsset)
  const canApplyMaterial = !disabledReason && Boolean(onApplyMaterial) && elementSelected
  const canApplyAssembly = !disabledReason && Boolean(onApplyLayerSet) && layerHostSelected

  const hasActiveFilters = normalizedQuery.length > 0 || discipline !== 'all' || featuredOnly

  const resetFilters = () => {
    setSearchQuery('')
    setDiscipline('all')
    setFeaturedOnly(false)
  }

  return (
    <div
      data-testid="asset-library-panel"
      className={cn('flex h-full min-h-0 flex-col gap-3 bg-background text-foreground', className)}
    >
      {/* Top search & Featured filter row */}
      <div className="flex shrink-0 flex-col gap-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search visual assets, PBR materials, assemblies…"
              aria-label="Search visual assets, PBR materials, and assemblies"
              data-testid="asset-library-search"
              className="pr-8 pl-8 text-xs"
            />
            {searchQuery.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Clear search"
                data-testid="asset-library-search-clear"
                onClick={() => setSearchQuery('')}
                className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground"
              >
                <X className="size-3" />
              </Button>
            ) : null}
          </div>

          <Button
            type="button"
            size="sm"
            variant={featuredOnly ? 'default' : 'outline'}
            aria-pressed={featuredOnly}
            data-testid="asset-library-featured-toggle"
            onClick={() => setFeaturedOnly((prev) => !prev)}
            className="shrink-0 gap-1.5 text-xs"
          >
            <Star className={cn('size-3.5', featuredOnly ? 'fill-current' : '')} />
            Featured only
          </Button>
        </div>

        {/* Discipline filter pills */}
        <div
          role="group"
          aria-label="Filter by discipline"
          data-testid="asset-library-discipline-filters"
          className="flex flex-wrap items-center gap-1"
        >
          {disciplineOptions.map((opt) => {
            const active = discipline === opt.id
            return (
              <Button
                key={opt.id}
                type="button"
                size="xs"
                variant={active ? 'default' : 'outline'}
                aria-pressed={active}
                data-testid={`asset-library-discipline-${opt.id}`}
                onClick={() => setDiscipline(opt.id)}
              >
                {opt.label}
              </Button>
            )
          })}
        </div>
      </div>

      <Separator />

      {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
      <UnsavedLibraryAlert
        items={added.unsaved}
        saving={added.saving}
        onRetry={(item) => void retryUnsaved(item)}
        onRemove={(key) => added.store.remove(key)}
      />

      {/* 3-Tab catalog browser */}
      <Tabs
        value={currentTab}
        onValueChange={handleTabChange}
        data-testid="asset-library-tabs"
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList className={integrated ? 'hidden' : 'grid w-full shrink-0 grid-cols-3'}>
          <TabsTrigger value="assets" data-testid="asset-library-tab-assets" className="gap-1.5 text-xs">
            <Box className="size-3.5 shrink-0" />
            <span className="truncate">Visual Assets</span>
            <Badge
              variant="secondary"
              data-testid="asset-library-count-assets"
              className="px-1.5 py-0 text-[10px] tabular-nums"
            >
              {filteredAssets.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="materials" data-testid="asset-library-tab-materials" className="gap-1.5 text-xs">
            <Palette className="size-3.5 shrink-0" />
            <span className="truncate">PBR Materials</span>
            <Badge
              variant="secondary"
              data-testid="asset-library-count-materials"
              className="px-1.5 py-0 text-[10px] tabular-nums"
            >
              {filteredMaterials.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="assemblies" data-testid="asset-library-tab-assemblies" className="gap-1.5 text-xs">
            <Layers className="size-3.5 shrink-0" />
            <span className="truncate">Layer Assemblies</span>
            <Badge
              variant="secondary"
              data-testid="asset-library-count-assemblies"
              className="px-1.5 py-0 text-[10px] tabular-nums"
            >
              {filteredLayerSets.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Visual Assets */}
        <TabsContent
          value="assets"
          data-testid="asset-library-content-assets"
          className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
        >
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              Browse built-in and firm/community 3D .glb assets.
            </span>
            <Button
              type="button"
              size="xs"
              variant={showGlbUpload ? 'secondary' : 'outline'}
              disabled={Boolean(disabledReason)}
              data-testid="asset-library-upload-glb-toggle"
              onClick={() => setShowGlbUpload((v) => !v)}
            >
              <Upload className="size-3" />
              {showGlbUpload ? 'Hide Upload' : 'Upload .glb'}
            </Button>
          </div>
          {showGlbUpload ? (
            <div className="mb-2.5 shrink-0">
              <GlbUploadSection
                disabled={Boolean(disabledReason)}
                onUploadAsset={handleUploadVisualAsset}
              />
            </div>
          ) : null}
          {filteredAssets.length > 0 ? (
            <div className="min-h-0 flex-1 overflow-y-auto pr-2" data-testid="asset-library-scroll-assets">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {filteredAssets.map((asset) => {
                  const inferredDiscipline = inferAssetDiscipline(asset)
                  const domainLabel = asset.domain
                    ? formatLabel(asset.domain)
                    : inferredDiscipline
                      ? formatLabel(inferredDiscipline)
                      : null
                  const showScatter = isScatterEligible(asset) && Boolean(onScatterAsset)
                  const attachHint = disabledReason
                    ? disabledReason
                    : !partSelected
                      ? 'Select a part to attach'
                      : selectedPartLabel
                        ? `Attach to ${selectedPartLabel}`
                        : null

                  return (
                    <Card
                      key={asset.id}
                      size="sm"
                      data-testid={`asset-card-${asset.id}`}
                      className="justify-between border border-border pt-0"
                    >
                      <div className="flex flex-col gap-2.5">
                        {/* Graphical 3D preview thumbnail or swatch fallback */}
                        <div className="relative h-32 w-full overflow-hidden border-b border-border bg-muted">
                          <VisualAssetPreview asset={asset} />

                          {/* Top-left format chip */}
                          <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
                            <Badge variant="secondary" className="bg-background/85 px-1.5 py-0 text-[10px] uppercase">
                              .{asset.format ?? 'glb'}
                            </Badge>
                          </div>

                          {/* Top-right Featured & community downloadCount badges */}
                          <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                            {asset.featured ? (
                              <Badge
                                variant="default"
                                data-testid={`asset-featured-${asset.id}`}
                                className="gap-1 px-1.5 py-0 text-[10px]"
                              >
                                <Star className="size-2.5 fill-current" />
                                Featured
                              </Badge>
                            ) : null}
                            {typeof asset.downloadCount === 'number' ? (
                              <Badge
                                variant="secondary"
                                data-testid={`asset-downloads-${asset.id}`}
                                aria-label={`${asset.downloadCount} downloads`}
                                className="gap-1 bg-background/85 px-1.5 py-0 text-[10px] tabular-nums"
                              >
                                <Download className="size-2.5" />
                                {formatDownloadCount(asset.downloadCount)}
                              </Badge>
                            ) : null}
                          </div>
                        </div>

                        <CardHeader className="gap-1.5">
                          <CardTitle className="truncate text-sm font-medium text-foreground" title={asset.name}>
                            {asset.name}
                          </CardTitle>
                          <div className="flex flex-wrap items-center gap-1">
                            {domainLabel ? (
                              <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                                {domainLabel}
                              </Badge>
                            ) : null}
                            {asset.category ? (
                              <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                {formatLabel(asset.category)}
                              </Badge>
                            ) : null}
                            {asset.catalogKind && asset.catalogKind !== 'item' ? (
                              <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                {formatLabel(asset.catalogKind)}
                              </Badge>
                            ) : null}
                          </div>
                        </CardHeader>

                        <CardContent className="flex flex-col gap-1.5 text-xs">
                          {asset.description ? (
                            <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                              {asset.description}
                            </p>
                          ) : null}

                          {asset.boundsMm ? (
                            <div
                              data-testid={`asset-dimensions-${asset.id}`}
                              className="text-[11px] text-muted-foreground tabular-nums"
                            >
                              {formatBoundsDimensions(asset.boundsMm, unitSystem)}
                            </div>
                          ) : null}

                          {asset.tags && asset.tags.length > 0 ? (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {asset.tags.map((tag) => (
                                <Badge
                                  key={tag}
                                  variant="outline"
                                  className="border-border bg-muted/40 px-1.5 py-0 text-[10px] font-normal text-muted-foreground"
                                >
                                  #{tag}
                                </Badge>
                              ))}
                            </div>
                          ) : null}

                          {asset.author || asset.license ? (
                            <div
                              data-testid={`asset-meta-${asset.id}`}
                              className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5 text-[10px] text-muted-foreground"
                            >
                              {asset.author ? <span>By {asset.author}</span> : null}
                              {asset.license ? <span>License: {asset.license}</span> : null}
                            </div>
                          ) : null}
                        </CardContent>
                      </div>

                      <CardFooter className="flex flex-col items-stretch gap-1.5 border-border bg-muted/40">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="default"
                            disabled={!canAttachAsset}
                            title={attachHint ?? 'Attach visual asset to selected part'}
                            data-testid={`asset-attach-${asset.id}`}
                            onClick={() => onAttachVisualAsset?.(asset)}
                            className="flex-1"
                          >
                            Attach to Selected
                          </Button>
                          {showScatter ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={!canScatterAsset}
                              data-testid={`asset-scatter-${asset.id}`}
                              onClick={() => onScatterAsset?.(asset)}
                              className="gap-1"
                            >
                              <Trees className="size-3" />
                              Scatter on Site
                            </Button>
                          ) : null}
                        </div>
                        {!canAttachAsset && attachHint ? (
                          <span
                            data-testid={`asset-attach-hint-${asset.id}`}
                            className="text-[10px] text-muted-foreground"
                          >
                            {attachHint}
                          </span>
                        ) : null}
                      </CardFooter>
                    </Card>
                  )
                })}
              </div>
            </div>
          ) : (
            <Empty className="border border-border bg-muted/20" data-testid="asset-library-empty-assets">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Box />
                </EmptyMedia>
                <EmptyTitle>No visual assets match</EmptyTitle>
                <EmptyDescription>
                  {hasActiveFilters
                    ? 'Try clearing your search, discipline, or Featured filter to browse all registered visual assets.'
                    : 'Enable discipline add-ons or connect a catalog feed to browse curated 3D visual assets.'}
                </EmptyDescription>
              </EmptyHeader>
              {hasActiveFilters ? (
                <EmptyContent>
                  <Button type="button" size="xs" variant="outline" onClick={resetFilters}>
                    Reset filters
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          )}
        </TabsContent>

        {/* Tab 2: PBR Materials */}
        <TabsContent
          value="materials"
          data-testid="asset-library-content-materials"
          className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
        >
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">
              Built-in architectural/MEP materials and custom PBR finishes.
            </span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={Boolean(disabledReason)}
              data-testid="asset-library-new-material-btn"
              onClick={() => setAuthorMaterialOpen(true)}
            >
              <Plus className="size-3" />
              New Material
            </Button>
          </div>
          <MaterialAuthorDialog
            open={authorMaterialOpen}
            onOpenChange={setAuthorMaterialOpen}
            showTrigger={false}
            disabled={Boolean(disabledReason)}
            onSaveMaterial={handleSaveMaterial}
          />
          {filteredMaterials.length > 0 ? (
            <div className="min-h-0 flex-1 overflow-y-auto pr-2" data-testid="asset-library-scroll-materials">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {filteredMaterials.map((mat) => {
                  const matDiscipline = inferMaterialDiscipline(mat)
                  const roughness = mat.roughness ?? 0.8
                  const metalness = mat.metalness ?? 0
                  const clearcoat = mat.clearcoat ?? 0
                  const transmission = mat.transmission ?? 0
                  const isEmissive = Boolean(mat.emissive && (mat.emissiveIntensity ?? 1) > 0)
                  const applyHint = disabledReason
                    ? disabledReason
                    : !elementSelected
                      ? 'Select an element to apply'
                      : selectedElementLabel
                        ? `Apply to ${selectedElementLabel}`
                        : null

                  return (
                    <Card
                      key={mat.id}
                      size="sm"
                      data-testid={`material-card-${mat.id}`}
                      className="justify-between border border-border pt-0"
                    >
                      <div className="flex flex-col gap-2">
                        {/* Procedural-feeling PBR swatch tile */}
                        <div
                          data-testid={`material-swatch-preview-${mat.id}`}
                          aria-label={`${mat.name} PBR swatch`}
                          className="relative h-20 w-full overflow-hidden border-b border-border bg-muted"
                          style={pbrSwatchStyleFor(mat)}
                        >
                          <div className="absolute right-1.5 bottom-1.5 flex items-center gap-1">
                            <Badge
                              variant="secondary"
                              className="bg-background/85 px-1.5 py-0 font-mono text-[10px] text-foreground"
                            >
                              {mat.color.toUpperCase()}
                            </Badge>
                          </div>
                        </div>

                        <CardHeader className="gap-1.5">
                          <CardTitle className="truncate text-sm font-medium text-foreground" title={mat.name}>
                            {mat.name}
                          </CardTitle>
                          <div className="flex flex-wrap items-center gap-1">
                            {matDiscipline ? (
                              <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                                {formatLabel(matDiscipline)}
                              </Badge>
                            ) : null}
                            {mat.category ? (
                              <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                {formatLabel(mat.category)}
                              </Badge>
                            ) : null}
                          </div>
                        </CardHeader>

                        <CardContent className="flex flex-wrap items-center gap-1">
                          <Badge
                            variant="outline"
                            data-testid={`material-roughness-${mat.id}`}
                            className="px-1.5 py-0 text-[10px] tabular-nums"
                          >
                            R {roughness.toFixed(2)}
                          </Badge>
                          <Badge
                            variant="outline"
                            data-testid={`material-metalness-${mat.id}`}
                            className="px-1.5 py-0 text-[10px] tabular-nums"
                          >
                            M {metalness.toFixed(2)}
                          </Badge>
                          {clearcoat > 0 ? (
                            <Badge
                              variant="secondary"
                              data-testid={`material-clearcoat-${mat.id}`}
                              className="px-1.5 py-0 text-[10px] tabular-nums"
                            >
                              Clearcoat {Math.round(clearcoat * 100)}%
                            </Badge>
                          ) : null}
                          {transmission > 0 ? (
                            <Badge
                              variant="secondary"
                              data-testid={`material-transmission-${mat.id}`}
                              className="px-1.5 py-0 text-[10px] tabular-nums"
                            >
                              Trans {Math.round(transmission * 100)}%
                            </Badge>
                          ) : null}
                          {isEmissive ? (
                            <Badge
                              variant="default"
                              data-testid={`material-emissive-${mat.id}`}
                              className="px-1.5 py-0 text-[10px]"
                            >
                              Emissive
                            </Badge>
                          ) : null}
                        </CardContent>
                      </div>

                      <CardFooter className="flex flex-col items-stretch gap-1 border-border bg-muted/40">
                        <Button
                          type="button"
                          size="xs"
                          variant="default"
                          disabled={!canApplyMaterial}
                          title={applyHint ?? 'Apply PBR material to selected element'}
                          data-testid={`material-apply-${mat.id}`}
                          onClick={() => onApplyMaterial?.(mat)}
                          className="w-full"
                        >
                          Apply to Selected
                        </Button>
                        {!canApplyMaterial && applyHint ? (
                          <span className="text-[10px] text-muted-foreground">{applyHint}</span>
                        ) : null}
                      </CardFooter>
                    </Card>
                  )
                })}
              </div>
            </div>
          ) : (
            <Empty className="border border-border bg-muted/20" data-testid="asset-library-empty-materials">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Palette />
                </EmptyMedia>
                <EmptyTitle>No PBR materials match</EmptyTitle>
                <EmptyDescription>
                  Adjust your search query or discipline filter to browse registered trade materials.
                </EmptyDescription>
              </EmptyHeader>
              {hasActiveFilters ? (
                <EmptyContent>
                  <Button type="button" size="xs" variant="outline" onClick={resetFilters}>
                    Reset filters
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          )}
        </TabsContent>

        {/* Tab 3: Layer Assemblies */}
        <TabsContent
          value="assemblies"
          data-testid="asset-library-content-assemblies"
          className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
        >
          {filteredLayerSets.length > 0 ? (
            <div className="min-h-0 flex-1 overflow-y-auto pr-2" data-testid="asset-library-scroll-assemblies">
              <div className="grid grid-cols-1 gap-2.5">
                {filteredLayerSets.map((set) => {
                  const summary = assemblySummaries.get(set.id)
                  const totalMm = summary ? Math.round(summary.totalMm) : Math.round(layerSetThicknessMm(set))
                  const thermal = summary?.thermal
                  const setDiscipline = inferLayerSetDiscipline(set)
                  const assemblyHint = disabledReason
                    ? disabledReason
                    : !layerHostSelected
                      ? 'Select a wall, slab, ceiling, or roof'
                      : null

                  return (
                    <Card
                      key={set.id}
                      size="sm"
                      data-testid={`assembly-card-${set.id}`}
                      className="border border-border"
                    >
                      <CardHeader className="gap-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <CardTitle className="text-sm font-medium text-foreground">
                            {layerSetLabel(set)}
                          </CardTitle>
                          <div className="flex shrink-0 items-center gap-1">
                            {setDiscipline ? (
                              <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                                {formatLabel(setDiscipline)}
                              </Badge>
                            ) : null}
                            <Badge variant="outline" className="px-1.5 py-0 text-[10px] tabular-nums">
                              {set.layers.length} layers
                            </Badge>
                          </div>
                        </div>
                      </CardHeader>

                      <CardContent className="flex flex-col gap-2">
                        {/* Proportional multi-layer color bar */}
                        <div
                          data-testid={`assembly-layer-bar-${set.id}`}
                          aria-label={`${layerSetLabel(set)} layer stack`}
                          className="flex h-5 w-full overflow-hidden rounded-md border border-border bg-muted"
                        >
                          {set.layers.map((layer, idx) => {
                            const layerMat = materialOf(layer.materialId, packSet)
                            const weight = Math.max(layer.thicknessMm, 2)
                            return (
                              <div
                                key={`${layer.materialId}-${idx}`}
                                data-testid={`assembly-layer-segment-${set.id}-${idx}`}
                                title={`${layerMat?.name ?? layer.materialId} — ${layer.thicknessMm} mm${layer.function ? ` (${layer.function})` : ''}`}
                                className="h-full border-r border-border/50 last:border-r-0"
                                style={{
                                  flexGrow: weight,
                                  flexBasis: 0,
                                  ...layerSwatchStyleFor(layerMat),
                                }}
                              />
                            )
                          })}
                        </div>

                        {/* Total thickness & ISO 6946 R-value / U-value readout */}
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                          <span
                            data-testid={`assembly-thickness-${set.id}`}
                            className="text-muted-foreground tabular-nums"
                          >
                            Total: <strong className="font-medium text-foreground">{totalMm} mm</strong>
                          </span>
                          {thermal ? (
                            <div
                              data-testid={`assembly-thermal-${set.id}`}
                              className="flex flex-wrap items-center gap-1"
                            >
                              {thermal.rImperial !== null && thermal.uValueWPerM2K !== null ? (
                                <>
                                  <Badge variant="secondary" className="px-1.5 py-0 text-[10px] tabular-nums">
                                    R-{thermal.rImperial.toFixed(1)}
                                  </Badge>
                                  <Badge variant="outline" className="px-1.5 py-0 text-[10px] tabular-nums">
                                    U {thermal.uValueWPerM2K.toFixed(2)} W/m²·K
                                  </Badge>
                                </>
                              ) : (
                                <Badge
                                  variant="outline"
                                  className="px-1.5 py-0 text-[10px]"
                                  title={thermal.missingLayers.map(assemblyMissingLayerWords).join("; ")}
                                >
                                  R not known: no conductivity for {thermal.missingThermalMaterials.join(", ")}
                                </Badge>
                              )}
                            </div>
                          ) : null}
                        </div>

                        {/* Compact per-layer breakdown */}
                        <ul className="space-y-0.5 text-[11px] text-muted-foreground">
                          {set.layers.map((layer, idx) => {
                            const layerMat = materialOf(layer.materialId, packSet)
                            return (
                              <li
                                key={`${layer.materialId}-row-${idx}`}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <span
                                    aria-hidden="true"
                                    className="inline-block size-2.5 shrink-0 rounded-[2px] border border-border bg-muted"
                                    style={layerSwatchStyleFor(layerMat)}
                                  />
                                  <span className="truncate text-foreground">
                                    {layerMat?.name ?? layer.materialId}
                                  </span>
                                  {layer.function ? (
                                    <span className="shrink-0 text-[10px] text-muted-foreground">
                                      ({formatLabel(layer.function)})
                                    </span>
                                  ) : null}
                                </span>
                                <span className="shrink-0 tabular-nums">{layer.thicknessMm} mm</span>
                              </li>
                            )
                          })}
                        </ul>
                      </CardContent>

                      <CardFooter className="flex flex-col items-stretch gap-1 border-border bg-muted/40">
                        <Button
                          type="button"
                          size="xs"
                          variant="default"
                          disabled={!canApplyAssembly}
                          title={assemblyHint ?? 'Apply layered assembly to selected element'}
                          data-testid={`assembly-apply-${set.id}`}
                          onClick={() => onApplyLayerSet?.(set)}
                          className="w-full"
                        >
                          Apply Assembly
                        </Button>
                        {!canApplyAssembly && assemblyHint ? (
                          <span className="text-[10px] text-muted-foreground">{assemblyHint}</span>
                        ) : null}
                      </CardFooter>
                    </Card>
                  )
                })}
              </div>
            </div>
          ) : (
            <Empty className="border border-border bg-muted/20" data-testid="asset-library-empty-assemblies">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Layers />
                </EmptyMedia>
                <EmptyTitle>No layer assemblies match</EmptyTitle>
                <EmptyDescription>
                  Adjust your search query or discipline filter to view registered multi-layer wall, floor, and roof assemblies.
                </EmptyDescription>
              </EmptyHeader>
              {hasActiveFilters ? (
                <EmptyContent>
                  <Button type="button" size="xs" variant="outline" onClick={resetFilters}>
                    Reset filters
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}

export interface AssetLibraryDialogProps extends AssetLibraryPanelProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}

/** Modal dialog host around `AssetLibraryPanel` so the editor surface can lazy-load the entire library on demand. */
export function AssetLibraryDialog({ open, onOpenChange, ...panelProps }: AssetLibraryDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[min(85vh,760px)] w-[min(960px,92vw)] max-w-none flex-col overflow-hidden p-4"
        data-testid="asset-library-dialog"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>Asset &amp; Material Library</DialogTitle>
          <DialogDescription>
            Browse curated cross-trade 3D visual assets, PBR surface finishes, and thermal layer assemblies.
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <AssetLibraryPanel {...panelProps} className="min-h-0 flex-1" />
        </div>
      </DialogContent>
    </Dialog>
  )
}
