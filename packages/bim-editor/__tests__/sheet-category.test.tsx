import type { ReactElement } from 'react'
import '@testing-library/jest-dom'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_SETTINGS, DISCIPLINE_POINT, asElementId, executeCommand, withUpgradePolicy, type Command, type DisciplineDef, type ModelState, type Revision } from '@permitzip/bim-kernel'
import { PACK_CONTRACT_VERSION, PackSet, contribute, definePack, withPackSet } from '@permitzip/bim-kernel/packs'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import { SheetDialog } from '../src/editor/views-sheets/ViewsSheetsDialogs'
import { ViewsSheetsPanel } from '../src/editor/views-sheets/ViewsSheetsPanel'
import { sheetCategoryCommandFields, sheetGroupLabel, suggestSheetDiscipline } from '../src/editor/views-sheets/sheet-category'

const id = (s: string) => asElementId(s)

function run(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd))
  if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`)
  return { ...res.model, revision: (model.revision + 1) as Revision }
}

function modelWithLevel(): ModelState {
  const empty: ModelState = { modelId: 'sheet-category', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  return run(empty, { type: 'create_level', levelId: 'lvl-1', name: 'L1', elevationMm: 0 })
}

describe('Sheet category and browser group', () => {
  beforeAll(() => {
    // Radix measures the guide checkbox in browsers. JSDOM has no layout observer.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false
    HTMLElement.prototype.setPointerCapture = () => undefined
    HTMLElement.prototype.releasePointerCapture = () => undefined
    HTMLElement.prototype.scrollIntoView = () => undefined
  })

  function sheetHost() {
    return createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  }

  function sheetIn(model: ModelState, elementId: string) {
    const el = model.elements[id(elementId)]
    if (!el || el.kind !== 'sheet') throw new Error(`missing sheet ${elementId}`)
    return el
  }

  function renderDialog(node: ReactElement) {
    return render(<EditorHostProvider host={sheetHost()}>{node}</EditorHostProvider>)
  }

  async function pickDiscipline(value: string) {
    const trigger = screen.getByTestId('sheet-discipline')
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    fireEvent.pointerUp(trigger, { button: 0, pointerType: 'mouse' })
    fireEvent.click(trigger)
    const option = await screen.findByTestId(value === 'none' ? 'sheet-discipline-none' : `sheet-discipline-${value}`)
    fireEvent.pointerUp(option, { button: 0, pointerType: 'mouse' })
    fireEvent.click(option)
  }

  function panel(model: ModelState, onRequest = jest.fn()) {
    return (
      <TooltipProvider>
        <ViewsSheetsPanel model={model} canEdit blockedReason="" open={{ kind: 'model', mode: '3d' }} onOpen={jest.fn()} onRequest={onRequest} onRenameView={jest.fn()} />
      </TooltipProvider>
    )
  }

  function sheetHeading(rowTestId: string): string {
    const row = screen.getByTestId(rowTestId)
    const group = row.closest('[data-slot="collapsible"]')
    return group?.querySelector('[data-slot="collapsible-trigger"]')?.textContent ?? ''
  }

  test('sidebar group falls back to the number-suggested discipline when none is stored', () => {
    expect(sheetGroupLabel(undefined, undefined, 'E-101')).toBe('Electrical')
    expect(sheetGroupLabel(undefined, undefined, 'M-101')).toBe('Mechanical')
    expect(sheetGroupLabel(undefined, undefined, 'Q-1')).toBe('Other')
    expect(sheetGroupLabel(undefined, 'structure', 'E-101')).toBe('Structural')
    expect(sheetGroupLabel('Power plans', undefined, 'E-101')).toBe('Power plans')
  })

  test('suggestSheetDiscipline reads prefixes from the discipline registry', () => {
    expect(suggestSheetDiscipline('E-101')).toBe('electrical')
    expect(suggestSheetDiscipline('e101')).toBe('electrical')
    expect(suggestSheetDiscipline('ED-1')).toBe('electrical')
    expect(suggestSheetDiscipline('M-101')).toBe('mechanical')
    expect(suggestSheetDiscipline('MD2.01')).toBe('mechanical')
    expect(suggestSheetDiscipline('P-101')).toBe('plumbing')
    expect(suggestSheetDiscipline('PD-201')).toBe('plumbing')
    expect(suggestSheetDiscipline('FP-1')).toBe('fire_protection')
    expect(suggestSheetDiscipline('A-101')).toBe('architecture')
    expect(suggestSheetDiscipline('AD-1')).toBe('architecture')
    expect(suggestSheetDiscipline('S-101')).toBe('structure')
    expect(suggestSheetDiscipline('C-101')).toBe('civil')
    expect(suggestSheetDiscipline('CS-1')).toBe('civil')
    expect(suggestSheetDiscipline('G-001')).toBe('general')
    expect(suggestSheetDiscipline('Q-1')).toBeNull()
    expect(suggestSheetDiscipline('101')).toBeNull()

    const elevators: DisciplineDef = { id: 'vt.elevators', label: 'Elevators', display: { colour: '#0f766e' }, sheetPrefixes: ['VT'] }
    const pack = definePack({ id: 'vt', name: 'Vertical transportation', version: '1.0.0', kernel: `^${PACK_CONTRACT_VERSION}` }, [contribute(DISCIPLINE_POINT, [elevators])])
    withPackSet(PackSet.create([pack]), () => {
      expect(suggestSheetDiscipline('VT-1')).toBe('vt.elevators')
      expect(suggestSheetDiscipline('E-101')).toBe('electrical')
    })
  })

  test('SheetDialog explicitly hides visible guides without changing the title block', async () => {
    const m = run(modelWithLevel(), { type: 'create_sheet', sheetId: 'layout', number: 'A-100', name: 'Layout', showAlignmentGuides: true })
    const onSave = jest.fn(() => null)
    renderDialog(<SheetDialog sheet={sheetIn(m, 'layout')} suggestedNumber="A-100" onCancel={jest.fn()} onSave={onSave} />)
    const checkbox = screen.getByTestId('sheet-guides')
    expect(checkbox).toBeChecked()
    fireEvent.click(checkbox)
    const save = screen.getByRole('button', { name: /^save$/i })
    await waitFor(() => expect(save).toBeEnabled())
    await act(async () => { fireEvent.click(save) })
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ showAlignmentGuides: false, titleBlockRow: null }))
  })

  test('SheetDialog pre-populates discipline and browser group, and save passes updates or null when cleared', async () => {
    let m = modelWithLevel()
    m = run(m, { type: 'create_sheet', sheetId: 's-power', number: 'E-101', name: 'Power plan', discipline: 'electrical', group: 'Power' })
    const onSave = jest.fn(() => null)
    renderDialog(<SheetDialog sheet={sheetIn(m, 's-power')} suggestedNumber="M-101" onCancel={jest.fn()} onSave={onSave} />)

    expect(screen.getByTestId('sheet-discipline')).toHaveAttribute('data-value', 'electrical')
    expect(screen.getByTestId('sheet-browser-group')).toHaveValue('Power')
    expect(screen.getByText(/when this is filled in, it is the sidebar heading/i)).toBeInTheDocument()

    fireEvent.change(screen.getByTestId('sheet-browser-group'), { target: { value: 'Power plans' } })
    await pickDiscipline('structure')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    })
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ discipline: 'structure', group: 'Power plans', number: 'E-101', name: 'Power plan' }))

    fireEvent.change(screen.getByTestId('sheet-browser-group'), { target: { value: '   ' } })
    await pickDiscipline('none')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }))
    })
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ discipline: null, group: null }))
  })

  test('a new sheet suggests discipline from the number until the dropdown is touched, and create omits null', async () => {
    const onSave = jest.fn(() => null)
    renderDialog(<SheetDialog sheet={null} suggestedNumber="M-101" onCancel={jest.fn()} onSave={onSave} />)
    expect(screen.getByTestId('sheet-discipline')).toHaveAttribute('data-value', 'mechanical')

    fireEvent.change(screen.getByLabelText('Number'), { target: { value: 'E-201' } })
    expect(screen.getByTestId('sheet-discipline')).toHaveAttribute('data-value', 'electrical')

    await pickDiscipline('architecture')
    fireEvent.change(screen.getByLabelText('Number'), { target: { value: 'P-201' } })
    expect(screen.getByTestId('sheet-discipline')).toHaveAttribute('data-value', 'architecture')

    fireEvent.change(screen.getByTestId('sheet-browser-group'), { target: { value: 'Floor plans' } })
    await waitFor(() => expect(screen.getByRole('button', { name: /create and open/i })).toBeEnabled())
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /create and open/i }))
    })
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ discipline: 'architecture', group: 'Floor plans', number: 'P-201' }))
    expect(sheetCategoryCommandFields({ discipline: 'architecture', group: 'Floor plans' }, 'create')).toEqual({ discipline: 'architecture', group: 'Floor plans' })

    const cleared = jest.fn(() => null)
    renderDialog(<SheetDialog sheet={null} suggestedNumber="Q-001" onCancel={jest.fn()} onSave={cleared} />)
    await waitFor(() => expect(screen.getAllByRole('button', { name: /create and open/i }).at(-1)).toBeEnabled())
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /create and open/i }).at(-1)!)
    })
    expect(cleared).toHaveBeenCalledWith(expect.objectContaining({ discipline: null, group: null }))
    expect(sheetCategoryCommandFields({ discipline: null, group: null }, 'create')).toEqual({})
    expect(sheetCategoryCommandFields({ discipline: null, group: null }, 'edit')).toEqual({ discipline: null, group: null })
  })

  test('ViewsSheetsPanel groups an unset E- sheet under Electrical from its number and lets a browser group override the heading', () => {
    let m = modelWithLevel()
    m = run(m, { type: 'create_sheet', sheetId: 's-arch', number: 'A-101', name: 'Floor plan', discipline: 'architecture' })
    m = run(m, { type: 'create_sheet', sheetId: 's-power', number: 'E-101', name: 'Power plan' })
    m = run(m, { type: 'create_sheet', sheetId: 's-fp', number: 'FP-101', name: 'Life safety', discipline: 'fire_protection' })
    const { rerender } = render(panel(m))

    expect(screen.getByTestId('sheet-groups')).toBeInTheDocument()
    expect(sheetHeading('sheet-row-A-101')).toMatch(/Architectural/)
    expect(sheetHeading('sheet-row-E-101')).toMatch(/Electrical/)
    expect(sheetHeading('sheet-row-FP-101')).toMatch(/Fire protection/)

    const electrical = run(m, { type: 'set_sheet_properties', sheetId: 's-power', discipline: 'electrical' })
    rerender(panel(electrical))
    expect(sheetHeading('sheet-row-E-101')).toMatch(/Electrical/)
    expect(sheetHeading('sheet-row-E-101')).not.toMatch(/Other/)

    const grouped = run(electrical, { type: 'set_sheet_properties', sheetId: 's-power', group: 'Power plans' })
    rerender(panel(grouped))
    expect(sheetHeading('sheet-row-E-101')).toMatch(/Power plans/)
  })

  function openMenuButton(name: string) {
    const trigger = screen.getByRole('button', { name })
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    fireEvent.pointerUp(trigger, { button: 0, pointerType: 'mouse' })
    fireEvent.keyDown(trigger, { key: 'Enter' })
  }

  test('the sheet menu opens properties, sets the category, and says when a browser group still names the heading', async () => {
    let m = modelWithLevel()
    m = run(m, { type: 'create_sheet', sheetId: 's-power', number: 'E-101', name: 'Power plan', group: 'Power plans' })
    const onRequest = jest.fn()
    render(panel(m, onRequest))

    openMenuButton('Actions for sheet E-101')
    fireEvent.click(await screen.findByTestId('sheet-properties-E-101'))
    expect(onRequest).toHaveBeenCalledWith(expect.objectContaining({ kind: 'edit_sheet', sheet: expect.objectContaining({ number: 'E-101' }) }))

    openMenuButton('Actions for sheet E-101')
    const category = await screen.findByTestId('sheet-category-E-101')
    fireEvent.keyDown(category, { key: 'ArrowRight' })
    expect(await screen.findByTestId('sheet-category-group-note-E-101')).toHaveTextContent(/Power plans/)
    fireEvent.click(await screen.findByTestId('sheet-category-E-101-architecture'))
    expect(onRequest).toHaveBeenCalledWith(expect.objectContaining({ kind: 'set_sheet_discipline', discipline: 'architecture', sheet: expect.objectContaining({ number: 'E-101' }) }))
    const categoryCall = onRequest.mock.calls.find((call) => call[0]?.kind === 'set_sheet_discipline')
    expect(categoryCall?.[0]).not.toHaveProperty('group')
  })
})
