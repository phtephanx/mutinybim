import type { ImportExtrusion, ImportPoint } from "@permitzip/bim-kernel";
import { BODY_OF, type MeshFace } from "./mesh-faces";

/**
 * A room's faces (a faceted brep, a surface model or a face set), checked against the prism read from them, and when
 * they aren't one, why not in words a person can check against the file. A room is one floor outline, so its faces
 * must prove that outline: they close round one solid (a side split across or along, its edges meeting in a T, still
 * closes), they all face the same way, and the solid's volume is the outline's (less any holes) times its height. Every
 * reason starts "faces", so the room rule can tell it from the other readings.
 */

/** Corners are one corner to this, mm (as `closedMesh` matches them). */
const SAME_CORNER_MM = 0.01;
/** A corner splits an edge (a T-junction) when it lies this close to it, mm. */
const ON_EDGE_MM = 0.05;
/** The prism reader's own tolerance, mm: a face within it of level, or of upright, is read as so. */
const PRISM_MM = 0.5;
/** Above this many corners times edges the T-junction search is skipped and edges must match end to end. */
const SPLIT_SEARCH_MAX = 4e7;

export const ROOM_SEPARATE_SOLIDS = "faces in more than one set, each its own solid";
const NOT_CLOSED = "faces that don't close round a solid";

type Edge = { readonly key: string; readonly from: string };

const keyOf = (p: ImportPoint): string => `${Math.round(p.x / SAME_CORNER_MM)},${Math.round(p.y / SAME_CORNER_MM)},${Math.round(p.z / SAME_CORNER_MM)}`;
const sub = (a: ImportPoint, b: ImportPoint): ImportPoint => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: ImportPoint, b: ImportPoint): number => a.x * b.x + a.y * b.y + a.z * b.z;

/** A loop's area vector (Newell's), measured from its first corner. */
function newell(loop: readonly ImportPoint[]): ImportPoint {
  const o = loop[0] ?? { x: 0, y: 0, z: 0 };
  const v = { x: 0, y: 0, z: 0 };
  loop.forEach((corner, i) => {
    const p = sub(corner, o), q = sub(loop[(i + 1) % loop.length] as ImportPoint, o);
    v.x += (p.y - q.y) * (p.z + q.z);
    v.y += (p.z - q.z) * (p.x + q.x);
    v.z += (p.x - q.x) * (p.y + q.y);
  });
  return v;
}

/**
 * Each face's edges, each split at every corner of the mesh that lies on it (where a side split across or along meets
 * it in a T), as undirected keys with the corner each runs from. Zero-length edges are left out.
 */
function faceEdges(faces: readonly MeshFace[]): Edge[][] {
  const corners = new Map<string, ImportPoint>();
  let edgeCount = 0;
  for (const f of faces) for (const loop of f.loops) {
    edgeCount += loop.length;
    for (const p of loop) corners.set(keyOf(p), p);
  }
  const search = corners.size * edgeCount <= SPLIT_SEARCH_MAX;
  const all = [...corners.entries()];
  // A hole runs the other way round from its face's outline. Its own winding isn't read (a bound's Orientation flag
  // isn't), so it is set from the outline's.
  const turned = (f: MeshFace): (readonly ImportPoint[])[] => {
    const [outer, ...holes] = f.loops;
    const o = outer ? newell(outer) : null;
    return [outer ?? [], ...holes.map((h) => (o && dot(newell(h), o) > 0 ? [...h].reverse() : h))];
  };
  return faces.map((f) => turned(f).flatMap((loop) => loop.flatMap((a, i): Edge[] => {
    const b = loop[(i + 1) % loop.length] as ImportPoint;
    const ka = keyOf(a), kb = keyOf(b);
    if (ka === kb) return [];
    const d = sub(b, a);
    const l2 = dot(d, d);
    const stops: { t: number; k: string }[] = [];
    if (search) {
      for (const [k, p] of all) {
        if (k === ka || k === kb) continue;
        const t = dot(sub(p, a), d) / l2;
        if (t <= 0 || t >= 1) continue;
        const off = sub(p, { x: a.x + d.x * t, y: a.y + d.y * t, z: a.z + d.z * t });
        if (dot(off, off) <= ON_EDGE_MM * ON_EDGE_MM) stops.push({ t, k });
      }
    }
    const keys = [ka, ...stops.sort((x, y) => x.t - y.t).map((s) => s.k), kb];
    return keys.slice(1).map((k, j) => {
      const from = keys[j] as string;
      return { key: from < k ? `${from}|${k}` : `${k}|${from}`, from };
    });
  })));
}

const MORE_THAN_ONE = "faces that make more than one closed solid (a cavity inside it, or one solid inside or beside another)";

/** How many groups of faces joined edge to edge: more than one is more than one solid. */
function shells(edges: readonly Edge[][]): number {
  const parent = edges.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i] as number)));
  const owner = new Map<string, number>();
  edges.forEach((face, i) => {
    for (const e of face) {
      const j = owner.get(e.key);
      if (j === undefined) owner.set(e.key, i);
      else parent[root(i)] = root(j);
    }
  });
  return new Set(edges.map((_, i) => root(i))).size;
}

/** How many faces use each edge piece. */
function edgeUses(edges: readonly Edge[][]): Map<string, number> {
  const uses = new Map<string, number>();
  for (const face of edges) for (const e of face) uses.set(e.key, (uses.get(e.key) ?? 0) + 1);
  return uses;
}

/** Whether faces close round a solid: every edge piece used by exactly two faces, T-junctions allowed. */
export function closedRoomFaces(faces: readonly MeshFace[]): boolean {
  const uses = edgeUses(faceEdges(faces));
  return uses.size > 0 && [...uses.values()].every((n) => n === 2);
}

/** Each face's outer loop's unit normal by the right hand (Newell's), and its area net of its holes; null when flat to nothing. */
function faceArea(face: MeshFace, origin: ImportPoint = { x: 0, y: 0, z: 0 }): { n: ImportPoint; area: number; at: ImportPoint } | null {
  const vec = (loop: readonly ImportPoint[]) => {
    const v = { x: 0, y: 0, z: 0 };
    loop.forEach((corner, i) => {
      const p = sub(corner, origin);
      const q = sub(loop[(i + 1) % loop.length] as ImportPoint, origin);
      v.x += (p.y - q.y) * (p.z + q.z);
      v.y += (p.z - q.z) * (p.x + q.x);
      v.z += (p.x - q.x) * (p.y + q.y);
    });
    return v;
  };
  const [outer, ...holes] = face.loops;
  if (!outer) return null;
  const v = vec(outer);
  const l = Math.hypot(v.x, v.y, v.z);
  if (l < 1e-9) return null;
  // Holes are taken off whichever way the file winds them.
  const holed = holes.reduce((sum, h) => sum + Math.hypot(...Object.values(vec(h))) / 2, 0);
  return { n: { x: v.x / l, y: v.y / l, z: v.z / l }, area: l / 2 - holed, at: sub(outer[0] as ImportPoint, origin) };
}

/**
 * The faces' signed volume (outward-facing faces give a positive one), and their total area. Measured from one of the
 * room's own corners: corners written a few thousandths of a millimetre apart tip each face a little, and measured from
 * the file's origin that tip grows with the distance, so a room some 100 km out lost the 0.5 mm tolerance.
 */
function volumeOf(faces: readonly MeshFace[]): { volume: number; area: number } {
  const origin = faces[0]?.loops[0]?.[0] ?? { x: 0, y: 0, z: 0 };
  let volume = 0, area = 0;
  for (const f of faces) {
    const a = faceArea(f, origin);
    if (!a) continue;
    volume += (dot(a.at, a.n) * a.area) / 3;
    area += a.area;
  }
  return { volume, area };
}

const planArea = (loop: readonly ImportPoint[]): number => {
  const o = loop[0];
  if (!o) return 0;
  return Math.abs(loop.reduce((s, corner, i) => {
    const p = sub(corner, o), q = sub(loop[(i + 1) % loop.length] as ImportPoint, o);
    return s + p.x * q.y - q.x * p.y;
  }, 0)) / 2;
};

const WOUND_BOTH_WAYS = "faces that don't all face the same way (some point into the room)";

/** Whether every face faces the same way: in closed faces, each edge piece is then run once each way. */
function windsOneWay(edges: readonly Edge[][]): boolean {
  const runs = new Map<string, Set<string>>();
  for (const face of edges) for (const e of face) {
    const set = runs.get(e.key) ?? new Set<string>();
    if (set.has(e.from)) return false;
    set.add(e.from);
    runs.set(e.key, set);
  }
  return true;
}

/**
 * Null when `faces` prove `prism`: they close round one solid, all face the same way, and enclose the prism's volume (to
 * the reader's 0.5 mm over their area). Else why not. Two solids in one shell (a box inside another, both facing out)
 * pass the prism reader as a room with a hole; their volume doesn't.
 */
export function roomPrismProblem(faces: readonly MeshFace[] | string, prism: ImportExtrusion): string | null {
  if (typeof faces === "string") return faces;
  const edges = faceEdges(faces);
  const uses = edgeUses(edges);
  if (uses.size === 0 || [...uses.values()].some((n) => n !== 2)) return NOT_CLOSED;
  if (shells(edges) > 1) return MORE_THAN_ONE;
  // Before the volume: a face wound the wrong way adds nothing to it when its plane passes the point it's measured from.
  if (!windsOneWay(edges)) return WOUND_BOTH_WAYS;
  const { volume, area } = volumeOf(faces);
  const net = planArea(prism.base) - (prism.holes ?? []).reduce((s, h) => s + planArea(h), 0);
  const want = net * Math.abs(prism.along.z);
  return Math.abs(Math.abs(volume) - want) <= PRISM_MM * area ? null : "faces whose volume isn't one prism's";
}

/**
 * Why `faces` aren't one upright prism: `fitted` is what the prism reader said (empty when it wasn't asked). Checked in
 * this order: unread faces, a face written twice, faces that don't close, more than one shell, a sloped face, a sliver
 * side, flat faces at more than two heights, and last faces facing different ways (what still blocks it once the
 * shape is right).
 */
export function roomFacesWhy(faces: readonly MeshFace[] | string, fitted: string): string {
  // Over a reader's limit: the count and the limit are the reason, since the faces may well be one prism.
  if (typeof faces === "string") return faces.startsWith(BODY_OF) ? faces : `faces that couldn't be read as one solid (${faces})`;
  const seen = new Set<string>();
  for (const f of faces) {
    const k = f.loops.flat().map(keyOf).sort().join(";");
    if (seen.has(k)) return "faces with one face written twice";
    seen.add(k);
  }
  const edges = faceEdges(faces);
  const uses = edgeUses(edges);
  const counts = [...uses.values()];
  if (counts.some((n) => n !== 2)) {
    return counts.every((n) => n % 2 === 0) ? "faces that meet more than twice along one edge (an outline that touches itself, say)" : NOT_CLOSED;
  }
  if (shells(edges) > 1) return MORE_THAN_ONE;
  const heights: number[] = [];
  for (const face of faces) {
    const a = faceArea(face, face.loops[0]?.[0]);
    const pts = face.loops.flat();
    if (!a || pts.length === 0) continue;
    const zs = pts.map((p) => p.z);
    const span = Math.max(...zs) - Math.min(...zs);
    if (span <= PRISM_MM) {
      const z = zs.reduce((s, v) => s + v, 0) / zs.length;
      if (!heights.some((h) => Math.abs(h - z) <= PRISM_MM)) heights.push(z);
      continue;
    }
    // How far it leans over its height: more than the reader's 0.5 mm is a slope, not a side.
    const lean = (Math.abs(a.n.z) / Math.sqrt(Math.max(1e-12, 1 - a.n.z * a.n.z))) * span;
    if (lean > PRISM_MM) return "faces with a sloped ceiling, floor or side";
    let wide = 0;
    for (const p of pts) for (const q of pts) wide = Math.max(wide, Math.hypot(p.x - q.x, p.y - q.y));
    if (wide < PRISM_MM) return "faces with a jog or sliver in the outline narrower than 0.5 mm";
  }
  if (heights.length > 2) return "faces with a ceiling or floor at more than one height";
  // Closed and otherwise a prism: what still blocks it is faces that don't all face the same way.
  if (!windsOneWay(edges)) return WOUND_BOTH_WAYS;
  if (fitted.startsWith(BODY_OF)) return fitted;
  return `faces that aren't one upright prism (${fitted || "not read as one"})`;
}
