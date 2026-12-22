/**
 * @jest-environment jsdom
 *
 * Naming the sheets, views and details an RFI (a native question) is about, from the editor. Original limitation (fails at
 * PR head 8846f47): the model stores `anchor.documentRefs` through `add_question` and `edit_question`, but the editor's
 * Questions panel had no way to add, show, change or remove them; only a script could. Reproduce at 8846f47:
 * `editor/questions/QuestionDrawingRefs` and `drawing-refs` don't exist, and the Ask dialog's command has no documentRefs.
 */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, QUESTION_DOCUMENT_REFS_FEATURE, commandSchema, executeCommand, withUpgradePolicy, type ModelState, type Revision } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import type { QuestionCommand, QuestionDocumentRef } from '../src/contracts/bim/questions/kernel'
import { AskQuestionDialog } from '../src/editor/questions/AskQuestionDialog'
import { QuestionDrawingRefs } from '../src/editor/questions/QuestionDrawingRefs'
import { choicesFor, drawingChoices, drawingRefLabel, drawingRefMissing, drawingRefsCommand, drawingRefsLocked, questionById, questionDrawingRefs } from '../src/editor/questions/drawing-refs'

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => {}
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

type Policy = (feature: string) => boolean
const ALL: Policy = () => true
const run = (m: ModelState, c: unknown, policy: Policy = ALL) => withUpgradePolicy(policy, () => executeCommand(m, commandSchema.parse(c)))
const must = (m: ModelState, c: unknown, policy: Policy = ALL): ModelState => {
  const r = run(m, c, policy)
  if (!r.ok) throw new Error(r.error.message)
  return { ...r.model, revision: (m.revision + 1) as Revision }
}

/** A column to pin to, two sheets, a plan and a schedule. */
function model(): ModelState {
  let m: ModelState = { modelId: 'rfi-ui', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  for (const c of [
    { type: 'create_level', levelId: 'L1', name: 'Level 1', elevationMm: 0 },
    { type: 'create_element', kind: 'column', elementId: 'C1', levelId: 'L1', size: { widthMm: 400, depthMm: 400 }, placement: { kind: 'point', position: { x: 0, y: 0 } } },
    { type: 'create_sheet', sheetId: 'S-501', number: 'S-501', name: 'Foundation details' },
    { type: 'create_sheet', sheetId: 'S-101', number: 'S-101', name: 'Foundation plan' },
    { type: 'create_view', viewId: 'v-l1', name: 'Level 1 plan', viewType: 'floor_plan', props: { level: 'Level 1', scale: 96 } },
  ])
    m = must(m, c)
  return m
}
const ask = (m: ModelState, documentRefs?: QuestionDocumentRef[]) =>
  must(m, { type: 'add_question', questions: [{ questionId: 'q1', number: 'RFI-1', text: 'Confirm the footing depth.', askOf: 'structural', anchor: { elementIds: ['C1'], ...(documentRefs ? { documentRefs } : {}) } }] })
const q = (m: ModelState) => {
  const found = questionById(m, 'q1')
  if (!found) throw new Error('no q1')
  return found
}

function show(node: React.ReactNode) {
  return render(<MutinyThemeProvider colorScheme="light">{node}</MutinyThemeProvider>)
}
async function choose(control: HTMLElement, option: RegExp) {
  fireEvent.pointerDown(control, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  fireEvent.pointerUp(control, { button: 0, pointerType: 'mouse' })
  fireEvent.click(control)
  await screen.findAllByRole('option')
  fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' })
}

describe('RFI drawing references: the commands the editor sends', () => {
  it('lists sheets by number then drawn views, and labels each reference in words', () => {
    const m = model()
    expect(drawingChoices(m).map((c) => c.label)).toEqual(['S-101 Foundation plan', 'S-501 Foundation details', 'Level 1 plan'])
    expect(choicesFor('sheet', drawingChoices(m)).every((c) => c.kind === 'sheet')).toBe(true)
    expect(choicesFor('detail', drawingChoices(m))).toHaveLength(3)
    expect(drawingRefLabel(m, { kind: 'detail', id: 'S-501' as never, detail: '4' })).toBe('Detail 4 on S-501 Foundation details')
    expect(drawingRefLabel(m, { kind: 'view', id: 'v-l1' as never })).toBe('View Level 1 plan')
    expect(drawingRefLabel(m, { kind: 'sheet', id: 'gone' as never })).toBe('Sheet gone (no longer in the model)')
    expect(drawingRefMissing('detail', 'S-501', ' ')).toMatch(/detail’s mark/)
    expect(drawingRefMissing('sheet', '', '')).toBe('Pick the sheet.')
    expect(drawingRefMissing('detail', 'S-501', '4')).toBeNull()
  })

  it('adds, changes and removes references on an existing RFI; the pin and the other fields stay', () => {
    let m = ask(model(), [{ kind: 'sheet', id: 'S-501' as never }])
    expect(questionDrawingRefs(m, 'q1')).toEqual([{ kind: 'sheet', id: 'S-501' }])
    // Add a detail.
    m = must(m, drawingRefsCommand(q(m), [...questionDrawingRefs(m, 'q1'), { kind: 'detail', id: 'S-501' as never, detail: '4' }]))
    expect(questionDrawingRefs(m, 'q1')).toEqual([{ kind: 'sheet', id: 'S-501' }, { kind: 'detail', id: 'S-501', detail: '4' }])
    expect(q(m).anchor.elementIds).toEqual(['C1'])
    expect(q(m).text).toBe('Confirm the footing depth.')
    // Change the sheet to the view (remove one, add another).
    m = must(m, drawingRefsCommand(q(m), [{ kind: 'view', id: 'v-l1' as never }, { kind: 'detail', id: 'S-501' as never, detail: '4' }]))
    expect(questionDrawingRefs(m, 'q1')).toEqual([{ kind: 'view', id: 'v-l1' }, { kind: 'detail', id: 'S-501', detail: '4' }])
    // An edit to another field keeps them.
    m = must(m, { type: 'edit_question', questionId: 'q1', text: 'Confirm the footing depth at C1.' })
    expect(questionDrawingRefs(m, 'q1')).toHaveLength(2)
    // Persisted: read back after a serialise round trip.
    const back = JSON.parse(JSON.stringify(m)) as ModelState
    expect(questionDrawingRefs(back, 'q1')).toEqual(questionDrawingRefs(m, 'q1'))
    // Removing the last clears them.
    m = must(m, drawingRefsCommand(q(m), []))
    expect(questionDrawingRefs(m, 'q1')).toEqual([])
    expect(q(m).anchor.elementIds).toEqual(['C1'])
  })

  it('a point-pinned RFI keeps its point when its drawings change', () => {
    let m = must(model(), { type: 'add_question', questions: [{ questionId: 'q1', text: 'Beam here?', askOf: 'structural', anchor: { point: { levelId: 'L1', position: { x: 10, y: 20 } } } }] })
    m = must(m, drawingRefsCommand(q(m), [{ kind: 'sheet', id: 'S-101' as never }]))
    expect(q(m).anchor.point).toEqual({ levelId: 'L1', position: { x: 10, y: 20 } })
    expect(questionDrawingRefs(m, 'q1')).toEqual([{ kind: 'sheet', id: 'S-101' }])
  })

  it('the model refuses an invalid reference with a reason, and changes nothing', () => {
    const m = ask(model())
    const bad: [QuestionDocumentRef[], RegExp][] = [
      [[{ kind: 'sheet', id: 'v-l1' as never }], /is a view, not a sheet/],
      [[{ kind: 'detail', id: 'S-501' as never }], /Name the detail's mark/],
      [[{ kind: 'view', id: 'nope' as never }], /There is no sheet or view nope/],
    ]
    for (const [refs, why] of bad) {
      const r = run(m, drawingRefsCommand(q(m), refs))
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error.message).toMatch(why)
    }
    // An older model server: refused, naming why.
    const old = run(m, drawingRefsCommand(q(m), [{ kind: 'sheet', id: 'S-501' as never }]), (f) => f !== QUESTION_DOCUMENT_REFS_FEATURE)
    expect(old.ok).toBe(false)
    if (!old.ok) expect(old.error.message).toMatch(/older version that doesn't store drawing references/)
    expect(questionDrawingRefs(m, 'q1')).toEqual([])
  })

  it("won't rewrite a list holding a reference kind it doesn't know (an edit replaces the whole list)", () => {
    expect(drawingRefsLocked([{ kind: 'sheet', id: 'S-501' as never }])).toBeNull()
    expect(drawingRefsLocked([{ kind: 'markup_set', id: 'X' as never }])).toMatch(/markup set reference this editor can't write/)
  })
})

describe('RFI drawing references: the panel', () => {
  it('shows the references an RFI names, and Remove sends the list without it', () => {
    const m = ask(model(), [{ kind: 'sheet', id: 'S-501' as never }, { kind: 'detail', id: 'S-501' as never, detail: '4' }])
    const onChange = jest.fn(() => true)
    show(<QuestionDrawingRefs model={m} refs={questionDrawingRefs(m, 'q1')} onChange={onChange} editReason={null} idPrefix="t" />)
    const rows = screen.getAllByTestId('t-drawing-ref')
    expect(rows.map((r) => r.textContent)).toEqual(['Sheet S-501 Foundation details', 'Detail 4 on S-501 Foundation details'])
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Remove Sheet S-501 Foundation details' }))
    expect(onChange).toHaveBeenCalledWith([{ kind: 'detail', id: 'S-501', detail: '4' }])
  })

  it('adds a sheet, and a detail only once its mark is typed; a duplicate is not offered', async () => {
    const m = model()
    const onChange = jest.fn((_next: readonly QuestionDocumentRef[]) => true)
    const { rerender } = show(<QuestionDrawingRefs model={m} refs={[]} onChange={onChange} editReason={null} idPrefix="t" />)
    expect(screen.getByTestId('t-drawing-refs-empty')).toBeInTheDocument()
    const add = screen.getByTestId('t-drawing-ref-add')
    expect(add).toBeDisabled()
    expect(add).toHaveAttribute('title', 'Pick the sheet.')
    await choose(screen.getByTestId('t-drawing-ref-drawing'), /S-501 Foundation details/)
    expect(add).toBeEnabled()
    fireEvent.click(add)
    expect(onChange).toHaveBeenLastCalledWith([{ kind: 'sheet', id: 'S-501' }])
    // Shown as saved: the same sheet again is refused before it is sent.
    rerender(<MutinyThemeProvider colorScheme="light"><QuestionDrawingRefs model={m} refs={[{ kind: 'sheet', id: 'S-501' as never }]} onChange={onChange} editReason={null} idPrefix="t" /></MutinyThemeProvider>)
    await choose(screen.getByTestId('t-drawing-ref-drawing'), /S-501 Foundation details/)
    expect(screen.getByTestId('t-drawing-ref-add')).toHaveAttribute('title', 'It is already named.')
    // A detail: pick its sheet, then its mark.
    fireEvent.click(screen.getByTestId('t-drawing-ref-kind-detail'))
    await choose(screen.getByTestId('t-drawing-ref-drawing'), /S-101 Foundation plan/)
    expect(screen.getByTestId('t-drawing-ref-add')).toBeDisabled()
    fireEvent.change(screen.getByTestId('t-drawing-ref-mark'), { target: { value: ' 7 ' } })
    fireEvent.click(screen.getByTestId('t-drawing-ref-add'))
    expect(onChange).toHaveBeenLastCalledWith([{ kind: 'sheet', id: 'S-501' }, { kind: 'detail', id: 'S-101', detail: '7' }])
  })

  it('is read-only with the reason when editing is off', () => {
    const m = ask(model(), [{ kind: 'sheet', id: 'S-501' as never }])
    show(<QuestionDrawingRefs model={m} refs={questionDrawingRefs(m, 'q1')} onChange={() => true} editReason="Viewing only." idPrefix="t" />)
    expect(screen.getByTestId('t-drawing-ref-remove')).toBeDisabled()
    expect(screen.getByTestId('t-drawing-ref-add')).toHaveAttribute('title', 'Viewing only.')
  })

  it('the Ask dialog sends the drawings with the new question, which the model stores', async () => {
    const m = model()
    const sent: QuestionCommand[] = []
    show(<AskQuestionDialog open elementIds={['C1' as never]} aboutLabel="C1" model={m} submit={(c) => (sent.push(c), null)} onClose={() => undefined} />)
    fireEvent.change(screen.getByTestId('questions-ask-text'), { target: { value: 'Confirm the footing depth.' } })
    fireEvent.click(screen.getByTestId('questions-ask-drawing-ref-kind-view'))
    await choose(screen.getByTestId('questions-ask-drawing-ref-drawing'), /Level 1 plan/)
    fireEvent.click(screen.getByTestId('questions-ask-drawing-ref-add'))
    expect(screen.getAllByTestId('questions-ask-drawing-ref').map((r) => r.textContent)).toEqual(['View Level 1 plan'])
    fireEvent.click(screen.getByTestId('questions-ask-save'))
    expect(sent).toHaveLength(1)
    const add = sent[0] as Extract<QuestionCommand, { type: 'add_question' }>
    expect(add.questions[0]!.anchor).toEqual({ elementIds: ['C1'], documentRefs: [{ kind: 'view', id: 'v-l1' }] })
    const stored = must(m, add)
    const question = Object.values(stored.elements).find((e) => e.kind === 'question')!
    expect(questionDrawingRefs(stored, question.id)).toEqual([{ kind: 'view', id: 'v-l1' }])
  })

  it('the Ask dialog sends no documentRefs when none are named', () => {
    const sent: QuestionCommand[] = []
    show(<AskQuestionDialog open elementIds={['C1' as never]} aboutLabel="C1" model={model()} submit={(c) => (sent.push(c), null)} onClose={() => undefined} />)
    fireEvent.change(screen.getByTestId('questions-ask-text'), { target: { value: 'x?' } })
    fireEvent.click(screen.getByTestId('questions-ask-save'))
    expect((sent[0] as Extract<QuestionCommand, { type: 'add_question' }>).questions[0]!.anchor).toEqual({ elementIds: ['C1'] })
  })
})
