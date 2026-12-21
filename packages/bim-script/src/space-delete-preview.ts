import { spaceImpact, type SpaceImpact } from "./space-impact";
import {
  asElementId, ceilingsOfSpace, childrenOf, commandIssueMessage, commandSchema, elementsOfKind, executeCommand,
  loadIndexOf, withUpgradePolicy, zoneSpaceIds, type BimElement, type ModelState,
} from "@permitzip/bim-kernel";
import type { ScriptContext } from "./context";
import { jsonBytes } from "./output";
import type { SpaceRejoinSnapshot } from "./space-rejoin-review";
import { hasSliceFeature, onUneditedInput, sliceOf } from "./working";

const RELATIONSHIPS = ["load_anchor", "zone_membership", "hosted_ceiling", "child_space", "separation_line"] as const;
export type SpaceDeleteRelationship = (typeof RELATIONSHIPS)[number];
export type SpaceDeleteEffect = "blocks_delete" | "unchanged_on_refusal" | "would_remove_record" | "would_remove_reference" | "would_leave_reference";

export interface SpaceDeleteReference {
  readonly id: string;
  readonly relationship: SpaceDeleteRelationship;
  readonly effect: SpaceDeleteEffect;
}

export interface SpaceDeleteIdList {
  /** Count before the output limit. */
  readonly total: number;
  readonly ids: readonly string[];
}

export type SpaceDeletePreview =
  | { readonly status: "not_checked"; readonly spaceId: string; readonly reason: string }
  | {
      readonly status: "would_delete" | "refused";
      readonly spaceId: string;
      readonly scope: "native_delete_spaces";
      readonly snapshot: SpaceRejoinSnapshot;
      readonly impact: SpaceImpact;
      readonly checkedRelationships: readonly SpaceDeleteRelationship[];
      readonly refusal?: { readonly code: string; readonly message: string; readonly implicated: SpaceDeleteIdList };
      readonly wouldChange: SpaceDeleteIdList;
      readonly wouldRemove: SpaceDeleteIdList;
      readonly references: {
        readonly total: number;
        readonly byEffect: Readonly<Record<SpaceDeleteEffect, number>>;
        readonly shown: readonly SpaceDeleteReference[];
      };
    };

type Elements = ModelState["elements"];
type DirectReference = Omit<SpaceDeleteReference, "effect">;

const MAX_ROWS = 24;
const EFFECT_ORDER: Readonly<Record<SpaceDeleteEffect, number>> = {
  blocks_delete: 0, would_leave_reference: 1, would_remove_record: 2, would_remove_reference: 3, unchanged_on_refusal: 4,
};
const byId = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

function bounded<T>(items: readonly T[], maxBytes: number): T[] {
  const out: T[] = [];
  let bytes = 2;
  for (const item of items) {
    if (out.length >= MAX_ROWS) break;
    const cost = jsonBytes(item) + (out.length ? 1 : 0);
    if (bytes + cost > maxBytes) continue;
    out.push(item);
    bytes += cost;
  }
  return out;
}

function idList(items: readonly string[]): SpaceDeleteIdList {
  const ids = [...new Set(items)].sort(byId);
  return { total: ids.length, ids: bounded(ids, 1800) };
}

function stillPointsAt(el: BimElement | undefined, relationship: SpaceDeleteRelationship, spaceId: string): boolean {
  switch (relationship) {
    case "load_anchor": return el?.kind === "load_point" && el.anchor?.kind === "space" && el.anchor.id === spaceId;
    case "zone_membership": return el?.kind === "zone" && zoneSpaceIds(el).some((id) => id === spaceId);
    case "hosted_ceiling": return el?.kind === "ceiling" && el.spaceId === spaceId;
    case "child_space": return el?.kind === "space" && el.parentId === spaceId;
    case "separation_line": return el?.kind === "space_separator" && el.splits === spaceId;
  }
}

/** Explicit native relations. Membership inferred from geometry is not a stored reference. */
function directReferences(elements: Elements, spaceId: string): DirectReference[] {
  if (elements[spaceId]?.kind !== "space") return [];
  const id = asElementId(spaceId);
  const refs: DirectReference[] = [];
  const add = (relationship: SpaceDeleteRelationship, id: string) => {
    if (stillPointsAt(elements[id], relationship, spaceId)) refs.push({ id, relationship });
  };
  for (const loadId of loadIndexOf(elements).inSpace(id)) add("load_anchor", loadId);
  for (const zone of elementsOfKind(elements, "zone")) add("zone_membership", zone.id);
  for (const ceiling of ceilingsOfSpace(elements, id)) add("hosted_ceiling", ceiling.id);
  for (const child of childrenOf(elements, id)) add("child_space", child.id);
  for (const sep of elementsOfKind(elements, "space_separator")) add("separation_line", sep.id);
  return refs;
}

/** Rehearse the same native command the Spaces panel sends. Never calls ctx.edit. */
export function previewSpaceDelete(ctx: ScriptContext, requestedId: string, expected?: SpaceRejoinSnapshot): SpaceDeletePreview {
  const spaceId = typeof requestedId === "string" && requestedId === requestedId.trim() ? requestedId : "";
  if (!spaceId || spaceId.length > 200) return { status: "not_checked", spaceId: "", reason: "Supply one exact model space ID." };
  if (sliceOf(ctx)?.complete !== true) {
    return { status: "not_checked", spaceId, reason: "This run cannot prove its native model read is complete. An unread record could still refer to the space." };
  }
  return onUneditedInput(ctx, "building.previewSpaceDelete", (model): SpaceDeletePreview => {
    if (!model || (expected && (expected.modelId !== model.modelId || expected.revision !== model.revision))) {
      return { status: "not_checked", spaceId, reason: "The model changed. Review the saved space before proposing other edits." };
    }
    const raw = { type: "delete_spaces", spaceIds: [spaceId] };
    const parsed = commandSchema.safeParse(raw);
    if (!parsed.success) return { status: "not_checked", spaceId, reason: commandIssueMessage(parsed.error, raw) };
    const result = withUpgradePolicy((feature) => hasSliceFeature(ctx, feature), () => executeCommand(model, parsed.data));
    const direct = directReferences(model.elements, spaceId);
    const blockers = new Set<string>(result.ok ? [] : result.error.elementIds);
    const references = direct.map((ref): SpaceDeleteReference => {
      const effect = !result.ok ? (blockers.has(ref.id) ? "blocks_delete" : "unchanged_on_refusal")
        : !result.model.elements[ref.id] ? "would_remove_record"
          : stillPointsAt(result.model.elements[ref.id], ref.relationship, spaceId) ? "would_leave_reference" : "would_remove_reference";
      return { ...ref, effect };
    }).sort((a, b) => EFFECT_ORDER[a.effect] - EFFECT_ORDER[b.effect] || byId(a.relationship, b.relationship) || byId(a.id, b.id));
    const byEffect = { blocks_delete: 0, unchanged_on_refusal: 0, would_remove_record: 0, would_remove_reference: 0, would_leave_reference: 0 };
    for (const { effect } of references) byEffect[effect]++;
    return {
      status: result.ok ? "would_delete" : "refused", spaceId, scope: "native_delete_spaces",
      snapshot: { modelId: model.modelId, revision: model.revision },
      impact: spaceImpact(model, result.ok ? result.model : model, [spaceId]),
      checkedRelationships: [...RELATIONSHIPS],
      ...(!result.ok ? { refusal: { code: result.error.code, message: result.error.message.slice(0, 500), implicated: idList(result.error.elementIds) } } : {}),
      wouldChange: idList(result.ok ? result.changedIds : []),
      wouldRemove: idList(result.ok ? result.removedIds : []),
      references: { total: references.length, byEffect, shown: bounded(references, 6_000) },
    };
  });
}
