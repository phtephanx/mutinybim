import { z } from "zod"
import { asElementId, type PartApprover } from "@permitzip/bim-kernel"
import type { BimJson } from "../json"
import type { PartView, ProposalView, StoredProposal } from "../merge/model"
import type { MergesResponse, ResponsibilitiesResponse, ResponsibilityItem, TakeResult } from "./api"

/** What the responsibility and merge answers must hold before a screen says who is responsible or what was approved. */

const words = z.string().nullable()
const seq = z.number().int()
const elementId = z.string().transform(asElementId)
const powers = z.looseObject({ canName: z.boolean(), canApprove: z.boolean(), canPropose: z.boolean() })
const person = z.looseObject({ id: z.string(), label: z.string() })

const responsibilitySchema: z.ZodType<ResponsibilityItem> = z.looseObject({
  id: z.string(),
  partyKind: z.enum(["person", "firm"]),
  personId: words,
  organizationId: words,
  firmEntryId: words,
  label: z.string(),
  discipline: z.string(),
  // Not looked into: the kernel's scope reader covers nothing when a scope is malformed.
  scope: z.custom<BimJson>((v) => v !== undefined, "missing"),
  wholeDiscipline: z.boolean(),
  scopeWords: z.string(),
  approvalRule: z.enum(["each", "any_one"]),
  namedAt: z.string(),
  acceptedAt: words,
  acceptedSignoffSeq: seq.nullable(),
  pendingRequest: z.boolean(),
  counts: z.boolean(),
  isMine: z.boolean(),
})

export const responsibilitiesSchema: z.ZodType<ResponsibilitiesResponse> = z.looseObject({
  modelId: z.string(),
  viewerId: z.string(),
  powers,
  leads: z.array(z.looseObject({ ref: z.string(), label: z.string() })),
  deciders: z.array(person),
  canDecideRequests: z.boolean(),
  candidates: z.array(z.looseObject({ id: z.string(), label: z.string(), email: words })),
  firms: z.array(z.looseObject({ organizationId: z.string(), name: z.string(), people: z.array(person) })),
  responsibilities: z.array(responsibilitySchema),
})

const approvalState = z.enum(["approved", "declined", "waiting", "stale"])

const approverSchema: z.ZodType<PartApprover> = z.looseObject({
  responsibilityId: words,
  label: z.string(),
  state: approvalState,
  note: z.string().optional(),
  decidedAt: z.string().optional(),
  signoffSeq: seq.optional(),
  group: z.string(),
  rule: z.enum(["each", "any_one"]),
})

const partSchema: z.ZodType<PartView> = z.looseObject({
  discipline: z.string(),
  deltaDigest: z.string(),
  uncovered: z.boolean(),
  elementCount: z.number(),
  sampleElementIds: z.array(elementId).optional(),
  lastDecisionSeq: seq.optional(),
  approvers: z.array(approverSchema),
  waiting: words,
  mine: z.looseObject({ responsibilityId: words, asLead: z.boolean(), state: approvalState.optional() }).optional(),
  lastChangedRevision: z.number().optional(),
  suggested: z.looseObject({
    scope: z.looseObject({ levels: z.array(z.string()).optional(), systems: z.array(z.string()).optional() }),
    words: z.string(),
  }).optional(),
})

const proposalSchema: z.ZodType<ProposalView> = z.looseObject({
  id: z.string(),
  branchId: z.string(),
  branchName: z.string(),
  targetId: words.optional(),
  targetName: z.string().optional(),
  decisionLog: z.literal("proposal").optional(),
  status: z.string(),
  baseRevision: z.number(),
  branchHead: z.number(),
  mainHead: z.number(),
  proposedBy: z.string(),
  proposedByLabel: z.string(),
  createdAt: z.string(),
  conflicts: z.array(z.looseObject({ elementId, words: z.string() })),
  parts: z.array(partSchema),
})

export const mergesSchema: z.ZodType<MergesResponse> = z.looseObject({
  modelId: z.string(),
  viewerId: z.string(),
  powers,
  proposals: z.array(proposalSchema),
})

/** What a branch badge reads. Decision details that are missing or unreadable read as "Pending merge", never as approved. */
const storedProposalSchema: z.ZodType<StoredProposal> = z.looseObject({
  id: z.string(),
  branchId: z.string(),
  status: z.string(),
  createdAt: z.string().optional(),
  conflicts: z.array(z.unknown()).optional().catch(undefined),
  parts: z.array(z.looseObject({
    waiting: words.optional(),
    approvers: z.array(z.looseObject({ state: approvalState })).optional(),
  })).optional().catch(undefined),
})
export const branchProposalsSchema = z.looseObject({ proposals: z.array(storedProposalSchema) })

export const savedIdSchema = z.looseObject({ id: z.string().regex(/\S/) })

export const takeSchema: z.ZodType<TakeResult> = z.looseObject({
  id: z.string(),
  outcome: z.enum(["taken", "requested"]),
  signoffSeq: seq.nullable(),
  already: z.boolean(),
  sentTo: z.array(z.string()),
})

/** `granted` and `decision` must repeat what was asked: an answer about the opposite proves nothing. */
export const acceptedSchema = savedIdSchema.extend({ acceptedAt: z.string(), signoffSeq: seq.nullable() })
export const requestDecisionSchema = (granted: boolean) => savedIdSchema.extend({ granted: z.literal(granted) })
/** These receipts must also be for the proposal that was asked about. */
export const partDecisionSchema = (proposalId: string, decision: "approved" | "declined") => z.looseObject({ id: z.literal(proposalId), decision: z.literal(decision), signoffSeq: seq })
export const landedAnswerSchema = (proposalId: string) => z.looseObject({ id: z.literal(proposalId), status: z.string() })

export const proposedSchema = z.looseObject({ id: z.string().regex(/\S/), refreshed: z.boolean() })
