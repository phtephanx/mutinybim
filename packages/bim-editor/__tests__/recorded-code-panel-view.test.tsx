import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { asElementId, codeOfRecordDecision, GLOBAL_PARTITION, type ModelState } from '@permitzip/bim-kernel'
import { modelElectricalCodeContext } from '@permitzip/bim-pack-electrical'
import { referenceBuilding } from '../../bim-kernel/__tests__/fixtures/electrical-building'
import { PanelView } from '../src/editor/electrical/PanelView'
import { useNecRulesFrom } from '../src/editor/electrical/use-nec-rules'
import { TooltipProvider } from '../src/ui/tooltip'

/** The panel view names a recorded code that isn't the NEC in the same words as the script reads and printed schedules (#1512). */
const studyOf = (code_name: string, edition: string) => ({
  read: async () => ({ ok: true, status: 200, json: async () => ({ adopted_codes: [{ discipline: 'electrical', code_name, edition, status: 'confirmed' }] }) }),
}) as unknown as NonNullable<Parameters<typeof useNecRulesFrom>[0]>

const base = referenceBuilding().head
const recorded = (instrument: string, edition: string): ModelState => ({
  ...base,
  elements: {
    ...base.elements,
    [asElementId('code')]: {
      id: asElementId('code'), kind: 'determination', version: 1, authoredRev: {}, partition: GLOBAL_PARTITION,
      determination: { subject: { kind: 'model' }, reasoning: 'Fixture', decidedBy: 'Test', confidence: 'high', status: 'recorded', ...codeOfRecordDecision({ discipline: 'electrical', instrument, edition }) },
    },
  },
})
const SAYS = "This project's electrical code is I.S. 10101 2020. MutinyBIM has no tables for it."

it('names the Code Study code, keeps connected loads, and still runs an edition picked here', async () => {
  const study = studyOf('I.S. 10101', '2020')
  const { result } = renderHook(() => useNecRulesFrom(study, 'p1'))
  await waitFor(() => expect(result.current.label).toBe(`Connected loads only. ${SAYS} Pick an NEC edition to see NEC demand.`))
  expect(result.current).toMatchObject({ source: 'none', necEdition: null, edition: null })
  expect(result.current.engine.rules.label).toBe(`Connected loads only. ${SAYS}`)
  act(() => result.current.pick('2023'))
  expect(result.current.label).toBe("NEC 2023 (picked here). This project's electrical code is I.S. 10101 2020, not the NEC.")
  expect(result.current.edition).toBe('2023')
})

it('names the code the open model records when there is no Code Study, in the panel view itself', () => {
  const model = recorded('I.S. 10101', '2020')
  function Docked() {
    const nec = useNecRulesFrom(undefined, 'p1', modelElectricalCodeContext(model))
    return (
      <TooltipProvider>
        <PanelView model={model} panelId="l1" canEdit editBlocked={null} submit={jest.fn()} nec={nec} onPanel={jest.fn()} onClose={jest.fn()} onEditCircuit={jest.fn()} onFeed={jest.fn()} />
      </TooltipProvider>
    )
  }
  render(<Docked />)
  expect(screen.getByTestId('panel-view-code').textContent).toContain(SAYS)
  expect(screen.getByTestId('panel-view-code').textContent).not.toContain('no NEC edition is recorded')
})

it('labels a reasoned panel demand override as an advisory comparison', () => {
  const original = recorded('I.S. 10101', '2020')
  const panel = original.elements[asElementId('l1')]
  if (panel?.kind !== 'part') throw new Error('missing panel')
  const values = { ...panel.values, 'electrical.demand_profile': 'nec-2023', 'electrical.demand_profile_reason': 'Compare a fit-out' }
  const model = { ...original, elements: { ...original.elements, [panel.id]: { ...panel, values } } }
  function Docked() {
    const nec = useNecRulesFrom(undefined, 'p1', modelElectricalCodeContext(model))
    return (
      <TooltipProvider>
        <PanelView model={model} panelId="l1" canEdit editBlocked={null} submit={jest.fn()} nec={nec} onPanel={jest.fn()} onClose={jest.fn()} onEditCircuit={jest.fn()} onFeed={jest.fn()} />
      </TooltipProvider>
    )
  }
  render(<Docked />)
  expect(screen.getByTestId('panel-view-code').textContent).toMatch(/NEC 2023.*Advisory comparison.*I.S. 10101/)
})

it('keeps CEC ambiguous after Code Study loads and after the place changes', async () => {
  const study = studyOf('CEC', '2023')
  const model = recorded('NEC', '2023')
  const located = (value: string): ModelState => ({
    ...model,
    elements: {
      ...model.elements,
      [asElementId('place')]: {
        id: asElementId('place'), kind: 'determination', version: 1, authoredRev: {}, partition: GLOBAL_PARTITION,
        determination: { subject: { kind: 'model' }, reasoning: 'Fixture', decidedBy: 'Test', confidence: 'high', status: 'recorded', inputs: [], key: 'jurisdiction', value },
      },
    },
  })
  const { result, rerender } = renderHook((current: ModelState) => useNecRulesFrom(study, 'p1', modelElectricalCodeContext(current)), { initialProps: model })
  // Wait for the study, so the initial model-only fallback cannot satisfy the Canadian assertion.
  await waitFor(() => expect(result.current).toMatchObject({ source: 'none', edition: null, outsideNec: 'CEC 2023' }))
  rerender(located('CA/CA-ON'))
  expect(result.current).toMatchObject({ source: 'none', edition: null, necEdition: null, outsideNec: 'CEC 2023' })
  expect(result.current.engine.rules.id).toBe('connected-only')
  expect(result.current.label).toContain("This project's electrical code is CEC 2023. MutinyBIM has no tables for it.")
  act(() => result.current.pick('2023'))
  expect(result.current.label).toBe("NEC 2023 (picked here). This project's recorded code is CEC 2023. Verify the NEC basis and local amendments before using these results.")
  act(() => result.current.pick(null))
  expect(result.current.necEdition).toBeNull()
  rerender(located('US/US-CA'))
  expect(result.current).toMatchObject({ source: 'none', edition: null, outsideNec: 'CEC 2023' })

  const state = studyOf('Virginia Electrical Code', '2020')
  const local = renderHook((current: ModelState) => useNecRulesFrom(state, 'p1', modelElectricalCodeContext(current)), { initialProps: located('US/US-VA') })
  await waitFor(() => expect(local.result.current).toMatchObject({ source: 'project', edition: '2020', outsideNec: null }))
  local.rerender(located('CA/CA-ON'))
  expect(local.result.current).toMatchObject({ source: 'none', edition: null, outsideNec: 'Virginia Electrical Code 2020' })
})

it('keeps the older words for the NEC and for no code at all', async () => {
  const study = studyOf('NEC', '2023')
  const { result } = renderHook(() => useNecRulesFrom(study, 'p1', modelElectricalCodeContext(recorded('I.S. 10101', '2020'))))
  await waitFor(() => expect(result.current.label).toBe('NEC 2023 (Code Study: NEC 2023)'))
  const none = renderHook(() => useNecRulesFrom(undefined, 'p1', modelElectricalCodeContext(recorded('NEC', '2023'))))
  expect(none.result.current.label).toBe('Connected loads only: no NEC edition is recorded in the Code Study. Pick one to see NEC demand.')
})
