import { fireEvent, render, screen } from '@testing-library/react'
import { asRevision, DEFAULT_SETTINGS, type ModelState, type SheetImpactHighlight } from '@permitzip/bim-kernel'
import { SheetDiffViewer } from '../src/editor/branches/SheetDiffViewer'

const model: ModelState = { modelId: 'comparison', revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS }

function change(viewportId: string, x: number, y: number): SheetImpactHighlight {
  return {
    elementId: 'wall', viewportId, status: 'modified', label: 'Wall 101',
    min: { x, y }, max: { x: x + 25, y: y + 20 },
  }
}

function compare(highlights: SheetImpactHighlight[]) {
  const sheet = {
    sheetId: 'sheet', number: 'A-101', name: 'Plan and section', discipline: 'architecture',
    changedElementIds: ['wall'], reasons: [], highlights,
  }
  render(<SheetDiffViewer sheet={sheet} beforeModel={model} afterModel={model} baseLabel="Base" targetLabel="Target" />)
  return screen.getByLabelText('Sheet change callouts')
}

function bounds(rect: SVGRectElement) {
  const top = Number(rect.getAttribute('y'))
  return { top, bottom: top + Number(rect.getAttribute('height')) }
}

test('a plan label clears the change in a later section and the two labels stay separate (#1506)', () => {
  const overlay = compare([change('plan', 50, 100), change('section', 110, 84)])
  const labels = overlay.querySelectorAll<SVGRectElement>('g > rect:last-of-type')
  expect(screen.getAllByText('~ Wall 101')).toHaveLength(2)
  const plan = bounds(labels[0]!)
  const section = bounds(labels[1]!)
  expect(plan.bottom < 84 || plan.top > 104).toBe(true)
  expect(section.bottom < plan.top || section.top > plan.bottom).toBe(true)
})

test('a change at the top of the paper keeps its label below its outline', () => {
  const overlay = compare([change('plan', 50, 6)])
  expect(bounds(overlay.querySelector<SVGRectElement>('g > rect:last-of-type')!).top).toBeGreaterThan(26)
})

test('a hidden change does not displace an unobstructed label in Before mode', () => {
  const overlay = compare([change('plan', 50, 100), { ...change('section', 110, 84), status: 'added' }])
  fireEvent.click(screen.getByTestId('sheet-diff-mode-before'))
  expect(overlay.querySelectorAll('text')).toHaveLength(1)
  expect(bounds(overlay.querySelector<SVGRectElement>('g > rect:last-of-type')!).bottom).toBe(97)
})
