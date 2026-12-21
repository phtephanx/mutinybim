import { z } from "zod";
import { canonicalJson } from "../canonical";
import { lengthText, unitSystemOf } from "../display-units";
import { positionOnNewLevel } from "../levels";
import { KernelError, TrackedReader, requireKind } from "../model";
import { resolveConnectors } from "../parts";
import { draftElements } from "../store";
import { finish, refuse, type AuthoredWrite, type ExecuteResult } from "../command-core";
import { hostName, hostState, partHostSchema, slabSupportTopMm, type PartHost } from "../spatial";
import { RunPropagator } from "../routing/propagate";
import { refuseShrunkPieces } from "../routing/shrunk-pieces";
import { partLabelOf, runLabel } from "../routing/validate";
import { asElementId, type BimElement, type ElementId, type Level, type ModelState, type PartInstance } from "../types";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * set_part_level: move placed parts to another level.
 * Each keeps its id, type, mark, values, plan
 * position, rotation, its service links and the runs joined to it; only its
 * level and, by `keep`, its height change.
 *
 * - keep "offset" (default): the same height above the new level as above the
 *   old one, so it moves up or down with the level change. Joined runs follow
 *   the way a move up or down carries them: a plumb piece (a riser or drop)
 *   stretches or shrinks. A piece that would have to move whole (a level run,
 *   an elbow at the connector) is refused, naming the connector and the run,
 *   because it would move with the part and still be on the old level.
 * - keep "elevation": where it is in the building; its height above the new
 *   level is worked out, and nothing joined to it moves.
 *
 * Its host is checked at the new level. A part that stood on a slab must still
 * stand on its host there: name the slab it stands on at the new level
 * (`host`), keep its elevation, or take it off (`host: null`). A part mounted on
 * a wall or along a beam keeps that host only at the same elevation. A part on
 * a mounting plane leaves the plane (the plane is on the old level).
 */

const idSchema = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);

export const setPartLevelSchema = z
  .object({
    type: z.literal("set_part_level"),
    ids: z.array(idSchema).min(1).max(200),
    levelId: idSchema,
    /** offset (default): the same height above the new level. elevation: the same elevation in the building; its height above the new level is worked out. */
    keep: z.enum(["offset", "elevation"]).optional(),
    /** What it stands on at the new level: one of our slabs or a linked slab or roof. Null: nothing. Absent: its host is kept, and checked. */
    host: partHostSchema.nullable().optional(),
  })
  .strict();

export type SetPartLevel = z.infer<typeof setPartLevelSchema>;

/** Where a run piece came from, to name the part and connector that pulled it when it can't follow. */
interface Pull {
  readonly part: PartInstance;
  readonly connector: string;
  readonly dz: number;
}

function connectorWords(model: ModelState, part: PartInstance, connectorId: string): string {
  const type = model.elements[part.typeId];
  const label = type?.kind === "part_type" ? resolveConnectors(type.definition, part.values).find((c) => c.id === connectorId)?.label : undefined;
  if (!label) return `connector ${connectorId}`;
  return label.toLowerCase() === connectorId.toLowerCase() ? `${label.toLowerCase()} connector` : `${label.toLowerCase()} connector (${connectorId})`;
}

function pieceWords(elements: Readonly<Record<string, BimElement>>, id: ElementId): string {
  const el = elements[id];
  return el && (el.kind === "run_segment" || el.kind === "run_fitting") ? `${runLabel(elements, el)} (${id})` : id;
}

function levelName(elements: Readonly<Record<string, BimElement>>, id: string): string {
  const level = elements[id];
  return level?.kind === "level" ? level.name : id;
}

function sameHostGiven(a: PartHost | undefined, b: PartHost | undefined): boolean {
  return canonicalJson(a ?? null) === canonicalJson(b ?? null);
}

/** Run piece length, mm. */
function segmentLength(seg: { start: { x: number; y: number; z: number }; end: { x: number; y: number; z: number } }): number {
  return Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y, seg.end.z - seg.start.z);
}

export function setPartLevel(model: ModelState, command: SetPartLevel): ExecuteResult {
  const reader = new TrackedReader(model);
  const units = unitSystemOf(model);
  const len = (mm: number) => lengthText(Math.abs(mm), units);
  const level: Level = requireKind(reader.get(asElementId(command.levelId)), "level");
  const keep = command.keep ?? "offset";
  const given = command.host;
  if (given && given.kind !== "slab" && given.kind !== "linked") {
    refuse("invalid_value", `A part moved to ${level.name} can stand on one of our slabs or a linked slab or roof there; mount it on a wall or along a beam afterwards with set_part_host`);
  }
  if (given?.kind === "slab") {
    const slab = reader.find(asElementId(given.elementId));
    if (!slab) refuse("element_not_found", `There is no slab ${given.elementId} to stand the parts on at ${level.name}`, [asElementId(given.elementId)]);
    requireKind(slab, "slab");
  }
  const working = draftElements(model.elements);
  const touched = new Set<ElementId>();
  const authored: AuthoredWrite[] = [];
  const seen = new Set<string>();
  for (const raw of command.ids) {
    if (seen.has(raw)) refuse("invalid_value", `${raw} is listed twice`, [asElementId(raw)]);
    seen.add(raw);
  }
  const runs = new RunPropagator(reader, working, touched, seen);
  const pulled = new Map<ElementId, Pull>();
  const lines: string[] = [];
  for (const raw of command.ids) {
    const part = requireKind(reader.get(asElementId(raw)), "part");
    const name = partLabelOf(model.elements, part);
    if (part.planned !== undefined) refuse("invalid_value", `${name} isn't placed yet; place it on ${level.name} with place_planned_part`, [part.id]);
    if (part.levelId === level.id) refuse("invalid_value", `${name} is already on ${level.name}`, [part.id]);
    const from = requireKind(reader.get(part.levelId), "level");
    const fromName = from.name;
    const { offsetMm, dz } = positionOnNewLevel(from, level, part.offsetMm, keep);

    // What it stands on at the new level.
    const host: PartHost | undefined = given === undefined ? part.host : (given ?? undefined);
    const mounted = host && (host.kind === "wall_face" || host.kind === "linked_wall_face" || host.kind === "element");
    if (given === undefined && mounted && dz !== 0) {
      refuse(
        "unsupported_geometry",
        `${name} is mounted on ${hostName(model, host)}; moved to ${level.name} at the same height above the level it would be ${len(dz)} ${dz < 0 ? "lower" : "higher"} on it. Keep its elevation (keep "elevation"), or take it off (host null)`,
        [part.id],
      );
    }
    if (given?.kind === "slab") {
      const slab = requireKind(reader.get(asElementId(given.elementId)), "slab");
      if (slabSupportTopMm(model, slab, part) === null) {
        refuse("outside_host", `${name} isn't over ${hostName(model, given)}: its insertion point is outside the slab or its footprint is wholly over an opening. Name the slab under it at ${level.name}`, [part.id, slab.id]);
      }
    }
    const { host: _host, planeId, ...rest } = part;
    const next: PartInstance = {
      ...rest,
      levelId: level.id,
      ...(part.partition ? { partition: { ...part.partition, level: level.name } } : {}),
      offsetMm,
      ...(host ? { host } : {}),
    };
    working[part.id] = next;
    touched.add(part.id);
    authored.push({ elementId: part.id, field: "levelId", value: level.id });
    if (offsetMm !== part.offsetMm) authored.push({ elementId: part.id, field: "offsetMm", value: offsetMm });
    if (!sameHostGiven(part.host, host)) authored.push({ elementId: part.id, field: "host", value: canonicalJson(host ?? null) + canonicalJson(part.curbMm ?? null) });

    // A part that stood on its host still stands on it (or on the one named) at the new level.
    if (host && !mounted) {
      const now = hostState({ ...model, elements: working }, next);
      if (given && now.status !== "seated") {
        refuse("unsupported_geometry", `${name} would not stand on ${hostName(model, host)} at ${level.name}: ${now.label}. Name the slab at its base, or move it without a host (host null) and seat it with set_part_host`, [part.id]);
      }
      if (part.host && now.status !== "seated" && hostState(model, part).status === "seated") {
        const how = keep === "offset" ? "at the same height above the level" : "at the same elevation";
        const instead = `Name the slab it stands on at ${level.name} (host), ${keep === "offset" ? 'keep its elevation (keep "elevation")' : "keep its height above the level"}, or take it off its host (host null)`;
        refuse("unsupported_geometry", `${name} stands on ${hostName(model, part.host)}. Moved to ${level.name} ${how}, ${now.status === "missing" ? now.label.charAt(0).toLowerCase() + now.label.slice(1) : `it would be ${now.label}`}. ${instead}`, [part.id]);
      }
    }

    // Joined runs follow a move up or down; say which connector a run that can't follow is on.
    if (dz !== 0) {
      for (const [connector, link] of Object.entries(part.links ?? {})) {
        const before = new Set(touched);
        try {
          runs.translateInto(link, { x: 0, y: 0, z: dz });
        } catch (err) {
          if (!(err instanceof KernelError)) throw err;
          refuse(
            err.code,
            `Moving ${name} to ${level.name} takes it ${dz < 0 ? "down" : "up"} ${len(dz)}, and the ${pieceWords(working, link.elementId)} on its ${connectorWords(model, part, connector)} can't follow: ${err.message}. Keep its elevation (keep "elevation"), or disconnect the run first`,
            [part.id, link.elementId, ...err.elementIds],
          );
        }
        for (const id of touched) if (!before.has(id)) pulled.set(id, { part, connector, dz });
      }
    }
    const above = (mm: number) => (mm === 0 ? "at the level" : `${len(mm)} ${mm < 0 ? "below" : "above"} the level`);
    const height = keep === "elevation" ? `at the same elevation, now ${above(offsetMm)}` : dz === 0 ? "at the same height" : `${len(dz)} ${dz < 0 ? "lower" : "higher"}, still ${above(offsetMm)}`;
    const hostLine = !sameHostGiven(part.host, host) ? (host ? `, standing on ${hostName({ ...model, elements: working }, host)}` : ", on no host") : "";
    const planeLine = planeId !== undefined ? `, off mounting plane ${planeId} (it stays on ${fromName})` : "";
    lines.push(`${name} from ${fromName} to ${level.name}, ${height}${hostLine}${planeLine}`);
  }

  // A run piece that moved whole would follow the part but stay on its old level: refuse, naming it.
  const stretched: string[] = [];
  for (const [id, pull] of pulled) {
    const now = working[id];
    const was = model.elements[id];
    if (now?.kind === "run_segment" && was?.kind === "run_segment") {
      const startMoved = now.start.x !== was.start.x || now.start.y !== was.start.y || now.start.z !== was.start.z;
      const endMoved = now.end.x !== was.end.x || now.end.y !== was.end.y || now.end.z !== was.end.z;
      if (!(startMoved && endMoved)) {
        const change = Math.round(segmentLength(now) - segmentLength(was));
        stretched.push(`${pieceWords(working, id)}${change === 0 ? "" : `, ${len(change)} ${change < 0 ? "shorter" : "longer"}`}`);
        continue;
      }
    } else if (now?.kind !== "run_fitting") {
      continue;
    }
    const name = partLabelOf(model.elements, pull.part);
    const runLevel = levelName(model.elements, now.levelId);
    refuse(
      "anchored_would_move",
      `Moving ${name} to ${level.name} takes it ${pull.dz < 0 ? "down" : "up"} ${len(pull.dz)}; the ${pieceWords(working, id)} joined through its ${connectorWords(model, pull.part, pull.connector)} would have to move ${len(pull.dz)} with it and stay on ${runLevel}. Keep its elevation (keep "elevation"), or disconnect the run first and route it again on ${level.name}`,
      [pull.part.id, id],
    );
  }
  try {
    refuseShrunkPieces(model, working, touched, seen);
  } catch (err) {
    if (!(err instanceof KernelError)) throw err;
    const pull = err.elementIds.map((id) => pulled.get(id)).find((p) => p !== undefined);
    const why = err.message.replace(/[.;] [Mm]ove it less$/, "");
    if (!pull) throw err;
    refuse(err.code, `Moving ${partLabelOf(model.elements, pull.part)} to ${level.name} takes it ${pull.dz < 0 ? "down" : "up"} ${len(pull.dz)}: ${why.charAt(0).toLowerCase()}${why.slice(1)}. Keep its elevation (keep "elevation"), or disconnect the run first`, [pull.part.id, ...err.elementIds]);
  }
  const count = seen.size;
  const summary = [
    ...(count === 1 ? [`Moved ${lines[0] ?? ""}`] : [`Moved ${count} parts to ${level.name}`, ...lines.slice(0, 20).map((l) => `- ${l}`), ...(count > 20 ? [`- and ${count - 20} more`] : [])]),
    ...(stretched.length > 0 ? [`Joined runs that followed: ${stretched.slice(0, 10).join(", ")}${stretched.length > 10 ? ` and ${stretched.length - 10} more` : ""}`] : []),
  ];
  return finish(reader, working, touched, authored, () => authored.map((a) => ({ kind: "field_equals" as const, elementId: a.elementId, field: a.field, value: a.value })), { summary });
}
