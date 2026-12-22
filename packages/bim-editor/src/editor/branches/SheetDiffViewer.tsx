'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  buildSheetDiffScenes,
  sceneToSvg,
  type ImpactedSheet,
  type ModelState,
  type SheetImpactHighlight,
} from '@permitzip/bim-kernel'
import {
  ChevronsLeftRight,
  Columns2,
  Contrast,
  ExternalLink,
  Eye,
  Focus,
  Layers,
  Maximize2,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { useDrawingZoom } from '../views-sheets/drawing-zoom'

export type SheetDiffMode = 'overlay' | 'swipe' | 'side-by-side' | 'before' | 'after'

export interface SheetDiffViewerProps {
  readonly sheet: ImpactedSheet
  readonly beforeModel: ModelState
  readonly afterModel: ModelState
  readonly baseLabel: string
  readonly targetLabel: string
  /** Optional synchronized mode controlled by the right drawer's Both / Before / After buttons. */
  readonly mode?: SheetDiffMode
  readonly onModeChange?: (mode: SheetDiffMode) => void
  /** Explicit one-shot focus request (only zooms when `nonce` increments, never on background polls). */
  readonly focusRequest?: { readonly elementId: string; readonly nonce: number } | null
  /** Live pixel width of the docked right-hand `]` rail so the diff viewer stops flush at its edge. */
  readonly rightInsetPx?: number
  readonly onClose?: () => void
  readonly closeLabel?: string
  readonly onOpenSheet?: (sheetId: string) => void
}

function parseViewBox(svg: string): { readonly x: number; readonly y: number } {
  const m = /viewBox="[^"]*?\s+([\d.]+)\s+([\d.]+)"/.exec(svg)
  const x = m ? Number(m[1]) : 914
  const y = m ? Number(m[2]) : 610
  return { x: Number.isFinite(x) && x > 0 ? x : 914, y: Number.isFinite(y) && y > 0 ? y : 610 }
}

function highlightColor(status: SheetImpactHighlight['status']): { stroke: string; fill: string } {
  if (status === 'added') return { stroke: '#15803d', fill: 'rgba(22, 163, 74, 0.08)' }
  if (status === 'removed') return { stroke: '#dc2626', fill: 'rgba(220, 38, 38, 0.08)' }
  return { stroke: '#d97706', fill: 'rgba(217, 119, 6, 0.08)' }
}

const MODES: readonly { readonly id: SheetDiffMode; readonly label: string }[] = [
  { id: 'overlay', label: 'Overlay' },
  { id: 'swipe', label: 'Swipe' },
  { id: 'side-by-side', label: 'Side-by-side' },
  { id: 'before', label: 'Before' },
  { id: 'after', label: 'After' },
]

const SPREAD_GAP_MM = 24

type CalloutBox = { x0: number; y0: number; x1: number; y1: number }

// Scan the free vertical spans in this label's column. The highlighted box
// itself is occupied, so the closest fit is always above or below it.
function placeLabel(box: CalloutBox, x: number, width: number, height: number, gap: number, paperHeight: number, occupied: CalloutBox[]): number {
  let above: number | undefined
  let below = 1
  for (const other of occupied) {
    if (x >= other.x1 + gap || x + width <= other.x0 - gap) continue
    const lastTop = other.y0 - gap - height
    if (below <= lastTop) {
      if (other.y0 > box.y0) break
      above = lastTop
    }
    below = Math.max(below, other.y1 + gap)
  }

  const fitsBelow = below + height <= paperHeight - 1
  let y = below
  if (above !== undefined && (!fitsBelow || box.y0 - above - height <= below - box.y1)) {
    y = above
  } else if (!fitsBelow) {
    // Keep the label on paper even when the entire column is occupied.
    y = Math.max(1, Math.min(box.y0 - gap - height, paperHeight - height - 1))
  }
  const index = occupied.findIndex((other) => other.y0 > y)
  occupied.splice(index < 0 ? occupied.length : index, 0, { x0: x, y0: y, x1: x + width, y1: y + height })
  return y
}

export function SheetDiffViewer({
  sheet,
  beforeModel,
  afterModel,
  baseLabel,
  targetLabel,
  mode: controlledMode,
  onModeChange,
  focusRequest,
  rightInsetPx = 0,
  onClose,
  closeLabel = 'Back to model',
  onOpenSheet,
}: SheetDiffViewerProps) {
  const [internalMode, setInternalMode] = useState<SheetDiffMode>('overlay')
  const mode = controlledMode ?? internalMode
  const setMode = useCallback(
    (next: SheetDiffMode) => {
      setInternalMode(next)
      onModeChange?.(next)
    },
    [onModeChange],
  )

  const [halftoneContext, setHalftoneContext] = useState(true)
  const [showCallouts, setShowCallouts] = useState(true)
  const [swipePct, setSwipePct] = useState(50)
  const [draggingSwipe, setDraggingSwipe] = useState(false)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const paperRef = useRef<HTMLDivElement | null>(null)
  const afterClipRef = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<HTMLDivElement | null>(null)
  const sliderRef = useRef<HTMLInputElement | null>(null)
  const pctLabelRef = useRef<HTMLSpanElement | null>(null)
  const swipePctRef = useRef(50)
  const swipeRafRef = useRef<number | null>(null)

  const applySwipeToDom = useCallback((pct: number) => {
    swipePctRef.current = pct
    const formatted = `${pct.toFixed(3)}%`
    if (afterClipRef.current) afterClipRef.current.style.clipPath = `inset(0 0 0 ${formatted})`
    if (handleRef.current) {
      handleRef.current.style.left = formatted
      handleRef.current.setAttribute('aria-valuenow', String(Math.round(pct)))
    }
    if (sliderRef.current) sliderRef.current.value = String(pct)
    if (pctLabelRef.current) pctLabelRef.current.textContent = `${Math.round(pct)}%`
  }, [])

  const scheduleSwipeFromClientX = useCallback(
    (clientX: number) => {
      const rect = paperRef.current?.getBoundingClientRect()
      if (!rect || rect.width <= 0) return
      const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100))
      swipePctRef.current = pct
      if (swipeRafRef.current !== null) return
      swipeRafRef.current = requestAnimationFrame(() => {
        swipeRafRef.current = null
        applySwipeToDom(swipePctRef.current)
      })
    },
    [applySwipeToDom],
  )

  useEffect(() => {
    return () => {
      if (swipeRafRef.current !== null) cancelAnimationFrame(swipeRafRef.current)
    }
  }, [])

  // Compute native halftone-context + vivid crimson/emerald diff scenes via kernel bedrock.
  const { overlaySvg, beforeHiSvg, afterHiSvg, rawBeforeSvg, rawAfterSvg, paper } = useMemo(() => {
    try {
      const scenes = buildSheetDiffScenes(beforeModel, afterModel, sheet.sheetId)
      const oSvg = scenes.overlayScene ? sceneToSvg(scenes.overlayScene) : null
      const bHi = scenes.beforeHighlightScene ? sceneToSvg(scenes.beforeHighlightScene) : null
      const aHi = scenes.afterHighlightScene ? sceneToSvg(scenes.afterHighlightScene) : null
      const rB = scenes.rawBeforeScene ? sceneToSvg(scenes.rawBeforeScene) : null
      const rA = scenes.rawAfterScene ? sceneToSvg(scenes.rawAfterScene) : null
      const sample = oSvg ?? rA ?? rB ?? ''
      return {
        overlaySvg: oSvg,
        beforeHiSvg: bHi,
        afterHiSvg: aHi,
        rawBeforeSvg: rB,
        rawAfterSvg: rA,
        paper: parseViewBox(sample),
      }
    } catch {
      return {
        overlaySvg: null,
        beforeHiSvg: null,
        afterHiSvg: null,
        rawBeforeSvg: null,
        rawAfterSvg: null,
        paper: { x: 914, y: 610 },
      }
    }
  }, [beforeModel, afterModel, sheet.sheetId])

  const spreadPaper = useMemo(
    () => (mode === 'side-by-side' ? { x: paper.x * 2 + SPREAD_GAP_MM, y: paper.y } : paper),
    [mode, paper],
  )

  // Shared sheet camera primitive (exact same trackpad/pinch/mouse-wheel/drag feel as normal sheets).
  const zoomControl = useDrawingZoom(viewportRef, paperRef, spreadPaper)
  const { fit, zoomToPaperBox } = zoomControl

  // Keep latest highlights & zoom helpers in refs so background polling NEVER resets the user's zoom!
  const highlightsRef = useRef(sheet.highlights)
  highlightsRef.current = sheet.highlights
  const fitRef = useRef(fit)
  fitRef.current = fit
  const zoomBoxRef = useRef(zoomToPaperBox)
  zoomBoxRef.current = zoomToPaperBox

  const zoomToHighlights = useCallback((onlyElementId?: string | null) => {
    const all = highlightsRef.current
    const target = onlyElementId ? all.filter((h) => h.elementId === onlyElementId) : all
    const boxes = target.length > 0 ? target : all
    if (boxes.length === 0) {
      fitRef.current()
      return
    }
    const minX = Math.min(...boxes.map((b) => b.min.x))
    const minY = Math.min(...boxes.map((b) => b.min.y))
    const maxX = Math.max(...boxes.map((b) => b.max.x))
    const maxY = Math.max(...boxes.map((b) => b.max.y))
    zoomBoxRef.current({ min: { x: minX, y: minY }, max: { x: maxX, y: maxY } })
  }, [])

  // Fit ONLY when switching to a different sheet (never on 5s proposal poll refreshes!).
  useEffect(() => {
    fitRef.current()
  }, [sheet.sheetId])

  // Zoom to a specific element ONLY when the user explicitly clicks a row (`nonce` increments).
  useEffect(() => {
    if (focusRequest) zoomToHighlights(focusRequest.elementId)
  }, [focusRequest, zoomToHighlights])

  const beforeDisplaySvg = halftoneContext ? (beforeHiSvg ?? rawBeforeSvg) : rawBeforeSvg
  const afterDisplaySvg = halftoneContext ? (afterHiSvg ?? rawAfterSvg) : rawAfterSvg

  const visibleHighlights = useMemo(
    () =>
      sheet.highlights.filter((h) => {
        if (mode === 'before') return h.status !== 'added'
        if (mode === 'after') return h.status !== 'removed'
        return true
      }),
    [sheet.highlights, mode],
  )

  // Exact screen-pixel sizing via live paperWidthPx / paper.x so callout outlines (1.5px) and labels (11px) stay crisp and readable at EVERY zoom level and paper size, with automatic vertical staggering when badges overlap.
  const paperWidthPx =
    typeof zoomControl.paperStyle.width === 'number' && zoomControl.paperStyle.width > 0
      ? zoomControl.paperStyle.width
      : paper.x
  const pxPerMm = Math.max(0.15, paperWidthPx / Math.max(1, paper.x))

  const calloutOverlay = useMemo(() => {
    if (!showCallouts || visibleHighlights.length === 0) return null
    const sw = 1.5 / pxPerMm
    const fs = 11 / pxPerMm
    const padX = 6 / pxPerMm
    const pillH = 18 / pxPerMm
    const gap = 3 / pxPerMm
    const callouts = visibleHighlights.map((highlight) => {
      const { min, max } = highlight
      const box = { x0: min.x, y0: min.y, x1: Math.max(min.x + 4, max.x), y1: Math.max(min.y + 4, max.y) }
      return { highlight, box }
    })
    const occupied = callouts.map(({ box }) => box).sort((a, b) => a.y0 - b.y0)

    return (
      <svg
        viewBox={`0 0 ${paper.x} ${paper.y}`}
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-label="Sheet change callouts"
      >
        {callouts.map(({ highlight: h, box }, i) => {
          const { stroke, fill } = highlightColor(h.status)
          const prefix = h.status === 'added' ? '+' : h.status === 'removed' ? '−' : '~'
          const pillText = `${prefix} ${h.label}`
          const pillW = Math.min(
            paper.x - Math.max(1, h.min.x) - 1,
            Math.max(fs * 3.5, pillText.length * fs * 0.64 + padX * 2),
          )
          const pillX = Math.max(1, Math.min(paper.x - pillW - 1, h.min.x))
          const pillY = placeLabel(box, pillX, pillW, pillH, gap, paper.y, occupied)

          return (
            <g key={`${h.elementId}-${h.viewportId ?? i}`}>
              <rect
                x={h.min.x}
                y={h.min.y}
                width={box.x1 - box.x0}
                height={box.y1 - box.y0}
                fill={fill}
                stroke={stroke}
                strokeWidth={sw}
                strokeDasharray={`${sw * 3.5} ${sw * 2}`}
                rx={sw * 1.5}
              />
              <rect
                x={pillX}
                y={pillY}
                width={pillW}
                height={pillH}
                fill="#ffffff"
                fillOpacity={0.95}
                stroke={stroke}
                strokeWidth={sw * 0.85}
                rx={sw * 1.8}
              />
              <text
                x={pillX + padX}
                y={pillY + pillH * 0.72}
                fill={stroke}
                fontSize={fs}
                fontFamily="system-ui, -apple-system, sans-serif"
                fontWeight={600}
              >
                {pillText}
              </text>
            </g>
          )
        })}
      </svg>
    )
  }, [showCallouts, visibleHighlights, paper.x, paper.y, pxPerMm])

  return (
    <div
      data-testid="sheet-diff-viewer"
      style={{ right: rightInsetPx }}
      className="pointer-events-auto absolute inset-y-0 left-0 z-20 flex flex-col bg-muted text-foreground"
    >
      {/* Top toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-border bg-background px-3 py-2 text-xs shadow-xs">
        <div className="flex min-w-0 max-w-full flex-1 basis-40 items-center gap-2 overflow-hidden">
          <Badge variant="secondary" className="shrink-0 font-mono">
            {sheet.number}
          </Badge>
          <span title={sheet.name} className="min-w-0 truncate font-medium">{sheet.name}</span>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Sheet comparison mode">
            {MODES.map((m) => (
              <Button
                key={m.id}
                type="button"
                size="sm"
                variant={mode === m.id ? 'secondary' : 'outline'}
                className="h-6 px-2 text-xs"
                aria-pressed={mode === m.id}
                onClick={() => {
                  setMode(m.id)
                  if (m.id === 'side-by-side') fit()
                }}
                data-testid={`sheet-diff-mode-${m.id}`}
              >
                {m.id === 'overlay' ? <Layers className="mr-1 size-3" aria-hidden /> : null}
                {m.id === 'swipe' ? <SlidersHorizontal className="mr-1 size-3" aria-hidden /> : null}
                {m.id === 'side-by-side' ? <Columns2 className="mr-1 size-3" aria-hidden /> : null}
                {m.label}
              </Button>
            ))}
          </div>

          <Button
            type="button"
            size="sm"
            variant={halftoneContext ? 'secondary' : 'outline'}
            className="h-6 px-2 text-xs"
            aria-pressed={halftoneContext}
            onClick={() => setHalftoneContext((v) => !v)}
            title="Dim unchanged linework to halftone so changes stand out"
            data-testid="sheet-diff-halftone"
          >
            <Contrast className="mr-1 size-3" aria-hidden />
            Halftone
          </Button>

          <Button
            type="button"
            size="sm"
            variant={showCallouts ? 'secondary' : 'outline'}
            className="h-6 px-2 text-xs"
            aria-pressed={showCallouts}
            onClick={() => setShowCallouts((v) => !v)}
            data-testid="sheet-diff-callouts"
          >
            <Eye className="mr-1 size-3" aria-hidden />
            Callouts ({visibleHighlights.length})
          </Button>

          <div className="flex items-center gap-1 border-l border-border pl-1.5">
            <Button type="button" size="sm" variant="outline" className="h-6 px-1.5" onClick={zoomControl.zoomOut} aria-label="Zoom out">
              <ZoomOut className="size-3" />
            </Button>
            <span className="min-w-10 text-center font-mono text-[11px]" data-testid="sheet-diff-zoom-pct">
              {zoomControl.percent}%
            </span>
            <Button type="button" size="sm" variant="outline" className="h-6 px-1.5" onClick={zoomControl.zoomIn} aria-label="Zoom in">
              <ZoomIn className="size-3" />
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={fit}>
              <Maximize2 className="mr-1 size-3" aria-hidden />
              Fit
            </Button>
            {sheet.highlights.length > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-xs"
                onClick={() => zoomToHighlights()}
                data-testid="sheet-diff-zoom-changes"
              >
                <Focus className="mr-1 size-3" aria-hidden />
                Zoom to changes
              </Button>
            ) : null}
          </div>

          {onOpenSheet ? (
            <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => onOpenSheet(sheet.sheetId)}>
              <ExternalLink className="mr-1 size-3" aria-hidden />
              Open sheet
            </Button>
          ) : null}

          {onClose && <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onClose} data-testid="sheet-diff-close">
            <X className="mr-1 size-3" aria-hidden />
            {closeLabel}
          </Button>}
        </div>
      </div>

      {/* Color legend & swipe control */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background/85 px-3 py-1 text-[11px] text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2.5 rounded-xs bg-zinc-400" /> Unchanged (halftone)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2.5 rounded-xs bg-danger-600" /> Before / Removed ({baseLabel})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block size-2.5 rounded-xs bg-success-700" /> After / Added ({targetLabel})
          </span>
          <span className="hidden truncate text-muted-foreground/80 lg:inline">· {sheet.reasons.join(' · ')}</span>
        </div>
        {mode === 'swipe' ? (
          <label className="flex items-center gap-2 text-foreground">
            <span>{baseLabel}</span>
            <Input
              ref={sliderRef}
              type="range"
              min={0}
              max={100}
              step={0.1}
              defaultValue={swipePct}
              onInput={(e) => applySwipeToDom(Number((e.target as HTMLInputElement).value))}
              onChange={(e) => {
                const v = Number(e.target.value)
                applySwipeToDom(v)
                setSwipePct(v)
              }}
              className="h-auto w-40 border-0 bg-transparent p-0 accent-primary shadow-none"
              aria-label="Swipe between base and target sheet"
              data-testid="sheet-diff-swipe-slider"
            />
            <span>
              {targetLabel} (<span ref={pctLabelRef}>{Math.round(swipePct)}%</span>)
            </span>
          </label>
        ) : null}
      </div>

      {/* Main interactive stage — stops flush at the docked `]` rail via rightInsetPx, driven by useDrawingZoom */}
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={viewportRef}
          className="relative h-full w-full cursor-grab overflow-hidden active:cursor-grabbing select-none touch-none"
          data-testid="sheet-diff-viewport"
        >
          <div ref={paperRef} style={zoomControl.paperStyle} className="will-change-transform">
            {mode === 'side-by-side' ? (
              <div className="grid h-full w-full grid-cols-2 gap-3">
                <div className="relative h-full w-full overflow-hidden rounded-xs border border-border bg-white shadow-md">
                  <div className="pointer-events-none absolute left-2 top-2 z-10 rounded bg-danger-600/90 px-1.5 py-0.5 text-[10px] font-medium text-white shadow-xs">
                    Before: {baseLabel}
                  </div>
                  {beforeDisplaySvg ? (
                    <div className="absolute inset-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: beforeDisplaySvg }} />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">Sheet did not exist in {baseLabel}</div>
                  )}
                  {calloutOverlay}
                </div>
                <div className="relative h-full w-full overflow-hidden rounded-xs border border-border bg-white shadow-md">
                  <div className="pointer-events-none absolute left-2 top-2 z-10 rounded bg-success-700/90 px-1.5 py-0.5 text-[10px] font-medium text-white shadow-xs">
                    After: {targetLabel}
                  </div>
                  {afterDisplaySvg ? (
                    <div className="absolute inset-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: afterDisplaySvg }} />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">Sheet removed in {targetLabel}</div>
                  )}
                  {calloutOverlay}
                </div>
              </div>
            ) : (
              <div className="relative h-full w-full overflow-hidden rounded-xs border border-border bg-white shadow-lg">
                {mode === 'overlay' ? (
                  <>
                    {overlaySvg ? (
                      <div className="absolute inset-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: overlaySvg }} />
                    ) : null}
                    {calloutOverlay}
                  </>
                ) : mode === 'swipe' ? (
                  <>
                    {beforeDisplaySvg ? (
                      <div className="absolute inset-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: beforeDisplaySvg }} />
                    ) : null}
                    {afterDisplaySvg ? (
                      <div
                        ref={afterClipRef}
                        className="absolute inset-0 will-change-[clip-path] [&>svg]:h-full [&>svg]:w-full"
                        style={{ clipPath: `inset(0 0 0 ${swipePct.toFixed(3)}%)` }}
                        dangerouslySetInnerHTML={{ __html: afterDisplaySvg }}
                      />
                    ) : null}
                    {calloutOverlay}
                    <div
                      ref={handleRef}
                      role="slider"
                      tabIndex={0}
                      aria-label="Drag to swipe between before and after sheet"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(swipePct)}
                      data-testid="sheet-diff-swipe-handle"
                      className="pointer-events-auto absolute inset-y-0 z-20 -ml-3 flex w-6 cursor-ew-resize items-center justify-center touch-none will-change-[left] focus:outline-none"
                      style={{ left: `${swipePct.toFixed(3)}%` }}
                      onMouseDown={(e) => e.stopPropagation()}
                      onPointerDown={(e) => {
                        e.stopPropagation()
                        e.preventDefault()
                        e.currentTarget.setPointerCapture(e.pointerId)
                        setDraggingSwipe(true)
                        scheduleSwipeFromClientX(e.clientX)
                      }}
                      onPointerMove={(e) => {
                        if (!draggingSwipe) return
                        e.stopPropagation()
                        scheduleSwipeFromClientX(e.clientX)
                      }}
                      onPointerUp={(e) => {
                        if (!draggingSwipe) return
                        e.stopPropagation()
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId)
                        }
                        if (swipeRafRef.current !== null) {
                          cancelAnimationFrame(swipeRafRef.current)
                          swipeRafRef.current = null
                        }
                        applySwipeToDom(swipePctRef.current)
                        setSwipePct(swipePctRef.current)
                        setDraggingSwipe(false)
                      }}
                      onPointerCancel={() => {
                        setSwipePct(swipePctRef.current)
                        setDraggingSwipe(false)
                      }}
                      onKeyDown={(e) => {
                        const step = e.shiftKey ? 10 : 2
                        if (e.key === 'ArrowLeft') {
                          e.preventDefault()
                          const next = Math.max(0, swipePctRef.current - step)
                          applySwipeToDom(next)
                          setSwipePct(next)
                        } else if (e.key === 'ArrowRight') {
                          e.preventDefault()
                          const next = Math.min(100, swipePctRef.current + step)
                          applySwipeToDom(next)
                          setSwipePct(next)
                        }
                      }}
                    >
                      <div className="pointer-events-none h-full w-0.5 bg-primary shadow-sm" />
                      <div
                        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 flex size-7 items-center justify-center rounded-full border border-background bg-primary text-primary-foreground shadow-md transition-transform ${
                          draggingSwipe ? 'scale-110' : 'hover:scale-105'
                        }`}
                      >
                        <ChevronsLeftRight className="size-4" aria-hidden />
                      </div>
                    </div>
                  </>
                ) : mode === 'before' ? (
                  <>
                    {beforeDisplaySvg ? (
                      <div className="absolute inset-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: beforeDisplaySvg }} />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-muted-foreground">Sheet did not exist in {baseLabel}</div>
                    )}
                    {calloutOverlay}
                  </>
                ) : (
                  <>
                    {afterDisplaySvg ? (
                      <div className="absolute inset-0 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: afterDisplaySvg }} />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-muted-foreground">Sheet removed in {targetLabel}</div>
                    )}
                    {calloutOverlay}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
