/**
 * The editor's wall Top and Base fields build their `set_element_placement`
 * from the kernel's `withLineTop` / `withLineBase`, the same helpers the
 * script kit's `building.setWallTop` / `building.setWallBase` use. Pins what
 * each choice sends: the top offset already set is kept when another top is
 * picked, a set height unties the top, and the base keeps its offset when it
 * moves between its level and the floor under it.
 */
import { asElementId, asRevision, DEFAULT_SETTINGS, type LinePlacement, type ModelState, type Wall } from '@permitzip/bim-kernel'
import { wallBaseCommand, wallTopCommand } from '../src/editor/architecture/WallTopField'

const L1 = asElementId('L1')
const L2 = asElementId('L2')
const level = (id: typeof L1, name: string, elevationMm: number) => ({ id, kind: 'level' as const, name, elevationMm, version: 0, authoredRev: {} })
const line: LinePlacement = { kind: 'line', levelId: L1, start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, startOffsetMm: 0, endOffsetMm: 0, lateral: 'center', vertical: 'bottom', topLevelId: L2, topOffsetMm: -254 }
const wallWith = (placement: LinePlacement): Wall => ({ id: asElementId('w1'), kind: 'wall', start: placement.start, end: placement.end, thickness: 123.8, height: 3403.6, wallType: 'Wall', placement, version: 0, authoredRev: {} })
const modelWith = (w: Wall): ModelState => ({ modelId: 'm', revision: asRevision(1), elements: { L1: level(L1, 'Level 1', 0), L2: level(L2, 'Level 2', 3657.6), w1: w }, connections: [], settings: DEFAULT_SETTINGS })
const placementOf = (c: unknown) => (c as { placement: LinePlacement }).placement
const base = { kind: 'line', levelId: L1, start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, lateral: 'center', vertical: 'bottom' }

describe('wall Top field commands', () => {
  const w = wallWith(line)
  const m = modelWith(w)

  it('keeps the top offset when the top moves to the slab above', () => {
    expect(wallTopCommand(m, w, { surface: 'structure' })).toEqual({ type: 'set_element_placement', elementId: 'w1', placement: { ...base, startOffsetMm: 0, endOffsetMm: 0, topSurface: { to: 'structure', offsetMm: -254 } } })
  })

  it('sets a new offset under the level', () => {
    expect(placementOf(wallTopCommand(m, w, { topLevelId: 'L2', offsetMm: -203.2 }))).toEqual({ ...base, startOffsetMm: 0, endOffsetMm: 0, topLevelId: 'L2', topOffsetMm: -203 })
  })

  it('a set height unties the top', () => {
    expect(wallTopCommand(m, w, { heightMm: 2400 })).toEqual({ type: 'set_element_placement', elementId: 'w1', placement: { ...base, startOffsetMm: 0, endOffsetMm: 0 }, heightMm: 2400 })
  })
})

describe('wall Base field commands', () => {
  it('onto the floor under it, keeping its offset; back onto its level with the surface offset', () => {
    const raised = wallWith({ ...line, startOffsetMm: 50, endOffsetMm: 50 })
    const onFloor = placementOf(wallBaseCommand(modelWith(raised), raised, { on: 'floor' }))
    expect(onFloor).toEqual({ ...base, startOffsetMm: 50, endOffsetMm: 50, topLevelId: 'L2', topOffsetMm: -254, baseSurface: { to: 'floor', offsetMm: 50 } })
    const bound = wallWith(onFloor)
    expect(placementOf(wallBaseCommand(modelWith(bound), bound, { on: 'level' }))).toEqual({ ...base, startOffsetMm: 50, endOffsetMm: 50, topLevelId: 'L2', topOffsetMm: -254 })
  })
})
