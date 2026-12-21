import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import '@permitzip/bim-pack-plumbing'
import { DEFAULT_ROUTE, RoutePanel, routeFittings, type RouteChoices } from '../src/editor/RoutePanel'

const water: RouteChoices = { ...DEFAULT_ROUTE, kind: 'pipe', system: 'new:domestic_cold_water', takeoffFamily: 'pipe.water.tee' }
const systems = [{ id: 'drain', kind: 'sanitary', domain: 'pipe', name: 'Waste' }] as const

function panel(choices: RouteChoices) {
  return <RoutePanel choices={choices} onChange={jest.fn()} systems={systems} levels={[]} levelId={null}
    onLevel={jest.fn()} pointCount={0} finishBlocked="Click start" onFinish={jest.fn()} onStop={jest.fn()} />
}

it('uses the system slot list for the branch picker and armed route when switching from water to drains', () => {
  const { rerender } = render(panel(water))
  expect(screen.getByTestId('route-takeoff')).toBeInTheDocument()
  expect(routeFittings(water).pipe_tee).toEqual({ family: 'pipe.water.tee' })
  const drain = { ...water, system: 'drain' }
  rerender(panel(drain))
  expect(screen.queryByTestId('route-takeoff')).toBeNull()
  expect(screen.getByText(/Drain branches use the fitting/)).toBeInTheDocument()
  expect(routeFittings(drain, null, 'sanitary')).not.toHaveProperty('pipe_tee')
  expect(routeFittings({ ...water, system: 'new:storm' })).not.toHaveProperty('pipe_tee')
  expect(screen.getByTestId('route-elbow')).toBeInTheDocument()
})

it('keeps the tee on a vent even with a slope', () => {
  const vent = { ...water, system: 'new:vent', slopeInPerFt: '0.125', takeoffFamily: 'dwv.vent_tee' }
  render(panel(vent))
  expect(screen.getByTestId('route-takeoff')).toBeInTheDocument()
  expect(routeFittings(vent).pipe_tee).toEqual({ family: 'dwv.vent_tee' })
})
