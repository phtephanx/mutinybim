import { z } from "zod";
import { findIdNext, freshIdNext, readIdsNext, type RefusalRepair } from "./next-step";

/** The kernel's refusal code and named element IDs, beside the original message. */
export const scriptRefusalSchema = z.object({
  kernel_code: z.string().min(1),
  element_ids: z.array(z.string()),
  // The child can identify a remedy, never provide arbitrary instructions to the host.
  repair: z.object({
    action: z.enum(["use_fresh_id", "add_to_reads", "check_id"]),
    element_ids: z.array(z.string()).min(1).max(8),
  }).optional(),
});

/**
 * One fixed next step for a known refusal, at the saved revision the script read.
 * A hint is advice for the script's author. Nothing retries or edits on its behalf.
 */
export interface ScriptRepairHint extends RefusalRepair {
  /** The saved model revision the script read when the edit was refused. */
  readonly revision: number;
  readonly text: string;
  /** The kit call or argument that makes the fix (the `next` convention): `ctx.id(...)`, `reads: { ids: [...] }` or `ctx.model.find(...)`. */
  readonly next: string;
}

export interface ScriptRefusal {
  readonly kernel_code: string;
  readonly element_ids: readonly string[];
  /** Only with `scriptRefusalOf(err, { repairHint: true })`, and only for already_exists and element_not_found. */
  readonly repair_hint?: ScriptRepairHint;
}

/** Evidence from the working slice only. The revision is the run's basis, not evidence about the saved model's contents. */
export interface ScriptRefusalSite {
  readonly revision: number;
  readonly duplicateId?: string;
  /** Only typed refusal IDs outside the read request, never IDs inferred from older prose. */
  readonly outsideReadIds?: readonly string[];
  /** Dependencies explicitly identified by the kernel, excluding context records. */
  readonly missingInputIds?: readonly string[];
}

interface StoredRefusal {
  readonly kernel_code: string;
  readonly element_ids: readonly string[];
  readonly site?: ScriptRefusalSite;
}

const kernelRefusals = new WeakMap<object, StoredRefusal>();

type KernelRefusalData = { readonly code: string; readonly elementIds: readonly string[] };

/** The same data at check and run, using the kernel's own code and element IDs. */
export function kernelRefusalFields(error: KernelRefusalData): ScriptRefusal {
  return { kernel_code: error.code, element_ids: [...error.elementIds] };
}

/** Mark an error thrown by an edit that the kernel refused. */
export function markScriptRefusal<E extends Error>(error: E, refusal: KernelRefusalData, site?: ScriptRefusalSite): E {
  kernelRefusals.set(error, { ...kernelRefusalFields(refusal), ...(site ? { site } : {}) });
  return error;
}

function repairHintOf(refusal: StoredRefusal): ScriptRepairHint | undefined {
  const site = refusal.site;
  if (!site) return undefined;
  const revision = site.revision;
  const basis = `This run started from saved revision ${revision}.`;
  if (refusal.kernel_code === "already_exists") {
    if (!site.duplicateId || !refusal.element_ids.includes(site.duplicateId)) return undefined;
    return { action: "use_fresh_id", element_ids: [site.duplicateId], revision,
      text: `This edit reused an ID in what the script can see. ${basis} If you mean to create a separate item, use ctx.id().`, next: freshIdNext() };
  }
  if (refusal.kernel_code !== "element_not_found") return undefined;
  if (site.outsideReadIds) {
    const ids = site.outsideReadIds.filter((id) => refusal.element_ids.includes(id));
    if (ids.length === 0) return undefined;
    return { action: "add_to_reads", element_ids: ids, revision,
      text: `This run did not request that ID explicitly. ${basis} If you have access, add the ID to reads.ids to check it. It may still be unavailable.`, next: readIdsNext(ids) };
  }
  const ids = site.missingInputIds ?? refusal.element_ids;
  if (ids.length !== 1 || !ids[0] || !refusal.element_ids.includes(ids[0])) return undefined;
  return { action: "check_id", element_ids: [...ids], revision,
    text: `The edit could not find a record in what this script can see. ${basis} Check the requested ID without guessing a replacement.`, next: findIdNext(ids) };
}

/**
 * Read the kernel details from an error thrown by `ctx.edit()`.
 * With `{ repairHint: true }`, a known refusal also carries one fixed next step.
 */
export function scriptRefusalOf(error: unknown, options?: { readonly repairHint?: boolean }): ScriptRefusal | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const refusal = kernelRefusals.get(error);
  if (!refusal) return undefined;
  const hint = options?.repairHint === true ? repairHintOf(refusal) : undefined;
  return { kernel_code: refusal.kernel_code, element_ids: [...refusal.element_ids], ...(hint ? { repair_hint: hint } : {}) };
}
