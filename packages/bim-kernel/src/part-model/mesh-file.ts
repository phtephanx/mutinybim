import type { TriangleMesh } from "@permitzip/bim-geometry";
import { meshBounds } from "./mat4";
import { parseContentDigest } from "../authorship/canonical";
import { sha384Digest } from "../authorship/sha384";
import { mergeHolesIntoRing, signedArea2, triangulatePolygon2 } from "../drawing/cap-triangles";
import { asElementId, type BimElement, type ElementId, type ModelElementBase, type Vec2 } from "../types";
import { addImportedBodyFallback, importedBodiesChanged } from "./bodies";
import type { PartTypeDefinition } from "../parts";
import { PART_MODEL_SCHEMA_2, type ImportedBodyRef, type PartModel2 } from "./schema-2";

/**
 * Mesh files: a part's exact shape as triangles, kept beside the model and named by its content digest, never inline.
 *
 * - The **file** (`mbmesh`, below) holds the triangles. A host keeps it (`MeshFileStore`): the dev server in a folder
 *   beside its linked models, a hosted model in its object store.
 * - A **`mesh_file` record** in the model names it by digest, with its size and what it measures, so the model knows
 *   which files it needs, and its counts, box, volume and area read without the file. Several types may name one.
 * - A **part type** draws it as a modeled part with one imported body (`format: "mbmesh"`, `contentHash` the digest,
 *   `fileId` the record's id): the path a vendor's glTF body already takes. The kernel never opens the file: a host
 *   loads it (`MeshFileBodies`), and a body not loaded is said in words, never drawn as another shape.
 *
 * File layout (little-endian):
 *
 *   bytes 0–7    "MBMESH01" (ASCII)
 *   bytes 8–11   vertex count V (uint32)
 *   bytes 12–15  triangle count T (uint32)
 *   then         V × (x, y, z) float64, millimetres, in the part's own frame, z up
 *   then         T × (a, b, c) uint32 vertex numbers from 0, counter-clockwise seen from outside
 *
 * Its digest is `sha384:` of the whole file. Float64, so an export writes back the numbers the file was read from.
 */

export const MESH_FILE_KIND = "mesh_file";
export const MESH_FILE_FORMAT = "mbmesh";
const MAGIC = "MBMESH01";
const HEADER_BYTES = 16;

/**
 * The most a mesh file holds: the limits a vendor's body already has (bim-geometry `IMPORT_LIMITS`), so a mesh file
 * is never bigger than a body the editor would take. 500,000 corners and 300,000 triangles make at most 15.6 MB.
 */
export const MESH_FILE_LIMITS = { vertices: 500_000, triangles: 300_000, extentMm: 300_000 } as const;

/** Box of a mesh in its part's frame, millimetres. */
export interface MeshFileBounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/** What the model keeps about a mesh file. */
export interface MeshFileInfo {
  readonly digest: string;
  readonly format: typeof MESH_FILE_FORMAT;
  /** Size of the file, bytes. */
  readonly bytes: number;
  readonly vertices: number;
  readonly triangles: number;
  readonly unit: "mm";
  readonly bounds: MeshFileBounds;
  /** The solid's volume, mm³, from its triangles. */
  readonly volumeMm3: number;
  /** Its surface area, mm², from its triangles. */
  readonly areaMm2: number;
}

/** A mesh file the model names (a record outside the element union, `kinds/records/rows.ts`). */
export interface MeshFileRecord extends ModelElementBase {
  readonly kind: typeof MESH_FILE_KIND;
  /**
   * Everything it holds, all read from the file. No import's provenance: a record is named and written by its content
   * alone, so two imports sharing a shape (two linked files, two branches) add the very same record.
   */
  readonly mesh: MeshFileInfo;
}

/** A mesh read back from its file. */
export interface MeshFileMesh {
  readonly positions: Float64Array;
  readonly indices: Uint32Array;
}

/** Box of float64 corners (bim-geometry's `meshBounds` reads float32). */
function boundsOf(positions: ArrayLike<number>): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a] as number;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
    }
  }
  return positions.length === 0 ? { min: [0, 0, 0], max: [0, 0, 0] } : { min, max };
}

/** The file of a mesh, in the layout above. */
export function encodeMeshFile(positions: ArrayLike<number>, indices: ArrayLike<number>): Uint8Array {
  const v = positions.length / 3;
  const t = indices.length / 3;
  const out = new Uint8Array(HEADER_BYTES + v * 24 + t * 12);
  const view = new DataView(out.buffer);
  for (let i = 0; i < MAGIC.length; i++) out[i] = MAGIC.charCodeAt(i);
  view.setUint32(8, v, true);
  view.setUint32(12, t, true);
  let at = HEADER_BYTES;
  for (let i = 0; i < positions.length; i++, at += 8) view.setFloat64(at, positions[i] ?? 0, true);
  for (let i = 0; i < indices.length; i++, at += 4) view.setUint32(at, indices[i] ?? 0, true);
  return out;
}

/** A mesh file read back, or why it can't be one. Every number is checked: a file is data from outside. */
export function decodeMeshFile(bytes: Uint8Array): MeshFileMesh | string {
  if (bytes.length < HEADER_BYTES) return "it is too short to be a mesh file";
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC.charCodeAt(i)) return "it isn't a mesh file (MBMESH01)";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const v = view.getUint32(8, true);
  const t = view.getUint32(12, true);
  if (v > MESH_FILE_LIMITS.vertices || t > MESH_FILE_LIMITS.triangles) return `it has ${v} corners and ${t} triangles; at most ${MESH_FILE_LIMITS.vertices} and ${MESH_FILE_LIMITS.triangles}`;
  if (bytes.length !== HEADER_BYTES + v * 24 + t * 12) return "its length doesn't match the counts in it";
  const positions = new Float64Array(v * 3);
  let at = HEADER_BYTES;
  for (let i = 0; i < positions.length; i++, at += 8) {
    const n = view.getFloat64(at, true);
    if (!Number.isFinite(n)) return "it has a corner that isn't a number";
    positions[i] = n;
  }
  const indices = new Uint32Array(t * 3);
  for (let i = 0; i < indices.length; i++, at += 4) {
    const k = view.getUint32(at, true);
    if (k >= v) return `triangle ${Math.floor(i / 3) + 1} names corner ${k + 1}, which isn't in the file`;
    indices[i] = k;
  }
  return { positions, indices };
}

/** A mesh the checks passed: closed, every edge between two triangles, wound outwards, with a volume. */
export interface CheckedMesh extends MeshFileMesh {
  readonly volumeMm3: number;
  readonly areaMm2: number;
  /** Triangles turned so every one faces out (the file wound some or all of them inwards). */
  readonly turned: number;
  /** Triangles left out that had two corners in one place (they have no area and cover nothing). */
  readonly collapsed: number;
  /** Corners given twice at the same place, merged. */
  readonly merged: number;
}

/**
 * Check triangles (`positions` mm, `indices` three per triangle) as one exact solid, as a mesh file holds it, or say
 * why they aren't one. In order:
 *
 * 1. Corners at exactly the same place are one corner (files repeat them per face); nothing is moved. A −0 is 0.
 * 2. A triangle with two corners in one place has no area and is left out (its edges pair with each other).
 * 3. Every edge must be shared by exactly two triangles: the surface is closed (no gap) and nowhere three or more
 *    faces meet on one edge (non-manifold).
 * 4. Triangles are wound one way round the surface: it keeps the way most of its triangles are given, and the few
 *    wound against it are turned. Where that can't be done (a one-sided surface) it isn't a
 *    solid. A piece holding nothing (a face given twice, back to back) isn't one either. If the whole comes out inside
 *    out (a negative volume), every triangle is turned. More than one piece (two solids, or a shell with a hollow
 *    inside it) is "a mesh of several pieces" and isn't kept.
 * 5. Its volume must be more than nothing, and within the limits.
 */
export function checkMesh(positionsIn: ArrayLike<number>, indicesIn: ArrayLike<number>): CheckedMesh | string {
  const nIn = Math.floor(positionsIn.length / 3);
  if (indicesIn.length === 0 || indicesIn.length % 3 !== 0) return "it has no triangles";
  if (indicesIn.length / 3 > MESH_FILE_LIMITS.triangles) return `it has ${indicesIn.length / 3} triangles, more than the ${MESH_FILE_LIMITS.triangles} a mesh file holds`;
  // 1. One corner per place.
  const at = new Map<string, number>();
  const remap = new Uint32Array(nIn);
  const kept: number[] = [];
  for (let i = 0; i < nIn; i++) {
    // `+ 0` makes a −0 corner 0: the same place, and the same bytes however a file wrote it (an export writes no −0).
    const x = (positionsIn[i * 3] ?? NaN) + 0, y = (positionsIn[i * 3 + 1] ?? NaN) + 0, z = (positionsIn[i * 3 + 2] ?? NaN) + 0;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return "it has a corner that isn't a number";
    const key = `${x},${y},${z}`;
    let k = at.get(key);
    if (k === undefined) {
      k = kept.length / 3;
      at.set(key, k);
      kept.push(x, y, z);
    }
    remap[i] = k;
  }
  // Only the corners some triangle uses.
  const used = new Int32Array(kept.length / 3).fill(-1);
  const tris: number[] = [];
  let collapsed = 0;
  for (let t = 0; t < indicesIn.length; t += 3) {
    const raw = [indicesIn[t], indicesIn[t + 1], indicesIn[t + 2]];
    if (raw.some((k) => k === undefined || !Number.isInteger(k) || k < 0 || k >= nIn)) return `triangle ${t / 3 + 1} names a corner that isn't there`;
    const [a, b, c] = raw.map((k) => remap[k as number] as number) as [number, number, number];
    // 2. No area at all: two corners in one place.
    if (a === b || b === c || a === c) {
      collapsed++;
      continue;
    }
    tris.push(a, b, c);
  }
  if (tris.length === 0) return "it has no triangles with an area";
  const positionsOut: number[] = [];
  for (let i = 0; i < tris.length; i++) {
    const k = tris[i] as number;
    if (used[k] === -1) {
      used[k] = positionsOut.length / 3;
      positionsOut.push(kept[k * 3] as number, kept[k * 3 + 1] as number, kept[k * 3 + 2] as number);
    }
    tris[i] = used[k] as number;
  }
  const nv = positionsOut.length / 3;
  if (nv > MESH_FILE_LIMITS.vertices) return `it has ${nv} corners, more than the ${MESH_FILE_LIMITS.vertices} a mesh file holds`;
  const nt = tris.length / 3;
  // 3. Every edge between exactly two triangles.
  const edgeKey = (a: number, b: number) => (a < b ? a * nv + b : b * nv + a);
  const byEdge = new Map<number, number[]>();
  for (let t = 0; t < nt; t++) {
    for (let e = 0; e < 3; e++) {
      const k = edgeKey(tris[t * 3 + e] as number, tris[t * 3 + ((e + 1) % 3)] as number);
      const list = byEdge.get(k);
      if (list) list.push(t);
      else byEdge.set(k, [t]);
    }
  }
  let open = 0, many = 0;
  for (const list of byEdge.values()) {
    if (list.length === 1) open++;
    else if (list.length > 2) many++;
  }
  if (open > 0) return `it isn't closed: ${open} ${open === 1 ? "edge borders" : "edges border"} only one triangle`;
  if (many > 0) return `it isn't one solid surface: ${many} ${many === 1 ? "edge is" : "edges are"} shared by three or more triangles`;
  // 4. Wound one way round each piece: walk from triangle to neighbour; a shared edge runs opposite ways in two triangles wound alike.
  const flip = new Int8Array(nt); // 0 unseen, 1 as given, -1 turned
  const pieceOf = new Int32Array(nt).fill(-1);
  const pieces: number[] = [];
  const corner = (t: number, e: number) => (flip[t] === -1 ? tris[t * 3 + (2 - e)] : tris[t * 3 + e]) as number;
  for (let start = 0; start < nt; start++) {
    if (flip[start] !== 0) continue;
    const piece = pieces.length;
    pieces.push(0);
    flip[start] = 1;
    pieceOf[start] = piece;
    const stack = [start];
    while (stack.length > 0) {
      const t = stack.pop() as number;
      for (let e = 0; e < 3; e++) {
        const a = corner(t, e), b = corner(t, (e + 1) % 3);
        const other = (byEdge.get(edgeKey(a, b)) as number[]).find((u) => u !== t) as number;
        // Does `other`, as given, run this edge b→a (wound alike) or a→b (wound against)?
        let sameWay = false;
        for (let f = 0; f < 3; f++) if (tris[other * 3 + f] === b && tris[other * 3 + ((f + 1) % 3)] === a) sameWay = true;
        const want: 1 | -1 = sameWay ? 1 : -1;
        if (flip[other] === 0) {
          flip[other] = want;
          pieceOf[other] = piece;
          stack.push(other);
        } else if (flip[other] !== want) return "it is a one-sided surface: its triangles can't all face out";
      }
    }
  }
  // One piece only. A hollow (a shell with another inside it) would be one solid, but telling a hollow from a piece
  // beside, across or touching the shell needs an exact inside test that edges and touching faces can fool, and real
  // nested hollows are rare in imported objects. So any mesh of more than one piece stays linked, saying so.
  if (pieces.length > 1) return MESH_SEVERAL_PIECES;
  // The piece keeps the way round most of its triangles are given in the file (a few wound against it are turned).
  const against = new Array<number>(pieces.length).fill(0);
  const size = new Array<number>(pieces.length).fill(0);
  for (let t = 0; t < nt; t++) {
    size[pieceOf[t] as number]! += 1;
    if (flip[t] === -1) against[pieceOf[t] as number]! += 1;
  }
  for (let t = 0; t < nt; t++) {
    const k = pieceOf[t] as number;
    if (2 * (against[k] as number) > (size[k] as number)) flip[t] = flip[t] === -1 ? 1 : -1;
  }
  // Volumes from the middle of the box, for precision.
  const box = boundsOf(positionsOut);
  const mid = [0, 1, 2].map((a) => (box.min[a]! + box.max[a]!) / 2) as [number, number, number];
  for (let a = 0; a < 3; a++) if (box.max[a]! - box.min[a]! > MESH_FILE_LIMITS.extentMm) return `it is ${Math.round((box.max[a]! - box.min[a]!) / 1000)} m across, more than a part may be (${MESH_FILE_LIMITS.extentMm / 1000} m)`;
  const p = (k: number, a: number) => (positionsOut[k * 3 + a] as number) - mid[a]!;
  for (let t = 0; t < nt; t++) {
    const a = corner(t, 0), b = corner(t, 1), c = corner(t, 2);
    const det = p(a, 0) * (p(b, 1) * p(c, 2) - p(b, 2) * p(c, 1)) - p(a, 1) * (p(b, 0) * p(c, 2) - p(b, 2) * p(c, 0)) + p(a, 2) * (p(b, 0) * p(c, 1) - p(b, 1) * p(c, 0));
    pieces[pieceOf[t] as number]! += det / 6;
  }
  let volume = 0;
  for (const v of pieces) volume += v;
  // A piece that holds next to nothing (under a millionth of a millionth of the box's cube): a face given twice, back to
  // back, a sliver, or a speck beside the rest. Its volume can't be told from rounding, so it isn't kept.
  const scale = Math.max(1, ...[0, 1, 2].map((a) => box.max[a]! - box.min[a]!)) ** 3;
  if (pieces.some((v) => Math.abs(v) <= scale * 1e-12)) return "part of it encloses next to no volume: a face given twice, back to back, or a piece too thin or too small beside the rest to measure";
  // Inside out as a whole: every triangle turned.
  const outward = volume < 0 ? -1 : 1;
  volume = Math.abs(volume);
  if (!(volume > 0)) return "it encloses no volume";
  let turned = 0;
  const indices = new Uint32Array(nt * 3);
  let area = 0;
  for (let t = 0; t < nt; t++) {
    const turn = (flip[t] === -1) !== (outward === -1);
    if (turn) turned++;
    const [a, b, c] = [tris[t * 3] as number, tris[t * 3 + 1] as number, tris[t * 3 + 2] as number];
    indices.set(turn ? [a, c, b] : [a, b, c], t * 3);
    const ux = p(b, 0) - p(a, 0), uy = p(b, 1) - p(a, 1), uz = p(b, 2) - p(a, 2);
    const vx = p(c, 0) - p(a, 0), vy = p(c, 1) - p(a, 1), vz = p(c, 2) - p(a, 2);
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return { positions: Float64Array.from(positionsOut), indices, volumeMm3: volume, areaMm2: area, turned, collapsed, merged: nIn - kept.length / 3 };
}

/** Why a mesh of more than one piece (side by side, one inside another, touching at a corner) isn't kept. */
export const MESH_SEVERAL_PIECES = "a mesh of several pieces";

interface Point3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * One flat face (its outer loop, then any holes) as triangles, flat x, y, z per corner, wound as its outer loop
 * runs. Corners are the face's own; none is moved. Null when it can't be split exactly: the triangles must cover the
 * face's own area (outer less holes) to a millionth, so a crossed or folded loop is never filled wrongly.
 */
export function faceTriangles(loops: readonly (readonly Point3[])[]): number[] | null {
  const [outer, ...holes] = loops;
  if (!outer || outer.length < 3) return null;
  if (outer.length === 3 && holes.length === 0) return [outer[0]!.x, outer[0]!.y, outer[0]!.z, outer[1]!.x, outer[1]!.y, outer[1]!.z, outer[2]!.x, outer[2]!.y, outer[2]!.z];
  // The face's normal (Newell's), and the axis it is most along, dropped to lay the face flat.
  let nx = 0, ny = 0, nz = 0;
  outer.forEach((p, i) => {
    const q = outer[(i + 1) % outer.length]!;
    nx += (p.y - q.y) * (p.z + q.z);
    ny += (p.z - q.z) * (p.x + q.x);
    nz += (p.x - q.x) * (p.y + q.y);
  });
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  if (!(ax + ay + az > 0)) return null;
  const drop = az >= ax && az >= ay ? 2 : ay >= ax ? 1 : 0;
  const flat = (p: Point3): Vec2 => (drop === 2 ? { x: p.x, y: p.y } : drop === 1 ? { x: p.z, y: p.x } : { x: p.y, y: p.z });
  const back = new Map<string, Point3>();
  const ring2 = (loop: readonly Point3[]) => loop.map((p) => {
    const q = flat(p);
    back.set(`${q.x},${q.y}`, p);
    return q;
  });
  const outer2 = ring2(outer);
  const holes2 = holes.map(ring2);
  const ring = holes2.length > 0 ? mergeHolesIntoRing(outer2, holes2) : outer2;
  const tri = triangulatePolygon2(ring);
  // Every triangle the right way round, and together exactly the face's area.
  const sign = (drop === 2 ? nz : drop === 1 ? ny : nx) > 0 ? 1 : -1;
  const want = Math.abs(signedArea2(outer2)) - holes2.reduce((a, h) => a + Math.abs(signedArea2(h)), 0);
  let got = 0;
  const out: number[] = [];
  for (let t = 0; t + 2 < tri.length; t += 3) {
    let abc = [ring[tri[t]!]!, ring[tri[t + 1]!]!, ring[tri[t + 2]!]!];
    const area = signedArea2(abc);
    got += Math.abs(area);
    if (area * sign < 0) abc = [abc[0]!, abc[2]!, abc[1]!];
    for (const q of abc) {
      const p = back.get(`${q.x},${q.y}`);
      if (!p) return null;
      out.push(p.x, p.y, p.z);
    }
  }
  if (!(want > 0) || Math.abs(got - want) > want * 1e-6) return null;
  return out;
}

/** The record id for a mesh file: it follows its digest, so a mesh is one record in a model however often it comes in. */
export function meshFileId(digest: string): ElementId {
  const parsed = parseContentDigest(digest);
  if (!parsed) throw new Error(`not a content digest: ${digest}`);
  return asElementId(`mesh.${parsed.alg}.${parsed.hex.slice(0, 48)}`);
}

/** A checked mesh as its file and what the model keeps about it. */
export function meshFileOf(mesh: MeshFileMesh): { readonly bytes: Uint8Array; readonly info: MeshFileInfo } {
  const checked = checkMesh(mesh.positions, mesh.indices);
  if (typeof checked === "string") throw new Error(`not a mesh a file holds: ${checked}`);
  const bytes = encodeMeshFile(checked.positions, checked.indices);
  const box = boundsOf(checked.positions);
  const info: MeshFileInfo = {
    digest: sha384Digest(bytes),
    format: MESH_FILE_FORMAT,
    bytes: bytes.length,
    vertices: checked.positions.length / 3,
    triangles: checked.indices.length / 3,
    unit: "mm",
    bounds: { min: box.min, max: box.max },
    volumeMm3: checked.volumeMm3,
    areaMm2: checked.areaMm2,
  };
  return { bytes, info };
}

/** The record naming a mesh file: the same record for the same file, whoever adds it. */
export function meshFileRecord(info: MeshFileInfo, partition?: ModelElementBase["partition"]): BimElement {
  const record: MeshFileRecord = { id: meshFileId(info.digest), kind: MESH_FILE_KIND, version: 0, authoredRev: {}, ...(partition ? { partition } : {}), mesh: info };
  // A record kind outside the element union (`kinds/records/rows.ts`), stored like the others there.
  return record as unknown as BimElement;
}

/** What a `mesh_file` record keeps, when `el` is one. */
export function meshFileInfoOf(el: BimElement | undefined): MeshFileInfo | null {
  if (!el || String(el.kind) !== MESH_FILE_KIND) return null;
  const mesh: unknown = Reflect.get(el, "mesh");
  if (typeof mesh !== "object" || mesh === null) return null;
  const digest: unknown = Reflect.get(mesh, "digest");
  return typeof digest === "string" && parseContentDigest(digest) ? (mesh as MeshFileInfo) : null;
}

/** The imported body of a part type whose whole shape is one mesh file: one `join`, nothing else. */
export function meshFileBodyOf(def: PartTypeDefinition): ImportedBodyRef | null {
  const model = def.model;
  if (!model || !("schema" in model) || model.schema !== PART_MODEL_SCHEMA_2 || model.features.length !== 1) return null;
  const [f] = model.features;
  if (f?.kind !== "imported" || f.operation !== "join" || f.visibility || f.body.format !== MESH_FILE_FORMAT) return null;
  if (f.rotationDeg !== undefined && f.rotationDeg !== 0) return null;
  if ([f.at.x, f.at.y, f.at.z].some((d) => d !== 0)) return null;
  return f.body;
}

/** The `mesh_file` record ids a part type names. */
export function meshFileIdsOf(def: PartTypeDefinition): readonly ElementId[] {
  const model = def.model;
  if (!model || !("features" in model)) return [];
  const out: ElementId[] = [];
  for (const f of model.features as readonly { kind: string; body?: ImportedBodyRef }[]) {
    if (f.kind === "imported" && f.body?.format === MESH_FILE_FORMAT) out.push(f.body.fileId as ElementId);
  }
  return out;
}

/**
 * The part model of a type whose shape is one mesh file: one imported body, joined, at the part's own point, drawn
 * as itself in plans. It has no sketches, sizes or parameters, so nothing about its shape can be edited.
 */
export function meshFilePartModel(info: MeshFileInfo): PartModel2 {
  return {
    schema: PART_MODEL_SCHEMA_2,
    id: `mesh-${info.digest.slice(7, 19)}`,
    referencePlanes: [],
    sketches: [],
    profiles: [],
    features: [{
      kind: "imported", id: "mesh", name: "Mesh from file", operation: "join",
      body: { fileId: meshFileId(info.digest), format: MESH_FILE_FORMAT, contentHash: info.digest, mmPerUnit: 1, upAxis: "z" },
      at: { x: 0, y: 0, z: 0 },
    }],
    symbols: [],
    planDisplay: "model",
    types: [],
  };
}

/**
 * Mesh files a host has read, by digest: an imported-body source the kernel draws from (`bodies.ts`). `add` checks
 * the file against its digest and reads it; a file that doesn't match is refused, so a wrong file is never drawn.
 */
export class MeshFileBodies {
  private readonly meshes = new Map<string, TriangleMesh>();
  private readonly exact = new Map<string, MeshFileMesh>();
  private release: (() => void) | null = null;

  /** Keep a file read from storage under the digest it was asked for. Returns why not, when it isn't kept. */
  add(digest: string, bytes: Uint8Array): string | null {
    if (sha384Digest(bytes) !== digest) return "the file doesn't match its digest";
    const mesh = decodeMeshFile(bytes);
    if (typeof mesh === "string") return mesh;
    // Whoever wrote it, a file is drawn only as an import writes one: one closed solid, every corner once, wound out.
    const solid = checkMesh(mesh.positions, mesh.indices);
    if (typeof solid === "string") return `it isn't one closed solid: ${solid}`;
    if (solid.turned + solid.collapsed + solid.merged > 0) return "it isn't written as an import writes one (corners repeated, triangles with no area or wound inwards)";
    const positions = Float32Array.from(mesh.positions);
    this.exact.set(digest, mesh);
    this.meshes.set(digest, { positions, indices: mesh.indices, triangleCount: mesh.indices.length / 3, bounds: meshBounds(positions) });
    if (this.release) importedBodiesChanged();
    else this.release = addImportedBodyFallback({ body: (ref) => (ref.format === MESH_FILE_FORMAT ? this.meshes.get(ref.contentHash) ?? null : null) });
    return null;
  }

  has(digest: string): boolean {
    return this.meshes.has(digest);
  }

  /** The file's triangles, in its part's frame (mm), or null when it isn't loaded. */
  mesh(digest: string): TriangleMesh | null {
    return this.meshes.get(digest) ?? null;
  }

  /** The file's own numbers (float64, as stored), or null when it isn't loaded: what an export writes. */
  exactMesh(digest: string): MeshFileMesh | null {
    return this.exact.get(digest) ?? null;
  }

  /** Forget every file and stop being a source. */
  clear(): void {
    this.release?.();
    this.release = null;
    this.meshes.clear();
    this.exact.clear();
  }
}

/** The process's mesh files: what this host has loaded (the editor's tab, the dev server, a test). */
export const meshFileBodies = new MeshFileBodies();

/** Whether a part type's whole shape is a mesh file this host has loaded (false for any other type). */
export function meshFileLoaded(def: PartTypeDefinition): boolean {
  const ref = meshFileBodyOf(def);
  return ref !== null && meshFileBodies.has(ref.contentHash);
}

/** A mesh file's own numbers (float64) for an imported body, when this host has it loaded. */
export function meshFileExact(ref: ImportedBodyRef): MeshFileMesh | null {
  return ref.format === MESH_FILE_FORMAT ? meshFileBodies.exactMesh(ref.contentHash) : null;
}

/**
 * Where a host keeps a model's mesh files, by digest: the one interface the dev server's folder and a hosted object
 * store both give (`@permitzip/bim-object-store` `objectStoreMeshFiles`). `put` keeps a file already there as it is
 * (files are named by their content). `get` gives null when none is kept; a reader checks what it gets against the
 * digest (`MeshFileBodies.add`), so a wrong or damaged file is never drawn.
 */
export interface MeshFileStore {
  get(digest: string): Promise<Uint8Array | null>;
  put(digest: string, bytes: Uint8Array): Promise<void>;
}

/** The key a store keeps a mesh file under: `mesh-files/sha384-<hex>.mbmesh`. */
export function meshFileKey(digest: string): string {
  const parsed = parseContentDigest(digest);
  if (!parsed) throw new Error(`not a content digest: ${digest}`);
  return `mesh-files/${parsed.alg}-${parsed.hex}.${MESH_FILE_FORMAT}`;
}

/** A store in memory (tests, the Showcase). */
export function memoryMeshFileStore(): MeshFileStore & { readonly files: ReadonlyMap<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    get: async (digest) => files.get(digest) ?? null,
    put: async (digest, bytes) => {
      if (!files.has(digest)) files.set(digest, Uint8Array.from(bytes));
    },
  };
}

/** Every mesh file digest a model names: its `mesh_file` records and its part types' mesh bodies. */
export function meshFileDigestsOf(elements: Readonly<Record<string, BimElement>>): readonly string[] {
  const out = new Set<string>();
  for (const el of Object.values(elements)) {
    const info = meshFileInfoOf(el);
    if (info) out.add(info.digest);
    else if (el.kind === "part_type") {
      const model = el.definition.model;
      if (model && "features" in model) {
        for (const f of model.features as readonly { kind: string; body?: ImportedBodyRef }[]) {
          if (f.kind === "imported" && f.body?.format === MESH_FILE_FORMAT && parseContentDigest(f.body.contentHash)) out.add(f.body.contentHash);
        }
      }
    }
  }
  return [...out];
}

/** What loading a model's mesh files found: the files now loaded, and each one that couldn't be, with why. */
export interface MeshFilesLoaded {
  readonly loaded: number;
  readonly missing: readonly { readonly digest: string; readonly why: string }[];
}

/**
 * Load every mesh file a model names that this host hasn't yet, from `store`, checked against its digest. A file
 * the store hasn't got, or that doesn't match, is reported missing; the parts it shapes then say their file isn't
 * loaded, and draw nothing rather than a wrong shape.
 */
export async function loadMeshFiles(elements: Readonly<Record<string, BimElement>>, store: Pick<MeshFileStore, "get">, bodies: MeshFileBodies = meshFileBodies): Promise<MeshFilesLoaded> {
  let loaded = 0;
  const missing: { digest: string; why: string }[] = [];
  for (const digest of meshFileDigestsOf(elements)) {
    if (bodies.has(digest)) continue;
    let bytes: Uint8Array | null;
    try {
      bytes = await store.get(digest);
    } catch (err) {
      missing.push({ digest, why: `it couldn't be read (${err instanceof Error ? err.message : String(err)})` });
      continue;
    }
    if (!bytes) {
      missing.push({ digest, why: "the store has no file with this digest" });
      continue;
    }
    const why = bodies.add(digest, bytes);
    if (why) missing.push({ digest, why });
    else loaded++;
  }
  return { loaded, missing };
}
