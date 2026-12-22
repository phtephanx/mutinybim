import { lengthText, unitSystemOf } from "../display-units";
import { refuse } from "../command-core";
import { KernelError } from "../model";
import { asElementId, type ModelState, type Vec2 } from "../types";
import { branchStation, straightVerticalJoin } from "./route-alignment";
import { hostHalfHeight, hostedPoints, isVertical, segmentAxis, type PortInfo } from "./geometry";
import { portInfoIn } from "./levels-across";
import type { PortRef } from "./types";
import type { RouteEndpoint } from "./commands";
import { runLabel } from "./validate";

/** What `withRouteHeight` reads off a route: its height (maybe absent), its ends and its plan points. */
export interface RouteHeightInput {
  readonly elevationMm?: number | undefined;
  readonly turnAtStart?: boolean | undefined;
  readonly from?: RouteEndpoint | undefined;
  readonly to?: RouteEndpoint | undefined;
  readonly points: readonly Vec2[];
  /** The route's level; heights are from its floor. */
  readonly levelId?: string | undefined;
}

/** Only an open straight segment can put its first elbow directly on the start anchor. */
export function allowsTurnAtStart(model: ModelState, cmd: RouteHeightInput): boolean {
  return cmd.turnAtStart === true && cmd.from?.kind === "run_end" && model.elements[asElementId(cmd.from.elementId)]?.kind === "run_segment";
}

/**
 * The height (mm above the level floor) a route without one starts at, taken
 * from what it starts on: the trunk a branch leaves (its centreline where the
 * branch's first point is), or the open end or connector it continues. With
 * no start, the same from what it finishes on; so does a side branch off a
 * vertical riser, which has no one height of its own. Refuses with the reason when
 * that thing has no single height to inherit (a stack, a connector facing up
 * or down without a facing end, or a free route).
 */
export function inheritedRouteHeight(model: ModelState, cmd: RouteHeightInput): number {
  const end = cmd.from ? { ep: cmd.from, point: cmd.points[0] } : cmd.to ? { ep: cmd.to, point: cmd.points[cmd.points.length - 1] } : null;
  if (!end) refuse("invalid_value", "Give the run a height above the level: it doesn't start or finish on a duct, pipe or connector to take one from");
  const { ep, point } = end;
  if (ep.kind === "run_branch") {
    const host = model.elements[asElementId(ep.segmentId)];
    if (host?.kind !== "run_segment") refuse("element_not_found", `There is no straight run ${ep.segmentId} to branch off`, [asElementId(ep.segmentId)]);
    const ax = host.end.x - host.start.x;
    const ay = host.end.y - host.start.y;
    const plan2 = ax * ax + ay * ay;
    if (plan2 < 1e-6) {
      // A side branch off a riser that ends on something takes that end's height; a sloped drain then slides its tee down the riser by the fall.
      if (cmd.from === ep && cmd.to) return inheritedRouteHeight(model, { ...cmd, from: undefined });
      refuse("invalid_value", `The ${runLabel(model.elements, host)} runs straight up and down, so a branch can leave it at any height; give the branch its height, or end it on a connector or open end and it takes that height`, [host.id]);
    }
    if (!point) {
      if (ep.face === "top" || ep.face === "bottom") {
        const half = hostHalfHeight(host.size);
        return Math.round((host.start.z + (ep.face === "top" ? half : -half)) * 1000) / 1000;
      }
      refuse("invalid_value", "A branch needs a point on the trunk and at least one point beyond it");
    }
    const t = Math.min(1, Math.max(0, ((point.x - host.start.x) * ax + (point.y - host.start.y) * ay) / plan2));
    return Math.round((host.start.z + (host.end.z - host.start.z) * t) * 1000) / 1000;
  }
  const ref = portRefOf(ep);
  // A connector on another floor: its height from the route's floor.
  const info = portInfoIn(model.elements, ref, cmd.levelId ?? null);
  if (!info) refuse("element_not_found", `There is no connector ${ref.port} on ${ref.elementId} to route from`, [ref.elementId]);
  if (isVertical(info.direction)) {
    // An elbow at this open end inherits its height, as does a plumb join to the facing end.
    if (allowsTurnAtStart(model, cmd) || facesStraightAcross(model, cmd, info)) return Math.round(info.position.z * 1000) / 1000;
    refuse("invalid_value", `That connector faces ${info.direction.z < 0 ? "down" : "up"} (it is at ${lengthText(info.position.z, unitSystemOf(model))}), so the run's height has to be chosen ${info.direction.z < 0 ? "below" : "above"} it; give the run a height`, [ref.elementId]);
  }
  return Math.round(info.position.z * 1000) / 1000;
}

function portRefOf(ep: Exclude<RouteEndpoint, { kind: "run_branch" }>): PortRef {
  if (ep.kind === "part") return { elementId: asElementId(ep.partId), port: ep.connectorId };
  return { elementId: asElementId(ep.elementId), port: ep.port };
}

/** A new takeoff has no port yet. Project it onto the actual host face just as the route builder does. */
function facesStraightAcross(model: ModelState, cmd: RouteHeightInput, from: PortInfo): boolean {
  if (!cmd.from || !cmd.to) return false;
  const start = { position: from.position, outward: from.direction };
  const tol = model.settings.connectorToleranceMm;
  if (cmd.to.kind === "run_branch") {
    const { face, segmentId, t } = cmd.to;
    const host = model.elements[asElementId(segmentId)];
    if (!face || host?.kind !== "run_segment") return false;
    const axis = segmentAxis(host);
    if (Math.hypot(axis.x, axis.y) < 1e-6) return false;
    const s = branchStation(host.start, axis, cmd.points.at(-1) ?? from.position);
    const at = hostedPoints(host, s, 1, undefined, face, t);
    return straightVerticalJoin(start, { position: at.branch, outward: at.outward }, cmd.points, tol);
  }
  const to = portInfoIn(model.elements, portRefOf(cmd.to), cmd.levelId ?? null);
  return !!to && straightVerticalJoin(start, { position: to.position, outward: to.direction }, cmd.points, tol);
}

/** The height leaving the route's height out would give it, or `undefined` when that is refused. */
export function heightIfLeftOut(model: ModelState, cmd: RouteHeightInput): number | undefined {
  try {
    return inheritedRouteHeight(model, { ...cmd, elevationMm: undefined });
  } catch (e) {
    if (e instanceof KernelError) return undefined;
    throw e;
  }
}

/** The route with its height filled in: as given, or inherited (see `inheritedRouteHeight`). */
export function withRouteHeight<C extends RouteHeightInput>(model: ModelState, cmd: C): C & { readonly elevationMm: number } {
  if (cmd.elevationMm !== undefined) return { ...cmd, elevationMm: cmd.elevationMm };
  return { ...cmd, elevationMm: inheritedRouteHeight(model, cmd) };
}
