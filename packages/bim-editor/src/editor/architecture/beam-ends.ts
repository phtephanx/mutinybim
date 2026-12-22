import {
  distance, elementLevel, elementPlacementOf, elementsOfKind, lineIntersection, organizationOf, phasesCoexist, roundVec, withMovedLineEnd,
  type BimElement, type Command, type LinePlacement, type ModelState, type Vec2,
} from '@permitzip/bim-kernel'
import { closestOn } from './tools/snap'

/**
 * Plan snapping and drop rules for dragging one end of a straight beam.
 * A snap is geometric coincidence only: it picks a point on the plan and
 * nothing more. No connection, support or load path is recorded.
 */

export type BeamEnd = 'start' | 'end'
export type BeamSnapKind = 'column' | 'beam_end' | 'crossing' | 'grid_crossing' | 'beam_line' | 'free'

export interface BeamSnap {
  readonly point: Vec2
  readonly kind: BeamSnapKind
  readonly label: string
}

type Run = Pick<LinePlacement, 'start' | 'end'>
export interface BeamLine extends Run {
  readonly id: string
  readonly placement: LinePlacement
}

type Elements = ModelState['elements']

function straightBeam(elements: Elements, id: string | undefined): BeamLine | null {
  const el = id ? elements[id] : undefined
  if (el?.kind !== 'beam' || el.placement?.kind !== 'line') return null
  // Flat edits can supersede the saved placement coordinates.
  const view = elementPlacementOf(elements, el)
  if (!view?.levelKnown || view.placement.kind !== 'line') return null
  const { start, end } = view.placement
  return distance(start, end) > 0 ? { id: el.id, start, end, placement: view.placement } : null
}

export function beamLine(elements: Elements, id: string | undefined, levelId: string | null): BeamLine | null {
  const line = straightBeam(elements, id)
  return line?.placement.levelId === levelId ? line : null
}

/** A crossing is eligible only on both finite runs. */
export function crossingOf(a: Run, b: Run): Vec2 | null {
  const x = lineIntersection(a.start, a.end, b.start, b.end)
  return x && distance(closestOn(a, x, true), x) < 1e-6 && distance(closestOn(b, x, true), x) < 1e-6 ? x : null
}

/** Only pair runs that actually reach the cursor. Distant runs can never win a snap. */
function near(run: Run, p: Vec2, r: number): boolean {
  return p.x >= Math.min(run.start.x, run.end.x) - r && p.x <= Math.max(run.start.x, run.end.x) + r &&
    p.y >= Math.min(run.start.y, run.end.y) - r && p.y <= Math.max(run.start.y, run.end.y) + r &&
    distance(closestOn(run, p, true), p) <= r
}

/** Keep the original priority within the screen tolerance. A snap never establishes support. */
export function snapBeamEnd(input: { readonly model: ModelState; readonly levelId: string; readonly beamId: string; readonly raw: Vec2; readonly toleranceMm: number; /** Elements moving with the dragged one: never snap targets. */ readonly exclude?: ReadonlySet<string> }): BeamSnap {
  const { model, levelId, beamId, raw, toleranceMm, exclude } = input
  const els = model.elements
  const source = els[beamId]
  const eligible = (el: BimElement) => !source || phasesCoexist(organizationOf(model), source, el)
  let best: BeamSnap | null = null
  let radius = toleranceMm
  const offer = (point: Vec2, kind: BeamSnapKind, label: string) => {
    const d = distance(raw, point)
    if (d <= radius) {
      best = { point: roundVec(point), kind, label }
      radius = d
    }
  }
  for (const column of elementsOfKind(els, 'column')) {
    if (!exclude?.has(column.id) && distance(column.position, raw) <= radius && elementLevel(els, column)?.id === levelId && eligible(column)) {
      offer(column.position, 'column', 'Column centre')
    }
  }
  if (best) return best
  const beams: Run[] = []
  for (const el of elementsOfKind(els, 'beam')) {
    if (el.id === beamId || exclude?.has(el.id) || !near(el, raw, toleranceMm)) continue
    const line = beamLine(els, el.id, levelId)
    if (!line || !eligible(el)) continue
    beams.push(line)
    offer(line.start, 'beam_end', 'Beam end')
    offer(line.end, 'beam_end', 'Beam end')
  }
  if (best) return best
  const crossings = (runs: readonly Run[], kind: BeamSnapKind, label: string) => {
    for (const [i, a] of runs.entries()) {
      for (let j = 0; j < i; j++) {
        const b = runs[j]
        const point = b && crossingOf(a, b)
        if (point) offer(point, kind, label)
      }
    }
  }
  crossings(beams, 'crossing', 'Where two beams cross')
  if (best) return best
  const grids = elementsOfKind(els, 'grid').filter(grid => near(grid, raw, toleranceMm) && eligible(grid))
  crossings(grids, 'grid_crossing', 'Grid intersection')
  if (best) return best
  for (const line of beams) offer(closestOn(line, raw, true), 'beam_line', 'Along a beam')
  return best ?? { point: roundVec(raw), kind: 'free', label: 'Free' }
}

export function beamEndDropCommand(elements: Elements, beamId: string, end: BeamEnd, to: Vec2): Command | string {
  const line = straightBeam(elements, beamId)
  if (!line) return 'Only a straight beam can have an end dragged.'
  const placement = withMovedLineEnd(line.placement, end, to)
  if (typeof placement === 'string') return placement
  return { type: 'set_element_placement', elementId: beamId, placement }
}
