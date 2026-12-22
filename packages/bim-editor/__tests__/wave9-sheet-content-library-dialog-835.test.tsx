/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react'
import {
  DEFAULT_SETTINGS,
  DETAIL_ASSEMBLY_POINT,
  DRAFTING_CAD_STANDARDS_FEATURE,
  DRAFTING_COMPONENT_OPTIONS_FEATURE,
  asRevision,
  buildSheetSceneFor,
  commandSchema,
  executeCommand,
  sheetDrawingArea,
  type Command,
  type DetailAssemblyDef,
  type ModelState,
  type Sheet,
} from '@permitzip/bim-kernel'
import {
  PackSet,
  bindModelPacks,
  contribute,
  definePack,
  unbindModelPacks,
  withPackSet,
} from '@permitzip/bim-kernel/packs'
import {
  BUILTIN_LEGEND_MECHANICAL_ID,
  BUILTIN_SPEC_SHEET_ELECTRICAL_ID,
  BUILTIN_SPEC_SHEET_MECHANICAL_ID,
} from '@permitzip/bim-library'
import { SheetContentLibraryDialog, buildSheetContentPlacementBatch, collectSheetContentEntries } from '../src/editor/views-sheets/SheetContentLibraryDialog'

beforeAll(() => {
  if (typeof globalThis.PointerEvent === 'undefined') {
    ;(globalThis as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent
  }
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.setPointerCapture ??= () => undefined
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.scrollIntoView ??= () => undefined
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

const TEST_ASSEMBLY: DetailAssemblyDef = {
  id: 'demo.trapeze_detail',
  name: 'Standard Trapeze Support Detail',
  discipline: 'mechanical',
  category: 'hangers_supports',
  description: 'Trapeze strut hanger detail with concrete anchors.',
  standardRef: 'SMACNA Fig. 5-4',
  defaultScale: 12,
  widthMm: 900,
  heightMm: 700,
  items: [
    {
      id: 'top-line',
      kind: 'line',
      points: [{ x: 0, y: 600 }, { x: 800, y: 600 }],
      lineStyle: { weight: 'wide' },
    },
    {
      id: 'hanger',
      kind: 'component',
      at: { x: 100, y: 120 },
      component: { symbolId: 'trapeze_hanger', widthMm: 600, heightMm: 420 },
    },
    {
      id: 'note',
      kind: 'text_note',
      at: { x: 740, y: 420 },
      width: 50,
      text: '3/8" THREADED ROD AT 8 FT O.C.',
      leader: { x: 640, y: 360 },
    },
  ],
}

const TEST_PACK = definePack(
  { id: 'demo', name: 'Demo', version: '1.0.0', kernel: '^1.0.0' },
  [contribute(DETAIL_ASSEMBLY_POINT, [TEST_ASSEMBLY])],
)
const TEST_PACK_SET = PackSet.create([TEST_PACK])

function makeModelWithSheet(): { model: ModelState; sheet: Sheet } {
  const base: ModelState = {
    modelId: 'wave9-dialog-test',
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  }
  const created = executeCommand(
    base,
    commandSchema.parse({
      type: 'create_sheet',
      sheetId: 'sheet-m501',
      number: 'M-501',
      name: 'Mechanical Details & Specs',
    }),
  )
  if (!created.ok) throw new Error('failed to create test sheet')
  const sheet = created.model.elements['sheet-m501']
  if (!sheet || sheet.kind !== 'sheet') throw new Error('missing sheet')
  return { model: { ...created.model, revision: asRevision(1) }, sheet }
}

function chooseSelectOption(testId: string, option: RegExp) {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' })
}

describe('Wave 9 #835.4 — SheetContentLibraryDialog', () => {
  beforeEach(() => {
    bindModelPacks('wave9-dialog-test', TEST_PACK_SET)
  })

  afterEach(() => {
    unbindModelPacks('wave9-dialog-test')
  })

  it('filters items by search text, discipline, and content kind', () => {
    const { model, sheet } = makeModelWithSheet()
    render(
      <SheetContentLibraryDialog
        sheet={sheet}
        model={model}
        submit={jest.fn(() => null)}
        onClose={jest.fn()}
        onPlaced={jest.fn()}
      />,
    )

    expect(screen.getByTestId('sheet-content-library-dialog')).toBeInTheDocument()
    expect(screen.getByTestId('sheet-content-library-place')).toBeDisabled()
    expect(screen.getByTestId(`sheet-content-row-${BUILTIN_SPEC_SHEET_MECHANICAL_ID}`)).toBeInTheDocument()
    expect(screen.getByTestId(`sheet-content-row-${BUILTIN_SPEC_SHEET_ELECTRICAL_ID}`)).toBeInTheDocument()
    expect(screen.getByTestId(`sheet-content-row-${BUILTIN_LEGEND_MECHANICAL_ID}`)).toBeInTheDocument()
    expect(screen.getByTestId('sheet-content-row-assembly:demo.trapeze_detail')).toBeInTheDocument()

    // Filter by search
    fireEvent.change(screen.getByTestId('sheet-content-library-search'), {
      target: { value: 'Division 26' },
    })
    expect(screen.getByTestId(`sheet-content-row-${BUILTIN_SPEC_SHEET_ELECTRICAL_ID}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`sheet-content-row-${BUILTIN_SPEC_SHEET_MECHANICAL_ID}`)).toBeNull()

    // Empty state on unmatched search
    fireEvent.change(screen.getByTestId('sheet-content-library-search'), {
      target: { value: 'no-such-sheet-item' },
    })
    expect(screen.getByTestId('sheet-content-library-empty')).toBeInTheDocument()

    // Clear search and filter by discipline = Mechanical
    fireEvent.change(screen.getByTestId('sheet-content-library-search'), {
      target: { value: '' },
    })
    chooseSelectOption('sheet-content-library-discipline', /Mechanical/i)
    expect(screen.getByTestId(`sheet-content-row-${BUILTIN_SPEC_SHEET_MECHANICAL_ID}`)).toBeInTheDocument()
    expect(screen.getByTestId(`sheet-content-row-${BUILTIN_LEGEND_MECHANICAL_ID}`)).toBeInTheDocument()
    expect(screen.getByTestId('sheet-content-row-assembly:demo.trapeze_detail')).toBeInTheDocument()
    expect(screen.queryByTestId(`sheet-content-row-${BUILTIN_SPEC_SHEET_ELECTRICAL_ID}`)).toBeNull()

    // Kind chip filter
    fireEvent.click(screen.getByTestId('sheet-content-filter-detail_assembly'))
    expect(screen.getByTestId('sheet-content-row-assembly:demo.trapeze_detail')).toBeInTheDocument()
    expect(screen.queryByTestId(`sheet-content-row-${BUILTIN_SPEC_SHEET_MECHANICAL_ID}`)).toBeNull()
  })

  it('previews a masked note locally, but measures placement with the current server features only', () => {
    const { model, sheet } = makeModelWithSheet()
    const masked: DetailAssemblyDef = {
      ...TEST_ASSEMBLY,
      items: TEST_ASSEMBLY.items.map((item) => item.kind === 'text_note' ? { ...item, mask: true } : item),
    }
    const pack = definePack(
      { id: 'demo', name: 'Demo', version: '1.0.0', kernel: '^1.0.0' },
      [contribute(DETAIL_ASSEMBLY_POINT, [masked])],
    )
    bindModelPacks(model.modelId, PackSet.create([pack]))
    let features: string[] | undefined
    // Simulate a final peer refusing the write. The measurement policy must have
    // been restored before submit, even when the server advertised support.
    const submit = jest.fn((cmd: Command) => {
      const result = executeCommand(model, cmd)
      return result.ok ? null : result.error.message
    })
    const onPlaced = jest.fn()
    render(
      <SheetContentLibraryDialog sheet={sheet} model={model} submit={submit} onClose={jest.fn()}
        onPlaced={onPlaced} getServerFeatures={() => features} />,
    )
    fireEvent.click(screen.getByTestId('sheet-content-preview-assembly:demo.trapeze_detail'))
    expect(screen.getByTestId('sheet-content-preview-image')).toBeVisible()
    expect(submit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('sheet-content-check-assembly:demo.trapeze_detail'))
    const place = screen.getByTestId('sheet-content-library-place')
    fireEvent.click(place)
    expect(screen.getByTestId('sheet-content-library-error')).toHaveTextContent(/older version/)
    features = [DRAFTING_COMPONENT_OPTIONS_FEATURE]
    fireEvent.click(place)
    expect(submit).not.toHaveBeenCalled()
    features = [DRAFTING_CAD_STANDARDS_FEATURE]
    fireEvent.click(place)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('sheet-content-library-error')).toHaveTextContent(/older version/)
    expect(onPlaced).not.toHaveBeenCalled()
    features = []
    fireEvent.click(place)
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('multi-checks spec sheet, legend, and detail assembly and places them in one atomic batch_edits command', () => {
    const { model, sheet } = makeModelWithSheet()
    const submitted: Command[] = []
    const submit = jest.fn((cmd: Command) => {
      submitted.push(cmd)
      return null
    })
    const onPlaced = jest.fn()

    render(
      <SheetContentLibraryDialog
        sheet={sheet}
        model={model}
        submit={submit}
        onClose={jest.fn()}
        onPlaced={onPlaced}
      />,
    )

    fireEvent.click(screen.getByTestId(`sheet-content-check-${BUILTIN_SPEC_SHEET_MECHANICAL_ID}`))
    fireEvent.click(screen.getByTestId(`sheet-content-check-${BUILTIN_LEGEND_MECHANICAL_ID}`))
    fireEvent.click(screen.getByTestId('sheet-content-check-assembly:demo.trapeze_detail'))

    expect(screen.getByTestId('sheet-content-library-count')).toHaveTextContent('3 items selected')
    const placeBtn = screen.getByTestId('sheet-content-library-place')
    expect(placeBtn).not.toBeDisabled()

    fireEvent.click(placeBtn)

    // Exactly one atomic batch_edits command submitted
    expect(submit).toHaveBeenCalledTimes(1)
    expect(onPlaced).toHaveBeenCalledTimes(1)
    const placedIds = onPlaced.mock.calls[0]?.[0] as readonly string[]
    expect(placedIds).toHaveLength(3)

    const batch = submitted[0]
    expect(batch?.type).toBe('batch_edits')
    if (batch?.type !== 'batch_edits') throw new Error('expected batch_edits')

    const area = sheetDrawingArea(sheet)
    const fieldBlocks = batch.commands.filter((c) => c.type === 'add_field_block')
    expect(fieldBlocks).toHaveLength(2)

    const specStep = fieldBlocks.find((c) => c.type === 'add_field_block' && !c.block.table)
    expect(specStep?.type).toBe('add_field_block')
    if (specStep?.type === 'add_field_block') {
      expect(specStep.block.template).toContain('23 31 13')
      expect(specStep.at.x).toBeGreaterThanOrEqual(area.min.x)
      expect(specStep.at.y).toBeGreaterThanOrEqual(area.min.y)
      expect(specStep.at.x).toBeLessThanOrEqual(area.max.x)
      expect(specStep.at.y).toBeLessThanOrEqual(area.max.y)
    }

    const legendStep = fieldBlocks.find((c) => c.type === 'add_field_block' && c.block.table?.kind === 'legend')
    expect(legendStep?.type).toBe('add_field_block')

    expect(batch.commands.some((c) => c.type === 'create_view' && c.viewType === 'detail')).toBe(true)
    expect(batch.commands.some((c) => c.type === 'set_view_crop' && c.fit === true)).toBe(true)
    const vpStep = batch.commands.find((c) => c.type === 'place_viewport')
    expect(vpStep?.type).toBe('place_viewport')
    if (vpStep?.type === 'place_viewport') {
      expect(vpStep.center.x).toBeGreaterThanOrEqual(area.min.x)
      expect(vpStep.center.x).toBeLessThanOrEqual(area.max.x)
      expect(vpStep.center.y).toBeGreaterThanOrEqual(area.min.y)
      expect(vpStep.center.y).toBeLessThanOrEqual(area.max.y)
    }

    // End-to-end execution through real bim-kernel commandSchema + executeCommand
    const executed = withPackSet(TEST_PACK_SET, () => executeCommand(model, commandSchema.parse(batch)))
    expect(executed.ok).toBe(true)
  })

  it('keeps repeated placements clear of the printed legend and the earlier batch', () => {
    const { model, sheet } = makeModelWithSheet()
    const entries = collectSheetContentEntries(model)
    const legend = entries.find((e) => e.id === BUILTIN_LEGEND_MECHANICAL_ID)
    const spec = entries.find((e) => e.id === BUILTIN_SPEC_SHEET_MECHANICAL_ID)
    if (!legend || !spec) throw new Error('missing library entries')

    const first = buildSheetContentPlacementBatch(sheet, model, [legend, spec], (prefix) => prefix + '-1')
    if (!first) throw new Error('expected first placement')
    const placed = executeCommand(model, commandSchema.parse(first.command))
    if (!placed.ok) throw new Error(placed.error.message)
    const second = buildSheetContentPlacementBatch(sheet, placed.model, [spec], (prefix) => prefix + '-2')
    if (!second) throw new Error('expected second placement')
    const again = executeCommand(placed.model, commandSchema.parse(second.command))
    if (!again.ok) throw new Error(again.error.message)

    const area = sheetDrawingArea(sheet)
    const boxes = Object.values(buildSheetSceneFor(again.model, sheet.id, { projectName: '' }).itemBounds ?? {})
    expect(boxes).toHaveLength(3)
    for (const [i, box] of boxes.entries()) {
      expect(box.x + box.w).toBeLessThanOrEqual(area.max.x)
      expect(box.y + box.h).toBeLessThanOrEqual(area.max.y)
      for (const other of boxes.slice(i + 1)) {
        expect(box.x + box.w <= other.x || other.x + other.w <= box.x ||
          box.y + box.h <= other.y || other.y + other.h <= box.y).toBe(true)
      }
    }
  })

  it('refuses the whole selection when existing drawings occupy the sheet', () => {
    const { model, sheet } = makeModelWithSheet()
    const area = sheetDrawingArea(sheet)
    const full = executeCommand(model, commandSchema.parse({
      type: 'add_drawing_item', itemId: 'reserved', ownerId: sheet.id, shape: 'rect', points: [area.min, area.max],
    }))
    if (!full.ok) throw new Error(full.error.message)
    const submit = jest.fn()
    const onPlaced = jest.fn()
    render(
      <SheetContentLibraryDialog sheet={sheet} model={full.model} submit={submit} onClose={jest.fn()} onPlaced={onPlaced} />,
    )
    fireEvent.click(screen.getByTestId(`sheet-content-check-${BUILTIN_SPEC_SHEET_MECHANICAL_ID}`))
    fireEvent.click(screen.getByTestId(`sheet-content-check-${BUILTIN_LEGEND_MECHANICAL_ID}`))
    fireEvent.click(screen.getByTestId('sheet-content-library-place'))
    expect(submit).not.toHaveBeenCalled()
    expect(onPlaced).not.toHaveBeenCalled()
    expect(screen.getByTestId('sheet-content-library-error')).toHaveTextContent(/not enough space/i)
  })

  it('surfaces submission refusals cleanly without invoking onPlaced', () => {
    const { model, sheet } = makeModelWithSheet()
    const onPlaced = jest.fn()

    render(
      <SheetContentLibraryDialog
        sheet={sheet}
        model={model}
        submit={() => 'Sheet is locked for issue.'}
        onClose={jest.fn()}
        onPlaced={onPlaced}
      />,
    )

    fireEvent.click(screen.getByTestId(`sheet-content-check-${BUILTIN_LEGEND_MECHANICAL_ID}`))
    fireEvent.click(screen.getByTestId('sheet-content-library-place'))

    expect(screen.getByTestId('sheet-content-library-error')).toHaveTextContent('Sheet is locked for issue.')
    expect(onPlaced).not.toHaveBeenCalled()
  })
})
