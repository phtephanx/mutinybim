/**
 * @jest-environment jsdom
 *
 * Hiding linked elements one by one in the editor: right-click › Hide in this
 * view saves the picked element's IFC GlobalId on the view (the rest of its
 * category stays), the view properties list them to show again, and the
 * printed plan background request carries them to the host cut.
 */
import type { Level, ReferenceDisplay, ViewElement } from '@permitzip/bim-kernel'
import { backgroundCutFor } from '../src/contracts/building-model/view-background-request'
import { LINKED_PICK_NO_GLOBAL_ID, linkedPickVisibility } from '../src/editor/linked-display/linked-pick-visibility'
import { makeLinkedDisplay } from '../src/editor/linked-display/use-linked-display'
import { hiddenLinkedElementsOf } from '../src/editor/views-sheets/ViewPropertiesPanel'

const OLD_UNIT = '1Rtu0old0Proxy00000001'
const OTHER_UNIT = '1Rtu0old0Proxy00000002'

function display(stored: Record<string, ReferenceDisplay> = {}) {
  const save = jest.fn()
  const d = makeLinkedDisplay({ targetLabel: 'this view', surface: 'drawing', save, discipline: () => 'architecture', stored: (id) => stored[id] })
  return { d, save }
}

const pick = (globalId: string | null, ifcClass = 'IFCBUILDINGELEMENTPROXY') => ({ referenceLabel: 'Architect', referenceId: 'arch', globalId, properties: { ifcClass } })

describe('Hide in this view on a linked element', () => {
  it('hides the picked element by GlobalId and keeps the category', () => {
    const { d, save } = display({ arch: { visible: true, halftone: true, categories: { IFCSLAB: { visible: false } } } })
    const clear = jest.fn()
    const notify = jest.fn()
    const actions = linkedPickVisibility(pick(OLD_UNIT), d, clear, notify)
    expect(actions.hideElement.blocked).toBeNull()
    actions.hideElement.run()
    expect(save).toHaveBeenCalledWith('arch', { visible: true, halftone: true, categories: { IFCSLAB: { visible: false } }, hiddenElements: [OLD_UNIT] }, 'hide an element of Architect in this view')
    expect(clear).toHaveBeenCalled()
    expect(notify.mock.calls[0][0]).toMatch(/rest of its category still shows/)
  })

  it('is blocked without a GlobalId or when already hidden, and offers the category instead', () => {
    const { d } = display({ arch: { visible: true, halftone: true, hiddenElements: [OLD_UNIT] } })
    expect(linkedPickVisibility(pick(null), d, jest.fn(), jest.fn()).hideElement.blocked).toBe(LINKED_PICK_NO_GLOBAL_ID)
    const again = linkedPickVisibility(pick(OLD_UNIT), d, jest.fn(), jest.fn())
    expect(again.hideElement.blocked).toMatch(/already hidden/)
    expect(again.hideCategory.label).toBe('Hide category (IFCBUILDINGELEMENTPROXY) in this view')
    expect(again.hideCategory.blocked).toBeNull()
  })

  it('shows one again or every one from the view properties', () => {
    const stored = { arch: { visible: true, halftone: true, hiddenElements: [OTHER_UNIT, OLD_UNIT] } as ReferenceDisplay }
    expect(hiddenLinkedElementsOf(stored, [{ id: 'arch', label: 'Architect' }])).toEqual([{ id: 'arch', label: 'Architect', globalIds: [OLD_UNIT, OTHER_UNIT] }])
    expect(hiddenLinkedElementsOf({ arch: { visible: true, halftone: true } }, [])).toEqual([])
    const { d, save } = display(stored)
    d.setElementsHidden('arch', 'Architect', [OLD_UNIT], false)
    expect(save).toHaveBeenLastCalledWith('arch', { visible: true, halftone: true, hiddenElements: [OTHER_UNIT] }, expect.any(String))
    d.setElementsHidden('arch', 'Architect', 'all', false)
    expect(save.mock.calls[1][1]).not.toHaveProperty('hiddenElements')
  })
})

describe('printed plan background request', () => {
  const level: Level = { id: 'l1' as Level['id'], kind: 'level', version: 1, authoredRev: {}, name: 'Level 1', elevationMm: 0, buildingStory: true }
  const plan = (references: ViewElement['props'] extends infer P ? P extends { references?: infer R } ? R : never : never): ViewElement => ({
    id: 'v-plan' as ViewElement['id'], kind: 'view', version: 1, authoredRev: {}, name: 'Roof plan', viewType: 'floor_plan',
    cropMin: { x: 0, y: 0 }, cropMax: { x: 10000, y: 10000 }, props: { level: 'Level 1', references },
  })

  it('carries hidden GlobalIds per shown link, sorted, so the cut and its cache key follow them', () => {
    const cut = backgroundCutFor(plan({
      arch: { visible: true, halftone: true, hiddenElements: [OTHER_UNIT, OLD_UNIT, OLD_UNIT] },
      gone: { visible: false, halftone: true, hiddenElements: [OLD_UNIT] },
      mep: { visible: true, halftone: false },
    }), [level])
    expect(cut?.hiddenElements).toEqual({ arch: [OLD_UNIT, OTHER_UNIT] })
    expect(cut?.excludeReferenceIds).toEqual(['gone'])
    expect(backgroundCutFor(plan({ arch: { visible: true, halftone: true } }), [level])).not.toHaveProperty('hiddenElements')
  })
})
