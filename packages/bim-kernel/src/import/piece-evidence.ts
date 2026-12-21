import { signedPolygonArea } from "../placement/area-pieces";
import type { Vec2 } from "../types";
import { cornersAtTwoEnds, prismFromFaces, simpleRing } from "./prism-evidence";
import type { ImportPiece, ImportPoint } from "./types";

// As in prism-evidence: only the noise of transforming between frames (mm).
const EPS_MM = 1e-6;

/**
 * One solid of several (`ImportGeometry.pieces`) proved exact, in the frame its points were given in: a right prism
 * or a cylinder pushed along any direction, upright, level or sloped.
 *
 * `prism`: its outline `profile` in the plane through `origin` across `axis`, along `across` (x) and `axis × across`
 * (y), counter-clockwise seen from the end it is pushed towards, pushed `length` along `axis`.
 * `cylinder`: its circle about `origin`, pushed `length` along `axis`.
 *
 * `axis` points up when it isn't level, else it points along +x (or +y when it runs north-south); `across` is level
 * (`axis` turned a quarter about the vertical) unless `axis` is plumb, when it is +x. So copies drawn alike come out
 * with the same numbers whichever way the file ran their edges.
 */
export type PieceSolid =
  | { readonly kind: "prism"; readonly origin: ImportPoint; readonly axis: ImportPoint; readonly across: ImportPoint; readonly profile: readonly Vec2[]; readonly length: number }
  | { readonly kind: "cylinder"; readonly origin: ImportPoint; readonly axis: ImportPoint; readonly radius: number; readonly length: number };

/** Why a piece read exactly still isn't one solid a part keeps. */
export const PIECE_NOT_PRISM = "a solid that isn't a right prism or cylinder";
export const PIECE_OBLIQUE = "a prism pushed at a slant to its own outline";

/**
 * The exact solid one piece is, its points first put through `local` (a turn and move into the part's own frame).
 * Every face checked, as for one solid (`prismFromEvidence`); a text says why it isn't one a part keeps.
 */
export function solidFromPiece(piece: ImportPiece, local: (p: ImportPoint) => ImportPoint): PieceSolid | string {
  if (piece.unread) return piece.unread;
  const evidence = piece.boxEvidence;
  if (evidence === "extrusion" || evidence === "circle") {
    const [solid] = piece.extrusions;
    if (piece.extrusions.length !== 1 || !solid || solid.outerBound || solid.holes || solid.topCuts || solid.footCuts) return PIECE_NOT_PRISM;
    const base = solid.base.map(local);
    const far = local({ x: solid.base[0]!.x + solid.along.x, y: solid.base[0]!.y + solid.along.y, z: solid.base[0]!.z + solid.along.z });
    const along = sub(far, base[0]!);
    const length = norm(along);
    if (!(length > EPS_MM) || base.length < 3 || ![...base, along].every(finite)) return PIECE_NOT_PRISM;
    const d = scale(along, 1 / length);
    // A right prism: its outline in one plane square across the push. Pushed at a slant to it, it is oblique.
    if (base.some((p) => Math.abs(dot(sub(p, base[0]!), d)) > EPS_MM)) return PIECE_OBLIQUE;
    const axis = canonical(d);
    const flip = dot(axis, d) < 0;
    const start = flip ? base.map((p) => add(p, along)) : base;
    if (evidence === "circle") {
      const circle = solid.circle;
      if (!circle || !(circle.radius > EPS_MM) || !finite(circle.centre)) return PIECE_NOT_PRISM;
      const centre = local(circle.centre);
      if (Math.abs(dot(sub(centre, base[0]!), d)) > EPS_MM) return PIECE_NOT_PRISM;
      return { kind: "cylinder", origin: flip ? add(centre, along) : centre, axis, radius: steady(circle.radius), length: steady(length) };
    }
    const across = acrossOf(axis), up = cross(axis, across);
    const o = start[0]!;
    const ring = simpleRing(start.map((p) => ({ x: dot(sub(p, o), across), y: dot(sub(p, o), up) })));
    if (typeof ring === "string") return ring;
    if (!ring) return PIECE_NOT_PRISM;
    return prismAt(o, axis, across, ring, length);
  }
  if (!evidence || piece.extrusions.length) return PIECE_NOT_PRISM;
  return prismFromPieceFaces(evidence.faces.map((f) => f.map(local)), evidence.precisionMm);
}

/**
 * A right prism from faces, pushed along any direction: a direction along one of its edges along which every corner is
 * at one of two ends. In the frame (across, up, along) it stands upright, so the upright reader finds its outline and
 * checks every face against it.
 */
function prismFromPieceFaces(faces: readonly (readonly ImportPoint[])[], precisionMm: number | undefined): PieceSolid | string {
  if (faces.length < 5 || faces.some((face) => face.length < 3 || !face.every(finite))) return PIECE_NOT_PRISM;
  const o = faces[0]![0]!;
  const seen = new Set<string>();
  let why: string | null = null;
  for (const face of faces) {
    for (const [i, p] of face.entries()) {
      const edge = sub(face[(i + 1) % face.length]!, p);
      const length = norm(edge);
      if (!(length > EPS_MM)) continue;
      const axis = canonical(scale(edge, 1 / length));
      // A key a little coarser than the noise, so one line is tried once.
      const key = `${Math.round(axis.x * 1e6)},${Math.round(axis.y * 1e6)},${Math.round(axis.z * 1e6)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!cornersAtTwoEnds(faces, (v) => dot(sub(v, o), axis), precisionMm)) continue;
      const across = acrossOf(axis), up = cross(axis, across);
      const upright = prismFromFaces(faces.map((f) => f.map((v): ImportPoint => {
        const q = sub(v, o);
        return { x: dot(q, across), y: dot(q, up), z: dot(q, axis) };
      })), 0, precisionMm);
      if (typeof upright === "string") why ??= upright;
      if (!upright || typeof upright === "string" || upright.shape.kind !== "extrusion") continue;
      const u = upright.origin;
      const start = add(o, add(add(scale(across, u.x), scale(up, u.y)), scale(axis, u.z)));
      return prismAt(start, axis, across, upright.shape.profile, upright.height);
    }
  }
  return why ?? PIECE_NOT_PRISM;
}

/** The prism, its outline counter-clockwise (seen from the end it is pushed to) and its numbers kept steady. */
function prismAt(origin: ImportPoint, axis: ImportPoint, across: ImportPoint, ring: readonly Vec2[], length: number): PieceSolid {
  const profile = ring.map((q) => ({ x: steady(q.x), y: steady(q.y) }));
  return { kind: "prism", origin, axis, across, profile: signedPolygonArea(profile) < 0 ? profile.reverse() : profile, length: steady(length) };
}

/** A direction pointing up, or along +x, or +y when level north-south: the one way of a line a piece is pushed along. */
function canonical(d: ImportPoint): ImportPoint {
  const flip = d.z < -EPS_MM || (Math.abs(d.z) <= EPS_MM && (d.x < -EPS_MM || (Math.abs(d.x) <= EPS_MM && d.y < 0)));
  return flip ? scale(d, -1) : d;
}

/** Level and square across `axis` (a quarter turn about the vertical from its plan direction), or +x when `axis` is plumb. */
function acrossOf(axis: ImportPoint): ImportPoint {
  const plan = Math.hypot(axis.x, axis.y);
  return plan > EPS_MM ? { x: -axis.y / plan, y: axis.x / plan, z: 0 } : { x: 1, y: 0, z: 0 };
}

const add = (a: ImportPoint, b: ImportPoint): ImportPoint => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a: ImportPoint, b: ImportPoint): ImportPoint => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const scale = (a: ImportPoint, k: number): ImportPoint => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a: ImportPoint, b: ImportPoint): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: ImportPoint, b: ImportPoint): ImportPoint => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: ImportPoint): number => Math.hypot(a.x, a.y, a.z);
const finite = (p: ImportPoint): boolean => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
/** Stored lengths to a millionth of a millimetre, as the part rule rounds a box. */
const steady = (n: number): number => Math.round(n * 1e6) / 1e6 + 0;
