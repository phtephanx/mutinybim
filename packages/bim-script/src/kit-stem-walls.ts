import {
  WALL_SUPPORT_KEY, planStemWall, planStemWallPerimeter, planWallAlignment, planWallSupport, wallSupportStatus, isStructuralWall,
  type StemWallInput, type StructuralWallKind, type SupportStatus, type WallAlignment, type WallSupportMode,
} from "@permitzip/bim-pack-structural";
import { unitSystemOf, type BimElement, type Command } from "@permitzip/bim-kernel";
import { onWorkingIfAny } from "./working";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import type { PlanPoint } from "./kit-building";

/**
 * building.stemWall / stemWallRun / setWallSupport / wallSupport: structural concrete walls placed over continuous
 * footings. The wall is the ordinary wall (plans, sections, 3D, joins, openings, takeoff and IFC all come from it) with a
 * structural class, a base on the footing's top and the values the engineer types. The footing is only read, never
 * moved or resized. Nothing is assumed: thickness, and height or top elevation, are always given, and a footing whose
 * direction isn't clear (a pad, a polygon) is refused with the way out.
 */

export interface StemWallSpec {
  /** The continuous footing (its id) the wall stands on. */
  readonly footing: string;
  readonly thickness: Measure;
  /** The wall's height above the footing top. Give this or `topElevation`. */
  readonly height?: Measure;
  /** The top of the wall, as an elevation above the project's zero. Converted to a height over the footing's top. */
  readonly topElevation?: Measure;
  /** Where the wall sits across the footing: `center` (default), or `left` / `right` with that face flush with the footing's edge, looking along the wall (toward +x, or +y for a vertical footing). */
  readonly align?: WallAlignment;
  /**
   * Any distance of the wall's centerline from the footing's centerline, instead of `align`: positive toward the left of the footing's own
   * direction (north of an east-running footing, west of a north-running one), negative to the right, e.g. units.in(2). The whole wall must stay over the footing.
   */
  readonly offset?: Measure;
  /** The wall's two ends when it covers only part of the footing; both must lie over it. Absent: the whole footing. */
  readonly from?: PlanPoint;
  readonly to?: PlanPoint;
  /** `true` (default): the base follows the footing's top. `false`: the wall keeps its own elevation, with the footing recorded. */
  readonly associative?: boolean;
  /** A structural concrete wall (`struct.wall`) instead of a stem wall (`struct.stem_wall`, the default). */
  readonly kind?: StructuralWallKind;
  readonly mark?: string;
  /** The engineer's concrete strength, a stress such as units.of("stress", 4000, "psi"). Stored as given; nothing is checked against it. */
  readonly fc?: Measure;
  /** The engineer's own reinforcement note, as typed. */
  readonly reinforcementNotes?: string;
  readonly label?: string;
  readonly id?: string;
}

export interface StemWallRunSpec extends Omit<StemWallSpec, "footing" | "from" | "to" | "align"> {
  /** The footings in order around the run; neighbours meet at a corner. */
  readonly footings: readonly string[];
  /** Join the last footing back to the first. */
  readonly closed?: boolean;
  readonly align?: WallAlignment;
}

export interface SetWallSupportSpec {
  readonly wall: string;
  /** The footing to stand on; `null` stands the wall free: it stays exactly where it is and records no footing. */
  readonly footing: string | null;
  /** Default associative. */
  readonly associative?: boolean;
}

/** Only the named elements and their own level and type, even on a large campus. */
function elementsFor(ctx: ScriptContext, ids: readonly string[]): Record<string, BimElement> {
  // Start empty and keep element IDs such as "constructor" distinct from inherited keys.
  const out = Object.create(null) as Record<string, BimElement>;
  const read = (id: string) => {
    const el = out[id] ?? ctx.model.find(id);
    if (el) out[id] = el;
    return el;
  };
  for (const id of ids) {
    const el = read(id);
    if (!el) continue;
    if ("typeId" in el && el.typeId && !read(el.typeId)) throw new ScriptRunError(`Read element type ${el.typeId} before checking ${id}.`);
    if ("placement" in el && el.placement && "levelId" in el.placement) read(el.placement.levelId);
  }
  if (Object.values(out).some((el) => el.phaseCreated || el.phaseDemolished)) {
    for (const phase of ctx.model.ofKind("organization")) {
      if (phase.kind === "organization" && phase.entry.type === "phase") out[phase.id] = phase;
    }
  }
  return out;
}

function lengthMm(m: Measure | undefined, what: string, fail: (msg: string) => never): number | undefined {
  if (m === undefined) return undefined;
  if (m.kind !== "length") return fail(`${what} is a length (units.in(10), units.mm(250)); the value given is a ${m.kind}.`);
  return measureIn(m, "mm");
}

function pointMm(p: PlanPoint | undefined, what: string, fail: (msg: string) => never): { x: number; y: number } | undefined {
  if (p === undefined) return undefined;
  return { x: lengthMm(p.x, `${what} x`, fail) as number, y: lengthMm(p.y, `${what} y`, fail) as number };
}

function fcPsi(m: Measure | undefined, fail: (msg: string) => never): number | undefined {
  if (m === undefined) return undefined;
  if (m.kind !== "stress") return fail(`fc is a stress (units.of("stress", 4000, "psi")); the value given is a ${m.kind}.`);
  const v = measureIn(m, "psi");
  if (!(Number.isFinite(v) && v > 0)) return fail("fc must be greater than zero.");
  return Math.round(v * 100) / 100;
}

function inputOf(spec: StemWallSpec | StemWallRunSpec, wallId: string, footingId: string, fail: (msg: string) => never): StemWallInput {
  const fc = fcPsi(spec.fc, fail);
  const height = lengthMm(spec.height, "height", fail);
  const top = lengthMm(spec.topElevation, "topElevation", fail);
  const offset = lengthMm(spec.offset, "offset", fail);
  const from = "from" in spec ? pointMm(spec.from, "from", fail) : undefined;
  const to = "to" in spec ? pointMm(spec.to, "to", fail) : undefined;
  return {
    wallId,
    footingId,
    thicknessMm: lengthMm(spec.thickness, "thickness", fail) as number,
    ...(height !== undefined ? { heightMm: height } : {}),
    ...(top !== undefined ? { topElevationMm: top } : {}),
    ...(spec.align !== undefined ? { alignment: spec.align } : {}),
    ...(offset !== undefined ? { offsetMm: offset } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    mode: spec.associative === false ? "fixed" : "associative",
    ...(spec.kind ? { kind: spec.kind } : {}),
    ...(spec.mark !== undefined ? { mark: spec.mark } : {}),
    ...(fc !== undefined ? { fcPsi: fc } : {}),
    ...(spec.reinforcementNotes !== undefined ? { reinforcementNotes: spec.reinforcementNotes } : {}),
    ...(spec.label !== undefined ? { label: spec.label } : {}),
  };
}

export function stemWall(ctx: ScriptContext, spec: StemWallSpec): string {
  const fail = (m: string): never => {
    throw new ScriptRunError(`building.stemWall: ${m}`);
  };
  const wallId = spec.id ?? ctx.id("stem-wall");
  const elements = elementsFor(ctx, [spec.footing, wallId]);
  const plan = planStemWall(elements, inputOf(spec, wallId, spec.footing, fail), onWorkingIfAny(ctx, unitSystemOf));
  if (!plan.ok) return fail(plan.reason);
  ctx.edit(plan.command as Command);
  return plan.wallId;
}

export function stemWallRun(ctx: ScriptContext, spec: StemWallRunSpec): readonly string[] {
  const fail = (m: string): never => {
    throw new ScriptRunError(`building.stemWallRun: ${m}`);
  };
  const prefix = spec.id ?? ctx.id("stem-wall");
  const elements = elementsFor(ctx, spec.footings);
  const base = inputOf(spec, prefix, spec.footings[0] ?? "", fail);
  const { wallId: _w, footingId: _f, ...rest } = base;
  const plan = planStemWallPerimeter(elements, { ...rest, footingIds: spec.footings, idPrefix: prefix, ...(spec.closed ? { closed: true } : {}) }, onWorkingIfAny(ctx, unitSystemOf));
  if (!plan.ok) return fail(plan.reason);
  const clash = plan.walls.find((w) => ctx.model.find(w.wallId));
  if (clash) return fail(`${clash.wallId} already exists; give the run another id.`);
  for (const w of plan.walls) ctx.edit(w.command as Command);
  return plan.walls.map((w) => w.wallId);
}

export function setWallSupport(ctx: ScriptContext, spec: SetWallSupportSpec): SupportStatus {
  const fail = (m: string): never => {
    throw new ScriptRunError(`building.setWallSupport: ${m}`);
  };
  const elements = elementsFor(ctx, [spec.wall, ...(spec.footing ? [spec.footing] : [])]);
  const mode: WallSupportMode = spec.associative === false ? "fixed" : "associative";
  const plan = planWallSupport(elements, spec.wall, spec.footing, mode);
  if (!plan.ok) return fail(plan.reason);
  for (const command of plan.commands) ctx.edit(command as Command);
  return wallSupport(ctx, spec.wall);
}

/** How a structural wall stands against its footing: `ok`, `moved` (fixed, footing top changed), `stale`, `off_footing`, `broken` (footing deleted), `incompatible`, or `unlinked`; with the reason in words. */
export function wallSupport(ctx: ScriptContext, wallId: string): SupportStatus {
  const wall = ctx.model.find(wallId);
  if (!wall) throw new ScriptRunError(`building.wallSupport: ${wallId} isn't in the model.`);
  if (!isStructuralWall(wall)) throw new ScriptRunError(`building.wallSupport: ${wallId} is not a structural concrete wall or stem wall.`);
  const support = "values" in wall && wall.values ? (wall.values as Record<string, unknown>)[WALL_SUPPORT_KEY] : undefined;
  const elements = elementsFor(ctx, [wallId, ...(typeof support === "string" ? [support] : [])]);
  return wallSupportStatus(elements, wall, onWorkingIfAny(ctx, unitSystemOf));
}

export interface AlignWallSpec {
  readonly wall: string;
  /** `center`, or `left` / `right` with that face flush with the footing's edge. Give this or `offset`. */
  readonly align?: WallAlignment;
  /** Any distance of the wall's centerline from the footing's, positive to the left of the footing's direction (see StemWallSpec.offset). */
  readonly offset?: Measure;
}

/**
 * Move an existing structural wall across its footing to center, to an edge or to any offset that keeps it over the footing. Its
 * length along the footing and its base are kept. Neighbouring walls are not moved, so a corner moved this way is no longer one shared point.
 */
export function alignWall(ctx: ScriptContext, spec: AlignWallSpec): SupportStatus {
  const fail = (m: string): never => {
    throw new ScriptRunError(`building.alignWall: ${m}`);
  };
  const wall = ctx.model.find(spec.wall);
  if (!wall) return fail(`${spec.wall} isn't in the model.`);
  const support = "values" in wall && wall.values ? (wall.values as Record<string, unknown>)[WALL_SUPPORT_KEY] : undefined;
  const elements = elementsFor(ctx, [spec.wall, ...(typeof support === "string" ? [support] : [])]);
  const offset = lengthMm(spec.offset, "offset", fail);
  const plan = planWallAlignment(elements, spec.wall, { ...(spec.align !== undefined ? { alignment: spec.align } : {}), ...(offset !== undefined ? { offsetMm: offset } : {}) }, onWorkingIfAny(ctx, unitSystemOf));
  if (!plan.ok) return fail(plan.reason);
  for (const command of plan.commands) ctx.edit(command as Command);
  return wallSupport(ctx, spec.wall);
}
