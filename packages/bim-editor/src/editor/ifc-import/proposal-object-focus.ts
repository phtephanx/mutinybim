import { elementValues, importSourceOf, isBranchId, parseBranchModelId, type BimElement, type ModelState } from '@permitzip/bim-kernel'

/** Local, one-use inspection request. This is not a link that can grant access. */
export interface ProposalObjectFocus {
  readonly branchId: string
  readonly modelId: string
  readonly revision: number
  readonly elementId: string
  readonly globalId: string
  readonly sourceVersion: string
}

const pinnedId = (id: string) => id.length > 0 && id.length <= 200 && id.trim() === id

export function proposalObjectFocus(landing: { readonly modelId: string; readonly revision: number }, branchId: string,
  elementId: string, globalId: string, sourceVersion: string): ProposalObjectFocus | null {
  if (!isBranchId(branchId) || parseBranchModelId(landing.modelId)?.branchId !== branchId ||
      !Number.isSafeInteger(landing.revision) || landing.revision < 0 ||
      !pinnedId(elementId) || !pinnedId(sourceVersion) || !/^[0-3][0-9A-Za-z_$]{21}$/.test(globalId)) return null
  return { branchId, modelId: landing.modelId, revision: landing.revision, elementId, globalId, sourceVersion }
}

/** An exact confirmed branch record must agree with the source and converted identity from the receipt. */
export function confirmedProposalObject(model: ModelState | null, expectedModelId: string, request: ProposalObjectFocus): BimElement | null {
  if (!model || request.modelId !== expectedModelId || model.modelId !== request.modelId || model.revision !== request.revision ||
      parseBranchModelId(model.modelId)?.branchId !== request.branchId) return null
  const element = Object.hasOwn(model.elements, request.elementId) ? model.elements[request.elementId] : undefined
  if (!element || element.id !== request.elementId) return null
  const matches = (el: BimElement) => {
    const tie = importSourceOf(el)
    return tie?.globalId === request.globalId && tie.source === request.sourceVersion
  }
  if (!matches(element)) return null
  // The authority already checked the complete landing. Defend against an
  // inconsistent served snapshot as well, without ever guessing a candidate.
  const duplicate = elementValues(model.elements).some((other) => other.id !== element.id && matches(other))
  return duplicate ? null : element
}
