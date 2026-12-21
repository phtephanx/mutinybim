'use client'

import { useEffect, useState, type ReactNode } from 'react'
import {
  TOOLBAR_LOCKABLE_CATEGORIES,
  VIEW_CATEGORY_LABELS,
  VIEW_MARKER_LOCK_LABELS,
  type LockableCategory,
  type ViewCategory,
  type ViewMarkerLockCategory,
} from '@permitzip/bim-kernel'
import { Button } from '@permitzip/bim-ui'
import type { SceneLightingPreset } from '@permitzip/bim-viewer-3d'
import BatteryCharging from 'lucide-react/icons/battery-charging'
import Check from 'lucide-react/icons/check'
import ChevronDown from 'lucide-react/icons/chevron-down'
import Download from 'lucide-react/icons/download'
import Eye from 'lucide-react/icons/eye'
import Grid2x2 from 'lucide-react/icons/grid-2x2'
import Lock from 'lucide-react/icons/lock'
import Moon from 'lucide-react/icons/moon'
import Sparkles from 'lucide-react/icons/sparkles'
import Sun from 'lucide-react/icons/sun'
import Sunrise from 'lucide-react/icons/sunrise'
import Sunset from 'lucide-react/icons/sunset'
import Unlock from 'lucide-react/icons/lock-open'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { toggleSelectionLock, useSelectionLocks } from './selection-locks'
import { SNAP_GRID_OPTIONS, setSnapGridMm, snapGridLabel, useSnapGridMm } from './snap-grid'

function lockCategoryLabel(category: LockableCategory): string {
  if (category in VIEW_MARKER_LOCK_LABELS) {
    return VIEW_MARKER_LOCK_LABELS[category as ViewMarkerLockCategory]
  }
  return VIEW_CATEGORY_LABELS[category as ViewCategory] ?? category.replace(/_/g, ' ')
}

const LOCKABLE_CATEGORIES: ReadonlyArray<{ readonly id: LockableCategory; readonly label: string }> =
  TOOLBAR_LOCKABLE_CATEGORIES.map((id) => ({ id, label: lockCategoryLabel(id) }))

interface ViewerLightingControls {
  setSun(azimuthDeg: number, elevationDeg: number): void
  setShadows(enabled: boolean): void
  setRenderQuality(quality: 'draft' | 'standard' | 'high' | 'studio'): void
  getRenderQuality?: () => 'draft' | 'standard' | 'high' | 'studio'
  setLightingPreset?(preset: SceneLightingPreset): void
  exportGlb?: () => Promise<Uint8Array>
}

const LIGHTING_PRESETS: readonly {
  readonly id: SceneLightingPreset
  readonly label: string
  readonly azimuth: number
  readonly elevation: number
  readonly shadows: boolean
  readonly activeTone: boolean
}[] = [
  { id: 'morning', label: 'Morning', azimuth: 55, elevation: 28, shadows: true, activeTone: false },
  { id: 'noon', label: 'Noon', azimuth: 135, elevation: 62, shadows: true, activeTone: false },
  { id: 'afternoon', label: 'Afternoon', azimuth: 235, elevation: 24, shadows: true, activeTone: false },
  { id: 'evening', label: 'Evening', azimuth: 268, elevation: 10, shadows: true, activeTone: true },
  { id: 'night', label: 'Night', azimuth: 210, elevation: 48, shadows: true, activeTone: true },
  { id: 'no_shadows', label: 'No shadows', azimuth: 135, elevation: 62, shadows: false, activeTone: false },
]

const QUALITY_ORDER = ['draft', 'standard', 'high', 'studio'] as const
const QUALITY_LABEL: Record<(typeof QUALITY_ORDER)[number], string> = { draft: 'Draft', standard: 'Std', high: 'High', studio: 'Studio' }

interface Props {
  readonly hasSelection: boolean
  readonly selectionLocked: boolean
  readonly canEdit: boolean
  readonly onTogglePin?: () => void
  readonly lockedCategories?: ReadonlySet<string>
  readonly onLockCategory?: (category: string, locked: boolean) => void
  readonly viewer?: ViewerLightingControls | null
  readonly lightingPreset?: SceneLightingPreset
  readonly onLightingPresetChange?: (preset: SceneLightingPreset) => void
  readonly realistic?: boolean
  readonly onToggleRealistic?: () => void
  readonly is3d?: boolean
  /** Hide legacy 3D sun/style/quality/GLB pills when unified into AtmosphereControlsPopover. */
  readonly hide3dRenderControls?: boolean
  readonly userId?: string
}

function PresetIcon({ preset }: { readonly preset: SceneLightingPreset }): ReactNode {
  if (preset === 'morning') return <Sunrise className="size-3" />
  if (preset === 'evening') return <Sunset className="size-3" />
  if (preset === 'night' || preset === 'night_blackout' || preset === 'night_blackout_90min') return <Moon className="size-3" />
  return <Sun className="size-3" />
}

/**
 * Compact Revit-style selection-lock + 3D time-of-day lighting/render-quality strip docked in the bottom status bar.
 * Uses only `@permitzip/bim-ui` controls and `--mutiny-*` theme tokens.
 */
export function SelectionLocksBar({
  hasSelection,
  selectionLocked,
  canEdit,
  onTogglePin,
  lockedCategories,
  onLockCategory,
  viewer,
  lightingPreset,
  onLightingPresetChange,
  realistic = false,
  onToggleRealistic,
  is3d = false,
  hide3dRenderControls = false,
  userId,
}: Props): ReactNode {
  const locks = useSelectionLocks()
  const snapGridMm = useSnapGridMm(userId)
  const snapLabel = snapGridLabel(snapGridMm)
  const [localPreset, setLocalPreset] = useState<SceneLightingPreset>('noon')
  const [quality, setQuality] = useState<'draft' | 'standard' | 'high' | 'studio'>(() => viewer?.getRenderQuality?.() ?? 'standard')
  const [exportingGlb, setExportingGlb] = useState(false)

  useEffect(() => {
    const current = viewer?.getRenderQuality?.()
    if (current) setQuality(current)
  }, [viewer])

  const currentPreset = lightingPreset ?? localPreset
  const isEmergencyMode = currentPreset === 'night_blackout' || currentPreset === 'night_blackout_90min'
  const isLitMode = currentPreset === 'evening' || currentPreset === 'night' || isEmergencyMode
  const baseTimePreset: SceneLightingPreset = isEmergencyMode ? 'night' : currentPreset
  const presetEntry = LIGHTING_PRESETS.find((p) => p.id === baseTimePreset) ?? LIGHTING_PRESETS[1]!

  const applyPreset = (nextId: SceneLightingPreset) => {
    setLocalPreset(nextId)
    if (onLightingPresetChange) {
      onLightingPresetChange(nextId)
    } else if (viewer?.setLightingPreset) {
      viewer.setLightingPreset(nextId)
    } else {
      const entry = LIGHTING_PRESETS.find((p) => p.id === nextId) ?? LIGHTING_PRESETS[1]!
      viewer?.setSun(entry.azimuth, entry.elevation)
      viewer?.setShadows(entry.shadows)
    }
  }

  const cycleSun = () => {
    const idx = LIGHTING_PRESETS.findIndex((p) => p.id === baseTimePreset)
    const next = LIGHTING_PRESETS[(idx + 1) % LIGHTING_PRESETS.length]!
    applyPreset(next.id)
  }

  // Dedicated 1-click toggle between Normal lighting, Emergency Initial (0 min), and Emergency 90-Min battery derate
  const cycleEmergencyMode = () => {
    if (currentPreset === 'night_blackout') {
      applyPreset('night_blackout_90min')
    } else if (currentPreset === 'night_blackout_90min') {
      applyPreset('night')
    } else {
      applyPreset('night_blackout')
    }
  }

  const cycleQuality = () => {
    const next = QUALITY_ORDER[(QUALITY_ORDER.indexOf(quality) + 1) % QUALITY_ORDER.length]!
    setQuality(next)
    viewer?.setRenderQuality(next)
  }

  const downloadGlb = () => {
    if (!viewer?.exportGlb || exportingGlb) return
    setExportingGlb(true)
    void viewer
      .exportGlb()
      .then((bytes) => {
        const blob = new Blob([new Uint8Array(bytes)], { type: 'model/gltf-binary' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = 'mutinybim-scene.glb'
        document.body.appendChild(link)
        link.click()
        link.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      })
      .finally(() => setExportingGlb(false))
  }

  return (
    <div
      className="ml-auto flex shrink-0 items-center gap-1"
      data-testid="selection-locks-bar"
      role="toolbar"
      aria-label="Selection locks and snap grid"
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant={snapGridMm <= 0 ? 'default' : 'outline'}
            title={`Snap grid increment: ${snapLabel}. Click to change (Free, 1/2", 1", 3", 6", 12"). Hold Alt while dragging for temporary free-drag.`}
            aria-label={`Snap grid: ${snapLabel}`}
            data-testid="snap-grid-trigger"
          >
            <Grid2x2 className="size-3" />
            Snap: {snapLabel}
            <ChevronDown className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44" data-testid="snap-grid-menu">
          <DropdownMenuLabel className="text-xs">Snap increment</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {SNAP_GRID_OPTIONS.map((opt) => {
            const active = Math.abs(opt.mm - snapGridMm) < 0.05
            return (
              <DropdownMenuItem
                key={opt.shortLabel}
                onSelect={() => setSnapGridMm(opt.mm, userId)}
                data-testid={`snap-grid-option-${opt.shortLabel}`}
                className="flex items-center justify-between text-xs"
              >
                <span>{opt.label}</span>
                {active && <Check className="size-3 text-primary" />}
              </DropdownMenuItem>
            )
          })}
          <DropdownMenuSeparator />
          <div className="px-2 py-1 text-[11px] text-muted-foreground">Hold Alt while dragging for free move.</div>
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
      <span className="px-1 text-[11px] font-medium text-muted-foreground select-none">Select:</span>
      <Button
        size="sm"
        variant={locks.rooms ? 'outline' : 'ghost'}
        onClick={() => toggleSelectionLock('rooms')}
        aria-pressed={locks.rooms}
        title={locks.rooms ? 'Rooms & spaces are selectable (click to lock)' : 'Rooms & spaces locked so they stay out of the way (click to allow selecting)'}
        data-testid="lock-toggle-rooms"
      >
        {locks.rooms ? <Unlock className="size-3" /> : <Lock className="size-3" />}
        Rooms
      </Button>
      <Button
        size="sm"
        variant={locks.locked ? 'outline' : 'ghost'}
        onClick={() => toggleSelectionLock('locked')}
        aria-pressed={locks.locked}
        title={
          locks.locked
            ? 'Locked elements & locked categories can be clicked (still protected from moving). Click to make them unselectable.'
            : 'Locked elements & locked categories (e.g. Walls, Grids) are unselectable so you cannot accidentally grab or move them. Click to allow selecting.'
        }
        data-testid="lock-toggle-pinned"
      >
        {locks.locked ? <Unlock className="size-3" /> : <Lock className="size-3" />}
        Locked
      </Button>
      <Button
        size="sm"
        variant={locks.links ? 'outline' : 'ghost'}
        onClick={() => toggleSelectionLock('links')}
        aria-pressed={locks.links}
        title={locks.links ? 'Linked models are selectable (click to ignore linked models)' : 'Linked models are unselectable (click to allow selecting)'}
        data-testid="lock-toggle-links"
      >
        {locks.links ? <Unlock className="size-3" /> : <Lock className="size-3" />}
        Links
      </Button>
      <Button
        size="sm"
        variant={locks.showLocked ? 'default' : 'ghost'}
        onClick={() => toggleSelectionLock('showLocked')}
        aria-pressed={locks.showLocked}
        title={locks.showLocked ? 'Hide locked element highlight overlay' : 'Highlight every locked element and locked category on the drawing'}
        data-testid="lock-toggle-show-locked"
      >
        <Eye className="size-3" />
        Show locked
      </Button>
      {canEdit && onLockCategory && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant={(lockedCategories?.size ?? 0) > 0 ? 'outline' : 'ghost'}
              title="Lock entire categories (e.g. Walls, Grids, Floors) so they cannot be selected or moved while drafting"
              data-testid="lock-category-menu"
            >
              <Lock className="size-3" />
              Categories{(lockedCategories?.size ?? 0) > 0 ? ` (${lockedCategories!.size})` : ''}
              <ChevronDown className="size-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel className="text-xs">Lock categories (unselectable when Select: Locked is off)</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {LOCKABLE_CATEGORIES.map((cat) => {
              const isLocked = lockedCategories?.has(cat.id) ?? false
              return (
                <DropdownMenuItem
                  key={cat.id}
                  onSelect={(e) => {
                    e.preventDefault()
                    onLockCategory(cat.id, !isLocked)
                  }}
                  className="flex cursor-pointer items-center justify-between gap-2 text-xs"
                  data-testid={isLocked ? `unlock-cat-${cat.id}` : `lock-cat-${cat.id}`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    {isLocked ? <Lock className="size-3 text-warning-600" /> : <Unlock className="size-3 text-muted-foreground/50" />}
                    <span className={isLocked ? 'font-medium' : ''}>{cat.label}</span>
                  </span>
                  <span className={isLocked ? 'text-[11px] font-medium text-warning-700 dark:text-warning-400' : 'text-[11px] text-muted-foreground'}>
                    {isLocked ? 'Locked' : 'Unlocked'}
                  </span>
                </DropdownMenuItem>
              )
            })}
            {(lockedCategories?.size ?? 0) > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="cursor-pointer justify-center text-xs text-muted-foreground"
                  onSelect={() => {
                    for (const cat of [...lockedCategories!]) onLockCategory(cat, false)
                  }}
                >
                  Unlock all categories
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {hasSelection && canEdit && onTogglePin && (
        <Button
          size="sm"
          variant={selectionLocked ? 'default' : 'outline'}
          onClick={onTogglePin}
          title={selectionLocked ? 'Unlock selected element(s)' : 'Lock selected element(s) so they cannot be accidentally selected or moved'}
          data-testid="selection-pin-button"
        >
          {selectionLocked ? <Unlock className="size-3" /> : <Lock className="size-3" />}
          {selectionLocked ? 'Unlock' : 'Lock'}
        </Button>
      )}
      {is3d && viewer && !hide3dRenderControls && (
        <>
          <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />
          <Button
            size="sm"
            variant={presetEntry.activeTone ? 'default' : presetEntry.shadows ? 'outline' : 'ghost'}
            onClick={cycleSun}
            title="Cycle 3D time of day (Morning / Noon / Afternoon / Evening lights / Night lights / No shadows)"
            data-testid="sun-preset-toggle"
          >
            <PresetIcon preset={presetEntry.id} />
            {presetEntry.label}
          </Button>
          {isLitMode && (
            <Button
              size="sm"
              variant={isEmergencyMode ? 'default' : 'outline'}
              onClick={cycleEmergencyMode}
              title={
                currentPreset === 'night_blackout'
                  ? 'Emergency Initial (0 min) — emergency lights at rated emergency_lumens, exit-combo heads ON. Click for 90-Min battery derate.'
                  : currentPreset === 'night_blackout_90min'
                    ? 'Emergency 90-Min (NFPA 101 end-of-discharge) — battery-backed lights derated to 60%. Click to restore Normal power.'
                    : 'Normal power — click to simulate Emergency Blackout (egress lights only at emergency_lumens)'
              }
              data-testid="emergency-lighting-toggle"
            >
              <BatteryCharging className="size-3" />
              {currentPreset === 'night_blackout'
                ? 'EM Initial'
                : currentPreset === 'night_blackout_90min'
                  ? 'EM 90-Min'
                  : 'Normal'}
            </Button>
          )}
          {onToggleRealistic && (
            <Button
              size="sm"
              variant={realistic ? 'default' : 'outline'}
              onClick={onToggleRealistic}
              aria-pressed={realistic}
              title={
                realistic
                  ? 'Realistic PBR rendering active (physical materials, procedural textures, physical sky, AO & bloom). Click for Shaded with edges.'
                  : 'Switch 3D view to Realistic PBR rendering (physical materials, procedural textures, physical sky, AO & bloom)'
              }
              data-testid="realistic-style-toggle"
            >
              <Eye className="size-3" />
              {realistic ? 'Realistic' : 'Shaded'}
            </Button>
          )}
          <Button
            size="sm"
            variant={quality === 'high' || quality === 'studio' ? 'default' : 'ghost'}
            onClick={cycleQuality}
            title="Cycle 3D rendering quality (Draft / Standard / High 4K shadows / Studio progressive accumulation)"
            data-testid="render-quality-toggle"
          >
            <Sparkles className="size-3" />
            {QUALITY_LABEL[quality]}
          </Button>
          {viewer.exportGlb && (
            <Button
              size="sm"
              variant="ghost"
              onClick={downloadGlb}
              disabled={exportingGlb}
              title="Export current 3D scene as binary glTF 2.0 (.glb) for Blender, Unreal Engine, or Twinmotion"
              data-testid="export-glb-button"
            >
              <Download className="size-3" />
              {exportingGlb ? 'Exporting…' : 'GLB'}
            </Button>
          )}
        </>
      )}
    </div>
  )
}
