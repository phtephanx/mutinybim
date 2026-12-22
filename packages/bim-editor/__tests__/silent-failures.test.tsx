/** @jest-environment jsdom */
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, type DrawingItem, type ElementId, type ModelState, type Sheet, type Wall } from '@permitzip/bim-kernel'
import type { DesignLimit } from '@permitzip/bim-kernel/policy'
import { MutinyThemeProvider } from '@permitzip/bim-ui'
import type { EditorDataHost } from '@permitzip/bim-editor-host'
import { toast } from 'sonner'
import { Box3, Vector3 } from 'three'
import { loadAddOns } from '../src/contracts/building-model/add-ons'
import { DesignLimitEditor } from '../src/editor/design-limits/DesignLimitEditor'
import { publishDesignLimitFrom } from '../src/editor/design-limits/design-limits-client'
import { ModelSession } from '../src/editor/model-session'
import { useRoofOff } from '../src/editor/use-roof-off'
import { PrintSetDialog } from '../src/editor/views-sheets/DrawingSetDialogs'
import { FigureProperties } from '../src/editor/views-sheets/FigureProperties'
import { placeStandardNoteSet } from '../src/editor/views-sheets/notes/place-standard-notes'
import { SheetFigureDialog } from '../src/editor/views-sheets/SheetFigureDialog'
import { useCrop3d } from '../src/editor/views-sheets/use-crop-3d'
import { useSheetImagesFrom } from '../src/editor/views-sheets/use-sheet-images'
import { EditorHostProvider } from '../src/host'
import { createLocalEditorHost } from '../src/host/local'

/**
 * Something a person asked for can fail. Each of these said nothing when it did (and some stayed
 * stuck): now each says so, and doing it again works.
 */

jest.mock('sonner', () => ({ toast: Object.assign(jest.fn(), { error: jest.fn(), success: jest.fn() }) }))

/** While true, the parts of the app that load on demand can't be downloaded. */
let mockChunksDown = false
const mockLoaded = (actual: object, name: string) =>
  Object.defineProperty({ ...actual }, name, {
    enumerable: true,
    get() {
      if (mockChunksDown) throw new TypeError('Failed to fetch dynamically imported module')
      return Reflect.get(actual, name)
    },
  })
jest.mock('@permitzip/bim-library', () => mockLoaded(mockLoaded(jest.requireActual('@permitzip/bim-library'), 'getStandardNoteSet'), 'designLimitItemBody'))
jest.mock('@permitzip/bim-kernel/policy', () => mockLoaded(jest.requireActual('@permitzip/bim-kernel/policy'), 'designLimitSchema'))

const said = () => jest.mocked(toast.error).mock.calls.map(([words]) => words)
const offline = () => Promise.reject(new TypeError('Failed to fetch'))
/** What a linked model's worker rejects with: a plain string, not an Error. */
const workerFailed = () => Promise.reject('Error: linked model worker failed')

const sheet: Sheet = { kind: 'sheet', id: 'sheet-1' as ElementId, number: 'A-101', title: 'Ground floor', version: 1, authoredRev: {}, viewIds: [] }
const wall: Wall = {
  id: 'wall-1' as ElementId, version: 1, authoredRev: {}, kind: 'wall', partition: { level: 'Level 1', zone: 'A', discipline: 'architecture' },
  start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, thickness: 100, height: 3000, wallType: 'Partition',
}
const model: ModelState = { modelId: 'silent-failures', revision: asRevision(4), elements: { [sheet.id]: sheet, [wall.id]: wall }, connections: [], settings: DEFAULT_SETTINGS }

beforeEach(() => {
  mockChunksDown = false
  jest.mocked(toast).mockClear()
  jest.mocked(toast.error).mockClear()
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

describe('Copy report on the pre-print quality gate', () => {
  beforeAll(() => loadAddOns())
  const show = () =>
    render(
      <MutinyThemeProvider colorScheme="light">
        <EditorHostProvider host={createLocalEditorHost({ authorityUrl: 'ws://127.0.0.1:3095/sync' })}>
          <PrintSetDialog projectId="p" modelId={model.modelId} model={model} save={{ pending: 0, waitForSaved: async () => true }} onCancel={jest.fn()} />
        </EditorHostProvider>
      </MutinyThemeProvider>,
    )
  const clipboard = (value: unknown) => Object.defineProperty(navigator, 'clipboard', { value, configurable: true })
  afterEach(() => clipboard(undefined))

  it.each([
    ['the browser refuses the clipboard', { writeText: () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')) }],
    ['the page has no clipboard at all', undefined],
  ])('says so when %s, and copies once it is allowed', async (_why, blocked) => {
    clipboard(blocked)
    show()
    const button = await screen.findByTestId('preprint-copy-report')
    await act(async () => void fireEvent.click(button))
    expect(said()).toEqual([expect.stringMatching(/^Couldn't copy: your browser blocked the clipboard/)])
    expect(button).toHaveTextContent('Copy report')

    const writeText = jest.fn(async () => {})
    clipboard({ writeText })
    await act(async () => void fireEvent.click(button))
    expect(button).toHaveTextContent('Copied')
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Pre-Print Quality Gate — \d+ error/))
  })
})

describe('pictures on sheets when the upload never reaches the app', () => {
  const NOT_SENT = "Couldn't reach the app to upload the picture. Check your connection and try again."
  const picture = () => new File(['png'], 'north-arrow.png', { type: 'image/png' })
  const uploads = () => {
    let online = false
    const upload = jest.fn(async () => (online ? { ok: true, status: 200, json: async () => ({ results: [{ ok: true, id: 'file-1' }] }), text: async () => '' } : offline()))
    const port = { link: jest.fn(offline), upload } as unknown as EditorDataHost['sheetImages']
    return { port, connect: () => void (online = true) }
  }

  it('Place a picture says so, can be cancelled, and places it on a second try', async () => {
    const { port, connect } = uploads()
    const onPlaced = jest.fn()
    // jsdom loads no images, so the size check answers as a real browser does.
    jest.spyOn(globalThis, 'Image').mockImplementation(() => {
      const img = document.createElement('img')
      Object.defineProperty(img, 'src', { set: () => queueMicrotask(() => img.onerror?.(new Event('error'))) })
      return img
    })
    URL.createObjectURL = jest.fn(() => 'blob:picture')
    URL.revokeObjectURL = jest.fn()
    function Dialog() {
      const images = useSheetImagesFrom(port, 'p', model)
      return <SheetFigureDialog mode="picture" sheet={sheet} model={model} images={images} submit={() => null} onClose={jest.fn()} onPlaced={onPlaced} />
    }
    render(<Dialog />)
    fireEvent.change(screen.getByTestId('sheet-figure-file'), { target: { files: [picture()] } })
    await act(async () => void fireEvent.click(screen.getByTestId('sheet-figure-place')))
    expect(screen.getByTestId('sheet-figure-error')).toHaveTextContent(NOT_SENT)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(false)

    connect()
    await act(async () => void fireEvent.click(screen.getByTestId('sheet-figure-place')))
    await waitFor(() => expect(onPlaced).toHaveBeenCalledTimes(1))
  })

  it.each([null, { results: [{ ok: 'false', id: 'bad' }] }, { results: [{ ok: true, id: '   ' }] }, { results: [{ ok: true, id: 5 }] }])('reports an unconfirmed upload for %j', async (body) => {
    const port = { link: jest.fn(offline), upload: jest.fn(async () => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })) } as unknown as EditorDataHost['sheetImages']
    const { result } = renderHook(() => useSheetImagesFrom(port, 'p', model))
    expect(await result.current.upload(picture())).toEqual({ error: "Couldn't confirm the upload. Check the project's files before trying again." })
  })

  it('does not carry a signed link or a pending replacement into another project', async () => {
    const item: DrawingItem = { kind: 'drawing_item', id: 'fig' as ElementId, version: 1, authoredRev: {}, ownerId: sheet.id, shape: 'figure', points: [{ x: 0, y: 0 }, { x: 100, y: 75 }], figure: { kind: 'image', image: { fileId: 'same-id', name: 'plan.png', mime: 'image/png' } } }
    const withImage = { ...model, elements: { ...model.elements, fig: item } }
    const send = jest.fn(() => true)
    const reply = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body, text: async () => JSON.stringify(body) })
    let finish = () => {}
    const port = {
      link: jest.fn(async ({ projectId }: { projectId: string }) => projectId === 'a' ? reply({ download_url: 'private' }) : reply({ error: 'No access' }, 403)),
      upload: () => new Promise((resolve) => { finish = () => resolve(reply({ results: [{ ok: true, id: 'late' }] })) }),
    } as unknown as EditorDataHost['sheetImages']
    function Properties({ project }: { project: string }) {
      const images = useSheetImagesFrom(port, project, withImage)
      return <><span>{images.url('same-id')}</span><FigureProperties item={item} canEdit blockedReason="" images={images} send={send} onDelete={jest.fn()} /></>
    }
    const { rerender } = render(<Properties project="a" />)
    expect(await screen.findByText('private')).toBeVisible()
    fireEvent.change(screen.getByLabelText('Replace picture'), { target: { files: [picture()] } })
    rerender(<Properties project="b" />)
    expect(screen.queryByText('private')).toBeNull()
    expect(await screen.findByText(/^No access/)).toBeVisible()
    await act(async () => finish())
    expect(send).not.toHaveBeenCalled()
  })

  it('Replace picture says so, and takes the same file again', async () => {
    const { port, connect } = uploads()
    const send = jest.fn(() => true)
    const item: DrawingItem = { kind: 'drawing_item', id: 'fig' as ElementId, version: 1, authoredRev: {}, ownerId: sheet.id, shape: 'figure', points: [{ x: 0, y: 0 }, { x: 100, y: 75 }], figure: { kind: 'image', image: { fileId: 'old', name: 'old.png', mime: 'image/png' } } }
    function Properties() {
      const images = useSheetImagesFrom(port, 'p', model)
      return <FigureProperties item={item} canEdit blockedReason="" images={images} send={send} onDelete={jest.fn()} />
    }
    render(<Properties />)
    const input = screen.getByLabelText<HTMLInputElement>('Replace picture')
    const cleared = jest.spyOn(input, 'value', 'set')
    await act(async () => void fireEvent.change(input, { target: { files: [picture()] } }))
    expect(screen.getByText(NOT_SENT)).toBeVisible()
    expect(input.disabled).toBe(false)
    expect(cleared).toHaveBeenCalledWith('')

    connect()
    await act(async () => void fireEvent.change(input, { target: { files: [picture()] } }))
    expect(send).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(NOT_SENT)).toBeNull()
  })
})

describe('standard notes', () => {
  it('says so when they do not load, and places them on a second try', async () => {
    const submit = jest.fn(() => null)
    const { STANDARD_NOTE_SETS } = jest.requireActual<typeof import('@permitzip/bim-library')>('@permitzip/bim-library')
    const setId = STANDARD_NOTE_SETS[0]!.id
    mockChunksDown = true
    await placeStandardNoteSet(setId, { id: sheet.id, isSheet: true }, submit)
    expect(said()).toEqual([expect.stringMatching(/^The standard notes didn't load, so none were placed/)])
    expect(submit).not.toHaveBeenCalled()

    mockChunksDown = false
    await placeStandardNoteSet(setId, { id: sheet.id, isSheet: true }, submit)
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ type: 'create_text_note', ownerId: sheet.id, at: { x: 45, y: 55 }, width: 170 }), expect.stringMatching(/^place /))
    expect(said()).toHaveLength(1)
  })
})

describe('working on the 3D model when a linked model cannot be read', () => {
  function open(viewer: object) {
    const events = { onSelection: jest.fn(), onActivity: jest.fn(), onRefused: jest.fn() }
    const session = new ModelSession(document.createElement('div'), { kind: 'human', id: 'editor', name: 'Editor' }, events as unknown as ConstructorParameters<typeof ModelSession>[2], async () => null)
    Object.assign(session, { viewer: { setGroupSelection: jest.fn(), setHighlight: jest.fn(), ...viewer }, view: model })
    return { session, events }
  }

  it('a click says nothing was selected and keeps what was, and the next one selects', async () => {
    const pick = jest.fn().mockImplementationOnce(workerFailed).mockResolvedValue({ source: 'native', elementId: wall.id, point: new Vector3() })
    const { session, events } = open({ pick, select: jest.fn(async () => {}) })
    await session.selectGroup('box', [wall.id], null)
    const outlined = jest.mocked(session.viewer!.setGroupSelection)
    events.onSelection.mockClear()
    outlined.mockClear()
    // Undefined, not the null of a click on nothing: the right-click menu doesn't open for it.
    expect(await session.selectAt(10, 10)).toBeUndefined()
    expect(outlined).not.toHaveBeenCalled()
    expect(events.onActivity).toHaveBeenCalledWith("Couldn't select that. Click it again; if it keeps happening, reload the page.")
    expect(events.onSelection).not.toHaveBeenCalled()

    expect(await session.selectAt(10, 10)).toMatchObject({ elementId: wall.id })
    expect(events.onSelection).toHaveBeenLastCalledWith({ kind: 'authored', element: wall })
    expect(events.onActivity).toHaveBeenCalledTimes(1)
  })

  it('a late pick cannot displace a later box selection or reopen its context menu', async () => {
    let finish = () => {}
    const pick = jest.fn(() => new Promise((resolve) => { finish = () => resolve(null) }))
    const { session, events } = open({ pick, select: jest.fn(async () => {}) })
    const first = session.selectAt(10, 10)
    await session.selectGroup('box', [wall.id], null)
    finish()
    expect(await first).toBeUndefined()
    expect(events.onSelection).toHaveBeenCalledTimes(1)
    expect(events.onSelection).toHaveBeenCalledWith(expect.objectContaining({ kind: 'group', ids: [wall.id] }))
  })

  it('a click on a linked element that cannot be highlighted leaves nothing selected, here or in Properties', async () => {
    const linked = { source: 'reference', referenceId: 'r', localId: 7, point: new Vector3() }
    const select = jest.fn(async (_pick: unknown) => {})
    const { session, events } = open({ pick: jest.fn(async () => linked), select })
    await session.selectGroup('box', [wall.id], null)
    select.mockImplementationOnce(workerFailed)
    expect(await session.selectAt(10, 10)).toBeUndefined()
    expect(select).toHaveBeenLastCalledWith(null)
    expect(session.viewer!.setGroupSelection).toHaveBeenLastCalledWith(null)
    expect(events.onSelection).toHaveBeenLastCalledWith(null)
    expect(events.onActivity).toHaveBeenCalledTimes(1)
  })

  it('a box says nothing was selected, and the next one selects', async () => {
    const select = jest.fn().mockImplementationOnce(workerFailed).mockResolvedValue(undefined)
    const { session, events } = open({ select })
    const kinds = { has: () => true } as unknown as Parameters<ModelSession['selectBoxIds']>[2]
    const words = await session.selectBoxIds([wall.id], 'window', kinds)
    expect(words).toMatch(/^Couldn't select what is in the box/)
    expect(events.onRefused).toHaveBeenCalledWith(words)

    expect(await session.selectBoxIds([wall.id], 'window', kinds)).toBe('1 selected (fully inside the box).')
  })

  it('Offset around says no offset was added', async () => {
    const { session, events } = open({ pick: jest.fn(workerFailed) })
    Object.assign(session, { routeSpec: {}, routing: { points: [{ x: 0, y: 0 }], from: null }, routePointer: { x: 1, y: 1 }, routePoint: () => ({ x: 5000, y: 0 }) })
    const words = await session.offsetAround(10, 10)
    expect(words).toMatch(/^Couldn't read what you clicked, so no offset was added/)
    expect(events.onRefused).toHaveBeenCalledWith(words)

    // Leaving the route while the click is being read: the next tool's hint is left alone.
    const late = session.offsetAround(10, 10)
    Object.assign(session, { routing: null, routeSpec: null })
    await late
    expect(events.onRefused).toHaveBeenCalledTimes(1)
  })

  it('Lift the roof off says so and turns back off, so it can be pressed again', async () => {
    const cut = jest.fn()
    const viewer = {
      workBox: jest.fn<Promise<Box3>, []>().mockImplementationOnce(workerFailed).mockResolvedValue(new Box3(new Vector3(0, 0, 0), new Vector3(10, 9, 10))),
      authoredBox: () => new Box3(),
      setSectionBox: cut,
      frame: jest.fn(async () => {}),
    }
    const session = { current: { viewer } }
    const setOn = jest.fn()
    const { rerender } = renderHook(({ on }) => useRoofOff(session, on, setOn), { initialProps: { on: false } })
    await act(async () => rerender({ on: true }))
    expect(said()).toEqual([expect.stringMatching(/^Couldn't lift the roof off/)])
    expect(setOn).toHaveBeenCalledWith(false)

    rerender({ on: false })
    await act(async () => rerender({ on: true }))
    expect(cut).toHaveBeenLastCalledWith(expect.objectContaining({ max: expect.objectContaining({ y: 3.6 }) }))
    expect(said()).toHaveLength(1)
  })

  describe('the 3D crop box', () => {
    const crop = (canEdit: boolean) => {
      const notify = jest.fn()
      const submit = jest.fn(() => null)
      const viewer = { setCropBox: jest.fn(), camera3dState: () => null, sceneExtentMm: jest.fn(workerFailed), selectedBoxMm: jest.fn(workerFailed) }
      const linked = { kind: 'reference', referenceLabel: 'Architecture', referenceId: 'r', globalId: null, properties: null, problem: null, unplaced: null, revit: null } as const
      const { result } = renderHook(() =>
        useCrop3d({ viewer: viewer as unknown as Parameters<typeof useCrop3d>[0]['viewer'], model, views: [], openView3d: null, free3d: true, selection: linked, userId: 'u', userName: 'U', canEdit, blockedReason: 'View only.', submit, onOpenView: jest.fn(), notify }),
      )
      return { result, notify, submit, viewer }
    }
    const SAID = expect.stringMatching(/^Couldn't measure the model, so the crop box wasn't changed/)

    it.each([
      ['turning it on', true, (c: ReturnType<typeof useCrop3d>) => c.set({ enabled: true })],
      ['turning it on without edit access', false, (c: ReturnType<typeof useCrop3d>) => c.set({ enabled: true })],
      ['cropping to the selection', true, (c: ReturnType<typeof useCrop3d>) => void c.toSelection()],
      ['resetting it', true, (c: ReturnType<typeof useCrop3d>) => void c.reset()],
      ['making a view of the selection', true, (c: ReturnType<typeof useCrop3d>) => void c.newViewOfSelection()],
    ])('says so when %s fails, changes nothing, and works on a second try', async (_what, canEdit, run) => {
      const { result, notify, submit, viewer } = crop(canEdit)
      await act(async () => run(result.current))
      expect(notify.mock.calls).toEqual([[SAID, 'error']])
      expect(submit).not.toHaveBeenCalled()
      expect(result.current.box).toBeNull()

      const measured = { min: { x: 0, y: 0, z: 0 }, max: { x: 1000, y: 1000, z: 1000 } }
      viewer.sceneExtentMm.mockResolvedValue(measured as never)
      viewer.selectedBoxMm.mockResolvedValue(measured as never)
      await act(async () => run(result.current))
      if (canEdit) expect(submit).toHaveBeenCalledWith(expect.objectContaining({ type: 'create_3d_view' }), expect.any(String))
      else expect(result.current.on).toBe(true)
      expect(notify.mock.calls.filter(([, kind]) => kind === 'error')).toHaveLength(1)
    })
  })
})

describe('design limits when part of the app does not load', () => {
  const limit: DesignLimit = { id: 'firm.water', label: 'Water velocity', quantity: 'velocity', unit: 'ft/s', appliesTo: {}, band: { max: 8 }, severity: 'warning', citation: { source: 'Firm standard' } }
  const publish = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }))
  const port = { publish } as unknown as Parameters<typeof publishDesignLimitFrom>[0]

  it('answers that the limit was not saved instead of leaving Saving… up', async () => {
    mockChunksDown = true
    expect(await publishDesignLimitFrom(port, 'firm', limit, 0)).toEqual({ ok: false, message: expect.stringMatching(/^Water velocity wasn't saved/) })
    mockChunksDown = false
    expect(await publishDesignLimitFrom(port, 'firm', limit, 0)).toEqual({ ok: true })
  })

  it('Save in the editor says so, and saves on a second try', async () => {
    const onSave = jest.fn(async () => true)
    render(<DesignLimitEditor initial={limit} fallback={null} onCancel={jest.fn()} onSave={onSave} />)
    mockChunksDown = true
    await act(async () => void fireEvent.click(screen.getByTestId('design-limit-save')))
    expect(screen.getByText(/^The limit couldn't be checked, so it wasn't saved/)).toBeVisible()
    expect(onSave).not.toHaveBeenCalled()

    mockChunksDown = false
    await act(async () => void fireEvent.click(screen.getByTestId('design-limit-save')))
    expect(onSave).toHaveBeenCalledTimes(1)
  })
})
