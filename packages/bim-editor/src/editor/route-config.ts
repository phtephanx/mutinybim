import {
  fittingFamilies,
  isStoredPipeSpec,
  pipeProducts,
  routeFittingSlotsFor,
  type FittingChoice,
  type FittingSlot,
  type PipeMaterial,
  type PipeSpecId,
  type RunSize,
  type SystemDesign,
  type SystemKind,
} from '@permitzip/bim-kernel'
import { MM_PER_IN } from './placement'
import { DEFAULT_ROUTE_DUCT_DESIGN, type RouteDuctDesign } from './route-design'
import type { RiseStyle } from './route-rise'
import { systemKindOfChoice } from './route-slope'

export type RouteKind = 'duct' | 'pipe'
export type DuctShape = 'rect' | 'round'

/** The Route tool's choices, as typed (strings until they parse). */
export interface RouteChoices extends RouteDuctDesign {
  readonly kind: RouteKind
  /** An existing system id, or `new:<kind>` for a new one. */
  readonly system: string
  readonly shape: DuctShape
  readonly widthIn: string
  readonly heightIn: string
  readonly diameterIn: string
  readonly nominalIn: string
  readonly material: PipeMaterial
  /** Any add-on's spec id (`pipes:open_specs`); '' = the material's default. */
  readonly pipeSpec: string
  /** Name for a new system ('' = the proposed one, "Vent 2"). */
  readonly systemName: string
  readonly elevationFt: string
  /** How a height change mid-run is made: straight, or a slope at an angle the pipe's bends come in. */
  readonly riseStyle: RiseStyle
  /** Elbow and takeoff families this route places ('' = the system's default). */
  readonly elbowFamily: string
  readonly takeoffFamily: string
  /** Which face of a level trunk a branch starts from (`side` / absent: side tap; `top` / `bottom`: straight up or down off the face). */
  readonly tapFace?: 'side' | 'top' | 'bottom'
  /** The pipe type drawn with (its name; '' or absent: the material picked by hand). */
  readonly pipeType?: string
  /** Drains: inches of fall per foot ('' or absent: the system's rule for the size). */
  readonly slopeInPerFt?: string
  /** Drains: which way the run falls. `auto` (absent): toward the pipe it drains into, else the way it is drawn. */
  readonly slopeDirection?: 'auto' | 'down' | 'up'
}

/** A pipe type a route can draw with, as the Route tool lists it. */
export interface RoutePipeTypeOption {
  readonly name: string
  readonly description?: string
}

/**
 * Pipe types for the Route tool, from the add-on that owns them (absent: the
 * person picks the material by hand). Which type a system takes, its sizes,
 * bends and fittings are that add-on's rules; the Route tool only shows them.
 */
export interface RoutePipeTypes {
  /** Where the types are edited, in the add-on's words. */
  readonly home: string
  /** `next` (a system just chosen, of `kind`; `prevKind` before it) with that system's pipe type, material and a size it comes in. */
  forSystem(next: RouteChoices, prevKind: SystemKind | null, kind: SystemKind | null): RouteChoices
  typesFor(kind: SystemKind): readonly RoutePipeTypeOption[]
  chosen(c: RouteChoices): RoutePipeTypeOption | null
  /** The choices drawing with the type named `name`, keeping the size when it comes in it; null when no such type carries `kind`. */
  withType(c: RouteChoices, name: string, kind: SystemKind): RouteChoices | null
  /** The bend angles (degrees) the chosen type comes in for `kind`, smallest first; empty with no type. */
  bendAngles(c: RouteChoices, kind: SystemKind): readonly number[]
  /** Fittings the chosen type places over its material's defaults. */
  fittings(c: RouteChoices): Partial<Record<FittingSlot, FittingChoice>>
}

export const DEFAULT_ROUTE: RouteChoices = {
  ...DEFAULT_ROUTE_DUCT_DESIGN,
  kind: 'duct',
  system: 'new:supply_air',
  shape: 'rect',
  widthIn: '14',
  heightIn: '10',
  diameterIn: '8',
  nominalIn: '1',
  material: 'copper',
  pipeSpec: '',
  systemName: '',
  elevationFt: '10',
  riseStyle: 'vertical',
  elbowFamily: '',
  takeoffFamily: '',
}

/** Elbow families the library makes for this route's domain and shape. */
export function elbowFamiliesFor(c: RouteChoices) {
  if (c.kind === 'duct') return fittingFamilies().filter((f) => f.domain === 'duct' && f.fittingTypes.includes('elbow') && f.shapes.includes(c.shape))
  if (c.kind === 'pipe') return fittingFamilies().filter((f) => f.domain === 'pipe' && f.fittingTypes.includes('elbow') && f.shapes.includes('pipe'))
  return []
}

/** Takeoff (tap, tee, wye) families for a branch of this domain and shape. */
export function takeoffFamiliesFor(c: RouteChoices, kind: SystemKind | null = systemKindOfChoice(c.system, [], systemKindsFor(c.kind))) {
  // The generic tee picker cannot choose a drain branch by its angle and flow.
  if (c.kind === 'pipe' && (!kind || !routeFittingSlotsFor('pipe', kind).includes('pipe_tee'))) return []
  if (c.kind === 'duct') return fittingFamilies().filter((f) => f.domain === 'duct' && (f.fittingTypes.includes('tap') || f.fittingTypes.includes('tee') || f.fittingTypes.includes('wye')) && f.shapes.includes(c.shape))
  if (c.kind === 'pipe') return fittingFamilies().filter((f) => f.domain === 'pipe' && (f.fittingTypes.includes('tap') || f.fittingTypes.includes('tee') || f.fittingTypes.includes('wye')) && f.shapes.includes('pipe'))
  return []
}

/** The fittings the route asks for over its system's defaults: the elbow and takeoff picks, or the chosen pipe type's own fittings. */
export function routeFittings(c: RouteChoices, pipeTypes: RoutePipeTypes | null = null, kind?: SystemKind): Partial<Record<FittingSlot, FittingChoice>> {
  const out: Partial<Record<FittingSlot, FittingChoice>> = {}
  if (c.kind === 'pipe') {
    const base = pipeTypes?.fittings(c) ?? {}
    const next: Partial<Record<FittingSlot, FittingChoice>> = { ...base }
    if (c.elbowFamily && elbowFamiliesFor(c).some((f) => f.id === c.elbowFamily)) next.pipe_elbow_90 = { family: c.elbowFamily }
    if (c.takeoffFamily && takeoffFamiliesFor(c, kind).some((f) => f.id === c.takeoffFamily)) next.pipe_tee = { family: c.takeoffFamily }
    return next
  }
  if (c.kind !== 'duct') return out
  if (c.elbowFamily && elbowFamiliesFor(c).some((f) => f.id === c.elbowFamily)) out[c.shape === 'round' ? 'elbow_round' : 'elbow_rect'] = { family: c.elbowFamily }
  if (c.takeoffFamily && takeoffFamiliesFor(c, kind).some((f) => f.id === c.takeoffFamily)) out[c.shape === 'round' ? 'branch_round' : 'branch_rect'] = { family: c.takeoffFamily }
  return out
}

const DUCT_SYSTEMS: readonly { kind: SystemKind; label: string }[] = [
  { kind: 'supply_air', label: 'Supply air' },
  { kind: 'return_air', label: 'Return air' },
  { kind: 'exhaust_air', label: 'Exhaust air' },
  { kind: 'outside_air', label: 'Outside air' },
]

const PIPE_SYSTEMS: readonly { kind: SystemKind; label: string }[] = [
  { kind: 'domestic_cold_water', label: 'Domestic cold water' },
  { kind: 'domestic_hot_water', label: 'Domestic hot water' },
  { kind: 'sanitary', label: 'Sanitary' },
  { kind: 'vent', label: 'Vent' },
  { kind: 'grease_waste', label: 'Grease waste' },
  { kind: 'indirect_waste', label: 'Indirect waste' },
  { kind: 'storm', label: 'Storm' },
  { kind: 'hydronic_supply', label: 'Hydronic supply' },
  { kind: 'hydronic_return', label: 'Hydronic return' },
  { kind: 'natural_gas', label: 'Natural gas' },
]

export const MATERIAL_LABEL: Readonly<Record<PipeMaterial, string>> = {
  copper: 'Copper',
  pex: 'PEX',
  cpvc: 'CPVC',
  pp_r: 'PP-R',
  pvc: 'PVC',
  abs: 'ABS',
  cast_iron: 'Cast iron',
  black_steel: 'Black steel',
  steel: 'Steel',
  galvanized: 'Galvanized steel',
  csst: 'CSST',
  pe: 'Polyethylene (PE)',
}

/** Every pipe product the add-ons here make, by material: each product standard is its own choice. */
export function pipeMaterialChoices(): readonly { material: PipeMaterial; label: string; specs: readonly { value: string; spec: PipeSpecId; label: string }[] }[] {
  const products = pipeProducts()
  return (Object.keys(MATERIAL_LABEL) as PipeMaterial[]).map((material) => ({
    material,
    label: MATERIAL_LABEL[material],
    specs: products.filter((s) => s.materialId === material).flatMap((s) => (isStoredPipeSpec(s.spec) ? [{ value: `${material}:${s.spec}`, spec: s.spec, label: `${s.name} (${s.standard})` }] : [])),
  }))
}

export interface ExistingSystem {
  readonly id: string
  readonly name: string
  readonly kind: SystemKind
  readonly domain: string
  readonly design?: SystemDesign
}

/** The size the choices describe, or the plain reason they don't describe one. */
export function routeSize(c: RouteChoices): RunSize | string {
  const n = (s: string) => Number(s)
  const mm = (inches: number) => Math.round(inches * MM_PER_IN * 1000) / 1000
  if (c.kind === 'pipe') {
    const v = n(c.nominalIn)
    return Number.isFinite(v) && v > 0 ? { shape: 'pipe', nominalMm: mm(v), material: c.material, ...(c.pipeSpec ? { spec: c.pipeSpec } : {}) } : 'Give the pipe size in inches.'
  }
  if (c.shape === 'round') {
    const d = n(c.diameterIn)
    return Number.isFinite(d) && d > 0 ? { shape: 'round', diameter: mm(d) } : 'Give the duct diameter in inches.'
  }
  const w = n(c.widthIn)
  const h = n(c.heightIn)
  return Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0 ? { shape: 'rect', width: mm(w), height: mm(h) } : 'Give the duct width and height in inches.'
}

export function systemKindsFor(kind: RouteKind): readonly { kind: SystemKind; label: string }[] {
  return kind === 'duct' ? DUCT_SYSTEMS : PIPE_SYSTEMS
}
