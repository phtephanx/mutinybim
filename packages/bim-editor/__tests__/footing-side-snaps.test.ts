/**
 * @jest-environment node
 *
 * Dimension snapping to the sides of footings and columns in plan. Original limitation (fails at PR head 600e2a1): the
 * kernel stores and re-resolves a dimension to the middle of a side of a point-placed element's plan box (`edge_minx`,
 * `edge_maxx`, `edge_miny`, `edge_maxy`, model server feature `placement:anchors`), but the editor's dimension tool
 * offered only a footing's or column's insertion point, so a side could be dimensioned only from a script. Reproduce at
 * 600e2a1: `snapPoints` on the plan below returns no `edge_*` anchor for F1 or C1.
 */
import { BOX_EDGE_ANCHORS, PLACEMENT_ANCHORS_FEATURE, dimensionPoints, dimensionValues, documentIndex, type DrawingItem, type ModelState, type ViewElement } from '@permitzip/bim-kernel'
import { twoLevels } from '../../bim-kernel/__tests__/a13a-fixtures'
import { dimensionFromDrag, nearestSnap, sideSnapsIn, snapPoints, type SnapPoint } from '../src/editor/views-sheets/annotation-tools'

const FEATURES = [PLACEMENT_ANCHORS_FEATURE]
const same = (p: { x: number; y: number }) => p

function plan() {
  const m = twoLevels('side-snaps')
  m.ok({ type: 'create_element', kind: 'grid', elementId: 'g1', label: '1', levelId: 'L1', placement: { kind: 'line', start: { x: 0, y: -2000 }, end: { x: 0, y: 6000 } } })
  m.ok({ type: 'create_element', kind: 'column', elementId: 'C1', levelId: 'L1', size: { widthMm: 400, depthMm: 400 }, placement: { kind: 'point', position: { x: 3000, y: 2000 } } })
  m.ok({ type: 'create_element', kind: 'component', category: 'footing', classId: 'struct.footing_pad', elementId: 'F1', levelId: 'L1', size: { widthMm: 1800, depthMm: 1200 }, placement: { kind: 'point', position: { x: 3000, y: 2000 } } })
  m.ok({ type: 'create_view', viewId: 'plan', name: 'Foundation Plan', viewType: 'floor_plan', props: { level: 'Level 1', scale: 50 } })
  m.ok({ type: 'create_view', viewId: 'sec', name: 'Section A', viewType: 'section', props: { level: 'Level 1', scale: 50, section: { start: { x: -1000, y: 2000 }, end: { x: 8000, y: 2000 }, direction: 1, depthMm: 5000 } } })
  return m
}
const view = (m: ModelState, id = 'plan'): ViewElement => {
  const v = m.elements[id]
  if (v?.kind !== 'view') throw new Error(`no ${id}`)
  return v
}
const item = (m: ModelState, id: string): DrawingItem => {
  const it = documentIndex(m).itemsByOwner.get('plan')?.find((i) => i.id === id)
  if (!it) throw new Error(`no ${id}`)
  return it
}
const of = (snaps: readonly SnapPoint[], elementId: string) => snaps.filter((s) => s.ref.elementId === elementId)
const at = (snaps: readonly SnapPoint[], elementId: string, anchor: string) => snaps.find((s) => s.ref.elementId === elementId && s.ref.anchor === anchor)?.at

describe('dimension snaps to the sides of footings and columns', () => {
  it('offers the four side middles of a footing and a column in plan, where the model server stores them', () => {
    const m = plan()
    const before = snapPoints(m.head, view(m.head), [], same)
    const snaps = snapPoints(m.head, view(m.head), [], same, { serverFeatures: FEATURES })
    // Each keeps the snaps it had (a column its centre) and gains its four sides.
    for (const id of ['F1', 'C1']) expect(of(snaps, id).map((s) => s.ref.anchor).sort()).toEqual([...of(before, id).map((s) => s.ref.anchor), ...BOX_EDGE_ANCHORS].sort())
    expect(of(before, 'C1').map((s) => s.ref.anchor)).toEqual(['insertion'])
    expect(snaps.length).toBe(before.length + 8)
    // F1 is 1800 × 1200 about (3000, 2000).
    expect(at(snaps, 'F1', 'edge_minx')).toEqual({ x: 2100, y: 2000 })
    expect(at(snaps, 'F1', 'edge_maxx')).toEqual({ x: 3900, y: 2000 })
    expect(at(snaps, 'F1', 'edge_miny')).toEqual({ x: 3000, y: 1400 })
    expect(at(snaps, 'F1', 'edge_maxy')).toEqual({ x: 3000, y: 2600 })
    expect(of(snaps, 'F1').find((s) => s.ref.anchor === 'edge_minx')?.label).toBe('component side')
    // A grid keeps its own anchors, and nothing else gains any.
    expect(of(snaps, 'g1').map((s) => s.ref.anchor)).toEqual(['start', 'end', 'mid'])
  })

  it("keeps today's snaps where a side can't be stored or read: an older model server, and a section", () => {
    const m = plan()
    const older = snapPoints(m.head, view(m.head), [], same)
    expect(older.some((s) => (BOX_EDGE_ANCHORS as readonly string[]).includes(s.ref.anchor))).toBe(false)
    expect(of(older, 'C1').map((s) => s.ref.anchor)).toEqual(['insertion'])
    expect(sideSnapsIn(view(m.head), [])).toBe(false)
    expect(sideSnapsIn(view(m.head), FEATURES)).toBe(true)
    expect(sideSnapsIn(view(m.head, 'sec'), FEATURES)).toBe(false)
    const sec = snapPoints(m.head, view(m.head, 'sec'), [], same, { serverFeatures: FEATURES })
    expect(sec.some((s) => (BOX_EDGE_ANCHORS as readonly string[]).includes(s.ref.anchor))).toBe(false)
  })

  it('a dimension drawn between two snapped sides is stored with its references and follows a move and a resize', () => {
    const m = plan()
    const snaps = snapPoints(m.head, view(m.head), [], same, { serverFeatures: FEATURES })
    // Drag from near the footing's west side to near its east side.
    const a = nearestSnap(snaps, { x: 2110, y: 2010 }, 50)
    const b = nearestSnap(snaps, { x: 3890, y: 1995 }, 50)
    expect(a?.ref).toEqual({ elementId: 'F1', anchor: 'edge_minx' })
    expect(b?.ref).toEqual({ elementId: 'F1', anchor: 'edge_maxx' })
    const made = dimensionFromDrag({ at: { x: 2110, y: 2010 }, snap: a }, { at: { x: 3890, y: 1995 }, snap: b })
    expect(made.dim.refs).toEqual([{ elementId: 'F1', anchor: 'edge_minx' }, { elementId: 'F1', anchor: 'edge_maxx' }])
    m.ok({ type: 'add_drawing_item', itemId: 'd-width', ownerId: 'plan', shape: 'dimension', points: made.paper, dim: made.dim })
    // Persisted: the stored references read back as they were made, through a serialise round trip.
    const back = JSON.parse(JSON.stringify(m.head)) as ModelState
    expect(item(back, 'd-width').dim?.refs).toEqual(made.dim.refs)
    expect(dimensionValues(back, view(back), item(back, 'd-width'))[0]).toBe(1800)
    // A grid-to-side dimension follows the footing when it moves.
    const g = nearestSnap(snaps, { x: 0, y: 2000 }, 50)
    expect(g?.ref).toEqual({ elementId: 'g1', anchor: 'mid' })
    const side = dimensionFromDrag({ at: { x: 0, y: 2000 }, snap: g }, { at: { x: 2100, y: 2000 }, snap: { ...a!, at: a!.at } })
    m.ok({ type: 'add_drawing_item', itemId: 'd-grid', ownerId: 'plan', shape: 'dimension', points: side.paper, dim: side.dim })
    expect(dimensionValues(m.head, view(m.head), item(m.head, 'd-grid'))[0]).toBe(2100)
    m.ok({ type: 'move_elements', ids: ['F1'], delta: { x: 500, y: 0 } })
    expect(dimensionValues(m.head, view(m.head), item(m.head, 'd-grid'))[0]).toBe(2600)
    expect(dimensionValues(m.head, view(m.head), item(m.head, 'd-width'))[0]).toBe(1800)
    // The snaps move with it too.
    expect(at(snapPoints(m.head, view(m.head), [], same, { serverFeatures: FEATURES }), 'F1', 'edge_minx')).toEqual({ x: 2600, y: 2000 })
    // Resized by its type: the sides follow the new size.
    m.ok({ type: 'create_element_type', typeId: 't-big', name: 'Big', forKinds: ['component'], size: { widthMm: 2400, depthMm: 1200 } })
    m.ok({ type: 'set_element_type', elementIds: ['F1'], typeId: 't-big' })
    expect(dimensionValues(m.head, view(m.head), item(m.head, 'd-width'))[0]).toBe(2400)
    expect(dimensionPoints(m.head, view(m.head), item(m.head, 'd-width')).orphaned).toEqual([])
  })

  it('an older model server refuses such a dimension with a reason, which is why the snap is gated on its feature', () => {
    const m = plan()
    const snaps = snapPoints(m.head, view(m.head), [], same, { serverFeatures: FEATURES })
    const made = dimensionFromDrag({ at: { x: 2100, y: 2000 }, snap: nearestSnap(snaps, { x: 2100, y: 2000 }, 50) }, { at: { x: 3900, y: 2000 }, snap: nearestSnap(snaps, { x: 3900, y: 2000 }, 50) })
    const r = m.submit({ type: 'add_drawing_item', itemId: 'd-old', ownerId: 'plan', shape: 'dimension', points: made.paper, dim: made.dim }, (f) => f !== PLACEMENT_ANCHORS_FEATURE)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(/side of a footing or column can't be saved yet/)
  })
})
