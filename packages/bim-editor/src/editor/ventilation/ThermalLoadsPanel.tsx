'use client'
// SPDX-License-Identifier: Apache-2.0

import { lazy, Suspense, useCallback, useMemo, useState, type KeyboardEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  CircleAlert,
  Download,
  Play,
  Save,
  TableProperties,
  Thermometer,
  Wind,
  X,
} from 'lucide-react'
import { convert, measureIn } from '@permitzip/bim-units'
import {
  bagChannel,
  bagMeasure,
  elementsOfKind,
  spacesOfZone,
  zonesServedBy,
  extractModelAnalyticalBoundaries,
  loadAnchorOf,
  resolveBlockTableScheduleView,
  siteBarometricPressurePa,
  siteElevationMm,
  siteOf,
  spaceBasis,
  type Command,
  type ElementId,
  type ModelState,
  type QuantityBag,
  type ReflexVertex,
  type SiteDesignCondition,
  type Space,
  type SpaceAnalyticalBoundaries,
} from '@permitzip/bim-kernel'
import {
  THERMAL_LOAD_CHANNELS,
  coilProcess,
  enthalpyBtuPerLbFromSI,
  evaluateMultiZoneSystemFromModel,
  mixAir,
  psychrometricState,
  type MultiZoneVentilationResult,
  type PsychrometricState,
} from '@permitzip/bim-pack-mechanical'
import {
  extractThermalEnvelopeAndAssumptions,
  outOfDateAirflowMessage,
  roomSupplyAirflow,
  savedAirflowIsOutOfDate,
  thermalLoadBag,
  isCalculatedRoomLoad,
  thermalLoadTargets,
  THERMAL_WRITEBACK_CHANNELS,
  type ThermalAirflowBasis,
} from '@permitzip/bim-pack-thermal'
import { Alert, AlertDescription, AlertTitle } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/card'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../../ui/empty'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Separator } from '../../ui/separator'
import { Skeleton } from '../../ui/skeleton'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '../../ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/tabs'
import { SiteOrientationControl } from '../site/SiteOrientationControl'
import { ventilationEngine } from './pack'

const LazyScenarioComparePanel = lazy(() =>
  import('./ScenarioComparePanel').then((m) => ({ default: m.ScenarioComparePanel })),
)
const LazyPerformanceLibraryPanel = lazy(() =>
  import('./PerformanceLibraryPanel').then((m) => ({ default: m.PerformanceLibraryPanel })),
)

export interface ThermalLoadsPanelProps {
  /** Null while the model is loading. */
  readonly model: ModelState | null
  readonly error?: string | null
  readonly canEdit: boolean
  readonly blockedReason?: string | null
  /** The level the open plan shows; null or undefined lists the whole model. */
  readonly levelId?: ElementId | null
  readonly levelName?: string | null
  readonly projectId?: string | null
  /** Dispatches an undoable model command (`set_site_location`, `create_load`, `edit_load_point`). */
  readonly onCommand?: (command: Command, label: string) => Promise<string | null | void> | string | null | void
  /** Selects a space, wall, opening, or HVAC unit in the model. */
  readonly onSelectElement?: (id: ElementId) => void
  /** Alias matching `RailSectionProps.onSelectSpace` when hosted directly in the left rail. */
  readonly onSelectSpace?: (spaceId: ElementId) => void
  /** Opens the Spaces panel (empty-state next step). */
  readonly onOpenSpaces?: () => void
  /** Opens a schedule or model view directly in the center pane (e.g. Space Thermal Loads / Building Envelope spreadsheet). */
  readonly onOpenView?: (viewId: string) => void
  readonly onClose: () => void
  /**
   * Optional external solver hook (e.g. EnergyPlus WASM / HTTP runner in #306).
   * Invoked by "Run Design-Day Loads" when supplied.
   */
  readonly onRunSolver?: (model: ModelState) => Promise<void> | void
}

/** Starter ASHRAE design-day conditions offered when a site has none configured yet. */
export const DEFAULT_THERMAL_DESIGN_CONDITIONS: readonly SiteDesignCondition[] = [
  {
    id: 'summer-0.4-db',
    label: 'Summer 0.4% Cooling (RTU DB)',
    season: 'summer',
    basis: 'cooling_dry_bulb',
    dryBulbC: 35.0,
    wetBulbC: 24.4,
    dailyRangeC: 11.1,
    month: 7,
    day: 21,
  },
  {
    id: 'summer-0.4-enthalpy',
    label: 'Summer 0.4% Peak Enthalpy (DOAS)',
    season: 'summer',
    basis: 'peak_enthalpy',
    dryBulbC: 31.7,
    enthalpyKJPerKg: 82.0,
    dailyRangeC: 9.4,
    month: 7,
    day: 21,
  },
  {
    id: 'winter-99.6',
    label: 'Winter 99.6% Heating',
    season: 'winter',
    basis: 'heating_dry_bulb',
    dryBulbC: -10.0,
    month: 1,
    day: 21,
  },
]

const FALLBACK_SUMMER_CONDITION: SiteDesignCondition = DEFAULT_THERMAL_DESIGN_CONDITIONS[0]!
const FALLBACK_WINTER_CONDITION: SiteDesignCondition = DEFAULT_THERMAL_DESIGN_CONDITIONS[2]!

/** Baseline ASHRAE 90.1 / Fundamentals fallback assumptions for deterministic design-day preview. */
const DEFAULT_EXTERIOR_WALL_U_SI = 0.45 // W/(m²·K) (~R-13)
const DEFAULT_ROOF_U_SI = 0.25 // W/(m²·K) (~R-23)
const DEFAULT_EXTERIOR_FLOOR_U_SI = 0.35 // W/(m²·K)
const DEFAULT_GROUND_FLOOR_U_SI = 0.2 // W/(m²·K) effective
const DEFAULT_WINDOW_U_SI = 2.27 // W/(m²·K) (~U-0.40 IP)
const DEFAULT_WINDOW_SHGC = 0.38
const DEFAULT_DOOR_U_SI = 2.8 // W/(m²·K)
const DEFAULT_INTERNAL_SENSIBLE_W_PER_M2 = 21.5 // ~2.0 W/ft² (lighting + receptacles)
const DEFAULT_OCCUPANT_SENSIBLE_W = 73 // ~250 Btu/h per person
const DEFAULT_OCCUPANT_LATENT_W = 59 // ~200 Btu/h per person
const DEFAULT_AREA_PER_OCCUPANT_M2 = 18.6 // ~200 ft²/person fallback
const DEFAULT_OA_M3_PER_S_PER_PERSON = 0.00236 // ~5 cfm/person
const DEFAULT_OA_M3_PER_S_PER_M2 = 0.000305 // ~0.06 cfm/ft²
const GRAINS_PER_LB = 7000
const LB_PER_HR_PER_KG_PER_S = 7936.6414387

export interface ThermalConditionPsychrometrics {
  readonly condition: SiteDesignCondition
  readonly state: PsychrometricState
  readonly dryBulbF: number
  readonly wetBulbF: number
  readonly dewPointF: number
  readonly humidityRatioGrPerLb: number
  readonly enthalpyBtuPerLb: number
  readonly relativeHumidityPct: number
}

export interface NonConvexSpaceFinding {
  readonly spaceId: ElementId
  readonly label: string
  readonly reflexCount: number
  readonly maxReflexAngleDeg: number
  readonly reflexVertices: readonly ReflexVertex[]
}

export interface UnclosedSpaceFinding {
  readonly spaceId: ElementId
  readonly label: string
  readonly reason: 'no_outline' | 'open_boundary' | 'not_watertight'
}

export interface AmbiguousHeightFinding {
  readonly spaceId: ElementId
  readonly label: string
  readonly fallbackHeightMm: number
  readonly fallbackHeightFt: number
}

export interface LegacyThermalFinding {
  readonly elementId: ElementId
  readonly surfaceCategory: string
  readonly field: 'uValue' | 'rValue' | 'shgc'
  readonly originalText: string
}

export interface OpeningGeometryFinding {
  readonly elementId: ElementId
  readonly hostSurfaceId: string
  readonly withinHostBounds: boolean
  readonly overlapsSiblingIds: readonly ElementId[]
}

export interface EnvelopeAuditSummary {
  readonly spaceCount: number
  readonly watertightCount: number
  readonly floorAreaM2: number
  readonly floorAreaFt2: number
  readonly exteriorWallGrossAreaM2: number
  readonly exteriorWallGrossAreaFt2: number
  readonly windowAreaM2: number
  readonly windowAreaFt2: number
  readonly wwrPct: number
  readonly nonConvexSpaces: readonly NonConvexSpaceFinding[]
  readonly unclosedSpaces: readonly UnclosedSpaceFinding[]
  readonly ambiguousHeightSpaces: readonly AmbiguousHeightFinding[]
  readonly legacyThermalValues: readonly LegacyThermalFinding[]
  readonly openingGeometryIssues: readonly OpeningGeometryFinding[]
  readonly totalIssueCount: number
  readonly ready: boolean
}

export interface SpaceThermalLoads {
  readonly coolingSensibleBtuh: number
  readonly coolingLatentBtuh: number
  readonly coolingTotalBtuh: number
  readonly coolingTons: number
  readonly heatingTotalBtuh: number
  /** The room's airflow, from its own load without outdoor air. */
  readonly supplyCfm: number
  /** How the airflow was sized. Absent when EnergyPlus sized it or a saved record does not say. */
  readonly airflowBasis?: ThermalAirflowBasis
  /** Set when EnergyPlus solved this room, so the saved record names it. */
  readonly engine?: 'energyplus_native'
}

export interface SpaceThermalLoadRow {
  readonly spaceId: ElementId
  readonly label: string
  readonly floorAreaFt2: number
  readonly occupants: number
  readonly existingLoadPointId: ElementId | null
  readonly persisted: SpaceThermalLoads | null
  /** The saved airflow could count the outdoor air's load: shown as out of date and never used in a check. */
  readonly persistedAirflowOutOfDate: boolean
  readonly preview: SpaceThermalLoads
}

export interface ThermalLoadsTotals {
  readonly coolingSensibleBtuh: number
  readonly coolingLatentBtuh: number
  readonly coolingTotalBtuh: number
  readonly coolingTons: number
  readonly heatingTotalBtuh: number
  readonly supplyCfm: number
  readonly floorAreaFt2: number
  readonly ft2PerTon: number | null
}

export interface CoilCheckSummary {
  readonly sensibleHeatRatio: number
  readonly sensibleFactorIp: number
  readonly totalFactorIp: number
  readonly condensateLbPerHr: number
  readonly mixedDryBulbF: number
  readonly mixedWetBulbF: number
}

export interface MultiZoneSystemSummary {
  readonly unitId: ElementId
  readonly result: MultiZoneVentilationResult
}

export interface ThermalPanelSnapshot {
  readonly site: {
    readonly label: string | null
    readonly climateZone: string | null
    readonly stationLabel: string | null
    readonly hasLocation: boolean
    readonly hasDesignConditions: boolean
    readonly elevationMm: number
    readonly elevationFt: number
    readonly elevationM: number
    readonly barometricPressurePa: number
    readonly barometricPressureKPa: number
    readonly barometricPressurePsia: number
    readonly designConditions: readonly SiteDesignCondition[]
    readonly selectedConditionId: string | null
    readonly selectedPsychrometrics: ThermalConditionPsychrometrics | null
  }
  readonly envelope: EnvelopeAuditSummary
  readonly spaces: readonly SpaceThermalLoadRow[]
  readonly persistedLoadPointCount: number
  readonly persistedTotals: ThermalLoadsTotals
  readonly previewTotals: ThermalLoadsTotals
  readonly coilCheck: CoilCheckSummary | null
  readonly multiZoneSystems: readonly MultiZoneSystemSummary[]
}

const AIRFLOW_SET_BY: Readonly<Record<ThermalAirflowBasis['governedBy'], string>> = {
  cooling: 'Cooling',
  heating: 'Heating',
  ventilation: 'Outdoor air',
}

/** "55 °F supply air in cooling and 104 °F in heating": what the previewed airflows assume, or null when no row says. */
function supplyAirAssumptionText(rows: readonly SpaceThermalLoadRow[]): string | null {
  const bases = rows.flatMap((r) => (r.preview.airflowBasis ? [r.preview.airflowBasis] : []))
  if (bases.length === 0) return null
  const range = (temps: readonly number[]): string => {
    const f = temps.map((c) => Math.round(convert(c, 'degC', 'degF')))
    const low = Math.min(...f)
    const high = Math.max(...f)
    return low === high ? `${low} °F` : `${low} to ${high} °F`
  }
  return `${range(bases.map((b) => b.coolingSupplyTempC))} supply air in cooling and ${range(bases.map((b) => b.heatingSupplyTempC))} in heating`
}

const FMT_INT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const FMT_DEC1 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const FMT_DEC2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const FMT_RATIO = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 })

function formatSpaceLabel(spaceNumber: string, spaceName: string, fallbackId: string): string {
  const joined = [spaceNumber, spaceName].map((p) => p.trim()).filter((p) => p.length > 0).join(' ')
  return joined || fallbackId
}

function conditionBasisLabel(condition: SiteDesignCondition): string {
  switch (condition.basis) {
    case 'cooling_dry_bulb':
      return 'RTU Dry-Bulb'
    case 'peak_enthalpy':
      return 'DOAS Peak Enthalpy'
    case 'peak_dew_point':
      return 'Peak Dew-Point'
    case 'peak_wet_bulb':
      return 'Peak Wet-Bulb'
    case 'heating_dry_bulb':
      return 'Heating Dry-Bulb'
    default:
      return condition.season === 'winter' ? 'Winter' : 'Summer'
  }
}

function computeConditionPsychrometrics(
  condition: SiteDesignCondition,
  barometricPressurePa: number,
): ThermalConditionPsychrometrics {
  const candidates: Array<() => PsychrometricState> = []

  if (condition.basis === 'peak_enthalpy' && condition.enthalpyKJPerKg !== undefined) {
    candidates.push(() =>
      psychrometricState({
        dryBulbC: condition.dryBulbC,
        enthalpyKJPerKg: condition.enthalpyKJPerKg!,
        barometricPressurePa,
      }),
    )
  }
  if (condition.basis === 'peak_dew_point' && condition.dewPointC !== undefined) {
    candidates.push(() =>
      psychrometricState({
        dryBulbC: condition.dryBulbC,
        dewPointC: condition.dewPointC!,
        barometricPressurePa,
      }),
    )
  }
  if (condition.wetBulbC !== undefined) {
    candidates.push(() =>
      psychrometricState({
        dryBulbC: condition.dryBulbC,
        wetBulbC: condition.wetBulbC!,
        barometricPressurePa,
      }),
    )
  }
  if (condition.enthalpyKJPerKg !== undefined) {
    candidates.push(() =>
      psychrometricState({
        dryBulbC: condition.dryBulbC,
        enthalpyKJPerKg: condition.enthalpyKJPerKg!,
        barometricPressurePa,
      }),
    )
  }
  if (condition.dewPointC !== undefined) {
    candidates.push(() =>
      psychrometricState({
        dryBulbC: condition.dryBulbC,
        dewPointC: condition.dewPointC!,
        barometricPressurePa,
      }),
    )
  }
  if (condition.relativeHumidity !== undefined) {
    candidates.push(() =>
      psychrometricState({
        dryBulbC: condition.dryBulbC,
        relativeHumidity: Math.max(0.01, Math.min(1, condition.relativeHumidity!)),
        barometricPressurePa,
      }),
    )
  }
  candidates.push(() =>
    psychrometricState({
      dryBulbC: condition.dryBulbC,
      relativeHumidity: condition.season === 'winter' ? 0.5 : 0.45,
      barometricPressurePa,
    }),
  )

  let state: PsychrometricState | null = null
  for (const attempt of candidates) {
    try {
      state = attempt()
      break
    } catch {
      // Try next valid moisture specification if a user-authored pair is out of bounds.
    }
  }
  if (!state) {
    state = psychrometricState({
      dryBulbC: Math.max(-90, Math.min(70, condition.dryBulbC)),
      relativeHumidity: 0.5,
      barometricPressurePa,
    })
  }

  return {
    condition,
    state,
    dryBulbF: convert(state.dryBulbC, 'degC', 'degF'),
    wetBulbF: convert(state.wetBulbC, 'degC', 'degF'),
    dewPointF: convert(state.dewPointC, 'degC', 'degF'),
    humidityRatioGrPerLb: state.humidityRatioKgPerKg * GRAINS_PER_LB,
    enthalpyBtuPerLb: enthalpyBtuPerLbFromSI(state.dryBulbC, state.humidityRatioKgPerKg),
    relativeHumidityPct: state.relativeHumidity * 100,
  }
}

function peakSolarIrradianceWPerM2(azimuthDeg: number): number {
  const az = ((azimuthDeg % 360) + 360) % 360
  if (az < 45 || az >= 315) return 140 // North
  if (az >= 135 && az < 225) return 360 // South
  return 480 // East / West peak
}

function readPersistedSpaceLoads(
  elements: ModelState['elements'],
  spaceId: ElementId,
): {
  readonly existingLoadPointId: ElementId | null
  readonly persisted: SpaceThermalLoads | null
  readonly airflowOutOfDate: boolean
  readonly count: number
} {
  let coolingSensibleBtuh = 0
  let coolingLatentBtuh = 0
  let coolingTotalBtuh = 0
  let heatingTotalBtuh = 0
  let supplyCfm = 0
  let hasThermalData = false
  let airflowOutOfDate = false
  let existingLoadPointId: ElementId | null = null
  let count = 0

  for (const lp of elementsOfKind(elements, 'load_point')) {
    const anchor = loadAnchorOf(lp)
    if (anchor.kind !== 'space' || anchor.id !== spaceId) continue

    const sens =
      bagMeasure(lp.values, 'hvac.cooling_sensible', 'thermal_power') ??
      bagChannel(lp.values, THERMAL_LOAD_CHANNELS.coolingSensible)
    const lat =
      bagMeasure(lp.values, 'hvac.cooling_latent', 'thermal_power') ??
      bagChannel(lp.values, THERMAL_LOAD_CHANNELS.coolingLatent)
    const tot =
      bagMeasure(lp.values, 'hvac.cooling_total', 'thermal_power') ??
      bagChannel(lp.values, THERMAL_LOAD_CHANNELS.coolingTotal)
    const heat =
      bagMeasure(lp.values, 'hvac.heating_total', 'thermal_power') ??
      bagChannel(lp.values, THERMAL_LOAD_CHANNELS.heatingTotal)

    const lpSens = sens ? measureIn(sens, 'Btu/h') : 0
    const lpLat = lat ? measureIn(lat, 'Btu/h') : 0
    const lpTot = tot ? measureIn(tot, 'Btu/h') : lpSens + lpLat
    const lpHeat = heat ? measureIn(heat, 'Btu/h') : 0
    const airflow = bagChannel(lp.values, THERMAL_WRITEBACK_CHANNELS.supplyAirflow)
    const lpCfm = airflow ? measureIn(airflow, 'cfm') : lp.values.cfm ?? 0

    const carriesThermal = Boolean(sens || lat || tot || heat)
    if (!carriesThermal) continue

    hasThermalData = true
    count += 1
    coolingSensibleBtuh += lpSens
    coolingLatentBtuh += lpLat
    coolingTotalBtuh += lpTot
    heatingTotalBtuh += lpHeat
    supplyCfm += lpCfm
    if (lpCfm > 0 && savedAirflowIsOutOfDate(lp)) airflowOutOfDate = true

    if (!existingLoadPointId && isCalculatedRoomLoad(lp)) {
      existingLoadPointId = lp.id
    }
  }

  if (!hasThermalData) {
    return { existingLoadPointId: null, persisted: null, airflowOutOfDate: false, count: 0 }
  }

  return {
    existingLoadPointId,
    airflowOutOfDate,
    count,
    persisted: {
      coolingSensibleBtuh: Math.round(coolingSensibleBtuh),
      coolingLatentBtuh: Math.round(coolingLatentBtuh),
      coolingTotalBtuh: Math.round(coolingTotalBtuh),
      coolingTons: convert(coolingTotalBtuh, 'Btu/h', 'ton_r'),
      heatingTotalBtuh: Math.round(heatingTotalBtuh),
      supplyCfm: Math.round(supplyCfm),
    },
  }
}

function summarizeTotals(
  rows: readonly SpaceThermalLoadRow[],
  pick: (r: SpaceThermalLoadRow) => SpaceThermalLoads | null,
  totalFloorAreaFt2: number,
): ThermalLoadsTotals {
  let coolingSensibleBtuh = 0
  let coolingLatentBtuh = 0
  let coolingTotalBtuh = 0
  let heatingTotalBtuh = 0
  let supplyCfm = 0

  for (const row of rows) {
    const loads = pick(row)
    if (!loads) continue
    coolingSensibleBtuh += loads.coolingSensibleBtuh
    coolingLatentBtuh += loads.coolingLatentBtuh
    coolingTotalBtuh += loads.coolingTotalBtuh
    heatingTotalBtuh += loads.heatingTotalBtuh
    supplyCfm += loads.supplyCfm
  }

  const coolingTons = convert(coolingTotalBtuh, 'Btu/h', 'ton_r')
  const ft2PerTon = coolingTons > 1e-6 && totalFloorAreaFt2 > 0 ? totalFloorAreaFt2 / coolingTons : null

  return {
    coolingSensibleBtuh: Math.round(coolingSensibleBtuh),
    coolingLatentBtuh: Math.round(coolingLatentBtuh),
    coolingTotalBtuh: Math.round(coolingTotalBtuh),
    coolingTons,
    heatingTotalBtuh: Math.round(heatingTotalBtuh),
    supplyCfm: Math.round(supplyCfm),
    floorAreaFt2: totalFloorAreaFt2,
    ft2PerTon,
  }
}

function computeSpaceDesignDayLoads(
  model: ModelState,
  sp: SpaceAnalyticalBoundaries,
  spaceEl: Space | undefined,
  outdoorCooling: PsychrometricState,
  outdoorHeating: PsychrometricState,
  indoorCooling: PsychrometricState,
  indoorHeating: PsychrometricState,
  ventEngine: ReturnType<typeof ventilationEngine>,
): { readonly loads: SpaceThermalLoads; readonly occupants: number; readonly oaM3PerS: number } {
  const deltaTCoolK = Math.max(0, outdoorCooling.dryBulbC - indoorCooling.dryBulbC)
  const deltaTHeatK = Math.max(0, indoorHeating.dryBulbC - outdoorHeating.dryBulbC)

  let envCoolSensibleW = 0
  let envHeatW = 0

  for (const surf of sp.surfaces) {
    const uFromSurface =
      surf.assemblyThermal?.uValueWPerM2K ??
      surf.uValue?.parsedNumericSi ??
      (surf.rValue?.parsedNumericSi && surf.rValue.parsedNumericSi > 0 ? 1 / surf.rValue.parsedNumericSi : undefined)

    if (surf.category === 'exterior_wall') {
      const u = uFromSurface ?? DEFAULT_EXTERIOR_WALL_U_SI
      envCoolSensibleW += u * surf.netAreaM2 * (deltaTCoolK + 4)
      envHeatW += u * surf.netAreaM2 * deltaTHeatK
    } else if (surf.category === 'roof') {
      const u = uFromSurface ?? DEFAULT_ROOF_U_SI
      envCoolSensibleW += u * surf.netAreaM2 * (deltaTCoolK + 10)
      envHeatW += u * surf.netAreaM2 * deltaTHeatK
    } else if (surf.category === 'floor_exterior') {
      const u = uFromSurface ?? DEFAULT_EXTERIOR_FLOOR_U_SI
      envCoolSensibleW += u * surf.netAreaM2 * deltaTCoolK
      envHeatW += u * surf.netAreaM2 * deltaTHeatK
    } else if (surf.category === 'floor_ground') {
      const u = uFromSurface ?? DEFAULT_GROUND_FLOOR_U_SI
      envHeatW += u * surf.netAreaM2 * deltaTHeatK * 0.5
    }

    for (const sub of surf.subSurfaces) {
      if (sub.role !== 'fill') continue
      if (sub.openingType === 'door') {
        const uDoor = sub.uValue.parsedNumericSi ?? DEFAULT_DOOR_U_SI
        envCoolSensibleW += uDoor * sub.grossAreaM2 * deltaTCoolK
        envHeatW += uDoor * sub.grossAreaM2 * deltaTHeatK
      } else {
        const uWin = sub.uValue.parsedNumericSi ?? DEFAULT_WINDOW_U_SI
        const shgc = sub.shgc.parsedNumericSi ?? DEFAULT_WINDOW_SHGC
        const solarWPerM2 = peakSolarIrradianceWPerM2(surf.azimuthDeg)
        envCoolSensibleW += uWin * sub.grossAreaM2 * deltaTCoolK + sub.grossAreaM2 * shgc * solarWPerM2
        envHeatW += uWin * sub.grossAreaM2 * deltaTHeatK
      }
    }
  }

  const basis = spaceEl ? spaceBasis(model.elements, spaceEl) : null
  const occupants =
    basis?.occupants !== null && basis?.occupants !== undefined && basis.occupants > 0
      ? basis.occupants
      : Math.max(1, Math.round(sp.floorAreaM2 / DEFAULT_AREA_PER_OCCUPANT_M2))

  const internalSensibleW = sp.floorAreaM2 * DEFAULT_INTERNAL_SENSIBLE_W_PER_M2 + occupants * DEFAULT_OCCUPANT_SENSIBLE_W
  const internalLatentW = occupants * DEFAULT_OCCUPANT_LATENT_W

  let oaM3PerS = occupants * DEFAULT_OA_M3_PER_S_PER_PERSON + sp.floorAreaM2 * DEFAULT_OA_M3_PER_S_PER_M2
  try {
    const sv = ventEngine.space(model.elements, sp.spaceId)
    const voz = sv?.standards[sv.governing.standard]?.voz
    const vozVal = voz !== null && voz !== undefined ? Number(voz) : Number.NaN
    if (Number.isFinite(vozVal) && vozVal > 0) {
      oaM3PerS = vozVal
    }
  } catch {
    // Fall back to baseline ASHRAE 62.1 outdoor air rate when ventilation reader cannot resolve the space.
  }

  let oaCoolSensibleW = 0
  let oaCoolLatentW = 0
  let oaHeatSensibleW = 0
  if (oaM3PerS > 0) {
    const oaCool = coilProcess(outdoorCooling, indoorCooling, oaM3PerS)
    oaCoolSensibleW = Math.max(0, -oaCool.sensibleWatts)
    oaCoolLatentW = Math.max(0, -oaCool.latentWatts)

    const oaHeat = coilProcess(outdoorHeating, indoorHeating, oaM3PerS)
    oaHeatSensibleW = Math.max(0, oaHeat.sensibleWatts)
  }

  const roomCoolingSensibleW = envCoolSensibleW + internalSensibleW
  // The outdoor air is cooled and heated at the coil, so it adds to the coil's load and never to the room's airflow.
  const airflow = roomSupplyAirflow({
    roomCoolingSensibleW,
    roomHeatingW: envHeatW,
    outdoorAirM3PerS: oaM3PerS,
    airDensityKgPerM3: 1 / indoorCooling.specificVolumeM3PerKg,
    roomCoolingTempC: indoorCooling.dryBulbC,
    roomHeatingTempC: indoorHeating.dryBulbC,
  })
  const coolingSensibleW = envCoolSensibleW + internalSensibleW + oaCoolSensibleW
  const coolingLatentW = internalLatentW + oaCoolLatentW
  const heatingTotalW = envHeatW + oaHeatSensibleW

  const coolingSensibleBtuh = Math.round(convert(coolingSensibleW, 'W', 'Btu/h'))
  const coolingLatentBtuh = Math.round(convert(coolingLatentW, 'W', 'Btu/h'))
  const coolingTotalBtuh = coolingSensibleBtuh + coolingLatentBtuh
  const heatingTotalBtuh = Math.round(convert(heatingTotalW, 'W', 'Btu/h'))
  const supplyCfm = Math.round(convert(airflow.m3PerS, 'm3/s', 'cfm'))

  return {
    occupants,
    oaM3PerS,
    loads: {
      coolingSensibleBtuh,
      coolingLatentBtuh,
      coolingTotalBtuh,
      coolingTons: convert(coolingTotalBtuh, 'Btu/h', 'ton_r'),
      heatingTotalBtuh,
      supplyCfm,
      airflowBasis: airflow.basis,
    },
  }
}

/**
 * Pure, deterministic snapshot backing `ThermalLoadsPanel`: computes site
 * psychrometrics, `#304` 3D envelope & convexity readiness, persisted +
 * preview design-day HVAC loads, coil check, and ASHRAE 62.1 multi-zone Ev.
 */
export function computeThermalPanelSnapshot(
  model: ModelState,
  selectedConditionId?: string,
  levelId?: ElementId | null,
): ThermalPanelSnapshot {
  const site = siteOf(model)
  const elevationMm = siteElevationMm(site)
  const elevationM = elevationMm / 1000
  const elevationFt = convert(elevationMm, 'mm', 'ft')
  const barometricPressurePa = siteBarometricPressurePa(site)
  const barometricPressureKPa = convert(barometricPressurePa, 'Pa', 'kPa')
  const barometricPressurePsia = convert(barometricPressurePa, 'Pa', 'psi')

  const designConditions = site.designConditions ?? []
  const selectedCondition =
    (selectedConditionId ? designConditions.find((c) => c.id === selectedConditionId) : undefined) ??
    designConditions.find((c) => c.season === 'summer') ??
    designConditions[0] ??
    null

  const selectedPsychrometrics = selectedCondition
    ? computeConditionPsychrometrics(selectedCondition, barometricPressurePa)
    : null

  const activeSummerCondition =
    (selectedCondition && selectedCondition.season !== 'winter' ? selectedCondition : undefined) ??
    designConditions.find((c) => c.season !== 'winter') ??
    FALLBACK_SUMMER_CONDITION
  const activeWinterCondition =
    (selectedCondition && selectedCondition.season === 'winter' ? selectedCondition : undefined) ??
    designConditions.find((c) => c.season === 'winter') ??
    FALLBACK_WINTER_CONDITION

  const outdoorCooling = computeConditionPsychrometrics(activeSummerCondition, barometricPressurePa).state
  const outdoorHeating = computeConditionPsychrometrics(activeWinterCondition, barometricPressurePa).state
  const indoorCooling = psychrometricState({
    dryBulbC: convert(75, 'degF', 'degC'),
    relativeHumidity: 0.5,
    barometricPressurePa,
  })
  const indoorHeating = psychrometricState({
    dryBulbC: convert(70, 'degF', 'degC'),
    relativeHumidity: 0.3,
    barometricPressurePa,
  })
  const supplyCooling = psychrometricState({
    dryBulbC: convert(55, 'degF', 'degC'),
    relativeHumidity: 0.9,
    barometricPressurePa,
  })

  // --- #304 Envelope & convexity audit
  const extracted = extractModelAnalyticalBoundaries(model)
  const scopedExtractedSpaces = levelId
    ? extracted.spaces.filter((sp) => sp.levelId === levelId)
    : extracted.spaces

  const nonConvexSpaces: NonConvexSpaceFinding[] = []
  const unclosedSpaces: UnclosedSpaceFinding[] = []
  const ambiguousHeightSpaces: AmbiguousHeightFinding[] = []
  const legacyThermalValues: LegacyThermalFinding[] = []
  const openingGeometryIssues: OpeningGeometryFinding[] = []
  const seenUnclosed = new Set<string>()
  const seenLegacy = new Set<string>()
  const seenOpening = new Set<string>()

  let floorAreaM2 = 0
  let exteriorWallGrossAreaM2 = 0
  let windowAreaM2 = 0
  let watertightCount = 0

  for (const sp of scopedExtractedSpaces) {
    floorAreaM2 += sp.floorAreaM2
    exteriorWallGrossAreaM2 += sp.exteriorWallGrossAreaM2
    windowAreaM2 += sp.windowAreaM2
    if (sp.watertight) {
      watertightCount += 1
    } else {
      seenUnclosed.add(sp.spaceId)
      unclosedSpaces.push({
        spaceId: sp.spaceId,
        label: formatSpaceLabel(sp.spaceNumber, sp.spaceName, sp.spaceId),
        reason: 'not_watertight',
      })
    }

    if (!sp.isConvex && sp.reflexVertices.length > 0) {
      const maxReflexAngleDeg = sp.reflexVertices.reduce((m, v) => Math.max(m, v.interiorAngleDeg), 0)
      nonConvexSpaces.push({
        spaceId: sp.spaceId,
        label: formatSpaceLabel(sp.spaceNumber, sp.spaceName, sp.spaceId),
        reflexCount: sp.reflexVertices.length,
        maxReflexAngleDeg,
        reflexVertices: sp.reflexVertices,
      })
    }

    if (sp.verticalBounds.isAmbiguousDefault) {
      ambiguousHeightSpaces.push({
        spaceId: sp.spaceId,
        label: formatSpaceLabel(sp.spaceNumber, sp.spaceName, sp.spaceId),
        fallbackHeightMm: sp.verticalBounds.heightMm,
        fallbackHeightFt: convert(sp.verticalBounds.heightMm, 'mm', 'ft'),
      })
    }

    for (const surf of sp.surfaces) {
      if (surf.sourceElementId) {
        for (const [field, tv] of [
          ['uValue', surf.uValue],
          ['rValue', surf.rValue],
        ] as const) {
          if (tv?.needsUpgrade) {
            const key = `${surf.sourceElementId}:${field}`
            if (!seenLegacy.has(key)) {
              seenLegacy.add(key)
              legacyThermalValues.push({
                elementId: surf.sourceElementId,
                surfaceCategory: surf.category,
                field,
                originalText: tv.originalText ?? '',
              })
            }
          }
        }
      }
      for (const sub of surf.subSurfaces) {
        for (const [field, tv] of [
          ['uValue', sub.uValue],
          ['shgc', sub.shgc],
        ] as const) {
          if (tv.needsUpgrade) {
            const key = `${sub.elementId}:${field}`
            if (!seenLegacy.has(key)) {
              seenLegacy.add(key)
              legacyThermalValues.push({
                elementId: sub.elementId,
                surfaceCategory: sub.openingType,
                field,
                originalText: tv.originalText ?? '',
              })
            }
          }
        }
        if ((!sub.withinHostBounds || sub.overlapsSiblingIds.length > 0) && !seenOpening.has(sub.elementId)) {
          seenOpening.add(sub.elementId)
          openingGeometryIssues.push({
            elementId: sub.elementId,
            hostSurfaceId: sub.hostSurfaceId,
            withinHostBounds: sub.withinHostBounds,
            overlapsSiblingIds: sub.overlapsSiblingIds,
          })
        }
      }
    }
  }

  for (const sp of elementsOfKind(model.elements, 'space')) {
    if (levelId && sp.levelId !== levelId) continue
    if (seenUnclosed.has(sp.id)) continue
    if (sp.bounds.kind === 'none') {
      seenUnclosed.add(sp.id)
      unclosedSpaces.push({
        spaceId: sp.id,
        label: formatSpaceLabel(sp.number, sp.name, sp.id),
        reason: 'no_outline',
      })
    } else if (sp.bounds.kind === 'bounded' && sp.bounds.open) {
      seenUnclosed.add(sp.id)
      unclosedSpaces.push({
        spaceId: sp.id,
        label: formatSpaceLabel(sp.number, sp.name, sp.id),
        reason: 'open_boundary',
      })
    }
  }

  const totalIssueCount =
    nonConvexSpaces.length +
    unclosedSpaces.length +
    ambiguousHeightSpaces.length +
    legacyThermalValues.length +
    openingGeometryIssues.length

  const floorAreaFt2 = convert(floorAreaM2, 'm2', 'ft2')
  const exteriorWallGrossAreaFt2 = convert(exteriorWallGrossAreaM2, 'm2', 'ft2')
  const windowAreaFt2 = convert(windowAreaM2, 'm2', 'ft2')
  const wwrPct = exteriorWallGrossAreaM2 > 1e-9 ? (windowAreaM2 / exteriorWallGrossAreaM2) * 100 : 0

  const envelope: EnvelopeAuditSummary = {
    spaceCount: scopedExtractedSpaces.length,
    watertightCount,
    floorAreaM2,
    floorAreaFt2,
    exteriorWallGrossAreaM2,
    exteriorWallGrossAreaFt2,
    windowAreaM2,
    windowAreaFt2,
    wwrPct,
    nonConvexSpaces,
    unclosedSpaces,
    ambiguousHeightSpaces,
    legacyThermalValues,
    openingGeometryIssues,
    totalIssueCount,
    ready: scopedExtractedSpaces.length > 0 && totalIssueCount === 0,
  }

  // --- Per-space persisted + design-day preview loads
  const ventEngine = ventilationEngine()
  let persistedLoadPointCount = 0
  let totalOaM3PerS = 0
  const spaceRows: SpaceThermalLoadRow[] = []

  for (const sp of scopedExtractedSpaces) {
    const rawSpace = model.elements[sp.spaceId]
    const spaceEl = rawSpace?.kind === 'space' ? rawSpace : undefined
    const persistedRead = readPersistedSpaceLoads(model.elements, sp.spaceId)
    persistedLoadPointCount += persistedRead.count
    const computed = computeSpaceDesignDayLoads(
      model,
      sp,
      spaceEl,
      outdoorCooling,
      outdoorHeating,
      indoorCooling,
      indoorHeating,
      ventEngine,
    )
    totalOaM3PerS += computed.oaM3PerS
    spaceRows.push({
      spaceId: sp.spaceId,
      label: formatSpaceLabel(sp.spaceNumber, sp.spaceName, sp.spaceId),
      floorAreaFt2: convert(sp.floorAreaM2, 'm2', 'ft2'),
      occupants: computed.occupants,
      existingLoadPointId: persistedRead.existingLoadPointId,
      persisted: persistedRead.persisted,
      persistedAirflowOutOfDate: persistedRead.airflowOutOfDate,
      preview: computed.loads,
    })
  }

  spaceRows.sort((a, b) => a.label.localeCompare(b.label, 'en-US', { numeric: true }))

  const persistedTotals = summarizeTotals(spaceRows, (r) => r.persisted, floorAreaFt2)
  const previewTotals = summarizeTotals(spaceRows, (r) => r.preview, floorAreaFt2)

  // --- System cooling coil check (mixed outdoor + return air to 55 °F / 90% RH leaving state)
  let coilCheck: CoilCheckSummary | null = null
  if (previewTotals.supplyCfm > 0) {
    const totalSupplyM3PerS = convert(previewTotals.supplyCfm, 'cfm', 'm3/s')
    const oaFlow = Math.min(totalOaM3PerS, totalSupplyM3PerS)
    const returnFlow = Math.max(0, totalSupplyM3PerS - oaFlow)
    const entering =
      returnFlow > 1e-6 && oaFlow > 1e-6
        ? mixAir([
            { state: outdoorCooling, airflowM3PerS: oaFlow },
            { state: indoorCooling, airflowM3PerS: returnFlow },
          ]).state
        : oaFlow > 1e-6
          ? outdoorCooling
          : indoorCooling
    const coil = coilProcess(entering, supplyCooling, totalSupplyM3PerS)
    coilCheck = {
      sensibleHeatRatio: coil.sensibleHeatRatio,
      sensibleFactorIp: coil.sensibleFactorIp,
      totalFactorIp: coil.totalFactorIp,
      condensateLbPerHr: coil.condensateKgPerS * LB_PER_HR_PER_KG_PER_S,
      mixedDryBulbF: convert(entering.dryBulbC, 'degC', 'degF'),
      mixedWetBulbF: convert(entering.wetBulbC, 'degC', 'degF'),
    }
  }

  // --- Multi-zone ASHRAE 62.1 Ev per serving HVAC unit
  const servingUnitIds = new Set<ElementId>()
  for (const z of elementsOfKind(model.elements, 'zone')) {
    if (z.servedBy && (z.purpose === 'ventilation' || z.purpose === 'thermal')) {
      servingUnitIds.add(z.servedBy)
    }
  }
  const spaceSupplyById = new Map<ElementId, number>(
    spaceRows.map((r) => [r.spaceId, (r.persistedAirflowOutOfDate ? undefined : r.persisted?.supplyCfm) ?? r.preview.supplyCfm]),
  )
  const multiZoneSystems: MultiZoneSystemSummary[] = [...servingUnitIds]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((unitId) => {
      const direct = evaluateMultiZoneSystemFromModel(model.elements, unitId, {
        engine: ventEngine,
        standard: 'ashrae_62_1',
        method: 'appendix_a',
      })
      if (direct.ev !== null) {
        return { unitId, result: direct }
      }
      const zoneAirflows: Record<string, number> = {}
      for (const z of zonesServedBy(model.elements, unitId)) {
        let sumCfm = 0
        for (const sp of spacesOfZone(model.elements, z.id)) {
          sumCfm += spaceSupplyById.get(sp.id) ?? 0
        }
        if (sumCfm > 0) zoneAirflows[z.id] = sumCfm
      }
      if (Object.keys(zoneAirflows).length === 0) {
        return { unitId, result: direct }
      }
      return {
        unitId,
        result: evaluateMultiZoneSystemFromModel(model.elements, unitId, {
          engine: ventEngine,
          standard: 'ashrae_62_1',
          method: 'appendix_a',
          zoneAirflows,
        }),
      }
    })

  const siteLabelParts = [site.location?.label?.trim(), site.climate?.climateZone?.trim()].filter(
    (part): part is string => Boolean(part && part.length > 0),
  )
  const stationLabel = [site.climate?.stationId, site.climate?.stationName].filter(Boolean).join(' · ') || null

  return {
    site: {
      label: siteLabelParts.length > 0 ? siteLabelParts.join(' · ') : null,
      climateZone: site.climate?.climateZone ?? null,
      stationLabel,
      hasLocation: Boolean(site.location),
      hasDesignConditions: designConditions.length > 0,
      elevationMm,
      elevationFt,
      elevationM,
      barometricPressurePa,
      barometricPressureKPa,
      barometricPressurePsia,
      designConditions,
      selectedConditionId: selectedCondition?.id ?? null,
      selectedPsychrometrics,
    },
    envelope,
    spaces: spaceRows,
    persistedLoadPointCount,
    persistedTotals,
    previewTotals,
    coilCheck,
    multiZoneSystems,
  }
}

function buildThermalBag(loads: SpaceThermalLoads): QuantityBag {
  const watts = (btuh: number): number => convert(Math.max(0, btuh), 'Btu/h', 'W')
  return thermalLoadBag({
    coolingSensibleW: watts(loads.coolingSensibleBtuh),
    coolingLatentW: watts(loads.coolingLatentBtuh),
    coolingTotalW: watts(loads.coolingTotalBtuh),
    heatingTotalW: watts(loads.heatingTotalBtuh),
    supplyAirflowM3PerS: convert(loads.supplyCfm, 'cfm', 'm3/s'),
    ...(loads.airflowBasis ? { airflowBasis: loads.airflowBasis } : {}),
  })
}

/**
 * Builds valid kernel `create_load` / `edit_load_point` commands to persist
 * computed `basis: "calc"` thermal loads for every space in `snapshot`.
 */
export function buildThermalLoadCommands(model: ModelState, snapshot: ThermalPanelSnapshot): readonly Command[] {
  const conditionId = snapshot.site.selectedConditionId ?? 'default-design-day'
  const conditionLabel = snapshot.site.selectedPsychrometrics?.condition.label ?? 'ASHRAE default design day'
  const sourceOf = (loads: SpaceThermalLoads) => ({
    kind: 'calc' as const,
    ref: `${loads.engine ? `thermal:${loads.engine}` : 'thermal-loads'}:${conditionId}`.slice(0, 200),
  })
  const note = `Design-day HVAC loads (${conditionLabel})`.slice(0, 200)

  const commands: Command[] = []
  const newLoads: Array<{
    readonly id: string
    readonly anchor: { readonly kind: 'space'; readonly id: string }
    readonly service: 'heat_gain'
    readonly basis: 'calc'
    readonly values: QuantityBag
    readonly source: { readonly kind: 'calc'; readonly ref: string }
    readonly note: string
  }> = []

  const targetFor = thermalLoadTargets(model)
  for (const row of snapshot.spaces) {
    const target = targetFor(row.spaceId)
    if ('reason' in target) throw new Error(target.reason)
    const values = buildThermalBag(row.preview)
    const source = sourceOf(row.preview)
    if (target.existing) {
      commands.push({
        type: 'edit_load_point',
        loadId: target.id,
        service: 'heat_gain',
        basis: 'calc',
        values,
        source,
        note,
      })
    } else {
      newLoads.push({
        id: target.id,
        anchor: { kind: 'space', id: row.spaceId },
        service: 'heat_gain',
        basis: 'calc',
        values,
        source,
        note,
      })
    }
  }

  if (newLoads.length > 0) {
    commands.unshift({
      type: 'create_load',
      loads: newLoads,
    })
  }

  return commands
}

/**
 * Building Model › Mechanical › Analyze › Thermal & HVAC Loads:
 * Site & design-day psychrometrics switcher, live #304 3D envelope & convexity
 * readiness audit, space/zone HVAC loads (persisted + instant ASHRAE design-day
 * preview + external solver hook), coil check, and ASHRAE 62.1 multi-zone Ev.
 */
export function ThermalLoadsPanel({
  model,
  error,
  canEdit,
  blockedReason = null,
  levelId = null,
  levelName = null,
  projectId = null,
  onCommand,
  onSelectElement,
  onSelectSpace,
  onOpenSpaces,
  onOpenView,
  onClose,
  onRunSolver,
}: ThermalLoadsPanelProps) {
  const [selectedConditionId, setSelectedConditionId] = useState<string | undefined>(undefined)
  // Preview visibility, solver provenance and permission to apply belong to
  // the same snapshot. A failed run may show local estimates, never save them.
  const [lastRun, setLastRun] = useState<{
    readonly source: ThermalPanelSnapshot
    readonly failure?: string
    readonly status?: string
    readonly result?: {
      readonly native: boolean
      readonly engineLabel: string
      readonly bySpaceId: ReadonlyMap<string, SpaceThermalLoads>
    }
  } | null>(null)
  const [running, setRunning] = useState(false)
  const [applying, setApplying] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionStatus, setActionStatus] = useState<string | null>(null)

  const selectElement = useCallback(
    (id: ElementId) => {
      if (onSelectElement) {
        onSelectElement(id)
      } else {
        onSelectSpace?.(id)
      }
    },
    [onSelectElement, onSelectSpace],
  )

  const baseSnapshot = useMemo(
    () => (model ? computeThermalPanelSnapshot(model, selectedConditionId, levelId) : null),
    [model, selectedConditionId, levelId],
  )
  const spaceThermalSchedule = useMemo(
    () => (model ? resolveBlockTableScheduleView(model, 'mech.load_assumptions_table') : null),
    [model],
  )
  const envelopeThermalSchedule = useMemo(
    () => (model ? resolveBlockTableScheduleView(model, 'mech.building_envelope_table') : null),
    [model],
  )

  const currentRun = lastRun?.source === baseSnapshot ? lastRun : null
  const solverOverride = currentRun?.result ?? null
  const snapshot = useMemo<ThermalPanelSnapshot | null>(() => {
    if (!baseSnapshot || !solverOverride || solverOverride.bySpaceId.size === 0) return baseSnapshot
    const mergedSpaces = baseSnapshot.spaces.map((row) => {
      const solved = solverOverride.bySpaceId.get(row.spaceId)
      return solved ? { ...row, preview: solved } : row
    })
    let coolingSensibleBtuh = 0
    let coolingLatentBtuh = 0
    let coolingTotalBtuh = 0
    let coolingTons = 0
    let heatingTotalBtuh = 0
    let supplyCfm = 0
    let floorAreaFt2 = 0
    for (const row of mergedSpaces) {
      coolingSensibleBtuh += row.preview.coolingSensibleBtuh
      coolingLatentBtuh += row.preview.coolingLatentBtuh
      coolingTotalBtuh += row.preview.coolingTotalBtuh
      coolingTons += row.preview.coolingTons
      heatingTotalBtuh += row.preview.heatingTotalBtuh
      supplyCfm += row.preview.supplyCfm
      floorAreaFt2 += row.floorAreaFt2
    }
    return {
      ...baseSnapshot,
      spaces: mergedSpaces,
      previewTotals: {
        coolingSensibleBtuh,
        coolingLatentBtuh,
        coolingTotalBtuh,
        coolingTons,
        heatingTotalBtuh,
        supplyCfm,
        floorAreaFt2,
        ft2PerTon: coolingTons > 0.01 ? floorAreaFt2 / coolingTons : null,
      },
    }
  }, [baseSnapshot, solverOverride])

  const envelopeReport = useMemo(() => {
    if (!model) return null
    try {
      return extractThermalEnvelopeAndAssumptions(model, levelId ? { levelId } : {})
    } catch {
      return null
    }
  }, [model, levelId])

  const handleDownloadEpJson = useCallback(() => {
    if (!envelopeReport || typeof window === 'undefined' || typeof document === 'undefined') return
    const blob = new Blob([envelopeReport.compiled.jsonText], { type: 'application/json' })
    const href = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const baseName = (model?.modelId || 'mutinybim').replace(/[^A-Za-z0-9._-]+/g, '_')
    a.href = href
    a.download = `${baseName}-energyplus-${envelopeReport.simulationBasis.epJsonVersion}.epJSON`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(href)
  }, [envelopeReport, model?.modelId])

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    }
  }

  const handleSetDefaultConditions = async () => {
    if (!canEdit || !onCommand) return
    setActionError(null)
    setActionStatus(null)
    setApplying(true)
    try {
      const cmd: Command = {
        type: 'set_site_location',
        designConditions: [...DEFAULT_THERMAL_DESIGN_CONDITIONS],
      }
      const res = await onCommand(cmd, 'Set default ASHRAE design-day conditions')
      if (typeof res === 'string' && res.trim().length > 0) {
        setActionError(res)
      } else {
        setActionStatus('Default ASHRAE design-day conditions saved to site.')
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setApplying(false)
    }
  }

  const handleRunLoads = async () => {
    if (!model || !baseSnapshot) return
    setActionError(null)
    setActionStatus(null)
    setRunning(true)
    setLastRun(null)
    try {
      if (onRunSolver) {
        await onRunSolver(model)
        setLastRun({ source: baseSnapshot })
      } else if (typeof fetch === 'function') {
        try {
          const qs = new URLSearchParams({ model: model.modelId })
          if (projectId) qs.set('projectId', projectId)
          const resp = await fetch(`/api/thermal/run?${qs.toString()}`, { method: 'POST' })
          if (!resp.ok) {
            setLastRun({ source: baseSnapshot, failure: `Load calculation failed (HTTP ${resp.status}).` })
          } else {
            const payload = (await resp.json()) as {
              ok?: boolean
              mode?: string
              engineVersion?: string
              counts?: { zones?: number; surfaces?: number; fenestrations?: number; designDays?: number }
              result?: {
                status?: string
                engine?: string
                engineVersion?: string
                durationMs?: number
                spaces?: {
                  spaceId: string
                  coolingSensibleW: number
                  // null: the solver did not report it. Never filled in here.
                  coolingLatentW: number | null
                  coolingTotalW: number | null
                  heatingTotalW: number
                  supplyAirflowM3PerS: number
                  airflowBasis?: ThermalAirflowBasis
                  outdoorAirM3PerS: number | null
                  loadBasis?: 'coil_with_ventilation' | 'zone'
                }[]
              }
            }
            const native = payload.mode === 'energyplus_native' || payload.mode === 'http_worker'
            if (payload.ok === false || (payload.result?.status !== undefined && payload.result.status !== 'succeeded') ||
                (!native && payload.mode !== 'ashrae_design_day_reference') || !Array.isArray(payload.result?.spaces)) {
              setLastRun({ source: baseSnapshot, failure: 'The solver did not return a successful load calculation.' })
              return
            }
            const eng = native
              ? `EnergyPlus ${payload.engineVersion ?? payload.result?.engineVersion ?? '26.x'}`
              : 'ASHRAE Design-Day Reference (epJSON 26.1 validated)'
            // A solved row replaces the preview only when it is the same kind of load: the coil load with
            // outdoor air and a solved latent part. A room-only or partly solved row is left out, and said so.
            const bySpaceId = new Map<string, SpaceThermalLoads>()
            if (Array.isArray(payload.result?.spaces)) {
              for (const s of payload.result.spaces) {
                if (
                  s.loadBasis !== 'coil_with_ventilation' ||
                  typeof s.coolingLatentW !== 'number' ||
                  typeof s.coolingTotalW !== 'number' ||
                  ![s.coolingSensibleW, s.coolingLatentW, s.coolingTotalW, s.heatingTotalW, s.supplyAirflowM3PerS, s.outdoorAirM3PerS]
                    .every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
                ) {
                  continue
                }
                const coolingSensibleBtuh = Math.round(convert(Math.max(0, s.coolingSensibleW), 'W', 'Btu/h'))
                const coolingLatentBtuh = Math.round(convert(Math.max(0, s.coolingLatentW), 'W', 'Btu/h'))
                const coolingTotalBtuh = Math.round(convert(Math.max(0, s.coolingTotalW), 'W', 'Btu/h'))
                const coolingTons = convert(Math.max(0, s.coolingTotalW), 'W', 'ton_r')
                const heatingTotalBtuh = Math.round(convert(Math.max(0, s.heatingTotalW), 'W', 'Btu/h'))
                const supplyCfm = Math.round(convert(Math.max(0, s.supplyAirflowM3PerS), 'm3/s', 'cfm'))
                bySpaceId.set(s.spaceId, {
                  coolingSensibleBtuh,
                  coolingLatentBtuh,
                  coolingTotalBtuh,
                  coolingTons,
                  heatingTotalBtuh,
                  supplyCfm,
                  ...(native ? { engine: 'energyplus_native' as const } : {}),
                  ...(s.airflowBasis ? { airflowBasis: s.airflowBasis } : {}),
                })
              }
            }
            const notAdopted = baseSnapshot?.spaces.filter((row) => !bySpaceId.has(row.spaceId)).length ?? 0
            const c = payload.counts
            const dur = typeof payload.result?.durationMs === 'number' ? ` in ${Math.round(payload.result.durationMs)} ms` : ''
            const geo = c ? ` · ${c.zones ?? 0} zones, ${c.surfaces ?? 0} surfaces, ${c.designDays ?? 0} design days` : ''
            const kept =
              notAdopted > 0
                ? ` ${notAdopted} space${notAdopted === 1 ? '' : 's'} lacked complete coil loads or outdoor air data. The ASHRAE preview for these spaces will stay out of the model update.`
                : ''
            setLastRun({
              source: baseSnapshot,
              result: { engineLabel: eng, native, bySpaceId },
              status: `Solved via ${eng}${dur}${geo}.${kept}`,
            })
          }
        } catch {
          setLastRun({ source: baseSnapshot, failure: 'Could not read the load calculation from the server.' })
        }
      } else {
        setLastRun({ source: baseSnapshot, failure: 'The load solver is unavailable here.' })
      }
    } catch (err) {
      setLastRun({ source: baseSnapshot, failure: err instanceof Error && err.message ? err.message : 'Load calculation failed.' })
    } finally {
      setRunning(false)
    }
  }

  const canApply = !!currentRun && !currentRun.failure && !running && !applying &&
    !!snapshot?.spaces.some(row => !solverOverride || solverOverride.bySpaceId.has(row.spaceId))
  const handleApplyToModel = async () => {
    if (!model || !snapshot || !canEdit || !onCommand || !canApply) return
    setActionError(null)
    setActionStatus(null)
    setApplying(true)
    try {
      const spaces = solverOverride ? snapshot.spaces.filter((row) => solverOverride.bySpaceId.has(row.spaceId)) : snapshot.spaces
      const cmds = buildThermalLoadCommands(model, { ...snapshot, spaces })
      for (const cmd of cmds) {
        const label =
          cmd.type === 'create_load'
            ? `Apply design-day HVAC loads (${cmd.loads.length} space${cmd.loads.length === 1 ? '' : 's'})`
            : 'Update design-day HVAC load point'
        const res = await onCommand(cmd, label)
        if (typeof res === 'string' && res.trim().length > 0) {
          setActionError(res)
          return
        }
      }
      setActionStatus(
        `Applied design-day loads to ${spaces.length} space${spaces.length === 1 ? '' : 's'}.`,
      )
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setApplying(false)
    }
  }

  const header = (
    <header className="flex items-center gap-2">
      <Thermometer className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold">Thermal &amp; HVAC Loads</h2>
        {levelId && levelName ? <p className="truncate text-[11px] text-muted-foreground">{levelName}</p> : null}
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        className="shrink-0"
        aria-label="Close Thermal & HVAC Loads"
        title="Close (Esc)"
        onClick={onClose}
      >
        <X />
      </Button>
    </header>
  )

  if (error) {
    return (
      <section
        className="flex min-w-0 flex-col gap-3 p-3"
        aria-label="Thermal & HVAC Loads"
        onKeyDown={onKeyDown}
        data-testid="thermal-loads-panel"
      >
        {header}
        <Alert variant="destructive" data-testid="thermal-loads-panel-error">
          <CircleAlert />
          <AlertTitle>Thermal loads can’t be shown</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </section>
    )
  }

  if (!model || !snapshot) {
    return (
      <section
        className="flex min-w-0 flex-col gap-3 p-3"
        aria-label="Thermal & HVAC Loads"
        aria-busy="true"
        onKeyDown={onKeyDown}
        data-testid="thermal-loads-panel"
      >
        {header}
        <p className="text-xs text-muted-foreground">Loading the model…</p>
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-28 w-full" />
      </section>
    )
  }

  const showPreview = !!currentRun
  const status = actionStatus ?? currentRun?.status
  const hasPersisted = snapshot.persistedLoadPointCount > 0
  const activeTotals = showPreview ? snapshot.previewTotals : hasPersisted ? snapshot.persistedTotals : null
  const supplyAirAssumption = supplyAirAssumptionText(snapshot.spaces)
  const outOfDateAirflows = showPreview ? 0 : snapshot.spaces.filter((row) => row.persistedAirflowOutOfDate).length
  const savedAirflows = snapshot.spaces.filter((row) => row.persisted !== null).length
  const psychro = snapshot.site.selectedPsychrometrics

  return (
    <section
      className="flex min-w-0 flex-col gap-3 p-3"
      aria-label="Thermal & HVAC Loads"
      onKeyDown={onKeyDown}
      data-testid="thermal-loads-panel"
    >
      {header}

      {actionError ? (
        <Alert variant="destructive" data-testid="thermal-action-error">
          <CircleAlert />
          <AlertTitle>Action failed</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}

      {status && !actionError ? (
        <p className="text-xs text-success-700" role="status" data-testid="thermal-action-status">
          {status}
        </p>
      ) : null}

      <Tabs defaultValue="loads" className="flex flex-col gap-3">
        <TabsList className="w-full" aria-label="Thermal analysis views">
          <TabsTrigger value="loads" className="text-xs" data-testid="thermal-tab-loads">
            Loads &amp; Envelope
          </TabsTrigger>
          <TabsTrigger value="scenarios" className="text-xs" data-testid="thermal-tab-scenarios">
            Scenarios
          </TabsTrigger>
          <TabsTrigger value="library" className="text-xs" data-testid="thermal-tab-library">
            Curves &amp; Schedules
          </TabsTrigger>
        </TabsList>

        <TabsContent value="loads" className="flex flex-col gap-3">
      {/* Section 1: Site & Design Day Switcher */}
      <Card size="sm" data-testid="thermal-site-section">
        <CardHeader className="pb-1">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Site &amp; Design Day
            </CardTitle>
            {psychro ? (
              <Badge variant="outline" className="text-[11px]" data-testid="thermal-condition-basis">
                {conditionBasisLabel(psychro.condition)}
              </Badge>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
            <span className="font-medium text-foreground" data-testid="thermal-site-label">
              {snapshot.site.label ?? 'Site location not set'}
            </span>
            <span className="tabular-nums text-muted-foreground" data-testid="thermal-site-elevation">
              Elev {FMT_INT.format(snapshot.site.elevationFt)} ft ({FMT_INT.format(snapshot.site.elevationM)} m)
            </span>
          </div>
          <p className="text-[11px] tabular-nums text-muted-foreground" data-testid="thermal-site-pressure">
            ISA Barometric: {FMT_DEC2.format(snapshot.site.barometricPressureKPa)} kPa ({FMT_DEC2.format(snapshot.site.barometricPressurePsia)} psia)
            {snapshot.site.stationLabel ? ` · ${snapshot.site.stationLabel}` : ''}
          </p>

          {snapshot.site.hasDesignConditions && snapshot.site.selectedConditionId ? (
            <>
              <Select
                value={snapshot.site.selectedConditionId}
                onValueChange={(value) => setSelectedConditionId(value)}
              >
                <SelectTrigger size="sm" aria-label="Design day condition" data-testid="thermal-condition-select">
                  <SelectValue placeholder="Select design condition" />
                </SelectTrigger>
                <SelectContent>
                  {snapshot.site.designConditions.map((cond) => (
                    <SelectItem key={cond.id} value={cond.id}>
                      {cond.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {psychro ? (
                <div
                  className="grid grid-cols-3 gap-1.5 rounded-md border border-border bg-muted/40 p-2 text-xs tabular-nums"
                  data-testid="thermal-psychro-readout"
                >
                  <div>
                    <span className="block text-[10px] text-muted-foreground">DB</span>
                    <span className="font-medium" data-testid="thermal-psychro-db">
                      {FMT_DEC1.format(psychro.dryBulbF)} °F
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-muted-foreground">WB</span>
                    <span className="font-medium" data-testid="thermal-psychro-wb">
                      {FMT_DEC1.format(psychro.wetBulbF)} °F
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-muted-foreground">DP</span>
                    <span className="font-medium" data-testid="thermal-psychro-dp">
                      {FMT_DEC1.format(psychro.dewPointF)} °F
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-muted-foreground">W</span>
                    <span className="font-medium" data-testid="thermal-psychro-w">
                      {FMT_DEC1.format(psychro.humidityRatioGrPerLb)} gr/lb
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-muted-foreground">h</span>
                    <span className="font-medium" data-testid="thermal-psychro-h">
                      {FMT_DEC1.format(psychro.enthalpyBtuPerLb)} Btu/lb
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-muted-foreground">RH</span>
                    <span className="font-medium" data-testid="thermal-psychro-rh">
                      {FMT_DEC1.format(psychro.relativeHumidityPct)}%
                    </span>
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <Alert data-testid="thermal-site-empty-notice">
              <CircleAlert />
              <AlertTitle className="text-xs">No design-day conditions set</AlertTitle>
              <AlertDescription className="flex flex-col items-start gap-2 text-xs">
                <span>
                  Configure site location and ASHRAE design days in Site settings, or load starter RTU DB, DOAS Peak Enthalpy, and Winter Heating conditions.
                </span>
                {canEdit && onCommand ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={applying}
                    onClick={() => void handleSetDefaultConditions()}
                    data-testid="thermal-set-default-conditions"
                  >
                    Set default design days
                  </Button>
                ) : null}
              </AlertDescription>
            </Alert>
          )}
          <Separator className="my-1" />
          <SiteOrientationControl
            model={model}
            canEdit={canEdit}
            blockedReason={blockedReason}
            onDispatch={onCommand}
            compact
          />
        </CardContent>
      </Card>

      {/* Section 2: Live Envelope & Convexity Readiness Audit (#304) */}
      <Card size="sm" data-testid="thermal-envelope-section">
        <CardHeader className="pb-1">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Envelope Readiness
            </CardTitle>
            {snapshot.envelope.ready ? (
              <Badge
                variant="outline"
                className="gap-1 border-border text-success-700"
                data-testid="thermal-envelope-ready-badge"
              >
                <CheckCircle2 className="size-3" aria-hidden="true" />
                Envelope ready
              </Badge>
            ) : snapshot.envelope.totalIssueCount > 0 ? (
              <Badge variant="outline" className="gap-1 border-border text-warning-700" data-testid="thermal-envelope-issues-badge">
                <AlertTriangle className="size-3" aria-hidden="true" />
                {snapshot.envelope.totalIssueCount} issue{snapshot.envelope.totalIssueCount === 1 ? '' : 's'}
              </Badge>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <div
            className="grid grid-cols-4 gap-1.5 rounded-md border border-border bg-muted/40 p-2 text-xs tabular-nums"
            data-testid="thermal-envelope-metrics"
          >
            <div>
              <span className="block text-[10px] text-muted-foreground">Spaces</span>
              <span className="font-medium">{snapshot.envelope.spaceCount}</span>
            </div>
            <div>
              <span className="block text-[10px] text-muted-foreground">Watertight</span>
              <span className="font-medium">
                {snapshot.envelope.watertightCount}/{snapshot.envelope.spaceCount}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-muted-foreground">Ext. Wall</span>
              <span className="font-medium">{FMT_INT.format(snapshot.envelope.exteriorWallGrossAreaFt2)} ft²</span>
            </div>
            <div>
              <span className="block text-[10px] text-muted-foreground">WWR</span>
              <span className="font-medium">{FMT_DEC1.format(snapshot.envelope.wwrPct)}%</span>
            </div>
          </div>

          {snapshot.envelope.totalIssueCount > 0 ? (
            <div className="flex flex-col gap-1" data-testid="thermal-envelope-findings">
              {snapshot.envelope.nonConvexSpaces.map((item) => (
                <Button
                  key={`nonconvex:${item.spaceId}`}
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => selectElement(item.spaceId)}
                  className="h-auto w-full justify-between gap-2 rounded-md border border-border bg-card px-2 py-1.5 text-left text-xs font-normal hover:bg-muted/60"
                  data-testid={`thermal-finding-nonconvex-${item.spaceId}`}
                >
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{item.label}</span>
                    <span className="text-muted-foreground">
                      {' '}
                      — {item.reflexCount} reflex corner{item.reflexCount === 1 ? '' : 's'} ({FMT_INT.format(item.maxReflexAngleDeg)}°)
                    </span>
                  </span>
                  <Badge variant="outline" className="shrink-0 text-[10px] text-warning-700">
                    Non-convex
                  </Badge>
                </Button>
              ))}

              {snapshot.envelope.unclosedSpaces.map((item) => (
                <Button
                  key={`unclosed:${item.spaceId}`}
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => selectElement(item.spaceId)}
                  className="h-auto w-full justify-between gap-2 rounded-md border border-border bg-card px-2 py-1.5 text-left text-xs font-normal hover:bg-muted/60"
                  data-testid={`thermal-finding-unclosed-${item.spaceId}`}
                >
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{item.label}</span>
                    <span className="text-muted-foreground">
                      {' '}
                      — {item.reason === 'no_outline' ? 'no outline drawn' : item.reason === 'open_boundary' ? 'open boundary' : 'not watertight'}
                    </span>
                  </span>
                  <Badge variant="destructive" className="shrink-0 text-[10px]">
                    Unclosed
                  </Badge>
                </Button>
              ))}

              {snapshot.envelope.ambiguousHeightSpaces.map((item) => (
                <Button
                  key={`height:${item.spaceId}`}
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => selectElement(item.spaceId)}
                  className="h-auto w-full justify-between gap-2 rounded-md border border-border bg-card px-2 py-1.5 text-left text-xs font-normal hover:bg-muted/60"
                  data-testid={`thermal-finding-height-${item.spaceId}`}
                >
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{item.label}</span>
                    <span className="text-muted-foreground">
                      {' '}
                      — default height ({FMT_DEC1.format(item.fallbackHeightFt)} ft)
                    </span>
                  </span>
                  <Badge variant="outline" className="shrink-0 text-[10px] text-warning-700">
                    Ambiguous height
                  </Badge>
                </Button>
              ))}

              {snapshot.envelope.legacyThermalValues.map((item) => (
                <Button
                  key={`legacy:${item.elementId}:${item.field}`}
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => selectElement(item.elementId)}
                  className="h-auto w-full justify-between gap-2 rounded-md border border-border bg-card px-2 py-1.5 text-left text-xs font-normal hover:bg-muted/60"
                  data-testid={`thermal-finding-legacy-${item.elementId}-${item.field}`}
                >
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{item.elementId}</span>
                    <span className="text-muted-foreground">
                      {' '}
                      — legacy {item.field} ({item.originalText || 'text'})
                    </span>
                  </span>
                  <Badge variant="outline" className="shrink-0 text-[10px] text-warning-700">
                    Legacy U-value
                  </Badge>
                </Button>
              ))}

              {snapshot.envelope.openingGeometryIssues.map((item) => (
                <Button
                  key={`opening:${item.elementId}`}
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => selectElement(item.elementId)}
                  className="h-auto w-full justify-between gap-2 rounded-md border border-border bg-card px-2 py-1.5 text-left text-xs font-normal hover:bg-muted/60"
                  data-testid={`thermal-finding-opening-${item.elementId}`}
                >
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{item.elementId}</span>
                    <span className="text-muted-foreground">
                      {' '}
                      — {!item.withinHostBounds ? 'outside host wall bounds' : `overlaps ${item.overlapsSiblingIds.join(', ')}`}
                    </span>
                  </span>
                  <Badge variant="destructive" className="shrink-0 text-[10px]">
                    Opening
                  </Badge>
                </Button>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Section 3: Space & Zone HVAC Loads + Multi-Zone 62.1 Ev */}
      <Card size="sm" data-testid="thermal-loads-section">
        <CardHeader className="pb-1">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Space &amp; Zone HVAC Loads
            </CardTitle>
            {showPreview ? (
              <Badge variant="secondary" className="text-[10px]" data-testid="thermal-loads-mode-badge">
                Preview
              </Badge>
            ) : hasPersisted ? (
              <Badge variant="outline" className="text-[10px]" data-testid="thermal-loads-mode-badge">
                Model loads
              </Badge>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-2.5">
          {snapshot.spaces.length === 0 ? (
            <Empty className="border py-4" data-testid="thermal-loads-empty">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Thermometer />
                </EmptyMedia>
                <EmptyTitle className="text-xs">No enclosed spaces yet</EmptyTitle>
                <EmptyDescription className="text-xs">
                  Draw or trace spaces on a floor plan to audit the 3D thermal envelope and calculate cooling &amp; heating loads.
                </EmptyDescription>
              </EmptyHeader>
              {onOpenSpaces ? (
                <EmptyContent>
                  <Button size="sm" variant="outline" onClick={onOpenSpaces}>
                    Open Spaces
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  onClick={() => void handleRunLoads()}
                  disabled={running || applying}
                  data-testid="thermal-run-loads-btn"
                >
                  <Play className="size-3.5" aria-hidden="true" />
                  {running ? 'Running…' : 'Run Design-Day Loads'}
                </Button>
                {canEdit && onCommand ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canApply}
                    onClick={() => void handleApplyToModel()}
                    data-testid="thermal-apply-loads-btn"
                  >
                    <Save className="size-3.5" aria-hidden="true" />
                    {applying ? 'Applying…' : 'Apply to Model'}
                  </Button>
                ) : null}
                {envelopeReport ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleDownloadEpJson}
                    data-testid="thermal-download-epjson-btn"
                  >
                    <Download className="size-3.5" aria-hidden="true" />
                    epJSON {envelopeReport.simulationBasis.epJsonVersion}
                  </Button>
                ) : null}
              </div>

              {outOfDateAirflows > 0 ? (
                <Alert data-testid="thermal-airflow-out-of-date">
                  <AlertTriangle className="text-warning-700" />
                  <AlertTitle>Saved airflow is out of date</AlertTitle>
                  <AlertDescription>{outOfDateAirflowMessage(outOfDateAirflows, savedAirflows)}</AlertDescription>
                </Alert>
              ) : null}

              {currentRun?.failure && (
                <p role="alert" data-testid="thermal-run-error" className="text-xs text-destructive">
                  {currentRun.failure} Local ASHRAE preview only. Run again successfully before applying loads.
                </p>
              )}

              {/* Totals & Coil Check */}
              {activeTotals ? (
                <div
                  className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-2 text-xs tabular-nums"
                  data-testid="thermal-totals-card"
                >
                  {showPreview && solverOverride?.native && solverOverride.bySpaceId.size > 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      Totals sum individual space peaks, which can occur at different times. EnergyPlus coil loads exclude sizing factors. CFM comes from zone sizing.
                    </p>
                  ) : null}
                  {showPreview && supplyAirAssumption ? (
                    <p className="text-[11px] text-muted-foreground" data-testid="thermal-supply-air-assumption">
                      CFM comes from each room&apos;s own load, without outdoor air. It assumes {supplyAirAssumption}. Check it against the selected unit.
                    </p>
                  ) : null}
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <span className="block text-[10px] text-muted-foreground">Total Cooling</span>
                      <span className="font-semibold" data-testid="thermal-total-cooling">
                        {FMT_INT.format(activeTotals.coolingTotalBtuh)} Btu/h
                      </span>
                      <span className="block text-[10px] text-muted-foreground" data-testid="thermal-total-tons">
                        {FMT_DEC2.format(activeTotals.coolingTons)} tons
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-muted-foreground">Total Heating</span>
                      <span className="font-semibold" data-testid="thermal-total-heating">
                        {FMT_INT.format(activeTotals.heatingTotalBtuh)} Btu/h
                      </span>
                      <span className="block text-[10px] text-muted-foreground">
                        {FMT_INT.format(activeTotals.supplyCfm)} CFM
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-muted-foreground">Cooling Density</span>
                      <span className="font-semibold" data-testid="thermal-ft2-per-ton">
                        {activeTotals.ft2PerTon !== null ? `${FMT_INT.format(activeTotals.ft2PerTon)} ft²/ton` : '—'}
                      </span>
                      <span className="block text-[10px] text-muted-foreground">
                        {FMT_INT.format(activeTotals.floorAreaFt2)} ft²
                      </span>
                    </div>
                  </div>

                  {showPreview && snapshot.coilCheck ? (
                    <>
                      <Separator />
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground" data-testid="thermal-coil-check">
                        <span>
                          SHR <strong className="text-foreground">{FMT_RATIO.format(snapshot.coilCheck.sensibleHeatRatio)}</strong>
                        </span>
                        <span>
                          Air factors{' '}
                          <strong className="text-foreground">
                            {FMT_DEC2.format(snapshot.coilCheck.sensibleFactorIp)} / {FMT_DEC2.format(snapshot.coilCheck.totalFactorIp)}
                          </strong>
                        </span>
                        <span>
                          Cond. <strong className="text-foreground">{FMT_DEC1.format(snapshot.coilCheck.condensateLbPerHr)} lb/h</strong>
                        </span>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground" data-testid="thermal-no-loads-yet">
                  No thermal load points persisted yet. Click <strong>Run Design-Day Loads</strong> to preview ASHRAE space loads.
                </p>
              )}

              {/* Per-space loads table */}
              {showPreview || hasPersisted ? (
                <Table data-testid="thermal-space-loads-table">
                  <TableCaption className="sr-only">Per-space cooling, heating, and supply airflow loads</TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="h-7 px-1.5 text-[11px]">Space</TableHead>
                      <TableHead className="h-7 px-1.5 text-right text-[11px]">Cool (Btu/h)</TableHead>
                      <TableHead className="h-7 px-1.5 text-right text-[11px]">Heat</TableHead>
                      <TableHead className="h-7 px-1.5 text-right text-[11px]">CFM</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {snapshot.spaces.map((row) => {
                      const loads = showPreview ? row.preview : row.persisted
                      return (
                        <TableRow key={row.spaceId} data-testid={`thermal-space-row-${row.spaceId}`}>
                          <TableCell className="max-w-[125px] px-1.5 py-1.5 align-top text-xs">
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              onClick={() => selectElement(row.spaceId)}
                              className="h-auto max-w-full justify-start truncate p-0 text-left text-xs font-medium text-foreground"
                            >
                              {row.label}
                            </Button>
                            <span className="block text-[10px] tabular-nums text-muted-foreground">
                              {FMT_INT.format(row.floorAreaFt2)} ft²
                              {showPreview && solverOverride ? ` · ${solverOverride.bySpaceId.has(row.spaceId) ? solverOverride.engineLabel : 'ASHRAE preview'}` : ''}
                            </span>
                          </TableCell>
                          <TableCell className="px-1.5 py-1.5 text-right align-top text-xs tabular-nums">
                            {loads ? (
                              <>
                                <span className="font-medium">{FMT_INT.format(loads.coolingTotalBtuh)}</span>
                                <span className="block text-[10px] text-muted-foreground">
                                  S {FMT_INT.format(loads.coolingSensibleBtuh)} · L {FMT_INT.format(loads.coolingLatentBtuh)}
                                </span>
                              </>
                            ) : (
                              '—'
                            )}
                          </TableCell>
                          <TableCell className="px-1.5 py-1.5 text-right align-top text-xs tabular-nums">
                            {loads ? FMT_INT.format(loads.heatingTotalBtuh) : '—'}
                          </TableCell>
                          <TableCell className="px-1.5 py-1.5 text-right align-top text-xs tabular-nums">
                            {loads ? FMT_INT.format(loads.supplyCfm) : '—'}
                            {!showPreview && row.persistedAirflowOutOfDate ? (
                              <span className="block text-[10px] text-warning-700">Out of date</span>
                            ) : loads?.airflowBasis ? (
                              <span className="block text-[10px] text-muted-foreground">{AIRFLOW_SET_BY[loads.airflowBasis.governedBy]}</span>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              ) : null}
            </>
          )}

          {/* Multi-Zone ASHRAE 62.1 Ev section (shown when ventilation/thermal zones are served by units) */}
          {snapshot.multiZoneSystems.length > 0 ? (
            <>
              <Separator />
              <div className="flex flex-col gap-1.5" data-testid="thermal-multizone-section">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <Wind className="size-3.5" aria-hidden="true" />
                  Multi-Zone 62.1 System Efficiency (Ev)
                </div>
                {snapshot.multiZoneSystems.map(({ unitId, result }) => (
                  <div
                    key={unitId}
                    className="flex flex-col gap-1 rounded-md border border-border bg-muted/30 p-2 text-xs tabular-nums"
                    data-testid={`thermal-multizone-${unitId}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        onClick={() => selectElement(unitId)}
                        className="h-auto truncate p-0 text-xs font-medium text-foreground"
                      >
                        {result.systemLabel}
                      </Button>
                      <Badge
                        variant={result.unitComparison === 'short' ? 'destructive' : 'outline'}
                        className={result.unitComparison === 'meets' ? 'text-[10px] text-success-700' : 'text-[10px]'}
                      >
                        {result.unitComparison === 'meets'
                          ? 'OA meets Vot'
                          : result.unitComparison === 'short'
                            ? 'OA short'
                            : result.ev !== null
                              ? `Ev ${FMT_RATIO.format(result.ev)}`
                              : 'Needs airflow'}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span>
                        Ev: <strong className="text-foreground">{result.ev !== null ? FMT_RATIO.format(result.ev) : '—'}</strong>
                      </span>
                      <span>
                        Vot: <strong className="text-foreground">{result.votCfm !== null ? `${FMT_INT.format(result.votCfm)} cfm` : '—'}</strong>
                      </span>
                      {result.criticalZoneName ? (
                        <span className="truncate">
                          Critical: <strong className="text-foreground">{result.criticalZoneName}</strong>
                        </span>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      {/* 4. Building Envelope & EnergyPlus 26.1 Load Basis (ASHRAE 90.1 / 183) */}
      {envelopeReport ? (
        <Card data-testid="thermal-envelope-basis-card">
          <CardHeader className="px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Building Envelope &amp; EnergyPlus {envelopeReport.simulationBasis.epJsonVersion} Basis
              </CardTitle>
              <Badge
                variant={
                  envelopeReport.totals.exceedsCount === 0 && envelopeReport.totals.wwrCompliant
                    ? 'outline'
                    : 'destructive'
                }
                className={
                  envelopeReport.totals.exceedsCount === 0 && envelopeReport.totals.wwrCompliant
                    ? 'text-[10px] text-success-700'
                    : 'text-[10px]'
                }
                data-testid="thermal-envelope-901-badge"
              >
                CZ {envelopeReport.simulationBasis.climateZone} ·{' '}
                {envelopeReport.totals.exceedsCount === 0 && envelopeReport.totals.wwrCompliant
                  ? '90.1 Pass'
                  : `${envelopeReport.totals.exceedsCount} Exceeds`}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-2.5 px-3 pb-3 pt-0 text-xs">
            <div
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md border border-border bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground tabular-nums"
              data-testid="thermal-epjson-binding"
            >
              <span>
                epJSON <strong className="font-mono text-foreground">{envelopeReport.simulationBasis.epJsonShortDigest}</strong>
              </span>
              <span>
                <strong className="text-foreground">{envelopeReport.simulationBasis.counts.zones}</strong>Z /{' '}
                <strong className="text-foreground">{envelopeReport.simulationBasis.counts.surfaces}</strong>S /{' '}
                <strong className="text-foreground">{envelopeReport.simulationBasis.counts.fenestrations}</strong>F /{' '}
                <strong className="text-foreground">{envelopeReport.simulationBasis.counts.constructions}</strong>C
              </span>
              <span>
                UA <strong className="text-foreground">{FMT_INT.format(envelopeReport.totals.totalUaBtuhPerF)}</strong> Btu/h·°F
              </span>
              <span>
                WWR <strong className="text-foreground">{FMT_DEC1.format(envelopeReport.totals.overallWwrPct)}%</strong>
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5 text-[10px] tabular-nums">
              {envelopeReport.byOrientation
                .filter((o) => (o.orientation === 'North' || o.orientation === 'East' || o.orientation === 'South' || o.orientation === 'West') && o.grossAreaFt2 > 0.5)
                .map((o) => (
                  <Badge key={o.orientation} variant="secondary" className="font-normal">
                    {o.orientation[0]}: {FMT_INT.format(o.grossAreaFt2)} sf · {FMT_INT.format(o.wwrPct)}% WWR
                  </Badge>
                ))}
            </div>

            {envelopeReport.assemblies.length > 0 ? (
              <div className="overflow-x-auto rounded-md border border-border">
                <Table>
                  <TableCaption className="sr-only">
                    ASHRAE 90.1 building envelope assemblies wired to EnergyPlus constructions
                  </TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="h-7 px-2 text-[10px]">Assembly</TableHead>
                      <TableHead className="h-7 px-1.5 text-right text-[10px]">Net sf</TableHead>
                      <TableHead className="h-7 px-1.5 text-right text-[10px]">U / R</TableHead>
                      <TableHead className="h-7 px-1.5 text-right text-[10px]">SHGC</TableHead>
                      <TableHead className="h-7 px-1.5 text-right text-[10px]">90.1</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="tabular-nums">
                    {envelopeReport.assemblies.map((row) => (
                      <TableRow key={`${row.category}:${row.assemblyName}:${row.epConstructionName}`}>
                        <TableCell className="px-2 py-1 text-[11px]">
                          <div className="font-medium leading-tight text-foreground">{row.assemblyName}</div>
                          <div className="text-[10px] text-muted-foreground">
                            {row.category} · <span className="font-mono">{row.epConstructionName}</span>
                          </div>
                        </TableCell>
                        <TableCell className="px-1.5 py-1 text-right text-[11px]">{FMT_INT.format(row.netAreaFt2)}</TableCell>
                        <TableCell className="px-1.5 py-1 text-right text-[11px]">
                          {row.uValueIp.toFixed(3)}
                          {row.category !== 'Window / Glazing' && row.category !== 'Skylight' ? (
                            <span className="block text-[10px] text-muted-foreground">R-{FMT_DEC1.format(row.rValueIp)}</span>
                          ) : null}
                        </TableCell>
                        <TableCell className="px-1.5 py-1 text-right text-[11px]">
                          {row.shgc !== undefined ? FMT_DEC2.format(row.shgc) : '—'}
                        </TableCell>
                        <TableCell className="px-1.5 py-1 text-right text-[10px]">
                          <Badge
                            variant={row.compliance === 'EXCEEDS' ? 'destructive' : 'outline'}
                            className={row.compliance === 'PASS' ? 'text-[10px] text-success-700' : 'text-[10px]'}
                          >
                            {row.compliance}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : null}

            <div className="text-[10px] text-muted-foreground">
              Solar: <strong className="text-foreground">{envelopeReport.simulationBasis.solarDistribution}</strong> · Sizing:{' '}
              <strong className="text-foreground">
                {FMT_DEC2.format(envelopeReport.simulationBasis.coolingSizingFactor)} cooling / {FMT_DEC2.format(envelopeReport.simulationBasis.heatingSizingFactor)} heating
              </strong>{' '}
              · {envelopeReport.simulationBasis.solverProvenance.label}
            </div>

            {onOpenView && (spaceThermalSchedule || envelopeThermalSchedule) ? (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {spaceThermalSchedule ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => onOpenView(spaceThermalSchedule.viewId)}
                    data-testid="thermal-open-space-schedule"
                  >
                    <TableProperties data-icon="inline-start" className="h-3.5 w-3.5" />
                    Edit Space Loads (Spreadsheet)
                  </Button>
                ) : null}
                {envelopeThermalSchedule ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => onOpenView(envelopeThermalSchedule.viewId)}
                    data-testid="thermal-open-envelope-schedule"
                  >
                    <TableProperties data-icon="inline-start" className="h-3.5 w-3.5" />
                    Edit Envelope (Spreadsheet)
                  </Button>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
        </TabsContent>

        <TabsContent value="scenarios" className="flex flex-col gap-3" data-testid="thermal-scenarios-tab-content">
          <Suspense fallback={<Skeleton className="h-32 w-full" />}>
            <LazyScenarioComparePanel model={model} canEdit={canEdit} blockedReason={blockedReason} onDispatch={onCommand} />
          </Suspense>
        </TabsContent>

        <TabsContent value="library" className="flex flex-col gap-3" data-testid="thermal-library-tab-content">
          <Suspense fallback={<Skeleton className="h-32 w-full" />}>
            <LazyPerformanceLibraryPanel model={model} canEdit={canEdit} blockedReason={blockedReason} onDispatch={onCommand} />
          </Suspense>
        </TabsContent>
      </Tabs>
    </section>
  )
}
