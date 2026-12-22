import type { BimElement, Vec2, Wall, WallBodyPoint } from "../types";

/**
 * A wall's body profile for drawing: the derived one, else a flat body
 * raised by its base offset (start to end), else null (it stands on its
 * level, `height` tall: drawn as it always was).
 */
export function wallBodyProfile(el: BimElement): readonly WallBodyPoint[] | null {
  if (el.kind !== "wall") return null;
  if (el.bodyProfile && el.bodyProfile.length >= 2) return el.bodyProfile;
  const p = el.placement?.kind === "line" ? el.placement : null;
  const a = p?.startOffsetMm ?? 0;
  const b = p?.endOffsetMm ?? a;
  if (a === 0 && b === 0) return null;
  const length = Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y);
  return [
    { atMm: 0, baseMm: a, topMm: a + el.height },
    { atMm: Math.round(length), baseMm: b, topMm: b + el.height },
  ];
}

/**
 * Joins and head gaps stop at the wall ends. Openings and analytical boundaries
 * extend the first or last sloping segment to the requested station.
 */
export function wallProfileAt(profile: readonly WallBodyPoint[], s: number, ends: "clamp" | "extend" = "clamp"): { readonly baseMm: number; readonly topMm: number } {
  let segment = -1;
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1] as WallBodyPoint;
    const b = profile[i] as WallBodyPoint;
    const run = b.atMm - a.atMm;
    if (ends === "clamp" ? run <= 1e-6 : run < 1e-6) continue;
    if (s <= b.atMm) {
      segment = i;
      break;
    }
    if (ends === "extend") segment = i;
  }
  if (segment === -1) {
    const end = profile[ends === "clamp" ? profile.length - 1 : 0] as WallBodyPoint;
    return { baseMm: end.baseMm, topMm: end.topMm };
  }
  const a = profile[segment - 1] as WallBodyPoint;
  const b = profile[segment] as WallBodyPoint;
  const u = (s - a.atMm) / (b.atMm - a.atMm);
  const t = ends === "clamp" ? Math.min(1, Math.max(0, u)) : u;
  return { baseMm: a.baseMm + (b.baseMm - a.baseMm) * t, topMm: a.topMm + (b.topMm - a.topMm) * t };
}

/** Sample a wall's `bodyProfile` (or flat height) at distance `sMm` from wall start, returning mm above wall's level. */
export function sampleWallProfileMm(el: BimElement, sMm: number, defaultHeightMm: number): { readonly baseMm: number; readonly topMm: number } {
  const profile = wallBodyProfile(el);
  if (!profile || profile.length < 2) {
    const h = el.kind === "wall" && Number.isFinite(el.height) && el.height > 0 ? el.height : defaultHeightMm;
    return { baseMm: 0, topMm: h };
  }
  return wallProfileAt(profile, sMm, "extend");
}

/**
 * The base elevation (mm above the wall's own level) at distance `sMm` along
 * the wall from its start. Matches the base surface `hostSolidBlocks` cuts
 * voids against (`bodyProfile`, `startOffsetMm`, and `endOffsetMm`), or `0`
 * when the wall stands flat on its level.
 */
export function wallBaseAtMm(el: BimElement, sMm: number): number {
  return sampleWallProfileMm(el, sMm, 0).baseMm;
}

/**
 * Vertical envelope relative to the wall's own level. A room trace can ignore a wall
 * wholly below its level. A join needs the local height at the meeting point.
 */
export function wallSpan(wall: Wall, at?: Vec2): { readonly base: number; readonly top: number } {
  const points = wallBodyProfile(wall);
  if (!points) return { base: 0, top: wall.height };
  if (at) {
    const dx = wall.end.x - wall.start.x;
    const dy = wall.end.y - wall.start.y;
    const length = Math.hypot(dx, dy);
    const station = length ? ((at.x - wall.start.x) * dx + (at.y - wall.start.y) * dy) / length : 0;
    const { baseMm, topMm } = wallProfileAt(points, station);
    return { base: baseMm, top: topMm };
  }
  let base = Infinity;
  let top = -Infinity;
  for (const p of points) {
    base = Math.min(base, p.baseMm);
    top = Math.max(top, p.topMm);
  }
  return { base, top };
}
