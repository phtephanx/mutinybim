import type { Command } from '@permitzip/bim-kernel'

/** Sections of the full-page Procore-style Project Hub tab. */
export type ProjectHubSection = 'storybook' | 'schedule' | 'pricing' | 'coordination' | 'change-orders' | 'governance' | 'versions' | 'pull-requests'

/** What the canvas shows: the live 3D model (or looking straight down at it), a saved view, a sheet, or the full-page Project Hub. */
export type OpenItem =
  | { readonly kind: 'model'; readonly mode: '3d' | 'plan' }
  | { readonly kind: 'view'; readonly id: string }
  | { readonly kind: 'sheet'; readonly id: string }
  | { readonly kind: 'hub'; readonly section: ProjectHubSection }

/** Send one command; null when it is on its way, or the plain reason it was refused. */
export type SubmitCommand = (command: Command, undoLabel?: string) => string | null

export type CreatableViewType = 'floor_plan' | 'ceiling_plan' | 'section' | 'elevation' | 'three_d' | 'detail'

export const VIEW_TYPE_LABEL: Record<CreatableViewType | 'schedule', string> = {
  floor_plan: 'Floor plan',
  ceiling_plan: 'Ceiling plan',
  section: 'Section',
  elevation: 'Elevation',
  three_d: '3D view',
  detail: 'Detail view (drawing-only)',
  schedule: 'Schedule',
}

/** Drag payload when a view is dragged from the panel onto a sheet. */
export const VIEW_DRAG_TYPE = 'application/x-mutinybim-view'

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`
}

export function sameOpen(a: OpenItem, b: OpenItem): boolean {
  if (a.kind === 'model' && b.kind === 'model') return a.mode === b.mode
  if (a.kind === 'view' && b.kind === 'view') return a.id === b.id
  if (a.kind === 'sheet' && b.kind === 'sheet') return a.id === b.id
  if (a.kind === 'hub' && b.kind === 'hub') return a.section === b.section
  return false
}
