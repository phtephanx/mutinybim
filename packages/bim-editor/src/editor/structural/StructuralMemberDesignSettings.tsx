'use client'

import { displayProfileOf, elementValueSource, MAX_EDIT_BATCH_STEPS, MAX_ELEMENT_IDS_PER_EDIT, unitSystemOf, type EditBatchCommand, type ElementTypeElement, type FieldDef, type ModelState, type ParamValue } from '@permitzip/bim-kernel'
import { convert, displayUnit, type UnitCode } from '@permitzip/bim-units'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Alert, AlertDescription } from '../../ui/alert'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSet } from '../../ui/field'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Separator } from '../../ui/separator'
import { EditTypeDialog } from '../architecture/EditTypeDialog'
import type { SubmitCommand } from '../views-sheets/types'
import {
  aggregateSourceWords,
  aggregateStructuralField,
  STRUCTURAL_MEMBER_TYPE_SETTING_KEYS,
  structuralMembersOf,
  structuralQuantityValue,
  validateStructuralMemberValue,
  type StructuralMemberField,
} from './member-settings'

const UNSET = '__unset__'
const MIXED = '__mixed_values__'
const INSPECTOR_BLOCKED = "Live editing isn't connected, so changes can't be saved"

interface Props {
  readonly model: ModelState
  /** IDs from the existing Inspector selection. Non-structural and unsupported members are counted but never edited. */
  readonly selectedIds: readonly string[]
  readonly canEdit: boolean
  readonly onSubmit: SubmitCommand
}

function safeId(key: string): string {
  return `structural-setting-${key.replace(/[^a-z0-9]+/gi, '-')}`
}

function displayUnitFor(model: ModelState, field: FieldDef): UnitCode | null {
  if (field.valueType !== 'quantity' || !field.kind || !field.unit) return null
  if (field.key === 'struct.serviceability.absolute_deflection_limit' && unitSystemOf(model) === 'imperial') return 'in'
  return displayUnit(field.kind, displayProfileOf(unitSystemOf(model)))
}

function displayedNumber(model: ModelState, field: FieldDef, value: ParamValue | undefined): string {
  if (typeof value !== 'number') return ''
  const from = field.unit as UnitCode | undefined
  const to = displayUnitFor(model, field)
  if (!from || !to) return String(value)
  const converted = convert(value, from, to)
  return String(Math.round(converted * 100_000) / 100_000)
}

function visibleUnit(model: ModelState, field: FieldDef): string | null {
  const unit = displayUnitFor(model, field)
  return unit && unit !== '1' ? unit : null
}

function uniqueTypes(model: ModelState, fields: readonly StructuralMemberField[]): ElementTypeElement[] {
  const typeIds = new Set<string>()
  for (const field of fields) for (const { element } of field.applicable) {
    if ('typeId' in element && typeof element.typeId === 'string') typeIds.add(element.typeId)
  }
  return [...typeIds].flatMap((id) => {
    const type = model.elements[id]
    return type?.kind === 'element_type' ? [type] : []
  })
}

function sourceDescription(aggregate: ReturnType<typeof aggregateStructuralField>): string {
  return aggregateSourceWords(aggregate)
}

function fieldValue(field: FieldDef, raw: string): ParamValue | null | undefined {
  if (raw === UNSET) return null
  if (field.valueType === 'boolean') {
    if (raw === 'true') return true
    if (raw === 'false') return false
    return undefined
  }
  if (field.valueType === 'choice') return raw === MIXED ? undefined : raw
  if (field.valueType !== 'quantity') return undefined
  return undefined
}

function choiceValue(field: FieldDef, value: ParamValue | undefined): string {
  if (value === undefined) return UNSET
  if (field.valueType === 'boolean' && typeof value === 'boolean') return value ? 'true' : 'false'
  return typeof value === 'string' ? value : UNSET
}

function SectionChoice({
  field,
  value,
  placeholder,
  disabled,
  onChange,
}: {
  readonly field: FieldDef
  readonly value: string
  readonly placeholder: string
  readonly disabled: boolean
  readonly onChange: (value: string) => void
}): ReactNode {
  const [query, setQuery] = useState(value === UNSET || value === MIXED ? '' : value)
  useEffect(() => setQuery(value === UNSET || value === MIXED ? '' : value), [value])
  const options = useMemo(() => {
    const choices = field.choices ?? []
    if (!query.trim()) return choices.slice(0, 60)
    const lower = query.trim().toLowerCase()
    return choices.filter((choice) => choice.toLowerCase().includes(lower)).slice(0, 60)
  }, [field.choices, query])
  const listId = `section-choices-${safeId(field.key ?? field.path)}`
  return (
    <div className="flex flex-col gap-2">
      <Input
        aria-label={field.label}
        list={listId}
        value={query}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => {
          setQuery(event.target.value)
          onChange(event.target.value)
        }}
      />
      <datalist id={listId}>
        {options.map((choice) => <option key={choice} value={choice} />)}
      </datalist>
      {value !== UNSET && value !== MIXED && query === value ? null : <span className="text-xs text-muted-foreground">Enter an exact section designation from the registered catalogue.</span>}
    </div>
  )
}

function SettingRow({
  model,
  field,
  members,
  selectedCount,
  canEdit,
  draft,
  onDraft,
  onApply,
  onClear,
  onProblem,
}: {
  readonly model: ModelState
  readonly field: StructuralMemberField
  readonly members: Parameters<typeof aggregateStructuralField>[1]
  readonly selectedCount: number
  readonly canEdit: boolean
  readonly draft: string | undefined
  readonly onDraft: (value: string) => void
  readonly onApply: (value: ParamValue) => void
  readonly onClear: () => void
  readonly onProblem: (message: string | null) => void
}) {
  const def = field.def
  const aggregate = aggregateStructuralField(model, members, selectedCount, field.key)
  const id = safeId(field.key)
  const initial = aggregate.state === 'common' ? aggregate.value : undefined
  const mixed = aggregate.state === 'mixed'
  const currentDraft = draft ?? (mixed
    ? MIXED
    : def.valueType === 'quantity'
      ? displayedNumber(model, def, initial)
      : choiceValue(def, initial))
  const disabled = !canEdit
  const unit = visibleUnit(model, def)
  const label = unit ? `${def.label} (${unit})` : def.label
  const description = sourceDescription(aggregate)

  const apply = () => {
    if (def.valueType === 'quantity') {
      const displayUnitCode = displayUnitFor(model, def)
      if (!displayUnitCode) {
        onProblem(`${def.label} has no display unit.`)
        return
      }
      const parsed = structuralQuantityValue(def, currentDraft, displayUnitCode)
      if (parsed.error || parsed.value === undefined) {
        onProblem(parsed.error ?? `${def.label} is not a valid quantity.`)
        return
      }
      onProblem(null)
      onApply(parsed.value)
      return
    }
    const parsed = fieldValue(def, currentDraft)
    if (parsed === undefined || parsed === null) {
      onProblem(parsed === null ? null : `${def.label} needs a value. Use the clear action to restore type inheritance.`)
      return
    }
    const error = validateStructuralMemberValue(def, parsed)
    if (error) {
      onProblem(error)
      return
    }
    onProblem(null)
    onApply(parsed)
  }

  return (
    <div className="flex flex-col gap-2" data-testid={id} data-state={aggregate.state}>
      <Field>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {def.valueType === 'quantity' ? (
          <Input
            id={id}
            inputMode="decimal"
            value={currentDraft === UNSET || currentDraft === MIXED ? '' : currentDraft}
            placeholder={mixed ? 'Mixed' : aggregate.state === 'unset' ? 'Unset' : undefined}
            disabled={disabled}
            onChange={(event) => onDraft(event.target.value)}
          />
        ) : def.key === 'struct.section' ? (
          <SectionChoice field={def} value={currentDraft} placeholder={mixed ? 'Mixed' : 'Search catalogue sections'} disabled={disabled} onChange={onDraft} />
        ) : (
          <Select value={currentDraft === MIXED ? MIXED : currentDraft} disabled={disabled} onValueChange={onDraft}>
            <SelectTrigger id={id} aria-label={label}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {mixed ? <SelectItem value={MIXED} disabled>Mixed</SelectItem> : null}
                <SelectItem value={UNSET}>Unset</SelectItem>
                {def.valueType === 'boolean' ? (
                  <>
                    <SelectItem value="true">Yes</SelectItem>
                    <SelectItem value="false">No</SelectItem>
                  </>
                ) : (def.choices ?? []).map((choice) => <SelectItem key={choice} value={choice}>{choice}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}
        {def.description ? <FieldDescription>{def.description}</FieldDescription> : null}
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground" data-testid={`${id}-source`}>{description}</span>
        <p className="text-xs text-muted-foreground" data-testid={`${id}-applicability`}>
          {field.applicable.length === 0
            ? `No selected structural members support ${def.label}.`
            : `Applicable to ${field.applicable.length} of ${selectedCount} selected structural member${selectedCount === 1 ? '' : 's'}.`}
        </p>
        {field.excluded.length > 0 ? (
          <ul className="text-xs text-muted-foreground" data-testid={`${id}-excluded-members`}>
            {field.excluded.map(({ member, reason }) => <li key={member.element.id}>{member.element.id}: {reason}.</li>)}
          </ul>
        ) : null}
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={disabled || field.applicable.length === 0 || currentDraft === '' || currentDraft === UNSET || currentDraft === MIXED} onClick={apply}>
            Apply to {aggregate.applicableCount} member{aggregate.applicableCount === 1 ? '' : 's'}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={disabled || field.applicable.length === 0} onClick={onClear}>
            Use type default
          </Button>
        </div>
      </div>
    </div>
  )
}

/** One or many selected structural members, using registered pack fields and the kernel's existing type inheritance/edit command. */
export function StructuralMemberDesignSettings({ model, selectedIds, canEdit, onSubmit }: Props): ReactNode {
  const { members, fields, excluded, hasStructuralSelection } = useMemo(() => structuralMembersOf(model, selectedIds), [model, selectedIds])
  const selectionCount = new Set(selectedIds).size
  const signature = useMemo(() => JSON.stringify({
    units: unitSystemOf(model),
    ids: [...new Set(selectedIds)].sort(),
    values: fields.flatMap(({ key, applicable }) => applicable.map(({ element }) => {
      const source = elementValueSource(model.elements, element, key)
      return [element.id, key, source.value, source.from, source.overridesType]
    })),
  }), [fields, model, selectedIds])
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [editingTypeId, setEditingTypeId] = useState<string | null>(null)
  const types = useMemo(() => uniqueTypes(model, fields), [model, fields])

  useEffect(() => {
    setDrafts({})
    setProblem(null)
    setDone(null)
  }, [signature])

  if (!hasStructuralSelection) return null

  const exclusions = excluded.length > 0 ? (
    <div className="rounded border border-warning-300 bg-warning-50 p-2 text-xs" role="status" data-testid="structural-selection-exclusions">
      <p className="font-medium">{excluded.length} selected element{excluded.length === 1 ? '' : 's'} excluded from structural member settings</p>
      <ul>
        {excluded.map((item) => <li key={item.id}>{item.label}: {item.reason}.</li>)}
      </ul>
    </div>
  ) : null

  if (members.length === 0 || fields.length === 0) {
    return (
      <section className="flex min-w-0 flex-col gap-3" aria-label="Structural member design settings" data-testid="structural-member-design-settings">
        <Separator />
        <h3 className="text-sm font-medium">Structural member design settings</h3>
        <p role="status">No selected structural beam or column supports these settings.</p>
        {exclusions}
      </section>
    )
  }

  const saveValue = (field: StructuralMemberField, value: ParamValue | null, clear = false) => {
    const validation = clear ? null : validateStructuralMemberValue(field.def, value)
    if (validation) {
      setProblem(validation)
      setDone(null)
      return
    }
    const ids = field.applicable.map(({ element }) => element.id)
    const label = `Set ${field.def.label} for ${ids.length} structural member${ids.length === 1 ? '' : 's'}`
    const values: Record<string, ParamValue | null> = { [field.key]: value }
    const limit = MAX_EDIT_BATCH_STEPS * MAX_ELEMENT_IDS_PER_EDIT
    if (ids.length > limit) {
      setProblem(`Select at most ${limit} applicable members for one edit.`)
      setDone(null)
      return
    }
    // One history entry, even when the selection exceeds a single command's id limit.
    const commands: EditBatchCommand['commands'] = []
    for (let i = 0; i < ids.length; i += MAX_ELEMENT_IDS_PER_EDIT) {
      commands.push({ type: 'set_element_values', elementIds: ids.slice(i, i + MAX_ELEMENT_IDS_PER_EDIT), values })
    }
    const result = onSubmit(commands.length === 1 && commands[0] ? commands[0] : { type: 'batch_edits', label, commands }, label)
    setProblem(result)
    setDone(result ? null : `${field.def.label} ${clear ? 'cleared to the type default' : 'applied'} for ${ids.length} member${ids.length === 1 ? '' : 's'}.`)
    if (!result) setDrafts((old) => {
      const { [field.key]: _saved, ...remaining } = old
      return remaining
    })
  }

  const openType = editingTypeId ? model.elements[editingTypeId] : undefined
  const allowedKeys = STRUCTURAL_MEMBER_TYPE_SETTING_KEYS as readonly string[]
  const validateTypeValues = (values: Readonly<Record<string, ParamValue | null>>): string | null => {
    for (const [key, value] of Object.entries(values)) {
      if (value === null) continue
      const def = fields.find((field) => field.def.key === key)?.def
      if (!def) continue
      const error = validateStructuralMemberValue(def, value)
      if (error) return error
    }
    return null
  }

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label="Structural member design settings" data-testid="structural-member-design-settings">
      <Separator />
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Structural member design settings</h3>
        <Badge variant="outline">{members.length} applicable</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {selectionCount} selected · {members.length} structural beam/column{members.length === 1 ? '' : 's'} included. Values are explicit member inputs; geometry does not supply restraint or design assumptions.
      </p>
      {exclusions}
      <FieldSet disabled={!canEdit}>
        <FieldGroup className="gap-4">
          {fields.map((field) => (
            <SettingRow
              key={field.def.key}
              model={model}
              field={field}
              members={members}
              selectedCount={members.length}
              canEdit={canEdit}
              draft={drafts[field.key]}
              onDraft={(value) => {
                setDrafts((old) => ({ ...old, [field.key]: value }))
                setProblem(null)
                setDone(null)
              }}
              onApply={(value) => saveValue(field, value)}
              onClear={() => saveValue(field, null, true)}
              onProblem={(message) => {
                setProblem(message)
                setDone(null)
              }}
            />
          ))}
        </FieldGroup>
      </FieldSet>
      {problem ? <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert> : null}
      {done ? <p role="status" className="text-xs text-muted-foreground">{done}</p> : null}
      {!canEdit ? <p className="text-xs text-muted-foreground">{INSPECTOR_BLOCKED}</p> : null}
      <div className="flex flex-col gap-1.5" data-testid="structural-type-defaults">
        <span className="text-xs font-medium">Type defaults</span>
        {types.length > 0 ? types.map((type) => (
          <Button key={type.id} type="button" size="sm" variant="outline" className="justify-start" disabled={!canEdit} onClick={() => setEditingTypeId(type.id)}>
            Edit {type.name} defaults
          </Button>
        )) : <p className="text-xs text-muted-foreground">No selected member has a model type. Member values can still be set individually or in this selection.</p>}
        {types.length > 0 ? <p className="text-xs text-muted-foreground">Type edits affect every member using that type. The type editor here exposes structural member fields only.</p> : null}
      </div>
      {openType?.kind === 'element_type' ? (
        <EditTypeDialog
          model={model}
          type={openType}
          submit={onSubmit}
          editBlocked={canEdit ? null : INSPECTOR_BLOCKED}
          allowedKeys={allowedKeys}
          allowUnsetBooleans
          validateValues={validateTypeValues}
          onClose={() => setEditingTypeId(null)}
        />
      ) : null}
    </section>
  )
}
