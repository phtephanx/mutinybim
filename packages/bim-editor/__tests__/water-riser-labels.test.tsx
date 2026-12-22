/** @jest-environment jsdom */
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Command } from '@permitzip/bim-kernel'
import { COPPER, CW, FT, K15Model } from '../../bim-kernel/__tests__/k15-fixtures'
import { DiagramProperties } from '../src/editor/diagrams/DiagramProperties'

async function choose(id: string, label: string) {
  fireEvent.keyDown(screen.getByTestId(id), { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('option', { name: label }))
}

test('water fixture choices persist independently of pipe labels and respect read-only views', async () => {
  HTMLElement.prototype.hasPointerCapture ??= () => false
  HTMLElement.prototype.scrollIntoView ??= () => undefined
  const m = new K15Model()
  m.ok({ type: 'route_run', idPrefix: 'cw', levelId: 'lvl-1', domain: 'pipe', size: COPPER(1), elevationMm: 9 * FT, system: CW,
    points: [{ x: 0, y: 0 }, { x: 8 * FT, y: 0 }] })
  const hints = { systemKinds: [CW.kind], pipeLabels: ['load' as const] }
  for (const kind of ['plumbing_riser', 'plumbing_isometric']) {
    m.ok({ type: 'create_view', viewId: kind, name: kind, viewType: 'detail', props: { diagram: { kind, hints } } })
  }
  const submit = (command: Command) => {
    m.ok(command)
    return null
  }
  const panel = (canEdit = true, id = 'plumbing_riser') => {
    const view = m.el(id)
    if (view.kind !== 'view') throw new Error('Missing piping view')
    return <DiagramProperties model={m.head} view={view} selectedIds={[]} canEdit={canEdit} blockedReason="Viewer" submit={submit} onSelect={jest.fn()} />
  }
  const stored = () => {
    const view = m.el('plumbing_riser')
    return view.kind === 'view' ? view.props?.diagram?.hints : null
  }
  const { rerender } = render(panel())
  await choose('diagram-detail', 'Schematic')
  rerender(panel())
  expect(stored()).toEqual({ ...hints, detail: 'schematic' })
  await choose('diagram-fixture-loads', 'Always show')
  rerender(panel())
  expect(stored()).toEqual({ ...hints, detail: 'schematic', showLoads: true })
  await choose('diagram-fixture-loads', 'Always hide')
  rerender(panel())
  await choose('diagram-detail', 'Full')
  rerender(panel())
  expect(stored()).toEqual({ ...hints, showLoads: false })
  await choose('diagram-fixture-loads', 'Follow detail')
  expect(stored()).toStrictEqual(hints)
  rerender(panel(false))
  expect(screen.getByTestId('diagram-fixture-loads')).toBeDisabled()
  expect(screen.getByTestId('diagram-detail')).toBeDisabled()
  rerender(panel(true, 'plumbing_isometric'))
  expect(screen.queryByTestId('diagram-fixture-loads')).not.toBeInTheDocument()
  expect(screen.queryByTestId('diagram-detail')).not.toBeInTheDocument()
})
