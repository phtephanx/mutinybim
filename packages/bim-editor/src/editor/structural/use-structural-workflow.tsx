'use client'

import { useState, type ReactNode } from 'react'
import type { ModelState } from '@permitzip/bim-kernel'
import type { SubmitCommand } from '../views-sheets/types'
import { StructuralLoadCriteriaDialog } from './StructuralLoadCriteriaDialog'
import { waitingRibbon, type StructuralRibbon } from './structural-tab'

const LOADING = 'The model is still loading.'

export interface StructuralWorkflowInput {
  readonly model: ModelState | null
  readonly editBlocked: string | null
  readonly submit: SubmitCommand
}

export interface StructuralWorkflow {
  readonly ribbon: StructuralRibbon
  readonly overlay: ReactNode
}

/** Project-level Structural criteria use the existing model command and workflow dialog surfaces. */
export function useStructuralWorkflow({ model, editBlocked, submit }: StructuralWorkflowInput): StructuralWorkflow {
  const [open, setOpen] = useState(false)
  const ribbon: StructuralRibbon = model
    ? { loadCriteria: { run: () => setOpen(true), blocked: null } }
    : waitingRibbon(LOADING)

  return {
    ribbon,
    overlay: model && open ? <StructuralLoadCriteriaDialog open onOpenChange={setOpen} model={model} editBlocked={editBlocked} submit={submit} /> : null,
  }
}
