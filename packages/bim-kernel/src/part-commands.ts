import { z } from "zod";
import { PARTS_SAVED_SLIDER_FEATURE, savedSliderStatus, sliderPlacementAt, straightSliderAttachmentSchema } from "./straight-slider";
import { discardBranchChanges, type BranchBase } from "./discard-branch-changes";
import { packParameterByKey } from "./fields/pack-parameters";
import { canonicalJson } from "./canonical";
import { IFC_SET_KIND, sharedKeptSetIds } from "./import/kept-sets";
import { MESH_FILE_KIND, meshFileIdsOf } from "./part-model/mesh-file";
import { unitSystemOf } from "./display-units";
import { round, roundVec } from "./geometry";
import { TrackedReader, openingPosition, requireKind } from "./model";
import { networkOf } from "./network";
import { TranslateWorkingCopy } from "./solver";
import { carryJoinedEndsOfMove } from "./joins/carry";
import { hasOpeningCut, openingCutOf, openingHoleSpan } from "./hosting/rows";
import { translatedFlatLine, translatedPlacement } from "./placement/line-face";
import { draftElements, elementValues, elementsOfKind } from "./store";
import type { PlannedPlacement } from "./placement/types";
import { isAttached, type PlacementAnchor } from "./placement/anchor";
import {
  connectorDispositionSchema,
  disciplineOfCategory,
  instanceValueIssues,
  paramValueSchema,
  partTypeDefinitionSchema,
  partTypeIssues,
  type ConnectorDisposition,
  type ParamDef,
} from "./parts";
import { GLOBAL_PARTITION, disciplineSchema } from "./partition";
import { authoredFieldValue, directTouchedIdsOf, finish, recordDirectTouched, refuse, withReportingSettings, type AuthoredWrite, type ExecuteOk, type ExecuteResult, type IntentPredicate } from "./command-core";
import { elementKindTable, type ElementKindItem, type ElementKindValue } from "./registry/element-kind-point";
import { kindRowOf, storedField, writeKindValue } from "./kinds";
import { describedRecordList, descriptionIndex, descriptionsOf, recordsDescribing } from "./kinds/describes";
import { isEmptyStarterLevel } from "./commands/levels";
import { applyTextReplaces, textReplaceOpsSchema } from "./annotation/text-patch";
import {
  MARK_MAX_LENGTH,
  asElementId,
  readModelSettings,
  type Beam,
  type BimElement,
  type Column,
  type Component,
  type Connection,
  type ElementId,
  type Level,
  type ModelSettings,
  type ModelState,
  type Opening,
  type ParamValue,
  type PartInstance,
  type PartTypeElement,
  type Vec2,
} from "./types";
import type { Changeset } from "./changeset";
import type { MergeWrite } from "./branches/merge-types";
import { RunPropagator, carryConnectedRuns } from "./routing/propagate";
import { refuseShrunkPieces } from "./routing/shrunk-pieces";
import { applyRunDelete, expandOrphanedFittings, planRunDelete, runDependents, runsReferencing } from "./routing/delete";
import { runLabel } from "./routing/validate";
import { organizationUsers } from "./organization/commands";
import { applyServiceDelete, planServiceDelete } from "./connections/delete";
import { withZoneSpaceIds, zoneSpaceIds } from "./spaces/zone-bounds";
import type { Zone } from "./spaces/types";
import { serviceDependents } from "./connections/validate";
import { serviceLinkName, translateThroughNetworks } from "./connections/model";
import { catalogEntryName } from "./catalog/model";
import { adoptPartStarterConnectionType } from "./load-points/adopt-starter";
import { isKernelElementKind } from "./registry/element-kinds";
import { MAX_CURB_MM, PARTS_WALL_FACE_HOST_FEATURE, partHostSchema, partsHostedOn, resolveMovedWallFacePart, linkedWallFrame, wallFaceFrame } from "./spatial";
import { elementCoreWritable, peerReads } from "./elements/feature";
import { documentIndex, documentRestoreRefusal } from "./commands/views";
import { fieldText } from "./fields/resolver";
import { DOCUMENT_FIELDS } from "./document-fields";
import { boundScheduleViewRenames } from "./schedules/bound-view-name";
import { PART_MOUNTS, type PartMount } from "./part-mount";
import { INTAKE_KINDS, INTAKE_LABELS, takesIntake, type IntakeChoice } from "./part-model/intake-hood";
import { onMountingPlane } from "./mounting-plane";
import { PACK_PARAMETER_KEY, resolveConnectors } from "./parts";
import { topTieOf } from "./placement/top-tie";
import { hostedIds } from "./qto/hosted";
import { partTypeFor, retypeParts } from "./part-retype";
import { ELEMENT_ID_MAX_LENGTH } from "./ids";

import { parseContentDigest } from "./authorship/canonical";
import { copyWallFacePartCommandSchema, planWallFacePartCopy, type WallFacePartCopyPlan } from "./part-model/storey-wall-face-copy";
import { elementClass } from "./categories/element";

const idSchema = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);
const vec2Schema = z.object({ x: z.number().finite(), y: z.number().finite() });
const PARAM_NAME = /^[a-z][a-z0-9_]{0,47}$/;

/** Commands that work on any part, in any discipline. */
export const partCommandSchemas = [
  z.object({
    type:z.literal("set_straight_slider"),
    childId:idSchema,
    attachment:straightSliderAttachmentSchema.nullable().describe("The child's saved named slider or null to detach. Does not reposition it."),
  }),
  z.object({
    type:z.literal("park_straight_slider"),
    childId:idSchema,
    at:z.string().min(1).max(48).optional().describe("A named pose; omit to realign the already selected pose."),
  }),
  z.object({
    type: z.literal("place_part"),
    /** Chosen by the sender so a retried request places the same part, not a second one. */
    partId: idSchema,
    typeId: idSchema,
    /** The type's definition, when the model does not have this type yet (it is pinned into the model). */
    partType: partTypeDefinitionSchema.optional(),
    levelId: idSchema,
    /** The discipline it is filed under (a registered id, e.g. an add-on's); default: its category's. */
    discipline: disciplineSchema.optional(),
    /** The area of the level it belongs to, for area loading (default Z1). */
    zone: z.string().min(1).max(40).optional(),
    position: vec2Schema,
    offsetMm: z.number().finite().min(-100_000).max(100_000).optional(),
    rotationDeg: z.number().finite().min(-3600).max(3600).optional(),
    mark: z.string().max(MARK_MAX_LENGTH).optional(),
    values: z.record(z.string().regex(PARAM_NAME), paramValueSchema).optional(),
    /** The slab or roof it stands on (spatial.ts); its height is still offsetMm. */
    host: partHostSchema.optional(),
    /** Curb or rail height between the host and its base, mm. */
    curbMm: z.number().finite().min(0).max(MAX_CURB_MM).optional(),
    /** Turned over or on its side relative to how the type is drawn (part-mount.ts). Absent: as drawn. */
    mount: z.enum(PART_MOUNTS).optional(),
    /** Hood, louver or screen per duct opening, over the type's ("none" takes the type's off). */
    intakes: z.record(z.string().min(1).max(40), z.enum([...INTAKE_KINDS, "none"])).optional(),
    /** Connectors intentionally left unconnected, by connector id. */
    connectorDispositions: z.record(z.string().min(1).max(40), connectorDispositionSchema).optional(),
    /** Place it on this mounting plane: its height is the plane's, and it moves with the plane. Not with offsetMm. */
    planeId: idSchema.optional(),
  }),
  z.object({
    type: z.literal("move_elements"),
    ids: z.array(idSchema).min(1).max(500),
    delta: vec2Schema,
    /** Vertical move relative to their level: parts change height; selected runs and fittings move up or down with them (no plan move with it), and plumb runs they meet stretch. */
    dzMm: z.number().finite().min(-100_000).max(100_000).optional(),
    /** Leave walls (any joined line) joined to what moves where they are (Revit's Disjoin); absent: their joined ends follow. */
    disjoin: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("rotate_elements"),
    ids: z.array(idSchema).min(1).max(500),
    angleDeg: z.number().finite().min(-3600).max(3600),
    /** Pivot in plan; default: the part's own insertion point (one part) or the parts' centroid. */
    about: vec2Schema.optional(),
  }),
  z.object({
    type: z.literal("copy_elements"),
    ids: z.array(idSchema).min(1).max(200),
    /** Ids for the copies, one per source, chosen by the sender (idempotent retries). */
    newIds: z.array(idSchema).min(1).max(200),
    delta: vec2Schema,
  }),
  copyWallFacePartCommandSchema,
  z.object({
    type: z.literal("delete_elements"),
    ids: z.array(idSchema).min(1).max(500),
    /**
     * What happens to things that depend on what you delete:
     * refuse: nothing is deleted and the dependents are listed (zones it serves or that hold it, and records about it, among them);
     * disconnect: connections are cut, zones stop naming it and records about it stay and are listed, other dependents still refuse;
     * cascade: dependents (tags, hosted parts, a type's parts, records about it) are deleted too, connections cut and zones stop naming it.
     */
    policy: z.enum(["refuse", "disconnect", "cascade"]),
  }),
  z.object({
    type: z.literal("set_parameters"),
    id: idSchema,
    /** instance: this part's own values. type: the part type's values, which every instance of it shares. */
    scope: z.enum(["instance", "type"]),
    /** null clears a value back to the type's value or default. */
    /** Type parameter names. A pack parameter (`civil.invert_elevation`) is refused with a pointer: it is set with set_element_values. */
    values: z.record(z.union([z.string().regex(PARAM_NAME), z.string().regex(PACK_PARAMETER_KEY)]), z.union([paramValueSchema, z.null()])).optional(),
    /** Targeted find-and-replace on existing string parameters (schedule cells, notes, serves, sequences) without resending the whole string. */
    textReplace: z.record(z.union([z.string().regex(PARAM_NAME), z.string().regex(PACK_PARAMETER_KEY)]), textReplaceOpsSchema).optional(),
    mark: z.string().max(MARK_MAX_LENGTH).optional(),
    /** Instance scope: turn the part over or onto its side ("as_drawn" puts it back). Disconnect its runs first. */
    mount: z.enum(["as_drawn", ...PART_MOUNTS]).optional(),
    /** Instance scope: hood, louver or screen per duct opening ("none" takes the type's off, null goes back to the type's). */
    intakes: z.record(z.string().min(1).max(40), z.union([z.enum([...INTAKE_KINDS, "none"]), z.null()])).optional(),
    /** Instance scope: connectors intentionally left unconnected (null clears an instance disposition). */
    connectorDispositions: z.record(z.string().min(1).max(40), z.union([connectorDispositionSchema, z.null()])).optional(),
  }),
  z.object({
    type: z.literal("set_part_type"),
    /** What the change does, in words, for the approval card and history. */
    label: z.string().trim().min(1).max(160).optional(),
    partIds: z.array(idSchema).min(1).max(200),
    typeId: idSchema,
    /** The type's definition, when the model does not have this type yet (it is pinned into the model). */
    partType: partTypeDefinitionSchema.optional(),
  }),
  z.object({
    type: z.literal("plan_part"),
    /** Chosen by the sender so a retried request plans the same part, not a second one. */
    partId: idSchema,
    typeId: idSchema,
    /** The type's definition, when the model does not have this type yet (it is pinned into the model). */
    partType: partTypeDefinitionSchema.optional(),
    mark: z.string().max(MARK_MAX_LENGTH).optional(),
    values: z.record(z.string().regex(PARAM_NAME), paramValueSchema).optional(),
    /** The area of the level it belongs to, for area loading (default Z1). */
    zone: z.string().min(1).max(40).optional(),
    /** The level it will probably go on. Not a location: it is not drawn there. */
    levelHint: idSchema.optional(),
    /** The space it serves or will sit in. */
    spaceHint: idSchema.optional(),
    /** The discipline it is filed under (a registered id, e.g. an add-on's); default: its category's. */
    discipline: disciplineSchema.optional(),
    note: z.string().trim().min(1).max(200).optional(),
  }),
  z.object({
    type: z.literal("place_planned_part"),
    partId: idSchema,
    levelId: idSchema,
    position: vec2Schema,
    offsetMm: z.number().finite().min(-100_000).max(100_000).optional(),
    rotationDeg: z.number().finite().min(-3600).max(3600).optional(),
    zone: z.string().min(1).max(40).optional(),
    host: partHostSchema.optional(),
    curbMm: z.number().finite().min(0).max(MAX_CURB_MM).optional(),
    planeId: idSchema.optional(),
  }),
  z.object({
    type: z.literal("unplace_part"),
    partId: idSchema,
    note: z.string().trim().min(1).max(200).optional(),
  }),
  z.object({
    type: z.literal("create_level"),
    levelId: idSchema,
    name: z.string().trim().min(1).max(40),
    elevationMm: z.number().finite().min(-1_000_000).max(1_000_000),
    buildingStory: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("undo"),
    /** The revision to undo: one of your own changes. Undoing an undo is redo. */
    revision: z.number().int().min(1),
  }),
  z.object({
    type: z.literal("discard_branch_changes"),
    /** Elements to take back to Main's version at the branch's start (created → removed, deleted → back with their ids, edited → Main's record). */
    ids: z.array(idSchema).min(1).max(500),
    /** Why, in words, for the approval card and history. */
    reason: z.string().trim().min(1).max(200).optional(),
  }),
] as const;

export const partCommandSchema = z.discriminatedUnion("type", [...partCommandSchemas]);
export type PartCommand = z.infer<typeof partCommandSchema>;

export interface CommandContext {
  /** Committed changesets from the undo target revision onward (undo only). */
  readonly history?: readonly Changeset[];
  /**
   * `discard_branch_changes` only: Main's records and connections at the
   * branch's base for the ids it names, read by the model server. A client can't send it.
   */
  readonly branchBase?: BranchBase;
  /** Who is asking (undo only: you may undo only your own changes). */
  readonly actorId?: string;
  /** The checked actor deciding the command (questions record who asked, answered and replied). */
  readonly actor?: { readonly id: string; readonly name: string; readonly kind: "human" | "agent" };
  /** Now, ISO 8601, from the deciding host (questions stamp their thread records with it). */
  readonly at?: string;
  /**
   * `merge_branch_part` only: the part's records and connections, supplied by
   * the model server after it recomputed the merge. A client can't send them.
   */
  readonly mergeLanding?: MergeLanding;
  /** `import_elements` only: one chunk of a linked model's converted records, from the model server's own conversion (import/apply.ts). */
  readonly importLanding?: { readonly records: readonly BimElement[] };
  /** Exact determination input read by the host after its human publication approval. */
  readonly privateNotePublication?: { readonly revision: number; readonly privateNote: string; readonly publicNote: string };
  /** Explicit determination ids acknowledged/overridden for this command when `model.settings.strictProvenance` is enabled. */
  readonly overrideDeterminationIds?: readonly string[];
}

/** What one merged part writes on Main (the model server's `MainLander`). */
export interface MergeLanding {
  readonly writes: readonly MergeWrite[];
  readonly add: readonly Connection[];
  readonly remove: readonly Connection[];
  /** Optional merged model settings landed alongside or instead of element writes (#828). */
  readonly settings?: ModelSettings;
  /**
   * Writes the receiving line already stores exactly as written (a rebase carrying a branch's own
   * unchanged record): the landing starts from them, so a problem they already had stays open
   * instead of refusing (`landMergePart`).
   */
  readonly asStored?: readonly ElementId[];
}

const NO_INTENTS = (): IntentPredicate[] => [];

function fieldIntents(authored: readonly AuthoredWrite[]): () => IntentPredicate[] {
  return () => authored.map((a) => ({ kind: "field_equals" as const, elementId: a.elementId, field: a.field, value: a.value }));
}

function uniqueIds(ids: readonly string[], what: string): ElementId[] {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) refuse("invalid_value", `${id} is listed twice in the ${what}`, [asElementId(id)]);
    seen.add(id);
  }
  return ids.map(asElementId);
}

function normalizeDeg(deg: number): number {
  const r = round(((deg % 360) + 360) % 360, 6);
  return r === 360 ? 0 : r;
}

function rotateAbout(p: Vec2, about: Vec2, deg: number): Vec2 {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = p.x - about.x;
  const dy = p.y - about.y;
  return roundVec({ x: about.x + dx * c - dy * s, y: about.y + dx * s + dy * c });
}

function label(el: BimElement): string {
  switch (el.kind) {
    case "part":
      return el.mark ? `${el.mark}` : el.id;
    case "part_type":
      return el.definition.typeName;
    case "level":
      return `level ${el.name}`;
    case "tag":
      return `tag ${el.id}`;
    case "dimension":
      return `dimension ${el.id}`;
    case "run_segment":
    case "run_fitting":
      return `the ${runLabel({}, el)}`;
    case "mep_system":
      return `system ${el.name}`;
    case "service_link":
      return serviceLinkName({}, el);
    case "service_catalog":
      return `${el.entry.type.replace(/_/g, " ")} ${catalogEntryName(el.entry)}`;
    default: {
      // An add-on's kind by what its row calls it ("unit RTU-1"); one no add-on here registers, by its stored kind.
      const row = elementKindTable().row(el.kind);
      return `${row ? row.label.toLowerCase() : el.kind.replace(/_/g, " ")} ${el.id}`;
    }
  }
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Parts using a level or a type. Scans the model: only deletes and undo of a level or type need it. */
function partsReferencing(model: ModelState, ids: ReadonlySet<string>): PartInstance[] {
  const out: PartInstance[] = [];
  for (const el of elementValues(model.elements)) {
    if (el.kind === "part" && (ids.has(el.typeId) || ids.has(el.levelId))) out.push(el);
  }
  return out;
}

/** Whether a live element references one of `levelIds` directly, via placement, or via anchor. */
function elementReferencesLevel(el: BimElement, levelIds: ReadonlySet<string>): boolean {
  if (levelIds.size === 0 || el.kind === "level" || el.kind === "view" || el.kind === "sheet") return false;
  if ("levelId" in el && typeof el.levelId === "string" && levelIds.has(el.levelId)) return true;
  if ("placement" in el && el.placement && typeof el.placement === "object") {
    const p = el.placement as { readonly levelId?: unknown; readonly topLevelId?: unknown };
    if (typeof p.levelId === "string" && levelIds.has(p.levelId)) return true;
    if (typeof p.topLevelId === "string" && levelIds.has(p.topLevelId)) return true;
  }
  if ("anchor" in el && el.anchor && typeof el.anchor === "object") {
    const a = el.anchor as { readonly levelId?: unknown };
    if (typeof a.levelId === "string" && levelIds.has(a.levelId)) return true;
  }
  return false;
}

/** Everything held by a level, type or system: parts, runs, and any level-placed or level-tied elements. One pass over the model. */
function membersOf(model: ModelState, ids: ReadonlySet<string>): ElementId[] {
  const all = elementValues(model.elements);
  const levelIds = new Set<string>();
  for (const id of ids) {
    if (model.elements[id]?.kind === "level") levelIds.add(id);
  }
  const seen = new Set<ElementId>();
  for (const p of partsReferencing(model, ids)) seen.add(p.id);
  for (const r of runsReferencing(ids, all)) seen.add(r);
  if (levelIds.size > 0) {
    for (const el of all) {
      if (elementReferencesLevel(el, levelIds)) seen.add(el.id);
    }
  }
  return [...seen];
}

/** A part's hood / louver / screen choices, checked against its type's duct openings. */
function intakeChoices(type: PartTypeElement, asked: Readonly<Record<string, IntakeChoice | null>>, partId: ElementId, current: Readonly<Record<string, IntakeChoice>> = {}): Record<string, IntakeChoice> {
  const connectors = resolveConnectors(type.definition);
  const next: Record<string, IntakeChoice> = { ...current };
  for (const [id, choice] of Object.entries(asked)) {
    const c = connectors.find((x) => x.id === id);
    if (!c) refuse("element_not_found", `${type.definition.typeName} has no connector ${id}; its connectors are ${connectors.map((x) => x.id).join(", ") || "none"}`, [partId]);
    if (choice !== null && choice !== "none" && !takesIntake(c)) refuse("invalid_value", `${c.label} isn't a duct opening to outdoors (outdoor air or exhaust), so it takes no ${INTAKE_LABELS[choice].toLowerCase()}`, [partId]);
    if (choice === null || (choice === "none" && !c.intake)) delete next[id];
    else next[id] = choice;
  }
  return next;
}

/** A part's open-connector dispositions, checked against its type's connectors. */
function connectorDispositionChoices(
  type: PartTypeElement,
  asked: Readonly<Record<string, ConnectorDisposition | null>>,
  partId: ElementId,
  current: Readonly<Record<string, ConnectorDisposition>> = {},
): Record<string, ConnectorDisposition> {
  const connectors = type.definition.connectors;
  const next: Record<string, ConnectorDisposition> = { ...current };
  for (const [id, disp] of Object.entries(asked)) {
    const c = connectors.find((x) => x.id === id);
    if (!c) refuse("element_not_found", `${type.definition.typeName} has no connector ${id}; its connectors are ${connectors.map((x) => x.id).join(", ") || "none"}`, [partId]);
    if (disp === null) {
      delete next[id];
    } else {
      const reason = disp.reason?.trim();
      next[id] = reason ? { status: disp.status, reason } : { status: disp.status };
    }
  }
  return next;
}

/** The height a part placed at `position` on `level` takes: its own, or its mounting plane's. */
function placedHeight(reader: TrackedReader, level: Level, position: Vec2, offsetMm: number | undefined, planeId: string | undefined): number {
  if (planeId === undefined) return offsetMm ?? 0;
  const plane = requireKind(reader.get(asElementId(planeId)), "mounting_plane");
  if (offsetMm !== undefined) refuse("invalid_value", `A part on ${plane.name} takes the plane's height; leave out the height`, [plane.id]);
  if (plane.levelId !== level.id) refuse("invalid_value", `${plane.name} is on another level; place the part on that level`, [plane.id]);
  if (!onMountingPlane(plane, position)) refuse("outside_host", `That point isn't on ${plane.name}; place the part inside its rectangle, or make the plane bigger`, [plane.id]);
  return plane.heightMm;
}

function placePart(model: ModelState, command: Extract<PartCommand, { type: "place_part" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const partId = asElementId(command.partId);
  const typeId = asElementId(command.typeId);
  if (reader.find(partId)) refuse("already_exists", `${command.partId} already exists; choose a new id`, [partId]);
  const working = draftElements(model.elements);
  const touched: ElementId[] = [partId];
  const type = partTypeFor(reader, working, (id) => touched.push(id), command, "place");
  const level = requireKind(reader.get(asElementId(command.levelId)), "level");
  const values = command.values ?? {};
  const bad = instanceValueIssues(type.definition, values)[0];
  if (bad) refuse("invalid_value", `${type.definition.typeName}: ${bad.message}`, [partId]);
  let position = roundVec(command.position);
  let rotationDeg = normalizeDeg(command.rotationDeg ?? 0);
  if (command.host?.kind === "linked_wall_face") {
    ({ position, rotationDeg } = linkedWallFrame(command.host));
  } else if (command.host?.kind === "wall_face") {
    const wall = reader.find(asElementId(command.host.elementId));
    if (wall?.kind !== "wall") refuse("element_not_found", `There is no wall ${command.host.elementId} to mount ${command.mark || "the part"} on`, [partId]);
    const frame = wallFaceFrame(wall, command.host.stationMm, command.host.side, command.host.faceOffsetMm ?? 0);
    position = frame.position;
    rotationDeg = frame.rotationDeg;
  }
  const offsetMm = placedHeight(reader, level, position, command.offsetMm, command.planeId);
  const intakes = intakeChoices(type, command.intakes ?? {}, partId);
  const connectorDispositions = connectorDispositionChoices(type, command.connectorDispositions ?? {}, partId);
  const part: PartInstance = {
    id: partId,
    kind: "part",
    version: 0,
    authoredRev: {},
    partition: { level: level.name, zone: command.zone ?? "Z1", discipline: command.discipline ?? disciplineOfCategory(type.definition.category) },
    typeId,
    levelId: level.id,
    position,
    offsetMm: round(offsetMm),
    rotationDeg,
    mark: command.mark ?? "",
    values,
    ...(command.host ? { host: command.host } : {}),
    ...(command.curbMm ? { curbMm: round(command.curbMm) } : {}),
    ...(command.mount ? { mount: command.mount } : {}),
    ...(Object.keys(intakes).length > 0 ? { intakes } : {}),
    ...(Object.keys(connectorDispositions).length > 0 ? { connectorDispositions } : {}),
    ...(command.planeId !== undefined ? { planeId: asElementId(command.planeId) } : {}),
  };
  if (command.host?.kind === "slab" && reader.find(asElementId(command.host.elementId))?.kind !== "slab") refuse("element_not_found", `There is no slab ${command.host.elementId} to stand ${command.mark || "the part"} on`, [partId]);
  working[partId] = part;
  const authored: AuthoredWrite[] = [{ elementId: partId, field: "position", value: part.position }];
  const adopted = adoptPartStarterConnectionType(reader, working, touched, authored, type.definition.typeValues, values);
  return finish(reader, working, touched, authored, NO_INTENTS, adopted ? { summary: [adopted] } : {});
}

/**
 * A moved door or window whose hole reaches past it (`OPENING_CUT_KEYS`), or that moves into such a hole, may not
 * end up over another opening's hole in its wall: each is clamped to its wall on its own, so moving several together
 * toward a wall's end, or one into its neighbour, could stack them. Pairs where neither hole reaches past its opening
 * are left as before.
 */
function refuseOverlappingHoles(working: Readonly<Record<string, BimElement>>, moved: readonly ElementId[]): void {
  const name = (o: Opening) => `${o.openingType.replace(/_/g, " ")}${o.mark ? ` ${o.mark}` : ""}`;
  for (const id of moved) {
    const el = working[id];
    if (el?.kind !== "opening") continue;
    const hole = openingHoleSpan(el, working);
    for (const otherId of hostedIds(working, el.hostId)) {
      const other = working[otherId];
      if (otherId === id || other?.kind !== "opening" || (!hasOpeningCut(el, working) && !hasOpeningCut(other, working))) continue;
      const o = openingHoleSpan(other, working);
      if (hole.a < o.b && o.a < hole.b && hole.lo < o.hi && o.lo < hole.hi) {
        refuse("invalid_value", `The hole around ${name(el)} would overlap the one around ${name(other)} in this wall; move them less far, or one at a time`, [el.id, other.id]);
      }
    }
  }
}

function moveElements(model: ModelState, command: Extract<PartCommand, { type: "move_elements" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const ids = uniqueIds(command.ids, "move");
  const d = roundVec(command.delta);
  const dz = round(command.dzMm ?? 0);
  const authored: AuthoredWrite[] = [];
  const movedOpenings: ElementId[] = [];
  const p = new TranslateWorkingCopy(reader, authored);
  const runs = new RunPropagator(reader, p.working, p.touched, new Set(ids));
  // Selected run pieces move whole first, so the parts and runs pushed afterwards find them already moved.
  const runIds = ids.filter((id) => {
    const kind = p.current(id).kind;
    return kind === "run_segment" || kind === "run_fitting";
  });
  if (runIds.length > 0) {
    // Up or down (#1377): the selected runs, their fittings and the parts with them move together; what they meet outside
    // the selection follows the usual way (level runs move, plumb runs stretch, fixed parts refuse). A slope is the run's
    // to give, so a move up or down and across at once stays refused.
    if (dz !== 0 && (d.x !== 0 || d.y !== 0)) refuse("unsupported_geometry", "Move runs up or down, or across, not both in one move; move them across first, then change their height", runIds);
    const d3 = { x: d.x, y: d.y, z: dz };
    for (const id of runIds) runs.moveWhole(id, d3);
    for (const id of runIds) runs.pushOutOf(id, d3);
  }
  // Selected walls also move before parts so wall-hosted parts moving alongside their host wall stay seated cleanly.
  const movingWallIds = new Set<string>();
  for (const id of ids) {
    const el = p.current(id);
    if (el.kind !== "wall") continue;
    if (dz !== 0) refuse("unsupported_geometry", `${label(el)} has no height of its own to change; only parts move up and down`, [id]);
    const next = translatedFlatLine(el, d, el.thickness);
    p.set(next);
    movingWallIds.add(id);
    for (const dep of networkOf(model).dependents(el.id)) reader.get(dep);
    authored.push({ elementId: id, field: "start", value: next.start }, { elementId: id, field: "end", value: next.end });
  }
  const workingModel: ModelState = { ...model, elements: p.working };
  const wallFaceAllowed = peerReads(PARTS_WALL_FACE_HOST_FEATURE);
  for (const id of ids) {
    const el = p.current(id);
    if (el.kind === "run_segment" || el.kind === "run_fitting" || el.kind === "wall") continue;
    if (dz !== 0 && el.kind !== "part") refuse("unsupported_geometry", `${label(el)} has no height of its own to change; only parts move up and down`, [id]);
    switch (el.kind) {
      case "part": {
        refusePlanned(el, "moved");
        const rawPos = roundVec({ x: el.position.x + d.x, y: el.position.y + d.y });
        const offsetMm = round(el.offsetMm + dz);
        const movingWithHostWall = el.host?.kind === "wall_face" && movingWallIds.has(el.host.elementId);
        const snapped = movingWithHostWall
          ? { position: rawPos, rotationDeg: el.rotationDeg, host: el.host, changed: false }
          : resolveMovedWallFacePart(workingModel, el, rawPos, {
              wallFaceAllowed,
              baseElements: model.elements,
              overlayWallIds: movingWallIds,
            });
        const position = snapped.position;
        const rotationDeg = snapped.rotationDeg;
        const { host: _prevHost, ...partBase } = el;
        const nextPart: PartInstance = {
          ...partBase,
          position,
          rotationDeg,
          offsetMm,
          ...(snapped.host !== undefined ? { host: snapped.host } : {}),
        };
        p.set(nextPart);
        authored.push({ elementId: id, field: "position", value: position });
        if (rotationDeg !== el.rotationDeg) authored.push({ elementId: id, field: "rotationDeg", value: rotationDeg });
        if (dz !== 0) authored.push({ elementId: id, field: "offsetMm", value: offsetMm });
        const finalDelta = { x: round(position.x - el.position.x), y: round(position.y - el.position.y), z: dz };
        carryConnectedRuns(runs, el, finalDelta);
        break;
      }
      case "opening": {
        // When its host wall is moving in the same drag, the opening rides along automatically.
        if (ids.includes(asElementId(el.hostId))) break;
        const host = reader.get(asElementId(el.hostId));
        if (host.kind !== "wall") refuse("wrong_kind", `${label(el)}'s host isn't a wall`, [id]);
        const dx = host.end.x - host.start.x;
        const dy = host.end.y - host.start.y;
        const len = Math.hypot(dx, dy);
        if (len < 1e-6) break;
        const ux = dx / len;
        const uy = dy / len;
        const nx = -uy;
        const ny = ux;
        const along = d.x * ux + d.y * uy;
        const across = d.x * nx + d.y * ny;
        // Its hole can reach past it (`OPENING_CUT_KEYS`): keep that inside the wall too.
        const cut = openingCutOf(el, p.working);
        const left = el.width / 2 + cut.start;
        const right = el.width / 2 + cut.end;
        // On a short wall centre the whole hole if both 50 mm margins cannot fit.
        const margin = Math.min(50, (len - left - right) / 2);
        const nextOffset = round(Math.max(left + margin, Math.min(len - right - margin, el.offset + along)));
        const nextPos = roundVec(openingPosition(host, nextOffset, el));
        const flipSide = Math.abs(across) > host.thickness * 1.1 && Math.abs(across) > Math.abs(along) * 1.5;
        const currentSide = el.values?.["host.side"] === -1 ? -1 : 1;
        const nextSide: 1 | -1 = flipSide ? (currentSide === -1 ? 1 : -1) : currentSide;
        const nextOpening = {
          ...el,
          offset: nextOffset,
          position: nextPos,
          ...(flipSide ? { values: { ...(el.values ?? {}), "host.side": nextSide } } : {}),
        };
        p.set(nextOpening);
        movedOpenings.push(id);
        // Mark the host wall touched so its opening void and plan poché re-derive cleanly.
        p.touched.add(asElementId(el.hostId));
        authored.push({ elementId: id, field: "offset", value: nextOffset });
        if (flipSide) authored.push({ elementId: id, field: "values.host.side", value: nextSide });
        break;
      }
      case "column":
      case "component": {
        const position = roundVec({ x: el.position.x + d.x, y: el.position.y + d.y });
        // A line, path or area placement is where the piece really is (a strip footing's line); `position` only anchors it.
        const shaped = el.placement !== undefined && el.placement.kind !== "point";
        const moved = d.x !== 0 || d.y !== 0;
        if (shaped && moved && !elementCoreWritable()) refuse("invalid_value", `Moving ${label(el)} requires a server that supports element placements`, [id]);
        const placement = el.placement && elementCoreWritable() ? translatedPlacement(el.placement, d) : el.placement;
        p.set({ ...el, position, ...(placement ? { placement } : {}) });
        if (el.kind === "column") authored.push({ elementId: id, field: "position", value: position });
        break;
      }
      case "beam": {
        if (el.placement && !elementCoreWritable()) refuse("invalid_value", `Moving ${label(el)} requires a server that supports element placements`, [id]);
        // Both ends move by the same amount, so length and direction stay as they were.
        const next = translatedFlatLine(el, d, 0);
        p.set(next);
        authored.push({ elementId: id, field: "start", value: next.start }, { elementId: id, field: "end", value: next.end });
        break;
      }
      default:
        // An add-on's network moves its own elements and what follows them (`translate`, contract 1.10.0).
        if (translateThroughNetworks(p, id, d)) break;
        if (!isKernelElementKind(el.kind) && kindRowOf(el.kind) === undefined) refuse("wrong_kind", `${label(el)} belongs to an add-on that isn't loaded here, so it can't be moved`, [id]);
        refuse("wrong_kind", `${label(el)} can't be moved on its own; it moves with what it is connected to or hosted on`, [id]);
    }
  }
  refuseOverlappingHoles(p.working, movedOpenings);
  // Walls (any joined line) carry the ends joined to them, so corners and tees stay closed.
  if ((d.x !== 0 || d.y !== 0) && command.disjoin !== true) carryJoinedEndsOfMove(model, reader, p.working, p.touched, authored, new Map(ids.map((id) => [id as string, d] as const)));
  // A plumb piece outside the selection that a move up or down shortened must stay at least its shortest straight piece.
  if (dz !== 0 && runIds.length > 0) refuseShrunkPieces(model, p.working, p.touched, new Set<string>(ids));
  return finish(reader, p.working, p.touched, authored, fieldIntents(authored));
}


function rotateElements(model: ModelState, command: Extract<PartCommand, { type: "rotate_elements" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const ids = uniqueIds(command.ids, "rotation");
  const parts = ids.map((id) => {
    const el = reader.get(id);
    if (el.kind !== "part") refuse("wrong_kind", `${label(el)} can't be rotated yet; rotation works on placed parts`, [id]);
    refusePlanned(el, "rotated");
    if (el.links && Object.keys(el.links).length > 0) refuse("anchored_would_move", `${label(el)} has runs connected to it; disconnect them before rotating it`, [id]);
    return el;
  });
  const about =
    command.about ??
    (parts.length === 1 && parts[0]
      ? parts[0].position
      : { x: parts.reduce((s, q) => s + q.position.x, 0) / parts.length, y: parts.reduce((s, q) => s + q.position.y, 0) / parts.length });
  const working = draftElements(model.elements);
  const authored: AuthoredWrite[] = [];
  for (const part of parts) {
    const position = rotateAbout(part.position, about, command.angleDeg);
    const rotationDeg = normalizeDeg(part.rotationDeg + command.angleDeg);
    working[part.id] = { ...part, position, rotationDeg };
    authored.push({ elementId: part.id, field: "position", value: position }, { elementId: part.id, field: "rotationDeg", value: rotationDeg });
  }
  return finish(reader, working, ids, authored, fieldIntents(authored));
}

function copyWallFacePart(model: ModelState, command: Extract<PartCommand, { type: "copy_wall_face_part_to_storey" }>): ExecuteResult {
  if (model.modelId !== command.expected.modelId || model.revision !== command.expected.revision) {
    return { ok: false, error: { code: "stale_base", message: "The saved model or revision changed. Review the mounted-part copy again.", elementIds: [] } };
  }
  const plan = planWallFacePartCopy(model, command.selection, { algorithm: parseContentDigest(command.reviewDigest)?.alg });
  if (!plan.ok) return plan;
  if (plan.reviewDigest !== command.reviewDigest) return { ok: false, error: { code: "conflict",
    message: "The selected part, destination or copy ID no longer matches the reviewed remap.", elementIds: [] } };
  return placeWallFacePartCopy(model, plan);
}

/** Place a planned wall-face copy and check it landed as one isolated part. An add-on that copies more with it runs this as its first step. */
export function placeWallFacePartCopy(model: ModelState, plan: WallFacePartCopyPlan): ExecuteResult {
  const placed = placePart(model, plan.place);
  if (!placed.ok) return placed;
  const { copyId, sourcePartId, sharedTypeId, targetLevelId } = plan.basis.remap;
  const created = placed.model.elements[copyId], source = model.elements[sourcePartId];
  if (placed.changedIds.length !== 1 || placed.changedIds[0] !== copyId || placed.removedIds.length ||
    placed.addedConnections.length || placed.removedConnections.length || created?.kind !== "part" || source?.kind !== "part" ||
    created.typeId !== sharedTypeId || created.levelId !== targetLevelId || created.mark || Object.keys(created.values).length ||
    created.groupId || created.phaseCreated || created.phaseDemolished || created.links || created.served || created.feeds ||
    canonicalJson(created.host) !== canonicalJson(plan.place.host) || canonicalJson(created.position) !== canonicalJson(plan.basis.position) ||
    created.rotationDeg !== plan.basis.rotationDeg || created.offsetMm !== plan.basis.offsetMm ||
    elementClass(placed.model.elements, created) !== elementClass(model.elements, source)) {
    refuse("unsupported_geometry", "The copy would not land as one isolated, exact mounted part. Nothing was copied.");
  }
  return placed;
}

/** A copy is connected to nothing and on no circuit, so it also drops the typed text that stands in for those links. */
export function unlinkedCopyValues(values: PartInstance["values"]): PartInstance["values"] {
  const { circuit: _circuit, fed_from: _fedFrom, ...rest } = values;
  return rest;
}

/** Keep only declared references to elements in the same paste. Never infer a link from a label or free-form JSON. */
function copiedValues(values: Readonly<Record<string, ParamValue>>, idMap: ReadonlyMap<string, ElementId>): Record<string, ParamValue> {
  const parameters = packParameterByKey();
  const out: Record<string, ParamValue> = {};
  for (const [key, value] of Object.entries(values)) {
    if (key === "mark") continue;
    const reference = parameters.get(key)?.copyReference;
    if (!reference) {
      out[key] = value;
      continue;
    }
    if (typeof value !== "string") continue;
    if (reference === "elementId") {
      const id = idMap.get(value);
      if (id !== undefined) out[key] = id;
      continue;
    }
    // An explicitly declared id list in a structured text parameter can retain some links even if others were omitted.
    let data: unknown;
    try {
      data = JSON.parse(value);
    } catch {
      continue;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) continue;
    const ids: unknown = (data as Record<string, unknown>)[reference.idsIn];
    if (!Array.isArray(ids)) continue;
    const mapped = ids.flatMap((id: unknown) => typeof id === "string" ? idMap.get(id) ?? [] : []);
    if (mapped.length) out[key] = JSON.stringify({ ...data, [reference.idsIn]: mapped });
  }
  return out;
}

/** A component's anchor on its copy: kept only when everything it follows is copied with it. */
function copiedAnchor(anchor: PlacementAnchor, idMap: ReadonlyMap<string, ElementId>): PlacementAnchor | undefined {
  if (!isAttached(anchor)) return undefined;
  const to = (id: ElementId) => idMap.get(id);
  switch (anchor.kind) {
    case "element": {
      const id = to(anchor.id);
      return id && { ...anchor, id };
    }
    case "centroid": {
      const ids = anchor.ids.map(to);
      return ids.every((x): x is ElementId => x !== undefined) ? { ...anchor, ids } : undefined;
    }
    default:
      // Grids aren't copied, so a copy at another spot no longer sits on them.
      return undefined;
  }
}

/**
 * A copy of a beam, column or component `d` away: the same level, offsets,
 * type, section, material and properties. It starts unlocked, with no mark, no
 * source identity (an IFC GlobalId names one element) and only the
 * relationships to elements copied with it.
 */
function copyMember(src: Beam | Column | Component, newId: ElementId, d: Vec2, idMap: ReadonlyMap<string, ElementId>): BimElement {
  if (src.placement && !elementCoreWritable()) refuse("invalid_value", `Copying ${label(src)} requires a server that supports element placements`, [src.id]);
  const { locked: _locked, provenance, values, placement, ...kept } = src;
  const basis = provenance?.basis;
  const base = {
    ...kept,
    id: newId,
    version: 0,
    authoredRev: {},
    ...(basis !== undefined ? { provenance: { basis } } : {}),
    ...(values ? { values: copiedValues(values, idMap) } : {}),
    ...(placement ? { placement: translatedPlacement(placement, d) } : {}),
  };
  const shift = (p: Vec2): Vec2 => roundVec({ x: p.x + d.x, y: p.y + d.y });
  if (base.kind === "beam") {
    // The same move `move_elements` makes, from the source's flat line.
    const line = translatedFlatLine(src as Beam, d, 0);
    return { ...base, start: line.start, end: line.end, ...(line.placement ? { placement: line.placement } : {}) } as Beam;
  }
  if (base.kind === "column") return { ...base, position: shift((src as Column).position) } as Column;
  const { anchor, supports, ...component } = base as Component;
  const nextAnchor = anchor && copiedAnchor(anchor, idMap);
  const nextSupports = supports?.flatMap((id) => idMap.get(id) ?? []);
  return {
    ...component,
    position: shift((src as Component).position),
    ...(nextAnchor ? { anchor: nextAnchor } : {}),
    ...(nextSupports?.length ? { supports: nextSupports } : {}),
  };
}

function copyElements(model: ModelState, command: Extract<PartCommand, { type: "copy_elements" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const ids = uniqueIds(command.ids, "copy");
  const newIds = uniqueIds(command.newIds, "copy's new ids");
  if (newIds.length !== ids.length) refuse("invalid_value", `Give one new id per element copied (${ids.length} elements, ${newIds.length} ids)`);
  const d = roundVec(command.delta);
  const working = draftElements(model.elements);
  const idMap = new Map<string, ElementId>(ids.map((id, i) => [id, newIds[i] as ElementId]));
  ids.forEach((id, i) => {
    const src = reader.get(id);
    const newId = newIds[i] ?? refuse("invalid_value", "Missing new id");
    if (reader.find(newId) || idMap.has(newId)) refuse("already_exists", `${newId} already exists; choose a new id for the copy`, [newId]);
    if (src.kind === "beam" || src.kind === "column" || src.kind === "component") {
      working[newId] = copyMember(src, newId, d, idMap);
      return;
    }
    if (src.kind !== "part") refuse("wrong_kind", `${label(src)} can't be copied yet; copy works on placed parts, beams, columns and components`, [id]);
    const { links: _connected, served: _served, feeds: _feeds, supportedRunId: _support, straightSlider: _slider, ...unconnected } = src;
    const values = unlinkedCopyValues(src.values);
    working[newId] = {
      ...unconnected,
      values,
      id: newId,
      version: 0,
      authoredRev: {},
      position: roundVec({ x: src.position.x + d.x, y: src.position.y + d.y }),
      // Marks identify one part on drawings and schedules; a copy starts without one.
      mark: "",
    };
  });
  return finish(reader, working, newIds, [], NO_INTENTS);
}

interface DeletePlan {
  readonly removed: Set<ElementId>;
  readonly connections: Connection[];
  /** Dependents outside the deleted set, including top ties on a surviving floor. */
  readonly blocking: ElementId[];
}

function planDelete(reader: TrackedReader, requested: readonly ElementId[], policy: "refuse" | "disconnect" | "cascade", descriptions: ReturnType<typeof descriptionIndex>): DeletePlan {
  const model = reader.model;
  const net = networkOf(model);
  const removed = new Set<ElementId>(requested);
  for (const id of requested) reader.get(id);
  const dependentsOf = (id: ElementId): ElementId[] => {
    const el = model.elements[id];
    const out: ElementId[] = [...net.dependents(id)];
    // A record can itself have dependents. Use the same visited set and frontier for all of them.
    if (policy === "cascade") for (const record of descriptions.get(id) ?? []) out.push(record.id);
    // Records hosted on it (openings, hosted items with hostId, branch takeoffs) go with it.
    for (const hosted of hostedIds(model.elements, id)) {
      if (model.elements[hosted]) out.push(asElementId(hosted));
    }
    out.push(...net.hostedTaps(id));
    out.push(...runDependents(el));
    out.push(...serviceDependents(el));
    // A sheet's viewports and notes, and a view's viewport and notes, point at it. (A load point outlives its pipe: it is flagged, not deleted.)
    if (el?.kind === "sheet" || el?.kind === "view") {
      const docs = documentIndex(model);
      if (el.kind === "sheet") {
        for (const vp of docs.viewportsBySheet.get(id) ?? []) out.push(vp.id);
        for (const item of docs.markupsBySheet.get(id) ?? []) out.push(item.id);
      } else {
        const vp = docs.viewportByView.get(id);
        if (vp) out.push(vp.id);
      }
      for (const item of docs.itemsByOwner.get(id) ?? []) out.push(item.id);
    }
    return out;
  };
  // Levels, types and systems hold parts and runs; finding those needs one pass over the model.
  const holders = (set: ReadonlySet<ElementId>): Set<string> =>
    new Set([...set].filter((id) => {
      const k = model.elements[id]?.kind;
      return k === "level" || k === "part_type" || k === "mep_system";
    }));
  const blocking = new Set<ElementId>();
  if (policy === "cascade") {
    let frontier = [...removed];
    let scannedHolders = new Set<string>();
    while (frontier.length > 0) {
      const next: ElementId[] = [];
      for (const id of frontier) {
        for (const dep of dependentsOf(id)) {
          if (!removed.has(dep)) {
            removed.add(dep);
            reader.get(dep);
            next.push(dep);
          }
        }
      }
      const newHolders = new Set([...holders(removed)].filter((h) => !scannedHolders.has(h)));
      if (newHolders.size > 0) {
        for (const member of membersOf(model, newHolders)) {
          if (!removed.has(member)) {
            // A top tie references a level but belongs to its base. Require an explicit
            // choice before removing an element whose base floor will survive.
            const tie = topTieOf(reader.get(member));
            if (tie?.topLevelId && removed.has(tie.topLevelId) && !removed.has(tie.levelId)) {
              blocking.add(member);
              continue;
            }
            removed.add(member);
            next.push(member);
          }
        }
        scannedHolders = new Set([...scannedHolders, ...newHolders]);
      }
      frontier = next;
    }
  } else {
    for (const id of removed) for (const dep of dependentsOf(id)) if (!removed.has(dep)) blocking.add(dep);
    const h = holders(removed);
    if (h.size > 0) for (const member of membersOf(model, h)) if (!removed.has(member)) blocking.add(member);
  }
  // Annotations pointing at a deleted target cannot outlive it (otherwise they render as orphaned "?").
  // They follow the target out on any non-blocking delete rather than blocking removal on refuse/disconnect.
  if (blocking.size === 0) {
    const docs = documentIndex(model);
    for (const id of [...removed]) {
      for (const tag of docs.tagsByElement.get(id) ?? []) {
        if (!removed.has(tag.id)) {
          removed.add(tag.id);
          reader.get(tag.id);
        }
      }
    }
  }
  const connections = new Map<string, Connection>();
  for (const id of removed) for (const c of net.connectionsOf(id)) connections.set(c.id, c);
  return { removed, connections: [...connections.values()], blocking: [...blocking] };
}

/** Zones that stay while their serving unit or one of their member spaces is deleted. */
function zonesNaming(model: ModelState, removed: ReadonlySet<ElementId>): Zone[] {
  return elementsOfKind(model.elements, "zone").filter(
    (z) => !removed.has(z.id) && ((z.servedBy !== undefined && removed.has(z.servedBy)) || zoneSpaceIds(z).some((id) => removed.has(id))),
  );
}

/**
 * A shared imported IFC set (`ifc_set`) goes only once no element that stays names it: deleting it would take the
 * set off every element that does, and out of their IFC export, without a word. Whatever the policy: cascading to
 * the elements would delete walls for a property set. A set no element names any more may go.
 */
function refuseNamedKeptSets(model: ModelState, removed: ReadonlySet<ElementId>): void {
  const sets = [...removed].filter((id) => String(model.elements[id]?.kind) === IFC_SET_KIND);
  if (sets.length === 0) return;
  const going = new Set(sets);
  const naming = elementValues(model.elements).filter((el) => !removed.has(el.id) && sharedKeptSetIds(el).some((id) => going.has(id)));
  if (naming.length === 0) return;
  const names = naming.slice(0, 5).map((el) => label(el));
  const these = sets.length === 1 ? "this set" : "these sets";
  refuse("has_dependents", `Nothing deleted: ${plural(naming.length, "imported element")} (${names.join(", ")}${naming.length > 5 ? ", …" : ""}) still ${naming.length === 1 ? "keeps" : "keep"} ${these} from ${naming.length === 1 ? "its" : "their"} IFC file, and would lose ${sets.length === 1 ? "it" : "them"} from ${naming.length === 1 ? "its" : "their"} data and IFC export. Delete those elements first; once none keeps it, a set may go.`, [...naming.map((el) => el.id), ...sets]);
}

/**
 * A mesh file (`mesh_file`) goes only once no part type that stays names it: its shape would be gone, and the parts
 * of that type would draw nothing. Whatever the policy: cascading would delete a type and its parts for a file record.
 */
function refuseNamedMeshFiles(model: ModelState, removed: ReadonlySet<ElementId>): void {
  const files = [...removed].filter((id) => String(model.elements[id]?.kind) === MESH_FILE_KIND);
  if (files.length === 0) return;
  const going = new Set<string>(files);
  const naming = elementValues(model.elements).filter((el) => !removed.has(el.id) && el.kind === "part_type" && meshFileIdsOf(el.definition).some((id) => going.has(id)));
  if (naming.length === 0) return;
  const names = naming.slice(0, 5).map((el) => label(el));
  refuse("has_dependents", `Nothing deleted: ${plural(naming.length, "part type")} (${names.join(", ")}${naming.length > 5 ? ", …" : ""}) still ${naming.length === 1 ? "takes its" : "take their"} shape from ${files.length === 1 ? "this mesh file" : "these mesh files"}. Delete ${naming.length === 1 ? "that type" : "those types"} first; once none names it, a mesh file may go.`, [...naming.map((el) => el.id), ...files]);
}

function deleteElements(model: ModelState, command: Extract<PartCommand, { type: "delete_elements" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const ids = uniqueIds(command.ids, "delete");
  const descriptions = descriptionIndex(model.elements);
  const plan = planDelete(reader, ids, command.policy, descriptions);
  // The starter Level 1 is the empty model's only floor: it goes once there is another level to draw on.
  for (const id of plan.removed) {
    const el = model.elements[id];
    if (el?.kind !== "level" || !el.starter) continue;
    if (!elementValues(model.elements).some((other) => other.kind === "level" && !plan.removed.has(other.id))) {
      refuse("invalid_value", `${el.name} is the model's only level, and everything is drawn on a level. Add another level first, then delete this one (or rename it)`, [el.id]);
    }
  }
  refuseNamedKeptSets(model, plan.removed);
  refuseNamedMeshFiles(model, plan.removed);
  let runPlan = planRunDelete(reader, plan.removed);
  const servicePlan = planServiceDelete(reader, plan.removed);
  const cutsOutside = [
    ...plan.connections.filter((c) => !plan.removed.has(c.a.elementId) || !plan.removed.has(c.b.elementId)),
    ...runPlan.cuts,
    ...servicePlan.cuts,
  ];
  // Zones that stay but name something going: the unit serving them, or a member space.
  const zoneRefs = zonesNaming(model, plan.removed);
  const described = descriptionsOf(descriptions, plan.removed, new Set(ids));
  const recordRefs = described.filter((el) => !plan.removed.has(el.id));
  if (plan.blocking.length > 0 || (command.policy === "refuse" && (cutsOutside.length > 0 || zoneRefs.length > 0 || recordRefs.length > 0))) {
    const what: string[] = [];
    if (plan.blocking.length > 0) {
      const names = plan.blocking.slice(0, 5).map((id) => label(reader.get(id)));
      what.push(`${plural(plan.blocking.length, "item")} that depend on it (${names.join(", ")}${plan.blocking.length > 5 ? ", …" : ""})`);
    }
    if (command.policy === "refuse" && cutsOutside.length > 0) what.push(plural(cutsOutside.length, "connection"));
    if (command.policy === "refuse" && zoneRefs.length > 0) {
      const names = zoneRefs.slice(0, 5).map((z) => z.name);
      what.push(`${plural(zoneRefs.length, "zone")} that ${zoneRefs.length === 1 ? "names" : "name"} it (${names.join(", ")}${zoneRefs.length > 5 ? ", …" : ""})`);
    }
    if (command.policy === "refuse" && recordRefs.length > 0) {
      what.push(`${plural(recordRefs.length, "record")} that ${recordRefs.length === 1 ? "describes" : "describe"} it (${describedRecordList(recordRefs)})`);
    }
    const options = command.policy === "refuse" ? "Delete them too, or cut the connections and keep the rest" : "Delete them too";
    const zoneIds = command.policy === "refuse" ? [...zoneRefs, ...recordRefs].map((el) => el.id) : [];
    refuse("has_dependents", `Nothing deleted: this would leave ${what.join(" and ")} pointing at nothing. ${options}.`, [...plan.blocking, ...zoneIds, ...ids]);
  }
  const prunedFittings = expandOrphanedFittings(reader, plan.removed, runPlan.cuts);
  if (prunedFittings.length > 0) {
    const docs = documentIndex(model);
    for (const id of prunedFittings) {
      for (const tag of docs.tagsByElement.get(id) ?? []) {
        if (!plan.removed.has(tag.id)) {
          plan.removed.add(tag.id);
          reader.get(tag.id);
        }
      }
    }
    runPlan = planRunDelete(reader, plan.removed);
  }
  const working = draftElements(model.elements);
  for (const id of plan.removed) delete working[id];
  // A sheet that stays no longer lists a deleted view.
  const sheetsTouched: ElementId[] = [];
  for (const id of plan.removed) {
    if (model.elements[id]?.kind !== "view") continue;
    const vp = documentIndex(model).viewportByView.get(id);
    const sheet = vp ? working[vp.sheetId] : undefined;
    if (sheet?.kind !== "sheet" || !sheet.viewIds.includes(id)) continue;
    reader.get(sheet.id);
    working[sheet.id] = { ...sheet, viewIds: sheet.viewIds.filter((v) => !plan.removed.has(v as ElementId)) };
    sheetsTouched.push(sheet.id);
  }
  // Runs: cut links to what stays; cascade caps the run ends it leaves open. Trunks stay whole when a branch goes.
  const runs = applyRunDelete(working, runPlan, command.policy === "cascade");
  const served = applyServiceDelete(reader, working, plan.removed, servicePlan);
  // A zone outlives its serving unit and its member spaces: it stops naming them (refuse stopped above).
  const unservedZones: ElementId[] = [];
  for (const zone of zoneRefs) {
    // Start from the working copy, which earlier steps may already have written to.
    const current = working[zone.id];
    if (current?.kind !== "zone") continue;
    // Record the zone's version in the commit's read set, as the other rewrites above do.
    reader.get(zone.id);
    let next: Zone = current;
    if (next.servedBy && plan.removed.has(next.servedBy)) {
      const { servedBy: _gone, ...rest } = next;
      next = rest;
    }
    const members = zoneSpaceIds(next);
    if (members.some((id) => plan.removed.has(id))) next = withZoneSpaceIds(next, members.filter((id) => !plan.removed.has(id)));
    working[zone.id] = next;
    unservedZones.push(zone.id);
  }
  // Parts that stood on a deleted slab stay where they are; their host now names a slab that is gone.
  const stranded = partsHostedOn(model, plan.removed);
  const recordsGone = described.filter((el) => plan.removed.has(el.id));
  const summary = [
    ...runs.summary,
    ...(prunedFittings.length > 0 ? [`Pruned ${plural(prunedFittings.length, "orphaned fitting")}`] : []),
    ...(unservedZones.length > 0 ? [`${plural(unservedZones.length, "zone")} no longer ${unservedZones.length === 1 ? "names" : "name"} what was deleted`] : []),
    ...(recordRefs.length > 0 ? [`${plural(recordRefs.length, "record")} still ${recordRefs.length === 1 ? "names" : "name"} what was deleted (${describedRecordList(recordRefs)})`] : []),
    ...(recordsGone.length > 0 ? [`Deleted ${plural(recordsGone.length, "record")} that described it (${describedRecordList(recordsGone)})`] : []),
    ...(stranded.length > 0 ? [`${plural(stranded.length, "part")} stood on it and now ${stranded.length === 1 ? "has" : "have"} nothing under ${stranded.length === 1 ? "it" : "them"}`] : []),
  ];
  const done = finish(reader, working, [...runs.touched, ...served, ...sheetsTouched, ...unservedZones], [], NO_INTENTS, { removedIds: [...plan.removed], removedConnections: plan.connections, ...(summary.length > 0 ? { summary } : {}) });
  if (!done.ok || runs.leftOpen.length === 0) return done;
  const withOpen: ExecuteOk = { ...done, leftOpenEnds: runs.leftOpen };
  const direct = directTouchedIdsOf(done);
  return direct ? recordDirectTouched(withOpen, direct) : withOpen;
}

function mergeValues(
  current: Readonly<Record<string, ParamValue>>,
  changes: Readonly<Record<string, ParamValue | null>>,
): Record<string, ParamValue> {
  const next: Record<string, ParamValue> = { ...current };
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return next;
}

/**
 * A schedule view whose name still follows the name its add-on gives a new
 * one is renamed in this same edit when that subject's name changes, so the
 * Views list and the schedule stay one name. A view someone named by hand is
 * not one of these and is left alone.
 */
function renameBoundScheduleViews(reader: TrackedReader, working: Record<string, BimElement>, elementId: ElementId, previousName: string, authored: AuthoredWrite[]): { ids: ElementId[]; summary: string[] } {
  const nextName = fieldText(working, elementId, "name").trim();
  if (!previousName || !nextName || previousName.toLowerCase() === nextName.toLowerCase()) return { ids: [], summary: [] };
  const ids: ElementId[] = [];
  const summary: string[] = [];
  for (const step of boundScheduleViewRenames(working, elementId, previousName)) {
    const seen = reader.find(step.viewId);
    const view = working[step.viewId];
    if (seen?.kind !== "view" || view?.kind !== "view" || view.deleted) continue;
    const from = view.name;
    working[step.viewId] = { ...view, name: step.name };
    authored.push({ elementId: step.viewId, field: DOCUMENT_FIELDS.name, value: step.name });
    ids.push(step.viewId);
    summary.push(`${from} is now ${step.name}`);
  }
  return { ids, summary };
}

function paramLabelFromName(name: string): string {
  const words = name.replace(/_/g, " ").trim();
  return words.length === 0 ? name : words.charAt(0).toUpperCase() + words.slice(1);
}

function compatibleParamDef(def: ParamDef, value: ParamValue): boolean {
  if (def.formula) return false;
  if (typeof value === "number") return def.kind === "number" || def.kind === "length" || def.kind === "angle";
  if (typeof value === "boolean") return def.kind === "boolean";
  return def.kind === "text" || (def.kind === "choice" && (!def.choices || def.choices.includes(value)));
}

function peerTypeParamDef(elements: ModelState["elements"], category: string, name: string, value: ParamValue): ParamDef | null {
  let fallback: ParamDef | null = null;
  for (const pt of elementsOfKind(elements, "part_type")) {
    const found = pt.definition.typeParams.find((p) => p.name === name);
    if (!found || !compatibleParamDef(found, value)) continue;
    const copy: ParamDef = {
      name: found.name,
      label: found.label,
      kind: found.kind,
      ...(found.unit !== undefined ? { unit: found.unit } : {}),
      ...(found.choices !== undefined ? { choices: [...found.choices] } : {}),
      ...(found.min !== undefined ? { min: found.min } : {}),
      ...(found.max !== undefined ? { max: found.max } : {}),
    };
    if (pt.definition.category === category) return copy;
    if (!fallback) fallback = copy;
  }
  return fallback;
}

function inferredTypeParamDef(name: string, value: ParamValue): ParamDef {
  const kind: ParamDef["kind"] = typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "text";
  return { name, label: paramLabelFromName(name), kind };
}

function setParameters(model: ModelState, command: Extract<PartCommand, { type: "set_parameters" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const el = reader.get(asElementId(command.id));
  const rawValues = command.values ?? {};
  const textReplace = command.textReplace ?? {};
  const allKeys = [...Object.keys(rawValues), ...Object.keys(textReplace)];
  const packKey = allKeys.find((k) => PACK_PARAMETER_KEY.test(k));
  if (packKey !== undefined) refuse("invalid_value", `${packKey} is a pack parameter, not one of the part type's; set it with set_element_values`, [el.id]);
  for (const k of Object.keys(textReplace)) {
    if (k in rawValues) refuse("invalid_value", `Pass either values.${k} or textReplace.${k}, not both`, [el.id]);
  }
  if (allKeys.length === 0 && command.mark === undefined && command.mount === undefined && command.intakes === undefined && command.connectorDispositions === undefined) refuse("invalid_value", "Nothing to change: give at least one value");
  const working = draftElements(model.elements);
  const authored: AuthoredWrite[] = [];
  if (command.scope === "type") {
    if (command.mark !== undefined) refuse("invalid_value", "Mark belongs to each part, not its type; change it on the part");
    if (command.mount !== undefined || command.intakes !== undefined || command.connectorDispositions !== undefined) refuse("invalid_value", "Mount, hoods and connector dispositions are set on each part, not its type; change them with scope instance");
    const type = el.kind === "part" ? requireKind(reader.get(el.typeId), "part_type") : requireKind(el, "part_type");
    const changes: Record<string, ParamValue | null> = { ...rawValues };
    for (const [k, ops] of Object.entries(textReplace)) {
      const paramDef = type.definition.typeParams.find((p) => p.name === k);
      const cur = type.definition.typeValues[k] ?? paramDef?.default;
      if (typeof cur !== "string") {
        refuse("invalid_value", `${type.definition.typeName} has no text value for type parameter ${k} to patch`, [type.id]);
      }
      changes[k] = applyTextReplaces(cur, ops, `${type.definition.typeName}.${k}`, [type.id]);
    }
    const typeValues = mergeValues(type.definition.typeValues, changes);
    const known = new Set(type.definition.typeParams.map((p) => p.name));
    let typeParams = type.definition.typeParams;
    for (const name of Object.keys(changes)) {
      if (!known.has(name)) {
        const isInstance = type.definition.instanceParams.some((p) => p.name === name);
        if (isInstance) refuse("invalid_value", `${name} is set on each part, not on the type`, [type.id]);
        const value = changes[name];
        if (value === null || value === undefined) continue;
        const added = peerTypeParamDef(model.elements, type.definition.category, name, value) ?? inferredTypeParamDef(name, value);
        typeParams = [...typeParams, added];
        known.add(name);
      }
    }
    const definition = { ...type.definition, ...(typeParams !== type.definition.typeParams ? { typeParams } : {}), typeValues };
    const first = partTypeIssues(definition, unitSystemOf(model))[0];
    if (first) refuse("invalid_value", `${definition.typeName}: ${first.message}`, [type.id]);
    working[type.id] = { ...type, definition };
    for (const name of Object.keys(changes)) {
      const v = typeValues[name];
      if (v !== undefined) authored.push({ elementId: type.id, field: `typeValues.${name}`, value: v });
    }
    return finish(reader, working, [type.id], authored, fieldIntents(authored));
  }
  if ((command.mount !== undefined || command.intakes !== undefined || command.connectorDispositions !== undefined) && el.kind !== "part") refuse("wrong_kind", `${label(el)} isn't a placed part, so it has no mount, hood or connector disposition to set`, [el.id]);
  switch (el.kind) {
    case "part": {
      const type = requireKind(reader.get(el.typeId), "part_type");
      const changes: Record<string, ParamValue | null> = { ...rawValues };
      for (const [k, ops] of Object.entries(textReplace)) {
        const paramDef = type.definition.instanceParams.find((p) => p.name === k);
        const cur = el.values[k] ?? type.definition.typeValues[k] ?? paramDef?.default;
        if (typeof cur !== "string") {
          refuse("invalid_value", `${el.mark || type.definition.typeName} has no text value for parameter ${k} to patch`, [el.id]);
        }
        changes[k] = applyTextReplaces(cur, ops, `${el.mark || el.id}.${k}`, [el.id]);
      }
      const values = mergeValues(el.values, changes);
      const bad = instanceValueIssues(type.definition, values)[0];
      if (bad) refuse("invalid_value", `${el.mark || type.definition.typeName}: ${bad.message}`, [el.id]);
      let next: PartInstance = { ...el, values, ...(command.mark !== undefined ? { mark: command.mark } : {}) };
      const mount: PartMount | undefined = command.mount === "as_drawn" ? undefined : (command.mount ?? el.mount);
      if (command.mount !== undefined && mount !== el.mount) {
        if (el.links && Object.keys(el.links).length > 0) refuse("anchored_would_move", `${label(el)} has runs connected to it; turning it moves its connectors, so disconnect them first`, [el.id]);
        const { mount: _was, ...rest } = next;
        next = mount ? { ...rest, mount } : rest;
        authored.push({ elementId: el.id, field: "mount", value: mount ?? "as_drawn" });
      }
      if (command.intakes !== undefined) {
        const intakes = intakeChoices(type, command.intakes, el.id, el.intakes);
        const { intakes: _was, ...rest } = next;
        next = Object.keys(intakes).length > 0 ? { ...rest, intakes } : rest;
        authored.push({ elementId: el.id, field: "intakes", value: canonicalJson(next.intakes ?? null) });
      }
      if (command.connectorDispositions !== undefined) {
        const connectorDispositions = connectorDispositionChoices(type, command.connectorDispositions, el.id, el.connectorDispositions);
        const { connectorDispositions: _was, ...rest } = next;
        next = Object.keys(connectorDispositions).length > 0 ? { ...rest, connectorDispositions } : rest;
        authored.push({ elementId: el.id, field: "connectorDispositions", value: canonicalJson(next.connectorDispositions ?? null) });
      }
      const previousName = fieldText(model.elements, el.id, "name").trim();
      working[el.id] = next;
      for (const name of Object.keys(changes)) {
        const v = values[name];
        if (v !== undefined) authored.push({ elementId: el.id, field: `values.${name}`, value: v });
      }
      if (command.mark !== undefined) authored.push({ elementId: el.id, field: "mark", value: command.mark });
      const followed = renameBoundScheduleViews(reader, working, el.id, previousName, authored);
      return finish(reader, working, [el.id, ...followed.ids], authored, fieldIntents(authored), followed.summary.length > 0 ? { summary: followed.summary } : {});
    }
    default: {
      // A kind an add-on owns (a leaf or a unit of the original connected network): its own values and a mark, through the same command as any part.
      if (Object.keys(textReplace).length > 0) refuse("invalid_value", `${label(el)} has no text parameters to patch here`, [el.id]);
      const row = elementKindTable().row(el.kind);
      if (!row?.values?.length || !("mark" in el) || typeof el.mark !== "string") return refuse("wrong_kind", `${label(el)} has no parameters to set here`, [el.id]);
      return setKindValues(reader, working, el, row, rawValues, command.mark, authored);
    }
  }
}

function withArticle(words: string): string {
  return `${/^[aeiou]/i.test(words) ? "an" : "a"} ${words}`;
}

/** Set an add-on-owned kind's own values (by their stored name or key) and its mark, refused in words when the kind keeps no such value or a person doesn't set it. */
function setKindValues(reader: TrackedReader, working: Record<string, BimElement>, el: BimElement, row: ElementKindItem, changes: Readonly<Record<string, ParamValue | null>>, mark: string | undefined, authored: AuthoredWrite[]): ExecuteResult {
  const values = row.values ?? [];
  const settable = values.filter((v) => v.authored);
  const kindWords = row.label.toLowerCase();
  const nameOf = (v: ElementKindValue) => v.stored ?? v.key;
  if (settable.length === 0) {
    if (Object.keys(changes).length > 0) refuse("invalid_value", `This ${kindWords}'s ${(values[0]?.label ?? "value").toLowerCase()} comes from what it serves; only its mark can be set`, [el.id]);
    const current = storedField(el, "mark");
    const next = mark ?? (typeof current === "string" ? current : "");
    working[el.id] = Object.assign({}, el, { mark: next });
    authored.push({ elementId: el.id, field: "mark", value: next });
    return finish(reader, working, [el.id], authored, fieldIntents(authored));
  }
  const byName = new Map<string, ElementKindValue>(settable.flatMap((v) => [[nameOf(v), v] as const, [v.key, v] as const]));
  const extra = Object.keys(changes).filter((k) => !byName.has(k));
  if (extra.length > 0) refuse("invalid_value", `This ${kindWords} has only ${settable.map((v) => `${withArticle(v.label.toLowerCase())} (${nameOf(v)})`).join(", ")} value and a mark; ${extra.join(", ")} can't be set`, [el.id]);
  let next: BimElement = el;
  for (const [name, value] of Object.entries(changes)) {
    const spec = byName.get(name);
    if (!spec) continue;
    const inRange = typeof value === "number" && (spec.min === undefined || value >= spec.min) && (spec.max === undefined || value <= spec.max);
    if (!inRange) refuse("invalid_value", spec.min !== undefined && spec.max !== undefined ? `${spec.label} must be a number from ${spec.min} to ${spec.max} ${spec.unit}` : `${spec.label} must be a number`, [el.id]);
    if (typeof value !== "number") continue;
    next = writeKindValue(next, spec, value);
    authored.push({ elementId: el.id, field: nameOf(spec), value });
  }
  if (mark !== undefined) {
    next = Object.assign({}, next, { mark });
    authored.push({ elementId: el.id, field: "mark", value: mark });
  }
  working[el.id] = next;
  return finish(reader, working, [el.id], authored, fieldIntents(authored));
}

/** The level a planned part's placeholder fields name: its hint, else the lowest level. Old readers then see a real level. */
function placeholderLevel(reader: TrackedReader, hint: string | undefined): Level {
  if (hint !== undefined) {
    const el = reader.find(asElementId(hint));
    if (el?.kind !== "level") refuse("element_not_found", `There is no level ${hint} to plan it for; pick one of the model's levels or leave the level out`, [asElementId(hint)]);
    return el;
  }
  let lowest: Level | undefined;
  for (const level of elementsOfKind(reader.model.elements, "level")) if (!lowest || level.elevationMm < lowest.elevationMm) lowest = level;
  if (!lowest) refuse("element_not_found", "This model has no levels yet; add a level first so the planned part has a floor to go on later");
  reader.get(lowest.id);
  return lowest;
}

function planPart(model: ModelState, command: Extract<PartCommand, { type: "plan_part" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const partId = asElementId(command.partId);
  if (reader.find(partId)) refuse("already_exists", `${command.partId} already exists; choose a new id`, [partId]);
  const working = draftElements(model.elements);
  const touched: ElementId[] = [partId];
  const type = partTypeFor(reader, working, (id) => touched.push(id), command, "plan");
  const values = command.values ?? {};
  const bad = instanceValueIssues(type.definition, values)[0];
  if (bad) refuse("invalid_value", `${type.definition.typeName}: ${bad.message}`, [partId]);
  const level = placeholderLevel(reader, command.levelHint);
  if (command.spaceHint !== undefined && reader.find(asElementId(command.spaceHint))?.kind !== "space") {
    refuse("element_not_found", `There is no space ${command.spaceHint}; pick one of the model's spaces or leave the space out`, [asElementId(command.spaceHint)]);
  }
  const planned: PlannedPlacement = {
    ...(command.levelHint !== undefined ? { levelHint: level.id } : {}),
    ...(command.spaceHint !== undefined ? { spaceHint: asElementId(command.spaceHint) } : {}),
    ...(command.note !== undefined ? { note: command.note } : {}),
  };
  const part: PartInstance = {
    id: partId,
    kind: "part",
    version: 0,
    authoredRev: {},
    partition: { level: level.name, zone: command.zone ?? "Z1", discipline: command.discipline ?? disciplineOfCategory(type.definition.category) },
    typeId: type.id,
    // Placeholders (placement/types.ts): no geometry consumer reads these while `planned` is set.
    levelId: level.id,
    position: { x: 0, y: 0 },
    offsetMm: 0,
    rotationDeg: 0,
    mark: command.mark ?? "",
    values,
    planned,
  };
  working[partId] = part;
  const authored: AuthoredWrite[] = [];
  const adopted = adoptPartStarterConnectionType(reader, working, touched, authored, type.definition.typeValues, values);
  return finish(reader, working, touched, authored, NO_INTENTS, adopted ? { summary: [adopted] } : {});
}

function placePlannedPart(model: ModelState, command: Extract<PartCommand, { type: "place_planned_part" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const part = requireKind(reader.get(asElementId(command.partId)), "part");
  if (part.planned === undefined) refuse("invalid_value", `${label(part)} is already placed; move it instead`, [part.id]);
  const level = requireKind(reader.get(asElementId(command.levelId)), "level");
  let position = roundVec(command.position);
  let rotationDeg = normalizeDeg(command.rotationDeg ?? 0);
  if (command.host?.kind === "linked_wall_face") {
    ({ position, rotationDeg } = linkedWallFrame(command.host));
  } else if (command.host?.kind === "wall_face") {
    const wall = reader.find(asElementId(command.host.elementId));
    if (wall?.kind !== "wall") refuse("element_not_found", `There is no wall ${command.host.elementId} to mount ${part.mark || "the part"} on`, [part.id]);
    const frame = wallFaceFrame(wall, command.host.stationMm, command.host.side, command.host.faceOffsetMm ?? 0);
    position = frame.position;
    rotationDeg = frame.rotationDeg;
  }
  const offsetMm = placedHeight(reader, level, position, command.offsetMm, command.planeId);
  if (command.host?.kind === "slab" && reader.find(asElementId(command.host.elementId))?.kind !== "slab") refuse("element_not_found", `There is no slab ${command.host.elementId} to stand ${part.mark || "the part"} on`, [part.id]);
  // Everything that points at it (circuits, served-from links, schedules) keeps working: same id, same links.
  const { planned: _planned, host: _host, planeId: _plane, curbMm: _curb, ...kept } = part;
  const curbMm = command.curbMm ?? part.curbMm;
  const placed: PartInstance = {
    ...kept,
    partition: { level: level.name, zone: command.zone ?? part.partition?.zone ?? "Z1", discipline: part.partition?.discipline ?? disciplineOfCategory(requireKind(reader.get(part.typeId), "part_type").definition.category) },
    levelId: level.id,
    position,
    offsetMm: round(offsetMm),
    rotationDeg,
    ...(command.host ? { host: command.host } : {}),
    ...(curbMm ? { curbMm: round(curbMm) } : {}),
    ...(command.planeId !== undefined ? { planeId: asElementId(command.planeId) } : {}),
  };
  const working = draftElements(model.elements);
  working[part.id] = placed;
  const authored: AuthoredWrite[] = [{ elementId: part.id, field: "position", value: placed.position }];
  return finish(reader, working, [part.id], authored, NO_INTENTS);
}

function unplacePart(model: ModelState, command: Extract<PartCommand, { type: "unplace_part" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const part = requireKind(reader.get(asElementId(command.partId)), "part");
  if (part.planned !== undefined) refuse("invalid_value", `${label(part)} isn't placed yet, so there is nothing to take off the drawing`, [part.id]);
  const runs = Object.keys(part.links ?? {}).length;
  if (runs > 0) refuse("anchored_would_move", `${label(part)} has ${plural(runs, "run")} connected to it; disconnect ${runs === 1 ? "it" : "them"} first. Its circuits and served-from links stay either way`, [part.id]);
  // Placement-only facts go; circuits, served-from links, values and mark stay.
  const { host: _host, planeId: _plane, links: _links, ...kept } = part;
  const planned: PlannedPlacement = { levelHint: part.levelId, ...(command.note !== undefined ? { note: command.note } : {}) };
  const working = draftElements(model.elements);
  working[part.id] = { ...kept, position: { x: 0, y: 0 }, offsetMm: 0, rotationDeg: 0, planned };
  return finish(reader, working, [part.id], [], NO_INTENTS);
}

/** Moving, turning or copying needs a location; a planned part has none yet. */
function refusePlanned(el: BimElement, verb: string): void {
  if (el.kind === "part" && el.planned !== undefined) refuse("invalid_value", `${label(el)} isn't placed yet, so it can't be ${verb}; place it first (Not placed yet › Place)`, [el.id]);
}

function createLevel(model: ModelState, command: Extract<PartCommand, { type: "create_level" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const levelId = asElementId(command.levelId);
  if (reader.find(levelId)) refuse("already_exists", `${command.levelId} already exists; choose a new id`, [levelId]);
  // An empty starter level is a stand-in: a level made with its name replaces it, as the architect's levels do.
  let replaced: ElementId | null = null;
  for (const el of elementValues(model.elements)) {
    if (el.kind === "level" && el.name.toLowerCase() === command.name.toLowerCase()) {
      reader.get(el.id);
      if (isEmptyStarterLevel(model, el)) {
        replaced = el.id;
        continue;
      }
      refuse("already_exists", `There is already a level named ${el.name}`, [el.id]);
    }
  }
  const level: Level = {
    id: levelId,
    kind: "level",
    version: 0,
    authoredRev: {},
    partition: GLOBAL_PARTITION,
    name: command.name,
    elevationMm: round(command.elevationMm),
    ...(command.buildingStory !== undefined ? { buildingStory: command.buildingStory } : {}),
  };
  const working = draftElements(model.elements);
  working[levelId] = level;
  if (replaced === null) return finish(reader, working, [levelId], [], NO_INTENTS);
  delete working[replaced];
  return finish(reader, working, [levelId], [], NO_INTENTS, { removedIds: [replaced], summary: [`${command.name} replaces the empty starter level`] });
}

function touchedBy(cs: Changeset): ElementId[] {
  return [...cs.elements.map((el) => el.id), ...(cs.removedIds ?? [])];
}

/**
 * The changesets after `revision` whose effect still stands. A later change
 * that a standing undo has since undone, and that undo itself, cancel out
 * (undo, undo walks back in order); a redo (an undo of an undo) stands again.
 * An undo of `revision` itself or of anything before it is never cancelled.
 */
function standingSince(history: readonly Changeset[], revision: number): { standing: Changeset[]; cancelled: Set<number> } {
  const later = history.filter((cs) => cs.revision > revision).sort((a, b) => b.revision - a.revision);
  const cancelled = new Set<number>();
  const standing: Changeset[] = [];
  for (const cs of later) {
    if (cancelled.has(cs.revision)) continue;
    if (cs.command.type === "undo" && cs.command.revision > revision) {
      cancelled.add(cs.command.revision);
      continue;
    }
    standing.push(cs);
  }
  return { standing, cancelled };
}

/** Revisions canceled by a standing undo. Undoing an undo reinstates the original revision. */
export function undoneRevisions(history: readonly Changeset[]): ReadonlySet<number> {
  return standingSince(history, 0).cancelled;
}

function changedSettingsKeys(change: Changeset): string[] {
  if (!change.settings || !change.beforeSettings) return [];
  const before = new Map(Object.entries(change.beforeSettings));
  const after = new Map(Object.entries(change.settings));
  return [...new Set([...before.keys(), ...after.keys()])].filter((key) => {
    const prior: unknown = before.get(key);
    const next: unknown = after.get(key);
    // Pin arrays in the two snapshots may not share identity after storage.
    return prior !== next && JSON.stringify(prior) !== JSON.stringify(next);
  });
}

/**
 * Collaborative undo: apply the inverse of one of your own changes against the
 * current revision. Refused, and nothing changes, when anyone has changed any
 * of the same elements or settings since.
 */
function undo(model: ModelState, command: Extract<PartCommand, { type: "undo" }>, context: CommandContext): ExecuteResult {
  const reader = new TrackedReader(model);
  const history = context.history ?? [];
  const target = history.find((cs) => cs.revision === command.revision);
  if (!target) refuse("undo_refused", `Revision ${command.revision} is not in the recent history, so it can't be undone here`);
  if (context.actorId !== undefined && target.actor.id !== context.actorId) {
    refuse("undo_refused", `You can only undo your own changes; ${target.actor.name} made revision ${target.revision}`);
  }
  const before = target.before;
  if (!before) refuse("undo_refused", `Revision ${target.revision} was saved before undo was available, so it can't be undone`);
  const affected = new Set(Object.keys(before));
  const settingsKeys = new Set(changedSettingsKeys(target));
  for (const cs of standingSince(history, target.revision).standing) {
    if (settingsKeys.size > 0 && changedSettingsKeys(cs).some((key) => settingsKeys.has(key))) {
      refuse("undo_refused", `Model settings changed again in revision ${cs.revision}; undo that change first`);
    }
    const overlap = touchedBy(cs).filter((id) => affected.has(id));
    if (overlap.length === 0) continue;
    const message =
      cs.actor.id === target.actor.id
        ? `You changed this again in revision ${cs.revision}; undo that first`
        : `${cs.actor.name} changed this since (revision ${cs.revision}); undo would overwrite their work`;
    refuse("undo_refused", message, overlap);
  }
  const working = draftElements(model.elements);
  const removed: ElementId[] = [];
  const restored: ElementId[] = [];
  for (const [rawId, prior] of Object.entries(before)) {
    const id = asElementId(rawId);
    if (prior === null) {
      if (reader.find(id)) {
        delete working[id];
        removed.push(id);
      }
      continue;
    }
    const refusal = documentRestoreRefusal(prior, reader.find(id));
    if (refusal) refuse("undo_refused", refusal, [id]);
    working[id] = prior;
    restored.push(id);
  }
  // A type or level this change created may since be used by someone else's part.
  const holders = new Set(removed.filter((id) => {
    const k = model.elements[id]?.kind;
    return k === "level" || k === "part_type" || k === "mep_system";
  }));
  if (holders.size > 0) {
    // Test the restored model: a part may stop using the type as part of this undo.
    const users = membersOf({ ...model, elements: working }, holders);
    if (users.length > 0) {
      const parts = users.filter((id) => model.elements[id]?.kind === "part").length;
      const runs = users.length - parts;
      const who = [parts > 0 ? plural(parts, "other part") : "", runs > 0 ? plural(runs, "run piece") : ""].filter(Boolean).join(" and ");
      refuse("undo_refused", `${who} now ${users.length === 1 ? "uses" : "use"} what this change added; undo would leave them without it`, users);
    }
  }
  const organizationHolders = organizationUsers(model, removed);
  if (organizationHolders.length > 0) {
    refuse("undo_refused", `${plural(organizationHolders.length, "element or view", "elements or views")} now use${organizationHolders.length === 1 ? "s" : ""} the group, phase or filter this change added; undo would leave them without it`, organizationHolders.slice(0, 50));
  }
  const records = recordsDescribing(working, new Set(removed));
  if (records.length > 0) {
    refuse("undo_refused", `${plural(records.length, "record")} added since ${records.length === 1 ? "describes" : "describe"} what this change added (${describedRecordList(records)}); undo or delete ${records.length === 1 ? "it" : "them"} first`, records.slice(0, 50).map((el) => el.id));
  }
  const authored: AuthoredWrite[] = [];
  for (const w of target.authored) {
    const el = working[w.elementId];
    const value = el ? authoredFieldValue(el, w.field) : undefined;
    if (el && value !== undefined) authored.push({ elementId: w.elementId, field: w.field, value });
  }
  const result = finish(reader, working, restored, authored, fieldIntents(authored), {
    removedIds: removed,
    restoredIds: restored,
    removedConnections: target.addedConnections ?? [],
    addedConnections: target.removedConnections ?? [],
  });
  if (result.ok && target.beforeSettings) {
    // Older history may only carry the before snapshot. New records restore
    // only the setting keys this revision changed.
    const settings = !target.settings ? target.beforeSettings : readModelSettings(Object.fromEntries([
      ...Object.entries(result.model.settings).filter(([key]) => !settingsKeys.has(key)),
      ...Object.entries(target.beforeSettings).filter(([key]) => settingsKeys.has(key)),
    ]));
    return target.settings && [...settingsKeys].every((key) => key === "unitSystem" || key === "strictProvenance")
      ? withReportingSettings(result, settings)
      : { ...result, model: { ...result.model, settings } };
  }
  return result;
}

/**
 * Point placed parts at another part type. Placement, mark and connections
 * stay. The new type brings its geometry, its parameters and the diagram
 * symbol its family name draws.
 */
function setPartType(model: ModelState, command: Extract<PartCommand, { type: "set_part_type" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const ids = uniqueIds(command.partIds, "type change");
  const working = draftElements(model.elements);
  const touched: ElementId[] = [];
  const touch = (id: ElementId) => touched.push(id);
  const type = partTypeFor(reader, working, touch, command, "use");
  const parts: PartInstance[] = [];
  for (const id of ids) {
    const el = reader.get(id);
    if (el.kind !== "part") refuse("invalid_value", `${id} is not a part`, [id]);
    parts.push(el);
  }
  const changing = retypeParts(reader, working, touch, parts, type);
  if (changing.length === 0) refuse("invalid_value", `${parts.length === 1 ? (parts[0]?.mark || "This part") : "These parts"} already ${parts.length === 1 ? "is" : "are"} ${type.definition.typeName}`);
  const who = changing.length === 1 ? (changing[0]?.mark || "1 part") : `${changing.length} parts`;
  return finish(reader, working, touched, [], NO_INTENTS, { summary: [`Changed ${who} to ${type.definition.familyName}, ${type.definition.typeName}`] });
}

/** Track the placement dependencies used to name/resolve an explicit authored layout operation. */
function trackSliderOwners(reader: TrackedReader, child: PartInstance, parentId: string): void {
  const parent = reader.find(asElementId(parentId));
  reader.find(child.typeId);
  reader.find(child.levelId);
  if (parent?.kind === "part") {
    reader.find(parent.typeId);
    reader.find(parent.levelId);
  }
}

function setStraightSlider(model: ModelState, command: Extract<PartCommand,{type:"set_straight_slider"}>): ExecuteResult {
  const reader = new TrackedReader(model);
  const child = requireKind(reader.get(asElementId(command.childId)),"part");
  if (!peerReads(PARTS_SAVED_SLIDER_FEATURE)) refuse("invalid_value","This model version cannot store named slider relations. Update the server and connected peers.",[child.id]);
  const { straightSlider: prior, ...rest } = child;
  const working = draftElements(model.elements);
  const next = command.attachment;
  if (canonicalJson(prior ?? null) === canonicalJson(next)) return finish(reader,working,[],[],NO_INTENTS);
  working[child.id] = next ? {...rest,straightSlider:next} : rest;
  if (next) {
    trackSliderOwners(reader,child,next.parent.partId);
    const result = savedSliderStatus({...model,elements:working},child.id);
    if (result.state === "unresolved") refuse("invalid_value",`Can't save this slider: ${result.problem.reason}`,[child.id,asElementId(next.parent.partId)]);
  }
  const authored = [{elementId:child.id,field:"straightSlider",value:canonicalJson(next)}];
  return finish(reader,working,[child.id],authored,fieldIntents(authored));
}

function parkStraightSlider(model: ModelState, command: Extract<PartCommand,{type:"park_straight_slider"}>): ExecuteResult {
  const reader = new TrackedReader(model);
  const child = requireKind(reader.get(asElementId(command.childId)),"part");
  if (!peerReads(PARTS_SAVED_SLIDER_FEATURE)) refuse("invalid_value","This model version cannot park a saved named slider. Update the server and connected peers.",[child.id]);
  const status = savedSliderStatus(model,child.id);
  if (status.state === "absent") refuse("invalid_value","This part has no saved slider.",[child.id]);
  if (status.state === "unresolved") refuse("invalid_value",`Can't park this slider: ${status.problem.reason}`,[child.id]);
  trackSliderOwners(reader,child,status.attachment.parent.partId);
  const at = command.at ?? status.attachment.parked;
  const pose = sliderPlacementAt(status.resolution,at);
  if (!pose || Math.abs(pose.offsetMm - child.offsetMm) > 100_000) refuse("invalid_value","Choose an available named pose within the usual layout move limits.",[child.id]);
  const next = {...status.attachment,parked:at};
  const changes: [string,AuthoredWrite["value"]][] = [];
  if (pose.position.x !== child.position.x || pose.position.y !== child.position.y) changes.push(["position",pose.position]);
  if (pose.offsetMm !== child.offsetMm) changes.push(["offsetMm",pose.offsetMm]);
  if (pose.rotationDeg !== status.actual.rotationDeg) changes.push(["rotationDeg",pose.rotationDeg]);
  if (at !== status.attachment.parked) changes.push(["straightSlider",canonicalJson(next)]);
  const working = draftElements(model.elements);
  if (changes.length === 0) return finish(reader,working,[],[],NO_INTENTS);
  working[child.id] = {...child, ...pose, straightSlider:next};
  const authored = changes.map(([field,value])=>({elementId:child.id,field,value}));
  return finish(reader,working,[child.id],authored,fieldIntents(authored));
}

export function executePartCommand(model: ModelState, command: PartCommand, context: CommandContext): ExecuteResult {
  switch (command.type) {
    case "set_straight_slider": return setStraightSlider(model,command);
    case "park_straight_slider": return parkStraightSlider(model,command);
    case "place_part":
      return placePart(model, command);
    case "set_part_type":
      return setPartType(model, command);
    case "move_elements":
      return moveElements(model, command);
    case "rotate_elements":
      return rotateElements(model, command);
    case "copy_elements":
      return copyElements(model, command);
    case "copy_wall_face_part_to_storey":
      return copyWallFacePart(model, command);
    case "delete_elements":
      return deleteElements(model, command);
    case "set_parameters":
      return setParameters(model, command);
    case "plan_part":
      return planPart(model, command);
    case "place_planned_part":
      return placePlannedPart(model, command);
    case "unplace_part":
      return unplacePart(model, command);
    case "create_level":
      return createLevel(model, command);
    case "undo":
      return undo(model, command, context);
    case "discard_branch_changes":
      return discardBranchChanges(model, command, context);
  }
}
