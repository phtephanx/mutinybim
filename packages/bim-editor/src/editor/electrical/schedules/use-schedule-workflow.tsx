'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { documentIndex, formScheduleKinds, formScheduleRow, type ModelState, type ViewElement } from '@permitzip/bim-kernel'
import { feederCellEdit, feederTypeRows } from '@permitzip/bim-pack-electrical'
import type { FormScheduleEditors } from '../../schedules/FormScheduleViewer'
import type { SubmitCommand } from '../../views-sheets/types'
import type { NewScheduleFormSlot } from '../../schedules/new-schedule-plan'
import type { NecRules } from '../use-nec-rules'
import { distributionCell } from './distribution-cell'
import { electricalFormSlot } from './FormScheduleFields'
import { isBoundKind, type ScheduleChoice } from './schedule-plan'
import { ScheduleProperties } from './ScheduleProperties'
import { ScheduleTemplateEditor } from './ScheduleTemplateEditor'
import { useEditorHost } from '@permitzip/bim-editor/host'
import { useScheduleTemplatesFrom } from './use-schedule-templates'

export interface ScheduleAction {
  readonly run: (kind: ScheduleChoice) => void
  /** Null when this kind can be made now, else why not. */
  readonly blockedFor: (kind: ScheduleChoice) => string | null
}

export interface ScheduleWorkflowInput {
  readonly model: ModelState | null
  readonly nec: NecRules
  readonly editBlocked: string | null
  readonly submit: SubmitCommand
  /** The panel a new panel schedule is for: the selected one, or the panel of the selected device. */
  readonly panelId: string | null
  /** Panelboards, switchboards and transformers in the model. */
  readonly panelCount: number
  readonly openFeederType: (mark: string | null) => void
  /** Opens the one New schedule window on a pick (`form:<kind>`, `builtin:equipment`); the surface owns the window. */
  readonly openNewSchedule: (pick: string) => void
}

export interface ScheduleWorkflow {
  readonly editors: FormScheduleEditors
  readonly action: ScheduleAction
  readonly overlay: ReactNode
  /** The Schedule section for a view's properties; null when it isn't a form schedule. */
  readonly propertiesFor: (view: ViewElement) => ReactNode
  /** What this add-on lends the New schedule window for its form kinds. */
  readonly formSlot: NewScheduleFormSlot
}

const PLACE_PANEL_FIRST = 'Place a panel first: Electrical › Panel, then name it in its properties.'

/** Electrical › Schedules (they open the one New schedule window), the form kinds' fields in it, and a schedule's properties and template editor. */
export function useScheduleWorkflow(input: ScheduleWorkflowInput): ScheduleWorkflow {
  const { model, nec, editBlocked, submit, panelId, openNewSchedule } = input
  const [editing, setEditing] = useState<string | null>(null)
  const hasFormSchedule = useMemo(() => (model ? documentIndex(model).views.some((v) => v.props?.formSchedule) : false), [model])
  // Loaded whenever the model has a form schedule or this add-on's kinds may be asked for in the window.
  const templates = useScheduleTemplatesFrom(useEditorHost().data.firmLibrary, model !== null || hasFormSchedule)
  const hasPanels = input.panelCount > 0
  // Read on every render (the pack set memoizes it): a form kind whose add-on registers after this mounts is
  // offered once it has, instead of the New schedule window saying "still loading" until a reload.
  const kindsKey = formScheduleKinds().join('\n')
  const formSlot = useMemo(() => electricalFormSlot(kindsKey === '' ? [] : kindsKey.split('\n'), { nec: { label: nec.label, edition: nec.edition }, templates, initialPanelId: panelId }), [kindsKey, nec.label, nec.edition, templates, panelId])

  const blockedFor = (kind: ScheduleChoice): string | null => {
    if (!model) return 'The model is still opening.'
    if (editBlocked) return editBlocked
    if (isBoundKind(kind) && !formScheduleRow(kind)?.subjects && !hasPanels) return PLACE_PANEL_FIRST
    return null
  }

  const editingView = editing && model ? documentIndex(model).views.find((v) => v.id === editing) : undefined
  const editingDef = editingView?.props?.formSchedule

  const overlay = model && editingView && editingDef ? <ScheduleTemplateEditor key={editingView.id} model={model} viewId={editingView.id} def={editingDef} submit={submit} onClose={() => setEditing(null)} /> : null

  const editTemplate = (viewId: string) => {
    if (editBlocked === null) setEditing(viewId)
  }

  const propertiesFor = (view: ViewElement): ReactNode => {
    const def = view.props?.formSchedule
    if (!model || !def) return null
    return <ScheduleProperties key={view.id} model={model} view={view} def={def} canEdit={editBlocked === null} blockedReason={editBlocked ?? ''} submit={submit} templates={templates} onEditTemplate={() => editTemplate(view.id)} />
  }

  return {
    editors: {
      editTemplate,
      cell: (snapshot, form, index, col, field) => {
        if (form.kind === 'panel' || form.kind === 'switchboard') return distributionCell(snapshot, form, index, col)
        if (form.kind !== 'feeder' || !field) return null
        const row = feederTypeRows(snapshot.elements)[index]
        if (!row) return null
        const edit = feederCellEdit(snapshot.elements, row.mark, field)
        if (!edit) return null
        const count = row.feederIds.length
        return {
          ...edit,
          source: JSON.stringify([row.mark, field]),
          impact: `Feeder type ${row.mark} · Used by ${count} feeder${count === 1 ? '' : 's'}`,
        }
      },
      rows: (snapshot, kind) => {
        if (kind !== 'feeder') return null
        // The same cached, mark-sorted rows as evaluateFeeders, before the viewer filters them.
        // Even an unused mark with no link ids and a hidden mark column has a source row.
        const rows = feederTypeRows(snapshot.elements)
        return {
          add: { label: 'Add feeder type', run: () => input.openFeederType(null) },
          forRow: (index) => {
            const row = rows[index]
            if (!row) return null
            const label = row.from === 'catalog' ? 'Edit feeder type' : `Create feeder type ${row.mark}`
            return { label, run: () => input.openFeederType(row.mark) }
          },
        }
      },
    },
    action: {
      run: (kind) => {
        if (blockedFor(kind)) return
        openNewSchedule(kind === 'mechanical_equipment' ? 'builtin:equipment' : `form:${kind}`)
      },
      blockedFor,
    },
    overlay,
    propertiesFor,
    formSlot,
  }
}
