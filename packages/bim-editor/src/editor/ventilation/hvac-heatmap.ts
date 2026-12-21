// SPDX-License-Identifier: Apache-2.0

import {
  bagMeasure,
  boxOf,
  containsPoint,
  elementsOfKind,
  extractModelAnalyticalBoundaries,
  fittingBody,
  registeredPressureTargets,
  resolveConnectors,
  spaceLabel,
  spaceOf,
  spaceOutlines,
  spacesOfZone,
  straightPiece,
  zonesOfSpace,
  type BimElement,
  type ElementId,
  type LoadPointElement,
  type MepSystem,
  type ModelState,
  type PressureState,
  type Ring,
  type RunFitting,
  type RunSegment,
  type RunSize,
  type SpaceAnalyticalBoundaries,
  type Vec2,
} from '@permitzip/bim-kernel'
import {
  ductPerformance,
  netCfm,
  PRESSURIZATION_DEFAULT_TOLERANCE_CFM,
  PRESSURIZATION_ZONE_PURPOSES,
  pressurizationOf,
  pressurizationScopeZones,
  systemPressure,
  THERMAL_LOAD_CHANNELS,
  type SystemPressureReport,
  type ZonePressurization,
} from '@permitzip/bim-pack-mechanical'
import { convert, measureIn, type Kind, type Measure } from '@permitzip/bim-units'
import { heatmapCssColor, type ScalarHeatmapCell, type ScalarHeatmapOverlay } from '@permitzip/bim-viewer-3d'

/**
 * Configurable 3D HVAC space & duct color-overlay builder (permitzip/mutinybim#354).
 *
 * Converts live thermal load-density, building/zone/space pressurization balance,
 * duct air velocity, and duct critical-path pressure-drop calculations into a
 * trade-agnostic 3D `ScalarHeatmapOverlay` for `ModelViewer3D.setScalarHeatmap(...)`.
 *
 * Pure TypeScript with zero DOM or Node-only dependencies.
 */

export const HVAC_HEATMAP_MODES = [
  'off',
  'cooling_density',
  'heating_density',
  'pressurization',
  'duct_velocity',
  'duct_critical_path',
] as const

export type HvacHeatmapMode = (typeof HVAC_HEATMAP_MODES)[number]

export interface HvacHeatmapLegend {
  readonly title: string
  readonly unit: string
  readonly min: number
  readonly max: number
  readonly note?: string
}

export interface HvacHeatmapResult {
  readonly overlay: ScalarHeatmapOverlay | null
  readonly summary: string
  readonly legend: HvacHeatmapLegend | null
  readonly stats: Readonly<Record<string, number | string>>
}

/** 2 ft (610 mm) floor raster grid spacing for space overlays. */
const SPACE_GRID_MM = 610
const SPACE_CELL_MM = Math.round(SPACE_GRID_MM * 0.96)
const SPACE_FLOOR_LIFT_MM = 25

/** Duct overlay strip geometry constants. */
const DUCT_TOP_LIFT_MM = 80
const DUCT_MIN_DEPTH_MM = 380
/** High-velocity acoustic/pressure warning threshold for duct runs (FPM). */
const DUCT_HIGH_VELOCITY_FPM = 1200

/** Critical-path pass/fail encoding on `ScalarHeatmapOverlay`. */
const CRITICAL_PATH_VALUE = 100
const NON_CRITICAL_VALUE = 20
const CRITICAL_PATH_THRESHOLD = 50

/** The key's colour for a run, from the same palette that paints the run. */
const criticalPathColor = (value: number, fail: boolean) =>
  heatmapCssColor(value, 0, CRITICAL_PATH_VALUE, 'pass_fail', CRITICAL_PATH_THRESHOLD, fail)

const COOLING_SENSIBLE_KEYS = ['hvac.cooling_sensible', THERMAL_LOAD_CHANNELS.coolingSensible.name] as const
const COOLING_LATENT_KEYS = ['hvac.cooling_latent', THERMAL_LOAD_CHANNELS.coolingLatent.name] as const
const COOLING_TOTAL_KEYS = ['hvac.cooling_total', THERMAL_LOAD_CHANNELS.coolingTotal.name] as const
const HEATING_TOTAL_KEYS = ['hvac.heating_total', THERMAL_LOAD_CHANNELS.heatingTotal.name] as const

const round1 = (v: number): number => Math.round(v * 10) / 10
const round2 = (v: number): number => Math.round(v * 100) / 100
const round3 = (v: number): number => Math.round(v * 1000) / 1000
const fmtInt = (v: number): string => Math.round(v).toLocaleString('en-US')

function firstBagMeasure(
  bag: LoadPointElement['values'] | undefined,
  names: readonly string[],
  kind: Kind,
): Measure | null {
  for (const name of names) {
    const m = bagMeasure(bag, name, kind)
    if (m !== null) return m
  }
  return null
}

function spaceDisplayName(elements: Readonly<Record<string, BimElement>>, sp: SpaceAnalyticalBoundaries): string {
  const el = elements[sp.spaceId]
  if (el?.kind === 'space') return spaceLabel(el)
  return sp.spaceNumber ? `${sp.spaceNumber} ${sp.spaceName}`.trim() : sp.spaceName || sp.spaceId
}

/** Rasterize a space's floor outline(s) onto a clean 2 ft / 610 mm grid at `baseElevationMm + 25 mm`. */
function rasterizeSpaceCells(
  model: ModelState,
  sp: SpaceAnalyticalBoundaries,
  value: number,
  fail: boolean,
): ScalarHeatmapCell[] {
  const el = model.elements[sp.spaceId]
  if (el?.kind !== 'space') return []
  const outlines = spaceOutlines(model.elements, el).filter((o) => o.length >= 3)
  if (outlines.length === 0) return []

  const zMm = round1(sp.verticalBounds.baseElevationMm + SPACE_FLOOR_LIFT_MM)
  const cells: ScalarHeatmapCell[] = []

  for (const outline of outlines) {
    const box = boxOf(outline)
    const beforeCount = cells.length

    for (let x = box.minX + SPACE_GRID_MM * 0.5; x <= box.maxX; x += SPACE_GRID_MM) {
      for (let y = box.minY + SPACE_GRID_MM * 0.5; y <= box.maxY; y += SPACE_GRID_MM) {
        if (!containsPoint(outline, { x, y })) continue
        cells.push({
          xMm: round1(x),
          yMm: round1(y),
          zMm,
          ...(el.levelId ? { levelId: el.levelId } : {}),
          widthMm: SPACE_CELL_MM,
          depthMm: SPACE_CELL_MM,
          value,
          fail,
        })
      }
    }

    // Fallback for narrow/small spaces where no regular 2 ft grid center lands inside.
    if (cells.length === beforeCount) {
      const candidates: Vec2[] = [
        { x: (box.minX + box.maxX) * 0.5, y: (box.minY + box.maxY) * 0.5 },
        {
          x: outline.reduce((s, p) => s + p.x, 0) / outline.length,
          y: outline.reduce((s, p) => s + p.y, 0) / outline.length,
        },
      ]
      const inside = candidates.find((p) => containsPoint(outline, p))
      if (inside) {
        const w = Math.max(120, Math.min(SPACE_CELL_MM, Math.round(box.maxX - box.minX)))
        const d = Math.max(120, Math.min(SPACE_CELL_MM, Math.round(box.maxY - box.minY)))
        cells.push({
          xMm: round1(inside.x),
          yMm: round1(inside.y),
          zMm,
          ...(el.levelId ? { levelId: el.levelId } : {}),
          widthMm: w,
          depthMm: d,
          value,
          fail,
        })
      }
    }
  }

  return cells
}

// ------------------------------------------------------------------ Cooling / Heating Load Density

function readSpaceThermalLoadBtuh(
  allLoads: readonly LoadPointElement[],
  spaceId: ElementId,
  kind: 'cooling' | 'heating',
): number | null {
  let totalSum = 0
  let hasTotal = false
  let sensSum = 0
  let hasSens = false
  let latSum = 0
  let hasLat = false

  for (const lp of allLoads) {
    if (lp.anchor?.kind !== 'space' || lp.anchor.id !== spaceId) continue
    if (kind === 'heating') {
      const heat = firstBagMeasure(lp.values, HEATING_TOTAL_KEYS, 'thermal_power')
      if (heat !== null) {
        totalSum += measureIn(heat, 'Btu/h')
        hasTotal = true
      }
    } else {
      const tot = firstBagMeasure(lp.values, COOLING_TOTAL_KEYS, 'thermal_power')
      if (tot !== null) {
        totalSum += measureIn(tot, 'Btu/h')
        hasTotal = true
      } else {
        const sens = firstBagMeasure(lp.values, COOLING_SENSIBLE_KEYS, 'thermal_power')
        const lat = firstBagMeasure(lp.values, COOLING_LATENT_KEYS, 'thermal_power')
        if (sens !== null) {
          sensSum += measureIn(sens, 'Btu/h')
          hasSens = true
        }
        if (lat !== null) {
          latSum += measureIn(lat, 'Btu/h')
          hasLat = true
        }
      }
    }
  }

  if (hasTotal) return totalSum
  if (kind === 'cooling' && (hasSens || hasLat)) return sensSum + latSum
  return null
}

function buildLoadDensityHeatmap(
  model: ModelState,
  kind: 'cooling' | 'heating',
  levelId: ElementId | null,
): HvacHeatmapResult {
  const label = kind === 'cooling' ? 'Cooling load density' : 'Heating load density'
  const extracted = extractModelAnalyticalBoundaries(model)
  const scopedSpaces = levelId
    ? extracted.spaces.filter((sp) => sp.levelId === levelId)
    : extracted.spaces
  const allLoads = elementsOfKind(model.elements, 'load_point')

  const cells: ScalarHeatmapCell[] = []
  let loadedSpaces = 0
  let nonConvexSpaces = 0
  let totalBtuh = 0
  let totalAreaFt2 = 0
  let peakDensity = 0
  let minDensity = Infinity
  let peakSpace = ''

  for (const sp of scopedSpaces) {
    const floorFt2 = convert(sp.floorAreaM2, 'm2', 'ft2')
    if (floorFt2 <= 1e-6) continue
    const loadBtuh = readSpaceThermalLoadBtuh(allLoads, sp.spaceId, kind)
    if (loadBtuh === null || loadBtuh <= 0) continue

    const density = loadBtuh / floorFt2
    const spaceCells = rasterizeSpaceCells(model, sp, round2(density), false)
    if (spaceCells.length === 0) continue

    for (const c of spaceCells) cells.push(c)
    loadedSpaces += 1
    if (!sp.isConvex) nonConvexSpaces += 1
    totalBtuh += loadBtuh
    totalAreaFt2 += floorFt2
    if (density > peakDensity) {
      peakDensity = density
      peakSpace = spaceDisplayName(model.elements, sp)
    }
    if (density < minDensity) minDensity = density
  }

  if (cells.length === 0) {
    return {
      overlay: null,
      summary: `${label}: no footprinted spaces with ${kind} load points${levelId ? ' on this level' : ''}.`,
      legend: null,
      stats: { spaceCount: 0, cellCount: 0, nonConvexSpaces: 0 },
    }
  }

  const avgDensity = totalAreaFt2 > 1e-6 ? totalBtuh / totalAreaFt2 : 0
  const minVal = 0
  const maxVal = Math.max(10, Math.ceil(peakDensity / 5) * 5)
  const totalTons = kind === 'cooling' ? convert(totalBtuh, 'Btu/h', 'ton_r') : null
  const nonConvexSuffix =
    nonConvexSpaces > 0
      ? ` (${nonConvexSpaces} non-convex space${nonConvexSpaces === 1 ? '' : 's'})`
      : ''

  const legend: HvacHeatmapLegend = {
    title: kind === 'cooling' ? 'Cooling Load Density' : 'Heating Load Density',
    unit: 'Btu/h·ft²',
    min: minVal,
    max: maxVal,
    ...(nonConvexSpaces > 0
      ? {
          note: `${nonConvexSpaces} non-convex space${nonConvexSpaces === 1 ? '' : 's'} detected in scope`,
        }
      : {}),
  }

  const overlay: ScalarHeatmapOverlay = {
    cells,
    minValue: minVal,
    maxValue: maxVal,
    palette: 'thermal',
    opacity: 0.72,
    legend: {
      title: legend.title,
      unit: legend.unit,
      minLabel: `${minVal.toFixed(0)}`,
      maxLabel: `${maxVal.toFixed(0)}`,
      ...(legend.note ? { note: legend.note } : {}),
    },
  }

  const totalText =
    totalTons !== null
      ? `${fmtInt(totalBtuh)} Btu/h (${totalTons.toFixed(2)} tons)`
      : `${fmtInt(totalBtuh)} Btu/h`

  const summary =
    `${label}: ${loadedSpaces} space${loadedSpaces === 1 ? '' : 's'} — ${totalText}, ` +
    `avg ${avgDensity.toFixed(1)} / peak ${peakDensity.toFixed(1)} Btu/h·ft² (${peakSpace})${nonConvexSuffix}.`

  const stats: Record<string, number | string> = {
    spaceCount: loadedSpaces,
    cellCount: cells.length,
    nonConvexSpaces,
    totalBtuh: Math.round(totalBtuh),
    avgBtuhPerFt2: round2(avgDensity),
    peakBtuhPerFt2: round2(peakDensity),
    minBtuhPerFt2: round2(Number.isFinite(minDensity) ? minDensity : 0),
    peakSpace,
  }
  if (totalTons !== null) {
    stats.totalTons = round2(totalTons)
  }

  return { overlay, summary, legend, stats }
}

// ------------------------------------------------------------------ Pressurization Balance

interface SpaceTerminalFlow {
  inCfm: number
  outCfm: number
  terminalCount: number
}

function collectSpaceTerminalAirflows(model: ModelState): ReadonlyMap<ElementId, SpaceTerminalFlow> {
  const out = new Map<ElementId, SpaceTerminalFlow>()
  const elements = model.elements

  for (const part of elementsOfKind(elements, 'part')) {
    const pt = elements[part.typeId]
    if (pt?.kind !== 'part_type' || pt.definition.category !== 'air_terminal') continue

    let connectors: ReturnType<typeof resolveConnectors>
    try {
      connectors = resolveConnectors(pt.definition, part.values)
    } catch {
      continue
    }

    let inCfm = 0
    let outCfm = 0
    let matched = false
    for (const c of connectors) {
      if (c.domain !== 'duct' || c.flow === undefined || !Number.isFinite(c.flow) || c.flow <= 0) continue
      if (c.systemKind === 'supply_air' || c.systemKind === 'outside_air') {
        inCfm += c.flow
        matched = true
      } else if (c.systemKind === 'return_air' || c.systemKind === 'exhaust_air') {
        outCfm += c.flow
        matched = true
      }
    }
    if (!matched) continue

    const space = spaceOf(elements, part.id)
    if (!space) continue
    const entry = out.get(space.id) ?? { inCfm: 0, outCfm: 0, terminalCount: 0 }
    entry.inCfm += inCfm
    entry.outCfm += outCfm
    entry.terminalCount += 1
    out.set(space.id, entry)
  }

  return out
}

function classifyPressureState(netAirCfm: number): PressureState {
  if (netAirCfm > PRESSURIZATION_DEFAULT_TOLERANCE_CFM) return 'positive'
  if (netAirCfm < -PRESSURIZATION_DEFAULT_TOLERANCE_CFM) return 'negative'
  return 'neutral'
}

function buildPressurizationHeatmap(model: ModelState, levelId: ElementId | null): HvacHeatmapResult {
  const elements = model.elements
  const extracted = extractModelAnalyticalBoundaries(model)
  const scopedSpaces = levelId
    ? extracted.spaces.filter((sp) => sp.levelId === levelId)
    : extracted.spaces

  if (scopedSpaces.length === 0) {
    return {
      overlay: null,
      summary: `Pressurization balance: no footprinted spaces${levelId ? ' on this level' : ''}.`,
      legend: null,
      stats: { spaceCount: 0, cellCount: 0, zoneCount: 0 },
    }
  }

  const report = pressurizationOf(elements)
  const scopedZones = pressurizationScopeZones(
    elements,
    report,
    levelId ? { kind: 'level', levelId } : { kind: 'model' },
  )
  const zoneById = new Map<ElementId, ZonePressurization>(report.zones.map((z) => [z.zoneId, z]))
  const targets = registeredPressureTargets()
  const terminalFlows = collectSpaceTerminalAirflows(model)

  // Compute total conditioned floor area per zone for pro-rating zone-level net CFM when no terminals exist.
  const zoneAreaFt2 = new Map<ElementId, number>()
  for (const z of report.zones) {
    let area = 0
    for (const sp of spacesOfZone(elements, z.zoneId)) {
      const b = extracted.bySpaceId.get(sp.id)
      if (b) area += convert(b.floorAreaM2, 'm2', 'ft2')
    }
    zoneAreaFt2.set(z.zoneId, area)
  }

  interface EvaluatedSpacePressure {
    readonly sp: SpaceAnalyticalBoundaries
    readonly netCfm: number
    readonly cfmPerFt2: number
    readonly state: PressureState
    readonly fail: boolean
  }

  const evaluated: EvaluatedSpacePressure[] = []
  let positiveSpaces = 0
  let neutralSpaces = 0
  let negativeSpaces = 0
  let conflictSpaces = 0
  let peakAbsCfmPerFt2 = 0

  for (const sp of scopedSpaces) {
    const floorFt2 = convert(sp.floorAreaM2, 'm2', 'ft2')
    if (floorFt2 <= 1e-6) continue

    const term = terminalFlows.get(sp.spaceId)
    const memberZones = zonesOfSpace(elements, sp.spaceId)
      .filter((z) => PRESSURIZATION_ZONE_PURPOSES.has(z.purpose))
      .map((z) => zoneById.get(z.id))
      .filter((z): z is ZonePressurization => z !== undefined)

    let spaceNetCfm = 0
    let state: PressureState = 'neutral'
    let hasActiveAir = false

    if (term && term.terminalCount > 0) {
      spaceNetCfm = term.inCfm - term.outCfm
      state = classifyPressureState(spaceNetCfm)
      hasActiveAir = true
    } else {
      const completeZone = memberZones.find(
        (z) => netCfm(z) !== null && z.balance.contributors.length > 0,
      )
      if (completeZone) {
        const zNet = netCfm(completeZone) ?? 0
        const zArea = zoneAreaFt2.get(completeZone.zoneId) ?? floorFt2
        spaceNetCfm = zArea > 1e-6 ? zNet * (floorFt2 / zArea) : zNet
        state = completeZone.state ?? classifyPressureState(spaceNetCfm)
        hasActiveAir = true
      }
    }

    const zoneOpposesTarget = memberZones.some((z) => z.meetsTarget === false)
    const spaceEl = elements[sp.spaceId]
    const spaceTarget = spaceEl?.kind === 'space' && targets ? targets(spaceEl) : null
    const spaceOpposesTarget =
      spaceTarget !== null && hasActiveAir && state !== spaceTarget.target
    const fail = zoneOpposesTarget || spaceOpposesTarget

    const cfmPerFt2 = spaceNetCfm / floorFt2
    if (Math.abs(cfmPerFt2) > peakAbsCfmPerFt2) peakAbsCfmPerFt2 = Math.abs(cfmPerFt2)
    if (state === 'positive') positiveSpaces += 1
    else if (state === 'negative') negativeSpaces += 1
    else neutralSpaces += 1
    if (fail) conflictSpaces += 1

    evaluated.push({ sp, netCfm: spaceNetCfm, cfmPerFt2, state, fail })
  }

  const cells: ScalarHeatmapCell[] = []
  for (const item of evaluated) {
    const spaceCells = rasterizeSpaceCells(model, item.sp, round3(item.cfmPerFt2), item.fail)
    for (const c of spaceCells) cells.push(c)
  }

  if (cells.length === 0) {
    return {
      overlay: null,
      summary: `Pressurization balance: no rasterizable spaces${levelId ? ' on this level' : ''}.`,
      legend: null,
      stats: { spaceCount: 0, cellCount: 0, zoneCount: scopedZones.zones.length },
    }
  }

  const maxAbs = Math.max(0.25, Math.ceil(peakAbsCfmPerFt2 * 4) / 4)
  const legend: HvacHeatmapLegend = {
    title: 'Space Pressurization',
    unit: 'CFM/ft²',
    min: -maxAbs,
    max: maxAbs,
    note: 'Blue = negative (−), yellow = neutral (0), warm orange/red = positive (+); red outline = target mismatch',
  }

  const overlay: ScalarHeatmapOverlay = {
    cells,
    minValue: -maxAbs,
    maxValue: maxAbs,
    palette: 'thermal',
    opacity: 0.72,
    legend: {
      title: legend.title,
      unit: legend.unit,
      minLabel: `-${maxAbs.toFixed(2)}`,
      thresholdLabel: '0.00',
      maxLabel: `+${maxAbs.toFixed(2)}`,
      note: 'Blue = neg (−), Red = pos (+)',
    },
  }

  const buildingNet = netCfm(report.building)
  const buildingSegment =
    buildingNet !== null && report.building.balance.contributors.length > 0
      ? `Building ${report.building.text}`
      : report.empty ?? `Building ${report.building.text}`
  const zoneMisses = scopedZones.zones.filter((z) => z.meetsTarget === false).length
  const zoneSegment =
    scopedZones.zones.length > 0
      ? `${scopedZones.zones.length} zone${scopedZones.zones.length === 1 ? '' : 's'}${zoneMisses > 0 ? ` (${zoneMisses} target mismatch)` : ''}`
      : '0 zones'

  const summary =
    `Pressurization balance: ${buildingSegment} · ${zoneSegment} · ` +
    `${positiveSpaces} positive, ${neutralSpaces} neutral, ${negativeSpaces} negative spaces` +
    `${conflictSpaces > 0 ? ` (${conflictSpaces} target conflict${conflictSpaces === 1 ? '' : 's'})` : ''}.`

  const stats: Record<string, number | string> = {
    spaceCount: evaluated.length,
    cellCount: cells.length,
    zoneCount: scopedZones.zones.length,
    positiveSpaces,
    neutralSpaces,
    negativeSpaces,
    conflictSpaces,
    zoneTargetMismatches: zoneMisses,
    maxAbsCfmPerFt2: round3(maxAbs),
    buildingState: report.building.state ?? 'incomplete',
  }
  if (buildingNet !== null) {
    stats.buildingNetCfm = Math.round(buildingNet)
  }

  return { overlay, summary, legend, stats }
}

// ------------------------------------------------------------------ Duct Velocity & Critical Path

function ductDimensionsMm(size: RunSize): { readonly widthMm: number; readonly heightMm: number } {
  switch (size.shape) {
    case 'rect':
    case 'oval':
      return { widthMm: size.width, heightMm: size.height }
    case 'round':
      return { widthMm: size.diameter, heightMm: size.diameter }
    case 'pipe':
      return { widthMm: size.nominalMm, heightMm: size.nominalMm }
    case 'conduit':
      return { widthMm: size.tradeSizeMm, heightMm: size.tradeSizeMm }
  }
}

interface DuctSegmentStrip {
  readonly seg: RunSegment
  readonly xMm: number
  readonly yMm: number
  readonly zMm: number
  readonly widthMm: number
  readonly depthMm: number
  readonly rotationDeg: number
}

function segmentToStrip(seg: RunSegment, levelElevationMm: number): DuctSegmentStrip {
  const { widthMm: ductWidthMm, heightMm: ductHeightMm } = ductDimensionsMm(seg.size)
  const wrapMm = seg.insulation?.kind === 'wrap' ? seg.insulation.thicknessMm : 0
  const halfHeightMm = ductHeightMm * 0.5 + wrapMm

  const dx = seg.end.x - seg.start.x
  const dy = seg.end.y - seg.start.y
  const planLenMm = Math.hypot(dx, dy)
  const isVertical = planLenMm < 1

  const xMm = round1((seg.start.x + seg.end.x) * 0.5)
  const yMm = round1((seg.start.y + seg.end.y) * 0.5)
  const centerlineZ = isVertical
    ? Math.max(seg.start.z, seg.end.z)
    : (seg.start.z + seg.end.z) * 0.5
  const zMm = round1(levelElevationMm + centerlineZ + halfHeightMm + DUCT_TOP_LIFT_MM)

  const depthMm = Math.max(DUCT_MIN_DEPTH_MM, round1(ductWidthMm))
  const widthMm = isVertical ? depthMm : round1(planLenMm)
  const rotationDeg = isVertical ? 0 : round2((Math.atan2(dy, dx) * 180) / Math.PI)

  return { seg, xMm, yMm, zMm, widthMm, depthMm, rotationDeg }
}

function fittingPlanPolygons(model: ModelState, f: RunFitting, inset = 0.86): readonly (readonly Vec2[])[] {
  const body = fittingBody(model.elements, f)
  const polys: Vec2[][] = []
  const side = (r: Ring, k: 1 | -1): Vec2 => {
    const h = Math.abs(r.a.z) <= Math.abs(r.b.z) ? r.a : r.b
    return { x: r.center.x + k * inset * h.x, y: r.center.y + k * inset * h.y }
  }
  for (const tube of body.tubes) {
    if (tube.rings.length < 2) continue
    const left: Vec2[] = []
    const right: Vec2[] = []
    for (const r of tube.rings) {
      left.push(side(r, 1))
      right.push(side(r, -1))
    }
    const poly = [...left, ...right.reverse()]
    if (poly.length >= 3) polys.push(poly)
  }
  return polys
}

function trimmedSegmentEndpoints(
  model: ModelState,
  seg: RunSegment,
): {
  readonly ax: number
  readonly ay: number
  readonly bx: number
  readonly by: number
  readonly startDistMm: number
  readonly endDistMm: number
  readonly totalLenMm: number
} | null {
  const dx = seg.end.x - seg.start.x
  const dy = seg.end.y - seg.start.y
  const totalLenMm = Math.hypot(dx, dy)
  if (totalLenMm < 5) return null
  const fromLibrary = [seg.links.start, seg.links.end].some((l) => {
    const f = l ? model.elements[l.elementId] : undefined
    return f?.kind === 'run_fitting' && f.family !== undefined
  })
  if (fromLibrary) {
    const piece = straightPiece(model.elements, seg)
    if (piece.lengthMm <= 1) return null
    const ux = dx / totalLenMm
    const uy = dy / totalLenMm
    const startDistMm = Math.max(0, (piece.start.x - seg.start.x) * ux + (piece.start.y - seg.start.y) * uy)
    const endDistMm = Math.min(totalLenMm, (piece.end.x - seg.start.x) * ux + (piece.end.y - seg.start.y) * uy)
    if (endDistMm - startDistMm < 2) return null
    return { ax: piece.start.x, ay: piece.start.y, bx: piece.end.x, by: piece.end.y, startDistMm, endDistMm, totalLenMm }
  }
  return { ax: seg.start.x, ay: seg.start.y, bx: seg.end.x, by: seg.end.y, startDistMm: 0, endDistMm: totalLenMm, totalLenMm }
}

interface DuctAnalysisContext {
  readonly segments: readonly RunSegment[]
  readonly fittings: readonly RunFitting[]
  readonly systemById: ReadonlyMap<ElementId, MepSystem>
  readonly reportBySystemId: ReadonlyMap<ElementId, SystemPressureReport>
  readonly levelElevById: ReadonlyMap<ElementId, number>
}

function collectDuctAnalysis(model: ModelState, levelId: ElementId | null): DuctAnalysisContext {
  const elements = model.elements
  const ductSystems = elementsOfKind(elements, 'mep_system').filter((s) => s.domain === 'duct')
  const systemById = new Map<ElementId, MepSystem>(ductSystems.map((s) => [s.id, s]))
  const levelElevById = new Map<ElementId, number>(
    elementsOfKind(elements, 'level').map((l) => [l.id, l.elevationMm]),
  )

  const reportBySystemId = new Map<ElementId, SystemPressureReport>()
  for (const sys of ductSystems) {
    try {
      const report = systemPressure(model, sys.id)
      if (report) reportBySystemId.set(sys.id, report)
    } catch {
      // Skip malformed systems gracefully so other duct systems still render.
    }
  }

  const segments = elementsOfKind(elements, 'run_segment')
    .filter((seg) => seg.domain === 'duct' && (levelId === null || seg.levelId === levelId))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const fittings = elementsOfKind(elements, 'run_fitting')
    .filter((f) => f.domain === 'duct' && (levelId === null || f.levelId === levelId))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  return { segments, fittings, systemById, reportBySystemId, levelElevById }
}

function buildDuctVelocityHeatmap(model: ModelState, levelId: ElementId | null): HvacHeatmapResult {
  const { segments, fittings, systemById, reportBySystemId, levelElevById } = collectDuctAnalysis(model, levelId)

  if (segments.length === 0) {
    return {
      overlay: null,
      summary: `Duct velocity: no duct segments found${levelId ? ' on this level' : ''}.`,
      legend: null,
      stats: { segmentCount: 0, cellCount: 0, systemCount: 0 },
    }
  }

  const cells: ScalarHeatmapCell[] = []
  const seenSystemIds = new Set<ElementId>()
  let maxVelocityFpm = 0
  let sumFlowingVelocityFpm = 0
  let flowingSegmentCount = 0
  let highVelocityCount = 0
  let peakSystemName = ''

  for (const seg of segments) {
    seenSystemIds.add(seg.systemId)
    const sys = systemById.get(seg.systemId)
    const report = reportBySystemId.get(seg.systemId)
    const elPressure = report?.elements[seg.id]

    let velocityFpm = 0
    if (elPressure?.kind === 'segment') {
      velocityFpm = elPressure.velocityFpm
    } else if (seg.flow > 0) {
      velocityFpm = round1(ductPerformance(seg.flow, seg.size, seg.insulation, sys?.design)?.velocityFpm ?? 0)
    }

    const levelElev = levelElevById.get(seg.levelId) ?? 0
    const strip = segmentToStrip(seg, levelElev)
    const trimmed = trimmedSegmentEndpoints(model, seg)
    const isZeroFlowUnreported = !elPressure && seg.flow <= 0

    if (!isZeroFlowUnreported) {
      if (trimmed && elPressure?.kind === 'segment' && elPressure.stretches.length > 1) {
        const ux = (seg.end.x - seg.start.x) / trimmed.totalLenMm
        const uy = (seg.end.y - seg.start.y) / trimmed.totalLenMm
        for (const st of elPressure.stretches) {
          const d0 = Math.max(trimmed.startDistMm, st.fromMm)
          const d1 = Math.min(trimmed.endDistMm, st.toMm)
          if (d1 - d0 < 2) continue
          const stVel = round1(ductPerformance(st.flowCfm, seg.size, seg.insulation, sys?.design)?.velocityFpm ?? 0)
          const ax = seg.start.x + ux * d0
          const ay = seg.start.y + uy * d0
          const bx = seg.start.x + ux * d1
          const by = seg.start.y + uy * d1
          cells.push({
            xMm: round1((ax + bx) * 0.5),
            yMm: round1((ay + by) * 0.5),
            zMm: strip.zMm,
            ...(seg.levelId ? { levelId: seg.levelId } : {}),
            widthMm: round1(d1 - d0),
            depthMm: Math.max(DUCT_MIN_DEPTH_MM, round1(strip.depthMm * 0.86)),
            rotationDeg: strip.rotationDeg,
            value: stVel,
            fail: stVel > DUCT_HIGH_VELOCITY_FPM,
          })
        }
      } else if (trimmed) {
        const len = Math.hypot(trimmed.bx - trimmed.ax, trimmed.by - trimmed.ay)
        cells.push({
          xMm: round1((trimmed.ax + trimmed.bx) * 0.5),
          yMm: round1((trimmed.ay + trimmed.by) * 0.5),
          zMm: strip.zMm,
          ...(seg.levelId ? { levelId: seg.levelId } : {}),
          widthMm: round1(len),
          depthMm: Math.max(DUCT_MIN_DEPTH_MM, round1(strip.depthMm * 0.86)),
          rotationDeg: strip.rotationDeg,
          value: round1(velocityFpm),
          fail: velocityFpm > DUCT_HIGH_VELOCITY_FPM,
        })
      } else if (seg.flow > 0 || elPressure) {
        cells.push({
          xMm: strip.xMm,
          yMm: strip.yMm,
          zMm: strip.zMm,
          ...(seg.levelId ? { levelId: seg.levelId } : {}),
          widthMm: strip.widthMm,
          depthMm: strip.depthMm,
          rotationDeg: strip.rotationDeg,
          value: round1(velocityFpm),
          fail: velocityFpm > DUCT_HIGH_VELOCITY_FPM,
        })
      }
    }

    if (velocityFpm > 0) {
      flowingSegmentCount += 1
      sumFlowingVelocityFpm += velocityFpm
    }
    if (velocityFpm > maxVelocityFpm) {
      maxVelocityFpm = velocityFpm
      peakSystemName = sys?.name ?? seg.systemId
    }
    if (velocityFpm > DUCT_HIGH_VELOCITY_FPM) highVelocityCount += 1
  }

  for (const f of fittings) {
    const report = reportBySystemId.get(f.systemId)
    const elp = report?.elements[f.id]
    if (!elp || elp.kind !== 'fitting' || elp.paths.length === 0) continue
    const vel = round1(Math.max(...elp.paths.map((p) => p.velocityFpm)))
    if (vel <= 0) continue
    const levelElev = levelElevById.get(f.levelId) ?? 0
    const zMm = round1(levelElev + f.position.z + DUCT_TOP_LIFT_MM + 120)
    for (const poly of fittingPlanPolygons(model, f, 0.86)) {
      cells.push({
        xMm: round1(f.position.x),
        yMm: round1(f.position.y),
        zMm,
        ...(f.levelId ? { levelId: f.levelId } : {}),
        widthMm: DUCT_MIN_DEPTH_MM,
        depthMm: DUCT_MIN_DEPTH_MM,
        polygon: poly,
        value: vel,
        fail: vel > DUCT_HIGH_VELOCITY_FPM,
      })
    }
  }

  // Fallback when a tiny synthetic test model only has zero-flow duct segments
  if (cells.length === 0) {
    for (const seg of segments) {
      const strip = segmentToStrip(seg, levelElevById.get(seg.levelId) ?? 0)
      cells.push({
        xMm: strip.xMm,
        yMm: strip.yMm,
        zMm: strip.zMm,
        ...(seg.levelId ? { levelId: seg.levelId } : {}),
        widthMm: strip.widthMm,
        depthMm: strip.depthMm,
        rotationDeg: strip.rotationDeg,
        value: 0,
        fail: false,
      })
    }
  }

  const avgVelocityFpm = flowingSegmentCount > 0 ? sumFlowingVelocityFpm / flowingSegmentCount : 0
  const maxVal = Math.max(DUCT_HIGH_VELOCITY_FPM, Math.ceil(maxVelocityFpm / 100) * 100)

  const legend: HvacHeatmapLegend = {
    title: 'Duct Air Velocity',
    unit: 'FPM',
    min: 0,
    max: maxVal,
    note: `Red outline flags high-velocity noisy runs (> ${fmtInt(DUCT_HIGH_VELOCITY_FPM)} FPM)`,
  }

  const overlay: ScalarHeatmapOverlay = {
    cells,
    minValue: 0,
    maxValue: maxVal,
    palette: 'thermal',
    opacity: 0.82,
    legend: {
      title: legend.title,
      unit: legend.unit,
      minLabel: '0',
      thresholdLabel: `${fmtInt(DUCT_HIGH_VELOCITY_FPM)}`,
      maxLabel: `${fmtInt(maxVal)}`,
      note: `Red outline > ${fmtInt(DUCT_HIGH_VELOCITY_FPM)} FPM`,
    },
  }

  const summary =
    `Duct velocity: ${segments.length} segment${segments.length === 1 ? '' : 's'} ` +
    `(${flowingSegmentCount} flowing across ${seenSystemIds.size} system${seenSystemIds.size === 1 ? '' : 's'}) — ` +
    `peak ${fmtInt(maxVelocityFpm)} FPM${peakSystemName ? ` (${peakSystemName})` : ''}, ` +
    `avg ${fmtInt(avgVelocityFpm)} FPM (${highVelocityCount} run${highVelocityCount === 1 ? '' : 's'} > ${fmtInt(DUCT_HIGH_VELOCITY_FPM)} FPM).`

  return {
    overlay,
    summary,
    legend,
    stats: {
      segmentCount: segments.length,
      cellCount: cells.length,
      flowingSegmentCount,
      systemCount: seenSystemIds.size,
      maxVelocityFpm: round1(maxVelocityFpm),
      avgVelocityFpm: round1(avgVelocityFpm),
      highVelocityCount,
      thresholdFpm: DUCT_HIGH_VELOCITY_FPM,
      peakSystem: peakSystemName,
    },
  }
}

function buildDuctCriticalPathHeatmap(model: ModelState, levelId: ElementId | null): HvacHeatmapResult {
  const { segments, fittings, reportBySystemId, levelElevById } = collectDuctAnalysis(model, levelId)

  if (segments.length === 0) {
    return {
      overlay: null,
      summary: `Duct critical path: no duct segments found${levelId ? ' on this level' : ''}.`,
      legend: null,
      stats: { segmentCount: 0, cellCount: 0, criticalSegmentCount: 0, systemCount: 0 },
    }
  }

  const criticalIdsBySystem = new Map<ElementId, ReadonlySet<ElementId>>()
  const criticalSplitBySegId = new Map<
    ElementId,
    { readonly upstreamAtStart: boolean; readonly tapFraction: number }
  >()

  for (const [sysId, report] of reportBySystemId) {
    if (!report.calculable || report.criticalPath.length === 0) continue
    criticalIdsBySystem.set(sysId, new Set(report.criticalPath.map((step) => step.elementId)))
    for (let i = 0; i < report.criticalPath.length - 1; i++) {
      const curr = model.elements[report.criticalPath[i]!.elementId]
      const next = model.elements[report.criticalPath[i + 1]!.elementId]
      if (curr?.kind !== 'run_segment' || next?.kind !== 'run_fitting') continue
      const dx = curr.end.x - curr.start.x
      const dy = curr.end.y - curr.start.y
      const lenSq = dx * dx + dy * dy
      if (lenSq < 1) continue
      const tapT = ((next.position.x - curr.start.x) * dx + (next.position.y - curr.start.y) * dy) / lenSq
      if (tapT <= 0.03 || tapT >= 0.97) continue
      let upstreamAtStart = true
      if (i > 0) {
        const prev = model.elements[report.criticalPath[i - 1]!.elementId]
        const prevPt =
          prev?.kind === 'run_fitting'
            ? prev.position
            : prev?.kind === 'run_segment'
              ? { x: (prev.start.x + prev.end.x) * 0.5, y: (prev.start.y + prev.end.y) * 0.5 }
              : null
        if (prevPt) {
          const dStart = Math.hypot(prevPt.x - curr.start.x, prevPt.y - curr.start.y)
          const dEnd = Math.hypot(prevPt.x - curr.end.x, prevPt.y - curr.end.y)
          upstreamAtStart = dStart <= dEnd
        }
      }
      criticalSplitBySegId.set(curr.id, { upstreamAtStart, tapFraction: tapT })
    }
  }

  const cells: ScalarHeatmapCell[] = []
  const visibleSystemIds = new Set<ElementId>()
  let criticalSegmentCount = 0

  for (const seg of segments) {
    visibleSystemIds.add(seg.systemId)
    const report = reportBySystemId.get(seg.systemId)
    const isCritical = criticalIdsBySystem.get(seg.systemId)?.has(seg.id) ?? false
    if (isCritical) criticalSegmentCount += 1

    // Skip zero-flow / unreported combustion vents (e.g. WH-2 intake/flue) when other active ducts exist
    if (report && (!report.calculable || !report.elements[seg.id])) continue

    const levelElev = levelElevById.get(seg.levelId) ?? 0
    const strip = segmentToStrip(seg, levelElev)
    const trimmed = trimmedSegmentEndpoints(model, seg)
    const split = isCritical ? criticalSplitBySegId.get(seg.id) : undefined
    if (trimmed && split) {
      const ux = (seg.end.x - seg.start.x) / trimmed.totalLenMm
      const uy = (seg.end.y - seg.start.y) / trimmed.totalLenMm
      const clampedTap = Math.max(trimmed.startDistMm, Math.min(trimmed.endDistMm, split.tapFraction * trimmed.totalLenMm))
      const tapX = seg.start.x + ux * clampedTap
      const tapY = seg.start.y + uy * clampedTap
      const parts: readonly { ax: number; ay: number; bx: number; by: number; crit: boolean }[] = [
        { ax: trimmed.ax, ay: trimmed.ay, bx: tapX, by: tapY, crit: split.upstreamAtStart },
        { ax: tapX, ay: tapY, bx: trimmed.bx, by: trimmed.by, crit: !split.upstreamAtStart },
      ]
      for (const p of parts) {
        const subLen = Math.hypot(p.bx - p.ax, p.by - p.ay)
        if (subLen < 2) continue
        cells.push({
          xMm: round1((p.ax + p.bx) * 0.5),
          yMm: round1((p.ay + p.by) * 0.5),
          zMm: strip.zMm,
          ...(seg.levelId ? { levelId: seg.levelId } : {}),
          widthMm: round1(subLen),
          depthMm: Math.max(DUCT_MIN_DEPTH_MM, round1(strip.depthMm * 0.86)),
          rotationDeg: strip.rotationDeg,
          value: p.crit ? NON_CRITICAL_VALUE : CRITICAL_PATH_VALUE,
          fail: p.crit,
        })
      }
    } else if (trimmed) {
      const len = Math.hypot(trimmed.bx - trimmed.ax, trimmed.by - trimmed.ay)
      cells.push({
        xMm: round1((trimmed.ax + trimmed.bx) * 0.5),
        yMm: round1((trimmed.ay + trimmed.by) * 0.5),
        zMm: strip.zMm,
        ...(seg.levelId ? { levelId: seg.levelId } : {}),
        widthMm: round1(len),
        depthMm: Math.max(DUCT_MIN_DEPTH_MM, round1(strip.depthMm * 0.86)),
        rotationDeg: strip.rotationDeg,
        value: isCritical ? NON_CRITICAL_VALUE : CRITICAL_PATH_VALUE,
        fail: isCritical,
      })
    }
  }

  for (const f of fittings) {
    const report = reportBySystemId.get(f.systemId)
    if (!report || !report.calculable || !report.elements[f.id]) continue
    const isCritical = criticalIdsBySystem.get(f.systemId)?.has(f.id) ?? false
    const levelElev = levelElevById.get(f.levelId) ?? 0
    const zMm = round1(levelElev + f.position.z + DUCT_TOP_LIFT_MM + 120)
    for (const poly of fittingPlanPolygons(model, f, 0.86)) {
      cells.push({
        xMm: round1(f.position.x),
        yMm: round1(f.position.y),
        zMm,
        ...(f.levelId ? { levelId: f.levelId } : {}),
        widthMm: DUCT_MIN_DEPTH_MM,
        depthMm: DUCT_MIN_DEPTH_MM,
        polygon: poly,
        value: isCritical ? NON_CRITICAL_VALUE : CRITICAL_PATH_VALUE,
        fail: isCritical,
      })
    }
  }

  if (cells.length === 0) {
    for (const seg of segments) {
      const strip = segmentToStrip(seg, levelElevById.get(seg.levelId) ?? 0)
      cells.push({
        xMm: strip.xMm,
        yMm: strip.yMm,
        zMm: strip.zMm,
        ...(seg.levelId ? { levelId: seg.levelId } : {}),
        widthMm: strip.widthMm,
        depthMm: strip.depthMm,
        rotationDeg: strip.rotationDeg,
        value: CRITICAL_PATH_VALUE,
        fail: false,
      })
    }
  }

  const calculableReports: SystemPressureReport[] = []
  for (const sysId of visibleSystemIds) {
    const r = reportBySystemId.get(sysId)
    if (r && r.calculable && r.requiredEspPa > 0) calculableReports.push(r)
  }
  calculableReports.sort(
    (a, b) => b.requiredEspPa - a.requiredEspPa || (a.systemName < b.systemName ? -1 : 1),
  )

  const governing = calculableReports[0] ?? null
  const governingEspInWc = governing ? round3(governing.requiredEspInWc) : 0
  const criticalTerminal =
    governing?.ends[0]?.label ??
    governing?.criticalPath[governing.criticalPath.length - 1]?.label ??
    '—'

  const legend: HvacHeatmapLegend = {
    title: 'Duct Critical Path',
    unit: 'in. w.g.',
    min: 0,
    max: governingEspInWc,
    note: 'Highlighted runs lie on each duct system’s governing static-pressure critical path',
  }

  const overlay: ScalarHeatmapOverlay = {
    cells,
    minValue: 0,
    maxValue: CRITICAL_PATH_VALUE,
    threshold: CRITICAL_PATH_THRESHOLD,
    palette: 'pass_fail',
    opacity: 0.92,
    legend: {
      title: 'Duct Critical Path',
      unit: 'in. w.g.',
      note: governing
        ? `Governing: ${governing.rootLabel || governing.systemName} ${governing.systemName} (${governingEspInWc.toFixed(2)} in. w.g.)`
        : 'Static-pressure critical path',
      swatches: [
        { color: criticalPathColor(NON_CRITICAL_VALUE, true), label: 'Critical Path (Governing ESP)' },
        { color: criticalPathColor(CRITICAL_PATH_VALUE, false), label: 'Non-Critical Branch / Trunk' },
      ],
    },
  }

  const perSystemText = calculableReports
    .map((r) => `${r.rootLabel || r.systemName} ${r.systemName} ${r.requiredEspInWc.toFixed(2)} in. w.g.`)
    .join(', ')

  const summary = governing
    ? `Duct critical path: Required ESP ${governing.requiredEspInWc.toFixed(2)} in. w.g. ` +
      `(${governing.rootLabel || governing.systemName} · ${governing.systemName} → ${criticalTerminal}) · ` +
      `${criticalSegmentCount}/${segments.length} segments on critical path` +
      `${calculableReports.length > 1 ? ` [${perSystemText}]` : ''}.`
    : `Duct critical path: no calculable duct pressure paths${levelId ? ' on this level' : ''} (${segments.length} segments).`

  return {
    overlay,
    summary,
    legend,
    stats: {
      segmentCount: segments.length,
      cellCount: cells.length,
      criticalSegmentCount,
      systemCount: visibleSystemIds.size,
      calculableSystemCount: calculableReports.length,
      governingEspInWc,
      governingSystem: governing?.systemName ?? '',
      governingUnit: governing?.rootLabel ?? '',
      criticalTerminal,
    },
  }
}

// ------------------------------------------------------------------ Public entry point

/**
 * Build a 3D `ScalarHeatmapOverlay` for HVAC spaces or ductwork in `model`.
 *
 * - `'off'`: clears the overlay (`overlay: null`).
 * - `'cooling_density'` / `'heating_density'`: space floor thermal load density (`Btu/h·ft²`).
 * - `'pressurization'`: space/zone air pressurization balance (`CFM/ft²`, target conflicts flagged).
 * - `'duct_velocity'`: oriented strips along duct runs colored by air velocity (`FPM`, `> 1,200 FPM` flagged).
 * - `'duct_critical_path'`: highlights governing static-pressure critical-path duct runs & reports Required ESP.
 */
export function buildHvacHeatmap(
  model: ModelState,
  mode: HvacHeatmapMode,
  levelId: ElementId | null = null,
): HvacHeatmapResult {
  switch (mode) {
    case 'off':
      return {
        overlay: null,
        summary: '3D HVAC overlay off.',
        legend: null,
        stats: {},
      }
    case 'cooling_density':
      return buildLoadDensityHeatmap(model, 'cooling', levelId)
    case 'heating_density':
      return buildLoadDensityHeatmap(model, 'heating', levelId)
    case 'pressurization':
      return buildPressurizationHeatmap(model, levelId)
    case 'duct_velocity':
      return buildDuctVelocityHeatmap(model, levelId)
    case 'duct_critical_path':
      return buildDuctCriticalPathHeatmap(model, levelId)
  }
}
