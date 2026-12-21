/**
 * The ceiling Thickness field in Properties: a thickness over the 2 m a ceiling may have is answered in the
 * field with that limit in the model's units, before anything is sent, not with the command's generic
 * "past what the model allows… pick a point closer in". A good one is sent as `edit_ceiling`.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { asElementId, asRevision, DEFAULT_SETTINGS, type Ceiling, type ModelState, type UnitSystem } from '@permitzip/bim-kernel'
import { CeilingThicknessField } from '../src/editor/architecture/CeilingThicknessField'

const meta = { version: 0, authoredRev: {} }
const ceiling: Ceiling = {
  ...meta,
  id: asElementId('c1'),
  kind: 'ceiling',
  levelId: asElementId('l1'),
  outline: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }],
  form: 'flat',
  heightMm: 2700,
}
const modelIn = (unitSystem: UnitSystem): ModelState => ({ modelId: 'm', revision: asRevision(1), elements: { c1: ceiling }, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem } })

function typeInto(unitSystem: UnitSystem, text: string) {
  const sent: unknown[] = []
  const view = render(<CeilingThicknessField model={modelIn(unitSystem)} el={ceiling} submit={(c) => { sent.push(c); return null }} editBlocked={null} notify={() => {}} />)
  const input = screen.getByTestId('architecture-ceiling-thickness-input')
  fireEvent.change(input, { target: { value: text } })
  fireEvent.blur(input)
  const words = screen.getByTestId('architecture-ceiling-thickness-words').textContent
  view.unmount()
  return { sent, words }
}

describe('ceiling Thickness field', () => {
  it('says the real limit, in feet and inches, for one too thick, and sends nothing', () => {
    const { sent, words } = typeInto('imperial', `10'`)
    expect(sent).toEqual([])
    expect(words).toBe(`A ceiling can be at most 6'-6 3/4" thick.`)
  })

  it('says it in the metric model\'s units', () => {
    const { sent, words } = typeInto('metric', '2500')
    expect(sent).toEqual([])
    expect(words).toMatch(/^A ceiling can be at most 2[ ,.]?000 mm thick\.$/)
  })

  it('sends a good thickness as edit_ceiling', () => {
    const { sent } = typeInto('imperial', '2"')
    expect(sent).toEqual([{ type: 'edit_ceiling', ceilingId: 'c1', thicknessMm: 50.8 }])
  })
})
