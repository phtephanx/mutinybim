import '@testing-library/jest-dom'
import { Component, type ReactNode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { clientOnly } from '../src/client-only'
import { setReloadPageHandlerForTest } from '../src/editor/contributions/chunk-error'

class EditorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  override render() { return this.state.failed ? 'Editor stopped' : this.props.children }
}

afterEach(() => {
  setReloadPageHandlerForTest(null)
  jest.restoreAllMocks()
})

it('keeps the editor mounted when a newly opened tool requests a missing deployment chunk', async () => {
  const reload = jest.fn()
  setReloadPageHandlerForTest(reload)
  const warning = jest.spyOn(toast, 'warning').mockReturnValue('warning')
  const Controls = clientOnly(async () => {
    throw new TypeError('Failed to fetch dynamically imported module: https://example.org/dist/chunks/OrientationControls-old.js')
  })
  const view = (open: boolean) => (
    <EditorBoundary>
      <input aria-label="Draft" />
      {open && <Controls />}
    </EditorBoundary>
  )
  const { rerender } = render(view(false))
  const draft = screen.getByRole('textbox')
  fireEvent.change(draft, { target: { value: 'Unsaved note' } })
  rerender(view(true))
  await waitFor(() => expect(warning).toHaveBeenCalledWith(
    expect.stringMatching(/load/i),
    expect.objectContaining({ description: expect.stringMatching(/saved.*reload/i), id: expect.any(String) }),
  ))
  expect(screen.getByRole('textbox')).toBe(draft)
  expect(draft).toHaveValue('Unsaved note')
  expect(reload).not.toHaveBeenCalled()
})

it('still loads tools and passes their props', async () => {
  const Tool = clientOnly(async () => ({ default: ({ label }: { label: string }) => <span>{label}</span> }))
  render(<Tool label="Home view" />)
  expect(await screen.findByText('Home view')).toBeVisible()
})

it('leaves unrelated loader failures to the normal error boundary', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  const warning = jest.spyOn(toast, 'warning').mockReturnValue('warning')
  const Tool = clientOnly(async () => { throw new Error('Invalid tool configuration') })
  render(<EditorBoundary><Tool /></EditorBoundary>)
  expect(await screen.findByText('Editor stopped')).toBeVisible()
  expect(warning).not.toHaveBeenCalled()
})
