import type { ConvexPieces, Vec3Tuple, Mat4Tuple, SolidProgram, SolidStep, TriangleMesh } from "@permitzip/bim-geometry";
import { canonicalJson } from "../canonical";
import { modelShapeParams, paramValue, resolveDim, type PartTypeDefinition } from "../parts";
import type { ParamValue } from "../types";
import { effectiveImportedBody } from "./bodies";
import { meshFileBodyOf } from "./mesh-file";
import { bodiesMeshKey, modelMeshKey, partMeshProvider as provider, registerPartMeshProvider, type PartMeshProvider } from "./mesh-provider";
import { areaRingsProblem } from "../placement/area-holes";
import { areaConvexPieces, isConvexRing, signedPolygonArea } from "../placement/area-pieces";
import { featureMaterials, inFrame, resolvePartModel, type ResolvedBody } from "./resolve";
import { apply } from "./resolve-2";
import type { DetailLevel } from "./schema";
import { GROUND_BODY, isPartModel3, type AnyPartModel, type PartModel3 } from "./schema-3";

/**
 * Meshes for modeled parts. The kernel never loads the geometry engine; the
 * host (browser, worker, MCP server) registers a provider once:
 *
 *   setPartMeshProvider(new MeshCache(await loadManifoldEngine()))
 *
 * Drawing a modeled part without one throws PartGeometryUnavailableError, so
 * a missing engine shows up as an error, never as a part silently drawn as a
 * box.
 *
 * A part that moves (part model schema 3) is built body by body: each body's
 * solid is made once as drawn, under a key its joint values don't enter, and
 * then only moved to where its joints put it. Changing a joint's value costs
 * a matrix per body, not a new solid.
 */

export type { PartMeshProvider } from "./mesh-provider";

export class PartGeometryUnavailableError extends Error {
  constructor() {
    super("Modeled parts need the geometry engine, and it isn't loaded yet; call initPartGeometry() first");
    this.name = "PartGeometryUnavailableError";
  }
}

export class PartModelError extends Error {
  constructor(
    message: string,
    readonly field: string,
  ) {
    super(message);
    this.name = "PartModelError";
  }
}

export function setPartMeshProvider(next: PartMeshProvider | null): void {
  registerPartMeshProvider(next);
  posedMeshes.clear();
  posedPieces.clear();
  clashPieces.clear();
}

export function partGeometryReady(): boolean {
  return provider !== null;
}

/**
 * Whether a modeled part can be drawn here now: the geometry engine is loaded, or its whole shape is one mesh file
 * (`mesh-file.ts`), whose triangles are drawn as they are, without the engine. A mesh file not loaded still says so
 * when drawn (`PartModelError`); it is never drawn as its box.
 */
export function partModelReady(def: PartTypeDefinition): boolean {
  return def.model !== undefined && (provider !== null || meshFileBodyOf(def) !== null);
}

/**
 * A part whose whole shape is one mesh file: its triangles, exactly as the file has them (no solid engine, so none
 * is re-meshed and an export writes the same triangles back). Undefined: it isn't such a part.
 */
function meshFileMesh(def: PartTypeDefinition, detail: DetailLevel): TriangleMesh | undefined {
  const ref = meshFileBodyOf(def);
  if (!ref) return undefined;
  const mesh = effectiveImportedBody(ref, detail);
  if (!mesh) throw new PartModelError(`${def.typeName}: its mesh file (${ref.contentHash.slice(0, 19)}…) isn't loaded here, so it can't be drawn yet`, "mesh");
  return mesh;
}

/** Everything a modeled part's mesh depends on, as one string. Parts of the same size share it. */
export function partMeshKey(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>, detail: DetailLevel): string {
  const model = def.model;
  if (!model) throw new PartModelError(`${def.typeName} has no model`, "model");
  const resolved: Record<string, ParamValue | null> = {};
  for (const p of [...def.typeParams, ...def.instanceParams]) {
    if (p.kind === "text" || p.kind === "choice" || p.kind === "material") continue;
    resolved[p.name] = paramValue(def, values, p.name) ?? null;
  }
  return `${detail}|${modelMeshKey(model, detail)}|${canonicalJson(resolved)}`;
}

/** The modeled part's triangles in its local frame (millimetres). */
export function partMesh(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}, detail: DetailLevel = "fine"): TriangleMesh {
  const model = def.model;
  if (!model) throw new PartModelError(`${def.typeName} has no model`, "model");
  const file = meshFileMesh(def, detail);
  if (file) return file;
  if (!provider) throw new PartGeometryUnavailableError();
  const key = partMeshKey(def, values, detail);
  if (!isPartModel3(model)) return provider.get(key, () => programOf(def, model, values, detail));
  const hit = recent(posedMeshes, key);
  if (hit) return hit;
  return remember(posedMeshes, key, joinedMesh(partBodyMeshes(def, values, detail).map((b) => b.mesh)));
}

/** One material bucket of a modeled part's triangles in its local frame (millimetres). */
export interface PartMaterialMesh {
  readonly material?: string;
  readonly mesh: TriangleMesh;
}

/**
 * The modeled part's triangles split by feature material so multi-material
 * modeled parts (e.g. wood frame + stone top + metal hardware) keep distinct
 * PBR materials per feature in 3D viewers and glTF exports.
 *
 * A single finish uses the cached whole mesh. For moving bodies the engine
 * draws each body separately before the current pose is applied.
 */
export function partMaterialMeshes(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}, detail: DetailLevel = "fine"): PartMaterialMesh[] {
  const model = def.model;
  if (!model) throw new PartModelError(`${def.typeName} has no model`, "model");
  const file = meshFileMesh(def, detail);
  if (file) return [{ mesh: file }];
  if (!provider) throw new PartGeometryUnavailableError();

  const { finishes, forId } = featureMaterials(model);
  // An unpainted solid uses the type finish. It must not inherit a named
  // finish from a different feature (especially an emissive lens).
  if (finishes.size <= 1) {
    const singleMat = finishes.values().next().value;
    return [{ ...(singleMat ? { material: singleMat } : {}), mesh: partMesh(def, values, detail) }];
  }

  const moving = isPartModel3(model);
  const baseKey = moving ? bodiesKey(def, model, values, detail) : partMeshKey(def, values, detail);
  const bodies = moving ? posedBodies(def, model, values, detail)
    : [{ id: GROUND_BODY, program: programOf(def, model, values, detail), transform: IDENTITY_MOVE }];
  const byFinish = new Map<string | undefined, TriangleMesh[]>();
  for (const { id, program, transform } of bodies) {
    // Booleans affect earlier solids in this body alone. A cut on one leaf
    // must never cut a neighbouring leaf that happens to use the same finish.
    const buckets = new Map<string | undefined, SolidStep[]>();
    for (const step of program.steps) {
      if (step.operation === "join") {
        const material = forId(step.id);
        const bucket = buckets.get(material);
        if (bucket) bucket.push(step);
        else buckets.set(material, [step]);
      } else {
        for (const bucket of buckets.values()) bucket.push(step);
      }
    }
    const bodyKey = moving ? `${baseKey}|body:${id}` : baseKey;
    for (const [material, steps] of buckets) {
      // Share the provider's whole-body entry whenever this body has one finish.
      const mesh = buckets.size === 1 ? provider.get(bodyKey, () => program)
        : provider.get(`${bodyKey}|mat:${material ?? ""}`, () => ({ steps, circularSegments: program.circularSegments }));
      if (!mesh.triangleCount) continue;
      const posed = movedMesh(mesh, transform);
      const group = byFinish.get(material);
      if (group) group.push(posed);
      else byFinish.set(material, [posed]);
    }
  }
  return Array.from(byFinish, ([material, meshes]) => ({ ...(material ? { material } : {}), mesh: joinedMesh(meshes) }));
}

/** One rigid piece of a part, as triangles where the part's joints now put it (the part's local frame, millimetres). */
export interface PartBodyMesh {
  /** The body's id; `ground` for the part's fixed piece, and for the whole of a part that doesn't move. */
  readonly id: string;
  readonly name: string;
  readonly mesh: TriangleMesh;
}

/**
 * The modeled part's triangles body by body: what `partMesh` joins into
 * one. A part that moves answers with each body that has a solid, the fixed
 * piece first; a part that doesn't answers with one, its whole solid. A
 * writer that keeps the pieces apart (one IFC item per body) reads this.
 */
export function partBodyMeshes(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}, detail: DetailLevel = "fine"): PartBodyMesh[] {
  const model = def.model;
  if (!model) throw new PartModelError(`${def.typeName} has no model`, "model");
  const file = meshFileMesh(def, detail);
  if (file) return [{ id: GROUND_BODY, name: def.typeName, mesh: file }];
  if (!provider) throw new PartGeometryUnavailableError();
  if (!isPartModel3(model)) return [{ id: GROUND_BODY, name: def.typeName, mesh: partMesh(def, values, detail) }];
  const out: PartBodyMesh[] = [];
  const drawnKey = bodiesKey(def, model, values, detail);
  for (const body of posedBodies(def, model, values, detail)) {
    if (body.program.steps.length === 0) continue;
    out.push({ id: body.id, name: body.name, mesh: movedMesh(provider.get(`${drawnKey}|body:${body.id}`, () => body.program), body.transform) });
  }
  return out;
}

/** One rigid piece of a part as convex pieces where it was drawn (every joint at 0), in the part's local frame (millimetres). */
export interface PartBodyPieces {
  readonly id: string;
  readonly name: string;
  /** The body's solid as drawn. Moved by the body's place at any state (`partBodyPoses`, `partSweep`), it is the body there: a rigid move keeps a convex piece convex. */
  readonly pieces: ConvexPieces;
}

/**
 * A part that moves, body by body, as the convex pieces clash reads, each
 * where it was drawn. Built once per type, size and detail level: stepping
 * the part through its travel then costs one rigid move per body per state
 * and no new solid, and every clash can say which body it was. A part with
 * no bodies and joints has none.
 */
export function partBodyPieces(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}, detail: DetailLevel = "fine"): PartBodyPieces[] {
  const model = def.model;
  if (!model) throw new PartModelError(`${def.typeName} has no model`, "model");
  if (!provider) throw new PartGeometryUnavailableError();
  if (!isPartModel3(model)) return [];
  const out: PartBodyPieces[] = [];
  const drawnKey = bodiesKey(def, model, values, detail);
  for (const body of posedBodies(def, model, values, detail)) {
    if (body.program.steps.length === 0) continue;
    out.push({ id: body.id, name: body.name, pieces: provider.pieces(`${drawnKey}|body:${body.id}`, () => body.program) });
  }
  return out;
}

function programOf(def: PartTypeDefinition, model: AnyPartModel, values: Readonly<Record<string, ParamValue>>, detail: DetailLevel): SolidProgram {
  const resolved = resolvePartModel(model, (d) => resolveDim(def, values, d), { detail });
  const first = resolved.issues[0] ?? resolved.unloaded?.[0];
  if (first) throw new PartModelError(`${def.typeName}: ${first.message}`, first.field);
  return resolved.program;
}

/**
 * The modeled part's solid as convex pieces in its local frame (millimetres):
 * what clash reads, so something passing through a hollow body is clear. One
 * set per type + size + detail level, built only when clash asks.
 */
export function partConvexPieces(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}, detail: DetailLevel = "fine"): ConvexPieces {
  const model = def.model;
  if (!model) throw new PartModelError(`${def.typeName} has no model`, "model");
  if (!provider) throw new PartGeometryUnavailableError();
  const key = partMeshKey(def, values, detail);
  if (!isPartModel3(model)) return provider.pieces(key, () => programOf(def, model, values, detail));
  const hit = recent(posedPieces, key);
  if (hit) return hit;
  const pieces: Array<{ positions: Float32Array; indices: Uint32Array }> = [];
  let cellMm = 0;
  const places = new Map(posedBodies(def, model, values, detail).map((b) => [b.id, b.transform]));
  for (const body of partBodyPieces(def, values, detail)) {
    // A rigid move keeps a convex piece convex, so the body's pieces as drawn are its pieces anywhere.
    cellMm = Math.max(cellMm, body.pieces.cellMm);
    const place = places.get(body.id) ?? IDENTITY_MOVE;
    for (const piece of body.pieces.pieces) pieces.push({ positions: movedPositions(piece.positions, place), indices: piece.indices });
  }
  return remember(posedPieces, key, { pieces, cellMm });
}

// ------------------------------------------------------------------ parts that move (schema 3)

/** Posed results kept per size and joint values, so drawing a placed part again costs nothing. Small: a body's own solid lives in the provider. */
const POSED_CAPACITY = 256;
const posedMeshes = new Map<string, TriangleMesh>();
const posedPieces = new Map<string, ConvexPieces>();

function recent<T>(map: Map<string, T>, key: string): T | undefined {
  const hit = map.get(key);
  if (hit === undefined) return undefined;
  map.delete(key);
  map.set(key, hit);
  return hit;
}

function remember<T>(map: Map<string, T>, key: string, value: T): T {
  map.set(key, value);
  if (map.size > POSED_CAPACITY) {
    const oldest = map.keys().next();
    if (!oldest.done) map.delete(oldest.value);
  }
  return value;
}

/**
 * Where each body of a part that moves is at these values: its id, its place
 * (one rigid move) and the boxes of its solid features as drawn. Resolving
 * only: no solid is built and the geometry engine isn't needed, so stepping a
 * part through a thousand positions costs a thousand small matrix products.
 * The fixed piece (`ground`) comes first. A part with no bodies and joints
 * has none. Throws `PartModelError` when the model has an issue at these
 * values (a joint past its limit, a closure that can't close).
 */
export function partBodyPoses(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}, detail: DetailLevel = "fine"): readonly ResolvedBody[] {
  const model = def.model;
  if (!model || !isPartModel3(model)) return [];
  return posedBodies(def, model, values, detail);
}

/** The model's bodies where its joints now put them. Throws like `programOf` when the model has an issue (a joint past its limit, an open closure). */
function posedBodies(def: PartTypeDefinition, model: PartModel3, values: Readonly<Record<string, ParamValue>>, detail: DetailLevel): readonly ResolvedBody[] {
  const resolved = resolvePartModel(model, (d) => resolveDim(def, values, d), { detail });
  const first = resolved.issues[0] ?? resolved.unloaded?.[0];
  if (first) throw new PartModelError(`${def.typeName}: ${first.message}`, first.field);
  return resolved.bodies ?? [];
}

/** Everything the bodies' drawn solids depend on, as one string (each body adds its id): never a joint's value. */
function bodiesKey(def: PartTypeDefinition, model: PartModel3, values: Readonly<Record<string, ParamValue>>, detail: DetailLevel): string {
  const resolved: Record<string, ParamValue | null> = {};
  for (const name of modelShapeParams(def)) resolved[name] = paramValue(def, values, name) ?? null;
  return bodiesMeshKey(model, detail, resolved);
}

const IDENTITY_MOVE: Mat4Tuple = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function isIdentity(m: Mat4Tuple): boolean {
  return m.every((v, i) => v === IDENTITY_MOVE[i]);
}

/** Positions moved by a rigid transform: worked in doubles, stored as the mesh stores them. */
function movedPositions(positions: Float32Array, m: Mat4Tuple): Float32Array {
  if (isIdentity(m)) return positions;
  const out = new Float32Array(positions.length);
  for (let i = 0; i + 2 < positions.length; i += 3) out.set(apply(m, [positions[i] ?? 0, positions[i + 1] ?? 0, positions[i + 2] ?? 0]), i);
  return out;
}

function boundsOfPositions(positions: Float32Array): TriangleMesh["bounds"] {
  if (positions.length < 3) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k] ?? 0;
      if (v < (min[k] ?? 0)) min[k] = v;
      if (v > (max[k] ?? 0)) max[k] = v;
    }
  }
  return { min: [min[0] ?? 0, min[1] ?? 0, min[2] ?? 0], max: [max[0] ?? 0, max[1] ?? 0, max[2] ?? 0] };
}

function movedMesh(mesh: TriangleMesh, m: Mat4Tuple): TriangleMesh {
  if (isIdentity(m)) return mesh;
  const positions = movedPositions(mesh.positions, m);
  return { positions, indices: mesh.indices, triangleCount: mesh.triangleCount, bounds: boundsOfPositions(positions) };
}

/** Several bodies' triangles as one mesh, in body order (the bodies stay separate solids). */
function joinedMesh(meshes: readonly TriangleMesh[]): TriangleMesh {
  const live = meshes.filter((m) => m.triangleCount > 0);
  if (live.length === 1 && live[0]) return live[0];
  const positions = new Float32Array(live.reduce((n, m) => n + m.positions.length, 0));
  const indices = new Uint32Array(live.reduce((n, m) => n + m.indices.length, 0));
  let pOff = 0;
  let iOff = 0;
  for (const m of live) {
    positions.set(m.positions, pOff);
    for (let i = 0; i < m.indices.length; i++) indices[iOff + i] = (m.indices[i] ?? 0) + pOff / 3;
    pOff += m.positions.length;
    iOff += m.indices.length;
  }
  return { positions, indices, triangleCount: indices.length / 3, bounds: boundsOfPositions(positions) };
}

/** Matched local end rings of a convex piece of extruded material, in mm. */
export type HollowPrism = readonly [Vec3Tuple[], Vec3Tuple[]];

const throughRings = new WeakMap<readonly HollowPrism[], readonly HollowPrism[]>();

/** Actual tunnel rims, in the same local coordinates as the material prisms. */
export function partThroughRings(pieces: readonly HollowPrism[]): readonly HollowPrism[] {
  return throughRings.get(pieces) ?? [];
}

const clashPieces = new Map<string, readonly HollowPrism[] | null>();

/**
 * Exact material of a hollow extrusion, independent of the mesh provider's
 * spatial grid. A valid inner profile may be smaller than one grid cell.
 * Unsupported operations fall back as a whole, never by omitting a solid.
 */
export function partHollowPrisms(
  def: PartTypeDefinition,
  values: Readonly<Record<string, ParamValue>> = {},
  detail: DetailLevel = "fine",
): readonly HollowPrism[] | null {
  const pieces = partClashPrisms(def, values, detail);
  return pieces && partThroughRings(pieces).length ? pieces : null;
}

/**
 * A union of joined extrusions intersects another solid exactly when at
 * least one extrusion does. Preserve those boundaries: a hull spanning
 * adjacent features can fill the empty space beside a projecting trim.
 * Never grant a through passage to an assembly just because one step has
 * a hole. Another step or moving body may fill it.
 */
export function partClashPrisms(
  def: PartTypeDefinition,
  values: Readonly<Record<string, ParamValue>> = {},
  detail: DetailLevel = "fine",
): readonly HollowPrism[] | null {
  const model = def.model;
  if (!model) return null;
  const key = partMeshKey(def, values, detail);
  const hit = recent(clashPieces, key);
  if (hit !== undefined) return hit;
  let result: readonly HollowPrism[] | null = null;
  if (model.features.every((f) => f.kind === "extrude" || f.kind === "loft" || f.kind === "mirror" || f.kind === "pattern")) {
    const bodies = isPartModel3(model)
      ? posedBodies(def, model, values, detail).filter((body) => body.program.steps.length > 0)
      : [{ program: programOf(def, model, values, detail), transform: IDENTITY_MOVE }];
    result = assemblyPrisms(bodies);
  }
  return remember(clashPieces, key, result);
}

/**
 * Before a mesh provider loads, a single translated loft can be drawn from
 * exactly the rings validated for collision. Other bodies need their Boolean
 * operations resolved. Keep the bounds fallback for incomplete sketches.
 */
export function singleLoftPrism(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>): HollowPrism | null {
  const features = def.model?.features;
  if (features?.length !== 1 || features[0]?.kind !== "loft") return null;
  try {
    const rings = partClashPrisms(def, values);
    return rings?.length === 1 ? rings[0]! : null;
  } catch (error) {
    if (error instanceof PartModelError) return null;
    throw error;
  }
}

function assemblyPrisms(bodies: readonly { program: SolidProgram; transform: Mat4Tuple }[]): HollowPrism[] | null {
  const material: HollowPrism[] = [];
  for (const { program: { steps }, transform } of bodies) {
    const first = steps[0];
    if (!first) continue;
    // Keep the existing proof for a single tunnel or through-cut. A
    // Boolean operation on a union requires the general provider.
    if (bodies.length === 1 && (steps.length === 1 || steps[1]?.operation === "cut")) {
      return featurePrisms(first, steps.slice(1), transform);
    }
    for (const step of steps) {
      const pieces = featurePrisms(step, [], transform);
      if (!pieces) return null;
      for (const piece of pieces) material.push(piece);
    }
  }
  return material.length ? material : null;
}

/**
 * A convex profile translated between two parallel planes stays a prism
 * even if its axis is oblique. Corresponding corners on the two sections
 * move by the same vector, and the solid engine joins sections with the
 * same number of corners corner to corner by the nearest pairing, so its
 * mesh is this prism (`part-loft-prism-agreement.test.ts`).
 * Do not fill the box beside it in hosts without the mesh provider.
 */
function translatedPrism(step: SolidStep, pose: Mat4Tuple): HollowPrism[] | null {
  if (step.op.kind !== "loft" || step.op.sections.length !== 2) return null;
  const [a, b] = step.op.sections;
  if (!a || !b || a.loop.length !== b.loop.length || !a.loop[0] || !b.loop[0]) return null;
  // Sketch planes use a fixed UV frame per axis. Distinct planes give the solid depth.
  if (a.frame.normal.some((v, i) => v !== b.frame.normal[i]) ||
      a.frame.origin.every((v, i) => v === b.frame.origin[i])) return null;
  // PartBuilder rounds each sketch coordinate independently to 0.001 mm.
  // A single translation then gives one or two adjacent displacements per
  // axis. Bound their whole spread: comparing only to the first corner can
  // admit a taper of two steps. Retain both actual loops for projection.
  const epsMm = 1e-7;
  let rounded = false;
  for (const axis of [0, 1] as const) {
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < a.loop.length; i++) {
      const delta = b.loop[i]![axis] - a.loop[i]![axis];
      min = Math.min(min, delta);
      max = Math.max(max, delta);
    }
    if (max - min > 0.001 + epsMm) return null;
    if (max - min > epsMm) rounded = true;
  }
  for (const section of rounded ? [a, b] : [a]) {
    if (rounded && !section.loop.every(point => point.every(v => Math.abs(v - Math.round(v * 1000) / 1000) <= epsMm))) return null;
    const ring = section.loop.map(([x, y]) => ({ x, y }));
    if (areaRingsProblem(ring, []) || !isConvexRing(ring) || Math.abs(signedPolygonArea(ring.slice(0, 3))) <= 1e-9) return null;
  }
  const cap = (section: NonNullable<typeof a>) => section.loop.map(([u, v]) => {
    const point = inFrame(section.frame, u, v, 0);
    const placed = step.transform ? apply(step.transform, point) : point;
    return pose === IDENTITY_MOVE ? placed : apply(pose, placed);
  });
  return [[cap(a), cap(b)]];
}

function featurePrisms(first: SolidStep, cuts: readonly SolidStep[], pose: Mat4Tuple): HollowPrism[] | null {
  if (first.operation !== "join") return null;
  if (first.op.kind === "loft" && !cuts.length) return translatedPrism(first, pose);
  if (first.op.kind !== "extrude") return null;
  const { frame, start, end, loops } = first.op;
  if (!(end > start) || !loops.length) return null;
  const rings = loops.map((loop) => loop.map(([x, y]) => ({ x, y })));
  // Sketch order doesn't imply containment. The leftmost vertex must
  // belong to the outer ring of a valid single connected profile.
  let outer = 0;
  let left = Infinity;
  rings.forEach((ring, i) => {
    for (const p of ring) if (p.x < left) { left = p.x; outer = i; }
  });
  const outline = rings[outer]!;
  const holes = rings.filter((_, i) => i !== outer);
  const place = (u: number, v: number, h: number): Vec3Tuple => {
    const point = inFrame(frame, u, v, h);
    return first.transform ? apply(first.transform, point) : point;
  };
  if (cuts.length) {
    // Mirrors and pattern copies are rigid. Project both ends of every
    // cut into the stock frame. Reject pockets, islands and oblique cuts.
    const origin = place(0, 0, 0);
    const component = (axis: Vec3Tuple) => (p: Vec3Tuple) =>
      (p[0] - origin[0]) * (axis[0] - origin[0]) +
      (p[1] - origin[1]) * (axis[1] - origin[1]) +
      (p[2] - origin[2]) * (axis[2] - origin[2]);
    const u = component(place(1, 0, 0));
    const v = component(place(0, 1, 0));
    const h = component(place(0, 0, 1));
    const eps = 1e-7;
    for (const step of cuts) {
      const op = step.op;
      if (step.operation !== "cut" || op.kind !== "extrude" || op.loops.length !== 1) return null;
      const ring = [];
      for (const [x, y] of op.loops[0]!) {
        const at = (z: number) => {
          const point = inFrame(op.frame, x, y, z);
          return step.transform ? apply(step.transform, point) : point;
        };
        const a = at(op.start);
        const b = at(op.end);
        if (Math.abs(u(a) - u(b)) > eps || Math.abs(v(a) - v(b)) > eps ||
          Math.min(h(a), h(b)) > start + eps || Math.max(h(a), h(b)) < end - eps) return null;
        ring.push({ x: u(a), y: v(a) });
      }
      holes.push(ring);
    }
  }
  if (areaRingsProblem(outline, holes)) return null;
  // loftConvex takes the cap normal from the first three corners.
  const onePiece = !holes.length && isConvexRing(outline) && Math.abs(signedPolygonArea(outline.slice(0, 3))) > 1e-9;
  const pieces = onePiece ? [outline] : areaConvexPieces(outline, holes);
  if (!pieces.length) return null;
  const prism = (piece: readonly { x: number; y: number }[]): HollowPrism => {
    const cap = (z: number) => piece.map(({ x, y }) => {
      const point = place(x, y, z);
      return pose === IDENTITY_MOVE ? point : apply(pose, point);
    });
    return [cap(start), cap(end)];
  };
  const material = pieces.map(prism);
  if (holes.length) throughRings.set(material, holes.map(prism));
  return material;
}
