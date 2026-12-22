import {
  compareModelSnapshots, compareSheetNumbers, documentIndex, fineLengthText, lengthText, parseBranchModelId,
  type BimElement, type BranchRef, type ElementFieldDiff, type ImpactedSheet, type ModelState, type UnitSystem,
} from '@permitzip/bim-kernel'
import { STATE_AT_MAX_IDS } from '@permitzip/bim-sync/branch-limits'
import { ask, branchParent, type BranchChannel } from './useBranches'

/** Keep the selected revisions when moving between the pull request and 3D. */
export interface PinnedBranchComparison {
  readonly id: string
  readonly branchId: string
  readonly branchName: string
  readonly branchHead: number
  readonly targetId: string | null
  readonly targetName: string
  readonly mainHead: number
  readonly focusIds?: readonly string[]
}

function matchesComparison(
  pin: PinnedBranchComparison,
  model: ModelState | null,
  current: BranchRef | null,
  branches: readonly BranchRef[],
) {
  if (!model || !current) return false
  const parsed = parseBranchModelId(model.modelId)
  return !!parsed && current.modelId === model.modelId &&
    parsed.baseModelId === current.baseModelId && parsed.branchId === pin.branchId &&
    current.branchId === pin.branchId && branchParent(current, branches).id === pin.targetId &&
    model.revision === pin.branchHead
}

export function onComparedSource(
  pin: PinnedBranchComparison,
  model: ModelState | null,
  current: BranchRef | null,
  branches: readonly BranchRef[],
  channel: BranchChannel | null,
) {
  return !!channel && matchesComparison(pin, model, current, branches) && matchesComparison(pin, model, channel.branch(), branches)
}

/**
 * The rest of the scene comes from the open source revision. Missing records
 * must not turn into apparent deletions, or a partial diff into a whole sheet.
 */
export async function readPinnedComparison(channel: BranchChannel, pin: PinnedBranchComparison, signal?: AbortSignal) {
  const from = pin.targetId === null ? { model: 'main' as const, revision: pin.mainHead }
    : { branchId: pin.targetId, revision: pin.mainHead }
  const subject = { branchId: pin.branchId }
  const changes = await ask(channel, {
    type: 'changed_between', from, to: { ...subject, revision: pin.branchHead },
  }, 'changed_between_result')
  const ids = changes.ids
  if (changes.truncated) {
    throw new Error('This comparison is too large to display in full. Review a smaller set of changes.')
  }

  const target = pin.targetId === null ? 'main' : { branchId: pin.targetId }
  // Null prototypes keep every element ID, including "__proto__", an ordinary key.
  const beforeElements: Record<string, BimElement | null> = { __proto__: null }
  const afterElements: Record<string, BimElement | null> = { __proto__: null }
  // Read one pair at a time. Verify both sides before requesting the next batch,
  // and only compute the diff once every changed ID is accounted for.
  for (let start = 0; start < ids.length; start += STATE_AT_MAX_IDS) {
    signal?.throwIfAborted()
    const batch = ids.slice(start, start + STATE_AT_MAX_IDS)
    const [before, after] = await Promise.all([
      ask(channel, { type: 'state_at', model: target, revision: pin.mainHead, ids: batch }, 'state_at_result'),
      ask(channel, { type: 'state_at', model: subject, revision: pin.branchHead, ids: batch }, 'state_at_result'),
    ])
    if (before.revision !== pin.mainHead || after.revision !== pin.branchHead ||
        batch.some(id => !Object.hasOwn(before.elements, id) || !Object.hasOwn(after.elements, id))) {
      throw new Error('A saved revision could not be verified. Reopen the pull request.')
    }
    Object.assign(beforeElements, before.elements)
    Object.assign(afterElements, after.elements)
  }
  signal?.throwIfAborted()
  return {
    status: 'ready' as const,
    targetRevision: pin.branchHead,
    diff: compareModelSnapshots(beforeElements, afterElements, ids),
    beforeElements, afterElements, truncated: false,
  }
}

/** Keep changed sheets first, including removed sheets, then the rest of the set. */
export function comparisonSheets(before: ModelState, after: ModelState, impacted: readonly ImpactedSheet[]) {
  const changed = new Map(impacted.map(sheet => [sheet.sheetId, sheet]))
  const sheets = new Map<string, ImpactedSheet>()
  for (const model of [after, before]) {
    for (const sheet of documentIndex(model).sheets) {
      if (!changed.has(sheet.id) && !sheets.has(sheet.id)) {
        sheets.set(sheet.id, {
          sheetId: sheet.id, number: sheet.number, name: sheet.title, discipline: '',
          changedElementIds: [], reasons: [], highlights: [],
        })
      }
    }
  }
  return [...changed.values(), ...[...sheets.values()].sort(compareSheetNumbers)]
}

/** The kernel reports both placement and its projected endpoints. Collapse
 * equal coordinates only. A stretch still needs a separate start or end. */
export function reviewFields(fields: readonly ElementFieldDiff[], units: UnitSystem) {
  const rows = new Map<string, ElementFieldDiff>()
  for (const field of fields) {
    const coordinate = /^(?:placement\.)?(start|end|position)\.([xyz])$/.exec(field.path)
    const before = Number(field.before)
    const after = Number(field.after)
    if (!(coordinate || field.path.endsWith('Mm')) || !Number.isFinite(before) || !Number.isFinite(after)) {
      rows.set(field.path, field)
      continue
    }
    const axis = coordinate?.[2]?.toUpperCase()
    const key = axis ? [axis, before, after].join('/') : field.path
    const both = axis && rows.has(key) && rows.get(key)?.path !== `${coordinate?.[1]} ${axis}`
    const path = axis ? (both || coordinate?.[1] === 'position' ? `Position ${axis}` : `${coordinate?.[1]} ${axis}`)
      : field.path.slice(0, -2).replace(/([A-Z])/g, ' $1').replaceAll('.', ' ').toLowerCase()
    const format = lengthText(before, units) === lengthText(after, units) ? fineLengthText : lengthText
    rows.set(key, { path, before: format(before, units), after: format(after, units) })
  }
  return [...rows.values()]
}
