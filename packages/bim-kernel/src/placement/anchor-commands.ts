import { z } from "zod";
import { canonicalJson } from "../canonical";
import { finish, refuse, type ExecuteResult } from "../command-core";
import { lengthText, unitSystemOf } from "../display-units";
import { PLACEMENT_ANCHORS_FEATURE } from "../contract-features";
import { elementCoreWritable, peerReads } from "../elements/feature";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";
import type { TrackedReader } from "../model";
import { asElementId, type BimElement, type Component, type ElementId } from "../types";
import { ANCHOR_KINDS, MAX_ANCHOR_IDS, anchorCycle, anchorPointOf, holdingPosition, isSupportReference, resolvePlacementAnchor, type PlacementAnchor } from "./anchor";

/**
 * `set_element_anchor` and `set_element_supports`: the two statements about a footing (or any component) that are
 * kept apart. The first says what its position follows; the second says what it is built to carry. See `anchor.ts`.
 */

const id = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);
const mm = z.number().finite().min(-1e7).max(1e7);
const offsets = { dx: mm.optional(), dy: mm.optional() };

const anchorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("free") }).strict(),
  z.object({ kind: z.literal("element"), id, ...offsets }).strict(),
  z.object({ kind: z.literal("centroid"), ids: z.array(id).min(2).max(MAX_ANCHOR_IDS), ...offsets }).strict(),
  z.object({ kind: z.literal("grid_intersection"), gridIds: z.tuple([id, id]), ...offsets }).strict(),
  z.object({ kind: z.literal("grid_offset"), gridId: id, alongMm: mm, offsetMm: mm, ...offsets }).strict(),
]);

export const anchorCommandSchemas = [
  z.object({
    type: z.literal("set_element_anchor"),
    /** The component (a footing, a pedestal) whose position follows the anchor. */
    elementId: id,
    /** What it follows, or null to clear the anchor (it stays where it is). */
    anchor: anchorSchema.nullable(),
    /** Keep it where it stands now: the anchor's eccentric offset is worked out from its position instead of moving it. Not with `dx`/`dy`. */
    holdPosition: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("set_element_supports"),
    elementId: id,
    /** The elements it is built to carry (any class, imported ones included); all of them, replacing the list. Empty clears it. */
    supports: z.array(id).max(MAX_ANCHOR_IDS),
  }),
] as const;

export type AnchorCommand = z.infer<(typeof anchorCommandSchemas)[number]>;

export function isAnchorCommand(command: { readonly type: string }): command is AnchorCommand {
  return command.type === "set_element_anchor" || command.type === "set_element_supports";
}

function component(reader: TrackedReader, elementId: string, what: string): Component {
  const el = reader.get(asElementId(elementId));
  if (el.kind !== "component") refuse("wrong_kind", `${el.id} is a ${el.kind.replace(/_/g, " ")}; ${what} are for components (footings, pedestals and other placed members)`, [el.id]);
  if (!elementCoreWritable() || !peerReads(PLACEMENT_ANCHORS_FEATURE)) refuse("invalid_value", `${el.id} can't take ${what} yet: the model server this model is open on is an older version that doesn't store them. Try again once the server is updated`, [el.id]);
  return el;
}

function checkSources(reader: TrackedReader, self: Component, anchor: PlacementAnchor): void {
  const elements = reader.model.elements;
  const ids: readonly ElementId[] = anchor.kind === "element" ? [anchor.id] : anchor.kind === "centroid" ? anchor.ids : anchor.kind === "grid_intersection" ? anchor.gridIds : anchor.kind === "grid_offset" ? [anchor.gridId] : [];
  if (new Set(ids).size !== ids.length) refuse("invalid_value", `An anchor names each element once; ${ids.join(", ")} repeats one`, [self.id]);
  for (const sourceId of ids) {
    if (sourceId === self.id) refuse("invalid_value", `${self.id} can't be anchored to itself`, [self.id]);
    const el = reader.find(sourceId);
    if (!el || ("deleted" in el && el.deleted)) refuse("element_not_found", `${sourceId} doesn't exist, so ${self.id} can't be anchored to it. An element from a linked model can't be followed; bring it into this model first`, [self.id]);
    if (anchor.kind.startsWith("grid") && el.kind !== "grid") refuse("wrong_kind", `${sourceId} is a ${el.kind.replace(/_/g, " ")}, not a grid line`, [sourceId as ElementId]);
    if ((anchor.kind === "element" || anchor.kind === "centroid") && anchorPointOf(el) === null) {
      refuse("wrong_kind", `${sourceId} is a ${el.kind.replace(/_/g, " ")} with no single plan point to follow; anchor to a grid intersection, or to a point-placed element such as a column`, [sourceId as ElementId]);
    }
  }
  const loop = anchorCycle(elements, self.id, ids, id => reader.find(id));
  if (loop) refuse("invalid_value", `That would make ${self.id} follow something that follows it (${[self.id, ...loop].join(" -> ")}). Break the loop by anchoring one of them to something else or to free`, [self.id]);
}

function withPosition(el: Component, position: { readonly x: number; readonly y: number }): Component {
  return { ...el, position, ...(el.placement?.kind === "point" ? { placement: { ...el.placement, position } } : {}) };
}

export function executeAnchorCommand(reader: TrackedReader, working: Record<string, BimElement>, command: AnchorCommand): ExecuteResult {
  if (command.type === "set_element_supports") {
    const el = component(reader, command.elementId, "supports");
    const list = command.supports;
    if (new Set(list).size !== list.length) refuse("invalid_value", "A support is named once; the list repeats one", [el.id]);
    for (const sid of list) {
      if (sid === el.id) refuse("invalid_value", `${el.id} can't support itself`, [el.id]);
      reader.find(asElementId(sid));
      if (!isSupportReference(reader.model.elements, sid)) refuse("element_not_found", `${sid} isn't an element of this model (or a linked model's element key), so ${el.id} can't be recorded as supporting it`, [el.id]);
    }
    const { supports: _old, ...rest } = el;
    working[el.id] = list.length > 0 ? { ...rest, supports: list as ElementId[] } : rest;
    const edit = { elementId: el.id, field: "supports", value: canonicalJson(list) };
    const summary = list.length > 0 ? `Recorded ${el.id} as supporting ${list.join(", ")}` : `Cleared what ${el.id} supports`;
    return finish(reader, working, [el.id], [edit], () => [{ kind: "field_equals", ...edit }], { summary: [summary] });
  }

  const el = component(reader, command.elementId, "anchors");
  const { anchor: previous, ...rest } = el;
  if (command.anchor === null) {
    if (previous === undefined) refuse("invalid_value", `${el.id} has no anchor to clear`, [el.id]);
    working[el.id] = rest as Component;
    const edit = { elementId: el.id, field: "anchor", value: canonicalJson(null) };
    return finish(reader, working, [el.id], [edit], () => [{ kind: "field_equals", ...edit }], { summary: [`Cleared the anchor of ${el.id}; it stays where it is`] });
  }
  const given = command.anchor as PlacementAnchor;
  if (command.holdPosition && (given.dx !== undefined || given.dy !== undefined)) refuse("invalid_value", "Hold position works the offset out from where the component stands; leave dx and dy out", [el.id]);
  if (given.kind === "free" && command.holdPosition) refuse("invalid_value", "A free anchor follows nothing, so there is no offset to hold", [el.id]);
  if (!(ANCHOR_KINDS as readonly string[]).includes(given.kind)) refuse("invalid_value", `Unknown anchor kind ${given.kind}`, [el.id]);
  if (given.kind !== "free") checkSources(reader, el, given);

  let anchor: PlacementAnchor = given;
  let next: Component = rest as Component;
  if (given.kind !== "free") {
    if (command.holdPosition) {
      const held = holdingPosition(reader.model.elements, given, el.position);
      if (!held.ok) refuse("invalid_value", `${el.id} can't be anchored: ${held.reason}`, [el.id]);
      anchor = held.anchor;
    } else {
      const resolved = resolvePlacementAnchor(reader.model.elements, given);
      if (!resolved.ok) refuse("invalid_value", `${el.id} can't be anchored: ${resolved.reason}`, [el.id]);
      next = withPosition(next, resolved.point);
    }
  }
  working[el.id] = { ...next, anchor } as Component;
  const edit = { elementId: el.id, field: "anchor", value: canonicalJson(anchor) };
  const units = unitSystemOf(reader.model);
  const words = anchor.kind === "free" ? "free (placed by hand)" : anchor.kind === "element" ? `to ${anchor.id}` : anchor.kind === "centroid" ? `to the centroid of ${anchor.ids.join(", ")}` : anchor.kind === "grid_intersection" ? `to the intersection of grid lines ${anchor.gridIds.join(" and ")}` : `${lengthText(anchor.alongMm, units)} along grid line ${anchor.gridId}, ${lengthText(anchor.offsetMm, units)} off it`;
  return finish(reader, working, [el.id], [edit], () => [{ kind: "field_equals", ...edit }], { summary: [`Anchored ${el.id} ${words}${command.holdPosition ? ", where it stands" : ""}`] });
}
