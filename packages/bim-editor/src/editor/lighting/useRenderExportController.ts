'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  cameraPathDurationSec,
  cameraPathFromViews,
  createFlythroughSampler,
  elementsOfKind,
  flythroughCameraPath,
  flythroughDurationSec,
  sampleCameraPath,
  viewCamera3d,
  type CameraPath,
  type Flythrough,
  type ModelState,
  type ViewElement,
} from '@permitzip/bim-kernel'
import type { ModelViewer3D } from '@permitzip/bim-viewer-3d'
import type {
  RenderExportDialogProps,
  RenderExportSavedViewItem,
  RenderExportStoryboardInfo,
  RenderFlythroughPreviewFrame,
  RenderFlythroughProgressInfo,
  RenderFlythroughRequest,
  RenderStillProgressInfo,
  RenderStillRequest,
} from './RenderExportDialog'

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function triggerDataUrlDownload(dataUrl: string, filename: string): void {
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/**
 * Self-contained controller wiring `RenderExportDialog` to a live `ModelViewer3D`
 * for high-resolution still rendering (PNG/JPEG/WebP/EXR) and multi-keyframe
 * Catmull-Rom camera flythrough preview & recording.
 */
export function useRenderExportController(
  viewer: ModelViewer3D | null,
  model: ModelState | null,
  openViewName: string | undefined,
  saveRender?: (file: File, signal: AbortSignal) => Promise<void>,
): Pick<
  RenderExportDialogProps,
  | 'canSaveRender'
  | 'savedViews'
  | 'cameraPaths'
  | 'defaultFilename'
  | 'onRenderStill'
  | 'onCancelStill'
  | 'renderingStill'
  | 'stillProgress'
  | 'stillStatus'
  | 'stillError'
  | 'onBuildPathFromViews'
  | 'onPreviewFlythrough'
  | 'onStopPreviewFlythrough'
  | 'previewingFlythrough'
  | 'onExportFlythrough'
  | 'onCancelFlythrough'
  | 'exportingFlythrough'
  | 'flythroughProgress'
  | 'flythroughStatus'
  | 'flythroughError'
  | 'storyboards'
  | 'previewFrame'
> {
  const [renderingStill, setRenderingStill] = useState(false)
  const [stillProgress, setStillProgress] = useState<RenderStillProgressInfo | null>(null)
  const [stillStatus, setStillStatus] = useState<string | null>(null)
  const [stillError, setStillError] = useState<string | null>(null)
  const stillAbortRef = useRef<AbortController | null>(null)

  const [customPaths, setCustomPaths] = useState<readonly CameraPath[]>([])
  const [previewingFlythrough, setPreviewingFlythrough] = useState(false)
  const previewRafRef = useRef<number | null>(null)
  const [exportingFlythrough, setExportingFlythrough] = useState(false)
  const [flythroughProgress, setFlythroughProgress] = useState<RenderFlythroughProgressInfo | null>(null)
  const [flythroughStatus, setFlythroughStatus] = useState<string | null>(null)
  const [flythroughError, setFlythroughError] = useState<string | null>(null)
  const flythroughAbortRef = useRef<AbortController | null>(null)
  const [previewFrame, setPreviewFrame] = useState<RenderFlythroughPreviewFrame | null>(null)

  const threeDViews = useMemo<readonly ViewElement[]>(() => {
    if (!model) return []
    return elementsOfKind(model.elements, 'view')
      .filter((v) => !v.deleted && v.viewType === 'three_d')
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [model])

  const savedViews = useMemo<readonly RenderExportSavedViewItem[]>(
    () =>
      threeDViews.map((v) => ({
        id: v.id,
        name: v.name,
        hasCamera: Boolean(model && viewCamera3d(model, v)),
      })),
    [model, threeDViews],
  )

  // Saved flythroughs (a 3D view's storyboard), listed first: one click to preview or export.
  const savedFlythroughs = useMemo(() => {
    const out: { readonly path: CameraPath; readonly flythrough: Flythrough; readonly info: RenderExportStoryboardInfo }[] = []
    for (const v of threeDViews) {
      const f = v.props?.flythrough
      if (!f) continue
      const path = flythroughCameraPath(f, { id: `flythrough:${v.id}`, name: v.name })
      out.push({
        path,
        flythrough: f,
        info: {
          viewId: v.id,
          durationSec: flythroughDurationSec(f),
          shots: f.shots.map((s) => ({
            ...(s.label !== undefined ? { label: s.label } : {}),
            ...(s.caption !== undefined ? { caption: s.caption } : {}),
            ...(s.holdSec !== undefined ? { holdSec: s.holdSec } : {}),
          })),
          titleCards: f.titleCards ?? [],
          ...(f.soundtrack ? { soundtrack: f.soundtrack } : {}),
        },
      })
    }
    return out
  }, [threeDViews])

  const storyboards = useMemo<Readonly<Record<string, RenderExportStoryboardInfo>>>(
    () => Object.fromEntries(savedFlythroughs.map((s) => [s.path.id, s.info])),
    [savedFlythroughs],
  )

  const defaultCameraPaths = useMemo<readonly CameraPath[]>(() => {
    if (!model) return []
    const withCamera = threeDViews
      // A saved flythrough's view opens on its first shot; the tours leave it out so that shot isn't visited twice.
      .filter((v) => !v.props?.flythrough)
      .map((v) => {
        const cam = viewCamera3d(model, v)
        return cam
          ? {
              id: v.id,
              name: v.name,
              camera: { eye: cam.eye, target: cam.target, fovDeg: cam.fovDeg },
              atmosphere: v.props?.atmosphere,
            }
          : null
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)

    const paths: CameraPath[] = []
    const realisticViews = withCamera.filter((v) =>
      threeDViews.some((el) => el.id === v.id && el.props?.visualStyle === 'realistic'),
    )
    if (realisticViews.length >= 2) {
      const heroPath = cameraPathFromViews(realisticViews, {
        id: 'path-realistic-tour',
        name: 'Realistic 3D Views Tour',
        secondsPerSegment: 4,
        fps: 30,
        loop: false,
      })
      if (heroPath) paths.push(heroPath)
    }
    if (withCamera.length >= 2) {
      const allPath = cameraPathFromViews(withCamera, {
        id: 'path-all-3d-views',
        name: 'All Saved 3D Views Flythrough',
        secondsPerSegment: 3.5,
        fps: 30,
        loop: false,
      })
      if (allPath && !paths.some((p) => p.keyframes.length === allPath.keyframes.length)) {
        paths.push(allPath)
      }
    }
    return paths
  }, [model, threeDViews])

  const cameraPaths = useMemo<readonly CameraPath[]>(
    () => [...savedFlythroughs.map((s) => s.path), ...customPaths, ...defaultCameraPaths],
    [savedFlythroughs, customPaths, defaultCameraPaths],
  )

  const flythroughFor = useCallback(
    (path: CameraPath): Flythrough | undefined => savedFlythroughs.find((s) => s.path.id === path.id)?.flythrough,
    [savedFlythroughs],
  )

  const onStopPreviewFlythrough = useCallback(() => {
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current)
      previewRafRef.current = null
    }
    setPreviewingFlythrough(false)
    setPreviewFrame(null)
  }, [])

  useEffect(() => {
    return () => {
      stillAbortRef.current?.abort()
      flythroughAbortRef.current?.abort()
      if (previewRafRef.current !== null) cancelAnimationFrame(previewRafRef.current)
    }
  }, [])

  const onCancelStill = useCallback(() => {
    stillAbortRef.current?.abort()
  }, [])

  const onRenderStill = useCallback(
    async (request: RenderStillRequest) => {
      if (!viewer) {
        setStillError('3D viewer is not ready yet.')
        return
      }
      stillAbortRef.current?.abort()
      const ctrl = new AbortController()
      stillAbortRef.current = ctrl
      setRenderingStill(true)
      setStillError(null)
      setStillStatus(null)
      setStillProgress({ sample: 0, totalSamples: request.samples, phase: 'preparing' })
      try {
        const result = await viewer.captureStill(request, {
          signal: ctrl.signal,
          onProgress: (p) => {
            setStillProgress({ sample: p.sample, totalSamples: p.totalSamples, phase: p.phase })
          },
        })
        if (request.saveToModel && saveRender) await saveRender(new File([result.blob], result.filename, { type: result.blob.type }), ctrl.signal)
        else triggerBlobDownload(result.blob, result.filename)
        const sec = (result.durationMs / 1000).toFixed(1)
        setStillStatus(`Saved ${result.filename} (${result.width}×${result.height}, ${result.samples} spp in ${sec}s).`)
        toast.success(`Rendered still: ${result.filename}`)
      } catch (err) {
        if (ctrl.signal.aborted) {
          setStillStatus('Still render cancelled.')
        } else {
          const msg = err instanceof Error ? err.message : 'Still render failed.'
          setStillError(msg)
          toast.error(msg)
        }
      } finally {
        setRenderingStill(false)
        setStillProgress(null)
      }
    },
    [viewer, saveRender],
  )

  const onBuildPathFromViews = useCallback((): CameraPath | undefined => {
    if (!model) return undefined
    const withCamera = threeDViews
      .map((v) => {
        const cam = viewCamera3d(model, v)
        return cam
          ? {
              id: v.id,
              name: v.name,
              camera: { eye: cam.eye, target: cam.target, fovDeg: cam.fovDeg },
              atmosphere: v.props?.atmosphere,
            }
          : null
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    const built = cameraPathFromViews(withCamera, {
      id: `path-custom-${Date.now()}`,
      name: `Custom 3D Tour (${withCamera.length} views)`,
      secondsPerSegment: 4,
      fps: 30,
      loop: false,
    })
    if (!built) return undefined
    setCustomPaths((prev) => [built, ...prev])
    toast.success(`Created flythrough path with ${built.keyframes.length} keyframes.`)
    return built
  }, [model, threeDViews])

  const onPreviewFlythrough = useCallback(
    (path: CameraPath) => {
      if (!viewer) return
      onStopPreviewFlythrough()
      const storyboard = flythroughFor(path)
      if (storyboard) {
        // Play the storyboard's own timeline: holds pause, title cards and captions are listed in the dialog as they come.
        const sampler = createFlythroughSampler(storyboard)
        if (sampler.durationSec <= 0) return
        setPreviewingFlythrough(true)
        const startMs = performance.now()
        let shownKey = ''
        const step = () => {
          const elapsedSec = Math.min(sampler.durationSec, (performance.now() - startMs) / 1000)
          const frame = sampler.sample(elapsedSec)
          void viewer.previewCameraPose(frame.pose)
          const next: RenderFlythroughPreviewFrame = frame.titleCard
            ? { title: frame.titleCard.title, ...(frame.titleCard.subtitle ? { subtitle: frame.titleCard.subtitle } : {}) }
            : {
                ...(storyboard.shots[frame.shotIndex]?.label ? { shotLabel: storyboard.shots[frame.shotIndex]!.label } : {}),
                ...(frame.caption ? { caption: frame.caption.text } : {}),
              }
          const key = JSON.stringify(next)
          if (key !== shownKey) {
            shownKey = key
            setPreviewFrame(next)
          }
          if (elapsedSec >= sampler.durationSec) {
            onStopPreviewFlythrough()
            return
          }
          previewRafRef.current = requestAnimationFrame(step)
        }
        previewRafRef.current = requestAnimationFrame(step)
        return
      }
      const durationSec = cameraPathDurationSec(path)
      if (durationSec <= 0) return
      setPreviewingFlythrough(true)
      const startMs = performance.now()
      const step = () => {
        const elapsedSec = (performance.now() - startMs) / 1000
        if (elapsedSec >= durationSec && !path.loop) {
          void viewer.previewCameraPose(sampleCameraPath(path, durationSec))
          onStopPreviewFlythrough()
          return
        }
        const t = path.loop ? elapsedSec % durationSec : elapsedSec
        void viewer.previewCameraPose(sampleCameraPath(path, t))
        previewRafRef.current = requestAnimationFrame(step)
      }
      previewRafRef.current = requestAnimationFrame(step)
    },
    [flythroughFor, onStopPreviewFlythrough, viewer],
  )

  const onCancelFlythrough = useCallback(() => {
    flythroughAbortRef.current?.abort()
  }, [])

  const onExportFlythrough = useCallback(
    async (request: RenderFlythroughRequest) => {
      if (!viewer) {
        setFlythroughError('3D viewer is not ready yet.')
        return
      }
      onStopPreviewFlythrough()
      flythroughAbortRef.current?.abort()
      const ctrl = new AbortController()
      flythroughAbortRef.current = ctrl
      setExportingFlythrough(true)
      setFlythroughError(null)
      setFlythroughStatus(null)
      try {
        const onProgress = (p: { frameIndex: number; frameCount: number; timeSec: number }) => {
          setFlythroughProgress({
            frame: p.frameIndex + 1,
            totalFrames: p.frameCount,
            timeSec: p.timeSec,
          })
        }
        // PNG frames: keep the first frame to download and count the rest as they render.
        // Holding every frame of a long flythrough runs the tab out of memory.
        const pngFrames: { first: string | null; count: number } = { first: null, count: 0 }
        const onFrame = (frame: { readonly dataUrl: string }) => {
          pngFrames.count += 1
          pngFrames.first ??= frame.dataUrl
        }
        const storyboard = flythroughFor(request.path)
        const storyboardResult = storyboard
          ? await viewer.recordFlythroughStoryboard(storyboard, {
              mode: request.mode,
              signal: ctrl.signal,
              onProgress,
              onFrame,
              ...(typeof window !== 'undefined' ? { soundtrackBaseUrl: window.location.origin } : {}),
            })
          : null
        const result = storyboardResult ?? (await viewer.recordFlythrough(request.path, { mode: request.mode, signal: ctrl.signal, onProgress, onFrame }))
        const soundtrackProblem: string | undefined = storyboardResult?.soundtrackProblem
        if (soundtrackProblem) toast.warning(soundtrackProblem)
        const slug = request.path.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'flythrough'
        if (result.mode === 'video' && result.blob) {
          const filename = `${slug}.webm`
          if (request.saveToModel && saveRender) await saveRender(new File([result.blob], filename, { type: result.blob.type }), ctrl.signal)
          else triggerBlobDownload(result.blob, filename)
          const extras = [
            result.overlayBurnedIn ? 'captions burned in' : null,
            (result.audioTrackCount ?? 0) > 0 ? 'with soundtrack' : null,
          ].filter(Boolean)
          setFlythroughStatus(
            `Exported ${filename} (${result.frameCount} frames rendered, target ${result.fps} fps${extras.length ? `, ${extras.join(', ')}` : ''}).${soundtrackProblem ? ` ${soundtrackProblem}` : ''}`,
          )
          toast.success(`Exported flythrough: ${filename}`)
        } else if (pngFrames.first) {
          triggerDataUrlDownload(pngFrames.first, `${slug}-frame-0001.png`)
          setFlythroughStatus(`Rendered ${pngFrames.count} PNG frames (downloaded keyframe 0001).`)
          toast.success(`Rendered ${pngFrames.count} flythrough frames`)
        }
      } catch (err) {
        if (ctrl.signal.aborted) {
          setFlythroughStatus('Flythrough export cancelled.')
        } else {
          const msg = err instanceof Error ? err.message : 'Flythrough export failed.'
          setFlythroughError(msg)
          toast.error(msg)
        }
      } finally {
        setExportingFlythrough(false)
        setFlythroughProgress(null)
      }
    },
    [flythroughFor, onStopPreviewFlythrough, viewer, saveRender],
  )

  return {
    canSaveRender: !!saveRender,
    savedViews,
    cameraPaths,
    defaultFilename: openViewName || 'mutinybim-render',
    onRenderStill,
    onCancelStill,
    renderingStill,
    stillProgress,
    stillStatus,
    stillError,
    onBuildPathFromViews,
    onPreviewFlythrough,
    onStopPreviewFlythrough,
    previewingFlythrough,
    onExportFlythrough,
    onCancelFlythrough,
    exportingFlythrough,
    flythroughProgress,
    flythroughStatus,
    flythroughError,
    storyboards,
    previewFrame,
  }
}
