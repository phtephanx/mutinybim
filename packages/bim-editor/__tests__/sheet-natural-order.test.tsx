import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, documentIndex, executeCommand, setOrder, withUpgradePolicy, type Command, type ModelState, asRevision } from '@permitzip/bim-kernel'
import { comparisonSheets } from '../src/editor/branches/pinned-comparison'
import { drawingChoices } from '../src/editor/questions/drawing-refs'
import { TooltipProvider } from '../src/ui/tooltip'
import { ViewsSheetsPanel } from '../src/editor/views-sheets/ViewsSheetsPanel'

function run(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd))
  if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`)
  return { ...res.model, revision: asRevision(model.revision + 1) }
}

function modelWithLevel(): ModelState {
  const empty: ModelState = { modelId: 'sheet-natural-order', revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  return run(empty, { type: 'create_level', levelId: 'lvl-1', name: 'L1', elevationMm: 0 })
}

function panel(model: ModelState) {
  return (
    <TooltipProvider>
      <ViewsSheetsPanel model={model} canEdit blockedReason="" open={{ kind: 'model', mode: '3d' }} onOpen={jest.fn()} onRequest={jest.fn()} onRenameView={jest.fn()} />
    </TooltipProvider>
  )
}

function rowNumbers(): string[] {
  return Array.from(document.querySelectorAll('[data-testid^="sheet-row-"]')).map((row) => (row.getAttribute('data-testid') ?? '').replace('sheet-row-', ''))
}

function withSheets(model: ModelState, sheets: readonly (readonly [string, string, number?])[]): ModelState {
  return sheets.reduce((m, [sheetId, number, sortOrder]) => run(m, { type: 'create_sheet', sheetId, number, name: `Sheet ${number}`, ...(sortOrder === undefined ? {} : { sortOrder }) }), model)
}

describe('Sheet browser order', () => {
  beforeAll(() => {
    HTMLElement.prototype.hasPointerCapture = () => false
    HTMLElement.prototype.setPointerCapture = () => undefined
    HTMLElement.prototype.releasePointerCapture = () => undefined
    HTMLElement.prototype.scrollIntoView = () => undefined
  })

  test('sheets created out of order list in number order, even when only some carry a sortOrder', () => {
    const m = withSheets(modelWithLevel(), [['a', 'S-107', 10], ['b', 'S-201', 20], ['c', 'S-001'], ['d', 'S-100'], ['e', 'S-101'], ['f', 'S-102'], ['g', 'S-106']])
    render(panel(m))
    expect(rowNumbers()).toEqual(['S-001', 'S-100', 'S-101', 'S-102', 'S-106', 'S-107', 'S-201'])
  })

  test('adding S-001 after S-201 puts it first, and renaming re-sorts without touching other numbers', () => {
    let m = withSheets(modelWithLevel(), [['a', 'S-100'], ['b', 'S-201']])
    const view = render(panel(m))
    expect(rowNumbers()).toEqual(['S-100', 'S-201'])
    m = withSheets(m, [['c', 'S-001']])
    view.rerender(panel(m))
    expect(rowNumbers()).toEqual(['S-001', 'S-100', 'S-201'])
    m = run(m, { type: 'set_sheet_properties', sheetId: 'a', number: 'S-300' })
    view.rerender(panel(m))
    expect(rowNumbers()).toEqual(['S-001', 'S-201', 'S-300'])
  })

  test('S-9 before S-10, suffixes after their base, leading zeros kept', () => {
    const m = withSheets(modelWithLevel(), [['a', 'S-10'], ['b', 'S-9'], ['c', 'S-101A'], ['d', 'S-101'], ['e', 'S-002']])
    render(panel(m))
    expect(rowNumbers()).toEqual(['S-002', 'S-9', 'S-10', 'S-101', 'S-101A'])
  })

  test('grouping views by sheet follows the printed set with unplaced views last', async () => {
    let model = withSheets(modelWithLevel(), [['a', 'A-101'], ['s', 'S-9']])
    for (const [id, sortOrder] of [['a', 1], ['s', 2], ['unplaced', 0]] as const) {
      const viewId = `plan-${id}`
      model = run(model, {
        type: 'create_view', viewId, name: viewId, viewType: 'floor_plan',
        crop: { min: { x: 0, y: 0 }, max: { x: 2000, y: 2000 } },
        props: { level: 'L1', scale: 100, sortOrder },
      })
      if (id !== 'unplaced') model = run(model, { type: 'place_viewport', viewportId: `vp-${id}`, sheetId: id, viewId, center: { x: 200, y: 200 } })
    }
    render(panel(model))
    fireEvent.keyDown(screen.getByTestId('views-group-sort-trigger'), { key: 'Enter' })
    fireEvent.click(await screen.findByText('Sheet placement'))
    const views = within(screen.getByTestId('views-section-content'))
    expect(views.getAllByText(/^(Sheet S-9|Sheet A-101|Unplaced views)$/).map((el) => el.textContent))
      .toEqual(['Sheet S-9', 'Sheet A-101', 'Unplaced views'])
  })

  test('question references and comparisons use sheet order while changed pages stay first', () => {
    const before = withSheets(modelWithLevel(), [['a', 'M-101'], ['b', 'A-001'], ['c', 'S-10'], ['d', 'S-9']])
    const after = run(before, { type: 'delete_sheet', sheetId: 'd' })
    const expected = ['S-9', 'S-10', 'A-001', 'M-101']
    expect(drawingChoices(before).map((row) => row.label.split(' ')[0])).toEqual(expected)
    const all = comparisonSheets(before, after, [])
    expect(all.map((row) => row.number)).toEqual(expected)
    const changes = all.filter((row) => row.number === 'M-101')
    expect(comparisonSheets(before, after, changes).map((row) => row.number)).toEqual(['M-101', 'S-9', 'S-10', 'A-001'])
  })

  test('groups follow drawing-set order and the browser matches the print order', () => {
    const m = withSheets(modelWithLevel(), [['a', 'M-101'], ['b', 'A-001'], ['c', 'S-201'], ['d', 'S-001']])
    render(panel(m))
    const shown = rowNumbers()
    expect(shown).toEqual(['S-001', 'S-201', 'A-001', 'M-101'])
    expect(setOrder(documentIndex(m).sheets).map((s) => s.number)).toEqual(shown)
  })
})
