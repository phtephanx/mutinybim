import { tracePath, type PathTrace } from "./kit-trace-path";
export type { PathTrace, PathPiece } from "./kit-trace-path";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import {
  asElementId,
  catalogKey,
  collectBranchElements,
  collectRiserElements,
  collectRunElements,
  fittingFamilies,
  isDoubleBranch,
  isPlumbLeg,
  legalRunAngles,
  lengthText,
  linkAdapterId,
  linkDesign,
  planOrthogonalLRoute,
  sub3,
  unitSystemOf,
  reviewRouteSelection,
  routeFittingSlotsFor,
  segmentWidthAxis,
  collectHeightChange,
  type BranchCollection,
  type Command,
  type HeightChangeSet,
  type ConduitType,
  type ElementId,
  type FittingFamily,
  type FittingSlot,
  type LegalRunAngles,
  type PipeMaterial,
  type RunAngleConstraintsInput,
  type RiserCollection,
  type RunCollection,
  type RunDomain,
  type RunSize,
  type RouteReviewInput,
  type SystemLinePattern,
  type SystemLineWeight,
} from "@permitzip/bim-kernel";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { levelOf } from "./levels";
import { runReachability, type ReachableFromOptions, type RunReachability } from "./kit-reachability";
import { onWorking } from "./working";
import { partTypeRef } from "./part-type-ref";

/**
 * `routes`: the kit's route helpers. Each one builds the kernel's own
 * `route_run` command and sends it through `ctx.edit`, so the kernel routes
 * it (fittings, branches, rises and drops) and every refusal is the kernel's
 * sentence ("Step 2 (route_run) was refused: Leg 1 would be 120 mm; …").
 * Positions and sizes are measures from the shared unit library. System
 * kinds, sizes and connector ids are the script's: nothing here names a trade.
 */

type RouteRun = Extract<Command, { type: "route_run" }>;
type Endpoint = NonNullable<RouteRun["from"]>;

export interface RoutePoint {
  readonly x: Measure;
  readonly y: Measure;
  /** Change the run's centreline height here (a rise or drop), above the route's level. */
  readonly height?: Measure;
}

export interface RouteSpec {
  /** The level the route is drawn on (its id). */
  readonly level: string;
  readonly domain: RouteRun["domain"];
  readonly size: RunSize;
  /** The run's system; created with this kind and name when the model doesn't have it. */
  readonly system: RouteRun["system"];
  /** Explicit outside wrap or inside liner. Pass null to model bare duct/pipe with no system-default insulation. */
  readonly insulation?: RouteRun["insulation"] | null;
  /** Centreline height above the level. Absent: the height of what the route starts or ends on. */
  readonly height?: Measure;
  /** For a side `run_branch` on a level trunk, the point at that end must be on the trunk in plan. */
  readonly points: readonly RoutePoint[];
  readonly from?: Endpoint;
  readonly to?: Endpoint;
  readonly riseStyle?: RouteRun["riseStyle"];
  /**
   * At a vertical pipe or round duct end, omit height or match its height for a turn right on the end.
   * Starting on a straight piece's open end (`from: routes.atRunEnd(…)`), a first leg that turns gets its
   * elbow right on that end, with no straight piece first. The kernel refuses a turn it can't make there
   * and says why (for example a piece too short for the elbow, a size change, or a rectangular duct turning
   * up or down). No effect on any other start. Absent: the first leg has to leave the end straight out,
   * and a turning one is refused.
   */
  readonly turnAtStart?: boolean;
  readonly capEnd?: boolean;
  readonly zone?: string;
  /**
   * A family per slot over the system's defaults: `{ elbow_round: { family: "duct.elbow.round_smooth", params: { r_over_w: 1 } } }`.
   * A family's id alone is shorthand for `{ family }` (its parameters at their defaults): `{ elbow_round: "duct.elbow.round_smooth" }`.
   * `{ transition: { family: "duct.transition.eccentric", params: { flat: "top" } } }` where a duct continues at a new size keeps
   * that side flat (read looking from the duct already there into the new one) and puts the new run on the shifted centreline.
   */
  readonly fittings?: RouteFittingsSpec;
  /**
   * Gravity drains and vents: the fall of level legs (`{ rise: units.in(0.25), per: units.ft(1) }` is 1/4 in per foot).
   * Absent: a drain takes the system's minimum for the size (the kernel's slope rule); a vent stays level.
   * A vent given a slope falls back toward the drainage end (IPC 905.2): into the trunk for a branch, else as `flow` says.
   * Refused on water, gas, duct and conduit, which run as drawn.
   */
  readonly slope?: Slope;
  /** Gravity drains and graded vents: which way it falls. Absent: into the trunk for a branch, else from the first point to the last. A vent needs `slope` with it. */
  readonly flow?: RouteRun["flow"];
  /**
   * Pressurized / lifted run on a gravity system (e.g. pump discharge rising to an overhead main):
   * skips gravity slope pitching and stamps `flow.pumped: true` on generated segments.
   * Absent: auto-detected when starting from a pumped discharge or continuing a pumped run.
   */
  readonly pumped?: boolean;
  /** New element ids start with this; absent: a fresh id from the run's seed (`ctx.id("run")`). */
  readonly id?: string;
}

/** A fall as a rise over a run, both lengths. */
export interface Slope {
  readonly rise: Measure;
  readonly per: Measure;
}

/** A slope in inches per foot, the kernel's stored form. */
export function slopeInPerFt(slope: Slope): number {
  const per = mm(slope.per, "Slope run");
  if (per <= 0) throw new Error("A slope's run (per) must be longer than zero.");
  return Math.round((mm(slope.rise, "Slope rise") / 25.4 / (per / 304.8)) * 1e6) / 1e6;
}

/** What a helper routed: its id prefix and the kernel's ids for its pieces. */
/** One fitting hosted on a straight piece (`routes.hostedOn`). */
export interface HostedFittingInfo {
  readonly id: string;
  readonly family: string | null;
  readonly label: string;
  /** Distance along the piece from its start, mm. */
  readonly stationMm: number;
  /** Two branches from opposite sides at one point (`branch` and `branch_2`). */
  readonly double: boolean;
  readonly openings: readonly { readonly port: string; readonly joinedTo: { readonly elementId: string; readonly port: string } | null }[];
}

/** A straight piece's cross-section as the model draws it (`routes.section`). */
export interface RunSectionRead {
  readonly segmentId: string;
  readonly size: RunSize;
  /** The piece stands plumb (a riser or a drop), so its width has no level of its own. */
  readonly plumb: boolean;
  /** Unit direction its width lies along, on the model's axes. A round section has one too; it means nothing there. */
  readonly widthAxis: { readonly x: number; readonly y: number; readonly z: number };
  /** Unit direction its height (depth) lies along, square to the width and to the piece. */
  readonly heightAxis: { readonly x: number; readonly y: number; readonly z: number };
}

export interface RouteHandle {
  readonly prefix: string;
  /** The kernel names segments `<prefix>-s1`, `-s2`, …: the first one is the start of the run. */
  segment(n: number): string;
  /** The command as sent. */
  readonly command: RouteRun;
}

function mm(m: Measure, what: string): number {
  if (m.kind !== "length") throw new Error(`${what} is a length; the value given is a ${m.kind}.`);
  return Math.round(measureIn(m, "mm") * 1000) / 1000;
}

/** A route's `fittings` as a script writes them: per slot, `{ family, params? }`, or the family's id alone. */
export type RouteFittingsSpec = Partial<Record<FittingSlot, NonNullable<RouteRun["fittings"]>[FittingSlot] | string>>;

/**
 * The route command's `fittings`: a family id given alone becomes `{ family }` (the shorthand the refusals used to
 * print, and what agents send), so it routes rather than being refused as "expected object, received string".
 */
function routeFittings(fittings: RouteFittingsSpec): RouteRun["fittings"] {
  return Object.fromEntries(Object.entries(fittings).map(([slot, choice]) => [slot, typeof choice === "string" ? { family: choice } : choice])) as RouteRun["fittings"];
}

function command(ctx: ScriptContext, spec: RouteSpec, overrides: Partial<RouteRun> = {}): RouteRun {
  return {
    type: "route_run",
    idPrefix: spec.id ?? ctx.id("run"),
    levelId: levelOf(ctx, spec.level),
    domain: spec.domain,
    size: spec.size,
    system: spec.system,
    ...(spec.insulation !== undefined ? { insulation: spec.insulation } : {}),
    points: spec.points.map((p, i) => ({ x: mm(p.x, `Point ${i + 1} x`), y: mm(p.y, `Point ${i + 1} y`), ...(p.height ? { elevationMm: mm(p.height, `Point ${i + 1} height`) } : {}) })),
    ...(spec.height ? { elevationMm: mm(spec.height, "Height") } : {}),
    ...(spec.from ? { from: spec.from } : {}),
    ...(spec.to ? { to: spec.to } : {}),
    ...(spec.riseStyle ? { riseStyle: spec.riseStyle } : {}),
    ...(spec.turnAtStart ? { turnAtStart: true } : {}),
    ...(spec.capEnd ? { capEnd: true } : {}),
    ...(spec.zone ? { zone: spec.zone } : {}),
    ...(spec.fittings ? { fittings: routeFittings(spec.fittings) } : {}),
    ...(spec.slope ? { slopeInPerFt: slopeInPerFt(spec.slope) } : {}),
    ...(spec.flow ? { flow: spec.flow } : {}),
    ...(spec.pumped !== undefined ? { pumped: spec.pumped } : {}),
    ...overrides,
  };
}

/**
 * A vertical riser's top, for `routes.branch({ face: "top" })`: which end is
 * higher, and the two-way elbow there when the riser turns into a branch.
 * Null when the trunk isn't a vertical straight piece the script can see (the
 * kernel then decides, as for any trunk). Refuses in words when the top is
 * something a run can't go on up out of.
 */
function topOfRiser(ctx: ScriptContext, trunkId: string): { port: "start" | "end"; elbow: { id: string; port: string } | null } | null {
  const seg = ctx.model.find(trunkId);
  if (seg?.kind !== "run_segment") return null;
  if (!isPlumbLeg(sub3(seg.end, seg.start))) return null;
  const port = seg.end.z > seg.start.z ? "end" : "start";
  const link = seg.links[port];
  if (!link) return { port, elbow: null };
  const at = ctx.model.find(link.elementId);
  const elbow = at?.kind === "run_fitting" && at.fittingType === "elbow" && !at.host && at.ports.length === 2 ? at : null;
  if (!elbow) {
    const what = at?.kind === "run_fitting" ? `a ${at.fittingType}` : at?.kind === "run_segment" ? "another straight piece" : at?.kind === "part" ? "a part's connector" : "something the script can't read";
    throw new Error(`The top of ${trunkId} joins ${what}, so a run can't go on up out of it: only an open top or a two-way elbow (the riser turning into its branch) can`);
  }
  const through = elbow.ports.find((p) => p.link?.elementId === seg.id);
  if (!through) throw new Error(`The elbow ${elbow.id} on top of ${trunkId} isn't joined to it`);
  return { port, elbow: { id: elbow.id, port: through.id } };
}

function handle(cmd: RouteRun): RouteHandle {
  return { prefix: cmd.idPrefix, segment: (n) => `${cmd.idPrefix}-s${n}`, command: cmd };
}

function send(ctx: ScriptContext, cmd: RouteRun): RouteHandle {
  ctx.edit(cmd);
  return handle(cmd);
}

/** A duct bank: conduits of one size in rows and columns, routed side by side along one centreline. */
export interface DuctBankSpec {
  /** The level the bank is drawn on (its id); a buried bank's `height` is below it. */
  readonly level: string;
  /** Every way's size: `routes.conduit(units.in(4), "pvc")`. */
  readonly size: RunSize;
  readonly system: RouteRun["system"];
  /** Rows (stacked, row 1 on top) and columns (side by side, column 1 on the left looking along the route). */
  readonly rows: number;
  readonly columns: number;
  /** Centre to centre, between rows and between columns. */
  readonly spacing: Measure;
  /** Height of the bank's centre above the level (negative: below it). */
  readonly height: Measure;
  /** The bank's centreline in plan, level from end to end; the kernel bends every way at each turn. */
  readonly points: readonly { readonly x: Measure; readonly y: Measure }[];
  /** Cap the far end of every way (spares). */
  readonly capEnds?: boolean;
  readonly zone?: string;
  /** As `routes.along`'s: a family per slot, or its id alone as shorthand for `{ family }`. */
  readonly fittings?: RouteFittingsSpec;
  /** New ids start with this; each way is `<id>-r<row>c<col>`. */
  readonly id?: string;
}

/** What `routes.ductBank` routed: each way's handle (row by row) and the bank's outline across. */
export interface DuctBankHandle {
  readonly prefix: string;
  readonly ways: readonly (RouteHandle & { readonly row: number; readonly column: number })[];
  /** Outside width and height of the conduits as laid (centre spacing plus one outside diameter), before any concrete encasement. */
  readonly width: Measure;
  readonly depth: Measure;
}

/** Spacing needs the product envelope. Nominal trade size alone cannot establish clearance. */
function conduitOdMm(ctx: ScriptContext, size: RunSize): number {
  if (size.shape !== "conduit") throw new ScriptRunError("A duct bank is made of conduit: give `size: routes.conduit(units.in(4), \"pvc\")`.");
  const got = ctx.read<{ products?: readonly { type: string; ductBank: boolean; sizes: readonly { tradeSizeMm: number; outsideDiameterMm: number | null }[] }[]; refused?: string }>("electrical.conduit_products", { type: size.conduitType });
  const product = got.products?.find((p) => p.type === size.conduitType);
  if (product && !product.ductBank) throw new ScriptRunError(`${size.conduitType.toUpperCase()} isn't laid in duct banks; use rigid conduit (PVC, RMC or IMC).`);
  const row = product?.sizes.find((r) => Math.abs(r.tradeSizeMm - size.tradeSizeMm) < 0.5);
  const od = row?.outsideDiameterMm;
  if (od == null || !Number.isFinite(od) || od <= 0) {
    throw new ScriptRunError(got.refused ?? `No outside diameter for this ${size.conduitType.toUpperCase()} trade size. Choose a tabulated rigid conduit size before spacing a duct bank`);
  }
  return od;
}

/** `pts` offset `by` mm to the left of travel, square to each leg, mitred at the turns. */
function offsetPolyline(pts: readonly { x: number; y: number }[], by: number): { x: number; y: number }[] {
  if (Math.abs(by) < 1e-9) return pts.map((p) => ({ ...p }));
  const dirs: { x: number; y: number }[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1e-6) throw new ScriptRunError(`Duct bank points ${i + 1} and ${i + 2} are the same point.`);
    dirs.push({ x: (b.x - a.x) / l, y: (b.y - a.y) / l });
  }
  const left = (d: { x: number; y: number }) => ({ x: -d.y, y: d.x });
  return pts.map((p, i) => {
    const before = dirs[i - 1];
    const after = dirs[i];
    if (!before || !after) {
      const n = left((before ?? after)!);
      return { x: p.x + n.x * by, y: p.y + n.y * by };
    }
    const n1 = left(before);
    const n2 = left(after);
    const m = { x: n1.x + n2.x, y: n1.y + n2.y };
    const ml = Math.hypot(m.x, m.y);
    if (ml < 1e-6) throw new ScriptRunError(`The duct bank doubles back at point ${i + 1}.`);
    const cos = (m.x * n1.x + m.y * n1.y) / ml;
    return { x: p.x + (m.x / ml) * (by / cos), y: p.y + (m.y / ml) * (by / cos) };
  });
}

function levelHeightMm(ctx: ScriptContext, levelId: string): number {
  const level = ctx.model.get(levelOf(ctx, levelId));
  const h = level.kind === "level" ? Reflect.get(level, "elevationMm") : undefined;
  if (typeof h !== "number") throw new Error(`${levelId} isn't a level, so a route can't drop to it.`);
  return h;
}

const ROUTE_OPTIONS = knownOptionKeys<RouteSpec>({
  level: true, domain: true, size: true, system: true, insulation: true, height: true, points: true,
  from: true, to: true, riseStyle: true, capEnd: true, zone: true, fittings: true,
  slope: true, flow: true, pumped: true, turnAtStart: true, id: true,
});

export interface TrimExtendRunsOptions {
  /** `axis`: `primaryId` (a riser, a stack, any straight piece) grows or shrinks along its own axis. */
  readonly mode: "corner" | "single" | "multiple" | "axis";
  readonly primaryId: string;
  /** `corner` / `single` / `multiple`: the runs that move. `axis` takes none. */
  readonly targetIds?: readonly string[];
  readonly keepSide?: "auto" | "start" | "end";
  /** `axis`: the end that moves (`top` / `bottom` on a run that isn't level). Absent: the capped end, else the open one. */
  readonly end?: "start" | "end" | "top" | "bottom";
  /** `axis`: where the moved end goes, as a height above the run's level. */
  readonly toHeight?: Measure;
  /** `axis`: how far the moved end goes: positive extends, negative trims. */
  readonly by?: Measure;
  /** `axis`: trim back to this takeoff (tee, wye, tap) hosted on the run. */
  readonly toFitting?: string;
  /** `axis` with `toFitting`: `elbow` (the takeoff becomes an elbow, with a reducer on a smaller branch), `cap` (keep it, plug the run just past it), or `auto` (default: an elbow where one fits; for a smaller branch only on drainage and vent systems; else the cap). */
  readonly closeWith?: "auto" | "elbow" | "cap";
  /** `axis` with `toHeight` or `by`: cap the moved end when it is open (a cap already there moves with it). `by: 0` caps it where it is. */
  readonly cap?: boolean;
  readonly id?: string;
}

const TRIM_EXTEND_OPTIONS = knownOptionKeys<TrimExtendRunsOptions>({
  mode: true, primaryId: true, targetIds: true, keepSide: true, end: true, toHeight: true, by: true, toFitting: true, closeWith: true, cap: true, id: true,
});

export interface CapEndOptions {
  /** The open end to cap: `routes.atRunEnd(pieceId, "start" | "end" | "top" | "bottom")`. */
  readonly at: Endpoint;
  /** Id prefix for the new cap. */
  readonly id?: string;
}

const CAP_END_OPTIONS = knownOptionKeys<CapEndOptions>({ at: true, id: true });
const CAP_END_PORTS: ReadonlySet<string> = new Set(["start", "end", "top", "bottom"]);

export interface ResizeRunsOptions {
  /** The straight pieces that take the new size (a run's `segment(n)` ids). */
  readonly segments: readonly string[];
  readonly size: RunSize;
  /**
   * With one segment: only the stretch between these distances from its start.
   * Taps and wyes on the segment stay where they are, each on the piece that
   * holds it. An end that lands on a tap (within its end clearance) moves just
   * clear of it so the tap stays on the larger main: past the tap when the new
   * size is smaller, over it when larger. The preview reports
   * "stretch end moved off a tap" with where it went.
   */
  readonly from?: Measure;
  readonly to?: Measure;
  /**
   * The transition placed where a neighbour keeps its size; absent: the system's default.
   * An eccentric one (`{ family: "duct.transition.eccentric", params: { flat: "top" } }`) keeps one side flat:
   * `flat` is read looking from the piece that keeps its size into the resized one, and the resized pieces move
   * onto the reducer's shifted centreline with what is joined to them (flat on top keeps the top of duct level).
   */
  readonly transition?: Extract<Command, { type: "resize_stretch" }>["transition"];
  /** Pipe: slide hosted fittings (branch tees and wyes, valves, cleanouts) the least they need to clear the fittings beside them at the new size. */
  readonly slideHosted?: boolean;
  /**
   * Swap the part at the end of the resized run for another type in the same
   * edit: a grille or diffuser whose neck takes the new size. The part keeps
   * its place, mark and connection, and no transition is placed. `type` is a
   * type id in the model, the starter library or the firm library. Refused
   * when the part isn't on a resized piece, or the new neck still doesn't fit.
   */
  readonly retypeEnd?: { readonly part: string; readonly type: string };
  readonly id?: string;
}

const RESIZE_OPTIONS = knownOptionKeys<ResizeRunsOptions>({
  segments: true, size: true, from: true, to: true, transition: true, slideHosted: true, retypeEnd: true, id: true,
});

export interface SlopeRunOptions {
  /**
   * Straight pieces of one run in the order it drains: the first meets the stack, drain or trunk it
   * drains into, each next one joins the one before. Plumb pieces between them are passed over (they
   * stretch as the level pieces either side of them move).
   */
  readonly segments: readonly string[];
  /** The fall: `{ rise: units.in(0.125), per: units.ft(1) }` is 1/8 in per foot, `{ rise: units.mm(1), per: units.mm(100) }` is 1%. */
  readonly slope: Slope;
  /** Which end of the first piece is its low (downstream) end. Absent: the way it already slopes, else the end that meets a trunk or fixture, else its start. */
  readonly toward?: "start" | "end";
  /**
   * Which end of each piece holds its height: `downstream` (default: the end at the stack or drain stays,
   * the far end rises) or `upstream` (the far end stays, the drainage end drops).
   */
  readonly keep?: "downstream" | "upstream";
}

const SLOPE_OPTIONS = knownOptionKeys<SlopeRunOptions>({ segments: true, slope: true, toward: true, keep: true });

export interface AlignElementsOptions {
  readonly referenceId: string;
  readonly elementIds: readonly string[];
  readonly axis?: "center" | "x" | "y" | "elevation";
}

const ALIGN_OPTIONS = knownOptionKeys<AlignElementsOptions>({
  referenceId: true, elementIds: true, axis: true,
});

/** A riser (a stack, a duct riser) named by any one piece of it: a plumb piece, a takeoff on one, a stub off one, or the route that drew it. */
export type RiserRef = string | RouteHandle;

export interface MoveRiserSpec {
  readonly riser: RiserRef;
  /** Where the riser's centreline goes, in plan. Give this or `by`. */
  readonly to?: { readonly x: Measure; readonly y: Measure };
  /** How far to move it, in plan. Give this or `to`. */
  readonly by?: { readonly x: Measure; readonly y: Measure };
}

export interface MovedRiser extends RiserCollection {
  /** What the move named (`elementIds`); empty when the riser was already there. */
  readonly movedIds: readonly ElementId[];
  /** The move in plan, mm. */
  readonly delta: { readonly x: number; readonly y: number };
}

const MOVE_RISER_OPTIONS = knownOptionKeys<MoveRiserSpec>({ riser: true, to: true, by: true });

export interface ChangeHeightSpec {
  /**
   * The runs to raise or lower (run segment ids; fittings and parts may be named too). Their fittings and taps go
   * with them, and so do the parts whose every connector joins something that moves.
   */
  readonly ids?: readonly string[];
  /** Also every run segment, run fitting and part the script reads or made whose id starts with one of these (`"sa-3c-"`). */
  readonly prefixes?: readonly string[];
  /** How far: positive raises, negative lowers (`units.mm(-250)`, `units.in(-10)`). */
  readonly by: Measure;
}

export interface ChangedHeight extends HeightChangeSet {
  /** The change in height applied, mm (0 when `by` was 0 and nothing moved). */
  readonly by: number;
}

const CHANGE_HEIGHT_OPTIONS = knownOptionKeys<ChangeHeightSpec>({ ids: true, prefixes: true, by: true });
const HEIGHT_KINDS: ReadonlySet<string> = new Set(["run_segment", "run_fitting", "part"]);
/** `move_elements` takes at most this many ids in one edit. */
const MAX_HEIGHT_CHANGE_IDS = 500;

function riserSeed(ctx: ScriptContext, ref: RiserRef, helper: string): RiserCollection {
  const collected = onWorking(ctx, helper, (m) => {
    if (typeof ref === "string") return collectRiserElements(m.elements, asElementId(ref));
    // A route's pieces are numbered from its start; the plumb one may not be the first.
    for (let n = 1; m.elements[ref.segment(n)]; n++) {
      const found = collectRiserElements(m.elements, asElementId(ref.segment(n)));
      if (found.elementIds.length > 0) return found;
    }
    return collectRiserElements(m.elements, asElementId(ref.segment(1)));
  });
  if (collected.elementIds.length === 0) {
    throw new ScriptRunError(
      `${helper} found no plumb run at ${typeof ref === "string" ? ref : ref.prefix}. Name a piece that runs straight up and down, a takeoff on it or a stub off it, and make sure \`run_segment\` and \`run_fitting\` are in \`reads.kinds\`.`,
    );
  }
  return collected;
}

function serviceLink(ctx: ScriptContext, linkId: string) {
  const link = ctx.model.get(linkId);
  if (link.kind !== "service_link") throw new ScriptRunError(`Expected a service link ID, got ${link.kind} ${linkId}.`);
  return link;
}

export const routes = {
  /**
   * Every part, segment and fitting reachable from `seeds`, and the segments
   * and fittings (of `system`, when given) none of them reaches. The walk
   * follows `part.links`, `run_fitting.ports[].link`, `run_fitting.host` and
   * `run_segment.links` / `branches` both ways, so equipment joined to a run
   * through a fitting port counts as connected. Reads: `part`, `run_segment`,
   * `run_fitting` (and `mep_system` to name a system).
   */
  reachableFrom(ctx: ScriptContext, options: ReachableFromOptions): RunReachability {
    return onWorking(ctx, "routes.reachableFrom", (model) => runReachability(model, options));
  },
  /** Declare the segment a placed saddle, hanger or rack supports. Null clears it. */
  setSupport(ctx: ScriptContext, partId: string, segmentId: string | null): void {
    ctx.edit({ type: "set_run_support", partId, segmentId });
  },
  /** Read the declared run id, even when the target is outside this read. */
  supportedRun(ctx: ScriptContext, partId: string): string | null {
    const part = ctx.model.get(partId);
    if (part.kind !== "part") throw new ScriptRunError(`Expected a support part ID, got ${part.kind} ${partId}.`);
    return part.supportedRunId ?? null;
  },
  /** Replace a service link's physical segment list. An empty list clears the assignment. */
  assignServiceRuns(ctx: ScriptContext, linkId: string, segmentIds: readonly string[]): void {
    ctx.edit({ type: "edit_service_link", linkId, realizedBy: [...segmentIds] });
  },
  /** Read the current assignment, including this script's edits. A partial route may be assigned. */
  serviceRuns(ctx: ScriptContext, linkId: string): readonly string[] {
    return [...(serviceLink(ctx, linkId).realizedBy ?? [])];
  },
  /** Trace the physical centerline of an ordered series of runs including their radius elbows. */
  tracePath(ctx: ScriptContext, segmentIds: readonly string[]): PathTrace {
    return onWorking(ctx, "routes.tracePath", model => tracePath(ctx, model, segmentIds));
  },
  /** Compare service catalogue names with the same rules as the model. */
  catalogKey,
  /** Read only the active adapter's design, applying the kernel's legacy fallback. */
  serviceDesign(ctx: ScriptContext, linkId: string, adapter: string): unknown {
    const link = serviceLink(ctx, linkId);
    return linkAdapterId(link) === adapter ? linkDesign(link, adapter) : undefined;
  },
  /** Review the selected native graph without modifying it or assuming its open ends are faults. */
  reviewSelection(ctx: ScriptContext, input: RouteReviewInput) {
    return onWorking(ctx, "routes.reviewSelection", (model) => reviewRouteSelection(model, input, (id) => { ctx.model.get(id); }));
  },
  /**
   * The fitting library routing places (the model's add-ons' families
   * included): each family's id, what it fits, its shapes and parameters, and
   * for pipe its services, joints and take-out. Use the id in `swap_fitting`
   * or a system's design.
   */
  fittingTypes(ctx: ScriptContext, filter: { readonly domain?: RunDomain; readonly service?: "water" | "drainage" | "vent" | "gas" } = {}): readonly FittingFamily[] {
    return onWorking(ctx, "routes.fittingTypes", () => fittingFamilies().filter((f) => (!filter.domain || f.domain === filter.domain) && (!filter.service || (f.pipe?.services ?? []).includes(filter.service))));
  },
  /**
   * The `fittings` slots a route of `domain` on a system of `systemKind` fills,
   * so a script names one the kernel will use (#1253): duct and conduit turns
   * fill `elbow_round` / `elbow_rect` / `elbow_oval`; pressure pipe
   * `pipe_elbow_90` / `pipe_elbow_45`; a gravity drain chooses each turn by
   * which way the flow changes direction (`drain_turn_vh` is a vertical drop
   * turning level, the turn under a floor outlet). `route_run` refuses a slot
   * not listed here; on a drain `pipe_elbow_90` and `pipe_elbow_45` still name
   * one family for every turn it is made for.
   */
  fittingSlots(ctx: ScriptContext, spec: { readonly domain: RunDomain; readonly systemKind: string }): readonly FittingSlot[] {
    return onWorking(ctx, "routes.fittingSlots", () => routeFittingSlotsFor(spec.domain, spec.systemKind as Parameters<typeof routeFittingSlotsFor>[1]));
  },
  /**
   * The fittings hosted on a straight piece (branch tees and wyes, valves,
   * cleanouts), in order along it from its start: each one's id, family,
   * label, station (mm from the piece's start) and openings with what each
   * is joined to. A double fitting (`double: true`: a double sanitary tee,
   * double fixture fitting, double wye or cross) has two openings,
   * `branch` and `branch_2`, on opposite sides at one station: `routes.branch`
   * makes one when a second branch arrives opposite the first at the same point.
   */
  hostedOn(ctx: ScriptContext, segmentId: string): readonly HostedFittingInfo[] {
    return onWorking(ctx, "routes.hostedOn", (model) => {
      const seg = model.elements[segmentId];
      if (seg?.kind !== "run_segment") throw new ScriptRunError(`routes.hostedOn: ${segmentId} is not a straight piece of a run`);
      const out: HostedFittingInfo[] = [];
      for (const id of seg.branches) {
        const f = model.elements[id];
        if (f?.kind !== "run_fitting" || !f.host) continue;
        out.push({
          id: f.id,
          family: f.family ?? null,
          label: f.label,
          stationMm: f.host.s,
          double: isDoubleBranch(f),
          openings: f.ports.map((p) => ({ port: p.id, joinedTo: p.link ? { elementId: p.link.elementId, port: p.link.port } : null })),
        });
      }
      return out.sort((a, b) => a.stationMm - b.stationMm || (a.id < b.id ? -1 : 1));
    });
  },
  /**
   * Which way a straight piece's cross-section lies, as every view draws it
   * (3D, plan, sections, clash checks, exports): its size and the unit
   * directions of its width and height. A level or sloped piece carries its
   * width level and square to travel. A plumb piece (a riser, a drop) takes
   * its width from the run it continues or the elbow that turns into it;
   * where neither decides, from the rectangular opening of the part it
   * reaches (a drop straight out of a unit into the piece below lies on the
   * openings: `parts.connectorAt(...).widthAxis`); else north-south. Reads
   * `run_segment`, `run_fitting`, `part` and `part_type`, and sees the
   * script's own edits.
   */
  section(ctx: ScriptContext, segmentId: string): RunSectionRead {
    return onWorking(ctx, "routes.section", (model) => {
      const seg = model.elements[segmentId];
      if (seg?.kind !== "run_segment") throw new ScriptRunError(`routes.section: ${segmentId} is not a straight piece of a run`);
      const along = sub3(seg.end, seg.start);
      const length = Math.hypot(along.x, along.y, along.z);
      if (!(length > 0)) throw new ScriptRunError(`routes.section: ${segmentId} has no length, so its section faces no way`);
      const t = { x: along.x / length, y: along.y / length, z: along.z / length };
      const w = segmentWidthAxis(model.elements, seg);
      const tidy = (n: number) => Math.round(n * 1e6) / 1e6 + 0;
      const axis = (v: { x: number; y: number; z: number }) => ({ x: tidy(v.x), y: tidy(v.y), z: tidy(v.z) });
      return {
        segmentId: seg.id,
        size: seg.size,
        plumb: isPlumbLeg(along),
        widthAxis: axis(w),
        heightAxis: axis({ x: t.y * w.z - t.z * w.y, y: t.z * w.x - t.x * w.z, z: t.x * w.y - t.y * w.x }),
      };
    });
  },
  /** Sizes as the kernel stores them. */
  rect: (width: Measure, height: Measure): RunSize => ({ shape: "rect", width: mm(width, "Width"), height: mm(height, "Height") }),
  openRect: (width: Measure, height: Measure, wall: Measure): RunSize => ({
    shape: "rect", width: mm(width, "Width"), height: mm(height, "Height"), openWallMm: mm(wall, "Wall thickness"),
  }),
  round: (diameter: Measure): RunSize => ({ shape: "round", diameter: mm(diameter, "Diameter") }),
  oval: (width: Measure, height: Measure): RunSize => ({ shape: "oval", width: mm(width, "Width"), height: mm(height, "Height") }),
  pipe: (nominal: Measure, material: PipeMaterial): RunSize => ({ shape: "pipe", nominalMm: mm(nominal, "Nominal size"), material }),
  /** Conduit by trade size and type: `routes.conduit(units.in(0.75), "emt")`. The Electrical add-on refuses a size the type isn't listed in. */
  conduit: (tradeSize: Measure, type: ConduitType): RunSize => ({ shape: "conduit", tradeSizeMm: mm(tradeSize, "Trade size"), conduitType: type }),

  /** Route ends. */
  atConnector: (partId: string, connectorId: string): Endpoint => ({ kind: "part", partId, connectorId }),
  atRunEnd: (elementId: string, port: "start" | "end" | string): Endpoint => ({ kind: "run_end", elementId, port }),

  /** A run through the points in order (the kernel puts elbows at the turns); `slope` makes a drain or a vent fall along it. */
  along(ctx: ScriptContext, spec: RouteSpec): RouteHandle {
    assertKnownOptions(spec, ROUTE_OPTIONS, "routes.along");
    return send(ctx, command(ctx, spec));
  },

  /**
   * The kernel places a tap, tee or wye where the branch leaves the trunk.
   * For a side branch on a level trunk, put the first point on the trunk in plan.
   * Off a vertical riser, a side branch that ends on `to` (a fixture's waste)
   * takes that connector's height when `height` is left out, and a drain's
   * fall slides its tee down the riser; with no `to`, give `height`.
   * The connector tolerance applies at the trunk's edges, or at its centreline
   * for single-line pipe. `face` top or bottom leaves a level trunk straight up
   * or down — pass `height` below/above the face plus horizontal waypoints to
   * drop/rise and turn with a 90° elbow, or omit `points` when dropping/rising
   * straight into a vertically aligned connector. Pass `offset` with `face` to
   * shift the tap across the trunk face from its centreline. On a pipe side
   * branch, `angleDeg` selects a 45° lateral or a square takeoff. A pipe branch
   * that leaves the opposite side of the trunk at the same point as an existing
   * single tee or wye (back-to-back fixtures on one stack) joins it: the one
   * fitting becomes its double (double sanitary tee, double wye, double
   * combination wye, cross), or the double named in `fittings` (e.g.
   * `{ drain_branch_hv: { family: "dwv.double_fixture_fitting" } }`; the add-on's
   * default for two water closets). Pass `fittings`
   * (e.g. `{ branch_rect: { family: "duct.tee.rect_vanes" } }`, `"duct.tee.bullhead"`,
   * `"duct.wye.pants"`, `"duct.tee.rect"`) to pick a specific SMACNA takeoff family.
   * A branch is on its trunk's system unless an add-on lets the branch's service
   * leave the trunk's (`SERVICE_BRANCH_POINT`): a vent run may leave a sanitary, grease waste or
   * indirect waste pipe (an air admittance valve on its trap arm).
   *
   * `face: "top"` on a vertical riser goes on up out of its top, straight into
   * `to` directly above it (no points): from an open top as `routes.along`
   * does; from a top elbow (the riser turning into a trap arm) by first making
   * that elbow the system's tee (`elbow_to_tee`, the riser running on just past
   * the branch), then rising straight up, through a reducer where the sizes
   * differ. The script reads `run_segment` and `run_fitting` to see the riser.
   */
  branch(
    ctx: ScriptContext,
    spec: Omit<RouteSpec, "points" | "turnAtStart"> & {
      readonly trunk: string;
      readonly face?: "top" | "bottom";
      readonly offset?: Measure;
      readonly angleDeg?: 45 | 90;
      readonly points?: readonly RoutePoint[];
    },
  ): RouteHandle {
    // A branch starts on its trunk, never on a run end, so turnAtStart never applies (a spread RouteSpec may still carry it).
    const { turnAtStart: _never, offset, angleDeg, ...rest } = spec as typeof spec & { readonly turnAtStart?: boolean };
    const t = offset !== undefined ? mm(offset, "Face offset") : undefined;
    const riserTop = spec.face === "top" ? topOfRiser(ctx, spec.trunk) : null;
    if (riserTop) {
      if (!spec.to) throw new Error(`${spec.trunk} runs straight up and down: going on up out of its top needs \`to\`, the connector or open end directly above it`);
      if ((spec.points?.length ?? 0) > 0 || t !== undefined || angleDeg !== undefined) throw new Error(`Out of the top of the vertical ${spec.trunk} the run rises straight into \`to\`: leave out points, offset and angleDeg`);
      const { height: _h, ...up } = rest;
      const cmd = command(ctx, { ...up, points: [] }, { from: { kind: "run_end", elementId: spec.trunk, port: riserTop.port } });
      if (riserTop.elbow) ctx.edit({ type: "elbow_to_tee", fittingId: riserTop.elbow.id, through: riserTop.elbow.port, idPrefix: `${cmd.idPrefix}-t`, runOn: "shortest" });
      return send(ctx, cmd);
    }
    return send(
      ctx,
      command(ctx, { ...rest, points: spec.points ?? [] }, {
        from: {
          kind: "run_branch",
          segmentId: spec.trunk,
          ...(spec.face ? { face: spec.face } : {}),
          ...(t !== undefined && Math.abs(t) >= 1 ? { t } : {}),
          ...(angleDeg !== undefined ? { angleDeg } : {}),
        },
      }),
    );
  },

  /**
   * Give straight pieces of a run a new size in one edit (`resize_stretch`): the
   * elbows between them follow and a transition is placed where a neighbour
   * keeps its size. When a hosted pipe fitting would end up too close to the
   * fitting beside it, the edit is refused and says which fitting to slide,
   * which way and how far; `slideHosted: true` slides it that distance, with
   * its branch following, and refuses when the branch runs straight to a fixture.
   * `retypeEnd: { part, type }` swaps the terminal at the run's end for a type
   * whose neck takes the new size, in the same edit, with no transition.
   */
  resize(ctx: ScriptContext, opts: ResizeRunsOptions): void {
    assertKnownOptions(opts, RESIZE_OPTIONS, "routes.resize");
    const retype = opts.retypeEnd;
    if (retype !== undefined && (typeof retype.part !== "string" || typeof retype.type !== "string")) {
      throw new ScriptRunError("routes.resize: retypeEnd takes { part, type }: the part's id and the type to change it to.");
    }
    ctx.edit({
      type: "resize_stretch",
      idPrefix: opts.id ?? ctx.id("resize"),
      segmentIds: [...opts.segments],
      size: opts.size,
      ...(opts.from !== undefined ? { fromMm: mm(opts.from, "Stretch start") } : {}),
      ...(opts.to !== undefined ? { toMm: mm(opts.to, "Stretch end") } : {}),
      ...(opts.transition !== undefined ? { transition: opts.transition } : {}),
      ...(opts.slideHosted !== undefined ? { slideHosted: opts.slideHosted } : {}),
      ...(retype !== undefined ? { retypeEnd: { partId: retype.part, ...partTypeRef(ctx, retype.type, "routes.resize retypeEnd") } } : {}),
    });
  },

  /**
   * Trim or extend runs cleanly:
   * - `mode: "corner"` joins two segments at their exact 2D centerline intersection with a single elbow (or tee if one hits the interior of the other).
   * - `mode: "single" | "multiple"` trims/extends target segment open ends to meet `primaryId` (a run segment, wall, or grid line).
   * - `mode: "axis"` trims or extends `primaryId` along its own axis: the only trim a vertical run (riser, stack) takes.
   *   Give one of `toHeight`, `by` or `toFitting`. The moved end is open or capped (a cap moves with it).
   *   `toFitting` trims back to a takeoff hosted on the run, e.g. a capped dead leg below a vent's header tee:
   *   the leg and its cap go and the tee becomes an elbow. A smaller branch gets an elbow at the run's size
   *   and a reducer on the branch just past it (or one reducing elbow from the library), in the same undo step:
   *   always with `closeWith: "elbow"`, and with `auto` on drainage and vent systems. With `closeWith: "cap"`
   *   (or `auto` elsewhere, or when no elbow fits) the tee stays and the run is capped just past it: past the
   *   takeoff's body and, on duct and conduit, at the takeoff's end clearance.
   *   `cap: true` with `toHeight` or `by` caps the moved end when it is open (shorten a dead leg and close it).
   */
  trimExtend(ctx: ScriptContext, opts: TrimExtendRunsOptions): void {
    assertKnownOptions(opts, TRIM_EXTEND_OPTIONS, "routes.trimExtend");
    if (opts.mode === "axis") {
      if (opts.keepSide !== undefined) throw new ScriptRunError('routes.trimExtend: use end to select the moving end in axis mode. Omit keepSide.');
      if (opts.targetIds && opts.targetIds.length > 0) throw new ScriptRunError("routes.trimExtend mode \"axis\" moves primaryId alone; leave out targetIds.");
      ctx.edit({
        type: "trim_extend_runs",
        mode: "axis",
        primaryId: opts.primaryId,
        ...(opts.end !== undefined ? { end: opts.end } : {}),
        ...(opts.toHeight !== undefined ? { toHeightMm: mm(opts.toHeight, "toHeight") } : {}),
        ...(opts.by !== undefined ? { byMm: mm(opts.by, "by") } : {}),
        ...(opts.toFitting !== undefined ? { toFittingId: opts.toFitting } : {}),
        ...(opts.closeWith !== undefined ? { closeWith: opts.closeWith } : {}),
        ...(opts.cap !== undefined ? { cap: opts.cap } : {}),
        idPrefix: opts.id ?? ctx.id("trim"),
      });
      return;
    }
    for (const key of ["end", "toHeight", "by", "toFitting", "closeWith", "cap"] as const) {
      if (opts[key] !== undefined) throw new ScriptRunError(`routes.trimExtend: \`${key}\` applies only to mode "axis".`);
    }
    if (!opts.targetIds || opts.targetIds.length === 0) throw new ScriptRunError(`routes.trimExtend mode "${opts.mode}" needs targetIds.`);
    ctx.edit({
      type: "trim_extend_runs",
      mode: opts.mode,
      primaryId: opts.primaryId,
      targetIds: [...opts.targetIds],
      ...(opts.keepSide !== undefined ? { keepSide: opts.keepSide } : {}),
      idPrefix: opts.id ?? ctx.id("trim"),
    });
  },

  /**
   * Cap an open end of a straight piece already in the model, where it is: a duct or pipe riser's foot
   * left open after its branch was rerouted, say. The piece keeps its length and its takeoffs; the
   * system's cap fitting closes the end, so `checks.openEnds` stops listing it. One undo step.
   * `at` is `routes.atRunEnd(pieceId, "start" | "end" | "top" | "bottom")`. An end that is already
   * capped is left as it is; an end joined to a fitting or a part refuses (that end isn't open).
   * To shorten the dead leg as well, use `routes.trimExtend({ mode: "axis", …, toHeight, cap: true })`.
   */
  capEnd(ctx: ScriptContext, opts: CapEndOptions): void {
    assertKnownOptions(opts, CAP_END_OPTIONS, "routes.capEnd");
    const at = opts.at;
    if (at?.kind !== "run_end") throw new ScriptRunError('routes.capEnd caps the end of a straight piece: pass at: routes.atRunEnd(pieceId, "end").');
    if (!CAP_END_PORTS.has(at.port)) throw new ScriptRunError(`routes.capEnd: "${at.port}" isn't an end of a straight piece; say "start", "end", "top" or "bottom".`);
    ctx.edit({
      type: "trim_extend_runs",
      mode: "axis",
      primaryId: at.elementId,
      end: at.port as "start" | "end" | "top" | "bottom",
      byMm: 0,
      cap: true,
      idPrefix: opts.id ?? ctx.id("cap"),
    });
  },

  /**
   * Grade level pipe already drawn (`set_slope`, one per piece): a vent header drawn level, which has to
   * drain back to the drainage pipe by gravity (IPC 905.2), or a drain re-sloped. Each piece keeps one end
   * and the other rises or drops; what is connected beyond that end follows (level runs move with it,
   * plumb runs stretch, a fixed part refuses). A tee or double vent tee hosted partway along a piece keeps
   * its station on the graded centreline and carries its branch runs the same way. Pieces are graded in drain order, so a header of several
   * pieces falls continuously into what it drains to. A piece already at the slope is left alone.
   * Returns the ids it graded. Reads: `run_segment`.
   *
   * Not `drag_run` with a `grip`: that moves one end of a piece together with everything joined at that
   * end, the way a rise is made taller, so a header held at both ends refuses it.
   */
  slope(ctx: ScriptContext, opts: SlopeRunOptions): readonly string[] {
    assertKnownOptions(opts, SLOPE_OPTIONS, "routes.slope");
    if (opts.segments.length === 0) throw new ScriptRunError("routes.slope needs at least one segment, the one that meets the stack or drain first.");
    const inPerFt = slopeInPerFt(opts.slope);
    const keep = opts.keep ?? "downstream";
    const piece = (id: string) => {
      const el = ctx.model.get(id);
      if (el.kind !== "run_segment") throw new ScriptRunError(`routes.slope: ${id} is a ${el.kind}; give the run's straight pieces (run_segment ids).`);
      return el;
    };
    const plan = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
    // Which end of each piece is downstream, from the plan, before anything moves (grading only changes heights).
    const order: { id: string; toward?: "start" | "end" }[] = [];
    let previous: ReturnType<typeof piece> | null = null;
    for (const [i, id] of opts.segments.entries()) {
      const seg = piece(id);
      const prev = previous;
      previous = seg;
      if (plan(seg.start, seg.end) < 1) continue;
      if (i === 0 || !prev) {
        order.push({ id, ...(opts.toward ? { toward: opts.toward } : {}) });
        continue;
      }
      const near = (p: { x: number; y: number }) => Math.min(plan(p, prev.start), plan(p, prev.end));
      const toward = near(seg.start) <= near(seg.end) ? "start" : "end";
      if (Math.min(near(seg.start), near(seg.end)) > Math.max(1000, plan(seg.start, seg.end))) {
        throw new ScriptRunError(`routes.slope: ${id} doesn't join ${opts.segments[i - 1]}; list the pieces in the order the run drains, each next to the one before.`);
      }
      order.push({ id, toward });
    }
    if (order.length === 0) throw new ScriptRunError("routes.slope: every piece given is plumb; slope is set on level pipe.");
    // Hold the drainage end: grade from it outward. Hold the far end: grade from there inward.
    const steps = keep === "downstream" ? order : [...order].reverse();
    const graded: string[] = [];
    for (const step of steps) {
      const seg = piece(step.id);
      const run = plan(seg.start, seg.end);
      const fall = step.toward === "end" ? seg.start.z - seg.end.z : step.toward === "start" ? seg.end.z - seg.start.z : Math.abs(seg.start.z - seg.end.z);
      if (Math.abs((fall / run) * 12 - inPerFt) < 1e-3) continue;
      ctx.edit({ type: "set_slope", segmentId: step.id, inPerFt, keep, ...(step.toward ? { flow: step.toward === "end" ? "toward_end" : "toward_start" } : {}) });
      graded.push(step.id);
    }
    return graded;
  },

  /** Align parallel run segments, parts, or walls to a reference element's centerline, X/Y coordinate, or elevation (`z`). */
  align(ctx: ScriptContext, opts: AlignElementsOptions): void {
    assertKnownOptions(opts, ALIGN_OPTIONS, "routes.align");
    ctx.edit({
      type: "align_elements",
      referenceId: opts.referenceId,
      elementIds: [...opts.elementIds],
      ...(opts.axis !== undefined ? { axis: opts.axis } : {}),
    });
  },

  /** Continue an existing open run end into the side of another run with a takeoff. */
  continueToSide(ctx: ScriptContext, spec: { readonly segment: string; readonly end: "start" | "end"; readonly trunk: string; readonly id?: string }): void {
    ctx.edit({ type: "stretch_to_side", from: { elementId: spec.segment, port: spec.end }, onto: spec.trunk, idPrefix: spec.id ?? ctx.id("takeoff") });
  },

  /**
   * Everything that belongs to a riser, from any one piece of it: the plumb
   * pieces on every level, fittings in line between them, the takeoffs hosted
   * on them and the stubs that hang on it alone. A read; nothing changes.
   * Reads: `run_segment`, `run_fitting` (and `part`, so a branch that ends on
   * a fixture is told from a stub).
   */
  riser(ctx: ScriptContext, riser: RiserRef): RiserCollection {
    return riserSeed(ctx, riser, "routes.riser");
  },

  /**
   * Moves a whole riser in plan with one `move_elements`: every plumb piece,
   * its takeoffs and its stubs go together, and the kernel re-fits what it is
   * joined to. A lateral from its foot to a sloped drain keeps its slope: its
   * takeoff slides along the drain and follows the drain's fall, and the plumb
   * piece at the foot takes up the change in height. Branches that go on to
   * fixtures follow by the move's usual rules, and the kernel refuses with the
   * reason when one cannot.
   */
  moveRiser(ctx: ScriptContext, spec: MoveRiserSpec): MovedRiser {
    assertKnownOptions(spec, MOVE_RISER_OPTIONS, "routes.moveRiser");
    if ((spec.to === undefined) === (spec.by === undefined)) throw new ScriptRunError("routes.moveRiser needs `to` (where the riser goes) or `by` (how far), one of the two.");
    const collected = riserSeed(ctx, spec.riser, "routes.moveRiser");
    const at = collected.position ?? { x: 0, y: 0 };
    const round = (v: number) => Math.round(v * 1000) / 1000;
    const delta = spec.to
      ? { x: round(mm(spec.to.x, "to.x") - at.x), y: round(mm(spec.to.y, "to.y") - at.y) }
      : { x: mm(spec.by!.x, "by.x"), y: mm(spec.by!.y, "by.y") };
    if (Math.hypot(delta.x, delta.y) < 0.001) return { ...collected, movedIds: [], delta: { x: 0, y: 0 } };
    ctx.edit({ type: "move_elements", ids: [...collected.elementIds], delta });
    return { ...collected, movedIds: collected.elementIds, delta };
  },

  /**
   * Raise or lower a connected duct or pipe network together with its fittings, taps and terminal parts, in one
   * undo step (#1377): a supply tree dropped under a bulkhead, a copied floor set lower than the one above.
   * The named runs, the fittings in line at their ends, the taps hosted on them and every part whose connectors
   * all join something that moves (a register at a branch's end, a bullhead tee part between trunks) move by
   * `by`. A named plumb piece joined to something outside the set (a riser down to an air handler that stays)
   * stays and stretches, and so does any plumb piece the set meets outside itself; level runs it meets move
   * with it. The kernel refuses only when a plumb piece would shrink below its shortest straight piece, naming
   * that piece, or when the move would pull a fixed part or a tap on a level trunk outside the set.
   * One `move_elements` with `dzMm`, the same move the editor's Move makes. Reads: `run_segment`, `run_fitting`, `part`.
   */
  changeHeight(ctx: ScriptContext, spec: ChangeHeightSpec): ChangedHeight {
    assertKnownOptions(spec, CHANGE_HEIGHT_OPTIONS, "routes.changeHeight");
    const by = mm(spec.by, "routes.changeHeight by");
    const prefixes = (spec.prefixes ?? []).filter((p) => p.length > 0);
    const picked = prefixes.length === 0 ? [] : onWorking(ctx, "routes.changeHeight", (m) =>
      Object.values(m.elements).filter((el) => HEIGHT_KINDS.has(el.kind) && prefixes.some((p) => el.id.startsWith(p))).map((el) => el.id as string),
    );
    const ids = [...new Set([...(spec.ids ?? []), ...picked])];
    if (ids.length === 0) {
      throw new ScriptRunError(prefixes.length > 0
        ? `routes.changeHeight found nothing starting with ${prefixes.map((p) => `"${p}"`).join(", ")}. Read the kinds to move (reads.kinds: ["run_segment", "run_fitting", "part"]) or give ids.`
        : "routes.changeHeight needs ids or prefixes: the runs to raise or lower.");
    }
    const set = onWorking(ctx, "routes.changeHeight", (m) => collectHeightChange(m.elements, ids));
    if (set.unmovableIds.length > 0) {
      throw new ScriptRunError(`routes.changeHeight moves run segments, run fittings and parts; ${set.unmovableIds.map((id) => `"${id}"`).join(", ")} ${set.unmovableIds.length === 1 ? "isn't one (or isn't in reads.kinds)" : "aren't (or aren't in reads.kinds)"}.`);
    }
    if (set.elementIds.length === 0) {
      throw new ScriptRunError(`routes.changeHeight: every piece named is a plumb piece joined to something that stays (${set.stretchIds.join(", ")}), so it stretches rather than moves. Name the level runs it meets.`);
    }
    if (set.elementIds.length > MAX_HEIGHT_CHANGE_IDS) {
      throw new ScriptRunError(`routes.changeHeight would move ${set.elementIds.length} pieces; one edit moves at most ${MAX_HEIGHT_CHANGE_IDS}. Change the height of one branch or floor at a time.`);
    }
    if (Math.abs(by) < 0.001) return { ...set, by: 0 };
    ctx.edit({ type: "move_elements", ids: [...set.elementIds], delta: { x: 0, y: 0 }, dzMm: by });
    return { ...set, by };
  },

  /**
   * Removes a branch cleanly — its segments, elbows/transitions/caps, and its
   * hosted trunk takeoff (`tap`, `tee`, or `wye`) — while keeping the trunk
   * whole and freeing any connected part connectors.
   */
  removeBranch(
    ctx: ScriptContext,
    spec: {
      /** A branch segment id, fitting/takeoff id, `RouteHandle`, or `{ part, connector }`. */
      readonly from: string | RouteHandle | { readonly part: string | { readonly id: string }; readonly connector: string };
      /** Also remove nested sub-branches hosted on segments in this branch (default `true`). */
      readonly includeSubBranches?: boolean;
      /** Deletion policy for any remaining external links (default `"disconnect"`). */
      readonly policy?: "disconnect" | "cascade";
    },
  ): BranchCollection & { readonly removedIds: readonly ElementId[] } {
    const seed =
      typeof spec.from === "string"
        ? asElementId(spec.from)
        : "segment" in spec.from
          ? asElementId(spec.from.segment(1))
          : { partId: asElementId(typeof spec.from.part === "string" ? spec.from.part : spec.from.part.id), connectorId: spec.from.connector };
    const collected = onWorking(ctx, "routes.removeBranch", (m) =>
      collectBranchElements(m.elements, seed, { includeSubBranches: spec.includeSubBranches ?? true }),
    );
    if (collected.elementIds.length === 0) {
      throw new ScriptRunError(
        `routes.removeBranch found no run segments or fittings at ${typeof spec.from === "string" ? spec.from : "segment" in spec.from ? spec.from.prefix : `${typeof spec.from.part === "string" ? spec.from.part : spec.from.part.id}.${spec.from.connector}`}. Make sure \`run_segment\` and \`run_fitting\` are in \`reads.kinds\`.`,
      );
    }
    ctx.edit({ type: "delete_elements", ids: [...collected.elementIds], policy: spec.policy ?? "disconnect" });
    return { ...collected, removedIds: collected.elementIds };
  },

  /**
   * Removes an entire routed run cleanly by id `prefix` (a run's id, e.g.
   * `"into-wc-1"` for `into-wc-1-s1`; a trailing hyphen is fine), `handle`,
   * connected `segment`, or explicit `ids`, stripping every segment, fitting,
   * and orphaned takeoff together. A fitting left with one side or none joined
   * goes too, so a kept piece's end is open again. To shorten a run instead
   * (a dead leg below a tee on a riser), use `routes.trimExtend` with
   * `mode: "axis"`.
   */
  deleteRun(
    ctx: ScriptContext,
    spec: {
      readonly prefix?: string;
      readonly handle?: RouteHandle;
      readonly segment?: string;
      readonly ids?: readonly string[];
      /** Also remove branches hosted on deleted segments (default `true`). */
      readonly includeSubBranches?: boolean;
      /** Deletion policy for any remaining external links (default `"disconnect"`). */
      readonly policy?: "disconnect" | "cascade";
    },
  ): RunCollection & { readonly removedIds: readonly ElementId[] } {
    const prefix = spec.prefix ?? spec.handle?.prefix;
    if (!prefix && !spec.segment && (!spec.ids || spec.ids.length === 0)) {
      throw new ScriptRunError("routes.deleteRun needs `prefix`, `handle`, `segment`, or `ids`.");
    }
    const collected = onWorking(ctx, "routes.deleteRun", (m) =>
      collectRunElements(m.elements, {
        ...(prefix ? { prefix } : {}),
        ...(spec.segment ? { segmentId: asElementId(spec.segment) } : {}),
        ...(spec.ids ? { ids: spec.ids.map(asElementId) } : {}),
        includeSubBranches: spec.includeSubBranches ?? true,
      }),
    );
    if (collected.elementIds.length === 0) {
      const hint = prefix && !spec.handle ? onWorking(ctx, "routes.deleteRun", (m) => runPrefixHint(m.elements, prefix)) : "";
      throw new ScriptRunError(
        `routes.deleteRun found no run segments or fittings matching ${prefix ?? spec.segment ?? spec.ids?.join(", ")}.${hint} Make sure \`run_segment\` and \`run_fitting\` are in \`reads.kinds\`.`,
      );
    }
    ctx.edit({ type: "delete_elements", ids: [...collected.elementIds], policy: spec.policy ?? "disconnect" });
    return { ...collected, removedIds: collected.elementIds };
  },

  /**
   * Connects open ends (fixture connectors, run ends) into a run: `into` a
   * segment's id (including a riser spanning the end on another level),
   * or "nearest" on the same level. The kernel picks the fittings from the
   * system's preferences and slopes drains by its rule.
   */
  connectInto(
    ctx: ScriptContext,
    spec: {
      readonly from: readonly { readonly elementId: string; readonly port: string }[];
      readonly into: string;
      readonly id?: string;
      /** Pressurized / lifted connection on a gravity system (`flow.pumped: true`). Absent: auto-detected from pumped endpoints. */
      readonly pumped?: boolean;
    },
  ): string {
    const idPrefix = spec.id ?? ctx.id("into");
    ctx.edit({
      type: "connect_into",
      from: spec.from.map((f) => ({ elementId: f.elementId, port: f.port })),
      into: spec.into,
      idPrefix,
      ...(spec.pumped !== undefined ? { pumped: spec.pumped } : {}),
    });
    return idPrefix;
  },

  /**
   * A duct bank: `rows` x `columns` conduits of one size, `spacing` centre to
   * centre, routed side by side along the bank's centreline at `height` (below
   * the level for a buried bank). Each way is its own conduit run
   * (`<id>-r<row>c<col>`), so the kernel bends every way at each turn at its
   * own radius and refuses a bank that bends past 360° between pull points.
   * Route each way's stub-up from its end with `routes.along({ from: routes.atRunEnd(...) })`.
   */
  ductBank(ctx: ScriptContext, spec: DuctBankSpec): DuctBankHandle {
    const rows = Math.round(spec.rows);
    const columns = Math.round(spec.columns);
    if (rows < 1 || columns < 1 || rows * columns > 64) throw new ScriptRunError("A duct bank has 1 to 64 ways: give whole `rows` and `columns`.");
    if (spec.points.length < 2) throw new ScriptRunError("A duct bank needs at least two points.");
    const spacing = mm(spec.spacing, "Spacing");
    const od = conduitOdMm(ctx, spec.size);
    if (rows * columns > 1 && spacing < od + 0.5) {
      const units = onWorking(ctx, "routes.ductBank", (m) => unitSystemOf(m));
      throw new ScriptRunError(`Spacing ${lengthText(spacing, units)} is less than the conduit's ${lengthText(od, units)} outside diameter; the ways would touch.`);
    }
    const centre = spec.points.map((p, i) => ({ x: mm(p.x, `Point ${i + 1} x`), y: mm(p.y, `Point ${i + 1} y`) }));
    const height = mm(spec.height, "Height");
    const prefix = spec.id ?? ctx.id("bank");
    const ways: (RouteHandle & { row: number; column: number })[] = [];
    const len = (v: number): Measure => ({ kind: "length", value: v / 1000 });
    for (let r = 1; r <= rows; r++) {
      for (let c = 1; c <= columns; c++) {
        const across = ((columns + 1) / 2 - c) * spacing;
        const up = ((rows + 1) / 2 - r) * spacing;
        const line = offsetPolyline(centre, across);
        const cmd = command(ctx, {
          level: spec.level, domain: "conduit", size: spec.size, system: spec.system, height: len(height + up),
          points: line.map((p) => ({ x: len(p.x), y: len(p.y) })),
          ...(spec.capEnds ? { capEnd: true } : {}),
          ...(spec.zone ? { zone: spec.zone } : {}),
          ...(spec.fittings ? { fittings: spec.fittings } : {}),
          id: `${prefix}-r${r}c${c}`,
        });
        ways.push({ ...send(ctx, cmd), row: r, column: c });
      }
    }
    return { prefix, ways, width: len((columns - 1) * spacing + od), depth: len((rows - 1) * spacing + od) };
  },

  /**
   * The route, then straight down (or up) at its last point to `heightAbove`
   * the other level: the kernel cuts the riser where it passes each floor.
   * Needs the levels in the script's reads.
   */
  drop(ctx: ScriptContext, spec: RouteSpec & { readonly toLevel: string; readonly heightAbove: Measure }): RouteHandle {
    const last = spec.points[spec.points.length - 1];
    if (!last) throw new Error("A drop needs at least one point to drop from.");
    const shift = levelHeightMm(ctx, spec.toLevel) - levelHeightMm(ctx, spec.level);
    const bottom: Measure = { kind: "length", value: (shift + mm(spec.heightAbove, "Height above the level")) / 1000 };
    return send(ctx, command(ctx, { ...spec, points: [...spec.points.slice(0, -1), { ...last, height: bottom }] }));
  },

  /**
   * Returns the legal plan headings and discrete elbow turn angles for any
   * pipe, duct, or conduit run before routing so scripts never guess angles.
   */
  legalAngles(spec: RunAngleConstraintsInput): LegalRunAngles {
    return legalRunAngles(spec);
  },

  /**
   * Computes a clean in-plane orthogonal route (1 straight leg, 2-leg L-bend,
   * or 3-leg Z-jog) between two plan points, optionally honoring connector
   * exit/entry directions. Returns waypoints after `from` as `Measure` pairs.
   */
  planLRoute(
    from: { readonly x: Measure; readonly y: Measure },
    to: { readonly x: Measure; readonly y: Measure },
    opts: {
      readonly startDir?: { readonly x: number; readonly y: number };
      readonly endDir?: { readonly x: number; readonly y: number };
      readonly workFrameDeg?: number;
      readonly minLeg?: Measure;
    } = {},
  ): readonly { readonly x: Measure; readonly y: Measure }[] | null {
    const pts = planOrthogonalLRoute({
      from: { x: mm(from.x, "Start x"), y: mm(from.y, "Start y") },
      to: { x: mm(to.x, "End x"), y: mm(to.y, "End y") },
      ...(opts.startDir ? { startDir: opts.startDir } : {}),
      ...(opts.endDir ? { endDir: opts.endDir } : {}),
      ...(opts.workFrameDeg !== undefined ? { workFrameDeg: opts.workFrameDeg } : {}),
      ...(opts.minLeg !== undefined ? { minLegMm: mm(opts.minLeg, "Min leg") } : {}),
    });
    if (!pts) return null;
    return pts.map((p) => ({
      x: { kind: "length", value: p.x / 1000 },
      y: { kind: "length", value: p.y / 1000 },
    }));
  },

  /**
   * Sets a system's look across 3D, plans and print: screen colour (`#rrggbb`),
   * line pattern (`solid`, `dashed`, `dash_dot`, `long_dash`…), line weight
   * (`thin`, `medium`, `wide`, `heavy`), and repeating inline line code (`"CW"`,
   * `"SAN"`, `"G"`, `""` to hide, `null` to reset to service default).
   */
  setSystemGraphics(
    ctx: ScriptContext,
    systemId: string,
    changes: { readonly colour?: string | null; readonly pattern?: SystemLinePattern | null; readonly weight?: SystemLineWeight | null; readonly lineCode?: string | null },
  ): void {
    ctx.edit({
      type: "set_system_graphics",
      systemId,
      ...(changes.colour !== undefined ? { colour: changes.colour } : {}),
      ...(changes.pattern !== undefined ? { pattern: changes.pattern } : {}),
      ...(changes.weight !== undefined ? { weight: changes.weight } : {}),
      ...(changes.lineCode !== undefined ? { lineCode: changes.lineCode } : {}),
    });
  },
};

/**
 * What `routes.deleteRun` says when `prefix` matched nothing: `prefix` is a
 * run's id, and the runs whose pieces start with what was given.
 */
function runPrefixHint(elements: Readonly<Record<string, { readonly kind: string; readonly id: string }>>, prefix: string): string {
  const runs = new Set<string>();
  for (const el of Object.values(elements)) {
    if ((el.kind !== "run_segment" && el.kind !== "run_fitting") || !el.id.startsWith(prefix)) continue;
    runs.add(el.id.replace(/-(?:s|f)\d+(?:-.*)?$/, ""));
    if (runs.size >= 5) break;
  }
  const found = [...runs];
  const example = found[0] ?? "cd-1a-dis";
  return ` \`prefix\` matches a run's id, the part before -s1 and -f1: for the pieces ${example}-s1 and ${example}-f1, pass { prefix: "${example}" }.${found.length > 0 ? ` Runs whose pieces start with "${prefix}": ${found.join(", ")}.` : ""} To delete some pieces of a run, pass their \`ids\`.`;
}
