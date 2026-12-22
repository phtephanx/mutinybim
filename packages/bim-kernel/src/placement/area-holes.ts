import type { Vec2 } from "../types";
import { signedPolygonArea } from "./area-pieces";

/** Geometry tolerance in model millimetres, well below the writer's 0.001 mm rounding. */
const EPS = 1e-7;
interface Box { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }
interface Edge extends Box { readonly a: Vec2; readonly b: Vec2; readonly index: number }
interface Tree extends Box { readonly edges?: readonly Edge[]; readonly left?: Tree; readonly right?: Tree }
interface Ring { readonly signedAreaMm2: number; readonly points: readonly Vec2[]; readonly edges: readonly Edge[]; readonly tree: Tree }

const same = (a: Vec2, b: Vec2): boolean => a.x === b.x && a.y === b.y;
const overlaps = (a: Box, b: Box): boolean => a.minX <= b.maxX + EPS && b.minX <= a.maxX + EPS && a.minY <= b.maxY + EPS && b.minY <= a.maxY + EPS;

function treeOf(edges: readonly Edge[]): Tree {
  const box = edges.reduce<Box>((b, e) => ({ minX: Math.min(b.minX, e.minX), minY: Math.min(b.minY, e.minY), maxX: Math.max(b.maxX, e.maxX), maxY: Math.max(b.maxY, e.maxY) }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  if (edges.length <= 8) return { ...box, edges };
  const x = box.maxX - box.minX >= box.maxY - box.minY;
  const sorted = [...edges].sort((a, b) => x ? a.minX + a.maxX - b.minX - b.maxX : a.minY + a.maxY - b.minY - b.maxY);
  const mid = Math.floor(sorted.length / 2);
  return { ...box, left: treeOf(sorted.slice(0, mid)), right: treeOf(sorted.slice(mid)) };
}

function anyEdge(tree: Tree, box: Box, predicate: (edge: Edge) => boolean): boolean {
  if (!overlaps(tree, box)) return false;
  if (tree.edges) return tree.edges.some((e) => overlaps(e, box) && predicate(e));
  return (tree.left !== undefined && anyEdge(tree.left, box, predicate)) || (tree.right !== undefined && anyEdge(tree.right, box, predicate));
}

function side(a: Vec2, b: Vec2, p: Vec2): number {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  return Math.abs(cross) <= EPS * Math.hypot(b.x - a.x, b.y - a.y) ? 0 : Math.sign(cross);
}

function onSegment(p: Vec2, a: Vec2, b: Vec2): boolean {
  return side(a, b, p) === 0 && p.x >= Math.min(a.x, b.x) - EPS && p.x <= Math.max(a.x, b.x) + EPS && p.y >= Math.min(a.y, b.y) - EPS && p.y <= Math.max(a.y, b.y) + EPS;
}

/** Crossing, sharing an endpoint, and collinear overlap all count as contact. */
export function segmentsTouch(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  return (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0)
    || onSegment(a, c, d) || onSegment(b, c, d) || onSegment(c, a, b) || onSegment(d, a, b);
}

function touches(a: Edge, b: Edge): boolean {
  return overlaps(a, b) && segmentsTouch(a.a, a.b, b.a, b.b);
}

function checkedRing(raw: readonly Vec2[], name: string): Ring | string {
  // A repeated closing point is harmless; every other edge must have length.
  const points = raw.length > 1 && same(raw[0]!, raw[raw.length - 1]!) ? raw.slice(0, -1) : raw;
  if (points.length < 3 || points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return `${name} needs at least three finite corners; redraw it`;
  const signedAreaMm2 = signedPolygonArea(points);
  if (!Number.isFinite(signedAreaMm2) || Math.abs(signedAreaMm2) < 1e-9) return `${name} has no area; redraw it with at least three different corners`;
  const edges: Edge[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    if (same(a, b)) return `${name} repeats a corner; remove the repeated corner`;
    const prev = points[(i + points.length - 1) % points.length]!;
    if (side(prev, a, b) === 0 && (prev.x - a.x) * (b.x - a.x) + (prev.y - a.y) * (b.y - a.y) > 0) return `${name} crosses or touches itself; put its corners in order around one area`;
    edges.push({ a, b, index: i, minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) });
  }
  const tree = treeOf(edges);
  for (const edge of edges) {
    if (anyEdge(tree, edge, (other) => other.index > edge.index + 1 && !(edge.index === 0 && other.index === edges.length - 1) && touches(edge, other))) return `${name} crosses or touches itself; put its corners in order around one area`;
  }
  return { points, edges, tree, signedAreaMm2 };
}

/** A valid single ring's signed area in mm². Preserves concavity and winding,
 * and rejects crossings, backtracking and collapsed boundaries. */
export function simpleRingSignedAreaMm2(points: readonly Vec2[]): number | null {
  const ring = checkedRing(points, "outline");
  return typeof ring === "string" ? null : ring.signedAreaMm2;
}

/** Used only after ring contact has been ruled out, so boundary points cannot be mistaken for inside. */
function inside(p: Vec2, ring: Ring): boolean {
  let within = false;
  for (const { a, b } of ring.edges) {
    if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (p.y - a.y) * (b.x - a.x) / (b.y - a.y)) within = !within;
  }
  return within;
}

function ringsTouch(a: Ring, b: Ring): boolean {
  return overlaps(a.tree, b.tree) && a.edges.some((edge) => anyEdge(b.tree, edge, (other) => touches(edge, other)));
}

/**
 * Why the holes cannot belong to this area, or null. Writers call this on the
 * geometry they will store; readers keep old records unchanged. Rings must be
 * simple, holes strictly inside, and holes mutually separate (no nested holes).
 * A box tree limits edge comparisons to nearby edges in this one placement;
 * there is no model scan. Hole-free placements keep their existing area check.
 */
export function areaHolesProblem(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[] = []): string | null {
  return holes.length === 0 ? null : areaRingsProblem(outline, holes);
}

/** For verifiers that also need to prove a simple outer ring on hole-free areas. */
export function areaRingsProblem(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[] = []): string | null {
  const outer = checkedRing(outline, "outline");
  if (typeof outer === "string") return outer;
  const checked: Ring[] = [];
  for (let i = 0; i < holes.length; i++) {
    const hole = checkedRing(holes[i]!, `hole ${i + 1}`);
    if (typeof hole === "string") return hole;
    if (ringsTouch(hole, outer) || !inside(hole.points[0]!, outer)) return `hole ${i + 1} must sit strictly inside the outline; move it away from the edge, or draw an edge cut in the outline`;
    for (let j = 0; j < checked.length; j++) {
      const other = checked[j]!;
      if (overlaps(hole.tree, other.tree) && (ringsTouch(hole, other) || inside(hole.points[0]!, other) || inside(other.points[0]!, hole))) return `holes ${j + 1} and ${i + 1} overlap, touch or sit inside one another; draw separate holes or merge them into one`;
    }
    checked.push(hole);
  }
  return null;
}

/** A circumscribed 64-gon. Every chord clears the requested bore even after mm rounding. */
export function roundBore(center: Vec2, diameterMm: number): Vec2[] {
  if (!Number.isFinite(diameterMm) || diameterMm <= 0) throw new Error("Diameter must be positive.");
  const sides = 64;
  const r = (diameterMm / 2 + 0.001) / Math.cos(Math.PI / sides);
  return Array.from({ length: sides }, (_, i) => {
    const angle = (2 * i + 1) * Math.PI / sides;
    return { x: center.x + r * Math.cos(angle), y: center.y + r * Math.sin(angle) };
  });
}
