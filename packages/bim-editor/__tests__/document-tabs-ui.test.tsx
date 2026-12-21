import '@testing-library/jest-dom'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from '@permitzip/bim-kernel'
import { TooltipProvider } from '../src/ui/tooltip'
import { DocumentTabBar } from '../src/editor/views-sheets/DocumentTabBar'
import { ViewsSheetsPanel } from '../src/editor/views-sheets/ViewsSheetsPanel'

function run(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd))
  if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.message}`)
  return { ...res.model, revision: (model.revision + 1) as Revision }
}

function modelWithViewAndSheet(): ModelState {
  let model: ModelState = { modelId: 'tabs', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  model = run(model, { type: 'create_level', levelId: 'lvl-1', name: 'Level 1', elevationMm: 0 })
  model = run(model, { type: 'create_view', viewId: 'v-l1', name: 'Level 1', viewType: 'floor_plan', props: { level: 'Level 1', scale: 96 } })
  model = run(model, { type: 'create_sheet', sheetId: 's-m101', number: 'M1.01', name: 'First floor HVAC' })
  return model
}

describe('document tab bar', () => {
  beforeAll(() => {
    // Focusing the displayed document opens its Radix tooltip in jsdom.
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  })

  test.each([true, false])('closing a document from the keyboard keeps focus on the displayed document (active=%s)', (active) => {
    const first = { item: { kind: 'sheet' as const, id: 's-m101' }, kindLabel: 'Sheet', label: 'M1.01', title: 'M1.01 First floor HVAC' }
    const second = { item: { kind: 'view' as const, id: 'v-l1' }, kindLabel: 'View', label: 'Level 1', title: 'Level 1' }
    const actions = { onActivate: jest.fn(), onClose: jest.fn() }
    const { rerender } = render(<DocumentTabBar tabs={[first, second]} active={active ? first.item : second.item} {...actions} />)
    const close = screen.getByRole('button', { name: 'Close M1.01 First floor HVAC' })
    close.focus()
    fireEvent.click(close, { detail: 0 })
    expect(actions.onClose).toHaveBeenCalledWith(first.item)
    rerender(<DocumentTabBar tabs={[second]} active={second.item} {...actions} />)
    expect(screen.getByRole('button', { name: /^View.*Level 1/ })).toHaveFocus()
  })

  test('clicking a tab shows it, and closing it shows the one beside it', () => {
    const onActivate = jest.fn()
    const onClose = jest.fn()
    const tabs = [
      { item: { kind: 'sheet' as const, id: 's-m101' }, kindLabel: 'Sheet', label: 'M1.01', title: 'M1.01 First floor HVAC' },
      { item: { kind: 'view' as const, id: 'v-l1' }, kindLabel: 'View', label: 'Level 1', title: 'Level 1' },
    ]
    const { rerender } = render(<DocumentTabBar tabs={tabs} active={tabs[0]!.item} onActivate={onActivate} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: /^View.*Level 1/ }))
    expect(onActivate).toHaveBeenCalledWith(tabs[1]!.item)
    expect(screen.getByRole('button', { name: /^Sheet/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Switch document: M1.01, 2 open' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Close 3D model' })).not.toBeInTheDocument()

    rerender(<DocumentTabBar tabs={[tabs[0]!]} active={tabs[0]!.item} onActivate={onActivate} onClose={onClose} />)
    expect(screen.queryByRole('button', { name: /Close/ })).not.toBeInTheDocument()

    rerender(<DocumentTabBar tabs={tabs} active={tabs[0]!.item} onActivate={onActivate} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close M1.01 First floor HVAC' }))
    expect(onClose).toHaveBeenCalledWith(tabs[0]!.item)
  })
})

describe('views and sheets browser', () => {
  test('Enter releases search for walk keys only when the opened view starts a walkthrough', () => {
    const model = run(modelWithViewAndSheet(), {
      type: 'create_3d_view', viewId: 'v-approach', name: 'Stair approach',
      walkProfile: { eyeHeightMm: 1200, bandsMm: [50, 450], maxStepMm: 13 },
    })
    const onOpen = jest.fn()
    render(
      <TooltipProvider>
        <ViewsSheetsPanel model={model} canEdit blockedReason="" open={{ kind: 'model', mode: '3d' }} onOpen={onOpen} onRequest={jest.fn()} />
      </TooltipProvider>,
    )
    const search = screen.getByRole('searchbox', { name: 'Search views and sheets' })
    search.focus()
    fireEvent.change(search, { target: { value: 'level 1' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(search).toHaveFocus()
    fireEvent.change(search, { target: { value: 'stair approach' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onOpen).toHaveBeenLastCalledWith({ kind: 'view', id: 'v-approach' })
    expect(search).not.toHaveFocus()
    expect(search).toHaveValue('stair approach')
  })

  test('finds sheets and placed views together, then restores collapsed folders on Escape', () => {
    const model = run(modelWithViewAndSheet(), { type: 'place_viewport', viewportId: 'vp-1', sheetId: 's-m101', viewId: 'v-l1', center: { x: 400, y: 300 } })
    const onOpen = jest.fn()
    render(
      <TooltipProvider>
        <ViewsSheetsPanel model={model} canEdit blockedReason="" open={{ kind: 'model', mode: '3d' }} onOpen={onOpen} onRequest={jest.fn()} />
      </TooltipProvider>,
    )
    const search = screen.getByRole('searchbox', { name: 'Search views and sheets' })
    fireEvent.click(screen.getByRole('button', { name: /Floor plans/ }))
    expect(screen.queryByTestId('view-row-v-l1')).toBeNull()
    fireEvent.change(search, { target: { value: 'm1.01' } })
    expect(screen.getByTestId('sheet-row-M1.01')).toBeVisible()
    fireEvent.click(within(screen.getByTestId('view-row-v-l1')).getByText('Level 1'))
    expect(onOpen).toHaveBeenCalledWith({ kind: 'view', id: 'v-l1' })
    fireEvent.change(search, { target: { value: 'hvac first' } })
    expect(screen.getByTestId('sheet-row-M1.01')).toBeVisible()
    expect(screen.queryByTestId('view-row-v-l1')).toBeNull()
    fireEvent.change(search, { target: { value: 'absent' } })
    expect(screen.getByRole('status')).toHaveTextContent('No matching views or sheets')
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(search).toHaveValue('')
    expect(screen.getByRole('button', { name: /Floor plans/ })).toHaveAttribute('aria-expanded', 'false')
  })

  test('pages in browser order and stops at the edge of a drawing set', () => {
    const model = run(modelWithViewAndSheet(), { type: 'create_sheet', sheetId: 's-m102', number: 'M1.02', name: 'Second floor HVAC' })
    const onOpen = jest.fn()
    render(
      <TooltipProvider>
        <ViewsSheetsPanel model={model} canEdit blockedReason="" open={{ kind: 'sheet', id: 's-m101' }} onOpen={onOpen} onRequest={jest.fn()} />
      </TooltipProvider>,
    )
    const pager = within(screen.getByRole('group', { name: 'Browse drawing set' }))
    expect(pager.getByRole('button', { name: 'Previous sheet' })).toBeDisabled()
    fireEvent.click(pager.getByRole('button', { name: 'Next sheet' }))
    expect(onOpen).toHaveBeenCalledWith({ kind: 'sheet', id: 's-m102' })
  })

  test('a large drawing set starts with folders, keeping only the active branch open', () => {
    let model = modelWithViewAndSheet()
    for (let i = 1; i <= 20; i++) {
      model = run(model, { type: 'create_sheet', sheetId: 's-' + i, number: 'A-' + i, name: 'Architecture ' + i })
    }
    render(
      <TooltipProvider>
        <ViewsSheetsPanel model={model} canEdit blockedReason="" open={{ kind: 'sheet', id: 's-m101' }} onOpen={jest.fn()} onRequest={jest.fn()} />
      </TooltipProvider>,
    )
    expect(screen.getByTestId('sheet-row-M1.01')).toBeVisible()
    expect(screen.queryByTestId('sheet-row-A-1')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Architectural/ }))
    expect(screen.getByTestId('sheet-row-A-1')).toBeVisible()
  })

  test('a click opens a sheet or the plan in a tab', () => {
    const onOpen = jest.fn()
    render(
      <TooltipProvider>
        <ViewsSheetsPanel model={modelWithViewAndSheet()} canEdit blockedReason="" open={{ kind: 'model', mode: '3d' }} onOpen={onOpen} onRequest={jest.fn()} onRenameView={jest.fn(() => null)} />
      </TooltipProvider>,
    )

    fireEvent.click(within(screen.getByTestId('sheet-row-M1.01')).getByText('M1.01'))
    expect(onOpen).toHaveBeenCalledWith({ kind: 'sheet', id: 's-m101' })

    fireEvent.click(screen.getByTestId('open-row-plan'))
    expect(onOpen).toHaveBeenCalledWith({ kind: 'model', mode: 'plan' })
  })

  test('keeps Views open on a sheet for small models or empty sheets, and folds Views on a populated sheet in a large set', () => {
    const small = modelWithViewAndSheet()
    const { unmount } = render(
      <TooltipProvider>
        <ViewsSheetsPanel model={small} canEdit blockedReason="" open={{ kind: 'sheet', id: 's-m101' }} onOpen={jest.fn()} onRequest={jest.fn()} />
      </TooltipProvider>,
    )
    expect(screen.getByTestId('views-section-toggle')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('view-row-v-l1')).toBeVisible()
    unmount()

    let large = modelWithViewAndSheet()
    for (let i = 1; i <= 21; i++) {
      large = run(large, { type: 'create_view', viewId: `v-extra-${i}`, name: `Plan ${i}`, viewType: 'floor_plan', props: { level: 'Level 1', scale: 96 } })
    }
    const { rerender } = render(
      <TooltipProvider>
        <ViewsSheetsPanel model={large} canEdit blockedReason="" open={{ kind: 'sheet', id: 's-m101' }} onOpen={jest.fn()} onRequest={jest.fn()} />
      </TooltipProvider>,
    )
    expect(screen.getByTestId('views-section-toggle')).toHaveAttribute('aria-expanded', 'true')

    const populated = run(large, { type: 'place_viewport', viewportId: 'vp-1', sheetId: 's-m101', viewId: 'v-l1', center: { x: 400, y: 300 } })
    rerender(
      <TooltipProvider>
        <ViewsSheetsPanel model={populated} canEdit blockedReason="" open={{ kind: 'sheet', id: 's-m101' }} onOpen={jest.fn()} onRequest={jest.fn()} />
      </TooltipProvider>,
    )
    expect(screen.getByTestId('views-section-toggle')).toHaveAttribute('aria-expanded', 'false')
  })
})
