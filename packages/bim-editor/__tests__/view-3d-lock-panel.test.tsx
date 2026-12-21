/**
 * @jest-environment jsdom
 *
 * View properties of a saved 3D view: "Lock for annotation" locks and
 * unlocks it, and a locked view refuses a projection change in words that
 * say to unlock it.
 */
import { useRef, useState } from 'react'
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type Command, type ModelState, type ViewElement } from '@permitzip/bim-kernel'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'
import { TooltipProvider } from '../src/ui/tooltip'
import { ViewPropertiesPanel } from '../src/editor/views-sheets/ViewPropertiesPanel'

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = jest.fn()
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false
  HTMLElement.prototype.setPointerCapture = () => undefined
  HTMLElement.prototype.releasePointerCapture = () => undefined
})

function seedModel(): ModelState {
  let m: ModelState = { modelId: 'view-3d-lock-test', revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  const run = (cmd: Command) => {
    const res = withUpgradePolicy(() => true, () => executeCommand(m, cmd))
    if (!res.ok) throw new Error(res.error.message)
    m = { ...res.model, revision: asRevision(m.revision + 1) }
  }
  run({ type: 'create_level', levelId: 'lvl-1', name: 'Level 1', elevationMm: 0 })
  run({ type: 'create_elements', idPrefix: 'w', kind: 'wall', levelId: 'lvl-1', points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }], size: { thicknessMm: 200, heightMm: 3000 } })
  run({ type: 'create_3d_view', viewId: 'v-3d', name: 'Wall isometric', lookFrom: 'south_west', projection: 'orthographic' })
  return m
}

function renderPanel(initialModel: ModelState) {
  let latest = initialModel
  const host = createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })
  function Harness() {
    const [model, setModel] = useState(initialModel)
    const ref = useRef(initialModel)
    const submit = (cmd: Command): string | null => {
      const res = withUpgradePolicy(() => true, () => executeCommand(ref.current, cmd))
      if (!res.ok) return res.error.message
      const next: ModelState = { ...res.model, revision: asRevision(ref.current.revision + 1) }
      ref.current = next
      latest = next
      setModel(next)
      return null
    }
    return (
      <EditorHostProvider host={host}>
        <TooltipProvider>
          <ViewPropertiesPanel
            view={model.elements['v-3d'] as ViewElement}
            canEdit
            blockedReason="Read-only"
            submit={submit}
            references={[]}
            display="drawing"
            onDisplay={jest.fn()}
            onRename={jest.fn()}
            elements={model.elements}
          />
        </TooltipProvider>
      </EditorHostProvider>
    )
  }
  render(<Harness />)
  return { getModel: () => latest }
}

const view = (m: ModelState) => m.elements['v-3d'] as ViewElement

describe('View properties: lock a saved 3D view for annotation', () => {
  test('the checkbox locks and unlocks the view, and says what the lock does', async () => {
    const { getModel } = renderPanel(seedModel())
    const lock = screen.getByTestId('view-locked')
    expect(lock).toHaveAttribute('data-state', 'unchecked')
    expect(screen.getByText(/so the view can take notes, tags and dimensions that print with it/)).toBeInTheDocument()

    fireEvent.click(lock)
    await waitFor(() => expect(view(getModel()).props?.locked).toBe(true))
    expect(screen.getByTestId('view-locked')).toHaveAttribute('data-state', 'checked')
    expect(screen.getByText(/Unlock to turn the camera/)).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('view-locked'))
    await waitFor(() => expect(view(getModel()).props?.locked).toBe(false))
  })

  test('a locked view that holds annotation refuses a projection change and says to unlock it', async () => {
    let m = seedModel()
    const run = (cmd: Command) => {
      const res = withUpgradePolicy(() => true, () => executeCommand(m, cmd))
      if (!res.ok) throw new Error(res.error.message)
      m = { ...res.model, revision: asRevision(m.revision + 1) }
    }
    run({ type: 'set_view_properties', viewId: 'v-3d', props: { locked: true } })
    run({ type: 'create_text_note', itemId: 'n-1', ownerId: 'v-3d', at: { x: 0, y: 1500 }, width: 40, paragraphs: [{ runs: [{ text: 'TOP OF WALL' }] }] })
    const { getModel } = renderPanel(m)

    fireEvent.click(screen.getByRole('radio', { name: 'Perspective' }))
    const refusal = await screen.findByTestId('view-properties-error')
    expect(refusal).toHaveTextContent('"Wall isometric" is locked, so its projection can\'t change: it holds 1 note, tag or dimension placed for this exact picture. Unlock the view to change it.')
    expect(view(getModel()).props?.projection).toBe('orthographic')
  })
})
