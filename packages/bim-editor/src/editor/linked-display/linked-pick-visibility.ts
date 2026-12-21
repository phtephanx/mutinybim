import { linkedGlobalIdSchema, MAX_REFERENCE_HIDDEN_ELEMENTS } from '@permitzip/bim-kernel'
import type { LinkedDisplay } from './use-linked-display'

/**
 * Right-click › Hide in this view on an element of a linked model (an
 * architect's IFC): the view hides that one element by its IFC GlobalId, and
 * the rest of its category still draws (an old rooftop unit proxy goes; the
 * trees, trim and gutters modelled as proxies stay). Hide category hides its
 * IFC class for that link, as the linked model panel does. Both save through
 * the view's linked model display, so drawings and prints follow. Pure, so the
 * menu is tested without a canvas.
 */

export interface LinkedPick {
  readonly referenceLabel: string
  readonly referenceId?: string
  readonly globalId?: string | null
  readonly properties: { readonly ifcClass: string | null } | null
}

interface Action {
  readonly label: string
  readonly blocked: string | null
  readonly run: () => void
}

export const LINKED_PICK_NO_GLOBAL_ID = "This linked element has no IFC GlobalId, so it can't be hidden on its own. Hide its category instead."
const NOT_READ = "This linked element's properties weren't read. Select it again."

export function linkedPickVisibility(
  pick: LinkedPick,
  display: Pick<LinkedDisplay, 'setElementsHidden' | 'setCategory' | 'entry' | 'targetLabel'>,
  clearSelection: () => void,
  notify: (message: string) => void,
): { readonly hideElement: Action; readonly hideCategory: Action } {
  const id = pick.referenceId
  const globalId = linkedGlobalIdSchema.safeParse(pick.globalId).success ? pick.globalId : null
  const ifcClass = pick.properties?.ifcClass?.toUpperCase() ?? null
  const entry = id ? display.entry(id) : null
  const already = entry && globalId ? entry.resolved.hiddenElements.includes(globalId) : false
  const elementBlocked = !id || !pick.properties ? NOT_READ
    : !globalId ? LINKED_PICK_NO_GLOBAL_ID
    : already ? `It is already hidden in ${display.targetLabel}.`
    : entry && entry.resolved.hiddenElements.length >= MAX_REFERENCE_HIDDEN_ELEMENTS
      ? `This view already hides ${MAX_REFERENCE_HIDDEN_ELEMENTS} elements of this linked model. Show some before hiding more.`
      : null
  const categoryBlocked = !id || !ifcClass ? NOT_READ : entry?.resolved.categories[ifcClass]?.visible === false ? `${ifcClass} is already hidden in ${display.targetLabel}.` : null
  return {
    hideElement: {
      label: 'Hide in this view',
      blocked: elementBlocked,
      run: () => {
        if (!id || !globalId || elementBlocked) return
        const result = display.setElementsHidden(id, pick.referenceLabel, [globalId], true)
        if (result === 'refused') return
        clearSelection()
        if (result === 'local') return
        notify(`Hidden in ${display.targetLabel}. The rest of its category still shows; Show all on the linked model's card brings it back.`)
      },
    },
    hideCategory: {
      label: ifcClass ? `Hide category (${ifcClass}) in this view` : 'Hide category in this view',
      blocked: categoryBlocked,
      run: () => {
        if (!id || !ifcClass || categoryBlocked) return
        const result = display.setCategory(id, pick.referenceLabel, ifcClass, { ...(entry?.stored?.categories?.[ifcClass] ?? {}), visible: false })
        if (result === 'refused') return
        clearSelection()
        if (result === 'local') return
        notify(`Hidden ${ifcClass} of ${pick.referenceLabel} in ${display.targetLabel}.`)
      },
    },
  }
}
