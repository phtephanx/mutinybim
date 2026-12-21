// SPDX-License-Identifier: Apache-2.0
'use client'

import { useMemo } from 'react'
import { elementsOfKind, modelToPaper, type ModelState, type ViewElement, type ViewFrame, type Vec2 } from '@permitzip/bim-kernel'
import { heatmapCssColor, type ScalarHeatmapCell, type ScalarHeatmapOverlay } from '@permitzip/bim-viewer-3d'

export interface PlanOverlayViewport {
  readonly view: ViewElement
  readonly frame: ViewFrame
}

interface Props {
  readonly model: ModelState
  readonly overlay: ScalarHeatmapOverlay
  readonly viewports: readonly PlanOverlayViewport[]
}

const PLAN_VIEW_TYPES: ReadonlySet<string> = new Set(['floor_plan', 'ceiling_plan'])

/** Resolve the level ID and nominal elevation range [minZ, maxZ) in kernel mm for a 2D plan view so L1 elements never bleed onto L2/Roof plans. */
function resolveViewLevel(
  model: ModelState,
  view: ViewElement,
): { readonly levelId: string; readonly band: readonly [number, number] } | null {
  const levels = [...elementsOfKind(model.elements, 'level')].sort((a, b) => a.elevationMm - b.elevationMm)
  if (levels.length === 0) return null

  const refLevel = view.props?.level
  const refElev = view.props?.levelElevationMm
  let idx = -1
  if (refLevel) {
    idx = levels.findIndex((l) => l.id === refLevel || l.name === refLevel)
  }
  if (idx < 0 && typeof refElev === 'number' && Number.isFinite(refElev)) {
    idx = levels.findIndex((l) => Math.abs(l.elevationMm - refElev) < 25)
  }
  if (idx < 0) return null

  const base = levels[idx]!.elevationMm
  let nextTop = Number.POSITIVE_INFINITY
  for (let i = idx + 1; i < levels.length; i++) {
    const candidate = levels[i]!.elevationMm
    if (candidate - base > 2800) {
      nextTop = candidate - 50
      break
    }
  }
  return { levelId: levels[idx]!.id, band: [base - 10, nextTop] }
}

function cellCornersModel(cell: ScalarHeatmapCell): readonly [Vec2, Vec2, Vec2, Vec2] {
  const hw = Math.max(1, cell.widthMm) * 0.5
  const hd = Math.max(1, cell.depthMm) * 0.5
  const rad = ((cell.rotationDeg ?? 0) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const pt = (lx: number, ly: number): Vec2 => ({
    x: cell.xMm + lx * cos - ly * sin,
    y: cell.yMm + lx * sin + ly * cos,
  })
  return [pt(-hw, -hd), pt(hw, -hd), pt(hw, hd), pt(-hw, hd)]
}

/** Where the key samples the palette. `pass_fail` jumps at its threshold, so the key needs both sides of the jump. */
function heatmapKeyStops(overlay: ScalarHeatmapOverlay, palette: NonNullable<ScalarHeatmapOverlay['palette']>) {
  const { minValue, maxValue, threshold } = overlay
  const span = maxValue - minValue
  const stops = new Map<number, string>()
  const add = (offset: number, value: number) => {
    stops.set(offset, heatmapCssColor(value, minValue, maxValue, palette, threshold, false))
  }
  for (const t of [0, 0.25, 0.5, 0.75, 1]) add(t * 10000, minValue + span * t)
  if (palette === 'pass_fail' && threshold !== undefined && span > 0 && threshold > minValue && threshold <= maxValue) {
    // Sample the exact threshold. Converting to an offset and back can put it
    // just below the cutoff. Replace any existing stop at the same percentage.
    const at = Math.round(((threshold - minValue) / span) * 10000)
    if (at > 0) add(at - 1, minValue)
    add(at, threshold)
  }
  return [...stops].sort(([a], [b]) => a - b).map(([t, color]) => ({ offset: `${(t / 100).toFixed(2)}%`, color }))
}

/**
 * Projects a trade-agnostic `ScalarHeatmapOverlay` (space load density,
 * pressurization, route velocity, critical path, or illuminance) directly
 * onto every open 2D floor/ceiling plan view or plan viewport on a sheet.
 */
export function PlanScalarHeatmapLayer({ model, overlay, viewports }: Props) {
  const rendered = useMemo(() => {
    const palette = overlay.palette ?? 'viridis'
    const baseOpacity = Math.max(0.15, Math.min(0.85, (overlay.opacity ?? 0.72) * 0.62))
    return viewports
      .filter((vp) => PLAN_VIEW_TYPES.has(vp.view.viewType))
      .map((vp) => {
        const viewLevel = resolveViewLevel(model, vp.view)
        const cells = viewLevel
          ? overlay.cells.filter((c) =>
              c.levelId ? c.levelId === viewLevel.levelId : c.zMm >= viewLevel.band[0] && c.zMm < viewLevel.band[1],
            )
          : overlay.cells
        const polys = cells.map((cell, idx) => {
          const rawPts = cell.polygon && cell.polygon.length >= 3 ? cell.polygon : cellCornersModel(cell)
          const corners = rawPts.map((p) => modelToPaper(vp.frame, p))
          const pts = corners.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')
          const fill = heatmapCssColor(
            cell.value,
            overlay.minValue,
            overlay.maxValue,
            palette,
            overlay.threshold,
            cell.fail,
          )
          return {
            key: `${vp.view.id}-${idx}`,
            pts,
            fill,
            fail: Boolean(cell.fail),
          }
        })
        const halfW = vp.frame.size.x * 0.5
        const halfH = vp.frame.size.y * 0.5
        return {
          viewId: vp.view.id,
          clipRect: {
            min: { x: vp.frame.center.x - halfW, y: vp.frame.center.y - halfH },
            max: { x: vp.frame.center.x + halfW, y: vp.frame.center.y + halfH },
          },
          polys,
          baseOpacity,
          palette,
        }
      })
      .filter((entry) => entry.polys.length > 0)
  }, [model, overlay, viewports])

  if (rendered.length === 0) return null

  const legend = overlay.legend

  return (
    <g data-testid="plan-scalar-heatmap-layer" pointerEvents="none">
      {rendered.map((entry) => {
        const clipId = `plan-heatmap-clip-${entry.viewId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
        const gradId = `plan-heatmap-grad-${entry.viewId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
        const w = Math.max(0, entry.clipRect.max.x - entry.clipRect.min.x)
        const h = Math.max(0, entry.clipRect.max.y - entry.clipRect.min.y)
        const hasSwatches = Boolean(legend?.swatches && legend.swatches.length > 0)
        const cardW = Math.min(72, Math.max(44, w * 0.32))
        const cardH = legend
          ? hasSwatches
            ? 10 + (legend.swatches?.length ?? 0) * 4.5 + (legend.note ? 4.5 : 0)
            : 18 + (legend.note ? 4.5 : 0)
          : 0
        const showLegend = Boolean(legend && w >= cardW + 8 && h >= cardH + 8)
        const lx = entry.clipRect.max.x - cardW - 3
        const ly = entry.clipRect.max.y - cardH - 3
        const gradientStops = showLegend && !hasSwatches ? heatmapKeyStops(overlay, entry.palette) : []
        return (
          <g key={entry.viewId}>
            <defs>
              <clipPath id={clipId}>
                <rect x={entry.clipRect.min.x} y={entry.clipRect.min.y} width={w} height={h} />
              </clipPath>
              {gradientStops.length > 0 && (
                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
                  {gradientStops.map((s) => (
                    <stop key={s.offset} offset={s.offset} stopColor={s.color} />
                  ))}
                </linearGradient>
              )}
            </defs>
            <g clipPath={`url(#${clipId})`}>
              {entry.polys.map((poly) => (
                <polygon
                  key={poly.key}
                  points={poly.pts}
                  fill={poly.fill}
                  fillOpacity={entry.baseOpacity}
                  stroke={poly.fail ? '#b91c1c' : 'none'}
                  strokeWidth={poly.fail ? 0.45 : 0}
                />
              ))}
              {showLegend && legend && (
                <g data-testid="plan-heatmap-legend" transform={`translate(${lx.toFixed(2)}, ${ly.toFixed(2)})`}>
                  <rect
                    x={0}
                    y={0}
                    width={cardW}
                    height={cardH}
                    rx={1.2}
                    fill="#ffffff"
                    stroke="#334155"
                    strokeWidth={0.3}
                  />
                  <text
                    x={2.5}
                    y={4.4}
                    fontSize={2.6}
                    fontWeight={700}
                    fill="#0f172a"
                    fontFamily="ui-sans-serif, system-ui, sans-serif"
                  >
                    {legend.title}
                    {legend.unit ? ` (${legend.unit})` : ''}
                  </text>
                  {hasSwatches && legend.swatches ? (
                    legend.swatches.map((sw, si) => (
                      <g key={sw.label} transform={`translate(2.5, ${(6.6 + si * 4.4).toFixed(2)})`}>
                        <rect x={0} y={0} width={3.6} height={2.4} rx={0.4} fill={sw.color} fillOpacity={entry.baseOpacity} stroke="#0f172a" strokeWidth={0.15} />
                        <text x={5.0} y={2.1} fontSize={2.2} fill="#1e293b" fontFamily="ui-sans-serif, system-ui, sans-serif">
                          {sw.label}
                        </text>
                      </g>
                    ))
                  ) : (
                    <g transform="translate(2.5, 6.4)">
                      <rect x={0} y={0} width={cardW - 5} height={3.2} rx={0.5} fill={`url(#${gradId})`} fillOpacity={entry.baseOpacity} stroke="#64748b" strokeWidth={0.18} />
                      <text x={0} y={6.2} fontSize={2.1} fill="#334155" fontFamily="ui-sans-serif, system-ui, sans-serif">
                        {legend.minLabel ?? String(overlay.minValue)}
                      </text>
                      {legend.thresholdLabel && (
                        <text x={(cardW - 5) * 0.5} y={6.2} textAnchor="middle" fontSize={2.1} fill="#334155" fontFamily="ui-sans-serif, system-ui, sans-serif">
                          {legend.thresholdLabel}
                        </text>
                      )}
                      <text x={cardW - 5} y={6.2} textAnchor="end" fontSize={2.1} fill="#334155" fontFamily="ui-sans-serif, system-ui, sans-serif">
                        {legend.maxLabel ?? String(overlay.maxValue)}
                      </text>
                    </g>
                  )}
                  {legend.note && (
                    <text
                      x={2.5}
                      y={cardH - 2.1}
                      fontSize={1.9}
                      fill="#475569"
                      fontFamily="ui-sans-serif, system-ui, sans-serif"
                    >
                      {legend.note.length > 52 ? `${legend.note.slice(0, 51)}…` : legend.note}
                    </text>
                  )}
                </g>
              )}
            </g>
          </g>
        )
      })}
    </g>
  )
}
