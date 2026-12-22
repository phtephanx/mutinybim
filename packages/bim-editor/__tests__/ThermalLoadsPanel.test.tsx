// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment jsdom
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { BUILTIN_SPACE_USES, SPACE_USE_LIBRARY_ID } from '@permitzip/bim-library'
import { measure } from '@permitzip/bim-units'
import {
  DEFAULT_SETTINGS,
  SITE_ID,
  asElementId,
  asRevision,
  commandSchema,
  executeCommand,
  setBagChannel,
  type BimElement,
  type Command,
  type Level,
  type LoadPointElement,
  type ModelState,
  type Opening,
  type PartInstance,
  type PartTypeElement,
  type SiteDesignCondition,
  type SiteElement,
  type Space,
  type Wall,
  type Zone,
} from '@permitzip/bim-kernel'
import { THERMAL_LOAD_CHANNELS, mechanicalStarterTypes, renderHvacLoadsTable } from '@permitzip/bim-pack-mechanical'
import { savedAirflowBasis, thermalLoadBag } from '@permitzip/bim-pack-thermal'
import {
  ThermalLoadsPanel,
  buildThermalLoadCommands,
  computeThermalPanelSnapshot,
} from '../src/editor/ventilation/ThermalLoadsPanel'

installFirstPartyAddOns()

beforeAll(() => {
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false
  }
  if (!Element.prototype.setPointerCapture) {
    Element.prototype.setPointerCapture = () => {}
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = () => {}
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {}
  }
})

const rec = (id: string) => ({ id: asElementId(id), version: 1, authoredRev: {} })

const LEVEL_1: Level = {
  ...rec('lvl-1'),
  kind: 'level',
  name: 'Level 1',
  elevationMm: 0,
  partition: { level: '*', zone: '*', discipline: 'architecture' },
}

const RICHMOND_CONDITIONS: readonly SiteDesignCondition[] = [
  {
    id: 'summer-0.4-rtu',
    label: 'Summer 0.4% Cooling (RTU DB)',
    season: 'summer',
    basis: 'cooling_dry_bulb',
    dryBulbC: 35.0, // 95.0 °F
    wetBulbC: 24.4, // 75.9 °F
    dailyRangeC: 11.1,
    month: 7,
    day: 21,
  },
  {
    id: 'summer-0.4-doas',
    label: 'Summer 0.4% Peak Enthalpy (DOAS)',
    season: 'summer',
    basis: 'peak_enthalpy',
    dryBulbC: 31.7, // 89.1 °F
    enthalpyKJPerKg: 82.0, // ~43.0 Btu/lb IP, ~79.2 °F WB
    dailyRangeC: 9.4,
    month: 7,
    day: 21,
  },
  {
    id: 'winter-99.6',
    label: 'Winter 99.6% Heating',
    season: 'winter',
    basis: 'heating_dry_bulb',
    dryBulbC: -10.0, // 14.0 °F
    month: 1,
    day: 21,
  },
]

const RICHMOND_SITE: SiteElement = {
  ...rec(SITE_ID),
  kind: 'site',
  basePoint: { x: 0, y: 0, z: 0 },
  basePointShared: { eastWest: 0, northSouth: 0, elevation: 0 },
  trueNorthDeg: 0,
  surveyPoint: { x: 0, y: 0, z: 0 },
  location: {
    latitudeDeg: 37.5407,
    longitudeDeg: -77.436,
    elevationMm: 50_292, // ~165 ft
    timeZoneOffsetHours: -5,
    label: 'Richmond, VA',
  },
  climate: {
    climateZone: '4A',
    stationId: 'KRIC',
    stationName: 'Richmond Intl AP',
  },
  designConditions: RICHMOND_CONDITIONS,
}

function modelWith(...elements: BimElement[]): ModelState {
  return {
    modelId: 'thermal-panel-test',
    elements: Object.fromEntries(elements.map((el) => [el.id, el])),
    connections: [],
    revision: asRevision(1),
    settings: DEFAULT_SETTINGS,
  }
}

function makeRectangularSpace(
  id: string,
  number: string,
  name: string,
  x0: number,
  y0: number,
  w: number,
  d: number,
  ceilingHeightMm = 3048,
): Space {
  return {
    ...rec(id),
    kind: 'space',
    number,
    name,
    levelId: LEVEL_1.id,
    ceilingHeightMm,
    bounds: {
      kind: 'outline',
      outline: [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + d },
        { x: x0, y: y0 + d },
      ],
    },
    origin: { kind: 'drawn' },
  }
}

function makeLShapedSpace(id: string, number: string, name: string): Space {
  return {
    ...rec(id),
    kind: 'space',
    number,
    name,
    levelId: LEVEL_1.id,
    ceilingHeightMm: 3048,
    bounds: {
      kind: 'outline',
      // L-shape with 1 reflex 270° interior corner at (4000, 3000)
      outline: [
        { x: 0, y: 0 },
        { x: 8000, y: 0 },
        { x: 8000, y: 3000 },
        { x: 4000, y: 3000 },
        { x: 4000, y: 6000 },
        { x: 0, y: 6000 },
      ],
    },
    origin: { kind: 'drawn' },
  }
}

function makePerimeterWalls(prefix: string, x0: number, y0: number, w: number, d: number, height = 3048): Wall[] {
  const part = { level: LEVEL_1.name, zone: 'Z1', discipline: 'architecture' as const }
  return [
    { ...rec(`${prefix}-s`), kind: 'wall', start: { x: x0, y: y0 }, end: { x: x0 + w, y: y0 }, height, thickness: 200, wallType: 'Exterior', partition: part },
    { ...rec(`${prefix}-e`), kind: 'wall', start: { x: x0 + w, y: y0 }, end: { x: x0 + w, y: y0 + d }, height, thickness: 200, wallType: 'Exterior', partition: part },
    { ...rec(`${prefix}-n`), kind: 'wall', start: { x: x0 + w, y: y0 + d }, end: { x: x0, y: y0 + d }, height, thickness: 200, wallType: 'Exterior', partition: part },
    { ...rec(`${prefix}-w`), kind: 'wall', start: { x: x0, y: y0 + d }, end: { x: x0, y: y0 }, height, thickness: 200, wallType: 'Exterior', partition: part },
  ]
}

describe('room supply airflow', () => {
  const room = () => makeRectangularSpace('sp-101', '101', 'OPEN OFFICE', 0, 0, 6096, 6096)

  it("comes from the room's own load, with the outdoor air's load left on the coil", () => {
    const loads = computeThermalPanelSnapshot(modelWith(LEVEL_1, RICHMOND_SITE, { ...room(), occupants: 10 }), 'summer-0.4-rtu').spaces[0]!.preview
    // Dividing the whole coil load, outdoor air included, gives too much air.
    expect(loads.supplyCfm).toBeLessThan((0.95 * loads.coolingSensibleBtuh) / (1.048 * 19.98))
    const basis = loads.airflowBasis!
    expect(basis.governedBy).toBe('cooling')
    // Coil sensible holds the outdoor air; the room's own load is less, and it alone sets the airflow.
    const roomBtuh = basis.roomCoolingSensibleW / 0.29307107
    expect(roomBtuh).toBeLessThan(loads.coolingSensibleBtuh - 500)
    // Dry air at 75 °F, 50 % RH and 165 ft is 1.164 kg/m³: 1.164 × 1006 J/(kg·K) is 1.048 Btu/h per cfm and °F, over 19.98 °F.
    expect(loads.supplyCfm).toBeCloseTo(roomBtuh / (1.048 * 19.98), -1)
  })

  it('is saved with how it was sized, and EnergyPlus loads are saved under their own name', () => {
    const model = modelWith(LEVEL_1, RICHMOND_SITE, room())
    const snapshot = computeThermalPanelSnapshot(model, 'summer-0.4-rtu')
    const [command] = buildThermalLoadCommands(model, snapshot)
    if (command?.type !== 'create_load') throw new Error('expected create_load')
    expect(command.loads[0]!.source).toEqual({ kind: 'calc', ref: 'thermal-loads:summer-0.4-rtu' })
    expect(savedAirflowBasis(command.loads[0]!)?.coolingSupplyDeltaTC).toBeCloseTo(11.1, 6)

    const row = snapshot.spaces[0]!
    const { airflowBasis: _, ...solved } = row.preview
    const [native] = buildThermalLoadCommands(model, { ...snapshot, spaces: [{ ...row, preview: { ...solved, engine: 'energyplus_native' } }] })
    if (native?.type !== 'create_load') throw new Error('expected create_load')
    expect(native.loads[0]!.source).toEqual({ kind: 'calc', ref: 'thermal:energyplus_native:summer-0.4-rtu' })
  })

  it('replaces the loads and airflow another tool saved for the room, so every reader sees the new ones', () => {
    const native = thermalLoadBag({ coolingSensibleW: 9000, coolingLatentW: 1000, coolingTotalW: 10_000, heatingTotalW: 8000, supplyAirflowM3PerS: 0.9 })
    const saved: LoadPointElement = {
      ...rec('lp-native'), kind: 'load_point', connectionType: '', anchor: { kind: 'space', id: asElementId('sp-101') },
      basis: 'calc', source: { kind: 'calc', ref: 'thermal:energyplus_native:abc' }, values: native,
    }
    const model = modelWith(LEVEL_1, RICHMOND_SITE, room(), saved)
    const snapshot = computeThermalPanelSnapshot(model, 'summer-0.4-rtu')
    const [edit] = buildThermalLoadCommands(model, snapshot)
    if (!edit) throw new Error('expected an edit')
    const result = executeCommand(model, edit)
    if (!result.ok) throw new Error(result.error.message)
    const preview = snapshot.spaces[0]!.preview
    const reread = computeThermalPanelSnapshot(result.model, 'summer-0.4-rtu').spaces[0]!.persisted
    expect(reread).toMatchObject({ coolingTotalBtuh: preview.coolingTotalBtuh, heatingTotalBtuh: preview.heatingTotalBtuh, supplyCfm: preview.supplyCfm })
    const printed = renderHvacLoadsTable(result.model, { kind: 'model' }).text
    expect(printed).toContain(` | ${new Intl.NumberFormat('en-US').format(preview.supplyCfm)} | `)
  })

  it('shows an old saved airflow as out of date until the loads are saved again', () => {
    const old: LoadPointElement = {
      ...rec('lp-old'),
      kind: 'load_point',
      anchor: { kind: 'space', id: asElementId('sp-101') },
      connectionType: '',
      basis: 'calc',
      source: { kind: 'calc', ref: 'thermal-loads:summer-0.4-rtu' },
      values: setBagChannel({ cfm: 650 }, THERMAL_LOAD_CHANNELS.coolingTotal, measure('thermal_power', 4000, 'W')),
    }
    const model = modelWith(LEVEL_1, RICHMOND_SITE, room(), old)
    const snapshot = computeThermalPanelSnapshot(model, 'summer-0.4-rtu')
    expect(snapshot.spaces[0]!.persistedAirflowOutOfDate).toBe(true)
    render(<ThermalLoadsPanel model={model} canEdit={true} onClose={jest.fn()} />)
    expect(screen.getByTestId('thermal-airflow-out-of-date').textContent).toContain('1 of 1 room airflow is out of date')

    const [edit] = buildThermalLoadCommands(model, snapshot)
    if (edit?.type !== 'edit_load_point') throw new Error('expected edit_load_point')
    const saved: LoadPointElement = { ...old, values: edit.values!, source: edit.source! }
    expect(computeThermalPanelSnapshot(modelWith(LEVEL_1, RICHMOND_SITE, room(), saved), 'summer-0.4-rtu').spaces[0]!.persistedAirflowOutOfDate).toBe(false)
  })
})

describe('computeThermalPanelSnapshot', () => {
  it('derives Richmond site psychrometrics and switches cleanly between RTU DB and DOAS Peak Enthalpy', () => {
    const space = makeRectangularSpace('sp-101', '101', 'OPEN OFFICE', 0, 0, 6096, 6096)
    const model = modelWith(LEVEL_1, RICHMOND_SITE, space, ...makePerimeterWalls('w1', 0, 0, 6096, 6096))

    const rtuSnap = computeThermalPanelSnapshot(model, 'summer-0.4-rtu')
    const doasSnap = computeThermalPanelSnapshot(model, 'summer-0.4-doas')

    expect(rtuSnap.site.label).toBe('Richmond, VA · 4A')
    expect(rtuSnap.site.barometricPressureKPa).toBeCloseTo(100.72, 1)
    expect(rtuSnap.site.selectedPsychrometrics).not.toBeNull()
    expect(doasSnap.site.selectedPsychrometrics).not.toBeNull()

    // RTU DB has higher dry-bulb; DOAS Peak Enthalpy has higher wet-bulb & enthalpy.
    expect(rtuSnap.site.selectedPsychrometrics!.dryBulbF).toBeGreaterThan(doasSnap.site.selectedPsychrometrics!.dryBulbF)
    expect(doasSnap.site.selectedPsychrometrics!.wetBulbF).toBeGreaterThan(rtuSnap.site.selectedPsychrometrics!.wetBulbF)
    expect(doasSnap.site.selectedPsychrometrics!.enthalpyBtuPerLb).toBeGreaterThan(
      rtuSnap.site.selectedPsychrometrics!.enthalpyBtuPerLb,
    )
    // Higher outdoor enthalpy yields higher outdoor latent cooling load.
    expect(doasSnap.previewTotals.coolingLatentBtuh).toBeGreaterThan(rtuSnap.previewTotals.coolingLatentBtuh)
    expect(rtuSnap.envelope.ready).toBe(true)
  })

  it('detects non-convex L-shaped spaces, legacy text U-values, and opening geometry issues', () => {
    const lSpace = makeLShapedSpace('sp-104', '104', 'DESIGN STUDIO')
    const southWall: Wall = {
      ...rec('wall-s'),
      kind: 'wall',
      start: { x: 0, y: 0 },
      end: { x: 8000, y: 0 },
      height: 3048,
      thickness: 200,
      wallType: 'Exterior',
      partition: { level: LEVEL_1.name, zone: 'Z1', discipline: 'architecture' },
    }
    const legacyWindow: Opening = {
      ...rec('win-1'),
      kind: 'opening',
      openingType: 'window',
      mark: 'W-1',
      hostId: southWall.id,
      offset: 1000,
      width: 2400,
      height: 1500,
      position: { x: 2200, y: 0 },
      values: { u_value: 'U-0.35' },
    }
    const model = modelWith(LEVEL_1, RICHMOND_SITE, lSpace, southWall, legacyWindow)
    const snap = computeThermalPanelSnapshot(model)

    expect(snap.envelope.ready).toBe(false)
    expect(snap.envelope.nonConvexSpaces).toHaveLength(1)
    expect(snap.envelope.nonConvexSpaces[0]?.spaceId).toBe('sp-104')
    expect(snap.envelope.nonConvexSpaces[0]?.reflexCount).toBe(1)
    expect(snap.envelope.nonConvexSpaces[0]?.maxReflexAngleDeg).toBeCloseTo(270, 0)
    expect(snap.envelope.legacyThermalValues.some((f) => f.elementId === 'win-1')).toBe(true)
  })

  it('handles an empty model cleanly without NaN or throwing', () => {
    const empty = modelWith(LEVEL_1)
    const snap = computeThermalPanelSnapshot(empty)

    expect(snap.site.hasLocation).toBe(false)
    expect(snap.site.hasDesignConditions).toBe(false)
    expect(snap.envelope.spaceCount).toBe(0)
    expect(snap.envelope.wwrPct).toBe(0)
    expect(snap.spaces).toHaveLength(0)
    expect(snap.previewTotals.coolingTotalBtuh).toBe(0)
    expect(snap.previewTotals.ft2PerTon).toBeNull()
    expect(snap.coilCheck).toBeNull()
  })

  it('emits valid kernel load commands via buildThermalLoadCommands', () => {
    const space = makeRectangularSpace('sp-101', '101', 'OFFICE', 0, 0, 6096, 6096)
    const model = modelWith(LEVEL_1, RICHMOND_SITE, space, ...makePerimeterWalls('w1', 0, 0, 6096, 6096))
    const snap = computeThermalPanelSnapshot(model)
    const commands = buildThermalLoadCommands(model, snap)

    expect(commands).toHaveLength(1)
    expect(commands[0]?.type).toBe('create_load')
    expect(() => commandSchema.parse(commands[0])).not.toThrow()
  })
})

describe('ThermalLoadsPanel UI', () => {
  it('renders site location and live-updates psychrometric enthalpy and WB when switching RTU DB to DOAS Peak Enthalpy', async () => {
    const space = makeRectangularSpace('sp-101', '101', 'OFFICE', 0, 0, 6096, 6096)
    const model = modelWith(LEVEL_1, RICHMOND_SITE, space, ...makePerimeterWalls('w1', 0, 0, 6096, 6096))

    render(<ThermalLoadsPanel model={model} canEdit={true} onClose={jest.fn()} />)

    expect(screen.getByTestId('thermal-site-label')).toHaveTextContent('Richmond, VA · 4A')
    expect(screen.getByTestId('thermal-envelope-ready-badge')).toHaveTextContent('Envelope ready')

    const initialH = screen.getByTestId('thermal-psychro-h').textContent
    const initialWb = screen.getByTestId('thermal-psychro-wb').textContent
    expect(initialH).toMatch(/Btu\/lb/)
    expect(initialWb).toMatch(/°F/)

    // Switch design-day dropdown from RTU DB to DOAS Peak Enthalpy
    fireEvent.click(screen.getByTestId('thermal-condition-select'))
    const doasOption = await screen.findByText('Summer 0.4% Peak Enthalpy (DOAS)')
    fireEvent.click(doasOption)

    await waitFor(() => {
      expect(screen.getByTestId('thermal-psychro-h').textContent).not.toBe(initialH)
      expect(screen.getByTestId('thermal-psychro-wb').textContent).not.toBe(initialWb)
    })
    expect(screen.getByTestId('thermal-condition-basis')).toHaveTextContent('DOAS Peak Enthalpy')
  })

  it('surfaces non-convex L-shaped space badge and fires onSelectElement when clicked', () => {
    const lSpace = makeLShapedSpace('sp-104', '104', 'DESIGN STUDIO')
    const model = modelWith(LEVEL_1, RICHMOND_SITE, lSpace)
    const onSelectElement = jest.fn()

    render(
      <ThermalLoadsPanel
        model={model}
        canEdit={true}
        onSelectElement={onSelectElement}
        onClose={jest.fn()}
      />,
    )

    const findingBtn = screen.getByTestId('thermal-finding-nonconvex-sp-104')
    expect(findingBtn).toHaveTextContent('104 DESIGN STUDIO')
    expect(findingBtn).toHaveTextContent('1 reflex corner (270°)')
    expect(findingBtn).toHaveTextContent('Non-convex')

    fireEvent.click(findingBtn)
    expect(onSelectElement).toHaveBeenCalledWith('sp-104')
  })

  it('displays existing persisted load_point totals and exercises Run Design-Day Loads + Apply to Model', async () => {
    const space = makeRectangularSpace('sp-101', '101', 'CONFERENCE', 0, 0, 6096, 6096)
    let persistedBag = setBagChannel(undefined, THERMAL_LOAD_CHANNELS.coolingSensible, measure('thermal_power', 14_400, 'Btu/h'))
    persistedBag = setBagChannel(persistedBag, THERMAL_LOAD_CHANNELS.coolingLatent, measure('thermal_power', 3_600, 'Btu/h'))
    persistedBag = setBagChannel(persistedBag, THERMAL_LOAD_CHANNELS.coolingTotal, measure('thermal_power', 18_000, 'Btu/h'))
    persistedBag = setBagChannel(persistedBag, THERMAL_LOAD_CHANNELS.heatingTotal, measure('thermal_power', 12_000, 'Btu/h'))
    persistedBag = { ...persistedBag, cfm: 650 }

    const existingLp: LoadPointElement = {
      ...rec('lp:thermal:sp-101'),
      kind: 'load_point',
      anchor: { kind: 'space', id: space.id },
      connectionType: '',
      service: 'heat_gain',
      basis: 'calc',
      values: persistedBag,
      source: { kind: 'calc', ref: 'thermal-loads:summer-0.4-rtu' },
    }

    const model = modelWith(LEVEL_1, RICHMOND_SITE, space, ...makePerimeterWalls('w1', 0, 0, 6096, 6096), existingLp)
    const onCommand = jest.fn<void, [Command, string]>()
    const onRunSolver = jest.fn<Promise<void>, [ModelState]>(() => Promise.resolve())

    render(
      <ThermalLoadsPanel
        model={model}
        canEdit={true}
        onCommand={onCommand}
        onRunSolver={onRunSolver}
        onClose={jest.fn()}
      />,
    )

    // Persisted load_point totals appear immediately on open (18,000 Btu/h = 1.50 tons)
    expect(screen.getByTestId('thermal-total-cooling')).toHaveTextContent('18,000 Btu/h')
    expect(screen.getByTestId('thermal-total-tons')).toHaveTextContent('1.50 tons')
    expect(screen.getByTestId('thermal-total-heating')).toHaveTextContent('12,000 Btu/h')

    // Apply button is disabled until Run Design-Day Loads produces a fresh preview
    const applyBtn = screen.getByTestId('thermal-apply-loads-btn')
    expect(applyBtn).toBeDisabled()

    // Click Run Design-Day Loads (exercises optional external solver hook + switches to preview)
    fireEvent.click(screen.getByTestId('thermal-run-loads-btn'))

    await waitFor(() => {
      expect(onRunSolver).toHaveBeenCalledWith(model)
      expect(screen.getByTestId('thermal-loads-mode-badge')).toHaveTextContent('Preview')
      expect(screen.getByTestId('thermal-coil-check')).toBeInTheDocument()
      expect(applyBtn).toBeEnabled()
    })

    // Click Apply to Model -> dispatches edit_load_point updating existing calc load point
    fireEvent.click(applyBtn)

    await waitFor(() => {
      expect(onCommand).toHaveBeenCalledTimes(1)
    })
    const [dispatchedCmd] = onCommand.mock.calls[0]!
    expect(dispatchedCmd.type).toBe('edit_load_point')
    expect(() => commandSchema.parse(dispatchedCmd)).not.toThrow()
    expect(screen.getByTestId('thermal-action-status')).toHaveTextContent('Applied design-day loads to 1 space.')
  })

  it('keeps failed calculations preview-only and clears a successful run when the source changes', async () => {
    const space = makeRectangularSpace('sp-101', '101', 'CONFERENCE', 0, 0, 6096, 6096)
    const model = modelWith(LEVEL_1, RICHMOND_SITE, space, ...makePerimeterWalls('w1', 0, 0, 6096, 6096))
    const onCommand = jest.fn()
    const panel = (source: ModelState) => <ThermalLoadsPanel model={source} canEdit onCommand={onCommand} onClose={jest.fn()} />
    const previous = globalThis.fetch
    const solver = jest.fn()
    globalThis.fetch = solver as typeof fetch
    try {
      const { rerender } = render(panel(model))
      const run = screen.getByTestId('thermal-run-loads-btn')
      const apply = screen.getByTestId('thermal-apply-loads-btn')
      for (const response of [
        { ok: false, status: 502 },
        { ok: true, json: async () => ({ ok: false, mode: 'ashrae_design_day_reference', result: { status: 'failed', spaces: [] } }) },
        { ok: true, json: async () => ({}) },
        null,
      ]) {
        if (response) solver.mockResolvedValueOnce(response)
        else solver.mockRejectedValueOnce(new Error('Disconnected'))
        fireEvent.click(run)
        await waitFor(() => expect(run).toBeEnabled())
        expect(screen.getByTestId('thermal-run-error')).toHaveTextContent('Local ASHRAE preview only')
        expect(screen.getByTestId('thermal-total-cooling')).toHaveTextContent('Btu/h')
        expect(screen.queryByTestId('thermal-action-status')).toBeNull()
        expect(apply).toBeDisabled()
        fireEvent.click(apply)
        expect(onCommand).not.toHaveBeenCalled()
      }
      solver.mockResolvedValueOnce({ ok: true, json: async () => ({
        ok: true, mode: 'http_worker', result: { status: 'succeeded', spaces: [{
          spaceId: 'sp-101', loadBasis: 'coil_with_ventilation', coolingSensibleW: 20_000, coolingLatentW: 8_000,
          coolingTotalW: 28_000, heatingTotalW: 5_000, supplyAirflowM3PerS: 0.5, outdoorAirM3PerS: 0.05,
        }] },
      }) })
      fireEvent.click(run)
      await waitFor(() => expect(apply).toBeEnabled())
      expect(screen.queryByTestId('thermal-run-error')).toBeNull()
      expect(screen.getByTestId('thermal-total-cooling')).toHaveTextContent('95,540 Btu/h')
      rerender(panel({ ...model, revision: asRevision(2) }))
      expect(apply).toBeDisabled()
      expect(screen.queryByTestId('thermal-action-status')).toBeNull()
      expect(screen.queryByTestId('thermal-total-cooling')).toBeNull()
    } finally {
      globalThis.fetch = previous
    }
  })

  it('keeps the design-day preview for a room-only solver result and adopts a coil-side one', async () => {
    const space = makeRectangularSpace('sp-101', '101', 'CONFERENCE', 0, 0, 6096, 6096)
    const model = modelWith(LEVEL_1, RICHMOND_SITE, space, ...makePerimeterWalls('w1', 0, 0, 6096, 6096))
    const solved = (row: Record<string, unknown>) => ({
      ok: true,
      json: async () => ({
        mode: 'http_worker',
        engineVersion: '26.1.0',
        result: { durationMs: 12, spaces: [{ spaceId: 'sp-101', coolingSensibleW: 20_000, heatingTotalW: 5_000, supplyAirflowM3PerS: 0.5, ...row }] },
      }),
    })
    const fetchMock = jest.fn()
    const realFetch = globalThis.fetch
    globalThis.fetch = fetchMock as unknown as typeof fetch
    try {
      render(<ThermalLoadsPanel model={model} canEdit={true} onCommand={jest.fn()} onClose={jest.fn()} />)

      // EnergyPlus returned sizing tables only: the room's sensible load, the latent load unknown.
      fetchMock.mockResolvedValueOnce(solved({ coolingLatentW: null, coolingTotalW: null, loadBasis: 'zone' }))
      fireEvent.click(screen.getByTestId('thermal-run-loads-btn'))
      await waitFor(() => {
        expect(screen.getByTestId('thermal-action-status')).toHaveTextContent(
          '1 space lacked complete coil loads or outdoor air data.',
        )
      })
      const previewTotal = screen.getByTestId('thermal-total-cooling').textContent
      expect(previewTotal).toMatch(/Btu\/h/)
      expect(previewTotal).not.toMatch(/NaN/)
      // 20,000 W sensible alone would be 68,243 Btu/h: the room-only number is not shown as the total.
      expect(previewTotal).not.toContain('68,243')

      expect(screen.getByTestId('thermal-apply-loads-btn')).toBeDisabled()

      // The same room solved as a coil load with outdoor air: 20,000 + 8,000 W.
      fetchMock.mockResolvedValueOnce(solved({ coolingLatentW: 8_000, coolingTotalW: 28_000, outdoorAirM3PerS: 0.05, loadBasis: 'coil_with_ventilation' }))
      fireEvent.click(screen.getByTestId('thermal-run-loads-btn'))
      await waitFor(() => {
        expect(screen.getByTestId('thermal-total-cooling')).toHaveTextContent('95,540 Btu/h')
      })
      expect(screen.getByTestId('thermal-totals-card')).toHaveTextContent('individual space peaks')
      expect(screen.getByTestId('thermal-apply-loads-btn')).toBeEnabled()

      // A later incomplete result must not retain the previous solved load.
      fetchMock.mockResolvedValueOnce(solved({ coolingLatentW: 8_000, coolingTotalW: 28_000, outdoorAirM3PerS: null, loadBasis: 'coil_with_ventilation' }))
      fireEvent.click(screen.getByTestId('thermal-run-loads-btn'))
      await waitFor(() => expect(screen.getByTestId('thermal-action-status')).toHaveTextContent('lacked complete coil loads or outdoor air data'))
      expect(screen.getByTestId('thermal-total-cooling').textContent).toBe(previewTotal)
      expect(screen.getByTestId('thermal-apply-loads-btn')).toBeDisabled()
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it('renders Multi-Zone ASHRAE 62.1 Ev, critical zone, and Vot when ventilation zones served by a unit exist', () => {
    const diningUse = BUILTIN_SPACE_USES.find((u) => u.id === 'restaurant_dining')!
    const kitchenUse = BUILTIN_SPACE_USES.find((u) => u.id === 'kitchen_cooking')!
    const spA: Space = {
      ...makeRectangularSpace('sp-a', '101', 'Dining', 0, 0, 12_192, 7_620), // 40 x 25 = 1,000 ft²
      use: { libraryId: SPACE_USE_LIBRARY_ID, useId: diningUse.id, name: diningUse.name },
      occupants: 70,
    }
    const spB: Space = {
      ...makeRectangularSpace('sp-b', '102', 'Kitchen', 15_240, 0, 7_620, 6_096), // 25 x 20 = 500 ft²
      use: { libraryId: SPACE_USE_LIBRARY_ID, useId: kitchenUse.id, name: kitchenUse.name },
      occupants: 10,
    }
    const rtuStarter = mechanicalStarterTypes('1.0.0').find((d) => d.id === 'builtin:rtu-5-ton@2')!
    const rtuTypeEl: PartTypeElement = {
      ...rec('type-rtu'),
      kind: 'part_type',
      definition: rtuStarter.definition,
    }
    const rtuPart: PartInstance = {
      ...rec('rtu-1'),
      kind: 'part',
      typeId: rtuTypeEl.id,
      mark: 'RTU-1',
      levelId: LEVEL_1.id,
      position: { x: 0, y: 0 },
      offsetMm: 3200,
      rotationDeg: 0,
      values: { outdoor_cfm: 1100 },
    }
    const zone1: Zone = {
      ...rec('z-1'),
      kind: 'zone',
      name: 'Zone 1 Dining',
      purpose: 'ventilation',
      spaceIds: [spA.id],
      servedBy: rtuPart.id,
      values: { supply_cfm: 1200 },
    }
    const zone2: Zone = {
      ...rec('z-2'),
      kind: 'zone',
      name: 'Zone 2 Kitchen',
      purpose: 'ventilation',
      spaceIds: [spB.id],
      servedBy: rtuPart.id,
      values: { supply_cfm: 800 },
    }

    const model = modelWith(LEVEL_1, RICHMOND_SITE, spA, spB, rtuTypeEl, rtuPart, zone1, zone2)
    const onSelectElement = jest.fn()

    render(
      <ThermalLoadsPanel
        model={model}
        canEdit={true}
        onSelectElement={onSelectElement}
        onClose={jest.fn()}
      />,
    )

    const mzSection = screen.getByTestId('thermal-multizone-section')
    expect(mzSection).toHaveTextContent('RTU-1')
    expect(mzSection).toHaveTextContent('Ev: 0.833')
    expect(mzSection).toHaveTextContent('Zone 1 Dining')
    expect(mzSection).toHaveTextContent('1,009 cfm')
    expect(mzSection).toHaveTextContent('OA meets Vot')

    fireEvent.click(screen.getByText('RTU-1'))
    expect(onSelectElement).toHaveBeenCalledWith('rtu-1')
  })

  it('handles empty model, loading state, Esc key close, and setting default design conditions gracefully', async () => {
    const onClose = jest.fn()
    const onCommand = jest.fn<void, [Command, string]>()

    // Loading state (model === null)
    const { rerender } = render(<ThermalLoadsPanel model={null} canEdit={true} onClose={onClose} />)
    expect(screen.getByTestId('thermal-loads-panel')).toHaveAttribute('aria-busy', 'true')

    // Empty model
    const empty = modelWith(LEVEL_1)
    rerender(<ThermalLoadsPanel model={empty} canEdit={true} onCommand={onCommand} onClose={onClose} />)

    expect(screen.getByTestId('thermal-site-empty-notice')).toBeInTheDocument()
    expect(screen.getByTestId('thermal-loads-empty')).toBeInTheDocument()

    // One-click default design conditions button dispatches valid set_site_location command
    fireEvent.click(screen.getByTestId('thermal-set-default-conditions'))
    await waitFor(() => {
      expect(onCommand).toHaveBeenCalledTimes(1)
    })
    const [siteCmd] = onCommand.mock.calls[0]!
    expect(siteCmd.type).toBe('set_site_location')
    expect(() => commandSchema.parse(siteCmd)).not.toThrow()

    // Esc closes panel
    fireEvent.keyDown(screen.getByTestId('thermal-loads-panel'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
