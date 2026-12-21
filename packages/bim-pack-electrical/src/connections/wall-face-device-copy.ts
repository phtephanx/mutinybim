// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import {
  asElementId, canonicalJson, CONTENT_DIGEST_RE, draftElements, executeServiceLinkCommand, executeSteps, guard, contentDigestOfSync, parseContentDigest,
  placeWallFacePartCopy, plannedServiceLink, planWallFacePartCopy, serviceLinkCommandSchema, utf8Bytes, wallFacePartCopyInputSchema,
  type CommandError, type ContentDigestAlgorithm, type ElementId, type ExecuteResult, type ModelState, type PartInstance, type ServiceLinkCommand, type WallFacePartCopyBasis, type WallFacePartCopyPlan,
} from "@permitzip/bim-kernel";

/**
 * Copy one wall-mounted device to another storey together with its own branch
 * circuit, as one edit. The kernel plans and places the part
 * (`planWallFacePartCopy`) and checks that the link serves nothing else. What
 * makes a branch safe to copy, and the new branch itself, are decided here.
 */

const id = z.string().min(1).max(160).refine((value) => value === value.trim());

export const wallFaceDeviceCopyInputSchema = wallFacePartCopyInputSchema.extend({
  circuit: z.object({ sourceLinkId: id, copyLinkId: id, panelId: id, position: z.number().int().min(1).max(999) }).strict(),
}).strict();

export const copyWallFaceDeviceCommandSchema = z.object({
  type: z.literal("copy_wall_face_device_with_branch"),
  selection: wallFaceDeviceCopyInputSchema,
  expected: z.object({ modelId: id, revision: z.number().int().nonnegative() }).strict(),
  reviewDigest: z.string().regex(CONTENT_DIGEST_RE),
}).strict();

export type WallFaceDeviceCopyInput = z.infer<typeof wallFaceDeviceCopyInputSchema>;
export type CopyWallFaceDeviceCommand = z.infer<typeof copyWallFaceDeviceCommandSchema>;

declare module "@permitzip/bim-kernel/commands" {
  interface PackCommandTypes {
    copy_wall_face_device_with_branch: CopyWallFaceDeviceCommand;
  }
}

export function isCopyWallFaceDeviceCommand(command: { readonly type: string }): command is CopyWallFaceDeviceCommand {
  return command.type === "copy_wall_face_device_with_branch";
}

/** The branch reviewed with the device: what it copies, and where the copy lands on the panel. */
export interface WallFaceDeviceCircuitBasis {
  readonly sourceLinkId: string;
  readonly copyLinkId: string;
  readonly panelId: string;
  readonly panelTypeId: string;
  readonly sourcePosition: number;
  readonly position: number;
  readonly connector: string;
  readonly port: string;
  readonly startsUndescribed: true;
}

export interface WallFaceDeviceCopyBasis extends WallFacePartCopyBasis {
  readonly circuit: WallFaceDeviceCircuitBasis;
}

type Branch = Extract<ServiceLinkCommand, { type: "create_service_link" }>;

export type WallFaceDeviceCopyResult =
  | { readonly ok: false; readonly error: CommandError }
  | { readonly ok: true; readonly basis: WallFaceDeviceCopyBasis; readonly reviewDigest: string; readonly part: WallFacePartCopyPlan; readonly branch: Branch };

function fail(code: CommandError["code"], message: string, ids: readonly ElementId[] = []): { readonly ok: false; readonly error: CommandError } {
  return { ok: false, error: { code, message, elementIds: ids } };
}

const scoped = (part: PartInstance) => part.groupId !== undefined || part.phaseCreated !== undefined ||
  part.phaseDemolished !== undefined || Boolean(part.provenance?.linkedCopy);

/** Plan a wall-face device copy with its dedicated branch against the complete saved model. */
export function planWallFaceDeviceCopy(model: ModelState, input: WallFaceDeviceCopyInput, algorithm?: ContentDigestAlgorithm): WallFaceDeviceCopyResult {
  const parsedInput = wallFaceDeviceCopyInputSchema.safeParse(input);
  if (!parsedInput.success) return fail("invalid_value", "Choose the exact device, walls, panel and source branch, unused copy IDs, a destination station and a free panel position.");
  const { circuit, ...selection } = parsedInput.data;
  const part = planWallFacePartCopy(model, selection, { carriedLinkId: circuit.sourceLinkId, algorithm });
  if (!part.ok) return part;

  const own = (elementId: string) => Object.hasOwn(model.elements, elementId) ? model.elements[elementId] : undefined;
  const source = own(selection.sourcePartId);
  const link = own(circuit.sourceLinkId);
  const panel = own(circuit.panelId);
  if (source?.kind !== "part" || link?.kind !== "service_link" || link.trade !== "electrical" || link.role !== "branch" ||
    link.adapter || link.design || link.provenance || link.realizedBy?.length || link.electrical?.lengthFt !== undefined ||
    link.source.positions.length !== 1 || !link.members[0] ||
    panel?.kind !== "part" || panel.planned || scoped(panel) || panel.id !== link.source.elementId ||
    own(panel.typeId)?.kind !== "part_type" || !panel.feeds?.includes(link.id)) {
    return fail("invalid_value", "Select the exact single-member electrical branch and its existing panel. Routed, linked or incomplete circuits cannot be copied.", [asElementId(selection.sourcePartId)]);
  }
  if (circuit.copyLinkId === selection.copyId || own(circuit.copyLinkId)) {
    return fail("already_exists", "Choose distinct unused IDs for the part and its branch.");
  }
  const connector = link.members[0].connector;
  const parsed = serviceLinkCommandSchema.safeParse({
    type: "create_service_link", sourceId: panel.id, linkId: circuit.copyLinkId,
    positions: [circuit.position], members: [{ elementId: selection.copyId, connector }],
    ...(link.electrical ? { electrical: link.electrical } : {}),
  });
  if (!parsed.success || parsed.data.type !== "create_service_link") return fail("invalid_value", "The branch design cannot be copied exactly.");
  const branch = parsed.data;
  const { served: _served, ...unserved } = source;
  const elements = draftElements(model.elements);
  elements[selection.copyId] = { ...unserved, id: asElementId(selection.copyId), levelId: asElementId(part.basis.remap.targetLevelId) };
  const check = plannedServiceLink(elements, branch);
  if (!check.ok) return fail("invalid_value", check.message, [panel.id]);
  if (check.link.role !== link.role || check.link.trade !== link.trade || check.link.source.port !== link.source.port ||
    canonicalJson(check.link.electrical ?? {}) !== canonicalJson(link.electrical ?? {})) {
    return fail("invalid_value", "The copied branch would change the service or electrical design.");
  }
  const basis: WallFaceDeviceCopyBasis = Object.freeze({
    ...part.basis,
    circuit: Object.freeze({ ...circuit, panelTypeId: panel.typeId, sourcePosition: link.source.positions[0]!, connector, port: link.source.port, startsUndescribed: true as const }),
  });
  return { ok: true, basis, part, branch, reviewDigest: contentDigestOfSync(utf8Bytes(canonicalJson({ part: part.reviewDigest, circuit: basis.circuit, branch })), algorithm) };
}

/** Place the reviewed device and its branch together, or change nothing. */
export function executeCopyWallFaceDeviceCommand(model: ModelState, command: CopyWallFaceDeviceCommand): ExecuteResult {
  if (model.modelId !== command.expected.modelId || model.revision !== command.expected.revision) {
    return fail("stale_base", "The saved model or revision changed. Review the mounted-part copy again.");
  }
  const plan = planWallFaceDeviceCopy(model, command.selection, parseContentDigest(command.reviewDigest)?.alg);
  if (!plan.ok) return plan;
  if (plan.reviewDigest !== command.reviewDigest) return fail("conflict", "The selected part, branch, destination or copy IDs no longer match the reviewed remap.");
  const { part, branch } = plan;
  return executeSteps<typeof part.place | Branch>(model, [part.place, branch],
    (current, step) => step.type === "place_part" ? guard(() => placeWallFacePartCopy(current, part)) : executeServiceLinkCommand(current, step),
    "Copy one mounted device and its selected branch");
}
