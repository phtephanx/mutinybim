import { commandSchema, elementsOfKind, foundationsOf, unitSystemOf, type BimElement, type Command, type ModelState } from '@permitzip/bim-kernel'
import {
  PAD_ASSEMBLY_CALC_VERSION,
  PAD_DESIGN_KEYS,
  PadModelError,
  designPadAssembly,
  padApplyPlan,
  padCalcRecordFor,
  padFootingAssemblyInputSchema,
  padInputFromModel,
  padMethodologyOf,
  padStaleOf,
  readAnchorAssembly,
  sectionNameOf,
  statedFootingThicknessMm,
  type PadApplyPlan,
  type PadAssemblyDetail,
  type PadCalcRecord,
  type PadFootingAssemblyInput,
  type PadStaleResult,
} from '@permitzip/bim-pack-structural'

/**
 * The editor's Design pad footing dialog, without React: which column, footing and
 * base plate assembly a selection names, the form's draft and the calc input it
 * makes, running Auto Design / Check Existing, and the commands Apply sends. The
 * calc, the model reads and the apply plan are the pack's own (the script kit calls
 * the same ones), so the dialog and a script make the same edit.
 */

export interface PadTarget {
  readonly column: string
  readonly footing: string | null
  readonly anchorAssembly: string | null
}

const valuesOf = (el: BimElement | undefined): Readonly<Record<string, unknown>> => (el as { values?: Readonly<Record<string, unknown>> } | undefined)?.values ?? {}
const textValue = (el: BimElement | undefined, key: string): string | null => {
  const v = valuesOf(el)[key]
  return typeof v === 'string' && v.trim() ? v.trim() : null
}
export const isPadFooting = (el: BimElement | undefined): boolean =>
  !!el && el.kind === 'component' && ((el as { category?: string }).category === 'footing' || (el as { classId?: string }).classId === 'struct.footing_pad')
const live = (model: ModelState, id: string | null | undefined): BimElement | undefined => (id ? model.elements[id] : undefined)

/** The column, footing and base plate assembly the selection names, or why it names none. */
export function resolvePadTarget(model: ModelState, selectedIds: readonly string[]): PadTarget | { readonly refused: string } {
  const id = selectedIds[0]
  if (!id) return { refused: 'Select a pad footing, its steel column or its base plate assembly.' }
  if (selectedIds.length > 1) return { refused: 'Select one pad footing, column or base plate assembly.' }
  const el = model.elements[id]
  if (!el) return { refused: `${id} is not in the model.` }
  const assemblyOf = (pred: (a: NonNullable<ReturnType<typeof readAnchorAssembly>>) => boolean): string | null => {
    for (const other of elementsOfKind(model.elements, 'component')) {
      const a = readAnchorAssembly(other)
      if (a && pred(a)) return other.id
    }
    return null
  }
  if (isPadFooting(el)) {
    const record = padCalcRecordFor(model, el.id)
    const supports = ((el as { supports?: readonly string[] }).supports ?? []).filter((s) => model.elements[s]?.kind === 'column')
    const anchorAssembly = textValue(el, PAD_DESIGN_KEYS.anchorAssembly) ?? record?.anchorAssemblyId ?? assemblyOf((a) => a.supportId === el.id)
    const anchorEl = live(model, anchorAssembly)
    const fromAnchor = anchorEl ? readAnchorAssembly(anchorEl)?.columnId ?? null : null
    const column = record?.columnId ?? supports[0] ?? fromAnchor
    if (!column || model.elements[column]?.kind !== 'column') return { refused: `Footing ${el.id} supports no steel column. Set the column it supports (Properties › Supports) first.` }
    return { column, footing: el.id, anchorAssembly: anchorAssembly && model.elements[anchorAssembly] ? anchorAssembly : null }
  }
  if (el.kind === 'column') {
    const footing = foundationsOf(model.elements, el.id).map((id) => model.elements[id]).find(isPadFooting) ?? live(model, textValue(el, 'struct.footing'))
    const anchorAssembly = assemblyOf((a) => a.columnId === el.id)
    return { column: el.id, footing: footing && isPadFooting(footing) ? footing.id : null, anchorAssembly }
  }
  const a = readAnchorAssembly(el)
  if (a) {
    if (!a.columnId || model.elements[a.columnId]?.kind !== 'column') return { refused: `Base plate assembly ${el.id} names no column it carries.` }
    return { column: a.columnId, footing: a.supportId && isPadFooting(model.elements[a.supportId]) ? a.supportId : null, anchorAssembly: el.id }
  }
  return { refused: `${id} is a ${el.kind}; select a pad footing, a steel column or a base plate assembly.` }
}

// ---------------------------------------------------------------- the form's draft

export type Units = 'imperial' | 'si'
export type FieldKind = 'number' | 'text' | 'enum' | 'bool'
type UnitPair = readonly [imperial: string, si: string]
export interface PadField {
  readonly path: string
  readonly label: string
  readonly kind: FieldKind
  readonly unit?: UnitPair
  readonly options?: readonly { readonly value: string; readonly label: string }[]
  readonly hint?: string
}

const PLAN: UnitPair = ['ft', 'm']
const SMALL: UnitPair = ['in.', 'mm']
const PRESS: UnitPair = ['psf', 'kPa']
const CONC: UnitPair = ['psi', 'MPa']
const STEEL: UnitPair = ['ksi', 'MPa']
const UW: UnitPair = ['pcf', 'kN/m³']
const FORCE: UnitPair = ['kip', 'kN']
const MOMENT: UnitPair = ['kip·ft', 'kN·m']
const YES_NO = [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] as const

export const PAD_SECTIONS: readonly { readonly id: string; readonly title: string; readonly note?: string; readonly fields: readonly PadField[] }[] = [
  {
    id: 'general', title: 'Design', fields: [
      { path: 'units', label: 'Units', kind: 'enum', options: [{ value: 'imperial', label: 'Imperial (ft, in., kip, psf, psi)' }, { value: 'si', label: 'SI (m, mm, kN, kPa, MPa)' }] },
      { path: 'design_id', label: 'Design id', kind: 'text' },
      { path: 'revision', label: 'Revision', kind: 'text' },
      { path: 'project', label: 'Project', kind: 'text' },
    ],
  },
  {
    id: 'soil', title: 'Soil', note: 'From the geotechnical report. A blank value is reported as a missing input, never assumed.', fields: [
      { path: 'soil.allowable_bearing', label: 'Allowable bearing pressure', kind: 'number', unit: PRESS },
      { path: 'soil.bearing_basis', label: 'Bearing basis', kind: 'enum', options: [{ value: 'gross', label: 'Gross' }, { value: 'net', label: 'Net' }] },
      { path: 'soil.friction_coefficient', label: 'Base friction coefficient', kind: 'number' },
      { path: 'soil.unit_weight', label: 'Soil unit weight', kind: 'number', unit: UW },
      { path: 'soil.embedment_depth', label: 'Grade to underside of footing', kind: 'number', unit: PLAN },
      { path: 'soil.groundwater', label: 'Groundwater', kind: 'enum', options: [{ value: 'none', label: 'None within reach' }, { value: 'depth', label: 'At a depth below grade' }] },
      { path: 'soil.groundwater_depth', label: 'Groundwater depth below grade', kind: 'number', unit: PLAN },
      { path: 'soil.dead_surcharge', label: 'Dead surcharge', kind: 'number', unit: PRESS },
      { path: 'soil.live_surcharge', label: 'Live surcharge', kind: 'number', unit: PRESS },
      { path: 'soil.passive.elect', label: 'Count passive resistance to sliding', kind: 'bool', options: YES_NO },
      { path: 'soil.passive.resistance', label: 'Allowable passive resistance', kind: 'number', unit: FORCE },
      { path: 'soil.sliding_fs', label: 'Sliding factor of safety', kind: 'number' },
      { path: 'soil.uplift_fs', label: 'Uplift factor of safety', kind: 'number' },
      { path: 'soil.overturning_fs', label: 'Overturning factor of safety', kind: 'number' },
    ],
  },
  {
    id: 'materials', title: 'Materials', fields: [
      { path: 'materials.fc', label: "Concrete f'c", kind: 'number', unit: CONC },
      { path: 'materials.fy', label: 'Rebar fy', kind: 'number', unit: CONC },
      { path: 'materials.concrete_unit_weight', label: 'Concrete unit weight', kind: 'number', unit: UW },
      { path: 'materials.lambda', label: 'Lightweight factor λ', kind: 'number' },
      { path: 'materials.plate_grade', label: 'Plate grade', kind: 'enum', options: [{ value: 'A36', label: 'ASTM A36' }, { value: 'A572-50', label: 'ASTM A572 Gr 50' }] },
      { path: 'materials.rod_grade', label: 'Anchor rod grade', kind: 'enum', options: [{ value: 'F1554-36', label: 'ASTM F1554 Gr 36' }, { value: 'F1554-55', label: 'ASTM F1554 Gr 55' }, { value: 'F1554-105', label: 'ASTM F1554 Gr 105' }] },
      { path: 'materials.weld_fexx', label: 'Weld FEXX', kind: 'number', unit: STEEL },
      { path: 'materials.concrete_cracked', label: 'Anchor concrete cracked', kind: 'bool', options: YES_NO },
    ],
  },
  {
    id: 'column', title: 'Column', note: 'The section is read from the column: a W (W10X33) or a rectangular or square HSS (HSS8X8X1/2). For a W not in the catalogue give d, bf, tf and tw; for an HSS without a designation choose HSS and give d (Ht), bf (B) and the design wall t. An HSS designation sets t to 0.93 × its nominal wall unless you give t.', fields: [
      { path: 'column.section', label: 'Section', kind: 'text' },
      { path: 'column.shape', label: 'Shape', kind: 'enum', options: [{ value: 'W', label: 'Wide flange (W)' }, { value: 'HSS', label: 'Rectangular or square HSS' }] },
      { path: 'column.d', label: 'd (W depth, HSS Ht)', kind: 'number', unit: SMALL },
      { path: 'column.bf', label: 'bf (W flange, HSS B)', kind: 'number', unit: SMALL },
      { path: 'column.tf', label: 'tf (W only)', kind: 'number', unit: SMALL },
      { path: 'column.tw', label: 'tw (W only)', kind: 'number', unit: SMALL },
      { path: 'column.t', label: 't (HSS design wall)', kind: 'number', unit: SMALL },
    ],
  },
  {
    id: 'footing', title: 'Footing', note: 'Auto Design sizes what you leave blank; a value you give is a lock it keeps. Check Existing reads the model.', fields: [
      { path: 'footing.width_x', label: 'Width along x', kind: 'number', unit: PLAN },
      { path: 'footing.width_y', label: 'Width along y', kind: 'number', unit: PLAN },
      { path: 'footing.thickness', label: 'Thickness', kind: 'number', unit: SMALL },
      { path: 'footing.cover', label: 'Bottom cover', kind: 'number', unit: SMALL },
      { path: 'footing.bars_x.size', label: 'Bars along x: size', kind: 'text' },
      { path: 'footing.bars_x.count', label: 'Bars along x: count', kind: 'number' },
      { path: 'footing.bars_y.size', label: 'Bars along y: size', kind: 'text' },
      { path: 'footing.bars_y.count', label: 'Bars along y: count', kind: 'number' },
      { path: 'footing.keep_square', label: 'Keep square', kind: 'bool', options: YES_NO },
      { path: 'footing.max_width', label: 'Largest width', kind: 'number', unit: PLAN },
      { path: 'footing.max_thickness', label: 'Largest thickness', kind: 'number', unit: SMALL },
    ],
  },
  {
    id: 'plate', title: 'Base plate', note: 'N runs along the column depth d, B along the flange width bf.', fields: [
      { path: 'plate.n', label: 'N', kind: 'number', unit: SMALL },
      { path: 'plate.b', label: 'B', kind: 'number', unit: SMALL },
      { path: 'plate.thickness', label: 'Thickness', kind: 'number', unit: SMALL },
      { path: 'plate.grout_thickness', label: 'Grout thickness', kind: 'number', unit: SMALL },
      { path: 'plate.weld_size', label: 'Column-to-plate fillet weld', kind: 'number', unit: SMALL },
    ],
  },
  {
    id: 'anchors', title: 'Anchor rods (4)', note: 'Embedment hef is the engineer’s input; the calc never chooses it.', fields: [
      { path: 'anchors.diameter', label: 'Rod diameter', kind: 'number', unit: SMALL },
      { path: 'anchors.embedment', label: 'Effective embedment hef', kind: 'number', unit: SMALL },
      { path: 'anchors.spacing_n', label: 'Spacing along N', kind: 'number', unit: SMALL },
      { path: 'anchors.spacing_b', label: 'Spacing along B', kind: 'number', unit: SMALL },
      { path: 'anchors.hole_diameter', label: 'Plate hole diameter', kind: 'number', unit: SMALL },
      { path: 'anchors.shear_transfer', label: 'Shear transfer', kind: 'enum', options: [{ value: 'friction', label: 'Friction under the plate' }, { value: 'anchor_rods', label: 'Anchor rods' }, { value: 'shear_lug', label: 'Shear lug (unsupported)' }] },
      { path: 'anchors.washers_welded', label: 'Plate washers welded', kind: 'bool', options: YES_NO },
      { path: 'anchors.torqued', label: 'Rods torqued', kind: 'bool', options: YES_NO },
    ],
  },
  {
    id: 'code', title: 'Code configuration', note: 'Defaults follow Tekla Structural Designer 2026 (US) documented pad base checks.', fields: [
      { path: 'code.critical_section', label: 'Moment and shear sections', kind: 'enum', options: [{ value: 'column_face', label: 'At the column face (Tekla)' }, { value: 'base_plate_midway', label: 'Halfway to the plate edge (ACI 318-19 13.2.7.1)' }] },
      { path: 'code.size_effect', label: 'Size effect factor λs', kind: 'bool', options: [{ value: 'true', label: 'Applied (Tekla)' }, { value: 'false', label: 'Neglected (ACI 318-19 13.2.6.2)' }] },
    ],
  },
]

export const REACTION_FIELDS = [
  { key: 'compression', label: 'Compression P', unit: FORCE },
  { key: 'uplift', label: 'Uplift', unit: FORCE },
  { key: 'vx', label: 'Shear Vx', unit: FORCE },
  { key: 'vy', label: 'Shear Vy', unit: FORCE },
  { key: 'mx', label: 'Moment Mx', unit: MOMENT },
  { key: 'my', label: 'Moment My', unit: MOMENT },
  { key: 'torsion', label: 'Torsion', unit: MOMENT },
] as const
export type ReactionKey = (typeof REACTION_FIELDS)[number]['key']

export interface DraftReaction {
  readonly id: string
  readonly label: string
  readonly level: 'service' | 'strength'
  readonly values: Readonly<Record<ReactionKey, string>>
}
export interface PadDraft {
  readonly fields: Readonly<Record<string, string>>
  readonly reactions: readonly DraftReaction[]
}

export const unitOf = (field: { readonly unit?: UnitPair }, units: Units): string | null => (field.unit ? field.unit[units === 'si' ? 1 : 0] : null)

const ALL_FIELDS = PAD_SECTIONS.flatMap((s) => s.fields)
const get = (obj: unknown, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)
function set(obj: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.')
  let o = obj
  for (const k of keys.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== 'object') o[k] = {}
    o = o[k] as Record<string, unknown>
  }
  const last = keys[keys.length - 1]
  if (last !== undefined) o[last] = value
}

export const emptyReaction = (n: number, level: 'service' | 'strength'): DraftReaction => ({
  id: level === 'service' ? `S${n}` : `U${n}`, label: '', level,
  values: { compression: '', uplift: '', vx: '', vy: '', mx: '', my: '', torsion: '' },
})

/** The form's draft for an input (a stored record's, or a fresh one). */
export function draftOf(input: Partial<PadFootingAssemblyInput>): PadDraft {
  const fields: Record<string, string> = {}
  for (const f of ALL_FIELDS) {
    if (f.path === 'soil.groundwater') {
      const g = get(input, 'soil.groundwater')
      fields[f.path] = g === 'none' ? 'none' : g && typeof g === 'object' ? 'depth' : ''
      continue
    }
    if (f.path === 'soil.groundwater_depth') {
      const g = get(input, 'soil.groundwater')
      fields[f.path] = g && typeof g === 'object' ? String((g as { depth: number }).depth) : ''
      continue
    }
    const v = get(input, f.path)
    fields[f.path] = v === undefined || v === null ? '' : String(v)
  }
  const reactions = (input.reactions ?? []).map((r) => ({
    id: r.id, label: r.label ?? '', level: r.level,
    values: Object.fromEntries(REACTION_FIELDS.map(({ key }) => [key, r[key] === undefined ? '' : String(r[key])])) as Record<ReactionKey, string>,
  }))
  return { fields, reactions }
}

/** The calc input a draft states, and anything it can't state. Blank stays blank: the calc lists it as missing. */
export function inputOf(draft: PadDraft): { readonly input: Readonly<Record<string, unknown>>; readonly errors: readonly string[] } {
  const errors: string[] = []
  const out: Record<string, unknown> = {}
  const label = (path: string) => ALL_FIELDS.find((f) => f.path === path)?.label ?? path
  for (const f of ALL_FIELDS) {
    const raw = (draft.fields[f.path] ?? '').trim()
    if (!raw || f.path === 'soil.groundwater_depth') continue
    if (f.path === 'soil.groundwater') {
      if (raw === 'none') set(out, 'soil.groundwater', 'none')
      else {
        const depth = Number((draft.fields['soil.groundwater_depth'] ?? '').trim())
        if (!(draft.fields['soil.groundwater_depth'] ?? '').trim() || !Number.isFinite(depth)) errors.push('Groundwater depth below grade: give a number, or choose None within reach.')
        else set(out, 'soil.groundwater', { depth })
      }
      continue
    }
    if (f.kind === 'number') {
      const n = Number(raw)
      if (!Number.isFinite(n)) errors.push(`${label(f.path)}: “${raw}” is not a number.`)
      else set(out, f.path, n)
    } else if (f.kind === 'bool') set(out, f.path, raw === 'true')
    else set(out, f.path, raw)
  }
  // Bars are a size and a count together.
  for (const dir of ['x', 'y'] as const) {
    const bars = get(out, `footing.bars_${dir}`) as { size?: string; count?: number } | undefined
    if (bars && (bars.size === undefined || bars.count === undefined)) errors.push(`Bars along ${dir}: give both the size and the count, or neither.`)
  }
  const passive = get(out, 'soil.passive') as { elect?: boolean; resistance?: number } | undefined
  if (passive) {
    if (passive.elect && passive.resistance === undefined) errors.push('Passive resistance is counted: give the allowable passive resistance.')
    if (!passive.elect) delete (out.soil as Record<string, unknown>).passive
    else if (passive.resistance !== undefined) set(out, 'soil.passive', { elect: true, resistance: passive.resistance })
  }
  const ids = new Set<string>()
  out.reactions = draft.reactions.map((r, i) => {
    const name = r.id.trim() || `Reaction set ${i + 1}`
    if (!r.id.trim()) errors.push(`Reaction set ${i + 1}: give it an id.`)
    if (ids.has(r.id.trim())) errors.push(`Reaction set ${name}: two sets share this id.`)
    ids.add(r.id.trim())
    const row: Record<string, unknown> = { id: r.id.trim() || `R${i + 1}`, level: r.level, ...(r.label.trim() ? { label: r.label.trim() } : {}) }
    for (const { key, label: what } of REACTION_FIELDS) {
      const raw = r.values[key].trim()
      // A blank moment or uplift is not a zero: the engineer says 0.
      if (!raw) {
        errors.push(`Reaction set ${name}: ${what} is blank. Enter 0 where there is none.`)
        continue
      }
      const n = Number(raw)
      if (!Number.isFinite(n)) errors.push(`Reaction set ${name}: ${what} “${raw}” is not a number.`)
      else row[key] = n
    }
    return row
  })
  if (draft.reactions.length === 0) errors.push('Add at least one service and one strength reaction set.')
  return { input: out, errors }
}

// ---------------------------------------------------------------- running

export type PadAction = 'auto' | 'check'

export interface PadRun {
  readonly action: PadAction
  readonly detail: PadAssemblyDetail
  readonly input: PadFootingAssemblyInput
  readonly read: readonly string[]
  readonly notes: readonly string[]
}

const finder = (model: ModelState) => (id: string): BimElement | undefined => model.elements[id]

/** Auto Design (size what the draft leaves blank) or Check Existing (lock the model's geometry). Read only. */
export function runPad(model: ModelState, target: PadTarget, draft: PadDraft, action: PadAction): PadRun | { readonly refused: string } {
  const { input: raw, errors } = inputOf(draft)
  if (errors.length) return { refused: errors.join(' ') }
  const checked = padFootingAssemblyInputSchema.safeParse(raw)
  if (!checked.success) return { refused: `The inputs are not valid: ${checked.error.issues.slice(0, 4).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}.` }
  const base: PadFootingAssemblyInput = checked.data
  if (action === 'check' && (!target.footing || !target.anchorAssembly)) return { refused: 'Check Existing needs the footing and its base plate assembly in the model. Run Auto Design and apply it first.' }
  try {
    const fromModel = padInputFromModel(finder(model), {
      column: target.column,
      ...(target.footing ? { footing: target.footing } : {}),
      ...(target.anchorAssembly && action === 'check' ? { anchorAssembly: target.anchorAssembly } : {}),
      base: { ...base, source: { kind: 'model', column_id: target.column, ...(target.footing ? { footing_id: target.footing } : {}), ...(target.anchorAssembly ? { anchor_assembly_id: target.anchorAssembly } : {}), model_revision: String(model.revision) } },
      mode: action,
    })
    const parsed = padFootingAssemblyInputSchema.safeParse(fromModel.input)
    if (!parsed.success) return { refused: `The inputs are not valid: ${parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}.` }
    return { action, detail: designPadAssembly(parsed.data), input: fromModel.input, read: fromModel.read, notes: fromModel.notes }
  } catch (err) {
    if (err instanceof PadModelError) return { refused: err.message }
    throw err
  }
}

/** The plan Apply would send, or why it can't. Shown to the engineer before anything is written. */
export function planApply(model: ModelState, target: PadTarget, run: PadRun, savedAt: string): PadApplyPlan | { readonly refused: string } {
  let n = 0
  const newId = (prefix: string): string => {
    for (;;) {
      n += 1
      const id = `${prefix}-${target.footing ?? target.column}-${n}`
      if (!model.elements[id]) return id
    }
  }
  try {
    return padApplyPlan(finder(model), run.detail, {
      unitSystem: unitSystemOf(model),
      column: target.column,
      ...(target.footing ? { footing: target.footing } : {}),
      ...(target.anchorAssembly ? { anchorAssembly: target.anchorAssembly } : {}),
      savedAt,
      newId,
    })
  } catch (err) {
    if (err instanceof PadModelError) return { refused: err.message }
    throw err
  }
}

/** The one undoable edit Apply submits. */
export function applyCommand(model: ModelState, plan: PadApplyPlan, designId: string): Command | { readonly refused: string } {
  const parsed = commandSchema.safeParse({ type: 'batch_edits', label: `Apply pad footing design ${designId}`, expectedHeadRevision: model.revision, commands: plan.commands })
  return parsed.success ? parsed.data : { refused: `The edit could not be built: ${parsed.error.issues.slice(0, 2).map((i) => i.message).join('; ')}` }
}

export function storedOf(model: ModelState, target: PadTarget): { readonly record: PadCalcRecord | null; readonly stale: PadStaleResult | null } {
  if (!target.footing) return { record: null, stale: null }
  const record = padCalcRecordFor(model, target.footing)
  try {
    return { record, stale: padStaleOf(finder(model), target.footing, { column: target.column }) }
  } catch {
    return { record, stale: null }
  }
}

/** A fresh draft for a target with no stored calc: the column's section, the Tekla code defaults, nothing else assumed. */
export function freshDraft(model: ModelState, target: PadTarget): PadDraft {
  const col = model.elements[target.column]
  const section = col ? sectionNameOf(model.elements, col) : null
  const mark = textValue(model.elements[target.footing ?? ''], 'mark') ?? textValue(col, 'mark')
  return draftOf({
    units: 'imperial',
    design_id: mark ? `${mark}-PAD` : `PAD-${target.column}`,
    revision: 'A',
    ...(section ? { column: { section } } : {}),
    code: { critical_section: 'column_face', size_effect: true },
    reactions: [],
  })
}

/** What the model holds now, for the proposed-against-existing table, in the run's units. */
export function existingOf(model: ModelState, target: PadTarget, units: Units): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  const si = units === 'si'
  const large = (mm: number) => (si ? `${(mm / 1000).toFixed(3)} m` : `${(mm / 304.8).toFixed(2)} ft`)
  const small = (mm: number) => (si ? `${mm.toFixed(0)} mm` : `${(mm / 25.4).toFixed(3)} in.`)
  const ftg = model.elements[target.footing ?? '']
  if (ftg) {
    const size = (ftg as { size?: { x: number; y: number } }).size
    if (size) out.footing = `${large(size.x)} × ${large(size.y)}`
    const t = statedFootingThicknessMm(model.elements, ftg)
    if (typeof t === 'number') out.thickness = small(t)
    const bars = textValue(ftg, PAD_DESIGN_KEYS.bars)
    if (bars) out.bars = bars
  }
  const anc = model.elements[target.anchorAssembly ?? '']
  const a = anc ? readAnchorAssembly(anc) : null
  if (a) {
    const mm = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
    const [pd, pw, pt, rd, re] = [mm(a.plateDepthMm), mm(a.plateWidthMm), mm(a.plateThicknessMm), mm(a.rodDiameterMm), mm(a.rodEmbedmentMm)]
    if (pd && pw) out.plate = `${small(pd)} × ${small(pw)}${pt ? ` × ${small(pt)}` : ''}`
    if (rd) out.rods = `${a.rods?.length ?? 0} × ${small(rd)}`
    if (re) out.embedment = `${small(re)} below plate`
  }
  return out
}

export const methodologyOf = (detail: PadAssemblyDetail): string => padMethodologyOf(detail)
export const CALC_VERSION = PAD_ASSEMBLY_CALC_VERSION
