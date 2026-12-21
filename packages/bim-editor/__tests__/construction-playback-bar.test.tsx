/** @jest-environment jsdom */
/**
 * Manage, then Play 4D schedule: a bar over the live model steps through the
 * planned stage start and finish dates, says what the schedule plans on the
 * shown day, and plays the dates in turn. It changes no model value. With no
 * dated stage it says how to add dates instead.
 *
 * Fails on the old editor: there was no 4D playback bar.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { DEFAULT_SETTINGS, asRevision, planCommit, withUpgradePolicy, type Command, type ModelState } from '@permitzip/bim-kernel'
import { MutinyThemeProvider, mutinyDarkTheme, mutinyDefaultTheme } from '@permitzip/bim-ui'
import { ConstructionPlaybackBar, firstPlannedDate } from '../src/editor/construction/ConstructionPlaybackBar'

function staged(withStages = true, phased = false): ModelState {
  let head: ModelState = { modelId: 'playback-bar', revision: asRevision(0), elements: {}, connections: [], settings: { ...DEFAULT_SETTINGS, unitSystem: 'metric' } }
  const commit = (command: Command) => {
    const decided = withUpgradePolicy(() => true, () =>
      planCommit(head, [], { idempotencyKey: `bar-${head.revision}`, baseRevision: head.revision, actor: { id: 'editor', name: 'Editor', kind: 'human' }, command }, () => '2027-01-01T00:00:00.000Z'))
    if (!decided.ok) throw new Error(decided.error.message)
    head = decided.model
  }
  commit({ type: 'create_level', levelId: 'L1', name: 'L1', elevationMm: 0 })
  for (const [id, y] of [['w-shell', 0], ['w-enclosure', 3000]] as const) {
    commit({ type: 'create_element', elementId: id, kind: 'wall', levelId: 'L1', placement: { kind: 'line', start: { x: 0, y }, end: { x: 6000, y } } })
  }
  if (!withStages) return head
  commit({ type: 'add_construction_stage', stageId: 'st-shell', name: 'Shell', plannedStart: '2027-03-01', plannedFinish: '2027-04-15' })
  commit({ type: 'add_construction_stage', stageId: 'st-enclosure', name: 'Enclosure', plannedStart: '2027-04-15', plannedFinish: '2027-06-01' })
  commit({ type: 'set_construction_stage', elementIds: ['w-shell'], stageId: 'st-shell' })
  commit({ type: 'set_construction_stage', elementIds: ['w-enclosure'], stageId: 'st-enclosure' })
  if (phased) {
    commit({ type: 'create_phase', phaseId: 'ph-later', name: 'Later building', after: 'phase-new' })
    commit({ type: 'edit_construction_stage', stageId: 'st-shell', phaseId: 'phase-new' })
    commit({ type: 'edit_construction_stage', stageId: 'st-enclosure', phaseId: 'ph-later' })
  }
  return head
}

function Harness({ model, start, onDate, rightInset = 0 }: { model: ModelState; start: string; onDate?: (d: string) => void; rightInset?: number }) {
  const [date, setDate] = useState(start)
  const [follow, setFollow] = useState(false)
  return <ConstructionPlaybackBar rightInset={rightInset} followPhase={follow} onFollowPhase={setFollow} model={model} date={date} onDate={(d) => { setDate(d); onDate?.(d) }} onClose={() => {}} />
}

const status = () => screen.getByTestId('construction-playback-status').textContent

test.each(['light', 'dark'] as const)('steps through planned stage dates in %s and changes nothing', (colorScheme) => {
  const model = staged()
  const before = JSON.stringify(model)
  const start = firstPlannedDate(model)
  expect(start).toBe('2027-03-01')
  render(<MutinyThemeProvider colorScheme={colorScheme}><Harness model={model} start={start!} /></MutinyThemeProvider>)
  const region = screen.getByRole('region', { name: '4D playback' })
  const themed = region.closest<HTMLElement>('[data-mutiny-root]')
  expect(themed?.style.getPropertyValue('--mutiny-surface')).toBe((colorScheme === 'dark' ? mutinyDarkTheme : mutinyDefaultTheme).colors.surface)

  expect(status()).toContain('0 due')
  expect(status()).toContain('1 in progress')
  expect(status()).toContain('1 not started')
  expect(status()).toContain('1 element pending')
  expect((screen.getByTestId('construction-playback-previous') as HTMLButtonElement).disabled).toBe(true)

  fireEvent.click(screen.getByTestId('construction-playback-next'))
  expect((screen.getByLabelText('Planned as of') as HTMLInputElement).value).toBe('2027-04-15')
  expect(status()).toContain('1 due')
  expect(status()).toContain('0 elements pending')

  fireEvent.click(screen.getByTestId('construction-playback-next'))
  expect(status()).toContain('2 due')
  expect((screen.getByTestId('construction-playback-next') as HTMLButtonElement).disabled).toBe(true)
  expect(region.textContent).toContain('Planned dates only, not site progress')
  expect(JSON.stringify(model)).toBe(before)
})

test('Play dates steps through each planned date, then stops', () => {
  jest.useFakeTimers()
  try {
    const seen: string[] = []
    render(<Harness model={staged()} start="2027-01-01" onDate={(d) => seen.push(d)} />)
    expect(status()).toContain('2 not started')
    fireEvent.click(screen.getByTestId('construction-playback-play'))
    for (let i = 0; i < 4; i++) act(() => { jest.advanceTimersByTime(1200) })
    expect(seen).toEqual(['2027-03-01', '2027-04-15', '2027-06-01'])
    expect(screen.getByTestId('construction-playback-play').textContent).toBe('Play dates')
  } finally {
    jest.useRealTimers()
  }
})

test('a model with no dated stage says how to add dates', () => {
  const model = staged(false)
  expect(firstPlannedDate(model)).toBeNull()
  render(<Harness model={model} start="2027-01-01" />)
  expect(screen.getByRole('region', { name: '4D playback' }).textContent).toContain('No construction stage has a planned start and finish yet')
  expect(screen.queryByTestId('construction-playback-status')).toBeNull()
})

test('names the phase the model is drawn at when stages are linked to phases', () => {
  render(<Harness model={staged(true, true)} start="2027-03-01" />)
  const toggle = screen.getByTestId('construction-playback-follow')
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByTestId('construction-playback-phase').textContent).toContain('Keeping view phase')
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByTestId('construction-playback-phase').textContent).toContain('Drawn at phase New construction')
  fireEvent.click(screen.getByTestId('construction-playback-next'))
  expect(screen.getByTestId('construction-playback-phase').textContent).toContain('Drawn at phase Later building')
  expect(screen.getByRole('region', { name: '4D playback' }).textContent).toContain('Other visibility filters still apply')
})

test('without phase links the bar names no phase', () => {
  render(<Harness model={staged()} start="2027-03-01" />)
  expect(screen.queryByTestId('construction-playback-phase')).toBeNull()
  expect(screen.getByRole('region', { name: '4D playback' }).textContent).toContain('Other visibility filters still apply')
})

/**
 * Fails on the old bar: it was centered on the whole canvas, so an open
 * Properties rail covered Close. jsdom has no layout, so this checks the space
 * the bar is given; whether Close can be clicked needs a browser.
 */
test('the bar stops short of the Properties rail and follows its width', () => {
  const model = staged()
  const space = () => screen.getByRole('region', { name: '4D playback' }).parentElement!.style.right
  const { rerender } = render(<Harness model={model} start="2027-03-01" rightInset={288} />)
  expect(space()).toBe('300px')
  rerender(<Harness model={model} start="2027-03-01" rightInset={0} />)
  expect(space()).toBe('12px')
})

test('parent updates during playback do not postpone the next date or keep a stale callback', () => {
  jest.useFakeTimers()
  try {
    const model = staged()
    const first = jest.fn()
    const latest = jest.fn()
    const { rerender } = render(<Harness model={model} start="2027-03-01" onDate={first} />)
    fireEvent.click(screen.getByTestId('construction-playback-play'))
    act(() => { jest.advanceTimersByTime(800) })
    rerender(<Harness model={model} start="2027-03-01" rightInset={288} onDate={latest} />)
    act(() => { jest.advanceTimersByTime(400) })
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledWith('2027-04-15')
  } finally {
    jest.useRealTimers()
  }
})
