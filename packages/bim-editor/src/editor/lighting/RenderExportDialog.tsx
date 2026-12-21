'use client'

import { useEffect, useMemo, useState } from 'react'
import { Switch } from '@permitzip/bim-ui'
import { Camera, CircleAlert, Clapperboard, Download, Music, Play, Plus, Square, X } from 'lucide-react'
import {
  STILL_RESOLUTION_PRESETS,
  cameraPathDurationSec,
  type CameraPath,
  type StillRenderBackendId,
  type StillRenderFormat,
  type StillRenderSpec,
  type StillResolutionPreset,
} from '@permitzip/bim-kernel'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { cn } from '../../ui/cn'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../ui/dialog'
import { Field, FieldDescription, FieldLabel } from '../../ui/field'
import { Progress } from '../../ui/progress'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/select'
import { Separator } from '../../ui/separator'
import { Spinner } from '../../ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs'

/** Minimal saved 3D view descriptor used to offer building a flythrough path. */
export interface RenderExportSavedViewItem {
  readonly id: string
  readonly name: string
  readonly hasCamera: boolean
}

/** Still image render request emitted when the user submits the Still Image tab. */
export type RenderStillRequest = Pick<
  StillRenderSpec,
  'width' | 'height' | 'format' | 'samples' | 'backendId' | 'quality' | 'filename'
> & { readonly saveToModel?: boolean }

/** Live progressive convergence readout for an in-flight still render. */
export interface RenderStillProgressInfo {
  readonly sample: number
  readonly totalSamples: number
  readonly phase: string
}

/** Flythrough recording/export request emitted when the user exports a camera path. */
export interface RenderFlythroughRequest {
  readonly path: CameraPath
  readonly saveToModel?: boolean
  readonly mode: 'auto' | 'video' | 'frames'
}

/** A saved presentation flythrough (a 3D view's `flythrough`) offered in the Flythrough tab, keyed by its camera path id. */
export interface RenderExportStoryboardInfo {
  readonly viewId: string
  /** Video length with title cards and holds. */
  readonly durationSec: number
  readonly shots: readonly { readonly label?: string; readonly caption?: string; readonly holdSec?: number }[]
  readonly titleCards: readonly { readonly title: string; readonly subtitle?: string; readonly atShot: number; readonly durationSec: number }[]
  readonly soundtrack?: { readonly uri: string; readonly title?: string; readonly credit?: string }
}

/** What a storyboard preview shows right now (captions and title cards are drawn on the export, listed here while previewing). */
export interface RenderFlythroughPreviewFrame {
  readonly shotLabel?: string
  readonly caption?: string
  readonly title?: string
  readonly subtitle?: string
}

/** Live frame readout for an in-flight flythrough export. */
export interface RenderFlythroughProgressInfo {
  readonly frame: number
  readonly totalFrames: number
  readonly timeSec: number
}

export interface RenderExportDialogProps {
  /** Controlled open state (optional; defaults to uncontrolled internal state). */
  readonly open?: boolean
  /** Callback when the dialog open state changes. */
  readonly onOpenChange?: (open: boolean) => void
  /** Disable opening the render export dialog (e.g. outside 3D views). */
  readonly disabled?: boolean
  /** Hide the inline status-bar trigger button when opened from an external menu/popover. */
  readonly hideTrigger?: boolean
  /** Optional extra classes for the trigger button. */
  readonly className?: string
  /** Saved 3D views available for creating a flythrough path. */
  readonly savedViews?: readonly RenderExportSavedViewItem[]
  /** Saved or showcase camera paths available in the Flythrough tab. */
  readonly cameraPaths?: readonly CameraPath[]
  /** Default filename stem (with or without extension) for still captures. */
  readonly defaultFilename?: string
  /** Trigger a high-resolution still render and download. */
  readonly canSaveRender?: boolean
  readonly onRenderStill?: (request: RenderStillRequest) => void | Promise<void>
  /** Cancel an in-progress still render. */
  readonly onCancelStill?: () => void
  /** True while a still render is currently running. */
  readonly renderingStill?: boolean
  /** Live progressive convergence info while rendering a still. */
  readonly stillProgress?: RenderStillProgressInfo | null
  /** Optional status message displayed in the Still Image tab. */
  readonly stillStatus?: string | null
  /** Optional error notice displayed in the Still Image tab. */
  readonly stillError?: string | null
  /** Build a new CameraPath from saved 3D views (shown when >= 2 camera views exist). */
  readonly onBuildPathFromViews?: () => CameraPath | void | Promise<CameraPath | void>
  /** Start live viewport preview playback of the selected camera path. */
  readonly onPreviewFlythrough?: (path: CameraPath) => void | Promise<void>
  /** Stop an active flythrough preview. */
  readonly onStopPreviewFlythrough?: () => void
  /** True while a flythrough preview is actively playing. */
  readonly previewingFlythrough?: boolean
  /** Export the selected camera path as video or PNG frames. */
  readonly onExportFlythrough?: (request: RenderFlythroughRequest) => void | Promise<void>
  /** Cancel an in-progress flythrough recording/export. */
  readonly onCancelFlythrough?: () => void
  /** True while a flythrough export is currently recording. */
  readonly exportingFlythrough?: boolean
  /** Live frame progress info while recording a flythrough. */
  readonly flythroughProgress?: RenderFlythroughProgressInfo | null
  /** Optional status message displayed in the Flythrough tab. */
  readonly flythroughStatus?: string | null
  /** Optional error notice displayed in the Flythrough tab. */
  readonly flythroughError?: string | null
  /** Saved flythroughs (storyboards) by camera path id: shots, captions, title cards, soundtrack. */
  readonly storyboards?: Readonly<Record<string, RenderExportStoryboardInfo>>
  /** The caption or title card on screen during a storyboard preview. */
  readonly previewFrame?: RenderFlythroughPreviewFrame | null
}

type RenderTabId = 'still' | 'flythrough'
type StillQualityPreset = 'realtime' | 'studio' | 'pathtracer_32' | 'pathtracer_64'
type FlythroughExportMode = RenderFlythroughRequest['mode']

interface StillFormatOption {
  readonly id: StillRenderFormat
  readonly label: string
  readonly shortLabel: string
}

interface StillQualityOption {
  readonly id: StillQualityPreset
  readonly label: string
  readonly samples: number
  readonly backendId: StillRenderBackendId
}

interface FlythroughModeOption {
  readonly id: 'auto' | 'frames'
  readonly label: string
}

const RESOLUTION_PRESET_KEYS: readonly StillResolutionPreset[] = [
  'hd_1080p',
  'qhd_1440p',
  'uhd_4k',
  'square_2k',
]

const STILL_FORMAT_OPTIONS: readonly StillFormatOption[] = [
  { id: 'png', label: 'PNG (Lossless)', shortLabel: 'PNG' },
  { id: 'jpeg', label: 'JPEG (Compressed)', shortLabel: 'JPEG' },
  { id: 'webp', label: 'WebP (Compact)', shortLabel: 'WebP' },
  { id: 'exr', label: 'EXR (16-bit Linear HDR)', shortLabel: 'EXR' },
]

const STILL_QUALITY_OPTIONS: Readonly<Record<StillQualityPreset, StillQualityOption>> = {
  realtime: {
    id: 'realtime',
    label: 'Realtime (1 spp · Fast)',
    samples: 1,
    backendId: 'viewer.realistic',
  },
  studio: {
    id: 'studio',
    label: 'Studio (16 spp · Soft Lighting)',
    samples: 16,
    backendId: 'viewer.studio',
  },
  pathtracer_32: {
    id: 'pathtracer_32',
    label: 'Path-Traced (32 spp · Balanced)',
    samples: 32,
    backendId: 'viewer.pathtracer',
  },
  pathtracer_64: {
    id: 'pathtracer_64',
    label: 'Path-Traced (64 spp · High)',
    samples: 64,
    backendId: 'viewer.pathtracer',
  },
}

const STILL_QUALITY_KEYS: readonly StillQualityPreset[] = [
  'realtime',
  'studio',
  'pathtracer_32',
  'pathtracer_64',
]

const FLYTHROUGH_MODE_OPTIONS: readonly FlythroughModeOption[] = [
  { id: 'auto', label: 'WebM Video (Auto)' },
  { id: 'frames', label: 'PNG Frames' },
]

const DEFAULT_STILL_QUALITY = 0.92
const EMPTY_PATHS: readonly CameraPath[] = []
const EMPTY_STORYBOARDS: Readonly<Record<string, RenderExportStoryboardInfo>> = {}
const EMPTY_VIEWS: readonly RenderExportSavedViewItem[] = []

function isStillResolutionPreset(value: string): value is StillResolutionPreset {
  return value in STILL_RESOLUTION_PRESETS
}

function isStillRenderFormat(value: string): value is StillRenderFormat {
  return STILL_FORMAT_OPTIONS.some((opt) => opt.id === value)
}

function isStillQualityPreset(value: string): value is StillQualityPreset {
  return value in STILL_QUALITY_OPTIONS
}

function isFlythroughMode(value: string): value is FlythroughExportMode {
  return value === 'auto' || value === 'video' || value === 'frames'
}

function clampPercent(completed: number, total: number): number {
  if (!Number.isFinite(completed) || !Number.isFinite(total) || total <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((completed / total) * 100)))
}

function formatDurationSec(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s'
  return Number.isInteger(seconds) ? `${seconds}s` : `${seconds.toFixed(1)}s`
}

function formatCameraPathOptionLabel(path: CameraPath, storyboard?: RenderExportStoryboardInfo): string {
  if (storyboard) {
    return `${path.name} (Saved flythrough · ${storyboard.shots.length} shots · ${formatDurationSec(storyboard.durationSec)})`
  }
  const duration = formatDurationSec(cameraPathDurationSec(path))
  return `${path.name} (${path.keyframes.length} keyframes · ${duration} · ${path.fps} fps)`
}

function buildStillFilename(defaultFilename: string | undefined, format: StillRenderFormat): string {
  const trimmed = defaultFilename?.trim()
  const stem = (trimmed && trimmed.length > 0 ? trimmed : 'render').replace(
    /\.(png|jpe?g|webp|exr)$/i,
    '',
  )
  return `${stem || 'render'}.${format}`
}

function errorMessageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback
}

/**
 * Compact Render & Export trigger + modal dialog for high-resolution progressive
 * still captures (PNG/JPEG/WebP/EXR) and deterministic camera-path flythroughs.
 */
export function RenderExportDialog({
  open: controlledOpen,
  onOpenChange,
  disabled = false,
  hideTrigger = false,
  className,
  savedViews = EMPTY_VIEWS,
  cameraPaths = EMPTY_PATHS,
  defaultFilename,
  canSaveRender,
  onRenderStill,
  onCancelStill,
  renderingStill = false,
  stillProgress = null,
  stillStatus = null,
  stillError = null,
  onBuildPathFromViews,
  onPreviewFlythrough,
  onStopPreviewFlythrough,
  previewingFlythrough = false,
  onExportFlythrough,
  onCancelFlythrough,
  exportingFlythrough = false,
  flythroughProgress = null,
  flythroughStatus = null,
  flythroughError = null,
  storyboards = EMPTY_STORYBOARDS,
  previewFrame = null,
}: RenderExportDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<RenderTabId>('still')

  // Still Image settings
  const [resolutionPreset, setResolutionPreset] = useState<StillResolutionPreset>('hd_1080p')
  const [format, setFormat] = useState<StillRenderFormat>('png')
  const [qualityPreset, setQualityPreset] = useState<StillQualityPreset>('pathtracer_32')
  const [localStillError, setLocalStillError] = useState<string | null>(null)

  // Flythrough settings
  const [selectedPathId, setSelectedPathId] = useState<string>(() => cameraPaths[0]?.id ?? '')
  const [flythroughMode, setFlythroughMode] = useState<FlythroughExportMode>('auto')
  const [buildingPath, setBuildingPath] = useState(false)
  const [localFlythroughError, setLocalFlythroughError] = useState<string | null>(null)

  const isOpen = controlledOpen ?? uncontrolledOpen
  const handleOpenChange = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next)
    onOpenChange?.(next)
  }

  const selectedPath = useMemo(() => {
    if (cameraPaths.length === 0) return null
    return cameraPaths.find((path) => path.id === selectedPathId) ?? cameraPaths[0] ?? null
  }, [cameraPaths, selectedPathId])
  const selectedStoryboard = selectedPath ? storyboards[selectedPath.id] : undefined

  useEffect(() => {
    const resolvedId = selectedPath?.id ?? ''
    if (resolvedId !== selectedPathId) {
      setSelectedPathId(resolvedId)
    }
  }, [selectedPath, selectedPathId])

  const cameraViewCount = useMemo(
    () => savedViews.filter((view) => view.hasCamera).length,
    [savedViews],
  )

  const activeResolution = STILL_RESOLUTION_PRESETS[resolutionPreset]
  const activeQuality = STILL_QUALITY_OPTIONS[qualityPreset]
  const activeFormatMeta =
    STILL_FORMAT_OPTIONS.find((opt) => opt.id === format) ?? STILL_FORMAT_OPTIONS[0]!

  const stillPercent = stillProgress
    ? clampPercent(stillProgress.sample, stillProgress.totalSamples)
    : 0
  const flythroughPercent = flythroughProgress
    ? clampPercent(flythroughProgress.frame, flythroughProgress.totalFrames)
    : 0

  const [saveStill, setSaveStill] = useState(false)
  const [saveVideo, setSaveVideo] = useState(false)
  const effectiveStillError = stillError ?? localStillError
  const effectiveFlythroughError = flythroughError ?? localFlythroughError

  const handleRenderStillClick = () => {
    if (!onRenderStill || renderingStill) return
    setLocalStillError(null)
    const request: RenderStillRequest = {
      width: activeResolution.width,
      height: activeResolution.height,
      format,
      samples: activeQuality.samples,
      backendId: activeQuality.backendId,
      quality: DEFAULT_STILL_QUALITY,
      ...(canSaveRender && saveStill && { saveToModel: true }),
      filename: buildStillFilename(defaultFilename, format),
    }
    void Promise.resolve(onRenderStill(request)).catch((err: unknown) => {
      setLocalStillError(errorMessageOf(err, 'Still render failed.'))
    })
  }

  const handleBuildPathClick = () => {
    if (!onBuildPathFromViews || buildingPath || exportingFlythrough) return
    setLocalFlythroughError(null)
    setBuildingPath(true)
    void Promise.resolve(onBuildPathFromViews())
      .then((created) => {
        if (created && typeof created.id === 'string') {
          setSelectedPathId(created.id)
        }
      })
      .catch((err: unknown) => {
        setLocalFlythroughError(errorMessageOf(err, 'Could not build camera path from 3D views.'))
      })
      .finally(() => {
        setBuildingPath(false)
      })
  }

  const handlePreviewToggle = () => {
    setLocalFlythroughError(null)
    if (previewingFlythrough) {
      onStopPreviewFlythrough?.()
      return
    }
    if (!selectedPath || !onPreviewFlythrough || exportingFlythrough) return
    void Promise.resolve(onPreviewFlythrough(selectedPath)).catch((err: unknown) => {
      setLocalFlythroughError(errorMessageOf(err, 'Could not preview camera path.'))
    })
  }

  const handleExportFlythroughClick = () => {
    if (!selectedPath || !onExportFlythrough || exportingFlythrough) return
    setLocalFlythroughError(null)
    const request: RenderFlythroughRequest = {
      path: selectedPath,
      mode: flythroughMode,
      ...(canSaveRender && saveVideo && flythroughMode !== 'frames' && { saveToModel: true }),
    }
    void Promise.resolve(onExportFlythrough(request)).catch((err: unknown) => {
      setLocalFlythroughError(errorMessageOf(err, 'Flythrough export failed.'))
    })
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      {!hideTrigger && (
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            className={cn('h-7 gap-1.5 px-2.5 text-xs', className)}
            data-testid="render-export-trigger"
            title="Render high-resolution still images or export camera flythroughs"
          >
            <Camera data-icon="inline-start" />
            Render
          </Button>
        </DialogTrigger>
      )}

      <DialogContent
        className="border-border bg-popover text-foreground sm:max-w-lg"
        data-testid="render-export-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Camera className="size-4 text-muted-foreground" />
            Render &amp; Export
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Capture progressive high-resolution stills or record smooth camera flythroughs from the
            active 3D scene.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(next) => {
            if (next === 'still' || next === 'flythrough') {
              setActiveTab(next)
            }
          }}
        >
          <TabsList className="grid w-full grid-cols-2" aria-label="Render export mode">
            <TabsTrigger value="still" data-testid="render-tab-still">
              Still Image
            </TabsTrigger>
            <TabsTrigger value="flythrough" data-testid="render-tab-flythrough">
              Flythrough
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Still Image */}
          <TabsContent value="still" className="mt-3 flex flex-col gap-3">
            <Field className="gap-1.5">
              <FieldLabel
                htmlFor="render-resolution-select"
                className="text-xs font-medium text-foreground"
              >
                Resolution
              </FieldLabel>
              <Select
                value={resolutionPreset}
                disabled={renderingStill}
                onValueChange={(next) => {
                  if (isStillResolutionPreset(next)) setResolutionPreset(next)
                }}
              >
                <SelectTrigger
                  id="render-resolution-select"
                  size="sm"
                  aria-label="Resolution preset"
                  data-testid="render-resolution-select"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {RESOLUTION_PRESET_KEYS.map((key) => (
                      <SelectItem key={key} value={key} className="text-xs">
                        {STILL_RESOLUTION_PRESETS[key].label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor="render-format-select"
                  className="text-xs font-medium text-foreground"
                >
                  Format
                </FieldLabel>
                <Select
                  value={format}
                  disabled={renderingStill}
                  onValueChange={(next) => {
                    if (isStillRenderFormat(next)) setFormat(next)
                  }}
                >
                  <SelectTrigger
                    id="render-format-select"
                    size="sm"
                    aria-label="Still image format"
                    data-testid="render-format-select"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {STILL_FORMAT_OPTIONS.map((opt) => (
                        <SelectItem key={opt.id} value={opt.id} className="text-xs">
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="gap-1.5">
                <FieldLabel
                  htmlFor="render-quality-select"
                  className="text-xs font-medium text-foreground"
                >
                  Quality / Renderer
                </FieldLabel>
                <Select
                  value={qualityPreset}
                  disabled={renderingStill}
                  onValueChange={(next) => {
                    if (isStillQualityPreset(next)) setQualityPreset(next)
                  }}
                >
                  <SelectTrigger
                    id="render-quality-select"
                    size="sm"
                    aria-label="Render quality and backend"
                    data-testid="render-quality-select"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {STILL_QUALITY_KEYS.map((key) => (
                        <SelectItem key={key} value={key} className="text-xs">
                          {STILL_QUALITY_OPTIONS[key].label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted px-3 py-2 text-xs">
              <span className="text-muted-foreground">Output</span>
              <span className="font-medium tabular-nums text-foreground">
                {activeResolution.width} × {activeResolution.height} · {activeQuality.samples} spp ·{' '}
                {activeFormatMeta.shortLabel}
              </span>
            </div>

            {renderingStill ? (
              <div
                className="flex flex-col gap-2 rounded-md border border-border bg-muted px-3 py-2.5"
                data-testid="render-still-progress"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">
                    {stillProgress?.phase || 'Rendering still…'}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {stillProgress
                      ? `${stillProgress.sample} / ${stillProgress.totalSamples} spp (${stillPercent}%)`
                      : 'Preparing…'}
                  </span>
                </div>
                <Progress
                  value={stillPercent}
                  aria-label="Still render convergence progress"
                  data-testid="render-still-progress-bar"
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={!onCancelStill}
                    onClick={onCancelStill}
                    data-testid="render-still-cancel"
                  >
                    <X data-icon="inline-start" />
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}

            {effectiveStillError ? (
              <Alert variant="destructive" data-testid="render-still-error">
                <CircleAlert />
                <AlertTitle>Render failed</AlertTitle>
                <AlertDescription>{effectiveStillError}</AlertDescription>
              </Alert>
            ) : stillStatus ? (
              <p
                role="status"
                className="text-xs text-muted-foreground"
                data-testid="render-still-status"
              >
                {stillStatus}
              </p>
            ) : null}

            <Separator />

            {canSaveRender && <label className="flex items-center gap-2 text-sm"><Switch disabled={renderingStill} checked={saveStill} onCheckedChange={setSaveStill} />Save to model files</label>}
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={renderingStill || !onRenderStill}
                onClick={handleRenderStillClick}
                data-testid="render-still-submit"
              >
                {renderingStill ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Download data-icon="inline-start" />
                )}
                {renderingStill ? 'Rendering…' : canSaveRender && saveStill ? 'Render & Save Still' : 'Render & Download Still'}
              </Button>
            </div>
          </TabsContent>

          {/* Tab 2: Flythrough */}
          <TabsContent value="flythrough" className="mt-3 flex flex-col gap-3">
            <Field className="gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <FieldLabel
                  htmlFor="render-path-select"
                  className="text-xs font-medium text-foreground"
                >
                  Camera Path
                </FieldLabel>
                {onBuildPathFromViews && cameraViewCount >= 2 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={buildingPath || exportingFlythrough}
                    onClick={handleBuildPathClick}
                    data-testid="render-build-path-from-views"
                  >
                    {buildingPath ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <Plus data-icon="inline-start" />
                    )}
                    {buildingPath ? 'Creating…' : 'Create Path from 3D Views'}
                  </Button>
                ) : null}
              </div>

              {cameraPaths.length > 0 ? (
                <Select
                  value={selectedPath?.id ?? ''}
                  disabled={exportingFlythrough}
                  onValueChange={setSelectedPathId}
                >
                  <SelectTrigger
                    id="render-path-select"
                    size="sm"
                    aria-label="Camera path"
                    data-testid="render-path-select"
                  >
                    <SelectValue placeholder="Select a camera path" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {cameraPaths.map((path) => (
                        <SelectItem key={path.id} value={path.id} className="text-xs">
                          {formatCameraPathOptionLabel(path, storyboards[path.id])}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : (
                <div
                  className="rounded-md border border-dashed border-border bg-muted px-3 py-3 text-xs text-muted-foreground"
                  data-testid="render-path-empty"
                >
                  No saved camera paths yet.
                  {cameraViewCount >= 2
                    ? ' Use "Create Path from 3D Views" above to generate one.'
                    : ' Save at least two 3D camera views to build a flythrough path.'}
                </div>
              )}

              {selectedPath ? (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted px-3 py-2 text-xs"
                  data-testid="render-path-summary"
                >
                  <span className="font-medium text-foreground">{selectedPath.name}</span>
                  <div className="flex items-center gap-1.5 tabular-nums text-muted-foreground">
                    {selectedStoryboard ? (
                      <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                        <Clapperboard data-icon="inline-start" />
                        Saved flythrough
                      </Badge>
                    ) : null}
                    <span>{selectedPath.keyframes.length} {selectedStoryboard ? 'shots' : 'keyframes'}</span>
                    <span>·</span>
                    <span>{formatDurationSec(selectedStoryboard ? selectedStoryboard.durationSec : cameraPathDurationSec(selectedPath))}</span>
                    <span>·</span>
                    <span>{selectedPath.fps} fps</span>
                    {selectedPath.loop ? (
                      <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                        Loop
                      </Badge>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </Field>

            {selectedStoryboard ? (
              <div
                className="flex flex-col gap-2 rounded-md border border-border px-3 py-2.5 text-xs"
                data-testid="render-storyboard"
              >
                <ol className="flex max-h-40 flex-col gap-1 overflow-y-auto" data-testid="render-storyboard-shots">
                  {selectedStoryboard.titleCards
                    .filter((card) => card.atShot === 0)
                    .map((card, i) => (
                      <li key={`card-start-${i}`} className="text-muted-foreground">
                        Title card · <span className="font-medium text-foreground">{card.title}</span>
                        {card.subtitle ? ` — ${card.subtitle}` : ''} · {formatDurationSec(card.durationSec)}
                      </li>
                    ))}
                  {selectedStoryboard.shots.map((shot, i) => (
                    <li key={`shot-${i}`} className="flex flex-col">
                      <span className="font-medium text-foreground">
                        {i + 1}. {shot.label ?? `Shot ${i + 1}`}
                        {shot.holdSec ? <span className="font-normal text-muted-foreground"> · hold {formatDurationSec(shot.holdSec)}</span> : null}
                      </span>
                      {shot.caption ? <span className="text-muted-foreground">“{shot.caption}”</span> : null}
                      {selectedStoryboard.titleCards
                        .filter((card) => card.atShot === i + 1)
                        .map((card, j) => (
                          <span key={`card-${i}-${j}`} className="text-muted-foreground">
                            Title card · <span className="font-medium text-foreground">{card.title}</span>
                            {card.subtitle ? ` — ${card.subtitle}` : ''} · {formatDurationSec(card.durationSec)}
                          </span>
                        ))}
                    </li>
                  ))}
                </ol>
                {selectedStoryboard.soundtrack ? (
                  <p className="flex items-start gap-1.5 text-muted-foreground" data-testid="render-storyboard-soundtrack">
                    <Music className="mt-0.5 size-3 shrink-0" aria-hidden />
                    <span>
                      Soundtrack: <span className="text-foreground">{selectedStoryboard.soundtrack.title ?? selectedStoryboard.soundtrack.uri}</span>
                      {selectedStoryboard.soundtrack.credit ? ` (${selectedStoryboard.soundtrack.credit})` : ''}. Mixed into WebM exports; PNG frames are silent.
                    </span>
                  </p>
                ) : null}
                {previewingFlythrough && previewFrame ? (
                  <p role="status" className="rounded-sm bg-muted px-2 py-1 text-foreground" data-testid="render-storyboard-now">
                    {previewFrame.title
                      ? `Title card: ${previewFrame.title}${previewFrame.subtitle ? ` — ${previewFrame.subtitle}` : ''}`
                      : `${previewFrame.shotLabel ?? 'Shot'}${previewFrame.caption ? ` — “${previewFrame.caption}”` : ''}`}
                  </p>
                ) : null}
                <p className="text-[11px] text-muted-foreground">
                  Captions and title cards are burned into the exported video and PNG frames.
                </p>
              </div>
            ) : null}

            <Field className="gap-1.5">
              <FieldLabel
                htmlFor="render-flythrough-mode-select"
                className="text-xs font-medium text-foreground"
              >
                Export Mode
              </FieldLabel>
              <Select
                value={flythroughMode}
                disabled={exportingFlythrough}
                onValueChange={(next) => {
                  if (isFlythroughMode(next)) setFlythroughMode(next)
                }}
              >
                <SelectTrigger
                  id="render-flythrough-mode-select"
                  size="sm"
                  aria-label="Flythrough export mode"
                  data-testid="render-flythrough-mode-select"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {FLYTHROUGH_MODE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.id} value={opt.id} className="text-xs">
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription className="text-[11px] text-muted-foreground">
                WebM records directly in the browser when supported; PNG Frames exports individual
                lossless frames.
              </FieldDescription>
            </Field>

            {exportingFlythrough ? (
              <div
                className="flex flex-col gap-2 rounded-md border border-border bg-muted px-3 py-2.5"
                data-testid="render-flythrough-progress"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-foreground">
                    {flythroughProgress
                      ? `Frame ${flythroughProgress.frame} / ${flythroughProgress.totalFrames}`
                      : 'Recording flythrough…'}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {flythroughProgress
                      ? `${flythroughProgress.timeSec.toFixed(1)}s (${flythroughPercent}%)`
                      : 'Starting…'}
                  </span>
                </div>
                <Progress
                  value={flythroughPercent}
                  aria-label="Flythrough recording progress"
                  data-testid="render-flythrough-progress-bar"
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={!onCancelFlythrough}
                    onClick={onCancelFlythrough}
                    data-testid="render-flythrough-cancel"
                  >
                    <X data-icon="inline-start" />
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}

            {effectiveFlythroughError ? (
              <Alert variant="destructive" data-testid="render-flythrough-error">
                <CircleAlert />
                <AlertTitle>Flythrough export failed</AlertTitle>
                <AlertDescription>{effectiveFlythroughError}</AlertDescription>
              </Alert>
            ) : flythroughStatus ? (
              <p
                role="status"
                className="text-xs text-muted-foreground"
                data-testid="render-flythrough-status"
              >
                {flythroughStatus}
              </p>
            ) : null}

            <Separator />

            {canSaveRender && flythroughMode !== 'frames' && <label className="flex items-center gap-2 text-sm"><Switch disabled={exportingFlythrough} checked={saveVideo} onCheckedChange={setSaveVideo} />Save to model files</label>}
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant={previewingFlythrough ? 'secondary' : 'outline'}
                size="sm"
                disabled={
                  previewingFlythrough
                    ? !onStopPreviewFlythrough
                    : !selectedPath || !onPreviewFlythrough || exportingFlythrough
                }
                onClick={handlePreviewToggle}
                data-testid="render-flythrough-preview"
              >
                {previewingFlythrough ? (
                  <Square data-icon="inline-start" />
                ) : (
                  <Play data-icon="inline-start" />
                )}
                {previewingFlythrough ? 'Stop Preview' : 'Preview'}
              </Button>

              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={!selectedPath || exportingFlythrough || !onExportFlythrough}
                onClick={handleExportFlythroughClick}
                data-testid="render-flythrough-export"
              >
                {exportingFlythrough ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Download data-icon="inline-start" />
                )}
                {exportingFlythrough ? 'Exporting…' : 'Export Flythrough'}
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
