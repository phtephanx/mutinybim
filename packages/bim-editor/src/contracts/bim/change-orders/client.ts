import { z } from "zod"
import type { BimElement, ChangeOrderStatus, ChangeTarget } from "@permitzip/bim-kernel"
import type { AddresseeSearchResponse, ChangeOrderDetailResponse, ChangeOrdersForMeResponse, ChangeOrdersResponse, ChangeSignificanceResponse } from "./model"
import { addresseesSchema, changeOrderDetailSchema, changeOrdersForMeSchema, changeOrdersSchema, changeSignificanceSchema, classifiedSchema, savedIdSchema } from "./schemas"
import { readAnswer } from "../../read-answer"
import type { EditorDataAnswer, EditorDataHost } from "@permitzip/bim-editor-host"
import { EditorServiceUnavailableError } from "@permitzip/bim-editor/host/unavailable"

/**
 * Browser calls for "What kind of change was this?" and Manage › Change
 * orders. Every failure throws an Error with the server's words, so screens
 * show it (with Retry) instead of a blank pane. No price is ever sent.
 */

type ChangeOrdersPort = EditorDataHost["changeOrders"]

async function callChangeOrders<T>(port: ChangeOrdersPort, send: (port: NonNullable<ChangeOrdersPort>) => Promise<EditorDataAnswer>, schema: z.ZodType<T>, what: string): Promise<T> {
  if (!port) throw new EditorServiceUnavailableError("Change orders")
  return readAnswer(send(port), schema, what)
}

/** The wire form of a target: the model is the project's, so it isn't sent. */
function targetBody(target: ChangeTarget) {
  return target.kind === "version_range" ? { kind: target.kind, fromRevision: target.fromRevision, toRevision: target.toRevision } : { kind: target.kind, branchId: target.branchId, branchHead: target.branchHead }
}

export function fetchChangeSignificanceFrom(port: ChangeOrdersPort, projectId: string, signal?: AbortSignal): Promise<ChangeSignificanceResponse> {
  return callChangeOrders(port, (p) => p.significance({ projectId }, { signal }), changeSignificanceSchema, "load what kind of changes these were")
}

export function classifyChangeFrom(
  port: ChangeOrdersPort,
  projectId: string,
  input: { target: ChangeTarget; kind: string; reason: string; citation?: string; responsibilityId: string; deltaDigest?: string; elements: readonly BimElement[]; /** C10: what the classification was checked against (kernel `writeCheckingContext`). */ checkingContext?: unknown },
): Promise<{ id: string; targetKey: string; kind: string }> {
  const { target, ...rest } = input
  return callChangeOrders(port, (p) => p.classify({ projectId, body: { ...rest, target: targetBody(target) } }), classifiedSchema, "save what kind of change this was")
}

export function fetchChangeOrdersFrom(port: ChangeOrdersPort, projectId: string, signal?: AbortSignal): Promise<ChangeOrdersResponse> {
  return callChangeOrders(port, (p) => p.list({ projectId }, { signal }), changeOrdersSchema, "load change orders")
}

export function fetchChangeOrderFrom(port: ChangeOrdersPort, projectId: string, id: string, signal?: AbortSignal): Promise<ChangeOrderDetailResponse> {
  return callChangeOrders(port, (p) => p.read({ projectId, id }, { signal }), changeOrderDetailSchema(id), "load the change order")
}

export function openChangeOrderFrom(
  port: ChangeOrdersPort,
  projectId: string,
  input: { target: ChangeTarget; title: string; description?: string; addressee: { kind: "contact" | "organization"; id: string }; deltaDigest?: string },
): Promise<{ id: string }> {
  const { target, ...rest } = input
  return openChangeOrderBodyFrom(port, projectId, { ...rest, target: targetBody(target) })
}

/** Both the project hub and a model change need the saved order ID before clearing a draft. */
export async function openChangeOrderBodyFrom(port: ChangeOrdersPort, projectId: string, body: unknown): Promise<{ id: string }> {
  const saved = savedIdSchema.safeParse(await callChangeOrders(port, (p) => p.open({ projectId, body }), z.unknown(), "open the change order"))
  if (!saved.success) {
    throw new Error("Couldn't confirm the new change order. Check the order list before submitting again.")
  }
  return { id: saved.data.id }
}

/** The hub can also record the host's technical review step. */
export type ChangeOrderAction = Exclude<ChangeOrderStatus, "draft"> | "eor_reviewed"

export async function setChangeOrderStatusFrom(
  port: ChangeOrdersPort,
  projectId: string,
  id: string,
  input: { status: ChangeOrderAction; reason?: string; citation?: string; deltaDigest?: string },
): Promise<{ id: string; status: string }> {
  const saved = await callChangeOrders(port, (p) => p.setStatus({ projectId, id, input }), z.unknown(), "update the change order")
  if (!z.looseObject({ id: z.literal(id), status: z.literal(input.status) }).safeParse(saved).success) {
    throw new Error("Couldn't confirm the change order decision. Check its history before submitting again.")
  }
  return { id, status: input.status }
}

export function searchAddresseesFrom(port: ChangeOrdersPort, projectId: string, q: string, signal?: AbortSignal): Promise<AddresseeSearchResponse> {
  return callChangeOrders(port, (p) => p.searchAddressees({ projectId, q }, { signal }), addresseesSchema, "search the contact list")
}

/**
 * The existing portal invite (Settings › Clients uses the same call): the contact gets a login to
 * this project. For a CRM contact, the invite then records which contact it was for, so their login
 * answers change orders by that link, not by matching an email address.
 */
export async function inviteAddresseeFrom(port: ChangeOrdersPort, projectId: string, email: string, contactId: string | null = null): Promise<{ id: string }> {
  const invited = await callChangeOrders(port, (p) => p.invite({ projectId, email }), savedIdSchema, "send the invite")
  if (contactId) await callChangeOrders(port, (p) => p.linkInvite({ projectId, accessId: invited.id, contactId }), z.unknown(), "link the invite to the contact")
  return invited
}

/** The sent change orders waiting on you, on every project (the bell and the Change order page). */
export function fetchChangeOrdersForMeFrom(port: ChangeOrdersPort, signal?: AbortSignal): Promise<ChangeOrdersForMeResponse> {
  return callChangeOrders(port, (p) => p.forMe({ signal }), changeOrdersForMeSchema, "load the change orders waiting for you")
}
