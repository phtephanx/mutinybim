import { CameraPlacement } from '../src/editor/views-sheets/view-camera-memory'

describe('camera placement gate', () => {
  it('a settle while a placement is still running is skipped, so a view does not remember where the camera was before it opened', () => {
    const placing = new CameraPlacement()
    placing.start()
    expect(placing.inFlight).toBe(true)
  })

  it('once the placement is done, settles are remembered again (including manual FOV slider commits)', () => {
    const placing = new CameraPlacement()
    const token = placing.start()
    placing.finish(token)
    expect(placing.inFlight).toBe(false)
  })

  it('a finish from a placement a newer one replaced does not unblock (a quick click from one view to the next, or an overlapping re-run for the same view)', () => {
    const placing = new CameraPlacement()
    const first = placing.start()
    const second = placing.start()
    placing.finish(first)
    // The first placement is still settling its way out; only the current one may clear the flag.
    expect(placing.inFlight).toBe(true)
    placing.finish(second)
    expect(placing.inFlight).toBe(false)
  })

  it('a newer placement finishing before an older one still keeps the gate closed until both finish', () => {
    const placing = new CameraPlacement()
    const first = placing.start()
    const second = placing.start()
    placing.finish(second)
    expect(placing.inFlight).toBe(true)
    placing.finish(first)
    expect(placing.inFlight).toBe(false)
  })

  it('a cancelled saved-view download cannot block remembering the new 3D camera', () => {
    const placing = new CameraPlacement()
    const saved = placing.startView()
    expect(placing.inFlight).toBe(true)
    saved.cancel()
    expect(saved.cancelled).toBe(true)
    const model = placing.startView()
    model.beginMove()
    model.finish()
    expect(placing.inFlight).toBe(false)

    // A late download finishing must not release a different view.
    const next = placing.startView()
    saved.finish()
    expect(placing.inFlight).toBe(true)
    next.finish()
  })

  it('a cancelled move still blocks camera memory until its last viewer call settles', () => {
    const placing = new CameraPlacement()
    const saved = placing.startView()
    saved.beginMove()
    saved.cancel()
    expect(saved.cancelled).toBe(true)
    expect(placing.inFlight).toBe(true)
    saved.finish()
    expect(placing.inFlight).toBe(false)
  })

  it('finishing an unknown token changes nothing', () => {
    const placing = new CameraPlacement()
    placing.start()
    placing.finish(999)
    expect(placing.inFlight).toBe(true)
  })
})

it('fits the first 3D switch from plan once, preserving a saved camera or an earlier orbit', () => {
  const placement = new CameraPlacement()
  const viewer = {}
  expect(placement.openFree3d(viewer, 'model:plan', false)).toBe(true)
  placement.didFitFree3d(viewer)
  expect(placement.openFree3d(viewer, 'model:plan', false)).toBe(false)
  expect(placement.openFree3d({}, 'model:plan', true)).toBe(false)
  expect(placement.openFree3d({}, null, false)).toBe(false)
})

it('retains the first fit after cancellation, even when the same 3D placement restarts', () => {
  const placement = new CameraPlacement()
  const viewer = {}
  expect(placement.openFree3d(viewer, 'model:plan', false)).toBe(true)
  // The person returned to plan before the bounds arrived, then opened 3D again.
  expect(placement.openFree3d(viewer, 'model:plan', false)).toBe(true)
  // Camera preferences resolved with no saved camera while the second fit was pending.
  expect(placement.openFree3d(viewer, 'model:3d', false)).toBe(true)
  placement.didFitFree3d(viewer)
  expect(placement.openFree3d(viewer, 'model:3d', false)).toBe(false)
})

it('does not retry a cancelled fit after a saved 3D camera arrives', () => {
  const placement = new CameraPlacement()
  const viewer = {}
  expect(placement.openFree3d(viewer, 'model:plan', false)).toBe(true)
  expect(placement.openFree3d(viewer, 'model:3d', true)).toBe(false)
  expect(placement.openFree3d(viewer, 'model:plan', false)).toBe(false)
})
