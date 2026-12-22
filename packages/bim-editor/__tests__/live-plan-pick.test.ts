import { asElementId, asRevision, DEFAULT_SETTINGS, type BimElement, type ModelState, type Wall } from '@permitzip/bim-kernel'
import { ModelSession } from '../src/editor/model-session'
import { nextPlanPick, staysAtPick } from '../src/editor/live-plan-pick'
import { snapPoint } from '../src/editor/architecture/tools/snap'

it('cycles distinct overlaps forward or backward and wraps', () => {
  const peers = ['near', 'middle', 'far']
  expect(nextPlanPick(peers, 'near', 1)).toEqual({ id: 'middle', index: 1 })
  expect(nextPlanPick(peers, 'near', -1)).toEqual({ id: 'far', index: 2 })
  expect(nextPlanPick(peers, 'far', 1)).toEqual({ id: 'near', index: 0 })
  expect(nextPlanPick(peers, 'hidden', 1)).toEqual({ id: 'near', index: 0 })
  expect(nextPlanPick(['one'], 'one', 1)).toBeNull()
})

it('carries an explicit focus through small pointer jitter only', () => {
  expect(staysAtPick({ x: 30, y: 30 }, { x: 31, y: 31 })).toBe(true)
  expect(staysAtPick({ x: 30, y: 30 }, { x: 33, y: 31 })).toBe(false)
})

const wall = (id: string): Wall => ({
  id: asElementId(id), version: 1, authoredRev: {}, kind: 'wall',
  partition: { level: 'Level 1', zone: 'A', discipline: 'architecture' },
  start: { x: 0, y: 0 }, end: { x: 4000, y: 0 }, thickness: 100, height: 3000, wallType: 'Partition',
})
const modelWith = (...elements: BimElement[]): ModelState => {
  const level: BimElement = { id: asElementId('L1'), version: 1, authoredRev: {}, kind: 'level', elevationMm: 0, name: 'Level 1' }
  return {
    modelId: 'live-plan-pick-test', settings: DEFAULT_SETTINGS, revision: asRevision(0), connections: [],
    elements: Object.fromEntries([...elements, level].map((el) => [el.id, el])),
  }
}

it('uses the exact previewed overlap on click and cannot select a now-hidden candidate', async () => {
  const near = wall('near')
  const far = wall('far')
  const model = modelWith(near, far)
  const onSelection = jest.fn()
  const session = new ModelSession(document.createElement('div'), { kind: 'human', id: 'editor', name: 'Editor' }, { onSelection } as unknown as ConstructorParameters<typeof ModelSession>[2], async () => null)
  const nearHit = { elementId: near.id, source: 'native', distance: 1, point: {} }
  const farHit = { elementId: far.id, source: 'native', distance: 2, point: {} }
  const pickPlanOverlaps = jest.fn(() => [nearHit, farHit])
  const selectElement = jest.fn(async () => {})
  const viewer = {
    getMode: () => 'plan',
    pickNativeInFront: () => nearHit,
    pickPlanOverlaps,
    selectElement,
    setGroupSelection: jest.fn(), setHighlight: jest.fn(),
  }
  const internal = session as unknown as { kernel: unknown; view: ModelState; viewer: typeof viewer; canEdit: () => boolean }
  internal.view = model
  internal.kernel = { selectionScopes: (_: ModelState, id: string) => [{ kind: 'element', ids: [id] }] }
  internal.viewer = viewer
  internal.canEdit = () => false
  expect(session.hoverAt(100, 100)).toMatch(/overlapping/)
  expect(pickPlanOverlaps).not.toHaveBeenCalled()
  expect(session.tabCycle(1)).toMatch(/2 of 2.*far/)
  expect(await session.selectAt(100, 100)).toBe(farHit)
  expect(onSelection).toHaveBeenLastCalledWith({ kind: 'authored', element: far })
  expect(selectElement).toHaveBeenLastCalledWith(far.id)

  session.hoverAt(100, 100)
  expect(session.tabCycle(1)).toMatch(/2 of 2.*far/)
  pickPlanOverlaps.mockReturnValueOnce([nearHit])
  expect(await session.selectAt(100, 100)).toBeNull()
  expect(selectElement).toHaveBeenCalledTimes(1)
})

it('cannot start a slide on the front tap while confirming a wall behind it', async () => {
  const tap: BimElement = {
    id: asElementId('tap'), version: 1, authoredRev: {}, kind: 'tap', systemClass: 'supply',
    hostId: asElementId('duct'), s: 1000, side: 1, position: { x: 1000, y: 0 },
    profile: { shape: 'rect', width: 200, height: 150 },
  }
  const back = wall('back')
  const nearHit = { elementId: tap.id, source: 'native', distance: 1, point: {} }
  const farHit = { elementId: back.id, source: 'native', distance: 2, point: {} }
  const viewer = {
    getMode: () => 'plan', pickNativeInFront: () => nearHit, pickNative: () => nearHit,
    pickPlanOverlaps: () => [nearHit, farHit], selectElement: jest.fn(),
    setGroupSelection: jest.fn(), setHighlight: jest.fn(),
  }
  const session = new ModelSession(document.createElement('div'), { kind: 'human', id: 'editor', name: 'Editor' }, { onSelection: jest.fn() } as unknown as ConstructorParameters<typeof ModelSession>[2], async () => null)
  const internal = session as unknown as { kernel: unknown; view: ModelState; viewer: typeof viewer; canEdit: () => boolean }
  internal.view = modelWith(tap, back)
  internal.kernel = { selectionScopes: (_: ModelState, id: string) => [{ kind: 'element', ids: [id] }] }
  internal.viewer = viewer
  internal.canEdit = () => true
  const slide = jest.spyOn(session, 'beginSlide').mockImplementation((tapId) => ({ tapId, elevationMm: 3200 }))

  session.hoverAt(100, 100)
  expect(session.tabCycle(1)).toMatch(/2 of 2.*back/)
  expect(session.beginSlideAt(101, 100)).toBeNull()
  expect(slide).not.toHaveBeenCalled()
  expect(await session.selectAt(101, 100)).toBe(farHit)
  expect(viewer.selectElement).toHaveBeenCalledWith(back.id)

  session.clearHover()
  expect(session.beginSlideAt(100, 100)).toMatchObject({ tapId: tap.id })
  expect(slide).toHaveBeenCalledTimes(1)
})

it('reports the actual snap winner without changing the existing endpoint and grid priority', () => {
  const model = modelWith(wall('wall'))
  const base = { model, levelId: 'L1', corners: [], toleranceMm: 80, gridMm: 152.4 }
  expect(snapPoint({ ...base, raw: { x: 50, y: 30 } })).toMatchObject({ kind: 'end', targetId: 'wall', label: 'Wall endpoint', point: { x: 0, y: 0 } })
  expect(snapPoint({ ...base, raw: { x: 1100, y: 30 } })).toMatchObject({ kind: 'along', targetId: 'wall', label: 'Wall centreline', point: { x: 1100, y: 0 } })
  expect(snapPoint({ ...base, raw: { x: 620, y: 700 } })).toMatchObject({ kind: 'grid', label: expect.stringMatching(/drafting grid/), point: { x: 610, y: 762 } })
})

it('keeps linked properties when a legacy viewer cannot supply optional authoring metadata', async () => {
  const onSelection = jest.fn()
  const session = new ModelSession(document.createElement('div'), { kind: 'human', id: 'editor', name: 'Editor' }, { onSelection } as unknown as ConstructorParameters<typeof ModelSession>[2], async () => null)
  const hit = { source: 'reference', referenceId: 'link', localId: 7 }
  const properties = { name: 'Wall', attributes: [{ name: 'GlobalId', value: 'wall-id' }], groups: [] }
  const viewer = { setGroupSelection: jest.fn(), pick: async () => hit, select: jest.fn(), referenceProperties: async () => properties }
  for (const extras of [{}, { referenceAuthoringTool: async () => { throw new Error('missing metadata') } }]) {
    Object.assign(session, { viewer: { ...viewer, ...extras } })
    expect(await session.selectAt(45, 51)).toBe(hit)
    expect(onSelection).toHaveBeenLastCalledWith(expect.objectContaining({ properties, problem: null, globalId: 'wall-id', authoringTool: null }))
  }
  const referenceAuthoringTool = jest.fn(async () => 'Archicad')
  Object.assign(session, { viewer: { ...viewer, referenceAuthoringTool } })
  await session.selectAt(45, 51)
  expect(onSelection).toHaveBeenLastCalledWith(expect.objectContaining({ properties, authoringTool: 'Archicad' }))
  Object.assign(session, { viewer: { ...viewer, referenceAuthoringTool, referenceProperties: async () => ({ ...properties, groups: [{ name: 'Pset_WallCommon' }] }) } })
  await session.selectAt(45, 51)
  expect(referenceAuthoringTool).toHaveBeenCalledTimes(1)

  // A model reload may replace the viewer while the old metadata request is pending.
  onSelection.mockClear()
  Object.assign(session, { viewer: { ...viewer, referenceAuthoringTool: async () => {
    Object.assign(session, { viewer })
    return 'Archicad'
  } } })
  expect(await session.selectAt(45, 51)).toBeUndefined()
  expect(onSelection).not.toHaveBeenCalled()
})
