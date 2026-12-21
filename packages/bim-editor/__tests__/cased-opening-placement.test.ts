/** @jest-environment node */
import { OPENING_SILL_KEY, openingSillMm } from '@permitzip/bim-kernel'
import { twoLevels } from '../../bim-kernel/__tests__/a13a-fixtures'
import { aimOpening, placeOpening } from '../src/editor/architecture/tools/opening-place'

it('places new passages at the floor while preserving an inherited sill and the legacy opening default', () => {
  const m = twoLevels('cased-placement')
  m.ok({ type: 'create_element', elementId: 'w', levelId: 'L1', kind: 'wall', size: { thicknessMm: 150, heightMm: 3300 }, placement: { kind: 'line', start: { x: 0, y: 0 }, end: { x: 8000, y: 0 } } })
  m.ok({ type: 'create_element_type', typeId: 'step', forKinds: ['opening'], name: 'Raised passage', values: { [OPENING_SILL_KEY]: 100 } })
  for (const [id, x, typeId, expected] of [['passage', 1500, undefined, 0], ['raised', 3500, 'step', 100]] as const) {
    const aim = aimOpening(m.head.elements, 'opening', ['w'], { x, y: 0 })
    if (!aim.ok) throw new Error(aim.reason)
    m.ok({ ...placeOpening(m.head.elements, aim, 'opening', 1, id, typeId) })
    const placed = m.head.elements[id]
    if (placed?.kind !== 'opening') throw new Error('Opening missing')
    expect(openingSillMm(placed, m.head.elements)).toBe(expected)
    expect(placed.values?.[OPENING_SILL_KEY]).toBe(typeId ? undefined : 0)
  }
  expect(openingSillMm({ kind: 'opening', openingType: 'cased_opening' }, {})).toBe(900)
})
