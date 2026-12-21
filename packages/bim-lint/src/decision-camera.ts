import { cameraPathSchema, type CameraKeyframe, type CameraPath } from "@permitzip/bim-kernel";
import { aabbOfPoints, aabbOverlap, growAabb, p3, unionAabb, type Aabb, type P3 } from "./geometry/convex";

const RADIUS_MM = 250;
const RAD = Math.PI / 180;
const mid = (a: P3, b: P3) => p3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
const control = (a: P3, b: P3, c: P3) =>
  p3(b.x + (c.x - a.x) / 6, b.y + (c.y - a.y) / 6, b.z + (c.z - a.z) / 6);

/**
 * The kernel's uniform Catmull-Rom span B..C has equivalent cubic Bezier
 * controls B, B+(C-A)/6, C-(D-B)/6, C. Easing changes speed, not the locus.
 * Split ambiguous convex hulls at 1/2. A 250 mm inflated box contains the
 * spherical keep-out region. Unresolved intervals are conservatively refused.
 */
function clears(a: P3, b: P3, c: P3, d: P3, solids: readonly Aabb[], depth = 0): boolean {
  const swept = growAabb(aabbOfPoints([a, b, c, d]), RADIUS_MM + 1e-6);
  const near = solids.filter(s => aabbOverlap(s, swept));
  if (!near.length) return true;
  if (depth === 16) return false;
  const ab = mid(a, b), bc = mid(b, c), cd = mid(c, d);
  const left = mid(ab, bc), right = mid(bc, cd), half = mid(left, right);
  return clears(a, ab, left, half, near, depth + 1) && clears(half, right, cd, d, near, depth + 1);
}

type NearbySolids = readonly Aabb[] | ((box: Aabb) => readonly Aabb[]);

function safe(path: CameraPath, solids: NearbySolids): boolean {
  const rows = path.keyframes, n = rows.length;
  const eye = (i: number) => rows[path.loop ? (i + n) % n : Math.min(n - 1, Math.max(0, i))]!.eyeMm;
  for (let i = 0; i < n - 1; i++) {
    const a = eye(i - 1), b = eye(i), c = eye(i + 1), d = eye(i + 2);
    // A repeated knot sets the neighboring tangents but has no playback interval
    // of its own. Keep checking real holds, whose spline can leave the endpoints.
    if (rows[i]!.timeSec === rows[i + 1]!.timeSec && b.x === c.x && b.y === c.y && b.z === c.z) continue;
    const u = control(a, b, c), v = control(d, c, b);
    // The Bezier control hull includes spline overshoot outside the chord.
    const near = typeof solids === "function" ? solids(growAabb(aabbOfPoints([b, u, v, c]), RADIUS_MM + 1e-6)) : solids;
    if (!clears(b, u, v, c, near)) return false;
  }
  return true;
}

function validateBoxes(boxes: readonly Aabb[]) {
  for (const { min, max } of boxes) {
    for (const key of ["x", "y", "z"] as const) {
      if (!Number.isFinite(min[key]) || !Number.isFinite(max[key]) || min[key] > max[key]) {
        throw new Error("Invalid bounds for decision camera.");
      }
    }
  }
}

export function assertDecisionCameraClear(path: CameraPath, solids: readonly Aabb[]): void {
  validateBoxes(solids);
  if (!safe(cameraPathSchema.parse(path), solids)) throw new Error("Decision camera enters a solid or its 250 mm margin.");
}

/** Plan one local cut. Test the complete standard path for every candidate, including the exit to plan. */
export function decisionCameraPath(input: {
  readonly id: string;
  readonly focusMm: P3;
  readonly subject: Aabb;
  readonly obstacle: Aabb;
  readonly solids: NearbySolids;
}): CameraPath {
  const { focusMm: focus, subject, obstacle } = input;
  const source = input.solids;
  const fixed = [subject, obstacle, ...(typeof source === "function" ? [] : source)];
  validateBoxes(fixed);
  const solids: NearbySolids = typeof source === "function" ? (box) => {
    const near = source(box);
    validateBoxes(near);
    return [...fixed, ...near];
  } : fixed;
  const box = unionAabb(subject, obstacle), centre = mid(box.min, box.max);
  const span = Math.max(2500, box.max.x - box.min.x, box.max.y - box.min.y);
  // A slight offset keeps the view direction independent of the viewer's Z-up vector.
  const plan = p3(centre.x, centre.y - 1, box.max.z + 1.38 * span);
  const azimuth = box.max.y - box.min.y >= box.max.x - box.min.x ? -30 : -120;
  for (const height of [0.26, 0.7, 1.45]) {
    for (const offset of [0, 180, 90, -90, 45, -45, 135, -135]) {
      const angle = (azimuth + offset) * RAD;
      const around = (degrees: number, radius: number, rise: number) =>
        p3(focus.x + radius * Math.cos(angle + degrees * RAD), focus.y + radius * Math.sin(angle + degrees * RAD), focus.z + rise);
      const distance = Math.min(7200, Math.max(3200, span * 0.65));
      const lock = around(0, distance, distance * height);
      const rows: CameraKeyframe[] = [];
      function shot(timeSec: number, eyeMm: P3, targetMm: P3, fovDeg: number, label: string) {
        rows.push({ timeSec, eyeMm, targetMm, fovDeg, easing: "smoothstep", label });
      }
      const wide = Math.max(1.55 * span, distance * 1.45);
      shot(0, around(-15, wide, wide * (height + 0.25)), centre, 48, "Approach");
      // Repeated knots on both sides zero the Catmull-Rom tangents throughout the hold.
      for (const time of [2, 2, 2.45, 2.45]) shot(time, lock, focus, 34, "Reconstructed focus");
      for (let i = 1; i <= 6; i++) {
        shot(2.45 + i / 4, around(i * 3, distance, distance * height), focus, 34 - 4 * i / 6, "Inspect");
      }
      shot(3.95, around(18, distance, distance * height), focus, 30, "Inspect");
      shot(5.6, plan, centre, 45, "Plan view");
      const path = cameraPathSchema.parse({ id: input.id, name: "Inspect decision", fps: 30, loop: false, keyframes: rows });
      if (safe(path, solids)) return path;
    }
  }
  throw new Error("No inspection path clears the model by 250 mm.");
}
