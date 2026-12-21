'use client'

import {
  allMaterialLayerSets,
  allMaterials,
  assemblyMissingLayerWords,
  assemblyThermalSummary,
  layerSetOf,
  layerSetThicknessMm,
  MATERIAL_BOTTOM_ID_KEY,
  MATERIAL_EXTERIOR_ID_KEY,
  MATERIAL_ID_KEY,
  MATERIAL_INTERIOR_ID_KEY,
  MATERIAL_LAYER_SET_KEY,
  MATERIAL_TOP_ID_KEY,
  MATERIAL_UV_OFFSET_U_KEY,
  MATERIAL_UV_OFFSET_V_KEY,
  MATERIAL_UV_ROTATION_DEG_KEY,
  MATERIAL_UV_SCALE_U_KEY,
  MATERIAL_UV_SCALE_V_KEY,
  isIdentityMaterialUvTransform,
  isProjectAssetRef,
  libraryMaterialBody,
  materialIn,
  partVisualAssetSchema,
  projectAssetProvenance,
  projectLayerSets,
  projectMaterials,
  resolveElementFaceMaterials,
  resolveElementMaterial,
  resolveElementMaterialUvTransform,
  type BimElement,
  type MaterialDef,
  type MaterialLayerSet,
  type ModelState,
  type PartTypeDefinition,
  type PartTypeElement,
  type PartVisualAsset,
} from '@permitzip/bim-kernel'
import { Box, Check, ChevronDown, ChevronRight, Layers, Palette, RotateCcw, Search, Trash2, Upload } from 'lucide-react'
import { useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type ReactNode } from 'react'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { cn } from '../../ui/cn'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../ui/collapsible'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/field'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '../../ui/select'
import type { SubmitCommand } from '../views-sheets/types'

const NO_LAYER_SET = '__none_layer_set__'
const NO_FACE_OVERRIDE = '__auto_face__'
const ALL_CATEGORIES = '__all__'
const MAX_GLB_FILE_BYTES = 2 * 1024 * 1024
const MAX_VISUAL_ASSET_URI_CHARS = 2_000_000

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export interface MaterialFinishPanelProps {
  readonly model: ModelState
  readonly el: BimElement
  readonly what: string
  readonly submit: SubmitCommand
  readonly editBlocked: string | null
  readonly notify: (message: string, kind?: 'info' | 'error') => void
  /** Material library API base for "Save to my library" (the hosted app's and the dev server's `/api/library`). */
  readonly libraryApiBase?: string
}

interface FaceSpec {
  readonly id: 'exterior' | 'interior' | 'top' | 'bottom'
  readonly label: string
  readonly key: string
  readonly resolved: MaterialDef | null
  readonly ownId: string | null
  readonly fromAssembly: boolean
}

interface UploadedGlb {
  readonly name: string
  readonly sizeBytes: number
  readonly uri: string
}

function directValuesOf(el: BimElement): Readonly<Record<string, unknown>> | undefined {
  return (el as { readonly values?: Readonly<Record<string, unknown>> }).values
}

function stringValue(values: Readonly<Record<string, unknown>> | undefined, key: string): string | null {
  const v = values?.[key]
  return typeof v === 'string' && v.trim().length > 0 ? v : null
}

function supportsLayerSet(kind: string): boolean {
  return (
    kind === 'wall' ||
    kind === 'slab' ||
    kind === 'ceiling' ||
    kind === 'roof' ||
    kind.startsWith('architecture.roof') ||
    kind.startsWith('civil.')
  )
}

function isHorizontalFaceHost(kind: string): boolean {
  return kind === 'slab' || kind === 'ceiling' || kind === 'roof' || kind.startsWith('architecture.roof')
}

function layerSetLabel(set: MaterialLayerSet): string {
  const maybeName = (set as { readonly name?: unknown }).name
  if (typeof maybeName === 'string' && maybeName.trim().length > 0) return maybeName.trim()
  const tail = set.id.includes('.') ? set.id.slice(set.id.indexOf('.') + 1) : set.id
  return tail.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function formatCategoryLabel(category: string): string {
  return category.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function swatchStyleFor(mat: MaterialDef | null): CSSProperties {
  if (!mat) return {}
  const opacity = mat.opacity !== undefined ? Math.max(0.4, Math.min(1, mat.opacity)) : 1
  const base: CSSProperties = { backgroundColor: mat.color, opacity }
  switch (mat.pattern) {
    case 'brick':
      return {
        ...base,
        backgroundImage:
          'repeating-linear-gradient(0deg, rgba(255,255,255,0.28) 0 1px, transparent 1px 6px), repeating-linear-gradient(90deg, rgba(0,0,0,0.16) 0 1px, transparent 1px 10px)',
      }
    case 'wood':
      return {
        ...base,
        backgroundImage:
          'repeating-linear-gradient(90deg, rgba(0,0,0,0.12) 0 1px, transparent 1px 4px, rgba(255,255,255,0.08) 4px 6px)',
      }
    case 'tile':
      return {
        ...base,
        backgroundImage:
          'repeating-linear-gradient(0deg, rgba(0,0,0,0.18) 0 1px, transparent 1px 7px), repeating-linear-gradient(90deg, rgba(0,0,0,0.18) 0 1px, transparent 1px 7px)',
      }
    case 'glass':
      return {
        ...base,
        backgroundImage:
          'linear-gradient(135deg, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.1) 45%, rgba(255,255,255,0.4) 55%, transparent 100%)',
      }
    case 'metal':
      return {
        ...base,
        backgroundImage:
          'linear-gradient(135deg, rgba(255,255,255,0.4) 0%, rgba(0,0,0,0.08) 50%, rgba(255,255,255,0.28) 100%)',
      }
    case 'concrete':
    case 'stone':
      return {
        ...base,
        backgroundImage:
          'radial-gradient(rgba(0,0,0,0.14) 1px, transparent 1px), radial-gradient(rgba(255,255,255,0.16) 1px, transparent 1px)',
        backgroundSize: '6px 6px',
        backgroundPosition: '0 0, 3px 3px',
      }
    case 'insulation':
      return {
        ...base,
        backgroundImage:
          'repeating-linear-gradient(45deg, rgba(0,0,0,0.14) 0 2px, transparent 2px 6px)',
      }
    case 'fabric':
      return {
        ...base,
        backgroundImage:
          'repeating-linear-gradient(45deg, rgba(255,255,255,0.14) 0 1px, transparent 1px 4px), repeating-linear-gradient(-45deg, rgba(0,0,0,0.1) 0 1px, transparent 1px 4px)',
      }
    default:
      return base
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  const len = bytes.length
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i] ?? 0
    const b1 = i + 1 < len ? (bytes[i + 1] ?? 0) : 0
    const b2 = i + 2 < len ? (bytes[i + 2] ?? 0) : 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f] ?? ''
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f] ?? ''
    out += i + 1 < len ? (BASE64_ALPHABET[(triple >> 6) & 0x3f] ?? '') : '='
    out += i + 2 < len ? (BASE64_ALPHABET[triple & 0x3f] ?? '') : '='
  }
  return out
}

function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer().then((buf) => new Uint8Array(buf))
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (result instanceof ArrayBuffer) {
        resolve(new Uint8Array(result))
      } else {
        reject(new Error('Could not read file bytes'))
      }
    }
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'))
    reader.readAsArrayBuffer(file)
  })
}

function inferAssetFormat(uri: string): 'glb' | 'gltf' {
  const trimmed = uri.trim()
  if (/^data:model\/gltf\+json/i.test(trimmed) || /\.gltf(?:[?#]|$)/i.test(trimmed)) {
    return 'gltf'
  }
  return 'glb'
}

function summarizeAssetUri(asset: PartVisualAsset): string {
  if (asset.uri.startsWith('data:')) {
    const comma = asset.uri.indexOf(',')
    const approxBytes = comma >= 0 ? Math.round(((asset.uri.length - comma - 1) * 3) / 4) : 0
    const kb = Math.max(1, Math.round(approxBytes / 1024))
    return `Embedded .${asset.format} (~${kb} KB)`
  }
  return asset.uri.length > 48 ? `${asset.uri.slice(0, 45)}…` : asset.uri
}

function withoutVisualAsset(def: PartTypeDefinition): PartTypeDefinition {
  const copy: PartTypeDefinition = { ...def }
  delete copy.visualAsset
  return copy
}

function SwatchChip({ mat, className }: { readonly mat: MaterialDef | null; readonly className?: string }): ReactNode {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-block shrink-0 rounded border border-border bg-muted shadow-2xs',
        className ?? 'size-5',
      )}
      style={swatchStyleFor(mat)}
    />
  )
}

/**
 * Compact, trade-agnostic inspector panel for element finishes:
 * - Primary PBR material swatch picker (with search & category filters)
 * - Layered assembly (`material.layer_set`) selector with layer-stack bar & R-value
 * - Per-face finish overrides (Exterior/Interior for walls, Top/Bottom for slabs/ceilings/roofs)
 * - Optional glTF/GLB visual asset attachment for placed `part` elements (`save_part_types`)
 */
export function MaterialFinishPanel({
  model,
  el,
  what,
  submit,
  editBlocked,
  notify,
  libraryApiBase = '/api/library',
}: MaterialFinishPanelProps): ReactNode {
  // The add-ons' materials and layer sets, then the model's own project ones (catalog records).
  const registeredMaterials = allMaterials()
  const registeredLayerSets = allMaterialLayerSets()
  const materials = useMemo(() => {
    const own = projectMaterials(model)
    return own.length > 0 ? [...registeredMaterials, ...own] : registeredMaterials
  }, [registeredMaterials, model])
  const layerSets = useMemo(() => {
    const own = projectLayerSets(model)
    return own.length > 0 ? [...registeredLayerSets, ...own] : registeredLayerSets
  }, [registeredLayerSets, model])
  const rawPartType = el.kind === 'part' ? model.elements[el.typeId] : undefined
  const partType: PartTypeElement | null = rawPartType?.kind === 'part_type' ? rawPartType : null

  const [pickerOpen, setPickerOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<string>(ALL_CATEGORIES)
  const [facesOpen, setFacesOpen] = useState(false)
  const [uvOpen, setUvOpen] = useState(false)
  const [savingToLibrary, setSavingToLibrary] = useState(false)

  const currentAsset = partType?.definition.visualAsset
  const [draftKey, setDraftKey] = useState<string | null>(partType?.id ?? null)
  const [uriInput, setUriInput] = useState<string>(
    currentAsset && !currentAsset.uri.startsWith('data:') ? currentAsset.uri : '',
  )
  const [scaleInput, setScaleInput] = useState<string>(
    currentAsset?.scale !== undefined ? String(currentAsset.scale) : '',
  )
  const [uploadedGlb, setUploadedGlb] = useState<UploadedGlb | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  if ((partType?.id ?? null) !== draftKey) {
    setDraftKey(partType?.id ?? null)
    setUriInput(currentAsset && !currentAsset.uri.startsWith('data:') ? currentAsset.uri : '')
    setScaleInput(currentAsset?.scale !== undefined ? String(currentAsset.scale) : '')
    setUploadedGlb(null)
  }

  const categories = useMemo(() => {
    const seen = new Set<string>()
    for (const m of materials) {
      if (m.category && m.category.trim().length > 0) seen.add(m.category.trim())
    }
    return [...seen].sort((a, b) => a.localeCompare(b))
  }, [materials])

  const filteredMaterials = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return materials.filter((m) => {
      if (selectedCategory !== ALL_CATEGORIES && (m.category ?? '').trim() !== selectedCategory) return false
      if (!q) return true
      const hay = `${m.id} ${m.name} ${m.category ?? ''} ${m.pattern ?? ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [materials, searchQuery, selectedCategory])

  const currentUv = useMemo(() => resolveElementMaterialUvTransform(model, el), [el, model])

  if (materials.length === 0 && !partType) return null

  const blocked = editBlocked !== null
  const directValues = directValuesOf(el)
  const ownPrimaryId = stringValue(directValues, MATERIAL_ID_KEY)
  const activeMaterial = resolveElementMaterial(model, el)
  const ownProvenance = activeMaterial ? projectAssetProvenance(model.elements, activeMaterial.id) : null

  // Promote a project material to the person's own library (all their projects). The click is the approval;
  // the host decides which scopes a person may write, and shared scopes are refused until it allows them.
  const saveToMyLibrary = async (mat: MaterialDef) => {
    if (!libraryApiBase || typeof fetch !== 'function') {
      notify('No material library is connected here.', 'error')
      return
    }
    setSavingToLibrary(true)
    try {
      const body = libraryMaterialBody(mat, { scope: 'personal', provenance: projectAssetProvenance(model.elements, mat.id) })
      const res = await fetch(`${libraryApiBase}/materials`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      if (res.ok) notify(`Saved ${mat.name} to your library.`)
      else {
        const answer = (await res.json().catch(() => null)) as { readonly error?: string } | null
        notify(answer?.error ?? `The library didn't take ${mat.name} (${res.status}).`, 'error')
      }
    } catch {
      notify('The material library could not be reached.', 'error')
    } finally {
      setSavingToLibrary(false)
    }
  }

  const showLayerSet = supportsLayerSet(el.kind) && layerSets.length > 0
  const ownLayerSetId = stringValue(directValues, MATERIAL_LAYER_SET_KEY)
  const activeLayerSet = showLayerSet ? layerSetOf(model.elements, el) : null
  const layerSetThermal = activeLayerSet ? assemblyThermalSummary(activeLayerSet, { elements: model.elements }) : null
  const layerSetTotalMm = activeLayerSet ? layerSetThicknessMm(activeLayerSet) : 0

  const faceMaterials = resolveElementFaceMaterials(model, el)
  const hasAssemblyFaces =
    activeLayerSet !== null &&
    activeLayerSet.layers.length > 0 &&
    !(ownPrimaryId !== null && ownLayerSetId === null)
  const faceSpecs: readonly FaceSpec[] =
    materials.length === 0
      ? []
      : el.kind === 'wall'
        ? [
            {
              id: 'exterior',
              label: 'Exterior',
              key: MATERIAL_EXTERIOR_ID_KEY,
              resolved: faceMaterials.exterior,
              ownId: stringValue(directValues, MATERIAL_EXTERIOR_ID_KEY),
              fromAssembly: hasAssemblyFaces && stringValue(directValues, MATERIAL_EXTERIOR_ID_KEY) === null,
            },
            {
              id: 'interior',
              label: 'Interior',
              key: MATERIAL_INTERIOR_ID_KEY,
              resolved: faceMaterials.interior,
              ownId: stringValue(directValues, MATERIAL_INTERIOR_ID_KEY),
              fromAssembly: hasAssemblyFaces && stringValue(directValues, MATERIAL_INTERIOR_ID_KEY) === null,
            },
          ]
        : isHorizontalFaceHost(el.kind)
          ? [
              {
                id: 'top',
                label: 'Top',
                key: MATERIAL_TOP_ID_KEY,
                resolved: faceMaterials.top,
                ownId: stringValue(directValues, MATERIAL_TOP_ID_KEY),
                fromAssembly: hasAssemblyFaces && stringValue(directValues, MATERIAL_TOP_ID_KEY) === null,
              },
              {
                id: 'bottom',
                label: 'Bottom',
                key: MATERIAL_BOTTOM_ID_KEY,
                resolved: faceMaterials.bottom,
                ownId: stringValue(directValues, MATERIAL_BOTTOM_ID_KEY),
                fromAssembly: hasAssemblyFaces && stringValue(directValues, MATERIAL_BOTTOM_ID_KEY) === null,
              },
            ]
          : []

  const faceOverrideCount = faceSpecs.filter((f) => f.ownId !== null).length

  const submitElementValue = (key: string, value: string | null, label: string) => {
    const err = submit(
      { type: 'set_element_values', elementIds: [el.id], values: { [key]: value } },
      label,
    )
    if (err) notify(err, 'error')
  }

  const hasCustomUv = !isIdentityMaterialUvTransform(currentUv)

  const submitUvPatch = (patch: Readonly<Record<string, number | null>>, label: string) => {
    const err = submit(
      { type: 'set_element_values', elementIds: [el.id], values: patch },
      label,
    )
    if (err) notify(err, 'error')
  }

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > MAX_GLB_FILE_BYTES) {
      notify('Visual asset file must be 2 MB or smaller.', 'error')
      return
    }
    try {
      const bytes = await readFileBytes(file)
      const dataUri = `data:model/gltf-binary;base64,${bytesToBase64(bytes)}`
      if (dataUri.length > MAX_VISUAL_ASSET_URI_CHARS) {
        notify('Encoded visual asset exceeds the 2 MB storage limit.', 'error')
        return
      }
      setUploadedGlb({ name: file.name, sizeBytes: file.size, uri: dataUri })
      setUriInput('')
    } catch {
      notify('Could not read the selected .glb file.', 'error')
    }
  }

  const handleAttachVisualAsset = () => {
    if (!partType || blocked) return
    const targetUri = (uploadedGlb?.uri ?? uriInput).trim()
    if (!targetUri) {
      notify('Enter an https:// or /... .glb URL, or pick a local .glb file.', 'error')
      return
    }
    let parsedScale: number | undefined
    const trimmedScale = scaleInput.trim()
    if (trimmedScale.length > 0) {
      const num = Number(trimmedScale)
      if (!Number.isFinite(num) || num <= 0 || num > 1000) {
        notify('Scale must be a positive number up to 1000.', 'error')
        return
      }
      parsedScale = num
    }

    const candidate = {
      format: inferAssetFormat(targetUri),
      uri: targetUri,
      ...(parsedScale !== undefined ? { scale: parsedScale } : {}),
    }
    const parsed = partVisualAssetSchema.safeParse(candidate)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      notify(issue?.message ?? 'Invalid visual asset specification.', 'error')
      return
    }

    const nextDefinition: PartTypeDefinition = {
      ...partType.definition,
      visualAsset: parsed.data,
    }
    const label = `Attach visual asset to ${partType.definition.typeName}`
    const err = submit(
      {
        type: 'save_part_types',
        label,
        types: [{ typeId: partType.id, definition: nextDefinition }],
      },
      label,
    )
    if (err) {
      notify(err, 'error')
    } else {
      setUploadedGlb(null)
    }
  }

  const handleRemoveVisualAsset = () => {
    if (!partType || blocked) return
    const label = `Remove visual asset from ${partType.definition.typeName}`
    const err = submit(
      {
        type: 'save_part_types',
        label,
        types: [{ typeId: partType.id, definition: withoutVisualAsset(partType.definition) }],
      },
      label,
    )
    if (err) {
      notify(err, 'error')
    } else {
      setUriInput('')
      setScaleInput('')
      setUploadedGlb(null)
    }
  }

  return (
    <FieldGroup data-testid="material-finish-panel" className="gap-3">
      {materials.length > 0 ? (
        <Field data-testid="material-swatch-picker">
          <FieldLabel className="flex items-center gap-1.5">
            <Palette className="size-3.5 text-muted-foreground" />
            Material
          </FieldLabel>
          <Collapsible open={pickerOpen} onOpenChange={setPickerOpen}>
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="material-swatch-trigger"
                aria-label={`Select ${what} material`}
                disabled={blocked}
                className={cn(
                  'h-auto w-full justify-between gap-2 px-2.5 py-1.5 text-left text-xs font-normal',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <SwatchChip mat={activeMaterial} className="size-5" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-foreground">
                      {activeMaterial ? activeMaterial.name : 'Default material'}
                    </span>
                    <span className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                      {ownPrimaryId === null ? <span>Type default</span> : <span>Instance override</span>}
                      {activeMaterial ? (
                        <>
                          <span>·</span>
                          <span>R {(activeMaterial.roughness ?? 0.8).toFixed(2)}</span>
                          {(activeMaterial.metalness ?? 0) > 0 ? (
                            <span>M {(activeMaterial.metalness ?? 0).toFixed(2)}</span>
                          ) : null}
                        </>
                      ) : null}
                    </span>
                  </span>
                </span>
                {pickerOpen ? (
                  <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                )}
              </Button>
            </CollapsibleTrigger>

            <CollapsibleContent className="mt-2 space-y-2 rounded-md border border-border bg-muted/30 p-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  data-testid="material-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search materials..."
                  aria-label="Search materials"
                  className="h-7 bg-background pl-7 text-xs"
                  disabled={blocked}
                />
              </div>

              {categories.length > 0 ? (
                <div className="flex flex-wrap gap-1" role="group" aria-label="Material categories">
                  <Button
                    type="button"
                    variant={selectedCategory === ALL_CATEGORIES ? 'default' : 'ghost'}
                    size="xs"
                    data-testid="material-category-all"
                    onClick={() => setSelectedCategory(ALL_CATEGORIES)}
                    className={cn(
                      'h-auto rounded-full px-2 py-0.5 text-[10px]',
                      selectedCategory !== ALL_CATEGORIES && 'bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground',
                    )}
                  >
                    All
                  </Button>
                  {categories.map((cat) => (
                    <Button
                      key={cat}
                      type="button"
                      variant={selectedCategory === cat ? 'default' : 'ghost'}
                      size="xs"
                      data-testid={`material-category-${cat}`}
                      onClick={() => setSelectedCategory(selectedCategory === cat ? ALL_CATEGORIES : cat)}
                      className={cn(
                        'h-auto rounded-full px-2 py-0.5 text-[10px]',
                        selectedCategory !== cat && 'bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground',
                      )}
                    >
                      {formatCategoryLabel(cat)}
                    </Button>
                  ))}
                </div>
              ) : null}

              {filteredMaterials.length > 0 ? (
                <div className="grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
                  {filteredMaterials.map((m) => {
                    const isSelected = ownPrimaryId === m.id
                    return (
                      <Button
                        key={m.id}
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid={`material-swatch-${m.id}`}
                        disabled={blocked}
                        title={`${m.name} (R ${(m.roughness ?? 0.8).toFixed(2)}, M ${(m.metalness ?? 0).toFixed(2)})`}
                        onClick={() =>
                          submitElementValue(MATERIAL_ID_KEY, m.id, `Change ${what} material`)
                        }
                        className={cn(
                          'h-auto justify-start gap-1.5 rounded px-1.5 py-1 text-left text-[11px] font-normal',
                          isSelected
                            ? 'border-primary bg-background text-foreground ring-1 ring-primary'
                            : 'border-border bg-background/80 text-foreground hover:bg-muted',
                        )}
                      >
                        <SwatchChip mat={m} className="size-4" />
                        <span className="min-w-0 flex-1 truncate">{m.name}</span>
                        {isSelected ? <Check className="size-3 shrink-0 text-primary" /> : null}
                      </Button>
                    )
                  })}
                </div>
              ) : (
                <p className="py-2 text-center text-[11px] text-muted-foreground">No materials match.</p>
              )}

              <div className="flex items-center justify-end border-t border-border pt-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-testid="material-reset-default"
                  disabled={blocked || ownPrimaryId === null}
                  onClick={() => submitElementValue(MATERIAL_ID_KEY, null, `Reset ${what} material to default`)}
                >
                  <RotateCcw className="size-3" />
                  Use type default
                </Button>
              </div>
            </CollapsibleContent>
          </Collapsible>
          {activeMaterial && isProjectAssetRef(activeMaterial.id) ? (
            <div className="flex items-center justify-between gap-2" data-testid="material-project-row">
              <FieldDescription className="min-w-0 truncate">
                Saved in this model as <code>{activeMaterial.id}</code>
                {ownProvenance?.author ? ` · by ${ownProvenance.author}` : ''}
                {ownProvenance?.license ? ` · ${ownProvenance.license}` : ''}
              </FieldDescription>
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="material-save-to-library"
                disabled={savingToLibrary}
                onClick={() => void saveToMyLibrary(activeMaterial)}
              >
                <Upload className="size-3" />
                Save to my library
              </Button>
            </div>
          ) : null}
          {el.kind === 'ceiling' ? (
            <FieldDescription>
              Form:{' '}
              <strong className="capitalize">
                {((el as { readonly form?: string }).form ?? 'flat').replace(/_/g, ' ')}
              </strong>{' '}
              — switch between ACT ceiling tile, painted gypsum, or wood slats above.
            </FieldDescription>
          ) : null}
        </Field>
      ) : null}

      {showLayerSet ? (
        <Field data-testid="material-layer-set-section">
          <FieldLabel htmlFor="material-layer-set" className="flex items-center gap-1.5">
            <Layers className="size-3.5 text-muted-foreground" />
            Layered assembly
          </FieldLabel>
          <Select
            value={ownLayerSetId ?? NO_LAYER_SET}
            disabled={blocked}
            onValueChange={(v) =>
              submitElementValue(
                MATERIAL_LAYER_SET_KEY,
                v === NO_LAYER_SET ? null : v,
                `Change ${what} assembly`,
              )
            }
          >
            <SelectTrigger
              id="material-layer-set"
              size="sm"
              aria-label={`The ${what}'s layered assembly`}
              data-testid="material-layer-set-select"
            >
              <SelectValue placeholder="None (single material)" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_LAYER_SET}>
                {ownLayerSetId === null && activeLayerSet
                  ? `Type default (${layerSetLabel(activeLayerSet)})`
                  : 'None (single material)'}
              </SelectItem>
              <SelectSeparator />
              {layerSets.map((set) => (
                <SelectItem key={set.id} value={set.id}>
                  {layerSetLabel(set)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {activeLayerSet && layerSetThermal ? (
            <div className="space-y-1.5 rounded-md border border-border bg-muted/30 p-2">
              <div
                data-testid="material-layer-stack"
                aria-label="Assembly layer stack"
                className="flex h-4 w-full overflow-hidden rounded border border-border bg-muted"
              >
                {activeLayerSet.layers.map((layer, idx) => {
                  const layerMat = materialIn(model.elements, layer.materialId)
                  const weight = Math.max(layer.thicknessMm, 2)
                  return (
                    <div
                      key={`${layer.materialId}-${idx}`}
                      data-testid={`material-layer-strip-${idx}`}
                      title={`${layerMat?.name ?? layer.materialId} — ${layer.thicknessMm} mm${layer.function ? ` (${layer.function})` : ''}`}
                      className="h-full border-r border-border/50 last:border-r-0"
                      style={{
                        flexGrow: weight,
                        flexBasis: 0,
                        ...swatchStyleFor(layerMat),
                      }}
                    />
                  )
                })}
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span data-testid="material-layer-thickness" className="text-muted-foreground">
                  Total: <strong className="font-medium text-foreground">{Math.round(layerSetTotalMm)} mm</strong> (
                  {activeLayerSet.layers.length} layers)
                </span>
                {layerSetThermal.rImperial !== null ? (
                  <Badge variant="secondary" data-testid="material-layer-rvalue" className="px-1.5 py-0 text-[10px]">
                    R-{layerSetThermal.rImperial.toFixed(1)}
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    data-testid="material-layer-rvalue"
                    className="px-1.5 py-0 text-[10px]"
                    title={layerSetThermal.missingLayers.map(assemblyMissingLayerWords).join("; ")}
                  >
                    R not known: {layerSetThermal.missingThermalMaterials.length} material
                    {layerSetThermal.missingThermalMaterials.length === 1 ? "" : "s"} without conductivity
                  </Badge>
                )}
              </div>
              <ul className="space-y-0.5 text-[10px] text-muted-foreground">
                {activeLayerSet.layers.map((layer, idx) => {
                  const layerMat = materialIn(model.elements, layer.materialId)
                  return (
                    <li key={`${layer.materialId}-legend-${idx}`} className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <SwatchChip mat={layerMat} className="size-2.5 rounded-[2px]" />
                        <span className="truncate text-foreground">{layerMat?.name ?? layer.materialId}</span>
                      </span>
                      <span className="shrink-0 tabular-nums">{layer.thicknessMm} mm</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}
        </Field>
      ) : null}

      {faceSpecs.length > 0 ? (
        <div data-testid="material-face-overrides" className="rounded-md border border-border bg-background">
          <Collapsible open={facesOpen} onOpenChange={setFacesOpen}>
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="material-face-overrides-trigger"
                className="h-auto w-full justify-between gap-2 px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-muted/60"
              >
                <span className="flex items-center gap-1.5">
                  {facesOpen ? (
                    <ChevronDown className="size-3.5 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="size-3.5 text-muted-foreground" />
                  )}
                  Per-face finishes
                </span>
                <span className="flex items-center gap-1">
                  {faceOverrideCount > 0 ? (
                    <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                      {faceOverrideCount} custom
                    </Badge>
                  ) : hasAssemblyFaces ? (
                    <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                      From assembly
                    </Badge>
                  ) : null}
                </span>
              </Button>
            </CollapsibleTrigger>

            <CollapsibleContent className="space-y-2.5 border-t border-border p-2.5">
              {faceSpecs.map((face) => {
                const sourceText =
                  face.ownId !== null
                    ? 'Override'
                    : face.fromAssembly
                      ? 'From assembly'
                      : 'Primary'
                return (
                  <Field key={face.id} className="gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <FieldLabel htmlFor={`material-face-${face.id}`} className="text-xs">
                        {face.label}
                      </FieldLabel>
                      <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                        <SwatchChip mat={face.resolved} className="size-3" />
                        <span className="max-w-28 truncate">{face.resolved?.name ?? 'Default'}</span>
                        <span>({sourceText})</span>
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Select
                        value={face.ownId ?? NO_FACE_OVERRIDE}
                        disabled={blocked}
                        onValueChange={(v) =>
                          submitElementValue(
                            face.key,
                            v === NO_FACE_OVERRIDE ? null : v,
                            `Change ${what} ${face.label.toLowerCase()} finish`,
                          )
                        }
                      >
                        <SelectTrigger
                          id={`material-face-${face.id}`}
                          size="sm"
                          aria-label={`${face.label} face material`}
                          data-testid={`material-face-select-${face.id}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_FACE_OVERRIDE}>
                            {face.resolved
                              ? `Auto (${face.resolved.name})`
                              : 'Auto (inherit)'}
                          </SelectItem>
                          <SelectSeparator />
                          {materials.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {face.ownId !== null ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          data-testid={`material-face-reset-${face.id}`}
                          aria-label={`Reset ${face.label.toLowerCase()} face`}
                          disabled={blocked}
                          onClick={() =>
                            submitElementValue(
                              face.key,
                              null,
                              `Reset ${what} ${face.label.toLowerCase()} finish`,
                            )
                          }
                        >
                          <RotateCcw className="size-3" />
                        </Button>
                      ) : null}
                    </div>
                  </Field>
                )
              })}
            </CollapsibleContent>
          </Collapsible>
        </div>
      ) : null}

      {partType ? (
        <Field data-testid="visual-asset-section" className="gap-2 rounded-md border border-border bg-background p-2.5">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel className="flex items-center gap-1.5 text-xs">
              <Box className="size-3.5 text-muted-foreground" />
              Visual asset (.glb)
            </FieldLabel>
            {currentAsset ? (
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px] uppercase">
                {currentAsset.format}
              </Badge>
            ) : null}
          </div>

          <div
            data-testid="visual-asset-status"
            className="flex flex-wrap items-center justify-between gap-1 rounded bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground"
          >
            {currentAsset ? (
              <>
                <span className="min-w-0 truncate text-foreground">{summarizeAssetUri(currentAsset)}</span>
                {currentAsset.scale !== undefined && currentAsset.scale !== 1 ? (
                  <Badge variant="outline" className="px-1 py-0 text-[10px]">
                    ×{currentAsset.scale}
                  </Badge>
                ) : null}
              </>
            ) : (
              <span>Parametric CAD geometry</span>
            )}
          </div>

          <div className="space-y-1.5">
            <Input
              data-testid="visual-asset-uri-input"
              value={uriInput}
              onChange={(e) => {
                setUriInput(e.target.value)
                if (uploadedGlb) setUploadedGlb(null)
              }}
              placeholder="https://... or /assets/part.glb"
              aria-label="Visual asset URL"
              className="h-7 text-xs"
              disabled={blocked}
            />

            <div className="flex items-center gap-1.5">
              <Input
                ref={fileInputRef}
                type="file"
                accept=".glb,model/gltf-binary"
                data-testid="visual-asset-file-input"
                aria-label="Upload local .glb file"
                className="hidden"
                disabled={blocked}
                onChange={(e) => {
                  void handleFileChange(e)
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="visual-asset-upload-btn"
                disabled={blocked}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="size-3" />
                Choose .glb
              </Button>
              <Input
                data-testid="visual-asset-scale-input"
                type="number"
                step="0.1"
                min="0.01"
                max="1000"
                value={scaleInput}
                onChange={(e) => setScaleInput(e.target.value)}
                placeholder="Scale (1.0)"
                aria-label="Visual asset scale"
                className="h-6 w-24 text-xs"
                disabled={blocked}
              />
            </div>

            {uploadedGlb ? (
              <div className="flex items-center justify-between gap-1 rounded border border-border bg-muted/40 px-2 py-1 text-[10px]">
                <span className="truncate text-foreground">
                  {uploadedGlb.name} ({Math.max(1, Math.round(uploadedGlb.sizeBytes / 1024))} KB)
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setUploadedGlb(null)}
                  className="h-auto px-1 py-0 text-[10px] text-muted-foreground hover:text-foreground"
                >
                  Clear
                </Button>
              </div>
            ) : null}

            <div className="flex items-center gap-1.5 pt-0.5">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                data-testid="visual-asset-attach-btn"
                disabled={blocked || (!uploadedGlb && uriInput.trim().length === 0)}
                onClick={handleAttachVisualAsset}
              >
                Attach
              </Button>
              {currentAsset ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  data-testid="visual-asset-remove-btn"
                  disabled={blocked}
                  onClick={handleRemoveVisualAsset}
                >
                  <Trash2 className="size-3" />
                  Remove
                </Button>
              ) : null}
            </div>
          </div>

          <FieldDescription className="text-[11px]">
            Visual mesh only — clash checks, schedules, and 2D plans keep using parametric geometry.
          </FieldDescription>
        </Field>
      ) : null}

      <Collapsible open={uvOpen} onOpenChange={setUvOpen} className="border-t border-border pt-2">
        <div className="flex items-center justify-between gap-2">
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-testid="uv-mapping-toggle"
              className="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              {uvOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              Texture UV Mapping
              {hasCustomUv ? (
                <Badge variant="secondary" className="ml-1 px-1 py-0 text-[10px]">
                  Custom
                </Badge>
              ) : null}
            </Button>
          </CollapsibleTrigger>
          {hasCustomUv ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={blocked}
              data-testid="uv-mapping-reset"
              className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              onClick={() =>
                submitUvPatch(
                  {
                    [MATERIAL_UV_SCALE_U_KEY]: null,
                    [MATERIAL_UV_SCALE_V_KEY]: null,
                    [MATERIAL_UV_OFFSET_U_KEY]: null,
                    [MATERIAL_UV_OFFSET_V_KEY]: null,
                    [MATERIAL_UV_ROTATION_DEG_KEY]: null,
                  },
                  `Reset UV mapping on ${what}`,
                )
              }
            >
              <RotateCcw className="size-3" />
              Reset
            </Button>
          ) : null}
        </div>
        <CollapsibleContent className="pt-2">
          <div className="grid grid-cols-2 gap-2">
            <Field>
              <FieldLabel className="text-[11px]">Scale U</FieldLabel>
              <Input
                type="number"
                step="0.1"
                min="0.05"
                max="100"
                disabled={blocked}
                data-testid="uv-scale-u"
                value={String(currentUv.scaleU)}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n) && n >= 0.05) {
                    submitUvPatch({ [MATERIAL_UV_SCALE_U_KEY]: n }, `Scale U on ${what}`)
                  }
                }}
                className="h-7 text-xs tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel className="text-[11px]">Scale V</FieldLabel>
              <Input
                type="number"
                step="0.1"
                min="0.05"
                max="100"
                disabled={blocked}
                data-testid="uv-scale-v"
                value={String(currentUv.scaleV)}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n) && n >= 0.05) {
                    submitUvPatch({ [MATERIAL_UV_SCALE_V_KEY]: n }, `Scale V on ${what}`)
                  }
                }}
                className="h-7 text-xs tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel className="text-[11px]">Offset U</FieldLabel>
              <Input
                type="number"
                step="0.05"
                disabled={blocked}
                data-testid="uv-offset-u"
                value={String(currentUv.offsetU)}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n)) {
                    submitUvPatch({ [MATERIAL_UV_OFFSET_U_KEY]: n }, `Offset U on ${what}`)
                  }
                }}
                className="h-7 text-xs tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel className="text-[11px]">Offset V</FieldLabel>
              <Input
                type="number"
                step="0.05"
                disabled={blocked}
                data-testid="uv-offset-v"
                value={String(currentUv.offsetV)}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n)) {
                    submitUvPatch({ [MATERIAL_UV_OFFSET_V_KEY]: n }, `Offset V on ${what}`)
                  }
                }}
                className="h-7 text-xs tabular-nums"
              />
            </Field>
            <Field className="col-span-2">
              <FieldLabel className="text-[11px]">Rotation (°)</FieldLabel>
              <Input
                type="number"
                step="15"
                min="-180"
                max="180"
                disabled={blocked}
                data-testid="uv-rotation-deg"
                value={String(currentUv.rotationDeg)}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n)) {
                    submitUvPatch({ [MATERIAL_UV_ROTATION_DEG_KEY]: n }, `Rotate texture on ${what}`)
                  }
                }}
                className="h-7 text-xs tabular-nums"
              />
            </Field>
          </div>
          <FieldDescription className="pt-1 text-[11px]">
            Align brick courses, tile joints, or wood grain per element.
          </FieldDescription>
        </CollapsibleContent>
      </Collapsible>
    </FieldGroup>
  )
}
