import { lineJoinsOf, partModelReady, type ModelState } from '@permitzip/bim-kernel'
import { elementSolids, type Solid } from '@permitzip/bim-viewer-3d/light'
import { liveRecord, redlineContextRows, redlineTargetRows, restoreRedlineRows, type RedlineHistory } from './redline-review'

export interface RedlineSolids {
  readonly before: readonly Solid[]
  readonly after: readonly Solid[]
  readonly targetCount: number
}

const MAX_EDGE_INPUT = 250_000

function exact(a?: ArrayLike<number>, b?: ArrayLike<number>): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function sameGeometry(a: readonly Solid[], b: readonly Solid[]): boolean {
  return a.length === b.length && a.every((s, i) => {
    const t = b[i]
    return t !== undefined && s.shape === t.shape && s.yaw === t.yaw && s.pitch === t.pitch && s.vertical === t.vertical
      && exact(s.center, t.center) && exact(s.size, t.size) && exact(s.mesh?.positions, t.mesh?.positions) && exact(s.mesh?.indices, t.mesh?.indices)
  })
}

function geometry(model: ModelState, id: string): readonly Solid[] | null {
  const row = liveRecord(model.elements[id])
  if (!row) return []
  if (row.kind === 'part' && row.planned === undefined) {
    const type = liveRecord(model.elements[row.typeId])
    // The viewer's loading box for a modeled part isn't historical evidence.
    if (type?.kind !== 'part_type' || (type.definition.model && !partModelReady(type.definition))) return null
  }
  return elementSolids(row, undefined, model)
}

/**
 * Project only the named targets, but prove both sides using the geometry's actual saved context.
 * In particular, a target-only rewind may fake a joint with an unnamed moved neighbour, or the live
 * geometry may no longer fit an element that was unchanged since apply (an opening moved, for example).
 */
export function projectRedlineSolids(model: ModelState, sheetId: string, ids: readonly string[], history: RedlineHistory): RedlineSolids | null {
  const targets = redlineTargetRows(model, sheetId, ids, history)
  if (!targets?.size) return null
  const earlierRows = redlineContextRows(model, history.changed, history.before, targets)
  const appliedRows = redlineContextRows(model, history.changed, history.after)
  if (!earlierRows || !appliedRows) return null

  // Carry indexes across the handful of changed records. In a live 3D view the wall join index is
  // already warm, but a newly loaded/deleted wall need not have warmed it yet.
  const [first] = targets.keys()
  if (first) lineJoinsOf(model.elements, first)
  const prior = restoreRedlineRows(model, targets)
  const earlier = earlierRows.size === targets.size ? prior : restoreRedlineRows(model, earlierRows)
  const applied = appliedRows.size === 0 ? model : restoreRedlineRows(model, appliedRows)

  const before: Solid[] = []
  const after: Solid[] = []
  let targetCount = 0
  let edgeInput = 0
  for (const id of targets.keys()) {
    const a = geometry(prior, id)
    const b = geometry(model, id)
    if (!a || !b) return null
    if (earlier !== prior) {
      const actual = geometry(earlier, id)
      if (!actual || !sameGeometry(a, actual)) return null
    }
    if (applied !== model) {
      const actual = geometry(applied, id)
      if (!actual || !sameGeometry(b, actual)) return null
    }
    if (sameGeometry(a, b)) continue
    for (const solid of [...a, ...b]) edgeInput += solid.mesh?.indices.length ?? 144
    if (edgeInput > MAX_EDGE_INPUT) return null
    before.push(...a)
    after.push(...b)
    targetCount++
  }
  return targetCount > 0 ? { before, after, targetCount } : null
}
