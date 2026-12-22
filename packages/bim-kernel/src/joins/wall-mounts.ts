import { authoredFieldValue, refuse, type AuthoredWrite } from "../command-core";
import { cross, dot, length, sub, unit } from "../geometry";
import type { TrackedReader } from "../model";
import { wallRecessOf } from "../parts";
import { partsHostedOnWalls } from "../spatial";
import { asElementId, type BimElement, type ElementId } from "../types";

// The moved endpoint is stored on a 0.001 mm grid. Even an exact diagonal
// trim can acquire half a grid step of rounding in each coordinate.
const endpointRoundingMm = Math.SQRT2 * 0.0005 + 1e-9;

/**
 * Keep face-mounted parts in place when a wall end slides along its line,
 * whether dragged directly or carried by a joined wall. Author the station
 * before finish-face propagation so connected runs don't move spuriously.
 */
export function rebaseWallMounts(
  reader: TrackedReader,
  working: Record<string, BimElement>,
  touched: { add(id: ElementId): unknown },
  authored: AuthoredWrite[],
  ids: readonly ElementId[],
  moved?: ReadonlyMap<string, unknown>,
): void {
  const base = reader.model.elements;
  const trims = new Map<string, { shift: number; span: number; flipped: boolean }>();
  for (const id of ids) {
    const before = base[id];
    const after = working[id];
    if (before?.kind !== "wall" || after?.kind !== "wall" || moved?.has(id)) continue;
    const start = sub(after.start, before.start);
    const end = sub(after.end, before.end);
    // No change or both ends moved together. Turns follow the usual face hook.
    const startMoved = start.x !== 0 || start.y !== 0;
    const endMoved = end.x !== 0 || end.y !== 0;
    if (startMoved === endMoved) continue;
    const axis = unit(sub(before.end, before.start));
    if (Math.abs(cross(sub(start, end), axis)) > endpointRoundingMm) continue;
    const line = sub(after.end, after.start);
    trims.set(id, { shift: dot(start, axis), span: length(line), flipped: dot(line, axis) <= 0 });
  }
  if (!trims.size) return;
  // A selected part may have snapped to a carried wall before the corner
  // followed. Rebase its requested position, not its original one.
  const selected = moved && Array.from(moved.keys(), id => asElementId(id));
  for (const part of partsHostedOnWalls(base, working, new Set(trims.keys()), selected)) {
    if (part.host?.kind !== "wall_face") continue;
    const wallId = asElementId(part.host.elementId);
    const trim = trims.get(wallId);
    if (!trim) continue;
    reader.get(part.id);
    const type = reader.get(part.typeId);
    const recess = type.kind === "part_type" ? wallRecessOf(type.definition) : null;
    const half = (recess?.widthMm ?? 0) / 2;
    const station = part.host.stationMm - trim.shift;
    if (trim.flipped || station < half - 1e-9 || station + half > trim.span + 1e-9) {
      refuse("invalid_value", `${part.mark || part.id} would no longer fit on Wall ${wallId}. Move the part first or shorten the wall less.`, [wallId, part.id]);
    }
    const stationMm = Math.max(0, station);
    if (stationMm === part.host.stationMm) continue;
    const next = { ...part, host: { ...part.host, stationMm } };
    const value = authoredFieldValue(next, "host");
    if (value === undefined) throw Error("Missing wall-face host value");
    working[part.id] = next;
    touched.add(part.id);
    authored.push({ elementId: part.id, field: "host", value });
  }
}
