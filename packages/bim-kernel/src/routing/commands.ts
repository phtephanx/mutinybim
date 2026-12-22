import { canonicalJson } from "../canonical";
import { z } from "zod";
import { DEFAULT_UNIT_SYSTEM, fineLengthText, lengthText, unitSystemOf, type UnitSystem } from "../display-units";
import { finish, refuse, registerEditHook, type AuthoredWrite, type ExecuteResult, type IntentPredicate } from "../command-core";
import { KernelError, TrackedReader, requireKind } from "../model";
import { systemKindSchema, type SystemKind } from "../parts";
import { DISCIPLINES_REGISTRY_FEATURE } from "../disciplines/types";
import { GLOBAL_PARTITION, PARTITION_DISCIPLINES_FEATURE, storedDiscipline } from "../partition";
import { peerReads } from "../elements/feature";
import { ROUTING_TAP_FACES_FEATURE, ROUTING_TAP_OFFSET_FEATURE } from "../connections/connector-faces";
import { PUMPED_SEGMENT_KEY } from "../connections/regimes/from-model";
import { activeServiceRegistry, serviceById } from "../services/registry";
import { isUprightTop, serviceBranchesFrom, serviceContinuesFrom } from "./service-branch";
import { draftElements, elementsOfKind } from "../store";
import { asElementId, type BimElement, type ElementId, type Level, type ModelState, type Partition, type Vec2 } from "../types";
import {
  add3,
  angleBetween,
  connectorRunFit,
  connectorSize,
  dir3,
  dot3,
  hostHalfWidth,
  hostedPoints,
  isPlumbLeg,
  isVertical,
  len3,
  linksOf,
  p3,
  partConnector,
  portInfo,
  round3,
  segmentAxis,
  sub3,
  unit3,
  withLink,
} from "./geometry";
import { RISER_DEFAULT_WIDTH_AXIS, elbowTakeoffMm, portWidthAxis, segmentWidthAxis, straightPiece, takeoffDepth, transitionShape, transitionShiftVector, widthAxisFor } from "./fittings/geometry";
import { domainHasFamilies, fittingFamilies, fittingFamily, resolveFitting, slotFor, systemDefault, type FittingFamily } from "./fittings/library";
import { hasSides, onItsSide, planDuctFrames } from "./orientation";
import { RunPropagator, linkAt, settleTransitionShifts, settledShiftWords } from "./propagate";
import { branchFitMessage, branchFitsTrunk, riserBranchFitTarget, systemRules, connectorDomainOf, domainWord, fittingLabel, profileSizeIssue, sameSize, sizeFitsDomain, sizeLabel, transitionReason } from "./rules";
import { PIPE_TURN_TOLERANCE_DEG, partLabelOf, routingIssues, runLabel, type RunIssue } from "./validate";
import { pitchNodes } from "./pipe/commands";
import { gradeRule, inPerFtLabel, isGravity, MAX_PITCH_IN_PER_FT, minSlopeFor } from "./pipe/design";
import { pipeBranchForAngle } from "./pipe/families";
import { branchOrientation, isPitchedOrLevel, isPumpedEndpoint, isPumpedSegment, slopeMeets, turnOrientation } from "./pipe/gravity";
import { resolveSegmentFlowSign } from "./flow-direction";
import { shortestStraightMm } from "./pipe/geometry";
import { FITTING_SLOTS, ROUTING_PROFILE_FEATURE, RUN_DOMAINS, runSizeSchema, type FittingSlot, type MepSystem, type PortRef, type RunDomain, type RunFitting, type RunPoint, type RunPort, type RunSegment, type RunSize } from "./types";
import { runInsulationSchema, insulationIssue, type RunInsulation } from "./run-insulation";
import { branchStation, straightVerticalJoin } from "./route-alignment";
import { allowsTurnAtStart, heightIfLeftOut, withRouteHeight } from "./route-height";
import { systemKindLabel } from "./system-label";
import { refitTouched } from "./fitting-follow";
import { lastResortFittingWords } from "./last-resort";
import { routeFittingOverrides } from "./route-fitting-slots";
import { routeFittingsWords } from "./fitting-choice-words";
import { isFaceConnection } from "./topology";
import { attachRunFace, attachRunFaceCommandSchema } from "./run-face";
import { joinParts, joinPartsCommandSchema } from "./join-parts";
import { OPPOSITE_BRANCH_PORT, oppositeBranchAt, partAtBranchEnd } from "./hosted-double";
import { withOppositeBranch } from "./hosted-double-commands";
import { chooseFitting } from "./follow-core";
import { activePackSet } from "../packs/scope";
import { branchLabelOnFace, FITTING_FAMILY_POINT, packFittingFamilyRow, type FittingFamilyRow } from "../registry/fitting-family-point";
import { anyAngleTurnLimit, ductLegPlanIssue, elbowTurnFor, joinedFramesDeg } from "./route-angles";
import { workingAngleOf } from "../work-frame";
import { isSlopeAt, pipeTurnAngles, runSlopeAngles, turnAnglesWords } from "./pipe/turn-angles";
import { floorForPiece, floorsBetween, frameShiftMm, heightFrameOf, leavesStorey, levelsByHeight, partitionOnFloor, portInfoIn } from "./levels-across";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

export { chooseFitting };

const idSchema = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);
const vec2Schema = z.object({ x: z.number().finite(), y: z.number().finite() });
const portRefSchema = z.object({ elementId: idSchema, port: z.string().min(1).max(40) });

/** Where a route starts or ends: a part's connector, an open end of a run, or the side of a trunk (a new branch). */
export const routeEndpointSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("part"), partId: idSchema, connectorId: z.string().min(1).max(40) }),
  z.object({ kind: z.literal("run_end"), elementId: idSchema, port: z.string().min(1).max(40) }),
  /** A side branch on a level trunk needs the route's first (or last) point on the trunk in plan. `face` top or bottom leaves a level trunk straight up or down. */
  z.object({
    kind: z.literal("run_branch"),
    segmentId: idSchema,
    face: z.enum(["top", "bottom"]).optional(),
    /** With `face`: mm across the face from its centre line (feature `routing:tap_offset`). Absent or 0: on the centre line. */
    t: z.number().finite().min(-2000).max(2000).optional(),
    /** Branch entry angle relative to the host centerline in degrees (e.g. 45 for a lateral wye; absent or 90 for a square branch). */
    angleDeg: z.number().finite().min(15).max(90).optional(),
  }),
]);
export type RouteEndpoint = z.infer<typeof routeEndpointSchema>;

export const routingCommandSchemas = [
  z.object({
    type: z.literal("route_run"),
    /** New element ids are this prefix plus -s1, -s2… (segments) and -f1, -f2… (fittings): a retried request routes the same run. */
    idPrefix: z.string().min(1).max(80),
    levelId: idSchema,
    zone: z.string().min(1).max(40).optional(),
    domain: z.enum(RUN_DOMAINS),
    size: runSizeSchema,
    /** Centreline height above the level floor, mm. Absent: the height of what the route starts (else finishes) on — the trunk a branch leaves, the open end or connector it continues. */
    elevationMm: z.number().finite().min(-30_000).max(30_000).optional(),
    /** The run's system. Created (with this kind and name) when the model doesn't have it yet. */
    /** `kind`: any registry-shaped system kind; a kind new to the model must be a row of the service registry in force (services/write-gate.ts), so a pack's (`civil.storm`) routes too. */
    system: z.object({ id: idSchema, kind: systemKindSchema, name: z.string().trim().min(1).max(80).optional() }),
    /**
     * Plan points in order. The connector at either end supplies its own point when it is a part or a run end.
     * A point with `elevationMm` changes the run's height there (a rise or drop), as `riseStyle` says.
     */
    points: z.array(vec2Schema.extend({ elevationMm: z.number().finite().min(-30_000).max(30_000).optional() })).max(200),
    /** How a height change along the run is made: straight up or down (two 90° elbows) or a slope at 45°, 60° or 22½° (two elbows of that angle; pipe only at angles its elbows are made for). */
    riseStyle: z.enum(["vertical", "45", "60", "22.5"]).optional(),
    from: routeEndpointSchema.optional(),
    to: routeEndpointSchema.optional(),
    /** Starting on a straight piece's open end, a first leg that turns gets its elbow right on that end (no straight piece first), when the piece has room for it. Absent: the run has to leave the end straight out. */
    turnAtStart: z.boolean().optional(),
    /** Close a free end with a cap. */
    capEnd: z.boolean().optional(),
    /** Fittings this route places, per slot, over the system's defaults (the elbow or takeoff chosen while drawing). */
    fittings: z.partialRecord(z.enum(FITTING_SLOTS), z.object({ family: z.string().min(1).max(80), params: z.record(z.string().min(1).max(40), z.union([z.number().finite(), z.string().max(40)])).optional() })).optional(),
    /** Gravity pipe: inches of fall per foot on level legs (up to MAX_PITCH_IN_PER_FT). Absent: the system's minimum for gravity liquid; level for a system graded only when given one (`gradeRule`). Refused on pressure pipe and every run that isn't pipe. */
    slopeInPerFt: z.number().finite().min(0).max(MAX_PITCH_IN_PER_FT).optional(),
    /** Gravity pipe: which way it falls. Absent: into the trunk for a branch, else from the first point to the last. A system graded only when given a slope needs `slopeInPerFt` with it. */
    flow: z.enum(["with_points", "against_points"]).optional(),
    /** Lifted / pressurized run on a gravity system: skips gravity pitching and stamps `flow.pumped: true` on generated segments. Absent: auto-detected when starting from a pumped discharge or continuing a lifted run. */
    pumped: z.boolean().optional(),
    /** Duct: wrap or liner on every piece routed; null for bare duct. Absent: the system's default (a new system's choice becomes its default). */
    insulation: runInsulationSchema.nullable().optional(),
  }),
  z.object({ type: z.literal("connect_runs"), a: portRefSchema, b: portRefSchema }),
  z.object({ type: z.literal("disconnect_run"), elementId: idSchema, port: z.string().min(1).max(40) }),
  joinPartsCommandSchema,
  attachRunFaceCommandSchema,
] as const;

export const routingCommandSchema = z.discriminatedUnion("type", [...routingCommandSchemas]);
export type RoutingCommand = z.infer<typeof routingCommandSchema>;
/** A route with its height resolved (given, or inherited from where it starts). */
type RouteRun = Extract<RoutingCommand, { type: "route_run" }> & { readonly elevationMm: number };

const MM_PER_FT = 304.8;
const NO_INTENTS = (): IntentPredicate[] => [];


interface Anchor {
  readonly kind: RouteEndpoint["kind"];
  /** The port the run links to (null for a new branch, created with the run). */
  readonly ref: PortRef | null;
  readonly position: RunPoint;
  /** Direction from the anchor into the run. */
  readonly outward: RunPoint;
  /** Null: the connector takes any size (e.g. an electrical box). */
  readonly size: RunSize | null;
  readonly label: string;
  readonly zone?: string;
  readonly branch?: {
    readonly host: RunSegment;
    readonly s: number;
    readonly side: 1 | -1;
    readonly dir?: { readonly x: number; readonly y: number };
    readonly face?: "top" | "bottom";
    readonly t?: number;
    readonly angleDeg?: number;
    readonly downstreamSign?: 1 | -1;
  };
}

/** The stored discipline of a run of `kind`: the routing rules' (one of the six), or a pack or firm row's own class discipline (civil) when the peers read it. Built-in rows keep the six. */
function discipline(kind: SystemKind): Partition["discipline"] {
  const fallback = systemRules(kind).discipline;
  // A bare id is a built-in kind (the kernel's or a first-party add-on's row): it keeps the six.
  if (!/[.:]/.test(kind)) return fallback;
  const readsExtra = peerReads(PARTITION_DISCIPLINES_FEATURE);
  // The registry feature implies the class-discipline one: a peer missing the older is treated as missing both.
  return storedDiscipline(serviceById(kind, activeServiceRegistry())?.discipline, fallback, readsExtra, readsExtra && peerReads(DISCIPLINES_REGISTRY_FEATURE));
}

class RouteBuilder {
  readonly reader: TrackedReader;
  readonly working: Record<string, BimElement>;
  readonly touched: ElementId[] = [];
  private readonly tol: number;

  constructor(
    readonly model: ModelState,
    readonly cmd: RouteRun,
  ) {
    this.reader = new TrackedReader(model);
    this.working = draftElements(model.elements);
    this.tol = model.settings.connectorToleranceMm;
  }

  put(el: BimElement): void {
    this.working[el.id] = el;
    if (!this.touched.includes(el.id)) this.touched.push(el.id);
  }

  /** Levels whose connectors this route meets other than its own: a route across floors. */
  readonly otherLevels = new Set<ElementId>();

  /** A connector on `ownLevelId` with its height measured from the route's level instead. */
  inFrame<T extends { readonly position: RunPoint }>(at: T | null, ownLevelId: ElementId, level: Level): T | null {
    if (!at || ownLevelId === level.id) return at;
    this.otherLevels.add(ownLevelId);
    const shift = frameShiftMm(this.working, ownLevelId, level.id);
    return { ...at, position: round3({ ...at.position, z: at.position.z + shift }) };
  }

  system(): MepSystem {
    const { system, domain } = this.cmd;
    const rules = systemRules(system.kind);
    if (rules.domain !== domain) refuse("invalid_value", `${rules.label} is carried in ${domainWord(rules.domain)}, not ${domainWord(domain)}`);
    const id = asElementId(system.id);
    const existing = this.reader.find(id);
    if (existing) {
      const s = requireKind(existing, "mep_system");
      if (s.systemKind !== system.kind) refuse("invalid_value", `${s.name} is ${systemKindLabel(s).toLowerCase()}, not ${rules.label.toLowerCase()}`, [id]);
      return s;
    }
    const inherited = domain === "duct" ? inheritedDuctDesign(this.model, { systemKind: system.kind }) : {};
    // A new system's first route sets its default insulation; otherwise it starts like its siblings.
    const insulation = this.cmd.insulation === undefined ? inherited.insulation : (this.cmd.insulation ?? undefined);
    const seeded = { ...(insulation ? { insulation } : {}), ...(inherited.sizing ? { sizing: inherited.sizing } : {}) };
    const created: MepSystem = {
      id,
      kind: "mep_system",
      version: 0,
      authoredRev: {},
      partition: GLOBAL_PARTITION,
      name: system.name ?? `${rules.label} ${system.id.slice(-4)}`,
      systemKind: system.kind,
      domain,
      entryId: asElementId(`${this.cmd.idPrefix}-s1`),
      ...(Object.keys(seeded).length > 0 ? { design: seeded } : {}),
    };
    this.put(created);
    return created;
  }

  /** Both types of junction depend on the existing service. Track its version for commit-time validation. */
  private checkRunSystem(run: RunSegment | RunFitting, system: MepSystem, name: string, action: "continue" | "branch"): void {
    if (run.systemId === system.id) return;
    const other = this.reader.find(run.systemId);
    if (other?.kind !== "mep_system" || run.domain !== this.cmd.domain || other.systemKind === system.systemKind || !serviceBranchesFrom(system.systemKind, other.systemKind)) {
      refuse("profile_incompatible", `${name} is on ${other?.kind === "mep_system" ? other.name : "another system"}; ${action} it on that system`, [run.id]);
    }
  }

  /** Continuing from another system's open end: only where its allowance says so (`continuesFrom`), and for `"upright_top"` only from the top of an upright run. */
  private checkContinuation(run: RunSegment | RunFitting, port: string, system: MepSystem, name: string): void {
    if (run.systemId === system.id) return;
    const other = this.reader.find(run.systemId);
    const mode = other?.kind === "mep_system" ? serviceContinuesFrom(system.systemKind, other.systemKind) : null;
    const otherName = other?.kind === "mep_system" ? other.name : "another system";
    if (mode === null) refuse("profile_incompatible", `${name} is on ${otherName}; join it with a branch off its side or top, or continue it on that system`, [run.id]);
    if (mode === "upright_top" && (run.kind !== "run_segment" || !isUprightTop(run, port))) {
      refuse("profile_incompatible", `${name} is on ${otherName}; ${system.name} continues from it only at the top of an upright pipe. Take a branch off the top of ${name} instead`, [run.id]);
    }
  }

  /** `towards`: where the route goes from (or comes into) this end when no plan point says so (the other end's connector). */
  anchor(ep: RouteEndpoint, level: Level, system: MepSystem, which: "start" | "end", towards: Vec2 | null = null): Anchor {
    const size = this.cmd.size;
    switch (ep.kind) {
      case "part": {
        const part = requireKind(this.reader.get(asElementId(ep.partId)), "part");
        const name = partLabelOf(this.working, part);
        const type = requireKind(this.reader.get(part.typeId), "part_type");
        const w = this.inFrame(partConnector(part, type, ep.connectorId), part.levelId, level);
        if (!w) refuse("element_not_found", `${name} has no connector ${ep.connectorId}`, [part.id]);
        const conn = w.connector;
        const cname = `${name}'s ${conn.label.toLowerCase()}`;
        if (part.links?.[ep.connectorId]) refuse("already_exists", `${cname} is already connected`, [part.id]);
        if (conn.domain !== connectorDomainOf(this.cmd.domain)) refuse("profile_incompatible", `${cname} takes ${conn.domain}, not ${domainWord(this.cmd.domain)}`, [part.id]);
        if (conn.systemKind !== system.systemKind) {
          refuse("profile_incompatible", `${cname} is ${systemRules(conn.systemKind).label.toLowerCase()}; this run is ${system.name}`, [part.id]);
        }
        const fit = connectorRunFit(conn, size);
        if (typeof fit === "object") refuse("profile_incompatible", fit.refused, [part.id]);
        const own = fit === "direct" ? null : connectorSize(conn, size);
        return { kind: "part", ref: { elementId: part.id, port: ep.connectorId }, position: w.position, outward: w.direction, size: own, label: cname, ...(part.partition ? { zone: part.partition.zone } : {}) };
      }
      case "run_end": {
        const el = this.reader.get(asElementId(ep.elementId));
        if (el.kind !== "run_segment" && el.kind !== "run_fitting") refuse("wrong_kind", `${ep.elementId} isn't a duct or pipe run`, [el.id]);
        const name = runLabel(this.working, el);
        this.checkRunSystem(el, system, name, "continue");
        this.checkContinuation(el, ep.port, system, name);
        const info = this.inFrame(portInfo(this.working, { elementId: el.id, port: ep.port }), el.levelId, level);
        if (!info) refuse("element_not_found", `${name} has no end called ${ep.port}`, [el.id]);
        if (info.link) refuse("already_exists", `That end of ${name} is already connected`, [el.id]);
        return { kind: "run_end", ref: { elementId: el.id, port: ep.port }, position: info.position, outward: info.direction, size: info.size && sameSize(info.size, size) ? null : info.size, label: `the end of ${name}`, ...(el.partition ? { zone: el.partition.zone } : {}) };
      }
      case "run_branch": {
        const host = requireKind(this.reader.get(asElementId(ep.segmentId)), "run_segment");
        const name = runLabel(this.working, host);
        if (host.levelId !== level.id) {
          const own = this.working[host.levelId];
          refuse("invalid_value", `${name} is on ${own?.kind === "level" ? own.name : "another level"}; a branch leaves its trunk on the trunk's level, so route the branch on that level (it may still drop to a connector on this one)`, [host.id]);
        }
        this.checkRunSystem(host, system, name, "branch");
        const pts = this.cmd.points;
        const onTrunk = (which === "start" ? pts[0] : pts[pts.length - 1]) ?? (ep.face ? towards ?? undefined : undefined);
        const next = (which === "start" ? pts[1] : pts[pts.length - 2]) ?? towards ?? undefined;
        if (!onTrunk || (!ep.face && !next)) refuse("invalid_value", "A branch needs a point on the trunk and at least one point beyond it");
        const axis = segmentAxis(host);
        const planAxis = Math.hypot(axis.x, axis.y);
        // Branches leave level runs, sloped drains, and vertical stacks/risers (round or flat-sided, square to a flat face).
        if (planAxis < 1e-6) {
          if (Math.hypot(onTrunk.x - host.start.x, onTrunk.y - host.start.y) > this.tol) refuse("unsupported_geometry", `A branch off ${name} starts on its centreline (${Math.round(host.start.x)}, ${Math.round(host.start.y)})`, [host.id]);
          if (!next) refuse("invalid_value", `A branch off ${name} needs a point beyond the riser`, [host.id]);
          const out = { x: next.x - onTrunk.x, y: next.y - onTrunk.y };
          const outLen = Math.hypot(out.x, out.y);
          if (outLen < this.tol) refuse("unsupported_geometry", `The branch has to leave ${name} level, towards its next point`, [host.id]);
          const dir = { x: Math.round((out.x / outLen) * 1e6) / 1e6, y: Math.round((out.y / outLen) * 1e6) / 1e6 };
          const wAxis = hasSides(host.size) ? segmentWidthAxis(this.working, host) : undefined;
          if (wAxis) {
            const align = Math.abs(dir.x * wAxis.x + dir.y * wAxis.y);
            if (align > 1e-3 && align < 0.999) {
              refuse("unsupported_geometry", `A branch off the ${sizeLabel(host.size)} riser must leave square to one of its flat faces`, [host.id]);
            }
          }
          const s = Math.round((this.cmd.elevationMm - host.start.z) * Math.sign(axis.z) * 1000) / 1000;
          const at = hostedPoints(host, s, 1, dir, undefined, 0, wAxis);
          return { kind: "run_branch", ref: null, position: at.branch, outward: at.outward, size: null, label: name, branch: { host, s, side: 1, dir }, ...(host.partition ? { zone: host.partition.zone } : {}) };
        }
        const pitched = host.domain === "pipe" && isPitchedOrLevel(host);
        if (Math.abs(host.start.z - host.end.z) > this.tol && !pitched) refuse("unsupported_geometry", `Branches leave level runs only; ${name} is vertical`, [host.id]);
        const s = branchStation(host.start, axis, onTrunk);
        if (ep.face) {
          const word = ep.face === "top" ? "top" : "bottom";
          if (!peerReads(ROUTING_TAP_FACES_FEATURE)) refuse("unsupported_geometry", `A branch can't leave the ${word} of ${name} yet: the model server this model is open on is an older version that only takes branches from a run's sides. Tap its side, or try again once the server is updated`, [host.id]);
          // A pitched pipe (a drain at 1/4" per ft) takes a branch on its top too: a stack dropping into a building drain.
          if (Math.abs(host.start.z - host.end.z) > this.tol && !pitched) refuse("unsupported_geometry", `A branch leaves the ${word} of a level run only; ${name} slopes`, [host.id]);
          const t = ep.t ?? 0;
          if (t !== 0) {
            if (!peerReads(ROUTING_TAP_OFFSET_FEATURE)) refuse("unsupported_geometry", `A branch off the ${word} of ${name} can't sit off its centre line yet: the model server this model is open on is an older version. Line it up over the run, or try again once the server is updated`, [host.id]);
            if (Math.abs(t) > hostHalfWidth(host.size)) refuse("unsupported_geometry", `A branch on the ${word} of ${name} starts on that face: keep it within the run's width`, [host.id]);
          }
          // Across the face, on the plan's left of travel: +t on the top, −t on the bottom (`hostedPoints`).
          const across = (onTrunk.x - host.start.x) * -axis.y + (onTrunk.y - host.start.y) * axis.x;
          const wantAcross = ep.face === "top" ? t : -t;
          if (s < 0 || s > Math.hypot(host.end.x - host.start.x, host.end.y - host.start.y) || Math.abs(across / planAxis - wantAcross) > this.tol) {
            refuse("unsupported_geometry", t === 0 ? `A branch on the ${word} of ${name} starts over its centreline; line the branch up over the run` : `A branch on the ${word} of ${name} starts where its offset puts it; line the branch up over that point`, [host.id]);
          }
          const at = hostedPoints(host, s, 1, undefined, ep.face, t);
          return { kind: "run_branch", ref: null, position: at.branch, outward: at.outward, size: null, label: name, branch: { host, s, side: 1, face: ep.face, ...(t !== 0 ? { t } : {}) }, ...(host.partition ? { zone: host.partition.zone } : {}) };
        }
        const zAt = host.start.z + s * axis.z;
        // A sloped drain's branch is re-pitched from the trunk; within a foot of its height is close enough to start from.
        if (Math.abs(zAt - heightAt(this.cmd, which)) > (pitched ? MM_PER_FT : this.tol)) {
          refuse("unsupported_geometry", `A branch leaves ${name} sideways at its height (${lengthText(zAt, unitSystemOf(this.model))}); route the branch at that height`, [host.id]);
        }
        if (!next) refuse("invalid_value", "A branch needs a point on the trunk and at least one point beyond it");
        const left = { x: -axis.y, y: axis.x };
        if (Math.abs(host.end.z - host.start.z) <= this.tol) {
          const across = ((onTrunk.x - host.start.x) * left.x + (onTrunk.y - host.start.y) * left.y) / planAxis;
          if (Math.abs(across) > hostHalfWidth(host.size) + this.tol) refuse("unsupported_geometry", `Move the branch point onto ${name} in plan`, [host.id]);
        }
        const along = (next.x - onTrunk.x) * left.x + (next.y - onTrunk.y) * left.y;
        if (Math.abs(along) < this.tol) refuse("unsupported_geometry", `The branch has to leave ${name} from its side`, [host.id]);
        const side: 1 | -1 = along > 0 ? 1 : -1;
        const downstreamSign = resolveSegmentFlowSign(this.working, host);
        let branchAngleDeg: number | undefined = ep.angleDeg !== undefined && Math.abs(ep.angleDeg - 90) > 1 ? ep.angleDeg : undefined;
        // Auto-detect an explicit 45° upstream lateral branch leg on pipe runs when a 45° branch family exists for this system.
        if (branchAngleDeg === undefined && ep.angleDeg === undefined && host.domain === "pipe") {
          const bdx = next.x - onTrunk.x;
          const bdy = next.y - onTrunk.y;
          const blen = Math.hypot(bdx, bdy);
          if (blen > this.tol) {
            const bx = bdx / blen;
            const by = bdy / blen;
            const pax = axis.x / planAxis;
            const pay = axis.y / planAxis;
            const dotDown = (bx * pax + by * pay) * downstreamSign;
            const dotSide = (bx * -pay + by * pax) * side;
            const degFromSide = (Math.acos(Math.max(-1, Math.min(1, dotSide))) * 180) / Math.PI;
            if (dotDown < -0.5 && Math.abs(degFromSide - 45) <= 2 && pipeBranchForAngle(system.systemKind, size.shape === "pipe" ? size : undefined, 45) !== null) {
              branchAngleDeg = 45;
            }
          }
        }
        const lateral = branchAngleDeg === undefined ? undefined : { angleDeg: branchAngleDeg, downstreamSign };
        const at = hostedPoints(host, s, side, undefined, undefined, 0, undefined, lateral);
        return {
          kind: "run_branch",
          ref: null,
          position: at.branch,
          outward: at.outward,
          size: null,
          label: name,
          branch: {
            host,
            s,
            side,
            ...lateral,
          },
          ...(host.partition ? { zone: host.partition.zone } : {}),
        };
      }
    }
  }
}

/** The route's height where it meets an end: where it starts, or after its last rise or drop. */
function heightAt(cmd: RouteRun, which: "start" | "end"): number {
  if (which === "start") return cmd.elevationMm;
  return [...cmd.points].reverse().find((p) => p.elevationMm !== undefined)?.elevationMm ?? cmd.elevationMm;
}

/**
 * How far a run has to sit below (or above) a down- (up-) facing connector to
 * turn level: the system's 90° elbow plus the shortest straight piece.
 */
/** The fitting type a run turns with. */
const ELBOW: RunFitting["fittingType"] = "elbow";

function turnDepthMm(system: MepSystem, size: RunSize, domain: RouteRun["domain"], minStraightMm: number): number {
  const choice = chooseFitting(system, ELBOW, domain, [size], 90, undefined);
  const rf = resolveFitting(null, { fittingType: ELBOW, ports: [], domain, angleDeg: 90, ...choice.fields });
  return (rf ? elbowTakeoffMm(rf, sizeWidthOf(size), 90) : sizeWidthOf(size)) + minStraightMm;
}

/** Nodes of the route in 3D, anchors included, before fittings are chosen. */
function routeNodes(b: RouteBuilder, start: Anchor | null, end: Anchor | null, turnDepth: (a: Anchor) => number, slopeAngles: readonly number[] = [45], heightGiven = false): RunPoint[] {
  const { cmd } = b;
  const tol = b.model.settings.connectorToleranceMm;
  const len = (mm: number): string => lengthText(mm, unitSystemOf(b.model));
  // A bound the sentence tells the person to meet rounds the safe way.
  const atLeast = (mm: number): string => lengthText(mm, unitSystemOf(b.model), { round: "up" });
  const atMost = (mm: number): string => lengthText(mm, unitSystemOf(b.model), { round: "down" });
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  // A height within the connector tolerance of a side-facing connector is that connector's height (not a 0.05 mm slope).
  const snapTo = (a: Anchor | null, h: number): number => (a && a.kind !== "run_branch" && !isVertical(a.outward) && Math.abs(a.position.z - h) <= tol ? a.position.z : h);
  let plan: Array<Vec2 & { elevationMm?: number }> = cmd.points.map((p) => ({ x: r3(p.x), y: r3(p.y), ...(p.elevationMm !== undefined ? { elevationMm: r3(p.elevationMm) } : {}) }));
  const lastRise = [...plan].reverse().find((p) => p.elevationMm !== undefined);
  if (lastRise?.elevationMm !== undefined) lastRise.elevationMm = snapTo(end, lastRise.elevationMm);
  const given = r3(cmd.elevationMm);
  const fromStart = snapTo(start, given);
  // With no rise along the way, the run is one height end to end: either connector can set it.
  const elev = fromStart !== given || lastRise ? fromStart : snapTo(end, given);
  const finalElev = lastRise?.elevationMm ?? elev;
  const nodes: RunPoint[] = [];
  const samePlan = (a: Vec2, q: RunPoint) => Math.hypot(a.x - q.x, a.y - q.y) <= tol;

  // Straight vertical drop or rise between two vertically aligned ends that face each other: a top/bottom trunk
  // takeoff, an open run end (the top of a vertical run) or a part connector facing down onto that end.
  if (start && end && straightVerticalJoin(start, end, cmd.points, tol)) {
    const dz = end.position.z - start.position.z;
    if (Math.abs(dz) <= tol || Math.sign(dz) !== Math.sign(start.outward.z)) {
      const down = start.outward.z < 0;
      const where = Math.abs(dz) <= tol ? `both are at ${len(start.position.z)}` : `${end.label} is at ${len(end.position.z)}, ${len(Math.abs(dz))} ${dz < 0 ? "below" : "above"} ${start.label} at ${len(start.position.z)}`;
      refuse("unsupported_geometry", `${start.label} faces ${down ? "down" : "up"}, so ${end.label} has to sit ${down ? "below" : "above"} it by at least the shortest straight piece; ${where}`);
    }
    // Keep both existing ports fixed. Within connector tolerance the new piece
    // follows one plumb axis, anchored to the takeoff when it ends on a trunk.
    const axis = end.kind === "run_branch" ? end.position : start.position;
    return [p3(axis.x, axis.y, start.position.z), p3(axis.x, axis.y, end.position.z)];
  }

  const enter = (a: Anchor, elev: number): RunPoint[] => {
    const P = a.position;
    if (a.kind === "run_branch") {
      if (isVertical(a.outward)) {
        if (Math.abs(P.z - elev) <= tol) return [P];
        if (Math.sign(elev - P.z) !== Math.sign(a.outward.z)) {
          const down = a.outward.z < 0;
          const depth = turnDepth(a);
          refuse("unsupported_geometry", `${a.label} leaves from its ${down ? "bottom" : "top"} face ${down ? "downward" : "upward"}, so the run has to be ${down ? "below" : "above"} it (it is at ${len(P.z)}) by about ${atLeast(depth)} or more for a 90° elbow plus the shortest straight piece: at ${down ? atMost(P.z - depth) : atLeast(P.z + depth)} or ${down ? "lower" : "higher"}`);
        }
        return [P, round3(p3(P.x, P.y, elev))];
      }
      return [P];
    }
    if (isVertical(a.outward)) {
      if (a === start && Math.abs(P.z - elev) <= tol && allowsTurnAtStart(b.model, cmd)) return [P];
      if (Math.abs(P.z - elev) <= tol || Math.sign(elev - P.z) !== Math.sign(a.outward.z)) {
        const down = a.outward.z < 0;
        const depth = turnDepth(a);
        refuse("unsupported_geometry", `${a.label} faces ${down ? "down, so the run has to be below it" : "up, so the run has to be above it"} (it is at ${len(P.z)}) by about ${atLeast(depth)} or more for a 90° elbow plus the shortest straight piece: at ${down ? atMost(P.z - depth) : atLeast(P.z + depth)} or ${down ? "lower" : "higher"}`);
      }
      return [P, round3(p3(P.x, P.y, elev))];
    }
    if (Math.abs(P.z - elev) > tol) {
      // A waypoint sets the final height independently of the route's
      // starting height. Omitting the latter cannot change that waypoint.
      const fixedEnd = a === end && lastRise !== undefined;
      const inherited = heightGiven && !fixedEnd ? heightIfLeftOut(b.model, cmd) : undefined;
      const offer = inherited !== undefined && Math.abs(inherited - P.z) <= tol;
      const action = fixedEnd ? "set the last height change to that height" : "route at that height";
      refuse("unsupported_geometry", `${a.label} is at ${len(P.z)}; ${action} to meet it${offer ? ", or leave the height out and the route takes the connector's height" : ""}`);
    }
    return [P];
  };

  let cur = elev;
  if (start) {
    nodes.push(...enter(start, elev));
    if (start.kind === "run_branch") {
      const dropPt = plan[0];
      plan = plan.slice(1);
      if (isVertical(start.outward) && dropPt?.elevationMm !== undefined && samePlan(dropPt, start.position) && Math.abs(dropPt.elevationMm - cur) > tol) {
        nodes.push(round3(p3(start.position.x, start.position.y, dropPt.elevationMm)));
        cur = dropPt.elevationMm;
      }
    }
    const first = nodes[nodes.length - 1];
    if (first && plan[0] && plan[0].elevationMm === undefined && samePlan(plan[0], first)) plan = plan.slice(1);
  }
  let tail: RunPoint[] = [];
  if (end) {
    tail = enter(end, finalElev).reverse();
    if (end.kind === "run_branch") plan = plan.slice(0, -1);
    const meet = tail[0];
    const last = plan[plan.length - 1];
    if (meet && last && last.elevationMm === undefined && samePlan(last, meet)) plan = plan.slice(0, -1);
  }
  // Height changes along the run: straight up / down at the point, or a slope (45°, 60°, 22½°) towards the next point.
  const style = cmd.riseStyle ?? "vertical";
  const slopeDeg = style === "vertical" ? 90 : Number(style);
  if (style !== "vertical" && !slopeAngles.some((a) => Math.abs(a - slopeDeg) < 0.01) && plan.some((p) => p.elevationMm !== undefined)) {
    refuse("unsupported_geometry", `This run's elbows don't turn ${turnAnglesWords([slopeDeg])}, so it can't rise or drop on a ${turnAnglesWords([slopeDeg])} slope; it slopes at ${turnAnglesWords(slopeAngles)}, or rises straight up`);
  }
  const perPlan = 1 / Math.tan((slopeDeg * Math.PI) / 180);
  plan.forEach((p, i) => {
    nodes.push(p3(p.x, p.y, cur));
    const to = p.elevationMm;
    if (to === undefined || Math.abs(to - cur) <= tol) return;
    if (style === "vertical") {
      nodes.push(p3(p.x, p.y, to));
    } else {
      const next = plan[i + 1] ?? tail[0];
      const run = next ? Math.hypot(next.x - p.x, next.y - p.y) : 0;
      const dz = Math.abs(to - cur);
      const reach = Math.round(dz * perPlan * 1000) / 1000;
      const word = turnAnglesWords([slopeDeg]);
      if (!next || run < tol) refuse("unsupported_geometry", `A ${word} ${to > cur ? "rise" : "drop"} at point ${i + 1} needs a point after it to slope towards`);
      if (run < reach - tol) refuse("min_straight_length", `A ${word} ${to > cur ? "rise" : "drop"} of ${len(dz)} at point ${i + 1} needs ${atLeast(reach)} of run before the next point; there is ${len(run)}`);
      nodes.push(round3(p3(p.x + ((next.x - p.x) / run) * reach, p.y + ((next.y - p.y) / run) * reach, to)));
    }
    cur = to;
  });
  nodes.push(...tail);

  const out: RunPoint[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (prev && len3(sub3(n, prev)) <= tol) continue;
    out.push(n);
  }
  return out;
}

/** A leg climbing 1:1 (45°) in a vertical plane. */
export function isSlope45(v: RunPoint): boolean {
  const plan = Math.hypot(v.x, v.y);
  return plan > 0.01 && Math.abs(Math.abs(v.z) - plan) < 0.01 * Math.max(1, plan / 1000);
}

/**
 * What to draw instead, when a side branch's leg misses the way its takeoff
 * faces. A lateral (a 45° wye) enters its trunk pointing downstream, so the
 * branch pipe heads back upstream at that angle; a leg drawn the other way,
 * or square with `angleDeg` given, is told where its next point goes.
 * `sign` is 1 for a route leaving the trunk, -1 for one arriving.
 */
function lateralHint(elements: Readonly<Record<string, BimElement>>, anchor: Anchor, leg: RunPoint, sign: 1 | -1, onTrunk: RunPoint | undefined, units: UnitSystem): string {
  const br = anchor.branch;
  if (anchor.kind !== "run_branch" || !br || br.face || br.dir || !onTrunk) return "";
  const out = anchor.outward;
  const outPlan = Math.hypot(out.x, out.y);
  const legPlan = Math.hypot(leg.x, leg.y);
  if (outPlan < 1e-6 || legPlan < 1e-6) return "";
  // A round distance out, in the model's own units: 3'-0" or 1 m.
  const reach = units === "imperial" ? 3 * MM_PER_FT : 1000;
  // The aim point in the model's units, like every other length a person reads.
  const aim = `x ${lengthText(onTrunk.x + (out.x / outPlan) * reach, units)}, y ${lengthText(onTrunk.y + (out.y / outPlan) * reach, units)}`;
  const words = sign === 1 ? `put the next point toward ${aim}` : `come in from the direction of ${aim}`;
  if (br.angleDeg !== undefined) {
    return `. A ${Math.round(br.angleDeg)}° branch enters the trunk pointing downstream, so its pipe heads back upstream at ${Math.round(br.angleDeg)}° to the trunk: ${words} (${lengthText(reach, units)} out from the trunk), or leave out angleDeg for a square branch`;
  }
  const axis = segmentAxis(br.host);
  const axisPlan = Math.hypot(axis.x, axis.y);
  if (axisPlan < 1e-6) return "";
  const alongDown = (((leg.x * axis.x + leg.y * axis.y) / (legPlan * axisPlan)) * sign) * resolveSegmentFlowSign(elements, br.host);
  const squareness = Math.abs((leg.x * out.x + leg.y * out.y) / (legPlan * outPlan));
  // Drawn near 45° but heading downstream: a wye can't take it that way.
  if (alongDown > 0.5 && Math.abs(squareness - Math.SQRT1_2) < 0.05) {
    return `. This leg heads downstream at 45°; a 45° branch enters the trunk pointing downstream, so its pipe has to head upstream. Draw it toward the upstream side, or square to the trunk`;
  }
  return "";
}

/** Why a leg can't be built, with the code to refuse it under (never read back from the sentence, which prints in the model's units). */
interface LegIssue {
  readonly code: "min_straight_length" | "unsupported_geometry";
  readonly message: string;
}

function legIssue(i: number, v: RunPoint, minStraight: number, pipe = false, pipeAngles?: readonly number[], riseSlopes?: readonly number[], units: UnitSystem = DEFAULT_UNIT_SYSTEM, workFrameDeg = 0, joinedDeg: readonly number[] = []): LegIssue | null {
  const geometry = (message: string): LegIssue => ({ code: "unsupported_geometry", message });
  // Pipe may be pitched off level up to MAX_PITCH_IN_PER_FT (a sloped drain).
  const flat = Math.abs(v.z) < 0.01 || (pipe && Math.abs(v.z) <= (Math.hypot(v.x, v.y) * MAX_PITCH_IN_PER_FT) / 12 + 0.01);
  const plumb = isPlumbLeg(v);
  const slopes = riseSlopes ?? (pipe && pipeAngles ? pipeAngles.filter((a) => a < 90) : [45]);
  if (!flat && !plumb && !isSlope45(v) && !isSlopeAt(v, slopes)) {
    const at = `at a ${turnAnglesWords(slopes.length > 0 ? slopes : [45])} slope`;
    if (Math.abs(v.z) < 25.4) return geometry(`Leg ${i + 1} is ${fineLengthText(Math.abs(v.z), units)} off level, so it reads as a slope; legs run level, straight up and down, or ${at}. Check the heights of the endpoints and any intermediate points`);
    return geometry(`Leg ${i + 1} climbs at an angle; legs run level, straight up and down, or ${at}`);
  }
  if (!plumb) {
    const planWhy = ductLegPlanIssue(i, v, pipe, pipeAngles, workFrameDeg, units, minStraight, joinedDeg);
    if (planWhy) return geometry(planWhy);
  }
  const length = len3(v);
  if (length < minStraight - 1e-3) return { code: "min_straight_length", message: `Leg ${i + 1} would be ${lengthText(length, units)}; the shortest straight piece is ${lengthText(minStraight, units, { round: "up" })}` };
  return null;
}

/**
 * Whether the "+" grip offers runs for a part connector of this domain. Every
 * run domain routes; a domain whose parts are joined by links rather than by
 * a drawn run (the one `connectorDomainOf` shares with profiles) is left out.
 */
export function gripRoutesDomain(domain: RunSegment["domain"]): boolean {
  return connectorDomainOf(domain) !== connectorDomainOf("profile");
}

function routeRun(model: ModelState, given: Extract<RoutingCommand, { type: "route_run" }>): ExecuteResult {
  const cmd = withRouteHeight(model, given);
  if (!sizeFitsDomain(cmd.size, cmd.domain)) refuse("invalid_value", `${sizeLabel(cmd.size)} isn't a ${domainWord(cmd.domain)} size`);
  const profile = cmd.domain === "profile";
  if (profile) {
    if (!peerReads(ROUTING_PROFILE_FEATURE)) refuse("unsupported_geometry", "This model server does not store profile paths yet");
    const why = profileSizeIssue(cmd.system.kind, cmd.size);
    if (why) refuse("invalid_value", why);
    if ((cmd.from && cmd.from.kind !== "run_end") || (cmd.to && cmd.to.kind !== "run_end") || cmd.capEnd) {
      refuse("unsupported_geometry", "Profile paths support open ends and continuations. Equipment connections, branches and end caps are not available");
    }
  }
  if (cmd.size.shape === "oval" && cmd.size.width < cmd.size.height) refuse("invalid_value", "A flat oval is wider than it is tall; swap the width and height");
  if (cmd.domain !== "duct" && cmd.domain !== "pipe" && cmd.insulation) refuse("invalid_value", "Insulation goes on duct and pipe");
  const b = new RouteBuilder(model, cmd);
  const level = requireKind(b.reader.get(asElementId(cmd.levelId)), "level");
  const system = b.system();
  const rules = systemRules(system.systemKind);
  // Only slots this run fills: a pick in another slot is refused by name, never dropped (#1253).
  const routeFittings = routeFittingOverrides(cmd.fittings, cmd.domain, cmd.domain === "pipe" && isGravity(system.systemKind));
  const turnRow = turnFamilyRow(routeFittings ? { ...system, fittingDefaults: { ...(system.fittingDefaults ?? {}), ...routeFittings } } : system, cmd.size);
  const sizeWhy = turnRow?.sizeIssue?.(cmd.size) ?? null;
  if (sizeWhy) refuse("invalid_value", sizeWhy);
  if ((cmd.from?.kind === "run_branch" || cmd.to?.kind === "run_branch") && domainHasFamilies(cmd.domain) && !fittingFamilies().some((f) => f.domain === cmd.domain && f.fittingTypes.includes(rules.branch))) {
    refuse("unsupported_geometry", `${domainWord(cmd.domain)[0]?.toUpperCase()}${domainWord(cmd.domain).slice(1)} doesn't branch: no ${domainWord(cmd.domain)} fitting here makes a ${fittingLabel(rules.branch, rules, cmd.size).toLowerCase()}. End the run at a box and route on from it`);
  }
  const insulation = cmd.domain === "duct" || cmd.domain === "pipe" ? routeInsulation(system, cmd.insulation) : undefined;
  // A branch end takes its direction from the next point, or from the other end when there is none.
  const branchFirst = cmd.from?.kind === "run_branch" && cmd.to !== undefined && cmd.to.kind !== "run_branch";
  let start: Anchor | null = null;
  let end: Anchor | null = null;
  if (branchFirst && cmd.to && cmd.from) {
    end = b.anchor(cmd.to, level, system, "end");
    start = b.anchor(cmd.from, level, system, "start", { x: end.position.x, y: end.position.y });
  } else {
    start = cmd.from ? b.anchor(cmd.from, level, system, "start") : null;
    end = cmd.to ? b.anchor(cmd.to, level, system, "end", start && start.kind !== "run_branch" ? { x: start.position.x, y: start.position.y } : null) : null;
  }
  if (start?.ref && end?.ref && start.ref.elementId === end.ref.elementId && start.ref.port === end.ref.port) refuse("invalid_value", "A route can't start and end on the same connector");  if (start?.kind === "run_branch" && end?.kind === "run_branch" && start.branch?.host.id === end.branch?.host.id) refuse("unsupported_geometry", "A route can't leave and rejoin the same trunk");

  const fitSystem: MepSystem = routeFittings ? { ...system, fittingDefaults: { ...(system.fittingDefaults ?? {}), ...routeFittings } } : system;
  const turnDepth = (a: Anchor) => turnDepthMm(fitSystem, a.size ?? cmd.size, cmd.domain, model.settings.minStraightMm);
  const pipeAngles = cmd.domain === "pipe" ? pipeTurnAngles(system.systemKind, cmd.size.shape === "pipe" ? cmd.size : undefined) : undefined;
  const maxTurn = anyAngleTurnLimit(cmd.domain) ?? undefined;
  // Rises slope at the angles the run's elbow families are made for (`runSlopeAngles`).
  const riseSlopes = runSlopeAngles(cmd.domain, system.systemKind, cmd.size);
  // A route already drawn on the centreline an eccentric transition puts it on starts there; one drawn straight on is moved onto it once it is built.
  const joinedAt = new Map<Anchor, RunPoint>();
  const lastHeight = [...cmd.points].reverse().find((p) => p.elevationMm !== undefined)?.elevationMm ?? cmd.elevationMm;
  const onShiftedCentre = (a: Anchor | null, drawn: Vec2 | undefined, heightMm: number): Anchor | null => {
    if (!a?.size || !a.ref || !drawn || isVertical(a.outward)) return a;
    const shift = routeTransitionShift(fitSystem, cmd.domain, a.size, cmd.size, a.outward);
    if (!shift || len3(shift) <= model.settings.connectorToleranceMm) return a;
    const t = unit3(a.outward);
    const along = (drawn.x - a.position.x) * t.x + (drawn.y - a.position.y) * t.y;
    const across = { x: drawn.x - a.position.x - t.x * along, y: drawn.y - a.position.y - t.y * along };
    const tol = model.settings.connectorToleranceMm;
    if (Math.hypot(across.x - shift.x, across.y - shift.y) > tol || Math.abs(heightMm - (a.position.z + shift.z)) > tol) return a;
    const seated: Anchor = { ...a, position: round3(add3(a.position, shift)) };
    joinedAt.set(seated, a.position);
    return seated;
  };
  start = onShiftedCentre(start, cmd.points[0], cmd.elevationMm);
  end = onShiftedCentre(end, cmd.points[cmd.points.length - 1], lastHeight);
  let nodes = routeNodes(b, start, end, turnDepth, riseSlopes, given.elevationMm !== undefined);
  if (nodes.length < 2) refuse("invalid_value", "A route needs at least two points far enough apart");
  if (profile && (b.otherLevels.size > 0 || nodes.some((point) => Math.abs(point.z - (nodes[0]?.z ?? point.z)) > 0.001))) {
    refuse("unsupported_geometry", "A profile path stays level. Use separate level runs instead of a riser or slope");
  }
  const minStraight = model.settings.minStraightMm;
  const pipe = cmd.domain === "pipe";
  const autoPumped =
    isGravity(system.systemKind) &&
    ((cmd.from !== undefined && isPumpedEndpoint(b.working, cmd.from)) ||
      (cmd.to !== undefined && cmd.to.kind === "part" && isPumpedEndpoint(b.working, cmd.to)));
  const pumped = pipe ? (cmd.pumped ?? autoPumped) : false;
  const gravity = pipe && isGravity(system.systemKind) && !pumped;
  // A system graded only when given a slope (it drains back by gravity) falls as gravity liquid does when given one; absent, it stays level.
  const rule = pipe ? gradeRule(system.systemKind) : "as_drawn";
  const onRequest = rule === "when_given";
  const asked = cmd.slopeInPerFt !== undefined || cmd.flow !== undefined;
  // Pressure pipe and every run that isn't pipe run as drawn: say so rather than drop the slope. (A pack's kind the kernel doesn't size is left to its pack.)
  if (asked && !pumped && rule === "as_drawn") {
    refuse("invalid_value", `${system.name} is ${pipe ? "pressure pipe" : domainWord(cmd.domain)}, which runs as drawn: slope and flow grade gravity pipe. Leave them out, or give each point the height you want`);
  }
  if (onRequest && cmd.flow !== undefined && cmd.slopeInPerFt === undefined) {
    refuse("invalid_value", `${system.name} stays level unless you give a slope; give the slope with the flow (1/8" per ft, say) so it drains back by gravity`);
  }
  const graded = gravity || (onRequest && cmd.slopeInPerFt !== undefined);

  // Gravity liquid, and a system given a slope it takes on request: level legs fall towards the downstream end. A fixed connection keeps its height; a branch on a stack finds its own.
  if (graded && cmd.size.shape === "pipe") {
    const inches = Math.round((cmd.size.nominalMm / 25.4) * 1000) / 1000;
    // Graded on request: no minimum fall of its own, the slope given is the grade.
    const need = gravity ? minSlopeFor(inches, system.design?.pipe) : 0;
    const slope = cmd.slopeInPerFt ?? need;
    if (!slopeMeets(slope, need)) refuse("invalid_value", `${inPerFtLabel(slope, unitSystemOf(model))} is flatter than the ${inPerFtLabel(need, unitSystemOf(model), true)} ${system.name} needs for ${inches}" pipe; change the system's slope rule to go flatter`);
    const flowWithPoints = cmd.flow ? cmd.flow === "with_points" : start?.kind !== "run_branch";
    const kindOf = (a: Anchor | null): "rigid" | "slide" | "free" => (!a ? "free" : a.branch?.dir ? "slide" : "rigid");
    const down = flowWithPoints ? end : start;
    const up = flowWithPoints ? start : end;
    const downEnd: "first" | "last" = flowWithPoints ? "last" : "first";
    const upEnd: "first" | "last" = downEnd === "last" ? "first" : "last";
    const fixed = kindOf(down) === "rigid" ? downEnd : kindOf(up) === "rigid" ? upEnd : kindOf(down) === "slide" && kindOf(up) === "free" ? upEnd : "first";
    // A terminal plumb drop or rise drawn to a named height must still
    // end there after grading. Its vertical leg absorbs the change in fall
    // just as it would at a fixed connector. A free plan leg stays free.
    const fixedStub = fixed === "first" && !end && cmd.points.at(-1)?.elevationMm !== undefined &&
      isVertical(sub3(nodes[nodes.length - 1]!, nodes[nodes.length - 2]!));
    const other = fixedStub ? "rigid" : fixed === downEnd ? kindOf(up) : kindOf(down);
    const pitched = pitchNodes(nodes, { flowWithPoints, inPerFt: slope, fixed, other, tol: model.settings.connectorToleranceMm, minStraightMm: minStraight, units: unitSystemOf(model) });
    if ("refusal" in pitched) refuse("unsupported_geometry", pitched.refusal);
    nodes = pitched.nodes;
    // A branch on a stack meets it where the slope brings it.
    const slide = (a: Anchor | null, node: RunPoint | undefined): Anchor | null => {
      if (!a?.branch?.dir || !node) return a;
      const axis = segmentAxis(a.branch.host);
      const s = Math.round((node.z - a.branch.host.start.z) * Math.sign(axis.z) * 1000) / 1000;
      return { ...a, position: node, branch: { ...a.branch, s } };
    };
    start = slide(start, nodes[0]);
    end = slide(end, nodes[nodes.length - 1]);
  }

  // Legs, merging straight-through points.
  const pts: RunPoint[] = [];
  for (const n of nodes) {
    const a = pts[pts.length - 2];
    const m = pts[pts.length - 1];
    if (a && m && angleBetween(sub3(m, a), sub3(n, m)) < 0.5) pts[pts.length - 1] = n;
    else pts.push(n);
  }
  const workDeg = workingAngleOf(model);
  // Legs may also sit square to what the run joins: a part's connector set off the building's axes, the open end it continues.
  const joinedDeg = pipe ? joinedFramesDeg([start, end].flatMap((a) => (a ? [a.outward] : [])), pipeAngles, workDeg) : [];
  const legs: RunPoint[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const from = pts[i];
    const to = pts[i + 1];
    if (!from || !to) continue;
    const v = sub3(to, from);
    // Small pipe may be shorter than the model's setting (`shortestStraightMm`); its fittings' take-outs are checked once they are chosen.
    const issue = legIssue(i, v, shortestStraightMm(model.settings, cmd.size), pipe, pipeAngles, riseSlopes, unitSystemOf(model), workDeg, joinedDeg);
    if (issue) {
      // A leg turning out of an up- or down-facing connector: say how deep the turn needs, not just this leg.
      const at = i === 0 ? start : i + 2 === pts.length ? end : null;
      // Straight between two vertical ends facing each other: there is no turn to make room for.
      if (pts.length === 2 && start && end && isVertical(start.outward) && isVertical(end.outward) && isVertical(v)) {
        refuse(issue.code, `${issue.message}. ${end.label} is ${lengthText(Math.abs(v.z), unitSystemOf(model))} ${v.z > 0 ? "above" : "below"} ${start.label}, so the straight piece joining them is too short: move one of them until the gap is at least the shortest straight piece`);
      }
      const turn = at && at.kind !== "run_branch" && isVertical(at.outward) ? ` ${at.label} faces ${at.outward.z < 0 ? "down" : "up"}: leave about ${lengthText(turnDepth(at), unitSystemOf(model), { round: "up" })} between it and the level run (a 90° elbow plus the shortest straight piece)` : "";
      refuse(issue.code, turn ? `${issue.message}.${turn}` : issue.message);
    }
    legs.push(dir3(v));
  }
  const turns: number[] = [];
  // Pipe turns between pitched legs are a few degrees off square: the fittings are pitched to match.
  const turnTol = pipe ? PIPE_TURN_TOLERANCE_DEG : 0.5;
  for (let i = 0; i + 1 < legs.length; i++) {
    const a = legs[i];
    const c = legs[i + 1];
    if (!a || !c) continue;
    const turn = Math.round(angleBetween(a, c) * 100) / 100;
    const elbow = elbowTurnFor(pipe, turn, turnTol, i + 2, pipeAngles, maxTurn);
    if (typeof elbow === "string") refuse("unsupported_geometry", elbow);
    turns.push(elbow);
  }
  const firstLeg = legs[0];
  const lastLeg = legs[legs.length - 1];
  if (!firstLeg || !lastLeg) refuse("invalid_value", "A route needs at least one straight piece");
  // An elbow right on the straight piece's open end the route starts on: the turn is between that piece and the first leg.
  const straightDot = straightJoinDot(cmd.domain);
  const turnOn = allowsTurnAtStart(b.model, cmd) && start?.ref && dot3(firstLeg, start.outward) < straightDot ? start.ref : null;
  let turnAtStartDeg: number | null = null;
  if (turnOn && start) {
    if (start.size) refuse("profile_incompatible", `An elbow right at ${start.label} has to be its size; route straight out first to change size`, [turnOn.elementId]);
    if (hasSides(cmd.size) && (Math.abs(start.outward.z) > 1e-6 || Math.abs(firstLeg.z) > 1e-6)) {
      refuse("unsupported_geometry", `A ${sizeLabel(cmd.size)} run turns up or down from ${start.label} only after a straight piece; turn it sideways here, or route straight out and rise`, [turnOn.elementId]);
    }
    const elbow = elbowTurnFor(pipe, Math.round(angleBetween(start.outward, firstLeg) * 100) / 100, turnTol, 1, pipeAngles, maxTurn);
    if (typeof elbow === "string") refuse("unsupported_geometry", elbow, [turnOn.elementId]);
    turnAtStartDeg = elbow;
  }
  const branchAligned = (leg: RunPoint, outward: RunPoint, sign: 1 | -1, anchor: Anchor): boolean => {
    const d3 = dot3(leg, outward) * sign;
    if (d3 >= (anchor.kind === "run_end" ? straightDot : 0.999)) return true;
    // Pitched pipe branches tilt slightly off horizontal along z while staying exact in plan.
    if (pipe && anchor.kind === "run_branch" && !isVertical(leg) && !isVertical(outward)) {
      const lPlan = Math.hypot(leg.x, leg.y);
      const oPlan = Math.hypot(outward.x, outward.y);
      if (lPlan > 1e-6 && oPlan > 1e-6 && Math.abs(leg.z) <= (lPlan * MAX_PITCH_IN_PER_FT) / 12 + 0.01) {
        const d2 = ((leg.x * outward.x + leg.y * outward.y) / (lPlan * oPlan)) * sign;
        return d2 >= 0.999;
      }
    }
    return false;
  };
  if (start && !turnOn && !branchAligned(firstLeg, start.outward, 1, start)) refuse("unsupported_geometry", `The run has to leave ${start.label} straight out of it${lateralHint(b.working, start, firstLeg, 1, pts[0], unitSystemOf(model))}`);
  if (end && !branchAligned(lastLeg, end.outward, -1, end)) refuse("unsupported_geometry", `The run has to arrive at ${end.label} straight into it${lateralHint(b.working, end, lastLeg, -1, pts[pts.length - 1], unitSystemOf(model))}`);
  for (const a of [start, end]) {
    if (!a?.size) continue;
    if (profile) refuse("profile_incompatible", "Profile paths can continue only with the same cross-section");
    const why = transitionReason(a.size, cmd.size);
    if (why) refuse("profile_incompatible", why);
  }
  // A duct branch too large for its trunk face is tapped at the largest that face takes, with a transition up to the size drawn.
  let tapSize: RunSize | null = null;
  let tapReach = 0;
  if (start?.branch || end?.branch) {
    const branch = start?.branch ?? end?.branch;
    const host = branch?.host;
    if (host && branch) {
      const riserTarget = branch.dir ? riserBranchFitTarget(host.size, branch.dir, segmentWidthAxis(b.working, host)) : null;
      const wide = riserTarget?.trunk ?? host.size;
      const fitFace = riserTarget?.face ?? branch.face;
      const fits = (size: RunSize) => branchFitsTrunk(size, wide, fitFace, rules.branchMayEqualTrunk, branch.t).ok;
      if (!fits(cmd.size)) {
        const narrowed = cmd.domain === "duct" ? narrowedBranch(cmd.size, wide, fitFace, rules.branchMayEqualTrunk) : null;
        if (!narrowed || !fits(narrowed)) {
          const reason = branchFitMessage(cmd.size, wide, fitFace, rules.branchMayEqualTrunk, "the", branch.t);
          refuse("profile_incompatible", `${reason ? reason[0]!.toUpperCase() + reason.slice(1) : `A ${sizeLabel(cmd.size)} branch won't fit the ${sizeLabel(wide)} trunk`}; make the branch smaller`, [host.id]);
        }
        tapSize = narrowed;
        const choice = chooseFitting(fitSystem, rules.branch, cmd.domain, [narrowed], undefined, wide);
        const rf = resolveFitting(null, { fittingType: rules.branch, ports: [], domain: cmd.domain, ...choice.fields });
        tapReach = rf ? takeoffDepth(rf, narrowed) : 0;
      }
    }
  }

  // Rectangular and flat oval duct: every turn has to be one an elbow makes, and a turn that leaves the duct on its side gets a transition back.
  const sided = cmd.domain === "duct" && (cmd.size.shape === "rect" || cmd.size.shape === "oval");
  const onSideAfter = new Map<number, number>();
  if (sided) {
    const startWidth = start?.ref && isVertical(firstLeg) ? portWidthAxis(b.working, start.ref) : null;
    const frames = planDuctFrames(legs, cmd.size, startWidth);
    if (!frames.ok) refuse("unsupported_geometry", frames.reason);
    const joining = end?.ref && isVertical(lastLeg) && hasSides(cmd.size) ? portWidthAxis(b.working, end.ref) : null;
    if (joining && Math.abs(dot3(joining, frames.widthAtEnd)) < 0.999) {
      refuse("unsupported_geometry", `${end?.label ?? "That riser"} is turned the other way; this ${sizeLabel(cmd.size)} riser would meet it twisted. Rise from a leg running the same way, or join it with square or round duct`);
    }
    for (const turn of frames.onSide) {
      const angle = turns[turn] ?? 90;
      const choice = chooseFitting(fitSystem, ELBOW, cmd.domain, [cmd.size, onItsSide(cmd.size)], angle, undefined);
      const rf = resolveFitting(null, { fittingType: ELBOW, ports: [], domain: cmd.domain, angleDeg: angle, ...choice.fields });
      onSideAfter.set(turn, rf ? elbowTakeoffMm(rf, sizeWidthOf(cmd.size), angle) : 0);
    }
  }

  // Ids.
  const prefix = cmd.idPrefix;
  const segId = (i: number) => asElementId(`${prefix}-s${i + 1}`);
  let fittingCount = 0;
  const nextFittingId = () => asElementId(`${prefix}-f${++fittingCount}`);
  const partition: Partition = { level: level.name, zone: cmd.zone ?? start?.zone ?? end?.zone ?? "Z1", discipline: discipline(system.systemKind) };
  const base = { version: 0, authoredRev: {}, partition, domain: cmd.domain, systemId: system.id, levelId: level.id, ...(insulation ? { insulation } : {}) } as const;

  // Straight pieces, and what joins each to the next: the elbow at a turn, or the transition that sets a duct on its side back upright.
  const segments: RunSegment[] = [];
  const legOf: number[] = [];
  // A transition's body grows from its `near` side, so the piece beyond it gives up the length.
  const joints: Array<{ kind: "elbow"; angle: number; leg: number } | { kind: "transition"; nearIsBefore: boolean } | { kind: "straight" }> = [];
  // A route across floors (to a connector on another one, or down through its own floor): its risers are cut where they pass a building story (never a ceiling, beam or roof datum), so each piece is filed under the floor it runs through.
  const levels = levelsByHeight(model);
  const crossing = levels.length > 1 && (b.otherLevels.size > 0 || pts.some((p) => leavesStorey(levels, level, p.z)));
  // A piece next to an elbow needs the elbow's takeoff plus the shortest straight piece.
  const riserPieceMin = crossing ? turnDepthMm(fitSystem, cmd.size, cmd.domain, minStraight) : 0;
  const floorCuts = (a: RunPoint, z: RunPoint): RunPoint[] => {
    if (!crossing || Math.hypot(z.x - a.x, z.y - a.y) > 0.01) return [];
    const lo = Math.min(a.z, z.z) + level.elevationMm;
    const hi = Math.max(a.z, z.z) + level.elevationMm;
    const up = z.z > a.z;
    const cuts = floorsBetween(levels, level, lo, hi).map((f) => round3(p3(a.x, a.y, f.elevationMm - level.elevationMm)));
    if (!up) cuts.reverse();
    const kept: RunPoint[] = [];
    let last = a;
    for (const c of cuts) {
      if (Math.abs(c.z - last.z) >= riserPieceMin && Math.abs(z.z - c.z) >= riserPieceMin) {
        kept.push(c);
        last = c;
      }
    }
    return kept;
  };
  const addSegment = (from: RunPoint, to: RunPoint, size: RunSize, leg: number) => {
    const id = segId(segments.length);
    if (b.reader.find(id)) refuse("already_exists", `${id} already exists; choose a new id prefix`, [id]);
    const tooThick = insulation ? insulationIssue(size, insulation) : null;
    if (tooThick) refuse("invalid_value", tooThick);
    segments.push({ ...base, id, kind: "run_segment", start: round3(from), end: round3(to), size, links: {}, branches: [], flow: 0, ...(pumped ? { values: { [PUMPED_SEGMENT_KEY]: true } } : {}) });
    legOf.push(leg);
  };
  const lastLegIndex = pts.length - 2;
  for (let i = 0; i + 1 < pts.length; i++) {
    const from = pts[i];
    const to = pts[i + 1];
    const leg = legs[i];
    if (!from || !to || !leg) continue;
    const along = (p: RunPoint, d: number) => round3(p3(p.x + leg.x * d, p.y + leg.y * d, p.z + leg.z * d));
    // Out of an elbow that leaves the duct on its side, or out of a narrowed tap: a short piece, then the transition to the size drawn.
    // The short piece is at least the shortest straight piece, even when the fitting before it reaches less far.
    const head = onSideAfter.has(i - 1) ? { reach: Math.max(minStraight, onSideAfter.get(i - 1) ?? 0), size: onItsSide(cmd.size), why: `Out of the riser at point ${i + 1}, the duct lies on its side and needs a transition back to ${sizeLabel(cmd.size)}` } : i === 0 && start?.branch && tapSize ? { reach: Math.max(minStraight, tapReach), size: tapSize, why: `The ${sizeLabel(cmd.size)} branch is tapped at ${sizeLabel(tapSize)} and needs a transition` } : null;
    const tail = i === lastLegIndex && end?.branch && tapSize ? { reach: Math.max(minStraight, tapReach), size: tapSize, why: `The ${sizeLabel(cmd.size)} branch is tapped at ${sizeLabel(tapSize)} and needs a transition` } : null;
    const a = head ? along(from, head.reach) : from;
    const z = tail ? along(to, -tail.reach) : to;
    if ((head || tail) && dot3(sub3(z, a), leg) < minStraight) {
      refuse("min_straight_length", `${(head ?? tail)?.why ?? ""}; leg ${i + 1} is too short for it. Make the leg longer${head && !tail && onSideAfter.has(i - 1) ? ", or rise from a leg running the same way" : ""}`);
    }
    if (head) {
      addSegment(from, a, head.size, i);
      joints.push({ kind: "transition", nearIsBefore: true });
    }
    let pieceStart = a;
    for (const cut of floorCuts(a, z)) {
      addSegment(pieceStart, cut, cmd.size, i);
      joints.push({ kind: "straight" });
      pieceStart = cut;
    }
    addSegment(pieceStart, z, cmd.size, i);
    if (tail) {
      joints.push({ kind: "transition", nearIsBefore: false });
      addSegment(z, to, tail.size, i);
    }
    const angle = turns[i];
    if (angle !== undefined) joints.push({ kind: "elbow", angle, leg: i });
  }
  const linkSeg = (i: number, port: "start" | "end", ref: PortRef) => {
    const s = segments[i];
    if (s) segments[i] = { ...s, links: { ...s.links, [port]: ref } };
  };
  const fittings: RunFitting[] = [];
  const fitting = (f: Omit<RunFitting, "id" | "version" | "authoredRev" | "partition" | "domain" | "systemId" | "levelId" | "kind">): RunFitting => {
    const id = nextFittingId();
    if (b.reader.find(id)) refuse("already_exists", `${id} already exists; choose a new id prefix`, [id]);
    const host = f.host ? b.working[f.host.segmentId] : undefined;
    // Gravity lines pick turns and branches by flow direction change; lifted runs still pick a gravity branch when joining a gravity trunk.
    const [pa, pb] = f.ports;
    const hostGravity = host?.kind === "run_segment" && pipe && isGravity(system.systemKind) && !isPumpedSegment(host);
    const orientation = !pa ? undefined : hostGravity ? branchOrientation(segmentAxis(host), pa.direction) : gravity && pb ? turnOrientation(pa.direction, pb.direction) : undefined;
    const sizes = f.ports.map((p) => p.size);
    let effectiveSystem = fitSystem;
    if (pipe && (f.fittingType === "wye" || f.fittingType === "tee") && f.angleDeg !== undefined && Math.abs(f.angleDeg - 90) > 1) {
      const slot = slotFor(f.fittingType, sizes, { angleDeg: f.angleDeg, gravity: isGravity(system.systemKind), ...(orientation ? { orientation } : {}) });
      if (!routeFittings?.[slot]) {
        const matched = pipeBranchForAngle(system.systemKind, pa?.size.shape === "pipe" ? pa.size : undefined, f.angleDeg);
        if (matched) {
          effectiveSystem = { ...fitSystem, fittingDefaults: { ...(fitSystem.fittingDefaults ?? {}), [slot]: { family: matched.id } } };
        }
      }
    }
    const choice = chooseFitting(effectiveSystem, f.fittingType, cmd.domain, sizes, f.angleDeg, host?.kind === "run_segment" ? host.size : undefined, orientation);
    const label = choice.branchLabel ? branchLabelOnFace(choice.fields.family, choice.branchLabel, f.host?.face) : null;
    const made: RunFitting = { ...base, id, kind: "run_fitting", ...f, ...choice.fields, ...(label ? { label } : {}) };
    fittings.push(made);
    return made;
  };
  const port = (id: string, position: RunPoint, direction: RunPoint, size: RunSize, link?: PortRef): RunPort => ({ id, position: round3(position), direction: dir3(direction), size, ...(link ? { link } : {}) });
  const elbowAt = (position: RunPoint, angleDeg: number, ports: RunFitting["ports"]): RunFitting => fitting({ fittingType: "elbow", label: fittingLabel("elbow", rules, null, angleDeg), position, angleDeg, ports });

  // Elbows at every turn; transitions where a duct on its side is stood back up.
  joints.forEach((joint, i) => {
    const before = segments[i];
    const after = segments[i + 1];
    if (!before || !after) return;
    if (joint.kind === "straight") {
      linkSeg(i, "end", { elementId: after.id, port: "start" });
      linkSeg(i + 1, "start", { elementId: before.id, port: "end" });
      return;
    }
    const at = before.end;
    const c = dir3(sub3(after.end, after.start));
    const a = dir3(sub3(before.end, before.start));
    const f =
      joint.kind === "elbow"
        ? elbowAt(at, joint.angle, [port("a", at, p3(-a.x, -a.y, -a.z), before.size, { elementId: before.id, port: "end" }), port("b", at, c, after.size, { elementId: after.id, port: "start" })])
        : fitting({
            fittingType: "transition",
            label: fittingLabel("transition", rules, null),
            position: at,
            ports: joint.nearIsBefore
              ? [port("a", at, p3(-a.x, -a.y, -a.z), before.size, { elementId: before.id, port: "end" }), port("b", at, c, after.size, { elementId: after.id, port: "start" })]
              : [port("a", at, c, after.size, { elementId: after.id, port: "start" }), port("b", at, p3(-a.x, -a.y, -a.z), before.size, { elementId: before.id, port: "end" })],
          });
    const nearIsBefore = joint.kind === "elbow" || joint.nearIsBefore;
    linkSeg(i, "end", { elementId: f.id, port: nearIsBefore ? "a" : "b" });
    linkSeg(i + 1, "start", { elementId: f.id, port: nearIsBefore ? "b" : "a" });
  });

  // Each end: straight onto the connector, through a transition, as a new branch, capped, or left open.
  const edits = new Map<ElementId, BimElement>();
  const anchorEdit = (ref: PortRef, link: PortRef) => {
    const current = edits.get(ref.elementId) ?? b.working[ref.elementId];
    if (!current) refuse("element_not_found", `${ref.elementId} does not exist`, [ref.elementId]);
    const next = withLink(current, ref.port, link);
    if (!next) refuse("element_not_found", `${ref.elementId} has no connector ${ref.port}`, [ref.elementId]);
    edits.set(ref.elementId, next);
  };
  const close = (a: Anchor | null, which: "start" | "end") => {
    const i = which === "start" ? 0 : segments.length - 1;
    const seg = segments[i];
    const leg = which === "start" ? firstLeg : lastLeg;
    if (!seg) return;
    const at = which === "start" ? seg.start : seg.end;
    const intoRun = which === "start" ? leg : p3(-leg.x, -leg.y, -leg.z);
    if (!a) {
      if (which === "end" && cmd.capEnd) {
        const f = fitting({ fittingType: "cap", label: fittingLabel("cap", rules, null), position: at, ports: [port("a", at, intoRun, cmd.size, { elementId: seg.id, port: which })] });
        linkSeg(i, which, { elementId: f.id, port: "a" });
      }
      return;
    }
    if (a.branch) {
      const type = rules.branch;
      const wAxis = a.branch.dir && hasSides(a.branch.host.size) ? segmentWidthAxis(b.working, a.branch.host) : undefined;
      const angled = a.branch.angleDeg !== undefined && Math.abs(a.branch.angleDeg - 90) > 1;
      const atPts = hostedPoints(a.branch.host, a.branch.s, a.branch.side, a.branch.dir, a.branch.face, a.branch.t, wAxis, a.branch);
      // A branch at the same point as one leaving the other side (back to back on one riser): one double fitting takes both (#1176).
      const hostNow = (edits.get(a.branch.host.id) ?? b.working[a.branch.host.id]) as RunSegment;
      const opposite = pipe
        ? oppositeBranchAt(b.working, hostNow, {
            segmentId: hostNow.id,
            s: a.branch.s,
            side: a.branch.side,
            ...(a.branch.dir ? { dir: a.branch.dir } : angled ? { dir: { x: atPts.outward.x, y: atPts.outward.y } } : {}),
            ...(a.branch.face ? { face: a.branch.face } : {}),
            ...(angled ? { angleDeg: a.branch.angleDeg, downstreamSign: a.branch.downstreamSign } : {}),
          })
        : null;
      if (opposite) {
        const slot = slotFor(type, [seg.size], {
          gravity: isGravity(system.systemKind),
          orientation: !isPumpedSegment(hostNow) ? branchOrientation(segmentAxis(hostNow), a.outward) : undefined,
          angleDeg: a.branch.angleDeg,
        });
        // Either arm may continue through a pre-existing run. Track the links and
        // part types the family choice depends on, including the older arm.
        b.reader.get(opposite.id);
        const find = (id: string) => b.reader.find(asElementId(id));
        const far = which === "start" ? end : start;
        const ends = [partAtBranchEnd(find, opposite.ports[0]?.link), partAtBranchEnd(find, far?.ref ?? undefined)];
        for (const part of ends) if (part) b.reader.find(part.typeId);
        const doubled = withOppositeBranch(fitSystem, hostNow, opposite, port(OPPOSITE_BRANCH_PORT, a.position, a.outward, seg.size, { elementId: seg.id, port: which }), routeFittings?.[slot], ends, b.working);
        edits.set(doubled.id, doubled);
        linkSeg(i, which, { elementId: doubled.id, port: OPPOSITE_BRANCH_PORT });
        return;
      }
      const f = fitting({
        fittingType: type,
        label: fittingLabel(type, rules, cmd.size),
        position: atPts.onAxis,
        ...(angled ? { angleDeg: a.branch.angleDeg } : {}),
        ports: [port("branch", a.position, a.outward, seg.size, { elementId: seg.id, port: which })],
        host: {
          segmentId: a.branch.host.id,
          s: a.branch.s,
          side: a.branch.side,
          ...(a.branch.dir ? { dir: a.branch.dir } : angled ? { dir: { x: atPts.outward.x, y: atPts.outward.y } } : {}),
          ...(a.branch.face ? { face: a.branch.face } : {}),
          ...(a.branch.t ? { t: a.branch.t } : {}),
          ...(angled ? { angleDeg: a.branch.angleDeg, downstreamSign: a.branch.downstreamSign } : {}),
        },
      });
      linkSeg(i, which, { elementId: f.id, port: "branch" });
      const host = (edits.get(a.branch.host.id) ?? b.working[a.branch.host.id]) as RunSegment;
      edits.set(host.id, { ...host, branches: [...host.branches, f.id] });
      return;
    }
    if (!a.ref) return;
    if (which === "start" && turnOn && turnAtStartDeg !== null) {
      const f = elbowAt(at, turnAtStartDeg, [port("a", at, p3(-a.outward.x, -a.outward.y, -a.outward.z), cmd.size, a.ref), port("b", at, leg, seg.size, { elementId: seg.id, port: which })]);
      linkSeg(i, which, { elementId: f.id, port: "b" });
      anchorEdit(a.ref, { elementId: f.id, port: "a" });
      return;
    }
    if (a.size) {
      // The body grows from the connector into the run; a run drawn on an eccentric transition's shifted centreline meets port b there.
      const joined = joinedAt.get(a) ?? at;
      const f = fitting({
        fittingType: "transition",
        label: fittingLabel("transition", rules, null),
        position: joined,
        ports: [port("a", joined, p3(-intoRun.x, -intoRun.y, -intoRun.z), a.size, a.ref), port("b", at, intoRun, cmd.size, { elementId: seg.id, port: which })],
      });
      linkSeg(i, which, { elementId: f.id, port: "b" });
      anchorEdit(a.ref, { elementId: f.id, port: "a" });
      return;
    }
    linkSeg(i, which, a.ref);
    anchorEdit(a.ref, { elementId: seg.id, port: which });
  };
  close(start, "start");
  close(end, "end");

  if (crossing) {
    const floorOf = (zMm: number) => floorForPiece(levels, level, level.elevationMm + zMm);
    segments.forEach((s, k) => {
      segments[k] = { ...s, partition: partitionOnFloor(partition, floorOf((s.start.z + s.end.z) / 2)) };
    });
    fittings.forEach((f, k) => {
      fittings[k] = { ...f, partition: partitionOnFloor(partition, floorOf(f.position.z)) };
    });
  }
  for (const s of segments) b.put(s);
  for (const f of fittings) b.put(f);
  for (const el of edits.values()) b.put(el);
  // An eccentric transition the route made keeps one side flat: the run beyond it goes onto the shifted centreline.
  const carried = new Set<ElementId>(b.touched);
  const shifted = settledShiftWords(b.reader, b.working, settleTransitionShifts(b.reader, b.working, carried, fittings.filter((f) => f.fittingType === "transition").map((f) => f.id)));
  for (const id of carried) {
    const el = b.working[id];
    if (el) b.put(el);
  }
  // Real fittings take real length: a leg too short for the fittings at its ends is refused, and nothing is created.
  const shorter = shorterTurnFinder(fitSystem, cmd.domain, b.model.settings);
  segments.forEach((made, i) => {
    const s = b.working[made.id];
    if (s?.kind !== "run_segment") return;
    const short = legTooShort(b.working, s, legOf[i] ?? i, unitSystemOf(b.model), shorter);
    if (short) refuse("min_straight_length", short, [s.id]);
  });
  if (turnOn && start) {
    const piece = b.working[turnOn.elementId];
    const why = piece?.kind === "run_segment" ? roomForFittings(b.working, piece, unitSystemOf(b.model)) : null;
    if (why) refuse("min_straight_length", `No room for an elbow right at ${start.label}: that straight piece ${why}`, [turnOn.elementId]);
  }
  const authored: AuthoredWrite[] = segments.map((s) => ({ elementId: s.id, field: "size", value: s.size }));
  // A last-resort fitting the route made (an add-on's `lastResort` family) is said, never silent.
  const warnings = [...shifted, ...lastResortFittingWords(b.model.elements, b.working, b.touched)];
  return finish(b.reader, b.working, b.touched, authored, NO_INTENTS, warnings.length > 0 ? { summary: warnings } : {});
}

/**
 * How far off the connector's centreline a route of `size` sits once the
 * transition this system places between them is built (an eccentric one keeps
 * a side flat), for a route leaving the connector along `outward`. Null when
 * no lofted transition goes there.
 */
function routeTransitionShift(system: MepSystem, domain: RunDomain, from: RunSize, size: RunSize, outward: RunPoint): RunPoint | null {
  let fields: Pick<RunFitting, "family" | "params">;
  try {
    fields = chooseFitting(system, "transition", domain, [from, size], undefined, undefined).fields;
  } catch (err) {
    // The route refuses in its own words when it comes to place it.
    if (err instanceof KernelError) return null;
    throw err;
  }
  const rf = resolveFitting(null, { fittingType: "transition", ports: [], domain, ...fields });
  if (!rf || rf.family.geometry !== "transition") return null;
  const t = unit3(outward);
  return transitionShiftVector(transitionShape(from, size, rf), t, widthAxisFor(t, RISER_DEFAULT_WIDTH_AXIS));
}

/** The family row a system's turns of this size are made with (its elbow slot's family), or null when no add-on here makes it. */
function turnFamilyRow(system: MepSystem, size: RunSize): FittingFamilyRow | null {
  if (size.shape === "pipe") return null;
  return packFittingFamilyRow(systemDefault(system, slotFor(ELBOW, [size]), size).family);
}

function hasTurnLimit(domain: RunSegment["domain"]): boolean {
  return activePackSet().memo("kernel.turn_limited_domains", (set) =>
    new Set(set.items(FITTING_FAMILY_POINT).filter((row) => row.runTurnLimit).map((row) => row.family.domain)),
  ).has(domain);
}

// For a limited path, match the half-degree collinearity threshold used
// inside a route. A looser join would silently discard small bends.
function straightJoinDot(domain: RunSegment["domain"]): number {
  return hasTurnLimit(domain) ? Math.cos(0.5 * Math.PI / 180) : 0.999;
}

// Allow repairing a legacy path one disconnect at a time. A replacement
// link, changed fitting, or any other simultaneous change must still pass.
function onlyRemovedLink(before: BimElement | undefined, after: BimElement): boolean {
  if (!before || before.kind !== after.kind) return false;
  const old = linksOf(before);
  if (old.length !== linksOf(after).length + 1) return false;
  const removed = old.find(([port]) => !linkAt(after, port));
  return !!removed && canonicalJson(withLink(before, removed[0], null)) === canonicalJson(after);
}

/**
 * A limit belongs to the connected run, even when a straight edit joins two
 * already bent runs. Check the final links once per touched path. Stop at
 * equipment ports and junctions. Sharing a system does not join two paths.
 */
registerEditHook("run-turn-limit", (base, working, touchedIds) => {
  let visited: Set<ElementId> | undefined;
  for (const id of touchedIds) {
    const root = working[id];
    if (!throughRun(root)) continue;
    if (visited?.has(id)) continue;
    if (!hasTurnLimit(root.domain) || onlyRemovedLink(base.elements[id], root)) continue;
    visited ??= new Set();
    checkRunTurns(base, working, root, visited);
  }
});

function throughRun(el: BimElement | undefined): el is RunSegment | RunFitting {
  return el?.kind === "run_segment" || (el?.kind === "run_fitting" && !el.host && el.ports.length === 2);
}

type TurnLimit = FittingFamilyRow["runTurnLimit"];

function stricterLimit(current: TurnLimit, candidate: TurnLimit, size: RunSize): TurnLimit {
  if (!candidate || (current && current.maxDeg <= candidate.maxDeg)) return current;
  return !candidate.appliesTo || candidate.appliesTo(size) ? candidate : current;
}

function checkRunTurns(base: ModelState, elements: Readonly<Record<string, BimElement>>, root: RunSegment | RunFitting, visited: Set<ElementId>): void {
  const pending = [root];
  // A refused edit leaves only the base model available for selection.
  let existing: ElementId | undefined;
  const system = elements[root.systemId];
  let total = 0;
  let joinTurns = 0;
  let limit: TurnLimit;
  while (pending.length) {
    const el = pending.pop();
    if (!el || visited.has(el.id)) continue;
    visited.add(el.id);
    if (!existing && base.elements[el.id]) existing = el.id;
    if (el.kind === "run_fitting" && el.fittingType === ELBOW) {
      // A pre-family elbow uses its system's default. An explicitly named
      // family must resolve on its own, never to a different family's limit.
      const family = el.family ?? resolveFitting(system?.kind === "mep_system" ? system : null, el)?.family.id;
      const row = family ? packFittingFamilyRow(family) : null;
      const size = el.ports[0]?.size;
      if (!row || !size) refuse("unsupported_geometry", `Cannot check the total turn through ${el.label}. Resolve its fitting family and size first.`, base.elements[el.id] ? [el.id] : []);
      total += el.angleDeg ?? 90;
      limit = stricterLimit(limit, row.runTurnLimit, size);
    }
    for (const [port, link] of linksOf(el)) {
      const next = elements[link.elementId];
      if (!throughRun(next) || next.systemId !== root.systemId || next.domain !== root.domain || visited.has(next.id)) continue;
      // A near-straight join can still change direction, even at the open
      // port of an existing bend. Outward directions oppose at a flush join.
      const here = portInfo(elements, { elementId: el.id, port });
      const there = portInfo(elements, link);
      if (here && there) {
        const turn = 180 - angleBetween(here.direction, there.direction);
        joinTurns += turn;
        // A path made solely of joined straight pieces has no fitting to supply its limit.
        if (turn > 0 && el.kind === "run_segment" && next.kind === "run_segment" && system?.kind === "mep_system") {
          limit = stricterLimit(limit, turnFamilyRow(system, el.size)?.runTurnLimit, el.size);
        }
      }
      pending.push(next);
    }
  }
  // Match elbow precision once, so repeated small turns do not round away.
  total += Math.round(joinTurns * 100) / 100;
  if (limit && total > limit.maxDeg + 0.5) {
    refuse("unsupported_geometry", `This run turns ${Math.round(total * 10) / 10}° in all, more than ${limit.maxDeg}°: ${limit.reason}`, existing ? [existing] : []);
  }
}

const FITTING_WORD: Readonly<Record<RunFitting["fittingType"], string>> = { elbow: "elbow", transition: "transition", tap: "tap", tee: "tee", wye: "wye", cap: "cap", offset: "offset", accessory: "accessory" };

/** A fitting family's name for a refusal ("1/4 bend, long sweep"), else its id. */
function familyWords(id: string | undefined): string | null {
  return id ? (fittingFamily(id)?.name ?? id) : null;
}

/**
 * Another elbow that would leave this leg room, chosen exactly as the placed
 * fitting is (`chooseFitting` with the slot overridden, then the same
 * cut-back): each family at its own defaults and then at each of its add-on's
 * `shortLegSteps` (a tighter radius). Judged as the route would make it: a
 * slot names one choice for every turn it fills, so both ends in one slot
 * change together. Fewest slots to name first, then the gentlest (the longest
 * take-outs that still fit). A last-resort family
 * (`FittingFamilyRow.lastResort`, such as an unvaned mitred elbow) is named
 * only when nothing else fits, and is marked so the words can say why. Null
 * when no family the system can place there fits (#1253).
 */
type ShorterParams = Readonly<Record<string, number | string>>;
type ShorterTurn = { readonly fittingId: ElementId; readonly slot: FittingSlot; readonly family: string; readonly params?: ShorterParams; readonly lastResort?: string };
type ShorterTurnFinder = (elements: Readonly<Record<string, BimElement>>, seg: RunSegment) => readonly ShorterTurn[] | null;

/** One family and one parameter set a short leg may try, in library order then step order. */
type ShorterCandidate = { readonly family: FittingFamily; readonly params?: ShorterParams; readonly lastResort?: string };

const sameShorterChoice = (a: ShorterTurn, b: ShorterTurn): boolean => a.family === b.family && canonicalJson(a.params ?? {}) === canonicalJson(b.params ?? {});

function shorterTurnFinder(fitSystem: MepSystem, domain: RunSegment["domain"], settings: ModelState["settings"]): ShorterTurnFinder {
  const gravity = domain === "pipe" && isGravity(fitSystem.systemKind);
  // Never the domain's generic elbow (`pipe.elbow`): it stands in for fittings drawn before a typed library, to be swapped out.
  // Read only when a leg is refused: a route that fits pays nothing for this.
  let candidates: readonly ShorterCandidate[] | null = null;
  return (elements, seg) => {
    candidates ??= fittingFamilies()
      .filter((f) => f.domain === domain && f.fittingTypes.includes(ELBOW) && f.id !== `${domain}.${ELBOW}`)
      .flatMap((family): ShorterCandidate[] => {
        const row = packFittingFamilyRow(family.id);
        const lastResort = row?.lastResort ? { lastResort: row.lastResort } : {};
        return [{ family, ...lastResort }, ...(row?.shortLegSteps ?? []).map((params) => ({ family, params, ...lastResort }))];
      });
    const tries = candidates;
    type Option = ShorterTurn & { readonly made: RunFitting; readonly cut: number };
    const optionsAt = (f: RunFitting, end: "start" | "end"): { slot: FittingSlot; options: Option[] } => {
      const sizes = f.ports.map((p) => p.size);
      const [pa, pb] = f.ports;
      const orientation = gravity && pa && pb ? turnOrientation(pa.direction, pb.direction) : undefined;
      const slot = slotFor(ELBOW, sizes, { ...(f.angleDeg !== undefined ? { angleDeg: f.angleDeg } : {}), gravity, ...(orientation ? { orientation } : {}) });
      const options: Option[] = [];
      const seen = new Set<string>([canonicalJson([f.family ?? null, f.params ?? {}])]);
      const before: RunIssue[] = [];
      routingIssues(elements, f, settings, before);
      for (const { family: fam, params, lastResort } of tries) {
        // An override can be longer than the same family's default. Deduplicate
        // by the resolved choice below so that default stays available.
        let made: RunFitting;
        try {
          const choice = chooseFitting({ ...fitSystem, fittingDefaults: { ...(fitSystem.fittingDefaults ?? {}), [slot]: { family: fam.id, ...(params ? { params } : {}) } } }, ELBOW, domain, sizes, f.angleDeg, undefined, orientation);
          if (choice.fields.family !== fam.id) continue;
          // The new family's own parameters replace the old family's.
          made = { ...(Object.fromEntries(Object.entries(f).filter(([k]) => k !== "params")) as RunFitting), ...choice.fields };
        } catch (err) {
          if (err instanceof KernelError) continue;
          throw err;
        }
        // A step that makes the fitting already there, or one already tried, is no suggestion.
        const key = canonicalJson([made.family ?? null, made.params ?? {}]);
        if (seen.has(key)) continue;
        seen.add(key);
        // The same checks the placed fitting gets (an add-on's direction-of-flow rule among them): a family they'd refuse is no suggestion.
        const swapped = { ...elements, [f.id]: made };
        const now: RunIssue[] = [];
        routingIssues(swapped, made, settings, now);
        if (now.some((issue) => !before.some((had) => had.message === issue.message))) continue;
        const cut = straightPiece(swapped, seg)[end === "start" ? "cutStart" : "cutEnd"];
        options.push({ fittingId: f.id, slot, family: fam.id, ...(params ? { params } : {}), ...(lastResort ? { lastResort } : {}), made, cut });
      }
      return { slot, options };
    };
    const ends: { f: RunFitting; end: "start" | "end" }[] = [];
    for (const end of ["start", "end"] as const) {
      const f = seg.links[end] ? elements[seg.links[end].elementId] : undefined;
      if (f?.kind === "run_fitting" && f.fittingType === ELBOW) ends.push({ f, end });
    }
    const at = ends.map(({ f, end }) => optionsAt(f, end));
    // What a suggestion would really route: a slot names one choice for every turn it fills, so two ends in one slot change together.
    const swaps: Option[][] = [];
    const [a, b] = at;
    if (a && !b) for (const x of a.options) swaps.push([x]);
    if (a && b && a.slot === b.slot) {
      for (const x of a.options) {
        const y = b.options.find((o) => sameShorterChoice(o, x));
        if (y) swaps.push([x, y]);
      }
    } else if (a && b) {
      for (const x of a.options) swaps.push([x]);
      for (const y of b.options) swaps.push([y]);
      for (const x of a.options) for (const y of b.options) swaps.push([x, y]);
    }
    const fits = (swap: readonly Option[]) => straightPiece({ ...elements, ...Object.fromEntries(swap.map((o) => [o.fittingId, o.made])) }, seg).lengthMm >= -0.5;
    const named = (swap: readonly Option[]): readonly ShorterTurn[] => (swap.length === 2 && swap[0]!.slot === swap[1]!.slot ? [swap[0]!] : swap);
    const search = (allowed: (o: Option) => boolean): readonly ShorterTurn[] | null => {
      let best: Option[] | null = null;
      // Fewest slots to name, then the gentlest: the longest take-outs that still fit keep the most of the original sweep. Ties keep library order.
      const better = (x: Option[], y: Option[]) => named(x).length - named(y).length || y.reduce((t, o) => t + o.cut, 0) - x.reduce((t, o) => t + o.cut, 0);
      for (const swap of swaps) if (swap.every(allowed) && (!best || better(swap, best) < 0) && fits(swap)) best = swap;
      return best ? named(best) : null;
    };
    // A last resort only when nothing else leaves room.
    return search((o) => !o.lastResort) ?? search(() => true);
  };
}

/**
 * "Leg 3 is 0'-6 1/8" long, but the elbow and transition there need 1'-3 1/4" (Smooth radius elbow and Rectangular-to-round transition). Move the point or pick
 * a shorter fitting." — naming the family whose take-out it used and, when one fits, the shorter family (with the
 * parameters to give it, when a tighter step of it is what fits) and the slot to name it in, saying why when that is a
 * last resort — or null when it fits.
 */
function legTooShort(elements: Readonly<Record<string, BimElement>>, seg: RunSegment, i: number, units: UnitSystem, shorter?: ShorterTurnFinder): string | null {
  const piece = straightPiece(elements, seg);
  if (piece.lengthMm >= -0.5) return null;
  const words: string[] = [];
  const names: string[] = [];
  for (const [end, cut] of [["start", piece.cutStart], ["end", piece.cutEnd]] as const) {
    const f = seg.links[end] ? elements[seg.links[end].elementId] : undefined;
    if (f?.kind === "run_fitting" && cut > 0) {
      words.push(FITTING_WORD[f.fittingType]);
      const name = familyWords(f.family);
      if (name && !names.includes(name)) names.push(name);
    }
  }
  const what = words.length === 2 && words[0] === words[1] ? `two ${words[0]}s` : words.join(" and ");
  const need = piece.cutStart + piece.cutEnd;
  const used = names.length > 0 ? ` (${names.join(" and ")})` : "";
  const swap = shorter?.(elements, seg);
  const lastResort = swap?.find((o) => o.lastResort)?.lastResort?.trim().replace(/[.\s]+$/, "");
  // Written as a route takes it (a choice is `{ family }`, never the bare id), so it can be pasted into `fittings`.
  const hint = swap && swap.length > 0
    ? `: ${routeFittingsWords(swap)} (${swap.map((o) => familyWords(o.family) ?? o.family).join(" and ")}) ${swap.length > 1 ? "leave" : "leaves"} room${lastResort ? `, but only as a last resort: ${lastResort}` : ""}`
    : "";
  return `Leg ${i + 1} is ${lengthText(need + piece.lengthMm, units)} long, but the ${what} there ${words.length > 1 ? "need" : "needs"} ${lengthText(need, units, { round: "up" })}${used}. Move the point or pick a shorter fitting${hint}.`;
}

/** Null when a segment's straight piece is long enough for the fittings at its ends; else the reason, starting with a verb. */
export function roomForFittings(elements: Readonly<Record<string, BimElement>>, seg: RunSegment, units: UnitSystem = DEFAULT_UNIT_SYSTEM): string | null {
  const piece = straightPiece(elements, seg);
  if (piece.lengthMm >= -0.5) return null;
  const need = piece.cutStart + piece.cutEnd;
  return `is ${lengthText(need + piece.lengthMm, units)} long, but the fittings at its ends need ${lengthText(need, units, { round: "up" })}; make it longer or choose tighter fittings`;
}

/** The largest branch of `size`'s shape that `trunk` takes on `face`, to whole inches (null when none does). */
function narrowedBranch(size: RunSize, trunk: RunSize, face: string | undefined, mayEqual: boolean): RunSize | null {
  const IN = 25.4;
  const fit = branchFitsTrunk(size, trunk, face, mayEqual);
  const flatSidedTrunk = trunk.shape === "rect" || trunk.shape === "oval";
  const allowEqual = mayEqual || (flatSidedTrunk && (size.shape === "rect" || size.shape === "oval"));
  const cap =
    fit.axis === "height" && size.shape === "round" && flatSidedTrunk && !mayEqual
      ? Math.min(fit.trunkSpanMm + 0.5, sizeWidthOf(trunk) - 0.6)
      : allowEqual
        ? fit.trunkSpanMm + 0.5
        : fit.trunkSpanMm - 0.6;
  const most = Math.floor(cap / IN) * IN;
  if (most < 4 * IN) return null;
  switch (size.shape) {
    case "round":
      return { shape: "round", diameter: Math.min(size.diameter, most) };
    case "rect":
      return fit.axis === "height"
        ? { shape: "rect", width: size.width, height: Math.min(size.height, most) }
        : { shape: "rect", width: Math.min(size.width, most), height: size.height };
    default:
      return null;
  }
}

function sizeWidthOf(size: RunSize): number {
  switch (size.shape) {
    case "rect":
    case "oval":
      return size.width;
    case "round":
      return size.diameter;
    case "pipe":
      return size.nominalMm;
    case "conduit":
      return size.tradeSizeMm;
  }
}

function connectRuns(model: ModelState, cmd: Extract<RoutingCommand, { type: "connect_runs" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const working = draftElements(model.elements);
  const tol = model.settings.connectorToleranceMm;
  const a = reader.get(asElementId(cmd.a.elementId));
  const c = reader.get(asElementId(cmd.b.elementId));
  if (a.id === c.id) refuse("invalid_value", "Pick two different things to connect");
  // Two parts, or a part and a load point, join end to end with no run between them.
  if ((a.kind === "part" || a.kind === "load_point") && (c.kind === "part" || c.kind === "load_point")) return joinParts(model, cmd);
  const ra: PortRef = { elementId: a.id, port: cmd.a.port };
  const rb: PortRef = { elementId: c.id, port: cmd.b.port };
  const ia = portInfoIn(working, ra, heightFrameOf(a));
  const ib = portInfoIn(working, rb, heightFrameOf(a));
  if (!ia || !ib) refuse("element_not_found", "One of those connectors doesn't exist", [a.id, c.id]);
  if (ia.link || ib.link) refuse("already_exists", "One of those ends is already connected; disconnect it first", [a.id, c.id]);
  const gap = len3(sub3(ia.position, ib.position));
  if (gap > tol) refuse("disconnected", `They're ${lengthText(gap, unitSystemOf(model))} apart; route between them instead`, [a.id, c.id]);
  const straightDot = a.kind === "run_segment" || a.kind === "run_fitting" ? straightJoinDot(a.domain)
    : c.kind === "run_segment" || c.kind === "run_fitting" ? straightJoinDot(c.domain) : 0.999;
  if (dot3(ia.direction, ib.direction) > -straightDot) refuse("unsupported_geometry", "Those ends don't face each other; route between them with an elbow", [a.id, c.id]);
  const na = withLink(a, ra.port, rb);
  const nb = withLink(c, rb.port, ra);
  if (!na || !nb) refuse("wrong_kind", "Only runs and part connectors can be connected", [a.id, c.id]);
  working[na.id] = na;
  working[nb.id] = nb;
  return finish(reader, working, [na.id, nb.id], [], NO_INTENTS);
}

function disconnectRun(model: ModelState, cmd: Extract<RoutingCommand, { type: "disconnect_run" }>): ExecuteResult {
  const reader = new TrackedReader(model);
  const working = draftElements(model.elements);
  const el = reader.get(asElementId(cmd.elementId));
  const link = linkAt(el, cmd.port);
  if (!link) refuse("disconnected", "That end isn't connected to anything", [el.id]);
  const other = reader.get(link.elementId);
  const na = withLink(el, cmd.port, null);
  const nb = withLink(other, link.port, null);
  if (!na || !nb) refuse("wrong_kind", "Only runs and part connectors can be disconnected", [el.id]);
  working[na.id] = na;
  working[nb.id] = nb;
  const tap = el.kind === "run_fitting" ? el : other.kind === "run_fitting" ? other : undefined;
  if (tap?.host && isFaceConnection(model.elements, tap)) {
    const host = requireKind(reader.get(tap.host.segmentId), "run_segment");
    working[host.id] = { ...host, branches: host.branches.filter(id => id !== tap.id) };
    delete working[tap.id];
    return finish(reader, working, [host.id, na.id, nb.id], [], NO_INTENTS, { removedIds: [tap.id] });
  }
  return finish(reader, working, [na.id, nb.id], [], NO_INTENTS);
}

/**
 * Resize a run: the segment and every segment and elbow joined to it at the
 * same size, stopping at transitions, branches and parts. Fittings on the
 * boundary take the new size on their side (a transition, a branch's
 * takeoff); a part connector that doesn't fit refuses. Branches on a trunk
 * that gets wider or narrower move out or in with its face.
 */
export function resizeRoutedRun(model: ModelState, segmentId: ElementId, size: RunSize): ExecuteResult {
  const reader = new TrackedReader(model);
  const start = requireKind(reader.get(segmentId), "run_segment");
  if (!sizeFitsDomain(size, start.domain)) refuse("invalid_value", `${sizeLabel(size)} isn't a ${domainWord(start.domain)} size`, [start.id]);
  if (sameSize(start.size, size)) refuse("invalid_value", `${runLabel(model.elements, start)} is already ${sizeLabel(size)}`, [start.id]);
  const old = start.size;
  const working = draftElements(model.elements);
  const touched = new Set<ElementId>();
  const runSegments: RunSegment[] = [];
  const seen = new Set<ElementId>();
  const stack: ElementId[] = [start.id];
  const boundary: Array<{ ref: PortRef }> = [];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    const el = reader.get(id);
    if (el.kind === "run_segment") {
      if (!sameSize(el.size, old)) continue;
      runSegments.push(el);
      for (const link of [el.links.start, el.links.end]) {
        if (!link) continue;
        const other = reader.get(link.elementId);
        if (other.kind === "run_segment" || (other.kind === "run_fitting" && (other.fittingType === "elbow" || other.fittingType === "cap" || other.fittingType === "offset"))) stack.push(other.id);
        else boundary.push({ ref: link });
      }
    } else if (el.kind === "run_fitting" && (el.fittingType === "elbow" || el.fittingType === "cap" || el.fittingType === "offset")) {
      working[el.id] = { ...el, ports: el.ports.map((p) => ({ ...p, size })) };
      touched.add(el.id);
      for (const p of el.ports) if (p.link) stack.push(p.link.elementId);
    }
  }
  const authored: AuthoredWrite[] = [];
  for (const seg of runSegments) {
    working[seg.id] = { ...seg, size };
    touched.add(seg.id);
    authored.push({ elementId: seg.id, field: "size", value: size });
  }
  for (const { ref } of boundary) {
    const other = working[ref.elementId];
    if (other?.kind !== "run_fitting") continue;
    // A transition or branch takeoff on the edge of the run takes the new size on this side.
    working[other.id] = { ...other, ports: other.ports.map((p) => (p.id === ref.port ? { ...p, size } : p)) };
    touched.add(other.id);
  }
  const prop = new RunPropagator(reader, working, touched);
  for (const seg of runSegments) {
    const resized = working[seg.id];
    if (resized?.kind === "run_segment" && resized.branches.length > 0) prop.rehost(resized);
  }
  const refits = refitTouched(working, touched);
  // A transition on the edge of the run changed size on one side: an eccentric one's centre shift changed with it, and the run beyond its far end follows.
  const edges = boundary.map(({ ref }) => ref.elementId).filter((id) => working[id]?.kind === "run_fitting");
  refits.push(...settledShiftWords(reader, working, settleTransitionShifts(reader, working, touched, edges)));
  return finish(reader, working, touched, authored, () => authored.map((a) => ({ kind: "field_equals" as const, elementId: a.elementId, field: a.field, value: a.value })), refits.length > 0 ? { summary: refits } : {});
}

/** Slide a tap, tee or wye along its trunk; its branch follows (stretching where it runs along the slide, refusing at fixed parts). */
export function slideRoutedBranch(model: ModelState, fittingId: ElementId, s: number): ExecuteResult {
  const reader = new TrackedReader(model);
  const f = requireKind(reader.get(fittingId), "run_fitting");
  if (!f.host) refuse("wrong_kind", `${f.label} isn't on a trunk, so it doesn't slide`, [f.id]);
  const working = draftElements(model.elements);
  const touched = new Set<ElementId>();
  const target = Math.round(s * 1000) / 1000;
  new RunPropagator(reader, working, touched).slide(f, target);
  const authored: AuthoredWrite[] = [{ elementId: f.id, field: "s", value: target }];
  return finish(reader, working, touched, authored, () => [{ kind: "field_equals", elementId: f.id, field: "s", value: target }]);
}

export function executeRoutingCommand(model: ModelState, command: RoutingCommand): ExecuteResult {
  switch (command.type) {
    case "route_run":
      return routeRun(model, command);
    case "connect_runs":
      return connectRuns(model, command);
    case "disconnect_run":
      return disconnectRun(model, command);
    case "attach_run_face":
      return attachRunFace(model, command);
    case "join_parts":
      return joinParts(model, command);
  }
}

export function isRoutingCommand(command: { type: string }): command is RoutingCommand {
  return command.type === "route_run" || command.type === "connect_runs" || command.type === "disconnect_run" || command.type === "join_parts" || command.type === "attach_run_face";
}

/** The insulation a route gets: what it asks for (null: none), else its system's default. */
export function routeInsulation(system: MepSystem | undefined, asked: RunInsulation | null | undefined): RunInsulation | undefined {
  if (asked === null) return undefined;
  return asked ?? system?.design?.insulation;
}

/**
 * A new duct system's design starts from another system of the same kind in
 * the model (the first by id), so a project's choice for, say, supply air
 * carries to the next supply system. Only insulation and sizing carry.
 */
export function inheritedDuctDesign(model: ModelState, system: Pick<MepSystem, "systemKind">): DuctDefaults {
  return siblingDuctDesign(elementsOfKind(model.elements, "mep_system"), system.systemKind);
}

export type DuctDefaults = Pick<NonNullable<MepSystem["design"]>, "insulation" | "sizing">;

/** The same rule over a list of systems (the Route panel's), so a new system shows what it will start with. */
export function siblingDuctDesign(systems: Iterable<{ readonly id: string } & Pick<MepSystem, "systemKind" | "domain" | "design">>, systemKind: SystemKind): DuctDefaults {
  let sibling: ({ readonly id: string } & Pick<MepSystem, "design">) | undefined;
  for (const s of systems) {
    if (s.systemKind !== systemKind || s.domain !== "duct" || (!s.design?.insulation && !s.design?.sizing)) continue;
    if (!sibling || s.id < sibling.id) sibling = s;
  }
  const d = sibling?.design;
  return { ...(d?.insulation ? { insulation: d.insulation } : {}), ...(d?.sizing ? { sizing: d.sizing } : {}) };
}
export { JOIN_PARTS_FEATURE, LOAD_POINT_PORT, joinParts, joinPartsCommandSchema, type JoinPartsCommand } from "./join-parts";
