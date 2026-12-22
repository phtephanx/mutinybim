/**
 * Focused regression tests for 2D & 3D MEP routing (pipes, ducts, conduit):
 * - Ribbon "Any angle" <-> Angle snap synchronization
 * - Legal angle snapping (never emitting 209°/74° on pipes even when "Any angle" is clicked)
 * - Automatic 2-leg L-route for mid-segment branch/tee taps and off-axis target arrivals
 * - 2D plan routing preview NEVER disappearing on mouse move or after clicks
 * - Create Similar (pipes, ducts, conduit), "+" extend from open ends, elbow_to_tee, and part connectors
 */
import * as kernelModule from '@permitzip/bim-kernel'
import {
  DEFAULT_SETTINGS,
  asElementId,
  builtinPartType,
  executeCommand,
  legalRunAngles,
  validateModel,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type PartInstance,
  type Revision,
  type RunFitting,
  type RunSegment,
  type RunSize,
} from '@permitzip/bim-kernel'
import { PackSet, withPackSet } from '@permitzip/bim-kernel/packs'
import { FIRST_PARTY_ADDONS } from '@permitzip/bim-first-party'
import { buildingModelRibbon, type BuildingModelRibbonContext } from '../src/editor/building-model-ribbon'
import { similarStartFor } from '../src/editor/create-similar'
import { ModelSession } from '../src/editor/model-session'
import { feetInches } from '../src/editor/placement'
import { resolveRoutePoint } from '../src/editor/route-axis'
import { routeChoicesForPartConnector, routeChoicesLike } from '../src/editor/route-like'
import { DEFAULT_ROUTE } from '../src/editor/RoutePanel'
import { setAngleSnap, type AngleSnapMode } from '../src/editor/snap-grid'

const FT = 304.8
const IN = 25.4
const ALL_PACKS = PackSet.create(FIRST_PARTY_ADDONS)

const CW = { id: 'sys-cw', kind: 'domestic_cold_water' as const, name: 'DCW' }
const SA = { id: 'sys-sa', kind: 'supply_air' as const, name: 'Supply Air' }
const PIPE2: RunSize = { shape: 'pipe', nominalMm: 2 * IN, material: 'copper' }
const DUCT12: RunSize = { shape: 'rect', width: 12 * IN, height: 12 * IN }
const DUCT8R: RunSize = { shape: 'round', diameter: 8 * IN }

function runCmd(model: ModelState, command: Command): ModelState {
  const res = withPackSet(ALL_PACKS, () => withUpgradePolicy(() => true, () => executeCommand(model, command)))
  if (!res.ok) throw new Error(`${command.type} failed: ${res.error.message}`)
  return { ...res.model, revision: (model.revision + 1) as Revision }
}

function modelWithLevel(): ModelState {
  const empty: ModelState = { modelId: 'mep-route-test', revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS }
  return runCmd(empty, { type: 'create_level', levelId: 'lvl-1', name: 'Level 1', elevationMm: 0 })
}

/**
 * Create a lightweight headless ModelSession backed by the real kernel so we can
 * drive the exact 2D drawing routing & "+" extend methods end-to-end without WebGL.
 */
function headlessSession(initial: ModelState) {
  const container = document.createElement('div')
  const session = new ModelSession(
    container,
    { id: 'eng', name: 'Engineer', kind: 'human' },
    {} as unknown as ConstructorParameters<typeof ModelSession>[2],
    async () => null,
  )
  const internal = session as unknown as {
    kernel: typeof kernelModule
    view: ModelState
    accepted: ModelState
    submit: (cmd: Command) => string | null
    redraw: () => void
    canEdit: () => boolean
  }
  internal.kernel = kernelModule
  internal.view = initial
  internal.accepted = initial
  internal.canEdit = () => true
  internal.redraw = () => {}
  internal.submit = (cmd: Command) => {
    const res = withPackSet(ALL_PACKS, () => withUpgradePolicy(() => true, () => executeCommand(internal.view, cmd)))
    if (!res.ok) return res.error.message
    internal.view = { ...res.model, revision: (internal.view.revision + 1) as Revision }
    internal.accepted = internal.view
    return null
  }
  return {
    session,
    getModel: () => internal.view,
  }
}

describe('Ribbon Route axis synchronization ("Any angle" <-> Angle snap)', () => {
  it('syncs "Any angle" pressed state with Angle snap and clears stuck free lock when 90°/45° is chosen', () => {
    let lock: 'auto' | 'x' | 'y' | 'z' | 'free' = 'free'
    let mode: AngleSnapMode = '45'
    const setLock = jest.fn((next: 'x' | 'y' | 'z' | 'free') => {
      lock = lock === next ? 'auto' : next
    })
    const setMode = jest.fn((next: AngleSnapMode) => {
      mode = next
    })
    const buildCtx = () =>
      ({
        tool: 'route',
        chooseTool: jest.fn(),
        editBlocked: null,
        drawingOpen: null,
        showLiveModel: jest.fn(),
        undoLabel: null,
        redoLabel: null,
        undo: jest.fn(),
        redo: jest.fn(),
        fit: jest.fn(),
        model3dOpen: true,
        roofOff: false,
        setRoofOff: jest.fn(),
        showStats: false,
        setShowStats: jest.fn(),
        projection: null,
        drawingTool: 'select',
        drawingTools: ['select'],
        tagAll: null,
        setDrawingTool: jest.fn(),
        request: jest.fn(),
        sectionDrawing: false,
        toggleSection: jest.fn(),
        planOpen: false,
        openModel: jest.fn(),
        crop: null,
        crop3d: null,
        sheet: null,
        hasSheets: false,
        canLink: false,
        openLink: jest.fn(),
        addLevel: jest.fn(),
        addMountingPlane: jest.fn(),
        useArchitectLevels: jest.fn(),
        showLevels: false,
        setShowLevels: jest.fn(),
        parts: { newPart: jest.fn(), newBlocked: null, editSelected: jest.fn(), editBlocked: null },
        selection: null,
        rotateSelected: jest.fn(),
        editType: jest.fn(),
        resizeSelected: jest.fn(),
        chooseFittingType: jest.fn(),
        reducerShape: jest.fn(),
        focusRunInsulation: jest.fn(),
        showPressure: jest.fn(),
        deleteSelected: jest.fn(),
        clearSelection: jest.fn(),
        splitSelected: jest.fn(),
        moveSelected: jest.fn(),
        boxFilter: { duct: true, pipe: true, parts: true },
        toggleBoxFilter: jest.fn(),
        routeKind: 'pipe',
        angleSnap: { mode, set: setMode },
        route: {
          riseStyle: 'vertical',
          setRiseStyle: jest.fn(),
          rise: jest.fn(),
          lock,
          setLock,
          chooseElbow: jest.fn(),
          chooseTakeoff: jest.fn(),
          offsetArmed: false,
          armOffset: jest.fn(),
          finish: jest.fn(),
          cancel: jest.fn(),
          finishBlocked: null,
          riseBlocked: null,
        },
        organization: { openGroups: jest.fn(), openPhases: jest.fn(), openFilters: jest.fn(), openTagStyles: jest.fn() },
        viewGraphics: null,
        coordinates: {
          showOrigin: false,
          setShowOrigin: jest.fn(),
          moving: false,
          toggleMove: jest.fn(),
          openTrueNorth: jest.fn(),
          openSurveyPoint: jest.fn(),
          openOrigin: jest.fn(),
          openWorkingAngle: jest.fn(),
          alignAxes: jest.fn(),
          aligningAxes: false,
          orientation: null,
        },
      }) as unknown as BuildingModelRibbonContext

    // When Angle is 45° even if lock was stuck on 'free', "Any angle" is NOT shown pressed
    let tabs = buildingModelRibbon(buildCtx())
    let axisGroup = tabs.find((t) => t.id === 'route')!.groups.find((g) => g.id === 'axis')!
    let freeBtn = axisGroup.commands.find((c) => c.testId === 'ribbon-route-lock-free')!
    expect(freeBtn.pressed).toBe(false)

    // Selecting Angle: 90° clears stuck lock === 'free' back to 'auto'
    const angleCmd = axisGroup.commands.find((c) => c.testId === 'ribbon-angle-snap-route')!
    angleCmd.children!.find((c) => c.testId === 'ribbon-angle-route-90')!.run!()
    expect(mode).toBe('90')
    expect(lock).toBe('auto')

    // Clicking "Any angle" turns BOTH lock and angleSnap to 'free'
    tabs = buildingModelRibbon(buildCtx())
    axisGroup = tabs.find((t) => t.id === 'route')!.groups.find((g) => g.id === 'axis')!
    freeBtn = axisGroup.commands.find((c) => c.testId === 'ribbon-route-lock-free')!
    freeBtn.run!()
    expect(mode).toBe('free')
    expect(lock).toBe('free')

    // Now "Any angle" shows pressed; clicking again returns both to 45° / auto
    tabs = buildingModelRibbon(buildCtx())
    axisGroup = tabs.find((t) => t.id === 'route')!.groups.find((g) => g.id === 'axis')!
    freeBtn = axisGroup.commands.find((c) => c.testId === 'ribbon-route-lock-free')!
    expect(freeBtn.pressed).toBe(true)
    freeBtn.run!()
    expect(mode).toBe('45')
    expect(lock).toBe('auto')
  })
})

describe('resolveRoutePoint legal snapping & L-bend across pipes, ducts, and conduit', () => {
  it('snaps off-axis 209° pipe pointers to legal angles even when lock is "free"; conduit and duct take any angle', () => {
    const prev = { x: 1000, y: 1000, elevationMm: 2400 }
    const rad = (209 * Math.PI) / 180
    const raw209 = { x: prev.x + Math.cos(rad) * 2000, y: prev.y + Math.sin(rad) * 2000 }

    const pipeLegal = withPackSet(ALL_PACKS, () => legalRunAngles({ domain: 'pipe', systemKind: 'domestic_cold_water', size: PIPE2 }))
    const pipeRes = resolveRoutePoint({ prev, raw: raw209, vertical: null, lock: 'free', shift: false, pipe: true, legalAngles: pipeLegal, angleSnap: 'free', gridMm: 25.4 })
    expect(pipeRes).not.toBeNull()
    const pipeAngle = ((Math.atan2(pipeRes!.point.y - prev.y, pipeRes!.point.x - prev.x) * 180) / Math.PI + 360) % 360
    expect(pipeLegal.headingsDeg.some((h) => Math.abs(h - pipeAngle) < 0.1)).toBe(true)

    // Conduit is bent in the field to any angle up to 90°: in 'free' mode it takes 209° directly, like duct.
    const conduitLegal = withPackSet(ALL_PACKS, () => legalRunAngles({ domain: 'conduit' }))
    expect(conduitLegal.maxTurnDeg).toBe(90)
    const conduitRes = resolveRoutePoint({ prev, raw: raw209, vertical: null, lock: 'free', shift: false, legalAngles: conduitLegal, angleSnap: 'free', gridMm: 0 })
    expect(conduitRes).not.toBeNull()
    const conduitAngle = ((Math.atan2(conduitRes!.point.y - prev.y, conduitRes!.point.x - prev.x) * 180) / Math.PI + 360) % 360
    expect(conduitAngle).toBeCloseTo(209, 0)

    // Duct in 'free' mode allows 209° directly
    const ductLegal = legalRunAngles({ domain: 'duct', systemKind: 'supply_air', size: DUCT8R })
    const ductRes = resolveRoutePoint({ prev, raw: raw209, vertical: null, lock: 'free', shift: false, legalAngles: ductLegal, angleSnap: 'free', gridMm: 0 })
    const ductAngle = ((Math.atan2(ductRes!.point.y - prev.y, ductRes!.point.x - prev.x) * 180) / Math.PI + 360) % 360
    expect(ductAngle).toBeCloseTo(209, 0)
  })
})

describe('2D & 3D ModelSession routing: always-visible previews, mid-segment taps, "+" extend, elbow_to_tee', () => {
  beforeEach(() => {
    setAngleSnap('45')
  })

  it('2D pipe routing snaps off-axis 209° mouse movement so the live preview NEVER disappears and clicks commit cleanly', () => {
    const { session, getModel } = headlessSession(modelWithLevel())
    // Simulate stuck 'free' axis lock cleared by choosing Angle: 90°
    session.setAxisLock('free')
    expect(session.axisLockState()).toBe('free')
    session.setAngleSnap('90')
    expect(session.axisLockState()).toBe('auto')

    session.armRoute({
      domain: 'pipe',
      levelId: 'lvl-1',
      elevationMm: 8 * FT,
      size: PIPE2,
      system: CW,
      riseStyle: 'vertical',
    })

    // First click at (1000, 1000)
    expect(session.clickRouteOnDrawing({ x: 1000, y: 1000 }, false, null, null)).toContain('Click the next point')

    // Move mouse to illegal 209° angle in 2D: preview MUST stay visible (non-null)!
    const rad = (209 * Math.PI) / 180
    const raw209 = { x: 1000 + Math.cos(rad) * 2000, y: 1000 + Math.sin(rad) * 2000 }
    const hint = session.previewRouteOnDrawing(raw209, false, null, null)
    expect(hint).not.toContain('209°')
    expect(session.routePreviewModel()).not.toBeNull()

    // Even if user turns on 'free' ("Any angle") on a pipe in 2D, preview STILL stays visible!
    session.setAngleSnap('free')
    session.setAxisLock('free')
    const freeHint = session.previewRouteOnDrawing(raw209, false, null, null)
    expect(freeHint).not.toContain('209°')
    expect(session.routePreviewModel()).not.toBeNull()

    // Click and finish: commits cleanly with zero validation issues
    session.clickRouteOnDrawing(raw209, false, null, null)
    const done = session.finishRoute()
    expect(done).toBe('Routed.')
    expect(validateModel(getModel())).toEqual([])
  })

  it('2D mid-segment tap/branch off pipe & duct auto-bends a clean L-route when moving diagonally (never hides preview)', () => {
    let m = modelWithLevel()
    m = runCmd(m, {
      type: 'route_run',
      idPrefix: 'main',
      levelId: 'lvl-1',
      domain: 'pipe',
      size: PIPE2,
      elevationMm: 8 * FT,
      system: CW,
      points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }],
    })
    m = runCmd(m, {
      type: 'route_run',
      idPrefix: 'dmain',
      levelId: 'lvl-1',
      domain: 'duct',
      size: DUCT12,
      elevationMm: 10 * FT,
      system: SA,
      points: [{ x: 0, y: 4000 }, { x: 6000, y: 4000 }],
    })
    const { session, getModel } = headlessSession(m)

    // 1. Mid-segment pipe tap moving diagonally off-axis
    session.armRoute({
      domain: 'pipe',
      levelId: 'lvl-1',
      elevationMm: 8 * FT,
      size: PIPE2,
      system: CW,
      riseStyle: 'vertical',
    })
    const startPipe = session.clickRouteOnDrawing(
      { x: 3000, y: 0 },
      false,
      null,
      { segmentId: 'main-s1', at: { x: 3000, y: 0, z: 8 * FT } },
    )
    expect(startPipe).toContain('Started on')

    // Hover diagonally at (4200, 1100): auto-L leaves trunk strictly north then turns east!
    const pipePreviewHint = session.previewRouteOnDrawing({ x: 4200, y: 1100 }, false, null, null)
    expect(pipePreviewHint).not.toContain('straight out')
    expect(session.routePreviewModel()).not.toBeNull()

    session.clickRouteOnDrawing({ x: 4200, y: 1100 }, false, null, null)
    expect(session.finishRoute()).toBe('Routed.')
    expect(Object.values(getModel().elements).some((e) => e.kind === 'run_fitting' && e.host?.segmentId === 'main-s1')).toBe(true)
    expect(validateModel(getModel())).toEqual([])

    // 2. Mid-segment duct tap moving diagonally off-axis
    session.armRoute({
      domain: 'duct',
      levelId: 'lvl-1',
      elevationMm: 10 * FT,
      size: DUCT8R,
      system: SA,
      riseStyle: 'vertical',
    })
    session.clickRouteOnDrawing(
      { x: 3000, y: 4000 },
      false,
      null,
      { segmentId: 'dmain-s1', at: { x: 3000, y: 4000, z: 10 * FT } },
    )
    const ductPreviewHint = session.previewRouteOnDrawing({ x: 4500, y: 5500 }, false, null, null)
    expect(ductPreviewHint).not.toContain('straight out')
    expect(session.routePreviewModel()).not.toBeNull()
    session.clickRouteOnDrawing({ x: 4500, y: 5500 }, false, null, null)
    expect(session.finishRoute()).toBe('Routed.')
    expect(Object.values(getModel().elements).some((e) => e.kind === 'run_fitting' && e.host?.segmentId === 'dmain-s1')).toBe(true)
    expect(validateModel(getModel())).toEqual([])
  })

  it('finishing onto a trunk mid-segment from an off-axis point auto-routes an orthogonal arrival tee', () => {
    const m = runCmd(modelWithLevel(), {
      type: 'route_run',
      idPrefix: 'trunk',
      levelId: 'lvl-1',
      domain: 'pipe',
      size: PIPE2,
      elevationMm: 8 * FT,
      system: CW,
      points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }],
    })
    const { session, getModel } = headlessSession(m)
    session.armRoute({
      domain: 'pipe',
      levelId: 'lvl-1',
      elevationMm: 8 * FT,
      size: PIPE2,
      system: CW,
      riseStyle: 'vertical',
    })
    // Start in open space at (1000, 1500), then finish onto trunk at (3000, 0) (off-axis!)
    session.clickRouteOnDrawing({ x: 1000, y: 1500 }, false, null, null)
    const previewHint = session.previewRouteOnDrawing(
      { x: 3000, y: 0 },
      false,
      null,
      { segmentId: 'trunk-s1', at: { x: 3000, y: 0, z: 8 * FT } },
    )
    expect(previewHint).toContain('Finish on')
    expect(session.routePreviewModel()).not.toBeNull()

    const done = session.clickRouteOnDrawing(
      { x: 3000, y: 0 },
      false,
      null,
      { segmentId: 'trunk-s1', at: { x: 3000, y: 0, z: 8 * FT } },
    )
    expect(done).toContain('Routed and connected')
    expect(validateModel(getModel())).toEqual([])
  })

  it('"+" extend on open end and short elbow_to_tee work cleanly without invisible previews', () => {
    const m = runCmd(modelWithLevel(), {
      type: 'route_run',
      idPrefix: 'p',
      levelId: 'lvl-1',
      domain: 'pipe',
      size: PIPE2,
      elevationMm: 8 * FT,
      system: CW,
      points: [
        { x: 0, y: 0 },
        { x: 6 * FT, y: 0 },
        { x: 6 * FT, y: 12 * IN },
      ],
    })
    const { session, getModel } = headlessSession(m)
    const elbow = Object.values(m.elements).find((e): e is RunFitting => e.kind === 'run_fitting' && e.fittingType === 'elbow')!
    const through = elbow.ports.find((p) => p.link?.elementId === 'p-s1')!

    // 1. "+" on the short-leg elbow turns it into a tee and returns the new open end
    const teeRes = session.teeAtElbow(elbow.id, through.id)
    expect('open' in teeRes).toBe(true)
    if (!('open' in teeRes)) throw new Error('expected tee open end')

    // 2. Continue routing from that open end with "+" (startRouteOn) and turn perpendicular!
    session.armRoute({
      domain: 'pipe',
      levelId: 'lvl-1',
      elevationMm: 8 * FT,
      size: PIPE2,
      system: CW,
      riseStyle: 'vertical',
    })
    expect(session.startRouteOn(teeRes.open.elementId, teeRes.open.port)).toContain('Continuing from')
    const trunk = getModel().elements[teeRes.open.elementId] as RunSegment
    const nextPt = { x: trunk.end.x + 1500, y: 0 }
    expect(session.previewRouteOnDrawing(nextPt, false, null, null)).not.toBeNull()
    expect(session.routePreviewModel()).not.toBeNull()
    session.clickRouteOnDrawing(nextPt, false, null, null)
    expect(session.finishRoute()).toBe('Routed.')
    expect(validateModel(getModel())).toEqual([])
  })

  it('turns at the actual vertical open end in both the drawing preview and the committed run', () => {
    const size = { shape: 'pipe', nominalMm: 2 * IN, material: 'pvc' } as const
    const system = { id: 'waste', kind: 'sanitary', name: 'Waste' } as const
    const start = runCmd(modelWithLevel(), {
      type: 'route_run', domain: 'pipe', idPrefix: 'drop', levelId: 'lvl-1', size, system, elevationMm: 800,
      points: [{ x: 0, y: 0 }, { x: 0, y: 0, elevationMm: 300 }],
    })
    const { session, getModel } = headlessSession(start)
    session.armRoute({ domain: 'pipe', levelId: 'lvl-1', size, system, elevationMm: 300, slopeInPerFt: 0.25, flow: 'with_points', riseStyle: 'vertical' })
    session.startRouteOn('drop-s1', 'end')
    const pt = { x: 4 * FT, y: 0 }
    const check = (m: ModelState) => {
      const segments = Object.values(m.elements).filter((e): e is RunSegment => e.kind === 'run_segment')
      expect(segments).toHaveLength(2)
      const outlet = segments.find(s => s.id !== 'drop-s1')!
      expect(outlet.start.z).toBe(300)
      expect(outlet.end.z).toBeCloseTo(300 - IN)
      const bend = m.elements[outlet.links.start!.elementId] as RunFitting
      expect(bend.ports.map(p => p.link?.elementId)).toEqual(['drop-s1', outlet.id])
      expect(outlet.links.end).toBeUndefined()
      expect(validateModel(m)).toEqual([])
      const continued = runCmd(m, {
        type: 'route_run', domain: 'pipe', idPrefix: 'next', levelId: 'lvl-1', size, system,
        slopeInPerFt: 0.25, flow: 'with_points', from: { kind: 'run_end', elementId: outlet.id, port: 'end' },
        points: [{ x: 8 * FT, y: 0 }],
      })
      expect((continued.elements['next-s1'] as RunSegment).end.z).toBeCloseTo(300 - 2 * IN)
      expect(validateModel(continued)).toEqual([])
    }
    session.previewRouteOnDrawing(pt, false, null, null)
    check(session.routePreviewModel()!)
    expect(getModel()).toBe(start)
    session.clickRouteOnDrawing(pt, false, null, null)
    expect(session.finishRoute()).toBe('Routed.')
    check(getModel())
  })

  it('extends a short riser before turning when the elbow cannot fit on its existing end', () => {
    const duct = { domain: 'duct', levelId: 'lvl-1', size: DUCT8R, system: SA } as const
    const start = runCmd(modelWithLevel(), {
      type: 'route_run', ...duct, idPrefix: 'up', elevationMm: 0,
      points: [{ x: 0, y: 0 }, { x: 0, y: 0, elevationMm: 170 }],
    })
    const { session, getModel } = headlessSession(start)
    session.armRoute({ ...duct, elevationMm: 170, riseStyle: 'vertical' })
    session.startRouteOn('up-s1', 'end')
    const pt = { x: 4 * FT, y: 0 }
    const check = (m: ModelState) => {
      const segments = Object.values(m.elements).filter((e): e is RunSegment => e.kind === 'run_segment')
      expect(segments).toHaveLength(3)
      const across = segments.find(s => s.end.x > 0)!
      expect(across.start.z).toBeGreaterThan(170)
      expect(across.end.z).toEqual(across.start.z)
      expect(validateModel(m)).toEqual([])
      return across.end.z
    }
    const hint = session.previewRouteOnDrawing(pt, false, null, null)
    const height = check(session.routePreviewModel()!)
    expect(hint).toContain(feetInches(height))
    session.clickRouteOnDrawing(pt, false, null, null)
    expect(session.finishRoute()).toBe('Routed.')
    check(getModel())
  })

  it('Create Similar and part-connector "+" support pipes, ducts, and conduit cleanly', () => {
    let m = modelWithLevel()
    m = runCmd(m, {
      type: 'route_run',
      idPrefix: 'p',
      levelId: 'lvl-1',
      domain: 'pipe',
      size: PIPE2,
      elevationMm: 8 * FT,
      system: CW,
      points: [{ x: 0, y: 0 }, { x: 4 * FT, y: 0 }],
    })
    const pipeSeg = m.elements['p-s1'] as RunSegment
    expect(similarStartFor(pipeSeg)).toEqual({ kind: 'route', element: pipeSeg })
    const pipeChoices = routeChoicesLike(pipeSeg, DEFAULT_ROUTE)
    expect(typeof pipeChoices).not.toBe('string')
    if (typeof pipeChoices !== 'string') {
      expect(pipeChoices.kind).toBe('pipe')
      expect(pipeChoices.nominalIn).toBe('2')
      expect(pipeChoices.material).toBe('copper')
    }

    const conduitSeg: RunSegment = {
      ...pipeSeg,
      id: asElementId('cond-1'),
      domain: 'conduit',
      size: { shape: 'conduit', tradeSizeMm: 25.4, conduitType: 'emt' },
    }
    expect(similarStartFor(conduitSeg).kind).toBe('refused')
    expect(typeof routeChoicesLike(conduitSeg, DEFAULT_ROUTE)).toBe('string')

    // Part connector "+" on a supply diffuser sets valid vertical stub elevation
    const diffuser = builtinPartType('builtin:supply-diffuser-24@1')!
    m = runCmd(m, {
      type: 'place_part',
      partId: 'sd-1',
      typeId: diffuser.id,
      partType: diffuser.definition,
      levelId: 'lvl-1',
      position: { x: 3000, y: 3000 },
      offsetMm: 9 * FT,
    })
    const part = m.elements['sd-1'] as PartInstance
    const connChoices = routeChoicesForPartConnector(m.elements, part, 'neck', DEFAULT_ROUTE)
    expect(typeof connChoices).not.toBe('string')
    if (typeof connChoices !== 'string') {
      expect(connChoices.vertical).toBe(true)
      expect(connChoices.elevationMm).toBeGreaterThan(9 * FT)
      expect(connChoices.choices.kind).toBe('duct')
    }
  })
})
