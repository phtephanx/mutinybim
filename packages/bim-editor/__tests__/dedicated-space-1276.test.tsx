import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { builtinPartType, partClearances } from '@permitzip/bim-kernel'
import { FT, Model } from '../../bim-lint/__tests__/fixtures'
import { DedicatedSpaceForm } from '../src/editor/electrical/DedicatedSpaceForm'
import { CodeZonesList } from '../src/editor/spaces/CodeZonesList'

it.each([true, false])('changing heights preserves the stored dedicated-space policy (legacy %s)', (legacy) => {
  const type = builtinPartType(`builtin:panelboard-125-208-1ph@${legacy ? 1 : 3}`)
  if (!type) throw new Error('missing panel type')
  const m = new Model()
  m.ok({ type: 'place_part', partId: 'lp', typeId: type.id, partType: type.definition, levelId: 'lvl-1', position: { x: 0, y: 0 }, offsetMm: 5 * FT, mark: 'LP' })
  const saved = { name: 'Overhead', face: 'top' as const, purpose: 'dedicated_space', excludes: 'foreign_systems' as const, depth: 6 * FT, toStructure: true, endsAtSuspendedCeiling: true, cite: 'NEC 2020 110.26(E)(1)(a)' }
  if (legacy) m.ok({ type: 'set_part_clearances', id: 'lp', scope: 'instance', overrides: { dedicated_space: saved } })
  const panel = m.head.elements.lp
  if (panel?.kind !== 'part') throw new Error('missing panel')
  const { unmount } = render(<DedicatedSpaceForm model={m.head} part={panel} canEdit editBlocked={null} submit={(command) => { m.ok(command); return null }} />)
  expect(screen.getByTestId('dedicated-space')).toHaveTextContent(legacy ? /saved zone stops/ : /continues above removable/)
  fireEvent.change(screen.getByTestId('dedicated-space-ceiling'), { target: { value: '9' } })
  fireEvent.change(screen.getByTestId('dedicated-space-structure'), { target: { value: '12' } })
  fireEvent.click(screen.getByTestId('dedicated-space-save'))
  unmount()
  const updated = m.head.elements.lp
  if (updated?.kind !== 'part') throw new Error('missing edited panel')
  expect(updated.clearances?.dedicated_space).toEqual({ ...(legacy ? saved : {}), suspendedCeilingMm: 9 * FT, structureMm: 12 * FT })
  expect(partClearances(m.head, updated).find((z) => z.id === 'dedicated_space')).toMatchObject({ fromFloor: !legacy, endsAtSuspendedCeiling: legacy })
  render(<CodeZonesList model={m.head} levelId={panel.levelId} editReason={null} send={() => false} />)
  const row = screen.getByTestId('spaces-code-zone')
  expect(row).toHaveTextContent(legacy ? /lower suspended ceiling/ : /12 ft from the floor or to lower structure/)
  if (!legacy) expect(row).not.toHaveTextContent(/suspended ceiling/)
})

it('keeps an untouched metric cap exact and clears the inputs on reset to type', () => {
  const type = builtinPartType('builtin:panelboard-125-208-1ph@3')
  if (!type) throw new Error('missing panel type')
  const m = new Model()
  m.ok({ type: 'place_part', partId: 'lp', typeId: type.id, partType: type.definition, levelId: 'lvl-1', position: { x: 0, y: 0 }, offsetMm: 4 * FT })
  m.ok({ type: 'set_part_clearances', id: 'lp', scope: 'instance', overrides: { dedicated_space: { structureMm: 3200 } } })
  const form = () => {
    const panel = m.head.elements.lp
    if (panel?.kind !== 'part') throw new Error('missing panel')
    return <DedicatedSpaceForm model={m.head} part={panel} canEdit editBlocked={null} submit={(command) => { m.ok(command); return null }} />
  }
  const { rerender } = render(form())
  const structure = screen.getByTestId('dedicated-space-structure')
  const ceiling = screen.getByTestId('dedicated-space-ceiling')
  expect(structure).toHaveValue('10.5')
  fireEvent.change(ceiling, { target: { value: '8' } })
  fireEvent.click(screen.getByTestId('dedicated-space-save'))
  rerender(form())
  expect(m.head.elements.lp).toMatchObject({ clearances: { dedicated_space: { structureMm: 3200, suspendedCeilingMm: 8 * FT } } })
  fireEvent.change(structure, { target: { value: '11' } })
  fireEvent.click(screen.getByTestId('dedicated-space-remove'))
  rerender(form())
  expect(structure).toHaveValue('')
  expect(ceiling).toHaveValue('')
})
