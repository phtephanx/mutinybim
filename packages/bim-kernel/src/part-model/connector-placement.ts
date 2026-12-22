import type { RevolveOp } from "@permitzip/bim-geometry";
import { localBounds, resolveConnectors, resolveDim, resolveGeometry, type PartTypeDefinition } from "../parts";
import { partGeometryReady, partMesh } from "./engine";
import { allPlanes, boundsOf, inFrame, resolvePartModel, type ResolvedPartModel } from "./resolve";
import { isSolidProgramModel } from "./schema-3";
import { definitionTypes } from "./types-table";

/**
 * Where a connector can't take a run, as warnings (a part that breaks them
 * still saves): below the part's base, off its body, inside one of its solid
 * pieces, or on its outline facing into it (a run would go through the body).
 *
 * Cylinders use their circular cross section. Other solid pieces use
 * bounding boxes. Cuts are not subtracted. So an opening at the
 * bottom of a hollow curb, or at the cabinet's bottom face looking down into
 * the curb, passes; a connector strictly inside a piece's box (even inside a
 * hollow piece's open middle) is flagged.
 */

const MM_PER_IN = 25.4;
const SLACK_MM = 1;
const inch = (mm: number) => Math.round((mm / MM_PER_IN) * 100) / 100;

export interface PlacementBox {
  readonly min: readonly number[];
  readonly max: readonly number[];
  /** A right cylinder inscribed in this box, along the specified axis. */
  readonly cylinderAxis?: "x" | "y" | "z";
}

export interface PlacedConnectorFrame {
  readonly label: string;
  readonly position: readonly number[];
  readonly direction: readonly number[];
}

/** Positive distances point inside. Measure from the round wall and both caps. */
function cylinderDistances(p: readonly number[], b: PlacementBox, axis: "x" | "y" | "z") {
  const k = { x: 0, y: 1, z: 2 }[axis];
  const i = (k + 1) % 3;
  const j = (k + 2) % 3;
  const offset = (a: number) => (p[a] ?? 0) - ((b.max[a] ?? 0) + (b.min[a] ?? 0)) / 2;
  const radius = ((b.max[i] ?? 0) - (b.min[i] ?? 0)) / 2;
  const u = offset(i);
  const v = offset(j);
  const wall = radius - Math.hypot(u, v);
  const cap = ((b.max[k] ?? 0) - (b.min[k] ?? 0)) / 2 - Math.abs(offset(k));
  return { wall, cap, i, j, k, u, v };
}

/** How deep a point lies inside a solid piece, or null when it isn't strictly inside. */
function depthInside(p: readonly number[], b: PlacementBox): number | null {
  if (b.cylinderAxis) {
    const { wall, cap } = cylinderDistances(p, b, b.cylinderAxis);
    return Math.min(wall, cap) > SLACK_MM ? Math.min(wall, cap) : null;
  }
  let depth = Infinity;
  for (let i = 0; i < 3; i++) {
    const v = p[i] ?? 0;
    const d = Math.min(v - (b.min[i] ?? 0), (b.max[i] ?? 0) - v);
    if (d <= SLACK_MM) return null;
    depth = Math.min(depth, d);
  }
  return depth;
}

/**
 * Warnings for one size. `box` is the part's overall box; `pieces` its solid
 * pieces (leave out to check against the overall box only).
 */
export function connectorPlacementWarnings(size: string, box: PlacementBox, connectors: readonly PlacedConnectorFrame[], pieces: readonly PlacementBox[] = []): string[] {
  const out: string[] = [];
  if (![...box.min, ...box.max].every(Number.isFinite)) return out;
  for (const c of connectors) {
    const [x = 0, y = 0, z = 0] = c.position;
    const baseZ = box.min[2] ?? 0;
    if (z < baseZ - SLACK_MM) {
      out.push(`${size}: ${c.label} is ${inch(baseZ - z)} in below the part's base; connectors sit on the part.`);
      continue;
    }
    const within = [x, y, z].every((v, i) => v >= (box.min[i] ?? 0) - SLACK_MM && v <= (box.max[i] ?? 0) + SLACK_MM);
    if (!within) {
      const off = Math.hypot(...[x, y, z].map((v, i) => Math.max((box.min[i] ?? 0) - v, 0, v - (box.max[i] ?? 0))));
      out.push(`${size}: ${c.label} is ${inch(off)} in off the part's body; connectors sit on a face of the part.`);
      continue;
    }
    const buried = pieces.map((piece) => depthInside(c.position, piece)).filter((d): d is number => d !== null);
    if (buried.length > 0) {
      out.push(`${size}: ${c.label} is inside the part's body (${inch(Math.max(...buried))} in from the nearest face), so a run would start inside it; put it on a face, pointing out.`);
      continue;
    }
    // For a single cylinder the corners of its box are empty. The wall
    // normal rotates with the point, including at non-cardinal angles.
    const only = pieces.length === 1 ? pieces[0] : undefined;
    if (only?.cylinderAxis) {
      const { wall, cap, i, j, k, u, v } = cylinderDistances(c.position, only, only.cylinderAxis);
      if (wall < -SLACK_MM) {
        out.push(`${size}: ${c.label} is ${inch(-wall)} in off the part's body; connectors sit on a face of the part.`);
        continue;
      }
      const towardWall = u * (c.direction[i] ?? 0) + v * (c.direction[j] ?? 0);
      const towardCap = ((c.position[k] ?? 0) - ((only.min[k] ?? 0) + (only.max[k] ?? 0)) / 2) * (c.direction[k] ?? 0);
      if ((wall > SLACK_MM || towardWall < 0) && (cap > SLACK_MM || towardCap < 0)) {
        out.push(`${size}: ${c.label} faces into the part. Turn it outward to keep the run clear of the body.`);
      }
      continue;
    }
    // How far the connector looks into the part along its own direction, against the part's depth that way.
    let reach = Infinity;
    let depth = 0;
    [x, y, z].forEach((v, i) => {
      const d = c.direction[i] ?? 0;
      const lo = box.min[i] ?? 0;
      const hi = box.max[i] ?? 0;
      if (Math.abs(d) < 1e-6) return;
      reach = Math.min(reach, d > 0 ? (hi - v) / d : (lo - v) / d);
      depth += Math.abs(d) * (hi - lo);
    });
    if (reach > depth / 2) out.push(`${size}: ${c.label} faces into the part (${inch(reach)} in of body ahead of it), so a run would go through it; put it on a face, pointing out.`);
  }
  return out;
}

// A taper, recess or bend can have an outward-facing surface well inside
// its bounding box. Verify a reported collision against the solved solid
// before asking the user to move a connector off that surface.
function onExteriorFace(mesh: ReturnType<typeof partMesh>, c: PlacedConnectorFrame): boolean {
  const { positions: v, indices } = mesh;
  const [x = 0, y = 0, z = 0] = c.position;
  const [dx = 0, dy = 0, dz = 0] = c.direction;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, k = indices[t + 2]! * 3;
    const ux = v[b]! - v[a]!, uy = v[b + 1]! - v[a + 1]!, uz = v[b + 2]! - v[a + 2]!;
    const vx = v[k]! - v[a]!, vy = v[k + 1]! - v[a + 1]!, vz = v[k + 2]! - v[a + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const area2 = nx * nx + ny * ny + nz * nz;
    const facing = nx * dx + ny * dy + nz * dz;
    if (area2 === 0 || facing <= 0 || facing * facing < 1e-8 * area2) continue;
    const px = x - v[a]!, py = y - v[a + 1]!, pz = z - v[a + 2]!;
    const distance = nx * px + ny * py + nz * pz;
    if (distance * distance > SLACK_MM * SLACK_MM * area2) continue;
    // Barycentric coordinates of the perpendicular projection onto the face.
    const pu = px * ux + py * uy + pz * uz, pv = px * vx + py * vy + pz * vz;
    const uv = ux * vx + uy * vy + uz * vz;
    const s = (pu * (vx * vx + vy * vy + vz * vz) - pv * uv) / area2;
    const r = (pv * (ux * ux + uy * uy + uz * uz) - pu * uv) / area2;
    if (s >= -1e-6 && r >= -1e-6 && s + r <= 1.000001) return true;
  }
  return false;
}

// A complete turn sweeps each radial end edge into a flat cap. At its
// centre the sketch gives a more stable normal than the triangles meeting
// there. Elsewhere return undefined and defer to the mesh.
function turnedCapFacing(op: RevolveOp, c: PlacedConnectorFrame): boolean | undefined {
  const loop = op.loops[0];
  if (!loop || op.loops.length !== 1 || op.endDeg - op.startDeg !== 360) return;
  const [u, v] = op.axisPoint, [du, dv] = op.axisDirection;
  const { uAxis, vAxis } = op.frame;
  const facing = c.direction.reduce((sum, x, i) => sum + x * (du * (uAxis[i] ?? 0) + dv * (vAxis[i] ?? 0)), 0);
  const tol = 1e-6;
  // BIMScript stores sketch coordinates to a micron. Allow that rounding
  // only on the edge's axial projection, never on the hole or centre.
  const grid = 0.001;
  const rounded = loop.every(point => point.every(x => Math.abs(x - Math.round(x / grid) * grid) <= tol));
  const edgeTolMm = tol + (rounded ? grid * (Math.abs(du) + Math.abs(dv)) : 0);
  const profile = loop.map(([a, b]) => ({
    along: (a - u) * du + (b - v) * dv,
    radius: (b - v) * du - (a - u) * dv,
  }));
  if (profile.some(p => p.radius < -tol) && profile.some(p => p.radius > tol)) return;
  const lo = profile.reduce((min, p) => Math.min(min, p.along), Infinity);
  const hi = profile.reduce((max, p) => Math.max(max, p.along), -Infinity);
  if (hi - lo <= 2 * edgeTolMm) return;
  for (const [i, { along, radius }] of profile.entries()) {
    const point = loop[i];
    if (!point || Math.abs(radius) > tol) continue;
    const normal = hi - along <= edgeTolMm ? 1 : along - lo <= edgeTolMm ? -1 : 0;
    if (!normal) continue;
    const neighbours = [profile[(i + 1) % loop.length], profile[(i + loop.length - 1) % loop.length]];
    const edge = neighbours.find(p => p && Math.abs(p.along - along) <= edgeTolMm && Math.abs(p.radius) > tol);
    if (!edge) continue;
    const centre = inFrame(op.frame, ...point, 0);
    if (Math.hypot(...centre.map((x, k) => x - (c.position[k] ?? NaN))) < tol) {
      // Even allowing for a rounded edge, tangency cannot prove outward travel.
      return normal * facing >= 1e-4 + Math.abs((edge.along - along) / edge.radius);
    }
  }
  return undefined;
}

function exposedCapFacing(solid: ResolvedPartModel, c: PlacedConnectorFrame): boolean | undefined {
  if (solid.issues.length || solid.bodies || solid.program.steps.some(s => s.operation !== "join")) return;
  // Another join at the same point could cover the cap.
  const touching = solid.featureBounds.filter(b =>
    c.position.every((x, i) => x >= (b.min[i] ?? NaN) - SLACK_MM && x <= (b.max[i] ?? NaN) + SLACK_MM));
  if (touching.length !== 1) return;
  const step = solid.program.steps.find(s => s.id === touching[0]?.id);
  return step?.op.kind === "revolve" && !step.transform ? turnedCapFacing(step.op, c) : undefined;
}

/** Connector placement warnings for every size of a part definition, checked against each size's solid pieces. */
export function partConnectorWarnings(def: PartTypeDefinition): string[] {
  return definitionTypes(def).flatMap(({ definition }) => {
    if (!definition.connectors.length) return [];
    const model = definition.model;
    // Reuse one solve for the conservative boxes and the cap profiles. Recover
    // the axis only when the sketch unambiguously describes a single disk.
    let axis: PlacementBox["cylinderAxis"];
    if (model && !isSolidProgramModel(model) && model.features.length === 1) {
      const feature = model.features[0];
      if (feature?.kind === "extrude") {
        const sketch = model.sketches.find(s => s.id === feature.sketch);
        if (sketch?.entities.length === 1 && sketch.entities[0]?.kind === "circle") {
          axis = allPlanes(model).find(p => p.id === sketch.plane)?.axis;
        }
      }
    }
    const resolved = model && resolvePartModel(model, d => resolveDim(definition, {}, d));
    const prims = resolved ? [] : resolveGeometry(definition);
    const pieces = resolved
      ? resolved.featureBounds.map(b => ({ ...b, cylinderAxis: axis }))
      : prims.map(p => ({ ...localBounds([p]), cylinderAxis: p.kind === "cylinder" ? p.axis : axis }));
    const box = resolved?.featureBounds.length
      ? boundsOf(resolved.featureBounds.flatMap(b => [b.min, b.max]))
      : localBounds(prims);
    const turned = resolved?.program.steps.some(s => s.op.kind === "revolve");
    let mesh: ReturnType<typeof partMesh> | null | undefined;
    return resolveConnectors(definition).flatMap(c => {
      const warnings = connectorPlacementWarnings(definition.typeName, box, [c], pieces);
      if (!warnings.length || !resolved || resolved.unloaded?.length) return warnings;
      const outward = turned ? exposedCapFacing(resolved, c) : undefined;
      if (outward !== undefined) return outward ? [] : warnings;
      if (!partGeometryReady()) return warnings;
      if (mesh === undefined) {
        try {
          mesh = partMesh(definition);
        } catch {
          // Missing imported geometry or a draft that cannot build. Keep the conservative check.
          mesh = null;
        }
      }
      return mesh && onExteriorFace(mesh, c) ? [] : warnings;
    });
  });
}
