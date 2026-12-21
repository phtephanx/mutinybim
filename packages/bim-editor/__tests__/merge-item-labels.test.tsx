/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react'
import { asElementId, asRevision, DEFAULT_SETTINGS, type DeterminationElement, type ModelState, type Wall } from '@permitzip/bim-kernel'
import { MergeItems } from '../src/editor/merge/MergeItems'

const decision: DeterminationElement = {
  id: asElementId('choice'), kind: 'determination', authoredRev: {}, version: 1,
  determination: {
    subject: { kind: 'model' }, key: 'facade.clearance', title: 'Window clearance', value: 120, unit: 'mm',
    inputs: [], decidedBy: 'Reviewer', confidence: 'high', status: 'recorded',
    reasoning: 'Source reasoning', privateNote: 'Internal note',
  },
}
const wall: Wall = {
  id: asElementId('line'), kind: 'wall', authoredRev: {}, version: 1,
  start: { x: 0, y: 0 }, end: { x: 3000, y: 4000 }, height: 3000, thickness: 200, wallType: 'Exterior',
  partition: { level: 'East mezzanine', zone: 'East', discipline: 'architecture' },
}
const model: ModelState = {
  modelId: 'demo', revision: asRevision(2), elements: { [decision.id]: decision, [wall.id]: wall },
  connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem: 'metric' },
}

it('names new decisions and locates walls using only the visible snapshot', () => {
  render(<MergeItems model={model} ids={[decision.id, wall.id]} parent={{ choice: null, line: null }} />)
  const items = screen.getByRole('list', { name: 'Changed items' })
  expect(items.textContent).toContain('Window clearance')
  expect(items.textContent).toContain('Added · Decision · 120 mm')
  expect(items.textContent).toContain('Wall · East mezzanine')
  expect(items.textContent).toContain('Added · 5 000 mm long')
  expect(items.textContent).not.toMatch(/Internal note|Source reasoning/)
})

it('compares saved values and labels a removed decision from its parent alone', () => {
  const old = { ...decision, determination: { ...decision.determination, value: 90 } }
  const removed = { ...decision, id: asElementId('gone'), determination: { ...decision.determination, title: '', value: 80 } }
  render(<MergeItems model={model} ids={[decision.id, removed.id]} parent={{ choice: old, gone: removed }} />)
  const items = screen.getByRole('list', { name: 'Changed items' })
  expect(items.textContent).toContain('Parent · Decision · 90 mm / Branch · Decision · 120 mm')
  expect(items.textContent).toContain('facade clearance')
  expect(items.textContent).toContain('Removed · Decision · 80 mm')
  expect(items.textContent).not.toMatch(/Internal note|Source reasoning/)
})
