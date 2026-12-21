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

/** Height at a station, clamped to the wall ends for a join just beyond a corner. */
export function wallProfileAt(profile: readonly WallBodyPoint[], s: number): { readonly baseMm: number; readonly topMm: number } {
  let a = profile[0] as WallBodyPoint;
  for (let i = 1; i < profile.length; i++) {
    const b = profile[i] as WallBodyPoint;
    if (b.atMm - a.atMm > 1e-6 && s <= b.atMm) {
      const t = Math.min(1, Math.max(0, (s - a.atMm) / (b.atMm - a.atMm)));
      return { baseMm: a.baseMm + (b.baseMm - a.baseMm) * t, topMm: a.topMm + (b.topMm - a.topMm) * t };
    }
    a = b;
  }
  return { baseMm: a.baseMm, topMm: a.topMm };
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
