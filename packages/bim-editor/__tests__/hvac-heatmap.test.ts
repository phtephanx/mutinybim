// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Tests for #354 configurable 3D HVAC thermal, load-density, pressurization,
 * duct-velocity, and duct-critical-path color overlays (`hvac-heatmap.ts`).
 */
import { installFirstPartyAddOns } from '@permitzip/bim-first-party'
import { createShowcaseDemoModel } from '@permitzip/bim-first-party/seed'
import {
  asElementId,
  elementsOfKind,
  executeCommand,
  withUpgradePolicy,
  type Command,
  type ModelState,
} from '@permitzip/bim-kernel'
import { convert } from '@permitzip/bim-units'
import { showcaseCooling } from './fixtures/showcase-cooling'
import { systemPressure } from '@permitzip/bim-pack-mechanical'
import {
  buildHvacHeatmap,
  HVAC_HEATMAP_MODES,
} from '../src/editor/ventilation/hvac-heatmap'

function runCmd(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(
    () => true,
    () => executeCommand(model, cmd, { actor: { id: 'test', name: 'Test', kind: 'human' } }),
  )
  if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.message}`)
  return res.model
}

describe('3D HVAC space & duct scalar heatmap builder (#354)', () => {
  let showcase: ModelState

  beforeAll(() => {
    installFirstPartyAddOns()
    showcase = createShowcaseDemoModel('showcase-hvac-heatmap-354')
  })

  it('exports all 6 modes and returns null overlay when mode is off', () => {
    expect(HVAC_HEATMAP_MODES).toEqual([
      'off',
      'cooling_density',
      'heating_density',
      'pressurization',
      'duct_velocity',
      'duct_critical_path',
    ])

    const res = buildHvacHeatmap(showcase, 'off')
    expect(res.overlay).toBeNull()
    expect(res.legend).toBeNull()
    expect(res.stats).toEqual({})
    expect(res.summary).toBe('3D HVAC overlay off.')
  })

  it('builds cooling_density overlay across Showcase spaces with realistic Btu/h·ft² range and L1 filtering', () => {
    const all = buildHvacHeatmap(showcase, 'cooling_density')
    expect(all.overlay).not.toBeNull()
    expect(all.overlay!.palette).toBe('thermal')
    expect(all.overlay!.cells.length).toBeGreaterThan(20)
    expect(all.legend).not.toBeNull()
    expect(all.legend!.unit).toBe('Btu/h·ft²')
    expect(all.summary).toMatch(/tons/i)
    expect(all.summary).toMatch(/Btu\/h/i)

    // Realistic commercial cooling load intensities (10..60 Btu/h·ft²), but for one full conference room.
    // 201 Conference by hand, 5.486 m × 6.401 m = 35.1 m² (378 ft²), 18.9 people at the use's 50 per 1,000 ft²:
    //   people 18.9 × (73 + 59) W = 2,495; sun 1,250; lights and plug 15.1 W/m² = 530; envelope and glass 466;
    //   infiltration 381: 5,122 W in the room, 46.2 Btu/h·ft².
    //   Ventilation rounds up to 19 people. Outdoor air 19 × 5 + 378 × 0.06 = 117.68 cfm (118 displayed):
    //   499 W sensible + 1,449 W latent adds 17.6 Btu/h·ft² for 63.8 combined. Equipment is unspecified.
    const rooms = showcaseCooling(showcase)
    const sum = rooms.reduce((total, room) => total + room.btuh, 0)
    const values = rooms.map(({ density }) => Math.round(density * 100) / 100)
    expect(new Set(all.overlay!.cells.map((cell) => cell.value))).toEqual(new Set(values))
    expect(all.overlay!.cells.every((cell) => !cell.fail)).toBe(true)
    for (const room of rooms) {
      expect(room.density).toBeGreaterThanOrEqual(10)
      if (room.id !== 'sp-201') expect(room.density).toBeLessThanOrEqual(60)
    }
    expect(all.stats.peakSpace).toBe('201 CONFERENCE')
    expect(Number(all.stats.peakBtuhPerFt2)).toBeCloseTo(63.8, 1)
    expect(all.stats.totalBtuh).toBe(Math.round(sum))
    expect(Number(all.stats.totalTons)).toBeCloseTo(sum / 12_000, 2)
    // The density counts the outdoor air, so the key and the summary say so.
    expect(all.legend!.note).toContain('Room + outdoor air')
    expect(all.summary).toContain('room peaks add to')
    expect(all.summary).toContain('Room + outdoor air')
    expect(Number(all.stats.spaceCount)).toBe(7)
    expect(Number(all.stats.nonConvexSpaces)).toBeGreaterThanOrEqual(1)
    // The seven rooms' own peaks: 810.34 + 2,665.97 + 6,421.87 + 590.15 + 7,069.33 + 623.69 + 3,430.86 = 21,612.21 W.
    expect(Number(all.stats.totalTons)).toBeCloseTo(6.15, 2)
    expect(Number(all.stats.avgBtuhPerFt2)).toBeGreaterThanOrEqual(10)
    expect(Number(all.stats.avgBtuhPerFt2)).toBeLessThanOrEqual(60)
    expect(all.stats.peakBtuhPerFt2).toBe(Math.max(...values))

    // A load typed without a total adds to the room: 1,000 W in 201 is 9.0 Btu/h·ft² more.
    const typed = runCmd(showcase, { type: 'create_load', loads: [{ id: asElementId('lp-av'), anchor: { kind: 'space', id: asElementId('sp-201') }, basis: 'lump', values: { custom: [{ name: 'hvac.cooling_sensible', value: 1000, unit: 'W', add: 'sum' }] } }] })
    const conference = rooms.find((room) => room.id === 'sp-201')
    if (!conference) throw new Error('Missing conference room takeoff')
    const withEquipment = (conference.btuh + convert(1000, 'W', 'Btu/h')) / conference.areaFt2
    expect(Number(buildHvacHeatmap(typed, 'cooling_density').stats.peakBtuhPerFt2)).toBeCloseTo(withEquipment, 2)

    // Level filtering (L1 only)
    const l1 = buildHvacHeatmap(showcase, 'cooling_density', asElementId('L1'))
    expect(l1.overlay).not.toBeNull()
    expect(l1.overlay!.cells.length).toBeGreaterThan(0)
    expect(l1.overlay!.cells.length).toBeLessThan(all.overlay!.cells.length)
    expect(Number(l1.stats.spaceCount)).toBe(4)
    expect(Number(l1.stats.nonConvexSpaces)).toBe(1)
    expect(l1.overlay!.cells.every((c) => c.zMm === 25)).toBe(true)
  })

  it.each(['cooling_density', 'heating_density'] as const)('labels only the rooms shown in %s', (mode) => {
    const point = showcase.elements['lp-thermal-sp-201']
    if (point?.kind !== 'load_point') throw new Error('Missing conference room load')
    // A typed value can still carry old calculated channels.
    const mixed: ModelState = {
      ...showcase,
      elements: { ...showcase.elements, [point.id]: { ...point, basis: 'lump' } },
    }
    const all = buildHvacHeatmap(mixed, mode)
    expect(all.legend?.note).toContain('Verify whether outdoor air is included')
    expect(all.summary).toContain('saved loads add to')
    expect(all.summary).not.toMatch(/room peaks|at the coil/i)
    expect(buildHvacHeatmap(mixed, mode, asElementId('L1')).legend?.note).toContain('Room + outdoor air')
  })

  it('builds heating_density overlay across Showcase spaces with realistic Btu/h·ft² range and L1 filtering', () => {
    const all = buildHvacHeatmap(showcase, 'heating_density')
    expect(all.overlay).not.toBeNull()
    expect(all.overlay!.palette).toBe('thermal')
    expect(all.overlay!.cells.length).toBeGreaterThan(20)
    expect(all.legend).not.toBeNull()
    expect(all.legend!.unit).toBe('Btu/h·ft²')
    expect(all.summary).toMatch(/Heating load density/i)
    expect(all.summary).toMatch(/Btu\/h/i)

    for (const cell of all.overlay!.cells) {
      expect(cell.value).toBeGreaterThanOrEqual(10)
      expect(cell.value).toBeLessThanOrEqual(60)
      expect(cell.fail).toBe(false)
    }
    expect(Number(all.stats.spaceCount)).toBe(7)
    expect(Number(all.stats.avgBtuhPerFt2)).toBeGreaterThanOrEqual(10)
    expect(Number(all.stats.peakBtuhPerFt2)).toBeLessThanOrEqual(60)

    const l1 = buildHvacHeatmap(showcase, 'heating_density', asElementId('L1'))
    expect(l1.overlay).not.toBeNull()
    expect(l1.overlay!.cells.length).toBeGreaterThan(0)
    expect(l1.overlay!.cells.length).toBeLessThan(all.overlay!.cells.length)
    expect(Number(l1.stats.spaceCount)).toBe(4)
    expect(l1.overlay!.cells.every((c) => c.zMm === 25)).toBe(true)
  })

  it('builds pressurization overlay with symmetric thermal range, zone balance summary, and target-conflict flagging', () => {
    const all = buildHvacHeatmap(showcase, 'pressurization')
    expect(all.overlay).not.toBeNull()
    expect(all.overlay!.palette).toBe('thermal')
    expect(all.overlay!.cells.length).toBeGreaterThan(20)
    expect(all.overlay!.minValue).toBeLessThan(0)
    expect(all.overlay!.maxValue).toBe(-all.overlay!.minValue)
    expect(all.legend).not.toBeNull()
    expect(all.legend!.unit).toBe('CFM/ft²')
    expect(all.summary).toMatch(/Pressurization balance/i)
    expect(all.summary).toMatch(/zone/i)
    expect(all.summary).toMatch(/Building/i)

    // Showcase has both positive (Reception) and negative (Restrooms / Studio) airflow spaces
    expect(all.overlay!.cells.some((c) => c.value > 0)).toBe(true)
    expect(all.overlay!.cells.some((c) => c.value < 0)).toBe(true)
    expect(Number(all.stats.positiveSpaces)).toBeGreaterThanOrEqual(1)
    expect(Number(all.stats.negativeSpaces)).toBeGreaterThanOrEqual(2)
    expect(Number(all.stats.zoneCount)).toBeGreaterThanOrEqual(2)

    // Level filter restricts to L1 floor elevation
    const l1 = buildHvacHeatmap(showcase, 'pressurization', asElementId('L1'))
    expect(l1.overlay).not.toBeNull()
    expect(l1.overlay!.cells.length).toBeGreaterThan(0)
    expect(l1.overlay!.cells.length).toBeLessThan(all.overlay!.cells.length)
    expect(l1.overlay!.cells.every((c) => c.zMm === 25)).toBe(true)

    // Introduce a zone pressurization target mismatch: make a dedicated negative-target zone positive
    // (RTU-1 outdoor air +400 cfm > EF-1 exhaust -300 cfm on a single restroom zone -> opposes negative target!)
    const conflictModel = runCmd(showcase, {
      type: 'create_zone',
      zoneId: 'zone-conflict-test',
      name: 'Conflict Restroom Zone',
      purpose: 'ventilation',
      spaceIds: ['sp-102'],
      servedBy: 'rtu-1',
    })
    // Also place a supply diffuser inside Restroom 102 exceeding its 150 CFM exhaust so space sign is positive vs negative target
    const sdTypeId = (conflictModel.elements['sd-1'] as { typeId: string }).typeId
    const invertedModel = runCmd(conflictModel, {
      type: 'place_part',
      partId: 'sd-conflict-102',
      typeId: sdTypeId,
      levelId: 'L1',
      position: { x: 2500, y: 7500 },
      offsetMm: 2700,
      mark: 'SD-CONFLICT',
      values: { airflow: 400 },
    })
    const conflictRes = buildHvacHeatmap(invertedModel, 'pressurization', asElementId('L1'))
    expect(conflictRes.overlay).not.toBeNull()
    expect(conflictRes.overlay!.cells.some((c) => c.fail === true)).toBe(true)
    expect(Number(conflictRes.stats.conflictSpaces)).toBeGreaterThanOrEqual(1)
  })

  it('builds duct_velocity overlay with oriented strips along RTU-1 and EF-1 ducts and L1 filtering', () => {
    const all = buildHvacHeatmap(showcase, 'duct_velocity')
    expect(all.overlay).not.toBeNull()
    expect(all.overlay!.palette).toBe('thermal')
    expect(all.overlay!.cells.length).toBeGreaterThan(5)
    expect(all.legend).not.toBeNull()
    expect(all.legend!.unit).toBe('FPM')
    expect(all.summary).toMatch(/Duct velocity/i)
    expect(all.summary).toMatch(/FPM/i)

    // Positive air velocities across RTU-1 and EF-1 ducts
    const positiveCells = all.overlay!.cells.filter((c) => c.value > 0)
    expect(positiveCells.length).toBeGreaterThan(5)
    expect(Number(all.stats.maxVelocityFpm)).toBeGreaterThan(100)
    expect(Number(all.stats.flowingSegmentCount)).toBeGreaterThan(5)

    // Every duct strip has valid oriented geometry and consistent > 1200 FPM fail flag
    for (const c of all.overlay!.cells) {
      expect(c.widthMm).toBeGreaterThan(0)
      expect(c.depthMm).toBeGreaterThanOrEqual(300)
      expect(Number.isFinite(c.rotationDeg ?? 0)).toBe(true)
      expect(c.fail).toBe(c.value > 1200)
    }

    // Both L1 (RTU-1 plenum) and L2 (EF-1 exhaust) duct elevations are represented
    const l2ElevMm = elementsOfKind(showcase.elements, 'level').find((l) => l.id === 'L2')!.elevationMm
    expect(all.overlay!.cells.some((c) => c.zMm < l2ElevMm)).toBe(true)
    expect(all.overlay!.cells.some((c) => c.zMm > l2ElevMm)).toBe(true)

    // Level filter restricts strictly to L1 duct segments
    const l1 = buildHvacHeatmap(showcase, 'duct_velocity', asElementId('L1'))
    expect(l1.overlay).not.toBeNull()
    expect(l1.overlay!.cells.length).toBeGreaterThan(0)
    expect(l1.overlay!.cells.length).toBeLessThan(all.overlay!.cells.length)
  })

  it('builds duct_critical_path overlay flagging RTU-1 and EF-1 critical runs and reporting Required ESP', () => {
    const all = buildHvacHeatmap(showcase, 'duct_critical_path')
    expect(all.overlay).not.toBeNull()
    expect(all.overlay!.palette).toBe('pass_fail')
    expect(all.overlay!.threshold).toBe(50)
    expect(all.legend).not.toBeNull()
    expect(all.legend!.unit).toBe('in. w.g.')
    expect(all.summary).toMatch(/Required ESP \d+\.\d{2} in\. w\.g\./i)

    // Verify both RTU-1 (Supply Air) and EF-1 (Exhaust Air) contribute critical-path segments
    const saReport = systemPressure(showcase, 'sys-sa')
    const eaReport = systemPressure(showcase, 'sys-ea')
    expect(saReport?.calculable).toBe(true)
    expect(eaReport?.calculable).toBe(true)
    const saCritSegs = saReport!.criticalPath.filter(
      (s) => showcase.elements[s.elementId]?.kind === 'run_segment',
    )
    const eaCritSegs = eaReport!.criticalPath.filter(
      (s) => showcase.elements[s.elementId]?.kind === 'run_segment',
    )
    expect(saCritSegs.length).toBeGreaterThan(0)
    expect(eaCritSegs.length).toBeGreaterThan(0)

    const criticalCells = all.overlay!.cells.filter((c) => c.fail === true)
    const nonCriticalCells = all.overlay!.cells.filter((c) => c.fail === false)
    expect(criticalCells.length).toBeGreaterThanOrEqual(saCritSegs.length + eaCritSegs.length)
    expect(criticalCells.every((c) => c.value === 20 && c.fail === true)).toBe(true)
    expect(nonCriticalCells.length).toBeGreaterThan(0)
    expect(nonCriticalCells.every((c) => c.value === 100 && c.fail === false)).toBe(true)
    expect(Number(all.stats.governingEspInWc)).toBeGreaterThan(0)
    expect(String(all.stats.criticalTerminal).length).toBeGreaterThan(0)

    // Level filtering (L1 still flags RTU-1 critical runs and reports ESP)
    const l1 = buildHvacHeatmap(showcase, 'duct_critical_path', asElementId('L1'))
    expect(l1.overlay).not.toBeNull()
    expect(l1.overlay!.cells.length).toBeGreaterThan(0)
    expect(l1.overlay!.cells.length).toBeLessThan(all.overlay!.cells.length)
    expect(l1.overlay!.cells.some((c) => c.fail === true && c.value === 20)).toBe(true)
    expect(l1.summary).toMatch(/ESP/i)
  })
})
