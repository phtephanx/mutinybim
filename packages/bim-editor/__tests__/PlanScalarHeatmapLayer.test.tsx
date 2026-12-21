// SPDX-License-Identifier: Apache-2.0

import { render } from '@testing-library/react'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { createShowcaseDemoModel } from '@permitzip/bim-first-party/seed'
import { elementsOfKind, type ViewFrame } from '@permitzip/bim-kernel'
import { buildHvacHeatmap } from '../src/editor/ventilation/hvac-heatmap'
import { PlanScalarHeatmapLayer } from '../src/editor/views-sheets/PlanScalarHeatmapLayer'

let model: ReturnType<typeof createShowcaseDemoModel>
beforeAll(() => {
  installFirstPartyAddOns()
  model = createShowcaseDemoModel('showcase-2d-overlay')
}, 180_000)

describe('PlanScalarHeatmapLayer (#354 2D floor-plan overlays)', () => {
  it('projects 2D cooling density and duct critical-path overlays onto Level 1 floor plans without bleeding Level 2 cells', () => {
    const l1View = elementsOfKind(model.elements, 'view').find((v) => v.viewType === 'floor_plan' && (v.props?.level === 'L1' || v.props?.level === 'Level 1'))
    expect(l1View).toBeDefined()

    const frame: ViewFrame = {
      center: { x: 200, y: 150 },
      size: { x: 400, y: 300 },
      scale: 100,
      modelCenter: { x: 10000, y: 5000 },
    }

    const cooling = buildHvacHeatmap(model, 'cooling_density', null)
    expect(cooling.overlay).not.toBeNull()
    const { container: c1 } = render(
      <svg>
        <PlanScalarHeatmapLayer model={model} overlay={cooling.overlay!} viewports={[{ view: l1View!, frame }]} />
      </svg>,
    )
    const coolingPolys = c1.querySelectorAll('[data-testid="plan-scalar-heatmap-layer"] polygon')
    expect(coolingPolys.length).toBeGreaterThan(20)
    expect(coolingPolys.length).toBeLessThan(cooling.overlay!.cells.length) // L2 filtered out!

    const crit = buildHvacHeatmap(model, 'duct_critical_path', null)
    expect(crit.overlay).not.toBeNull()
    const { container: c2 } = render(
      <svg>
        <PlanScalarHeatmapLayer model={model} overlay={crit.overlay!} viewports={[{ view: l1View!, frame }]} />
      </svg>,
    )
    const redOutlined = c2.querySelectorAll('[data-testid="plan-scalar-heatmap-layer"] polygon[stroke="#b91c1c"]')
    expect(redOutlined.length).toBeGreaterThan(0)
  })

  const frame: ViewFrame = { center: { x: 200, y: 150 }, size: { x: 400, y: 300 }, scale: 100, modelCenter: { x: 10000, y: 5000 } }
  const planOf = () =>
    elementsOfKind(model.elements, 'view').find((v) => v.viewType === 'floor_plan' && (v.props?.level === 'L1' || v.props?.level === 'Level 1'))!
  const paint = (el: Element) => `${el.getAttribute('fill')} @${el.getAttribute('fill-opacity')}`

  it('keys the duct critical path with the paint its runs have, opacity included', () => {
    const { overlay } = buildHvacHeatmap(model, 'duct_critical_path', null)
    const { container } = render(<svg><PlanScalarHeatmapLayer model={model} overlay={overlay!} viewports={[{ view: planOf(), frame }]} /></svg>)
    const runs = new Set([...container.querySelectorAll('[data-testid="plan-scalar-heatmap-layer"] polygon')].map(paint))
    const key = [...container.querySelectorAll('[data-testid="plan-heatmap-legend"] g > rect')].map(paint)
    expect(key).toHaveLength(2)
    expect(new Set(key)).toEqual(runs)
  })

  it('keys a pass/fail scale with the jump at its threshold and the cells\' opacity', () => {
    const view = planOf()
    const cell = (value: number, fail: boolean) => ({ xMm: 10000, yMm: 5000, zMm: 0, levelId: 'L1', widthMm: 500, depthMm: 500, value, fail })
    const { container } = render(
      <svg><PlanScalarHeatmapLayer model={model} viewports={[{ view, frame }]} overlay={{ cells: [cell(1, true), cell(5, false)], minValue: 0, maxValue: 10, threshold: 4, palette: 'pass_fail', legend: { title: 'Egress', unit: 'fc' } }} /></svg>,
    )
    const stops = [...container.querySelectorAll('linearGradient stop')].map((s) => [s.getAttribute('offset'), s.getAttribute('stop-color')])
    const red = 'rgb(219, 38, 38)'
    expect(stops.filter(([, color]) => color === red).map(([offset]) => offset)).toEqual(['0.00%', '25.00%', '39.99%'])
    expect(stops.find(([offset]) => offset === '40.00%')?.[1]).not.toBe(red)
    const bar = container.querySelector('[data-testid="plan-heatmap-legend"] rect[fill^="url"]')!
    const opacities = new Set([...container.querySelectorAll('polygon')].map((p) => p.getAttribute('fill-opacity')))
    expect([...opacities]).toEqual([bar.getAttribute('fill-opacity')])
  })

  it.each([[15, 22, '68.18%'], [5, 10, '50.00%'], [10, 10, '100.00%']] as const)(
    'starts the passing colour exactly at %s of %s',
    (threshold, maxValue, offset) => {
      const cell = { xMm: 10000, yMm: 5000, zMm: 0, levelId: 'L1', widthMm: 500, depthMm: 500, value: threshold }
      const { container } = render(
        <svg><PlanScalarHeatmapLayer model={model} viewports={[{ view: planOf(), frame }]} overlay={{ cells: [cell], minValue: 0, maxValue, threshold, palette: 'pass_fail', legend: { title: 'Egress', unit: 'fc' } }} /></svg>,
      )
      const stops = [...container.querySelectorAll('linearGradient stop')]
      const index = stops.findIndex((s) => s.getAttribute('offset') === offset)
      expect(new Set(stops.map((s) => s.getAttribute('offset'))).size).toBe(stops.length)
      expect(stops[index]?.getAttribute('stop-color')).toBe(container.querySelector('polygon')!.getAttribute('fill'))
      expect(stops[index - 1]?.getAttribute('stop-color')).toBe('rgb(219, 38, 38)')
    },
  )
})
