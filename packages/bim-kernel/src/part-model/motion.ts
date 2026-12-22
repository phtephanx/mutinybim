import type { TriangleMesh, Vec3Tuple } from "@permitzip/bim-geometry";
import type { PartSweep } from "./clearance";
import { partMeshProvider } from "./mesh-provider";
import { apply, boxCorners } from "./resolve-2";
import { float32Ulp, inFrame, type ResolvedBody, type ResolvedJoint } from "./resolve-common";

type Box = TriangleMesh["bounds"];
export type RestBounds = ReadonlyMap<string, readonly Box[]>;

function restBoxes(body: ResolvedBody, represented?: RestBounds) {
  return represented?.get(body.id) ?? body.drawnBounds;
}

/** Rest bounds that exceed the analytic extent after mesh construction. */
export function escapingRestBounds(drawnKey: string, bodies: readonly ResolvedBody[]): RestBounds {
  const out = new Map<string, readonly Box[]>();
  for (const body of bodies) {
    if (!partMeshProvider || !body.program.steps.length || !body.drawnBounds.length) continue;
    const mesh = partMeshProvider.get(`${drawnKey}|body:${body.id}`, () => body.program);
    if (mesh.triangleCount === 0) continue;
    const axes = [0, 1, 2] as const;
    const [box] = body.drawnBounds;
    if (body.drawnBounds.length === 1 && box) {
      const { min, max } = mesh.bounds;
      if (axes.some((a) => min[a] < box.min[a] || max[a] > box.max[a])) {
        out.set(body.id, [{
          min: [Math.min(box.min[0], min[0]), Math.min(box.min[1], min[1]), Math.min(box.min[2], min[2])],
          max: [Math.max(box.max[0], max[0]), Math.max(box.max[1], max[1]), Math.max(box.max[2], max[2])],
        }]);
      }
      continue;
    }
    // A vertex between disjoint feature boxes may escape a rotated envelope even when
    // it is inside their aggregate box. Enclose those vertices without filling the rest.
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const point: Vec3Tuple = [mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!];
      if (body.drawnBounds.some((b) => axes.every((a) => b.min[a] <= point[a] && point[a] <= b.max[a]))) continue;
      for (const a of axes) {
        min[a] = Math.min(min[a], point[a]);
        max[a] = Math.max(max[a], point[a]);
      }
    }
    if (min[0] < Infinity) out.set(body.id, [...body.drawnBounds, { min, max }]);
  }
  return out;
}

/** How many steps a sweep is tested in when it doesn't say. */
export const DEFAULT_SWEEP_STEPS = 180;

export function sweepSteps(sweep: PartSweep): number {
  return sweep.steps ?? DEFAULT_SWEEP_STEPS;
}

/** The driving parameter's value at tested state `i` of `steps + 1`: the two ends exactly, evenly spaced between. */
export function sweepValue(sweep: PartSweep, i: number, steps: number = sweepSteps(sweep)): number {
  if (i <= 0) return sweep.from;
  if (i >= steps) return sweep.to;
  return sweep.from + ((sweep.to - sweep.from) * i) / steps;
}

/** One tested state of a sweep: the driving parameter's value, where each body is, and each joint's value and axis. */
export interface SweepState {
  readonly value: number;
  /** The fixed piece (`ground`) first, then the model's bodies in order. */
  readonly bodies: readonly ResolvedBody[];
  readonly joints: readonly ResolvedJoint[];
}

/** @internal Exact witness geometry for simple rectangular extrusions, in the posed part frame. */
export function sweepWitnessPrisms(state: SweepState): Array<readonly [Vec3Tuple[], Vec3Tuple[]]> {
  const prisms: Array<readonly [Vec3Tuple[], Vec3Tuple[]]> = [];
  for (const body of state.bodies) {
    const [step] = body.program.steps;
    if (body.program.steps.length !== 1 || step?.operation !== "join" || step.transform || step.op.kind !== "extrude") continue;
    const { frame, loops, start, end } = step.op;
    const [ring] = loops;
    if (loops.length !== 1 || ring?.length !== 4) continue;
    // Four non-zero edges, alternating between the U and V axes, form a rectangle.
    if (!ring.every(([u, v], i) => {
      const [x, y] = ring[(i + 1) % ring.length]!;
      const [nextX, nextY] = ring[(i + 2) % ring.length]!;
      return (u === x && v !== y && nextX !== x && nextY === y) ||
        (v === y && u !== x && nextY !== y && nextX === x);
    })) continue;
    const at = (h: number) => ring.map(([u, v]) => apply(body.transform, inFrame(frame, u, v, h)));
    prisms.push([at(start), at(end)]);
  }
  return prisms;
}

/** The box a part's bodies pass through over a sweep, in the part's own frame (millimetres). */
export interface SweptBounds {
  /** The box of every tested state, each body grown by its own bound along the axes its joints can move it in. */
  readonly min: Vec3Tuple;
  readonly max: Vec3Tuple;
  /** How far beyond a tested state any point of the part can be between two of them (the largest body's bound). */
  readonly missedMm: number;
  /** The same bound for each body that has a solid, by body id; 0 for one that stays still. */
  readonly missedByBody: Readonly<Record<string, number>>;
  /** Per-body enclosures in the part frame, including axes on which a joint cannot move. */
  readonly byBody: Readonly<Record<string, { min: Vec3Tuple; max: Vec3Tuple }>>;
  /** How many states were tested (steps + 1). */
  readonly states: number;
  /** The most any joint turns between two neighbouring states, degrees (a turn's whole travel, never folded into one revolution). */
  readonly largestTurnDeg: number;
}

/** Enclose both the analytic bodies and the two Float32 writes (as drawn and as posed). */
export function encloseSweptMeshes(bounds: SweptBounds, first: SweepState, represented?: RestBounds): SweptBounds {
  const carrier = new Map(first.joints.map((joint) => [joint.child, joint]));
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const byBody: Record<string, { min: Vec3Tuple; max: Vec3Tuple }> = {};
  for (const body of first.bodies) {
    const box = bounds.byBody[body.id];
    if (!box) continue;
    const joints: ResolvedJoint[] = [];
    for (let j = carrier.get(body.id); j; j = carrier.get(j.parent)) joints.push(j);
    const rest = ([0, 1, 2] as const).map((a) => float32Ulp(restBoxes(body, represented).reduce((m, b) => Math.max(m, Math.abs(b.min[a]), Math.abs(b.max[a])), 0)) / 2);
    const lo: [number, number, number] = [...box.min];
    const hi: [number, number, number] = [...box.max];
    for (const a of [0, 1, 2] as const) {
      const rotates = joints.some((j) => j.kind === "revolute" && j.axis?.along[a] !== 1);
      const slides = joints.some((j) => j.kind === "prismatic" && j.axis?.along[a] !== 0);
      // A rotation can mix the rest-coordinate errors. On an unchanged axis, monotonic
      // rounding of the exact extremes already accounts for the storage error.
      const restPad = rotates ? Math.hypot(...rest) : slides ? rest[a]! : 0;
      lo[a] = Math.min(lo[a], Math.fround(lo[a] - restPad));
      hi[a] = Math.max(hi[a], Math.fround(hi[a] + restPad));
      min[a] = Math.min(min[a], lo[a]);
      max[a] = Math.max(max[a], hi[a]);
    }
    byBody[body.id] = { min: lo, max: hi };
  }
  return { ...bounds, min, max, byBody };
}

/** The most a joint may turn in one step: past a quarter turn a step is too coarse to stand for the motion between its ends, though the bound still holds. */
export const MAX_TURN_PER_STEP_DEG = 90;

/** A sweep the part can't be taken through: the first value it can't be posed at, and why. */
export interface SweepRefusal {
  readonly refusedAt: number;
  readonly why: string;
  /** Set when the only reason is a body this host hasn't loaded: not the part's fault, and another host may answer. */
  readonly unloaded?: true;
}

/** Every tested state of a sweep, posed by `poseAt` (the bodies and joints at a value, or the reason there are none). Stops at the first value that can't be posed. */
export function sweepStates(sweep: PartSweep, poseAt: (value: number) => { readonly bodies: readonly ResolvedBody[]; readonly joints: readonly ResolvedJoint[] } | string): readonly SweepState[] | SweepRefusal {
  const steps = sweepSteps(sweep);
  const out: SweepState[] = [];
  for (let i = 0; i <= steps; i++) {
    const value = sweepValue(sweep, i, steps);
    const pose = poseAt(value);
    if (typeof pose === "string") return { refusedAt: value, why: pose };
    out.push({ value, bodies: pose.bodies, joints: pose.joints });
  }
  return out;
}

/** How far one joint moves between two states. A solved turn without an unwrapped value uses the shorter way round. */
function jointStep(before: ResolvedJoint, after: ResolvedJoint | undefined): number {
  if (before.kind === "fixed" || before.value === null || after?.value === null || after?.value === undefined) return 0;
  if (before.fixedTrackFold !== undefined && after.fixedTrackFold !== undefined) return Math.abs(after.fixedTrackFold - before.fixedTrackFold);
  const d = after.value - before.value;
  if (before.kind !== "revolute" || before.solvedBy === undefined) return Math.abs(d);
  return Math.abs(d - 360 * Math.round(d / 360));
}

/** The nearest point to `p` on the line through `at` along the unit direction `along`. */
export function foot(p: Vec3Tuple, at: Vec3Tuple, along: Vec3Tuple): Vec3Tuple {
  const t = (p[0] - at[0]) * along[0] + (p[1] - at[1]) * along[1] + (p[2] - at[2]) * along[2];
  return [at[0] + t * along[0], at[1] + t * along[1], at[2] + t * along[2]];
}

const crossLength = (a: Vec3Tuple, b: Vec3Tuple): number => Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);

/** The distance from a point to a line through `at` along the unit direction `along`: the cross product's length, so a point far along the line loses nothing to cancellation. */
function fromAxis(p: Vec3Tuple, at: Vec3Tuple, along: Vec3Tuple): number {
  return crossLength([p[0] - at[0], p[1] - at[1], p[2] - at[2]], along);
}

/** The most any turning joint turns between two neighbouring states, degrees (`sweptBounds` reports the same). */
export function largestTurnDeg(states: readonly SweepState[]): number {
  let most = 0;
  for (let i = 1; i < states.length; i++) {
    const prevJoints = states[i - 1]?.joints ?? [];
    const nowJoints = states[i]?.joints ?? [];
    for (let k = 0; k < prevJoints.length; k++) {
      const j = prevJoints[k]!;
      if (j.kind !== "revolute") continue;
      const after = nowJoints[k]?.id === j.id ? nowJoints[k] : nowJoints.find((x) => x.id === j.id);
      most = Math.max(most, jointStep(j, after));
    }
  }
  return most;
}

/**
 * Bound each body's motion between samples by its joint path length (arcs
 * and slides), halved for the nearer sample. This assumes each joint stays
 * between its sampled values, as checked by the certification in parts.ts.
 */
export function sweptBounds(states: readonly SweepState[], largestTurnDeg: number, represented?: RestBounds): SweptBounds | null {
  interface Reach {
    readonly min: [number, number, number];
    readonly max: [number, number, number];
    readonly moves: [boolean, boolean, boolean];
    boxes: readonly Box[];
    restCorners: Vec3Tuple[];
    readonly chainSlots: readonly number[];
    missed: number;
    before: Vec3Tuple[] | null;
  }
  const firstState = states[0];
  if (!firstState) return null;
  const reach = new Map<string, Reach>();
  const firstCarrierSlot = new Map<string, number>();
  for (let k = 0; k < firstState.joints.length; k++) {
    const j = firstState.joints[k]!;
    firstCarrierSlot.set(j.child, k);
  }
  let prev: SweepState | null = null;
  const steps = new Array<number>(firstState.joints.length).fill(0);
  for (let si = 0; si < states.length; si++) {
    const state = states[si]!;
    if (prev) {
      const pj = prev.joints;
      const nj = state.joints;
      for (let k = 0; k < pj.length; k++) {
        const j = pj[k]!;
        const after = nj[k]?.id === j.id ? nj[k] : nj.find((x) => x.id === j.id);
        const step = jointStep(j, after);
        steps[k] = step;
      }
    }
    for (let bi = 0; bi < state.bodies.length; bi++) {
      const body = state.bodies[bi]!;
      if (body.drawnBounds.length === 0) continue;
      let r = reach.get(body.id);
      const boxes = restBoxes(body, represented);
      if (!r) {
        const chainSlots: number[] = [];
        for (let slot = firstCarrierSlot.get(body.id); slot !== undefined && chainSlots.length <= firstCarrierSlot.size; ) {
          chainSlots.push(slot);
          slot = firstCarrierSlot.get(firstState.joints[slot]!.parent);
        }
        r = {
          min: [Infinity, Infinity, Infinity],
          max: [-Infinity, -Infinity, -Infinity],
          moves: [false, false, false],
          boxes,
          restCorners: boxes.flatMap(boxCorners),
          chainSlots,
          missed: 0,
          before: null,
        };
        reach.set(body.id, r);
      } else if (boxes !== r.boxes) {
        r.boxes = boxes;
        r.restCorners = boxes.flatMap(boxCorners);
      }
      const rc = r.restCorners;
      const corners = new Array<Vec3Tuple>(rc.length);
      const m = body.transform;
      for (let ci = 0; ci < rc.length; ci++) {
        const c = apply(m, rc[ci]!);
        corners[ci] = c;
        if (c[0] < r.min[0]) r.min[0] = c[0];
        if (c[1] < r.min[1]) r.min[1] = c[1];
        if (c[2] < r.min[2]) r.min[2] = c[2];
        if (c[0] > r.max[0]) r.max[0] = c[0];
        if (c[1] > r.max[1]) r.max[1] = c[1];
        if (c[2] > r.max[2]) r.max[2] = c[2];
      }
      if (r.before && prev) {
        const pj = prev.joints;
        const chainSlots = r.chainSlots;
        for (let li = 0; li < chainSlots.length; li++) {
          const slot = chainSlots[li]!;
          const j = pj[slot]!;
          const step = steps[slot] ?? 0;
          if (j.kind === "fixed" || step === 0) continue;
          const along = j.axis?.along;
          if (!along) {
            r.moves[0] = r.moves[1] = r.moves[2] = true;
          } else if (j.kind === "revolute") {
            if (along[1] !== 0 || along[2] !== 0) r.moves[0] = true;
            if (along[0] !== 0 || along[2] !== 0) r.moves[1] = true;
            if (along[0] !== 0 || along[1] !== 0) r.moves[2] = true;
          } else {
            if (along[0] !== 0) r.moves[0] = true;
            if (along[1] !== 0) r.moves[1] = true;
            if (along[2] !== 0) r.moves[2] = true;
          }
        }
        const tx = Math.abs(m[12]);
        const ty = Math.abs(m[13]);
        const tz = Math.abs(m[14]);
        const baseScale = Math.max(tx, ty, tz);
        // Each turn counts its own step: two on one line can undo each other only when their values cancel exactly, which
        // two values that each read the driver needn't do between tested states (Fable r4c probe).
        for (let ci = 0; ci < r.before.length; ci++) {
          const c = r.before[ci]!;
          // `path`: how far the joints so far can carry the point. `p` and `held`: a point that rides with the next joint's
          // child and the most the links so far keep the corner from it, whatever those joints do (the rigid chain's reach).
          let path = 0;
          let scale = Math.max(Math.abs(c[0]), Math.abs(c[1]), Math.abs(c[2]), baseScale);
          let p: Vec3Tuple = c;
          let held = 0;
          for (let li = 0; li < chainSlots.length; li++) {
            const slot = chainSlots[li]!;
            const j = pj[slot]!;
            const step = steps[slot] ?? 0;
            const axisAt = j.axis?.at;
            scale = Math.max(scale, Math.abs(j.value ?? 0));
            if (axisAt) scale = Math.max(scale, Math.abs(axisAt[0]), Math.abs(axisAt[1]), Math.abs(axisAt[2]));
            if (j.kind === "fixed" || step === 0) continue;
            if (j.kind !== "revolute") {
              path += step;
              held += step;
              continue;
            }
            if (!j.axis) {
              path = Infinity;
              continue;
            }
            const out = fromAxis(p, j.axis.at, j.axis.along);
            scale = Math.max(scale, (out + held) * Math.abs(((j.value ?? 0) * Math.PI) / 180));
            path += ((step * Math.PI) / 180) * Math.min(fromAxis(c, j.axis.at, j.axis.along) + path, out + held);
            held += out;
            p = foot(p, j.axis.at, j.axis.along);
          }
          // Conversion to radians and composition of the rigid moves round at the scale of
          // the angle times its lever arm, and of the coordinates added at each joint.
          const roundoff = path > 0 ? 16 * Number.EPSILON * chainSlots.length * (scale + path) : 0;
          const candidate = path / 2 + roundoff;
          if (candidate > r.missed) r.missed = candidate;
        }
      }
      r.before = corners;
    }
    prev = state;
  }
  if (reach.size === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const missedByBody: Record<string, number> = {};
  const byBody: Record<string, { min: Vec3Tuple; max: Vec3Tuple }> = {};
  let missedMm = 0;
  for (const [id, r] of reach) {
    missedByBody[id] = r.missed;
    missedMm = Math.max(missedMm, r.missed);
    for (let a = 0; a < 3; a++) {
      const grow = r.moves[a] ? r.missed : 0;
      r.min[a] = r.min[a]! - grow;
      r.max[a] = r.max[a]! + grow;
      if (r.min[a]! < min[a]!) min[a] = r.min[a]!;
      if (r.max[a]! > max[a]!) max[a] = r.max[a]!;
    }
    byBody[id] = { min: r.min, max: r.max };
  }
  return { min, max, missedMm, missedByBody, byBody, states: states.length, largestTurnDeg };
}
