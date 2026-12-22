'use client'

import { useState } from 'react'
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react'
import type { Command, ModelState, ParamValue, PartInstance, PartTypeDefinition } from '@permitzip/bim-kernel'
import {
  CONTROL_POINT_PARAMETER_SET,
  CONTROL_POINT_TYPES,
  CREATE_CONTROL_POINTS,
  POINT,
  controlName,
  controlsIndexOf,
  deviceText,
  isHardwarePoint,
  starterPointsOf,
  type ControlPointInput,
  type ResolvedControlPoint,
} from '@permitzip/bim-pack-mechanical'
import { Button } from '../../ui/button'
import { ConfirmAction } from '../../ui/confirm-action'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '../../ui/field'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { Switch } from '../../ui/switch'
import { newElementId } from '../placement'

/** Setting either says the point is trended. */
const SAMPLING: ReadonlySet<string> = new Set([POINT.trendInterval, POINT.trendChange])

type Submit = (command: Command, label?: string) => string | null

const NONE = '__none__'
const WHOLE = '__whole__'
const BLOCKED = "Live editing isn't connected, so changes can't be saved"
/** Part categories a control point usually belongs to; any part that already has a point shows the section too. */
const CONTROLLED = new Set(['mechanical_equipment', 'air_terminal', 'duct_accessory', 'pipe_accessory', 'electrical_equipment', 'electrical_device'])

function storedOf(model: ModelState, id: string): Readonly<Record<string, unknown>> {
  const el: object | undefined = model.elements[id]
  const values: unknown = el && 'values' in el ? el.values : undefined
  return typeof values === 'object' && values !== null ? { ...values } : {}
}

/** One point's own values: the same parameters a points list cell edits. Saves the ones that changed as one undo step. */
export function ControlPointEditor({ model, resolved, canEdit, onCommand }: { readonly model: ModelState; readonly resolved: ResolvedControlPoint; readonly canEdit: boolean; readonly onCommand: Submit }) {
  const { point } = resolved
  const stored = storedOf(model, point.id)
  const [draft, setDraft] = useState<Readonly<Record<string, string | boolean>>>({})
  const [error, setError] = useState<string | null>(null)
  const parameters = CONTROL_POINT_PARAMETER_SET.parameters
  const was = (key: string): string | boolean => {
    const v = stored[key]
    return typeof v === 'number' ? String(v) : typeof v === 'boolean' || typeof v === 'string' ? v : ''
  }
  const now = (key: string): string | boolean => draft[key] ?? was(key)
  const set = (key: string, v: string | boolean) => setDraft((d) => ({ ...d, [key]: v, ...(SAMPLING.has(key) && v !== '' ? { [POINT.trend]: true } : {}) }))
  const changes = Object.entries(draft).filter(([key, v]) => v !== (typeof v === 'boolean' && was(key) === '' ? false : was(key)))
  const save = (e: React.FormEvent) => {
    e.preventDefault()
    const values: Record<string, ParamValue | null> = {}
    for (const [key, v] of changes) {
      const text = typeof v === 'string' ? v.trim() : null
      const isNumber = parameters.some((p) => p.key === key && p.valueType === 'quantity')
      values[key] = text === null ? v : text === '' ? null : isNumber ? Number(text) : text
    }
    const refusal = onCommand({ type: 'set_element_values', elementIds: [point.id], values }, `change control point ${point.tag}`)
    setError(refusal)
    if (refusal === null) setDraft({})
  }
  return (
    <form onSubmit={save} className="flex flex-col gap-2" data-testid={`control-point-editor-${point.id}`}>
      <FieldGroup className="grid grid-cols-2 gap-2">
        {parameters.map((p) => {
          const id = `cp-${point.id}-${p.key}`
          const value = now(p.key)
          return (
            <Field key={p.key}>
              <FieldLabel htmlFor={id} className="text-xs" title={p.description}>
                {p.label}
                {p.unit === 's' ? ' (s)' : ''}
              </FieldLabel>
              {p.valueType === 'boolean' ? (
                <Switch id={id} checked={value === true} onCheckedChange={(on) => set(p.key, on)} disabled={!canEdit} />
              ) : p.choices ? (
                <Select value={value === '' ? NONE : String(value)} onValueChange={(v) => set(p.key, v === NONE ? '' : v)} disabled={!canEdit}>
                  <SelectTrigger id={id} size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={NONE}>Not set</SelectItem>
                      {p.choices.map((c) => (
                        <SelectItem key={c} value={c}>
                          {c}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              ) : (
                <Input id={id} type={p.valueType === 'quantity' ? 'number' : 'text'} min={0} step="any" value={String(value)} maxLength={p.maxLength} onChange={(e) => set(p.key, e.target.value)} disabled={!canEdit} />
              )}
            </Field>
          )
        })}
      </FieldGroup>
      {error && (
        <FieldDescription className="text-xs text-danger-600" role="alert">
          {error}
        </FieldDescription>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!canEdit || changes.length === 0} title={canEdit ? undefined : BLOCKED}>
          Save point
        </Button>
        <ConfirmAction
          title={`Delete ${point.tag} ${point.name}?`}
          description="It leaves the schematic and every points list. A point interlocked to it is then reported as missing its source. Undo brings it back."
          confirmLabel="Delete"
          destructive
          onConfirm={() => setError(onCommand({ type: 'delete_elements', ids: [point.id], policy: 'disconnect' }, `delete control point ${point.tag}`))}
        >
          <Button type="button" variant="outline" size="sm" disabled={!canEdit} title={canEdit ? undefined : BLOCKED} data-testid={`control-point-delete-${point.id}`}>
            <Trash2 data-icon="inline-start" />
            Delete point
          </Button>
        </ConfirmAction>
      </div>
    </form>
  )
}

/** Where a point lands, in one line: "Wired to RP-1 IN-3" or "Network AV:12 on RTU-1". */
function landing(model: ModelState, r: ResolvedControlPoint): string {
  const at = r.controller ? controlName(model.elements, r.controller.id) : 'no controller'
  if (!isHardwarePoint(r.point.type)) return `Network${r.point.network ? ` ${r.point.network}` : ''} on ${at}`
  return `Wired to ${at}${r.point.terminal ? ` ${r.point.terminal}` : ''}`
}

/** The selected point itself: picked by its tag on the schematic or its row on a points list. */
export function ControlPointSection({ model, elementId, canEdit, onCommand }: { readonly model: ModelState; readonly elementId: string; readonly canEdit: boolean; readonly onCommand: Submit }) {
  const resolved = controlsIndexOf(model.elements).byId.get(elementId)
  if (!resolved) return null
  return (
    <FieldSet data-testid="control-point-section">
      <FieldLegend variant="label">Control point</FieldLegend>
      <FieldDescription className="text-xs">
        {deviceText(model.elements, resolved)} · {landing(model, resolved)}
      </FieldDescription>
      <Problems resolved={resolved} />
      <ControlPointEditor model={model} resolved={resolved} canEdit={canEdit} onCommand={onCommand} />
    </FieldSet>
  )
}

function Problems({ resolved }: { readonly resolved: ResolvedControlPoint }) {
  return resolved.problems.map((p) => (
    <FieldDescription key={p.kind} className="text-xs text-danger-600">
      {p.message}
    </FieldDescription>
  ))
}

/**
 * A placed device's control points: add, change and delete them where the
 * device is. The schematic and every points list draw the same records.
 */
export function ControlPointsFields({ model, part, type, canEdit, onCommand }: { readonly model: ModelState; readonly part: PartInstance; readonly type: PartTypeDefinition; readonly canEdit: boolean; readonly onCommand: Submit }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ControlPointInput['type']>('BI')
  const [sectionId, setSectionId] = useState(WHOLE)
  const [error, setError] = useState<string | null>(null)
  const points = controlsIndexOf(model.elements).points.filter((r) => r.point.hostId === part.id)
  if (points.length === 0 && !CONTROLLED.has(type.category) && !type.sections?.length) return null
  const sections = (type.sections ?? []).filter((s) => s.role !== 'controls')
  const usual = points.length === 0 ? starterPointsOf(model.elements, part) : []
  const device = part.mark || type.typeName

  const create = (inputs: readonly ControlPointInput[], label: string): boolean => {
    const command: object = { type: CREATE_CONTROL_POINTS, points: inputs }
    const refusal = onCommand(command as Command, label) // the Mechanical add-on's own command; the kernel checks it
    setError(refusal)
    return refusal === null
  }
  const add = (e: React.FormEvent) => {
    e.preventDefault()
    const id = newElementId('cpt')
    if (!create([{ id, hostId: part.id, name: name.trim(), type: kind, ...(sectionId === WHOLE ? {} : { sectionId }) }], `add control point ${name.trim()}`)) return
    setName('')
    setAdding(false)
    setOpenId(id)
  }

  return (
    <FieldSet data-testid="part-control-points">
      <FieldLegend variant="label">Control points</FieldLegend>
      <div className="flex flex-col gap-1">
        {points.map((r) => {
          const open = openId === r.point.id
          return (
            <div key={r.point.id} className="flex flex-col gap-1">
              <Button type="button" variant="ghost" size="sm" className="h-auto justify-start py-1 text-left whitespace-normal" aria-expanded={open} onClick={() => setOpenId(open ? null : r.point.id)} data-testid={`control-point-${r.point.id}`}>
                {open ? <ChevronDown data-icon="inline-start" /> : <ChevronRight data-icon="inline-start" />}
                <span className="flex min-w-0 flex-col">
                  <span className="text-xs font-medium">
                    {r.point.tag} · {r.point.type} · {r.point.name}
                  </span>
                  <span className="text-xs text-muted-foreground">{landing(model, r)}</span>
                </span>
              </Button>
              <Problems resolved={r} />
              {open && <ControlPointEditor model={model} resolved={r} canEdit={canEdit} onCommand={onCommand} />}
            </div>
          )
        })}
      </div>
      {adding ? (
        <form onSubmit={add} className="flex flex-col gap-2" data-testid="control-point-add-form">
          <Field>
            <FieldLabel htmlFor={`cp-new-name-${part.id}`} className="text-xs">
              Point name
            </FieldLabel>
            <Input id={`cp-new-name-${part.id}`} value={name} placeholder="Supply fan proof" maxLength={120} onChange={(e) => setName(e.target.value)} disabled={!canEdit} />
          </Field>
          <FieldGroup className="grid grid-cols-2 gap-2">
            <Field>
              <FieldLabel htmlFor={`cp-new-type-${part.id}`} className="text-xs">
                Point type
              </FieldLabel>
              <Select value={kind} onValueChange={(v) => setKind(CONTROL_POINT_TYPES.find((t) => t === v) ?? kind)} disabled={!canEdit}>
                <SelectTrigger id={`cp-new-type-${part.id}`} size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {CONTROL_POINT_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            {sections.length > 0 && (
              <Field>
                <FieldLabel htmlFor={`cp-new-section-${part.id}`} className="text-xs">
                  Belongs to
                </FieldLabel>
                <Select value={sectionId} onValueChange={setSectionId} disabled={!canEdit}>
                  <SelectTrigger id={`cp-new-section-${part.id}`} size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={WHOLE}>The whole {device}</SelectItem>
                      {sections.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            )}
          </FieldGroup>
          <FieldDescription className="text-xs">AI, AO, BI and BO are wired to a terminal. AV, BV and MSV come over the network.</FieldDescription>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={!canEdit || name.trim() === ''}>
              Add
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={!canEdit} title={canEdit ? undefined : BLOCKED} onClick={() => setAdding(true)} data-testid="control-point-add">
            <Plus data-icon="inline-start" />
            Add point
          </Button>
          {usual.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canEdit}
              title={canEdit ? 'One for each fan, damper, coil and sensor its type has; setpoints and terminals stay blank' : BLOCKED}
              onClick={() => create(usual.map(({ key: _key, ...p }) => ({ ...p, id: newElementId('cpt'), hostId: part.id })), `add ${usual.length} control points to ${device}`)}
              data-testid="control-point-add-usual"
            >
              Add its usual {usual.length}
            </Button>
          )}
        </div>
      )}
      {error && (
        <FieldDescription className="text-xs text-danger-600" role="alert">
          {error}
        </FieldDescription>
      )}
    </FieldSet>
  )
}
