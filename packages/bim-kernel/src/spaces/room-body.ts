import { PLACEMENT_MAX_HOLES, PLACEMENT_MAX_POINTS, type AreaPlacement } from "../placement/geometric";
import type { Room } from "../types";

/**
 * A room's body: how far its floor sits from its level and how tall it is. One reading for every path that needs it
 * (the IFC writer, the script read `ifc.roomBody`), so they never disagree.
 */

/** The most corners a room's outline, or one of its holes, keeps: what its area placement takes when it is edited. */
export const ROOM_OUTLINE_MAX_POINTS = PLACEMENT_MAX_POINTS;
/** The most holes (shafts) a room keeps. */
export const ROOM_HOLES_MAX = PLACEMENT_MAX_HOLES;
/** The tallest room kept, mm (an atrium through many storeys). */
export const ROOM_HEIGHT_MAX_MM = 100_000;

export interface RoomBody {
  /** Its floor above (negative: below) its level, mm. 0 when it sits on its level. */
  readonly floorOffsetMm: number;
  /** Floor to ceiling, mm, as stated on the room. Null: not stated (a writer then picks a height and names it). */
  readonly heightMm: number | null;
}

/** The stored floor controls both its level and its offset after an edit. The original partition can lag behind. */
export function roomFloorPlacement(room: Room): AreaPlacement | undefined {
  return room.placement?.kind === "area" ? room.placement : undefined;
}

/** The floor offset and stated height of a room, from its area placement and `heightMm`. Unusable values read as unstated. */
export function roomBody(room: Room): RoomBody {
  const placed = roomFloorPlacement(room);
  const offset = typeof placed?.offsetMm === "number" && Number.isFinite(placed.offsetMm) ? placed.offsetMm : 0;
  const height = room.heightMm;
  return { floorOffsetMm: offset + 0, heightMm: typeof height === "number" && Number.isFinite(height) && height > 0 ? height : null };
}

/** Why a height can't be a room's, or null. */
export function roomHeightProblem(heightMm: number): string | null {
  if (!Number.isFinite(heightMm) || heightMm <= 0) return "a room's height must be more than 0";
  if (heightMm > ROOM_HEIGHT_MAX_MM) return `a room here is at most ${ROOM_HEIGHT_MAX_MM / 1000} m tall`;
  return null;
}
