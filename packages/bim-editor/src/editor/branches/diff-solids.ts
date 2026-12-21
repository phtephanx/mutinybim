import type { BimElement, ModelState } from '@permitzip/bim-kernel'
import { elementSolids, type Solid } from '@permitzip/bim-viewer-3d/light'

export interface DiffSolidsResult {
  readonly before: readonly Solid[]
  readonly after: readonly Solid[]
  readonly geometricCount: number
}

const MAX_DIFF_SOLIDS = 600

function isLive(el: BimElement | null | undefined): el is BimElement {
  return el !== undefined && el !== null && !('deleted' in el && (el as { deleted?: boolean }).deleted === true)
}

export function applyElementOverrides(
  baseModel: ModelState,
  overrides: Readonly<Record<string, BimElement | null | undefined>>,
  ids: readonly string[],
): ModelState {
  const nextElements: Record<string, BimElement> = { ...baseModel.elements }
  for (const id of ids) {
    const ov = overrides[id]
    if (ov === null || ov === undefined) delete nextElements[id]
    else nextElements[id] = ov
  }
  return { ...baseModel, elements: nextElements }
}

function solidsForElement(model: ModelState, id: string): readonly Solid[] {
  const el = model.elements[id]
  if (!isLive(el)) return []
  try {
    return elementSolids(el, undefined, model)
  } catch {
    return []
  }
}

export function buildDiffSolids(
  baseModel: ModelState,
  beforeOverrides: Readonly<Record<string, BimElement | null | undefined>>,
  afterOverrides: Readonly<Record<string, BimElement | null | undefined>>,
  changedIds: readonly string[],
): DiffSolidsResult {
  const beforeModel = applyElementOverrides(baseModel, beforeOverrides, changedIds)
  const afterModel = applyElementOverrides(baseModel, afterOverrides, changedIds)

  return snapshotSolids(beforeModel, afterModel, changedIds)
}

export function snapshotSolids(beforeModel: ModelState, afterModel: ModelState, changedIds: readonly string[]): DiffSolidsResult {
  const before: Solid[] = []
  const after: Solid[] = []
  let geometricCount = 0
  for (const id of changedIds) {
    if (before.length + after.length >= MAX_DIFF_SOLIDS) break
    const bs = solidsForElement(beforeModel, id)
    const as = solidsForElement(afterModel, id)
    if (bs.length === 0 && as.length === 0) continue
    before.push(...bs)
    after.push(...as)
    geometricCount++
  }
  return { before, after, geometricCount }
}
