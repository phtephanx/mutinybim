import { spaceImpact, type SpaceImpact } from "./space-impact";
import { asElementId, canonicalJson, childrenOf, commandSchema, elementsOfKind, executeCommand, loadIndexOf, withUpgradePolicy, zoneSpaceIds,
  type Command, type ModelState, type Space } from "@permitzip/bim-kernel";
import type { ScriptContext } from "./context";
import { jsonBytes } from "./output";
import { hasSliceFeature, onUneditedInput, sliceOf } from "./working";

export interface SpaceRejoinSnapshot {
  readonly modelId: string;
  readonly revision: number;
}

export interface SpaceRejoinSpec {
  /** Use the exact native parent ID, never a room number or name. */
  readonly spaceId: string;
  readonly expected?: SpaceRejoinSnapshot;
}

export type SpaceRejoinEffect = "would_move_anchor" | "would_remove_record" | "would_remove_membership" | "would_leave_reference";
export interface SpaceRejoinReference {
  readonly id: string;
  readonly kind: "space_load" | "zone_membership" | "ceiling_host" | "room_boundary";
  readonly targetId: string;
  readonly effect: SpaceRejoinEffect;
  readonly newTargetId?: string;
}

export interface SpaceRejoinList<T> {
  readonly total: number;
  /** A bounded sample in stable order, with references that would be left first. */
  readonly shown: readonly T[];
}

export type SpaceRejoinReview =
  | { readonly status: "not_checked" | "refused"; readonly message: string; readonly code?: string }
  | {
      readonly status: "would_rejoin";
      readonly snapshot: SpaceRejoinSnapshot;
      readonly parent: { readonly id: string; readonly name: string; readonly number: string; readonly levelId: string };
      readonly impact: SpaceImpact;
      readonly separationLineId: string;
      readonly removedChildren: SpaceRejoinList<string>;
      readonly changedIds: SpaceRejoinList<string>;
      readonly removedIds: SpaceRejoinList<string>;
      readonly createdLoadIds: SpaceRejoinList<string>;
      readonly references: SpaceRejoinList<SpaceRejoinReference> & { readonly left: number };
    };

const MAX_SHOWN = 24;
const idOrder = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
function bounded<T>(items: readonly T[], maxBytes: number): SpaceRejoinList<T> {
  const shown: T[] = [];
  let bytes = 2;
  for (const item of items) {
    if (shown.length === MAX_SHOWN) break;
    const cost = jsonBytes(item) + (shown.length ? 1 : 0);
    if (bytes + cost > maxBytes) break;
    shown.push(item);
    bytes += cost;
  }
  return { total: items.length, shown };
}

function references(before: ModelState, after: ModelState, kids: ReadonlySet<string>, separatorId: string,
  removed: ReadonlySet<string>): SpaceRejoinReference[] {
  const rows: SpaceRejoinReference[] = [];
  const loads = loadIndexOf(before.elements);
  for (const child of kids) {
    for (const id of loads.inSpace(asElementId(child))) {
      const prior = before.elements[id];
      if (prior?.kind !== "load_point" || prior.anchor?.kind !== "space" || prior.anchor.id !== child) continue;
      const next = after.elements[id];
      if (removed.has(id)) rows.push({ id, kind: "space_load", targetId: child, effect: "would_remove_record" });
      else if (next?.kind === "load_point" && next.anchor?.kind === "space" && next.anchor.id !== child) {
        rows.push({ id, kind: "space_load", targetId: child, effect: "would_move_anchor", newTargetId: next.anchor.id });
      } else rows.push({ id, kind: "space_load", targetId: child, effect: "would_leave_reference" });
    }
  }
  for (const el of Object.values(before.elements)) {
    const next = after.elements[el.id];
    if (el.kind === "zone") {
      const members = new Set(next?.kind === "zone" ? zoneSpaceIds(next) : []);
      for (const targetId of new Set(zoneSpaceIds(el).filter((id) => kids.has(id)))) {
        rows.push({ id: el.id, kind: "zone_membership", targetId, effect: members.has(targetId) ? "would_leave_reference" : "would_remove_membership" });
      }
    } else if (el.kind === "ceiling" && el.spaceId && kids.has(el.spaceId)) {
      if (removed.has(el.id)) rows.push({ id: el.id, kind: "ceiling_host", targetId: el.spaceId, effect: "would_remove_record" });
      else if (next?.kind === "ceiling" && next.spaceId && next.spaceId !== el.spaceId) {
        rows.push({ id: el.id, kind: "ceiling_host", targetId: el.spaceId, effect: "would_move_anchor", newTargetId: next.spaceId });
      } else if (next?.kind === "ceiling" && next.spaceId === el.spaceId) rows.push({ id: el.id, kind: "ceiling_host", targetId: el.spaceId, effect: "would_leave_reference" });
    } else if (next?.kind === "space" && next.bounds.kind === "bounded" && next.bounds.boundary.some((edge) => edge.elementId === separatorId)) {
      rows.push({ id: next.id, kind: "room_boundary", targetId: separatorId, effect: "would_leave_reference" });
    }
  }
  return rows.sort((a, b) => Number(b.effect === "would_leave_reference") - Number(a.effect === "would_leave_reference") ||
    idOrder(a.kind, b.kind) || idOrder(a.id, b.id) || idOrder(a.targetId, b.targetId));
}

/** Review the native command on an unchanged, complete saved snapshot. */
export function previewSpaceRejoin(ctx: ScriptContext, spec: SpaceRejoinSpec): SpaceRejoinReview {
  if (sliceOf(ctx)?.complete !== true) return { status: "not_checked", message: "Read the complete saved model. Unread records can still refer to the sub-rooms." };
  return onUneditedInput(ctx, "building.previewSpaceRejoin", (model): SpaceRejoinReview => {
    if (!model) return { status: "not_checked", message: "Review the saved room before proposing other edits in the script." };
    if (spec.expected && (model.modelId !== spec.expected.modelId || model.revision !== spec.expected.revision)) {
      return { status: "not_checked", message: "The saved model or revision changed. Select the parent room again." };
    }
    const command: Command = { type: "merge_space_children", spaceId: spec.spaceId };
    if (typeof spec.spaceId !== "string" || spec.spaceId !== spec.spaceId.trim() || !commandSchema.safeParse(command).success) {
      return { status: "not_checked", message: "Use one exact native parent room ID." };
    }
    const parent = Object.getOwnPropertyDescriptor(model.elements, spec.spaceId)?.value as Space | undefined;
    if (parent?.kind !== "space") return { status: "not_checked", message: "That ID does not name a saved native room." };
    const kids = childrenOf(model.elements, parent.id);
    const lines = elementsOfKind(model.elements, "space_separator").filter((line) => line.splits === parent.id);
    const line = lines[0];
    // Nesting is also used for suites. A parentId alone does not establish a split.
    if (lines.length !== 1 || !line || kids.length < 2 || !parent.levelId || parent.levelId !== line.levelId ||
        parent.bounds.kind !== "bounded" || parent.bounds.open || kids.some((kid) => kid.kind !== "space" || kid.levelId !== line.levelId ||
          kid.bounds.kind !== "bounded" || kid.bounds.open || !kid.bounds.boundary.some((edge) => edge.elementId === line.id))) {
      return { status: "not_checked", message: "These rooms do not form one unambiguous saved split. A suite or a room with an open boundary is not a split." };
    }
    const checked = withUpgradePolicy((feature) => hasSliceFeature(ctx, feature), () => executeCommand(model, command));
    if (!checked.ok) return { status: "refused", code: checked.error.code, message: checked.error.message.slice(0, 500) };
    const after = checked.model;
    const removed = new Set<string>(checked.removedIds);
    const kidIds = kids.map((kid) => kid.id);
    if (canonicalJson(parent) !== canonicalJson(after.elements[parent.id]) || !removed.has(line.id) || kidIds.some((id) => !removed.has(id))) {
      return { status: "not_checked", message: "The native operation did not retain the exact parent and remove this split. Review the model directly." };
    }
    const rows = references(model, after, new Set(kidIds), line.id, removed);
    return {
      status: "would_rejoin", snapshot: { modelId: model.modelId, revision: model.revision },
      parent: { id: parent.id, name: parent.name, number: parent.number, levelId: parent.levelId },
      impact: spaceImpact(model, after, [parent.id, ...kidIds]),
      separationLineId: line.id,
      removedChildren: bounded(kidIds, 1_300),
      changedIds: bounded([...checked.changedIds].sort(idOrder), 1_300),
      removedIds: bounded([...removed].sort(idOrder), 1_300),
      createdLoadIds: bounded(checked.changedIds.filter((id) => !model.elements[id] && after.elements[id]?.kind === "load_point").sort(idOrder), 1_300),
      references: { ...bounded(rows, 4_000), left: rows.filter((row) => row.effect === "would_leave_reference").length },
    };
  });
}
