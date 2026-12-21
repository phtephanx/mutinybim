/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { CameraPath } from '@permitzip/bim-kernel'
import {
  RenderExportDialog,
  type RenderExportSavedViewItem,
  type RenderFlythroughRequest,
  type RenderStillRequest,
} from '../src/editor/lighting/RenderExportDialog'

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

function chooseOption(testId: string, option: RegExp) {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' })
}

function activateTab(testId: string) {
  const trigger = screen.getByTestId(testId)
  fireEvent.mouseDown(trigger, { button: 0 })
  fireEvent.click(trigger)
}

function openRenderDialog() {
  fireEvent.click(screen.getByTestId('render-export-trigger'))
  return screen.getByTestId('render-export-dialog')
}

const SHOWCASE_ORBIT_PATH: CameraPath = {
  id: 'path-orbit',
  name: 'Exterior Showcase Orbit',
  fps: 30,
  loop: true,
  keyframes: [
    {
      timeSec: 0,
      eyeMm: { x: 12000, y: -12000, z: 6000 },
      targetMm: { x: 0, y: 0, z: 1800 },
      fovDeg: 45,
      label: 'Front Corner',
    },
    {
      timeSec: 4,
      eyeMm: { x: 12000, y: 12000, z: 6500 },
      targetMm: { x: 0, y: 0, z: 1800 },
      fovDeg: 45,
      label: 'East Elevation',
    },
    {
      timeSec: 8,
      eyeMm: { x: -12000, y: 12000, z: 6000 },
      targetMm: { x: 0, y: 0, z: 1800 },
      fovDeg: 45,
      label: 'Rear Perspective',
    },
  ],
}

const LOBBY_WALKTHROUGH_PATH: CameraPath = {
  id: 'path-lobby',
  name: 'Lobby Walkthrough',
  fps: 60,
  loop: false,
  keyframes: [
    {
      timeSec: 0,
      eyeMm: { x: 0, y: -5000, z: 1650 },
      targetMm: { x: 0, y: 2000, z: 1650 },
      fovDeg: 55,
    },
    {
      timeSec: 5.5,
      eyeMm: { x: 0, y: 3000, z: 1650 },
      targetMm: { x: 0, y: 9000, z: 1650 },
      fovDeg: 55,
    },
  ],
}

const SAVED_VIEWS: readonly RenderExportSavedViewItem[] = [
  { id: 'v-1', name: 'Entry Perspective', hasCamera: true },
  { id: 'v-2', name: 'Atrium Overlook', hasCamera: true },
  { id: 'v-3', name: 'Level 1 Plan', hasCamera: false },
]

describe('RenderExportDialog', () => {
  it('renders the compact Render trigger and opens the Render Export dialog', () => {
    render(<RenderExportDialog onRenderStill={jest.fn()} />)

    expect(screen.queryByTestId('render-export-dialog')).toBeNull()
    const trigger = screen.getByTestId('render-export-trigger')
    expect(trigger).toHaveTextContent('Render')

    const dialog = openRenderDialog()
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByTestId('render-tab-still')).toBeInTheDocument()
    expect(within(dialog).getByTestId('render-tab-flythrough')).toBeInTheDocument()
    expect(within(dialog).getByTestId('render-resolution-select')).toBeInTheDocument()
    expect(within(dialog).getByTestId('render-format-select')).toBeInTheDocument()
    expect(within(dialog).getByTestId('render-quality-select')).toBeInTheDocument()
    expect(within(dialog).getByTestId('render-still-submit')).toHaveTextContent(
      'Render & Download Still',
    )
  })

  it('submits exact 4K UHD + EXR + Path-Traced 64 spp spec to onRenderStill', () => {
    const onRenderStill = jest.fn<void, [RenderStillRequest]>()
    render(
      <RenderExportDialog
        defaultFilename="atrium-hero"
        onRenderStill={onRenderStill}
      />,
    )

    openRenderDialog()

    chooseOption('render-resolution-select', /4K UHD/i)
    chooseOption('render-format-select', /EXR/i)
    chooseOption('render-quality-select', /Path-Traced \(64 spp/i)

    fireEvent.click(screen.getByTestId('render-still-submit'))

    expect(onRenderStill).toHaveBeenCalledTimes(1)
    expect(onRenderStill).toHaveBeenCalledWith({
      width: 3840,
      height: 2160,
      format: 'exr',
      samples: 64,
      backendId: 'viewer.pathtracer',
      quality: 0.92,
      filename: 'atrium-hero.exr',
    })
  })

  it('displays live still convergence progress with Cancel and error notice states', () => {
    const onCancelStill = jest.fn<void, []>()
    const { rerender } = render(
      <RenderExportDialog
        onRenderStill={jest.fn()}
        onCancelStill={onCancelStill}
        renderingStill
        stillProgress={{ sample: 16, totalSamples: 64, phase: 'Accumulating path samples…' }}
      />,
    )

    openRenderDialog()

    const progressBox = screen.getByTestId('render-still-progress')
    expect(progressBox).toHaveTextContent('Accumulating path samples…')
    expect(progressBox).toHaveTextContent('16 / 64 spp (25%)')
    expect(screen.getByTestId('render-still-submit')).toBeDisabled()

    fireEvent.click(screen.getByTestId('render-still-cancel'))
    expect(onCancelStill).toHaveBeenCalledTimes(1)

    rerender(
      <RenderExportDialog
        onRenderStill={jest.fn()}
        renderingStill={false}
        stillError="WebGL context lost during capture."
      />,
    )

    expect(screen.queryByTestId('render-still-progress')).toBeNull()
    expect(screen.getByTestId('render-still-error')).toHaveTextContent(
      'WebGL context lost during capture.',
    )
  })

  it('switches to Flythrough tab, builds/previews a camera path, and exports flythrough', () => {
    const onBuildPathFromViews = jest.fn<void, []>()
    const onPreviewFlythrough = jest.fn<void, [CameraPath]>()
    const onStopPreviewFlythrough = jest.fn<void, []>()
    const onExportFlythrough = jest.fn<void, [RenderFlythroughRequest]>()
    const onCancelFlythrough = jest.fn<void, []>()

    const { rerender } = render(
      <RenderExportDialog
        savedViews={SAVED_VIEWS}
        cameraPaths={[SHOWCASE_ORBIT_PATH, LOBBY_WALKTHROUGH_PATH]}
        onBuildPathFromViews={onBuildPathFromViews}
        onPreviewFlythrough={onPreviewFlythrough}
        onStopPreviewFlythrough={onStopPreviewFlythrough}
        onExportFlythrough={onExportFlythrough}
        onCancelFlythrough={onCancelFlythrough}
      />,
    )

    openRenderDialog()
    activateTab('render-tab-flythrough')

    // Saved path metadata readout (keyframes, duration, fps).
    const summary = screen.getByTestId('render-path-summary')
    expect(summary).toHaveTextContent('Exterior Showcase Orbit')
    expect(summary).toHaveTextContent('3 keyframes')
    expect(summary).toHaveTextContent('8s')
    expect(summary).toHaveTextContent('30 fps')

    // Create Path from 3D Views button appears because >= 2 saved views have cameras.
    const buildBtn = screen.getByTestId('render-build-path-from-views')
    expect(buildBtn).toHaveTextContent('Create Path from 3D Views')
    fireEvent.click(buildBtn)
    expect(onBuildPathFromViews).toHaveBeenCalledTimes(1)

    // Switch camera path to Lobby Walkthrough.
    chooseOption('render-path-select', /Lobby Walkthrough/i)
    expect(screen.getByTestId('render-path-summary')).toHaveTextContent('Lobby Walkthrough')
    expect(screen.getByTestId('render-path-summary')).toHaveTextContent('5.5s')
    expect(screen.getByTestId('render-path-summary')).toHaveTextContent('60 fps')

    // Preview selected camera path.
    const previewBtn = screen.getByTestId('render-flythrough-preview')
    expect(previewBtn).toHaveTextContent('Preview')
    fireEvent.click(previewBtn)
    expect(onPreviewFlythrough).toHaveBeenCalledTimes(1)
    expect(onPreviewFlythrough).toHaveBeenCalledWith(LOBBY_WALKTHROUGH_PATH)

    // Choose PNG Frames export mode and trigger Export Flythrough.
    chooseOption('render-flythrough-mode-select', /PNG Frames/i)
    fireEvent.click(screen.getByTestId('render-flythrough-export'))
    expect(onExportFlythrough).toHaveBeenCalledTimes(1)
    expect(onExportFlythrough).toHaveBeenCalledWith({
      path: LOBBY_WALKTHROUGH_PATH,
      mode: 'frames',
    })

    // While previewing and exporting, verify Stop Preview and Cancel recording controls.
    rerender(
      <RenderExportDialog
        savedViews={[{ id: 'v-1', name: 'Only One Camera', hasCamera: true }]}
        cameraPaths={[SHOWCASE_ORBIT_PATH, LOBBY_WALKTHROUGH_PATH]}
        onBuildPathFromViews={onBuildPathFromViews}
        onPreviewFlythrough={onPreviewFlythrough}
        onStopPreviewFlythrough={onStopPreviewFlythrough}
        previewingFlythrough
        onExportFlythrough={onExportFlythrough}
        onCancelFlythrough={onCancelFlythrough}
        exportingFlythrough
        flythroughProgress={{ frame: 45, totalFrames: 180, timeSec: 1.5 }}
      />,
    )

    // Fewer than 2 camera views hides the Create Path button.
    expect(screen.queryByTestId('render-build-path-from-views')).toBeNull()

    // Stop Preview invokes onStopPreviewFlythrough.
    const stopBtn = screen.getByTestId('render-flythrough-preview')
    expect(stopBtn).toHaveTextContent('Stop Preview')
    fireEvent.click(stopBtn)
    expect(onStopPreviewFlythrough).toHaveBeenCalledTimes(1)

    // Recording progress bar and Cancel button work.
    const flyProgress = screen.getByTestId('render-flythrough-progress')
    expect(flyProgress).toHaveTextContent('Frame 45 / 180')
    expect(flyProgress).toHaveTextContent('1.5s (25%)')
    fireEvent.click(screen.getByTestId('render-flythrough-cancel'))
    expect(onCancelFlythrough).toHaveBeenCalledTimes(1)
  })
})

test('shared storage is opt-in per output, local downloads stay the default', () => {
  const still = jest.fn()
  const video = jest.fn()
  render(<RenderExportDialog canSaveRender onRenderStill={still} cameraPaths={[SHOWCASE_ORBIT_PATH]} onExportFlythrough={video} />)
  openRenderDialog()
  fireEvent.click(screen.getByTestId('render-still-submit'))
  expect(still.mock.calls[0][0].saveToModel).toBeUndefined()
  fireEvent.click(screen.getByRole('switch', { name: /Save to model files/i }))
  fireEvent.click(screen.getByTestId('render-still-submit'))
  expect(still.mock.calls[1][0].saveToModel).toBe(true)
  activateTab('render-tab-flythrough')
  expect(screen.getByRole('switch', { name: /Save to model files/i })).not.toBeChecked()
  fireEvent.click(screen.getByRole('switch', { name: /Save to model files/i }))
  fireEvent.click(screen.getByTestId('render-flythrough-export'))
  expect(video.mock.calls[0][0].saveToModel).toBe(true)
})
