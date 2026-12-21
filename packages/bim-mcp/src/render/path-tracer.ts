// SPDX-License-Identifier: Apache-2.0
/**
 * A CPU path tracer for presentation stills and flythrough frames, run in a
 * render job (`render/job.ts`) on a model's saved revision. It has no
 * dependencies, so the job's worker thread loads nothing of the model.
 *
 * What it computes, honestly:
 * - Monte Carlo path tracing over the same triangle mesh the GLB export
 *   writes (`extractExportScene`), through a binned-SAH bounding volume
 *   hierarchy.
 * - Light: the sun (a disk of real angular size, sampled for soft shadows),
 *   an analytic sky dome, and glowing (emissive) surfaces: a light's lens, a
 *   string-light bulb, a fire's glow. A glowing surface draws at its emissive
 *   radiance (the colour times the intensity the 3D viewer reads) and lights
 *   what it faces: each diffuse hit samples one glowing triangle, picked by
 *   its power, and weighs it against the bounce ray that could also find it
 *   (multiple importance sampling, power heuristic).
 * - Surfaces: Lambertian diffuse with the material's base color; metallic
 *   surfaces reflect a roughness-blurred mirror lobe; a see-through material
 *   (alpha below 1) lets light through without refraction.
 * - Several bounces of indirect light, Russian roulette after the second.
 * - Box-filtered anti-aliasing, ACES filmic tone mapping, sRGB output.
 *
 * Every random number comes from a hash of the pixel, the sample and the
 * frame, so the same scene and settings give the same pixels.
 */

/** Triangles in model millimetres (Z up), ready to trace. */
export interface TraceMesh {
  /** Vertex positions, 3 per vertex. */
  readonly positions: Float32Array;
  /** Unit vertex normals, 3 per vertex. */
  readonly normals: Float32Array;
  /** Triangle vertex indices, 3 per triangle. */
  readonly indices: Uint32Array;
  /** Material index per triangle. */
  readonly triMaterials: Uint16Array;
  /** Per material: linear r, g, b, alpha, metallic, roughness. */
  readonly materials: Float32Array;
  /**
   * Per material: emitted radiance, linear r, g, b (the emissive colour times
   * its intensity; zero for a material that gives off no light). Absent: no
   * material glows.
   */
  readonly emission?: Float32Array;
}

export interface TraceCropBox {
  readonly center: readonly [number, number, number];
  readonly halfSize: readonly [number, number, number];
  readonly rotationDeg: number;
}

export interface TraceCamera {
  readonly eye: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fovDeg: number;
  readonly projection: "perspective" | "orthographic";
  /** Orthographic picture height at the target, mm. */
  readonly orthoHeightMm: number;
  /** Only geometry inside this box is drawn (a saved 3D view's crop box). */
  readonly cropBox?: TraceCropBox;
}

export interface TraceLighting {
  /** Unit direction toward the sun, model coordinates. */
  readonly sunDirection: readonly [number, number, number];
  /** Sun irradiance on a surface facing it, linear rgb. Zero when the sun is down. */
  readonly sunIrradiance: readonly [number, number, number];
  /** Angular radius of the sun disk, radians. */
  readonly sunAngularRadius: number;
  /** Sky radiance at the zenith and at the horizon, linear rgb. */
  readonly skyZenith: readonly [number, number, number];
  readonly skyHorizon: readonly [number, number, number];
  /** Radiance from below the horizon, linear rgb. */
  readonly ground: readonly [number, number, number];
  /** Linear exposure multiplier applied before tone mapping. */
  readonly exposure: number;
}

export interface TraceSettings {
  readonly width: number;
  readonly height: number;
  readonly samples: number;
  /** Indirect bounces after the first hit. */
  readonly bounces: number;
  /** Mixed into every random number (a flythrough's frame number). */
  readonly seed: number;
}

/** A built bounding volume hierarchy over a mesh's triangles. */
export interface TraceScene {
  readonly mesh: TraceMesh;
  /** Per node: min xyz, max xyz. */
  readonly nodeBounds: Float32Array;
  /** Per node: [first child or first triangle, triangle count (0 for an inner node)]. */
  readonly nodeData: Uint32Array;
  readonly nodeCount: number;
  /** Per triangle in leaf order: v0 xyz, edge1 xyz, edge2 xyz. */
  readonly triGeom: Float32Array;
  /** Leaf-order triangle -> original triangle index. */
  readonly triOrder: Uint32Array;
  /** Scene bounding box diagonal, mm (sets the ray offset). */
  readonly diagonalMm: number;
  /** The glowing triangles, or null when nothing glows. */
  readonly lights: TraceLights | null;
}

/** Glowing triangles, picked in proportion to their power (area times luminance). */
export interface TraceLights {
  /** Leaf-order triangle per light. */
  readonly tris: Uint32Array;
  /** Running sum of power, normalised to end at 1. */
  readonly cdf: Float64Array;
  /** Total power: area (mm²) times luminance, summed. */
  readonly power: number;
}

const LEAF_SIZE = 4;
const BINS = 12;

/** Typed arrays on shared memory, so a job's helper threads trace one copy of the scene. */
function sharedFloat32(n: number): Float32Array {
  return new Float32Array(new SharedArrayBuffer(n * 4));
}
function sharedUint32(n: number): Uint32Array {
  return new Uint32Array(new SharedArrayBuffer(n * 4));
}

/**
 * Build the hierarchy (binned surface area heuristic). With `shared`, the
 * hierarchy lives on shared memory: posting the scene to another thread
 * shares it rather than copying it.
 */
export function buildTraceScene(mesh: TraceMesh, options: { readonly shared?: boolean } = {}): TraceScene {
  const f32 = options.shared ? sharedFloat32 : (n: number) => new Float32Array(n);
  const u32 = options.shared ? sharedUint32 : (n: number) => new Uint32Array(n);
  const triCount = Math.floor(mesh.indices.length / 3);
  const pos = mesh.positions;
  const idx = mesh.indices;
  const cMin = new Float32Array(triCount * 3);
  const cMax = new Float32Array(triCount * 3);
  const cen = new Float32Array(triCount * 3);
  let sMinX = Infinity, sMinY = Infinity, sMinZ = Infinity, sMaxX = -Infinity, sMaxY = -Infinity, sMaxZ = -Infinity;
  for (let t = 0; t < triCount; t += 1) {
    const a = idx[t * 3]! * 3, b = idx[t * 3 + 1]! * 3, c = idx[t * 3 + 2]! * 3;
    for (let k = 0; k < 3; k += 1) {
      const lo = Math.min(pos[a + k]!, pos[b + k]!, pos[c + k]!);
      const hi = Math.max(pos[a + k]!, pos[b + k]!, pos[c + k]!);
      cMin[t * 3 + k] = lo;
      cMax[t * 3 + k] = hi;
      cen[t * 3 + k] = (lo + hi) * 0.5;
    }
    sMinX = Math.min(sMinX, cMin[t * 3]!); sMinY = Math.min(sMinY, cMin[t * 3 + 1]!); sMinZ = Math.min(sMinZ, cMin[t * 3 + 2]!);
    sMaxX = Math.max(sMaxX, cMax[t * 3]!); sMaxY = Math.max(sMaxY, cMax[t * 3 + 1]!); sMaxZ = Math.max(sMaxZ, cMax[t * 3 + 2]!);
  }
  const order = u32(triCount);
  for (let i = 0; i < triCount; i += 1) order[i] = i;
  const maxNodes = Math.max(1, 2 * triCount);
  const nodeBounds = f32(maxNodes * 6);
  const nodeData = u32(maxNodes * 2);
  let nodeCount = 1;
  const binCount = new Uint32Array(BINS);
  const binBounds = new Float32Array(BINS * 6);
  const rightArea = new Float32Array(BINS);
  const rightCount = new Uint32Array(BINS);
  const stack: number[] = [0, 0, triCount];
  while (stack.length > 0) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    const node = stack.pop()!;
    let bx0 = Infinity, by0 = Infinity, bz0 = Infinity, bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;
    let cx0 = Infinity, cy0 = Infinity, cz0 = Infinity, cx1 = -Infinity, cy1 = -Infinity, cz1 = -Infinity;
    for (let i = start; i < end; i += 1) {
      const t = order[i]! * 3;
      bx0 = Math.min(bx0, cMin[t]!); by0 = Math.min(by0, cMin[t + 1]!); bz0 = Math.min(bz0, cMin[t + 2]!);
      bx1 = Math.max(bx1, cMax[t]!); by1 = Math.max(by1, cMax[t + 1]!); bz1 = Math.max(bz1, cMax[t + 2]!);
      cx0 = Math.min(cx0, cen[t]!); cy0 = Math.min(cy0, cen[t + 1]!); cz0 = Math.min(cz0, cen[t + 2]!);
      cx1 = Math.max(cx1, cen[t]!); cy1 = Math.max(cy1, cen[t + 1]!); cz1 = Math.max(cz1, cen[t + 2]!);
    }
    const nb = node * 6;
    nodeBounds[nb] = bx0; nodeBounds[nb + 1] = by0; nodeBounds[nb + 2] = bz0;
    nodeBounds[nb + 3] = bx1; nodeBounds[nb + 4] = by1; nodeBounds[nb + 5] = bz1;
    const count = end - start;
    const makeLeaf = () => {
      nodeData[node * 2] = start;
      nodeData[node * 2 + 1] = count;
    };
    if (count <= LEAF_SIZE) {
      makeLeaf();
      continue;
    }
    const ext = [cx1 - cx0, cy1 - cy0, cz1 - cz0] as const;
    const axis = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
    const lo = axis === 0 ? cx0 : axis === 1 ? cy0 : cz0;
    const span = ext[axis];
    if (!(span > 1e-6)) {
      // Every centroid at one point: split down the middle of the list.
      const mid = start + (count >> 1);
      nodeData[node * 2] = nodeCount;
      nodeData[node * 2 + 1] = 0;
      const left = nodeCount;
      nodeCount += 2;
      stack.push(left, start, mid, left + 1, mid, end);
      continue;
    }
    binCount.fill(0);
    for (let b = 0; b < BINS; b += 1) {
      binBounds[b * 6] = Infinity; binBounds[b * 6 + 1] = Infinity; binBounds[b * 6 + 2] = Infinity;
      binBounds[b * 6 + 3] = -Infinity; binBounds[b * 6 + 4] = -Infinity; binBounds[b * 6 + 5] = -Infinity;
    }
    const scale = BINS / span;
    for (let i = start; i < end; i += 1) {
      const t = order[i]! * 3;
      const b = Math.min(BINS - 1, Math.floor((cen[t + axis]! - lo) * scale));
      binCount[b]! += 1;
      const o = b * 6;
      binBounds[o] = Math.min(binBounds[o]!, cMin[t]!); binBounds[o + 1] = Math.min(binBounds[o + 1]!, cMin[t + 1]!); binBounds[o + 2] = Math.min(binBounds[o + 2]!, cMin[t + 2]!);
      binBounds[o + 3] = Math.max(binBounds[o + 3]!, cMax[t]!); binBounds[o + 4] = Math.max(binBounds[o + 4]!, cMax[t + 1]!); binBounds[o + 5] = Math.max(binBounds[o + 5]!, cMax[t + 2]!);
    }
    // Sweep from the right for areas and counts, then from the left for the best split.
    {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, n = 0;
      for (let b = BINS - 1; b > 0; b -= 1) {
        const o = b * 6;
        if (binCount[b]! > 0) {
          x0 = Math.min(x0, binBounds[o]!); y0 = Math.min(y0, binBounds[o + 1]!); z0 = Math.min(z0, binBounds[o + 2]!);
          x1 = Math.max(x1, binBounds[o + 3]!); y1 = Math.max(y1, binBounds[o + 4]!); z1 = Math.max(z1, binBounds[o + 5]!);
        }
        n += binCount[b]!;
        rightCount[b] = n;
        rightArea[b] = n > 0 ? area(x0, y0, z0, x1, y1, z1) : 0;
      }
    }
    let bestCost = Infinity;
    let bestSplit = -1;
    {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, n = 0;
      for (let b = 0; b < BINS - 1; b += 1) {
        const o = b * 6;
        if (binCount[b]! > 0) {
          x0 = Math.min(x0, binBounds[o]!); y0 = Math.min(y0, binBounds[o + 1]!); z0 = Math.min(z0, binBounds[o + 2]!);
          x1 = Math.max(x1, binBounds[o + 3]!); y1 = Math.max(y1, binBounds[o + 4]!); z1 = Math.max(z1, binBounds[o + 5]!);
        }
        n += binCount[b]!;
        const rn = rightCount[b + 1]!;
        if (n === 0 || rn === 0) continue;
        const cost = n * area(x0, y0, z0, x1, y1, z1) + rn * rightArea[b + 1]!;
        if (cost < bestCost) {
          bestCost = cost;
          bestSplit = b;
        }
      }
    }
    const leafCost = count * area(bx0, by0, bz0, bx1, by1, bz1);
    if (bestSplit >= 0 && count <= 16 && bestCost >= leafCost) {
      makeLeaf();
      continue;
    }
    let mid: number;
    if (bestSplit < 0) {
      mid = start + (count >> 1);
    } else {
      // Partition the triangle list in place around the chosen bin.
      let i = start;
      let j = end - 1;
      while (i <= j) {
        const t = order[i]! * 3;
        const b = Math.min(BINS - 1, Math.floor((cen[t + axis]! - lo) * scale));
        if (b <= bestSplit) {
          i += 1;
        } else {
          const tmp = order[i]!;
          order[i] = order[j]!;
          order[j] = tmp;
          j -= 1;
        }
      }
      mid = i;
      if (mid === start || mid === end) mid = start + (count >> 1);
    }
    const left = nodeCount;
    nodeCount += 2;
    nodeData[node * 2] = left;
    nodeData[node * 2 + 1] = 0;
    stack.push(left, start, mid, left + 1, mid, end);
  }
  const triGeom = f32(triCount * 9);
  for (let i = 0; i < triCount; i += 1) {
    const t = order[i]!;
    const a = idx[t * 3]! * 3, b = idx[t * 3 + 1]! * 3, c = idx[t * 3 + 2]! * 3;
    const o = i * 9;
    triGeom[o] = pos[a]!; triGeom[o + 1] = pos[a + 1]!; triGeom[o + 2] = pos[a + 2]!;
    triGeom[o + 3] = pos[b]! - pos[a]!; triGeom[o + 4] = pos[b + 1]! - pos[a + 1]!; triGeom[o + 5] = pos[b + 2]! - pos[a + 2]!;
    triGeom[o + 6] = pos[c]! - pos[a]!; triGeom[o + 7] = pos[c + 1]! - pos[a + 1]!; triGeom[o + 8] = pos[c + 2]! - pos[a + 2]!;
  }
  const diagonalMm = triCount > 0 ? Math.hypot(sMaxX - sMinX, sMaxY - sMinY, sMaxZ - sMinZ) : 1;
  return { mesh, nodeBounds, nodeData, nodeCount: triCount > 0 ? nodeCount : 0, triGeom, triOrder: order, diagonalMm, lights: buildLights(mesh, triGeom, order, options.shared === true) };
}

/** Rec. 709 luminance of linear rgb. */
function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The glowing triangles in leaf order and their power distribution, or null when nothing glows. */
function buildLights(mesh: TraceMesh, triGeom: Float32Array, order: Uint32Array, shared: boolean): TraceLights | null {
  const emission = mesh.emission;
  if (!emission) return null;
  const tris: number[] = [];
  const power: number[] = [];
  for (let i = 0; i < order.length; i += 1) {
    const m = mesh.triMaterials[order[i]!]! * 3;
    const lum = luminance(emission[m] ?? 0, emission[m + 1] ?? 0, emission[m + 2] ?? 0);
    if (!(lum > 0)) continue;
    const q = i * 9;
    const cx = triGeom[q + 4]! * triGeom[q + 8]! - triGeom[q + 5]! * triGeom[q + 7]!;
    const cy = triGeom[q + 5]! * triGeom[q + 6]! - triGeom[q + 3]! * triGeom[q + 8]!;
    const cz = triGeom[q + 3]! * triGeom[q + 7]! - triGeom[q + 4]! * triGeom[q + 6]!;
    const area = Math.hypot(cx, cy, cz) / 2;
    if (!(area > 0)) continue;
    tris.push(i);
    power.push(area * lum);
  }
  if (tris.length === 0) return null;
  const n = tris.length;
  const t = shared ? new Uint32Array(new SharedArrayBuffer(n * 4)) : new Uint32Array(n);
  const cdf = shared ? new Float64Array(new SharedArrayBuffer(n * 8)) : new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    t[i] = tris[i]!;
    total += power[i]!;
    cdf[i] = total;
  }
  for (let i = 0; i < n; i += 1) cdf[i] = cdf[i]! / total;
  cdf[n - 1] = 1;
  return { tris: t, cdf, power: total };
}

/** The light whose share of the power holds `u` in [0, 1): a binary search of the running sum. */
function pickLight(cdf: Float64Array, u: number): number {
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cdf[mid]! > u) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function insideBox(box: PreparedBox, x: number, y: number, z: number): boolean {
  const rx = x - box.cx, ry = y - box.cy, rz = z - box.cz;
  const lx = rx * box.c + ry * box.s, ly = -rx * box.s + ry * box.c;
  return Math.abs(lx) <= box.hx && Math.abs(ly) <= box.hy && Math.abs(rz) <= box.hz;
}

function area(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  return dx * dy + dy * dz + dz * dx;
}

// ── Tracing ──────────────────────────────────────────────────────────────────
// The hot loop writes its answers into these instead of allocating.

let hitT = 0;
let hitTri = -1;
let hitU = 0;
let hitV = 0;
const traversal = new Uint32Array(128);
const traversalT = new Float64Array(128);

/** Entry distance of the ray into node `o`'s box, or Infinity when it misses within (tMin, tMax). */
function boxEntry(nb: Float32Array, o: number, ox: number, oy: number, oz: number, ix: number, iy: number, iz: number, tMin: number, tMax: number): number {
  let t0 = (nb[o]! - ox) * ix, t1 = (nb[o + 3]! - ox) * ix;
  let lo = t0 < t1 ? t0 : t1, hi = t0 < t1 ? t1 : t0;
  t0 = (nb[o + 1]! - oy) * iy; t1 = (nb[o + 4]! - oy) * iy;
  if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
  if (t0 > lo) lo = t0;
  if (t1 < hi) hi = t1;
  t0 = (nb[o + 2]! - oz) * iz; t1 = (nb[o + 5]! - oz) * iz;
  if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
  if (t0 > lo) lo = t0;
  if (t1 < hi) hi = t1;
  if (hi < lo || hi < tMin || lo > tMax) return Infinity;
  return lo;
}

/**
 * Nearest hit along the ray within (tMin, tMax): sets hitT, hitTri (leaf
 * order), hitU, hitV. With `anyHit`, stops at the first hit (shadows).
 * Children are visited nearer first, and a node farther than the best hit
 * so far is skipped when it comes off the stack.
 */
function intersect(scene: TraceScene, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMin: number, tMax: number, anyHit: boolean): boolean {
  hitTri = -1;
  hitT = tMax;
  if (scene.nodeCount === 0) return false;
  const nb = scene.nodeBounds;
  const nd = scene.nodeData;
  const g = scene.triGeom;
  const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
  const rootT = boxEntry(nb, 0, ox, oy, oz, ix, iy, iz, tMin, tMax);
  if (rootT === Infinity) return false;
  let sp = 0;
  traversal[sp] = 0;
  traversalT[sp++] = rootT;
  while (sp > 0) {
    sp -= 1;
    if (traversalT[sp]! > hitT) continue;
    const node = traversal[sp]!;
    const first = nd[node * 2]!;
    const count = nd[node * 2 + 1]!;
    if (count === 0) {
      const ta = boxEntry(nb, first * 6, ox, oy, oz, ix, iy, iz, tMin, hitT);
      const tb = boxEntry(nb, (first + 1) * 6, ox, oy, oz, ix, iy, iz, tMin, hitT);
      if (sp + 2 > traversal.length) continue;
      if (ta <= tb) {
        if (tb !== Infinity) { traversal[sp] = first + 1; traversalT[sp++] = tb; }
        if (ta !== Infinity) { traversal[sp] = first; traversalT[sp++] = ta; }
      } else {
        if (ta !== Infinity) { traversal[sp] = first; traversalT[sp++] = ta; }
        traversal[sp] = first + 1; traversalT[sp++] = tb;
      }
      continue;
    }
    for (let i = first; i < first + count; i += 1) {
      const q = i * 9;
      const e1x = g[q + 3]!, e1y = g[q + 4]!, e1z = g[q + 5]!;
      const e2x = g[q + 6]!, e2y = g[q + 7]!, e2z = g[q + 8]!;
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (det > -1e-12 && det < 1e-12) continue;
      const inv = 1 / det;
      const sx = ox - g[q]!, sy = oy - g[q + 1]!, sz = oz - g[q + 2]!;
      const u = (sx * px + sy * py + sz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t <= tMin || t >= hitT) continue;
      hitT = t;
      hitTri = i;
      hitU = u;
      hitV = v;
      if (anyHit) return true;
    }
  }
  return hitTri >= 0;
}

/** The ray's interval inside the crop box (sets clipLo / clipHi), or false when it misses the box. */
let clipLo = 0;
let clipHi = 0;
function clipToBox(box: PreparedBox | null, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax: number): boolean {
  clipLo = 0;
  clipHi = tMax;
  if (!box) return true;
  const rx = ox - box.cx, ry = oy - box.cy, rz = oz - box.cz;
  // Local axes: x = (c, s, 0), y = (-s, c, 0), z = (0, 0, 1).
  const lox = rx * box.c + ry * box.s, loy = -rx * box.s + ry * box.c, loz = rz;
  const ldx = dx * box.c + dy * box.s, ldy = -dx * box.s + dy * box.c, ldz = dz;
  const slab = (o: number, d: number, h: number): boolean => {
    if (Math.abs(d) < 1e-12) return o >= -h && o <= h;
    let a = (-h - o) / d, b = (h - o) / d;
    if (a > b) { const t = a; a = b; b = t; }
    if (a > clipLo) clipLo = a;
    if (b < clipHi) clipHi = b;
    return clipLo <= clipHi;
  };
  return slab(lox, ldx, box.hx) && slab(loy, ldy, box.hy) && slab(loz, ldz, box.hz);
}

interface PreparedBox {
  readonly cx: number; readonly cy: number; readonly cz: number;
  readonly hx: number; readonly hy: number; readonly hz: number;
  readonly c: number; readonly s: number;
}

function prepareBox(box: TraceCropBox | undefined): PreparedBox | null {
  if (!box) return null;
  const r = (box.rotationDeg * Math.PI) / 180;
  return { cx: box.center[0], cy: box.center[1], cz: box.center[2], hx: box.halfSize[0], hy: box.halfSize[1], hz: box.halfSize[2], c: Math.cos(r), s: Math.sin(r) };
}

// A small, fast hash-seeded generator (xorshift32 over a PCG-style seed hash).
let rngState = 1;
function seedRng(a: number, b: number, c: number): void {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35) ^ Math.imul(c + 0x165667b1, 0x27d4eb2f);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12; h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  rngState = h === 0 ? 0x6d2b79f5 : h;
}
function rand(): number {
  let x = rngState;
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  rngState = x;
  return (x >>> 0) / 4294967296;
}

function skyRadiance(l: TraceLighting, dz: number, out: Float64Array): void {
  if (dz < 0) {
    out[0] = l.ground[0]; out[1] = l.ground[1]; out[2] = l.ground[2];
    return;
  }
  const k = Math.sqrt(Math.min(1, dz));
  out[0] = l.skyHorizon[0] + (l.skyZenith[0] - l.skyHorizon[0]) * k;
  out[1] = l.skyHorizon[1] + (l.skyZenith[1] - l.skyHorizon[1]) * k;
  out[2] = l.skyHorizon[2] + (l.skyZenith[2] - l.skyHorizon[2]) * k;
}

/** Which rows one thread traces, and where it writes them. */
export interface TraceRows {
  /** Linear radiance, 3 floats per pixel, rows from the top (default: a new array). */
  readonly out?: Float32Array;
  /** First row this call traces (default 0). */
  readonly start?: number;
  /** Trace every `step`th row from `start` (default 1: every row). */
  readonly step?: number;
  /** Called after each row this call traces, with how many it has traced so far. */
  readonly onRow?: (rowsDone: number) => void;
}

/** Render one frame (or every `step`th row of it): linear radiance, 3 floats per pixel, rows from the top. */
export function traceFrame(scene: TraceScene, camera: TraceCamera, lighting: TraceLighting, settings: TraceSettings, rows: TraceRows = {}): Float32Array {
  const { width: W, height: H } = settings;
  const samples = Math.max(1, Math.floor(settings.samples));
  const bounces = Math.max(0, Math.floor(settings.bounces));
  const out = rows.out ?? new Float32Array(W * H * 3);
  if (out.length !== W * H * 3) throw new Error(`traceFrame: the output holds ${out.length} values, not ${W * H * 3}.`);
  const rowStep = Math.max(1, Math.floor(rows.step ?? 1));
  const box = prepareBox(camera.cropBox);
  const eps = Math.max(0.05, scene.diagonalMm * 2e-6);
  const far = Math.max(1e7, scene.diagonalMm * 100);
  // Camera basis.
  let fx = camera.target[0] - camera.eye[0], fy = camera.target[1] - camera.eye[1], fz = camera.target[2] - camera.eye[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  let ux = 0, uy = 0, uz = 1;
  if (Math.abs(fz) > 0.999) { ux = 0; uy = 1; uz = 0; }
  let rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  const cux = ry * fz - rz * fy, cuy = rz * fx - rx * fz, cuz = rx * fy - ry * fx;
  const aspect = W / H;
  const ortho = camera.projection === "orthographic";
  const halfH = ortho ? camera.orthoHeightMm / 2 : Math.tan((camera.fovDeg * Math.PI) / 360);
  // Sun disk frame: two unit vectors across the sun direction.
  const [sdx, sdy, sdz] = lighting.sunDirection;
  const hx0 = Math.abs(sdx) < 0.9 ? 1 : 0, hy0 = hx0 === 1 ? 0 : 1;
  let s1x = -sdz * hy0, s1y = sdz * hx0, s1z = sdx * hy0 - sdy * hx0;
  const s1l = Math.hypot(s1x, s1y, s1z) || 1;
  s1x /= s1l; s1y /= s1l; s1z /= s1l;
  const s2x = sdy * s1z - sdz * s1y, s2y = sdz * s1x - sdx * s1z, s2z = sdx * s1y - sdy * s1x;
  const sunOn = lighting.sunIrradiance[0] + lighting.sunIrradiance[1] + lighting.sunIrradiance[2] > 0 && sdz > -0.05;
  const sunTan = Math.tan(lighting.sunAngularRadius);
  const mats = scene.mesh.materials;
  const triMat = scene.mesh.triMaterials;
  const nrm = scene.mesh.normals;
  const idx = scene.mesh.indices;
  const order = scene.triOrder;
  const g = scene.triGeom;
  const sky = new Float64Array(3);
  const invPi = 1 / Math.PI;
  const emission = scene.mesh.emission;
  const lights = scene.lights;
  let rowsDone = 0;

  for (let py = Math.max(0, Math.floor(rows.start ?? 0)); py < H; py += rowStep) {
    for (let px = 0; px < W; px += 1) {
      let accR = 0, accG = 0, accB = 0;
      const pixel = py * W + px;
      for (let s = 0; s < samples; s += 1) {
        seedRng(pixel, s, settings.seed);
        const sx = ((px + rand()) / W) * 2 - 1;
        const sy = 1 - ((py + rand()) / H) * 2;
        let ox: number, oy: number, oz: number, dx: number, dy: number, dz: number;
        if (ortho) {
          const a = sx * halfH * aspect, b = sy * halfH;
          ox = camera.eye[0] + rx * a + cux * b; oy = camera.eye[1] + ry * a + cuy * b; oz = camera.eye[2] + rz * a + cuz * b;
          dx = fx; dy = fy; dz = fz;
        } else {
          ox = camera.eye[0]; oy = camera.eye[1]; oz = camera.eye[2];
          const a = sx * halfH * aspect, b = sy * halfH;
          dx = fx + rx * a + cux * b; dy = fy + ry * a + cuy * b; dz = fz + rz * a + cuz * b;
          const dl = Math.hypot(dx, dy, dz);
          dx /= dl; dy /= dl; dz /= dl;
        }
        let tr = 1, tg = 1, tb = 1;
        let lr = 0, lg = 0, lb = 0;
        let depth = 0;
        let passes = 0;
        // Solid-angle density of the diffuse bounce that cast this ray; 0 after the camera, a mirror or glass (no light sample could have found what it hits).
        let bouncePdf = 0;
        for (;;) {
          let hit = false;
          if (clipToBox(box, ox, oy, oz, dx, dy, dz, far)) {
            hit = intersect(scene, ox, oy, oz, dx, dy, dz, Math.max(eps, clipLo), clipHi, false);
          }
          if (!hit) {
            skyRadiance(lighting, dz, sky);
            lr += tr * sky[0]!; lg += tg * sky[1]!; lb += tb * sky[2]!;
            break;
          }
          const leaf = hitTri;
          const tri = order[leaf]!;
          const m = triMat[tri]! * 6;
          const ar = mats[m]!, ag = mats[m + 1]!, ab = mats[m + 2]!, alpha = mats[m + 3]!, metal = mats[m + 4]!, rough = mats[m + 5]!;
          const hx = ox + dx * hitT, hy = oy + dy * hitT, hz = oz + dz * hitT;
          // See-through: continue straight on, tinted, with probability 1 - alpha.
          if (alpha < 0.999 && rand() > alpha && passes < 8) {
            passes += 1;
            const tint = 0.85;
            tr *= tint * (0.5 + 0.5 * ar); tg *= tint * (0.5 + 0.5 * ag); tb *= tint * (0.5 + 0.5 * ab);
            ox = hx + dx * eps; oy = hy + dy * eps; oz = hz + dz * eps;
            // A light sample's shadow ray stops at glass, so it never finds what lies behind it.
            bouncePdf = 0;
            continue;
          }
          // Geometric normal facing the ray; smooth shading normal on the same side.
          const q = leaf * 9;
          let gx = g[q + 4]! * g[q + 8]! - g[q + 5]! * g[q + 7]!;
          let gy = g[q + 5]! * g[q + 6]! - g[q + 3]! * g[q + 8]!;
          let gz = g[q + 3]! * g[q + 7]! - g[q + 4]! * g[q + 6]!;
          const gl = Math.hypot(gx, gy, gz) || 1;
          gx /= gl; gy /= gl; gz /= gl;
          if (gx * dx + gy * dy + gz * dz > 0) { gx = -gx; gy = -gy; gz = -gz; }
          const ia = idx[tri * 3]! * 3, ib = idx[tri * 3 + 1]! * 3, ic = idx[tri * 3 + 2]! * 3;
          const w = 1 - hitU - hitV;
          let nx = nrm[ia]! * w + nrm[ib]! * hitU + nrm[ic]! * hitV;
          let ny = nrm[ia + 1]! * w + nrm[ib + 1]! * hitU + nrm[ic + 1]! * hitV;
          let nz = nrm[ia + 2]! * w + nrm[ib + 2]! * hitU + nrm[ic + 2]! * hitV;
          let nl = Math.hypot(nx, ny, nz);
          if (!(nl > 1e-6)) { nx = gx; ny = gy; nz = gz; nl = 1; }
          nx /= nl; ny /= nl; nz /= nl;
          if (nx * gx + ny * gy + nz * gz < 0) { nx = -nx; ny = -ny; nz = -nz; }
          if (nx * gx + ny * gy + nz * gz < 0.2) { nx = gx; ny = gy; nz = gz; }
          // A glowing surface: its light, from either face, weighed against the light sample that could also have found it.
          if (emission) {
            const e = triMat[tri]! * 3;
            const er = emission[e]!, eg = emission[e + 1]!, eb = emission[e + 2]!;
            if (er + eg + eb > 0) {
              let mis = 1;
              if (bouncePdf > 0 && lights) {
                const cosL = -(gx * dx + gy * dy + gz * dz);
                const lightPdf = cosL > 1e-6 ? (luminance(er, eg, eb) / lights.power) * hitT * hitT / cosL : 0;
                mis = (bouncePdf * bouncePdf) / (bouncePdf * bouncePdf + lightPdf * lightPdf);
              }
              lr += tr * er * mis; lg += tg * eg * mis; lb += tb * eb * mis;
            }
          }
          const px0 = hx + gx * eps, py0 = hy + gy * eps, pz0 = hz + gz * eps;
          const specular = metal > 0 && rand() < metal;
          // Next-event estimation toward the sun (diffuse lobe only).
          if (!specular && sunOn) {
            const r1 = rand(), r2 = rand();
            const rad = Math.sqrt(r1) * sunTan, ang = 2 * Math.PI * r2;
            const a = rad * Math.cos(ang), b = rad * Math.sin(ang);
            let lx = sdx + s1x * a + s2x * b, ly = sdy + s1y * a + s2y * b, lz = sdz + s1z * a + s2z * b;
            const ll = Math.hypot(lx, ly, lz);
            lx /= ll; ly /= ll; lz /= ll;
            const cos = nx * lx + ny * ly + nz * lz;
            if (cos > 0 && gx * lx + gy * ly + gz * lz > 0) {
              let blocked = false;
              if (clipToBox(box, px0, py0, pz0, lx, ly, lz, far)) {
                blocked = intersect(scene, px0, py0, pz0, lx, ly, lz, Math.max(eps, clipLo), clipHi, true);
              }
              if (!blocked) {
                const k = cos * invPi;
                lr += tr * ar * lighting.sunIrradiance[0] * k;
                lg += tg * ag * lighting.sunIrradiance[1] * k;
                lb += tb * ab * lighting.sunIrradiance[2] * k;
              }
            }
          }
          // Next-event estimation toward one glowing triangle, picked by power, a point uniform on it.
          if (!specular && lights && emission) {
            const j = pickLight(lights.cdf, rand());
            const lt = lights.tris[j]!;
            const r1 = rand(), r2 = rand();
            const su = Math.sqrt(r1);
            const bu = su * (1 - r2), bv = su * r2;
            const lq = lt * 9;
            const qx = g[lq]! + g[lq + 3]! * bu + g[lq + 6]! * bv;
            const qy = g[lq + 1]! + g[lq + 4]! * bu + g[lq + 7]! * bv;
            const qz = g[lq + 2]! + g[lq + 5]! * bu + g[lq + 8]! * bv;
            let lx = qx - px0, ly = qy - py0, lz = qz - pz0;
            const d2 = lx * lx + ly * ly + lz * lz;
            const d = Math.sqrt(d2);
            if (lt !== leaf && d > eps * 4 && (!box || insideBox(box, qx, qy, qz))) {
              lx /= d; ly /= d; lz /= d;
              const cos = nx * lx + ny * ly + nz * lz;
              let lnx = g[lq + 4]! * g[lq + 8]! - g[lq + 5]! * g[lq + 7]!;
              let lny = g[lq + 5]! * g[lq + 6]! - g[lq + 3]! * g[lq + 8]!;
              let lnz = g[lq + 3]! * g[lq + 7]! - g[lq + 4]! * g[lq + 6]!;
              const lnl = Math.hypot(lnx, lny, lnz) || 1;
              lnx /= lnl; lny /= lnl; lnz /= lnl;
              const cosL = Math.abs(lnx * lx + lny * ly + lnz * lz);
              if (cos > 0 && gx * lx + gy * ly + gz * lz > 0 && cosL > 1e-6) {
                let blocked = false;
                if (clipToBox(box, px0, py0, pz0, lx, ly, lz, d - eps * 2)) {
                  blocked = intersect(scene, px0, py0, pz0, lx, ly, lz, Math.max(eps, clipLo), clipHi, true);
                }
                if (!blocked) {
                  const e = triMat[order[lt]!]! * 3;
                  const er = emission[e]!, eg = emission[e + 1]!, eb = emission[e + 2]!;
                  const lightPdf = (luminance(er, eg, eb) / lights.power) * d2 / cosL;
                  // The bounce ray may find this light too unless the path ends here.
                  const bsdfPdf = depth < bounces ? cos * invPi : 0;
                  const mis = (lightPdf * lightPdf) / (lightPdf * lightPdf + bsdfPdf * bsdfPdf);
                  const k = (cos * invPi * mis) / lightPdf;
                  lr += tr * ar * er * k;
                  lg += tg * ag * eg * k;
                  lb += tb * ab * eb * k;
                }
              }
            }
          }
          if (depth >= bounces) break;
          depth += 1;
          if (specular) {
            // Mirror about the shading normal, blurred by roughness.
            const dn = dx * nx + dy * ny + dz * nz;
            let mx = dx - 2 * dn * nx, my = dy - 2 * dn * ny, mz = dz - 2 * dn * nz;
            if (rough > 0.02) {
              const r = rough * rough;
              mx += (rand() * 2 - 1) * r; my += (rand() * 2 - 1) * r; mz += (rand() * 2 - 1) * r;
              const ml = Math.hypot(mx, my, mz);
              mx /= ml; my /= ml; mz /= ml;
            }
            if (mx * gx + my * gy + mz * gz <= 0) break;
            dx = mx; dy = my; dz = mz;
            tr *= ar; tg *= ag; tb *= ab;
            bouncePdf = 0;
          } else {
            // Cosine-weighted hemisphere: the Lambert weight is the albedo.
            const r1 = rand(), r2 = rand();
            const rr = Math.sqrt(r1), phi = 2 * Math.PI * r2;
            const lx = rr * Math.cos(phi), ly = rr * Math.sin(phi), lz = Math.sqrt(Math.max(0, 1 - r1));
            let t1x: number, t1y: number, t1z: number;
            if (Math.abs(nx) > 0.9) { t1x = 0; t1y = 1; t1z = 0; } else { t1x = 1; t1y = 0; t1z = 0; }
            let bx = ny * t1z - nz * t1y, by = nz * t1x - nx * t1z, bz = nx * t1y - ny * t1x;
            const bl = Math.hypot(bx, by, bz);
            bx /= bl; by /= bl; bz /= bl;
            const cx = ny * bz - nz * by, cy = nz * bx - nx * bz, cz = nx * by - ny * bx;
            dx = bx * lx + cx * ly + nx * lz; dy = by * lx + cy * ly + ny * lz; dz = bz * lx + cz * ly + nz * lz;
            if (dx * gx + dy * gy + dz * gz <= 0) break;
            tr *= ar; tg *= ag; tb *= ab;
            bouncePdf = lz * invPi;
          }
          ox = px0; oy = py0; oz = pz0;
          if (depth >= 2) {
            const p = Math.min(0.95, Math.max(tr, tg, tb));
            if (rand() >= p) break;
            tr /= p; tg /= p; tb /= p;
          }
        }
        accR += lr; accG += lg; accB += lb;
      }
      const o = pixel * 3;
      out[o] = accR / samples;
      out[o + 1] = accG / samples;
      out[o + 2] = accB / samples;
    }
    rowsDone += 1;
    rows.onRow?.(rowsDone);
  }
  return out;
}

function aces(x: number): number {
  // Narkowicz's fit of the ACES filmic curve.
  const v = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function linearToSrgb8(c: number): number {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(v * 255)));
}

/** Expose, tone map (ACES filmic) and encode linear radiance as 8-bit sRGB, 3 bytes per pixel. */
export function toneMap(radiance: Float32Array, exposure: number): Uint8Array {
  const out = new Uint8Array(radiance.length);
  for (let i = 0; i < radiance.length; i += 1) out[i] = linearToSrgb8(aces(radiance[i]! * exposure));
  return out;
}
