import { z } from "zod";
import { finish, refuse, type ExecuteResult } from "../command-core";
import { lengthText, unitSystemOf } from "../display-units";
import { TrackedReader } from "../model";
import { draftElements } from "../store";
import { Chain, stepCode } from "./command-chain";
import type { SystemKind } from "../parts";
import { asElementId, type BimElement, type ModelState, type Vec2 } from "../types";
import { workAxes, workingAngleOf } from "../work-frame";
import type { Command } from "../commands";
import { dir3, hostHalfHeight, isVertical, portInfo } from "./geometry";
import { riserWidthAxis, segmentCutback, straightPiece } from "./fittings/geometry";
import { ROUTING_TAP_FACES_FEATURE } from "../connections/connector-faces";
import { peerReads } from "../elements/feature";
import { MAX_PITCH_IN_PER_FT, minSlopeFor, serviceOf } from "./pipe/design";
import { branchOrientation, isPitchedOrLevel, isPumpedSegment, nominalInOf, slopeInPerFt } from "./pipe/gravity";
import { chooseFitting } from "./follow-core";
import { resolveFitting } from "./fittings/library";
import { odOf, shortestStraightMm, teeProportions } from "./pipe/geometry";
import { pipeTurnAngles } from "./pipe/turn-angles";
import { sizeLabel, systemRules } from "./rules";
import type { RunPoint, RunSegment, RunSize } from "./types";
import { branchClearance, runLabel } from "./validate";
import { systemKindLabelOf } from "./system-label";
import { heightFrameOf, portInfoIn } from "./levels-across";
import { routingCommandSchemas } from "./commands";
import { joinSegmentsAtCorner } from "./trim-align-commands";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

/**
 * Connecting existing duct and pipe to itself, each as one edit made of the
 * plain routing commands (all or nothing, one undo step):
 *
 * - `elbow_to_tee`: the "+" on an elbow's free side. One leg runs straight
 *   through the corner and ends open there (to route on from); the other leg
 *   joins it as a branch with the system's takeoff.
 * - `auto_connect_runs`: two open ends that don't meet face to face are joined
 *   by a route that leaves each end straight out, turns square, and rises or
 *   drops once on a straight stretch. Refused with the reason when no such
 *   route fits.
 * - `stretch_to_side`: an open end dragged onto another run's side continues
 *   straight into it as a tap (the trunk's height and system); an end facing
 *   down onto a run below (or up into one above) taps its top (or bottom) face.
 *
 * - `route_into_flex`: a route whose last stretch, into a part's connector, is
 *   flex: the rigid run is drawn to its last point and left open, then flex
 *   curves from that end into the connector.
 *
 * Each step runs under the same rules as when sent alone; the operation is the
 * one the person picked, only the path is worked out.
 */

/**
 * The "+" on every kind of run (Nov 2026): an elbow whose other leg meets a
 * fitting or part becomes a tee, a round riser runs on through its corner, a
 * continued route turns right at the open end (`route_run.turnAtStart`), and
 * `route_into_flex`. Nothing new is stored; a client offers these only to a
 * model server that advertises it, so an older one never refuses them.
 */
export const ROUTING_PLUS_EVERY_RUN_FEATURE = "routing:plus_every_run";

/**
 * `elbow_to_tee`'s `runOn: "shortest"`: the leg that runs on through the
 * corner stops as soon as the branch's clearance from a run's end allows,
 * instead of a fixed straight piece past the branch. Nothing new is stored; a
 * client sends it only to a model server that advertises it, and an older one
 * would otherwise drop the field and run the leg on at the old length.
 */
export const ROUTING_TEE_RUN_ON_FEATURE = "routing:tee_run_on";

const routeRunSchema = routingCommandSchemas[0].omit({ type: true, to: true, capEnd: true });

const idSchema = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);
const portRefSchema = z.object({ elementId: idSchema, port: z.string().min(1).max(40) });

export const connectCommandSchemas = [
  z.object({
    type: z.literal("elbow_to_tee"),
    /** A level two-way elbow between two straight pieces. */
    fittingId: idSchema,
    /** The elbow port whose leg runs straight through the corner (its far side becomes the open end). */
    through: z.string().min(1).max(40),
    idPrefix: z.string().min(1).max(80),
    /** A level leg and a leg that rises (`top`) or drops (`bottom`) from it: the rising or dropping leg joins the level one's top or bottom (feature `routing:tap_faces`). Absent: both legs level. */
    face: z.enum(["top", "bottom"]).optional(),
    /** `"shortest"`: the leg run on through the corner stops at the branch's clearance from a run's end (pipe minimum 100 mm, more for a larger riser tee), so whatever continues from its open end can start close above (or below) the tee (feature `routing:tee_run_on`). Absent: a straight piece past the branch. */
    runOn: z.enum(["shortest"]).optional(),
  }),
  z.object({ type: z.literal("auto_connect_runs"), a: portRefSchema, b: portRefSchema, idPrefix: z.string().min(1).max(80) }),
  z.object({
    type: z.literal("route_into_flex"),
    /** The rigid run, as `route_run` draws it, left open at its last point. */
    route: routeRunSchema,
    /** The part connector the last stretch, flex, goes into. */
    to: z.object({ partId: idSchema, connectorId: z.string().min(1).max(40) }),
  }),
  z.object({
    type: z.literal("stretch_to_side"),
    /** The open end that was dragged. */
    from: portRefSchema,
    /** The level straight run it was dragged onto (its side, or its top / bottom for an end facing down / up). */
    onto: idSchema,
    idPrefix: z.string().min(1).max(80),
  }),
] as const;

export const connectCommandSchema = z.discriminatedUnion("type", [...connectCommandSchemas]);
export type ConnectCommand = z.infer<typeof connectCommandSchema>;

const CONNECT_TYPES: ReadonlySet<string> = new Set(connectCommandSchemas.map((s) => s.shape.type.value));

export function isConnectCommand(command: { readonly type: string }): command is ConnectCommand {
  return CONNECT_TYPES.has(command.type);
}

type Execute = (model: ModelState, command: Command) => ExecuteResult;

function segment(model: ModelState, id: string, what: string): RunSegment {
  const el = model.elements[asElementId(id)];
  if (el?.kind !== "run_segment") refuse("wrong_kind", `${what} isn't a straight piece of duct or pipe`, el ? [el.id] : []);
  return el;
}

/** The widest side of a size, mm. */
function across(size: RunSize): number {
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

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Steepest a leg can fall (or rise) and still count as horizontal for a tee: a drain at 1/2" per ft is 4%. */
const MAX_TEE_PITCH = 0.1;
const levelOrPitched = (d: RunPoint): boolean => !isVertical(d) && Math.abs(d.z) <= MAX_TEE_PITCH * Math.hypot(d.x, d.y);

function systemOf(model: ModelState, seg: RunSegment): { id: string; kind: SystemKind } {
  const sys = model.elements[seg.systemId];
  if (sys?.kind !== "mep_system") refuse("element_not_found", `The ${runLabel(model.elements, seg)} has no system`, [seg.id]);
  return { id: sys.id, kind: sys.systemKind };
}

// ------------------------------------------------------------------ elbow → tee

function elbowToTee(model: ModelState, cmd: Extract<ConnectCommand, { type: "elbow_to_tee" }>, exec: Execute): ExecuteResult {
  const elbow = model.elements[asElementId(cmd.fittingId)];
  if (elbow?.kind !== "run_fitting" || elbow.fittingType !== "elbow" || elbow.host || elbow.ports.length !== 2) {
    refuse("wrong_kind", `${cmd.fittingId} isn't a two-way elbow`, elbow ? [elbow.id] : []);
  }
  const name = runLabel(model.elements, elbow);
  const through = elbow.ports.find((p) => p.id === cmd.through);
  const other = elbow.ports.find((p) => p.id !== cmd.through);
  if (!through || !other) refuse("element_not_found", `The ${name} has no opening ${cmd.through}`, [elbow.id]);
  if (cmd.face) {
    const word = cmd.face === "top" ? "top" : "bottom";
    if (!peerReads(ROUTING_TAP_FACES_FEATURE)) refuse("unsupported_geometry", `A branch can't leave the ${word} of a run yet: the model server this model is open on is an older version that only takes branches from a run's sides. Tap its side, or try again once the server is updated`, [elbow.id]);
    const rises = isVertical(other.direction) && (cmd.face === "top" ? other.direction.z > 0 : other.direction.z < 0);
    // The leg that runs on is level, or pitched like a drain (a stack base: the drain runs on back through the corner, the stack drops into its top).
    if (!levelOrPitched(through.direction) || !rises) {
      refuse("unsupported_geometry", `The ${name} doesn't turn ${cmd.face === "top" ? "up" : "down"} from a level run, so its leg can't join that run's ${word}`, [elbow.id]);
    }
  } else if (!levelOrPitched(other.direction) || !(levelOrPitched(through.direction) || isVertical(through.direction))) {
    // An elbow that turns up or down may run its vertical leg on through the corner (a riser or stack): the level leg joins it as a branch.
    refuse("unsupported_geometry", `Only a level elbow turns into a tee (or an elbow whose riser runs on up or down through the corner); the ${name} turns up or down`, [elbow.id]);
  }
  if (cmd.runOn && !peerReads(ROUTING_TEE_RUN_ON_FEATURE)) refuse("unsupported_geometry", `The ${name} can't become a tee with its run stopping just past the branch yet: the model server this model is open on is an older version. Leave out runOn, or try again once the server is updated`, [elbow.id]);
  if (!through.link || !other.link) refuse("unsupported_geometry", `Both openings of the ${name} have to be connected to make a tee there`, [elbow.id]);
  const trunk = segment(model, through.link.elementId, `What runs on through the ${name}`);
  // The branch leg may meet a straight piece, another fitting (a transition) or a part's connector: the branch is routed to whatever it met.
  const met = model.elements[asElementId(other.link.elementId)];
  if (met?.kind !== "run_segment" && met?.kind !== "run_fitting" && met?.kind !== "part") refuse("wrong_kind", `What the ${name} meets on its other side can't take a branch`, [elbow.id]);
  const branch = met.kind === "run_segment" ? met : null;
  const branchSize = branch?.size ?? other.size;
  const branchLabel = met.kind === "part" ? "connector it met" : runLabel(model.elements, met);
  const trunkEnd = through.link.port === "start" ? "start" : "end";
  const branchEnd = other.link.port;
  const branchRef = { elementId: other.link.elementId, port: other.link.port };
  const corner = elbow.position;
  const minStraight = model.settings.minStraightMm;
  // A vertical flat-sided riser gets its width direction from the elbow we are about to remove; preserve it on the riser so routing, 3D/2D geometry, and persisted readback keep the exact rotated section.
  const preserveWidthAxis =
    !cmd.face &&
    isVertical(through.direction) &&
    (trunk.size.shape === "rect" || trunk.size.shape === "oval")
      ? riserWidthAxis(model.elements, trunk)
      : null;
  const chain = new Chain(model, exec);
  chain.run({ type: "delete_elements", ids: [elbow.id], policy: "disconnect" }, `Taking out the ${name}`);
  if (preserveWidthAxis) {
    const savedAxis = dir3(preserveWidthAxis);
    chain.step((m) => {
      const reader = new TrackedReader(m);
      const cur = reader.find(trunk.id);
      if (cur?.kind !== "run_segment") {
        return { ok: false, error: { code: "element_not_found", message: "The trunk is gone", elementIds: [trunk.id] } };
      }
      const next: RunSegment = { ...cur, version: cur.version + 1, widthAxis: savedAxis };
      const working = draftElements(m.elements);
      working[trunk.id] = next;
      return finish(reader, working, [trunk.id], [
        { elementId: trunk.id, field: "widthAxis", value: savedAxis },
      ], () => []);
    }, `Preserving the ${runLabel(model.elements, trunk)}'s section orientation`);
  }
  // The trunk runs on through the corner, past where the branch leaves, and stays open there.
  let stub = cmd.runOn === "shortest" ? branchClearance(trunk.domain, model.settings).end : Math.max(minStraight, across(branchSize)) + across(trunk.size) / 2;
  // Both level and upright runs must clear the end by the actual tee body.
  // Use route_run's system choice, including the gravity branch orientation.
  if (cmd.runOn === "shortest" && trunk.domain === "pipe") {
    const sys = model.elements[trunk.systemId];
    if (sys?.kind === "mep_system") {
      const fittingType = systemRules(sys.systemKind).branch;
      const orientation = serviceOf(sys.systemKind) === "drainage" && !isPumpedSegment(trunk) ? branchOrientation(through.direction, other.direction) : undefined;
      const choice = chooseFitting(sys, fittingType, trunk.domain, [branchSize], undefined, trunk.size, orientation);
      const rf = resolveFitting(null, { fittingType, ports: [], domain: trunk.domain, ...choice.fields });
      if (rf?.family.pipe) stub = Math.max(stub, teeProportions(rf.family, rf.params, odOf(trunk.size), odOf(branchSize)).runHalf);
    }
  }
  // A pitched drain runs on at its own fall.
  const onward = { x: -through.direction.x, y: -through.direction.y, z: -through.direction.z };
  const trunkNow = segment(chain.current, trunk.id, "The trunk");
  const endAt = trunkEnd === "start" ? trunkNow.start : trunkNow.end;
  const target = { x: corner.x + onward.x * stub, y: corner.y + onward.y * stub, z: corner.z + onward.z * stub };
  chain.run({ type: "drag_run", elementId: trunk.id, grip: trunkEnd, delta: { x: r3(target.x - endAt.x), y: r3(target.y - endAt.y), z: r3(target.z - endAt.z) } }, `Running the ${runLabel(model.elements, trunk)} through the corner`);
  // The other leg joins it as a branch, pulled back from the corner as far as the takeoff needs.
  const system = systemOf(model, trunk);
  // A drain is drawn the way it flows (routing falls from where it starts): from the branch leg down into the trunk.
  const gravity = trunk.domain === "pipe" && serviceOf(system.kind) === "drainage";
  const onTrunk = { kind: "run_branch", segmentId: trunk.id, ...(cmd.face ? { face: cmd.face } : {}) } as const;
  const onBranch = met.kind === "part" ? ({ kind: "part", partId: met.id, connectorId: branchRef.port } as const) : ({ kind: "run_end", elementId: branchRef.elementId, port: branchRef.port } as const);
  const branchPoint = branch ? (branchEnd === "start" ? branch.start : branch.end) : other.position;
  // Replacing a pitched arm with a shorter piece at the system minimum can move the
  // takeoff up the stack and put the tee body past the new open end. Keep the arm's
  // drawn pitch on both routes, bounded by the same limits as route_run.
  const sys = model.elements[trunk.systemId];
  const pitch = cmd.runOn === "shortest" && gravity && !cmd.face && isVertical(through.direction) && branch && isPitchedOrLevel(branch) && !isPumpedSegment(branch) && sys?.kind === "mep_system"
    ? { slopeInPerFt: Math.max(minSlopeFor(nominalInOf(branchSize), sys.design?.pipe), Math.min(MAX_PITCH_IN_PER_FT, slopeInPerFt(branch))) }
    : {};
  const route = (prefix: string): Command => ({
    ...pitch,
    type: "route_run",
    idPrefix: prefix,
    levelId: trunk.levelId,
    domain: trunk.domain,
    size: branchSize,
    system,
    points: [{ x: r3(corner.x), y: r3(corner.y) }],
    // Onto a face the route comes down (or up) from the leg's end to the face, as dragging an end onto it does.
    ...(cmd.face ? { elevationMm: r3(corner.z + (cmd.face === "top" ? 1 : -1) * hostHalfHeight(trunk.size)) } : {}),
    // Leaving a riser, a pressure branch has no trunk height to take: it runs at its own leg's height (a drain starts on that leg and takes it from there).
    ...(!cmd.face && !gravity && isVertical(through.direction) ? { elevationMm: r3(branchPoint.z) } : {}),
    from: gravity || cmd.face ? onBranch : onTrunk,
    to: gravity || cmd.face ? onTrunk : onBranch,
    ...(trunk.domain === "duct" || trunk.domain === "pipe" ? { insulation: (branch ?? trunk).insulation ?? null } : {}),
  });
  const away = { x: other.direction.x, y: other.direction.y, z: other.direction.z };
  let last: ExecuteResult | null = null;
  let pullRefused: string | null = null;
  let replaceRefused: string | null = null;
  // A branch as big as the trunk needs a transition after its takeoff: room for both.
  const step = Math.max(minStraight, across(branchSize));
  // A straight piece is pulled back by its end, an in-line fitting (a transition) by its corner; a part stays where it is.
  const pull = branch ? ({ elementId: branch.id, grip: branchEnd === "start" ? "start" : "end" } as const) : met.kind === "run_fitting" ? ({ elementId: met.id } as const) : null;
  const minClearPull = r3(minStraight + across(trunk.size) / 2 + 12);
  // A new joint must not split the branch inside the original elbow's takeout.
  // Otherwise reverting the tee to that elbow leaves too little straight pipe.
  const keepClear = cmd.runOn === "shortest" && branch?.domain === "pipe"
    ? segmentCutback(model.elements, branch, branchEnd === "start" ? "start" : "end")
    : 0;
  const backs = pull
    ? [...new Set([0, ...[0.5, 1, 1.5, 2, 3, 4].map((k) => r3(k * step)), minClearPull])].filter((back) => back >= keepClear).sort((a, b) => a - b)
    : [0];
  for (const back of backs) {
    if (back > 0 && pull) {
      const pulled = chain.attempt({ type: "drag_run", ...pull, delta: { x: r3(away.x * back), y: r3(away.y * back), z: r3(away.z * back) } });
      if (!pulled.ok) {
        pullRefused = pulled.error.message;
        break;
      }
    }
    last = chain.attempt(route(`${cmd.idPrefix}-b`));
    if (last.ok) break;
    if (back > 0 && pull) {
      // Put the branch leg back before pulling it further.
      chain.attempt({ type: "drag_run", ...pull, delta: { x: r3(-away.x * back), y: r3(-away.y * back), z: r3(-away.z * back) } });
    }
  }
  // Short straight branch leg (or same-size run needing a transition): replace the short segment with one continuous branch from the takeoff to its far end.
  if (!last?.ok && branch && branch.branches.length === 0) {
    const farPort = branchEnd === "start" ? "end" : "start";
    const farPos = farPort === "start" ? branch.start : branch.end;
    // Never reverse a gravity drain leg that flows away from the corner (picking the wrong side of a drain bend must stay refused).
    const drainsAway = gravity && !cmd.face && farPos.z < branchPoint.z - 1e-3;
    const farLink = branch.links[farPort];
    const farEl = farLink ? chain.current.elements[farLink.elementId] : undefined;
    const farEndpoint =
      farLink && farEl?.kind === "part"
        ? ({ kind: "part" as const, partId: farEl.id, connectorId: farLink.port })
        : farLink && (farEl?.kind === "run_segment" || farEl?.kind === "run_fitting")
          ? ({ kind: "run_end" as const, elementId: farEl.id, port: farLink.port })
          : undefined;
    const removed = drainsAway ? null : chain.attempt({ type: "delete_elements", ids: [branch.id], policy: "disconnect" });
    if (removed?.ok) {
      const common = {
        ...pitch,
        type: "route_run" as const,
        idPrefix: `${cmd.idPrefix}-b`,
        levelId: trunk.levelId,
        domain: trunk.domain,
        size: branchSize,
        system,
        ...(branch.size.shape === "pipe" || branch.size.shape === "rect" || branch.size.shape === "round" || branch.size.shape === "oval" ? { insulation: branch.insulation ?? null } : {}),
      };
      let replaceCmd: Command;
      if (cmd.face) {
        const faceElev = r3(corner.z + (cmd.face === "top" ? 1 : -1) * hostHalfHeight(trunk.size));
        replaceCmd = farEndpoint
          ? { ...common, elevationMm: faceElev, points: [{ x: r3(corner.x), y: r3(corner.y) }], from: farEndpoint, to: onTrunk }
          : { ...common, elevationMm: faceElev, points: [{ x: r3(corner.x), y: r3(corner.y) }, { x: r3(farPos.x), y: r3(farPos.y), elevationMm: r3(farPos.z) }], from: onTrunk };
      } else if (gravity) {
        replaceCmd = farEndpoint
          ? { ...common, points: [{ x: r3(corner.x), y: r3(corner.y) }], from: farEndpoint, to: onTrunk }
          : { ...common, elevationMm: r3(farPos.z), points: [{ x: r3(farPos.x), y: r3(farPos.y) }, { x: r3(corner.x), y: r3(corner.y) }], to: onTrunk };
      } else {
        const riserElev = isVertical(through.direction) ? { elevationMm: r3(branchPoint.z) } : {};
        replaceCmd = farEndpoint
          ? { ...common, ...riserElev, points: [{ x: r3(corner.x), y: r3(corner.y) }], from: onTrunk, to: farEndpoint }
          : { ...common, ...riserElev, points: [{ x: r3(corner.x), y: r3(corner.y) }, { x: r3(farPos.x), y: r3(farPos.y) }], from: onTrunk };
      }
      const replaced = chain.attempt(replaceCmd);
      if (replaced.ok) last = replaced;
      else replaceRefused = replaced.error.message;
    }
  }
  if (!last?.ok) {
    // Nothing got as far as routing the branch: say how much straight pipe the takeoff needs on the leg and how much it has.
    const minPull = Math.max(keepClear, backs.find((b) => b > 0) ?? 0);
    const room = branch ? noRoomForTakeoffWords(model, branch, branchEnd === "start" ? "start" : "end", minPull) : "no room for the takeoff";
    const why = last?.error.message ?? [room, replaceRefused ?? pullRefused].filter(Boolean).join("; ");
    refuse(last ? stepCode(last.error.code) : "min_straight_length", `The ${branchLabel} can't join as a branch there: ${why}`, [elbow.id, met.id]);
  }
  return chain.result(`The ${name} became a tee: the ${runLabel(model.elements, trunk)} runs on through the corner and ends open there`);
}

/**
 * "No room for the takeoff", with the lengths: the straight pipe the leg has
 * from the corner to the fitting at its far end (the elbow at the corner
 * goes, so its take-out counts), against what the takeoff needs there (the
 * pull back from the corner plus the shortest straight piece).
 */
export function noRoomForTakeoffWords(model: Pick<ModelState, "elements" | "settings">, leg: RunSegment, cornerEnd: "start" | "end", pullMm: number): string {
  const units = unitSystemOf(model);
  const elements: Readonly<Record<string, BimElement>> = model.elements;
  const piece = straightPiece(elements, leg);
  const have = Math.max(0, piece.lengthMm + (cornerEnd === "start" ? piece.cutStart : piece.cutEnd));
  const need = pullMm + shortestStraightMm(model.settings, leg.size);
  return `no room for the takeoff: it needs ${lengthText(need, units, { round: "up" })} of straight pipe on the ${runLabel(elements, leg)} from the corner and the leg has ${lengthText(have, units)} before the fitting at its far end. Lengthen the leg by ${lengthText(Math.max(0, need - have), units, { round: "up" })}, or choose a shorter fitting there`;
}

// ------------------------------------------------------------------ route, then flex into a connector

function routeIntoFlex(model: ModelState, cmd: Extract<ConnectCommand, { type: "route_into_flex" }>, exec: Execute): ExecuteResult {
  const chain = new Chain(model, exec);
  const prefix = cmd.route.idPrefix;
  chain.run({ type: "route_run", ...cmd.route }, "Routing up to the flex");
  // The route's own pieces are `<prefix>-s1`, `-s2`… in order (looked up by id, never a scan of the model); the flex leaves the last one, open at the last point.
  let open: RunSegment | null = null;
  for (let i = 1; ; i++) {
    const piece = chain.current.elements[asElementId(`${prefix}-s${i}`)];
    if (piece?.kind !== "run_segment") break;
    open = piece;
  }
  if (open?.links.end) open = null;
  if (!open) refuse("unsupported_geometry", "The run has no open end at its last point for the flex to leave from");
  chain.run({ type: "route_flex", segmentId: `${prefix}-flex`, from: { elementId: open.id, port: "end" }, to: cmd.to }, "Then flex into the connector");
  return chain.result(`Routed the ${runLabel(chain.current.elements, open)} and finished it with flex into the connector`);
}

// ------------------------------------------------------------------ auto connect

/** Plan point lists (with one rise or drop) a route between two open ends could take, simplest first. */
export function autoRoutePaths(a: { at: RunPoint; out: RunPoint }, b: { at: RunPoint; out: RunPoint }, clearMm: number, workingAngleDeg = 0): Array<Array<Vec2 & { elevationMm?: number }>> {
  const p1 = { x: a.at.x + a.out.x * clearMm, y: a.at.y + a.out.y * clearMm };
  const q1 = { x: b.at.x + b.out.x * clearMm, y: b.at.y + b.out.y * clearMm };
  const same = (u: Vec2, v: Vec2) => Math.hypot(u.x - v.x, u.y - v.y) < 1;
  const axes = workingAngleDeg === 0 ? { x: { x: 1, y: 0 }, y: { x: 0, y: 1 } } : workAxes({ angleDeg: workingAngleDeg, origin: { x: 0, y: 0 } });
  const dx = q1.x - p1.x;
  const dy = q1.y - p1.y;
  const du = dx * axes.x.x + dy * axes.x.y;
  const dv = dx * axes.y.x + dy * axes.y.y;
  const step = (u: number, v: number): Vec2 => ({ x: p1.x + axes.x.x * u + axes.y.x * v, y: p1.y + axes.x.y * u + axes.y.y * v });
  const plans: Vec2[][] = [
    [p1, q1],
    [p1, step(du, 0), q1],
    [p1, step(0, dv), q1],
    [p1, step(du / 2, 0), step(du / 2, dv), q1],
    [p1, step(0, dv / 2), step(du, dv / 2), q1],
  ].map((plan) => plan.filter((p, i, all) => i === 0 || !same(p, all[i - 1] as Vec2)));
  const dz = Math.abs(b.at.z - a.at.z) > 1;
  const out: Array<Array<Vec2 & { elevationMm?: number }>> = [];
  for (const plan of plans) {
    const pts = plan.map((p) => ({ x: r3(p.x), y: r3(p.y) }));
    if (!dz) {
      out.push(pts);
      continue;
    }
    // One rise or drop, on a straight stretch: at the middle of each leg in turn, then at the first point.
    for (let i = 0; i + 1 < pts.length; i++) {
      const u = pts[i] as Vec2;
      const v = pts[i + 1] as Vec2;
      const mid = { x: r3((u.x + v.x) / 2), y: r3((u.y + v.y) / 2), elevationMm: r3(b.at.z) };
      out.push([...pts.slice(0, i + 1), mid, ...pts.slice(i + 1)]);
    }
    out.push(pts.map((p, i) => (i === 0 ? { ...p, elevationMm: r3(b.at.z) } : p)));
  }
  return out;
}

/**
 * Direct low-elbow candidate paths tested BEFORE advancing both ends by `clearMm`:
 * - single-corner ray intersection (2-leg 1-elbow corner, or with 1 clean vertical riser);
 * - 45°-45° lateral offset for facing parallel ends with a small lateral offset;
 * - clean 2-elbow Z-jog for facing parallel ends.
 */
function directAutoRoutePaths(
  a: { readonly at: RunPoint; readonly out: RunPoint },
  b: { readonly at: RunPoint; readonly out: RunPoint },
  minStraightMm: number,
  allow45: boolean,
): Array<Array<Vec2 & { elevationMm?: number }>> {
  const lenA = Math.hypot(a.out.x, a.out.y);
  const lenB = Math.hypot(b.out.x, b.out.y);
  if (lenA < 0.1 || lenB < 0.1) return [];
  const ua = { x: a.out.x / lenA, y: a.out.y / lenA };
  const ub = { x: b.out.x / lenB, y: b.out.y / lenB };
  const dx = b.at.x - a.at.x;
  const dy = b.at.y - a.at.y;
  const dz = Math.abs(b.at.z - a.at.z) > 1;
  const out: Array<Array<Vec2 & { elevationMm?: number }>> = [];

  const withOptionalRise = (pts: readonly Vec2[]): void => {
    const clean = pts.map((p) => ({ x: r3(p.x), y: r3(p.y) }));
    if (!dz) {
      out.push(clean);
      return;
    }
    const chain = [{ x: r3(a.at.x), y: r3(a.at.y) }, ...clean, { x: r3(b.at.x), y: r3(b.at.y) }];
    for (let i = 0; i + 1 < chain.length; i++) {
      const u = chain[i]!;
      const v = chain[i + 1]!;
      if (Math.hypot(v.x - u.x, v.y - u.y) < 2 * minStraightMm) continue;
      const mid = { x: r3((u.x + v.x) / 2), y: r3((u.y + v.y) / 2), elevationMm: r3(b.at.z) };
      out.push([...clean.slice(0, i), mid, ...clean.slice(i)]);
    }
    if (clean.length > 0) {
      out.push(clean.map((p, i) => (i === 0 ? { ...p, elevationMm: r3(b.at.z) } : p)));
    }
  };

  const det = ua.x * ub.y - ua.y * ub.x;
  if (Math.abs(det) > 0.1) {
    const tA = (dx * ub.y - dy * ub.x) / det;
    const tB = (dx * ua.y - dy * ua.x) / det;
    if (tA >= minStraightMm - 0.5 && tB >= minStraightMm - 0.5) {
      const corner = { x: r3(a.at.x + ua.x * tA), y: r3(a.at.y + ua.y * tA) };
      withOptionalRise([corner]);
    }
    return out;
  }

  // Parallel / opposite ends.
  const left = { x: -ua.y, y: ua.x };
  const along = dx * ua.x + dy * ua.y;
  const perp = dx * left.x + dy * left.y;
  const facing = ua.x * ub.x + ua.y * ub.y < -0.9;
  if (!facing || Math.abs(perp) <= 1) return out;

  // Clean 45°-45° offset for small lateral offsets when 45° elbows are legal.
  if (allow45 && Math.abs(perp) * Math.SQRT2 >= minStraightMm - 0.5 && along >= Math.abs(perp) + 2 * minStraightMm - 0.5) {
    const lead = (along - Math.abs(perp)) / 2;
    const c1 = { x: r3(a.at.x + ua.x * lead), y: r3(a.at.y + ua.y * lead) };
    const c2 = { x: r3(c1.x + ua.x * Math.abs(perp) + left.x * perp), y: r3(c1.y + ua.y * Math.abs(perp) + left.y * perp) };
    withOptionalRise([c1, c2]);
  }
  // Clean 2-elbow orthogonal Z-jog.
  if (Math.abs(perp) >= minStraightMm - 0.5 && along >= 2 * minStraightMm - 0.5) {
    const mid = along / 2;
    const c1 = { x: r3(a.at.x + ua.x * mid), y: r3(a.at.y + ua.y * mid) };
    const c2 = { x: r3(c1.x + left.x * perp), y: r3(c1.y + left.y * perp) };
    withOptionalRise([c1, c2]);
  }
  return out;
}

function autoConnect(model: ModelState, cmd: Extract<ConnectCommand, { type: "auto_connect_runs" }>, exec: Execute): ExecuteResult {
  const frame = heightFrameOf(model.elements[cmd.a.elementId]);
  const ia = portInfoIn(model.elements, { elementId: asElementId(cmd.a.elementId), port: cmd.a.port }, frame);
  const ib = portInfoIn(model.elements, { elementId: asElementId(cmd.b.elementId), port: cmd.b.port }, frame);
  if (!ia || !ib) refuse("element_not_found", "Pick two open ends of duct or pipe to connect");
  if (ia.link || ib.link) refuse("already_exists", "One of those ends is already connected");
  const segA = segment(model, cmd.a.elementId, "The first end");
  const segB = segment(model, cmd.b.elementId, "The second end");
  const upDownA = isVertical(ia.direction);
  const upDownB = isVertical(ib.direction);
  if (upDownA && upDownB) refuse("unsupported_geometry", "Both ends face up or down; route on from one of them to a level run, then connect");
  const size = ia.size ?? segA.size;
  const clear = Math.max(model.settings.minStraightMm, across(size) * 1.5);
  // An end facing down (a part's outlet) or up leaves straight out of it to the other end's height, then runs level: the route takes that height.
  const height = upDownA ? { elevationMm: r3(ib.position.z) } : upDownB ? { elevationMm: r3(ia.position.z) } : {};
  const level = (p: RunPoint, other: RunPoint, vertical: boolean): RunPoint => (vertical ? { x: p.x, y: p.y, z: other.z } : p);
  const at = { a: level(ia.position, ib.position, upDownA), b: level(ib.position, ia.position, upDownB) };
  const base = {
    type: "route_run" as const,
    idPrefix: cmd.idPrefix,
    ...height,
    levelId: segA.levelId,
    domain: segA.domain,
    size,
    system: systemOf(model, segA),
    from: { kind: "run_end" as const, elementId: cmd.a.elementId, port: cmd.a.port },
    to: { kind: "run_end" as const, elementId: cmd.b.elementId, port: cmd.b.port },
    ...(segA.domain === "duct" || segA.domain === "pipe" ? { insulation: segA.insulation ?? null } : {}),
  };
  // Face to face already: the plain route joins them.
  const direct = exec(model, { ...base, points: [] });
  if (direct.ok) return { ...direct, summary: [`Connected the two ends: ${sizeLabel(size)} ${systemKindLabelOf(model.elements, base.system.id, base.system.kind).toLowerCase()}`] };

  // Direct single-corner join when two co-planar converging open ends intersect ahead (even when the gap is < clearMm).
  if (
    !upDownA &&
    !upDownB &&
    segA.id !== segB.id &&
    segA.systemId === segB.systemId &&
    segA.domain === segB.domain &&
    segA.levelId === segB.levelId &&
    (cmd.a.port === "start" || cmd.a.port === "end") &&
    (cmd.b.port === "start" || cmd.b.port === "end") &&
    Math.abs(ia.position.z - ib.position.z) <= Math.max(model.settings.connectorToleranceMm, 1)
  ) {
    const la = Math.hypot(ia.direction.x, ia.direction.y);
    const lb = Math.hypot(ib.direction.x, ib.direction.y);
    if (la > 0.1 && lb > 0.1) {
      const ua = { x: ia.direction.x / la, y: ia.direction.y / la };
      const ub = { x: ib.direction.x / lb, y: ib.direction.y / lb };
      const det = ua.x * ub.y - ua.y * ub.x;
      if (Math.abs(det) > 0.1) {
        const dx = ib.position.x - ia.position.x;
        const dy = ib.position.y - ia.position.y;
        const tA = (dx * ub.y - dy * ub.x) / det;
        const tB = (dx * ua.y - dy * ua.x) / det;
        const tol = model.settings.connectorToleranceMm;
        if (tA >= -tol && tB >= -tol) {
          const corner: RunPoint = {
            x: r3(ia.position.x + ua.x * Math.max(0, tA)),
            y: r3(ia.position.y + ua.y * Math.max(0, tA)),
            z: r3((ia.position.z + ib.position.z) / 2),
          };
          try {
            const joined = joinSegmentsAtCorner(model, segA, cmd.a.port, segB, cmd.b.port, corner, cmd.idPrefix, exec);
            if (joined.ok) return joined;
          } catch {
            // Fall through to multi-leg candidates when direct single-corner cannot fit.
          }
        }
      }
    }
  }

  let first: string | null = null;
  // Direct corner (with vertical riser), 45°-45° offset, or clean 2-elbow Z-jog before clearMm S-bends.
  const allow45 =
    segA.domain === "pipe"
      ? pipeTurnAngles(base.system.kind, size.shape === "pipe" ? size : undefined).some((ang) => Math.abs(ang - 45) < 0.5)
      : segA.domain !== "profile";
  for (const points of directAutoRoutePaths({ at: at.a, out: ia.direction }, { at: at.b, out: ib.direction }, model.settings.minStraightMm, allow45)) {
    const r = exec(model, { ...base, points });
    if (r.ok) return { ...r, summary: [`Connected the two ends with a route of ${points.length + 1} legs`] };
    first ??= r.error.message;
  }

  const workDeg = workingAngleOf(model);
  for (const clearMm of [clear, clear * 2]) {
    for (const points of autoRoutePaths({ at: at.a, out: ia.direction }, { at: at.b, out: ib.direction }, clearMm, workDeg)) {
      const r = exec(model, { ...base, points });
      if (r.ok) return { ...r, summary: [`Connected the two ends with a route of ${points.length + 1} legs`] };
      first ??= r.error.message;
    }
  }
  refuse("unsupported_geometry", `No square route joins those two ends (legs east-west, north-south or up and down, one rise): ${first ?? direct.error.message}`, [asElementId(cmd.a.elementId), asElementId(cmd.b.elementId)]);
}

// ------------------------------------------------------------------ stretch onto a side

function stretchToSide(model: ModelState, cmd: Extract<ConnectCommand, { type: "stretch_to_side" }>, exec: Execute): ExecuteResult {
  const info = portInfo(model.elements, { elementId: asElementId(cmd.from.elementId), port: cmd.from.port });
  if (!info) refuse("element_not_found", "That end isn't on a duct or pipe");
  if (info.link) refuse("already_exists", "That end is already connected");
  const piece = segment(model, cmd.from.elementId, "The dragged end");
  const trunk = segment(model, cmd.onto, "What it was dragged onto");
  if (trunk.id === piece.id) refuse("invalid_value", "A run can't tap into itself");
  // A sloped pipe (a drain at its fall) takes a branch on its side at its height where the branch meets it.
  const sloped = Math.abs(trunk.start.z - trunk.end.z) > 1;
  if (sloped && (trunk.domain !== "pipe" || !isPitchedOrLevel(trunk))) refuse("unsupported_geometry", `The ${runLabel(model.elements, trunk)} runs up and down; drag the end onto a level or sloped run`, [trunk.id]);
  if (isVertical(info.direction)) {
    if (sloped) refuse("unsupported_geometry", `The ${runLabel(model.elements, trunk)} slopes, so a branch joins its side, not its top or bottom; turn the end level first, or connect it with Connect into`, [piece.id, trunk.id]);
    return stretchOntoFace(model, cmd, exec, info, piece, trunk);
  }
  const ax = trunk.end.x - trunk.start.x;
  const ay = trunk.end.y - trunk.start.y;
  const out = info.direction;
  // Where the end's line meets the trunk's centreline in plan.
  const denom = out.x * ay - out.y * ax;
  if (Math.abs(denom) < 1e-6) refuse("unsupported_geometry", `The end runs alongside the ${runLabel(model.elements, trunk)}; drag it onto the side it faces`, [trunk.id]);
  const t = ((trunk.start.x - info.position.x) * ay - (trunk.start.y - info.position.y) * ax) / denom;
  if (t <= 0) refuse("unsupported_geometry", `The ${runLabel(model.elements, trunk)} is behind that end`, [trunk.id]);
  const hit = { x: r3(info.position.x + out.x * t), y: r3(info.position.y + out.y * t) };
  const s = ((hit.x - trunk.start.x) * ax + (hit.y - trunk.start.y) * ay) / (ax * ax + ay * ay);
  if (s < 0 || s > 1) refuse("unsupported_geometry", `That end doesn't line up with the ${runLabel(model.elements, trunk)}; drag it onto the duct itself`, [trunk.id]);
  const system = systemOf(model, piece);
  const base = {
    type: "route_run" as const,
    idPrefix: cmd.idPrefix,
    levelId: piece.levelId,
    domain: piece.domain,
    size: info.size ?? piece.size,
    system,
    from: { kind: "run_end" as const, elementId: piece.id, port: cmd.from.port },
    to: { kind: "run_branch" as const, segmentId: trunk.id },
    ...(piece.domain === "duct" || piece.domain === "pipe" ? { insulation: piece.insulation ?? null } : {}),
  };
  // The trunk's height where the end meets it (a sloped drain is lower downstream).
  const trunkZ = trunk.start.z + (trunk.end.z - trunk.start.z) * s;
  const rises = [0.25, 0.5, 0.75].map((k) => [{ x: r3(info.position.x + out.x * t * k), y: r3(info.position.y + out.y * t * k), elevationMm: r3(trunkZ) }, hit]);
  // At the trunk's height: straight on into it. Otherwise rise or drop on the way (to the trunk's height, which a tap needs).
  // A sloped trunk: the branch's own fall may bring it there with no drop, so that is tried first.
  const attempts: Array<Array<Vec2 & { elevationMm?: number }>> = Math.abs(info.position.z - trunkZ) <= 1 ? [[hit]] : sloped ? [[hit], ...rises] : rises;
  // An end stopping just short of the trunk (a gap under the shortest straight piece): a piece that short isn't made,
  // so the end is pulled back along itself and one piece of the shortest length runs on into the trunk. Same line, one edit.
  const short = model.settings.minStraightMm - t;
  if (short > 1e-3 && Math.abs(info.position.z - trunkZ) <= 1 && Math.abs(out.z) < 1e-6) {
    const pieceLength = Math.hypot(piece.end.x - piece.start.x, piece.end.y - piece.start.y, piece.end.z - piece.start.z);
    // A sub-tolerance drag is refused even when the remaining gap needs a legal straight.
    const backoff = Math.max(short, model.settings.connectorToleranceMm);
    if (pieceLength - backoff >= model.settings.minStraightMm - 1e-3) {
      const chain = new Chain(model, exec);
      const back = chain.attempt({ type: "drag_run", elementId: piece.id, grip: cmd.from.port === "start" ? "start" : "end", delta: { x: r3(-out.x * backoff), y: r3(-out.y * backoff), z: 0 } });
      if (back.ok) {
        const on = chain.attempt({ ...base, points: [hit] });
        if (on.ok) return chain.result(`Continued into the ${runLabel(model.elements, trunk)} with a tap (the end was ${lengthText(t, unitSystemOf(model))} short of it)`);
      }
    }
  }
  let first: string | null = null;
  for (const points of attempts) {
    const r = exec(model, { ...base, points });
    if (r.ok) return { ...r, summary: [`Continued into the ${runLabel(model.elements, trunk)} with a tap`] };
    first ??= r.error.message;
  }
  refuse("unsupported_geometry", `It can't tap into the ${runLabel(model.elements, trunk)} from there: ${first ?? "no room"}`, [piece.id, trunk.id]);
}

/** An end facing down onto a run below it taps its top face; facing up into a run above it, its bottom face. */
function stretchOntoFace(model: ModelState, cmd: Extract<ConnectCommand, { type: "stretch_to_side" }>, exec: Execute, info: NonNullable<ReturnType<typeof portInfo>>, piece: RunSegment, trunk: RunSegment): ExecuteResult {
  const name = runLabel(model.elements, trunk);
  const face = info.direction.z < 0 ? "top" : "bottom";
  const trunkZ = trunk.start.z;
  if (face === "top" ? info.position.z <= trunkZ : info.position.z >= trunkZ) {
    refuse("unsupported_geometry", `That end faces ${face === "top" ? "down" : "up"} but the ${name} is ${face === "top" ? "above" : "below"} it; drag it onto a run it points at`, [piece.id, trunk.id]);
  }
  const ax = trunk.end.x - trunk.start.x;
  const ay = trunk.end.y - trunk.start.y;
  const len2 = ax * ax + ay * ay;
  const k = ((info.position.x - trunk.start.x) * ax + (info.position.y - trunk.start.y) * ay) / len2;
  const off = Math.abs((info.position.x - trunk.start.x) * ay - (info.position.y - trunk.start.y) * ax) / Math.sqrt(len2);
  if (k < 0 || k > 1 || off > model.settings.connectorToleranceMm) {
    refuse("unsupported_geometry", `That end isn't over the ${name}'s centreline; move it over the run, then drag it onto the ${face}`, [piece.id, trunk.id]);
  }
  const hit = { x: r3(trunk.start.x + ax * k), y: r3(trunk.start.y + ay * k) };
  const half = hostHalfHeight(trunk.size);
  const r = exec(model, {
    type: "route_run",
    idPrefix: cmd.idPrefix,
    levelId: piece.levelId,
    domain: piece.domain,
    size: info.size ?? piece.size,
    system: systemOf(model, piece),
    elevationMm: r3(trunkZ + (face === "top" ? half : -half)),
    points: [hit],
    from: { kind: "run_end", elementId: piece.id, port: cmd.from.port },
    to: { kind: "run_branch", segmentId: trunk.id, face },
    ...(piece.domain === "duct" || piece.domain === "pipe" ? { insulation: piece.insulation ?? null } : {}),
  });
  if (!r.ok) refuse(stepCode(r.error.code), `It can't tap the ${face} of the ${name} from there: ${r.error.message}`, [piece.id, trunk.id]);
  return { ...r, summary: [`Continued into the ${face} of the ${name} with a tap`] };
}

/**
 * A straight piece's drag that is partly along it and partly up or down (east
 * and down on an east-west duct; a riser moved in plan and up): the along part,
 * then the square part. Null when it is one or the other (a single drag does
 * it), when it is at an angle in plan (still refused), or for a fitting.
 */
export function splitDragRun(model: ModelState, cmd: { readonly elementId: string; readonly delta: RunPoint; readonly grip?: "start" | "end" | undefined; readonly reroute?: boolean | undefined }): [Command, Command] | null {
  const el = model.elements[asElementId(cmd.elementId)];
  if (el?.kind !== "run_segment") return null;
  const v = { x: el.end.x - el.start.x, y: el.end.y - el.start.y, z: el.end.z - el.start.z };
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1) return null;
  const axis = { x: v.x / len, y: v.y / len, z: v.z / len };
  const k = cmd.delta.x * axis.x + cmd.delta.y * axis.y + cmd.delta.z * axis.z;
  const along = { x: r3(axis.x * k), y: r3(axis.y * k), z: r3(axis.z * k) };
  const square = { x: r3(cmd.delta.x - along.x), y: r3(cmd.delta.y - along.y), z: r3(cmd.delta.z - along.z) };
  const tol = model.settings.connectorToleranceMm;
  if (Math.hypot(along.x, along.y, along.z) <= tol || Math.hypot(square.x, square.y, square.z) <= tol) return null;
  // One part level and the other plumb: a level piece along itself and up or down, or a riser in plan and along itself.
  const plumb = (q: RunPoint) => Math.hypot(q.x, q.y) <= tol;
  const flat = (q: RunPoint) => Math.abs(q.z) <= tol;
  if (!((flat(along) && plumb(square)) || (plumb(along) && flat(square)))) return null;
  const rest = { ...(cmd.grip ? { grip: cmd.grip } : {}), ...(cmd.reroute ? { reroute: true } : {}) };
  return [
    { type: "drag_run", elementId: cmd.elementId, delta: along, ...rest },
    { type: "drag_run", elementId: cmd.elementId, delta: square, ...rest },
  ];
}

/** Run `splitDragRun`'s two moves as one edit. */
export function executeSplitDrag(model: ModelState, steps: readonly [Command, Command], exec: Execute): ExecuteResult {
  const chain = new Chain(model, exec);
  chain.run(steps[0], "Moving it along itself");
  chain.run(steps[1], "Then moving it square to itself");
  return chain.result("Moved it along itself and square to itself in one step; what it meets followed");
}

export function executeConnectCommand(model: ModelState, command: ConnectCommand, exec: Execute): ExecuteResult {
  switch (command.type) {
    case "elbow_to_tee":
      return elbowToTee(model, command, exec);
    case "auto_connect_runs":
      return autoConnect(model, command, exec);
    case "route_into_flex":
      return routeIntoFlex(model, command, exec);
    case "stretch_to_side":
      return stretchToSide(model, command, exec);
  }
}
