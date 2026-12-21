import type { ImportPoint } from "@permitzip/bim-kernel";

/**
 * One face of a mesh in world space: its loops, the outer bound first and any holes after it. Every way a file
 * writes a solid as faces (a faceted brep's shell, a surface model's face sets, an IfcTriangulatedFaceSet or an
 * IfcPolygonalFaceSet) is read into these, so one fitter reads them all (`meshPrismOf` in `geometry.ts`).
 */
export interface MeshFace {
  readonly loops: readonly (readonly ImportPoint[])[];
}

/** Corners are the same corner to this, mm (as `closedFaces` matched them). */
const SAME_CORNER_MM = 0.01;
/** Two faces lie in one plane when their normals agree to this cosine (about a quarter of a degree)... */
const COPLANAR_COS = 0.99999;
/** ...and every corner of each is this close to the other's plane, mm. */
const COPLANAR_MM = 0.5;

const key = (p: ImportPoint): string => `${Math.round(p.x / SAME_CORNER_MM)},${Math.round(p.y / SAME_CORNER_MM)},${Math.round(p.z / SAME_CORNER_MM)}`;
const edgeKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** A loop's area vector (Newell's): its direction the loop's normal by the right hand, its length twice its area. */
function newell(loop: readonly ImportPoint[]): ImportPoint {
  const n = { x: 0, y: 0, z: 0 };
  loop.forEach((p, i) => {
    const q = loop[(i + 1) % loop.length] as ImportPoint;
    n.x += (p.y - q.y) * (p.z + q.z);
    n.y += (p.z - q.z) * (p.x + q.x);
    n.z += (p.x - q.x) * (p.y + q.y);
  });
  return n;
}

/** The loop's edges as corner keys, repeated corners (a zero-length edge) left out. */
function edges(loop: readonly ImportPoint[]): [string, string][] {
  const keys = loop.map(key);
  const out: [string, string][] = [];
  keys.forEach((k, i) => {
    const next = keys[(i + 1) % keys.length] as string;
    if (k !== next) out.push([k, next]);
  });
  return out;
}

/**
 * Whether the faces close round a solid: every edge of every loop shared by exactly two faces (corners matched to
 * 0.01 mm). A surface model or a face set needn't be closed, and an open one says nothing about a solid.
 */
export function closedMesh(faces: readonly MeshFace[]): boolean {
  const count = new Map<string, number>();
  for (const face of faces) {
    for (const loop of face.loops) {
      if (loop.length < 3) return false;
      for (const [a, b] of edges(loop)) {
        const k = edgeKey(a, b);
        count.set(k, (count.get(k) ?? 0) + 1);
      }
    }
  }
  return count.size > 0 && [...count.values()].every((n) => n === 2);
}

/**
 * The faces with each set of neighbouring faces that lie in one plane put together as one face: a triangulated
 * mesh's triangles back into the polygons they were cut from (a prism's caps and sides). Faces meet along an edge
 * both have (corners to 0.01 mm); they lie in one plane when their normals agree within about a quarter of a degree
 * and each one's corners are within 0.5 mm of the other's plane. A merged face's loops are the edges only one of its
 * pieces has, joined end to end: the widest is its outer bound, the rest holes. A face with holes of its own, or a
 * group whose edges don't join into simple loops, is left as it was. Faces come back in the order of their first
 * piece.
 */
export function mergeCoplanar(faces: readonly MeshFace[]): MeshFace[] {
  const n = faces.length;
  const plane: ({ normal: ImportPoint; offset: number } | null)[] = faces.map((face) => {
    if (face.loops.length !== 1) return null;
    const loop = face.loops[0] as readonly ImportPoint[];
    const v = newell(loop);
    const l = Math.hypot(v.x, v.y, v.z);
    if (!(l > 1e-9)) return null;
    const normal = { x: v.x / l, y: v.y / l, z: v.z / l };
    const offset = loop.reduce((s, p) => s + normal.x * p.x + normal.y * p.y + normal.z * p.z, 0) / loop.length;
    return { normal, offset };
  });
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i] as number] as number;
      i = parent[i] as number;
    }
    return i;
  };
  const onPlane = (i: number, j: number): boolean => {
    const pi = plane[i];
    const pj = plane[j];
    if (!pi || !pj) return false;
    // Either way round: a file may wind neighbouring faces against each other.
    if (Math.abs(pi.normal.x * pj.normal.x + pi.normal.y * pj.normal.y + pi.normal.z * pj.normal.z) < COPLANAR_COS) return false;
    const near = (p: { normal: ImportPoint; offset: number }, face: MeshFace) =>
      (face.loops[0] as readonly ImportPoint[]).every((q) => Math.abs(p.normal.x * q.x + p.normal.y * q.y + p.normal.z * q.z - p.offset) <= COPLANAR_MM);
    return near(pi, faces[j] as MeshFace) && near(pj, faces[i] as MeshFace);
  };
  const byEdge = new Map<string, number[]>();
  faces.forEach((face, i) => {
    if (!plane[i]) return;
    for (const [a, b] of edges(face.loops[0] as readonly ImportPoint[])) {
      const k = edgeKey(a, b);
      const list = byEdge.get(k);
      if (list) list.push(i);
      else byEdge.set(k, [i]);
    }
  });
  let merged = false;
  for (const list of byEdge.values()) {
    if (list.length !== 2) continue;
    const [i, j] = list as [number, number];
    if (find(i) !== find(j) && onPlane(i, j)) {
      parent[find(i)] = find(j);
      merged = true;
    }
  }
  if (!merged) return [...faces];
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const g = groups.get(root);
    if (g) g.push(i);
    else groups.set(root, [i]);
  }
  const out: MeshFace[] = [];
  for (const members of groups.values()) {
    if (members.length === 1) {
      out.push(faces[members[0] as number] as MeshFace);
      continue;
    }
    const loops = boundaryLoops(members.map((i) => faces[i] as MeshFace));
    if (loops) out.push({ loops });
    else for (const i of members) out.push(faces[i] as MeshFace);
  }
  return out;
}

/**
 * The edges only one of the pieces has, joined end to end into loops, the widest first; null when they don't join
 * into simple loops (a corner where more than two such edges meet).
 */
function boundaryLoops(pieces: readonly MeshFace[]): ImportPoint[][] | null {
  const count = new Map<string, number>();
  const corner = new Map<string, ImportPoint>();
  for (const piece of pieces) {
    const loop = piece.loops[0] as readonly ImportPoint[];
    for (const p of loop) corner.set(key(p), p);
    for (const [a, b] of edges(loop)) {
      const k = edgeKey(a, b);
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  const next = new Map<string, string[]>();
  for (const [k, c] of count) {
    if (c !== 1) continue;
    const [a, b] = k.split("|") as [string, string];
    next.set(a, [...(next.get(a) ?? []), b]);
    next.set(b, [...(next.get(b) ?? []), a]);
  }
  if (next.size === 0 || [...next.values()].some((ends) => ends.length !== 2)) return null;
  const loops: ImportPoint[][] = [];
  const seen = new Set<string>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const keys: string[] = [start];
    seen.add(start);
    let prev = start;
    let cur = (next.get(start) as string[])[0] as string;
    while (cur !== start) {
      if (seen.has(cur)) return null;
      seen.add(cur);
      keys.push(cur);
      const ends = next.get(cur) as string[];
      const step = ends[0] === prev ? (ends[1] as string) : (ends[0] as string);
      prev = cur;
      cur = step;
    }
    if (keys.length < 3) return null;
    loops.push(keys.map((k) => corner.get(k) as ImportPoint));
  }
  const size = (loop: readonly ImportPoint[]) => {
    const v = newell(loop);
    return Math.hypot(v.x, v.y, v.z);
  };
  return loops.sort((a, b) => size(b) - size(a));
}

/** How `overLimit` words start. */
export const BODY_OF = "a body of ";

/**
 * Why a body has more than a reader's limit, naming the count and the limit: `a body of 3,002 faces, more than the
 * 256 searched for a prism`. A room says it as its reason (`roomFacesWhy`); the shape may still be a prism.
 */
export const overLimit = (n: number, what: string, max: number, read: string, count: "exact" | "minimum" = "exact"): string =>
  `${BODY_OF}${count === "minimum" ? "at least " : ""}${n.toLocaleString("en-US")} ${what}, more than the ${max.toLocaleString("en-US")} ${read}`;
