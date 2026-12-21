/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { asElementId, type Sheet } from '@permitzip/bim-kernel'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { PrintDialog, SheetDialog } from '../src/editor/views-sheets/ViewsSheetsDialogs'

const isoOptions = [
  'ISO A0, 1189 × 841 mm',
  'ISO A1, 841 × 594 mm',
  'ISO A2, 594 × 420 mm',
  'ISO A3, 420 × 297 mm',
  'ISO A4, 297 × 210 mm',
] as const

const sheet: Sheet = {
  kind: 'sheet', id: asElementId('a-201'), number: 'A-201', title: 'Plans', version: 1, authoredRev: {}, viewIds: [],
  props: { titleBlock: 'iso_a1_mutinybim' },
}

beforeAll(() => {
  // Radix measures the guide checkbox in browsers. JSDOM has no layout observer.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false
  if (!HTMLElement.prototype.setPointerCapture) HTMLElement.prototype.setPointerCapture = () => undefined
  if (!HTMLElement.prototype.releasePointerCapture) HTMLElement.prototype.releasePointerCapture = () => undefined
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => undefined
})

function show(node: React.ReactNode, scheme: 'light' | 'dark') {
  const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  return render(<MutinyThemeProvider colorScheme={scheme}><EditorHostProvider host={host}>{node}</EditorHostProvider></MutinyThemeProvider>)
}

async function openTitleBlocks() {
  const control = screen.getByLabelText('Title block')
  await waitFor(() => expect(control).toBeEnabled())
  fireEvent.pointerDown(control, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  fireEvent.pointerUp(control, { button: 0, pointerType: 'mouse' })
  fireEvent.click(control)
  return control
}

function pick(label: string) {
  const option = screen.getByRole('option', { name: label })
  fireEvent.pointerUp(option, { button: 0, pointerType: 'mouse' })
  fireEvent.click(option)
}

it('lists all five exact landscape dimensions and preserves the US choices on a new sheet', async () => {
  const save = jest.fn(() => null)
  show(<SheetDialog sheet={null} suggestedNumber="A-201" onCancel={jest.fn()} onSave={save} />, 'light')
  const control = await openTitleBlocks()
  expect(screen.getByRole('option', { name: 'ARCH D, 36" x 24"' })).toBeVisible()
  expect(screen.getByRole('option', { name: 'ANSI B, 17" x 11"' })).toBeVisible()
  for (const label of isoOptions) expect(screen.getByRole('option', { name: label })).toBeVisible()
  pick(isoOptions[1])
  expect(control).toHaveTextContent(isoOptions[1])
  fireEvent.click(screen.getByRole('button', { name: 'Create and open' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ titleBlock: 'iso_a1_mutinybim', titleBlockRow: null })))
})

it('shows the saved ISO selection and applies a different ISO format when editing', async () => {
  const save = jest.fn(() => null)
  show(<SheetDialog sheet={sheet} suggestedNumber="A-202" onCancel={jest.fn()} onSave={save} />, 'dark')
  expect(screen.getByLabelText('Title block')).toHaveTextContent(isoOptions[1])
  const control = await openTitleBlocks()
  pick(isoOptions[4])
  expect(control).toHaveTextContent(isoOptions[4])
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ number: 'A-201', titleBlock: 'iso_a4_mutinybim', titleBlockRow: null })))
})

it('shows the exact metric paper size in the single PDF dialog', () => {
  show(<PrintDialog sheet={sheet} savedRevision={4} pendingOnSheet={0} onCancel={jest.fn()} onPrint={async () => null} />, 'dark')
  expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/true scale, ISO A1, 841 × 594 mm/)
})
