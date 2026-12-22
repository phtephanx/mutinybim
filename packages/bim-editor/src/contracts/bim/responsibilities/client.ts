import type { z } from "zod"
import type { MergePreview } from "@permitzip/bim-sync"
import type { MergesResponse, ResponsibilitiesResponse, TakeResult } from "./api"
import type { StoredProposal } from "../merge/model"
import type { StoredScope } from "./model"
import { suggestedScopeFields } from "./requests"
import { acceptedSchema, branchProposalsSchema, landedAnswerSchema, mergesSchema, partDecisionSchema, proposedSchema, requestDecisionSchema, responsibilitiesSchema, savedIdSchema, takeSchema } from "./schemas"
import { readAnswer } from "../../read-answer"
import type { EditorDataAnswer, EditorDataHost } from "@permitzip/bim-editor-host"
import { EditorServiceUnavailableError } from "@permitzip/bim-editor/host/unavailable"

/**
 * Browser calls for Manage › Responsibilities, Propose merge and Checklist ›
 * Merges waiting for you. Every failure throws an Error with the server's
 * words, so screens show it (with Retry) instead of a blank pane.
 */

type ResponsibilitiesPort = EditorDataHost["responsibilities"]

async function call<T>(port: ResponsibilitiesPort, send: (port: NonNullable<ResponsibilitiesPort>) => Promise<EditorDataAnswer>, schema: z.ZodType<T>, what: string): Promise<T> {
  if (!port) throw new EditorServiceUnavailableError("Responsibilities and merges")
  return readAnswer(send(port), schema, what)
}

export function fetchResponsibilitiesFrom(port: ResponsibilitiesPort, projectId: string, signal?: AbortSignal): Promise<ResponsibilitiesResponse> {
  return call(port, (p) => p.list({ projectId }, { signal }), responsibilitiesSchema, "load who is responsible")
}

export type NameInput =
  | { kind: "person"; personId: string; discipline: string; scope?: StoredScope; scopeWords?: string }
  | { kind: "firm"; organizationId: string; discipline: string; approvalRule: "each" | "any_one"; scope?: StoredScope; scopeWords?: string }
  | { kind: "firm_person"; firmEntryId: string; personId: string }

export function nameResponsibleFrom(port: ResponsibilitiesPort, projectId: string, input: NameInput): Promise<{ id: string }> {
  return call(port, (p) => p.name({ projectId, input }), savedIdSchema, "name them")
}

export function takeResponsibilityFrom(port: ResponsibilitiesPort, projectId: string, input: { discipline: string; scope?: StoredScope; scopeWords?: string }): Promise<TakeResult> {
  return call(port, (p) => p.take({ projectId, input }), takeSchema, "take responsibility")
}

export function decideRequestFrom(port: ResponsibilitiesPort, projectId: string, id: string, input: { grant: boolean; note?: string }): Promise<{ id: string; granted: boolean }> {
  return call(port, (p) => p.decideRequest({ projectId, id, input }), requestDecisionSchema(input.grant), "decide the request")
}

export function removeResponsibleFrom(port: ResponsibilitiesPort, projectId: string, id: string): Promise<{ id: string }> {
  return call(port, (p) => p.remove({ projectId, id }), savedIdSchema, "remove them")
}

export function acceptResponsibilityFrom(port: ResponsibilitiesPort, projectId: string, id: string, checkingContext?: unknown): Promise<{ id: string; acceptedAt: string; signoffSeq: number | null }> {
  // C10: what the acceptance was checked against rides inside its hashed sign-off payload.
  return call(port, (p) => p.accept({ projectId, id, ...(checkingContext !== undefined ? { checkingContext } : {}) }), acceptedSchema, "accept it")
}

export function fetchMergesFrom(port: ResponsibilitiesPort, projectId: string, signal?: AbortSignal): Promise<MergesResponse> {
  return call(port, (p) => p.merges({ projectId }, { signal }), mergesSchema, "load merges")
}

/** Only each branch's proposal state, for badges. A host may leave out the decision details `fetchMergesFrom` needs. */
export async function fetchBranchProposalsFrom(port: ResponsibilitiesPort, projectId: string, signal?: AbortSignal): Promise<readonly StoredProposal[]> {
  return (await call(port, (p) => p.merges({ projectId }, { signal }), branchProposalsSchema, "load merges")).proposals
}

export function proposeMergeFrom(port: ResponsibilitiesPort, projectId: string, preview: MergePreview): Promise<{ id: string; refreshed: boolean }> {
  const { branchId, branchName, baseRevision, branchHead, mainHead, conflicts } = preview
  const parts = preview.parts.map((p) => ({ discipline: p.discipline, responsibilityIds: [...p.responsibilityIds], elementIds: [...p.elementIds], deltaDigest: p.deltaDigest, lastChangedRevision: p.lastChangedRevision, ...suggestedScopeFields(p) }))
  return call(port, (p) => p.proposeMerge({ projectId, body: { branchId, branchName, baseRevision, branchHead, mainHead, ...(preview.targetId ? { targetId: preview.targetId } : {}), parts, conflicts } }), proposedSchema, "propose the merge")
}

export function decideMergePartFrom(
  port: ResponsibilitiesPort,
  projectId: string,
  proposalId: string,
  // C10: `checkingContext` is what the approval was checked against (kernel `writeCheckingContext`).
  input: { responsibilityId: string | null; decision: "approved" | "declined"; note?: string; branchHead: number; deltaDigest: string; expectedDecisionSeq?: number; checkingContext?: unknown },
): Promise<{ id: string; decision: string; signoffSeq: number }> {
  return call(port, (p) => p.decideMergePart({ projectId, proposalId, input }), partDecisionSchema(proposalId, input.decision), "save your decision")
}

export function recordLandedFrom(
  port: ResponsibilitiesPort,
  projectId: string,
  proposalId: string,
  input: { landed: readonly { discipline: string; elementIds: readonly string[]; revision: number; deltaDigest: string }[]; allLanded: boolean },
): Promise<{ id: string; status: string }> {
  return call(port, (p) => p.recordLanded({ projectId, proposalId, input }), landedAnswerSchema(proposalId), "record what landed")
}
