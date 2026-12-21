import { z } from "zod";
import { lengthText, unitSystemOf } from "../display-units";
import { finish, refuse, type ExecuteResult } from "../command-core";
import { TrackedReader, requireKind } from "../model";
import { draftElements } from "../store";
import { asElementId, type ElementId, type ModelState } from "../types";
import { flexCurve, flexLengthMm } from "./flex-path";
import { connectorSize, dot3, len3, p3, partConnector, portInfo, round3, sub3, withLink } from "./geometry";
import { floorForPiece, frameShiftMm, levelsByHeight, partitionOnFloor } from "./levels-across";
import { systemRules, sizeLabel } from "./rules";
import type { RunSegment, RunSize } from "./types";
import { partLabelOf, runLabel } from "./validate";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * Flexible duct: the short, bendable round duct from a branch's open end
 * (usually a tap off a trunk) to an air device's neck. It is one piece that
 * curves from the end it leaves straight out of to the neck it goes straight
 * into, sized to the neck. A segment with a `flex` path: everything that
 * links, carries airflow and reports pressure treats it as duct; drawings
 * draw the curve.
 */
export * from "./flex-path";

/** The run domain flex is made in (its connectors' domain too). */
export const FLEX_DOMAIN = "duct" as const;

const MM_PER_FT = 304.8;
/** Longer than this is past what flex runs are usually held to (many codes and specs say 5 to 6 ft); it is allowed with a warning. */
export const FLEX_LENGTH_WARNING_MM = 6 * MM_PER_FT;
/** Hard limit: past this it isn't a flex connection any more; route duct. */
export const FLEX_LENGTH_LIMIT_MM = 25 * MM_PER_FT;

const idSchema = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);

export const flexCommandSchemas = [
  z.object({
    type: z.literal("route_flex"),
    /** The new segment's id (a retried request makes the same one). */
    segmentId: idSchema,
    /** The open end the flex leaves: a run end (a tap's branch, a duct's open end). */
    from: z.object({ elementId: idSchema, port: z.string().min(1).max(40) }),
    /** The air device neck it goes into. */
    to: z.object({ partId: idSchema, connectorId: z.string().min(1).max(40) }),
  }),
] as const;

export const flexCommandSchema = z.discriminatedUnion("type", [...flexCommandSchemas]);
export type FlexCommand = z.infer<typeof flexCommandSchema>;

export function isFlexCommand(command: { readonly type: string }): command is FlexCommand {
  return command.type === "route_flex";
}


function roundSize(size: RunSize | null): number | null {
  return size?.shape === "round" ? size.diameter : null;
}

function routeFlex(model: ModelState, cmd: FlexCommand): ExecuteResult {
  const reader = new TrackedReader(model);
  const working = draftElements(model.elements);
  const id = asElementId(cmd.segmentId);
  if (reader.find(id)) refuse("already_exists", `${cmd.segmentId} already exists; choose a new id`, [id]);
  const fromEl = reader.get(asElementId(cmd.from.elementId));
  if (fromEl.kind !== "run_segment" && fromEl.kind !== "run_fitting") refuse("wrong_kind", "Flex leaves the open end of a duct (a tap's branch or a duct end)", [fromEl.id]);
  if (fromEl.domain !== FLEX_DOMAIN) refuse("wrong_kind", `${runLabel(working, fromEl)} isn't duct; flex is duct`, [fromEl.id]);
  const from = portInfo(working, { elementId: fromEl.id, port: cmd.from.port });
  if (!from) refuse("element_not_found", `${runLabel(working, fromEl)} has no end called ${cmd.from.port}`, [fromEl.id]);
  if (from.link) refuse("already_exists", `That end of ${runLabel(working, fromEl)} is already connected`, [fromEl.id]);
  const part = requireKind(reader.get(asElementId(cmd.to.partId)), "part");
  const type = requireKind(reader.get(part.typeId), "part_type");
  const name = partLabelOf(working, part);
  const neck = partConnector(part, type, cmd.to.connectorId);
  if (!neck) refuse("element_not_found", `${name} has no connector ${cmd.to.connectorId}`, [part.id]);
  const neckName = `${name}'s ${neck.connector.label.toLowerCase()}`;
  if (part.links?.[cmd.to.connectorId]) refuse("already_exists", `${neckName} is already connected`, [part.id]);
  if (neck.connector.domain !== FLEX_DOMAIN) refuse("profile_incompatible", `${neckName} isn't a duct connection`, [part.id]);
  const system = working[fromEl.systemId];
  if (system?.kind !== "mep_system") refuse("element_not_found", `${runLabel(working, fromEl)} has no system`, [fromEl.id]);
  if (neck.connector.systemKind !== system.systemKind) refuse("profile_incompatible", `${neckName} is ${systemRules(neck.connector.systemKind).label.toLowerCase()}; this duct is ${system.name}`, [part.id]);
  // Flex is round and sized to the neck it serves.
  const neckSize = connectorSize(neck.connector, { shape: "round", diameter: 1 });
  const neckDia = roundSize(neckSize);
  if (neckDia === null) refuse("profile_incompatible", `${neckName} is ${neckSize ? sizeLabel(neckSize) : "unsized"}; flex is round, so it needs a round neck`, [part.id]);
  const endDia = roundSize(from.size);
  if (endDia === null || Math.abs(endDia - neckDia) > 0.5) {
    refuse("profile_incompatible", `Flex is sized to ${neckName} (${sizeLabel({ shape: "round", diameter: neckDia })}), but the end it leaves is ${from.size ? sizeLabel(from.size) : "unsized"}; make that branch ${sizeLabel({ shape: "round", diameter: neckDia })}, or add a transition, then run the flex`, [fromEl.id, part.id]);
  }
  // Heights from the flex's own floor (the duct it leaves); the neck may be on the floor below.
  const shift = frameShiftMm(working, part.levelId, fromEl.levelId);
  const neckAt = round3(p3(neck.position.x, neck.position.y, neck.position.z + shift));
  const span = len3(sub3(neckAt, from.position));
  if (span < model.settings.minStraightMm) refuse("min_straight_length", `${neckName} is ${lengthText(span, unitSystemOf(model))} from the end; flex needs at least ${lengthText(model.settings.minStraightMm, unitSystemOf(model), { round: "up" })}`, [fromEl.id, part.id]);
  // The flex has to leave the end out of it and come into the neck from outside it, not double back through either.
  if (dot3(sub3(neckAt, from.position), from.direction) <= 0) refuse("unsupported_geometry", `${neckName} is behind the end the flex would leave; run the branch toward it first`, [fromEl.id, part.id]);
  if (dot3(sub3(from.position, neckAt), neck.direction) <= 0) refuse("unsupported_geometry", `The end is behind ${neckName}; flex has to come into the neck from the side it faces`, [fromEl.id, part.id]);
  const size: RunSize = { shape: "round", diameter: neckDia };
  const path = flexCurve(from.position, from.direction, neckAt, neck.direction, neckDia);
  const base = fromEl.partition ?? { level: "L1", zone: "Z1", discipline: "mechanical" as const };
  const ownLevel = working[fromEl.levelId];
  const mid = path[Math.floor(path.length / 2)] ?? from.position;
  const floor = ownLevel?.kind === "level" ? floorForPiece(levelsByHeight(model), ownLevel, ownLevel.elevationMm + mid.z) : null;
  const seg: RunSegment = {
    id,
    kind: "run_segment",
    version: 0,
    authoredRev: {},
    partition: partitionOnFloor(base, floor),
    domain: FLEX_DOMAIN,
    systemId: system.id,
    levelId: fromEl.levelId,
    start: round3(from.position),
    end: neckAt,
    size,
    links: { start: { elementId: fromEl.id, port: cmd.from.port }, end: { elementId: part.id, port: cmd.to.connectorId } },
    branches: [],
    flow: 0,
    flex: { path },
  };
  const length = flexLengthMm(seg);
  if (length > FLEX_LENGTH_LIMIT_MM) refuse("unsupported_geometry", `That flex would be ${lengthText(length, unitSystemOf(model))} long; past ${lengthText(FLEX_LENGTH_LIMIT_MM, unitSystemOf(model), { round: "down" })} route duct closer to ${neckName} and run a short flex from it`, [fromEl.id, part.id]);
  working[id] = seg;
  const linkedFrom = withLink(fromEl, cmd.from.port, { elementId: id, port: "start" });
  const linkedPart = withLink(part, cmd.to.connectorId, { elementId: id, port: "end" });
  if (!linkedFrom || !linkedPart) refuse("element_not_found", "One of those ends can't be connected", [fromEl.id, part.id]);
  working[linkedFrom.id] = linkedFrom;
  working[linkedPart.id] = linkedPart;
  const touched: ElementId[] = [id, linkedFrom.id, linkedPart.id];
  const summary = [`${sizeLabel({ shape: "round", diameter: neckDia })} flex, ${lengthText(length, unitSystemOf(model))}, from ${runLabel(working, fromEl)} to ${neckName}`];
  if (length > FLEX_LENGTH_WARNING_MM) {
    const units = unitSystemOf(model);
    const maximum = lengthText(FLEX_LENGTH_WARNING_MM, units, { round: "down" });
    const usualLimit = units === "metric" ? `${lengthText(5 * MM_PER_FT, units)} to ${maximum}` : "5 to 6 ft";
    summary.push(`Longer than ${maximum}: flex runs are usually held to ${usualLimit}; check the project's specification, or route duct closer`);
  }
  return finish(reader, working, touched, [{ elementId: id, field: "size", value: size }], () => [], { summary });
}

export function executeFlexCommand(model: ModelState, command: FlexCommand): ExecuteResult {
  return routeFlex(model, command);
}
