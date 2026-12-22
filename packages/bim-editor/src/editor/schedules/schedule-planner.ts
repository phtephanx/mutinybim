import { commandSchema, displayProfileOf, scheduleColumnPin, type Command, type ModelState, type ScheduleDefinitionV2, type UnitSystem } from '@permitzip/bim-kernel'
import { beginScheduleEdits, ScheduleDefinitionError, scheduleProfile, V1_SCHEDULE_PROFILE_ID, type RowSet, type ScheduleSession } from '@permitzip/bim-kernel/schedules'
import { pinnedForProfile, PROFILE_US_FEET_INCHES, type DisplayProfile } from '@permitzip/bim-units'
import { createScheduleUnits, type ColumnDisplay, type ScheduleUnits } from '@permitzip/bim-schedules-ui'
import { activePackSet, withModelPacks, type PackSet } from '@permitzip/bim-kernel/packs'
import { viewScheduleDefinition } from '../../contracts/bim/schedules/view-definition'
import { openModelSchedule, type CellCommandPlanner, type CellEditBatch, type CellRef, type CellRefusal, type GroupedRowImpact, type TypeScopeImpact } from '@permitzip/bim-sync'

/**
 * Turns schedule grid edits into model commands for `SyncScheduleConnection`.
 * Each cell goes through the kernel's own `session.planEdit` (the field's
 * writer), run on this browser's copy of the model with the same definition
 * the model server evaluates, so a row key here is the row key on the wire.
 * Everything a batch produces is sent as one command, so it saves and undoes
 * as one step.
 */

export const SEVERAL_COMMANDS_NOT_YET =
  "Changes to several items at once can't be saved as one step yet. Change one cell at a time for now."
export const CHILD_ROWS_NOT_EDITABLE = "Served items are changed on their own rows. Open their schedule or select them in the model."

export { viewScheduleDefinition }

/**
 * The display profile the schedule grid shows cells in. A profile the schedule
 * names wins; one that names none shows the model's units (millimetres in a
 * metric model). A v1 schedule keeps the feet and inches the grid always
 * showed it in.
 */
export function scheduleGridProfile(definition: ScheduleDefinitionV2 | null, units: UnitSystem): DisplayProfile {
  if (!definition) return displayProfileOf(units)
  if (definition.display.profile === V1_SCHEDULE_PROFILE_ID) return PROFILE_US_FEET_INCHES
  return scheduleProfile(definition, units)
}

/**
 * The units the schedule grid formats, heads and parses cells with, on `scheduleGridProfile`. A column the
 * schedule gives a unit shows in that unit. Otherwise a quantity shows in the profile's unit for its kind,
 * and only a kind the profile leaves out shows in the field's own unit (the rule the sheet prints by): the
 * engine also puts a field's own unit, such as `ft` on a run length or `W` on a nameplate rating,
 * on the column, and on a metric model that is where the value is read from, not how it is shown.
 * On the US feet-and-inches profile the grid keeps showing a field in its own unit, as it always has.
 */
export function scheduleGridUnits(definition: ScheduleDefinitionV2 | null, units: UnitSystem): ScheduleUnits {
  const profile = scheduleGridProfile(definition, units)
  if (profile === PROFILE_US_FEET_INCHES) return createScheduleUnits(profile)
  return createScheduleUnits(profile, (column): ColumnDisplay => {
    const def = definition?.columns.find((c) => c.id === column.id)
    const kind = column.quantityKind
    // The unit the definition pins, as the sheet prints it: one from the other system reads as its pair (`ft` is `m` here).
    const pin = scheduleColumnPin(def, column.unit)
    const pinned = pin && kind ? pinnedForProfile(pin, def?.precision, kind, profile) : undefined
    // A sub-list column can share a top-level column's id; it carries the definition's unit only if it is that column.
    if (pinned && (pin === column.unit || pinned.unit === column.unit)) {
      const precision = pinned.precision ?? column.precision
      return { unit: pinned.unit, ...(precision ? { precision } : {}) }
    }
    const unit = kind && profile.kinds[kind] ? undefined : column.unit
    return { ...(unit ? { unit } : {}), ...(column.precision ? { precision: column.precision } : {}) }
  })
}

/** Many set_parameters on the same element and scope merge into one; anything else needs a batch. */
function mergeParameterWrites(commands: readonly Command[]): Command[] {
  const out: Command[] = []
  for (const c of commands) {
    const last = out.find((o) => o.type === 'set_parameters' && c.type === 'set_parameters' && o.id === c.id && o.scope === c.scope)
    if (last && last.type === 'set_parameters' && c.type === 'set_parameters') {
      out[out.indexOf(last)] = {
        ...last,
        ...(c.mark !== undefined ? { mark: c.mark } : {}),
        ...(last.values || c.values ? { values: { ...last.values, ...c.values } } : {}),
      }
    } else out.push(c)
  }
  return out
}

/**
 * One command for the whole batch: itself when there is one, otherwise the
 * kernel's model-edit batch when this kernel has one. Null with no batch.
 */
export function combineCommands(commands: readonly Command[], label: string): Command | null {
  const merged = mergeParameterWrites(commands)
  if (merged.length === 1) return merged[0] ?? null
  const batch = commandSchema.safeParse({ type: 'batch_edits', label, commands: merged })
  return batch.success ? batch.data : null
}

function refusal(cell: CellRef, reason: string): CellRefusal {
  return { rowKey: cell.rowKey, columnId: cell.columnId, ...(cell.parent ? { parent: cell.parent } : {}), reason }
}

export interface KernelPlannerOptions {
  /** The model as this person sees it now (their unsaved edits included). */
  readonly model: () => ModelState | null
}

export class KernelCellPlanner implements CellCommandPlanner {
  private cache: { model: ModelState; viewId: string; revision: number; definition: ScheduleDefinitionV2; packs: PackSet; session: ScheduleSession } | null = null

  constructor(private readonly options: KernelPlannerOptions) {}

  /** One engine session per model revision, view and pack set: preview and save share it. */
  private session(model: ModelState, rows: RowSet): ScheduleSession | string {
    const definition = viewScheduleDefinition(model, rows.viewId)
    if (!definition) return 'This schedule is no longer in the model.'
    const packs = activePackSet()
    const hit = this.cache
    if (hit && hit.model === model && hit.viewId === rows.viewId && hit.revision === rows.revision && hit.definition === definition && hit.packs === packs) return hit.session
    try {
      const session = openModelSchedule(model, definition, { viewId: rows.viewId, revision: rows.revision })
      this.cache = { model, viewId: rows.viewId, revision: rows.revision, definition, packs, session }
      return session
    } catch (err) {
      if (err instanceof ScheduleDefinitionError) return err.problems.map((p) => p.message).join(' ')
      console.error('[KernelCellPlanner] opening the schedule for an edit failed', { viewId: rows.viewId, err })
      return "This schedule couldn't be read for editing. Reload the page and try again."
    }
  }

  plan(rows: RowSet, batch: CellEditBatch): { readonly command: Command | null; readonly typeScope: readonly TypeScopeImpact[]; readonly groupedRows?: readonly GroupedRowImpact[]; readonly refusals: readonly CellRefusal[] } {
    const model = this.options.model()
    if (!model) return { command: null, typeScope: [], refusals: batch.edits.map((e) => refusal(e, "The model hasn't loaded yet. Try again in a moment.")) }
    return withModelPacks(model.modelId, () => this.planInModel(model, rows, batch))
  }

  private planInModel(model: ModelState, rows: RowSet, batch: CellEditBatch): ReturnType<CellCommandPlanner['plan']> {
    const session = this.session(model, rows)
    if (typeof session === 'string') return { command: null, typeScope: [], refusals: batch.edits.map((e) => refusal(e, session)) }
    const commands: Command[] = []
    const refusals: CellRefusal[] = []
    const typeScope: TypeScopeImpact[] = []
    const groupedRows: GroupedRowImpact[] = []
    const planCell = beginScheduleEdits(session)
    for (const edit of batch.edits) {
      if (edit.parent) {
        refusals.push(refusal(edit, CHILD_ROWS_NOT_EDITABLE))
        continue
      }
      const plan = planCell({ rowKey: edit.rowKey, columnId: edit.columnId, value: edit.value })
      if (!plan.ok) {
        refusals.push(refusal(edit, plan.reason))
        continue
      }
      commands.push(...plan.commands)
      const heading = rows.columns.find((c) => c.id === edit.columnId)?.heading ?? edit.columnId
      if (plan.scope === 'type' && plan.confirm) {
        typeScope.push({ typeLabel: plan.typeLabel, instanceCount: plan.affectedElementIds.length, columnHeading: heading })
      } else if (plan.scope === 'instance' && plan.confirm) {
        groupedRows.push({ rowKey: edit.rowKey, itemCount: plan.affectedElementIds.length, columnHeading: heading, message: plan.confirm })
      }
    }
    if (refusals.length > 0 || commands.length === 0) return { command: null, typeScope, ...(groupedRows.length > 0 ? { groupedRows } : {}), refusals }
    const label = batch.edits.length === 1 ? 'Schedule cell edit' : `Schedule edit (${batch.edits.length} cells)`
    const command = combineCommands(commands, label)
    if (!command) return { command: null, typeScope, ...(groupedRows.length > 0 ? { groupedRows } : {}), refusals: [...refusals, ...batch.edits.filter((e) => !refusals.some((r) => r.rowKey === e.rowKey && r.columnId === e.columnId)).map((e) => refusal(e, SEVERAL_COMMANDS_NOT_YET))] }
    return { command, typeScope, ...(groupedRows.length > 0 ? { groupedRows } : {}), refusals }
  }

  explain(rows: RowSet, cell: CellRef): string | null {
    const model = this.options.model()
    if (cell.parent || !model) return null
    return withModelPacks(model.modelId, () => {
      const session = this.session(model, rows)
      return typeof session === 'string' ? null : session.explain(cell.rowKey, cell.columnId)
    })
  }
}
