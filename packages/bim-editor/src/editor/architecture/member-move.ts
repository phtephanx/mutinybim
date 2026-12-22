import { elementLevel, elementPlacementOf, elementsOfKind, roundVec, type BimElement, type ModelState, type Vec2 } from '@permitzip/bim-kernel'
import { snapBeamEnd, type BeamSnap } from './beam-ends'

/**
 * Plan rules for moving whole structural members (beams, columns, footings):
 * which elements they are, where a dragged one snaps, and what a move leaves
 * behind. A snap is geometric coincidence only: no connection, support or load
 * path is recorded.
 */

type Elements = ModelState['elements']

/** Component categories that are foundations: they copy, box-select and snap with the frame. */
const FOUNDATION_CATEGORIES: ReadonlySet<string> = new Set(['footing', 'pile', 'pedestal'])

export function isStructuralMember(el: BimElement | undefined): el is Extract<BimElement, { kind: 'beam' | 'column' | 'component' }> {
  return el?.kind === 'beam' || el?.kind === 'column' || (el?.kind === 'component' && FOUNDATION_CATEGORIES.has(el.category))
}

/** The plan points of a member that can land on something: a beam's (or raking column's) two ends, else its point. */
export function memberPoints(elements: Elements, el: BimElement): readonly Vec2[] {
  if (!isStructuralMember(el)) return []
  const placement = elementPlacementOf(elements, el)?.placement
  if (placement && (placement.kind === 'line' || placement.kind === 'path')) {
    const end = placement.kind === 'line' ? placement.end : placement.segments.at(-1)?.to
    return end ? [placement.start, end] : [placement.start]
  }
  return el.kind === 'beam' ? [el.start, el.end] : [el.position]
}

/**
 * A plan move of `ids`, adjusted so the grabbed member lands on a column
 * centre, beam end, crossing or grid intersection within `toleranceMm`. The
 * whole selection moves by the one adjusted delta, so it keeps its shape.
 * Unchanged when what was grabbed isn't a member or nothing is near.
 */
export function snapMemberMove(input: { readonly model: ModelState; readonly ids: readonly string[]; readonly grabbedId: string; readonly delta: Vec2; readonly toleranceMm: number }): { readonly delta: Vec2; readonly snap: BeamSnap | null } {
  const { model, ids, grabbedId, delta, toleranceMm } = input
  const free = { delta, snap: null }
  const grabbed = model.elements[grabbedId]
  if (!grabbed || !isStructuralMember(grabbed) || !(toleranceMm > 0)) return free
  const levelId = elementLevel(model.elements, grabbed)?.id
  if (!levelId) return free
  const exclude = new Set(ids)
  let best: { delta: Vec2; snap: BeamSnap; distance: number } | null = null
  for (const point of memberPoints(model.elements, grabbed)) {
    const raw = { x: point.x + delta.x, y: point.y + delta.y }
    const snap = snapBeamEnd({ model, levelId, beamId: grabbedId, raw, toleranceMm, exclude })
    if (snap.kind === 'free') continue
    const distance = Math.hypot(snap.point.x - raw.x, snap.point.y - raw.y)
    if (!best || distance < best.distance) best = { delta: roundVec({ x: snap.point.x - point.x, y: snap.point.y - point.y }), snap, distance }
  }
  return best ?? free
}

/**
 * What met a moved column and isn't moving with it, in words, or null. Beams
 * and unanchored footings carry no stored link to a column, so they stay put;
 * anchored footings follow by themselves (the kernel's anchor rule).
 */
export function leftBehindNotice(model: { readonly elements: Elements }, ids: readonly string[]): string | null {
  const els = model.elements
  const moving = new Set(ids)
  const columns = ids.flatMap((id) => {
    const el = els[id]
    if (el?.kind !== 'column') return []
    const level = elementLevel(els, el)
    return [{ at: el.position, reach: Math.hypot(el.size.x, el.size.y) / 2 + 1, base: level?.elevationMm ?? null }]
  })
  if (columns.length === 0) return null
  const meets = (point: Vec2, column: (typeof columns)[number]) => Math.hypot(point.x - column.at.x, point.y - column.at.y) <= column.reach
  let beams = 0
  for (const beam of elementsOfKind(els, 'beam')) {
    if (moving.has(beam.id)) continue
    const elevation = elementLevel(els, beam)?.elevationMm ?? null
    // A beam on a lower floor than the column's foot can't bear on it.
    if (columns.some((c) => (c.base === null || elevation === null || elevation >= c.base) && (meets(beam.start, c) || meets(beam.end, c)))) beams += 1
  }
  let footings = 0
  for (const part of elementsOfKind(els, 'component')) {
    if (moving.has(part.id) || !isStructuralMember(part) || (part.anchor && part.anchor.kind !== 'free' && !part.anchor.detached)) continue
    if (columns.some((c) => meets(part.position, c))) footings += 1
  }
  const words = [beams && `${beams} ${beams === 1 ? 'beam' : 'beams'}`, footings && `${footings} ${footings === 1 ? 'footing' : 'footings'}`].filter(Boolean).join(' and ')
  return words ? `${words} met the column and stayed where ${beams + footings === 1 ? 'it was' : 'they were'}. Undo, then select them with the column to move them together.` : null
}
