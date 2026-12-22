'use client'

import type { ReactNode } from 'react'
import { usePublishWorkflow } from '../contributions/host-slots'
import type { WorkflowHostProps } from '../contributions/types'
import { useStructuralWorkflow } from './use-structural-workflow'

/** Structural's workflow host publishes its ribbon and mounts its project-criteria dialog. */
export function WorkflowHost({ services, outlet }: WorkflowHostProps): ReactNode {
  const workflow = useStructuralWorkflow({ model: services.model, editBlocked: services.editBlocked, submit: services.submit, selectedIds: services.selectedIds })
  usePublishWorkflow(outlet, { data: { ribbon: workflow.ribbon, autoTab: null, shared: {} } })
  return workflow.overlay
}
