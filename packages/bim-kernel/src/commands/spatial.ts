import { z } from "zod";
import { lengthText, unitSystemOf, type UnitSystem } from "../display-units";
import { canonicalJson } from "../canonical";
import { round } from "../geometry";
import { supportsPlacement } from "../materials/registry";
import { TrackedReader, requireKind } from "../model";
import { draftElements } from "../store";
import { instanceValueIssues, partTypeIssues, type PartTypeDefinition } from "../parts";
import { PARTS_POSITION_VALUES_FEATURE, clearanceOverrideIssues, clearanceOverrideSchema, clearanceZoneSchema, type ClearanceOverride } from "../part-model/clearance";
import { peerReads } from "../elements/feature";
import { MAX_CURB_MM, hostName, hostSupport, partHostSchema, linkedWallFrame, wallFaceFrame } from "../spatial";
import { finish, guard, refuse, type AuthoredWrite, type ExecuteResult } from "../command-core";
import { RunPropagator, carryConnectedRuns } from "../routing/propagate";
import { partLabelOf } from "../routing/validate";
import { asElementId, type BimElement, type ElementId, type ModelState, type PartInstance } from "../types";
import { setPartLevel, setPartLevelSchema } from "./part-level";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * Spatial commands:
 *
 * - set_part_host: say which slab or roof parts stand on (ours or linked) and
 *   the curb height; by default each part drops or rises onto it (base = top
 *   of the host + curb), carrying its connected runs the way Move does, or
 *   refusing with the run that can't follow. Sending host null removes the
 *   host; the part stays where it is.
 * - set_part_clearances: a placed part's own changes to its type's clearance
 *   zones (scope instance), or the type's zones themselves (scope type, every
 *   placed part of the type follows).
 * - set_part_position: put a placed part in one of its type's named positions
 *   (open, closed, stacked…). A position that names parameter values has them
 *   written to the part, through the same check set_parameters makes, so the
 *   part's shape, its envelopes and its name for where it is all move
 *   together.
 * - set_part_level: move placed parts to another level, keeping their id,
 *   type, mark, values, plan position, links and joined runs (part-level.ts).
 */

const idSchema = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);

export const spatialCommandSchemas = [
  z
    .object({
      type: z.literal("set_part_host"),
      ids: z.array(idSchema).min(1).max(200),
      host: partHostSchema.nullable(),
      /** Curb or rail height, mm; null removes it. Absent: unchanged. */
      curbMm: z.number().finite().min(0).max(MAX_CURB_MM).nullable().optional(),
      /** Move each part onto its host plus curb (default true). */
      seat: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("set_part_clearances"),
      /** A placed part, or (scope type) a placed part or part type. */
      id: idSchema,
      scope: z.enum(["instance", "type"]),
      /** Scope type: the type's zones, replacing all of them ([] removes every zone). */
      zones: z.array(clearanceZoneSchema).max(12).optional(),
      /** Scope instance: changes by zone id; null clears that zone back to the type's. */
      overrides: z.record(z.string().min(1).max(40), clearanceOverrideSchema.nullable()).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("set_part_position"),
      /** The placed parts to move, all to the same position of their own types. */
      ids: z.array(idSchema).min(1).max(200),
      /** The id of one of the type's positions that isn't travel (open, closed…). */
      position: z.string().min(1).max(40),
    })
    .strict(),
  z.object({
    type: z.literal("set_run_support"),
    partId: idSchema,
    /** One intentionally supported segment, or null to remove the declaration. */
    segmentId: idSchema.nullable(),
  }).strict(),
  setPartLevelSchema,
] as const;

export type SpatialCommand = z.infer<(typeof spatialCommandSchemas)[number]>;

const TYPES: ReadonlySet<string> = new Set(spatialCommandSchemas.map((s) => s.shape.type.value));

export function isSpatialCommand(command: { readonly type: string }): command is SpatialCommand {
  return TYPES.has(command.type);
}

export function executeSpatialCommand(model: ModelState, command: SpatialCommand): ExecuteResult {
  return guard(() => {
    switch (command.type) {
      case "set_run_support":
        return setRunSupport(model, command);
      case "set_part_host":
        return setPartHost(model, command);
      case "set_part_position":
        return setPartPosition(model, command);
      case "set_part_level":
        return setPartLevel(model, command);
      case "set_part_clearances":
        return setPartClearances(model, command);
    }
  });
}

/** The contact is intentionally one-way. Never add support hardware to the flow graph.
 * A missing segment cannot exempt a pair. Clearing stays possible after deletion. */
function setRunSupport(model: ModelState, command: Extract<SpatialCommand, { type: "set_run_support" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const part = requireKind(reader.get(asElementId(command.partId)), "part");
  const { supportedRunId: _previous, ...base } = part;
  const working = draftElements(model.elements);
  if (command.segmentId !== null) {
    const run = requireKind(reader.get(asElementId(command.segmentId)), "run_segment");
    const type = requireKind(reader.get(part.typeId), "part_type");
    if (part.planned || type.definition.connectors.length) {
      refuse("invalid_value", "Choose a placed support without service connectors.", [part.id]);
    }
    if (run.flex || run.levelId !== part.levelId) {
      refuse("invalid_value", "Choose a straight run on the support's level.", [run.id, part.id]);
    }
    working[part.id] = { ...base, supportedRunId: run.id };
  } else {
    working[part.id] = base;
  }
  const write = { elementId: part.id, field: "supportedRunId", value: canonicalJson(command.segmentId) };
  return finish(reader, working, [part.id], [write], () => [{ kind: "field_equals", ...write }]);
}

function partName(p: PartInstance): string {
  return p.mark || p.id;
}

function setPartHost(model: ModelState, command: Extract<SpatialCommand, { type: "set_part_host" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const host = command.host;
  if (host?.kind === "slab") {
    const slab = reader.find(asElementId(host.elementId));
    if (!slab) refuse("element_not_found", `There is no slab ${host.elementId}`, [asElementId(host.elementId)]);
    requireKind(slab, "slab");
    if (!supportsPlacement(model, slab)) refuse("invalid_value", `The material of ${hostName(model, host)} cannot support placement. Choose another slab.`, [slab.id]);
  }
  const hostWall =
    host?.kind === "wall_face"
      ? (() => {
          const w = reader.find(asElementId(host.elementId));
          if (!w) refuse("element_not_found", `There is no wall ${host.elementId}`, [asElementId(host.elementId)]);
          return requireKind(w, "wall");
        })()
      : null;
  const seen = new Set<string>();
  const working = draftElements(model.elements);
  const touched = new Set<ElementId>();
  const authored: AuthoredWrite[] = [];
  const runs = new RunPropagator(reader, working, touched, new Set(command.ids));
  // The run pieces each seated part carried, to name them when the result is refused.
  const carried: Array<{ part: PartInstance; dz: number; ids: ReadonlySet<ElementId> }> = [];
  for (const raw of command.ids) {
    if (seen.has(raw)) refuse("invalid_value", `${raw} is listed twice`, [asElementId(raw)]);
    seen.add(raw);
    const part = requireKind(reader.get(asElementId(raw)), "part");
    const curbMm = command.curbMm === undefined ? part.curbMm : command.curbMm === null ? undefined : round(command.curbMm);
    let offsetMm = part.offsetMm;
    let position = part.position;
    let rotationDeg = part.rotationDeg;
    if (host && command.seat !== false) {
      if (host.kind === "linked_wall_face" || (host.kind === "wall_face" && hostWall)) {
        const frame = host.kind === "linked_wall_face" ? linkedWallFrame(host) : wallFaceFrame(hostWall!, host.stationMm, host.side, host.faceOffsetMm);
        if (frame.rotationDeg !== part.rotationDeg && part.links && Object.keys(part.links).length > 0) {
          refuse(
            "anchored_would_move",
            `${part.mark || part.id} has runs connected to it; disconnect them before turning it onto a different wall orientation`,
            hostWall ? [part.id, hostWall.id] : [part.id],
          );
        }
        position = frame.position;
        rotationDeg = frame.rotationDeg;
      } else {
        // Over an opening in a slab, the part's footprint decides: a curb bearing on the slab round it stands on the slab.
        const { topMm: top, opening } = hostSupport(model, part, host);
        if (opening === "clear") refuse("invalid_value", `${partName(part)} is over an opening in ${hostName(model, host)}, with none of the slab under it; move it so its curb bears on the slab round the opening`, [part.id]);
        if (top === null) refuse("element_not_found", `${hostName(model, host)} isn't there to stand on`, [part.id]);
        const level = requireKind(reader.get(part.levelId), "level");
        offsetMm = round(top + (curbMm ?? 0) - level.elevationMm);
      }
    }
    const { host: _oldHost, curbMm: _oldCurb, ...rest } = part;
    const next: PartInstance = { ...rest, position, rotationDeg, offsetMm, ...(host ? { host } : {}), ...(curbMm !== undefined && curbMm > 0 ? { curbMm } : {}) };
    working[part.id] = next;
    touched.add(part.id);
    authored.push({ elementId: part.id, field: "host", value: canonicalJson(next.host ?? null) + canonicalJson(next.curbMm ?? null) });
    if (position.x !== part.position.x || position.y !== part.position.y) authored.push({ elementId: part.id, field: "position", value: position });
    if (rotationDeg !== part.rotationDeg) authored.push({ elementId: part.id, field: "rotationDeg", value: rotationDeg });
    if (offsetMm !== part.offsetMm) authored.push({ elementId: part.id, field: "offsetMm", value: offsetMm });
    const dx = round(position.x - part.position.x);
    const dy = round(position.y - part.position.y);
    const dz = round(offsetMm - part.offsetMm);
    if ((dx !== 0 || dy !== 0 || dz !== 0) && part.links) {
      const before = new Set(touched);
      carryConnectedRuns(runs, part, { x: dx, y: dy, z: dz }, (link, why) => {
        const stuck = why.elementIds.find((id) => working[id]?.kind === "run_segment" || working[id]?.kind === "run_fitting") ?? link.elementId;
        return refuse(why.code, seatRefusal(working, part, dz, stuck, why.message, unitSystemOf(reader.model)), [part.id, ...why.elementIds]);
      });
      carried.push({ part, dz, ids: new Set([...touched].filter((id) => !before.has(id))) });
    }
  }
  const result = finish(reader, working, touched, authored, () => authored.map((a) => ({ kind: "field_equals" as const, elementId: a.elementId, field: a.field, value: a.value })));
  if (result.ok) return result;
  // A carried run that followed but no longer checks out (a piece now too short): say which seat did it.
  for (const c of carried) {
    const runId = result.error.elementIds.find((id) => c.ids.has(id));
    if (runId) return { ok: false, error: { ...result.error, message: seatRefusal(working, c.part, c.dz, runId, result.error.message, unitSystemOf(reader.model)) } };
  }
  return result;
}

/** Why a seat was refused, in terms of the seat: the part, how far it moved, the run that couldn't follow, and what to do instead. */
function seatRefusal(elements: Readonly<Record<string, BimElement>>, part: PartInstance, dz: number, runId: string, why: string, units: UnitSystem): string {
  const name = partLabelOf(elements, part);
  const how = `${dz > 0 ? "up" : "down"} ${lengthText(Math.abs(dz), units)}`;
  return `Seating ${name} moves it ${how}, and its connected run ${runId} can't follow: ${why}. Instead, move ${name} and the run together (then set the host with seat off), disconnect the run, or re-route it`;
}

/** `"a", "b" or "c"`. */
function choices(names: readonly string[]): string {
  const quoted = names.map((n) => `"${n}"`);
  return quoted.length <= 1 ? (quoted[0] ?? "") : `${quoted.slice(0, -1).join(", ")} or ${quoted[quoted.length - 1]}`;
}

function setPartPosition(model: ModelState, command: Extract<SpatialCommand, { type: "set_part_position" }>): ExecuteResult {
  // The command itself is new: an older server doesn't know it, whatever the position names.
  if (!peerReads(PARTS_POSITION_VALUES_FEATURE)) refuse("invalid_value", "Parts can't be put in a named position yet: the model server this model is open on is an older version that doesn't know this edit. Try again once the server is updated", []);
  const reader = new TrackedReader(model);
  const working = draftElements(model.elements);
  const authored: AuthoredWrite[] = [];
  const ids: ElementId[] = [];
  for (const id of new Set(command.ids)) {
    const part = requireKind(reader.get(asElementId(id)), "part");
    const type = requireKind(reader.get(part.typeId), "part_type");
    const def = type.definition;
    const name = partName(part);
    const stays = (def.positions ?? []).filter((p) => p.role !== "travel");
    if (stays.length === 0) refuse("invalid_value", `${name} has no positions to be put in: its type, ${def.typeName}, names none`, [part.id]);
    const position = (def.positions ?? []).find((p) => p.id === command.position);
    if (!position) refuse("invalid_value", `${def.typeName} has no position ${command.position}; ${name} can be put in ${choices(stays.map((p) => p.id))}`, [part.id]);
    if (position.role === "travel") refuse("invalid_value", `${position.name} is the travel between positions, not one ${name} stays in; put it in ${choices(stays.map((p) => p.id))}`, [part.id]);
    const wrote = position.values ?? {};
    const values = { ...part.values, ...wrote };
    // The check set_parameters makes: a value the part's type doesn't let a placed part hold is refused, never stored and ignored.
    const bad = instanceValueIssues(def, values)[0];
    if (bad) refuse("invalid_value", `${name}: ${bad.message}`, [part.id]);
    // Its own values can still leave it unable to stand there (a stop of its own) or make its travel: `finish` says so.
    working[part.id] = { ...part, values, positionId: position.id };
    ids.push(part.id);
    for (const [param, v] of Object.entries(wrote)) authored.push({ elementId: part.id, field: `values.${param}`, value: v });
    authored.push({ elementId: part.id, field: "positionId", value: position.id });
  }
  return finish(reader, working, ids, authored, () => authored.map((a) => ({ kind: "field_equals" as const, elementId: a.elementId, field: a.field, value: a.value })));
}

function setPartClearances(model: ModelState, command: Extract<SpatialCommand, { type: "set_part_clearances" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const el = reader.get(asElementId(command.id));
  const working = draftElements(model.elements);
  if (command.scope === "type") {
    if (command.overrides !== undefined) refuse("invalid_value", "Changes by zone id are for one placed part (scope instance); for the type, send its zones");
    if (command.zones === undefined) refuse("invalid_value", "Send the type's zones ([] removes them all)");
    const type = el.kind === "part" ? requireKind(reader.get(el.typeId), "part_type") : requireKind(el, "part_type");
    const { clearances: _old, ...rest } = type.definition;
    const definition: PartTypeDefinition = command.zones.length > 0 ? { ...rest, clearances: command.zones } : rest;
    const first = partTypeIssues(definition, unitSystemOf(model))[0];
    if (first) refuse("invalid_value", `${definition.typeName}: ${first.message}`, [type.id]);
    working[type.id] = { ...type, definition };
    const authored: AuthoredWrite[] = [{ elementId: type.id, field: "clearances", value: canonicalJson(definition.clearances ?? null) }];
    return finish(reader, working, [type.id], authored, () => [{ kind: "field_equals" as const, elementId: type.id, field: "clearances", value: authored[0]?.value ?? "" }]);
  }
  if (command.zones !== undefined) refuse("invalid_value", "Whole zones belong to the part type (scope type); for one part, send overrides by zone id");
  if (!command.overrides || Object.keys(command.overrides).length === 0) refuse("invalid_value", "Nothing to change: give at least one zone override");
  const part = requireKind(el, "part");
  const type = requireKind(reader.get(part.typeId), "part_type");
  const merged: Record<string, ClearanceOverride> = { ...(part.clearances ?? {}) };
  for (const [id, o] of Object.entries(command.overrides)) {
    if (o === null) delete merged[id];
    else merged[id] = o;
  }
  const issue = clearanceOverrideIssues(type.definition.clearances, merged)[0];
  if (issue) refuse("invalid_value", `${partName(part)}: ${issue}`, [part.id]);
  const { clearances: _old, ...rest } = part;
  const next: PartInstance = Object.keys(merged).length > 0 ? { ...rest, clearances: merged } : rest;
  working[part.id] = next;
  const value = canonicalJson(next.clearances ?? null);
  return finish(reader, working, [part.id], [{ elementId: part.id, field: "clearances", value }], () => [{ kind: "field_equals" as const, elementId: part.id, field: "clearances", value }]);
}
