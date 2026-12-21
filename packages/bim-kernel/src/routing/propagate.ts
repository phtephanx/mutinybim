import { isFaceConnection } from "./topology";
import { KernelError, type TrackedReader } from "../model";
import type { BimElement, ElementId, PartInstance } from "../types";
import { add3, dot3, len3, round3, scale3, segmentAxis, sub3, unit3 } from "./geometry";
import { hostedPortsAt } from "./hosted-double";
import { straightPiece, transitionSeat, type TransitionFlat } from "./fittings/geometry";
import { bentFlex } from "./flex";
import { MAX_PITCH_IN_PER_FT } from "./pipe/design";
import { partLabelOf, runLabel } from "./validate";
import { sizeLabel } from "./rules";
import { lengthText, unitSystemOf } from "../display-units";
import type { PortRef, RunFitting, RunPoint, RunSegment } from "./types";

const EPS = 1e-6;

/** A transition whose far end still owes its centre shift: which port that is, and the move that seats it. */
export interface OwedShift {
  readonly farPort: string;
  readonly delta: RunPoint;
}

/** What made a height change while following a slope, for the refusal that names it. */
interface SlopeCause {
  readonly id: ElementId;
  readonly words: string;
}

function parallel(d: RunPoint, axis: RunPoint): boolean {
  const u = unit3(d);
  const a = unit3(axis);
  return Math.abs(Math.abs(dot3(u, a)) - 1) < EPS;
}

function perpendicular(d: RunPoint, axis: RunPoint): boolean {
  return Math.abs(dot3(unit3(d), unit3(axis))) < EPS;
}

/** Sloped pipe (a drain pitched up to MAX_PITCH_IN_PER_FT) moves whole under a push square to its plan run, keeping its slope. */
const PITCH_SIN = Math.sin(Math.atan(MAX_PITCH_IN_PER_FT / 12)) + 1e-6;
function nearlySquare(seg: RunSegment, d: RunPoint, axis: RunPoint): boolean {
  return seg.domain === "pipe" && Math.abs(dot3(unit3(d), unit3(axis))) <= PITCH_SIN;
}

/** A move rounded to 0.001 mm can miss by at most half a step per plan coordinate. */
const HALF_STEP_MM = 0.0005;

/**
 * How far along its pitched trunk a takeoff slides under a level push `d` that
 * runs with the trunk in plan (a branch moved along a sloped drain): the
 * distance along the trunk's own axis, so the takeoff stays on the centreline
 * and follows its fall. Null when the push leaves the trunk's line in plan,
 * changes height itself, or the trunk is steeper than a drain's pitch.
 */
function alongPitchedTrunk(host: RunSegment, d: RunPoint, axis: RunPoint): number | null {
  if (host.domain !== "pipe" || Math.abs(d.z) > EPS || Math.abs(axis.z) > PITCH_SIN) return null;
  const plan = Math.hypot(axis.x, axis.y);
  const push = Math.hypot(d.x, d.y);
  if (plan < EPS || push < EPS) return null;
  // Project the coordinate rounding errors onto the plan normal. Keep the angular tolerance for long slides.
  const offLine = Math.abs(d.x * axis.y - d.y * axis.x) / plan;
  const rounding = (HALF_STEP_MM * (Math.abs(axis.x) + Math.abs(axis.y))) / plan;
  if (offLine > rounding && offLine / push > EPS) return null;
  const along = (d.x * axis.x + d.y * axis.y) / (plan * plan);
  return Math.abs(along) < HALF_STEP_MM ? null : along;
}

/**
 * The far end of a piece (direction `u`) whose near end moves by `d`, chosen so
 * the next leg (direction `a`) only stretches: the f along `a` with f − d along
 * `u`. Null when `a` runs with `u` or `d` leaves the plane of the two.
 */
export function absorbInto(d: RunPoint, u: RunPoint, a: RunPoint): RunPoint | null {
  const c = dot3(a, u);
  const det = 1 - c * c;
  if (det < 1e-9) return null;
  const alpha = (dot3(a, d) - c * dot3(u, d)) / det;
  const sigma = c * alpha - dot3(u, d);
  const f = scale3(a, alpha);
  const residual = len3(sub3(sub3(f, scale3(u, sigma)), d));
  return residual <= 1e-6 * Math.max(1, len3(d)) ? f : null;
}

/**
 * Translation through routed runs (the routing counterpart of solver.ts).
 * A move `d` enters an element through one of its ports:
 * - a segment square to `d` moves whole and passes `d` on through its far end and its branches;
 * - a segment along `d` stretches or shrinks: only the entered end moves, branches stay where they are;
 * - an elbow, transition or cap moves and passes `d` through its other ports;
 * - a transition that still owes its own centre shift (`settleTransitionShifts`), entered from its far
 *   end, takes that shift out of `d` and passes only the rest on;
 * - a branch entered from its far side slides along its trunk when `d` runs along the trunk;
 * - a part that is not itself being moved refuses: connections are fixed;
 * - anything else (a diagonal push) refuses with the reason.
 */
export class RunPropagator {
  private readonly moved = new Map<ElementId, RunPoint>();

  constructor(
    private readonly reader: TrackedReader,
    private readonly working: Record<string, BimElement>,
    private readonly touched: Set<ElementId>,
    /** Parts the command moves itself: reaching one is not a refusal. */
    private readonly moving: ReadonlySet<string> = new Set(),
    /** Transitions the command is seating on their shifted centre and has not reached yet (`settleTransitionShifts`). */
    private readonly owed: Map<ElementId, OwedShift> = new Map(),
  ) {}

  private current(id: ElementId): BimElement {
    // Recorded as a read when the model has it; a piece the command itself just made is only in the working copy.
    this.reader.find(id);
    const el = this.working[id];
    if (!el) throw new KernelError("element_not_found", `Element ${id} does not exist`, [id]);
    return el;
  }

  private set(el: BimElement): void {
    this.working[el.id] = el;
    this.touched.add(el.id);
  }

  private label(el: BimElement): string {
    if (el.kind === "part") return partLabelOf(this.working, el);
    if (el.kind === "run_segment" || el.kind === "run_fitting") return runLabel(this.working, el);
    return el.id;
  }

  /** Push `d` into whatever is linked at `ref` (the port that just moved). */
  pushFrom(ref: PortRef, d: RunPoint): void {
    const el = this.current(ref.elementId);
    const link = linkAt(el, ref.port);
    if (link) this.translateInto(link, d);
  }

  translateInto(entering: PortRef, d: RunPoint): void {
    if (len3(d) < EPS) return;
    const el = this.current(entering.elementId);
    const already = this.moved.get(el.id);
    if (already) {
      if (len3(sub3(already, d)) < EPS) return;
      throw new KernelError("unsupported_geometry", `${this.label(el)} would have to move two different ways; the runs form a loop`, [el.id]);
    }
    switch (el.kind) {
      case "part": {
        if (this.moving.has(el.id)) return;
        const tap = el.links?.[entering.port];
        const fitting = tap && this.working[tap.elementId];
        if (fitting?.kind === "run_fitting" && isFaceConnection(this.working, fitting) &&
            !el.host && !el.planeId && Object.keys(el.links ?? {}).length === 1) {
          this.moved.set(el.id, d);
          this.set({ ...el, position: { x: el.position.x + d.x, y: el.position.y + d.y }, offsetMm: el.offsetMm + d.z });
          return;
        }
        throw new KernelError(
          "anchored_would_move",
          `${this.label(el)} is connected and stays where it is; this would drag it along. Move it too, or disconnect it first`,
          [el.id],
        );
      }
      case "run_segment":
        this.translateSegment(el, entering.port, d);
        return;
      case "run_fitting":
        this.translateFitting(el, entering.port, d);
        return;
      default:
        throw new KernelError("unsupported_geometry", `${el.id} is a ${el.kind}, not part of a run`, [el.id]);
    }
  }

  private translateSegment(seg: RunSegment, end: string, d: RunPoint): void {
    // Flex bends to follow what it connects to; the move stops there.
    if (seg.flex && (end === "start" || end === "end")) {
      this.moved.set(seg.id, d);
      this.set(bentFlex({ ...seg, flex: seg.flex }, end, d));
      return;
    }
    const axis = sub3(seg.end, seg.start);
    // A level push can look parallel to a shallow lateral or nearly square to a steeper one.
    // Resolve the slide and change of length before either angular shortcut.
    if (this.refitOntoTakeoff(seg, end, d)) return;
    if (this.refitLateralLegs(seg, end, d)) return;
    if (parallel(d, axis) && this.carryThroughTransition(seg, end, d)) return;
    if (parallel(d, axis)) {
      // Stretch or shrink: only the entered end moves. Branches keep their place in the building.
      if (end === "start") {
        const along = dot3(d, unit3(axis));
        this.set({ ...seg, start: round3(add3(seg.start, d)) });
        for (const id of seg.branches) {
          const b = this.current(id);
          if (b.kind !== "run_fitting" || !b.host) continue;
          this.set({ ...b, host: { ...b.host, s: Math.round((b.host.s - along) * 1000) / 1000 } });
        }
      } else {
        this.set({ ...seg, end: round3(add3(seg.end, d)) });
      }
      this.moved.set(seg.id, scale3(d, 0));
      return;
    }
    if (perpendicular(d, axis) || nearlySquare(seg, d, axis)) {
      this.moved.set(seg.id, d);
      this.set({ ...seg, start: round3(add3(seg.start, d)), end: round3(add3(seg.end, d)) });
      const far = end === "start" ? seg.links.end : seg.links.start;
      if (far) this.translateInto(far, d);
      for (const id of seg.branches) {
        const b = this.current(id);
        if (b.kind !== "run_fitting") continue;
        this.moveFittingBody(b, d);
        for (const p of b.ports) if (p.link) this.translateInto(p.link, d);
      }
      return;
    }
    // At an angle (a 45° leg, a sloped rise): the entered end takes all of `d`, the piece keeps its direction.
    this.bendLeg(seg, end, d);
  }

  /**
   * A piece pushed along itself that would shrink into what its fittings need,
   * with an in-line transition at its far end and duct in line past it (the
   * short piece on its side out of a riser elbow): it keeps its length and the
   * push goes on through the transition, so the duct past it shortens instead.
   */
  private carryThroughTransition(seg: RunSegment, end: string, d: RunPoint): boolean {
    if (seg.branches.length > 0) return false;
    const u = segmentAxis(seg);
    const shrink = end === "start" ? dot3(d, u) : -dot3(d, u);
    if (shrink <= EPS) return false;
    const far = end === "start" ? seg.links.end : seg.links.start;
    const f = far ? this.current(far.elementId) : null;
    if (!far || f?.kind !== "run_fitting" || f.fittingType !== "transition" || f.host || f.ports.length !== 2) return false;
    const beyond = this.legAxisBeyond(far);
    if (!beyond || !parallel(beyond, u)) return false;
    const piece = straightPiece(this.working, seg);
    if (len3(sub3(seg.end, seg.start)) - shrink >= piece.cutStart + piece.cutEnd) return false;
    this.moved.set(seg.id, d);
    this.set({ ...seg, start: round3(add3(seg.start, d)), end: round3(add3(seg.end, d)) });
    this.translateInto(far, d);
    return true;
  }

  /**
   * The direction of the leg past `ref` (through an in-line elbow, offset or
   * transition, or joined end to end), or null when there is none.
   */
  private legAxisBeyond(ref: PortRef | undefined): RunPoint | null {
    if (!ref) return null;
    const el = this.current(ref.elementId);
    if (el.kind === "run_segment") return segmentAxis(el);
    if (el.kind !== "run_fitting" || el.host || el.ports.length !== 2) return null;
    const out = el.ports.find((p) => p.id !== ref.port)?.link;
    if (!out) return null;
    const next = this.current(out.elementId);
    return next.kind === "run_segment" ? segmentAxis(next) : null;
  }

  /** Where the far end of `seg` goes when its `end` moves by `d`: the next leg stretches if it can, else the piece moves square to itself. */
  private farShift(seg: RunSegment, end: string, d: RunPoint): RunPoint {
    const u = segmentAxis(seg);
    // Pure axial stretch/shrink: the far end stays put (avoids sub-micron round3 dust pushing into anchored parts on sloped or diagonal runs).
    if (parallel(d, u)) return { x: 0, y: 0, z: 0 };
    const square = sub3(d, scale3(u, dot3(d, u)));
    const a = this.legAxisBeyond(end === "start" ? seg.links.end : seg.links.start);
    if (!a || len3(square) < EPS) return square;
    return absorbInto(d, u, a) ?? square;
  }

  /**
   * Move `seg`'s start by `ds` and its end by `de` (they differ only along it,
   * so it keeps its direction). Branches keep their place along the length
   * and move with it square to it.
   */
  private shiftSegment(seg: RunSegment, ds: RunPoint, de: RunPoint): RunPoint {
    const u = segmentAxis(seg);
    const shift = dot3(ds, u);
    const square = sub3(ds, scale3(u, shift));
    this.moved.set(seg.id, square);
    this.set({ ...seg, start: round3(add3(seg.start, ds)), end: round3(add3(seg.end, de)) });
    for (const bid of seg.branches) {
      const b = this.current(bid);
      if (b.kind !== "run_fitting") continue;
      if (b.host && Math.abs(shift) > EPS) this.set({ ...b, host: { ...b.host, s: Math.round((b.host.s - shift) * 1000) / 1000 } });
      const fresh = this.current(bid);
      if (len3(square) < EPS || fresh.kind !== "run_fitting") continue;
      this.moveFittingBody(fresh, square);
      for (const p of fresh.ports) if (p.link) this.translateInto(p.link, square);
    }
    return square;
  }

  private moveFittingBody(f: RunFitting, d: RunPoint): void {
    this.moved.set(f.id, d);
    this.set({ ...f, position: round3(add3(f.position, d)), ports: f.ports.map((p) => ({ ...p, position: round3(add3(p.position, d)) })) });
  }

  private translateFitting(f: RunFitting, port: string, d: RunPoint): void {
    if (f.host) {
      const host = this.current(f.host.segmentId);
      if (host.kind !== "run_segment") throw new KernelError("disconnected", `${f.label} isn't on a trunk`, [f.id]);
      const axis = segmentAxis(host);
      // The angular tolerance in parallel() can hide a real height change on a shallow pitch.
      const levelOnPitch = host.domain === "pipe" && Math.abs(d.z) <= EPS && Math.abs(axis.z) > EPS;
      const onAxis = !levelOnPitch && parallel(d, axis);
      const along = onAxis ? dot3(d, axis) : alongPitchedTrunk(host, d, axis);
      if (along === null) {
        throw new KernelError(
          "unsupported_geometry",
          `${this.label(f)} can only slide along its trunk; this would pull it off. Move the trunk, or disconnect the branch first`,
          [f.id, host.id],
        );
      }
      const s = Math.round((f.host.s + along) * 1000) / 1000;
      const at = hostedPortsAt(this.working, host, { ...f.host, s }, f.ports);
      const was = f.ports[0]?.position;
      this.moved.set(f.id, d);
      this.set({ ...f, host: { ...f.host, s }, position: at.onAxis, ports: at.ports });
      // A double fitting: the branch on the other side slides with it.
      this.followOtherBranches(f, at.ports, port);
      // A level push along a pitched trunk: the takeoff followed the trunk's fall, so its branch takes that change in height too.
      const fall = was && !onAxis ? Math.round((at.branch.z - was.z - d.z) * 1000) / 1000 : 0;
      if (Math.abs(fall) > EPS) {
        const cause: SlopeCause = { id: f.id, words: `${this.label(f)} follows its trunk's slope, which ${fall < 0 ? "lowers" : "raises"} its branch by ${this.heightText(fall)}` };
        const wave = new Map<ElementId, number>([[f.id, fall]]);
        for (const p of f.ports) if (p.link) this.settleInto(p.link, fall, cause, wave);
      }
      return;
    }
    const owed = this.owed.get(f.id);
    if (owed && port === owed.farPort) {
      // Its far end goes with the push, which is (part of) the shift it owed; its near side moves only by what is left over.
      this.owed.delete(f.id);
      const rest = round3(sub3(d, owed.delta));
      this.moved.set(f.id, rest);
      this.set({ ...f, position: round3(add3(f.position, rest)), ports: f.ports.map((p) => ({ ...p, position: round3(add3(p.position, p.id === port ? d : rest)) })) });
      if (len3(rest) > EPS) for (const p of f.ports) if (p.id !== port && p.link) this.translateInto(p.link, rest);
      return;
    }
    this.moveFittingBody(f, d);
    for (const p of f.ports) if (p.id !== port && p.link) this.translateInto(p.link, d);
  }

  private heightText(dz: number): string {
    return lengthText(Math.abs(dz), unitSystemOf(this.reader.model));
  }

  /**
   * A pitched pipe pushed level by `d` at one end while its other end sits on a
   * takeoff on a level or pitched trunk (a lateral between a moved stack and
   * its building drain). In plan the takeoff must slide along its trunk and the
   * pipe can lengthen or shorten along its own axis. At a wye those directions
   * need not be perpendicular. The pipe keeps its slope, so its entered end
   * rises or falls with that, and what pushed it takes the change in height.
   * False when this isn't that case, and the usual rules apply.
   */
  private refitOntoTakeoff(seg: RunSegment, end: string, d: RunPoint): boolean {
    if (seg.domain !== "pipe" || (end !== "start" && end !== "end") || Math.abs(d.z) > EPS) return false;
    const axis = segmentAxis(seg);
    if (Math.abs(axis.z) < EPS || Math.abs(axis.z) > PITCH_SIN) return false;
    const far = end === "start" ? seg.links.end : seg.links.start;
    const takeoff = far ? this.current(far.elementId) : null;
    if (!far || takeoff?.kind !== "run_fitting" || !takeoff.host) return false;
    const trunk = this.current(takeoff.host.segmentId);
    if (trunk.kind !== "run_segment") return false;
    // A takeoff or trunk the command moves itself goes where the command sends it.
    if (this.moving.has(takeoff.id) || this.moving.has(trunk.id)) return false;
    const hostPlan = { ...segmentAxis(trunk), z: 0 };
    if (len3(hostPlan) < EPS) return false;
    const plan = { ...axis, z: 0 };
    const slide = absorbInto(d, unit3(plan), unit3(hostPlan));
    if (!slide) return false;
    const along = dot3(sub3(d, slide), plan) / dot3(plan, plan);
    const grow = scale3(axis, along);
    this.moved.set(seg.id, d);
    if (len3(slide) > EPS) {
      this.set({ ...seg, start: round3(add3(seg.start, slide)), end: round3(add3(seg.end, slide)) });
      this.translateInto(far, slide);
      for (const id of seg.branches) {
        const b = this.current(id);
        if (b.kind !== "run_fitting") continue;
        this.moveFittingBody(b, slide);
        for (const p of b.ports) if (p.link) this.translateInto(p.link, slide);
      }
    }
    if (len3(grow) < EPS) return true;
    const now = this.current(seg.id);
    if (now.kind !== "run_segment") return true;
    if (end === "start") {
      this.set({ ...now, start: round3(add3(now.start, grow)) });
      for (const id of now.branches) {
        const b = this.current(id);
        if (b.kind !== "run_fitting" || !b.host) continue;
        this.set({ ...b, host: { ...b.host, s: Math.round((b.host.s - along) * 1000) / 1000 } });
      }
    } else {
      this.set({ ...now, end: round3(add3(now.end, grow)) });
    }
    const dz = Math.round(grow.z * 1000) / 1000;
    const back = end === "start" ? seg.links.start : seg.links.end;
    if (back && Math.abs(dz) > EPS) {
      const cause: SlopeCause = { id: seg.id, words: `${this.label(seg)} keeps its slope as its length changes, which ${dz < 0 ? "lowers" : "raises"} this end by ${this.heightText(dz)}` };
      this.settleInto(back, dz, cause, new Map<ElementId, number>([[seg.id, 0]]));
    }
    return true;
  }

  /**
   * A lateral of more than one leg, at least one of them pitched, pushed level
   * by `d` at its foot while its far end sits on a takeoff on a trunk that
   * stays (a stack's foot lateral that runs north off its wye, then east, then
   * turns up into the moved stack). Each leg keeps its direction and slope:
   * the legs that run with the move stretch or shrink to take it up (the one
   * nearest the foot that runs with `d`, or else the first two that run in
   * different directions), the others move square to themselves, and the
   * takeoff stays. Only when every leg runs one way does the takeoff slide
   * along its trunk for the rest. What pushed the foot takes the change in
   * height. Refuses naming the leg when nothing can take up the move, or when
   * a leg would shrink shorter than its fittings need. False when this isn't
   * that case, and the usual rules apply.
   */
  private refitLateralLegs(seg: RunSegment, end: string, d: RunPoint): boolean {
    if (seg.domain !== "pipe" || (end !== "start" && end !== "end") || Math.abs(d.z) > EPS) return false;
    interface Leg {
      readonly id: ElementId;
      readonly foot: "start" | "end";
      /** From its takeoff end to its foot end, per unit of plan length; null for a plumb leg. */
      readonly along: RunPoint | null;
      readonly plan: { readonly x: number; readonly y: number } | null;
      readonly planLength: number;
    }
    const legs: Leg[] = [];
    const joints: ElementId[] = [];
    let cur: RunSegment = seg;
    let foot: "start" | "end" = end;
    let takeoff: RunFitting | null = null;
    let takeoffRef: PortRef | null = null;
    for (let guard = 0; guard < 32 && !takeoff; guard++) {
      if (cur.domain !== "pipe" || cur.flex || this.moving.has(cur.id) || (cur.id !== seg.id && this.moved.has(cur.id))) return false;
      // Hosted fittings that join nothing (a cleanout on the lateral) ride along; a branch off a leg is left to the usual rules.
      for (const bid of cur.branches) {
        const b = this.current(bid);
        if (b.kind !== "run_fitting" || !b.host || this.moving.has(b.id) || b.ports.some((p) => p.link)) return false;
      }
      const other: "start" | "end" = foot === "start" ? "end" : "start";
      const v = sub3(cur[foot], cur[other]);
      const planLength = Math.hypot(v.x, v.y);
      const length = len3(v);
      if (length < EPS) return false;
      if (planLength > EPS && Math.abs(v.z) / length > PITCH_SIN) return false;
      legs.push({
        id: cur.id,
        foot,
        along: planLength > EPS ? scale3(v, 1 / planLength) : null,
        plan: planLength > EPS ? { x: v.x / planLength, y: v.y / planLength } : null,
        planLength,
      });
      const far = cur.links[other];
      if (!far) return false;
      const next = this.current(far.elementId);
      if (next.kind === "run_fitting" && next.host) {
        const trunk = this.current(next.host.segmentId);
        if (trunk.kind !== "run_segment" || this.moving.has(next.id) || this.moving.has(trunk.id) || this.moved.has(next.id)) return false;
        takeoff = next;
        takeoffRef = far;
        break;
      }
      let into: PortRef | undefined = far;
      if (next.kind === "run_fitting") {
        if (next.ports.length !== 2 || this.moving.has(next.id) || this.moved.has(next.id)) return false;
        joints.push(next.id);
        into = next.ports.find((p) => p.id !== far.port)?.link;
      } else if (next.kind !== "run_segment") {
        return false;
      }
      const after = into ? this.current(into.elementId) : null;
      if (!into || after?.kind !== "run_segment" || (into.port !== "start" && into.port !== "end")) return false;
      cur = after;
      foot = into.port;
    }
    if (!takeoff || !takeoffRef || legs.length < 2 || !legs.some((l) => l.along && Math.abs(l.along.z) > EPS)) return false;
    if (joints.length !== legs.length - 1) return false;

    const cross = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x * b.y - a.y * b.x;
    const push = { x: d.x, y: d.y };
    const size = Math.hypot(push.x, push.y);
    const sideways = (p: { x: number; y: number }) => Math.abs(cross(p, push)) <= Math.max(1e-6 * size, HALF_STEP_MM);
    const stretch = new Map<number, number>();
    let slide: RunPoint = { x: 0, y: 0, z: 0 };
    const running = legs.map((l, i) => ({ i, plan: l.plan })).filter((l): l is { i: number; plan: { x: number; y: number } } => l.plan !== null);
    const withMove = running.find((l) => sideways(l.plan));
    if (withMove) {
      stretch.set(withMove.i, withMove.plan.x * push.x + withMove.plan.y * push.y);
    } else {
      let pair: [(typeof running)[number], (typeof running)[number]] | null = null;
      for (let a = 0; a < running.length && !pair; a++) {
        for (let b = a + 1; b < running.length && !pair; b++) {
          if (Math.abs(cross(running[a]!.plan, running[b]!.plan)) > 1e-6) pair = [running[a]!, running[b]!];
        }
      }
      if (pair) {
        const [p, q] = pair;
        const det = cross(p.plan, q.plan);
        stretch.set(p.i, cross(push, q.plan) / det);
        stretch.set(q.i, cross(p.plan, push) / det);
      } else {
        // Every leg runs one way: the takeoff slides along its trunk for the rest.
        const first = running[0];
        const trunk = this.current(takeoff.host!.segmentId) as RunSegment;
        const t = segmentAxis(trunk);
        const tPlan = Math.hypot(t.x, t.y);
        const tp = tPlan > EPS ? { x: t.x / tPlan, y: t.y / tPlan } : null;
        if (!first || !tp || Math.abs(cross(first.plan, tp)) <= 1e-6) {
          const leg = this.current(legs[first?.i ?? 0]!.id);
          throw new KernelError(
            "unsupported_geometry",
            `Every leg of the lateral runs the same way as ${this.label(leg)} (${leg.id}), and its ${this.label(takeoff)} can only slide along its trunk, so nothing can take up a move across it. Move the stack along that leg only, or re-route the lateral with a leg that runs the way the stack moves`,
            [leg.id, takeoff.id],
          );
        }
        const det = cross(first.plan, tp);
        stretch.set(first.i, cross(push, tp) / det);
        const mu = cross(first.plan, push) / det;
        slide = { x: tp.x * mu, y: tp.y * mu, z: 0 };
      }
    }
    const units = unitSystemOf(this.reader.model);
    for (const [i, lambda] of stretch) {
      const leg = legs[i]!;
      const el = this.current(leg.id) as RunSegment;
      const piece = straightPiece(this.working, el);
      const scale = leg.along ? len3(leg.along) : 1;
      const now = (leg.planLength + lambda) * scale;
      if (now < piece.cutStart + piece.cutEnd + EPS) {
        throw new KernelError(
          "unsupported_geometry",
          `${this.label(el)} (${el.id}) would ${now <= 0 ? "have to shrink past its own length" : `shrink to ${lengthText(now, units)}, shorter than the ${lengthText(piece.cutStart + piece.cutEnd, units)} its fittings need`}. Move the stack less that way, or re-route the lateral`,
          [el.id],
        );
      }
    }

    // Everything on the lateral is accounted for here: nothing should push back into it.
    for (const l of legs) this.moved.set(l.id, d);
    for (const j of joints) this.moved.set(j, d);
    if (len3(slide) > EPS) {
      for (const l of legs) {
        const el = this.current(l.id) as RunSegment;
        this.set({ ...el, start: round3(add3(el.start, slide)), end: round3(add3(el.end, slide)) });
      }
      for (const j of joints) {
        const f = this.current(j) as RunFitting;
        this.set({ ...f, position: round3(add3(f.position, slide)), ports: f.ports.map((p) => ({ ...p, position: round3(add3(p.position, slide)) })) });
      }
      this.translateInto(takeoffRef, slide);
    }
    // From the takeoff back to the foot: each leg's takeoff end moves by what the legs past it did, its foot end by that plus its own change of length.
    let carried: RunPoint = { x: 0, y: 0, z: 0 };
    for (let i = legs.length - 1; i >= 0; i--) {
      const leg = legs[i]!;
      const el = this.current(leg.id) as RunSegment;
      const lambda = stretch.get(i) ?? 0;
      const atFoot = leg.along ? add3(carried, scale3(leg.along, lambda)) : carried;
      const back: "start" | "end" = leg.foot === "start" ? "end" : "start";
      this.set({ ...el, [back]: round3(add3(el[back], carried)), [leg.foot]: round3(add3(el[leg.foot], atFoot)) });
      carried = atFoot;
      const joint = i > 0 ? joints[i - 1] : undefined;
      if (joint && len3(carried) > EPS) {
        const f = this.current(joint) as RunFitting;
        this.set({ ...f, position: round3(add3(f.position, carried)), ports: f.ports.map((p) => ({ ...p, position: round3(add3(p.position, carried)) })) });
      }
    }
    // A fitting hosted on a leg keeps its distance from the leg's takeoff end, so it stays where it was along the lateral.
    for (const [i, leg] of legs.entries()) {
      const el = this.current(leg.id) as RunSegment;
      const grew = leg.foot === "start" && leg.along ? (stretch.get(i) ?? 0) * len3(leg.along) : 0;
      for (const bid of el.branches) {
        const b = this.current(bid);
        if (b.kind !== "run_fitting" || !b.host) continue;
        const host = { ...b.host, s: Math.round((b.host.s + grew) * 1000) / 1000 };
        const at = hostedPortsAt(this.working, el, host, b.ports);
        this.moved.set(b.id, d);
        this.set({ ...b, host, position: at.onAxis, ports: at.ports });
      }
    }
    const dz = Math.round(carried.z * 1000) / 1000;
    const back = seg.links[end];
    if (back && Math.abs(dz) > EPS) {
      const cause: SlopeCause = { id: seg.id, words: `The lateral's legs keep their slope as their lengths change, which ${dz < 0 ? "lowers" : "raises"} its foot by ${this.heightText(dz)}` };
      const wave = new Map<ElementId, number>([...legs.map((l) => [l.id, 0] as const), ...joints.map((j) => [j, 0] as const)]);
      this.settleInto(back, dz, cause, wave);
    }
    return true;
  }

  /**
   * A change in height `dz` that following a slope produced (a takeoff slid
   * along its pitched trunk, a pitched pipe changed length), carried into what
   * is linked at `entering` on top of the move itself:
   * - a plumb piece stretches or shrinks at the entered end and the change stops there;
   * - any other piece keeps its slope and moves up or down whole, with what is hosted on it, and passes the change on;
   * - an elbow, transition or cap moves and passes it on;
   * - a takeoff on a plumb trunk slides along it; on any other trunk it refuses;
   * - a part refuses: its connection is fixed.
   * `wave` holds what this one change has already reached (0: a plumb piece that absorbed it).
   */
  private settleInto(entering: PortRef, dz: number, cause: SlopeCause, wave: Map<ElementId, number>): void {
    const el = this.current(entering.elementId);
    const already = wave.get(el.id);
    if (already !== undefined) {
      if (Math.abs(already - dz) < EPS || already === 0) return;
      throw new KernelError("unsupported_geometry", `${this.label(el)} would have to move two different ways; the runs form a loop`, [el.id]);
    }
    const r: RunPoint = { x: 0, y: 0, z: dz };
    switch (el.kind) {
      case "part":
        throw new KernelError(
          "anchored_would_move",
          `${cause.words}, but ${this.label(el)} is connected there and stays where it is. Put a plumb piece between them, or disconnect it first`,
          [el.id, cause.id],
        );
      case "run_segment": {
        if (el.flex && (entering.port === "start" || entering.port === "end")) {
          wave.set(el.id, 0);
          this.set(bentFlex({ ...el, flex: el.flex }, entering.port, r));
          return;
        }
        const axis = segmentAxis(el);
        if (parallel(r, axis)) {
          // Plumb: only the entered end moves. Takeoffs on it keep their place in the building.
          wave.set(el.id, 0);
          if (entering.port === "start") {
            const shift = dot3(r, axis);
            this.set({ ...el, start: round3(add3(el.start, r)) });
            for (const id of el.branches) {
              const b = this.current(id);
              if (b.kind !== "run_fitting" || !b.host) continue;
              this.set({ ...b, host: { ...b.host, s: Math.round((b.host.s - shift) * 1000) / 1000 } });
            }
          } else {
            this.set({ ...el, end: round3(add3(el.end, r)) });
          }
          return;
        }
        wave.set(el.id, dz);
        this.set({ ...el, start: round3(add3(el.start, r)), end: round3(add3(el.end, r)) });
        const far = entering.port === "start" ? el.links.end : el.links.start;
        if (far) this.settleInto(far, dz, cause, wave);
        for (const id of el.branches) {
          const b = this.current(id);
          if (b.kind !== "run_fitting" || wave.has(b.id)) continue;
          wave.set(b.id, dz);
          this.set({ ...b, position: round3(add3(b.position, r)), ports: b.ports.map((p) => ({ ...p, position: round3(add3(p.position, r)) })) });
          for (const p of b.ports) if (p.link) this.settleInto(p.link, dz, cause, wave);
        }
        return;
      }
      case "run_fitting": {
        if (el.host) {
          const host = this.current(el.host.segmentId);
          const axis = host.kind === "run_segment" ? segmentAxis(host) : null;
          if (host.kind !== "run_segment" || !axis || !parallel(r, axis)) {
            throw new KernelError(
              "unsupported_geometry",
              `${cause.words}, but ${this.label(el)} is connected there and can only slide along its own trunk. Put a plumb piece between them, or disconnect it first`,
              [el.id, cause.id],
            );
          }
          const s = Math.round((el.host.s + dot3(r, axis)) * 1000) / 1000;
          const at = hostedPortsAt(this.working, host, { ...el.host, s }, el.ports);
          wave.set(el.id, dz);
          this.set({ ...el, host: { ...el.host, s }, position: at.onAxis, ports: at.ports });
          // A double fitting: the branch on the other side settles by the same height.
          for (const p of el.ports) if (p.id !== entering.port && p.link) this.settleInto(p.link, dz, cause, wave);
          return;
        }
        wave.set(el.id, dz);
        this.set({ ...el, position: round3(add3(el.position, r)), ports: el.ports.map((p) => ({ ...p, position: round3(add3(p.position, r)) })) });
        for (const p of el.ports) if (p.id !== entering.port && p.link) this.settleInto(p.link, dz, cause, wave);
        return;
      }
      default:
        throw new KernelError("unsupported_geometry", `${el.id} is a ${el.kind}, not part of a run`, [el.id]);
    }
  }

  /** Slide a branch fitting to `s` on its host, dragging its branch with it. */
  slide(f: RunFitting, s: number): void {
    if (!f.host) throw new KernelError("wrong_kind", `${f.label} isn't on a trunk, so it doesn't slide`, [f.id]);
    const host = this.current(f.host.segmentId);
    if (host.kind !== "run_segment") throw new KernelError("disconnected", `${f.label} isn't on a trunk`, [f.id]);
    const at = hostedPortsAt(this.working, host, { ...f.host, s }, f.ports);
    const d = round3(sub3(at.branch, f.ports[0]?.position ?? at.branch));
    this.moved.set(host.id, scale3(d, 0));
    this.moved.set(f.id, d);
    this.set({ ...f, host: { ...f.host, s }, position: at.onAxis, ports: at.ports });
    this.followOtherBranches(f, at.ports, null);
  }

  /** Push each branch of a hosted fitting by how far its own opening moved (both branches of a double fitting; `except` came in through one). */
  private followOtherBranches(was: RunFitting, now: readonly RunFitting["ports"][number][], except: string | null): void {
    for (const p of was.ports) {
      if (p.id === except || !p.link) continue;
      const to = now.find((q) => q.id === p.id);
      if (!to) continue;
      const d = round3(sub3(to.position, p.position));
      if (len3(d) > EPS) this.translateInto(p.link, d);
    }
  }

  /** A host's branch ports move when the host gets wider or narrower: push that into each branch. */
  rehost(host: RunSegment): void {
    this.moved.set(host.id, scale3({ x: 0, y: 0, z: 0 }, 0));
    for (const id of host.branches) {
      const b = this.current(id);
      if (b.kind !== "run_fitting" || !b.host) continue;
      const at = hostedPortsAt(this.working, host, b.host, b.ports);
      const old = b.ports[0]?.position;
      if (!old) continue;
      const d = round3(sub3(at.branch, old));
      this.moved.set(b.id, d);
      this.set({ ...b, position: at.onAxis, ports: at.ports });
      this.followOtherBranches(b, at.ports, null);
    }
  }

  markFixed(id: ElementId): void {
    this.moved.set(id, { x: 0, y: 0, z: 0 });
  }

  /**
   * Move a run element the command moves itself, whole, by `d`. Everything in
   * `moving` goes with it; what it is linked to outside that set is pushed the
   * usual way (square runs follow, runs along the move stretch, fixed parts
   * refuse). Call for every moved run element before pushing into parts.
   */
  moveWhole(id: ElementId, d: RunPoint): void {
    const el = this.current(id);
    const already = this.moved.get(el.id);
    if (already) {
      if (len3(sub3(already, d)) < EPS) return;
      throw new KernelError("unsupported_geometry", `${this.label(el)} would have to move two different ways`, [el.id]);
    }
    if (el.kind === "run_segment") {
      this.moved.set(el.id, d);
      this.set({ ...el, start: round3(add3(el.start, d)), end: round3(add3(el.end, d)), ...(el.flex ? { flex: { path: el.flex.path.map((q) => round3(add3(q, d))) } } : {}) });
      for (const bid of el.branches) {
        const b = this.current(bid);
        if (b.kind !== "run_fitting" || this.moving.has(b.id)) continue;
        this.moveFittingBody(b, d);
      }
      return;
    }
    if (el.kind === "run_fitting") {
      const host = el.host ? this.current(el.host.segmentId) : null;
      if (el.host && host && !this.moving.has(host.id)) {
        this.translateFitting(el, el.ports[0]?.id ?? "", d);
        return;
      }
      this.moveFittingBody(el, d);
      return;
    }
    throw new KernelError("wrong_kind", `${this.label(el)} isn't part of a run`, [el.id]);
  }

  /**
   * Drag one piece directly. A straight piece moves whole, square to itself
   * or along itself (what it meets follows: square neighbours move, parallel
   * ones stretch, fixed parts refuse). Pushed square to itself between legs at
   * an angle to the push (a 45° offset), each end slides along its leg instead,
   * so those legs only stretch. An elbow or other in-line fitting moves its
   * corner by `d`: each leg keeps its direction, its entered end takes all of
   * `d` and the rest of it what keeps the next leg straight. With `grip`, only
   * that end of a straight piece moves: the elbow there is dragged, or an open
   * end stretches.
   */
  drag(id: ElementId, d: RunPoint, grip?: "start" | "end"): void {
    const el = this.current(id);
    if (el.kind === "run_segment" && grip) {
      const link = el.links[grip];
      const other = link ? this.current(link.elementId) : null;
      if (other?.kind === "run_fitting" && !other.host && other.ports.length === 2) {
        this.drag(other.id, d);
        return;
      }
      this.bendLeg(el, grip, d);
      if (link) this.translateInto(link, d);
      return;
    }
    if (el.kind === "run_segment") {
      const axis = sub3(el.end, el.start);
      if (!parallel(d, axis) && !perpendicular(d, axis)) {
        throw new KernelError("unsupported_geometry", `Drag the ${this.label(el)} square to it or along it, not at an angle`, [el.id]);
      }
      // Parallel drag on a straight segment where one end is anchored (hosted tee whose trunk is square to `d`, or an anchored part)
      // and the opposite end is movable: keep the anchored end in place and move/stretch the free/elbow end cleanly!
      if (parallel(d, axis) && el.branches.length === 0) {
        const isPinnedAgainst = (end: "start" | "end"): boolean => {
          const link = el.links[end];
          if (!link) return false;
          const other = this.current(link.elementId);
          if (other.kind === "part" && !this.moving.has(other.id)) return true;
          if (other.kind === "run_fitting" && other.host && !this.moving.has(other.host.segmentId)) {
            const hostSeg = this.current(other.host.segmentId);
            if (hostSeg.kind === "run_segment" && !parallel(d, sub3(hostSeg.end, hostSeg.start))) return true;
          }
          return false;
        };
        const startPinned = isPinnedAgainst("start");
        const endPinned = isPinnedAgainst("end");
        if (startPinned !== endPinned) {
          const movableEnd: "start" | "end" = startPinned ? "end" : "start";
          this.drag(el.id, d, movableEnd);
          return;
        }
      }
      if (perpendicular(d, axis) && el.branches.length === 0) {
        const u = segmentAxis(el);
        const ends = (["start", "end"] as const).map((end) => {
          const a = this.legAxisBeyond(el.links[end]);
          return a && !parallel(d, a) && !perpendicular(d, a) ? (absorbInto(d, u, a) ?? d) : d;
        });
        const [ds, de] = ends;
        if (ds && de && (ds !== d || de !== d)) {
          this.shiftSegment(el, ds, de);
          if (el.links.start) this.translateInto(el.links.start, ds);
          if (el.links.end) this.translateInto(el.links.end, de);
          return;
        }
      }
      this.moveWhole(el.id, d);
      this.pushOutOf(el.id, d);
      return;
    }
    if (el.kind !== "run_fitting") throw new KernelError("wrong_kind", `${this.label(el)} isn't part of a run`, [el.id]);
    if (el.host) {
      this.translateFitting(el, el.ports[0]?.id ?? "", d);
      const link = el.ports[0]?.link;
      if (link) this.translateInto(link, d);
      return;
    }
    this.moveFittingBody(el, d);
    for (const p of el.ports) {
      if (!p.link) continue;
      const other = this.current(p.link.elementId);
      if (other.kind === "run_segment") this.bendLeg(other, p.link.port, d);
      else this.translateInto(p.link, d);
    }
  }

  /**
   * A leg whose `end` moves by `d` while it keeps its direction: the rest of
   * it moves by what lets the next leg only stretch (`absorbInto`), or else by
   * the part of `d` square to it, and that is pushed on through its far end.
   */
  private bendLeg(seg: RunSegment, end: string, d: RunPoint): void {
    const axis = segmentAxis(seg);
    if (len3(sub3(d, scale3(axis, dot3(d, axis)))) < EPS) {
      this.translateInto({ elementId: seg.id, port: end }, d);
      return;
    }
    const moved = this.moved.get(seg.id);
    if (moved) throw new KernelError("unsupported_geometry", `${this.label(seg)} would have to move two different ways; the runs form a loop`, [seg.id]);
    const f = this.farShift(seg, end, d);
    this.shiftSegment(seg, end === "start" ? d : f, end === "start" ? f : d);
    const far = end === "start" ? seg.links.end : seg.links.start;
    if (far && len3(f) > EPS) this.translateInto(far, f);
  }

  /** After `moveWhole`: push `d` across every link from a moved run element to something outside the moved set. */
  pushOutOf(id: ElementId, d: RunPoint): void {
    const el = this.current(id);
    const links: PortRef[] = [];
    if (el.kind === "run_segment") {
      if (el.links.start) links.push(el.links.start);
      if (el.links.end) links.push(el.links.end);
      for (const bid of el.branches) {
        const b = this.current(bid);
        if (b.kind === "run_fitting" && !this.moving.has(b.id)) for (const p of b.ports) if (p.link) links.push(p.link);
      }
    } else if (el.kind === "run_fitting") {
      for (const p of el.ports) if (p.link) links.push(p.link);
    }
    for (const link of links) if (!this.moving.has(link.elementId)) this.translateInto(link, d);
  }
}

/**
 * A part the command itself moved by `d` carries the runs connected to it, the
 * same way for every command that moves a part (Move, seating it on its host,
 * a mounting plane's height through Move): square runs move, runs along the
 * move stretch, fixed parts refuse. `explain` turns a refusal at one connector
 * into the command's own words; without it the refusal is passed on as is.
 */
export function carryConnectedRuns(runs: RunPropagator, part: PartInstance, d: RunPoint, explain?: (link: PortRef, why: KernelError) => never): void {
  for (const link of Object.values(part.links ?? {})) {
    try {
      runs.translateInto(link, d);
    } catch (err) {
      if (explain && err instanceof KernelError) explain(link, err);
      throw err;
    }
  }
}

/** A transition whose far end was put on its shifted centre, and how far that moved it. */
export interface SettledShift {
  readonly fittingId: ElementId;
  readonly farPort: string;
  readonly flat: TransitionFlat | null;
  /** How far the far end, and what is joined beyond it, moved (model mm). */
  readonly delta: RunPoint;
}

/** A far end closer than this to its seat is left where it is (coordinates are kept to 0.001 mm). */
const SEATED_MM = 0.01;

/**
 * Put each of these transitions' far ends on its shifted centre
 * (`transitionSeat`): an eccentric transition keeps one side flat, so the run
 * beyond it sits off the near centreline. The far port moves by what is
 * missing and that move is pushed into what joins it, the way `offset_run`
 * without a length moves everything beyond: square runs follow, runs along
 * the move stretch, flex bends and a fixed part refuses, by name. The near
 * side stays where it is.
 *
 * Call it once per command with every transition the command made or changed
 * (a type or flat side swapped, an end resized), after the command's own
 * edits. A piece between two of them (a resized stretch with a transition at
 * each end) moves once: the second transition takes its shift out of the
 * push that reaches it. Returns what moved; nothing for a transition already
 * on its seat, so a concentric one costs a read.
 */
export function settleTransitionShifts(reader: TrackedReader, working: Record<string, BimElement>, touched: Set<ElementId>, ids: Iterable<string>): SettledShift[] {
  const owed = new Map<ElementId, OwedShift & { readonly flat: TransitionFlat | null }>();
  for (const id of ids) {
    const f = working[id];
    if (f?.kind !== "run_fitting") continue;
    const seat = transitionSeat(working, f);
    if (!seat || len3(seat.offBy) < SEATED_MM) continue;
    owed.set(f.id, { farPort: seat.far.id, delta: round3(seat.offBy), flat: seat.flat });
  }
  const settled: SettledShift[] = [];
  for (const [id, shift] of [...owed]) {
    settled.push({ fittingId: id, farPort: shift.farPort, flat: shift.flat, delta: shift.delta });
    // Reached from its far end while an earlier one was settled: already seated.
    if (!owed.delete(id)) continue;
    const f = working[id];
    if (f?.kind !== "run_fitting") continue;
    reader.find(id);
    working[id] = { ...f, ports: f.ports.map((p) => (p.id === shift.farPort ? { ...p, position: round3(add3(p.position, shift.delta)) } : p)) };
    touched.add(id);
    const far = f.ports.find((p) => p.id === shift.farPort);
    if (!far?.link) continue;
    const runs = new RunPropagator(reader, working, touched, undefined, owed);
    runs.markFixed(id);
    try {
      runs.translateInto(far.link, shift.delta);
    } catch (err) {
      if (!(err instanceof KernelError)) throw err;
      // Say what set the run moving, then what holds it.
      const how = shift.flat ? `keeps its ${shift.flat} side flat` : "has both ends on one centreline";
      const by = `${lengthText(len3(shift.delta), unitSystemOf(reader.model))} ${moveWords(shift.delta)}`;
      throw new KernelError(err.code, `The ${runLabel(working, f)} ${how}, which puts the ${sizeLabel(far.size)} run beyond it ${by}, and that run can't follow. ${err.message}`, [id, ...err.elementIds]);
    }
  }
  return settled;
}

/** Which way a move goes, in the words a summary or refusal uses. */
export function moveWords(d: RunPoint): string {
  const plan = Math.hypot(d.x, d.y);
  if (plan < 0.5) return d.z > 0 ? "up" : "down";
  return Math.abs(d.z) < 0.5 ? "sideways" : `sideways and ${d.z > 0 ? "up" : "down"}`;
}

/** What `settleTransitionShifts` moved, one sentence per transition. */
export function settledShiftWords(reader: TrackedReader, working: Readonly<Record<string, BimElement>>, settled: readonly SettledShift[]): string[] {
  const units = unitSystemOf(reader.model);
  return settled.flatMap((shift) => {
    const f = working[shift.fittingId];
    const far = f?.kind === "run_fitting" ? f.ports.find((p) => p.id === shift.farPort) : undefined;
    if (f?.kind !== "run_fitting" || !far) return [];
    const how = shift.flat ? `keeps its ${shift.flat} side flat` : "has both ends on one centreline";
    return [`The ${runLabel(working, f)} ${how}: its ${sizeLabel(far.size)} end and what is connected beyond it moved ${lengthText(len3(shift.delta), units)} ${moveWords(shift.delta)}`];
  });
}

export function linkAt(el: BimElement, port: string): PortRef | undefined {
  switch (el.kind) {
    case "run_segment":
      return port === "start" ? el.links.start : port === "end" ? el.links.end : undefined;
    case "run_fitting":
      return el.ports.find((p) => p.id === port)?.link;
    case "part":
      return el.links?.[port];
    default:
      return undefined;
  }
}
