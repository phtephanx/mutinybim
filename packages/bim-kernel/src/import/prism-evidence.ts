import { signedPolygonArea } from "../placement/area-pieces";
import type { Vec2 } from "../types";
import type { ImportGeometry, ImportPoint } from "./types";

// As in box-evidence: only the noise of transforming between frames (mm).
const EPS_MM = 1e-6;
/**
 * The most a file's stated precision may widen recognising a level (its bottom and top) in faces: a hundredth of a
 * millimetre, and never more than 1/200 of the shape's height, at its bottom and at its top, so a stored height is off by under 1%. A precision that
 * is missing, not a number, zero, negative or below `EPS_MM` leaves it at `EPS_MM`.
 */
export const MAX_LEVEL_TOLERANCE_MM = 0.01;
/** The most corners a part's extrusion keeps (`primitiveSchema`). */
export const MAX_PRISM_CORNERS = 64;

/**
 * An upright prism or cylinder a part can store, read from a product's shape: its insertion point (the middle of the
 * bottom of its plan box in the turn `rotationDeg`) and, from there along that turn, its outline or radius and height.
 *
 * `lying`: a right prism lying level, stored as the part's upright extrusion stood on its side (`mount: "on_side"`,
 * which takes the type's (x, y, z) to the part's (-z, y, x)). The part's x runs along the prism, from `-height` to 0
 * behind the insertion point; `profile` is its cross-section, x up from its lowest point, y across from its middle.
 */
export interface EvidencePrism {
  readonly origin: ImportPoint;
  readonly rotationDeg: number;
  readonly height: number;
  readonly shape: { readonly kind: "extrusion"; readonly profile: readonly Vec2[] } | { readonly kind: "cylinder"; readonly radius: number };
  readonly lying?: true;
}

/** Why an exact prism still can't be a generic model here. */
export const TILTED_PRISM = "it is a prism or cylinder tilted, neither plumb nor level, and a generic model here only stands upright or lies level";
export const OBLIQUE_PRISM = "it is a prism pushed level but at a slant to its own outline, and a generic model here lies level only square across";
export const LYING_CYLINDER = "it is a cylinder lying on its side, and a generic model here only stands a cylinder upright";
export const LYING_FRAMING = "it is a beam, column or member lying on its side, and a generic model here keeps those only upright";
export const TOO_MANY_CORNERS = `its outline has more than ${MAX_PRISM_CORNERS} corners, more than a generic model keeps`;

/**
 * The upright prism or cylinder the evidence proves, at the turn `hintDeg` (the file's own, so copies placed alike
 * share a type): every face checked, not only proposed. A text: an exact shape a generic model can't keep (lying on its
 * side, tilted, too many corners). Null: no exact upright prism or cylinder (arcs, holes, a crossing or repeated outline, a missing,
 * extra or inward face).
 */
export function prismFromEvidence(geometry: ImportGeometry, hintDeg = 0): EvidencePrism | string | null {
  const evidence = geometry.boxEvidence;
  if (!evidence) return null;
  if (evidence === "extrusion" || evidence === "circle") {
    const [solid] = geometry.extrusions;
    // Faces come with the reader's own reason it couldn't read them (a mesh); one extrusion must be read whole.
    if (geometry.unread || geometry.extrusions.length !== 1 || !solid || solid.outerBound || solid.holes || solid.topCuts || solid.footCuts) return null;
    const { base, along } = solid;
    if (base.length < 3 || base.some((p) => !finite(p)) || !finite(along)) return null;
    // A level outline pushed straight up or down. Pushed level, it lies on its side; anything else is tilted or skewed.
    if (Math.abs(along.z) <= EPS_MM) return evidence === "circle" ? LYING_CYLINDER : lyingFromExtrusion(base, along, hintDeg);
    const z0 = base[0]!.z;
    if (base.some((p) => Math.abs(p.z - z0) > EPS_MM)) return TILTED_PRISM;
    if (Math.hypot(along.x, along.y) > EPS_MM) return TILTED_PRISM;
    const height = Math.abs(along.z);
    if (!(height > EPS_MM)) return null;
    const bottom = Math.min(z0, z0 + along.z);
    if (evidence === "circle") {
      const circle = solid.circle;
      if (!circle || !finite(circle.centre) || !Number.isFinite(circle.radius) || !(circle.radius > EPS_MM) || Math.abs(circle.centre.z - z0) > EPS_MM) return null;
      return { origin: { x: circle.centre.x, y: circle.centre.y, z: bottom }, rotationDeg: turn(hintDeg), height: steady(height), shape: { kind: "cylinder", radius: steady(circle.radius) } };
    }
    const ring = simpleRing(base.map((p) => ({ x: p.x, y: p.y })));
    if (typeof ring === "string" || !ring) return ring;
    return seated(ring, bottom, height, hintDeg);
  }
  if (geometry.extrusions.length) return null;
  const upright = prismFromFaces(evidence.faces, hintDeg, evidence.precisionMm);
  return upright ?? lyingFromFaces(evidence.faces, hintDeg, evidence.precisionMm);
}

/**
 * An outline pushed level: a right prism lying on its side when the outline is square across the push (a plumb
 * cross-section), each corner within `EPS_MM` of that plane. Pushed at a slant to its outline, it is oblique.
 */
function lyingFromExtrusion(base: readonly ImportPoint[], along: ImportPoint, hintDeg: number): EvidencePrism | string | null {
  const length = Math.hypot(along.x, along.y);
  if (!(length > EPS_MM)) return null;
  const d = { x: along.x / length, y: along.y / length, z: 0 };
  const o = base[0]!;
  if (base.some((p) => Math.abs((p.x - o.x) * d.x + (p.y - o.y) * d.y) > EPS_MM)) return OBLIQUE_PRISM;
  // The cross-section in the plane across the push, (across, up) from its first corner; `simpleRing` vets it as for a plan.
  const e = { x: -d.y, y: d.x };
  const ring = simpleRing(base.map((p) => ({ x: (p.x - o.x) * e.x + (p.y - o.y) * e.y, y: p.z - o.z })));
  if (typeof ring === "string" || !ring) return ring;
  return lyingSeated(ring, o, d, length, hintDeg);
}

/**
 * Along a possible push every corner must sit at one of two ends. Most
 * directions on a dense mesh fail within the first few corners. Three
 * projections farther apart than even the largest allowed end tolerance
 * cannot share two ends. Survivors still need the actual span and tolerance.
 */
export function cornersAtTwoEnds(
  faces: readonly (readonly ImportPoint[])[],
  at: (v: ImportPoint) => number,
  precisionMm: number | undefined,
): boolean {
  const widest = levelTolerance(precisionMm, Infinity);
  let first: number | undefined, second: number | undefined;
  let min = Infinity, max = -Infinity;
  for (const face of faces) for (const v of face) {
    const t = at(v);
    if (first === undefined) first = t;
    else if (Math.abs(t - first) > widest) {
      if (second === undefined) second = t;
      else if (Math.abs(t - second) > widest) return false;
    }
    min = Math.min(min, t);
    max = Math.max(max, t);
  }
  if (!(max - min > EPS_MM)) return false;
  const tolerance = levelTolerance(precisionMm, max - min);
  return faces.every((face) => face.every((v) => {
    const t = at(v);
    return Math.abs(t - min) <= tolerance || Math.abs(t - max) <= tolerance;
  }));
}

/**
 * A right prism lying level, from faces: a level direction along which every corner is at one of two ends. In the frame
 * (across, up, along) it is an upright prism, so the upright reader finds its cross-section from the faces at one end
 * and checks every face against it, as it does standing up: on an end or one side, facing out, each covered once.
 */
function lyingFromFaces(faces: readonly (readonly ImportPoint[])[], hintDeg: number, precisionMm: number | undefined): EvidencePrism | string | null {
  if (faces.length < 5 || faces.some((face) => face.length < 3 || face.some((p) => !finite(p)))) return null;
  const o = faces[0]![0]!;
  const seen = new Set<string>();
  for (const face of faces) {
    for (const [i, p] of face.entries()) {
      const q = face[(i + 1) % face.length]!;
      const [dx, dy] = [q.x - p.x, q.y - p.y];
      const length = Math.hypot(dx, dy);
      // A level edge: the push runs along one (each side of a lying prism has two).
      if (!(length > EPS_MM) || Math.abs(q.z - p.z) > EPS_MM) continue;
      // One sign for both ways along a line; a key a little coarser than the noise, so one line is tried once.
      const sign = dx < -EPS_MM || (Math.abs(dx) <= EPS_MM && dy < 0) ? -1 : 1;
      const d = { x: (sign * dx) / length, y: (sign * dy) / length };
      const key = `${Math.round(d.x * 1e6)},${Math.round(d.y * 1e6)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const at = (v: ImportPoint) => (v.x - o.x) * d.x + (v.y - o.y) * d.y;
      if (!cornersAtTwoEnds(faces, at, precisionMm)) continue;
      // (across, up, along) is right-handed: across × up = along. In it the prism stands upright, from t0 to t1.
      const e = { x: -d.y, y: d.x };
      const local = faces.map((f) => f.map((v): ImportPoint => ({ x: (v.x - o.x) * e.x + (v.y - o.y) * e.y, y: v.z - o.z, z: at(v) })));
      const upright = prismFromFaces(local, 0, precisionMm);
      if (typeof upright === "string") return upright;
      if (!upright || upright.shape.kind !== "extrusion") continue;
      const ring = upright.shape.profile.map((q) => ({ x: q.x + upright.origin.x, y: q.y + upright.origin.y }));
      const start = { x: o.x + d.x * upright.origin.z, y: o.y + d.y * upright.origin.z, z: o.z };
      return lyingSeated(ring, start, { ...d, z: 0 }, upright.height, hintDeg);
    }
  }
  return null;
}

/**
 * A lying prism as a part stood on its side: `ring` its cross-section in (across, up) from `o`, the push from `o` along
 * the level unit `d` for `length`. The part's x runs along the push, whichever way is nearer the file's turn, so copies
 * placed alike share a type; its insertion point is at the far end of the prism, its lowest level, the middle across.
 */
function lyingSeated(ring: readonly Vec2[], o: ImportPoint, d: ImportPoint, length: number, hintDeg: number): EvidencePrism {
  const along = (Math.atan2(d.y, d.x) * 180) / Math.PI;
  // How far apart two turns are, 0 to 180 degrees.
  const apart = (p: number, q: number) => Math.abs(((((p - q) % 360) + 540) % 360) - 180);
  const forward = apart(along, hintDeg) <= apart(along + 180, hintDeg);
  const rotationDeg = turn(forward ? along : along + 180);
  const a = (rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  // Across the part (its y) is (-sin, cos); the ring's across is (-d.y, d.x): the same way when the part runs along d.
  const flip = forward ? 1 : -1;
  const ys = ring.map((q) => flip * q.x), zs = ring.map((q) => q.y);
  const my = (Math.min(...ys) + Math.max(...ys)) / 2, bottom = Math.min(...zs);
  // The far end along the part's x: the push's end running forward, its start running back.
  const end = forward ? length : 0;
  const origin = { x: o.x + d.x * end - s * my, y: o.y + d.y * end + c * my, z: o.z + bottom };
  // The type's outline: x its height above the bottom, y across from the middle.
  const profile = ring.map((_q, i) => ({ x: steady(zs[i]! - bottom), y: steady(ys[i]! - my) }));
  return { origin, rotationDeg, height: steady(length), shape: { kind: "extrusion", profile: area(profile) < 0 ? profile.reverse() : profile }, lying: true };
}

/** A prism from faces: its outline is the bottom's edge, and then every face must lie on that prism, facing out. */
export function prismFromFaces(faces: readonly (readonly ImportPoint[])[], hintDeg: number, precisionMm: number | undefined): EvidencePrism | string | null {
  if (faces.length < 5) return null;
  // A mesh can have more corners than a function call accepts as arguments.
  let z0 = Infinity, z1 = -Infinity;
  for (const face of faces) {
    if (face.length < 3) return null;
    for (const p of face) {
      if (!finite(p)) return null;
      z0 = Math.min(z0, p.z);
      z1 = Math.max(z1, p.z);
    }
  }
  if (!(z1 - z0 > EPS_MM)) return null;
  // Corners the file puts within its own stated precision of the bottom or the top are on that level. Only heights: where
  // a corner is in plan is checked as strictly as before.
  const tol = levelTolerance(precisionMm, z1 - z0);
  if (faces.some((face) => face.some((p) => Math.abs(p.z - z0) > tol && Math.abs(p.z - z1) > tol))) return null;
  // The bottom's outline: the edges of the bottom faces that no other bottom face shares, run round in order.
  const key = (p: Vec2) => `${p.x},${p.y}`;
  const directed = new Map<string, { from: Vec2; to: Vec2 }>();
  for (const face of faces) {
    if (!face.every((p) => Math.abs(p.z - z0) <= tol)) continue;
    for (const [i, p] of face.entries()) {
      const q = face[(i + 1) % face.length]!;
      const [a, b] = [{ x: p.x, y: p.y }, { x: q.x, y: q.y }];
      const back = `${key(b)}>${key(a)}`;
      if (directed.has(back)) directed.delete(back);
      else directed.set(`${key(a)}>${key(b)}`, { from: a, to: b });
    }
  }
  const next = new Map<string, Vec2>();
  for (const { from, to } of directed.values()) {
    if (next.has(key(from))) return null;
    next.set(key(from), to);
  }
  const start = directed.values().next().value?.from;
  if (!start) return null;
  const loop: Vec2[] = [];
  for (let at: Vec2 | undefined = start; at && loop.length <= directed.size; at = next.get(key(at))) {
    loop.push(at);
    if (key(next.get(key(at)) ?? start) === key(start)) break;
  }
  // One loop through every boundary edge: a second loop is a hole or a second piece.
  if (loop.length !== directed.size) return null;
  const ring = simpleRing(loop);
  if (typeof ring === "string" || !ring) return ring;
  const prism = seated(ring, z0, z1 - z0, hintDeg);
  return matchesPrismFaces(faces, prism, tol) ? prism : null;
}

/** How far a corner may sit off a level and still be on it: the file's precision, between `EPS_MM` and the cap. */
export function levelTolerance(precisionMm: number | undefined, height: number): number {
  if (precisionMm === undefined || !Number.isFinite(precisionMm) || !(precisionMm > EPS_MM)) return EPS_MM;
  return Math.max(EPS_MM, Math.min(precisionMm, MAX_LEVEL_TOLERANCE_MM, height / 200));
}

/** The prism at the hint's turn: its insertion point the middle of the bottom of its plan box in that turn. */
function seated(ring: readonly Vec2[], bottom: number, height: number, hintDeg: number): EvidencePrism {
  const rotationDeg = turn(hintDeg);
  const a = (rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  // Local offsets from the first corner, so survey coordinates don't swamp a thin outline.
  const anchor = ring[0]!;
  const local = ring.map((p) => ({ u: c * (p.x - anchor.x) + s * (p.y - anchor.y), v: c * (p.y - anchor.y) - s * (p.x - anchor.x) }));
  const us = local.map((p) => p.u), vs = local.map((p) => p.v);
  const mu = (Math.min(...us) + Math.max(...us)) / 2, mv = (Math.min(...vs) + Math.max(...vs)) / 2;
  const origin = { x: anchor.x + c * mu - s * mv, y: anchor.y + s * mu + c * mv, z: bottom };
  // Counter-clockwise from above, whichever way the file ran it (a mirrored copy runs the other way).
  const profile = local.map((p) => ({ x: steady(p.u - mu), y: steady(p.v - mv) }));
  return { origin, rotationDeg, height: steady(height), shape: { kind: "extrusion", profile: area(profile) < 0 ? profile.reverse() : profile } };
}

/**
 * Whether the faces are all of this prism and nothing else: each face lies on its bottom, top or one side and faces
 * out of it; every edge is met once each way (closed); and each of its faces is covered exactly once (the faces on
 * it add up to its area, none reaching outside it). A "closed" flag or a right volume alone can hide a missing face.
 */
export function matchesPrismFaces(faces: readonly (readonly ImportPoint[])[], prism: EvidencePrism, levelTol = EPS_MM): boolean {
  if (prism.shape.kind !== "extrusion") return false;
  const profile = prism.shape.profile;
  const n = profile.length;
  const h = prism.height;
  const a = (prism.rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const local = (p: ImportPoint): ImportPoint => {
    const x = p.x - prism.origin.x, y = p.y - prism.origin.y;
    return { x: c * x + s * y, y: c * y - s * x, z: p.z - prism.origin.z };
  };
  const cover = { bottom: 0, top: 0, sides: new Array<number>(n).fill(0) };
  const edges = new Set<string>();
  const pointKey = (p: ImportPoint) => `${p.x},${p.y},${p.z}`;
  for (const face of faces) {
    const keys = face.map(pointKey);
    // A retraced spike can cancel in both the area and paired-edge checks.
    if (new Set(keys).size !== keys.length) return false;
    const pts = face.map(local);
    const zAt = (z: number) => (Math.abs(z) <= levelTol ? 0 : Math.abs(z - h) <= levelTol ? 1 : -1);
    const levels = pts.map((p) => zAt(p.z));
    if (levels.includes(-1)) return false;
    const plan = pts.map((p) => ({ x: p.x, y: p.y }));
    if (levels.every((l) => l === levels[0])) {
      // The bottom faces down (clockwise from above), the top up; each within the outline.
      if (!Array.isArray(simpleRing(plan))) return false;
      const twice = area(plan);
      const top = levels[0] === 1;
      if (!((top ? twice : -twice) > 0) || !within(plan, profile)) return false;
      if (top) cover.top += Math.abs(twice);
      else cover.bottom += Math.abs(twice);
    } else {
      // A side: upright, on one edge of the outline, facing out of it (to the right of the edge, the outline running counter-clockwise).
      const side = profile.findIndex((p, i) => plan.every((q) => onSegment(q, p, profile[(i + 1) % n]!)));
      if (side < 0) return false;
      const p = profile[side]!, q = profile[(side + 1) % n]!;
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      const t = (v: ImportPoint) => ((v.x - p.x) * (q.x - p.x) + (v.y - p.y) * (q.y - p.y)) / length;
      // Seen from outside the edge runs left to right along t: the loop is then counter-clockwise in (t, z).
      const upright = pts.map((v) => ({ x: t(v), y: v.z }));
      if (!Array.isArray(simpleRing(upright))) return false;
      const twice = area(upright);
      if (!(twice > 0)) return false;
      cover.sides[side] = cover.sides[side]! + twice;
    }
    for (const [i, from] of keys.entries()) {
      const edge = `${from}>${keys[(i + 1) % keys.length]}`;
      if (edges.has(edge)) return false;
      edges.add(edge);
    }
  }
  for (const edge of edges) {
    const [from, to] = edge.split(">");
    if (!edges.has(`${to}>${from}`)) return false;
  }
  // Each corner may sit `EPS_MM` off the stored one (rounding, frames), which moves an area by at most that along its edge;
  // a side's corners may also sit `levelTol` off its bottom or top (no more than `EPS_MM` unless the file states a
  // coarser precision), which moves its area by at most that along its length.
  const twiceArea = area(profile);
  const perimeter = profile.reduce((sum, p, i) => sum + dist(p, profile[(i + 1) % n]!), 0);
  const same = (got: number, want: number, edge: number) => Math.abs(got - want) <= 1e-9 * want + 4 * EPS_MM * edge;
  return same(cover.bottom, twiceArea, perimeter) && same(cover.top, twiceArea, perimeter)
    && profile.every((p, i) => {
      const length = dist(p, profile[(i + 1) % n]!);
      return Math.abs(cover.sides[i]! - 2 * length * h) <= 2e-9 * length * h + 4 * EPS_MM * (length + h) + 4 * (levelTol - EPS_MM) * length;
    });
}

/**
 * An outline's distinct corners, in order: a repeated point and a point on a straight run between its neighbours left
 * out. Null when it doubles back on itself, crosses or touches itself, or has no area. A text when it has more corners
 * than a part keeps.
 */
export function simpleRing(points: readonly Vec2[]): Vec2[] | string | null {
  let ring = points.filter((p, i) => i === 0 || dist(p, points[i - 1]!) > EPS_MM);
  while (ring.length > 1 && dist(ring[0]!, ring[ring.length - 1]!) <= EPS_MM) ring = ring.slice(0, -1);
  // A corner on the straight line between its neighbours, and between them, isn't one. Going back along the line is a spike.
  for (let changed = true; changed && ring.length >= 3;) {
    changed = false;
    for (let i = 0; i < ring.length; i++) {
      const prev = ring[(i - 1 + ring.length) % ring.length]!, p = ring[i]!, next = ring[(i + 1) % ring.length]!;
      if (offLine(p, prev, next) > EPS_MM) continue;
      if ((p.x - prev.x) * (next.x - p.x) + (p.y - prev.y) * (next.y - p.y) <= 0) return null;
      ring = ring.filter((_, j) => j !== i);
      changed = true;
      break;
    }
  }
  if (ring.length < 3) return null;
  if (ring.length > MAX_PRISM_CORNERS) return TOO_MANY_CORNERS;
  // Each corner once, and no two sides that aren't neighbours meeting.
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (dist(ring[i]!, ring[j]!) <= EPS_MM) return null;
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsMeet(ring[i]!, ring[(i + 1) % n]!, ring[j]!, ring[(j + 1) % n]!)) return null;
    }
  }
  return Math.abs(area(ring)) > EPS_MM ? ring : null;
}

/** Whether a face's plan polygon lies inside the outline: corners and edge midpoints in it, no edge crossing it, no corner of it inside the face. */
function within(face: readonly Vec2[], outline: readonly Vec2[]): boolean {
  const n = outline.length, m = face.length;
  const inside = (p: Vec2) => inPolygon(p, outline) !== "out";
  for (let i = 0; i < m; i++) {
    const p = face[i]!, q = face[(i + 1) % m]!;
    if (!inside(p) || !inside({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })) return false;
    for (let j = 0; j < n; j++) if (properlyCross(p, q, outline[j]!, outline[(j + 1) % n]!)) return false;
  }
  return outline.every((p) => inPolygon(p, face) !== "in");
}

/** In, on the edge (within `EPS_MM`) or out of a polygon. */
function inPolygon(p: Vec2, poly: readonly Vec2[]): "in" | "on" | "out" {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (onSegment(p, a, b)) return "on";
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside ? "in" : "out";
}

function onSegment(p: Vec2, a: Vec2, b: Vec2): boolean {
  const l = dist(a, b);
  if (l <= EPS_MM) return dist(p, a) <= EPS_MM;
  const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l;
  return t >= -EPS_MM && t <= l + EPS_MM && offLine(p, a, b) <= EPS_MM;
}

/** Two segments cross at a point inside both (not at an end, not along a shared line). */
function properlyCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const s1 = side(a, b, c), s2 = side(a, b, d), s3 = side(c, d, a), s4 = side(c, d, b);
  return s1 * s2 < 0 && s3 * s4 < 0;
}

/** Two segments touch or cross anywhere. */
function segmentsMeet(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  return properlyCross(a, b, c, d) || onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d);
}

/** Which side of the line a→b p is, by its distance: 0 within `EPS_MM`. */
function side(a: Vec2, b: Vec2, p: Vec2): number {
  const l = dist(a, b);
  const d = l > 0 ? ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l : 0;
  return Math.abs(d) <= EPS_MM ? 0 : Math.sign(d);
}

/** Twice the signed area, counter-clockwise positive. */
function area(poly: readonly Vec2[]): number {
  return 2 * signedPolygonArea(poly);
}

function offLine(p: Vec2, a: Vec2, b: Vec2): number {
  const l = dist(a, b);
  return l > 0 ? Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l : dist(p, a);
}

const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
const finite = (p: ImportPoint): boolean => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
/** A turn in [0, 360). */
const turn = (deg: number): number => ((deg % 360) + 360) % 360;
/** Stored lengths to a millionth of a millimetre, as the part rule rounds a box. */
const steady = (n: number): number => Math.round(n * 1e6) / 1e6 + 0;
