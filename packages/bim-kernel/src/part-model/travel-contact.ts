import { isLiveElement } from "../store";
import { withModelStatePacks } from "../packs/scope";
import { mountPoint } from "../part-mount";
import { placedIntakePrimitives } from "../part-placed";
import { paramValue, partSweep, partToWorld, type Vec3 } from "../parts";
import { partBaseMm } from "../spatial";
import type { ModelState, PartInstance } from "../types";
import type { PartSweep } from "./clearance";
import { boundsOf, inFrame } from "./resolve-common";
import { apply, boxCorners } from "./resolve-2";
import { firstRigidContact, type RigidContactMotion, type RigidContactResult } from "./rigid-contact";
import { isPartModel3 } from "./schema-3";
import { enclosurePad, overlaps, travelCopies, type TravelQuery } from "./travel-instances";
import { collectTravelObstacles } from "./travel-obstacles";
import { nonpartTravelObstacles } from "./nonpart-travel-obstacles";

export type PartTravelContact =
  | { readonly kind: "clear" }
  | { readonly kind: "contact-bracket"; readonly clearValue: number; readonly contactValue: number; readonly obstacleId: string }
  | { readonly kind: "not-checked"; readonly reason: string };

/** Check from the saved driver to the requested value against the current native solids. */
export function partTravelContact(model: ModelState, part: PartInstance, sweep: PartSweep, target: number): PartTravelContact {
  const unknown = (reason: string) => ({ kind: "not-checked", reason } as const);
  const type = model.elements[part.typeId];
  if (!isLiveElement(type) || type.kind !== "part_type" || !isLiveElement(part) || part.planned !== undefined || model.elements[part.id] !== part) return unknown("The placed part is unavailable or has changed.");
  const def = type.definition;
  const mechanism = def.model;
  if (!mechanism || !isPartModel3(mechanism) || mechanism.joints.length !== 1 || mechanism.bodies.length !== 1 ||
    mechanism.closures.length || mechanism.joints[0]?.parent !== "ground") return unknown("Travel requires one rigid body on one fixed axis.");
  const driver = mechanism.joints[0]!;
  if (driver.kind === "fixed" || !driver.value || typeof driver.value !== "object" ||
      !("param" in driver.value) || driver.value.param !== sweep.param || driver.value.add ||
      !Number.isFinite(driver.value.scale ?? 1) || !def.instanceParams.some(p => p.name === sweep.param && !p.formula)) {
    return unknown("The joint must read the instance travel driver directly, optionally with a scale.");
  }
  if (mechanism.features.length !== 1 || mechanism.features.some(f => "visibility" in f && f.visibility)) {
    return unknown("The moving body must have one solid at every detail level.");
  }
  try {
    const from = paramValue(def, part.values, sweep.param);
    if (typeof from !== "number" || !Number.isFinite(from) || !Number.isFinite(target) ||
      Math.min(from, target) < Math.min(sweep.from, sweep.to) || Math.max(from, target) > Math.max(sweep.from, sweep.to)) return unknown("The requested move exceeds its declared travel.");
    if (part.curbMm || placedIntakePrimitives(type, part).length) return unknown("Attached solids are outside this travel check.");
    const path = partSweep(def, part.values, { ...sweep, from, to: target, steps: 8 });
    if ("refusedAt" in path) return unknown(path.why);
    if (path.uncertified) return unknown(path.uncertified);
    const start = path.states[0]!;
    const joint = start.joints[0];
    const end = path.states.at(-1)!.joints[0];
    const bodies = start.bodies.filter(body => body.program.steps.length);
    const body = bodies[0];
    const step = body?.program.steps[0];
    if (!joint?.axis || joint.value == null || end?.value == null || (joint.kind !== "revolute" && joint.kind !== "prismatic") ||
      bodies.length !== 1 || body?.id !== joint.child || body.program.steps.length !== 1 ||
      step?.operation !== "join" || step.transform || step.op.kind !== "extrude" ||
      step.op.loops.length !== 1 || step.op.loops[0]?.length !== 4) return unknown("The moving solid must be a single rectangular extrusion.");
    const { frame, loops, start: bottom, end: top } = step.op;
    const prism = [bottom, top].flatMap(h => loops[0]!.map(([u, v]) => apply(body.transform, inFrame(frame, u, v, h))));
    const base = partBaseMm(model, part);
    const world = (p: Vec3): Vec3 => {
      const [x, y, z] = mountPoint(part.mount, p);
      const xy = partToWorld(part, { x, y });
      return [xy.x, xy.y, z + base];
    };
    const axis = mountPoint(part.mount, joint.axis.along);
    const radians = part.rotationDeg * Math.PI / 180;
    const c = Math.cos(radians), s = Math.sin(radians);
    const direction: Vec3 = [axis[0] * c - axis[1] * s, axis[0] * s + axis[1] * c, axis[2]];
    const delta = end.value - joint.value;
    const motion: RigidContactMotion = joint.kind === "revolute"
      ? { kind: "hinge", origin: world(joint.axis.at), axis: direction, angleDeg: delta }
      : { kind: "slide", delta: [direction[0] * delta, direction[1] * delta, direction[2] * delta] };
    const result = checkInstances(model, part, prism.map(world), motion, boxCorners(path.bounds).map(world));
    if (result.kind !== "contact-bracket") return result;
    return { kind: result.kind, clearValue: from + (target - from) * result.clearT, contactValue: from + (target - from) * result.contactT, obstacleId: result.obstacleId };
  } catch (error) {
    return unknown(error instanceof Error ? error.message : "Native geometry could not be checked.");
  }
}

interface MovingInstance extends TravelQuery {
  readonly id: string;
  readonly vertices: readonly Vec3[];
  readonly motion: RigidContactMotion;
}

/** Saving an instance parameter on the original moves every repetition. Check
 * the static inventory once, and each overlapping pair of movers once. */
function checkInstances(model: ModelState, part: PartInstance, vertices: Vec3[], motion: RigidContactMotion, corners: Vec3[]): RigidContactResult {
  const paths: MovingInstance[] = [{ id: part.id, vertices, motion, reach: boundsOf(corners), obstacles: [] }];
  for (const copy of travelCopies(model, part)) {
    const next: MovingInstance = {
      id: copy.id, vertices: vertices.map(copy.point), motion: copy.motion(motion),
      reach: boundsOf(corners.map(copy.point)), obstacles: [],
    };
    const pad = enclosurePad(next.reach);
    for (const path of paths) {
      if (overlaps(path.reach, next.reach, pad)) path.obstacles.push(next);
    }
    paths.push(next);
  }
  collectTravelObstacles(model, part, paths);
  withModelStatePacks(model, () => nonpartTravelObstacles(model, paths));
  let first: RigidContactResult = { kind: "clear" };
  let safe = 1;
  for (const path of paths) {
    const result = firstRigidContact(path.vertices, path.motion, path.obstacles);
    if (result.kind === "not-checked") return result;
    if (result.kind === "clear") continue;
    // A safe stop must precede contact in every repetition, including ties.
    safe = Math.min(safe, result.clearT);
    if (first.kind === "clear" || result.contactT < first.contactT) first = result;
  }
  return first.kind === "clear" ? first : { ...first, clearT: safe };
}
