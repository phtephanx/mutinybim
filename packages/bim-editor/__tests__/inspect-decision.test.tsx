// SPDX-License-Identifier: Apache-2.0
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { cameraPathSchema, DEFAULT_SETTINGS, STORYBOOK_CHANGE_NOTE_KEY, type ModelState, type Revision } from '@permitzip/bim-kernel'
import { LintEngine, type DecisionReview } from '@permitzip/bim-lint'
import { loadAddOns } from '../src/contracts/building-model/add-ons'
import { useCoordinationFrom } from '../src/editor/coordination/use-coordination'
import { InspectDecisionPanel, decisionNote } from '../src/editor/coordination/InspectDecisionPanel'

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

const review: DecisionReview = {
  decision: { sequence: 0, revision: 7, revisionHash: 'sha256:' + 'a'.repeat(64), commandId: 'move-1', actor: 'designer',
    checkId: 'clash-hard', checkVersion: 1, subjectId: 'load-1', obstacleId: 'duct-1', verdict: 'blocked',
    modelId: 'demo', basis: 'clash-hard', findingId: 'clash-hard:duct-1|load-1', message: 'The load overlaps the duct.',
    focus: { kind: 'reconstructed', pointMm: { x: 500, y: 400, z: 1200 } }, inputs: { toleranceMm: 12.7, units: 'mm', serviceOverlapEpsilonMm: 0.01 } },
  path: cameraPathSchema.parse({ id: 'review-1', name: 'Clash review', fps: 30, loop: false, keyframes: [
    { timeSec: 0, eyeMm: { x: 2000, y: 3000, z: 1700 }, targetMm: { x: 500, y: 400, z: 1200 }, fovDeg: 38, easing: 'smoothstep' },
    { timeSec: 1, eyeMm: { x: 2100, y: 2900, z: 1700 }, targetMm: { x: 500, y: 400, z: 1200 }, fovDeg: 38, easing: 'smoothstep', label: 'Reconstructed focus' },
    { timeSec: 2, eyeMm: { x: 500, y: 400, z: 5000 }, targetMm: { x: 500, y: 400, z: 0 }, fovDeg: 45 },
  ] }),
}

describe('InspectDecisionPanel', () => {
  it('samples witness, plan, labels, and playback controls from the shared path', async () => {
    const onPreview = jest.fn()
    render(<InspectDecisionPanel review={review} stale={false} onPreview={onPreview} onBack={() => undefined} blocked={null} />)
    expect(screen.getByRole('region', { name: 'Inspect decision' })).toContainElement(
      screen.getByRole('slider', { name: 'Decision frame' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Witness' }))
    await waitFor(() => expect(onPreview.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ targetMm: { x: 500, y: 400, z: 1200 } })))
    fireEvent.click(screen.getByRole('button', { name: 'Plan view' }))
    await waitFor(() => expect(onPreview.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ targetMm: { x: 500, y: 400, z: 0 } })))
    expect(screen.getByText(/Reconstructed focus/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Mute labels' }))
    expect(screen.queryByText(/Reconstructed focus/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy()
  })
  it('attaches notes to a witness and blocks stale or refused edits', () => {
    const command = decisionNote(review, 'duct-1', 'Raise 650 mm')
    expect(command).toEqual(expect.objectContaining({ type: 'record_determination', key: STORYBOOK_CHANGE_NOTE_KEY, subject: { kind: 'element', id: 'duct-1' }, value: 'Raise 650 mm' }))
    expect(() => decisionNote(review, 'elsewhere', 'note')).toThrow()
    const submit = jest.fn(() => 'revision changed')
    const { rerender } = render(<InspectDecisionPanel review={review} stale={false} onPreview={() => undefined} onBack={() => undefined} submit={submit} blocked={null} />)
    fireEvent.change(screen.getByLabelText('Shared Storybook note for load-1'), { target: { value: 'Check the load path' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ subject: { kind: 'element', id: 'load-1' } }), 'Add clash review note')
    expect(screen.getByRole('alert').textContent).toContain('revision changed')
    rerender(<InspectDecisionPanel review={review} stale onPreview={() => undefined} onBack={() => undefined} submit={submit} blocked={null} />)
    expect(screen.getByText(/model or check changed/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Play' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Save note' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

it('retries a failed local check without a service or a model edit', async () => {
  await loadAddOns()
  const model: ModelState = { modelId: 'local', revision: 1 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  const check = jest.spyOn(LintEngine.prototype, 'check').mockImplementationOnce(() => { throw new Error('transient') })
  const error = jest.spyOn(console, 'error').mockImplementationOnce(() => undefined)
  const { result } = renderHook(() => useCoordinationFrom(undefined, 'project', model.modelId, model))
  await waitFor(() => expect(result.current.state.status).toBe('error'))
  expect(error).toHaveBeenCalledWith('[coordination] the check failed', expect.any(Error))
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.state.status).toBe('ready'))
  expect(check).toHaveBeenCalledTimes(2)
})

it('reveals the active witness only for the lifetime of a current inspection', () => {
  const onWitness = jest.fn()
  const props = { review, onWitness, onPreview: jest.fn(), onBack: jest.fn(), blocked: null }
  const { rerender, unmount } = render(<InspectDecisionPanel {...props} stale={false} />)
  expect(onWitness).toHaveBeenLastCalledWith('load-1')
  fireEvent.click(screen.getByRole('button', { name: 'duct-1' }))
  expect(onWitness).toHaveBeenLastCalledWith('duct-1')
  rerender(<InspectDecisionPanel {...props} stale />)
  expect(onWitness).toHaveBeenLastCalledWith(null)
  rerender(<InspectDecisionPanel {...props} stale={false} />)
  expect(onWitness).toHaveBeenLastCalledWith('duct-1')
  unmount()
  expect(onWitness).toHaveBeenLastCalledWith(null)
})
