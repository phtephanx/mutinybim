/**
 * Where a right-click on the model canvas opens the selection menu: a 3D
 * picture (the free 3D model or a saved 3D view) gets the whole menu, crop
 * included; a saved floor or ceiling plan with its live model in the canvas
 * gets the rest (hide in this view, hide category, pin, copy), which save to
 * that plan view the same way. Anything else (a tool armed, the free plan
 * with no view to save to, a drawing) opens nothing. Pure, so it is tested
 * without a canvas.
 */

export type ContextMenuSurface = '3d' | 'plan'

export function contextMenuSurface(state: {
  /** A 3D picture is in the canvas (`useCrop3d().active`). */
  readonly crop3dActive: boolean
  /** A saved floor or ceiling plan shows its live model in the canvas. */
  readonly planViewOpen: boolean
  readonly tool: string
}): ContextMenuSurface | null {
  if (state.tool !== 'select') return null
  if (state.crop3dActive) return '3d'
  if (state.planViewOpen) return 'plan'
  return null
}
