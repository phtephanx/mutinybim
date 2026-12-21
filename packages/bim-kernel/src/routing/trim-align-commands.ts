import { z } from "zod";
import { finish, refuse, type ExecuteResult } from "../command-core";
import { unitSystemOf } from "../display-units";
import { TrackedReader } from "../model";
import { draftElements } from "../store";
import { asElementId, type BimElement, type ElementId, type ModelState, type Vec2 } from "../types";
import { isReferencePlane } from "../datums/reference-plane";
import type { Command } from "../commands";
import { Chain } from "./command-chain";
import { chooseFitting, roomForFittings } from "./commands";
import {
  add3,
  angleBetween,
  dir3,
  isVertical,
  len3,
  p3,
  round3,
  scale3,
  segmentAxis,
  sub3,
} from "./geometry";
import { isGravity } from "./pipe/design";
import { shortestStraightMm } from "./pipe/geometry";
import { isPitchedOrLevel, isPumpedSegment, turnOrientation } from "./pipe/gravity";
import { pipeTurnAngles } from "./pipe/turn-angles";
import { anyAngleTurnLimit, elbowTurnFor } from "./route-angles";
import { fittingLabel, sameSize, systemRules, transitionReason } from "./rules";
import { ELBOW_FITTING, type MepSystem, type RunFitting, type RunPoint, type RunSegment, type RunSize } from "./types";
import { PIPE_TURN_TOLERANCE_DEG, runLabel } from "./validate";
import { moveTrimEnd } from "./trim-end";
import { executeAxisTrimExtend } from "./trim-axis";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * Trade-neutral run trim/extend and element alignment commands:
 *
 * - `trim_extend_runs`:
 *   - `corner`: trim or extend two co-planar straight runs to their exact 2D
 *     centerline intersection with a single elbow (plus transition when sizes
 *     differ), or join via branch takeoff when an open end aims strictly into
 *     the interior of the other run.
 *   - `single` / `multiple`: trim or extend one or more straight runs' open
 *     ends to a boundary (`run_segment`, `wall`, `grid`, or `reference_plane`).
 *     Joining a same-system `run_segment` at matching elevation places a branch
 *     takeoff cleanly.
 *   - `axis`: one straight run (a riser, a stack) grows or shrinks along its
 *     own axis, to a height, by a length, or back to a takeoff hosted on it,
 *     which then becomes an elbow or is plugged past (trim-axis.ts).
 * - `align_elements`:
 *   - Align parallel `run_segment`s (via `drag_run` so connected fittings and
 *     neighbours follow), `part`s (via `move_elements`), or `wall`s (via
 *     `move_wall`) to a reference element's centerline, X, Y, or elevation.
 */

const idSchema = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);

export const trimAlignCommandSchemas = [
  z.object({
    type: z.literal("trim_extend_runs"),
    /** `axis`: `primaryId` grows or shrinks along its own axis (the trim/extend a riser takes); see trim-axis.ts. */
    mode: z.enum(["corner", "single", "multiple", "axis"]),
    primaryId: idSchema,
    /** Every mode but `axis`, which takes none. */
    targetIds: z.array(idSchema).min(1).max(200).optional(),
    keepSide: z.enum(["auto", "start", "end"]).optional(),
    idPrefix: z.string().min(1).max(80).optional(),
    /** `axis`: the end that moves (`top` / `bottom` for a run that isn't level). Absent: the capped end, else the open one. */
    end: z.enum(["start", "end", "top", "bottom"]).optional(),
    /** `axis`: the moved end's height above the run's level, mm. */
    toHeightMm: z.number().finite().optional(),
    /** `axis`: how far the moved end goes, mm: more than 0 extends, less trims. */
    byMm: z.number().finite().optional(),
    /** `axis`: trim back to this takeoff hosted on the run; it becomes an elbow, or the run is capped just past it. */
    toFittingId: idSchema.optional(),
    /** `axis` with `toFittingId`: `elbow` (a smaller branch gets a reducer past it), `cap` (plug the run past the takeoff), or `auto` (an elbow where one fits; for a smaller branch only where the service drains back by gravity). */
    closeWith: z.enum(["auto", ELBOW_FITTING, "cap"]).optional(),
    /** `axis` with `toHeightMm` or `byMm`: cap the moved end if it is open (a cap already there moves with it). `byMm: 0` caps the end where it is. */
    cap: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("align_elements"),
    referenceId: idSchema,
    elementIds: z.array(idSchema).min(1).max(200),
    axis: z.enum(["center", "x", "y", "elevation"]).optional(),
  }),
] as const;

export const trimAlignCommandSchema = z.discriminatedUnion("type", [...trimAlignCommandSchemas]);
export type TrimAlignCommand = z.infer<typeof trimAlignCommandSchema>;

const TRIM_ALIGN_TYPES: ReadonlySet<string> = new Set(trimAlignCommandSchemas.map((s) => s.shape.type.value));

export function isTrimAlignCommand(command: { readonly type: string }): command is TrimAlignCommand {
  return TRIM_ALIGN_TYPES.has(command.type);
}

type Execute = (model: ModelState, command: Command) => ExecuteResult;

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

function planUnit(start: Vec2, end: Vec2): { readonly u: Vec2; readonly len: number } | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;
  return { u: { x: dx / len, y: dy / len }, len };
}

/** Exact 2D intersection of infinite lines `(a0 -> a1)` and `(b0 -> b1)`, returning signed distances along each unit axis. */
function intersectLines2D(
  a0: Vec2,
  a1: Vec2,
  b0: Vec2,
  b1: Vec2,
): { readonly point: Vec2; readonly sA: number; readonly sB: number; readonly lenA: number; readonly lenB: number; readonly uA: Vec2; readonly uB: Vec2 } | null {
  const la = planUnit(a0, a1);
  const lb = planUnit(b0, b1);
  if (!la || !lb) return null;
  const det = la.u.x * lb.u.y - la.u.y * lb.u.x;
  if (Math.abs(det) < 1e-4) return null;
  const dx = b0.x - a0.x;
  const dy = b0.y - a0.y;
  const sA = (dx * lb.u.y - dy * lb.u.x) / det;
  const sB = (dx * la.u.y - dy * la.u.x) / det;
  return {
    point: { x: r3(a0.x + la.u.x * sA), y: r3(a0.y + la.u.y * sA) },
    sA,
    sB,
    lenA: la.len,
    lenB: lb.len,
    uA: la.u,
    uB: lb.u,
  };
}

function acrossMm(size: RunSize): number {
  switch (size.shape) {
    case "rect":
    case "oval":
      return Math.max(size.width, size.height);
    case "round":
      return size.diameter;
    case "pipe":
      return size.nominalMm;
    default:
      return size.tradeSizeMm;
  }
}

function takesInsulation(size: RunSize): boolean {
  return size.shape === "pipe" || size.shape === "rect" || size.shape === "round" || size.shape === "oval";
}

function systemOf(model: ModelState, seg: RunSegment): MepSystem {
  const sys = model.elements[seg.systemId];
  if (sys?.kind !== "mep_system") refuse("element_not_found", `The ${runLabel(model.elements, seg)} has no system`, [seg.id]);
  return sys;
}

function uniqueFittingId(elements: Readonly<Record<string, BimElement>>, prefix: string): ElementId {
  let candidate = asElementId(`${prefix}-f1`);
  if (!elements[candidate]) return candidate;
  for (let i = 2; ; i++) {
    candidate = asElementId(`${prefix}-f${i}`);
    if (!elements[candidate]) return candidate;
  }
}

function defaultPrefix(tag: string, anchorId: string, revision: number): string {
  const clean = anchorId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "run";
  return `${tag}-${clean}-r${revision}`;
}

/** Z value on `seg` at plan distance `s` from `seg.start` along its plan length `planLen`. */
function zAtPlanStation(seg: RunSegment, s: number, planLen: number): number {
  if (planLen < 1e-6) return seg.start.z;
  return r3(seg.start.z + ((seg.end.z - seg.start.z) * s) / planLen);
}

/** Choose which end (`"start"` or `"end"`) of `seg` moves to intersection station `s` along `seg`. */
function pickMoveEnd(
  seg: RunSegment,
  s: number,
  planLen: number,
  keepSide: "auto" | "start" | "end",
): "start" | "end" {
  if (keepSide === "start") return "end";
  if (keepSide === "end") return "start";
  // Extending past `end` moves `end`; extending before `start` moves `start`.
  if (s >= planLen - 1e-3) return "end";
  if (s <= 1e-3) return "start";
  // Trimming inside `seg`: prefer trimming an open end so existing connections stay intact.
  const startOpen = !seg.links.start;
  const endOpen = !seg.links.end;
  if (startOpen !== endOpen) return startOpen ? "start" : "end";
  // Both open (or both linked): keep the longer remaining piece.
  return s >= planLen - s ? "end" : "start";
}

/**
 * Directly trim or extend two non-parallel open segment ends to meet at `corner`
 * with a single elbow (plus transition when sizes differ). Shared by
 * `auto_connect_runs` and `trim_extend_runs(mode: "corner")`.
 */
export function joinSegmentsAtCorner(
  model: ModelState,
  segA: RunSegment,
  moveEndA: "start" | "end",
  segB: RunSegment,
  moveEndB: "start" | "end",
  corner: RunPoint,
  idPrefix: string,
  exec: Execute,
): ExecuteResult {
  if (segA.id === segB.id) refuse("invalid_value", "Pick two different runs to join at a corner", [segA.id]);
  if (segA.domain !== segB.domain || segA.systemId !== segB.systemId) {
    refuse("profile_incompatible", `The ${runLabel(model.elements, segA)} and ${runLabel(model.elements, segB)} are on different systems`, [segA.id, segB.id]);
  }
  if (segA.levelId !== segB.levelId) {
    refuse("invalid_value", `The ${runLabel(model.elements, segA)} and ${runLabel(model.elements, segB)} are on different levels`, [segA.id, segB.id]);
  }
  if (segA.links[moveEndA]) refuse("already_exists", `That end of ${runLabel(model.elements, segA)} is already connected; disconnect it first`, [segA.id]);
  if (segB.links[moveEndB]) refuse("already_exists", `That end of ${runLabel(model.elements, segB)} is already connected; disconnect it first`, [segB.id]);

  const sys = systemOf(model, segA);
  const rules = systemRules(sys.systemKind);
  const minStraight = model.settings.minStraightMm;
  const tol = model.settings.connectorToleranceMm;
  const units = unitSystemOf(model);
  const c = round3(corner);

  const fixedA = moveEndA === "start" ? segA.end : segA.start;
  const fixedB = moveEndB === "start" ? segB.end : segB.start;
  const lenA = len3(sub3(c, fixedA));
  const lenB = len3(sub3(c, fixedB));
  if (lenA < shortestStraightMm(model.settings, segA.size) - 1e-3) {
    refuse("min_straight_length", `Trimming ${runLabel(model.elements, segA)} to the corner leaves less than the minimum straight length`, [segA.id]);
  }
  if (lenB < shortestStraightMm(model.settings, segB.size) - 1e-3) {
    refuse("min_straight_length", `Trimming ${runLabel(model.elements, segB)} to the corner leaves less than the minimum straight length`, [segB.id]);
  }

  const dirIntoA = dir3(sub3(fixedA, c));
  const dirIntoB = dir3(sub3(fixedB, c));
  const turn = Math.round((180 - angleBetween(dirIntoA, dirIntoB)) * 100) / 100;
  const isPipe = segA.domain === "pipe";
  const pipeAngles = isPipe && segA.size.shape === "pipe" ? pipeTurnAngles(sys.systemKind, segA.size) : undefined;
  const maxTurn = anyAngleTurnLimit(segA.domain) ?? undefined;
  const elbow = elbowTurnFor(isPipe, turn, isPipe ? PIPE_TURN_TOLERANCE_DEG : 0.5, 1, pipeAngles, maxTurn);
  if (typeof elbow === "string") refuse("unsupported_geometry", elbow, [segA.id, segB.id]);

  // Same-size segments: direct trim/extend + single elbow in one atomic commit.
  if (sameSize(segA.size, segB.size)) {
    const reader = new TrackedReader(model);
    reader.get(segA.id);
    reader.get(segB.id);
    reader.get(sys.id);
    const working = draftElements(model.elements);
    const touched = new Set<ElementId>([segA.id, segB.id]);

    const nextA = moveTrimEnd(reader, working, touched, segA, moveEndA, c);
    const nextB = moveTrimEnd(reader, working, touched, segB, moveEndB, c);

    const gravity = isPipe && isGravity(sys.systemKind) && !isPumpedSegment(segA) && !isPumpedSegment(segB);
    const orientation = gravity ? turnOrientation(dirIntoA, dirIntoB) : undefined;
    const choice = chooseFitting(sys, ELBOW_FITTING, segA.domain, [segA.size, segB.size], elbow, undefined, orientation);
    const elbowId = uniqueFittingId(working, idPrefix);
    const insulation = segA.insulation ?? segB.insulation;

    const fitting: RunFitting = {
      id: elbowId,
      kind: "run_fitting",
      version: 0,
      authoredRev: {},
      ...(segA.partition ? { partition: segA.partition } : {}),
      fittingType: ELBOW_FITTING,
      label: fittingLabel(ELBOW_FITTING, rules, null, elbow),
      domain: segA.domain,
      systemId: segA.systemId,
      levelId: segA.levelId,
      position: c,
      angleDeg: elbow,
      ports: [
        { id: "a", position: c, direction: dirIntoA, size: segA.size, link: { elementId: segA.id, port: moveEndA } },
        { id: "b", position: c, direction: dirIntoB, size: segB.size, link: { elementId: segB.id, port: moveEndB } },
      ],
      ...choice.fields,
      ...(insulation && takesInsulation(segA.size) ? { insulation } : {}),
    };

    const linkedA: RunSegment = { ...nextA, links: { ...nextA.links, [moveEndA]: { elementId: elbowId, port: "a" } } };
    const linkedB: RunSegment = { ...nextB, links: { ...nextB.links, [moveEndB]: { elementId: elbowId, port: "b" } } };
    working[linkedA.id] = linkedA;
    working[linkedB.id] = linkedB;
    working[fitting.id] = fitting;
    touched.add(fitting.id);

    const roomA = roomForFittings(working, linkedA, units);
    if (roomA) refuse("min_straight_length", `No room for the corner elbow on ${runLabel(working, linkedA)}: it ${roomA}`, [linkedA.id]);
    const roomB = roomForFittings(working, linkedB, units);
    if (roomB) refuse("min_straight_length", `No room for the corner elbow on ${runLabel(working, linkedB)}: it ${roomB}`, [linkedB.id]);

    return finish(reader, working, touched, [], () => [], {
      summary: [`Joined ${runLabel(model.elements, segA)} and ${runLabel(model.elements, segB)} at a ${elbow}° corner elbow`],
    });
  }

  // Different sizes: verify transition compatibility, then join via elbow + transition.
  const why = transitionReason(segA.size, segB.size);
  if (why) refuse("profile_incompatible", why, [segA.id, segB.id]);

  const tryOneSide = (
    primary: RunSegment,
    primaryEnd: "start" | "end",
    secondary: RunSegment,
    secondaryEnd: "start" | "end",
    intoSecondary: RunPoint,
    prefix: string,
  ): ExecuteResult | null => {
    const stepBase = Math.max(minStraight, acrossMm(primary.size) + acrossMm(secondary.size));
    for (const step of [stepBase, stepBase * 1.5, stepBase * 2.5]) {
      const chain = new Chain(model, exec);
      const pCur = primaryEnd === "start" ? primary.start : primary.end;
      const pDelta = round3(sub3(c, pCur));
      if (len3(pDelta) >= tol) {
        const moved = chain.attempt({ type: "drag_run", elementId: primary.id, grip: primaryEnd, delta: pDelta });
        if (!moved.ok) return null;
      }
      const sTarget = round3(add3(c, scale3(intoSecondary, step)));
      const sCur = secondaryEnd === "start" ? secondary.start : secondary.end;
      const sDelta = round3(sub3(sTarget, sCur));
      if (len3(sDelta) >= tol) {
        const backed = chain.attempt({ type: "drag_run", elementId: secondary.id, grip: secondaryEnd, delta: sDelta });
        if (!backed.ok) continue;
      }
      const routed = chain.attempt({
        type: "route_run",
        idPrefix: prefix,
        levelId: primary.levelId,
        domain: primary.domain,
        size: primary.size,
        system: { id: sys.id, kind: sys.systemKind },
        points: [],
        from: { kind: "run_end", elementId: primary.id, port: primaryEnd },
        to: { kind: "run_end", elementId: secondary.id, port: secondaryEnd },
        turnAtStart: true,
        ...(takesInsulation(primary.size) ? { insulation: primary.insulation ?? null } : {}),
      });
      if (routed.ok) {
        return chain.result(`Joined ${runLabel(model.elements, primary)} and ${runLabel(model.elements, secondary)} at a corner elbow with transition`);
      }
    }
    return null;
  };

  const first = tryOneSide(segA, moveEndA, segB, moveEndB, dirIntoB, idPrefix);
  if (first) return first;
  const second = tryOneSide(segB, moveEndB, segA, moveEndA, dirIntoA, `${idPrefix}-alt`);
  if (second) return second;
  refuse("min_straight_length", `No room for a corner elbow and transition between ${runLabel(model.elements, segA)} and ${runLabel(model.elements, segB)}`, [segA.id, segB.id]);
}

// ------------------------------------------------------------------ trim_extend_runs

function requireSegment(model: ModelState, id: string, role: string): RunSegment {
  const el = model.elements[asElementId(id)];
  if (!el) refuse("element_not_found", `${role} (${id}) does not exist`, [asElementId(id)]);
  if (el.kind !== "run_segment") refuse("wrong_kind", `${role} (${id}) is not a straight run segment`, [el.id]);
  if (el.flex) refuse("unsupported_geometry", `Cannot trim or extend flexible run ${runLabel(model.elements, el)}`, [el.id]);
  if (isVertical(segmentAxis(el))) {
    refuse("unsupported_geometry", `Cannot trim or extend vertical run ${runLabel(model.elements, el)} to a plan boundary; trim it along its own axis (mode "axis" with toHeightMm, byMm or toFittingId)`, [el.id]);
  }
  return el;
}

function boundaryLineOf(model: ModelState, id: string): {
  readonly element: BimElement;
  readonly start: Vec2;
  readonly end: Vec2;
  readonly segment: RunSegment | null;
} {
  const el = model.elements[asElementId(id)];
  if (!el) refuse("element_not_found", `Boundary element ${id} does not exist`, [asElementId(id)]);
  if (el.kind === "run_segment") {
    if (el.flex) refuse("unsupported_geometry", `Cannot trim or extend to flexible run ${runLabel(model.elements, el)}`, [el.id]);
    if (isVertical(segmentAxis(el))) refuse("unsupported_geometry", `Boundary ${runLabel(model.elements, el)} is vertical`, [el.id]);
    return { element: el, start: { x: el.start.x, y: el.start.y }, end: { x: el.end.x, y: el.end.y }, segment: el };
  }
  if (el.kind === "wall" || el.kind === "grid") {
    return { element: el, start: el.start, end: el.end, segment: null };
  }
  if (isReferencePlane(el)) {
    return { element: el, start: el.start, end: el.end, segment: null };
  }
  refuse("wrong_kind", `Boundary ${id} must be a run segment, wall, grid, or reference plane`, [el.id]);
}

function joinTargetIntoBoundaryRun(
  chain: Chain,
  target: RunSegment,
  moveEnd: "start" | "end",
  boundary: RunSegment,
  hit: Vec2,
  sTarget: number,
  lenTarget: number,
  sBoundary: number,
  lenBoundary: number,
  prefix: string,
): ExecuteResult | null {
  const model = chain.current;
  const tol = model.settings.connectorToleranceMm;
  const minStraight = model.settings.minStraightMm;
  const hitZ = zAtPlanStation(boundary, sBoundary, lenBoundary);
  const targetZ = zAtPlanStation(target, sTarget, lenTarget);
  const pitched = boundary.domain === "pipe" && isPitchedOrLevel(boundary);
  if (Math.abs(hitZ - targetZ) > (pitched ? 304.8 : Math.max(tol, 1))) return null;

  const uTarget = planUnit(target.start, target.end);
  const uBound = planUnit(boundary.start, boundary.end);
  if (!uTarget || !uBound) return null;
  const cosAngle = Math.abs(uTarget.u.x * uBound.u.x + uTarget.u.y * uBound.u.y);
  const intersectDeg = (Math.acos(Math.min(1, cosAngle)) * 180) / Math.PI;
  const branchAngle = Math.abs(intersectDeg - 45) <= 2 ? 45 : Math.abs(intersectDeg - 90) <= 2 ? 90 : null;
  if (branchAngle === null) return null;

  // Extending cleanly at 90°: delegate directly to `stretch_to_side` (handles short gaps + slopes).
  const isExtending = (moveEnd === "end" && sTarget >= lenTarget - tol) || (moveEnd === "start" && sTarget <= tol);
  if (isExtending && branchAngle === 90) {
    const r = chain.attempt({
      type: "stretch_to_side",
      from: { elementId: target.id, port: moveEnd },
      onto: boundary.id,
      idPrefix: prefix,
    });
    if (r.ok) return r;
  }

  // Trimming past the boundary OR joining at 45°: pull open end back clear of trunk and route into `run_branch`.
  const sys = systemOf(model, target);
  const outFromTarget: Vec2 = moveEnd === "end" ? uTarget.u : { x: -uTarget.u.x, y: -uTarget.u.y };
  const gap = moveEnd === "end" ? sTarget - lenTarget : -sTarget;
  const neededBackoff = Math.max(minStraight + 12, acrossMm(boundary.size) / 2 + minStraight);
  const curPt = moveEnd === "start" ? target.start : target.end;
  const targetStartPos =
    gap < minStraight
      ? p3(
          r3(hit.x - outFromTarget.x * neededBackoff),
          r3(hit.y - outFromTarget.y * neededBackoff),
          r3(zAtPlanStation(target, sTarget - (moveEnd === "end" ? neededBackoff : -neededBackoff), lenTarget)),
        )
      : curPt;
  const delta = round3(sub3(targetStartPos, curPt));
  if (len3(delta) >= tol) {
    const pulled = chain.attempt({ type: "drag_run", elementId: target.id, grip: moveEnd, delta });
    if (!pulled.ok) return null;
  }
  const r = chain.attempt({
    type: "route_run",
    idPrefix: prefix,
    levelId: target.levelId,
    domain: target.domain,
    size: target.size,
    system: { id: sys.id, kind: sys.systemKind },
    points: [hit],
    from: { kind: "run_end", elementId: target.id, port: moveEnd },
    to: {
      kind: "run_branch",
      segmentId: boundary.id,
      ...(branchAngle === 45 ? { angleDeg: 45 } : {}),
    },
    ...(takesInsulation(target.size) ? { insulation: target.insulation ?? null } : {}),
  });
  return r.ok ? r : null;
}

function executeTrimExtend(model: ModelState, cmd: Extract<TrimAlignCommand, { type: "trim_extend_runs" }>, exec: Execute): ExecuteResult {
  const keepSide = cmd.keepSide ?? "auto";
  const prefix = cmd.idPrefix ?? defaultPrefix("tr", cmd.primaryId, model.revision);
  const tol = model.settings.connectorToleranceMm;

  if (cmd.mode === "axis") {
    if (cmd.targetIds && cmd.targetIds.length > 0) refuse("invalid_value", "Axis trim/extend moves one run (primaryId) and takes no targetIds");
    if (cmd.keepSide !== undefined) refuse("invalid_value", "Axis trim/extend takes end, not keepSide");
    return executeAxisTrimExtend(model, { ...cmd, idPrefix: prefix }, exec);
  }
  for (const key of ["end", "toHeightMm", "byMm", "toFittingId", "closeWith", "cap"] as const) {
    if (cmd[key] !== undefined) refuse("invalid_value", `${key} applies only to mode "axis"`);
  }
  const targetIds = cmd.targetIds ?? [];
  if (targetIds.length === 0) refuse("invalid_value", `Trim/extend (${cmd.mode}) needs targetIds`);

  if (cmd.mode === "corner") {
    if (targetIds.length !== 1) refuse("invalid_value", "Corner trim/extend takes exactly two runs (primaryId and one targetId)");
    const segA = requireSegment(model, cmd.primaryId, "Primary run");
    const segB = requireSegment(model, targetIds[0]!, "Target run");
    if (segA.id === segB.id) refuse("invalid_value", "Pick two different runs for corner trim/extend", [segA.id]);
    if (segA.domain !== segB.domain || segA.systemId !== segB.systemId) {
      refuse("profile_incompatible", `The ${runLabel(model.elements, segA)} and ${runLabel(model.elements, segB)} are on different systems`, [segA.id, segB.id]);
    }
    if (segA.levelId !== segB.levelId) {
      refuse("invalid_value", `The ${runLabel(model.elements, segA)} and ${runLabel(model.elements, segB)} are on different levels`, [segA.id, segB.id]);
    }
    const hit = intersectLines2D(segA.start, segA.end, segB.start, segB.end);
    if (!hit) refuse("unsupported_geometry", `The ${runLabel(model.elements, segA)} and ${runLabel(model.elements, segB)} are parallel and do not intersect`, [segA.id, segB.id]);

    const zA = zAtPlanStation(segA, hit.sA, hit.lenA);
    const zB = zAtPlanStation(segB, hit.sB, hit.lenB);
    if (Math.abs(zA - zB) > Math.max(tol, 1)) {
      refuse("unsupported_geometry", `The ${runLabel(model.elements, segA)} and ${runLabel(model.elements, segB)} are at different elevations`, [segA.id, segB.id]);
    }

    const moveEndA = pickMoveEnd(segA, hit.sA, hit.lenA, keepSide);
    const moveEndB = pickMoveEnd(segB, hit.sB, hit.lenB, "auto");
    return joinSegmentsAtCorner(model, segA, moveEndA, segB, moveEndB, p3(hit.point.x, hit.point.y, r3((zA + zB) / 2)), prefix, exec);
  }

  if (cmd.mode === "single" && targetIds.length !== 1) {
    refuse("invalid_value", "Single trim/extend takes exactly one target run");
  }

  const boundary = boundaryLineOf(model, cmd.primaryId);
  const chain = new Chain(model, exec);
  let count = 0;

  for (let i = 0; i < targetIds.length; i++) {
    const tid = targetIds[i]!;
    if (tid === cmd.primaryId) refuse("invalid_value", "A run cannot trim or extend to itself", [asElementId(tid)]);
    const target = requireSegment(chain.current, tid, `Target run ${i + 1}`);
    const bFresh = boundary.segment ? requireSegment(chain.current, boundary.segment.id, "Boundary run") : null;
    const bStart = bFresh ? bFresh.start : boundary.start;
    const bEnd = bFresh ? bFresh.end : boundary.end;
    const hit = intersectLines2D(target.start, target.end, bStart, bEnd);
    if (!hit) refuse("unsupported_geometry", `The ${runLabel(chain.current.elements, target)} is parallel to the boundary and does not intersect it`, [target.id, boundary.element.id]);

    const moveEnd = pickMoveEnd(target, hit.sA, hit.lenA, keepSide);
    if (target.links[moveEnd]) {
      refuse("already_exists", `That end of ${runLabel(chain.current.elements, target)} is already connected; disconnect it first`, [target.id]);
    }

    // Same-system co-planar run boundary with intersection inside its span -> join with branch takeoff.
    if (
      bFresh &&
      bFresh.domain === target.domain &&
      bFresh.systemId === target.systemId &&
      bFresh.levelId === target.levelId &&
      hit.sB >= -tol &&
      hit.sB <= hit.lenB + tol
    ) {
      const joined = joinTargetIntoBoundaryRun(chain, target, moveEnd, bFresh, hit.point, hit.sA, hit.lenA, hit.sB, hit.lenB, `${prefix}-${i + 1}`);
      if (joined?.ok) {
        count += 1;
        continue;
      }
    }

    // Otherwise trim or extend the open end directly to the boundary plane.
    const curPt = moveEnd === "start" ? target.start : target.end;
    const destZ = zAtPlanStation(target, hit.sA, hit.lenA);
    const delta = round3(sub3(p3(hit.point.x, hit.point.y, destZ), curPt));
    if (len3(delta) >= tol) {
      chain.run({ type: "drag_run", elementId: target.id, grip: moveEnd, delta }, `Trimming/extending ${runLabel(chain.current.elements, target)}`);
    }
    count += 1;
  }

  return chain.result(`Trimmed/extended ${count} run${count === 1 ? "" : "s"} to boundary ${cmd.primaryId}`);
}

// ------------------------------------------------------------------ align_elements

interface ReferenceFrame {
  readonly line: { readonly start: Vec2; readonly end: Vec2; readonly dir: Vec2; readonly normal: Vec2 } | null;
  readonly point: Vec2;
  readonly z: number | null;
}

function referenceFrameOf(model: ModelState, id: string): ReferenceFrame {
  const el = model.elements[asElementId(id)];
  if (!el) refuse("element_not_found", `Reference element ${id} does not exist`, [asElementId(id)]);
  if (el.kind === "run_segment") {
    const lu = planUnit(el.start, el.end);
    const mid: Vec2 = { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
    return {
      line: lu ? { start: el.start, end: el.end, dir: lu.u, normal: { x: -lu.u.y, y: lu.u.x } } : null,
      point: mid,
      z: r3((el.start.z + el.end.z) / 2),
    };
  }
  if (el.kind === "wall" || el.kind === "grid") {
    const lu = planUnit(el.start, el.end);
    const mid: Vec2 = { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
    return {
      line: lu ? { start: el.start, end: el.end, dir: lu.u, normal: { x: -lu.u.y, y: lu.u.x } } : null,
      point: mid,
      z: null,
    };
  }
  if (isReferencePlane(el)) {
    const lu = planUnit(el.start, el.end);
    return {
      line: lu ? { start: el.start, end: el.end, dir: lu.u, normal: { x: -lu.u.y, y: lu.u.x } } : null,
      point: { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 },
      z: null,
    };
  }
  if (el.kind === "part") {
    return { line: null, point: el.position, z: el.offsetMm };
  }
  if (el.kind === "column") {
    return { line: null, point: el.position, z: null };
  }
  if (el.kind === "level") {
    return { line: null, point: { x: 0, y: 0 }, z: el.elevationMm };
  }
  refuse("wrong_kind", `Reference ${id} cannot be used as an alignment target`, [el.id]);
}

function executeAlignElements(model: ModelState, cmd: Extract<TrimAlignCommand, { type: "align_elements" }>, exec: Execute): ExecuteResult {
  const ref = referenceFrameOf(model, cmd.referenceId);
  const axis = cmd.axis ?? "center";
  const tol = model.settings.connectorToleranceMm;
  if (axis === "elevation" && ref.z === null) {
    refuse("unsupported_geometry", `Reference ${cmd.referenceId} has no elevation to align to`, [asElementId(cmd.referenceId)]);
  }

  const chain = new Chain(model, exec);
  let alignedCount = 0;

  for (const rawId of cmd.elementIds) {
    if (rawId === cmd.referenceId) continue;
    const id = asElementId(rawId);
    const el = chain.current.elements[id];
    if (!el) refuse("element_not_found", `Element ${rawId} does not exist`, [id]);

    let dx = 0;
    let dy = 0;
    let dz = 0;

    if (axis === "elevation") {
      if (el.kind === "run_segment") {
        dz = r3((ref.z ?? 0) - (el.start.z + el.end.z) / 2);
      } else if (el.kind === "part") {
        dz = r3((ref.z ?? 0) - el.offsetMm);
      } else {
        refuse("wrong_kind", `Element ${rawId} (${el.kind}) cannot be aligned by elevation`, [el.id]);
      }
    } else if (axis === "x" || axis === "y") {
      let cur: Vec2;
      if (el.kind === "run_segment" || el.kind === "wall") {
        cur = { x: (el.start.x + el.end.x) / 2, y: (el.start.y + el.end.y) / 2 };
      } else if (el.kind === "part") {
        cur = el.position;
      } else {
        refuse("wrong_kind", `Element ${rawId} (${el.kind}) cannot be aligned`, [el.id]);
      }
      if (axis === "x") dx = r3(ref.point.x - cur.x);
      else dy = r3(ref.point.y - cur.y);
    } else {
      // axis === "center"
      if (el.kind === "run_segment" || el.kind === "wall") {
        const lu = planUnit(el.start, el.end);
        if (!lu) refuse("unsupported_geometry", `Element ${rawId} has no plan direction to align`, [el.id]);
        if (ref.line) {
          const cross = Math.abs(lu.u.x * ref.line.dir.y - lu.u.y * ref.line.dir.x);
          if (cross > 1e-3) {
            refuse("unsupported_geometry", `Element ${rawId} is not parallel to reference ${cmd.referenceId}`, [el.id, asElementId(cmd.referenceId)]);
          }
          const off = (ref.line.start.x - el.start.x) * ref.line.normal.x + (ref.line.start.y - el.start.y) * ref.line.normal.y;
          dx = r3(ref.line.normal.x * off);
          dy = r3(ref.line.normal.y * off);
        } else {
          const normal = { x: -lu.u.y, y: lu.u.x };
          const off = (ref.point.x - el.start.x) * normal.x + (ref.point.y - el.start.y) * normal.y;
          dx = r3(normal.x * off);
          dy = r3(normal.y * off);
        }
      } else if (el.kind === "part") {
        if (ref.line) {
          const off = (ref.line.start.x - el.position.x) * ref.line.normal.x + (ref.line.start.y - el.position.y) * ref.line.normal.y;
          dx = r3(ref.line.normal.x * off);
          dy = r3(ref.line.normal.y * off);
        } else {
          const candX = r3(ref.point.x - el.position.x);
          const candY = r3(ref.point.y - el.position.y);
          if (Math.abs(candX) <= Math.abs(candY)) dx = candX;
          else dy = candY;
        }
      } else {
        refuse("wrong_kind", `Element ${rawId} (${el.kind}) cannot be aligned`, [el.id]);
      }
    }

    if (Math.hypot(dx, dy, dz) < tol) continue;

    if (el.kind === "run_segment") {
      chain.run({ type: "drag_run", elementId: el.id, delta: { x: dx, y: dy, z: dz } }, `Aligning ${runLabel(chain.current.elements, el)}`);
    } else if (el.kind === "part") {
      chain.run(
        { type: "move_elements", ids: [el.id], delta: { x: dx, y: dy }, ...(Math.abs(dz) >= tol ? { dzMm: dz } : {}) },
        `Aligning part ${el.mark || el.id}`,
      );
    } else if (el.kind === "wall") {
      chain.run({ type: "move_wall", wallId: el.id, delta: { x: dx, y: dy } }, `Aligning wall ${el.id}`);
    }
    alignedCount += 1;
  }

  return chain.result(
    alignedCount === 0
      ? `Elements already aligned to ${cmd.referenceId}`
      : `Aligned ${alignedCount} element${alignedCount === 1 ? "" : "s"} to ${cmd.referenceId} (${axis})`,
  );
}

export function executeTrimAlignCommand(model: ModelState, command: TrimAlignCommand, exec: Execute): ExecuteResult {
  switch (command.type) {
    case "trim_extend_runs":
      return executeTrimExtend(model, command, exec);
    case "align_elements":
      return executeAlignElements(model, command, exec);
  }
}
