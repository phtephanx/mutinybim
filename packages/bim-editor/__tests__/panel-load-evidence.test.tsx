import { render, screen } from '@testing-library/react'
import { electricalEngineFor } from '@permitzip/bim-pack-electrical'
import { referenceDistribution } from '../../bim-kernel/__tests__/fixtures/electrical-building'
import { PanelView } from '../src/editor/electrical/PanelView'
import { TooltipProvider } from '../src/ui/tooltip'

it('withholds sizing on an unpopulated feeder destination until a spare or recorded load establishes zero', () => {
  const b = referenceDistribution()
  const nec = { engine: electricalEngineFor('nec-2023', b.head), necEdition: null, label: 'NEC 2023', source: 'project' as const, picked: null, edition: '2023' as const, pick: jest.fn(), outsideNec: null, problem: null }
  const panel = () => (
    <TooltipProvider>
      <PanelView model={b.head} panelId="l1" canEdit editBlocked={null} submit={jest.fn()} nec={nec}
        onPanel={jest.fn()} onClose={jest.fn()} onEditCircuit={jest.fn()} onFeed={jest.fn()} />
    </TooltipProvider>
  )
  const { rerender } = render(panel())
  const incomplete = () => {
    expect(screen.getByTestId('panel-view-incomplete')).toBeTruthy()
    expect(screen.queryByTestId('panel-view-demand')).toBeNull()
    expect(screen.queryByTestId('panel-view-capacity')).toBeNull()
    expect(screen.getByTestId('panel-view-totals').textContent).not.toContain('Sized for')
  }
  incomplete()
  b.ok({ type: 'create_service_link', linkId: 'spare', sourceId: 'l1', positions: [17], members: [], electrical: { ratingA: 20 } })
  rerender(panel())
  expect(screen.getByTestId('panel-view-demand').textContent).toContain('0.0 kVA')
  b.place('unknown', 'receptacle', { voltage: 120 })
  b.ok({ type: 'add_link_members', linkId: 'spare', members: [{ elementId: 'unknown' }] })
  rerender(panel())
  incomplete()
  b.ok({ type: 'set_parameters', id: 'unknown', scope: 'instance', values: { load_va: 0 } })
  rerender(panel())
  expect(screen.getByTestId('panel-view-demand').textContent).toContain('0.0 kVA')
})
