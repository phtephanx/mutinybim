import { z } from "zod"
import { readChangeOrderStatus, type ChangeTarget, type Responsibility, type ResponsibilityScope } from "@permitzip/bim-kernel"
import { responsibilityScopeSchema } from "../responsibilities/model"
import type { AddresseeSearchResponse, ChangeOrderDetailResponse, ChangeOrdersForMeResponse, ChangeOrdersResponse, ChangeOrderView, ChangeSignificanceResponse } from "./model"

/** What the change order answers must hold before a screen says where an order stands or that something was saved. */

const words = z.string().nullable()

export const savedIdSchema = z.looseObject({ id: z.string().regex(/\S/) })

// The hub and the dedicated dialog may receive different fields, but a decision always
// needs one unambiguous order and a single status.
export function hasDistinctOrderIds(rows: readonly { readonly id: string }[]): boolean {
  return new Set(rows.map((row) => row.id)).size === rows.length
}

export function hasConsistentOrderStatus(order: { readonly status: string; readonly statusKnown?: string | null | undefined }): boolean {
  return order.statusKnown == null || order.statusKnown === order.status
}

const targetSchema: z.ZodType<ChangeTarget> = z.discriminatedUnion("kind", [
  z.looseObject({ kind: z.literal("version_range"), modelId: z.string(), fromRevision: z.number(), toRevision: z.number() }),
  z.looseObject({ kind: z.literal("branch"), modelId: z.string(), branchId: z.string(), branchHead: z.number() }),
])

const changeOrderSchema: z.ZodType<ChangeOrderView> = z.looseObject({
  id: savedIdSchema.shape.id,
  target: targetSchema,
  targetWords: z.string(),
  title: z.string(),
  description: words,
  addressee: z.looseObject({ kind: z.enum(["contact", "organization"]), id: z.string(), label: z.string() }),
  status: z.string(),
  // A status a newer host adds is shown in its own words, and nothing can be done to the order here.
  statusKnown: words.transform((status) => (status === null ? null : readChangeOrderStatus(status))),
  statusWords: z.string(),
  reason: words,
  citation: words,
  deltaDigest: words,
  openedByLabel: z.string(),
  openedAt: z.string(),
  sentAt: words,
  decidedAt: words,
  iAmAddressee: z.boolean(),
  iOpenedIt: z.boolean(),
  addresseeHasLogin: z.boolean(),
  invitePending: z.boolean(),
  addresseeEmail: words,
  waitingWords: words,
}).refine(hasConsistentOrderStatus, "contradictory change order status")

export const changeOrdersSchema: z.ZodType<ChangeOrdersResponse> = z.looseObject({
  modelId: words,
  powers: z.looseObject({ canOpen: z.boolean(), canInvite: z.boolean(), onProject: z.boolean() }),
  orders: z.array(changeOrderSchema).refine(hasDistinctOrderIds, "ambiguous change order id"),
})

/** Another order's detail must never open under the one that was asked for. */
export function changeOrderDetailSchema(id: string): z.ZodType<ChangeOrderDetailResponse> {
  return z.looseObject({
    order: changeOrderSchema.refine((order) => order.id === id, { path: ["id"], error: "this is another change order" }),
    events: z.array(z.looseObject({ from: words, to: z.string(), reason: words, citation: words, at: z.string() })),
  })
}

export const changeOrdersForMeSchema: z.ZodType<ChangeOrdersForMeResponse> = z.looseObject({
  orders: z.array(z.looseObject({
    id: z.string(),
    projectId: z.string(),
    projectLabel: z.string(),
    title: z.string(),
    openedBy: words,
    sentAt: words,
    href: z.string(),
  })),
})

/** The kernel reads the selectors when it works out who covers a change: a malformed one could cover everything. */
const responsibilitySchema: z.ZodType<Responsibility> = z.looseObject({
  id: z.string(),
  party: z.looseObject({ kind: z.enum(["person", "firm"]), ref: z.string(), label: z.string() }),
  discipline: z.string(),
  scope: z.custom<ResponsibilityScope>((v) => responsibilityScopeSchema.safeParse(v).success, "not a set of selectors").optional(),
  acceptedAt: z.string().optional(),
  approval: z.looseObject({ group: z.string(), rule: z.enum(["each", "any_one"]) }).optional(),
})

export const changeSignificanceSchema: z.ZodType<ChangeSignificanceResponse> = z.looseObject({
  modelId: z.string(),
  viewerId: z.string(),
  current: z.array(z.looseObject({
    targetKey: z.string(),
    kind: z.string(),
    reason: z.string(),
    citation: words,
    discipline: z.string(),
    classifiedByLabel: z.string(),
    classifiedAt: z.string(),
    historyCount: z.number(),
  })),
  mine: z.array(z.looseObject({ responsibility: responsibilitySchema, scopeWords: z.string() })),
})

export const classifiedSchema = z.looseObject({ id: z.string().regex(/\S/), targetKey: z.string(), kind: z.string() })

export const addresseesSchema: z.ZodType<AddresseeSearchResponse> = z.looseObject({
  options: z.array(z.looseObject({ kind: z.enum(["contact", "organization"]), id: z.string(), label: z.string(), detail: words })),
  note: words,
})
