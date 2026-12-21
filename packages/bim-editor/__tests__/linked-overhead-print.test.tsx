/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import { LinkedModelDisplayFields } from '../src/editor/linked-display/LinkedModelDisplayControls'
import { makeLinkedDisplay } from '../src/editor/linked-display/use-linked-display'

// The shared slider and checkbox measure their controls in a browser.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

it.each(['light', 'dark'] as const)('opts a 3D link into overhead ceiling printing and preserves its style in %s mode', (scheme) => {
  const save = jest.fn()
  const panel = (show: boolean, surface: '3d' | 'drawing' = '3d', canEdit = true) => {
    const display = makeLinkedDisplay({
      targetLabel: 'this view', surface, save, discipline: () => 'architecture',
      stored: () => ({ visible: true, halftone: true, categories: {
        IFCCOVERING: { halftone: false, ...(show ? { visible: true } : {}) }, IFCROOF: { visible: false },
      } }),
    })
    return (
      <MutinyThemeProvider colorScheme={scheme}>
        <LinkedModelDisplayFields display={display} references={[{ id: 'ref', label: 'Studio' }]} canEdit={canEdit} disabledHint={null} />
      </MutinyThemeProvider>
    )
  }
  const { rerender } = render(panel(false))
  fireEvent.click(screen.getByRole('button', { name: /By category/ }))
  const name = /Print overhead ceilings and finishes of Studio/
  const toggle = () => screen.getByRole('checkbox', { name })
  expect(screen.queryByRole('checkbox', { name: /Print overhead roofs/ })).toBeNull()
  expect(screen.getByRole('checkbox', { name: /Print overhead plates of Studio/ })).not.toBeChecked()
  expect(toggle()).not.toBeChecked()
  fireEvent.click(toggle())
  expect(save).toHaveBeenCalledWith('ref', expect.objectContaining({ categories: { IFCCOVERING: { visible: true, halftone: false }, IFCROOF: { visible: false } } }), expect.any(String))
  rerender(panel(true))
  expect(toggle()).toBeChecked()
  fireEvent.click(toggle())
  expect(save).toHaveBeenLastCalledWith('ref', expect.objectContaining({ categories: { IFCCOVERING: { halftone: false }, IFCROOF: { visible: false } } }), expect.any(String))
  rerender(panel(true, '3d', false))
  expect(toggle()).toBeDisabled()
  rerender(panel(false, 'drawing'))
  expect(screen.queryByRole('checkbox', { name })).toBeNull()
})
