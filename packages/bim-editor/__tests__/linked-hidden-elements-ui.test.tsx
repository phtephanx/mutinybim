/**
 * @jest-environment jsdom
 *
 * The editor's way to hide one linked IFC element and bring it back:
 * right-click opens the selection menu in 3D and on a saved plan's live model
 * (the plan's menu has no crop), Hide in this view saves the same
 * `set_view_properties` references record `documents.hideLinkedElements`
 * writes, and the linked model's card counts what the view hides with Show
 * all to bring them back.
 */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { asElementId, MAX_REFERENCE_HIDDEN_ELEMENTS, type ViewElement, withHiddenLinkedElements, withReferenceDisplay, type Command, type ReferenceDisplay } from '@permitzip/bim-kernel'
import { LinkedHiddenElementsNote, linkedHiddenElementsWords } from '../src/editor/linked-display/LinkedModelDisplayControls'
import { linkedPickVisibility } from '../src/editor/linked-display/linked-pick-visibility'
import { makeLinkedDisplay, useLinkedDisplay } from '../src/editor/linked-display/use-linked-display'
import { contextMenuSurface } from '../src/editor/views-sheets/context-menu-surface'
import { SelectionContextMenu } from '../src/editor/views-sheets/SelectionContextMenu'

const LINK = 'showcase-rooms'
const WALL = '200000000000000000000E'
const OTHER = '200000000000000000000f'

/** A plan view's linked display that saves the way the hook does: one `set_view_properties` of the whole references map. */
function planDisplay(stored: Record<string, ReferenceDisplay> = {}) {
  const sent: Command[] = []
  const d = makeLinkedDisplay({
    targetLabel: 'this view',
    surface: 'drawing',
    discipline: () => 'architecture',
    stored: (id) => stored[id],
    save: (id, next) => { sent.push({ type: 'set_view_properties', viewId: 'view-plan', props: { references: withReferenceDisplay(stored, id, next) } } as Command) },
  })
  return { d, sent }
}

describe('where right-click opens the selection menu', () => {
  it('opens the 3D menu in 3D, the plan menu on a saved plan, and nothing with a tool armed or no view to save to', () => {
    expect(contextMenuSurface({ crop3dActive: true, planViewOpen: false, tool: 'select' })).toBe('3d')
    expect(contextMenuSurface({ crop3dActive: false, planViewOpen: true, tool: 'select' })).toBe('plan')
    expect(contextMenuSurface({ crop3dActive: false, planViewOpen: true, tool: 'wall' })).toBeNull()
    expect(contextMenuSurface({ crop3dActive: true, planViewOpen: false, tool: 'duct' })).toBeNull()
    expect(contextMenuSurface({ crop3dActive: false, planViewOpen: false, tool: 'select' })).toBeNull()
  })

  it("on a plan, offers Hide in this view for a linked element and no crop actions", () => {
    const { d, sent } = planDisplay({ [LINK]: { visible: true, halftone: true } })
    const visibility = linkedPickVisibility({ referenceLabel: 'Linked classrooms', referenceId: LINK, globalId: WALL, properties: { ifcClass: 'IFCWALL' } }, d, jest.fn(), jest.fn())
    render(<SelectionContextMenu at={{ x: 10, y: 10 }} onClose={jest.fn()} selectionLabel="Linked classrooms" visibility={visibility} />)
    expect(screen.queryByTestId('context-crop-3d-to-selection')).toBeNull()
    expect(screen.queryByTestId('context-new-3d-view-of-selection')).toBeNull()
    expect(screen.getByTestId('context-hide-category-in-view').textContent).toContain('Hide category (IFCWALL) in this view')
    fireEvent.click(screen.getByTestId('context-hide-element-in-view'))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toEqual({ type: 'set_view_properties', viewId: 'view-plan', props: { references: { [LINK]: { visible: true, halftone: true, hiddenElements: [WALL] } } } })
  })
})

describe('the record the menu saves is the one the script writes', () => {
  it('matches documents.hideLinkedElements: the same display with the GlobalId added', () => {
    const before: ReferenceDisplay = { visible: true, halftone: true, categories: { IFCSLAB: { visible: false } } }
    const { d, sent } = planDisplay({ [LINK]: before })
    linkedPickVisibility({ referenceLabel: 'Linked classrooms', referenceId: LINK, globalId: WALL, properties: { ifcClass: 'IFCWALL' } }, d, jest.fn(), jest.fn()).hideElement.run()
    // The kit's hideLinkedElements stores withHiddenLinkedElements(stored, ids, true, …) under the same link.
    const kit = withHiddenLinkedElements(before, [WALL], true, { surface: 'drawing', discipline: 'architecture' })
    expect((sent[0] as { props: { references: Record<string, ReferenceDisplay> } }).props.references[LINK]).toEqual(kit)
  })
})

describe("the linked model's card", () => {
  it('counts what the view hides one by one and shows them all again', () => {
    expect(linkedHiddenElementsWords(0)).toBeNull()
    expect(linkedHiddenElementsWords(1)).toBe('1 element hidden')
    const { d, sent } = planDisplay({ [LINK]: { visible: true, halftone: true, hiddenElements: [OTHER, WALL] } })
    render(<LinkedHiddenElementsNote display={d} referenceId={LINK} label="Linked classrooms" />)
    expect(screen.getByTestId('linked-hidden-elements-note').textContent).toContain('2 elements hidden')
    fireEvent.click(screen.getByTestId('linked-hidden-elements-show-all'))
    expect((sent[0] as { props: { references: Record<string, ReferenceDisplay> } }).props.references[LINK]).toEqual({ visible: true, halftone: true })
  })

  it('says nothing when none are hidden, and is disabled without edit access', () => {
    const none = planDisplay({ [LINK]: { visible: true, halftone: true } })
    const { container } = render(<LinkedHiddenElementsNote display={none.d} referenceId={LINK} label="Linked classrooms" />)
    expect(container.textContent).toBe('')
    const some = planDisplay({ [LINK]: { visible: true, halftone: true, hiddenElements: [WALL] } })
    render(<LinkedHiddenElementsNote display={some.d} referenceId={LINK} label="Linked classrooms" disabledReason="You can view this model but not change it." />)
    expect((screen.getByTestId('linked-hidden-elements-show-all') as HTMLButtonElement).disabled).toBe(true)
  })
})

const pick = { referenceLabel: 'Linked classrooms', referenceId: LINK, globalId: WALL, properties: { ifcClass: 'IFCWALL' } }
const plan = (id: string): ViewElement => ({
  id: asElementId(id), kind: 'view', version: 1, authoredRev: {}, name: id, viewType: 'floor_plan',
  cropMin: { x: 0, y: 0 }, cropMax: { x: 1000, y: 1000 },
  props: { references: { [LINK]: { visible: true, halftone: true, hiddenElements: [OTHER] } } },
})

it('keeps previews local to a branch and view, and never saves them when access changes', () => {
  const submit = jest.fn(() => null)
  const notify = jest.fn()
  const clear = jest.fn()
  const success = jest.fn()
  const initial = { scopeKey: 'model', openView: plan('A'), canEdit: false }
  const { result, rerender } = renderHook((props: typeof initial) => useLinkedDisplay({
    ...props, viewer: null, references: [{ id: LINK, discipline: 'architecture' }], views: [], userId: 'reader', userName: 'Reader',
    blockedReason: 'Read only', submit, notify,
  }), { initialProps: initial })
  const hidden = () => result.current.entry(LINK).resolved.hiddenElements
  act(() => { linkedPickVisibility(pick, result.current, clear, success).hideElement.run() })
  expect(hidden()).toEqual([WALL, OTHER])
  expect(submit).not.toHaveBeenCalled()
  expect(success).not.toHaveBeenCalled()
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/this tab only/), 'info')
  rerender({ ...initial, openView: plan('B') })
  expect(hidden()).toEqual([OTHER])
  rerender({ ...initial, scopeKey: 'branch' })
  expect(hidden()).toEqual([OTHER])
  rerender(initial)
  expect(hidden()).toEqual([WALL, OTHER])
  rerender({ ...initial, canEdit: true })
  expect(hidden()).toEqual([OTHER])
  act(() => { result.current.setTransparency(LINK, 'Linked classrooms', 50) })
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    viewId: 'A', props: { references: { [LINK]: { visible: true, halftone: true, hiddenElements: [OTHER], transparencyPct: 50 } } },
  }), expect.any(String))
  rerender(initial)
  expect(hidden()).toEqual([OTHER])
})

it.each([plan('A'), null])('keeps the pick when a view change is refused (%#)', (openView) => {
  const notify = jest.fn()
  const clear = jest.fn()
  const success = jest.fn()
  const { result } = renderHook(() => useLinkedDisplay({
    openView, viewer: null, references: [{ id: LINK, discipline: 'architecture' }], views: [], userId: 'editor', userName: 'Editor',
    canEdit: true, blockedReason: '', submit: () => 'View is locked', notify,
  }))
  const actions = linkedPickVisibility(pick, result.current, clear, success)
  act(() => { actions.hideElement.run(); actions.hideCategory.run() })
  expect(notify).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenCalledWith('View is locked', 'error')
  expect(clear).not.toHaveBeenCalled()
  expect(success).not.toHaveBeenCalled()
})

it('blocks invalid element IDs and full lists before attempting the edit', () => {
  const { d, sent } = planDisplay({ [LINK]: { visible: true, halftone: false,
    hiddenElements: Array.from({ length: MAX_REFERENCE_HIDDEN_ELEMENTS }, (_, n) => String(n)) } })
  for (const globalId of ['  ', WALL]) {
    const action = linkedPickVisibility({ ...pick, globalId }, d, jest.fn(), jest.fn()).hideElement
    expect(action.blocked).toBeTruthy()
    action.run()
  }
  expect(sent).toHaveLength(0)
})
