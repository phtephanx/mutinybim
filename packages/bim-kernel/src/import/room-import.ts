import { convert, isUnitCode } from "@permitzip/bim-units";
import { fineLengthText, lengthText, type UnitSystem } from "../display-units";
import { areaRingsProblem } from "../placement/area-holes";
import { simplifyArea, type SimplifiedArea } from "../placement/simplify-area";
import { ROOM_HEIGHT_MAX_MM, ROOM_HOLES_MAX, ROOM_OUTLINE_MAX_POINTS } from "../spaces/room-body";
import type { Vec2 } from "../types";
import type { ImportProduct } from "./types";

/**
 * What an imported space's body says of the room (`kernel.room`): its height and floor offset, checked against the
 * height its quantity sets state, and its outline, cut to what a room keeps when that is possible within tolerance.
 */

/** A stated height agrees with the body's when it is within this, mm... */
export const ROOM_HEIGHT_AGREE_MM = 10;
/** ...or within this share of the body's height. */
export const ROOM_HEIGHT_AGREE_SHARE = 0.02;
/** An outline cut to fewer corners keeps every corner of the file's within this, mm... */
export const ROOM_SIMPLIFY_MM = 10;
/** ...and its net area within this share of the file's. */
export const ROOM_SIMPLIFY_AREA_SHARE = 0.02;

/** The quantity sets a space's stated heights are read from: IFC4's, and the name IFC2X3 exporters use. */
const QUANTITY_SETS = ["Qto_SpaceBaseQuantities", "BaseQuantities"] as const;
/** The stated heights compared with the body's. */
const STATED_HEIGHTS = ["Height", "FinishCeilingHeight"] as const;

const count = (n: number): string => n.toLocaleString("en-US");

/** Whether a stated height agrees with the body's: within 10 mm or within 2 %, whichever is wider. */
export function heightsAgree(bodyMm: number, statedMm: number): boolean {
  return Math.abs(bodyMm - statedMm) <= Math.max(ROOM_HEIGHT_AGREE_MM, ROOM_HEIGHT_AGREE_SHARE * bodyMm);
}

/**
 * Each stated height in the space's quantity sets that disagrees with its body's height, in words for the report. A
 * `FinishCeilingHeight` below the body is not one: a finish ceiling hangs under the slab the body rises to.
 */
export function statedHeightNotes(p: ImportProduct, bodyMm: number, units?: UnitSystem): string[] {
  const notes: string[] = [];
  for (const set of p.keptSets ?? []) {
    if (set.kind !== "quantities" || !(QUANTITY_SETS as readonly string[]).includes(set.name)) continue;
    for (const { name, value } of set.properties) {
      if (!(STATED_HEIGHTS as readonly string[]).includes(name) || value.kind !== "quantity" || value.quantity !== "length") continue;
      // A length the reader couldn't settle a unit for isn't compared: it can't be told from a mismatch.
      const unit = value.unit;
      if (!unit || !isUnitCode(unit) || !Number.isFinite(value.value)) continue;
      const mm = convert(value.value, unit, "mm");
      // A finish ceiling below the body is a false ceiling under the slab the body rises to: no disagreement.
      if (heightsAgree(bodyMm, mm) || (name === "FinishCeilingHeight" && mm < bodyMm)) continue;
      notes.push(`its ${set.name} ${name} is ${lengthText(mm, units)}, but its body is ${lengthText(bodyMm, units)} tall; the body's height is kept`);
    }
  }
  return notes;
}

/** Why a body's height can't be a room's, in words; null when it can. */
export function bodyHeightProblem(heightMm: number, units?: UnitSystem): string | null {
  if (!(heightMm > 0)) return `its body is ${lengthText(0, units)} tall at the model's precision, so the file gives it no height to keep`;
  if (heightMm > ROOM_HEIGHT_MAX_MM) return `its body is ${lengthText(heightMm, units)} tall, and a room here is at most ${lengthText(ROOM_HEIGHT_MAX_MM, units)} tall`;
  return null;
}

export type RoomRings =
  | { readonly ok: true; readonly outline: readonly Vec2[]; readonly holes: readonly (readonly Vec2[])[]; readonly note: string | null }
  /** `reason` null: the rings are invalid as read (they cross, say), and cutting corners doesn't mend them. */
  | { readonly ok: false; readonly reason: string | null };

/**
 * The outline and holes a room keeps. As read, when they fit (at most `ROOM_OUTLINE_MAX_POINTS` corners a ring and
 * `ROOM_HOLES_MAX` holes) and are valid; else cut to fewer corners within 10 mm and 2 % (`simplifyArea`), with a
 * note that says so; else why not, naming the limit and the count.
 */
export function roomRings(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[], units?: UnitSystem): RoomRings {
  if (holes.length > ROOM_HOLES_MAX) return { ok: false, reason: `it has ${count(holes.length)} holes, and a room here takes ${count(ROOM_HOLES_MAX)} at most` };
  const most = Math.max(outline.length, ...holes.map((h) => h.length));
  const over = most > ROOM_OUTLINE_MAX_POINTS;
  const problem = over ? null : areaRingsProblem(outline, holes);
  if (!over && !problem) return { ok: true, outline, holes, note: null };
  const cut = simplifyArea(outline, holes, { maxPoints: ROOM_OUTLINE_MAX_POINTS, toleranceMm: ROOM_SIMPLIFY_MM, areaShare: ROOM_SIMPLIFY_AREA_SHARE });
  const which = outline.length === most ? "its outline" : "one of its holes";
  if (!cut) {
    if (over) return { ok: false, reason: `${which} has ${count(most)} corners, and a room here takes ${count(ROOM_OUTLINE_MAX_POINTS)} at most; it can't be cut to that while keeping every corner within ${fineLengthText(ROOM_SIMPLIFY_MM, units)} and its area within ${ROOM_SIMPLIFY_AREA_SHARE * 100} %` };
    return { ok: false, reason: null };
  }
  return { ok: true, outline: cut.outline, holes: cut.holes, note: simplifiedNote(outline, holes, cut, over ? `more than the ${count(ROOM_OUTLINE_MAX_POINTS)} a room here takes` : null, units) };
}

function simplifiedNote(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[], cut: SimplifiedArea, over: string | null, units?: UnitSystem): string {
  const before = outline.length + holes.reduce((n, h) => n + h.length, 0);
  const after = cut.outline.length + cut.holes.reduce((n, h) => n + h.length, 0);
  const why = over ? `${count(before)} corners, ${over}` : `${count(before)} corners, some on a straight line or a hair from one another`;
  const area = cut.areaShare === 0 ? "the same area" : `its area within ${Math.max(0.01, Math.round(cut.areaShare * 10000) / 100)} %`;
  return `its outline had ${why}; it came in with ${count(after)}, every corner of the file's within ${fineLengthText(Math.max(0.1, Math.round(cut.deviationMm * 10) / 10), units)} of it and ${area}`;
}
