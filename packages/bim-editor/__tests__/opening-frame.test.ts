import { createLocalShellHost } from '../src/host/local-shell'
import { ModelSession } from '../src/editor/model-session'

function opening(linked = false) {
  const viewer = {
    frame: jest.fn(),
    sceneBox: jest.fn().mockResolvedValue('whole scene'),
    workBox: jest.fn().mockResolvedValue('work and surroundings'),
    setAuthored: jest.fn(),
    setDisplayContext: jest.fn(),
    setCategoryView: jest.fn(),
  }
  const display = { phaseFilterId: 'pf-complete' }
  const session: ModelSession = Object.assign(Object.create(ModelSession.prototype), {
    viewer,
    referenceInfo: new Map(linked ? [['ref', {}]] : []),
    displayContext: display,
    categoryView: null,
    accepted: {},
    view: {},
  })
  return { session, viewer, display }
}

it('keeps the host decoder paths when retrying the 3D viewer', () => {
  const paths = { dracoDecoderPath: '/draco/', ktx2TranscoderPath: '/basis/' }
  const shell = createLocalShellHost({ visualAssetDecoderConfig: paths })
  const container = document.createElement('div')
  const session = new ModelSession(
    container, { id: 'eng', name: 'Engineer', kind: 'human' },
    {} as ConstructorParameters<typeof ModelSession>[2], async () => null,
    undefined, undefined, shell.visualAssetDecoderConfig,
  )
  const { viewer } = opening()
  const ModelViewer3D = jest.fn(() => viewer)
  Object.assign(session, { viewerModule: { ModelViewer3D }, redraw: jest.fn(), frameWork: jest.fn() })
  expect(session.retry3d()).toBe(viewer)
  expect(ModelViewer3D).toHaveBeenCalledWith(container, expect.objectContaining({ visualAssetDecoderConfig: paths }))
})

it('opens standalone work at Fit without scanning for linked surroundings or animating over a restored camera', async () => {
  const { session, viewer } = opening()
  expect(await session.frameWork()).toBe(true)
  expect(viewer.workBox).not.toHaveBeenCalled()
  expect(viewer.frame).toHaveBeenCalledWith('whole scene', false)
})

it('keeps the work and its surroundings in frame on a linked site', async () => {
  const { session, viewer } = opening(true)
  expect(await session.frameWork()).toBe(true)
  expect(viewer.sceneBox).not.toHaveBeenCalled()
  expect(viewer.frame).toHaveBeenCalledWith('work and surroundings', false)
})

it.each([false, true])('does not fit a plan opened while 3D bounds were pending (linked: %s)', async (linked) => {
  const { session, viewer } = opening(linked)
  let in3d = true
  const pending = session.frameWork(() => in3d)
  expect(linked ? viewer.workBox : viewer.sceneBox).toHaveBeenCalledTimes(1)
  in3d = false
  expect(await pending).toBe(false)
  expect(viewer.frame).not.toHaveBeenCalled()
})

it.each(['disposed', 'replaced'])('drops a pending fit when its viewer is %s', async (reason) => {
  const { session, viewer } = opening()
  const replacement = opening().viewer
  const pending = session.frameWork()
  Object.assign(session, reason === 'disposed' ? { disposed: true } : { viewer: replacement })
  expect(await pending).toBe(false)
  expect(viewer.frame).not.toHaveBeenCalled()
  expect(replacement.frame).not.toHaveBeenCalled()
})

it('reuses the initial display but redraws for a changed phase, category view, or return to the free model', () => {
  const { session, viewer, display } = opening()
  session.setDisplayContext(display)
  session.setCategoryView(null)
  expect(viewer.setAuthored).not.toHaveBeenCalled()
  session.setDisplayContext({ phaseFilterId: 'another' })
  session.setCategoryView({ props: { hiddenElementIds: ['wall'] } })
  session.setCategoryView(null)
  expect(viewer.setAuthored).toHaveBeenCalledTimes(3)
})

const mockViewer = jest.fn()
jest.mock('@permitzip/bim-viewer-3d', () => ({ ModelViewer3D: function () { return mockViewer() } }))

async function openCanvas(live = true, linked = false) {
  const viewer = { ...opening().viewer, setPaused: jest.fn() }
  mockViewer.mockReturnValue(viewer)
  const session = new ModelSession(
    document.createElement('div'), { id: 'eng', name: 'Engineer', kind: 'human' },
    { onPhase: jest.fn(), onModel: jest.fn(), onPresence: jest.fn(), onStatus: jest.fn(), onProblem: jest.fn() } as unknown as ConstructorParameters<typeof ModelSession>[2],
    async () => null,
  )
  // Control the arrival of the first snapshot without opening a real socket.
  const connect = jest.fn()
  Object.assign(session, { connect, loadPartGeometry: jest.fn() })
  const authority = live ? { modelId: 'sample', url: 'ws://localhost' } : null
  const ref = { id: 'ref', label: 'Existing', discipline: 'architecture' as const, bytes: 12, url: '/existing', ifcPlacement: null }
  await session.open({ authority, references: linked ? [ref] : [], deferReferences: linked })
  expect(session.viewer).toBe(viewer)
  expect(connect).toHaveBeenCalledTimes(live ? 1 : 0)
  const receive = () => {
    const model = { elements: {} }
    Object.assign(session, { accepted: model, view: model })
    Reflect.get(session, 'redraw').call(session)
  }
  return { session, viewer, receive }
}

it('holds the empty live canvas until the first plan or 3D model has been drawn', async () => {
  const { viewer, receive } = await openCanvas()
  expect(viewer.setPaused).toHaveBeenCalledWith(true)
  receive()
  expect(viewer.setAuthored.mock.invocationCallOrder[0]).toBeLessThan(viewer.setPaused.mock.invocationCallOrder[1] ?? 0)
  expect(viewer.setPaused.mock.calls).toEqual([[true], [false]])
  receive()
  expect(viewer.setPaused).toHaveBeenCalledTimes(2)
})

it.each([[false, false], [false, true], [true, true]])('does not hold a reference or standalone canvas (live %s, linked %s)', async (live, linked) => {
  const { viewer } = await openCanvas(live, linked)
  expect(viewer.setPaused).not.toHaveBeenCalled()
})

it('keeps a retry paused under a sheet and draws when the person returns to the model', async () => {
  const { session, receive } = await openCanvas()
  const retry = { ...opening().viewer, setPaused: jest.fn() }
  session.viewer = null
  mockViewer.mockReturnValue(retry)
  expect(session.retry3d()).toBe(retry)
  expect(retry.setPaused).toHaveBeenCalledWith(true)
  session.setCanvasCovered(true)
  session.set2dDrawingActive(true)
  receive()
  expect(retry.setPaused).not.toHaveBeenCalledWith(false)
  expect(retry.setAuthored).not.toHaveBeenCalled()
  session.setCanvasCovered(false)
  session.set2dDrawingActive(false)
  expect(retry.setPaused).toHaveBeenLastCalledWith(false)
  expect(retry.setAuthored).toHaveBeenCalledTimes(1)
})

it('keeps the starting pause through a branch switch only until the first snapshot', async () => {
  const { session, viewer, receive } = await openCanvas()
  expect(session.reconnect({ modelId: 'branch', url: 'ws://localhost' })).toBeNull()
  expect(viewer.setPaused).not.toHaveBeenCalledWith(false)
  receive()
  expect(session.reconnect({ modelId: 'main', url: 'ws://localhost' })).toBeNull()
  expect(viewer.setPaused.mock.calls).toEqual([[true], [false]])
})
