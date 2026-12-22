'use client'

import { useMemo, useState, type ReactNode } from 'react'
import type { ModelState } from '@permitzip/bim-kernel'
import type { SubmitCommand } from '../views-sheets/types'
import { PadFootingDesignDialog } from './PadFootingDesignDialog'
import { StructuralLoadCriteriaDialog } from './StructuralLoadCriteriaDialog'
import { resolvePadTarget, type PadTarget } from './pad-footing-design'
import { waitingRibbon, type StructuralRibbon } from './structural-tab'

const LOADING = 'The model is still loading.'

export interface StructuralWorkflowInput {
  readonly model: ModelState | null
  readonly editBlocked: string | null
  readonly submit: SubmitCommand
  readonly selectedIds?: readonly string[]
}

export interface StructuralWorkflow {
  readonly ribbon: StructuralRibbon
  readonly overlay: ReactNode
}

/** Project-level Structural criteria and the pad footing design use the existing model command and workflow dialog surfaces. */
export function useStructuralWorkflow({ model, editBlocked, submit, selectedIds = [] }: StructuralWorkflowInput): StructuralWorkflow {
  const [open, setOpen] = useState(false)
  const [pad, setPad] = useState<PadTarget | null>(null)
  const target = useMemo(() => (model ? resolvePadTarget(model, selectedIds) : null), [model, selectedIds])
  const ribbon: StructuralRibbon = model
    ? {
        loadCriteria: { run: () => setOpen(true), blocked: null },
        padFooting: target && !('refused' in target) ? { run: () => setPad(target), blocked: null } : { run: () => undefined, blocked: target && 'refused' in target ? target.refused : LOADING },
      }
    : waitingRibbon(LOADING)

  return {
    ribbon,
    overlay: !model || (!open && !pad) ? null : (
      <>
        {model && open ? <StructuralLoadCriteriaDialog open onOpenChange={setOpen} model={model} editBlocked={editBlocked} submit={submit} /> : null}
        {model && pad ? <PadFootingDesignDialog key={`${pad.column}:${pad.footing ?? ''}`} open onOpenChange={(o) => { if (!o) setPad(null) }} model={model} target={pad} editBlocked={editBlocked} submit={submit} /> : null}
      </>
    ),
  }
}
