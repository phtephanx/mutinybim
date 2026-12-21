import { elementClass, elementValueSource, fieldProviderRegistry, type BimElement, type FieldDef, type ModelState, type ParamValue } from '@permitzip/bim-kernel'
import { convert, type UnitCode } from '@permitzip/bim-units'

/** Structural member values surfaced by the Inspector. Project settings and legacy E are intentionally excluded. */
export const STRUCTURAL_MEMBER_SETTING_KEYS = [
  'struct.section',
  'struct.grade',
  'struct.section_behavior',
  'struct.boundary_condition',
  'struct.top_flange_continuously_restrained',
  'struct.bottom_flange_continuously_restrained',
  'struct.unbraced_length',
  'struct.moment_gradient_factor',
  'struct.serviceability.relative_deflection_limit',
  'struct.serviceability.absolute_deflection_limit',
] as const

/** Only these member defaults are offered from this surface; `struct.elastic_modulus` remains a legacy field. */
export const STRUCTURAL_MEMBER_TYPE_SETTING_KEYS = STRUCTURAL_MEMBER_SETTING_KEYS

export interface StructuralMember {
  readonly element: BimElement
  readonly classId: string
}

export interface StructuralMemberField {
  readonly key: (typeof STRUCTURAL_MEMBER_SETTING_KEYS)[number]
  readonly def: FieldDef
  readonly applicable: readonly StructuralMember[]
  readonly excluded: readonly StructuralFieldExclusion[]
}

export interface StructuralFieldExclusion {
  readonly member: StructuralMember
  readonly reason: string
}

export interface StructuralSelectionExclusion {
  readonly id: string
  readonly label: string
  readonly reason: string
}

export interface StructuralMemberSelection {
  readonly members: readonly StructuralMember[]
  readonly fields: readonly StructuralMemberField[]
  readonly excluded: readonly StructuralSelectionExclusion[]
  readonly hasStructuralSelection: boolean
}

export interface StructuralFieldAggregate {
  readonly state: 'common' | 'mixed' | 'unset' | 'not_applicable'
  readonly value: ParamValue | undefined
  readonly applicableCount: number
  readonly selectedCount: number
  readonly notApplicableCount: number
  readonly instanceCount: number
  readonly inheritedCount: number
  readonly unsetCount: number
  readonly overrideCount: number
}

const EDITABLE_VALUE_WRITER = (field: FieldDef): boolean => field.writer.kind === 'command' && field.writer.command === 'set_element_values'

function elementLabel(element: BimElement, id: string): string {
  if ('mark' in element && typeof element.mark === 'string' && element.mark.trim()) return `${element.mark.trim()} (${id})`
  if ('name' in element && typeof element.name === 'string' && element.name.trim()) return `${element.name.trim()} (${id})`
  if ('sectionName' in element && typeof element.sectionName === 'string' && element.sectionName.trim()) return `${element.sectionName.trim()} (${id})`
  return id
}

/** Structural beam/column selection, including an explanation for every excluded selection entry. */
export function structuralMembersOf(model: ModelState, selectedIds: readonly string[]): StructuralMemberSelection {
  const members: StructuralMember[] = []
  const excluded: StructuralSelectionExclusion[] = []
  const seen = new Set<string>()
  const registry = fieldProviderRegistry()
  let hasStructuralSelection = false
  for (const id of selectedIds) {
    if (seen.has(id)) continue
    seen.add(id)
    const element = model.elements[id]
    if (!element) {
      excluded.push({ id, label: id, reason: 'this selected identifier is not present in the current model' })
      continue
    }
    const classId = elementClass(model.elements, element)
    const classRow = classId ? registry.getClass(classId) : undefined
    const structuralClass = classRow?.discipline === 'structure' || classId?.startsWith('struct.') === true
    const memberKind = element.kind === 'beam' || element.kind === 'column'
    if (structuralClass) hasStructuralSelection = true
    if (structuralClass && memberKind && classId) {
      members.push({ element, classId })
      continue
    }
    const reason = structuralClass
      ? `${element.kind} is not a supported beam or column member kind`
      : memberKind
        ? classId ? `class ${classId} is not registered as Structural` : 'no Structural class is assigned'
        : `${element.kind} is not a beam or column member`
    excluded.push({ id, label: elementLabel(element, id), reason })
  }

  // Use registered structural member fields as the catalogue of settings, not only
  // the intersection for this selection. This lets the Inspector explain zero-fit
  // cases (for example, Lb on a precast beam or steel column) instead of hiding them.
  const registeredDefs = new Map<string, FieldDef>()
  for (const classRow of registry.listClasses({ discipline: 'structure' })) {
    for (const key of STRUCTURAL_MEMBER_SETTING_KEYS) {
      const field = registry.field(classRow.id, key)
      if (field && EDITABLE_VALUE_WRITER(field) && !registeredDefs.has(key)) registeredDefs.set(key, field)
    }
  }
  const fields: StructuralMemberField[] = []
  for (const key of STRUCTURAL_MEMBER_SETTING_KEYS) {
    const def = registeredDefs.get(key)
    if (!def) continue
    const applicable: StructuralMember[] = []
    const fieldExclusions: StructuralFieldExclusion[] = []
    for (const member of members) {
      const registered = registry.field(member.classId, key)
      if (registered && EDITABLE_VALUE_WRITER(registered)) {
        applicable.push(member)
      } else {
        const reason = registered ? `${def.label} is not editable for class ${member.classId}` : `class ${member.classId} does not define ${def.label}`
        fieldExclusions.push({ member, reason })
      }
    }
    fields.push({ key, def, applicable, excluded: fieldExclusions })
  }
  return { members, fields, excluded, hasStructuralSelection }
}

/** Resolves the instance-over-type contract for one selected value. */
export function aggregateStructuralField(model: ModelState, members: readonly StructuralMember[], selectedCount: number, key: string): StructuralFieldAggregate {
  const registry = fieldProviderRegistry()
  const applicable = members.filter((member) => registry.field(member.classId, key) !== undefined)
  const sources = applicable.map(({ element }) => elementValueSource(model.elements, element, key))
  const values = sources.map((source) => source.value)
  const first = values[0]
  const same = values.every((value) => value === first)
  const hasUnset = values.some((value) => value === undefined)
  const allUnset = values.every((value) => value === undefined)
  const state: StructuralFieldAggregate['state'] = applicable.length === 0
    ? 'not_applicable'
    : allUnset
      ? 'unset'
      : same && !hasUnset
        ? 'common'
        : 'mixed'
  const instanceCount = sources.filter((source) => source.from === 'instance').length
  const inheritedCount = sources.filter((source) => source.from === 'type').length
  const unsetCount = sources.filter((source) => source.from === null).length
  return {
    state,
    value: state === 'common' ? first : undefined,
    applicableCount: applicable.length,
    selectedCount,
    notApplicableCount: selectedCount - applicable.length,
    instanceCount,
    inheritedCount,
    unsetCount,
    overrideCount: sources.filter((source) => source.from === 'instance' && source.overridesType).length,
  }
}

export function aggregateSourceWords(aggregate: StructuralFieldAggregate): string {
  const words = [
    aggregate.instanceCount > 0 ? `${aggregate.instanceCount} member value${aggregate.instanceCount === 1 ? '' : 's'}` : null,
    aggregate.inheritedCount > 0 ? `${aggregate.inheritedCount} inherited` : null,
    aggregate.unsetCount > 0 ? `${aggregate.unsetCount} unset` : null,
  ].filter((v): v is string => v !== null)
  if (words.length === 0) return 'No applicable members'
  if (words.length === 1) {
    if (aggregate.overrideCount > 0) return `${words[0]} (${aggregate.overrideCount} override${aggregate.overrideCount === 1 ? '' : 's'})`
    if (aggregate.inheritedCount > 0) return `${words[0]} from type`
  }
  return `Sources vary: ${words.join(', ')}`
}

export function validateStructuralMemberValue(field: FieldDef, value: ParamValue | null): string | null {
  if (value === null) return null
  if (field.valueType === 'choice') {
    if (typeof value !== 'string' || !(field.choices ?? []).includes(value)) return `Choose a listed ${field.label.toLowerCase()}.`
  } else if (field.valueType === 'boolean') {
    if (typeof value !== 'boolean') return `${field.label} must be Yes or No.`
  } else if (field.valueType === 'quantity') {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return `${field.label} must be a finite positive value${field.unit ? ` in ${field.unit}` : ''}.`
  } else {
    return `${field.label} is not an editable structural setting.`
  }
  return null
}

/** Convert a displayed numeric value to the field's declared stored unit and validate it. */
export function structuralQuantityValue(field: FieldDef, input: string, displayUnit: UnitCode): { readonly value?: number; readonly error?: string } {
  const numeric = Number(input.trim())
  if (input.trim() === '' || !Number.isFinite(numeric)) return { error: `${field.label} needs a finite number.` }
  if (!field.unit) return { error: `${field.label} has no declared unit.` }
  let value: number
  try {
    value = convert(numeric, displayUnit, field.unit as UnitCode)
  } catch {
    return { error: `${displayUnit} is not compatible with ${field.unit}.` }
  }
  const error = validateStructuralMemberValue(field, value)
  return error ? { error } : { value }
}
