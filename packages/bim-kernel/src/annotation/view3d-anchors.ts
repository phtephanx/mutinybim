import { vertex } from "../drawing/mesh-projection";
import { viewSolid3d, type ElementSolid } from "../drawing/solids";
import { drawingHull, outlineRim } from "../view-mapping/outline";
import { view3dDimensionProblem, type Anchor3d } from "./anchor3d";
import { cameraFrame, elementFloorMm, type CameraFrame, type Point3 } from "../view3d";
import type { DrawingItem } from "../documents";
import type { BimElement, ModelState, Vec2, ViewElement } from "../types";

/**
 * Annotation on a saved 3D view.
 *
 * A plan's drawing frame is plan x/y and a section's is its cut plane. A saved
 * 3D view's is its camera's picture plane: millimetres right of and above the
 * camera's target, seen along the camera (`cameraFrame`). Sheets print a 3D
 * view as a parallel projection from that camera, so a model point lands at
 * the same place in the frame at any viewport scale.
 *
 * A note's or tag's text is placed in that frame. What the text points at is
 * stored in the model, as an `Anchor3d`, and projected through the camera each
 * time the view is drawn. So a leader follows its element when the element
 * moves, and a dimension reads the true distance between two model points,
 * never the foreshortened length on paper.
 *
 * The view has to be locked (`ViewProps.locked`) to take annotation: text
 * placed in the picture would no longer sit beside what it describes after
 * the camera turned.
 */

export * from "./anchor3d";

/** The edges of an element's body box a dimension can run along. */
export const BODY_EDGES = ["length", "width", "height"] as const;
export type BodyEdge = (typeof BODY_EDGES)[number];

/**
 * A dimension is refused (and not printed) when its length on paper is under
 * this share of its true length: the line then runs so nearly at the viewer
 * that its ends cannot be told apart.
 */
export const MIN_MEASURABLE_RATIO = 0.15;

/** An element's body as a box that turns with it: `origin + x·ax + y·ay + z·az` for fractions x, y, z in 0..1. */
export interface BodyBox3d {
  readonly origin: Point3;
  readonly ax: Point3;
  readonly ay: Point3;
  readonly az: Point3;
}

/** Where a view's element solids come from (a draw already has them; otherwise they are built on demand). */
export type SolidSource = (el: BimElement) => ElementSolid | null;

const add3 = (a: Point3, b: Point3): Point3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub3 = (a: Point3, b: Point3): Point3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const scale3 = (a: Point3, k: number): Point3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot3 = (a: Point3, b: Point3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const len3 = (a: Point3): number => Math.hypot(a.x, a.y, a.z);

function alive(model: Pick<ModelState, "elements">, id: string): BimElement | null {
  const el = model.elements[id];
  return el && !("deleted" in el && el.deleted) ? el : null;
}

/** The plan direction an element's body runs in, radians: a part's rotation, a wall's or run's line, else east. */
function yawOf(el: BimElement): number {
  if ("rotationDeg" in el && typeof el.rotationDeg === "number") return (el.rotationDeg * Math.PI) / 180;
  if ("start" in el && "end" in el) {
    const dx = el.end.x - el.start.x;
    const dy = el.end.y - el.start.y;
    if (Math.hypot(dx, dy) > 1e-6) return Math.atan2(dy, dx);
  }
  return 0;
}

function solidPoints(solid: ElementSolid): Point3[] {
  const points: Point3[] = [];
  for (const piece of solid.pieces) points.push(...piece.r0, ...piece.r1);
  const mesh = solid.mesh;
  if (mesh) {
    const count = Math.floor(mesh.positions.length / 3);
    for (let i = 0; i < count; i++) points.push(vertex(mesh, i));
  }
  if (points.length === 0) for (const [a, b] of solid.centerline ?? []) points.push(a, b);
  return points;
}

/** The solid a 3D view draws for an element (`viewSolid3d`), standing on its own level. */
export function solidIn3d(model: ModelState, el: BimElement): ElementSolid | null {
  return viewSolid3d(model, el, elementFloorMm(model, el));
}

/**
 * The box around an element's body, turned to the element: along its length
 * (a part's own x, a wall's or run's line), across it, and up. Null when the
 * element is gone or has no body a 3D view draws.
 */
export function elementBodyBox(model: ModelState, elementId: string, solids: SolidSource = (el) => solidIn3d(model, el)): BodyBox3d | null {
  const el = alive(model, elementId);
  if (!el) return null;
  const solid = solids(el);
  if (!solid) return null;
  const points = solidPoints(solid);
  if (points.length === 0) return null;
  const yaw = yawOf(el);
  const ux: Point3 = { x: Math.cos(yaw), y: Math.sin(yaw), z: 0 };
  const uy: Point3 = { x: -Math.sin(yaw), y: Math.cos(yaw), z: 0 };
  const uz: Point3 = { x: 0, y: 0, z: 1 };
  const lo = { x: Infinity, y: Infinity, z: Infinity };
  const hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const q of points) {
    const x = dot3(q, ux);
    const y = dot3(q, uy);
    lo.x = Math.min(lo.x, x);
    lo.y = Math.min(lo.y, y);
    lo.z = Math.min(lo.z, q.z);
    hi.x = Math.max(hi.x, x);
    hi.y = Math.max(hi.y, y);
    hi.z = Math.max(hi.z, q.z);
  }
  const origin = add3(add3(scale3(ux, lo.x), scale3(uy, lo.y)), scale3(uz, lo.z));
  return { origin, ax: scale3(ux, hi.x - lo.x), ay: scale3(uy, hi.y - lo.y), az: scale3(uz, hi.z - lo.z) };
}

const inBox = (box: BodyBox3d, f: Point3): Point3 => add3(add3(add3(box.origin, scale3(box.ax, f.x)), scale3(box.ay, f.y)), scale3(box.az, f.z));

/** Where an anchor is in the model now (world mm); null when its element is gone or has no body. */
export function anchor3dWorld(model: ModelState, anchor: Anchor3d, solids?: SolidSource): Point3 | null {
  if (!anchor.elementId) return anchor.point;
  const box = elementBodyBox(model, anchor.elementId, solids);
  return box ? inBox(box, anchor.point) : null;
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** A world point as an anchor on an element (fractions of its body box); null when the element has no body. */
export function anchor3dOnElement(model: ModelState, elementId: string, world: Point3): Anchor3d | null {
  const box = elementBodyBox(model, elementId);
  if (!box) return null;
  const d = sub3(world, box.origin);
  const along = (axis: Point3) => {
    const l2 = dot3(axis, axis);
    return l2 < 1e-9 ? 0.5 : round6(dot3(d, axis) / l2);
  };
  return { elementId, point: { x: along(box.ax), y: along(box.ay), z: along(box.az) } };
}

/** The camera frame a saved 3D view's annotation lives in; null when the view has no saved camera. */
export function view3dFrame(view: ViewElement | null | undefined): CameraFrame | null {
  const camera = view?.viewType === "three_d" ? view.props?.camera3d : undefined;
  return camera ? cameraFrame(camera) : null;
}

/** A model point in a saved 3D view's picture frame (mm right of and above the camera's target). */
export function pointInView3d(view: ViewElement | null | undefined, world: Point3): Vec2 | null {
  const frame = view3dFrame(view);
  if (!frame) return null;
  const q = frame.project(world);
  return { x: q.u, y: q.v };
}

/** Where an anchor lands in the view's picture frame now; null when it has nothing to land on. */
export function anchor3dInView(model: ModelState, view: ViewElement | null | undefined, anchor: Anchor3d, solids?: SolidSource): Vec2 | null {
  const world = anchor3dWorld(model, anchor, solids);
  return world ? pointInView3d(view, world) : null;
}

/** The outline of an element's body as the view shows it (picture frame), for landing a leader on its edge. */
export function bodyOutlineInView(model: ModelState, view: ViewElement, elementId: string, solids: SolidSource = (el) => solidIn3d(model, el)): Vec2[] | null {
  const frame = view3dFrame(view);
  const el = alive(model, elementId);
  if (!frame || !el) return null;
  const solid = solids(el);
  if (!solid) return null;
  const hull = drawingHull(
    solidPoints(solid).map((q) => {
      const s = frame.project(q);
      return { x: s.u, y: s.v };
    }),
  );
  return hull.length >= 3 ? hull : null;
}

/**
 * Where a tag's leader meets its element in a 3D view: the point the tag
 * names (`anchor3d`, fractions of the body box), else the edge of the drawn
 * body facing the tag, else the body's centre.
 */
export function tagTargetInView3d(model: ModelState, view: ViewElement, elementId: string, anchor3d: Point3 | undefined, toward: Vec2 | undefined, solids?: SolidSource): Vec2 | null {
  if (anchor3d) return anchor3dInView(model, view, { elementId, point: anchor3d }, solids);
  const centre = anchor3dInView(model, view, { elementId, point: { x: 0.5, y: 0.5, z: 0.5 } }, solids);
  if (!centre || !toward) return centre;
  const outline = bodyOutlineInView(model, view, elementId, solids);
  return (outline ? outlineRim(outline, toward) : null) ?? centre;
}

// ── What the camera can see of a body ────────────────────────────────────────

/** An element's body box with the paper-independent box around its picture, for finding what is drawn over what. */
export interface BodyInView {
  readonly elementId: string;
  readonly box: BodyBox3d;
  readonly min: Vec2;
  readonly max: Vec2;
}

/** An element's body as a 3D view sees it; null when it has no body or the view has no camera. */
export function bodyInView(model: ModelState, view: ViewElement, elementId: string, solids?: SolidSource): BodyInView | null {
  const frame = view3dFrame(view);
  const box = frame ? elementBodyBox(model, elementId, solids) : null;
  if (!frame || !box) return null;
  let min = { x: Infinity, y: Infinity };
  let max = { x: -Infinity, y: -Infinity };
  for (const x of [0, 1]) for (const y of [0, 1]) for (const z of [0, 1]) {
    const q = frame.project(inBox(box, { x, y, z }));
    min = { x: Math.min(min.x, q.u), y: Math.min(min.y, q.v) };
    max = { x: Math.max(max.x, q.u), y: Math.max(max.y, q.v) };
  }
  return { elementId, box, min, max };
}

/**
 * Where the camera's line of sight through a picture point leaves a body box
 * toward the viewer, as a distance toward the viewer from the picture plane
 * (`CameraFrame.project().near`); null when the line misses the box. A body
 * with no thickness hides nothing.
 */
function sightHit(frame: CameraFrame, at: Vec2, box: BodyBox3d): number | null {
  const base = add3(add3(frame.origin, scale3(frame.right, at.x)), scale3(frame.upward, at.y));
  let lo = -Infinity;
  let hi = Infinity;
  for (const axis of [box.ax, box.ay, box.az]) {
    const l2 = dot3(axis, axis);
    if (l2 < 1e-9) return null;
    const o = dot3(sub3(base, box.origin), axis) / l2;
    const d = dot3(frame.toViewer, axis) / l2;
    if (Math.abs(d) < 1e-12) {
      if (o < 0 || o > 1) return null;
      continue;
    }
    const t0 = -o / d;
    const t1 = (1 - o) / d;
    lo = Math.max(lo, Math.min(t0, t1));
    hi = Math.min(hi, Math.max(t0, t1));
    if (lo > hi) return null;
  }
  return Number.isFinite(hi) ? hi : null;
}

/** Whether nothing in `others` is drawn in front of a body at a picture point (a point off the body counts as seen). */
export function bodySeenAt(view: ViewElement, body: BodyInView, at: Vec2, others: readonly BodyInView[]): boolean {
  const frame = view3dFrame(view);
  const own = frame ? sightHit(frame, at, body.box) : null;
  if (!frame || own === null) return true;
  for (const o of others) {
    if (o.elementId === body.elementId || at.x < o.min.x || at.x > o.max.x || at.y < o.min.y || at.y > o.max.y) continue;
    const hit = sightHit(frame, at, o.box);
    if (hit !== null && hit > own + 1) return false;
  }
  return true;
}

/** Vary t along the edge, with the two transverse coordinates in x/y/z order. */
const BODY_AXES = {
  length: { axis: "ax", point: (t: number, y: number, z: number): Point3 => ({ x: t, y, z }) },
  width: { axis: "ay", point: (t: number, x: number, z: number): Point3 => ({ x, y: t, z }) },
  height: { axis: "az", point: (t: number, x: number, y: number): Point3 => ({ x, y, z: t }) },
} as const;

const FACE_SAMPLES = [0.5, 0.25, 0.75] as const;

/**
 * Points on a body the camera sees, for landing a leader on a part that
 * stands behind or in front of others: on each face turned to the camera, its
 * middle and a grid around it, left out where something in `others` is drawn
 * over them. Each is a place on the body (fractions of its box) and where
 * that is in the picture. Empty when the body is wholly hidden.
 */
export function seenBodyPoints(view: ViewElement, body: BodyInView, others: readonly BodyInView[]): { readonly point: Point3; readonly at: Vec2 }[] {
  const frame = view3dFrame(view);
  if (!frame) return [];
  const out: { point: Point3; at: Vec2 }[] = [];
  for (const edge of BODY_EDGES) {
    const { axis, point: onFace } = BODY_AXES[edge];
    const vector = body.box[axis];
    const toward = dot3(vector, frame.toViewer);
    if (Math.abs(toward) < 1e-6 * (len3(vector) || 1)) continue;
    for (const a of FACE_SAMPLES) {
      for (const b of FACE_SAMPLES) {
        const point = onFace(toward > 0 ? 1 : 0, a, b);
        const q = frame.project(inBox(body.box, point));
        const at = { x: q.u, y: q.v };
        if (bodySeenAt(view, body, at, others)) out.push({ point, at });
      }
    }
  }
  return out;
}

/**
 * One edge of an element's body box to dimension along, as two anchors on the
 * element. Of the four parallel edges it takes the one on the outline of the
 * drawn body: the lowest in the picture for the length and width, the
 * leftmost for the height. `away` is the side of that edge facing away from
 * the body, in the picture frame.
 */
export function bodyEdgeAnchors(model: ModelState, view: ViewElement, elementId: string, edge: BodyEdge): { readonly from: Anchor3d; readonly to: Anchor3d; readonly away: Vec2 } | null {
  const frame = view3dFrame(view);
  const box = elementBodyBox(model, elementId);
  if (!frame || !box) return null;
  const { point } = BODY_AXES[edge];
  const centre = pointInView3d(view, inBox(box, { x: 0.5, y: 0.5, z: 0.5 }));
  if (!centre) return null;
  let best: { from: Anchor3d; to: Anchor3d; mid: Vec2; score: number } | null = null;
  for (const p of [0, 1]) {
    for (const q of [0, 1]) {
      const from = point(0, p, q);
      const to = point(1, p, q);
      const a = pointInView3d(view, inBox(box, from));
      const b = pointInView3d(view, inBox(box, to));
      if (!a || !b) continue;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const score = edge === "height" ? mid.x : mid.y;
      if (!best || score < best.score - 1e-6) best = { from: { elementId, point: from }, to: { elementId, point: to }, mid, score };
    }
  }
  if (!best) return null;
  return { from: best.from, to: best.to, away: { x: best.mid.x - centre.x, y: best.mid.y - centre.y } };
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * A dimension along one edge of an element's body, ready to store on a locked
 * 3D view: its two points in the picture, its two model anchors, and its
 * offset signed so the dimension line sits on the side of the edge facing
 * away from the body. `offsetMm` is the paper distance (its sign is ignored).
 * Null when the element has no body the view draws.
 */
export function bodyEdgeDimension(
  model: ModelState,
  view: ViewElement,
  elementId: string,
  edge: BodyEdge,
  offsetMm = 8,
): { readonly points: [Vec2, Vec2]; readonly anchors3d: [Anchor3d, Anchor3d]; readonly offsetMm: number } | null {
  const found = bodyEdgeAnchors(model, view, elementId, edge);
  const a = found ? anchor3dInView(model, view, found.from) : null;
  const b = found ? anchor3dInView(model, view, found.to) : null;
  if (!found || !a || !b) return null;
  // Paper y runs down and the picture's y runs up, so the side is the opposite of the cross product's sign.
  const side = (b.x - a.x) * found.away.y - (b.y - a.y) * found.away.x >= 0 ? -1 : 1;
  return { points: [{ x: round3(a.x), y: round3(a.y) }, { x: round3(b.x), y: round3(b.y) }], anchors3d: [found.from, found.to], offsetMm: side * Math.abs(offsetMm) };
}

/** What a dimension on a 3D view measures, resolved against the model as it is now. */
export interface Dimension3d {
  /** The dimension line's ends in the picture frame. */
  readonly points: [Vec2, Vec2];
  /** With a model axis: from the second model point to the dimension's end, when they differ. */
  readonly witness?: [Vec2, Vec2];
  /** True length in the model, mm. */
  readonly valueMm: number;
  /** Length on paper over true length, 0..1 (1: seen square on). */
  readonly ratio: number;
}

/** The two model anchors a 3D dimension stores, or null when the item is not one. */
export function dimensionAnchors3d(item: Pick<DrawingItem, "dim">): readonly [Anchor3d, Anchor3d] | null {
  const [a, b] = item.dim?.anchors3d ?? [];
  return a && b ? [a, b] : null;
}

/**
 * A 3D dimension resolved: the true distance between its two model points,
 * or with `axis3d` the distance between them along that model axis. Null when
 * an anchor's element is gone, the points coincide, or the view has no camera.
 */
export function dimension3d(model: ModelState, view: ViewElement | null | undefined, item: Pick<DrawingItem, "dim">, solids?: SolidSource): Dimension3d | null {
  const anchors = dimensionAnchors3d(item);
  const frame = view3dFrame(view);
  if (!anchors || !frame) return null;
  const a = anchor3dWorld(model, anchors[0], solids);
  const b = anchor3dWorld(model, anchors[1], solids);
  if (!a || !b) return null;
  const axis = item.dim?.axis3d;
  const end = axis ? { ...a, [axis]: b[axis] } : b;
  const valueMm = len3(sub3(end, a));
  if (valueMm < 1e-6) return null;
  const flat = (q: Point3): Vec2 => {
    const s = frame.project(q);
    return { x: s.u, y: s.v };
  };
  const pa = flat(a);
  const pe = flat(end);
  const ratio = Math.hypot(pe.x - pa.x, pe.y - pa.y) / valueMm;
  const off = len3(sub3(b, end)) > 1e-3;
  return { points: [pa, pe], ...(off ? { witness: [flat(b), pe] as [Vec2, Vec2] } : {}), valueMm, ratio };
}

// ── What a view can take, and what has gone stale ────────────────────────────

/**
 * A note as a 3D view draws it now: each leader tied to a model point aims at
 * where that point is in the picture (its stored `to` is only where it last drew).
 */
export function noteIn3dView(model: ModelState, view: ViewElement, item: DrawingItem, solids?: SolidSource): DrawingItem {
  const note = item.note;
  if (!note || (!note.leader?.anchor && !note.leaders?.some((l) => l.anchor))) return item;
  const aim = <L extends NonNullable<typeof note.leader>>(l: L): L => {
    const at = l.anchor ? anchor3dInView(model, view, l.anchor, solids) : null;
    return at ? { ...l, to: at } : l;
  };
  return { ...item, note: { ...note, ...(note.leader ? { leader: aim(note.leader) } : {}), ...(note.leaders ? { leaders: note.leaders.map(aim) } : {}) } };
}

/** The elements a 3D view's annotation is tied to. */
export function annotation3dElementIds(item: Pick<DrawingItem, "tag" | "dim" | "note">): string[] {
  const ids = new Set<string>();
  if (item.tag) ids.add(item.tag.elementId);
  for (const a of item.dim?.anchors3d ?? []) if (a.elementId) ids.add(a.elementId);
  for (const l of [...(item.note?.leader ? [item.note.leader] : []), ...(item.note?.leaders ?? [])]) if (l.anchor?.elementId) ids.add(l.anchor.elementId);
  return [...ids];
}

export type Annotation3dState =
  | { readonly state: "ok" }
  /** An element it is tied to was deleted. */
  | { readonly state: "orphaned"; readonly elementIds: readonly string[] }
  /** An element it is tied to is not drawn in the view (hidden, filtered out, or outside the crop box). */
  | { readonly state: "hidden"; readonly elementIds: readonly string[] }
  /** A dimension that no longer reads true: the view turned perspective, or the dimension runs at the viewer. */
  | { readonly state: "unmeasurable" };

/**
 * Whether a 3D view's annotation still has what it points at. `shows` says
 * whether the view draws an element. Anything but "ok" is left off the print
 * and reported by the `annotation-lost-anchor` check.
 */
export function annotation3dState(model: ModelState, view: ViewElement, item: Pick<DrawingItem, "tag" | "dim" | "note">, shows: (el: BimElement) => boolean, solids?: SolidSource): Annotation3dState {
  const ids = annotation3dElementIds(item);
  const gone = ids.filter((id) => !alive(model, id));
  if (gone.length > 0) return { state: "orphaned", elementIds: gone };
  const unseen = ids.filter((id) => {
    const el = alive(model, id);
    return !el || !shows(el);
  });
  if (unseen.length > 0) return { state: "hidden", elementIds: unseen };
  if (item.dim?.anchors3d) {
    if (view3dDimensionProblem(view)) return { state: "unmeasurable" };
    const d = dimension3d(model, view, item, solids);
    if (!d || d.ratio < MIN_MEASURABLE_RATIO) return { state: "unmeasurable" };
  }
  return { state: "ok" };
}
