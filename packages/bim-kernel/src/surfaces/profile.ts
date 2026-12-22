import type { SurfaceProfilePiece } from "../registry/kind-row-faces";

export const PROFILE_EPS_MM = 1e-6;

interface RankedPiece {
  readonly surface: number;
  readonly rank: number;
  readonly finite: boolean;
  readonly piece: SurfaceProfilePiece;
}

function heightOn(p: SurfaceProfilePiece, atMm: number): number {
  if (atMm === p.fromMm) return p.fromElevationMm;
  if (atMm === p.toMm) return p.toElevationMm;
  return p.fromElevationMm + ((atMm - p.fromMm) / (p.toMm - p.fromMm)) * (p.toElevationMm - p.fromElevationMm);
}

/** A profile can also come straight from an evaluator, with pieces in face
 * order. Already combined profiles take the linear check and allocate nothing. */
export function orderedSurfaceProfile(rows: readonly SurfaceProfilePiece[], lengthMm: number): readonly SurfaceProfilePiece[] {
  let end = 0;
  for (const row of rows) {
    if (!(row.fromMm >= end && row.toMm > row.fromMm && row.toMm <= lengthMm)) {
      return combineSurfaceProfiles([rows], lengthMm, "first");
    }
    end = row.toMm;
  }
  return rows;
}

/** Resolve one or more surfaces along the same line. Overlapping surfaces
 * follow the caller's choice. Within a single surface, flag conflicting
 * heights so measurements cannot depend on triangle order. */
export function combineSurfaceProfiles(
  profiles: readonly (readonly SurfaceProfilePiece[])[],
  lengthMm: number,
  pick: "highest" | "lowest" | "first",
): readonly SurfaceProfilePiece[] {
  const pieces: RankedPiece[] = [];
  for (const [surface, rows] of profiles.entries()) {
    for (const piece of rows) {
      if (!Number.isFinite(piece.fromMm) || !Number.isFinite(piece.toMm)) continue;
      const finite = Number.isFinite(piece.fromElevationMm) && Number.isFinite(piece.toElevationMm);
      if (piece.toMm - piece.fromMm > PROFILE_EPS_MM) pieces.push({ surface, rank: pieces.length, finite, piece });
    }
  }

  const clamp = (mm: number): number => Math.min(lengthMm, Math.max(0, mm));
  const stops = [...new Set(pieces.flatMap(({ piece }) => [clamp(piece.fromMm), clamp(piece.toMm)]))].sort((x, y) => x - y);
  pieces.sort((x, y) => x.piece.fromMm - y.piece.fromMm);
  let open: RankedPiece[] = [];
  const out: { piece: SurfaceProfilePiece; fromMm: number; toMm: number; conflicting: boolean }[] = [];
  const emit = (front: RankedPiece, fromMm: number, toMm: number): void => {
    const { piece } = front;
    // Point queries use the first face of each surface. Keep those heights for
    // display, but do not let a different face order turn a depth check green.
    // The difference of two straight heights is largest at one of the ends.
    const conflicting = !!piece.conflicting || (open.length > 1 && open.some((other) => {
      if (other === front || (pick === "first" && other.surface > front.surface)) return false;
      if (!other.finite || other.piece.conflicting) return true;
      const changesHeight = (at: number): boolean => {
        const delta = heightOn(other.piece, at) - heightOn(piece, at);
        if (other.surface === front.surface) return Math.abs(delta) > PROFILE_EPS_MM;
        // A hidden face of a different surface matters only if it could win.
        return pick === "highest" ? delta > PROFILE_EPS_MM : delta < -PROFILE_EPS_MM;
      };
      return changesHeight(fromMm) || changesHeight(toMm);
    }));
    const last = out[out.length - 1];
    if (last?.piece === piece && last.conflicting === conflicting && fromMm - last.toMm <= PROFILE_EPS_MM) last.toMm = toMm;
    else out.push({ piece, fromMm, toMm, conflicting });
  };

  let next = 0;
  for (const [i, to] of stops.entries()) {
    const from = stops[i - 1];
    if (from === undefined) continue;
    for (let row = pieces[next]; row && row.piece.fromMm <= from; row = pieces[++next]) open.push(row);
    open = open.filter(({ piece }) => piece.toMm > from);
    if (to - from <= PROFILE_EPS_MM) continue;
    // Only finite faces supply heights. Keep malformed ones in the sweep:
    // their extent is still known and must flag any conflicting overlap.
    const usable = open.every((row) => row.finite) ? open : open.filter((row) => row.finite);
    const here = usable.length < 2 ? usable : usable.sort((x, y) => x.rank - y.rank).filter((row, j) => usable[j - 1]?.surface !== row.surface);
    const first = here[0];
    if (!first) continue;
    if (pick === "first" || here.length === 1) {
      emit(first, from, to);
      continue;
    }
    const cuts = [from, to];
    for (const [j, p] of here.entries()) {
      for (const q of here.slice(j + 1)) {
        const atFrom = heightOn(p.piece, from) - heightOn(q.piece, from);
        const atTo = heightOn(p.piece, to) - heightOn(q.piece, to);
        if (atFrom * atTo < 0) cuts.push(from + ((to - from) * atFrom) / (atFrom - atTo));
      }
    }
    cuts.sort((x, y) => x - y);
    for (const [j, hi] of cuts.entries()) {
      const lo = cuts[j - 1];
      if (lo === undefined || hi - lo <= PROFILE_EPS_MM) continue;
      const height = (row: RankedPiece): number => heightOn(row.piece, (lo + hi) / 2);
      const front = here.reduce((best, row) => ((pick === "highest" ? height(row) > height(best) : height(row) < height(best)) ? row : best), first);
      emit(front, lo, hi);
    }
  }
  return out.map(({ piece, fromMm, toMm, conflicting }) => ({
    fromMm, toMm, fromElevationMm: heightOn(piece, fromMm), toElevationMm: heightOn(piece, toMm),
    ...(conflicting ? { conflicting: true as const } : {}),
  }));
}
