import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import type { BidLevelingComparison } from '@permitzip/bim-kernel'
import { BidLevelingTable } from '../src/editor/schedules/PriceWith'

/** A bid that priced part of a cost code says so beside its amount and its total. */

const usd = (minor: number) => ({ minor, currency: 'USD' })
const source = (sourceId: string, total: number, partialScopeCodes: readonly string[]) => ({
  sourceId,
  partyLabel: sourceId,
  basis: 'contract',
  currency: 'USD',
  effectiveDate: '2026-12-01',
  total: usd(total),
  pricedLineCount: 1,
  missingScopeCodes: [],
  partialScopeCodes,
  varianceVsReference: null,
})

const comparison = (partial: boolean): BidLevelingComparison => ({
  modelId: 'demo',
  revision: 1,
  referenceSourceId: 'Bid A',
  sources: [source('Bid A', 50_000, []), source('Bid B', 45_000, partial ? ['firm:codes:PART-01'] : [])],
  lines: [
    {
      system: 'firm:codes',
      code: 'PART-01',
      stageId: null,
      measure: 'qto.count',
      per: 'ea',
      quantity: 5,
      bySource: {
        'Bid A': { unitRate: usd(10_000), amount: usd(50_000), quantity: 5 },
        'Bid B': { unitRate: usd(partial ? 15_000 : 9_000), amount: usd(45_000), quantity: partial ? 3 : 5 },
      },
      lowestSourceId: partial ? null : 'Bid B',
      spread: partial ? null : usd(5_000),
      missingInSources: [],
    },
  ],
  scopeGaps: partial ? [{ system: 'firm:codes', code: 'PART-01', stageId: null, missingInSources: [], partialInSources: ['Bid B'] }] : [],
})

describe('Bid leveling: a bid for part of a code', () => {
  it('names the part priced in the cell, the total and the heading', () => {
    render(<BidLevelingTable comparison={comparison(true)} model={null} />)
    expect(screen.getByText('Only 3 of 5 ea')).toBeInTheDocument()
    expect(screen.getByText('1 code(s) priced only in part')).toBeInTheDocument()
    expect(screen.getByTestId('bid-leveling-scope-gaps')).toHaveTextContent('1 scope priced only in part flagged vs. contract drawings')
  })

  it('says nothing about scope when both bids cover the row', () => {
    render(<BidLevelingTable comparison={comparison(false)} model={null} />)
    expect(screen.queryByText(/only/i)).toBeNull()
    expect(screen.queryByTestId('bid-leveling-scope-gaps')).toBeNull()
  })
})
